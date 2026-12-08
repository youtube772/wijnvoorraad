// Productvelden van een wijn: welke er zijn, hoe een waarde wordt gecontroleerd en wat wettelijk nog ontbreekt.
// Gebruikt door de Claude-connector (MCP) om wijngegevens aan te vullen.
// Productvelden die Claude via de connector mag invullen (zelfde namen als de kolommen van wijnen): [omschrijving, soort, keuzes]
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
// Waarde omzetten naar wat de database verwacht; ongeldige waarden worden null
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


// Wat ontbreekt er nog om de wijn wettelijk correct online te verkopen? (zelfde regels als public/js/productinfo.js)
const EU = ['België', 'Bulgarije', 'Cyprus', 'Denemarken', 'Duitsland', 'Estland', 'Finland', 'Frankrijk', 'Griekenland', 'Hongarije',
  'Ierland', 'Italië', 'Kroatië', 'Letland', 'Litouwen', 'Luxemburg', 'Malta', 'Nederland', 'Oostenrijk', 'Polen', 'Portugal',
  'Roemenië', 'Slovenië', 'Slowakije', 'Spanje', 'Tsjechië', 'Zweden'];
const buitenEu = (land) => !!land && !EU.some((l) => l.toLowerCase() === String(land).trim().toLowerCase());
const lijst = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);
function wettelijkOntbreekt(w) {
  const mis = [];
  if (!w.categorie) mis.push('categorie');
  if (!w.land) mis.push('land');
  if (w.alcohol == null) mis.push('alcohol');
  if (!w.inhoud_cl) mis.push('inhoud_cl');
  if (!w.allergenen) mis.push('allergenen');
  if (!w.ingredienten) mis.push('ingredienten');
  if (w.vw_energie_kj == null || w.vw_energie_kcal == null) mis.push('vw_energie_kj/vw_energie_kcal');
  if (!w.bottelaar) mis.push('bottelaar');
  if (buitenEu(w.land) && !w.importeur) mis.push('importeur (wijn van buiten de EU)');
  if ((/mousserend|parelwijn/.test(w.categorie || '') || w.kleur === 'mousserend') && !w.suikergehalte) mis.push('suikergehalte');
  if (lijst(w.keurmerken).includes('biologisch') && !w.bio_controlecode) mis.push('bio_controlecode');
  return mis;
}
const legeVelden = (w) => Object.keys(VELDEN).filter((k) => w[k] == null || w[k] === '');

module.exports = { VELDEN, VELDLIJST, controleer, wettelijkOntbreekt, legeVelden };
