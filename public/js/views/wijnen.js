// Wijnkaart: zoeken, wijn bekijken en bewerken, prijzen per bedrijf, nieuwe wijn of jaargang.
import { html, zet, $, $$, api, gegevens, sessie, eur, getal, tijd, datum, wijnNaam, leesForm, bezig, meld, ga, herlaad, modal,
  KLEUREN, TYPE_LABEL } from '../lib.js';

export async function lijst(el) {
  const wijnen = await api('/wijnen');
  const voorraad = new Map((await api('/voorraad')).map((v) => [v.sku, v]));
  const landen = [...new Set(wijnen.map((w) => w.land).filter(Boolean))].sort();
  zet(el, html`
    <div class="kop"><div><h1>Wijnkaart</h1><p class="sub">${wijnen.length} wijnen · één bron voor alle bedrijven en apps</p></div>
      ${sessie.ik.admin ? html`<div class="acties"><a class="knop primair" href="#wijn-nieuw">+ Nieuwe wijn</a></div>` : ''}</div>
    <div class="zoekbalk">
      <input type="search" id="zoek" placeholder="Zoek op naam, producent, druif, SKU…" aria-label="Zoeken">
      <select id="kleur" aria-label="Kleur"><option value="">Alle kleuren</option>${KLEUREN.map((k) => html`<option>${k}</option>`)}</select>
      <select id="land" aria-label="Land"><option value="">Alle landen</option>${landen.map((l) => html`<option>${l}</option>`)}</select>
      <label class="check"><input type="checkbox" id="inactief"> Ook inactieve</label>
    </div>
    <div class="wijnlijst" id="kaarten"></div>`);

  const teken = () => {
    const q = $('#zoek', el).value.toLowerCase(), kleur = $('#kleur', el).value, land = $('#land', el).value, ook = $('#inactief', el).checked;
    const zicht = wijnen.filter((w) => (ook || w.actief) && (!kleur || w.kleur === kleur) && (!land || w.land === land)
      && [w.naam, w.producent, w.druiven, w.sku, w.regio, w.jaargang].join(' ').toLowerCase().includes(q));
    zet($('#kaarten', el), zicht.length ? zicht.map((w) => {
      const v = voorraad.get(w.sku);
      const st = !v ? 'tag' : v.beschikbaar < 0 ? 'tag slecht' : v.onder_minimum ? 'tag let' : 'tag ok';
      return html`<a class="wijnkaart" href="#wijn/${encodeURIComponent(w.sku)}">
        <span class="klein-tekst"><span class="kleur k-${w.kleur || 'overig'}"></span>${[w.land, w.regio].filter(Boolean).join(' · ') || '—'}</span>
        <span class="naam">${wijnNaam(w)}</span>
        <span class="klein-tekst">${w.producent || ''}${w.druiven ? ' · ' + w.druiven : ''}</span>
        <span class="onder"><span>${w.verkoopprijs != null ? eur(w.verkoopprijs) : html`<span class="klein-tekst">geen prijs</span>`}</span>
          <span class="${st}">${w.actief ? (v ? `${getal(v.beschikbaar)} beschikbaar` : 'geen voorraad') : 'inactief'}</span></span></a>`;
    }) : html`<div class="kaart leeg" style="grid-column:1/-1">Geen wijnen gevonden.${sessie.ik.admin ? html` <a href="#wijn-nieuw">Nieuwe wijn toevoegen</a>` : ''}</div>`);
  };
  $$('input,select', el).forEach((i) => i.addEventListener('input', teken));
  teken();
}

// Formulier voor wijngegevens (nieuw en bewerken)
async function wijnForm(w = {}) {
  const leveranciers = await gegevens('/leveranciers');
  const v = (k) => w[k] ?? '';
  return html`
    <div class="groep"><h3>Product</h3><div class="velden">
      <label>Naam *<input name="naam" required value="${v('naam')}" placeholder="bv. Côtes du Rhône Rouge"></label>
      <label>Producent<input name="producent" value="${v('producent')}"></label>
      <label>Jaargang<input name="jaargang" type="number" min="1900" max="2100" value="${v('jaargang')}" placeholder="leeg = geen jaargang"></label>
      <label>Kleur<select name="kleur">${KLEUREN.map((k) => html`<option ${w.kleur === k ? 'selected' : ''}>${k}</option>`)}</select></label>
      <label>Land<input name="land" value="${v('land')}" list="landen"></label>
      <label>Regio<input name="regio" value="${v('regio')}"></label>
      <label class="vol">Druiven<input name="druiven" value="${v('druiven')}" placeholder="bv. Grenache, Syrah"></label>
    </div></div>
    <div class="groep"><h3>Codes en verpakking</h3><div class="velden">
      ${w.id ? html`<label>SKU <small>(vast: koppelingen gebruiken deze code)</small><input name="sku" value="${v('sku')}" readonly></label>`
        : html`<label>SKU <small id="sku-uitleg">(automatisch: land-producent-wijn-jaargang)</small><input name="sku" placeholder="wordt automatisch gemaakt" autocomplete="off"></label>`}
      <label>EAN / barcode<input name="ean" value="${v('ean')}" inputmode="numeric"></label>
      <label>Inhoud (cl)<input name="inhoud_cl" type="number" value="${w.inhoud_cl ?? 75}"></label>
      <label>Alcohol %<input name="alcohol" type="number" step="0.1" value="${v('alcohol')}"></label>
      <label>Btw-tarief<select name="btw_tarief">${[21, 9, 0].map((t) => html`<option value="${t}" ${(w.btw_tarief ?? 21) == t ? 'selected' : ''}>${t}%</option>`)}</select></label>
      <label>Shopify variant-id<input name="shopify_variant_id" value="${v('shopify_variant_id')}"></label>
    </div></div>
    <div class="groep"><h3>Inkoop en voorraad</h3><div class="velden">
      <label>Leverancier<select name="leverancier_id"><option value="">—</option>${leveranciers.map((l) => html`<option value="${l.id}" ${w.leverancier_id === l.id ? 'selected' : ''}>${l.naam}</option>`)}</select></label>
      ${sessie.ik.admin ? html`<label>Inkoopprijs <small>(€ per fles excl. btw, voor voorraad zonder inkooporder)</small><input name="inkoopprijs" type="number" step="0.01" min="0" value="${v('inkoopprijs')}"></label>` : ''}
      <label>Minimumvoorraad <small>(melding bij minder)</small><input name="minimum_voorraad" type="number" min="0" value="${w.minimum_voorraad ?? 0}"></label>
      ${w.id ? html`<label>Status<select name="actief"><option value="1" ${w.actief ? 'selected' : ''}>Actief</option><option value="0" ${!w.actief ? 'selected' : ''}>Inactief (niet meer verkopen)</option></select></label>` : ''}
    </div></div>
    <div class="groep"><h3>Verkoopinformatie</h3><div class="velden">
      <label class="vol">Omschrijving<textarea name="omschrijving">${v('omschrijving')}</textarea></label>
      <label>Smaakprofiel<input name="smaakprofiel" value="${v('smaakprofiel')}"></label>
      <label>Past bij<input name="spijs" value="${v('spijs')}"></label>
    </div></div>
    <datalist id="landen">${['Frankrijk', 'Italië', 'Spanje', 'Portugal', 'Duitsland', 'Oostenrijk', 'Zuid-Afrika', 'Chili', 'Argentinië', 'Australië', 'Nieuw-Zeeland', 'Verenigde Staten'].map((l) => html`<option value="${l}">`)}</datalist>`;
}
const naarGetallen = (d) => {
  for (const k of ['leverancier_id', 'btw_tarief', 'actief']) if (d[k] !== undefined) d[k] = Number(d[k]);
  return d;
};

// SKU-veld vult zich terwijl je typt, tot je hem zelf aanpast
function skuVoorstel(form) {
  const veld = form.sku;
  let timer;
  const uitleg = (tekst) => { $('#sku-uitleg', form).textContent = tekst
    || (veld.dataset.handmatig ? '(eigen code; maak leeg voor automatisch)' : '(automatisch: land-producent-wijn-jaargang)'); };
  const vraag = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (veld.dataset.handmatig || !form.naam.value.trim()) return;
      const q = new URLSearchParams({ naam: form.naam.value, producent: form.producent.value, land: form.land.value, jaargang: form.jaargang.value });
      try { veld.value = (await api('/sku-voorstel?' + q)).sku; uitleg(); } catch (e) { uitleg('(geen voorstel: ' + e.message + ')'); }
    }, 250);
  };
  for (const n of ['naam', 'producent', 'land', 'jaargang']) form[n].addEventListener('input', vraag);
  veld.addEventListener('input', () => {
    if (veld.value.trim()) veld.dataset.handmatig = '1'; else { delete veld.dataset.handmatig; vraag(); }
    uitleg();
  });
  vraag();
}

export async function nieuw(el, vanSku) {
  const basis = vanSku ? await api(`/wijnen/${encodeURIComponent(vanSku)}`) : {};
  if (vanSku) { // nieuwe jaargang: neem alles over behalve codes en jaargang
    for (const k of ['id', 'sku', 'ean', 'shopify_variant_id', 'voorraad', 'prijzen']) delete basis[k];
    basis.jaargang = basis.jaargang ? basis.jaargang + 1 : '';
  }
  zet(el, html`
    <div class="kruimel"><a href="#wijnen">Wijnkaart</a> ›</div>
    <div class="kop"><div><h1>${vanSku ? 'Nieuwe jaargang' : 'Nieuwe wijn'}</h1>${vanSku ? html`<p class="sub">Gegevens overgenomen van ${vanSku}</p>` : ''}</div></div>
    <form class="kaart inhoud" id="f">${await wijnForm(basis)}
      <div class="formvoet"><a class="knop" href="#wijnen">Annuleren</a><button class="knop primair">Wijn opslaan</button></div></form>`);
  skuVoorstel($('#f', el));
  $('#f', el).addEventListener('submit', (e) => {
    e.preventDefault();
    bezig(e.submitter, async () => {
      const d = naarGetallen(leesForm(e.target));
      if (!e.target.sku.dataset.handmatig) delete d.sku; // de server maakt dan zelf een unieke code
      const w = await api('/wijnen', { method: 'POST', body: d });
      meld(`${w.naam} toegevoegd. Stel nu de prijzen in.`);
      ga(`wijn/${encodeURIComponent(w.sku)}`);
    });
  });
}

export async function detail(el, sku) {
  const w = await api(`/wijnen/${encodeURIComponent(sku)}/overzicht`);
  const admin = sessie.ik.admin;
  const v = w.voorraad || { fysiek: 0, gereserveerd: 0, beschikbaar: 0 };
  zet(el, html`
    <div class="kruimel"><a href="#wijnen">Wijnkaart</a> › ${w.sku}</div>
    <div class="kop"><div><h1>${wijnNaam(w)}</h1><p class="sub"><span class="kleur k-${w.kleur || 'overig'}"></span>${[w.producent, w.regio, w.land].filter(Boolean).join(' · ')}
      ${!w.actief ? html` <span class="tag">inactief</span>` : ''}</p></div>
      ${admin ? html`<div class="acties"><a class="knop" href="#wijn-nieuw/${encodeURIComponent(w.sku)}">Nieuwe jaargang</a>
        <a class="knop" href="#inkoop-nieuw/${encodeURIComponent(w.sku)}">Bijbestellen</a></div>` : ''}</div>

    <div class="tegels">
      <div class="tegel ${v.beschikbaar < 0 ? 'slecht' : v.onder_minimum ? 'let' : ''}"><b>${getal(v.beschikbaar)}</b><span>beschikbaar</span></div>
      <div class="tegel"><b>${getal(v.fysiek)}</b><span>fysiek op voorraad</span></div>
      <div class="tegel"><b>${getal(v.gereserveerd)}</b><span>gereserveerd</span></div>
      ${admin ? html`<div class="tegel"><b>${eur(w.kostprijs)}</b><span>gem. kostprijs per fles${w.kostprijs == null ? html` · <a href="#prijzen">invullen</a>` : ''}</span></div>` : ''}
    </div>

    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Prijzen per bedrijf</h2><span class="klein-tekst">excl. btw, per fles</span></div>
        <form id="prijzen"><div class="tabel"><table><thead><tr><th>Bedrijf</th><th class="r">Verkoopprijs</th><th class="r">Intern tarief</th>${admin ? html`<th class="r">Marge</th>` : ''}</tr></thead><tbody>
        ${w.prijzen.map((p) => html`<tr><td>${p.naam}</td>
          <td>${admin ? html`<input type="number" step="0.01" min="0" name="v-${p.bedrijf}" value="${p.verkoopprijs ?? ''}" aria-label="Verkoopprijs ${p.naam}">` : html`<span class="r">${eur(p.verkoopprijs)}</span>`}</td>
          <td>${admin ? html`<input type="number" step="0.01" min="0" name="i-${p.bedrijf}" value="${p.intern_tarief ?? ''}" aria-label="Intern tarief ${p.naam}" placeholder="${p.bedrijf === 'VINONAIR' ? 'n.v.t.' : ''}">` : html`<span class="r">${eur(p.intern_tarief)}</span>`}</td>
          ${admin ? html`<td class="r klein-tekst">${p.verkoopprijs && w.kostprijs ? Math.round((1 - w.kostprijs / p.verkoopprijs) * 100) + '%' : '—'}</td>` : ''}</tr>`)}
        </tbody></table></div>
        ${admin ? html`<div class="inhoud" style="padding-top:0"><p class="klein-tekst">Intern tarief = wat Vinonair het bedrijf doorbelast. Leeg = kostprijs.</p>
          <button class="knop primair">Prijzen opslaan</button></div>` : ''}</form></section>

      <section class="kaart"><div class="kk"><h2>Voorraad per locatie en bedrijf</h2></div>
        <div class="tabel"><table><thead><tr><th>Locatie</th><th>Van</th><th class="r">Fysiek</th><th class="r">Beschikbaar</th></tr></thead><tbody>
        ${w.per_locatie.length ? w.per_locatie.map((l) => html`<tr><td>${l.locatie}</td><td>${l.eigenaar_naam || '—'}</td><td class="r">${getal(l.fysiek)}</td><td class="r">${getal(l.beschikbaar)}</td></tr>`)
          : html`<tr><td colspan="4" class="leeg">Geen voorraad.</td></tr>`}
        </tbody></table></div>
        ${admin && w.inkopen.length ? html`<div class="kk" style="border-top:1px solid var(--line)"><h2>Inkoophistorie</h2></div>
          <div class="tabel"><table><tbody>${w.inkopen.map((i) => html`<tr class="klik" data-href="#inkooporder/${i.id}"><td class="nw">${datum(i.besteldatum)}</td><td>${i.leverancier}</td>
            <td class="r">${i.ontvangen}/${i.aantal}</td><td class="r">${eur(i.inkoopprijs)}</td></tr>`)}</tbody></table></div>` : ''}
      </section>
    </div>

    ${admin ? html`<section class="kaart" style="margin-top:16px"><div class="kk"><h2>Wijngegevens</h2></div>
      <form class="inhoud" id="gegevens">${await wijnForm(w)}<div class="formvoet"><button class="knop primair">Wijzigingen opslaan</button></div></form></section>`
    : html`<section class="kaart inhoud" style="margin-top:16px"><p>${w.omschrijving || ''}</p><p class="klein-tekst">${[w.druiven, w.alcohol && w.alcohol + '%', w.inhoud_cl && w.inhoud_cl + ' cl', w.ean && 'EAN ' + w.ean].filter(Boolean).join(' · ')}</p></section>`}

    <section class="kaart" style="margin-top:16px"><div class="kk"><h2>Historie</h2><span class="klein-tekst">laatste 50 bewegingen</span></div>
      <div class="tabel"><table><thead><tr><th>Wanneer</th><th>Soort</th><th>Locatie</th><th>Bedrijf</th><th>Referentie</th><th class="r">Aantal</th></tr></thead><tbody>
      ${w.mutaties.length ? w.mutaties.map((m) => html`<tr><td class="nw">${tijd(m.tijd)}</td><td>${TYPE_LABEL[m.type] || m.type}</td><td>${m.locatie}</td><td>${m.bedrijf || '—'}</td>
        <td class="klein-tekst">${m.referentie || ''}${m.opmerking ? ' · ' + m.opmerking : ''}</td>
        <td class="r" style="color:var(${m.aantal < 0 ? '--bad' : '--ok'})">${m.aantal > 0 ? '+' : ''}${m.aantal}</td></tr>`)
        : html`<tr><td colspan="6" class="leeg">Nog geen bewegingen.</td></tr>`}</tbody></table></div></section>`);

  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#prijzen', el)?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!admin) return;
    bezig(e.submitter, async () => {
      for (const p of w.prijzen) {
        const vp = e.target[`v-${p.bedrijf}`].value, it = e.target[`i-${p.bedrijf}`].value;
        if (String(p.verkoopprijs ?? '') === vp && String(p.intern_tarief ?? '') === it) continue;
        await api(`/wijnen/${encodeURIComponent(w.sku)}/prijzen/${p.bedrijf}`, { method: 'PUT',
          body: { verkoopprijs: vp === '' ? null : Number(vp), intern_tarief: it === '' ? null : Number(it) } });
      }
      meld('Prijzen opgeslagen'); herlaad();
    });
  });
  $('#gegevens', el)?.addEventListener('submit', (e) => {
    e.preventDefault();
    bezig(e.submitter, async () => {
      const d = naarGetallen(leesForm(e.target)); delete d.sku;
      // lege velden expliciet leegmaken
      for (const k of ['producent', 'jaargang', 'land', 'regio', 'druiven', 'ean', 'alcohol', 'shopify_variant_id', 'omschrijving', 'smaakprofiel', 'spijs', 'leverancier_id', 'inkoopprijs']) if (d[k] === undefined) d[k] = null;
      await api(`/wijnen/${encodeURIComponent(w.sku)}`, { method: 'PATCH', body: d });
      meld('Wijn opgeslagen'); herlaad();
    });
  });
}
