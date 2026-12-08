// Webapp: inloggen, navigatie en routering (#pagina/parameter).
import { $, html, raw, zet, api, sessie, meld, wisCache, nieuweVersieKlaar } from './lib.js';
import dashboard from './views/dashboard.js';
import * as wijnen from './views/wijnen.js';
import * as voorraad from './views/voorraad.js';
import * as inkoop from './views/inkoop.js';
import * as facturen from './views/facturen.js';
import instellingen from './views/instellingen.js';
import prijzen from './views/prijzen.js';
import * as events from './views/events.js';

const ico = (d) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${raw(d)}</svg>`;
const ICONEN = {
  dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  wijnen: '<path d="M8 2h8l-1 7a3 3 0 0 1-6 0zM12 12v7M8 22h8"/>',
  prijzen: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  events: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M9 15l2 2 4-4"/>',
  voorraad: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
  inkoop: '<path d="M3 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.7a2 2 0 0 0 2-1.5L22 8H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
  facturen: '<path d="M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8"/>',
  instellingen: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};

// Routes: naam -> { titel, view(el, param), admin? }
const ROUTES = {
  dashboard: { titel: 'Overzicht', nav: 'dashboard', view: dashboard },
  wijnen: { titel: 'Wijnkaart', nav: 'wijnen', view: wijnen.lijst },
  wijn: { nav: 'wijnen', view: wijnen.detail },
  'wijn-nieuw': { nav: 'wijnen', view: wijnen.nieuw, admin: true },
  prijzen: { titel: 'Prijslijst', nav: 'prijzen', view: prijzen, admin: true },
  voorraad: { titel: 'Voorraad', nav: 'voorraad', view: voorraad.lijst },
  telling: { nav: 'voorraad', view: voorraad.telling, admin: true },
  events: { titel: 'Events', nav: 'events', view: events.lijst },
  'event-nieuw': { nav: 'events', view: events.nieuw },
  event: { nav: 'events', view: events.detail },
  inkoop: { titel: 'Inkoop', nav: 'inkoop', view: inkoop.lijst, admin: true },
  'inkoop-nieuw': { nav: 'inkoop', view: inkoop.nieuw, admin: true },
  inkooporder: { nav: 'inkoop', view: inkoop.detail, admin: true },
  facturen: { titel: 'Facturen', nav: 'facturen', view: facturen.lijst },
  'factuur-nieuw': { nav: 'facturen', view: facturen.nieuw },
  factuur: { nav: 'facturen', view: facturen.detail },
  instellingen: { titel: 'Instellingen', nav: 'instellingen', view: instellingen, admin: true },
};
const NAV = ['dashboard', 'wijnen', 'prijzen', 'voorraad', 'events', 'inkoop', 'facturen', 'instellingen'];

function tekenNav(actief) {
  zet($('#nav'), NAV.filter((n) => sessie.ik.admin || !ROUTES[n].admin).map((n) =>
    html`<a href="#${n}" ${actief === n ? html`aria-current="page"` : ''}>${ico(ICONEN[n])}<span class="label">${ROUTES[n].titel}</span></a>`));
}

let laatste = 0;
async function route() {
  if (nieuweVersieKlaar()) { location.reload(); return; } // nieuwe uitrol: haal de nieuwe app op
  const [naam, ...rest] = (location.hash.slice(1) || 'dashboard').split('/');
  const param = rest.length ? decodeURIComponent(rest.join('/')) : null;
  const r = ROUTES[naam] && (sessie.ik.admin || !ROUTES[naam].admin) ? ROUTES[naam] : ROUTES.dashboard;
  tekenNav(r.nav);
  const el = $('#view');
  const nr = ++laatste;
  zet(el, html`<p class="sub">Laden…</p>`);
  try {
    const houder = document.createElement('div');
    await r.view(houder, param);
    if (nr !== laatste) return;                // ondertussen naar een andere pagina gegaan
    el.replaceChildren(houder);
    el.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (e) {
    if (nr === laatste) zet(el, html`<div class="kaart leeg"><p class="fout">${e.message}</p><a class="knop" href="#dashboard">Naar overzicht</a></div>`);
  }
}
window.addEventListener('hashchange', route);
window.addEventListener('herlaad', () => { wisCache(); route(); });

async function start() {
  try { sessie.ik = await api('/ik'); } catch { return toonLogin(); }
  sessionStorage.setItem('wvkey', sessie.key);
  $('#login').hidden = true; $('#app').hidden = false;
  $('#wie').textContent = sessie.ik.naam + (sessie.ik.admin ? ' · beheer' : '');
  route();
}
function toonLogin(fout) {
  sessionStorage.removeItem('wvkey'); sessie.key = ''; sessie.ik = null;
  $('#app').hidden = true; $('#login').hidden = false;
  $('#loginFout').hidden = !fout; $('#loginFout').textContent = fout || '';
  $('#key').focus();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); sessie.key = $('#key').value.trim();
  try { sessie.ik = await api('/ik'); $('#key').value = ''; start(); } catch { toonLogin('Deze sleutel is niet geldig.'); }
});
$('#uitloggen').onclick = () => toonLogin();
window.addEventListener('uitgelogd', () => { toonLogin('Je sessie is verlopen. Log opnieuw in.'); meld('Opnieuw inloggen nodig', true); });
if (sessie.key) start(); else toonLogin();
