# Shopify-thema Vinonair

Eigen thema voor de webshop van Vinonair, op basis van het prototype. Er is geen bouwstap.

**In het thema:** startpagina, wijnlijst met filters en zoeken, productpagina met smaakprofiel en etiketinformatie, staffelprijzen, wijnkompas, wijn bij je gerecht, proefpakketten, mandje met 18+-bevestiging, herroepingspagina, contact en een "Binnenkort open"-pagina.

**Later:** wijnclub, AI-sommelier, cadeaubonnen verkopen, zakelijk en Engels. De teksten staan nu in het Nederlands in de bestanden. Voor Engels moeten ze eerst naar `locales/`.

## Online zetten

1. Maak de zip vanuit deze map:
   ```bash
   zip -r ../vinonair-thema.zip assets config layout locales sections snippets templates
   ```
2. Shopify → **Webshop → Thema's → Thema toevoegen → Zipbestand uploaden**.
3. **Thema-instellingen → Bedrijfsgegevens**: vul alles in. Dit is wettelijk verplicht.
4. Maak deze pagina's aan (**Webshop → Pagina's**) en kies rechts het themasjabloon. Het webadres moet precies kloppen:

   | Pagina | Webadres | Sjabloon |
   |---|---|---|
   | Wijnkompas | `/pages/wijnkompas` | `wijnkompas` |
   | Wijn bij je gerecht | `/pages/wijn-bij-je-gerecht` | `gerecht` |
   | Overeenkomst herroepen | `/pages/herroepen` | `herroepen` |
   | Contact | `/pages/contact` | `contact` |

5. Maak automatische collecties op producttype: `rood`, `wit`, `rose` en `bubbels` (Champagne of Mousserend).
6. Zet deze collecties en pagina's in het hoofdmenu. Kies in de thema-editor de wijn van de week en de wijnen per proefpakket.
7. Installeer de gratis app **Search & Discovery** van Shopify om te filteren op land, druif en soort.
8. Vul bij **Instellingen → Beleid** de voorwaarden, het privacybeleid, het retourbeleid en het verzendbeleid in.

## Productgegevens

- **Producttype**: `Champagne`, `Mousserend`, `Rosé`, `Wit` of `Rood`. Wijnen zonder producttype doen niet mee in het kompas.
- **Verkoper**: de producent.
- **SKU**: gelijk aan de SKU in de wijnvoorraad. Daarop werkt de koppeling.
- **Metavelden**, naamruimte `wijn`:

| Sleutels | Type | Inhoud |
|---|---|---|
| `land` `regio` `druiven` `jaargang` `herkomstbenaming` `rijping` `afsluiting` `serveertemperatuur` `bewaren` `keurmerken` `score` `spijs` | tekst | wijnfeiten |
| `categorie` `alcohol` `inhoud` `allergenen` `ingredienten` `energie` `voedingswaarde` `bottelaar` `importeur` `suikergehalte` | tekst | etiketinformatie |
| `e_label` | URL | link naar het e-label |
| `body` `fris` `tannine` `fruit` `hout` `kruid` `mineraal` `afdronk` | geheel getal | smaakprofiel, 1 t/m 5 |
| `tonen` | tekst | proefnotities met komma's: `citroen, peer, krijt` |
| `gerechten` | tekst | namen uit `GERECHTEN` in `assets/advies.js`, met komma's |
| `staffel` | tekst | `3:4,6:8,12:15` = vanaf 3 flessen 4%, vanaf 6 8%, vanaf 12 15% |

Ontbreekt er verplichte etiketinformatie, dan zie je dat op de productpagina in de thema-editor. Klanten zien die melding niet, en het thema houdt de verkoop niet tegen.

## Let op

- **Staffelkorting stel je op twee plekken in.** Het metaveld toont de korting. De echte korting is een automatische korting in Shopify (**Kortingen**) met een minimumaantal, één per trede. Wijken ze af, dan ziet de klant een andere prijs dan hij betaalt. Shopify telt binnen een collectie alle flessen samen; per wijn tellen vraagt dus een korting per wijn. Test dit vóór de opening.
- **18+-bevestiging.** De klant moet dit in het mandje zelf aanvinken; het vakje staat nooit vooraf aan. Het antwoord staat bij de bestelling. Zet snelle betaalknoppen niet op de product- of mandjepagina, want die slaan deze stap over. Wie rechtstreeks naar `/checkout` gaat, slaat hem ook over. Dat is alleen af te sluiten met een checkout-app: regel dat vóór de opening.
- **Herroepen.** Het formulier komt als e-mail bij de winkel binnen. Shopify stuurt de klant niet vanzelf een ontvangstbevestiging, terwijl die direct moet volgen. Regel dit vóór de opening met een app of automatische mail.
- **Tot de opening** blijft de webshop met een wachtwoord afgesloten. Bezoekers zien dan "Binnenkort open" en kunnen hun e-mailadres achterlaten.
