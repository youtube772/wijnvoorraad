// Wijnkompas en 'wijn bij je gerecht'. Beide kiezen alleen uit wijnen die op voorraad zijn.
(() => {
  const { euro, esc } = window.vinonair;
  const $ = (s) => document.querySelector(s);

  // Deze namen staan ook in het metaveld wijn.gerechten
  const GERECHTEN = ['Borrel & hapjes', 'Oesters & schaaldieren', 'Gerookte zalm & vis', 'Kreeft & romige vis', 'Salades, groente & geitenkaas', 'Aziatisch & licht pittig', 'Gevogelte', 'Rund & van de grill', 'Wild & stoofvlees', 'Pasta, pizza & Italiaans', 'Kaasplank', 'Dessert & chocolade'];
  const STIJLEN = {
    fris: ['Fris & licht', 'Strak, sprankelend, citrus en mineraal', { body: 2, fris: 4.6, fruit: 3, hout: 1, kruid: 1.4, mineraal: 4, tannine: 1.6 }],
    fruit: ['Fruitig & sappig', 'Rijp fruit, soepel en makkelijk te drinken', { body: 3, fris: 3.2, fruit: 4.6, hout: 1.4, kruid: 2, mineraal: 2, tannine: 2.4 }],
    vol: ['Vol & rond', 'Romig, zacht, soms met een toets van hout', { body: 4.5, fris: 2.6, fruit: 3.6, hout: 3.6, kruid: 2.4, mineraal: 2, tannine: 3 }],
    krachtig: ['Krachtig & kruidig', 'Stevig, specerijen, lang in de afdronk', { body: 4.6, fris: 2.6, fruit: 3.4, hout: 3.2, kruid: 4.2, mineraal: 2.2, tannine: 4.4 }],
    weet: ['Weet ik niet', 'Kies maar voor me', null],
  };
  const BUDGET = [['Tot €10', 0, 1000], ['€10 – €20', 1000, 2000], ['€20 – €35', 2000, 3500], ['€35 – €60', 3500, 6000], ['Geen grens', 0, Infinity]];
  const KLEUREN = { egal: ['Maakt niet uit', 'Kies wat het best past'], bubbels: ['Bubbels', 'Champagne en cava'], wit: ['Wit', ''], rose: ['Rosé', ''], rood: ['Rood', ''] };
  const DOELEN = { eten: ['Bij het eten', 'Een wijn die past bij wat je kookt'], borrel: ['Borrel of aperitief', 'Iets lekkers om zo te drinken'], cadeau: ['Cadeau geven', 'Een fles die indruk maakt'], ontdek: ['Iets nieuws ontdekken', 'Een wijn die je nog niet kent'] };

  const kleurVan = (w) => ({ champagne: 'bubbels', mousserend: 'bubbels', 'rosé': 'rose' })[w.soort] || w.soort;
  const lijst = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
  // 'Salades, groente & geitenkaas' bevat zelf een komma, dus zoek op de hele naam
  const past = (w, naam) => String(w.gerechten).toLowerCase().includes(naam.toLowerCase());

  let wijnen;
  const laad = () => (wijnen ||= fetch(document.body.dataset.wijndata, { headers: { Accept: 'text/html' } })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch((e) => { wijnen = null; throw e; }));

  // 0 tot 1: hoe goed lijkt het smaakprofiel op de gekozen stijl; null als het profiel ontbreekt
  function smaakMatch(w, stijl) {
    if (!stijl || !w.smaak.body) return null;
    const assen = ['body', 'fris', 'fruit', 'hout', 'kruid', 'mineraal', ...(w.soort === 'rood' ? ['tannine'] : [])].filter((a) => w.smaak[a]);
    const afstand = Math.sqrt(assen.reduce((s, a) => s + (w.smaak[a] - stijl[a]) ** 2, 0) / assen.length);
    return Math.max(0, 1 - afstand / 4.5);
  }

  const kaart = (w, label, redenen) => `<article class="advies">
    <div class="advies-beeld">${w.foto ? `<img src="${esc(w.foto)}" alt="" loading="lazy">` : `<span class="stip ${esc(kleurVan(w))}"></span>`}</div>
    <div><span class="label vol">${esc(label)}</span><h3><a href="${esc(w.url)}">${esc(w.naam)}</a></h3>
    <p class="sub">${[w.producent, w.regio, w.land].filter(Boolean).map(esc).join(' · ')}</p>
    <ul>${redenen.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <p class="prijs"><strong>${euro(w.prijs)}</strong></p>
    <div class="knoppen"><button type="button" class="knop" data-voeg-toe="${Number(w.id)}" data-naam="${esc(w.naam)}">In mandje</button><a class="tekstlink" href="${esc(w.url)}">Meer over deze wijn</a></div></div></article>`;
  const storing = '<p class="fout">De wijnen konden niet worden geladen. Ververs de pagina en probeer het opnieuw.</p>';

  // ---------- wijnkompas ----------
  const doos = $('#kompas');
  if (doos) {
    let k = {}, stap = 0;
    const stappen = () => ['doel', ...(k.doel === 'eten' ? ['gerecht'] : []), 'kleur', 'stijl', 'budget'];
    const optie = (w, t, d = '') => `<button type="button" class="optie" data-antwoord="${w}"><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}</button>`;
    const vragen = {
      doel: ['Waar zoek je een wijn voor?', () => Object.entries(DOELEN).map(([w, [t, d]]) => optie(w, t, d))],
      gerecht: ['Wat eet je?', () => GERECHTEN.map((n, i) => optie(i, n))],
      kleur: ['Heb je voorkeur voor een kleur?', () => Object.entries(KLEUREN).map(([w, [t, d]]) => optie(w, t, d))],
      stijl: ['Wat drink je graag?', () => Object.entries(STIJLEN).map(([w, [t, d]]) => optie(w, t, d))],
      budget: ['Wat wil je per fles uitgeven?', () => BUDGET.map(([t], i) => optie(i, t))],
    };

    function beoordeel(w) {
      let punten = 0; const waarom = [];
      const match = smaakMatch(w, STIJLEN[k.stijl]?.[2]);
      if (k.doel === 'eten' && k.gerecht != null && past(w, GERECHTEN[k.gerecht])) { punten += 1.1; waarom.push(`Past bij ${GERECHTEN[k.gerecht].toLowerCase()}`); }
      if (k.doel === 'borrel' && (past(w, GERECHTEN[0]) || (w.smaak.body && w.smaak.body <= 3))) { punten += 0.9; waarom.push('Licht genoeg om zonder eten te drinken'); }
      if (k.doel === 'cadeau') {
        if (w.score) { punten += 0.6; waarom.push(`Beoordeeld met ${w.score}`); }
        if (w.soort === 'champagne') { punten += 0.4; waarom.push('Champagne: altijd feestelijk'); }
        punten += w.smaak.afdronk * 0.12;
      }
      if (k.doel === 'ontdek') { punten += (Number(w.id) % 5) * 0.08; if (w.druiven) waarom.push(`${lijst(w.druiven)[0]} uit ${w.regio || w.land}`); }
      if (match != null) { punten += match * 1.4; if (match > 0.7) waarom.push(`${match > 0.8 ? 'Precies jouw stijl' : 'Dicht bij jouw stijl'}: ${STIJLEN[k.stijl][0].toLowerCase()}`); }
      if (w.tonen) waarom.push(`Je proeft ${lijst(w.tonen).slice(0, 3).join(', ')}`);
      return { w, punten, waarom: waarom.slice(0, 3) };
    }

    function uitslag(alle) {
      const [naam, van, tot] = BUDGET[k.budget ?? 4];
      const goed = alle.filter((w) => !k.kleur || k.kleur === 'egal' || kleurVan(w) === k.kleur);
      let binnen = goed.filter((w) => w.prijs >= van && w.prijs <= tot), ruimer = false;
      if (binnen.length < 3 && goed.length > binnen.length) { binnen = goed.filter((w) => w.prijs >= van * 0.8 && w.prijs <= tot * 1.25); ruimer = true; }
      const rij = binnen.map(beoordeel).sort((a, b) => b.punten - a.punten);
      if (!rij.length) return `<h1>Geen wijn gevonden</h1><p>Met deze keuzes hebben we nu niets op voorraad. Probeer een andere kleur of een ruimer budget.</p>`;
      const top = rij[0], rest = rij.slice(1);
      const koop = rest.find((x) => x.w.prijs < top.w.prijs && x.punten >= top.punten * 0.8) || rest[0];
      const anders = rest.find((x) => x !== koop && (x.w.land !== top.w.land || x.w.soort !== top.w.soort)) || rest.find((x) => x !== koop);
      return `<h1>Deze wijnen raden we je aan</h1>${ruimer ? `<p>Voor ${esc(naam.toLowerCase())} vonden we weinig, dus we kijken iets ruimer.</p>` : ''}`
        + kaart(top.w, 'Onze tip', top.waarom) + (koop ? kaart(koop.w, koop.w.prijs < top.w.prijs ? 'Voordeliger' : 'Ook een aanrader', koop.waarom) : '') + (anders ? kaart(anders.w, 'Iets anders proberen', anders.waarom) : '');
    }

    async function teken(focus = true) {
      const s = stappen();
      if (stap < s.length) {
        const [vraag, opties] = vragen[s[stap]];
        doos.innerHTML = `<p class="stappen">Vraag ${stap + 1} van ${s.length}</p><h1 tabindex="-1">${vraag}</h1><div class="opties">${opties().join('')}</div><div class="knoppen">${stap ? '<button type="button" class="knop-licht" data-terug>Terug</button>' : ''}</div>`;
      } else {
        doos.innerHTML = '<p class="laden">Even proeven…</p>';
        try { doos.innerHTML = uitslag(await laad()); } catch { doos.innerHTML = `<h1>Dat lukte niet</h1>${storing}`; }
        doos.insertAdjacentHTML('beforeend', '<div class="knoppen"><button type="button" class="knop-licht" data-opnieuw>Opnieuw kiezen</button></div>');
        doos.querySelector('h1').tabIndex = -1;
      }
      if (focus) doos.querySelector('h1').focus();
    }
    doos.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.antwoord != null) {
        const naam = stappen()[stap];
        k[naam] = b.dataset.antwoord;
        if (naam === 'doel' && k.doel !== 'eten') delete k.gerecht;
        stap++; teken();
      } else if ('terug' in b.dataset) { stap--; teken(); } else if ('opnieuw' in b.dataset) { k = {}; stap = 0; teken(); }
    });
    teken(false);
    laad().catch(() => {});
  }

  // ---------- wijn bij je gerecht ----------
  const vorm = $('#gerecht');
  if (vorm) {
    // Trefwoorden -> gerechten (index in GERECHTEN), belangrijkste eerst. Korte woorden alleen als heel woord.
    const TREFWOORDEN = [
      [/oester|mossel|garna|gamba|kreeft|krab|langoust|schaaldier|coquill|scampi/, [1, 2, 3]],
      [/zalm|tonijn|kabeljauw|\bvis|forel|makreel|sushi|zeetong|zeebaars|dorade|heilbot|ansjovis/, [2, 3, 1]],
      [/(?<!slag)room|beurre|hollandaise|romig/, [3, 10]],
      [/salade|groente|asperge|geitenkaas|courgette|tomaat|feta|venkel|erwt/, [4]],
      [/curry|thai|pittig|chili|sambal|gember|\bsoja|\bwok|ramen|aziat|indisch|kimchi|teriyaki|szechuan/, [5]],
      [/\bkip|kalkoen|\beend|parelhoen|gevogelte|fazant|\bduif/, [6]],
      [/steak|biefstuk|rundvlees|entrec|ribeye|burger|\bbbq|barbecue|\bgrill|\blam|tournedos|ossenhaas/, [7]],
      [/\bwild\b|\bhert|\bree\b|zwijn|\bhaas\b|stoof|ragout|ossobuco|bourguignon|sukade|draadjes/, [8]],
      [/pasta|pizza|spaghetti|lasagne|risotto|tagliatelle|carbonara|bolognese|ravioli|gnocchi|italiaans/, [9]],
      [/(?<!geiten)kaas\b|kaasplank|\bbrie|comté|roquefort|gorgonzola|camembert|manchego/, [10]],
      [/chocola|slagroom|\btaart|dessert|tiramisu|crème brûlée|\bijs\b|aardbei|\bcake|toetje|bavarois/, [11]],
      [/borrel|hapje|tapas|bitterbal|\bchips|olijven|charcuterie|\bham\b|worst/, [0]],
      [/paddenst|champign|truffel|cantharel|eekhoorn/, [6, 9]],
    ];
    const uit = $('#gerecht-uit');
    vorm.addEventListener('click', (e) => {
      const b = e.target.closest('[data-idee]');
      if (b) { $('#gerecht-tekst').value = b.dataset.idee; vorm.requestSubmit(); }
    });
    vorm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const tekst = $('#gerecht-tekst').value.toLowerCase(), gewicht = new Map();
      TREFWOORDEN.forEach(([re, ds]) => { if (re.test(tekst)) ds.forEach((d, i) => gewicht.set(d, (gewicht.get(d) || 0) + 3 - i)); });
      if (!gewicht.size) { uit.innerHTML = '<h2>Dit gerecht herken ik niet</h2><p>Noem de belangrijkste ingrediënten, zoals "zalm met citroen" of "stoofvlees met rode wijn".</p>'; return; }
      uit.innerHTML = '<p class="laden">Even proeven…</p>';
      let alle;
      try { alle = await laad(); } catch { uit.innerHTML = storing; return; }
      const rij = alle.map((w) => {
        const raak = [...gewicht].filter(([d]) => past(w, GERECHTEN[d])).sort((a, b) => b[1] - a[1]);
        return { w, raak, punten: raak.reduce((s, [, g]) => s + g, 0) };
      }).filter((x) => x.punten > 0).sort((a, b) => b.punten - a.punten || b.w.smaak.afdronk - a.w.smaak.afdronk);
      const keuze = [], perSoort = {};
      for (const x of rij) { if ((perSoort[x.w.soort] || 0) >= 2) continue; perSoort[x.w.soort] = (perSoort[x.w.soort] || 0) + 1; keuze.push(x); if (keuze.length === 4) break; }
      if (!keuze.length) { uit.innerHTML = '<h2>Niets op voorraad</h2><p>We hebben nu geen wijn die hier goed bij past. Neem gerust contact op voor advies.</p>'; return; }
      uit.innerHTML = '<h2>Deze wijnen passen erbij</h2>' + keuze.map((x, i) => kaart(x.w, i ? 'Ook lekker' : 'Beste match',
        [`Past bij ${x.raak.map(([d]) => GERECHTEN[d].toLowerCase()).slice(0, 2).join(' en ')}`, ...(x.w.tonen ? [`Je proeft ${lijst(x.w.tonen).slice(0, 3).join(', ')}`] : [])])).join('');
      uit.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
  }
})();
