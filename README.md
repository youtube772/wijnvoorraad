# Wijnvoorraad — centrale voorraad en facturatie

Eén systeem voor alle wijnen. Hier staan de productinformatie, de inkoop, de voorraad en de facturen. Vinonair, The Beverage Company en latere bedrijven lezen en boeken allemaal op dezelfde voorraad, elk met een eigen API-sleutel en eigen prijzen.

```
Shopify (Vinonair) ── webhooks / voorraad-sync ──┐
Eigen software ────── REST  /api ────────────────┼──▶  Wijnvoorraad-server  ◀── beheerscherm (/)
Bevco-app (Claude) ── MCP   /mcp ────────────────┘     wijnkaart · inkoop · voorraad · facturen
```

## Hoe het werkt

- **Wijnkaart**: één record per wijn (SKU, producent, regio, druiven, jaargang, EAN, btw-tarief, leverancier, Shopify-variant). Elk bedrijf heeft per wijn een eigen *verkoopprijs* en een *intern tarief*.
- **SKU automatisch**: laat je de SKU leeg, dan maakt het systeem er een in de vorm `LAND-PRODUCENT-WIJN-JAARGANG`, bijvoorbeeld `FR-VOOR-COTRHO-23` of `ES-EJEM-CAVBRU-NV` zonder jaargang. Woorden als Domaine, Château en Bodega worden overgeslagen; bestaat de code al, dan komt er `-2` achter. Een eigen code mag ook. Na het opslaan ligt de SKU vast, omdat Shopify en de apps ermee werken. Een voorstel vraag je op met `GET /api/sku-voorstel?naam=&producent=&land=&jaargang=`.
- **Voorraad per locatie en per bedrijf**: elke fles heeft een locatie en een eigenaar. Meestal is dat Vinonair, maar The Beverage Company kan ook eigen voorraad hebben, bijvoorbeeld van vóór dit systeem.
  - Een bedrijf mag zijn **eigen voorraad** gebruiken en die van **Vinonair**. Bij uitboeken gaat eerst de eigen voorraad op; alleen flessen van Vinonair worden doorbelast.
  - **Overdragen** maakt flessen van een ander bedrijf zonder dat ze verplaatsen. Een overdracht van Vinonair naar een ander bedrijf wordt doorbelast.
  - **Beginvoorraad** zet je erin met *Voorraad tellen*: kies de locatie en het bedrijf, en vul de aantallen in.
- **Voorraad als grootboek**: elke wijziging is een *mutatie*, zoals inkoop, verkoop, reservering, breuk of correctie. Mutaties worden nooit aangepast, alleen toegevoegd. Zo zie je altijd wie wat heeft gedaan, vanuit welke app.
  - *fysiek*: de flessen die er echt staan
  - *gereserveerd*: flessen die beloofd zijn aan een order of event
  - *beschikbaar*: fysiek min gereserveerd. Dit getal gebruiken de webshops.
- **Geen dubbele boekingen**: een boeking met een `referentie` (bijv. een ordernummer) wordt maar één keer verwerkt, ook als een webhook of app hem opnieuw stuurt.
- **Inkoop**: je maakt een inkooporder en boekt daarna de ontvangst. Dan komen de flessen op voorraad tegen de inkoopprijs. De kostprijs is het gewogen gemiddelde van alle inkopen.
- **Facturen**: elk bedrijf heeft eigen doorlopende nummers per jaar (`VIN-2026-0001`, `BEV-2026-0001`). Een factuur kan de voorraad direct afboeken. In de webapp open je een factuur als printbare pagina; via Afdrukken → PDF bewaar je hem als PDF. Via de API: `GET /api/facturen/:nummer/html`.
- **Doorbelasting tussen bedrijven**: **Vinonair** koopt in. Met één klik maakt Vinonair een factuur aan een ander bedrijf voor alle flessen die dat bedrijf in een periode heeft gebruikt. Daarvoor geldt het interne tarief, en anders de kostprijs. Al doorbelaste flessen komen er niet nog eens op.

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

Open daarna http://localhost:3000. Zie [De webapp](#de-webapp).

`npm run seed` laadt **voorbeelddata** (alleen om te proberen, nooit op de echte server): Vinonair (inkoper, SnelStart) en The Beverage Company (Twinfield), vier wijnen en twee inkooporders. Het script toont ook de API-sleutels. Vervang de bedrijfsgegevens (adres, KvK, btw-nummer, IBAN) voordat je echte facturen maakt.

| Variabele | Doel |
|---|---|
| `ADMIN_KEY` | beheerrechten (wijnkaart, inkoop, prijzen, doorbelasting); minstens 24 tekens |
| `NODE_ENV` | `production` online: de server start dan niet zonder geldige `ADMIN_KEY` |
| `PORT` | poort, standaard 3000 |
| `DB_PATH` | pad naar de database, standaard `./wijn.db` |
| `SHOPIFY_WEBHOOK_SECRET` | controleert dat webhooks echt van Shopify komen |
| `SHOPIFY_STORE`, `SHOPIFY_TOKEN`, `SHOPIFY_LOCATION_ID` | voor het terugzetten van de voorraad naar Shopify |
| `SHOPIFY_SYNC_MINUTEN` | stuur de beschikbare voorraad elke zoveel minuten naar Shopify |
| `SHOPIFY_BEDRIJF` | welk bedrijf de Shopify-winkel is (standaard `VINONAIR`) |
| `SNELSTART_SUBSCRIPTION_KEY`, `SNELSTART_CLIENT_KEY` | SnelStart-koppeling (Vinonair) |
| `TWINFIELD_CLIENT_ID`, `TWINFIELD_CLIENT_SECRET`, `TWINFIELD_REFRESH_TOKEN` | Twinfield-koppeling (The Beverage Company) |

## De webapp

Ga naar het adres van de server (lokaal http://localhost:3000) en log in met de `ADMIN_KEY`. Dan zie je alles en kun je alles invoeren. Met de sleutel van een bedrijf zie je alleen de wijnkaart, de voorraad en de facturen van dat bedrijf.

| Scherm | Wat je er doet |
|---|---|
| **Overzicht** | Kerncijfers, wat aandacht nodig heeft (bijbestellen, tekorten, facturen over de vervaldatum, facturen nog niet in de boekhouding), het verbruik per bedrijf en de laatste voorraadbewegingen |
| **Wijnkaart** | Zoeken en filteren; per wijn alle gegevens, prijzen per bedrijf met marge, voorraad per locatie, inkoophistorie en alle bewegingen. Met **Nieuwe jaargang** kopieer je een wijn met jaargang +1 |
| **Prijslijst** | Alle wijnen in één tabel: inkoopprijs, verkoopprijs per bedrijf en intern tarief. Vul in wat je wilt (Enter gaat naar de volgende rij) en sla alles in één keer op. Met **Alleen met ontbrekende prijzen** zie je wat nog leeg is |
| **Voorraad** | Overzicht per locatie en per bedrijf (eigenaar), met waarde. **+ Locatie** voegt een locatie toe, en met **Overdragen** maak je flessen van een ander bedrijf. **Uitboeken** (verkoop, proeverij of breuk namens een bedrijf), **Overboeken** tussen locaties, **Correctie / breuk**, en **Voorraad tellen**: vul per wijn het getelde aantal in, de verschillen worden vanzelf geboekt |
| **Events** | Een event plannen met de wijnen, via Vinonair of via The Beverage Company. Flessen worden gereserveerd, gaan bij **Meegeven** naar de locatie *Op events* (bijleveren kan), en na afloop tel je terug wat er dicht terugkomt plus eventuele breuk. Alleen wat op is wordt gefactureerd door het bedrijf dat het event doet, met extra regels zoals glasverhuur |
| **Inkoop** | Inkooporders met meerdere wijnen; de laatste inkoopprijs wordt voorgesteld. Een (deel)levering boek je in één keer op voorraad |
| **Facturen** | Nieuwe factuur met live totalen: prijzen uit de prijslijst van het bedrijf, en gegevens van eerdere klanten worden automatisch ingevuld. Vrije regels kunnen ook (bv. bezorgkosten). Je kunt hier ook doorbelasten per maand, de factuur als PDF bekijken, de status bijhouden en naar SnelStart of Twinfield sturen (met voorbeeld). Plus een CSV voor de boekhouder |
| **Instellingen** | Bedrijfsgegevens voor op de factuur, boekhoudinstellingen, API-sleutels en MCP-links per bedrijf, locaties en leveranciers |

**Wettelijke informatie.** Bij elke wijn leg je vast wat op het etiket en in de webshop moet staan: categorie (wijn, mousserende wijn, …), herkomstbenaming met BOB/BGA, subregio, alcohol, inhoud, allergenen (sulfieten, ei, melk), ingrediëntenlijst, voedingswaarde per 100 ml (met een schatting uit alcohol en restsuiker), suikergehalte bij mousserend, bottelaar, importeur (verplicht bij wijn van buiten de EU), e-label-link, keurmerken (vegan, biologisch met controlecode, Terra Vitis, HVE, …) en afsluiting, rijping, serveertemperatuur en bewaarpotentieel. Bij elke wijn staat of de informatie compleet is voor verkoop online, en op de wijnkaart filter je op **Wettelijke info onvolledig** of op keurmerk. Alle velden komen ook mee via de API en de MCP-koppeling.

**Events en voorraad.** Een event via Bevco gebruikt eerst de eigen flessen van Bevco en daarna die van Vinonair, net als elke andere verkoop. Wat van Vinonair op gaat of breekt, komt vanzelf in de maandelijkse doorbelasting. Flessen die bij een event staan tellen als fysiek, maar niet als beschikbaar: de webshop verkoopt ze dus niet, en verkopen zonder gekozen locatie boeken ze nooit af. Plan je een event met meer flessen dan er zijn, dan zie je het tekort bij het event en op het overzicht.

**Kostprijs.** Per wijn rekent het systeem een gewogen gemiddelde kostprijs uit. Flessen uit inkooporders tellen mee tegen hun inkoopprijs. Flessen die er zonder inkooporder bij kwamen (een telling of correctie, zoals je beginvoorraad) tellen mee tegen de **inkoopprijs** die je bij de wijn invult. De kostprijs bepaalt de marge, de voorraadwaarde en het interne tarief als je dat leeg laat. De inkoopprijs zien alleen beheerders: andere bedrijven en apps krijgen hem niet te zien.

De app werkt ook op telefoon en tablet. Er is geen bouwstap: alles staat in `public/` (losse JavaScript-modules).

## Koppelen

### Eigen software (REST-API)
Stuur bij elk verzoek `Authorization: Bearer <api-sleutel van het bedrijf>` mee.

| Methode | Pad | Wat |
|---|---|---|
| GET | `/api/wijnen` | wijnkaart met de prijzen van jouw bedrijf |
| GET | `/api/wijnen/:sku` | één wijn met voorraad |
| GET | `/api/voorraad?sku=&locatie=` | fysiek, gereserveerd en beschikbaar |
| POST | `/api/reserveringen` | `{referentie, regels:[{sku, aantal}]}` |
| PUT | `/api/reserveringen/:referentie` | `{regels:[{sku, aantal}], locatie?}`: zet de reservering in één keer op deze aantallen (oude vervalt) |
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

Het thema van de webshop staat in [`shopify-thema/`](shopify-thema/README.md).

### The Beverage Company (Claude-app) via MCP
Een Claude-artifact mag geen externe API aanroepen, maar kan wel een *connector* van claude.ai gebruiken. Deze server heeft daarvoor een MCP-endpoint:

1. Ga in claude.ai naar Instellingen → Connectors → Custom connector toevoegen. Gebruik als URL `https://<jouw-server>/mcp/<api-sleutel van BEVCO>`.
2. Geef de Bevco-app de `mcp`-capability. De app kan dan deze tools aanroepen: `wijnen_zoeken`, `voorraad`, `verkoop_boeken`, `reserveren`, `reservering_vrijgeven` en `factuur_maken`.
3. Je kunt het ook gewoon in een chat met Claude gebruiken, bijvoorbeeld: "Hoeveel Rioja hebben we nog en reserveer er 24 voor het event van vrijdag."

De sleutel staat in de URL, omdat een connector zonder OAuth geen headers meestuurt. Deel die URL dus niet. Gebruik voor productie bij voorkeur een aparte sleutel per app.

### E-label scannen
Bij een wijn, en bij een nieuwe wijn, staat de knop **E-label scannen**, onder *Allergenen en ingrediënten*.
- Scan de QR-code met de camera. Je kunt zoomen en de lamp gebruiken, en op telefoons met meerdere camera's een andere camera kiezen.
- Is de QR-code te klein om scherp te krijgen, gebruik dan **Foto maken**. Dat opent de gewone camera van de telefoon, en de foto wordt op volle resolutie en in uitsneden gelezen. Je kunt de QR-code ook met de camera-app scannen en de link plakken.
- De server haalt de e-labelpagina op en leest met vaste leesregels de gegevens eruit: ingrediënten, allergenen, voedingswaarden, alcohol, restsuiker, inhoud, bottelaar en bio-code. Ook de EAN, als die in een GS1-link staat. Er komt geen AI of externe dienst aan te pas.
- De leesregels werken voor pagina's in het Nederlands, Engels, Frans, Italiaans, Spaans, Duits en Portugees.
- Je ziet eerst een voorstel en vinkt aan wat je wilt overnemen. Daarna klik je op *Opslaan*.
- Laadt een e-labelpagina zijn inhoud pas in de browser, dan vindt de server niets. Kopieer dan de tekst van het e-label op je telefoon en plak die in het venster.
- Alleen openbare internetadressen worden opgehaald, nooit interne adressen.
- De camera werkt alleen via https, zoals op Railway.

### Wijngegevens aanvullen met de Claude-app (beheer)
Laat Claude in de Claude-app ontbrekende productinformatie opzoeken en invullen: allergenen, afsluiting, voedingswaarden, keurmerken, herkomst en de rest. Hiervoor is er een aparte beheer-connector met een eigen link (`/mcp/wvc_…`).

1. Ga in de webapp naar **Instellingen → Claude-app** en klik op **Link maken**. Alleen de beheerder kan dit.
2. Ga in claude.ai naar Instellingen → Connectors → Custom connector toevoegen en plak de link.
3. Zet in een chat de connector en *zoeken op het web* aan, en vraag bijvoorbeeld: "Vul de ontbrekende wettelijke informatie van alle wijnen aan."

Claude krijgt daarbij drie extra tools: `wijnen_onvolledig`, `wijn_gegevens` en `wijn_aanvullen`.
- Standaard vult Claude alleen lege velden. Alles wordt eerst door de server gecontroleerd: keuzelijsten, getallen en links.
- De bronnen die Claude gebruikt, komen bij de wijn te staan onder **Bronnen**, zodat je ze kunt nalopen.
- Inkoopprijzen ziet Claude niet.
- De link werkt alleen voor MCP en niet voor de REST-API. Met **Link intrekken** of **Nieuwe link** maak je de oude link direct ongeldig.

### Eventvoorraad (drank, glaswerk en materiaal)
In de map [`eventvoorraad/`](eventvoorraad/README.md) staat een tweede app voor alles wat geen wijn is. Daarmee doe je de voorraad op meerdere locaties, reserveringen per event, terugtellen na afloop en exports naar Excel. Wijnen op een event worden via de REST-API automatisch hier gereserveerd (referentie `EVT-…`). Na het terugtellen wordt het verbruik hier afgeboekt als verkoop of proeverij, plus breuk, en de rest vrijgegeven. Telt de eventvoorraad een locatie die aan een locatie hier gekoppeld is, dan gaan de getelde wijnen naar `POST /api/tellingen` met `alle_eigenaren: true`. Het getelde aantal is dan alles wat er staat, van elk bedrijf samen; het verschil wordt geboekt op de inkoper. Geef de eventvoorraad bij voorkeur de beheersleutel (`WIJN_API_KEY`), dan kies je per event het bedrijf.

## Boekhouding: SnelStart (Vinonair) en Twinfield (The Beverage Company)

Elke factuur kan met één klik, of via de API, naar het boekhoudpakket van het juiste bedrijf:

| Factuur | Vinonair → SnelStart | The Beverage Company → Twinfield |
|---|---|---|
| Klantfactuur van Vinonair | verkoopboeking | — |
| Klantfactuur van Bevco | — | verkoopboeking (dagboek VRK) |
| Doorbelasting Vinonair → Bevco | verkoopboeking | inkoopboeking (dagboek INK) |

- **Bekijk eerst het voorbeeld**: `GET /api/facturen/:nummer/boekhouding`, of de knop *Voorbeeld*. Je ziet dan precies welke JSON (SnelStart) of XML (Twinfield) er verstuurd wordt.
- **Versturen**: `POST /api/facturen/:nummer/boekhouding`. Een kant die al verzonden is, wordt overgeslagen, dus dubbel boeken kan niet. Bij een fout zie je de reden en kun je het opnieuw proberen.
- **Nog niet in de boekhouding**: `GET /api/boekhouding/openstaand`.
- **Terugval**: `GET /api/boekhouding/export.csv?van=&tot=` maakt een CSV voor de boekhouder. Is een factuur handmatig ingevoerd, markeer hem dan met `POST /api/facturen/:nummer/boekhouding/handmatig`.
- **Rekeningschema**: grootboeknummers, btw-codes, dagboeken, de Twinfield-administratiecode (`office`) en debiteur- en crediteurcodes stel je in per bedrijf. Gebruik daarvoor `PUT /api/bedrijven/:code/boekhouding` met bijvoorbeeld:
  ```json
  { "config": { "office": "BEV001", "crediteur_codes": { "VINONAIR": "2000" },
                "omzet_grootboek": { "21": "8000", "9": "8010", "0": "8020" } } }
  ```
  De standaardwaarden zijn voorbeelden. **Laat de boekhouder ze controleren.**
- **Twinfield-debiteuren**: geef bij een klantfactuur van Bevco een `klant_code` mee, of stel `debiteur_codes` in. Twinfield maakt geen debiteuren automatisch aan. SnelStart wel: een onbekende klant wordt daar aangemaakt op naam.

**Status: nog niet getest tegen echte administraties.** De koppelingen volgen de API-structuur van SnelStart (B2B API v2) en Twinfield (XML-webservices). Ze zijn alleen getest tegen een nagebootste server. Doe de eerste echte test met één factuur en controleer het voorbeeld eerst. Bij SnelStart moeten vooral de btw-soorten (`snelstart_btw` in de config) kloppen.

Wat je per pakket moet regelen:
- **SnelStart**: een abonnementssleutel via het SnelStart developer portal, en een koppelsleutel in SnelStart (Koppelingen → Maatwerk).
- **Twinfield**: een OAuth-app bij Wolters Kluwer (client-id en secret). Daarna één keer inloggen om een refresh token te krijgen.

## Online zetten
Zie **[DEPLOY.md](DEPLOY.md)** voor het stappenplan voor Railway. Kort samengevat:
- Koppel de repository aan Railway en voeg een volume toe op `/data`.
- Zet de variabelen `ADMIN_KEY`, `DB_PATH=/data/wijn.db` en `NODE_ENV=production`.
- Maak een internetadres aan.

Bij een lege database maakt de server zelf Vinonair, The Beverage Company en het hoofdmagazijn aan. Er komen dan geen voorbeeldwijnen in. Maak een back-up via Instellingen → Back-up downloaden, of via `GET /api/backup`.

## Nog te beslissen / bewust nog niet gebouwd
- **Shopify-omzet in SnelStart.** Webshoporders boeken de voorraad af, maar de omzet zelf loopt nog via Shopify en de betaalprovider.
- **Creditnota's.** Een factuur kan op `gecrediteerd` worden gezet, maar er komt dan nog geen aparte creditfactuur.
- **Accijns.** Die zit nu in de inkoopprijs als je hem meerekent. Er is geen aparte accijnsadministratie.
- **Gebruikers.** Inloggen gaat nu met een sleutel per bedrijf of met de beheersleutel. Persoonlijke accounts per medewerker, met een wachtwoord en een log van wie wat deed, zijn nog niet gebouwd.
