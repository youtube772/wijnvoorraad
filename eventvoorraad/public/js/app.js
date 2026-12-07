// Webapp: inloggen, navigatie en routering (#pagina/parameter).
import { $, html, raw, zet, api, sessie, meld, wisCache } from './lib.js';
import dashboard from './views/dashboard.js';
import * as voorraad from './views/voorraad.js';
import * as artikelen from './views/artikelen.js';
import * as events from './views/events.js';
import * as tellingen from './views/tellingen.js';
import instellingen from './views/instellingen.js';

const ico = (d) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${raw(d)}</svg>`;
const ICONEN = {
  dashboard: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  events: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  voorraad: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
  tellingen: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2 2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2zM9 14l2 2 4-4"/>',
  artikelen: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  instellingen: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};

// Routes: naam -> { titel, nav, view(el, param), beheer? }
const ROUTES = {
  dashboard: { titel: 'Overzicht', nav: 'dashboard', view: dashboard },
  events: { titel: 'Events', nav: 'events', view: events.lijst },
  event: { nav: 'events', view: events.detail },
  'event-nieuw': { nav: 'events', view: events.bewerk, beheer: true },
  'event-bewerk': { nav: 'events', view: events.bewerk, beheer: true },
  uitgifte: { nav: 'events', view: events.uitgifte },
  terugtellen: { nav: 'events', view: events.terugtellen },
  voorraad: { titel: 'Voorraad', nav: 'voorraad', view: voorraad.lijst },
  tellingen: { titel: 'Tellen', nav: 'tellingen', view: tellingen.lijst },
  telling: { nav: 'tellingen', view: tellingen.tellen },
  artikelen: { titel: 'Artikelen', nav: 'artikelen', view: artikelen.lijst },
  artikel: { nav: 'artikelen', view: artikelen.detail },
  instellingen: { titel: 'Instellingen', nav: 'instellingen', view: instellingen, beheer: true },
};
const NAV = ['dashboard', 'events', 'voorraad', 'tellingen', 'artikelen', 'instellingen'];
const mag = (r) => sessie.ik.rol === 'beheer' || !r.beheer;

function tekenNav(actief) {
  zet($('#nav'), NAV.filter((n) => mag(ROUTES[n])).map((n) =>
    html`<a href="#${n}" ${actief === n ? html`aria-current="page"` : ''}>${ico(ICONEN[n])}<span class="label">${ROUTES[n].titel}</span></a>`));
}

let laatste = 0;
async function route() {
  const [naam, ...rest] = (location.hash.slice(1) || 'dashboard').split('/');
  const param = rest.length ? decodeURIComponent(rest.join('/')) : null;
  const r = ROUTES[naam] && mag(ROUTES[naam]) ? ROUTES[naam] : ROUTES.dashboard;
  tekenNav(r.nav);
  const el = $('#view');
  const nr = ++laatste;
  zet(el, html`<p class="sub">Laden…</p>`);
  try {
    const houder = document.createElement('div');
    await r.view(houder, param, naam);
    if (nr !== laatste) return;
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
  sessionStorage.setItem('evkey', sessie.key);
  $('#login').hidden = true; $('#app').hidden = false;
  $('#wie').textContent = sessie.ik.naam;
  route();
}
function toonLogin(fout) {
  sessionStorage.removeItem('evkey'); sessie.key = ''; sessie.ik = null;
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
