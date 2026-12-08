// Instellingen: bedrijfsgegevens (voor facturen), boekhoudkoppeling, toegangssleutels, locaties en leveranciers.
import { html, zet, $, $$, api, sessie, leesForm, bezig, meld, herlaad, modal } from '../lib.js';
import { leverancierModal } from './inkoop.js';

const LABELS = {
  office: 'Administratiecode (office)', dagboek_verkoop: 'Dagboek verkoop', dagboek_inkoop: 'Dagboek inkoop',
  debiteuren: 'Grootboek debiteuren', crediteuren: 'Grootboek crediteuren',
  omzet_grootboek: 'Omzet-grootboek', inkoop_grootboek: 'Inkoop-grootboek', btw_verkoop: 'Btw-code verkoop', btw_inkoop: 'Btw-code inkoop',
  crediteur_codes: 'Crediteurcodes van andere bedrijven', debiteur_codes: 'Debiteurcodes van vaste klanten', snelstart_btw: 'SnelStart btw-soorten',
};
const isTariefMap = (v) => v && typeof v === 'object' && Object.keys(v).every((k) => ['21', '9', '0'].includes(k)) && Object.keys(v).length;

export default async function instellingen(el) {
  const [bedrijven, locaties, leveranciers] = await Promise.all([api('/bedrijven'), api('/locaties'), api('/leveranciers')]);
  const boekhoud = Object.fromEntries(await Promise.all(bedrijven.map(async (b) => [b.code, await api(`/bedrijven/${b.code}/boekhouding`)])));
  const basis = location.origin;
  const beheerMcp = (await api('/beheer-mcp')).sleutel;

  zet(el, html`
    <div class="kop"><div><h1>Instellingen</h1><p class="sub">Bedrijfsgegevens staan op elke factuur. Controleer ze voordat je echt gaat factureren.</p></div>
      <div class="acties"><button class="knop" id="backup">Back-up downloaden</button><button class="knop" id="nieuwBedrijf">+ Bedrijf</button></div></div>

    ${bedrijven.map((b) => {
      const bk = boekhoud[b.code];
      const cfg = bk.config || {};
      return html`<section class="kaart" style="margin-bottom:16px">
      <div class="kk"><div><h2>${b.naam}</h2><span class="klein-tekst">${b.code}${b.is_inkoopentiteit ? ' · koopt in en belast door' : ''}</span></div>
        ${b.adres?.includes('invullen') || b.kvk === 'invullen' ? html`<span class="tag let">gegevens invullen</span>` : ''}</div>
      <div class="inhoud raster r2">
        <form data-gegevens="${b.code}">
          <h3 style="margin-bottom:10px">Gegevens op de factuur</h3>
          <div class="velden">
            <label class="vol">Naam<input name="naam" value="${b.naam}" required></label>
            <label class="vol">Adres<textarea name="adres" rows="2">${b.adres || ''}</textarea></label>
            <label>KvK-nummer<input name="kvk" value="${b.kvk || ''}"></label>
            <label>Btw-nummer<input name="btw_nummer" value="${b.btw_nummer || ''}"></label>
            <label>IBAN<input name="iban" value="${b.iban || ''}"></label>
            <label>Factuurvoorvoegsel<input name="factuur_prefix" value="${b.factuur_prefix}" required></label>
          </div>
          <div class="formvoet"><button class="knop primair">Gegevens opslaan</button></div>
        </form>
        <form data-boekhouding="${b.code}">
          <h3 style="margin-bottom:10px">Boekhouding</h3>
          <div class="velden">
            <label class="vol">Pakket<select name="pakket"><option value="">Geen koppeling</option>
              <option value="snelstart" ${bk.pakket === 'snelstart' ? 'selected' : ''}>SnelStart</option><option value="twinfield" ${bk.pakket === 'twinfield' ? 'selected' : ''}>Twinfield</option></select></label>
            ${Object.entries(cfg).map(([k, v]) => isTariefMap(v)
              ? html`<fieldset class="vol" style="border:0;padding:0;margin:0"><legend class="klein-tekst" style="margin-bottom:5px">${LABELS[k] || k}</legend>
                  <div class="velden" style="grid-template-columns:repeat(3,minmax(0,1fr))">${Object.entries(v).map(([t, w]) => html`<label>${t}%<input name="${k}.${t}" value="${w}"></label>`)}</div></fieldset>`
              : typeof v === 'object'
                ? html`<label class="vol">${LABELS[k] || k} <small>(JSON, bv. {"VINONAIR": "2000"})</small><textarea name="${k}" data-json rows="2">${JSON.stringify(v)}</textarea></label>`
                : html`<label>${LABELS[k] || k}<input name="${k}" value="${v}"></label>`)}
          </div>
          <p class="klein-tekst">Laat grootboeknummers en btw-codes controleren door de boekhouder. Sleutels voor SnelStart en Twinfield staan als omgevingsvariabelen op de server, niet hier.</p>
          <div class="formvoet"><button class="knop primair">Boekhouding opslaan</button></div>
        </form>
      </div>
      <div class="inhoud" style="border-top:1px solid var(--line)">
        <h3 style="margin-bottom:6px">Koppelen met apps</h3>
        <p class="klein-tekst" style="margin-top:0">Eigen software en webshops gebruiken de REST-API met deze sleutel. De Bevco-app en Claude gebruiken de MCP-link als connector in claude.ai.</p>
        <div class="velden">
          <label>API-sleutel<span class="sleutel"><input readonly value="••••••••••••••••" data-sleutel="${b.code}"><button type="button" class="knop" data-toon="${b.code}">Toon</button></span></label>
          <label>MCP-link (claude.ai connector)<span class="sleutel"><input readonly value="${basis}/mcp/•••" data-mcp="${b.code}"><button type="button" class="knop" data-kopieer-mcp="${b.code}">Kopieer</button></span></label>
        </div>
        <div style="margin-top:10px"><button type="button" class="knop klein gevaar" data-vernieuw="${b.code}">Nieuwe sleutel maken</button></div>
      </div></section>`;
    })}

    <section class="kaart" style="margin-bottom:16px"><div class="kk"><h2>Claude-app</h2>
        <span class="${beheerMcp ? 'tag ok' : 'tag'}">${beheerMcp ? 'beheerlink actief' : 'geen beheerlink'}</span></div>
      <div class="inhoud">
        <p style="margin-top:0">Met deze link voeg je de wijnvoorraad als connector toe aan je eigen Claude-app. Claude kan dan alles wat beheer kan via de koppeling, en ook <b>ontbrekende wijngegevens opzoeken en invullen</b>. Bijvoorbeeld: <i>"Zoek de ontbrekende gegevens op van alle wijnen met onvolledige wettelijke info en vul ze in."</i></p>
        ${beheerMcp ? html`<div class="velden"><label class="vol">Beheerlink (geheim houden)<span class="sleutel"><input readonly value="${basis}/mcp/•••" id="beheerLink">
            <button type="button" class="knop" id="beheerToon">Toon</button><button type="button" class="knop" id="beheerKopieer">Kopieer</button></span></label></div>
          <ol class="klein-tekst stappenlijst"><li>Open claude.ai → <b>Instellingen → Connectors</b> → <b>Custom connector toevoegen</b>.</li>
            <li>Naam: <i>Wijnvoorraad beheer</i>, URL: de beheerlink hierboven.</li>
            <li>Zet in een gesprek de connector en <b>zoeken op internet</b> aan, en vraag Claude wat je wilt.</li></ol>
          <div class="rij-knoppen"><button type="button" class="knop klein" id="beheerNieuw">Nieuwe link maken</button>
            <button type="button" class="knop klein gevaar" id="beheerIntrekken">Link intrekken</button></div>`
        : html`<button type="button" class="knop primair" id="beheerNieuw">Beheerlink maken</button>`}
        <p class="klein-tekst">Wie deze link heeft, kan via Claude de voorraad en wijngegevens beheren. De link werkt alleen als connector, niet om in te loggen. Trek hem in als hij uitlekt.</p>
      </div></section>

    <div class="raster r2">
      <section class="kaart"><div class="kk"><h2>Locaties</h2><button class="knop klein" id="nieuweLoc">+ Locatie</button></div>
        <ul class="lijstje inhoud">${locaties.map((l) => html`<li><span>${l.naam} <span class="klein-tekst">${l.code}</span></span>
          <button class="knop klein" data-loc="${l.code}" data-naam="${l.naam}">Hernoemen</button></li>`)}</ul></section>
      <section class="kaart"><div class="kk"><h2>Leveranciers</h2><button class="knop klein" id="nieuweLev">+ Leverancier</button></div>
        <ul class="lijstje inhoud">${leveranciers.length ? leveranciers.map((l) => html`<li><span>${l.naam} <span class="klein-tekst">${[l.land, l.contact, l.email].filter(Boolean).join(' · ')}</span></span>
          <button class="knop klein" data-lev="${l.id}">Bewerken</button></li>`) : html`<li class="sub">Nog geen leveranciers.</li>`}</ul></section>
    </div>`);

  el.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.dataset.gegevens) bezig(e.submitter, async () => {
      const d = leesForm(f); for (const k of ['adres', 'kvk', 'btw_nummer', 'iban']) d[k] ??= '';
      await api(`/bedrijven/${f.dataset.gegevens}`, { method: 'PATCH', body: d }); meld('Gegevens opgeslagen'); herlaad();
    });
    if (f.dataset.boekhouding) bezig(e.submitter, async () => {
      const config = {};
      for (const i of $$('input[name],textarea[name]', f)) {
        if (i.dataset.json !== undefined) {
          try { config[i.name] = i.value.trim() ? JSON.parse(i.value) : {}; } catch { throw new Error(`${LABELS[i.name] || i.name}: geen geldige JSON`); }
        } else if (i.name.includes('.')) { const [k, t] = i.name.split('.'); (config[k] ??= {})[t] = i.value; } else config[i.name] = i.value;
      }
      await api(`/bedrijven/${f.dataset.boekhouding}/boekhouding`, { method: 'PUT', body: { pakket: f.pakket.value || null, config } });
      meld('Boekhoudinstellingen opgeslagen'); herlaad();
    });
  });

  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.id === 'beheerToon') { $('#beheerLink', el).value = `${basis}/mcp/${beheerMcp}`; return; }
    if (t.id === 'beheerKopieer') { await navigator.clipboard.writeText(`${basis}/mcp/${beheerMcp}`).then(() => meld('Beheerlink gekopieerd'), () => meld('Kopiëren lukte niet', true)); return; }
    if (t.id === 'beheerNieuw') {
      if (beheerMcp && !(await modal({ titel: 'Nieuwe beheerlink maken?', knop: 'Nieuwe link', opslaan: () => true,
        inhoud: html`<p>De oude link werkt daarna niet meer. Werk de connector in de Claude-app bij met de nieuwe link.</p>` }))) return;
      bezig(t, async () => { await api('/beheer-mcp', { method: 'POST' }); meld('Beheerlink gemaakt'); herlaad(); }); return;
    }
    if (t.id === 'beheerIntrekken') {
      if (!(await modal({ titel: 'Beheerlink intrekken?', knop: 'Intrekken', opslaan: () => true,
        inhoud: html`<p>De connector in de Claude-app werkt daarna niet meer. Je kunt later een nieuwe link maken.</p>` }))) return;
      bezig(t, async () => { await api('/beheer-mcp', { method: 'DELETE' }); meld('Beheerlink ingetrokken'); herlaad(); }); return;
    }
    if (t.dataset.toon) {
      const { api_key } = await api(`/bedrijven/${t.dataset.toon}/sleutel`);
      $(`[data-sleutel="${t.dataset.toon}"]`, el).value = api_key; $(`[data-mcp="${t.dataset.toon}"]`, el).value = `${basis}/mcp/${api_key}`;
      t.textContent = 'Kopieer'; t.dataset.kopieer = api_key; delete t.dataset.toon; return;
    }
    if (t.dataset.kopieer) { await navigator.clipboard.writeText(t.dataset.kopieer).then(() => meld('Gekopieerd'), () => meld('Kopiëren lukte niet; selecteer en kopieer handmatig', true)); return; }
    if (t.dataset.kopieerMcp) {
      const { api_key } = await api(`/bedrijven/${t.dataset.kopieerMcp}/sleutel`);
      await navigator.clipboard.writeText(`${basis}/mcp/${api_key}`).then(() => meld('MCP-link gekopieerd'), () => meld('Kopiëren lukte niet', true)); return;
    }
    if (t.dataset.vernieuw) {
      const ok = await modal({ titel: 'Nieuwe sleutel maken?', knop: 'Vernieuwen', opslaan: () => true,
        inhoud: html`<p>De oude sleutel van ${t.dataset.vernieuw} werkt daarna niet meer. Apps, Shopify-koppelingen en de claude.ai-connector die hem gebruiken moet je bijwerken.</p>` });
      if (ok) bezig(t, async () => { await api(`/bedrijven/${t.dataset.vernieuw}/sleutel`, { method: 'POST' }); meld('Nieuwe sleutel gemaakt'); herlaad(); });
      return;
    }
    if (t.dataset.lev) { if (await leverancierModal(leveranciers.find((l) => l.id === Number(t.dataset.lev)))) herlaad(); return; }
    if (t.id === 'nieuweLev') { if (await leverancierModal()) herlaad(); return; }
    if (t.dataset.loc) {
      const r = await modal({ titel: 'Locatie hernoemen', inhoud: html`<div class="velden"><label class="vol">Naam<input name="naam" required value="${t.dataset.naam}"></label></div>`,
        opslaan: (f) => api(`/locaties/${encodeURIComponent(t.dataset.loc)}`, { method: 'PATCH', body: leesForm(f) }) });
      if (r) { meld('Locatie hernoemd'); herlaad(); }
      return;
    }
    if (t.id === 'nieuweLoc') {
      const r = await modal({ titel: 'Nieuwe locatie', inhoud: html`<div class="velden"><label>Naam<input name="naam" required placeholder="bv. Kelder Bevco"></label><label>Korte code<input name="code" required placeholder="bv. BEVCO-KELDER"></label></div>`,
        opslaan: (f) => api('/locaties', { method: 'POST', body: leesForm(f) }) });
      if (r) { meld('Locatie toegevoegd'); herlaad(); }
      return;
    }
    if (t.id === 'backup') {
      bezig(t, async () => {
        const r = await fetch('/api/backup', { headers: { Authorization: 'Bearer ' + sessie.key } });
        if (!r.ok) throw new Error('Back-up mislukt');
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: `wijnvoorraad-${new Date().toISOString().slice(0, 10)}.db` });
        document.body.append(a); a.click(); a.remove(); meld('Back-up gedownload');
      });
      return;
    }
    if (t.id === 'nieuwBedrijf') {
      const r = await modal({ titel: 'Nieuw bedrijf', inhoud: html`<div class="velden"><label class="vol">Naam<input name="naam" required></label>
          <label>Code <small>(hoofdletters)</small><input name="code" required pattern="[A-Z0-9_\\-]{2,20}" placeholder="bv. EVENTS"></label>
          <label>Factuurvoorvoegsel<input name="factuur_prefix" required placeholder="bv. EVT"></label></div>`,
        opslaan: (f) => api('/bedrijven', { method: 'POST', body: leesForm(f) }) });
      if (r) { meld(`${r.naam} toegevoegd. Vul de gegevens en prijzen in.`); herlaad(); }
    }
  });
}
