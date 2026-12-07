// Boekhoudkoppeling: facturen doorzetten naar het pakket van elk bedrijf.
//   Vinonair              -> SnelStart
//   The Beverage Company  -> Twinfield
// Een klantfactuur wordt een verkoopboeking bij de afzender.
// Een doorbelasting (intercompany) wordt een verkoopboeking bij Vinonair én een inkoopboeking bij de afnemer.
//
// Eerst wordt elke factuur omgezet naar een neutrale "journaalpost"; de adapters vertalen die naar het pakket.
const db = require('../db');
const s = require('../services');
const snelstart = require('./snelstart');
const twinfield = require('./twinfield');

const ADAPTERS = { snelstart, twinfield };

// Standaard-instellingen per pakket. Pas ze aan per bedrijf via PUT /api/bedrijven/:code/boekhouding,
// zodat ze overeenkomen met het rekeningschema in jullie administratie.
const STANDAARD = {
  snelstart: {
    omzet_grootboek: { 21: '8000', 9: '8010', 0: '8020' },  // grootboeknummers omzet per btw-tarief
    inkoop_grootboek: { 21: '7000', 9: '7000', 0: '7000' },
  },
  twinfield: {
    office: '',                       // administratiecode in Twinfield
    dagboek_verkoop: 'VRK', dagboek_inkoop: 'INK',
    debiteuren: '1300', crediteuren: '1600',
    omzet_grootboek: { 21: '8000', 9: '8010', 0: '8020' },
    inkoop_grootboek: { 21: '7000', 9: '7000', 0: '7000' },
    btw_verkoop: { 21: 'VH', 9: 'VL', 0: 'VN' },
    btw_inkoop: { 21: 'IH', 9: 'IL', 0: 'IN' },
    crediteur_codes: {},              // bv. { "VINONAIR": "2000" }: crediteurcode van een ander bedrijf
    debiteur_codes: {},               // bv. { "VINONAIR": "1001" } of op klantnaam
  },
};

function config(bedrijf) {
  const eigen = JSON.parse(bedrijf.boekhoud_config || '{}');
  return { ...(STANDAARD[bedrijf.boekhouding] || {}), ...eigen };
}

// Neutrale journaalpost: per btw-tarief één omzet/kostenregel
function journaalpost(f, richting) {
  const perTarief = new Map();
  for (const r of f.regels) {
    const netto = r.aantal * r.prijs;
    const t = perTarief.get(r.btw_tarief) || { btw_tarief: r.btw_tarief, netto: 0, omschrijvingen: [] };
    t.netto += netto; t.omschrijvingen.push(`${r.aantal}x ${r.omschrijving}`);
    perTarief.set(r.btw_tarief, t);
  }
  const afzender = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(f.bedrijf_id);
  return {
    richting, factuurnummer: f.nummer, datum: f.datum, vervaldatum: f.vervaldatum,
    omschrijving: f.referentie || `Factuur ${f.nummer}`,
    // Bij verkoop is de relatie de klant; bij inkoop is de relatie het bedrijf dat de factuur stuurde
    relatie: richting === 'verkoop'
      ? { naam: f.klant_naam, adres: f.klant_adres, btw: f.klant_btw, code: f.klant_code,
          bedrijf_code: f.ontvanger_bedrijf_id ? db.prepare('SELECT code FROM bedrijven WHERE id = ?').get(f.ontvanger_bedrijf_id).code : null }
      : { naam: afzender.naam, adres: afzender.adres, btw: afzender.btw_nummer, bedrijf_code: afzender.code },
    regels: [...perTarief.values()].map((t) => ({
      btw_tarief: t.btw_tarief, netto: s.rond(t.netto), btw: s.rond(t.netto * t.btw_tarief / 100),
      omschrijving: t.omschrijvingen.join(', ').slice(0, 200),
    })),
    totaal_excl: f.totaal_excl, totaal_btw: f.totaal_btw, totaal_incl: f.totaal_incl,
  };
}

// Welke boekingen horen bij deze factuur?
function boekingen(f) {
  const lijst = [{ bedrijf_id: f.bedrijf_id, richting: 'verkoop' }];
  if (f.soort === 'intercompany' && f.ontvanger_bedrijf_id) lijst.push({ bedrijf_id: f.ontvanger_bedrijf_id, richting: 'inkoop' });
  return lijst.map((b) => {
    const bedrijf = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(b.bedrijf_id);
    const status = db.prepare('SELECT * FROM boekhoud_exports WHERE factuur_id = ? AND bedrijf_id = ? AND richting = ?').get(f.id, bedrijf.id, b.richting);
    return { bedrijf, richting: b.richting, pakket: bedrijf.boekhouding, status };
  });
}

// Voorbeeld: laat precies zien wat er verstuurd zou worden, zonder iets te versturen
function voorbeeld(nummer) {
  const f = s.factuur(nummer);
  return boekingen(f).map(({ bedrijf, richting, pakket, status }) => {
    const post = journaalpost(f, richting);
    const uit = { bedrijf: bedrijf.code, richting, pakket: pakket || 'geen', status: status || null, journaalpost: post };
    if (pakket) {
      try { uit.verzoek = ADAPTERS[pakket].maakVerzoek(post, config(bedrijf)); } catch (e) { uit.fout = e.message; }
    }
    return uit;
  });
}

// Versturen. Al verzonden boekingen worden overgeslagen, zodat dubbel boeken niet kan.
async function verstuur(nummer, { alleen_bedrijf_id } = {}) {
  const f = s.factuur(nummer);
  const resultaat = [];
  for (const { bedrijf, richting, pakket, status } of boekingen(f)) {
    if (alleen_bedrijf_id && bedrijf.id !== alleen_bedrijf_id) continue;
    if (!pakket) { resultaat.push({ bedrijf: bedrijf.code, richting, overgeslagen: 'geen boekhoudpakket ingesteld' }); continue; }
    if (status && status.status !== 'fout') { resultaat.push({ bedrijf: bedrijf.code, richting, overgeslagen: `al ${status.status}` }); continue; }
    let rij;
    try {
      const extern = await ADAPTERS[pakket].verstuur(journaalpost(f, richting), config(bedrijf));
      rij = { status: 'verzonden', extern_id: extern ?? null, fout: null };
    } catch (e) {
      rij = { status: 'fout', extern_id: null, fout: e.message };
    }
    db.prepare(`INSERT INTO boekhoud_exports (factuur_id, bedrijf_id, richting, pakket, status, extern_id, fout) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(factuur_id, bedrijf_id, richting) DO UPDATE SET status = excluded.status, extern_id = excluded.extern_id,
        fout = excluded.fout, tijd = datetime('now')`).run(f.id, bedrijf.id, richting, pakket, rij.status, rij.extern_id, rij.fout);
    resultaat.push({ bedrijf: bedrijf.code, richting, pakket, ...rij });
  }
  return resultaat;
}

// Handmatig gemarkeerd als geboekt (bv. na import via CSV)
function markeerHandmatig(nummer, bedrijf_id, richting) {
  const f = s.factuur(nummer);
  const b = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(bedrijf_id);
  db.prepare(`INSERT INTO boekhoud_exports (factuur_id, bedrijf_id, richting, pakket, status) VALUES (?,?,?,?, 'handmatig')
    ON CONFLICT(factuur_id, bedrijf_id, richting) DO UPDATE SET status = 'handmatig', fout = NULL, tijd = datetime('now')`)
    .run(f.id, b.id, richting, b.boekhouding || 'geen');
}

// Facturen die voor een bedrijf nog niet in de boekhouding staan
function openstaand(bedrijf_id) {
  return db.prepare(`SELECT f.nummer, f.datum, f.klant_naam, f.totaal_incl, f.soort,
      CASE WHEN f.bedrijf_id = @b THEN 'verkoop' ELSE 'inkoop' END AS richting, e.status, e.fout
    FROM facturen f LEFT JOIN boekhoud_exports e ON e.factuur_id = f.id AND e.bedrijf_id = @b
    WHERE (f.bedrijf_id = @b OR (f.soort = 'intercompany' AND f.ontvanger_bedrijf_id = @b))
      AND (e.status IS NULL OR e.status = 'fout') ORDER BY f.datum, f.nummer`).all({ b: bedrijf_id });
}

// CSV-export (puntkomma, Nederlandse decimalen) als terugval of voor controle door de boekhouder
function csv(bedrijf_id, van, tot) {
  const b = db.prepare('SELECT * FROM bedrijven WHERE id = ?').get(bedrijf_id);
  const facturen = db.prepare(`SELECT id FROM facturen WHERE (bedrijf_id = @b OR (soort = 'intercompany' AND ontvanger_bedrijf_id = @b))
    AND datum BETWEEN @van AND @tot ORDER BY datum, nummer`).all({ b: bedrijf_id, van, tot });
  const cfg = config(b);
  const nl = (n) => n.toFixed(2).replace('.', ',');
  const cel = (v) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rijen = [['Soort', 'Factuurnummer', 'Datum', 'Vervaldatum', 'Relatie', 'Relatiecode', 'Grootboek', 'Omschrijving', 'Bedrag excl', 'Btw %', 'Btw bedrag', 'Totaal incl']];
  for (const { id } of facturen) {
    const f = s.factuur(id);
    const richting = f.bedrijf_id === b.id ? 'verkoop' : 'inkoop';
    const p = journaalpost(f, richting);
    for (const r of p.regels) {
      const gb = (richting === 'verkoop' ? cfg.omzet_grootboek : cfg.inkoop_grootboek)?.[r.btw_tarief] ?? '';
      rijen.push([richting, p.factuurnummer, p.datum, p.vervaldatum, p.relatie.naam, p.relatie.code || '', gb, r.omschrijving,
        nl(r.netto), r.btw_tarief, nl(r.btw), nl(s.rond(r.netto + r.btw))]);
    }
  }
  return '﻿' + rijen.map((r) => r.map(cel).join(';')).join('\r\n') + '\r\n';
}

module.exports = { config, STANDAARD, journaalpost, voorbeeld, verstuur, markeerHandmatig, openstaand, csv };
