// Inkoop: inkooporders met meerdere regels, (deel)ontvangst boeken, leveranciers.
import { html, zet, $, $$, api, gegevens, eur, getal, datum, vandaag, wijnNaam, leesForm, bezig, meld, ga, herlaad, modal, wijnOpties, skuUit, rond } from '../lib.js';

const STATUS = { concept: ['tag', 'concept'], besteld: ['tag let', 'besteld'], deels_ontvangen: ['tag let', 'deels ontvangen'], ontvangen: ['tag ok', 'ontvangen'] };

export async function lijst(el) {
  const orders = await api('/inkooporders');
  const filter = sessionStorage.getItem('wvinkfilter') || 'open';
  zet(el, html`
    <div class="kop"><div><h1>Inkoop</h1><p class="sub">Vinonair koopt in. Bij ontvangst komen de flessen op voorraad tegen de inkoopprijs.</p></div>
      <div class="acties"><button class="knop" id="lev">Leverancier toevoegen</button><a class="knop primair" href="#inkoop-nieuw">+ Inkooporder</a></div></div>
    <div class="zoekbalk"><select id="filter" aria-label="Filter">
      <option value="open" ${filter === 'open' ? 'selected' : ''}>Nog te ontvangen</option><option value="alle" ${filter === 'alle' ? 'selected' : ''}>Alle orders</option></select></div>
    <section class="kaart tabel"><table><thead><tr><th>#</th><th>Leverancier</th><th>Voor</th><th>Referentie</th><th>Besteld</th><th>Wijnen</th><th>Ontvangen</th><th class="r">Totaal</th><th>Status</th></tr></thead><tbody>
    ${(() => {
      const zicht = orders.filter((o) => filter === 'alle' || o.status !== 'ontvangen');
      return zicht.length ? zicht.map((o) => {
        const tot = o.regels.reduce((n, r) => n + r.aantal, 0), ont = o.regels.reduce((n, r) => n + r.ontvangen, 0);
        return html`<tr class="klik" data-href="#inkooporder/${o.id}"><td>${o.id}</td><td>${o.leverancier}</td><td>${o.eigenaar_naam || '—'}</td><td>${o.referentie || '—'}</td><td class="nw">${datum(o.besteldatum)}</td>
          <td class="klein-tekst">${o.regels.map((r) => r.naam).join(', ')}</td>
          <td style="min-width:120px"><div class="balk" title="${ont} van ${tot}"><i style="width:${Math.round((ont / Math.max(1, tot)) * 100)}%"></i></div><span class="klein-tekst">${getal(ont)} / ${getal(tot)}</span></td>
          <td class="r">${eur(o.totaal)}</td><td><span class="${STATUS[o.status][0]}">${STATUS[o.status][1]}</span></td></tr>`;
      }) : html`<tr><td colspan="9" class="leeg">Geen orders. <a href="#inkoop-nieuw">Nieuwe inkooporder</a></td></tr>`;
    })()}</tbody></table></section>`);
  $('#filter', el).onchange = (e) => { sessionStorage.setItem('wvinkfilter', e.target.value); herlaad(); };
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#lev', el).onclick = async () => { if (await leverancierModal()) herlaad(); };
}

export function leverancierModal(l = {}) {
  return modal({ titel: l.id ? 'Leverancier bewerken' : 'Nieuwe leverancier',
    inhoud: html`<div class="velden"><label class="vol">Naam *<input name="naam" required value="${l.naam || ''}"></label>
      <label>Land<input name="land" value="${l.land || ''}"></label><label>Contactpersoon<input name="contact" value="${l.contact || ''}"></label>
      <label class="vol">E-mail<input name="email" type="email" value="${l.email || ''}"></label></div>`,
    opslaan: async (f) => {
      const r = await api(l.id ? `/leveranciers/${l.id}` : '/leveranciers', { method: l.id ? 'PATCH' : 'POST', body: leesForm(f) });
      meld('Leverancier opgeslagen'); return r;
    } });
}

export async function nieuw(el, sku) {
  const [wijnen, leveranciers, bedrijven] = await Promise.all([gegevens('/wijnen', true), gegevens('/leveranciers', true), gegevens('/bedrijven')]);
  const voorWijn = sku && wijnen.find((w) => w.sku === sku);
  // Laatste inkoopprijs per wijn als voorstel
  const laatstePrijs = new Map();
  for (const o of (await api('/inkooporders')).slice().reverse()) for (const r of o.regels) laatstePrijs.set(r.sku, r.inkoopprijs);

  const rij = (w) => html`<tr><td><input name="wijn" list="i-wijnen" required placeholder="Typ om te zoeken…" value="${w ? `${wijnNaam(w)} · ${w.sku}` : ''}"></td>
    <td><input name="aantal" type="number" min="1" step="1" required></td>
    <td><input name="inkoopprijs" type="number" min="0" step="0.01" required value="${w && laatstePrijs.has(w.sku) ? laatstePrijs.get(w.sku) : ''}"></td>
    <td class="r" data-sub>—</td><td><button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button></td></tr>`;

  zet(el, html`
    <div class="kruimel"><a href="#inkoop">Inkoop</a> ›</div>
    <div class="kop"><h1>Nieuwe inkooporder</h1></div>
    <form class="kaart inhoud" id="f">${wijnOpties(wijnen, 'i-wijnen')}
      <div class="velden">
        <label>Leverancier *<span style="display:flex;gap:6px"><select name="leverancier_id" required>
          ${leveranciers.map((l) => html`<option value="${l.id}" ${voorWijn?.leverancier_id === l.id ? 'selected' : ''}>${l.naam}</option>`)}</select>
          <button type="button" class="knop" id="nieuweLev" title="Nieuwe leverancier">+</button></span></label>
        <label>Voor bedrijf <small>(eigenaar van de flessen)</small><select name="eigenaar">${bedrijven.map((b) => html`<option value="${b.code}" ${b.is_inkoopentiteit ? 'selected' : ''}>${b.naam}</option>`)}</select></label>
        <label>Referentie / ordernummer<input name="referentie"></label>
        <label>Besteldatum<input name="besteldatum" type="date" value="${vandaag()}"></label>
        <label class="vol">Opmerking<input name="opmerking"></label>
      </div>
      <h3 style="margin:22px 0 8px">Wijnen</h3>
      <div class="tabel"><table class="regels"><thead><tr><th>Wijn</th><th class="r" style="width:110px">Flessen</th><th class="r" style="width:140px">Prijs per fles</th><th class="r" style="width:110px">Subtotaal</th><th style="width:40px"></th></tr></thead>
        <tbody id="regels">${rij(voorWijn)}</tbody></table></div>
      <button type="button" class="knop klein" id="plus" style="margin-top:8px">+ Wijn toevoegen</button>
      <p class="klein-tekst">Inkoopprijs excl. btw. Reken accijns en transport mee als je die in de kostprijs wilt hebben.</p>
      <div class="totaal"><span>Totaal excl. btw</span><span class="groot" id="totaal">${eur(0)}</span></div>
      <div class="formvoet"><a class="knop" href="#inkoop">Annuleren</a><button class="knop primair">Inkooporder aanmaken</button></div></form>`);

  const form = $('#f', el), regels = $('#regels', el);
  const reken = () => {
    let tot = 0;
    for (const tr of $$('tr', regels)) {
      const s = Number($('[name=aantal]', tr).value) * Number($('[name=inkoopprijs]', tr).value);
      $('[data-sub]', tr).textContent = s ? eur(s) : '—'; tot += s || 0;
    }
    $('#totaal', el).textContent = eur(rond(tot));
  };
  form.addEventListener('input', reken);
  form.addEventListener('change', (e) => { // laatste inkoopprijs invullen bij het kiezen van een wijn
    if (e.target.name !== 'wijn') return;
    const prijs = $('[name=inkoopprijs]', e.target.closest('tr'));
    const s = skuUit(e.target.value);
    if (!prijs.value && laatstePrijs.has(s)) { prijs.value = laatstePrijs.get(s); reken(); }
  });
  $('#plus', el).onclick = () => { regels.insertAdjacentHTML('beforeend', String(rij())); $$('[name=wijn]', regels).pop().focus(); };
  regels.onclick = (e) => { if (e.target.dataset.weg !== undefined && $$('tr', regels).length > 1) { e.target.closest('tr').remove(); reken(); } };
  $('#nieuweLev', el).onclick = async () => {
    const l = await leverancierModal();
    if (l) { const sel = $('[name=leverancier_id]', form); sel.add(new Option(l.naam, l.id, true, true)); }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = leesForm(form);
    const lijst = $$('tr', regels).map((tr) => ({ sku: skuUit($('[name=wijn]', tr).value), aantal: Number($('[name=aantal]', tr).value),
      inkoopprijs: Number($('[name=inkoopprijs]', tr).value) }));
    const onbekend = lijst.find((r) => !wijnen.some((w) => w.sku === r.sku));
    if (onbekend) return meld(`Onbekende wijn: "${onbekend.sku}". Kies uit de lijst of voeg de wijn eerst toe.`, true);
    bezig(e.submitter, async () => {
      const o = await api('/inkooporders', { method: 'POST', body: { leverancier_id: Number(d.leverancier_id), eigenaar: d.eigenaar, referentie: d.referentie,
        besteldatum: d.besteldatum, opmerking: d.opmerking, regels: lijst } });
      meld(`Inkooporder ${o.id} aangemaakt`); ga(`inkooporder/${o.id}`);
    });
  });
}

export async function detail(el, id) {
  const [o, locaties] = await Promise.all([api(`/inkooporders/${id}`), gegevens('/locaties')]);
  const open = o.status !== 'ontvangen';
  zet(el, html`
    <div class="kruimel"><a href="#inkoop">Inkoop</a> › Order ${o.id}</div>
    <div class="kop"><div><h1>Inkooporder ${o.id}</h1><p class="sub">${o.leverancier} · voor ${o.eigenaar_naam || '—'} · besteld ${datum(o.besteldatum)}${o.referentie ? ' · ' + o.referentie : ''}</p></div>
      <span class="${STATUS[o.status][0]}" style="font-size:14px">${STATUS[o.status][1]}</span></div>
    ${o.opmerking ? html`<p class="kaart inhoud">${o.opmerking}</p>` : ''}
    <form id="f" class="kaart">
      <div class="kk"><h2>${open ? 'Ontvangst boeken' : 'Regels'}</h2>
        ${open ? html`<label style="min-width:200px">Op locatie<select name="locatie">${locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>` : ''}</div>
      <div class="tabel"><table class="regels"><thead><tr><th>Wijn</th><th class="r">Besteld</th><th class="r">Al ontvangen</th>${open ? html`<th class="r" style="width:140px">Nu ontvangen</th>` : ''}<th class="r">Prijs</th><th class="r">Subtotaal</th></tr></thead>
      <tbody>${o.regels.map((r) => html`<tr><td><a href="#wijn/${encodeURIComponent(r.sku)}">${r.naam}</a></td><td class="r">${getal(r.aantal)}</td><td class="r">${getal(r.ontvangen)}</td>
        ${open ? html`<td><input type="number" min="0" step="1" name="${r.sku}" value="${Math.max(0, r.aantal - r.ontvangen)}" aria-label="Nu ontvangen ${r.naam}"></td>` : ''}
        <td class="r">${eur(r.inkoopprijs)}</td><td class="r">${eur(r.aantal * r.inkoopprijs)}</td></tr>`)}</tbody>
      <tfoot><tr><td colspan="${open ? 5 : 4}">Totaal excl. btw</td><td class="r">${eur(o.totaal)}</td></tr></tfoot></table></div>
      ${open ? html`<div class="inhoud"><p class="klein-tekst">Pas "Nu ontvangen" aan als er minder is geleverd; de rest blijft openstaan.</p>
        <div class="formvoet" style="margin-top:0"><button class="knop primair">Op voorraad boeken</button></div></div>` : ''}
    </form>`);
  $('#f', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const d = leesForm(e.target);
    const regels = o.regels.map((r) => ({ sku: r.sku, aantal: Number(d[r.sku] ?? 0) })).filter((r) => r.aantal > 0);
    if (!regels.length) return meld('Vul bij minstens één wijn een aantal in', true);
    bezig(e.submitter, async () => {
      await api(`/inkooporders/${o.id}/ontvangen`, { method: 'POST', body: { locatie: d.locatie, regels } });
      meld(`${regels.reduce((n, r) => n + r.aantal, 0)} flessen op voorraad geboekt`); herlaad();
    });
  });
}
