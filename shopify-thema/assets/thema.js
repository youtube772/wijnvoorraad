(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const body = document.body;
  const euro = (cent) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' }).format(cent / 100);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  let klok;
  function melding(html) {
    const t = $('#toast');
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(klok);
    klok = setTimeout(() => { t.hidden = true; }, 6000);
  }

  // Leg één of meer varianten in het mandje: [{ id, quantity }]
  async function inMandje(items, naam) {
    try {
      const r = await fetch(`${body.dataset.cartAdd}.js`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ items }) });
      const uit = await r.json().catch(() => ({}));
      if (!r.ok) { melding(esc(uit.description || 'Toevoegen lukte niet. Probeer het opnieuw.')); return; }
      const mandje = await (await fetch(`${body.dataset.cartUrl}.js`, { headers: { Accept: 'application/json' } })).json();
      $('#mandje-aantal').textContent = mandje.item_count;
      melding(`<span>${esc(naam)} ligt in je mandje.</span> <a href="${body.dataset.cartUrl}">Bekijk mandje</a>`);
    } catch {
      melding('Geen verbinding. Probeer het opnieuw.');
    }
  }

  function toonTotaal() {
    const vorm = $('#koop'), uit = $('#totaal');
    if (!vorm || !uit) return;
    const blok = $('[data-staffel]', vorm);
    const aantal = Math.max(1, Number(vorm.elements.quantity.value) || 1);
    if (!blok) return;
    const treden = blok.dataset.staffel.split(',').map((t) => t.split(':').map(Number)).filter(([n, p]) => n > 0 && p > 0);
    const procent = treden.reduce((beste, [n, p]) => (aantal >= n ? Math.max(beste, p) : beste), 0);
    const totaal = Math.round(Number(blok.dataset.prijs) * aantal * (1 - procent / 100));
    uit.textContent = aantal > 1 ? `${aantal} flessen: ${euro(totaal)}${procent ? ` (${procent}% voordeel)` : ''}` : '';
    blok.querySelectorAll('[data-aantal]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.aantal) === aantal)));
  }

  document.addEventListener('click', (e) => {
    const knop = e.target.closest('button');
    if (!knop) return;
    if (knop.matches('.menuknop')) {
      const open = knop.getAttribute('aria-expanded') !== 'true';
      knop.setAttribute('aria-expanded', String(open));
      $('#menu').classList.toggle('open', open);
    } else if (knop.dataset.voegToe) {
      knop.disabled = true;
      inMandje(knop.dataset.voegToe.split(',').map((id) => ({ id: Number(id), quantity: 1 })), knop.dataset.naam).finally(() => { knop.disabled = false; });
    } else if (knop.dataset.stap) {
      const veld = $('input', knop.parentElement);
      veld.value = Math.max(Number(veld.min) || 0, (Number(veld.value) || 0) + Number(knop.dataset.stap));
      veld.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (knop.dataset.aantal) {
      const veld = $('#koop').elements.quantity;
      veld.value = knop.dataset.aantal;
      toonTotaal();
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.name === 'quantity') toonTotaal();
    if (e.target.name === 'updates[]') { const f = e.target.form; clearTimeout(f.klok); f.klok = setTimeout(() => f.requestSubmit($('[name=update]', f)), 700); }
    const filters = e.target.closest('[data-filters]');
    if (filters) filters.requestSubmit();
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    // f.id zou hier het verborgen veld 'id' zijn, vandaar matches
    if (f.matches('#koop')) {
      e.preventDefault();
      inMandje([{ id: Number(f.elements.id.value), quantity: Math.max(1, Number(f.elements.quantity.value) || 1) }], $('h1').textContent);
    }
    // Lege filtervelden niet in het adres zetten
    if (f.matches('[data-filters]')) f.querySelectorAll('input[type=number]').forEach((i) => { i.disabled = !i.value; });
  });

  const filterBlok = $('[data-filter-blok]');
  if (filterBlok && matchMedia('(min-width: 900px)').matches && filterBlok.querySelector('fieldset')) filterBlok.open = true;

  const lijktOp = $('#lijkt-op');
  if (lijktOp && !lijktOp.children.length) {
    fetch(lijktOp.dataset.url).then((r) => (r.ok ? r.text() : '')).then((html) => {
      const nieuw = new DOMParser().parseFromString(html, 'text/html').querySelector('#lijkt-op');
      if (nieuw) lijktOp.innerHTML = nieuw.innerHTML;
    }).catch(() => {});
  }

  // Herroepen: eerst controleren, dan bevestigen
  const herroep = $('[data-stap-een]');
  if (herroep) {
    const f = herroep.closest('form'), twee = $('[data-stap-twee]', f);
    const wissel = (naarTwee) => { herroep.hidden = naarTwee; twee.hidden = !naarTwee; };
    const verder = () => {
      if (!f.reportValidity()) return;
      $('[data-overzicht]', f).innerHTML = [...herroep.querySelectorAll('label')].map((l) => `<div><dt>${esc(l.firstChild.textContent)}</dt><dd>${esc($('input,textarea', l).value)}</dd></div>`).join('');
      wissel(true);
      $('h2', twee).scrollIntoView({ block: 'center' });
    };
    $('[data-controleer]', f).addEventListener('click', verder);
    $('[data-terug]', f).addEventListener('click', () => wissel(false));
    f.addEventListener('submit', (e) => { if (twee.hidden) { e.preventDefault(); verder(); } });
  }

  window.vinonair = { euro, esc };
})();
