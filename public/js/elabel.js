// E-label scannen: QR-code lezen met de camera (of een foto), de pagina laten lezen door onze server
// en de gevonden gegevens na controle in het wijnformulier zetten. Er wordt niets opgeslagen tot je op Opslaan klikt.
import { html, zet, $, $$, api, modal, meld } from './lib.js';
import { ALLERGENEN, VOEDING } from './productinfo.js';

const NAMEN = { ...Object.fromEntries(VOEDING), allergenen: 'Allergenen', ingredienten: 'Ingrediënten', alcohol: 'Alcohol %',
  restsuiker: 'Restsuiker (g/l)', inhoud_cl: 'Inhoud (cl)', bottelaar: 'Bottelaar', bio_controlecode: 'Bio-controlecode',
  keurmerken: 'Keurmerken', e_label_url: 'E-label (link)', ean: 'EAN / barcode' };
const VOLGORDE = ['ingredienten', 'allergenen', ...VOEDING.map(([k]) => k), 'alcohol', 'restsuiker', 'inhoud_cl', 'bottelaar', 'keurmerken', 'bio_controlecode', 'ean', 'e_label_url'];
const nl = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : v);

// ---------- QR-code lezen ----------
// Een QR-code op een etiket is vaak maar 1 à 1,5 cm. Daarom lezen we niet alleen het hele beeld (verkleind),
// maar ook uitsneden op volle resolutie: dan blijft een kleine code groot genoeg om te herkennen.
let detector = null, jsqrLaden = null;
const rust = () => new Promise((r) => setTimeout(r));
async function maakLezer() {
  if (!detector && 'BarcodeDetector' in window) {
    try { if ((await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { /* niet bruikbaar */ }
  }
  let jsQR = null;
  if (!detector) {
    jsqrLaden ||= new Promise((ok, fout) => {
      const s = document.createElement('script'); s.src = '/vendor/jsQR.js'; s.onload = () => ok(window.jsQR); s.onerror = () => fout(new Error('QR-lezer kon niet laden'));
      document.head.append(s);
    });
    jsQR = await jsqrLaden;
  }
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  // Eén stuk van het beeld lezen: [x, y, b, h] als fractie van het beeld, max = grootste zijde in pixels
  const stuk = async (bron, bw, bh, [x, y, b, h], max) => {
    const sw = bw * b, sh = bh * h, schaal = Math.min(1, max / Math.max(sw, sh));
    canvas.width = Math.max(1, Math.round(sw * schaal)); canvas.height = Math.max(1, Math.round(sh * schaal));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bron, bw * x, bh * y, sw, sh, 0, 0, canvas.width, canvas.height);
    if (detector) return (await detector.detect(canvas))[0]?.rawValue || null;
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' })?.data || null;
  };
  let beurt = 0;
  return async (bron, { grondig = false } = {}) => {
    const bw = bron.videoWidth || bron.width, bh = bron.videoHeight || bron.height;
    if (!bw || !bh) return null;
    const kort = Math.min(bw, bh), mid = (f) => [(1 - f * kort / bw) / 2, (1 - f * kort / bh) / 2, f * kort / bw, f * kort / bh];
    if (!grondig) {
      // Camerabeeld: afwisselend het midden (waar het kader staat) op volle resolutie en het hele beeld
      beurt++;
      const delen = beurt % 3 === 0 ? [[[0, 0, 1, 1], 1000]] : beurt % 3 === 1 ? [[mid(0.6), 900]] : [[mid(0.35), 700]];
      for (const [d, max] of delen) { const t = await stuk(bron, bw, bh, d, max); if (t) return t; }
      return null;
    }
    // Foto: steeds kleinere uitsneden, daarna overlappende tegels over de hele foto
    const passen = [[[0, 0, 1, 1], 1600], [mid(0.5), 1400], [mid(0.3), 1000], [mid(0.18), 800], [[0, 0, 1, 1], 2600]];
    for (const ty of [0, 0.25, 0.5]) for (const tx of [0, 0.25, 0.5]) passen.push([[tx, ty, 0.5, 0.5], 1300]);
    for (const [d, max] of passen) { const t = await stuk(bron, bw, bh, d, max); if (t) return t; await rust(); }
    return null;
  };
}

// ---------- Stap 1: scannen of link/tekst invoeren ----------
async function vraagElabel(huidigeUrl) {
  let stroom = null, gestopt = false, bezigMetFoto = false;
  const stop = () => { gestopt = true; stroom?.getTracks().forEach((t) => t.stop()); stroom = null; };
  const wacht = modal({
    titel: 'E-label lezen', knop: 'Gegevens ophalen', inhoud: html`
      <div class="scanner"><video id="scanVideo" playsinline muted></video><div class="scanvak"></div></div>
      <div class="scanbediening" id="scanBediening" hidden>
        <label class="zoom" id="zoomVak" hidden>Zoom <input type="range" id="scanZoom"></label>
        <button type="button" class="knop klein" id="scanLamp" hidden>Lamp aan</button>
        <select id="scanCamera" class="klein" aria-label="Camera" hidden></select>
      </div>
      <p class="klein-tekst" id="scanStatus">Camera starten…</p>
      <p class="klein-tekst tip">Kleine QR-code? Houd de telefoon op 15 à 20 cm afstand en zoom in. Blijft het beeld wazig, gebruik dan <b>Foto maken</b>: de gewone camera stelt wel scherp, en de foto wordt op volle resolutie gelezen.</p>
      <div class="fotoknoppen">
        <label class="knop primair">Foto maken<input type="file" id="scanFoto" accept="image/*" capture="environment" hidden></label>
        <label class="knop">Foto uit galerij<input type="file" id="scanGalerij" accept="image/*" hidden></label>
      </div>
      <div class="velden">
        <label class="vol">Link van het e-label <small>(of scan de QR-code met de camera-app van je telefoon en plak de link)</small>
          <span class="invoer-met-knop"><input name="url" type="url" inputmode="url" value="${huidigeUrl || ''}" placeholder="https://…">
          <button type="button" class="knop" id="scanPlak">Plakken</button></span></label>
      </div>
      <details class="plakken"><summary>Lukt het niet? Plak de tekst van het e-label</summary>
        <p class="klein-tekst">Open het e-label op je telefoon, selecteer alle tekst, kopieer die en plak hem hieronder.</p>
        <textarea name="tekst" rows="5" placeholder="Ingrediënten… Voedingswaarde per 100 ml…"></textarea></details>`,
    opslaan: async (f) => {
      const url = f.url.value.trim(), tekst = f.tekst.value.trim();
      if (!url && !tekst) { meld('Scan de QR-code, vul de link in of plak de tekst.', true); return false; }
      const r = await api('/elabel', { method: 'POST', body: tekst ? { tekst } : { url } });
      stop();
      return r;
    },
  });
  const f = $('#modalForm'), status = $('#scanStatus', f), video = $('#scanVideo', f);
  document.activeElement?.blur(); // geen toetsenbord op de telefoon bij het openen
  const gevonden = (tekst) => {
    if (!/^https?:\/\//i.test(tekst)) { status.textContent = `QR-code gelezen, maar dit is geen link: ${tekst.slice(0, 80)}`; return false; }
    stop(); f.url.value = tekst; status.textContent = 'QR-code gelezen. Gegevens ophalen…';
    f.requestSubmit($('button[value=ok]', f));
    return true;
  };
  let lees = null;
  const lezer = maakLezer().then((l) => (lees = l)).catch(() => { status.textContent = 'De QR-lezer kon niet laden. Vul de link in of plak de tekst.'; return null; });

  // Camera
  const geenCamera = (tekst) => { video.closest('.scanner').hidden = true; $('#scanBediening', f).hidden = true; status.textContent = tekst; };
  const bediening = (spoor) => {
    const kan = spoor.getCapabilities?.() || {}, inst = spoor.getSettings?.() || {};
    const zetten = (c) => spoor.applyConstraints({ advanced: [c] }).catch(() => {});
    if (kan.focusMode?.includes('continuous')) zetten({ focusMode: 'continuous' });
    if (kan.zoom && kan.zoom.max > kan.zoom.min) {
      const z = $('#scanZoom', f);
      Object.assign(z, { min: kan.zoom.min, max: Math.min(kan.zoom.max, 8), step: kan.zoom.step || 0.1 });
      // Standaard iets ingezoomd: dan kun je verder weg houden, binnen het bereik waarop de camera scherpstelt
      z.value = Math.min(Math.max(kan.zoom.min, 2), z.max);
      zetten({ zoom: Number(z.value) });
      z.oninput = () => zetten({ zoom: Number(z.value) });
      $('#zoomVak', f).hidden = false;
    }
    if (kan.torch) {
      const l = $('#scanLamp', f); let aan = false; l.hidden = false;
      l.onclick = () => { aan = !aan; zetten({ torch: aan }); l.textContent = aan ? 'Lamp uit' : 'Lamp aan'; };
    }
    $('#scanBediening', f).hidden = $$('#scanBediening > :not([hidden])', f).length === 0;
    return inst.deviceId;
  };
  const camerasTonen = async (huidig) => {
    const cams = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput');
    if (cams.length < 2) return;
    const sel = $('#scanCamera', f);
    zet(sel, cams.map((c, i) => html`<option value="${c.deviceId}" ${c.deviceId === huidig ? 'selected' : ''}>${c.label || `Camera ${i + 1}`}</option>`));
    sel.hidden = false; $('#scanBediening', f).hidden = false;
    sel.onchange = () => starten({ deviceId: { exact: sel.value } });
  };
  const starten = async (keuze) => {
    stroom?.getTracks().forEach((t) => t.stop());
    stroom = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { ...(keuze || { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (gestopt) return stop();
    video.srcObject = stroom; await video.play();
    return bediening(stroom.getVideoTracks()[0]);
  };
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia) return geenCamera('Geen live camera in deze browser. Gebruik Foto maken, vul de link in of plak de tekst.');
    try {
      const id = await starten();
      if (gestopt) return;
      camerasTonen(id);
      status.textContent = 'Richt het kader op de QR-code van het e-label.';
      const tik = async () => {
        if (gestopt || !stroom) return;
        try { if (lees && !bezigMetFoto && video.readyState >= 2) { const t = await lees(video); if (t && gevonden(t)) return; } } catch { /* volgend beeld */ }
        setTimeout(tik, 120);
      };
      tik();
    } catch (e) {
      geenCamera(e.name === 'NotAllowedError' ? 'Geen toegang tot de camera. Gebruik Foto maken, of geef de browser toestemming voor de camera.'
        : 'Live camera niet beschikbaar. Gebruik Foto maken, vul de link in of plak de tekst.');
    }
  })();

  // Foto (gewone camera-app of galerij): grondig lezen op volle resolutie
  const fotoLezen = async (e) => {
    const bestand = e.target.files[0]; if (!bestand) return;
    bezigMetFoto = true; status.textContent = 'Foto lezen…';
    try {
      const l = lees || await lezer;
      if (!l) return;
      const beeld = await createImageBitmap(bestand);
      const t = await l(beeld, { grondig: true });
      beeld.close?.();
      if (!t) status.textContent = 'Geen QR-code gevonden op deze foto. Zorg dat de code scherp is: tik op het scherm om scherp te stellen, of houd iets verder weg en zoom in.';
      else gevonden(t);
    } catch { status.textContent = 'Deze foto kon niet worden gelezen.'; } finally { bezigMetFoto = false; e.target.value = ''; }
  };
  $('#scanFoto', f).onchange = fotoLezen;
  $('#scanGalerij', f).onchange = fotoLezen;

  // Link plakken uit het klembord (bv. na scannen met de camera-app van de telefoon)
  $('#scanPlak', f).onclick = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (/^https?:\/\//i.test(t)) { f.url.value = t; status.textContent = 'Link geplakt. Klik op Gegevens ophalen.'; }
      else meld('Het klembord bevat geen link.', true);
    } catch { f.url.focus(); meld('Plakken lukte niet automatisch. Houd het veld ingedrukt en kies Plakken.', true); }
  };

  const r = await wacht;
  stop();
  return r;
}

// ---------- Stap 2: voorstel tonen en overnemen ----------
function huidig(form, veld) {
  if (veld === 'allergenen' || veld === 'keurmerken') {
    const pre = veld === 'allergenen' ? 'al_' : 'km_';
    return $$(`input[type=checkbox][name^="${pre}"]`, form).filter((c) => c.checked).map((c) => c.name.slice(pre.length)).join(',');
  }
  return form.elements.namedItem(veld)?.value ?? '';
}
const toon = (veld, w) => (veld === 'allergenen' ? String(w).split(',').filter(Boolean).map((a) => ALLERGENEN.find(([k]) => k === a)?.[1].split(' (')[0] || a).join(', ')
  : veld === 'keurmerken' ? String(w).split(',').filter(Boolean).join(', ') : nl(w));
const gelijk = (veld, a, b) => {
  if (veld === 'allergenen' || veld === 'keurmerken') { const s = (x) => String(x).split(',').filter(Boolean).sort().join(','); return s(a) === s(b); }
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase() || (a !== '' && Number(a) === Number(b));
};
function zetIn(form, veld, waarde) {
  const markeer = (el) => { (el.closest('label') || el).classList.add('gewijzigd'); el.dispatchEvent(new Event('input', { bubbles: true })); };
  if (veld === 'allergenen' || veld === 'keurmerken') {
    const pre = veld === 'allergenen' ? 'al_' : 'km_', nieuw = String(waarde).split(',');
    for (const c of $$(`input[type=checkbox][name^="${pre}"]`, form)) {
      const aan = veld === 'allergenen' ? nieuw.includes(c.name.slice(pre.length)) : c.checked || nieuw.includes(c.name.slice(pre.length));
      if (c.checked !== aan) { c.checked = aan; markeer(c); }
    }
    return;
  }
  const el = form.elements.namedItem(veld);
  if (!el || el.readOnly) return;
  el.value = waarde; markeer(el);
}

async function voorstel(form, r) {
  const velden = VOLGORDE.filter((k) => r.velden[k] != null && form.elements.namedItem(k) !== null || (['allergenen', 'keurmerken'].includes(k) && r.velden[k] != null));
  const nuttig = velden.filter((k) => k !== 'e_label_url');
  if (!nuttig.length) {
    if (r.velden.e_label_url && !huidig(form, 'e_label_url')) zetIn(form, 'e_label_url', r.velden.e_label_url);
    meld(r.melding || 'Er zijn geen gegevens herkend. Plak eventueel de tekst van het e-label.', true);
    return;
  }
  const rijen = velden.map((k) => {
    const nu = huidig(form, k), nieuw = r.velden[k];
    const zelfde = nu !== '' && gelijk(k, nu, nieuw);
    const aan = nu === '' || (k === 'allergenen' && String(nieuw).split(',').length > String(nu).split(',').filter(Boolean).length && String(nu).split(',').filter(Boolean).every((a) => String(nieuw).includes(a)));
    return { k, nu, nieuw, zelfde, aan };
  });
  await modal({
    titel: 'Gevonden op het e-label', knop: 'Overnemen in formulier', breed: true, inhoud: html`
      <p class="klein-tekst">Vink aan wat je wilt overnemen. Bestaande waarden zijn standaard niet aangevinkt. Er wordt pas iets opgeslagen als je daarna op <b>Opslaan</b> klikt.</p>
      ${r.melding ? html`<div class="melding let">${r.melding}</div>` : ''}
      <div class="tabel"><table class="elabel"><thead><tr><th></th><th>Veld</th><th>Gevonden</th><th>Nu</th></tr></thead><tbody>
      ${rijen.map(({ k, nu, nieuw, zelfde, aan }) => html`<tr class="${zelfde ? 'zelfde' : ''}">
        <td><input type="checkbox" name="neem_${k}" ${aan && !zelfde ? 'checked' : ''} ${zelfde ? 'disabled' : ''} aria-label="${NAMEN[k] || k} overnemen"></td>
        <td>${NAMEN[k] || k}</td>
        <td><b>${toon(k, nieuw)}</b>${r.uitleg?.[k] && r.uitleg[k] !== String(nieuw) ? html`<div class="klein-tekst bron" title="${r.uitleg[k]}">${r.uitleg[k]}</div>` : ''}</td>
        <td class="klein-tekst">${zelfde ? 'al ingevuld' : nu === '' ? '—' : toon(k, nu)}</td></tr>`)}
      </tbody></table></div>`,
    opslaan: (f) => {
      let n = 0;
      for (const { k, nieuw } of rijen) if (f[`neem_${k}`]?.checked) { zetIn(form, k, nieuw); n++; }
      meld(n ? `${n} ${n === 1 ? 'veld' : 'velden'} overgenomen. Controleer ze (geel gemarkeerd) en klik op Opslaan.` : 'Niets overgenomen.');
      if (n) $('.gewijzigd', form)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    },
  });
}

export function elabelKnop(form) {
  const knop = $('#elabelScan', form);
  if (!knop) return;
  knop.onclick = async () => {
    const r = await vraagElabel(form.e_label_url?.value);
    if (r) await voorstel(form, r);
  };
}
