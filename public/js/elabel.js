// E-label scannen: QR-code lezen met de camera (of een foto), de pagina laten lezen door onze server
// en de gevonden gegevens na controle in het wijnformulier zetten. Er wordt niets opgeslagen tot je op Opslaan klikt.
import { html, $, $$, api, modal, meld } from './lib.js';
import { ALLERGENEN, VOEDING } from './productinfo.js';

const NAMEN = { ...Object.fromEntries(VOEDING), allergenen: 'Allergenen', ingredienten: 'Ingrediënten', alcohol: 'Alcohol %',
  restsuiker: 'Restsuiker (g/l)', inhoud_cl: 'Inhoud (cl)', bottelaar: 'Bottelaar', bio_controlecode: 'Bio-controlecode',
  keurmerken: 'Keurmerken', e_label_url: 'E-label (link)', ean: 'EAN / barcode' };
const VOLGORDE = ['ingredienten', 'allergenen', ...VOEDING.map(([k]) => k), 'alcohol', 'restsuiker', 'inhoud_cl', 'bottelaar', 'keurmerken', 'bio_controlecode', 'ean', 'e_label_url'];
const nl = (v) => (typeof v === 'number' ? String(v).replace('.', ',') : v);

// ---------- QR-code lezen ----------
let detector = null, jsqrLaden = null;
async function maakLezer() {
  if (!detector && 'BarcodeDetector' in window) {
    try { if ((await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { /* niet bruikbaar */ }
  }
  if (detector) return async (bron) => (await detector.detect(bron))[0]?.rawValue || null;
  jsqrLaden ||= new Promise((ok, fout) => {
    const s = document.createElement('script'); s.src = '/vendor/jsQR.js'; s.onload = () => ok(window.jsQR); s.onerror = () => fout(new Error('QR-lezer kon niet laden'));
    document.head.append(s);
  });
  const jsQR = await jsqrLaden;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (bron) => {
    const bw = bron.videoWidth || bron.width, bh = bron.videoHeight || bron.height;
    if (!bw || !bh) return null;
    const schaal = Math.min(1, 1000 / Math.max(bw, bh));
    canvas.width = Math.round(bw * schaal); canvas.height = Math.round(bh * schaal);
    ctx.drawImage(bron, 0, 0, canvas.width, canvas.height);
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' })?.data || null;
  };
}

// ---------- Stap 1: scannen of link/tekst invoeren ----------
async function vraagElabel(huidigeUrl) {
  let stroom = null, gestopt = false;
  const stop = () => { gestopt = true; stroom?.getTracks().forEach((t) => t.stop()); stroom = null; };
  const wacht = modal({
    titel: 'E-label lezen', knop: 'Gegevens ophalen', inhoud: html`
      <div class="scanner"><video id="scanVideo" playsinline muted></video><div class="scanvak"></div></div>
      <p class="klein-tekst" id="scanStatus">Camera starten…</p>
      <div class="velden">
        <label class="vol">Link van het e-label<input name="url" type="url" inputmode="url" value="${huidigeUrl || ''}" placeholder="wordt ingevuld na het scannen"></label>
        <label class="vol knopachtig">Of kies een foto van de QR-code<input type="file" id="scanFoto" accept="image/*"></label>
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
  maakLezer().then((l) => { lees = l; }).catch(() => { status.textContent = 'De QR-lezer kon niet laden. Vul de link in of plak de tekst.'; });

  // Camera
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia) { status.textContent = 'Geen camera beschikbaar in deze browser. Kies een foto, vul de link in of plak de tekst.'; video.closest('.scanner').hidden = true; return; }
    try {
      stroom = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (gestopt) return stop();
      video.srcObject = stroom; await video.play();
      status.textContent = 'Richt de camera op de QR-code van het e-label.';
      const tik = async () => {
        if (gestopt || !stroom) return;
        try { if (lees && video.readyState >= 2) { const t = await lees(video); if (t && gevonden(t)) return; } } catch { /* volgend beeld */ }
        setTimeout(tik, 200);
      };
      tik();
    } catch (e) {
      video.closest('.scanner').hidden = true;
      status.textContent = e.name === 'NotAllowedError' ? 'Geen toegang tot de camera. Geef toestemming, of kies een foto van de QR-code.'
        : 'Camera niet beschikbaar. Kies een foto van de QR-code, vul de link in of plak de tekst.';
    }
  })();

  // Foto
  $('#scanFoto', f).onchange = async (e) => {
    const bestand = e.target.files[0]; if (!bestand) return;
    status.textContent = 'Foto lezen…';
    try {
      const l = lees || (lees = await maakLezer());
      const beeld = await createImageBitmap(bestand);
      const t = await l(beeld);
      if (!t) status.textContent = 'Geen QR-code gevonden op deze foto. Probeer een scherpere foto van dichterbij.';
      else gevonden(t);
    } catch { status.textContent = 'Deze foto kon niet worden gelezen.'; }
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
