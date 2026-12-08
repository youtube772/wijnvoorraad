// Events: wijn gaat mee naar een event en wat terugkomt wordt teruggeteld. Alleen wat op is, wordt gefactureerd.
//
//   gepland      flessen zijn gereserveerd op de bronlocatie (op naam van het uitvoerende bedrijf)
//   uitgeleverd  flessen staan op de locatie EVENTS; eigen voorraad eerst, dan die van Vinonair
//   teruggeteld  verbruik en breuk zijn afgeboekt, de rest is terug naar de magazijnlocatie
//   gefactureerd de factuur is gemaakt door het uitvoerende bedrijf
//
// Gaat het event via Bevco en zijn er flessen van Vinonair gebruikt, dan komen die vanzelf in de
// maandelijkse doorbelasting van Vinonair aan Bevco, net als elke andere verkoop.
const db = require('./db');
const s = require('./services');

db.exec(`
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  naam TEXT NOT NULL,
  datum TEXT,
  bedrijf_id INTEGER NOT NULL REFERENCES bedrijven(id),   -- wie het event uitvoert en factureert
  locatie_id INTEGER NOT NULL REFERENCES locaties(id),    -- waar de flessen vandaan komen en naar terug gaan
  klant_naam TEXT, klant_adres TEXT, klant_btw TEXT, klant_email TEXT, contactpersoon TEXT,
  status TEXT NOT NULL DEFAULT 'gepland' CHECK (status IN ('gepland','uitgeleverd','teruggeteld','gefactureerd','geannuleerd')),
  factuur_id INTEGER REFERENCES facturen(id),
  opmerking TEXT,
  aangemaakt TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS event_regels (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  wijn_id INTEGER NOT NULL REFERENCES wijnen(id),
  besteld INTEGER NOT NULL DEFAULT 0,
  meegegeven INTEGER NOT NULL DEFAULT 0,
  retour INTEGER, breuk INTEGER,
  prijs REAL,
  UNIQUE (event_id, wijn_id)
);
`);

const EVENTLOC = 'EVENTS';
const ref = (id) => `EVENT-${id}`;

function eventLocatie() {
  let l = db.prepare('SELECT * FROM locaties WHERE code = ?').get(EVENTLOC);
  if (!l) {
    db.prepare('INSERT INTO locaties (code, naam) VALUES (?, ?)').run(EVENTLOC, 'Op events (onderweg)');
    l = db.prepare('SELECT * FROM locaties WHERE code = ?').get(EVENTLOC);
  }
  return l;
}

function event(id, bedrijf) {
  const e = db.prepare(`SELECT e.*, b.code AS bedrijf, b.naam AS bedrijf_naam, l.code AS locatie, l.naam AS locatie_naam, f.nummer AS factuur
    FROM events e JOIN bedrijven b ON b.id = e.bedrijf_id JOIN locaties l ON l.id = e.locatie_id LEFT JOIN facturen f ON f.id = e.factuur_id
    WHERE e.id = ?`).get(id);
  if (!e || (bedrijf && !bedrijf.admin && e.bedrijf_id !== bedrijf.id)) throw new s.Fout(404, 'Event niet gevonden');
  e.regels = db.prepare(`SELECT r.*, w.sku, w.naam, w.jaargang FROM event_regels r JOIN wijnen w ON w.id = r.wijn_id
    WHERE r.event_id = ? ORDER BY r.id`).all(id).map((r) => ({ ...r,
    verbruikt: r.retour == null ? null : r.meegegeven - r.retour - (r.breuk || 0) }));
  // beschikbaar voor dit bedrijf op de bronlocatie (de reservering van dit event is daar al van af)
  const uitvoerder = { id: e.bedrijf_id };
  for (const r of e.regels) r.beschikbaar = s.voorraad({ sku: r.sku, locatie: e.locatie, voor_bedrijf: uitvoerder })[0]?.beschikbaar ?? 0;
  e.totaal = s.rond(e.regels.reduce((n, r) => n + (r.verbruikt ?? r.besteld) * (r.prijs || 0), 0));
  return e;
}

function events(bedrijf, { status } = {}) {
  const ids = db.prepare(`SELECT id FROM events WHERE (? IS NULL OR bedrijf_id = ?) AND (? IS NULL OR status = ?)
    ORDER BY CASE WHEN status IN ('gepland','uitgeleverd') THEN 0 ELSE 1 END, datum DESC, id DESC`)
    .all(...(bedrijf.admin ? [null, null] : [bedrijf.id, bedrijf.id]), status ?? null, status ?? null);
  return ids.map((r) => event(r.id));
}

// Regels controleren en de standaardprijs van het uitvoerende bedrijf voorstellen
function regelsUitwerken(bedrijfId, regels) {
  if (!Array.isArray(regels)) throw new s.Fout(400, 'regels is verplicht');
  const gezien = new Set();
  return regels.filter((r) => r.sku).map((r) => {
    const w = s.wijnOpSku(r.sku);
    if (gezien.has(w.id)) throw new s.Fout(400, `${r.sku} staat dubbel in de lijst`);
    gezien.add(w.id);
    const besteld = Number(r.besteld ?? r.aantal ?? 0);
    if (!Number.isInteger(besteld) || besteld < 0) throw new s.Fout(400, `Ongeldig aantal voor ${r.sku}`);
    const standaard = db.prepare('SELECT verkoopprijs FROM prijzen WHERE wijn_id = ? AND bedrijf_id = ?').get(w.id, bedrijfId)?.verkoopprijs ?? null;
    const prijs = r.prijs === '' || r.prijs == null ? standaard : Number(r.prijs);
    if (prijs != null && (!Number.isFinite(prijs) || prijs < 0)) throw new s.Fout(400, `Ongeldige prijs voor ${r.sku}`);
    return { wijn: w, besteld, prijs };
  });
}

// Reservering gelijkzetten met de bestelde aantallen (alleen zolang het event gepland is)
function reserveren(e) {
  const b = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id);
  const regels = db.prepare('SELECT w.sku, r.besteld AS aantal FROM event_regels r JOIN wijnen w ON w.id = r.wijn_id WHERE r.event_id = ?').all(e.id);
  const loc = db.prepare('SELECT code FROM locaties WHERE id = ?').get(e.locatie_id).code;
  // ook bij een tekort plannen: de beschikbare voorraad wordt dan negatief en dat is overal zichtbaar
  s.vrijgeven(b, { referentie: ref(e.id) });
  for (const r of regels.filter((x) => x.aantal > 0)) s.afboekenVerdeeld(b, { sku: r.sku, aantal: r.aantal, locatie: loc, type: 'reservering',
    referentie: ref(e.id), bron: 'event', negatief_toestaan: true });
}

function eventAanmaken(bedrijf, d) {
  if (!d.naam) throw new s.Fout(400, 'Geef het event een naam');
  const uitvoerder = bedrijf.admin ? s.bedrijfOpCode(d.bedrijf || s.inkoper().code) : bedrijf;
  const loc = s.locatieOpCode(d.locatie || db.prepare("SELECT code FROM locaties WHERE code != ? ORDER BY id").get(EVENTLOC).code);
  if (loc.code === EVENTLOC) throw new s.Fout(400, 'Kies een magazijnlocatie als bron');
  return db.transaction(() => {
    const regels = regelsUitwerken(uitvoerder.id, d.regels || []);
    const r = db.prepare(`INSERT INTO events (naam, datum, bedrijf_id, locatie_id, klant_naam, klant_adres, klant_btw, klant_email, contactpersoon, opmerking)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(d.naam, d.datum || null, uitvoerder.id, loc.id, d.klant_naam || null, d.klant_adres || null,
      d.klant_btw || null, d.klant_email || null, d.contactpersoon || null, d.opmerking || null);
    for (const g of regels) db.prepare('INSERT INTO event_regels (event_id, wijn_id, besteld, prijs) VALUES (?,?,?,?)').run(r.lastInsertRowid, g.wijn.id, g.besteld, g.prijs);
    const e = db.prepare('SELECT * FROM events WHERE id = ?').get(r.lastInsertRowid);
    reserveren(e);
    return event(e.id);
  })();
}

// Gegevens en/of regels wijzigen. Regels: zolang gepland vrij; na uitleveren alleen prijzen, bestelde aantallen en nieuwe wijnen.
function eventWijzigen(bedrijf, id, d) {
  const e = event(id, bedrijf);
  if (['gefactureerd', 'geannuleerd'].includes(e.status)) throw new s.Fout(409, `Dit event is ${e.status}`);
  return db.transaction(() => {
    const velden = ['naam', 'datum', 'klant_naam', 'klant_adres', 'klant_btw', 'klant_email', 'contactpersoon', 'opmerking'].filter((k) => d[k] !== undefined);
    if (velden.length) db.prepare(`UPDATE events SET ${velden.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`)
      .run({ ...Object.fromEntries(velden.map((k) => [k, d[k] === '' ? null : d[k]])), id });
    if (e.status === 'gepland' && (d.bedrijf || d.locatie)) {
      const nb = d.bedrijf && bedrijf.admin ? s.bedrijfOpCode(d.bedrijf) : null, nl = d.locatie ? s.locatieOpCode(d.locatie) : null;
      if (nl?.code === EVENTLOC) throw new s.Fout(400, 'Kies een magazijnlocatie als bron');
      if (nb && nb.id !== e.bedrijf_id) s.vrijgeven(db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id), { referentie: ref(id) });
      db.prepare('UPDATE events SET bedrijf_id = COALESCE(?, bedrijf_id), locatie_id = COALESCE(?, locatie_id) WHERE id = ?').run(nb?.id ?? null, nl?.id ?? null, id);
    }
    if (d.regels) {
      if (e.status === 'teruggeteld') throw new s.Fout(409, 'Het event is al teruggeteld; pas alleen prijzen aan');
      const nieuw = regelsUitwerken(db.prepare('SELECT bedrijf_id FROM events WHERE id = ?').get(id).bedrijf_id, d.regels);
      for (const oud of e.regels) {
        if (!nieuw.some((n) => n.wijn.id === oud.wijn_id)) {
          if (oud.meegegeven > 0) throw new s.Fout(409, `${oud.sku} is al meegegeven en kan niet worden verwijderd`);
          db.prepare('DELETE FROM event_regels WHERE id = ?').run(oud.id);
        }
      }
      for (const n of nieuw) db.prepare(`INSERT INTO event_regels (event_id, wijn_id, besteld, prijs) VALUES (?,?,?,?)
        ON CONFLICT(event_id, wijn_id) DO UPDATE SET besteld = excluded.besteld, prijs = excluded.prijs`).run(id, n.wijn.id, n.besteld, n.prijs);
    } else if (d.prijzen) { // alleen prijzen, ook na terugtellen
      for (const [sku, prijs] of Object.entries(d.prijzen)) db.prepare('UPDATE event_regels SET prijs = ? WHERE event_id = ? AND wijn_id = ?')
        .run(prijs === '' || prijs == null ? null : Number(prijs), id, s.wijnOpSku(sku).id);
    }
    const na = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
    if (na.status === 'gepland') reserveren(na);
    return event(id);
  })();
}

// Flessen meegeven (kan vaker, bv. bijleveren tijdens het event). Zonder aantallen: wat besteld is en nog niet mee is.
function meegeven(bedrijf, id, { regels } = {}) {
  const e = event(id, bedrijf);
  if (!['gepland', 'uitgeleverd'].includes(e.status)) throw new s.Fout(409, `Dit event is ${e.status}`);
  const uitvoerder = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id);
  const ev = eventLocatie();
  const aantallen = regels ? new Map(regels.map((r) => [r.sku, Number(r.aantal)])) : null;
  return db.transaction(() => {
    s.vrijgeven(uitvoerder, { referentie: ref(id) }); // de reservering wordt nu echte beweging
    let totaal = 0;
    for (const r of e.regels) {
      const n = aantallen ? aantallen.get(r.sku) ?? 0 : Math.max(0, r.besteld - r.meegegeven);
      if (!Number.isInteger(n) || n < 0) throw new s.Fout(400, `Ongeldig aantal voor ${r.sku}`);
      if (!n) continue;
      const af = s.afboekenVerdeeld(uitvoerder, { sku: r.sku, aantal: n, locatie: e.locatie, type: 'overboeking', referentie: ref(id), bron: 'event', opmerking: `naar event ${e.naam}` });
      for (const m of af) s.boek({ sku: r.sku, locatie: ev.code, eigenaar: m.eigenaar_id, aantal: -m.aantal, type: 'overboeking',
        bedrijf_id: uitvoerder.id, referentie: ref(id), bron: 'event', opmerking: `voor event ${e.naam}` });
      db.prepare('UPDATE event_regels SET meegegeven = meegegeven + ?, besteld = MAX(besteld, meegegeven + ?) WHERE id = ?').run(n, n, r.id);
      totaal += n;
    }
    if (!totaal) throw new s.Fout(400, 'Er is niets om mee te geven');
    db.prepare("UPDATE events SET status = 'uitgeleverd' WHERE id = ?").run(id);
    return event(id);
  })();
}

// Wat er van dit event nog op de locatie EVENTS staat, per wijn en eigenaar
function opLocatie(id) {
  return db.prepare(`SELECT m.wijn_id, m.eigenaar_id, SUM(m.aantal) AS n FROM mutaties m JOIN locaties l ON l.id = m.locatie_id
    WHERE l.code = ? AND m.referentie = ? GROUP BY m.wijn_id, m.eigenaar_id HAVING n > 0`).all(EVENTLOC, ref(id));
}

// Terugtellen: per wijn het aantal dat terugkomt en eventueel breuk. Verbruik = meegegeven - retour - breuk.
// Verbruik en breuk komen eerst uit de eigen flessen van het uitvoerende bedrijf, dan uit die van Vinonair.
function terugtellen(bedrijf, id, { regels, terug_locatie }) {
  const e = event(id, bedrijf);
  if (e.status !== 'uitgeleverd') throw new s.Fout(409, e.status === 'gepland' ? 'Er is nog niets meegegeven' : `Dit event is al ${e.status}`);
  if (!Array.isArray(regels)) throw new s.Fout(400, 'regels is verplicht');
  const uitvoerder = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id);
  const terug = terug_locatie ? s.locatieOpCode(terug_locatie) : s.locatieOpCode(e.locatie);
  if (terug.code === EVENTLOC) throw new s.Fout(400, 'Kies een magazijnlocatie om naar terug te boeken');
  const ev = eventLocatie();
  const telling = new Map(regels.map((r) => [r.sku, r]));
  const volgorde = [uitvoerder.id, s.inkoper().id];
  return db.transaction(() => {
    const voorraad = opLocatie(id);
    for (const r of e.regels.filter((x) => x.meegegeven > 0)) {
      const t = telling.get(r.sku);
      if (!t) throw new s.Fout(400, `Vul het teruggetelde aantal in voor ${r.naam}`);
      const retour = Number(t.retour), breuk = Number(t.breuk || 0);
      if (![retour, breuk].every((n) => Number.isInteger(n) && n >= 0)) throw new s.Fout(400, `Ongeldig aantal bij ${r.naam}`);
      if (retour + breuk > r.meegegeven) throw new s.Fout(400, `${r.naam}: terug (${retour}) plus breuk (${breuk}) is meer dan meegegeven (${r.meegegeven})`);
      const verbruikt = r.meegegeven - retour - breuk;
      // per eigenaar: eerst verbruik, dan breuk, de rest gaat terug
      const delen = voorraad.filter((v) => v.wijn_id === r.wijn_id)
        .sort((a, b) => (volgorde.indexOf(a.eigenaar_id) + 99) % 99 - (volgorde.indexOf(b.eigenaar_id) + 99) % 99);
      let nogVerbruik = verbruikt, nogBreuk = breuk;
      for (const d of delen) {
        let n = d.n;
        const v = Math.min(n, nogVerbruik); n -= v; nogVerbruik -= v;
        const b = Math.min(n, nogBreuk); n -= b; nogBreuk -= b;
        const boek = (aantal, type, locatie, opmerking) => aantal && s.boek({ sku: r.sku, locatie, eigenaar: d.eigenaar_id, aantal, type,
          bedrijf_id: uitvoerder.id, referentie: ref(id), bron: 'event', opmerking, negatief_toestaan: true });
        boek(-v, 'verkoop', ev.code, `verbruikt op ${e.naam}`);
        boek(-b, 'breuk', ev.code, `breuk op ${e.naam}`);
        if (n) { boek(-n, 'overboeking', ev.code, `terug van ${e.naam}`); boek(n, 'overboeking', terug.code, `terug van ${e.naam}`); }
      }
      if (nogVerbruik || nogBreuk) throw new s.Fout(409, `${r.naam}: er staan minder flessen op EVENTS dan meegegeven; controleer de voorraad`);
      db.prepare('UPDATE event_regels SET retour = ?, breuk = ? WHERE id = ?').run(retour, breuk, r.id);
    }
    db.prepare("UPDATE event_regels SET retour = 0, breuk = 0 WHERE event_id = ? AND meegegeven = 0").run(id);
    db.prepare("UPDATE events SET status = 'teruggeteld' WHERE id = ?").run(id);
    return event(id);
  })();
}

// Factuur aan de klant door het uitvoerende bedrijf; extra regels (bv. glasverhuur, bezorging) kunnen mee
function factureren(bedrijf, id, { extra = [], betaaltermijn, datum } = {}) {
  const e = event(id, bedrijf);
  if (e.status !== 'teruggeteld') throw new s.Fout(409, e.status === 'gefactureerd' ? `Al gefactureerd: ${e.factuur}` : 'Tel het event eerst terug');
  if (!e.klant_naam) throw new s.Fout(400, 'Vul eerst de klant van het event in');
  const regels = e.regels.filter((r) => r.verbruikt > 0).map((r) => {
    if (r.prijs == null) throw new s.Fout(400, `Geen prijs voor ${r.naam}; vul die in bij het event`);
    return { sku: r.sku, aantal: r.verbruikt, prijs: r.prijs };
  });
  for (const x of extra.filter((x) => x.omschrijving)) regels.push({ omschrijving: x.omschrijving, aantal: Number(x.aantal || 1), prijs: Number(x.prijs), btw_tarief: x.btw_tarief ?? 21 });
  if (!regels.length) throw new s.Fout(400, 'Er is niets verbruikt en er zijn geen extra regels');
  const uitvoerder = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id);
  return db.transaction(() => {
    const f = s.factuurMaken(uitvoerder, { klant_naam: e.klant_naam, klant_adres: e.klant_adres, klant_btw: e.klant_btw, regels,
      datum, betaaltermijn, referentie: `Event: ${e.naam}${e.datum ? ' (' + e.datum + ')' : ''}` });
    db.prepare("UPDATE events SET status = 'gefactureerd', factuur_id = ? WHERE id = ?").run(f.id, id);
    return { event: event(id), factuur: f };
  })();
}

function annuleren(bedrijf, id) {
  const e = event(id, bedrijf);
  if (e.status !== 'gepland') throw new s.Fout(409, e.status === 'uitgeleverd' ? 'Er zijn al flessen meegegeven: tel ze terug (alles retour)' : `Dit event is ${e.status}`);
  return db.transaction(() => {
    s.vrijgeven(db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e.bedrijf_id), { referentie: ref(id) });
    db.prepare("UPDATE events SET status = 'geannuleerd' WHERE id = ?").run(id);
    return event(id);
  })();
}

function routes(api, { h }) {
  const nr = (req) => Number(req.params.id);
  api.get('/events', h((req) => events(req.bedrijf, { status: req.query.status })));
  api.get('/events/:id', h((req) => event(nr(req), req.bedrijf)));
  api.post('/events', h((req, res) => { res.status(201); return eventAanmaken(req.bedrijf, req.body || {}); }));
  api.patch('/events/:id', h((req) => eventWijzigen(req.bedrijf, nr(req), req.body || {})));
  api.post('/events/:id/meegeven', h((req) => meegeven(req.bedrijf, nr(req), req.body || {})));
  api.post('/events/:id/terugtellen', h((req) => terugtellen(req.bedrijf, nr(req), req.body || {})));
  api.post('/events/:id/factureren', h((req) => factureren(req.bedrijf, nr(req), req.body || {})));
  api.post('/events/:id/annuleren', h((req) => annuleren(req.bedrijf, nr(req))));
}

module.exports = { routes, event, events, eventAanmaken, eventWijzigen, meegeven, terugtellen, factureren, annuleren, EVENTLOC };
