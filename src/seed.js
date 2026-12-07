// Voorbeelddata om het systeem te proberen. Pas bedrijfsgegevens aan voordat je echt gaat factureren.
// Gebruik: node src/seed.js   (alleen op een lege database)
const crypto = require('crypto');
const db = require('./db');
const s = require('./services');

if (db.prepare('SELECT COUNT(*) AS n FROM bedrijven').get().n) {
  console.log('Database bevat al gegevens; seed overgeslagen.');
  process.exit(0);
}
const sleutel = () => 'wv_' + crypto.randomBytes(24).toString('hex');

// Vinonair koopt de wijn in en belast door aan de andere bedrijven
const bedrijven = [
  { code: 'VINONAIR', naam: 'Vinonair', prefix: 'VIN', inkoop: 1, pakket: 'snelstart', config: {} },
  { code: 'BEVCO', naam: 'The Beverage Company', prefix: 'BEV', inkoop: 0, pakket: 'twinfield',
    config: { office: 'OFFICE-INVULLEN', crediteur_codes: { VINONAIR: '2000' } } },
];
for (const b of bedrijven) {
  db.prepare(`INSERT INTO bedrijven (code, naam, factuur_prefix, api_key, is_inkoopentiteit, boekhouding, boekhoud_config, adres, kvk, btw_nummer, iban)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(b.code, b.naam, b.prefix, sleutel(), b.inkoop, b.pakket, JSON.stringify(b.config),
      'Adres invullen\n0000 AA Plaats', 'invullen', 'NL000000000B01', 'NL00 BANK 0000 0000 00');
}
db.prepare("INSERT INTO locaties (code, naam) VALUES ('MAGAZIJN','Hoofdmagazijn'), ('BEVCO-BAR','Voorraad bar Bevco')").run();
const lev = db.prepare("INSERT INTO leveranciers (naam, land) VALUES ('Domaine Voorbeeld', 'Frankrijk')").run().lastInsertRowid;
const lev2 = db.prepare("INSERT INTO leveranciers (naam, land) VALUES ('Bodega Ejemplo', 'Spanje')").run().lastInsertRowid;

const wijnen = [
  { sku: 'FR-CDR-ROUGE-23', naam: 'Côtes du Rhône Rouge', producent: 'Domaine Voorbeeld', land: 'Frankrijk', regio: 'Rhône', druiven: 'Grenache, Syrah', kleur: 'rood', jaargang: 2023, alcohol: 14, leverancier_id: lev, minimum_voorraad: 24, inkoop: 6.4, vin: 14.95, bev: 9.5 },
  { sku: 'FR-SANC-BLANC-24', naam: 'Sancerre Blanc', producent: 'Domaine Voorbeeld', land: 'Frankrijk', regio: 'Loire', druiven: 'Sauvignon Blanc', kleur: 'wit', jaargang: 2024, alcohol: 13, leverancier_id: lev, minimum_voorraad: 12, inkoop: 11.2, vin: 24.5, bev: 15.5 },
  { sku: 'ES-RIOJA-CRZ-21', naam: 'Rioja Crianza', producent: 'Bodega Ejemplo', land: 'Spanje', regio: 'Rioja', druiven: 'Tempranillo', kleur: 'rood', jaargang: 2021, alcohol: 13.5, leverancier_id: lev2, minimum_voorraad: 24, inkoop: 5.8, vin: 12.95, bev: 8.5 },
  { sku: 'ES-CAVA-BRUT-NV', naam: 'Cava Brut', producent: 'Bodega Ejemplo', land: 'Spanje', regio: 'Penedès', druiven: 'Macabeo, Xarel·lo, Parellada', kleur: 'mousserend', alcohol: 11.5, leverancier_id: lev2, minimum_voorraad: 36, inkoop: 4.9, vin: 11.5, bev: 7.25 },
];
const bid = (c) => db.prepare('SELECT id FROM bedrijven WHERE code = ?').get(c).id;
for (const { inkoop, vin, bev, ...w } of wijnen) {
  const r = s.wijnOpslaan(w);
  s.prijsZetten(r.id, bid('VINONAIR'), { verkoopprijs: vin });
  s.prijsZetten(r.id, bid('BEVCO'), { verkoopprijs: Math.round(bev * 2.2 * 100) / 100, intern_tarief: Math.round(inkoop * 1.1 * 100) / 100 });
}
const io = s.inkooporderAanmaken({ leverancier_id: lev, referentie: 'PO-VOORBEELD-1', regels: [
  { sku: 'FR-CDR-ROUGE-23', aantal: 120, inkoopprijs: 6.4 }, { sku: 'FR-SANC-BLANC-24', aantal: 60, inkoopprijs: 11.2 }] });
s.inkoopOntvangen(io.id, { locatie: 'MAGAZIJN' });
const io2 = s.inkooporderAanmaken({ leverancier_id: lev2, referentie: 'PO-VOORBEELD-2', regels: [
  { sku: 'ES-RIOJA-CRZ-21', aantal: 96, inkoopprijs: 5.8 }, { sku: 'ES-CAVA-BRUT-NV', aantal: 72, inkoopprijs: 4.9 }] });
s.inkoopOntvangen(io2.id, { locatie: 'MAGAZIJN' });

console.log('Voorbeelddata geladen. API-sleutels:');
for (const b of db.prepare('SELECT code, api_key FROM bedrijven').all()) console.log(`  ${b.code.padEnd(9)} ${b.api_key}`);
