// Facturen: overzicht, nieuwe factuur met live totalen, factuurdetail met boekhouding, doorbelasting.
import { html, zet, $, $$, api, gegevens, sessie, eur, datum, vandaag, wijnNaam, leesForm, bezig, meld, ga, herlaad, modal, wijnOpties, skuUit, rond, esc } from '../lib.js';

const STATUS = { open: 'tag let', betaald: 'tag ok', gecrediteerd: 'tag', concept: 'tag' };
const PAKKET = { snelstart: 'SnelStart', twinfield: 'Twinfield' };

function boekhoudTag(tekst) {
  if (!tekst) return html`<span class="tag let">nog niet</span>`;
  return tekst.split(', ').map((d) => { const [b, st] = d.split(':');
    return html`<span class="${st === 'fout' ? 'tag slecht' : 'tag ok'}" title="${b}">${b} ${st}</span> `; });
}

export async function lijst(el) {
  const f = await api('/facturen');
  const admin = sessie.ik.admin;
  zet(el, html`
    <div class="kop"><div><h1>Facturen</h1><p class="sub">Klantfacturen en doorbelastingen, met doorzet naar SnelStart (Vinonair) en Twinfield (Bevco).</p></div>
      <div class="acties">${admin ? html`<button class="knop" id="doorbelasten">Doorbelasten</button>` : ''}
        <button class="knop" id="csv">CSV voor boekhouder</button><a class="knop primair" href="#factuur-nieuw">+ Factuur</a></div></div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek op nummer of klant…" aria-label="Zoeken">
      <select id="status" aria-label="Status"><option value="">Alle statussen</option><option value="open">Open</option><option value="te-laat">Te laat</option><option value="betaald">Betaald</option><option value="gecrediteerd">Gecrediteerd</option></select>
      <select id="bk" aria-label="Boekhouding"><option value="">Boekhouding: alle</option><option value="nee">Nog niet geboekt</option><option value="fout">Met fout</option></select>
      ${admin ? html`<select id="van" aria-label="Bedrijf"><option value="">Alle bedrijven</option>${[...new Set(f.map((x) => x.bedrijf))].map((b) => html`<option>${b}</option>`)}</select>` : ''}
    </div>
    <section class="kaart tabel"><table><thead><tr><th>Nummer</th><th>Van</th><th>Aan</th><th>Datum</th><th>Vervalt</th><th class="r">Incl. btw</th><th>Status</th><th>Boekhouding</th></tr></thead>
      <tbody id="rijen"></tbody></table></section>`);
  const teken = () => {
    const q = $('#zoek', el).value.toLowerCase(), st = $('#status', el).value, bk = $('#bk', el).value, van = $('#van', el)?.value;
    const zicht = f.filter((x) => (x.nummer + ' ' + x.klant_naam).toLowerCase().includes(q) && (!van || x.bedrijf === van)
      && (!st || (st === 'te-laat' ? x.status === 'open' && x.vervaldatum < vandaag() : x.status === st))
      && (!bk || (bk === 'nee' ? !x.boekhouding : (x.boekhouding || '').includes('fout'))));
    zet($('#rijen', el), zicht.length ? zicht.map((x) => html`<tr class="klik" data-href="#factuur/${encodeURIComponent(x.nummer)}">
      <td class="nw"><b>${x.nummer}</b>${x.soort === 'intercompany' ? html` <span class="tag">doorbelasting</span>` : ''}</td><td>${x.bedrijf}</td><td>${x.klant_naam}</td>
      <td class="nw">${datum(x.datum)}</td><td class="nw" style="${x.status === 'open' && x.vervaldatum < vandaag() ? 'color:var(--bad)' : ''}">${datum(x.vervaldatum)}</td>
      <td class="r">${eur(x.totaal_incl)}</td><td><span class="${STATUS[x.status]}">${x.status}</span></td><td>${boekhoudTag(x.boekhouding)}</td></tr>`)
      : html`<tr><td colspan="8" class="leeg">Geen facturen gevonden. <a href="#factuur-nieuw">Nieuwe factuur maken</a></td></tr>`);
  };
  $$('.zoekbalk input,.zoekbalk select', el).forEach((i) => i.addEventListener('input', teken));
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#doorbelasten', el)?.addEventListener('click', doorbelasten);
  $('#csv', el).onclick = () => csvModal();
  teken();
}

function maandBereik(offset) {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + offset);
  const eind = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const f = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  return [f(d), f(eind)];
}

async function doorbelasten() {
  const bedrijven = (await gegevens('/bedrijven')).filter((b) => !b.is_inkoopentiteit);
  const inkoper = (await gegevens('/bedrijven')).find((b) => b.is_inkoopentiteit);
  const [van, tot] = maandBereik(-1);
  const r = await modal({ titel: 'Doorbelasten', knop: 'Factuur maken',
    inhoud: html`<p class="sub" style="margin:0 0 14px">${inkoper?.naam || 'De inkoper'} factureert een bedrijf voor alle flessen die het in de periode heeft verkocht, gebruikt of gebroken, tegen het interne tarief. Al doorbelaste flessen tellen niet opnieuw mee.</p>
      <div class="velden"><label class="vol">Bedrijf<select name="bedrijf_code">${bedrijven.map((b) => html`<option value="${b.code}">${b.naam}</option>`)}</select></label>
        <label>Van<input type="date" name="van" value="${van}" required></label><label>Tot en met<input type="date" name="tot" value="${tot}" required></label>
        <div class="vol stappen"><button type="button" class="knop klein" data-m="-1">Vorige maand</button><button type="button" class="knop klein" data-m="0">Deze maand</button></div></div>`,
    opslaan: (f) => api('/intercompany', { method: 'POST', body: leesForm(f) }) });
  if (r) { meld(`Doorbelasting ${r.nummer} gemaakt`); ga(`factuur/${encodeURIComponent(r.nummer)}`); }
}
document.addEventListener('click', (e) => { // periodeknoppen in de doorbelast-modal
  const m = e.target.dataset?.m; if (m === undefined) return;
  const [van, tot] = maandBereik(Number(m)); const f = $('#modalForm'); f.van.value = van; f.tot.value = tot;
});

async function csvModal() {
  const [van, tot] = maandBereik(-1);
  const bedrijven = sessie.ik.admin ? await gegevens('/bedrijven') : [];
  await modal({ titel: 'CSV voor de boekhouder', knop: 'Downloaden',
    inhoud: html`<div class="velden">${sessie.ik.admin ? html`<label class="vol">Bedrijf<select name="bedrijf">${bedrijven.map((b) => html`<option value="${b.code}">${b.naam}</option>`)}</select></label>` : ''}
      <label>Van<input type="date" name="van" value="${van}"></label><label>Tot en met<input type="date" name="tot" value="${tot}"></label></div>`,
    opslaan: async (f) => {
      const d = leesForm(f);
      const r = await fetch(`/api/boekhouding/export.csv?van=${d.van}&tot=${d.tot}`, { headers: { Authorization: 'Bearer ' + sessie.key, ...(d.bedrijf ? { 'X-Bedrijf': d.bedrijf } : {}) } });
      if (!r.ok) throw new Error('Export mislukt');
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: `facturen-${d.bedrijf || sessie.ik.code}-${d.van}-${d.tot}.csv` });
      document.body.append(a); a.click(); a.remove(); return true;
    } });
}

export async function nieuw(el) {
  const admin = sessie.ik.admin;
  const [wijnen, bedrijven, locaties] = await Promise.all([gegevens('/wijnen', true), admin ? gegevens('/bedrijven') : [], gegevens('/locaties')]);
  let namens = sessionStorage.getItem('wvnamens') || sessie.ik.code;
  // Prijzen en klanten zijn per bedrijf; haal ze op voor het gekozen bedrijf
  let prijzen = new Map(), klanten = [];
  const laadBedrijf = async () => {
    const opt = admin ? { bedrijf: namens } : {};
    const [w, k] = await Promise.all([api('/wijnen', opt), api('/klanten', opt)]);
    prijzen = new Map(w.map((x) => [x.sku, x.verkoopprijs])); klanten = k;
    zet($('#klantenlijst', el), klanten.map((c) => html`<option value="${c.naam}">`));
  };
  const btwVan = new Map(wijnen.map((w) => [w.sku, w.btw_tarief]));
  const rij = () => html`<tr><td><input name="wijn" list="f-wijnen" placeholder="Wijn zoeken of vrije omschrijving…" required></td>
    <td><input name="aantal" type="number" min="1" step="1" value="1" required></td>
    <td><input name="prijs" type="number" min="0" step="0.01" required></td>
    <td><select name="btw">${[21, 9, 0].map((t) => html`<option value="${t}">${t}%</option>`)}</select></td>
    <td class="r" data-sub>—</td><td><button type="button" class="icoon" data-weg aria-label="Regel verwijderen">✕</button></td></tr>`;

  zet(el, html`
    <div class="kruimel"><a href="#facturen">Facturen</a> ›</div>
    <div class="kop"><h1>Nieuwe factuur</h1></div>
    <form class="kaart inhoud" id="f">${wijnOpties(wijnen, 'f-wijnen')}<datalist id="klantenlijst"></datalist>
      <div class="groep"><h3>Van en aan</h3><div class="velden">
        ${admin ? html`<label>Factuur van<select name="namens">${bedrijven.map((b) => html`<option value="${b.code}" ${b.code === namens ? 'selected' : ''}>${b.naam}</option>`)}</select></label>` : ''}
        <label>Klant *<input name="klant_naam" list="klantenlijst" required autocomplete="off" placeholder="Naam of bedrijfsnaam"></label>
        <label>Btw-nummer klant<input name="klant_btw"></label>
        <label>Debiteurcode <small>(Twinfield)</small><input name="klant_code"></label>
        <label class="vol">Adres<textarea name="klant_adres" rows="2" placeholder="Straat en huisnummer&#10;Postcode en plaats"></textarea></label>
      </div></div>
      <div class="groep"><h3>Regels</h3>
        <div class="tabel"><table class="regels"><thead><tr><th>Omschrijving</th><th class="r" style="width:90px">Aantal</th><th class="r" style="width:130px">Prijs excl.</th><th style="width:90px">Btw</th><th class="r" style="width:110px">Bedrag</th><th style="width:40px"></th></tr></thead>
          <tbody id="regels">${rij()}</tbody></table></div>
        <button type="button" class="knop klein" id="plus" style="margin-top:8px">+ Regel</button>
        <p class="klein-tekst">Kies een wijn uit de lijst: de prijs komt uit de prijslijst van het bedrijf. Of typ een vrije omschrijving (bv. bezorgkosten).</p>
        <div class="totaal"><span>Subtotaal</span><span id="t-excl">${eur(0)}</span><span>Btw</span><span id="t-btw">${eur(0)}</span><span class="groot">Totaal</span><span class="groot" id="t-incl">${eur(0)}</span></div>
      </div>
      <div class="groep"><h3>Details</h3><div class="velden">
        <label>Factuurdatum<input name="datum" type="date" value="${vandaag()}"></label>
        <label>Betaaltermijn<select name="betaaltermijn">${[14, 30, 7, 0].map((d) => html`<option value="${d}">${d ? d + ' dagen' : 'direct'}</option>`)}</select></label>
        <label>Referentie <small>(bv. ordernummer klant)</small><input name="referentie"></label>
        <label class="check" style="align-self:end"><input type="checkbox" name="voorraad_afboeken" checked> Wijnen van voorraad afboeken</label>
        <label>Van locatie<select name="locatie"><option value="">Automatisch (eerst eigen voorraad)</option>${locaties.map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
      </div></div>
      <div class="formvoet"><a class="knop" href="#facturen">Annuleren</a><button class="knop primair">Factuur maken</button></div></form>`);

  const form = $('#f', el), regels = $('#regels', el);
  await laadBedrijf();
  const reken = () => {
    let excl = 0, btw = 0;
    for (const tr of $$('tr', regels)) {
      const n = Number($('[name=aantal]', tr).value) * Number($('[name=prijs]', tr).value);
      $('[data-sub]', tr).textContent = n ? eur(n) : '—';
      excl += n || 0; btw += (n || 0) * Number($('[name=btw]', tr).value) / 100;
    }
    $('#t-excl', el).textContent = eur(rond(excl)); $('#t-btw', el).textContent = eur(rond(btw)); $('#t-incl', el).textContent = eur(rond(excl) + rond(btw));
  };
  form.addEventListener('input', reken);
  form.addEventListener('change', async (e) => {
    if (e.target.name === 'wijn') { // prijs en btw van de wijn invullen
      const tr = e.target.closest('tr'), sku = skuUit(e.target.value);
      if (btwVan.has(sku)) { $('[name=btw]', tr).value = btwVan.get(sku); if (prijzen.get(sku) != null) $('[name=prijs]', tr).value = prijzen.get(sku); reken(); }
    }
    if (e.target.name === 'klant_naam') { // klantgegevens van een eerdere factuur overnemen
      const k = klanten.find((c) => c.naam.toLowerCase() === e.target.value.toLowerCase());
      if (k) for (const [veld, w] of [['klant_adres', k.adres], ['klant_btw', k.btw], ['klant_code', k.code]]) if (!form[veld].value && w) form[veld].value = w;
    }
    if (e.target.name === 'namens') { namens = e.target.value; sessionStorage.setItem('wvnamens', namens); await laadBedrijf(); meld('Prijzen en klanten van ' + e.target.selectedOptions[0].text + ' geladen'); }
    if (e.target.name === 'voorraad_afboeken') form.locatie.disabled = !e.target.checked;
  });
  $('#plus', el).onclick = () => { regels.insertAdjacentHTML('beforeend', String(rij())); $$('[name=wijn]', regels).pop().focus(); };
  regels.onclick = (e) => { if (e.target.dataset.weg !== undefined && $$('tr', regels).length > 1) { e.target.closest('tr').remove(); reken(); } };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d = leesForm(form);
    const lijst = $$('tr', regels).map((tr) => {
      const tekst = $('[name=wijn]', tr).value, sku = skuUit(tekst);
      const r = { aantal: Number($('[name=aantal]', tr).value), prijs: Number($('[name=prijs]', tr).value), btw_tarief: Number($('[name=btw]', tr).value) };
      return btwVan.has(sku) ? { ...r, sku } : { ...r, omschrijving: tekst };
    });
    bezig(e.submitter, async () => {
      const f = await api('/facturen', { method: 'POST', bedrijf: admin ? namens : undefined, body: {
        klant_naam: d.klant_naam, klant_adres: d.klant_adres, klant_btw: d.klant_btw, klant_code: d.klant_code,
        datum: d.datum, betaaltermijn: Number(d.betaaltermijn), referentie: d.referentie,
        voorraad_afboeken: !!d.voorraad_afboeken, locatie: d.locatie, regels: lijst } });
      meld(`Factuur ${f.nummer} gemaakt`); ga(`factuur/${encodeURIComponent(f.nummer)}`);
    });
  });
}

export async function detail(el, nummer) {
  const [f, bk] = await Promise.all([api(`/facturen/${encodeURIComponent(nummer)}`), api(`/facturen/${encodeURIComponent(nummer)}/boekhouding`)]);
  const eigen = sessie.ik.admin || f.bedrijf_id === sessie.ik.id;
  // Factuur ophalen met de sleutel in de header (niet in de URL) en tonen als blob
  const r = await fetch(`/api/facturen/${encodeURIComponent(f.nummer)}/html`, { headers: { Authorization: 'Bearer ' + sessie.key } });
  const pdf = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }));
  zet(el, html`
    <div class="kruimel"><a href="#facturen">Facturen</a> › ${f.nummer}</div>
    <div class="kop"><div><h1>${f.soort === 'intercompany' ? 'Doorbelasting' : 'Factuur'} ${f.nummer}</h1>
      <p class="sub">${f.bedrijf_naam} → ${f.klant_naam} · ${datum(f.datum)} · <span class="${STATUS[f.status]}">${f.status}</span></p></div>
      <div class="acties"><a class="knop" href="${pdf}" target="_blank" rel="noopener">Openen / PDF</a>
        ${eigen && f.status === 'open' ? html`<button class="knop primair" data-status="betaald">Markeer betaald</button>` : ''}
        ${eigen && f.status === 'betaald' ? html`<button class="knop" data-status="open">Terug naar open</button>` : ''}
        ${eigen && f.status !== 'gecrediteerd' ? html`<button class="knop gevaar" data-status="gecrediteerd">Crediteren</button>` : ''}</div></div>

    <div class="tegels">
      <div class="tegel"><b>${eur(f.totaal_incl)}</b><span>totaal incl. btw</span></div>
      <div class="tegel"><b>${eur(f.totaal_excl)}</b><span>excl. btw · btw ${eur(f.totaal_btw)}</span></div>
      <div class="tegel ${f.status === 'open' && f.vervaldatum < vandaag() ? 'slecht' : ''}"><b>${datum(f.vervaldatum)}</b><span>vervaldatum</span></div>
    </div>

    <section class="kaart" style="margin-bottom:16px"><div class="kk"><h2>Boekhouding</h2></div>
      <div class="tabel"><table><thead><tr><th>Bedrijf</th><th>Boeking</th><th>Pakket</th><th>Status</th><th></th></tr></thead><tbody>
      ${bk.map((b, i) => html`<tr><td>${b.bedrijf}</td><td>${b.richting}</td><td>${PAKKET[b.pakket] || 'geen pakket ingesteld'}</td>
        <td>${b.status ? html`<span class="${b.status.status === 'fout' ? 'tag slecht' : 'tag ok'}">${b.status.status}</span>
          ${b.status.fout ? html`<div class="klein-tekst fout">${b.status.fout}</div>` : ''}${b.status.extern_id ? html`<div class="klein-tekst">ref ${b.status.extern_id}</div>` : ''}`
          : b.fout ? html`<span class="tag slecht">niet klaar</span><div class="klein-tekst fout">${b.fout}</div>` : html`<span class="tag let">nog niet geboekt</span>`}</td>
        <td class="nw"><button class="knop klein" data-voorbeeld="${i}">Voorbeeld</button>
          ${!b.status || b.status.status === 'fout' ? html`<button class="knop klein" data-handmatig="${b.bedrijf}">Handmatig geboekt</button>` : ''}</td></tr>`)}
      </tbody></table></div>
      ${bk.some((b) => b.pakket && (!b.status || b.status.status === 'fout')) ? html`<div class="inhoud"><button class="knop primair" id="boek">Naar boekhouding sturen</button></div>` : ''}
    </section>

    <iframe class="factuur" src="${pdf}" title="Factuur ${f.nummer}"></iframe>`);

  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.dataset.status) {
      if (t.dataset.status === 'gecrediteerd' && !(await modal({ titel: 'Factuur crediteren?', knop: 'Crediteren', opslaan: () => true,
        inhoud: html`<p>De factuur krijgt de status gecrediteerd. Maak in de boekhouding een creditnota aan; de voorraad wordt niet automatisch teruggeboekt (doe dat met een correctie als de flessen terugkomen).</p>` }))) return;
      bezig(t, async () => { await api(`/facturen/${encodeURIComponent(f.nummer)}/status`, { method: 'PATCH', body: { status: t.dataset.status } }); meld('Status bijgewerkt'); herlaad(); });
    }
    if (t.dataset.voorbeeld !== undefined) {
      const b = bk[Number(t.dataset.voorbeeld)];
      modal({ titel: `Voorbeeld ${PAKKET[b.pakket] || ''} · ${b.bedrijf} ${b.richting}`, breed: true,
        inhoud: html`${b.fout ? html`<p class="fout">${b.fout}</p>` : ''}<pre class="code">${b.verzoek?.xml || JSON.stringify(b.verzoek?.body ?? b.journaalpost, null, 2)}</pre>` });
    }
    if (t.dataset.handmatig) {
      if (!(await modal({ titel: 'Handmatig geboekt?', knop: 'Ja, markeer', opslaan: () => true, inhoud: html`<p>Markeer deze factuur voor ${t.dataset.handmatig} als handmatig in de boekhouding ingevoerd. Hij wordt dan niet meer automatisch verstuurd.</p>` }))) return;
      bezig(t, async () => { await api(`/facturen/${encodeURIComponent(f.nummer)}/boekhouding/handmatig`, { method: 'POST', bedrijf: sessie.ik.admin ? t.dataset.handmatig : undefined }); herlaad(); });
    }
    if (t.id === 'boek') {
      bezig(t, async () => {
        const r = await api(`/facturen/${encodeURIComponent(f.nummer)}/boekhouding`, { method: 'POST' });
        const fouten = r.filter((x) => x.status === 'fout');
        meld(fouten.length ? `Niet gelukt: ${fouten.map((x) => x.bedrijf + ': ' + x.fout).join(' | ')}` : 'In de boekhouding gezet', fouten.length > 0);
        herlaad();
      });
    }
  });
}
