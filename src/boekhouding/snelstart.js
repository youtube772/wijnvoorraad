// SnelStart B2B API v2 (Vinonair).
// Benodigd (omgevingsvariabelen, nooit in de database):
//   SNELSTART_SUBSCRIPTION_KEY  - abonnementssleutel van het SnelStart developer portal
//   SNELSTART_CLIENT_KEY        - koppelsleutel uit SnelStart (Koppelingen > Maatwerk)
//
// LET OP: veldnamen en btw-soorten zijn opgesteld naar de API v2-documentatie, maar nog niet getest tegen
// een echte administratie. Controleer eerst met GET /api/facturen/:nummer/boekhouding (voorbeeld) en
// test met één factuur. Alle btw-soorten zijn instelbaar via de boekhoud-config van het bedrijf.
const API = process.env.SNELSTART_API_URL || 'https://b2bapi.snelstart.nl/v2';
const AUTH = process.env.SNELSTART_AUTH_URL || 'https://auth.snelstart.nl/b2b/token';

const STANDAARD_BTW = {
  regel: { 21: 'Hoog', 9: 'Laag', 0: 'Geen' },
  verkoop: { 21: 'VerkopenHoog', 9: 'VerkopenLaag' },
  inkoop: { 21: 'InkopenHoog', 9: 'InkopenLaag' },
};

let token = null;
async function haalToken() {
  if (token && token.geldigTot > Date.now() + 60_000) return token.waarde;
  const { SNELSTART_CLIENT_KEY } = process.env;
  if (!SNELSTART_CLIENT_KEY || !process.env.SNELSTART_SUBSCRIPTION_KEY) throw new Error('SnelStart-sleutels ontbreken (SNELSTART_CLIENT_KEY, SNELSTART_SUBSCRIPTION_KEY)');
  const r = await fetch(AUTH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'clientkey', clientkey: SNELSTART_CLIENT_KEY }) });
  if (!r.ok) throw new Error(`SnelStart-token geweigerd (${r.status})`);
  const j = await r.json();
  token = { waarde: j.access_token, geldigTot: Date.now() + (j.expires_in || 3600) * 1000 };
  return token.waarde;
}

async function api(pad, opties = {}) {
  const r = await fetch(API + pad, { ...opties, headers: { Authorization: `Bearer ${await haalToken()}`,
    'Ocp-Apim-Subscription-Key': process.env.SNELSTART_SUBSCRIPTION_KEY, 'Content-Type': 'application/json', ...opties.headers } });
  const tekst = await r.text();
  if (!r.ok) throw new Error(`SnelStart ${opties.method || 'GET'} ${pad}: ${r.status} ${tekst.slice(0, 500)}`);
  return tekst ? JSON.parse(tekst) : null;
}
const odata = (s) => String(s).replace(/'/g, "''");

const grootboekCache = new Map();
async function grootboekId(nummer) {
  if (grootboekCache.has(nummer)) return grootboekCache.get(nummer);
  const [gb] = await api(`/grootboeken?$filter=${encodeURIComponent(`Nummer eq ${Number(nummer)}`)}`);
  if (!gb) throw new Error(`Grootboekrekening ${nummer} bestaat niet in SnelStart`);
  grootboekCache.set(nummer, gb.id);
  return gb.id;
}

// Zoek de relatie op naam; maak hem aan als hij nog niet bestaat
async function relatieId(relatie, soort) {
  const [bestaand] = await api(`/relaties?$filter=${encodeURIComponent(`Naam eq '${odata(relatie.naam)}'`)}`);
  if (bestaand) return bestaand.id;
  const nieuw = await api('/relaties', { method: 'POST', body: JSON.stringify({ relatiesoort: [soort], naam: relatie.naam,
    ...(relatie.btw ? { btwNummer: relatie.btw } : {}) }) });
  return nieuw.id;
}

function maakVerzoek(post, cfg, ids = {}) {
  const verkoop = post.richting === 'verkoop';
  const btw = { ...STANDAARD_BTW, ...(cfg.snelstart_btw || {}) };
  const gb = verkoop ? cfg.omzet_grootboek : cfg.inkoop_grootboek;
  const body = {
    factuurnummer: post.factuurnummer,
    [verkoop ? 'klant' : 'leverancier']: { id: ids.relatie || `<relatie: ${post.relatie.naam}>` },
    factuurdatum: post.datum,
    vervalDatum: post.vervaldatum,
    factuurbedrag: post.totaal_incl,
    omschrijving: post.omschrijving,
    boekingsregels: post.regels.map((r) => {
      const nummer = gb?.[r.btw_tarief];
      if (!nummer) throw new Error(`Geen grootboekrekening ingesteld voor ${r.btw_tarief}% btw`);
      return { omschrijving: r.omschrijving, grootboek: { id: ids.grootboek?.[nummer] || `<grootboek ${nummer}>` },
        bedrag: r.netto, btwSoort: btw.regel[r.btw_tarief] };
    }),
    btw: post.regels.filter((r) => r.btw_tarief > 0).map((r) => ({ btwSoort: btw[post.richting][r.btw_tarief], btwBedrag: r.btw })),
  };
  return { methode: 'POST', url: `${API}/${verkoop ? 'verkoopboekingen' : 'inkoopboekingen'}`, body };
}

async function verstuur(post, cfg) {
  const verkoop = post.richting === 'verkoop';
  const gb = verkoop ? cfg.omzet_grootboek : cfg.inkoop_grootboek;
  const ids = { relatie: await relatieId(post.relatie, verkoop ? 'Klant' : 'Leverancier'), grootboek: {} };
  for (const r of post.regels) ids.grootboek[gb[r.btw_tarief]] = await grootboekId(gb[r.btw_tarief]);
  const v = maakVerzoek(post, cfg, ids);
  const antwoord = await api(v.url.slice(API.length), { method: 'POST', body: JSON.stringify(v.body) });
  return antwoord?.id;
}

module.exports = { maakVerzoek, verstuur };
