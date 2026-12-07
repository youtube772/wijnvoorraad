// Bij een lege database: één locatie, zodat je meteen kunt beginnen.
const db = require('./db');
function basisInrichting() {
  if (db.prepare('SELECT 1 FROM locaties').get()) return false;
  db.prepare("INSERT INTO locaties (code, naam, wijn_locatie) VALUES ('MAGAZIJN', 'Hoofdmagazijn', 'MAGAZIJN')").run();
  return true;
}
module.exports = { basisInrichting };
