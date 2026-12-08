// Instellingen: locaties (en hun koppeling met de wijnvoorraad), de wijnkoppeling, exports en back-up.
import { html, zet, $, $$, api, leesForm, meld, herlaad, modal, bezig, download, vandaag } from '../lib.js';

export default async function instellingen(el) {
  const [locaties, wijn] = await Promise.all([api('/locaties'), api('/wijn/status')]);
  const wijnLocaties = wijn.verbonden ? await api('/wijn/locaties').catch(() => []) : [];
  const wijnLocNaam = Object.fromEntries(wijnLocaties.map((l) => [l.code, l.naam]));
  const jaar = vandaag().slice(0, 4);
  zet(el, html`
    <div class="kop"><div><h1>Instellingen</h1><p class="sub">Locaties, de koppeling met de wijnvoorraad, exports en back-up.</p></div>
      <div class="acties"><button class="knop" id="backup">Back-up downloaden</button></div></div>
    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Locaties</h2><button class="knop klein" id="nieuweLoc">+ Locatie</button></div>
        <div class="tabel"><table><thead><tr><th>Locatie</th><th>Wijnvoorraad</th><th></th></tr></thead><tbody>
          ${locaties.map((l) => html`<tr style="${l.actief ? '' : 'opacity:.55'}"><td>${l.naam}<div class="klein-tekst">${l.code}${l.actief ? '' : ' · niet actief'}</div></td>
            <td>${l.wijn_locatie ? html`<span class="tag wijn-tag">${wijnLocNaam[l.wijn_locatie] || l.wijn_locatie}</span>` : html`<span class="klein-tekst">niet gekoppeld</span>`}</td>
            <td class="r"><button class="knop klein" data-loc="${l.code}">Wijzigen</button></td></tr>`)}</tbody></table></div>
        <div class="inhoud klein-tekst">Koppel een locatie aan dezelfde plek in de wijnvoorraad. Dan tel je daar ook de wijnen, en worden de verschillen in de wijnvoorraad geboekt.</div></section>

      <section class="kaart"><div class="kk"><h2>Wijnvoorraad</h2>${wijn.verbonden ? html`<span class="tag ok">verbonden</span>` : wijn.actief ? html`<span class="tag slecht">niet bereikbaar</span>` : html`<span class="tag">niet ingesteld</span>`}</div>
        <div class="inhoud">
          ${wijn.verbonden ? html`<ul class="lijstje"><li><span>Adres</span><b>${wijn.url}</b></li><li><span>Ingelogd als</span><b>${wijn.naam}${wijn.beheer ? ' (beheer)' : ''}</b></li></ul>
            <p class="klein-tekst">${wijn.beheer ? 'Met de beheersleutel kies je per event namens welk bedrijf de wijn wordt geboekt, en kun je wijnen meetellen bij een locatietelling.'
              : `Wijnen op events worden geboekt namens ${wijn.naam}. Wijnen meetellen bij een locatietelling kan alleen met de beheersleutel.`}</p>`
            : html`${wijn.fout ? html`<p class="fout">${wijn.fout}</p>` : ''}
            <p class="sub">Zet op de server van deze app de variabelen <code>WIJN_API_URL</code> (het adres van de wijnvoorraad) en <code>WIJN_API_KEY</code>.
              Gebruik de beheersleutel van de wijnvoorraad, of de API-sleutel van één bedrijf (bijvoorbeeld The Beverage Company).</p>`}
        </div></section>

      <section class="kaart"><div class="kk"><h2>Exporteren</h2></div><form class="inhoud" id="exp">
        <div class="velden">
          <label class="vol">Wat<select name="wat">
            <option value="voorraad">Voorraad per locatie (nu)</option>
            <option value="events">Events met alle regels</option>
            <option value="verbruik">Verbruik per artikel (afgesloten events)</option>
            <option value="mutaties">Alle bewegingen</option></select></label>
          <label>Van<input type="date" name="van" value="${jaar}-01-01"></label><label>Tot en met<input type="date" name="tot" value="${vandaag()}"></label>
        </div>
        <p class="klein-tekst">Een CSV-bestand met puntkomma's, dat direct in Excel opent. De periode geldt niet voor de voorraad.</p>
        <div class="formvoet"><button class="knop primair">Downloaden</button></div></form></section>

      <section class="kaart"><div class="kk"><h2>Toegang</h2></div><div class="inhoud">
        <p class="sub" style="margin-top:0">Inloggen gaat met een sleutel die op de server staat:</p>
        <ul class="lijstje"><li><span><code>ADMIN_KEY</code></span><span>alles</span></li>
          <li><span><code>TEL_KEY</code> (optioneel)</span><span>voor medewerkers: tellen, uitgeven, terugtellen, overboeken en breuk melden</span></li></ul></div></section>
    </div>`);

  $('#backup', el).onclick = (e) => bezig(e.target, () => download('/backup'));
  $('#exp', el).onsubmit = (e) => {
    e.preventDefault();
    const d = leesForm(e.target);
    bezig(e.submitter, () => download(`/export/${d.wat}.csv${d.wat === 'voorraad' ? '' : `?van=${d.van || ''}&tot=${d.tot || ''}`}`));
  };
  const locModal = async (l) => {
    const r = await modal({ titel: l ? `${l.naam} wijzigen` : 'Nieuwe locatie',
      inhoud: html`<div class="velden">
        <label>Naam<input name="naam" required value="${l?.naam || ''}" placeholder="bv. Opslag Utrecht"></label>
        ${l ? '' : html`<label>Code <small>(leeg = automatisch)</small><input name="code" placeholder="bv. OPSLAG-UTR"></label>`}
        <label class="vol">Zelfde plek in de wijnvoorraad<select name="wijn_locatie"><option value="">Niet gekoppeld</option>
          ${wijnLocaties.map((w) => html`<option value="${w.code}" ${w.code === l?.wijn_locatie ? 'selected' : ''}>${w.naam} (${w.code})</option>`)}
          ${l?.wijn_locatie && !wijnLocNaam[l.wijn_locatie] ? html`<option value="${l.wijn_locatie}" selected>${l.wijn_locatie}</option>` : ''}</select></label>
        ${l ? html`<label class="check vol"><input type="checkbox" name="actief" ${l.actief ? 'checked' : ''}> Actief</label>` : ''}</div>`,
      opslaan: (f) => {
        const d = leesForm(f);
        d.wijn_locatie = d.wijn_locatie || '';
        return l ? api('/locaties/' + encodeURIComponent(l.code), { method: 'PATCH', body: d }) : api('/locaties', { method: 'POST', body: d });
      } });
    if (r) { meld('Opgeslagen'); herlaad(); }
  };
  $('#nieuweLoc', el).onclick = () => locModal();
  $$('[data-loc]', el).forEach((b) => (b.onclick = () => locModal(locaties.find((l) => l.code === b.dataset.loc))));
}
