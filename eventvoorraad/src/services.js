// Bedrijfslogica: artikelen, voorraad per locatie, events (reserveren → uitgeven → terugtellen) en tellingen.
const db = require('./db');
const wijn = require('./wijn');

class Fout extends Error {
  constructor(status, bericht) { super(bericht); this.status = status; }
}
const rond = (n) => Math.round(n * 100) / 100;
function vandaag() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
const geheel = (v, wat, { min = 0 } = {}) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new Fout(400, `${wat}: vul een heel getal${min === 0 ? ' van 0 of meer' : ''} in`);
  return n;
};
const leeg = (v) => v === undefined || v === null || v === '';

// ---------- Locaties ----------
function locatieOp(waarde) {
  const l = typeof waarde === 'number'
    ? db.prepare('SELECT * FROM locaties WHERE id = ?').get(waarde)
    : db.prepare('SELECT * FROM locaties WHERE code = ?').get(waarde);
  if (!l) throw new Fout(404, `Onbekende locatie: ${waarde}`);
  return l;
}
function locatieOpslaan({ code, naam, wijn_locatie, actief }, bestaandeCode) {
  if (bestaandeCode) {
    const l = locatieOp(bestaandeCode);
    db.prepare('UPDATE locaties SET naam = ?, wijn_locatie = ?, actief = ? WHERE id = ?')
      .run(naam ?? l.naam, wijn_locatie === undefined ? l.wijn_locatie : wijn_locatie || null, actief === undefined ? l.actief : actief ? 1 : 0, l.id);
    return locatieOp(l.id);
  }
  if (!naam) throw new Fout(400, 'naam is verplicht');
  code = String(code || naam).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  const r = db.prepare('INSERT INTO locaties (code, naam, wijn_locatie) VALUES (?,?,?)').run(code, naam, wijn_locatie || null);
  return locatieOp(Number(r.lastInsertRowid));
}

// ---------- Artikelen ----------
const ARTIKEL_VELDEN = ['code', 'naam', 'categorie', 'soort', 'eenheid', 'verpakking', 'per_verpakking', 'kostprijs', 'minimum', 'ean', 'opmerking', 'actief'];
function artikelOp(id) {
  const a = db.prepare('SELECT * FROM artikelen WHERE id = ?').get(Number(id));
  if (!a) throw new Fout(404, 'Onbekend artikel');
  return a;
}
// Korte, unieke code uit de naam, bv. "Heineken fust 20L" → HEINEKEN-FUST-20L
function codeVoorstel(naam) {
  const basis = String(naam || 'ARTIKEL').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'ARTIKEL';
  let code = basis, n = 2;
  while (db.prepare('SELECT 1 FROM artikelen WHERE code = ?').get(code)) code = `${basis}-${n++}`;
  return code;
}
function artikelOpslaan(data, id) {
  const d = { ...data };
  if (d.soort !== undefined && !['verbruik', 'retour'].includes(d.soort)) throw new Fout(400, 'soort moet verbruik of retour zijn');
  if (d.per_verpakking !== undefined) d.per_verpakking = leeg(d.per_verpakking) ? 1 : geheel(d.per_verpakking, 'Per verpakking', { min: 1 });
  if (d.minimum !== undefined) d.minimum = leeg(d.minimum) ? 0 : geheel(d.minimum, 'Minimum');
  if (d.kostprijs !== undefined) d.kostprijs = leeg(d.kostprijs) ? null : Number(d.kostprijs);
  if (d.actief !== undefined) d.actief = d.actief ? 1 : 0;
  for (const k of ['categorie', 'verpakking', 'ean', 'opmerking']) if (d[k] === '') d[k] = null;
  if (id) {
    delete d.code; // de code ligt vast (staat in exports en tellijsten)
    const velden = ARTIKEL_VELDEN.filter((v) => d[v] !== undefined);
    if (velden.length) db.prepare(`UPDATE artikelen SET ${velden.map((v) => `${v} = @${v}`).join(', ')} WHERE id = @id`)
      .run({ ...Object.fromEntries(velden.map((v) => [v, d[v]])), id: Number(id) });
    return artikelOp(id);
  }
  if (!d.naam) throw new Fout(400, 'naam is verplicht');
  d.code = String(d.code || '').trim().toUpperCase() || codeVoorstel(d.naam);
  const velden = ARTIKEL_VELDEN.filter((v) => d[v] !== undefined);
  const r = db.prepare(`INSERT INTO artikelen (${velden.join(',')}) VALUES (${velden.map((v) => '@' + v).join(',')})`)
    .run(Object.fromEntries(velden.map((v) => [v, d[v]])));
  return artikelOp(r.lastInsertRowid);
}

// ---------- Voorraad ----------
function saldo(artikelId, locatieId) {
  return db.prepare('SELECT COALESCE(SUM(aantal),0) AS n FROM mutaties WHERE artikel_id = ? AND locatie_id = ?').get(artikelId, locatieId).n;
}
function boek({ artikel_id, locatie_id, aantal, type, event_id, telling_id, referentie, opmerking }) {
  if (!Number.isInteger(aantal) || aantal === 0) throw new Fout(400, 'aantal moet een heel getal ongelijk aan 0 zijn');
  const r = db.prepare(`INSERT INTO mutaties (artikel_id, locatie_id, aantal, type, event_id, telling_id, referentie, opmerking)
    VALUES (?,?,?,?,?,?,?,?)`).run(artikel_id, locatie_id, aantal, type, event_id ?? null, telling_id ?? null, referentie ?? null, opmerking ?? null);
  return db.prepare('SELECT * FROM mutaties WHERE id = ?').get(r.lastInsertRowid);
}

// Overzicht: per artikel de stand per locatie, wat er nu op een event is, en wat gereserveerd staat voor geplande events.
//   in_voorraad = op alle locaties samen
//   op_event    = meegegeven met events die nog niet zijn teruggeteld
//   totaal      = in_voorraad + op_event
//   gereserveerd= gepland voor events die nog niet zijn uitgegeven (bij retourgoederen: het meeste dat tegelijk nodig is)
//   vrij        = in_voorraad - gereserveerd (bij retourgoederen: totaal - wat er op de drukste dag tegelijk weg is)
function voorraad({ alleen_actief = true } = {}) {
  const locaties = db.prepare('SELECT * FROM locaties WHERE actief = 1 ORDER BY id').all();
  const artikelen = db.prepare(`SELECT * FROM artikelen ${alleen_actief ? 'WHERE actief = 1' : ''} ORDER BY categorie, naam`).all();
  const stand = db.prepare('SELECT artikel_id, locatie_id, SUM(aantal) AS n FROM mutaties GROUP BY artikel_id, locatie_id').all();
  const perEvent = db.prepare(`SELECT er.artikel_id,
      SUM(CASE WHEN e.status = 'uitgegeven' THEN COALESCE(er.meegegeven,0) ELSE 0 END) AS op_event,
      SUM(CASE WHEN e.status = 'gepland' THEN er.gepland ELSE 0 END) AS gereserveerd
    FROM event_regels er JOIN events e ON e.id = er.event_id WHERE er.artikel_id IS NOT NULL GROUP BY er.artikel_id`).all();
  const evMap = new Map(perEvent.map((r) => [r.artikel_id, r]));
  // Retourgoederen (glazen, meubilair) komen terug: telt niet de som van alle events, maar het grootste aantal dat tegelijk nodig is
  const actief = db.prepare(`SELECT er.artikel_id, e.status, e.datum_van, e.datum_tot, CASE WHEN e.status = 'gepland' THEN er.gepland ELSE COALESCE(er.meegegeven, er.gepland) END AS n
    FROM event_regels er JOIN events e ON e.id = er.event_id JOIN artikelen a ON a.id = er.artikel_id
    WHERE a.soort = 'retour' AND e.status IN ('gepland','uitgegeven')`).all();
  const piek = (rijen) => Math.max(0, ...rijen.map((x) => rijen.filter((y) => y.datum_van <= x.datum_van && x.datum_van <= y.datum_tot).reduce((t, y) => t + y.n, 0)));
  const locCode = new Map(locaties.map((l) => [l.id, l.code]));
  const standMap = new Map();
  for (const r of stand) {
    if (!standMap.has(r.artikel_id)) standMap.set(r.artikel_id, {});
    const code = locCode.get(r.locatie_id) || db.prepare('SELECT code FROM locaties WHERE id = ?').get(r.locatie_id).code;
    standMap.get(r.artikel_id)[code] = r.n;
  }
  return {
    locaties,
    artikelen: artikelen.map((a) => {
      const per_locatie = standMap.get(a.id) || {};
      const in_voorraad = Object.values(per_locatie).reduce((s, n) => s + n, 0);
      const ev = { ...(evMap.get(a.id) || { op_event: 0, gereserveerd: 0 }) };
      let vrij = in_voorraad - ev.gereserveerd;
      if (a.soort === 'retour') {
        const eigen = actief.filter((x) => x.artikel_id === a.id);
        ev.gereserveerd = piek(eigen.filter((x) => x.status === 'gepland'));
        vrij = in_voorraad + ev.op_event - piek(eigen);
      }
      return { ...a, per_locatie, in_voorraad, op_event: ev.op_event, totaal: in_voorraad + ev.op_event, gereserveerd: ev.gereserveerd, vrij,
        waarde: a.kostprijs != null ? rond(Math.max(0, in_voorraad + ev.op_event) * a.kostprijs) : null,
        onder_minimum: a.minimum > 0 && vrij < a.minimum, tekort: vrij < 0 || Object.values(per_locatie).some((n) => n < 0) };
    }),
  };
}

// ---------- Events ----------
const overlapt = (a, b) => a.datum_van <= b.datum_tot && b.datum_van <= a.datum_tot;

// Hoeveel kan dit event van elk artikel krijgen?
//  - verbruik (drank): wat er nu staat, min wat andere geplande events al hebben gereserveerd
//  - retour (glazen, meubilair): alles wat we bezitten, min wat events op dezelfde dagen gebruiken.
//    Glazen van een event van vorige week tellen dus gewoon mee: die komen terug.
function beschikbaarheid(ev) {
  const inVoorraad = new Map(db.prepare('SELECT artikel_id, SUM(aantal) AS n FROM mutaties GROUP BY artikel_id').all().map((r) => [r.artikel_id, r.n]));
  const opLocatie = new Map(db.prepare('SELECT artikel_id, SUM(aantal) AS n FROM mutaties WHERE locatie_id = ? GROUP BY artikel_id').all(ev.locatie_id)
    .map((r) => [r.artikel_id, r.n]));
  const anderen = db.prepare(`SELECT er.artikel_id, er.gepland, er.meegegeven, e.status, e.datum_van, e.datum_tot, e.naam FROM event_regels er
    JOIN events e ON e.id = er.event_id WHERE e.id <> ? AND e.status IN ('gepland','uitgegeven') AND er.artikel_id IS NOT NULL`).all(ev.id ?? 0);
  const eigenUit = new Map(ev.status === 'uitgegeven'
    ? db.prepare('SELECT artikel_id, meegegeven FROM event_regels WHERE event_id = ? AND artikel_id IS NOT NULL').all(ev.id).map((r) => [r.artikel_id, r.meegegeven || 0]) : []);
  const uit = {};
  for (const a of db.prepare('SELECT id, soort FROM artikelen').all()) {
    const iv = inVoorraad.get(a.id) || 0;
    const zelfde = anderen.filter((o) => o.artikel_id === a.id);
    let beschikbaar;
    const conflicten = [];
    if (a.soort === 'verbruik') {
      const gereserveerd = zelfde.filter((o) => o.status === 'gepland').reduce((s, o) => s + o.gepland, 0);
      beschikbaar = iv - gereserveerd;
    } else {
      const bezit = iv + zelfde.filter((o) => o.status === 'uitgegeven').reduce((s, o) => s + (o.meegegeven || 0), 0);
      const bezet = zelfde.filter((o) => overlapt(o, ev)).map((o) => {
        const n = o.status === 'gepland' ? o.gepland : o.meegegeven ?? o.gepland;
        if (n) conflicten.push(`${o.naam}: ${n}`);
        return n;
      }).reduce((s, n) => s + n, 0);
      beschikbaar = bezit - bezet;
    }
    uit[a.id] = { beschikbaar: beschikbaar + (eigenUit.get(a.id) || 0), op_locatie: (opLocatie.get(a.id) || 0) + (eigenUit.get(a.id) || 0), conflicten };
  }
  return uit;
}

function regelUitwerken(r) {
  const meegegeven = r.meegegeven ?? r.gepland;
  const terug = (r.retour ?? 0) + (r.breuk || 0);
  return { ...r, verbruikt: Math.max(0, meegegeven - terug) };
}

function event(id) {
  const ev = db.prepare(`SELECT e.*, l.code AS locatie, l.naam AS locatie_naam, rl.code AS retour_locatie, rl.naam AS retour_locatie_naam
    FROM events e JOIN locaties l ON l.id = e.locatie_id LEFT JOIN locaties rl ON rl.id = e.retour_locatie_id WHERE e.id = ?`).get(Number(id));
  if (!ev) throw new Fout(404, 'Event niet gevonden');
  const besch = ['gepland', 'uitgegeven'].includes(ev.status) ? beschikbaarheid(ev) : {};
  ev.regels = db.prepare(`SELECT er.*, a.code, a.naam, a.categorie, a.soort, a.eenheid, a.verpakking, a.per_verpakking, a.kostprijs
    FROM event_regels er LEFT JOIN artikelen a ON a.id = er.artikel_id WHERE er.event_id = ?
    ORDER BY er.wijn_sku IS NOT NULL, a.categorie, a.naam, er.wijn_naam`).all(ev.id)
    .map((r) => {
      const u = regelUitwerken(r);
      if (r.artikel_id && besch[r.artikel_id]) Object.assign(u, besch[r.artikel_id], { tekort: Math.max(0, (r.meegegeven ?? r.gepland) - besch[r.artikel_id].beschikbaar) });
      // waarde van wat weg is: verbruikt (of kwijt) plus breuk
      u.waarde_verbruik = r.kostprijs != null ? rond((u.verbruikt + (r.breuk || 0)) * r.kostprijs) : null;
      return u;
    });
  ev.totaal = {
    regels: ev.regels.length,
    tekorten: ev.regels.filter((r) => r.tekort > 0).length,
    verbruik_waarde: rond(ev.regels.reduce((s, r) => s + (r.waarde_verbruik || 0), 0)),
  };
  return ev;
}

function events({ status, van, tot } = {}) {
  const w = [];
  const p = {};
  if (status) { w.push('e.status = @status'); p.status = status; }
  if (van) { w.push('e.datum_tot >= @van'); p.van = van; }
  if (tot) { w.push('e.datum_van <= @tot'); p.tot = tot; }
  return db.prepare(`SELECT e.*, l.naam AS locatie_naam,
      (SELECT COUNT(*) FROM event_regels er WHERE er.event_id = e.id) AS regels,
      (SELECT COUNT(*) FROM event_regels er WHERE er.event_id = e.id AND er.wijn_sku IS NOT NULL) AS wijnregels
    FROM events e JOIN locaties l ON l.id = e.locatie_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
    ORDER BY CASE e.status WHEN 'uitgegeven' THEN 0 WHEN 'gepland' THEN 1 ELSE 2 END, e.datum_van ${status === 'afgesloten' ? 'DESC' : 'ASC'}`).all(p);
}

// Event aanmaken of wijzigen, inclusief de geplande aantallen (= reservering)
function eventOpslaan(data, id) {
  const bestaand = id ? event(id) : null;
  if (bestaand && !['gepland', 'uitgegeven'].includes(bestaand.status)) throw new Fout(409, `Een ${bestaand.status} event kun je niet meer wijzigen`);
  const naam = data.naam ?? bestaand?.naam;
  const datum_van = data.datum_van ?? bestaand?.datum_van;
  const datum_tot = data.datum_tot || (data.datum_van ? data.datum_van : bestaand?.datum_tot);
  if (!naam || !datum_van) throw new Fout(400, 'naam en datum zijn verplicht');
  if (datum_tot < datum_van) throw new Fout(400, 'De einddatum ligt voor de begindatum');
  const locatie = data.locatie ? locatieOp(data.locatie) : bestaand ? locatieOp(bestaand.locatie_id) : db.prepare('SELECT * FROM locaties WHERE actief = 1 ORDER BY id LIMIT 1').get();
  if (!locatie) throw new Fout(400, 'Maak eerst een locatie aan');
  if (bestaand?.status === 'uitgegeven' && locatie.id !== bestaand.locatie_id) throw new Fout(409, 'De uitgiftelocatie ligt vast zodra het event is uitgegeven');
  const retour = data.retour_locatie !== undefined ? (data.retour_locatie ? locatieOp(data.retour_locatie).id : null) : bestaand?.retour_locatie_id ?? null;
  const v = (k) => (data[k] !== undefined ? (data[k] === '' ? null : data[k]) : bestaand?.[k] ?? null);
  const wijn_soort = v('wijn_soort') || 'verkoop';
  if (!['verkoop', 'proeverij'].includes(wijn_soort)) throw new Fout(400, 'wijn_soort moet verkoop of proeverij zijn');

  return db.transaction(() => {
    let evId = bestaand?.id;
    const velden = [naam, datum_van, datum_tot, v('klant'), v('plaats'), v('contact'), v('opmerking'), locatie.id, retour, v('wijn_bedrijf'), v('wijn_locatie'), wijn_soort];
    if (bestaand) {
      db.prepare(`UPDATE events SET naam=?, datum_van=?, datum_tot=?, klant=?, plaats=?, contact=?, opmerking=?, locatie_id=?, retour_locatie_id=?,
        wijn_bedrijf=?, wijn_locatie=?, wijn_soort=? WHERE id=?`).run(...velden, evId);
    } else {
      evId = Number(db.prepare(`INSERT INTO events (naam, datum_van, datum_tot, klant, plaats, contact, opmerking, locatie_id, retour_locatie_id,
        wijn_bedrijf, wijn_locatie, wijn_soort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(...velden).lastInsertRowid);
      db.prepare('UPDATE events SET wijn_referentie = ? WHERE id = ?').run(`${process.env.EVENT_PREFIX || 'EVT'}-${evId}`, evId);
    }
    if (Array.isArray(data.regels)) regelsZetten(evId, data.regels);
    return event(evId);
  })();
}

// Regels vervangen door de opgegeven lijst. Regels die al zijn meegegeven blijven bestaan.
function regelsZetten(evId, regels) {
  const huidig = db.prepare('SELECT * FROM event_regels WHERE event_id = ?').all(evId);
  const sleutel = (r) => (r.artikel_id ? 'a' + Number(r.artikel_id) : 'w' + r.wijn_sku);
  const nieuw = new Map();
  for (const r of regels) {
    if (!r.artikel_id && !r.wijn_sku) throw new Fout(400, 'Elke regel heeft een artikel of een wijn nodig');
    if (r.artikel_id) artikelOp(r.artikel_id);
    const k = sleutel(r);
    const gepland = geheel(leeg(r.gepland) ? 0 : r.gepland, `Aantal voor ${r.wijn_naam || r.wijn_sku || artikelOp(r.artikel_id).naam}`);
    if (nieuw.has(k)) nieuw.get(k).gepland += gepland;
    else nieuw.set(k, { ...r, gepland });
  }
  for (const h of huidig) {
    if (nieuw.has(sleutel(h))) continue;
    if (h.meegegeven && h.artikel_id) throw new Fout(409, 'Een regel die al is meegegeven kun je niet weghalen; zet het aantal bij het terugtellen');
    db.prepare('DELETE FROM event_regels WHERE id = ?').run(h.id);
  }
  for (const [k, r] of nieuw) {
    const h = huidig.find((x) => sleutel(x) === k);
    if (h) db.prepare('UPDATE event_regels SET gepland = ?, opmerking = ?, wijn_naam = COALESCE(?, wijn_naam) WHERE id = ?')
      .run(r.gepland, r.opmerking ?? h.opmerking, r.wijn_naam ?? null, h.id);
    else db.prepare('INSERT INTO event_regels (event_id, artikel_id, wijn_sku, wijn_naam, gepland, opmerking) VALUES (?,?,?,?,?,?)')
      .run(evId, r.artikel_id ? Number(r.artikel_id) : null, r.artikel_id ? null : String(r.wijn_sku), r.artikel_id ? null : r.wijn_naam ?? null,
        r.gepland, r.opmerking ?? null);
  }
}

// Meegegeven aantallen zetten. Het verschil met wat al was meegegeven gaat van de uitgiftelocatie af.
function meegevenBoeken(ev, regels) {
  for (const inv of regels) {
    const r = db.prepare('SELECT * FROM event_regels WHERE id = ? AND event_id = ?').get(Number(inv.id), ev.id);
    if (!r) throw new Fout(404, 'Onbekende regel');
    if (leeg(inv.meegegeven)) continue;
    const nieuw = geheel(inv.meegegeven, `Meegegeven ${r.wijn_naam || r.wijn_sku || artikelOp(r.artikel_id).naam}`);
    const verschil = nieuw - (r.meegegeven || 0);
    db.prepare('UPDATE event_regels SET meegegeven = ? WHERE id = ?').run(nieuw, r.id);
    if (r.artikel_id && verschil) boek({ artikel_id: r.artikel_id, locatie_id: ev.locatie_id, aantal: -verschil, type: 'event_uit', event_id: ev.id,
      referentie: ev.wijn_referentie, opmerking: ev.naam });
  }
  // Regels zonder ingevuld aantal gaan mee zoals gepland
  for (const r of db.prepare('SELECT * FROM event_regels WHERE event_id = ? AND meegegeven IS NULL').all(ev.id)) {
    db.prepare('UPDATE event_regels SET meegegeven = gepland WHERE id = ?').run(r.id);
    if (r.artikel_id && r.gepland) boek({ artikel_id: r.artikel_id, locatie_id: ev.locatie_id, aantal: -r.gepland, type: 'event_uit', event_id: ev.id,
      referentie: ev.wijn_referentie, opmerking: ev.naam });
  }
}

// Uitgeven (laden): de spullen gaan de deur uit. Kan ook later nog worden aangepast (nalevering).
function uitgeven(id, { regels = [] } = {}) {
  const ev = event(id);
  if (!['gepland', 'uitgegeven'].includes(ev.status)) throw new Fout(409, `Dit event is ${ev.status}`);
  return db.transaction(() => {
    meegevenBoeken(ev, regels);
    if (ev.status === 'gepland') db.prepare("UPDATE events SET status = 'uitgegeven', uitgegeven_op = datetime('now') WHERE id = ?").run(ev.id);
    return event(ev.id);
  })();
}

// Terugtellen: tussentijds opslaan of afsluiten. Met afsluiten gaat het retour weer op voorraad en is het verschil verbruikt.
function terugtellen(id, { regels = [], retour_locatie, afsluiten = false } = {}) {
  const ev = event(id);
  if (!['gepland', 'uitgegeven'].includes(ev.status)) throw new Fout(409, `Dit event is ${ev.status}`);
  const retourLoc = retour_locatie ? locatieOp(retour_locatie) : locatieOp(ev.retour_locatie_id || ev.locatie_id);
  return db.transaction(() => {
    db.prepare('UPDATE events SET retour_locatie_id = ? WHERE id = ?').run(retourLoc.id, ev.id);
    for (const inv of regels) {
      const r = db.prepare('SELECT * FROM event_regels WHERE id = ? AND event_id = ?').get(Number(inv.id), ev.id);
      if (!r) throw new Fout(404, 'Onbekende regel');
      const naam = r.wijn_naam || r.wijn_sku || artikelOp(r.artikel_id).naam;
      const retour = leeg(inv.retour) ? null : geheel(inv.retour, `Retour ${naam}`);
      const breuk = leeg(inv.breuk) ? 0 : geheel(inv.breuk, `Breuk ${naam}`);
      db.prepare('UPDATE event_regels SET retour = ?, breuk = ?, opmerking = COALESCE(?, opmerking) WHERE id = ?').run(retour, breuk, inv.opmerking ?? null, r.id);
    }
    if (!afsluiten) return event(ev.id);
    // Meegegeven bijwerken (vergeten nalevering) en ontbrekende uitgifte alsnog boeken
    meegevenBoeken(ev, regels.filter((r) => !leeg(r.meegegeven)));
    for (const r of db.prepare('SELECT er.*, a.naam FROM event_regels er LEFT JOIN artikelen a ON a.id = er.artikel_id WHERE event_id = ?').all(ev.id)) {
      const terug = (r.retour ?? 0) + r.breuk;
      if (terug > r.meegegeven) throw new Fout(400, `${r.naam || r.wijn_naam || r.wijn_sku}: er is meer terug (${terug}) dan meegegeven (${r.meegegeven}). Pas het meegegeven aantal aan.`);
      if (r.retour == null) db.prepare('UPDATE event_regels SET retour = 0 WHERE id = ?').run(r.id);
      if (r.artikel_id && r.retour) boek({ artikel_id: r.artikel_id, locatie_id: retourLoc.id, aantal: r.retour, type: 'event_retour', event_id: ev.id,
        referentie: ev.wijn_referentie, opmerking: ev.naam });
    }
    db.prepare("UPDATE events SET status = 'afgesloten', afgesloten_op = datetime('now') WHERE id = ?").run(ev.id);
    return event(ev.id);
  })();
}

function annuleren(id) {
  const ev = event(id);
  if (ev.status !== 'gepland') throw new Fout(409, ev.status === 'uitgegeven' ? 'Dit event is al uitgegeven: tel het terug en sluit het af' : `Dit event is al ${ev.status}`);
  db.prepare("UPDATE events SET status = 'geannuleerd' WHERE id = ?").run(ev.id);
  return event(ev.id);
}
function verwijderen(id) {
  const ev = event(id);
  if (!['gepland', 'geannuleerd'].includes(ev.status)) throw new Fout(409, 'Alleen een gepland of geannuleerd event kan weg');
  if (ev.wijn_status === 'ok' && ev.regels.some((r) => r.wijn_sku) && ev.status === 'gepland') {
    throw new Fout(409, 'Annuleer het event eerst, zodat de wijnreservering vervalt');
  }
  db.prepare('DELETE FROM events WHERE id = ?').run(ev.id);
  return { ok: true };
}

// Event kopiëren als nieuw event (bv. jaarlijks terugkerend), met dezelfde regels
function kopieer(id, { naam, datum_van, datum_tot } = {}) {
  const ev = event(id);
  return eventOpslaan({ naam: naam || `${ev.naam} (kopie)`, datum_van: datum_van || vandaag(), datum_tot: datum_tot || datum_van || vandaag(),
    klant: ev.klant, plaats: ev.plaats, contact: ev.contact, opmerking: ev.opmerking, locatie: ev.locatie, retour_locatie: ev.retour_locatie || '',
    wijn_bedrijf: ev.wijn_bedrijf, wijn_locatie: ev.wijn_locatie, wijn_soort: ev.wijn_soort,
    regels: ev.regels.map((r) => ({ artikel_id: r.artikel_id, wijn_sku: r.wijn_sku, wijn_naam: r.wijn_naam,
      // na afloop: wat echt nodig was is een goede schatting voor de volgende keer
      gepland: ev.status === 'afgesloten' ? Math.max(r.verbruikt + (r.soort === 'retour' ? r.retour ?? 0 : 0), 0) || r.gepland : r.gepland })) });
}

// ---------- Wijnen op het event: synchroniseren met de wijnvoorraad ----------
// gepland/uitgegeven → reservering op de actuele aantallen; afgesloten → verbruik en breuk afboeken, rest vrijgeven;
// geannuleerd → reservering vrijgeven. Alles is veilig te herhalen (zelfde referentie, geen dubbele boekingen).
async function wijnSync(id) {
  const ev = event(id);
  const wijnen = ev.regels.filter((r) => r.wijn_sku);
  const zet = (status, fout = null, stand = null) => db.prepare("UPDATE events SET wijn_status = ?, wijn_fout = ?, wijn_stand = ?, wijn_tijd = datetime('now') WHERE id = ?")
    .run(status, fout, stand, ev.id);
  if (!wijnen.length && !ev.wijn_status) return event(ev.id); // nooit wijnen gehad: niets te doen
  if (!wijn.actief()) { zet('fout', 'De koppeling met de wijnvoorraad is niet ingesteld'); return event(ev.id); }
  const ref = ev.wijn_referentie, b = ev.wijn_bedrijf, loc = ev.wijn_locatie;
  try {
    if (['gepland', 'uitgegeven'].includes(ev.status)) {
      const regels = wijnen.map((r) => ({ sku: r.wijn_sku, aantal: r.meegegeven ?? r.gepland }));
      const stand = JSON.stringify({ b, loc, regels });
      if (ev.wijn_status === 'ok' && ev.wijn_stand === stand) return event(ev.id); // niets veranderd
      await wijn.reserveringZetten(b, ref, regels, loc);
      zet('ok', null, stand);
      return event(ev.id);
    } else if (ev.status === 'afgesloten') {
      const sorteer = (l) => l.sort((x, y) => x.sku.localeCompare(y.sku));
      const verbruik = sorteer(wijnen.filter((r) => r.verbruikt > 0).map((r) => ({ sku: r.wijn_sku, aantal: r.verbruikt })));
      const breuk = sorteer(wijnen.filter((r) => r.breuk > 0).map((r) => ({ sku: r.wijn_sku, aantal: r.breuk })));
      if (verbruik.length) await wijn.verkoop(b, { referentie: ref, type: ev.wijn_soort, regels: verbruik, locatie: loc || undefined, reservering_vrijgeven: true });
      if (breuk.length) await wijn.verkoop(b, { referentie: ref, type: 'breuk', regels: breuk, locatie: loc || undefined, reservering_vrijgeven: true });
      await wijn.reserveringVrijgeven(b, ref);
    } else if (ev.status === 'geannuleerd') {
      await wijn.reserveringVrijgeven(b, ref);
    }
    zet(wijnen.length || ev.wijn_status ? 'ok' : null);
  } catch (e) {
    zet('fout', e.message);
  }
  return event(ev.id);
}

// ---------- Tellingen per locatie ----------
function telling(id) {
  const t = db.prepare('SELECT t.*, l.code AS locatie, l.naam AS locatie_naam, l.wijn_locatie FROM tellingen t JOIN locaties l ON l.id = t.locatie_id WHERE t.id = ?').get(Number(id));
  if (!t) throw new Fout(404, 'Telling niet gevonden');
  const geteld = db.prepare('SELECT * FROM telling_regels WHERE telling_id = ?').all(t.id);
  const perArtikel = new Map(geteld.filter((r) => r.artikel_id).map((r) => [r.artikel_id, r]));
  const stand = new Map(db.prepare('SELECT artikel_id, SUM(aantal) AS n FROM mutaties WHERE locatie_id = ? GROUP BY artikel_id').all(t.locatie_id).map((r) => [r.artikel_id, r.n]));
  const artikelen = t.status === 'verwerkt'
    ? db.prepare('SELECT * FROM artikelen WHERE id IN (SELECT artikel_id FROM telling_regels WHERE telling_id = ?) ORDER BY categorie, naam').all(t.id)
    : db.prepare('SELECT * FROM artikelen WHERE actief = 1 ORDER BY categorie, naam').all();
  t.regels = artikelen.map((a) => {
    const r = perArtikel.get(a.id);
    const systeem = t.status === 'verwerkt' ? r?.systeem ?? 0 : stand.get(a.id) || 0;
    return { artikel_id: a.id, code: a.code, naam: a.naam, categorie: a.categorie, eenheid: a.eenheid, verpakking: a.verpakking, per_verpakking: a.per_verpakking,
      kostprijs: a.kostprijs, systeem, geteld: r?.geteld ?? null, verschil: r?.geteld != null ? r.geteld - systeem : null };
  });
  t.wijnen = geteld.filter((r) => r.wijn_sku).map((r) => ({ wijn_sku: r.wijn_sku, wijn_naam: r.wijn_naam, geteld: r.geteld, systeem: r.systeem,
    verschil: r.geteld != null && r.systeem != null ? r.geteld - r.systeem : null }));
  return t;
}
function tellingen() {
  return db.prepare(`SELECT t.*, l.naam AS locatie_naam, l.code AS locatie,
      (SELECT COUNT(*) FROM telling_regels r WHERE r.telling_id = t.id AND r.geteld IS NOT NULL) AS geteld,
      (SELECT COUNT(*) FROM telling_regels r WHERE r.telling_id = t.id AND r.geteld IS NOT NULL AND r.systeem IS NOT NULL AND r.geteld <> r.systeem) AS verschillen
    FROM tellingen t JOIN locaties l ON l.id = t.locatie_id ORDER BY t.status = 'verwerkt', t.id DESC LIMIT 200`).all();
}
// Nieuwe telling; per locatie is er hooguit één open telling, zodat meerdere tellers aan dezelfde lijst werken
function tellingMaken({ locatie, opmerking }) {
  const l = locatieOp(locatie);
  const open = db.prepare("SELECT id FROM tellingen WHERE locatie_id = ? AND status = 'concept'").get(l.id);
  if (open) return telling(open.id);
  return telling(db.prepare('INSERT INTO tellingen (locatie_id, opmerking) VALUES (?,?)').run(l.id, opmerking || null).lastInsertRowid);
}
function telRonde({ opmerking } = {}) {
  return db.transaction(() => db.prepare('SELECT code FROM locaties WHERE actief = 1 ORDER BY id').all().map((l) => tellingMaken({ locatie: l.code, opmerking })))();
}
function tellingOpslaan(id, { regels = [], wijnen = [], opmerking }) {
  const t = telling(id);
  if (t.status !== 'concept') throw new Fout(409, 'Deze telling is al verwerkt');
  db.transaction(() => {
    if (opmerking !== undefined) db.prepare('UPDATE tellingen SET opmerking = ? WHERE id = ?').run(opmerking || null, t.id);
    for (const r of regels) {
      const geteld = leeg(r.geteld) ? null : geheel(r.geteld, `Geteld ${artikelOp(r.artikel_id).naam}`);
      db.prepare(`INSERT INTO telling_regels (telling_id, artikel_id, geteld) VALUES (?,?,?)
        ON CONFLICT(telling_id, artikel_id) DO UPDATE SET geteld = excluded.geteld`).run(t.id, Number(r.artikel_id), geteld);
    }
    for (const w of wijnen) {
      const geteld = leeg(w.geteld) ? null : geheel(w.geteld, `Geteld ${w.wijn_naam || w.wijn_sku}`);
      db.prepare(`INSERT INTO telling_regels (telling_id, wijn_sku, wijn_naam, geteld, systeem) VALUES (?,?,?,?,?)
        ON CONFLICT(telling_id, wijn_sku) DO UPDATE SET geteld = excluded.geteld, systeem = excluded.systeem, wijn_naam = excluded.wijn_naam`)
        .run(t.id, String(w.wijn_sku), w.wijn_naam ?? null, geteld, leeg(w.systeem) ? null : Number(w.systeem));
    }
  })();
  return telling(t.id);
}
// Verwerken: per getelde regel het verschil met het systeem boeken. Met ontbrekend_is_nul gaan niet-getelde artikelen naar 0.
function tellingVerwerken(id, { ontbrekend_is_nul = false, ...rest } = {}) {
  tellingOpslaan(id, rest);
  const t = telling(id);
  return db.transaction(() => {
    for (const r of t.regels) {
      let geteld = r.geteld;
      if (geteld == null) {
        if (!ontbrekend_is_nul || !r.systeem) { db.prepare('DELETE FROM telling_regels WHERE telling_id = ? AND artikel_id = ?').run(t.id, r.artikel_id); continue; }
        geteld = 0;
      }
      db.prepare(`INSERT INTO telling_regels (telling_id, artikel_id, geteld, systeem) VALUES (?,?,?,?)
        ON CONFLICT(telling_id, artikel_id) DO UPDATE SET geteld = excluded.geteld, systeem = excluded.systeem`).run(t.id, r.artikel_id, geteld, r.systeem);
      if (geteld !== r.systeem) boek({ artikel_id: r.artikel_id, locatie_id: t.locatie_id, aantal: geteld - r.systeem, type: 'telling', telling_id: t.id,
        referentie: `TELLING-${t.id}`, opmerking: t.opmerking || 'Telling ' + t.locatie_naam });
    }
    db.prepare('DELETE FROM telling_regels WHERE telling_id = ? AND wijn_sku IS NOT NULL AND geteld IS NULL').run(t.id);
    db.prepare("UPDATE tellingen SET status = 'verwerkt', verwerkt_op = datetime('now') WHERE id = ?").run(t.id);
    return telling(t.id);
  })();
}
// Getelde wijnen naar de wijnvoorraad sturen (na het verwerken; veilig te herhalen, want daar wordt het verschil opnieuw berekend)
async function tellingWijnSync(id) {
  const t = telling(id);
  const wijnen = t.wijnen.filter((w) => w.geteld != null);
  if (!wijnen.length) return t;
  try {
    if (!t.wijn_locatie) throw new Fout(400, `Locatie ${t.locatie_naam} is niet gekoppeld aan een locatie in de wijnvoorraad`);
    await wijn.telling({ locatie: t.wijn_locatie, regels: wijnen.map((w) => ({ sku: w.wijn_sku, geteld: w.geteld })),
      opmerking: `Telling ${t.locatie_naam} (eventvoorraad #${t.id})` });
    db.prepare("UPDATE tellingen SET wijn_status = 'ok', wijn_fout = NULL WHERE id = ?").run(t.id);
  } catch (e) {
    db.prepare("UPDATE tellingen SET wijn_status = 'fout', wijn_fout = ? WHERE id = ?").run(e.message, t.id);
  }
  return telling(t.id);
}

module.exports = {
  Fout, rond, vandaag, locatieOp, locatieOpslaan, artikelOp, artikelOpslaan, codeVoorstel, saldo, boek, voorraad, beschikbaarheid,
  event, events, eventOpslaan, uitgeven, terugtellen, annuleren, verwijderen, kopieer, wijnSync,
  telling, tellingen, tellingMaken, telRonde, tellingOpslaan, tellingVerwerken, tellingWijnSync,
};
