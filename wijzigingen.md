# thuis — wijzigingen

Wat wanneer veranderde en waarom, kort per dag. Hoe de app nu werkt staat in `ontwerp.md`; de details per wijziging
in git.

## 13 december 2026
- Review app-breed (werking, sync, schuld, formaat, veiligheid, stress, toegankelijkheid, snelheid). Eerst sync en data:
  - Aankopen per artikel en keer: eraf en weer op, of afvinken-terug-afvinken op twee telefoons, geeft één aankoop.
  - Weer op de lijst zetten wint niet van later kopen of eraf halen door de ander (melding "staat niet weer op de
    lijst"); een tik die al verwerkt was volgt een samengevoegd artikel of afdeling; deze keer volgt bij samenvoegen.
  - Alleen leesrecht op de map (403): één melding, niet steeds opnieuw proberen; Nu synchroniseren probeert wel.
  - Afmelden of een andere map in één venster: de andere vensters stoppen en herladen; aanmelding en map vers gelezen.
  - De lijst die een telefoon apart bewaart als thuis.json opnieuw is aangemaakt: per telefoon een eigen bestand.
  - Elke wijziging draagt de versie: van een nieuwere versie wacht hij, een onbekende van een oudere vervalt met een
    melding (hield anders de wachtrij op).
  - Een instelling die niet klopt maakt het bestand niet meer onleesbaar (standaard gebruikt, waarde bewaard); een
    oud venster houdt zijn lijst en herlaadt als een ander venster een nieuwer formaat schreef.
- Snelheid en offline:
  - Aankopen of Afgerond op het maximum: afvinken duwt hier meteen de oudste eruit; de ronde daarna tekent niet alles
    opnieuw. Bewaren kan nu ook 1000.
  - Zwak bereik: een trage maar levende download komt er wel (grens per stuk); vastgelopen = "Trage verbinding" (niet
    offline) en vanzelf opnieuw. Ook de installatie van een nieuwe versie blijft niet eeuwig hangen.
  - Starten: de koppeling meteen in beeld; een mislukte controle of Microsoft bereikbaar is, niet bij elke start opnieuw.
    Wie tikt of typt terwijl de app stil wil aanmelden, blijft in de app.
  - In de winkel langer bundelen als de ander niet bezig is (20 s, hooguit 60 s); de dagbackup niet uploaden als de
    andere telefoon hem vandaag al maakte.
  - Gedaan per "Lijsten per" met Toon meer; één luisteraar voor een ander formaat; test-prestaties meet van tik tot
    scherm.
- Formaat en update: een ouder formaat wordt omgezet (OMZETTINGEN, nu leeg; omzettingen blijven minstens 12 maanden),
  zonder omzetting "ouder formaat" (ook bij Backups); na een update blijven kopie en keuzes staan als alleen het
  formaat anders is. De vingerafdruk van de toegestane waarden is nu per veld en op gedrag. Nieuw: test-kruis.cjs
  (vorige en deze versie lezen elkaars bestand) en een checklist voor een nieuw formaat; de tags van de releases sinds
  1352959-001 staan er weer (lokaal).
- Werking: niet van tabblad wisselen door te vegen in een bewerkscherm of tekstveld; dubbel getikt op het rondje haalt
  er één af; in het paneel Aankoop/Afgerond de fouten in het paneel, "Wijzigingen opslaan?" bij sluiten, Opnieuw slaat
  eerst op, en geen naam met # (ook niet via + in een keuzelijst); een gevonden artikel aantikken houdt het getypte
  aantal; ingrediënt, recept of afdeling intussen verwijderd terwijl het paneel open stond: een melding met
  Terugzetten; zoeken in Boodschappen ook op tags (met het taglijstje); Opnieuw in Afgerond haalt een voorbije datum
  weg en springt naar de actie in Doen.
- Afsluiten op Android zoals Doen (de vraag zonder eigen stap: nog eens terug sluit de app); donkere modus wisselt
  ook in de nacht van de zomertijd op tijd; Retry-After ook als datum (de langste wachttijd telt); de aanmelding
  vernieuwen met een slot tussen vensters; het taglijstje zoekt ook midden in een tag en een _ blijft een _;
  openklappen schuift het blok in beeld; een volle map in pagina's; Ctrl+Enter en Alt+cijfer op de laptop.
- Veiligheid: bij koppelen van wie de map is en een waarschuwing bij een openbare bewerkkoppeling; niet in een frame
  van een andere site; index.html draait geen enkel script (script-src 'none'); onzichtbare tekens uit namen, geen
  download boven 5 MB; __proto__ als onbekend veld blijft; CSV beschermt elke cel die met - begint.
- Schuld: CSV Afgerond met notitie, periode en herhaling; geen reviewcodes meer in het commentaar van de tests (met
  bewaker); test-delen-los vindt elk deel; release.py zet stempel en cacheversie terug als check_app faalt (geen dubbele
  ophoging) en draait de kruistest.
- Schuld: zes bewakers die een afgeronde opknapbeurt vastpinden weg (de afspraken staan in ontwerp.md §7a); opzoeken
  van winkels en recepten op naam via winkelOpNaam/receptOpNaam; kerntests op dezelfde testdatum als de schermtests
  (30 nov); kleine namen en commentaar.
- Toegankelijkheid: Tab vanuit een tekstveld zet de focusrand aan; Ongedaan maken pauzeert met de focus of muis erop;
  met een paneel open is de rest onbereikbaar (inert); de naam van de Wanneer-knoppen begint met wat er staat; de
  titel van het venster noemt het tabblad; de zoekbalken onderin zijn een zoekgebied.
- Toegankelijkheid: na een tik in een lijst blijft de focus op die regel (of de volgende) en hoort een schermlezer wat
  er gebeurde ("Melk in de winkelmand"); de focus gaat mee naar Aankopen, Afgerond, Backups en Logboek en terug naar de
  knop; Escape sluit ook een open winkel of recept; afdelingen en Op de lijst zijn koppen.
- De pijl van een inklapkop heeft een vaste naam (open of dicht zegt de schermlezer zelf). Schuld: namen gelijk aan Doen
  (inBeeld, tabInBeeld, drukTot); volledige namen van de schermtestdelen; test-opmaak zonder dubbele lijst; ontwerp.md
  rechtgezet (vegen in Afgerond en Aankopen, meldingen die vanzelf weggaan).
- Afgerond en Aankopen: naar links vegen opent het venster van de regel (zoals Doen); verwijderen gaat met de prullenbak
  daar, niet meer met één veeg.
- Panelen vegen zoals Doen: omlaag sluit voorbij een derde van de hoogte of na een snelle veeg (de waas wordt lichter);
  omhoog groeit een vol paneel mee tot het hele scherm onder de kop.
- "… staat al op de lijst" en "… staat al open" bij Opnieuw zijn een gewone melding (paars), geen waarschuwing meer.
- Zoals Doen: een oranje bevestiging heeft alleen een oranje knop (de tekst gewoon), de knoppen 6/16 px marge; in het
  leesvenster het volle oog.
- Starten: de lijst toont meteen of je gekoppeld bent (niet meer even "Nog niet gekoppeld"); de keuzes worden tegelijk
  gelezen in plaats van na elkaar.
- Een paneel dat je naar het hele scherm veegde, gaat mee met het toetsenbord en draaien; Alt+cijfer werkt niet in een
  tekstveld (Mac: Option+cijfer typt daar een teken); na het koppelen geen "map van …" als je eigen naam nog onbekend is.
- Onderhoud (niets anders te zien): melding, Aankopen/Afgerond tekenen, het paneel van een regel en terugzetten in kleinere
  delen; aanmelding en map vers lezen op één manier; het kruisje van de wis-knoppen op één plek; de beeldtest zonder
  overgangen (gaf soms een verschil bij een schakelaar).
- Een afgeronde actie weer open (Opnieuw in Afgerond, of terugtikken onder Gedaan) = nog niet klaar: de regel gaat uit
  Afgerond en de datum blijft (voorbij: Te laat). Ongedaan maken zet beide terug. Een herhalende gaat terug naar die
  keer, zoals terugtikken onder Gedaan.
- Het wolkje (zoals Doen): offline een streep erdoor; vraagt OneDrive om even te wachten, dan "even wachten" met een
  klokje in plaats van "niet gelukt".
- Volgorde (afdelingen in de route, favoriete winkels) ook met het toetsenbord: Tab naar de greep, pijl omhoog of omlaag.
- De focusrand (werken met Tab) is in de lichte stand paars; in donker en op paarse vlakken blijft hij cyaan.
- Meer contrast: de schakelaar in de stand uit, de grijze tekst in een leeg veld (donker), "(gram)" bij een eenheid, en
  "gekocht vandaag" bij een artikel dat niet op de lijst staat (niet meer extra vager).
- Schermlezer: het rondje en "Alle wekelijkse" hebben een vaste naam (de stand alleen als "ingedrukt"); het icoon van
  een ingrediënt is geen aparte stop meer.
- Knijpzoomen mag weer (telefoon en touchpad), voor wie slecht ziet.
- Schermlezer: het wolkje zegt de stand en waar een tik heen gaat ("Bijgewerkt 10:42, naar Instellingen").

## 12 december 2026
(ook wat er op 11 december na de lijst hieronder bijkwam)
- Overgangscode weg nu beide telefoons bijgewerkt zijn: datumtijd (aankoopdag zonder tijd), oudeVelden (instelling
  wekelijks, opdoor) en hoeveelerbij (de oude erbij-handeling). Een backup van daarvoor met zulke data is niet meer
  goed terug te zetten.
- Notitieknoppen zoals Doen: Datum bovenaan en Tag (regel boven en regel onder weg); de regel met de cursor komt in beeld.
- Afgerond zoals Doen: onder de naam de datum van de actie (met herhaling) en de eerste regel van de notitie; zoeken ook
  op de notitie; de notitie achteraf te wijzigen, met de notitieknoppen. Nieuwe optionele velden (notitie, datum,
  herhaal); oudere regels hebben ze niet.
- Na review: vensters (Afgerond, recept) scrollen bij een lange notitie, Opslaan blijft in beeld; Ongedaan maken en
  Opnieuw in Afgerond houden de notitie; tagkeuze bij zoeken in Afgerond; de schermlezer hoort alleen de eerste
  notitieregel; een losse "#" na Tag telt niet. Opgeruimd: één notitieVak, één luisteraar voor de cursor, een korte
  vingerafdruk als sleutel voor Aankopen en Afgerond.
- Typen telt niet meer op: wat je typt vervangt aantal en hoeveelheid van deze keer, net als Deze keer in Artikel
  bewerken (optellen gaf verwarring; typen jullie het allebei, dan stond het dubbel). Een oudere versie kan de oude
  erbij-handeling nog sturen (overgang hoeveelerbij).
- De hoeveelheid van een recept is een hint, net als het aantal: op de rij je eigen deel, "Lasagne 250 g" eronder. De
  aankoop bij afvinken bewaart wel het totaal.
- Filters, zoeken en afdelingen tonen bij een artikel op de lijst het aantal van deze keer; bij "?" ook "?×".
- Zoeken in Eenheid en Verpakking alleen op de keuzes, niet op de kop van een groep.
- Ongedaan maken zet ook het eigen aantal terug (na uit het recept halen) en de afgeronde kopie van een herhalende actie.
- De schermlezer zegt "aantal: kijk zelf" bij ?×, zonder dubbele komma.
- Toch koppelen?: zolang het openstaat start geen ronde; OneDrive vol: eigen keuzes plannen meteen een ronde.
- Een recept verwijderen laat hoeveelheid, verpakking en notitie bij afvinken en terugzetten staan.
- Opknapbeurt zonder zichtbaar verschil: thuis.html onder kloppende koppen (alle iconen bij elkaar); één keuzeVeld in
  Instellingen; meten via pasOf/pasLabel; de hoeveelheidsregel overal via hoeveelRegel; het totaal met recepten
  alleen nog bij afvinken (aankoopHoeveel); dode parameters weg; tekstvakken, lijstje en tabblad-in-beeld elk op één
  plek.
- Tests: schermtestdelen met een nummer en een vast schermwoord, het deel in elke FOUT-regel; de opmaaktest in delen
  (DEEL=); de bewakers in de kerntests bij elkaar onder één kop; mutaties.py --controleer kijkt ook op dubbele en
  ongeldige mutaties; de overgang hoeveelerbij in één kerntest.

## 11 december 2026
- Geen verwijzingen naar reviewpunten of oude versienummers meer, ook niet in de namen van de mutaties (kerntest).
- Keuzerijen en het lijstje boven de balk zijn gewone knoppen (aria-pressed) in plaats van radiogroep en listbox.
- Vangnet voor browsers zonder :has (oude iOS) geschrapt.
- Opmaak van de tekstvakken in de editors op één plek; het pijltje van keuzevelden via de CSS (--pijl) in plaats van 13
  losse kopieën.
- Lijstregels uit het geheugen (Artikelen, Winkels, Boodschappen, Doen) via één hulpfunctie `uitGeheugen`.
- Kerntests die alleen bewaakten dat oude code weg was, geschrapt of herschreven naar het gedrag van nu.
- Resten weg: opdoor in testgegevens en samenvoegen, het ongebruikte versienummer in gezien, de id wolkTeken; een
  kerntest meldt voortaan elke ongebruikte id.
- Oude velden die de app niet meer gebruikt (instelling wekelijks, opdoor) gaan eenmalig uit thuis.json (overgang
  oudeVelden).
- Uitleg over het versiestempel gelijkgetrokken (release.py zet het; bewuste afwijking in ontwerp.md §8).
- ontwerp.md opgeschoond: §9 zonder herhalingen, §7a zonder dubbele punten, de bouwgeschiedenis (§10) weg; de
  datumcontrole kent ook voluit geschreven maanden.
- Tekstvakken van Artikel en Actie bewerken via één hulpfunctie (`tekstvakken`); Enter sluit via `enterSluit`.
- Focus vasthouden bij een tik (pointerdown en mousedown) overal via één hulpfunctie `houdFocus`.
- Het lijstje boven de balk (tags, ingrediënten, eenheden, artikelen, "+ naam") op één plek: object `lijstje`.
- Commentaar opgeruimd: elk blok staat weer direct boven zijn eigen code (verplaatst, samengevoegd of verouderd weg);
  een kerntest bewaakt dat.

## 10 december 2026
- Half begrepen invoer ("melk 2x 2 pakken", "2x half brood") wordt in zijn geheel de naam, geen half uitgelezen naam.
- Eenheid kiezen: de volledige naam grijs tussen haakjes bij een afkorting (g (gram)); zoeken vindt ook gram, kilo,
  liter en theelepel.
- Een ingrediënt opnieuw typen met alleen een hoeveelheid laat de verpakking staan.
- Eenmalig: de hoeveelheid blijft na het kopen staan, net als het aantal (geen aparte hoeveelheid voor deze keer meer).
- Artikel bewerken met half of heel: bij Deze keer blijft de knop normaal staan (alleen de teller gaat weg).
- "half brood" typen bij een Brood op de lijst geeft geen "2× half" meer.
- De knop wekelijks zet bij wat er al op staat ook de hoeveelheid van deze keer terug naar normaal.
- Het aantal of de naam van een ingrediënt wijzigen terwijl de ander het net kocht, zet het niet meer terug op de lijst.
- Een recept verwijderen laat de hoeveelheid op de lijst nu echt ongemoeid (ook verpakking en notitie van het
  ingrediënt blijven).
- Artikel bewerken: Deze keer volgt in beeld een wijziging van Normaal zolang je het niet aanraakte.
- Typen of een hoeveelheid invullen bij een artikel dat alleen voor recepten op de lijst stond ("?"), zet het nu ook
  zelf op de lijst; het blijft staan als het recept uitgaat.
- OneDrive vol bij het schrijven: de app uploadt niet meer vanzelf steeds opnieuw, alleen na een eigen actie of bij
  openen.
- Kwam het antwoord op een upload niet aan, dan uploadt de volgende ronde niet nog eens het hele bestand.
- Aanmelding verlopen: geen nieuwe tokenaanvragen meer tot opnieuw aanmelden; de melding komt niet bij elke ronde terug.
- "Geen toegang" alleen nog bij 403/404 van de map; een storing is een gewone fout. Dezelfde map opnieuw koppelen
  wist niets meer.
- Terugzetten vanaf deze telefoon terwijl de ander net een nieuwe lijst maakte: nu de vraag welke lijst, in plaats
  van de nieuwe stil over te nemen.
- Vastgelegd en bewaakt: een verandering van de toegestane waarden vraagt een nieuw FORMAAT (een oudere app maakt
  een onbekende waarde anders leeg).
- Een klok die pas bij het schrijven meer dan een dag blijkt af te wijken, maakt in die ronde geen dagbackup en wist
  dus geen backups.
- Opslaan op de telefoon dat afbreekt (volle schijf) geeft nu de melding "Opslaan niet gelukt" in plaats van de sync
  stil te laten hangen.
- Overgangscode opgeruimd (beide telefoons bijgewerkt): oud wekelijks moment, hoeveelWeg, proefsleutels, gekocht zonder
  tijd in een handeling, Afgerond-regel zoeken op naam en tijd. Oude aankoopdagen zonder tijd worden eenmalig 00:00
  (overgang datumtijd; die gaat over een paar dagen ook weg).
- Geen menu van de browser meer bij de rechtermuisknop (laptop) of lang drukken buiten een tekstvak (telefoon).
- Nieuw (van de ander op de lijst gezet) is weer het label met het woord "nieuw" (lichtteal) in plaats van het stipje.

## 9 december 2026
- Verpakking kiezen: geen verpakking heet "?", zoals op de knop (zoeken op "?" of "onb").
- Eenheid en Verpakking kiezen: een zoekbalk onderin die filtert, ook op een deel van de naam ("wicht" = Gewicht).
- Artikel bewerken na een review: normaal en deze keer samen opslaan gaat goed (deze keer tegen het nieuwe normaal);
  eenmalig "?" met een hoeveelheid; half/heel ↔ pak; een andere soort laat deze keer meegaan; geen onterechte vraag na
  samenvoegen; Terugzetten houdt ook deze keer; de kaders en de knop normaal zijn benoemd voor een schermlezer.
- Een tik op het soorticoon doet hetzelfde als een tik op de naam.
- Artikel bewerken, Deze keer: knop "normaal" naast het aantal zet aantal en hoeveelheid van deze keer terug op normaal.
- Laptop: panelen (keuzes, Ingrediënt, notitie, vragen) zijn niet breder dan de schermen zelf (640 px), in het midden.
- Geen teller meer onder een artikelregel: het soorticoon is alleen een teken. Aantal en hoeveelheid wijzig je in
  Artikel bewerken, in kaders: Deze keer (kleur van eenmalig) en Normaal (kleur van de soort). Eenmalig op de lijst
  heeft alleen Deze keer.
- Artikel bewerken, wekelijks of regelmatig op de lijst: twee blokken, Deze keer (aantal, hoeveelheid) en Normaal
  (aantal met verpakking, hoeveelheid). Een tik op het icoon opent bij die soorten geen teller meer; alleen eenmalig
  heeft er een. Zo is altijd duidelijk wat normaal is en wat deze keer.
- Teller: de hoeveelheid ("4 l") staat weer midden in het veld, niet bovenin.

## 7 december 2026
- Zoeken met een teken vooraan is weg, behalve #: geen @Winkel (Artikelen), @Recept (Recepten) en "/" (kaarten) meer;
  @, /, = enz. zijn gewone tekst. Te ingewikkeld; wat in een winkel te koop is staat in Winkels, de rest in het paneel.
- Bij #: Tab vult de bovenste tag aan (alleen bij het taglijstje); Enter met # tikt op Artikelen en Recepten het bovenste
  resultaat aan.
- Artikel bewerken: bij een eenmalig artikel op de lijst toont Hoeveelheid die van deze keer ("4l melk"), zoals het
  aantal; voorheen stond daar de normale (lege) hoeveelheid. Het veld volgt een andere soort, samenvoegen en intussen
  gekocht.
- Opgeruimd na de review: dode parameters en CSS, verouderde commentaren, ontwerp.md (5.12 opgegaan in 5.3).
- Eenheden (review): het veld Hoeveelheid wordt alleen gelezen als je het veranderde (aantal en verpakking bleven anders
  stil overschreven, ook bij Ingrediënt); kg/l alleen bij ronde waarden (1005 g raakte 5 g kwijt); "0 g" is geen
  hoeveelheid; half begrepen invoer ("boter 250 g + 1 el", "3x 500 g", "2 kg 500 g appels") wordt de naam; "Cola 1,5 l"
  en "2 Cola 1,5l" vinden het bestaande "Cola 1,5l"; "1.250 kg" = 1,25 kg; typen bij een artikel dat niet op de lijst
  staat vervangt aantal én hoeveelheid; inlezen maakt alleen een ongeldig veld leeg (een recept verdwijnt niet meer);
  "Maximaal 20 delen." ook in de velden; het veld leest "1 l 2x" en "2 pakken 1 l"; suggesties in het enkelvoud.
- Geen balk met sleutel en betaalkaart meer boven het toetsenbord (zoals Doen): zoekvelden zijn zoekvelden, en Naam,
  Link en Hoeveelheid in de bewerkschermen tekstvakken (Naam groeit mee, Link en Hoeveelheid scrollen opzij).

## 6 december 2026
- Ingrediënt zoeken in een recept: een artikel staat in de suggesties met het icoon van zijn soort; het blad alleen
  voor wat uitsluitend als ingrediënt bestaat.
- Welke winkel?: wat ook elders te koop is heet "Ook te koop bij" en staat dicht (was "Te koop bij" open of "Alternatief"
  dicht); alleen zonder gekozen winkel en zonder Nodig heet het "Te koop bij" en staat het open.
- In elke kop met knoppen staan het aantal, de knoppen en het pijltje even ver uit elkaar (21 px); de pijltjes staan
  recht onder elkaar. Op de lijst heeft geen eigen opmaakregels meer; de subkop per winkel in de winkelmand heeft de
  vorm van de andere koppen.
- Beeldtest (test-beeld.py) om bij een opknapbeurt schermen pixel voor pixel met een vorige versie te vergelijken.
- release.py: weigert GitHub de tag, dan een waarschuwing met de opdracht in plaats van een foutmelding; nagaan
  vergelijkt de code die Thuis en Doen delen (check_gedeeld.py in apps-basis) als Doen ernaast staat.
- Nieuw (van de ander op de lijst gezet) is een rond stipje in plaats van het label met tekst; het woord blijft voor de
  schermlezer.
- Prullenbak in donker: hetzelfde rood als Doen (#F07167).
- Te koop bij: zonder afdeling rechts het afdelingicoon, links van het pijltje (in plaats van "Afdeling?").
- Het vergrootglas in de invoerbalk en in de zoekbalk van een paneel heeft hetzelfde vlak als het invoerveld.
- Elke inklapkop dezelfde vorm: een vlak met het pijltje als eigen knop (ook Op de lijst en de keuzelijsten); geen kop
  meer die zelf een knop is of vervangen wordt, geen zwevende knoppen meer in Op de lijst. Er verandert niets zichtbaars;
  met het toetsenbord en de schermlezer is het pijltje de knop.
- Twee hulpfuncties voor wat drie keer stond (de lijst leegmaken, wachten op een lopende ronde).
- Geeft de echte maplijst geen eTag, dan één regel in het logboek (de besparing in de winkel werkt dan niet).
- Bij een verdachte klok meet de app de servertijd met het eigen lege klokbestandje in plaats van heel thuis.json
  opnieuw te schrijven: geen upload, en de telefoon van de ander hoeft niets te downloaden.
- Staat thuis.json niet meer in de map (de melding staat er), dan zoekt de app niet elke ronde opnieuw (in de winkel
  waren dat drie verzoeken per 30 s), maar bij openen, terugkomen, Nu synchroniseren en een eigen wijziging.
- Winkels, kop Favorieten: aantal, alles inklappen, volgorde en pijl staan zichtbaar even ver uit elkaar (21 px).
- Minder verkeer: binnen 30 s na een geslaagde ronde (niets in de wachtrij, geen fout) geen nieuwe ronde bij de vaste
  ronde, weer online of terugkomen (overgenomen uit Doen).
- In de winkel één verzoek per 30 s in plaats van twee als er niets verandert: de lijst van de map geeft ook de eTag
  van thuis.json.
- Doen: in een actieregel staan punaise en uitroepteken onder elkaar (punaise boven, 20 px), zoals in Doen.
- Geen licht scherm meer bij opstarten in donker: een klein script in de kop zet de stand vóór de eerste tekening, en
  het opstartscherm van Android is het blauw van de kopbalk in plaats van lichtlila.
- Opgeruimd: de terugvallen voor handelingen zonder kenmerk of tikmoment, commentaar over oudere versies, het veld `wie`
  in testgegevens en verwijzingen naar reviewpunten in code en testnamen (een kerntest bewaakt dat).
- Losse kleurcodes in de CSS zijn kleurrollen geworden; een kerntest weigert een kleurcode buiten de rollen (behalve wit).
- Mutaties: een vastgelopen test telt niet meer als opgemerkt; vijf schermtests vangen hun mutatie nu gericht.
- Prestatietest: strengere grenzen voor synchroniseren (250 ms) en tab Boodschappen (350 ms).
- Minder verkeer: in Doen kijkt de app elke 2 minuten (was 30 s) of de ander bezig is; binnen 15 s terug in de app haalt
  niets opnieuw op. Dagbackups staan in de submap `backups` (oude in de hoofdmap blijven liggen tot je ze weghaalt), en
  de dagbackup komt ná het schrijven van thuis.json, met de tekst van ervoor.
- Kort weg (minder dan 30 minuten): de app opent weer op het laatste tabblad. Nieuw in Weergave (per telefoon, standaard
  uit): "Scherm aan in de winkel" en "Trillen bij afvinken". De regel voor terug (‹ links) of sluiten (× rechts) ligt
  vast met een schermtest.
- Oplevering: release.py heeft `nagaan` (stopt als een gewijzigd of nieuw bestand niet klaarstaat) en zet bij de zip een
  tag met de versie, ook op GitHub. De delen van de schermtest heten naar hun scherm, met een uniek nummer. De CSS van
  het paneel staat bij elkaar, gesplitste regels zijn samengevoegd. Manifest met een vaste id, icon-512 en icon-192
  verliesloos kleiner (270 → 34 kB, 42 → 8 kB) en een herstelplan in de README.

## 5 december 2026: hoeveelheid in recepten, normaal en deze keer
- Panelen in donker vallen niet meer weg: sterkere waas, het paneel een tint lichter, een lijn langs de bovenrand en een schaduw.
- Geen cyaan rand meer om het kruisje als een paneel opent na vegen of lang indrukken; de focusrand alleen bij het
  toetsenbord. Omhoog vegen aan de titelbalk van een paneel veert een klein stukje mee en terug.
- Naar links vegen: het oog is altijd paars (het paneel is er altijd); het grijze oog is weg. Een rij zonder artikel of
  actie toont geen icoon.
- Naar links vegen (en lang indrukken) op een ingrediënt opent altijd het paneel, zoals bij een artikel: notitie,
  recept met aantal of hoeveelheid, en soort en winkels van het artikel met die naam. Zonder notitie gebeurde er niets.
- Overgangscode weg (beide telefoons zijn bijgewerkt): handelingen met de oude namen, zonder wereldtijd of met `voor`
  op datum, de oude vorm van `verwerkt` en van "gezien", `opdoor` en de opruimregels voor oude keuzes. Ook de omzetting
  van oude bestandsvormen: alleen het huidige formaat wordt gelezen; een oudere backup is niet meer terug te zetten.
- De kop van een scherm (Artikel, Actie, Winkel, Recept) blijft bij scrollen heel in beeld (stond 14 px te hoog).
- Panelen: omlaag vegen aan de titelbalk sluit (zoals het kruisje); titelbalk met een greepje, grotere titel in de tekstkleur en een lijn eronder (even hoog als voorheen); velden in
  panelen in donker de vlakkleur van de app in plaats van het grijs van de browser.
- Schuiven (favoriete winkels, route): dezelfde rij als normaal, alleen de greep op de plek van het pijltje; link, aantal
  en notitie blijven, niets verspringt. De aparte sleeprij (favrij) is weg.
- Donkere modus: rood (prullenbak, te laat, prioriteit hoog) helder rood #FF6B6B in plaats van zalmrood.
- Alles in- en uitklappen (het icoon van Doen) in de bovenste kop van elk scherm met minstens twee koppen, ook in
  keuzes; Boodschappen: de knop in de winkelkop, het winkelicoon (andere winkel kiezen) naast de loep, niet meer bij Elders.
- Zoekbalk onderaan: 8 px erboven en 8 px tot de tabregel, zoals Doen (was 10 en 12).
- Verpakkingskeuze rechts van de teller, even breed als de eenheidknop eronder; onbekend heet op de knop "?".
- Uitlezen van aantal en hoeveelheid uit een naam alleen in de invoervelden, nooit in een bewerkscherm (Artikel bewerken,
  paneel Ingrediënt): daar is de naam wat je typt; het hoeveelheidsveld helpt met de eenheid.
- "Waar ligt dit?" (Boodschappen en Afdeling? in een winkel): het afdelingsicoon in plaats van de speld, zoals het
  winkeltje bij Winkel?: het icoon van wat je kiest.
- Donkere modus (Instellingen › Weergave, per telefoon): Uit, Aan, Systeem, Tijdstip of Zon (met verschuiving). Alle
  kleuren als rollen met een lichte en donkere waarde; contrast in beide standen getest.
- Review donkere modus: keuzelijsten openen met de gekozen optie in beeld; niet twee keer dezelfde tijd; afmelden wist
  de onthouden stand; duidelijkere namen van kleurrollen; contrasttest op elf schermen.
- Tweede review: bij het openen meteen de goede stand (geen sprong na een wisselmoment of een wissel van de telefoon);
  de kerntest bewaakt dat dezelfde kleur onder een andere naam ook in donker gelijk is.
- Hoeveelheid: een eenheidknop naast het veld (Lepels, Gewicht, Inhoud, Overig) en suggesties tijdens typen ("2 e" →
  el). Verpakkingskeuze met inklapbare koppen.
- Review: "2 x 250 g" en "2 pakken" gaan goed bij het kiezen van een eenheid; de teller bewaart één keer (na de keuze);
  keuzes met benoemde groepen voor een schermlezer; namen algemener (groep…), groepen van eenheden in EENHEDEN, en een
  opmaakcheck dat de eenheidknop er overal hetzelfde uitziet.
- Tweede review: de eenheidknop herkent "250 gr.", "½ l" en "anderhalve l" (hetzelfde getal als bij typen); scrollen
  vanaf de knop in de teller verliest niet meer wat je typte; knopklasse keuzeknop, het pijltje één keer in de CSS.
- Verpakking kiezen met een eigen keuze in plaats van het uitklapmenu: onbekend bovenaan, dan inklapbare koppen Deel,
  Verpakking (groot en klein naast elkaar: bak | bakje) en Groot, elk op alfabet.
- Instelling "Lijsten per" (Weergave, per telefoon): lange lijsten per 50 (standaard), 100, 150, 200 of 250.
- Recept: "bakpoeder 7g" bij een ingrediënt dat er al in staat zet nu aantal en hoeveelheid (eerst lichtte het alleen
  op), en in het paneel Ingrediënt gaat een hoeveelheid achter de naam bij opslaan naar het hoeveelheidsveld.
- Een ingrediënt heeft een hoeveelheid (uit de naam bij invoer: "boter 250g", "2 teentjes knoflook"; per stuk), getoond
  als turquoise regel. Op de lijst telt hij op bij je eigen hoeveelheid (maal het aantal voor dat recept) en volgt hij
  het recept; de receptregel toont "Lasagne 250 g". De "?×" blijft. Een getal zonder maat is in een recept stuks ("3 eieren"
  = 3 stuks, niet 3 keer kopen).
- Paneel Ingrediënt: Naam, Aantal (− n +, op één regel), Hoeveelheid en Notitie; icoon of "3×" opent het paneel (de
  teller in het recept is weg).
- Artikel bewerken = wat je normaal koopt: Aantal (− n +) en een veld Hoeveelheid normaal (nieuw veld `hoeveel`); de
  blokjes met ✕ zijn weg. Deze keer wijzig je op de lijst: de teller heeft een veld Hoeveelheid.
- Typen in Wekelijks of Regelmatig ("eieren 1x", "poedersuiker 250g") zet het normale aantal en de normale hoeveelheid
  (en zet het op de lijst); op Op de lijst blijft het voor deze keer.
- Bestandsformaat 1352955-002 (hoeveelheid bij een ingrediënt); een oudere app vraagt om bij te werken.
- Na 1352955-002: verpakking als eenheid van het aantal ("1 pakje", "2 pakken"; keuze naast de teller, onthouden bij typen,
  ook in recepten); telwoorden een t/m tien en twaalf; het veld Hoeveelheid weigert niets meer (verpakking = aantal, wat
  het niet kent blijft als tekst staan); in een winkel wordt een hoeveelheid stil de normale. Bestandsformaat 1352955-003.
- Artikel bewerken bij wekelijks en regelmatig: "Normaal" (aantal) en "Hoeveelheid normaal".
- Half en heel als verpakking zonder getal: "half brood" = Brood half.
- Review technische schuld: op "?×" verandert een getypt aantal niets (ook niet stil); zoekkaart volgt verpakking en
  recept; half en heel altijd aantal 1 (openen vraagt niets meer); een los "-" is niets en alleen de notitie wijzigen
  stuurt geen hoeveelheid mee; "drie eieren" in een recept = 3 stuks; bij twee verpakkingen in het veld wordt de eerste
  het aantal; de winkelmand toont wat je kocht ("2×", "1 pak"); onbekende velden bij ingrediënt en receptregel blijven
  bewaard; dubbele ingrediënten nemen aantal en verpakking samen; CSV met kolommen hoeveel en deze keer. Intern: één
  plek voor verpakking onthouden, deze-keer-velden, aantalweergave en aantal zetten; hoeveelTotaal.
- Review werking: terugzetten (weekknop, Van de lijst gehaald, winkelmand) geeft ook de hoeveelheid van deze keer terug
  (één functie bouwDezeKeerTerug); Terugzetten na verwijderen door de ander zet het hele record terug met jouw
  wijzigingen (artikel: aantal, verpakking, hoeveelheid; actie: vast, belangrijk, maanddag; winkel: de plekken);
  terugtikken van een herhalende actie in Gedaan zet de vorige keer terug (kopie onthoudt voorklaar); allebei hetzelfde
  artikel aangemaakt: wat de eerste leeg liet, vult de tweede aan; tegelijk afgevinkt: één aankoop; "2 eieren" = 2× als
  Eieren bestaat.
- Onderhoud: synchroniseren in stukken, met de besluiten (na ophalen, na de ronde) als losse geteste functies; tekenen van Artikelen, Boodschappen en de
  artikelregel in kleinere functies; tests vinden hun functies zelf.
- Mutaties verankerd aan hun functie (een kort stuk dat daarin precies één keer staat); `mutaties.py --controleer` kijkt in
  een seconde of ze allemaal nog aangrijpen.
- Taglijst: alleen "#" toonde de tags heel even (het scherm verschoof vanzelf en dat sloot het lijstje); nu sluit het
  alleen als je zelf scrolt.
- Review synchroniseren: de dagbackup ruimt oude backups pas na het schrijven op en wacht na een mislukte poging een uur
  (geen extra upload per ronde); terugzetten wacht op het slot tussen vensters; elke botsing een eigen melding die
  blijft; mislukt het opslaan na een ronde, dan blijft een tik uit een ander venster bewaard.
- Review onderhoud: levenscyclus op één plek; synchronisatietoestand in drie delen naar levensduur; alle functies
  hooguit 50 regels; één opbouw voor alle panelen; in ontwerp.md aantal, hoeveelheid en verpakking in eigen kopjes (§5.3a).
- Tweede review synchroniseren: Ongedaan maken na verwijderen vult het artikel aan dat intussen dezelfde naam kreeg
  (notitie, aantal, verpakking, winkels); tegelijk hetzelfde ingrediënt toegevoegd neemt het grootste aantal en vult
  notitie en hoeveelheid aan; twee vensters op één telefoon: in de volgorde van tikken en geen botsing met jezelf.
- Tweede review onderhoud: "wie is er bezig" via OPSLAG; geen regel langer dan 160 tekens; mutaties ongevoelig voor
  waar een regel is afgebroken; elk deel van de schermtests slaagt los (test-delen-los.py).
- CSV: hoeveelheid normaal en die van een ingrediënt in de kolom status.

## 4 december 2026: review op technische schuld en onderhoudbaarheid
- Een kopie van een herhalende actie krijgt `maanddag` en `gedaan`; terugtikken haalt precies zijn Gedaan-regel weg
  en zet de maanddag terug. Bescherming tegen dubbel afronden op `voorKlaar` in plaats van de datum.
- Meldingen: één tabel `M` met alle namen; een tijdelijke melding haalt alleen zichzelf weg.
- `verwerkt` per telefoon als lijst van handelingen met een moment, opgeruimd na 90 dagen.
- Datumregel zonder tekstpatroon (`wanneerTreden`); korte vormen bij dag en week.
- Dode code weg; soortknoppen in Artikel bewerken alleen gekozen met achtergrond; label "nieuw" ook in de winkel
  lichtteal, en in Artikelen midden op de naam.
- Opzoeken op naam via `artikelOpNaam`/`actieOpNaam` (een kopie telt nooit mee).
- Kleuren in het script in één tabel `KL`; het hele script wordt gecontroleerd op geldige JavaScript.
- Datummarkeringen uit commentaar en testnamen; een kerntest houdt dat zo.
- Korte of lange tekst bij een smal scherm: de lange tekst in `data-lang`, één meting per beeld.
- Overgangscode gemarkeerd (`overgang <naam>:`) en gelijk aan de opruimlijst in ontwerp.md; waarschuwing vanaf
  15 januari 2027.
- Tests: filterknoppen in de opmaaktest; één testdatum voor alle testsoorten; recepten in het testhulpje; tests op
  de broncode vervangen door gedragstests waar het gedrag is.
- DOM-tests op een testklok: van ±10 minuten naar ±35 seconden.
- Schermen heten in de code zoals hun tabblad (`scherm-artikelen`, `scherm-boodschappen`); overzicht bovenin het
  script klopt met de koppen.
- Toestandsobjecten hernoemd (`artikelBewerk`, `actieBewerk`, `boodschappenStand`, …) en in één overzicht.
- Eén `keuzeKnop` voor alle filter- en keuzeknoppen.
- "Zelfde dag + zelfde naam" in één kernfunctie (`aankopenOpDag`); wijzigen en weghalen in Aankopen/Gedaan via
  kernbouwers (`bouwLogZet`, `bouwLogWeg`).
- mutaties.py: geen valse rode test meer (bijbestanden mee), en mutaties die het scherm raken via een DOM-deel.
- Filters in Artikelen en Doen weer met het aantal onder het icoon (58 px): met het aantal ernaast paste 999 niet
  op 360 px. Alleen het gekozen filter heeft een achtergrond.
- Aankopen en Gedaan: elke dag een inklapkop; bij openen alleen vandaag open (niets vandaag: de meest recente dag);
  tijdens zoeken alles open; een verzette regel houdt zijn nieuwe dag open.
- Zoek- en invoerbalk onderaan zonder eigen vlak (transparant), zoals Doen.
- Route in Volgorde: afdelingsicoon vooraan, greep rechts, geen potlood (een tik op de naam opent Afdeling bewerken).
- Geen achtergrond meer bij de knoppen in de kop van een scherm (ster, punaise, potlood, kruisje), het kruisje in een
  paneel, de knoppen bovenin Boodschappen en de notitieknoppen; die laatste alleen zichtbaar met de focus in de notitie.
- Doen › Alles: de lijst onder een inklapkop "Acties" met het aantal, zoals de andere groepen.
- Acties: belangrijk is het rode uitroepteken van Doen in plaats van de ster (veld blijft `ster`); de ster is alleen
  nog favoriet. Naar links vegen toont het oog van Doen in plaats van het blaadje.
- Terug op Artikelen (niets erboven) vraagt "**Thuis** afsluiten?" met Nee | Ja, zoals Doen.
- Na 1352954-002: knoppen rechtsboven 4 px uit elkaar (zoals Doen); periodeknoppen alleen gekozen met
  achtergrond; Aankopen een lichte kop; typen in een afdeling toont ook wat er al ligt (een tik opent het artikel).
- Namen omgewisseld, zoals Doen: de groep afgeronde acties in Doen heet Gedaan (regel "gedaan …"), het logboek
  onderaan heet Afgerond; ook in Instellingen en de CSV.
- Ook in code en bestand de nieuwe namen: bestandsformaat 1352954-003 (deel `afgerond`, instelling `afgerond`, bij een
  actie het veld `afgerond`), met omzetting van oude bestanden en backups en een overgang voor oude handelingen in de
  wachtrij. Een oudere app vraagt om bij te werken en schrijft niets.
- Gedaan ruimt de app niet meer op: de bewaartijd (standaard 3 maanden) is weg; leegmaken doe je zelf.
- Archief (eenmalige artikelen die niet op de lijst staan) heet Niet op de lijst, ook in Instellingen, code en bestand
  (instelling `nietOpLijst`, was `archief`).
- Gedaan leegmaken met een knop in de kop, eerst een vraag (Nee | Ja), daarna Ongedaan maken; naar rechts vegen bij een actie in Gedaan toont een
  dubbele vink.
- Aantal in de naam ("koek 2x", "2x koek", "2 pakken melk"): bij invoer het aantal deze keer, bij wijzigen het
  normale aantal, ook bij toevoegen in een winkel of afdeling; het verdwijnt uit de naam. Staat het al op de lijst,
  dan telt het aantal erbij op.
- Hoeveelheid in de naam ("boter 250g", "1,5 kg", "2 ons", "1 liter"): een eigen veld voor deze keer (`ophoeveel`),
  opgeteld per soort en getoond op een eigen regel onder de naam; delen weghalen in Artikel bewerken. Na afvinken
  staat hij bij de aankoop in Aankopen. Een hoeveelheid zonder aantal telt als 1×; een bestaande naam met een
  hoeveelheid erin blijft heel; Artikel bewerken leest niets uit de naam (er raakt niets kwijt) en toont het totaal onder Hoeveelheid; een deel weghalen
  kan ongedaan; "1.000 g" = 1000 g. Breuken (1/2, ½, 1½), woorden (half, halve, anderhalve, een) en een punt achter de eenheid ("250 gr.",
  "2 eetl."). Delen van het product (tl, el, teentje, plak, snufje, scheutje, blaadje, takje, stengel, schijf, stuks, rollen) als eigen
  eenheid, zonder het aantal te verhogen. Tijdens typen zoekt de lijst op de naam zonder aantal en hoeveelheid; de
  schermlezer noemt de hoeveelheid bij afvinken. Meldingen bij een hoeveelheid in een winkel en bij 20 delen.
- Doen › Alles per 50 met "Toon meer" (sneller bij veel acties).
- Boodschappen: regels uit een geheugen (alleen wat veranderde wordt opnieuw gemaakt).
- Bij het starten wordt de oude keuze `archiefOpen` (per telefoon) eenmalig opgeruimd.
- Leesvenster in de opzet van Doen: oog links, knoppen 8 px uit elkaar zonder achtergrond, de naam eronder over de
  volle breedte, achtergrond van de app.
- Weghalen (✕) bij Te koop bij zonder achtergrond.
- Prullenbak naast Opslaan wit met een rode rand (zoals Doen); Opnieuw in Aankopen en Gedaan met het icoon van Doen
  (lijstje met een plus), ook bij vegen.
- Tabbalk 44 px (was 64), iconen 24 px, zoals Doen.
- Inklapkoppen 41 px zoals Doen (ook Winkel? en de winkels in de winkelmand), de knoppen erin 32 px met een tikvlak van 44 px; het winkelicoon in
  een rij onder Winkel?, het speldje onder Afdeling? en de knoppen in een inklapkop zonder achtergrond (alleen aan paars).
- ontwerp.md herschreven naar de huidige stand; deze geschiedenis apart.

## 29 november 2026: review
- Klok: ook met een eerdere meting verdacht als vandaag een maand na of meer dan een dag vóór de servertijd van het
  bestand ligt (een klok die later verspringt ruimt anders op).
- Terugzetten weigert als het bestand door een nieuwere app-versie is geschreven ("Werk de app eerst bij").
- Een onleesbaar of nieuwer bestand wordt niet elke ronde opnieuw gedownload (zelfde eTag); "Nu synchroniseren" wel.
- Meerdere botsingen in één ronde: een melding per botsing, en in het logboek.
- Herladen voor een update: niet met een gewijzigd bewerkscherm open; een net afgeronde actie eerst in de wachtrij.
- Graph 401: één keer een nieuw toegangstoken en opnieuw proberen.
- Een tweede venster neemt een kopie in een ouder formaat over (zoals bij het starten) in plaats van een lege lijst.
- Geen lokale backup van een lege lijst. IndexedDB: een mislukte open wordt niet onthouden; een nieuwere versie in
  een ander venster laat deze verbinding los.
- Focus: na het sluiten van een bewerkscherm terug op de regel; de punaise en ster houden hun focus.
- Aankoop wijzigen: de winkelkeuze gaat hoe dan ook terug naar de aankoop (ook met de terugknop); geen datum in de
  toekomst; een intussen verwijderde regel wordt gemeld; de aankoopdag verhuist niet als de aankoop er niet meer is.

## 29 november 2026: vragen, besloten en gebouwd
- Zoeken in Artikelen per 50, met "Toon meer (nog n)".
- Een handeling die deze versie niet kent (van een nieuwere versie in een ander venster) blijft in de wachtrij, met
  wat erna komt; melding "n wijzigingen wachten op de nieuwste versie" met Werk de app bij. Herladen voor een update
  laat de andere vensters meeherladen (BroadcastChannel; alleen het venster waar je tikte stuurt het bericht).
- Afronden van een niet-herhalende actie haalt punaise en ster weg; heropenen zet ze niet terug.
- Zoeken binnen een filter in Doen: ook van het vastgezette alleen wat in dat filter hoort.
- Aankoop of Gedaan tegelijk gewijzigd: de wijziging die echt het laatst is gedaan wint (veld `gewijzigd` op de regel,
  tegen het tijdstip van de handeling); de andere vervalt met een melding, de bijbehorende aankoopdag ook.
- Alleen de tijd van een aankoop verzet (zelfde dag): het artikel krijgt de nieuwe tijd mee.
- Omgezet formaat pas schrijven bij de eerste echte wijziging.
- Lokale backup: Uit bestand terugzetten (datum, tijd en inhoud eerst; de huidige stand wordt eerst bewaard, met
  Ongedaan maken).
- Na een mislukte ronde steeds langer wachten (10 s, 30 s, 1 min, hooguit 5 min); een eigen wijziging, Nu
  synchroniseren en weer online: meteen.
- Eigen oude bezig-bestandjes opruimen bij een andere naam of afmelden.
- "Nee" bij Herhalen grijs, zoals n.v.t.
- Geen `opdoor` meer: "nieuw" = nog niet gezien op deze telefoon, en wat je hier zelf erop zette telt als gezien.
- Wereldtijd (UTC) voor "wie was het laatst": elke handeling krijgt `tu`; `gewijzigd` (aankoop, Gedaan) en het nieuwe
  artikelveld `opu` ("UTC|op", zet de kern zelf) zijn in wereldtijd. Zo maken tijdzone en zomer-/wintertijd niet uit;
  getoonde tijden blijven lokaal. Zonder `tu` (oudere app) zoals vroeger met de lokale tijd.
- Terug in de app: meteen synchroniseren, ook tijdens de wachttijd na een mislukte ronde.
- Wacht er iets op de nieuwste versie, dan zeggen terugzetten, afmelden en koppelen "werk eerst de app bij".
- Bewust zo gelaten: de klok van de telefoon is de maat (geen correctie met de OneDrive-tijd).
- Afgeronde hoeken door de hele app, op één plek in de CSS: knoppen en velden `--r` (6px), kaarten, lijsten en
  meldingen `--rk` (10px), het paneel van onderen 14px aan de bovenkant, schakelaars rond. Een kop met zijn kaart of
  lijst is één blok (kop boven rond, kaart onder rond; ingeklapt de kop helemaal rond); een kaart in een kaart recht.
  Containers knippen af met overflow:hidden (clip kent een oudere iPhone niet); de focusrand van een knop daarin ligt
  binnen de knop. De taglijst scrollt zelf en knipt niet extra af.

- Middag 29 nov: titel linksboven "Thuis"; punaise en ster in de actielijst 24 px; "… is ook bezig" negeert een
  ander toestel met dezelfde naam (jezelf op je laptop; daarom elk een eigen naam); na terugzetten de standaardmelding
  met Ongedaan maken (6 s, aftelbalkje, vinkje). Bezig blijft "gewijzigd in de laatste 2 minuten" (bewust).

- Notitie (alle bewerkschermen en panelen): rechts naast "Notitie" twee knoppen, regel bovenaan en regel onderaan
  (30 px hoog, 44 px breed; steken boven en onder uit, de labelregel wordt niet hoger, 4 px tot het notitieveld). Een
  tik zet een lege regel (staat die er al, dan die), de cursor erin en het toetsenbord blijft of gaat open; een lege
  regel alleen telt niet als wijziging. Bovenaan = een nieuwe eerste regel. Met een muis (laptop; hover en pointer:fine) zijn ze 24 px hoog:
  8 px ruimte erboven en 6 px tot het notitieveld (de focusrand van het veld erboven kwam er anders tegenaan).

- Nieuwe versie vroeg twee keer om herladen (als doen 1352909-00E opgelost): een wachtende worker neemt stil over als
  de nieuwste versie in de caches niet nieuwer is dan wat draait (`wachtendeWorker`); Herladen tijdens het installeren
  wacht eerst tot de worker klaar is (hooguit 10 s). Test: `test-sw-eenkeer.py`.

- Offline terugzetten uit bestand (als doen §6, maar voor twee personen, besloten 29 nov): offline of nog niet
  gekoppeld een oranje bevestiging met de gevolgen; wat nog op verzending wacht, vervalt (gelogd). De backup staat
  meteen in beeld (`terugWacht`, op de telefoon bewaard; de kopie blijft de stand van OneDrive). Bij de volgende
  verbinding eerst de vraag "Backup van … terugzetten in OneDrive?" (met of het bestand intussen gewijzigd is, mogelijk
  door de ander): Terugzetten = zoals online (stand ervoor bewaard, Ongedaan maken), daarna wat je sindsdien deed;
  Niet terugzetten = de stand van OneDrive met wat je sindsdien deed erbovenop. Tot je kiest, schrijft de app niets.
  Mislukt het terugzetten, dan blijft de backup wachten. De wachttijdfunctie na een mislukte ronde heet nu `wachtNaFout`.

- Volgorde bij bewerken (eerst als experiment getest, daarna definitief; 29 nov): artikel Soort (de knoppen, zonder
  zichtbaar label; de schermlezer hoort "Soort"), Naam, Notitie, Te koop bij, Link, Gekocht; actie Naam, Notitie,
  Wanneer, Herhalen, Link. De instelling Experimenteel en de oude volgorde zijn weg; de oude keuze `experiment` op de
  telefoon wordt bij het starten opgeruimd.

- Herhalen elk half jaar (`halfjaar`, knop "½ jr", half gevuld rondje): bij een dag, maand of kwartaal. Tekst
  "Elk half jaar: 5 mrt en 5 sep" / "maart en september" / "kwartaal 1 en 3"; in de lijst "half jaar". Een oudere
  app kent de waarde niet en slaat zo'n actie over (blijft in het bestand); daarom eerst beide telefoons bijwerken.
  "elk kwartaal" in de CSV klopt nu ook (was "elke kwartaal").

- Herhalen kiezen scrolt de uitleg eronder in beeld (zoals een periode kiezen bij Wanneer het herhaalveld).

- Volgende week vanaf (zoals in doen; Instellingen › Doen, per telefoon; n.v.t., maandag … zondag; standaard n.v.t.):
  vanaf die dag t/m zondag loopt Nu t/m de zondag van volgende week; Later begint daarna (`zondagVan`).

## 29 november – 3 december 2026: nachtreview en wat daarna kwam
- Offline terugzetten:
  - de wachtende backup (`terugWacht`) hoort bij de stand van de vensters (`STAND_SLEUTELS`); een tweede venster neemt hem over;
  - `syncRonde` leest `terugWacht` eerst opnieuw in; is hij in een ander venster afgehandeld, dan verdwijnen de meldingen;
  - het wolkje staat niet meer op offline zolang de vraag openstaat;
  - bij de tik wordt de eTag opnieuw gelezen: intussen gewijzigd = eerst opnieuw vragen;
  - geen thuis.json meer: "als nieuwe lijst in OneDrive zetten?" (`terugAlsNieuw`, via `OPSLAG.maken`);
  - offline met een wachtende nieuwere wijziging: weigeren met de tekst "werk eerst de app bij";
  - niet gekoppeld: eigen tekst in plaats van "Je bent offline";
  - beide knoppen uit tijdens het terugzetten;
  - `terugOffline` wacht tot 10 s op een lopende ronde.
- Sync:
  - `rondeKlaar` haalt het verstuurde weg op kenmerk (`hid`), niet op aantal;
  - `planSync`: een gewone planning schuift een directe ronde niet op (`klokTot`, `klokDirect`).
- Updates: herladen op verzoek van een ander venster schrijft de wachtrij alleen als die nog niet bewaard is;
  het bericht draagt het stempel; een venster met een nieuwere versie negeert het.
- Kleinere reparaties: wijzigingen in een paneel vergeleken na opschonen (een lege regel is geen wijziging); de sleutel
  van een actieregel in het geheugen bevat de zondag; `gezienBijwerken` snoeit niet zolang een backup wacht; sorteren in
  Doen met `SORTEER.compare`; bezig-bestand en filter met `bezigNaamNu()`.
- Opgeruimd: `dezeZondag(vandaag)` (in `actieGroep`, `zondagVan`, `doenKop`); `HERHAAL_NAAM` (`HERHAAL_KNOP` is nog
  in gebruik: de namen op de knoppen van Herhalen).
- Besproken en gebouwd (29 nov, avond):
  - Ongedaan maken na offline terugzetten: de oude stand terug, met de wijzigingen die je daarna deed er opnieuw op
    (`teruggezetMelding(label, sinds)`, `naTerug`); wat nog in de wachtrij staat gaat niet dubbel (op `hid`).
  - Afmelden, een andere map of Leeg beginnen terwijl een teruggezette backup wacht: eerst een waarschuwing
    (`verlorenTekst`).
  - Terugzetten zonder antwoord: nakijken; staat precies de backup in thuis.json, dan gelukt.
  - Zonder `:has` (iOS 15.0–15.3): klassen `metmveld` en `metsub`; de kop zonder kaart eronder via het script
    `kopAlleen` (alleen als de browser `:has` niet kent).
  - "Winkel?" en "Afdeling?" grijs, als kop en als keuze. "Waar is … te koop?": Huidig is "Winkel?" (niet de winkel
    die bovenaan gekozen is); "Waar ligt …?" begint met "Afdeling?". Die kiezen = zo laten.
- Zo gelaten (besproken): de tekst bij "nog niet gekoppeld"; wereldtijd in de overgangsfase; de herlaadmelding bij
  een open bewerkscherm; de kop "Deze en volgende week".
- Twee zichtbare vensters overschreven elkaars wachtrij (bevestigd in een test). Opgelost (30 nov): de wachtrij wordt
  samenvoegend opgeslagen (`kvWachtrijSamenvoegen`, `wachtrijSamenvoegen`, `wachtrijGezien`), in één transactie.
  Heeft geen ander venster iets opgeslagen (stand gelijk), dan gewoon schrijven. Anders geldt de opslag voor wat al eens
  opgeslagen was (wat er niet meer staat, is door het andere venster verstuurd en gaat dus niet dubbel), met de eigen
  versie van die handelingen, plus de eigen nog niet opgeslagen. Dan ook de kopie van het andere venster overnemen.
  Leegmaken (afmelden, andere map, Leeg beginnen, offline terugzetten), na een ronde en Ongedaan maken: vervangen
  (`bewaar(…, true)`). De wachtrij wordt pas in de transactie gelezen (twee snelle tikken).
- 30 nov (ochtend):
  - Een aankoop verwijderen uit Aankopen haalt ook de aankoopdag bij het artikel weg (tenzij die dag nog een aankoop
    van dit artikel heeft); Ongedaan maken zet beide terug. Suggesties blijven op de aankoopdagen bij het artikel
    gebaseerd (besloten: werkt ook met Aankopen uit, na hernoemen en na 500 regels).
  - Artikel bewerken: Gekocht inklapbaar met het aantal dagen; "meestal …" paars op een eigen regel; open: elke dag
    met grijs de winkel of "niet in Aankopen" en een prullenbak. Weghalen bij Opslaan: de dag en de aankopen van die
    dag (`tekenGekocht`, `gekochtAankopen`, `artikelBewerk.gekochtWeg`).
  - Instelling Weergave › Suggesties (per telefoon, standaard aan; `weergave.suggesties`).
  - Koppen: icoon voor de naam (winkel, afdeling (bordje), artikel (soort, volgt de keuze), actie (klembord)); direct
    na de terugpijl 12 px naar links. Lange naam ingekort (twee regels; met een regel eronder één); tik op het icoon of
    de naam klapt de hele naam open en dicht (`winkelsStand.kopVol`, blijft bij opnieuw tekenen, weg bij een andere
    winkel/afdeling).
- Review 30 nov (eigen en onafhankelijk), besloten en gebouwd:
  - Twee vensters: vóór een ronde de wachtrij uit de opslag bijwerken als een ander venster iets opsloeg
    (`wachtrijUitOpslag`), zodat al verstuurde handelingen niet opnieuw gaan.
  - Als nieuwe lijst terugzetten (`terugAlsNieuw`): het geschreven bestand meteen als eigen kopie bewaren.
  - Terugtikken uit het mandje gebruikt de aankoop zoals die nu is (dag en naam kunnen in Aankopen gewijzigd zijn).
  - Logboek: regels na elkaar wegschrijven (`logboekKetting`).
  - Gekocht-blok: Ongedaan maken na Opslaan (dagen en aankopen terug); de kern laat een dag staan als er die dag nog
    een andere aankoop is (`nietGekocht` met `aankopen` en `naam`); woorden als het aankooppaneel (Onbekend,
    Verwijderde winkel, Plus?); weekdag bij "Laatst gekocht".
  - Download korter dan de opgegeven grootte: netwerkfout, niet "beschadigd".
  - Winkels: regels hergebruiken in een winkel zonder afdelingen en in een afdeling (`aanbodRij`, eigen geheugen);
    prestatietest met 400 artikelen.
  - Lettergrootte overal minstens 17 px (ook de teller bij Boodschappen en de namen onder de iconen van Wanneer en
    Herhalen; past op 320 px).
  - Receptkop: pannetje, ingekort en open te klappen zoals winkel en afdeling (`kopKlik`, `receptStand.kopVol`).
  - Opgeruimd: `gekochtTekst`/`suggestieTekst` (alleen nog in de tests), kopstijl samengevoegd, verwijzingen naar
    reviews uit het commentaar.
  - Bewust zo gelaten: aankopen houden de oude naam na hernoemen; Gekocht-blok alleen als het artikel niet op de
    lijst staat; wijzigingen van de ander tijdens het bewerken pas na opnieuw openen; tikvlak van het kopicoon 32 px
    (de naam ernaast tikt ook); geen icoon in de koppen van Aankopen, Gedaan, Backups en Logboek.
  - Doen, het regeltje van een actie (30 nov avond): korte namen, de data tussen haakjes blijven. Deze week "Nu (…)",
    volgende week "Wk → (…)", andere weken "Wk 52 (…)", maanden "dec", kwartalen "Kw. 4"; herhalen Wk, Mnd, Kw., ½ jr,
    Jr (`lijstPeriode`, `HERHAAL_KORT`); herhaalicoon en woord samen. De kop boven de lijst bij het filter Nu heet "Nu",
    ook met "Volgende week vanaf".
  - Winkels: "Afdeling?" bovenaan een winkel inklapbaar (standaard open, dicht blijft dicht zolang de app open is, ook
    in een andere winkel; bij zoeken open; `winkelsStand.zonderDicht`).
  - Tests: vaste testdatum (`test-klok.cjs`, TEST_DATUM; standaard ma 30 nov 2026 10:00, `echt` of een andere dag kan
    ook). Na de jaarwisseling (TEST_DATUM=2027-01-04T10:00) groen.
- Review 1 dec (eigen en onafhankelijk), besloten en gebouwd:
  - Na een ronde kopie en wachtrij in één transactie (`kvNaRonde`): een tik in een ander venster tijdens het afronden
    gaat niet meer verloren.
  - Geen `thuis.json` en geen lijst op de telefoon: eerst vragen ("Nieuwe lijst maken"), niet stil een leeg bestand.
    Na Leeg beginnen niet nog eens vragen (`sync.leegGekozen`). Opnieuw aangemaakt (andere id) terwijl de telefoon
    een eigen lijst heeft: die eerst bewaren als `thuis_van_deze_telefoon.json`, dan vragen "Mijn lijst terugzetten" of
    "Nieuwe lijst gebruiken"; tot de keuze schrijft en neemt de app niets over (`opnieuwVragen`, `sync.opnieuwOk`).
  - Ongedaan maken van terugzetten wacht hooguit 10 s op een lopende ronde; mislukt het, dan komt de knop terug met
    weer 6 seconden. Backups: groep Overig met "Vóór het terugzetten" en "Bij opnieuw aanmaken" (ook terug te zetten,
    tellen niet mee in het aantal).
  - Aankopen/Gedaan: een gewijzigde regel (naam, tijd, winkel, onzeker) of een hernoemde winkel komt meteen in beeld;
    zoeken vindt de nieuwe naam.
  - `thuis.json` verplaatst naar een andere map (op id nog te vinden): niet meer schrijven, melding "Zet het terug in de
    gedeelde map" (`parentReference` in `$select`, geen extra verzoek).
  - Verloren antwoord bij uploaden: `verwerkt` in het bestand (§3); geen onterechte botsing meer, en niets weer op de
    lijst dat de ander er intussen af haalde.
  - Smal scherm of grote systeemletter: de kop "Actie" alleen als hij past (anders alleen het icoon); "Naam op deze
    telefoon" wordt "Mijn naam" en het veld geeft mee tot 110 px (`pasOfKort`, gemeten bij elke maatverandering).
  - `color-scheme: only light`: een browser met automatisch donker kleurt de app niet om.
  - Terugkomen na minstens een uur weg telt als starten: stil opnieuw aanmelden mag (`verborgenSinds`).
  - Naar de achtergrond met een wachtrij: meteen versturen, ook tijdens de wachttijd na een mislukte ronde.
  - Foutcodes in gewone woorden met het nummer erachter (`codeTekst`, `foutUitleg`: 507 vol, 429 even wachten, 423 in
    gebruik, 5xx niet bereikbaar). Bij 429/503 met Retry-After niet eerder opnieuw (hooguit 10 minuten, `sync.wachtTot`).
  - Bezig- en klokbestandjes die 30 dagen niet zijn bijgewerkt: weg bij de dagbackup, met de maplijst die er dan toch
    al is (`oudeBezig`).
  - App-icoon met licht afgeronde hoeken (`rx="60"` op 512, ±12%): `icon.svg`, `icon-192.png`, `icon-512.png` met
    doorzichtige hoeken; voor Android aparte maskable iconen met rechte hoeken (`icon-maskable-*.png`; de telefoon
    knipt zelf).
  - 3 dec: knoppen rechtsboven in Actie 8 px uit elkaar (was 14; Doen 4).
  - 3 dec, herhalen zoals Doen (stap A): geen n.v.t. meer (nog een tik op de gekozen periode = geen datum); Herh. als
    laatste knop van Wanneer (zonder datum vaag), aan = de herhaling die bij de periode hoort (dag: elke week);
    Herhalen alleen als hij aan staat, alle vijf, wat niet kan vaag, geen Nee; een andere periode houdt de herhaling
    (die van de nieuwe periode). Groen als het filter Herhaal. Terug naar nu: het icoon links in de datumregel én het
    woord rechtsboven (Vandaag, Deze week, …). Instellingen › Standaard tonen: namen 15 px zoals Doen.
  - 3 dec, bijgesteld: geen icoon in de datumregel (pijlen weer links en rechts, terug naar nu met het woord
    rechtsboven); Herhalen zonder kopje, de uitleg boven de knoppen.
  - 3 dec, afronden zoals Doen (stap B): een herhalende actie afronden geeft in Afgerond een afgeronde kopie (naam,
    de keer die af is als datum, notitie, link, `van` = de herhalende). De regel in Gedaan en de kopie dragen `bij`/`voor`
    (de herhalende en zijn datum bij het afronden); de kern slaat ze over als die datum al doorgeschoven is: dezelfde
    keer op twee telefoons afgerond geeft één Gedaan-regel en één kopie. Terugtikken op de kopie: is de herhalende
    sindsdien niet opnieuw afgerond, dan terug naar die keer en kopie en Gedaan-regel weg; anders wordt de kopie een
    gewone open actie. Een kopie telt niet mee bij namen (`zoekOpNaam`, toevoegen, hernoemen). Een oudere app leest het
    bestand, laat `van` staan en toont de kopie als gewone afgeronde actie. Kopieën worden opgeruimd zoals elke
    afgeronde actie (Afgerond in Doen: verwijderen na).
  - 3 dec: Herh. aanzetten schuift Herhalen helemaal in beeld (na de opbouw, 16 px boven de onderbalk).
  - 3 dec: Winkel? in Boodschappen: de klappijl donker (grijs als de naam) in plaats van wit; Volgorde in Winkels: zonder
    witte achtergrond.
  - 3 dec: favorieten op volgorde: winkeltje vooraan, greep rechts. Notitie: knop Datum bovenaan (zoals Doen; "03-12 "
    als nieuwe eerste regel). Prullenbak: gewone knop (lichtpaars) met rood icoon. Melding bij een opnieuw aangemaakt
    bestand heet m-bestandnieuw (botste met m-opnieuw van Opnieuw in Aankopen/Gedaan).
  - 3 dec: Winkel bewerken zonder notitieknoppen. Opnieuw in Gedaan en de plusknop van Doen slaan een afgeronde kopie
    over (anders ging de kopie weer open in plaats van "staat al open").
  - 4 dec: datumregel (bewerkscherm en paneel): bij een dag en een week korte maandnamen en "wk" ("vandaag, vr 4 dec",
    "ma 4 jan 2027", "deze wk (30 nov – 6 dec)", "wk 52 (21–27 dec)"); een maand blijft voluit (`wanneerTreden`, met de optie `wk` van `periodeTekst`/`periodeRegel`).
  - 4 dec: filterknoppen (Artikelen, Doen) zoals Doen: 40 px, aantal naast het icoon, alleen het gekozen filter met
    achtergrond; Instellingen › Standaard tonen idem (50 px, naam onder het icoon, alleen gekozen met achtergrond).
  - 4 dec: Volgorde: één icoon (dat van Doen, zes puntjes) voor de greep in de rij en de knop in de kop; aan = wit icoon op paars,
    geen vinkje (zoals Doen). Rijen bij Volgorde even hoog als gewoon (56/60 px), niets verspringt.
  - 3 dec: Opslaan, prullenbak en de knoppen in vragen 48 px hoog (was 56/54), zo hoog als de invoerbalk, zoals Doen.
  - Opgeruimd: `aankopenBewarenZetten`, de ongebruikte parameter van `kaartB`, verwijzingen naar reviews (R-nummers,
    punten) uit het commentaar; browsertests met datums ten opzichte van vandaag.
- Tests datumbestendig gemaakt: de filtertest ("Deze maand" hoort bij Nu in de laatste week van de maand) en de
  opruimtest van lokale backups (namen ten opzichte van vandaag).
- Acties: het uitroepteken (Belangrijk) is grijs als het uit staat, rood als het aan staat.
- Boodschappen: de winkelknop rechtsboven is een volle paarse knop (valt meer op); zonder gekozen winkel heet de kop
  "Kies winkel"; de terugpijl in het zoekvak zet zoeken helemaal uit.
- Boodschappen, na review: de ingedrukte loep is rond zoals de winkelknop; ook Escape en de loep links in het zoekvak
  zetten zoeken uit (de focus daarna op het vergrootglas); de winkelknop heet zonder winkel "Kies winkel".
- Tests: vier controles aangescherpt die een fout niet opmerkten (vegen vanuit een tekstveld en in een bewerkscherm,
  snel vegen bij een paneel, een notitie van twee regels voor de schermlezer); één mutatie bleek geen gedrag te
  veranderen en is weg.
- Boodschappen: een gekozen winkel waar niets meer te halen is (en de mand leeg) wordt vergeten, zodat er geen winkel
  als huidig staat die nergens in beeld is; in "Welke winkel?" een eigen open groep Favorieten.

## 20 december 2026
- Opstarten: komt de app niet op gang, dan na 4 seconden een knop Opnieuw laden in plaats van een wit scherm; wat er
  misging, staat bij de volgende start in het Logboek.
- Receptregel bij een artikel (lijst, Boodschappen, bewerkscherm, vegen): eerst het aantal of de hoeveelheid, dan de
  receptnaam, met een punt ertussen ("2× · Lasagne", "250 g · Lasagne"); bij een lange receptnaam blijft het aantal
  zo vooraan te zien.
- Tags in een notitie: het lijstje toont de tags van dezelfde soort. Recept alleen recepten (die ontbraken), actie
  alleen acties (ook afgeronde), winkel alleen winkels; artikel en ingrediënt hun tags samen.
- Filters op Artikelen en Doen: 40 px hoog met het aantal naast het icoon, zoals in Doen, en ze blijven bij schuiven
  bovenaan staan. Staat in de rij een aantal boven de 99, dan krijgt de hele rij minder ruimte en een iets kleiner
  icoon, zodat het ook op een smal scherm past.
- Boodschappen: de kop met teller, loep, winkelknop en voortgangsbalk blijft bij schuiven bovenaan staan.
- Filters: standaard 4 px tussen icoon en aantal (was 8); boven de 99 alleen nog een kleiner icoon en minder binnenrand.
- Filters: de ruimte tussen icoon en aantal per knop: 6 px bij één cijfer, 4 px bij twee, 3 px bij drie (iconen in een
  rij blijven even groot, knoppen even breed).

## 23 december 2026

- Welke winkel?: de groep Favorieten staat alleen open als er bij een favoriete winkel iets te halen is, of als er nergens
  iets te halen is (dan in plaats van Alle winkels); anders ingeklapt.
