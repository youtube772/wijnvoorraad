// Voorbeelddata om te proberen (alleen op een lege database): locaties, artikelen, beginvoorraad en een event.
const db = require('./db');
const s = require('./services');

if (db.prepare('SELECT COUNT(*) AS n FROM artikelen').get().n) {
  console.log('Er staan al artikelen in de database; voorbeelddata overgeslagen.');
  process.exit(0);
}
require('./basis').basisInrichting();
s.locatieOpslaan({ code: 'BEVCO-BAR', naam: 'Bar Bevco', wijn_locatie: 'BEVCO-BAR' });
s.locatieOpslaan({ code: 'BUS', naam: 'Bus / aanhanger' });

const artikelen = [
  { naam: 'Heineken fust 20L', categorie: 'Bier', eenheid: 'fust', kostprijs: 62, minimum: 4, stand: { MAGAZIJN: 12 } },
  { naam: 'Heineken 0.0 flesje', categorie: 'Bier', eenheid: 'flesje', verpakking: 'krat', per_verpakking: 24, kostprijs: 0.55, stand: { MAGAZIJN: 240, 'BEVCO-BAR': 48 } },
  { naam: 'Coca-Cola 20cl', categorie: 'Fris', eenheid: 'flesje', verpakking: 'krat', per_verpakking: 24, kostprijs: 0.48, minimum: 96, stand: { MAGAZIJN: 288 } },
  { naam: 'Spa Blauw 50cl', categorie: 'Fris', eenheid: 'flesje', verpakking: 'tray', per_verpakking: 24, kostprijs: 0.35, stand: { MAGAZIJN: 192, 'BEVCO-BAR': 24 } },
  { naam: 'Gin 70cl', categorie: 'Sterk', eenheid: 'fles', verpakking: 'doos', per_verpakking: 6, kostprijs: 18.5, stand: { MAGAZIJN: 18 } },
  { naam: 'Tonic 20cl', categorie: 'Fris', eenheid: 'flesje', verpakking: 'krat', per_verpakking: 24, kostprijs: 0.6, stand: { MAGAZIJN: 144 } },
  { naam: 'Wijnglas', categorie: 'Glaswerk', soort: 'retour', eenheid: 'glas', verpakking: 'rek', per_verpakking: 25, kostprijs: 2.1, stand: { MAGAZIJN: 500 } },
  { naam: 'Bierglas 25cl', categorie: 'Glaswerk', soort: 'retour', eenheid: 'glas', verpakking: 'rek', per_verpakking: 35, kostprijs: 1.4, stand: { MAGAZIJN: 700 } },
  { naam: 'Statafel', categorie: 'Materiaal', soort: 'retour', eenheid: 'stuk', kostprijs: 85, stand: { MAGAZIJN: 20 } },
  { naam: 'Tapinstallatie', categorie: 'Materiaal', soort: 'retour', eenheid: 'stuk', kostprijs: 450, stand: { MAGAZIJN: 2 } },
];
const id = {};
for (const { stand, ...a } of artikelen) {
  const r = s.artikelOpslaan(a);
  id[a.naam] = r.id;
  for (const [loc, n] of Object.entries(stand)) s.boek({ artikel_id: r.id, locatie_id: s.locatieOp(loc).id, aantal: n, type: 'ontvangst', opmerking: 'Beginvoorraad' });
}
const over = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
s.eventOpslaan({ naam: 'Bedrijfsborrel voorbeeld', datum_van: over(5), datum_tot: over(5), klant: 'Voorbeeld BV', plaats: 'Utrecht', locatie: 'MAGAZIJN',
  regels: [{ artikel_id: id['Heineken fust 20L'], gepland: 4 }, { artikel_id: id['Coca-Cola 20cl'], gepland: 72 }, { artikel_id: id['Spa Blauw 50cl'], gepland: 48 },
    { artikel_id: id['Bierglas 25cl'], gepland: 350 }, { artikel_id: id['Wijnglas'], gepland: 250 }, { artikel_id: id['Statafel'], gepland: 12 }, { artikel_id: id['Tapinstallatie'], gepland: 1 }] });
s.eventOpslaan({ naam: 'Bruiloft voorbeeld', datum_van: over(5), datum_tot: over(6), klant: 'Familie Voorbeeld', plaats: 'Amersfoort', locatie: 'MAGAZIJN',
  regels: [{ artikel_id: id['Wijnglas'], gepland: 300 }, { artikel_id: id['Statafel'], gepland: 10 }, { artikel_id: id['Gin 70cl'], gepland: 6 }, { artikel_id: id['Tonic 20cl'], gepland: 96 }] });
console.log('Voorbeelddata geladen: 3 locaties, 10 artikelen en 2 geplande events.');
