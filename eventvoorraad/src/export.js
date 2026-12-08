// Exports als CSV voor Excel: puntkomma als scheidingsteken, komma als decimaalteken en een BOM, zodat
// Nederlandse Excel de kolommen en euro-tekens meteen goed toont.
const db = require('./db');
const s = require('./services');

const cel = (v) => {
  if (v == null) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  const t = String(v);
  return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const csv = (kop, rijen) => '﻿' + [kop, ...rijen].map((r) => r.map(cel).join(';')).join('\r\n') + '\r\n';
const SOORT = { verbruik: 'verbruik', retour: 'retour (moet terug)' };

function voorraad() {
  const { locaties, artikelen } = s.voorraad();
  return csv(
    ['Code', 'Artikel', 'Categorie', 'Soort', 'Eenheid', ...locaties.map((l) => l.naam), 'In voorraad', 'Op event', 'Totaal', 'Gereserveerd', 'Vrij', 'Minimum', 'Kostprijs', 'Waarde'],
    artikelen.map((a) => [a.code, a.naam, a.categorie, SOORT[a.soort], a.eenheid, ...locaties.map((l) => a.per_locatie[l.code] || 0),
      a.in_voorraad, a.op_event, a.totaal, a.gereserveerd, a.vrij, a.minimum, a.kostprijs, a.waarde]));
}

function mutaties({ van = '2000-01-01', tot = '2999-12-31' } = {}) {
  const rijen = db.prepare(`SELECT m.tijd, a.code, a.naam, l.naam AS locatie, m.type, m.aantal, e.naam AS event, m.referentie, m.opmerking
    FROM mutaties m JOIN artikelen a ON a.id = m.artikel_id JOIN locaties l ON l.id = m.locatie_id LEFT JOIN events e ON e.id = m.event_id
    WHERE date(m.tijd) BETWEEN ? AND ? ORDER BY m.id`).all(van, tot);
  return csv(['Tijd (UTC)', 'Code', 'Artikel', 'Locatie', 'Soort', 'Aantal', 'Event', 'Referentie', 'Opmerking'],
    rijen.map((r) => [r.tijd, r.code, r.naam, r.locatie, r.type, r.aantal, r.event, r.referentie, r.opmerking]));
}

const eventKop = ['Event', 'Van', 'Tot', 'Klant', 'Plaats', 'Status', 'Soort regel', 'Code/SKU', 'Omschrijving', 'Categorie', 'Gepland', 'Meegegeven', 'Retour', 'Breuk', 'Verbruikt/kwijt', 'Kostprijs', 'Waarde (verbruik + breuk)', 'Opmerking'];
const eventRijen = (ev) => ev.regels.map((r) => [ev.naam, ev.datum_van, ev.datum_tot, ev.klant, ev.plaats, ev.status,
  r.wijn_sku ? 'wijn' : SOORT[r.soort], r.wijn_sku || r.code, r.wijn_naam || r.naam, r.wijn_sku ? 'Wijn' : r.categorie,
  r.gepland, r.meegegeven, r.retour, r.breuk, ev.status === 'afgesloten' ? r.verbruikt : null, r.kostprijs, ev.status === 'afgesloten' ? r.waarde_verbruik : null, r.opmerking]);

function event(id) { return csv(eventKop, eventRijen(s.event(id))); }
function events({ van, tot, status } = {}) {
  return csv(eventKop, s.events({ van, tot, status }).flatMap((e) => eventRijen(s.event(e.id))));
}
// Verbruik per artikel over een periode (alle afgesloten events samen)
function verbruik({ van = '2000-01-01', tot = '2999-12-31' } = {}) {
  const rijen = db.prepare(`SELECT COALESCE(a.code, er.wijn_sku) AS code, COALESCE(a.naam, er.wijn_naam) AS naam, COALESCE(a.categorie, 'Wijn') AS categorie,
      a.kostprijs, COUNT(DISTINCT e.id) AS events, SUM(er.meegegeven) AS meegegeven, SUM(er.retour) AS retour, SUM(er.breuk) AS breuk,
      SUM(MAX(er.meegegeven - COALESCE(er.retour,0) - er.breuk, 0)) AS verbruikt
    FROM event_regels er JOIN events e ON e.id = er.event_id LEFT JOIN artikelen a ON a.id = er.artikel_id
    WHERE e.status = 'afgesloten' AND e.datum_van BETWEEN ? AND ? GROUP BY COALESCE(a.code, er.wijn_sku) ORDER BY categorie, naam`).all(van, tot);
  return csv(['Code/SKU', 'Omschrijving', 'Categorie', 'Events', 'Meegegeven', 'Retour', 'Breuk', 'Verbruikt/kwijt', 'Kostprijs', 'Waarde (verbruik + breuk)'],
    rijen.map((r) => [r.code, r.naam, r.categorie, r.events, r.meegegeven, r.retour, r.breuk, r.verbruikt, r.kostprijs,
      r.kostprijs != null ? s.rond((r.verbruikt + r.breuk) * r.kostprijs) : null]));
}
function telling(id) {
  const t = s.telling(id);
  const rijen = [...t.regels.map((r) => [r.code, r.naam, r.categorie, r.systeem, r.geteld, r.verschil, r.kostprijs,
      r.verschil != null && r.kostprijs != null ? s.rond(r.verschil * r.kostprijs) : null]),
    ...t.wijnen.map((w) => [w.wijn_sku, w.wijn_naam, 'Wijn', w.systeem, w.geteld, w.verschil, null, null])];
  return csv(['Code/SKU', 'Omschrijving', 'Categorie', 'Volgens systeem', 'Geteld', 'Verschil', 'Kostprijs', 'Waarde verschil'], rijen);
}

module.exports = { voorraad, mutaties, event, events, verbruik, telling };
