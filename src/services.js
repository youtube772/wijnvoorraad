// Bedrijfslogica: voorraad, inkoop, verkoop/reserveringen en facturatie.
// Alle routes (REST, Shopify-webhook, MCP) gebruiken deze functies, zodat de regels overal gelijk zijn.
const db = require('./db');

class Fout extends Error {
  constructor(status, bericht) { super(bericht); this.status = status; }
}

const rond = (n) => Math.round(n * 100) / 100;

// ---------- Wijnen ----------
function wijnOpSku(sku) {
  const w = db.prepare('SELECT * FROM wijnen WHERE sku = ?').get(sku);
  if (!w) throw new Fout(404, `Onbekende SKU: ${sku}`);
  return w;
}

function locatieOpCode(code) {
  const l = code
    ? db.prepare('SELECT * FROM locaties WHERE code = ?').get(code)
    : db.prepare('SELECT * FROM locaties ORDER BY id LIMIT 1').get();
  if (!l) throw new Fout(404, `Onbekende locatie: ${code}`);
  return l;
}

const WIJN_VELDEN = ['sku','naam','producent','land','regio','druiven','kleur','jaargang','inhoud_cl','alcohol','ean',
  'omschrijving','smaakprofiel','spijs','btw_tarief','leverancier_id','minimum_voorraad','actief','shopify_variant_id'];

function wijnOpslaan(data, id) {
  const velden = WIJN_VELDEN.filter((v) => data[v] !== undefined);
  if (id) {
    if (!velden.length) throw new Fout(400, 'Geen velden om bij te werken');
    db.prepare(`UPDATE wijnen SET ${velden.map((v) => `${v} = @${v}`).join(', ')} WHERE id = @id`).run({ ...pick(data, velden), id });
    return db.prepare('SELECT * FROM wijnen WHERE id = ?').get(id);
  }
  if (!data.sku || !data.naam) throw new Fout(400, 'sku en naam zijn verplicht');
  const r = db.prepare(`INSERT INTO wijnen (${velden.join(',')}) VALUES (${velden.map((v) => '@' + v).join(',')})`).run(pick(data, velden));
  return db.prepare('SELECT * FROM wijnen WHERE id = ?').get(r.lastInsertRowid);
}

// Alleen meegegeven velden wijzigen; null wist een prijs
function prijsZetten(wijnId, bedrijfId, prijs) {
  const heeft = (k) => (Object.prototype.hasOwnProperty.call(prijs, k) ? 1 : 0);
  db.prepare(`INSERT INTO prijzen (wijn_id, bedrijf_id, verkoopprijs, intern_tarief) VALUES (@w, @b, @vp, @it)
    ON CONFLICT(wijn_id, bedrijf_id) DO UPDATE SET
      verkoopprijs = CASE WHEN @hvp THEN excluded.verkoopprijs ELSE verkoopprijs END,
      intern_tarief = CASE WHEN @hit THEN excluded.intern_tarief ELSE intern_tarief END`)
    .run({ w: wijnId, b: bedrijfId, vp: prijs.verkoopprijs ?? null, it: prijs.intern_tarief ?? null,
      hvp: heeft('verkoopprijs'), hit: heeft('intern_tarief') });
}

function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }

// ---------- Voorraad ----------
// fysiek     = flessen die er echt staan
// gereserveerd = toegezegd aan orders die nog niet zijn afgehandeld
// beschikbaar = fysiek - gereserveerd  (dit is wat webshops mogen verkopen)
const VOORRAAD_SQL = `
  SELECT w.id AS wijn_id, w.sku, w.naam, w.jaargang, w.kleur, w.minimum_voorraad,
    COALESCE(SUM(CASE WHEN m.type NOT IN ('reservering','vrijgave') THEN m.aantal END), 0) AS fysiek,
    COALESCE(-SUM(CASE WHEN m.type IN ('reservering','vrijgave') THEN m.aantal END), 0) AS gereserveerd,
    COALESCE(SUM(m.aantal), 0) AS beschikbaar
  FROM wijnen w LEFT JOIN mutaties m ON m.wijn_id = w.id {LOC}
  WHERE w.actief = 1 {FILTER}
  GROUP BY w.id ORDER BY w.naam`;

function voorraad({ sku, locatie } = {}) {
  const params = {};
  let loc = '', filter = '';
  if (locatie) { loc = 'AND m.locatie_id = @loc'; params.loc = locatieOpCode(locatie).id; }
  if (sku) { filter = 'AND w.sku = @sku'; params.sku = sku; }
  const rijen = db.prepare(VOORRAAD_SQL.replace('{LOC}', loc).replace('{FILTER}', filter)).all(params);
  return rijen.map((r) => ({ ...r, kostprijs: gemiddeldeKostprijs(r.wijn_id), onder_minimum: r.beschikbaar < r.minimum_voorraad }));
}

function beschikbaar(wijnId, locatieId) {
  return db.prepare('SELECT COALESCE(SUM(aantal),0) AS n FROM mutaties WHERE wijn_id = ? AND locatie_id = ?').get(wijnId, locatieId).n;
}

// Gewogen gemiddelde inkoopprijs over alle inkoopboekingen
function gemiddeldeKostprijs(wijnId) {
  const r = db.prepare(`SELECT SUM(aantal * kostprijs) AS waarde, SUM(aantal) AS n FROM mutaties
    WHERE wijn_id = ? AND type = 'inkoop' AND kostprijs IS NOT NULL AND aantal > 0`).get(wijnId);
  return r.n ? rond(r.waarde / r.n) : null;
}

// Eén mutatie boeken. Afboekingen mogen de voorraad niet negatief maken (tenzij correctie).
// Met een idempotentie_sleutel wordt dezelfde boeking nooit dubbel verwerkt (webhooks worden soms herhaald).
function boek({ sku, locatie, aantal, type, bedrijf_id, kostprijs, referentie, bron, idempotentie_sleutel, opmerking, negatief_toestaan }) {
  if (!Number.isInteger(aantal) || aantal === 0) throw new Fout(400, 'aantal moet een geheel getal ongelijk aan 0 zijn');
  if (idempotentie_sleutel) {
    const bestaand = db.prepare('SELECT * FROM mutaties WHERE idempotentie_sleutel = ?').get(idempotentie_sleutel);
    if (bestaand) return { ...bestaand, dubbel: true };
  }
  const w = wijnOpSku(sku);
  const l = locatieOpCode(locatie);
  if (aantal < 0 && !negatief_toestaan && type !== 'correctie' && type !== 'vrijgave' && beschikbaar(w.id, l.id) + aantal < 0) {
    throw new Fout(409, `Onvoldoende voorraad voor ${sku} op ${l.code}: beschikbaar ${beschikbaar(w.id, l.id)}, gevraagd ${-aantal}`);
  }
  if (kostprijs == null && type !== 'inkoop') kostprijs = gemiddeldeKostprijs(w.id);
  const r = db.prepare(`INSERT INTO mutaties (wijn_id, locatie_id, aantal, type, bedrijf_id, kostprijs, referentie, bron, idempotentie_sleutel, opmerking)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(w.id, l.id, aantal, type, bedrijf_id ?? null, kostprijs ?? null,
      referentie ?? null, bron ?? null, idempotentie_sleutel ?? null, opmerking ?? null);
  return db.prepare('SELECT * FROM mutaties WHERE id = ?').get(r.lastInsertRowid);
}

const boekTransactie = db.transaction((regels) => regels.map(boek));

// Verkoop / gebruik door een bedrijf (webshop-order, horeca, proeverij)
function verkoop(bedrijf, { regels, referentie, locatie, type = 'verkoop', bron = 'api', reservering_vrijgeven = false, negatief_toestaan = false }) {
  if (!Array.isArray(regels) || !regels.length) throw new Fout(400, 'regels is verplicht');
  if (!['verkoop', 'proeverij', 'breuk'].includes(type)) throw new Fout(400, 'type moet verkoop, proeverij of breuk zijn');
  const boekingen = [];
  regels.forEach((r, i) => {
    const sleutel = `${bedrijf.code}:${referentie || 'x'}:${r.sku}:${i}`;
    if (reservering_vrijgeven) {
      boekingen.push({ sku: r.sku, locatie, aantal: r.aantal, type: 'vrijgave', bedrijf_id: bedrijf.id, referentie, bron,
        idempotentie_sleutel: referentie ? `vrij:${sleutel}` : null });
    }
    boekingen.push({ sku: r.sku, locatie, aantal: -Math.abs(r.aantal), type, bedrijf_id: bedrijf.id, referentie, bron, negatief_toestaan,
      idempotentie_sleutel: referentie ? `${type}:${sleutel}` : null });
  });
  return boekTransactie(boekingen);
}

// Reserveren (bv. bij een openstaande webshop-order of een event)
function reserveer(bedrijf, { regels, referentie, locatie, bron = 'api' }) {
  return boekTransactie(regels.map((r, i) => ({ sku: r.sku, locatie, aantal: -Math.abs(r.aantal), type: 'reservering',
    bedrijf_id: bedrijf.id, referentie, bron, idempotentie_sleutel: referentie ? `res:${bedrijf.code}:${referentie}:${r.sku}:${i}` : null })));
}

// Reservering annuleren zonder verkoop
function vrijgeven(bedrijf, { referentie }) {
  const open = db.prepare(`SELECT w.sku, l.code AS locatie, SUM(m.aantal) AS netto FROM mutaties m
    JOIN wijnen w ON w.id = m.wijn_id JOIN locaties l ON l.id = m.locatie_id
    WHERE m.referentie = ? AND m.bedrijf_id = ? AND m.type IN ('reservering','vrijgave')
    GROUP BY m.wijn_id, m.locatie_id HAVING netto < 0`).all(referentie, bedrijf.id);
  return boekTransactie(open.map((o) => ({ sku: o.sku, locatie: o.locatie, aantal: -o.netto, type: 'vrijgave',
    bedrijf_id: bedrijf.id, referentie, bron: 'api' })));
}

// ---------- Inkoop ----------
function inkooporderAanmaken({ leverancier_id, referentie, besteldatum, opmerking, regels }) {
  if (!leverancier_id || !Array.isArray(regels) || !regels.length) throw new Fout(400, 'leverancier_id en regels zijn verplicht');
  return db.transaction(() => {
    const r = db.prepare('INSERT INTO inkooporders (leverancier_id, referentie, besteldatum, opmerking) VALUES (?,?,?,?)')
      .run(leverancier_id, referentie ?? null, besteldatum ?? vandaag(), opmerking ?? null);
    for (const regel of regels) {
      db.prepare('INSERT INTO inkoopregels (inkooporder_id, wijn_id, aantal, inkoopprijs) VALUES (?,?,?,?)')
        .run(r.lastInsertRowid, wijnOpSku(regel.sku).id, regel.aantal, regel.inkoopprijs);
    }
    return inkooporder(r.lastInsertRowid);
  })();
}

function inkooporder(id) {
  const o = db.prepare(`SELECT io.*, l.naam AS leverancier FROM inkooporders io JOIN leveranciers l ON l.id = io.leverancier_id WHERE io.id = ?`).get(id);
  if (!o) throw new Fout(404, 'Inkooporder niet gevonden');
  o.regels = db.prepare(`SELECT ir.*, w.sku, w.naam FROM inkoopregels ir JOIN wijnen w ON w.id = ir.wijn_id WHERE inkooporder_id = ?`).all(id);
  o.totaal = rond(o.regels.reduce((s, r) => s + r.aantal * r.inkoopprijs, 0));
  return o;
}

// Ontvangst boeken: zet de flessen op voorraad tegen de inkoopprijs
function inkoopOntvangen(id, { locatie, regels } = {}, bedrijf) {
  const order = inkooporder(id);
  return db.transaction(() => {
    for (const regel of order.regels) {
      // Zonder regels: alles wat nog openstaat. Met regels: alleen de opgegeven aantallen.
      const aantal = Array.isArray(regels) ? Number(regels.find((r) => r.sku === regel.sku)?.aantal ?? 0) : regel.aantal - regel.ontvangen;
      if (!Number.isInteger(aantal) || aantal < 0) throw new Fout(400, `Ongeldig aantal voor ${regel.sku}`);
      if (aantal <= 0) continue;
      boek({ sku: regel.sku, locatie, aantal, type: 'inkoop', bedrijf_id: bedrijf?.id, kostprijs: regel.inkoopprijs,
        referentie: `INK-${id}`, bron: 'admin' });
      db.prepare('UPDATE inkoopregels SET ontvangen = ontvangen + ? WHERE id = ?').run(aantal, regel.id);
    }
    const rest = db.prepare('SELECT SUM(aantal - ontvangen) AS n FROM inkoopregels WHERE inkooporder_id = ?').get(id).n;
    db.prepare('UPDATE inkooporders SET status = ? WHERE id = ?').run(rest > 0 ? 'deels_ontvangen' : 'ontvangen', id);
    return inkooporder(id);
  })();
}

// ---------- Facturatie ----------
function vandaag() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function plusDagen(datum, n) { const d = new Date(datum + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

// Doorlopende nummering per bedrijf per jaar, zonder gaten (fiscaal vereist)
function volgendNummer(bedrijf, datum) {
  const jaar = Number(datum.slice(0, 4));
  db.prepare(`INSERT INTO nummering (bedrijf_id, jaar, laatste) VALUES (?, ?, 1)
    ON CONFLICT(bedrijf_id, jaar) DO UPDATE SET laatste = laatste + 1`).run(bedrijf.id, jaar);
  const n = db.prepare('SELECT laatste FROM nummering WHERE bedrijf_id = ? AND jaar = ?').get(bedrijf.id, jaar).laatste;
  return `${bedrijf.factuur_prefix}-${jaar}-${String(n).padStart(4, '0')}`;
}

// Klantfactuur. Met voorraad_afboeken: true wordt de voorraad in dezelfde transactie afgeboekt.
function factuurMaken(bedrijf, { klant_naam, klant_adres, klant_btw, klant_code, regels, datum, betaaltermijn = 14, referentie,
  voorraad_afboeken = false, locatie, soort = 'klant', ontvanger_bedrijf_id = null }) {
  if (!klant_naam || !Array.isArray(regels) || !regels.length) throw new Fout(400, 'klant_naam en regels zijn verplicht');
  datum = datum || vandaag();
  return db.transaction(() => {
    const uitgewerkt = regels.map((r) => {
      if (r.sku) {
        const w = wijnOpSku(r.sku);
        const p = db.prepare('SELECT * FROM prijzen WHERE wijn_id = ? AND bedrijf_id = ?').get(w.id, bedrijf.id);
        const prijs = r.prijs ?? (soort === 'intercompany' ? p?.intern_tarief : p?.verkoopprijs);
        if (prijs == null) throw new Fout(400, `Geen prijs bekend voor ${r.sku} bij ${bedrijf.code}; geef 'prijs' mee`);
        return { wijn_id: w.id, sku: w.sku, omschrijving: r.omschrijving || `${w.naam}${w.jaargang ? ' ' + w.jaargang : ''}`,
          aantal: r.aantal, prijs, btw_tarief: r.btw_tarief ?? w.btw_tarief };
      }
      if (!r.omschrijving || r.prijs == null) throw new Fout(400, 'Regel zonder sku heeft omschrijving en prijs nodig');
      return { wijn_id: null, omschrijving: r.omschrijving, aantal: r.aantal, prijs: r.prijs, btw_tarief: r.btw_tarief ?? 21 };
    });
    const excl = rond(uitgewerkt.reduce((s, r) => s + r.aantal * r.prijs, 0));
    const btw = rond(uitgewerkt.reduce((s, r) => s + r.aantal * r.prijs * r.btw_tarief / 100, 0));
    const nummer = volgendNummer(bedrijf, datum);
    const f = db.prepare(`INSERT INTO facturen (nummer, bedrijf_id, soort, klant_naam, klant_adres, klant_btw, klant_code, ontvanger_bedrijf_id,
      datum, vervaldatum, referentie, totaal_excl, totaal_btw, totaal_incl) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nummer, bedrijf.id, soort, klant_naam, klant_adres ?? null, klant_btw ?? null, klant_code ?? null, ontvanger_bedrijf_id,
        datum, plusDagen(datum, betaaltermijn), referentie ?? null, excl, btw, rond(excl + btw));
    for (const r of uitgewerkt) {
      db.prepare('INSERT INTO factuurregels (factuur_id, wijn_id, omschrijving, aantal, prijs, btw_tarief) VALUES (?,?,?,?,?,?)')
        .run(f.lastInsertRowid, r.wijn_id, r.omschrijving, r.aantal, r.prijs, r.btw_tarief);
      if (voorraad_afboeken && r.sku) {
        boek({ sku: r.sku, locatie, aantal: -Math.abs(r.aantal), type: 'verkoop', bedrijf_id: bedrijf.id, referentie: nummer, bron: 'factuur' });
      }
    }
    return factuur(f.lastInsertRowid);
  })();
}

function factuur(idOfNummer) {
  const f = db.prepare(`SELECT f.*, b.naam AS bedrijf_naam, b.adres AS bedrijf_adres, b.kvk, b.btw_nummer, b.iban
    FROM facturen f JOIN bedrijven b ON b.id = f.bedrijf_id WHERE f.id = ? OR f.nummer = ?`).get(idOfNummer, idOfNummer);
  if (!f) throw new Fout(404, 'Factuur niet gevonden');
  f.regels = db.prepare('SELECT * FROM factuurregels WHERE factuur_id = ?').all(f.id);
  return f;
}

// Intercompany: de inkoopentiteit belast een ander bedrijf door voor alle flessen die dat bedrijf
// in de periode heeft gebruikt (verkoop, proeverij, breuk) en nog niet zijn doorbelast.
function intercompanyAfrekenen({ bedrijf_code, van, tot }) {
  const inkoper = db.prepare('SELECT * FROM bedrijven WHERE is_inkoopentiteit = 1').get();
  if (!inkoper) throw new Fout(400, 'Er is geen inkoopentiteit ingesteld');
  const afnemer = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(bedrijf_code);
  if (!afnemer) throw new Fout(404, `Onbekend bedrijf: ${bedrijf_code}`);
  if (afnemer.id === inkoper.id) throw new Fout(400, 'De inkoopentiteit belast zichzelf niet door');
  const muts = db.prepare(`SELECT m.*, w.sku FROM mutaties m JOIN wijnen w ON w.id = m.wijn_id
    WHERE m.bedrijf_id = ? AND m.type IN ('verkoop','proeverij','breuk') AND m.intercompany_factuur_id IS NULL
      AND date(m.tijd) BETWEEN ? AND ?`).all(afnemer.id, van, tot);
  if (!muts.length) throw new Fout(404, 'Geen door te belasten mutaties in deze periode');
  const perSku = new Map();
  for (const m of muts) perSku.set(m.sku, (perSku.get(m.sku) || 0) + -m.aantal);
  return db.transaction(() => {
    const regels = [...perSku].map(([sku, aantal]) => {
      const w = wijnOpSku(sku);
      const p = db.prepare('SELECT intern_tarief FROM prijzen WHERE wijn_id = ? AND bedrijf_id = ?').get(w.id, afnemer.id);
      const prijs = p?.intern_tarief ?? gemiddeldeKostprijs(w.id);
      if (prijs == null) throw new Fout(400, `Geen intern tarief of kostprijs voor ${sku}`);
      return { sku, aantal, prijs };
    });
    const f = factuurMaken(inkoper, { klant_naam: afnemer.naam, klant_adres: afnemer.adres, klant_btw: afnemer.btw_nummer,
      regels, soort: 'intercompany', ontvanger_bedrijf_id: afnemer.id, referentie: `Doorbelasting ${van} t/m ${tot}` });
    const upd = db.prepare('UPDATE mutaties SET intercompany_factuur_id = ? WHERE id = ?');
    for (const m of muts) upd.run(f.id, m.id);
    return f;
  })();
}

module.exports = {
  Fout, rond, wijnOpSku, wijnOpslaan, prijsZetten, voorraad, boek, verkoop, reserveer, vrijgeven,
  inkooporderAanmaken, inkooporder, inkoopOntvangen, factuurMaken, factuur, intercompanyAfrekenen, gemiddeldeKostprijs, vandaag,
};
