// Database: één SQLite-bestand. Voorraad = som van mutaties (grootboek), net als in de wijnvoorraad.
const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(process.env.DB_PATH || path.join(__dirname, '..', 'event.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS locaties (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  naam TEXT NOT NULL,
  wijn_locatie TEXT,                  -- code van dezelfde plek in de wijnvoorraad (voor wijnen bij een telling)
  actief INTEGER NOT NULL DEFAULT 1
);

-- Artikelen: alles behalve wijn (wijn staat in de wijnvoorraad-app)
CREATE TABLE IF NOT EXISTS artikelen (
  id INTEGER PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  naam TEXT NOT NULL,
  categorie TEXT,                     -- bv. Bier, Fris, Sterk, Glaswerk, Materiaal
  soort TEXT NOT NULL DEFAULT 'verbruik' CHECK (soort IN ('verbruik','retour')),
                                      -- verbruik: wat niet terugkomt is op (drank); retour: moet terugkomen (glazen, tafels)
  eenheid TEXT NOT NULL DEFAULT 'stuk',
  verpakking TEXT,                    -- bv. krat, doos, tray
  per_verpakking INTEGER NOT NULL DEFAULT 1,
  kostprijs REAL,                     -- per eenheid, excl. btw (voor waarde en verbruik)
  minimum INTEGER NOT NULL DEFAULT 0,
  ean TEXT,
  opmerking TEXT,
  actief INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  naam TEXT NOT NULL,
  datum_van TEXT NOT NULL,
  datum_tot TEXT NOT NULL,
  klant TEXT, plaats TEXT, contact TEXT, opmerking TEXT,
  locatie_id INTEGER NOT NULL REFERENCES locaties(id),         -- waar het vandaan komt
  retour_locatie_id INTEGER REFERENCES locaties(id),           -- waar het naartoe teruggaat
  status TEXT NOT NULL DEFAULT 'gepland' CHECK (status IN ('gepland','uitgegeven','afgesloten','geannuleerd')),
  -- koppeling met de wijnvoorraad
  wijn_bedrijf TEXT,                  -- namens welk bedrijf (alleen met een beheersleutel)
  wijn_locatie TEXT,                  -- uit welke locatie van de wijnvoorraad
  wijn_soort TEXT NOT NULL DEFAULT 'verkoop' CHECK (wijn_soort IN ('verkoop','proeverij')),
  wijn_referentie TEXT,               -- vaste referentie in de wijnvoorraad, bv. EVT-12
  wijn_status TEXT,                   -- null (niets te doen), ok, fout
  wijn_fout TEXT, wijn_tijd TEXT,
  wijn_stand TEXT,                    -- wat het laatst in de wijnvoorraad is gereserveerd (om onnodige boekingen te voorkomen)
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now')),
  uitgegeven_op TEXT, afgesloten_op TEXT
);

-- Regels van een event: een artikel uit deze app óf een wijn uit de wijnvoorraad
CREATE TABLE IF NOT EXISTS event_regels (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  artikel_id INTEGER REFERENCES artikelen(id),
  wijn_sku TEXT, wijn_naam TEXT,
  gepland INTEGER NOT NULL DEFAULT 0,     -- gereserveerd
  meegegeven INTEGER,                     -- echt meegenomen (null = nog niet uitgegeven)
  retour INTEGER,                         -- teruggeteld (null = nog niet geteld)
  breuk INTEGER NOT NULL DEFAULT 0,       -- kapot of kwijt
  opmerking TEXT,
  CHECK ((artikel_id IS NULL) <> (wijn_sku IS NULL)),
  UNIQUE (event_id, artikel_id), UNIQUE (event_id, wijn_sku)
);

-- Mutaties: het grootboek. Nooit wijzigen, alleen toevoegen.
CREATE TABLE IF NOT EXISTS mutaties (
  id INTEGER PRIMARY KEY,
  tijd TEXT NOT NULL DEFAULT (datetime('now')),
  artikel_id INTEGER NOT NULL REFERENCES artikelen(id),
  locatie_id INTEGER NOT NULL REFERENCES locaties(id),
  aantal INTEGER NOT NULL,                -- + erbij, - eraf
  type TEXT NOT NULL CHECK (type IN ('ontvangst','telling','correctie','breuk','overboeking','event_uit','event_retour')),
  event_id INTEGER REFERENCES events(id),
  telling_id INTEGER,
  referentie TEXT, opmerking TEXT
);
CREATE INDEX IF NOT EXISTS idx_mut ON mutaties(artikel_id, locatie_id);

-- Tellingen per locatie: eerst invullen (concept), dan verwerken
CREATE TABLE IF NOT EXISTS tellingen (
  id INTEGER PRIMARY KEY,
  locatie_id INTEGER NOT NULL REFERENCES locaties(id),
  status TEXT NOT NULL DEFAULT 'concept' CHECK (status IN ('concept','verwerkt')),
  opmerking TEXT,
  aangemaakt TEXT NOT NULL DEFAULT (datetime('now')),
  verwerkt_op TEXT,
  wijn_status TEXT, wijn_fout TEXT
);
CREATE TABLE IF NOT EXISTS telling_regels (
  id INTEGER PRIMARY KEY,
  telling_id INTEGER NOT NULL REFERENCES tellingen(id) ON DELETE CASCADE,
  artikel_id INTEGER REFERENCES artikelen(id),
  wijn_sku TEXT, wijn_naam TEXT,
  geteld INTEGER,
  systeem INTEGER,                        -- stand volgens het systeem op het moment van verwerken
  CHECK ((artikel_id IS NULL) <> (wijn_sku IS NULL)),
  UNIQUE (telling_id, artikel_id), UNIQUE (telling_id, wijn_sku)
);
`);

module.exports = db;
