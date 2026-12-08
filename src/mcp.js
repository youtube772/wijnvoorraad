// MCP-server (Streamable HTTP, JSON-antwoorden) zodat Claude en de Bevco-app (een Claude-artifact)
// de centrale voorraad kunnen gebruiken. Artifacts mogen geen externe API's aanroepen, maar wel
// claude.ai-connectors: voeg deze server toe als custom connector, dan kan de app hem via `mcp` gebruiken.
const s = require('./services');
const db = require('./db');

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

async function handle(bedrijf, msg) {
  const { id, method, params } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    return ok({ protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} },
      serverInfo: { name: 'wijnvoorraad', version: '0.1.0' },
      instructions: `Centrale wijnvoorraad. Je handelt namens ${bedrijf.naam}. Beschikbaar = fysiek minus gereserveerd. Bij uitboeken gaat eerst de eigen voorraad van ${bedrijf.naam} op, daarna die van de inkoper (Vinonair, wordt doorbelast).` });
  }
  if (method === 'notifications/initialized' || method?.startsWith('notifications/')) return null;
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: tools.map(({ run, ...t }) => t) });
  if (method === 'tools/call') {
    const tool = tools.find((t) => t.name === params?.name);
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
