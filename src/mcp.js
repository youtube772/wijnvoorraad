// MCP-server (Streamable HTTP, JSON-antwoorden) zodat Claude en de Bevco-app (een Claude-artifact)
// de centrale voorraad kunnen gebruiken. Artifacts mogen geen externe API's aanroepen, maar wel
// claude.ai-connectors: voeg deze server toe als custom connector, dan kan de app hem via `mcp` gebruiken.
const s = require('./services');
const db = require('./db');
const pv = require('./productvelden');

const sku = { type: 'string', description: 'SKU van de wijn' };
const regels = { type: 'array', items: { type: 'object', properties: { sku, aantal: { type: 'integer' } }, required: ['sku', 'aantal'] } };

const tools = [
  { name: 'wijnen_zoeken', description: 'Zoek wijnen op naam, producent, druif, land of kleur, met beschikbare voorraad en prijs voor dit bedrijf.',
    inputSchema: { type: 'object', properties: { zoek: { type: 'string' }, kleur: { type: 'string' } } },
    run: (b, a) => {
      const q = `%${a.zoek || ''}%`;
      const rijen = db.prepare(`SELECT w.*, p.verkoopprijs, p.intern_tarief FROM wijnen w
        LEFT JOIN prijzen p ON p.wijn_id = w.id AND p.bedrijf_id = ?
        WHERE w.actief = 1 AND (w.naam LIKE ? OR w.producent LIKE ? OR w.druiven LIKE ? OR w.land LIKE ? OR w.regio LIKE ?)
          AND (? IS NULL OR w.kleur = ?) ORDER BY w.naam LIMIT 50`).all(b.id, q, q, q, q, q, a.kleur ?? null, a.kleur ?? null);
      return rijen.map((w) => ({ ...s.zonderInkoop(w), beschikbaar: s.voorraad({ sku: w.sku, voor_bedrijf: b })[0]?.beschikbaar ?? 0 }));
    } },
  { name: 'voorraad', description: 'Voorraad per wijn die dit bedrijf mag gebruiken (eigen voorraad plus die van Vinonair): fysiek, gereserveerd en beschikbaar, met per_eigenaar de verdeling. Zonder sku: alle wijnen.',
    inputSchema: { type: 'object', properties: { sku, locatie: { type: 'string' } } },
    run: (b, a) => s.voorraad({ sku: a.sku, locatie: a.locatie, voor_bedrijf: b }) },
  { name: 'verkoop_boeken', description: 'Boek flessen af die dit bedrijf heeft verkocht of gebruikt. type: verkoop, proeverij of breuk. Met referentie wordt dubbel boeken voorkomen.',
    inputSchema: { type: 'object', properties: { regels, referentie: { type: 'string' }, type: { type: 'string', enum: ['verkoop', 'proeverij', 'breuk'] },
      reservering_vrijgeven: { type: 'boolean' } }, required: ['regels'] },
    run: (b, a) => s.verkoop(b, { ...a, bron: 'mcp' }) },
  { name: 'reserveren', description: 'Reserveer flessen voor een order of event, zodat andere bedrijven ze niet verkopen.',
    inputSchema: { type: 'object', properties: { regels, referentie: { type: 'string' } }, required: ['regels', 'referentie'] },
    run: (b, a) => s.reserveer(b, { ...a, bron: 'mcp' }) },
  { name: 'reservering_vrijgeven', description: 'Annuleer een reservering zonder verkoop.',
    inputSchema: { type: 'object', properties: { referentie: { type: 'string' } }, required: ['referentie'] },
    run: (b, a) => s.vrijgeven(b, a) },
  { name: 'factuur_maken', description: 'Maak een factuur van dit bedrijf aan een klant. Prijzen komen uit de prijslijst van het bedrijf tenzij opgegeven.',
    inputSchema: { type: 'object', properties: { klant_naam: { type: 'string' }, klant_adres: { type: 'string' }, klant_btw: { type: 'string' },
      regels: { type: 'array', items: { type: 'object', properties: { sku, aantal: { type: 'number' }, prijs: { type: 'number' }, omschrijving: { type: 'string' } } } },
      voorraad_afboeken: { type: 'boolean' }, referentie: { type: 'string' } }, required: ['klant_naam', 'regels'] },
    run: (b, a) => s.factuurMaken(b, a) },
];

// ---------- Alleen met beheerrechten (de beheerlink voor de Claude-app): wijngegevens aanvullen ----------
const wijnRij = (code) => { const w = s.wijnOpSku(code); return w; };
const beheerTools = [
  { name: 'wijnen_onvolledig', description: 'Lijst van wijnen waarvan productgegevens ontbreken. Per wijn: sku, naam, producent, jaargang, land, regio, '
      + 'welke wettelijk verplichte gegevens voor online verkoop ontbreken (wettelijk_ontbreekt) en welke productvelden nog leeg zijn (lege_velden). '
      + 'Begin hiermee als de gebruiker vraagt ontbrekende gegevens aan te vullen.',
    inputSchema: { type: 'object', properties: {
      alleen_wettelijk: { type: 'boolean', description: 'Alleen wijnen waarvan wettelijk verplichte gegevens ontbreken' },
      zoek: { type: 'string', description: 'Optioneel filter op naam, producent of sku' },
      ook_inactief: { type: 'boolean' } } },
    run: (b, a) => {
      const q = `%${a.zoek || ''}%`;
      return db.prepare(`SELECT * FROM wijnen WHERE (? OR actief = 1) AND (naam LIKE ? OR producent LIKE ? OR sku LIKE ?) ORDER BY naam, jaargang`)
        .all(a.ook_inactief ? 1 : 0, q, q, q)
        .map((w) => ({ sku: w.sku, naam: w.naam, producent: w.producent, jaargang: w.jaargang, land: w.land, regio: w.regio,
          wettelijk_ontbreekt: pv.wettelijkOntbreekt(w), lege_velden: pv.legeVelden(w) }))
        .filter((w) => (a.alleen_wettelijk ? w.wettelijk_ontbreekt.length : w.wettelijk_ontbreekt.length || w.lege_velden.length));
    } },
  { name: 'wijn_gegevens', description: 'Alle productgegevens van één wijn, inclusief de eerder vastgelegde bronnen.',
    inputSchema: { type: 'object', properties: { sku }, required: ['sku'] },
    run: (b, a) => { const { inkoopprijs, ...w } = wijnRij(a.sku); return { ...w, wettelijk_ontbreekt: pv.wettelijkOntbreekt(w) }; } },
  { name: 'wijn_aanvullen', description: 'Vul productgegevens van een wijn in die je in betrouwbare bronnen hebt gevonden. '
      + 'Standaard worden alleen lege velden ingevuld; met overschrijven: true ook bestaande waarden (alleen als de gebruiker dat wil). '
      + 'Elke waarde wordt gecontroleerd; ongeldige waarden worden overgeslagen en teruggemeld. Geef altijd de bronnen (links) mee.\n\n'
      + 'Velden (alle waarden als tekst):\n' + pv.VELDLIJST,
    inputSchema: { type: 'object', properties: {
      sku,
      velden: { type: 'object', description: 'Veldnaam → waarde, bv. {"druiven": "Sangiovese 90%, Canaiolo 10%", "alcohol": "13.5"}',
        additionalProperties: { type: ['string', 'number'] } },
      bronnen: { type: 'array', items: { type: 'string' }, description: 'Links naar de pagina\'s waar de gegevens vandaan komen' },
      overschrijven: { type: 'boolean', description: 'Ook velden overschrijven die al een waarde hebben' } },
      required: ['sku', 'velden', 'bronnen'] },
    run: (b, a) => {
      const w = wijnRij(a.sku);
      const bijgewerkt = {}, overgeslagen = [];
      for (const [veld, waarde] of Object.entries(a.velden || {})) {
        if (!(veld in pv.VELDEN)) { overgeslagen.push({ veld, reden: 'onbekend veld' }); continue; }
        const v = pv.controleer(veld, waarde);
        if (v == null) { overgeslagen.push({ veld, reden: `ongeldige waarde: ${waarde}` }); continue; }
        const nu = w[veld];
        if (nu != null && nu !== '' && !a.overschrijven) {
          if (String(nu) !== String(v)) overgeslagen.push({ veld, reden: `heeft al een waarde (${nu}); gebruik overschrijven als de gebruiker dat wil` });
          continue;
        }
        bijgewerkt[veld] = v;
      }
      const links = (a.bronnen || []).filter((u) => /^https?:\/\/\S+$/.test(u));
      if (Object.keys(bijgewerkt).length) {
        const oud = (w.bronnen || '').split('\n').filter(Boolean);
        bijgewerkt.bronnen = [...new Set([...oud, ...links])].join('\n') || null;
        s.wijnOpslaan(bijgewerkt, w.id);
      }
      const na = s.wijnOpSku(a.sku);
      delete bijgewerkt.bronnen;
      return { sku: na.sku, naam: na.naam, bijgewerkt, overgeslagen, wettelijk_ontbreekt_nog: pv.wettelijkOntbreekt(na) };
    } },
];
const BEHEER_INSTRUCTIES = `
Met deze beheerlink kun je ook wijngegevens aanvullen (wijnen_onvolledig, wijn_gegevens, wijn_aanvullen). Werkwijze:
- Zoek elke wijn op internet op, bij voorkeur bij de producent, op technische fiches (fiche technique, scheda tecnica), het officiële e-label of bij betrouwbare wijnhandels.
- Vul alleen in wat je in een bron hebt gezien. Weet je iets niet zeker, laat het dan leeg. Gok niet en verzin geen e-label-links of controlecodes.
- Wettelijke gegevens (alcohol, ingrediënten, allergenen, voedingswaarden, restsuiker) verschillen per jaargang: neem ze alleen over als de bron over dezelfde jaargang gaat. Ei of melk alleen als allergeen als dat expliciet vermeld staat.
- Teksten (omschrijving, smaakprofiel, spijs) schrijf je zelf in helder Nederlands, op basis van de bronnen.
- Laat de gebruiker per wijn kort zien wat je gaat invullen, met de bron, tenzij die heeft gezegd dat je direct mag invullen. Overschrijf bestaande waarden alleen als de gebruiker dat vraagt.
- Meld na afloop per wijn wat is ingevuld en wat nog ontbreekt.`;

async function handle(bedrijf, msg) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return ok({ protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} },
      serverInfo: { name: 'wijnvoorraad', version: '0.1.0' },
      instructions: `Centrale wijnvoorraad. Je handelt namens ${bedrijf.naam}. Beschikbaar = fysiek minus gereserveerd. Bij uitboeken gaat eerst de eigen voorraad van ${bedrijf.naam} op, daarna die van de inkoper (Vinonair, wordt doorbelast).${bedrijf.admin ? BEHEER_INSTRUCTIES : ''}` });
  }
  if (method === 'notifications/initialized' || method?.startsWith('notifications/')) return null;
  if (method === 'ping') return ok({});
  const beschikbaar = bedrijf.admin ? [...tools, ...beheerTools] : tools;
  if (method === 'tools/list') return ok({ tools: beschikbaar.map(({ run, ...t }) => t) });
  if (method === 'tools/call') {
    const tool = beschikbaar.find((t) => t.name === params?.name);
    if (!tool) return { jsonrpc: '2.0', id, error: { code: -32602, message: `Onbekende tool: ${params?.name}` } };
    try {
      const data = tool.run(bedrijf, params.arguments || {});
      return ok({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: { resultaat: data } });
    } catch (e) {
      return ok({ content: [{ type: 'text', text: e.message }], isError: true });
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Methode niet ondersteund: ${method}` } };
}

module.exports = { handle };
