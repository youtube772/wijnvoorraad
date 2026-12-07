// Overzicht: wat staat er klaar, wat moet nog worden teruggeteld en waar zit een tekort.
import { html, zet, api, eur, getal, datum, tijd, periode, statusTag, sessie } from '../lib.js';

export default async function dashboard(el) {
  const [d, wijn] = await Promise.all([api('/dashboard'), api('/wijn/status')]);
  const aandacht = [
    ...d.terug_te_tellen.map((e) => html`<li><span>Nog terugtellen: <a href="#terugtellen/${e.id}">${e.naam}</a> <span class="klein-tekst">${periode(e)}</span></span><a class="knop klein" href="#terugtellen/${e.id}">Terugtellen</a></li>`),
    ...d.wijn_fouten.map((e) => html`<li><span><span class="tag slecht">wijn</span> <a href="#event/${e.id}">${e.naam}</a>: ${e.wijn_fout}</span><a class="knop klein" href="#event/${e.id}">Bekijken</a></li>`),
    ...d.telling_wijn_fouten.map((t) => html`<li><span><span class="tag slecht">wijn</span> Telling ${t.locatie_naam}: ${t.wijn_fout}</span><a class="knop klein" href="#telling/${t.id}">Bekijken</a></li>`),
    ...d.komend.filter((e) => e.tekorten).map((e) => html`<li><span><span class="tag slecht">tekort</span> <a href="#event/${e.id}">${e.naam}</a> (${datum(e.datum_van)}): ${e.tekorten} artikel(en) niet genoeg</span><a class="knop klein" href="#event/${e.id}">Bekijken</a></li>`),
    ...d.onder_minimum.map((a) => html`<li><span>${a.tekort ? html`<span class="tag slecht">tekort</span>` : html`<span class="tag let">bijbestellen</span>`} <a href="#artikel/${a.id}">${a.naam}</a></span><span class="klein-tekst">vrij ${getal(a.vrij)}${a.minimum ? ` · minimum ${a.minimum}` : ''}</span></li>`),
    ...d.open_tellingen.map((t) => html`<li><span>Telling ${t.locatie_naam} staat nog open</span><a class="knop klein" href="#telling/${t.id}">Verder tellen</a></li>`),
  ];
  zet(el, html`
    <div class="kop"><div><h1>Overzicht</h1><p class="sub">Voorraad op alle locaties, de komende events en wat nog moet gebeuren.</p></div>
      <div class="acties">${sessie.ik.rol === 'beheer' ? html`<a class="knop primair" href="#event-nieuw">+ Nieuw event</a>` : ''}<a class="knop" href="#tellingen">Tellen</a></div></div>
    ${wijn.actief && !wijn.verbonden ? html`<div class="melding slecht"><span>De wijnvoorraad is niet bereikbaar: ${wijn.fout}</span><a class="knop klein" href="#instellingen">Instellingen</a></div>` : ''}
    <div class="tegels">
      <a class="tegel" href="#events"><b>${d.komend.length}</b><span>events komende 14 dagen</span></a>
      <a class="tegel ${d.lopend.length ? 'let' : ''}" href="#events"><b>${d.lopend.length}</b><span>events nu op locatie</span></a>
      <a class="tegel ${d.terug_te_tellen.length ? 'slecht' : ''}" href="#events"><b>${d.terug_te_tellen.length}</b><span>nog terug te tellen</span></a>
      <a class="tegel" href="#voorraad"><b>${eur(d.voorraad.waarde)}</b><span>voorraadwaarde (${d.voorraad.artikelen} artikelen)</span></a>
    </div>
    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Aandacht nodig</h2></div><div class="inhoud">
        ${aandacht.length ? html`<ul class="lijstje">${aandacht}</ul>` : html`<p class="sub">Alles is bij. Geen tekorten en niets om terug te tellen.</p>`}</div></section>
      <section class="kaart"><div class="kk"><h2>Komende events</h2><a href="#events" class="klein-tekst">Alle events</a></div><div class="inhoud">
        ${[...d.lopend, ...d.komend].length ? html`<ul class="lijstje">${[...d.lopend, ...d.komend].map((e) => html`<li><span><a href="#event/${e.id}">${e.naam}</a><br>
          <span class="klein-tekst">${periode(e)}${e.plaats ? ' · ' + e.plaats : ''}</span></span><span>${statusTag(e.status)}</span></li>`)}</ul>`
          : html`<p class="sub">Geen events gepland in de komende twee weken.</p>`}</div></section>
      <section class="kaart"><div class="kk"><h2>Laatst geteld</h2><a href="#tellingen" class="klein-tekst">Tellen</a></div><div class="inhoud">
        <ul class="lijstje">${d.laatst_geteld.map((l) => html`<li><span>${l.naam}</span><span class="klein-tekst">${l.laatst ? tijd(l.laatst) : 'nog nooit'}</span></li>`)}</ul></div></section>
      <section class="kaart"><div class="kk"><h2>Wijnvoorraad</h2></div><div class="inhoud">
        ${!wijn.actief ? html`<p class="sub">Niet gekoppeld. Zet <code>WIJN_API_URL</code> en <code>WIJN_API_KEY</code> op de server, dan worden wijnen op events daar automatisch gereserveerd en afgeboekt.</p>`
          : wijn.verbonden ? html`<p><span class="tag ok">verbonden</span> als <b>${wijn.naam}</b>${wijn.beheer ? ' (beheer: per event een bedrijf kiezen)' : ''}</p>
            <p class="sub">Wijnen op een event worden in de wijnvoorraad gereserveerd. Na het terugtellen wordt het verbruik daar afgeboekt en de rest vrijgegeven.</p>`
          : html`<p class="fout">${wijn.fout}</p>`}</div></section>
    </div>`);
}
