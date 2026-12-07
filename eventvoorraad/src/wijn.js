// Koppeling met de wijnvoorraad-app (REST-API). Wijnen op een event worden daar gereserveerd en na het
// terugtellen afgeboekt; wijnen in een locatietelling worden daar als telling verwerkt.
//   WIJN_API_URL  adres van de wijnvoorraad, bv. https://wijnvoorraad-production.up.railway.app
//   WIJN_API_KEY  sleutel: de beheersleutel (dan kies je per event het bedrijf) of de sleutel van één bedrijf
const basis = () => (process.env.WIJN_API_URL || '').replace(/\/+$/, '');
const actief = () => !!(basis() && process.env.WIJN_API_KEY);

class WijnFout extends Error {
  constructor(bericht, status) { super(bericht); this.status = status; }
}

async function vraag(pad, { method = 'GET', body, bedrijf } = {}) {
  if (!actief()) throw new WijnFout('De koppeling met de wijnvoorraad is niet ingesteld (WIJN_API_URL en WIJN_API_KEY).', 503);
  const headers = { Authorization: 'Bearer ' + process.env.WIJN_API_KEY };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (bedrijf) headers['X-Bedrijf'] = bedrijf;
  let r;
  try {
    r = await fetch(basis() + '/api' + pad, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(Number(process.env.WIJN_TIMEOUT_MS) || 15000) });
  } catch (e) {
    throw new WijnFout(`Wijnvoorraad niet bereikbaar (${e.name === 'TimeoutError' ? 'time-out' : e.message})`, 502);
  }
  const tekst = await r.text();
  let data = null;
  try { data = tekst ? JSON.parse(tekst) : null; } catch { /* geen JSON */ }
  if (!r.ok) throw new WijnFout(`Wijnvoorraad: ${data?.fout || `fout ${r.status}`}`, r.status === 409 ? 409 : 502);
  return data;
}

// Wie zijn we in de wijnvoorraad? Kort gecachet, zodat niet elk scherm een extra verzoek doet.
let ikCache = null;
async function ik() {
  if (ikCache && Date.now() - ikCache.t < 60_000) return ikCache.d;
  const d = await vraag('/ik');
  ikCache = { d, t: Date.now() };
  return d;
}
async function status() {
  if (!actief()) return { actief: false };
  try {
    const i = await ik();
    return { actief: true, verbonden: true, bedrijf: i.code, naam: i.naam, beheer: !!i.admin, url: basis() };
  } catch (e) {
    return { actief: true, verbonden: false, fout: e.message, url: basis() };
  }
}
// Alleen met een beheersleutel mag je namens een ander bedrijf werken
const alsBedrijf = async (code) => (code && (await ik()).admin ? code : undefined);

module.exports = {
  WijnFout, actief, status,
  wijnen: async (bedrijf) => vraag('/wijnen', { bedrijf: await alsBedrijf(bedrijf) }),
  locaties: () => vraag('/locaties'),
  bedrijven: () => vraag('/bedrijven'),
  // Voorraad die het bedrijf mag gebruiken (met bedrijf), of alles op een locatie (beheer zonder bedrijf)
  voorraad: async ({ locatie, bedrijf } = {}) => vraag('/voorraad' + (locatie ? '?locatie=' + encodeURIComponent(locatie) : ''),
    { bedrijf: await alsBedrijf(bedrijf) }),
  reserveringZetten: async (bedrijf, referentie, regels, locatie) => vraag('/reserveringen/' + encodeURIComponent(referentie),
    { method: 'PUT', body: { regels, locatie: locatie || undefined }, bedrijf: await alsBedrijf(bedrijf) }),
  reserveringVrijgeven: async (bedrijf, referentie) => vraag('/reserveringen/' + encodeURIComponent(referentie),
    { method: 'DELETE', bedrijf: await alsBedrijf(bedrijf) }),
  verkoop: async (bedrijf, body) => vraag('/verkoop', { method: 'POST', body, bedrijf: await alsBedrijf(bedrijf) }),
  telling: async (body) => {
    if (!(await ik()).admin) throw new WijnFout('Wijnen tellen vanuit deze app kan alleen met de beheersleutel van de wijnvoorraad.', 403);
    return vraag('/tellingen', { method: 'POST', body: { ...body, alle_eigenaren: true } });
  },
};
