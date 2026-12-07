// Artikelen: alles behalve wijn (die staat in de wijnvoorraad). Drank is "verbruik", glaswerk en materiaal is "retour".
import { html, zet, $, api, gegevens, sessie, eur, getal, datum, tijd, leesForm, meld, herlaad, modal, statusTag, TYPE_LABEL, inVerpakking } from '../lib.js';

export async function lijst(el) {
  const beheer = sessie.ik.rol === 'beheer';
  const artikelen = await api('/artikelen');
  zet(el, html`
    <div class="kop"><div><h1>Artikelen</h1><p class="sub">Drank, glaswerk en materiaal. Wijnen beheer je in de wijnvoorraad; die kun je wel op een event zetten.</p></div>
      <div class="acties">${beheer ? html`<button class="knop primair" id="nieuw">+ Nieuw artikel</button>` : ''}</div></div>
    <div class="zoekbalk"><input type="search" id="zoek" placeholder="Zoek artikel…" aria-label="Zoek artikel"></div>
    <section class="kaart tabel"><table><thead><tr><th>Artikel</th><th>Categorie</th><th>Soort</th><th>Eenheid</th><th class="r">Kostprijs</th><th class="r">Minimum</th></tr></thead>
      <tbody id="rijen"></tbody></table></section>`);
  const teken = () => {
    const q = $('#zoek', el).value.toLowerCase();
    const zicht = artikelen.filter((a) => `${a.naam} ${a.code} ${a.categorie || ''}`.toLowerCase().includes(q));
    zet($('#rijen', el), zicht.length ? zicht.map((a) => html`<tr class="klik" data-href="#artikel/${a.id}" style="${a.actief ? '' : 'opacity:.55'}">
      <td>${a.naam}<div class="klein-tekst">${a.code}${a.actief ? '' : ' · niet actief'}</div></td><td>${a.categorie || '—'}</td>
      <td>${a.soort === 'retour' ? html`<span class="tag">retour</span>` : html`<span class="tag ok">verbruik</span>`}</td>
      <td>${a.eenheid}${a.per_verpakking > 1 ? ` (${a.per_verpakking} per ${a.verpakking || 'verpakking'})` : ''}</td>
      <td class="r">${eur(a.kostprijs)}</td><td class="r">${a.minimum || '—'}</td></tr>`)
      : html`<tr><td colspan="6" class="leeg">Nog geen artikelen.${beheer ? ' Klik op + Nieuw artikel.' : ''}</td></tr>`);
  };
  $('#zoek', el).addEventListener('input', teken);
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#nieuw', el)?.addEventListener('click', async () => { const a = await artikelModal(); if (a) location.hash = '#artikel/' + a.id; });
  teken();
}

export async function artikelModal(a = null) {
  const cats = await gegevens('/categorieen', true);
  const r = await modal({ titel: a ? `${a.naam} bewerken` : 'Nieuw artikel', breed: true,
    inhoud: html`<datalist id="cats">${['Bier', 'Fris', 'Sterk', 'Glaswerk', 'Materiaal', ...cats].filter((c, i, l) => l.indexOf(c) === i).map((c) => html`<option value="${c}">`)}</datalist>
      <div class="velden">
        <label class="vol">Naam<input name="naam" required value="${a?.naam || ''}" placeholder="bv. Heineken fust 20L"></label>
        ${a ? '' : html`<label>Code <small>(leeg = automatisch)</small><input name="code" placeholder="bv. HEINEKEN-FUST-20L"></label>`}
        <label>Categorie<input name="categorie" list="cats" value="${a?.categorie || ''}"></label>
        <label>Soort<select name="soort"><option value="verbruik">Verbruik: wat niet terugkomt is op (drank)</option>
          <option value="retour" ${a?.soort === 'retour' ? 'selected' : ''}>Retour: moet terugkomen (glazen, meubilair)</option></select></label>
        <label>Eenheid<input name="eenheid" value="${a?.eenheid || 'stuk'}" placeholder="fles, fust, glas, stuk"></label>
        <label>Verpakking <small>(om te tellen)</small><input name="verpakking" value="${a?.verpakking || ''}" placeholder="krat, doos, rek"></label>
        <label>Stuks per verpakking<input name="per_verpakking" type="number" min="1" step="1" value="${a?.per_verpakking || 1}"></label>
        <label>Kostprijs per eenheid <small>(excl. btw)</small><input name="kostprijs" type="number" min="0" step="0.01" value="${a?.kostprijs ?? ''}"></label>
        <label>Minimum voorraad<input name="minimum" type="number" min="0" step="1" value="${a?.minimum || 0}"></label>
        <label>EAN<input name="ean" value="${a?.ean || ''}"></label>
        <label class="vol">Opmerking<input name="opmerking" value="${a?.opmerking || ''}"></label>
        ${a ? html`<label class="check vol"><input type="checkbox" name="actief" ${a.actief ? 'checked' : ''}> Actief (uit = verborgen bij tellen en plannen)</label>` : ''}
      </div>`,
    opslaan: (f) => {
      const d = leesForm(f);
      for (const k of ['categorie', 'verpakking', 'ean', 'opmerking', 'kostprijs']) if (a && d[k] === undefined) d[k] = '';
      return a ? api('/artikelen/' + a.id, { method: 'PATCH', body: d }) : api('/artikelen', { method: 'POST', body: d });
    } });
  if (r) meld(a ? 'Opgeslagen' : `Artikel ${r.naam} toegevoegd`);
  return r;
}

export async function detail(el, id) {
  const beheer = sessie.ik.rol === 'beheer';
  const [a, locaties] = await Promise.all([api('/artikelen/' + id), gegevens('/locaties')]);
  zet(el, html`
    <div class="kruimel"><a href="#artikelen">Artikelen</a> ›</div>
    <div class="kop"><div><h1>${a.naam}</h1><p class="sub">${a.code} · ${a.categorie || 'geen categorie'} · ${a.soort === 'retour' ? 'retour (moet terugkomen)' : 'verbruik'} ·
      ${a.eenheid}${a.per_verpakking > 1 ? `, ${a.per_verpakking} per ${a.verpakking || 'verpakking'}` : ''}</p></div>
      <div class="acties">${beheer ? html`<button class="knop" id="bewerk">Bewerken</button>` : ''}</div></div>
    <div class="tegels">
      <div class="tegel"><b>${getal(a.in_voorraad)}</b><span>op de locaties</span></div>
      <div class="tegel ${a.op_event ? 'let' : ''}"><b>${getal(a.op_event)}</b><span>nu op een event</span></div>
      <div class="tegel"><b>${getal(a.gereserveerd)}</b><span>gereserveerd</span></div>
      <div class="tegel ${a.tekort ? 'slecht' : a.onder_minimum ? 'let' : ''}"><b>${getal(a.vrij)}</b><span>vrij${a.minimum ? ` (minimum ${a.minimum})` : ''}</span></div>
      ${beheer ? html`<div class="tegel"><b>${eur(a.waarde)}</b><span>waarde à ${eur(a.kostprijs)}</span></div>` : ''}
    </div>
    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Per locatie</h2></div><div class="inhoud"><ul class="lijstje">
        ${locaties.filter((l) => l.actief || a.per_locatie[l.code]).map((l) => html`<li><span>${l.naam}</span><b>${inVerpakking(a, a.per_locatie[l.code] || 0)}</b></li>`)}</ul></div></section>
      <section class="kaart"><div class="kk"><h2>Events</h2></div><div class="tabel"><table><thead><tr><th>Event</th><th>Status</th><th class="r">Gepland</th><th class="r">Mee</th><th class="r">Retour</th></tr></thead><tbody>
        ${a.events.length ? a.events.map((e) => html`<tr class="klik" data-href="#event/${e.id}"><td>${e.naam}<div class="klein-tekst">${datum(e.datum_van)}</div></td><td>${statusTag(e.status)}</td>
          <td class="r">${getal(e.gepland)}</td><td class="r">${e.meegegeven ?? '—'}</td><td class="r">${e.retour ?? '—'}</td></tr>`)
          : html`<tr><td colspan="5" class="leeg">Nog op geen enkel event.</td></tr>`}</tbody></table></div></section>
    </div>
    <section class="kaart tabel" style="margin-top:16px"><div class="kk"><h2>Bewegingen</h2></div><table><thead><tr><th>Wanneer</th><th>Soort</th><th>Locatie</th><th class="r">Aantal</th><th>Toelichting</th></tr></thead><tbody>
      ${a.mutaties.length ? a.mutaties.map((m) => html`<tr><td class="nw">${tijd(m.tijd)}</td><td>${TYPE_LABEL[m.type] || m.type}</td><td>${m.locatie}</td>
        <td class="r ${m.aantal < 0 ? 'neg' : 'pos'}">${m.aantal > 0 ? '+' : ''}${getal(m.aantal)}</td>
        <td class="klein-tekst">${m.event_id ? html`<a href="#event/${m.event_id}">${m.event}</a>` : m.telling_id ? html`<a href="#telling/${m.telling_id}">Telling ${m.telling_id}</a>` : ''} ${m.referentie && !m.event_id ? m.referentie : ''} ${m.opmerking && !m.event_id ? m.opmerking : ''}</td></tr>`)
        : html`<tr><td colspan="5" class="leeg">Nog geen bewegingen.</td></tr>`}</tbody></table></section>`);
  $('#bewerk', el)?.addEventListener('click', async () => { if (await artikelModal(a)) herlaad(); });
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
}
