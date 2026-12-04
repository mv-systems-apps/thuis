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
  fake-indexeddb` in die map), op een testklok (±35 s; `KLOK=echt` wacht echt). `DEEL=doen` (of `DEEL=5z30,winkel`)
  draait alleen de delen met dat woord in hun nummer of titel.
- `test-hulp.cjs` — korte regelopmaak met namen voor de testgegevens, omgezet naar en van thuis.json (ook recepten)
- `python3 mutaties.py` — sloopt de kern (en met `dom:<deel>` het scherm) op bekende plekken; elke mutatie moet rood worden
- `python3 test-opmaak.py` — opmaak en gedrag in een echte browser (Playwright, `testklok.py`)
- `python3 test-prestaties.py` — 2000 artikelen op een 4x tragere processor
- `python3 test-sw-*.py` (zes) — service worker in een echte browser, gelijk aan die van de andere apps (conventies.md §3)

- `APPS_BASIS=<pad> python3 test-release.py` — release.py op een kopie (stempel, cacheversie, hash, stoppen bij rood)

Een release: `python3 release.py klaarzetten --basis ../apps-basis` (scripthash, kerntests, stempel van vandaag met het
volgende nummer, cacheversie, check_app; `--sw` ook de service worker-tests), dan zelf committen en pushen, dan
`python3 release.py zip --basis ../apps-basis` (de zip uit wat gepusht is, als thuis-JJJJMMDD-UUMM.zip).

Na elke wijziging aan de app ook:
`python3 ../apps-basis/check_app.py thuis.html --basis ../apps-basis`
