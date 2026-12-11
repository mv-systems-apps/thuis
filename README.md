# thuis

Boodschappen en acties voor twee personen, gesynchroniseerd via een gedeelde
OneDrive-map. Vierde app naast golf-score, trends en events.

De gedeelde afspraken voor alle apps staan in de repo
[apps-basis](https://github.com/mv-systems-apps/apps-basis): lees eerst
`conventies.md` en `README.md` daar. Het ontwerp van deze app staat in
`ontwerp.md`.

In gebruik; de versie staat onderaan Instellingen in de app. Wat de app doet en hoe: `ontwerp.md`; wat wanneer
veranderde: `wijzigingen.md`. Vijf tabbladen, met vegen rondom: Winkels (favorieten, route met afdelingen),
Artikelen (lijst, zoeken, filters, recepten), Boodschappen (afvinken per winkel en afdeling, winkelmand, Aankopen),
Doen (acties met periode en herhalen; filters Alles, Nu, Later, Ooit, Herhalend; Afgerond en Gedaan) en
Instellingen (synchroniseren, weergave, Doen, Bewaren, backups, logboek).

Tests (alle op dezelfde vaste testdatum, `TEST_DATUM`; `echt` of een andere dag kan ook):
- `node thuis-tests.cjs` — kern (bestand, samenvoegen, bouwers) en bewakers van de opbouw; `APP=<pad>` voor een andere versie
- `NODE_PATH=<map> node thuis-dom.cjs` — schermtests in jsdom met een gesimuleerde OneDrive (`npm i jsdom
  fake-indexeddb` in die map), op een testklok (±55 s; `KLOK=echt` wacht echt). `DEEL=recepten` (of `DEEL=5z30,winkels`)
  draait alleen die delen: een nummer (en `basis`) precies, een woord ergens in de titel. Elk deel heet `<nummer> <scherm>: …` (winkels,
  artikelen, recepten, boodschappen, doen, instellingen, sync, app); een nummer is uniek, mutaties gebruiken het.
- `test-hulp.cjs` — korte regelopmaak met namen voor de testgegevens, omgezet naar en van thuis.json (ook recepten)
- `python3 mutaties.py` — sloopt de kern (en met `dom:<deel>` het scherm) op bekende plekken; elke mutatie moet een gerichte
  controle rood maken (een vastgelopen test telt niet); `--controleer` draait niets maar kijkt of elke mutatie aangrijpt,
  niet dubbel is, haar testdeel bestaat en geldige JavaScript oplevert
- `python3 test-opmaak.py` — opmaak en gedrag in een echte browser (Playwright, `testklok.py`, `testdata.py`)
- `python3 test-beeld.py [ref]` — bij een opknapbeurt: dezelfde schermen (licht en donker) van een vorige versie uit git en
  van de werkmap pixel voor pixel vergeleken; bij een verschil de plaatjes in /tmp/thuis-beeld (geen vaste test)
- `python3 test-prestaties.py` — 2000 artikelen op een 4x tragere processor
- `python3 test-delen-los.py` — draait elk schermtestdeel los: een deel mag niet leunen op wat ervoor draait
- `python3 test-sw-*.py` (zeven) — service worker in een echte browser, gelijk aan die van de andere apps (conventies.md §3)
- `APPS_BASIS=<pad> python3 test-release.py` — release.py op een kopie (stempel, cacheversie, hash, stoppen bij rood,
  nagaan, de tag bij de zip)

Een release: `python3 release.py klaarzetten --basis ../apps-basis` (scripthash, kerntests, stempel van vandaag met het
volgende nummer, cacheversie, check_app; `--sw` ook de service worker-tests), dan `git add`, dan `python3 release.py
nagaan` (stopt als een gewijzigd of nieuw bestand niet klaarstaat; eigen notities horen in `.git/info/exclude`; staat `../doen` ernaast, dan waarschuwt het als code die Thuis en Doen delen niet meer gelijk is,
zie check_gedeeld.py in apps-basis), dan zelf committen en pushen, dan `python3 release.py zip --basis ../apps-basis` (de zip uit wat
gepusht is, als thuis-JJJJMMDD-UUMM.zip, en een tag met de versie op die commit, ook op GitHub).

Na elke wijziging aan de app ook:
`python3 ../apps-basis/check_app.py thuis.html --basis ../apps-basis`

## Herstel

- **thuis.json kwijt of beschadigd**: de app schrijft dan niets en meldt het. In Instellingen → Backups een dagbackup
  terugzetten (in de submap `backups` van de gedeelde map: de laatste 14 dagen en de eerste van elke maand van het
  laatste jaar), of onder Overig "Vóór het terugzetten" of "Bij opnieuw aanmaken". Is het bestand weg, dan biedt de app
  aan het opnieuw te maken met de lijst van de telefoon.
- **Een telefoon kwijt**: in het Microsoft-account (account.microsoft.com, bij de apps met toegang tot je account) de
  toegang van Thuis intrekken; de gedeelde map blijft. Op een nieuwe telefoon: de app openen, aanmelden en de map koppelen met de deellink.
- **Aanmelden lukt niet meer voor iedereen**: de app-registratie bij Microsoft (Azure, persoonlijke accounts, SPA met
  de omleiding naar `thuis.html`, geen geheim dat verloopt) is weg of gewijzigd. Een nieuwe registratie maken en haar
  client-id in `CLIENT_ID` in thuis.html zetten; daarna opnieuw aanmelden op elke telefoon.
