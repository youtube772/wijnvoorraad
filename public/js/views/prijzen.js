// Prijslijst: inkoopprijs, verkoopprijzen en interne tarieven van alle wijnen in één tabel invullen.
import { html, zet, $, $$, api, eur, getal, bezig, meld, herlaad, wisCache } from '../lib.js';

export default async function prijzen(el) {
  const { bedrijven, wijnen } = await api('/prijslijst');
  const veld = (w, soort, waarde, bedrijf, label) => html`<input type="number" step="0.01" min="0" inputmode="decimal"
    data-sku="${w.sku}" data-soort="${soort}" data-bedrijf="${bedrijf || ''}" data-oud="${waarde ?? ''}" value="${waarde ?? ''}"
    aria-label="${label} ${w.naam}${w.jaargang ? ' ' + w.jaargang : ''}">`;
  const ontbreekt = (w) => w.kostprijs == null || bedrijven.some((b) => w.prijzen[b.code].verkoopprijs == null);

  zet(el, html`
    <div class="kop"><div><h1>Prijslijst</h1><p class="sub">Alle prijzen per fles, excl. btw. Pas aan wat je wilt en sla in één keer op.</p></div></div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek op naam, producent of SKU…" aria-label="Zoeken">
      <label class="check"><input type="checkbox" id="ontbrekend"> Alleen met ontbrekende prijzen</label>
      <label class="check"><input type="checkbox" id="inactief"> Ook inactieve</label>
    </div>
    <form class="kaart" id="lijst">
      <div class="tabel prijstabel"><table>
        <thead><tr><th>Wijn</th><th class="r">Op voorraad</th><th class="r">Inkoopprijs</th><th class="r">Kostprijs</th>
          ${bedrijven.map((b) => html`<th class="r">Verkoop ${b.naam}</th>${b.inkoper ? '' : html`<th class="r">Intern ${b.naam}</th>`}`)}</tr></thead>
        <tbody>${wijnen.map((w) => html`<tr data-actief="${w.actief ? 1 : 0}" data-ontbreekt="${ontbreekt(w) ? 1 : 0}"
            data-zoek="${[w.naam, w.producent, w.sku, w.jaargang].join(' ').toLowerCase()}">
          <td><a href="#wijn/${encodeURIComponent(w.sku)}">${w.naam}${w.jaargang ? ' ' + w.jaargang : ''}</a>
            <div class="klein-tekst">${w.producent ? w.producent + ' · ' : ''}${w.sku}</div></td>
          <td class="r">${getal(w.fysiek)}</td>
          <td>${veld(w, 'inkoopprijs', w.inkoopprijs, null, 'Inkoopprijs')}</td>
          <td class="r klein-tekst" title="Gewogen gemiddelde van inkooporders en de inkoopprijs">${eur(w.kostprijs)}</td>
          ${bedrijven.map((b) => html`<td>${veld(w, 'verkoopprijs', w.prijzen[b.code].verkoopprijs, b.code, 'Verkoopprijs ' + b.naam)}</td>
            ${b.inkoper ? '' : html`<td>${veld(w, 'intern_tarief', w.prijzen[b.code].intern_tarief, b.code, 'Intern tarief ' + b.naam)}</td>`}`)}
        </tr>`)}</tbody></table>
        <p class="leeg" id="geen" hidden>Geen wijnen gevonden.</p></div>
      <div class="formvoet plakvoet"><span class="klein-tekst" id="status">Geen wijzigingen</span>
        <button class="knop primair" id="opslaan" disabled>Prijzen opslaan</button></div>
    </form>
    <p class="klein-tekst"><b>Inkoopprijs</b>: geldt voor flessen zonder inkooporder, zoals voorraad die je via een telling hebt ingevoerd.
      <b>Kostprijs</b>: het gewogen gemiddelde van je inkooporders en die inkoopprijs; daarmee rekent het systeem marge en voorraadwaarde.
      <b>Intern</b>: wat Vinonair het bedrijf doorbelast; leeg = kostprijs.</p>`);

  const filter = () => {
    const q = $('#zoek', el).value.toLowerCase().trim(), alleenLeeg = $('#ontbrekend', el).checked, ook = $('#inactief', el).checked;
    let n = 0;
    for (const tr of $$('tbody tr', el)) {
      const toon = (ook || tr.dataset.actief === '1') && (!alleenLeeg || tr.dataset.ontbreekt === '1') && (!q || tr.dataset.zoek.includes(q));
      tr.hidden = !toon; if (toon) n++;
    }
    $('#geen', el).hidden = n > 0;
  };
  const velden = () => $$('input[data-sku]', el);
  const teller = () => {
    let n = 0;
    for (const i of velden()) { const anders = i.value !== i.dataset.oud; i.classList.toggle('gewijzigd', anders); if (anders) n++; }
    $('#status', el).textContent = n ? `${n} ${n === 1 ? 'prijs' : 'prijzen'} gewijzigd` : 'Geen wijzigingen';
    $('#opslaan', el).disabled = !n;
  };
  $('#zoek', el).oninput = filter; $('#ontbrekend', el).onchange = filter; $('#inactief', el).onchange = filter;
  $('#lijst', el).oninput = (e) => { if (e.target.dataset?.sku) teller(); };
  // Enter springt naar hetzelfde veld in de volgende zichtbare rij, zoals in een spreadsheet
  $('#lijst', el).onkeydown = (e) => {
    const i = e.target; if (e.key !== 'Enter' || !i.dataset?.sku) return;
    e.preventDefault();
    let tr = i.closest('tr').nextElementSibling; while (tr && tr.hidden) tr = tr.nextElementSibling;
    tr?.querySelector(`input[data-soort="${i.dataset.soort}"][data-bedrijf="${i.dataset.bedrijf}"]`)?.focus();
  };
  $('#lijst', el).onsubmit = (e) => {
    e.preventDefault();
    const perSku = new Map();
    for (const i of velden().filter((x) => x.value !== x.dataset.oud)) {
      const r = perSku.get(i.dataset.sku) || { sku: i.dataset.sku };
      const waarde = i.value === '' ? null : Number(i.value);
      if (i.dataset.soort === 'inkoopprijs') r.inkoopprijs = waarde;
      else ((r.prijzen ??= {})[i.dataset.bedrijf] ??= {})[i.dataset.soort] = waarde;
      perSku.set(i.dataset.sku, r);
    }
    bezig(e.submitter, async () => {
      await api('/prijslijst', { method: 'PUT', body: { regels: [...perSku.values()] } });
      wisCache(); meld(`Prijzen van ${perSku.size} ${perSku.size === 1 ? 'wijn' : 'wijnen'} opgeslagen`); herlaad();
    });
  };
  filter();
}
