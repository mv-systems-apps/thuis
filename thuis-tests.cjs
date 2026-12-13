/* Controles voor thuis.html, met node:   node thuis-tests.cjs
   Met APP=<pad> een andere versie controleren (bijvoorbeeld de vorige), om te
   laten zien dat een nieuwe controle daar faalt. Exitcode 1 bij een fout.

   De functies worden uit de scripts van thuis.html geknipt en los uitgevoerd,
   zodat de tests geen browser nodig hebben. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = process.env.APP || path.join(__dirname, 'thuis.html');
const html = fs.readFileSync(APP, 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');

let goed = 0, fout = 0;
/* Het oude regeltje ("3 + 4 Lasagne") als compacte vorm van wat voorVan teruggeeft (alleen voor de tests). */
const vt = (x) => !x.voor.length ? '' : (x.eigen ? x.eigen + ' + ' : '') + x.voor.map((v) => (x.voor.length === 1 && x.opvoor && v.aantal === x.opAantal ? '' : v.aantal + '\u00A0') + v.naam).join(' + ');
/* De receptnotities: [{ naam, notitie }] van de recepten waarvan het ingrediënt een notitie heeft. */
const rnotVan = (x) => x.voor.filter((v) => v.notitie).map((v) => ({ naam: v.naam, notitie: v.notitie }));
/* Ingrediënten als tekst; een lege notitie weggelaten (zoals in het bestand). */
const ingJ = (m) => JSON.stringify(Array.from(m, ([id, x]) => [id, x.notitie ? x : { naam: x.naam, aantal: x.aantal }]));
function controle(naam, fn) {
  try {
    const r = fn();
    if (r === true) { goed++; return; }
    fout++; console.log('FOUT  ' + naam + (r === false || r === undefined ? '' : ' — ' + r));
  } catch (e) {
    fout++; console.log('FOUT  ' + naam + ' — ' + e.message);
  }
}
function gelijk(a, b) { return a === b ? true : 'verwacht ' + JSON.stringify(b) + ', kreeg ' + JSON.stringify(a); }

/* Knipt "function naam(...) { ... }" uit de scripts, door accolades te tellen. */
function functieBron(naam) {
  const m = new RegExp('function\\s+' + naam + '\\s*\\(').exec(scripts);
  if (!m) throw new Error('functie ' + naam + ' niet gevonden');
  let i = scripts.indexOf('{', m.index), diep = 0;
  for (let j = i; j < scripts.length; j++) {
    if (scripts[j] === '{') diep++;
    else if (scripts[j] === '}' && --diep === 0) return scripts.slice(m.index, j + 1);
  }
  throw new Error('functie ' + naam + ' niet afgesloten');
}
function laad(...namen) {
  const ctx = vm.createContext({ btoa: (s) => Buffer.from(s, 'binary').toString('base64'), TextEncoder });
  vm.runInContext(namen.map(functieBron).join('\n'), ctx);
  return ctx;
}

/* ---------- browserherkenning ---------- */
const UA = {
  edgeAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.2903.87',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
  edgeDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86'
};
controle('Edge op Android heet Edge (niet Chrome)', () => gelijk(laad('browserNaam').browserNaam(UA.edgeAndroid), 'Edge'));
controle('Chrome op Android heet Chrome', () => gelijk(laad('browserNaam').browserNaam(UA.chromeAndroid), 'Chrome'));
controle('Samsung Internet herkend', () => gelijk(laad('browserNaam').browserNaam(UA.samsung), 'Samsung Internet'));
controle('Edge op Windows heet Edge', () => gelijk(laad('browserNaam').browserNaam(UA.edgeDesktop), 'Edge'));

/* ---------- deellink naar /shares-sleutel ---------- */
controle('deellink wordt u!<base64url> zonder opvulling', () => {
  const link = 'https://1drv.ms/f/c/0123456789abcdef/IgBvoorbeeld?e=a1b2';
  const verwacht = 'u!' + Buffer.from(link).toString('base64url');
  return gelijk(laad('base64url', 'deelSleutel').deelSleutel('  ' + link + ' '), verwacht);
});

/* ---------- duur ---------- */
controle('duurTekst onder het uur', () => gelijk(laad('duurTekst').duurTekst(45 * 60000), '45 min'));
controle('duurTekst boven het uur', () => gelijk(laad('duurTekst').duurTekst(90 * 60000), '1 u 30 min'));
controle('duurTekst nooit negatief', () => gelijk(laad('duurTekst').duurTekst(-5 * 60000), '0 min'));

/* ---------- service worker ---------- */
const swPad = path.join(path.dirname(APP), 'sw-thuis.js');
controle('service worker: eigen cachenaam en thuis.html in de verplichte lijst', () => {
  const sw = fs.readFileSync(swPad, 'utf8');
  if (!/const CACHE_NAME = 'thuis-v' \+ CACHE_VERSION;/.test(sw)) return 'cachenaam is niet thuis-v<n>';
  return /const VERPLICHT = \['\.\/thuis\.html'\];/.test(sw) || 'thuis.html staat niet in VERPLICHT';
});


/* ================= kern: bestand en samenvoegen ================= */
function kern() {
  const m = /\/\* == kern == \*\/([\s\S]*?)\/\* == einde kern == \*\//.exec(scripts);
  if (!m) throw new Error('kernblok ontbreekt');
  /* De klok staat vast op 26 nov 2026 (jaartal alleen als het niet dit jaar is), zodat de tests ook volgend jaar kloppen. */
  class VasteDatum extends Date { constructor(...a) { super(...(a.length ? a : [2026, 10, 26, 12, 0])); } static now() { return new VasteDatum().getTime(); } }
  const ctx = vm.createContext({ TextDecoder, Intl, Map, Set, Date: VasteDatum, JSON, URL });
  /* Alles wat de kern bovenin definieert (functies, const en let op het hoogste niveau) komt vanzelf in __k: geen
     handlijst die bij elke nieuwe functie mee moet. */
  const namen = [...new Set([...m[1].matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:const|let)\s+([A-Za-z_$][\w$]*)/gm)].map((x) => x[1] || x[2]))];
  vm.runInContext(m[1] + '\n;this.__k = { ' + namen.join(', ') + ' };', ctx);
  return ctx.__k;
}
const K = kern();
/* Zoeken zoals de app: de zoeker voor een term op naam en notitie. */
function zoekPast(naam, notitie, term) { return K.zoeker(term)(naam, notitie); }
const NU = new Date(2026, 10, 21, 10, 0); // za 21-11-2026 10:00 lokale tijd
/* Een bestand opbouwen: B({ winkels, artikelen, ... }) → JSON-tekst met versie. */
const B = (delen) => JSON.stringify(Object.assign({ versie: K.FORMAAT }, delen));
const lees = (delen) => { const r = kern().leesBestand(typeof delen === 'string' ? delen : B(delen)); if (!r.ok) throw new Error(r.reden + ' ' + (r.detail || '')); return r.model; };
const uit = (k, m) => JSON.parse(k.schrijfBestand(m));
const H = (x) => Object.assign({ t: '2026-11-21T10:00' }, x);
const VB = {
  instellingen: {},
  winkels: {
    ah001: { naam: 'Albert Heijn', afdelingen: [{ id: 'agf01', naam: 'Groente & fruit' }, { id: 'zui01', naam: 'Zuivel' }] },
    plu01: { naam: 'Plus', afdelingen: [{ id: 'koe02', naam: 'Koeling' }] },
    gam01: { naam: 'Gamma', afdelingen: [{ id: 'ijz03', naam: 'IJzerwaren' }] }
  },
  artikelen: {
    ban01: { naam: 'Bananen', soort: 'wekelijks', ligt: { ah001: 'agf01' }, gekocht: ['2026-11-07T00:00', '2026-11-14T00:00'] },
    mel01: { naam: 'Melk', soort: 'wekelijks', ligt: { ah001: 'zui01', plu01: 'koe02' }, op: '2026-11-14T06:00' },
    sch01: { naam: 'Schroeven', soort: 'eenmalig', ligt: { gam01: 'ijz03' }, op: '2026-11-20T09:00' },
    cad01: { naam: 'Cadeau', soort: 'eenmalig', op: '2026-11-20T09:00' },
    kof01: { naam: 'Koffie', soort: 'regelmatig', ligt: { ah001: '' }, gekocht: ['2026-10-03T00:00', '2026-10-24T00:00'] }
  },
  acties: { act01: { naam: 'Schilder bellen', notitie: 'na 17 uur' } }
};

/* ---------- lokale backup: CSV en opruimen ---------- */
const VB_CSV = () => { const m = lees(Object.assign({}, VB, {
  recepten: { rec01: { naam: 'Pizza', notitie: '#Italiaans', ingredienten: { ing01: { naam: 'Bloem', aantal: '2', notitie: '150g per persoon' } } } },
  acties: { act01: { naam: 'Schilder bellen', notitie: 'na 17 uur; "dringend"\nanders morgen', datum: '2026-11-24', herhaal: 'week' }, act02: { naam: '=SOM(A1)', notitie: '-5 graden' } },
  aankopen: { k0001: { naam: 'Melk', tijd: '2026-11-14T10:05', winkel: 'plu01' }, k0002: { naam: 'Brood', tijd: '2026-11-15T09:00', winkel: 'weg01', onzeker: '1' } },
  afgerond: { h0001: { naam: 'Ramen lappen', tijd: '2026-11-20T15:30', notitie: 'ook boven', datum: '2026-11-20', herhaal: 'maand' } } })); return m; };
controle('CSV: BOM, puntkomma\'s, kop en een regel per winkel/afdeling/artikel/recept/ingrediënt/actie/aankoop/gedaan', () => {
  const t = K.backupCsv(VB_CSV()), r = t.slice(1).split('\r\n');
  const soorten = r.slice(1).filter(Boolean).map((x) => x.split(';')[0]);
  const tel = (s) => soorten.filter((x) => x === s).length;
  return gelijk([t.charCodeAt(0) === 0xFEFF, r[0], tel('Winkel'), tel('Afdeling'), tel('Artikel'), tel('Recept'), tel('Ingrediënt'), tel('Aankoop'), tel('Afgerond'), t.endsWith('\r\n')].join('|'),
    'true|soort;naam;bij;type;winkel;aantal;hoeveel;deze keer;notitie;link;datum;status|3|4|5|1|1|2|1|true');
});
controle('CSV: namen in plaats van id\'s (winkel › afdeling, recept bij ingrediënt, winkel bij aankoop; verdwenen winkel = ?)', () => {
  const t = K.backupCsv(VB_CSV());
  const ok = [/\nArtikel;Melk;;wekelijks;Albert Heijn › Zuivel \| Plus › Koeling;;;;;;;op de lijst\r/, /\nIngrediënt;Bloem;Pizza;;;2;;;150g per persoon;;;\r/, /\nAankoop;Melk;;;Plus;;;;;;14-11-2026 10:05;\r/,
    /\nAankoop;Brood;;;\?;;;;;;15-11-2026 09:00;winkel onzeker\r/, /\nAfgerond;Ramen lappen;;elke maand;;;;;ook boven;;20-11-2026 15:30;voor 20-11-2026\r/, /\nAfdeling;Zuivel;Albert Heijn;;;2;;;;;;\r/, /\nArtikel;Bananen;;wekelijks;Albert Heijn › Groente & fruit;;;;;;14-11-2026 00:00;\r/];
  const mist = ok.filter((x) => !x.test(t)).map(String);
  return !mist.length && !/ah001|plu01|k0001|rec01/.test(t) || mist.join(' ');
});
controle('CSV: notitie met ; " en een regeleinde in één cel; formules onschadelijk (=, -5)', () => {
  const t = K.backupCsv(VB_CSV());
  return gelijk([/;"na 17 uur; ""dringend""\nanders morgen";/.test(t), /\nActie;'=SOM\(A1\);/.test(t), /;'-5 graden;/.test(t), K.csvCel('- lijstje'), K.csvCel('- 1+1'), K.csvCel('a;b')].join('|'), "true|true|true|'- lijstje|'- 1+1|\"a;b\"");
});
controle('lokale backup: naam met datum en tijd', () => gelijk(K.lokaalStam(new Date(2026, 10, 28, 9, 5)), 'thuis_lokaal_20261128_0905'));
controle('lokale backup opruimen: deze maand 2 per week, daarvoor 2 per maand, ouder dan de termijn weg, json en csv samen, andere bestanden nooit', () => {
  const st = ['20261128_0900', '20261127_2000', '20261126_0800', '20261120_1000', '20261102_1000', '20261030_1000', '20261015_1000', '20261001_1000', '20260810_1000', '20260520_1000'];
  const namen = st.flatMap((x) => ['thuis_lokaal_' + x + '.json', 'thuis_lokaal_' + x + '.csv']).concat(['thuis.json', 'thuis_backup_20261101.json', 'thuis_lokaal_20261128_0900.txt', 'mijn.csv']);
  const weg = (p, m) => [...new Set(K.lokaalOpruimen(namen, new Date(2026, 10, 28, 12, 0), p, m).map((n) => n.slice(13, 26)))].join(',');
  return gelijk([weg('w', 12), weg('w', 3), weg('m', 12), K.lokaalOpruimen(namen, new Date(2026, 10, 28, 12, 0), 'w', 12).length].join(' / '),
    '20261001_1000,20261126_0800 / 20260520_1000,20260810_1000,20261001_1000,20261126_0800 / 20261001_1000,20261102_1000,20261120_1000,20261126_0800 / 4');
});

/* ---------- bestand ---------- */
controle('bestand: lezen en terugschrijven verliest niets', () => {
  const o = uit(K, lees(VB));
  const opSleutel = (x) => Object.keys(x).sort().map((k) => k + JSON.stringify(x[k])).join();
  return gelijk(['winkels', 'artikelen', 'acties', 'instellingen'].map((d) => opSleutel(o[d])).join('|'), ['winkels', 'artikelen', 'acties', 'instellingen'].map((d) => opSleutel(VB[d])).join('|'));
});
controle('bestand: precies deze opmaak (versie, één record per regel op naam, lege delen kort)', () => gelijk(
  K.schrijfBestand(lees({ winkels: { w2222: { naam: 'Plus' }, w1111: { naam: 'AH', afdelingen: [{ id: 'a1111', naam: 'Zuivel' }] } }, artikelen: { p1111: { naam: 'Melk', soort: 'wekelijks', ligt: { w1111: 'a1111', w2222: '' }, gekocht: ['2026-11-14T00:00'] } } })),
  '{\n"versie": "' + K.FORMAAT + '",\n"instellingen": {},\n"winkels": {\n "w1111": {"naam":"AH","afdelingen":[{"id":"a1111","naam":"Zuivel"}]},\n "w2222": {"naam":"Plus"}\n},\n' +
  '"artikelen": {\n "p1111": {"naam":"Melk","soort":"wekelijks","ligt":{"w1111":"a1111","w2222":""},"gekocht":["2026-11-14T00:00"]}\n},\n"recepten": {},\n"acties": {}\n}\n'));
controle('bestand: schrijven is stabiel', () => { const een = K.schrijfBestand(lees(VB)); return gelijk(K.schrijfBestand(K.leesBestand(een).model), een); });
controle('bestand: BOM genegeerd bij lezen, nooit geschreven', () => { const r = K.leesBestand('﻿' + B({})); return gelijk(r.ok + '|' + (K.schrijfBestand(r.model).charCodeAt(0) === 0xFEFF), 'true|false'); });
controle('bestand: geen geldige UTF-8 wordt niet gelezen', () => gelijk(K.leesBestand(new Uint8Array([0x7B, 0x7D, 0xFF])).reden, 'geen-utf8'));
controle('bestand: kapotte JSON wordt niet gelezen', () => gelijk([K.leesBestand('{"versie": "' + K.FORMAAT + '", "artikelen": {').reden, K.leesBestand('[1]').reden].join(), 'geen-json,geen-json'));
controle('bestand: versie — nieuwer weigert (melding bijwerken), ouder zonder omzetting ook, ontbrekend ook; leeg is niet geldig', () => gelijk(
  [K.leesBestand('{"versie": "FFFFFFFF-FFFF"}').reden, K.leesBestand('{"versie": "1352902-3FF"}').reden, K.leesBestand('{}').reden, K.leesBestand('').reden, K.leesBestand(' \n').reden].join(),
  'nieuwer-formaat,ouder-formaat,onbekend-formaat,leeg,leeg'));
controle('ronde: een leeg bestand op OneDrive wordt niet overschreven', () => {
  const r = K.synchroniseer('', [{ actie: 'nieuw', soort: 'artikel', id: 'mel01', velden: { naam: 'Melk' } }], NU);
  return gelijk(r.ok + '|' + r.reden + '|' + (r.tekst === undefined), 'false|leeg|true');
});
/* Een deel dat niet klopt (of een instelling) maakt het bestand onleesbaar; één record dat niet klopt wordt
   overgeslagen en ongewijzigd bewaard (kapot). */
const kapotOf = (r) => (r.ok ? 'kapot' + r.model.kapot.length : r.reden);
const OPBOUW_DEEL = [['artikelen is een lijst', { artikelen: [] }], ['instelling geen object', { instellingen: { nietOpLijst: '1m' } }]];
for (const [naam, delen] of OPBOUW_DEEL) {
  controle('bestand: verkeerde opbouw van een deel wordt niet gelezen (dan schrijft de app niets) — ' + naam, () => gelijk(K.leesBestand(B(delen)).reden, 'onjuiste-opbouw'));
}
const OPBOUW = [
  ['artikel is tekst', { artikelen: { p1111: 'Melk' } }],
  ['artikel zonder naam', { artikelen: { p1111: { soort: 'eenmalig' } } }],
  ['onbekende soort', { artikelen: { p1111: { naam: 'Melk', soort: 'maandelijks' } } }],
  ['op is een getal', { artikelen: { p1111: { naam: 'Melk', op: 5 } } }],
  ['gekocht geen datums', { artikelen: { p1111: { naam: 'Melk', gekocht: ['gisteren'] } } }],
  ['ligt is een lijst', { artikelen: { p1111: { naam: 'Melk', ligt: ['w1111'] } } }],
  ['afdelingen geen lijst', { winkels: { w1111: { naam: 'AH', afdelingen: 'Zuivel' } } }],
  ['dubbele afdeling-id', { winkels: { w1111: { naam: 'AH', afdelingen: [{ id: 'a1111', naam: 'X' }, { id: 'a1111', naam: 'Y' }] } } }],
  ['ongeldige id (__proto__)', { winkels: { __proto__x: { naam: 'AH' } } }],
  ['actie-veld geen tekst', { acties: { a1111: { naam: 'Bellen', notitie: 3 } } }]
];
for (const [naam, delen] of OPBOUW) {
  controle('bestand: één record dat niet klopt wordt overgeslagen en ongewijzigd teruggeschreven — ' + naam, () => {
    const r = K.leesBestand(B(Object.assign({ winkels: { goed1: { naam: 'Goed' } } }, delen.winkels ? { winkels: Object.assign({ goed1: { naam: 'Goed' } }, delen.winkels) } : delen)));
    const k = Object.keys(delen)[0], id = Object.keys(delen[k])[0];
    const terug = r.ok && JSON.parse(K.schrijfBestand(r.model));
    return gelijk(kapotOf(r) + '|' + (r.ok && !K.verzameling(r.model, K.DEEL[k]).has(id)) + '|' + (r.ok && r.model.winkels.has('goed1')) + '|' + (terug && JSON.stringify(terug[k][id]) === JSON.stringify(delen[k][id])), 'kapot1|true|true|true');
  });
}
controle('bestand: een instelling met een waarde die niet klopt: standaard gebruikt, waarde ongewijzigd teruggeschreven', () => {
  const r = K.leesBestand(B({ instellingen: { aankopen: { bewaren: 'veel' }, nietOpLijst: { bewaren: '1m' } } }));
  const terug = r.ok && JSON.parse(K.schrijfBestand(r.model));
  return gelijk([kapotOf(r), r.ok && K.instelling(r.model, 'aankopen', 'bewaren'), r.ok && K.instelling(r.model, 'nietOpLijst', 'bewaren'),
    terug && terug.instellingen.aankopen.bewaren].join('|'), 'kapot1|500|1m|veel');
});
controle('bestand: onzichtbare tekens en richtingstekens in een naam: weggehaald (en dus teruggeschreven); een kapotte naam ingekort in het logboek', () => {
  const r = K.leesBestand(B({ artikelen: { p1111: { naam: 'Mel\u202Ek\u200B' } }, acties: { a1111: { naam: 'x'.repeat(200) + '\u202E', datum: 'gisteren' } } }));
  const s = K.synchroniseer(B({ artikelen: { p1111: { naam: 'Mel\u202Ek' } } }), [], NU);
  return gelijk([r.model.artikelen.get('p1111').naam, r.model.rechtgezet > 0, s.gewijzigd, /"naam":"Melk"/.test(s.tekst),
    r.model.opgelost.filter((x) => /klopt niet/.test(x)).every((x) => x.length < 200)].join(), 'Melk,true,true,true,true');
});
controle('bestand: een onbekend veld "__proto__" in een afdeling, ingrediënt of recept bij een artikel blijft bewaard', () => {
  const tekst = '{"versie": "' + K.FORMAAT + '", "winkels": {"w1111": {"naam": "AH", "afdelingen": [{"id": "a1111", "naam": "Z", "__proto__": {"x": 1}}]}},' +
    ' "recepten": {"r1111": {"naam": "Soep", "ingredienten": {"i1111": {"naam": "Ui", "aantal": "1", "__proto__": {"y": 2}}}}},' +
    ' "artikelen": {"p1111": {"naam": "Ui", "op": "2026-11-20T10:00", "voor": {"r1111": {"naam": "Soep", "aantal": "1", "ing": "i1111", "__proto__": {"z": 3}}}}}}';
  const uitTekst = K.schrijfBestand(K.leesBestand(tekst).model);
  return gelijk([/"__proto__":\{"x":1\}/.test(uitTekst), /"__proto__":\{"y":2\}/.test(uitTekst), /"__proto__":\{"z":3\}/.test(uitTekst), ({}).x].join(), 'true,true,true,');
});
controle('bestand: een id "__proto__" (ook als sleutel in JSON) wordt geweigerd, niets vervuild', () => {
  const r = K.leesBestand('{"versie": "' + K.FORMAAT + '", "winkels": {"__proto__": {"naam": "X"}}}');
  return gelijk(r.reden + '|' + ({}).naam, 'onjuiste-opbouw|undefined');
});
controle('bestand: onbekende delen en velden blijven staan', () => {
  const o = uit(K, lees({ artikelen: { p1111: { naam: 'Thee', kleur: 'groen', maat: { l: 2 } } }, winkels: { w1111: { naam: 'AH', afdelingen: [{ id: 'a1111', naam: 'Z', kleur: 'rood' }], open: '8-20' } }, toekomst: [1, 2] }));
  return gelijk(JSON.stringify([o.artikelen.p1111, o.winkels.w1111, o.toekomst]),
    '[{"naam":"Thee","soort":"eenmalig","kleur":"groen","maat":{"l":2}},{"naam":"AH","afdelingen":[{"id":"a1111","naam":"Z","kleur":"rood"}],"open":"8-20"},[1,2]]');
});
controle('bestand: verwijzing naar een verdwenen winkel of afdeling wordt stil rechtgezet (en gelogd)', () => {
  const m = lees({ winkels: { w1111: { naam: 'AH', afdelingen: [{ id: 'a1111', naam: 'Z' }] } }, artikelen: { p1111: { naam: 'Melk', ligt: { w1111: 'a9999', w9999: '' } } } });
  return gelijk(JSON.stringify(uit(K, m).artikelen.p1111.ligt) + '|' + m.opgelost.length, '{"w1111":""}|2');
});
controle('bestand: ; | : = en " in namen zijn geen probleem', () => {
  const n = 'AH: 1+1=2; "x" | y';
  return gelijk(uit(K, K.leesBestand(K.schrijfBestand(lees({ winkels: { w1111: { naam: n } } }))).model).winkels.w1111.naam, n);
});
controle('id: vijf tekens zonder 0 o 1 l i, uniek binnen het model', () => {
  const m = lees({ winkels: { aaaaa: { naam: 'X' } } });
  let i = 0; const reeks = [[0, 0, 0, 0, 0], [1, 2, 3, 4, 5]];
  const id = K.maakId(m, () => reeks[i++]);
  return gelijk(id + '|' + /^[a-hj-km-np-z2-9]{5}$/.test(id), 'bcdef|true');
});
controle('id: ook uniek tegenover ingrediënten van recepten', () => {
  const m = lees({ recepten: { r2222: { naam: 'Soep', ingredienten: { aaaaa: { naam: 'Prei', aantal: '1' } } } } });
  let i = 0; const reeks = [[0, 0, 0, 0, 0], [1, 2, 3, 4, 5]];
  return gelijk(K.maakId(m, () => reeks[i++]), 'bcdef');
});
controle('notitie: meer regels blijven; per regel opgeschoond, geen lege regels aan begin/eind, hooguit één lege regel', () =>
  gelijk(JSON.stringify(K.schoonNotitie('\n\n  Halfvol  \r\nNiet  de grote\n\n\n\nVraag <b>Sanne</b>\n\n')), JSON.stringify('Halfvol\nNiet de grote\n\nVraag Sanne')));
controle('notitie: een losse "#" onderaan (na de knop Tag niets getypt) valt weg; een # midden in de tekst of een tag blijft', () =>
  gelijk(JSON.stringify(['nummer\n#', 'nummer\n#\n\n#', '#', 'a\n#\nb', 'a #tag\n#zuivel'].map(K.schoonNotitie)), JSON.stringify(['nummer', 'nummer', '', 'a\n#\nb', 'a #tag\n#zuivel'])));
controle('invoer: stuurtekens en spaties opgeschoond', () => gelijk(K.schoonTekst('  Melk;\nhalfvol | 1 L  '), 'Melk; halfvol | 1 L'));
controle('naam vergelijken: hoofdletters, spaties en NFC', () => gelijk(K.normNaam('  Crème   Fraîche ') === K.normNaam('crème fraîche'), true));

/* ---------- samenvoegen ---------- */
controle('kerntests: alles wat de kern bovenin definieert is vanzelf bereikbaar (geen handlijst)', () => gelijk([typeof K.FORMAAT, typeof K.bouwDezeKeerTerug, typeof K.recordMetWijzigingen, Object.keys(K).length > 200].join(), 'string,function,function,true'));
controle('de regels per artikelveld staan in SCHEMA (voorwaarde, naZet, bijGelijk, rechtzet), niet als losse uitzonderingen in handelZet of rechtzetten', () => {
  const zet = functieBron('handelZet'), recht = functieBron('rechtzetten');
  const losZet = (zet.match(/h\.veld === '(?!naam'|op')\w+'/g) || []), losRecht = (recht.match(/a\.(opvraag|opaantal|opvoor|wegtijd) &&/g) || []);
  /* In twee richtingen: elk veld in de lijst heeft een rechtzet, en elke rechtzet staat in de lijst (anders draait hij nooit). */
  const metRechtzet = Object.keys(K.SCHEMA.artikel).filter((k) => typeof K.SCHEMA.artikel[k].rechtzet === 'function');
  const haken = K.ARTIKEL_RECHTZET.every((k) => metRechtzet.includes(k)) && metRechtzet.every((k) => K.ARTIKEL_RECHTZET.includes(k));
  return gelijk([losZet.join(), losRecht.join(), haken].join('|'), '||true');
});
controle('synchroniseren besluit na ophalen (geen toegang, verplaatst, weg, opnieuw aangemaakt, niets veranderd) en na de ronde', () => {
  const b = (o) => K.besluitNaOphalen(Object.assign({ itemId: 'f1', klaar: 0, bytes: false, overslaan: 'x', sleutel: 'y' }, o));
  const na = [b({ geenToegang: true }), b({ verplaatst: true }), b({ weg: true }), b({ opnieuw: true, kopieLeesbaar: true }), b({ opnieuw: true }), b({ opnieuw: true, opnieuwOk: 'f1', kopieLeesbaar: true }),
    b({ overslaan: 'y', sleutel: 'y' }), b({ overslaan: 'y', sleutel: 'y', klaar: 1 }), b({ overslaan: 'y', sleutel: 'y', bytes: true }), b({})].join();
  const r = [K.besluitNaRonde({ ok: false }), K.besluitNaRonde({ ok: true, klokVerdacht: true }, false), K.besluitNaRonde({ ok: true, klokVerdacht: true, gewijzigd: true }, true), K.besluitNaRonde({ ok: true, gewijzigd: false })].join();
  return gelijk(na + '|' + r, 'geenToegang,verplaatst,maken,opnieuwVragen,verwerkenNieuw,verwerken,overslaan,verwerken,verwerken,verwerken|onleesbaar,peilen,schrijven,gelijk');
});
controle('herstelrecords (terug) worden buiten de kern nooit met de hand opgebouwd (altijd recordNaarJson of recordMetWijzigingen)', () => {
  const ui = scripts.split('/* == einde kern == */')[1] || '';
  const fout = ui.split('\n').filter((l) => /const record = \{|record: \{/.test(l));
  return !fout.length || fout.join(' / ');
});
controle('"2 eieren" en "twee bananen" = aantal als het artikel bestaat; anders blijft het de naam', () => {
  const best = (n) => ['eieren', 'bananen'].indexOf(n.toLowerCase()) !== -1;
  const t = ['2 eieren', 'twee bananen', '4 seizoenen thee', '2 eieren'].map((x, i) => { const u = K.naamUitlezen(x, i === 3 ? () => false : best); return u.naam + ':' + u.aantal; }).join('|');
  return gelijk(t, 'eieren:2|bananen:2|4 seizoenen thee:0|2 eieren:0');
});
controle('tegelijk afgevinkt op twee telefoons → één aankoop (de tweede vervalt stil); een volgende keer telt wel', () => {
  const k = kern(), doe = (hs) => { for (const h of hs) k.pasToe(m, H(h)); }; const m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-21T09:00' } } });
  const a = k.artikelLijst(m)[0];
  const tel1 = k.bouwAfvinken(a, { nu: '2026-11-21T10:00', aankoop: 'k1111', winkel: '' });
  const tel2 = k.bouwAfvinken(a, { nu: '2026-11-21T10:01', aankoop: 'k2222', winkel: '' });
  doe(tel1); doe(tel2);
  const na = m.aankopen.size;
  doe([{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-28T09:00' }]);
  doe(k.bouwAfvinken(k.artikelLijst(m)[0], { nu: '2026-11-28T10:00', aankoop: 'k3333', winkel: '' }));
  return gelijk(na + '|' + m.aankopen.size, '1|2');
});
controle('aankoop blijft als de ander het intussen alleen van de lijst haalde (of eraf en er weer op): niet stil weg', () => {
  const T = '2026-11-21T09:00';
  const run = (ander) => {
    const k = kern(), m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: T } } });
    const mijn = k.bouwAfvinken(k.artikelLijst(m)[0], { nu: '2026-11-21T10:00', aankoop: 'k1111', winkel: '' });
    for (const h of ander) k.pasToe(m, H(h));
    const st = mijn.map((h) => k.pasToe(m, H(h)).status);
    return st[0] + ':' + m.aankopen.size;
  };
  const eraf = [{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: T, nieuw: '' }];
  const weerOp = eraf.concat([{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:59' }]);
  return gelijk(run(eraf) + '|' + run(weerOp), 'ok:1|ok:1');
});
controle('afvinken, terugtikken en weer afvinken terwijl de ander ook afvinkt → één aankoop', () => {
  const k = kern(), T = '2026-11-21T09:00';
  const m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: T } } });
  const a = k.artikelLijst(m)[0];
  const ander = k.bouwAfvinken(a, { nu: '2026-11-21T10:16', aankoop: 'k9999', winkel: '' });
  /* Mijn telefoon (offline): afvinken, terug uit de mand, weer afvinken; pas daarna komt het binnen. */
  const m2 = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: T } } }), k2 = kern(), mijn = [];
  const v1 = k2.bouwAfvinken(k2.artikelLijst(m2)[0], { nu: '2026-11-21T10:00', aankoop: 'k1111', winkel: '' });
  v1.forEach((h) => { k2.pasToe(m2, H(h)); mijn.push(h); });
  const mand = { id: 'mel01', naam: 'Melk', op: T, aankoop: 'k1111', datum: '2026-11-21' };
  const tg = k2.bouwTerugUitMand(mand, k2.artikelLijst(m2)[0], m2.aankopen, '2026-11-21T10:05');
  tg.forEach((h) => { k2.pasToe(m2, H(h)); mijn.push(h); });
  const v2 = k2.bouwAfvinken(k2.artikelLijst(m2)[0], { nu: '2026-11-21T10:06', aankoop: 'k2222', winkel: '' });
  v2.forEach((h) => mijn.push(h));
  ander.forEach((h) => k.pasToe(m, H(h)));
  mijn.forEach((h) => k.pasToe(m, H(h)));
  return gelijk(String(m.aankopen.size), '1');
});
controle('weer op de lijst (offline terug uit de mand) wint niet van een latere aankoop door de ander: weeraf', () => {
  const k = kern(), T = '2026-11-21T08:00';
  const m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: T } } });
  /* De ander koopt het om 10:16 (wereldtijd in tu). */
  k.bouwAfvinken(k.artikelLijst(m)[0], { nu: '2026-11-21T10:16', aankoop: 'k9999', winkel: '' }).forEach((h) => k.pasToe(m, Object.assign(H(h), { tu: '2026-11-21T09:16' })));
  /* Ik zette het om 10:05 terug op de lijst (offline); komt pas nu binnen. */
  const r1 = k.pasToe(m, Object.assign(H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: T }), { tu: '2026-11-21T09:05' })).status;
  /* Later (10:30) weer op zetten mag wel. */
  const r2 = k.pasToe(m, Object.assign(H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T10:30' }), { tu: '2026-11-21T09:30' })).status;
  return gelijk([r1, r2].join('|'), 'weeraf|ok');
});
controle('allebei offline hetzelfde artikel aangemaakt → wat de eerste leeg liet, vult de tweede aan (verpakking, hoeveelheid, aantal deze keer); wat beide invulden blijft van de eerste', () => {
  const k = kern(); const m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'eenmalig', aantal: '2', op: '2026-11-21T09:00' } } });
  k.pasToe(m, H({ actie: 'nieuw', soort: 'artikel', id: 'xyz98', velden: { naam: 'melk', soort: 'wekelijks', aantal: '3', verp: 'pak', hoeveel: '1000 ml', notitie: 'halfvol', opaantal: '4', op: '2026-11-21T09:30' } }));
  const j = uit(k, m).artikelen.mel01;
  return gelijk([j.soort, j.aantal, j.verp, j.hoeveel, j.notitie, j.opaantal, j.op].join('|'), 'eenmalig|2|pak|1000 ml|halfvol|4|2026-11-21T09:00');
});
controle('nieuw: twee telefoons maken offline allebei "melk" → samengevoegd, en hij komt op de lijst', () => {
  const k = kern(); const m = lees({ artikelen: { mel01: { naam: 'Melk' } } });
  const { resultaten, alias } = k.pasAllesToe(m, [
    H({ actie: 'nieuw', soort: 'artikel', id: 'xyz99', velden: { naam: ' melk ', op: '2026-11-21T10:00' } }),
    H({ actie: 'gekocht', soort: 'artikel', id: 'xyz99', datum: '2026-11-21T00:00' })
  ]);
  return gelijk(resultaten.map((r) => r.status).join() + '|' + alias.get('xyz99') + '|' + JSON.stringify(uit(k, m).artikelen),
    'samengevoegd,ok|mel01|{"mel01":{"naam":"Melk","soort":"eenmalig","op":"2026-11-21T10:00","gekocht":["2026-11-21T00:00"]}}');
});
controle('nieuw: zelfde id nogmaals is "al"', () => {
  const k = kern(); const m = lees(VB);
  return gelijk(k.pasToe(m, H({ actie: 'nieuw', soort: 'winkel', id: 'ah001', velden: { naam: 'Albert Heijn' } })).status, 'al');
});
controle('zet: allebei op de lijst is geen botsing', () => gelijk(kern().pasToe(lees(VB), H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:58' })).status, 'al'));
controle('zet: echte botsing wint de laatste, met de vorige waarde', () => {
  const k = kern(); const m = lees(VB);
  const r = k.pasToe(m, H({ actie: 'zet', soort: 'actie', id: 'act01', veld: 'notitie', oud: '', nieuw: 'nummer in mail' }));
  return gelijk(r.status + '|' + r.vorige + '|' + uit(k, m).acties.act01.notitie, 'botsing|na 17 uur|nummer in mail');
});
controle('zet: alleen bekende velden (geen afdelingen overschrijven met tekst)', () => {
  const k = kern(); const m = lees(VB);
  return gelijk([k.pasToe(m, H({ actie: 'zet', soort: 'winkel', id: 'ah001', veld: 'afdelingen', oud: '', nieuw: 'x' })).status,
    k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'soort', oud: 'wekelijks', nieuw: 'soms' })).status].join(), 'vervallen,vervallen');
});
controle('hernoemen: alleen de naam verandert, verwijzingen blijven kloppen (zelfde id)', () => {
  const k = kern(); const m = lees(VB);
  k.pasToe(m, H({ actie: 'zet', soort: 'winkel', id: 'ah001', veld: 'naam', oud: 'Albert Heijn', nieuw: 'AH' }));
  const o = uit(k, m);
  return gelijk(o.winkels.ah001.naam + '|' + JSON.stringify(o.artikelen.mel01.ligt), 'AH|{"ah001":"zui01","plu01":"koe02"}');
});
controle('hernoemen naar een bezette naam vervalt', () => gelijk(kern().pasToe(lees(VB), H({ actie: 'zet', soort: 'winkel', id: 'plu01', veld: 'naam', oud: 'Plus', nieuw: 'albert heijn' })).reden, 'naam-bezet'));
controle('handeling op een verwijderd artikel vervalt (geen zombie)', () => {
  const k = kern(); const m = lees(VB);
  k.pasToe(m, H({ actie: 'weg', soort: 'artikel', id: 'kof01' }));
  const r = k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'kof01', veld: 'op', oud: '', nieuw: '2026-11-21T10:00' }));
  return gelijk(r.status + '|' + ('kof01' in uit(k, m).artikelen), 'vervallen|false');
});
controle('gekocht: laatste zes, gesorteerd, zonder dubbele; nietGekocht haalt weg', () => {
  const k = kern(); const m = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-01-01T00:00', '2026-02-01T00:00', '2026-03-01T00:00', '2026-04-01T00:00', '2026-05-01T00:00', '2026-06-01T00:00'] } } });
  k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T00:00' }));
  k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T00:00' }));
  const a = uit(k, m).artikelen.kaa01.gekocht.join();
  k.pasToe(m, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T00:00' }));
  return gelijk(a + '|' + uit(k, m).artikelen.kaa01.gekocht.length, '2026-02-01T00:00,2026-03-01T00:00,2026-04-01T00:00,2026-05-01T00:00,2026-06-01T00:00,2026-11-21T00:00|5');
});

controle('gekocht met tijd (15): één per dag, de eerste met zijn tijd; nietGekocht haalt precies die weg', () => {
  const k = kern(); const m = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-01T00:00', '2026-11-08T09:30'] } } });
  k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15' }));
  const r2 = k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T18:00' }));
  const a = uit(k, m).artikelen.kaa01.gekocht.join();
  k.pasToe(m, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15' }));
  const fout = k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21 10:15' })).status;
  return gelijk([a, r2.status, uit(k, m).artikelen.kaa01.gekocht.join(), fout].join('|'), '2026-11-01T00:00,2026-11-08T09:30,2026-11-21T10:15|ok|2026-11-01T00:00,2026-11-08T09:30|vervallen');
});
/* De teksten van suggestie en "Laatst gekocht" (de samenstelling staat in de app in suggestieRegel en tekenGekocht; hier
   zonder gisteren/vandaag en weekdag, om dagLabel, elkeTekst en koopPatroon te testen). */
K.suggestieTekst = (s) => K.dagLabel(s.laatst) + ' · ' + K.elkeTekst(s.interval);
K.gekochtTekst = (g) => { const p = K.koopPatroon(g); return !p ? 'Nog niet gekocht' : 'Laatst gekocht ' + K.dagLabel(p.laatst) + (p.interval === null ? '' : ' · meestal ' + K.elkeTekst(p.interval)); };
controle('gekocht met tijd: suggestie en "Laatst gekocht" rekenen per dag', () => gelijk([K.gekochtTekst(['2026-11-08T09:30', '2026-11-15T20:00', '2026-11-01T08:00']), K.suggestieTekst(K.suggestie(['2026-10-11T10:00', '2026-10-18T10:00', '2026-10-25T23:59'], '2026-11-21'))].join('|'),
  'Laatst gekocht 15 nov · meestal elke week|25 okt · elke week'));
controle('ongedaan maken laat de dag staan als er die dag nog een andere aankoop van dit artikel is (ook pas bij het samenvoegen zichtbaar)', () => {
  const k = kern(); const m = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] } },
    aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15' }, ak002: { naam: 'kaas', tijd: '2026-11-21T11:00' } } });
  const a = k.pasToe(m, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankoop: 'ak001', naam: 'Kaas' })).status;
  const na1 = uit(k, m).artikelen.kaa01.gekocht.join();
  k.pasToe(m, H({ actie: 'weg', soort: 'aankoop', id: 'ak002' }));
  const b = k.pasToe(m, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankoop: 'ak001', naam: 'Kaas' })).status;
  const c = k.pasToe(lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T00:00'] } }, aankopen: { ak002: { naam: 'Kaas', tijd: '2026-11-21T11:00' } } }), H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T00:00' })).status;
  return gelijk([a, na1, b, (uit(k, m).artikelen.kaa01.gekocht || []).length, c].join('|'), 'al|2026-11-21T10:15|ok|0|ok');
});
controle('Gekocht-blok: dag weg met de weggehaalde aankopen; blijft als de ander die dag ook kocht', () => {
  const k = kern();
  const basis = () => lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] } }, aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15' } } });
  const m1 = basis(); k.pasToe(m1, H({ actie: 'weg', soort: 'aankoop', id: 'ak001' }));
  const a = k.pasToe(m1, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankopen: ['ak001'], naam: 'Kaas' })).status;
  const m2 = basis(); k.pasToe(m2, H({ actie: 'aankoop', soort: 'aankoop', id: 'ak009', naam: 'Kaas', tijd: '2026-11-21T18:00' })); // de ander
  const b = k.pasToe(m2, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankopen: ['ak001'], naam: 'Kaas' })).status;
  const m3 = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] } }, aankopen: { ak009: { naam: 'Kaas', tijd: '2026-11-21T18:00' } } });
  const c = k.pasToe(m3, H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankopen: [], naam: 'Kaas' })).status;
  /* De weggehaalde aankoop zelf telt niet als "nog een aankoop" (ook als hij hier nog niet weg is). */
  const d = k.pasToe(basis(), H({ actie: 'nietGekocht', soort: 'artikel', id: 'kaa01', datum: '2026-11-21T10:15', aankopen: ['ak001'], naam: 'Kaas' })).status;
  return gelijk([a, (uit(k, m1).artikelen.kaa01.gekocht || []).length, b, uit(k, m2).artikelen.kaa01.gekocht.length, c, d].join('|'), 'ok|0|al|1|al|ok');
});
controle('aankopenOpDag: zelfde dag en naam (hoofdletters en accenten tellen niet), behalve de genoemde', () => {
  const m = lees({ aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15' }, ak002: { naam: 'kaas', tijd: '2026-11-21T18:00' }, ak003: { naam: 'Kaas', tijd: '2026-11-22T09:00' }, ak004: { naam: 'Brood', tijd: '2026-11-21T09:00' } } });
  const ids = (l) => l.map((k) => k.id).sort().join(',');
  return gelijk([ids(K.aankopenOpDag(m.aankopen, 'KAAS', '2026-11-21')), ids(K.aankopenOpDag(m.aankopen, 'Kaas', '2026-11-21', 'ak001')),
    ids(K.aankopenOpDag(m.aankopen, new Set(['kaas', 'brood']), '2026-11-21', new Set(['ak002']))), K.gekochtOp(['2026-11-20T08:00', '2026-11-21T10:15'], '2026-11-21')].join('|'),
    'ak001,ak002|ak002|ak001,ak004|2026-11-21T10:15');
});
controle('bouwLogWeg: aankoop weg neemt de dag bij het artikel mee, tenzij er die dag nog een aankoop is; terug zet alles terug', () => {
  const k = kern();
  const basis = (ook) => lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] } }, aankopen: Object.assign({ ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15', winkel: 'w0001' } }, ook ? { ak002: { naam: 'Kaas', tijd: '2026-11-21T18:00' } } : {}) });
  const m1 = basis(false), b1 = K.bouwLogWeg(m1, 'aankoop', 'ak001');
  b1.hs.forEach((h) => k.pasToe(m1, H(h))); const na1 = uit(k, m1);
  b1.terug.forEach((h) => k.pasToe(m1, H(h))); const terug1 = uit(k, m1);
  const m2 = basis(true), b2 = K.bouwLogWeg(m2, 'aankoop', 'ak001');
  b2.hs.forEach((h) => k.pasToe(m2, H(h)));
  return gelijk([b1.hs.map((h) => h.actie).join('+'), (na1.artikelen.kaa01.gekocht || []).length, !!(na1.aankopen || {}).ak001,
    terug1.artikelen.kaa01.gekocht.join(), terug1.aankopen.ak001.winkel, b2.hs.map((h) => h.actie).join('+'), uit(k, m2).artikelen.kaa01.gekocht.length, K.bouwLogWeg(m2, 'aankoop', 'xx') === null].join('|'),
    'nietGekocht+weg|0|false|2026-11-21T10:15|w0001|weg|1|true');
});
controle('bouwLogWeg: afgerond weg en terug houdt notitie, datum en herhaling', () => {
  const k = kern();
  const m = lees({ afgerond: { hf001: { naam: 'Huur', tijd: '2026-11-21T10:15', notitie: 'overgemaakt', datum: '2026-11-21', herhaal: 'maand' } } });
  const b = K.bouwLogWeg(m, 'afgerond', 'hf001');
  b.hs.forEach((h) => k.pasToe(m, H(h))); const weg = !(uit(k, m).afgerond || {}).hf001;
  b.terug.forEach((h) => k.pasToe(m, H(h)));
  return gelijk(weg + '|' + JSON.stringify(uit(k, m).afgerond.hf001), 'true|' + JSON.stringify({ naam: 'Huur', tijd: '2026-11-21T10:15', notitie: 'overgemaakt', datum: '2026-11-21', herhaal: 'maand' }));
});
controle('bouwLogZet: alleen wat veranderde; andere naam of dag bij een aankoop: de aankoopdag verhuist mee', () => {
  const k = kern();
  const m = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] }, mel01: { naam: 'Melk' } }, aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15' } } });
  const niets = K.bouwLogZet(m, 'aankoop', 'ak001', { naam: 'Kaas', tijd: '2026-11-21T10:15', winkel: '', onzeker: '' }).length;
  const hs = K.bouwLogZet(m, 'aankoop', 'ak001', { naam: 'Melk', tijd: '2026-11-20T09:00', winkel: '', onzeker: '' });
  hs.forEach((h) => k.pasToe(m, H(h))); const na = uit(k, m);
  const g = lees({ afgerond: { hi001: { naam: 'Afval', tijd: '2026-11-21T10:15' } } });
  const hg = K.bouwLogZet(g, 'afgerond', 'hi001', { naam: 'Afval buiten', tijd: '2026-11-21T10:15' });
  const t = lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T10:15'] } }, aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-21T10:15' } } });
  const ht = K.bouwLogZet(t, 'aankoop', 'ak001', { naam: 'Kaas', tijd: '2026-11-21T17:30', winkel: '', onzeker: '' });
  ht.forEach((h) => k.pasToe(t, H(h)));
  if (uit(k, t).artikelen.kaa01.gekocht.join() !== '2026-11-21T17:30' || uit(k, t).aankopen.ak001.tijd !== '2026-11-21T17:30') return 'alleen een andere tijd: ' + JSON.stringify(uit(k, t));
  return gelijk([niets, hs.map((h) => h.actie).join('+'), (na.artikelen.kaa01.gekocht || []).length, (na.artikelen.mel01.gekocht || []).join(), na.aankopen.ak001.naam, hg.map((h) => h.actie + ':' + (h.naam || '')).join()].join('|'),
    '0|logZet+nietGekocht+gekocht|0|2026-11-20T09:00|Melk|logZet:Afval buiten');
});
controle('gekocht met tijd: laatste dag (Niet op de lijst) is de dag, zonder tijd', () => gelijk(K.artikelLijst(lees({ artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-08T00:00', '2026-11-21T10:15'], weg: '2026-11-21' } } }))[0].laatst, '2026-11-21'));
controle('bestand: aankoopdatum met ongeldige tijd: dat artikel wordt overgeslagen', () => {
  const r = kern().leesBestand(JSON.stringify({ versie: kern().FORMAAT, artikelen: { kaa01: { naam: 'Kaas', gekocht: ['2026-11-21T25'] } } }));
  return gelijk(kapotOf(r), 'kapot1');
});

/* ---------- winkels en afdelingen ---------- */
controle('plaats: in een tweede winkel, afdeling vervangen; onbekende afdeling wordt leeg; verwijderde winkel vervalt', () => {
  const k = kern(); const m = lees(VB);
  const s = [k.pasToe(m, H({ actie: 'plaats', soort: 'artikel', id: 'ban01', winkel: 'plu01', afd: 'koe02' })).status,
    k.pasToe(m, H({ actie: 'plaats', soort: 'artikel', id: 'ban01', winkel: 'ah001', afd: 'bestaatniet' })).status,
    k.pasToe(m, H({ actie: 'plaats', soort: 'artikel', id: 'ban01', winkel: 'weg99', afd: '' })).status];
  return gelijk(s.join() + '|' + JSON.stringify(uit(k, m).artikelen.ban01.ligt), 'ok,ok,vervallen|{"ah001":"","plu01":"koe02"}');
});
controle('plaats: twee telefoons in verschillende winkels botst niet', () => {
  const k = kern(); const m = lees(VB);
  const s = k.pasAllesToe(m, [H({ actie: 'plaats', soort: 'artikel', id: 'cad01', winkel: 'ah001', afd: 'zui01' }), H({ actie: 'plaats', soort: 'artikel', id: 'cad01', winkel: 'plu01', afd: '' })]);
  return gelijk(s.resultaten.map((r) => r.status).join() + '|' + JSON.stringify(uit(k, m).artikelen.cad01.ligt), 'ok,ok|{"ah001":"zui01","plu01":""}');
});
controle('afdeling erbij: achteraan; dezelfde naam bestaat al → samengevoegd, de plaatsing erna gebruikt de bestaande', () => {
  const k = kern(); const m = lees(VB);
  const s = k.pasAllesToe(m, [
    H({ actie: 'afdErbij', soort: 'winkel', id: 'ah001', afd: { id: 'bro01', naam: 'Brood' } }),
    H({ actie: 'afdErbij', soort: 'winkel', id: 'ah001', afd: { id: 'zzz99', naam: 'zuivel' } }),
    H({ actie: 'plaats', soort: 'artikel', id: 'cad01', winkel: 'ah001', afd: 'zzz99' })]);
  const o = uit(k, m);
  return gelijk(s.resultaten.map((r) => r.status).join() + '|' + o.winkels.ah001.afdelingen.map((a) => a.naam).join() + '|' + o.artikelen.cad01.ligt.ah001,
    'ok,samengevoegd,ok|Groente & fruit,Zuivel,Brood|zui01');
});
controle('afdeling hernoemen: alleen in die winkel; bezette naam vervalt', () => {
  const k = kern(); const m = lees(VB);
  const r1 = k.pasToe(m, H({ actie: 'afdHernoem', soort: 'winkel', id: 'ah001', afd: 'zui01', naam: 'Zuivel & eieren' })).status;
  const r2 = k.pasToe(m, H({ actie: 'afdHernoem', soort: 'winkel', id: 'ah001', afd: 'agf01', naam: 'zuivel & eieren' })).reden;
  return gelijk(r1 + '|' + r2 + '|' + uit(k, m).winkels.ah001.afdelingen[1].naam + '|' + uit(k, m).winkels.plu01.afdelingen[0].naam, 'ok|naam-bezet|Zuivel & eieren|Koeling');
});
controle('afdeling weghalen: artikel blijft te koop in die winkel, afdeling onbekend; ongedaan maken zet het terug', () => {
  const k = kern(); const m = lees(VB);
  k.pasToe(m, H({ actie: 'afdWeg', soort: 'winkel', id: 'ah001', afd: 'zui01' }));
  const tussen = JSON.stringify(uit(k, m).artikelen.mel01.ligt);
  k.pasToe(m, H({ actie: 'terug', soort: 'afdeling', winkel: 'ah001', afd: { id: 'zui01', naam: 'Zuivel' }, plaats: 1, artikelen: ['mel01'] }));
  const o = uit(k, m);
  return gelijk(tussen + '|' + o.winkels.ah001.afdelingen.map((a) => a.id).join() + '|' + o.artikelen.mel01.ligt.ah001, '{"ah001":"","plu01":"koe02"}|agf01,zui01|zui01');
});
controle('terug na verwijderen, naam intussen weer in gebruik: samengevoegd, en het teruggezette vult aan wat het nieuwe leeg liet (ook winkels)', () => {
  const k = kern(); const m = lees({ winkels: VB.winkels, artikelen: { mel02: { naam: 'Melk', soort: 'wekelijks', notitie: 'van de ander', ligt: { plu01: '' } } } });
  const record = { naam: 'Melk', soort: 'wekelijks', notitie: 'halfvol', aantal: '2', verp: 'pak', link: 'https://www.ah.nl/melk', ligt: { ah001: 'zui01', plu01: 'koe02', weg01: '' } };
  const r = k.pasToe(m, H({ actie: 'terug', soort: 'artikel', id: 'mel01', record }));
  const o = uit(k, m).artikelen;
  return gelijk([r.status, r.id, Object.keys(o).join(), o.mel02.notitie, o.mel02.aantal, o.mel02.verp, o.mel02.link, JSON.stringify(Object.keys(o.mel02.ligt).sort().map((w) => [w, o.mel02.ligt[w]]))].join('|'),
    'samengevoegd|mel02|mel02|van de ander|2|pak|https://www.ah.nl/melk|[["ah001","zui01"],["plu01",""]]');
});
controle('ingrediënt tegelijk toegevoegd (zelfde naam): samengevoegd, grootste aantal met zijn verpakking, lege notitie en hoeveelheid aangevuld', () => {
  const k = kern(); const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { bot01: { naam: 'Boter', aantal: '1' } } } } });
  const r1 = k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'bot02', naam: 'boter', aantal: '2', verp: 'pak', notitie: 'roomboter', hoeveel: '250 g' }));
  const r2 = k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'bot03', naam: 'Boter', aantal: '1', verp: 'pakje' }));
  const x = uit(k, m).recepten.las01.ingredienten;
  return gelijk([r1.status, r1.id, r2.status, Object.keys(x).join(), x.bot01.aantal, x.bot01.verp, x.bot01.notitie, x.bot01.hoeveel].join('|'), 'samengevoegd|bot01|samengevoegd|bot01|2|pak|roomboter|250 g');
});
controle('twee vensters wijzigen hetzelfde veld vanuit dezelfde oude waarde: geen botsing met jezelf, de laatste wint; met de ander wel', () => {
  const k = kern(); const m = lees(VB);
  const r = k.pasAllesToe(m, [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '3' }), H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '4' })]).resultaten.map((x) => x.status).join();
  const m2 = lees(VB); m2.artikelen.get('mel01').aantal = '5';
  const r2 = k.pasAllesToe(m2, [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '3' })]).resultaten.map((x) => x.status).join();
  return gelijk(r + '|' + uit(k, m).artikelen.mel01.aantal + '|' + r2, 'ok,ok|4|botsing');
});
controle('twee vensters: de wachtrijen samen in de volgorde van tikken (geen botsing met jezelf)', () => {
  const c = laad('wachtrijSamenvoegen', 'opTik');
  const opgeslagen = [{ hid: 'b1', tik: 2000, nieuw: '4' }, { hid: 'b2', tik: 4000 }];
  const eigen = [{ hid: 'a1', tik: 1000, nieuw: '3' }, { hid: 'a2', tik: 3000 }];
  const uit = c.wachtrijSamenvoegen(opgeslagen, eigen, new Set()).map((h) => h.hid).join();
  const oud = c.wachtrijSamenvoegen([{ hid: 'x' }, { hid: 'y' }], [{ hid: 'z' }], new Set()).map((h) => h.hid).join();
  return gelijk(uit + '|' + oud, 'a1,b1,a2,b2|x,y,z');
});
controle('eenheden: de eenheid van het laatste deel, een gekozen eenheid achter het getal, suggesties tijdens typen, groepen', () => {
  const k = kern();
  const van = ['250 g + 2 eetlepels', '2', '3 teentjes', 'snufje', '250 gr.', '½ l', 'anderhalve l', '1 1/2 el'].map(k.eenheidVan).join('/');
  const zet = [['2', 'el'], ['2 g', 'el'], ['', 'el'], ['250 g + 2', 'tl'], ['250 g + snufje', 'g'], ['2 x 250 g', 'kg'], ['2× 250 g', 'kg'], ['2 pakken', 'g'], ['250 gr.', 'kg'], ['½', 'l'], ['anderhalve dl', 'l']].map(([t, e]) => k.eenheidZetten(t, e)).join('/');
  const sug = ['2 e', '2 el', 'e', '250 g + 1 t', '2 kil', '½ e', '2 e ', '250 gr.'].map((t) => k.eenheidSuggesties(t).map((x) => x.naam + ':' + x.uitleg).join(',')).join('/');
  const gr = k.eenheidGroepen().map((g) => g.titel + '=' + g.regels.map((r) => r[0]).join(',')).join(' ');
  return gelijk([van, zet, sug].join(' | ') + ' | ' + gr.split(' Overig=')[0],
    'el//teentje//g/l/l/el | 2 el/2 el/1 el/250 g + 2 tl/250 g + snufje + 1 g/2 x 250 kg/2× 250 kg/2 pakken + 1 g/250 kg/½ l/anderhalve l | el:eetlepel///tl:theelepel,teentje:teentje,takje:takje/kg:kilogram/el:eetlepel// | Lepels=tl,el Gewicht=g,ons,pond,kg Inhoud=ml,cl,dl,l');
});
controle('donkere modus: zonstijden midden van NL (zomer- en wintertijd; langste en kortste dag binnen 5 minuten van De Bilt)', () => {
  const k = kern(), t = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const z = [[2026, 6, 21, 120], [2026, 12, 21, 60], [2026, 3, 20, 60]].map(([j, m, d, a]) => k.zonTijden(j, m, d, a));
  const bij = (x, ref) => Math.abs(x - ref) <= 5;
  return gelijk(z.map((x) => t(x.op) + '-' + t(x.onder)).join(' ') + ' ' + [bij(z[0].op, 318), bij(z[0].onder, 1324), bij(z[1].op, 527), bij(z[1].onder, 989)].join(),
    '05:17-22:03 08:45-16:28 06:44-18:50 true,true,true,true');
});
controle('donkere modus: aan, uit, systeem, tijdstip (ook over middernacht), zon met verschuiving; volgende wissel; instelling inlezen', () => {
  const k = kern(), zon = { op: 500, onder: 1000 }, I = (o) => k.donkerLezen(o);
  const nu = (o, m, sys) => (k.donkerNu(I(o), m, sys, zon) ? 'D' : 'L');
  const st = [nu({ modus: 'uit' }, 0), nu({ modus: 'aan' }, 720), nu({ modus: 'systeem' }, 720, true), nu({ modus: 'systeem' }, 720, false)].join('');
  const tijd = [1259, 1260, 0, 419, 420, 720].map((m) => nu({ modus: 'tijd', van: 1260, tot: 420 }, m)).join('')
    + '/' + [479, 480, 600].map((m) => nu({ modus: 'tijd', van: 480, tot: 600 }, m)).join('') + '/' + nu({ modus: 'tijd', van: 600, tot: 600 }, 600);
  const z = [499, 500, 999, 1000, 1029, 1030].map((m) => nu({ modus: 'zon', schuif: 30 }, m)).join('');
  const w = [k.volgendeWissel(I({ modus: 'tijd', van: 1260, tot: 420 }), 1200, zon), k.volgendeWissel(I({ modus: 'tijd', van: 1260, tot: 420 }), 1260, zon),
    k.volgendeWissel(I({ modus: 'zon', schuif: -15 }), 990, zon), k.volgendeWissel(I({ modus: 'systeem' }), 0, zon)].join();
  const lees = JSON.stringify([I(null), I({ modus: 'raar', van: 1261, tot: 1440, schuif: 20 }), I({ modus: 'zon', van: 90, tot: 0, schuif: -60 })]);
  return gelijk([st, tijd, z, w, lees].join(' | '), 'LDDL | LDDDLL/LDL/L | DDLLLD | 60,600,935, | '
    + '[{"modus":"uit","van":1260,"tot":420,"schuif":0},{"modus":"uit","van":1260,"tot":420,"schuif":0},{"modus":"zon","van":90,"tot":0,"schuif":-60}]');
});
const kopScript = (/<head>[\s\S]*?<script>([\s\S]*?)<\/script>[\s\S]*?<\/head>/.exec(html) || [])[1] || '';
controle('donkere modus: geen lichte flits (een klein script in de kop zet de stand vóór de eerste tekening; daarna het grote script; tot dan onzichtbaar)', () => {
  const begin = (/<body[\s\S]*?<script>([\s\S]*)/.exec(html) || [])[1].replace(/\/\*[\s\S]*?\*\//g, '').trimStart().split('\n').filter((r) => r.trim() && !/^'use strict'/.test(r)).slice(0, 2).join('\n');
  return gelijk([kopScript.length > 0 && kopScript.length < 1200, kopScript.includes("localStorage.getItem('" + (/const DONKER_ONTHOUDEN = '([^']+)'/.exec(html) || [])[1] + "')"), /classList\.add\('donker'\)/.test(kopScript),
    /prefers-color-scheme: dark/.test(kopScript), /classList\.add\('klaar'\)/.test(begin), html.includes('html:not(.klaar) body{visibility:hidden}')].join(), 'true,true,true,true,true,true');
});
controle('donkere modus: de wachttijd tot het wisselmoment in echte tijd, ook in de nacht van de zomertijd', () => {
  const tz = process.env.TZ; process.env.TZ = 'Europe/Amsterdam';
  try {
    /* Zondag 29 maart 2026, 01:00: om 02:00 gaat de klok naar 03:00. Tot 07:00 op de klok is dan 5 uur, niet 6. */
    const zomer = K.msTot(new Date(2026, 2, 29, 1, 0), 7 * 60) / 3600e3;
    /* Zondag 25 oktober 2026, 01:00: om 03:00 gaat de klok terug naar 02:00. Tot 07:00 is dan 7 uur. */
    const winter = K.msTot(new Date(2026, 9, 25, 1, 0), 7 * 60) / 3600e3;
    const gewoon = K.msTot(new Date(2026, 10, 26, 22, 30), 25 * 60) / 3600e3; // over middernacht: 01:00
    return gelijk([zomer, winter, gewoon].join(), '5,7,2.5');
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});
controle('niet in een frame van een andere site: het kopscript verbergt de pagina (wel gewoon als hij bovenaan staat)', () => {
  const html1 = (venster) => { const de = { classList: { add() {} } }; vm.runInNewContext(kopScript, { window: venster, localStorage: { getItem: () => null },
    matchMedia: () => ({ matches: false }), Date, JSON, document: { documentElement: de } }); return !!de.hidden; };
  const zelf = {}; zelf.top = zelf; zelf.self = zelf;
  return gelijk([html1({ top: {}, self: {} }), html1(zelf)].join(), 'true,false');
});
controle('donkere modus bij de start: het kopscript geeft dezelfde stand als donkerNu (alle modi, elke 10 minuten, systeem aan en uit); kapot of leeg = licht', () => {
  const vm = require('vm'), zon = { op: 500, onder: 1000 };
  const kop = (opslag, minuut, systeem) => {
    const cl = new Set(), nu = new Date(2026, 5, 1, Math.floor(minuut / 60), minuut % 60);
    const Dt = class extends Date { constructor(...a) { super(...(a.length ? a : [nu.getTime()])); } };
    vm.runInNewContext(kopScript, { localStorage: { getItem: () => opslag }, matchMedia: () => ({ matches: systeem }), Date: Dt,
      document: { documentElement: { classList: { add: (c) => cl.add(c) } } }, JSON });
    return cl.has('donker');
  };
  const I = (o) => K.donkerLezen(o), modi = [I({ modus: 'uit' }), I({ modus: 'aan' }), I({ modus: 'systeem' }), I({ modus: 'tijd', van: 1260, tot: 420 }),
    I({ modus: 'tijd', van: 300, tot: 900 }), I({ modus: 'tijd', van: 600, tot: 600 }), I({ modus: 'zon', schuif: -30 }), I({ modus: 'zon', schuif: 60 })];
  const anders = [];
  for (const i of modi) for (let m = 0; m < 1440; m += 10) for (const sys of [false, true])
    if (kop(JSON.stringify({ i, z: zon }), m, sys) !== K.donkerNu(i, m, sys, zon)) anders.push(i.modus + '@' + m + (sys ? 's' : ''));
  const leeg = [kop(null, 600, true), kop('{kapot', 600, true), kop('1', 600, true), kop(JSON.stringify({ i: I({ modus: 'aan' }) }), 600, false)].join();
  /* Telt ook mee dat de proef echt donker en licht ziet (niet overal hetzelfde). */
  const beide = new Set(modi.flatMap((i) => [0, 600, 1200].map((m) => kop(JSON.stringify({ i, z: zon }), m, true)))).size;
  return gelijk(anders.slice(0, 5).join() + '|' + leeg + '|' + beide, '|false,false,false,false|2');
});
controle('volgorde: wat de ander intussen toevoegde blijft achteraan', () => {
  const k = kern(); const m = lees({ winkels: { w1111: { naam: 'AH', afdelingen: [{ id: 'aaaaa', naam: 'A' }, { id: 'bbbbb', naam: 'B' }, { id: 'ccccc', naam: 'C' }] } } });
  k.pasToe(m, H({ actie: 'afdErbij', soort: 'winkel', id: 'w1111', afd: { id: 'ddddd', naam: 'D' } }));
  const r = k.pasToe(m, H({ actie: 'volgorde', soort: 'winkel', id: 'w1111', volgorde: ['ccccc', 'aaaaa', 'bbbbb', 'xxxxx'] }));
  return gelijk(r.status + '|' + uit(k, m).winkels.w1111.afdelingen.map((a) => a.naam).join(''), 'ok|CABD');
});
controle('winkel verwijderen haalt hem ook weg bij de artikelen; ongedaan maken zet winkel en plekken terug (zelfde id)', () => {
  const k = kern(); const m = lees(VB);
  const record = k.recordNaarJson('winkel', m.winkels.get('plu01'));
  k.pasToe(m, H({ actie: 'weg', soort: 'winkel', id: 'plu01' }));
  const tussen = JSON.stringify(uit(k, m).artikelen.mel01.ligt);
  const r = k.pasToe(m, H({ actie: 'terug', soort: 'winkel', id: 'plu01', record, ligt: { mel01: 'koe02' } }));
  return gelijk(tussen + '|' + r.status + '|' + JSON.stringify(uit(k, m).artikelen.mel01.ligt) + '|' + uit(k, m).winkels.plu01.naam,
    '{"ah001":"zui01"}|ok|{"ah001":"zui01","plu01":"koe02"}|Plus');
});
controle('vervangIds: alle id-velden van een handeling', () => {
  const k = kern();
  const al = new Map([['x', 'X'], ['w', 'W'], ['a', 'A']]);
  const p = k.vervangIds({ actie: 'plaats', id: 'x', winkel: 'w', afd: 'a' }, al);
  const v = k.vervangIds({ actie: 'volgorde', id: 'w', volgorde: ['a', 'b'] }, al);
  const t = k.vervangIds({ actie: 'terug', soort: 'afdeling', winkel: 'w', afd: { id: 'a', naam: 'Zuivel' }, artikelen: ['x'] }, al);
  const e = k.vervangIds({ actie: 'afdErbij', id: 'w', afd: { id: 'a', naam: 'Zuivel' } }, al);
  return gelijk([p.id, p.winkel, p.afd, v.id, v.volgorde.join(''), t.winkel, t.afd.id, t.artikelen[0], e.id, e.afd.id].join(''), 'XWAWAbWAXWA');
});
controle('vervangIds: ook de sleutels en waarden van ligt bij terugzetten (winkel en artikel)', () => {
  const k = kern(); const al = new Map([['x', 'X'], ['w', 'W'], ['a', 'A']]);
  const tw = k.vervangIds({ actie: 'terug', soort: 'winkel', id: 'w', record: { naam: 'Plus' }, ligt: { x: 'a', y: '' } }, al);
  const ta = k.vervangIds({ actie: 'terug', soort: 'artikel', id: 'x', record: { naam: 'Melk', ligt: { w: 'a' } } }, al);
  return gelijk([tw.id, JSON.stringify(tw.ligt), ta.id, JSON.stringify(ta.record.ligt), ta.record.naam].join('|'), 'W|{"X":"A","y":""}|X|{"W":"A"}|Melk');
});
controle('handelingen: elke soort zegt welke velden een id bevatten', () => {
  const k = kern();
  const zonder = Object.keys(k.HANDELINGEN).filter((n) => !Array.isArray(k.HANDELINGEN[n].ids));
  return gelijk(zonder.join(), '');
});

/* ---------- wekelijks terug ---------- */
controle('aantal: 2 t/m 99 als tekst; ongeldig aantal in het bestand of in een handeling wordt niet aangenomen', () => {
  const k = kern();
  const m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3' } } });
  const ok = k.pasToe(m, { actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '3', nieuw: '' }).status;
  const fout1 = k.pasToe(m, { actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '1' }).status;
  const fout2 = kapotOf(k.leesBestand(JSON.stringify({ versie: k.FORMAAT, artikelen: { mel01: { naam: 'Melk', aantal: 2 } } })));
  return gelijk(ok + '|' + fout1 + '|' + fout2 + '|' + JSON.stringify(uit(k, m).artikelen.mel01), 'ok|vervallen|kapot1|{"naam":"Melk","soort":"wekelijks"}');
});

controle('platte tekst: HTML-tags gaan eruit, losse < > blijven; onzichtbare en richting-tekens weg', () => gelijk([
  K.schoonTekst(' Kaas <img src=x onerror=1> en <b>brood</b> 3 > 2 '), K.schoonTekst('kip < 500 g en > 2 stuks'), K.schoonTekst('<3 <!-- x --> ok </div>'),
  K.schoonTekst('Me\u200Blk\u202Eabc\uFEFF'), K.schoonTekst('<script>alert(1)</script>')].join('|'),
  'Kaas en brood 3 > 2|kip < 500 g en > 2 stuks|<3 ok|Melkabc|alert(1)'));
controle('platte tekst: lange plak met veel < blijft snel', () => { const s = Date.now(); K.schoonTekst('<'.repeat(80000) + 'a'); return gelijk(Date.now() - s < 200, true); });
controle('herhalen: maandelijks onthoudt de dag: 31 jan → 28 feb → 31 mrt → 30 apr', () => gelijk([
  K.volgendeKeer('2026-01-31', 'maand', '2026-01-31', 31), K.volgendeKeer('2026-02-28', 'maand', '2026-02-28', 31), K.volgendeKeer('2026-03-31', 'maand', '2026-03-31', 31),
  K.volgendeKeer('2028-02-29', 'jaar', '2028-02-29', 29), K.volgendeKeer('2029-02-28', 'jaar', '2029-02-28', 29)].join(),
  '2026-02-28,2026-03-31,2026-04-30,2029-02-28,2030-02-28'));

controle('link: alleen https; zonder schema komt https:// ervoor; http, javascript, data, naam/wachtwoord en geen domein geweigerd', () => {
  const v = (x) => K.veiligeLink(x);
  return gelijk([v('ah.nl/melk'), v(' https://www.ah.nl/p?x=1 '), v('http://ah.nl'), v('javascript:alert(1)'), v('JavaScript:alert(1)'), v('data:text/html,x'),
    v('https://naam:geheim@ah.nl'), v('https://localhost'), v('https://192.168.1.1'), v('ah .nl'), v('//ah.nl'), v(''), v('https://' + 'a'.repeat(2000) + '.nl')].join('|'),
    'https://ah.nl/melk|https://www.ah.nl/p?x=1|||||||||https://ah.nl/||');
});
controle('link: korte naam is het domein zonder www', () => gelijk(K.linkNaam('https://www.ah.nl/x') + '|' + K.linkNaam('https://recepten.ah.nl/') , 'ah.nl|recepten.ah.nl'));
controle('link of zoekwoorden: alleen een adres als het er echt op lijkt (extensie of /); schema:// = moet een veilig adres zijn; de rest een Google-zoekopdracht', () => {
  const l = (x) => String(K.linkVanInvoer(x));
  const z = K.linkVanInvoer('  philips   hue e27 ');
  return gelijk([l('gamma.nl'), z, K.linkTekst(z), K.linkNaam(z), l('gamma'), l('http://ah.nl'), l('javascript:alert(1)'), l(''), l('x'.repeat(201)),
    K.linkTekst('https://ah.nl/'), K.linkNaam('https://www.google.com/search?q=a&tbm=isch'), l('tomaat & ui'),
    l('ah.nl/bonus'), l('Dr.Oetker'), l('AH:bonus'), K.linkTekst(K.linkVanInvoer('AH:bonus')), l('1/2'), l('ftp://ah.nl')].join('|'),
    'https://gamma.nl/|https://www.google.com/search?q=philips+hue+e27|philips hue e27|"philips hue e27"|https://www.google.com/search?q=gamma|null|https://www.google.com/search?q=javascript%3Aalert(1)||null|https://ah.nl/|google.com|https://www.google.com/search?q=tomaat+%26+ui|' +
    'https://ah.nl/bonus|https://www.google.com/search?q=Dr.Oetker|https://www.google.com/search?q=AH%3Abonus|AH:bonus|https://www.google.com/search?q=1%2F2|null');
});
controle('link: een onveilige link in een handeling of het bestand wordt niet aangenomen of niet getoond', () => {
  const k = kern();
  const m = lees({ artikelen: { mel01: { naam: 'Melk', link: 'javascript:alert(1)' } } });
  const st = k.pasToe(m, { actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'link', oud: 'javascript:alert(1)', nieuw: 'http://ah.nl' }).status;
  return gelijk(st + '|' + JSON.stringify(k.artikelLijst(m)[0].link), 'vervallen|""');
});

/* ---------- recepten ---------- */
const RB = { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3' }, geh01: { naam: 'Gehakt', soort: 'eenmalig' }, bla01: { naam: 'Lasagnebladen', soort: 'eenmalig', weg: '2026-10-01' } },
  recepten: { las01: { naam: 'Lasagne', notitie: '#pasta', ingredienten: { mel01: { naam: 'Melk', aantal: '4' }, geh01: { naam: 'Gehakt', aantal: '2' }, bla01: { naam: 'Lasagnebladen', aantal: '1' } } },
    pan01: { naam: 'Pannenkoeken', ingredienten: { mel01: { naam: 'Melk', aantal: '2' } } } } };
const V = (m, id) => K.voorVan(m.artikelen.get(id));
controle('recepten: lezen en schrijven verliest niets; ongeldig aantal of artikel: dat record overgeslagen', () => {
  const o = uit(K, lees(RB));
  const fout1 = kapotOf(K.leesBestand(B({ recepten: { las01: { naam: 'Lasagne', ingredienten: { mel01: { naam: 'Melk', aantal: '0' } } } } })));
  const fout2 = kapotOf(K.leesBestand(B({ artikelen: { mel01: { naam: 'Melk', op: '2026-11-21T10:00', voor: { las01: { naam: '', aantal: '4' } } } } })));
  return gelijk(JSON.stringify(o.recepten) + '|' + fout1 + '|' + fout2, JSON.stringify(RB.recepten) + '|kapot1|kapot1');
});
controle('recepten: niet op de lijst → erop alleen voor het recept; regeltje en aantal', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2' }));
  const a = k.voorVan(m.artikelen.get('geh01'));
  return gelijk(m.artikelen.get('geh01').op + '|' + m.artikelen.get('geh01').opvoor + '|' + a.opAantal + '|' + vt(a), '2026-11-21T10:00|1|2|Lasagne');
});
controle('recepten: al op de lijst (3×) plus twee recepten → "?" (eigen 0), totaal 6, niet alleen voor recepten', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'pan01', naam: 'Pannenkoeken', aantal: '2' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  const a = k.voorVan(m.artikelen.get('mel01'));
  return gelijk(a.opAantal + '|' + vt(a) + '|' + m.artikelen.get('mel01').opvoor, '6|4\u00A0Lasagne + 2\u00A0Pannenkoeken|' + '');
});
controle('recepten: hernoemd → het regeltje noemt de nieuwe naam (en na verwijderen nog steeds)', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'recept', id: 'las01', veld: 'naam', oud: 'Lasagne', nieuw: 'Lasagne veggie' }));
  const a = vt(k.voorVan(m.artikelen.get('mel01'), m));
  k.pasToe(m, H({ actie: 'weg', soort: 'recept', id: 'las01' }));
  const b = vt(k.voorVan(m.artikelen.get('mel01'), m));
  return gelijk(a + '|' + b, 'Lasagne veggie|Lasagne veggie');
});
controle('recepten: voor met bewaarde hoeveel/verp/notitie (recept weg): geldige waarden over, ongeldige niet; zonder: die van nu', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'oud01', naam: 'Stoofpot', aantal: '1', hoeveel: '250 g', verp: 'pak', notitie: '  grof  ' }));
  const a = m.artikelen.get('geh01').voor.get('oud01');
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'oud01', naam: 'Stoofpot', aantal: '2' }));
  const b = m.artikelen.get('geh01').voor.get('oud01');
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'oud01', naam: 'Stoofpot', aantal: '1', hoeveel: 'a;b', verp: 'kist', notitie: 7 }));
  const c = m.artikelen.get('mel01').voor.get('oud01');
  const v = k.voorVan(m.artikelen.get('geh01'), m).voor[0];
  /* Alleen een bewaard veld anders (zelfde naam en aantal): geen "al", wel overnemen. */
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'oud01', naam: 'Stoofpot', aantal: '2', notitie: 'fijn' }));
  const d = m.artikelen.get('geh01').voor.get('oud01');
  return gelijk([a.hoeveel, a.verp, a.notitie, b.aantal, b.hoeveel, b.notitie, c.hoeveel, c.verp, c.notitie, v.receptWeg, v.hoeveel, d.notitie, d.hoeveel].join('|'),
    '250 g|pak|grof|2|250 g|grof||||true|250 g|fijn|250 g');
});
controle('recepten: voor lezen: een ongeldige bewaarde hoeveel of verp wordt leeg, de rest blijft', () => {
  const m = lees({ artikelen: { mel01: { naam: 'Melk', op: '2026-11-21T10:00', voor: { las01: { naam: 'Lasagne', aantal: '1', hoeveel: 'a;b', verp: 'kist', notitie: 'vers' } } } } });
  const x = m.artikelen.get('mel01').voor.get('las01');
  return gelijk([x.naam, x.aantal, x.hoeveel, x.verp, x.notitie].join('|'), 'Lasagne|1|||vers');
});
controle('recepten: alleen voor een recept → eigen deel 0 ("?") voor alle soorten; geen normaal', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  const g = k.voorVan(m.artikelen.get('geh01'), m), me = k.voorVan(m.artikelen.get('mel01'), m);
  return gelijk([g.opAantal, vt(g), g.normaal, me.opAantal, vt(me), me.normaal].join('|'), '2|Lasagne|0|4|Lasagne|0');
});
controle('lijstaantal: alleen deze keer; normaal 3 (doorgestreept); een recept erbij → "?" (lijstaantal weg, wat het was (2) doorgestreept); van de lijst = weg; vast aantal blijft', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '2' }));
  const a = k.voorVan(m.artikelen.get('mel01'), m);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  const b = k.voorVan(m.artikelen.get('mel01'), m);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '' }));
  const r = m.artikelen.get('mel01');
  return gelijk([a.opAantal, a.normaal, vt(a), b.opAantal, b.normaal, vt(b), r.opaantal, r.aantal].join('|'), '2|3||4|2|4\u00A0Lasagne||3');
});
controle('eenmalig zelf op de lijst: recept erbij → "?", recept eraf → blijft staan met "?"; zelf een aantal → weg "?"; alleen via recept → eraf = van de lijst', () => {
  const k = kern(); const m = lees(RB);
  const g = () => m.artikelen.get('geh01');
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  const a0 = k.voorVan(g(), m).eigen;
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2' }));
  const a1 = k.voorVan(g(), m).eigen + '/' + g().opvraag + '/' + (g().opvoor || '-');
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '3' }));
  const a1b = g().opvraag;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'opvraag', oud: '1', nieuw: '' }));
  const a2 = k.voorVan(g(), m).eigen;
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', aantal: '' }));
  const a3 = !!g().op + '/' + k.voorVan(g(), m).eigen + '/' + g().opvraag;
  const bewaard = uit(K, m).artikelen.geh01.opvraag;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: g().op, nieuw: '' }));
  const a4 = g().opvraag + '|';
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', naam: 'Lasagne', aantal: '1' }));
  const b1 = !!m.artikelen.get('bla01').op + '/' + m.artikelen.get('bla01').opvoor + '/' + (m.artikelen.get('bla01').opvraag || '-');
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', aantal: '' }));
  const b2 = !!m.artikelen.get('bla01').op;
  return gelijk([a0, a1, a1b, a2, a3, bewaard, a4, b1, b2].join(' '), '1 0/1/- 1 1 true/0/1 1 | true/1/- false');
});
controle('wekelijks zelf op de lijst met lijstaantal 2: recept erbij → "?" en onthoudt 2 (doorgestreept), lijstaantal weg; recept eraf → blijft met "?" (2)', () => {
  const k = kern(); const m = lees(RB); const r = () => m.artikelen.get('mel01');
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '2' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  const a = [r().opvraag, r().opaantal || '-', k.voorVan(r(), m).eigen, k.voorVan(r(), m).normaal].join('/');
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '5' }));
  const b = r().opaantal || '-';
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', aantal: '' }));
  const c = !!r().op + '/' + r().opvraag;
  return gelijk([a, b, c].join(' '), '2/-/0/2 - true/2');
});
controle('lijstaantal: van de lijst wist het (zonder recepten)', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '2' }));
  const voor = m.artikelen.get('mel01').opaantal;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '' }));
  return gelijk(voor + '|' + (m.artikelen.get('mel01').opaantal || '-'), '2|-');
});
controle('eenmalig zelf op de lijst met aantal 3: recept erbij → "?" onthoudt 3 (doorgestreept); nog een recept erbij → blijft 3', () => {
  const k = kern(); const m = lees(RB); const g = () => m.artikelen.get('geh01');
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'aantal', oud: '', nieuw: '3' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2' }));
  const a = g().opvraag + '/' + k.voorVan(g(), m).eigen + '/' + k.voorVan(g(), m).normaal;
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'pan01', naam: 'Pannenkoeken', aantal: '1' }));
  return gelijk(a + ' ' + g().opvraag + ' ' + uit(K, m).artikelen.geh01.opvraag, '3/0/3 3 3');
});
controle('wegtijd: eenmalig van de lijst (en laatste recept eraf) legt het tijdstip vast; wekelijks niet; ongeldig of niet eenmalig wordt rechtgezet', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, { t: '2026-11-21T10:15', actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '' });
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '' }));
  k.pasToe(m, { t: '2026-11-22T08:05', actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', naam: 'Lasagne', aantal: '1' });
  k.pasToe(m, { t: '2026-11-22T08:07', actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', aantal: '' });
  const o = uit(K, m).artikelen;
  const r2 = lees({ artikelen: { a1111: { naam: 'A', soort: 'eenmalig', wegtijd: 'gisteren' }, b1111: { naam: 'B', soort: 'regelmatig', wegtijd: '2026-11-21T10:00' } } });
  return gelijk([o.geh01.wegtijd, o.mel01.wegtijd || '-', o.bla01.wegtijd, r2.artikelen.get('a1111').wegtijd || '-', r2.artikelen.get('b1111').wegtijd || '-'].join(' '), '2026-11-21T10:15 - 2026-11-22T08:07 - -');
});
controle('opvraag rechtzetten: niet op de lijst kan niet; wel bij alle soorten', () => {
  const m = lees({ artikelen: { a1111: { naam: 'A', soort: 'eenmalig', opvraag: '1' }, b1111: { naam: 'B', soort: 'regelmatig', op: '2026-11-21T09:00', opvraag: '1', opaantal: '4' }, c1111: { naam: 'C', soort: 'eenmalig', op: '2026-11-21T09:00', opvraag: '1' },
    d1111: { naam: 'D', soort: 'regelmatig', op: '2026-11-21T09:00', opvraag: '1', opvoor: '1', voor: { b2222: { naam: 'X', aantal: '2' } } } } });
  return gelijk(['a1111', 'b1111', 'c1111', 'd1111'].map((id) => m.artikelen.get(id).opvraag || '-').join(',') + '|' + (m.artikelen.get('b1111').opaantal || '-'), '-,1,1,-|-');
});
controle('lijstaantal regelmatig: ook normaal (het vaste aantal); gelijk aan het vaste = geen normaal', () => {
  const k = kern(); const m = lees(RB);
  const id = 'geh01';
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id, veld: 'soort', oud: 'eenmalig', nieuw: 'regelmatig' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id, veld: 'aantal', oud: '', nieuw: '2' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id, veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  const a = k.voorVan(m.artikelen.get(id), m);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id, veld: 'opaantal', oud: '', nieuw: '4' }));
  const b = k.voorVan(m.artikelen.get(id), m);
  return gelijk([a.normaal, b.eigen, b.normaal].join('|'), '0|4|2');
});
controle('lijstaantal: niet op de lijst kan niet; eenmalig heeft geen lijstaantal; schrijven en lezen bewaart het', () => {
  const k = kern(); const m = lees(RB);
  const niet = k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '3' }));
  const na = m.artikelen.get('mel01').opaantal;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '5' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'opaantal', oud: '', nieuw: '3' }));
  const g = k.voorVan(m.artikelen.get('geh01'), m);
  const o = uit(k, m);
  return gelijk([na, m.artikelen.get('geh01').opaantal, g.opAantal, g.normaal, o.artikelen.mel01.opaantal].join('|'), '||1|0|5');
});
controle('lijstaantal: ongeldig in het bestand (0, 150, tekst) wordt bij lezen rechtgezet naar leeg', () => {
  const m = lees({ artikelen: { a1111: { naam: 'Melk', soort: 'wekelijks', aantal: '3', op: '2026-11-21T09:00', opaantal: '150' }, a2222: { naam: 'Kaas', op: '2026-11-21T09:00', opaantal: '0' }, a3333: { naam: 'Brood', op: '2026-11-21T09:00', opaantal: 'x', opvoor: 'ja' } } });
  return gelijk(['a1111', 'a2222', 'a3333'].map((id) => m.artikelen.get(id).opaantal + '/' + m.artikelen.get(id).opvoor).join(',') + '|' + K.voorVan(m.artikelen.get('a1111'), m).opAantal, '/,/,/|3');
});
controle('lijstaantal: gelijktijdig gewijzigd → de laatste wint, zonder botsingsmelding', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '4' }));
  const r = k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '5' }));
  return gelijk((r.status || r) + '|' + m.artikelen.get('mel01').opaantal, 'ok|5');
});
controle('alleen voor recepten en lijstaantal tegelijk: opvoor wist het lijstaantal, een later lijstaantal telt niet, + geeft het vaste aantal', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '5' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opvoor', oud: '', nieuw: '1' }));
  const na1 = m.artikelen.get('mel01').opaantal;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '6' }));
  const na2 = m.artikelen.get('mel01').opaantal;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '2026-11-21T09:05' }));
  const b = k.voorVan(m.artikelen.get('mel01'), m);
  const leesBeide = lees({ artikelen: { a1111: { naam: 'Melk', op: '2026-11-21T09:00', opvoor: '1', opaantal: '5', voor: { b2222: { naam: 'X', aantal: '2' } } } } }).artikelen.get('a1111').opaantal;
  return gelijk([na1, na2, b.opAantal, leesBeide].join('|'), '||7|');
});
controle('lijstaantal voor een eerdere keer (offline, intussen afgevinkt en opnieuw op de lijst) telt niet; voor deze keer wel', () => {
  const na = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '2', op: '2026-11-25T09:00' } } });
  const r = K.synchroniseer(na, [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '3', keer: '2026-11-23T08:00' })], NU);
  const r2 = K.synchroniseer(na, [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opaantal', oud: '', nieuw: '3', keer: '2026-11-25T09:00' })], NU);
  return gelijk((JSON.parse(r.tekst).artikelen.mel01.opaantal || '') + '|' + JSON.parse(r2.tekst).artikelen.mel01.opaantal, '|3');
});
/* Al verwerkt: het antwoord op een upload viel weg; dezelfde wachtrij gaat nog eens. */
controle('oude bezig- en klokbestandjes: alleen die van meer dan 30 dagen geleden, en alleen die namen', () => {
  const nu = new Date(Date.UTC(2026, 11, 1, 12));
  const items = [['thuis_bezig_ab12cd34_Ab.json', '2026-10-01T10:00:00Z'], ['thuis_bezigdoen_ab12cd34_Ab.json', '2026-11-01T13:00:00Z'], ['thuis_klok_zz99yy88.json', '2026-10-15T00:00:00Z'],
    ['thuis_bezig_ab12cd34_Ab.json', '2026-11-30T10:00:00Z'], ['thuis_backup_20261001.json', '2026-10-01T10:00:00Z'], ['thuis.json', '2026-01-01T00:00:00Z'], ['thuis_klok_x.json', ''], ['thuis_bezig_AB_x.json', '2026-01-01T00:00:00Z']]
    .map(([naam, gewijzigd]) => ({ naam, gewijzigd }));
  return gelijk(K.oudeBezig(items, nu).map((i) => i.naam).join(), 'thuis_bezig_ab12cd34_Ab.json,thuis_klok_zz99yy88.json');
});
controle('verwerkt: verloren antwoord + wijziging van de ander → niet opnieuw toegepast, geen botsing, de ander blijft', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } } });
  const zet = H({ hid: 'h0000001', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' });
  const r1 = K.synchroniseer(begin, [zet], NU, null, 'tel1');
  /* De ander zet B → C. */
  const j = JSON.parse(r1.tekst); j.artikelen.mel01.notitie = 'C';
  const r2 = K.synchroniseer(K.schrijfBestand(K.leesBestand(JSON.stringify(j)).model), [zet], NU, null, 'tel1');
  return gelijk([JSON.parse(r1.tekst).verwerkt.tel1.h.join(), JSON.parse(r2.tekst).artikelen.mel01.notitie, r2.resultaten.map((x) => x.status + ':' + (x.reden || '')).join(), r2.gewijzigd].join('|'), 'h0000001|C|al:verwerkt|false');
});
controle('verwerkt: antwoord kwijt en de afdeling samengevoegd met die van de ander → wat erna kwam volgt de samengevoegde', () => {
  const begin = B({ winkels: { ah001: { naam: 'AH', afdelingen: [{ id: 'bbb11', naam: 'Koeling' }] } },
    artikelen: { mel01: { naam: 'Melk', ligt: { ah001: '' } } }, verwerkt: { tel1: { h: ['h0000001'], t: '2026-11-21T09:00' } } });
  const q = [H({ hid: 'h0000001', actie: 'afdErbij', soort: 'winkel', id: 'ah001', afd: { id: 'aaa11', naam: 'Koeling' } }),
    H({ hid: 'h0000002', actie: 'plaats', soort: 'artikel', id: 'mel01', winkel: 'ah001', afd: 'aaa11' }),
    H({ hid: 'h0000003', actie: 'afdHernoem', soort: 'winkel', id: 'ah001', afd: 'aaa11', naam: 'Koel' })];
  const j = JSON.parse(K.synchroniseer(begin, q, NU, null, 'tel1').tekst);
  return gelijk(JSON.stringify(j.artikelen.mel01.ligt) + '|' + JSON.stringify(j.winkels.ah001.afdelingen), '{"ah001":"bbb11"}|[{"id":"bbb11","naam":"Koel"}]');
});
controle('nieuw eenmalig met een hoeveelheid ("stroop 450g") en een soortwissel: meteen goed opgeslagen, lezen zet niets meer recht', () => {
  const k = kern(); const m = lees({ artikelen: { sir01: { naam: 'Siroop', soort: 'eenmalig', wegtijd: '2026-11-20T10:00' } } });
  k.pasToe(m, H({ actie: 'nieuw', soort: 'artikel', id: 'str01', velden: { naam: 'Stroop', soort: 'eenmalig', op: '2026-11-21T10:00', ophoeveel: '450 g' } }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'sir01', veld: 'soort', oud: 'eenmalig', nieuw: 'wekelijks' }));
  return gelijk(String(K.leesBestand(k.schrijfBestand(m)).model.rechtgezet), '0');
});
controle('recept: ingrediënt intussen weg (de ander) terwijl het rondje wordt aangetikt → de regel wijst niet naar iets dat niet bestaat', () => {
  const k = kern(); const m = lees({ recepten: { rec01: { naam: 'Pizza', ingredienten: { ing01: { naam: 'Bloem', aantal: '2' } } } },
    artikelen: { blo01: { naam: 'Bloem', soort: 'regelmatig' } } });
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'rec01', ingredient: 'ing01', weg: true }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'blo01', recept: 'rec01', naam: 'Pizza', aantal: '1', ing: 'ing01' }));
  return gelijk(JSON.stringify(uit(k, m).artikelen.blo01.voor), JSON.stringify({ rec01: { naam: 'Pizza', aantal: '1' } }));
});
controle('samengevoegd (allebei Kaas aangemaakt): het lijstaantal van deze keer van de tweede gaat mee', () => {
  const k = kern(); const m = lees({ artikelen: { kaa01: { naam: 'Kaas', soort: 'regelmatig', op: '2026-11-21T10:00' } } });
  k.pasAllesToe(m, [H({ actie: 'nieuw', soort: 'artikel', id: 'kaa02', velden: { naam: 'kaas', soort: 'regelmatig', op: '2026-11-21T10:03' } }),
    H({ actie: 'zet', soort: 'artikel', id: 'kaa02', veld: 'opaantal', oud: '', nieuw: '3', keer: '2026-11-21T10:03' })]);
  return gelijk(String(m.artikelen.get('kaa01').opaantal), '3');
});
controle('verwerkt: dezelfde wachtrij later nog eens (antwoord kwijt) → niets te schrijven, ook niet het tijdstip', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } } });
  const zet = H({ hid: 'h0000001', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' });
  const r1 = K.synchroniseer(begin, [zet], NU, null, 'tel1');
  const r2 = K.synchroniseer(r1.tekst, [zet], new Date(NU.getTime() + 5 * 60000), null, 'tel1');
  return gelijk([r2.gewijzigd, r2.tekst === r1.tekst].join(), 'false,true');
});
controle('verwerkt: wat erna kwam wordt wel toegepast, en de laatste hid onthouden', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } }, verwerkt: { tel1: { h: ['h0000001'], t: '2026-11-21T09:00' }, tel2: { h: ['x9'], t: '2026-11-20T10:00' } } });
  const r = K.synchroniseer(begin, [H({ hid: 'h0000001', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' }), H({ hid: 'h0000002', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '2' })], NU, null, 'tel1');
  const j = JSON.parse(r.tekst);
  return gelijk([j.artikelen.mel01.notitie, j.artikelen.mel01.aantal, JSON.stringify(j.verwerkt), r.resultaten.map((x) => x.status).join()].join('|'), 'A|2|{"tel2":{"h":["x9"],"t":"2026-11-20T10:00"},"tel1":{"h":["h0000001","h0000002"],"t":"2026-11-21T10:00"}}|al,ok');
});
controle('verwerkt: van een andere telefoon telt niet; zonder telefoon of hid: als vroeger', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } }, verwerkt: { tel2: { h: ['h0000001'], t: '2026-11-20T10:00' } } });
  const zet = H({ hid: 'h0000001', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' });
  const a = JSON.parse(K.synchroniseer(begin, [zet], NU, null, 'tel1').tekst);
  const b = JSON.parse(K.synchroniseer(begin, [zet], NU, null, '').tekst);
  const c = JSON.parse(K.synchroniseer(begin, [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' })], NU, null, 'tel1').tekst);
  return gelijk([a.artikelen.mel01.notitie, JSON.stringify(a.verwerkt), b.artikelen.mel01.notitie, JSON.stringify(b.verwerkt), c.artikelen.mel01.notitie, JSON.stringify(c.verwerkt)].join('|'),
    'B|{"tel2":{"h":["h0000001"],"t":"2026-11-20T10:00"},"tel1":{"h":["h0000001"],"t":"2026-11-21T10:00"}}|B|{"tel2":{"h":["h0000001"],"t":"2026-11-20T10:00"}}'
    + '|B|{"tel2":{"h":["h0000001"],"t":"2026-11-20T10:00"}}');
});
controle('verwerkt: alleen de hids van de upload overslaan, ook als er een andere tussen is gekomen', () => {
  /* Venster A stuurde [y, z] en verloor het antwoord; venster B zette x ertussen: de wachtrij is nu [y, x, z]. */
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } }, verwerkt: { tel1: { h: ['hy', 'hz'], t: '2026-11-21T09:00' } } });
  const y = H({ hid: 'hy', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' });
  const x = H({ hid: 'hx', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '3' });
  const z = H({ hid: 'hz', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'eenheid', oud: '', nieuw: 'pak' });
  const r = K.synchroniseer(begin, [y, x, z], NU, null, 'tel1'), j = JSON.parse(r.tekst);
  return gelijk([j.artikelen.mel01.aantal, j.artikelen.mel01.notitie, r.resultaten.map((q) => q.h.hid + ':' + q.status).join()].join('|'), '3|A|hy:al,hz:al,hx:ok');
});
controle('verwerkt: telefoons die 90 dagen niets uploadden vallen weg; een andere vorm ook', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } }, verwerkt: { oud1: { h: ['a'], t: '2026-08-01T10:00' }, recent: { h: ['b'], t: '2026-11-01T10:00' }, vorm1: 'c' } });
  const j = JSON.parse(K.synchroniseer(begin, [H({ hid: 'h1', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' })], NU, null, 'tel1').tekst);
  return gelijk(Object.keys(j.verwerkt).join(), 'recent,tel1');
});
controle('verwerkt: niet nog eens op de lijst als de ander het intussen kocht', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } });
  const op = H({ hid: 'h0000003', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' });
  const r1 = K.synchroniseer(begin, [op], NU, null, 'tel1');
  const j = JSON.parse(r1.tekst); delete j.artikelen.mel01.op; j.artikelen.mel01.gekocht = ['2026-11-21T09:30'];
  const r2 = K.synchroniseer(JSON.stringify(j), [op], NU, null, 'tel1');
  return gelijk(JSON.parse(r2.tekst).artikelen.mel01.op || '', '');
});
controle('verwerkt: een overgeslagen "nieuw" dat de eerste keer samenviel, geeft de samenvoeging terug', () => {
  const begin = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } }, verwerkt: { tel1: { h: ['h0000004'], t: '2026-11-21T09:00' } } });
  const r = K.synchroniseer(begin, [H({ hid: 'h0000004', actie: 'nieuw', soort: 'artikel', id: 'mel99', velden: { naam: 'melk', soort: 'eenmalig' } })], NU, null, 'tel1');
  return gelijk(JSON.stringify(Array.from(r.alias)), '[["mel99","mel01"]]');
});
controle('verwerkt: lezen en schrijven zonder upload laat "verwerkt" ongewijzigd staan', () => {
  const k = kern(); const m = lees(B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } }, verwerkt: { tel1: { h: ['h0000001'], t: '2026-11-21T09:00' } } }));
  return gelijk(JSON.stringify(uit(k, m).verwerkt), '{"tel1":{"h":["h0000001"],"t":"2026-11-21T09:00"}}');
});
controle('verwerkt: onzin in het bestand → genegeerd en vervangen', () => {
  const r = K.synchroniseer(B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', notitie: 'A' } }, verwerkt: 'kapot' }), [H({ hid: 'h0000005', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'notitie', oud: 'A', nieuw: 'B' })], NU, null, 'tel1');
  const j = JSON.parse(r.tekst);
  return gelijk(j.artikelen.mel01.notitie + '|' + JSON.stringify(j.verwerkt), 'B|{"tel1":{"h":["h0000005"],"t":"2026-11-21T10:00"}}');
});
controle('recepten: zelf niet meer nodig (opvoor zetten) kan alleen als het voor een recept op de lijst staat', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' }));
  const zonder = k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opvoor', oud: '', nieuw: '1' }));
  const na1 = m.artikelen.get('mel01').opvoor;
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'opvoor', oud: '', nieuw: '1' }));
  const a = k.voorVan(m.artikelen.get('mel01'), m);
  return gelijk(na1 + '|' + a.opAantal + '|' + a.opvoor, '|4|true');
});
controle('recepten: alleen voor een recept op de lijst, zelf erbij in dezelfde minuut → eigen aantal telt mee', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4', t: '2026-11-21T09:00' }));
  const op = m.artikelen.get('mel01').op;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: op, nieuw: op }));
  const a = k.voorVan(m.artikelen.get('mel01'), m);
  return gelijk(a.opAantal + '|' + vt(a) + '|' + a.opvoor, '7|3 + 4\u00A0Lasagne|false');
});
controle('recepten: wekelijks alleen voor twee recepten → eigen deel "?" (0), totaal 6; één eraf → alleen dat recept', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'pan01', naam: 'Pannenkoeken', aantal: '2' }));
  const a = k.voorVan(m.artikelen.get('mel01'));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', aantal: '' }));
  const b = k.voorVan(m.artikelen.get('mel01'));
  return gelijk(a.opAantal + '|' + vt(a) + '|' + b.opAantal + '|' + vt(b) + '|' + !!m.artikelen.get('mel01').op, '6|4\u00A0Lasagne + 2\u00A0Pannenkoeken|2|Pannenkoeken|true');
});
controle('recepten: laatste recept eraf terwijl het alleen daarvoor op de lijst stond → van de lijst; eenmalig naar Niet op de lijst vanaf vandaag', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', naam: 'Lasagne', aantal: '1' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', aantal: '', t: '2026-11-22T10:00' }));
  const a = m.artikelen.get('bla01');
  return gelijk([a.op, a.opvoor, a.voor.size, a.weg].join('|'), '||0|2026-11-22');
});
controle('recepten: van de lijst of afgevinkt → recepten eraf; zelf op de lijst → eigen aantal telt weer mee', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T10:05' }));
  const zelf = k.voorVan(m.artikelen.get('mel01'));
  const op = m.artikelen.get('mel01').op;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: op, nieuw: '' }));
  const a = m.artikelen.get('mel01');
  return gelijk(zelf.opAantal + '|' + vt(zelf) + '|' + a.voor.size + '|' + a.opvoor + '|' + a.op, '7|3 + 4\u00A0Lasagne|0||');
});
controle('recepten: ingrediënt erbij, aantal en naam wijzigen, eruit; een artikel verwijderen raakt het recept niet', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'ei001', naam: 'Eieren', aantal: '3' }));
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'ei001', aantal: '4' }));
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'mel01', naam: 'Halfvolle melk' }));
  const a = ingJ(m.recepten.get('pan01').ingredienten);
  k.pasToe(m, H({ actie: 'weg', soort: 'artikel', id: 'geh01' }));
  const b = m.recepten.get('las01').ingredienten.has('geh01');
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'ei001', weg: true }));
  const ongeldig = [k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'mel01', aantal: '0' })).status, k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'nieuw', aantal: '2' })).status].join();
  return gelijk(a + '|' + b + '|' + m.recepten.get('pan01').ingredienten.size + '|' + ongeldig,
    '[["mel01",{"naam":"Halfvolle melk","aantal":"2"}],["ei001",{"naam":"Eieren","aantal":"4"}]]|true|1|vervallen,vervallen');
});
controle('recepten: twee keer dezelfde naam in één recept (tegelijk toegevoegd) → bij lezen samengevoegd, grootste aantal', () => {
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { b2222: { naam: 'Eieren', aantal: '2' }, a1111: { naam: 'eieren', aantal: '1' }, c3333: { naam: 'Melk', aantal: '1' } } } } });
  return gelijk(ingJ(m.recepten.get('las01').ingredienten), '[["a1111",{"naam":"eieren","aantal":"2"}],["c3333",{"naam":"Melk","aantal":"1"}]]');
});
controle('recepten: verwijderen en Ongedaan maken (terug) zet het recept met zijn ingrediënten terug', () => {
  const k = kern(); const m = lees(RB);
  const record = k.recordNaarJson('recept', m.recepten.get('las01'));
  k.pasToe(m, H({ actie: 'weg', soort: 'recept', id: 'las01' }));
  const weg = m.recepten.has('las01');
  k.pasToe(m, H({ actie: 'terug', soort: 'recept', id: 'las01', record }));
  return gelijk(weg + '|' + Array.from(m.recepten.get('las01').ingredienten.values()).map((x) => x.naam + x.aantal).join(), 'false|Melk4,Gehakt2,Lasagnebladen1');
});
controle('ingrediënt: notitie zetten (opgeschoond, meer regels), gelijk = al, in het bestand alleen als er iets staat; geen tekst = ongeldig', () => {
  const k = kern(); const m = lees(RB);
  const st = [k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', notitie: '  Rundergehakt,  500 g\n\n\n#slager ' })).status,
    k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', notitie: 'Rundergehakt, 500 g\n\n#slager' })).status,
    k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', notitie: 5 })).status].join();
  const j = uit(k, m).recepten.las01.ingredienten;
  const m2 = lees(uit(k, m));
  return gelijk(st + '|' + JSON.stringify(j.geh01) + '|' + ('notitie' in j.mel01) + '|' + JSON.stringify(m2.recepten.get('las01').ingredienten.get('geh01').notitie),
    'ok,al,vervallen|{"naam":"Gehakt","aantal":"2","notitie":"Rundergehakt, 500 g\\n\\n#slager"}|false|"Rundergehakt, 500 g\\n\\n#slager"');
});
controle('ingrediënt: notitie die geen tekst is → dat recept overgeslagen; naam wijzigen houdt de notitie', () => {
  const r = K.leesBestand(JSON.stringify({ versie: K.FORMAAT, recepten: { las01: { naam: 'Lasagne', ingredienten: { geh01: { naam: 'Gehakt', aantal: '1', notitie: 3 } } } } }));
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', notitie: 'van de slager' }));
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', naam: 'Rundergehakt' }));
  const x = m.recepten.get('las01').ingredienten.get('geh01');
  return gelijk(kapotOf(r) + '|' + x.naam + '|' + x.notitie, 'kapot1|Rundergehakt|van de slager');
});
controle('ingrediënt: dubbel bij lezen samengevoegd houdt een notitie', () => {
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { a1111: { naam: 'Ei', aantal: '1' }, b2222: { naam: 'ei', aantal: '1', notitie: 'scharrel' } } } } });
  return gelijk(ingJ(m.recepten.get('las01').ingredienten), '[["a1111",{"naam":"Ei","aantal":"1","notitie":"scharrel","hoeveel":"","verp":"","extra":{}}]]');
});
controle('receptnotitie: op de lijst voor een recept → voor met receptnaam en notitie van het ingrediënt (via ing, anders op naam); # zoekt erin; van de lijst → weg', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'geh01', notitie: 'Rundergehakt #slager' }));
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'mel01', notitie: 'Halfvol mag ook' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2', ing: 'geh01' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'pan01', naam: 'Pannenkoeken', aantal: '2' }));
  const A = k.artikelLijst(m);
  const rn = (n) => JSON.stringify(rnotVan(A.find((a) => a.naam === n)));
  const z = k.zoekArtikelen(A, '#slag').map((a) => a.naam).join();
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', aantal: '', t: '2026-11-22T10:00' }));
  const na = k.artikelLijst(m).find((a) => a.naam === 'Gehakt');
  return gelijk(rn('Gehakt') + '|' + rn('Melk') + '|' + z + '|' + JSON.stringify(rnotVan(na)) + '|' + k.zoekArtikelen(k.artikelLijst(m), '#slag').length + '|' + m.artikelen.get('geh01').notitie,
    '[{"naam":"Lasagne","notitie":"Rundergehakt #slager"}]|[{"naam":"Pannenkoeken","notitie":"Halfvol mag ook"}]|Gehakt|[]|0|');
});
controle('aantal in de naam: 2x/x2/×, vooraan of achteraan, en met een verpakking; niet midden in de naam of zonder x', () => {
  const t = ['2x koek', 'koek 2x', '2 x koek', 'x2 koek', 'koek ×3', '12x eieren', '2 pakken melk', 'melk 6 stuks', '3 blikken tomaten', 'Pampers 4', '7up', 'cola 6x1,5l', '2x', '100x zakjes', 'Bier 0.0']
    .map((x) => { const r = K.naamMetAantal(x); return r.naam + ':' + r.aantal; }).join('|');
  return gelijk(t, 'koek:2|koek:2|koek:2|koek:2|koek:3|eieren:12|melk:2|melk 6 stuks:0|tomaten:3|Pampers 4:0|7up:0|cola 6x1,5l:0|2x:0|100x zakjes:0|Bier 0.0:0');
});
controle('hoeveelheid in de naam: eenheden omgerekend, vooraan of achteraan, met een aantal in elke volgorde; niet midden in de naam', () => {
  const t = ['boter 250g', 'boter 250 gr', '1,5 kg aardappels', 'melk 1 liter', '2 ons kaas', '1 pond gehakt', 'cola 33cl', 'room 2 dl', 'olie 0.75l', '2x boter 250g', 'boter 250g 2x', 'boter 2x 250g',
    'Cola 1,5l zero', 'cola 6x1,5l', '5 gangen menu', '250g', 'suiker 2 el', '1 tl zout', 'olie 2 eetlepels', '4 plakken kaas', 'suiker 1.000 g', '10.000 g zand', 'melk 0.750 l', 'bloem 1.5 kg', '2 teentjes knoflook', 'peterselie 3 takjes', 'peper 1 snufje', 'citroen 2 schijfjes', 'eieren 10 stuks', 'wc-papier 12 rollen', '6 st. eieren']
    .map((x) => { const r = K.naamUitlezen(x); return r.naam + ':' + r.aantal + ':' + r.deel; }).join('|');
  return gelijk(t, 'boter:0:250 g|boter:0:250 g|aardappels:0:1500 g|melk:0:1000 ml|kaas:0:200 g|gehakt:0:500 g|cola:0:330 ml|room:0:200 ml|olie:0:750 ml|boter:2:2× 250 g|boter:2:2× 250 g|boter:2:2× 250 g|Cola 1,5l zero:0:|cola 6x1,5l:0:|5 gangen menu:0:|250g:0:|suiker:0:2 el|zout:0:1 tl|olie:0:2 el|kaas:0:4 plak|suiker:0:1000 g|zand:0:10000 g|melk:0:750 ml|bloem:0:1500 g|knoflook:0:2 teen|peterselie:0:3 takje|peper:0:1 snuf|citroen:0:2 schijf|eieren:0:10 stuk|wc-papier:0:12 rol|eieren:0:6 stuk');
});
controle('hoeveelheid: breuken (1/2, 1 1/2, ½, 1½), woorden (een, half, halve, anderhalve) en een punt achter de eenheid of eetl./theel.', () => {
  const t = ['½ kg gehakt', '1/2 l melk', '1 1/2 kg aardappels', '1½ el suiker', 'olie 1 ½ el', 'halve kilo gehakt', 'anderhalve liter melk', 'een half pond kaas', 'anderhalf pond gehakt', 'een liter melk',
    'boter 250 gr.', '2 eetl. olie', '1 theel. zout', '3/4 l water', 'Halve kip', 'Een ei', 'melk 1/0 l']
    .map((x) => { const r = K.naamUitlezen(x); return r.naam + ':' + r.deel; }).join('|');
  return gelijk(t, 'gehakt:500 g|melk:500 ml|aardappels:1500 g|suiker:1,5 el|olie:1,5 el|gehakt:500 g|melk:1500 ml|kaas:250 g|gehakt:750 g|melk:1000 ml|boter:250 g|olie:2 el|zout:1 tl|water:750 ml|kip:|Een ei:|melk 1/0 l:');
});
controle('hoeveelheid tonen: opgeteld per soort (g bij g, ml bij ml), vanaf 1000 in kg of l, de delen erachter', () => {
  const t = ['500 g; 250 g', '500 g', '1500 g', '500 g; 750 g', '2× 250 g', '500 g; 1000 ml', '330 ml; 330 ml; 330 ml', '1000 g; 250 g', '2 el; 1 el', '1 tl; 2 el', '2× 250 g; 250 g', '250 g; 500 g; 250 g', '2 teen; 3 teen', '1 teen', '1 snuf', '4 plak; 250 g', '10 stuk; 6 stuk', '1 rol']
    .map((x) => { const h = K.hoeveelTonen(x); return h.tekst + (h.delen ? ' (' + h.delen + ')' : ''); }).join('|');
  return gelijk(t, '750 g (500 + 250)|500 g|1,5 kg|1,25 kg (500 + 750)|500 g (2× 250)|500 g + 1 l|990 ml (3× 330)|1,25 kg (1 kg + 250 g)|3 el (2 + 1)|1 tl + 2 el|750 g (3× 250)|1 kg (2× 250 + 500)|5 teentjes (2 + 3)|1 teentje|1 snufje|250 g + 4 plakken|16 stuks (10 + 6)|1 rol');
});
controle('hoeveelheid in een veld: typen → delen en terug (+ of ;, x of ×, breuken, kg/l, delen van het product); weigert nooit: onbekend blijft als tekst, een verpakking wordt het aantal; hooguit 20 delen', () => {
  const L = (x) => { const v = K.hoeveelVeldLezen(x); return v.delen + (v.aantal ? '#' + v.aantal + ' ' + v.verp : ''); };
  const t = ['250 g + 2x 250g', '1,5 kg', '½ l; 2 teentjes', '2 × 1 liter', '', '  ', '250 g + een beetje', '1 pakje', 'twee zakken + 500 g', 'naar smaak'].map(L).join('|');
  const veel = K.hoeveelVeldLezen(Array(21).fill('1 g').join(' + ')).delen.split('; ').length;
  const terug = ['250 g; 2× 250 g', '1500 g', '500 ml; 2 teen', '2× 1000 ml', '1 teen; 1500 ml', '250 g; een beetje'].map((x) => K.hoeveelAlsTekst(x) + '=' + K.hoeveelVeldLezen(K.hoeveelAlsTekst(x)).delen).join('|');
  return gelijk(t + '|' + veel + '#' + terug, '250 g; 2× 250 g|1500 g|500 ml; 2 teen|2× 1000 ml|||250 g; een beetje|#1 pakje|500 g#2 zak|naar smaak|20#250 g + 2× 250 g=250 g; 2× 250 g|1,5 kg=1500 g|500 ml + 2 teentjes=500 ml; 2 teen|2× 1 l=2× 1000 ml|1 teentje + 1,5 l=1 teen; 1500 ml|250 g + een beetje=250 g; een beetje');
});
controle('hoeveelheid tonen met tekst die geen maat is: telt niet mee, staat er achter ("250 g + een beetje"); alleen tekst kan ook; zo ook in het bestand (artikel en ingrediënt)', () => {
  const t = ['250 g; een beetje', 'naar smaak', '250 g; 250 g; snufje extra'].map((x) => { const h = K.hoeveelTonen(x); return h.tekst + (h.delen ? ' (' + h.delen + ')' : ''); }).join('|');
  const m = lees({ artikelen: { sui01: { naam: 'Suiker', hoeveel: 'een beetje' } }, recepten: { r1111: { naam: 'Thee', ingredienten: { h1111: { naam: 'Honing', aantal: '1', hoeveel: 'naar smaak' } } } } });
  return gelijk(t + '|' + m.artikelen.get('sui01').hoeveel + '|' + m.recepten.get('r1111').ingredienten.get('h1111').hoeveel, '250 g + een beetje|naar smaak|500 g + snufje extra (2× 250)|een beetje|naar smaak');
});
controle('hoeveelheid maal het aantal (een recept voor 2): elk deel n keer, hooguit 99×', () =>
  gelijk([K.hoeveelMaal('250 g', 2), K.hoeveelMaal('2× 250 g; 1 el', 3), K.hoeveelMaal('250 g', 1), K.hoeveelMaal('', 4), K.hoeveelMaal('50× 1 g', 3)].join('|'), '2× 250 g|6× 250 g; 3× 1 el|250 g||99× 1 g'));
controle('hoeveelheid normaal: komt mee op de lijst en volgt een wijziging; deze keer gelijk aan normaal = leeg, geen = "-"', () => {
  const k = kern();
  const m = lees({ artikelen: { pds01: { naam: 'Poedersuiker', soort: 'wekelijks', hoeveel: '250 g', op: '2026-11-21T09:00' } } });
  const a = () => k.artikelLijst(m)[0];
  const begin = K.aankoopHoeveel(a());
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'pds01', veld: 'hoeveel', oud: '250 g', nieuw: '300 g' }));
  const volgt = K.aankoopHoeveel(a());
  const dk = (delen) => k.bouwAantalHoeveel(a(), { soort: 'W', verp: '', aantal: 1, hoeveel: null, dkAantal: 1, dkNieuw: false, dkHoeveel: delen }, NU);
  const gelijkNormaal = dk('300 g').map((h) => h.nieuw).join();
  const geen = dk('').map((h) => h.nieuw).join();
  for (const h of dk('')) k.pasToe(m, H(h));
  const naGeen = K.aankoopHoeveel(a()) + '/' + a().hoeveelEigen;
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'pds01', veld: 'op', oud: '2026-11-21T09:00', nieuw: '' }));
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'pds01', veld: 'op', oud: '', nieuw: '2026-11-28T09:00' }));
  return gelijk([begin, volgt, gelijkNormaal, geen, naGeen, K.aankoopHoeveel(a())].join('|'), '250 g|300 g||-|/|300 g');
});
/* Typen bij een artikel dat niet op de lijst staat (opHoeveelWaarde): gelijk aan normaal = leeg, leeg = geen ("-")
   als er een normaal is; alleen voor recepten telt normaal niet. */
controle('ophoeveel bij typen: gelijk aan normaal = leeg, anders wat je typt; leeg = "-" (met normaal) of leeg; alleen voor recepten telt normaal niet', () => {
  const k = kern(), w = (a, delen) => k.opHoeveelWaarde(a, delen) || '·';
  const n = { hoeveelNormaal: '300 g' };
  return gelijk([w(n, '300 g'), w(n, '500 g'), w(n, ''), w({ hoeveelNormaal: '' }, ''), w({ hoeveelNormaal: '300 g', opvoor: '1' }, '300 g'),
    w({ hoeveelNormaal: '300 g', opvoor: '1' }, '')].join('|'), '·|500 g|-|·|300 g|·');
});
controle('hoeveelheid uit een recept: het ingrediënt maal het aantal voor dat recept telt op de lijst mee en volgt het recept; alleen voor recepten telt normaal niet', () => {
  const k = kern();
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { bot01: { naam: 'Boter', aantal: '2', hoeveel: '250 g' } } } },
    artikelen: { bot99: { naam: 'Boter', soort: 'wekelijks', hoeveel: '500 g', op: '2026-11-21T09:00', opvoor: '1', voor: { las01: { naam: 'Lasagne', aantal: '2', ing: 'bot01' } } } } });
  const a = () => k.artikelLijst(m)[0];
  const alleenRecept = K.aankoopHoeveel(a()) + '/' + a().voor[0].hoeveel;
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'bot01', hoeveel: '300 g' }));
  const volgt = K.aankoopHoeveel(a());
  k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'bot99', veld: 'op', oud: '2026-11-21T09:00', nieuw: '2026-11-21T09:00' }));
  m.artikelen.get('bot99').opvoor = '';
  const zelf = K.aankoopHoeveel(a());
  const fout = k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'bot01', hoeveel: 'x'.repeat(61) })).status;
  return gelijk([alleenRecept, volgt, zelf, fout].join('|'), '2× 250 g/250 g|2× 300 g|500 g; 2× 300 g|vervallen');
});
controle('ingrediënt met hoeveelheid: lezen, schrijven en dubbel samenvoegen; een onleesbare hoeveelheid → alleen die leeg, het recept blijft', () => {
  const k = kern();
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { a1111: { naam: 'Boter', aantal: '1' }, b2222: { naam: 'boter', aantal: '1', hoeveel: '250 g' } } } } });
  const j = JSON.stringify(uit(k, m).recepten.las01.ingredienten);
  const r = k.leesBestand(B({ recepten: { las01: { naam: 'L', ingredienten: { a1111: { naam: 'Boter', aantal: '1', hoeveel: 'x'.repeat(61) } } } } }));
  const slecht = r.ok && r.model.recepten.has('las01') && JSON.stringify(uit(k, r.model).recepten.las01.ingredienten);
  return gelijk(j + '|' + slecht, '{"a1111":{"naam":"Boter","aantal":"1","hoeveel":"250 g"}}|{"a1111":{"naam":"Boter","aantal":"1"}}');
});
controle('verpakking en telwoorden bij typen: "twee pakken melk" = Melk, 2, pak; "melk 3 flesjes", "een blik tomaten"; "drie l melk" = 3 l; "Pampers 4" blijft heel', () => {
  const t = ['twee pakken melk', 'melk 3 flesjes', 'een blik tomaten', '2x koek', 'koek drie x', 'Pampers 4', 'tien zakken drop']
    .map((x) => { const u = K.naamUitlezen(x, () => false); return u.naam + ':' + u.aantal + ':' + (u.verp || '-'); }).join('|');
  const h = ['drie l melk', 'twee ons kaas', 'zes teentjes knoflook'].map((x) => { const u = K.naamUitlezen(x, () => false); return u.naam + ':' + u.deel; }).join('|');
  return gelijk(t + '#' + h, 'melk:2:pak|melk:3:flesje|tomaten:1:blik|koek:2:-|koek:3:-|Pampers 4:0:-|drop:10:zak#melk:3000 ml|kaas:200 g|knoflook:6 teen');
});
controle('verpakking: getoond als "1 pakje", "2 pakken", "3 dozen"; zonder "2×"; half en heel zonder getal', () =>
  gelijk([K.aantalTekst(1, 'pakje'), K.aantalTekst(2, 'pak'), K.aantalTekst(3, 'doos'), K.aantalTekst(2, ''), K.aantalTekst(2, 'emmer'), K.aantalTekst(1, 'half'), K.aantalTekst(2, 'heel')].join('|'), '1 pakje|2 pakken|3 dozen|2×|2×|half|2× heel'));
controle('verpakking bij artikel en ingrediënt: zetten, lezen en schrijven; een onbekende verpakking vervalt (zetten) of wordt leeg (lezen)', () => {
  const k = kern();
  const m = lees({ artikelen: { mel01: { naam: 'Melk', verp: 'pak' } }, recepten: { las01: { naam: 'Lasagne', ingredienten: { l1111: { naam: 'Lasagnebladen', aantal: '1', verp: 'pak' } } } } });
  const st = [k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'verp', oud: 'pak', nieuw: 'fles' })).status,
    k.pasToe(m, H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'verp', oud: 'fles', nieuw: 'emmer' })).status,
    k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'l1111', verp: 'doos' })).status,
    k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'l1111', verp: 'emmer' })).status].join();
  const j = uit(k, m);
  const slecht = k.leesBestand(B({ recepten: { las01: { naam: 'L', ingredienten: { a1111: { naam: 'X', aantal: '1', verp: 'emmer' } } } } }));
  const leeg = slecht.model.recepten.has('las01') && slecht.model.recepten.get('las01').ingredienten.get('a1111').verp === '';
  return gelijk([st, j.artikelen.mel01.verp, j.recepten.las01.ingredienten.l1111.verp, leeg, k.artikelLijst(m)[0].verp].join('|'), 'ok,vervallen,ok,vervallen|fles|doos|true|fles');
});
controle('terugzetten geeft precies terug wat er deze keer bij hoorde (weekknop, Van de lijst gehaald, winkelmand), ook de hoeveelheid', () => {
  const k = kern(), T = '2026-11-21T10:00';
  const basis = () => lees({ recepten: { piz01: { naam: 'Pizza', ingredienten: { i1111: { naam: 'Kaas', aantal: '1' } } } }, artikelen: {
    mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-21T09:00', opaantal: '3', ophoeveel: '2000 ml' },
    kaa01: { naam: 'Kaas', soort: 'regelmatig', op: '2026-11-21T09:00', opvoor: '1', ophoeveel: '500 g', voor: { piz01: { naam: 'Pizza', aantal: '1', ing: 'i1111' } } } } });
  /* op: het nieuwe moment op de lijst (dat mag anders zijn); de rest moet gelijk zijn. */
  const vorm = (m, id) => { const j = k.recordNaarJson('artikel', m.artikelen.get(id)); for (const x of ['opu', 'wegtijd', 'weg', 'op', 'gekocht']) delete j[x]; return JSON.stringify(j); };
  const A = (m, id) => k.artikelLijst(m).find((x) => x.id === id);
  const doe = (m, hs, t) => { for (const h of hs) k.pasToe(m, Object.assign({ t: t || T }, h)); };
  const uit = [];
  /* Weekknop en Ongedaan maken. */
  { const m = basis(), voor = vorm(m, 'mel01'); const w = k.bouwWekelijks([A(m, 'mel01')], T); doe(m, w.hs); doe(m, w.terug); uit.push(vorm(m, 'mel01') === voor || vorm(m, 'mel01') + ' ≠ ' + voor); }
  /* Van de lijst gehaald en terug (ook alleen voor een recept). */
  for (const id of ['mel01', 'kaa01']) {
    const m = basis(), voor = vorm(m, id), a = A(m, id), w = k.bewaarDezeKeer(a);
    doe(m, k.bouwVanDeLijst(a, '2026-11-21'));
    doe(m, k.bouwWeerOpDeLijst(A(m, id), m.artikelen.get(id), w, T));
    uit.push(vorm(m, id) === voor || vorm(m, id) + ' ≠ ' + voor);
  }
  /* Winkelmand: afvinken en terug. */
  { const m = basis(), voor = vorm(m, 'mel01'), a = A(m, 'mel01');
    const mand = Object.assign({ id: a.id, naam: a.naam, op: a.op, datum: '2026-11-21', aankoop: 'k9999' }, k.bewaarDezeKeer(a));
    doe(m, k.bouwAfvinken(a, { nu: '2026-11-21T10:05', aankoop: 'k9999', winkel: '' }));
    doe(m, k.bouwTerugUitMand(mand, A(m, 'mel01'), m.aankopen, T).hs || k.bouwTerugUitMand(mand, A(m, 'mel01'), m.aankopen, T));
    uit.push(vorm(m, 'mel01') === voor || vorm(m, 'mel01') + ' ≠ ' + voor); }
  return gelijk(uit.join(), 'true,true,true,true');
});
controle('op "?×" (alleen voor recepten) verandert een getypt aantal niets, ook niet stil (eenmalig)', () => {
  const k = kern();
  const m = lees({ artikelen: { koe01: { naam: 'Koek', soort: 'eenmalig', op: '2026-12-05T09:00', opvoor: '1', voor: { tar01: { naam: 'Taart', aantal: '1' } } } }, recepten: { tar01: { naam: 'Taart' } } });
  const a = k.artikelLijst(m)[0];
  return gelijk(JSON.stringify(k.bouwAantalDezeKeer(a, 2, a.op)) + '|' + a.eigen, '[]|0');
});
controle('half en heel hebben altijd aantal 1 (bewerken en getypt)', () => {
  const k = kern();
  const m = lees({ artikelen: { brd01: { naam: 'Brood', soort: 'eenmalig', verp: 'half', op: '2026-12-05T09:00' } } });
  const [b1] = k.artikelLijst(m);
  const bw = k.bouwAantalHoeveel(b1, { soort: 'E', verp: 'half', aantal: 1, hoeveel: null, dkAantal: 3, dkNieuw: true, dkHoeveel: null }, NU);
  return gelijk([JSON.stringify(bw), JSON.stringify(k.bouwAantalDezeKeer(b1, 3, b1.op))].join('|'), '[]|[]');
});
controle('een los "-" in het veld is niets (geen tekst); bij twee verpakkingen wordt de eerste het aantal en blijft de tweede als tekst', () => {
  const L = (x) => { const v = K.hoeveelVeldLezen(x); return v.delen + '#' + v.aantal + v.verp; };
  return gelijk([L('-'), L('250 g + -'), L('2 pakken + 1 zak'), K.vrijDeel('-')].join('|'), '#0|250 g#0|1 zak#2pak|false');
});
controle('onbekende velden bij een ingrediënt en bij een receptregel van een artikel blijven bewaard, ook na wijzigen', () => {
  const k = kern();
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { l1111: { naam: 'Bladen', aantal: '1', smaak: 'mild' } } } },
    artikelen: { bla01: { naam: 'Bladen', op: '2026-11-21T09:00', voor: { las01: { naam: 'Lasagne', aantal: '1', ing: 'l1111', bron: 'x' } } } } });
  k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'l1111', aantal: '2' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', naam: 'Lasagne', aantal: '2', ing: 'l1111' }));
  const j = uit(k, m);
  return gelijk([j.recepten.las01.ingredienten.l1111.smaak, j.recepten.las01.ingredienten.l1111.aantal, j.artikelen.bla01.voor.las01.bron, j.artikelen.bla01.voor.las01.aantal].join(), 'mild,2,x,2');
});
controle('dubbele ingrediënten samenvoegen neemt aantal en verpakking samen ("3" en "1 pak" wordt 3, niet 3 pakken)', () => {
  const m = lees({ recepten: { las01: { naam: 'Lasagne', ingredienten: { a1111: { naam: 'Ei', aantal: '1', verp: 'doos' }, b2222: { naam: 'ei', aantal: '3' } } } } });
  const x = [...m.recepten.get('las01').ingredienten.values()][0];
  return gelijk(x.aantal + '|' + x.verp, '3|');
});
controle('geen woord is zowel eenheid als verpakking; telwoorden werken als aantal én in een maat', () => {
  const dubbel = Object.keys(K.VERP_WOORD).filter((w) => K.EENHEID[w]);
  const a = K.naamUitlezen('zes zakken drop', () => false), b = K.naamUitlezen('zes ons kaas', () => false);
  return gelijk([dubbel.join(), a.aantal + a.verp, b.deel].join('|'), '|6zak|600 g');
});
controle('CSV: aantal en hoeveelheid normaal (met verpakking), deze keer apart; ingrediënt per stuk; aankoop met zijn hoeveelheid', () => {
  const k = kern();
  const m = lees({ artikelen: { sui01: { naam: 'Poedersuiker', soort: 'wekelijks', aantal: '2', verp: 'zak', hoeveel: '250 g', op: '2026-11-21T09:00', opaantal: '3', ophoeveel: '500 g' } },
    recepten: { las01: { naam: 'Lasagne', ingredienten: { k1111: { naam: 'Knoflook', aantal: '1', hoeveel: '2 teen' } } } }, aankopen: { k0001: { naam: 'Boter', tijd: '2026-11-14T10:05', hoeveel: '250 g; 250 g' } } });
  const csv = k.backupCsv(m);
  return gelijk([/\nArtikel;Poedersuiker;;wekelijks;;2 zakken;250 g;3 zakken, 500 g;;;;op de lijst\r/.test(csv), /\nIngrediënt;Knoflook;Lasagne;;;1;2 teentjes;;;;;\r/.test(csv), /\nAankoop;Boter;;;;;500 g;;;;14-11-2026 10:05;\r/.test(csv)].join(), 'true,true,true');
});
controle('recepten: voor onthoudt het ingrediënt (ing), ook na schrijven en lezen; zonder ing blijft het leeg', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'las01', naam: 'Lasagne', aantal: '4', ing: 'mel01' }));
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'mel01', recept: 'pan01', naam: 'Pannenkoeken', aantal: '2' }));
  const m2 = lees(uit(k, m));
  return gelijk(Array.from(m2.artikelen.get('mel01').voor).map(([r, x]) => r + ':' + x.ing).join(), 'las01:mel01,pan01:');
});
controle('recepten: rondje op een artikel dat intussen elders is opgeruimd → het artikel komt terug en staat voor het recept op de lijst', () => {
  const na = B({ recepten: { las01: { naam: 'Lasagne', ingredienten: { bla01: { naam: 'Lasagnebladen', aantal: '1' } } } } });
  const record = { naam: 'Lasagnebladen', soort: 'eenmalig', weg: '2025-01-01' };
  const r = K.synchroniseer(na, [H({ actie: 'terug', soort: 'artikel', id: 'bla01', record }), H({ actie: 'voor', soort: 'artikel', id: 'bla01', recept: 'las01', naam: 'Lasagne', aantal: '1', ing: 'bla01', wat: 'Lasagnebladen' })], NU);
  const b = JSON.parse(r.tekst).artikelen.bla01;
  const bestaat = K.synchroniseer(B({ artikelen: { bla01: record } }), [H({ actie: 'terug', soort: 'artikel', id: 'bla01', record })], NU).resultaten.map((x) => x.status).join();
  return gelijk(!!b.op + '|' + JSON.stringify(b.voor) + '|' + bestaat, 'true|{"las01":{"naam":"Lasagne","aantal":"1","ing":"bla01"}}|al');
});
controle('recepten: tegelijk hetzelfde ingrediënt toegevoegd → meteen samengevoegd; latere wijziging volgt de bestaande id', () => {
  const k = kern(); const m = lees(RB);
  const r = k.pasAllesToe(m, [H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'x2222', naam: 'melk', aantal: '1' }),
    H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'x2222', aantal: '6' })]);
  return gelijk(r.resultaten.map((x) => x.status).join() + '|' + m.recepten.get('las01').ingredienten.size + '|' + m.recepten.get('las01').ingredienten.get('mel01').aantal, 'samengevoegd,ok|3|6');
});
controle('recepten: wijziging aan een ingrediënt dat de ander weghaalde → vervalt (zonder reden "ongeldig")', () => {
  const k = kern(); const m = lees(RB);
  const r = k.pasToe(m, H({ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'weg22', aantal: '3' }));
  return gelijk(r.status + '|' + (r.reden || ''), 'vervallen|');
});
controle('rechtzetten: "alleen voor recepten" zonder recept → weg', () => {
  const m = lees({ artikelen: { mel01: { naam: 'Melk', op: '2026-11-21T09:00', opvoor: '1' } } });
  return gelijk((m.artikelen.get('mel01').opvoor || '') + '|' + m.rechtgezet, '|1');
});
controle('recepten: recept verwijderen laat de lijst ongemoeid (naam blijft in het regeltje)', () => {
  const k = kern(); const m = lees(RB);
  k.pasToe(m, H({ actie: 'voor', soort: 'artikel', id: 'geh01', recept: 'las01', naam: 'Lasagne', aantal: '2' }));
  k.pasToe(m, H({ actie: 'weg', soort: 'recept', id: 'las01' }));
  const a = k.voorVan(m.artikelen.get('geh01'));
  return gelijk(m.recepten.size + '|' + a.opAantal + '|' + vt(a), '1|2|Lasagne');
});
controle('recepten: recepten-lijst op naam met zoekvorm', () => gelijk(K.receptLijst(lees(RB)).map((r) => r.naam + ':' + r.ingredienten.map((x) => x.naam + x.aantal).join('/')).join(), 'Lasagne:Gehakt2/Lasagnebladen1/Melk4,Pannenkoeken:Melk2'));
controle('recepten: rechtzetten — voor zonder op weg', () => {
  const m = lees({ artikelen: { mel01: { naam: 'Melk', voor: { las01: { naam: 'Lasagne', aantal: '4' } }, opvoor: '1' } }, recepten: { las01: { naam: 'Lasagne', ingredienten: { mel01: { naam: 'Melk', aantal: '4' } } } } });
  return gelijk(m.recepten.get('las01').ingredienten.size + '|' + m.artikelen.get('mel01').voor.size + '|' + m.artikelen.get('mel01').opvoor + '|' + m.rechtgezet, '1|0||1');
});

/* ---------- tags ---------- */
controle('tags: # met een letter, aan het begin of na spatie/haakje; _ blijft _ in de naam, zoeken ziet hem als spatie; geen subtags; dubbel telt één keer', () => gelijk(
  K.tagsVan('voor #kerst en (#Groot_Feest) #kerst a#nee #1nee #ok-2').map((g) => g.naam + '/' + g.sleutel).join(), 'kerst/kerst,Groot_Feest/groot feest,ok-2/ok-2'));
controle('tags: hoofdletters en accenten tellen niet; zoeken met of zonder accent', () => gelijk(
  JSON.stringify([K.tagTelling(['#café', '#Cafe', '#crème_brûlée']).map((g) => g.naam + '/' + g.aantal), zoekPast('x', '#café', '#CAFE'), zoekPast('x', '#Cafe', '#café'), zoekPast('x', '#crème_brûlée', '#creme b')]),
  JSON.stringify([['café/2', 'crème_brûlée/1'], true, true, true])));
controle('zoeken: met # alleen op tags in de notitie (begint met), zonder # op de naam; # in een naam telt niet als tag', () => gelijk([
  zoekPast('Kaarsen', 'voor #kerst', '#ker'), zoekPast('Kaarsen', 'voor #kerst', '#erst'), zoekPast('Lampjes #kerst', '', '#kerst'), zoekPast('Kaarsen', '#kerst', 'kaars'),
  zoekPast('Crème', '', 'creme'), zoekPast('X', '#Groot_Feest', '#groot_f')].join(), 'true,false,false,true,true,true'));
controle('tags: telling per notitie, op naam', () => gelijk(K.tagTelling(['#kerst #kerst', 'voor #kerst #buiten', '', null]).map((x) => x.naam + ':' + x.aantal).join(), 'buiten:1,kerst:2'));
controle('winkel: notitie en link in het bestand; onveilige link vervalt en wordt niet getoond', () => {
  const k = kern();
  const m = lees({ winkels: { w1111: { naam: 'Gamma', notitie: 'za tot 17:00 #klussen', link: 'javascript:x' } } });
  const st = k.pasToe(m, { actie: 'zet', soort: 'winkel', id: 'w1111', veld: 'link', oud: 'javascript:x', nieuw: 'http://gamma.nl' }).status;
  const ok = k.pasToe(m, { actie: 'zet', soort: 'winkel', id: 'w1111', veld: 'link', oud: 'javascript:x', nieuw: 'https://www.gamma.nl/' }).status;
  return gelijk(st + '|' + ok + '|' + JSON.stringify(uit(k, m).winkels.w1111) + '|' + K.winkelLijst(lees({ winkels: { w1111: { naam: 'G', link: 'javascript:x' } } }))[0].link,
    'vervallen|ok|{"naam":"Gamma","notitie":"za tot 17:00 #klussen","link":"https://www.gamma.nl/"}|');
});

/* ---------- acties ---------- */
controle('periode: grenzen van dag, maand, kwartaal en jaar', () => gelijk(['2026-11-27', '2026-02', '2026-K4', '2027'].map((d) => { const g = K.periodeGrenzen(d); return g.begin + '/' + g.eind; }).join(),
  '2026-11-27/2026-11-27,2026-02-01/2026-02-28,2026-10-01/2026-12-31,2027-01-01/2027-12-31'));
controle('periode: verschuiven, ook over het jaar en de 31e naar een kortere maand', () => gelijk([K.verschuif('2026-11-27', 1, 'week'), K.verschuif('2026-01-31', 1, 'maand'), K.verschuif('2026-12', 1, 'maand'),
  K.verschuif('2026-K4', 1, 'kwartaal'), K.verschuif('2026-K2', 1, 'jaar'), K.verschuif('2026-11', 1, 'kwartaal'), K.verschuif('2026', -1, 'jaar'), K.verschuif('2026-03-01', -1, 'dag')].join(),
  '2026-12-04,2026-02-28,2027-01,2027-K1,2027-K2,2027-02,2025,2026-02-28'));
controle('schema: de regelsleutel verandert bij elk veld, ook plekken, aankoopdatums en onbekende soort', () => {
  const basis = { naam: 'Kaas', soort: 'eenmalig', ligt: { w1111: '' }, gekocht: ['2026-11-01T00:00'] };
  const sl = (o) => K.recordSleutel('artikel', K.recordUitJson('artikel', 'kaa01', Object.assign({}, basis, o)));
  const b = sl({});
  const anders = [{ naam: 'Kazen' }, { soort: 'wekelijks' }, { aantal: '2' }, { notitie: 'x' }, { link: 'https://a.nl/' }, { ligt: { w1111: 'a1111' } }, { ligt: { w2222: '' } },
    { op: '2026-11-23T10:00' }, { weg: '2026-11-23' }, { gekocht: ['2026-11-02T00:00'] }].filter((o) => sl(o) === b);
  const a = (o) => K.recordSleutel('actie', K.recordUitJson('actie', 'act01', Object.assign({ naam: 'Bellen' }, o)));
  const ac = ['datum', 'maanddag', 'herhaal', 'notitie', 'link', 'klaar'].filter((k) => a({ [k]: '1' }) === a({}));
  return gelijk(anders.length + '|' + ac.join(), '0|');
});
controle('instellingen: standaard als hij ontbreekt of niet klopt; zet alleen geldige, zetbare velden', () => {
  const k = kern(); const m = k.leegModel();
  const a = [k.instelling(m, 'nietOpLijst', 'bewaren'), k.instelling(m, 'aankopen', 'bewaren')];
  m.instellingen.nietOpLijst = { bewaren: '9x' };
  a.push(k.instelling(m, 'nietOpLijst', 'bewaren'));
  a.push(k.pasToe(m, H({ actie: 'instelling', naam: 'wekelijks', veld: 'dag', nieuw: 'vr' })).status, k.pasToe(m, H({ actie: 'instelling', naam: 'opruimen', veld: 'tot', nieuw: '2026-11-21' })).status);
  return gelijk(a.join(), '1j,500,1j,vervallen,vervallen');
});
controle('zoeken: alleen # is bijzonder; @, / en = zijn gewone tekst in de naam', () => {
  const k = kern();
  const A = [{ naam: '@Home koffie', notitie: '', plekken: [{ winkel: 'pls', afd: '' }] }, { naam: 'Melk', notitie: '#koel', plekken: [{ winkel: 'pls', afd: '' }] },
    { naam: 'Kabel 1/2', notitie: '', plekken: [] }].map((a) => Object.assign(a, { zoek: k.zoekVorm(a.naam) }));
  const n = (t) => k.zoekArtikelen(A, t).map((a) => a.naam).join('+');
  return gelijk([n('@home'), n('@Plus'), n('/melk'), n('1/2'), n('#koel'), n('=melk')].join('|'), '@Home koffie|||Kabel 1/2|Melk|');
});
controle('eenheden: ronde kg/l, 0 g, half begrepen = naam, spatie voor eenheid, punt bij kg, veld zoals typen, suggesties', () => {
  const k = kern();
  const rond = ['1005 g', '1000 g; 1000 g; 1 g', '1010 g', '1500 ml'].map((v) => k.hoeveelAlsTekst(v) + '=' + (k.hoeveelTonen(v) || {}).tekst).join(',');
  const veld = ['0 g', '0 l', '1 l 2x', '2 pakken 1 l'].map((t) => { const x = k.hoeveelVeldLezen(t); return x.delen + '/' + x.aantal + (x.verp || ''); }).join(',');
  const teVeel = k.hoeveelVeldLezen(Array.from({ length: 21 }, (_, i) => (i + 1) + ' g').join(' + '));
  const naam = (t, b) => { const u = k.naamUitlezen(t, b || (() => false)); return u.naam + ':' + u.aantal + ':' + u.deel; };
  const cola = (n) => k.normNaam(n) === k.normNaam('Cola 1,5l');
  const sug = (t) => k.eenheidSuggesties(t).map((x) => x.naam + ':' + x.uitleg).join(',');
  return gelijk([rond, veld, teVeel.teVeel + ':' + k.hoeveelDelen(teVeel.delen).length,
    naam('boter 250 g + 1 el'), naam('3x 500 g'), naam('2 kg 500 g appels'), naam('kip 1.250 kg'), naam('bloem 1.000 g'),
    cola('Cola 1,5 l') + ':' + cola('cola 1,5L') + ':' + (k.normNaam('4 seizoenen') === k.normNaam('4seizoenen')),
    naam('2 Cola 1,5l', (n) => cola(n)), k.DEEL_HOEVEEL.test('0 g'), sug('2 p'), sug('2 s')].join('|'),
    '1005 g=1005 g,1 kg + 1 kg + 1 g=2001 g,1,01 kg=1,01 kg,1,5 l=1,5 l|/0,/0,2× 1000 ml/0,2× 1000 ml/2pak|true:20|' +
    'boter 250 g + 1 el:0:|3x 500 g:0:|2 kg 500 g appels:0:|kip:0:1250 g|bloem:0:1000 g|true:true:false|Cola 1,5l:2:|false|' +
    'pond:pond,plak:plakje|snufje:snufje,scheutje:scheutje,stengel:stengel,schijf:schijfje,stuk:stuk');
});
controle('inlezen: een ongeldige hoeveelheid of verpakking bij een artikel wordt leeg (rechtgezet), de rest blijft', () => {
  const k = kern();
  const r = k.leesBestand(B({ artikelen: { mel01: { naam: 'Melk', verp: 'emmer', hoeveel: '-' }, kaa01: { naam: 'Kaas', op: '2026-11-21T09:00', ophoeveel: 'x'.repeat(61) },
    bro01: { naam: 'Brood', verp: 'zak', hoeveel: '500 g' } } }));
  if (!r.ok) return 'niet gelezen: ' + r.reden;
  const j = uit(k, r.model).artikelen;
  return gelijk([JSON.stringify(j.mel01), JSON.stringify(j.kaa01.ophoeveel || ''), j.bro01.verp + '/' + j.bro01.hoeveel, r.model.rechtgezet >= 3].join('|'),
    '{"naam":"Melk","soort":"eenmalig"}|""|zak/500 g|true');
});
controle('formaat: het huidige wordt gelezen; een ouder zonder omzetting = ouder, onleesbaar = onbekend, een nieuwer = nieuwer', () => {
  const lees1 = (v) => { const r = K.leesBestand(JSON.stringify({ versie: v, artikelen: { mel01: { naam: 'Melk' } } })); return r.ok ? 'ok' : r.reden; };
  return gelijk(['1352955-002', '1352902-459', K.FORMAAT, '1352999-001', 'x'].map(lees1).join(), 'ouder-formaat,ouder-formaat,ok,nieuwer-formaat,onbekend-formaat');
});
controle('formaat: een ouder formaat met omzettingen wordt stap voor stap omgezet en gelezen (ook schrijven geeft het huidige)', () => {
  /* Twee omzettingen (A → B → het huidige), zoals bij een echte formaatwijziging; een omzetting die geen nieuwer
     formaat geeft, maakt het bestand niet leesbaar (geen eindeloze lus). */
  const m = /\/\* == kern == \*\/([\s\S]*?)\/\* == einde kern == \*\//.exec(scripts);
  const bron = m[1].replace('const OMZETTINGEN = {};', "const OMZETTINGEN = { '1352950-001': (d) => Object.assign({}, d, { versie: '1352951-001', " +
    "artikelen: Object.fromEntries(Object.entries(d.dingen || {}).map(([id, r]) => [id, { naam: r.titel }])) }), " +
    "'1352951-001': (d) => { const n = Object.assign({}, d, { versie: FORMAAT }); delete n.dingen; return n; }, '1352940-001': (d) => d };");
  if (bron === m[1]) return 'OMZETTINGEN niet gevonden';
  const ctx = vm.createContext({ TextDecoder, Intl, Map, Set, Date, JSON, URL });
  vm.runInContext(bron + '\n;this.__p = (() => { const r = leesBestand(JSON.stringify({ versie: "1352950-001", dingen: { mel01: { titel: "Melk" } } }));' +
    ' const s = r.ok ? JSON.parse(schrijfBestand(r.model)) : null; return [r.ok, r.ok && r.model.artikelen.get("mel01").naam, s && s.versie === FORMAAT, s && s.dingen === undefined,' +
    ' leesBestand(JSON.stringify({ versie: "1352940-001" })).reden].join(); })();', ctx);
  return gelijk(ctx.__p, 'true,Melk,true,true,onjuiste-opbouw');
});
controle('herhalen: te laat afgeronde dag komt niet op vandaag, een lopende maand wel', () => gelijk([K.volgendeKeer('2026-11-16', 'week', '2026-11-23'), K.volgendeKeer('2026-11-23', 'week', '2026-11-23'), K.volgendeKeer('2026-10', 'maand', '2026-11-23'), K.volgendeKeer('2026-11-20', 'week', '2026-11-23')].join(),
  '2026-11-30,2026-11-30,2026-11,2026-11-27'));
controle('suggestie: na vier keer de tussentijd niet meer', () => K.suggestie(['2026-01-01', '2026-01-08', '2026-01-15'], '2026-01-22') !== null && K.suggestie(['2026-01-01', '2026-01-08', '2026-01-15'], '2026-02-12') !== null
  && K.suggestie(['2026-01-01', '2026-01-08', '2026-01-15'], '2026-02-13') === null);
controle('herhalen: de volgende keer slaat voorbije over', () => gelijk([K.volgendeKeer('2026-11-20', 'week', '2026-11-21'), K.volgendeKeer('2026-08-10', 'week', '2026-11-21'),
  K.volgendeKeer('2026-10', 'maand', '2026-11-21'), K.volgendeKeer('2026-K3', 'kwartaal', '2026-11-21'), K.volgendeKeer('2026-11-21', 'jaar', '2026-11-21')].join(),
  '2026-11-27,2026-11-23,2026-11,2026-K4,2027-11-21'));
controle('groepen: te laat, deze week (t/m zondag), later, geen', () => gelijk(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11', '2026-10', '2026-K4', '2027', ''].map((d) => K.actieGroep(d, '2026-11-21')).join(),
  'laat,week,week,later,later,laat,later,later,geen'));
controle('doen-filters: Nu (te laat + deze week), Later (daarna), Ooit (zonder periode), elk precies één; Herhaal = herhalend; Alles = alles', () => gelijk([
  ['nu', 'later', 'ooit', 'alles'].map((f) => ['2026-10', '2026-11-22', '2026-11-30', '2026-12', '2026-K4', '2027', '-'].filter((d) => K.inDoenFilter(d === '-' ? '' : d, f, '2026-11-21')).join('+')).join(' / '),
  ['nu', 'later', 'ooit'].map((f) => ['2026-08-09', '2026-08', '2026-K2', '2025', '2026-W31'].filter((d) => K.inDoenFilter(d, f, '2026-08-05')).join('+')).join(' / '),
  [K.inDoenFilter('2026-12', 'herhaal', '2026-11-21', 'maand'), K.inDoenFilter('2026-12', 'herhaal', '2026-11-21', ''), K.inDoenFilter('', 'herhaal', '2026-11-21')].join()].join(' | '),
  '2026-10+2026-11-22 / 2026-11-30+2026-12+2026-K4+2027 / - / 2026-10+2026-11-22+2026-11-30+2026-12+2026-K4+2027+- | ' +
  '2026-08-09+2026-K2+2025+2026-W31 / 2026-08 /  | true,false,false'));
controle('periode: andere soort kiezen houdt de plek; teksten kort en lang', () => gelijk([K.naarSoort('2026-11-27', 'kwartaal', '2026-11-21'), K.naarSoort('', 'maand', '2026-11-21'), K.naarSoort('2026-K2', 'dag', '2026-11-21'),
  K.periodeTekst('2026-11-27', '2026-11-21'), K.periodeTekst('2027-01-05', '2026-11-21'), K.periodeTekst('2026-12', '2026-11-21'), K.periodeTekst('2026-K4', '2026-11-21'), K.periodeTekst('2026-11-27', '2026-11-21', true)].join('|'),
  '2026-K4|2026-11|2026-04-01|vr 27 nov|di 5 jan 2027|december|kwartaal 4|vr 27 november'));
controle('week (10): ISO-week, ook over de jaargrens (week 53, week 1)', () => gelijk(['2026-11-28', '2026-11-30', '2026-12-31', '2027-01-03', '2027-01-04', '2026-01-01', '2021-01-03'].map((d) => K.weekVan(d)).join(),
  '2026-W48,2026-W49,2026-W53,2026-W53,2027-W01,2026-W01,2020-W53'));
controle('week: geldig alleen als die week bestaat; grenzen maandag–zondag; verschuiven', () => gelijk([K.periodeSoort('2026-W53'), K.periodeSoort('2027-W53'), K.periodeSoort('2026-W00'), K.periodeSoort('2026-W1'),
  JSON.stringify(K.periodeGrenzen('2026-W53')), K.verschuif('2026-W53', 1, 'week'), K.verschuif('2027-W01', -1, 'week'), K.verschuif('2026-W49', 4, 'week')].join('|'),
  'week|||' + '|{"begin":"2026-12-28","eind":"2027-01-03"}|2027-W01|2026-W53|2026-W53'));
controle('week: tekst, groep, herhalen, soort wisselen, filter', () => gelijk([K.periodeTekst('2026-W49', '2026-11-28'), K.periodeTekst('2027-W01', '2026-11-28', true), K.periodeTekst('2026-W48', '2026-11-28'),
  K.actieGroep('2026-W48', '2026-11-28'), K.actieGroep('2026-W47', '2026-11-28'), K.actieGroep('2026-W49', '2026-11-28'),
  K.volgendeKeer('2026-W40', 'week', '2026-11-28'), K.volgendeKeer('2026-W48', 'week', '2026-11-28'), K.herhaalTekst('2026-W49', 'week'), K.herhaalTekst('2026-W49', 'maand'),
  K.naarSoort('2026-12-05', 'week', '2026-11-28'), K.naarSoort('2026-W49', 'dag', '2026-11-28'), K.naarSoort('2026-W49', 'maand', '2026-11-28'),
  K.inDoenFilter('2026-W48', 'nu', '2026-11-28'), K.inDoenFilter('2026-W49', 'nu', '2026-11-28'), K.inDoenFilter('2026-W49', 'maand', '2026-11-28')].join('|'),
  'week 49 (30 nov – 6 dec)|week 1 2027 (4–10 januari)|week 48 (23–29 nov)|week|laat|later|2026-W48|2026-W49|Elke week||2026-W49|2026-11-30|2026-12|true|false|false'));
controle('week: soort wisselen telt bij de donderdag (week 1 = januari); een week over de jaar- of maandgrens hoort bij Week', () => gelijk([
  K.naarSoort('2026-W01', 'maand', '2026-11-28'), K.naarSoort('2026-W01', 'jaar', '2026-11-28'), K.naarSoort('2027', 'week', '2026-11-28'), K.naarSoort('2027-01', 'week', '2026-11-28'),
  ['nu', 'later', 'ooit', 'alles'].map((f) => K.inDoenFilter('2026-W53', f, '2026-12-30')).join('/'), ['nu', 'later'].map((f) => K.inDoenFilter('2026-W49', f, '2026-11-30')).join('/')].join('|'),
  '2026-01|2026|2027-W01|2027-W01|true/false/false/true|true/false'));
controle('naar Dag = vandaag als die in de periode valt, anders de eerste dag', () => gelijk([K.naarSoort('2026-W48', 'dag', '2026-11-28'), K.naarSoort('2026-11', 'dag', '2026-11-28'), K.naarSoort('2026-K4', 'dag', '2026-11-28'),
  K.naarSoort('2026-W49', 'dag', '2026-11-28'), K.naarSoort('2026-12', 'dag', '2026-11-28'), K.naarSoort('', 'dag', '2026-11-28')].join(), '2026-11-28,2026-11-28,2026-11-28,2026-11-30,2026-12-01,2026-11-28'));
controle('actieLijst kent het einde van de periode', () => gelijk(K.actieLijst(lees({ acties: { a1111: { naam: 'X', datum: '2026-W49' }, a2222: { naam: 'Y' } } })).map((a) => a.eind).join('|'), '2026-12-06|'));
controle('week: bestand en zet aanvaarden 2026-W49 als datum, herhalen alleen per week', () => {
  const k = kern(); const m = lees({ acties: { act01: { naam: 'Ramen lappen' } } });
  const a = k.pasToe(m, H({ actie: 'zet', soort: 'actie', id: 'act01', veld: 'datum', oud: '', nieuw: '2026-W49' })).status;
  const b = k.pasToe(m, H({ actie: 'zet', soort: 'actie', id: 'act01', veld: 'datum', oud: '2026-W49', nieuw: '2026-W60' })).status;
  const l = K.actieLijst(Object.assign(lees({}), { acties: m.acties })).find((x) => x.id === 'act01');
  return gelijk([a, b, l.datum].join('|'), 'ok|vervallen|2026-W49');
});
controle('periode: vandaag en morgen in de lijst, niet in het lange formaat', () => gelijk([K.periodeTekst('2026-11-21', '2026-11-21'), K.periodeTekst('2026-11-22', '2026-11-21'), K.periodeTekst('2026-11-21', '2026-11-21', true)].join('|'),
  'vandaag|morgen|za 21 november'));
controle('acties: open = nooit afgerond of herhalend; ongeldige herhaling bij een periode telt niet; onveilige link niet', () => {
  const al = K.actieLijst(lees({ acties: { a1111: { naam: 'Vuilnis', datum: '2026-11-27', herhaal: 'week', klaar: '2026-11-20T08:00' }, a2222: { naam: 'Lamp', klaar: '2026-11-20T08:00' },
    a3333: { naam: 'Filter', datum: '2026-12', herhaal: 'week', link: 'javascript:x' } } }));
  return gelijk(al.map((a) => a.naam + ':' + a.open + ':' + a.herhaal + ':' + a.link).join(), 'Filter:true::,Lamp:false::,Vuilnis:true:week:');
});
controle('acties: ongeldige datum, herhaling of link in een handeling vervalt', () => {
  const k = kern(); const m = lees({ acties: { a1111: { naam: 'X' } } });
  return gelijk(['2026-13-40', '2026-02-30', '2026-13', 'morgen'].map((d) => k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'a1111', veld: 'datum', oud: '', nieuw: d }).status).join() + '|' +
    k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'a1111', veld: 'herhaal', oud: '', nieuw: 'dag' }).status + '|' + k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'a1111', veld: 'link', oud: '', nieuw: 'http://x.nl' }).status,
    'vervallen,vervallen,vervallen,vervallen|vervallen|vervallen');
});

/* ---------- opruimen ---------- */
controle('opruimen: Niet op de lijst standaard 1 jaar: na 2 maanden nog bewaard, na 14 maanden weg', () => {
  const k = kern();
  const m = lees({ artikelen: { kaa01: { naam: 'Kaars', soort: 'eenmalig', weg: '2026-09-01' }, lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2025-09-01T00:00'] } } });
  k.opruimen(m, NU);
  return gelijk(Array.from(m.artikelen.keys()).join(), 'kaa01');
});
controle('opruimen: een oude afgeronde actie blijft (Gedaan maak je zelf leeg); Niet op de lijst op 1 maand: weg na 1 maand niet gekocht (ook via "weg"); op de lijst of zonder datum blijft', () => {
  const k = kern();
  const m = lees({ instellingen: { nietOpLijst: { bewaren: '1m' } }, artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2025-10-01T00:00'] }, lam02: { naam: 'Lampje2', soort: 'eenmalig', op: '2026-11-20T10:00', gekocht: ['2025-10-01T00:00'] },
      bat01: { naam: 'Batterij', soort: 'eenmalig', gekocht: ['2026-11-01T00:00'] }, kaa01: { naam: 'Kaars', soort: 'eenmalig', weg: '2026-09-01' }, tas01: { naam: 'Tas', soort: 'eenmalig' },
      mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2025-01-01T00:00'] } },
    acties: { a1111: { naam: 'Pakket', klaar: '2026-01-01' }, a2222: { naam: 'Filter', herhaal: 'maand', klaar: '2026-01-01' } } });
  const n = k.opruimen(m, NU);
  const o = uit(k, m);
  return gelijk(n + '|' + Object.keys(o.artikelen).sort().join() + '|' + Object.keys(o.acties).join(), '2|bat01,lam02,mel01,tas01|a2222,a1111');
});
controle('opruimen: een eenmalig artikel wordt opgeruimd; het recept houdt zijn ingrediënt', () => {
  const k = kern();
  const m = lees({ instellingen: { nietOpLijst: { bewaren: '1w' } }, artikelen: { bla01: { naam: 'Lasagnebladen', soort: 'eenmalig', gekocht: ['2025-01-01T00:00'] } },
    recepten: { las01: { naam: 'Lasagne', ingredienten: { bla01: { naam: 'Lasagnebladen', aantal: '1' } } } } });
  const n = k.opruimen(m, NU);
  return gelijk(n + '|' + m.artikelen.size + '|' + m.recepten.get('las01').ingredienten.get('bla01').naam, '1|0|Lasagnebladen');
});
controle('opruimen: instelling Niet op de lijst bewaren (1 jaar) telt; een ongeldige waarde geeft de standaard', () => {
  const k = kern();
  const m = lees({ instellingen: { nietOpLijst: { bewaren: '1j' } }, artikelen: { bat01: { naam: 'Batterij', soort: 'eenmalig', gekocht: ['2026-01-01T00:00'] }, lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2025-10-01T00:00'] } } });
  k.opruimen(m, NU);
  const fout = k.leesBestand(JSON.stringify({ versie: k.FORMAAT, instellingen: { nietOpLijst: { bewaren: 'toString' } } }));
  return gelijk(Object.keys(uit(k, m).artikelen).join() + '|' + kapotOf(fout) + '|' + k.instelling(fout.model, 'nietOpLijst', 'bewaren'), 'bat01|kapot1|1j');
});

controle('opruimen: Niet op de lijst 6 maanden (28): 4 maanden blijft, 7 maanden gaat weg', () => {
  const k = kern();
  const m = lees({ instellingen: { nietOpLijst: { bewaren: '6m' } }, artikelen: { bat01: { naam: 'Batterij', soort: 'eenmalig', gekocht: ['2026-07-20T00:00'] }, lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2026-04-20T00:00'] } } });
  k.opruimen(m, NU);
  return gelijk(Object.keys(uit(k, m).artikelen).join(), 'bat01');
});

controle('opruimen: soort naar Eenmalig → bewaartijd loopt vanaf die dag, niet meteen weg', () => {
  const r = K.synchroniseer(B({ artikelen: { tan01: { naam: 'Tandpasta', soort: 'regelmatig', gekocht: ['2026-03-01T00:00'] } } }),
    [H({ actie: 'zet', soort: 'artikel', id: 'tan01', veld: 'soort', oud: 'regelmatig', nieuw: 'eenmalig', t: '2026-11-21T09:00' })], NU);
  const a = JSON.parse(r.tekst).artikelen.tan01;
  return gelijk(a && a.soort + '|' + a.weg, 'eenmalig|2026-11-21');
});
controle('opruimen: niet op de dag van een teruggezette backup', () => {
  const r = K.synchroniseer(B({ instellingen: { opruimen: { tot: '2026-11-21' } }, artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2025-10-01T00:00'] }, mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2026-11-20T00:00'] } } }), [], NU);
  const morgen = K.synchroniseer(r.tekst, [], new Date(2026, 10, 22, 10, 0));
  return gelijk(!!JSON.parse(r.tekst).artikelen.lam01 + '|' + !!JSON.parse(morgen.tekst).artikelen.lam01, 'true|false');
});
controle('opruimen: niet als de klok van de telefoon ver na de nieuwste datum staat; wel in het logboek', () => {
  const bestand = B({ instellingen: { nietOpLijst: { bewaren: '1m' } }, artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2026-10-01T00:00'] }, mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2026-11-20T00:00'] } } });
  const ver = K.synchroniseer(bestand, [], new Date(2027, 5, 1, 10, 0));
  const goed = K.synchroniseer(bestand, [], NU);
  return gelijk(!!JSON.parse(ver.tekst).artikelen.lam01 + '|' + ver.opgelost.some((x) => /lijkt niet te kloppen/.test(x)) + '|' + !!JSON.parse(goed.tekst).artikelen.lam01, 'true|true|false');
});
controle('lezen/schrijven: onbekende velden als "constructor" en "__proto__" blijven bewaard', () => {
  const tekst = '{"versie": "' + K.FORMAAT + '", "artikelen": {"mel01": {"naam": "Melk", "constructor": "x", "toString": 1, "__proto__": {"a": 1}}}}';
  const uitTekst = K.schrijfBestand(K.leesBestand(tekst).model);
  return gelijk(['"constructor":"x"', '"toString":1', '"__proto__":{"a":1}'].map((s) => uitTekst.includes(s)).join(), 'true,true,true');
});
controle('lezen: actie met onbekende datum komt in het logboek', () => gelijk(
  K.leesBestand(B({ acties: { a1111: { naam: 'APK', datum: '2026-13' } } })).model.opgelost.join(), 'APK: onbekende datum "2026-13", getoond zonder periode'));

controle('aankopen: toevoegen (dubbel = één), weghalen, nieuwste eerst in het bestand; standaard 500 bewaard', () => {
  const aankoop = (id, tijd) => H({ actie: 'aankoop', soort: 'aankoop', id, naam: 'Melk', tijd });
  const r = K.synchroniseer(B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } }),
    [aankoop('k1111', '2026-11-20T10:00'), aankoop('k2222', '2026-11-21T09:00'), aankoop('k1111', '2026-11-20T10:00'), aankoop('k3333', '2026-11-21T09:30'),
     H({ actie: 'weg', soort: 'aankoop', id: 'k3333' })], NU);
  const veel = [];
  for (let i = 0; i < 510; i++) veel.push(aankoop('x' + String(1000 + i), '2026-11-' + String(10 + (i % 10)) + 'T' + String(10 + (i % 12)) + ':' + String(10 + (i % 50))));
  const r2 = K.synchroniseer(B({}), veel, NU);
  return gelijk(Object.keys(JSON.parse(r.tekst).aankopen).join() + '|' + Object.keys(JSON.parse(r2.tekst).aankopen).length, 'k2222,k1111|500');
});
controle('aankopen: bewaren instelbaar 0 t/m 1000; ongeldig vervalt of geeft bij lezen de standaard', () => {
  const k = kern();
  const m = lees({});
  const st = ['0', '1000', '250', '1001', '-1', '05', 'toString'].map((v) => k.pasToe(m, H({ actie: 'instelling', naam: 'aankopen', veld: 'bewaren', nieuw: v })).status).join();
  const nul = K.synchroniseer(B({ instellingen: { aankopen: { bewaren: '0' } } }), [H({ actie: 'aankoop', soort: 'aankoop', id: 'k1111', naam: 'Melk', tijd: '2026-11-20T10:00' })], NU);
  return gelijk(st + '|' + (JSON.parse(nul.tekst).aankopen === undefined) + '|' + kapotOf(K.leesBestand(B({ instellingen: { aankopen: { bewaren: '2000' } } })))
    + '|' + kapotOf(K.leesBestand(B({ aankopen: { k1111: { naam: 'Melk', tijd: 'gisteren' } } }))), 'ok,ok,ok,vervallen,vervallen,vervallen,vervallen|true|kapot1|kapot1');
});

controle('Afgerond bijhouden (instelling gedaan, zoals Aankopen): standaard 500, 2 = de nieuwste 2, 0 = leeg; ongeldig vervalt', () => {
  const k = kern();
  const regel = (id, tijd) => H({ actie: 'afgerond', soort: 'afgerond', id, naam: 'Gras maaien', tijd });
  const veel = [];
  for (let i = 0; i < 505; i++) veel.push(regel('h' + String(1000 + i), '2026-11-' + String(10 + (i % 10)) + 'T' + String(10 + (i % 12)) + ':' + String(10 + (i % 50))));
  const r500 = K.synchroniseer(B({}), veel, NU);
  const twee = K.synchroniseer(B({ instellingen: { afgerond: { bewaren: '2' } } }), [regel('h0001', '2026-11-18T10:00'), regel('h0002', '2026-11-20T10:00'), regel('h0003', '2026-11-19T10:00')], NU);
  const nul = K.synchroniseer(B({ instellingen: { afgerond: { bewaren: '0' } } }), [regel('h0001', '2026-11-18T10:00')], NU);
  const st = ['0', '1000', '1001', 'x'].map((v) => k.pasToe(lees({}), H({ actie: 'instelling', naam: 'afgerond', veld: 'bewaren', nieuw: v })).status).join();
  return gelijk(Object.keys(JSON.parse(r500.tekst).afgerond).length + '|' + Object.keys(JSON.parse(twee.tekst).afgerond).sort().join() + '|' + (JSON.parse(nul.tekst).afgerond === undefined) + '|' + st,
    '500|h0002,h0003|true|ok,ok,vervallen,vervallen');
});

controle('op/van de lijst: het recentste wint; jouw van de lijst na het opnieuw erop zetten door de ander = blijft op de lijst ("weerop")', () => {
  const basis = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-21T10:05', opu: '2026-11-21T10:05|2026-11-21T10:05' } } });
  const af = (t) => H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-20T09:00', nieuw: '', t, tu: t });
  const vroeg = K.synchroniseer(basis, [af('2026-11-21T10:00')], NU), laat = K.synchroniseer(basis, [af('2026-11-21T10:10')], NU);
  return gelijk([vroeg.resultaten[0].status, JSON.parse(vroeg.tekst).artikelen.mel01.op || '', laat.resultaten[0].status, JSON.parse(laat.tekst).artikelen.mel01.op || ''].join('|'),
    'weerop|2026-11-21T10:05|ok|');
});

controle('kapotte winkel: artikelen houden hun plek (geen rechtzetten); nieuwe id niet gelijk aan een kapotte', () => {
  const r = K.synchroniseer(B({ winkels: { w1111: { naam: 'AH', afdelingen: 'Zuivel' } }, artikelen: { mel01: { naam: 'Melk', ligt: { w1111: 'a1111' } } } }), [], NU);
  const m = lees({ winkels: { w1111: { naam: 'AH', afdelingen: 'Zuivel' } } });
  let i = 0; const reeks = [[0, 0, 0, 0, 0].map(() => 0), [1, 2, 3, 4, 5]];
  const id = K.maakId(m, () => (i++ === 0 ? [21, 21, 21, 21, 21] : [1, 2, 3, 4, 5]));
  return gelijk(JSON.stringify(JSON.parse(r.tekst).artikelen.mel01.ligt) + '|' + r.gewijzigd, '{"w1111":"a1111"}|false');
});

/* ---------- handeling-bouwers: de lastige regels als kernfuncties ---------- */
const bouwTest = (delen, fn) => { const k = kern(); const m = lees(delen); const A = (n) => k.artikelLijst(m).find((a) => a.naam === n); return fn(k, m, A); };
const pas = (k, m, hs) => hs.map((h) => k.pasToe(m, H(h)).status).join();
controle('op en van de lijst: eenmalig van de lijst onthoudt de dag; terug uit Niet op de lijst neemt het hele artikel mee', () => bouwTest(
  { artikelen: { kaa01: { naam: 'Kaas', soort: 'eenmalig', op: '2026-11-20T10:00', notitie: 'jong' } } }, (k, m, A) => {
    const van = k.bouwVanDeLijst(A('Kaas'), '2026-11-21');
    const s1 = pas(k, m, van);
    const r1 = uit(k, m).artikelen.kaa01;
    m.artikelen.delete('kaa01'); // intussen opgeruimd uit Niet op de lijst
    const kaas = { id: 'kaa01', naam: 'Kaas', letter: 'E' };
    const bewaard = lees({ artikelen: { kaa01: { naam: 'Kaas', soort: 'eenmalig', notitie: 'jong' } } }).artikelen.get('kaa01'); // de kopie op deze telefoon
    const op = k.bouwOpDeLijst(kaas, bewaard, '2026-11-22T09:00');
    const s2 = pas(k, m, op);
    const r2 = uit(k, m).artikelen.kaa01;
    return gelijk([s1, r1.weg, r1.op || '', op[0].actie, s2, r2.op, r2.notitie].join('|'), 'ok,ok|2026-11-21||terug|ok,al|2026-11-22T09:00|jong');
  }));
controle('terug uit "Van de lijst gehaald": recepten en lijstaantal terug, geen "?"', () => bouwTest(
  { recepten: { las01: { naam: 'Lasagne', ingredienten: { i1: { naam: 'Melk', aantal: '2' } } } }, artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3', op: '2026-11-20T10:00', opaantal: '5', voor: { las01: { naam: 'Lasagne', aantal: '2' } } } } }, (k, m, A) => {
    const a = A('Melk');
    const w = { voor: k.voorBewaren(a), opvoor: a.opvoor, opaantal: a.rec.opaantal || '', opvraag: a.rec.opvraag || '' };
    pas(k, m, k.bouwVanDeLijst(a, '2026-11-21'));
    const terug = k.bouwWeerOpDeLijst(A('Melk'), m.artikelen.get('mel01'), w, '2026-11-21T11:00');
    pas(k, m, terug);
    const r = uit(k, m).artikelen.mel01;
    return gelijk([r.op, r.opaantal, r.opvraag || '', Object.keys(r.voor || {}).join()].join('|'), '2026-11-21T11:00|5||las01');
  }));
/* Artikel bewerken: aantal, verpakking en hoeveelheid in één keer (bouwAantalHoeveel). wens: wat het scherm wil; zonder
   opgave zoals het artikel is (niets gewijzigd). Uitkomst: het record na het toepassen. */
const bewerkTest = (delen, naam, wens) => bouwTest(delen, (k, m, A) => {
  const a = A(naam), w = Object.assign({ soort: a.letter, verp: a.verp, aantal: a.aantal, hoeveel: null, dkAantal: a.op ? a.eigen : 0, dkNieuw: false, dkHoeveel: null }, wens);
  const st = pas(k, m, k.bouwAantalHoeveel(a, w, '2026-11-21T10:00'));
  const r = uit(k, m).artikelen[a.id];
  return [st.split(',').every((x) => x === 'ok' || x === '') ? 'ok' : st, r.op || '-', r.aantal || '1', r.verp || '-', r.hoeveel || '-', r.opaantal || '-', r.ophoeveel || '-', r.opvraag || '-'].join('|');
});
const MELK_DK = { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3', hoeveel: '500 g', op: '2026-11-20T10:00', opaantal: '5', ophoeveel: '1 l' } } };
controle('bewerken: normaal en deze keer samen gewijzigd: deze keer tegen het nieuwe normaal (je keuze blijft; gelijk = leeg)', () => gelijk([
  bewerkTest(MELK_DK, 'Melk', { aantal: 2, hoeveel: '1 l', dkAantal: 3, dkNieuw: true, dkHoeveel: '500 g' }),
  bewerkTest(MELK_DK, 'Melk', { aantal: 3, hoeveel: '1 l', dkAantal: 3, dkNieuw: true, dkHoeveel: '1 l' }),
  bewerkTest(MELK_DK, 'Melk', { aantal: 5 })].join(' / '),
  'ok|2026-11-20T10:00|2|-|1 l|3|500 g|- / ok|2026-11-20T10:00|3|-|1 l|-|-|- / ok|2026-11-20T10:00|5|-|500 g|-|1 l|-'));
controle('bewerken: deze keer niet gewijzigd volgt normaal (lijstaantal blijft leeg)', () => gelijk(bewerkTest(
  { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '2', op: '2026-11-20T10:00' } } }, 'Melk', { aantal: 4 }), 'ok|2026-11-20T10:00|4|-|-|-|-|-'));
const VRAAG = { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3', op: '2026-11-20T10:00', opvoor: '1', voor: { tar01: { naam: 'Taart', aantal: '1' } } },
  kaa01: { naam: 'Kaas', soort: 'eenmalig', aantal: '3', op: '2026-11-20T10:00', opvoor: '1', voor: { tar01: { naam: 'Taart', aantal: '1' } } },
  zou01: { naam: 'Zout', soort: 'regelmatig', op: '2026-11-20T10:00', opvraag: '2' } }, recepten: { tar01: { naam: 'Taart' } } };
controle('bewerken: van "?" naar een eigen aantal; eenmalig met hoeveelheid erbij (de nieuwe keer geldt ook voor de hoeveelheid)', () => gelijk([
  bewerkTest(VRAAG, 'Melk', { dkAantal: 3, dkNieuw: true }), bewerkTest(VRAAG, 'Melk', { dkAantal: 2, dkNieuw: true }),
  bewerkTest(VRAAG, 'Kaas', { dkAantal: 2, dkNieuw: true, dkHoeveel: '2 l' }), bewerkTest(VRAAG, 'Zout', { dkAantal: 2, dkNieuw: true })].join(' / '),
  'ok|2026-11-21T10:00|3|-|-|-|-|- / ok|2026-11-21T10:00|3|-|-|2|-|- / ok|2026-11-21T10:00|2|-|2 l|-|-|- / ok|2026-11-20T10:00|1|-|-|2|-|-'));
controle('bewerken: alleen voor recepten ("?"), alleen een hoeveelheid ingevuld: nu ook zelf op de lijst (nieuwe keer, het eigen aantal telt)', () => gelijk(
  bewerkTest(VRAAG, 'Melk', { dkHoeveel: '250 g' }), 'ok|2026-11-21T10:00|3|-|-|-|250 g|-'));
controle('bewerken: half/heel → pak met deze keer 3 (niet afgekapt); pak → half: deze keer weer 1 (geen lijstaantal)', () => gelijk([
  bewerkTest({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', verp: 'half', op: '2026-11-20T10:00' } } }, 'Melk', { verp: 'pak', dkAantal: 3, dkNieuw: true }),
  bewerkTest(MELK_DK, 'Melk', { verp: 'half' })].join(' / '),
  'ok|2026-11-20T10:00|1|pak|-|3|-|- / ok|2026-11-20T10:00|1|half|500 g|-|1 l|-'));
controle('bewerken: soort wekelijks → eenmalig: deze keer gaat mee (het aantal wordt 5, geen lijstaantal, de hoeveelheid blijft); eenmalig "?" → wekelijks: niets', () => gelijk([
  bewerkTest(MELK_DK, 'Melk', { soort: 'E' }), bewerkTest(VRAAG, 'Kaas', { soort: 'W' })].join(' / '),
  'ok|2026-11-20T10:00|5|-|500 g|-|1 l|- / ok|2026-11-20T10:00|3|-|-|-|-|-'));
controle('recept verwijderen laat de lijst ongemoeid: hoeveelheid, verpakking en notitie van het ingrediënt blijven (ook na schrijven en lezen)', () => bouwTest(
  { recepten: { tar01: { naam: 'Lasagne', ingredienten: { ing01: { naam: 'Boter', aantal: '1', hoeveel: '250 g', verp: 'pak', notitie: 'roomboter' } } } },
    artikelen: { bot01: { naam: 'Boter', soort: 'wekelijks', hoeveel: '500 g', op: '2026-11-20T10:00', voor: { tar01: { naam: 'Lasagne', aantal: '1', ing: 'ing01' } } } } }, (k, m, A) => {
    const toon = (a) => [K.aankoopHoeveel(a), a.voor.map((v) => [v.naam, v.aantal, v.hoeveel, v.verp, v.notitie].join(' ')).join()].join('|');
    const voor = toon(A('Boter'));
    const st = pas(k, m, [{ actie: 'weg', soort: 'recept', id: 'tar01' }]);
    const na = toon(A('Boter'));
    const m2 = lees(JSON.parse(k.schrijfBestand(m)));
    const terug = toon(k.artikelLijst(m2).find((a) => a.naam === 'Boter'));
    return gelijk([st, voor === na, na === terug, na].join(' / '), 'ok / true / true / 500 g; 250 g|Lasagne 1 250 g pak roomboter');
  }));
controle('recept wijzigt tegelijk met afvinken (aantal of nieuwe naam): het gekochte artikel komt niet terug; zonder afvinken gewoon', () => {
  const T1 = '2026-11-20T10:00';
  const begin = { recepten: { tar01: { naam: 'Lasagne', ingredienten: { ing01: { naam: 'Boter', aantal: '1' } } } },
    artikelen: { bot01: { naam: 'Boter', soort: 'wekelijks', op: T1, opvoor: '1', voor: { tar01: { naam: 'Lasagne', aantal: '1', ing: 'ing01' } } },
      bot02: { naam: 'Roomboter', soort: 'eenmalig' } } };
  const aantal = [{ actie: 'voor', soort: 'artikel', id: 'bot01', recept: 'tar01', naam: 'Lasagne', aantal: '2', ing: 'ing01', keer: T1 }];
  const naam = [{ actie: 'voor', soort: 'artikel', id: 'bot02', recept: 'tar01', naam: 'Lasagne', aantal: '1', ing: 'ing01', keer: T1, bron: 'bot01' },
    { actie: 'voor', soort: 'artikel', id: 'bot01', recept: 'tar01', aantal: '' }];
  const af = [{ actie: 'zet', soort: 'artikel', id: 'bot01', veld: 'op', oud: T1, nieuw: '' }];
  const doe = (hs) => bouwTest(begin, (k, m) => { pas(k, m, hs); const j = uit(k, m).artikelen; return ['bot01', 'bot02'].map((id) => (j[id].op ? 'op' : '-') + (j[id].voor ? JSON.stringify(Object.values(j[id].voor).map((v) => v.aantal)) : '')).join(' '); });
  return gelijk([doe(af.concat(aantal)), doe(af.concat(naam)), doe(aantal), doe(naam)].join(' | '), '- - | - - | op["2"] - | - op["1"]');
});
controle('afvinken en terugtikken: aankoop met winkel (? onder Elders), gekocht één keer per dag; terug haalt de dag weg tenzij er nog een aankoop die dag is', () => bouwTest(
  { winkels: { plu01: { naam: 'Plus' } }, artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-20T10:00' } } }, (k, m, A) => {
    const nu = '2026-11-21T10:15';
    const af = k.bouwAfvinken(A('Melk'), { nu, aankoop: 'k1111', winkel: 'plu01', nietBij: true });
    pas(k, m, af);
    const na = uit(k, m);
    const mand = { id: 'mel01', naam: 'Melk', op: '2026-11-20T10:00', datum: nu, aankoop: 'k1111', voor: [] };
    /* Zonder andere aankoop die dag: dag en aankoop weg. */
    const terug1 = k.bouwTerugUitMand(mand, A('Melk'), m.aankopen, '2026-11-21T10:20');
    /* Met nog een aankoop die dag (de ander): de dag blijft. */
    m.aankopen.set('k2222', { id: 'k2222', naam: 'Melk', tijd: '2026-11-21T09:00' });
    const terug2 = k.bouwTerugUitMand(mand, A('Melk'), m.aankopen, '2026-11-21T10:20');
    const nogEens = k.bouwAfvinken(Object.assign({}, A('Melk'), { op: 'x' }), { nu: '2026-11-21T18:00', aankoop: '', winkel: '', nietBij: false });
    return gelijk([af.map((h) => h.actie).join(), JSON.stringify(na.aankopen.k1111), (na.artikelen.mel01.gekocht || []).join(), terug1.map((h) => h.actie).join(), terug2.map((h) => h.actie).join(), nogEens.map((h) => h.actie).join()].join('|'),
      'aankoop,zet,gekocht|{"naam":"Melk","tijd":"2026-11-21T10:15","winkel":"plu01","onzeker":"1","artikel":"mel01","keer":"2026-11-20T10:00"}|2026-11-21T10:15|zet,nietGekocht,weg|zet,weg|zet');
  }));
controle('terugtikken na het verzetten van de aankoop: de huidige dag van de aankoop gaat weg', () => bouwTest(
  { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-20T10:00', gekocht: ['2026-11-20T09:00'] } } }, (k, m, A) => {
    /* Afgevinkt op 21 nov, daarna in Aankopen verzet naar 20 nov 09:00 (de dag bij het artikel verhuisde mee). */
    m.aankopen.set('k1111', { id: 'k1111', naam: 'Melk', tijd: '2026-11-20T09:00' });
    const mand = { id: 'mel01', naam: 'Melk', op: '2026-11-20T10:00', datum: '2026-11-21T10:15', aankoop: 'k1111', voor: [] };
    const hs = k.bouwTerugUitMand(mand, A('Melk'), m.aankopen, '2026-11-21T10:20');
    const n = hs.find((h) => h.actie === 'nietGekocht');
    return gelijk(n ? n.datum : '-', '2026-11-20T09:00');
  }));
controle('wekelijks: alles erop (wat er al op staat terug naar het vaste aantal), alles eraf met Ongedaan maken', () => bouwTest(
  { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-20T10:00', opaantal: '2' }, bro01: { naam: 'Brood', soort: 'wekelijks' } } }, (k, m, A) => {
    const wek = () => k.artikelLijst(m).filter((a) => a.letter === 'W');
    const erop = k.bouwWekelijks(wek(), '2026-11-21T10:00');
    pas(k, m, erop.hs);
    const na1 = uit(k, m).artikelen;
    const eraf = k.bouwWekelijks(wek(), '2026-11-21T10:05');
    pas(k, m, eraf.hs);
    const na2 = uit(k, m).artikelen;
    pas(k, m, eraf.terug);
    const na3 = uit(k, m).artikelen;
    return gelijk([erop.eraf, erop.n, na1.bro01.op, na1.mel01.opaantal || '', eraf.eraf, na2.mel01.op || '', na2.bro01.op || '', na3.mel01.op, na3.bro01.op].join('|'),
      'false|1|2026-11-21T10:00||true|||2026-11-20T10:00|2026-11-21T10:00');
  }));
controle('wekelijks: al op de lijst → ook de hoeveelheid van deze keer terug naar normaal; Ongedaan maken zet hem terug', () => bouwTest(
  { artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '3', hoeveel: '3 l', op: '2026-11-20T10:00', opaantal: '5', ophoeveel: '-' },
    bro01: { naam: 'Brood', soort: 'wekelijks' } } }, (k, m, A) => {
    const w = k.bouwWekelijks(k.artikelLijst(m).filter((a) => a.letter === 'W'), '2026-11-21T10:00');
    pas(k, m, w.hs);
    const na = A('Melk'), naRec = uit(k, m).artikelen.mel01;
    pas(k, m, w.terug);
    const terug = uit(k, m).artikelen.mel01;
    return gelijk([K.aankoopHoeveel(na), naRec.opaantal || '', naRec.ophoeveel || '', terug.opaantal, terug.ophoeveel].join('|'), '3 l|||5|-');
  }));
controle('eenmalig: de hoeveelheid hoort bij het artikel (zoals het aantal) en blijft na het kopen; oud ophoeveel wordt hoeveel', () => {
  const T = '2026-11-21T10:00';
  const a = bouwTest({ artikelen: { mel01: { naam: 'Melk', soort: 'eenmalig' } } }, (k, m) => {
    pas(k, m, [{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: T }, { actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'ophoeveel', oud: '', nieuw: '1 l', keer: T }]);
    const op = uit(k, m).artikelen.mel01;
    pas(k, m, [{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: T, nieuw: '' }]);
    const na = uit(k, m).artikelen.mel01;
    return [op.hoeveel, op.ophoeveel || '-', na.hoeveel, na.ophoeveel || '-'].join('|');
  });
  const m2 = lees({ artikelen: { kaa01: { naam: 'Kaas', soort: 'eenmalig', op: T, ophoeveel: '2 l' }, bro01: { naam: 'Brood', soort: 'eenmalig', op: T, hoeveel: '1 kg', ophoeveel: '-' },
    rec01: { naam: 'Room', soort: 'eenmalig', op: T, opvoor: '1', ophoeveel: '200 ml', voor: { tar01: { naam: 'Taart', aantal: '1' } } } } });
  const j = JSON.parse(kern().schrijfBestand(m2)).artikelen;
  const b = [j.kaa01.hoeveel, j.kaa01.ophoeveel || '-', j.bro01.hoeveel || '-', j.bro01.ophoeveel || '-', j.rec01.ophoeveel, m2.rechtgezet].join('|');
  return gelijk(a + ' / ' + b, '1 l|-|1 l|- / 2 l|-|-|-|200 ml|2');
});
controle('half uitgelezen: blijft er een aantal of verpakking in de naam over, dan is de hele tekst de naam', () => {
  const k = kern(), n = (t) => { const u = k.naamUitlezen(t, () => false); return [u.naam, u.aantal, u.deel, u.verp].join('/'); };
  return gelijk(['melk 2x 2 pakken', '2x half brood', 'half brood', 'cola 1,5l 2x', 'melk 2 pakken', '4 seizoenen thee'].map(n).join(' | '),
    'melk 2x 2 pakken/0// | 2x half brood/0// | brood/1//half | cola/2/2× 1500 ml/ | melk/2//pak | 4 seizoenen thee/0//');
});
controle('afronden: herhalend schuift door en onthoudt de dag van de maand; Afgerond alleen met een id', () => bouwTest(
  { acties: { a1111: { naam: 'Huur', datum: '2026-01-31', herhaal: 'maand' }, a2222: { naam: 'Bellen' } } }, (k, m) => {
    const L = k.actieLijst(m);
    const huur = L.find((a) => a.id === 'a1111'), bel = L.find((a) => a.id === 'a2222');
    const h1 = k.bouwAfronden(huur, m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111');
    const h2 = k.bouwAfronden(bel, m.acties.get('a2222'), '2026-02-01T10:00', '2026-02-01', '');
    return gelijk([h1.map((h) => h.actie + (h.veld ? ':' + h.veld + '=' + h.nieuw : '')).join(), h2.map((h) => h.actie).join()].join('|'),
      'afgerond,zet:klaar=2026-02-01T10:00,zet:datum=2026-02-28,zet:maanddag=31|zet');
  }));
/* Stap B (zoals Doen): afgeronde kopie, terugzetten, niet dubbel. */
const STAP_B = { acties: { a1111: { naam: 'Huur', datum: '2026-01-31', herhaal: 'maand', notitie: 'via bank', link: 'https://bank.example' } } };
controle('kopie: herhalend afronden → Afgerond en kopie met bij/voor, vóór het doorschuiven', () => bouwTest(STAP_B, (k, m) => {
  const huur = k.actieLijst(m)[0];
  const hs = k.bouwAfronden(huur, m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111');
  const kop = hs.find((h) => h.actie === 'nieuw');
  return gelijk([hs.map((h) => h.actie + (h.veld ? ':' + h.veld : '')).join(), JSON.stringify(kop.velden), hs[0].bij + '/' + hs[0].voorKlaar, kop.bij + '/' + kop.voorKlaar].join('|'),
    'afgerond,nieuw,zet:klaar,zet:datum,zet:maanddag|{"naam":"Huur","datum":"2026-01-31","klaar":"2026-02-01T10:00","van":"a1111","notitie":"via bank","link":"https://bank.example","afgerond":"h1111"}|a1111/|a1111/');
}));
controle('kopie: een gewone actie krijgt geen kopie en geen bij/voor', () => bouwTest({ acties: { a2222: { naam: 'Bellen' } } }, (k, m) => {
  const hs = k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a2222'), '2026-02-01T10:00', '2026-02-01', 'h2222', 'k2222');
  return gelijk(hs.map((h) => h.actie + (h.bij ? '+bij' : '')).join(), 'afgerond,zet');
}));
controle('kopie: in het model een afgeronde actie met datum en van, de herhalende geschoven', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  const L = k.actieLijst(m), kop = L.find((a) => a.id === 'k1111'), her = L.find((a) => a.id === 'a1111');
  return gelijk([kop.open, kop.datum, kop.van, kop.herhaal, her.datum, her.open, m.afgerond.size].join('|'), 'false|2026-01-31|a1111||2026-02-28|true|1');
}));
controle('niet dubbel: dezelfde keer op twee telefoons afgerond → één regel in Afgerond, één kopie, één keer geschoven', () => bouwTest(STAP_B, (k, m) => {
  const huur = k.actieLijst(m)[0], rec = m.acties.get('a1111');
  const tel1 = k.bouwAfronden(huur, rec, '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111');
  const tel2 = k.bouwAfronden(huur, rec, '2026-02-01T10:05', '2026-02-01', 'h2222', 'k2222');
  pas(k, m, tel1); const r2 = k.pasAllesToe(m, tel2).resultaten;
  return gelijk([m.afgerond.size, k.actieLijst(m).filter((a) => a.van).length, m.acties.get('a1111').datum, r2.filter((x) => x.reden === 'al-gedaan').length].join('|'), '1|1|2026-02-28|2');
}));
controle('niet dubbel: een met de hand verschoven datum telt niet als al gedaan (Afgerond-regel en kopie blijven)', () => bouwTest(STAP_B, (k, m) => {
  const huur = k.actieLijst(m)[0], rec = Object.assign({}, m.acties.get('a1111'));
  const af = k.bouwAfronden(huur, rec, '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111');
  pas(k, m, [{ actie: 'zet', soort: 'actie', id: 'a1111', veld: 'datum', oud: '2026-01-31', nieuw: '2026-02-07' }]); // de ander schuift een week
  const r = k.pasAllesToe(m, af).resultaten;
  return gelijk([m.afgerond.size, m.acties.has('k1111'), r.filter((x) => x.reden === 'al-gedaan').length].join('|'), '1|true|0');
}));
controle('niet dubbel: de volgende keer afronden telt wel', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, k.bouwAfronden(k.actieLijst(m).find((a) => a.id === 'a1111'), m.acties.get('a1111'), '2026-03-01T10:00', '2026-03-01', 'h3333', 'k3333'));
  return gelijk([m.afgerond.size, k.actieLijst(m).filter((a) => a.van).length, m.acties.get('a1111').datum].join('|'), '2|2|2026-03-31');
}));
controle('terugtikken op de kopie: herhalende terug naar die keer, kopie en Afgerond-regel weg', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  const kop = k.actieLijst(m).find((a) => a.id === 'k1111');
  pas(k, m, k.bouwTerugGedaan(kop, m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  const r = m.acties.get('a1111');
  return gelijk([r.datum, r.klaar || '', m.acties.has('k1111'), m.afgerond.size].join('|'), '2026-01-31||false|0');
}));
controle('terugtikken op de kopie zet de vorige keer terug (niet leeg); rondt de ander daarna af, dan telt dat gewoon', () => bouwTest(STAP_B, (k, m) => {
  m.acties.get('a1111').klaar = '2025-12-31T09:00';
  const rec0 = Object.assign({}, m.acties.get('a1111'));
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, k.bouwTerugGedaan(k.actieLijst(m).find((a) => a.id === 'k1111'), m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  const klaarNa = m.acties.get('a1111').klaar || '';
  /* De ander (nog niet bijgewerkt) rondt dezelfde keer echt af, vanaf de stand van vóór het afronden. */
  const ander = k.bouwAfronden(k.actieLijst(m).find((a) => a.id === 'a1111'), rec0, '2026-02-01T10:05', '2026-02-01', 'h2222', 'k2222');
  const r = k.pasAllesToe(m, ander).resultaten;
  return gelijk([klaarNa, m.afgerond.size, m.acties.has('k2222'), r.filter((x) => x.reden === 'al-gedaan').length].join('|'), '2025-12-31T09:00|1|true|0');
}));
controle('terugtikken op de kopie zet ook de maanddag terug: een maandactie op de 31e blijft op de laatste dag', () => bouwTest({ acties: { a1111: { naam: 'Huur', datum: '2026-11-30', herhaal: 'maand', maanddag: '31' } } }, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-12-04T10:00', '2026-12-04', 'h1111', 'k1111'));
  pas(k, m, k.bouwTerugGedaan(k.actieLijst(m).find((a) => a.id === 'k1111'), m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  const terug = m.acties.get('a1111');
  const na = [terug.datum, terug.maanddag || ''].join('/');
  pas(k, m, k.bouwAfronden(k.actieLijst(m).find((a) => a.id === 'a1111'), m.acties.get('a1111'), '2026-12-04T10:05', '2026-12-04', 'h2222', 'k2222'));
  return gelijk(na + '|' + m.acties.get('a1111').datum, '2026-11-30/31|2026-12-31');
}));
controle('terugtikken op een hernoemde kopie: precies zijn Afgerond-regel weg (gedaan = id)', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, [{ actie: 'zet', soort: 'actie', id: 'k1111', veld: 'naam', oud: 'Huur', nieuw: 'Huur januari' }]);
  pas(k, m, k.bouwTerugGedaan(k.actieLijst(m).find((a) => a.id === 'k1111'), m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  return gelijk([m.afgerond.size, m.acties.has('k1111'), m.acties.get('a1111').datum].join('|'), '0|false|2026-01-31');
}));
controle('terugtikken op een kopie zonder afgerond-id: de regel in Afgerond blijft (niet meer zoeken op naam en tijd)', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, [{ actie: 'zet', soort: 'actie', id: 'k1111', veld: 'afgerond', oud: 'h1111', nieuw: '' }]);
  pas(k, m, k.bouwTerugGedaan(k.actieLijst(m).find((a) => a.id === 'k1111'), m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  return gelijk(String(m.afgerond.size), '1');
}));
controle('terugtikken op een oudere kopie (sindsdien opnieuw afgerond): de kopie wordt een gewone open actie', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, k.bouwAfronden(k.actieLijst(m).find((a) => a.id === 'a1111'), m.acties.get('a1111'), '2026-03-01T10:00', '2026-03-01', 'h3333', 'k3333'));
  const kop = k.actieLijst(m).find((a) => a.id === 'k1111');
  pas(k, m, k.bouwTerugGedaan(kop, m.acties.get('k1111'), m.acties.get('a1111'), m.afgerond));
  const nu = k.actieLijst(m).find((a) => a.id === 'k1111');
  return gelijk([nu.open, nu.van, m.acties.get('a1111').datum, m.afgerond.size].join('|'), 'true||2026-03-31|2');
}));
controle('terugtikken op een gewone afgeronde actie: weer open, Afgerond blijft', () => bouwTest({ acties: { a2222: { naam: 'Bellen' } } }, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a2222'), '2026-02-01T10:00', '2026-02-01', 'h2222', ''));
  pas(k, m, k.bouwTerugGedaan(k.actieLijst(m)[0], m.acties.get('a2222'), null, m.afgerond));
  return gelijk([k.actieLijst(m)[0].open, m.afgerond.size].join('|'), 'true|1');
}));
controle('kopie telt niet bij de naam: een nieuwe actie met de naam van een kopie wordt niet samengevoegd', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  pas(k, m, [{ actie: 'zet', soort: 'actie', id: 'a1111', veld: 'naam', oud: 'Huur', nieuw: 'Huur woning' }]);
  const st = pas(k, m, [{ actie: 'nieuw', soort: 'actie', id: 'n1111', velden: { naam: 'Huur' } }]);
  return gelijk([st, m.acties.has('n1111'), m.acties.get('k1111').klaar].join('|'), 'ok|true|2026-02-01T10:00');
}));
controle('kopie: van wordt bewaard in het bestand en weer gelezen', () => bouwTest(STAP_B, (k, m) => {
  pas(k, m, k.bouwAfronden(k.actieLijst(m)[0], m.acties.get('a1111'), '2026-02-01T10:00', '2026-02-01', 'h1111', 'k1111'));
  const t = k.schrijfBestand(m), m2 = k.leesBestand(t).model;
  return gelijk(m2.acties.get('k1111').van + '|' + JSON.parse(t).acties.k1111.van, 'a1111|a1111');
}));
controle('afronden: eenmalig → vast en ster eraf; herhalend houdt ze', () => bouwTest(
  { acties: { a1111: { naam: 'Huur', datum: '2026-01-31', herhaal: 'maand', vast: '1', ster: '1' }, a2222: { naam: 'Bellen', vast: '1', ster: '1' }, a3333: { naam: 'Mailen', ster: '1' } } }, (k, m) => {
    const L = k.actieLijst(m), a = (id) => L.find((x) => x.id === id);
    const vel = (id) => k.bouwAfronden(a(id), m.acties.get(id), '2026-02-01T10:00', '2026-02-01', '').filter((h) => h.veld === 'vast' || h.veld === 'ster').map((h) => h.veld + '=' + h.nieuw).join();
    return gelijk([vel('a1111'), vel('a2222'), vel('a3333')].join('|'), '|vast=,ster=|ster=');
  }));

controle('wekelijks: een afvinken dat later binnenkomt haalt het gewoon van de lijst (niets gaat vanzelf terug)', () => {
  const r = K.synchroniseer(B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-14T06:00', gekocht: ['2026-11-07T00:00'] } } }), [
    H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-14T06:00', nieuw: '', t: '2026-11-20T17:00' }),
    H({ actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-20T00:00', t: '2026-11-20T17:00' })], NU);
  const m = JSON.parse(r.tekst).artikelen.mel01;
  const zaterdag = K.synchroniseer(B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-14T06:00' } } }), [
    H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-14T06:00', nieuw: '', t: '2026-11-21T09:00' })], NU);
  return gelijk(!!m.op + '|' + m.gekocht.join() + '|' + !!JSON.parse(zaterdag.tekst).artikelen.mel01.op, 'false|2026-11-07T00:00,2026-11-20T00:00|false');
});
controle('klok een jaar vooruit: twee rondes lang geen opruimen, geen wekelijkse reset, geen toekomstige datum in het bestand', () => {
  const ver = new Date(2027, 10, 20, 10, 0);
  const begin = B({ instellingen: { wekelijks: { auto: 'ja', dag: 'za', tijd: '06:00', teruggezet: '2026-11-21T06:00' } },
    artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2026-10-01T00:00'] }, mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2026-11-21T00:00'] } } });
  const r1 = K.synchroniseer(begin, [], ver);
  const r2 = K.synchroniseer(r1.tekst, [], ver);
  const d = JSON.parse(r2.tekst);
  return gelijk(!!d.artikelen.lam01 + '|' + !!d.artikelen.mel01.op + '|' + r1.klokVerdacht, 'true|false|true');
});
controle('terugzetten: alleen winkels en afdelingen die nog bestaan; bij lezen rechtgezet = ook opgeslagen', () => {
  const r = K.synchroniseer(B({ winkels: { w1111: { naam: 'AH', afdelingen: [{ id: 'd1111', naam: 'Zuivel' }] } } }),
    [H({ actie: 'terug', soort: 'artikel', id: 'mel01', record: { naam: 'Melk', soort: 'wekelijks', ligt: { w1111: 'd9999', w2222: '' } } })], NU);
  const rec = K.synchroniseer(B({ instellingen: { wekelijks: { auto: 'ja', dag: 'za', tijd: '06:00', teruggezet: '2026-11-21T06:00' } }, winkels: { w1111: { naam: 'AH' } }, artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', ligt: { w1111: '', w2222: '' } } } }), [], NU);
  return gelijk(JSON.stringify(JSON.parse(r.tekst).artikelen.mel01.ligt) + '|' + rec.gewijzigd + '|' + JSON.stringify(JSON.parse(rec.tekst).artikelen.mel01.ligt), '{"w1111":""}|true|{"w1111":""}');
});

controle('klok vooruit: tegen de servertijd blijft hij ook de tweede ronde verdacht', () => {
  const ver = new Date(2027, 1, 1, 10, 0);
  const begin = B({ instellingen: { wekelijks: { auto: 'ja', dag: 'za', tijd: '06:00', teruggezet: '2026-11-21T06:00' } },
    artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2026-10-01T00:00'] }, mel01: { naam: 'Melk', soort: 'wekelijks', op: '2026-11-21T09:00' } } });
  const r1 = K.synchroniseer(begin, [H({ actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2027-02-01T00:00' })], ver, '2026-11-23');
  const r2 = K.synchroniseer(r1.tekst, [], ver, '2026-11-23');
  const d = JSON.parse(r2.tekst);
  return gelijk(r1.klokVerdacht + '|' + r2.klokVerdacht + '|' + !!d.artikelen.lam01, 'true|true|true');
});
controle('lang niet gebruikt of oude backup: tegen de servertijd niet verdacht', () => {
  const r = K.synchroniseer(B({ artikelen: { tan01: { naam: 'Tandpasta', soort: 'regelmatig', gekocht: ['2026-03-01T00:00'] } } }), [], NU, '2026-11-21');
  return gelijk(r.klokVerdacht, false);
});
controle('ongeldige handelingen vervallen; het bestand blijft leesbaar', () => {
  const begin = B({ winkels: { w1111: { naam: 'AH' } }, artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } });
  const fouten = [
    H({ actie: 'gekocht', soort: 'artikel', id: 'mel01' }),
    H({ actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: 'gisteren' }),
    H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: 5 }),
    H({ actie: 'terug', soort: 'afdeling', winkel: 'w1111', afd: { id: 'd1111', naam: '' }, plaats: 0 })];
  const r = K.synchroniseer(begin, fouten, NU);
  return gelijk(r.resultaten.map((x) => x.status).join() + '|' + K.leesBestand(r.tekst).ok, 'vervallen,vervallen,vervallen,vervallen|true');
});
controle('technische velden: geen botsing, de nieuwste datum wint stil', () => {
  const begin = B({ artikelen: { cad01: { naam: 'Cadeau', soort: 'eenmalig', weg: '2026-11-24' } }, acties: { afv01: { naam: 'Afval', datum: '2026-11-28', herhaal: 'week', klaar: '2026-11-23T09:00' } } });
  const r = K.synchroniseer(begin, [
    H({ actie: 'zet', soort: 'artikel', id: 'cad01', veld: 'weg', oud: '', nieuw: '2026-11-23' }),
    H({ actie: 'zet', soort: 'actie', id: 'afv01', veld: 'klaar', oud: '', nieuw: '2026-11-23T10:00' })], NU);
  const d = JSON.parse(r.tekst);
  return gelijk(r.resultaten.map((x) => x.status).join() + '|' + d.artikelen.cad01.weg + '|' + d.acties.afv01.klaar, 'al,ok|2026-11-24|2026-11-23T10:00');
});
controle('afgeronde acties (Gedaan) ruimt de app nooit op; Afgerond niet op tijd (wel op aantal)', () => {
  const r = K.synchroniseer(B({ afgerond: { h0001: { naam: 'Afval', tijd: '2026-11-20T08:00' }, h0002: { naam: 'Bellen', tijd: '2025-07-01T10:00' } },
    acties: { a1111: { naam: 'Pakket', klaar: '2026-11-10T10:00' }, a2222: { naam: 'Oud', klaar: '2026-07-01T10:00' } } }), [], NU);
  const kort = K.synchroniseer(B({ afgerond: { h0001: { naam: 'Afval', tijd: '2026-11-20T08:00' }, h0003: { naam: 'Fiets', tijd: '2026-11-10T10:00' } },
    acties: { a1111: { naam: 'Pakket', klaar: '2026-11-10T10:00' }, a3333: { naam: 'Nieuw', klaar: '2026-11-20T10:00' }, a4444: { naam: 'Afval', herhaal: 'week', datum: '2026-11-28', klaar: '2026-01-01T10:00' } } }), [], NU);
  const d = JSON.parse(r.tekst), k = JSON.parse(kort.tekst);
  return gelijk([Object.keys(d.afgerond).join(), Object.keys(d.acties).join(), Object.keys(k.afgerond).join(), Object.keys(k.acties).join()].join('|'), 'h0001,h0002|a2222,a1111|h0001,h0003|a4444,a3333,a1111');
});
controle('namen als constructor en toString: deel bewaard, handeling vervalt netjes', () => {
  const r = K.leesBestand('{"versie":"' + K.FORMAAT + '","constructor":{"x":1}}');
  const h1 = K.pasToe(K.leegModel(), { actie: 'toString', soort: 'artikel', id: 'abc12' });
  const h2 = K.pasToe(K.leegModel(), { actie: 'instelling', naam: 'constructor', veld: 'name', nieuw: 'x' });
  return gelijk(r.ok + '|' + /"constructor"/.test(K.schrijfBestand(r.model)) + '|' + h1.status + '|' + h2.status, 'true|true|vervallen|vervallen');
});
controle('backups: vandaag ruim na de nieuwste andere backup (klok vooruit) → niets weg', () => {
  const namen = ['thuis_backup_20261014.json', 'thuis_backup_20261101.json', 'thuis_backup_20261120.json', 'thuis_backup_20261123.json', 'thuis_backup_20271228.json'];
  return gelijk(K.backupsWeg(namen, '2027-12-28').join(), '');
});
controle('klok gemeten tegen de server: meer dan een dag voor of achter is verdacht (M3/L4 ronde 4)', () => {
  const b = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } });
  const v = (s) => K.synchroniseer(b, [], NU, { serverDag: '2026-11-21', scheef: s }).klokVerdacht;
  return gelijk([v(5 * 864e5), v(-3 * 864e5), v(2 * 3600e3), v(-2 * 3600e3)].join(), 'true,true,false,false');
});
controle('klok: ook met een oude meting verdacht als de klok later sprong (anderhalf jaar vooruit, of terug)', () => {
  const b = B({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } });
  const v = (nu, dag) => K.synchroniseer(b, [], nu, { serverDag: dag, scheef: 2000 }).klokVerdacht;
  return gelijk([v(new Date(2028, 4, 1), '2026-11-21'), v(new Date(2026, 10, 10), '2026-11-21'), v(new Date(2026, 10, 25), '2026-11-21'), v(new Date(2026, 10, 20, 12), '2026-11-21')].join(), 'true,true,false,false');
});
controle('handeling met een onverwachte vorm vervalt, de rest gaat door', () => {
  const r = K.synchroniseer(B({ winkels: { w1111: { naam: 'AH' } } }), [
    H({ actie: 'volgorde', soort: 'winkel', id: 'w1111', volgorde: null }),
    H({ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } })], NU);
  return gelijk(r.ok + '|' + r.resultaten.map((x) => x.status).join() + '|' + !!JSON.parse(r.tekst).artikelen.kaa01, 'true|vervallen,ok|true');
});
controle('platte tekst: open "<!--" blijft snel; "<jong>" en "<oud>" blijven staan', () => {
  const s = Date.now(); K.schoonTekst('<!--' + 'a'.repeat(130000)); const snel = Date.now() - s < 300;
  return gelijk(snel + '|' + K.schoonTekst('Kaas <jong> of <oud>') + '|' + K.schoonTekst('a <B>b</B> <iframe src=x>c'), 'true|Kaas <jong> of <oud>|a b c');
});
controle('Niet op de lijst terug: naam intussen opnieuw gebruikt → dat artikel komt op de lijst', () => {
  const r = K.synchroniseer(B({ artikelen: { mel02: { naam: 'Melk', soort: 'eenmalig' } } }), [
    H({ actie: 'terug', soort: 'artikel', id: 'mel01', record: { naam: 'Melk', soort: 'eenmalig', op: '2026-11-21T09:00' } }),
    H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:00' })], NU);
  const d = JSON.parse(r.tekst).artikelen;
  return gelijk(Object.keys(d).join() + '|' + d.mel02.op, 'mel02|2026-11-21T09:00');
});

/* ---------- een hele ronde ---------- */
controle('ronde: wachtrij toepassen op de nieuwste versie, met resultaten', () => {
  const r = K.synchroniseer(B(VB), [
    H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-14T06:00', nieuw: '' }),
    H({ actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-21T00:00' }),
    H({ actie: 'zet', soort: 'artikel', id: 'weg99', veld: 'op', oud: '', nieuw: '2026-11-21T10:00' })
  ], NU);
  return gelijk(r.resultaten.map((x) => x.status).join() + '|' + r.gewijzigd, 'ok,ok,vervallen|true');
});
controle('ronde: zonder eigen wachtrij geen schrijven, ook als de opmaak anders is (geen heen-en-weer tussen twee telefoons); met wachtrij wel', () => gelijk([K.synchroniseer(B(VB), [], NU).gewijzigd, K.synchroniseer(B(VB), [H({ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'aantal', oud: '', nieuw: '2' })], NU).gewijzigd].join(), 'false,true'));
controle('ronde: meerDanWachtrij alleen als er iets anders veranderde dan de eigen wachtrij (opruimen)', () => {
  const t1 = K.schrijfBestand(lees({ artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2025-10-01T00:00'] }, mel01: { naam: 'Melk', gekocht: ['2026-11-20T00:00'] } } }));
  const t2 = K.schrijfBestand(lees({ artikelen: { lam01: { naam: 'Lampje', soort: 'eenmalig', gekocht: ['2026-11-01T00:00'] } } }));
  return gelijk([K.synchroniseer(t1, [], NU).meerDanWachtrij, K.synchroniseer(t2, [], NU).meerDanWachtrij, K.synchroniseer(t2, [H({ actie: 'zet', soort: 'artikel', id: 'lam01', veld: 'aantal', oud: '', nieuw: '2' })], NU).meerDanWachtrij].join(), 'true,false,false');
});
controle('ronde: Aankopen op het maximum; de eigen aankoop duwt de oudste eruit: geen andere verandering (niet alles opnieuw)', () => {
  const ak = {};
  for (let i = 0; i < 50; i++) ak['k' + String(1000 + i)] = { naam: 'Melk', tijd: '2026-11-' + String(1 + (i % 19)).padStart(2, '0') + 'T10:' + String(i % 60).padStart(2, '0') };
  const vol = K.schrijfBestand(lees({ instellingen: { aankopen: { bewaren: '50' } }, aankopen: ak }));
  const een = K.synchroniseer(vol, [H({ actie: 'aankoop', soort: 'aankoop', id: 'k2000', naam: 'Kaas', tijd: '2026-11-20T10:00' })], NU);
  /* Lager gezet op de andere telefoon: dan wel (er ging meer weg dan de eigen wachtrij erbij zette). */
  const lager = K.synchroniseer(K.schrijfBestand(lees({ instellingen: { aankopen: { bewaren: '40' } }, aankopen: ak })),
    [H({ actie: 'aankoop', soort: 'aankoop', id: 'k2000', naam: 'Kaas', tijd: '2026-11-20T10:00' })], NU);
  return gelijk([een.meerDanWachtrij, Object.keys(JSON.parse(een.tekst).aankopen).length, lager.meerDanWachtrij].join(), 'false,50,true');
});
controle('ronde: zonder wachtrij en zonder terugzetten is er niets te schrijven', () => {
  return gelijk(K.synchroniseer(K.schrijfBestand(lees(VB)), [], NU).gewijzigd, false);
});
controle('ronde: alleen een BOM is geen reden om te schrijven; bij een wijziging gaat hij eruit', () => {
  return gelijk(String(K.synchroniseer('﻿' + K.schrijfBestand(lees(VB)), [], NU).gewijzigd), 'false');
});
controle('ronde: een bestand dat geen UTF-8 is of een verkeerde opbouw heeft, wordt nooit verwerkt', () =>
  gelijk(K.synchroniseer(new Uint8Array([0xC3, 0x28]), [], NU).ok + '|' + K.synchroniseer(B({ artikelen: [] }), [], NU).reden, 'false|onjuiste-opbouw'));

/* ---------- backups ---------- */
controle('backups: laatste 14 dagen plus de eerste van elke maand (12 maanden); alleen exacte namen', () => {
  const namen = ['thuis_backup_20261122.json', 'thuis_backup_20261109.json', 'thuis_backup_20261108.json', 'thuis_backup_20261101.json', 'thuis_backup_20261102.json',
    'thuis_backup_20261015.json', 'thuis_backup_20261020.json', 'thuis_backup_20251201.json', 'thuis_backup_20251105.json', 'thuis.json', 'thuis_backup_20251105.json.bak', 'mijn_backup_20251105.json'];
  return gelijk(K.backupsWeg(namen, '2026-11-22').sort().join(), 'thuis_backup_20251105.json,thuis_backup_20261020.json,thuis_backup_20261102.json,thuis_backup_20261108.json');
});

/* ---------- weergave ---------- */
const AL = K.artikelLijst(lees(VB));
const WL = K.winkelLijst(lees(VB));
const win = (id) => WL.find((w) => w.id === id);
controle('winkel: AH — in de route, zonder winkels (Cadeau) apart, Koffie (afdeling onbekend) staat niet op de lijst', () => {
  const ind = K.winkelIndeling(AL, win('ah001'));
  return gelijk(ind.zonder.map((a) => a.naam).join() + '|' + ind.onbekend.map((a) => a.naam).join() + '|' + ind.groepen.map((g) => g.afd.naam + ':' + g.items.map((a) => a.naam)).join() + '|' + ind.elders.map((a) => a.naam).join(),
    'Cadeau||Zuivel:Melk|Schroeven');
});
controle('winkel: te koop hier maar afdeling onbekend staat onder onbekend, niet bij zonder winkel', () => {
  const ind = K.winkelIndeling(AL.map((a) => a.naam === 'Koffie' ? Object.assign({}, a, { op: '2026-11-20T09:00' }) : a), win('ah001'));
  return gelijk(ind.zonder.map((a) => a.naam).join() + '|' + ind.onbekend.map((a) => a.naam).join(), 'Cadeau|Koffie');
});
controle('winkel: Gamma — geen melk, wel schroeven', () => {
  const ind = K.winkelIndeling(AL, win('gam01'));
  return gelijk(ind.zonder.map((a) => a.naam).join() + '|' + ind.groepen.map((g) => g.afd.naam).join() + '|' + ind.elders.map((a) => a.naam).join(), 'Cadeau|IJzerwaren|Melk');
});
controle('aankoop met winkel (en vraagteken): bewaard in het bestand; zonder winkel (oud) ook goed; winkel-id volgt een samenvoeging', () => {
  const k = kern();
  const m = k.leegModel();
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan01', naam: 'Melk', tijd: '2026-11-25T09:00', winkel: 'pls01', onzeker: '1' });
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan02', naam: 'Brood', tijd: '2026-11-25T09:01' });
  const j = JSON.parse(k.schrijfBestand(m));
  const h = k.vervangIds({ actie: 'aankoop', soort: 'aankoop', id: 'aan03', naam: 'Kaas', tijd: '2026-11-25T09:02', winkel: 'oud01' }, new Map([['oud01', 'nie01']]));
  return gelijk([j.aankopen.aan01.winkel, j.aankopen.aan01.onzeker, String(j.aankopen.aan02.winkel), String(j.aankopen.aan02.onzeker), h.winkel].join('|'), 'pls01|1|undefined|undefined|nie01');
});
controle('aankoop of Afgerond wijzigen (logZet): naam, tijd, winkel; andere winkel = zeker; onzeker zelf weg; ongeldig vervalt; Afgerond alleen naam en tijd', () => {
  const k = kern(), m = k.leegModel();
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan01', naam: 'Melk', tijd: '2026-11-25T09:00', winkel: 'pls01', onzeker: '1' });
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan02', naam: 'Kaas', tijd: '2026-11-25T09:00', winkel: 'pls01', onzeker: '1' });
  k.pasToe(m, { actie: 'afgerond', soort: 'afgerond', id: 'his01', naam: 'Gras maaien', tijd: '2026-11-20T15:00' });
  const r = [
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan01', naam: ' Volle  melk ', tijd: '2026-11-24T18:30' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'ahh01' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan02', onzeker: '' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan02', tijd: '2026-11-24' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan02', onzeker: 'ja' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'aan02', naam: 'Kaas' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'afgerond', id: 'his01', naam: 'Gazon maaien', winkel: 'pls01' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'artikel', id: 'aan01', naam: 'x' }).status,
    k.pasToe(m, { actie: 'logZet', soort: 'aankoop', id: 'weg01', naam: 'x' }).status];
  const j = JSON.parse(k.schrijfBestand(m));
  const h = k.vervangIds({ actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'oud01' }, new Map([['oud01', 'nie01']]));
  return gelijk([r.join(), JSON.stringify(j.aankopen.aan01), JSON.stringify(j.aankopen.aan02), JSON.stringify(j.afgerond.his01), h.winkel].join(' | '),
    'ok,ok,ok,vervallen,vervallen,al,ok,vervallen,vervallen | {"naam":"Volle melk","tijd":"2026-11-24T18:30","winkel":"ahh01"} | {"naam":"Kaas","tijd":"2026-11-25T09:00","winkel":"pls01"} | {"naam":"Gazon maaien","tijd":"2026-11-20T15:00"} | nie01');
});
controle('actie vastzetten en ster: alleen "1" of leeg, gedeeld in het bestand', () => {
  const k = kern(), m = k.leegModel();
  k.pasToe(m, { actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Bellen' } });
  const r = [k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'act01', veld: 'vast', oud: '', nieuw: '1' }).status, k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'act01', veld: 'ster', oud: '', nieuw: 'ja' }).status,
    k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'act01', veld: 'ster', oud: '', nieuw: '1' }).status];
  const j = JSON.parse(k.schrijfBestand(m)).acties.act01, l = k.actieLijst(m)[0];
  return gelijk([r.join(), j.vast, j.ster, l.vast, l.ster].join('|'), 'ok,vervallen,ok|1|1|true|true');
});
controle('aankoop wijzigen: gekocht/nietGekocht met naAankoop vervallen als die aankoop er niet meer is', () => {
  const k = kern(), m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2026-11-20T10:00'] } } });
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan01', naam: 'Melk', tijd: '2026-11-20T10:00' });
  const a = k.pasToe(m, { actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-22T10:00', naAankoop: 'weg01' }).status;
  const b = k.pasToe(m, { actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-22T10:00', naAankoop: 'aan01' }).status;
  return gelijk([a, b, m.artikelen.get('mel01').gekocht.join()].join('|'), 'vervallen|ok|2026-11-20T10:00,2026-11-22T10:00');
});
controle('aankoop tegelijk gewijzigd: de echt laatste wijziging wint, ook als die eerder synchroniseert; de aankoopdag volgt', () => {
  const k = kern(), m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks', gekocht: ['2026-11-20T10:00'] } } });
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan01', naam: 'Melk', tijd: '2026-11-20T10:00' });
  /* Eerst de nieuwste (10:05, gesynct), dan de oudere van een telefoon die offline was (10:01). */
  const nieuw = k.pasAllesToe(m, [H({ tu: '2026-11-21T10:05', actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'pls01' })]).resultaten.map((r) => r.status).join();
  const oud = k.pasAllesToe(m, [H({ tu: '2026-11-21T10:01', actie: 'logZet', soort: 'aankoop', id: 'aan01', tijd: '2026-11-19T10:00' }),
    H({ tu: '2026-11-21T10:01', actie: 'nietGekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-20T10:00', aankoop: 'aan01', naam: 'Melk', naAankoop: 'aan01' }),
    H({ tu: '2026-11-21T10:01', actie: 'gekocht', soort: 'artikel', id: 'mel01', datum: '2026-11-19T10:00', naAankoop: 'aan01' })]).resultaten.map((r) => r.status + (r.reden ? ':' + r.reden : '')).join();
  const later = k.pasAllesToe(m, [H({ tu: '2026-11-21T10:09', actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'ahh01' })]).resultaten.map((r) => r.status).join();
  const j = JSON.parse(k.schrijfBestand(m)).aankopen.aan01;
  return gelijk([nieuw, oud, later, JSON.stringify(j), m.artikelen.get('mel01').gekocht.join()].join(' | '),
    'ok | vervallen:later-gewijzigd,vervallen,vervallen | ok | {"naam":"Melk","tijd":"2026-11-20T10:00","winkel":"ahh01","gewijzigd":"2026-11-21T10:09"} | 2026-11-20T10:00');
});
controle('wereldtijd: telefoon in Londen wijzigt later (lokaal eerder) dan die in Nederland → Londen wint', () => {
  const k = kern(), m = k.leegModel();
  k.pasToe(m, { actie: 'aankoop', soort: 'aankoop', id: 'aan01', naam: 'Melk', tijd: '2026-11-20T10:00' });
  /* Nederland 10:05 lokaal = 09:05 UTC; Londen 09:30 lokaal = 09:30 UTC (echt later). Londen synchroniseert eerst. */
  const lon = k.pasToe(m, { t: '2026-11-21T09:30', tu: '2026-11-21T09:30', actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'lon01' }).status;
  const nl = k.pasToe(m, { t: '2026-11-21T10:05', tu: '2026-11-21T09:05', actie: 'logZet', soort: 'aankoop', id: 'aan01', winkel: 'nl001' });
  return gelijk([lon, nl.status, nl.reden, m.aankopen.get('aan01').winkel].join('|'), 'ok|vervallen|later-gewijzigd|lon01');
});
controle('weerop in wereldtijd: later erop gezet in Londen telt als later, ook al is de lokale tijd eerder', () => {
  const k = kern(), m = lees({ artikelen: { mel01: { naam: 'Melk', soort: 'wekelijks' } } });
  /* Londen zet het erop om 09:30 lokaal (09:30 UTC); Nederland haalde het eraf om 10:10 lokaal (09:10 UTC). */
  k.pasToe(m, { t: '2026-11-21T09:30', tu: '2026-11-21T09:30', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '', nieuw: '2026-11-21T09:30' });
  const opu = m.artikelen.get('mel01').opu;
  const r = k.pasToe(m, { t: '2026-11-21T10:10', tu: '2026-11-21T09:10', actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-20T08:00', nieuw: '' });
  const j = JSON.parse(k.schrijfBestand(m)).artikelen.mel01;
  return gelijk([opu, r.status, String(j.opu)].join('|'), '2026-11-21T09:30|2026-11-21T09:30|weerop|2026-11-21T09:30|2026-11-21T09:30');
});
controle('herhalen elk half jaar: dag, maand en kwartaal; tekst; schema; niet bij week of jaar', () => {
  const v = [K.volgendeKeer('2026-03-05', 'halfjaar', '2026-03-06'), K.volgendeKeer('2026-08-31', 'halfjaar', '2026-09-01', 31), K.volgendeKeer('2026-03', 'halfjaar', '2026-04-01'), K.volgendeKeer('2026-K4', 'halfjaar', '2027-01-01')];
  const t = [K.herhaalTekst('2026-03-05', 'halfjaar'), K.herhaalTekst('2026-03', 'halfjaar'), K.herhaalTekst('2026-K3', 'halfjaar'), K.herhaalTekst('2026-W10', 'halfjaar'), K.herhaalTekst('2026', 'halfjaar')];
  const k = kern(), m = k.leegModel();
  k.pasToe(m, { actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Filter', datum: '2026-03-05' } });
  const z = k.pasToe(m, { actie: 'zet', soort: 'actie', id: 'act01', veld: 'herhaal', oud: '', nieuw: 'halfjaar' }).status;
  return gelijk([v.join(), t.join(' | '), z].join(' || '),
    '2026-09-05,2027-02-28,2026-09,2027-K2 || Elk half jaar: 5 mrt en 5 sep | Elk half jaar: maart en september | Elk half jaar: kwartaal 1 en 3 |  |  || ok');
});
controle('Volgende week vanaf: vanaf die dag loopt Nu t/m de zondag van volgende week; n.v.t. = deze zondag', () => {
  /* De instelling gaat als invoer mee (geen verborgen toestand in de kern). */
  const k = kern(), nu = (d, v) => ['2026-12-03', '2026-12-06', '2026-W49'].map((x) => k.inDoenFilter(x, 'nu', d, '', v) ? 'nu' : 'later').join('/');
  const r = [];
  r.push(nu('2026-11-26', 0));
  r.push(nu('2026-11-26', 4)); r.push(nu('2026-11-25', 4));
  r.push(nu('2026-11-29', 7)); r.push(nu('2026-11-28', 7));
  r.push(nu('2026-11-26', 9));
  /* Zelfde dag, andere instelling: het geheugen geeft geen oude uitkomst. */
  r.push(nu('2026-11-26', 0) === nu('2026-11-26', 4) ? 'zelfde' : 'anders');
  return gelijk(r.join(' '), 'later/later/later nu/nu/nu later/later/later nu/nu/nu later/later/later later/later/later anders');
});
controle('Nu tot en met zondag, ook als vandaag zondag is; maandag = Later', () => gelijk(['2026-11-29', '2026-11-30', '2026-W48'].map((d) => ['nu', 'later'].find((f) => K.inDoenFilter(d, f, '2026-11-29'))).join(), 'nu,later,nu'));
controle('CSV: vastgezet en belangrijk in de status van een actie', () => { const m = VB_CSV(); m.acties.get('act01').vast = '1'; m.acties.get('act01').ster = '1'; return /\nActie;Schilder bellen;[^\r]*;vastgezet, belangrijk\r/.test(K.backupCsv(m)) || 'niet gevonden'; });
controle('winkel: aanbod per afdeling (ook niet op de lijst); verdwenen afdeling = onbekend; zonder winkels hoort er niet bij', () => {
  const W = { id: 'pls', afdelingen: [{ id: 'agf', naam: 'Groente' }, { id: 'zui', naam: 'Zuivel' }] };
  const A = [{ naam: 'Appels', op: '', plekken: [{ winkel: 'pls', afd: 'agf' }] }, { naam: 'Melk', op: 'x', plekken: [{ winkel: 'ahh', afd: '' }, { winkel: 'pls', afd: 'zui' }] },
    { naam: 'Kaas', op: '', plekken: [{ winkel: 'pls', afd: 'weg' }] }, { naam: 'Stroop', op: '', plekken: [{ winkel: 'pls', afd: '' }] },
    { naam: 'Schroeven', op: 'x', plekken: [] }, { naam: 'Brood', op: '', plekken: [{ winkel: 'ahh', afd: '' }] }];
  const r = K.winkelAanbod(A, W);
  return gelijk([...r.per].map(([id, l]) => id + ':' + l.map((a) => a.naam).join('+')).join() + '|' + r.onbekend.map((a) => a.naam).join('+'), 'agf:Appels,zui:Melk|Kaas+Stroop');
});
controle('winkelkeuze: nodig = iets dat nergens anders te koop is; ook elders telt mee maar maakt niet nodig', () => {
  const t = K.winkelTellingen(AL, WL).map((x) => x.naam + ':' + (x.moet ? 'nodig' : 'kan') + ':' + x.alleen.join('+') + '/' + x.ook.join('+')).join();
  return gelijk(t, 'Albert Heijn:kan:/Melk,Gamma:nodig:Schroeven/,Plus:kan:/Melk');
});
controle('winkelkeuze: alleen waar iets is vastgelegd, alfabetisch; na kopen valt een winkel weg', () => {
  const t1 = K.winkelTellingen(AL, WL).map((x) => x.naam + ' ' + x.aantal).join();
  const t2 = K.winkelTellingen(AL.map((a) => a.naam === 'Melk' ? Object.assign({}, a, { op: '' }) : a), WL).map((x) => x.naam).join();
  return gelijk(t1 + '|' + t2, 'Albert Heijn 1,Gamma 1,Plus 1|Gamma');
});
controle('suggestie: na drie aankopen en langer dan gewoonlijk geleden', () => {
  const s = K.suggestie(['2026-10-03', '2026-10-24', '2026-10-10', '2026-10-17'], '2026-11-21');
  return gelijk(s && K.suggestieTekst(s), '24 okt · elke week');
});
controle('jaartal alleen als het niet dit jaar is: lijst, leesstand/kiezer en "laatst gekocht"', () => gelijk([
  K.periodeTekst('2026-03-05', '2026-11-26'), K.periodeTekst('2026-03-05', '2026-11-26', true), K.periodeTekst('2027-03-05', '2026-11-26', true),
  K.periodeTekst('2026-12', '2026-11-26', true), K.periodeTekst('2027-01', '2026-11-26', true), K.periodeTekst('2027-K1', '2026-11-26', true),
  K.gekochtTekst(['2025-12-20']), K.gekochtTekst(['2026-01-03'])].join('|'),
  'do 5 mrt|do 5 maart|vr 5 maart 2027|december|januari 2027|kwartaal 1 2027|Laatst gekocht 20 dec 2025|Laatst gekocht 3 jan'));
controle('herhaaltekst: hoe een herhaling uitpakt', () => gelijk([
  K.herhaalTekst('2026-11-29', 'week'), K.herhaalTekst('2026-12-05', 'maand'), K.herhaalTekst('2027-02-28', 'maand'), K.herhaalTekst('2026-12-31', 'maand'), K.herhaalTekst('2027-02-28', 'maand', 31),
  K.herhaalTekst('2026-12-05', 'kwartaal'), K.herhaalTekst('2026-12-31', 'kwartaal'), K.herhaalTekst('2026-12-05', 'jaar'), K.herhaalTekst('2028-02-29', 'jaar'),
  K.herhaalTekst('2026-12', 'maand'), K.herhaalTekst('2026-12', 'kwartaal'), K.herhaalTekst('2026-12', 'jaar'), K.herhaalTekst('2026-K4', 'kwartaal'), K.herhaalTekst('2026-K4', 'jaar'),
  K.herhaalTekst('2027', 'jaar'), K.herhaalTekst('2026-12', 'week'), K.herhaalTekst('', 'week'), K.herhaalTekst('2026-12-05', '')].join('|'),
  'Elke zondag|Elke maand op de 5e|Elke maand op de 28e|Elke maand op de 31e, in een kortere maand de laatste dag van de maand|Elke maand op de 31e, in een kortere maand de laatste dag van de maand|' +
  'Elk kwartaal: 5 mrt, 5 jun, 5 sep en 5 dec|Elk kwartaal: 31 mrt, 30 jun, 30 sep en 31 dec|Elk jaar op 5 december|Elk jaar op 29 februari, anders 28 februari|' +
  'Elke maand|Elk kwartaal: maart, juni, september en december|Elk jaar in december|Elk kwartaal|Elk jaar in kwartaal 4|Elk jaar|||'));
controle('suggestie: niet bij te weinig aankopen of als het nog niet zo lang geleden is', () =>
  gelijk(K.suggestie(['2026-10-24', '2026-11-14'], '2026-11-21') === null && K.suggestie(['2026-10-24', '2026-10-31', '2026-11-07', '2026-11-18'], '2026-11-21') === null, true));
controle('gekocht: één regel; "meestal" pas vanaf drie aankopen', () => gelijk([
  K.gekochtTekst([]), K.gekochtTekst(['2026-11-08', '2026-11-15']), K.gekochtTekst(['2026-11-15', '2026-10-25', '2026-11-08', '2026-11-01'])].join('|'),
  'Nog niet gekocht|Laatst gekocht 15 nov|Laatst gekocht 15 nov · meestal elke week'));
controle('zoeken: deel van de naam, zonder hoofdletters en accenten', () => {
  const al = K.artikelLijst(lees({ artikelen: { a1111: { naam: 'Crème fraîche' }, a2222: { naam: 'Café-noir' }, a3333: { naam: 'Kaas' } } }));
  return gelijk(K.zoekArtikelen(al, 'creme FRAI').map((a) => a.naam).join() + '|' + K.zoekArtikelen(al, 'cafe').map((a) => a.naam).join(), 'Crème fraîche|Café-noir');
});
controle('een onbekende handeling (hoeveelWeg) en gekocht zonder tijd vervallen; de lijst blijft zoals hij was', () => {
  const k = kern(); const m = lees({ artikelen: { bot01: { naam: 'Boter', soort: 'regelmatig', op: '2026-11-21T09:00', ophoeveel: '500 g' } } });
  const st = [k.pasToe(m, H({ actie: 'hoeveelWeg', soort: 'artikel', id: 'bot01', deel: '500 g' })).status,
    k.pasToe(m, H({ actie: 'gekocht', soort: 'artikel', id: 'bot01', datum: '2026-11-21' })).status];
  return gelijk([st.join(), m.artikelen.get('bot01').ophoeveel].join('|'), 'vervallen,vervallen|500 g');
});

/* ================= bewakers (opbouw van de code) ================= */
/* Geen gedrag maar vorm: wat nieuwe code makkelijk weer breekt (vuistregel in ontwerp.md §7a). */
/* ---------- veiligheid ---------- */
controle('geen externe scripts', () => !/<script[^>]*\bsrc=/i.test(html) || 'er staat een <script src>');
controle('aanmelding niet in localStorage: alleen de stand van de donkere modus (licht of donker) staat er', () => {
  const alle = [...scripts.matchAll(/localStorage\.setItem\(([^,]*),/g)].map((m) => m[1]);
  return gelijk(alle.join(), 'DONKER_ONTHOUDEN');
});
controle('veiligheid: CSP — alleen eigen bestanden en Microsoft, alleen de eigen scripts (hash), geen formulieren of base', () => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  if (!m) return 'CSP ontbreekt';
  const c = m[1];
  /* 6.1: geen 'unsafe-inline' voor scripts, maar de hash van het eigen script, en die klopt. */
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => "'sha256-" + require('crypto').createHash('sha256').update(x[1], 'utf8').digest('base64') + "'");
  /* In de mutatieloop (APP gezet) verandert het script en dus de hash: dan alleen nagaan dat er een hash staat. */
  /* De vaste vorm van conventies.md (check_app): 'self' met de hashes. */
  const scriptRegel = process.env.APP ? (/script-src 'self'(?: 'sha256-[A-Za-z0-9+/]{43}=')+;/.exec(c) || ['ontbreekt'])[0] : "script-src 'self' " + scripts.join(' ') + ';';
  const regels = ["default-src 'none'", scriptRegel, "base-uri 'none'", "form-action 'none'", 'connect-src \'self\' https://login.microsoftonline.com https://graph.microsoft.com'];
  const mist = regels.filter((r) => c.indexOf(r) === -1);
  const vreemd = (/connect-src([^;]*)/.exec(c)[1].match(/https:\/\/[^\s;]+/g) || []).filter((h) => !/(microsoftonline\.com|graph\.microsoft\.com|1drv\.com|microsoftpersonalcontent\.com|sharepoint\.com|livefilestore\.com)$/.test(h));
  return (!mist.length && !vreemd.length) || JSON.stringify({ mist, vreemd });
});
controle('veiligheid: index.html (alleen doorsturen) draait geen enkel script (script-src \'none\', de vaste CSP verder)', () => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(fs.readFileSync(path.join(path.dirname(APP), 'index.html'), 'utf8'));
  return !!m && /^default-src 'none'; script-src 'none'; /.test(m[1]) || (m && m[1]);
});
controle('veiligheid: geen verwijzer meesturen', () => /<meta name="referrer" content="no-referrer">/.test(html) || 'referrer-regel ontbreekt');
controle('veiligheid: gegevens nooit via innerHTML (alleen vaste tekst, iconen en getallen)', () => {
  const verdacht = (scripts.match(/innerHTML\s*[+]?=\s*[^;]+;/g) || []).filter((r) => /\.naam|\.tekst|\.notitie|\.link|titel\b|opt\.(titel|naam)|naam\s*\+|\+\s*naam/.test(r));
  return !verdacht.length || verdacht.join(' | ');
});


/* ---------- opbouw en namen ---------- */
controle('opbouw: het overzicht bovenin het script noemt precies de koppen, in dezelfde volgorde', () => {
  const kort = (t) => t.replace(/^kern: /, '').split(/:| \(/)[0].trim();
  const koppen = [...scripts.matchAll(/^\/\* -{10} (.+?) -{10}/gm)].map((m) => kort(m[1]));
  const kop = (scripts.match(/\/\* thuis — [\s\S]*?\*\//) || [''])[0];
  const lijst = (kop.split('): ')[1] || '').split('Veiligheid:')[0].replace('daarna:', '·').replace(/\.\s*$/, '').split('·').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (lijst.length > 20 && lijst.join('|') === koppen.join('|')) || JSON.stringify({ alleenKop: koppen.filter((k) => !lijst.includes(k)), alleenLijst: lijst.filter((k) => !koppen.includes(k)), volgorde: lijst.join('|') !== koppen.join('|') });
});
controle('toestand: elke globale buiten de kern staat in het overzicht bovenin, en het overzicht noemt niets wat er niet is', () => {
  const na = scripts.slice(scripts.indexOf('/* == einde kern == */'));
  const decl = [];
  for (const m of na.matchAll(/^let ([^;\n]+)|^const ([a-z][\w$]*) = (?:\{|new (?:Map|Set|WeakMap))([^;\n]*)/gm)) {
    if (m[1]) decl.push(...m[1].replace(/\/\/.*$/, '').split(/,(?![^({[]*[)}\]])/).map((x) => x.split('=')[0].trim()));
    else { decl.push(m[2]); for (const x of (m[3] || '').matchAll(/, ([a-z][\w$]*) = /g)) decl.push(x[1]); }
  }
  const blok = (scripts.match(/\/\* Toestand: [\s\S]*?\*\//) || [''])[0];
  const lijst = blok.split(/\n/).slice(2).join(' ').replace(/\([^)]*\)/g, '').replace(/[A-Z][a-z ]+:/g, ' ').replace('*/', '').match(/[A-Za-z_$][\w$]*/g) || [];
  const mist = decl.filter((n) => !lijst.includes(n)), teveel = lijst.filter((n) => !decl.includes(n));
  return (decl.length > 50 && !mist.length && !teveel.length) || JSON.stringify({ mist, teveel });
});
controle('namen: elk scherm heet in de code zoals zijn tabblad (data-scherm, scherm-…, teken…)', () => {
  const nav = (html.match(/<nav[\s\S]*?<\/nav>/) || [''])[0];
  const mis = [...nav.matchAll(/data-scherm="([a-z]+)"[^>]*aria-label="([^"]+)"/g)].filter((m) => m[1] !== m[2].toLowerCase()
    || !html.includes('id="scherm-' + m[1] + '"') || !new RegExp('function teken' + m[2] + '\\(').test(scripts)).map((m) => m[1] + '/' + m[2]);
  return !mis.length || mis.join(', ');
});
controle('synchroniseren: toestand in drie delen naar levensduur (sync, syncSessie, syncKeuze), geen vlag dubbel', () => {
  const veld = (naam) => { const m = new RegExp('^const ' + naam + ' = \\{([^}]*)\\};', 'm').exec(scripts); return m ? m[1].split(',').map((x) => x.split(':')[0].trim()).sort() : []; };
  const s = veld('sync'), se = veld('syncSessie'), k = veld('syncKeuze');
  const dubbel = s.concat(se, k).filter((x, i, a) => a.indexOf(x) !== i);
  return gelijk([se.join(), k.join(), dubbel.length, s.includes('gepeild') || s.includes('opnieuwOk')].join('|'), 'gepeild,persistGevraagd,serverDag|leegGekozen,opnieuwOk,vanTelefoonBewaard|0|false');
});
controle('panelen: één opbouw (paneelBasis) voor leesvenster, keuze, bewerken en backup', () => {
  const i = scripts.indexOf('function paneelBasis('), j = scripts.indexOf('\n}\n', i);
  const alle = (scripts.match(/<div class="paneel">/g) || []).length, daar = i < 0 ? 0 : (scripts.slice(i, j).match(/<div class="paneel">/g) || []).length;
  return gelijk(alle + ',' + daar, '1,1');
});
controle('opslag: alles via OPSLAG; ONEDRIVE alleen in zijn eigen object', () => {
  const i = scripts.indexOf('const ONEDRIVE = {'), j = scripts.indexOf('\n};\n', i);
  const buiten = scripts.slice(0, i) + scripts.slice(j);
  const lek = (buiten.match(/ONEDRIVE\.\w+/g) || []);
  return gelijk(lek.join() + '|' + /const OPSLAG = ONEDRIVE;/.test(buiten), '|true');
});
controle('levenscyclus: één luisteraar voor achtergrond/terug in beeld, en alle vaste timers in het blok levenscyclus', () => {
  const blok = scripts.slice(scripts.indexOf('/* ---------- levenscyclus:'), scripts.indexOf('/* ---------- start ---------- */'));
  const luister = (scripts.match(/addEventListener\('visibilitychange'/g) || []).length, inBlokL = (blok.match(/addEventListener\('visibilitychange'/g) || []).length;
  const timers = (scripts.match(/\bsetInterval\(/g) || []).length, inBlokT = (blok.match(/\bsetInterval\(/g) || []).length;
  return gelijk([luister, inBlokL, timers === inBlokT].join(), '1,1,true');
});
controle('elk tabblad kijkt zelf of het in beeld is; tekenTab roept ze gewoon allemaal aan', () => {
  const tab = functieBron('tekenTab'), zelf = ['tekenArtikelen', 'tekenBoodschappen', 'tekenDoen', 'tekenInstellingen', 'tekenWinkels']
    .every((f) => /\binBeeld\('/.test(functieBron(f).split('\n').slice(0, 4).join('\n')));
  /* Of een tabblad in beeld is: alleen via inBeeld of tabNu (niet los $('scherm-…').hidden); alleen toonScherm zet het. */
  const los = (scripts.match(/\$\('scherm-(?:\w+'|' \+ [^)]+)\)\.hidden(?! =)/g) || []).length;
  return gelijk([/hidden/.test(tab), zelf, los].join(), 'false,true,1');
});
controle('meldingen: elke naam alleen in de tabel M, en geen twee soorten met dezelfde naam', () => {
  const tab = /const M = Object\.freeze\(\{([\s\S]*?)\}\);/.exec(scripts);
  if (!tab) return 'tabel M ontbreekt';
  const waarden = [...tab[1].matchAll(/'(m-[a-z0-9-]+)'/g)].map((m) => m[1]);
  const dubbel = waarden.filter((w, i) => waarden.indexOf(w) !== i);
  const los = [...scripts.replace(tab[0], '').matchAll(/['"](m-[a-z0-9-]+)['"]/g)].map((m) => m[1]);
  return (!dubbel.length && !los.length) || ('dubbel: ' + dubbel.join() + ' los: ' + los.join());
});
controle('versiestempel aanwezig', () => /Versie [0-9A-F]{7}-[0-9A-F]{3}/.test(html));
controle('geen dubbele namen bovenin het script (een tweede function met dezelfde naam vervangt stil de eerste, ook in de kern)', () => {
  const namen = [...scripts.matchAll(/^(?:async )?function ([A-Za-z0-9_$]+)|^(?:const|let|var) ([A-Za-z0-9_$]+)/gm)].map((m) => m[1] || m[2]);
  const dubbel = namen.filter((n, i) => namen.indexOf(n) !== i);
  return !dubbel.length || 'dubbel: ' + Array.from(new Set(dubbel)).join(', ');
});
controle('code: geen ongebruikte namen bovenin het script (functies, constanten, variabelen)', () => {
  const zonderCommentaar = scripts.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  const namen = [...zonderCommentaar.matchAll(/^(?:async function|function|const|let) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const los = namen.filter((n) => (zonderCommentaar.match(new RegExp('(^|[^\\w$.]|\\.\\.\\.)' + n.replace(/\$/g, '\\$') + '(?![\\w$])', 'g')) || []).length < 2);
  return !los.length || los.join(', ');
});
controle('code: het hele script is geldige JavaScript (niet alleen de kern)', () => { try { new (require('vm').Script)(scripts); return true; } catch (e) { return e.message; } });
controle('geen functie langer dan 50 regels (bovenin het script)', () => {
  const lang = [];
  const r = scripts.split('\n');
  for (let i = 0; i < r.length; i++) {
    const m = /^(?:async )?function ([\w$]+)\(.*\{\s*$/.exec(r[i]);
    if (!m) continue;
    let j = i + 1; while (j < r.length && r[j] !== '}') j++;
    if (j - i > 50) lang.push(m[1] + ' ' + (j - i));
  }
  return gelijk(lang.join(', '), '');
});
controle('geen regel langer dan 160 tekens (behalve de CSP en een data-URI: gegenereerd of gecodeerd)', () => {
  const lang = html.split('\n').map((r, i) => [i + 1, r]).filter(([, r]) => r.length > 160 && !/Content-Security-Policy|url\("data:/.test(r));
  return gelijk(lang.map(([n, r]) => n + ':' + r.length).join(', '), '');
});

/* ---------- één plek ---------- */
controle('code: opzoeken op naam of id via de opzoektabellen (artikelOpNaam, actieOpNaam, artikelOpId, actieOpId, receptOpId, winkelOpId), niet door een lijst te lopen', () => {
  const los = [...scripts.matchAll(/\b(?:artikelen|acties|recepten|winkels)\.(?:find|some|filter)\(\((\w+)\) => \1\.(?:sleutel|id) ===[^\n]*|acties\.(?:find|some)\([^\n]*normNaam\([^\n]*/g)]
    .map((m) => m[0].slice(0, 80)).filter((t) => !t.startsWith("acties.find((a) => a.id !== behalve && !a.van"));
  return !los.length || los.join(' | ');
});
controle('code: "zelfde dag + zelfde naam" alleen in aankopenOpDag (geen eigen filter op aankopen met dag en naam)', () => {
  const k = scripts.indexOf('function aankopenOpDag('), e = scripts.indexOf('\n}\n', k);
  const buiten = scripts.slice(0, k) + scripts.slice(e);
  const los = [...buiten.matchAll(/aankopen\.values\(\)\)\.(?:some|filter|find)\([^\n]*slice\(0, 10\) === [^\n]*normNaam\(k\.naam\)/g)].map((m) => m[0].slice(0, 80));
  return (k > 0 && !los.length) || los.join(' | ') || 'aankopenOpDag ontbreekt';
});
/* Het lijstje boven de balk of een veld (tagLijst) gaat alleen via lijstje: daar worden de opties gebouwd (ook de focus
   vasthouden), en welk lijstje open is staat in lijstje.soort, niet in het label voor de schermlezer. */
controle('lijstje boven de balk: opties, sluiten, soort, tonen en plaatsen alleen via het object lijstje', () => {
  const tel = (re, t = scripts) => (t.match(re) || []).length;
  const obj = scripts.slice(scripts.indexOf('const lijstje = {'), scripts.indexOf('\n};', scripts.indexOf('const lijstje = {')));
  const buiten = (re) => tel(re) - tel(re, obj);
  return gelijk([tel(/className = 'tagoptie/g), tel(/tagLijst\.hidden = true/g), tel(/tagLijst\.getAttribute\('aria-label'\)/g),
    buiten(/tagLijst\.style\./g), buiten(/tagLijst\.hidden = false/g)].join(), '1,2,0,0,0');
});
controle('tekstvakken: meegroeien (vakGroei) en Enter (bijEnter) elk op één plek', () => gelijk([
  (scripts.match(/style\.height = 'auto'/g) || []).length, (scripts.match(/e\.key === 'Enter'\) \{ e\.preventDefault\(\);/g) || []).length].join(), '1,1'));
controle('lijstregels uit het geheugen op één plek (uitGeheugen: één regel voor hergebruik, één grens)', () =>
  gelijk([(scripts.match(/return g\.rij/g) || []).length, (scripts.match(/[a-z]Geheugen\.size > (?:artikelen|acties)\.length/g) || []).length].join(), '1,0'));
controle('code: hoeveelheid en invoer op één plek (scheidingsteken alleen in hoeveelDelen, uitlezen van getypte tekst via invoerUitlezen, de regel via hoeveelRegel)', () => {
  const js = html.slice(html.indexOf('<script>'), html.lastIndexOf('</script>'));
  const tel = (re) => (js.match(re) || []).length;
  return gelijk([tel(/split\('; '\)/g), tel(/naamUitlezen\(/g), tel(/className = 'hoeveel'|class="hoeveel"/g)].join(), '1,2,1');
});
controle('eenheden: één tabel (EENHEDEN); herkennen en tonen zijn daaruit afgeleid, elk woord één keer', () => {
  const woorden = K.EENHEDEN.flatMap((e) => e.woorden);
  const uniek = new Set(woorden).size === woorden.length;
  const afgeleid = Object.keys(K.EENHEID).length === woorden.length && K.EENHEDEN.every((e) => e.woorden.every((w) => K.EENHEID[w][0] === e.basis && K.EENHEID[w][1] === (e.keer || 1)));
  const tonen = Object.keys(K.PRODUCTDEEL).join() === K.EENHEDEN.filter((e) => e.toon).map((e) => e.basis).join();
  return gelijk([uniek, afgeleid, tonen].join(), 'true,true,true');
});
controle('keuzeknoppen: alleen keuzeKnop zet "gekozen = kleur, anders zonder achtergrond"', () => {
  const k = scripts.indexOf('function keuzeKnop('), e = scripts.indexOf('\n}\n', k);
  const buiten = scripts.slice(0, k) + scripts.slice(e);
  const los = [...buiten.matchAll(/style\.background = [^;\n]*\? [^;\n]*: 'transparent'/g)].map((m) => m[0].slice(0, 70));
  return (k > 0 && !los.length) || los.join(' | ') || 'keuzeKnop ontbreekt';
});
controle('het pijltje van een keuzeveld (mveld) alleen via de CSS (--pijl), niet los in de opmaak', () => gelijk((html.match(/M6 9l6 6 6-6/g) || []).length, 2));
controle('opmaak: elk data-plaatje (pijltje enz.) staat één keer in de CSS (hergebruik via een variabele)', () => {
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const dubbel = Object.entries((css.match(/url\("data:[^"]+"\)/g) || []).reduce((t, u) => ((t[u] = (t[u] || 0) + 1), t), {})).filter(([, n]) => n > 1);
  return gelijk(dubbel.map(([u, n]) => n + '× ' + u.slice(0, 60)).join(', '), '');
});
controle('kleuren: het script heeft geen losse kleurcodes buiten KL en KL_DONKER; die en de CSS-variabelen met dezelfde naam zijn gelijk (licht en donker); dezelfde lichte kleur onder een andere naam is ook in donker gelijk', () => {
  const kl = scripts.match(/const KL = Object\.freeze\(\{([\s\S]*?)\}\);/);
  if (!kl) return 'geen KL';
  const kd = scripts.match(/const KL_DONKER = Object\.freeze\(\{([\s\S]*?)\}\);/);
  if (!kd) return 'geen KL_DONKER';
  const zonder = scripts.replace(kl[0], '').replace(kd[0], '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  const los = [...zonder.matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((m) => zonder.slice(Math.max(0, m.index - 40), m.index + 7));
  const blok = (begin) => { const i = html.indexOf(begin); return html.slice(i, html.indexOf('}', i)); };
  const vars = (t) => Object.fromEntries([...t.matchAll(/--([a-z]+):(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2].toUpperCase()]));
  const verschil = (k, css, pre) => [...k.matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)].filter((m) => css[m[1]] && css[m[1]] !== m[2].toUpperCase()).map((m) => pre + m[1]);
  const anders = verschil(kl[1], vars(blok(':root{--herhaal')), '').concat(verschil(kd[1], vars(blok('html.donker{color-scheme')), 'donker:'));
  /* Dezelfde lichte kleur onder een andere naam (grijsIcoon en --zwak) krijgt in donker ook dezelfde kleur. Niet de
     -v-kleuren (--paarsv …) en wit (KL.wit): vlakken met witte tekst en die tekst zelf, die bewust gelijk blijven. */
  const licht = vars(blok(':root{--herhaal')), donker = vars(blok('html.donker{color-scheme')), naar = new Map();
  const zet = (bron, h, d) => { const k = h.toUpperCase(); (naar.get(k) || naar.set(k, new Map()).get(k)).set(bron, (d || h).toUpperCase()); };
  for (const [n, h] of Object.entries(licht)) if (!/v$/.test(n)) zet('--' + n, h, donker[n]);
  const kdo = Object.fromEntries([...kd[1].matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)].map((m) => [m[1], m[2]]));
  for (const m of kl[1].matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)) if (m[1] !== 'wit') zet(m[1], m[2], kdo[m[1]]);
  for (const [h, b] of naar) if (new Set(b.values()).size > 1) anders.push(h + ' → ' + [...b].map(([n, d]) => n + ':' + d).join(' '));
  return !los.length && !anders.length || JSON.stringify({ los, anders });
});
controle('kleuren in de CSS: alleen als rol (variabele); buiten de rollen geen kleurcode, behalve wit', () => {
  const css = (/<style>([\s\S]*?)<\/style>/.exec(html) || [])[1] || '';
  const zonder = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[a-z][a-z-]*:#[0-9A-Fa-f]{6}/g, '');
  const los = [...zonder.matchAll(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b/g)].filter((m) => !/^#(?:FFFFFF|FFF)$/i.test(m[0]))
    .map((m) => zonder.slice(Math.max(0, m.index - 40), m.index + 7).replace(/\s+/g, ' '));
  return !!css && (!los.length || los.join(' | '));
});
controle('rondjes: één definitie, gevuld even groot als de buitenkant van open (13,5 = 12,4 + 2,2/2)', () => {
  /* Een afgebroken string ('…' +\n '…') eerst weer aan elkaar. */
  const r = ((scripts.match(/const RONDJE = \{[\s\S]*?\n\};/) || [''])[0]).replace(/'\s*\+\s*\n\s*'/g, '').replace(/\s*\+\s*\n\s*/g, ' + ');
  if (!r) return 'RONDJE ontbreekt';
  const gevuld = [...r.matchAll(/r="([\d.]+)" fill="' \+ KL\./g)].map((m) => +m[1]);
  const open = [...r.matchAll(/r="([\d.]+)" fill="none" stroke="' \+ KL\.\w+ \+ '" stroke-width="([\d.]+)"/g)].map((m) => +m[1] + m[2] / 2);
  return (gevuld.length >= 2 && open.length >= 2 && gevuld.concat(open).every((x) => Math.abs(x - 13.5) < 0.01)) || JSON.stringify({ gevuld, open });
});

/* ---------- opmaak en toegankelijkheid ---------- */
/* Elke id in de opmaak wordt ergens gebruikt (script, CSS, een verwijzing als for of aria-labelledby, of de tests); een
   id die nergens meer voorkomt, is een rest. */
controle('geen ongebruikte id in de opmaak', () => {
  const tests = ['thuis-dom.cjs', 'test-opmaak.py'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  const ids = new Set([...html.matchAll(/\bid="([A-Za-z][\w-]*)"/g)].map((m) => m[1]));
  const keer = (t, id) => (t.match(new RegExp('[\'"#]' + id + '(?![\\w-])', 'g')) || []).length;
  return gelijk([...ids].filter((id) => keer(html, id) < 2 && !keer(tests, id)).join(), '');
});
controle('elke id die het script opvraagt (ook via querySelector(\'#…\')) staat letterlijk in het bestand (id="…" of .id = \'…\')', () => {
  const gezet = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));
  const gevraagd = new Set([...scripts.matchAll(/(?:getElementById|\$)\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
    .concat([...scripts.matchAll(/querySelector(?:All)?\(\s*["'](?:[^"']*\s)?#([A-Za-z][\w-]*)/g)].map((m) => m[1])));
  return gelijk([...gevraagd].filter((id) => !gezet.has(id)).sort().join(), '');
});
controle('geen rollen die meer beloven dan de app doet: geen radiogroep of listbox zonder pijltjesbediening', () =>
  gelijk([/role="radiogroup"|'radio'\)|'listbox'|'option'\)/.test(scripts + html.replace(scripts, ''))].join(), 'false'));

/* ---------- gegevensformaat ---------- */
/* Toegestane waarden: een oudere app maakt een waarde die hij niet kent leeg (geldig/rechtzet) en schrijft dat terug.
   Daarom vraagt elke verandering van wat toegestaan is een nieuw FORMAAT (dan schrijft een oudere app niet meer).
   De vingerafdruk is per veld en op gedrag: elk veld krijgt een vaste reeks proefwaarden in een klein bestand, en wat
   de kern ervan maakt (bewaard, rechtgezet, overgeslagen als kapot) en wat een wijziging mag (geldig) telt; zo telt ook
   een hulpconstante of een rechtzetregel mee. Verandert er iets bij een bestaand veld (of verdwijnt er een), dan een nieuw FORMAAT en hier de
   hele tabel bijwerken (de test geeft hem). Een nieuw optioneel veld (een oudere app bewaart het als onbekend veld):
   alleen zijn regel erbij. Gedrag dat een oudere app niet anders maakt (een andere naam voor dezelfde constante)
   verandert de vingerafdruk niet. */
const PROEF = ['', '0', '1', '2', '5', '9', '10', '20', '99', '100', '999', '1000', '1001', '-1', '01', '1,5', 'x', 'ja', 'aan',
  'eenmalig', 'wekelijks', 'regelmatig', 'week', 'maand', 'kwartaal', 'jaar', '1w', '1m', '3m', '6m', '1j', '2026-11-20', '2026-11-20T10:00',
  '2026-11-20T25:00', '2026-11', '2026-W47', '2026-Q4', '2026', 'ooit', 'https://a.nl/x', 'http://a.nl', 'javascript:x', 'mailto:a@b.nl',
  '500 g', '1 l', '2× 500 g', '1 kg; 250 g', '1 pak', '2 pakken', '1 stuk', 'p1111', 'p11112222333', 'w1111', 'a1111', 'r1111', 'i1111', 'Plus', '#tag',
  'a\nb', 'x'.repeat(300), [], ['2026-11-20T10:00'], ['2026-11-20'], {}, { w1111: '' }, { w1111: 'a1111' }, [{ id: 'a1111', naam: 'Z' }],
  { i1111: { naam: 'Melk', aantal: '2' } }, 3, true, null];
function vingerafdrukken() {
  const hash = (x) => require('crypto').createHash('sha256').update(x).digest('hex').slice(0, 8);
  const basis = { winkels: { w1111: { naam: 'Plus', afdelingen: [{ id: 'a1111', naam: 'Z' }] } }, artikelen: { p1111: { naam: 'Melk' } },
    recepten: { r1111: { naam: 'Soep' } } };
  const uit = {};
  for (const [deel, soort] of Object.entries(K.DEEL)) {
    for (const veld of Object.keys(K.SCHEMA[soort]).concat(['naam', 'tijd']).filter((v, i, a) => a.indexOf(v) === i)) {
      if (veld === 'tijd' && !K.SCHEMA[soort].tijd && soort !== 'aankoop' && soort !== 'afgerond') continue;
      const rij = PROEF.map((p) => {
        const rec = Object.assign({ naam: 'Ding' }, soort === 'aankoop' || soort === 'afgerond' ? { tijd: '2026-11-20T10:00' } : {}, { [veld]: p });
        const r = K.leesBestand(B(Object.assign({}, basis, { [deel]: Object.assign({}, basis[deel] || {}, { x1111: rec }) })));
        if (!r.ok) return 'R' + r.reden;
        if (r.model.kapot.some((x) => x.id === 'x1111')) return 'K';
        const terug = JSON.parse(K.schrijfBestand(r.model))[deel].x1111;
        return JSON.stringify(terug[veld]) || '-';
      });
      /* En wat een wijziging (zet) mag: een oudere app laat een onbekende waarde daar vervallen. */
      const spec = K.SCHEMA[soort][veld];
      if (spec && typeof spec.geldig === 'function') for (const p of PROEF) rij.push(typeof p === 'string' ? (spec.geldig(p) ? 'G' : 'g') : '');
      uit[soort + '.' + veld] = hash(rij.join('\u0001'));
    }
  }
  for (const [naam, inst] of Object.entries(K.INSTELLINGEN)) {
    for (const veld of Object.keys(inst.velden)) {
      const rij = PROEF.map((p) => {
        const r = K.leesBestand(B({ instellingen: { [naam]: { [veld]: p } } }));
        return r.ok ? (r.model.kapot.length ? 'K' : '') + K.instelling(r.model, naam, veld) : 'R' + r.reden;
      });
      uit['instelling.' + naam + '.' + veld] = hash(rij.join('\u0001'));
    }
  }
  return uit;
}
const TOEGESTAAN = { formaat: '1352955-003', velden: {
  'winkel.afdelingen': '37e728ae', 'winkel.notitie': 'c605951a', 'winkel.link': '0f1795e0', 'winkel.naam': '7564c355', 'artikel.soort': 'cc38a075',
  'artikel.aantal': '4aacd93d', 'artikel.notitie': 'c605951a', 'artikel.link': '0f1795e0', 'artikel.ligt': '846abbfd', 'artikel.op': 'c605951a',
  'artikel.opu': '737c8b60', 'artikel.afu': 'd1ca9262', 'artikel.weg': '3340872f', 'artikel.wegtijd': '15f70c1b', 'artikel.gekocht': 'd7f6ce67',
  'artikel.voor': '1cd0dbe4', 'artikel.opvoor': '0835589d', 'artikel.opvraag': 'b83ea2a2', 'artikel.opaantal': 'b83ea2a2',
  'artikel.ophoeveel': '57b6947f', 'artikel.hoeveel': '9b1d119a', 'artikel.verp': '3695c58d', 'artikel.naam': '7564c355',
  'recept.notitie': 'c605951a', 'recept.link': '0f1795e0', 'recept.ingredienten': '51e8beb0', 'recept.naam': '7564c355', 'actie.datum': 'f1b02b2a',
  'actie.maanddag': 'd1846966', 'actie.herhaal': '52afcd45', 'actie.notitie': 'c605951a', 'actie.link': '0f1795e0', 'actie.klaar': 'c605951a',
  'actie.vast': 'fc7e1b68', 'actie.ster': 'fc7e1b68', 'actie.van': 'c605951a', 'actie.afgerond': 'c605951a', 'actie.voorklaar': 'c605951a',
  'actie.naam': '7564c355', 'aankoop.tijd': '2f8bf002', 'aankoop.winkel': 'c605951a', 'aankoop.hoeveel': 'b69686ab', 'aankoop.onzeker': 'fc7e1b68',
  'aankoop.gewijzigd': 'd1ca9262', 'aankoop.artikel': 'ca822a7d', 'aankoop.keer': 'd1ca9262', 'aankoop.naam': '7564c355',
  'afgerond.tijd': '2f8bf002', 'afgerond.gewijzigd': 'd1ca9262', 'afgerond.notitie': 'c605951a', 'afgerond.datum': 'f1b02b2a',
  'afgerond.herhaal': '52afcd45', 'afgerond.naam': '7564c355', 'instelling.aankopen.bewaren': '3523f2d0', 'instelling.afgerond.bewaren': '3523f2d0',
  'instelling.nietOpLijst.bewaren': 'cf58696f', 'instelling.opruimen.tot': 'cd639a71'
} };
controle('toegestane waarden per veld: een veranderd of verdwenen veld vraagt een nieuw FORMAAT; een nieuw optioneel veld alleen zijn regel', () => {
  const nu = vingerafdrukken(), oud = TOEGESTAAN.velden, tabel = () => JSON.stringify(nu).replace(/","/g, '", "');
  if (K.FORMAAT !== TOEGESTAAN.formaat) return 'nieuw FORMAAT ' + K.FORMAAT + ': werk TOEGESTAAN bij, velden: ' + tabel();
  const anders = Object.keys(oud).filter((k) => nu[k] !== oud[k]);
  if (anders.length) return 'toegestane waarden veranderd zonder nieuw FORMAAT: ' + anders.join(', ') + ' (of verdwenen)';
  const nieuw = Object.keys(nu).filter((k) => !(k in oud));
  if (nieuw.length) return 'nieuw veld ' + nieuw.join(', ') + ': optioneel (een oudere app bewaart het)? Dan in TOEGESTAAN.velden: ' +
    nieuw.map((k) => "'" + k + "': '" + nu[k] + "'").join(', ') + '; anders een nieuw FORMAAT';
  return true;
});
controle('soorten: elke soort uit DEEL heeft een verzameling in het lege model en velden in SCHEMA; onbekend = null', () => {
  const m = K.leegModel();
  const mis = Object.entries(K.DEEL).filter(([deel, soort]) => !(m[deel] instanceof Map) || K.verzameling(m, soort) !== m[deel] || !K.SCHEMA[soort]).map(([d, s]) => d + '/' + s);
  return (!mis.length && K.verzameling(m, 'onzin') === null && K.verzameling(m, 'toString') === null && K.verzameling(m, 'constructor') === null) || mis.join(', ') || 'onbekende soort gaf geen null';
});
controle('soorten: een nieuwe soort is één regel in DEEL (lege model en verzameling volgen vanzelf)', () => {
  const m = /\/\* == kern == \*\/([\s\S]*?)\/\* == einde kern == \*\//.exec(scripts);
  const bron = m[1].replace("afgerond: 'afgerond' };", "afgerond: 'afgerond', proeven: 'proef' };");
  if (bron === m[1]) return 'DEEL niet gevonden';
  const ctx = vm.createContext({ TextDecoder, Intl, Map, Set, Date, JSON, URL });
  vm.runInContext(bron + '\n;this.__p = (() => { const x = leegModel(); return [x.proeven instanceof Map, verzameling(x, "proef") === x.proeven]; })();', ctx);
  return gelijk(ctx.__p.join(), 'true,true');
});
/* Overgangscode: het kenmerk "overgang <naam>:" in het commentaar en de lijst in ontwerp.md gelijk; vanaf 15 januari
   2027 (de echte datum) een waarschuwing zolang er nog overgangscode staat. */
const overgangInCode = [...new Set([...html.matchAll(/overgang ([a-z]+):/g)].map((m) => m[1]))].sort();
controle('overgangscode: de kenmerken in de code en de lijst in ontwerp.md zijn gelijk', () => {
  const bij = path.join(path.dirname(APP), 'ontwerp.md');
  const ontwerp = fs.readFileSync(fs.existsSync(bij) ? bij : path.join(__dirname, 'ontwerp.md'), 'utf8');
  const blok = (ontwerp.split('### Overgangscode')[1] || '').split('\n### ')[0];
  const lijst = [...blok.matchAll(/^- \*\*([a-z]+)\*\*:/gm)].map((m) => m[1]).sort();
  return (!!blok && lijst.join() === overgangInCode.join()) || JSON.stringify({ code: overgangInCode, ontwerp: lijst });
});
if (new Date() >= new Date('2027-01-15T00:00:00') && overgangInCode.length) console.log('LET OP  overgangscode nog aanwezig (' + overgangInCode.join(', ') + '): opruimen als beide telefoons zijn bijgewerkt (ontwerp.md)');

/* ---------- commentaar en documentatie ---------- */
/* Maandnamen, afgekort en voluit ("10 dec", "10 december"): voor de tests op datummarkeringen. */
const MAANDEN = '(?:jan(?:uari)?|feb(?:ruari)?|mrt|maart|apr(?:il)?|mei|juni?|juli?|aug(?:ustus)?|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/* Een commentaarblok hoort direct boven de code die het uitlegt. Twee blokken op rij op het hoogste niveau (behalve de
   sectiekoppen "---------- x ----------" en "== kern ==") zijn meestal een kop die bleef staan toen een functie verhuisde. */
controle('geen twee commentaarblokken op rij op het hoogste niveau (één blok direct boven zijn code)', () => {
  const r = scripts.split('\n'), kop = (l) => /^\/\* (-{4}|==)/.test(l), fout = [];
  for (let i = 0; i < r.length - 1; i++) {
    if (!r[i].trimEnd().endsWith('*/') || !r[i + 1].startsWith('/*') || kop(r[i + 1])) continue;
    let b = i;
    while (b > 0 && !r[b].trimStart().startsWith('/*')) b--;
    if (r[b].startsWith('/*') && !kop(r[b])) fout.push(r[i + 1].slice(0, 60));
  }
  return gelijk(fout.join(' | '), '');
});
controle('commentaar zonder datummarkeringen: wanneer iets veranderde staat in git en ontwerp.md', () => {
  /* Afgekort en voluit ("10 dec" en "10 december"). */
  const dat = new RegExp('(?:\\(|[,;] )\\d{1,2} ' + MAANDEN + '(?=[),;:])', 'g');
  const los = [];
  for (const c of html.match(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<![:'"\\])\/\/[^\n]*/g) || []) {
    for (const m of c.replace(/"[^"]*"/g, '""').matchAll(dat)) los.push(c.slice(0, 60).replace(/\s+/g, ' '));
  }
  return !los.length || los.join(' | ');
});
controle('ontwerp.md beschrijft de huidige stand: geen datummarkeringen (de geschiedenis staat in wijzigingen.md)', () => {
  const bij = path.join(path.dirname(APP), 'ontwerp.md');
  const tekst = fs.readFileSync(fs.existsSync(bij) ? bij : path.join(__dirname, 'ontwerp.md'), 'utf8');
  /* Afgekort en voluit ("10 dec" en "10 december"). */
  const zonder = tekst.replace(/"[^"]*"/g, '""');
  const los = [...zonder.matchAll(new RegExp('(?:\\(|[,;] |\\b(?:sinds|vóór|op|vanaf|na) )\\d{1,2} ' + MAANDEN + '\\b|review \\d', 'g'))].map((m) => zonder.slice(Math.max(0, m.index - 30), m.index + 15).replace(/\s+/g, ' '));
  return !los.length || los.join(' | ');
});
controle('geen verwijzingen naar reviewpunten in het commentaar van de app of in de namen van de tests en mutaties', () => {
  const PUNT = new RegExp(['\\((?:[1-9][0-9]?(?:\\.[0-9]{1,2})?|[A-Z][0-9]{1,2}(?: ronde [0-9]+)?)(?:, ?[0-9]{1,2}(?:\\.[0-9]{1,2})?)*\\)',
    '(?:^\\s*|\\/\\*\\s*|\\/\\/\\s*)[0-9]{1,2}(?:\\.[0-9]{1,2})?[a-z]?: ', '\\([0-9]{1,2}[:;] ', '^\\s*(?:\\/\\*\\s*)?[0-9]\\.[0-9]{1,2} ', '\\breview\\b'].join('|'), 'i');
  const app = [...scripts.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)].map((m) => m[0]).filter((c) => !/^\/\/\s*\d/.test(c))
    .flatMap((c) => c.split('\n')).filter((r) => PUNT.test(r)).map((r) => r.trim().slice(0, 60));
  const namen = (soort) => ['thuis-tests.cjs', 'thuis-dom.cjs'].flatMap((f) => [...fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(new RegExp(soort + "\\('([^']*)'", 'g'))]).map((m) => m[1]);
  const CODE = /\breview\b|\bpunt \d|\((?:[A-Z][0-9]{1,2}(?: ronde [0-9]+| data)?|[0-9]\.[0-9]{1,2})\)|^[A-Z][0-9]{1,2}[: ]|^[a-z]?[0-9]\.[0-9]{1,2}[a-z]?:? /;
  /* Deelnamen: ook geen losse codes (een letter met een cijfer, of 020) of data van reviews ("29 nov", "ronde 4"). */
  /* Ook de namen van de mutaties (mutaties.py). */
  const mutaties = [...fs.readFileSync(path.join(__dirname, 'mutaties.py'), 'utf8').matchAll(/^\s*\((["'])(.*?)\1,/gm)].map((m) => m[2]);
  const testen = namen('controle').concat(mutaties).filter((t) => CODE.test(t)).concat(namen('deel').filter((t) => CODE.test(t) || /\b[A-Z][0-9]{1,2}\b|\b[0-9]{1,2} nov\b|\bronde [0-9]|\b0[0-9]{2}\b/.test(t)))
    .map((t) => t.slice(0, 60));
  /* Ook het commentaar van de testbestanden (een losse code: een hoofdletter met een cijfer, of "review" met een datum). */
  const TESTCODE = /(?:^|[\s(\/*])[A-Z][0-9]{1,2}[a-z]?(?:[:),]| ronde| \+ [A-Z][0-9])|\breview (?:thuis|\d)/;
  const testCommentaar = fs.readdirSync(__dirname).filter((f) => /^(thuis-dom\.cjs|thuis-tests\.cjs|test-.*\.(py|cjs))$/.test(f))
    .flatMap((f) => [...fs.readFileSync(path.join(__dirname, f), 'utf8').matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n']*|"""[\s\S]*?"""/g)]
      .flatMap((m) => m[0].split('\n')).filter((r) => TESTCODE.test(r)).map((r) => f + ': ' + r.trim().slice(0, 50)));
  return (!app.length && !testen.length && !testCommentaar.length) || JSON.stringify({ app, testen, testCommentaar });
});

/* ---------- tests ---------- */
controle('DOM-tests: elk deel heet "<nummer> <scherm>: …" (scherm uit de vaste lijst), elk nummer één keer (DEEL= en de mutaties kiezen erop)', () => {
  const titels = [...fs.readFileSync(path.join(__dirname, 'thuis-dom.cjs'), 'utf8').matchAll(/^  if \(deel\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1]);
  const nrs = titels.map((t) => t.split(' ')[0]);
  const vreemd = titels.filter((t) => !/^(\d[0-9a-z]*|basis) (winkels|artikelen|recepten|boodschappen|doen|instellingen|sync|app): /.test(t));
  return gelijk(nrs.filter((n, i) => nrs.indexOf(n) !== i).concat(vreemd.map((t) => t.slice(0, 30))).join(' | '), '');
});
controle('DOM-tests: geen deel langer dan 250 regels, behalve basis (één doorlopend scenario); los draaien blijft snel', () => {
  const L = fs.readFileSync(path.join(__dirname, 'thuis-dom.cjs'), 'utf8').split('\n'), kop = [];
  L.forEach((l, i) => { const m = l.match(/^  if \(deel\('([^ ']+)/); if (m) kop.push([m[1], i]); });
  return gelijk(kop.map(([n, i], k) => [n, (k + 1 < kop.length ? kop[k + 1][1] : L.length) - i]).filter(([n, r]) => n !== 'basis' && r > 250).join(), '');
});
controle('testhulp: een onbekend deel of een onbekende soort geeft een fout, niet stil weg', () => {
  const { regelsNaarJson, jsonNaarRegels } = require(path.join(__dirname, 'test-hulp.cjs'));
  const fout = (f) => { try { f(); return false; } catch (e) { return true; } };
  return (fout(() => jsonNaarRegels(JSON.stringify({ versie: 'x', lijstjes: { a: {} } }))) && fout(() => regelsNaarJson('lijstje;Iets'))) || 'geen fout';
});
controle('testhulp: recepten en velden met een object (voor, ingredienten) gaan heen en terug, niet stil weg', () => {
  const { regelsNaarJson, jsonNaarRegels } = require(path.join(__dirname, 'test-hulp.cjs'));
  const regels = 'artikel;Tomaten;soort=eenmalig;voor={"r0002|i0001":"2"}\nrecept;Pasta;ingredienten={"i0001":{"naam":"Tomaten","aantal":"2"}}\n';
  const terug = jsonNaarRegels(regelsNaarJson(regels));
  return terug === regels || terug;
});
controle('tests: typen + Enter, meldingtekst en een testwinkel via de hulpjes in test-hulp.cjs (niet per testdeel opnieuw)', () => {
  const dom = fs.readFileSync(path.join(__dirname, 'thuis-dom.cjs'), 'utf8'), hulp = fs.readFileSync(path.join(__dirname, 'test-hulp.cjs'), 'utf8');
  const enter = (dom.match(/KeyboardEvent\('keydown', \{ key: 'Enter' \}\)/g) || []).length;
  return gelijk([/async function typEnter/.test(hulp), /function meldingTekst/.test(hulp), /function nieuweWinkel/.test(hulp), enter <= 7].join(), 'true,true,true,true');
});
console.log((fout ? 'FOUT' : 'OK') + ': ' + goed + ' goed, ' + fout + ' fout  (' + path.basename(path.dirname(APP)) + '/' + path.basename(APP) + ')');
process.exit(fout ? 1 : 0);
