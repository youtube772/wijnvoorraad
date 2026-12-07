// Startinrichting: bij een lege database worden Vinonair (inkoper, SnelStart), The Beverage Company (Twinfield)
// en een hoofdmagazijn aangemaakt. Geen voorbeeldwijnen; die voegt `npm run seed` toe om te proberen.
const crypto = require('crypto');
const db = require('./db');

const sleutel = () => 'wv_' + crypto.randomBytes(24).toString('hex');

function basisInrichting() {
  if (db.prepare('SELECT COUNT(*) AS n FROM bedrijven').get().n) return false;
  const bedrijven = [
    { code: 'VINONAIR', naam: 'Vinonair', prefix: 'VIN', inkoop: 1, pakket: 'snelstart', config: {} },
    { code: 'BEVCO', naam: 'The Beverage Company', prefix: 'BEV', inkoop: 0, pakket: 'twinfield', config: { crediteur_codes: { VINONAIR: '' } } },
  ];
  db.transaction(() => {
    for (const b of bedrijven) {
      db.prepare(`INSERT INTO bedrijven (code, naam, factuur_prefix, api_key, is_inkoopentiteit, boekhouding, boekhoud_config, adres, kvk, btw_nummer, iban)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(b.code, b.naam, b.prefix, sleutel(), b.inkoop, b.pakket, JSON.stringify(b.config),
          'Adres invullen\n0000 AA Plaats', 'invullen', 'invullen', 'invullen');
    }
    if (!db.prepare('SELECT 1 FROM locaties').get()) db.prepare("INSERT INTO locaties (code, naam) VALUES ('MAGAZIJN','Hoofdmagazijn')").run();
  })();
  return true;
}

module.exports = { basisInrichting, sleutel };
