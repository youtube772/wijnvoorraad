// Gedeelde hulpmiddelen: veilige HTML-templates, API-aanroepen, meldingen, modals, opmaak, aantallen en downloads.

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
export const sessie = { key: sessionStorage.getItem('evkey') || '', ik: null };
export async function api(pad, { method = 'GET', body } = {}) {
  const headers = { Authorization: 'Bearer ' + sessie.key };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch('/api' + pad, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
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


// ---------- Downloads (CSV, back-up) ----------
// De sleutel gaat mee in de header, dus geen gewone link: ophalen en als bestand aanbieden.
export async function download(pad) {
  const r = await fetch('/api' + pad, { headers: { Authorization: 'Bearer ' + sessie.key } });
  if (!r.ok) { let t = ''; try { t = (await r.json()).fout; } catch { /* */ } throw new Error(t || `Download mislukt (${r.status})`); }
  const naam = /filename="?([^";]+)"?/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'export.csv';
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: naam });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------- Aantallen in verpakkingen ----------
// Een artikel met bv. 24 per krat krijgt twee velden: kratten en losse stuks. Totaal = kratten × 24 + los.
// Leeg laten betekent "niet ingevuld" (null), 0 invullen betekent echt 0.
export function aantalInvoer(sleutel, a, waarde, { label = '', blind = false } = {}) {
  const per = Number(a.per_verpakking) || 1;
  const leegW = waarde === null || waarde === undefined || waarde === '';
  if (per <= 1) {
    return html`<span class="aantal" data-sleutel="${sleutel}" data-per="1"><input type="number" class="los" min="0" step="1" inputmode="numeric"
      value="${leegW ? '' : waarde}" aria-label="${label} ${a.naam || ''}"></span>`;
  }
  const vp = leegW ? '' : Math.floor(waarde / per), los = leegW ? '' : waarde % per;
  return html`<span class="aantal" data-sleutel="${sleutel}" data-per="${per}">
    <input type="number" class="vp" min="0" step="1" inputmode="numeric" value="${vp}" aria-label="${label} ${a.naam || ''}: aantal ${a.verpakking || 'verpakkingen'}" placeholder="${a.verpakking || 'vp'}">
    <small>× ${per} +</small>
    <input type="number" class="los" min="0" step="1" inputmode="numeric" value="${los}" aria-label="${label} ${a.naam || ''}: losse ${a.eenheid || 'stuks'}" placeholder="los">
    <span class="som" ${blind ? 'hidden' : ''}>${leegW ? '' : '= ' + waarde}</span></span>`;
}
export function leesAantal(span) {
  if (!span) return null;
  const per = Number(span.dataset.per) || 1;
  const vp = span.querySelector('.vp')?.value ?? '', los = span.querySelector('.los').value;
  if (vp === '' && los === '') return null;
  return (Number(vp) || 0) * per + (Number(los) || 0);
}
// Toont bij verpakkingsvelden het totaal (= 77) zodra je typt
export function koppelAantallen(el, opWijziging) {
  el.addEventListener('input', (e) => {
    const span = e.target.closest('.aantal'); if (!span) return;
    const n = leesAantal(span);
    const som = span.querySelector('.som'); if (som) som.textContent = n == null ? '' : '= ' + n;
    opWijziging?.(span, n);
  });
  // Enter springt naar het volgende veld in plaats van het formulier te versturen
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.type !== 'number') return;
    e.preventDefault();
    const alle = $$('input[type=number]:not([disabled])', el).filter((i) => i.offsetParent !== null);
    alle[alle.indexOf(e.target) + 1]?.focus();
  });
}
export function zetAantal(span, n) {
  const per = Number(span.dataset.per) || 1;
  if (per > 1) { span.querySelector('.vp').value = n == null ? '' : Math.floor(n / per); span.querySelector('.los').value = n == null ? '' : n % per; }
  else span.querySelector('.los').value = n == null ? '' : n;
  const som = span.querySelector('.som'); if (som) som.textContent = n == null ? '' : '= ' + n;
}
// "3 krat + 5" voor weergave
export function inVerpakking(a, n) {
  const per = Number(a.per_verpakking) || 1;
  if (n == null) return '—';
  if (per <= 1 || Math.abs(n) < per) return getal(n);
  const vp = Math.trunc(n / per), los = n % per;
  return `${getal(n)} (${vp} ${a.verpakking || 'vp'}${los ? ' + ' + los : ''})`;
}

export const STATUS = { gepland: 'Gepland', uitgegeven: 'Op locatie', afgesloten: 'Afgesloten', geannuleerd: 'Geannuleerd' };
export const statusTag = (s) => html`<span class="tag ${s === 'uitgegeven' ? 'let' : s === 'afgesloten' ? 'ok' : s === 'geannuleerd' ? '' : ''}">${STATUS[s] || s}</span>`;
export const TYPE_LABEL = { ontvangst: 'Ontvangst', telling: 'Telling', correctie: 'Correctie', breuk: 'Breuk', overboeking: 'Overboeking',
  event_uit: 'Naar event', event_retour: 'Terug van event' };
export const periode = (e) => (e.datum_van === e.datum_tot ? datum(e.datum_van) : `${datum(e.datum_van)} – ${datum(e.datum_tot)}`);
