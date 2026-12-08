// Bedrijfslogica: voorraad, inkoop, verkoop/reserveringen en facturatie.
// Alle routes (REST, Shopify-webhook, MCP) gebruiken deze functies, zodat de regels overal gelijk zijn.
const db = require('./db');
const { maakSku } = require('./sku');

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
  'omschrijving','smaakprofiel','spijs','btw_tarief','leverancier_id','minimum_voorraad','actief','shopify_variant_id','inkoopprijs',
  'categorie','herkomstbenaming','beschermd','subregio','suikergehalte','restsuiker','afsluiting','allergenen','ingredienten',
  'e_label_url','bottelaar','importeur','vw_energie_kj','vw_energie_kcal','vw_vet','vw_verzadigd','vw_koolhydraten','vw_suikers',
  'vw_eiwit','vw_zout','keurmerken','bio_controlecode','rijping','serveertemperatuur','bewaarpotentieel','bronnen'];

function wijnOpslaan(data, id) {
  const velden = WIJN_VELDEN.filter((v) => data[v] !== undefined);
  if (id) {
    if (!velden.length) throw new Fout(400, 'Geen velden om bij te werken');
    db.prepare(`UPDATE wijnen SET ${velden.map((v) => `${v} = @${v}`).join(', ')} WHERE id = @id`).run({ ...pick(data, velden), id });
    return db.prepare('SELECT * FROM wijnen WHERE id = ?').get(id);
  }
  if (!data.naam) throw new Fout(400, 'naam is verplicht');
  data = { ...data, sku: String(data.sku || '').trim().toUpperCase() || skuVoorstel(data) };
  if (!velden.includes('sku')) velden.push('sku');
  const r = db.prepare(`INSERT INTO wijnen (${velden.join(',')}) VALUES (${velden.map((v) => '@' + v).join(',')})`).run(pick(data, velden));
  return db.prepare('SELECT * FROM wijnen WHERE id = ?').get(r.lastInsertRowid);
}

// Logische, unieke SKU op basis van land, producent, naam en jaargang (zie sku.js)
function skuVoorstel(w) {
  return maakSku(w, (sku) => !!db.prepare('SELECT 1 FROM wijnen WHERE sku = ?').get(sku));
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

// Inkoopprijzen zijn alleen voor beheer: andere bedrijven en apps zien ze niet
function zonderInkoop(w, admin) { if (admin || !w) return w; const { inkoopprijs, ...rest } = w; return rest; }

function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }

// ---------- Voorraad ----------
// Elke fles heeft een eigenaar (bedrijf) en een locatie.
//   fysiek       = flessen die er echt staan
//   gereserveerd = toegezegd aan orders/events die nog niet zijn afgehandeld
//   beschikbaar  = fysiek - gereserveerd
// Een bedrijf mag zijn eigen voorraad gebruiken én die van de inkoper (Vinonair). Bij uitboeken gaat eerst
// de eigen voorraad op; wat daarna van de inkoper komt, wordt later doorbelast.

function inkoper() {
  return db.prepare('SELECT * FROM bedrijven WHERE is_inkoopentiteit = 1 ORDER BY id LIMIT 1').get()
    || db.prepare('SELECT * FROM bedrijven ORDER BY id LIMIT 1').get();
}
function bedrijfOpCode(code) {
  const b = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(code);
  if (!b) throw new Fout(404, `Onbekend bedrijf: ${code}`);
  return b;
}
// Eigenaar uit een code, id of bedrijfsobject; standaard de inkoper
function eigenaarVan(e) {
  if (e == null || e === '') return inkoper();
  if (typeof e === 'object') return e;
  if (typeof e === 'number') return db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(e) || inkoper();
  return bedrijfOpCode(e);
}
// Welke eigenaren mag een bedrijf gebruiken, in volgorde van voorkeur
function eigenarenVoor(bedrijf) {
  const ink = inkoper();
  return bedrijf.id === ink.id ? [ink] : [bedrijf, ink];
}

function voorraad({ sku, locatie, eigenaar, voor_bedrijf } = {}) {
  // flessen op de locatie EVENTS staan bij een event: ze tellen als fysiek, maar niet als beschikbaar
  const params = { heel: locatie ? 1 : 0 };
  const voorw = [];
  if (locatie) { voorw.push('m.locatie_id = @loc'); params.loc = locatieOpCode(locatie).id; }
  let eigenaren = null;
  if (eigenaar) eigenaren = [eigenaarVan(eigenaar)];
  else if (voor_bedrijf) eigenaren = eigenarenVoor(voor_bedrijf);
  if (eigenaren) voorw.push(`m.eigenaar_id IN (${eigenaren.map((e) => Number(e.id)).join(',')})`);
  const wijnen = db.prepare(`SELECT id AS wijn_id, sku, naam, jaargang, kleur, minimum_voorraad FROM wijnen
    WHERE actief = 1 ${sku ? 'AND sku = @sku' : ''} ORDER BY naam`).all(sku ? { sku } : {});
  const saldi = db.prepare(`SELECT m.wijn_id, b.code AS eigenaar,
      COALESCE(SUM(CASE WHEN m.type NOT IN ('reservering','vrijgave') THEN m.aantal END), 0) AS fysiek,
      COALESCE(-SUM(CASE WHEN m.type IN ('reservering','vrijgave') THEN m.aantal END), 0) AS gereserveerd,
      COALESCE(SUM(CASE WHEN l.code != 'EVENTS' OR @heel THEN m.aantal END), 0) AS beschikbaar,
      COALESCE(SUM(CASE WHEN l.code = 'EVENTS' AND m.type NOT IN ('reservering','vrijgave') THEN m.aantal END), 0) AS op_events
    FROM mutaties m LEFT JOIN bedrijven b ON b.id = m.eigenaar_id JOIN locaties l ON l.id = m.locatie_id
    ${voorw.length ? 'WHERE ' + voorw.join(' AND ') : ''} GROUP BY m.wijn_id, m.eigenaar_id`).all(params);
  const perWijn = new Map();
  for (const r of saldi) {
    if (!perWijn.has(r.wijn_id)) perWijn.set(r.wijn_id, []);
    perWijn.get(r.wijn_id).push(r);
  }
  return wijnen.map((w) => {
    const rij = perWijn.get(w.wijn_id) || [];
    const som = (k) => rij.reduce((n, r) => n + r[k], 0);
    const per_eigenaar = Object.fromEntries(rij.filter((r) => r.fysiek || r.gereserveerd)
      .map((r) => [r.eigenaar || '?', { fysiek: r.fysiek, gereserveerd: r.gereserveerd, beschikbaar: r.beschikbaar }]));
    const beschikbaar = som('beschikbaar');
    return { ...w, fysiek: som('fysiek'), gereserveerd: som('gereserveerd'), beschikbaar, op_events: som('op_events'), per_eigenaar,
      kostprijs: gemiddeldeKostprijs(w.wijn_id), onder_minimum: beschikbaar < w.minimum_voorraad };
  });
}

function saldo(wijnId, locatieId, eigenaarId) {
  return db.prepare('SELECT COALESCE(SUM(aantal),0) AS n FROM mutaties WHERE wijn_id = ? AND locatie_id = ? AND eigenaar_id IS ?')
    .get(wijnId, locatieId, eigenaarId).n;
}

// Gewogen gemiddelde kostprijs per fles. Flessen uit inkooporders tellen mee tegen hun inkoopprijs;
// flessen die zonder inkooporder op voorraad kwamen (telling of correctie) tegen de standaard
// inkoopprijs van de wijn. Zonder inkoopboekingen is het dus gewoon die standaard inkoopprijs.
function gemiddeldeKostprijs(wijnId) {
  const std = db.prepare('SELECT inkoopprijs FROM wijnen WHERE id = ?').get(wijnId)?.inkoopprijs ?? null;
  const r = db.prepare(`SELECT
      SUM(CASE WHEN type = 'inkoop' AND kostprijs IS NOT NULL THEN aantal * kostprijs ELSE 0 END) AS waarde,
      SUM(CASE WHEN type = 'inkoop' AND kostprijs IS NOT NULL THEN aantal ELSE 0 END) AS n,
      SUM(CASE WHEN type = 'correctie' THEN aantal ELSE 0 END) AS zonder
    FROM mutaties WHERE wijn_id = ? AND aantal > 0`).get(wijnId);
  let waarde = r.waarde || 0, n = r.n || 0;
  if (std != null && r.zonder > 0) { waarde += r.zonder * std; n += r.zonder; }
  return n ? rond(waarde / n) : std;
}

// Eén mutatie boeken op een (wijn, locatie, eigenaar). Afboekingen mogen die voorraad niet negatief maken,
// behalve bij correcties, vrijgaven en als negatief_toestaan is gezet (bv. een al betaalde webshop-order).
// Met een idempotentie_sleutel wordt dezelfde boeking nooit dubbel verwerkt (webhooks worden soms herhaald).
function boek({ sku, locatie, eigenaar, aantal, type, bedrijf_id, kostprijs, referentie, bron, idempotentie_sleutel, opmerking, negatief_toestaan }) {
  if (!Number.isInteger(aantal) || aantal === 0) throw new Fout(400, 'aantal moet een geheel getal ongelijk aan 0 zijn');
  if (idempotentie_sleutel) {
    const bestaand = db.prepare('SELECT * FROM mutaties WHERE idempotentie_sleutel = ?').get(idempotentie_sleutel);
    if (bestaand) return { ...bestaand, dubbel: true };
  }
  const w = wijnOpSku(sku);
  const l = locatieOpCode(locatie);
  const e = eigenaarVan(eigenaar);
  if (aantal < 0 && !negatief_toestaan && !['correctie', 'vrijgave'].includes(type)) {
    const n = saldo(w.id, l.id, e.id);
    if (n + aantal < 0) throw new Fout(409, `Onvoldoende voorraad van ${e.naam} voor ${sku} op ${l.code}: beschikbaar ${n}, gevraagd ${-aantal}`);
  }
  if (kostprijs == null && type !== 'inkoop') kostprijs = gemiddeldeKostprijs(w.id);
  const r = db.prepare(`INSERT INTO mutaties (wijn_id, locatie_id, eigenaar_id, aantal, type, bedrijf_id, kostprijs, referentie, bron, idempotentie_sleutel, opmerking)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(w.id, l.id, e.id, aantal, type, bedrijf_id ?? null, kostprijs ?? null,
      referentie ?? null, bron ?? null, idempotentie_sleutel ?? null, opmerking ?? null);
  return db.prepare('SELECT * FROM mutaties WHERE id = ?').get(r.lastInsertRowid);
}

const boekTransactie = db.transaction((regels) => regels.map(boek));

// Flessen afboeken voor een bedrijf, verdeeld over eigenaren en locaties:
// eerst de eigen voorraad, dan die van de inkoper; op de gekozen locatie, of anders eerst het hoofdmagazijn.
function afboekenVerdeeld(bedrijf, { sku, aantal, locatie, type, referentie, bron, sleutel, negatief_toestaan, opmerking }) {
  if (!Number.isInteger(aantal) || aantal <= 0) throw new Fout(400, `Ongeldig aantal voor ${sku}`);
  if (sleutel) { // al eerder verwerkt?
    const eerder = db.prepare('SELECT * FROM mutaties WHERE idempotentie_sleutel = ? OR idempotentie_sleutel LIKE ?').all(sleutel, sleutel + '#%');
    if (eerder.length) return eerder.map((m) => ({ ...m, dubbel: true }));
  }
  const w = wijnOpSku(sku);
  // zonder gekozen locatie nooit van flessen die bij een event staan
  const locaties = locatie ? [locatieOpCode(locatie)] : db.prepare("SELECT * FROM locaties WHERE code != 'EVENTS' ORDER BY id").all();
  const bronnen = [];
  for (const e of eigenarenVoor(bedrijf)) {
    for (const l of locaties) bronnen.push({ e, l, n: saldo(w.id, l.id, e.id) });
  }
  // binnen één eigenaar: de locatie met de meeste voorraad eerst, maar het eerste magazijn wint bij gelijkspel
  const volgorde = bronnen.map((b, i) => ({ ...b, i })).sort((a, b) => (a.e.id === b.e.id ? (b.n - a.n) || (a.i - b.i) : a.i - b.i));
  let rest = aantal;
  const delen = [];
  for (const b of volgorde) {
    if (rest <= 0) break;
    const neem = Math.min(rest, Math.max(0, b.n));
    if (neem > 0) { delen.push({ ...b, neem }); rest -= neem; }
  }
  if (rest > 0) {
    if (!negatief_toestaan) {
      const totaal = bronnen.reduce((n, b) => n + Math.max(0, b.n), 0);
      throw new Fout(409, `Onvoldoende voorraad voor ${sku}${locatie ? ' op ' + locatie : ''}: beschikbaar ${totaal}, gevraagd ${aantal}`);
    }
    const eerste = volgorde[0];
    const al = delen.find((d) => d.e.id === eerste.e.id && d.l.id === eerste.l.id);
    if (al) al.neem += rest; else delen.push({ ...eerste, neem: rest });
  }
  return delen.map((d, k) => boek({ sku, locatie: d.l.code, eigenaar: d.e, aantal: -d.neem, type, bedrijf_id: bedrijf.id, referentie, bron,
    opmerking, negatief_toestaan: true, idempotentie_sleutel: sleutel ? `${sleutel}#${k}` : null }));
}

// Verkoop / gebruik door een bedrijf (webshop-order, horeca, proeverij)
function verkoop(bedrijf, { regels, referentie, locatie, type = 'verkoop', bron = 'api', reservering_vrijgeven = false, negatief_toestaan = false }) {
  if (!Array.isArray(regels) || !regels.length) throw new Fout(400, 'regels is verplicht');
  if (!['verkoop', 'proeverij', 'breuk'].includes(type)) throw new Fout(400, 'type moet verkoop, proeverij of breuk zijn');
  return db.transaction(() => regels.flatMap((r, i) => {
    const sleutel = referentie ? `${type}:${bedrijf.code}:${referentie}:${r.sku}:${i}` : null;
    if (reservering_vrijgeven && referentie) vrijgeven(bedrijf, { referentie, sku: r.sku });
    return afboekenVerdeeld(bedrijf, { sku: r.sku, aantal: Math.abs(r.aantal), locatie, type, referentie, bron, sleutel, negatief_toestaan });
  }))();
}

// Reserveren (bv. bij een openstaande webshop-order of een event)
function reserveer(bedrijf, { regels, referentie, locatie, bron = 'api' }) {
  if (!Array.isArray(regels) || !regels.length) throw new Fout(400, 'regels is verplicht');
  return db.transaction(() => regels.flatMap((r, i) => afboekenVerdeeld(bedrijf, { sku: r.sku, aantal: Math.abs(r.aantal), locatie,
    type: 'reservering', referentie, bron, sleutel: referentie ? `res:${bedrijf.code}:${referentie}:${r.sku}:${i}` : null })))();
}

// Een reservering in één keer op de nieuwe aantallen zetten (bv. een event waarvan de planning wijzigt).
// De oude reservering onder deze referentie wordt vrijgegeven en de nieuwe geboekt, in één transactie.
function reserveringZetten(bedrijf, { referentie, regels, locatie, bron = 'api' }) {
  if (!referentie) throw new Fout(400, 'referentie is verplicht');
  if (!Array.isArray(regels)) throw new Fout(400, 'regels is verplicht');
  return db.transaction(() => {
    vrijgeven(bedrijf, { referentie });
    return regels.filter((r) => Number(r.aantal) > 0).flatMap((r) => afboekenVerdeeld(bedrijf, { sku: r.sku, aantal: Math.abs(Number(r.aantal)), locatie,
      type: 'reservering', referentie, bron }));
  })();
}

// Reservering annuleren zonder verkoop (optioneel alleen voor één wijn)
function vrijgeven(bedrijf, { referentie, sku }) {
  const open = db.prepare(`SELECT w.sku, l.code AS locatie, m.eigenaar_id, SUM(m.aantal) AS netto FROM mutaties m
    JOIN wijnen w ON w.id = m.wijn_id JOIN locaties l ON l.id = m.locatie_id
    WHERE m.referentie = ? AND m.bedrijf_id = ? AND m.type IN ('reservering','vrijgave') ${sku ? 'AND w.sku = ?' : ''}
    GROUP BY m.wijn_id, m.locatie_id, m.eigenaar_id HAVING netto < 0`).all(...[referentie, bedrijf.id, ...(sku ? [sku] : [])]);
  return boekTransactie(open.map((o) => ({ sku: o.sku, locatie: o.locatie, eigenaar: o.eigenaar_id, aantal: -o.netto, type: 'vrijgave',
    bedrijf_id: bedrijf.id, referentie, bron: 'api' })));
}

// Een eerdere verkoop terugdraaien (bv. geannuleerde webshop-order): precies terug naar dezelfde eigenaar en locatie
function terugdraaien(bedrijf, { referentie, bron, opmerking }) {
  const netto = db.prepare(`SELECT w.sku, l.code AS locatie, m.eigenaar_id, SUM(m.aantal) AS netto FROM mutaties m
    JOIN wijnen w ON w.id = m.wijn_id JOIN locaties l ON l.id = m.locatie_id
    WHERE m.referentie = ? AND m.bedrijf_id = ? AND m.type = 'verkoop'
    GROUP BY m.wijn_id, m.locatie_id, m.eigenaar_id HAVING netto < 0`).all(referentie, bedrijf.id);
  return boekTransactie(netto.map((o) => ({ sku: o.sku, locatie: o.locatie, eigenaar: o.eigenaar_id, aantal: -o.netto, type: 'verkoop',
    bedrijf_id: bedrijf.id, referentie, bron, opmerking })));
}

// Eigendom overdragen (bv. Bevco neemt flessen van Vinonair over, of andersom). Flessen blijven op dezelfde locatie.
// Overdracht van de inkoper naar een ander bedrijf wordt meegenomen in de doorbelasting.
function overdracht({ sku, locatie, van, naar, aantal, opmerking, bron = 'admin' }) {
  const v = eigenaarVan(van), n = eigenaarVan(naar);
  if (v.id === n.id) throw new Fout(400, 'Kies twee verschillende bedrijven');
  if (!Number.isInteger(aantal) || aantal <= 0) throw new Fout(400, 'aantal moet positief zijn');
  return boekTransactie([
    { sku, locatie, eigenaar: v, aantal: -aantal, type: 'overdracht', bedrijf_id: n.id, bron, opmerking: opmerking || `naar ${n.naam}` },
    { sku, locatie, eigenaar: n, aantal, type: 'overdracht', bedrijf_id: n.id, bron, opmerking: opmerking || `van ${v.naam}` },
  ]);
}

// ---------- Inkoop ----------
function inkooporderAanmaken({ leverancier_id, referentie, besteldatum, opmerking, regels, eigenaar }) {
  if (!leverancier_id || !Array.isArray(regels) || !regels.length) throw new Fout(400, 'leverancier_id en regels zijn verplicht');
  const e = eigenaarVan(eigenaar);
  return db.transaction(() => {
    const r = db.prepare('INSERT INTO inkooporders (leverancier_id, referentie, besteldatum, opmerking, eigenaar_id) VALUES (?,?,?,?,?)')
      .run(leverancier_id, referentie ?? null, besteldatum ?? vandaag(), opmerking ?? null, e.id);
    for (const regel of regels) {
      db.prepare('INSERT INTO inkoopregels (inkooporder_id, wijn_id, aantal, inkoopprijs) VALUES (?,?,?,?)')
        .run(r.lastInsertRowid, wijnOpSku(regel.sku).id, regel.aantal, regel.inkoopprijs);
    }
    return inkooporder(r.lastInsertRowid);
  })();
}

function inkooporder(id) {
  const o = db.prepare(`SELECT io.*, l.naam AS leverancier, b.code AS eigenaar, b.naam AS eigenaar_naam FROM inkooporders io
    JOIN leveranciers l ON l.id = io.leverancier_id LEFT JOIN bedrijven b ON b.id = io.eigenaar_id WHERE io.id = ?`).get(id);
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
      boek({ sku: regel.sku, locatie, eigenaar: order.eigenaar_id, aantal, type: 'inkoop', bedrijf_id: bedrijf?.id, kostprijs: regel.inkoopprijs,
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
        afboekenVerdeeld(bedrijf, { sku: r.sku, aantal: Math.abs(r.aantal), locatie, type: 'verkoop', referentie: nummer, bron: 'factuur' });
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

// Intercompany: de inkoopentiteit belast een ander bedrijf door voor alle flessen van de inkoper die dat bedrijf
// in de periode heeft gebruikt (verkoop, proeverij, breuk) of overgenomen, en die nog niet zijn doorbelast.
// Flessen uit de eigen voorraad van het bedrijf tellen niet mee.
function intercompanyAfrekenen({ bedrijf_code, van, tot }) {
  const inkoper = db.prepare('SELECT * FROM bedrijven WHERE is_inkoopentiteit = 1').get();
  if (!inkoper) throw new Fout(400, 'Er is geen inkoopentiteit ingesteld');
  const afnemer = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(bedrijf_code);
  if (!afnemer) throw new Fout(404, `Onbekend bedrijf: ${bedrijf_code}`);
  if (afnemer.id === inkoper.id) throw new Fout(400, 'De inkoopentiteit belast zichzelf niet door');
  const muts = db.prepare(`SELECT m.*, w.sku FROM mutaties m JOIN wijnen w ON w.id = m.wijn_id
    WHERE m.bedrijf_id = ? AND m.eigenaar_id = ? AND m.type IN ('verkoop','proeverij','breuk','overdracht')
      AND m.intercompany_factuur_id IS NULL AND date(m.tijd) BETWEEN ? AND ?`).all(afnemer.id, inkoper.id, van, tot);
  if (!muts.length) throw new Fout(404, 'Geen door te belasten mutaties in deze periode');
  const perSku = new Map();
  for (const m of muts) perSku.set(m.sku, (perSku.get(m.sku) || 0) + -m.aantal);
  return db.transaction(() => {
    const regels = [...perSku].filter(([, aantal]) => aantal > 0).map(([sku, aantal]) => {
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
  Fout, rond, zonderInkoop, wijnOpSku, wijnOpslaan, skuVoorstel, prijsZetten, voorraad, boek, verkoop, reserveer, reserveringZetten, vrijgeven,
  afboekenVerdeeld, overdracht, terugdraaien, inkoper, eigenaarVan, bedrijfOpCode, saldo, locatieOpCode,
  inkooporderAanmaken, inkooporder, inkoopOntvangen, factuurMaken, factuur, intercompanyAfrekenen, gemiddeldeKostprijs, vandaag,
};
