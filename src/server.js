// Centrale wijnvoorraad & facturatie — REST-API, Shopify-webhook, MCP-endpoint en beheerscherm.
const express = require('express');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const s = require('./services');
const shopify = require('./shopify');
const mcp = require('./mcp');
const factuurHtml = require('./factuur-html');
const boekhouding = require('./boekhouding');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});
// Versie van deze uitrol: de webapp herlaadt zichzelf als die verandert
const VERSIE = process.env.RAILWAY_DEPLOYMENT_ID || process.env.RAILWAY_GIT_COMMIT_SHA || String(Date.now());
app.use((req, res, next) => { res.setHeader('X-App-Versie', VERSIE); next(); });
app.get('/health', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });
// Shopify-webhook heeft de ruwe body nodig voor de HMAC-controle
app.post('/webhooks/shopify', express.raw({ type: '*/*' }), (req, res) => {
  if (!shopify.hmacGeldig(req.body, req.get('X-Shopify-Hmac-Sha256'))) return res.status(401).json({ fout: 'Ongeldige handtekening' });
  try {
    res.json(shopify.verwerkOrder(req.get('X-Shopify-Topic'), JSON.parse(req.body.toString('utf8'))));
  } catch (e) { fout(res, e); }
});
app.use(express.json({ limit: '1mb' }));

// ---------- Authenticatie ----------
// Elk bedrijf/app heeft een eigen API-sleutel (header: Authorization: Bearer <sleutel>).
// ADMIN_KEY geeft beheerrechten (wijnkaart, inkoop, prijzen, intercompany).
function bedrijfVoorSleutel(sleutel) {
  if (!sleutel) return null;
  if (process.env.ADMIN_KEY && sleutel === process.env.ADMIN_KEY) {
    const b = db.prepare('SELECT * FROM bedrijven WHERE is_inkoopentiteit = 1').get() || db.prepare('SELECT * FROM bedrijven LIMIT 1').get();
    return { ...b, admin: true };
  }
  const b = db.prepare('SELECT * FROM bedrijven WHERE api_key = ?').get(sleutel);
  return b ? { ...b, admin: false } : null;
}
function auth(req, res, next) {
  const b = bedrijfVoorSleutel((req.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
  if (!b) return res.status(401).json({ fout: 'Ongeldige of ontbrekende API-sleutel' });
  // Beheerder mag namens een ander bedrijf handelen via header X-Bedrijf
  if (b.admin && req.get('X-Bedrijf')) {
    const ander = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(req.get('X-Bedrijf'));
    if (!ander) return res.status(404).json({ fout: 'Onbekend bedrijf' });
    req.bedrijf = { ...ander, admin: true };
  } else req.bedrijf = b;
  next();
}
const admin = (req, res, next) => (req.bedrijf.admin ? next() : res.status(403).json({ fout: 'Alleen voor beheer' }));
const fout = (res, e) => {
  if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ fout: 'Bestaat al (dubbele code, SKU of nummer)' });
  res.status(e.status || 500).json({ fout: e.message });
};
const h = (fn) => (req, res) => { try { const r = fn(req, res); if (r !== undefined) res.json(r); } catch (e) { fout(res, e); } };
const veilig = ({ api_key, ...b }) => b;

const api = express.Router();
api.use(auth);

api.get('/ik', h((req) => veilig(req.bedrijf)));
api.get('/bedrijven', h(() => db.prepare('SELECT * FROM bedrijven').all().map(veilig)));
api.get('/locaties', h(() => db.prepare('SELECT * FROM locaties').all()));
api.get('/leveranciers', h(() => db.prepare('SELECT * FROM leveranciers ORDER BY naam').all()));
api.post('/leveranciers', admin, h((req) => {
  const { naam, land, contact, email } = req.body;
  if (!naam) throw new s.Fout(400, 'naam is verplicht');
  const r = db.prepare('INSERT INTO leveranciers (naam, land, contact, email) VALUES (?,?,?,?)').run(naam, land ?? null, contact ?? null, email ?? null);
  return db.prepare('SELECT * FROM leveranciers WHERE id = ?').get(r.lastInsertRowid);
}));

// Wijnkaart: iedereen leest, met de prijzen van het eigen bedrijf; alleen beheer wijzigt
api.get('/wijnen', h((req) => db.prepare(`SELECT w.*, l.naam AS leverancier, p.verkoopprijs, p.intern_tarief FROM wijnen w
  LEFT JOIN leveranciers l ON l.id = w.leverancier_id
  LEFT JOIN prijzen p ON p.wijn_id = w.id AND p.bedrijf_id = ? ORDER BY w.naam`).all(req.bedrijf.id)
  .map((w) => (req.bedrijf.admin ? { ...w, kostprijs: s.gemiddeldeKostprijs(w.id) } : s.zonderInkoop(w)))));
api.get('/wijnen/:sku', h((req) => {
  const w = s.wijnOpSku(req.params.sku);
  const prijzen = db.prepare('SELECT b.code AS bedrijf, p.verkoopprijs, p.intern_tarief FROM prijzen p JOIN bedrijven b ON b.id = p.bedrijf_id WHERE wijn_id = ?').all(w.id);
  return { ...s.zonderInkoop(w, req.bedrijf.admin), voorraad: s.voorraad({ sku: w.sku, ...(req.bedrijf.admin ? {} : { voor_bedrijf: req.bedrijf }) })[0],
    prijzen: req.bedrijf.admin ? prijzen : prijzen.filter((p) => p.bedrijf === req.bedrijf.code) };
}));
// Voorstel voor een SKU terwijl je een nieuwe wijn invult
api.get('/sku-voorstel', admin, h((req) => ({ sku: s.skuVoorstel(req.query) })));
// E-label lezen (link achter de QR-code, of geplakte tekst): geeft een voorstel, slaat niets op
api.post('/elabel', admin, async (req, res) => {
  try { res.json(await require('./elabel').elabelLezen(req.body || {})); } catch (e) { fout(res, e); }
});
api.post('/wijnen', admin, h((req, res) => { res.status(201); return s.wijnOpslaan(req.body); }));
api.patch('/wijnen/:sku', admin, h((req) => s.wijnOpslaan(req.body, s.wijnOpSku(req.params.sku).id)));
api.put('/wijnen/:sku/prijzen/:bedrijf', admin, h((req) => {
  const w = s.wijnOpSku(req.params.sku);
  const b = db.prepare('SELECT id FROM bedrijven WHERE code = ?').get(req.params.bedrijf);
  if (!b) throw new s.Fout(404, 'Onbekend bedrijf');
  s.prijsZetten(w.id, b.id, req.body);
  return db.prepare('SELECT * FROM prijzen WHERE wijn_id = ? AND bedrijf_id = ?').get(w.id, b.id);
}));

// Voorraad
// Beheer ziet alle voorraad (optioneel per eigenaar); een bedrijf ziet wat het mag gebruiken: eigen voorraad + die van de inkoper
api.get('/voorraad', h((req) => s.voorraad({ sku: req.query.sku, locatie: req.query.locatie,
  ...(req.bedrijf.admin && !req.get('X-Bedrijf') ? { eigenaar: req.query.eigenaar } : { voor_bedrijf: req.bedrijf }) })));
api.get('/mutaties', h((req) => {
  const lim = Math.min(Number(req.query.limit) || 100, 1000);
  const eigen = req.bedrijf.admin ? '' : 'AND m.bedrijf_id = @bid';
  return db.prepare(`SELECT m.*, w.sku, w.naam, l.code AS locatie, b.code AS bedrijf FROM mutaties m
    JOIN wijnen w ON w.id = m.wijn_id JOIN locaties l ON l.id = m.locatie_id LEFT JOIN bedrijven b ON b.id = m.bedrijf_id
    WHERE (@sku IS NULL OR w.sku = @sku) ${eigen} ORDER BY m.id DESC LIMIT ${lim}`).all({ sku: req.query.sku ?? null, bid: req.bedrijf.id });
}));
api.post('/verkoop', h((req, res) => { res.status(201); return s.verkoop(req.bedrijf, req.body); }));
api.post('/reserveringen', h((req, res) => { res.status(201); return s.reserveer(req.bedrijf, req.body); }));
api.put('/reserveringen/:referentie', h((req) => s.reserveringZetten(req.bedrijf, { ...req.body, referentie: req.params.referentie })));
api.delete('/reserveringen/:referentie', h((req) => s.vrijgeven(req.bedrijf, { referentie: req.params.referentie })));
api.post('/correcties', admin, h((req, res) => {
  const { sku, locatie, aantal, type = 'correctie', opmerking, eigenaar } = req.body;
  if (!['correctie', 'breuk', 'overboeking'].includes(type)) throw new s.Fout(400, 'type moet correctie, breuk of overboeking zijn');
  res.status(201);
  return s.boek({ sku, locatie, eigenaar, aantal, type, bedrijf_id: req.bedrijf.id, opmerking, bron: 'admin' });
}));
api.post('/overboekingen', admin, h((req, res) => {
  const { sku, van, naar, aantal, eigenaar } = req.body;
  if (van === naar) throw new s.Fout(400, 'Kies twee verschillende locaties');
  res.status(201);
  return db.transaction(() => [
    s.boek({ sku, locatie: van, eigenaar, aantal: -Math.abs(aantal), type: 'overboeking', bron: 'admin', opmerking: `naar ${naar}` }),
    s.boek({ sku, locatie: naar, eigenaar, aantal: Math.abs(aantal), type: 'overboeking', bron: 'admin', opmerking: `van ${van}` }),
  ])();
}));
// Eigendom overdragen tussen bedrijven (flessen blijven staan)
api.post('/overdrachten', admin, h((req, res) => { res.status(201); return s.overdracht(req.body); }));

// Inkoop
api.get('/inkooporders', admin, h(() => db.prepare('SELECT id FROM inkooporders ORDER BY id DESC').all().map((o) => s.inkooporder(o.id))));
api.get('/inkooporders/:id', admin, h((req) => s.inkooporder(Number(req.params.id))));
api.post('/inkooporders', admin, h((req, res) => { res.status(201); return s.inkooporderAanmaken(req.body); }));
api.post('/inkooporders/:id/ontvangen', admin, h((req) => s.inkoopOntvangen(Number(req.params.id), req.body, req.bedrijf)));

// Facturen
api.get('/facturen', h((req) => db.prepare(`SELECT f.*, b.code AS bedrijf,
    (SELECT group_concat(bb.code || ':' || e.status, ', ') FROM boekhoud_exports e JOIN bedrijven bb ON bb.id = e.bedrijf_id
      WHERE e.factuur_id = f.id) AS boekhouding
  FROM facturen f JOIN bedrijven b ON b.id = f.bedrijf_id
  WHERE (@admin = 1 OR f.bedrijf_id = @bid OR f.ontvanger_bedrijf_id = @bid) ORDER BY f.id DESC`)
  .all({ admin: req.bedrijf.admin ? 1 : 0, bid: req.bedrijf.id })));
const magFactuurZien = (req, f) => req.bedrijf.admin || f.bedrijf_id === req.bedrijf.id || f.ontvanger_bedrijf_id === req.bedrijf.id;
api.get('/facturen/:nummer', h((req) => {
  const f = s.factuur(req.params.nummer);
  if (!magFactuurZien(req, f)) throw new s.Fout(404, 'Factuur niet gevonden');
  return f;
}));
// Printbare factuur; de webapp opent hem als PDF-weergave. Via de API zodat de sleutel niet in een URL staat.
api.get('/facturen/:nummer/html', (req, res) => {
  try {
    const f = s.factuur(req.params.nummer);
    if (!magFactuurZien(req, f)) throw new s.Fout(404, 'Factuur niet gevonden');
    res.type('html').send(factuurHtml(f));
  } catch (e) { fout(res, e); }
});
api.post('/facturen', h((req, res) => { res.status(201); return s.factuurMaken(req.bedrijf, { ...req.body, soort: 'klant' }); }));
api.patch('/facturen/:nummer/status', h((req) => {
  const f = s.factuur(req.params.nummer);
  if (!req.bedrijf.admin && f.bedrijf_id !== req.bedrijf.id) throw new s.Fout(404, 'Factuur niet gevonden');
  if (!['open', 'betaald', 'gecrediteerd'].includes(req.body.status)) throw new s.Fout(400, 'Ongeldige status');
  db.prepare('UPDATE facturen SET status = ? WHERE id = ?').run(req.body.status, f.id);
  return s.factuur(f.id);
}));
api.post('/intercompany', admin, h((req, res) => { res.status(201); return s.intercompanyAfrekenen(req.body); }));

require('./app-routes')(api, { admin, h, veilig });
require('./events').routes(api, { h });

// Boekhouding (SnelStart voor Vinonair, Twinfield voor The Beverage Company)
api.get('/bedrijven/:code/boekhouding', admin, h((req) => {
  const b = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(req.params.code);
  if (!b) throw new s.Fout(404, 'Onbekend bedrijf');
  return { pakket: b.boekhouding, config: boekhouding.config(b) };
}));
api.put('/bedrijven/:code/boekhouding', admin, h((req) => {
  const b = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(req.params.code);
  if (!b) throw new s.Fout(404, 'Onbekend bedrijf');
  const { pakket = b.boekhouding, config = {} } = req.body;
  if (pakket && !['snelstart', 'twinfield'].includes(pakket)) throw new s.Fout(400, 'pakket moet snelstart of twinfield zijn');
  const nieuw = { ...JSON.parse(b.boekhoud_config || '{}'), ...config };
  db.prepare('UPDATE bedrijven SET boekhouding = ?, boekhoud_config = ? WHERE id = ?').run(pakket ?? null, JSON.stringify(nieuw), b.id);
  return { pakket, config: boekhouding.config({ ...b, boekhouding: pakket, boekhoud_config: JSON.stringify(nieuw) }) };
}));
api.get('/boekhouding/openstaand', h((req) => boekhouding.openstaand(req.bedrijf.id)));
api.get('/boekhouding/export.csv', (req, res) => {
  const { van = '2000-01-01', tot = '2999-12-31' } = req.query;
  res.type('text/csv').attachment(`boekhouding-${req.bedrijf.code}-${van}-${tot}.csv`).send(boekhouding.csv(req.bedrijf.id, van, tot));
});
const factuurVoorBoekhouding = (req) => {
  const f = s.factuur(req.params.nummer);
  if (!magFactuurZien(req, f)) throw new s.Fout(404, 'Factuur niet gevonden');
  return f;
};
api.get('/facturen/:nummer/boekhouding', h((req) => {
  const f = factuurVoorBoekhouding(req);
  const v = boekhouding.voorbeeld(f.nummer);
  return req.bedrijf.admin ? v : v.filter((x) => x.bedrijf === req.bedrijf.code);
}));
api.post('/facturen/:nummer/boekhouding', async (req, res) => {
  try {
    const f = factuurVoorBoekhouding(req);
    res.json(await boekhouding.verstuur(f.nummer, req.bedrijf.admin ? {} : { alleen_bedrijf_id: req.bedrijf.id }));
  } catch (e) { fout(res, e); }
});
api.post('/facturen/:nummer/boekhouding/handmatig', h((req) => {
  const f = factuurVoorBoekhouding(req);
  const richting = f.bedrijf_id === req.bedrijf.id ? 'verkoop' : 'inkoop';
  boekhouding.markeerHandmatig(f.nummer, req.bedrijf.id, richting);
  return { ok: true, richting };
}));

// Back-up: een consistente kopie van de hele database om te downloaden
api.get('/backup', admin, async (req, res) => {
  const os = require('os'), fs = require('fs');
  const pad = path.join(os.tmpdir(), `wijn-backup-${Date.now()}.db`);
  try {
    await db.backup(pad);
    res.download(pad, `wijnvoorraad-${s.vandaag()}.db`, () => fs.rm(pad, { force: true }, () => {}));
  } catch (e) { fs.rm(pad, { force: true }, () => {}); fout(res, e); }
});

// Shopify-sync (beschikbare voorraad naar de webshop)
api.post('/shopify/sync', admin, async (req, res) => { try { res.json(await shopify.syncNaarShopify()); } catch (e) { fout(res, e); } });

app.use('/api', api);

// MCP voor Claude / de Bevco-app. De sleutel staat in het pad, omdat claude.ai-connectors zonder OAuth geen headers meesturen.
// Naast de bedrijfssleutels is er een aparte, intrekbare beheerlink voor de Claude-app (Instellingen → Claude-app).
// Die geeft via MCP beheerrechten, maar werkt niet als sleutel voor de REST-API of de webapp.
function mcpBeheerder(sleutel) {
  const b = db.prepare("SELECT waarde FROM instellingen WHERE sleutel = 'beheer_mcp'").get();
  if (!b?.waarde || !sleutel || sleutel.length !== b.waarde.length
    || !require('crypto').timingSafeEqual(Buffer.from(sleutel), Buffer.from(b.waarde))) return null;
  const ink = db.prepare('SELECT * FROM bedrijven WHERE is_inkoopentiteit = 1').get();
  return { ...ink, admin: true, via: 'claude-app' };
}
app.post('/mcp/:sleutel', async (req, res) => {
  const b = mcpBeheerder(req.params.sleutel) || bedrijfVoorSleutel(req.params.sleutel);
  if (!b) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Ongeldige sleutel' } });
  const berichten = Array.isArray(req.body) ? req.body : [req.body];
  const antwoorden = (await Promise.all(berichten.map((m) => mcp.handle(b, m)))).filter(Boolean);
  if (!antwoorden.length) return res.status(202).end();
  res.json(Array.isArray(req.body) ? antwoorden : antwoorden[0]);
});
app.get('/mcp/:sleutel', (req, res) => res.status(405).set('Allow', 'POST').end());

// index.html krijgt een import map met het versienummer achter elk script:
// zo haalt elke browser na een uitrol gegarandeerd de nieuwe bestanden op
const PUBLIC = path.join(__dirname, '..', 'public');
const indexHtml = (() => {
  const v = encodeURIComponent(VERSIE);
  const imports = {};
  for (const f of fs.readdirSync(path.join(PUBLIC, 'js'), { recursive: true })) {
    if (f.endsWith('.js')) { const u = '/js/' + f.split(path.sep).join('/'); imports[u] = `${u}?v=${v}`; }
  }
  return fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
    .replace('<script type="module"', `<script type="importmap">${JSON.stringify({ imports })}</script>\n<script type="module"`)
    .replace(`href="/css/app.css"`, `href="/css/app.css?v=${v}"`)
    .replace(`src="/js/app.js"`, `src="/js/app.js?v=${v}"`);
})();
app.get(['/', '/index.html'], (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(indexHtml); });
// QR-lezer voor browsers zonder ingebouwde BarcodeDetector (o.a. iPhone)
app.get('/vendor/jsQR.js', (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(require.resolve('jsqr/dist/jsQR.js')));
app.use(express.static(PUBLIC, { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

if (require.main === module) {
  const { ADMIN_KEY, NODE_ENV, SHOPIFY_SYNC_MINUTEN } = process.env;
  if (!ADMIN_KEY || ADMIN_KEY.length < 24) {
    const melding = 'ADMIN_KEY ontbreekt of is korter dan 24 tekens; zonder een sterke beheersleutel kan niemand veilig inloggen.';
    if (NODE_ENV === 'production') { console.error(melding); process.exit(1); }
    console.warn('Let op: ' + melding);
  }
  if (require('./basis').basisInrichting()) console.log('Lege database: Vinonair, The Beverage Company en het hoofdmagazijn aangemaakt.');
  // Beschikbare voorraad periodiek naar Shopify sturen
  if (Number(SHOPIFY_SYNC_MINUTEN) > 0) {
    setInterval(() => shopify.syncNaarShopify()
      .then((r) => console.log(`Shopify-sync: ${r.filter((x) => x.ok).length}/${r.length} bijgewerkt`))
      .catch((e) => console.error('Shopify-sync mislukt:', e.message)), Number(SHOPIFY_SYNC_MINUTEN) * 60_000);
  }
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Wijnvoorraad draait op poort ${port}`));
}
module.exports = app;
