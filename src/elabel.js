// E-label lezen: de pagina achter de QR-code op het etiket ophalen en daar de wettelijke gegevens uit halen.
// Werkt met vaste leesregels (meertalig: NL, EN, FR, IT, ES, DE, PT), zonder AI of externe dienst.
// De gebruiker ziet altijd eerst een voorstel en kiest zelf wat wordt overgenomen.
const dns = require('dns').promises;
const net = require('net');
const { controleer } = require('./productvelden');

const MAX_BYTES = 3 * 1024 * 1024;
const fout = (tekst, status = 400) => Object.assign(new Error(tekst), { status });

// ---------- Ophalen (alleen openbare internetadressen) ----------
const INTERN = new net.BlockList();
for (const [n, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) INTERN.addSubnet(n, p, 'ipv4');
for (const [n, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) INTERN.addSubnet(n, p, 'ipv6');
function privéAdres(ip) {
  const v = String(ip).replace(/^\[|\]$/g, '');
  if (net.isIPv4(v)) return INTERN.check(v, 'ipv4');
  if (!net.isIPv6(v)) return true;
  // IPv4 verpakt in IPv6 (::ffff:7f00:1 of ::ffff:127.0.0.1)
  const m = v.toLowerCase().match(/^(?:0*:)*:?ffff:(?:(\d+\.\d+\.\d+\.\d+)|([\da-f]{1,4}):([\da-f]{1,4}))$/);
  if (m) return privéAdres(m[1] || [parseInt(m[2], 16) >> 8, parseInt(m[2], 16) & 255, parseInt(m[3], 16) >> 8, parseInt(m[3], 16) & 255].join('.'));
  return INTERN.check(v, 'ipv6');
}
async function controleerAdres(url) {
  let u;
  try { u = new URL(url); } catch { throw fout('Dit is geen geldige link.'); }
  if (!/^https?:$/.test(u.protocol)) throw fout('Alleen http- en https-links kunnen worden gelezen.');
  if (process.env.ELABEL_LOKAAL === '1') return u; // alleen voor tests
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const adressen = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!adressen.length) throw fout(`De website ${u.hostname} is niet gevonden.`);
  if (adressen.some((a) => privéAdres(a.address))) throw fout('Deze link wijst naar een intern adres en wordt niet opgehaald.');
  return u;
}
async function ophalen(url) {
  let adres = url;
  for (let stap = 0; stap < 6; stap++) {
    const u = await controleerAdres(adres);
    let res;
    try {
      res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Wijnvoorraad e-label lezer)',
        'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
        'Accept-Language': 'nl-NL,nl;q=0.9,en;q=0.7' } });
    } catch (e) {
      throw fout(e.name === 'TimeoutError' ? 'De e-labelpagina reageert niet (time-out).' : `De e-labelpagina kon niet worden opgehaald (${e.cause?.code || e.message}).`, 502);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { adres = new URL(res.headers.get('location'), u).href; continue; }
    if (!res.ok) throw fout(`De e-labelpagina gaf een foutmelding (${res.status}).`, 502);
    const delen = []; let n = 0;
    for await (const d of res.body) { n += d.length; if (n > MAX_BYTES) throw fout('De e-labelpagina is te groot om te lezen.', 502); delen.push(d); }
    const buf = Buffer.concat(delen);
    const type = res.headers.get('content-type') || '';
    const charset = (type.match(/charset=([\w-]+)/i) || buf.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
    let tekst;
    try { tekst = new TextDecoder(charset).decode(buf); } catch { tekst = buf.toString('utf8'); }
    return { url: u.href, tekst, json: /json/i.test(type) };
  }
  throw fout('Te veel doorverwijzingen.', 502);
}

// ---------- HTML of JSON omzetten naar regels tekst ----------
const ENTITEITEN = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', deg: '°', lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
  ndash: '–', mdash: '—', middot: '·', bull: '•', lt_: '<', le: '≤', ge: '≥', szlig: 'ß', ccedil: 'ç', ntilde: 'ñ', ouml: 'ö', uuml: 'ü', auml: 'ä',
  euml: 'ë', iuml: 'ï', eacute: 'é', egrave: 'è', ecirc: 'ê', aacute: 'á', agrave: 'à', acirc: 'â', iacute: 'í', oacute: 'ó', ograve: 'ò', ocirc: 'ô',
  uacute: 'ú', ugrave: 'ù', atilde: 'ã', otilde: 'õ', oelig: 'œ', Eacute: 'É', Ouml: 'Ö', Uuml: 'Ü', Auml: 'Ä' };
const ontsleutel = (t) => t.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  : ENTITEITEN[e] ?? m));

// JSON (bv. JSON-LD of de data van een Next/Nuxt-pagina) plat maken tot "sleutel: waarde"-regels
function jsonRegels(data, uit = [], diepte = 0) {
  if (diepte > 40 || uit.length > 20000) return uit;
  if (Array.isArray(data)) {
    if (data.length && data.every((x) => typeof x === 'string' && x.length < 80)) uit.push(data.join(', '));
    for (const x of data) if (x && typeof x === 'object') jsonRegels(x, uit, diepte + 1);
    return uit;
  }
  if (data && typeof data === 'object') {
    // { name/label: 'Vet', value: '0 g' } → "Vet: 0 g"
    const naam = data.name ?? data.label ?? data.title ?? data.key, waarde = data.value ?? data.amount ?? data.quantity;
    if (typeof naam === 'string' && (typeof waarde === 'string' || typeof waarde === 'number')) uit.push(`${naam}: ${waarde}${data.unit ? ' ' + data.unit : ''}`);
    for (const [k, v] of Object.entries(data)) {
      const sleutel = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
      if (typeof v === 'string' || typeof v === 'number') uit.push(`${sleutel}: ${typeof v === 'string' ? ontsleutel(v.replace(/<[^>]+>/g, ' ')) : v}`);
      else jsonRegels(v, uit, diepte + 1);
    }
  }
  return uit;
}
function naarRegels(bron, isJson = false) {
  if (isJson) { try { return schoon(jsonRegels(JSON.parse(bron))); } catch { /* dan als tekst */ } }
  const json = [];
  let t = bron.replace(/<!--[\s\S]*?-->/g, ' ');
  t = t.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, attr, inhoud) => {
    const s = inhoud.trim();
    if (/json/i.test(attr) || /^[{[]/.test(s)) { try { jsonRegels(JSON.parse(s), json); } catch { /* geen geldige JSON */ } }
    else {
      // window.__DATA__ = {...};
      const m2 = s.match(/^[\w.$[\]'"]+\s*=\s*({[\s\S]*})\s*;?\s*$/);
      if (m2) { try { jsonRegels(JSON.parse(m2[1]), json); } catch { /* geen JSON */ } }
    }
    return ' ';
  });
  t = t.replace(/<(style|svg|template|head)\b[\s\S]*?<\/\1>/gi, (m, tag) => (tag.toLowerCase() === 'head' ? (m.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '') + '\n' : ' '));
  t = t.replace(/<(td|th)\b[^>]*>/gi, ' ¦ ')
    .replace(/<\/?(p|div|tr|li|ul|ol|h[1-6]|br|table|tbody|thead|section|article|header|footer|dt|dd|dl|main|aside|nav|form|label|button|summary|details|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return schoon([...ontsleutel(t).split('\n'), ...json]);
}
const schoon = (regels) => regels.map((r) => r.replace(/[\s ​]+/g, ' ').replace(/ ([,.;:)])/g, '$1').replace(/^[\s¦|:]+|[\s¦|]+$/g, '').trim()).filter(Boolean);

// ---------- Herkennen ----------
// Woorden herkennen los van andere letters (ook ë, ß enz.)
const woord = (patroon) => `(?<![\\p{L}])(?:${patroon})(?![\\p{L}])`;
const R = (p, f = 'iu') => new RegExp(p, f);
const WAARVAN = `(?:[-–•*·]\\s*)?(?:(?:waarvan|hiervan|of which|dont|di cui|de los cuales|de las cuales|davon|das quais|dos quais)\\s*:?\\s*)?`;
const LABELS = {
  vw_verzadigd: 'verzadigde?(?: vetzuren| vetten)?|saturates|saturated(?: fat(?:ty acids)?| fats)?|acides gras saturés|saturés|acidi grassi saturi|saturi|ácidos grasos saturados|saturados|saturadas|ácidos gordos saturados|gesättigte(?: fettsäuren)?',
  vw_vet: 'vetten|vet|total fat|fats?|matières grasses|lipides|grassi|grasas|fett|lípidos|lipidos|gorduras|lípidos totales',
  vw_suikers: 'suikers|suiker|sugars?|sucres|zuccheri|azúcares|azucares|zucker|açúcares',
  vw_koolhydraten: 'koolhydraten|carbohydrates?|carbs|glucides|carboidrati|hidratos de carbono|carbohidratos|kohlenhydrate|hidratos de carbono',
  vw_eiwit: 'eiwitten|eiwit|proteins?|protéines|proteine|proteínas|eiweiß|eiweiss',
  vw_zout: 'zout|salt|sel|sale|sal|salz',
};
const ENERGIE = 'energie(?:waarde)?|energy(?: value)?|énergie|valeur énergétique|energia|energía|valore energetico|valor energético|valor energetico|brennwert|energiewert';
const INGREDIENTEN = 'ingrediënten(?:lijst)?|ingredienten(?:lijst)?|ingredients?(?: list)?|ingrédients|ingredienti|ingredientes|zutaten|zutatenverzeichnis|liste des ingrédients|lista (?:de )?ingredient[ie]s?';
const ALLERGEEN_KOP = 'allergenen|allergeneninformatie|allergens?|allergy (?:advice|information)|allergènes|allergeni|alérgenos|alergénios|alergenos|allergene|allergiehinweis|bevat|contains|contient|contiene|contém|enthält';
const VOEDINGSKOP = 'voedingswaarden?|voedingswaarde-?informatie|nutrition(?:al)?(?: information| declaration| facts| values)?|valeurs? nutritionnelles?|déclaration nutritionnelle|valori nutrizionali|dichiarazione nutrizionale|información nutricional|valores nutricionales|declaración nutricional|nährwerte|nährwertangaben|nährwertdeklaration|informação nutricional|declaração nutricional';
const ANDERE_KOP = `${ENERGIE}|${VOEDINGSKOP}|${ALLERGEEN_KOP}|${Object.values(LABELS).join('|')}|alcohol|alcool|alkohol|producer|producent|produttore|producteur|bottled|gebotteld|imbottigliato|mis en bouteille|embotellado|abgefüllt|engarrafado|recycl|disposal|afvalverwerking|responsible|verantwoord|origin|herkomst|importeur|importer|imported|operador|operatore`;
const begintMet = (labels) => R(`^${WAARVAN}${woord(labels)}`);
const GETAL = '(\\d+(?:[.,]\\d+)?)';
const num = (s) => Number(String(s).replace(',', '.'));

// Eerste getal in een stuk tekst, maar niet "100 ml" (de referentiehoeveelheid)
function eersteGetal(tekst) {
  const re = /(<|≤|&lt;|kleiner dan|less than|moins de|meno di|menos de|weniger als)?\s*(\d+(?:[.,]\d+)?)\s*(ml|g|mg|kj|kcal|%)?/giu;
  let m;
  while ((m = re.exec(tekst))) {
    if (m[3]?.toLowerCase() === 'ml' || m[3] === '%' || m[3]?.toLowerCase() === 'mg') continue;
    return { waarde: num(m[2]), kleiner: !!m[1], eenheid: (m[3] || '').toLowerCase() };
  }
  return null;
}

function lees(regels) {
  const gevonden = {}, bron = {};
  const zet = (veld, waarde, regel) => { if (gevonden[veld] === undefined && waarde != null && waarde !== '') { gevonden[veld] = waarde; bron[veld] = String(regel).replace(/\s*¦\s*/g, ' ').slice(0, 200); } };
  const volgende = (i, n = 1) => regels.slice(i + 1, i + 1 + n).join(' ');

  // Voedingswaarden: label vooraan de regel, waarde daarna of op de volgende regel
  regels.forEach((r, i) => {
    for (const [veld, labels] of Object.entries(LABELS)) {
      const m = r.match(begintMet(labels));
      if (!m) continue;
      const rest = r.slice(m[0].length);
      if (veld === 'vw_vet' && /satur|verzadigd|gesättigt/i.test(rest)) continue;
      const g = eersteGetal(rest) || (rest.replace(/[\s(gml/0-9)¦:.,]/g, '').length < 12 ? eersteGetal(volgende(i)) : null);
      if (g && g.waarde < 100 && !['kj', 'kcal'].includes(g.eenheid)) zet(veld, g.kleiner ? 0 : g.waarde, r + (eersteGetal(rest) ? '' : ' ' + volgende(i)));
      break; // één label per regel (de specifiekere staan eerst)
    }
    if (R(`^${woord(ENERGIE)}`).test(r)) {
      const venster = `${r} ${volgende(i, 2)}`;
      const kj = venster.match(R(`${GETAL}\\s*kj`)) || venster.match(R(`kj\\)?\\s*[:¦]?\\s*${GETAL}`));
      const kcal = venster.match(R(`${GETAL}\\s*kcal`)) || venster.match(R(`kcal\\)?\\s*[:¦]?\\s*${GETAL}`));
      if (kj) zet('vw_energie_kj', num(kj[1]), venster);
      if (kcal) zet('vw_energie_kcal', num(kcal[1]), venster);
    }
  });
  // Energie die ergens anders staat (bv. "293 kJ / 70 kcal" onder een kop)
  if (gevonden.vw_energie_kj == null || gevonden.vw_energie_kcal == null) {
    for (const r of regels) {
      const m = r.match(R(`${GETAL}\\s*kj\\s*[/|¦(]\\s*${GETAL}\\s*kcal`));
      if (m) { zet('vw_energie_kj', num(m[1]), r); zet('vw_energie_kcal', num(m[2]), r); break; }
    }
  }
  if (gevonden.vw_energie_kj == null && gevonden.vw_energie_kcal != null) { gevonden.vw_energie_kj = Math.round(gevonden.vw_energie_kcal * 4.184); bron.vw_energie_kj = 'berekend uit kcal'; }
  if (gevonden.vw_energie_kcal == null && gevonden.vw_energie_kj != null) { gevonden.vw_energie_kcal = Math.round(gevonden.vw_energie_kj / 4.184); bron.vw_energie_kcal = 'berekend uit kJ'; }

  // Ingrediënten: tekst na het label, of de regels eronder tot de volgende kop
  let ingredientTekst = '';
  for (let i = 0; i < regels.length && !ingredientTekst; i++) {
    const m = regels[i].match(R(`^${woord(INGREDIENTEN)}\\s*[:¦-]?\\s*`));
    if (!m) continue;
    let rest = regels[i].slice(m[0].length);
    if (rest.length < 3 || /^[\s(]*(\d|%|g\b)/.test(rest)) {
      const lijst = [];
      for (let j = i + 1; j < regels.length && lijst.length < 15; j++) {
        if (R(`^${WAARVAN}${woord(ANDERE_KOP)}`).test(regels[j]) || R(`^${woord(INGREDIENTEN)}`).test(regels[j])) break;
        lijst.push(regels[j]);
      }
      rest = lijst.join(', ');
    }
    rest = rest.replace(/\s*,\s*(,\s*)+/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '');
    if (rest.length >= 3 && rest.length < 1500 && /\p{L}{3}/u.test(rest)) ingredientTekst = rest;
  }
  if (ingredientTekst) zet('ingredienten', ingredientTekst[0].toUpperCase() + ingredientTekst.slice(1), ingredientTekst);

  // Allergenen: uit de ingrediënten en uit regels onder een allergenenkop
  const allergeenTekst = [ingredientTekst];
  regels.forEach((r, i) => { if (R(`^${woord(ALLERGEEN_KOP)}`).test(r)) allergeenTekst.push(r, volgende(i)); });
  const at = allergeenTekst.join(' \n ');
  const ontkend = (index, tekst) => /(?<![\p{L}])(geen|no|not|non|sans|senza|sin|sem|ohne|zonder|free of)\s+\S*\s*$/iu.test(tekst.slice(Math.max(0, index - 25), index));
  const heeft = (patroon) => {
    const re = R(woord(patroon), 'giu'); let m;
    while ((m = re.exec(at))) {
      const na = at.slice(m.index + m[0].length, m.index + m[0].length + 8);
      if (!ontkend(m.index, at) && !/^\s*-?\s*(free|vrij|frei)/i.test(na)) return true;
    }
    return false;
  };
  const allergenen = [];
  if (heeft('sulfie?ten|sulfiet|sulfites?|sulphites?|sulfiti|solfiti|sulfitos|sulfite|anhydride sulfureux|zwaveldioxide|sulfur dioxide|sulphur dioxide|anidride solforosa|dióxido de azufre|schwefeldioxid|enthält sulfite|e ?22[0-8]|so2')) allergenen.push('sulfieten');
  if (heeft('ei|eieren|eiproduct(?:en)?|kippenei|eialbumine|egg|eggs|egg white|œufs?|oeufs?|blanc d[\'’]œuf|uovo|uova|albume|huevos?|clara de huevo|eier|eiklar|ovo|ovos|ovoalbumin[ae]?|albumin[ae]?|albumine|lysozym|lysozyme|lisozima|lisozim')) allergenen.push('ei');
  if (heeft('melk|melkproduct(?:en)?|milk|milk products?|lait|latte|leche|milch|leite|caseïne|caseine|casein|caséine|caseina|caseína|kasein|lactose|lattosio|lactosa')) allergenen.push('melk');
  if (allergenen.length) zet('allergenen', allergenen.join(','), at.trim().slice(0, 200));

  // Alcohol, restsuiker, inhoud
  for (const r of regels) {
    const a = r.match(R(`${GETAL}\\s*%\\s*(?:vol|alc|abv|v/v)`)) || r.match(R(`^${woord('alcohol(?:gehalte)?|alcool|alkohol(?:gehalt)?|alc|abv|graduación alcohólica|titolo alcolometrico|teor alcoólico|titre alcoométrique')}[^\\d]{0,20}${GETAL}\\s*%`));
    if (a && num(a[1]) > 0 && num(a[1]) < 25) { zet('alcohol', num(a[1]), r); break; }
  }
  regels.forEach((r, i) => {
    const m = r.match(R(woord('restsuiker|residual sugars?|sucres? résiduels?|zucchero residuo|zuccheri residui|azúcar residual|azucar residual|azúcares residuales|restzucker|açúcar residual|açúcares residuais')));
    if (!m) return;
    const g = `${r.slice(m.index + m[0].length)} ${volgende(i)}`.match(R(`(<\\s*)?${GETAL}\\s*(g\\s*/\\s*l|g/l|gr/l|g per l)`));
    if (g) zet('restsuiker', g[1] ? 0 : num(g[2]), r);
  });
  for (const r of regels) {
    if (/100\s*ml/i.test(r) && !/\b(75|37[.,]5|150)\s*cl\b/i.test(r)) continue;
    const cl = r.match(R(`${woord(GETAL)}\\s*cl${'(?![\\p{L}])'}`)), ml = r.match(R(`${woord('(\\d{3,4})')}\\s*ml(?![\\p{L}])`)), l = r.match(/(?<![\d.,])(\d[.,]\d{1,3})\s*(?:l|ltr|litre|liter)(?![\p{L}])/iu);
    const c = cl ? num(cl[1]) : ml && num(ml[1]) !== 100 ? num(ml[1]) / 10 : l ? num(l[1]) * 100 : null;
    if (c && c >= 18 && c <= 600) { zet('inhoud_cl', Math.round(c * 10) / 10, r); break; }
  }

  // Bottelaar, bio-controlecode en vegan
  for (const r of regels) {
    const m = r.match(R(`${woord('gebotteld (?:door|bij|op)|bottled (?:by|at|for)|mis en bouteille (?:au château |au domaine |à la propriété |dans la région de production )?(?:par|pour)|imbottigliato (?:da|per|all\'origine da)|embotellado (?:por|en origen por)|abgefüllt (?:von|durch|für)|erzeugerabfüllung|engarrafado (?:por|na origem por)')}\\s*:?\\s*(.{4,160})`));
    if (m) { zet('bottelaar', m[1].replace(/[\s¦|]+$/, '').replace(/\s*¦\s*/g, ', '), r); break; }
  }
  const keurmerken = [];
  for (const r of regels) {
    const m = r.match(/(?<![A-Z])([A-Z]{2}-(?:BIO|ÖKO|OKO|ECO|EKO|ORG|BIOL|ÖKOL)-\d{2,3})(?!\d)/u);
    if (m) { zet('bio_controlecode', m[1], r); keurmerken.push('biologisch'); break; }
  }
  const veganRegel = regels.find((r) => R(woord('vegans?|veganistisch|végétalien|vegano')).test(r)
    && !R(`(?<![\\p{L}])(?:niet|not|non|no|nicht)[- ]?(?:vegan|veganistisch|vegano)`).test(r));
  if (veganRegel) keurmerken.push('vegan');
  if (keurmerken.length) zet('keurmerken', keurmerken.join(','), bron.bio_controlecode || veganRegel);

  return { gevonden, bron };
}

// Gevonden waarden controleren met dezelfde regels als de rest van het systeem
function lezen(bron, { isJson = false } = {}) {
  const regels = naarRegels(bron, isJson);
  const { gevonden, bron: herkomst } = lees(regels);
  const velden = {}, uitleg = {};
  for (const [veld, waarde] of Object.entries(gevonden)) {
    const w = veld === 'inhoud_cl' ? (Number.isFinite(waarde) ? waarde : null) : controleer(veld, waarde);
    if (w != null) { velden[veld] = w; uitleg[veld] = herkomst[veld]; }
  }
  return { velden, uitleg, regels: regels.length };
}

async function elabelLezen({ url, tekst }) {
  if (tekst && String(tekst).trim()) {
    if (String(tekst).length > MAX_BYTES) throw fout('De tekst is te lang.');
    return { bron: 'tekst', ...lezen(String(tekst)) };
  }
  if (!url) throw fout('Geef een link of plak de tekst van het e-label.');
  const pagina = await ophalen(String(url).trim());
  const r = lezen(pagina.tekst, { isJson: pagina.json });
  r.velden.e_label_url = String(url).trim();
  // GS1 Digital Link (…/01/<GTIN>/…): daar staat de barcode van de fles in
  const gtin = String(url).match(/\/01\/(\d{8,14})(?:[/?#]|$)/)?.[1];
  if (gtin) { r.velden.ean = gtin.length === 14 && gtin[0] === '0' ? gtin.slice(1) : gtin; r.uitleg.ean = 'uit de link van de QR-code'; }
  if (Object.keys(r.velden).filter((k) => k !== 'ean').length === 1) {
    r.melding = 'Op deze pagina zijn geen gegevens gevonden. Waarschijnlijk laadt de pagina de inhoud pas in de browser. '
      + 'Open het e-label op je telefoon, selecteer en kopieer de tekst, en plak die hier.';
  }
  return { bron: 'link', ...r };
}

module.exports = { elabelLezen, lezen, naarRegels, privéAdres };
