# thuis — ontwerp

Vierde app naast golf-score, trends en events. Boodschappen en acties voor twee
personen (een stel), elk op een eigen Android-telefoon (Edge of Chrome,
als PWA op het beginscherm). Vervangt Microsoft To Do.

Status: in gebruik; de versie staat onderaan Instellingen. Dit document beschrijft
hoe de app nu werkt; §7a de bewuste keuzes. Wat wanneer veranderde: `wijzigingen.md` en git.

Volgt `apps-basis/conventies.md`, behalve waar §8 een bewuste afwijking noemt.

---

## 1. Uitgangspunten

- Aantrekkelijk, praktisch, eenvoudig te bedienen, met één hand.
- Snel: één keer inlezen, één keer verwerken, alleen tekenen wat zichtbaar is.
- Gegevens in jullie eigen OneDrive, in één bestand `thuis.json`: één record per
  regel, met een teksteditor te lezen.
- Synchroniseren gaat ongemerkt. Een vertraging van een halve minuut is
  geen probleem.
- Geen meldingen of herinneringen: een datum is een rustige markering.
- Bewust niet: subtaken, delen met anderen dan jullie twee, overzetten uit To Do.

## 2. Architectuur

### 2.1 App
Eén `thuis.html` met een eigen service worker `sw-thuis.js` (cache-prefix
`thuis-`), `manifest.json`, `icon.svg`, `index.html`, `update_cache_version.py`
en een versiestempel onderaan Instellingen, volgens conventies §3. Geen externe
scripts; de app gebruikt het systeemlettertype.

### 2.2 Lokaal eerst, met een wachtrij
- De app werkt altijd op een lokale kopie in IndexedDB, ook zonder netwerk en
  zonder geldige aanmelding.
- Elke wijziging is een **handeling** (zie §4) in een wachtrij in IndexedDB.
  De handeling wordt meteen lokaal toegepast en na 1 à 2 seconden rust gebundeld
  verstuurd.
- `navigator.locks` voorkomt dat twee vensters (de PWA en een browsertab)
  tegelijk de wachtrij versturen; terugzetten wacht op hetzelfde slot.
- Bij elke opslag van kopie of wachtrij verandert een klein kenmerk (`stand`).
  Komt een venster in beeld en is de stand anders, dan leest het kopie en
  wachtrij opnieuw: zo schrijft het geen oude wachtrij over die van het andere
  venster heen. Normaal is dat één kleine leesactie.
- Mislukt opslaan in IndexedDB geeft de melding "Opslaan niet gelukt", ook als
  het vastleggen alleen afbreekt (volle schijf: `abort` zonder `error`); anders
  bleef het opslaan wachten en hing de sync.

### 2.3 OneDrive
- **Aanmelden:** een eigen, kleine PKCE-flow tegen Microsoft (geen MSAL), met
  een app-registratie voor persoonlijke accounts. Redirect-URI is de GitHub
  Pages-URL. Scope: zie hieronder.
- **Grens van 24 uur:** een webapp mag een aanmelding maar 24 uur vernieuwen.
  Daarom meldt de app bij het openen opnieuw aan als die grens nadert en er
  netwerk is (5.1: ouder dan 20 uur, alleen bij het starten en als er niets openstaat: stil heen en weer naar
  Microsoft met prompt=none, zonder vragen; alleen als Microsoft binnen 3 s bereikbaar is en hooguit eens per half uur,
  ook na een mislukte controle, zodat wifi met een inlogpagina of een dode verbinding de app niet steeds wegstuurt of
  laat wachten; wie intussen tikt, typt of iets opent, blijft in de app). De koppeling staat bij het starten meteen in
  beeld, niet pas na die controle. Lukt dat niet (ook bij Microsoft afgemeld), dan geen foutmelding maar
  de gewone melding, en die dag niet nog eens stil. Geen iframe: dat vraagt een andere CSP dan de conventies.
  Verlopen is nooit een blokkade: er verschijnt een rustige balk "Opnieuw
  aanmelden" en de wachtrij wacht. Weigert Microsoft de vernieuwing (`invalid_grant`), dan onthoudt de app dat
  (`auth.verlopen`) en vraagt tot opnieuw aanmelden geen toegang meer aan; de melding één keer per keer openen.
  Vernieuwen gebeurt met een slot tussen vensters (navigator.locks): Microsoft geeft elke keer een nieuwe
  vernieuwingscode, dus een tweede venster leest eerst wat het eerste net kreeg.
- **De gedeelde map:** één van beiden maakt de map `thuis` en in de app een deellink.
  De ander opent die link één keer; haar app zet hem om via
  `GET /shares/u!{base64url}/driveItem` naar driveId en itemId en bewaart die
  lokaal. Daarna altijd `/drives/{driveId}/items/{id}`. (`sharedWithMe` werkt
  sinds november 2026 niet meer.) Geeft het bestand 403 of 404, dan kijkt de
  app of de map zelf nog bereikbaar is. Geeft ook de map 403 of 404: "Geen toegang meer tot de
  gedeelde map" met "Andere map koppelen" (Instellingen, deellinkvak); de lijst
  op de telefoon blijft staan. Is de map er wel en het bestand niet: de melding
  dat het bestand weg is, met terugzetten vanaf deze telefoon. Een andere fout bij die controle (storing,
  429, 401) is een gewone fout: later opnieuw.
- **Lezen:** eerst het item (eTag, lastModifiedDateTime en de downloadUrl). Pas
  bij een andere eTag wordt de inhoud gedownload. Is het bestand gelijk, de
  wachtrij leeg en de dag dezelfde, dan wordt
  de ronde overgeslagen.
- **Scope:** `Files.ReadWrite.All offline_access User.Read` (User.Read voor de
  voornaam bij "… is ook bezig" als er geen naam op de telefoon is ingesteld).
- **Schrijven:** `PUT …/content` met `If-Match: <eTag>`. Bij 412 opnieuw
  lezen, de wachtrij opnieuw toepassen en opnieuw schrijven.
- **Verversen:** op het tabblad Boodschappen elke 30 s, elders elke 3 minuten, en bij
  openen of terugkeren uit de achtergrond (niet als de app minder dan 15 s weg was). Alleen als de app in beeld is.
  Net gesynct (een geslaagde ronde minder dan 30 s geleden, niets in de wachtrij, geen fout): de vaste ronde, weer
  online en terugkomen slaan over; een eigen wijziging gaat altijd meteen, de winkel houdt zijn 30 s.
  In de winkel geeft de lijst van de map (wie is er bezig) ook de eTag van thuis.json: gelijk, niets te versturen en
  dezelfde dag, dan telt die lijst als ronde (één verzoek per 30 s); anders de gewone ronde.
- **Netwerkgrenzen:** 10 s per verzoek, zoals in de andere apps.
- **De service worker** laat verzoeken naar Microsoft (andere origin) ongemoeid.

### 2.4 Server (niet nu)
In eerste instantie zonder server. Blijkt het dagelijks opnieuw aanmelden in de
praktijk hinderlijk, dan komt er een kleine token-server (bijvoorbeeld een
Cloudflare Worker, ~50 regels, bewaart niets). Die laat de aanmelding 90 dagen
meegaan. Nadeel: het geheim van de registratie verloopt na hooguit 2 jaar. De
app waarschuwt dan ruim van tevoren, met de stappen. De rest van de app hoeft
daarvoor niet te veranderen.

## 3. Bestand

Eén bestand `thuis.json` in de gedeelde map, plus dagbackups in de submap `backups`
(`backups/thuis_backup_JJJJMMDD.json`), `thuis_voor_terugzetten.json` en `thuis_vantelefoon_<telefoon>_<naam>.json` (per telefoon de lijst van
een telefoon toen `thuis.json` opnieuw was aangemaakt; beide staan in Backups onder Overig). Niet bedoeld
om met de hand te bewerken.

- UTF-8, geldige JSON, en de opbouw hieronder. Klopt een van die drie niet,
  dan leest de app het bestand niet en schrijft hij er nooit in; hij werkt
  verder op de laatste goede kopie op de telefoon, met een melding. Een BOM
  wordt bij het lezen genegeerd en nooit geschreven (RFC 8259); hij verdwijnt
  bij de volgende wijziging, net als in de andere apps.
- `versie`: datum en tijd van de laatste formaatwijziging in hex, zoals het
  versiestempel (`1352955-003`: een verpakking bij artikel en ingrediënt, en tekst als deel van een hoeveelheid).
  Nieuwer dan de app kent: niets schrijven, melding om bij te werken. Ouder: stap voor stap omzetten met
  `OMZETTINGEN` (formaat → functie naar het volgende formaat, in leesBestand vóór het lezen); zonder omzetting niet te
  lezen ("ouder formaat", ook bij Backups). Ontbrekend: "onbekend formaat". Nu is `OMZETTINGEN` leeg. Regel: een
  optioneel veld erbij is géén nieuw formaat (onbekende velden blijven bewaard, ook bij een ingrediënt en een
  receptregel `voor`). `FORMAAT` gaat alleen omhoog bij een andere opbouw, bij een nieuw veld dat samenhangt met
  andere velden of bij andere toegestane waarden; zie de checklist hieronder.
- **Checklist bij een nieuw FORMAAT:**
  1. Beslis per wijziging: is het een optioneel veld (geen nieuw formaat; alleen zijn regel in `TOEGESTAAN.velden`)
     of verandert er iets wat een oudere app leeg maakt, anders leest of niet kent (wel een nieuw formaat)?
  2. `FORMAAT` ophogen (het stempel van vandaag) en `TOEGESTAAN` in de kerntest bijwerken (de test geeft de tabel).
  3. Een omzetting in `OMZETTINGEN` van het vorige formaat naar het nieuwe; minstens 12 maanden laten staan, zodat
     backups en de kopie op een telefoon die lang niet open was, te lezen blijven.
  4. Een kerntest met een voorbeeldbestand in het vorige formaat: gelezen, omgezet en in het nieuwe geschreven.
  5. Een schermtest met een kopie in het vorige formaat op de telefoon: de lijst en de keuzes (mandje, winkel) blijven.
  6. De wachtrij: handelingen dragen hun formaat (`f`); een nieuwe of veranderde handeling wacht in een oud venster,
     een verdwenen handeling van een oudere versie vervalt met een melding. Nagaan of dat voor deze wijziging klopt.
  7. Plekken die van het formaat afhangen nalopen: CSV-export, logboeken, bouwDezeKeerTerug, terugzetten.
  8. `node test-kruis.cjs` tegen de vorige versie: de vorige weigert het nieuwe bestand; deze leest het oude.
  9. Release met tag (release.py), zodat de kruistest en een terugweg de vorige versie kunnen vinden.
  10. Uitrol: eerst één telefoon; de andere schrijft niets in het nieuwe bestand tot hij bijwerkt (melding).
  11. Opruimen: na 12 maanden de omzetting weg; overgangscode voor de wachtrij mag eerder, als beide telefoons over
      zijn.
- **Velden: één tabel.** `SCHEMA` in de kern zegt per soort welke velden er zijn,
  hun type (`VELDTYPEN`: lezen, schrijven, vergelijken), of ze met `zet` mogen
  veranderen (met controle) en wat er gebeurt als jullie ze allebei veranderden
  (`samen`: melden, lijst, nieuwste, stil). Lezen, schrijven, `zet` en het geheugen
  van de lijstregels (`recordSleutel`) volgen die tabel. Regels die bij één veld
  horen staan ook daar: `voorwaarde` (mag de zet nu), `naZet` (wat er mee verandert),
  `bijGelijk` (de waarde stond er al) en `rechtzet` (een combinatie die niet kan,
  bij lezen; volgorde in `ARTIKEL_RECHTZET`). Een nieuw veld: één regel in `SCHEMA`
  (met zijn regels); daarna alleen nog tonen (artikelLijst/actieLijst, de regel) en
  bewerken (de editor). Velden voor deze keer ook in `DEZE_KEER` (leegmaken,
  bewaren, terugzetten via `bouwDezeKeerTerug`). Herstelrecords altijd via
  `recordNaarJson`/`recordMetWijzigingen`. Alle records zijn plat (ook acties).
  Een beschadigde kopie op de telefoon gaat weg, en dan ook het mandje en de keuzes; een kopie in een ander formaat
  (nieuwer, of ouder zonder omzetting) wordt alleen niet gebruikt: kopie en keuzes blijven (`kopieReden`,
  `bruikbaar`). De wachtrij blijft altijd: die wordt alsnog verstuurd en elke handeling gecontroleerd; wat niet meer
  past, vervalt met een melding.
- **Vaste id's.** Winkels, afdelingen, artikelen en acties hebben een id van
  vijf willekeurige tekens (kleine letters en cijfers zonder 0 o 1 l i; via
  `crypto.getRandomValues`, uniek binnen het bestand). De naam is een gewoon
  veld: hernoemen verandert alleen de naam, verwijzingen blijven kloppen. Er
  is geen hernoem-spoor meer.
- Afdelingen horen bij één winkel, als lijst op volgorde (de route).
- De app schrijft één record per regel, op naam; wat leeg is, staat er niet.
  Onbekende delen en velden blijven bewaard (een oudere app op de andere
  telefoon gooit niets weg). Een onbekende *waarde* in een bekend veld maakt een oudere app wel
  leeg; daarom vraagt elke verandering van wat toegestaan is (soorten, eenheden, verpakkingen, grenzen) een nieuw
  `FORMAAT`. Een kerntest bewaakt dat: per veld een vingerafdruk van het gedrag (wat lezen en `geldig` van een vaste
  reeks proefwaarden maken). Namen mogen elk teken bevatten.
- Onschuldige afwijkingen zet de app stil recht en logt ze (Instellingen →
  Logboek): een plek in een verwijderde winkel valt weg, een verwijderde
  afdeling wordt "onbekend".

```json
{
"versie": "1352955-003",
"instellingen": {
 "nietOpLijst": {"bewaren":"1m"}
},
"winkels": {
 "k7f2q": {"naam":"Albert Heijn","afdelingen":[{"id":"a3xm9","naam":"Groente & fruit"},{"id":"z8pd4","naam":"Zuivel"}]},
 "p4hw2": {"naam":"Plus","afdelingen":[{"id":"c2nt7","naam":"Koeling"}]}
},
"artikelen": {
 "e5gk8": {"naam":"Cadeau voor Eva","soort":"eenmalig","op":"2026-11-22T09:12"},
 "m9rb3": {"naam":"Melk","soort":"wekelijks","ligt":{"k7f2q":"z8pd4","p4hw2":"c2nt7"},"op":"2026-11-22T10:04","gekocht":["2026-11-08","2026-11-15"]}
},
"acties": {
 "f6jq2": {"naam":"Filter afzuigkap vervangen","datum":"2026-11-19","herhaal":"maand"}
}
}
```

| deel | velden |
|---|---|
| `instellingen` | `nietOpLijst`: `bewaren` (1w, 1m, 3m, 6m, 1j); `aankopen`: `bewaren` ("0" t/m "1000"); `afgerond`: `bewaren` ("0" t/m "1000"); `opruimen`: `tot` (na terugzetten) |
| `winkels` | `naam`; `afdelingen`: lijst van `{id, naam}` in de route |
| `artikelen` | `naam`; `soort` (eenmalig, wekelijks, regelmatig); `aantal` ("2" t/m "99"; zonder = 1, blijft staan na het kopen); `notitie` (vrije tekst, mag meer regels hebben (\n), blijft staan); `link` (alleen https, zonder naam of wachtwoord, met een echte domeinnaam; getoond als het domein met ↗); `ligt` (winkel-id → afdeling-id; `""` = te koop daar, afdeling onbekend; geen `ligt` = nog nergens vastgelegd, staat in elke winkel bovenaan); `op` (sinds wanneer op de lijst); `weg` (dag dat een eenmalig artikel van de lijst ging, voor wat nooit gekocht is); `gekocht` (laatste zes aankoopdagen met tijd: "2026-11-28T10:15"; één per dag); `voor` (recept-id → { `naam`, `aantal`, `ing` (welk ingrediënt) }: waarvoor het extra op de lijst staat; de receptregel toont de huidige naam van het recept; bij het verwijderen van het recept worden de laatste naam en `hoeveel`, `verp` en `notitie` van het ingrediënt bewaard, zodat de receptregel en de hoeveelheid kloppen als het recept weg is; van de lijst of afgevinkt = leeg, maar terugtikken of Ongedaan maken zet ook die bewaarde velden terug); `opvoor` ("1" = staat alleen voor recepten op de lijst, het eigen aantal telt dan niet); `wegtijd` (tijdstip dat een eenmalig artikel van de lijst ging, door kopen of weghalen; alleen voor de volgorde van Niet op de lijst, niet getoond; zet de kern zelf); `opvraag` ("1" t/m "99": zelf op de lijst, maar de recepten veranderden: het aantal is "?", en dit is wat het was (doorgestreept); alle soorten; van de lijst = leeg; een oudere app laat het staan); `opaantal` (lijstaantal "1" t/m "99", alleen deze keer; leeg = het vaste aantal; van de lijst = leeg); `hoeveel` (hoeveelheid normaal, zoals het vaste aantal: delen als bij `ophoeveel`; komt mee op de lijst); `verp` (verpakking, de eenheid van het aantal: pak, pakje, zak, …; leeg = onbekend); `ophoeveel` (hoeveelheid deze keer: delen "250 g", "1500 ml" of "2× 250 g", of tekst die geen maat is (hooguit 60 tekens, telt niet mee), gescheiden door "; ", hooguit 20; leeg = de hoeveelheid normaal, "-" = deze keer geen; alleen op de lijst, weg als het van de lijst gaat; typen en Artikel bewerken zetten het (`zet`, de laatste wint); grenzen, ook bewust: een deel maal het aantal recepten hooguit 99× (`hoeveelMaal`), en een aankoop legt hooguit 20 delen vast, de eigen delen eerst (`bouwAfvinken`)) |
| `recepten` | `naam`, `notitie` (met #tags), `link`, `ingredienten` (id → { `naam`, `aantal` "1" t/m "99", `notitie`, `hoeveel` (per stuk, delen als bij een artikel) en `verp` optioneel }): eigen ingrediënten, los van de artikelen (een kladblok); aanvinken zet het artikel met dezelfde naam op de lijst |
| `acties` | `naam`, `datum` (dag "2026-11-28", week "2026-W49" (ISO), maand "2026-12", kwartaal "2026-K4", jaar "2026"), `herhaal` (week, maand, kwartaal, jaar; bij een week alleen week), `maanddag`, `notitie`, `link`, `klaar`, `vast` en `ster` ("1" of weg). Geen eigenaar of wie: ook niet in de handelingen |
| `aankopen` | per id `naam`, `tijd`, optioneel `winkel` (winkel-id), `hoeveel` (de hoeveelheid van die keer, zoals `ophoeveel`) en `onzeker` ("1": afgevinkt onder Elders); niet wie |
| `afgerond` | per id `naam`, `tijd` (het logboek Afgerond: actie afgerond; niet wie); optioneel `notitie`, `datum`, `herhaal` van de actie bij het afronden (zoals Doen; de notitie is achteraf te wijzigen). |
| `verwerkt` | per telefoon (de vaste id, `telId`) de `hid` van de laatste handeling die in het bestand staat (optioneel deel, een oudere app laat het staan). Komt dezelfde wachtrij nog eens (antwoord op een upload kwijt), dan slaat de kern over wat er al in staat (`alVerwerkt`); was alles al verwerkt, dan wordt er niets geschreven |

Datums: dag `2026-11-19`, maand `2026-12`, kwartaal `2027-K1`, jaar `2027`;
tijdstippen `2026-11-21T10:12` in lokale tijd (Europe/Amsterdam).
Op het scherm staat overal (lijsten, paneel, kiezer, laatst gekocht, Niet op de lijst, Aankopen,
backups, logboek) het jaartal alleen als het niet dit jaar is.

Opruimen door de app: Afgerond en aankopen boven het ingestelde aantal (instellingen afgerond en aankopen); eenmalige artikelen in
Niet op de lijst die de ingestelde tijd niet gekocht zijn
(`instellingen.nietOpLijst.bewaren`: `1w`, `1m`, `3m`, `6m`, `1j` standaard; de laatste
dag is de laatste aankoop of `weg`; zonder datum blijft een artikel staan). Recepten staan los
van artikelen: opruimen raakt hun ingrediënten niet.

## 4. Samenvoegen

- Een **handeling** verwijst met een id naar wat ze raakt: aanmaken, een veld
  zetten (met oude en nieuwe waarde), verwijderen, ongedaan maken, gekocht of
  niet, plaatsen (artikel in winkel/afdeling), en voor een winkel: afdeling
  erbij, hernoemen, weghalen en volgorde.
- Toepassen op de nieuwste versie van het bestand:
  - staat er de oude waarde, dan wordt het de nieuwe;
  - staat er al de nieuwe waarde (jullie deden hetzelfde), dan gebeurt er niets;
  - staat er iets anders, dan is het een **botsing**: de laatste wint; bij
    tekst met een rustige melding en "Andere terugzetten". Op of van de lijst: zonder melding, behalve
     als jij iets van de lijst haalde (ook afvinken) dat de ander er ná jouw tik weer op zette: dan wint
    het recentste, het blijft op de lijst, met de melding "Melk staat weer op de lijst: de ander zette het er later
    op." (de aankoop zelf blijft).
  - eigen deel op de lijst: het lijstaantal (`opaantal`) en "alleen voor recepten" (`opvoor`) zijn
    tijdelijk: de laatste wint zonder melding. Ze gelden alleen als het artikel op de lijst staat
    (anders vervalt de handeling stil), en sluiten elkaar uit: `opvoor` wist het lijstaantal, een
    lijstaantal bij `opvoor` telt niet, en bij lezen wordt een combinatie rechtgezet.
    `opvraag` (ook stil, de laatste wint) alleen bij eenmalig op de lijst en niet samen met `opvoor`;
    anders zet lezen het recht.
    Een lijstaantal onthoudt voor welke keer het is (`keer` = het op-tijdstip); is het artikel intussen
    afgevinkt en opnieuw op de lijst gezet, dan vervalt een te laat binnenkomend lijstaantal stil.
  - recepten: een ingrediënt erbij, wijzigen of eruit (handeling `ingredient`); de laatste wint. Twee
    ingrediënten met dezelfde naam in één recept (tegelijk toegevoegd) worden bij lezen samengevoegd
    (grootste aantal, met de verpakking van dat ingrediënt); tegelijk toegevoegd wordt al bij toepassen samengevoegd,
    met dezelfde regel (grootste aantal met zijn verpakking; een lege notitie of hoeveelheid vult aan).
  - tegelijk afgevinkt (allebei in de winkel): één aankoop; de aankoop onthoudt voor welke keer op de lijst hij was
    (`artikel`, `keer`), en is die keer al voorbij, dan vervalt de tweede stil.
  - een herhalende actie terugtikken uit Gedaan zet de vorige keer terug (de kopie onthoudt `voorklaar`), zodat
    afronden door de ander daarna gewoon telt.
  - twee vensters op dezelfde telefoon (of laptop): hun wachtrijen gaan samen in de volgorde van tikken (`tik`, ms), en
    een wijziging die uitgaat van dezelfde oude waarde als een eerdere uit dezelfde ronde is geen botsing: de laatste
    tik wint stil.
- **Iets wat niet meer bestaat:** de handeling vervalt, met een melding. Een
  verwijderd artikel komt dus niet ongemerkt terug. Een naam die al bestaat
  (hernoemen) vervalt ook.
- **Twee keer hetzelfde aangemaakt** (jullie voegen offline allebei "Melk"
  toe, of dezelfde afdeling): de tweede gaat op in de eerste; wat de eerste leeg liet (verpakking, hoeveelheid,
  notitie, link, aantal deze keer …) vult de tweede aan, wat beide invulden blijft van de eerste. De telefoon die
  dat merkt, zet in zijn wachtrij, mandje, favorieten en gekozen winkel de
  nieuwe id om naar de bestaande.
- **Verwijderen** gebeurt meteen, via de wachtrij. "Ongedaan maken" (6 s, met een aftellend balkje in de knop; zolang
  de melding staat) zet het terug met dezelfde id, inclusief de plekken van de
  artikelen. Is de naam van een artikel intussen weer in gebruik (de ander maakte het opnieuw), dan gaat het
  teruggezette daarin op en vult het aan wat het nieuwe leeg liet, ook de winkels die het nog niet had.
  De melding valt op: paars verloop met witte tekst, een witte knop en een lichte schaduw
  (dezelfde kleuren als de winkelkop).
- **Volgorde van afdelingen:** wat de ander intussen toevoegde, komt achteraan;
  wat hij weghaalde, blijft weg.
- Acties (Doen): een afgeronde actie opnieuw intypen heropent hem (zonder een datum die al voorbij is: "nog een
  keer"). "Opnieuw" in Afgerond en terugtikken onder Gedaan betekenen "nog niet klaar": weer open met zijn datum, en
  zijn regel uit Afgerond.

## 5. Schermen

Layout volgens de conventies: vaste kop, scrollend midden, vaste tabbalk. De
kop heeft een kleurverloop van kobalt naar paars, met rechts het sync-wolkje.
Tabbalk (44 px, iconen 24 px, zoals Doen) met alleen iconen, vijf tabbladen: **Winkels** (winkelpui),
**Artikelen** (klembord), **Boodschappen** (winkelwagen), **Doen** (vinkvak) en
**Instellingen** (tandwiel). Wisselen kan ook door te vegen, rondom (in Boodschappen alleen op de
tabbalk; in de andere lijsten niet op een rij: daar is vegen voor de rij); niet vanaf
de rand van het scherm (terug-gebaar van Android), niet tijdens typen en niet in
een menu of keuzelijst. De terugknop: zie §7a (Bewerken, terugknop en meldingen).
Kleur en vorm per soort, hoe vaker hoe meer hoeken: eenmalig orchidee #8E33A6 (rondje met 1),
wekelijks kobalt (vierkant met 7), regelmatig turquoise (zeshoek met n, "n keer"); het teken staat
precies in het midden, 9 hoog.
Ook zonder kleur te onderscheiden aan de vorm. Rechte hoeken; tekst nooit
kleiner dan 17 px; knoppen minstens 44 px.

Maten: het rondje (op/van de lijst, afvinken) is overal 28 px en krimpt nooit;
het gevulde rondje is even groot als de buitenkant van het open rondje (lijn
meegerekend). Op de lijst (Artikelen, recept): gevuld paars met een witte min (4.1; een tik haalt het eraf),
niet op de lijst: open met een +; het vinkje alleen voor gekocht (Boodschappen, turquoise). Soorticoon en iconen 24 px, lijndikte 2. Een icoonknop is een
vierkant van 44 px met een lichte tint en zonder rand (licht paars, zoals
"Waar ligt dit?"). In een inklapkop zijn de knoppen 32 px zonder achtergrond (zoals Doen; alleen aan, zoals Volgorde,
paars), met een onzichtbaar tikvlak van 44 px. Alles in- en uitklappen (zoals Doen): in de bovenste kop van elk scherm met
minstens twee koppen (Artikelen, Recepten, Winkels, Boodschappen, Doen, Aankopen en Afgerond, keuzes zoals Verpakking,
Eenheid en Welke winkel?), na het aantal: staat alles zoals standaard (zoals het scherm opent), dan klapt een tik alles
dicht (pijlen naar elkaar toe, "Alles dichtklappen"); anders zet hij de standaard terug ("Standaard openklappen").
Een kop openklappen schuift zijn blok in beeld (zoals Doen): past het, dan tot het hele blok te zien is, anders de kop
bovenaan; dichtklappen schuift niet.
Niet tijdens zoeken (dan staat alles open). Het winkelicoon in een rij onder "Winkel?" en het afdelingsicoon onder "Afdeling?" ook zonder
achtergrond. Een lange naam loopt door naar een volgende regel.

### 5.1 Tabbladen
Winkels, Artikelen, Boodschappen, Doen, Instellingen (alleen iconen, vegen
rondom). De app opent op Artikelen; was hij minder dan 30 minuten weg, dan op het tabblad van toen (bijvoorbeeld
Boodschappen in de winkel). Invoervakken staan onderaan, boven de
tabbalk; het toetsenbord komt pas na een tik. Geen uitlegteksten in schermen.
Terug of sluiten: een bewerkscherm (met Opslaan: Artikel, Actie) sluit met × rechts in de kop; een scherm waar je in
navigeert (Winkel, Recept, Aankopen, Afgerond, Backups, Logboek) gaat terug met ‹ links. Nooit allebei (schermtest).

### 5.2 Winkels (tabblad)
- Favorieten en Overige, inklapbaar; favorieten per telefoon, in je eigen volgorde: in de kop Favorieten
  (naam · getal · knop · pijl) de volgordeknop zoals bij de route; aan = precies dezelfde rijen (link, aantal,
  notitie, maten), alleen de greep op de plek van het pijltje om te slepen; niets verspringt (niet tijdens zoeken, pas
  vanaf twee favorieten; een tik opent dan geen winkel). Een nieuwe favoriet komt onderaan; Overige alfabetisch. Dezelfde volgorde
  in "Waar is … te koop?" (groep Favorieten) en "Welke winkel?" (binnen Nodig, Ook te koop bij en Overige eerst de
  favorieten, dan alfabetisch; geen ster).
  Onder een winkel "3 afdelingen, 8 artikelen" (zonder afdelingen alleen de artikelen;
  alles wat bij die winkel is vastgelegd), aan te zetten bij Instellingen → Weergave (standaard uit).
  Onderaan "Winkel": typen filtert, + voegt toe (of opent de bestaande).
- Eén winkel: terug, naam, ster (favoriet), potlood (Winkel bewerken: naam,
  notitie, link (alleen https), prullenbak links van Opslaan). In het overzicht
  staat de notitie met tags paars onder de regel; van een link alleen het ↗-icoontje achter de naam
  (rustiger; de link zelf in de winkel); in de winkel zelf in
  dezelfde meescrollende band onder de kop als bij een recept. Afdelingen horen bij deze winkel alleen
  (de route, op volgorde). Gewoon: per afdeling een rij (zwart, niet vet) met het aantal artikelen en
  een pijltje ›. Boven de route, zoals in Boodschappen, het blok "Afdeling?" (met het aantal) als er hier
  artikelen zonder afdeling liggen: de artikelen zelf, met het afdelingsicoon (Waar ligt dit? in déze winkel)
  vóór het rondje; niet tijdens Volgorde en niet tijdens zoeken (tenzij op "afd…").
  De kop heet "Route", rechts het aantal afdelingen (alleen het getal) en "Volgorde": het zespuntsicoon van Doen,
  zonder achtergrond; aan = hetzelfde icoon wit op paars (geen vinkje). Dan dezelfde rijen als de route (icoon, naam,
  aantal), alleen de greep (hetzelfde icoon) op de plek van het pijltje om te verslepen; een tik op de naam opent
  Afdeling bewerken; niets verspringt (één rij met een sleepvariant, opmaaktest). Nog een tik zet het terug. "Afdeling?" bovenaan een winkel is inklapbaar (standaard open; dicht
  blijft dicht zolang de app open is, ook in een andere winkel; bij zoeken open). Een winkel zonder afdelingen toont
  meteen de artikelen onder "Artikelen". Onderaan altijd "Artikel of afdeling": typen filtert (de route
  en "Afdeling?", of de artikelen), zoekt in de route ook in de artikelen (onder de route het blok
  "Artikelen" met per afdeling een kleine grijze subkop met het aantal; past geen afdeling, dan verdwijnt
  de route; niets gevonden: "Niets gevonden") en toont boven de balk artikelen uit andere winkels, '+ Artikel: "…"'
  en '+ Afdeling: "…"' (niet als die afdeling al bestaat); + of Enter = artikel, zonder afdeling (komt
  onder "Afdeling?"). Een andere winkel openen: Volgorde uit.
  Hernoemen gaat mee in `ligt=`; weghalen laat het artikel te koop in die
  winkel zonder afdeling. Verwijderen meteen, 6 s Ongedaan maken.
- Eén afdeling (tik op een rij): eigen scherm met terug (naar de route, op dezelfde plek; ook de
  terugknop), de naam met de winkel eronder, en een potlood (Afdeling bewerken: naam, verwijderen). Daaronder "Artikelen" met het aantal: rondje = op de lijst; een tik op het
  icoon, de naam of "2×" opent het artikel (sluiten brengt je terug in de afdeling, op
  dezelfde plek). Onder een artikel alleen de andere winkels.
- Onderaan "Artikel": typen filtert de artikelen van de afdeling en toont boven de balk eerst de
  artikelen van deze winkel die in een andere afdeling of onder "Afdeling?" liggen (grijs eronder
  waar; een tik verplaatst het hierheen), dan artikelen uit andere winkels (grijs winkelicoon erachter;
  een tik opent een paneel met de winkels en afdelingen waar het ligt en als laatste regel, paars,
  "+ <deze winkel>" met deze afdeling; Annuleren of Voeg toe, de andere winkels blijven), dan
  '+ Artikel: "…"' (niet als de precieze naam al in het lijstje staat; nergens "+ Nieuw": de regel zegt
  wat er bijkomt, in een recept '+ Ingrediënt: "…"', in een keuzepaneel '+ Winkel: "…"' of '+ Afdeling: "…"'
  in plaats van "Niets gevonden"). Nergens vastgelegd: geen
  icoon, een tik legt het meteen hier. + of Enter: bestaat
  de naam al (ook in een andere winkel), dan krijgt dat artikel deze winkel en afdeling erbij;
  anders een nieuw artikel, soort regelmatig (niet op de lijst), meteen hier.

### 5.3 Artikelen (tabblad; in de code scherm-artikelen)
- Invoervak "Zoeken of toevoegen" (placeholder "Artikel"). Links een
  vergrootglas (de soort van een nieuw artikel volgt het filter; dezelfde lichte achtergrond als bij Winkels
  en Doen); rechts een +. Typen zoekt in alle artikelen ("Gevonden"). Een + op een bestaand artikel zet dat
  op de lijst; ligt het in de winkelmand, dan gaan + en Enter (net als een tik) naar de mand. Aantal, hoeveelheid en verpakking
  (typen, bewerken, normaal en deze keer): zie 5.3a. Staat er # vooraan (in elk vak), dan is + grijs en uit. De
  filterknoppen tellen en zoeken mee; tik je tijdens het zoeken Eenmalig/Wekelijks/Regelmatig aan, dan krijgt een nieuw
  artikel die soort. Wat in een winkel te koop is, zie je in Winkels; waar iets ligt, in welke recepten en wanneer
  gekocht, in het paneel (vegen). Gevonden artikelen tonen grijs "in de winkelmand" (deze telefoon)
  of "gekocht vandaag" (gedeelde aankopen, alle soorten), anders bij Niet op de lijst "gekocht …"/"van de lijst …".
- Tijdens het typen verdwijnen de onderbalken, zodat er ruimte is voor de
  resultaten. De treffers staan bovenaan (onder de filters), ook als het er weinig zijn.
- Filterknoppen (icoon + aantal): Op de lijst, Eenmalig, Wekelijks,
  Regelmatig, Recepten (kookpan; telt recepten). Eenmalig toont (en telt) alleen wat op de
  lijst staat; gekocht of van de lijst gehaald gaat een eenmalig artikel naar
  "Niet op de lijst" eronder (grijs, met "gekocht 19 nov" (met een grijs klokje) of "van de lijst 14 jul"; de + zet het terug).
  Niet op de lijst is er om eenmalige dingen snel terug te vinden zonder ze opnieuw te typen; de bewaartijd
  ruimt ze op. Het laatst gekochte of weggehaalde staat bovenaan (op tijdstip: `wegtijd`, ook van de
  andere telefoon; niet getoond). Open of dicht onthoudt de telefoon (de eerste keer open). Weghalen in
  Eenmalig werkt zoals op Op de lijst: het blijft even bovenaan onder "Van de lijst gehaald" (het laatste
  bovenaan, een tik zet het terug) en staat dan niet nog eens in Niet op de lijst. Zoeken vindt ook Niet op de lijst.
  Nog een tik op het gekozen vakje zet het uit: "Alle artikelen" (alles behalve
  Niet op de lijst, dat eronder staat; een nieuw artikel wordt eenmalig). Bij het
  openen van de app staat "Op de lijst" aan.
  Elke lijst heeft een kopbalk (lichtpaars, paarse titel, rechts het aantal).
  Overal geldt de volgorde eenmalig,
  wekelijks, regelmatig. Suggesties: onder Op de lijst een inklapbare kop met het lampje
  (standaard dicht, tussen Op de lijst en Van de lijst gehaald): artikelen die langer
  geleden gekocht zijn dan gewoonlijk (minstens 3 aankopen nodig).
- Recepten (filter): Favorieten (per telefoon, ster in het recept) en Overige, alfabetisch,
  inklapbaar; het aantal artikelen rechts vóór het pijltje (zoals bij een afdeling), de notitie
  onder de naam; van een link alleen het ↗-icoontje achter de naam (de link zelf in het recept). Onderaan "Recept of ingrediënt" (+ maakt alleen een recept: een ingrediënt hoort bij een recept): typen
  zoekt (ook op #tag; categorieën doe je met tags) in de recepten én de ingrediënten, zoals artikelen en
  afdelingen in een winkel: onder de recepten het blok "Ingrediënten" met het aantal, per recept
  (alfabetisch) een grijze subkop (naam en aantal; tik = het recept openen), daaronder de passende
  ingrediënten die werken zoals in het recept (rondje, paneel). Past geen receptnaam, dan alleen
  dat blok. + maakt een recept (of opent het bestaande) en opent het.
- Een recept: terug, naam, ster, potlood (naam, notitie, link, verwijderen). Notitie, tags en
  link staan in een witte band onder de kop (over de volle breedte, de tekst op de lijn van de kaarttitels eronder (29 px)) die
  meescrolt; de kop zelf blijft klein en staat vast. Zo blijft het rustig bij veel of lange tags.
  Een recept is een kladblok met eigen ingrediënten (naam, aantal, hoeveelheid, notitie), los van de artikelen: een
  artikel verwijderen of opruimen raakt het recept niet, en ingrediënten staan niet in Eenmalig of
  Niet op de lijst. Daaronder "Ingrediënten", alfabetisch, met het aantal, de hoeveelheid (turquoise regel onder de naam,
  zoals op de lijst) en een eigen icoon (blad, in de receptkleur); geen notitie, link of winkels van een gelijknamig
  artikel. Op de lijst en in Boodschappen staat het artikel zelf, met het icoon van zijn soort (via het rondje
  aangemaakt: eenmalig). Icoon, "4×" of de naam opent het paneel Ingrediënt (geen teller op de regel): Naam,
  "Aantal  − n +  [verpakking]" (op één regel), Hoeveelheid (veld, zoals in Artikel bewerken; weigert niets) en
  Notitie; de naam blijft wat je typt (een bewerkscherm leest niets uit, zie 5.3a). Met de prullenbak uit het recept (met Ongedaan maken, ook notitie en
  hoeveelheid terug). Typen onderaan leest aantal en hoeveelheid uit de naam zoals bij een artikel ("boter 250g",
  "2 teentjes knoflook"); de hoeveelheid is per stuk: "boter 2x 250g" = 2× met 250 g. Een getal zonder maat is in een
  recept stuks, geen aantal keer kopen: "3 eieren" of "eieren 3x" = turquoise "3 stuks", op de lijst "Lasagne 3 stuks"
  (hoeveel doosjes kijk je zelf). Is de hele tekst al een artikel of ingrediënt, dan wordt niets uitgelezen. Staat het
  ingrediënt er al in, dan worden aantal en hoeveelheid wat je typte ("bakpoeder 7g"); alleen de naam: het licht op. Het rondje zet het artikel met dezelfde naam voor dit recept op de lijst (bestaat het niet,
  dan eerst als eenmalig artikel aanmaken; het hele artikel gaat mee, zodat het terugkomt als het
  intussen elders is opgeruimd), of haalt dat recept er weer af; niet het hele recept in één
  keer, want wat je in huis hebt, hoef je niet te kopen. Koppeling op naam bij aanvinken; daarna
  onthoudt de regel op de lijst welk ingrediënt het was (`voor.ing`), zodat rondje, paneel en verwijderen
  hem terugvinden, ook als het artikel intussen hernoemd is. Pas een volgende keer aanvinken zoekt weer op naam. Onderaan "Ingrediënt": typen filtert
  en toont boven de balk namen die nog niet in het recept staan (artikelen en ingrediënten uit andere
  recepten, zodat de namen gelijk blijven; een artikel met het icoon van zijn soort, het blad alleen voor wat alleen
  als ingrediënt bestaat) en '+ Ingrediënt: "…"' (alleen een ingrediënt, geen artikel).
- Hoeveelheden en aantallen met recepten: niet opgeteld (bewuste keuze: anders is niet duidelijk of wat je bij Deze
  keer typt je eigen deel is of het totaal). Op de rij en bij Deze keer je eigen 500 g, eronder de regel "Lasagne 250 g";
  wijzig je de hoeveelheid in het recept, dan volgt die regel. De aankoop bij afvinken bewaart wel het totaal (wat je
  echt kocht).
- Aantallen met recepten: een recept is een hint, je bepaalt zelf wat je koopt (de
  standaard is misschien genoeg, je wilt wat extra, of je hebt nog wat liggen). Achter de naam je eigen
  aantal (deze keer; alleen als het meer dan 1 is), onder de notitie per recept een regel met het
  pannetje ("Lasagne 4×"; het aantal altijd erbij en niet vet: "4 Lasagne" las als vier lasagnes; met een hoeveelheid bij
  het ingrediënt die in plaats van het aantal: "Lasagne 250 g", bij meer "Lasagne 2× 250 g") en,
  als het ingrediënt een notitie heeft, daaronder een regel met het blaadje ("Volle melk…"). Vast
  patroon, elke regel één regel (receptkleur).
- Recepten en het aantal, voor alle soorten gelijk (eenmalig heeft 1 als standaard): wat telt is of het
  artikel alleen door een recept op de lijst kwam (opvoor), niet of je het aantal veranderde.
  1. Alleen via het rondje in een recept op de lijst gekomen: "?" (kijk zelf hoeveel); het laatste recept
     eraf = van de lijst (rondje aan en uit is een echte "ongedaan").
  2. Zelf op de lijst gezet (bv. boter, 1): verandert de set recepten (een recept erbij of eraf), dan wordt
     het aantal weer de vraag: "?" (veld opvraag; een lijstaantal vervalt). Het blijft staan, ook als het
     laatste recept eraf gaat.
  3. Via een recept gekomen en daarna zelf het aantal gekozen: je eigen keuze, verder als 2.
  "?" = achter de naam "?×" in oranje (de kleur van de doorstreping: let op), ook in Boodschappen.
  In Artikel bewerken staat Deze keer dan op "?" (− uit); + gaat naar wat het was, anders de standaard (eenmalig 1).
  Bij 2 en 3 onthoudt "?" wat het was (opvraag = dat getal): op de regel doorgestreept ("~~2×~~ ?×").
  Het aantal gaat nooit onder 1: "?" komt alleen van de recepten. Van de lijst (Eenmalig, de lijst, afvinken) haalt de recepten
  eraf; in het recept staat het rondje dan uit. Wekelijks terug: "?" vervalt (de standaard).
- Eenmalig is een bron (tags, ↗, een tik opent meteen het bewerkscherm), maar toont dezelfde aantallen
  ("?×") en receptregels als de lijst; het is hetzelfde artikel.
- Geen teller op de regel: een tik op het soorticoon doet hetzelfde als op de naam. Aantal en hoeveelheid, van deze keer en
  normaal, wijzig je in Artikel bewerken (tik op de naam of "2×"; zie Normaal en deze keer).
- Het aantal deze keer op Op de lijst: het getal is wat je deze keer
  koopt (1–99). Wijkt het af van het vaste aantal (wekelijks en regelmatig), dan staat het vaste
  doorgestreept voor het aantal ("~~3×~~ 2×", oranje; recepten tellen niet mee; eenmalig heeft geen vast
  aantal, dus geen doorstreping). "?": zie Recepten en het aantal. Zonder recepten niet onder 1.
  Het vaste aantal wijzig je in
  Wekelijks en Regelmatig, het aantal van een ingrediënt in het recept.
  Overal dezelfde regels: lijst, Boodschappen, paneel, notitiepaneel en bewerkscherm. Het aantal in een recept aanpassen verandert de receptregel. Zo'n
  wijziging (aantal of nieuwe naam van het ingrediënt) hoort bij die keer op de lijst (`keer`, bij een nieuwe naam ook
  `bron`); intussen gekocht of eraf gehaald: dan komt het niet terug. Van de
  lijst (rondje op Artikelen) of afgevinkt: de recepten gaan eraf, het eigen aantal blijft (melk
  weer 3×); terugtikken in de winkelmand of onder "Van de lijst gehaald" zet ze terug. Zie ook het lijstaantal hieronder.
- Eenmalig heeft geen lijstaantal en geen eigen hoeveelheid voor deze keer: aantal en hoeveelheid (`hoeveel`) horen bij
  het artikel en blijven allebei staan na het kopen. Wat als `ophoeveel` binnenkomt (typen, soortwissel, een ouder
  bestand) zet de kern om naar `hoeveel` (`eenmaligHoeveel`; "-" = leeg); niet bij alleen voor recepten.
- Eenmalig: het aantal ís daar "deze keer"; Artikel bewerken wijzigt het overal zelf
  (ook op Op de lijst), zodat je overal hetzelfde getal ziet. Zie hierboven: Recepten en het aantal. Recepten tellen niet op (ze staan
  eronder); "?" voor alleen de recepten werkt net zo.
- Lijstaantal (wekelijks en regelmatig) (deze keer) en vast aantal: op Op de lijst (en Boodschappen) zie je wat je deze keer
  koopt; Deze keer in Artikel bewerken wijzigt alleen het lijstaantal (gelijk aan het vaste = leeg). Eenmalig toont
  hetzelfde als Op de lijst. Elders (Wekelijks, Regelmatig, zoeken, afdelingen in Winkels): staat het op de lijst,
  dan ook wat je deze keer koopt (net als de hoeveelheid; "?×" bij "?", alleen voor recepten geen getal), anders het
  vaste aantal; zonder doorgestreept normaal en zonder receptregels. Het vaste aantal wijzig je bij Normaal in Artikel bewerken. Van de lijst (afvinken, eraf halen) wist het
  lijstaantal; terugtikken (winkelmand, Van de lijst gehaald) zet het terug. Wekelijks terug: een wekelijks
  artikel begint de nieuwe week met het vaste aantal, ook als het nog op de lijst stond (lijstaantal weg,
  "alleen voor recepten" weg); nog niet gekochte recepten blijven. Komt een afvinken van vorige week pas
  na het terugzetten binnen, dan blijft het op de lijst (vaste aantal), zonder de recepten van toen. Een lijstaantal of
  "alleen voor recepten" van vóór het terugzetten dat pas daarna binnenkomt, vervalt ook.
- Eigen deel op de lijst: 0 ("?") bij opvoor of opvraag; anders het lijstaantal of het vaste aantal. Gaat het laatste recept eraf terwijl
  het er alleen daarvoor op stond, dan gaat het van de lijst. Wekelijks terug telt het eigen
  aantal weer mee. De receptregels staan waar je ziet wat je deze keer koopt: Op de lijst en
  Boodschappen; niet in de andere filters, zoeken, de tab Winkels, het recept zelf, de Winkelmand,
  Aankopen, Van de lijst gehaald en Niet op de lijst. Een recept verwijderen laat de lijst ongemoeid; een artikel
  verwijderen raakt geen recept.
- Aantal: in Artikel bewerken (− n +, minimaal 1; "?" alleen door recepten, zie hierboven). Bij meer dan 1 staat "2×" achter de naam (vet paars, 18 px, geen badge), ook
  in Boodschappen. Het aantal blijft staan na het kopen.
- Link: apart veld onder Notitie ("Link of zoekwoorden"). Een adres is één woord met
  een bekende extensie (.nl, .com, .be, .de, .eu, .org, .net, .shop, .info, …) of een "/"
  ("gamma.nl", "ah.nl/bonus"); dat krijgt https:// vanzelf. Met "schema://" ervoor
  (http://, ftp://, …), een naam of wachtwoord erin: geweigerd met "Alleen links met
  https:// zijn toegestaan." Al het andere ("philips hue e27", "Dr.Oetker", "AH:bonus",
  ook "javascript:…") wordt een Google-zoekopdracht (gewone https-link in het bestand);
  in het bewerkveld staan dan weer de woorden.
  In de lijsten "ah.nl" of «"philips hue e27"», onderstreept, met erachter het icoon "pijl uit een vierkantje" (rechte hoeken); een tik opent een nieuw
  tabblad (noopener, noreferrer). Ook bij het tonen opnieuw gecontroleerd.
- Notitie: in het bewerkscherm onder Naam, één tekst, mag meer regels hebben (Enter = nieuwe
  regel; bij Naam sluit Enter af). Bij opslaan: elke regel opgeschoond, lege regels aan begin en
  eind weg, hooguit één lege regel achter elkaar. In alle lijsten één regel per notitie (de eerste
  regel, daarna …): paars onder de winkels (zelfde letter), daaronder de tags (niets vet), daaronder
  de receptregels. Getal en eenheid blijven bij elkaar ("500 g", vaste spatie, alleen in beeld).
  Een link staat nooit in een lijst (ook niet in Doen): wel in het paneel en het bewerkscherm, in
  het notitiepaneel en in de band onder de titel van een winkel of recept. In de lijsten alleen een
  ↗-teken achter de naam (geen knop; de link open je vanuit het item), in elke lijst van de app: ook
  Op de lijst, Van de lijst gehaald, Boodschappen en de Winkelmand. Tags niet op Op de lijst (ook Van de lijst gehaald) en in Boodschappen
  (daar telt ruimte), wel in de filters Eenmalig, Wekelijks, Regelmatig, bij zoeken, in Winkels,
  Recepten, Doen en onder de ingrediënten.
  Alles staat in de band onder de titel van een recept of winkel, in de editors, in het paneel
  van een artikel en in het notitiepaneel. Blijft staan.
- Kleur van notities: paars = gewone notitie (artikel, winkel, actie); bruinrood (receptkleur) = alles uit
  een recept: de notitie van een recept (band, overzicht Recepten, ook tags en link), van een ingrediënt en
  de receptregels. Overal recht. Iconen waar de notitie niet al naast zijn eigen icoon staat (op de lijst,
  in Boodschappen, in het artikel en in het notitiepaneel): pannetje = recept, blaadje = notitie van het
  ingrediënt, elk op een eigen regel.
- Notitie bij een ingrediënt (recept): Naam en Notitie in het bewerkpaneel van het ingrediënt (tik
  op de naam; geen link), met tags. In het recept bruinrood onder het ingrediënt. Staat een artikel
  voor dat recept op de lijst, dan staat de notitie op zijn receptregel (niet bij het artikel
  bewaard: van de lijst = weg). Zoeken op een tag uit zo'n notitie vindt het artikel zolang het
  daarvoor op de lijst staat; de tag staat ook in de tagkeuze.
- Alleen # vooraan is bijzonder; andere tekens (@, /, = …) zijn gewone tekst. Tab vult de bovenste tag uit het
  taglijstje aan (zoals een tik; bij andere lijstjes boven de balk, zoals "+ naam" of de artikelen in een recept of
  afdeling, is Tab gewoon Tab); + staat uit bij #. Enter met # op Artikelen en Recepten is een tik op het bovenste
  resultaat (een artikel gaat op de lijst, een recept gaat open); elders sluit Enter alleen het toetsenbord.
- # vooraan werkt in elk zoekvak voor wat daar staat: Artikelen, Recepten, Winkels, Doen, in een recept
  (de ingrediënten, op hun notitie) en in een winkel of afdeling (de artikelen die er te koop zijn of liggen),
  steeds met het tagkeuzelijstje.
- Een # in een notitie biedt de tags van dezelfde soort aan: een recept die van recepten, een actie die van
  acties (ook afgeronde), een winkel die van winkels; artikel en ingrediënt delen hun tags.
- Geen aparte leesstand: een tik opent overal het bewerkscherm; lezen gaat met het paneel onderin via vegen of lang
  indrukken. Focusrand (cyaan) alleen na bedienen met het toetsenbord (Tab of een pijltje buiten een veld); aanraken
  zet hem uit, ook als de app een knop focust (het kruisje van een paneel na vegen). Focus in het bewerkscherm: met muis of toetsenbord in het naamveld, op touch op de kop, zodat er geen
  toetsenbord opspringt.
- Detailschermen (band onder de titel, notitiepaneel): eerst de notitie, dan de link op een
  eigen regel, dan de tags; ook een ingrediëntnotitie heeft daar zijn tags op een eigen regel. Letter
  en regelafstand overal gelijk aan de lijsten (17 px, 1,3, geen extra ruimte tussen de regels).
- Leesvenster (notitiepaneel: naar links vegen, lang indrukken), opzet van Doen: bovenaan links het volle oog (geen knop),
  rechts de knoppen 4 px uit elkaar zoals rechtsboven op elk scherm, zonder achtergrond; daaronder de naam over de volle
  breedte (20 px, vet, donker); het venster in de achtergrondkleur van de app (in donker: zie het paneel bij Uiterlijk).
- Knoppen rechtsboven (Boodschappen, Winkel, Recept, Actie bewerken, leesvenster): overal 4 px ertussen, zoals Doen.
- Periodeknoppen bij Wanneer (Dag … Herh.) en bij herhalen: alleen de gekozen met achtergrond.
- Aankopen in Boodschappen: een lichte kop, zoals Afgerond in Doen; het paarse verloop alleen voor de winkels.
- Typen in een afdeling: bovenaan in het lijstje wat hier al ligt (in de route: in deze winkel, met de afdeling
  eronder); een tik opent het artikel. Dan wat elders in deze winkel ligt, andere winkels en + Artikel.
- Boodschappen: tik op de regel = afvinken (ook op de notitie).
- Vegen, in elke lijst met rijen (Boodschappen, Artikelen ook in een winkel, afdeling of recept, Doen,
  Afgerond, Aankopen): naar rechts = het rondje (afvinken, op de lijst / eraf, afronden); naar links = het
  paneel van het artikel of de actie (31: altijd; notitie, link, recepten, grijs soort, aantal en winkels; bij een
  actie wanneer of "geen datum" en herhalen; bij een ingrediënt de notitie, het recept met aantal of hoeveelheid en,
  als er een artikel met die naam is, grijs soort, aantal en winkels). Een tik opent overal meteen het bewerkscherm (geen leesstand meer). Ook op Op de lijst (eenduidig).
  In Afgerond en Aankopen naar links = het venster van de regel (zoals Doen; verwijderen met de prullenbak daar, met
  Ongedaan maken); naar rechts = Opnieuw (in Aankopen blijft de regel; in Afgerond gaat hij eruit). Lang indrukken (34, ½ s) opent overal waar naar links de notitie
  is hetzelfde paneel, meteen (vinger nog op het scherm); bewegen of scrollen breekt af; het loslaten daarna
  doet niets en selecteert geen woord in het paneel (niet in Afgerond en Aankopen). Op de
  laptop (niet vegen) doet de rechtermuisknop wat naar links vegen doet. Vegen telt pas bij een duidelijk horizontale beweging en na een derde van de
  breedte; anders schuift de rij terug. Een rij heeft touch-action: pan-y: verticaal scrollt de telefoon
  zelf, zonder op de app te wachten (alle luisteraars passief). De rij schuift mee met eronder paars +
  vinkje (een actie in Gedaan: een dubbele vink), lichtpaars + het oog van Doen (lezen; altijd paars, alleen een rij zonder artikel of actie heeft geen icoon) of rood +
  prullenbak.
- Tagkeuze: zwevend boven het vak waarin je typt (notitie: 6 px, het toetsenbord zit
  eronder; zoekvak: 9 px, zodat ook de focusrand zichtbaar blijft), even breed, met een
  paarse rand en een lichte schaduw; schuift mee als het scherm verschuift.
- Per regel: links het soorticoon (knop voor het aantal), de naam, rechts het
  rondje voor op of van de lijst. Tik op de naam opent het bewerkscherm; daar
  wissel je de soort. Een artikel dat alleen in bepaalde winkels ligt, krijgt
  onder de naam een grijs regeltje met die winkels ("Albert Heijn · Plus");
  zo ook onder "Elders" in Boodschappen. Een getal rechts in een
  kop is altijd alleen het getal ("6"), zonder woord. Voortgang: "2 van 13". Subregels houden hun woorden ("3 afdelingen, 8 artikelen"). Wat op de lijst komt, krijgt "nieuw" tot
  je het gezien hebt (in beeld op Artikelen of Boodschappen en dat scherm
  verlaten); wat je op deze telefoon zelf erop zette, telt als gezien. Per telefoon bewaard, niet in het bestand
  (het bestand houdt niet bij wie wat deed).
- Geen knop "Naar de winkel": de winkel is een eigen tabblad.

### 5.3a Aantal, hoeveelheid en verpakking
#### Typen
- Uitgangspunt bij typen: je typt gedachteloos wat je wilt en de app regelt de rest; snapt hij iets niet, dan blijft
  het staan zoals getypt (in het invoervak: de naam met aantal 1, zonder hoeveelheid). Nergens een foutmelding bij
  typen.
- Een aantal in de naam ("koek 2x", "2x koek", "2 x", "x2", "×2", of met een verpakking: "2 pakken melk", "3 blikken
  tomaten"; vooraan of achteraan, 1–99) is het aantal deze keer (eenmalig: het aantal) en verdwijnt uit de naam; "koek
  2x" vindt zo het bestaande Koek. In de filters Wekelijks en Regelmatig gaat het om wat je normaal koopt: aantal en
  hoeveelheid worden het normale (vervangen, niet opgeteld) en het komt op de lijst met die waarden. Bij toevoegen in
  een winkel of afdeling (daar komt het niet op de lijst) wordt het het normale aantal. Alleen de invoervelden lezen
  uit (Artikelen, Boodschappen, Winkels, ingrediënt toevoegen); een bewerkscherm (Artikel bewerken, paneel Ingrediënt)
  nooit: de naam is precies wat je typt ("Spa blauw 1,5l" kan dus), en daar helpt alleen het hoeveelheidsveld ("2 e"
  → el, "300g" → eenheidknop g). Midden in de naam of zonder x of
  verpakking telt het niet ("Pampers 4", "7up", "6x1,5l"). Staat het al op de lijst, dan vervangt wat je typt het
  aantal en de hoeveelheid van deze keer, net als Deze keer in Artikel bewerken ("koek 2x" en daarna "koek 3x" = 3×;
  "2x boter 250g" en daarna "boter 250g" = 1×, 250 g); wat je niet typt, blijft. Bewuste keuze: optellen gaf
  verwarring (typen jullie het allebei, dan staat het dubbel); de reden van een aanpassing zet je zelf in de notitie.
  Tijdens het typen zie je de oude waarde nog in de gevonden regel. Bestaat de hele getypte naam al ("Cola 1,5l"), dan
  is dat het artikel en wordt er niets uitgelezen; is de naam zonder het aantal een artikel ("Cola 1,5l 2x"), dan is
  dat het artikel met dat aantal; tijdens het typen zoekt de lijst al op de naam zonder aantal en hoeveelheid. De spatie
  tussen getal en eenheid telt bij namen niet ("Cola 1,5 l" is "Cola 1,5l"). Snapt de app het maar half (een +, twee
  hoeveelheden "2 kg 500 g appels", er blijft alleen een maat over "3x 500 g", of er blijft nog een aantal of verpakking
  in de naam "melk 2x 2 pakken", "2x half brood"), dan wordt er niets uitgelezen: de
  hele tekst is de naam.
- Een los getal of telwoord vooraan ("2 eieren", "twee bananen", "2 Cola 1,5l") is het aantal als de rest al een
  artikel is; anders hoort het bij de naam ("4 seizoenen thee").
- Een hoeveelheid vooraan of achteraan (getal met komma of punt, een breuk 1/2, 1 1/2, ½ of 1½, of een woord: een,
  half, halve, een halve, anderhalf, anderhalve; dan de eenheid, eventueel met een punt erachter: g, gr, gram, kg,
  kilo, ons (100 g), pond (500 g), ml, cl, dl, l, lt, liter; en delen van het product in hun eigen eenheid:
  tl/theelepel, el/eetlepel, teentje, plak/plakje, snufje, scheutje, blaadje, takje, stengel, schijf/schijfje,
  stuk/stuks/st, rol/rollen ("eieren 10 stuks" = één doos met de regel 10 stuks); een
  maat (g, ml) zonder aantal geldt als 1×); "boter 250g", "1,5 kg aardappels", "2 ons kaas") wordt de hoeveelheid van deze keer, in elke
  volgorde met een aantal ("2x boter 250g" = 2× 250 g). Getoond op een eigen regel onder de naam (heel, ook als hij
  lang is), boven de eerste regel van de notitie, in Artikelen en in Boodschappen: turquoise met een gewichtje,
  opgeteld per soort (gewicht bij gewicht, inhoud bij inhoud; vanaf 1000 in kg of l) en de delen grijs erachter ("750
  g (500 + 250)"). Op de lijst telt ook mee: de hoeveelheid normaal (als je deze keer niets anders zette; niet als het
  alleen voor recepten op de lijst staat); de recepten niet (die staan eronder). Een punt met precies drie cijfers is bij g, ml en de eenheden zonder omrekening (el, tl, stuk, teentje …) een
  duizendtal ("1.000 g", "1.500 el"); bij kg, l en de andere eenheden met een omrekening (cl, dl, ons, pond) is een punt een komma ("1.5 kg", "kip 1.250 kg" = 1,25 kg). Gewicht en inhoud worden als kg of l getoond bij
  een ronde waarde (vanaf 1000 en een veelvoud van 10: 1,5 kg, 1,01 kg), anders in g of ml (1005 g), zodat er bij
  terugschrijven niets verloren gaat. 0 ("0 g") is geen hoeveelheid. Aantal en hoeveelheid zijn wat je typt ("melk 1 l" bij
  normaal 3× en 3 l = 1× en 1 l), ook als het er al op staat.

#### Normaal en deze keer
- Kaders in Artikel bewerken, elk met een gevulde kop en een licht getint vlak: "Deze keer" altijd in de kleur van
  eenmalig, "Normaal" in de kleur van de soort (wekelijks kobalt, regelmatig turkoois). Wekelijks of regelmatig op de
  lijst: allebei, Deze keer bovenaan. Wekelijks of regelmatig niet op de lijst: alleen Normaal. Eenmalig op de lijst:
  alleen Deze keer (met de verpakking; er is geen normaal). Eenmalig niet op de lijst: geen kader.
- Wekelijks of regelmatig op de lijst: "Deze keer": Aantal
  (− n +, "?" alleen voor recepten) en Hoeveelheid, zonder verpakking (die geldt voor allebei; bij half of heel geen
  teller, de knop "normaal" blijft; op de plek van de verpakking de knop "normaal": zet aantal en hoeveelheid van deze keer op normaal, uit als
  ze dat al zijn). "Normaal": Aantal met de verpakking en Hoeveelheid. De tellers staan recht onder elkaar. Voor een
  schermlezer zijn de kaders groepen met hun kop als naam; de knop heet "Deze keer zoals normaal".
- Opslaan bouwt aantal, verpakking en hoeveelheid, normaal en deze keer, in één keer (bouwAantalHoeveel): deze keer
  wordt vergeleken met het nieuwe normaal (gelijk = leeg, volgt normaal; leeg terwijl er normaal een is = deze keer
  geen); wat je niet veranderde blijft zoals het was. Van "?" naar een eigen aantal of een eigen hoeveelheid: alleen
  voor recepten wordt een nieuwe keer op de lijst, en de hoeveelheid van deze keer hoort daar ook bij. Hetzelfde bij
  typen in het invoervak ("boter 2x", "boter 250g", "boter"): zelf op de lijst.
  In beeld volgt Deze keer een wijziging van Normaal zolang je Deze keer niet aanraakte en het in het artikel normaal volgde
  (zo zie je wat er wordt opgeslagen). Half of heel kiezen zet deze keer op 1
  (geen lijstaantal); van half of heel naar een verpakking met een getal telt deze keer gewoon mee.
- Een andere soort kiezen terwijl het op de lijst staat: deze keer gaat mee. Wekelijks of regelmatig → eenmalig: het
  aantal en de hoeveelheid van deze keer worden die van het eenmalige (geen lijstaantal meer). Eenmalig → wekelijks
  of regelmatig: het eenmalige staat bij Deze keer, Normaal toont het vaste aantal. Intussen van de lijst: het blok
  Deze keer verdwijnt (eenmalig: wat je typte wordt normaal). Samengevoegd of gesynchroniseerd: wat je niet
  veranderde volgt het artikel, ook "+ vanaf ?". Intussen verwijderd: Terugzetten zet het terug zoals Opslaan het
  bewaard zou hebben, ook deze keer.
- Anders gaat Artikel bewerken over wat je normaal koopt (bij een eenmalig artikel op de lijst: de hoeveelheid van deze keer,
  zie hieronder): onder Naam "Aantal  [verpakking]  − n +" (het vaste aantal;
  eenmalig: het aantal) en het veld Hoeveelheid ("250 g", "1/4 kg", "250 g + 1 el"; leeg = geen), dan
  Notitie. Bij een eenmalig artikel op de lijst is Hoeveelheid die van deze keer ("4l melk" getypt: 4 l), net als het
  aantal. Kies je in het scherm een andere soort, dan volgt het veld (Wekelijks/Regelmatig: normaal; Eenmalig op de
  lijst: deze keer), zolang je het zelf niet veranderde; zo ook als het intussen gekocht of samengevoegd is. Gekocht
  terwijl je typte: wat je typte wordt de normale hoeveelheid. Het veld wordt alleen gelezen als je het veranderde
  (anders blijven hoeveelheid, aantal en verpakking zoals ze waren; ook in het paneel Ingrediënt). Meer dan 20 delen:
  "Maximaal 20 delen." (overal). Het veld leest wat het zoekvak leest ("1 l 2x", "2 pakken 1 l"). Het veld weigert
  niets: een verpakking ("1 pakje", "twee zakken") wordt het aantal met die verpakking; wat
  de app niet als maat kent ("een beetje", "naar smaak") blijft als tekst staan, wordt zo getoond en telt niet mee in
  de som ("250 g + een beetje"). De hoeveelheid bij Deze keer is je eigen deel ("500 g + 250 g"; de recepten staan op
  de regel). Gelijk aan normaal = weer normaal (volgt een wijziging van normaal), leeg terwijl er normaal wel een
  is = deze keer geen; een verpakking erin = het aantal van deze keer (en de verpakking als het artikel er nog geen
  heeft).

#### Verpakking
- De verpakking is de eenheid van het aantal (veld `verp` bij artikel en ingrediënt): half, heel (zonder getal: "Brood half"; geen
  teller in Artikel bewerken, het lijstje staat dan rechts; typen "half brood", "een heel brood", "brood half"; niet
  voor een maat: "een half pond kaas" blijft 250 g kaas), pak, pakje, zak, zakje, fles, flesje, blik, blikje, doos,
  doosje, pot, potje, bak, bakje, bos, bosje, tray, krat; leeg = onbekend (op de knop "?"). Kiezen met een knop rechts van de teller (even breed als de eenheidknop eronder)
  (Artikel bewerken, paneel Ingrediënt) die een eigen keuze opent (geen uitklapmenu): "?" (onbekend; voor een schermlezer "onbekend") bovenaan, dan
  inklapbare koppen (met aantal; open of dicht blijft zolang de app open is) Deel (half | heel), Verpakking (groot en
  klein naast elkaar: bak | bakje, …) en Groot (krat, tray), elk op alfabet; een tik kiest en sluit. Over
  het paneel Ingrediënt: dat wacht verborgen en komt terug. (el, tl, g en ml zijn geen verpakking maar eenheden van de
  hoeveelheid: "olie 1 el".)
- Aantal en hoeveelheid staan los van elkaar. Het aantal (met de verpakking) is hoeveel stuks of verpakkingen je pakt
  ("3 pakken"); de hoeveelheid is hoeveel je in totaal nodig hebt ("4 l"). De app rekent niet van het een naar het ander.
  Alleen samen getypt horen ze bij elkaar: "2x boter 250g" = 2× met 2× 250 g (500 g).
- Eenheid van de hoeveelheid: naast elk hoeveelheidsveld (paneel Ingrediënt, Artikel bewerken)
  een knop met de eenheid van het laatste deel ("eenheid" als er geen is). Die opent een keuze in inklapbare koppen
  Lepels (tl, el), Gewicht (g, ons, pond, kg) en Inhoud (ml, cl, dl, l), van klein naar groot, en Overig op alfabet;
  bij een afkorting in die drie koppen grijs de volledige naam tussen haakjes ("g (gram)"; uitleg in EENHEDEN), en de
  zoekbalk vindt ook de volledige woorden ("gram", "kilo", "liter", "theelepel");
  kiezen zet de eenheid achter het getal van het laatste deel, ook bij "2 x 250 g" → "2 x 250 kg" (een eenheid die er
  stond vervalt). Zonder getal, of met een verpakking of ander woord erachter ("2 pakken", "snufje"), blijft dat staan en
  komt de eenheid erachter als nieuw deel met 1 ("2 pakken + 1 g"). Knop, kiezen en suggesties lezen het getal zoals bij
  typen ("250 gr.", "½ l", "anderhalve l"). Bij welke kop een eenheid hoort, staat in EENHEDEN.
  Tijdens typen tonen boven het veld de eenheden die passen bij het begin na een getal ("2 e" → el · eetlepel); een tik
  maakt het woord af; bewaard wordt pas bij Opslaan. In de verpakkings- en eenheidkeuze onderin een zoekbalk (zoals de andere keuzelijsten, zonder +): typen filtert op
  de keuzes, niet op de kop van een groep ("pak" = pak en pakje, niet alle verpakkingen), ook op een deel ("fl" = fles en flesje); een
  groep met treffers staat open en telt alleen de treffers; Enter kiest de bovenste; ← maakt leeg. Daar is elke kop met zijn opties een benoemde groep
  (voor een schermlezer). Getoond waar nu "2×" staat, altijd (ook bij 1):
  "Roggebrood 1 pakje", "Melk 2 pakken", ook doorgestreept ("~~1 pakje~~ 2 pakjes"), in Boodschappen, het leespaneel en de winkelmand (wat je kocht: "2×", "1 pak"; niet bij "?×"); zonder
  verpakking zoals altijd ("2×", bij 1 niets). Typen "2 pakken melk" onthoudt pak als het artikel nog geen verpakking
  heeft (anders blijft die). In een recept: "1 pak lasagnebladen" = 1 pak (geen stuks); het rondje maakt een nieuw
  artikel met die verpakking; de receptregel "Lasagne 1 pak", met een hoeveelheid "Lasagne 2 pakjes van 250 g".
  Telwoorden een t/m tien en twaalf werken als getal ("drie l melk", "twee pakken melk").

#### Na afvinken, in een winkel, grenzen
- Afvinken of van de lijst: weg van het artikel; de regel in Aankopen houdt de hoeveelheid van die keer (`hoeveel`,
  eigen regel onder de naam, ook in de CSV); terug uit de winkelmand of Van de lijst gehaald: terug. In een winkel of
  afdeling (het komt daar niet op de lijst) wordt een hoeveelheid stil de normale, net als het aantal. Hooguit 20
  delen (in een hoeveelheidsveld); meer geeft de melding "Maximaal 20 delen.".

### 5.4 Boodschappen (tabblad; in de code scherm-boodschappen)
- Per artikel leg je vast in welke winkels het te koop is, en per winkel in
  welke afdeling het daar ligt (`ligt`).
- Van boven naar beneden: "Boodschappen" met de voortgang van de hele lijst
  ("1 van 7"; wat in een van de mandjes ligt telt als gehaald), rechts de loep en het winkelicoon (een andere winkel
  kiezen, gewone grootte). Alles in- en uitklappen (21/22) staat in de winkelkop. Kop overal: naam · getal · knop · pijl;
  "Winkel?" (kaart met een grijze kop en een doorgestreept winkeltje;
  per artikel een winkelicoon dat vraagt bij welke winkel het te koop is,
  zoeken of toevoegen; het komt daar onder "Afdeling?" met het afdelingsicoon,
  zonder meteen naar de afdeling te vragen); de gekozen winkel als één kaart
  (kop gevuld paars, de winkelnaam groot en turquoise (20 px, mag op twee regels), rechts "4", alles in- en uitklappen en de pijl, dan "Afdeling?" met het afdelingsicoon en de afdelingen, elk met rechts het aantal dat er nog te halen is
  in de route); los en grijs "Elders" en "Winkelmand", allebei
  inklapbaar. Alle koppen klappen in en uit (ook de afdelingen, "Afdeling?" en de winkels in de mand).
  De standaard: de gekozen winkel open met alle afdelingen, Elders open, de Winkelmand open met alleen
  de subkop van de gekozen winkel open (zonder gekozen winkel: alle subkoppen open). Zo zie je alles wat je nog moet
  kopen en het mandje van deze winkel. Een andere winkel kiezen zet de standaard terug; verder blijft de stand
  staan zolang je in dezelfde winkel bent (ook na een ander tabblad). "Winkelmand" toont het hele
  mandje (alle winkels), met één knop om alles leeg te maken en een subkop per winkel (zie hieronder).
- Heeft een winkel geen afdelingen, dan staan de artikelen zonder kop in de
  winkelkaart en vraagt de app nergens naar een afdeling (ook niet in het
  bewerkscherm). Afdelingen maak je in de Winkels-tab.
- Vier hoofdgroepen, even hoog (41 px, zoals de koppen in Doen), paars verloop met witte letters: de gekozen winkel,
  "Elders", "Winkelmand" en "Aankopen". De winkelkop klapt de winkel open en dicht
  (open bij het kiezen van een winkel); het winkelicoon erin opent de keuzelijst. De afdelingen
  eronder zijn lichtpaars.
- De winkelnaam; een tik op het winkelicoon opent de keuzelijst "Welke winkel?" met
  gelijke koppen (paars op lichtpaars, rechts alleen het aantal winkels, zonder woord): "Nodig"
  (winkels met iets dat nergens anders te koop is; daaronder grijs die artikelen
  bij naam als het er één of twee zijn, anders "26 alleen hier"; rechts het totaal), "Ook te koop bij" (alles ook elders; geen namen, rechts het aantal; ingeklapt; zonder gekozen winkel en zonder Nodig heet die groep "Te koop bij" en staat hij open); alle winkels met een
  paars icoon (niet vet) en ingeklapt "Overige winkels". De
  gekozen winkel staat bovenaan onder de vaste kop "Huidig" (geen pijl), met een
  paarse streep links, en niet nog eens in een groep.
- Staat er niets op de lijst, dan geen winkelkaart: alleen "Geen artikelen"
  (de gekozen winkel blijft bewaard).
  Alleen wat bij een winkel is vastgelegd telt, met het aantal; binnen elke
  groep alfabetisch (de volgorde van je route hangt niet van de lijst af); bij een of twee artikelen staan ze eronder. Rechts alleen het aantal
  artikelen ("2"). Winkels met 0 staan er niet in; ingeklapt "Overige winkels"
  (alleen wat er niet al boven staat, rechts "2"). Kruisje rechtsboven; onderaan
  een zoekvak zonder kopje (placeholder "Winkel", + voegt toe). De laatste keuze
  geldt per telefoon. Winkels beheren gebeurt op het tabblad Winkels.
- "Afdeling?": wat hier te koop is maar nog geen afdeling heeft, met de
  icoonknop "Waar ligt dit?" (afdelingsicoon, zoals voor elke afdeling). Die vraagt naar de
  afdelingen van déze winkel (route; zoeken of toevoegen onderaan). Kiezen
  legt vast: te koop hier, in die afdeling; een nieuwe afdeling komt achteraan
  de route.
- Daarna de afdelingen in de route.
- Elke vink is direct een handeling (van de lijst, aankoopdatum erbij). Het
  item blijft 1,5 s grijs op zijn plek en schuift dan naar "Winkelmand".
  Terugtikken zet het terug en haalt de aankoopdatum weg.
- "Elders": artikelen die hier niet te koop zijn, grijs, wel af te vinken.
- Het mandje blijft staan tot je het leegmaakt, ook de volgende dag (boodschappen over twee dagen
  verdeeld); wat weer op de lijst komt (bv. wekelijks terug) gaat eruit. Rechts naast het kopje "Winkelmand" staat een icoonknop
  (mandje met kruis, "Winkelmand leegmaken"). Het mandje hoort bij de telefoon (niet in
  thuis.json) en blijft bewaard als de app sluit. Leegmaken haalt alleen het
  groepje uit beeld; de aankoopdatums blijven; 6 s Ongedaan maken. Er is geen "Klaar".
- Elk afgevinkt artikel onthoudt in welke winkel het in het mandje kwam; "Winkelmand"
  toont ze allemaal, met een subkop per winkel (naam en aantal, zoals de afdelingen bij een winkel): eerst
  de winkel waar je bent, dan de andere winkels alfabetisch, per winkel de artikelen alfabetisch. Onder Elders
  afgevinkt: gewoon onder de winkel waar je was (het vraagteken staat alleen in Aankopen). Tik = terug op de lijst; naar links
  vegen = het notitiepaneel (bij een notitie of link, anders niets).
  Leegmaken geldt voor het hele mandje (6 s Ongedaan maken).
- Geen toevoegen op dit tabblad: dat gaat via Artikelen.
- Samen bezig (5.2): "Sanne is ook bezig…" (persoonsicoon, turquoise) als de ander in de laatste 2 minuten
  iets wijzigde, waar in de app ook; alleen kijken telt niet. Boodschappen (onder de voortgangskop): een wijziging aan
  de boodschappenlijst (een artikel dat op de lijst staat of stond, afvinken, aankopen). Doen (boven de filters): een
  wijziging aan acties of Afgerond. Winkels en recepten tellen niet. Per soort één vast bestandje per telefoon in de
  gedeelde map, `thuis_bezig_<telefoon-id>_<naam>.json` en `thuis_bezigdoen_<telefoon-id>_<naam>.json`, inhoud "{}":
  na een wijziging meteen, daarna hooguit eens per minuut (wat ertussen valt aan het eind van die minuut). Lezen: alleen
  op Boodschappen of Doen, bij openen en terugkomen, daarna in de winkel elke 30 s en in Doen elke 2 minuten; één verzoek (de naam staat in de bestandsnaam, geen download);
  vers = niet leeg en minder dan 2 minuten oud volgens de servertijd (die krijgt een telefoon via een eigen leeg
  klokbestandje, thuis_klok_<telefoon-id>.json; de bezig-bestandjes schrijft alleen een wijziging). Niet verwijderen (geen prullenbak vol), behalve de eigen bestandjes onder de oude naam bij een andere naam, en bij afmelden ook het klokbestandje.
  De naam stel je per telefoon in (Instellingen, Weergave: "Naam op deze telefoon"; leeg = de voornaam van het
  Microsoft-account; zonder naam "De ander is ook bezig…").
- Boodschappen: niets op de lijst en niets in de mand: de loep en de klapknop staan uit.
- Boodschappen: zoeken gaat uit met het vergrootglas, de terugpijl (of loep) links in het zoekvak en Escape. Ingedrukt
  is het vergrootglas rond, zoals de volle paarse winkelknop ernaast.
- Boodschappen: "Winkel?" en ook "Kies winkel" (zonder gekozen winkel; kiezen met de volle paarse winkelknop rechtsboven) klappen in en uit; de standaardstand zet ze
  open, "alles dichtklappen" dicht; de winkel kies je dan met het winkelicoon. "0 van 3" staat links onder de titel.
- Lokale backup (Instellingen, per telefoon): schakelaar in de kop, standaard uit (kaart dan ingeklapt, geen
  herinnering). "Backup downloaden" maakt thuis_lokaal_JJJJMMDD_HHMM.json (het hele bestand zoals op deze telefoon) en
  .csv (één bestand, kolommen soort;naam;bij;type;winkel;aantal;hoeveel;deze keer;notitie;link;datum;status — aantal en
  hoeveel: normaal bij een artikel (met verpakking), per stuk bij een ingrediënt, die keer bij een aankoop; deze keer: wat er
  nu op de lijst anders is — namen in plaats van id's,
  UTF-8 met BOM, formules onschadelijk). Standaard naar Downloads; "Andere map kiezen…" vraagt pas dan toestemming en
  onthoudt de map. In een eigen map ruimt de app op (alleen thuis_lokaal_…): deze maand 2 per periode, daarvoor 2 per
  maand, ouder dan Bewaren (1, 3, 6, 12 maanden; standaard 12) weg. Herinneren (nooit, week (standaard), 2 weken, maand):
  bij het starten een oranje melding "Lokale backup … geleden" met Downloaden (aftelbalkje) en een kruisje; die
  verdwijnt na 6 s (bewust, zoals Ongedaan maken: meldingTijdelijk). Geen toegang meer tot de map: naar Downloads.
- Laptop: zoekbalk en tabbalk houden dezelfde ruimte voor de scrollbalk vrij als de lijst; kop en notitieband even breed
  als de blokken (telefoon: rand tot rand, ongewijzigd).
- Versturen in Boodschappen (2.2): 8 s na de laatste tik, maar hooguit 25 s na de oudste niet-verstuurde tik (ook als
  jullie allebei steeds tikken). Is de ander niet bezig met de boodschappen: 20 s, hooguit 60 s (scheelt mobiele data;
  niemand wacht erop). Een ander tabblad of de app wegklikken: meteen.
- Zoeken (26, "heb ik dit al?"): in de voortgangskop (naam · getal · loep · winkelicoon) een loep; een tik opent
  onderin een zoekvak (zonder +; links loep of terugpijl zoals elders) met het toetsenbord. Typen toont alleen wat past
  (op naam) in "Winkel?", de winkel, Elders en de winkelmand, alles open (koppen klappen dan niet); niet Aankopen; de
  voortgang blijft over alles. Niets: "Niet op de lijst". Stoppen: de loep, de terugknop of een ander tabblad; de
  inklapstand blijft zoals hij was.
- Een artikel dat op een andere telefoon op de lijst is gezet, krijgt "nieuw" tot je het gezien hebt.
- Verversen elke 30 s zolang dit tabblad open is.

### 5.5 Doen
- Links in de invoerbalk van Winkels en Doen: een loep; met tekst in het vak een
  terugpijl die het vak leegmaakt. Tik op de loep = invoeren.
- Invoervak "Actie" onderaan: typen filtert, + voegt toe (een afgeronde actie
  met dezelfde naam wordt heropend). Een nieuwe actie heeft geen periode.
- Filters bovenaan: Alles (standaard, links) · Nu (te laat plus uiterlijk deze zondag; met "Volgende week vanaf" tot
  en met de zondag van volgende week) · Later (daarna) · Ooit (zonder periode) · Herhalend (alle herhalende acties,
  rechts; een eigen kijk naast de andere). Elke actie staat in precies één van Nu/Later/Ooit, op de einddatum; te laat
  hoort altijd bij Nu (vraagt nu een beslissing). Als icoon met het aantal ernaast (40 px hoog, alleen het gekozen
  filter met achtergrond), elk een eigen kleur: Alles paars (lijst), Nu oranjerood (kalender met één rij), Later
  blauwgroen (kalender met een pijl), Ooit grijs (kalender met een streep), Herhalend groen (herhaalpijlen). In een
  filter de koppen Te laat (gewoon lichtpaars; de datum in de regel rood) en Deze week / Later / Zonder periode /
  Herhalend. Alles is één lijst onder de inklapkop Acties (met het aantal; geen verdere tussenkoppen): eerst wat te
  laat is, dan alle andere op alfabet, per 50 met "Toon meer" (te laat altijd helemaal; een net toegevoegde
  actie staat er altijd bij; een ander filter of zoekterm begint weer bij 50); daaronder Gedaan (ook per 50). In elke actieregel staat voor de datum klein het icoon van Nu of Later, in die kleur. Een nieuwe actie
  buiten het gekozen filter: naar het filter waar hij staat. In Instellingen per telefoon te kiezen (dezelfde iconen
  en kleuren met de kortste naam: Alles, Nu, Later, Ooit, Herhaal). Vastzetten en belangrijk (gedeeld in het bestand:
  velden vast en ster, "1"; de veldnaam blijft voor oudere apps): een
  vastgezette actie staat in elk filter bovenaan in het inklapbare blok Vastgezet (en dan niet nog eens eronder), met
  rechts in de regel een punaise; een belangrijke actie staat in zijn groep bovenaan (in Alles: na te laat), met
  rechts het rode uitroepteken van Doen (uit: grijs); punaise en uitroepteken staan onder elkaar, de punaise boven. De ster is alleen favoriet (winkels, recepten). Aan/uit met
  de punaise en het uitroepteken in de kop van het leesvenster en van het bewerkscherm, vóór
  het kruisje: meteen, zonder Opslaan (niet bij een afgeronde actie). Tijdens
  zoeken is geen filter actief; een tik zoekt alleen daarin.
- Groepen met inklapbare kopbalken (open; dicht blijft dicht tot je hem weer opent, tijdens zoeken open), vroegste eerst; vandaag en morgen heten zo. Per regel het rondje en de
  naam; eronder grijs de periode met korte namen ("vr 27 nov", deze week "Nu (…)", volgende week "Wk → (…)", andere
  weken "Wk 52 (…)", "dec", "Kw. 4", "2027"; het jaar alleen als het niet dit jaar is) en de herhaling met icoon (Wk,
  Mnd, Kw., ½ jr, Jr); de kop boven de lijst bij het filter Nu heet "Nu"; daaronder
  paars de notitie (geen link: wel het ↗-teken achter de naam). Een tik opent het bewerkscherm; vegen of lang
  indrukken het paneel onderin.
- Afronden: het rondje vult zich en de actie blijft 1,5 s grijs staan; terugtikken binnen die tijd =
  niets gebeurd (geen melding met Ongedaan maken, net als bij boodschappen). Pas daarna wordt het
  verstuurd (naar de achtergrond: meteen): een herhalende actie schuift door naar de volgende keer, een
  gewone gaat naar "Gedaan" (ingeklapt, met wanneer; het rondje heropent; punaise en belangrijk gaan eraf en komen bij
  heropenen niet terug). Wie het deed wordt niet bewaard.
- Een herhalende actie afronden geeft in Gedaan een afgeronde kopie: naam, de keer die af is als datum, notitie,
  link, `van` (de herhalende), `afgerond` (zijn regel in Afgerond) en `maanddag`. De regel in Afgerond en de kopie dragen
  `bij`/`voorKlaar` (de herhalende en zijn stand bij het afronden): is die intussen al afgerond, dan slaat de kern ze
  over, zodat dezelfde keer op twee telefoons één Afgerond-regel en één kopie geeft. Terugtikken op de kopie: is de
  herhalende sindsdien niet opnieuw afgerond, dan terug naar die keer (ook de maanddag) en precies zijn Afgerond-regel
  en de kopie weg; anders wordt de kopie een gewone open actie. Een kopie telt nooit mee bij namen (toevoegen,
  hernoemen, Opnieuw in Afgerond, de plusknop): `zoekOpNaam` en `actieOpNaam`. Kopieën worden opgeruimd zoals elke
  afgeronde actie. Een oudere app toont de kopie als gewone afgeronde actie.
- Zoeken binnen een filter: ook van het vastgezette alleen wat in dat filter hoort.
- Geen eigenaar (later eventueel).

### 5.6 Bewerken
- **Artikel** (tik op de naam in de lijst; geen potloodje): volledig scherm met
  kruisje rechtsboven. Naam (loopt door over meer regels), soort (drie knoppen),
  te koop bij (per winkel de afdeling of grijs "Afdeling?"; tik = afdeling kiezen, bovenaan "Afdeling?" om hem weg te halen,
  ✕ = weghalen; "Winkel toevoegen": zoeken of toevoegen zoals in de Winkels-tab,
  daarna meteen de afdeling), gekocht in één regel ("Laatst gekocht 15 nov ·
  meestal elke week"; "meestal" pas vanaf drie aankopen; niet getoond als het op de lijst staat: daar
  niet relevant, ook niet bij een eenmalig artikel terug uit Niet op de lijst; de geschiedenis blijft bewaard
  voor de Suggesties). Onderaan prullenbak
  (6 s Ongedaan maken) en Opslaan. Wijzigingen zijn een kladversie tot Opslaan;
  nieuwe winkels en afdelingen bestaan wel meteen. Sluiten (kruisje, terugknop
  van de telefoon of een ander tabblad) met wijzigingen vraagt "Wijzigingen
  opslaan?" [Weggooien] [Opslaan]; het kruisje van die vraag = verder bewerken.
- **Actie:** zoals een artikel (kruisje, kladversie, Opslaan, prullenbak met
  Ongedaan maken, vraag bij sluiten). Naam, Notitie, Wanneer, Herhalen, Link (alleen https).
- Wanneer: Dag, Wk, Mnd, Kw., Jr als icoon met de kortste naam, en als laatste Herh.; met ‹ › bladeren; bij
  Dag en Week ook de kalender (bij Week: een dag in die week). Nog een tik op de gekozen periode = geen datum (geen
  aparte knop). Rechts in de kopregel het woord terug naar nu (Vandaag, Deze week, …; grijs als je er al staat). Een
  andere soort houdt de plek; wissel je naar Dag, dan wordt het vandaag als vandaag erin valt, anders de eerste dag.
  De datumregel: bij een dag en een week korte maandnamen en "wk" ("vandaag, vr 4 dec", "ma 4 jan 2027",
  "deze wk (30 nov – 6 dec)", "wk 52 (21–27 dec)"); past dat niet, dan korter ("vandaag", "deze wk", "wk 52"); een
  maand voluit (`wanneerTreden`).
- Herhalen (zoals Doen): Herh. aan = de herhaling die bij de periode hoort (bij een dag elke week); zonder datum is
  Herh. vaag. Alleen als hij aan staat staan eronder de vijf herhalingen (Wk, Mnd, Kw., ½ jr, Jr;
  groen als het filter Herhaal); wat bij de periode niet kan, is vaag. Een andere periode houdt de herhaling (die van
  de nieuwe periode). Herh. aanzetten schuift Herhalen helemaal in beeld. Boven de knoppen grijs hoe de herhaling uitpakt ("Elke zondag", "Elke maand op de 31e, in een
  kortere maand de laatste dag van de maand", "Elk kwartaal: 5 mrt, 5 jun, 5 sep en 5 dec",
  "Elk jaar in december"); dezelfde tekst in het paneel.

### 5.7 Instellingen
- Synchroniseren: aangemeld als, gedeelde map, aanmelden/afmelden (rode rand,
  volle breedte).
- Wekelijks terug op de lijst gaat alleen met de hand (de kern kent geen automatisch moment). Op Artikelen, filter Wekelijks, staat in de kop een toggle: uit (vinkjeslijst met +) = één tik zet alle
  wekelijkse op de lijst met het vaste aantal (wat er al op stond gaat terug naar de standaard: geen lijstaantal,
  geen eigen hoeveelheid voor deze keer, geen "?", niet meer alleen voor recepten); staan ze er allemaal op, dan is de knop aan (paars, vinkjeslijst met
  een dikke −) en haalt een tik
  ze allemaal eraf. Beide met Ongedaan maken (eraf: ook de recepten, het lijstaantal en "?" terug).
- Gegevens › Backups: lijst (laatste 14 dagen, eerste van de maand) met datum
  en grootte. Een tik downloadt die ene backup en toont winkels, artikelen, op
  de lijst en acties, met "Terugzetten" (geen extra bevestiging). Eerst bewaart
  de app de huidige stand als `thuis_voor_terugzetten.json`; daarna een melding
  met "Ongedaan maken". Alleen als er geen wijzigingen klaarstaan, met
  If-Match. Een backup in een ander formaat of een onleesbare wordt niet teruggezet
  ("Niet terug te zetten").
  Vóór het terugzetten ook de dagbackup van vandaag (als die er nog niet is).
  Zet je meteen nog een backup terug (binnen een uur en zonder wijzigingen
  ertussen), dan blijft `thuis_voor_terugzetten.json` de stand van vóór de
  eerste poging.
- Volgorde van de blokken: Synchroniseren, Weergave, Doen, Bewaren, Gegevens, App.
- Per telefoon (niet in thuis.json): een klein grijs telefoontje (schermlezer: "geldt alleen op deze telefoon"),
  rechts in de kop van Weergave en Doen, en achter het label bij Bewaren › Logboek en Gegevens › Logboek.
  Zonder telefoontje geldt het voor beiden.
- Doen: "Standaard tonen": Alles · Nu · Later · Ooit · Herhaal (Alles vooraan, standaard; icoon met de kortste naam
  eronder, 50 px hoog, alleen het gekozen met achtergrond) en "Volgende week vanaf" (per telefoon; n.v.t., maandag …
  zondag; standaard n.v.t.): vanaf die dag t/m zondag loopt Nu t/m de zondag van volgende week.
- Bewaren (alles over hoe lang iets blijft): vier regels (Aankopen, Afgerond, Niet op de lijst, Logboek) met een keuzeveld (allemaal even breed, 150 px; een
  lang label loopt door op twee regels); een tik opent het paneel van onderen met de vraag voluit.
  "Aankopen" (50, 100, 250, 500; voor beiden; in de kop van het paneel een schakelaar links van het kruisje: uit = 0 in het bestand, na een vraag alle aankopen weg, de aantallen grijs en niet te kiezen, het veld toont "Uit", de regel Aankopen verdwijnt en afvinken maakt geen aankoop meer; weer aan = 500), "Niet op de lijst" (verwijderen als niet gekocht in: 1 week, 1 maand,
  3 maanden, 6 maanden, 1 jaar (standaard); voor beiden) en "Logboek" (25, 50, 100 regels; per telefoon). Korter dan nu: eerst vragen met het aantal.

- App: browser, aanmelding geldig, opslag vastgezet; versiestempel onderaan.
- Winkels en afdelingen: tabblad Winkels (5.2). Later: personen (Doen).

- Afdeling heeft een eigen icoon, een bordje boven het pad (paars), vooraan elke afdeling in de route, zoals
  het pannetje bij recepten. Iets nieuws in een keuzelijstje is "+ [icoon] naam" in plaats van
  '+ Artikel: "naam"': het soorticoon (artikel), het bordje (afdeling), het blad (ingrediënt) of het
  winkeltje (winkel); een schermlezer hoort "Nieuwe afdeling: naam".
- Bestaande artikelen in een keuzelijstje (in een winkel of afdeling) hebben vooraan het icoon van hun soort;
  het grijze winkeltje rechts (ligt in een andere winkel) en het grijze regeltje eronder blijven.
- Typen op Artikelen, in Recepten en in Doen: zolang de naam nog niet precies bestaat, staat boven de balk één
  regel "+ [icoon] naam" (Artikelen: de soort die + maakt, die volgt het filter; Recepten: het pannetje; Doen:
  het klembord, groen: het icoon van acties, niet op de regels in Doen want daar is alles een actie). Een tik
  doet hetzelfde als + of Enter. Niet met # vooraan, en niet in een recept (dat heeft zijn eigen lijstje).
- Alle lijstjes boven de balk of een veld (tags, ingrediënten, eenheden, artikelen in een winkel, "+ naam") gaan via
  één object `lijstje` (open met een soort, optie, toon, dicht): de knoppen zijn overal gelijk en houden de focus in het
  vak (`houdFocus`); welk lijstje open is, staat in `lijstje.soort`. Een kerntest bewaakt dat.
- Weergave (per telefoon, schakelaars met rechte hoeken): "Aantal afdelingen en artikelen bij winkel" (op de telefoon twee regels)
  en "Winkel bij aankoop" (in Aankopen in Boodschappen). Standaard uit, aan; een keuze die je zelf maakte blijft staan.
  "Scherm aan in de winkel" (standaard uit): zolang Boodschappen met een gekozen winkel in beeld is, gaat het scherm
  niet uit (wake lock); weg uit Boodschappen of 30 minuten zonder aanraken: weer wel. "Trillen bij afvinken" (standaard
  uit): 10 ms bij afvinken en terugtikken in Boodschappen.
  "Winkels bij artikel" is vervallen: de winkels van een artikel staan in zijn paneel (vanaf Op de lijst), niet
  onder de naam; bij "Elders" in Boodschappen blijft de grijze winkelregel staan, daar zie je waar je heen moet.
  "Lijsten per" (50 standaard, 100, 150, 200 of 250): hoeveel regels een lange lijst per keer toont (Artikelen, Niet op
  de lijst, Aankopen en Afgerond, Doen); "Toon meer" toont er zoveel bij. Waar hieronder
  "per 50" staat, is dat deze instelling.
  "Donkere modus" (per telefoon): Uit (standaard, licht), Aan, Systeem (volgt de donkere stand van de telefoon, ook als
  die wisselt), Tijdstip (eronder Donker vanaf en Licht vanaf, per half uur; standaard 21:00 en 07:00; mag over
  middernacht; niet twee keer dezelfde tijd) of Zon (donker na zonsondergang, licht na zonsopgang, voor het midden van Nederland, door de app zelf
  uitgerekend; eronder Verschuiving −60 t/m +60 min per 15, voor op- en ondergang samen). De app wisselt op het
  wisselmoment (één timer naar het volgende moment) en bij terugkomen in de app. Geen witte flits en geen sprong bij het
  openen: de instelling en de zonstijden van de vorige keer staan in localStorage, en een klein script in de kop rekent daaruit
  de stand van nu uit vóór de eerste tekening (ook na een wisselmoment, en bij Systeem met de stand van de telefoon; dezelfde
  uitkomst als donkerNu, kerntest); tot het grote script draait is de pagina onzichtbaar, op de achtergrond van die stand.
  Het opstartscherm van Android (manifest, één vaste kleur) is het blauw van de kopbalk (#1D3FAF), in beide standen. Donker: dezelfde kleurrollen met donkere waarden (html.donker); vlakken met witte tekst (kop, grote
  knoppen, gekozen filter) blijven gelijk, kleuren als tekst en iconen worden lichter (KL_DONKER). Alle tekst haalt in
  beide standen minstens 4,5:1 contrast (opmaaktest, elf schermen). Afmelden wist ook de onthouden stand. Elke keuzelijst
  opent met de gekozen optie in beeld.

### 5.8 Synchronisatie (in Instellingen; het wolkje opent Instellingen)
- Bovenaan de kaart Synchroniseren de toestand: icoon, één woord (Bijgewerkt,
  Bezig…, Offline, Niet gelukt, Opnieuw aanmelden, Gekoppeld) en wat het betekent
  ("om 20:14", "3 wijzigingen wachten · laatst bijgewerkt 18:40", de reden), in
  oranje als er iets is. Daaronder de omrande knop "Nu synchroniseren" (of
  "Opnieuw aanmelden").
- Gegevens › Logboek: wat de app zelf oploste of deed (rechtgezette verwijzingen,
  samengevoegde namen, tegelijk gewijzigd, een mislukte synchronisatie — één
  keer per nieuwe fout; een onleesbaar thuis.json met de precieze reden), per telefoon, nieuwste eerst.
  Kop "Regels" met alleen het aantal; leeg: "Nog niets gelogd". Hoeveel regels blijven: Bewaren ›
  "Logboek" 25 (standaard), 50 of 100, per telefoon; minder dan er nu zijn vraagt eerst
  ("12 oudste regels uit het logboek verwijderen?").

### 5.9 Eerste start
- Aanmelden bij Microsoft, dan de deellink van de gedeelde map plakken. Staat er
  nog geen `thuis.json` en is er geen lijst op de telefoon, dan vraagt de app eerst ("Nieuwe lijst maken"). De
  voornaam komt uit het Microsoft-account.
- Misschien later: een nieuwe lijst met standaardafdelingen, de deellink vanuit de app maken.

### 5.10 Meldingen en ongedaan maken
- Eén melding per regel met de knoppen eronder. Twee stijlen: lichtpaars met paarse
  streep (gelukt, terug te draaien) en lichtoranje (let op of fout). Een fout in een
  editor staat bovenaan; in een paneel bovenin dat paneel.
- Een melding verdwijnt niet vanzelf, met bewuste uitzonderingen: "Ongedaan maken"
  (na verwijderen, afronden, mandje leegmaken) staat 6 s in beeld met een aftelbalkje
  en een ✓ om hem weg te tikken (ongedaanMelding; zie §8), en bij de lokale backup de herinnering en "opgeslagen".
  Met de focus of de muis erop pauzeert het aftellen. Ongedaan maken is een nieuwe handeling, dus het werkt ook na
  synchroniseren.

### 5.11 Tags
- Een tag is `#woord` in een notitie (artikel, winkel, recept, actie), zoals in events
  maar zonder subtags; `_` blijft een `_` (zoals Doen), zoeken ziet hem als spatie. Niet vet; alleen de link is onderstreept.
  Namen van winkels en recepten in de lijsten ook niet vet: zwart tegen paars onderscheidt genoeg.
- Een tag is alleen tikbaar in de band onder de titel van een recept of winkel (net als daar de link,
  die in de lijsten alleen een icoontje is): zoeken op die tag in Recepten of Winkels. In lijsten zijn tags gewone tekst, zodat je je
  niet vergist (een tik op de regel doet wat de regel doet). Terug (het pijltje in de zoekbalk of de
  terugknop) gaat daarna naar het recept of de winkel waar je was, zolang je naar de tagresultaten
  kijkt: iets openen, de zoektekst wissen of iets anders typen laat dat vervallen.
- Het pijltje in de zoekbalk werkt verder als het kruisje: koos je tijdens het zoeken een filter
  (bijvoorbeeld Recepten), dan blijf je daarop.
- In elk zoekvak (ook Boodschappen): `#` toont de tags met aantal boven de balk; verder typen
  filtert, ook midden in de tag (wat ermee begint bovenaan, zoals Doen), tikken kiest. Het lijstje sluit als je zelf scrolt (vinger, muiswiel), niet als het scherm vanzelf
  verschuift (de lijst eronder wordt korter door wat je typt). Met `#` zoekt het vak alleen op tags in de notitie
  (begint met); zonder `#` op de naam. Een `#` in een naam mag, maar telt niet als tag.
- Met `#` vooraan doet + niets (een tag is geen naam).
- In een notitie (artikel, winkel, actie): `#` typen toont direct onder het vak
  alle tags uit alle notities; verder typen filtert, tikken maakt het woord af met
  een spatie en je typt door. Hoofdletters en accenten tellen niet mee.

### 5.12 Letters
- Lege lijsten overal hetzelfde: een witte kaart, links, grijs, 18 px.
- Namen in lijsten en invoervelden 20 px, gewoon (niet vet).
- Kopbalken en uitklappers 18 px vet.
- Al het overige (winkels, notitie, wanneer, aantal, knoppen) 17 px; nergens kleiner.
  Kwartaal heet in de knoppen "Kw.".

## 6. Datums en herhalen

- Deze week = maandag tot en met zondag van de huidige week.
- Een week (ISO, maandag–zondag) als periode: in het regeltje van Doen "Nu (…)", "Wk → (…)" of "Wk 49 (…)"; in de
  datumregel van het bewerkscherm "deze wk (30 nov – 6 dec)" of "wk 49 (…)", korter als het niet past (gemeten). Hoort bij
  Nu of Later op zijn laatste dag (zie de filters); herhalen alleen "elke week" (geen vaste dag).
- Een week, maand, kwartaal of jaar is te laat na afloop van die periode.
- Herhalen rekent vanaf de vervaldatum; een datum die al voorbij is, wordt
  overgeslagen tot de eerstvolgende in de toekomst. Herhalen zonder datum kan
  niet.
- Bij een herhalende actie onthoudt `klaar` (in het bestand) de laatste keer.
- Gisteren, vandaag en morgen heten overal zo (lijsten, Niet op de lijst, suggesties, "Laatst gekocht", Doen, het paneel,
  het bewerkscherm, koppen van Aankopen en Backups, logboek). Past het, dan met de datum erachter ("gisteren 27 sep");
  dat wordt gemeten na het tekenen (één keer lezen, dan schrijven), niet geschat; past het niet, dan alleen het
  woord. Met een tijd: "gisteren 14:30". Andere dagen zoals voorheen. Een eenmaal ingekorte regel blijft kort tot
  hij opnieuw getekend wordt. Het bestand bewaart altijd datum met tijd waar die er is.
- In Doen wordt alleen de periode gemeten en ingekort; "· ⟳ herhaling" erachter loopt vrij door naar een volgende
  regel. Bewerkscherm en paneel van een actie: "gisteren, vr 7 november", past dat niet "gisteren, vr 7 nov",
  dan "gisteren"; het jaar alleen als het niet dit jaar is.
- Doen sorteert binnen een groep op het einde van de periode (wat het eerst af moet), dan het begin, dan de naam.
- Wissel je in het bewerkscherm naar Dag, dan wordt het vandaag als vandaag in de week/maand/… valt, anders de
  eerste dag.

## 7. Backup en herstel

- Dagbackup `backups/thuis_backup_JJJJMMDD.json` (de submap maakt de app zelf; zo blijft de lijst van de gedeelde map
  klein): de versie van vóór het eerste schrijven die dag, gemaakt met `conflictBehavior=fail`, zodat maar één telefoon
  hem maakt. De ronde maakt hem ná het schrijven van thuis.json, met de tekst van ervoor: tussen lezen en schrijven zit
  niets. Eerst kijkt de app in de lijst van `backups` of hij er vandaag al is (de andere telefoon): dan geen upload.
- Bewaren: de laatste 14 dagen plus de eerste van elke maand van de laatste 12
  maanden. De app ruimt op nadat er een dagbackup bij kwam (hooguit één keer per dag) en verwijdert alleen
  bestanden met precies die naam in `backups`. Mislukt de dagbackup (bv. OneDrive vol), dan een uur niet opnieuw (anders
  kost elke schrijfronde een extra upload van het hele bestand), en dan met de tekst van de eerste poging van die dag. De termijnen komen
  later als instelling.
- Terugzetten (Instellingen): lijst met backups, per backup de datum en de grootte (kB); een tik
  toont de inhoud (aantal winkels, artikelen, op de lijst, acties) met "Terugzetten"; vóór het
  terugzetten eerst een backup van de huidige stand.
- Een `thuis.json` die er was en nu weg is, wordt niet stil opnieuw gemaakt.
- Opslaan op de telefoon mislukt (wachtrij, mandje, keuzes): melding "Opslaan
  niet gelukt" met "Opnieuw proberen", tot het weer lukt.
- Een andere map koppelen met wijzigingen in de wachtrij: eerst bevestigen; de
  wachtrij, kopie, het mandje en de keuzes horen bij de oude map en gaan weg. Zolang die vraag openstaat start er
  geen ronde; Toch koppelen en Annuleren starten er daarna meteen een.
  Dezelfde map opnieuw koppelen (zelfde driveId en itemId) wist niets en vraagt niets.

- Extra vangnet: OneDrive bewaart zelf eerdere versies van thuis.json (Versiegeschiedenis in OneDrive).

## 7a. Bewuste keuzes
Wat uit de reviews is overgebleven als vaste regel, per onderwerp. Wat wanneer veranderde: `wijzigingen.md` en git.

### Bestand en synchroniseren
- Een oudere versie in een tweede venster op hetzelfde toestel verwerkt een afronding of een notitiewijziging in
  Afgerond zonder de nieuwe velden (notitie, datum, herhaal); die vallen daar weg. Tussen telefoons speelt dit niet (een
  oudere app bewaart onbekende velden). Zeldzaam en weg na bijwerken: geen eigen actienaam.
- Een losse "#" onderaan een notitie (na de knop Tag niets getypt) is geen tag: schoonNotitie haalt hem weg, dus het
  telt niet als wijziging en wordt niet bewaard.
- Een leeg, onleesbaar, nieuwer of verdwenen thuis.json: niets schrijven, melding, verder op de kopie van
  de telefoon; niet steeds opnieuw proberen tot er iets verandert (app openen, Nu synchroniseren, de
  gewone ronde). Nieuwer formaat: knop "App bijwerken". Beschadigd: knop "Backups"; terugzetten mag dan
  ook met wachtende wijzigingen (die gaan op de backup); geen dagbackup van het beschadigde bestand.
- Eén record dat niet klopt (bv. een veld in een vorm die deze versie niet kent): alleen dat record
  overslaan, niet in de app, en ongewijzigd terugschrijven (niets gaat verloren); melding "1 regel in thuis.json
  klopt niet en wordt overgeslagen (blijft wel in het bestand)" en de details in het logboek. Een heel deel of een
  instelling die niet klopt, maakt het bestand nog steeds onleesbaar (zie hierboven).
- Bestand weg: niet elke ronde opnieuw zoeken (niet bij de vaste ronde, in de winkel of bij weer online); wel bij openen,
  terugkomen, Nu synchroniseren en een eigen wijziging. "Terugzetten vanaf deze telefoon" (de kopie wordt het nieuwe bestand; staat er intussen al een
  nieuw, dan dezelfde vraag als bij opnieuw aangemaakt) of "Leeg beginnen"
  na bevestiging (wist ook de wachtrij; daarna niet nog eens vragen). Niet gevonden op id: eerst op naam zoeken.
  Opnieuw aangemaakt (andere id) terwijl de telefoon een eigen lijst heeft: die eerst bewaren als
  `thuis_vantelefoon_<telefoon>_<naam>.json` (per telefoon), dan vragen "Mijn lijst terugzetten" of "Nieuwe lijst gebruiken"; tot de keuze
  schrijft en neemt de app niets over. Verplaatst naar een andere map (op id nog te vinden): niet meer schrijven,
  melding "Zet het terug in de gedeelde map".
- Een wijziging die vervalt, wordt altijd gemeld. Een handeling met een onverwachte vorm vervalt.
  Technische velden (weg, klaar, maanddag) geven geen botsingsmelding; de nieuwste datum wint.
- Wat bij het lezen rechtgezet wordt, wordt ook opgeslagen; het logboek herhaalt geen regels; een
  mislukte dagbackup komt in het logboek. Hulpgegevens (gezien, logboek, backupDag) geven geen opslagmelding.
- Meerdere vensters: na een ronde haalt een venster alleen zijn verstuurde handelingen (`hid`) uit de
  opgeslagen wachtrij; het stand-kenmerk wijzigt pas na gelukt opslaan. Aanmelding en map opnieuw lezen
  bij terugkomen. Naar de achtergrond met een wachtrij: meteen versturen; offline met een wachtrij: nog
  eens om vaste opslag vragen.
- Map koppelen, afmelden en terugzetten niet tijdens een synchronisatie; koppelen blokkeert rondes. De
  eerste keer koppelen neemt de wachtrij mee; een andere map wist wachtrij, kopie en keuzes (met melding).
- Twee keer terugzetten: alleen eigen wijzigingen tellen (Ongedaan maken gaat naar de stand van vóór de
  eerste poging). Na terugzetten ruimt de app die dag niets op (instelling opruimen.tot).
- Werkwijze: deel de map alleen met "Specifieke personen", niet met "Iedereen met de link".

- Een onleesbaar of nieuwer bestand wordt niet elke ronde opnieuw gedownload (zelfde eTag); Nu synchroniseren wel.
  Een download korter dan opgegeven is een netwerkfout, niet "beschadigd".
- Botsingen: een eigen melding per botsing (record en veld), die blijft tot je hem sluit, ook als een volgende ronde
  weer een botsing geeft; dezelfde botsing vervangt zijn eigen melding. Ook in het logboek.
- Graph 401: één keer een nieuw toegangstoken en opnieuw proberen. Foutcodes in gewone woorden met het nummer
  erachter (507 vol, 429 even wachten, 423 in gebruik, 5xx niet bereikbaar); bij 429/503 met Retry-After (seconden of
  een datum) niet eerder opnieuw (hooguit 10 minuten; de langste wachttijd telt).
- Na een mislukte ronde steeds langer wachten (10 s, 30 s, 1 min, hooguit 5 min; `wachtNaFout`); een eigen
  wijziging, Nu synchroniseren, weer online, terug in de app en naar de achtergrond met een wachtrij: meteen.
  Was het schrijven 507 (OneDrive vol): helemaal niet vanzelf opnieuw, alleen bij die directe aanleidingen en bij
  openen (`sync.vol`).
- Elke handeling draagt het formaat van de versie die hem maakte (`f`). Een handeling van een nieuwere versie (een
  ander venster dat al bijwerkte; ook een bekende actie, bijvoorbeeld een veld dat deze versie niet kent) blijft in de
  wachtrij, met wat erna komt; een onbekende actie van een oudere versie (zonder `f` of ouder) vervalt met de melding
  "hoorde bij een oudere versie van de app". Bij wachten: melding "n wijzigingen wachten op de nieuwste versie" met
  Werk de app bij. Zolang zeggen terugzetten, afmelden en koppelen "werk eerst de app bij". Herladen voor een update
  laat de andere vensters meeherladen (BroadcastChannel, met het stempel; een venster met een nieuwere versie negeert
  het). Afmelden of een andere map koppelen meldt dat ook aan de andere vensters (die vergeten aanmelding en map en
  herladen); elke ronde en elk verzoek lezen aanmelding en map vers uit de opslag, en een ronde die al liep zet na
  afmelden niets terug op de telefoon.
- Aankoop of Afgerond tegelijk gewijzigd: de wijziging die echt het laatst is gedaan wint (veld `gewijzigd`, tegen
  het tijdstip van de handeling); de andere vervalt met een melding, de bijbehorende aankoopdag ook.
- Wereldtijd voor "wie was het laatst": elke handeling krijgt `tu` (UTC); `gewijzigd` en het artikelveld `opu`
  ("UTC|op", zet de kern zelf) zijn in wereldtijd. Tijdzone en zomer-/wintertijd maken zo niet uit; getoonde tijden
  blijven lokaal.
- Verloren antwoord bij uploaden: `verwerkt` in het bestand (§3); geen onterechte botsing, en niets weer op de
  lijst dat de ander er intussen af haalde.
- Twee vensters: de wachtrij wordt samenvoegend opgeslagen in één transactie (wat al eens opgeslagen was en er
  niet meer staat, is door het andere venster verstuurd); vóór een ronde de wachtrij uit de opslag bijwerken; na
  een ronde kopie en wachtrij in één transactie. Leegmaken (afmelden, andere map, Leeg beginnen, offline
  terugzetten), na een ronde en Ongedaan maken: vervangen.
- Offline terugzetten uit bestand: offline of nog niet gekoppeld een bevestiging met de gevolgen en een oranje knop (de tekst gewoon, zoals Doen); wat nog op
  verzending wacht, vervalt (gelogd). De backup staat meteen in beeld (`terugWacht`, ook voor een tweede venster);
  de kopie blijft de stand van OneDrive. Bij de volgende verbinding eerst de vraag "Backup van … terugzetten in
  OneDrive?" (met of het bestand intussen gewijzigd is): Terugzetten = zoals online, daarna wat je sindsdien deed;
  Niet terugzetten = de stand van OneDrive met wat je sindsdien deed erbovenop. Tot je kiest, schrijft de app
  niets; geen thuis.json meer: "als nieuwe lijst in OneDrive zetten?". Afmelden, een andere map of Leeg beginnen
  terwijl een backup wacht: eerst een waarschuwing. Terugzetten zonder antwoord: nakijken of precies de backup er staat.
- Ongedaan maken van terugzetten wacht hooguit 10 s op een lopende ronde; mislukt het, dan komt de knop terug
  met weer 6 s. Backups: groep Overig met "Vóór het terugzetten" en "Bij opnieuw aanmaken" (ook terug te zetten,
  tellen niet mee in het aantal). Lokale backup: Uit bestand terugzetten (datum, tijd en inhoud eerst; de huidige
  stand wordt eerst bewaard, met Ongedaan maken). Geen lokale backup van een lege lijst.
- "… is ook bezig" = gewijzigd in de laatste 2 minuten; een ander toestel met dezelfde naam telt niet (daarom elk
  een eigen naam). Eigen oude bezig-bestandjes weg bij een andere naam of afmelden; bezig- en klokbestandjes die
  30 dagen niet zijn bijgewerkt weg bij de dagbackup.
- Stil aanmelden: ook terugkomen na minstens een uur weg telt als starten.
### Klok
- Na elke eigen schrijfactie geeft de opslag de servertijd; de app bewaart de afwijking van de
  telefoonklok (`kopie.scheef`). Meer dan een dag voor of achter = verdacht: wijzigingen worden
  opgeslagen, maar geen opruimen, geen dagbackup en geen terugzetten (melding).
  Blijkt de afwijking pas uit het antwoord op dit schrijven, dan ook in die ronde geen dagbackup (en dus geen
  opruimen van backups).
- Nog niets gemeten: verdacht als de telefoon meer dan een maand na de laatste wijziging van het bestand
  staat; dan meet de app één keer met het eigen klokbestandje (thuis_klok_<telefoon-id>.json, leeg), niet door
  thuis.json opnieuw te schrijven (een upload, en de ander downloadt hem weer); de dag volgens de server telt dan als
  laatste wijziging. Backups worden nooit
  opgeruimd als vandaag meer dan een maand na de nieuwste andere backup ligt.
- Nieuwe dag (na middernacht, of 's ochtends weer geopend): opnieuw
  uitrekenen en tekenen, ook als het bestand niet veranderde (`dagNagaan`).

- Ook met een eerdere meting verdacht als vandaag een maand na of meer dan een dag vóór de servertijd van het
  bestand ligt. Verder is de klok van de telefoon de maat (geen correctie met de OneDrive-tijd).
### Wekelijks, mandje, Aankopen en Afgerond
- Wekelijks terug gaat alleen met de toggle (zie Instellingen).
- Terugtikken uit de mand haalt de aankoopdag van het artikel weg, behalve als er die dag nog een andere aankoop
  van hetzelfde artikel in Aankopen staat (de ander kocht het ook).
- Mandje: per telefoon, alle winkels samen. Wat weer op de lijst staat of verwijderd is, gaat er
  vanzelf uit; verder blijft het staan tot je het leegmaakt (ook de volgende dag). De voortgang
  telt wat in het mandje ligt als gehaald.
- Afvinken maakt een aankoop (gedeeld, naam, tijd en winkel, niet wie); terugtikken haalt hem weg. Afvinken
  onder "Elders" legt níet vast dat het daar te koop is; de aankoop krijgt wel de
  winkel met een vraagteken (in Aankopen "Plus?"; veld `onzeker`).
  Aankopen bijhouden: 50, 100, 250 of 500 (standaard); lager dan het huidige aantal vraagt eerst; 0 = geen aankopen.
- Afgerond (het logboek onder Doen; in de code en het bestand `afgerond`): elke afgeronde actie (ook herhalend), naam en moment; onder de naam (zoals Doen) de datum van de actie (grijs kalendertje, de periode van toen, met de herhaling) en de eerste regel van de notitie. Zoeken ook op de notitie, met de tagkeuze bij "#". In het bewerkvenster (de velden scrollen, Opslaan blijft in beeld) de notitie te wijzigen, met Datum en Tag erboven als hij de focus heeft (zoals Actie bewerken). Meteen terugtikken (binnen 1,5 s)
  maakt geen regel; later heropenen haalt hem niet weg. Afgerond bijhouden (blok Bewaren, regel "Afgerond", zoals
  Aankopen): schakelaar en 50/100/250/500 regels (standaard 500; instelling `afgerond`); uit = geen regels meer en,
  na een vraag, alles weg. De groep Gedaan in Doen ruimt de app niet op: rechts in de kop een knop (het archiefdoosje
  van Doen, "Gedaan leegmaken"; eerst de vraag "12 acties uit Gedaan halen?" met "In Afgerond blijven de naam
  en de datum staan.", Nee | Ja; elke keer blijft in Afgerond staan) haalt alle afgeronde acties weg, voor beiden, met Ongedaan maken.
- Op of van de lijst (1.2) vergelijkt de tijd van jouw tik met de tijd van de ander: elke telefoon met zijn eigen
  klok. Loopt een klok een paar minuten voor, dan wint die zo lang; in dezelfde minuut wint jouw tik. Aanvaardbaar.
- Een record dat niet te lezen is (1.3) telt mee bij nieuwe id's en een winkel die niet te lezen is blijft bestaan
  voor de verwijzingen (artikelen houden hun plek). Komt van deze telefoon een geldige versie met dezelfde id
  (bv. terug uit Niet op de lijst), dan vervangt die het onleesbare record.
- Aankopen (Boodschappen) en Afgerond (Doen): een tik op een regel opent een paneel met de velden: Artikel of
  Actie (vrije tekst), Datum, Tijd en bij een aankoop de Winkel (keuzelijst: Huidig met "Plus?" en daaronder "Plus ·
  zeker" om het vraagteken weg te halen, Onbekend, dan Favorieten en Overige winkels; een nieuwe winkel kan hier niet; een andere winkel is altijd
  zeker). Onderin de prullenbak, Opnieuw (lijstje met een plus, zoals Doen) en Opslaan; annuleren = kruisje. Opslaan stuurt alleen wat veranderde
  (handeling logZet; de nieuwste wint). Een andere naam of dag bij een aankoop neemt de aankoopdag van het artikel
  mee (oude dag eraf, tenzij die dag nog een aankoop van dat artikel heeft; bij het artikel met de nieuwe naam erbij,
  als dat bestaat). Verwijderen (ook naar links vegen) geeft Ongedaan maken.
  Opnieuw (ook naar rechts vegen, paars met hetzelfde icoon). Bij een aankoop = "nog een keer": de regel blijft en
  het artikel met die naam gaat weer op de lijst (het vaste aantal); bestaat het niet meer, dan een nieuw eenmalig
  artikel. Bij een afgeronde actie = "nog niet klaar": de actie weer open met zijn datum (voorbij: Te laat) en de regel
  uit Afgerond; bestaat hij niet meer, dan een nieuwe actie met de notitie en datum van toen. Bij een herhalende
  (de kopie van die keer bestaat nog): terug naar die keer, zoals terugtikken onder Gedaan. Staat het al op de lijst
  of open, dan alleen een melding. Met Ongedaan maken (zet ook de regel terug).
  Zonder tijdstip (de dag zegt genoeg). Bij een aankoop grijs de winkel eronder (een
  aankoop onthoudt de winkel, optioneel veld `winkel`; oudere aankopen hebben hem niet),
  uit te zetten bij Instellingen → Weergave.
  De regels Aankopen onder Boodschappen en Afgerond onder Doen tonen ook "0". Het woord "Historie" komt in de app niet meer voor.
- Lange lijsten: Niet op de lijst, Aankopen, Afgerond, (2.4) Alle, Wekelijks en Regelmatig, en in Doen Acties en
  Gedaan tonen 50 regels (of wat "Lijsten per" zegt; een net toegevoegd artikel staat er altijd bij; een ingeklapte
  lijst wordt niet opgebouwd); onderaan "Toon meer (nog n)", een tik toont er zoveel bij; zoeken in Artikelen ook. Een ander filter, scherm of zoekterm begint weer bij 50. Zoeken gaat altijd door alles;
  in Aankopen en Afgerond telt de dagkop alle regels van die dag.
- Niet op de lijst (eenmalig): daar gedempt met "gekocht 12 okt" of "van de lijst 12 okt"; bij
  zoeken niet gedempt, wel met dat regeltje. Standaard 1 jaar; korter vraagt eerst met het aantal. Wordt
  een artikel eenmalig, dan loopt de bewaartijd vanaf die dag. Terugzetten uit Niet op de lijst stuurt het
  hele artikel mee.
- Suggestie: na minstens drie aankopen, als de gebruikelijke tussentijd voorbij is; stopt na vier keer
  die tussentijd.

- Een aankoop verwijderen haalt ook de aankoopdag bij het artikel weg, tenzij die dag nog een aankoop van dit
  artikel heeft; Ongedaan maken zet beide terug. Alleen de tijd verzet (zelfde dag): het artikel krijgt de nieuwe
  tijd mee. Eén regel "zelfde dag + zelfde naam" (`aankopenOpDag`) en de kernbouwers `bouwLogZet`/`bouwLogWeg`.
  Bewust: aankopen houden de oude naam na hernoemen; suggesties blijven op de aankoopdagen bij het artikel.
- Aankopen en Afgerond: per dag een inklapkop met het aantal; bij openen alleen vandaag open (niets vandaag: de meest
  recente dag), tijdens zoeken alles open; een naar een andere dag verzette regel houdt die dag open. Een dichte dag
  kost één regel in de 50 per keer.
- Aankoop wijzigen: de winkelkeuze gaat hoe dan ook terug naar de aankoop (ook met de terugknop); geen datum in de
  toekomst; een intussen verwijderde regel wordt gemeld. Een gewijzigde regel of hernoemde winkel komt meteen in
  beeld; zoeken vindt de nieuwe naam.
- Terugtikken uit het mandje gebruikt de aankoop zoals die nu is (dag en naam kunnen in Aankopen gewijzigd zijn).
- "nieuw" (lichtteal label): op de lijst gezet en op deze telefoon nog niet gezien; wat je hier zelf erop zette telt
  als gezien. Per telefoon, niet in het bestand.
- Suggesties: Weergave › Suggesties (per telefoon, standaard aan).
### Bewerken, terugknop en meldingen
- Eén stapel lagen (paneel, subscherm, ander tabblad dan Artikelen), elk een stap in de geschiedenis.
  Terug sluit altijd de bovenste; op Artikelen zonder lagen vraagt terug eerst "**Thuis** afsluiten?"
  (zoals Doen): de vraag zonder eigen stap, zodat nog eens terug (de terugknop van Android) de app sluit; een
  geïnstalleerde app sluit alleen op die echte terugknop. Nee en het kruisje: blijven. Ja alleen met een muis
  (laptop); op de telefoon alleen Nee. Escape (laptop) doet
  hetzelfde bij een paneel of een deelscherm (editor, Aankopen, Afgerond, Backups, Logboek). Ctrl+Enter (Cmd+Enter)
  is Opslaan in een bewerkscherm of paneel (niet in een vraag); Alt+1 t/m 5 gaat naar dat tabblad (zoals Doen), niet in een tekstveld (op een Mac typt Option+cijfer daar een teken).
- Invoervelden: lichte rand #CFCBE6, met focus fel paars. Bewust: mooier dan een donkerder rand, ook al haalt
  hij de 3:1 voor contrast niet (getest met #8A83BE, 27-11-2026).
- Met wijzigingen: terug, kruisje of tik ernaast vraagt "Wijzigingen opslaan?"; terug of het kruisje van
  die vraag = verder bewerken. Editors versturen alleen wat je zelf veranderde t.o.v. de stand bij het
  openen. Intussen verwijderd: melding met "Terugzetten met mijn wijzigingen".
- Een fout (bestaande naam, onveilige link, naam met #) is een melding bovenaan; in een paneel bovenin
  het paneel. Hij gaat weg met de editor.
- Winkel verwijderen waar artikelen liggen: eerst bevestigen met het aantal.
- Afvinken in de winkel en bij Doen: 1,5 s om een mis-tik terug te zetten. Van de lijst halen op
  Artikelen gaat meteen naar "Van de lijst gehaald" (daar tik je hem terug). Ongedaan maken (6 s) alleen waar iets uit beeld gaat
  (§5.10). Herhalen uitzetten houdt de actie open.

- Volgorde in de editors: artikel Soort (knoppen, de schermlezer hoort "Soort"), Naam, Notitie, Te koop bij, Link,
  Gekocht; actie Naam, Notitie, Wanneer, Herhalen, Link.
- Notitie (bewerkschermen en panelen, niet bij Winkel bewerken): rechts naast "Notitie" twee knoppen zonder
  achtergrond (zoals Doen), alleen zichtbaar als de notitie de focus heeft (de plek blijft, niets verspringt): Datum
  bovenaan ("03-12 " als nieuwe eerste regel, een logboekje) en Tag (een # op een nieuwe laatste regel; de tagkeuze
  komt dan op). 30 px hoog, 44 px breed (met een muis 24 px); de labelregel wordt niet hoger. De regel met de cursor
  komt in beeld, ook bij een notitie hoger dan het scherm en als het toetsenbord daarna opkomt (zoals Doen:
  cursorInBeeld); meegroeien houdt de scrollstand (vakGroei).
- Opslaan, prullenbak en de knoppen in vragen 48 px hoog, zo hoog als de invoerbalk. De prullenbak is wit met een rode rand en een rood icoon (zoals
  Doen). Knoppen rechtsboven in Actie 8 px uit elkaar.
- Koppen: icoon voor de naam (winkel, afdeling, artikel volgt de soort, actie, recept); lange naam ingekort, een tik
  op icoon of naam klapt hem open (blijft bij opnieuw tekenen, weg bij een andere winkel of afdeling).
- Gekocht in Artikel bewerken: inklapbaar met het aantal dagen; "Laatst gekocht …" met weekdag, "meestal …" paars
  op een eigen regel; open: elke dag met grijs de winkel of "niet in Aankopen" en een prullenbak. Weghalen telt bij
  Opslaan (de dag en de aankopen van die dag), met Ongedaan maken.
- Na het sluiten van een bewerkscherm staat de focus weer op de regel. Herladen voor een update: niet met een
  gewijzigd bewerkscherm open; een net afgeronde actie gaat eerst in de wachtrij.
### Doen
- Herhalen per maand/kwartaal/jaar onthoudt de oorspronkelijke dag (maanddag): "31 januari, 28 februari, 31 maart".
  Een te laat afgeronde actie op een vaste dag komt niet op vandaag; een lopende maand of kwartaal wel.
- Een afgeronde actie opnieuw intypen: een voorbije datum gaat eraf. Datum bij een vaste dag: tik op de
  datum opent de kalender van de telefoon; met een muis opent een klik de kalender ook (showPicker).
- Terug naar nu: het woord rechts in de kopregel van Wanneer (Vandaag, Deze week, Deze maand, Dit kwartaal, Dit
  jaar, naar de gekozen soort); grijs als je er al staat, blijft staan zodat niets verspringt.
- Herhalen elk half jaar (`halfjaar`, knop "½ jr"): bij een dag, maand of kwartaal ("Elk half jaar: 5 mrt en 5 sep",
  "maart en september", "kwartaal 1 en 3"). Een oudere app kent de waarde niet en slaat zo'n actie over.

### Zichtbaarheid en invoer
- Geen balk met sleutel en betaalkaart boven het toetsenbord (Chrome op Android, zoals Doen): de zoekvelden zijn
  type=search (Chrome vult zoekvelden niet automatisch in; zonder eigen opmaak of kruisje), en velden met één regel in
  de bewerkschermen zijn tekstvakken: Naam groeit mee over meer regels, Link en Hoeveelheid (en Mijn naam in
  Instellingen) blijven één regel die opzij scrollt. Enter maakt geen nieuwe regel; een geplakte regelovergang wordt
  een spatie.
- Toevoegen maakt altijd zichtbaar: buiten het filter springt Artikelen naar Op de lijst en Doen naar
  Alles; de regel springt in beeld en licht op. Iets dat er al staat, licht op. Hetzelfde voor een
  ingrediënt in een recept en een artikel of afdeling in een winkel (ook gekozen uit het lijstje).
- Na + blijft het toetsenbord open (Artikelen, Doen, afdelingen); een nieuwe winkel opent zijn pagina.
  Tijdens zoeken (gevonden): een tik op de naam zet het op de lijst, net als de naam intypen en + (stond
  het er al: het licht op; ligt het in de winkelmand: naar Boodschappen, mand open, de regel licht op); bewerken via de filters. Tijdens zoeken: een rondje laat het toetsenbord open en selecteert de zoektekst. Typen verbergt "Van
  de lijst gehaald"; een ander filter wist het.
- Tab wisselen sluit een open winkel en Backups/Logboek. Tijdens het typen blijven de filters bovenaan.
- Platte tekst: alleen bekende HTML-tags en afgesloten <!-- --> weg; losse < en > en "<jong>" blijven;
  onzichtbare en richting-tekens weg.

### Uiterlijk
- Elke knop reageert zichtbaar op indrukken (iets donkerder; kleine knoppen ook iets kleiner). Knoppen die
  even duren (Herladen, Aanmelden, Map koppelen, Nu synchroniseren, Terugzetten, Ongedaan maken van
  terugzetten) tonen na de tik een draaiend rondje en "…" en kunnen niet dubbel (`bezigKnop`).
- Inklapkoppen 41 px zoals Doen (knoppen erin 32 px, tikvlak 44 px), met 14 px rechts; pijltjes op één lijn; tekstkolom op alle tabs op 72 px.
  In elke kop staan het aantal, de knoppen en het pijltje zichtbaar even ver uit elkaar (21 px; correcties per icoon,
  omdat de iconen verschillend veel lucht hebben); de pijltjes staan recht onder elkaar. Geen id-regels voor één kop.
- Filterknoppen even breed, gemaakt met één hulpfunctie (`keuzeKnop`): een icoon met het aantal ernaast (Doen,
  Artikelen; 40 px hoog; tussen icoon en aantal per knop 6 px bij één cijfer, 4 px bij twee, 3 px bij drie; staat in
  de rij een aantal boven de 99, dan de hele rij met icoon 20 px en 2 px binnenrand (iconen in een rij even groot, knoppen
  even breed), zo past ook 999 op 320 px; de rij blijft bij schuiven staan, net als op Boodschappen
  de kop met teller, loep, winkelknop en voortgangsbalk) of met de kortste naam eronder (Instellingen 50 px, Wanneer, Herhalen, soort in Artikel
  bewerken); alleen de gekozen knop heeft een achtergrond (zijn kleur, icoon wit).
- "Winkel?" als eigen kaart; voortgangsbalk altijd, ook bij 0 van 0. Lege schermen: "Geen …".
  Een kop die het woord al noemt, toont alleen het getal. Winkelmand leegmaken: kleine turquoise knop.
- Aankopen bijhouden: eigen keuzepaneel in de stijl van de app.
- Op een breed scherm (laptop) staat de inhoud in een kolom van 612 px; de tabknoppen zijn even breed
  (de balk zelf loopt over de hele breedte), zodat ze onder de lijst staan.
- Knijpzoomen mag (telefoon en touchpad; toegankelijkheid): wie slecht ziet, vergroot. Het vergroot
  alleen het zichtbare deel (rand en tabbalk kunnen even buiten beeld vallen). Geen dubbeltik-zoom.
- Geen knop in een knop: in elke lijst (artikelen, Boodschappen, acties, winkels, recepten) is de hele
  regel tikbaar, maar alleen de naam (of het afvinkrondje) is de knop; de notitie (tags zijn daar gewone
  tekst, alleen in de band onder de titel tikbaar)
  en de link staat ernaast. Zo zijn ze voor schermlezer en toetsenbord apart te bereiken.

- Afgeronde hoeken op één plek in de CSS: knoppen en velden `--r` (6px), kaarten, lijsten en meldingen `--rk`
  (10px), het paneel van onderen 14px boven, schakelaars rond. Een kop met zijn kaart is één blok. Rijen met een
  keuzeveld of een grijs regeltje krijgen een klasse (`metmveld`, `metsub`) in plaats van `:has`.
- Tekstvakken (in een veld, in Artikel en Actie bewerken en in het paneel): één basisregel in de CSS (`:where(…)`,
  zwak, zodat `eenregel` en `groei` voorgaan); het paneel heeft altijd een paarse rand.
- Het paneel van onderen (keuzes, bewerken, het leesvenster): op een telefoon de hele breedte, op een breed scherm
  (laptop) hooguit 640 px zoals de schermen, in het midden met ronde bovenhoeken. Een greepje bovenaan; vegen aan de titelbalk gaat zoals Doen:
  omlaag volgt het je vinger (de waas wordt lichter) en sluit het voorbij een derde van de hoogte of na een snelle
  veeg, zoals het kruisje; omhoog groeit een paneel dat op zijn hoogste staat mee tot het hele scherm onder de kop,
  anders veert het een kwart mee, hooguit 16 px, en terug. De titel 21 px in de
  tekstkleur, een lijn onder de titelbalk, niet hoger dan zonder; invoervelden in de vlakkleur van de app. In donker een
  sterkere waas (zwart 60%), het paneel een tint lichter (ook de velden en het leesvenster), een lila lijn langs de
  bovenrand en een schaduw. De CSS van het paneel staat bij elkaar.
- Kleuren: in de CSS als variabelen, in het script in één tabel `KL` met dezelfde namen (kerntest).
- "Winkel?" en "Afdeling?" grijs, als kop en als keuze (de klappijl donker); kiezen = zo laten.
- Tekst nergens kleiner dan 17 px, ook op 320 px breed.
- Smal scherm of grote systeemletter: de kop "Actie" alleen als hij past (anders alleen het icoon); "Naam op deze
  telefoon" wordt "Mijn naam" (`pasLabel`, lange tekst in `data-lang`). Eén manier van meten voor alles wat lang of
  kort kan (`pasOf`): eerst lang, na het tekenen in één keer meten, bij een andere breedte opnieuw (na 150 ms).
- `color-scheme: only light` (in donker `dark`, alleen via de eigen instelling): automatisch donker in de browser kleurt
  de app niet om.
- App-icoon met licht afgeronde hoeken; voor Android aparte maskable iconen met rechte hoeken.
### Opbouw van de code (uitbreiden)
- Formaat: alleen het huidige wordt gelezen; een optioneel veld erbij is geen nieuw formaat (§3).
- Velden: één tabel `SCHEMA` (§3); alle records plat.
- Handelingen: `HANDELINGEN` zegt per soort welke velden een id bevatten (`ids`, `nieuweId`).
- Kerntests: alles wat de kern bovenin definieert is vanzelf bereikbaar (geen handlijst).
- Handeling-bouwers in de kern: `bouwOpDeLijst`, `bouwVanDeLijst`, `bouwWeerOpDeLijst`, `bouwDezeKeerTerug`,
  `bouwAantalHoeveel`, `bouwAantalDezeKeer`, `bouwVerpErbij`, `bouwAfvinken`, `bouwTerugUitMand`, `bouwWekelijks`, `bouwAfronden`, `bouwTerugGedaan`, `bouwLogZet`,
  `bouwLogWeg` (en `voorBewaren`/`voorTerug`): puur, met
  kerntests en mutaties; de UI kiest wanneer en doet het lokale (mandje, Van de lijst gehaald, Ongedaan maken).
- Klok van de kern op één plek (`kernKlok`); verder krijgt de kern de tijd mee, en instellingen per telefoon (Volgende
  week vanaf) als invoer.
- Lengte: geen functie langer dan 50 regels en geen regel langer dan 160 tekens (kerntests; behalve de CSP en een
  data-URI); een groot scherm is een korte functie die kleine aanroept.
- Panelen: één opbouw (`paneelBasis`: kop met titel en kruisje, sluiten met een tik ernaast) voor leesvenster,
  keuzelijst, bewerkpaneel en backup.
- Levenscyclus: één luisteraar voor naar de achtergrond en terug in beeld (`naarAchtergrond`, `terugInBeeld`) en alle
  vaste timers in het blok levenscyclus (kerntest).
- Synchroniseren: de toestand in drie delen naar levensduur: `sync` (de rondes), `syncSessie` (eenmalig zolang de app
  open is), `syncKeuze` (wat je koos en wat geldt tot het volgende geval). De besluiten na ophalen en na de ronde
  zijn losse kernfuncties (`besluitNaOphalen`, `besluitNaRonde`).
- Toestand: alle globale variabelen en toestandsobjecten staan in een overzicht bovenin het script, per onderdeel
  (`artikelBewerk`, `actieBewerk`, `boodschappenStand`, `boodschappenZoek`, `winkelsStand`, `receptStand`,
  `deelscherm`, …).
- Meldingen hebben een vaste naam in de tabel `M`; een tijdelijke melding (`meldingTijdelijk`) haalt alleen zichzelf weg.
- Ongedaan maken: `omkeren(hs)` op het moment van de wijziging; één `ongedaanMelding`.
- Per telefoon: `KEUZES`. Gedeelde instellingen: `INSTELLINGEN` en `instelling()`.
- Editors: gedeelde `naamFout`, `linkVanInvoer`, `foutMelding`; de editors zelf blijven apart.
- Schermbouwstenen: `bevestigPaneel`, `klapbareKop` (elke kop die open en dicht gaat: kopbalken,
  afdelingen, Elders en Winkelmand; met of zonder knop erin), `sluitMelding`;
  elke inklapkop heeft één vorm: een vlak (`klapkop`; een tik klapt) met het pijltje als eigen knop (`klapPijl`,
  `klappijl`), ook de keuzelijsten en Op de lijst; een knop erbij komt gewoon in de kop (`knopInKop`);
  alle iconen in één blok.
- Deelschermen (artikel- en actie-editor, Aankopen, Afgerond, Backups, Logboek): `deelOpen(el, balk)`
  en `deelDicht()`. Ze openen in één laag (`#deel`) boven het tabblad waar je bent; dat tabblad blijft
  staan, dus bij sluiten zijn open afdelingen en scrollpositie er nog. Een editor kan zo vanaf elk
  tabblad openen. Met een deelscherm open tekent alleen dat; het tabblad tekent bij sluiten.
- Opslag: alles met de gedeelde map via `OPSLAG` (`ONEDRIVE`; ook "wie is er bezig"): koppel, ophalen, schrijven
  (met voorwaarde), maken (alleen als nieuw), vervangen, lijst, inhoud, inhoudOpNaam, weg. `ONEDRIVE` komt alleen in
  zijn eigen object voor (kerntest): de rest van de app en de tests kennen de dienst niet. Een andere dienst dan
  OneDrive is niet gepland. Geen verbinding is
  een kenmerk van de fout (`geenVerbinding`). `nieuweKopie` maakt de kopie.
- Tests: kern (`thuis-tests.cjs`), schermen (`thuis-dom.cjs`, ook netwerkfouten: vastgelopen download, upload
  gelukt maar antwoord kwijt), opmaak en SW (Chrome), mutaties (`mutaties.py`) en prestaties
  (`test-prestaties.py`: 2000 artikelen, 4x tragere processor, grenzen ±2,5x de gemeten stand). Schermtests in benoemde delen (`DEEL=…`; elk deel heet `<nummer> <scherm>: …`, het nummer is uniek) met een testklok (`test-klok.cjs`): timers en Date van de
  vensters lopen op testtijd, wachten schuift die klok op (een volledige run ±55 s; `KLOK=echt` wacht echt). Alle
  testsoorten draaien op dezelfde vaste testdatum (`TEST_DATUM`, ook Playwright via `testklok.py`). Testgegevens in een korte
  regelopmaak met namen (`test-hulp.cjs`, heen en terug naar thuis.json, ook recepten).
  `mutaties.py` sloopt de kern (en met `dom:<deel>` het scherm) en elke mutatie moet een gerichte controle rood maken;
  een vastgelopen test telt niet (dat kan een andere oorzaak hebben). Elke mutatie
  noemt haar functie en een kort stuk dat daarin precies één keer staat (witruimte mag anders zijn: een regel op een
  andere plek afgebroken); `--controleer` draait niets, maar kijkt of elke mutatie aangrijpt, niet dubbel is, haar testdeel
  bestaat en geldige JavaScript oplevert. `test-delen-los.py` draait elk deel van de
  schermtests los: een deel mag niet leunen op wat ervoor draait. Een deel is hooguit 250 regels (kerntest), behalve
  `basis`: dat is één doorlopend scenario. De opmaaktest (`test-opmaak.py`) heeft ook benoemde delen (`DEEL=<naam>`; de lijst
  staat bovenin), elk los te draaien; het deel staat in elke FOUT-regel. Nieuwe en gewijzigde testregels breken af zoals in de app (±160 tekens);
  oude lange regels blijven tot ze toch al veranderen.
- Bewakers in de kerntests: het hele script is geldige JavaScript; geen ongebruikte of dubbele namen; meldingen
  alleen in `M`; kleuren alleen in `KL` (gelijk aan de CSS), en in de CSS alleen als rol (variabele), behalve wit; opzoeken op naam
  of id via de opzoektabellen (`artikelOpNaam`, `actieOpNaam`, `artikelOpId`, `actieOpId`, `receptOpId`, `winkelOpId`);
  "zelfde dag + naam" alleen in `aankopenOpDag`; keuzeknoppen alleen via `keuzeKnop`; geen datummarkeringen in
  commentaar of hier; het overzicht bovenin het script (koppen en toestand) klopt; elk scherm heet in de code zoals
  zijn tabblad (`scherm-artikelen`/`tekenArtikelen`, …); overgangscode staat in de lijst hieronder.
  Elk tabblad kijkt zelf of het in beeld is. Verder: de rechtzetlijst klopt met het schema (twee kanten op); elke id die het script
  opvraagt staat letterlijk in het bestand; geen ongebruikte id in de opmaak; een schermtestdeel is hooguit 250
  regels en elk deelnummer komt één keer voor.
  Vuistregel: een bewaker alleen voor wat nieuwe code makkelijk opnieuw breekt (meldingen, kleuren, opzoektabellen,
  toestand, ids), niet om een afgeronde opknapbeurt vast te pinnen door een oude tekstvorm te verbieden: zo'n bewaker
  is makkelijk te omzeilen en zegt niets over gedrag. Gedrag hoort in de kern-, scherm- en opmaaktests.
  Afspraken zonder bewaker (een opknapbeurt die af is): regels uit een geheugen via `uitGeheugen`, meegroeien en
  Enter via `vakGroei` en `bijEnter`, het lijstje boven de balk via `lijstje`, of een tabblad in beeld is via
  `tabInBeeld`/`tabNu`, de hoeveelheid via `hoeveelDelen`/`invoerUitlezen`, het pijltje van een keuzeveld via de CSS.
- Service worker volgens conventies.md §3: voorvoegsel afgeleid uit CACHE_NAME, oude caches op nummer,
  een fout antwoord bij de installatie wordt afgebroken (body.cancel: de verbinding komt meteen vrij, ook als de server
  traag is); de inhoud bij de installatie heeft een grens per stuk (traag maar levend mag, 10 s niets = afbreken, dan
  geen eeuwig hangende installatie); alle iconen uit het manifest in de cache;
  registreren bij `isSecureContext` (https of lokaal). Tests: `test-sw-*.py`, gelijk aan de andere apps.
- Commentaar in de code legt uit waarom, zonder verwijzingen naar reviewpunten; ook testnamen noemen geen reviewpunten (kerntest).
- Release: `release.py klaarzetten` zet in vaste volgorde scripthash, kerntests, stempel (vandaag in hex met het
  volgende nummer van die dag), cacheversie en check_app; commit en push blijven een losse stap; `release.py zip`
  maakt daarna de zip uit wat gepusht is. Eén werkkopie, met git op de stand van GitHub.

### Bewust niet
- Seconden in de aankooptijd.
- Een verloren antwoord bij exact gelijktijdig dezelfde wijziging (zeldzaam, één artikel).
- Eigenaren of "wie" bij artikelen, acties en handelingen: alleen datum en tijd . De
  naam van de telefoon staat alleen in het tijdelijke bezig-bestandje.
- "Gekocht vandaag" in plaats van de winkelmand: de mand wordt niet vanzelf leeg (een deel
  vrijdag, de rest zaterdag), dus "vandaag" past niet; de winkelmand blijft.
- Radiogroepen en een listbox met pijltjesbediening: keuzerijen zijn gewone knoppen met `aria-pressed`, het lijstje
  boven de balk een groep knoppen (de rollen beloofden pijltjestoetsen die er niet waren).
- Browsers zonder `:has` (iOS 15.0–15.3): beide telefoons draaien Android met Edge of Chrome; zonder `:has` is
  alleen een kop zonder kaart eronder niet helemaal rond.

### Geen browsermenu
Alleen de menu's van de app: met een muis (laptop, `(hover: hover) and (pointer: fine)`) houdt de app het menu van de
browser overal tegen, ook in een tekstvak (plakken met Ctrl+V); op de telefoon blijft lang drukken in een tekstvak
werken (plakken, selecteren), elders niet. De rechtsklik op een rij (de notitie) en lang drukken blijven, zoals in Doen.

### Overgangscode
Een overgang voor een oudere versie (handelingen uit een wachtrij, een oude opslagvorm) krijgt in het commentaar het
kenmerk `overgang <naam>:` en staat hier met wanneer hij weg kan; de kerntest houdt deze lijst en de code gelijk. Een
backup van vóór de huidige bestandsvorm is niet meer terug te zetten ("onbekend formaat").

Nu geen (datumtijd, oudeVelden en hoeveelerbij zijn weg sinds beide telefoons bijgewerkt zijn).

### Eén bestand
De app blijft één bestand `thuis.html`, ook de kern. Een aparte `thuis-kern.js` zou het knippen in de tests en een deel
van de hash-stap schelen, maar moet dan ook in de cache van de service worker, en bij een update kan een telefoon even
een oude kern met een nieuwe pagina hebben (gemengde versies). Vindbaarheid: het overzicht bovenin het script noemt de
koppen in volgorde (kerntest), en elk scherm heet in de code zoals zijn tabblad (kerntest).


## 7b. Veiligheid

- Geen code van anderen (geen bibliotheken, CDN, analytics). Gegevens alleen via
  `textContent` in de pagina, nooit als HTML.
- Content-Security-Policy in de pagina: alleen eigen bestanden; verbindingen
  alleen met Microsoft (aanmelden, Graph, OneDrive-downloads). Geen verwijzer.
- Script-hash: `script-src 'self' 'sha256-…'` (de vaste vorm van conventies.md) in plaats van `'unsafe-inline'`: alleen het eigen
  script draait; ingesmokkelde code (een `<script>` of `onerror="…"` die door een fout als HTML in de pagina komt) niet.
  Tweede slot achter textContent, omdat het token toegang geeft tot heel OneDrive. `update_cache_version.py` rekent
  de hash bij elke versie uit (los: `--alleen-hash`); `check_app.py` weigert een verkeerde (anders doet de app niets).
  Geen `onclick="…"` in de HTML (alles met addEventListener). Beschermt niet tegen een lek in een andere app op
  hetzelfde webadres (die kan de opslag lezen); bewust geaccepteerd, 2FA op GitHub staat aan.
- Rechten: `Files.ReadWrite.All` blijft, bewust: nodig voor de gedeelde map
  van de ander. De map wordt alleen gedeeld met specifieke personen, niet met
  "iedereen met de koppeling".
- Bekend risico: de vier apps delen het domein mv-systems-apps.github.io en dus
  de opslag in de browser. Later een eigen subdomein per app. Tot dan: CSP in
  alle apps en geen code van anderen; tweestapsverificatie op GitHub.
- Links (artikelen, winkels, recepten, acties) alleen met `https://`, bij opslaan én bij tonen.
- Telefoon kwijt: in het Microsoft-account "Overal afmelden" (account.microsoft.com › Beveiliging). Dat maakt het
  vernieuwtoken op de telefoon ongeldig; de app kan daarna niet meer bij OneDrive. Afmelden in de app wist alleen de
  aanmelding op de telefoon, niet die bij Microsoft (bewust: geen extra omleiding).
- Niet in een frame van een andere site: het eerste script verbergt dan de pagina (frame-ancestors werkt niet in een
  meta-CSP). `index.html` stuurt alleen door en draait geen enkel script (`script-src 'none'`).
- Koppelen: de app noemt van wie de map is (als dat niet jij bent) en waarschuwt bij een koppeling waarmee iedereen de
  map kan wijzigen.
- Wat uit thuis.json komt: onzichtbare tekens en richtingstekens gaan uit namen (rechtzetten, wordt teruggeschreven);
  een bestand groter dan 5 MB wordt niet gedownload; een kapotte naam in het logboek hooguit 80 tekens. Onbekende
  velden, ook `__proto__`, blijven als eigen veld bewaard (`metExtra`).
- CSV: een cel die met = + - @ of een tab begint, krijgt een ' ervoor (een spreadsheet rekent hem anders uit).
- connect-src noemt ook de downloadhosts van OneDrive (1drv.com, sharepoint.com, livefilestore.com,
  microsoftpersonalcontent.com); die kunnen pas weg als vaststaat welke host de downloadlink echt gebruikt.

## 8. Bewuste afwijkingen van conventies.md

- Gegevens gaan naar de eigen OneDrive: netwerk en aanmelden.
- De app voegt wijzigingen van twee personen samen (events doet dat bewust
  niet).
- Lokaal eerst met een wachtrij, in plaats van "de tabel is het bestand".
- Toevoegen op een bestaande naam zet het bestaande artikel op de lijst, of
  heropent een afgeronde actie (events ontdubbelt bewust niet).
- Een soorticoon per rij.
- ISO-datums in plaats van de D-sleutel: geen andere app leest dit bestand.
- Drie accentkleuren met een kleurverloop in plaats van één kleur per app.
- Afgeronde hoeken (6px knoppen en velden, 10px kaarten); de andere apps hebben rechte hoeken.
- Meldingen met Ongedaan maken verdwijnen na 6 s vanzelf (met aftelbalkje en een
  vinkje om meteen te sluiten); alle andere meldingen blijven tot je ze wegtikt.
- Het versiestempel mag een script zetten (conventies §1: met de hand): `release.py klaarzetten` zet het in vaste
  volgorde met de scripthash, kerntests, cacheversie en check_app, zodat het niet vergeten wordt; je ziet het stempel
  in de samenvatting voordat je commit. `update_cache_version.py` raakt het stempel niet.

Opslag en de meldingen met Ongedaan maken staan ook in conventies.md §4. De reset wist ook token, wachtrij, de laatste
winkel en de koppeling met de map.

## 9. Performance

- Eén keer parsen naar een Map op genormaliseerde naam; zoeken op de vooraf berekende zoekvorm (normNaam/zoekVorm per
  naam onthouden), één keer per toets; acties één keer per wijziging berekenen.
- Regels uit een geheugen: Artikelen (`rijGeheugen`), Doen (`actieGeheugen`) en Boodschappen (`wrijGeheugen`); een
  regel wordt alleen opnieuw gemaakt als zijn sleutel veranderde (`recordSleutel` plus wat het scherm erbij toont).
  Alleen de gefilterde, zichtbare lijst tekenen; Doen › Alles, Artikelen en Aankopen per 50; regels buiten beeld
  worden niet opgemaakt (`content-visibility:auto`). Tijdens het verslepen van een afdeling niet tekenen.
- Een ronde zonder verandering (zelfde eTag) rekent en tekent niets; na een eigen ronde zonder iets van de ander niet
  opnieuw inlezen. Gewijzigd = anders dan de gelezen tekst (niet het gelezen model nog eens schrijven).
- Het interval voor suggesties alleen herberekenen bij een nieuwe aankoop (per dag onthouden).
- Netwerk: schrijfacties bundelen; een ronde vraagt alleen id, eTag, tijd en downloadlink op (`$select`), de inhoud
  alleen als de eTag anders is. De tijdsgrens geldt ook voor het lezen van de inhoud: bij downloaden per stuk
  (10 s zonder nieuwe bytes = afbreken; een trage maar levende verbinding komt er wel), uploaden krijgt 10 s plus 1 s
  per 5 kB. Afgebroken door de grens = "Trage verbinding" (niet offline), opnieuw na de wachttijd; geen verbinding =
  offline. De naam bij Microsoft hooguit eens per week (en na opnieuw aanmelden). Het aantal backups bij
  Instellingen is onthouden van de laatste keer dat de lijst toch al werd opgehaald.
- Opruimen en aankopen beperken gebeuren ook op de telefoon (bouwModel, zelfde regels en klokcontrole): korter
  bewaren is meteen te zien, ook offline.
- Gemeten (Chrome, 4× trager ≈ middenklasse telefoon; `test-prestaties.py`, dat ook Boodschappen opnieuw tekenen, een
  actie afronden en typen met een hoeveelheid meet): 300 artikelen: bestand 147 KB, ±50 ms per tik, Alle 109 ms.
  2000 artikelen: handelen ±50 ms, van tik tot scherm (Event Timing: wachten, verwerken en tekenen) bij
  afvinken ±140 ms en bij typen ±70 ms per toets, Artikelen ±50–140 ms per filter, sync-ronde ±130 ms (lezen +
  schrijven). De test faalt boven ruim 2,5× die stand.
- In Winkels hebben de regels een eigen geheugen (een regel kan niet op twee plekken tegelijk staan): `aanbodGeheugen`
  voor een winkel zonder afdelingen, een afdeling en de zoektreffers; `zonderGeheugen` voor Afdeling? (met het
  afdelingsicoon, dat de open winkel pas bij de tik opzoekt). Een regel die nog in beeld is, wordt nooit hergebruikt.
- Bewust zo gelaten: afgeleid() bouwt de lijsten helemaal opnieuw (±30 ms bij 2000 artikelen op een middenklasse
  telefoon) en zoekOpNaam is lineair (alleen bij nieuw/terug).
- Boodschappen, "Welke winkel?": Huidig, Nodig, dan een groep Favorieten (eigen volgorde, wat niet al nodig is; open
  als bij een favoriet iets te halen is of nergens iets, anders ingeklapt), dan ingeklapt Ook te koop bij en Overige winkels. Is er bij de gekozen winkel niets (meer) te halen en de mand leeg,
  dan vergeet de app de keuze (niet als je hem net koos).
- Vangnet bij het opstarten (klein script in de kop): een fout of een geblokkeerd script wordt onthouden en komt bij de
  volgende start in het Logboek ("Opstarten ging mis: …"); komt het grote script niet binnen 4 s op gang, dan een knop
  Opnieuw laden in plaats van een wit scherm.
