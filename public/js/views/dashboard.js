// Overzicht: wat vraagt nu aandacht, en snelle acties.
import { html, zet, api, sessie, eur, getal, tijd, wijnNaam, TYPE_LABEL } from '../lib.js';

export default async function dashboard(el) {
  const d = await api('/dashboard');
  const admin = sessie.ik.admin;
  const maxVerbruik = Math.max(1, ...d.verbruik_maand.map((v) => v.flessen));
  const aandacht = [
    ...d.oversell.map((w) => ({ cls: 'slecht', tekst: html`<b>${wijnNaam(w)}</b> staat op ${w.beschikbaar}: er is meer verkocht dan er is`, href: `#wijn/${encodeURIComponent(w.sku)}` })),
    ...d.bijbestellen.map((w) => ({ cls: 'let', tekst: html`<b>${wijnNaam(w)}</b>: nog ${w.beschikbaar}, minimum ${w.minimum_voorraad}`, href: `#wijn/${encodeURIComponent(w.sku)}` })),
    ...d.events.map((e) => ({ cls: 'let', tekst: e.status === 'teruggeteld' ? html`Event <b>${e.naam}</b> is teruggeteld: maak de factuur`
      : html`Event <b>${e.naam}</b> is geweest: tel de flessen terug`, href: `#event/${e.id}` })),
    ...(d.facturen.te_laat ? [{ cls: 'let', tekst: html`${d.facturen.te_laat} factuur/facturen over de vervaldatum`, href: '#facturen' }] : []),
    ...(d.niet_geboekt ? [{ cls: 'let', tekst: html`${d.niet_geboekt} factuur/facturen nog niet in de boekhouding`, href: '#facturen' }] : []),
  ];

  zet(el, html`
    <div class="kop"><div><h1>Goedendag</h1><p class="sub">${sessie.ik.naam} · ${new Date().toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div>
      <div class="acties">
        ${admin ? html`<a class="knop" href="#inkoop-nieuw">+ Inkooporder</a><a class="knop" href="#telling">Voorraad tellen</a>` : ''}
        <a class="knop primair" href="#factuur-nieuw">+ Factuur</a>
      </div></div>

    <div class="tegels">
      <a class="tegel" href="#voorraad"><b>${getal(d.voorraad.flessen)}</b><span>flessen op voorraad · ${d.voorraad.wijnen} wijnen</span></a>
      ${admin ? html`<a class="tegel" href="#voorraad"><b>${eur(d.voorraad.waarde)}</b><span>voorraadwaarde (kostprijs)</span></a>` : ''}
      <a class="tegel" href="#facturen"><b>${eur(d.facturen.omzet_maand)}</b><span>gefactureerd deze maand (excl. btw)</span></a>
      <a class="tegel ${d.facturen.te_laat ? 'let' : ''}" href="#facturen"><b>${eur(d.facturen.open_bedrag)}</b><span>${d.facturen.open_aantal} openstaande facturen</span></a>
      ${admin ? html`<a class="tegel" href="#inkoop"><b>${d.inkoop_onderweg}</b><span>inkooporders onderweg</span></a>` : ''}
    </div>

    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Aandacht nodig</h2><span class="tag ${aandacht.length ? 'let' : 'ok'}">${aandacht.length || 'alles in orde'}</span></div>
        <div class="inhoud">${aandacht.length ? html`<ul class="lijstje">${aandacht.map((a) => html`<li><span>${a.tekst}</span><a class="knop klein" href="${a.href}">Bekijk</a></li>`)}</ul>`
          : html`<p class="sub">Geen tekorten, geen achterstallige facturen en alles staat in de boekhouding.</p>`}</div></section>

      <section class="kaart"><div class="kk"><h2>Verbruik deze maand</h2><span class="klein-tekst">flessen per bedrijf</span></div>
        <div class="inhoud">${d.verbruik_maand.length ? html`<ul class="lijstje">${d.verbruik_maand.map((v) => html`<li style="display:grid;grid-template-columns:minmax(0,160px) 1fr auto;align-items:center">
            <span>${v.bedrijf}</span><span class="balk"><i style="width:${Math.round((v.flessen / maxVerbruik) * 100)}%"></i></span><b class="r">${getal(v.flessen)}</b></li>`)}</ul>`
          : html`<p class="sub">Nog niets verkocht of gebruikt deze maand.</p>`}</div></section>
    </div>

    <section class="kaart" style="margin-top:16px"><div class="kk"><h2>Laatste voorraadbewegingen</h2><a href="#voorraad">Alle voorraad</a></div>
      <div class="tabel"><table><thead><tr><th>Wanneer</th><th>Wijn</th><th>Soort</th><th>Bedrijf</th><th>Via</th><th class="r">Aantal</th></tr></thead><tbody>
      ${d.recent.length ? d.recent.map((m) => html`<tr class="klik" data-href="#wijn/${encodeURIComponent(m.sku)}"><td class="nw">${tijd(m.tijd)}</td><td>${m.naam}</td>
        <td>${TYPE_LABEL[m.type] || m.type}</td><td>${m.bedrijf || '—'}</td><td class="klein-tekst">${m.bron || ''} ${m.referentie || ''}</td>
        <td class="r" style="color:var(${m.aantal < 0 ? '--bad' : '--ok'})">${m.aantal > 0 ? '+' : ''}${m.aantal}</td></tr>`)
        : html`<tr><td colspan="6" class="leeg">Nog geen bewegingen.</td></tr>`}
      </tbody></table></div></section>`);
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
}
