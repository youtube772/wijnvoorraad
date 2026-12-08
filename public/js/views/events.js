// Events: bestellen, flessen meegeven, terugtellen en factureren. Alleen wat op is wordt gefactureerd.
import { html, zet, $, $$, api, gegevens, sessie, eur, getal, datum, vandaag, wijnNaam, leesForm, bezig, meld, herlaad, ga, modal, bevestig,
  wijnOpties, skuUit, rond } from '../lib.js';

const STATUS = {
  gepland: ['Gepland', 'tag let', 'flessen gereserveerd'],
  uitgeleverd: ['Bij het event', 'tag', 'flessen meegegeven, nog terugtellen'],
  teruggeteld: ['Teruggeteld', 'tag let', 'klaar om te factureren'],
  gefactureerd: ['Gefactureerd', 'tag ok', 'afgerond'],
  geannuleerd: ['Geannuleerd', 'tag', 'reservering vrijgegeven'],
};
const statusTag = (s) => html`<span class="${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const STAPPEN = ['gepland', 'uitgeleverd', 'teruggeteld', 'gefactureerd'];

export async function lijst(el) {
  const filter = sessionStorage.getItem('wvevt') || 'open';
  const alle = await api('/events');
  zet(el, html`
    <div class="kop"><div><h1>Events</h1><p class="sub">Wijn mee naar een event, terugtellen wat over is, factureren wat op is</p></div>
      <div class="acties"><a class="knop primair" href="#event-nieuw">+ Nieuw event</a></div></div>
    <div class="zoekbalk"><select id="filter" aria-label="Welke events">
      ${[['open', 'Lopend (gepland of bij het event)'], ['teruggeteld', 'Nog factureren'], ['alle', 'Alle events']].map(([k, t]) => html`<option value="${k}" ${k === filter ? 'selected' : ''}>${t}</option>`)}
    </select></div>
    <div class="kaart"><div class="tabel"><table><thead><tr><th>Datum</th><th>Event</th><th>Klant</th><th>Via</th><th>Status</th><th class="r">Flessen</th><th class="r">Bedrag</th></tr></thead>
      <tbody id="rijen"></tbody></table></div></div>`);
  const teken = () => {
    const f = $('#filter', el).value; sessionStorage.setItem('wvevt', f);
    const zicht = alle.filter((e) => f === 'alle' || (f === 'open' ? ['gepland', 'uitgeleverd'].includes(e.status) : e.status === f));
    zet($('#rijen', el), zicht.length ? zicht.map((e) => {
      const besteld = e.regels.reduce((n, r) => n + r.besteld, 0), mee = e.regels.reduce((n, r) => n + r.meegegeven, 0);
      const op = e.regels.reduce((n, r) => n + (r.verbruikt || 0), 0);
      return html`<tr class="klik" data-href="#event/${e.id}"><td class="nw">${datum(e.datum)}</td><td><b>${e.naam}</b></td><td>${e.klant_naam || '—'}</td>
        <td>${e.bedrijf_naam}</td><td>${statusTag(e.status)}</td>
        <td class="r nw">${e.status === 'gepland' ? `${getal(besteld)} besteld` : ['teruggeteld', 'gefactureerd'].includes(e.status) ? `${getal(op)} op van ${getal(mee)}` : `${getal(mee)} mee`}</td>
        <td class="r">${e.status === 'geannuleerd' ? '—' : eur(e.totaal)}</td></tr>`;
    }) : html`<tr><td colspan="7" class="leeg">Geen events. <a href="#event-nieuw">Nieuw event</a></td></tr>`);
  };
  $('#filter', el).onchange = teken;
  $('#rijen', el).onclick = (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; };
  teken();
}

// Regel-editor voor wijnen met aantal en prijs (gebruikt bij nieuw en bij een gepland event)
function regelRij(w, besteld = '', prijs = '', vast = false) {
  return html`<tr><td>${vast ? html`<input name="wijn" type="hidden" value="${w ? `${wijnNaam(w)} · ${w.sku}` : ''}">${w ? wijnNaam(w) : ''}
      <div class="klein-tekst">${w?.sku || ''}</div>`
    : html`<input name="wijn" list="e-wijnen" placeholder="Typ om te zoeken…" value="${w ? `${wijnNaam(w)} · ${w.sku}` : ''}">`}</td>
    <td><input name="besteld" type="number" min="0" step="1" value="${besteld}" aria-label="Aantal flessen"></td>
    <td><input name="prijs" type="number" min="0" step="0.01" value="${prijs ?? ''}" aria-label="Prijs per fles"></td>
    <td class="r" data-sub>—</td><td>${vast ? '' : html`<button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button>`}</td></tr>`;
}
function regelsLezen(tbody, wijnen) {
  const uit = [];
  for (const tr of $$('tr', tbody)) {
    const tekst = $('[name=wijn]', tr).value.trim();
    if (!tekst) continue;
    const sku = skuUit(tekst);
    if (!wijnen.some((w) => w.sku === sku)) throw new Error(`Onbekende wijn: "${tekst}". Kies uit de lijst.`);
    uit.push({ sku, besteld: Number($('[name=besteld]', tr).value || 0), prijs: $('[name=prijs]', tr).value });
  }
  return uit;
}
function regelsReken(tbody, totaalEl) {
  let tot = 0;
  for (const tr of $$('tr', tbody)) {
    const s = Number($('[name=besteld]', tr).value) * Number($('[name=prijs]', tr).value);
    $('[data-sub]', tr).textContent = s ? eur(s) : '—'; tot += s || 0;
  }
  if (totaalEl) totaalEl.textContent = eur(rond(tot));
}

export async function nieuw(el) {
  const admin = sessie.ik.admin;
  const [bedrijven, locaties] = await Promise.all([gegevens('/bedrijven'), gegevens('/locaties')]);
  const bronnen = locaties.filter((l) => l.code !== 'EVENTS');
  let via = admin ? (sessionStorage.getItem('wvevtvia') || bedrijven.find((b) => b.is_inkoopentiteit)?.code) : sessie.ik.code;
  let wijnen = [], klanten = [];
  const laad = async () => {
    const opt = admin ? { bedrijf: via } : {};
    [wijnen, klanten] = await Promise.all([api('/wijnen', opt), api('/klanten', opt)]);
  };
  await laad();
  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> ›</div>
    <div class="kop"><h1>Nieuw event</h1></div>
    <form class="kaart inhoud" id="f"><span id="opties">${wijnOpties(wijnen, 'e-wijnen')}</span><datalist id="e-klanten">${klanten.map((k) => html`<option value="${k.naam}">`)}</datalist>
      <div class="groep"><h3>Event</h3><div class="velden">
        <label>Naam van het event *<input name="naam" required placeholder="bv. Bruiloft Jansen"></label>
        <label>Datum<input name="datum" type="date" value="${vandaag()}"></label>
        ${admin ? html`<label>Via <small>(levert en factureert)</small><select name="bedrijf">${bedrijven.map((b) => html`<option value="${b.code}" ${b.code === via ? 'selected' : ''}>${b.naam}</option>`)}</select></label>` : ''}
        <label>Flessen komen uit<select name="locatie">${bronnen.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
      </div></div>
      <div class="groep"><h3>Klant</h3><div class="velden">
        <label>Klant<input name="klant_naam" list="e-klanten" autocomplete="off" placeholder="Naam of bedrijfsnaam"></label>
        <label>Contactpersoon<input name="contactpersoon"></label>
        <label>E-mail<input name="klant_email" type="email"></label>
        <label>Btw-nummer<input name="klant_btw"></label>
        <label class="vol">Adres<textarea name="klant_adres" rows="2"></textarea></label>
        <label class="vol">Opmerking<input name="opmerking" placeholder="bv. ophalen vrijdag 14:00, koeling aanwezig"></label>
      </div></div>
      <h3 style="margin:4px 0 8px">Wijnen</h3>
      <div class="tabel"><table class="regels"><thead><tr><th>Wijn</th><th class="r" style="width:110px">Flessen</th><th class="r" style="width:140px">Prijs per fles</th><th class="r" style="width:110px">Bedrag</th><th style="width:40px"></th></tr></thead>
        <tbody id="regels">${regelRij()}</tbody></table></div>
      <button type="button" class="knop klein" id="plus" style="margin-top:8px">+ Wijn toevoegen</button>
      <p class="klein-tekst">De flessen worden gereserveerd. Ze gaan pas van de voorraad als je ze meegeeft, en alleen wat na het terugtellen op is wordt gefactureerd. Prijs excl. btw, standaard de verkoopprijs van het bedrijf.</p>
      <div class="totaal"><span>Geschat bij alles op</span><span class="groot" id="totaal">${eur(0)}</span></div>
      <div class="formvoet"><a class="knop" href="#events">Annuleren</a><button class="knop primair">Event aanmaken</button></div></form>`);
  const form = $('#f', el), regels = $('#regels', el);
  form.addEventListener('input', () => regelsReken(regels, $('#totaal', el)));
  form.addEventListener('change', async (e) => {
    if (e.target.name === 'wijn') {
      const w = wijnen.find((x) => x.sku === skuUit(e.target.value)), prijs = $('[name=prijs]', e.target.closest('tr'));
      if (w && !prijs.value && w.verkoopprijs != null) prijs.value = w.verkoopprijs;
      regelsReken(regels, $('#totaal', el));
    }
    if (e.target.name === 'klant_naam') {
      const k = klanten.find((c) => c.naam.toLowerCase() === e.target.value.toLowerCase());
      if (k) for (const [veld, w] of [['klant_adres', k.adres], ['klant_btw', k.btw]]) if (!form[veld].value && w) form[veld].value = w;
    }
    if (e.target.name === 'bedrijf') {
      via = e.target.value; sessionStorage.setItem('wvevtvia', via); await laad();
      zet($('#opties', el), wijnOpties(wijnen, 'e-wijnen')); zet($('#e-klanten', el), klanten.map((k) => html`<option value="${k.naam}">`));
      for (const tr of $$('tr', regels)) { // prijzen van het gekozen bedrijf
        const w = wijnen.find((x) => x.sku === skuUit($('[name=wijn]', tr).value));
        if (w) $('[name=prijs]', tr).value = w.verkoopprijs ?? '';
      }
      regelsReken(regels, $('#totaal', el));
      meld('Prijzen en klanten van ' + e.target.selectedOptions[0].text + ' geladen');
    }
  });
  $('#plus', el).onclick = () => { regels.insertAdjacentHTML('beforeend', String(regelRij())); $$('[name=wijn]', regels).pop().focus(); };
  regels.onclick = (e) => { if (e.target.dataset.weg !== undefined && $$('tr', regels).length > 1) { e.target.closest('tr').remove(); regelsReken(regels, $('#totaal', el)); } };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let lijstje;
    try { lijstje = regelsLezen(regels, wijnen); } catch (x) { return meld(x.message, true); }
    const d = leesForm(form); delete d.wijn; delete d.besteld; delete d.prijs;
    bezig(e.submitter, async () => {
      const ev = await api('/events', { method: 'POST', body: { ...d, regels: lijstje } });
      meld(`Event "${ev.naam}" aangemaakt, flessen gereserveerd`); ga(`event/${ev.id}`);
    });
  });
}

export async function detail(el, id) {
  const e = await api(`/events/${id}`);
  const opt = sessie.ik.admin ? { bedrijf: e.bedrijf } : {};
  const [wijnen, locaties] = await Promise.all([api('/wijnen', opt), gegevens('/locaties')]);
  const bronnen = locaties.filter((l) => l.code !== 'EVENTS');
  const st = e.status, open = ['gepland', 'uitgeleverd', 'teruggeteld'].includes(st);
  const wijn = (r) => wijnen.find((w) => w.sku === r.sku) || { sku: r.sku, naam: r.naam, jaargang: r.jaargang };
  const stap = STAPPEN.indexOf(st);

  const regelsTabel = () => {
    if (st === 'gepland') return html`<form id="regelsForm">${wijnOpties(wijnen, 'e-wijnen')}
      <div class="tabel"><table class="regels"><thead><tr><th>Wijn</th><th class="r" style="width:110px">Flessen</th><th class="r" style="width:140px">Prijs per fles</th><th class="r" style="width:110px">Bedrag</th><th style="width:40px"></th></tr></thead>
        <tbody id="regels">${e.regels.map((r) => regelRij(wijn(r), r.besteld, r.prijs))}${e.regels.length ? '' : regelRij()}</tbody></table></div>
      ${e.regels.some((r) => r.beschikbaar < 0) ? html`<p class="fout klein-tekst">Tekort: ${e.regels.filter((r) => r.beschikbaar < 0).map((r) => `${r.naam} (${-r.beschikbaar} te weinig)`).join(', ')}. Bestel bij of pas de aantallen aan.</p>` : ''}
      <div class="inhoud rij-knoppen" style="padding-top:8px"><button type="button" class="knop klein" id="plus">+ Wijn toevoegen</button>
        <span class="klein-tekst" style="margin-left:auto">Totaal <b id="totaal">${eur(e.totaal)}</b></span><button class="knop">Wijzigingen opslaan</button></div></form>`;
    if (st === 'uitgeleverd') return html`<form id="telForm"><div class="tabel"><table><thead><tr><th>Wijn</th><th class="r">Meegegeven</th>
        <th class="r" style="width:120px">Terug (dicht)</th><th class="r" style="width:110px">Breuk</th><th class="r">Op</th><th class="r" style="width:130px">Prijs</th><th class="r">Bedrag</th></tr></thead>
      <tbody>${e.regels.filter((r) => r.meegegeven > 0).map((r) => html`<tr data-sku="${r.sku}" data-mee="${r.meegegeven}"><td>${wijnNaam(wijn(r))}<div class="klein-tekst">${r.sku}</div></td>
        <td class="r">${getal(r.meegegeven)}</td>
        <td><input name="retour" type="number" min="0" max="${r.meegegeven}" step="1" required aria-label="Terug ${r.naam}"></td>
        <td><input name="breuk" type="number" min="0" step="1" value="0" aria-label="Breuk ${r.naam}"></td>
        <td class="r" data-op>—</td><td><input name="prijs" type="number" min="0" step="0.01" value="${r.prijs ?? ''}" aria-label="Prijs ${r.naam}"></td><td class="r" data-sub>—</td></tr>`)}</tbody></table></div>
      <div class="inhoud"><div class="velden"><label>Retour naar<select name="terug_locatie">${bronnen.map((l) => html`<option value="${l.code}" ${l.code === e.locatie ? 'selected' : ''}>${l.naam}</option>`)}</select></label></div>
        <div class="totaal"><span>Op</span><span id="op">—</span><span>Te factureren excl. btw</span><span class="groot" id="totaal">—</span></div>
        <p class="klein-tekst">Tel na het event de dichte flessen die terugkomen. Geopende flessen tellen als op. Breuk wordt afgeboekt maar niet gefactureerd.</p>
        <div class="formvoet"><button type="button" class="knop" id="bij">Bijleveren</button><button class="knop primair">Terugtelling boeken</button></div></div></form>`;
    // teruggeteld / gefactureerd / geannuleerd: overzicht
    return html`<form id="prijsForm"><div class="tabel"><table><thead><tr><th>Wijn</th><th class="r">Besteld</th><th class="r">Mee</th><th class="r">Terug</th><th class="r">Breuk</th><th class="r">Op</th><th class="r">Prijs</th><th class="r">Bedrag</th></tr></thead>
      <tbody>${e.regels.map((r) => html`<tr><td>${wijnNaam(wijn(r))}<div class="klein-tekst">${r.sku}</div></td><td class="r">${getal(r.besteld)}</td><td class="r">${getal(r.meegegeven)}</td>
        <td class="r">${r.retour ?? '—'}</td><td class="r">${r.breuk || '—'}</td><td class="r"><b>${r.verbruikt ?? '—'}</b></td>
        <td class="r">${st === 'teruggeteld' ? html`<input name="p:${r.sku}" type="number" min="0" step="0.01" value="${r.prijs ?? ''}" aria-label="Prijs ${r.naam}">` : eur(r.prijs)}</td>
        <td class="r">${r.verbruikt != null && r.prijs != null ? eur(r.verbruikt * r.prijs) : '—'}</td></tr>`)}</tbody></table></div>
      <div class="inhoud"><div class="totaal"><span>Totaal wijn excl. btw</span><span class="groot">${st === 'geannuleerd' ? '—' : eur(e.totaal)}</span></div>
      ${st === 'teruggeteld' ? html`<div class="formvoet"><button type="button" class="knop" id="prijzenOpslaan">Prijzen opslaan</button><button type="button" class="knop primair" id="factureer">Factuur maken</button></div>` : ''}
      ${st === 'gefactureerd' ? html`<p>Factuur <a href="#factuur/${encodeURIComponent(e.factuur)}"><b>${e.factuur}</b></a> is gemaakt door ${e.bedrijf_naam}.</p>` : ''}</div></form>`;
  };

  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> › ${e.naam}</div>
    <div class="kop"><div><h1>${e.naam}</h1><p class="sub">${datum(e.datum)} · via ${e.bedrijf_naam} · uit ${e.locatie_naam}${e.klant_naam ? ' · ' + e.klant_naam : ''}</p></div>
      <div class="acties">${statusTag(st)}</div></div>
    ${st !== 'geannuleerd' ? html`<ol class="voortgang">${STAPPEN.map((s, i) => html`<li class="${i < stap ? 'klaar' : i === stap ? 'nu' : ''}">${STATUS[s][0]}<small>${['bestelling', 'meegeven', 'terugtellen', 'factuur'][i]}</small></li>`)}</ol>` : ''}
    <section class="kaart"><div class="kk"><h2>${st === 'uitgeleverd' ? 'Terugtellen' : 'Wijnen'}</h2>
      ${st === 'gepland' ? html`<button type="button" class="knop primair klein" id="mee">Flessen meegeven</button>` : html`<span class="klein-tekst">${STATUS[st][2]}</span>`}</div>
      ${regelsTabel()}</section>
    <section class="kaart" style="margin-top:16px"><div class="kk"><h2>Gegevens</h2></div>
      <form class="inhoud" id="gegevens"><fieldset ${open ? '' : 'disabled'} style="border:0;padding:0;margin:0"><div class="velden">
        <label>Naam *<input name="naam" required value="${e.naam}"></label>
        <label>Datum<input name="datum" type="date" value="${e.datum || ''}"></label>
        <label>Klant<input name="klant_naam" value="${e.klant_naam || ''}"></label>
        <label>Contactpersoon<input name="contactpersoon" value="${e.contactpersoon || ''}"></label>
        <label>E-mail<input name="klant_email" type="email" value="${e.klant_email || ''}"></label>
        <label>Btw-nummer<input name="klant_btw" value="${e.klant_btw || ''}"></label>
        <label class="vol">Adres<textarea name="klant_adres" rows="2">${e.klant_adres || ''}</textarea></label>
        <label class="vol">Opmerking<input name="opmerking" value="${e.opmerking || ''}"></label>
      </div>
      ${open ? html`<div class="formvoet">${st === 'gepland' ? html`<button type="button" class="knop gevaar" id="annuleer">Event annuleren</button>` : ''}<button class="knop primair">Gegevens opslaan</button></div>` : ''}</fieldset></form></section>`);

  // --- gepland: regels bewerken en meegeven
  const regels = $('#regels', el);
  if (regels) {
    const tot = $('#totaal', el);
    regelsReken(regels, tot);
    $('#regelsForm', el).addEventListener('input', () => regelsReken(regels, tot));
    $('#regelsForm', el).addEventListener('change', (ev) => {
      if (ev.target.name !== 'wijn') return;
      const w = wijnen.find((x) => x.sku === skuUit(ev.target.value)), prijs = $('[name=prijs]', ev.target.closest('tr'));
      if (w && !prijs.value && w.verkoopprijs != null) { prijs.value = w.verkoopprijs; regelsReken(regels, tot); }
    });
    $('#plus', el).onclick = () => { regels.insertAdjacentHTML('beforeend', String(regelRij())); $$('[name=wijn]', regels).pop().focus(); };
    regels.onclick = (ev) => { if (ev.target.dataset.weg !== undefined) { ev.target.closest('tr').remove(); regelsReken(regels, tot); } };
    $('#regelsForm', el).onsubmit = (ev) => {
      ev.preventDefault();
      let lijstje; try { lijstje = regelsLezen(regels, wijnen); } catch (x) { return meld(x.message, true); }
      bezig(ev.submitter, async () => { await api(`/events/${id}`, { method: 'PATCH', body: { regels: lijstje } }); meld('Wijnen bijgewerkt, reservering aangepast'); herlaad(); });
    };
  }
  const meegeefModal = (bij) => modal({ titel: bij ? 'Bijleveren' : 'Flessen meegeven', knop: bij ? 'Bijleveren' : 'Meegeven', breed: true,
    inhoud: html`<p class="klein-tekst">${bij ? 'Extra flessen die alsnog naar het event gaan.' : 'Deze flessen gaan van ' + e.locatie_naam + ' naar het event. Pas aan als je meer of minder meegeeft.'}</p>
      <div class="tabel"><table><thead><tr><th>Wijn</th><th class="r">Besteld</th>${bij ? html`<th class="r">Al mee</th>` : ''}<th class="r" style="width:120px">Mee</th></tr></thead><tbody>
      ${e.regels.map((r) => html`<tr><td>${wijnNaam(wijn(r))}</td><td class="r">${getal(r.besteld)}</td>${bij ? html`<td class="r">${getal(r.meegegeven)}</td>` : ''}
        <td><input type="number" min="0" step="1" name="m:${r.sku}" value="${bij ? 0 : Math.max(0, r.besteld - r.meegegeven)}" aria-label="Mee ${r.naam}"></td></tr>`)}</tbody></table></div>`,
    opslaan: async (f) => {
      const regelsMee = e.regels.map((r) => ({ sku: r.sku, aantal: Number(f[`m:${r.sku}`].value || 0) })).filter((r) => r.aantal > 0);
      if (!regelsMee.length) { meld('Vul in hoeveel flessen meegaan', true); return false; }
      await api(`/events/${id}/meegeven`, { method: 'POST', body: { regels: regelsMee } });
      return true;
    } }).then((ok) => { if (ok) { meld(bij ? 'Bijgeleverd' : 'Flessen meegegeven: ze staan nu op "Op events"'); herlaad(); } });
  if ($('#mee', el)) $('#mee', el).onclick = () => meegeefModal(false);
  if ($('#bij', el)) $('#bij', el).onclick = () => meegeefModal(true);

  // --- uitgeleverd: terugtellen
  const tel = $('#telForm', el);
  if (tel) {
    const reken = () => {
      let op = 0, tot = 0;
      for (const tr of $$('tbody tr', tel)) {
        const terug = $('[name=retour]', tr).value;
        const n = terug === '' ? null : Number(tr.dataset.mee) - Number(terug) - Number($('[name=breuk]', tr).value || 0);
        const fout = n != null && n < 0;
        $('[data-op]', tr).textContent = n == null ? '—' : fout ? 'te veel' : getal(n);
        $('[data-op]', tr).classList.toggle('fout', fout);
        const s = n > 0 ? n * Number($('[name=prijs]', tr).value || 0) : 0;
        $('[data-sub]', tr).textContent = n == null ? '—' : eur(s);
        op += n > 0 ? n : 0; tot += s;
      }
      $('#op', el).textContent = getal(op); $('#totaal', el).textContent = eur(rond(tot));
    };
    tel.addEventListener('input', reken);
    tel.onsubmit = (ev) => {
      ev.preventDefault();
      const rijen = $$('tbody tr', tel);
      const prijzen = Object.fromEntries(rijen.map((tr) => [tr.dataset.sku, $('[name=prijs]', tr).value]));
      const body = { terug_locatie: tel.terug_locatie.value, regels: rijen.map((tr) => ({ sku: tr.dataset.sku,
        retour: Number($('[name=retour]', tr).value), breuk: Number($('[name=breuk]', tr).value || 0) })) };
      bezig(ev.submitter, async () => {
        await api(`/events/${id}`, { method: 'PATCH', body: { prijzen } });
        await api(`/events/${id}/terugtellen`, { method: 'POST', body });
        meld('Terugtelling geboekt: verbruik afgeboekt, de rest staat weer in het magazijn'); herlaad();
      });
    };
  }

  // --- teruggeteld: prijzen en factuur
  const prijzenLezen = () => Object.fromEntries($$('#prijsForm input[name^="p:"]', el).map((i) => [i.name.slice(2), i.value]));
  if ($('#prijzenOpslaan', el)) $('#prijzenOpslaan', el).onclick = (ev) => bezig(ev.target, async () => {
    await api(`/events/${id}`, { method: 'PATCH', body: { prijzen: prijzenLezen() } }); meld('Prijzen opgeslagen'); herlaad();
  });
  if ($('#factureer', el)) $('#factureer', el).onclick = async () => {
    if (!e.klant_naam) return meld('Vul eerst de klant in bij Gegevens', true);
    await api(`/events/${id}`, { method: 'PATCH', body: { prijzen: prijzenLezen() } });
    const extraRij = () => html`<tr><td><input name="x_oms" placeholder="bv. Glasverhuur, bezorging"></td><td><input name="x_aantal" type="number" min="0" step="1" value="1"></td>
      <td><input name="x_prijs" type="number" step="0.01"></td><td><select name="x_btw"><option value="21">21%</option><option value="9">9%</option><option value="0">0%</option></select></td></tr>`;
    const r = await modal({ titel: `Factuur van ${e.bedrijf_naam} aan ${e.klant_naam}`, knop: 'Factuur maken', breed: true,
      inhoud: html`<p>De verbruikte wijn wordt gefactureerd (${eur(e.totaal)} excl. btw). Extra kosten kun je hieronder toevoegen.</p>
        <div class="tabel"><table class="regels"><thead><tr><th>Extra regel</th><th class="r" style="width:90px">Aantal</th><th class="r" style="width:120px">Prijs</th><th style="width:90px">Btw</th></tr></thead>
        <tbody id="extra">${extraRij()}${extraRij()}</tbody></table></div>`,
      opslaan: async (f) => {
        const extra = $$('#extra tr', f).map((tr) => ({ omschrijving: $('[name=x_oms]', tr).value.trim(), aantal: Number($('[name=x_aantal]', tr).value || 1),
          prijs: Number($('[name=x_prijs]', tr).value || 0), btw_tarief: Number($('[name=x_btw]', tr).value) })).filter((x) => x.omschrijving);
        return api(`/events/${id}/factureren`, { method: 'POST', body: { extra } });
      } });
    if (r) { meld(`Factuur ${r.factuur.nummer} gemaakt`); ga(`factuur/${encodeURIComponent(r.factuur.nummer)}`); }
  };

  // --- gegevens en annuleren
  $('#gegevens', el).onsubmit = (ev) => {
    ev.preventDefault();
    const d = {}; for (const f of ev.target.elements) if (f.name) d[f.name] = f.value;
    bezig(ev.submitter, async () => { await api(`/events/${id}`, { method: 'PATCH', body: d }); meld('Gegevens opgeslagen'); herlaad(); });
  };
  if ($('#annuleer', el)) $('#annuleer', el).onclick = async () => {
    if (!(await bevestig('Event annuleren?', 'De reservering wordt vrijgegeven. Dit kan niet ongedaan worden gemaakt.', 'Annuleren'))) return;
    await api(`/events/${id}/annuleren`, { method: 'POST' }); meld('Event geannuleerd'); herlaad();
  };
}
