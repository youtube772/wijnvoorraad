// Events: plannen (reserveren) → uitgeven (laden) → terugtellen (afsluiten). Wijnen gaan mee naar de wijnvoorraad.
import { html, zet, $, $$, api, gegevens, sessie, eur, getal, tijd, vandaag, leesForm, meld, herlaad, ga, modal, bevestig, bezig, download,
  aantalInvoer, leesAantal, koppelAantallen, zetAantal, inVerpakking, statusTag, periode, wijnNaam } from '../lib.js';

const naamVan = (r) => r.wijn_naam || r.naam || r.wijn_sku;
const isBeheer = () => sessie.ik.rol === 'beheer';

// ---------- Lijst ----------
export async function lijst(el) {
  const tab = sessionStorage.getItem('evtab') || 'open';
  const alle = await api('/events');
  const zicht = alle.filter((e) => (tab === 'open' ? ['gepland', 'uitgegeven'].includes(e.status) : e.status === tab));
  const vd = vandaag();
  zet(el, html`
    <div class="kop"><div><h1>Events</h1><p class="sub">Plan wat er mee moet. Dat wordt gereserveerd. Na afloop tel je terug: wat niet terugkomt is verbruikt.</p></div>
      <div class="acties"><button class="knop" id="export">Exporteren</button>${isBeheer() ? html`<a class="knop primair" href="#event-nieuw">+ Nieuw event</a>` : ''}</div></div>
    <nav class="tabs" aria-label="Status">${[['open', 'Gepland en lopend'], ['afgesloten', 'Afgesloten'], ['geannuleerd', 'Geannuleerd']].map(([k, t]) =>
      html`<a href="#events" data-tab="${k}" ${tab === k ? html`aria-current="page"` : ''}>${t} <span class="klein-tekst">${alle.filter((e) => (k === 'open' ? ['gepland', 'uitgegeven'].includes(e.status) : e.status === k)).length}</span></a>`)}</nav>
    <section class="kaart tabel"><table><thead><tr><th>Event</th><th>Datum</th><th class="verberg-mobiel">Klant / plaats</th><th class="verberg-mobiel">Vanaf</th><th class="r">Regels</th><th>Status</th><th></th></tr></thead><tbody>
      ${zicht.length ? zicht.map((e) => html`<tr class="klik" data-href="#event/${e.id}">
        <td><b>${e.naam}</b>${e.wijn_status === 'fout' ? html` <span class="tag slecht">wijn</span>` : ''}</td><td class="nw">${periode(e)}</td>
        <td class="verberg-mobiel">${[e.klant, e.plaats].filter(Boolean).join(' · ') || '—'}</td><td class="verberg-mobiel">${e.locatie_naam}</td>
        <td class="r">${e.regels}${e.wijnregels ? html` <span class="tag wijn-tag" title="waarvan wijnen">${e.wijnregels} wijn</span>` : ''}</td>
        <td>${statusTag(e.status)} ${e.status === 'uitgegeven' && e.datum_tot < vd ? html`<span class="tag slecht">terugtellen</span>` : ''}</td>
        <td class="r">${e.status === 'gepland' ? html`<a class="knop klein" href="#uitgifte/${e.id}">Uitgeven</a>`
          : e.status === 'uitgegeven' ? html`<a class="knop klein primair" href="#terugtellen/${e.id}">Terugtellen</a>` : ''}</td></tr>`)
        : html`<tr><td colspan="7" class="leeg">Geen events.${isBeheer() && tab === 'open' ? html` <a href="#event-nieuw">Plan een event</a>.` : ''}</td></tr>`}</tbody></table></section>`);
  $$('[data-tab]', el).forEach((a) => (a.onclick = (e) => { e.preventDefault(); sessionStorage.setItem('evtab', a.dataset.tab); herlaad(); }));
  el.addEventListener('click', (e) => { if (e.target.closest('a')) return; const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#export', el).onclick = () => exportModal();
}

async function exportModal() {
  const jaar = vandaag().slice(0, 4);
  await modal({ titel: 'Events exporteren', knop: 'Downloaden',
    inhoud: html`<div class="velden">
      <label class="vol">Wat<select name="wat"><option value="events">Alle regels per event (gepland, mee, retour, verbruikt)</option>
        <option value="verbruik">Verbruik per artikel, opgeteld over afgesloten events</option></select></label>
      <label>Van<input type="date" name="van" value="${jaar}-01-01"></label><label>Tot en met<input type="date" name="tot" value="${vandaag()}"></label></div>
      <p class="klein-tekst">Een CSV-bestand dat direct in Excel opent.</p>`,
    opslaan: async (f) => { const d = leesForm(f); await download(`/export/${d.wat}.csv?van=${d.van || ''}&tot=${d.tot || ''}`); return true; } });
}

// ---------- Nieuw / bewerken ----------
export async function bewerk(el, id) {
  const [ev, locaties, artikelen, wijn] = await Promise.all([id ? api('/events/' + id) : null, gegevens('/locaties'), gegevens('/artikelen'), api('/wijn/status')]);
  if (ev && !['gepland', 'uitgegeven'].includes(ev.status)) { location.hash = '#event/' + id; return; }
  const wijnAan = wijn.actief && wijn.verbonden;
  const [wijnLocaties, bedrijven] = wijnAan ? await Promise.all([api('/wijn/locaties').catch(() => []), wijn.beheer ? api('/wijn/bedrijven').catch(() => []) : []]) : [[], []];
  const standaardBedrijf = ev?.wijn_bedrijf || (wijn.beheer ? bedrijven.find((b) => !b.is_inkoopentiteit)?.code || bedrijven[0]?.code : wijn.bedrijf);
  const actieveLoc = locaties.filter((l) => l.actief);

  // Kiezer: artikelen en wijnen in één lijst
  const artLabel = (a) => `${a.naam} · ${a.code}`;
  const wijnLabel = (w) => `🍷 ${wijnNaam(w)} · ${w.sku}`;
  let wijnen = [];
  let wijnVoorraad = new Map();
  const keuzes = new Map();
  const vulKeuzes = () => {
    keuzes.clear();
    for (const a of artikelen.filter((x) => x.actief)) keuzes.set(artLabel(a), { artikel_id: a.id, a });
    for (const w of wijnen.filter((x) => x.actief !== 0)) keuzes.set(wijnLabel(w), { wijn_sku: w.sku, wijn_naam: wijnNaam(w) });
    zet($('#keuzes', el), [...keuzes.keys()].map((k) => html`<option value="${k}">`));
  };
  const laadWijnen = async (bedrijf) => {
    if (!wijnAan) return;
    try {
      const q = bedrijf ? '?bedrijf=' + encodeURIComponent(bedrijf) : '';
      [wijnen, wijnVoorraad] = await Promise.all([api('/wijn/wijnen' + q), api('/wijn/voorraad' + q).then((v) => new Map(v.map((r) => [r.sku, r])))]);
    } catch (e) { meld(e.message, true); }
  };
  await laadWijnen(standaardBedrijf);

  const rij = (r = {}) => html`<tr data-artikel="${r.artikel_id || ''}" data-wijn="${r.wijn_sku || ''}" data-wijnnaam="${r.wijn_naam || ''}">
    <td><input name="keuze" list="keuzes" placeholder="Typ om te zoeken: artikel of wijn…" value="${r.artikel_id ? artLabel({ naam: r.naam, code: r.code }) : r.wijn_sku ? `🍷 ${r.wijn_naam} · ${r.wijn_sku}` : ''}" aria-label="Artikel of wijn"></td>
    <td style="width:110px"><input name="gepland" type="number" min="0" step="1" inputmode="numeric" value="${r.gepland ?? ''}" aria-label="Aantal"></td>
    <td class="klein-tekst" data-hint></td><td class="r" data-besch></td>
    <td style="width:40px"><button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button></td></tr>`;

  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> › ${ev ? html`<a href="#event/${ev.id}">${ev.naam}</a> ›` : ''}</div>
    <div class="kop"><div><h1>${ev ? 'Event bewerken' : 'Nieuw event'}</h1><p class="sub">Wat je hier plant, wordt gereserveerd. Wijnen worden ook in de wijnvoorraad gereserveerd.</p></div></div>
    <form id="f">
      <section class="kaart inhoud" style="margin-bottom:16px"><div class="velden">
        <label class="vol">Naam van het event<input name="naam" required value="${ev?.naam || ''}" placeholder="bv. Bedrijfsfeest Jansen"></label>
        <label>Van<input type="date" name="datum_van" required value="${ev?.datum_van || vandaag(7)}"></label>
        <label>Tot en met<input type="date" name="datum_tot" value="${ev?.datum_tot || ''}"></label>
        <label>Klant<input name="klant" value="${ev?.klant || ''}"></label>
        <label>Plaats / adres<input name="plaats" value="${ev?.plaats || ''}"></label>
        <label>Contact<input name="contact" value="${ev?.contact || ''}" placeholder="naam, telefoon"></label>
        <label>Uitgifte vanaf<select name="locatie" ${ev?.status === 'uitgegeven' ? 'disabled' : ''}>${actieveLoc.map((l) => html`<option value="${l.code}" ${l.code === ev?.locatie ? 'selected' : ''}>${l.naam}</option>`)}</select></label>
        <label>Terug naar<select name="retour_locatie"><option value="">Zelfde locatie</option>${actieveLoc.map((l) => html`<option value="${l.code}" ${l.code === ev?.retour_locatie ? 'selected' : ''}>${l.naam}</option>`)}</select></label>
        <label class="vol">Opmerking<input name="opmerking" value="${ev?.opmerking || ''}"></label>
      </div>
      ${wijnAan ? html`<h3 style="margin:18px 0 10px">Wijnen <span class="klein-tekst" style="font-weight:400">(uit de wijnvoorraad)</span></h3><div class="velden">
        ${wijn.beheer ? html`<label>Namens<select name="wijn_bedrijf">${bedrijven.map((b) => html`<option value="${b.code}" ${b.code === standaardBedrijf ? 'selected' : ''}>${b.naam}</option>`)}</select></label>` : ''}
        <label>Uit locatie<select name="wijn_locatie"><option value="">Automatisch (waar voorraad is)</option>${wijnLocaties.map((l) => html`<option value="${l.code}" ${l.code === ev?.wijn_locatie ? 'selected' : ''}>${l.naam}</option>`)}</select></label>
        <label>Boeken als<select name="wijn_soort"><option value="verkoop">Verkoop</option><option value="proeverij" ${ev?.wijn_soort === 'proeverij' ? 'selected' : ''}>Proeverij / eigen gebruik</option></select></label>
      </div>` : html`<p class="klein-tekst" style="margin-top:14px">Wijnen toevoegen kan zodra de koppeling met de wijnvoorraad is ingesteld (zie Instellingen).</p>`}
      </section>
      <section class="kaart"><div class="kk"><h2>Wat moet er mee?</h2><span class="klein-tekst" id="beschInfo"></span></div>
        <datalist id="keuzes"></datalist>
        <div class="tabel"><table class="regels"><thead><tr><th>Artikel of wijn</th><th class="r">Aantal</th><th></th><th class="r">Beschikbaar</th><th></th></tr></thead>
          <tbody id="regels">${ev?.regels.length ? ev.regels.map(rij) : rij()}</tbody></table></div>
        <div class="inhoud"><button type="button" class="knop klein" id="plus">+ Regel</button>
          <button type="button" class="knop klein" id="categorie">+ Hele categorie</button></div></section>
      <div class="actiebalk"><span class="sub" id="samen"></span><a class="knop" href="${ev ? '#event/' + ev.id : '#events'}">Annuleren</a><button class="knop primair">${ev ? 'Opslaan' : 'Event aanmaken'}</button></div>
    </form>`);
  vulKeuzes();
  const form = $('#f', el), tbody = $('#regels', el);
  let besch = {};

  // Regel lezen: welk artikel/wijn is gekozen?
  const kies = (tr) => {
    const t = $('[name=keuze]', tr).value.trim();
    const k = keuzes.get(t);
    if (k) { tr.dataset.artikel = k.artikel_id || ''; tr.dataset.wijn = k.wijn_sku || ''; tr.dataset.wijnnaam = k.wijn_naam || ''; }
    else if (!t) { tr.dataset.artikel = ''; tr.dataset.wijn = ''; }
    else if (!(tr.dataset.artikel || tr.dataset.wijn) || !t.endsWith(tr.dataset.wijn || '§')) { tr.dataset.artikel = ''; tr.dataset.wijn = ''; }
  };
  const teken = () => {
    let tekorten = 0, n = 0;
    for (const tr of $$('tr', tbody)) {
      const g = Number($('[name=gepland]', tr).value) || 0;
      const hint = $('[data-hint]', tr), cel = $('[data-besch]', tr);
      if (tr.dataset.artikel) {
        n++;
        const a = artikelen.find((x) => x.id === Number(tr.dataset.artikel));
        const b = besch[a.id];
        hint.textContent = a.per_verpakking > 1 && g >= a.per_verpakking ? inVerpakking(a, g).replace(/^[\d.]+ /, '') : a.eenheid;
        if (!b) { zet(cel, ''); continue; }
        const tekort = g > b.beschikbaar;
        if (tekort) tekorten++;
        zet(cel, html`<span title="${b.conflicten.length ? 'Tegelijk nodig bij: ' + b.conflicten.join(', ') : ''}">${getal(b.beschikbaar)}</span>
          ${tekort ? html`<span class="tag slecht">${getal(g - b.beschikbaar)} tekort</span>` : g > b.op_locatie ? html`<span class="tag let" title="Op de uitgiftelocatie staan er ${b.op_locatie}">${b.op_locatie} op locatie</span>` : ''}`);
      } else if (tr.dataset.wijn) {
        n++;
        hint.textContent = 'fles · wijnvoorraad';
        const w = wijnVoorraad.get(tr.dataset.wijn);
        const eigen = ev && ev.wijn_status === 'ok' ? (ev.regels.find((r) => r.wijn_sku === tr.dataset.wijn)?.meegegeven ?? ev.regels.find((r) => r.wijn_sku === tr.dataset.wijn)?.gepland ?? 0) : 0;
        const vrij = w ? w.beschikbaar + eigen : null;
        if (vrij != null && g > vrij) tekorten++;
        zet(cel, vrij == null ? '' : html`${getal(vrij)} ${g > vrij ? html`<span class="tag slecht">${getal(g - vrij)} tekort</span>` : ''}`);
      } else { hint.textContent = ''; zet(cel, ''); }
    }
    $('#samen', el).textContent = `${n} regel(s)${tekorten ? ` · ${tekorten} met tekort` : ''}`;
  };
  const laadBesch = async () => {
    const d = leesForm(form);
    const q = new URLSearchParams({ van: d.datum_van || vandaag(), tot: d.datum_tot || d.datum_van || vandaag(), locatie: d.locatie || ev?.locatie || '', ...(ev ? { event: ev.id } : {}) });
    besch = await api('/beschikbaarheid?' + q).catch(() => ({}));
    $('#beschInfo', el).textContent = 'Beschikbaar = wat er die dag(en) nog vrij is, rekening houdend met andere events';
    teken();
  };
  tbody.addEventListener('change', (e) => { if (e.target.name === 'keuze') { kies(e.target.closest('tr')); teken(); } });
  tbody.addEventListener('input', (e) => { if (e.target.name === 'keuze') kies(e.target.closest('tr')); teken(); });
  tbody.addEventListener('click', (e) => { if (e.target.dataset.weg !== undefined) { if ($$('tr', tbody).length > 1) e.target.closest('tr').remove(); else $$('input', e.target.closest('tr')).forEach((i) => (i.value = '')); teken(); } });
  $('#plus', el).onclick = () => { tbody.insertAdjacentHTML('beforeend', String(rij())); $$('[name=keuze]', tbody).pop().focus(); };
  $('#categorie', el).onclick = async () => {
    const cats = [...new Set(artikelen.filter((a) => a.actief).map((a) => a.categorie || 'Zonder categorie'))];
    const r = await modal({ titel: 'Hele categorie toevoegen', knop: 'Toevoegen', inhoud: html`<p class="sub" style="margin:0 0 12px">Voegt alle artikelen uit de categorie toe; vul daarna de aantallen in. Regels zonder aantal worden niet opgeslagen.</p>
      <label>Categorie<select name="cat">${cats.map((c) => html`<option>${c}</option>`)}</select></label>`, opslaan: (f) => leesForm(f).cat });
    if (!r) return;
    const al = new Set($$('tr', tbody).map((tr) => tr.dataset.artikel));
    for (const tr of $$('tr', tbody)) if (!tr.dataset.artikel && !tr.dataset.wijn && !$('[name=keuze]', tr).value) tr.remove();
    for (const a of artikelen.filter((x) => x.actief && (x.categorie || 'Zonder categorie') === r && !al.has(String(x.id)))) tbody.insertAdjacentHTML('beforeend', String(rij({ artikel_id: a.id, naam: a.naam, code: a.code })));
    teken();
  };
  for (const n of ['datum_van', 'datum_tot', 'locatie']) form.elements[n].addEventListener('change', laadBesch);
  form.elements.wijn_bedrijf?.addEventListener('change', async (e) => { await laadWijnen(e.target.value); vulKeuzes(); teken(); });
  for (const tr of $$('tr', tbody)) kies(tr);
  await laadBesch();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = leesForm(form);
    const regels = [];
    for (const tr of $$('tr', tbody)) {
      const t = $('[name=keuze]', tr).value.trim(), g = $('[name=gepland]', tr).value;
      if (!t && !g) continue;
      kies(tr);
      if (!tr.dataset.artikel && !tr.dataset.wijn) return meld(`Kies een artikel of wijn uit de lijst: "${t}"`, true);
      if (g === '' || Number(g) <= 0) { if (!ev?.regels.some((r) => String(r.artikel_id) === tr.dataset.artikel && r.meegegeven)) continue; }
      regels.push(tr.dataset.artikel ? { artikel_id: Number(tr.dataset.artikel), gepland: Number(g) || 0 }
        : { wijn_sku: tr.dataset.wijn, wijn_naam: tr.dataset.wijnnaam, gepland: Number(g) || 0 });
    }
    const body = { ...d, datum_tot: d.datum_tot || d.datum_van, retour_locatie: d.retour_locatie || '', wijn_locatie: d.wijn_locatie || '', regels };
    bezig(e.submitter, async () => {
      const r = await api(ev ? '/events/' + ev.id : '/events', { method: ev ? 'PUT' : 'POST', body });
      if (r.wijn_status === 'fout') meld('Opgeslagen, maar de wijnreservering lukte niet: ' + r.wijn_fout, true); else meld('Opgeslagen');
      ga('event/' + r.id);
    });
  });
}

// ---------- Detail ----------
const STAPPEN = [['gepland', 'Gepland'], ['uitgegeven', 'Uitgegeven'], ['afgesloten', 'Teruggeteld']];
function stappen(status) {
  const i = STAPPEN.findIndex(([k]) => k === status);
  if (status === 'geannuleerd') return html`<p><span class="tag">Geannuleerd</span></p>`;
  return html`<ol class="stap">${STAPPEN.map(([k, t], j) => html`<li class="${j < i || status === 'afgesloten' ? 'klaar' : j === i ? 'nu' : ''}"><b>${j < i || status === 'afgesloten' ? '✓' : j + 1}</b>${t}</li>`)}</ol>`;
}
function wijnMelding(ev) {
  if (!ev.regels.some((r) => r.wijn_sku) && !ev.wijn_status) return '';
  if (ev.wijn_status === 'fout') return html`<div class="melding slecht"><span><b>Wijnvoorraad niet bijgewerkt:</b> ${ev.wijn_fout}</span><button class="knop klein" data-actie="wijnsync">Opnieuw proberen</button></div>`;
  if (ev.wijn_status === 'ok') return html`<div class="melding ok"><span>🍷 Wijnvoorraad bijgewerkt ${tijd(ev.wijn_tijd)} · referentie <b>${ev.wijn_referentie}</b>${ev.status === 'afgesloten' ? ': verbruik afgeboekt, rest vrijgegeven' : ev.status === 'geannuleerd' ? ': reservering vrijgegeven' : ': gereserveerd'}</span></div>`;
  return '';
}

export async function detail(el, id) {
  const ev = await api('/events/' + id);
  const s = ev.status, beheer = isBeheer();
  const toonBesch = ['gepland', 'uitgegeven'].includes(s);
  const af = s === 'afgesloten';
  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> ›</div>
    <div class="kop"><div><h1>${ev.naam}</h1><p class="sub">${periode(ev)}${ev.klant ? ' · ' + ev.klant : ''}${ev.plaats ? ' · ' + ev.plaats : ''}</p></div>
      <div class="acties">
        ${s === 'gepland' ? html`<a class="knop primair" href="#uitgifte/${ev.id}">Uitgeven</a>` : ''}
        ${s === 'uitgegeven' ? html`<a class="knop primair" href="#terugtellen/${ev.id}">Terugtellen</a><a class="knop" href="#uitgifte/${ev.id}">Nalevering</a>` : ''}
        ${s === 'gepland' ? html`<a class="knop" href="#terugtellen/${ev.id}" title="Direct terugtellen zonder aparte uitgifte">Terugtellen</a>` : ''}
        ${beheer && toonBesch ? html`<a class="knop" href="#event-bewerk/${ev.id}">Bewerken</a>` : ''}
        <button class="knop" data-actie="print">Paklijst afdrukken</button>
        <button class="knop" data-actie="export">CSV</button>
        ${beheer ? html`<button class="knop" data-actie="kopie">Kopiëren</button>` : ''}
        ${beheer && s === 'gepland' ? html`<button class="knop gevaar" data-actie="annuleer">Annuleren</button>` : ''}
        ${beheer && s === 'geannuleerd' ? html`<button class="knop gevaar" data-actie="weg">Verwijderen</button>` : ''}
      </div></div>
    ${stappen(s)}
    ${wijnMelding(ev)}
    ${ev.totaal.tekorten && toonBesch ? html`<div class="melding slecht"><span><b>${ev.totaal.tekorten} artikel(en) met tekort.</b> Er is niet genoeg vrij op deze dag(en). Bestel bij, verplaats voorraad of pas de planning aan.</span></div>` : ''}
    <div class="raster r3" style="margin-bottom:16px">
      <section class="kaart inhoud"><ul class="lijstje">
        <li><span>Uitgifte vanaf</span><b>${ev.locatie_naam}</b></li><li><span>Terug naar</span><b>${ev.retour_locatie_naam || ev.locatie_naam}</b></li>
        ${ev.contact ? html`<li><span>Contact</span><b>${ev.contact}</b></li>` : ''}</ul></section>
      <section class="kaart inhoud"><ul class="lijstje">
        <li><span>Uitgegeven</span><b>${ev.uitgegeven_op ? tijd(ev.uitgegeven_op) : '—'}</b></li><li><span>Afgesloten</span><b>${ev.afgesloten_op ? tijd(ev.afgesloten_op) : '—'}</b></li>
        ${af ? html`<li><span>Waarde verbruik + breuk</span><b>${eur(ev.totaal.verbruik_waarde)}</b></li>` : ''}</ul></section>
      ${ev.regels.some((r) => r.wijn_sku) || ev.opmerking ? html`<section class="kaart inhoud"><ul class="lijstje">
        ${ev.regels.some((r) => r.wijn_sku) ? html`<li><span>Wijn namens</span><b>${ev.wijn_bedrijf || 'eigen bedrijf'}</b></li><li><span>Wijn boeken als</span><b>${ev.wijn_soort}</b></li>` : ''}
        ${ev.opmerking ? html`<li><span>Opmerking</span><span>${ev.opmerking}</span></li>` : ''}</ul></section>` : ''}
    </div>
    <section class="kaart tabel"><table><thead><tr><th>Artikel</th><th class="r">Gepland</th>
      ${toonBesch ? html`<th class="r geen-print">Beschikbaar</th>` : ''}
      ${s !== 'gepland' ? html`<th class="r">Meegegeven</th>` : ''}
      ${s === 'uitgegeven' || af ? html`<th class="r">Retour</th><th class="r">Breuk</th>` : ''}
      ${af ? html`<th class="r">Verbruikt / kwijt</th><th class="r" title="verbruikt of kwijt, plus breuk">Waarde</th>` : ''}
      <th class="r print-vak-kop">✓</th></tr></thead><tbody>
      ${ev.regels.length ? ev.regels.map((r) => html`<tr>
        <td>${naamVan(r)} ${r.wijn_sku ? html`<span class="tag wijn-tag">wijn</span>` : r.soort === 'retour' ? html`<span class="tag">retour</span>` : ''}
          <div class="klein-tekst">${r.wijn_sku || r.code}${r.opmerking ? ' · ' + r.opmerking : ''}</div></td>
        <td class="r">${r.artikel_id ? inVerpakking(r, r.gepland) : getal(r.gepland)}</td>
        ${toonBesch ? html`<td class="r geen-print">${r.artikel_id ? html`${getal(r.beschikbaar)} ${r.tekort ? html`<span class="tag slecht" title="${r.conflicten?.join(', ')}">${r.tekort} tekort</span>` : ''}` : '—'}</td>` : ''}
        ${s !== 'gepland' ? html`<td class="r">${r.meegegeven ?? '—'}</td>` : ''}
        ${s === 'uitgegeven' || af ? html`<td class="r">${r.retour ?? '—'}</td><td class="r">${r.breuk || '—'}</td>` : ''}
        ${af ? html`<td class="r"><b>${getal(r.verbruikt)}</b> ${r.soort === 'retour' && r.verbruikt ? html`<span class="tag slecht">kwijt</span>` : ''}</td><td class="r">${eur(r.waarde_verbruik)}</td>` : ''}
        <td class="r print-vak-kop"><span class="print-vak"></span></td></tr>`)
        : html`<tr><td colspan="9" class="leeg">Nog niets gepland.${beheer ? html` <a href="#event-bewerk/${ev.id}">Regels toevoegen</a>.` : ''}</td></tr>`}</tbody>
      ${af ? html`<tfoot><tr><td colspan="6">Totaal verbruik, kwijt en breuk</td><td class="r">${eur(ev.totaal.verbruik_waarde)}</td><td></td></tr></tfoot>` : ''}</table></section>`);

  el.addEventListener('click', async (e) => {
    const a = e.target.dataset.actie; if (!a) return;
    if (a === 'print') return window.print();
    if (a === 'export') return bezig(e.target, () => download(`/export/events/${ev.id}.csv`));
    if (a === 'wijnsync') return bezig(e.target, async () => { const r = await api(`/events/${ev.id}/wijn-sync`, { method: 'POST' }); meld(r.wijn_status === 'ok' ? 'Wijnvoorraad bijgewerkt' : r.wijn_fout, r.wijn_status !== 'ok'); herlaad(); });
    if (a === 'annuleer') {
      if (!(await bevestig('Event annuleren', 'De reservering vervalt, ook die van de wijnen. Je kunt het event daarna nog kopiëren.', 'Annuleren'))) return;
      return bezig(e.target, async () => { await api(`/events/${ev.id}/annuleren`, { method: 'POST' }); meld('Geannuleerd'); herlaad(); });
    }
    if (a === 'weg') {
      if (!(await bevestig('Event verwijderen', 'Het event en de regels worden verwijderd.', 'Verwijderen'))) return;
      return bezig(e.target, async () => { await api(`/events/${ev.id}`, { method: 'DELETE' }); meld('Verwijderd'); ga('events'); });
    }
    if (a === 'kopie') {
      const r = await modal({ titel: 'Event kopiëren', knop: 'Kopie maken',
        inhoud: html`<p class="sub" style="margin:0 0 12px">${af ? 'De aantallen worden gebaseerd op wat er bij dit event echt nodig was.' : 'Met dezelfde regels en aantallen.'}</p>
          <div class="velden"><label class="vol">Naam<input name="naam" required value="${ev.naam}"></label>
          <label>Van<input type="date" name="datum_van" required value="${vandaag(7)}"></label><label>Tot en met<input type="date" name="datum_tot"></label></div>`,
        opslaan: (f) => { const d = leesForm(f); return api(`/events/${ev.id}/kopie`, { method: 'POST', body: { ...d, datum_tot: d.datum_tot || d.datum_van } }); } });
      if (r) { meld('Kopie gemaakt'); ga('event-bewerk/' + r.id); }
    }
  });
}

// ---------- Uitgeven (laden) ----------
export async function uitgifte(el, id) {
  const ev = await api('/events/' + id);
  if (!['gepland', 'uitgegeven'].includes(ev.status)) { location.hash = '#event/' + id; return; }
  const nalevering = ev.status === 'uitgegeven';
  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> › <a href="#event/${ev.id}">${ev.naam}</a> ›</div>
    <div class="kop"><div><h1>${nalevering ? 'Nalevering / uitgifte aanpassen' : 'Uitgeven'}</h1>
      <p class="sub">${nalevering ? 'Pas aan wat er in totaal mee is gegaan. Het verschil gaat van' : 'Vul in wat er echt mee gaat. Dat gaat van'} <b>${ev.locatie_naam}</b> af.
        Er moet iets extra mee? Voeg het eerst toe via <a href="#event-bewerk/${ev.id}">Bewerken</a>.</p></div>
      <div class="acties"><button class="knop" id="gepland" type="button">Alles zoals gepland</button><button class="knop" type="button" onclick="window.print()">Afdrukken</button></div></div>
    <form id="f"><section class="kaart tabel"><table class="teltabel"><thead><tr><th>Artikel</th><th class="r">Gepland</th><th class="r">Op ${ev.locatie_naam}</th><th class="r">${nalevering ? 'Totaal meegegeven' : 'Gaat mee'}</th></tr></thead><tbody>
      ${ev.regels.map((r) => html`<tr data-id="${r.id}" data-gepland="${r.gepland}">
        <td>${naamVan(r)} ${r.wijn_sku ? html`<span class="tag wijn-tag">wijn</span>` : ''}<div class="klein-tekst">${r.wijn_sku || r.code}</div></td>
        <td class="r" data-label="Gepland">${getal(r.gepland)}</td>
        <td class="r" data-label="Op locatie">${r.artikel_id ? html`${getal(r.op_locatie)} ${r.op_locatie < (r.meegegeven ?? r.gepland) - (r.meegegeven || 0) ? html`<span class="tag let">te weinig</span>` : ''}` : '—'}</td>
        <td class="invoer" data-label="Mee">${aantalInvoer('m' + r.id, r.artikel_id ? r : { naam: naamVan(r), per_verpakking: 1 }, r.meegegeven ?? r.gepland, { label: 'Meegegeven' })}</td></tr>`)}
      </tbody></table></section>
      <div class="actiebalk"><span class="sub">Wijnen blijven in de wijnvoorraad gereserveerd tot het terugtellen.</span><a class="knop" href="#event/${ev.id}">Annuleren</a><button class="knop primair">${nalevering ? 'Opslaan' : 'Uitgeven'}</button></div></form>`);
  const form = $('#f', el);
  koppelAantallen(form);
  $('#gepland', el).onclick = () => $$('tr[data-id]', form).forEach((tr) => zetAantal($('.aantal', tr), Number(tr.dataset.gepland)));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const regels = $$('tr[data-id]', form).map((tr) => ({ id: Number(tr.dataset.id), meegegeven: leesAantal($('.aantal', tr)) ?? 0 }));
    bezig(e.submitter, async () => {
      const r = await api(`/events/${ev.id}/uitgifte`, { method: 'POST', body: { regels } });
      meld(nalevering ? 'Uitgifte bijgewerkt' : 'Uitgegeven');
      if (r.wijn_status === 'fout') meld('Wijnreservering niet bijgewerkt: ' + r.wijn_fout, true);
      ga('event/' + ev.id);
    });
  });
}

// ---------- Terugtellen ----------
export async function terugtellen(el, id) {
  const [ev, locaties] = await Promise.all([api('/events/' + id), gegevens('/locaties')]);
  if (!['gepland', 'uitgegeven'].includes(ev.status)) { location.hash = '#event/' + id; return; }
  const groepen = [
    { k: 'verbruik', titel: 'Drank en verbruik', uitleg: 'Tel wat er dicht/ongebruikt terugkomt. De rest is verbruikt.', regels: ev.regels.filter((r) => r.artikel_id && r.soort !== 'retour'), knop: 'Lege velden op 0' },
    { k: 'retour', titel: 'Glaswerk en materiaal', uitleg: 'Dit moet allemaal terugkomen. Vul breuk in; wat ontbreekt telt als kwijt.', regels: ev.regels.filter((r) => r.artikel_id && r.soort === 'retour'), knop: 'Alles terug' },
    { k: 'wijn', titel: 'Wijnen', uitleg: 'Tel de dichte flessen die terugkomen. Het verbruik wordt in de wijnvoorraad afgeboekt.', regels: ev.regels.filter((r) => r.wijn_sku), knop: 'Lege velden op 0' },
  ].filter((g) => g.regels.length);
  const rij = (r, g) => html`<tr data-id="${r.id}" data-groep="${g.k}" data-kostprijs="${r.kostprijs ?? ''}" class="${r.retour != null ? 'geteld' : ''}">
    <td>${naamVan(r)}<div class="klein-tekst">${r.wijn_sku || r.code}</div></td>
    <td class="r" data-label="Mee" style="width:100px"><input type="number" name="meegegeven" min="0" step="1" value="${r.meegegeven ?? r.gepland}" data-was="${r.meegegeven ?? ''}" aria-label="Meegegeven ${naamVan(r)}" style="width:84px"></td>
    <td class="invoer" data-label="Retour">${aantalInvoer('r' + r.id, r.artikel_id ? r : { naam: naamVan(r), per_verpakking: 1 }, r.retour, { label: 'Retour' })}</td>
    <td class="r" data-label="Breuk" style="width:90px"><input type="number" name="breuk" min="0" step="1" value="${r.breuk || ''}" aria-label="Breuk ${naamVan(r)}" style="width:72px"></td>
    <td class="r" data-uit data-label="${g.k === 'retour' ? 'Kwijt' : 'Verbruikt'}"></td><td class="r verberg-mobiel" data-waarde></td></tr>`;
  zet(el, html`
    <div class="kruimel"><a href="#events">Events</a> › <a href="#event/${ev.id}">${ev.naam}</a> ›</div>
    <div class="kop"><div><h1>Terugtellen</h1><p class="sub">${ev.naam} · ${periode(ev)}. Tussentijds opslaan kan; zo kunnen meerdere mensen tellen. Met <b>Afsluiten</b> gaat het retour op voorraad en is de rest verbruikt.</p></div>
      <div class="acties"><label style="min-width:220px">Terug naar<select id="retourloc">${locaties.filter((l) => l.actief).map((l) => html`<option value="${l.code}" ${l.code === (ev.retour_locatie || ev.locatie) ? 'selected' : ''}>${l.naam}</option>`)}</select></label></div></div>
    ${ev.status === 'gepland' ? html`<div class="melding let"><span>Dit event is nog niet uitgegeven. Bij afsluiten wordt de uitgifte meteen geboekt met de aantallen bij <b>Mee</b>.</span></div>` : ''}
    <form id="f">
      ${groepen.map((g) => html`<section class="kaart tabel" style="margin-bottom:16px"><div class="kk"><div><h2>${g.titel}</h2><span class="klein-tekst">${g.uitleg}</span></div>
          <button type="button" class="knop klein" data-snel="${g.k}">${g.knop}</button></div>
        <table class="teltabel"><thead><tr><th>${g.k === 'wijn' ? 'Wijn' : 'Artikel'}</th><th class="r">Mee</th><th class="r">Retour</th><th class="r">Breuk</th><th class="r">${g.k === 'retour' ? 'Kwijt' : 'Verbruikt'}</th><th class="r verberg-mobiel">Waarde</th></tr></thead>
        <tbody>${g.regels.map((r) => rij(r, g))}</tbody></table></section>`)}
      ${groepen.length ? '' : html`<div class="kaart leeg">Dit event heeft geen regels.</div>`}
      <div class="actiebalk"><span class="sub" id="samen"></span>
        <button class="knop" type="button" id="opslaan">Tussentijds opslaan</button><button class="knop primair" id="afsluiten">Afsluiten en verwerken</button></div>
    </form>`);
  const form = $('#f', el);
  const lees = (tr) => {
    const mee = Number($('[name=meegegeven]', tr).value) || 0;
    const retour = leesAantal($('.aantal', tr));
    const breuk = Number($('[name=breuk]', tr).value) || 0;
    return { tr, mee, retour, breuk, uit: mee - (retour ?? 0) - breuk };
  };
  const teken = () => {
    let waarde = 0, open = 0, fout = 0, kwijt = 0;
    for (const tr of $$('tr[data-id]', form)) {
      const r = lees(tr);
      tr.classList.toggle('geteld', r.retour != null);
      if (r.retour == null) open++;
      const k = Number(tr.dataset.kostprijs);
      if (r.uit < 0) { fout++; zet($('[data-uit]', tr), html`<span class="tag slecht">${-r.uit} te veel terug</span>`); zet($('[data-waarde]', tr), ''); continue; }
      if (tr.dataset.groep === 'retour' && r.uit && r.retour != null) kwijt += r.uit;
      zet($('[data-uit]', tr), r.retour == null ? html`<span class="klein-tekst">nog tellen</span>` : html`<b class="${tr.dataset.groep === 'retour' && r.uit ? 'neg' : ''}">${getal(r.uit)}</b>`);
      const w = r.retour != null && tr.dataset.kostprijs !== '' ? (r.uit + r.breuk) * k : null;
      if (w != null) waarde += w;
      zet($('[data-waarde]', tr), w == null ? '' : eur(w));
    }
    $('#samen', el).textContent = [open ? `${open} nog te tellen` : 'Alles geteld', kwijt ? `${kwijt} kwijt` : '', `waarde ${eur(waarde)}`, fout ? `${fout} fout` : ''].filter(Boolean).join(' · ');
  };
  koppelAantallen(form, teken);
  form.addEventListener('input', teken);
  form.addEventListener('click', (e) => {
    const g = e.target.dataset.snel; if (!g) return;
    for (const tr of $$(`tr[data-groep="${g}"]`, form)) {
      const r = lees(tr);
      if (g === 'retour') zetAantal($('.aantal', tr), Math.max(0, r.mee - r.breuk));
      else if (r.retour == null) zetAantal($('.aantal', tr), 0);
    }
    teken();
  });
  const regels = () => $$('tr[data-id]', form).map((tr) => {
    const r = lees(tr);
    const meeVeld = $('[name=meegegeven]', tr);
    return { id: Number(tr.dataset.id), retour: r.retour, breuk: r.breuk, ...(meeVeld.value !== meeVeld.dataset.was ? { meegegeven: r.mee } : {}) };
  });
  const body = () => ({ regels: regels(), retour_locatie: $('#retourloc', el).value });
  $('#opslaan', el).onclick = (e) => bezig(e.target, async () => { await api(`/events/${ev.id}/terugtellen`, { method: 'POST', body: body() }); meld('Tussentijds opgeslagen'); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rs = $$('tr[data-id]', form).map(lees);
    if (rs.some((r) => r.uit < 0)) return meld('Er is meer terug dan meegegeven. Pas het aantal bij Mee aan.', true);
    const open = rs.filter((r) => r.retour == null).length;
    const wijnUit = rs.filter((r) => r.tr.dataset.groep === 'wijn').reduce((n, r) => n + r.uit + r.breuk, 0);
    const ok = await bevestig('Event afsluiten',
      [open ? `${open} regel(s) zijn niet geteld; daarvan komt niets terug (alles verbruikt of kwijt).` : 'Alles is geteld.',
        wijnUit ? `${wijnUit} fles(sen) wijn worden in de wijnvoorraad afgeboekt.` : '',
        'Dit kun je daarna niet meer wijzigen; een fout herstel je met een correctie bij Voorraad.'].filter(Boolean).join(' '), 'Afsluiten');
    if (!ok) return;
    bezig(e.submitter, async () => {
      const r = await api(`/events/${ev.id}/afsluiten`, { method: 'POST', body: body() });
      meld('Event afgesloten en verwerkt');
      if (r.wijn_status === 'fout') meld('Wijnvoorraad niet bijgewerkt: ' + r.wijn_fout + ' (probeer het opnieuw vanaf het event)', true);
      ga('event/' + ev.id);
    });
  });
  teken();
}
