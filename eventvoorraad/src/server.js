// Eventvoorraad — voorraad van drank, glaswerk en materiaal per locatie, reserveren en terugtellen per event,
// gekoppeld aan de wijnvoorraad. REST-API en webapp.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const s = require('./services');
const wijn = require('./wijn');
const exp = require('./export');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});
app.get('/health', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });
app.use(express.json({ limit: '2mb' }));

// ---------- Inloggen ----------
// ADMIN_KEY: alles. TEL_KEY (optioneel): voor medewerkers die alleen tellen, uitgeven en terugtellen.
const gelijk = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function rolVoor(sleutel) {
  if (!sleutel) return null;
  if (process.env.ADMIN_KEY && gelijk(sleutel, process.env.ADMIN_KEY)) return 'beheer';
  if (process.env.TEL_KEY && gelijk(sleutel, process.env.TEL_KEY)) return 'teller';
  return null;
}
function auth(req, res, next) {
  req.rol = rolVoor((req.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
  if (!req.rol) return res.status(401).json({ fout: 'Ongeldige of ontbrekende sleutel' });
  next();
}
const beheer = (req, res, next) => (req.rol === 'beheer' ? next() : res.status(403).json({ fout: 'Alleen voor beheer' }));
const fout = (res, e) => {
  if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ fout: 'Bestaat al (dubbele code of regel)' });
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ fout: e.message });
};
const h = (fn) => async (req, res) => { try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); } catch (e) { fout(res, e); } };
const csvStuur = (res, naam, inhoud) => res.type('text/csv; charset=utf-8').attachment(naam).send(inhoud);

const api = express.Router();
api.use(auth);

api.get('/ik', h((req) => ({ rol: req.rol, naam: req.rol === 'beheer' ? 'Beheer' : 'Teller' })));

// ---------- Locaties ----------
api.get('/locaties', h(() => db.prepare('SELECT * FROM locaties ORDER BY actief DESC, id').all()));
api.post('/locaties', beheer, h((req, res) => { res.status(201); return s.locatieOpslaan(req.body); }));
api.patch('/locaties/:code', beheer, h((req) => s.locatieOpslaan(req.body, req.params.code)));

// ---------- Artikelen ----------
api.get('/artikelen', h(() => db.prepare('SELECT * FROM artikelen ORDER BY actief DESC, categorie, naam').all()));
api.get('/categorieen', h(() => db.prepare('SELECT DISTINCT categorie FROM artikelen WHERE categorie IS NOT NULL ORDER BY categorie').all().map((r) => r.categorie)));
api.post('/artikelen', beheer, h((req, res) => { res.status(201); return s.artikelOpslaan(req.body); }));
api.patch('/artikelen/:id', beheer, h((req) => s.artikelOpslaan(req.body, Number(req.params.id))));
api.get('/artikelen/:id', h((req) => {
  const a = s.artikelOp(req.params.id);
  const v = s.voorraad({ alleen_actief: false }).artikelen.find((x) => x.id === a.id);
  const mutaties = db.prepare(`SELECT m.*, l.naam AS locatie, e.naam AS event FROM mutaties m JOIN locaties l ON l.id = m.locatie_id
    LEFT JOIN events e ON e.id = m.event_id WHERE m.artikel_id = ? ORDER BY m.id DESC LIMIT 100`).all(a.id);
  const events = db.prepare(`SELECT e.id, e.naam, e.datum_van, e.status, er.gepland, er.meegegeven, er.retour, er.breuk FROM event_regels er
    JOIN events e ON e.id = er.event_id WHERE er.artikel_id = ? ORDER BY e.datum_van DESC LIMIT 30`).all(a.id);
  return { ...v, mutaties, events };
}));

// ---------- Voorraad en boekingen ----------
api.get('/voorraad', h(() => s.voorraad()));
api.get('/mutaties', h((req) => db.prepare(`SELECT m.*, a.code, a.naam, l.naam AS locatie, e.naam AS event FROM mutaties m
  JOIN artikelen a ON a.id = m.artikel_id JOIN locaties l ON l.id = m.locatie_id LEFT JOIN events e ON e.id = m.event_id
  ORDER BY m.id DESC LIMIT ?`).all(Math.min(Number(req.query.limit) || 100, 1000))));
// Ontvangst (inkoop/levering), correctie of breuk op één locatie; meerdere regels tegelijk
api.post('/boekingen', h((req, res) => {
  const { type, locatie, regels, opmerking, referentie } = req.body;
  if (!['ontvangst', 'correctie', 'breuk'].includes(type)) throw new s.Fout(400, 'type moet ontvangst, correctie of breuk zijn');
  if (type !== 'breuk' && req.rol !== 'beheer') throw new s.Fout(403, 'Alleen voor beheer');
  if (!Array.isArray(regels) || !regels.length) throw new s.Fout(400, 'regels is verplicht');
  const l = s.locatieOp(locatie);
  res.status(201);
  return db.transaction(() => regels.map((r) => {
    const a = s.artikelOp(r.artikel_id);
    let n = Number(r.aantal);
    if (type === 'ontvangst' || type === 'breuk') n = Math.abs(n) * (type === 'breuk' ? -1 : 1);
    return s.boek({ artikel_id: a.id, locatie_id: l.id, aantal: n, type, referentie, opmerking });
  }))();
}));
api.post('/overboekingen', h((req, res) => {
  const { van, naar, regels, opmerking } = req.body;
  const v = s.locatieOp(van), n = s.locatieOp(naar);
  if (v.id === n.id) throw new s.Fout(400, 'Kies twee verschillende locaties');
  res.status(201);
  return db.transaction(() => (regels || []).flatMap((r) => {
    const a = s.artikelOp(r.artikel_id), aantal = Math.abs(Number(r.aantal));
    return [s.boek({ artikel_id: a.id, locatie_id: v.id, aantal: -aantal, type: 'overboeking', opmerking: opmerking || `naar ${n.naam}` }),
      s.boek({ artikel_id: a.id, locatie_id: n.id, aantal, type: 'overboeking', opmerking: opmerking || `van ${v.naam}` })];
  }))();
}));

// ---------- Events ----------
api.get('/events', h((req) => s.events(req.query)));
api.get('/events/:id', h((req) => s.event(req.params.id)));
// Beschikbaarheid per artikel voor een (nog niet opgeslagen) planning: ?van=&tot=&locatie=&event=
api.get('/beschikbaarheid', h((req) => {
  const { van, tot, locatie, event } = req.query;
  const ev = event ? s.event(event) : { id: 0, status: 'gepland' };
  return s.beschikbaarheid({ id: ev.id, status: ev.status, datum_van: van || ev.datum_van || s.vandaag(), datum_tot: tot || van || ev.datum_tot || s.vandaag(),
    locatie_id: locatie ? s.locatieOp(locatie).id : ev.locatie_id || db.prepare('SELECT id FROM locaties ORDER BY id LIMIT 1').get()?.id });
}));
api.post('/events', beheer, h(async (req, res) => { res.status(201); return s.wijnSync(s.eventOpslaan(req.body).id); }));
api.put('/events/:id', beheer, h(async (req) => s.wijnSync(s.eventOpslaan(req.body, req.params.id).id)));
api.post('/events/:id/kopie', beheer, h(async (req, res) => { res.status(201); return s.wijnSync(s.kopieer(req.params.id, req.body).id); }));
api.post('/events/:id/uitgifte', h(async (req) => s.wijnSync(s.uitgeven(req.params.id, req.body).id)));
api.post('/events/:id/terugtellen', h(async (req) => {
  const ev = s.terugtellen(req.params.id, { ...req.body, afsluiten: false });
  return ev;
}));
api.post('/events/:id/afsluiten', h(async (req) => s.wijnSync(s.terugtellen(req.params.id, { ...req.body, afsluiten: true }).id)));
api.post('/events/:id/annuleren', beheer, h(async (req) => s.wijnSync(s.annuleren(req.params.id).id)));
api.post('/events/:id/wijn-sync', h(async (req) => s.wijnSync(req.params.id)));
api.delete('/events/:id', beheer, h((req) => s.verwijderen(req.params.id)));

// ---------- Tellingen ----------
api.get('/tellingen', h(() => s.tellingen()));
api.get('/tellingen/:id', h((req) => s.telling(req.params.id)));
api.post('/tellingen', h((req, res) => { res.status(201); return s.tellingMaken(req.body); }));
api.post('/tellingen/ronde', h((req, res) => { res.status(201); return s.telRonde(req.body); }));
api.put('/tellingen/:id', h((req) => s.tellingOpslaan(req.params.id, req.body)));
api.post('/tellingen/:id/verwerken', h(async (req) => s.tellingWijnSync(s.tellingVerwerken(req.params.id, req.body).id)));
api.post('/tellingen/:id/wijn-sync', h(async (req) => s.tellingWijnSync(req.params.id)));
api.delete('/tellingen/:id', h((req) => {
  const t = s.telling(req.params.id);
  if (t.status !== 'concept') throw new s.Fout(409, 'Een verwerkte telling blijft bewaard');
  db.prepare('DELETE FROM tellingen WHERE id = ?').run(t.id);
  return { ok: true };
}));

// ---------- Overzicht ----------
api.get('/dashboard', h(() => {
  const vandaag = s.vandaag();
  const over14 = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const v = s.voorraad();
  const komend = s.events({ status: 'gepland', tot: over14 }).map((e) => ({ ...e, tekorten: s.event(e.id).totaal.tekorten }));
  const lopend = s.events({ status: 'uitgegeven' });
  return {
    voorraad: { artikelen: v.artikelen.length, waarde: s.rond(v.artikelen.reduce((n, a) => n + (a.waarde || 0), 0)),
      op_event: v.artikelen.reduce((n, a) => n + a.op_event, 0) },
    onder_minimum: v.artikelen.filter((a) => a.onder_minimum || a.tekort).map(({ id, naam, vrij, minimum, eenheid, tekort }) => ({ id, naam, vrij, minimum, eenheid, tekort })),
    komend, lopend,
    terug_te_tellen: lopend.filter((e) => e.datum_tot < vandaag),
    wijn_fouten: db.prepare("SELECT id, naam, wijn_fout FROM events WHERE wijn_status = 'fout'").all(),
    telling_wijn_fouten: db.prepare("SELECT t.id, l.naam AS locatie_naam, t.wijn_fout FROM tellingen t JOIN locaties l ON l.id = t.locatie_id WHERE t.wijn_status = 'fout'").all(),
    open_tellingen: db.prepare("SELECT t.id, l.naam AS locatie_naam, t.aangemaakt FROM tellingen t JOIN locaties l ON l.id = t.locatie_id WHERE t.status = 'concept'").all(),
    laatst_geteld: db.prepare(`SELECT l.naam, (SELECT MAX(verwerkt_op) FROM tellingen t WHERE t.locatie_id = l.id AND t.status = 'verwerkt') AS laatst
      FROM locaties l WHERE l.actief = 1 ORDER BY l.id`).all(),
  };
}));

// ---------- Wijnvoorraad (doorgegeven, zodat de sleutel van de wijnvoorraad op de server blijft) ----------
api.get('/wijn/status', h(() => wijn.status()));
api.get('/wijn/wijnen', h((req) => wijn.wijnen(req.query.bedrijf)));
api.get('/wijn/voorraad', h((req) => wijn.voorraad({ locatie: req.query.locatie, bedrijf: req.query.bedrijf })));
api.get('/wijn/locaties', h(() => wijn.locaties()));
api.get('/wijn/bedrijven', h(() => wijn.bedrijven()));

// ---------- Exports ----------
api.get('/export/voorraad.csv', (req, res) => { try { csvStuur(res, `voorraad-${s.vandaag()}.csv`, exp.voorraad()); } catch (e) { fout(res, e); } });
api.get('/export/mutaties.csv', (req, res) => { try { csvStuur(res, `mutaties-${s.vandaag()}.csv`, exp.mutaties(req.query)); } catch (e) { fout(res, e); } });
api.get('/export/events.csv', (req, res) => { try { csvStuur(res, `events-${s.vandaag()}.csv`, exp.events(req.query)); } catch (e) { fout(res, e); } });
api.get('/export/verbruik.csv', (req, res) => { try { csvStuur(res, `verbruik-${req.query.van || 'begin'}-${req.query.tot || s.vandaag()}.csv`, exp.verbruik(req.query)); } catch (e) { fout(res, e); } });
api.get('/export/events/:id.csv', (req, res) => { try { csvStuur(res, `event-${req.params.id}.csv`, exp.event(req.params.id)); } catch (e) { fout(res, e); } });
api.get('/export/tellingen/:id.csv', (req, res) => { try { csvStuur(res, `telling-${req.params.id}.csv`, exp.telling(req.params.id)); } catch (e) { fout(res, e); } });

// Back-up van de hele database
api.get('/backup', beheer, async (req, res) => {
  const os = require('os'), fs = require('fs');
  const pad = path.join(os.tmpdir(), `event-backup-${Date.now()}.db`);
  try {
    await db.backup(pad);
    res.download(pad, `eventvoorraad-${s.vandaag()}.db`, () => fs.rm(pad, { force: true }, () => {}));
  } catch (e) { fs.rm(pad, { force: true }, () => {}); fout(res, e); }
});

app.use('/api', api);
app.use(express.static(path.join(__dirname, '..', 'public')));

if (require.main === module) {
  const { ADMIN_KEY, NODE_ENV } = process.env;
  if (!ADMIN_KEY || ADMIN_KEY.length < 24) {
    const melding = 'ADMIN_KEY ontbreekt of is korter dan 24 tekens.';
    if (NODE_ENV === 'production') { console.error(melding); process.exit(1); }
    console.warn('Let op: ' + melding);
  }
  if (require('./basis').basisInrichting()) console.log('Lege database: hoofdmagazijn aangemaakt.');
  if (!wijn.actief()) console.warn('Let op: WIJN_API_URL en WIJN_API_KEY ontbreken; wijnen op events worden niet gekoppeld.');
  const port = process.env.PORT || 3100;
  app.listen(port, () => console.log(`Eventvoorraad draait op poort ${port}`));
}
module.exports = app;
