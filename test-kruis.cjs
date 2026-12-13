/* Kruistest tussen versies: draait vóór een push. De vorige versie (VORIGE=<pad naar thuis.html>, anders de laatste
   tag vóór HEAD) en deze versie lezen en schrijven elkaars bestand.
   - Zelfde FORMAAT: de vorige leest het bestand van deze zonder kapotte regels en schrijft het ongewijzigd terug (een
     telefoon die nog niet bijwerkte, gooit niets weg); deze leest wat de vorige schreef.
   - Nieuwer FORMAAT: de vorige weigert het bestand (schrijft er dus niets in) en deze leest het bestand van de vorige
     (een omzetting in OMZETTINGEN).
   Gebruik: node test-kruis.cjs   (APP=<pad> voor deze versie, VORIGE=<pad> voor de vorige) */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const HIER = __dirname;
const APP = process.env.APP || path.join(HIER, 'thuis.html');
function vorigeHtml() {
  if (process.env.VORIGE) return fs.readFileSync(process.env.VORIGE, 'utf8');
  const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0', 'HEAD^'], { cwd: HIER, encoding: 'utf8' }).trim();
  console.log('vorige versie: tag ' + tag);
  return execFileSync('git', ['show', tag + ':thuis.html'], { cwd: HIER, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function kern(html) {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n');
  const m = /\/\* == kern == \*\/([\s\S]*?)\/\* == einde kern == \*\//.exec(scripts);
  if (!m) throw new Error('kernblok ontbreekt');
  class VasteDatum extends Date { constructor(...a) { super(...(a.length ? a : [2026, 10, 26, 12, 0])); } static now() { return new VasteDatum().getTime(); } }
  const ctx = vm.createContext({ TextDecoder, Intl, Map, Set, Date: VasteDatum, JSON, URL });
  vm.runInContext(m[1] + '\n;this.__k = { leesBestand, schrijfBestand, synchroniseer, FORMAAT };', ctx);
  return ctx.__k;
}

const NIEUW = kern(fs.readFileSync(APP, 'utf8'));
const VORIG = kern(vorigeHtml());
let fouten = 0;
/* JSON met de sleutels op volgorde, één veld per regel: gelijk = dezelfde gegevens. */
function vast(tekst) {
  const sorteer = (x) => (Array.isArray(x) ? x.map(sorteer) : x && typeof x === 'object'
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorteer(x[k])])) : x);
  return JSON.stringify(sorteer(JSON.parse(tekst)), null, 1);
}
/* Waar twee teksten uit elkaar gaan (regel en beide versies), voor de melding. */
function verschil(a, b) {
  const ra = a.split('\n'), rb = b.split('\n');
  const i = ra.findIndex((r, k) => r !== rb[k]);
  return i === -1 ? 'langer: ' + JSON.stringify(rb.slice(ra.length).join('\n').slice(0, 200)) : 'regel ' + (i + 1) + ': ' + JSON.stringify(ra[i]) + ' werd ' + JSON.stringify(rb[i]);
}
function controle(naam, ok, detail) {
  console.log((ok ? '  ok   ' : '  FOUT ') + naam + (ok || detail === undefined ? '' : ' — ' + detail));
  if (!ok) fouten++;
}

/* Een voorbeeld met van elke soort de velden, ook de optionele die er later bij kwamen. */
const DELEN = {
  instellingen: { aankopen: { bewaren: '250' }, afgerond: { bewaren: '500' }, nietOpLijst: { bewaren: '3m' } },
  winkels: { ah001: { naam: 'Albert Heijn', afdelingen: [{ id: 'agf01', naam: 'Groente' }, { id: 'zui01', naam: 'Zuivel' }], notitie: 'open tot 22' } },
  artikelen: {
    mel01: { naam: 'Melk', soort: 'wekelijks', aantal: '2', ligt: { ah001: 'zui01' }, op: '2026-11-20T10:00', gekocht: ['2026-11-13T09:00'] },
    kaa01: { naam: 'Kaas', soort: 'regelmatig', notitie: 'jong belegen\n#zuivel', gekocht: ['2026-11-01T10:00', '2026-11-15T10:00'], afu: '2026-11-15T09:00' },
    lam01: { naam: 'Lampje', soort: 'eenmalig', weg: '2026-11-10' }
  },
  recepten: { soe01: { naam: 'Soep', ingredienten: { ing01: { naam: 'Melk', aantal: '1' } } } },
  acties: {
    bel01: { naam: 'Bellen', datum: '2026-11-27', notitie: 'tandarts' },
    pla01: { naam: 'Planten water', datum: '2026-11-30', herhaal: 'week' }
  },
  aankopen: { ak001: { naam: 'Kaas', tijd: '2026-11-15T10:00', winkel: 'ah001', artikel: 'kaa01', keer: '2026-11-14T08:00' } },
  afgerond: { af001: { naam: 'Planten water', tijd: '2026-11-23T09:00', notitie: 'ook balkon', datum: '2026-11-23', herhaal: 'week' } }
};
const tekstNieuw = NIEUW.schrijfBestand(NIEUW.leesBestand(JSON.stringify(Object.assign({ versie: NIEUW.FORMAAT }, DELEN))).model);

console.log('formaat: vorige ' + VORIG.FORMAAT + ', deze ' + NIEUW.FORMAAT);
if (VORIG.FORMAAT === NIEUW.FORMAAT) {
  const r = VORIG.leesBestand(tekstNieuw);
  controle('de vorige versie leest het bestand van deze', r.ok, r.reden);
  if (r.ok) {
    controle('… zonder kapotte regels', !r.model.kapot.length, r.model.kapot.map((x) => x.deel + '/' + x.id + ': ' + x.fout).join('; '));
    const terug = VORIG.schrijfBestand(r.model);
    /* Op inhoud (een veld dat de vorige niet kent, schrijft hij achteraan: andere volgorde, zelfde gegevens). */
    controle('… en schrijft het met dezelfde gegevens terug (niets weg of anders)', vast(terug) === vast(tekstNieuw),
      verschil(vast(tekstNieuw), vast(terug)));
    const s = VORIG.synchroniseer(tekstNieuw, [], new Date(2026, 10, 26, 12, 0));
    controle('… een ronde zonder wijzigingen op de vorige schrijft niets', s.ok && !s.gewijzigd, s.reden || 'gewijzigd');
    const n = NIEUW.leesBestand(terug);
    controle('deze versie leest wat de vorige schreef', n.ok && vast(NIEUW.schrijfBestand(n.model)) === vast(tekstNieuw), n.reden);
  }
} else {
  const r = VORIG.leesBestand(tekstNieuw);
  controle('nieuw FORMAAT: de vorige versie weigert het bestand (schrijft er niets in)', !r.ok && r.reden === 'nieuwer-formaat', r.ok ? 'gelezen' : r.reden);
  const oud = VORIG.leesBestand(JSON.stringify(Object.assign({ versie: VORIG.FORMAAT }, DELEN)));
  const n = oud.ok ? NIEUW.leesBestand(VORIG.schrijfBestand(oud.model)) : { ok: false, reden: 'voorbeeld niet leesbaar voor de vorige' };
  controle('deze versie leest het bestand van de vorige (omzetting in OMZETTINGEN)', n.ok, n.reden);
}
console.log('\n' + (fouten ? fouten + ' FOUT(EN)' : 'GEEN FOUTEN'));
process.exit(fouten ? 1 : 0);
