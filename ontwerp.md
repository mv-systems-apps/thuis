# thuis — ontwerp

Vierde app naast golf-score, trends en events. Boodschappen en acties voor twee
personen (een stel), elk op een eigen Android-telefoon (Edge of Chrome,
als PWA op het beginscherm). Vervangt Microsoft To Do.

Status (03-12-2026): in gebruik, versie 1352953-003. Dit document beschrijft
het ontwerp zoals het gebouwd is; §7a de bewuste keuzes uit de reviews.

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
  tegelijk de wachtrij versturen.
- Bij elke opslag van kopie of wachtrij verandert een klein kenmerk (`stand`).
  Komt een venster in beeld en is de stand anders, dan leest het kopie en
  wachtrij opnieuw: zo schrijft het geen oude wachtrij over die van het andere
  venster heen. Normaal is dat één kleine leesactie.

### 2.3 OneDrive
- **Aanmelden:** een eigen, kleine PKCE-flow tegen Microsoft (geen MSAL), met
  een app-registratie voor persoonlijke accounts. Redirect-URI is de GitHub
  Pages-URL. Scope: zie hieronder.
- **Grens van 24 uur:** een webapp mag een aanmelding maar 24 uur vernieuwen.
  Daarom meldt de app bij het openen opnieuw aan als die grens nadert en er
  netwerk is (5.1: ouder dan 20 uur, alleen bij het starten en als er niets openstaat: stil heen en weer naar
  Microsoft met prompt=none, zonder vragen; alleen als Microsoft binnen 3 s bereikbaar is en hooguit eens per half uur,
  zodat wifi met een inlogpagina of een dode verbinding de app niet steeds wegstuurt). Lukt dat niet (ook bij Microsoft afgemeld), dan geen foutmelding maar
  de gewone melding, en die dag niet nog eens stil. Geen iframe: dat vraagt een andere CSP dan de conventies.
  Verlopen is nooit een blokkade: er verschijnt een rustige balk "Opnieuw
  aanmelden" en de wachtrij wacht.
- **De gedeelde map:** één van beiden maakt de map `thuis` en in de app een deellink.
  De ander opent die link één keer; haar app zet hem om via
  `GET /shares/u!{base64url}/driveItem` naar driveId en itemId en bewaart die
  lokaal. Daarna altijd `/drives/{driveId}/items/{id}`. (`sharedWithMe` werkt
  sinds november 2026 niet meer.) Geeft het bestand 403 of 404, dan kijkt de
  app of de map zelf nog bereikbaar is. Zo niet: "Geen toegang meer tot de
  gedeelde map" met "Andere map koppelen" (Instellingen, deellinkvak); de lijst
  op de telefoon blijft staan. Is de map er wel en het bestand niet: de melding
  dat het bestand weg is, met terugzetten vanaf deze telefoon.
- **Lezen:** eerst het item (eTag, lastModifiedDateTime en de downloadUrl). Pas
  bij een andere eTag wordt de inhoud gedownload. Is het bestand gelijk, de
  wachtrij leeg en de dag dezelfde, dan wordt
  de ronde overgeslagen.
- **Scope:** `Files.ReadWrite.All offline_access User.Read` (User.Read voor de
  voornaam bij "… is ook bezig" als er geen naam op de telefoon is ingesteld).
- **Schrijven:** `PUT …/content` met `If-Match: <eTag>`. Bij 412 opnieuw
  lezen, de wachtrij opnieuw toepassen en opnieuw schrijven.
- **Verversen:** op het tabblad Boodschappen elke 30 s, elders elke 3 minuten, en bij
  openen of terugkeren uit de achtergrond. Alleen als de app in beeld is.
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

Eén bestand `thuis.json` in de gedeelde map, plus dagbackups
(`thuis_backup_JJJJMMDD.json`), `thuis_voor_terugzetten.json` en `thuis_van_deze_telefoon.json` (de lijst van
een telefoon toen `thuis.json` opnieuw was aangemaakt; beide staan in Backups onder Overig). Niet bedoeld
om met de hand te bewerken.

- UTF-8, geldige JSON, en de opbouw hieronder. Klopt een van die drie niet,
  dan leest de app het bestand niet en schrijft hij er nooit in; hij werkt
  verder op de laatste goede kopie op de telefoon, met een melding. Een BOM
  wordt bij het lezen genegeerd en nooit geschreven (RFC 8259); hij verdwijnt
  bij de volgende wijziging, net als in de andere apps.
- `versie`: datum en tijd van de laatste formaatwijziging in hex, zoals het
  versiestempel (`1352908-008` = 28-11-2026 00:08: aankoopdatums met tijd en een week als periode bij een
  actie, niets om te zetten, een oudere app kan het niet lezen; daarvoor `1352906-59D` = 26-11-2026 14:37, een
  ingrediënt kan een notitie hebben, niets om te zetten; daarvoor `1352906-203` = 26-11-2026 05:15, lijstaantal erbij en recepten met eigen
  ingrediënten: de omzetting maakt van "artikel-id → aantal" een ingrediënt met dezelfde id, de naam van
  het artikel en het aantal; daarvoor `1352905-7DA`, recepten, en `1352902-459`). Nieuwer dan de app kent:
  niets schrijven, melding om bij te werken. Ontbrekend: niet lezen. Ouder: stap
  voor stap omzetten met de tabel `MIGRATIES` in de kern (ook bij een backup);
  ontbreekt een stap, dan niet lezen. Regel: een optioneel veld erbij is géén
  nieuw formaat (onbekende velden blijven bewaard). `FORMAAT` gaat alleen omhoog
  bij een andere opbouw, en dan komt er een omzetting bij.
- **Velden: één tabel.** `SCHEMA` in de kern zegt per soort welke velden er zijn,
  hun type (`VELDTYPEN`: lezen, schrijven, vergelijken), of ze met `zet` mogen
  veranderen (met controle) en wat er gebeurt als jullie ze allebei veranderden
  (`samen`: melden, lijst, nieuwste, stil). Lezen, schrijven, `zet` en het geheugen
  van de lijstregels (`recordSleutel`) volgen die tabel. Een nieuw veld: één regel
  in `SCHEMA`; daarna alleen nog tonen (artikelLijst/actieLijst, de regel) en
  bewerken (de editor). Alle records zijn plat (ook acties: geen apart bakje).
  Na een update met een nieuw formaat blijft de oude kopie op de telefoon (hij wordt bij het
  lezen omgezet), met het mandje en de keuzes: de lijst staat er meteen, ook offline. Alleen een
  kopie die de app niet kan lezen gaat weg, en dan ook het mandje en de keuzes. De wachtrij blijft
  altijd: die wordt alsnog verstuurd en elke handeling gecontroleerd; wat niet meer past, vervalt
  met de gewone melding.
- **Vaste id's.** Winkels, afdelingen, artikelen en acties hebben een id van
  vijf willekeurige tekens (kleine letters en cijfers zonder 0 o 1 l i; via
  `crypto.getRandomValues`, uniek binnen het bestand). De naam is een gewoon
  veld: hernoemen verandert alleen de naam, verwijzingen blijven kloppen. Er
  is geen hernoem-spoor meer.
- Afdelingen horen bij één winkel, als lijst op volgorde (de route).
- De app schrijft één record per regel, op naam; wat leeg is, staat er niet.
  Onbekende delen en velden blijven bewaard (een oudere app op de andere
  telefoon gooit niets weg). Namen mogen elk teken bevatten.
- Onschuldige afwijkingen zet de app stil recht en logt ze (Instellingen →
  Logboek): een plek in een verwijderde winkel valt weg, een verwijderde
  afdeling wordt "onbekend".

```json
{
"versie": "1352908-008",
"instellingen": {
 "archief": {"bewaren":"1m"}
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
| `instellingen` | (een oud `wekelijks`: `dag`, `tijd`, `teruggezet`, `auto` van vóór 1352908 wordt genegeerd en verdwijnt bij de volgende wijziging); `archief`: `bewaren` (1w, 1m, 3m, 6m (sinds 1352908), 1j); `aankopen`: `bewaren` ("0" t/m "1000"); `historie`: `bewaren` (1w, 1m, 3m, 6m, 1j); `opruimen`: `tot` (na terugzetten) |
| `winkels` | `naam`; `afdelingen`: lijst van `{id, naam}` in de route |
| `artikelen` | `naam`; `soort` (eenmalig, wekelijks, regelmatig); `aantal` ("2" t/m "99"; zonder = 1, blijft staan na het kopen); `notitie` (vrije tekst, mag meer regels hebben (\n), blijft staan); `link` (alleen https, zonder naam of wachtwoord, met een echte domeinnaam; getoond als het domein met ↗); `ligt` (winkel-id → afdeling-id; `""` = te koop daar, afdeling onbekend; geen `ligt` = nog nergens vastgelegd, staat in elke winkel bovenaan); `op` (sinds wanneer op de lijst); `opdoor` vervallen (29 nov: wordt genegeerd en bij de eerste echte wijziging weggelaten); `weg` (dag dat een eenmalig artikel van de lijst ging, voor wat nooit gekocht is); `gekocht` (laatste zes aankoopdagen, sinds 1352908-008 met tijd: "2026-11-28T10:15"; oude zonder tijd blijven geldig; één per dag); `voor` (recept-id → { `naam`, `aantal` }: waarvoor het extra op de lijst staat; de receptregel toont de huidige naam van het recept; de naam wordt onthouden (bij verwijderen de laatste), zodat de receptregel klopt als het recept weg is; van de lijst of afgevinkt = leeg); `opvoor` ("1" = staat alleen voor recepten op de lijst, het eigen aantal telt dan niet); `wegtijd` (tijdstip dat een eenmalig artikel van de lijst ging, door kopen of weghalen; alleen voor de volgorde van het archief, niet getoond; zet de kern zelf); `opvraag` ("1" = eenmalig, zelf op de lijst, maar de recepten veranderden: het aantal is "?"; van de lijst = leeg; een oudere app laat het staan); `opaantal` (lijstaantal "1" t/m "99", alleen deze keer; leeg = het vaste aantal; van de lijst = leeg) |
| `recepten` | `naam`, `notitie` (met #tags), `link`, `ingredienten` (id → { `naam`, `aantal` "1" t/m "99" }): eigen ingrediënten, los van de artikelen (een kladblok); aanvinken zet het artikel met dezelfde naam op de lijst |
| `acties` | `naam`, `datum` (dag "2026-11-28", week "2026-W49" (ISO), maand "2026-12", kwartaal "2026-K4", jaar "2026"), `herhaal` (week, maand, kwartaal, jaar; bij een week alleen week), `maanddag`, `notitie`, `link`, `klaar`, `vast` en `ster` ("1" of weg; 29 nov). Geen eigenaar of wie: ook niet in de handelingen |
| `aankopen` | per id `naam`, `tijd`, optioneel `winkel` (winkel-id) en `onzeker` ("1": afgevinkt onder Elders); niet wie |
| `historie` | per id `naam`, `tijd` (actie afgerond; niet wie) |
| `verwerkt` | per telefoon (de vaste id, `telId`) de `hid` van de laatste handeling die in het bestand staat (1 dec; optioneel deel, een oudere app laat het staan). Komt dezelfde wachtrij nog eens (antwoord op een upload kwijt), dan slaat de kern over wat er al in staat (`alVerwerkt`) |

Datums: dag `2026-11-19`, maand `2026-12`, kwartaal `2027-K1`, jaar `2027`;
tijdstippen `2026-11-21T10:12` in lokale tijd (Europe/Amsterdam).
Op het scherm staat overal (lijsten, paneel, kiezer, laatst gekocht, archief, Aankopen,
backups, logboek) het jaartal alleen als het niet dit jaar is.

Opruimen door de app: afgeronde acties na de ingestelde tijd (instelling historie, standaard 3 maanden); Gedaan
en aankopen boven het ingestelde aantal (instellingen gedaan en aankopen); eenmalige artikelen in
het archief (niet op de lijst) die de ingestelde tijd niet gekocht zijn
(`instellingen.archief.bewaren`: `1w`, `1m`, `3m`, `6m`, `1j` standaard; de laatste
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
    (review 1.2) als jij iets van de lijst haalde (ook afvinken) dat de ander er ná jouw tik weer op zette: dan wint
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
    (grootste aantal); tegelijk toegevoegd wordt al bij toepassen samengevoegd.
- **Iets wat niet meer bestaat:** de handeling vervalt, met een melding. Een
  verwijderd artikel komt dus niet ongemerkt terug. Een naam die al bestaat
  (hernoemen) vervalt ook.
- **Twee keer hetzelfde aangemaakt** (jullie voegen offline allebei "Melk"
  toe, of dezelfde afdeling): de tweede gaat op in de eerste. De telefoon die
  dat merkt, zet in zijn wachtrij, mandje, favorieten en gekozen winkel de
  nieuwe id om naar de bestaande.
- **Verwijderen** gebeurt meteen, via de wachtrij. "Ongedaan maken" (6 s, met een aftellend balkje in de knop; zolang
  de melding staat) zet het terug met dezelfde id, inclusief de plekken van de
  artikelen.
  De melding valt op: paars verloop met witte tekst, een witte knop en een lichte schaduw
  (dezelfde kleuren als de winkelkop).
- **Volgorde van afdelingen:** wat de ander intussen toevoegde, komt achteraan;
  wat hij weghaalde, blijft weg.
- Acties (Doen): een afgeronde actie opnieuw intypen heropent hem (zonder een datum die al voorbij is);
  ook "Opnieuw" in Gedaan.

## 5. Schermen

Layout volgens de conventies: vaste kop, scrollend midden, vaste tabbalk. De
kop heeft een kleurverloop van kobalt naar paars, met rechts het sync-wolkje.
Tabbalk met alleen iconen, vijf tabbladen: **Winkels** (winkelpui),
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
"Waar ligt dit?"; turquoise voor "Winkelmand leegmaken", 36 px). Een lange naam loopt door naar een volgende regel.

### 5.1 Artikelen (tabblad; in de code scherm-boodschappen)
- Invoervak "Zoeken of toevoegen" (placeholder "Artikel"). Links een
  vergrootglas (de soort van een nieuw artikel volgt het filter; dezelfde lichte achtergrond als bij Winkels
  en Doen); rechts een +. Typen zoekt in alle artikelen ("Gevonden"). Een + op een bestaand artikel zet dat
  op de lijst; ligt het in de winkelmand, dan gaan + en Enter (net als een tik) naar de mand. Staat er een
  zoekteken vooraan (Artikelen: /, # en @; in een recept, Doen, Winkels: #), dan is + grijs en uit. Gevonden
  artikelen tonen grijs "in de winkelmand" (deze telefoon) of "gekocht vandaag"
  (gedeelde aankopen, alle soorten), anders bij het archief "gekocht …"/"van de lijst …".
- Tijdens het typen verdwijnen de onderbalken, zodat er ruimte is voor de
  resultaten. De treffers staan bovenaan (onder de filters), ook als het er weinig zijn.
- Filterknoppen (icoon + aantal): Op de lijst, Eenmalig, Wekelijks,
  Regelmatig, Recepten (kookpan; telt recepten). Eenmalig toont (en telt) alleen wat op de
  lijst staat; gekocht of van de lijst gehaald gaat een eenmalig artikel naar
  het "Archief" eronder (grijs, met "gekocht 19 nov" (met een grijs klokje) of "van de lijst 14 jul"; de + zet het terug).
  Het archief is er om eenmalige dingen snel terug te vinden zonder ze opnieuw te typen; de bewaartijd
  ruimt ze op. Het laatst gekochte of weggehaalde staat bovenaan (op tijdstip: `wegtijd`, ook van de
  andere telefoon; niet getoond). Open of dicht onthoudt de telefoon (de eerste keer open). Weghalen in
  Eenmalig werkt zoals op Op de lijst: het blijft even bovenaan onder "Van de lijst gehaald" (het laatste
  bovenaan, een tik zet het terug) en staat dan niet nog eens in het archief. Zoeken vindt ook het archief.
  Nog een tik op het gekozen vakje zet het uit: "Alle artikelen" (alles behalve
  het archief, dat eronder staat; een nieuw artikel wordt eenmalig). Bij het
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
  ingrediënten die werken zoals in het recept (rondje, teller, paneel). Past geen receptnaam, dan alleen
  dat blok. + maakt een recept (of opent het bestaande) en opent het.
- Een recept: terug, naam, ster, potlood (naam, notitie, link, verwijderen). Notitie, tags en
  link staan in een witte band onder de kop (over de volle breedte, de tekst op de lijn van de kaarttitels eronder (29 px)) die
  meescrolt; de kop zelf blijft klein en staat vast. Zo blijft het rustig bij veel of lange tags.
  Een recept is een kladblok met eigen ingrediënten (naam en aantal), los van de artikelen: een
  artikel verwijderen of opruimen raakt het recept niet, en ingrediënten staan niet in Eenmalig of
  het Archief. Daaronder "Ingrediënten", alfabetisch, met het aantal en een eigen icoon (blad, in
  de receptkleur); geen notitie, link of winkels van een gelijknamig artikel. Op de lijst en in
  Boodschappen staat het artikel zelf, met het icoon van zijn soort (via het rondje aangemaakt: eenmalig). Icoon of "4×" opent de teller (− n +, minimaal 1; geen
  prullenbak, net als de teller op de lijst); tik op de naam = naam en notitie wijzigen, of met de
  prullenbak uit het recept (met Ongedaan maken). Het rondje zet het artikel met dezelfde naam voor dit recept op de lijst (bestaat het niet,
  dan eerst als eenmalig artikel aanmaken; het hele artikel gaat mee, zodat het terugkomt als het
  intussen elders is opgeruimd), of haalt dat recept er weer af; niet het hele recept in één
  keer, want wat je in huis hebt, hoef je niet te kopen. Koppeling op naam bij aanvinken; daarna
  onthoudt de regel op de lijst welk ingrediënt het was (`voor.ing`), zodat rondje, teller en verwijderen
  hem terugvinden, ook als het artikel intussen hernoemd is. Pas een volgende keer aanvinken zoekt weer op naam. Onderaan "Ingrediënt": typen filtert
  en toont boven de balk namen die nog niet in het recept staan (artikelen en ingrediënten uit andere
  recepten, zodat de namen gelijk blijven) en '+ Ingrediënt: "…"' (alleen een ingrediënt, geen artikel).
- Aantallen met recepten: niet opgeteld; een recept is een hint, je bepaalt zelf wat je koopt (de
  standaard is misschien genoeg, je wilt wat extra, of je hebt nog wat liggen). Achter de naam je eigen
  aantal (deze keer; alleen als het meer dan 1 is), onder de notitie per recept een regel met het
  pannetje ("Lasagne 4×"; het aantal altijd erbij en niet vet: "4 Lasagne" las als vier lasagnes) en,
  als het ingrediënt een notitie heeft, daaronder een regel met het blaadje ("Volle melk…"). Vast
  patroon, elke regel één regel (receptkleur).
- Recepten en het aantal, voor alle soorten gelijk (eenmalig heeft 1 als standaard): wat telt is of het
  artikel alleen door een recept op de lijst kwam (opvoor), niet of je het aantal veranderde.
  1. Alleen via het rondje in een recept op de lijst gekomen: "?" (kijk zelf hoeveel); het laatste recept
     eraf = van de lijst (rondje aan en uit is een echte "ongedaan").
  2. Zelf op de lijst gezet (bv. boter, 1): verandert de set recepten (een recept erbij of eraf), dan wordt
     het aantal weer de vraag: "?" (veld opvraag; een lijstaantal vervalt). Het blijft staan, ook als het
     laatste recept eraf gaat.
  3. Via een recept gekomen en daarna zelf de teller gebruikt: je eigen keuze, verder als 2.
  "?" = achter de naam "?×" in oranje (de kleur van de doorstreping: let op), ook in Boodschappen.
  Bij 1 (alleen via een recept) toont de teller "?" (− uit) en gaat + naar de standaard (eenmalig 1).
  Bij 2 en 3 onthoudt "?" wat het was (opvraag = dat getal): op de regel doorgestreept ("~~2×~~ ?×"), de
  teller staat op 2 en − en + gaan daarvandaan; een tik op het getal houdt het zo (je kunt dus terug).
  De teller gaat nooit onder 1: "?" komt alleen van de recepten. Van de lijst (Eenmalig, de lijst, afvinken) haalt de recepten
  eraf; in het recept staat het rondje dan uit. Wekelijks terug: "?" vervalt (de standaard).
- Eenmalig is een bron (tags, ↗, een tik opent meteen het bewerkscherm), maar toont dezelfde aantallen
  ("?×") en receptregels als de lijst, met dezelfde teller; het is hetzelfde artikel.
- De teller op Op de lijst: links "normaal 3×" (het vaste aantal, ook 1×; eenmalig heeft geen standaard:
  daar "Aantal"), het getal is wat je deze keer
  koopt (1–99). Wijkt het af van het vaste aantal (wekelijks en regelmatig), dan staat het vaste
  doorgestreept voor het aantal ("~~3×~~ 2×", oranje; recepten tellen niet mee; eenmalig heeft geen vast
  aantal, dus geen doorstreping). "?": zie Recepten en het aantal. Zonder recepten niet onder 1.
  Het vaste aantal wijzig je in
  Wekelijks en Regelmatig, het aantal van een ingrediënt in het recept.
  Overal dezelfde regels: lijst, Boodschappen, paneel, notitiepaneel en bewerkscherm. Het aantal in een recept aanpassen verandert de receptregel. Van de
  lijst (rondje op Artikelen) of afgevinkt: de recepten gaan eraf, het eigen aantal blijft (melk
  weer 3×); terugtikken in de winkelmand of onder "Van de lijst gehaald" zet ze terug. Zie ook het lijstaantal hieronder.
- Eenmalig heeft geen lijstaantal: het aantal ís daar "deze keer"; de teller wijzigt het overal zelf
  (ook op Op de lijst), zodat je overal hetzelfde getal ziet. Zie hierboven: Recepten en het aantal. Recepten tellen niet op (ze staan
  eronder); "?" voor alleen de recepten werkt net zo.
- Lijstaantal (wekelijks en regelmatig) (deze keer) en vast aantal: op Op de lijst (en Boodschappen) zie je wat je deze keer
  koopt; de teller op Op de lijst wijzigt alleen het lijstaantal (gelijk aan het vaste = leeg). Elders
  (Eenmalig, Wekelijks, Regelmatig, zoeken, afdelingen in Winkels, artikelscherm) het vaste aantal, zonder
  receptregels; de teller daar wijzigt het vaste aantal. Van de lijst (afvinken, eraf halen) wist het
  lijstaantal; terugtikken (winkelmand, Van de lijst gehaald) zet het terug. Wekelijks terug: een wekelijks
  artikel begint de nieuwe week met het vaste aantal, ook als het nog op de lijst stond (lijstaantal weg,
  "alleen voor recepten" weg); nog niet gekochte recepten blijven. Komt een afvinken van vorige week pas
  na het terugzetten binnen, dan blijft het op de lijst (vaste aantal), zonder de recepten van toen. Een lijstaantal of
  "alleen voor recepten" van vóór het terugzetten dat pas daarna binnenkomt, vervalt ook.
- Eigen deel op de lijst: 0 ("?") bij opvoor of opvraag; anders het lijstaantal of het vaste aantal. Gaat het laatste recept eraf terwijl
  het er alleen daarvoor op stond, dan gaat het van de lijst. Wekelijks terug telt het eigen
  aantal weer mee. De receptregels staan waar je ziet wat je deze keer koopt: Op de lijst en
  Boodschappen; niet in de andere filters, zoeken, de tab Winkels, het recept zelf, de Winkelmand,
  Aankopen, Van de lijst gehaald en het Archief. Een recept verwijderen laat de lijst ongemoeid; een artikel
  verwijderen raakt geen recept.
- Aantal: tik op het soorticoon (of op "2×") en onder de regel klapt de teller
  open (Aantal − n +, minimaal 1; op Op de lijst met recepten tot 0, zie hierboven). Bij meer dan 1 staat "2×" achter de naam (vet paars, 18 px, geen badge), ook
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
- "/" vooraan in het zoekvak van Artikelen = zoeken B: alleen artikelen (geen filters, geen recepten), elk als kaart:
  de gewone regel (rondje, naam, tik = als gewoon zoeken) met daaronder grijs, elk met een icoon: waar het staat
  (op de lijst, in de winkelmand, archief), waar het ligt (winkel › afdeling · andere winkel, of overal te koop),
  in welke recepten (receptkleur, met aantal) en laatst gekocht (met tijd; "vandaag 14:30"). Een tik op zo'n regel
  gaat daarheen en laat de regel oplichten (Op de lijst, winkelmand, archief, afdeling, recept, Aankopen); "overal te
  koop" en een aankoopdatum zonder regel in Aankopen zijn niet tikbaar. Per 50 kaarten, dan "Toon meer (nog n)".
  + en Enter doen met / niets. Alleen "/" (nog niets erachter): een lege lijst, zonder melding.
- "@" in het zoekvak van Recepten (alleen daar): boven de balk de recepten (pannetje, aantal ingrediënten), net
  als de winkels bij "@" op Artikelen; typen filtert, kiezen zet "@Lasagne " in het vak en toont alleen dat recept
  met al zijn ingrediënten ("@Lasagne geh": de ingrediënten die zo beginnen). Zolang je nog kiest: leeg. + en Enter
  maken met @ geen recept. Na "/" op Artikelen werken de tag- en winkelkeuze ook ("/#zuivel", "/@Plus ").
- # vooraan werkt in elk zoekvak voor wat daar staat: Artikelen, Recepten, Winkels, Doen, in een recept
  (de ingrediënten, op hun notitie) en in een winkel of afdeling (de artikelen die er te koop zijn of liggen),
  steeds met het tagkeuzelijstje.
- (Vervallen 28 nov, 31: de aparte leesstand van een artikel of actie. Een tik opent overal het bewerkscherm; lezen
  gaat met het paneel onderin via vegen of lang indrukken. Focus in het bewerkscherm: met muis of toetsenbord in het
  naamveld, op touch op de kop, zodat er geen toetsenbord opspringt.)
- Detailschermen (band onder de titel, notitiepaneel): eerst de notitie, dan de link op een
  eigen regel, dan de tags; ook een ingrediëntnotitie heeft daar zijn tags op een eigen regel. Letter
  en regelafstand overal gelijk aan de lijsten (17 px, 1,3, geen extra ruimte tussen de regels).
- Boodschappen: tik op de regel = afvinken (ook op de notitie).
- Vegen, in elke lijst met rijen (Boodschappen, Artikelen ook in een winkel, afdeling of recept, Doen,
  Gedaan, Aankopen): naar rechts = het rondje (afvinken, op de lijst / eraf, afronden); naar links = het
  paneel van het artikel of de actie (31: altijd; notitie, link, recepten, grijs soort, aantal en winkels; bij een
  actie wanneer of "geen datum" en herhalen). Een tik opent overal meteen het bewerkscherm (geen leesstand meer). Ook op Op de lijst (28 nov: eenduidig; de teller via het icoon of het aantal).
  In Gedaan en Aankopen naar links = verwijderen (rood, prullenbak) met Ongedaan maken; naar
  rechts daar niets. Lang indrukken (34, ½ s) opent overal waar naar links de notitie
  is hetzelfde paneel, meteen (vinger nog op het scherm; 28 nov); bewegen of scrollen breekt af; het loslaten daarna
  doet niets en selecteert geen woord in het paneel (niet in Gedaan en Aankopen). Op de
  laptop (niet vegen) doet de rechtermuisknop wat naar links vegen doet. Vegen telt pas bij een duidelijk horizontale beweging en na een derde van de
  breedte; anders schuift de rij terug. Een rij heeft touch-action: pan-y: verticaal scrollt de telefoon
  zelf, zonder op de app te wachten (alle luisteraars passief). De rij schuift mee met eronder paars +
  vinkje, lichtpaars + notitie-icoon (grijs zonder notitie) of rood + prullenbak.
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

### 5.0 Tabbladen
Winkels, Artikelen, Boodschappen, Doen, Instellingen (alleen iconen, vegen
rondom). De app opent op Artikelen. Invoervakken staan onderaan, boven de
tabbalk; het toetsenbord komt pas na een tik. Geen uitlegteksten in schermen.

### 5.1b Winkels (tabblad)
- Favorieten en Overige, inklapbaar; favorieten per telefoon, in je eigen volgorde (24): in de kop Favorieten
  (naam · getal · knop · pijl) de volgordeknop zoals bij de route; aan = grepen om te slepen, het vinkje = klaar (niet
  tijdens zoeken, pas vanaf twee favorieten). Een nieuwe favoriet komt onderaan; Overige alfabetisch. Dezelfde volgorde
  in "Waar is … te koop?" (groep Favorieten) en "Welke winkel?" (binnen Nodig, Alternatief en Overige eerst de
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
  artikelen zonder afdeling liggen: de artikelen zelf, met de speld (Waar ligt dit? in déze winkel)
  vóór het rondje; niet tijdens Volgorde en niet tijdens zoeken (tenzij op "afd…").
  De kop heet "Route", rechts het aantal afdelingen (alleen het getal) en "Volgorde" (pijltjes):
  dan een greep vooraan om te verslepen en een potlood (ook tik op de naam) voor Afdeling bewerken;
  aan = gevuld paars met een vinkje, nog een tik zet het terug. Een winkel zonder afdelingen toont
  meteen de artikelen onder "Artikelen". Onderaan altijd "Artikel of afdeling": typen filtert (de route
  en "Afdeling?", of de artikelen), zoekt in de route ook in de artikelen (onder de route het blok
  "Artikelen" met per afdeling een kleine grijze subkop met het aantal; past geen afdeling, dan verdwijnt
  de route; niets gevonden: "Niets gevonden") en toont boven de balk artikelen uit andere winkels, '+ Artikel: "…"'
  en '+ Afdeling: "…"' (niet als die afdeling al bestaat); + of Enter = artikel, zonder afdeling (komt
  onder "Afdeling?"). Een andere winkel openen: Volgorde uit.
  Hernoemen gaat mee in `ligt=`; weghalen laat het artikel te koop in die
  winkel zonder afdeling. Verwijderen meteen, 6 s Ongedaan maken.
- Eén afdeling (tik op een rij): eigen scherm met terug (naar de route, op dezelfde plek; ook de
  terugknop), de naam met de winkel eronder, en een potlood (Afdeling bewerken: naam, verwijderen). Daaronder "Artikelen" met het aantal: rondje = op de lijst; icoon of "2×"
  opent de teller; tik op de naam opent het artikel (sluiten brengt je terug in de afdeling, op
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

### 5.2 Boodschappen (tabblad; in de code scherm-winkel)
- Per artikel leg je vast in welke winkels het te koop is, en per winkel in
  welke afdeling het daar ligt (`ligt`).
- Van boven naar beneden: "Boodschappen" met de voortgang van de hele lijst
  ("1 van 7"; wat in een van de mandjes ligt telt als gehaald) en rechts daarvan een icoonknop (21/22): staat alles
  op de standaard, dan klapt hij alles dicht ("Alles dichtklappen"); anders zet hij de standaard terug
  ("Standaard openklappen"). Kop overal: naam · getal · knop · pijl;
  "Winkel?" (kaart met een grijze kop en een doorgestreept winkeltje;
  per artikel een winkelicoon dat vraagt bij welke winkel het te koop is,
  zoeken of toevoegen; het komt daar onder "Afdeling?" met de speld,
  zonder meteen naar de afdeling te vragen); de gekozen winkel als één kaart
  (kop gevuld paars, de winkelnaam groot en turquoise (20 px, mag op twee regels), rechts "4", het winkelicoon en de pijl, dan "Afdeling?" met de speld en de afdelingen, elk met rechts het aantal dat er nog te halen is
  in de route); los en grijs "Elders" (met een winkelicoon dat "Welke winkel?" opent) en "Winkelmand", allebei
  inklapbaar. Alle koppen klappen in en uit (ook de afdelingen, "Afdeling?" en de winkels in de mand).
  De standaard (21): de gekozen winkel open met alle afdelingen, Elders open, de Winkelmand open met alleen
  de subkop van de gekozen winkel open (zonder gekozen winkel: alle subkoppen open). Zo zie je alles wat je nog moet
  kopen en het mandje van deze winkel. Een andere winkel kiezen zet de standaard terug; verder blijft de stand
  staan zolang je in dezelfde winkel bent (ook na een ander tabblad). "Winkelmand" toont het hele
  mandje (alle winkels), met één knop om alles leeg te maken en een subkop per winkel (zie hieronder).
- Heeft een winkel geen afdelingen, dan staan de artikelen zonder kop in de
  winkelkaart en vraagt de app nergens naar een afdeling (ook niet in het
  bewerkscherm). Afdelingen maak je in de Winkels-tab.
- Vier hoofdgroepen, even hoog (46 px), paars verloop met witte letters: de gekozen winkel,
  "Elders", "Winkelmand" en "Aankopen". De winkelkop klapt de winkel open en dicht
  (open bij het kiezen van een winkel); het winkelicoon erin opent de keuzelijst. De afdelingen
  eronder zijn lichtpaars.
- De winkelnaam; een tik op het winkelicoon opent de keuzelijst "Welke winkel?" met
  gelijke koppen (paars op lichtpaars, rechts alleen het aantal winkels, zonder woord): "Nodig"
  (winkels met iets dat nergens anders te koop is; daaronder grijs die artikelen
  bij naam als het er één of twee zijn, anders "26 alleen hier"; rechts het totaal), "Alternatief" (alles ook elders; geen namen, rechts het aantal; ingeklapt; is er niets nodig, dan heet die groep "Te koop bij" en staat hij open); alle winkels met een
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
  icoonknop "Waar ligt dit?" (kaartspeld). Die vraagt naar de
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
- Samen bezig (5.2; 28 nov): "Sanne is ook bezig…" (persoonsicoon, turquoise) als de ander in de laatste 2 minuten
  iets wijzigde, waar in de app ook; alleen kijken telt niet. Boodschappen (onder de voortgangskop): een wijziging aan
  de boodschappenlijst (een artikel dat op de lijst staat of stond, afvinken, aankopen). Doen (boven de filters): een
  wijziging aan acties of Gedaan. Winkels en recepten tellen niet. Per soort één vast bestandje per telefoon in de
  gedeelde map, `thuis_bezig_<telefoon-id>_<naam>.json` en `thuis_bezigdoen_<telefoon-id>_<naam>.json`, inhoud "{}":
  na een wijziging meteen, daarna hooguit eens per minuut (wat ertussen valt aan het eind van die minuut). Lezen: alleen
  op Boodschappen of Doen, bij openen en elke 30 s, één klein verzoek (de naam staat in de bestandsnaam, geen download);
  vers = niet leeg en minder dan 2 minuten oud volgens de servertijd (die krijgt een telefoon via een eigen leeg
  klokbestandje, thuis_klok_<telefoon-id>.json; de bezig-bestandjes schrijft alleen een wijziging). Niet verwijderen (geen prullenbak vol), behalve de eigen bestandjes onder de oude naam bij een andere naam, en bij afmelden ook het klokbestandje (29 nov).
  De naam stel je per telefoon in (Instellingen, Weergave: "Naam op deze telefoon"; leeg = de voornaam van het
  Microsoft-account; zonder naam "De ander is ook bezig…").
- Boodschappen: niets op de lijst en niets in de mand: de loep en de klapknop staan uit (28 nov).
- Boodschappen: "Winkel?" en ook "Winkel kiezen" (zonder gekozen winkel) klappen in en uit; de standaardstand zet ze
  open, "alles dichtklappen" dicht; de winkel kies je dan met het winkelicoon. "0 van 3" staat links onder de titel.
- Lokale backup (Instellingen, per telefoon; 28 nov): schakelaar in de kop, standaard uit (kaart dan ingeklapt, geen
  herinnering). "Backup downloaden" maakt thuis_lokaal_JJJJMMDD_HHMM.json (het hele bestand zoals op deze telefoon) en
  .csv (één bestand, kolommen soort;naam;bij;type;winkel;aantal;notitie;link;datum;status, namen in plaats van id's,
  UTF-8 met BOM, formules onschadelijk). Standaard naar Downloads; "Andere map kiezen…" vraagt pas dan toestemming en
  onthoudt de map. In een eigen map ruimt de app op (alleen thuis_lokaal_…): deze maand 2 per periode, daarvoor 2 per
  maand, ouder dan Bewaren (1, 3, 6, 12 maanden; standaard 12) weg. Herinneren (nooit, week (standaard), 2 weken, maand):
  bij het starten een oranje melding "Lokale backup … geleden" met Downloaden (aftelbalkje) en een kruisje; die
  verdwijnt na 6 s (bewust, zoals Ongedaan maken: meldingTijdelijk). Geen toegang meer tot de map: naar Downloads.
- Laptop: zoekbalk en tabbalk houden dezelfde ruimte voor de scrollbalk vrij als de lijst; kop en notitieband even breed
  als de blokken (telefoon: rand tot rand, ongewijzigd).
- Versturen in Boodschappen (2.2): 8 s na de laatste tik, maar hooguit 25 s na de oudste niet-verstuurde tik (ook als
  jullie allebei steeds tikken); een ander tabblad of de app wegklikken: meteen.
- Zoeken (26, "heb ik dit al?"): in de voortgangskop (naam · getal · loep · inklapknop) een loep; een tik opent
  onderin een zoekvak (zonder +; links loep of terugpijl zoals elders) met het toetsenbord. Typen toont alleen wat past
  (op naam) in "Winkel?", de winkel, Elders en de winkelmand, alles open (koppen klappen dan niet); niet Aankopen; de
  voortgang blijft over alles. Niets: "Niet op de lijst". Stoppen: de loep, de terugknop of een ander tabblad; de
  inklapstand blijft zoals hij was.
- Een artikel dat op een andere telefoon op de lijst is gezet, krijgt "nieuw" tot je het gezien hebt.
- Verversen elke 30 s zolang dit tabblad open is.

### 5.3 Doen
- Links in de invoerbalk van Winkels en Doen: een loep; met tekst in het vak een
  terugpijl die het vak leegmaakt. Tik op de loep = invoeren.
- Invoervak "Actie" onderaan: typen filtert, + voegt toe (een afgeronde actie
  met dezelfde naam wordt heropend). Een nieuwe actie heeft geen periode.
- Filters bovenaan (28 nov): Alles (standaard, links) · Nu (te laat plus uiterlijk deze zondag) · Later (daarna) ·
  Ooit (zonder periode) · Herhalend (alle herhalende acties, rechts; een eigen kijk naast de andere). Elke actie staat
  in precies één van Nu/Later/Ooit, op de einddatum; te laat hoort altijd bij Nu (vraagt nu een beslissing). Als icoon
  met het aantal eronder, elk een eigen kleur: Alles paars (lijst), Nu oranjerood (kalender met één rij), Later
  blauwgroen (kalender met een pijl), Ooit grijs (kalender met een streep), Herhalend groen (herhaalpijlen). In een
  filter de koppen Te laat (gewoon lichtpaars; de datum in de regel rood) en Deze week / Later / Zonder periode /
  Herhalend. Alles is één lijst zonder tussenkoppen: eerst wat te laat is, dan alle andere op alfabet; daaronder
  Afgerond. In elke actieregel staat voor de datum klein het icoon van Nu of Later, in die kleur. Een nieuwe actie
  buiten het gekozen filter: naar het filter waar hij staat. In Instellingen per telefoon te kiezen (dezelfde iconen
  en kleuren met de kortste naam: Alles, Nu, Later, Ooit, Herhaal). Bewerken: Wanneer (n.v.t. grijs; Dag, Wk, Mnd,
  Kw., Jr paars) en Herhalen als icoon met de kortste naam; "Vandaag" (Deze week, …) rechts in de kopregel van
  Wanneer; een periode kiezen scrollt Herhalen in beeld. Periodes overal voluit: "week 50", "kwartaal 4" (nooit "wk"
  of "K4"). Vastzetten en ster (29 nov, gedeeld in het bestand: velden vast en ster, "1"): een
  vastgezette actie staat in elk filter bovenaan in het inklapbare blok Vastgezet (en dan niet nog eens eronder), met
  rechts in de regel een punaise; een actie met een ster staat in zijn groep bovenaan (in Alles: na te laat), met
  rechts een gele ster. Aan/uit met de punaise en de ster in de kop van het leesvenster en van het bewerkscherm, vóór
  het kruisje: meteen, zonder Opslaan (niet bij een afgeronde actie). Tijdens
  zoeken is geen filter actief; een tik zoekt alleen daarin.
- Groepen met inklapbare kopbalken (open; dicht blijft dicht tot je hem weer opent, tijdens zoeken open), vroegste eerst; vandaag en morgen heten zo. Per regel het rondje en de
  naam; eronder grijs de periode ("vr 27 nov", "december", "kwartaal 4", "2027"; het
  jaar alleen als het niet dit jaar is) en het herhaalteken met "week"; daaronder
  paars de notitie (geen link: wel het ↗-teken achter de naam). Een tik opent het bewerkscherm; vegen of lang
  indrukken het paneel onderin.
- Afronden: het rondje vult zich en de actie blijft 1,5 s grijs staan; terugtikken binnen die tijd =
  niets gebeurd (geen melding met Ongedaan maken, net als bij boodschappen). Pas daarna wordt het
  verstuurd (naar de achtergrond: meteen): een herhalende actie schuift door naar de volgende keer, een
  gewone gaat naar "Afgerond" (ingeklapt, met wanneer; het rondje heropent). Wie het deed wordt niet bewaard.
- Geen eigenaar (later eventueel).

### 5.4 Bewerken
- **Artikel** (tik op de naam in de lijst; geen potloodje): volledig scherm met
  kruisje rechtsboven. Naam (loopt door over meer regels), soort (drie knoppen),
  te koop bij (per winkel de afdeling of grijs "Afdeling?"; tik = afdeling kiezen, bovenaan "Afdeling?" om hem weg te halen,
  ✕ = weghalen; "Winkel toevoegen": zoeken of toevoegen zoals in de Winkels-tab,
  daarna meteen de afdeling), gekocht in één regel ("Laatst gekocht 15 nov ·
  meestal elke week"; "meestal" pas vanaf drie aankopen; niet getoond als het op de lijst staat: daar
  niet relevant, ook niet bij een eenmalig artikel terug uit het archief; de geschiedenis blijft bewaard
  voor de Suggesties). Onderaan prullenbak
  (6 s Ongedaan maken) en Opslaan. Wijzigingen zijn een kladversie tot Opslaan;
  nieuwe winkels en afdelingen bestaan wel meteen. Sluiten (kruisje, terugknop
  van de telefoon of een ander tabblad) met wijzigingen vraagt "Wijzigingen
  opslaan?" [Weggooien] [Opslaan]; het kruisje van die vraag = verder bewerken.
- **Actie:** zoals een artikel (kruisje, kladversie, Opslaan, prullenbak met
  Ongedaan maken, vraag bij sluiten). Actie, Notitie, Link (alleen https),
  Wanneer (n.v.t., Dag, Week, Maand, Kwartaal, Jaar, met ‹ › bladeren; bij Dag en Week ook de kalender (bij Week:
  een dag in die week), en "Vandaag", "Deze week", …; een andere soort
  houdt de plek), Herhalen (alleen met een periode; Nee en niet fijner dan de
  periode: bij Dag week/maand/kwartaal/jaar, bij Maand maand/kwartaal/jaar, …).
  Daaronder grijs hoe de herhaling uitpakt ("Elke zondag", "Elke maand op de 31e, in een
  kortere maand de laatste dag van de maand", "Elk kwartaal: 5 mrt, 5 jun, 5 sep en 5 dec",
  "Elk jaar in december"); dezelfde tekst in het paneel.

### 5.5 Instellingen
- Synchroniseren: aangemeld als, gedeelde map, aanmelden/afmelden (rode rand,
  volle breedte).
- Wekelijks terug op de lijst gaat alleen met de hand (sinds 27 nov 2026; de kern kent geen automatisch moment
  meer). Op Artikelen, filter Wekelijks, staat in de kop een toggle: uit (vinkjeslijst met +) = één tik zet alle
  wekelijkse op de lijst met het vaste aantal (wat er al op stond gaat terug naar de standaard: geen lijstaantal,
  geen "?", niet meer alleen voor recepten); staan ze er allemaal op, dan is de knop aan (paars, vinkjeslijst met
  een dikke −) en haalt een tik
  ze allemaal eraf. Beide met Ongedaan maken (eraf: ook de recepten, het lijstaantal en "?" terug).
- Gegevens › Backups: lijst (laatste 14 dagen, eerste van de maand) met datum
  en grootte. Een tik downloadt die ene backup en toont winkels, artikelen, op
  de lijst en acties, met "Terugzetten" (geen extra bevestiging). Eerst bewaart
  de app de huidige stand als `thuis_voor_terugzetten.json`; daarna een melding
  met "Ongedaan maken". Alleen als er geen wijzigingen klaarstaan, met
  If-Match. Een backup in een ouder formaat wordt bij het terugzetten omgezet; een onleesbare of
  nieuwere niet ("Niet terug te zetten").
  Vóór het terugzetten ook de dagbackup van vandaag (als die er nog niet is).
  Zet je meteen nog een backup terug (binnen een uur en zonder wijzigingen
  ertussen), dan blijft `thuis_voor_terugzetten.json` de stand van vóór de
  eerste poging.
- Volgorde van de blokken: Synchroniseren, Weergave, Doen, Bewaren, Gegevens, App.
- Per telefoon (niet in thuis.json): een klein grijs telefoontje (schermlezer: "geldt alleen op deze telefoon"),
  rechts in de kop van Weergave en Doen, en achter het label bij Bewaren › Logboek en Gegevens › Logboek.
  Zonder telefoontje geldt het voor beiden.
- Doen: alleen "Standaard tonen": Alles · Nu · Later · Ooit · Herhaal (Alles vooraan, standaard; icoon met de kortste naam).
- Bewaren (alles over hoe lang iets blijft): vijf regels (Aankopen, Gedaan, Archief, Afgerond in Doen, Logboek) met een keuzeveld (allemaal even breed, 150 px; een
  lang label loopt door op twee regels); een tik opent het paneel van onderen met de vraag voluit.
  "Aankopen" (50, 100, 250, 500; voor beiden; in de kop van het paneel een schakelaar links van het kruisje: uit = 0 in het bestand, na een vraag alle aankopen weg, de aantallen grijs en niet te kiezen, het veld toont "Uit", de regel Aankopen verdwijnt en afvinken maakt geen aankoop meer; weer aan = 500), "Archief" (verwijderen als niet gekocht in: 1 week, 1 maand,
  3 maanden, 6 maanden, 1 jaar (standaard); voor beiden), "Afgeronde acties" (verwijderen na: idem, standaard 3 maanden;
  voor beiden) en "Logboek" (25, 50, 100 regels; per telefoon). Korter dan nu: eerst vragen met het aantal.

- App: browser, aanmelding geldig, opslag vastgezet; versiestempel onderaan.
- Winkels en afdelingen: tabblad Winkels (5.1b). Later: personen (Doen).

- Afdeling heeft een eigen icoon, een bordje boven het pad (paars), vooraan elke afdeling in de route, zoals
  het pannetje bij recepten. Iets nieuws in een keuzelijstje is "+ [icoon] naam" in plaats van
  '+ Artikel: "naam"': het soorticoon (artikel), het bordje (afdeling), het blad (ingrediënt) of het
  winkeltje (winkel); een schermlezer hoort "Nieuwe afdeling: naam".
- Bestaande artikelen in een keuzelijstje (in een winkel of afdeling) hebben vooraan het icoon van hun soort;
  het grijze winkeltje rechts (ligt in een andere winkel) en het grijze regeltje eronder blijven.
- Typen op Artikelen, in Recepten en in Doen: zolang de naam nog niet precies bestaat, staat boven de balk één
  regel "+ [icoon] naam" (Artikelen: de soort die + maakt, die volgt het filter; Recepten: het pannetje; Doen:
  het klembord, groen: het icoon van acties, niet op de regels in Doen want daar is alles een actie). Een tik
  doet hetzelfde als + of Enter. Niet met # of @ vooraan, en niet in een recept (dat heeft zijn eigen lijstje).
- Weergave (per telefoon, schakelaars met rechte hoeken): "Aantal afdelingen en artikelen bij winkel" (op de telefoon twee regels)
  en "Winkel bij aankoop" (in Aankopen in Boodschappen). Standaard uit, aan; een keuze die je zelf maakte blijft staan.
  "Winkels bij artikel" is vervallen: de winkels van een artikel staan in zijn paneel (vanaf Op de lijst), niet
  onder de naam; bij "Elders" in Boodschappen blijft de grijze winkelregel staan, daar zie je waar je heen moet.

### 5.6 Synchronisatie (in Instellingen; het wolkje opent Instellingen)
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

### 5.7 Eerste start
- Aanmelden bij Microsoft, dan de deellink van de gedeelde map plakken. Staat er
  nog geen `thuis.json`, dan maakt de app een leeg bestand. De voornaam komt uit
  het Microsoft-account.
- Misschien later: een nieuwe lijst met standaardafdelingen, de deellink vanuit de app maken.

### 5.8 Meldingen en ongedaan maken
- Eén melding per regel met de knoppen eronder. Twee stijlen: lichtpaars met paarse
  streep (gelukt, terug te draaien) en lichtoranje (let op of fout). Een fout in een
  editor staat bovenaan; in een paneel bovenin dat paneel.
- Een melding verdwijnt niet vanzelf, met één bewuste uitzondering: "Ongedaan maken"
  (na verwijderen, afronden, mandje leegmaken) staat 6 s in beeld met een aftelbalkje
  en een ✓ om hem weg te tikken (ongedaanMelding; zie §8). Ongedaan maken is een
  nieuwe handeling, dus het werkt ook na synchroniseren.

### 5.9 Tags
- Een tag is `#woord` in een notitie (artikel, winkel, recept, actie), zoals in events
  maar zonder subtags; `_` wordt getoond als spatie. Niet vet; alleen de link is onderstreept.
  Namen van winkels en recepten in de lijsten ook niet vet: zwart tegen paars onderscheidt genoeg.
- Een tag is alleen tikbaar in de band onder de titel van een recept of winkel (net als daar de link,
  die in de lijsten alleen een icoontje is): zoeken op die tag in Recepten of Winkels. In lijsten zijn tags gewone tekst, zodat je je
  niet vergist (een tik op de regel doet wat de regel doet). Terug (het pijltje in de zoekbalk of de
  terugknop) gaat daarna naar het recept of de winkel waar je was, zolang je naar de tagresultaten
  kijkt: iets openen, de zoektekst wissen of iets anders typen laat dat vervallen.
- Het pijltje in de zoekbalk werkt verder als het kruisje: koos je tijdens het zoeken een filter
  (bijvoorbeeld Recepten), dan blijf je daarop.
- In elk zoekvak: `#` toont de tags met aantal boven de balk; verder typen
  filtert, tikken kiest. Met `#` zoekt het vak alleen op tags in de notitie
  (begint met); zonder `#` op de naam. Een `#` in een naam mag, maar telt niet als tag.
- Met `#` vooraan doet + niets (een tag is geen naam).
- In een notitie (artikel, winkel, actie): `#` typen toont direct onder het vak
  alle tags uit alle notities; verder typen filtert, tikken maakt het woord af met
  een spatie en je typt door. Hoofdletters en accenten tellen niet mee.

### 5.9b Zoeken op winkel (@)
- Artikelen: links in de balk een vergrootglas (geen soortmenu meer); een nieuw artikel krijgt de soort
  van het filter, een andere soort zet je in de editor.
- "@" in het zoekvak toont de winkels boven de balk, met hoeveel artikelen er te koop zijn. Kiezen zet
  "@Winkel " in het vak (toetsenbord blijft open). De lijst toont dan alles wat daar te koop is, per
  afdeling in de volgorde van de route, bovenaan "Afdeling?". Verder typen zoekt in de
  afdelingen ("@Plus zuiv"; "@Plus?" of "@Plus afd" voor zonder afdeling). Winkelnamen met spaties mogen.
- Met "@" vooraan voegt de + niets toe (zoals bij "#"). De filterknoppen tellen en zoeken mee; tik je
  tijdens het zoeken Eenmalig/Wekelijks/Regelmatig aan, dan krijgt een nieuw artikel die soort.
- Spaties, hoofdletters en accenten tellen niet ("@albertheijn", "@ plus zuiv", ook een spatie ervoor).
  Begint een winkelnaam met een andere ("Albert", "Albert Heijn"), dan blijft de keuzelijst staan; de
  langere wint bij doortypen.
- Weergave zoals de winkelkaart op Boodschappen: paarse kop met de winkelnaam, lichtpaarse
  afdelingskoppen; een winkel zonder afdelingen zonder koppen. Onder een artikel alleen de andere winkels.
- Bewust: artikelen zonder winkel ("Winkel?") komen niet mee bij "@Winkel" (anders loopt elke winkel vol
  met wat nog geen winkel heeft).

### 5.10 Letters
- Lege lijsten overal hetzelfde: een witte kaart, links, grijs, 18 px.
- Namen in lijsten en invoervelden 20 px, gewoon (niet vet).
- Kopbalken en uitklappers 18 px vet.
- Al het overige (winkels, notitie, wanneer, aantal, knoppen) 17 px; nergens kleiner.
  Kwartaal heet in de knoppen "Kw.".

## 6. Datums en herhalen

- Deze week = maandag tot en met zondag van de huidige week.
- Een week (ISO, maandag–zondag) als periode: in beeld "deze week (30 nov – 6 dec)", "volgende week (…)", anders
  "week 49 (30 nov – 6 dec)"; past dat niet (gemeten), dan "deze week", "volgende week" of "week 49". Hoort bij
  Nu of Later op zijn laatste dag (zie de filters); herhalen alleen "elke week" (geen vaste dag).
- Een week, maand, kwartaal of jaar is te laat na afloop van die periode.
- Herhalen rekent vanaf de vervaldatum; een datum die al voorbij is, wordt
  overgeslagen tot de eerstvolgende in de toekomst. Herhalen zonder datum kan
  niet.
- Bij een herhalende actie onthoudt `klaar` (in het bestand) de laatste keer.
- Gisteren, vandaag en morgen heten overal zo (lijsten, archief, suggesties, "Laatst gekocht", Doen, het paneel,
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

- Dagbackup `thuis_backup_JJJJMMDD.json`: de versie van vóór het eerste
  schrijven die dag, gemaakt met `conflictBehavior=fail`, zodat maar één
  telefoon hem maakt.
- Bewaren: de laatste 14 dagen plus de eerste van elke maand van de laatste 12
  maanden. De app ruimt op na het maken van de dagbackup (hooguit één keer per
  dag) en verwijdert alleen bestanden met precies die naam. De termijnen komen
  later als instelling.
- Terugzetten (Instellingen): lijst met backups, per backup de datum en de grootte (kB); een tik
  toont de inhoud (aantal winkels, artikelen, op de lijst, acties) met "Terugzetten"; vóór het
  terugzetten eerst een backup van de huidige stand.
- Een `thuis.json` die er was en nu weg is, wordt niet stil opnieuw gemaakt.
- Opslaan op de telefoon mislukt (wachtrij, mandje, keuzes): melding "Opslaan
  niet gelukt" met "Opnieuw proberen", tot het weer lukt.
- Een andere map koppelen met wijzigingen in de wachtrij: eerst bevestigen; de
  wachtrij, kopie, het mandje en de keuzes horen bij de oude map en gaan weg.

- Extra vangnet: OneDrive bewaart zelf eerdere versies van thuis.json (Versiegeschiedenis in OneDrive).

## 7a. Bewuste keuzes
Wat uit de reviews is overgebleven als vaste regel, per onderwerp. De geschiedenis per ronde staat in git.

### Bestand en synchroniseren
- Een leeg, onleesbaar, nieuwer of verdwenen thuis.json: niets schrijven, melding, verder op de kopie van
  de telefoon; niet steeds opnieuw proberen tot er iets verandert (app openen, Nu synchroniseren, de
  gewone ronde). Nieuwer formaat: knop "App bijwerken". Beschadigd: knop "Backups"; terugzetten mag dan
  ook met wachtende wijzigingen (die gaan op de backup); geen dagbackup van het beschadigde bestand.
- Eén record dat niet klopt (review 1.3; bv. een veld in een vorm die deze versie niet kent): alleen dat record
  overslaan, niet in de app, en ongewijzigd terugschrijven (niets gaat verloren); melding "1 regel in thuis.json
  klopt niet en wordt overgeslagen (blijft wel in het bestand)" en de details in het logboek. Een heel deel of een
  instelling die niet klopt, maakt het bestand nog steeds onleesbaar (zie hierboven).
- Bestand weg: "Terugzetten vanaf deze telefoon" (de kopie wordt het nieuwe bestand) of "Leeg beginnen"
  na bevestiging (wist ook de wachtrij). Niet gevonden op id: eerst op naam zoeken; opnieuw aangemaakt
  (andere id): melding met "Backups", de app gaat door met het nieuwe bestand.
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

### Klok
- Na elke eigen schrijfactie geeft de opslag de servertijd; de app bewaart de afwijking van de
  telefoonklok (`kopie.scheef`). Meer dan een dag voor of achter = verdacht: wijzigingen worden
  opgeslagen, maar geen opruimen, geen dagbackup en geen terugzetten (melding).
- Nog niets gemeten: verdacht als de telefoon meer dan een maand na de laatste wijziging van het bestand
  staat; dan schrijft de app één keer hetzelfde bestand terug om te meten. Backups worden nooit
  opgeruimd als vandaag meer dan een maand na de nieuwste andere backup ligt.
- Nieuwe dag (na middernacht, of 's ochtends weer geopend): opnieuw
  uitrekenen en tekenen, ook als het bestand niet veranderde (`dagNagaan`).

### Wekelijks, mandje, Aankopen en Gedaan
- Wekelijks terug gaat alleen met de toggle (zie Instellingen); tot 1352908 kon het automatisch op een vaste dag
  en tijd (de kern kende dat moment); dat is weg, een oud moment in het bestand wordt genegeerd.
- Terugtikken uit de mand haalt de aankoopdag van het artikel weg, behalve als er die dag nog een andere aankoop
  van hetzelfde artikel in Aankopen staat (de ander kocht het ook).
- Mandje: per telefoon, alle winkels samen. Wat weer op de lijst staat of verwijderd is, gaat er
  vanzelf uit; verder blijft het staan tot je het leegmaakt (ook de volgende dag). De voortgang
  telt wat in het mandje ligt als gehaald.
- Afvinken maakt een aankoop (gedeeld, naam, tijd en winkel, niet wie); terugtikken haalt hem weg. Afvinken
  onder "Elders" legt níet vast dat het daar te koop is; de aankoop krijgt wel de
  winkel met een vraagteken (in Aankopen "Plus?"; veld `onzeker`).
  Aankopen bijhouden: 50, 100, 250 of 500 (standaard); lager dan het huidige aantal vraagt eerst; 0 (uit
  een oudere versie) = geen aankopen.
- Gedaan (Doen; in de code en het bestand `historie`): elke afgeronde actie (ook herhalend), naam en moment. Meteen terugtikken (binnen 1,5 s)
  maakt geen regel; later heropenen haalt hem niet weg. Gedaan bijhouden (blok Bewaren, regel "Gedaan", zoals
  Aankopen): schakelaar en 50/100/250/500 regels (standaard 500; instelling `gedaan` in het bestand, een oudere
  app laat hem staan); uit = geen regels meer en, na een vraag, alles weg. "Afgerond in Doen: verwijderen na" (blok Bewaren) 1 week t/m 1 jaar (standaard
  3 maanden) geldt voor de groep Afgerond in Doen (niet herhalende acties); korter vraagt eerst ("12 afgeronde
  acties verwijderen?"). In het bestand heet die instelling nog `historie`.
- 6 maanden (sinds 1352908): een oudere app kent die waarde niet en leest het bestand dan niet (een bekende
  instelling moet kloppen); hij schrijft dus ook niets, tot hij is bijgewerkt (gaat vanzelf). Veilig, wel even
  geen sync op die telefoon. Bewust zo: terugvallen op een standaard zou te vroeg kunnen opruimen.
- Op of van de lijst (1.2) vergelijkt de tijd van jouw tik met de tijd van de ander: elke telefoon met zijn eigen
  klok. Loopt een klok een paar minuten voor, dan wint die zo lang; in dezelfde minuut wint jouw tik. Aanvaardbaar.
- Een record dat niet te lezen is (1.3) telt mee bij nieuwe id's en een winkel die niet te lezen is blijft bestaan
  voor de verwijzingen (artikelen houden hun plek). Komt van deze telefoon een geldige versie met dezelfde id
  (bv. terug uit het archief), dan vervangt die het onleesbare record.
- Aankopen (Boodschappen) en Gedaan (Doen): een tik op een regel opent een paneel met de velden (28 nov): Artikel of
  Actie (vrije tekst), Datum, Tijd en bij een aankoop de Winkel (keuzelijst: Huidig met "Plus?" en daaronder "Plus ·
  zeker" om het vraagteken weg te halen, Onbekend, dan Favorieten en Overige winkels; een nieuwe winkel kan hier niet; een andere winkel is altijd
  zeker). Onderin de prullenbak, Opnieuw (icoon) en Opslaan; annuleren = kruisje. Opslaan stuurt alleen wat veranderde
  (handeling logZet; de nieuwste wint). Een andere naam of dag bij een aankoop neemt de aankoopdag van het artikel
  mee (oude dag eraf, tenzij die dag nog een aankoop van dat artikel heeft; bij het artikel met de nieuwe naam erbij,
  als dat bestaat). Verwijderen (ook naar links vegen) geeft Ongedaan maken.
  Opnieuw (ook naar rechts vegen, paars met het herhaal-icoon) = "nog een keer"; de regel blijft staan: een
  aankoop zet het artikel met die naam weer op de lijst (het vaste aantal), een afgeronde actie gaat weer
  open; bestaat het niet meer, dan een nieuw eenmalig artikel of een nieuwe actie zonder datum; staat het al
  op de lijst of open, dan alleen een melding. Met Ongedaan maken.
  Zonder tijdstip (de dag zegt genoeg). Bij een aankoop grijs de winkel eronder (een
  aankoop onthoudt de winkel, optioneel veld `winkel`; oudere aankopen hebben hem niet),
  uit te zetten bij Instellingen → Weergave.
  De regels Aankopen onder Boodschappen en Gedaan onder Doen tonen ook "0". Het woord "Historie" komt in de app niet meer voor.
- Lange lijsten: het archief, Aankopen, Gedaan, zoeken met "/" en (2.4) Alle, Wekelijks en Regelmatig tonen 50 regels
  (een net toegevoegd artikel staat er altijd bij; een ingeklapte lijst wordt niet opgebouwd); onderaan "Toon meer (nog n)",
  een tik toont er 50 bij; zoeken in Artikelen ook (29 nov). Een ander filter, scherm of zoekterm begint weer bij 50. Zoeken gaat altijd door alles;
  in Aankopen en Gedaan telt de dagkop alle regels van die dag.
- Terug na een sprong vanaf een kaart (zoeken met "/") naar een recept, winkel of Aankopen: in één keer terug in
  het zoeken (zoektekst, filter, plek). Een ander tabblad kiezen vergeet dat.
- De grijze regels op een kaart hebben een onzichtbaar tikvlak van 44 px; het beeld blijft compact.
- Archief (eenmalig, niet op de lijst): in het archief gedempt met "gekocht 12 okt" of "van de lijst 12 okt"; bij
  zoeken niet gedempt, wel met dat regeltje. Standaard 1 jaar; korter vraagt eerst met het aantal. Wordt
  een artikel eenmalig, dan loopt de bewaartijd vanaf die dag. Terugzetten uit het archief stuurt het
  hele artikel mee.
- Suggestie: na minstens drie aankopen, als de gebruikelijke tussentijd voorbij is; stopt na vier keer
  die tussentijd.

### Bewerken, terugknop en meldingen
- Eén stapel lagen (paneel, subscherm, ander tabblad dan Artikelen), elk een stap in de geschiedenis.
  Terug sluit altijd de bovenste; op Artikelen zonder lagen sluit terug de app. Escape (laptop) doet
  hetzelfde bij een paneel of een deelscherm (editor, Aankopen, Gedaan, Backups, Logboek).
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
  (§5.8). Herhalen uitzetten houdt de actie open.

### Doen
- Herhalen per maand/kwartaal/jaar onthoudt de oorspronkelijke dag (maanddag): 31 jan, 28 feb, 31 mrt.
  Een te laat afgeronde actie op een vaste dag komt niet op vandaag; een lopende maand of kwartaal wel.
- Een afgeronde actie opnieuw intypen: een voorbije datum gaat eraf. Datum bij een vaste dag: tik op de
  datum opent de kalender van de telefoon; met een muis opent een klik de kalender ook (showPicker).
- Onder de datum een knop terug naar nu: Vandaag, Deze maand, Dit kwartaal of Dit jaar (naar de
  gekozen soort); grijs als je er al staat, blijft staan zodat niets verspringt.

### Zichtbaarheid en invoer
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
- Koppen 46 px met 14 px rechts; pijltjes op één lijn; tekstkolom op alle tabs op 72 px.
- Filterknoppen even breed: een icoon met het aantal (Doen, Artikelen) of met de kortste naam (Instellingen, Wanneer, Herhalen); altijd minstens 6 px lucht aan elke kant.
- "Winkel?" als eigen kaart; voortgangsbalk altijd, ook bij 0 van 0. Lege schermen: "Geen …".
  Een kop die het woord al noemt, toont alleen het getal. Winkelmand leegmaken: kleine turquoise knop.
- Aankopen bijhouden: eigen keuzepaneel in de stijl van de app.
- Op een breed scherm (laptop) staat de inhoud in een kolom van 612 px; de tabknoppen zijn even breed
  (de balk zelf loopt over de hele breedte), zodat ze onder de lijst staan.
- Geen knijpzoom (telefoon en touchpad): dat vergroot alleen het zichtbare deel, waardoor rechts en
  onder (tabbalk) buiten beeld vallen terwijl de browser 100% zegt. Ctrl+ / Ctrl− blijft werken.
- Geen knop in een knop: in elke lijst (artikelen, Boodschappen, acties, winkels, recepten) is de hele
  regel tikbaar, maar alleen de naam (of het afvinkrondje) is de knop; de notitie (tags zijn daar gewone
  tekst, alleen in de band onder de titel tikbaar)
  en de link staat ernaast. Zo zijn ze voor schermlezer en toetsenbord apart te bereiken.

### Performance
- Netwerk: een ronde vraagt alleen id, eTag, tijd en downloadlink op (`$select`); de inhoud alleen als
  de eTag anders is. De naam bij Microsoft hooguit eens per week (en na opnieuw aanmelden). Het aantal
  backups bij Instellingen is onthouden van de laatste keer dat de lijst toch al werd opgehaald.
- Opruimen en aankopen beperken gebeuren ook op de telefoon (bouwModel, zelfde regels en klokcontrole):
  korter bewaren is meteen te zien, ook offline.
- Regels buiten beeld worden niet opgemaakt (`content-visibility:auto`). Lijstregels worden hergebruikt
  zolang hun sleutel gelijk is (`recordSleutel` plus wat het scherm erbij toont).
- Een ronde zonder verandering rekent en tekent niets; na een eigen ronde zonder iets van buiten niet
  opnieuw inlezen. Tijdens het verslepen van een afdeling niet tekenen.
- Bewust zo gelaten: afgeleid() bouwt de lijsten helemaal opnieuw (±30 ms bij 2000 artikelen op een middenklasse telefoon) en
  zoekOpNaam is lineair (alleen bij nieuw/terug).
- Bewust zo gelaten: in een winkel worden de artikelregels van de open afdelingen bij elke tekening
  opnieuw gemaakt, niet hergebruikt. Het zijn er weinig (alleen open afdelingen), en een regel uit het
  geheugen van Artikelen kan niet op twee plekken tegelijk staan.

### Opbouw van de code (uitbreiden)
- Formaat: `MIGRATIES` zet een ouder bestand (ook een backup) stap voor stap om; een optioneel veld
  erbij is geen nieuw formaat (§3).
- Velden: één tabel `SCHEMA` (§3); alle records plat.
- Handelingen: `HANDELINGEN` zegt per soort welke velden een id bevatten (`ids`, `nieuweId`).
- Handeling-bouwers in de kern (review 3.1): `bouwOpDeLijst`, `bouwVanDeLijst`, `bouwWeerOpDeLijst`, `bouwAantal`,
  `bouwAfvinken`, `bouwTerugUitMand`, `bouwWekelijks`, `bouwAfronden` (en `voorBewaren`/`voorTerug`): puur, met
  kerntests en mutaties; de UI kiest wanneer en doet het lokale (mandje, Van de lijst gehaald, Ongedaan maken).
- Klok van de kern op één plek (`kernKlok`, review 3.3); verder krijgt de kern de tijd mee.
- Tests: kern (`thuis-tests.cjs`), schermen (`thuis-dom.cjs`, ook netwerkfouten: vastgelopen download, upload
  gelukt maar antwoord kwijt), opmaak en SW (Chrome), mutaties (`mutaties.py`) en prestaties
  (`test-prestaties.py`: 2000 artikelen, 4x tragere processor, grenzen ±2,5x de stand van 28 nov).
- Ongedaan maken: `omkeren(hs)` op het moment van de wijziging; één `ongedaanMelding`.
- Per telefoon: `KEUZES`. Gedeelde instellingen: `INSTELLINGEN` en `instelling()`.
- Editors: gedeelde `naamFout`, `linkVanInvoer`, `foutMelding`; de editors zelf blijven apart.
- Schermbouwstenen: `bevestigPaneel`, `klapbareKop` (elke kop die open en dicht gaat: kopbalken,
  afdelingen, Elders en Winkelmand; met of zonder knop erin), `sluitMelding`;
  alle iconen in één blok.
- Deelschermen (artikel- en actie-editor, Aankopen, Gedaan, Backups, Logboek): `deelOpen(el, balk)`
  en `deelDicht()`. Ze openen in één laag (`#deel`) boven het tabblad waar je bent; dat tabblad blijft
  staan, dus bij sluiten zijn open afdelingen en scrollpositie er nog. Een editor kan zo vanaf elk
  tabblad openen. Met een deelscherm open tekent alleen dat; het tabblad tekent bij sluiten.
- Opslag: alles met de gedeelde map via `OPSLAG` (nu `ONEDRIVE`): koppel, ophalen, schrijven (met
  voorwaarde), maken (alleen als nieuw), vervangen, lijst, inhoud, inhoudOpNaam, weg. Geen verbinding
  is een kenmerk van de fout (`geenVerbinding`). `nieuweKopie` maakt de kopie.
- Tests: schermtests in benoemde delen (`DEEL=…`), wachten tot de sync rustig is.
- Service worker volgens conventies.md §3: voorvoegsel afgeleid uit CACHE_NAME, oude caches op nummer,
  een fout antwoord bij de installatie wordt afgebroken (body.cancel: de verbinding komt meteen vrij, ook als de server traag is), alle iconen uit het manifest in de cache;
  registreren bij `isSecureContext` (https of lokaal). Tests: `test-sw-*.py`, gelijk aan de andere apps.
- Een omgezet bestand (ouder formaat) wordt pas bij de eerste echte wijziging in het nieuwe formaat geschreven (29 nov):
  alleen kijken blokkeert een telefoon met de oudere versie niet.
- Commentaar in de code legt uit waarom, zonder verwijzingen naar reviewpunten.

### Google Drive later (voorbereid, niet gebouwd)
Een tweede object met dezelfde functies naast `ONEDRIVE`, plus een keuze bij het koppelen. Na te gaan:
- Schrijven met een voorwaarde: Drive API v3 kent geen eTag/If-Match meer (v2 wel). Zonder voorwaarde
  is samen bewerken niet veilig; dus v2 of een andere veilige vorm.
- Aanmelden: nagaan of een browser-app zonder server een vernieuwbare aanmelding krijgt (Microsoft: 24 uur).
- Toegang tot een map van de ander met beperkte rechten (alleen eigen of gekozen bestanden).
- CSP (connect-src) en de aanmeldknop; `aanmelden`, `toegang` en `wieBenIk` zijn nu Microsoft-specifiek.

### Bewust niet
- Seconden in de aankooptijd.
- Een verloren antwoord bij exact gelijktijdig dezelfde wijziging (zeldzaam, één artikel).
- Eigenaren of "wie" bij artikelen, acties en handelingen: alleen datum en tijd (29 nov: ook `opdoor` vervallen). De
  naam van de telefoon staat alleen in het tijdelijke bezig-bestandje.
- "Gekocht vandaag" in plaats van de winkelmand: de mand wordt niet vanzelf leeg (een deel
  vrijdag, de rest zaterdag), dus "vandaag" past niet; de winkelmand blijft.

### Review 29 nov (verwerkt)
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

### Vragen 29 nov (besloten en gebouwd)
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

### Nachtreview 29 nov (eigen review en onafhankelijke review, verwerkt)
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
    dag (`tekenGekocht`, `gekochtAankopen`, `bw.gekochtWeg`).
  - Instelling Weergave › Suggesties (per telefoon, standaard aan; `weergave.suggesties`).
  - Koppen: icoon voor de naam (winkel, afdeling (bordje), artikel (soort, volgt de keuze), actie (klembord)); direct
    na de terugpijl 12 px naar links. Lange naam ingekort (twee regels; met een regel eronder één); tik op het icoon of
    de naam klapt de hele naam open en dicht (`ws.kopVol`, blijft bij opnieuw tekenen, weg bij een andere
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
  - Receptkop: pannetje, ingekort en open te klappen zoals winkel en afdeling (`kopKlik`, `rs.kopVol`).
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
    in een andere winkel; bij zoeken open; `ws.zonderDicht`).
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
  - 3 dec: Winkel? in Boodschappen: de klappijl donker (grijs als de naam) in plaats van wit; Volgorde in Winkels: negen
    puntjes zonder witte achtergrond (aan: paars met vink).
  - 3 dec: Opslaan, prullenbak en de knoppen in vragen 48 px hoog (was 56/54), zo hoog als de invoerbalk, zoals Doen.
  - Opgeruimd: `aankopenBewarenZetten`, de ongebruikte parameter van `kaartB`, verwijzingen naar reviews (R-nummers,
    punten) uit het commentaar; browsertests met datums ten opzichte van vandaag.
- Tests datumbestendig gemaakt: de filtertest ("Deze maand" hoort bij Nu in de laatste week van de maand) en de
  opruimtest van lokale backups (namen ten opzichte van vandaag).

### Opruimen rond eind december 2026 (als beide telefoons zijn bijgewerkt)
- `opdoor` uit het schema (type `vervallen`) en het type zelf.
- De overgang van "gezien" (oude vorm: een lijst; `gezien.overgang`, `gezienOvergang`).
- De regel `kvDel('experiment')` bij het starten.
- Wereldtijd: de overgangsregels voor handelingen zonder wereldtijd (`opMetWereldtijd`, `opWereld`) als beide
  telefoons bij zijn (besloten 29 nov).


## 7b. Veiligheid

- Geen code van anderen (geen bibliotheken, CDN, analytics). Gegevens alleen via
  `textContent` in de pagina, nooit als HTML.
- Content-Security-Policy in de pagina: alleen eigen bestanden; verbindingen
  alleen met Microsoft (aanmelden, Graph, OneDrive-downloads). Geen verwijzer.
- Script-hash (review 6.1, 28 nov): `script-src 'self' 'sha256-…'` in plaats van `'unsafe-inline'`: alleen het eigen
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

## 8. Bewuste afwijkingen van conventies.md (op te nemen in §4)

- Gegevens gaan naar de eigen OneDrive: netwerk en aanmelden.
- De app voegt wijzigingen van twee personen samen (events doet dat bewust
  niet).
- Lokaal eerst met een wachtrij, in plaats van "de tabel is het bestand".
- Toevoegen op een bestaande naam zet het bestaande artikel op de lijst, of
  heropent een afgeronde actie (events ontdubbelt bewust niet).
- Een soorticoon per rij.
- ISO-datums in plaats van de D-sleutel: geen andere app leest dit bestand.
- Drie accentkleuren met een kleurverloop in plaats van één kleur per app.
- Afgeronde hoeken (6px knoppen en velden, 10px kaarten); de andere apps hebben rechte hoeken (29 nov).
- Meldingen met Ongedaan maken verdwijnen na 6 s vanzelf (met aftelbalkje en een
  vinkje om meteen te sluiten); alle andere meldingen blijven tot je ze wegtikt.

Ook: aanvullen in `maak_zips.py`, `README.md` en `nieuwe-chat.txt`, en
controleren of `check_app.py` de app herkent. Token, wachtrij, de
laatste winkel en de koppeling met de map horen in de reset.

## 9. Performance

- Eén keer parsen naar een Map op genormaliseerde naam.
- Na verversen alleen opnieuw tekenen als de eTag veranderde.
- Alleen de gefilterde, zichtbare lijst tekenen.
- Zoeken op een vooraf genormaliseerd veld.
- Het interval voor suggesties alleen herberekenen bij een nieuwe aankoop (per
  dag onthouden).
- Regels van Artikelen hergebruiken: alleen wat veranderde, opnieuw maken.
- Zoeken één keer per toets; acties één keer per wijziging berekenen.
- Na een sync zonder verandering niets opnieuw tekenen.
- Gemeten 28 nov (Chrome, 4× trager ≈ middenklasse telefoon; meetscript perf.py): 300 artikelen: bestand 147 KB,
  ±50 ms per tik, Alle 109 ms. 2000 artikelen: bestand 511 KB, ±190 ms per tik (afgeleid ±30, tekenen ±40, rest
  opslaan), Alle 428 ms (niet per 50), zoeken 30–75 ms per toets, sync-ronde ±130 ms (lezen + schrijven).
- Sync: de tijdsgrens geldt ook voor het lezen van de inhoud; uploaden krijgt 10 s plus 1 s per 25 kB.
  Gewijzigd = anders dan de gelezen tekst (niet het gelezen model nog eens schrijven); na een ronde zonder iets
  van de ander niet opnieuw inlezen en tekenen.
- Zoeken gebruikt de vooraf berekende zoekvorm; normNaam/zoekVorm per naam onthouden.
- Schrijfacties bundelen.

## 10. Risico's en de proef

Het grootste risico is het aanmelden in een geïnstalleerde PWA op Edge en
Android: komt de redirect van Microsoft terug in de app, en niet in een losse
browsertab? Daarom is stap 1 van de bouw een proef: aanmelden, de gedeelde map
via een deellink openen, een bestand lezen en met If-Match schrijven (en
controleren dat er 412 komt bij een tussentijdse wijziging), op Marks telefoon.
Pas daarna wordt de rest gebouwd.
