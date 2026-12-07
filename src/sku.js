// Automatische SKU: LAND-PRODUCENT-WIJN-JAARGANG, bv. FR-VOOR-COTRHO-23 of ES-EJEM-CAVBRU-NV.
//   LAND       ISO-landcode (FR, IT, ES, ...)
//   PRODUCENT  4 letters, zonder woorden als Domaine/Château/Bodega
//   WIJN       eerste 3 letters van de eerste twee betekenisvolle woorden van de naam (één woord: 6 letters)
//   JAARGANG   laatste 2 cijfers, of NV zonder jaargang
// Bestaat de code al, dan komt er -2, -3, ... achter.
const LANDEN = {
  frankrijk: 'FR', france: 'FR', italie: 'IT', italy: 'IT', spanje: 'ES', spain: 'ES', espana: 'ES', portugal: 'PT',
  duitsland: 'DE', germany: 'DE', oostenrijk: 'AT', austria: 'AT', zwitserland: 'CH', griekenland: 'GR', hongarije: 'HU',
  slovenie: 'SI', kroatie: 'HR', roemenie: 'RO', bulgarije: 'BG', moldavie: 'MD', georgie: 'GE', turkije: 'TR', libanon: 'LB',
  israel: 'IL', nederland: 'NL', belgie: 'BE', engeland: 'GB', 'verenigd koninkrijk': 'GB', 'zuid-afrika': 'ZA', 'zuid afrika': 'ZA',
  chili: 'CL', argentinie: 'AR', uruguay: 'UY', brazilie: 'BR', mexico: 'MX', 'verenigde staten': 'US', vs: 'US', usa: 'US',
  canada: 'CA', australie: 'AU', 'nieuw-zeeland': 'NZ', 'nieuw zeeland': 'NZ', marokko: 'MA', luxemburg: 'LU', tsjechie: 'CZ',
};
const VULWOORDEN = new Set(['domaine', 'domaines', 'chateau', 'clos', 'bodega', 'bodegas', 'weingut', 'tenuta', 'cantina', 'cantine', 'quinta',
  'cave', 'caves', 'maison', 'estate', 'estates', 'winery', 'wines', 'wine', 'vineyards', 'vignobles', 'cellars', 'azienda', 'agricola',
  'la', 'le', 'les', 'l', 'de', 'du', 'des', 'd', 'di', 'del', 'della', 'dei', 'da', 'van', 'von', 'der', 'den', 'het', 'the', 'et', 'y', 'e', 'and', 'en', 'of']);

const schoon = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const woorden = (t) => schoon(t).split(/[^a-z0-9]+/).filter((w) => w && !VULWOORDEN.has(w));

function landCode(land) {
  const l = schoon(land).trim();
  if (!l) return 'XX';
  if (/^[a-z]{2}$/.test(l)) return l.toUpperCase();
  return LANDEN[l] || l.replace(/[^a-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
}
function producentCode(producent) {
  const w = woorden(producent);
  if (!w.length) return null;
  // één woord: eerste 4 letters; meerdere: eerste 2 letters van de eerste twee woorden
  return (w.length === 1 ? w[0].slice(0, 4) : w[0].slice(0, 2) + w[1].slice(0, 2)).toUpperCase();
}
function wijnCode(naam) {
  const w = woorden(naam).filter((x) => !/^(19|20)\d\d$/.test(x)); // jaartal in de naam overslaan
  if (!w.length) return 'WIJN';
  return (w.length === 1 ? w[0].slice(0, 6) : w.slice(0, 2).map((x) => x.slice(0, 3)).join('')).toUpperCase();
}
function jaarCode(jaargang) {
  const j = Number(jaargang);
  return j >= 1900 && j <= 2100 ? String(j).slice(-2) : 'NV';
}

// bestaat(sku) -> boolean; uitzondering: een SKU die deze wijn zelf al heeft
function maakSku({ land, producent, naam, jaargang }, bestaat = () => false) {
  const delen = [landCode(land), producentCode(producent), wijnCode(naam), jaarCode(jaargang)].filter(Boolean);
  const basis = delen.join('-');
  if (!bestaat(basis)) return basis;
  for (let i = 2; i < 1000; i++) if (!bestaat(`${basis}-${i}`)) return `${basis}-${i}`;
  throw new Error('Geen vrije SKU gevonden');
}

module.exports = { maakSku };
