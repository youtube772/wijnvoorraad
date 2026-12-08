// Extra API-routes voor de webapp: dashboard, wijndetail, voorraadtelling, klanten, bedrijven en locaties.
const crypto = require('crypto');
const db = require('./db');
const s = require('./services');
const boekhouding = require('./boekhouding');

module.exports = function appRoutes(api, { admin, h, veilig }) {
  // ---------- Prijslijst: alle prijzen in één tabel ----------
  api.get('/prijslijst', admin, h(() => {
    const bedrijven = db.prepare('SELECT id, code, naam, is_inkoopentiteit FROM bedrijven ORDER BY is_inkoopentiteit DESC, naam').all();
    const prijzen = db.prepare('SELECT * FROM prijzen').all();
    const wijnen = db.prepare('SELECT id, sku, naam, producent, jaargang, actief, inkoopprijs FROM wijnen ORDER BY actief DESC, naam, jaargang').all()
      .map((w) => ({ ...w, kostprijs: s.gemiddeldeKostprijs(w.id),
        prijzen: Object.fromEntries(bedrijven.map((b) => {
          const p = prijzen.find((x) => x.wijn_id === w.id && x.bedrijf_id === b.id);
          return [b.code, { verkoopprijs: p?.verkoopprijs ?? null, intern_tarief: p?.intern_tarief ?? null }];
        })) }));
    const vrd = new Map(s.voorraad({}).map((v) => [v.sku, v.fysiek]));
    for (const w of wijnen) w.fysiek = vrd.get(w.sku) ?? 0;
    return { bedrijven: bedrijven.map((b) => ({ code: b.code, naam: b.naam, inkoper: !!b.is_inkoopentiteit })), wijnen };
  }));
  // Alleen gewijzigde velden meesturen: { regels: [{ sku, inkoopprijs?, prijzen?: { CODE: { verkoopprijs?, intern_tarief? } } }] }
  api.put('/prijslijst', admin, h((req) => {
    const regels = req.body?.regels;
    if (!Array.isArray(regels)) throw new s.Fout(400, 'regels ontbreekt');
    const getal = (v, wat) => {
      if (v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new s.Fout(400, `Ongeldige ${wat}: ${v}`);
      return s.rond(n);
    };
    db.transaction(() => {
      for (const r of regels) {
        const w = s.wijnOpSku(r.sku);
        if (r.inkoopprijs !== undefined) db.prepare('UPDATE wijnen SET inkoopprijs = ? WHERE id = ?').run(getal(r.inkoopprijs, `inkoopprijs bij ${r.sku}`), w.id);
        for (const [code, p] of Object.entries(r.prijzen || {})) {
          const b = s.bedrijfOpCode(code);
          const upd = {};
          for (const k of ['verkoopprijs', 'intern_tarief']) if (p[k] !== undefined) upd[k] = getal(p[k], `${k} bij ${r.sku}`);
          s.prijsZetten(w.id, b.id, upd);
        }
      }
    })();
    return { bijgewerkt: regels.length };
  }));

  // ---------- Dashboard ----------
  api.get('/dashboard', h((req) => {
    const b = req.bedrijf;
    const voorraad = s.voorraad(b.admin ? {} : { voor_bedrijf: b });
    const maandStart = s.vandaag().slice(0, 8) + '01';
    const eigen = b.admin ? '' : 'AND f.bedrijf_id = @bid';
    const facturen = db.prepare(`SELECT
        SUM(CASE WHEN f.status = 'open' THEN f.totaal_incl ELSE 0 END) AS open_bedrag,
        SUM(CASE WHEN f.status = 'open' THEN 1 ELSE 0 END) AS open_aantal,
        SUM(CASE WHEN f.status = 'open' AND f.vervaldatum < @vandaag THEN 1 ELSE 0 END) AS te_laat,
        SUM(CASE WHEN f.datum >= @maand AND f.soort = 'klant' THEN f.totaal_excl ELSE 0 END) AS omzet_maand
      FROM facturen f WHERE 1=1 ${eigen}`).get({ bid: b.id, vandaag: s.vandaag(), maand: maandStart });
    const verbruik = db.prepare(`SELECT bb.naam AS bedrijf, -SUM(m.aantal) AS flessen FROM mutaties m JOIN bedrijven bb ON bb.id = m.bedrijf_id
      WHERE m.type IN ('verkoop','proeverij','breuk') AND date(m.tijd) >= ? ${b.admin ? '' : 'AND m.bedrijf_id = ' + Number(b.id)}
      GROUP BY m.bedrijf_id ORDER BY flessen DESC`).all(maandStart);
    const nietGeboekt = b.admin
      ? db.prepare('SELECT id FROM bedrijven WHERE boekhouding IS NOT NULL').all().reduce((n, x) => n + boekhouding.openstaand(x.id).length, 0)
      : boekhouding.openstaand(b.id).length;
    const onderweg = b.admin ? db.prepare(`SELECT COUNT(*) AS n FROM inkooporders WHERE status IN ('besteld','deels_ontvangen')`).get().n : null;
    const recent = db.prepare(`SELECT m.tijd, m.aantal, m.type, m.referentie, m.bron, w.naam, w.sku, bb.code AS bedrijf FROM mutaties m
      JOIN wijnen w ON w.id = m.wijn_id LEFT JOIN bedrijven bb ON bb.id = m.bedrijf_id
      ${b.admin ? '' : 'WHERE m.bedrijf_id = ' + Number(b.id)} ORDER BY m.id DESC LIMIT 12`).all();
    return {
      voorraad: {
        flessen: voorraad.reduce((n, r) => n + r.fysiek, 0),
        gereserveerd: voorraad.reduce((n, r) => n + r.gereserveerd, 0),
        waarde: b.admin ? s.rond(voorraad.reduce((n, r) => n + Math.max(0, r.fysiek) * (r.kostprijs || 0), 0)) : null,
        wijnen: voorraad.length,
      },
      bijbestellen: voorraad.filter((r) => r.onder_minimum && r.beschikbaar >= 0).map(({ sku, naam, jaargang, beschikbaar, minimum_voorraad }) => ({ sku, naam, jaargang, beschikbaar, minimum_voorraad })),
      oversell: voorraad.filter((r) => r.beschikbaar < 0).map(({ sku, naam, jaargang, beschikbaar }) => ({ sku, naam, jaargang, beschikbaar })),
      facturen: { open_bedrag: s.rond(facturen.open_bedrag || 0), open_aantal: facturen.open_aantal || 0, te_laat: facturen.te_laat || 0, omzet_maand: s.rond(facturen.omzet_maand || 0) },
      verbruik_maand: verbruik,
      niet_geboekt: nietGeboekt,
      inkoop_onderweg: onderweg,
      // events die aandacht vragen: terugtellen (datum voorbij) of nog factureren
      events: db.prepare(`SELECT id, naam, datum, status FROM events WHERE ((status = 'uitgeleverd' AND (datum IS NULL OR datum < date('now','localtime')))
        OR status = 'teruggeteld') ${b.admin ? '' : 'AND bedrijf_id = ' + Number(b.id)} ORDER BY datum`).all(),
      recent,
    };
  }));

  // ---------- Wijn: alles over één wijn ----------
  api.get('/wijnen/:sku/overzicht', h((req) => {
    const w = s.wijnOpSku(req.params.sku);
    // Voorraad per locatie en per eigenaar (bedrijf); een bedrijf ziet alleen wat het mag gebruiken
    const eigenaren = req.bedrijf.admin ? null : (req.bedrijf.id === s.inkoper().id ? [req.bedrijf.id] : [req.bedrijf.id, s.inkoper().id]);
    const perLocatie = db.prepare(`SELECT l.code, l.naam AS locatie, b.code AS eigenaar, b.naam AS eigenaar_naam,
        COALESCE(SUM(CASE WHEN m.type NOT IN ('reservering','vrijgave') THEN m.aantal END),0) AS fysiek,
        COALESCE(SUM(m.aantal),0) AS beschikbaar
      FROM mutaties m JOIN locaties l ON l.id = m.locatie_id LEFT JOIN bedrijven b ON b.id = m.eigenaar_id
      WHERE m.wijn_id = ? ${eigenaren ? `AND m.eigenaar_id IN (${eigenaren.join(',')})` : ''}
      GROUP BY m.locatie_id, m.eigenaar_id HAVING fysiek <> 0 OR beschikbaar <> 0 ORDER BY l.id, b.id`).all(w.id);
    const prijzen = db.prepare(`SELECT b.code AS bedrijf, b.naam, p.verkoopprijs, p.intern_tarief FROM bedrijven b
      LEFT JOIN prijzen p ON p.bedrijf_id = b.id AND p.wijn_id = ? ORDER BY b.id`).all(w.id);
    const mutaties = db.prepare(`SELECT m.*, l.code AS locatie, b.code AS bedrijf FROM mutaties m JOIN locaties l ON l.id = m.locatie_id
      LEFT JOIN bedrijven b ON b.id = m.bedrijf_id WHERE m.wijn_id = ? ${req.bedrijf.admin ? '' : 'AND m.bedrijf_id = ' + Number(req.bedrijf.id)}
      ORDER BY m.id DESC LIMIT 50`).all(w.id);
    const inkopen = req.bedrijf.admin ? db.prepare(`SELECT io.id, io.besteldatum, io.status, lv.naam AS leverancier, ir.aantal, ir.ontvangen, ir.inkoopprijs
      FROM inkoopregels ir JOIN inkooporders io ON io.id = ir.inkooporder_id JOIN leveranciers lv ON lv.id = io.leverancier_id
      WHERE ir.wijn_id = ? ORDER BY io.id DESC LIMIT 20`).all(w.id) : [];
    return { ...s.zonderInkoop(w, req.bedrijf.admin), kostprijs: req.bedrijf.admin ? s.gemiddeldeKostprijs(w.id) : undefined, voorraad: s.voorraad({ sku: w.sku, ...(req.bedrijf.admin ? {} : { voor_bedrijf: req.bedrijf }) })[0],
      per_locatie: perLocatie, prijzen: req.bedrijf.admin ? prijzen : prijzen.filter((p) => p.bedrijf === req.bedrijf.code), mutaties, inkopen };
  }));

  // ---------- Voorraadtelling: geteld aantal invoeren, het verschil wordt als correctie geboekt ----------
  api.post('/tellingen', admin, h((req) => {
    // alle_eigenaren: het getelde aantal is alles wat er staat, van elk bedrijf samen (bv. vanuit de eventvoorraad-app).
    // Het verschil wordt dan geboekt op de voorraad van de gekozen eigenaar, standaard de inkoper.
    const { locatie, regels, opmerking, eigenaar, alle_eigenaren = false } = req.body;
    if (!locatie || !Array.isArray(regels)) throw new s.Fout(400, 'locatie en regels zijn verplicht');
    const e = s.eigenaarVan(eigenaar);
    const huidig = new Map(s.voorraad({ locatie, ...(alle_eigenaren ? {} : { eigenaar: e }) }).map((r) => [r.sku, r.fysiek]));
    const referentie = `TELLING-${locatie}-${alle_eigenaren ? 'ALLE' : e.code}-${new Date().toISOString().slice(0, 16)}`;
    return db.transaction(() => regels.filter((r) => r.geteld !== '' && r.geteld != null).map((r) => {
      const geteld = Number(r.geteld);
      if (!Number.isInteger(geteld) || geteld < 0) throw new s.Fout(400, `Ongeldige telling voor ${r.sku}`);
      const verschil = geteld - (huidig.get(r.sku) ?? 0);
      if (!verschil) return { sku: r.sku, verschil: 0 };
      s.boek({ sku: r.sku, locatie, eigenaar: e, aantal: verschil, type: 'correctie', bedrijf_id: req.bedrijf.id, referentie, bron: 'telling',
        opmerking: opmerking || 'Voorraadtelling' });
      return { sku: r.sku, verschil };
    }))();
  }));

  // ---------- Klanten (afgeleid uit eerdere facturen, voor automatisch aanvullen) ----------
  api.get('/klanten', h((req) => db.prepare(`SELECT klant_naam AS naam, klant_adres AS adres, klant_btw AS btw, klant_code AS code,
      MAX(datum) AS laatste, COUNT(*) AS facturen FROM facturen WHERE bedrijf_id = ? AND soort = 'klant'
      GROUP BY lower(klant_naam) ORDER BY laatste DESC`).all(req.bedrijf.id)));

  // ---------- Bedrijven ----------
  const bedrijf = (code) => {
    const b = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(code);
    if (!b) throw new s.Fout(404, 'Onbekend bedrijf');
    return b;
  };
  api.patch('/bedrijven/:code', admin, h((req) => {
    const b = bedrijf(req.params.code);
    const velden = ['naam', 'adres', 'kvk', 'btw_nummer', 'iban', 'factuur_prefix'].filter((v) => req.body[v] !== undefined);
    if (req.body.factuur_prefix && req.body.factuur_prefix !== b.factuur_prefix
      && db.prepare('SELECT 1 FROM facturen WHERE bedrijf_id = ?').get(b.id)) {
      throw new s.Fout(409, 'Het factuurvoorvoegsel kan niet meer wijzigen: dit bedrijf heeft al facturen');
    }
    if (velden.length) db.prepare(`UPDATE bedrijven SET ${velden.map((v) => `${v} = @${v}`).join(', ')} WHERE id = @id`)
      .run({ ...Object.fromEntries(velden.map((v) => [v, req.body[v]])), id: b.id });
    return veilig(bedrijf(req.params.code));
  }));
  api.post('/bedrijven', admin, h((req, res) => {
    const { code, naam, factuur_prefix } = req.body;
    if (!/^[A-Z0-9_-]{2,20}$/.test(code || '') || !naam || !factuur_prefix) throw new s.Fout(400, 'code (hoofdletters), naam en factuur_prefix zijn verplicht');
    db.prepare('INSERT INTO bedrijven (code, naam, factuur_prefix, api_key) VALUES (?,?,?,?)')
      .run(code, naam, factuur_prefix, 'wv_' + crypto.randomBytes(24).toString('hex'));
    res.status(201);
    return veilig(bedrijf(code));
  }));
  // Beheerlink voor de Claude-app: maken, opvragen en intrekken
  const beheerSleutel = () => db.prepare("SELECT waarde FROM instellingen WHERE sleutel = 'beheer_mcp'").get()?.waarde || null;
  api.get('/beheer-mcp', admin, h(() => ({ sleutel: beheerSleutel() })));
  api.post('/beheer-mcp', admin, h(() => {
    const sleutel = 'wvc_' + crypto.randomBytes(24).toString('hex');
    db.prepare("INSERT INTO instellingen (sleutel, waarde) VALUES ('beheer_mcp', ?) ON CONFLICT(sleutel) DO UPDATE SET waarde = excluded.waarde").run(sleutel);
    return { sleutel };
  }));
  api.delete('/beheer-mcp', admin, h(() => { db.prepare("DELETE FROM instellingen WHERE sleutel = 'beheer_mcp'").run(); return { sleutel: null }; }));

  api.get('/bedrijven/:code/sleutel', admin, h((req) => ({ api_key: bedrijf(req.params.code).api_key })));
  api.post('/bedrijven/:code/sleutel', admin, h((req) => {
    const b = bedrijf(req.params.code);
    const nieuw = 'wv_' + crypto.randomBytes(24).toString('hex');
    db.prepare('UPDATE bedrijven SET api_key = ? WHERE id = ?').run(nieuw, b.id);
    return { api_key: nieuw };
  }));

  // ---------- Locaties en leveranciers ----------
  api.post('/locaties', admin, h((req, res) => {
    const { code, naam } = req.body;
    if (!code || !naam) throw new s.Fout(400, 'code en naam zijn verplicht');
    const r = db.prepare('INSERT INTO locaties (code, naam) VALUES (?,?)').run(code.toUpperCase(), naam);
    res.status(201);
    return db.prepare('SELECT * FROM locaties WHERE id = ?').get(r.lastInsertRowid);
  }));
  api.patch('/locaties/:code', admin, h((req) => {
    if (!req.body.naam) throw new s.Fout(400, 'naam is verplicht');
    const r = db.prepare('UPDATE locaties SET naam = ? WHERE code = ?').run(req.body.naam, req.params.code);
    if (!r.changes) throw new s.Fout(404, 'Onbekende locatie');
    return db.prepare('SELECT * FROM locaties WHERE code = ?').get(req.params.code);
  }));
  api.patch('/leveranciers/:id', admin, h((req) => {
    const velden = ['naam', 'land', 'contact', 'email'].filter((v) => req.body[v] !== undefined);
    if (velden.length) db.prepare(`UPDATE leveranciers SET ${velden.map((v) => `${v} = @${v}`).join(', ')} WHERE id = @id`)
      .run({ ...Object.fromEntries(velden.map((v) => [v, req.body[v]])), id: Number(req.params.id) });
    return db.prepare('SELECT * FROM leveranciers WHERE id = ?').get(Number(req.params.id));
  }));
};
