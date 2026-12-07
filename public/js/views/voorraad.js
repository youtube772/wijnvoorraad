// Voorraad: overzicht per locatie, uitboeken (verkoop/proeverij/breuk), overboeken, correctie en voorraadtelling.
import { html, zet, $, $$, api, gegevens, sessie, eur, getal, wijnNaam, leesForm, bezig, meld, herlaad, ga, modal, wijnOpties, skuUit } from '../lib.js';

export async function lijst(el) {
  const admin = sessie.ik.admin;
  const [locaties, bedrijven] = await Promise.all([gegevens('/locaties'), gegevens('/bedrijven')]);
  const loc = sessionStorage.getItem('wvloc') || '';
  const eig = admin ? sessionStorage.getItem('wveig') || '' : '';
  const q = new URLSearchParams({ ...(loc ? { locatie: loc } : {}), ...(eig ? { eigenaar: eig } : {}) });
  const v = await api('/voorraad?' + q);
  const naamVan = Object.fromEntries(bedrijven.map((b) => [b.code, b.naam]));
  const verdeling = (r) => Object.entries(r.per_eigenaar || {}).map(([c, x]) => html`<span class="tag" title="${naamVan[c] || c}">${naamVan[c] || c} ${getal(x.fysiek)}</span> `);
  zet(el, html`
    <div class="kop"><div><h1>Voorraad</h1><p class="sub">${admin ? 'Per locatie en per bedrijf. Beschikbaar = fysiek min gereserveerd.'
        : `Wat ${sessie.ik.naam} mag gebruiken: de eigen voorraad plus die van Vinonair.`}</p></div>
      <div class="acties">
        ${admin ? html`<button class="knop" data-actie="locatie">+ Locatie</button><button class="knop" data-actie="overboeken">Overboeken</button>
          <button class="knop" data-actie="overdragen">Overdragen</button><button class="knop" data-actie="correctie">Correctie / breuk</button>
          <a class="knop" href="#telling">Voorraad tellen</a>` : ''}
        <button class="knop primair" data-actie="uitboeken">Uitboeken</button></div></div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek wijn…" aria-label="Zoek wijn">
      <select id="loc" aria-label="Locatie"><option value="">Alle locaties</option>${locaties.map((l) => html`<option value="${l.code}" ${l.code === loc ? 'selected' : ''}>${l.naam}</option>`)}</select>
      ${admin ? html`<select id="eig" aria-label="Eigenaar"><option value="">Alle bedrijven</option>${bedrijven.map((b) => html`<option value="${b.code}" ${b.code === eig ? 'selected' : ''}>Van ${b.naam}</option>`)}</select>` : ''}
      <select id="filter" aria-label="Filter"><option value="">Alle wijnen</option><option value="laag">Onder minimum</option><option value="neg">Tekort (negatief)</option><option value="geen">Geen voorraad</option></select>
    </div>
    <section class="kaart tabel"><table><thead><tr><th>Wijn</th><th>SKU</th><th class="r">Fysiek</th><th class="r">Gereserveerd</th><th class="r">Beschikbaar</th><th>Van wie</th><th class="r">Minimum</th>
      ${admin ? html`<th class="r">Kostprijs</th><th class="r">Waarde</th>` : ''}</tr></thead><tbody id="rijen"></tbody><tfoot id="voet"></tfoot></table></section>`);

  const teken = () => {
    const q = $('#zoek', el).value.toLowerCase(), f = $('#filter', el).value;
    const zicht = v.filter((r) => (r.naam + ' ' + r.sku).toLowerCase().includes(q)
      && (!f || (f === 'laag' && r.onder_minimum) || (f === 'neg' && r.beschikbaar < 0) || (f === 'geen' && r.fysiek <= 0)));
    zet($('#rijen', el), zicht.length ? zicht.map((r) => html`<tr class="klik" data-href="#wijn/${encodeURIComponent(r.sku)}">
      <td><span class="kleur k-${r.kleur || 'overig'}"></span>${wijnNaam(r)}</td><td class="klein-tekst">${r.sku}</td>
      <td class="r">${getal(r.fysiek)}</td><td class="r">${r.gereserveerd ? getal(r.gereserveerd) : '—'}</td>
      <td class="r"><b>${getal(r.beschikbaar)}</b> ${r.beschikbaar < 0 ? html`<span class="tag slecht">tekort</span>` : r.onder_minimum ? html`<span class="tag let">bijbestellen</span>` : ''}</td>
      <td>${verdeling(r)}</td><td class="r klein-tekst">${r.minimum_voorraad || '—'}</td>
      ${admin ? html`<td class="r">${eur(r.kostprijs)}</td><td class="r">${eur(Math.max(0, r.fysiek) * (r.kostprijs || 0))}</td>` : ''}</tr>`)
      : html`<tr><td colspan="9" class="leeg">Niets gevonden.</td></tr>`);
    zet($('#voet', el), html`<tr><td colspan="2">Totaal (${zicht.length} wijnen)</td><td class="r">${getal(zicht.reduce((n, r) => n + r.fysiek, 0))}</td>
      <td class="r">${getal(zicht.reduce((n, r) => n + r.gereserveerd, 0))}</td><td class="r">${getal(zicht.reduce((n, r) => n + r.beschikbaar, 0))}</td><td></td><td></td>
      ${admin ? html`<td></td><td class="r">${eur(zicht.reduce((n, r) => n + Math.max(0, r.fysiek) * (r.kostprijs || 0), 0))}</td>` : ''}</tr>`);
  };
  $('#zoek', el).addEventListener('input', teken);
  $('#filter', el).addEventListener('input', teken);
  $('#loc', el).addEventListener('change', (e) => { sessionStorage.setItem('wvloc', e.target.value); herlaad(); });
  $('#eig', el)?.addEventListener('change', (e) => { sessionStorage.setItem('wveig', e.target.value); herlaad(); });
  el.addEventListener('click', async (e) => {
    const tr = e.target.closest('tr[data-href]'); if (tr) return (location.hash = tr.dataset.href);
    const a = e.target.dataset.actie; if (!a) return;
    const ok = await ACTIES[a]();
    if (ok) herlaad();
  });
  teken();
}

// Herbruikbare regeltabel voor meerdere wijnen in een modal
function regelTabel(wijnen) {
  return html`${wijnOpties(wijnen, 'm-wijnen')}
    <table class="regels"><thead><tr><th>Wijn</th><th class="r" style="width:110px">Flessen</th><th style="width:40px"></th></tr></thead>
    <tbody id="m-regels">${regelRij()}</tbody></table>
    <button type="button" class="knop klein" id="m-plus" style="margin-top:8px">+ Regel</button>`;
}
const regelRij = () => html`<tr><td><input name="wijn" list="m-wijnen" placeholder="Typ om te zoeken…" required></td>
  <td><input name="aantal" type="number" min="1" step="1" required></td><td><button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button></td></tr>`;
function koppelRegels(form) {
  $('#m-plus', form).onclick = () => { $('#m-regels', form).insertAdjacentHTML('beforeend', String(regelRij())); $$('input[name=wijn]', form).pop().focus(); };
  $('#m-regels', form).onclick = (e) => { if (e.target.dataset.weg !== undefined && $$('#m-regels tr', form).length > 1) e.target.closest('tr').remove(); };
}
const leesRegels = (form) => $$('#m-regels tr', form).map((tr) => ({ sku: skuUit($('[name=wijn]', tr).value), aantal: Number($('[name=aantal]', tr).value) }));

// Keuzelijst "Van welk bedrijf" (standaard de inkoper)
async function eigenaarVeld(label = 'Van bedrijf') {
  const bedrijven = await gegevens('/bedrijven');
  const ink = bedrijven.find((b) => b.is_inkoopentiteit);
  return html`<label>${label}<select name="eigenaar">${bedrijven.map((b) => html`<option value="${b.code}" ${b.id === ink?.id ? 'selected' : ''}>${b.naam}</option>`)}</select></label>`;
}

const ACTIES = {
  async locatie() {
    const r = await modal({ titel: 'Nieuwe locatie', inhoud: html`<p class="sub" style="margin:0 0 14px">Bijvoorbeeld een kelder, de bar van Bevco of een externe opslag.</p>
      <div class="velden"><label>Naam<input name="naam" required placeholder="bv. Kelder Bevco"></label>
      <label>Korte code<input name="code" required placeholder="bv. BEVCO-KELDER"></label></div>`,
      opslaan: (f) => api('/locaties', { method: 'POST', body: leesForm(f) }) });
    if (r) meld(`Locatie ${r.naam} toegevoegd`);
    return r;
  },
  async overdragen() {
    const [wijnen, bedrijven, locaties] = await Promise.all([gegevens('/wijnen'), gegevens('/bedrijven'), gegevens('/locaties')]);
    const opties = (sel) => bedrijven.map((b) => html`<option value="${b.code}" ${sel(b) ? 'selected' : ''}>${b.naam}</option>`);
    const p = modal({ titel: 'Eigendom overdragen', knop: 'Overdragen', breed: true,
      inhoud: html`<p class="sub" style="margin:0 0 14px">De flessen blijven op hun plek, maar worden van een ander bedrijf. Overdracht van Vinonair naar een ander bedrijf komt in de eerstvolgende doorbelasting.</p>
        <div class="velden"><label>Van<select name="van">${opties((b) => b.is_inkoopentiteit)}</select></label>
          <label>Naar<select name="naar">${opties((b) => !b.is_inkoopentiteit)}</select></label>
          <label>Locatie<select name="locatie">${locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
          <label>Reden<input name="opmerking" placeholder="bv. voorraad voor event"></label></div>
        <div style="margin-top:14px">${regelTabel(wijnen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        if (d.van === d.naar) throw new Error('Kies twee verschillende bedrijven');
        for (const r of leesRegels(f)) await api('/overdrachten', { method: 'POST', body: { ...d, sku: r.sku, aantal: r.aantal } });
        meld('Overgedragen'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
  async uitboeken() {
    const [wijnen, bedrijven, locaties] = await Promise.all([gegevens('/wijnen'), gegevens('/bedrijven'), gegevens('/locaties')]);
    const admin = sessie.ik.admin;
    const p = modal({ titel: 'Flessen uitboeken', knop: 'Uitboeken', breed: true,
      inhoud: html`<p class="sub" style="margin:0 0 14px">Voor flessen die zijn verkocht, geschonken of gebruikt zonder factuur uit dit systeem (bv. horeca, proeverij, breuk). Eerst gaat de eigen voorraad van het bedrijf op, daarna die van Vinonair (wordt doorbelast).</p>
        <div class="velden">
          ${admin ? html`<label>Namens<select name="bedrijf">${bedrijven.map((b) => html`<option value="${b.code}">${b.naam}</option>`)}</select></label>` : ''}
          <label>Soort<select name="type"><option value="verkoop">Verkoop</option><option value="proeverij">Proeverij / gebruik</option><option value="breuk">Breuk</option></select></label>
          <label>Locatie<select name="locatie"><option value="">Automatisch (waar voorraad is)</option>${locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
          <label>Referentie <small>(bv. bonnummer, event)</small><input name="referentie"></label>
        </div><div style="margin-top:14px">${regelTabel(wijnen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        await api('/verkoop', { method: 'POST', bedrijf: d.bedrijf, body: { type: d.type, locatie: d.locatie, referentie: d.referentie, regels: leesRegels(f) } });
        meld('Uitgeboekt'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
  async overboeken() {
    const [wijnen, locaties] = await Promise.all([gegevens('/wijnen'), gegevens('/locaties')]);
    if (locaties.length < 2) { meld('Voeg eerst een tweede locatie toe bij Instellingen', true); return false; }
    const opties = locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`);
    const p = modal({ titel: 'Overboeken tussen locaties', knop: 'Overboeken', breed: true,
      inhoud: html`<div class="velden">${await eigenaarVeld('Voorraad van')}<label>Van<select name="van">${opties}</select></label><label>Naar<select name="naar">${locaties.slice(1).concat(locaties[0]).map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label></div>
        <div style="margin-top:14px">${regelTabel(wijnen)}</div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        if (d.van === d.naar) throw new Error('Kies twee verschillende locaties');
        for (const r of leesRegels(f)) await api('/overboekingen', { method: 'POST', body: { sku: r.sku, van: d.van, naar: d.naar, aantal: r.aantal, eigenaar: d.eigenaar } });
        meld('Overgeboekt'); return true;
      } });
    koppelRegels($('#modalForm'));
    return p;
  },
  async correctie() {
    const [wijnen, locaties] = await Promise.all([gegevens('/wijnen'), gegevens('/locaties')]);
    return modal({ titel: 'Correctie of breuk', knop: 'Boeken',
      inhoud: html`${wijnOpties(wijnen, 'c-wijnen')}<div class="velden">
        <label class="vol">Wijn<input name="wijn" list="c-wijnen" required placeholder="Typ om te zoeken…"></label>
        <label>Locatie<select name="locatie">${locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
        ${await eigenaarVeld()}
        <label>Soort<select name="type"><option value="correctie">Correctie</option><option value="breuk">Breuk</option></select></label>
        <label>Aantal <small>(+ erbij, − eraf)</small><input name="aantal" type="number" step="1" required></label>
        <label class="vol">Reden<input name="opmerking" placeholder="bv. gevonden bij telling, doos gevallen"></label></div>`,
      opslaan: async (f) => {
        const d = leesForm(f);
        const aantal = d.type === 'breuk' ? -Math.abs(d.aantal) : d.aantal;
        await api('/correcties', { method: 'POST', body: { sku: skuUit(d.wijn), locatie: d.locatie, eigenaar: d.eigenaar, type: d.type, aantal, opmerking: d.opmerking } });
        meld('Geboekt'); return true;
      } });
  },
};

// Voorraadtelling: per locatie alle wijnen met invoerveld "geteld"; verschillen worden als correctie geboekt
export async function telling(el) {
  const [locaties, bedrijven] = await Promise.all([gegevens('/locaties'), gegevens('/bedrijven')]);
  const loc = sessionStorage.getItem('wvtelloc') || locaties[0]?.code;
  const eig = sessionStorage.getItem('wvteleig') || bedrijven.find((b) => b.is_inkoopentiteit)?.code;
  const v = (await api(`/voorraad?locatie=${encodeURIComponent(loc)}&eigenaar=${encodeURIComponent(eig)}`)).sort((a, b) => a.naam.localeCompare(b.naam));
  zet(el, html`
    <div class="kruimel"><a href="#voorraad">Voorraad</a> ›</div>
    <div class="kop"><div><h1>Voorraad tellen</h1><p class="sub">Vul in wat je telt. Alleen verschillen worden geboekt; lege velden worden overgeslagen.
        Tel per locatie de flessen van één bedrijf; zo zet je ook een beginvoorraad van Bevco in het systeem.</p></div>
      <div class="acties"><label style="min-width:200px">Locatie<select id="loc">${locaties.map((l) => html`<option value="${l.code}" ${l.code === loc ? 'selected' : ''}>${l.naam}</option>`)}</select></label>
        <label style="min-width:200px">Flessen van<select id="eig">${bedrijven.map((b) => html`<option value="${b.code}" ${b.code === eig ? 'selected' : ''}>${b.naam}</option>`)}</select></label></div></div>
    <form id="f"><section class="kaart tabel"><table><thead><tr><th>Wijn</th><th>SKU</th><th class="r">Volgens systeem</th><th class="r" style="width:140px">Geteld</th><th class="r">Verschil</th></tr></thead>
      <tbody>${v.map((r) => html`<tr><td>${wijnNaam(r)}</td><td class="klein-tekst">${r.sku}</td><td class="r">${getal(r.fysiek)}</td>
        <td><input type="number" min="0" step="1" name="${r.sku}" data-was="${r.fysiek}" aria-label="Geteld ${wijnNaam(r)}"></td><td class="r" data-verschil>—</td></tr>`)}</tbody></table></section>
      <div class="kaart inhoud" style="margin-top:14px"><div class="velden"><label class="vol">Opmerking<input id="opm" placeholder="bv. kwartaaltelling Q4"></label></div>
        <div class="formvoet"><span class="sub" id="samen" style="margin-right:auto">Nog niets ingevuld</span><a class="knop" href="#voorraad">Annuleren</a><button class="knop primair">Telling verwerken</button></div></div></form>`);
  $('#loc', el).onchange = (e) => { sessionStorage.setItem('wvtelloc', e.target.value); herlaad(); };
  $('#eig', el).onchange = (e) => { sessionStorage.setItem('wvteleig', e.target.value); herlaad(); };
  const form = $('#f', el);
  form.addEventListener('input', () => {
    let n = 0, verschillen = 0;
    for (const i of $$('input[type=number]', form)) {
      const cel = i.closest('tr').querySelector('[data-verschil]');
      if (i.value === '') { cel.textContent = '—'; cel.style.color = ''; continue; }
      n++; const d = Number(i.value) - Number(i.dataset.was); if (d) verschillen++;
      cel.textContent = d > 0 ? '+' + d : String(d); cel.style.color = d < 0 ? 'var(--bad)' : d > 0 ? 'var(--ok)' : '';
    }
    $('#samen', el).textContent = n ? `${n} geteld, ${verschillen} met verschil` : 'Nog niets ingevuld';
  });
  // Enter springt naar het volgende telveld in plaats van het formulier te versturen
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.type !== 'number') return;
    e.preventDefault(); const alle = $$('input[type=number]', form); alle[alle.indexOf(e.target) + 1]?.focus();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const regels = $$('input[type=number]', form).filter((i) => i.value !== '').map((i) => ({ sku: i.name, geteld: Number(i.value) }));
    if (!regels.length) return meld('Vul minstens één telling in', true);
    bezig(e.submitter, async () => {
      const r = await api('/tellingen', { method: 'POST', body: { locatie: loc, eigenaar: eig, regels, opmerking: $('#opm', el).value } });
      const gewijzigd = r.filter((x) => x.verschil);
      meld(gewijzigd.length ? `${gewijzigd.length} correctie(s) geboekt` : 'Telling klopte precies, niets geboekt');
      ga('voorraad');
    });
  });
}
