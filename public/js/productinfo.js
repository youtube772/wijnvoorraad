// Keuzelijsten en controles voor de wettelijke productinformatie van wijn (EU 1308/2013, 2019/33, 1169/2011 en 2021/2117).
export const CATEGORIEEN = ['wijn', 'mousserende wijn', 'kwaliteitsmousserende wijn', 'aromatische kwaliteitsmousserende wijn',
  'parelwijn', 'likeurwijn', 'wijn van ingedroogde druiven', 'gedealcoholiseerde wijn', 'gedeeltelijk gedealcoholiseerde wijn'];
export const BESCHERMD = [['', 'Geen'], ['BOB', 'BOB: beschermde oorsprongsbenaming (AOP/AOC, DOC/DOCG, DO/DOCa, …)'],
  ['BGA', 'BGA: beschermde geografische aanduiding (IGP, IGT, Vin de Pays, …)']];
export const SUIKERGEHALTE = ['brut nature', 'extra brut', 'brut', 'extra dry', 'sec', 'demi-sec', 'doux'];
export const AFSLUITINGEN = ['natuurkurk', 'technische kurk', 'synthetische kurk', 'schroefdop', 'glazen stop', 'kroonkurk', 'mousserende-wijnkurk', 'overig'];
export const ALLERGENEN = [['sulfieten', 'Sulfieten (meer dan 10 mg/l)'], ['ei', 'Ei (bv. eiwit of lysozym bij klaring)'], ['melk', 'Melk (bv. caseïne bij klaring)']];
export const KEURMERKEN = ['vegan', 'vegetarisch', 'biologisch', 'biodynamisch', 'Demeter', 'Terra Vitis', 'HVE', 'natuurwijn',
  'Fair Trade', 'Sustainable Winegrowing', 'overig duurzaam'];
export const VOEDING = [['vw_energie_kj', 'Energie (kJ)'], ['vw_energie_kcal', 'Energie (kcal)'], ['vw_vet', 'Vet (g)'],
  ['vw_verzadigd', 'Waarvan verzadigd (g)'], ['vw_koolhydraten', 'Koolhydraten (g)'], ['vw_suikers', 'Waarvan suikers (g)'],
  ['vw_eiwit', 'Eiwitten (g)'], ['vw_zout', 'Zout (g)']];

const EU = ['België', 'Bulgarije', 'Cyprus', 'Denemarken', 'Duitsland', 'Estland', 'Finland', 'Frankrijk', 'Griekenland', 'Hongarije',
  'Ierland', 'Italië', 'Kroatië', 'Letland', 'Litouwen', 'Luxemburg', 'Malta', 'Nederland', 'Oostenrijk', 'Polen', 'Portugal',
  'Roemenië', 'Slovenië', 'Slowakije', 'Spanje', 'Tsjechië', 'Zweden'];
export const buitenEu = (land) => !!land && !EU.some((l) => l.toLowerCase() === String(land).trim().toLowerCase());

export const lijst = (tekst) => String(tekst || '').split(',').map((x) => x.trim()).filter(Boolean);
export const isMousserend = (w) => /mousserend|parelwijn/.test(w.categorie || '') || w.kleur === 'mousserend';

// Schatting van de energie per 100 ml uit alcohol en restsuiker (alcohol 0,789 g/ml; 29 kJ/7 kcal per gram, suiker 17 kJ/4 kcal)
export function energieSchatting(alcohol, restsuikerGl) {
  if (!alcohol && !restsuikerGl) return null;
  const alc = (Number(alcohol) || 0) * 0.789, suiker = (Number(restsuikerGl) || 0) / 10;
  return { vw_energie_kj: Math.round(alc * 29 + suiker * 17), vw_energie_kcal: Math.round(alc * 7 + suiker * 4),
    vw_koolhydraten: Math.round(suiker * 10) / 10, vw_suikers: Math.round(suiker * 10) / 10, vw_vet: 0, vw_verzadigd: 0, vw_eiwit: 0, vw_zout: 0 };
}

// Wat ontbreekt er nog om de wijn wettelijk correct online te verkopen?
export function ontbrekend(w) {
  const mis = [];
  if (!w.categorie) mis.push('categorie');
  if (!w.land) mis.push('land van herkomst');
  if (w.alcohol == null || w.alcohol === '') mis.push('alcoholpercentage');
  if (!w.inhoud_cl) mis.push('inhoud');
  if (!w.allergenen) mis.push('allergenen');
  if (!w.ingredienten) mis.push('ingrediënten');
  if (w.vw_energie_kj == null || w.vw_energie_kcal == null) mis.push('energiewaarde');
  if (!w.bottelaar) mis.push('bottelaar/producent');
  if (buitenEu(w.land) && !w.importeur) mis.push('importeur (wijn van buiten de EU)');
  if (isMousserend(w) && !w.suikergehalte) mis.push('suikergehalte (brut, sec, …)');
  if (lijst(w.keurmerken).includes('biologisch') && !w.bio_controlecode) mis.push('bio-controlecode');
  return mis;
}
