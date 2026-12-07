# Wijnvoorraad — centrale voorraad en facturatie

Eén systeem voor alle wijnen. Hier staan de productinformatie, de inkoop, de voorraad en de facturen. Vinonair, The Beverage Company en latere bedrijven lezen en boeken allemaal op dezelfde voorraad, elk met een eigen API-sleutel en eigen prijzen.

```
Shopify (Vinonair) ── webhooks / voorraad-sync ──┐
Eigen software ────── REST  /api ────────────────┼──▶  Wijnvoorraad-server  ◀── beheerscherm (/)
Bevco-app (Claude) ── MCP   /mcp ────────────────┘     wijnkaart · inkoop · voorraad · facturen
```

## Hoe het werkt

- **Wijnkaart**: één record per wijn (SKU, producent, regio, druiven, jaargang, EAN, btw-tarief, leverancier, Shopify-variant). Elk bedrijf heeft per wijn een eigen *verkoopprijs* en een *intern tarief*.
- **Voorraad als grootboek**: elke wijziging is een *mutatie*, zoals inkoop, verkoop, reservering, breuk of correctie. Mutaties worden nooit aangepast, alleen toegevoegd. Zo zie je altijd wie wat heeft gedaan, vanuit welke app.
  - *fysiek*: de flessen die er echt staan
  - *gereserveerd*: flessen die beloofd zijn aan een order of event
  - *beschikbaar*: fysiek min gereserveerd. Dit getal gebruiken de webshops.
- **Geen dubbele boekingen**: een boeking met een `referentie` (bijv. een ordernummer) wordt maar één keer verwerkt, ook als een webhook of app hem opnieuw stuurt.
- **Inkoop**: je maakt een inkooporder en boekt daarna de ontvangst. Dan komen de flessen op voorraad tegen de inkoopprijs. De kostprijs is het gewogen gemiddelde van alle inkopen.
- **Facturen**: elk bedrijf heeft eigen doorlopende nummers per jaar (`VIN-2026-0001`, `BEV-2026-0001`). Een factuur kan de voorraad direct afboeken. Een printbare versie staat op `/facturen/<nummer>.html`; via Afdrukken → PDF bewaar je hem als PDF.
- **Doorbelasting tussen bedrijven**: de *inkoopentiteit* koopt in. Met één klik maakt die een factuur aan een ander bedrijf voor alle flessen die dat bedrijf in een periode heeft gebruikt. Daarvoor geldt het interne tarief, en anders de kostprijs. Al doorbelaste flessen komen er niet nog eens op.

## Starten

```bash
npm install
```

```bash
npm run seed
```

```bash
ADMIN_KEY=kies-een-lang-geheim npm start
```

Open daarna http://localhost:3000 en log in met de `ADMIN_KEY`. Je kunt ook inloggen met de API-sleutel van een bedrijf; dan zie je alleen wat bij dat bedrijf hoort.

`npm run seed` laadt **voorbeelddata**: drie bedrijven, vier wijnen en twee inkooporders. Het script toont ook de API-sleutels. Vervang de bedrijfsgegevens (adres, KvK, btw-nummer, IBAN) voordat je echte facturen maakt.

| Variabele | Doel |
|---|---|
| `ADMIN_KEY` | beheerrechten (wijnkaart, inkoop, prijzen, doorbelasting) |
| `PORT` | poort, standaard 3000 |
| `DB_PATH` | pad naar de database, standaard `./wijn.db` |
| `SHOPIFY_WEBHOOK_SECRET` | controleert dat webhooks echt van Shopify komen |
| `SHOPIFY_STORE`, `SHOPIFY_TOKEN`, `SHOPIFY_LOCATION_ID` | voor het terugzetten van de voorraad naar Shopify |
| `SHOPIFY_BEDRIJF` | welk bedrijf de Shopify-winkel is (standaard `VINONAIR`) |

## Koppelen

### Eigen software (REST-API)
Stuur bij elk verzoek `Authorization: Bearer <api-sleutel van het bedrijf>` mee.

| Methode | Pad | Wat |
|---|---|---|
| GET | `/api/wijnen` | wijnkaart met de prijzen van jouw bedrijf |
| GET | `/api/wijnen/:sku` | één wijn met voorraad |
| GET | `/api/voorraad?sku=&locatie=` | fysiek, gereserveerd en beschikbaar |
| POST | `/api/reserveringen` | `{referentie, regels:[{sku, aantal}]}` |
| DELETE | `/api/reserveringen/:referentie` | reservering annuleren |
| POST | `/api/verkoop` | `{referentie, regels, type?: verkoop\|proeverij\|breuk, reservering_vrijgeven?}` |
| POST | `/api/facturen` | `{klant_naam, klant_adres, regels:[{sku, aantal, prijs?}], voorraad_afboeken?}` |
| GET | `/api/facturen`, `/api/facturen/:nummer` | eigen facturen |
| PATCH | `/api/facturen/:nummer/status` | `{status: betaald}` |
| GET | `/api/mutaties` | eigen boekingen |

Alleen voor beheer: `POST /api/wijnen`, `PATCH /api/wijnen/:sku`, `PUT /api/wijnen/:sku/prijzen/:bedrijf`, `/api/inkooporders` (+ `/:id/ontvangen`), `/api/correcties`, `/api/overboekingen`, `/api/intercompany` en `/api/shopify/sync`.

Is er te weinig voorraad, dan krijg je `409` met een uitleg. Bij elke fout krijg je JSON terug in de vorm `{ "fout": "..." }`.

### Vinonair via Shopify
1. Vul bij elke wijn de `shopify_variant_id` in. Je kunt ook in Shopify dezelfde SKU gebruiken.
2. Ga in Shopify naar Instellingen → Meldingen → Webhooks. Maak daar `Order creation` en `Order cancellation` aan, met als adres `https://<jouw-server>/webhooks/shopify` en formaat JSON. Zet het getoonde geheim in `SHOPIFY_WEBHOOK_SECRET`.
3. Maak in Shopify een custom app met de rechten `read_products` en `write_inventory`. Zet het token in `SHOPIFY_TOKEN`. Laat daarna regelmatig `POST /api/shopify/sync` draaien, bijvoorbeeld elke 10 minuten. Dan toont Shopify steeds de beschikbare voorraad, ook als Bevco flessen gebruikt.

Een betaalde Shopify-order wordt altijd geboekt, ook als de voorraad daardoor onder nul zakt. Dat zie je in het overzicht als *oversell*. Producten die het systeem niet kent, zoals cadeaubonnen, worden overgeslagen en in het antwoord vermeld.

### The Beverage Company (Claude-app) via MCP
Een Claude-artifact mag geen externe API aanroepen, maar kan wel een *connector* van claude.ai gebruiken. Deze server heeft daarvoor een MCP-endpoint:

1. Ga in claude.ai naar Instellingen → Connectors → Custom connector toevoegen. Gebruik als URL `https://<jouw-server>/mcp/<api-sleutel van BEVCO>`.
2. Geef de Bevco-app de `mcp`-capability. De app kan dan deze tools aanroepen: `wijnen_zoeken`, `voorraad`, `verkoop_boeken`, `reserveren`, `reservering_vrijgeven` en `factuur_maken`.
3. Je kunt het ook gewoon in een chat met Claude gebruiken, bijvoorbeeld: "Hoeveel Rioja hebben we nog en reserveer er 24 voor het event van vrijdag."

De sleutel staat in de URL, omdat een connector zonder OAuth geen headers meestuurt. Deel die URL dus niet. Gebruik voor productie bij voorkeur een aparte sleutel per app.

## Online zetten
Het systeem is één Node-proces met een SQLite-bestand. Dat past op een kleine VPS of op Railway, Render of Fly.io (met een persistent volume voor `wijn.db`). Zet er altijd HTTPS voor. Maak dagelijks een back-up van `wijn.db`; zo'n kopie maak je met `sqlite3 wijn.db ".backup backup.db"`. Bij meer gebruik kun je overstappen op Postgres (bijvoorbeeld Supabase). Alleen `src/db.js` en de queries hoeven dan om.

## Nog te beslissen / bewust nog niet gebouwd
- **Wie de voorraad bezit.** Nu koopt één inkoopentiteit in en belast door. Moet elk bedrijf een eigen voorraad hebben? Het schema kan dat al per locatie.
- **Boekhouding.** Facturen doorzetten naar Moneybird of Exact is nog niet gebouwd; de API heeft wel alle gegevens daarvoor.
- **Creditnota's.** Een factuur kan op `gecrediteerd` worden gezet, maar er komt dan nog geen aparte creditfactuur.
- **Accijns.** Die zit nu in de inkoopprijs als je hem meerekent. Er is geen aparte accijnsadministratie.
- **Gebruikers.** Er zijn alleen API-sleutels per bedrijf, nog geen persoonlijke logins.
