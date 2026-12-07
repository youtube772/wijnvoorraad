// Shopify-koppeling voor de Vinonair-webshop.
//  1. Webhook in: orders/create en orders/cancelled  -> voorraad afboeken of terugzetten
//  2. Sync uit:   beschikbare voorraad naar Shopify zetten (inventory_levels/set)
const crypto = require('crypto');
const db = require('./db');
const s = require('./services');

function hmacGeldig(rawBody, header) {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const a = Buffer.from(digest), b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function bedrijf() {
  const b = db.prepare('SELECT * FROM bedrijven WHERE code = ?').get(process.env.SHOPIFY_BEDRIJF || 'VINONAIR');
  if (!b) throw new s.Fout(500, 'Shopify-bedrijf niet gevonden');
  return b;
}

// Zoek de wijn bij een Shopify-orderregel: eerst op variant-id, dan op SKU
function skuVoorRegel(regel) {
  const w = (regel.variant_id && db.prepare('SELECT sku FROM wijnen WHERE shopify_variant_id = ?').get(String(regel.variant_id)))
    || (regel.sku && db.prepare('SELECT sku FROM wijnen WHERE sku = ?').get(regel.sku));
  return w?.sku;
}

function verwerkOrder(topic, order) {
  const b = bedrijf();
  const regels = (order.line_items || []).map((r) => ({ sku: skuVoorRegel(r), aantal: r.quantity, titel: r.title }))
    .filter((r) => r.aantal > 0);
  const onbekend = regels.filter((r) => !r.sku).map((r) => r.titel);
  const bekend = regels.filter((r) => r.sku);
  const referentie = `shopify-${order.id}`;
  let mutaties = [];
  if (topic === 'orders/create' && bekend.length) {
    // Een betaalde order is al verkocht: altijd boeken, ook als de voorraad daardoor negatief wordt.
    // Negatieve voorraad verschijnt dan als signaal in het overzicht (oversell).
    mutaties = s.verkoop(b, { regels: bekend, referentie, bron: 'shopify', negatief_toestaan: true });
  } else if (topic === 'orders/cancelled' && bekend.length) {
    mutaties = bekend.map((r, i) => s.boek({ sku: r.sku, aantal: Math.abs(r.aantal), type: 'verkoop', bedrijf_id: b.id, // positieve verkoop = retour, telt mee in doorbelasting
      referentie, bron: 'shopify', idempotentie_sleutel: `annul:${referentie}:${r.sku}:${i}`, opmerking: 'Shopify-order geannuleerd' }));
  }
  return { referentie, geboekt: mutaties.length, onbekende_producten: onbekend };
}

// Beschikbare voorraad naar Shopify sturen. Vereist SHOPIFY_STORE, SHOPIFY_TOKEN en SHOPIFY_LOCATION_ID.
async function syncNaarShopify() {
  const { SHOPIFY_STORE, SHOPIFY_TOKEN, SHOPIFY_LOCATION_ID } = process.env;
  if (!SHOPIFY_STORE || !SHOPIFY_TOKEN || !SHOPIFY_LOCATION_ID) throw new s.Fout(400, 'Shopify-instellingen ontbreken');
  const api = `https://${SHOPIFY_STORE}/admin/api/2025-10`;
  const headers = { 'X-Shopify-Access-Token': SHOPIFY_TOKEN, 'Content-Type': 'application/json' };
  const wijnen = db.prepare('SELECT sku, shopify_variant_id FROM wijnen WHERE shopify_variant_id IS NOT NULL AND actief = 1').all();
  const resultaat = [];
  for (const w of wijnen) {
    const [v] = s.voorraad({ sku: w.sku });
    const variant = await (await fetch(`${api}/variants/${w.shopify_variant_id}.json`, { headers })).json();
    const itemId = variant?.variant?.inventory_item_id;
    if (!itemId) { resultaat.push({ sku: w.sku, fout: 'variant niet gevonden' }); continue; }
    const r = await fetch(`${api}/inventory_levels/set.json`, { method: 'POST', headers,
      body: JSON.stringify({ location_id: Number(SHOPIFY_LOCATION_ID), inventory_item_id: itemId, available: Math.max(0, v.beschikbaar) }) });
    resultaat.push({ sku: w.sku, beschikbaar: v.beschikbaar, ok: r.ok });
  }
  return resultaat;
}

module.exports = { hmacGeldig, verwerkOrder, syncNaarShopify };
