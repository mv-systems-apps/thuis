/* Hulp voor de rooktest (thuis-dom.cjs): een korte regelschrijfwijze met namen
   (soort;naam;veld=waarde) voor testgegevens, omgezet naar en van thuis.json met
   id's. Zo blijven de verwachtingen leesbaar. Alleen voor de tests.
     instelling;nietOpLijst;bewaren=1m
     winkel;Albert Heijn;route=Groente & fruit|Zuivel
     artikel;Melk;soort=wekelijks;ligt=Albert Heijn:Zuivel|Plus;op=…;gekocht=a|b
     recept;Pasta;ingredienten={"i0001":{"naam":"Tomaten","aantal":"2"}}
   Een veld met een object als waarde (ingredienten, voor) staat er als JSON. */
const FORMAAT = /const FORMAAT = '([^']+)'/.exec(require('fs').readFileSync(process.env.APP || require('path').join(__dirname, 'thuis.html'), 'utf8'))[1];

function regelsNaarJson(tekst) {
  const d = { versie: FORMAAT, instellingen: {}, winkels: {}, artikelen: {}, recepten: {}, acties: {}, aankopen: {}, afgerond: {} };
  let n = 0;
  const id = (p) => p + String(++n).padStart(4, '0');
  const winkelId = new Map(), afdId = new Map();
  for (const regel of tekst.split(/\r?\n/)) {
    if (!regel.trim()) continue;
    const [soort, naam, ...rest] = regel.split(';');
    const v = {};
    for (const x of rest) { const i = x.indexOf('='); v[x.slice(0, i)] = x.slice(i + 1); }
    if (soort === 'instelling') { d.instellingen[naam] = v; continue; }
    if (soort === 'winkel') {
      const w = id('w'); winkelId.set(naam, w);
      const o = { naam };
      if (v.notitie) o.notitie = v.notitie;
      if (v.route) o.afdelingen = v.route.split('|').map((a) => { const ai = id('a'); afdId.set(naam + ':' + a, ai); return { id: ai, naam: a }; });
      d.winkels[w] = o;
      continue;
    }
    const o = { naam };
    for (const k of Object.keys(v)) {
      if (k === 'ligt') {
        o.ligt = {};
        for (const p of v.ligt.split('|').filter(Boolean)) {
          const j = p.indexOf(':'); const wn = j < 0 ? p : p.slice(0, j); const an = j < 0 ? '' : p.slice(j + 1);
          o.ligt[winkelId.get(wn)] = an ? afdId.get(wn + ':' + an) : '';
        }
      } else if (k === 'gekocht') o.gekocht = v.gekocht.split('|');
      else o[k] = /^[{[]/.test(v[k]) ? JSON.parse(v[k]) : v[k];
    }
    const deel = { artikel: ['artikelen', 'p'], recept: ['recepten', 'r'], actie: ['acties', 'c'], aankoop: ['aankopen', 'k'], afgerond: ['afgerond', 'h'] }[soort];
    if (!deel) throw new Error('test-hulp kent deze soort niet: ' + soort);
    d[deel[0]][id(deel[1])] = o;
  }
  return JSON.stringify(d);
}

function jsonNaarRegels(tekst) {
  const d = JSON.parse(tekst);
  const uit = [];
  const wNaam = (w) => (d.winkels[w] ? d.winkels[w].naam : '?' + w);
  const aNaam = (w, a) => { const x = d.winkels[w] && (d.winkels[w].afdelingen || []).find((y) => y.id === a); return x ? x.naam : '?' + a; };
  for (const n of Object.keys(d.instellingen || {})) uit.push(['instelling', n].concat(Object.keys(d.instellingen[n]).map((k) => k + '=' + d.instellingen[n][k])).join(';'));
  for (const w of Object.keys(d.winkels || {})) {
    const o = d.winkels[w];
    uit.push(['winkel', o.naam].concat(o.afdelingen ? ['route=' + o.afdelingen.map((a) => a.naam).join('|')] : [],
      Object.keys(o).filter((k) => k !== 'naam' && k !== 'afdelingen').map((k) => k + '=' + o[k])).join(';'));
  }
  for (const deel of ['artikelen', 'recepten', 'acties']) {
    for (const id of Object.keys(d[deel] || {})) {
      const o = d[deel][id];
      const velden = Object.keys(o).filter((k) => k !== 'naam').map((k) => {
        if (k === 'ligt') return 'ligt=' + Object.keys(o.ligt).map((w) => o.ligt[w] ? wNaam(w) + ':' + aNaam(w, o.ligt[w]) : wNaam(w)).join('|');
        return k + '=' + (Array.isArray(o[k]) ? o[k].join('|') : o[k] && typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k]);
      });
      uit.push([{ artikelen: 'artikel', recepten: 'recept', acties: 'actie' }[deel], o.naam].concat(velden).join(';'));
    }
  }
  for (const id of Object.keys(d.aankopen || {})) {
    const o = d.aankopen[id];
    uit.push(['aankoop', o.naam].concat(Object.keys(o).filter((k) => k !== 'naam').map((k) => k + '=' + o[k])).join(';'));
  }
  for (const id of Object.keys(d.afgerond || {})) {
    const o = d.afgerond[id];
    uit.push(['afgerond', o.naam].concat(Object.keys(o).filter((k) => k !== 'naam').map((k) => k + '=' + o[k])).join(';'));
  }
  /* Een deel dat hier niet bekend is, valt niet stil weg uit de vergelijking. */
  const bekend = ['versie', 'instellingen', 'winkels', 'artikelen', 'recepten', 'acties', 'aankopen', 'afgerond', 'verwerkt'];
  const onbekend = Object.keys(d).filter((k) => !bekend.includes(k));
  if (onbekend.length) throw new Error('test-hulp kent dit deel niet: ' + onbekend.join(', '));
  return uit.join('\n') + (uit.length ? '\n' : '');
}

/* Hulpjes voor de DOM-tests (één plek in plaats van per testdeel opnieuw). slaap komt uit de testklok en wordt pas
   bij gebruik geladen, zodat de kerntests (die alleen het regelformaat gebruiken) de klok niet aanraken. */
const slaap = (ms) => require('./test-klok.cjs').slaap(ms);
/* Tekst in een zoekvak typen (input) en op Enter drukken, zoals op de telefoon. */
async function typEnter(w, vak, tekst) {
  vak.focus(); vak.value = tekst; vak.dispatchEvent(new w.Event('input')); await slaap(20);
  vak.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(40);
}
/* De tekst van een melding (op naam uit M), of '' als die er niet is. */
function meldingTekst(d, id) { const m = d.getElementById(id); return m ? m.textContent : ''; }
/* Een winkel zonder afdelingen, voor een test die er een nodig heeft. */
function nieuweWinkel(w, id, naam) { w.eval("handelen([{ actie: 'nieuw', soort: 'winkel', id: '" + id + "', velden: { naam: '" + (naam || 'Testwinkel') + "' } }])"); }

module.exports = { regelsNaarJson, jsonNaarRegels, FORMAAT, typEnter, meldingTekst, nieuweWinkel };
