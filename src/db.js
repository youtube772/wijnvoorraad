// Database: één centrale SQLite-database (later eenvoudig te vervangen door Postgres).
const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(process.env.DB_PATH || path.join(__dirname, '..', 'wijn.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS bedrijven (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,          -- bv. 'VINONAIR', 'BEVCO'
  naam TEXT NOT NULL,
  kvk TEXT, btw_nummer TEXT, adres TEXT, iban TEXT,
  factuur_prefix TEXT NOT NULL,       -- bv. 'VIN', 'BEV'
  api_key TEXT UNIQUE NOT NULL,
  is_inkoopentiteit INTEGER NOT NULL DEFAULT 0, -- het bedrijf dat inkoopt en doorbelast (Vinonair)
  boekhouding TEXT CHECK (boekhouding IN ('snelstart','twinfield')),
  boekhoud_config TEXT NOT NULL DEFAULT '{}'    -- JSON: grootboeknummers, btw-codes, dagboeken (geen geheimen)
);

CREATE TABLE IF NOT EXISTS leveranciers (
  id INTEGER PRIMARY KEY,
  naam TEXT NOT NULL, land TEXT, contact TEXT, email TEXT
);

-- Wijnkaart: de centrale productinformatie
CREATE TABLE IF NOT EXISTS wijnen (
  id INTEGER PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  naam TEXT NOT NULL,
  producent TEXT, land TEXT, regio TEXT, druiven TEXT,
  kleur TEXT CHECK (kleur IN ('rood','wit','rosé','mousserend','dessert','overig')),
  jaargang INTEGER,
  inhoud_cl INTEGER DEFAULT 75,
  alcohol REAL,
  ean TEXT,
  omschrijving TEXT, smaakprofiel TEXT, spijs TEXT,
  btw_tarief REAL NOT NULL DEFAULT 21,
  leverancier_id INTEGER REFERENCES leveranciers(id),
  minimum_voorraad INTEGER DEFAULT 0,
  actief INTEGER NOT NULL DEFAULT 1,
  shopify_variant_id TEXT,
  aangemaakt TEXT DEFAULT (datetime('now'))
);

-- Prijs per bedrijf (verkoop/doorbelasting), excl. btw
CREATE TABLE IF NOT EXISTS prijzen (
  wijn_id INTEGER NOT NULL REFERENCES wijnen(id),
  bedrijf_id INTEGER NOT NULL REFERENCES bedrijven(id),
  verkoopprijs REAL,        -- naar eindklant
  intern_tarief REAL,       -- doorbelasting vanuit inkoopentiteit
  PRIMARY KEY (wijn_id, bedrijf_id)
);

CREATE TABLE IF NOT EXISTS locaties (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL, naam TEXT NOT NULL
);

-- Inkoop
CREATE TABLE IF NOT EXISTS inkooporders (
  id INTEGER PRIMARY KEY,
  leverancier_id INTEGER NOT NULL REFERENCES leveranciers(id),
  referentie TEXT, besteldatum TEXT, status TEXT NOT NULL DEFAULT 'besteld'
    CHECK (status IN ('concept','besteld','deels_ontvangen','ontvangen')),
  opmerking TEXT,
  eigenaar_id INTEGER REFERENCES bedrijven(id)   -- voor welk bedrijf (standaard de inkoper)
);
CREATE TABLE IF NOT EXISTS inkoopregels (
  id INTEGER PRIMARY KEY,
  inkooporder_id INTEGER NOT NULL REFERENCES inkooporders(id),
  wijn_id INTEGER NOT NULL REFERENCES wijnen(id),
  aantal INTEGER NOT NULL, ontvangen INTEGER NOT NULL DEFAULT 0,
  inkoopprijs REAL NOT NULL     -- per fles excl. btw, incl. accijns/transport indien gewenst
);

-- Voorraadmutaties: het grootboek. Voorraad = som van mutaties. Nooit wijzigen, alleen toevoegen.
CREATE TABLE IF NOT EXISTS mutaties (
  id INTEGER PRIMARY KEY,
  tijd TEXT NOT NULL DEFAULT (datetime('now')),
  wijn_id INTEGER NOT NULL REFERENCES wijnen(id),
  locatie_id INTEGER NOT NULL REFERENCES locaties(id),
  aantal INTEGER NOT NULL,              -- + is erbij, - is eraf
  type TEXT NOT NULL CHECK (type IN ('inkoop','verkoop','reservering','vrijgave','correctie','breuk','proeverij','overboeking','overdracht')),
  eigenaar_id INTEGER REFERENCES bedrijven(id), -- van welk bedrijf de flessen zijn
  bedrijf_id INTEGER REFERENCES bedrijven(id),  -- welk bedrijf veroorzaakte de mutatie
  kostprijs REAL,                       -- per fles, voor waardering en marge
  referentie TEXT,                      -- ordernummer, factuurnummer, etc.
  bron TEXT,                            -- 'api','shopify','admin','mcp'
  idempotentie_sleutel TEXT UNIQUE,     -- voorkomt dubbele boekingen bij retries/webhooks
  opmerking TEXT,
  intercompany_factuur_id INTEGER REFERENCES facturen(id)  -- al doorbelast?
);
CREATE INDEX IF NOT EXISTS idx_mut_wijn ON mutaties(wijn_id, locatie_id);

-- Facturen (naar klant of intercompany)
CREATE TABLE IF NOT EXISTS facturen (
  id INTEGER PRIMARY KEY,
  nummer TEXT UNIQUE NOT NULL,
  bedrijf_id INTEGER NOT NULL REFERENCES bedrijven(id),     -- afzender
  soort TEXT NOT NULL CHECK (soort IN ('klant','intercompany')),
  klant_naam TEXT NOT NULL, klant_adres TEXT, klant_btw TEXT,
  klant_code TEXT,                    -- debiteurcode in het boekhoudpakket (Twinfield)
  ontvanger_bedrijf_id INTEGER REFERENCES bedrijven(id),
  datum TEXT NOT NULL, vervaldatum TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('concept','open','betaald','gecrediteerd')),
  referentie TEXT,
  totaal_excl REAL NOT NULL DEFAULT 0, totaal_btw REAL NOT NULL DEFAULT 0, totaal_incl REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS factuurregels (
  id INTEGER PRIMARY KEY,
  factuur_id INTEGER NOT NULL REFERENCES facturen(id),
  wijn_id INTEGER REFERENCES wijnen(id),
  omschrijving TEXT NOT NULL, aantal REAL NOT NULL, prijs REAL NOT NULL, btw_tarief REAL NOT NULL
);
-- Wat is naar welk boekhoudpakket gestuurd. Een intercompany-factuur heeft twee kanten:
-- verkoop bij de afzender (SnelStart) en inkoop bij de ontvanger (Twinfield).
CREATE TABLE IF NOT EXISTS boekhoud_exports (
  id INTEGER PRIMARY KEY,
  factuur_id INTEGER NOT NULL REFERENCES facturen(id),
  bedrijf_id INTEGER NOT NULL REFERENCES bedrijven(id),
  richting TEXT NOT NULL CHECK (richting IN ('verkoop','inkoop')),
  pakket TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('verzonden','fout','handmatig')),
  extern_id TEXT, fout TEXT,
  tijd TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (factuur_id, bedrijf_id, richting)
);
CREATE TABLE IF NOT EXISTS nummering (
  bedrijf_id INTEGER NOT NULL, jaar INTEGER NOT NULL, laatste INTEGER NOT NULL,
  PRIMARY KEY (bedrijf_id, jaar)
);
`);

// Kolommen toevoegen aan databases die al bestonden voor deze versie
const kolom = (tabel, naam, def) => {
  if (!db.prepare(`PRAGMA table_info(${tabel})`).all().some((c) => c.name === naam)) db.exec(`ALTER TABLE ${tabel} ADD COLUMN ${naam} ${def}`);
};
kolom('bedrijven', 'boekhouding', "TEXT CHECK (boekhouding IN ('snelstart','twinfield'))");
kolom('bedrijven', 'boekhoud_config', "TEXT NOT NULL DEFAULT '{}'");
kolom('facturen', 'klant_code', 'TEXT');
kolom('inkooporders', 'eigenaar_id', 'INTEGER REFERENCES bedrijven(id)');
kolom('wijnen', 'inkoopprijs', 'REAL'); // standaard inkoopprijs per fles, voor voorraad zonder inkooporder
// Wettelijke en productinformatie (etiket, webshop, e-label)
for (const [naam, def] of [
  ['categorie', 'TEXT'], ['herkomstbenaming', 'TEXT'], ['beschermd', 'TEXT'], ['subregio', 'TEXT'],
  ['suikergehalte', 'TEXT'], ['restsuiker', 'REAL'], ['afsluiting', 'TEXT'],
  ['allergenen', 'TEXT'], ['ingredienten', 'TEXT'], ['e_label_url', 'TEXT'], ['bottelaar', 'TEXT'], ['importeur', 'TEXT'],
  ['vw_energie_kj', 'REAL'], ['vw_energie_kcal', 'REAL'], ['vw_vet', 'REAL'], ['vw_verzadigd', 'REAL'],
  ['vw_koolhydraten', 'REAL'], ['vw_suikers', 'REAL'], ['vw_eiwit', 'REAL'], ['vw_zout', 'REAL'],
  ['keurmerken', 'TEXT'], ['bio_controlecode', 'TEXT'], ['rijping', 'TEXT'], ['serveertemperatuur', 'TEXT'], ['bewaarpotentieel', 'TEXT'],
]) kolom('wijnen', naam, def);
kolom('wijnen', 'bronnen', 'TEXT'); // waar de productgegevens vandaan komen (links), bv. ingevuld door Claude
// Losse instellingen, bv. de intrekbare beheerlink voor de Claude-app
db.exec('CREATE TABLE IF NOT EXISTS instellingen (sleutel TEXT PRIMARY KEY, waarde TEXT)');

// Voorraad per bedrijf (eigenaar) en het mutatietype 'overdracht'. SQLite kan een CHECK niet wijzigen,
// dus de tabel wordt eenmalig opnieuw opgebouwd. Bestaande voorraad wordt eigendom van de inkoper.
if (!db.prepare('PRAGMA table_info(mutaties)').all().some((c) => c.name === 'eigenaar_id')) {
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE mutaties_nieuw (
        id INTEGER PRIMARY KEY,
        tijd TEXT NOT NULL DEFAULT (datetime('now')),
        wijn_id INTEGER NOT NULL REFERENCES wijnen(id),
        locatie_id INTEGER NOT NULL REFERENCES locaties(id),
        aantal INTEGER NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('inkoop','verkoop','reservering','vrijgave','correctie','breuk','proeverij','overboeking','overdracht')),
        eigenaar_id INTEGER REFERENCES bedrijven(id),
        bedrijf_id INTEGER REFERENCES bedrijven(id),
        kostprijs REAL, referentie TEXT, bron TEXT,
        idempotentie_sleutel TEXT UNIQUE, opmerking TEXT,
        intercompany_factuur_id INTEGER REFERENCES facturen(id)
      );
      INSERT INTO mutaties_nieuw (id, tijd, wijn_id, locatie_id, aantal, type, eigenaar_id, bedrijf_id, kostprijs, referentie, bron,
          idempotentie_sleutel, opmerking, intercompany_factuur_id)
        SELECT id, tijd, wijn_id, locatie_id, aantal, type,
          (SELECT id FROM bedrijven WHERE is_inkoopentiteit = 1 ORDER BY id LIMIT 1),
          bedrijf_id, kostprijs, referentie, bron, idempotentie_sleutel, opmerking, intercompany_factuur_id FROM mutaties;
      DROP TABLE mutaties;
      ALTER TABLE mutaties_nieuw RENAME TO mutaties;
      CREATE INDEX idx_mut_wijn ON mutaties(wijn_id, locatie_id);
    `);
  })();
  db.pragma('foreign_keys = ON');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_mut_eigenaar ON mutaties(wijn_id, locatie_id, eigenaar_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_mut_ref ON mutaties(referentie)');

module.exports = db;
