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

Tests (de regels: `ontwerp.md` §7a, onder Tests):

- `node thuis-tests.cjs` — kern en bewakers van de opbouw
- `NODE_PATH=<map> node thuis-dom.cjs` — schermtests in jsdom (`npm i jsdom fake-indexeddb` in die map); `DEEL=<nummer of woord>`
- `python3 mutaties.py` — mutaties; `--controleer` draait niets
- `python3 test-opmaak.py` — opmaak in een echte browser (Playwright); `DEEL=<naam of woord>`
- `python3 test-beeld.py [ref]` — schermen pixel voor pixel tegen een vorige versie (bij een opknapbeurt)
- `python3 test-delen-los.py` — elk schermtestdeel los
- `python3 test-prestaties.py` — 2000 artikelen op een tragere processor
- `python3 test-sw-*.py` — service worker (acht)
- `node test-kruis.cjs` — vóór een push: de vorige versie (laatste tag, of `VORIGE=<pad>`) en deze lezen en schrijven
  elkaars bestand
- `APPS_BASIS=<pad> python3 test-release.py` — release.py op een kopie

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
