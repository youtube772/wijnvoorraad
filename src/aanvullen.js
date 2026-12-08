// "Aanvullen met Claude": Claude zoekt op internet naar de gegevens van een wijn en stelt waarden voor
// de lege velden voor. Er wordt niets opgeslagen: de gebruiker controleert het voorstel eerst in het formulier.
// Nodig: de variabele ANTHROPIC_API_KEY (Railway → Variables).
const Anthropic = require('@anthropic-ai/sdk').default;
const s = require('./services');

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const beschikbaar = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
let client;
const claude = () => (client ??= new Anthropic());

// Velden die Claude mag voorstellen (zelfde namen als de kolommen van wijnen): [omschrijving, soort, keuzes]
const KLEUREN = ['rood', 'wit', 'rosé', 'mousserend', 'dessert', 'overig'];
const VELDEN = {
  producent: ['naam van de producent/het wijnhuis'],
  land: ['land van herkomst, in het Nederlands (bv. Frankrijk, Italië, Spanje)'],
  regio: ['wijnregio (bv. Bourgogne, Toscane, Rioja)'],
  subregio: ['subregio of appellatie (bv. Gevrey-Chambertin, Chianti Classico)'],
  druiven: ['druivenrassen, met percentages als die bekend zijn (bv. "Grenache 60%, Syrah 40%")'],
  kleur: ['kleur/type', 'keuze', KLEUREN],
  alcohol: ['alcoholpercentage van deze jaargang, alleen het getal', 'getal'],
  categorie: ['wettelijke categorie', 'keuze', ['wijn', 'mousserende wijn', 'kwaliteitsmousserende wijn', 'aromatische kwaliteitsmousserende wijn',
    'parelwijn', 'likeurwijn', 'wijn van ingedroogde druiven', 'gedealcoholiseerde wijn', 'gedeeltelijk gedealcoholiseerde wijn']],
  herkomstbenaming: ['volledige herkomstbenaming zoals op het etiket (bv. "Chianti Classico DOCG")'],
  beschermd: ['BOB bij een beschermde oorsprongsbenaming (AOP/AOC, DOC/DOCG, DO/DOCa), BGA bij een beschermde geografische aanduiding (IGP/IGT/Vin de Pays)', 'keuze', ['BOB', 'BGA']],
  suikergehalte: ['alleen bij mousserende wijn: suikergehalte zoals op het etiket', 'keuze', ['brut nature', 'extra brut', 'brut', 'extra dry', 'sec', 'demi-sec', 'doux']],
  restsuiker: ['restsuiker in gram per liter, alleen het getal', 'getal'],
  afsluiting: ['soort afsluiting', 'keuze', ['natuurkurk', 'technische kurk', 'synthetische kurk', 'schroefdop', 'glazen stop', 'kroonkurk', 'mousserende-wijnkurk', 'overig']],
  allergenen: ['allergenen volgens etiket of e-label, kommagescheiden; ei of melk alleen als expliciet vermeld', 'lijst', ['sulfieten', 'ei', 'melk']],
  ingredienten: ['ingrediëntenlijst zoals op het e-label van deze jaargang'],
  vw_energie_kj: ['energie per 100 ml in kJ', 'getal'], vw_energie_kcal: ['energie per 100 ml in kcal', 'getal'],
  vw_vet: ['vet per 100 ml in g', 'getal'], vw_verzadigd: ['waarvan verzadigde vetzuren per 100 ml in g', 'getal'],
  vw_koolhydraten: ['koolhydraten per 100 ml in g', 'getal'], vw_suikers: ['waarvan suikers per 100 ml in g', 'getal'],
  vw_eiwit: ['eiwitten per 100 ml in g', 'getal'], vw_zout: ['zout per 100 ml in g', 'getal'],
  bottelaar: ['bottelaar of producent zoals op het etiket, met plaats en landcode (bv. "Castello di Ama, Gaiole in Chianti (IT)")'],
  e_label_url: ['link naar het officiële e-label van deze wijn', 'url'],
  keurmerken: ['keurmerken die de producent of een certificerende instantie vermeldt, kommagescheiden', 'lijst', ['vegan', 'vegetarisch', 'biologisch',
    'biodynamisch', 'Demeter', 'Terra Vitis', 'HVE', 'natuurwijn', 'Fair Trade', 'Sustainable Winegrowing', 'overig duurzaam']],
  bio_controlecode: ['code van de biologische controle-instantie (bv. FR-BIO-01), alleen bij biologische wijn'],
  rijping: ['vinificatie/rijping (bv. "12 maanden in Franse eiken barriques")'],
  serveertemperatuur: ['serveertemperatuur (bv. "16–18 °C")'],
  bewaarpotentieel: ['bewaarpotentieel (bv. "tot 2032")'],
  omschrijving: ['korte, feitelijke omschrijving in het Nederlands, 2 tot 4 zinnen, geschikt voor de webshop'],
  smaakprofiel: ['smaakprofiel in een paar woorden, in het Nederlands'],
  spijs: ['past bij, in het Nederlands (bv. "lam, gegrild rood vlees, harde kazen")'],
};
const VELDLIJST = Object.entries(VELDEN).map(([k, [oms, , keuzes]]) => `- ${k}: ${oms}${keuzes ? ` (een van: ${keuzes.join(', ')})` : ''}`).join('\n');

// Alleen gevonden velden komen terug, als lijst van { veld, waarde }; de server controleert elke waarde
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['gevonden', 'velden', 'bronnen', 'toelichting'],
  properties: {
    gevonden: { type: 'boolean', description: 'true als je deze specifieke wijn (producent + naam) met zekerheid hebt gevonden' },
    velden: { type: 'array', description: 'Alleen de velden waarvoor je een waarde in een bron hebt gevonden',
      items: { type: 'object', additionalProperties: false, required: ['veld', 'waarde'],
        properties: { veld: { type: 'string', enum: Object.keys(VELDEN) }, waarde: { type: 'string' } } } },
    bronnen: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['url', 'titel'],
      properties: { url: { type: 'string' }, titel: { type: 'string' } } } },
    toelichting: { type: 'string', description: 'Korte toelichting in het Nederlands: welke bronnen, wat onzeker is, welke jaargang de gegevens betreffen' },
  },
};

// Waarde van Claude omzetten naar wat de database verwacht; ongeldige waarden vallen weg
function controleer(veld, waarde) {
  const [, soort, keuzes] = VELDEN[veld];
  const t = String(waarde ?? '').trim();
  if (!t) return null;
  if (soort === 'getal') { const n = Number(t.replace(',', '.').replace(/[^\d.]/g, '')); return Number.isFinite(n) && t.match(/\d/) ? n : null; }
  if (soort === 'keuze') return keuzes.find((k) => k.toLowerCase() === t.toLowerCase()) ?? null;
  if (soort === 'lijst') {
    const gekozen = t.split(',').map((x) => keuzes.find((k) => k.toLowerCase() === x.trim().toLowerCase())).filter(Boolean);
    return gekozen.length ? [...new Set(gekozen)].join(',') : null;
  }
  if (soort === 'url') return /^https?:\/\/\S+$/.test(t) ? t : null;
  return t.slice(0, 2000);
}

const SYSTEEM = `Je helpt een Nederlandse wijnimporteur (Vinonair) de productgegevens van wijnen aan te vullen voor de voorraadadministratie en de webshop.
Zoek de wijn op internet op, bij voorkeur op de site van de producent, technische fiches (fiche technique/scheda tecnica), het officiële e-label, of grote, betrouwbare wijnhandels en -databases.

Regels:
- Vul alleen in wat je in een bron hebt gezien. Weet je iets niet zeker, laat het veld dan null. Gok niet.
- Wettelijke gegevens (alcohol, ingrediënten, allergenen, voedingswaarden, restsuiker) verschillen per jaargang: neem ze alleen over als de bron over dezelfde jaargang gaat, of als de producent ze vermeldt zonder jaargang. Vermeld in de toelichting welke jaargang je bron betreft.
- Verzin geen e-label-links of controlecodes.
- Teksten (omschrijving, smaakprofiel, spijs) schrijf je zelf in helder Nederlands, op basis van wat de bronnen zeggen, zonder overdrijving.
- Als je de wijn niet kunt vinden, zet gevonden op false en laat de velden null.
- Geef je antwoord uitsluitend als JSON volgens het schema: alleen de velden die je gevonden hebt, elk met een waarde als tekst.

Velden:
${VELDLIJST}`;

function vraag(w) {
  const bekend = Object.entries({ naam: w.naam, producent: w.producent, jaargang: w.jaargang, land: w.land, regio: w.regio, subregio: w.subregio,
    druiven: w.druiven, kleur: w.kleur, inhoud_cl: w.inhoud_cl, ean: w.ean, herkomstbenaming: w.herkomstbenaming })
    .filter(([, v]) => v != null && v !== '').map(([k, v]) => `- ${k}: ${v}`).join('\n');
  const leeg = Object.keys(VELDEN).filter((k) => w[k] == null || w[k] === '');
  return `Zoek de gegevens van deze wijn op:\n${bekend}\n\nDeze velden zijn nog leeg en hebben we het meest nodig: ${leeg.join(', ') || '(geen)'}.\n` +
    'Ingevulde velden mag je ook teruggeven als je bron iets anders zegt; dan beslist de gebruiker.';
}

// Haal de JSON uit het laatste tekstblok (na de zoekresultaten)
function jsonUit(content) {
  const teksten = content.filter((b) => b.type === 'text').map((b) => b.text);
  for (const t of [teksten.join(''), ...teksten.reverse()]) {
    const begin = t.indexOf('{'), eind = t.lastIndexOf('}');
    if (begin < 0 || eind < begin) continue;
    try { return JSON.parse(t.slice(begin, eind + 1)); } catch { /* volgende proberen */ }
  }
  return null;
}

async function aanvullen(w) {
  if (!beschikbaar()) throw new s.Fout(503, 'Aanvullen met Claude is nog niet ingesteld: zet ANTHROPIC_API_KEY in de Railway-variabelen');
  if (!w?.naam) throw new s.Fout(400, 'Vul eerst de naam van de wijn in');
  const messages = [{ role: 'user', content: vraag(w) }];
  let antwoord, metFormaat = true;
  const verzoek = () => claude().beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEEM,
    output_config: { effort: 'medium', ...(metFormaat ? { format: { type: 'json_schema', schema: SCHEMA } } : {}) },
    tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6 }],
    messages,
  }).finalMessage();
  for (let ronde = 0; ronde < 4; ronde++) { // een lange zoektocht kan pauzeren (pause_turn); dan gaat Claude verder
    try {
      antwoord = await verzoek();
    } catch (e) {
      // wordt het vaste formaat samen met zoeken geweigerd, dan nog één keer met alleen de instructie in de prompt
      if (e instanceof Anthropic.BadRequestError && metFormaat) { metFormaat = false; ronde--; continue; }
      if (e instanceof Anthropic.AuthenticationError) throw new s.Fout(502, 'De API-sleutel van Anthropic is ongeldig; controleer ANTHROPIC_API_KEY');
      if (e instanceof Anthropic.RateLimitError) throw new s.Fout(429, 'Claude is even te druk; probeer het over een minuut opnieuw');
      if (e instanceof Anthropic.APIError) throw new s.Fout(502, `Claude gaf een fout (${e.status ?? 'verbinding'}): ${e.message}`);
      throw e;
    }
    if (antwoord.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: antwoord.content });
  }
  if (antwoord.stop_reason === 'refusal') throw new s.Fout(502, 'Claude kon deze zoekvraag niet beantwoorden');
  if (antwoord.stop_reason === 'max_tokens') throw new s.Fout(502, 'Het antwoord van Claude was te lang; probeer het opnieuw');
  const r = jsonUit(antwoord.content);
  if (!r || !Array.isArray(r.velden)) throw new s.Fout(502, 'Claude gaf geen bruikbaar antwoord; probeer het opnieuw');
  const voorstel = {};
  for (const { veld, waarde } of r.velden) {
    if (!(veld in VELDEN)) continue;
    const v = controleer(veld, waarde);
    if (v != null) voorstel[veld] = v;
  }
  const zoekacties = antwoord.usage?.server_tool_use?.web_search_requests ?? null;
  return { gevonden: !!r.gevonden, voorstel, bronnen: (r.bronnen || []).filter((b) => /^https?:\/\//.test(b.url)).slice(0, 10),
    toelichting: r.toelichting || '', model: antwoord.model, zoekacties };
}

function routes(api, { admin, h }) {
  api.get('/aanvullen/status', admin, h(() => ({ beschikbaar: beschikbaar() })));
  // Body: de wijn zoals hij nu in het formulier staat (ook voor een nieuwe wijn die nog niet is opgeslagen)
  api.post('/aanvullen', admin, async (req, res) => {
    try { res.json(await aanvullen(req.body?.wijn)); } catch (e) { res.status(e.status || 500).json({ fout: e.message }); }
  });
}

module.exports = { routes, aanvullen, VELDEN, SCHEMA };
