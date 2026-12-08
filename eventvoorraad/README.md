# Eventvoorraad: drank, glaswerk en materiaal per locatie en per event

De zusterapp van de [wijnvoorraad](../README.md). Hier staat alles wat géén wijn is: bier, fris, sterke drank, glaswerk, statafels, tapinstallaties. Je ziet de voorraad op elke locatie en het totaal. Voor elk event reserveer je vooraf wat mee moet, en na afloop tel je terug. Wijnen kun je gewoon op hetzelfde event zetten: die worden automatisch gereserveerd en afgeboekt in de wijnvoorraad.

```
Eventvoorraad ── REST /api ──▶ Wijnvoorraad
  artikelen, locaties, events     reservering EVT-12 → verkoop/proeverij + breuk → rest vrijgeven
  tellingen per locatie           telling van wijnen op een gekoppelde locatie
```

Er zit geen facturatie in. Wel zijn er exports naar CSV voor Excel.

## Hoe het werkt

### Voorraad op meerdere locaties
- Elk artikel heeft een stand per locatie, bijvoorbeeld *Hoofdmagazijn*, *Bar Bevco* of *Bus / aanhanger*. Net als in de wijnvoorraad is elke wijziging een **mutatie** die alleen wordt toegevoegd en nooit wordt aangepast: ontvangst, telling, correctie, breuk, overboeking, naar event of terug van event.
- Het scherm **Voorraad** zet per artikel alle locaties naast elkaar, met deze kolommen:
  - **Op event**: meegegeven en nog niet teruggeteld.
  - **Totaal**: op de locaties plus op events.
  - **Gereserveerd**: gepland voor events die nog niet zijn uitgegeven.
  - **Vrij**.
- Er zijn twee **soorten artikelen**:
  - *verbruik* (drank): wat niet terugkomt, is op.
  - *retour* (glazen, meubilair): moet terugkomen. Wat ontbreekt, telt als *kwijt*.
- **Verpakkingen**: geef op dat er bijvoorbeeld 24 flesjes in een krat gaan. Bij tellen vul je dan *3 krat + 5* in en rekent de app 77 uit.

### Events: plannen → uitgeven → terugtellen
1. **Plannen.** Maak een event met een datum, de klant en de uitgiftelocatie, en vul in wat er mee moet. Dat is meteen een **reservering**. De app laat per regel zien hoeveel er die dag(en) beschikbaar is en waarschuwt bij een tekort:
   - Voor drank telt alles wat al voor andere events is gereserveerd.
   - Voor glaswerk en materiaal tellen alleen events op **dezelfde dagen**: glazen van vorige week komen immers terug.
   - Met *+ Hele categorie* zet je bijvoorbeeld al het glaswerk in één keer op de lijst.
2. **Uitgeven.** Bij het laden vul je in wat er echt meegaat (standaard: zoals gepland). Dat gaat van de uitgiftelocatie af en staat daarna als *op event*. Moet er tijdens het event nog iets heen, gebruik dan **Nalevering**.
3. **Terugtellen.** Per regel vul je in wat terugkomt en wat kapot is:
   - Drank: tel wat dicht of ongebruikt terugkomt; de rest is verbruikt.
   - Glaswerk en materiaal: met **Alles terug** vul je in één klik alles in, en daarna pas je alleen de breuk aan.
   - **Tussentijds opslaan** kan, zodat meerdere mensen samen tellen.
   - Met **Afsluiten** gaat het retour op voorraad (naar de locatie die je kiest) en staat het verbruik vast, met de waarde tegen kostprijs.
   - Je kunt ook direct terugtellen zonder aparte uitgifte. Bij afsluiten wordt de uitgifte dan meteen meegeboekt.
- **Kopiëren**: maak van een afgesloten event een nieuw event. De aantallen zijn dan wat er de vorige keer echt nodig was.
- **Paklijst afdrukken** geeft een lijst met een vakje per regel om af te vinken.

### Wijnen op een event: automatisch in de wijnvoorraad
Zet je een wijn op een event, dan regelt de app de rest in de wijnvoorraad, onder een vaste referentie (bijvoorbeeld `EVT-12`):

| In de eventvoorraad | In de wijnvoorraad |
|---|---|
| Event aanmaken of de planning wijzigen | reservering op precies de geplande aantallen (`PUT /api/reserveringen/EVT-12`) |
| Nalevering | reservering bijgewerkt naar wat is meegegeven |
| Afsluiten | verbruik geboekt als *verkoop* of *proeverij*, kapotte flessen als *breuk*, de rest van de reservering vrijgegeven |
| Annuleren | reservering vrijgegeven |

- Alles is veilig te herhalen. Lukt het niet, bijvoorbeeld omdat de wijnvoorraad even niet bereikbaar is, dan zie je dat bij het event en op het overzicht. Met **Opnieuw proberen** wordt niets dubbel geboekt.
- Gebruik je als koppelsleutel de **beheersleutel** van de wijnvoorraad, dan kies je per event namens welk bedrijf (bijv. The Beverage Company) en uit welke locatie de wijn komt.
- Doorbelasting gaat zoals altijd in de wijnvoorraad: flessen van Vinonair die Bevco gebruikt, komen in de doorbelasting.

### Tellen per locatie
- Bij **Tellen → + Telling** kies je een locatie. Je ziet daar alle artikelen, per categorie, met de stand volgens het systeem.
- **Alle locaties tellen** zet voor elke locatie tegelijk een telling klaar. Zo verdeel je een complete telronde over meerdere tellers.
- Je invoer wordt vanzelf bewaard. Alleen de regels die jij invult worden opgeslagen, zodat tellers elkaar niet overschrijven.
- **Blind tellen** verbergt de systeemvoorraad, zodat je telt wat er echt staat.
- **Verwerken** boekt alleen de verschillen. Met *Niet-getelde artikelen op 0 zetten* doe je een volledige telling.
- **Wijnen meetellen**: koppel bij Instellingen een locatie aan dezelfde plek in de wijnvoorraad. Op die locatie tel je dan ook de wijnen, en de verschillen worden in de wijnvoorraad geboekt. Dat werkt over alle eigenaren samen; het verschil gaat op de voorraad van de inkoper. Hiervoor is de beheersleutel van de wijnvoorraad nodig.

### Exporteren
Alle exports zijn CSV-bestanden met puntkomma's. Ze openen direct goed in Nederlandse Excel.

| Export | Waar |
|---|---|
| Voorraad per locatie, met totaal, gereserveerd, vrij en waarde | Voorraad → Exporteren, of Instellingen |
| Events met alle regels (gepland, mee, retour, breuk, verbruikt, waarde) over een periode | Events → Exporteren |
| Verbruik per artikel over een periode (alle afgesloten events samen, wijnen ook) | Events → Exporteren |
| Eén event, of één telling | knop *CSV* op het event of de telling |
| Alle bewegingen | Instellingen → Exporteren |

## Starten

```bash
cd eventvoorraad
npm install
npm run seed        # alleen om te proberen: 3 locaties, 10 artikelen, 2 events
ADMIN_KEY=kies-een-lang-geheim WIJN_API_URL=http://localhost:3000 WIJN_API_KEY=<sleutel wijnvoorraad> PORT=3100 npm start
```

Open daarna http://localhost:3100 en log in met de `ADMIN_KEY`.

| Variabele | Doel |
|---|---|
| `ADMIN_KEY` | inloggen met alle rechten; minstens 24 tekens |
| `TEL_KEY` | *(optioneel)* sleutel voor medewerkers: tellen, uitgeven, terugtellen, overboeken en breuk melden, maar geen events of artikelen beheren |
| `WIJN_API_URL` | adres van de wijnvoorraad, bv. `https://wijnvoorraad-production.up.railway.app` |
| `WIJN_API_KEY` | de beheersleutel van de wijnvoorraad (aanbevolen), of de API-sleutel van één bedrijf |
| `EVENT_PREFIX` | voorvoegsel van de referentie in de wijnvoorraad, standaard `EVT` |
| `DB_PATH` | pad naar de database, standaard `./event.db` |
| `NODE_ENV` | `production` online: de server start dan niet zonder geldige `ADMIN_KEY` |
| `PORT` | poort, standaard 3100 |

Zonder `WIJN_API_URL` en `WIJN_API_KEY` werkt alles behalve de wijnen.

## Online zetten op Railway
Gebruik hetzelfde project als de wijnvoorraad en voeg een tweede dienst toe:
1. **+ New → GitHub Repo** en kies opnieuw `youtube772/wijnvoorraad`.
2. Zet bij de nieuwe dienst onder **Settings → Source → Root Directory** de waarde **`eventvoorraad`**.
3. Voeg een volume toe met mount path **`/data`**.
4. Zet bij **Variables** deze variabelen:
   - `ADMIN_KEY`: een eigen sleutel, niet dezelfde als die van de wijnvoorraad.
   - `DB_PATH=/data/event.db`
   - `NODE_ENV=production`
   - `WIJN_API_URL`: het adres van de wijnvoorraad.
   - `WIJN_API_KEY`: de beheersleutel van de wijnvoorraad.
   - Eventueel `TEL_KEY`.
5. Ga naar **Settings → Networking → Generate Domain**.
6. Zet het aantal replicas op 1 en download regelmatig een back-up via **Instellingen → Back-up downloaden**.

Gebruik voor `WIJN_API_URL` het openbare https-adres van de wijnvoorraad (stap 5 van [DEPLOY.md](../DEPLOY.md)). Controleer daarna bij **Instellingen → Wijnvoorraad** in de eventvoorraad of er *verbonden* staat.

## API (kort)
Stuur bij elk verzoek `Authorization: Bearer <ADMIN_KEY of TEL_KEY>` mee.

| Methode | Pad | Wat |
|---|---|---|
| GET | `/api/voorraad` | stand per artikel per locatie, op event, gereserveerd, vrij |
| POST | `/api/boekingen` | `{type: ontvangst\|correctie\|breuk, locatie, regels:[{artikel_id, aantal}]}` |
| POST | `/api/overboekingen` | `{van, naar, regels}` |
| GET/POST/PUT | `/api/events`, `/api/events/:id` | event met `regels:[{artikel_id \| wijn_sku, gepland}]` |
| GET | `/api/beschikbaarheid?van=&tot=&locatie=&event=` | wat er op die dagen vrij is per artikel |
| POST | `/api/events/:id/uitgifte` | `{regels:[{id, meegegeven}]}` |
| POST | `/api/events/:id/terugtellen` | tussentijds: `{regels:[{id, retour, breuk}]}` |
| POST | `/api/events/:id/afsluiten` | idem, en verwerken (`retour_locatie`, optioneel `meegegeven`) |
| POST | `/api/events/:id/annuleren`, `/kopie`, `/wijn-sync` | |
| POST | `/api/tellingen`, `/api/tellingen/ronde` | telling starten (per locatie of alle locaties) |
| PUT | `/api/tellingen/:id` | `{regels:[{artikel_id, geteld}], wijnen:[{wijn_sku, geteld, systeem}]}` |
| POST | `/api/tellingen/:id/verwerken` | `{ontbrekend_is_nul?}` |
| GET | `/api/export/{voorraad,events,verbruik,mutaties}.csv`, `/api/export/events/:id.csv`, `/api/export/tellingen/:id.csv` | exports |

## Bewust nog niet gebouwd
- **Inkooporders** voor drank en materiaal: een levering boek je nu als *Ontvangst*.
- **Persoonlijke accounts**: er is één beheersleutel en één tellersleutel. Wie wat deed wordt nog niet per persoon bijgehouden.
- **Een afgesloten event heropenen**: een fout na het afsluiten herstel je met een correctie. Voor wijnen doe je dat in de wijnvoorraad.
