// Voorraad: per artikel de stand op elke locatie, wat er op events is en wat gereserveerd staat. Plus ontvangst, overboeken en correcties.
import { html, zet, $, $$, api, gegevens, sessie, eur, getal, leesForm, meld, herlaad, modal, download, bezig, inVerpakking } from '../lib.js';

export async function lijst(el) {
  const beheer = sessie.ik.rol === 'beheer';
  const { locaties, artikelen } = await api('/voorraad');
  const cats = [...new Set(artikelen.map((a) => a.categorie).filter(Boolean))];
  const cat = sessionStorage.getItem('evcat') || '';
  zet(el, html`
    <div class="kop"><div><h1>Voorraad</h1><p class="sub">Per locatie. <b>Op event</b> is meegegeven en nog niet teruggeteld. <b>Vrij</b> is wat er staat min wat gereserveerd is voor geplande events.</p></div>
      <div class="acties">
        ${beheer ? html`<button class="knop" data-actie="ontvangst">+ Ontvangst</button>` : ''}
        <button class="knop" data-actie="overboeken">Overboeken</button>
        <button class="knop" data-actie="correctie">${beheer ? 'Correctie / breuk' : 'Breuk melden'}</button>
        <button class="knop" data-actie="export">Exporteren</button>
        <a class="knop primair" href="#tellingen">Tellen</a></div></div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek artikel…" aria-label="Zoek artikel">
      <select id="cat" aria-label="Categorie"><option value="">Alle categorieën</option>${cats.map((c) => html`<option ${c === cat ? 'selected' : ''}>${c}</option>`)}</select>
      <select id="filter" aria-label="Filter"><option value="">Alles</option><option value="laag">Onder minimum of tekort</option><option value="event">Nu op een event</option><option value="res">Gereserveerd</option></select>
    </div>
    <section class="kaart tabel"><table><thead><tr><th>Artikel</th>${locaties.map((l) => html`<th class="r">${l.naam}</th>`)}
      <th class="r">Op event</th><th class="r">Totaal</th><th class="r">Gereserveerd</th><th class="r">Vrij</th>${beheer ? html`<th class="r verberg-mobiel">Waarde</th>` : ''}</tr></thead>
      <tbody id="rijen"></tbody><tfoot id="voet"></tfoot></table></section>`);

  const teken = () => {
    const q = $('#zoek', el).value.toLowerCase(), c = $('#cat', el).value, f = $('#filter', el).value;
    const zicht = artikelen.filter((a) => (a.naam + ' ' + a.code).toLowerCase().includes(q) && (!c || a.categorie === c)
      && (!f || (f === 'laag' && (a.onder_minimum || a.tekort)) || (f === 'event' && a.op_event) || (f === 'res' && a.gereserveerd)));
    let vorige = null;
    const rijen = [];
    for (const a of zicht) {
      if (a.categorie !== vorige) { vorige = a.categorie; rijen.push(html`<tr class="groepkop"><td colspan="${locaties.length + 6}">${a.categorie || 'Zonder categorie'}</td></tr>`); }
      rijen.push(html`<tr class="klik" data-href="#artikel/${a.id}"><td>${a.naam} ${a.soort === 'retour' ? html`<span class="tag" title="Moet terugkomen na een event">retour</span>` : ''}
          <div class="klein-tekst">${a.code} · ${a.eenheid}${a.per_verpakking > 1 ? ` · ${a.per_verpakking} per ${a.verpakking || 'verpakking'}` : ''}</div></td>
        ${locaties.map((l) => { const n = a.per_locatie[l.code] || 0; return html`<td class="r ${n < 0 ? 'neg' : ''}">${n ? getal(n) : '—'}</td>`; })}
        <td class="r">${a.op_event ? getal(a.op_event) : '—'}</td><td class="r"><b title="${inVerpakking(a, a.totaal)}">${getal(a.totaal)}</b></td>
        <td class="r">${a.gereserveerd ? getal(a.gereserveerd) : '—'}</td>
        <td class="r">${getal(a.vrij)} ${a.tekort ? html`<span class="tag slecht">tekort</span>` : a.onder_minimum ? html`<span class="tag let">bijbestellen</span>` : ''}</td>
        ${beheer ? html`<td class="r verberg-mobiel">${eur(a.waarde)}</td>` : ''}</tr>`);
    }
    zet($('#rijen', el), rijen.length ? rijen : html`<tr><td colspan="${locaties.length + 6}" class="leeg">Niets gevonden. ${beheer ? html`<a href="#artikelen">Artikelen toevoegen</a>` : ''}</td></tr>`);
    zet($('#voet', el), beheer ? html`<tr><td colspan="${locaties.length + 5}">Totaal (${zicht.length} artikelen)</td><td class="r">${eur(zicht.reduce((n, a) => n + (a.waarde || 0), 0))}</td></tr>` : '');
  };
  $('#zoek', el).addEventListener('input', teken);
  $('#filter', el).addEventListener('input', teken);
  $('#cat', el).addEventListener('input', (e) => { sessionStorage.setItem('evcat', e.target.value); teken(); });
  el.addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-href]'); if (tr) return (location.hash = tr.dataset.href);
    const a = e.target.dataset.actie; if (!a) return;
    if (a === 'export') return bezig(e.target, () => download('/export/voorraad.csv'));
    if (await ACTIES[a]()) herlaad();
  });
  teken();
}

// ---------- Regels met meerdere artikelen in een modal ----------
const label = (a) => `${a.naam} · ${a.code}`;
function regelTabel(artikelen) {
  return html`<datalist id="m-art">${artikelen.filter((a) => a.actief).map((a) => html`<option value="${label(a)}">`)}</datalist>
    <table class="regels"><thead><tr><th>Artikel</th><th class="r" style="width:120px">Aantal</th><th style="width:40px"></th></tr></thead>
    <tbody id="m-regels">${regelRij()}</tbody></table>
    <button type="button" class="knop klein" id="m-plus" style="margin-top:8px">+ Regel</button>`;
}
const regelRij = () => html`<tr><td><input name="art" list="m-art" placeholder="Typ om te zoeken…" required></td>
  <td><input name="aantal" type="number" step="1" required></td><td><button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button></td></tr>`;
function koppelRegels(form) {
  $('#m-plus', form).onclick = () => { $('#m-regels', form).insertAdjacentHTML('beforeend', String(regelRij())); $$('input[name=art]', form).pop().focus(); };
  $('#m-regels', form).onclick = (e) => { if (e.target.dataset.weg !== undefined && $$('#m-regels tr', form).length > 1) e.target.closest('tr').remove(); };
}
function leesRegels(form, artikelen) {
  return $$('#m-regels tr', form).map((tr) => {
    const t = $('[name=art]', tr).value.trim();
    const a = artikelen.find((x) => label(x) === t) || artikelen.find((x) => x.code === t.toUpperCase() || x.naam.toLowerCase() === t.toLowerCase());
    if (!a) throw new Error(`Onbekend artikel: ${t}`);
    return { artikel_id: a.id, aantal: Number($('[name=aantal]', tr).value) };
  });
}
const locOpties = (locaties, sel) => locaties.filter((l) => l.actief).map((l) => html`<option value="${l.code}" ${l.code === sel ? 'selected' : ''}>${l.naam}</option>`);

const ACTIES = {
  async ontvangst() {
    const [artikelen, locaties] = await Promise.all([gegevens('/artikelen'), gegevens('/locaties')]);
    const p = modal({ titel: 'Ontvangst boeken', knop: 'Op voorraad zetten', breed: true,
      inhoud: html`<p class="sub" style="margin:0 0 14px">Een levering van de groothandel of brouwerij, of je beginvoorraad.</p>
        <div class="velden"><label>Locatie<select name="locatie">${locOpties(locaties)}</select></label>
          <label>Referentie <small>(bv. pakbon)</small><input name="referentie"></label></div>
        <div style="margin-top:14px">${regelTabel(artikelen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        await api('/boekingen', { method: 'POST', body: { type: 'ontvangst', locatie: d.locatie, referentie: d.referentie, regels: leesRegels(f, artikelen) } });
        meld('Ontvangst geboekt'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
  async overboeken() {
    const [artikelen, locaties] = await Promise.all([gegevens('/artikelen'), gegevens('/locaties')]);
    const actief = locaties.filter((l) => l.actief);
    if (actief.length < 2) { meld('Voeg eerst een tweede locatie toe bij Instellingen', true); return false; }
    const p = modal({ titel: 'Overboeken tussen locaties', knop: 'Overboeken', breed: true,
      inhoud: html`<div class="velden"><label>Van<select name="van">${locOpties(actief, actief[0].code)}</select></label>
        <label>Naar<select name="naar">${locOpties(actief, actief[1].code)}</select></label></div>
        <div style="margin-top:14px">${regelTabel(artikelen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        if (d.van === d.naar) throw new Error('Kies twee verschillende locaties');
        await api('/overboekingen', { method: 'POST', body: { van: d.van, naar: d.naar, regels: leesRegels(f, artikelen) } });
        meld('Overgeboekt'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
  async correctie() {
    const beheer = sessie.ik.rol === 'beheer';
    const [artikelen, locaties] = await Promise.all([gegevens('/artikelen'), gegevens('/locaties')]);
    const p = modal({ titel: beheer ? 'Correctie of breuk' : 'Breuk melden', knop: 'Boeken', breed: true,
      inhoud: html`<div class="velden"><label>Locatie<select name="locatie">${locOpties(locaties)}</select></label>
        ${beheer ? html`<label>Soort<select name="type"><option value="breuk">Breuk / kwijt (eraf)</option><option value="correctie">Correctie (+ erbij, − eraf)</option></select></label>` : ''}
        <label class="vol">Reden<input name="opmerking" placeholder="bv. krat gevallen, gevonden bij opruimen"></label></div>
        <div style="margin-top:14px">${regelTabel(artikelen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        await api('/boekingen', { method: 'POST', body: { type: d.type || 'breuk', locatie: d.locatie, opmerking: d.opmerking, regels: leesRegels(f, artikelen) } });
        meld('Geboekt'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
};
