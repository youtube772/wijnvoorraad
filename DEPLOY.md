# Online zetten op Railway — stappenplan

Na deze stappen draait de wijnvoorraad op een eigen internetadres. Je logt in met je beheersleutel en elke wijziging op GitHub wordt automatisch online gezet. Reken op ongeveer 15 minuten.

**Kosten:** het Hobby-abonnement van Railway kost ongeveer $5 per maand, inclusief verbruik. Voor dit systeem is dat ruim genoeg.

> De knoppen in Railway kunnen iets anders heten dan hieronder. Het idee blijft hetzelfde.

---

## 1. Account aanmaken
1. Ga naar **railway.com** en klik op **Login**. Kies **Login with GitHub** en log in als `youtube772`.
2. Kies het **Hobby**-abonnement en vul je betaalgegevens in. Zonder abonnement blijft de dienst niet aan staan.

## 2. Project aanmaken vanuit GitHub
1. Klik op **New Project** → **Deploy from GitHub repo**.
2. Zie je `wijnvoorraad` niet? Klik dan op **Configure GitHub App** en geef Railway toegang tot die repository.
3. Kies **youtube772/wijnvoorraad**. Railway begint meteen te bouwen. **De eerste poging mislukt**, en dat hoort zo: de beheersleutel is nog niet ingesteld (stap 4).

## 3. Opslag toevoegen (belangrijk!)
Zonder deze stap ben je bij elke update alle gegevens kwijt.
1. Klik in het project met de rechtermuisknop op de dienst `wijnvoorraad` en kies **Attach Volume**. Je kunt ook **+ New → Volume** gebruiken.
2. Vul als mount path in: **`/data`**

## 4. Instellingen (variabelen)
Open de dienst en ga naar het tabblad **Variables**. Voeg toe:

| Naam | Waarde |
|---|---|
| `ADMIN_KEY` | een lange, willekeurige sleutel van minstens 32 tekens (zie hieronder) |
| `DB_PATH` | `/data/wijn.db` |
| `NODE_ENV` | `production` |

**Een goede beheersleutel maken:** laat je wachtwoordmanager een wachtwoord van 40 tekens maken, of gebruik de wachtwoordgenerator van je browser. Bewaar de sleutel in je wachtwoordmanager. Met deze sleutel kan iemand alles zien en wijzigen, dus deel hem niet.

Na het opslaan start Railway de dienst opnieuw. Onder **Deployments** moet de laatste versie nu groen worden. In de logs staat dan:
```
Lege database: Vinonair, The Beverage Company en het hoofdmagazijn aangemaakt.
Wijnvoorraad draait op poort 8080
```

## 5. Internetadres
1. Ga naar **Settings → Networking** en klik op **Generate Domain**. Je krijgt een adres als `wijnvoorraad-production.up.railway.app`.
2. *(Optioneel)* Wil je een eigen adres, zoals `voorraad.vinonair.nl`? Klik dan op **Custom Domain** en vul het adres in. Railway toont een CNAME-record; zet dat bij je domeinbeheerder. Na een paar minuten tot een uur werkt het, met https.

## 6. Eerste keer inloggen en inrichten
Open het adres en log in met je `ADMIN_KEY`. Doe daarna dit:
1. **Instellingen**: vul bij Vinonair en The Beverage Company het adres, KvK-nummer, btw-nummer en IBAN in. Die staan op elke factuur. Een bedrijf zonder volledige gegevens heeft het label *gegevens invullen*.
2. **Instellingen → Locaties**: voeg de andere voorraadlocaties toe, zoals de kelder van Bevco.
3. **Instellingen → Leveranciers**: voeg je leveranciers toe.
4. **Wijnkaart → + Nieuwe wijn**: voer je wijnen in en stel per wijn de prijzen per bedrijf in.
5. **Inkoop**: maak een inkooporder voor je huidige voorraad en boek die als ontvangen. Je kunt ook **Voorraad → Voorraad tellen** gebruiken en per wijn je huidige voorraad invullen.

## 7. Back-ups
- Klik regelmatig, bijvoorbeeld wekelijks, op **Instellingen → Back-up downloaden** en bewaar het bestand op een veilige plek. Dat bestand bevat de hele database.
- Railway heeft ook back-ups van volumes. Kijk bij het volume onder **Backups** of dat in jouw abonnement zit, en zet het dan aan.
- **Zet het aantal replicas op 1.** Het systeem gebruikt één databasebestand; meerdere kopieën tegelijk gaan niet samen.

---

## Daarna: de koppelingen aanzetten
Je kunt deze stappen los van elkaar doen, wanneer het jou uitkomt. Na elke nieuwe variabele start Railway de dienst vanzelf opnieuw.

### Bevco-app en Claude (MCP)
1. Ga in de webapp naar **Instellingen** en klik bij The Beverage Company op **Kopieer** naast de MCP-link.
2. Ga in claude.ai naar **Instellingen → Connectors → Add custom connector** en plak de link.
3. De Bevco-app (en Claude in een chat) kan nu voorraad opvragen, reserveren, verkopen boeken en facturen maken.

### Shopify (Vinonair)
1. Vul bij elke wijn de **Shopify variant-id** in, of gebruik in Shopify dezelfde SKU.
2. Ga in Shopify naar **Instellingen → Meldingen → Webhooks** en maak er twee aan:
   - `Order creation`: `https://<jouw-adres>/webhooks/shopify` (JSON)
   - `Order cancellation`: hetzelfde adres
3. Zet het geheim dat Shopify toont als variabele `SHOPIFY_WEBHOOK_SECRET` in Railway.
4. Om de voorraad ook terug te zetten naar Shopify: maak in Shopify een custom app met de rechten `read_products` en `write_inventory`. Voeg dan deze variabelen toe:

| Naam | Waarde |
|---|---|
| `SHOPIFY_STORE` | `jouwwinkel.myshopify.com` |
| `SHOPIFY_TOKEN` | het Admin API-token van de custom app |
| `SHOPIFY_LOCATION_ID` | de id van de Shopify-locatie |
| `SHOPIFY_SYNC_MINUTEN` | `10` (elke 10 minuten bijwerken) |

### Aanvullen met Claude (wijngegevens opzoeken)

De knop **Aanvullen met Claude** bij een wijn zoekt de gegevens op internet op en vult lege velden in. Daarvoor is een API-sleutel van Anthropic nodig:

1. Log in op [platform.claude.com](https://platform.claude.com) (een apart account naast claude.ai), zet bij **Billing** wat tegoed klaar en maak bij **API keys** een sleutel aan.
2. Zet in Railway bij **Variables**:

| Naam | Waarde |
|---|---|
| `ANTHROPIC_API_KEY` | de sleutel (begint met `sk-ant-`) |

Elke keer aanvullen kost enkele tientallen centen (Claude Opus 5.5 plus een paar zoekopdrachten). Zonder sleutel werkt de rest van de app gewoon; de knop meldt dan dat hij nog niet is ingesteld.

### Boekhouding
| Naam | Waar haal je het |
|---|---|
| `SNELSTART_SUBSCRIPTION_KEY` | SnelStart developer portal (abonnement op de B2B API) |
| `SNELSTART_CLIENT_KEY` | in SnelStart: Koppelingen → Maatwerk → koppelsleutel |
| `TWINFIELD_CLIENT_ID`, `TWINFIELD_CLIENT_SECRET` | Wolters Kluwer developer portal (OAuth-app) |
| `TWINFIELD_REFRESH_TOKEN` | eenmalig via de OAuth-login van Twinfield |

Stel daarna bij **Instellingen → Boekhouding** de grootboeknummers, btw-codes en de Twinfield-administratiecode in. Laat de boekhouder ze controleren. Test eerst met één factuur: open die, klik op **Voorbeeld** en daarna op **Naar boekhouding sturen**.

---

## Als er iets misgaat
- **De deploy mislukt met "ADMIN_KEY ontbreekt"**: zet `ADMIN_KEY` (minstens 24 tekens) bij Variables.
- **Gegevens weg na een update**: het volume ontbreekt, of `DB_PATH` wijst er niet naar. Controleer stap 3 en 4.
- **Inloggen lukt niet**: kopieer de sleutel opnieuw, zonder spaties ervoor of erachter.
- **Logs bekijken**: open de dienst en klik op **Deployments**, dan op de laatste deploy en daarna op **View logs**.
