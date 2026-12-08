// Tellen per locatie. Meerdere mensen kunnen tegelijk tellen: alleen wat jij invult wordt opgeslagen.
// Met "Alle locaties tellen" start je in één keer een telronde. Wijnen op een gekoppelde locatie gaan naar de wijnvoorraad.
import { html, zet, $, $$, api, gegevens, getal, tijd, leesForm, meld, herlaad, ga, modal, bevestig, bezig, download,
  aantalInvoer, leesAantal, koppelAantallen, wijnNaam } from '../lib.js';

export async function lijst(el) {
  const [lijst, locaties] = await Promise.all([api('/tellingen'), gegevens('/locaties')]);
  const open = lijst.filter((t) => t.status === 'concept'), klaar = lijst.filter((t) => t.status === 'verwerkt');
  zet(el, html`
    <div class="kop"><div><h1>Tellen</h1><p class="sub">Tel per locatie wat er staat. Verschillen met het systeem worden bij het verwerken geboekt.
      Wat op een event is, staat niet op de locatie en tel je dus niet mee.</p></div>
      <div class="acties"><button class="knop" id="ronde">Alle locaties tellen</button><button class="knop primair" id="nieuw">+ Telling</button></div></div>
    ${open.length ? html`<h2 style="margin-bottom:10px">Bezig</h2><div class="raster r3" style="margin-bottom:22px">${open.map((t) => html`<a class="tegel" href="#telling/${t.id}">
      <b style="font-size:20px">${t.locatie_naam}</b><span>${t.geteld} geteld · gestart ${tijd(t.aangemaakt)}${t.opmerking ? ' · ' + t.opmerking : ''}</span></a>`)}</div>` : ''}
    <section class="kaart tabel"><div class="kk"><h2>Verwerkt</h2></div><table><thead><tr><th>Locatie</th><th>Verwerkt</th><th class="r">Geteld</th><th class="r">Met verschil</th><th>Opmerking</th><th></th></tr></thead><tbody>
      ${klaar.length ? klaar.map((t) => html`<tr class="klik" data-href="#telling/${t.id}"><td>${t.locatie_naam}</td><td class="nw">${tijd(t.verwerkt_op)}</td>
        <td class="r">${t.geteld}</td><td class="r">${t.verschillen ? html`<span class="tag let">${t.verschillen}</span>` : '—'}</td><td class="klein-tekst">${t.opmerking || ''}</td>
        <td>${t.wijn_status === 'fout' ? html`<span class="tag slecht">wijn niet verwerkt</span>` : t.wijn_status === 'ok' ? html`<span class="tag wijn-tag">wijn verwerkt</span>` : ''}</td></tr>`)
        : html`<tr><td colspan="6" class="leeg">Nog geen tellingen verwerkt.</td></tr>`}</tbody></table></section>`);
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  $('#nieuw', el).onclick = async () => {
    const t = await modal({ titel: 'Nieuwe telling', knop: 'Beginnen',
      inhoud: html`<div class="velden"><label>Locatie<select name="locatie">${locaties.filter((l) => l.actief).map((l) => html`<option value="${l.code}">${l.naam}</option>`)}</select></label>
        <label>Opmerking<input name="opmerking" placeholder="bv. maandtelling december"></label></div>
        <p class="klein-tekst">Staat er al een telling open voor deze locatie, dan ga je daarin verder.</p>`,
      opslaan: (f) => api('/tellingen', { method: 'POST', body: leesForm(f) }) });
    if (t) location.hash = '#telling/' + t.id;
  };
  $('#ronde', el).onclick = async () => {
    const r = await modal({ titel: 'Alle locaties tellen', knop: 'Telronde starten',
      inhoud: html`<p class="sub" style="margin:0 0 12px">Er komt voor elke locatie een telling klaar te staan. Verdeel de locaties over de tellers; ieder vult zijn eigen lijst in.
        Verwerk daarna per locatie. Zo klopt de totale voorraad weer.</p><label>Opmerking<input name="opmerking" placeholder="bv. jaartelling 2026"></label>`,
      opslaan: (f) => api('/tellingen/ronde', { method: 'POST', body: leesForm(f) }) });
    if (r) { meld(`${r.length} tellingen klaargezet`); herlaad(); }
  };
}

export async function tellen(el, id) {
  const [t, wijn] = await Promise.all([api('/tellingen/' + id), api('/wijn/status')]);
  const concept = t.status === 'concept';
  const blind = concept && sessionStorage.getItem('evblind') === '1';
  // Wijnen: alleen als de locatie gekoppeld is en we met de beheersleutel van de wijnvoorraad verbonden zijn
  let wijnen = t.wijnen, wijnMelding = '';
  if (concept && t.wijn_locatie) {
    if (!wijn.actief || !wijn.verbonden) wijnMelding = 'De wijnvoorraad is niet bereikbaar; wijnen kun je nu niet meetellen.';
    else if (!wijn.beheer) wijnMelding = 'Wijnen meetellen kan alleen als deze app met de beheersleutel van de wijnvoorraad is gekoppeld.';
    else {
      try {
        const v = await api('/wijn/voorraad?locatie=' + encodeURIComponent(t.wijn_locatie));
        const al = new Map(t.wijnen.map((w) => [w.wijn_sku, w]));
        wijnen = v.map((w) => ({ wijn_sku: w.sku, wijn_naam: wijnNaam(w), systeem: w.fysiek, geteld: al.get(w.sku)?.geteld ?? null }));
      } catch (e) { wijnMelding = e.message; }
    }
  }
  const groepen = [];
  for (const r of t.regels) {
    const g = r.categorie || 'Zonder categorie';
    if (!groepen.length || groepen.at(-1).naam !== g) groepen.push({ naam: g, regels: [] });
    groepen.at(-1).regels.push(r);
  }
  const verschilCel = (v) => (v == null ? '—' : v === 0 ? html`<span class="klein-tekst">klopt</span>` : html`<b class="${v < 0 ? 'neg' : 'pos'}">${v > 0 ? '+' : ''}${getal(v)}</b>`);
  const rij = (r, sleutel) => html`<tr data-sleutel="${sleutel}" data-systeem="${r.systeem ?? ''}" data-zoek="${(r.naam || r.wijn_naam || '').toLowerCase()} ${(r.code || r.wijn_sku || '').toLowerCase()}" class="${r.geteld != null ? 'geteld' : ''}">
    <td>${r.naam || r.wijn_naam}<div class="klein-tekst">${r.code || r.wijn_sku}${r.per_verpakking > 1 ? ` · ${r.per_verpakking} per ${r.verpakking || 'verpakking'}` : ''}</div></td>
    <td class="r systeem" data-label="Systeem" ${blind ? 'hidden' : ''}>${r.systeem == null ? '—' : getal(r.systeem)}</td>
    <td class="invoer" data-label="Geteld">${concept ? aantalInvoer(sleutel, r.artikel_id ? r : { naam: r.wijn_naam, per_verpakking: 1 }, r.geteld, { label: 'Geteld', blind })
      : r.geteld == null ? '—' : getal(r.geteld)}</td>
    <td class="r verschil" data-label="Verschil" ${blind ? 'hidden' : ''}>${verschilCel(r.geteld != null && r.systeem != null ? r.geteld - r.systeem : null)}</td></tr>`;

  zet(el, html`
    <div class="kruimel"><a href="#tellingen">Tellen</a> ›</div>
    <div class="kop"><div><h1>Telling ${t.locatie_naam}</h1><p class="sub">${concept ? html`Gestart ${tijd(t.aangemaakt)}. Lege velden tellen niet mee. Je invoer wordt vanzelf bewaard.`
        : html`Verwerkt ${tijd(t.verwerkt_op)}.`}${t.opmerking ? ' · ' + t.opmerking : ''}</p></div>
      <div class="acties">
        ${concept ? html`<label class="check" style="margin-right:6px"><input type="checkbox" id="blind" ${blind ? 'checked' : ''}> Blind tellen</label>` : ''}
        <button class="knop" type="button" id="print">Tellijst afdrukken</button><button class="knop" type="button" id="export">CSV</button>
        ${concept ? html`<button class="knop gevaar" type="button" id="weg">Weggooien</button>` : ''}</div></div>
    ${t.wijn_status === 'fout' ? html`<div class="melding slecht"><span><b>Wijnen niet verwerkt in de wijnvoorraad:</b> ${t.wijn_fout}</span><button class="knop klein" id="wijnsync">Opnieuw proberen</button></div>` : ''}
    ${t.wijn_status === 'ok' ? html`<div class="melding ok"><span>🍷 Getelde wijnen zijn verwerkt in de wijnvoorraad.</span></div>` : ''}
    ${concept ? html`<div class="zoekbalk"><input type="search" id="zoek" placeholder="Zoek artikel…" aria-label="Zoek artikel"><select id="toon" aria-label="Tonen"><option value="">Alles tonen</option><option value="open">Nog niet geteld</option><option value="verschil">Met verschil</option></select></div>` : ''}
    <form id="f">
      <section class="kaart tabel"><table class="teltabel"><thead><tr><th>Artikel</th><th class="r systeem" ${blind ? 'hidden' : ''}>Systeem</th><th class="r">Geteld</th><th class="r verschil" ${blind ? 'hidden' : ''}>Verschil</th></tr></thead><tbody>
        ${groepen.map((g) => [html`<tr class="groepkop"><td colspan="4">${g.naam}</td></tr>`, ...g.regels.map((r) => rij(r, 'a' + r.artikel_id))])}
        ${!t.regels.length ? html`<tr><td colspan="4" class="leeg">Geen artikelen.</td></tr>` : ''}
        ${wijnen.length ? [html`<tr class="groepkop"><td colspan="4">🍷 Wijnen (${t.wijn_locatie ? 'wijnvoorraad ' + t.wijn_locatie : 'wijnvoorraad'})</td></tr>`, ...wijnen.map((w) => rij(w, 'w' + w.wijn_sku))] : ''}
      </tbody></table></section>
      ${wijnMelding ? html`<p class="klein-tekst">🍷 ${wijnMelding}</p>` : ''}
      ${concept ? html`<div class="actiebalk"><span class="sub" id="samen"></span>
        <label class="check"><input type="checkbox" id="nul"> Niet-getelde artikelen op 0 zetten</label>
        <button class="knop primair">Telling verwerken</button></div>` : ''}
    </form>`);

  const form = $('#f', el);
  $('#print', el).onclick = () => window.print();
  $('#export', el).onclick = (e) => bezig(e.target, () => download(`/export/tellingen/${t.id}.csv`));
  $('#wijnsync', el)?.addEventListener('click', (e) => bezig(e.target, async () => {
    const r = await api(`/tellingen/${t.id}/wijn-sync`, { method: 'POST' }); meld(r.wijn_status === 'ok' ? 'Wijnvoorraad bijgewerkt' : r.wijn_fout, r.wijn_status !== 'ok'); herlaad();
  }));
  if (!concept) return;

  // Alleen gewijzigde regels opslaan, zodat tellers elkaars invoer niet overschrijven
  const gewijzigd = new Set();
  const wijnInfo = new Map(wijnen.map((w) => [w.wijn_sku, w]));
  const verzamel = (alles = false) => {
    const regels = [], ws = [];
    for (const tr of $$('tr[data-sleutel]', form)) {
      const s = tr.dataset.sleutel;
      if (!alles && !gewijzigd.has(s)) continue;
      const n = leesAantal($('.aantal', tr));
      if (s[0] === 'a') regels.push({ artikel_id: Number(s.slice(1)), geteld: n });
      else { const w = wijnInfo.get(s.slice(1)); ws.push({ wijn_sku: w.wijn_sku, wijn_naam: w.wijn_naam, systeem: w.systeem, geteld: n }); }
    }
    return { regels, wijnen: ws };
  };
  let timer = null, bezigMet = Promise.resolve();
  const bewaar = () => {
    clearTimeout(timer);
    if (!gewijzigd.size) return bezigMet;
    const body = verzamel();
    gewijzigd.clear();
    bezigMet = bezigMet.then(() => api(`/tellingen/${t.id}`, { method: 'PUT', body })).then(() => { $('#samen', el).dataset.bewaard = '1'; samen(); })
      .catch((e) => { meld('Niet bewaard: ' + e.message, true); });
    return bezigMet;
  };
  const samen = () => {
    const rijen = $$('tr[data-sleutel]', form);
    let geteld = 0, verschil = 0;
    for (const tr of rijen) {
      const n = leesAantal($('.aantal', tr));
      if (n == null) continue;
      geteld++;
      if (tr.dataset.systeem !== '' && n !== Number(tr.dataset.systeem)) verschil++;
    }
    $('#samen', el).textContent = `${geteld} van ${rijen.length} geteld${blind ? '' : ` · ${verschil} met verschil`}${$('#samen', el).dataset.bewaard ? ' · bewaard' : ''}`;
  };
  koppelAantallen(form, (span, n) => {
    const tr = span.closest('tr');
    gewijzigd.add(tr.dataset.sleutel);
    tr.classList.toggle('geteld', n != null);
    if (tr.dataset.systeem !== '') zet($('.verschil', tr), verschilCel(n == null ? null : n - Number(tr.dataset.systeem)));
    delete $('#samen', el).dataset.bewaard;
    samen();
    clearTimeout(timer); timer = setTimeout(bewaar, 1200);
  });
  const filter = () => {
    const q = $('#zoek', el).value.toLowerCase(), toon = $('#toon', el).value;
    for (const tr of $$('tr[data-sleutel]', form)) {
      const n = leesAantal($('.aantal', tr));
      const v = n != null && tr.dataset.systeem !== '' && n !== Number(tr.dataset.systeem);
      tr.hidden = !tr.dataset.zoek.includes(q) || (toon === 'open' && n != null) || (toon === 'verschil' && !v);
    }
  };
  $('#zoek', el).addEventListener('input', filter);
  $('#toon', el).addEventListener('input', filter);
  $('#blind', el).onchange = async (e) => { await bewaar(); sessionStorage.setItem('evblind', e.target.checked ? '1' : '0'); herlaad(); };
  $('#weg', el).onclick = async () => {
    if (!(await bevestig('Telling weggooien', 'Alles wat voor deze telling is ingevuld, gaat verloren. De voorraad verandert niet.', 'Weggooien'))) return;
    await api(`/tellingen/${t.id}`, { method: 'DELETE' }); meld('Weggegooid'); ga('tellingen');
  };
  window.addEventListener('hashchange', () => bewaar(), { once: true });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alles = verzamel(true);
    const geteld = [...alles.regels, ...alles.wijnen].filter((r) => r.geteld != null).length;
    const nul = $('#nul', el).checked;
    if (!geteld && !nul) return meld('Vul minstens één telling in', true);
    const verschillen = $$('tr[data-sleutel]', form).filter((tr) => { const n = leesAantal($('.aantal', tr)); return n != null && tr.dataset.systeem !== '' && n !== Number(tr.dataset.systeem); }).length;
    if (!(await bevestig('Telling verwerken', `${geteld} regel(s) geteld, ${verschillen} met een verschil. De verschillen worden geboekt${alles.wijnen.some((w) => w.geteld != null) ? ', ook in de wijnvoorraad' : ''}.${nul ? ' Niet-getelde artikelen met voorraad gaan naar 0.' : ''}`, 'Verwerken'))) return;
    bezig(e.submitter, async () => {
      clearTimeout(timer); await bezigMet;
      const r = await api(`/tellingen/${t.id}/verwerken`, { method: 'POST', body: { ...alles, ontbrekend_is_nul: nul } });
      meld('Telling verwerkt');
      if (r.wijn_status === 'fout') meld('Wijnen niet verwerkt: ' + r.wijn_fout, true);
      herlaad();
    });
  });
  samen();
}
