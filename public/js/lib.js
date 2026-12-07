// Gedeelde hulpmiddelen: veilige HTML-templates, API-aanroepen, meldingen, modals en opmaak.

// ---------- HTML ----------
// html`...` escapet elke ingevoegde waarde, behalve andere html`...`-resultaten en lijsten daarvan.
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const deel = (v) => (v instanceof Html ? v.s : Array.isArray(v) ? v.map(deel).join('') : v === false || v == null ? '' : esc(v));
export function html(strings, ...waarden) {
  return new Html(strings.reduce((uit, s, i) => uit + s + (i < waarden.length ? deel(waarden[i]) : ''), ''));
}
export const raw = (s) => new Html(s);
export function zet(el, inhoud) { el.innerHTML = deel(inhoud); return el; }
export const $ = (q, el = document) => el.querySelector(q);
export const $$ = (q, el = document) => [...el.querySelectorAll(q)];

// ---------- Opmaak ----------
const eurFmt = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
export const eur = (n) => (n == null || n === '' ? '—' : eurFmt.format(n));
export const getal = (n) => new Intl.NumberFormat('nl-NL').format(n ?? 0);
export const datum = (d) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d.replace(' ', 'T') + 'Z')
  .toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const tijd = (d) => (d ? new Date(d.replace(' ', 'T') + 'Z').toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export function vandaag(plusDagen = 0) {
  const d = new Date(); d.setDate(d.getDate() + plusDagen);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const rond = (n) => Math.round(n * 100) / 100;
export const wijnNaam = (w) => `${w.naam}${w.jaargang ? ' ' + w.jaargang : ''}`;

// ---------- Sessie en API ----------
export const sessie = { key: sessionStorage.getItem('wvkey') || '', ik: null };
// Nieuwe versie online gezet? Dan herlaadt de app bij de volgende paginawissel
let appVersie = null, nieuweVersie = false;
export const nieuweVersieKlaar = () => nieuweVersie;

export async function api(pad, { method = 'GET', body, bedrijf } = {}) {
  const headers = { Authorization: 'Bearer ' + sessie.key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (bedrijf) headers['X-Bedrijf'] = bedrijf;
  const r = await fetch('/api' + pad, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const versie = r.headers.get('X-App-Versie');
  if (versie && appVersie && versie !== appVersie) nieuweVersie = true; else if (versie) appVersie = versie;
  if (r.status === 401) { window.dispatchEvent(new Event('uitgelogd')); throw new Error('Sessie verlopen, log opnieuw in'); }
  const tekst = await r.text();
  const data = tekst ? JSON.parse(tekst) : null;
  if (!r.ok) throw new Error(data?.fout || `Fout ${r.status}`);
  return data;
}

// Navigeren; herlaad() tekent de huidige pagina opnieuw met verse gegevens
export const herlaad = () => window.dispatchEvent(new Event('herlaad'));
export const ga = (hash) => { if (location.hash === '#' + hash) herlaad(); else location.hash = hash; };

// ---------- Meldingen ----------
export function meld(tekst, fout = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (fout ? ' fout' : ''); t.textContent = tekst;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), fout ? 7000 : 3500);
}

// Knop tijdelijk uitschakelen tijdens een actie en fouten netjes tonen
export async function bezig(knop, fn) {
  if (knop) knop.disabled = true;
  try { return await fn(); } catch (e) { meld(e.message, true); return undefined; } finally { if (knop) knop.disabled = false; }
}

// ---------- Formulieren ----------
// Leest een formulier uit; lege velden worden weggelaten, number-velden worden getallen.
export function leesForm(form) {
  const uit = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { uit[el.name] = el.checked; continue; }
    if (el.value === '') continue;
    uit[el.name] = el.type === 'number' ? Number(el.value) : el.value;
  }
  return uit;
}

// ---------- Modal ----------
// modal({ titel, inhoud, knop, opslaan(form) }) -> resolves met resultaat van opslaan, of null bij annuleren
export function modal({ titel, inhoud, knop = 'Opslaan', opslaan, breed = false }) {
  const d = $('#modal'), f = $('#modalForm');
  d.style.width = breed ? 'min(900px,calc(100vw - 24px))' : '';
  zet(f, html`<div class="mk"><h2>${titel}</h2><button type="button" class="icoon" data-sluit aria-label="Sluiten">✕</button></div>
    <div class="mi">${inhoud}</div>
    <div class="formvoet"><button type="button" class="knop" data-sluit>Annuleren</button>${opslaan ? html`<button class="knop primair" value="ok">${knop}</button>` : ''}</div>`);
  return new Promise((klaar) => {
    let resultaat = null;
    const sluit = () => { d.close(); };
    $$('[data-sluit]', f).forEach((b) => (b.onclick = sluit));
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!opslaan) return sluit();
      const knopEl = $('button[value=ok]', f);
      const r = await bezig(knopEl, () => opslaan(f));
      if (r !== undefined && r !== false) { resultaat = r; sluit(); }
    };
    d.onclose = () => klaar(resultaat);
    d.showModal();
    $('input,select,textarea', f)?.focus();
  });
}
export const bevestig = (titel, tekst, knop = 'Doorgaan') => modal({ titel, inhoud: html`<p>${tekst}</p>`, knop, opslaan: () => true });

// ---------- Gedeelde gegevens (kort gecachet) ----------
const cache = new Map();
export async function gegevens(pad, vers = false) {
  if (!vers && cache.has(pad) && Date.now() - cache.get(pad).t < 30_000) return cache.get(pad).d;
  const d = await api(pad);
  cache.set(pad, { d, t: Date.now() });
  return d;
}
export const wisCache = () => cache.clear();

// Wijnkiezer: een invoerveld met suggesties. Geeft { lijst, sku(input) } terug.
export function wijnOpties(wijnen, id = 'wijnlijst') {
  return html`<datalist id="${id}">${wijnen.filter((w) => w.actief !== 0).map((w) => html`<option value="${wijnNaam(w)} · ${w.sku}">`)}</datalist>`;
}
export const skuUit = (tekst) => (tekst || '').split(' · ').pop().trim();

export const KLEUREN = ['rood', 'wit', 'rosé', 'mousserend', 'dessert', 'overig'];
export const TYPE_LABEL = { inkoop: 'Inkoop', verkoop: 'Verkoop', reservering: 'Reservering', vrijgave: 'Vrijgave', correctie: 'Correctie',
  breuk: 'Breuk', proeverij: 'Proeverij', overboeking: 'Overboeking' };
