/* Rooktest van thuis.html in jsdom, met een gesimuleerde OneDrive:
     NODE_PATH=<map met jsdom en fake-indexeddb> node thuis-dom.cjs
   (npm i jsdom fake-indexeddb). Met APP=<pad> een andere versie controleren.
   Dit is géén echte browser: geen opmaak, geen service worker, geen aanmelden bij
   Microsoft. Het test de samenwerking van scherm, lokale kopie, wachtrij en de
   synchronisatie met OneDrive (lezen, If-Match, 412, dagbackup). Exitcode 1 bij een fout. */
'use strict';
const { klokVoorVenster } = require('./test-klok.cjs'); // vaste testdatum (TEST_DATUM)
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
/* Of een inklapkop open is: aria-expanded van zijn pijltje (of van de kop zelf, als die nog een knop is). */
const klapStand = (k) => k && (k.querySelector('.klappijl') || k).getAttribute('aria-expanded');

const APP = process.env.APP || path.join(__dirname, 'thuis.html');
const html = fs.readFileSync(APP, 'utf8');
const { slaap } = require('./test-klok.cjs'); // virtueel: de testklok schuift op; echt: echt wachten
/* Jaartalbestendig vergelijken (TEST_DATUM in een ander jaar): de app zet " 2026" achter datums van vorig jaar. */
const zj = (t) => String(t).replace(/ 2026\b/g, '');
/* Wachten tot elk geopend venster rustig is (geen geplande of lopende ronde), met een
   maximum: sneller dan een vaste tijd, en even betrouwbaar. */
const vensters = [];
/* Alleen een deel draaien: DEEL=doen node thuis-dom.cjs (of DEEL=5z30,winkel). Een deel
   draait als zijn nummer precies klopt (5z1 niet 5z10) of als een woord in zijn titel staat
   (hoofdletters maken niet uit). Zonder DEEL: alles. Het begin (1–5e) hoort bij "basis". */
const DELEN = (process.env.DEEL || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
function deel(naam) {
  /* Een nummer (5z1) telt alleen als het precies klopt; een woord zoekt in de titel. */
  const nummer = naam.split(' ')[0].toLowerCase(), titel = naam.toLowerCase();
  /* "basis" is ook een nummer (geen woord): anders draait het receptendeel "… basis en receptscherm" mee. */
  const ja = !DELEN.length || DELEN.some((x) => (/^\d[0-9a-z]*$/.test(x) || x === 'basis' ? x === nummer : titel.includes(x)));
  if (ja) { vensters.length = 0; deelNu = nummer; }
  return ja;
}
/* Het deel dat nu draait: achter elke FOUT-regel, zodat je het meteen los kunt draaien (DEEL=<nummer>). */
let deelNu = '';
async function rust(max) {
  const eind = Date.now() + max;
  await slaap(20);
  while (Date.now() < eind) {
    if (vensters.every((w) => { try { return !w.__gepland && !w.__loopt && !w.eval('sync.bezig'); } catch (e) { return true; } })) return;
    await slaap(20);
  }
  if (process.env.RUSTLOG) console.log('rust: max', max, vensters.map((w) => { try { return (w.__gepland ? 'G' : '-') + (w.eval('sync.bezig') ? 'B' : '-'); } catch (e) { return 'x'; } }).join(' '));
}

let goed = 0, fout = 0;
function controle(naam, ok, extra) {
  if (ok) { goed++; return; }
  fout++; console.log('FOUT  ' + naam + (extra ? ' — ' + extra : '') + '  (deel ' + deelNu + ')');
}

/* ---------- gesimuleerde OneDrive ---------- */
function onedrive(begintekst) {
  /* bestanden op naam; een naam met "/" staat in een submap (mappen), zoals "backups/thuis_backup_….json". */
  const od = { bestanden: {}, mappen: new Set(), puts: 0, verzoeken: [], botsBijVolgendePut: null };
  let teller = 1;
  const zet = (naam, tekst) => {
    if (naam.includes('/')) od.mappen.add(naam.split('/')[0]);
    const id = od.bestanden[naam] ? od.bestanden[naam].id : 'id-' + naam.replace(/\//g, '~') + (od.nieuweIds ? '-' + teller : ''); od.bestanden[naam] = { tekst, eTag: '"e' + (teller++) + '"', id, gewijzigd: od.serverNu || new Date().toISOString() }; };
  if (begintekst !== null) zet('thuis.json', J(begintekst));
  od.zet = zet;
  const antwoord = (status, body) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (k) => (status === od.foutStatus && od.retryAfter && k === 'Retry-After' ? String(od.retryAfter) : null) },
    json: async () => body,
    arrayBuffer: async () => (body instanceof Uint8Array ? body : new TextEncoder().encode(String(body))).buffer
  });
  /* od.zonderLinkBijSelectie: doen alsof de server bij $select geen downloadlink meegeeft (vangnet testen). */
  /* Met $select alleen de gevraagde velden, zoals Graph (zo valt een vergeten veld op). */
  const metSelectie = (it, g) => {
    const m = /\$select=([^&]+)/.exec(g);
    if (m) { const wil = new Set(decodeURIComponent(m[1]).split(',')); for (const k of Object.keys(it)) if (!wil.has(k)) delete it[k]; }
    if (od.zonderLinkBijSelectie && m) delete it['@microsoft.graph.downloadUrl'];
    return it;
  };
  const item = (naam) => ({ id: od.bestanden[naam].id, name: naam, parentReference: { driveId: 'D', id: od.bestanden[naam].map || 'MAP' }, eTag: od.bestanden[naam].eTag, size: grootte(od.bestanden[naam]), lastModifiedDateTime: od.bestanden[naam].gewijzigd, '@microsoft.graph.downloadUrl': 'https://download.test/' + naam });
  function grootte(b) { return b.bytes ? b.bytes.length : Buffer.byteLength(String(b.tekst || ''), 'utf8'); }
  const naamVanId = (id) => Object.keys(od.bestanden).find((n) => od.bestanden[n].id === id);
  od.fetch = async (url, init) => {
    init = init || {};
    const methode = init.method || 'GET';
    od.verzoeken.push(methode + ' ' + url);
    if (url.startsWith('https://download.test/')) {
      /* od.hangDownload: de inhoud komt nooit (zwak bereik); alleen afbreken (de tijdsgrens) maakt er een einde aan. */
      if (od.hangDownload) { od.hangDownload = false; const sig = init && init.signal; return { ok: true, status: 200, arrayBuffer: () => new Promise((_, nee) => { if (sig) sig.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; nee(e); }); }) }; }
      const b = od.bestanden[decodeURIComponent(url.slice(22))];
      /* od.traagDownload: { stukken, ms }: de inhoud komt in stukken, elk na ms (traag maar levend); arrayBuffer pas na
         alle stukken (zoals een browser die de hele stroom leest). */
      if (b && od.traagDownload) {
        const { stukken, ms } = od.traagDownload; od.traagDownload = null;
        const alles = new TextEncoder().encode(String(b.tekst)), deel = Math.ceil(alles.length / stukken), sig = init && init.signal;
        /* Met de testklok (slaap), niet met een echte timer: anders loopt de tijd van het venster intussen door. */
        const wacht = () => new Promise((ja, nee) => { let weg = false; slaap(ms).then(() => { if (!weg) ja(); }); if (sig) sig.addEventListener('abort', () => { weg = true; nee(Object.assign(new Error('afgebroken'), { name: 'AbortError' })); }); });
        let i = 0;
        return { ok: true, status: 200, headers: { get: () => null },
          body: { getReader: () => ({ read: async () => { if (i >= stukken) return { done: true }; await wacht(); const s = alles.slice(i * deel, (i + 1) * deel); i++; return { done: false, value: s }; } }) },
          arrayBuffer: async () => { for (let k = 0; k < stukken; k++) await wacht(); return alles.buffer; } };
      }
      /* od.afgebroken: status 200, maar maar de helft van de inhoud (verbinding halverwege weg). */
      if (b && od.afgebroken) { od.afgebroken = false; const t = String(b.tekst || ''); return antwoord(200, t.slice(0, Math.floor(t.length / 2))); }
      return b ? antwoord(200, b.bytes || b.tekst) : antwoord(404, {});
    }
    if (url.includes('/.well-known/openid-configuration')) {
      if (od.bijMicrosoft) od.bijMicrosoft();
      if (od.microsoftWacht) await slaap(od.microsoftWacht); // traag antwoord (intussen tikt iemand)
      return od.microsoftWeg ? Promise.reject(new TypeError('Failed to fetch')) : antwoord(200, {});
    }
    if (url.includes('/oauth2/')) return antwoord(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    const g = url.replace('https://graph.microsoft.com/v1.0', '');
    if (g.startsWith('/me')) return antwoord(200, { displayName: 'Testspeler Een' });
    if (od.geenToegang) return antwoord(404, {});
    /* od.netwerkFout: zoveel keer geen verbinding (zwak bereik). */
    if (od.netwerkFout > 0) { od.netwerkFout--; throw new TypeError('Failed to fetch'); }
    /* od.foutKeer: zoveel keer status od.foutStatus (met od.retryAfter als kop). */
    if (od.foutKeer > 0) { od.foutKeer--; return antwoord(od.foutStatus, {}); }
    /* od.token401: zoveel keer 401 (het toegangstoken geldt niet meer). */
    if (od.token401 > 0) { od.token401--; return antwoord(401, {}); }
    /* Een submap: zijn bestanden (bestaat hij niet: 404). */
    let m = /^\/drives\/D\/items\/MAP:\/([^:/?]+):\/children/.exec(g);
    if (m) {
      if (!od.mappen.has(m[1])) return antwoord(404, {});
      const voor = m[1] + '/';
      return antwoord(200, { value: Object.keys(od.bestanden).filter((n) => n.startsWith(voor)).map((n) => metSelectie({ id: od.bestanden[n].id, name: n.slice(voor.length),
        size: String(od.bestanden[n].tekst || '').length, lastModifiedDateTime: od.bestanden[n].gewijzigd }, g)) });
    }
    /* Een submap maken (bestond hij al: 409, zoals conflictBehavior fail). */
    if (/^\/drives\/D\/items\/MAP\/children/.test(g) && methode === 'POST') {
      const naam = JSON.parse(init.body).name;
      if (od.mappen.has(naam)) return antwoord(409, {});
      od.mappen.add(naam); return antwoord(201, { id: 'map-' + naam, name: naam, folder: {} });
    }
    m = /^\/drives\/D\/items\/MAP:\/([^:?]+)(:\/content)?/.exec(g);
    if (m) {
      const naam = decodeURIComponent(m[1]);
      if (methode === 'GET') return od.bestanden[naam] ? antwoord(200, metSelectie(item(naam), g)) : antwoord(404, {});
      if (methode === 'DELETE') { if (!od.bestanden[naam]) return antwoord(404, {}); delete od.bestanden[naam]; od.gewist = (od.gewist || []).concat(naam); return antwoord(204, {}); }
      if (methode === 'PUT') {
        /* od.backupFout: een dagbackup maken mislukt met deze status (bv. 507, OneDrive vol). */
        if (od.backupFout && /^(backups\/)?thuis_backup_/.test(naam)) return antwoord(od.backupFout, {});
        /* Een bestand in een submap die er niet is: zoals OneDrive zonder de map (de app maakt hem eerst). */
        if (naam.includes('/') && !od.mappen.has(naam.split('/')[0])) return antwoord(404, {});
        if (od.bestanden[naam] && /conflictBehavior=fail/.test(g)) return antwoord(409, {});
        zet(naam, String(init.body));
        return antwoord(201, item(naam));
      }
    }
    if (/^\/drives\/D\/items\/MAP(\?|$)/.test(g)) return antwoord(200, { id: 'MAP', name: 'thuis', folder: {} });
    /* od.perPagina: de maplijst in pagina's van zoveel, met @odata.nextLink (zoals Graph bij een volle map). */
    if (od.perPagina && /^\/drives\/D\/items\/MAP\/children/.test(g) && methode === 'GET') {
      const n = od.perPagina; od.perPagina = 0;
      const r = await od.fetch(url.replace(/&\$skiptoken=\d+/, ''), init); od.perPagina = n;
      const alles = (await r.json()).value, k = +((/\$skiptoken=(\d+)/.exec(g) || [])[1] || 0);
      return antwoord(200, Object.assign({ value: alles.slice(k, k + n) },
        k + n < alles.length ? { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/drives/D/items/MAP/children?$select=id,name&$skiptoken=' + (k + n) } : {}));
    }
    if (/^\/drives\/D\/items\/MAP\/children/.test(g)) return antwoord(200, { value: [...od.mappen].map((n) => ({ id: 'map-' + n, name: n, size: 0 })).concat(Object.keys(od.bestanden).filter((n) => !n.includes('/')).map((n) => metSelectie({ id: od.bestanden[n].id, name: n, eTag: od.lijstZonderETag ? undefined : od.bestanden[n].eTag, size: String(od.bestanden[n].tekst || '').length, lastModifiedDateTime: od.bestanden[n].gewijzigd }, g))) });
    m = /^\/drives\/D\/items\/([^/?]+)(\/content)?/.exec(g);
    if (m) {
      const naam = naamVanId(m[1]);
      if (!naam) return antwoord(404, {});
      if (methode === 'DELETE') { delete od.bestanden[naam]; od.gewist = (od.gewist || []).concat(naam); return antwoord(204, {}); }
      if (methode === 'GET') return antwoord(200, metSelectie(item(naam), g));
      if (methode === 'PUT') {
        od.puts++;
        if (od.botsBijVolgendePut) { const b = od.botsBijVolgendePut; od.botsBijVolgendePut = null; zet(naam, b(od.bestanden[naam].tekst)); }
        const h = init.headers || {};
        if (h['If-Match'] && h['If-Match'] !== od.bestanden[naam].eTag) return antwoord(412, {});
        zet(naam, String(init.body));
        /* od.verliesAntwoord: de upload lukt, maar het antwoord komt nooit aan (verbinding weg). */
        if (od.verliesAntwoord) { od.verliesAntwoord = false; throw new TypeError('Failed to fetch'); }
        return antwoord(200, item(naam));
      }
    }
    return antwoord(400, { error: { code: 'onbekend', message: g } });
  };
  return od;
}

/* ---------- app starten ---------- */
/* De lijst die deze telefoon apart bewaarde toen thuis.json opnieuw was aangemaakt (één bestand per telefoon). */
function vanTelefoon(od) { const n = Object.keys(od.bestanden).find((x) => /^thuis_vantelefoon_[a-z0-9]+_[A-Za-z0-9]*\.json$/.test(x)); return n ? od.bestanden[n] : null; }
async function start(od, vooraf, gedeeld, adres) {
  const fakeIdb = require('fake-indexeddb');
  const idb = gedeeld || new fakeIdb.IDBFactory();
  // vooraf: aangemeld en een gekoppelde map
  await new Promise((resolve, reject) => {
    const req = idb.open('thuis', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => {
      const t = req.result.transaction('kv', 'readwrite');
      t.objectStore('kv').put({ access: 'a', accessTot: Date.now() + 3600e3, refresh: 'r', aangemeldOp: Date.now(), naam: 'Testspeler Een' }, 'auth');
      t.objectStore('kv').put({ driveId: 'D', itemId: 'MAP', naam: 'thuis' }, 'map');
      /* De meeste tests gaan uit van alle weergave-schakelaars aan (zoals het vroeger standaard was);
         een test die de echte standaard wil, geeft { weergave: undefined } mee. */
      const kv = Object.assign({ weergave: { winkelTal: true, aankoopWinkel: true } }, vooraf || {});
      for (const [k, v] of Object.entries(kv)) if (v !== undefined) t.objectStore('kv').put(v, k);
      t.oncomplete = () => { req.result.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
    req.onerror = () => reject(req.error);
  });
  const dom = new JSDOM(html, {
    url: adres || 'https://mv-systems-apps.github.io/thuis/thuis.html',
    runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.indexedDB = idb; klokVoorVenster(w);
      w.fetch = (...a) => od.fetch(...a);
      w.TextDecoder = TextDecoder; w.TextEncoder = TextEncoder;
      /* Elke mediavraag klopt; __media bewaart ze met hun luisteraars (donkere modus Systeem: de telefoon wisselt). */
      w.__media = {}; w.matchMedia = (q) => { const m = { matches: true, l: [], addEventListener(t, f) { m.l.push(f); } }; w.__media[q] = m; return m; };
      w.scrollTo = () => {};
      w.console.error = () => {};
    }
  });
  const w = dom.window;
  /* Bijhouden of er een ronde gepland staat (planSync) die nog niet begon (voor rust()). */
  /* __gepland: een ronde staat gepland; __loopt: synchroniseerNu loopt (van begin tot eind,
     dus ook de leesacties vóór sync.bezig). Samen dekken ze het hele traject. */
  w.eval("window.__gepland = false; window.__loopt = 0; { const plan = planSync, nu = synchroniseerNu; planSync = function () { window.__gepland = true; window.__gestart = true; return plan.apply(this, arguments); }; synchroniseerNu = async function () { window.__gepland = false; window.__loopt++; try { return await nu.apply(this, arguments); } finally { window.__loopt--; } }; }");
  /* De meeste tests wachten 2,6 s op het versturen; de bundeltijd in Boodschappen (2.2, 8 s) testen we apart (5z63). */
  if (!(vooraf && vooraf.__echteBundel)) w.eval('SYNC_WINKEL.ms = SYNC_WINKEL.alleenMs = 1500');
  vensters.push(w);
  /* Klaar met opstarten: de eerste ronde is gepland (of de app meldt dat starten niet lukte), en alles is stil. */
  const eind = Date.now() + 3000;
  while (!w.__gestart && !w.document.getElementById(w.eval('M.start')) && Date.now() < eind) await slaap(10);
  await rust(3000);
  return w;
}
/* De receptregels onder een artikel in een lijst (aantal, recept, notitie van het ingrediënt). */
const rr2 = (r) => [...r.querySelectorAll('.rregel')].map((x) => x.textContent).join(' | ');
function datumTekstT(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
/* Zonder de pauze voor opruimen en zonder het oude wekelijkse moment (dat leest de app niet meer). */
const zonderPauze = (s) => s.split('\n').filter((x) => !x.startsWith('instelling;opruimen;')).join('\n');
const overigeKop = (k) => [...k.querySelectorAll('.uitklapper')].find((u) => u.textContent.startsWith('Overige'));
const naamVanRij = (r) => r.querySelector('.naam > span').textContent;
const namenInLijst = (w) => [...w.document.querySelectorAll('#lijst .item')].map(naamVanRij);
async function typ(w, tekst) {
  const i = w.document.getElementById('invoerTekst');
  i.value = tekst;
  i.dispatchEvent(new w.Event('input'));
}
async function plus(w) { w.document.getElementById('invoerPlus').click(); }

const { regelsNaarJson: J, jsonNaarRegels: R, FORMAAT, typEnter, meldingTekst, nieuweWinkel } = require('./test-hulp.cjs');
/* De verpakking kiezen met de eigen keuze: knop open, de optie met die tekst ('?' = geen). */
function kiesVerp(d, sel, w) {
  d.querySelector(sel).click();
  [...d.querySelectorAll('#keuze .groeplijst .optie')].find((o) => o.textContent === (w || '?')).click();
}
const BEGIN = [
  'artikel;Bananen;soort=wekelijks;gekocht=2000-01-01T09:00',
  'artikel;Koffie;soort=regelmatig',
  'artikel;Melk;soort=wekelijks;op=2026-11-14T06:00'
].join('\n') + '\n';

(async () => {
  /* Testklok: een timer van 10 minuten in een venster loopt af zonder echt te wachten, en Date gaat mee. */
  if (require('./test-klok.cjs').VIRTUEEL) {
    const w0 = await start(onedrive(BEGIN)); const t0 = performance.now(), d0 = w0.eval('Date.now()');
    w0.eval('window.__tien = 0; setTimeout(() => { window.__tien = Date.now(); }, 600000)');
    await slaap(600000);
    controle('testklok: een timer van 10 minuten loopt af (Date 10 minuten verder) in minder dan 2 s echte tijd', w0.__tien - d0 >= 600000 && performance.now() - t0 < 2000, [w0.__tien - d0, Math.round(performance.now() - t0)]);
    vensters.length = 0;
  }
  if (deel('basis app: 1–5e: openen, toevoegen, zoeken, tegelijk, winkel, winkels, instellingen')) {
  /* Dit deel duurt ongeveer een minuut en rekent met "de backup van vandaag": loopt het over middernacht, dan maakt
     de app halverwege een nieuwe dagbackup en klopt de verwachting niet. Alleen met de echte klok (TEST_DATUM=echt):
     de vaste testklok begint om 10:00. Vlak voor middernacht eerst wachten. */
  if (process.env.TEST_DATUM === 'echt') { const nu = new Date(), totMiddernacht = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + 1) - nu;
    if (totMiddernacht < 5 * 60e3) { console.log('(even wachten tot na middernacht: ' + Math.ceil(totMiddernacht / 1000) + ' s)'); await slaap(totMiddernacht + 5000); } }
  /* 1. Openen: lezen, wekelijks terug, wegschrijven met dagbackup. */
  let od = onedrive(BEGIN);
  /* oude backups: één van vorig jaar (weg) en één van gisteren (blijft) */
  const gisteren = new Date(Date.now() - 86400000);
  const naamGisteren = 'backups/thuis_backup_' + gisteren.getFullYear() + String(gisteren.getMonth() + 1).padStart(2, '0') + String(gisteren.getDate()).padStart(2, '0') + '.json';
  od.zet('backups/thuis_backup_20200105.json', '{}'); od.zet(naamGisteren, '{}'); od.zet('notities.txt', 'x');
  let w = await start(od);
  await rust(800);
  const lijst1 = namenInLijst(w);
  controle('openen: de lijst toont wat in OneDrive op de lijst staat', lijst1.includes('Melk'), JSON.stringify(lijst1));
  controle('openen: wekelijks gaat niet meer vanzelf terug op de lijst (Bananen niet)', !lijst1.includes('Bananen'), JSON.stringify(lijst1));
  controle('openen: Koffie (niet op de lijst) staat er niet bij', !lijst1.includes('Koffie'));
  w.eval("(() => { const a = artikelen.find((x) => x.naam === 'Bananen'); handelen(opDeLijst(a, tijdstipTekst(new Date()))); })()"); await rust(2500);
  controle('eerste wijziging weggeschreven naar OneDrive (Bananen op de lijst)', /artikel;Bananen;soort=wekelijks;op=/.test(R(od.bestanden['thuis.json'].tekst)), R(od.bestanden['thuis.json'].tekst));
  controle('openen: dagbackup gemaakt met de versie van vóór het schrijven',
    Object.keys(od.bestanden).some((n) => /^backups\/thuis_backup_\d{8}\.json$/.test(n) && R(od.bestanden[n].tekst) === BEGIN));
  controle('backups: oude opgeruimd, recente en andere bestanden blijven',
    JSON.stringify(od.gewist) === '["backups/thuis_backup_20200105.json"]' && !!od.bestanden[naamGisteren] && !!od.bestanden['notities.txt'], JSON.stringify(od.gewist));
  const wolk = w.document.getElementById('wolkTekst').textContent;
  controle('openen: het wolkje toont een tijd', /^\d{2}:\d{2}$/.test(wolk), wolk);

  /* 2. Toevoegen: lokaal meteen zichtbaar, na een pauze in OneDrive. */
  await typ(w, '  pesto ');
  await plus(w);
  controle('toevoegen: meteen op de lijst', namenInLijst(w).includes('pesto'), JSON.stringify(namenInLijst(w)));
  await rust(2500);
  controle('toevoegen: na de pauze in OneDrive, als eenmalig, zonder wie',
    /artikel;pesto;soort=eenmalig;op=[\d-]+T[\d:]+(;opu=[\d-]+T[\d:]+\|[\d-]+T[\d:]+)?$/m.test(R(od.bestanden['thuis.json'].tekst)), R(od.bestanden['thuis.json'].tekst));

  /* 3. Een bestaand artikel toevoegen zet het op de lijst, zonder dubbele. */
  await typ(w, 'KOFFIE');
  await plus(w);
  await rust(2500);
  const t3 = R(od.bestanden['thuis.json'].tekst);
  controle('toevoegen bestaand: Koffie op de lijst, geen tweede regel',
    /artikel;Koffie;soort=regelmatig;op=/.test(t3) && (t3.match(/^artikel;koffie/gim) || []).length === 1, t3);

  /* 4. Zoeken: typen toont Gevonden, zonder filterknoppen. */
  await typ(w, 'mel');
  controle('zoeken: Gevonden toont Melk', w.document.getElementById('lijstTitel').textContent === 'Gevonden' && namenInLijst(w).join() === 'Melk', namenInLijst(w).join());
  controle('kopregel: rechts het aantal artikelen', w.document.getElementById('lijstAantal').textContent === '1', w.document.getElementById('lijstAantal').textContent);
  {
    const fk = () => [...w.document.querySelectorAll('#filters .filter')];
    const aan = () => fk().map((b) => b.getAttribute('aria-pressed') === 'true' ? 1 : 0).join('');
    controle('zoeken: filterknoppen blijven, geen gekleurd, ze tellen de treffers', !w.document.getElementById('filters').hidden && aan() === '00000' && fk()[0].getAttribute('aria-label') === 'Op de lijst, ' + (namenInLijst(w).length ? w.eval("artikelen.filter((a) => a.op && zoeker('mel')(a.naam, a.notitie)).length") : 0), aan() + ' ' + fk()[0].getAttribute('aria-label'));
    const leeg = fk().find((b) => / 0$/.test(b.getAttribute('aria-label')));
    leeg.click();
    controle('zoeken: tik op een filter zoekt alleen daarin (hier niets)', w.document.getElementById('lijstTitel').textContent === 'Gevonden' && namenInLijst(w).length === 0 && leeg.isConnected === false && aan().indexOf('1') !== -1);
    fk()[aan().indexOf('1')].click();
    controle('zoeken: nog een tik = weer in alles', namenInLijst(w).join() === 'Melk' && aan() === '00000');
  }
  await typ(w, '');

  /* 5. Tegelijk gewijzigd: de ander voegt Hagelslag toe vlak voor ons schrijven (412). */
  od.botsBijVolgendePut = (tekst) => { const d = JSON.parse(tekst); d.artikelen.hag01 = { naam: 'Hagelslag', soort: 'eenmalig', op: '2026-11-21T09:00' }; return JSON.stringify(d); };
  const melkRondje = [...w.document.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk').querySelector('.rondje');
  melkRondje.click();
  await slaap(3000);
  const t5 = R(od.bestanden['thuis.json'].tekst);
  controle('botsing 412: opnieuw gelezen, beide wijzigingen staan erin',
    /artikel;Hagelslag;/.test(t5) && /artikel;Melk;soort=wekelijks(;afu=[^;\n]*)?\n/.test(t5), t5);
  controle('botsing 412: Hagelslag ook in de lijst', namenInLijst(w).includes('Hagelslag'));
  controle('botsing 412: Melk van de lijst', !namenInLijst(w).includes('Melk'));

  /* 5b. Van de lijst halen: meteen onder "Van de lijst gehaald" (geen wachttijd). */
  const rondjeVan = (naam) => [...w.document.querySelectorAll('.item')].find((r) => naamVanRij(r) === naam).querySelector('.rondje');
  rondjeVan('pesto').click();
  const inLijst = namenInLijst(w).includes('pesto');
  const weg = w.document.getElementById('weggehaald');
  controle('van de lijst: meteen onder "Van de lijst gehaald"', !inLijst && !!weg && weg.textContent.includes('pesto'), 'inLijst=' + inLijst + ' weg=' + (weg && weg.textContent));
  weg.querySelector('.kopbalk').click();
  const weg2 = w.document.getElementById('weggehaald');
  controle('van de lijst: kop inklapbaar (pijl, aantal blijft)', klapStand(weg2.querySelector('.kopbalk')) === 'false' && !weg2.querySelector('.lijst') && /^\d+$/.test(weg2.querySelector('.kopbalk .tal').textContent), weg2.innerHTML.slice(0, 300));
  weg2.querySelector('.kopbalk').click();
  w.document.getElementById('lijstKop').click();
  controle('op de lijst: kop inklapbaar', w.document.getElementById('lijst').hidden && klapStand(w.document.getElementById('lijstKop')) === 'false' && !!w.document.getElementById('weggehaald'));
  w.document.getElementById('lijstKop').click();
  rondjeVan('pesto').click();
  const wegNa = w.document.getElementById('weggehaald');
  controle('van de lijst: één tik zet hem terug', namenInLijst(w).includes('pesto') && !(wegNa && wegNa.textContent.includes('pesto')), JSON.stringify(namenInLijst(w)));
  await rust(2500);

  /* 5c. Het tabblad Winkel. */
  const d = w.document;
  d.getElementById('tab-boodschappen').click();
  await slaap(300);
  controle('winkel: tabblad open, tabbalk blijft', !d.getElementById('scherm-boodschappen').hidden && w.getComputedStyle(d.querySelector('nav')).display !== 'none');
  controle('winkel: zonder winkels en alles zonder winkel geen lege winkelkaart', !d.getElementById('winkelNaam') && !d.querySelector('#winkelLijst .winkelkaart:not(.zonder)'));
  const rijVan = (naam) => [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').textContent === naam);
  controle('winkel: voortgang bovenaan los van de winkel, Bananen onder "Zonder winkel" met winkelicoon',
    d.querySelector('#scherm-boodschappen > .voortgang h2').textContent === 'Boodschappen' && /^\d+ van \d+$/.test(d.getElementById('winkelTeller').textContent) &&
    rijVan('Bananen').closest('.winkelkaart.zonder').querySelector('h3').textContent === 'Winkel?' && /^\d+$/.test(rijVan('Bananen').closest('.winkelkaart.zonder').querySelector('.winkelkop .tal').textContent) &&
    !!rijVan('Bananen').querySelector('.naarwinkel') && !rijVan('Bananen').closest('.winkelkaart').contains(d.getElementById('winkelKies')));
  rijVan('Bananen').querySelector('.naarwinkel').click();
  let k = d.getElementById('keuze');
  controle('winkel: winkelicoon vraagt bij welke winkel het te koop is', !!k && k.getAttribute('aria-label') === 'Waar is Bananen te koop?');
  controle('keuzelijst: zoekvak zonder kopje, placeholder Winkel',
    !k.querySelector('.zoek label') && k.querySelector('#keuzeZoek').getAttribute('aria-label') === 'Zoeken of toevoegen' && k.querySelector('#keuzeZoek').placeholder === 'Winkel');
  k.querySelector('#keuzeZoek').value = 'Albert Heijn';
  k.querySelector('.plusknop').click();
  await slaap(100);
  controle('winkelicoon: nieuwe winkel gemaakt, Bananen staat er niet meer onder "Zonder winkel", geen vraag naar een afdeling',
    !d.getElementById('keuze') && !rijVan('Bananen').closest('.winkelkaart.zonder') && d.getElementById('winkelNaam').textContent === 'Kies winkel');
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  [...k.querySelectorAll('.optie')].find((o) => o.textContent.startsWith('Albert Heijn')).click();
  await slaap(50);
  controle('winkel: AH gekozen; Bananen in de winkelkaart zonder kop of speld (geen afdelingen); kop gevuld paars',
    d.getElementById('winkelNaam').textContent === 'Albert Heijn' && rijVan('Bananen').closest('.winkelkaart').contains(d.getElementById('winkelKop')) &&
    !rijVan('Bananen').closest('.afd').querySelector('.afdkop') && !rijVan('Bananen').querySelector('.waar'));
  /* De eerste afdeling komt uit de Winkels-tab; daarna wel "Afdeling?" met het afdelingsicoon. */
  w.eval("handelen([{ actie: 'afdErbij', soort: 'winkel', id: winkels.find((x) => x.naam === 'Albert Heijn').id, afd: { id: nieuweId(), naam: 'Groente & fruit' } }])");
  await slaap(50);
  controle('winkel met afdelingen: "Afdeling?" in de winkelkaart, als afdeling, met het afdelingsicoon (zoals het winkeltje: het icoon van wat je kiest)',
    rijVan('Bananen').closest('.afd').querySelector('.afdkop span').textContent === 'Afdeling?' && !rijVan('Bananen').closest('.afd').classList.contains('grijs')
    && !!rijVan('Bananen').querySelector('.waar') && rijVan('Bananen').querySelector('.waar').innerHTML === w.eval('AFD_ICOON'));
  rijVan('Bananen').querySelector('.waar').click();
  k = d.getElementById('keuze');
  controle('keuzelijst afdeling: placeholder Afdeling', k.querySelector('#keuzeZoek').placeholder === 'Afdeling');
  [...k.querySelectorAll('.optie')].find((o) => o.textContent === 'Groente & fruit').click();
  await slaap(100);
  const kopjes = [...d.querySelectorAll('#winkelLijst .afdkop span')].map((h) => h.textContent);
  controle('winkel: Bananen staat nu onder Groente & fruit', kopjes.includes('Groente & fruit'), JSON.stringify(kopjes));
  await rust(2500);
  const t5c = R(od.bestanden['thuis.json'].tekst);
  controle('winkel: afdeling alleen in de route van de winkel, artikel met ligt=winkel:afdeling',
    !/^afdeling;/m.test(t5c) && /^winkel;Albert Heijn;route=Groente & fruit$/m.test(t5c) && /^artikel;Bananen;soort=wekelijks;ligt=Albert Heijn:Groente & fruit;/m.test(t5c), t5c);

  /* winkel kiezen: alleen waar iets is vastgelegd, met aantal; de rest onder "Overige winkels" */
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  /* Met # vooraan is het een tag: + (Enter) maakt geen winkel "#lidl". */
  k.querySelector('#keuzeZoek').value = '#lidl'; k.querySelector('#keuzeZoek').dispatchEvent(new w.Event('input')); k.querySelector('.plusknop').click(); await slaap(30);
  controle('keuzelijst: + met # vooraan maakt geen winkel', !w.eval("winkels.some((x) => x.naam === '#lidl')") && !!d.getElementById('keuze'));
  k.querySelector('#keuzeZoek').value = 'Lidl centrum'; k.querySelector('.plusknop').click();
  await slaap(100);
  controle('winkel: nieuwe winkel gekozen', d.getElementById('winkelNaam').textContent === 'Lidl centrum', d.getElementById('winkelNaam').textContent);
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  const zicht = [...k.querySelectorAll('.opties > *')].map((o) => o.textContent.replace(/\s+/g, ' ').trim());
  controle('winkelkeuze: gekozen winkel bovenaan onder vaste kop Huidig (streep, geen pijl), AH onder "Nodig" (Bananen alleen daar), niet vet, met paars icoon; geen Overige als er niets over is, kruisje, zoekvak onderaan',
    JSON.stringify(zicht) === '["Huidig","Lidl centrum","Nodig1","Albert HeijnBananen1"]' && k.querySelector('.uitklapper.vast') && !k.querySelector('.uitklapper.vast svg') && k.querySelector('.optie').classList.contains('actief') && !k.querySelector('.sterk') && !!k.querySelector('.optie svg') && !!k.querySelector('.kop .kruis') && k.querySelector('.paneel').lastElementChild.classList.contains('zoek'), JSON.stringify(zicht));
  controle('winkelkeuze: elke winkel één keer', [...k.querySelectorAll('.optie .nm')].map((o) => o.firstChild.textContent).join() === 'Lidl centrum,Albert Heijn');
  k.querySelector('#keuzeZoek').value = 'alb'; k.querySelector('#keuzeZoek').dispatchEvent(new w.Event('input'));
  controle('keuzelijst: typen filtert (één keer, ook al staat hij in twee secties)', [...k.querySelectorAll('.optie .nm')].map((o) => o.firstChild.textContent).join() === 'Albert Heijn');
  k.querySelector('.kruis').click();
  controle('keuzelijst: kruisje sluit', !d.getElementById('keuze'));

  /* in de Lidl: Bananen ligt alleen bij de AH, dus niet hier; wat nog geen winkels heeft staat bovenaan */
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  [...k.querySelectorAll('.optie')].find((b) => b.textContent.startsWith('Lidl')).click();
  await slaap(100);
  /* Elders: een kop die zelf een knop is (geen winkelicoon meer: dat staat bovenaan naast de loep). */
  const eldersKop = [...d.querySelectorAll('#winkelLijst .afdkop')].find((x) => x.firstChild && x.firstChild.textContent === 'Elders');
  controle('winkel: in de Lidl staat Bananen onder "Elders", rechts "1"', !!eldersKop && eldersKop.querySelector('span').textContent === 'Elders' && eldersKop.querySelector('.tal').textContent === '1', eldersKop && eldersKop.textContent);
  /* 22: Elders staat in de standaardstand open. */
  controle('winkel: Elders staat standaard open (22), zonder winkelicoon', !!eldersKop && klapStand(eldersKop) === 'true' && !eldersKop.querySelector('.icoonknop'));
  const bananenElders = [...d.querySelectorAll('#winkelLijst .afd.grijs .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Bananen');
  controle('winkel: onder de naam in grijs waar het wel te koop is', !!bananenElders && bananenElders.querySelector('.nm .winkels').textContent === 'Albert Heijn', bananenElders && bananenElders.textContent);
  if (eldersKop) { eldersKop.click(); await slaap(20); }
  const losRij = d.querySelector('#winkelLijst .wrij .naarwinkel') && d.querySelector('#winkelLijst .wrij .naarwinkel').closest('.wrij');
  const losNaam = losRij ? losRij.querySelector('.nm').textContent : '';
  if (losRij) {
    losRij.querySelector('.naarwinkel').click();
    k = d.getElementById('keuze');
    [...k.querySelectorAll('.optie')].find((o) => o.textContent.startsWith('Lidl')).click();
    await rust(2500);
    const tl = R(od.bestanden['thuis.json'].tekst);
    controle('winkelicoon: ' + losNaam + ' te koop bij Lidl centrum (geen afdelingen, dus geen vraag)',
      !d.getElementById('keuze') && new RegExp('^artikel;' + losNaam + ';.*ligt=Lidl centrum(;|$)', 'm').test(tl) && /^winkel;Lidl centrum$/m.test(tl), tl);
  } else controle('bij deze winkel: er staat iets zonder winkel op de lijst', false);
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  [...k.querySelectorAll('.optie')].find((b) => b.textContent.startsWith('Albert Heijn')).click();
  await slaap(100);

  rijVan('Bananen').querySelector('.vink').click();
  controle('winkel: afgevinkt blijft eerst op zijn plek', rijVan('Bananen').classList.contains('gedaan'));
  await rust(1800);
  const mandjeKop = [...d.querySelectorAll('#winkelLijst .afdkop')].find((h) => h.firstChild.textContent === 'Winkelmand');
  const mandje = mandjeKop ? mandjeKop.firstChild.textContent + ' | ' + mandjeKop.querySelector('.tal').textContent : '';
  controle('winkel: na 1,5 s in het mandje', mandje === 'Winkelmand | 1', mandje);
  controle('mandje: standaard open (22), met de subkop van deze winkel open, pijltje rechts', !!mandjeKop && !!mandjeKop.parentNode.querySelector('.wrij') && mandjeKop.querySelector('.klappijl').getAttribute('aria-expanded') === 'true');
  mandjeKop.querySelector('span').click(); await slaap(20);
  const mk1 = [...d.querySelectorAll('#winkelLijst .afdkop')].find((h) => h.firstChild.textContent === 'Winkelmand');
  controle('mandje: tik op de kop klapt dicht', !mk1.parentNode.querySelector('.wrij') && mk1.querySelector('.klappijl').getAttribute('aria-expanded') === 'false');
  mk1.querySelector('span').click(); await slaap(20);
  const mk2 = [...d.querySelectorAll('#winkelLijst .afdkop')].find((h) => h.firstChild.textContent === 'Winkelmand');
  controle('mandje: nog een tik klapt weer open', !!mk2.parentNode.querySelector('.wrij') && mk2.querySelector('.klappijl').getAttribute('aria-expanded') === 'true');
  controle('winkel: teller "1 van n"', /^1 van \d+$/.test(d.getElementById('winkelTeller').textContent), d.getElementById('winkelTeller').textContent);
  await rust(2500);
  const vandaag = new Date(); const dstr = vandaag.getFullYear() + '-' + String(vandaag.getMonth() + 1).padStart(2, '0') + '-' + String(vandaag.getDate()).padStart(2, '0');
  const t5d = R(od.bestanden['thuis.json'].tekst);
  controle('winkel: in OneDrive van de lijst, met de aankoopdatum', new RegExp('^artikel;Bananen;soort=wekelijks;ligt=Albert Heijn:Groente & fruit;(afu=[^;]*;)?gekocht=2000-01-01T09:00\\|' + dstr + 'T\\d{2}:\\d{2}$', 'm').test(t5d), t5d);
  [...d.querySelectorAll('#winkelLijst .wrij.gedaan .vink')].find((b) => b.textContent.includes('Bananen')).click();
  await rust(2500);
  const t5e = R(od.bestanden['thuis.json'].tekst);
  controle('winkel: terugtikken zet hem terug op de lijst, zonder de aankoopdatum',
    /^artikel;Bananen;soort=wekelijks;ligt=Albert Heijn:Groente & fruit;op=[^;]+;(opu=[^;]*;)?(afu=[^;]*;)?gekocht=2000-01-01T09:00$/m.test(t5e), t5e);
  rijVan('Bananen').querySelector('.vink').click();
  await rust(1800);
  /* mandje per winkel: in een andere winkel begint de teller op 0 en is het mandje leeg */
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  (overigeKop(k) || { click() {} }).click();
  [...k.querySelectorAll('.optie')].find((b) => b.textContent.startsWith('Lidl')).click();
  await slaap(50);
  const mk = () => [...d.querySelectorAll('#winkelLijst .afdkop')].find((h) => h.firstChild.textContent === 'Winkelmand');
  controle('winkelmand: in de Lidl ook het mandje van de AH (mand open, subkop AH dicht: standaard alleen de gekozen winkel), voortgang blijft 1', !!mk() && mk().querySelector('.tal').textContent === '1' && !mk().parentNode.querySelector('.wrij') && /^1 van/.test(d.getElementById('winkelTeller').textContent), d.getElementById('winkelTeller').textContent);
  mk().parentNode.querySelector('.subkop').click(); await slaap(20); // subkop AH open
  const mrij = (n) => [...mk().parentNode.querySelectorAll('.wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === n);
  controle('winkelmand open in de Lidl: subkop per winkel (19): "Albert Heijn 1" met Bananen eronder, zonder winkel onder het artikel', [...mk().parentNode.querySelectorAll('.subkop')].map((k) => k.textContent).join() === 'Albert Heijn1' && !!mrij('Bananen') && !mrij('Bananen').querySelector('.winkels'), mk().parentNode.textContent);
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze'); (overigeKop(k) || { click() {} }).click();
  [...k.querySelectorAll('.optie')].find((b) => b.textContent.startsWith('Albert Heijn')).click();
  await slaap(50);
  d.getElementById('winkelKies').click();
  k = d.getElementById('keuze');
  const koppen = [...k.querySelectorAll('.uitklapper')].map((u) => u.querySelector('span').textContent + ':' + klapStand(u)).join();
  controle('winkelkeuze met een gekozen winkel: geen "Te koop bij" of "Alternatief" (wat ook elders kan heet "Ook te koop bij" en staat dicht)', !/Alternatief|(^|,)Te koop bij|Ook te koop bij:true/.test(koppen), koppen);
  k.querySelector('.kruis').click();
  controle('terug in de AH: mandje met 1 artikel', [...d.querySelectorAll('#winkelLijst .afdkop')].some((h) => h.firstChild.textContent === 'Winkelmand' && h.querySelector('.tal').textContent === '1'));
  const leeg = d.querySelector('#winkelLijst .icoonknop.mandleeg');
  controle('mandje: leegmaakknop (mandje met kruis) bij het mandje', !!leeg && leeg.getAttribute('aria-label') === 'Winkelmand leegmaken');
  leeg.click();
  controle('mandje: leeggemaakt', ![...d.querySelectorAll('#winkelLijst .afdkop span')].some((h) => h.textContent.startsWith('Winkelmand')));
  const mMandje = d.querySelector('[id^="m-mandje"]');
  controle('mandje leeg: melding met Ongedaan maken en aftelbalkje', !!mMandje && /Winkelmand leeggemaakt/.test(mMandje.textContent) && !!mMandje.querySelector('button .aftel'));
  mMandje.querySelector('button').click(); await slaap(20);
  controle('mandje leeg ongedaan: Bananen weer in het mandje', [...d.querySelectorAll('#winkelLijst .afdkop')].some((h) => h.firstChild.textContent === 'Winkelmand' && h.querySelector('.tal').textContent === '1'));
  d.querySelector('#winkelLijst .icoonknop.mandleeg').click();
  d.querySelector('[id^="m-mandje"]').remove();

  /* vegen: van Boodschappen naar links → Doen, van Artikelen naar rechts → Winkels, rondom van Winkels naar Instellingen */
  const veeg = (x1, x2, el) => {
    const m = el || d.getElementById('midden');
    const ev = (type, x) => { const e = new w.Event(type, { bubbles: true }); e.touches = type === 'touchstart' ? [{ clientX: x, clientY: 300 }] : []; e.changedTouches = [{ clientX: x, clientY: 300 }]; return e; };
    m.dispatchEvent(ev('touchstart', x1)); m.dispatchEvent(ev('touchend', x2));
  };
  Object.defineProperty(w, 'innerWidth', { value: 400, configurable: true });
  veeg(300, 150);
  controle('vegen in Boodschappen (midden) wisselt geen tabblad: daar is vegen voor de rijen', !d.getElementById('scherm-boodschappen').hidden);
  veeg(300, 150, d.querySelector('nav'));
  controle('vegen: van Winkel naar Doen (op de tabbalk)', !d.getElementById('scherm-doen').hidden);
  d.getElementById('tab-artikelen').click();
  veeg(150, 300);
  controle('vegen: van Artikelen naar Winkels', !d.getElementById('scherm-winkels').hidden);
  veeg(150, 300);
  controle('vegen: rondom van Winkels naar Instellingen', !d.getElementById('scherm-instellingen').hidden);
  d.getElementById('tab-artikelen').click();
  veeg(10, 300);
  controle('vegen: niet vanaf de rand (terug-gebaar)', !d.getElementById('scherm-artikelen').hidden);
  /* Niet in een bewerkscherm en niet in een tekstveld: daar selecteer of scrol je. */
  w.eval('artikelOpenen(artikelen[0].id)'); await slaap(30);
  /* Niet aan het typen (anders houdt dat het al tegen): alleen het bewerkscherm telt. */
  if (d.activeElement) d.activeElement.blur(); d.body.classList.remove('typen');
  veeg(150, 300);
  controle('vegen in een open bewerkscherm: geen ander tabblad', !d.getElementById('scherm-artikelen').hidden && !!w.eval('artikelBewerk.id'));
  w.eval('artikelDicht()'); await slaap(20);
  /* Een tekstveld in het scherm zelf (binnen #midden), niet aan het typen: alleen het tekstveld telt. */
  const zoekVak = d.createElement('input'); d.getElementById('scherm-artikelen').appendChild(zoekVak);
  zoekVak.focus(); d.body.classList.remove('typen'); veeg(150, 300, zoekVak);
  controle('vegen vanuit een tekstveld: geen ander tabblad', !d.getElementById('scherm-artikelen').hidden);
  zoekVak.blur(); zoekVak.remove(); d.getElementById('tab-artikelen').click();

  /* 5d. Het tabblad Winkels. */
  d.getElementById('tab-winkels').click();
  await slaap(100);
  controle('winkels: invoer onderaan heet Winkel, die van Artikelen is weg',
    !d.getElementById('balk-winkels').hidden && d.getElementById('balk-artikelen').hidden && d.getElementById('winkelsTekst').placeholder === 'Winkel');
  const winkelRijen = () => [...d.querySelectorAll('#winkelsOverzicht .winkelrij .nm')].map((x) => x.firstChild.textContent);
  controle('winkels: alfabetisch; zonder favorieten heet de groep Winkels', winkelRijen().join() === 'Albert Heijn,Lidl centrum' && d.querySelector('#winkelsOverzicht .kop span').textContent === 'Winkels', winkelRijen().join());
  [...d.querySelectorAll('#winkelsOverzicht .winkelrij')][0].click();
  await slaap(50);
  controle('winkel: detail open met afdelingen', !d.getElementById('winkelDetail').hidden && d.querySelector('#winkelDetail h2').textContent === 'Albert Heijn' && d.getElementById('winkelsTekst').placeholder === 'Artikel of afdeling');
  /* Afdelingen via '+ [bordje] …' in het lijstje (de + maakt een artikel). */
  for (const afd of ['Brood', 'Zuivel']) { const v = d.getElementById('winkelsTekst'); v.focus(); v.value = afd; v.dispatchEvent(new w.Event('input')); await slaap(20);
    const o = [...d.querySelectorAll('#tagLijst .tagoptie')].find((o) => o.getAttribute('aria-label') === 'Nieuwe afdeling: ' + afd); o.click(); await slaap(20); }
  controle('winkel: gewoon geen greepjes, wel afdelingen met aantal en pijltje', !d.querySelector('#afdelingen .greep') && [...d.querySelectorAll('#afdelingen .afdrij .nm')].map((x) => x.textContent).join() === 'Groente & fruit,Brood,Zuivel' &&
    d.querySelector('#winkelDetail .kopbalk .volgorde').getAttribute('aria-pressed') === 'false');
  d.querySelector('#winkelDetail .kopbalk .volgorde').click(); await slaap(20);
  controle('Volgorde aan: afdelingsicoon vooraan, greep rechts, geen potlood, knop ingedrukt', d.querySelectorAll('#afdelingen .sleeprij .greep').length === 3 && !d.querySelector('#afdelingen .sleeprij .potlood') && [...d.querySelectorAll('#afdelingen .sleeprij')].every((r) => r.firstElementChild.tagName.toLowerCase() === 'svg' && r.lastElementChild.classList.contains('greep')) &&
    d.querySelector('#winkelDetail .kopbalk .volgorde').getAttribute('aria-pressed') === 'true');
  const afdNamen = () => [...d.querySelectorAll('#afdelingen .sleeprij .nm')].map((x) => x.textContent).join();
  controle('afdelingen toevoegen, achteraan', afdNamen() === 'Groente & fruit,Brood,Zuivel', afdNamen());
  /* verslepen: Zuivel twee plekken omhoog */
  const greep = [...d.querySelectorAll('#afdelingen .sleeprij')][2].querySelector('.greep');
  const pe = (type, y) => { const e = new w.MouseEvent(type, { bubbles: true, clientY: y }); return e; };
  /* Zonder greep (de controle hierboven faalt dan al): niet slepen, zodat de rest van dit deel nog draait. */
  if (greep) { greep.dispatchEvent(pe('pointerdown', 300)); greep.dispatchEvent(pe('pointermove', 300 - 112)); greep.dispatchEvent(pe('pointerup', 300 - 112)); }
  await slaap(20);
  controle('verslepen: Zuivel bovenaan', afdNamen() === 'Zuivel,Groente & fruit,Brood', afdNamen());
  /* komt er tijdens het slepen een sync (hertekening), dan gaat het slepen gewoon door. */
  const greep2 = [...d.querySelectorAll('#afdelingen .sleeprij')][2].querySelector('.greep');
  if (greep2) greep2.dispatchEvent(pe('pointerdown', 300)), greep2.dispatchEvent(pe('pointermove', 300 - 60));
  w.eval('tekenWinkels()');
  if (greep2) greep2.dispatchEvent(pe('pointermove', 300 - 112)), greep2.dispatchEvent(pe('pointerup', 300 - 112));
  await slaap(20);
  controle('verslepen tijdens een hertekening: gaat door en wordt bewaard', afdNamen() === 'Brood,Zuivel,Groente & fruit', afdNamen());
  const greep3 = [...d.querySelectorAll('#afdelingen .sleeprij')][0].querySelector('.greep');
  if (greep3) greep3.dispatchEvent(pe('pointerdown', 100)), greep3.dispatchEvent(pe('pointermove', 100 + 112)), greep3.dispatchEvent(pe('pointerup', 100 + 112));
  await slaap(20);
  controle('tik op de naam van een afdeling opent het bewerkpaneel', (() => {
    d.querySelector('#afdelingen .sleeprij .nm').click();
    const k = d.getElementById('keuze'); const ok = !!k && k.getAttribute('aria-label') === 'Afdeling bewerken' && k.querySelector('#bewerkNaam').value === 'Zuivel';
    if (k) k.querySelector('.kruis').click();
    return ok && !d.getElementById('keuze');
  })());
  /* hernoemen: tik op de naam (geen potloodje meer) */
  const gf = [...d.querySelectorAll('#afdelingen .sleeprij')].find((r) => r.querySelector('.nm').textContent === 'Groente & fruit');
  if (gf) gf.querySelector('.nm').click(); // weg (de afdeling ging open in plaats van bewerken): de controle hieronder faalt
  let p = d.getElementById('keuze');
  controle('tik op de naam opent "Afdeling bewerken" met de naam, prullenbak links van Opslaan',
    !!p && p.getAttribute('aria-label') === 'Afdeling bewerken' && p.querySelector('#bewerkNaam').value === 'Groente & fruit' && p.querySelector('.bewerkknoppen').firstElementChild.classList.contains('prul'));
  p.querySelector('#bewerkNaam').value = 'AGF'; p.querySelector('.knop').click();
  await rust(2500);
  const t5f = R(od.bestanden['thuis.json'].tekst);
  controle('afdeling hernoemd in route en bij Bananen', /^winkel;Albert Heijn;route=Zuivel\|AGF\|Brood$/m.test(t5f) && /^artikel;Bananen;soort=wekelijks;ligt=Albert Heijn:AGF;/m.test(t5f), t5f);
  /* verwijderen met ongedaan maken */
  [...d.querySelectorAll('#afdelingen .sleeprij')].find((r) => r.querySelector('.nm').textContent === 'Brood').querySelector('.nm').click();
  d.getElementById('keuze').querySelector('.prul').click();
  controle('afdeling verwijderd: meteen weg, met Ongedaan maken', afdNamen() === 'Zuivel,AGF' && [...d.querySelectorAll('.melding button')].some((b) => b.textContent === 'Ongedaan maken'));
  const mWeg = [...d.querySelectorAll('.melding')].find((m) => m.textContent.includes('Brood verwijderd'));
  controle('melding: naam vet, Ongedaan maken als hoofdknop', mWeg.querySelector('p b').textContent === 'Brood' && !mWeg.querySelector('button').classList.contains('tweede'), mWeg.innerHTML);
  mWeg.querySelector('button').click();
  controle('ongedaan maken: Brood terug', afdNamen() === 'Zuivel,AGF,Brood', afdNamen());
  /* favoriet en hernoemen van de winkel */
  d.querySelector('#winkelDetail .ster').click();
  await slaap(50);
  d.querySelector('#winkelDetail .bewerk').click();
  p = d.getElementById('keuze');
  controle('potlood van de winkel: "Winkel bewerken"', p.getAttribute('aria-label') === 'Winkel bewerken' && p.querySelector('#bewerkNaam').value === 'Albert Heijn');
  p.querySelector('#bewerkNaam').value = 'AH'; p.querySelector('.knop').click();
  await rust(2500);
  const t5g = R(od.bestanden['thuis.json'].tekst);
  controle('winkel hernoemd, artikelen gaan mee', /^winkel;AH;route=Zuivel\|AGF\|Brood$/m.test(t5g) && /^artikel;Bananen;soort=wekelijks;ligt=AH:AGF;/m.test(t5g), t5g);
  d.querySelector('#winkelDetail .terug').click();
  await slaap(50);
  controle('terug: overzicht met AH onder Favorieten', d.getElementById('winkelDetail').hidden &&
    d.querySelector('#winkelsOverzicht .kop span').textContent === 'Favorieten' && winkelRijen()[0] === 'AH', winkelRijen().join());
  controle('favorieten staan niet in thuis.json', !/favoriet/i.test(R(od.bestanden['thuis.json'].tekst)));

  /* winkel verwijderen: meteen echt weg (ook in OneDrive), Ongedaan maken zet hem terug met de plekken */
  [...d.querySelectorAll('#winkelsOverzicht .winkelrij')].find((b) => b.textContent.startsWith('AH')).click();
  await slaap(50);
  d.querySelector('#winkelDetail .bewerk').click();
  d.getElementById('keuze').querySelector('.prul').click();
  await slaap(20);
  const bev = d.getElementById('keuze');
  controle('winkel verwijderen met artikelen: eerst bevestigen, met het aantal', !!bev && /AH verwijderen\?/.test(bev.textContent) && /\d+ artikel(en liggen| ligt) hier\./.test(bev.querySelector('.paneeltekst').textContent), bev && bev.textContent);
  [...bev.querySelectorAll('.bewerkknoppen .knop')].find((b) => b.textContent === 'Verwijderen').click();
  await rust(2500);
  const tWeg = R(od.bestanden['thuis.json'].tekst);
  controle('winkel verwijderen: meteen weg in OneDrive, ook bij Bananen', !/^winkel;AH/m.test(tWeg) && /^artikel;Bananen;soort=wekelijks;(op|afu|gekocht)/m.test(tWeg) && !/Bananen;[^\n]*ligt=/.test(tWeg), tWeg);
  const ongedaan = [...d.querySelectorAll('.melding button')].find((b) => b.textContent === 'Ongedaan maken');
  ongedaan.click();
  await rust(2500);
  const tTerug = R(od.bestanden['thuis.json'].tekst);
  controle('ongedaan maken: AH terug met afdelingen, Bananen weer in AGF', /^winkel;AH;route=Zuivel\|AGF\|Brood$/m.test(tTerug) && /^artikel;Bananen;soort=wekelijks;ligt=AH:AGF;/m.test(tTerug), tTerug);

  /* opslaan op de telefoon mislukt: melding, en weg zodra het weer lukt */
  const echtKvSet = w.kvSet, echtSamen = w.kvWachtrijSamenvoegen;
  w.kvSet = async () => { throw new Error('vol'); }; w.kvWachtrijSamenvoegen = async () => { throw new Error('vol'); };
  d.getElementById('winkelsTekst').value = 'Kruidvat'; d.getElementById('winkelsPlus').click();
  await slaap(50);
  const mOpslag = d.getElementById('m-opslag');
  controle('opslaan mislukt: melding "Opslaan niet gelukt" met Opnieuw proberen', !!mOpslag && mOpslag.querySelector('p').textContent === 'Opslaan niet gelukt' && mOpslag.querySelector('button').textContent === 'Opnieuw proberen');
  w.kvSet = echtKvSet; w.kvWachtrijSamenvoegen = echtSamen;
  mOpslag.querySelector('button').click();
  await slaap(100);
  controle('opslaan weer gelukt: melding weg', !d.getElementById('m-opslag'));
  await rust(2500);

  /* andere map koppelen met wijzigingen in de wachtrij: eerst bevestigen */
  w.eval("wachtrij.push({ actie: 'zet', soort: 'artikel', id: 'nietbestaand', veld: 'op', oud: '', nieuw: 'x' })");
  const echtF = od.fetch;
  od.fetch = async (u, i) => (u.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP2', name: 'thuis2', folder: {}, parentReference: { driveId: 'D2' } }) } : echtF(u, i));
  d.getElementById('deellink').value = 'https://1drv.ms/f/s!ander';
  await w.mapKoppelen(false);
  od.fetch = echtF; d.getElementById('deellink').value = '';
  controle('andere map koppelen met openstaande wijzigingen: eerst een vraag', !!d.getElementById('m-koppelen') && /1 wijziging staat nog niet in OneDrive/.test(d.getElementById('m-koppelen').textContent));
  w.meldingWeg('m-koppelen');
  w.eval('wachtrij.pop()');
  d.getElementById('tab-artikelen').click();

  /* soort volgt het filter; tijdens typen links annuleren en een + in de kleur van de soort */
  d.getElementById('tab-artikelen').click();
  const filterKnop = (naam) => [...d.querySelectorAll('#filters .filter')].find((b) => b.getAttribute('aria-label').startsWith(naam));
  filterKnop('Wekelijks').click();
  controle('soort volgt het filter: Wekelijks gekozen → vergrootglas (soort wekelijks)', /wekelijks/.test(d.getElementById('invoerZoek').getAttribute('aria-label')));
  const vak2 = d.getElementById('invoerTekst');
  vak2.focus(); vak2.value = 'Kaas'; vak2.dispatchEvent(new w.Event('input', { bubbles: true }));
  controle('typen: links annuleren, vergrootglas weg, + in de kleur van wekelijks',
    !d.getElementById('invoerTerug').hidden && d.getElementById('invoerZoek').hidden && /rgb\(29, 63, 175\)|#1D3FAF/i.test(d.getElementById('invoerPlus').style.background), d.getElementById('invoerPlus').style.background);
  d.getElementById('invoerPlus').click();
  await rust(2500);
  controle('toevoegen in filter Wekelijks: nieuw artikel is wekelijks', /^artikel;Kaas;soort=wekelijks;/m.test(R(od.bestanden['thuis.json'].tekst)), R(od.bestanden['thuis.json'].tekst));
  vak2.value = 'ka'; vak2.dispatchEvent(new w.Event('input', { bubbles: true }));
  d.getElementById('invoerTerug').click();
  controle('annuleren: vak leeg, lijst terug, vergrootglas terug', vak2.value === '' && d.getElementById('lijstTitel').textContent === 'Wekelijks' && !d.getElementById('invoerZoek').hidden);
  filterKnop('Op de lijst').click();
  controle('filter Op de lijst → soort eenmalig', /eenmalig/.test(d.getElementById('invoerZoek').getAttribute('aria-label')));

  /* zoekvak leegmaken met het kruisje */
  d.getElementById('tab-artikelen').click();
  const vak = d.getElementById('invoerTekst');
  const wisKnop = vak.parentNode.querySelector('.wis');
  controle('kruisje: verborgen zolang het vak leeg is', wisKnop.hidden);
  vak.value = 'mel'; vak.dispatchEvent(new w.Event('input', { bubbles: true }));
  controle('kruisje: zichtbaar met tekst, zoeken toont Gevonden', !wisKnop.hidden && d.getElementById('lijstTitel').textContent === 'Gevonden');
  wisKnop.click();
  controle('kruisje: vak leeg, lijst terug, kruisje weer weg', vak.value === '' && d.getElementById('lijstTitel').textContent === 'Op de lijst' && wisKnop.hidden);

  /* 5e. Instellingen: wekelijks, backups en terugzetten. */
  d.getElementById('tab-instellingen').click();
  await slaap(300);
  await rust(2500);
  const voorTerug = od.bestanden['thuis.json'].tekst;
  d.getElementById('naarBackups').click();
  await slaap(300);
  const brijen = [...d.querySelectorAll('#backupScherm .backuprij')];
  controle('backups: lijst met de backup van vandaag bovenaan', brijen.length >= 1 && /^Vandaag · /.test(brijen[0].textContent), brijen.map((b) => b.textContent).join(' | '));
  brijen[0].click();
  await slaap(300);
  const paneel = d.getElementById('keuze');
  controle('backup bekijken: inhoud geteld, Terugzetten beschikbaar', /Artikelen\s*3/.test(paneel.textContent) && !paneel.querySelector('.knop').disabled, paneel.textContent);
  paneel.querySelector('.knop').click();
  await slaap(500);
  controle('terugzetten: backup staat in thuis.json, huidige stand bewaard, melding met Ongedaan maken',
    zonderPauze(R(od.bestanden['thuis.json'].tekst)) === zonderPauze(BEGIN) && /^instelling;opruimen;tot=\d{4}-\d{2}-\d{2}$/m.test(R(od.bestanden['thuis.json'].tekst)) && od.bestanden['thuis_voor_terugzetten.json'].tekst === voorTerug && !!d.querySelector('[id^="m-teruggezet-"] .aftel') && /Ongedaan maken/.test(d.querySelector('[id^="m-teruggezet-"]').textContent),
    R(od.bestanden['thuis.json'].tekst));
  [...d.querySelector('[id^="m-teruggezet-"]').querySelectorAll('button')].find((b) => b.textContent === 'Ongedaan maken').click();
  await slaap(500);
  controle('ongedaan maken: de stand van voor het terugzetten is terug (met dezelfde pauze voor opruimen)', zonderPauze(R(od.bestanden['thuis.json'].tekst)) === zonderPauze(R(voorTerug))); // het oude wekelijkse moment (dag/tijd) leest de app niet meer
  /* twee keer kort na elkaar terugzetten: de stand van vóór de eerste poging blijft bewaard. */
  for (let keer = 0; keer < 2; keer++) {
    d.getElementById('naarBackups').click(); await slaap(300);
    d.querySelector('#backupScherm .backuprij').click(); await slaap(300);
    d.getElementById('keuze').querySelector('.knop').click(); await slaap(500);
    for (const mt of d.querySelectorAll('#m-terug,[id^="m-teruggezet-"]')) mt.remove();
    if (keer === 0) {
      /* Tussendoor schrijft een gewone ronde (hier: de ander voegt iets toe): telt niet als eigen wijziging . */
      const jj = JSON.parse(od.bestanden['thuis.json'].tekst); jj.artikelen.tus01 = { naam: 'Tussendoor', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(jj));
      w.eval('planSync(0)'); await rust(800);
    }
  }
  controle('twee keer terugzetten binnen het uur: de stand van vóór de eerste poging blijft bewaard', od.bestanden['thuis_voor_terugzetten.json'].tekst === voorTerug);
  d.getElementById('tab-artikelen').click();

  }
  /* 5f. Artikel bewerken: tik op de naam, kladversie, Opslaan, vraag bij sluiten. */
  if (deel('5f artikelen: Artikel bewerken: tik op de naam, kladversie, Opslaan, vraag bij sluiten.')) {
    const od5 = onedrive([
      'winkel;Albert Heijn;route=Zuivel|Brood',
      'winkel;Plus;route=Koeling',
      'artikel;Melk;soort=wekelijks;ligt=Albert Heijn:Zuivel|Plus;op=2026-11-14T06:00;gekocht=2026-10-25T09:00|2026-11-01T09:00|2026-11-08T09:00|2026-11-15T09:00',
      'artikel;Kaas;soort=wekelijks;op=2026-11-14T06:00'
    ].join('\n') + '\n');
    const w5 = await start(od5);
    await rust(800);
    const d5 = w5.document;
    const rij = (n) => [...d5.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === n);
    const open = () => !d5.getElementById('artikelScherm').hidden;
    const plekTekst = () => [...d5.querySelectorAll('#plekken .plekrij .nm')].map((x) => x.textContent).join('|');
    controle('artikellijst: geen winkels onder de naam (die staan in het paneel)',
      !rij('Melk').querySelector('.winkels') && !rij('Kaas').querySelector('.winkels') && d5.getElementById('lijstAantal').textContent === '2');
    rij('Melk').querySelector('.rondje').click(); await slaap(20);
    controle('artikel: het rondje opent geen bewerkscherm', !open());
    [...d5.querySelectorAll('#weggehaald .item')].find((r) => naamVanRij(r) === 'Melk').querySelector('.rondje').click(); await slaap(20);
    rij('Melk').querySelector('.tekst').click(); await slaap(20);
    controle('artikel op Op de lijst: tik op de naam opent meteen het bewerkscherm (31), invoer weg, Opslaan-balk in beeld',
      open() && d5.getElementById('artikelNaam').value === 'Melk' && d5.getElementById('balk-artikelen').hidden && !d5.getElementById('balk-artikel').hidden && d5.getElementById('lijst').offsetParent !== undefined);
    controle('artikel: soort Wekelijks gekozen', d5.querySelector('.soorten [aria-pressed="true"]').textContent === 'Wekelijks');
    const plusRij = () => [...d5.querySelectorAll('#plekken .plekrij')].find((r) => /Plus/.test(r.textContent));
    controle('artikel: te koop bij, onbekende afdeling: rechts het afdelingicoon voor het pijltje ("Afdeling?" voor de schermlezer), rechts "2"',
      plekTekst() === 'Albert HeijnZuivel|PlusAfdeling?' && d5.getElementById('plekTal').textContent === '2' && !!plusRij().querySelector('.afdic svg')
      && plusRij().querySelector('.afdic').nextElementSibling.tagName.toLowerCase() === 'svg' && plusRij().querySelector('.nm .vh').textContent === 'Afdeling?', plekTekst());
    controle('artikel op de lijst: blok "Gekocht" niet getoond (niet relevant op de lijst)', d5.getElementById('gekochtRegel').closest('.blok').hidden);
    { const id = w5.eval("artikelen.find((a) => a.naam === 'Melk').id"); const op = w5.eval("artikelen.find((a) => a.naam === 'Melk').op");
      d5.getElementById('artikelDicht').click(); await slaap(20);
      w5.eval("handelen([{ actie: 'zet', soort: 'artikel', id: '" + id + "', veld: 'op', oud: '" + op + "', nieuw: '' }])"); await slaap(20);
      w5.eval("artikelOpenen('" + id + "')"); await slaap(20);
      controle('artikel niet op de lijst: laatst gekocht, "meestal" paars op een tweede regel', !d5.getElementById('gekochtRegel').closest('.blok').hidden && zj(d5.querySelector('#gekochtRegel .pasblok').textContent) === 'Laatst gekocht zo 15 nov' && d5.querySelector('#gekochtRegel .meestal').textContent === 'meestal elke week', d5.getElementById('gekochtRegel').textContent);
      d5.getElementById('artikelDicht').click(); await slaap(20);
      w5.eval("handelen([{ actie: 'zet', soort: 'artikel', id: '" + id + "', veld: 'op', oud: '', nieuw: '" + op + "' }])"); await slaap(20);
      w5.eval("tekenArtikelen()"); await slaap(20);
      rij('Melk').querySelector('.tekst').click(); await slaap(20); }
    /* zonder wijzigingen: meteen dicht */
    d5.getElementById('artikelDicht').click(); await slaap(20);
    controle('artikel: sluiten zonder wijzigingen gaat meteen', !open() && !d5.getElementById('keuze') && !d5.getElementById('balk-artikelen').hidden);
    /* wijzigen en sluiten: vraag; kruisje = verder bewerken; Weggooien = niets bewaard */
    rij('Melk').querySelector('.tekst').click(); await slaap(20);
    const nm = d5.getElementById('artikelNaam');
    nm.value = 'Halfvolle melk'; nm.dispatchEvent(new w5.Event('input'));
    d5.getElementById('artikelDicht').click(); await slaap(20);
    let k = d5.getElementById('keuze');
    controle('artikel: sluiten met wijzigingen vraagt "Wijzigingen opslaan?"', !!k && k.getAttribute('aria-label') === 'Wijzigingen opslaan?' && [...k.querySelectorAll('.knop')].map((b) => b.textContent).join() === 'Weggooien,Opslaan');
    k.querySelector('.kruis').click(); await slaap(20);
    controle('artikel: kruisje van de vraag = verder bewerken', open() && d5.getElementById('artikelNaam').value === 'Halfvolle melk');
    d5.getElementById('artikelDicht').click(); await slaap(20);
    [...d5.getElementById('keuze').querySelectorAll('.knop')][0].click(); await slaap(20);
    controle('artikel: Weggooien sluit zonder iets te bewaren', !open() && !!rij('Melk') && !rij('Halfvolle melk'));
    /* tabblad wisselen met wijzigingen: ook de vraag */
    rij('Melk').querySelector('.tekst').click(); await slaap(20);
    [...d5.querySelectorAll('.soorten button')][2].click();
    d5.getElementById('tab-winkels').click(); await slaap(20);
    controle('artikel: ander tabblad met wijzigingen vraagt eerst', !!d5.getElementById('keuze') && d5.getElementById('scherm-winkels').hidden);
    [...d5.getElementById('keuze').querySelectorAll('.knop')][1].click(); await slaap(50);
    controle('artikel: Opslaan in de vraag bewaart en gaat naar het tabblad', !d5.getElementById('scherm-winkels').hidden && !open());
    d5.getElementById('tab-artikelen').click(); await slaap(20);
    /* naam, plek weghalen, winkel toevoegen (nieuw) met nieuwe afdeling */
    rij('Melk').querySelector('.tekst').click(); await slaap(20);
    controle('artikel: soort Regelmatig is bewaard', d5.querySelector('.soorten [aria-pressed="true"]').textContent === 'Regelmatig');
    nm.value; const nm2 = d5.getElementById('artikelNaam'); nm2.value = 'Halfvolle melk'; nm2.dispatchEvent(new w5.Event('input'));
    [...d5.querySelectorAll('#plekken .plekrij')].find((r) => /Plus/.test(r.textContent)).querySelector('.icoonknop').click(); await slaap(20);
    controle('artikel: plek weghalen (nog niet bewaard)', plekTekst() === 'Albert HeijnZuivel', plekTekst());
    d5.querySelector('#plekken .toevoegrij').click(); await slaap(20);
    k = d5.getElementById('keuze');
    const opties = [...k.querySelectorAll('.optie .nm')].map((x) => x.textContent).join();
    controle('artikel: winkel kiezen toont alleen winkels waar het nog niet ligt', opties === 'Plus', opties + ' / ' + k.textContent);
    [...k.querySelectorAll('.optie')].find((o) => o.textContent === 'Plus').click(); await slaap(50);
    k = d5.getElementById('keuze');
    controle('artikel: winkel met afdelingen gekozen, meteen door naar de afdeling', !!k && /Waar ligt Halfvolle melk bij Plus\?/.test(k.getAttribute('aria-label')), k && k.getAttribute('aria-label'));
    const za = k.querySelector('#keuzeZoek'); za.value = 'Diepvries'; za.dispatchEvent(new w5.Event('input'));
    controle('keuze: een nieuwe naam geeft "+ [bordje] Diepvries" (niet "Niets gevonden")', [...k.querySelectorAll('.optie')].map((o) => o.getAttribute('aria-label') || o.textContent).join() === 'Nieuwe afdeling: Diepvries' && !!k.querySelector('.optie .plusnaam svg') && !/Niets gevonden/.test(k.textContent), k.querySelector('.opties').textContent);
    za.value = 'koel'; za.dispatchEvent(new w5.Event('input'));
    controle('keuze: deel van een bestaande naam: die afdeling én + Afdeling; de precieze naam: geen + Afdeling', [...k.querySelectorAll('.optie')].map((o) => o.getAttribute('aria-label') || o.textContent).join() === 'Koeling,Nieuwe afdeling: koel' && (za.value = 'Koeling', za.dispatchEvent(new w5.Event('input')), [...k.querySelectorAll('.optie')].map((o) => o.textContent).join() === 'Koeling'), k.querySelector('.opties').textContent);
    za.value = 'Diepvries'; za.dispatchEvent(new w5.Event('input'));
    k.querySelector('.optie.nieuw').click(); await slaap(50);
    controle('artikel: nieuwe afdeling ingevuld', plekTekst() === 'Albert HeijnZuivel|PlusDiepvries', plekTekst());
    [...d5.querySelectorAll('#plekken .plekrij')].find((r) => /Plus/.test(r.textContent)).querySelector('.winkelrij').click(); await slaap(20);
    k = d5.getElementById('keuze');
    controle('artikel: afdeling kiezen heeft bovenaan "Afdeling?", de gekozen afdeling gemarkeerd', [...k.querySelectorAll('.optie')].map((o) => o.textContent + (o.classList.contains('actief') ? '*' : '')).join() === 'Afdeling?,Koeling,Diepvries*', [...k.querySelectorAll('.optie')].map((o) => o.textContent).join());
    k.querySelector('.optie').click(); await slaap(30);
    controle('artikel: "Afdeling?" haalt de afdeling weg, de winkel blijft', plekTekst() === 'Albert HeijnZuivel|PlusAfdeling?', plekTekst());
    [...d5.querySelectorAll('#plekken .plekrij')].find((r) => /Plus/.test(r.textContent)).querySelector('.winkelrij').click(); await slaap(20);
    k = d5.getElementById('keuze');
    controle('artikel: zonder afdeling is "Afdeling?" gemarkeerd', k.querySelector('.optie.actief').textContent === 'Afdeling?');
    [...k.querySelectorAll('.optie')].find((o) => o.textContent === 'Diepvries').click(); await slaap(30);
    d5.querySelector('#plekken .toevoegrij').click(); await slaap(20);
    k = d5.getElementById('keuze');
    const zk = k.querySelector('#keuzeZoek'); zk.value = 'jumbo'; zk.dispatchEvent(new w5.Event('input'));
    k.querySelector('.plusknop').click(); await slaap(50);
    controle('artikel: nieuwe winkel (zonder afdelingen) gemaakt, geen vraag naar de afdeling, geen —',
      !d5.getElementById('keuze') && plekTekst() === 'Albert HeijnZuivel|jumbo|PlusDiepvries', plekTekst());
    d5.getElementById('artikelOpslaan').click();
    await rust(2500);
    const t5 = R(od5.bestanden['thuis.json'].tekst);
    controle('artikel opslaan: naam, soort en plekken in OneDrive, nieuwe winkel en afdeling',
      /^artikel;Halfvolle melk;soort=regelmatig;ligt=Albert Heijn:Zuivel\|Plus:Diepvries\|jumbo;/m.test(t5) && /^winkel;jumbo$/m.test(t5) && /^winkel;Plus;route=Koeling\|Diepvries$/m.test(t5) && !/^artikel;Melk;/m.test(t5), t5);
    controle('artikel opslaan: scherm dicht, lijst toont de nieuwe naam', !open() && !!rij('Halfvolle melk'));
    /* dubbele naam: melding, blijft open */
    rij('Kaas').querySelector('.tekst').click(); await slaap(20);
    const nm3 = d5.getElementById('artikelNaam'); nm3.value = 'halfvolle MELK'; nm3.dispatchEvent(new w5.Event('input'));
    d5.getElementById('artikelOpslaan').click(); await slaap(20);
    controle('artikel: bestaande naam geeft een melding en het scherm blijft open', open() && !!d5.getElementById('m-fout') && /Er is al een artikel/.test(d5.getElementById('m-fout').textContent));
    d5.getElementById('m-fout').querySelector('button').click();
    /* verwijderen met ongedaan maken */
    d5.getElementById('artikelWeg').click(); await slaap(20);
    const mw = [...d5.querySelectorAll('#meldingen .melding')].find((m) => /Kaas verwijderd/.test(m.textContent));
    controle('artikel verwijderen: dicht, weg uit de lijst, melding met Ongedaan maken', !open() && !rij('Kaas') && !!mw && /Ongedaan maken/.test(mw.textContent));
    controle('ongedaan maken: balkje in de knop dat in 6 s leegloopt', !!mw.querySelector('button .aftel') && mw.querySelector('button .aftel').style.animationDuration === '6000ms');
    mw.querySelector('button').click(); await rust(2500);
    controle('ongedaan maken: Kaas terug, ook in OneDrive', !!rij('Kaas') && /^artikel;Kaas;/m.test(R(od5.bestanden['thuis.json'].tekst)));
    /* terugknop van de telefoon met wijzigingen: blijft open en vraagt */
    rij('Kaas').querySelector('.tekst').click(); await slaap(20);
    const nm4 = d5.getElementById('artikelNaam'); nm4.value = 'Oude kaas'; nm4.dispatchEvent(new w5.Event('input'));
    w5.dispatchEvent(new w5.PopStateEvent('popstate', { state: null }));
    await slaap(20);
    controle('terugknop met wijzigingen: scherm blijft, vraag verschijnt', open() && !!d5.getElementById('keuze') && d5.getElementById('keuze').getAttribute('aria-label') === 'Wijzigingen opslaan?');
    [...d5.getElementById('keuze').querySelectorAll('.knop')][0].click(); await slaap(20);
    controle('Weggooien na terugknop: dicht, Kaas ongewijzigd', !open() && !!rij('Kaas'));
  }

  /* 5g. "nieuw": op de lijst gezet en op deze telefoon nog niet gezien; zelf toegevoegd telt als gezien. */
  if (deel('5g artikelen: "nieuw": door de ander op de lijst gezet, weg zodra je het gezien hebt (per tele')) {
    const od6 = onedrive('artikel;Thee;op=2026-11-01T10:00\n');
    let w6 = await start(od6);
    await rust(800);
    const label = (w, n) => { const r = [...w.document.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === n); return !!(r && r.querySelector('.nieuw')); };
    controle('nieuw: op de lijst en hier nog niet gezien', label(w6, 'Thee'));
    w6.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }])"); await slaap(30);
    controle('nieuw: zelf op de lijst gezet niet (deze telefoon weet dat; niet in het bestand)', !label(w6, 'Kaas') && label(w6, 'Thee'));
    w6.document.getElementById('tab-boodschappen').click(); await slaap(20);
    w6.document.getElementById('tab-artikelen').click(); await slaap(20);
    controle('nieuw: weg nadat je het scherm verlaten hebt', !label(w6, 'Thee'));
    await rust(2500);
    const bewaard = await w6.eval("kvGet('gezien')"), t6 = R(od6.bestanden['thuis.json'].tekst);
    controle('nieuw: gezien bewaard op de telefoon, niet in het bestand',
      bewaard && bewaard.k.length === 2 && bewaard.k.some((x) => /\|2026-11-01T10:00$/.test(x)) && !/gezien/.test(t6), JSON.stringify(bewaard) + ' ' + t6);
    w6.close();
  }

  /* 5h. Niet op de lijst: eenmalig gekocht of van de lijst → Niet op de lijst; instelling bewaren. */
  if (deel('5h artikelen: Niet op de lijst: eenmalig gekocht of van de lijst → Niet op de lijst; instelling bewaren.')) {
    const od7 = onedrive('artikel;Pesto;op=2026-11-20T10:00\nartikel;Hummus;gekocht=2026-11-19T09:00\nartikel;Zonnebrand;weg=2026-11-10\nartikel;Melk;soort=wekelijks\n');
    const w7 = await start(od7);
    await rust(800);
    const d7 = w7.document;
    const filterE = [...d7.querySelectorAll('#filters .filter')][1];
    controle('Niet op de lijst: filterknop Eenmalig telt alleen wat op de lijst staat', filterE.textContent === '1', filterE.textContent);
    filterE.click(); await slaap(20);
    const namen7 = () => [...d7.querySelectorAll('#lijst .item')].map(naamVanRij).join();
    const arch = () => d7.getElementById('nietOpLijst');
    controle('Niet op de lijst: onder Eenmalig alleen Pesto; Niet op de lijst de eerste keer open met "2", kopbalken',
      namen7() === 'Pesto' && !!arch() && arch().querySelector('.kopbalk .tal').textContent === '2' && !!arch().querySelector('.lijst') && !!d7.querySelector('#lijstBlok > .kopbalk'), namen7());
    arch().querySelector('.kopbalk').click(); await slaap(20);
    controle('Niet op de lijst dichtklappen: onthouden per telefoon', !arch().querySelector('.lijst') && w7.eval('KEUZES.nietOpLijstOpen.waarde()') === false);
    arch().querySelector('.kopbalk').click(); await slaap(20);
    const archNamen = [...arch().querySelectorAll('.item')].map((r) => naamVanRij(r) + ':' + r.querySelector('.hint').textContent).join();
    controle('Niet op de lijst uitgeklapt: nieuwste eerst, gekocht of van de lijst', zj(archNamen) === 'Hummus:gekocht 19 nov,Zonnebrand:van de lijst 10 nov', archNamen);
    controle('Niet op de lijst: grijs klokje voor "gekocht …", niet voor "van de lijst …"', [...arch().querySelectorAll('.item')].map((r) => !!r.querySelector('.hint .wicoon svg')).join() === 'true,false');
    { const iv = d7.getElementById('invoerTekst'); iv.value = 'zonne'; iv.dispatchEvent(new w7.Event('input')); await slaap(20);
      const r = [...d7.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === 'Zonnebrand');
      controle('zoeken: een artikel uit Niet op de lijst met "van de lijst 10 nov", niet gedempt', !!r && zj(r.querySelector('.hint').textContent) === 'van de lijst 10 nov' && !r.classList.contains('nietOpLijst'), r && r.textContent);
      iv.value = ''; iv.dispatchEvent(new w7.Event('input')); await slaap(20); }
    [...arch().querySelectorAll('.item')][0].querySelector('.rondje').click(); await slaap(20);
    controle('Niet op de lijst: + zet Hummus terug op de lijst, onder Eenmalig', namen7() === 'Hummus,Pesto' && [...arch().querySelectorAll('.item')].length === 1, namen7());
    [...d7.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Pesto').querySelector('.rondje').click();
    await rust(1800);
    { const wg = d7.getElementById('weggehaald');
      controle('Eenmalig: weghalen → bovenaan onder "Van de lijst gehaald", boven Niet op de lijst (niet nog eens erin)', namen7() === 'Hummus' && !!wg && /Pesto/.test(wg.textContent) && !/Pesto/.test(arch().textContent) && !!(wg.compareDocumentPosition(arch()) & 4), namen7()); }
    await slaap(1500);
    { /* Twee op dezelfde dag van de lijst: het laatste bovenaan in Niet op de lijst (op tijdstip, niet op naam). */
      w7.eval("weggehaaldLegen(); handelen([{ actie: 'nieuw', soort: 'artikel', id: 'aaa01', velden: { naam: 'Aardbeien', soort: 'eenmalig', op: '2026-11-20T08:00' } }, { actie: 'nieuw', soort: 'artikel', id: 'zzz01', velden: { naam: 'Zout', soort: 'eenmalig', op: '2026-11-20T08:00' } }]);" +
        "handelen([{ t: datumTekst(new Date()) + 'T00:01', actie: 'zet', soort: 'artikel', id: 'aaa01', veld: 'op', oud: '2026-11-20T08:00', nieuw: '' }, { t: datumTekst(new Date()) + 'T00:01', actie: 'zet', soort: 'artikel', id: 'aaa01', veld: 'weg', oud: '', nieuw: datumTekst(new Date()) }]);" +
        "handelen([{ t: datumTekst(new Date()) + 'T00:02', actie: 'zet', soort: 'artikel', id: 'zzz01', veld: 'op', oud: '2026-11-20T08:00', nieuw: '' }, { t: datumTekst(new Date()) + 'T00:02', actie: 'zet', soort: 'artikel', id: 'zzz01', veld: 'weg', oud: '', nieuw: datumTekst(new Date()) }]);"); await slaap(30);
      const alle = [...arch().querySelectorAll('.item')].map(naamVanRij); const volg = alle.filter((n) => n === 'Zout' || n === 'Aardbeien').join();
      controle('Niet op de lijst: op dezelfde dag het laatst weggehaalde bovenaan (Zout na Aardbeien)', volg === 'Zout,Aardbeien', volg); }
    const t7 = R(od7.bestanden['thuis.json'].tekst);
    const vandaag = new Date(); const dstr7 = vandaag.getFullYear() + '-' + String(vandaag.getMonth() + 1).padStart(2, '0') + '-' + String(vandaag.getDate()).padStart(2, '0');
    controle('Niet op de lijst: "weg" met de datum van vandaag in het bestand', new RegExp('^artikel;Pesto;soort=eenmalig;(afu=[^;]*;)?weg=' + dstr7 + ';wegtijd=' + dstr7 + 'T\\d\\d:\\d\\d$', 'm').test(t7), t7);
    d7.getElementById('tab-instellingen').click(); await slaap(50);
    const ak = d7.getElementById('nietOpLijstBewaren');
    controle('instelling Niet op de lijst: keuzeveld met "1 jaar" (standaard)', ak.classList.contains('mveld') && ak.textContent === '1 jaar', ak.textContent);
    ak.click(); await slaap(20);
    const opties = [...d7.querySelectorAll('#keuze .optie')];
    controle('instelling Niet op de lijst: paneel met de vraag voluit en 1 week, 1 maand, 3 maanden, 6 maanden, 1 jaar (gekozen)', /Niet op de lijst: verwijderen als niet gekocht in/.test(d7.getElementById('keuze').textContent) && opties.map((b) => b.textContent + (b.classList.contains('actief') ? '*' : '')).join() === '1 week,1 maand,3 maanden,6 maanden,1 jaar*', opties.map((b) => b.textContent).join());
    opties[2].click(); await rust(2500);
    controle('instelling Niet op de lijst: 3 mnd in het bestand', /^instelling;nietOpLijst;bewaren=3m$/m.test(R(od7.bestanden['thuis.json'].tekst)), R(od7.bestanden['thuis.json'].tekst));
  }

  /* 5i. Aantal: het icoon doet wat de naam doet (Artikel bewerken); "2×" achter de naam, ook in de winkel. */
  if (deel('5i artikelen: Aantal: het icoon opent het artikel, zoals de naam; "2×" achter de naam, ook in de winkel')) {
    const od8 = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=2026-11-20T10:00\nartikel;Koek;ligt=Plus;op=2026-11-20T10:00\n');
    const w8 = await start(od8);
    await rust(800);
    const d8 = w8.document;
    const rijVan = (n) => () => [...d8.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === n);
    const melk = rijVan('Melk'), koek = rijVan('Koek');
    /* Een tik op het icoon = een tik op de naam (Artikel bewerken); aantal en hoeveelheid wijzig je daar. */
    for (const f of ['L', 'W', 'E']) {
      w8.eval("scherm.filter = '" + f + "'; tekenArtikelen()"); await slaap(20);
      const r = f === 'E' ? koek() : melk();
      r.querySelector('.icoon').click(); await slaap(20);
      controle('aantal: een tik op het icoon doet hetzelfde als op de naam (Artikel bewerken van dit artikel; geen teller) (' + f + ')', !d8.querySelector('.teller') &&
        !d8.getElementById('artikelScherm').hidden && w8.eval('artikelBewerk.id') === r.dataset.id && r.querySelector('.icoon').tagName === 'SPAN' &&
        r.querySelector('.icoon').getAttribute('aria-label') === (f === 'E' ? 'Eenmalig' : 'Wekelijks'));
      d8.getElementById('artikelDicht').click(); await slaap(20);
    }
    controle('aantal: bij 1 geen "×"', !koek().querySelector('.aantal'));
    koek().querySelector('.tekst').click(); await slaap(20);
    d8.querySelector('#artikelAantal .meer').click(); d8.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('aantal: + in Artikel bewerken maakt er 2× van', koek().querySelector('.aantal').textContent === '2×');
    koek().querySelector('.aantal').click(); await slaap(20);
    controle('aantal: tik op "2×" opent het artikel', !d8.getElementById('artikelScherm').hidden);
    d8.getElementById('artikelDicht').click(); await slaap(20);
    await rust(2500);
    controle('aantal: in het bestand', /^artikel;Koek;soort=eenmalig;aantal=2;/m.test(R(od8.bestanden['thuis.json'].tekst)), R(od8.bestanden['thuis.json'].tekst));
    d8.getElementById('tab-boodschappen').click(); await slaap(50);
    const wrij = [...d8.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Koek');
    controle('aantal: in de winkel "2×" achter de naam', !!wrij && wrij.querySelector('.aantal').textContent === '2×');
  }

  /* 5j. Notitie: in het bewerkscherm, paars onder de winkels, blijft staan; HTML blijft tekst. */
  if (deel('5j artikelen: Notitie: in het bewerkscherm, paars onder de winkels, blijft staan; HTML blijft tekst')) {
    const od9 = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=2026-11-20T10:00\n');
    const w9 = await start(od9);
    await rust(800);
    const d9 = w9.document;
    const melk = () => [...d9.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
    melk().querySelector('.tekst').click(); await slaap(20);
    const nt = d9.getElementById('artikelNotitie');
    controle('notitie: leeg, onder Naam, Deze keer en Normaal (aantal en hoeveelheid)', !!nt && nt.value === '' && (() => { const v = nt.closest('.veld'); const nm = v.previousElementSibling, dk = nm && nm.previousElementSibling, n = dk && dk.previousElementSibling; return !!nm && !!nm.querySelector('#artikelHoeveel') && !!nm.querySelector('#artikelAantal') && dk.id === 'artikelDezeKeer' && !dk.hidden && !!n.querySelector('#artikelNaam'); })());
    nt.value = '  halfvol <b>x</b> '; nt.dispatchEvent(new w9.Event('input'));
    d9.getElementById('artikelOpslaan').click(); await slaap(50);
    const r = melk();
    controle('notitie: onder de naam, alleen platte tekst (HTML eruit)', r.querySelector('.tekstknop').nextElementSibling === r.querySelector('.notitie') && r.querySelector('.notitie').textContent === 'halfvol x' && !r.querySelector('.notitie b'), r.querySelector('.notitie').textContent);
    await rust(2500);
    controle('notitie: in het bestand, opgeschoond', /^artikel;Melk;soort=wekelijks;notitie=halfvol x;/m.test(R(od9.bestanden['thuis.json'].tekst)), R(od9.bestanden['thuis.json'].tekst));
    d9.getElementById('tab-boodschappen').click(); await slaap(50);
    const wr = [...d9.querySelectorAll('#winkelLijst .wrij')].find((x) => x.querySelector('.nm').firstChild.textContent === 'Melk');
    controle('notitie: ook in de winkel onder de naam', !!wr && wr.querySelector('.notitie').textContent === 'halfvol x');
    wr.querySelector('.vink').click(); await rust(2500);
    controle('notitie: blijft staan na het kopen', /^artikel;Melk;soort=wekelijks;notitie=halfvol/m.test(R(od9.bestanden['thuis.json'].tekst)));
  }

  /* 5k. Toestand bovenaan Instellingen en het logboek. */
  if (deel('5k instellingen: Toestand bovenaan Instellingen en het logboek.')) {
    const odA = onedrive('artikel;Melk\n');
    const wA = await start(odA);
    await slaap(900);
    const dA = wA.document;
    dA.getElementById('tab-instellingen').click(); await slaap(50);
    controle('toestand: Bijgewerkt om hh:mm, knop Nu synchroniseren', dA.getElementById('syncWoord').textContent === 'Bijgewerkt' && /^om \d{2}:\d{2}$/.test(dA.getElementById('syncSub').textContent) && dA.getElementById('btnSyncNu').textContent === 'Nu synchroniseren',
      dA.getElementById('syncWoord').textContent + ' / ' + dA.getElementById('syncSub').textContent);
    wA.eval("sync.offline = true; wachtrij.push({}, {}, {}); tekenWolk();"); await slaap(50);
    controle('toestand: Offline in oranje met wachtende wijzigingen', dA.getElementById('syncWoord').textContent === 'Offline' && /^3 wijzigingen wachten · laatst bijgewerkt \d{2}:\d{2}$/.test(dA.getElementById('syncSub').textContent) && dA.getElementById('syncToestand').classList.contains('warn'),
      dA.getElementById('syncSub').textContent);
    wA.eval("wachtrij.length = 0; sync.offline = false; sync.aanmelden = true; tekenWolk();"); await slaap(50);
    controle('toestand: opnieuw aanmelden wordt de knop', dA.getElementById('btnSyncNu').textContent === 'Opnieuw aanmelden');
    wA.eval("sync.aanmelden = false; tekenWolk();");
    await wA.eval("logboek(['Eerste regel', 'Tweede <b>regel</b>'])");
    dA.getElementById('tab-artikelen').click(); dA.getElementById('tab-instellingen').click(); await slaap(50);
    controle('logboek: aantal bij de regel onder Gegevens', dA.getElementById('logboekAantal').textContent === '2');
    dA.getElementById('naarLogboek').click(); await slaap(50);
    const regels = [...dA.querySelectorAll('#backupScherm .logregel')];
    controle('logboek: nieuwste eerst, met "vandaag hh:mm", als tekst', regels.length === 2 && /Tweede <b>regel<\/b>$/.test(regels[0].textContent) && !regels[0].querySelector('b') && /^vandaag \d{2}:\d{2}/.test(regels[0].querySelector('.tijd').textContent),
      regels.map((r) => r.textContent).join(' | '));
    dA.querySelector('#backupScherm .terug').click(); await slaap(50);
  }

  /* 5l. Link: apart veld; zonder https:// wordt het aangevuld; onveilig geweigerd; tikken opent apart. */
  if (deel('5l artikelen: Link: apart veld; zonder https:// wordt het aangevuld; onveilig geweigerd; tikken opent apart')) {
    const odB = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;notitie=halfvol;ligt=Plus;op=2026-11-20T10:00\n');
    const wB = await start(odB);
    await rust(800);
    const dB = wB.document;
    const geopend = [];
    wB.open = (url, doel, opties) => { geopend.push([url, doel, opties].join(' ')); return null; };
    const melk = () => [...dB.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
    melk().querySelector('.tekst').click(); await slaap(20);
    const ln = dB.getElementById('artikelLink');
    controle('link: veld onder Te koop bij, plaatshouder "Link of zoekwoorden"', !!ln && ln.placeholder === 'Link of zoekwoorden' && !!ln.closest('.veld').previousElementSibling.querySelector('#plekken'));
    ln.value = 'http://ah.nl'; ln.dispatchEvent(new wB.Event('input'));
    dB.getElementById('artikelOpslaan').click(); await slaap(20);
    controle('link: onveilig geweigerd met melding, scherm blijft open', !dB.getElementById('artikelScherm').hidden && /Alleen links met https:\/\/ zijn toegestaan/.test((dB.getElementById('m-fout') || {}).textContent || ''));
    ln.value = 'www.ah.nl/melk'; ln.dispatchEvent(new wB.Event('input'));
    dB.getElementById('artikelOpslaan').click(); await slaap(50);
    const nr = melk().querySelector('.notitie');
    const regels = (el) => [...el.children].map((c) => [...c.childNodes].map((x) => x.textContent).join('+')).join(' / ');
    controle('link: nooit in een lijst (alleen de notitie); melding weg', !!nr && regels(nr) === 'halfvol' && !nr.querySelector('.link') && !dB.getElementById('m-fout'), nr && nr.textContent);
    wB.eval('veegActies')(melk()).links(); await slaap(30);
    const lv = dB.querySelector('#keuze .notitievol');
    controle('link: in het paneel van het artikel (vegen), aangevuld met https://, getoond als "ah.nl" met het extern-icoon', !!lv && !!lv.querySelector('.link') && lv.querySelector('.link').textContent === 'ah.nl', lv && lv.textContent);
    lv.querySelector('.link').click(); await slaap(20);
    controle('link: tikken opent in een nieuw tabblad zonder verwijzer, het paneel blijft', geopend[0] === 'https://www.ah.nl/melk _blank noopener,noreferrer' && !!dB.getElementById('keuze'), geopend.join());
    dB.querySelector('#keuze .kruis').click(); await slaap(20);
    await rust(2500);
    controle('link: in het bestand', /^artikel;Melk;soort=wekelijks;notitie=halfvol;link=https:\/\/www\.ah\.nl\/melk;/m.test(R(odB.bestanden['thuis.json'].tekst)), R(odB.bestanden['thuis.json'].tekst));
    dB.getElementById('tab-boodschappen').click(); await slaap(50);
    const wr = [...dB.querySelectorAll('#winkelLijst .wrij')].find((x) => x.querySelector('.nm').firstChild.textContent === 'Melk');
    controle('Boodschappen: notitie zonder tags en link (ruimte)', !wr.querySelector('.link') && !wr.querySelector('.ntags') && wr.querySelector('.notitie').textContent === 'halfvol');
    wr.querySelector('.vink').dispatchEvent(new wB.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await slaap(20);
    dB.querySelector('#keuze .link').click(); await slaap(20);
    controle('link: in het notitiepaneel opent tikken de link en vinkt niet af', geopend.length === 2 && !wr.classList.contains('gedaan') && !dB.querySelector('#winkelLijst .wrij.gedaan'));
    dB.querySelector('#keuze .kruis').click(); await slaap(20);
    /* Zoekwoorden in plaats van een link */
    dB.getElementById('tab-artikelen').click(); await slaap(30);
    melk().querySelector('.tekst').click(); await slaap(20);
    dB.getElementById('artikelLink').value = 'melk  halfvol 1l'; dB.getElementById('artikelLink').dispatchEvent(new wB.Event('input'));
    dB.getElementById('artikelOpslaan').click(); await slaap(50);
    wB.eval('veegActies')(melk()).links(); await slaap(30);
    const zl = dB.querySelector('#keuze .notitievol .link');
    controle('zoekwoorden: getoond tussen aanhalingstekens (paneel)', !!zl && zl.textContent === '"melk halfvol 1l"' && !!zl.querySelector('svg'), zl && zl.textContent);
    zl.click(); await slaap(20);
    dB.querySelector('#keuze .kruis').click(); await slaap(20);
    controle('zoekwoorden: tik opent Google met de zoekopdracht', geopend[2] === 'https://www.google.com/search?q=melk+halfvol+1l _blank noopener,noreferrer', geopend.join());
    melk().querySelector('.tekst').click(); await slaap(20);
    controle('zoekwoorden: in het bewerkveld weer als woorden', dB.getElementById('artikelLink').value === 'melk halfvol 1l');
    dB.getElementById('artikelDicht').click(); await slaap(20);
    controle('zoekwoorden: ongewijzigd sluiten vraagt niets', dB.getElementById('artikelScherm').hidden && !dB.getElementById('keuze'));
    await rust(2500);
    controle('zoekwoorden: in het bestand een gewone https-link', /^artikel;Melk;[^\n]*link=https:\/\/www\.google\.com\/search\?q=melk\+halfvol\+1l/m.test(R(odB.bestanden['thuis.json'].tekst)), R(odB.bestanden['thuis.json'].tekst));
  }

  /* 5m. Doen: toevoegen, groepen, afronden (herhalend schuift door), bewerken met periode en herhalen. */
  if (deel('5m doen: toevoegen, groepen, afronden (herhalend schuift door), bewerken met period')) {
    const odC = onedrive('');
    const wC = await start(odC);
    await rust(800);
    const dC = wC.document;
    wC.eval("doen.filter = 'alles'");
    dC.getElementById('tab-doen').click(); await slaap(50);
    controle('doen: invoer onderaan "Actie", leeg scherm "Geen acties"', !dC.getElementById('balk-doen').hidden && dC.getElementById('doenTekst').placeholder === 'Actie' && /Geen acties/.test(dC.getElementById('doenLijst').textContent));
    for (const n of ['Vuilnis buiten zetten', 'Lamp vervangen']) { dC.getElementById('doenTekst').value = n; dC.getElementById('doenPlus').click(); await slaap(30); }
    const groepen = () => [...dC.querySelectorAll('#doenLijst .kopbalk')].map((k) => k.textContent.replace(/\s+/g, ' ').trim()).join('|');
    const rijC = (n) => [...dC.querySelectorAll('#doenLijst .actierij')].find((r) => r.querySelector('.nm').textContent === n);
    const laat = (n) => !!rijC(n) && !!rijC(n).querySelector('.wanneer.laat');
    controle('doen: nieuwe acties in Alles, onder de kop "Acties" met het aantal, zonder datum', /^Acties2?$/.test(groepen()) && dC.querySelectorAll('#doenLijst .actierij').length === 2 && !rijC('Lamp vervangen').querySelector('.wanneer'), groepen());
    rijC('Vuilnis buiten zetten').querySelector('.tekst').click(); await slaap(30);
    controle('doen: bewerkscherm met Actie, Notitie, Link, Wanneer (niets gekozen, Herh. uit en vaag), geen Herhalen', !dC.getElementById('actieScherm').hidden && dC.getElementById('actieNaam').value === 'Vuilnis buiten zetten'
      && [...dC.querySelectorAll('#wanneerSoort button')].map((b) => b.textContent).join() === 'Dag,Wk,Mnd,Kw.,Jr,Herh.' && !dC.querySelector('#wanneerSoort [aria-pressed="true"]') && dC.getElementById('herhaalAan').disabled && dC.getElementById('herhaalVeld').hidden);
    const namen = [...dC.querySelectorAll('#wanneerSoort button')].map((b) => b.getAttribute('aria-label') || b.textContent);
    controle('Wanneer: de naam van elke knop begint met wat er staat (Wk, week; Kw., kwartaal)', [...dC.querySelectorAll('#wanneerSoort button')]
      .every((b, i) => namen[i].startsWith(b.textContent)), namen.join(' | '));
    [...dC.querySelectorAll('#wanneerSoort button')][0].click(); await slaap(10);
    controle('doen: Dag gekozen: Herh. te kiezen, Herhalen nog niet in beeld', !dC.getElementById('herhaalAan').disabled && dC.getElementById('herhaalAan').getAttribute('aria-checked') === 'false' && dC.getElementById('herhaalVeld').hidden);
    dC.getElementById('herhaalAan').click(); await slaap(10);
    const vandaag = wC.eval('datumTekst(new Date())');
    controle('doen: Dag begint bij vandaag; Herh. aan: Herhalen met Wk/Mnd/Kw./½ jr/Jr, elke week gekozen', !dC.getElementById('herhaalVeld').hidden && [...dC.querySelectorAll('#herhaalSoort button')].map((b) => b.textContent).join() === 'Wk,Mnd,Kw.,½ jr,Jr' && dC.querySelector('#herhaalSoort [aria-pressed="true"]').textContent === 'Wk' && dC.getElementById('herhaalAan').getAttribute('aria-checked') === 'true'
      && /^vandaag, [a-z]{2} \d{1,2} [a-z]{3}$/.test(dC.querySelector('.blader label').textContent), dC.querySelector('.blader label').textContent); // korte maand
    dC.querySelector('.blader button[aria-label="Eerder"]').click(); await slaap(10);
    dC.getElementById('actieOpslaan').click(); await slaap(50);
    const gisteren = wC.eval("verschuif(datumTekst(new Date()), -1, 'dag')");
    controle('doen: gisteren is te laat (rood, bovenaan), met herhaalteken', laat('Vuilnis buiten zetten') && dC.querySelector('#doenLijst .actierij .nm').textContent === 'Vuilnis buiten zetten' && /Wk$/.test(rijC('Vuilnis buiten zetten').querySelector('.wanneer').textContent), groepen());
    const w0 = wC.eval('wachtrij.length'), h0 = wC.eval('model.afgerond.size');
    rijC('Vuilnis buiten zetten').querySelector('.rondje').click(); await slaap(50);
    const volgende = wC.eval("volgendeKeer('" + gisteren + "', 'week', datumTekst(new Date()))");
    controle('doen: herhalend afronden: eerst 1,5 s grijs op zijn plek, geen melding, nog niets verstuurd', rijC('Vuilnis buiten zetten').classList.contains('vertrekt') && laat('Vuilnis buiten zetten') && !dC.querySelector('#meldingen .melding') && wC.eval('wachtrij.length') === w0, groepen());
    rijC('Vuilnis buiten zetten').querySelector('.rondje').click(); await slaap(30);
    controle('doen: terugtikken binnen 1,5 s: niets gebeurd (geen Afgerond-regel, niets in de wachtrij)', !rijC('Vuilnis buiten zetten').classList.contains('vertrekt') && laat('Vuilnis buiten zetten') && wC.eval('wachtrij.length') === w0 && wC.eval('model.afgerond.size') === h0);
    rijC('Vuilnis buiten zetten').querySelector('.rondje').click(); await slaap(1700);
    controle('doen: na 1,5 s schuift hij door naar de volgende keer', !!rijC('Vuilnis buiten zetten') && !rijC('Vuilnis buiten zetten').classList.contains('vertrekt') && !laat('Vuilnis buiten zetten') && !dC.querySelector('#meldingen .melding'), groepen());
    await rust(2500);
    controle('doen: in het bestand de volgende keer en wanneer (niet wie)', new RegExp('^actie;Vuilnis buiten zetten;datum=' + volgende + ';herhaal=week;klaar=[^;]+$', 'm').test(R(odC.bestanden['thuis.json'].tekst)), R(odC.bestanden['thuis.json'].tekst));
    rijC('Lamp vervangen').querySelector('.rondje').click(); await slaap(30);
    controle('doen: gewoon afronden blijft eerst grijs staan', rijC('Lamp vervangen').classList.contains('vertrekt'));
    await slaap(1700); await rust(1800);
    controle('doen: daarna onder "Gedaan" (ingeklapt; ook de kopie van Vuilnis)', /Gedaan2$/.test(groepen()) && !rijC('Lamp vervangen'), groepen());
    dC.querySelector('#gedaan .kopbalk').click(); await slaap(20);
    controle('doen: Gedaan uitgeklapt toont wanneer, niet wie', /^gedaan (vandaag( \d+ [a-z]+)?|gisteren( \d+ [a-z]+)?|[a-z]{2} \d+ [a-z]+)$/.test(rijC('Lamp vervangen').querySelector('.wanneer').textContent), rijC('Lamp vervangen').textContent);
    rijC('Lamp vervangen').querySelector('.rondje').click(); await slaap(30);
    controle('doen: heropenen zet hem terug in de lijst (zonder datum)', !!rijC('Lamp vervangen') && !rijC('Lamp vervangen').classList.contains('afgerond') && /Gedaan1$/.test(groepen()), groepen());
    rijC('Lamp vervangen').querySelector('.tekst').click(); await slaap(20);
    dC.getElementById('actieLink').value = 'http://ah.nl'; dC.getElementById('actieLink').dispatchEvent(new wC.Event('input'));
    dC.getElementById('actieOpslaan').click(); await slaap(20);
    controle('doen: onveilige link geweigerd', !dC.getElementById('actieScherm').hidden && !!dC.getElementById('m-fout'));
    dC.getElementById('actieDicht').click(); await slaap(20);
    [...dC.getElementById('keuze').querySelectorAll('.knop')][0].click(); await slaap(20);
    controle('doen: sluiten met wijzigingen vraagt; Weggooien sluit', dC.getElementById('actieScherm').hidden);
    const links = dC.getElementById('doenLinks'), vak = dC.getElementById('doenTekst');
    controle('balk links: in rust een vergrootglas; tik = gaan typen', links.getAttribute('aria-label') === 'Zoeken' && (links.click(), dC.activeElement === vak) && links.getAttribute('aria-label') === 'Annuleren');
    vak.value = 'lamp'; vak.dispatchEvent(new wC.Event('input')); await slaap(20);
    controle('balk links: typen filtert', [...dC.querySelectorAll('#doenLijst .actierij')].length === 1);
    links.click(); await slaap(20);
    controle('balk links: de pijl maakt leeg, sluit het toetsenbord en toont alles weer', vak.value === '' && dC.activeElement !== vak && links.getAttribute('aria-label') === 'Zoeken' && [...dC.querySelectorAll('#doenLijst .actierij')].length === 3); // 2 open + de kopie in Gedaan (open geklapt)
  }

  /* 5z67c. Dagbackup: ná het schrijven (niets tussen lezen en schrijven), in de submap backups, met de tekst van
     ervoor; daarna opruimen. Mislukt: een uur niet opnieuw, en dan met de tekst van de eerste poging. */
  if (deel('5z67c sync: Dagbackup: na het schrijven, in backups, met de tekst van ervoor; mislukt: een uur niet opnieuw')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(800);
    od.verzoeken.length = 0;
    await typ(w, 'Brood'); await plus(w); await slaap(2600); await rust(3000); await slaap(50);
    const v = od.verzoeken.slice();
    const bk = v.findIndex((x) => /^PUT .*MAP:\/backups\/thuis_backup_/.test(x)), put = v.findIndex((x) => /^PUT .*items\/id-thuis\.json\/content/.test(x));
    const lijst = v.findIndex((x, i) => i > bk && /GET .*children/.test(x)), bkNaam = Object.keys(od.bestanden).find((n) => /^backups\/thuis_backup_/.test(n));
    const inhoud = bkNaam ? R(od.bestanden[bkNaam].tekst) : '';
    controle('dagbackup: eerst thuis.json schrijven, dan de backup (in de submap backups, met de tekst van vóór het schrijven), dan opruimen',
      put >= 0 && put < bk && bk < lijst && /Melk/.test(inhoud) && !/Brood/.test(inhoud), v.join(' | ') + ' / ' + inhoud);
    const od2 = onedrive('artikel;Melk\n');
    od2.backupFout = 507;
    const w2 = await start(od2); await rust(800);
    await typ(w2, 'Brood'); await plus(w2); await slaap(2600); await rust(3000);
    await typ(w2, 'Kaas'); await plus(w2); await slaap(2600); await rust(3000);
    const pogingen = od2.verzoeken.filter((x) => /^PUT .*thuis_backup_/.test(x)).length;
    controle('dagbackup mislukt (OneDrive vol): de volgende schrijfronde probeert het niet meteen opnieuw', pogingen === 1 && /Kaas/.test(od2.bestanden['thuis.json'].tekst), pogingen);
    /* Een uur later: opnieuw, met de tekst van de eerste poging (alleen Melk), niet die van nu. */
    od2.backupFout = 0; w2.eval('backupStand.mislukt = 1');
    await typ(w2, 'Thee'); await plus(w2); await slaap(2600); await rust(3000); await slaap(50);
    const n2 = Object.keys(od2.bestanden).find((n) => /^backups\/thuis_backup_/.test(n)), t2 = n2 ? R(od2.bestanden[n2].tekst) : '';
    controle('dagbackup na een mislukte poging: met de tekst van vóór het eerste schrijven van die dag', /Melk/.test(t2) && !/Brood|Kaas/.test(t2), t2 || 'geen backup');
    /* Terugzetten: de dagbackups uit de submap, de extra (van vóór terugzetten) uit de gedeelde map. */
    od2.zet('thuis_voor_terugzetten.json', od2.bestanden['thuis.json'].tekst);
    const bl = await w2.eval('backupLijst()');
    controle('backups terugzetten: de lijst toont de dagbackup uit de submap backups en de extra uit de gedeelde map',
      bl.dag.length === 1 && /^thuis_backup_\d{8}\.json$/.test(bl.dag[0].naam) && bl.extra.length === 1, JSON.stringify(bl));
  }
  /* 5z67d. Terugzetten wacht op het slot tussen vensters (synchroniseert een ander venster, dan eerst daarop wachten). */
  if (deel('5z67d sync: Terugzetten wacht op het slot tussen vensters (synchroniseert een ander venster, dan eerst daarop wachten)')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(800);
    let vrij; const bezet = new Promise((r) => { vrij = r; });
    Object.defineProperty(w.navigator, 'locks', { configurable: true, value: { request: (naam, a, b) => { const fn = typeof a === 'function' ? a : b, opt = typeof a === 'function' ? {} : a; return opt.ifAvailable ? fn(null) : bezet.then(() => fn({ name: naam })); } } });
    const voor = od.puts;
    const p = w.eval("terugzetten(kopie.tekst.replace('Melk', 'Karnemelk'), false, false)");
    await slaap(300);
    controle('terugzetten: een ander venster heeft het slot → nog niets geschreven', od.puts === voor, od.puts - voor);
    vrij(); const ok = await p; await rust(2000);
    controle('terugzetten: slot vrij → daarna teruggezet', ok === true && od.puts === voor + 1 && /Karnemelk/.test(od.bestanden['thuis.json'].tekst), String(ok) + ' ' + (od.puts - voor));
  }
  /* 5z67e. Opslaan na een ronde mislukt: het noodpad slaat de wachtrij samenvoegend op (een tik van een ander venster blijft). */
  if (deel('5z67e sync: Noodpad na een ronde: wachtrij samenvoegend')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(800);
    w.eval(`kvNaRonde = async () => {
      const d = await db();
      await new Promise((r) => { const t = d.transaction('kv', 'readwrite'), st = t.objectStore('kv');
        st.put([{ actie: 'nieuw', soort: 'artikel', id: 'and01', velden: { naam: 'Anders' }, hid: 'andr01', t: '2026-11-30T10:00' }], 'wachtrij'); st.put('anderVenster', 'stand'); t.oncomplete = r; });
      throw new Error('transactie mislukt');
    }`);
    await typ(w, 'Brood'); await plus(w); await slaap(2600); await rust(3000);
    const opgeslagen = await w.eval("kvLees('wachtrij')");
    const tk = od.bestanden['thuis.json'].tekst;
    controle('noodpad: de tik van het andere venster gaat niet verloren (opgeslagen of al verstuurd)', /Brood/.test(tk) && (/Anders/.test(tk) || (Array.isArray(opgeslagen) && opgeslagen.some((h) => h.hid === 'andr01'))), JSON.stringify(opgeslagen) + ' ' + /Anders/.test(tk));
    controle('noodpad: de kopie op de telefoon is die van het laatst geschreven bestand', w.eval('kopie.eTag') === od.bestanden['thuis.json'].eTag, w.eval('kopie.eTag') + ' ' + od.bestanden['thuis.json'].eTag);
  }
  /* 5n2. Taglijst blijft staan als het scherm vanzelf verschuift (lijst korter door "#"), sluit bij zelf scrollen. */
  if (deel('5n2 app: Taglijst: blijft bij vanzelf verschuiven, sluit bij zelf scrollen')) {
    const od = onedrive('actie;Afzuigkap;notitie=#Ronnie\nactie;Bellen;notitie=#Ronnie\nactie;Gras\n');
    const w = await start(od); await rust(800); const d = w.document;
    d.getElementById('tab-doen').click(); await slaap(50);
    const vak = d.getElementById('doenTekst'), lijst = d.getElementById('tagLijst'), midden = d.getElementById('midden');
    vak.focus(); vak.value = '#'; vak.dispatchEvent(new w.Event('input')); await slaap(30);
    controle('taglijst: "#" in Doen toont de tags', !lijst.hidden && /Ronnie/.test(lijst.textContent), lijst.textContent);
    midden.dispatchEvent(new w.Event('scroll')); await slaap(20);
    controle('taglijst: het scherm verschuift vanzelf (lijst korter) → het lijstje blijft', !lijst.hidden);
    midden.dispatchEvent(new w.Event('touchmove', { bubbles: true })); midden.dispatchEvent(new w.Event('scroll')); await slaap(20);
    controle('taglijst: zelf scrollen (vinger) → het lijstje sluit', lijst.hidden);
    vak.value = '#R'; vak.dispatchEvent(new w.Event('input')); await slaap(30);
    lijst.dispatchEvent(new w.Event('touchmove', { bubbles: true })); midden.dispatchEvent(new w.Event('scroll')); await slaap(20);
    controle('taglijst: scrollen in het lijstje zelf sluit het niet', !lijst.hidden);
  }
  /* 5n. Tags: # in een zoekvak toont de tags; kiezen zoekt op de tag; # voegt niets toe. Winkel met notitie en link. */
  if (deel('5n app: Tags: # in een zoekvak toont de tags; kiezen zoekt op de tag; # voegt niets toe. Winkel met notitie en link')) {
    const odD = onedrive('winkel;Gamma\nwinkel;Plus\nartikel;Kaarsen;notitie=voor #kerst;op=2026-11-20T10:00\nartikel;Lampjes #kerst;notitie=#buiten;op=2026-11-20T10:00\nartikel;Melk;op=2026-11-20T10:00\n');
    const wD = await start(odD);
    await rust(800);
    const dD = wD.document;
    const vak = dD.getElementById('invoerTekst');
    vak.focus(); vak.value = '#'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    const opties = () => [...dD.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.textContent).join(',');
    controle('tags: # toont de tags uit de notities (niet uit namen), met aantal', !dD.getElementById('tagLijst').hidden && opties() === '#buiten1,#kerst1', opties());
    vak.value = '#k'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('tags: verder typen filtert', opties() === '#kerst1', opties());
    vak.value = '#ers'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('tags: ook midden in de tag ("#ers" vindt #kerst)', !dD.getElementById('tagLijst').hidden && opties() === '#kerst1', opties());
    vak.value = '#t'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('tags: "#t": midden in #buiten en #kerst, op naam', !dD.getElementById('tagLijst').hidden && opties() === '#buiten1,#kerst1', opties());
    vak.value = ' # k'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('tags: ook met een spatie ervoor en na de # (" # k")', !dD.getElementById('tagLijst').hidden && opties() === '#kerst1', opties());
    vak.value = '#k'; vak.dispatchEvent(new wD.Event('input')); await slaap(20);
    dD.querySelector('#tagLijst .tagoptie').click(); await slaap(20);
    controle('tags: kiezen zet #kerst in het vak, sluit de lijst, toont alleen wat de tag heeft', vak.value === '#kerst' && dD.getElementById('tagLijst').hidden
      && namenInLijst(wD).join() === 'Kaarsen' && dD.querySelector('#lijst .notitie .tag').textContent === '#kerst', namenInLijst(wD).join());
    const voor = R(odD.bestanden['thuis.json'].tekst);
    dD.getElementById('invoerPlus').click(); await rust(1800);
    controle('tags: + met een # vooraan maakt geen artikel', !/^artikel;#kerst/m.test(R(odD.bestanden['thuis.json'].tekst)) && !wD.eval("artikelen.some((a) => a.naam === '#kerst')"));
    vak.value = ''; vak.dispatchEvent(new wD.Event('input')); vak.blur();
    dD.getElementById('tab-winkels').click(); await slaap(50);
    [...dD.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma')).click(); await slaap(30);
    dD.querySelector('#winkelDetail .bewerk').click(); await slaap(20);
    const k = dD.getElementById('keuze');
    controle('winkel bewerken: Naam, Notitie en Link', !!k.querySelector('#bewerkNotitie') && k.querySelector('#bewerkLink').placeholder === 'Link of zoekwoorden');
    k.querySelector('#bewerkLink').value = 'http://gamma.nl'; k.querySelector('.knop').click(); await slaap(20);
    controle('winkel bewerken: onveilige link geweigerd, paneel blijft', !!dD.getElementById('keuze') && !!dD.querySelector('#keuze .paneelmeldingen .melding') && /https:\/\//.test(dD.querySelector('#keuze .paneelmeldingen').textContent));
    { const e = new wD.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }); k.querySelector('#bewerkNotitie').dispatchEvent(e);
      controle('winkel bewerken: Enter in Notitie = nieuwe regel, paneel blijft', !e.defaultPrevented && !!dD.getElementById('keuze') && k.querySelector('#bewerkNotitie').getAttribute('enterkeyhint') === 'enter'); }
    k.querySelector('#bewerkNotitie').value = 'za tot 17:00 #klussen'; k.querySelector('#bewerkLink').value = 'gamma.nl/openingstijden'; k.querySelector('.knop').click(); await slaap(30);
    dD.querySelector('#winkelDetail .terug').click(); await slaap(30);
    const gr = [...dD.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma'));
    const rg = (el) => [...el.children].map((c) => [...c.childNodes].map((x) => x.textContent).join('+')).join(' / ');
    controle('winkel in de lijst: notitie, daaronder de tags; van de link alleen het icoontje achter de naam', !!gr.querySelector('.notitie') && rg(gr.querySelector('.notitie')) === 'za tot 17:00 / #klussen' && !!gr.querySelector('.naamknop .heeftlink') && !gr.querySelector('.link'), gr && rg(gr.querySelector('.notitie')));
    const wv = dD.getElementById('winkelsTekst');
    wv.focus(); wv.value = '#kl'; wv.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('winkels: zoeken op een tag', [...dD.querySelectorAll('#winkelsOverzicht .winkelrij .nm')].map((x) => x.firstChild.textContent).join() === 'Gamma' && opties() === '#klussen1', opties());
    wv.blur();
    await rust(2500);
    controle('winkel: notitie en link in het bestand', /^winkel;Gamma;notitie=za tot 17:00 #klussen;link=https:\/\/gamma\.nl\/openingstijden$/m.test(R(odD.bestanden['thuis.json'].tekst)), R(odD.bestanden['thuis.json'].tekst));
    dD.getElementById('tab-artikelen').click(); await slaap(30);
    [...dD.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Melk')).querySelector('.tekst').click(); await slaap(30);
    
    const nt = dD.getElementById('artikelNotitie');
    nt.focus(); nt.value = 'halfvol #'; nt.setSelectionRange(9, 9); nt.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('notitie: # toont de tags van artikelen (niet die van winkels)', !dD.getElementById('tagLijst').hidden && opties() === '#buiten1,#kerst1', opties());
    nt.value = 'halfvol #ke en vers'; nt.setSelectionRange(11, 11); nt.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('notitie: woord vóór de cursor filtert', opties() === '#kerst1', opties());
    dD.querySelector('#tagLijst .tagoptie').click(); await slaap(20);
    controle('notitie: kiezen maakt het woord af met een spatie, cursor erachter, vak blijft actief', nt.value === 'halfvol #kerst en vers' && nt.selectionStart === 15 && dD.activeElement === nt && dD.getElementById('tagLijst').hidden, JSON.stringify(nt.value) + nt.selectionStart);
    nt.value = 'halfvol'; nt.setSelectionRange(7, 7); nt.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('notitie: zonder # geen lijst', dD.getElementById('tagLijst').hidden);
    /* Meer regels: Enter = nieuwe regel (geen opslaan/blur), regels blijven, lege regels opgeschoond. */
    const enter = new wD.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }); nt.dispatchEvent(enter);
    controle('notitie: Enter maakt een nieuwe regel (vak blijft open en actief)', !enter.defaultPrevented && dD.activeElement === nt && !dD.getElementById('artikelScherm').hidden && nt.getAttribute('enterkeyhint') === 'enter');
    nt.value = '\nhalfvol\n\n\nniet de grote\nwel vers\n'; nt.dispatchEvent(new wD.Event('input')); await slaap(20);
    controle('notitie: regels blijven staan in het vak', nt.value === '\nhalfvol\n\n\nniet de grote\nwel vers\n', JSON.stringify(nt.value));
    nt.blur(); dD.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('notitie: opgeslagen met regels, lege regels aan begin/eind weg, hooguit één lege', wD.eval("artikelen.find((x) => x.naam === 'Melk').notitie") === 'halfvol\n\nniet de grote\nwel vers', wD.eval("JSON.stringify(artikelen.find((x) => x.naam === 'Melk').notitie)"));
    const mr = [...dD.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Melk'));
    controle('notitie in de lijst: met de regels (afkappen op 2 regels doet de opmaak)', !!mr && mr.querySelector('.notitie .ntekst').textContent === 'halfvol\n\nniet de grote\nwel vers', mr && JSON.stringify(mr.querySelector('.notitie').textContent));
    mr.querySelector('.tekst').click(); await slaap(30);
    const enter2 = new wD.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }); dD.getElementById('artikelNaam').dispatchEvent(enter2);
    controle('naam: blijft één regel, Enter sluit af', enter2.defaultPrevented);
    dD.getElementById('artikelNotitie').value = 'halfvol'; dD.getElementById('artikelNotitie').dispatchEvent(new wD.Event('input'));
    dD.getElementById('artikelOpslaan').click(); await slaap(30);
  }
  /* 5n3. Tags in een notitie: per soort de eigen tags (recept, actie met afgeronde, winkel; artikel en ingrediënt samen). */
  if (deel('5n3 app: tags in een notitie per soort')) {
    const od = onedrive('winkel;Gamma;notitie=#klussen\nartikel;Melk;notitie=#zuivel;op=2026-11-20T10:00\n' +
      'recept;Pap;notitie=#ontbijt;ingredienten={"i0001":{"naam":"Melk","aantal":"1","notitie":"#vers"}}\n' +
      'actie;Bellen;notitie=#werk\nafgerond;Lamp;notitie=#huis;tijd=2026-11-01T10:00\n');
    const w = await start(od);
    await rust(800);
    const d = w.document;
    const tags = (vak) => {
      vak.focus(); vak.value = '#'; vak.setSelectionRange(1, 1); vak.dispatchEvent(new w.Event('input'));
      return d.getElementById('tagLijst').hidden ? 'dicht' : [...d.querySelectorAll('#tagLijst .tagoptie .nm')].map((b) => b.textContent).join(',');
    };
    const r = () => w.eval("recepten.find((x) => x.naam === 'Pap')");
    w.eval("receptBewerken(recepten.find((x) => x.naam === 'Pap'))"); await slaap(30);
    const rec = tags(d.getElementById('bewerkNotitie')); w.eval('sluitKeuze()'); await slaap(20);
    w.eval("ingredientBewerken(recepten.find((x) => x.naam === 'Pap'), recepten.find((x) => x.naam === 'Pap').ingredienten[0])"); await slaap(30);
    const ing = tags(d.getElementById('bewerkNotitie')); w.eval('sluitKeuze()'); await slaap(20);
    w.eval('winkelBewerken(winkels[0])'); await slaap(30);
    const wnk = tags(d.getElementById('bewerkNotitie')); w.eval('sluitKeuze()'); await slaap(20);
    w.eval("actieOpenen(acties[0].id)"); await slaap(30);
    const act = tags(d.getElementById('actieNotitie'));
    controle('tags in een notitie: recept alleen recepten, ingrediënt artikelen en ingrediënten, winkel alleen winkels, actie acties met afgeronde',
      !!r() && [rec, ing, wnk, act].join(' | ') === 'ontbijt | vers,zuivel | klussen | huis,werk', [rec, ing, wnk, act].join(' | '));
  }
  /* 5n4. Filterrijen krap: zodra in de rij een aantal boven de 99 staat (Artikelen en Doen), anders niet. */
  if (deel('5n4 app: filterrijen krap boven de 99, ruimte per knop')) {
    const regels = [];
    for (let i = 0; i < 100; i++) regels.push('artikel;Proef ' + String(i).padStart(3, '0') + ';op=2026-11-20T10:00');
    for (let i = 0; i < 99; i++) regels.push('actie;Taak ' + String(i).padStart(3, '0'));
    const w = await start(onedrive(regels.join('\n') + '\n'));
    await rust(800);
    const d = w.document;
    const krap = () => [d.getElementById('filters').classList.contains('krap'), d.getElementById('doenFilters').classList.contains('krap')].join();
    w.eval("toonScherm('artikelen'); toonScherm('doen'); tekenDoen()"); await slaap(30);
    const eerst = krap();
    w.eval("handelen([{ actie: 'weg', soort: 'artikel', id: artikelen[0].id }, { actie: 'nieuw', soort: 'actie', id: 'xtaak', velden: { naam: 'Nog een' } }]); toonScherm('artikelen'); toonScherm('doen'); tekenDoen()");
    await slaap(30);
    controle('filterrijen: 100 artikelen op de lijst → Artikelen krap, 99 acties niet; 99 artikelen en 100 acties → andersom', eerst === 'true,false' && krap() === 'false,true', eerst + ' | ' + krap());
    /* Per knop de ruimte naar het aantal cijfers: c1 (één), niets (twee), c3 (drie of meer). */
    const maten = (id) => [...d.getElementById(id).children].map((b) => b.querySelector('.n').textContent + (b.classList.contains('c1') ? 'c1' : b.classList.contains('c3') ? 'c3' : '')).join(',');
    controle('filterrijen: per knop de ruimte naar het aantal cijfers (1 → c1, 2 → gewoon, 3 → c3)', maten('doenFilters') === '100c3,0c1,0c1,100c3,0c1' && /^99,99,0c1,0c1,[0-9]c1$/.test(maten('filters')), maten('doenFilters') + ' | ' + maten('filters'));
  }

  /* 5z. een kopie die deze versie niet kan lezen gaat weg, de wachtrij niet. */
  if (deel('5z sync: een kopie van een ouder formaat gaat weg, de wachtrij niet.')) {
    const odF = onedrive('artikel;Melk;soort=wekelijks\n');
    const wF = await start(odF, {
      kopie: { formaat: '1352901-000', tekst: '{}', eTag: '"oud"', fileId: 'id-thuis.json' },
      wachtrij: [{ actie: 'nieuw', soort: 'artikel', id: 'pnd01', velden: { naam: 'Pindakaas', soort: 'eenmalig', op: '2026-11-23T09:00' }, t: '2026-11-23T09:00' },
                 { actie: 'zet', soort: 'artikel', id: 'bestaatniet', veld: 'notitie', oud: '', nieuw: 'x', t: '2026-11-23T09:00' }]
    });
    await rust(2500);
    controle('formaatwissel: wachtrij blijft en wordt verstuurd', /Pindakaas/.test(R(odF.bestanden['thuis.json'].tekst)), R(odF.bestanden['thuis.json'].tekst));
    controle('formaatwissel: wat niet meer past, vervalt met een melding', [...wF.document.querySelectorAll('#meldingen .melding')].some((m) => /Niet doorgevoerd/.test(m.textContent)));
  }


  /* 5z1c. Opnieuw bij een aankoop: het artikel weer op de lijst (de aankoop blijft). */
  if (deel('5z1c boodschappen: aankopen: Opnieuw')) {
    const odP = onedrive('artikel;Melk;op=2026-11-20T10:00\nartikel;Brood\n');
    const wA = await start(odP); await rust(1200); const dA = wA.document;
    wA.eval("handelen(['Melk', 'Brood', 'Kaas'].map((n, i) => ({ actie: 'aankoop', soort: 'aankoop', id: 'akp0' + (i + 2), naam: n, tijd: '2026-11-20T09:00' })))"); await slaap(20);
    const id = (n) => wA.eval("Array.from(model.aankopen.values()).find((x) => x.naam === '" + n + "').id");
    const art = (n) => wA.eval("artikelen.find((x) => x.naam === '" + n + "') || null");
    wA.eval("logOpnieuw('aankoop', '" + id('Melk') + "')"); await slaap(20);
    { const m = dA.getElementById('m-opnieuw') || { classList: { contains: () => false } };
      controle('aankopen: Opnieuw bij iets dat al op de lijst staat: alleen zeggen, als info (paars, geen waarschuwing)',
        /Melk staat al op de lijst/.test(m.textContent || '') && m.classList.contains('info'), m.className); }
    wA.eval("logOpnieuw('aankoop', '" + id('Brood') + "')"); await slaap(20);
    controle('aankopen: Opnieuw zet het bestaande artikel weer op de lijst; de aankoop blijft', !!art('Brood').op && wA.eval('model.aankopen.size') === 3);
    [...dA.querySelectorAll('.melding button')].reverse().find((b) => /Ongedaan maken/.test(b.textContent)).click(); await slaap(20);
    controle('aankopen: Ongedaan maken haalt het er weer af', !art('Brood').op);
    wA.eval("logOpnieuw('aankoop', '" + id('Kaas') + "')"); await slaap(20);
    controle('aankopen: Opnieuw bij een verdwenen artikel: nieuw eenmalig artikel op de lijst', !!art('Kaas') && !!art('Kaas').op && art('Kaas').soort === 'eenmalig');
    wA.close();
  }

  /* 5z1d. Botsingsmelding: de waarde van de ander zoals de app hem overal toont. */
  if (deel('5z1d sync: botsingsmelding: leesbare waarden')) {
    const odB = onedrive('artikel;Melk\n');
    const wB = await start(odB); await rust(800);
    const j = new Date().getFullYear();
    /* Een dag die nooit gisteren, vandaag of morgen is (anders heet hij zo). */
    const ver = new Date(); ver.setDate(ver.getDate() + 40);
    const verT = ver.getFullYear() + '-' + String(ver.getMonth() + 1).padStart(2, '0') + '-' + String(ver.getDate()).padStart(2, '0');
    const t = wB.eval(`[waardeTekst('aantal', ''), waardeTekst('aantal', '3'), waardeTekst('notitie', ''), waardeTekst('notitie', 'Halfvol\\nbio'), waardeTekst('datum', '${verT}'), waardeTekst('datum', '${j + 1}-K1'),
      waardeTekst('link', 'https://www.ah.nl/melk'), waardeTekst('link', 'https://www.google.com/search?q=lamp+e27'), waardeTekst('herhaal', 'maand'), waardeTekst('opaantal', ''), waardeTekst('opaantal', '2')].join('|')`);
    const dag = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][ver.getDay()] + ' ' + ver.getDate() + ' ' + ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][ver.getMonth()] + (ver.getFullYear() !== j ? ' ' + ver.getFullYear() : '');
    controle('botsing: waarden zoals in de app (1×, leeg, notitie op één regel, datum, kwartaal 1 met jaar, ah.nl, zoekwoorden, elke maand)', t === '1×|3×|leeg|"Halfvol bio"|' + dag + '|kwartaal 1 ' + (j + 1) + '|ah.nl|"lamp e27"|elke maand|het vaste aantal|2×', t);
    wB.eval("meldResultaten([{ status: 'botsing', h: { actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'aantal', oud: '', nieuw: '2' }, vorige: '' }])");
    const mb = () => [...wB.document.querySelectorAll('[id^="m-botsing"]')];
    controle('botsing: de melding toont "de andere was: 1×"', mb().length === 1 && /de andere was: 1×\./.test(mb()[0].textContent), mb().map((x) => x.textContent).join(' | '));
    wB.eval("artikelen.length < 2 && handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas' } }])"); await slaap(30);
    wB.eval("meldResultaten([{ status: 'botsing', h: { actie: 'zet', soort: 'artikel', id: 'kaa01', veld: 'notitie', oud: '', nieuw: 'jong' }, vorige: 'oud' }])");
    controle('botsing: een botsing in een volgende ronde laat de vorige melding staan', mb().length === 2, mb().length);
    wB.eval("meldResultaten([{ status: 'botsing', h: { actie: 'zet', soort: 'artikel', id: 'kaa01', veld: 'notitie', oud: '', nieuw: 'belegen' }, vorige: 'oud' }])");
    controle('botsing: dezelfde botsing nog eens geeft geen tweede melding', mb().length === 2 && /belegen|oud/.test(mb()[1].textContent), mb().length);
    wB.close();
  }

  /* 5z1e. Logboek: aantal regels (per telefoon) 25 (standaard), 50, 100; kop "Regels" met alleen het getal. */
  if (deel('5z1e instellingen: logboek: aantal regels')) {
    const odG = onedrive('artikel;Melk\n');
    const regels = Array.from({ length: 40 }, (_, i) => '2026-11-2' + (i % 7) + ' 10:' + String(i).padStart(2, '0') + ' · regel ' + i);
    const wG = await start(odG, { logboek: regels, logboekRegels: 50 }); await rust(800); const dG = wG.document;
    dG.getElementById('tab-instellingen').click(); await slaap(30);
    const veld = () => dG.getElementById('logboekRegels').textContent;
    dG.getElementById('logboekRegels').click(); await slaap(20);
    const opties = [...dG.querySelectorAll('#keuze .optie')].map((b) => b.textContent + (b.classList.contains('actief') ? '*' : '')).join();
    controle('logboek: keuzeveld "50 regels" (bewaard); paneel 25, 50, 100 regels', veld() === '50 regels' && opties === '25 regels,50 regels*,100 regels', veld() + ' | ' + opties);
    dG.querySelector('#keuze .optie').click(); await slaap(30);
    const k = dG.getElementById('keuze');
    controle('logboek: minder dan er nu zijn: eerst vragen', !!k && /15 oudste regels uit het logboek verwijderen\?/.test(k.textContent), k && k.textContent);
    [...k.querySelectorAll('.knop')].find((b) => b.textContent === 'Verwijderen').click(); await slaap(50);
    const over = (await wG.eval("kvGet('logboek')")) || [];
    controle('logboek: de oudste weg, 25 over; keuze bewaard per telefoon', over.length === 25 && over[0].endsWith('regel 15') && veld() === '25 regels' && (await wG.eval("kvGet('logboekRegels')")) === 25, over.length + ' ' + veld());
    wG.eval('logboekOpenen()'); await slaap(50);
    const kop = dG.querySelector('#backupScherm .kopbalk');
    { const waar = [...dG.querySelectorAll('#scherm-instellingen .pertel')].map((x) => (x.closest('.kopbalk') ? 'kop:' + x.closest('.kopbalk').querySelector('h2').textContent : 'regel:' + x.closest('.label').textContent.trim())).join();
      controle('per telefoon: telefoontje bij Weergave, Doen, Lokale backup en beide Logboek-regels (met tekst voor de schermlezer)', waar === 'kop:Weergave,kop:Doen,regel:Logboek,kop:Lokale backup,regel:Logboek' && [...dG.querySelectorAll('.pertel')].every((x) => x.getAttribute('aria-label') === 'geldt alleen op deze telefoon'), waar); }
    controle('logboek: kop "Regels" met alleen het getal', kop.querySelector('h3').textContent === 'Regels' && kop.querySelector('.tal').textContent === '25', kop.textContent);
    wG.close();
  }

  /* 5z1f. Escape (laptop): sluit een paneel of editor zoals het kruisje; met wijzigingen eerst de vraag. */
  if (deel('5z1f app: escape sluit paneel en editor')) {
    const odE = onedrive('artikel;Melk;notitie=Halfvol\n');
    const wE = await start(odE); await rust(800); const dE = wE.document;
    const esc = async () => { dE.dispatchEvent(new wE.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await slaap(80); };
    const id = wE.eval("artikelen.find((a) => a.naam === 'Melk').id");
    wE.eval("notitiePaneel(artikelen.find((a) => a.naam === 'Melk'))"); await slaap(20);
    await esc();
    controle('Escape sluit een paneel', !dE.getElementById('keuze'));
    wE.eval("artikelOpenen('" + id + "', false)"); await slaap(30);
    await esc();
    controle('Escape sluit de editor zonder wijzigingen', dE.getElementById('artikelScherm').hidden);
    wE.eval("artikelOpenen('" + id + "', false)"); await slaap(30);
    const nm = dE.getElementById('artikelNaam'); nm.value = 'Volle melk'; nm.dispatchEvent(new wE.Event('input'));
    await esc();
    controle('Escape met wijzigingen: eerst de vraag', !dE.getElementById('artikelScherm').hidden && !!dE.getElementById('keuze') && /Wijzigingen opslaan\?/.test(dE.getElementById('keuze').getAttribute('aria-label')));
    wE.close();
  }

  /* 5z2. klok verdacht volgens de servertijd → wel schrijven, geen dagbackup (die ruimt op met de datum van de telefoon). */
  if (deel('5z2 sync: klok verdacht volgens de servertijd → wel schrijven, geen dagbackup (die ruimt op met de datum van de telefoon)')) {
    const odK = onedrive('artikel;Melk;soort=wekelijks\n');
    odK.serverNu = new Date(Date.now() - 90 * 864e5).toISOString();
    odK.zet('thuis.json', odK.bestanden['thuis.json'].tekst);
    odK.zet('backups/thuis_backup_20200101.json', '{}');
    const wK = await start(odK);
    await rust(800);
    wK.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])");
    await rust(2500);
    const backups = Object.keys(odK.bestanden).filter((n) => /^backups\/thuis_backup_/.test(n));
    controle('klok verdacht (servertijd): wijziging opgeslagen, geen dagbackup en niets opgeruimd', /Kaas/.test(R(odK.bestanden['thuis.json'].tekst)) && backups.join() === 'backups/thuis_backup_20200101.json'
      && [...wK.document.querySelectorAll('#meldingen .melding')].some((m) => /datum van deze telefoon/.test(m.textContent)), backups.join());
  }

  /* 5z2b. Klok loopt 10 dagen voor, nog niet als verdacht bekend: pas het antwoord op het schrijven toont het. */
  if (deel('5z2b sync: klok 10 dagen voor, pas bij het schrijven gemeten → geen dagbackup, geen backups gewist')) {
    const odK = onedrive('artikel;Melk;soort=wekelijks\n');
    const wK = await start(odK); await rust(800);
    const vandaag = wK.eval('new Date()'), serverNu = new Date(vandaag.getTime() - 10 * 864e5);
    odK.serverNu = serverNu.toISOString();
    odK.zet('thuis.json', odK.bestanden['thuis.json'].tekst);
    const namen = [];
    for (let i = 0; i < 30; i++) {
      const dt = new Date(serverNu.getFullYear(), serverNu.getMonth(), serverNu.getDate() - i);
      const n = 'backups/thuis_backup_' + dt.getFullYear() + String(dt.getMonth() + 1).padStart(2, '0') + String(dt.getDate()).padStart(2, '0') + '.json';
      odK.zet(n, '{}'); namen.push(n);
    }
    wK.eval("kopie.scheef = null; bewaar('kopie', kopie); handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa02', velden: { naam: 'Kaas', soort: 'eenmalig' } }])");
    await rust(3000);
    const nu = Object.keys(odK.bestanden).filter((n) => /^backups\/thuis_backup_/.test(n)).sort();
    controle('klok 10 dagen voor: Kaas opgeslagen, geen nieuwe dagbackup en geen enkele backup gewist',
      /Kaas/.test(R(odK.bestanden['thuis.json'].tekst)) && nu.join() === namen.slice().sort().join(), nu.length + ' backups: ' + nu.slice(-3).join());
    wK.close();
  }

  /* 5z3. twee vensters (PWA en browsertab) op dezelfde opslag: het venster dat in beeld komt, leest de wachtrij opnieuw. */
  if (deel('5z3 sync: twee vensters (PWA en browsertab) op dezelfde opslag: het venster dat in beeld komt, leest de wachtrij opnieuw')) {
    const odV = onedrive('artikel;Melk;soort=wekelijks\n');
    const echt = odV.fetch; let offline = false;
    odV.fetch = async (u, i) => { if (offline) throw new TypeError('Failed to fetch'); return echt(u, i); };
    const idbV = new (require('fake-indexeddb').IDBFactory)();
    const voeg = async (w, n) => { const i = w.document.getElementById('invoerTekst'); i.value = n; i.dispatchEvent(new w.Event('input')); w.document.getElementById('invoerPlus').click(); await slaap(300); };
    const A = await start(odV, null, idbV); await slaap(600);
    offline = true;
    await voeg(A, 'Appels');
    const Bv = await start(odV, null, idbV); await slaap(600);
    await voeg(A, 'Peren');
    Bv.document.dispatchEvent(new Bv.Event('visibilitychange')); await slaap(300);
    await voeg(Bv, 'Kaas');
    await slaap(500);
    A.close(); Bv.close();
    offline = false;
    const Cv = await start(odV, null, idbV); await rust(2500);
    const namen = R(odV.bestanden['thuis.json'].tekst).split('\n').filter((x) => x.startsWith('artikel')).map((x) => x.split(';')[1]).sort().join();
    controle('twee vensters: niets kwijt als het andere venster in beeld komt', namen === 'Appels,Kaas,Melk,Peren', namen);
    Cv.close();
  }

  /* 5z4. geen toegang meer tot de map is iets anders dan een verdwenen bestand. */
  if (deel('5z4 sync: geen toegang meer tot de map is iets anders dan een verdwenen bestand.')) {
    const odT = onedrive('artikel;Melk;soort=wekelijks\n');
    const wT = await start(odT); await rust(800);
    odT.geenToegang = true;
    wT.eval('planSync(0)'); await rust(800);
    const dT = wT.document;
    const mT = dT.getElementById('m-toegang');
    controle('geen toegang: eigen melding met Andere map koppelen, geen Leeg beginnen; lijst blijft', !!mT && /Andere map koppelen/.test(mT.textContent) && !dT.getElementById('m-weg') && wT.eval("artikelen.some((a) => a.naam === 'Melk')"), mT ? mT.textContent : 'geen melding');
    const knopT = mT && [...mT.querySelectorAll('button')].find((b) => /Andere map/.test(b.textContent));
    if (knopT) knopT.click(); await slaap(100);
    controle('geen toegang: Andere map koppelen opent Instellingen met het deellinkvak', !dT.getElementById('scherm-instellingen').hidden && !dT.getElementById('mapVeld').hidden);
    wT.close();
  }

  /* 5z4b. Bestand niet te vinden en de controle van de map mislukt door een storing (503): geen "Geen toegang". */
  if (deel('5z4b sync: map-controle mislukt door een storing → gewone fout, geen "Geen toegang"')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od), d = w.document; await rust(800);
    const echt = od.fetch;
    od.fetch = async (u, i) => (/\/items\/MAP\?\$select=id/.test(u) ? { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) } : echt(u, i));
    delete od.bestanden['thuis.json'];
    w.eval('planSync(0)'); await rust(800);
    controle('storing bij de controle van de map: geen melding Geen toegang, de lijst blijft', !d.getElementById('m-toegang') && !w.eval('sync.geenToegang') && w.eval("artikelen.some((a) => a.naam === 'Melk')"),
      [!!d.getElementById('m-toegang'), w.eval('sync.fout')].join(' | '));
    w.close();
  }
  if (deel('5z4c2 sync: koppelen: van wie de map is, en een waarschuwing bij een openbare bewerkkoppeling')) {
    const od = onedrive('artikel;Melk\n');
    const echt = od.fetch;
    let openbaar = true;
    od.fetch = async (u, i) => (u.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP', name: 'thuis', folder: {}, parentReference: { driveId: 'D' },
      shared: { owner: { user: { displayName: 'Onbekende Iemand' } } } }) }
      : /\/permissions$/.test(u) ? { ok: true, status: 200, json: async () => ({ value: openbaar ? [{ roles: ['write'], link: { scope: 'anonymous', type: 'edit' } }] : [] }) } : echt(u, i));
    const w = await start(od), d = w.document; await rust(800);
    d.getElementById('deellink').value = 'https://1drv.ms/f/s!iemand';
    await w.eval('mapKoppelen(false)'); await rust(1500);
    const m = () => (d.getElementById('m-mapopenbaar') || {}).textContent || '';
    controle('koppelen: de eigenaar genoemd, en een waarschuwing bij een openbare bewerkkoppeling', /van Onbekende Iemand/.test(m()) && /iedereen hem kan wijzigen/.test(m()), m());
    d.getElementById('m-mapopenbaar').remove(); openbaar = false;
    d.getElementById('deellink').value = 'https://1drv.ms/f/s!iemand';
    await w.eval('mapKoppelen(false)'); await rust(1500);
    controle('… zonder openbare koppeling: alleen de eigenaar', /van Onbekende Iemand/.test(m()) && !/iedereen/.test(m()), m());
    /* Eigen naam op dit toestel nog onbekend: niets over de eigenaar (het kan je eigen map zijn). */
    { const oud = d.getElementById('m-mapopenbaar'); if (oud) oud.remove(); }
    await w.eval("ik = ''; mapRechtenMelden({ naam: 'thuis', eigenaar: 'Onbekende Iemand', driveId: 'D', itemId: 'MAP' })"); await slaap(50);
    controle('… eigen naam onbekend: geen "map van …"', !/van Onbekende Iemand/.test(m()), m());
    w.close();
  }
  /* 5z4c. Dezelfde map opnieuw koppelen (na "Geen toegang"): geen vraag, niets gewist, de wachtrij gaat gewoon mee. */
  if (deel('5z4c sync: dezelfde map opnieuw koppelen wist niets')) {
    const od = onedrive('artikel;Melk\n');
    const echt = od.fetch;
    od.fetch = async (u, i) => (u.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP', name: 'thuis', folder: {}, parentReference: { driveId: 'D' } }) } : echt(u, i));
    const w = await start(od, { favorieten: ['abc12'] }), d = w.document; await rust(800);
    od.geenToegang = true;
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brd01', velden: { naam: 'Brood', soort: 'eenmalig' } }])"); await rust(1500);
    od.geenToegang = false;
    d.getElementById('deellink').value = 'https://1drv.ms/f/s!zelfde';
    await w.eval('mapKoppelen(false)'); await rust(2500);
    controle('dezelfde map opnieuw koppelen: geen vraag, keuzes blijven, de wachtende wijziging staat in het bestand',
      !d.getElementById('m-koppelen') && w.eval('winkelsStand.favorieten.join()') === 'abc12' && /^artikel;Brood/m.test(R(od.bestanden['thuis.json'].tekst)),
      [!!d.getElementById('m-koppelen'), w.eval('winkelsStand.favorieten.join()'), R(od.bestanden['thuis.json'].tekst)].join(' | '));
    w.close();
  }

  /* 5z4d. Aanmelding verlopen (invalid_grant): daarna geen tokenaanvragen meer tot opnieuw aanmelden; de melding komt niet steeds terug. */
  if (deel('5z4d sync: aanmelding verlopen → geen nieuwe tokenaanvragen, melding niet steeds terug')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od), d = w.document; await rust(800);
    const echt = od.fetch;
    let aanvragen = 0;
    od.fetch = async (u, i) => (u.includes('/oauth2/') && u.includes('/token') ? (aanvragen++, { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) }) : echt(u, i));
    await w.eval("(async () => { const a = await kvGet('auth'); await kvSet('auth', Object.assign({}, a, { access: '', accessTot: 0 })); })()");
    const tel = () => aanvragen, voor = 0;
    w.eval('planSync(0, true)'); await rust(1500);
    const m1 = !!d.getElementById('m-aanmelden');
    if (m1) w.meldingWeg('m-aanmelden');
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa03', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(2500);
    w.eval('planSync(0, true)'); await rust(1500);
    controle('aanmelding verlopen: één tokenaanvraag, één keer de melding, de wijziging wacht', tel() - voor === 1 && m1 && !d.getElementById('m-aanmelden') && w.eval('wachtrij.length') === 1,
      [tel() - voor, m1, !!d.getElementById('m-aanmelden'), w.eval('wachtrij.length')].join());
    w.close();
  }

  /* 5z4e. OneDrive vol (507) bij het schrijven: niet vanzelf opnieuw uploaden; een eigen actie probeert het wel. */
  if (deel('5z4e sync: OneDrive vol bij het schrijven → niet vanzelf opnieuw, wel na een eigen actie')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(800);
    const echt = od.fetch, id = od.bestanden['thuis.json'].id; let puts = 0;
    od.fetch = async (u, i) => ((i && i.method === 'PUT' && u.includes('/items/' + id + '/content')) ? (puts++, { ok: false, status: 507, headers: { get: () => null }, json: async () => ({}) }) : echt(u, i));
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa04', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(3000);
    const na1 = puts;
    w.eval('sync.mislukOp = 0; vasteRonde()'); await rust(2000);
    const na2 = puts;
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa05', velden: { naam: 'Ham', soort: 'eenmalig' } }])"); await rust(3000);
    controle('OneDrive vol: één poging, de vaste ronde uploadt niet opnieuw, een eigen wijziging wel; de wijzigingen wachten',
      na1 === 1 && na2 === 1 && puts === 2 && w.eval('wachtrij.length') === 2, [na1, na2, puts, w.eval('wachtrij.length')].join());
    w.close();
  }

  if (deel('5z4e3 sync: alleen leesrecht op de map (403) → melding, niet vanzelf of bij elke tik opnieuw, wel met Nu synchroniseren')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(800); const d = w.document;
    const echt = od.fetch, id = od.bestanden['thuis.json'].id; let puts = 0;
    od.fetch = async (u, i) => ((i && i.method === 'PUT' && u.includes('/items/' + id + '/content')) ? (puts++, { ok: false, status: 403, headers: { get: () => null }, json: async () => ({}) }) : echt(u, i));
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa06', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(3000);
    const melding = meldingTekst(d, 'm-leesrecht'), na1 = puts;
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa07', velden: { naam: 'Ham', soort: 'eenmalig' } }])"); await rust(3000);
    w.eval('sync.mislukOp = 0; vasteRonde()'); await rust(2000);
    const na2 = puts;
    d.getElementById('btnSyncNu').click(); await rust(2000);
    controle('alleen leesrecht: melding met uitleg; een eigen wijziging en de vaste ronde uploaden niet opnieuw, Nu synchroniseren wel; de wijzigingen wachten',
      /alleen leesrecht/.test(melding) && na1 === 1 && na2 === 1 && puts === 2 && w.eval('wachtrij.length') === 2, [melding, na1, na2, puts].join(' | '));
    w.close();
  }

  /* 5z4e2. OneDrive vol: een eigen keuze (terugzetten vanaf deze telefoon, leeg beginnen, map koppelen) plant meteen een ronde. */
  if (deel('5z4e4 sync: afmelden in een ander venster')) {
    /* Afmelden in het ene venster: het andere synct niet door met de oude aanmelding en zet de lijst niet terug op dit toestel. */
    const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new (require('fake-indexeddb').IDBFactory)();
    const A = await start(od, undefined, g); const B = await start(od, undefined, g);
    let bericht = ''; A.eval('vensterBericht = (t) => { window.__bericht = t; }');
    await A.eval('afmelden()'); await rust(); bericht = A.eval('window.__bericht');
    const n = od.verzoeken.length;
    await typ(B, 'Koffie'); B.document.getElementById('invoerPlus').click(); await slaap(3000); await rust();
    const kopie = await B.eval("kvLees('kopie')");
    controle('afmelden meldt dat aan de andere vensters', bericht === 'afgemeld', bericht);
    controle('ander venster na afmelden: geen OneDrive meer en geen lijst terug op het toestel', od.verzoeken.length === n && !kopie, od.verzoeken.slice(n).join(' / ') + ' ' + !!kopie);
    /* Een ronde die al liep toen het andere venster afmeldde: aan het eind niets terugzetten. */
    await B.eval("kvNaRonde({ tekst: 'artikel;Thee;soort=wekelijks', eTag: 'x' }, new Set())");
    controle('ronde die al liep: na afmelden elders geen lijst terug op het toestel', !(await B.eval("kvLees('kopie')")));
    B.eval('herlaadNu = () => { window.__h = 1; }'); B.eval("opVensterBericht({ data: { type: 'map' } })");
    controle('bericht andere map: geheugen leeg en herladen', B.eval('KV_GEHEUGEN.size') === 0 && B.eval('window.__h') === 1);
    A.close(); B.close();
  }
  if (deel('5z4e2 sync: OneDrive vol: terugzetten, leeg beginnen en map koppelen plannen meteen een ronde')) {
    const od = onedrive('artikel;Melk\n'), echt = od.fetch;
    od.fetch = async (u, i) => u.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP2', name: 'thuis2', folder: {}, parentReference: { driveId: 'D2' } }) } : echt(u, i);
    const w = await start(od); await rust(800); const d = w.document;
    w.eval("window.__plan = []; { const echt = planSync; planSync = (ms, direct) => { window.__plan.push(!!direct); return echt(ms, direct); }; }");
    const geplandNa = async (doe) => { w.eval('sync.vol = true; window.__plan = []'); await doe(); return w.eval('window.__plan.join()'); };
    delete od.bestanden['thuis.json'];
    const terug = await geplandNa(() => w.eval("kvGet('map').then((m) => bestandTerugVanTelefoon(m))"));
    const leeg = await geplandNa(async () => { w.eval('leegBeginnenVraag()'); await slaap(30);
      [...d.getElementById('keuze').querySelectorAll('.knop')].find((b) => b.textContent === 'Leeg beginnen').click(); await slaap(100); });
    const koppel = await geplandNa(async () => { d.getElementById('deellink').value = 'https://1drv.ms/f/s!andere'; await w.eval('mapKoppelen(false)'); await slaap(30); });
    controle('OneDrive vol: terugzetten vanaf deze telefoon, leeg beginnen en map koppelen plannen elk een directe ronde',
      /true/.test(terug) && /true/.test(leeg) && /true/.test(koppel), [terug, leeg, koppel].join(' | '));
    w.close();
  }

  /* 5z4f. Typen bij een artikel dat alleen voor een recept op de lijst staat ("?"): telt als zelf op de lijst zetten. */
  if (deel('5z4f artikelen: typen bij een artikel alleen voor recepten = zelf op de lijst; blijft als het recept uitgaat')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcz01', velden: { naam: 'Lasagne' } },
      { actie: 'ingredient', soort: 'recept', id: 'rcz01', ingredient: 'ingz1', naam: 'Boter', aantal: '1', hoeveel: '250 g' },
      { actie: 'nieuw', soort: 'artikel', id: 'botz1', velden: { naam: 'Boter', soort: 'wekelijks', aantal: '2', hoeveel: '500 g' } }])`); await slaap(30);
    w.eval("handelen(voorHandelingen(receptOpId.get('rcz01'), receptOpId.get('rcz01').ingredienten[0], 1))"); await slaap(30);
    const rec = () => w.eval("JSON.stringify((({ op, opvoor, opaantal, ophoeveel }) => ({ op: !!op, opvoor: opvoor || '', opaantal: opaantal || '', ophoeveel: ophoeveel || '' }))(artikelOpId.get('botz1').rec))");
    const voor = rec();
    const typ = async (x) => { const i = d.getElementById('invoerTekst'); i.value = x; i.dispatchEvent(new w.Event('input')); d.getElementById('invoerPlus').click(); await slaap(80); };
    await typ('boter 3x');
    const na = rec();
    w.eval("ingredientRondje(receptOpId.get('rcz01'), receptOpId.get('rcz01').ingredienten[0])"); await slaap(50);
    controle('alleen voor recepten, "boter 3x" getypt: zelf op de lijst met 3; het recept uit laat Boter staan',
      voor === '{"op":true,"opvoor":"1","opaantal":"","ophoeveel":""}' && na === '{"op":true,"opvoor":"","opaantal":"3","ophoeveel":""}' && w.eval("!!artikelOpId.get('botz1').op"),
      [voor, na, rec()].join(' | '));
    w.close();
  }

  /* 5z4m. Recept verwijderd, dan afgevinkt en teruggetikt: wat bij het verwijderen bewaard is, komt mee terug. */
  if (deel('5z4m recepten: recept weg, afvinken en terug: hoeveelheid, verpakking en notitie blijven')) {
    const od = onedrive('artikel;Melk\n'), w = await start(od); await rust(800);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcz4h', velden: { naam: 'Lasagne' } },
      { actie: 'ingredient', soort: 'recept', id: 'rcz4h', ingredient: 'ing4h', naam: 'Boter4h', aantal: '1', hoeveel: '250 g', verp: 'pak', notitie: 'ongezouten' },
      { actie: 'nieuw', soort: 'artikel', id: 'bot4h', velden: { naam: 'Boter4h', soort: 'wekelijks' } }])`); await slaap(30);
    w.eval("handelen(voorHandelingen(receptOpId.get('rcz4h'), receptOpId.get('rcz4h').ingredienten[0], 1))"); await slaap(30);
    const st = () => w.eval("(() => { const a = artikelOpId.get('bot4h'); return [!!a.op, a.voor.map((v) => [v.naam, v.hoeveel, v.verp, v.notitie].join(':')).join()].join('|'); })()");
    w.eval("handelen([{ actie: 'weg', soort: 'recept', id: 'rcz4h' }])"); await slaap(30);
    const weg = st();
    w.eval("afvinken(artikelOpId.get('bot4h'))"); await slaap(30);
    w.eval("terugOpLijst('bot4h')"); await slaap(30);
    const terug = st();
    await rust(2500);
    const bestand = (JSON.parse(od.bestanden['thuis.json'].tekst).artikelen.bot4h || {}).voor;
    controle('recept weg, afgevinkt en teruggetikt: 250 g, pak en de notitie blijven bij de receptregel (ook in het bestand)',
      weg === 'true|Lasagne:250 g:pak:ongezouten' && terug === weg && !!bestand && JSON.stringify(bestand).includes('ongezouten'), [weg, terug, JSON.stringify(bestand)].join(' || '));
    w.close();
  }
  /* 5z4g. Een ingrediënt wijzigen dat voor het recept op de lijst staat: de voor-handeling hoort bij die keer (keer, bron). */
  if (deel('5z4g recepten: ingrediënt wijzigen op de lijst → voor met keer (en bron bij een nieuwe naam)')) {
    const w = await start(onedrive('artikel;Melk\n')); await rust(800);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcg01', velden: { naam: 'Lasagne' } },
      { actie: 'ingredient', soort: 'recept', id: 'rcg01', ingredient: 'ingg1', naam: 'Boter', aantal: '1' }])`); await slaap(30);
    w.eval("handelen(voorHandelingen(receptOpId.get('rcg01'), receptOpId.get('rcg01').ingredienten[0], 1))"); await slaap(30);
    const op = w.eval("artikelOpNaam.get(normNaam('Boter')).op");
    const vang = (code) => w.eval(`(() => { const echt = handelen, uit = []; handelen = (hs) => { uit.push(...hs); }; try { ${code} } finally { handelen = echt; }
      return JSON.stringify(uit.filter((h) => h.actie === 'voor' && h.aantal).map((h) => [h.keer || '', h.bron ? 'bron' : ''])); })()`);
    const r = "receptOpId.get('rcg01')", x = "receptOpId.get('rcg01').ingredienten[0]";
    const aantal = vang(`ingredientWijzigen(${r}, ${x}, 'Boter', { notitie: '', aantal: 2, hoeveel: '', verp: '' })`);
    const naam = vang(`ingredientWijzigen(${r}, ${x}, 'Roomboter', { notitie: '', aantal: 1, hoeveel: '', verp: '' })`);
    controle('ingrediënt wijzigen: aantal → voor met de keer; nieuwe naam → voor met keer en bron', aantal === JSON.stringify([[op, '']]) && naam === JSON.stringify([[op, 'bron']]), aantal + ' ' + naam);
    w.close();
  }

  /* 5z4h. "half brood" typen bij een Brood dat al op de lijst staat (nog zonder verpakking): half = 1, geen "2× half". */
  if (deel('5z4h artikelen: half typen bij een artikel op de lijst → aantal 1')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brh01', velden: { naam: 'Brood', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }])"); await slaap(30);
    const i = d.getElementById('invoerTekst'); i.value = 'half brood'; i.dispatchEvent(new w.Event('input')); d.getElementById('invoerPlus').click(); await slaap(80);
    const r = w.eval("JSON.stringify([model.artikelen.get('brh01').aantal || '1', model.artikelen.get('brh01').verp || ''])");
    controle('"half brood" bij Brood op de lijst: verpakking half, aantal 1', r === '["1","half"]', r);
    w.close();
  }

  /* 5z4i. Een ingrediënt opnieuw typen met alleen een hoeveelheid: de verpakking blijft. */
  if (deel('5z4i recepten: ingrediënt opnieuw typen met een hoeveelheid laat de verpakking staan')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rci01', velden: { naam: 'Lasagne' } },
      { actie: 'ingredient', soort: 'recept', id: 'rci01', ingredient: 'ingi1', naam: 'Lasagnebladen', aantal: '1', verp: 'pak' }])`); await slaap(30);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('rci01')"); await slaap(30);
    const i = d.getElementById('invoerTekst'); i.value = 'lasagnebladen 500g'; i.dispatchEvent(new w.Event('input')); d.getElementById('invoerPlus').click(); await slaap(80);
    const x = w.eval("JSON.stringify((({ hoeveel, verp }) => [hoeveel || '', verp || ''])(receptOpId.get('rci01').ingredienten[0]))");
    controle('"lasagnebladen 500g" bij Lasagnebladen (1 pak): 500 g erbij, pak blijft', x === '["500 g","pak"]', x);
    w.close();
  }

  /* 5z4j. Eenheid kiezen: de volledige naam tussen haakjes bij een afkorting; zoeken vindt ook het volledige woord. */
  if (deel('5z4j artikelen: eenheid: volledige naam bij de afkorting, zoeken op het volledige woord')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    w.eval("eenheidKeuze(document.body, '', () => {})"); await slaap(30);
    const uitleg = (t) => { const o = [...d.querySelectorAll('#keuze .groeplijst .optie')].find((x) => x.textContent === t); return o ? o.dataset.uitleg || '-' : 'geen'; };
    const namen = ['g', 'ons', 'tl'].map(uitleg).join();
    const zoek = (q) => { const i = d.getElementById('groepZoek'); i.value = q; i.dispatchEvent(new w.Event('input')); return [...d.querySelectorAll('#keuze .groeplijst .optie')].map((o) => o.textContent).join(); };
    const gevonden = ['gram', 'kilo', 'liter', 'theelepel'].map(zoek).join(' | ');
    controle('eenheid: (gram) bij g, niets bij ons; zoeken op gram, kilo, liter, theelepel vindt ook het volledige woord (deel van een woord telt: gram = g en kg)', namen === '(gram),-,(theelepel)' && gevonden === 'g,kg | kg | ml,cl,dl,l | tl', namen + ' / ' + gevonden);
    w.close();
  }

  /* 5z4k. De + in de invoerbalk houdt de focus alleen vast als je aan het typen bent (anders gewoon een knop). */
  if (deel('5z4k artikelen: + houdt de focus alleen vast tijdens typen')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    const druk = () => ['pointerdown', 'mousedown'].map((t) => { const e = new w.MouseEvent(t, { bubbles: true, cancelable: true }); d.getElementById('invoerPlus').dispatchEvent(e); return e.defaultPrevented; }).join();
    d.getElementById('invoerTekst').blur(); const buiten = druk();
    d.getElementById('invoerTekst').focus(); const typen = druk();
    controle('+ indrukken: buiten het vak gewoon, tijdens typen blijft de focus in het vak', buiten === 'false,false' && typen === 'true,true', buiten + ' / ' + typen);
    w.close();
  }

  /* 5z4l. Lijstregels uit het geheugen: ongewijzigd = dezelfde regel, gewijzigd = een nieuwe met de nieuwe inhoud. */
  if (deel('5z4l artikelen: lijstregel hergebruikt als niets veranderde, nieuw als er iets veranderde')) {
    const w = await start(onedrive('artikel;Melk\n')), d = w.document; await rust(800);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'geh01', velden: { naam: 'Geheugen', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }])");
    d.getElementById('tab-artikelen').click(); await slaap(30);
    const rij = () => [...d.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Geheugen');
    const r1 = rij(); w.eval('tekenArtikelen()'); const zelfde = rij() === r1;
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'geh01', veld: 'notitie', oud: '', nieuw: 'vers' }])"); await slaap(30);
    const r2 = rij();
    controle('lijstregel: ongewijzigd dezelfde regel; na een nieuwe notitie een nieuwe regel met die notitie', zelfde && r2 !== r1 && /vers/.test(r2.textContent), [zelfde, r2 !== r1, r2.textContent].join(' | '));
    w.close();
  }

  /* 5z5. "nieuw" blijft staan als je op een ander tabblad was. */
  if (deel('5z5 artikelen: "nieuw" blijft staan als je op een ander tabblad was.')) {
    const odN = onedrive('artikel;Melk;soort=wekelijks;op=2026-11-14T06:00\n');
    const wN = await start(odN); await rust(800);
    const dN = wN.document;
    dN.getElementById('tab-doen').click();
    const j = JSON.parse(odN.bestanden['thuis.json'].tekst); j.artikelen.brd01 = { naam: 'Brood', soort: 'eenmalig', op: '2026-11-23T09:00' };
    odN.zet('thuis.json', JSON.stringify(j));
    wN.eval('planSync(0)'); await rust(800);
    Object.defineProperty(dN, 'hidden', { configurable: true, get: () => true }); dN.dispatchEvent(new wN.Event('visibilitychange'));
    Object.defineProperty(dN, 'hidden', { configurable: true, get: () => false }); dN.dispatchEvent(new wN.Event('visibilitychange'));
    await rust(800);
    dN.getElementById('tab-instellingen').click();
    dN.getElementById('tab-artikelen').click();
    const rij = [...dN.querySelectorAll('#lijst .item')].find((r) => /Brood/.test(r.textContent));
    controle('nieuw: blijft staan na terugkomen op een ander tabblad', !!rij && !!rij.querySelector('.nieuw'), rij ? rij.textContent : 'geen Brood');
    wN.close();
  }

  /* 5z6. bewerkschermen na samenvoegen of verwijderen door de ander. */
  if (deel('5z6 sync: bewerkschermen na samenvoegen of verwijderen door de ander.')) {
    const odM = onedrive('winkel;Plus;route=Koeling\nartikel;Kaas;soort=eenmalig\n');
    const echt = odM.fetch; let offline = false;
    odM.fetch = async (u, i) => { if (offline) throw new TypeError('Failed to fetch'); return echt(u, i); };
    const wM = await start(odM); await rust(800); const dM = wM.document;
    offline = true;
    const iM = dM.getElementById('invoerTekst'); iM.value = 'Melk'; iM.dispatchEvent(new wM.Event('input')); dM.getElementById('invoerPlus').click(); await slaap(300);
    const lokaal = wM.eval("artikelen.find((a) => a.naam === 'Melk').id");
    const j = JSON.parse(odM.bestanden['thuis.json'].tekst); j.artikelen.mlk99 = { naam: 'Melk', soort: 'eenmalig', notitie: 'van Sanne', op: '2026-11-23T08:00' }; odM.zet('thuis.json', JSON.stringify(j));
    wM.eval("artikelOpenen('" + lokaal + "')");
    const lk = dM.getElementById('artikelLink'); lk.value = 'https://ah.nl/melk'; lk.dispatchEvent(new wM.Event('input'));
    offline = false; wM.eval('planSync(0)'); await slaap(1500);
    dM.getElementById('artikelOpslaan').click(); await rust(2500);
    const melk = R(odM.bestanden['thuis.json'].tekst).split('\n').filter((x) => /^artikel;Melk;/.test(x)).join(' / ');
    const meld = [...dM.querySelectorAll('#meldingen .melding')].map((m) => m.textContent).join(' | ');
    controle('samenvoegen tijdens bewerken: link opgeslagen bij het bestaande, notitie van de ander blijft, geen "iets"', /link=https:\/\/ah\.nl\/melk/.test(melk) && /notitie=van Sanne/.test(melk) && !/iets/.test(meld), melk + ' || ' + meld);
    /* Winkel bewerken terwijl de ander hem verwijdert. */
    dM.getElementById('tab-winkels').click(); await slaap(50);
    const wid = wM.eval("winkels.find((x) => x.naam === 'Plus').id");
    wM.eval("handelen([{ actie: 'plaats', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, winkel: '" + wid + "', afd: '' }])"); await rust(1500);
    const plekVoor = wM.eval("artikelen.filter((a) => a.plekken.some((p) => p.winkel === '" + wid + "')).length");
    wM.eval("winkelOpenen('" + wid + "')"); dM.querySelector('#winkelDetail .bewerk').click();
    const nt = dM.getElementById('bewerkNotitie'); nt.value = 'open tot 22 uur'; nt.dispatchEvent(new wM.Event('input'));
    const j2 = JSON.parse(odM.bestanden['thuis.json'].tekst); delete j2.winkels[wid]; odM.zet('thuis.json', JSON.stringify(j2));
    wM.eval('planSync(0)'); await slaap(1000);
    dM.querySelector('#keuze .bewerkknoppen .knop').click(); await slaap(300);
    const mW = dM.getElementById('m-weg-' + wid);
    controle('winkel bewerken na verwijderen: paneel dicht, melding met Terugzetten', !dM.getElementById('keuze') && !!mW && /Plus is intussen verwijderd/.test(mW.textContent));
    [...mW.querySelectorAll('button')].find((b) => b.textContent === 'Terugzetten').click(); await rust(2500);
    controle('winkel terugzetten: met de notitie die je typte', /^winkel;Plus;[^\n]*notitie=open tot 22 uur/m.test(R(odM.bestanden['thuis.json'].tekst)), R(odM.bestanden['thuis.json'].tekst));
    const plekNa = wM.eval("artikelen.filter((a) => a.plekken.some((p) => p.winkel === '" + wid + "')).length");
    controle('winkel terugzetten: de artikelen liggen er weer (plekken terug)', plekVoor > 0 && plekNa === plekVoor, plekVoor + ' → ' + plekNa);
    wM.close();
  }

  /* 5z7. Niet op de lijst korter bewaren vraagt eerst, met het aantal. */
  if (deel('5z7 instellingen: Niet op de lijst korter bewaren vraagt eerst, met het aantal.')) {
    const oud = datumTekstT(-20);
    const odA2 = onedrive('artikel;Lampje;soort=eenmalig;gekocht=' + oud + 'T09:00\nartikel;Kaars;soort=eenmalig;gekocht=' + datumTekstT(-2) + 'T09:00\n');
    const wA2 = await start(odA2); await rust(800); const dA2 = wA2.document;
    dA2.getElementById('tab-instellingen').click(); await slaap(50);
    dA2.getElementById('nietOpLijstBewaren').click(); await slaap(20);
    [...dA2.querySelectorAll('#keuze .optie')].find((b) => b.textContent === '1 week').click(); await slaap(50);
    const v = dA2.getElementById('keuze');
    controle('Niet op de lijst korter: eerst de vraag met het aantal', !!v && /1 artikel uit Niet op de lijst verwijderen\?/.test(v.textContent), v ? v.textContent : 'geen vraag');
    v.querySelector('.knop.tweede').click(); await rust(2500);
    controle('Niet op de lijst korter, Annuleren: niets veranderd', !/nietOpLijst/.test(R(odA2.bestanden['thuis.json'].tekst)) && /Lampje/.test(R(odA2.bestanden['thuis.json'].tekst)));
    wA2.close();
  }

  /* 5z8. ?error= alleen bij een eigen aanmeldpoging met de juiste state. */
  if (deel('5z8 sync: ?error= alleen bij een eigen aanmeldpoging met de juiste state.')) {
    const odE2 = onedrive('');
    const wE2 = await start(odE2, { pkce: { verifier: 'v', state: 'echt1', t: Date.now() } }, null, 'https://mv-systems-apps.github.io/thuis/thuis.html?error=Bel+0612345678&state=nep');
    await slaap(300);
    controle('aanmeldfout zonder juiste state: stil genegeerd', !wE2.document.getElementById('m-aanmelden'));
    wE2.close();
    const wE3 = await start(odE2, { pkce: { verifier: 'v', state: 'echt1', t: Date.now() } }, null, 'https://mv-systems-apps.github.io/thuis/thuis.html?error=server_error&state=echt1');
    await slaap(300);
    const mE3 = wE3.document.getElementById('m-aanmelden');
    controle('aanmeldfout van de eigen poging: melding met de foutcode', !!mE3 && /server_error/.test(mE3.textContent));
    wE3.close();
  }

  /* 5z9. Leeg beginnen wist ook de wachtrij en toont meteen de lege lijst. */
  if (deel('5z9 instellingen: Leeg beginnen wist ook de wachtrij en toont meteen de lege lijst.')) {
    const odL5 = onedrive('artikel;Melk;op=2026-11-20T10:00\n');
    const wL5 = await start(odL5); await rust(800); const dL5 = wL5.document;
    delete odL5.bestanden['thuis.json'];
    wL5.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])");
    await rust(2500);
    [...dL5.getElementById('m-weg').querySelectorAll('button')].find((b) => b.textContent === 'Leeg beginnen').click(); await slaap(20);
    const vL5 = dL5.getElementById('keuze');
    controle('leeg beginnen: de vraag noemt de wachtende wijziging', !!vL5 && /ook 1 wijziging die nog niet is opgeslagen/.test(vL5.textContent), vL5 && vL5.textContent);
    [...vL5.querySelectorAll('.knop')].find((b) => b.textContent === 'Leeg beginnen').click(); await slaap(100);
    controle('leeg beginnen: meteen een lege lijst, wachtrij leeg', wL5.eval('artikelen.length') === 0 && wL5.eval('wachtrij.length') === 0);
    await rust(2500);
    controle('leeg beginnen: nieuw leeg bestand, zonder Kaas', !!odL5.bestanden['thuis.json'] && !/Kaas|Melk/.test(R(odL5.bestanden['thuis.json'].tekst)), odL5.bestanden['thuis.json'] ? R(odL5.bestanden['thuis.json'].tekst) : 'geen bestand');
    wL5.close();
  }

  /* 5z10. een ronde zonder verandering rekent niets uit. */
  if (deel('5z10 sync: een ronde zonder verandering rekent niets uit.')) {
    const odR = onedrive('artikel;Melk;soort=wekelijks\n');
    const wR = await start(odR); await rust(800);
    wR.eval('planSync(0)'); await slaap(400);
    wR.eval('window.__rondes = 0; const echteSync = synchroniseer; synchroniseer = function () { window.__rondes++; return echteSync.apply(this, arguments); };');
    wR.eval('planSync(0)'); await slaap(400);
    const na1 = wR.eval('window.__rondes');
    const j = JSON.parse(odR.bestanden['thuis.json'].tekst); j.artikelen.brd01 = { naam: 'Brood', soort: 'eenmalig' }; odR.zet('thuis.json', JSON.stringify(j));
    wR.eval('planSync(0)'); await slaap(400);
    const na2 = wR.eval('window.__rondes');
    controle('ronde zonder verandering: overgeslagen; bij een gewijzigd bestand wel', na1 === 0 && na2 === 1 && wR.eval("artikelen.some((a) => a.naam === 'Brood')"), na1 + ' ' + na2);
    wR.close();
  }

  /* 5z11. Afgerond: afronden komt in de gedeelde afgerond; een regel weggooien vraagt eerst. */
  if (deel('5z11y doen: Opnieuw in Afgerond: nog niet klaar, dus de datum blijft en de regel gaat eruit')) {
    const voorbij = datumTekstT(-10);
    const w = await start(onedrive('actie;Lamp;datum=' + voorbij + ';klaar=' + voorbij + 'T10:00\nafgerond;Lamp;tijd=' + voorbij + 'T10:00\n')); await rust(300); const d = w.document;
    w.eval("logOpnieuw('afgerond', Array.from(model.afgerond.values())[0].id)"); await slaap(30);
    const lamp = () => w.eval("JSON.stringify(acties.find((a) => a.naam === 'Lamp').datum + '|' + acties.find((a) => a.naam === 'Lamp').open)");
    controle('Opnieuw = nog niet klaar: weer open met zijn voorbije datum (Te laat), de regel uit Afgerond', lamp() === JSON.stringify(voorbij + '|true') &&
      w.eval('model.afgerond.size') === 0, lamp() + ' ' + w.eval('model.afgerond.size'));
    [...d.querySelectorAll('.melding button')].find((b) => /Ongedaan maken/.test(b.textContent)).click(); await slaap(30);
    controle('… Ongedaan maken: weer afgerond, met de datum, en de regel terug', lamp() === JSON.stringify(voorbij + '|false') && w.eval('model.afgerond.size') === 1, lamp());
    w.close();
  }
  if (deel('5z11 doen: Afgerond: afronden komt in de gedeelde afgerond; een regel weggooien vraagt eers')) {
    const odH = onedrive('actie;Afval;datum=2026-11-28;herhaal=week\nactie;Bellen\n');
    const wH2 = await start(odH); await rust(800); const dH2 = wH2.document;
    dH2.getElementById('tab-doen').click(); await slaap(30);
    wH2.eval("doen.filter = 'alles'; tekenDoen()");
    const rondje = (n) => [...dH2.querySelectorAll('#doenLijst .actierij')].find((r) => r.textContent.includes(n)).querySelector('.rondje');
    rondje('Afval').click(); rondje('Bellen').click(); await slaap(1700); await rust(2600);
    const tH = R(odH.bestanden['thuis.json'].tekst);
    controle('afgerond: afronden (ook herhalend) staat in het bestand, naam en tijd; met de datum en herhaling van de actie (zoals Doen)',
      /^afgerond;Bellen;tijd=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/m.test(tH) && /^afgerond;Afval;tijd=\d{4}-\d{2}-\d{2}T\d{2}:\d{2};datum=2026-11-28;herhaal=week$/m.test(tH), tH);
    const kop = [...dH2.querySelectorAll('#doenLijst .naaraankopen')].find((k) => /Afgerond/.test(k.textContent));
    controle('afgerond: kop onderaan Doen met het aantal', !!kop && /2/.test(kop.textContent));
    kop.querySelector('button').click(); await slaap(50);
    const hs = dH2.getElementById('afgerondScherm');
    controle('afgerond: zonder tijdstip', !dH2.querySelector('#afgerondScherm .aankooprij .tijd'));
    controle('afgerond: scherm met de regels, zoekbalk onderaan, Doen-balk weg', !hs.hidden && hs.querySelectorAll('.aankooprij').length === 2 && !dH2.getElementById('balk-log').hidden && dH2.getElementById('balk-doen').hidden);
    [...hs.querySelectorAll('.aankooprij')].find((r) => /Bellen/.test(r.textContent)).click(); await slaap(20);
    const vH = dH2.getElementById('keuze');
    controle('afgerond: tik op een regel: velden Actie, Datum, Tijd (geen winkel); onderin prullenbak, Opnieuw (icoon), Opslaan', !!vH && vH.querySelector('#lzNaam').value === 'Bellen' && vH.querySelector('#lzDatum').value === wH2.eval('datumTekst(new Date())') && /^\d\d:\d\d$/.test(vH.querySelector('#lzTijd').value) && !vH.querySelector('#lzWinkel')
      && vH.querySelector('.bewerkknoppen').firstElementChild.classList.contains('prul') && vH.querySelector('.opnknop').getAttribute('aria-label') === 'Opnieuw' && vH.querySelector('#lzOpslaan').textContent === 'Opslaan', vH && vH.innerHTML.slice(0, 200));
    vH.querySelector('.bewerkknoppen .knop').click(); await slaap(30);
    const bellen = () => wH2.eval("acties.find((a) => a.naam === 'Bellen')");
    controle('afgerond: Opnieuw zet de afgeronde actie weer open en springt naar Doen (Afgerond dicht)', hs.hidden && !dH2.getElementById('scherm-doen').hidden &&
      !!dH2.querySelector('#doenLijst .actierij[data-id="' + bellen().id + '"]'));
    wH2.eval("logOpenen('afgerond')"); await slaap(30);
    controle('afgerond: Opnieuw zet de afgeronde actie weer open; de regel gaat eruit; melding met Ongedaan maken', bellen().open && hs.querySelectorAll('.aankooprij').length === 1 && [...dH2.querySelectorAll('.melding')].some((m) => /Bellen staat weer open/.test(m.textContent) && /Ongedaan maken/.test(m.textContent)));
    [...dH2.querySelectorAll('.melding button')].find((b) => /Ongedaan maken/.test(b.textContent)).click(); await slaap(30);
    await slaap(30);
    controle('afgerond: Ongedaan maken: weer afgerond, de regel terug', !bellen().open && hs.querySelectorAll('.aankooprij').length === 2, hs.querySelectorAll('.aankooprij').length);
    /* Een herhalende (de kopie van die keer bestaat nog): Opnieuw = terug naar die keer, zoals terugtikken onder Gedaan. */
    const afval = () => wH2.eval("JSON.stringify([acties.filter((a) => a.naam === 'Afval').map((a) => (a.datum || '') + (a.open ? '+' : '-')).sort(), " +
      "[...model.afgerond.values()].filter((x) => x.naam === 'Afval').length])");
    const afvalVoor = afval();
    wH2.eval("logOpnieuw('afgerond', Array.from(model.afgerond.values()).find((x) => x.naam === 'Afval').id)"); await slaap(30);
    const afvalNa = afval();
    { const ob = [...dH2.querySelectorAll('.melding button')].find((b) => /Ongedaan maken/.test(b.textContent)); if (ob) ob.click(); } await slaap(30);
    controle('afgerond: Opnieuw bij een herhalende: terug naar die keer (datum 28 nov, open), kopie en regel weg; Ongedaan maken zet alles terug',
      afvalNa === JSON.stringify([['2026-11-28+'], 0]) && afval() === afvalVoor, [afvalVoor, afvalNa, afval()].join(' / '));
    /* Staat de actie al open (hier zelf weer open gezet): alleen zeggen, als info. */
    wH2.eval("handelen([{ actie: 'zet', soort: 'actie', id: acties.find((a) => a.naam === 'Bellen').id, veld: 'klaar', oud: model.acties.get(acties.find((a) => a.naam === 'Bellen').id).klaar, nieuw: '' }])"); await slaap(20);
    wH2.eval("logOpnieuw('afgerond', Array.from(model.afgerond.values()).find((x) => x.naam === 'Bellen').id)"); await slaap(20);
    controle('afgerond: Opnieuw bij een actie die al open staat: alleen zeggen, als info', /Bellen staat al open/.test((dH2.getElementById('m-opnieuw') || {}).textContent || '') &&
      (dH2.getElementById('m-opnieuw') || { className: '' }).className.includes('info'), [...dH2.querySelectorAll('.melding')].map((m) => m.id + ':' + m.textContent).join(' | '));
    wH2.eval("handelen([{ actie: 'weg', soort: 'actie', id: acties.find((a) => a.naam === 'Bellen').id }])"); await slaap(20);
    wH2.eval("logOpnieuw('afgerond', Array.from(model.afgerond.values()).find((x) => x.naam === 'Bellen').id)"); await slaap(20);
    controle('afgerond: Opnieuw bij een verdwenen actie: een nieuwe (zonder datum: had er geen), de regel eruit', !!bellen() && bellen().open && bellen().datum === '' &&
      !wH2.eval("[...model.afgerond.values()].some((x) => x.naam === 'Bellen')"));
    [...dH2.querySelectorAll('.melding button')].find((b) => /Ongedaan maken/.test(b.textContent)).click(); await slaap(30);
    controle('… Ongedaan maken: de nieuwe weg, de regel terug', !bellen() && wH2.eval("[...model.afgerond.values()].some((x) => x.naam === 'Bellen')"));
    wH2.eval("logOpenen('afgerond')"); await slaap(30);
    [...hs.querySelectorAll('.aankooprij')].find((r) => /Bellen/.test(r.textContent)).click(); await slaap(20);
    dH2.querySelector('#keuze .bewerkknoppen .prul').click(); await rust(2600);
    controle('afgerond: prullenbak: regel weg bij allebei, met Ongedaan maken', !/^afgerond;Bellen/m.test(R(odH.bestanden['thuis.json'].tekst)) && /^afgerond;Afval/m.test(R(odH.bestanden['thuis.json'].tekst)) && hs.querySelectorAll('.aankooprij').length === 1 && [...dH2.querySelectorAll('.melding')].some((m) => /Bellen verwijderd/.test(m.textContent)));
    hs.querySelector('.terug').click(); await slaap(30);
    controle('afgerond: terug naar Doen, balken goed', hs.hidden && !dH2.getElementById('balk-doen').hidden && dH2.getElementById('balk-log').hidden);
    wH2.close();
  }

  if (deel('5z11b doen: Afgerond: datum en notitie zoals Doen, notitie te bewerken')) {
    const od = onedrive('actie;Bellen;datum=2026-11-28;herhaal=week;notitie=teruggebeld, nummer 123 #gemeente\nactie;Ramen\n');
    const w = await start(od); await rust(800); const d = w.document;
    d.getElementById('tab-doen').click(); await slaap(30);
    w.eval("doen.filter = 'alles'; tekenDoen()");
    const rondje = (n) => [...d.querySelectorAll('#doenLijst .actierij')].find((r) => r.textContent.includes(n)).querySelector('.rondje');
    rondje('Bellen').click(); rondje('Ramen').click(); await slaap(1700); await rust(300);
    const rec = w.eval("JSON.stringify([...model.afgerond.values()].filter((x) => x.naam === 'Bellen').map((x) => [x.notitie, x.datum, x.herhaal]))");
    w.eval("logOpenen('afgerond')"); await slaap(30);
    const rij = (n) => [...d.querySelectorAll('#afgerondScherm .aankooprij')].find((r) => r.querySelector('.nm').firstChild.textContent === n);
    const b = rij('Bellen'), r2 = rij('Ramen');
    const regels = [b.querySelector('.wanneer') ? b.querySelector('.wanneer').textContent : 'geen', b.querySelector('.ntekst') ? b.querySelector('.ntekst').textContent : 'geen',
      !!r2.querySelector('.wanneer') || !!r2.querySelector('.notitie')].join('|');
    controle('afgerond: onder de naam de datum van de actie (met herhaling) en de notitie; zonder datum of notitie niets; zo ook in het bestand',
      rec === JSON.stringify([['teruggebeld, nummer 123 #gemeente', '2026-11-28', 'week']]) && regels === 'za 28 nov · Wk|teruggebeld, nummer 123|false', rec + ' ' + regels);
    const zk = d.getElementById('logZoek'); zk.value = 'nummer'; zk.dispatchEvent(new w.Event('input')); await slaap(30);
    const gevonden = [...d.querySelectorAll('#afgerondScherm .aankooprij')].map((r) => r.querySelector('.nm').firstChild.textContent).join();
    zk.value = ''; zk.dispatchEvent(new w.Event('input')); await slaap(30);
    controle('afgerond: zoeken vindt ook op de notitie', gevonden === 'Bellen', gevonden);
    controle('afgerond: de schermlezer hoort de periode en de herhaling voluit en alleen de eerste regel van de notitie, zonder tags',
      rij('Bellen').getAttribute('aria-label') === 'Bellen, za 28 november, elke week, teruggebeld, nummer 123, opnieuw of verwijderen', rij('Bellen').getAttribute('aria-label'));
    { const reg = w.eval("[...model.afgerond.values()].find((x) => x.naam === 'Bellen')");
      const tweede = w.eval("logRegel(Object.assign({}, [...model.afgerond.values()].find((x) => x.naam === 'Bellen'), { notitie: 'eerste regel\\ntweede regel' }), 'afgerond', datumTekst(new Date())).getAttribute('aria-label')");
      controle('… een notitie van twee regels: de schermlezer hoort alleen de eerste', /eerste regel/.test(tweede) && !/tweede regel/.test(tweede) && !!reg, tweede); }
    zk.focus(); zk.value = '#'; zk.dispatchEvent(new w.Event('input')); await slaap(30);
    const tagLijst = d.getElementById('tagLijst'), tl = tagLijst && !tagLijst.hidden ? tagLijst.textContent : 'dicht';
    zk.value = ''; zk.dispatchEvent(new w.Event('input')); await slaap(30);
    controle('afgerond: "#" in het zoekvak geeft de tags uit Afgerond', /gemeente/.test(tl), tl);
    rij('Bellen').click(); await slaap(30);
    const k = d.getElementById('keuze'), vak = k.querySelector('#lzNotitie');
    const kn = [...k.querySelectorAll('.notknop')].map((x) => x.getAttribute('aria-label')).join();
    { const dkn = k.querySelector('.notknop[aria-label="Datum bovenaan"]'); if (dkn) dkn.click(); } await slaap(10);
    const dk = w.eval('notitieDatum(new Date())');
    controle('afgerond bewerken: notitieveld met de notitie, Datum en Tag erboven; Datum zet een nieuwe eerste regel', kn === 'Datum bovenaan,Tag' && vak.value === dk + '\nteruggebeld, nummer 123 #gemeente', kn + ' ' + JSON.stringify(vak.value));
    vak.value = 'aanvulling'; k.querySelector('#lzOpslaan').click(); await slaap(1700); await rust(600);
    const na = w.eval("[...model.afgerond.values()].find((x) => x.naam === 'Bellen').notitie");
    const regelNa = (R(od.bestanden['thuis.json'].tekst).match(/^afgerond;Bellen;.*$/m) || [''])[0];
    controle('afgerond bewerken: Opslaan bewaart de notitie; datum en herhaling blijven', na === 'aanvulling' && /notitie=aanvulling/.test(regelNa) && /datum=2026-11-28/.test(regelNa) && /herhaal=week/.test(regelNa), regelNa);
    w.eval("handelen([...model.acties.values()].filter((a) => a.naam === 'Bellen').map((a) => ({ actie: 'weg', soort: 'actie', id: a.id })))"); await slaap(30);
    w.eval("logOpnieuw('afgerond', [...model.afgerond.values()].find((x) => x.naam === 'Bellen').id)"); await slaap(30);
    const nieuw = w.eval("JSON.stringify([...model.acties.values()].filter((a) => a.naam === 'Bellen').map((a) => [a.notitie || '', a.datum || '']))");
    controle('afgerond: Opnieuw (actie bestaat niet meer) maakt een actie met de notitie en datum van toen (nog niet klaar)', nieuw === JSON.stringify([['aanvulling', '2026-11-28']]), nieuw);
    w.close();
  }
  /* 5z12. Afmelden wist alles van deze telefoon. */
  if (deel('5z12 instellingen: afmelden wist alles van deze telefoon.')) {
    const odU = onedrive('winkel;Plus\nartikel;Melk;op=2026-11-20T10:00\n');
    const wU = await start(odU, { mandje: [{ id: 'x1234', naam: 'Kaas' }], favorieten: ['abc12'], doenStandaard: 'maand', logboek: ['2026-11-23 10:00 · test'] });
    await rust(800);
    wU.eval('sync.bezig = true; afmelden()'); await slaap(50);
    controle('afmelden tijdens een sync: eerst even geduld, niets gewist', /Even geduld/.test((wU.document.getElementById('m-afmelden') || {}).textContent || '') && !!(await wU.eval("kvLees('auth')")));
    wU.eval('sync.bezig = false; afmelden()'); await slaap(300);
    const over = await wU.eval("(async () => { const uit = []; for (const k of ALLE_SLEUTELS) if (await kvLees(k) !== null) uit.push(k); return uit.join(); })()");
    controle('afmelden: alle sleutels weg, ook mandje, favorieten en logboek', over === '' && wU.eval('boodschappenStand.mandje.size') === 0 && wU.eval('doen.standaard') === 'alles', over);
    wU.close();
  }

  /* 5z13. terugzetten met een verdachte klok weigert; backups blijven. */
  if (deel('5z13 sync: terugzetten met een verdachte klok weigert; backups blijven.')) {
    const odZ = onedrive('artikel;Melk\n');
    odZ.zet('backups/thuis_backup_20261101.json', odZ.bestanden['thuis.json'].tekst);
    /* De klok van de telefoon loopt ruim een jaar voor: de server geeft steeds een tijd van 400 dagen eerder. */
    odZ.serverNu = new Date(Date.now() - 400 * 864e5).toISOString();
    odZ.zet('thuis.json', odZ.bestanden['thuis.json'].tekst);
    const wZ = await start(odZ); await rust(2500);
    const ok = await wZ.eval("terugzetten(" + JSON.stringify(odZ.bestanden['backups/thuis_backup_20261101.json'].tekst) + ", true)");
    const mZ = wZ.document.getElementById('m-terug');
    controle('terugzetten met verdachte klok: geweigerd, backups blijven', ok === false && !!mZ && /datum van deze telefoon/.test(mZ.textContent) && !!odZ.bestanden['backups/thuis_backup_20261101.json'] && !odZ.bestanden['thuis_voor_terugzetten.json'], mZ ? mZ.textContent : '');
    wZ.close();
  }

  /* 5z14. actie- en winkeleditor draaien een wijziging van de ander niet terug. */
  if (deel('5z14 sync: actie- en winkeleditor draaien een wijziging van de ander niet terug')) {
    const d = (n) => datumTekstT(n);
    const odP = onedrive('winkel;Gamma\nactie;Filter;datum=' + d(-1) + ';herhaal=week\n');
    const wP = await start(odP); await rust(800); const dP = wP.document;
    const aid = wP.eval("acties.find((a) => a.naam === 'Filter').id");
    dP.getElementById('tab-doen').click(); await slaap(50);
    wP.eval("actieOpenen('" + aid + "')");
    const nt = dP.getElementById('actieNotitie');
    { const e = new wP.KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }); nt.dispatchEvent(e);
      controle('actie-editor: Enter in Notitie = nieuwe regel, scherm blijft', !e.defaultPrevented && !dP.getElementById('actieScherm').hidden && nt.getAttribute('enterkeyhint') === 'enter'); }
    nt.value = 'grote maat'; nt.dispatchEvent(new wP.Event('input'));
    const j = JSON.parse(odP.bestanden['thuis.json'].tekst); j.acties[aid].datum = d(6); j.acties[aid].klaar = d(0) + 'T09:00'; odP.zet('thuis.json', JSON.stringify(j));
    wP.eval('planSync(0)'); await slaap(1200);
    dP.getElementById('actieOpslaan').click(); await rust(2500);
    const regel = R(odP.bestanden['thuis.json'].tekst).split('\n').find((x) => x.startsWith('actie;Filter'));
    controle('actie-editor: alleen mijn notitie, de nieuwe datum van de ander blijft', regel.includes('datum=' + d(6)) && regel.includes('notitie=grote maat'), regel);
    dP.getElementById('tab-winkels').click(); await slaap(50);
    const wid = wP.eval("winkels.find((x) => x.naam === 'Gamma').id");
    wP.eval("winkelOpenen('" + wid + "')"); await slaap(50);
    dP.querySelector('#winkelDetail .bewerk').click(); await slaap(50);
    const j2 = JSON.parse(odP.bestanden['thuis.json'].tekst); j2.winkels[wid].notitie = 'za tot 17:00'; odP.zet('thuis.json', JSON.stringify(j2));
    wP.eval('planSync(0)'); await slaap(1200);
    dP.getElementById('bewerkNaam').value = 'Gamma Arnhem';
    dP.querySelector('#keuze .knop').click(); await rust(2500);
    const wr = R(odP.bestanden['thuis.json'].tekst).split('\n').find((x) => x.startsWith('winkel;'));
    controle('winkel-editor: alleen de naam, de notitie van de ander blijft', /^winkel;Gamma Arnhem;.*notitie=za tot 17:00/.test(wr), wr);
    wP.close();
  }

  /* 5z15. bestand opnieuw aangemaakt met een nieuwe id → gewoon verder, geen "weg". */
  if (deel('5z15 sync: bestand opnieuw aangemaakt met een nieuwe id → gewoon verder, geen "weg"')) {
    const odI = onedrive('artikel;Melk\n');
    const wI = await start(odI); await rust(800);
    const tekstI = odI.bestanden['thuis.json'].tekst;
    odI.nieuweIds = true; delete odI.bestanden['thuis.json']; odI.zet('thuis.json', (() => { const j = JSON.parse(tekstI); j.artikelen.brd01 = { naam: 'Brood', soort: 'eenmalig' }; return JSON.stringify(j); })());
    wI.eval('planSync(0)'); await slaap(1000);
    const mO = wI.document.getElementById('m-bestandnieuw');
    controle('nieuwe id: geen melding "weg", wel de vraag met twee keuzes', !wI.document.getElementById('m-weg') && !!mO && /opnieuw aangemaakt/.test(mO.textContent) && /Mijn lijst terugzetten/.test(mO.textContent) && /Nieuwe lijst gebruiken/.test(mO.textContent), mO && mO.textContent);
    controle('nieuwe id: tot de keuze niets overgenomen, eigen lijst apart bewaard', !wI.eval("artikelen.some((a) => a.naam === 'Brood')") && !!vanTelefoon(odI) && !!odI.bestanden['thuis_vantelefoon_' + wI.eval('bezig.id + "_" + bezigNaamNu()') + '.json'] && /Melk/.test(R(vanTelefoon(odI).tekst)) && !/Brood/.test(R(vanTelefoon(odI).tekst)));
    wI.eval('planSync(0)'); await slaap(800);
    controle('nieuwe id: nog een ronde, nog steeds niets overgenomen of geschreven', !wI.eval("artikelen.some((a) => a.naam === 'Brood')") && /Brood/.test(R(odI.bestanden['thuis.json'].tekst)));
    [...mO.querySelectorAll('button')].find((b) => b.textContent === 'Nieuwe lijst gebruiken').click(); await rust(1500);
    controle('nieuwe id: Nieuwe lijst gebruiken → nieuwe inhoud binnen, geen tweede melding', wI.eval("artikelen.some((a) => a.naam === 'Brood')") && wI.eval('kopie.fileId') === odI.bestanden['thuis.json'].id && !wI.document.getElementById('m-bestandnieuw'), [wI.eval('kopie.fileId'), odI.bestanden['thuis.json'].id, !!wI.document.getElementById('m-bestandnieuw')].join());
    wI.close();
  }

  /* 5z15b. Opnieuw aangemaakt, kiezen voor de eigen lijst: die komt terug in thuis.json. */
  if (deel('5z15b sync: Opnieuw aangemaakt: Mijn lijst terugzetten')) {
    const odJ = onedrive('artikel;Melk\n');
    const wJ = await start(odJ); await rust(800);
    odJ.nieuweIds = true; delete odJ.bestanden['thuis.json'];
    odJ.zet('thuis.json', J('artikel;Brood\n'));
    wJ.eval('planSync(0)'); await slaap(1000);
    const mJ = wJ.document.getElementById('m-bestandnieuw');
    [...mJ.querySelectorAll('button')].find((b) => b.textContent === 'Mijn lijst terugzetten').click(); await rust(2500);
    controle('opnieuw aangemaakt: Mijn lijst terugzetten → Melk weer in thuis.json, melding "teruggezet"', /Melk/.test(R(odJ.bestanden['thuis.json'].tekst)) && wJ.eval("artikelen.some((a) => a.naam === 'Melk')") && !wJ.eval("artikelen.some((a) => a.naam === 'Brood')") && !wJ.document.getElementById('m-bestandnieuw') && /deze telefoon/.test((wJ.document.querySelector('[id^="m-teruggezet-"]') || {}).textContent || ''), JSON.stringify([R(odJ.bestanden['thuis.json'].tekst), wJ.eval('artikelen.map((a) => a.naam).join()'), !!wJ.document.getElementById('m-bestandnieuw'), (wJ.document.querySelector('[id^="m-teruggezet-"]') || {}).textContent]));
    wJ.close();
  }

  /* 5z15c. Foutcodes als tekst; 429 met Retry-After: niet eerder opnieuw proberen. */
  if (deel('5z15c sync: Foutcodes als tekst en Retry-After')) {
    const odC = onedrive('artikel;Melk\n');
    const wC = await start(odC); await rust(800);
    controle('codeTekst: 507, 423, 503 en een onbekende code', wC.eval('codeTekst(507)') === 'OneDrive is vol (507)' && wC.eval('codeTekst(423)') === 'thuis.json is even in gebruik (423)' && wC.eval('codeTekst(503)') === 'OneDrive is even niet bereikbaar (503)' && wC.eval('codeTekst(418)') === 'code 418' && wC.eval('foutUitleg(429)') === ' (OneDrive vraagt om even te wachten (429)).');
    odC.foutStatus = 429; odC.retryAfter = 120; odC.foutKeer = 1;
    wC.eval('planSync(0, true)'); await rust(1500);
    controle('429: de fout in gewone woorden', /OneDrive vraagt om even te wachten \(429\)/.test(wC.eval('sync.fout')), wC.eval('sync.fout'));
    const over = wC.eval('sync.drukTot - Date.now()');
    controle('429 met Retry-After 120: de volgende poging pas na 2 minuten', over > 100000 && over <= 120000, over);
    await slaap(50);
    const wolk = () => wC.document.getElementById('wolkTekst').textContent + '|' + wC.document.getElementById('wolkTeken').getAttribute('d');
    controle('wolkje: OneDrive vraagt te wachten → "even wachten" met een klokje (niet "niet gelukt")', wolk() === 'even wachten|M12 11v2.5l1.5 1', wolk());
    wC.eval("sync.offline = true; tekenWolk()"); await slaap(50);
    controle('wolkje: offline → een streep erdoor', /^offline/.test(wolk()) && wolk().endsWith('|M4 4l16 16'), wolk());
    const naam = () => wC.document.getElementById('wolk').getAttribute('aria-label');
    controle('wolkje: de naam zegt de stand (met de fout) en waar een tik heen gaat', /^Offline \(.*429.*\), naar Instellingen$/.test(naam()), naam());
    wC.eval("window.__w = [sync.fout, sync.drukTot, sync.laatst]; sync.offline = false; sync.fout = ''; sync.drukTot = 0; sync.laatst = new Date(2026, 10, 30, 10, 42).getTime(); tekenWolk()");
    await slaap(50);
    controle('… bijgewerkt: "Bijgewerkt 10:42, naar Instellingen"', naam() === 'Bijgewerkt 10:42, naar Instellingen', naam());
    wC.eval("[sync.fout, sync.drukTot, sync.laatst] = window.__w; tekenWolk()"); await slaap(50);
    const n = odC.verzoeken.length;
    wC.eval('planSync(0, true)'); await slaap(800);
    controle('429: binnen de wachttijd geen nieuw verzoek', odC.verzoeken.length === n, odC.verzoeken.slice(n).join());
    wC.eval('sync.drukTot = Date.now()'); wC.eval('planSync(0, true)'); await rust(1500);
    controle('na de wachttijd weer gewoon', odC.verzoeken.length > n && !wC.eval('sync.fout'), wC.eval('sync.fout'));
    /* Retry-After als datum (HTTP-datum), en de langste wachttijd telt. */
    odC.foutStatus = 503; odC.retryAfter = new Date(Date.now() + 300000).toUTCString(); odC.foutKeer = 1;
    wC.eval('planSync(0, true)'); await rust(1500);
    const over2 = wC.eval('sync.drukTot - Date.now()');
    controle('503 met Retry-After als datum (over 5 minuten): zo lang wachten', over2 > 280000 && over2 <= 300000, over2);
    const r = wC.eval("[wachtVanServer('30', 0), wachtVanServer('', 0), wachtVanServer('onzin', 0), wachtVanServer('9999', 0)].join()");
    controle('Retry-After: seconden, leeg, onzin, hooguit 10 minuten', r === '30000,0,0,600000', r);
    wC.eval('sync.drukTot = Date.now() + 400000'); odC.foutStatus = 429; odC.retryAfter = 60; odC.foutKeer = 1;
    wC.eval('graph("/drives/D/items/MAP").catch(() => {})'); await slaap(50);
    const over3 = wC.eval('sync.drukTot - Date.now()');
    controle('een kortere Retry-After maakt de wachttijd niet korter', over3 > 390000, over3);
    wC.close();
  }

  /* 5z15d. Ongedaan maken van terugzetten tijdens een lopende ronde: wachten, niet weigeren; mislukt het, dan komt de knop terug. */
  if (deel('5z15c3 sync: een volle map in pagina\'s (@odata.nextLink)')) {
    const od = onedrive('artikel;Melk\n');
    for (let i = 0; i < 7; i++) od.zet('los' + i + '.txt', 'x');
    od.zet('thuis_bezig_abcd1234_Anna.json', '{}');
    const w = await start(od); await rust(300);
    od.perPagina = 3;
    const namen = await w.eval("kvGet('map').then((m) => OPSLAG.lijst(m)).then((l) => l.map((i) => i.naam).sort().join())");
    od.perPagina = 0;
    controle('maplijst over meer pagina\'s: alles (ook wat op de laatste pagina staat)', /thuis_bezig_abcd1234_Anna\.json/.test(namen) && namen.split(',').length === 9, namen);
    w.close();
  }
  if (deel('5z15c4 app: sneltoetsen op de laptop (Ctrl+Enter, Alt+cijfer)')) {
    const w = await start(onedrive('artikel;Melk\nwinkel;Plus\n')); await rust(300); const d = w.document;
    const toets = (el, o) => el.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, o)));
    toets(d.body, { key: '4', code: 'Digit4', altKey: true }); await slaap(30);
    controle('Alt+4: naar Doen', !d.getElementById('scherm-doen').hidden);
    w.eval("toonScherm('artikelen'); artikelOpenen(artikelen[0].id)"); await slaap(30);
    const nv = d.getElementById('artikelNaam'); nv.value = 'Volle melk'; nv.dispatchEvent(new w.Event('input'));
    toets(nv, { key: 'Enter', ctrlKey: true }); await slaap(40);
    controle('Ctrl+Enter in Artikel bewerken: opgeslagen', w.eval("artikelen.some((a) => a.naam === 'Volle melk')") && !w.eval('artikelBewerk.id'));
    w.eval("bevestigPaneel({ titel: 'Zeker?', opJa: () => { window.__ja = 1; } })"); await slaap(20);
    toets(d.body, { key: 'Enter', ctrlKey: true }); await slaap(20);
    controle('Ctrl+Enter in een vraag: niets (geen per ongeluk bevestigen)', !w.eval('window.__ja') && !!d.getElementById('keuze'));
    w.eval('sluitKeuze()'); await slaap(20);
    /* De opslaanknop met een vaste klasse (niet "de laatste knop"): in het bewerkpaneel en het paneel van een regel. */
    w.eval("winkelBewerken(winkels[0])"); await slaap(30);
    const bk = d.querySelector('#keuze .bewerkknoppen .knop.opslaan');
    controle('bewerkpaneel: de opslaanknop heeft de klasse opslaan', !!bk && bk.textContent === 'Opslaan', bk && bk.outerHTML);
    w.eval('sluitKeuze()'); await slaap(20);
    /* Alt+cijfer in een tekstveld: geen tabblad (op een Mac typt Option+cijfer een teken). */
    w.eval("toonScherm('artikelen')"); await slaap(20);
    const iv = d.getElementById('invoerTekst'); iv.focus();
    toets(iv, { key: '¡', code: 'Digit4', altKey: true }); await slaap(30);
    controle('Alt+4 in een tekstveld: blijft op Artikelen', d.getElementById('scherm-doen').hidden && !d.getElementById('scherm-artikelen').hidden);
    /* Versies vergelijken als getal: een kortere maar nieuwere tekst telt niet als nieuwer (FFFFFF < 1352955 hex). */
    controle('verstuurbaar: formaat als getal, niet als tekst', w.eval("verstuurbaar([{ actie: 'zet', f: 'FFFFFF-001' }, { actie: 'zet', f: 'FFFFFFF-001' }])") === 1,
      w.eval("verstuurbaar([{ actie: 'zet', f: 'FFFFFF-001' }, { actie: 'zet', f: 'FFFFFFF-001' }])"));
    /* Wat al getoond is (nieuw): een eigen naam, geen tabblad. */
    controle('gezien: getoond (regels), geen tabInBeeld', w.eval("gezien.getoond instanceof Set && !('tabInBeeld' in gezien)"));
    w.close();
  }
  if (deel('5z15c5 sync: een veel te groot bestand wordt niet gedownload')) {
    const od = onedrive('artikel;Melk\n'); const w = await start(od); await rust(300);
    od.zet('thuis.json', J('artikel;Kaas\n') + ' '.repeat(5000100));
    const n = od.verzoeken.length;
    w.eval('planSync(0, true)'); await rust(1500);
    controle('thuis.json groter dan 5 MB: fout "te groot", geen download', /te groot/.test(w.eval('sync.fout')) && !od.verzoeken.slice(n).some((v) => v.includes('download.test')),
      w.eval('sync.fout'));
    w.close();
  }
  if (deel('5z15c6 app: toegankelijk: Tab vanuit een tekstveld, Ongedaan maken pauzeert met de focus erop')) {
    const w = await start(onedrive('artikel;Melk;op=2026-11-20T10:00\nartikel;Kaas\n')); await rust(300); const d = w.document;
    const vak = d.getElementById('invoerTekst'); vak.focus();
    vak.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    controle('Tab vanuit een tekstveld: de focusrand gaat aan', d.documentElement.classList.contains('toets'));
    w.eval("ongedaanMelding('Proef weg.', [])"); await slaap(20);
    const m = () => [...d.querySelectorAll('.melding')].find((x) => /Proef weg/.test(x.textContent));
    m().querySelector('button').focus(); await slaap(8000);
    controle('Ongedaan maken met de focus erop: blijft staan (na 8 s), aftelbalkje gepauzeerd', !!m() && m().classList.contains('pauze'));
    m().querySelector('button').blur(); d.body.focus(); await slaap(8000);
    controle('… focus weg: daarna toch weg', !m());
    w.eval("bevestigPaneel({ titel: 'Zeker?', opJa: () => {} })"); await slaap(20);
    const achter = () => [...d.body.children].filter((x) => x.id !== 'keuze' && x.id !== 'tagLijst');
    controle('paneel open: de rest van de pagina onbereikbaar (inert)', achter().every((x) => x.inert === true));
    w.eval('sluitKeuze()'); await slaap(20);
    controle('paneel dicht: weer bereikbaar', achter().every((x) => !x.inert));
    w.eval("toonScherm('doen')"); await slaap(20);
    controle('de titel van het venster noemt het tabblad', d.title === 'Thuis · Doen', d.title);
    controle('de balken onderin met een zoekvak zijn een zoekgebied (role=search)', ['balk-artikelen', 'balk-log', 'balk-boodschappen', 'balk-doen', 'balk-winkels']
      .every((id) => d.getElementById(id).getAttribute('role') === 'search'));
    w.close();
  }
  if (deel('5z15c7 app: toegankelijk: focus blijft na een tik in de lijst, en de schermlezer hoort wat er gebeurde')) {
    const op = '2026-11-20T10:00';
    const w = await start(onedrive('artikel;Appel;op=' + op + '\nartikel;Brood;op=' + op + '\n')); await rust(300); const d = w.document;
    w.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    const knop = d.querySelector('#lijst .item .rondje'); knop.focus(); knop.click(); await slaap(80);
    const a = d.activeElement;
    controle('van de lijst gehaald met het toetsenbord: de focus staat weer op een rondje in de lijst (niet op body)', !!a && a.classList.contains('rondje') && !!a.closest('#lijst'),
      a && (a.id || a.className || a.tagName));
    controle('… en de schermlezer hoort "Appel van de lijst"', d.getElementById('gesproken').textContent === 'Appel van de lijst', d.getElementById('gesproken').textContent);
    /* Aankopen openen en sluiten: de focus gaat mee en komt terug op de knop. */
    w.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'k1111', naam: 'Kaas', tijd: '2026-11-20T10:00' }])");
    w.eval("toonScherm('boodschappen')"); await slaap(30);
    const naar = d.getElementById('naar-aankoop'); naar.focus(); naar.click(); await slaap(60);
    controle('Aankopen openen: de focus op de terugknop van het scherm', !!d.activeElement && d.activeElement.classList.contains('terug'), d.activeElement && d.activeElement.className);
    d.activeElement.click(); await slaap(60);
    controle('Aankopen sluiten: de focus terug op de knop Aankopen', d.activeElement && d.activeElement.id === 'naar-aankoop', d.activeElement && (d.activeElement.id || d.activeElement.tagName));
    /* Escape in een open winkel: terug naar het overzicht. */
    nieuweWinkel(w, 'wesc1'); w.eval("toonScherm('winkels'); winkelOpenen('wesc1')"); await slaap(30);
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await slaap(100);
    controle('Escape in een open winkel: dicht', !w.eval('winkelsStand.open'));
    w.eval("toonScherm('boodschappen'); logOpenen('aankoop')"); await slaap(30);
    const kr = d.querySelector('#aankopenScherm .aankooprij[data-id="k1111"]');
    w.eval('veegActies(arguments[0]).links()'.replace('arguments[0]', "document.querySelector('#aankopenScherm .aankooprij[data-id=\"k1111\"]')")); await slaap(30);
    controle('Aankopen: naar links vegen opent het venster van de regel (niet meteen weg)', !!kr && !!d.getElementById('keuze') && w.eval("model.aankopen.has('k1111')"));
    controle('het venster van een regel heet logRegelPaneel (opent, verwijdert niet)', w.eval("typeof logRegelPaneel === 'function' && typeof logRegelWeg === 'undefined'"));
    w.eval('sluitKeuze(); logSluiten()'); await slaap(20);
    controle('klappijl: een vaste naam, open of dicht via aria-expanded (niet dubbel voorgelezen)', w.eval("[klapPijl('Zuivel', true), klapPijl('Zuivel', false)].map((p) => p.getAttribute('aria-label') + '/' + p.getAttribute('aria-expanded')).join()") === 'Zuivel/true,Zuivel/false');
    controle('koppen: Op de lijst en de afdelingen in Boodschappen zijn koppen voor een schermlezer', d.getElementById('lijstKop').getAttribute('role') === 'heading' &&
      w.eval("klapbareKop({ klasse: 'afdkop', titel: 'Zuivel', tal: '1', open: true, klik() {} }).getAttribute('aria-level')") === '3');
    w.close();
  }
  if (deel('5z15c2 sync: twee vensters vernieuwen de aanmelding één keer (slot)')) {
    const od = onedrive('artikel;Melk\n'); const g = new (require('fake-indexeddb').IDBFactory)();
    const A = await start(od, undefined, g), B = await start(od, undefined, g);
    /* Een gedeeld slot zoals navigator.locks (jsdom heeft het niet). */
    const sloten = new Map();
    const locks = { request: (naam, o, f) => {
      if (typeof o === 'function') { f = o; o = {}; }
      if (o.ifAvailable && sloten.get(naam + '#bezig')) return Promise.resolve(f(null));
      const vorige = sloten.get(naam) || Promise.resolve();
      const nu = vorige.then(() => { sloten.set(naam + '#bezig', true); return f({ name: naam }); }).finally(() => sloten.set(naam + '#bezig', false));
      sloten.set(naam, nu.catch(() => {})); return nu;
    } };
    for (const w of [A, B]) Object.defineProperty(w.navigator, 'locks', { value: locks, configurable: true });
    await A.eval("kvSet('auth', Object.assign({}, KV_GEHEUGEN.get('auth') || {}, { access: 'oud', accessTot: 0, refresh: 'r' }))");
    A.eval('KV_GEHEUGEN.clear()'); B.eval('KV_GEHEUGEN.clear()');
    const n = od.verzoeken.filter((v) => v.includes('/oauth2/')).length;
    await Promise.all([A.eval('toegang()'), B.eval('toegang()')]);
    const m = od.verzoeken.filter((v) => v.includes('/oauth2/')).length - n;
    controle('twee vensters tegelijk een verlopen code: één vernieuwing bij Microsoft', m === 1, String(m));
    /* Vers lezen (kvVers): wat een ander venster opsloeg, ook in het geheugen van dit venster. */
    await A.eval("kvSet('map', { driveId: 'D', itemId: 'ANDER', naam: 'ander' })");
    const vers = await B.eval("kvVers('map').then((m) => m.itemId + '|' + KV_GEHEUGEN.get('map').itemId)");
    controle('kvVers: vers uit de opslag en het geheugen bijgewerkt', vers === 'ANDER|ANDER', vers);
    A.close(); B.close();
  }
  if (deel('5z15d sync: Ongedaan maken van terugzetten tijdens een ronde')) {
    const BACKUP = J('artikel;Thee;soort=wekelijks\n');
    const od = onedrive('artikel;Melk;soort=wekelijks\n');
    const w = await start(od); await rust(1500); const d = w.document;
    let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
    w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
    d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(50);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(50);
    on = true; w.eval('planSync(0, true)'); await rust(2500);
    /* De ronde ná het terugzetten (die Koffie verstuurt) houden we vast bij het schrijven, zodat Ongedaan maken zeker
       tijdens een lopende ronde komt (niet afhankelijk van hoe snel de rest loopt). */
    let puts = 0, vrij = null;
    const echt = od.fetch; od.fetch = async (url, init) => { if (init && init.method === 'PUT' && /\/items\/id-thuis\.json\/content/.test(url) && ++puts === 2) await new Promise((r) => { vrij = r; }); return echt(url, init); };
    [...d.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click();
    for (let i = 0; i < 200 && !d.querySelector('[id^="m-teruggezet-"]'); i++) await slaap(25);
    for (let i = 0; i < 200 && !vrij; i++) await slaap(25);
    const bezig = w.eval('sync.bezig');
    [...d.querySelector('[id^="m-teruggezet-"]').querySelectorAll('button')].find((b) => b.textContent.startsWith('Ongedaan')).click();
    await slaap(300); if (vrij) vrij();
    await slaap(4000); await rust(8000);
    const t = R(od.bestanden['thuis.json'].tekst), mt = d.getElementById('m-terug');
    controle('ongedaan tijdens een ronde: gewacht en gelukt, Melk terug, Koffie blijft', bezig && /^artikel;Melk;/m.test(t) && /^artikel;Koffie;/m.test(t) && !/^artikel;Thee;/m.test(t) && !!mt && /ongedaan gemaakt/.test(mt.textContent), JSON.stringify([bezig, t, mt && mt.textContent]));
    od.fetch = echt;
    /* Mislukt: de stand van vóór het terugzetten is weg → melding, en de knop komt terug met nieuwe tijd. */
    w.eval('window.__b2 = ' + JSON.stringify(J('artikel;Thee;soort=wekelijks\n'))); await w.eval("terugzetten(window.__b2, true).then((ok) => ok && teruggezetMelding('test'))"); await rust(2500);
    delete od.bestanden['thuis_voor_terugzetten.json'];
    [...d.querySelector('[id^="m-teruggezet-"]').querySelectorAll('button')].find((b) => b.textContent.startsWith('Ongedaan')).click();
    await rust(2500); await slaap(100);
    const terug = d.querySelector('[id^="m-teruggezet-"]');
    controle('ongedaan mislukt: foutmelding en de knop Ongedaan maken staat er weer', !!terug && /Ongedaan maken/.test(terug.textContent) && /niet gelukt/.test((d.getElementById('m-terug') || {}).textContent || ''), (d.getElementById('m-terug') || {}).textContent);
    await slaap(6600);
    controle('ongedaan mislukt: de teruggekomen knop verdwijnt na 6 s', !d.querySelector('[id^="m-teruggezet-"]'));
    /* Mislukt in terugzetten zelf (OneDrive even niet bereikbaar): ook dan komt de knop terug. */
    await w.eval("terugzetten(window.__b2, true).then((ok) => ok && teruggezetMelding('test'))"); await rust(2500);
    od.zet('thuis_voor_terugzetten.json', J('artikel;Melk;soort=wekelijks\n'));
    const echt2 = od.fetch; let eenmaal = false;
    od.fetch = async (url, init) => { if (!eenmaal && /items\/id-thuis\.json(\?|$)/.test(url) && !(init && init.method)) { eenmaal = true; od.foutStatus = 503; od.foutKeer = 1; } return echt2(url, init); };
    [...d.querySelector('[id^="m-teruggezet-"]').querySelectorAll('button')].find((b) => b.textContent.startsWith('Ongedaan')).click();
    await rust(2500); await slaap(100); od.fetch = echt2;
    controle('ongedaan mislukt bij OneDrive (503): de knop staat er weer', eenmaal && !!d.querySelector('[id^="m-teruggezet-"]') && /503/.test((d.getElementById('m-terug') || {}).textContent || ''), (d.getElementById('m-terug') || {}).textContent);
    w.close();
  }

  /* 5z15e. Backups: ook de stand van vóór het terugzetten en de lijst van bij opnieuw aanmaken, in een eigen groep. */
  if (deel('5z15h instellingen: Backups: een backup in een ouder formaat zonder omzetting')) {
    const od = onedrive('artikel;Melk\n');
    od.zet('backups/thuis_backup_20261129.json', JSON.stringify({ versie: '1352900-001', artikelen: { mel01: { naam: 'Melk' } } }));
    const w = await start(od); await rust(1500); const d = w.document;
    await w.eval('backupsOpenen()'); await rust(1500);
    d.querySelector('#backupScherm .backuprij').click(); await rust(1500);
    const k = d.getElementById('keuze');
    controle('backup in een ouder formaat: "ouder formaat", niet terug te zetten', !!k && /Niet terug te zetten\s*ouder formaat/.test(k.textContent), k && k.textContent);
    w.close();
  }
  if (deel('5z15e instellingen: Backups: groep Overig')) {
    const od = onedrive('artikel;Melk\n');
    od.zet('backups/thuis_backup_20261129.json', J('artikel;Melk\n'));
    od.zet('thuis_voor_terugzetten.json', J('artikel;Melk\nartikel;Peper\n'));
    /* Per telefoon een eigen bestand (twee telefoons overschrijven elkaars lijst niet); een oud los bestand telt niet mee. */
    od.zet('thuis_vantelefoon_abcd1234_Anna.json', J('artikel;Zout\n')); od.zet('thuis_vantelefoon_efgh5678_Bob.json', J('artikel;Peper\n'));
    od.zet('thuis_van_deze_telefoon.json', J('artikel;Suiker\n'));
    const w = await start(od); await rust(1500); const d = w.document;
    await w.eval('backupsOpenen()'); await rust(1500);
    const groepen = [...d.querySelectorAll('#backupScherm .backupgroep')];
    const ov = groepen.find((g) => g.querySelector('h3').textContent === 'Overig');
    const rijen = ov ? [...ov.querySelectorAll('.backuprij .nm')].map((x) => x.firstChild.textContent) : [];
    controle('backups: groep Overig met Vóór het terugzetten en Bij opnieuw aanmaken per telefoon', rijen.join('|') === 'Vóór het terugzetten|Bij opnieuw aanmaken · Anna|Bij opnieuw aanmaken · Bob' && ov.querySelector('.tal').textContent === '3', rijen.join('|'));
    controle('backups: het aantal telt alleen de dagbackups', d.getElementById('backupAantal').textContent === '1', d.getElementById('backupAantal').textContent);
    ov.querySelectorAll('.backuprij')[1].click(); await rust(1500);
    const k = d.getElementById('keuze');
    controle('backups: Bij opnieuw aanmaken openen toont de inhoud en kan terug', !!k && k.querySelector('h3').textContent === 'Bij opnieuw aanmaken · Anna' && !k.querySelector('.knop').disabled && /Artikelen1/.test(k.querySelector('#backupInhoud').textContent.replace(/\s/g, '')), k && k.textContent);
    k.querySelector('.knop').click(); await rust(2500);
    controle('backups: teruggezet, Zout in thuis.json, melding met de naam', /^artikel;Zout/m.test(R(od.bestanden['thuis.json'].tekst)) && /bij opnieuw aanmaken/.test((d.querySelector('[id^="m-teruggezet-"]') || {}).textContent || ''), R(od.bestanden['thuis.json'].tekst));
    w.close();
  }

  /* 5z15f. Een aankoop wijzigen in Aankopen: de lijst wordt bijgewerkt en zoeken vindt de nieuwe naam. */
  if (deel('5z15f boodschappen: Aankoop wijzigen: lijst en zoeken bij')) {
    const od = onedrive('winkel;Plus\nwinkel;AH\nartikel;Melk;soort=wekelijks;op=2026-11-29T10:00\n');
    const w = await start(od, { weergave: { winkelTal: true, aankoopWinkel: true } }); await rust(1500); const d = w.document;
    w.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen(bouwAfvinken(a, { nu: '2026-11-30T09:00', aankoop: 'ak001', winkel: winkels.find((x) => x.naam === 'Plus').id })); })()");
    await rust(2500);
    w.eval("logOpenen('aankoop')"); await slaap(100);
    const rijTekst = () => [...d.querySelectorAll('#aankopenScherm .aankooprij')].map((r) => r.textContent).join(' | ');
    const z = d.getElementById('logZoek'); z.value = 'mel'; z.dispatchEvent(new w.Event('input')); await slaap(50);
    z.value = ''; z.dispatchEvent(new w.Event('input')); await slaap(50);
    const voor = rijTekst();
    w.eval("(() => { const st = { naam: 'Karnemelk', datum: '2026-11-30', tijd: '09:00', winkel: winkels.find((x) => x.naam === 'AH').id, onzeker: '' }; logOpslaan('aankoop', 'ak001', st); sluitKeuze(); })()");
    await slaap(100);
    controle('aankoop gewijzigd: de regel toont meteen de nieuwe naam en winkel', voor === 'MelkPlus' && rijTekst() === 'KarnemelkAH', voor + ' → ' + rijTekst());
    z.value = 'karne'; z.dispatchEvent(new w.Event('input')); await slaap(50);
    controle('aankoop gewijzigd: zoeken vindt de nieuwe naam', rijTekst() === 'KarnemelkAH', rijTekst());
    z.value = ''; z.dispatchEvent(new w.Event('input')); await slaap(50);
    w.eval("(() => { const st = { naam: 'Karnemelk vol', datum: '2026-11-30', tijd: '09:00', winkel: winkels.find((x) => x.naam === 'AH').id, onzeker: '' }; logOpslaan('aankoop', 'ak001', st); sluitKeuze(); })()");
    await slaap(100);
    controle('aankoop: alleen de naam gewijzigd, ook bijgewerkt', rijTekst() === 'Karnemelk volAH', rijTekst());
    w.eval("(() => { const st = { naam: 'Karnemelk', datum: '2026-11-30', tijd: '09:00', winkel: winkels.find((x) => x.naam === 'AH').id, onzeker: '' }; logOpslaan('aankoop', 'ak001', st); sluitKeuze(); })()");
    await slaap(100);
    w.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((x) => x.naam === 'AH').id, veld: 'naam', oud: 'AH', nieuw: 'Albert Heijn' }])"); await slaap(100);
    controle('winkel hernoemd: de regel in Aankopen toont de nieuwe winkelnaam', rijTekst() === 'KarnemelkAlbert Heijn', rijTekst());
    w.close();
  }

  /* 5z15g. thuis.json verplaatst naar een andere map (op id nog bereikbaar): niet meer schrijven, melding. */
  if (deel('5z15g sync: thuis.json verplaatst naar een andere map (op id nog bereikbaar): niet meer schrijven, melding')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(1500); const d = w.document;
    od.bestanden['thuis.json'].map = 'ANDER';
    const tekst = od.bestanden['thuis.json'].tekst, puts = od.puts;
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(2500);
    const m = d.getElementById('m-verplaatst');
    controle('verplaatst: melding, niets geschreven, wijziging blijft wachten', !!m && /verplaatst naar een andere map/.test(m.textContent) && /gedeelde map thuis/.test(m.textContent) && od.puts === puts && od.bestanden['thuis.json'].tekst === tekst && w.eval('wachtrij.length') === 1, JSON.stringify([m && m.textContent, od.puts - puts, w.eval('wachtrij.length')]));
    delete od.bestanden['thuis.json'].map;
    w.eval('planSync(0, true)'); await rust(2500);
    controle('teruggezet in de map: melding weg, Kaas opgeslagen', !d.getElementById('m-verplaatst') && /Kaas/.test(R(od.bestanden['thuis.json'].tekst)) && w.eval('wachtrij.length') === 0);
    w.close();
  }

  /* 5z16. na lang niet gebruiken één keer peilen; daarna gewoon (geen melding, wekelijks terug). */
  if (deel('5z16 sync: na lang niet gebruiken één keer peilen; daarna gewoon (geen melding, wekelijks terug)')) {
    const odV2 = onedrive('artikel;Melk;soort=wekelijks;gekocht=' + datumTekstT(-40) + 'T09:00\n');
    odV2.serverNu = new Date(Date.now() - 40 * 864e5).toISOString();
    odV2.zet('thuis.json', odV2.bestanden['thuis.json'].tekst);
    odV2.serverNu = undefined;
    const wV2 = await start(odV2); await rust(2500);
    controle('lang niet gebruikt: na één peiling geen klokmelding; wekelijks niet meer vanzelf terug', !wV2.document.getElementById('m-klok') && !/^artikel;Melk;[^\n]*op=/m.test(R(odV2.bestanden['thuis.json'].tekst)), R(odV2.bestanden['thuis.json'].tekst));
    controle('peilen met het eigen klokbestandje: thuis.json niet opnieuw geschreven (geen upload, de ander downloadt niets)',
      !odV2.verzoeken.some((v) => /^PUT .*thuis\.json/.test(v)) && odV2.verzoeken.some((v) => /^PUT .*thuis_klok_/.test(v)), odV2.verzoeken.filter((v) => /^PUT/.test(v)).join(' | '));
    wV2.close();
  }

  /* 5z17. Welke winkel? zonder iets nodig: toch een kop boven de overige winkels. */
  if (deel('5z17 boodschappen: Waar ga je heen? zonder iets nodig: toch een kop boven de overige winkels.')) {
    const odW = onedrive('winkel;Plus\nwinkel;Lidl\nartikel;Hhh;op=2026-11-20T10:00\n');
    const wW = await start(odW); await rust(800);
    wW.document.getElementById('tab-boodschappen').click(); await slaap(30);
    /* Net gekozen (in deze sessie): blijft gekozen, ook al is er bij Plus niets te halen. */
    wW.eval("kiesWinkel(winkels.find((w) => w.naam === 'Plus').id)"); await slaap(30);
    controle('net gekozen winkel zonder iets te halen: blijft gekozen (kop Plus)', wW.document.getElementById('winkelNaam') ? true : wW.eval('!!huidigeWinkel()'), wW.eval('boodschappenStand.id'));
    wW.eval('winkelKiezen()');
    const kop = wW.document.querySelector('#keuze').textContent;
    controle('welke winkel, niets nodig: kop Overige winkels onder Huidig', /Huidig/.test(kop) && /Overige winkels/.test(kop), kop);
    const kz = wW.document.getElementById('keuze');
    controle('titel "Welke winkel?"; ook overige winkels met het winkelsymbool', /Welke winkel\?/.test(kz.querySelector('.kop').textContent) && [...kz.querySelectorAll('.optie')].every((o) => !!o.querySelector('svg')), kz.innerHTML.slice(0, 200));
    wW.close();
    /* Veel artikelen alleen hier: een telling in plaats van namen. */
    const odV = onedrive('winkel;Plus\nwinkel;AH\n' +
      ['Aa', 'Bb', 'Cc'].map((n) => 'artikel;' + n + ';ligt=Plus;op=2026-11-20T10:00\n').join('') + 'artikel;Dd;ligt=Plus|AH;op=2026-11-20T10:00\nartikel;Ee;ligt=AH;op=2026-11-20T10:00\n');
    const wV = await start(odV); await rust(800);
    wV.eval("boodschappenStand.id = ''"); wV.eval('winkelKiezen()');
    const sub = (n) => { const o = [...wV.document.querySelectorAll('#keuze .optie')].find((x) => x.textContent.startsWith(n)); return o && o.querySelector('.sub') ? o.querySelector('.sub').textContent : ''; };
    controle('drie of meer alleen hier: "3 alleen hier"; één: de naam', sub('Plus') === '3 alleen hier' && sub('AH') === 'Ee', sub('Plus') + ' | ' + sub('AH'));
    wV.close();
    /* Een gekozen winkel uit een eerdere sessie (hadIets) waar niets meer te halen is: bij het tekenen vergeten,
       en dan geen "Huidig" in de keuzelijst (zoals op de foto: Plus huidig, alles onder Winkel?). */
    const odX = onedrive('winkel;Plus\nwinkel;Lidl\nwinkel;Jumbo\nartikel;Kaarten;op=2026-11-20T10:00\n');
    const wX = await start(odX); await rust(800);
    wX.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id; boodschappenStand.hadIets = true");
    wX.document.getElementById('tab-boodschappen').click(); await slaap(30);
    wX.eval('tekenBoodschappen()'); await slaap(20);
    controle('eerder gekozen winkel zonder iets te halen: vergeten', wX.eval('boodschappenStand.id') === '', wX.eval('boodschappenStand.id'));
    /* Favorieten: een eigen open groep in "Welke winkel?", de rest ingeklapt onder Overige winkels. */
    wX.eval("winkelsStand.favorieten = [winkels.find((w) => w.naam === 'Lidl').id]; winkelKiezen()"); await slaap(20);
    const koppenX = [...wX.document.querySelectorAll('#keuze .sectiekop, #keuze .klapkop, #keuze .groepkop')].map((k) => k.textContent.trim()).join(' | ');
    const tekstX = wX.document.getElementById('keuze').textContent;
    controle('Welke winkel?: Favorieten (open, met Lidl), dan Overige winkels; geen Huidig', /Favorieten/.test(tekstX) && !/Huidig/.test(tekstX) &&
      tekstX.indexOf('Favorieten') < tekstX.indexOf('Lidl') && tekstX.indexOf('Lidl') < tekstX.indexOf('Overige winkels'), koppenX + ' || ' + tekstX.slice(0, 120));
    wX.eval('sluitKeuze()'); await slaap(20);
    /* Favorieten dicht als er bij geen van hen iets te halen is (wel elders); open zodra een favoriet iets heeft. */
    const favStand = async () => {
      wX.eval('winkelKiezen()'); await slaap(20);
      const u = [...wX.document.querySelectorAll('#keuze .uitklapper')].find((x) => x.firstChild.textContent === 'Favorieten');
      const s = u ? (klapStand(u) === 'false' ? 'dicht' : 'open') : 'geen'; wX.eval('sluitKeuze()'); await slaap(20); return s;
    };
    wX.eval("handelen([{ actie: 'plaats', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Kaarten').id, winkel: winkels.find((w) => w.naam === 'Plus').id, afd: '' }])");
    const favElders = await favStand();
    wX.eval("handelen([{ actie: 'plaats', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Kaarten').id, winkel: winkels.find((w) => w.naam === 'Lidl').id, afd: '' }])");
    const favHier = await favStand();
    controle('Welke winkel?: Favorieten dicht als alleen een andere winkel iets heeft, open zodra een favoriet iets heeft', favElders === 'dicht' && favHier === 'open', favElders + ' / ' + favHier);
    wX.close();
  }

  /* 5z18. herhalen uitzetten bij een eerder afgeronde actie → blijft open. */
  /* 5z18b. De afgeronde kopie van een herhalende actie heeft diens naam: Ongedaan maken na Gedaan leegmaken zet hem
     toch terug (niet op naam samengevoegd met de herhalende). */
  if (deel('5z18b doen: Gedaan leegmaken en Ongedaan maken zet ook de kopie van een herhalende actie terug')) {
    const w = await start(onedrive('actie;Vuilnis;datum=2026-11-30;herhaal=week\nactie;Keuken\n')), d = w.document; await rust(800);
    const kopie = () => w.eval("(() => { const r = [...model.acties.values()].find((x) => x.van); return r ? r.naam + '/' + !!r.klaar : 'geen'; })()");
    w.eval("toonScherm('doen'); actieAfronden(acties.find((a) => a.naam === 'Vuilnis')); actieAfronden(acties.find((a) => a.naam === 'Keuken'))"); await slaap(2500);
    const voor = kopie();
    w.eval("gedaanLeegmaken(acties.filter((a) => !a.open))"); await slaap(50);
    const weg = kopie();
    [...d.querySelectorAll('.melding button')].find((b) => b.textContent.includes('Ongedaan')).click(); await slaap(50);
    controle('Gedaan leegmaken en Ongedaan maken: de kopie van de herhalende actie komt terug', voor === 'Vuilnis/true' && weg === 'geen' && kopie() === voor, [voor, weg, kopie()].join(' | '));
    w.close();
  }
  if (deel('5z18 doen: herhalen uitzetten bij een eerder afgeronde actie → blijft open.')) {
    const odH5 = onedrive('actie;Filter;datum=' + datumTekstT(7) + ';herhaal=week;klaar=' + datumTekstT(-1) + 'T09:00\n');
    const wH5 = await start(odH5); await rust(800);
    const aid = wH5.eval("acties[0].id");
    wH5.document.getElementById('tab-doen').click(); await slaap(30);
    wH5.eval("actieOpenen('" + aid + "')");
    wH5.document.getElementById('herhaalAan').click();
    wH5.document.getElementById('actieOpslaan').click(); await slaap(100);
    controle('herhalen uit bij een eerder afgeronde actie: blijft open', wH5.eval("acties[0].open") === true && !wH5.eval("acties[0].herhaal"));
    wH5.close();
  }

  /* 5z19. venster op de achtergrond overschrijft de wachtrij van het andere niet. */
  if (deel('5z19 sync: venster op de achtergrond overschrijft de wachtrij van het andere ni')) {
    const odL3 = onedrive('artikel;Melk;soort=wekelijks\n');
    const idbL3 = new (require('fake-indexeddb').IDBFactory)();
    const voeg = (w, n) => { const i = w.document.getElementById('invoerTekst'); i.value = n; i.dispatchEvent(new w.Event('input')); w.document.getElementById('invoerPlus').click(); };
    const A = await start(odL3, null, idbL3); const Bw = await start(odL3, null, idbL3); await slaap(1500);
    voeg(A, 'Appels'); await slaap(100);
    Bw.document.dispatchEvent(new Bw.Event('visibilitychange')); await slaap(100);
    voeg(Bw, 'Kaas'); await slaap(1450);
    Bw.close(); A.close();
    const C = await start(odL3, null, idbL3); await rust(2500);
    const namen = R(odL3.bestanden['thuis.json'].tekst).split('\n').filter((x) => x.startsWith('artikel')).map((x) => x.split(';')[1]).sort().join();
    controle('twee vensters: de ronde van het achtergrondvenster laat de wachtrij van het andere staan', namen === 'Appels,Kaas,Melk', namen);
    C.close();
  }

  /* 5z20. eerste keer koppelen neemt de wachtrij mee. */
  if (deel('5z20 sync: eerste keer koppelen neemt de wachtrij mee.')) {
    const odK1 = onedrive('artikel;Koffie;soort=regelmatig\n');
    const echtK1 = odK1.fetch;
    odK1.fetch = async (url, init) => url.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP', name: 'thuis', folder: {}, parentReference: { driveId: 'D' } }) } : echtK1(url, init);
    const wK1 = await start(odK1, { map: null }); await slaap(300);
    wK1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brd01', velden: { naam: 'Brood', soort: 'eenmalig', op: '2026-11-23T10:00' } }])"); await slaap(100);
    wK1.document.getElementById('deellink').value = 'https://1drv.ms/f/s!voorbeeld';
    await wK1.eval('mapKoppelen(false)'); await rust(2500);
    controle('eerste keer koppelen: geen vraag, wat je al deed staat in het bestand', !wK1.document.getElementById('m-koppelen') && /^artikel;Brood;/m.test(R(odK1.bestanden['thuis.json'].tekst)), R(odK1.bestanden['thuis.json'].tekst));
    wK1.close();
  }

  /* 5z20b. "Toch koppelen" en "Toch afmelden" met wijzigingen die nog niet in OneDrive staan. */
  if (deel('5z20b instellingen: toch koppelen en toch afmelden')) {
    const odT = onedrive('artikel;Koffie;soort=regelmatig\n');
    const echtT = odT.fetch; let offline = false;
    let netT = 0;
    odT.fetch = async (url, init) => { if (!url.includes('/shares/')) netT++; if (offline && !url.includes('/shares/')) throw new TypeError('Failed to fetch');
      return url.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP2', name: 'thuis2', folder: {}, parentReference: { driveId: 'D2' } }) } : echtT(url, init); };
    const wT = await start(odT, { mandje: [{ id: 'x1234', naam: 'Kaas' }] }); await rust(800); const dT = wT.document;
    offline = true;
    wT.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brd01', velden: { naam: 'Brood', soort: 'eenmalig' } }])"); await slaap(100);
    dT.getElementById('deellink').value = 'https://1drv.ms/f/s!andere';
    await wT.eval('mapKoppelen(false)'); await slaap(30);
    const mK = dT.getElementById('m-koppelen');
    const netVoor = netT; await wT.eval('synchroniseerNu()'); await slaap(50);
    controle('zolang "Toch koppelen?" openstaat start ook een ronde van elders (Nu synchroniseren, terugkomen) niet', netT === netVoor, netVoor + ' → ' + netT);
    /* Annuleren: meteen een ronde (direct, ook als OneDrive vol was); daarna dezelfde vraag opnieuw voor Toch koppelen. */
    wT.eval("window.__plan = []; { const echt = planSync; planSync = (ms, direct) => { window.__plan.push(!!direct); return echt(ms, direct); }; }");
    [...mK.querySelectorAll('button')].find((b) => b.textContent === 'Annuleren').click(); await slaap(30);
    controle('Annuleren bij "Toch koppelen?": meteen een directe ronde', wT.eval('window.__plan.join()') === 'true' && !dT.getElementById('m-koppelen'), wT.eval('window.__plan.join()'));
    await wT.eval('mapKoppelen(false)'); await slaap(30);
    const mK2 = dT.getElementById('m-koppelen');
    controle('andere map met een wachtende wijziging: eerst de vraag, nog niets veranderd', !!mK && /1 wijziging staat nog niet in OneDrive/.test(mK.textContent) && wT.eval('wachtrij.length') === 1 && (await wT.eval("kvGet('map')")).itemId === 'MAP', mK && mK.textContent);
    [...mK2.querySelectorAll('button')].find((b) => b.textContent === 'Toch koppelen').click(); await slaap(300);
    controle('Toch koppelen: de nieuwe map, wachtrij, kopie en mandje van de oude map weg', (await wT.eval("kvGet('map')")).itemId === 'MAP2' && wT.eval('wachtrij.length') === 0 && !(await wT.eval("kvGet('kopie')")) && wT.eval('boodschappenStand.mandje.size') === 0);
    wT.eval('sync.bezig = false');
    wT.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await slaap(100);
    await wT.eval('afmelden()'); await slaap(30);
    const mA = dT.getElementById('m-afmelden');
    controle('afmelden met een wachtende wijziging: eerst de vraag, nog aangemeld', !!mA && /1 wijziging staat nog niet in OneDrive en gaat verloren/.test(mA.textContent) && !!(await wT.eval("kvGet('auth')")), mA && mA.textContent);
    [...mA.querySelectorAll('button')].find((b) => b.textContent === 'Toch afmelden').click(); await slaap(300);
    const over = await wT.eval("(async () => { const uit = []; for (const k of ALLE_SLEUTELS) if (await kvLees(k) !== null) uit.push(k); return uit.join(); })()");
    controle('Toch afmelden: alles van deze telefoon weg, ook de wachtrij', over === '' && wT.eval('wachtrij.length') === 0, over);
    wT.close();
  }

  /* 5z21. beschadigd bestand met een wachtende wijziging → Backups-knop, terugzetten mag, wijziging komt mee. */
  if (deel('5z21 sync: beschadigd bestand met een wachtende wijziging → Backups-knop, terugzetten mag, wijziging komt mee')) {
    const odB3 = onedrive('artikel;Koffie;soort=regelmatig\n');
    odB3.zet('backups/thuis_backup_20261122.json', J('artikel;Koffie;soort=regelmatig\nartikel;Thee;soort=regelmatig\n'));
    const wB3 = await start(odB3); await slaap(1500);
    odB3.zet('thuis.json', '{"versie": "kapot');
    wB3.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brd01', velden: { naam: 'Brood', soort: 'eenmalig', op: '2026-11-23T10:00' } }])"); await rust(2500);
    const mB = wB3.document.getElementById('m-bestand');
    controle('beschadigd bestand: melding met Backups', !!mB && /Backups/.test(mB.textContent));
    const ok = await wB3.eval('terugzetten(' + JSON.stringify(odB3.bestanden['backups/thuis_backup_20261122.json'].tekst) + ', true)');
    await rust(2500);
    const tB3 = R(odB3.bestanden['thuis.json'].tekst);
    controle('beschadigd bestand: terugzetten lukt ondanks wachtende wijziging, die komt erbij', ok === true && /^artikel;Thee;/m.test(tB3) && /^artikel;Brood;/m.test(tB3) && wB3.eval('wachtrij.length') === 0, JSON.stringify([ok, tB3, wB3.eval('wachtrij.length'), (wB3.document.getElementById('m-terug') || {}).textContent, wB3.eval('sync.fout'), wB3.eval('JSON.stringify(wachtrij)'), [...wB3.document.querySelectorAll('.melding')].map((m) => m.id + ':' + m.textContent).join('|')]));
    wB3.close();
  }

  /* 5z22. naar de achtergrond met iets in de wachtrij → meteen versturen. */
  if (deel('5z22 sync: naar de achtergrond met iets in de wachtrij → meteen versturen.')) {
    const odA3 = onedrive('');
    const wA3 = await start(odA3); await rust(800);
    wA3.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])");
    Object.defineProperty(wA3.document, 'hidden', { configurable: true, get: () => true }); wA3.document.dispatchEvent(new wA3.Event('visibilitychange'));
    await slaap(400);
    controle('naar de achtergrond: wachtrij meteen verstuurd', /^artikel;Kaas;/m.test(R(odA3.bestanden['thuis.json'].tekst)));
    wA3.close();
  }

  /* 5z23. na een eigen tik zonder iets van buiten niet opnieuw inlezen en tekenen. */
  if (deel('5z23 sync: na een eigen tik zonder iets van buiten niet opnieuw inlezen en tekenen')) {
    const odP3 = onedrive('artikel;Melk;soort=wekelijks\n');
    const wP3 = await start(odP3); await slaap(1500);
    wP3.eval('window.__bouw = 0; const echtBouw = bouwModel; bouwModel = function () { window.__bouw++; return echtBouw.apply(this, arguments); };');
    wP3.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'halfvol' }])"); await rust(2500);
    const n1 = wP3.eval('window.__bouw');
    const j = JSON.parse(odP3.bestanden['thuis.json'].tekst); j.artikelen.brd01 = { naam: 'Brood', soort: 'eenmalig' }; odP3.zet('thuis.json', JSON.stringify(j));
    wP3.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: 'halfvol', nieuw: 'vol' }])"); await rust(2500);
    controle('eigen tik zonder iets van buiten: niet opnieuw ingelezen; met iets van de ander wel (H3 perf)', n1 === 0 && wP3.eval('window.__bouw') === 1 && wP3.eval("artikelen.some((a) => a.naam === 'Brood')"), n1 + ' ' + wP3.eval('window.__bouw'));
    wP3.close();
  }

  /* 5o0. Openen met een lege lijst en een gekozen winkel: de winkelkop staat niet los onderaan. */
  if (deel('5o0 boodschappen: Openen met een lege lijst en een gekozen winkel: de winkelkop staat niet los onderaan')) {
    const odL = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus\n');
    const wL = await start(odL);
    await rust(800);
    wL.eval("boodschappenStand.id = winkels[0].id");
    wL.document.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('leeg bij openen: geen losse winkelkop (Plus) onderaan', !wL.document.getElementById('winkelKop') && /Geen artikelen/.test(wL.document.getElementById('winkelLijst').textContent));
  }

  /* 5o. Lege lijsten: overal dezelfde melding; bij Boodschappen dan geen winkel. */
  if (deel('5o app: Lege lijsten: overal dezelfde melding; bij Boodschappen dan geen winkel.')) {
    const odE = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\n');
    const wE = await start(odE);
    await rust(800);
    const dE = wE.document;
    wE.eval("boodschappenStand.id = winkels[0].id");
    dE.getElementById('tab-boodschappen').click(); await slaap(30);
    const lijstE = dE.getElementById('winkelLijst');
    controle('leeg: eerst Melk bij de Plus', !!lijstE.querySelector('.winkelkaart') && /Melk/.test(lijstE.textContent));
    [...lijstE.querySelectorAll('.wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    controle('alleen het mandje over: geen lege winkelkaart, wel het mandje (standaard open, 22) met Melk', !lijstE.querySelector('.winkelkaart') && /Winkelmand/.test(lijstE.textContent) && /Melk/.test(lijstE.textContent));
    controle('alleen het mandje over: de gekozen winkel blijft (je bent nog aan het winkelen)', wE.eval('huidigeWinkel() && huidigeWinkel().naam') === 'Plus', wE.eval('boodschappenStand.id'));
    lijstE.querySelector('.icoonknop.mandleeg').click(); await slaap(50);
    controle('leeg: Boodschappen zonder artikelen toont geen winkel, alleen "Geen artikelen"', !lijstE.querySelector('.winkelkaart') && lijstE.firstElementChild.textContent === 'Geen artikelen' && lijstE.firstElementChild.matches('.kaart.leegregel'), lijstE.innerHTML.slice(0, 200));
    controle('leeg: winkelkop niet los op het scherm', !dE.getElementById('winkelKop'));
    const mE = [...dE.querySelectorAll('#meldingen .melding')].find((m) => /Winkelmand leeggemaakt/.test(m.textContent));
    const vE = mE && mE.querySelector('.vinkknop[aria-label="Klaar"]');
    if (vE) vE.click();
    controle('melding met Ongedaan maken heeft rechts een vinkje; tikken sluit de melding', !!vE && !mE.isConnected);
    dE.getElementById('tab-artikelen').click(); await slaap(20);
    dE.getElementById('invoerTekst').value = 'Kaas'; dE.getElementById('invoerPlus').click(); await slaap(50);
    dE.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('leeg: alleen iets zonder winkel → kaart Winkel?, geen lege winkelkaart', !!lijstE.querySelector('.winkelkaart.zonder') && !dE.getElementById('winkelNaam') && /Kaas/.test(lijstE.textContent), lijstE.textContent);
    wE.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'op', oud: '', nieuw: '2026-11-23T10:00' }])"); await slaap(30);
    /* Bij Plus niets meer te halen en de mand leeg: de keuze is vergeten (geen gekozen winkel die nergens in beeld is). */
    controle('leeg: daarna is de winkelkeuze vergeten; komt Melk (bij Plus) weer op de lijst, dan staat er geen winkel gekozen',
      wE.eval("boodschappenStand.id") === '' && dE.getElementById('winkelNaam').textContent === 'Kies winkel' && /Melk/.test(lijstE.textContent), wE.eval("boodschappenStand.id") + ' | ' + lijstE.textContent.slice(0, 80));
    dE.getElementById('tab-doen').click(); await slaap(30);
    const doenE = dE.getElementById('doenLijst');
    controle('leeg: Doen in dezelfde stijl als Winkels, met daaronder Afgerond', doenE.firstElementChild.textContent === 'Geen acties' && doenE.firstElementChild.matches('.kaart.leegregel') && /Afgerond/.test(doenE.textContent), doenE.innerHTML);
  }

  /* 5p. leeg bestand wint niet; bij een fout niet blijven ophalen; vervallen altijd melden. */
  if (deel('5p sync: leeg bestand wint niet; bij een fout niet blijven ophalen; vervallen altijd melden')) {
    const odL = onedrive('artikel;Melk;op=2026-11-20T10:00\n');
    const wL = await start(odL);
    await rust(800);
    const dL = wL.document;
    wL.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'zzz01', veld: 'notitie', oud: '', nieuw: 'x' }])");
    await rust(2500);
    controle('vervallen: melding ook als er verder niets verandert', !!dL.getElementById('m-vervallen'));
    odL.zet('thuis.json', '');
    const downloads = () => odL.verzoeken.filter((v) => v.includes('download.test/thuis.json')).length;
    const voor = downloads();
    wL.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'halfvol' }])");
    await slaap(6000);
    controle('leeg bestand: niet overschreven, melding "is leeg", wolkje "niet gelukt"', odL.bestanden['thuis.json'].tekst === '' && /is leeg/.test((dL.getElementById('m-bestand') || {}).textContent || '') && dL.getElementById('wolkTekst').textContent === 'niet gelukt', dL.getElementById('wolkTekst').textContent);
    controle('fout in het bestand: niet elke 1,5 s opnieuw ophalen', downloads() - voor <= 1, String(downloads() - voor));
    controle('fout in het bestand: lokale lijst blijft (Melk, met de nieuwe notitie)', wL.eval("artikelen.map((a) => a.naam + ':' + a.notitie).join()") === 'Melk:halfvol');
  }

  /* 5q. mandje loopt mee met de lijst; gedeelde aankopen met zoeken; instelling bewaren. */
  if (deel('5q boodschappen: mandje loopt mee met de lijst; gedeelde aankopen met zoeken; instelling bewaren')) {
    const odA = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=2026-11-20T10:00\nartikel;Brood;ligt=Plus;op=2026-11-20T10:00\n');
    const wA = await start(odA);
    await rust(800);
    const dA = wA.document;
    wA.eval("boodschappenStand.id = winkels[0].id");
    dA.getElementById('tab-boodschappen').click(); await slaap(30);
    const lijstA = dA.getElementById('winkelLijst');
    const vink = (naam) => [...lijstA.querySelectorAll('.wrij .vink')].find((b) => b.textContent.includes(naam)).click();
    vink('Melk'); await slaap(50); vink('Brood'); await rust(1800);
    controle('afvinken: twee in het mandje, teller 2 van 2', /Winkelmand/.test(lijstA.textContent) && dA.getElementById('winkelTeller').textContent === '2 van 2', dA.getElementById('winkelTeller').textContent);
    await rust(2500);
    const tA = R(odA.bestanden['thuis.json'].tekst);
    controle('afvinken: aankopen in het gedeelde bestand (naam, tijd en winkel, niet wie)', (tA.match(/^aankoop;(Melk|Brood);tijd=\d{4}-\d{2}-\d{2}T\d{2}:\d{2};winkel=\w+(;artikel=\w+;keer=[^;\n]+)?$/gm) || []).length === 2, tA);
    wA.eval('boodschappenStand.mandjeOpen = true; tekenBoodschappen()');
    const melk = wA.eval("artikelen.find((a) => a.naam === 'Melk').id");
    wA.eval("handelen([{ actie: 'zet', soort: 'artikel', id: '" + melk + "', veld: 'op', oud: '', nieuw: '2026-11-28T06:00' }])");
    await slaap(50);
    const mandjeTekst = [...lijstA.querySelectorAll('.afd')].filter((s) => /Winkelmand/.test(s.textContent)).map((s) => s.textContent).join();
    controle('mandje: weer op de lijst = uit het mandje, niet dubbel; teller telt alleen wat er nog ligt', !/Melk/.test(mandjeTekst) && /Brood/.test(mandjeTekst) && dA.getElementById('winkelTeller').textContent === '1 van 2', mandjeTekst + ' ' + dA.getElementById('winkelTeller').textContent);
    lijstA.querySelector('.naaraankopen button').click(); await slaap(30);
    const sch = dA.getElementById('aankopenScherm');
    const rijen = () => [...sch.querySelectorAll('.aankooprij .nm')].map((x) => x.firstChild.textContent).sort().join();
    const subs = () => [...sch.querySelectorAll('.aankooprij .sub')].map((x) => x.textContent).join();
    controle('aankopen: lijst per dag zonder tijdstip, kop "Vandaag", met de winkel eronder', !sch.hidden && rijen() === 'Brood,Melk' && /^Vandaag/.test(sch.querySelector('.kopbalk .kopnaam').textContent) && !sch.querySelector('.aankooprij .tijd') && subs() === [1, 2].map(() => wA.eval('winkels[0].naam')).join(), rijen() + ' | ' + subs());
    const zk = dA.getElementById('logZoek'); zk.value = 'bro'; zk.dispatchEvent(new wA.Event('input'));
    controle('aankopen: zoekvak onderaan in eigen balk', !dA.getElementById('balk-log').hidden && !sch.contains(zk));
    controle('aankopen: zoeken filtert', rijen() === 'Brood');
    sch.querySelector('.terug').click(); await slaap(50);
    controle('aankopen: terug naar Boodschappen, zoekbalk weg en leeg', sch.hidden && !dA.getElementById('midden').classList.contains('indeel') && dA.getElementById('balk-log').hidden && zk.value === '');
    [...lijstA.querySelectorAll('.wrij .vink')].find((b) => b.textContent.includes('Brood')).click(); await rust(2600);
    controle('terugtikken uit het mandje: ook uit de gedeelde aankopen', !/^aankoop;Brood;/m.test(R(odA.bestanden['thuis.json'].tekst)) && /^aankoop;Melk;/m.test(R(odA.bestanden['thuis.json'].tekst)), R(odA.bestanden['thuis.json'].tekst));
    dA.getElementById('tab-instellingen').click(); await slaap(50);
    const ab = dA.getElementById('aankopenBewaren');
    controle('instelling: aankopen bewaren standaard 500', ab.textContent.trim() === '500', ab.textContent);
    wA.eval("logBewarenZetten('aankopen', '1500')");
    controle('instelling: buiten 0..1000 verandert niets', ab.textContent.trim() === '500');
    ab.click(); await slaap(20);
    [...dA.querySelectorAll('#keuze .optie')].find((b) => /^250/.test(b.textContent.trim())).click(); await rust(2600);
    controle('instelling: 250 in het bestand', /^instelling;aankopen;bewaren=250$/m.test(R(odA.bestanden['thuis.json'].tekst)), R(odA.bestanden['thuis.json'].tekst));
    /* Schakelaar in de kop (29): uit = eerst vragen, dan 0 en alle aankopen weg; de aantallen blijven te zien maar uit. */
    ab.click(); await slaap(20);
    let sw = dA.querySelector('#keuze .kop .schakel');
    controle('aankopen bijhouden: schakelaar in de kop, links van het kruisje, aan', !!sw && sw.nextElementSibling && sw.nextElementSibling.classList.contains('kruis') && sw.getAttribute('aria-checked') === 'true' && sw.getAttribute('role') === 'switch');
    sw.click(); await slaap(30);
    controle('uitzetten: eerst vragen ("Alle … aankopen verwijderen?" of "De aankoop …")', /(Alle \d+ aankopen|De aankoop) verwijderen\?/.test(dA.querySelector('#keuze').getAttribute('aria-label')), dA.querySelector('#keuze').getAttribute('aria-label'));
    [...dA.querySelectorAll('#keuze .knop')].find((b) => b.classList.contains('rood')).click(); await rust(2600);
    const tN = R(odA.bestanden['thuis.json'].tekst);
    controle('uit: 0 in het bestand en geen aankopen meer', /^instelling;aankopen;bewaren=0$/m.test(tN) && !/^aankoop;/m.test(tN), tN);
    sw = dA.querySelector('#keuze .kop .schakel');
    const opt = [...dA.querySelectorAll('#keuze .optie')];
    controle('uit: paneel weer open, schakelaar uit (met focus), aantallen te zien maar uit', !!sw && sw.getAttribute('aria-checked') === 'false' && dA.activeElement === sw && opt.length === 5 && opt.every((o) => o.disabled), opt.map((o) => o.textContent + o.disabled).join());
    controle('uit: het veld toont "Uit"', ab.textContent.trim() === 'Uit', ab.textContent);
    sw.click(); await rust(2600);
    controle('weer aan: 500 (standaard), aantallen te kiezen', /^instelling;aankopen;bewaren=500$/m.test(R(odA.bestanden['thuis.json'].tekst)) && dA.querySelector('#keuze .kop .schakel').getAttribute('aria-checked') === 'true' && [...dA.querySelectorAll('#keuze .optie')].every((o) => !o.disabled));
    dA.querySelector('#keuze .kruis').click(); await slaap(20);
    /* Afgerond bijhouden: zelfde paneel; uit = afronden maakt geen regel */
    dA.getElementById('afgerondBewaren').click(); await slaap(20);
    controle('Afgerond bijhouden: paneel met schakelaar (aan) en 50–1000 regels', dA.querySelector('#keuze').getAttribute('aria-label') === 'Afgerond bijhouden' && dA.querySelector('#keuze .kop .schakel').getAttribute('aria-checked') === 'true'
      && [...dA.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim()).join() === '50 regels,100 regels,250 regels,500 regels,1000 regels');
    dA.querySelector('#keuze .kop .schakel').click(); await rust(2600);
    controle('Afgerond uit: 0 in het bestand, het veld toont "Uit"', /^instelling;afgerond;bewaren=0$/m.test(R(odA.bestanden['thuis.json'].tekst)) && dA.getElementById('afgerondBewaren').textContent.trim() === 'Uit', R(odA.bestanden['thuis.json'].tekst));
    if (dA.getElementById('keuze')) { dA.querySelector('#keuze .kruis').click(); await slaap(20); }
    wA.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'gd001', velden: { naam: 'Ramen' } }]); actieAfronden(acties.find((a) => a.id === 'gd001'))"); await rust(2600);
    controle('Afgerond uit: afronden maakt geen regel in Afgerond', wA.eval('model.afgerond.size') === 0 && !!wA.eval("model.acties.get('gd001').klaar"));
  }

  /* 5r. terugknop sluit altijd het bovenste; Winkel bewerken vraagt eerst; keuzelijst met Huidig, Favorieten, loep. */
  if (deel('5r app: terugknop sluit altijd het bovenste; Winkel bewerken vraagt eerst; keuzelijst met Huidig, Favorieten, loep')) {
    const odT = onedrive('winkel;Gamma\nwinkel;Jumbo\nwinkel;Plus\nartikel;Kaars;op=2026-11-20T10:00\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\n');
    const wT = await start(odT);
    await rust(800);
    const dT = wT.document;
    const terug = async () => { wT.history.back(); await slaap(80); };
    const tab = () => [...dT.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-current') === 'page').dataset.scherm;
    dT.getElementById('tab-winkels').click(); await slaap(30);
    [...dT.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma')).click(); await slaap(30);
    dT.querySelector('#winkelDetail .bewerk').click(); await slaap(20);
    await terug();
    controle('terug: eerst het paneel dicht, winkel blijft open', !dT.getElementById('keuze') && !dT.getElementById('winkelDetail').hidden);
    await terug();
    controle('terug: dan de winkel dicht (overzicht)', dT.getElementById('winkelDetail').hidden && tab() === 'winkels');
    await terug();
    controle('terug: dan naar Artikelen', tab() === 'artikelen');
    /* paneel met het kruisje dicht: terug slaat die stap over */
    dT.getElementById('tab-winkels').click(); await slaap(30);
    [...dT.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma')).click(); await slaap(30);
    dT.querySelector('#winkelDetail .bewerk').click(); await slaap(20);
    dT.querySelector('#keuze .kruis').click(); await slaap(20);
    await terug(); await slaap(100);
    controle('terug na kruisje: de dode stap wordt overgeslagen, winkel dicht', dT.getElementById('winkelDetail').hidden && tab() === 'winkels', tab() + ' ' + dT.getElementById('winkelDetail').hidden);
    /* Winkel bewerken met wijzigingen */
    [...dT.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma')).click(); await slaap(30);
    dT.querySelector('#winkelDetail .bewerk').click(); await slaap(20);
    dT.getElementById('bewerkNotitie').value = 'za tot 17:00';
    dT.querySelector('#keuze .kruis').click(); await slaap(20);
    controle('winkel bewerken: sluiten met wijzigingen vraagt "Wijzigingen opslaan?"', /Wijzigingen opslaan/.test(dT.getElementById('keuze').textContent) && dT.getElementById('keuzeWacht').hidden);
    await terug(); await slaap(50);
    controle('vraag: terug = verder bewerken, notitie staat er nog', !!dT.getElementById('keuze') && dT.getElementById('bewerkNotitie').value === 'za tot 17:00');
    dT.getElementById('bewerkNaam').value = 'Plus';
    dT.querySelector('#keuze .knop').click(); await slaap(20);
    controle('winkel bewerken: bestaande naam = fout in het paneel, paneel blijft, notitie blijft', !!dT.getElementById('keuze') && /Er is al een winkel Plus/.test(dT.querySelector('#keuze .paneelmeldingen').textContent) && dT.getElementById('bewerkNotitie').value === 'za tot 17:00');
    dT.getElementById('bewerkNaam').value = 'Gamma';
    dT.querySelector('#keuze').click(); await slaap(20);
    [...dT.querySelectorAll('#keuze .bewerkknoppen .knop')].find((b) => b.textContent === 'Opslaan').click(); await slaap(30);
    controle('vraag: Opslaan bewaart en sluit', !dT.getElementById('keuze') && !dT.getElementById('keuzeWacht') && wT.eval("winkels.find((w) => w.naam === 'Gamma').notitie") === 'za tot 17:00');
    /* artikel-editor met wijzigingen: terug = vraag */
    dT.getElementById('tab-artikelen').click(); await slaap(30);
    [...dT.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Kaars')).querySelector('.tekst').click(); await slaap(30);
    dT.getElementById('artikelNotitie').value = 'wit'; dT.getElementById('artikelNotitie').dispatchEvent(new wT.Event('input'));
    await terug();
    controle('terug in de artikel-editor met wijzigingen: vraag, editor blijft', !dT.getElementById('artikelScherm').hidden && /Wijzigingen opslaan/.test((dT.getElementById('keuze') || {}).textContent || ''));
    await terug();
    controle('terug op de vraag: verder bewerken', !dT.getElementById('keuze') && !dT.getElementById('artikelScherm').hidden && dT.getElementById('artikelNotitie').value === 'wit');
    dT.getElementById('artikelDicht').click(); await slaap(20);
    [...dT.querySelectorAll('#keuze .bewerkknoppen .knop')].find((b) => b.textContent === 'Weggooien').click(); await slaap(30);
    /* keuzelijst Bij welke winkel? */
    wT.eval("winkelsStand.favorieten = [winkels.find((w) => w.naam === 'Jumbo').id]; boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id");
    dT.getElementById('tab-boodschappen').click(); await slaap(30);
    dT.querySelector('#winkelLijst .naarwinkel').click(); await slaap(20);
    const kz = dT.getElementById('keuze');
    const koppen = [...kz.querySelectorAll('.uitklapper')].map((u) => u.firstChild.textContent + (u.classList.contains('vast') ? '(vast)' : '') + (klapStand(u) === 'false' ? '(dicht)' : '')).join();
    controle('bij welke winkel: Huidig (vast), Favorieten (inklapbaar, open), Overige winkels (dicht)', koppen === 'Huidig(vast),Favorieten,Overige winkels(dicht)' && [...kz.querySelectorAll('.optie .nm')].map((x) => x.firstChild.textContent).join() === 'Winkel?,Jumbo', koppen + ' ' + [...kz.querySelectorAll('.optie .nm')].map((x) => x.firstChild.textContent).join());
    const links = kz.querySelector('.zoeklinks');
    const zk = kz.querySelector('#keuzeZoek');
    const loep = links.getAttribute('aria-label');
    zk.value = 'ga'; zk.dispatchEvent(new wT.Event('input'));
    const pijl = links.getAttribute('aria-label');
    links.click();
    controle('keuzelijst: loep links, met tekst een terugpijl die leegmaakt', loep === 'Zoeken' && pijl === 'Leegmaken' && zk.value === '' && links.getAttribute('aria-label') === 'Zoeken');
    await terug();
    controle('terug sluit de keuzelijst, Boodschappen blijft', !dT.getElementById('keuze') && tab() === 'boodschappen');
  }

  /* 5s. editor van iets dat intussen weg is; bestaand toevoegen licht op; maand onthoudt de dag; Niet op de lijst terug ook na opruimen. */
  if (deel('5s app: editor van iets dat intussen weg is; bestaand toevoegen licht op; maand onthoudt de dag; Niet op de lijst terug ook na opruimen')) {
    const odK = onedrive('artikel;Kaars;op=2026-11-20T10:00\nartikel;Lampje;weg=2026-11-01\nactie;Huur;datum=2026-01-31;herhaal=maand\n');
    const wK = await start(odK);
    await rust(800);
    const dK = wK.document;
    [...dK.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Kaars')).querySelector('.tekst').click(); await slaap(30);
    dK.getElementById('artikelNotitie').value = 'wit'; dK.getElementById('artikelNotitie').dispatchEvent(new wK.Event('input'));
    /* Ook aantal, verpakking en hoeveelheid. */
    for (let i = 0; i < 3; i++) dK.querySelector('#artikelAantal .meer').click();
    kiesVerp(dK, '#artikelAantal .keuzeknop', 'doos');
    { const h = dK.getElementById('artikelHoeveel'); h.value = '250 g'; h.dispatchEvent(new wK.Event('input')); }
    const kid = wK.eval("artikelen.find((a) => a.naam === 'Kaars').id");
    wK.eval("handelen([{ actie: 'weg', soort: 'artikel', id: '" + kid + "' }])"); await slaap(50);
    const m = dK.getElementById('m-weg-' + kid);
    controle('editor: intussen verwijderd = melding met Terugzetten, niet stil', dK.getElementById('artikelScherm').hidden && !!m && /Kaars is intussen verwijderd/.test(m.textContent));
    [...m.querySelectorAll('button')].find((b) => /Terugzetten/.test(b.textContent)).click(); await slaap(50);
    controle('terugzetten met mijn wijzigingen: artikel terug, met de nieuwe notitie, op de lijst', wK.eval("(artikelen.find((a) => a.naam === 'Kaars') || {}).notitie") === 'wit' && wK.eval("!!(artikelen.find((a) => a.naam === 'Kaars') || {}).op"));
    /* Kaars is eenmalig en staat op de lijst: de hoeveelheid in het scherm is die van deze keer (ophoeveel). */
    controle('terugzetten: ook aantal, verpakking en hoeveelheid zoals ingevuld', wK.eval("(() => { const r = model.artikelen.get('" + kid + "'); return r ? [r.aantal, r.verp, r.ophoeveel].join() : 'weg'; })()") === '4,doos,250 g',
      wK.eval("(() => { const r = model.artikelen.get('" + kid + "'); return r ? [r.aantal, r.verp, r.ophoeveel].join() : 'weg'; })()"));
    dK.getElementById('invoerTekst').value = 'kaars'; dK.getElementById('invoerTekst').dispatchEvent(new wK.Event('input'));
    dK.getElementById('invoerPlus').click(); await slaap(30);
    const rij = dK.querySelector('#lijst .item[data-id="' + kid + '"]');
    controle('toevoegen van iets dat er al staat: de regel licht op', !!rij && rij.classList.contains('oplicht'));
    /* Niet op de lijst: terugzetten stuurt het hele artikel mee */
    const lid = wK.eval("artikelen.find((a) => a.naam === 'Lampje').id");
    [...dK.querySelectorAll('#filters .filter')][1].click(); await slaap(30);
    if (!dK.querySelector('#nietOpLijst .lijst')) { dK.querySelector('#nietOpLijst .kopbalk').click(); await slaap(30); }
    dK.querySelector('#nietOpLijst .item[data-id="' + lid + '"] .rondje').click(); await slaap(30);
    const laatste = wK.eval("JSON.stringify(wachtrij.filter((h) => h.id === '" + lid + "').map((h) => h.actie))");
    controle('Niet op de lijst: terugzetten stuurt het hele artikel mee (komt terug als het intussen is opgeruimd)', laatste === '["terug","zet"]', laatste);
    dK.getElementById('tab-doen').click(); await slaap(30);
    wK.eval("actieAfronden(actieLijst(model).find((a) => a.naam === 'Huur'))"); await slaap(30);
    const huur = wK.eval("JSON.stringify((({ datum, maanddag }) => ({ datum, maanddag }))(actieLijst(model).find((a) => a.naam === 'Huur')))");
    controle('maandelijks afronden: datum verschuift, dag 31 onthouden waar de maand korter is', /"maanddag":(0|31)/.test(huur) && (/"maanddag":31/.test(huur) ? !/-31"/.test(huur) : /-31"/.test(huur)), huur);
  }

  /* 5t. filters bij Doen (Alles, Nu, Later, Ooit, Herhalend), standaard per telefoon in Instellingen. */
  if (deel('5t doen: filters bij Doen (Alles, Nu, Later, Ooit, Herhalend), standaard per telefoon in Instellingen')) {
    const nu = new Date(), dt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const gister = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - 1), vandaagD = dt(nu);
    const maand = vandaagD.slice(0, 7), jaar = vandaagD.slice(0, 4);
    const odF = onedrive('actie;Te laat;datum=' + dt(gister) + '\nactie;Vandaag;datum=' + vandaagD + '\nactie;Volgend jaar;datum=' + (+jaar + 1) + '\nactie;Zomaar\nactie;Deze maand;datum=' + maand + '\n');
    const wF = await start(odF);
    await rust(800);
    const dF = wF.document;
    dF.getElementById('tab-doen').click(); await slaap(50);
    const knoppen = () => [...dF.querySelectorAll('#doenFilters .filter')].map((b) => b.getAttribute('aria-label').replace(', ', ':') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '') + (b.querySelector('svg') && b.querySelector('.n').textContent === b.getAttribute('aria-label').split(', ')[1] ? '' : '!')).join(',');
    const koppen = () => [...dF.querySelectorAll('#doenLijst .kopbalk')].map((k) => k.firstChild.textContent).join(',');
    const namen = () => [...dF.querySelectorAll('#doenLijst .actierij .nm')].map((x) => x.textContent).join(',');
    const knop = (n) => [...dF.querySelectorAll('#doenFilters .filter')].find((b) => b.getAttribute('aria-label').startsWith(n + ','));
    /* "Deze maand" hoort bij Nu als de maand deze week eindigt (de laatste dagen van de maand), anders bij Later. */
    const zondag = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + (7 - nu.getDay()) % 7), maandEind = new Date(nu.getFullYear(), nu.getMonth() + 1, 0);
    const verwacht = maandEind <= zondag ? 'Alles:5*,Nu:3,Later:1,Ooit:1,Herhalend:0' : 'Alles:5*,Nu:2,Later:2,Ooit:1,Herhalend:0';
    controle('doen-filters: Alles (standaard, links), Nu, Later, Ooit, Herhalend; icoon en aantal', knoppen() === verwacht && koppen() === 'Acties', knoppen() + ' ' + koppen());
    controle('Alles: echt alles, zonder tussenkoppen; eerst te laat (rood), dan alle andere op alfabet', namen() === 'Te laat,Deze maand,Vandaag,Volgend jaar,Zomaar' && !!dF.querySelector('#doenLijst .actierij .wanneer.laat'), namen());
    { const ic = (naam) => { const r = [...dF.querySelectorAll('#doenLijst .actierij')].find((x) => x.querySelector('.nm').textContent === naam); const s = r && r.querySelector('.wanneer .wicoon svg'); return s ? s.getAttribute('stroke') : '-'; };
      controle('rij: klein icoon van het filter in die kleur voor de datum (te laat: Nu); zonder periode geen icoon', ic('Te laat') === '#C2410C' && ic('Volgend jaar') === '#0E6E8C' && ic('Zomaar') === '-', [ic('Te laat'), ic('Volgend jaar'), ic('Zomaar')].join()); }
    knop('Nu').click(); await slaap(20);
    controle('Nu: te laat en Nu (deze week)', koppen() === 'Te laat,Nu' && /Te laat/.test(namen()) && /Vandaag/.test(namen()) && !/Volgend jaar|Zomaar/.test(namen()), koppen() + ' ' + namen());
    knop('Later').click(); await slaap(20);
    controle('Later: na deze week (ook volgend jaar), niet zonder periode', /Volgend jaar/.test(namen()) && !/Zomaar|Vandaag|Te laat/.test(namen()), namen());
    knop('Ooit').click(); await slaap(20);
    controle('Ooit: alleen zonder periode', koppen() === 'Zonder periode' && namen() === 'Zomaar', koppen() + ' ' + namen());
    wF.eval("handelen([{ actie: 'zet', soort: 'actie', id: acties.find((a) => a.naam === 'Volgend jaar').id, veld: 'herhaal', oud: '', nieuw: 'jaar' }])"); await slaap(20);
    knop('Herhalend').click(); await slaap(20);
    controle('Herhalend: alle herhalende acties (helemaal rechts)', namen() === 'Volgend jaar' && koppen() === 'Herhalend' && /Herhalend:1\*$/.test(knoppen()), knoppen() + ' ' + namen());
    dF.getElementById('tab-instellingen').click(); await slaap(30);
    const st = [...dF.querySelectorAll('#doenStandaard button')];
    controle('instelling: Doen standaard, Alles gekozen; icoon met de kortste naam', st.map((b) => b.textContent).join() === 'Alles,Nu,Later,Ooit,Herhaal' && st.every((b) => !!b.querySelector('svg')) && st[0].getAttribute('aria-pressed') === 'true');
    st[1].click(); await slaap(30);
    dF.getElementById('tab-doen').click(); await slaap(30);
    controle('instelling: Doen opent op Nu; bewaard per telefoon (niet in het bestand)', /Nu:\d\*/.test(knoppen()) && !/doenStandaard|standaard/.test(R(odF.bestanden['thuis.json'].tekst)) && wF.eval('doen.standaard') === 'nu', knoppen());
  }

  /* 5v. twee verzoeken tegelijk met een verlopen token = één vernieuwing. */
  if (deel('5v sync: twee verzoeken tegelijk met een verlopen token = één vernieuwing.')) {
    const odV = onedrive('');
    const wV = await start(odV);
    await rust(800);
    await wV.eval("(async () => { const a = await kvGet('auth'); a.accessTot = 0; await kvSet('auth', a); })()");
    const voor = odV.verzoeken.filter((v) => v.includes('/oauth2/')).length;
    await wV.eval('Promise.all([toegang(), toegang(), toegang()])');
    controle('aanmelding: gelijktijdige vernieuwing gebeurt één keer', odV.verzoeken.filter((v) => v.includes('/oauth2/')).length - voor === 1, String(odV.verzoeken.filter((v) => v.includes('/oauth2/')).length - voor));
  }

  /* 5w. hernoemen naar een naam met # vooraan wordt geweigerd (net als toevoegen). */
  if (deel('5w artikelen: hernoemen naar een naam met # vooraan wordt geweigerd (net als toevoegen).')) {
    const odH = onedrive('artikel;Kaars;op=2026-11-20T10:00\n');
    const wH = await start(odH);
    await rust(800);
    const dH = wH.document;
    [...dH.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Kaars')).querySelector('.tekst').click(); await slaap(30);
    dH.getElementById('artikelNaam').value = '#kerst'; dH.getElementById('artikelNaam').dispatchEvent(new wH.Event('input'));
    dH.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('hernoemen naar #… geweigerd: melding, editor blijft open', !dH.getElementById('artikelScherm').hidden && /niet met # beginnen/.test((dH.getElementById('m-fout') || {}).textContent || '') && wH.eval("artikelen[0].naam") === 'Kaars');
  }

  /* 5x. bestand weg = terugzetten vanaf deze telefoon; aankopen bewaren verlagen vraagt eerst. */
  /* 5x2. Terugzetten vanaf deze telefoon terwijl de ander net een nieuwe lijst maakte: de vraag, niet stil overnemen. */
  if (deel('5x2 sync: terugzetten vanaf deze telefoon, intussen een nieuw bestand → de vraag, eigen lijst apart bewaard')) {
    const od = onedrive('artikel;Melk\nartikel;Brood\n');
    const w = await start(od), d = w.document; await rust(800);
    delete od.bestanden['thuis.json'];
    w.eval('planSync(0)'); await rust(1500);
    const m = d.getElementById('m-weg');
    od.nieuweIds = true; od.zet('thuis.json', J('artikel;Kaas\n'));
    [...m.querySelectorAll('button')].find((b) => /Terugzetten/.test(b.textContent)).click();
    await rust(2500);
    const mO = d.getElementById('m-bestandnieuw'), apart = vanTelefoon(od);
    controle('terugzetten, intussen een nieuw bestand: de vraag, niets overgenomen, eigen lijst apart bewaard',
      !!mO && /Mijn lijst terugzetten/.test(mO.textContent) && !w.eval("artikelen.some((a) => a.naam === 'Kaas')") && !!apart && /Brood/.test(R(apart.tekst)),
      [mO && mO.textContent, w.eval("artikelen.map((a) => a.naam).join()"), Object.keys(od.bestanden).join()].join(' | '));
    w.close();
  }
  if (deel('5x0 sync: Aankopen op het maximum: afvinken houdt het maximum en de ronde tekent niet alles opnieuw')) {
    let ak = '';
    for (let i = 0; i < 50; i++) ak += 'aankoop;Melk;tijd=2026-11-' + String(1 + (i % 19)).padStart(2, '0') + 'T10:' + String(i).padStart(2, '0') + '\n';
    const od = onedrive('instelling;aankopen;bewaren=50\nartikel;Kaas;soort=wekelijks;op=2026-11-14T06:00\n' + ak);
    const w = await start(od); await rust(1500);
    let getekend = 0; w.eval('{ const t = tekenAlles; tekenAlles = function () { window.__t = (window.__t || 0) + 1; return t.apply(this, arguments); }; }');
    w.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'k9999', naam: 'Kaas', tijd: tijdstipTekst(new Date()) }])");
    const lokaal = w.eval('model.aankopen.size'); getekend = w.eval('window.__t');
    await slaap(2600); await rust();
    controle('afvinken op het maximum: hier meteen ook 50 (de oudste eruit), in het bestand ook', lokaal === 50 && (R(od.bestanden['thuis.json'].tekst).match(/^aankoop;/gm) || []).length === 50, lokaal);
    controle('… en de ronde daarna tekent niet alles opnieuw', w.eval('window.__t') === getekend, w.eval('window.__t') + ' ' + getekend);
    w.close();
  }
  if (deel('5x sync: bestand weg = terugzetten vanaf deze telefoon; aankopen bewaren verlag')) {
    const odB = onedrive('artikel;Melk;op=2026-11-20T10:00\nartikel;Brood\n');
    const wB = await start(odB);
    await rust(800);
    const dB = wB.document;
    delete odB.bestanden['thuis.json'];
    wB.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'x' }])");
    await rust(2500);
    const m = dB.getElementById('m-weg');
    const knoppen = m ? [...m.querySelectorAll('button')].map((b) => b.textContent).join() : '';
    controle('bestand weg: Terugzetten vanaf deze telefoon en Leeg beginnen', knoppen === 'Terugzetten vanaf deze telefoon,Leeg beginnen' && !odB.bestanden['thuis.json'], knoppen);
    [...m.querySelectorAll('button')].find((b) => b.textContent === 'Leeg beginnen').click(); await slaap(20);
    controle('leeg beginnen: eerst bevestigen', /Leeg beginnen\?/.test((dB.getElementById('keuze') || {}).textContent || ''));
    [...dB.querySelectorAll('#keuze .knop')].find((b) => b.textContent === 'Annuleren').click(); await slaap(20);
    [...dB.getElementById('m-weg').querySelectorAll('button')].find((b) => /Terugzetten/.test(b.textContent)).click();
    await slaap(3000);
    const tB = odB.bestanden['thuis.json'] ? R(odB.bestanden['thuis.json'].tekst) : '';
    controle('terugzetten vanaf deze telefoon: het bestand is terug met de hele lijst en de wachtende wijziging', /^artikel;Brood;[^\n]*notitie=x/m.test(tB) && /^artikel;Melk;/m.test(tB) && !dB.getElementById('m-weg'), tB);
    for (let i = 0; i < 5; i++) wB.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'k" + (1111 + i) + "', naam: 'A" + i + "', tijd: '2026-11-2" + i + "T10:00' }])");
    dB.getElementById('tab-instellingen').click(); await slaap(30);
    const ab = dB.getElementById('aankopenBewaren');
    ab.click(); await slaap(20);
    controle('aankopen bewaren: eigen keuzelijst (50, 100, 250, 500, 1000), huidige gemarkeerd', [...dB.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim().split(' ')[0]).join() === '50,100,250,500,1000');
    dB.querySelector('#keuze .kruis').click(); await slaap(20);
    for (let i = 5; i < 60; i++) wB.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'k" + (1111 + i) + "', naam: 'A" + i + "', tijd: '2026-11-1" + (i % 10) + "T10:00' }])");
    ab.click(); await slaap(20);
    [...dB.querySelectorAll('#keuze .optie')].find((b) => /^50 /.test(b.textContent.trim())).click(); await slaap(20);
    const v = dB.getElementById('keuze');
    controle('aankopen bewaren verlagen: eerst bevestigen met het aantal', !!v && /10 oudste aankopen verwijderen\?/.test(v.textContent), v && v.textContent);
    [...v.querySelectorAll('.knop')].find((b) => b.textContent === 'Annuleren').click(); await slaap(20);
    controle('annuleren: waarde blijft, niets veranderd', ab.textContent.trim() === '500' && wB.eval('model.aankopen.size') === 60);
  }

  /* 5y. zichtbaar na toevoegen; Aankopen ververst; tab wisselen sluit winkel; editor + verwijderde winkel; aankopen 0. */
  if (deel('5y app: zichtbaar na toevoegen; Aankopen ververst; tab wisselen sluit winkel; editor + verwijderde winkel; aankopen 0')) {
    const odZ = onedrive('winkel;Gamma\nwinkel;Plus\nartikel;Kaars;ligt=Gamma|Plus;op=2026-11-20T10:00\nartikel;Lampje\n');
    const wZ = await start(odZ);
    await rust(800);
    const dZ = wZ.document;
    [...dZ.querySelectorAll('#filters .filter')][4].click(); await slaap(20);
    dZ.getElementById('invoerTekst').value = 'Lampje'; dZ.getElementById('invoerTekst').dispatchEvent(new wZ.Event('input'));
    dZ.getElementById('invoerPlus').click(); await slaap(30);
    controle('filter Recepten: + maakt een recept (geen artikel) en opent het', wZ.eval("recepten.some((r) => r.naam === 'Lampje') && artikelen.filter((a) => a.naam === 'Lampje').length === 1") &&
      dZ.querySelector('#receptBlok h2').firstChild.textContent === 'Lampje' && dZ.getElementById('filters').hidden && dZ.getElementById('invoerTekst').placeholder === 'Ingrediënt',
      wZ.eval("JSON.stringify({ f: scherm.filter, rs: receptStand.open, rec: recepten.map((r) => r.naam), art: artikelen.map((a) => a.naam) })") + ' ' + (dZ.querySelector('#receptBlok h2') || {}).textContent);
    dZ.querySelector('#receptBlok .terug').click(); await slaap(20);
    dZ.getElementById('tab-doen').click(); await slaap(30);
    controle('doen: standaard Alles', wZ.eval('doen.filter') === 'alles');
    dZ.getElementById('doenTekst').value = 'Lamp vervangen'; dZ.getElementById('doenPlus').click(); await slaap(30);
    controle('doen: nieuwe actie zonder periode: zichtbaar in Alles en oplichtend', wZ.eval('doen.filter') === 'alles' && !!dZ.querySelector('#doenLijst .actierij.oplicht'));
    dZ.getElementById('tab-winkels').click(); await slaap(30);
    [...dZ.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Gamma')).click(); await slaap(30);
    dZ.getElementById('tab-instellingen').click(); await slaap(30);
    wZ.history.back(); await slaap(120);
    const tabNu = [...dZ.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-current') === 'page').dataset.scherm;
    controle('tab wisselen met een open winkel: winkel dicht, terug gaat meteen naar Artikelen', !wZ.eval('winkelsStand.open') && tabNu === 'artikelen', tabNu);
    [...dZ.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Kaars')).querySelector('.tekst').click(); await slaap(30);
    const gid = wZ.eval("winkels.find((w) => w.naam === 'Gamma').id");
    wZ.eval("handelen([{ actie: 'weg', soort: 'winkel', id: '" + gid + "' }])"); await slaap(30);
    dZ.getElementById('artikelDicht').click(); await slaap(20);
    controle('editor: de ander verwijdert een winkel; sluiten zonder eigen wijziging vraagt niets', dZ.getElementById('artikelScherm').hidden && !dZ.getElementById('keuze'));
    wZ.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id");
    dZ.getElementById('tab-boodschappen').click(); await slaap(30);
    dZ.querySelector('.naaraankopen button') && dZ.querySelector('.naaraankopen button').click();
    await slaap(20);
    wZ.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'kzz12', naam: 'Nieuw', tijd: tijdstipTekst(new Date()) }])"); await slaap(30);
    controle('aankopen: open scherm ververst bij een nieuwe aankoop', [...dZ.querySelectorAll('.aankooprij .nm')].some((n) => n.textContent === 'Nieuw'));
    wZ.history.back(); await slaap(80);
    wZ.eval("handelen([{ actie: 'instelling', naam: 'aankopen', veld: 'bewaren', oud: '500', nieuw: '0' }])"); await slaap(20);
    const voor = wZ.eval('model.aankopen.size');
    const kid = wZ.eval("artikelen.find((a) => a.naam === 'Kaars').id");
    wZ.eval("afvinken(artikelen.find((a) => a.id === '" + kid + "'))"); await slaap(30);
    controle('aankopen bewaren 0: afvinken maakt geen aankoop', wZ.eval('model.aankopen.size') === voor);
  }

  /* 5z30. Dagelijks gebruik en UI 11–15. */
  if (deel('5z30 app: dagelijks gebruik')) {
    const odD = onedrive('winkel;Plus\nwinkel;AH\nwinkel;Jumbo\nartikel;Kaas;ligt=AH;op=2026-11-20T10:00\nartikel;Brood;ligt=Plus;op=2026-11-20T10:00\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\nactie;Tandarts;datum=2026-03-10;klaar=2026-03-10T09:00\nactie;Bellen;datum=' + datumTekstT(3) + '\n');
    const wD = await start(odD);
    await rust(800);
    const dD = wD.document;
    /* Punt 1: andere dag → opnieuw uitrekenen en tekenen, zonder wijziging in het bestand. */
    wD.eval("window.__getekend = 0; const __t = tekenAlles; tekenAlles = function () { window.__getekend++; return __t.apply(this, arguments); };");
    wD.eval('dagNagaan()');
    controle('dag: zelfde dag → niets opnieuw', wD.eval('window.__getekend') === 0);
    wD.eval("getekend.sleutel = 'gisteren'; dagNagaan()");
    controle('dag: andere dag → opnieuw uitrekenen en tekenen', wD.eval('window.__getekend') === 1 && wD.eval('getekend.sleutel') === wD.eval('momentSleutel(new Date())'));
    /* Het mandje blijft staan, ook de volgende dag; alleen leegmaken of weer op de lijst haalt iets eruit. */
    wD.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id; const __b = artikelen.find((a) => a.naam === 'Brood'); afvinken(__b);");
    await slaap(30);
    wD.eval("const __m = boodschappenStand.mandje.get(artikelen.find((a) => a.naam === 'Brood').id); __m.datum = verschuif(datumTekst(new Date()), -1, 'dag'); mandjeOpschonen();");
    controle('mandje: afgevinkt op een eerdere dag blijft staan', wD.eval('boodschappenStand.mandje.size') === 1);
    const __bid = wD.eval("artikelen.find((a) => a.naam === 'Brood').id");
    wD.eval("handelen([{ actie: 'zet', soort: 'artikel', id: '" + __bid + "', veld: 'op', oud: '', nieuw: tijdstipTekst(new Date()) }])"); await slaap(30);
    controle('mandje: weer op de lijst (bv. wekelijks terug) = uit het mandje', wD.eval('boodschappenStand.mandje.size') === 0);
    /* Afvinken onder "Elders": niet vastleggen dat het hier te koop is; de aankoop krijgt "Plus?". */
    const kid = wD.eval("artikelen.find((a) => a.naam === 'Kaas').id");
    const pid = wD.eval('boodschappenStand.id');
    wD.eval("afvinken(artikelen.find((a) => a.id === '" + kid + "'))"); await slaap(30);
    const aank = wD.eval("JSON.stringify(Array.from(model.aankopen.values()).filter((x) => x.naam === 'Kaas').map((x) => [x.winkel, x.onzeker]))");
    controle('niet bij: afvinken legt niet vast dat het hier te koop is; aankoop met winkel en vraagteken', !wD.eval("model.artikelen.get('" + kid + "').ligt.has('" + pid + "')") && aank === JSON.stringify([[pid, '1']]), aank);
    await slaap(1700); wD.eval("boodschappenStand.mandjeOpen = true; toonScherm('boodschappen')"); await slaap(30);
    const mr = [...dD.querySelectorAll('#winkelLijst .wrij.gedaan')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Kaas');
    const mkop = mr && mr.previousElementSibling; let kopje = mr; while (kopje && !kopje.classList.contains('subkop')) kopje = kopje.previousElementSibling;
    controle('winkelmand: onder Elders afgevinkt staat gewoon onder de winkel waar je was, zonder extra (19)', !!mr && !mr.querySelector('.winkels') && !!kopje && kopje.querySelector('.nm').textContent === wD.eval('huidigeWinkel().naam'), mr && mr.textContent); void mkop;
    wD.eval("logOpenen('aankoop')"); await slaap(30);
    const sub = [...dD.querySelectorAll('#aankopenScherm .aankooprij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Kaas').querySelector('.sub').textContent;
    controle('Aankopen: "Plus?" onder het artikel', sub === wD.eval('huidigeWinkel().naam') + '?', sub);
    wD.eval('logSluiten()'); await slaap(20);
    wD.eval("terugOpLijst('" + kid + "')"); await slaap(30);
    controle('niet bij: terugtikken laat de winkels van het artikel ongemoeid', !wD.eval("model.artikelen.get('" + kid + "').ligt.has('" + pid + "')") && wD.eval("model.artikelen.get('" + kid + "').ligt.size") === 1);
    /* Punt 10: typen wist "Van de lijst gehaald" niet. */
    dD.getElementById('tab-artikelen').click(); await slaap(30);
    wD.eval("scherm.filter = 'L'; tekenArtikelen()");
    [...dD.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Melk')).querySelector('.rondje').click();
    await slaap(1700);
    controle('van de lijst gehaald: zichtbaar na weghalen', !!dD.getElementById('weggehaald'));
    const inv = dD.getElementById('invoerTekst');
    inv.value = 'x'; inv.dispatchEvent(new wD.Event('input')); await slaap(10);
    controle('van de lijst gehaald: tijdens typen verborgen', !dD.getElementById('weggehaald'));
    inv.value = ''; inv.dispatchEvent(new wD.Event('input')); await slaap(10);
    controle('van de lijst gehaald: terug als het vak leeg is', !!dD.getElementById('weggehaald') && /Melk/.test(dD.getElementById('weggehaald').textContent));
    /* Punt 6: tijdens zoeken laat het rondje het vak niet los, en de zoektekst wordt geselecteerd. */
    inv.focus(); inv.value = 'Melk'; inv.dispatchEvent(new wD.Event('input')); await slaap(10);
    const rond = [...dD.querySelectorAll('#lijst .item')].find((r) => r.textContent.startsWith('Melk')).querySelector('.rondje');
    const pd = new wD.MouseEvent('mousedown', { bubbles: true, cancelable: true }); rond.dispatchEvent(pd);
    rond.click(); await slaap(20);
    controle('zoeken: rondje houdt het toetsenbord open en selecteert de zoektekst', pd.defaultPrevented && dD.activeElement === inv && inv.selectionStart === 0 && inv.selectionEnd === 4);
    inv.value = ''; inv.dispatchEvent(new wD.Event('input')); inv.blur();
    /* Punt 11: + bij Doen houdt het toetsenbord open. */
    dD.getElementById('tab-doen').click(); await slaap(30);
    const dt = dD.getElementById('doenTekst'); dt.focus();
    const pd2 = new wD.MouseEvent('mousedown', { bubbles: true, cancelable: true }); dD.getElementById('doenPlus').dispatchEvent(pd2);
    controle('doen: + laat het toetsenbord open', pd2.defaultPrevented);
    dt.blur();
    /* Punt 5: een afgeronde actie opnieuw intypen: de voorbije datum gaat eraf. */
    dt.value = 'Tandarts'; dD.getElementById('doenPlus').click(); await slaap(30);
    const tid = wD.eval("acties.find((a) => a.naam === 'Tandarts').id");
    controle('doen: afgeronde actie opnieuw intypen → open, zonder voorbije datum', wD.eval("acties.find((a) => a.id === '" + tid + "').open") && wD.eval("acties.find((a) => a.id === '" + tid + "').datum") === '');
    /* Punt 4 (nu): afronden zonder melding; terugtikken binnen 1,5 s = niets gebeurd. */
    wD.eval("doen.filter = 'alles'; tekenDoen()");
    const bid = wD.eval("acties.find((a) => a.naam === 'Bellen').id");
    const h0 = wD.eval('model.afgerond.size');
    dD.querySelector('#doenLijst .actierij[data-id="' + bid + '"] .rondje').click(); await slaap(20);
    controle('doen: gewone actie afronden: geen melding met Ongedaan maken', ![...dD.querySelectorAll('.melding button')].some((b) => b.textContent === 'Ongedaan maken'));
    dD.querySelector('#doenLijst .actierij[data-id="' + bid + '"] .rondje').click(); await slaap(20);
    controle('doen: terugtikken binnen 1,5 s → open, geen Afgerond-regel', wD.eval("acties.find((a) => a.id === '" + bid + "').open") && wD.eval('model.afgerond.size') === h0);
    dD.querySelector('#doenLijst .actierij[data-id="' + bid + '"] .rondje').click(); await slaap(20);
    Object.defineProperty(dD, 'hidden', { configurable: true, get: () => true }); dD.dispatchEvent(new wD.Event('visibilitychange'));
    controle('doen: naar de achtergrond binnen 1,5 s → meteen verstuurd', !wD.eval("acties.find((a) => a.id === '" + bid + "').open") && wD.eval('model.afgerond.size') === h0 + 1);
    Object.defineProperty(dD, 'hidden', { configurable: true, get: () => false });
    wD.eval("actieHeropenen(acties.find((a) => a.id === '" + bid + "'))"); await slaap(20);
    /* Punt 7 en UI 11: editor met "Naam", bij een dag een datumvak (kalender van de telefoon). */
    wD.eval("actieOpenen('" + bid + "')"); await slaap(30);
    const datumVak = dD.querySelector('.blader label input[type="date"]');
    controle('editor: label Naam en een datumvak bij een dag', dD.querySelector('label[for="actieNaam"]').textContent === 'Naam' && !!datumVak);
    datumVak.value = datumTekstT(21); datumVak.dispatchEvent(new wD.Event('change')); await slaap(10);
    controle('editor: datum kiezen in de kalender zet de dag', wD.eval('actieBewerk.datum') === datumTekstT(21) && dD.querySelector('.blader label').textContent === wD.eval("wanneerTreden('" + datumTekstT(21) + "', datumTekst(new Date()))[0]") && /^[a-z]{2} \d{1,2} [a-z]{3}( \d{4})?$/.test(dD.querySelector('.blader label').textContent), dD.querySelector('.blader label').textContent);
    /* Terug naar nu: Vandaag / Deze maand …, grijs als je er al staat. */
    const nuK = () => dD.querySelector('#wanneerNu button');
    controle('editor: knop Vandaag onder de datum, aan als het een andere dag is', !!nuK() && nuK().textContent === 'Vandaag' && !nuK().disabled);
    nuK().click(); await slaap(10);
    controle('editor: Vandaag zet de dag op vandaag; de knop wordt grijs', wD.eval('actieBewerk.datum') === datumTekstT(0) && nuK().disabled);
    [...dD.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Mnd').click(); await slaap(10);
    controle('editor: bij Maand heet de knop Deze maand (grijs: staat er al)', nuK().textContent === 'Deze maand' && nuK().disabled);
    dD.querySelector('.blader button[aria-label="Later"]').click(); await slaap(10);
    { const kn = [...dD.querySelectorAll('.blader > *')];
      controle('editor: datumregel: pijl links, datum, pijl rechts; geen icoon', kn.length === 3 && kn[0].getAttribute('aria-label') === 'Eerder' && kn[2].getAttribute('aria-label') === 'Later' && !dD.querySelector('.blader .naarnu'), kn.map((x) => x.outerHTML.slice(0, 40)).join('|')); }
    controle('editor: een maand later → Deze maand aan, tik = terug', !nuK().disabled && (nuK().click(), wD.eval('actieBewerk.datum') === datumTekstT(0).slice(0, 7)));
    for (const [s, w] of [['Kw.', 'Dit kwartaal'], ['Jr', 'Dit jaar'], ['Jr', '']]) { // nog eens Jr: geen datum
      [...dD.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === s).click(); await slaap(10);
      controle('editor: knop bij ' + s + ': ' + (w || 'geen'), w ? nuK() && nuK().textContent === w : !nuK());
    }
    /* Met de muis: een klik op de datum opent de kalender zelf; met een vinger doet de telefoon dat. */
    [...dD.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Dag').click(); await slaap(10);
    const dv = dD.querySelector('.blader label input[type="date"]'); let open = 0; dv.showPicker = () => { open++; };
    const muis = new wD.MouseEvent('click', { bubbles: true, cancelable: true }); Object.defineProperty(muis, 'pointerType', { value: 'mouse' }); dv.dispatchEvent(muis);
    const vinger = new wD.MouseEvent('click', { bubbles: true, cancelable: true }); Object.defineProperty(vinger, 'pointerType', { value: 'touch' }); dv.dispatchEvent(vinger);
    controle('editor: klik met de muis op de datum opent de kalender, een tik met de vinger laat het aan de telefoon', open === 1 && muis.defaultPrevented && !vinger.defaultPrevented, open);
    dD.getElementById('actieDicht').click(); await slaap(20);
    const vraag = dD.getElementById('keuze');
    if (vraag) { const w = [...vraag.querySelectorAll('.knop')].find((b) => /weggooien|Niet opslaan/i.test(b.textContent)); if (w) w.click(); await slaap(20); }
    /* UI 15: geen dubbel woord in de kop "Winkels". */
    dD.getElementById('tab-winkels').click(); await slaap(30);
    const kop = dD.querySelector('#winkelsOverzicht .kopbalk');
    controle('winkels: kop "Winkels" met alleen het getal (UI 15)', kop && kop.querySelector('.kopnaam').textContent === 'Winkels' && kop.querySelector('.tal').textContent === '3', kop && kop.textContent);
    /* UI 12: infomelding met een paarse streep links. */
    controle('infomelding (ongedaan maken): paars verloop, witte tekst, schaduw', /\.melding\.info\{background:linear-gradient\(115deg,var\(--paarsv\),var\(--violetv\)\);color:#FFFFFF;box-shadow:/.test([...dD.querySelectorAll('style')].map((x) => x.textContent).join('')));
  }

  /* 5z31. Netwerk: naam hooguit eens per week opvragen; aantal backups zonder netwerkvraag. */
  if (deel('5z31 sync: netwerk: naam eens per week, aantal backups onthouden')) {
    const odN = onedrive('');
    const gedeeld = new (require('fake-indexeddb').IDBFactory)();
    const wN = await start(odN, null, gedeeld);
    await rust(1500);
    const eerste = odN.verzoeken.filter((v) => /\/me\b/.test(v)).length;
    /* start() zet een test-aanmelding neer; geef de bewaarde mee, zoals een echte tweede start die vindt. */
    const bewaard = await wN.eval("kvLees('auth')");
    controle('naam: tijdstip van opvragen bewaard', !!bewaard && bewaard.naam === 'Testspeler Een' && bewaard.naamOp > 0);
    const wN2 = await start(odN, { auth: bewaard }, gedeeld);
    await rust(1500);
    const tweede = odN.verzoeken.filter((v) => /\/me\b/.test(v)).length - eerste;
    controle('naam: bij de eerste start opgevraagd, bij de volgende niet', eerste === 1 && tweede === 0, eerste + '/' + tweede);
    const voor = odN.verzoeken.length;
    wN2.document.getElementById('tab-instellingen').click(); await slaap(50);
    controle('ronde: alleen de nodige velden van het bestand opgevraagd ($select)', odN.verzoeken.some((v) => /^GET .*thuis\.json\?\$select=id,eTag,size,lastModifiedDateTime,parentReference,@microsoft\.graph\.downloadUrl$/.test(v)) && !odN.verzoeken.some((v) => /^GET https:\/\/graph.*thuis\.json$/.test(v)));
    /* Gedaan ruimt de app niet op (geen bewaartijd meer): een oude afgeronde actie blijft, ook na opruimen. */
    await wN2.eval("handelen([{ actie: 'afgerond', soort: 'afgerond', id: 'houd1', naam: 'Oud', tijd: '" + datumTekstT(-60) + "T10:00' }, { actie: 'nieuw', soort: 'actie', id: 'aoud1', velden: { naam: 'Oud', klaar: '" + datumTekstT(-60) + "T10:00' } }, { actie: 'nieuw', soort: 'actie', id: 'anie1', velden: { naam: 'Nieuw', klaar: '" + datumTekstT(-2) + "T10:00' } }])");
    await wN2.eval("opruimen(model, new Date()); bouwModel()");
    const namenN = () => wN2.eval("Array.from(model.acties.values()).map((x) => x.naam).join() + '|' + Array.from(model.afgerond.values()).map((x) => x.naam).join()");
    controle('Gedaan: een oude afgeronde actie blijft staan (zelf leegmaken); Afgerond ook', /Oud/.test(namenN().split('|')[0]) && namenN().split('|')[1] === 'Oud', namenN());
    /* Bezig: een knop die even duurt, laat meteen zien dat hij werkt en kan niet dubbel. */
    wN2.eval("herlaadMetWachtendeWorker = () => {}; melding('m-versie', 'Nieuwe versie beschikbaar.', [{ tekst: 'Herladen', klasse: 'warn', actie: herlaadVoorUpdate }])");
    wN2.document.querySelector('#m-versie .knop').click(); await slaap(30);
    const hk = wN2.document.querySelector('#m-versie .knop');
    controle('herladen: knop meteen bezig (rondje, "Herladen…", uitgeschakeld)', hk.disabled && hk.classList.contains('bezig') && !!hk.querySelector('.draai') && hk.textContent === 'Herladen…');
    controle('Instellingen openen: geen netwerkvraag voor het aantal backups', odN.verzoeken.slice(voor).every((v) => !/children/.test(v)), odN.verzoeken.slice(voor).join(' | '));
  }

  /* 5z32. Vangnet: geeft de server bij $select geen downloadlink, dan één keer zonder selectie. */
  if (deel('5z32 sync: netwerk: vangnet als de selectie geen downloadlink geeft')) {
    const odS = onedrive('artikel;Thee;op=2026-11-20T10:00\n');
    odS.zonderLinkBijSelectie = true;
    const wS = await start(odS);
    await rust(1500);
    controle('vangnet: zonder downloadlink bij de selectie toch het bestand gelezen', wS.eval("artikelen.some((a) => a.naam === 'Thee')") && odS.verzoeken.some((v) => /^GET https:\/\/graph.*\/items\/[^/?]+$/.test(v)), odS.verzoeken.join(' | '));
    controle('vangnet: geen foutmelding', !wS.eval('sync.fout'), wS.eval('sync.fout'));
  }

  /* 5z33. Vergrootglas in de balk; @, /, = en * zijn gewone tekst (geen lijstje erboven, + aan); soort volgt het filter. */
  if (deel('5z33 artikelen: vergrootglas; @, / en = zijn gewone tekst; soort volgt het filter')) {
    const odW = onedrive('winkel;Plus;route=Groente|Zuivel\nartikel;Melk;ligt=Plus:Zuivel\n');
    const wW = await start(odW);
    await rust(1500);
    const dW = wW.document, vak = dW.getElementById('invoerTekst');
    controle('balk: links een vergrootglas, geen soortmenu', !dW.getElementById('soortMenu') && /Zoeken/.test(dW.getElementById('invoerZoek').getAttribute('aria-label')));
    /* Alleen # is bijzonder: @, /, =, * zijn gewone tekst (geen lijstje erboven; + voegt toe). */
    const lijstje = [];
    for (const t of ['@', '@Pl', '/', '=Zu', '*']) { vak.focus(); vak.value = t; vak.dispatchEvent(new wW.Event('input')); await slaap(20);
      if (!dW.getElementById('tagLijst').hidden && dW.getElementById('tagLijst').getAttribute('aria-label') !== 'Toevoegen') lijstje.push(t); }
    controle('@, /, = en *: geen lijstje met winkels, afdelingen of recepten', !lijstje.length, lijstje.join());
    vak.value = '@Plus'; vak.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('@Plus: + staat aan (gewone naam)', !dW.getElementById('invoerPlus').classList.contains('uit'));
    vak.value = '#@'; vak.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('"#@": zoekt een tag die met @ begint → geen lijst', dW.getElementById('tagLijst').hidden);
    /* Soort volgt het filter dat je tijdens het zoeken aantikt. */
    vak.focus(); vak.value = 'Peren'; vak.dispatchEvent(new wW.Event('input')); await slaap(20);
    [...dW.querySelectorAll('#filters .filter')][2].click(); await slaap(20);
    dW.getElementById('invoerPlus').click(); await slaap(30);
    controle('tijdens zoeken Wekelijks aangetikt → nieuw artikel wekelijks', wW.eval("(artikelen.find((a) => a.naam === 'Peren') || {}).soort") === 'wekelijks', wW.eval("(artikelen.find((a) => a.naam === 'Peren') || {}).soort"));
    wW.close();
  }

  /* 5z34. Winkel: afdelingen als rijen; een afdeling opent een eigen scherm met de artikelen en "Artikel" om artikelen hierheen te halen of nieuw te maken. */
  if (deel('5z34 winkels: artikelen per afdeling')) {
    const odW = onedrive('winkel;Plus;route=Groente|Zuivel|Brood\nwinkel;Albert Heijn\nwinkel;Gamma\n' +
      'artikel;Appels;ligt=Plus:Groente\nartikel;Melk;ligt=Plus:Zuivel\nartikel;Kaas;ligt=Plus:Zuivel|Albert Heijn\nartikel;Stroopwafels;ligt=Plus|Albert Heijn\nartikel;Schroeven\n');
    const wW = await start(odW);
    await rust(1500);
    const dW = wW.document;
    dW.getElementById('tab-winkels').click(); await slaap(30);
    const open = (naam) => { [...dW.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith(naam)).click(); };
    open('Plus'); await slaap(30);
    const afd = () => [...dW.querySelectorAll('#afdelingen .afdrij')].map((r) => r.querySelector('.nm').textContent + r.querySelector('.tal').textContent).join();
    const items = () => [...dW.querySelectorAll('#afdArtikelen .item, #afdelingen .item')].map((r) => r.querySelector('.naam > span').textContent).join();
    const zonder = () => { const b = dW.getElementById('zonderAfd'); return b ? b.querySelector('.kopnaam').textContent + b.querySelector('.tal').textContent + ':' + [...b.querySelectorAll('.item')].map((r) => r.querySelector('.naam > span').textContent + (r.querySelector('.waar') ? (r.querySelector('.waar').innerHTML === wW.eval('AFD_ICOON') ? '@' : '?') : '')).join() : ''; };
    controle('"Afdeling?" bovenaan met de artikelen en het afdelingsicoon (zoals Boodschappen), daaronder de route', zonder() === 'Afdeling?1:Stroopwafels@' && dW.getElementById('zonderAfd').nextElementSibling.querySelector('#afdelingen') !== null);
    controle('afdelingen in de route als rijen met aantal en pijltje, geen "Afdeling?" in de route, geen knop "alles"', afd() === 'Groente1,Zuivel2,Brood0' && !dW.querySelector('#afdelingen .item') && !dW.querySelector('#afdelingen .greep') &&
      !dW.querySelector('#winkelDetail .alles') && !!dW.querySelector('#afdelingen .afdrij svg') && !dW.querySelector('#afdelingen .afdrij[aria-expanded]'), afd());
    const kop = (n) => [...dW.querySelectorAll('#afdelingen .afdrij')].find((r) => r.querySelector('.nm').textContent === n);
    kop('Zuivel').click(); await slaap(30);
    const scherm = () => (dW.querySelector('#winkelDetail h2 .nm') || {}).textContent + '/' + (dW.querySelector('#winkelDetail h2 .sub') || {}).textContent;
    controle('tik op Zuivel: eigen scherm met de artikelen, winkel eronder, invoer "Artikel"', scherm() === 'Zuivel/Plus' && items() === 'Kaas,Melk' && !dW.getElementById('afdelingen') &&
      dW.getElementById('winkelsTekst').placeholder === 'Artikel' && dW.querySelector('#winkelDetail .kopbalk h3').textContent === 'Artikelen' && dW.querySelector('#winkelDetail .kopbalk .tal').textContent === '2' && !!dW.querySelector('#winkelDetail .bewerk'), scherm() + ' | ' + items());
    const kaas = [...dW.querySelectorAll('#afdArtikelen .item')].find((r) => r.textContent.startsWith('Kaas'));
    controle('in een winkel geen winkels onder een artikel', !kaas.querySelector('.winkels'));
    const rijA = (n) => [...dW.querySelectorAll('#afdArtikelen .item')].find((r) => r.textContent.startsWith(n));
    rijA('Melk').querySelector('.rondje').click(); await slaap(30);
    controle('rondje zet op de lijst; je blijft in de afdeling', wW.eval("!!artikelen.find((a) => a.naam === 'Melk').op") && scherm() === 'Zuivel/Plus' && rijA('Melk').querySelector('.rondje').getAttribute('aria-pressed') === 'true');
    rijA('Melk').querySelector('.rondje').click(); await slaap(30);
    controle('nog eens: weer eraf', wW.eval("!artikelen.find((a) => a.naam === 'Melk').op"));
    rijA('Kaas').querySelector('.tekst').click(); await slaap(30);
    controle('tik op de naam: editor open, op het tabblad Winkels', !dW.getElementById('artikelScherm').hidden && dW.getElementById('artikelScherm').parentNode.id === 'deel' && wW.getComputedStyle(dW.getElementById('scherm-winkels')).display === 'none' &&
      dW.getElementById('artikelNaam').value === 'Kaas' && dW.getElementById('balk-winkels').hidden && !dW.getElementById('balk-artikel').hidden);
    dW.getElementById('artikelDicht').click(); await slaap(30);
    controle('editor dicht: terug in de afdeling', dW.getElementById('artikelScherm').hidden && scherm() === 'Zuivel/Plus' && !dW.getElementById('balk-winkels').hidden && !dW.getElementById('midden').classList.contains('indeel'), scherm());
    /* terugknop: eerst het artikel, dan de afdeling, dan de winkel */
    rijA('Melk').querySelector('.tekst').click(); await slaap(30);
    wW.history.back(); await slaap(80);
    controle('terugknop vanuit het artikel: terug in de afdeling', dW.getElementById('artikelScherm').hidden && scherm() === 'Zuivel/Plus', scherm());
    wW.history.back(); await slaap(80);
    controle('nog eens terug: de route van de winkel', !!dW.getElementById('afdelingen') && dW.querySelector('#winkelDetail h2').textContent === 'Plus' && dW.getElementById('winkelsTekst').placeholder === 'Artikel of afdeling', dW.querySelector('#winkelDetail h2').textContent);
    wW.history.back(); await slaap(80);
    controle('nog eens terug: het overzicht van de winkels', dW.getElementById('winkelDetail').hidden && !dW.getElementById('winkelsOverzicht').hidden && !dW.getElementById('scherm-winkels').hidden);
    open('Plus'); await slaap(30);
    /* daarna op Artikelen: de editor opent daar weer gewoon */
    dW.getElementById('tab-artikelen').click(); await slaap(30);
    const iv = dW.getElementById('invoerTekst'); iv.value = 'Appels'; iv.dispatchEvent(new wW.Event('input')); await slaap(20);
    { const voor = wW.eval("!!artikelen.find((a) => a.naam === 'Appels').op");
      [...dW.querySelectorAll('#lijst .item')][0].querySelector('.tekst').click(); await slaap(30);
      controle('gevonden tijdens het typen: tik op de naam zet het op de lijst (zoals intypen en +), geen bewerkscherm, vak leeg', !voor && wW.eval("!!artikelen.find((a) => a.naam === 'Appels').op") && dW.getElementById('artikelScherm').hidden && iv.value === '' && wW.eval('scherm.filter') === 'L'); }
    wW.eval("scherm.filter = ''; tekenArtikelen()"); await slaap(20);
    const rij = [...dW.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Appels');
    rij.querySelector('.tekst').click(); await slaap(30);
    controle('editor vanuit Artikelen: weer op Artikelen', !dW.getElementById('artikelScherm').hidden && !dW.getElementById('scherm-artikelen').hidden && wW.getComputedStyle(dW.getElementById('scherm-artikelen')).display === 'none');
    dW.getElementById('artikelDicht').click(); await slaap(30);
    iv.value = ''; iv.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('editor dicht: Artikelen terug met de balk', dW.getElementById('artikelScherm').hidden && !dW.getElementById('balk-artikelen').hidden && !dW.getElementById('midden').classList.contains('indeel'));
    /* het icoon in de afdeling */
    dW.getElementById('tab-winkels').click(); await slaap(30);
    open('Plus'); await slaap(30); kop('Zuivel').click(); await slaap(20);
    const kaasRij = () => rijA('Kaas');
    kaasRij().querySelector('.icoon').click(); await slaap(30);
    controle('tik op het icoon in de afdeling: Artikel bewerken (zoals de naam), geen teller', !dW.querySelector('#winkelDetail .teller') && !dW.getElementById('artikelScherm').hidden, scherm());
    dW.getElementById('artikelDicht').click(); await slaap(30);
    /* typen in de afdeling: artikelen van deze winkel die elders liggen, en + Artikel */
    const vak = dW.getElementById('winkelsTekst');
    const typ = async (t) => { vak.focus(); vak.value = t; vak.dispatchEvent(new wW.Event('input')); await slaap(20); };
    const keuze = () => dW.getElementById('tagLijst').hidden ? '' : [...dW.querySelectorAll('#tagLijst .tagoptie')].map((b) => (b.querySelector('.plusnaam') ? b.getAttribute('aria-label') : b.querySelector('.nm').firstChild.textContent) + ':' + ((b.querySelector('.sub') || {}).textContent || '')).join(',');
    await typ('a');
    controle('typen: eerst wat hier al ligt (zonder regeltje), dan artikelen van deze winkel die elders liggen (met waar), en + Artikel; andere winkels niet', keuze() === 'Kaas:,Appels:Groente,Stroopwafels:Afdeling?,Nieuw artikel: a:', keuze());
    controle('typen filtert ook de lijst van de afdeling, kop telt wat je ziet', items() === 'Kaas' && dW.querySelector('#winkelDetail .kopbalk .tal').textContent === '1', items());
    [...dW.querySelectorAll('#tagLijst .tagoptie')].find((b) => b.querySelector('.nm').firstChild.textContent === 'Appels').click(); await slaap(30);
    controle('Appels kiezen: ligt nu in Zuivel, vak leeg, lijstje dicht', items() === 'Appels,Kaas,Melk' && vak.value === '' && dW.getElementById('tagLijst').hidden && wW.eval("artikelen.find((a) => a.naam === 'Appels').plekken.map((p) => winkelOpId.get(p.winkel).naam + ':' + p.afd).join()") === 'Plus:' + wW.eval("winkels.find((w) => w.naam === 'Plus').afdelingen[1].id"), items());
    await typ('schroeven');
    controle('Schroeven (nergens vastgelegd): in het lijstje met zijn soorticoon, zonder winkelicoon, geen + Artikel', keuze() === 'Schroeven:' && ![...dW.querySelectorAll('#tagLijst svg')].some((x) => /M4 9l1.5-5h13/.test(x.innerHTML)) && !!dW.querySelector('#tagLijst .tagoptie > svg'), keuze());
    dW.getElementById('winkelsPlus').click(); await slaap(30);
    controle('artikel erbij in een afdeling: de regel licht op', [...dW.querySelectorAll('#winkelDetail .item.oplicht')].some((x) => naamVanRij(x) === 'Schroeven'));
    controle('+ bij een bestaande naam: geen tweede artikel, het bestaande ligt nu hier', items() === 'Appels,Kaas,Melk,Schroeven' && wW.eval("artikelen.filter((a) => normNaam(a.naam) === 'schroeven').length") === 1, items());
    /* een artikel dat alleen in een andere winkel ligt */
    wW.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'drp01', velden: { naam: 'Drop' } }, { actie: 'plaats', soort: 'artikel', id: 'drp01', winkel: winkels.find((w) => w.naam === 'Albert Heijn').id, afd: '' }])"); await slaap(20);
    await typ('dro');
    controle('andere winkel: in het lijstje met een winkelicoon, zonder regeltje', keuze() === 'Drop:,Nieuw artikel: dro:' && !!dW.querySelector('#tagLijst .tagoptie svg'), keuze());
    dW.querySelector('#tagLijst .tagoptie').click(); await slaap(20);
    const waar = () => [...dW.querySelectorAll('#keuze .waarrij')].map((r) => r.querySelector('.wn').textContent + ':' + r.querySelector('.wa').textContent + (r.classList.contains('nieuw') ? '+' : '')).join('|');
    controle('tik: paneel met waar hij ligt (winkel zonder afdelingen: niets erachter) en, paars, waar hij bij komt; Annuleren en Voeg toe', !!dW.getElementById('keuze') && waar() === 'Albert Heijn:|+ Plus:Zuivel+' &&
      [...dW.querySelectorAll('#keuze .bewerkknoppen .knop')].map((k) => k.textContent).join() === 'Annuleren,Voeg toe', waar());
    dW.querySelector('#keuze .bewerkknoppen .knop').click(); await slaap(20);
    controle('Annuleren: niets veranderd', !dW.getElementById('keuze') && wW.eval("artikelen.find((a) => a.naam === 'Drop').plekken.length") === 1);
    await typ('dro'); dW.querySelector('#tagLijst .tagoptie').click(); await slaap(20);
    dW.querySelectorAll('#keuze .bewerkknoppen .knop')[1].click(); await slaap(30);
    controle('Voeg toe: ook hier, de andere winkel blijft', items().split(',').includes('Drop') && wW.eval("artikelen.find((a) => a.naam === 'Drop').plekken.map((p) => winkelOpId.get(p.winkel).naam).sort().join()") === 'Albert Heijn,Plus', items());
    await typEnter(wW, vak, 'Yoghurt');
    controle('Enter: nieuw artikel, regelmatig, meteen in deze afdeling', items() === 'Appels,Drop,Kaas,Melk,Schroeven,Yoghurt' && wW.eval("(artikelen.find((a) => a.naam === 'Yoghurt') || {}).soort") === 'regelmatig' && !wW.eval("artikelen.find((a) => a.naam === 'Yoghurt').op"), items());
    await typ('stroopwafels');
    controle('precieze naam in het lijstje: geen + Artikel ernaast', keuze() === 'Stroopwafels:Afdeling?', keuze());
    await typ('kaas');
    controle('wat hier al ligt: bovenaan in het lijstje, geen + Artikel', keuze() === 'Kaas:', keuze());
    dW.querySelector('#tagLijst .tagoptie').click(); await slaap(30);
    controle('tik op wat hier al ligt: het artikel open, vak leeg, lijstje dicht', !dW.getElementById('artikelScherm').hidden && dW.getElementById('artikelNaam').value === 'Kaas' && vak.value === '' && dW.getElementById('tagLijst').hidden);
    wW.eval('artikelDicht()'); await slaap(20);
    await typ('');
    dW.querySelector('#winkelDetail .bewerk').click(); await slaap(20);
    controle('potlood: "Afdeling bewerken" met de naam', !!dW.getElementById('keuze') && dW.getElementById('keuze').getAttribute('aria-label') === 'Afdeling bewerken' && dW.getElementById('bewerkNaam').value === 'Zuivel');
    dW.querySelector('#keuze .kruis').click(); await slaap(20);
    dW.querySelector('#winkelDetail .terug').click(); await slaap(30);
    controle('terug: de route, met de nieuwe aantallen', afd() === 'Groente0,Zuivel6,Brood0' && zonder() === 'Afdeling?1:Stroopwafels@', afd() + ' | ' + zonder());
    dW.querySelector('#zonderAfd .item .tekst').click(); await slaap(30);
    dW.getElementById('tab-doen').click(); await slaap(30);
    controle('tabblad wisselen met de editor open: editor dicht, geen deelscherm meer', dW.getElementById('artikelScherm').hidden && !dW.getElementById('midden').classList.contains('indeel') && !dW.getElementById('scherm-doen').hidden && dW.getElementById('balk-winkels').hidden);
    /* Volgorde-knop */
    dW.getElementById('tab-winkels').click(); await slaap(30);
    if (!dW.getElementById('winkelsOverzicht').hidden) open('Plus');
    if (dW.querySelector('#winkelDetail h2 .sub')) dW.querySelector('#winkelDetail .terug').click();
    await slaap(30);
    dW.querySelector('#winkelDetail .kopbalk .volgorde').click(); await slaap(20);
    controle('Volgorde: dezelfde rij (icoon, naam, aantal) met de greep (geen potlood), geen artikelen, geen Afdeling?', dW.querySelectorAll('#afdelingen .sleeprij .greep').length === 3 && !dW.querySelector('#afdelingen .potlood') && !dW.getElementById('zonderAfd') &&
      dW.querySelectorAll('#afdelingen .afdrij.sleeprij .tal').length === 3 && !dW.querySelector('#afdelingen .item')); // dezelfde rij, met het aantal
    dW.querySelector('#afdelingen .sleeprij .nm').click(); await slaap(20);
    controle('tik op de naam: "Afdeling bewerken"', !!dW.getElementById('keuze') && dW.getElementById('keuze').getAttribute('aria-label') === 'Afdeling bewerken' && dW.getElementById('bewerkNaam').value === 'Groente');
    dW.querySelector('#keuze .kruis').click(); await slaap(20);
    dW.querySelector('#winkelDetail .kopbalk .volgorde').click(); await slaap(20);
    controle('ster: vaste naam, alleen ingedrukt wisselt', (() => { const st = dW.querySelector('#winkelDetail .ster'); const v = st.getAttribute('aria-pressed'); st.click();
      const st2 = dW.querySelector('#winkelDetail .ster'); const ok = st2.getAttribute('aria-label') === 'Favoriet' && st2.getAttribute('aria-pressed') !== v; st2.click(); return ok; })());
    controle('Volgorde-knop: vaste naam, alleen ingedrukt wisselt', dW.querySelector('#winkelDetail .volgorde').getAttribute('aria-label') === 'Volgorde wijzigen');
    controle('nog eens op de knop: weer gewoon', !dW.querySelector('#afdelingen .greep') && dW.querySelectorAll('#afdelingen .afdrij').length === 3 && !!dW.getElementById('zonderAfd'));
    /* zoeken in de winkel: alleen passende afdelingen */
    const vk = dW.getElementById('winkelsTekst');
    vk.value = 'zui'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken in de winkel: alleen Zuivel (en geen Afdeling?)', afd() === 'Zuivel6' && !dW.getElementById('zonderAfd'), afd());
    vk.value = 'afd'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken op "afd": "Afdeling?" (zoekt op wat er staat)', afd() === '' && zonder() === 'Afdeling?1:Stroopwafels@', afd() + ' | ' + zonder());
    const zRij1 = dW.querySelector('#zonderAfd .item');
    vk.value = 'afde'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    const zRij2 = dW.querySelector('#zonderAfd .item'), zWaar = dW.querySelectorAll('#zonderAfd .waar').length;
    /* Een afdeling erbij terwijl de regel hergebruikt wordt: het afdelingsicoon kent hem (de winkel bij de tik opgezocht). */
    const kruid = wW.eval("(() => { const id = nieuweId(); handelen([{ actie: 'afdErbij', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, afd: { id, naam: 'Kruid' } }]); return id; })()");
    vk.value = 'afd'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    const zRij3 = dW.querySelector('#zonderAfd .item');
    zRij3.querySelector('.waar').click(); await slaap(20);
    const kruidKeuze = [...dW.querySelectorAll('#keuze .optie')].map((o) => o.textContent).join('|');
    wW.eval('sluitKeuze()'); await slaap(10);
    wW.eval("handelen([{ actie: 'afdWeg', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, afd: '" + kruid + "' }])"); await slaap(20);
    controle('Afdeling? in Winkels: ook een hergebruikte regel kiest uit de afdelingen van nu (Kruid erbij)', zRij3 === zRij1 && /Kruid/.test(kruidKeuze), [zRij3 === zRij1, kruidKeuze].join(' | '));
    const treffers = () => { const b = dW.getElementById('winkelTreffers'); return b ? b.querySelector('.kopbalk h3').textContent + b.querySelector('.kopbalk .tal').textContent + ':' + [...b.querySelectorAll('.subkop, .item')].map((x) => x.classList.contains('subkop') ? '[' + x.querySelector('.nm').textContent + x.querySelector('.tal').textContent + ']' : x.querySelector('.naam > span').textContent).join() : ''; };
    vk.value = 'mel'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken op een artikel in de winkel: "Artikelen" met de afdeling als subkop; geen passende afdeling = route weg', treffers() === 'Artikelen1:[Zuivel1],Melk' && dW.getElementById('afdelingen').closest('.blok').hidden, treffers());
    const tRij1 = dW.querySelector('#winkelTreffers .item');
    vk.value = 'melk'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken in een winkel: regels van Afdeling? en Artikelen worden hergebruikt (niet bij elke toets opnieuw gebouwd), één afdelingsicoon',
      !!zRij1 && zRij1 === zRij2 && zWaar === 1 && !!tRij1 && tRij1 === dW.querySelector('#winkelTreffers .item'), [!!zRij1, zRij1 === zRij2, zWaar, tRij1 === dW.querySelector('#winkelTreffers .item')].join());
    vk.value = 'e'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken met treffers in route en artikelen: allebei', !dW.getElementById('afdelingen').closest('.blok').hidden && afd() === 'Groente0,Zuivel6' && treffers() === 'Artikelen3:[Zuivel3],Appels,Melk,Schroeven', afd() + ' | ' + treffers());
    vk.value = 'xyz'; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    controle('zoeken zonder treffer: Niets gevonden', /Niets gevonden/.test(dW.getElementById('afdelingen').textContent) && !dW.querySelector('#afdelingen .afdrij'));
    vk.value = ''; vk.dispatchEvent(new wW.Event('input')); await slaap(20);
    /* een andere winkel: niets open, Volgorde uit */
    dW.querySelector('#winkelDetail .kopbalk .volgorde').click(); await slaap(20);
    dW.querySelector('#winkelDetail .terug').click(); await slaap(30);
    open('Albert Heijn'); await slaap(30);
    controle('winkel zonder afdelingen: meteen de artikelen onder "Artikelen", geen Volgorde- en alles-knop', dW.querySelector('#winkelDetail .kopbalk h3').textContent === 'Artikelen' &&
      dW.querySelector('#winkelDetail .kopbalk .tal').textContent === '3' && items() === 'Drop,Kaas,Stroopwafels' && !dW.querySelector('#winkelDetail .volgorde') && !dW.querySelector('#winkelDetail .alles'), items());
    dW.querySelector('#winkelDetail .terug').click(); await slaap(30);
    open('Gamma'); await slaap(30);
    controle('winkel zonder artikelen: "Geen artikelen", invoer "Artikel of afdeling"', /Geen artikelen/.test(dW.getElementById('afdelingen').textContent) && dW.querySelector('#winkelDetail .kopbalk .tal').textContent === '' && dW.getElementById('winkelsTekst').placeholder === 'Artikel of afdeling');
    await typ('dro');
    controle('winkel zonder afdelingen, typen: artikelen uit andere winkels, + Artikel en + Afdeling', keuze() === 'Drop:,Nieuw artikel: dro:,Nieuwe afdeling: dro:', keuze());
    await typEnter(wW, vak, 'Hamer');
    controle('winkel zonder afdelingen, Enter: nieuw artikel hier, zonder afdeling', items() === 'Hamer' && wW.eval("artikelen.find((a) => a.naam === 'Hamer').plekken.map((p) => winkelOpId.get(p.winkel).naam + ':' + p.afd).join()") === 'Gamma:', items());
    await typ('ham');
    controle('winkel zonder afdelingen, typen filtert de artikelen', items() === 'Hamer' && dW.querySelector('#winkelDetail .kopbalk .tal').textContent === '1', items());
    await typ('Gereedschap');
    [...dW.querySelectorAll('#tagLijst .tagoptie')].find((b) => /^Nieuwe afdeling/.test(b.getAttribute('aria-label') || '')).click(); await slaap(30);
    controle('+ Afdeling: de eerste afdeling; nu de route met Afdeling? bovenaan; invoer blijft "Artikel of afdeling"', afd() === 'Gereedschap0' && zonder() === 'Afdeling?1:Hamer@' && vak.value === '' && vak.placeholder === 'Artikel of afdeling', afd() + ' | ' + zonder());
    dW.querySelector('#zonderAfd .waar').click(); await slaap(20);
    [...dW.querySelectorAll('#keuze .optie')].find((o) => o.textContent === 'Gereedschap').click(); await slaap(30);
    controle('afdelingsicoon: afdeling kiezen in déze winkel; Afdeling? weg, Hamer in Gereedschap', afd() === 'Gereedschap1' && zonder() === '', afd() + ' | ' + zonder());
    dW.querySelector('#winkelDetail .terug').click(); await slaap(30);
    open('Plus'); await slaap(30);
    await typEnter(wW, vak, 'Sla');
    controle('route: invoer "Artikel of afdeling"; Enter = nieuw artikel onder Afdeling?', vak.placeholder === 'Artikel of afdeling' && /Sla@/.test(zonder()) && wW.eval("artikelen.find((a) => a.naam === 'Sla').plekken.map((p) => winkelOpId.get(p.winkel).naam + ':' + p.afd).join()") === 'Plus:', zonder());
    await typ('Brood');
    controle('route: elke afdeling met het bordje vooraan (zoals het pannetje bij recepten)', [...dW.querySelectorAll('#afdelingen .afdrij')].every((x) => x.firstElementChild.tagName.toLowerCase() === 'svg' && /M8 2v4M16 2v4/.test(x.firstElementChild.innerHTML)));
    controle('route: bestaande afdeling geen + Afdeling', !/Nieuwe afdeling/.test(keuze()), keuze());
    await typ('kaas');
    controle('route: wat hier al ligt bovenaan in het lijstje met zijn afdeling, geen + Artikel', /^Kaas:Zuivel(,|$)/.test(keuze()) && !/\+ Artikel|Nieuw artikel/.test(keuze()), keuze());
    await typ('Kassa');
    [...dW.querySelectorAll('#tagLijst .tagoptie')].find((b) => b.getAttribute('aria-label') === 'Nieuwe afdeling: Kassa').click(); await slaap(30);
    controle('route: + Afdeling zet hem achteraan de route', /,Kassa0$/.test(afd()), afd());
    wW.eval("handelen([{ actie: 'weg', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Sla').id }, { actie: 'afdWeg', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, afd: winkels.find((w) => w.naam === 'Plus').afdelingen.find((a) => a.naam === 'Kassa').id }])"); await typ(''); vak.blur(); await slaap(30);
    controle('opnieuw geopend: de route, Volgorde uit', afd() === 'Groente0,Zuivel6,Brood0' && zonder() === 'Afdeling?1:Stroopwafels@' && dW.querySelector('#winkelDetail .volgorde').getAttribute('aria-pressed') === 'false', afd());
    wW.close();
  }

  /* 5z35. Deelschermen: het tabblad eronder tekent niet zolang er iets open is, wel bij sluiten; zelfde scrollpositie en balk. */
  if (deel('5z35 app: deelschermen: tabblad eronder en scrollpositie')) {
    const nu = new Date(); const tijd = datumTekstT(0) + 'T09:00';
    const odS = onedrive('actie;Afval;herhaal=week;datum=' + datumTekstT(3) + '\nactie;Bellen\n' +
      'afgerond;Bellen;tijd=' + tijd + '\naankoop;Melk;tijd=' + tijd + '\nartikel;Melk;op=' + tijd + '\n');
    const wS = await start(odS); await rust(1500); const dS = wS.document;
    const midden = dS.getElementById('midden');
    dS.getElementById('tab-doen').click(); await slaap(30);
    wS.eval("doen.filter = 'alles'; tekenDoen()");
    midden.scrollTop = 150;
    const aid = wS.eval("acties.find((a) => a.naam === 'Afval').id");
    [...dS.querySelectorAll('#doenLijst .actierij')].find((r) => r.textContent.includes('Afval')).querySelector('.nm').click(); await slaap(30);
    controle('actie-editor open: in de laag, Doen verborgen, balk Opslaan', !dS.getElementById('actieScherm').hidden && midden.classList.contains('indeel') && dS.getElementById('balk-doen').hidden && !dS.getElementById('balk-actie').hidden && midden.scrollTop === 0);
    const lijstVoor = dS.getElementById('doenLijst').innerHTML;
    const j = JSON.parse(odS.bestanden['thuis.json'].tekst); j.acties.nwx01 = { naam: 'Ramen lappen' }; odS.zet('thuis.json', JSON.stringify(j));
    wS.eval('planSync(0)'); await rust(2500);
    controle('sync met de editor open: Doen eronder niet hertekend', wS.eval("acties.some((a) => a.naam === 'Ramen lappen')") && dS.getElementById('doenLijst').innerHTML === lijstVoor && !/Ramen lappen/.test(dS.getElementById('doenLijst').textContent));
    dS.getElementById('actieDicht').click(); await slaap(30);
    controle('editor dicht: Doen bijgewerkt, zelfde scrollpositie, balk Doen terug', /Ramen lappen/.test(dS.getElementById('doenLijst').textContent) && midden.scrollTop === 150 &&
      !midden.classList.contains('indeel') && dS.getElementById('deel').hidden && !dS.getElementById('balk-doen').hidden && dS.getElementById('balk-actie').hidden, midden.scrollTop);
    /* Afgerond */
    midden.scrollTop = 120;
    [...dS.querySelectorAll('#doenLijst .naaraankopen')].find((k) => /Afgerond/.test(k.textContent)).querySelector('button').click(); await slaap(30);
    controle('Afgerond open: balk zoeken, Doen-balk weg, bovenaan', !dS.getElementById('afgerondScherm').hidden && !dS.getElementById('balk-log').hidden && dS.getElementById('balk-doen').hidden && midden.scrollTop === 0);
    const doenVoor = dS.getElementById('doenLijst').innerHTML;
    const j2 = JSON.parse(odS.bestanden['thuis.json'].tekst); j2.acties.nwx02 = { naam: 'Gras maaien' }; odS.zet('thuis.json', JSON.stringify(j2));
    wS.eval('planSync(0)'); await rust(2500);
    controle('sync met Afgerond open: Doen eronder niet hertekend', wS.eval("acties.some((a) => a.naam === 'Gras maaien')") && dS.getElementById('doenLijst').innerHTML === doenVoor);
    dS.querySelector('#afgerondScherm .terug').click(); await slaap(30);
    controle('Afgerond dicht: Doen bijgewerkt', /Gras maaien/.test(dS.getElementById('doenLijst').textContent));
    controle('Afgerond dicht: zelfde plek, balk Doen terug, zoekbalk weg', midden.scrollTop === 120 && !dS.getElementById('balk-doen').hidden && dS.getElementById('balk-log').hidden && dS.getElementById('afgerondScherm').innerHTML === '');
    /* Aankopen (Boodschappen heeft geen eigen balk) */
    dS.getElementById('tab-boodschappen').click(); await slaap(50);
    midden.scrollTop = 80;
    dS.querySelector('#winkelLijst .naaraankopen button').click(); await slaap(30);
    controle('Aankopen open: zoekbalk, in de laag', !dS.getElementById('aankopenScherm').hidden && !dS.getElementById('balk-log').hidden && midden.classList.contains('indeel'));
    wS.history.back(); await slaap(100);
    controle('Aankopen dicht met terug: zelfde plek, geen balk', midden.scrollTop === 80 && dS.getElementById('balk-log').hidden && !midden.classList.contains('indeel') && !dS.getElementById('scherm-boodschappen').hidden);
    /* Afgerond open en dan een ander tabblad: alles dicht, nieuw tabblad bovenaan */
    dS.getElementById('tab-doen').click(); await slaap(30);
    [...dS.querySelectorAll('#doenLijst .naaraankopen')].find((k) => /Afgerond/.test(k.textContent)).querySelector('button').click(); await slaap(30);
    dS.getElementById('tab-artikelen').click(); await slaap(30);
    controle('Afgerond open, ander tabblad: laag dicht, alleen de balk van Artikelen', dS.getElementById('deel').hidden && !midden.classList.contains('indeel') && !dS.getElementById('balk-artikelen').hidden &&
      dS.getElementById('balk-log').hidden && dS.getElementById('balk-doen').hidden && midden.scrollTop === 0);
    wS.close();
  }

  /* 5z36. Aantallen: per afdeling in Boodschappen; Aankopen en Afgerond ook bij 0. */
  if (deel('5z36 winkels: aantallen bij afdelingen, Aankopen en Afgerond')) {
    const t = datumTekstT(0) + 'T09:00';
    const odT = onedrive('winkel;Plus;route=Groente|Zuivel\n' +
      'artikel;Appels;ligt=Plus:Groente;op=' + t + '\nartikel;Melk;ligt=Plus:Zuivel;op=' + t + '\nartikel;Kaas;ligt=Plus:Zuivel;op=' + t + '\nartikel;Stroop;notitie=za tot 17:00 (#klussen) [#pas "#op"];ligt=Plus;op=' + t + '\n');
    const wT = await start(odT); await rust(1500); const dT = wT.document;
    wT.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id");
    dT.getElementById('tab-boodschappen').click(); await slaap(50);
    const koppen = () => [...dT.querySelectorAll('#winkelLijst .afd .afdkop')].map((k) => k.firstChild.textContent + ':' + (k.querySelector('.tal') ? k.querySelector('.tal').textContent : '')).join();
    const nst = [...dT.querySelectorAll('#winkelLijst .wrij')].find((r) => r.textContent.startsWith('Stroop')).querySelector('.notitie');
    const nr2 = wT.eval("[...notitieRegel({ notitie: 'za tot 17:00 (#klussen) [#pas \"#op\"]' }).children].map((c) => c.textContent).join(' / ')");
    controle('notitie: tags op de tweede regel, lege haakjes en aanhalingstekens weg; in Boodschappen zonder tags', nr2 === 'za tot 17:00 / #klussen#pas#op' && [...nst.children].map((c) => c.textContent).join(' / ') === 'za tot 17:00', nr2 + ' || ' + [...nst.children].map((c) => c.textContent).join(' / '));
    controle('Boodschappen: aantal rechts in elke afdelingskop', koppen() === 'Afdeling?:1,Groente:1,Zuivel:2', koppen());
    const aank = dT.querySelector('#winkelLijst .naaraankopen .waarde');
    controle('Aankopen zonder aankopen: "0"', !!aank && aank.textContent === '0', aank && aank.textContent);
    dT.getElementById('tab-doen').click(); await slaap(30);
    const hist = [...dT.querySelectorAll('#doenLijst .naaraankopen')].find((k) => /Afgerond/.test(k.textContent));
    controle('Afgerond zonder regels: "0"', !!hist && hist.querySelector('.waarde').textContent === '0', hist && hist.textContent);
    /* Namen: Aankopen (Boodschappen) en Afgerond (Doen); nergens meer "Afgerond". */
    const aankLabel = dT.querySelector('#winkelLijst .naaraankopen .label').textContent;
    const ins = dT.getElementById('scherm-instellingen').textContent;
    controle('namen: Aankopen en Afgerond, in Instellingen blok Bewaren met Aankopen, Afgerond en Niet op de lijst (geen bewaartijd voor Gedaan); Winkel bij aankoop', aankLabel === 'Aankopen' && /Afgerond/.test(hist.textContent) &&
      /Bewaren\s*Aankopen.*Afgerond.*Niet op de lijst.*Logboek.*Gegevens/s.test(ins.replace(/\s+/g, ' ')) && !/Gedaan in Doen/.test(ins) && /Bewaren/.test(ins.replace(/\s+/g, ' ')) && /Winkel bij aankoop/.test(ins) && !/Doen[^]*Afgeronde[^]*Bewaren/.test(ins) && !/[Hh]istorie/.test(ins + dT.getElementById('winkelLijst').textContent + dT.getElementById('doenLijst').textContent), aankLabel);
    wT.close();
  }

  /* 5z37. Filters op Artikelen uitzetten: nog een tik op het gekozen vakje = alle artikelen. */
  if (deel('5z37 artikelen: filter uit: alle artikelen')) {
    const t = datumTekstT(0) + 'T09:00';
    const odF = onedrive('' +
      'artikel;Appels;soort=wekelijks;op=' + t + '\nartikel;Bananen;soort=wekelijks\nartikel;Kaas;soort=regelmatig\nartikel;Lamp;op=' + t + '\nartikel;Schroeven;gekocht=' + datumTekstT(-2) + 'T09:00\n');
    const wF = await start(odF); await rust(1500); const dF = wF.document;
    const knop = (i) => [...dF.querySelectorAll('#filters .filter')][i];
    const namen = () => [...dF.querySelectorAll('#lijst .item')].map((r) => naamVanRij(r)).join();
    controle('standaard: Op de lijst aan', knop(0).getAttribute('aria-pressed') === 'true' && namen() === 'Appels,Lamp', namen());  /* Bananen: niet meer vanzelf terug (wekelijks is een toggle) */
    knop(0).click(); await slaap(30);
    controle('nog een tik: geen vakje aan, "Alle artikelen", gekochte eenmalige in Niet op de lijst', [...dF.querySelectorAll('#filters .filter')].every((b) => b.getAttribute('aria-pressed') === 'false') &&
      dF.getElementById('lijstTitel').textContent === 'Alle artikelen' && namen() === 'Appels,Bananen,Kaas,Lamp' && !!dF.getElementById('nietOpLijst') && dF.querySelector('#nietOpLijst .kopbalk .tal').textContent === '1', namen() + ' | ' + ((dF.getElementById('nietOpLijst') || {}).textContent || 'geen Niet op de lijst'));
    controle('alle artikelen: aantal rechts', dF.getElementById('lijstAantal').textContent === '4', dF.getElementById('lijstAantal').textContent);
    const iv = dF.getElementById('invoerTekst'); iv.value = 'Peren'; iv.dispatchEvent(new wF.Event('input')); dF.getElementById('invoerPlus').click(); await slaap(50);
    iv.value = ''; iv.dispatchEvent(new wF.Event('input')); iv.blur(); await slaap(30);
    controle('nieuw zonder vakje: eenmalig, op de lijst, filter blijft uit', wF.eval("(artikelen.find((a) => a.naam === 'Peren') || {}).soort") === 'eenmalig' && wF.eval('scherm.filter') === '' && /Peren/.test(namen()), wF.eval('scherm.filter') + ' ' + namen());
    knop(2).click(); await slaap(30);
    controle('een ander vakje: weer gewoon dat filter', knop(2).getAttribute('aria-pressed') === 'true' && namen() === 'Appels,Bananen', namen());
    knop(2).click(); await slaap(30);
    controle('en weer uit', wF.eval('scherm.filter') === '' && dF.getElementById('lijstTitel').textContent === 'Alle artikelen');
    wF.close();
  }

  /* 5z38. Boodschappen: standaard (22) Elders en Winkelmand open; een andere winkel zet alles terug naar de standaard;
     open/dicht blijft zo in dezelfde winkel. */
  if (deel('5z38 boodschappen: niet bij en winkelmand: dicht per winkel')) {
    const t = datumTekstT(0) + 'T09:00';
    const odM = onedrive('winkel;Plus\nwinkel;AH\n' +
      'artikel;Melk;ligt=Plus;op=' + t + '\nartikel;Brood;ligt=Plus;op=' + t + '\nartikel;Kaas;ligt=AH;op=' + t + '\n');
    const wM = await start(odM); await rust(1500); const dM = wM.document;
    const plus = wM.eval("winkels.find((w) => w.naam === 'Plus').id"), ah = wM.eval("winkels.find((w) => w.naam === 'AH').id");
    wM.eval("kiesWinkel('" + plus + "')");
    dM.getElementById('tab-boodschappen').click(); await slaap(30);
    const lijst = dM.getElementById('winkelLijst');
    [...lijst.querySelectorAll('.wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    const elders = () => [...lijst.querySelectorAll('.afdkop')].find((x) => x.firstChild && x.firstChild.textContent === 'Elders');
    const stand = () => [!!elders() && klapStand(elders()) === 'true', !!lijst.querySelector('[data-klap="mand"] .klappijl[aria-expanded="true"]')].join();
    controle('na afvinken: Elders en Winkelmand open (standaard, 22)', stand() === 'true,true', stand());
    dM.getElementById('winkelKies').click(); await slaap(20);
    controle('winkelicoon bovenaan naast de loep (gewone grootte): opent "Welke winkel?", klapt niet; Elders heeft er geen eigen meer',
      !!dM.getElementById('keuze') && /Welke winkel/.test(dM.querySelector('#keuze .kop').textContent) && stand() === 'true,true'
      && dM.getElementById('winkelKies').parentNode === dM.getElementById('zoekBood').parentNode && !elders().querySelector('.icoonknop'), stand());
    dM.querySelector('#keuze .kruis').click(); await slaap(20);
    elders().click(); await slaap(20);
    lijst.querySelector('[data-klap="mand"] .klappijl').closest('.afdkop').querySelector('span').click(); await slaap(20);
    controle('allebei dicht na een tik', stand() === 'false,false', stand());
    dM.getElementById('tab-artikelen').click(); await slaap(20); dM.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('ander tabblad en terug: nog dicht', stand() === 'false,false', stand());
    wM.eval("kiesWinkel('" + plus + "')"); await slaap(20);
    controle('dezelfde winkel opnieuw kiezen: blijft zo', stand() === 'false,false', stand());
    wM.eval("kiesWinkel('" + ah + "')"); await slaap(20);
    controle('andere winkel: terug naar de standaard (allebei open)', stand() === 'true,true', stand());
    /* 22: alles in- en uitklappen in de winkelkop (de bovenste kop): alles dicht, dan weer de standaard */
    const kl = dM.getElementById('klapAlles');
    controle('22: in de standaardstand toont de knop "Alles dichtklappen"', kl.getAttribute('aria-label') === 'Alles dichtklappen');
    kl.click(); await slaap(20);
    controle('22: tik = alles dicht (winkel, Elders, mand); de knop toont nu "Standaard openklappen"', stand() === 'false,false' && dM.getElementById('winkelPijl').getAttribute('aria-expanded') === 'false' && dM.getElementById('klapAlles').getAttribute('aria-label') === 'Standaard openklappen', stand());
    dM.getElementById('klapAlles').click(); await slaap(20);
    controle('22: nog een tik = de standaard', stand() === 'true,true' && dM.getElementById('winkelPijl').getAttribute('aria-expanded') === 'true');
    const kaartRijen = () => lijst.querySelector('.winkelkaart:not(.zonder)') ? lijst.querySelector('.winkelkaart:not(.zonder)').querySelectorAll('.wrij').length : -1;
    const voor = kaartRijen();
    dM.getElementById('winkelNaam').click(); await slaap(20);
    controle('winkelkop: tik klapt de winkel dicht (alleen de kop), pijltje dicht', voor > 0 && kaartRijen() === 0 && dM.getElementById('winkelPijl').getAttribute('aria-expanded') === 'false', voor + '/' + kaartRijen());
    dM.getElementById('winkelKies').click(); await slaap(20);
    controle('winkelicoon in de kop: opent "Welke winkel?", klapt niet', !!dM.getElementById('keuze') && kaartRijen() === 0);
    dM.querySelector('#keuze .kruis').click(); await slaap(20);
    wM.eval("kiesWinkel('" + plus + "')"); await slaap(20);
    controle('andere winkel kiezen: de winkel weer open', kaartRijen() > 0 && dM.getElementById('winkelPijl').getAttribute('aria-expanded') === 'true');
    wM.eval("kiesWinkel('" + ah + "')"); await slaap(20);
    /* In de AH ook iets afvinken: twee winkels in het mandje. */
    [...lijst.querySelectorAll('.wrij .vink')].find((b) => b.textContent.includes('Kaas')).click(); await rust(1800);
    wM.eval("winkelStandaard(); tekenBoodschappen()"); await slaap(20);
    const mw = () => [...lijst.querySelector('[data-klap="mand"] .klappijl').closest('.afd').querySelectorAll('.subkop, .wrij')].map((r) => r.classList.contains('subkop') ? '[' + r.querySelector('.nm').textContent + ']' : r.querySelector('.nm').firstChild.textContent).join();
    controle('twee winkels: subkop per winkel (19); eerst deze winkel (AH, open), dan Plus (dicht, 21); kop telt alles', mw() === '[AH],Kaas,[Plus]' && lijst.querySelector('[data-klap="mand"] .klappijl').closest('.afdkop').querySelector('.tal').textContent === '2', mw());
    [...lijst.querySelectorAll('.subkop.klap')].find((k) => /Plus/.test(k.textContent)).click(); await slaap(20);
    controle('21: subkop Plus in de mand klapt open', mw() === '[AH],Kaas,[Plus],Melk', mw());
    controle('één knop leegmaken, op de hoofdkop', lijst.querySelectorAll('.mandleeg').length === 1);
    lijst.querySelector('.mandleeg').click(); await slaap(30);
    controle('leegmaken: het hele mandje', wM.eval('boodschappenStand.mandje.size') === 0 && !lijst.querySelector('[data-klap="mand"] .klappijl'));
    const mm = [...dM.querySelectorAll('.melding')].find((m) => /Winkelmand leeggemaakt/.test(m.textContent));
    mm.querySelector('button').click(); await slaap(30);
    controle('ongedaan: allebei terug', wM.eval('boodschappenStand.mandje.size') === 2);
    wM.close();
  }

  /* 5z40. Afdelingscherm: de afdeling of de hele winkel verdwijnt (ook door de ander). */
  if (deel('5z40 winkels: afdelingscherm: afdeling of winkel weg')) {
    const odX = onedrive('winkel;Plus;route=Groente|Zuivel\nwinkel;AH\n' +
      'artikel;Melk;ligt=Plus:Zuivel\nartikel;Kaas;ligt=Plus:Zuivel|AH\n');
    const wX = await start(odX); await rust(1500); const dX = wX.document;
    dX.getElementById('tab-winkels').click(); await slaap(30);
    const open = (naam) => [...dX.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith(naam)).click();
    const kop = (n) => [...dX.querySelectorAll('#afdelingen .afdrij')].find((r) => r.querySelector('.nm').textContent === n);
    open('Plus'); await slaap(30); kop('Zuivel').click(); await slaap(30);
    const plus = wX.eval("winkels.find((w) => w.naam === 'Plus').id"), zui = wX.eval("winkels.find((w) => w.naam === 'Plus').afdelingen[1].id");
    wX.eval("handelen([{ actie: 'afdWeg', soort: 'winkel', id: '" + plus + "', afd: '" + zui + "' }])"); await slaap(30);
    const afd = () => [...dX.querySelectorAll('#afdelingen .afdrij')].map((r) => r.querySelector('.nm').textContent + r.querySelector('.tal').textContent).join();
    controle('afdeling weg terwijl je erin staat: terug naar de route, artikelen onder Afdeling?', !!dX.getElementById('afdelingen') && afd() === 'Groente0' && dX.querySelectorAll('#zonderAfd .item').length === 2 &&
      wX.eval("winkelsStand.afd === '' && winkelsStand.afdLaag === null") && dX.getElementById('winkelsTekst').placeholder === 'Artikel of afdeling', afd());
    kop('Groente').click(); await slaap(30);
    const vak = dX.getElementById('winkelsTekst'); vak.focus(); vak.value = 'k'; vak.dispatchEvent(new wX.Event('input')); await slaap(20);
    const lijstOpen = !dX.getElementById('tagLijst').hidden;
    wX.eval("handelen([{ actie: 'weg', soort: 'winkel', id: '" + plus + "' }])"); await slaap(30);
    controle('winkel weg terwijl je in een afdeling staat: overzicht, alles opgeruimd (afdeling, lagen, keuzelijstje)', lijstOpen && !dX.getElementById('winkelsOverzicht').hidden && dX.getElementById('winkelDetail').hidden &&
      wX.eval("winkelsStand.open === '' && winkelsStand.afd === '' && winkelsStand.laag === null && winkelsStand.afdLaag === null") && dX.getElementById('tagLijst').hidden && dX.getElementById('winkelsTekst').value === '' && dX.getElementById('winkelsTekst').placeholder === 'Winkel');
    controle('het artikel blijft bestaan, alleen de koppeling met de winkel vervalt', wX.eval("artikelen.find((a) => a.naam === 'Melk').plekken.length === 0 && artikelen.find((a) => a.naam === 'Kaas').plekken.length === 1"));
    wX.close();
  }

  /* 5z41. Twee telefoons maken offline dezelfde afdeling: na samenvoegen blijf je erin staan. */
  if (deel('5z41 winkels: afdelingscherm: samengevoegde afdeling')) {
    const odK = onedrive('winkel;Plus;route=Groente\nartikel;Melk;ligt=Plus:Groente\n');
    const A = await start(odK); const B = await start(odK); await rust(1500);
    let uitB = false;
    B.fetch = async (u, i) => { if (uitB) throw new TypeError('Failed to fetch'); return odK.fetch(u, i); };
    uitB = true;
    const dB = B.document;
    dB.getElementById('tab-winkels').click(); await slaap(30);
    [...dB.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Plus')).click(); await slaap(30);
    B.eval("afdelingErbij(winkels.find((w) => w.naam === 'Plus'), 'Koeling')"); await slaap(30);
    controle('afdeling erbij: de nieuwe afdeling licht op in de route', !!dB.querySelector('#afdelingen .afdrij.oplicht') && dB.querySelector('#afdelingen .afdrij.oplicht .nm').textContent === 'Koeling');
    B.eval("afdelingErbij(winkels.find((w) => w.naam === 'Plus'), 'groente')"); await slaap(30);
    controle('afdeling die er al is: geen tweede, de bestaande licht op', dB.querySelectorAll('#afdelingen .afdrij').length === 2 && dB.querySelector('#afdelingen .afdrij.oplicht .nm').textContent === 'Groente');
    [...dB.querySelectorAll('#afdelingen .afdrij')].find((r) => r.querySelector('.nm').textContent === 'Koeling').click(); await slaap(30);
    const eigen = B.eval('winkelsStand.afd');
    const vanA = A.eval("(() => { const id = nieuweId(); handelen([{ actie: 'afdErbij', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, afd: { id, naam: 'Koeling' } }]); return id; })()"); await rust(2500);
    uitB = false; B.eval('planSync(0, true)'); await rust(3000);
    const afds = B.eval("winkels.find((w) => w.naam === 'Plus').afdelingen.map((a) => a.naam).join()");
    controle('samengevoegd: één Koeling, en je staat er nog in', eigen !== vanA && afds === 'Groente,Koeling' && B.eval('winkelsStand.afd') === vanA &&
      (dB.querySelector('#winkelDetail h2 .nm') || {}).textContent === 'Koeling', afds + ' | ' + B.eval('winkelsStand.afd'));
    A.close(); B.close();
  }

  /* 5z42. Enter in een afdeling op een naam die alleen in een andere winkel ligt: zonder paneel erbij. */
  if (deel('5z42 winkels: afdelingscherm: Enter op een naam uit een andere winkel')) {
    const odE = onedrive('winkel;Plus;route=Zuivel\nwinkel;AH\nartikel;Bonbons;ligt=AH\n');
    const wE = await start(odE); await rust(1500); const dE = wE.document;
    dE.getElementById('tab-winkels').click(); await slaap(30);
    [...dE.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Plus')).click(); await slaap(30);
    [...dE.querySelectorAll('#afdelingen .afdrij')].find((r) => r.querySelector('.nm').textContent === 'Zuivel').click(); await slaap(30);
    const vak = dE.getElementById('winkelsTekst'); vak.focus(); vak.value = 'bonbons'; vak.dispatchEvent(new wE.Event('input')); await slaap(20);
    vak.dispatchEvent(new wE.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    const items = [...dE.querySelectorAll('#afdArtikelen .item')].map((r) => r.querySelector('.naam > span').textContent).join();
    controle('Enter: bestaand artikel uit een andere winkel ligt nu ook hier, geen tweede, geen paneel', items === 'Bonbons' && !dE.getElementById('keuze') &&
      wE.eval("artikelen.filter((a) => a.sleutel === 'bonbons').length === 1 && artikelen.find((a) => a.naam === 'Bonbons').plekken.map((p) => winkelOpId.get(p.winkel).naam).sort().join() === 'AH,Plus'"), items);
    wE.close();
  }

  /* 5z43. Wekelijks: niets meer automatisch (geen instelling); de toggle in de kop van Wekelijks. */
  if (deel('5z43 artikelen: wekelijks: toggle in de kop')) {
    const odA = onedrive('artikel;Melk;soort=wekelijks;aantal=3\nartikel;Brood;soort=wekelijks\nartikel;Kaas;soort=wekelijks;op=2026-11-20T09:00\n');
    const wA = await start(odA); await rust(1500); const dA = wA.document;
    dA.getElementById('tab-instellingen').click(); await slaap(30);
    controle('Instellingen: geen "Wekelijks terug op de lijst" meer; niets vanzelf op de lijst', !dA.getElementById('swWekAuto') && !dA.getElementById('wekDagen') && !/Wekelijks terug/.test(dA.getElementById('scherm-instellingen').textContent) &&
      wA.eval("artikelen.filter((a) => a.letter === 'W' && a.op).map((a) => a.naam).join()") === 'Kaas');
    dA.getElementById('tab-artikelen').click(); await slaap(30);
    const knop = dA.getElementById('wekAlles');
    controle('Artikelen, filter Op de lijst: geen knop', knop.hidden);
    [...dA.querySelectorAll('#filters .filter')][2].click(); await slaap(30);
    controle('filter Wekelijks: knop in de kop, uit ("Alle wekelijkse op de lijst")', !knop.hidden && knop.getAttribute('aria-pressed') === 'false' && knop.getAttribute('aria-label') === 'Alle wekelijkse op de lijst');
    /* Kaas staat erop met een eigen aantal (2): de toggle zet hem terug naar de standaard. */
    wA.eval("(() => { const a = artikelen.find((x) => x.naam === 'Kaas'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'opaantal', oud: '', nieuw: '2', keer: a.op }]); })()"); await slaap(30);
    const st = () => wA.eval("artikelen.filter((a) => a.letter === 'W').map((a) => a.naam + ':' + (a.op ? a.eigen : '-')).join()");
    knop.click(); await slaap(30);
    controle('tik: alle wekelijkse op de lijst met het vaste aantal (Kaas terug naar 1), knop aan, melding met Ongedaan maken', st() === 'Brood:1,Kaas:1,Melk:3' && knop.getAttribute('aria-pressed') === 'true' && knop.getAttribute('aria-label') === 'Alle wekelijkse op de lijst' &&
      [...dA.querySelectorAll('#meldingen .melding')].some((m) => /2 wekelijkse artikelen op de lijst gezet/.test(m.textContent) && /Ongedaan maken/.test(m.textContent)), st());
    { const rd = [...dA.querySelectorAll('#lijst .item .rondje')].map((r) => r.getAttribute('aria-label') + '/' + r.getAttribute('aria-pressed'));
      controle('rondje: een vaste naam ("… op de lijst"), de stand alleen via aria-pressed', rd.length > 0 && rd.every((x) => /^.+ op de lijst\/(true|false)$/.test(x)), rd.join(' | ')); }
    [...dA.querySelectorAll('#meldingen .melding .knop')].find((k) => /Ongedaan/.test(k.textContent)).click(); await slaap(30);
    controle('ongedaan: de twee weer eraf, Kaas weer 2', st() === 'Brood:-,Kaas:2,Melk:-' && knop.getAttribute('aria-pressed') === 'false', st());
    knop.click(); await slaap(30);
    /* Brood krijgt een recept en daarna zelf een aantal (geen "?"): eraf en Ongedaan maken mag dat niet in "?" veranderen. */
    wA.eval("(() => { const a = artikelen.find((x) => x.naam === 'Brood'); handelen([{ actie: 'nieuw', soort: 'recept', id: 'ton01', velden: { naam: 'Tosti' } }, { actie: 'voor', soort: 'artikel', id: a.id, recept: 'ton01', naam: 'Tosti', aantal: '2' }]); const b = artikelen.find((x) => x.naam === 'Brood'); handelen(bouwAantalHoeveel(b, { soort: b.letter, verp: b.verp, aantal: b.aantal, hoeveel: null, dkAantal: +b.rec.opvraag || b.aantal, dkNieuw: true, dkHoeveel: null }, tijdstipTekst(new Date()))); })()"); await slaap(30);
    controle('Brood: recept erbij en zelf gekozen (1, geen "?")', st() === 'Brood:1,Kaas:1,Melk:3', st());
    knop.click(); await slaap(30);
    controle('volgende tik (alles stond erop): alle wekelijkse van de lijst, met Ongedaan maken', st() === 'Brood:-,Kaas:-,Melk:-' && knop.getAttribute('aria-pressed') === 'false' &&
      [...dA.querySelectorAll('#meldingen .melding')].some((m) => /3 wekelijkse artikelen van de lijst gehaald/.test(m.textContent)), st());
    [...dA.querySelectorAll('#meldingen .melding .knop')].filter((k) => /Ongedaan/.test(k.textContent)).pop().click(); await slaap(30);
    controle('ongedaan: alle drie weer erop, Brood met zijn recept en zonder "?"', st() === 'Brood:1,Kaas:1,Melk:3' && wA.eval("artikelen.find((x) => x.naam === 'Brood').voor.length") === 1, st());
    wA.close();
  }

  /* 5z44. Recepten, in losse delen met elk een eigen beginsituatie (via receptStart). */
  const receptStart = async (lasagne = true) => {
    const dg = (n) => datumTekstT(-n);
    const od = onedrive('winkel;Plus\n' +
      'artikel;Melk;soort=wekelijks;aantal=3;ligt=Plus;op=' + dg(1) + 'T09:00\nartikel;Gehakt;ligt=Plus\nartikel;Eieren;soort=regelmatig\n' +
      'artikel;Koffie;soort=regelmatig;gekocht=' + [dg(40), dg(30), dg(20), dg(10)].map((x) => x + 'T09:00').join('|') + '\n');
    const w = await start(od); await rust(1500);
    if (lasagne) w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'las01', velden: { naam: 'Lasagne', notitie: '#pasta' } }, { actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', naam: 'Melk', aantal: '4' }, { actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'igh01', naam: 'Gehakt', aantal: '2' }])");
    await slaap(50);
    w.document.getElementById('tab-artikelen').click(); await slaap(30);
    return w;
  };
  /* Hulpjes om te lezen wat er staat (per venster). */
  const receptHulp = (wR) => { const dR = wR.document; return {
  filters: () => [...dR.querySelectorAll('#filters .filter')].map((f) => f.getAttribute('aria-label').split(',')[0]).join(),
  sug: () => dR.getElementById('suggesties'),
  rec: () => [...dR.querySelectorAll('#receptBlok .receptrij')].map((r) => r.querySelector('.nm').firstChild.textContent + ':' + r.querySelector('.tal').textContent).join(),
  rijR: (n) => [...dR.querySelectorAll('#ingredienten .item')].find((r) => naamVanRij(r) === n),
  regels: () => [...dR.querySelectorAll('#ingredienten .item')].map((r) => naamVanRij(r) + ((r.querySelector('.aantal') || {}).textContent || '') + (r.querySelector('.rondje').getAttribute('aria-pressed') === 'true' ? '+' : '')).join(),
  melk: () => wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); return a.opAantal + '|' + (a.voor.length ? (a.eigen ? a.eigen + ' + ' : '') + a.voor.map((v) => (a.voor.length === 1 && a.opvoor && v.aantal === a.opAantal ? '' : v.aantal + '\\u00A0') + v.naam).join(' + ') : ''); })()"),
  keuze: () => dR.getElementById('tagLijst').hidden ? '' : [...dR.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.querySelector('.plusnaam') ? b.getAttribute('aria-label') : b.querySelector('.nm').textContent).join(),
  rijL: (n) => [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === n),
  rijW: (n) => [...dR.querySelectorAll('#weggehaald .item')].find((r) => naamVanRij(r) === n),
  geh: () => wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); return a.opAantal + '|' + (a.voor.length ? (a.eigen ? a.eigen + ' + ' : '') + a.voor.map((v) => (a.voor.length === 1 && a.opvoor && v.aantal === a.opAantal ? '' : v.aantal + '\\u00A0') + v.naam).join(' + ') : '') + '|' + a.opvoor; })()"),
  wrij: (n) => [...dR.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === n),
  balk: () => dR.getElementById('invoerTekst').value,
  melkRij: () => [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk'),
  tel: () => dR.querySelector('#lijst .teller'),
  mk: () => wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); return [a.aantal, a.rec.opaantal || '', a.opAantal, (a.voor.length ? (a.eigen ? a.eigen + ' + ' : '') + a.voor.map((v) => (a.voor.length === 1 && a.opvoor && v.aantal === a.opAantal ? '' : v.aantal + '\\u00A0') + v.naam).join(' + ') : '')].join('|'); })()"),
  wm: () => [...dR.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Melk'),
  lamp: () => [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Lampje'),
  sto: () => [...dR.querySelectorAll('#ingredienten .item')].map((r) => naamVanRij(r)).join(),
  prei: () => dR.querySelector('#ingredienten .item'),
  kaas: (n) => wR.eval("(() => { const a = artikelen.find((x) => x.naam === '" + n + "'); return a ? a.opAantal + '|' + (a.voor.length ? (a.eigen ? a.eigen + ' + ' : '') + a.voor.map((v) => (a.voor.length === 1 && a.opvoor && v.aantal === a.opAantal ? '' : v.aantal + '\\u00A0') + v.naam).join(' + ') : '') : ''; })()"),
    vak: dR.getElementById('invoerTekst')
  }; };
  /* 5z45. Winkelmand: deze winkel eerst, dan de andere winkels alfabetisch, per winkel de artikelen
     alfabetisch; ↗ achter de naam; naar links vegen = notitie (zonder notitie of link: niets). */
  if (deel('5z45 boodschappen: winkelmand: volgorde, ↗ en naar links vegen')) {
    const odM = onedrive('winkel;Plus\nwinkel;AH\nwinkel;Jumbo\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\nartikel;Appels;ligt=AH;op=2026-11-20T10:00\nartikel;Brood;ligt=Jumbo;op=2026-11-20T10:00;notitie=volkoren\nartikel;Kaas;ligt=Jumbo;op=2026-11-20T10:00;link=https://example.org/kaas\nartikel;Zout;ligt=Plus;op=2026-11-20T10:00\n');
    const wM = await start(odM); await rust(800); const dM = wM.document;
    const wid = (n) => wM.eval("winkels.find((w) => w.naam === '" + n + "').id");
    const inMand = (naam, winkelNaam) => wM.eval("(() => { const a = artikelen.find((x) => x.naam === '" + naam + "'); boodschappenStand.mandje.set(a.id, { id: a.id, naam: a.naam, winkel: '" + wid(winkelNaam) + "', op: a.op, datum: '2026-11-27' }); })()");
    inMand('Zout', 'Plus'); inMand('Melk', 'Plus'); inMand('Appels', 'AH'); inMand('Kaas', 'Jumbo'); inMand('Brood', 'Jumbo');
    wM.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id; boodschappenStand.mandjeOpen = true");
    dM.getElementById('tab-boodschappen').click(); await slaap(30);
    wM.eval('tekenBoodschappen()'); await slaap(20);
    const mandRijen = () => { const sec = [...dM.querySelectorAll('#winkelLijst .afd')].find((x) => /Winkelmand/.test(x.textContent)); return sec ? [...sec.querySelectorAll('.wrij')] : []; };
    const volg = () => mandRijen().map((r) => r.querySelector('.nm').firstChild.textContent).join();
    /* 21: in de mand staat alleen de gekozen winkel open; voor de volgorde alle subkoppen open. */
    const allesOpen = () => { wM.eval("boodschappenStand.mandAnders = new Set(winkels.filter((w) => w.id !== boodschappenStand.id).map((w) => w.id)); tekenBoodschappen()"); };
    allesOpen(); await slaap(20);
    controle('winkelmand in de Plus: eerst Plus (alfabetisch), dan AH, dan Jumbo', volg() === 'Melk,Zout,Appels,Brood,Kaas', volg());
    wM.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Jumbo').id"); allesOpen(); await slaap(20);
    controle('winkelmand in de Jumbo: eerst Jumbo, dan AH, dan Plus', volg() === 'Brood,Kaas,Appels,Melk,Zout', volg());
    const rij = (n) => mandRijen().find((r) => r.querySelector('.nm').firstChild.textContent === n);
    controle('winkelmand: ↗ achter de naam bij een link, niet zonder', !!rij('Kaas').querySelector('.nm .heeftlink') && !rij('Brood').querySelector('.heeftlink'));
    wM.eval("artikelen.find((a) => a.naam === 'Kaas').aantal = 3; tekenBoodschappen()"); await slaap(20);
    controle('winkelmand: geen aantal, ook niet bij een vast aantal', !/\d×/.test(rij('Kaas').textContent) && !/^\d×/.test(rij('Kaas').querySelector('.vink').getAttribute('aria-label') || ''), rij('Kaas').textContent);
    controle('winkelmand: naar links vegen = altijd het paneel (31); naar rechts = terug', !!wM.eval('veegActies')(rij('Brood')).links && !!wM.eval('veegActies')(rij('Kaas')).links && !!wM.eval('veegActies')(rij('Melk')).links && !!wM.eval('veegActies')(rij('Melk')).rechts, ['Brood', 'Kaas', 'Melk'].map((n) => { const v = wM.eval('veegActies')(rij(n)); return n + ':' + !!v.links + '/' + !!v.rechts; }).join());
    wM.eval('veegActies')(rij('Brood')).links(); await slaap(20);
    controle('winkelmand: vegen opent het notitiepaneel met de notitie', /volkoren/.test(dM.body.textContent) && !!dM.querySelector('.notitievol, #notitiePaneel:not([hidden])'));
  }

  if (deel('5z44a recepten: basis en receptscherm')) {
    const wR = await receptStart(); const dR = wR.document;
    const { filters, sug, rec, vak, rijR, regels, melk, keuze, rijL, rijW, geh, wrij, balk, melkRij, tel, mk, wm, lamp, sto, prei, kaas } = receptHulp(wR);
    /* Filters, Suggesties, receptenlijst, receptscherm, rondjes, teller, keuzelijst, prullenbak, favoriet */
    controle('filters: Op de lijst, Eenmalig, Wekelijks, Regelmatig, Recepten (geen Suggesties meer)', filters() === 'Op de lijst,Eenmalig,Wekelijks,Regelmatig,Recepten', filters());
    controle('Suggesties: kop onder Op de lijst, standaard dicht', !!sug() && sug().previousElementSibling.id === 'lijstBlok' && klapStand(sug().querySelector('.kopbalk')) === 'false' && !sug().querySelector('.item'));
    sug().querySelector('.kopbalk').click(); await slaap(20);
    controle('Suggesties open: Koffie met de suggestie, rondje zet op de lijst', !!sug().querySelector('.item') && naamVanRij(sug().querySelector('.item')) === 'Koffie' && !!sug().querySelector('.item .hint'));
    [...dR.querySelectorAll('#filters .filter')][4].click(); await slaap(20);
    controle('Recepten: één groep "Recepten", invoer "Recept of ingrediënt"', rec() === 'Lasagne:2' && dR.querySelector('#receptBlok .kop .kopnaam').textContent === 'Recepten' && dR.getElementById('invoerTekst').placeholder === 'Recept of ingrediënt', rec());
    vak.focus(); vak.value = '#pas'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('Recepten: zoeken op #tag', rec() === 'Lasagne:2', rec());
    vak.value = ''; vak.dispatchEvent(new wR.Event('input')); vak.blur(); await slaap(20);
    dR.querySelector('#receptBlok .receptrij').click(); await slaap(30);
    controle('recept open: naam, artikelen alfabetisch met het aantal van het recept, nog niets voor dit recept op de lijst', dR.querySelector('#receptBlok h2').firstChild.textContent === 'Lasagne' && regels() === 'Gehakt2×,Melk4×' && dR.getElementById('filters').hidden, regels());
    const kn = dR.querySelector('#receptBlok .kopnotitie');
    controle('recept open: notitie en tags in de band onder de kop, niet in de kop zelf', !!kn && kn.previousElementSibling.classList.contains('wdkop') && /#pasta/.test(kn.textContent) && !dR.querySelector('#receptBlok .wdkop .notitie'), kn && kn.textContent);
    rijR('Melk').querySelector('.rondje').click(); await slaap(20);
    rijR('Gehakt').querySelector('.rondje').click(); await slaap(20);
    controle('rondjes: Melk stond er zelf op en krijgt Lasagne erbij → "?" (eigen 0), Gehakt alleen voor Lasagne; in het recept staan ze aan, zonder regeltje (op de lijst wel)', regels() === 'Gehakt2×+,Melk4×+' && melk() === '4|4\u00A0Lasagne' &&
      !rijR('Melk').querySelector('.rregel') && !rijR('Gehakt').querySelector('.rregel'), regels() + ' ' + melk());
    rijR('Melk').querySelector('.icoon').click(); await slaap(20);
    dR.querySelector('#bewerkAantal .meer').click(); dR.querySelector('#keuze .knop').click(); await slaap(20);
    controle('aantal in het paneel Ingrediënt: 5, de receptregel op de lijst volgt (5)', regels() === 'Gehakt2×+,Melk5×+' && melk() === '5|5\u00A0Lasagne', regels() + ' ' + melk());
    vak.focus(); vak.value = 'eie'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('typen: artikelen die nog niet in het recept staan, en + Ingrediënt', keuze() === 'Eieren,Nieuw ingrediënt: eie', keuze());
    dR.querySelector('#tagLijst .tagoptie').click(); await slaap(20);
    vak.value = 'Lasagnebladen'; vak.dispatchEvent(new wR.Event('input')); vak.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    controle('ingrediënt erbij: de nieuwe regel licht op (en komt in beeld)', !!rijR('Lasagnebladen') && rijR('Lasagnebladen').classList.contains('oplicht'));
    rijR('Lasagnebladen').classList.remove('oplicht');
    vak.value = 'melk'; vak.dispatchEvent(new wR.Event('input')); vak.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    controle('ingrediënt dat er al in staat: geen tweede, de bestaande regel licht op', regels() === 'Eieren,Gehakt2×+,Lasagnebladen,Melk5×+' && rijR('Melk').classList.contains('oplicht') && !rijR('Lasagnebladen').classList.contains('oplicht'), regels());
    controle('Eieren erbij (1), Lasagnebladen nieuw: een ingrediënt, geen artikel', regels() === 'Eieren,Gehakt2×+,Lasagnebladen,Melk5×+' && wR.eval("!artikelen.find((a) => a.naam === 'Lasagnebladen')"), regels());
    rijR('Lasagnebladen').querySelector('.rondje').click(); await slaap(30);
    controle('rondje bij een ingrediënt zonder artikel: maakt een eenmalig artikel en zet het voor Lasagne op de lijst', regels() === 'Eieren,Gehakt2×+,Lasagnebladen+,Melk5×+' && wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Lasagnebladen'); return a.soort + '|' + !!a.op + '|' + (a.voor.length ? (a.eigen ? a.eigen + ' + ' : '') + a.voor.map((v) => (a.voor.length === 1 && a.opvoor && v.aantal === a.opAantal ? '' : v.aantal + '\\u00A0') + v.naam).join(' + ') : ''); })()") === 'eenmalig|true|Lasagne', regels());
    rijR('Lasagnebladen').querySelector('.rondje').click(); await slaap(30);
    controle('nog een tik: van de lijst; het artikel blijft (Niet op de lijst), het ingrediënt ook', regels() === 'Eieren,Gehakt2×+,Lasagnebladen,Melk5×+' && wR.eval("!artikelen.find((x) => x.naam === 'Lasagnebladen').op"), regels());
    rijR('Gehakt').querySelector('.icoon').click(); await slaap(20);
    controle('icoon in een recept: het paneel Ingrediënt (Naam, Aantal, Hoeveelheid, Notitie), geen teller op de regel', !dR.querySelector('#receptBlok .teller') && !!dR.getElementById('keuze') &&
      [...dR.querySelectorAll('#keuze .naamveld label, #keuze .aantalrij .vlabel')].map((l) => l.textContent).join() === 'Naam,Aantal,Hoeveelheid,Notitie' && dR.querySelector('#bewerkAantal .n').textContent === '2',
      [...dR.querySelectorAll('#keuze .naamveld label, #keuze .aantalrij .vlabel')].map((l) => l.textContent).join());
    dR.querySelector('#keuze .kruis').click(); await slaap(20);
    rijR('Gehakt').querySelector('.tekstknop').click(); await slaap(20);
    dR.querySelector('#keuze .prul').click(); await slaap(30);
    controle('prullenbak in het paneel: Gehakt uit het recept en van de lijst (stond er alleen voor Lasagne), met Ongedaan maken', regels() === 'Eieren,Lasagnebladen,Melk5×+' && wR.eval("!artikelen.find((a) => a.naam === 'Gehakt').op") &&
      [...dR.querySelectorAll('#meldingen .melding')].some((m) => /Gehakt uit Lasagne gehaald/.test(m.textContent)), regels());
    [...dR.querySelectorAll('#meldingen .melding .knop')].find((k) => /Ongedaan/.test(k.textContent)).click(); await slaap(30);
    controle('ongedaan: Gehakt terug in het recept en op de lijst', regels() === 'Eieren,Gehakt2×+,Lasagnebladen,Melk5×+' && wR.eval("!!artikelen.find((a) => a.naam === 'Gehakt').op"), regels());
    dR.querySelector('#receptBlok .ster').click(); await slaap(20);
    dR.querySelector('#receptBlok .terug').click(); await slaap(30);
    controle('ster: favoriet (per telefoon), terug: groep Favorieten', dR.querySelector('#receptBlok .kop .kopnaam').textContent === 'Favorieten' && wR.eval("JSON.stringify(KEUZES.receptFav.waarde())") === '["las01"]');
    wR.close();
  }

  if (deel('5z44a3 app: + [icoon] naam bij typen (Artikelen, Recepten, Doen)')) {
    const wR = await receptStart(); const dR = wR.document;
    const vak = dR.getElementById('invoerTekst');
    const plus = () => dR.getElementById('tagLijst').hidden ? '' : [...dR.querySelectorAll('#tagLijst .tagoptie.nieuw')].map((b) => b.getAttribute('aria-label') + (b.querySelector('.plusnaam svg') ? '+ic' : '')).join();
    [...dR.querySelectorAll('#filters .filter')][2].click(); await slaap(20);
    vak.focus(); vak.value = 'Hdh'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('Artikelen (filter Wekelijks), nieuwe naam: "+ [wekelijks-icoon] Hdh" boven de balk', plus() === 'Nieuw artikel: Hdh+ic' && dR.querySelector('#tagLijst .plusnaam svg').innerHTML === wR.eval('PADEN.W'), plus());
    vak.value = 'melk'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('bestaat precies (melk = Melk): geen +-regel', plus() === '', plus());
    vak.value = '#zui'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('met # vooraan: geen +-regel (zoeken)', !/Nieuw/.test(plus()), plus());
    vak.value = 'Hdh'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    dR.querySelector('#tagLijst .tagoptie.nieuw').click(); await slaap(30);
    controle('tik op de +-regel = toevoegen (wekelijks Hdh op de lijst)', wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Hdh'); return !!a && a.letter + '|' + !!a.op; })()") === 'W|true');
    wR.eval("scherm.filter = 'K'; tekenArtikelen()"); await slaap(20);
    vak.focus(); vak.value = 'Stamppot'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('Recepten: "+ [pannetje] Stamppot"', plus() === 'Nieuw recept: Stamppot+ic', plus());
    vak.value = ''; vak.dispatchEvent(new wR.Event('input')); vak.blur();
    dR.getElementById('tab-doen').click(); await slaap(30);
    const dv = dR.getElementById('doenTekst');
    dv.focus(); dv.value = 'Band plakken'; dv.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('Doen: "+ [klembord] Band plakken"', plus() === 'Nieuwe actie: Band plakken+ic', plus());
    dR.querySelector('#tagLijst .tagoptie.nieuw').click(); await slaap(30);
    controle('Doen: tik = actie toegevoegd', wR.eval("acties.some((a) => a.naam === 'Band plakken')"));
    wR.close();
  }

  /* 5z46. +-regel weg na toevoegen, volgt een filtertik, @ in Doen;
     vergrootglas met dezelfde achtergrond; # in een recept en in een winkel of afdeling. */
  if (deel('5z46 app: +-regel na toevoegen en filtertik; vergrootglas; # in recept en winkel')) {
    const wR = await receptStart(); const dR = wR.document;
    const vak = dR.getElementById('invoerTekst');
    const lijstje = () => dR.getElementById('tagLijst').hidden ? '' : [...dR.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.textContent.trim()).join('|');
    const plusIc = () => { const sv = dR.querySelector('#tagLijst:not([hidden]) .plusnaam svg'); return sv ? sv.innerHTML : ''; };
    const invoer = async (el, t) => { el.focus(); el.value = t; el.dispatchEvent(new wR.Event('input')); await slaap(20); };
    await invoer(vak, 'Xyzzy');
    vak.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    controle('na Enter: het +-regeltje met de oude naam is weg', dR.getElementById('tagLijst').hidden && wR.eval("artikelen.some((a) => a.naam === 'Xyzzy')"));
    await invoer(vak, 'Qwerty');
    const voor = plusIc();
    [...dR.querySelectorAll('#filters .filter')].find((b) => /Regelmatig/.test(b.getAttribute('aria-label') || b.textContent)).click(); await slaap(20);
    controle('filtertik tijdens het typen: het icoon volgt de soort die + maakt', plusIc() === wR.eval('PADEN.R') && voor !== plusIc(), voor + ' → ' + plusIc());
    wR.eval("scherm.filter = 'K'; scherm.zoekIn = 'K'; tekenArtikelen()"); await invoer(vak, 'Melk');
    const opK = lijstje();
    [...dR.querySelectorAll('#filters .filter')].find((b) => /Regelmatig/.test(b.getAttribute('aria-label') || b.textContent)).click(); await slaap(20);
    controle('Recepten ("+ [pan] Melk") → filter Regelmatig: geen oud +-regeltje met een bestaande artikelnaam', !/Nieuw/.test([...dR.querySelectorAll('#tagLijst:not([hidden]) .tagoptie.nieuw')].map((b) => b.getAttribute('aria-label')).join()), opK + ' → ' + lijstje());
    vak.value = ''; vak.dispatchEvent(new wR.Event('input')); vak.blur(); await slaap(20);
    controle('vergrootglas: dezelfde achtergrond in Artikelen, Winkels en Doen (12)', ['invoerZoek', 'winkelsLinks', 'doenLinks'].every((id) => dR.getElementById(id).classList.contains('terugknop')) && !dR.getElementById('invoerZoek').style.background);
    dR.getElementById('tab-doen').click(); await slaap(30);
    const dv = dR.getElementById('doenTekst');
    await invoer(dv, '@thuis bellen');
    controle('Doen: @ vooraan is geen zoekteken; wel het +-regeltje', /Nieuwe actie/.test(dR.querySelector('#tagLijst:not([hidden]) .tagoptie.nieuw') ? dR.querySelector('#tagLijst .tagoptie.nieuw').getAttribute('aria-label') : ''));
    await invoer(dv, 'Iets'); dv.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    controle('Doen na Enter: het +-regeltje is weg', dR.getElementById('tagLijst').hidden && wR.eval("acties.some((a) => a.naam === 'Iets')"));
    dv.value = ''; dv.dispatchEvent(new wR.Event('input')); dv.blur();
    /* # in een recept: op de tags van de ingrediënten, met tagkeuze. */
    wR.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', notitie: 'Volle #zuivel' }])"); await slaap(20);
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    wR.eval("scherm.filter = 'K'; tekenArtikelen(); receptOpenen('las01')"); await slaap(30);
    const ingr = () => [...dR.querySelectorAll('#ingredienten .item')].map((r) => naamVanRij(r)).join();
    await invoer(vak, '#');
    controle('recept, # vooraan: tagkeuze met de tags van de ingrediënten (13)', /zuivel/.test(lijstje()), lijstje());
    await invoer(vak, '#zui');
    controle('recept, #zui: alleen ingrediënten met die tag (13)', ingr() === 'Melk', ingr());
    await invoer(vak, 'geh');
    controle('recept, gewone tekst: op de naam, zoals voorheen', ingr() === 'Gehakt', ingr());
    vak.value = ''; vak.dispatchEvent(new wR.Event('input')); vak.blur();
    wR.close();
    /* # in een winkel en in een afdeling: op de tags van de artikelen. */
    const odW = onedrive('winkel;Plus;route=Zuivel|Brood\nartikel;Melk;ligt=Plus:Zuivel;notitie=#koel\nartikel;Kaas;ligt=Plus:Zuivel\nartikel;Boter;ligt=Plus;notitie=#koel\nartikel;Brood;ligt=Plus:Brood\nartikel;Zeep;notitie=#overal\n');
    const wW = await start(odW); await rust(1200); const dW = wW.document;
    dW.getElementById('tab-winkels').click(); await slaap(30);
    [...dW.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Plus')).click(); await slaap(30);
    const wv = dW.getElementById('winkelsTekst');
    const wInv = async (t) => { wv.focus(); wv.value = t; wv.dispatchEvent(new wW.Event('input')); await slaap(20); };
    const lijstjeW = () => dW.getElementById('tagLijst').hidden ? '' : [...dW.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.textContent.trim()).join('|');
    const zicht = () => [...dW.querySelectorAll('#winkelDetail .item')].map((r) => naamVanRij(r)).sort().join();
    await wInv('#');
    controle('winkel, # vooraan: tagkeuze met de tags van de artikelen die er liggen, niet van wat overal te koop is', /koel/.test(lijstjeW()) && !/overal/.test(lijstjeW()), lijstjeW());
    await wInv('#koe');
    controle('winkel, #koe: Melk (Zuivel) en Boter (zonder afdeling) (13)', zicht() === 'Boter,Melk', zicht());
    wv.value = ''; wv.dispatchEvent(new wW.Event('input'));
    wW.eval("afdelingOpenen(winkels.find((w) => w.naam === 'Plus').afdelingen.find((a) => a.naam === 'Zuivel').id)"); await slaap(30);
    await wInv('#koe');
    controle('afdeling, #koe: alleen Melk; tagkeuze blijft staan (13)', zicht() === 'Melk' && /koel/.test(lijstjeW()), zicht() + ' | ' + lijstjeW());
    await wInv('kaa');
    controle('afdeling, gewone tekst: op de naam, zoals voorheen', zicht() === 'Kaas', zicht());
    wW.close();
  }

  /* 5z47. Zoeken A (7): grijs "in de winkelmand" of "gekocht vandaag"; tik op een artikel in de mand = daarheen. */
  if (deel('5z47 boodschappen: zoeken: in de winkelmand, gekocht vandaag, tik naar de mand')) {
    const vandaag = datumTekstT(0);
    const odZ = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=' + vandaag + 'T08:00\nartikel;Mosterd;ligt=Plus\nartikel;Muesli;soort=regelmatig;ligt=Plus\n');
    const wZ = await start(odZ); await rust(1200); const dZ = wZ.document;
    wZ.eval("boodschappenStand.id = winkels[0].id");
    wZ.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'mue01', naam: 'Muesli', tijd: '" + vandaag + "T09:15' }])"); await slaap(20);
    dZ.getElementById('tab-boodschappen').click(); await slaap(30);
    [...dZ.querySelectorAll('#winkelLijst .wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    controle('Melk afgevinkt: in de winkelmand', wZ.eval("boodschappenStand.mandje.has(artikelen.find((a) => a.naam === 'Melk').id)"));
    dZ.getElementById('tab-artikelen').click(); await slaap(30);
    const vak = dZ.getElementById('invoerTekst');
    vak.focus(); vak.value = 'm'; vak.dispatchEvent(new wZ.Event('input')); await slaap(30);
    const hint = (n) => { const r = [...dZ.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === n); const h = r && r.querySelector('.hint'); return h ? h.textContent : ''; };
    controle('zoeken: Melk grijs "in de winkelmand", Muesli "gekocht vandaag", Mosterd niets (7)', hint('Melk') === 'in de winkelmand' && hint('Muesli') === 'gekocht vandaag' && hint('Mosterd') === '', hint('Melk') + '|' + hint('Muesli') + '|' + hint('Mosterd'));
    [...dZ.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === 'Melk').querySelector('.tekst').click(); await slaap(40);
    const mrij = dZ.querySelector('#winkelLijst .wrij[data-id="' + wZ.eval("artikelen.find((a) => a.naam === 'Melk').id") + '"]');
    controle('tik op Melk (in de mand): naar Boodschappen, mand open, de regel licht op; niet op de lijst; zoeken leeg (7)',
      !dZ.getElementById('scherm-boodschappen').hidden && wZ.eval('boodschappenStand.mandjeOpen') && !!mrij && mrij.classList.contains('oplicht') && wZ.eval("!artikelen.find((a) => a.naam === 'Melk').op") && vak.value === '' && wZ.eval('scherm.zoek') === '');
    dZ.getElementById('tab-artikelen').click(); await slaap(30);
    vak.focus(); vak.value = 'most'; vak.dispatchEvent(new wZ.Event('input')); await slaap(30);
    [...dZ.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === 'Mosterd').querySelector('.tekst').click(); await slaap(30);
    controle('tik op een artikel dat nergens staat: gewoon op de lijst (zoals voorheen)', wZ.eval("!!artikelen.find((a) => a.naam === 'Mosterd').op"));
    wZ.close();
  }

  /* 5z48. Gisteren/vandaag/morgen (11): met de datum erachter als het past (gemeten), anders alleen het woord. */
  if (deel('5z48 app: gisteren, vandaag, morgen')) {
    const g = datumTekstT(-1), v = datumTekstT(0), m = datumTekstT(1);
    const odD = onedrive('artikel;Pindakaas;gekocht=' + datumTekstT(-8) + 'T09:00|' + g + 'T09:00\nartikel;Theezakjes;gekocht=' + datumTekstT(-30) + 'T09:00\n' +
      'actie;Fiets;datum=' + v + '\nactie;Band;datum=' + m + '\nactie;Lamp;klaar=' + g + 'T10:00\n');
    const wD = await start(odD); await rust(1200); const dD = wD.document;
    const kort = (d) => wD.eval("(() => { const x = dagVan('" + d + "'); return x.getDate() + ' ' + MAANDEN[x.getMonth()]; })()");
    controle('relDag: gisteren, vandaag, morgen, anders leeg', wD.eval("[relDag('" + g + "'), relDag('" + v + "T09:00'), relDag('" + m + "'), relDag('" + datumTekstT(-2) + "')].join()") === 'gisteren,vandaag,morgen,');
    controle('dagTekst: lang "gisteren 27 nov", kort "gisteren"; andere dag ongewijzigd', wD.eval("JSON.stringify(dagTekst('" + g + "', 'x'))") === JSON.stringify({ lang: 'gisteren ' + kort(g), kort: 'gisteren' }) && wD.eval("JSON.stringify(dagTekst('2020-01-01', 'x'))") === '{"lang":"x","kort":"x"}');
    /* Niet op de lijst, bij zoeken: "gekocht gisteren 27 nov". */
    const vak = dD.getElementById('invoerTekst');
    vak.focus(); vak.value = 'pinda'; vak.dispatchEvent(new wD.Event('input')); await slaap(30);
    const hint = () => { const r = [...dD.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === 'Pindakaas'); return r && r.querySelector('.hint') ? r.querySelector('.hint').textContent : ''; };
    controle('Niet op de lijst bij zoeken: "gekocht gisteren …" met de datum (past)', hint() === 'gekocht gisteren ' + kort(g), hint());
    /* Past het niet (gemeten): alleen het woord. */
    vak.value = 'pind'; wD.eval("Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('pas') ? 80 : 0; } }); Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList.contains('pas') ? 200 : 0; } })");
    wD.eval('rijGeheugen.clear()'); vak.dispatchEvent(new wD.Event('input')); await slaap(60);
    controle('past niet (gemeten): alleen "gekocht gisteren"', hint() === 'gekocht gisteren', hint());
    vak.value = ''; vak.dispatchEvent(new wD.Event('input')); vak.blur();
    dD.getElementById('tab-doen').click(); await slaap(60);
    const wanneer = (n) => { const r = [...dD.querySelectorAll('#doenLijst .actierij')].find((x) => x.querySelector('.nm').textContent === n); return r && r.querySelector('.wanneer') ? r.querySelector('.wanneer').textContent : ''; };
    controle('Doen, past niet: "vandaag" en "morgen" zonder datum', wanneer('Fiets') === 'vandaag' && wanneer('Band') === 'morgen', wanneer('Fiets') + '|' + wanneer('Band'));
    wD.eval("delete HTMLElement.prototype.clientWidth; delete HTMLElement.prototype.scrollWidth"); wD.eval("Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('pas') ? 300 : 0; } }); Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList.contains('pas') ? 200 : 0; } })");
    wD.eval('opnieuwMeten()'); await slaap(60); // andere breedte: opnieuw meten zonder opnieuw te tekenen
    controle('andere breedte (opnieuwMeten), past nu wel: "vandaag 28 nov" en "morgen 29 nov"', wanneer('Fiets') === 'vandaag ' + kort(v) && wanneer('Band') === 'morgen ' + kort(m), wanneer('Fiets') + '|' + wanneer('Band'));
    controle('logboek: "gisteren 14:30"; kop Aankopen/Backups "Gisteren · …"', wD.eval("logTijd('" + g + " 14:30')") === 'gisteren 14:30' && /^Gisteren · /.test(wD.eval("datumLabel('" + g + "')")));
    wD.close();
  }

  /* 5z49. Deel 2: week als periode (10) en aankoopdatum met tijd (15). */
  if (deel('5z49 doen: week als periode, aankoop met tijd')) {
    const odW = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=' + datumTekstT(0) + 'T08:00\nactie;Ramen lappen\n');
    const wW = await start(odW); await rust(1200); const dW = wW.document;
    const nu = wW.eval('weekVan(datumTekst(new Date()))'), volgende = wW.eval("verschuif(weekVan(datumTekst(new Date())), 1, 'week')");
    /* Aankoop met tijd */
    wW.eval("boodschappenStand.id = winkels[0].id");
    dW.getElementById('tab-boodschappen').click(); await slaap(30);
    [...dW.querySelectorAll('#winkelLijst .wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(2500);
    const g = R(odW.bestanden['thuis.json'].tekst);
    controle('afvinken: aankoopdatum met tijd in het bestand (15); nieuw formaat', /^artikel;Melk;.*gekocht=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(;|$)/m.test(g) && JSON.parse(odW.bestanden['thuis.json'].tekst).versie === wW.eval('FORMAAT'), g);
    /* Week bij een actie */
    wW.eval("doen.filter = 'alles'");
    dW.getElementById('tab-doen').click(); await slaap(30);
    [...dW.querySelectorAll('#doenLijst .actierij')].find((r) => r.querySelector('.nm').textContent === 'Ramen lappen').querySelector('.tekst').click(); await slaap(30);
    [...dW.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Wk').click(); await slaap(10);
    const label = () => dW.querySelector('#wanneerBlader label') ? dW.querySelector('#wanneerBlader label').firstChild.textContent : '';
    controle('Week kiezen: deze week, met kalender (dag in die week) en "Deze week" (grijs)', label().startsWith('deze wk (') && /\(\d+( [a-z]{3})?( – |–)\d+ [a-z]{3}\)$/.test(label()) && !!dW.querySelector('#wanneerBlader input[type="date"]') && dW.querySelector('#wanneerNu button').textContent === 'Deze week' && dW.querySelector('#wanneerNu button').disabled, label());
    dW.getElementById('herhaalAan').click(); await slaap(10);
    controle('Week, Herh. aan: alle vijf, alleen Wk te kiezen en gekozen', [...dW.querySelectorAll('#herhaalSoort button')].map((b) => b.textContent + (b.disabled ? '-' : '')).join() === 'Wk,Mnd-,Kw.-,½ jr-,Jr-' && dW.querySelector('#herhaalSoort [aria-pressed="true"]').textContent === 'Wk');
    dW.getElementById('herhaalAan').click(); await slaap(10);
    controle('Herh. weer uit: Herhalen weg, geen herhaling', dW.getElementById('herhaalVeld').hidden && wW.eval('actieBewerk.herhaal') === '');
    /* Andere periode met herhaling aan: de herhaling van die periode, niet uit (zoals Doen). */
    dW.getElementById('herhaalAan').click(); await slaap(10);
    [...dW.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Mnd').click(); await slaap(10);
    controle('Week → Maand met herhaling: elke maand', wW.eval('actieBewerk.herhaal') === 'maand' && !dW.getElementById('herhaalVeld').hidden, wW.eval('actieBewerk.herhaal'));
    [...dW.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Mnd').click(); await slaap(10);
    controle('nog een tik op Mnd: geen datum, geen herhaling, Herh. vaag', wW.eval('actieBewerk.datum') === '' && wW.eval('actieBewerk.herhaal') === '' && dW.getElementById('herhaalAan').disabled && dW.getElementById('herhaalVeld').hidden);
    [...dW.querySelectorAll('#wanneerSoort button')].find((b) => b.textContent === 'Wk').click(); await slaap(10);
    dW.querySelector('#wanneerBlader button[aria-label="Later"]').click(); await slaap(10);
    controle('Later: volgende week', label().startsWith('volgende wk (') && !dW.querySelector('#wanneerNu button').disabled, label());
    const inp = dW.querySelector('#wanneerBlader input[type="date"]');
    const verder = wW.eval("verschuif(datumTekst(new Date()), 21, 'dag')");
    inp.value = verder; inp.dispatchEvent(new wW.Event('change')); await slaap(10);
    controle('kalender: een dag kiezen zet de week van die dag', wW.eval('actieBewerk.datum') === wW.eval("weekVan('" + verder + "')") && /^wk \d+/.test(label()), wW.eval('actieBewerk.datum') + ' ' + label());
    for (let i = 0; i < 3; i++) dW.querySelector('#wanneerBlader button[aria-label="Eerder"]').click(); await slaap(10);
    dW.getElementById('actieOpslaan') ? dW.getElementById('actieOpslaan').click() : dW.querySelector('#actieScherm .opslaan').click(); await slaap(40);
    controle('opgeslagen als ISO-week', wW.eval("acties.find((a) => a.naam === 'Ramen lappen').datum") === nu, wW.eval("acties.find((a) => a.naam === 'Ramen lappen').datum"));
    const wanneer = () => { const r = [...dW.querySelectorAll('#doenLijst .actierij')].find((x) => x.querySelector('.nm').textContent === 'Ramen lappen'); return r && r.querySelector('.wanneer') ? r.querySelector('.wanneer').textContent : ''; };
    controle('in de lijst: "Nu (…)" met het icoon van Week (korte namen)', wanneer().startsWith('Nu (') && !!dW.querySelector('#doenLijst .actierij .wicoon'), wanneer());
    wW.eval("Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('pas') ? 80 : 0; } }); Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList.contains('pas') ? 200 : 0; } })");
    wW.eval("handelen([{ actie: 'zet', soort: 'actie', id: acties.find((a) => a.naam === 'Ramen lappen').id, veld: 'datum', oud: '" + nu + "', nieuw: '" + wW.eval("verschuif('" + nu + "', 3, 'week')") + "' }])"); await slaap(60);
    controle('past niet (gemeten): "Wk N" zonder de data (korte namen)', /^Wk \d+$/.test(wanneer()), wanneer());
    void volgende;
    wW.close();
  }

  /* 5z51. Het icoon bij +, + grijs alleen bij #, Enter naar de mand. */
  if (deel('5z51 app: invoer en lijstjes bij typen')) {
    const odX = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=' + datumTekstT(0) + 'T08:00\nartikel;Brood;soort=wekelijks;ligt=Plus\n');
    const wX = await start(odX); await rust(1200); const dX = wX.document;
    wX.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(20);
    const wek = dX.getElementById('wekAlles');
    const plusIc = () => /M17 15v7/.test(wek.innerHTML), minIc = () => /M12\.5 18\.5h9/.test(wek.innerHTML);
    controle('niet alles erop: icoon met +', wek.getAttribute('aria-pressed') === 'false' && plusIc() && !minIc());
    wek.click(); await slaap(30);
    controle('alles erop: paars met − (geen +)', wek.getAttribute('aria-pressed') === 'true' && minIc() && !plusIc());
    wek.click(); await slaap(30);
    controle('weer uit: +', wek.getAttribute('aria-pressed') === 'false' && plusIc());
    const vak = dX.getElementById('invoerTekst'), plus = dX.getElementById('invoerPlus');
    const typ3 = async (el, t) => { el.focus(); el.value = t; el.dispatchEvent(new wX.Event('input')); await slaap(20); };
    const stand = [];
    for (const t of ['/me', '#zui', '@Pl', 'Melk', '']) { await typ3(vak, t); stand.push(plus.classList.contains('uit')); }
    controle('+ uit alleen bij # vooraan in Artikelen; aan bij /, @ en gewone tekst', stand.join() === 'false,true,false,false,false', stand.join());
    await typ3(vak, '#x'); wX.eval("vakLeeg($('invoerTekst'))");
    controle('leegmaken zet + weer aan; uit is niet disabled (toetsenbord blijft open)', !plus.classList.contains('uit') && !plus.disabled);
    dX.getElementById('tab-doen').click(); await slaap(30);
    const dv = dX.getElementById('doenTekst'), dp = dX.getElementById('doenPlus');
    await typ3(dv, '#a'); const d1 = dp.classList.contains('uit'); await typ3(dv, '@thuis'); const d2 = dp.classList.contains('uit');
    controle('Doen: uit bij #, aan bij @ (gewone tekst)', d1 && !d2);
    await typ3(dv, ''); dv.blur();
    /* Melk in de mand, dan "Melk" + Enter */
    wX.eval("boodschappenStand.id = winkels[0].id; handelen(opDeLijst(artikelen.find((a) => a.naam === 'Melk'), tijdstipTekst(new Date())))"); await slaap(20);
    dX.getElementById('tab-boodschappen').click(); await slaap(30);
    [...dX.querySelectorAll('#winkelLijst .wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    dX.getElementById('tab-artikelen').click(); await slaap(30);
    await typEnter(wX, vak, 'melk');
    controle('Enter op een artikel in de winkelmand: naar de mand, niet op de lijst', !dX.getElementById('scherm-boodschappen').hidden && wX.eval("!artikelen.find((a) => a.naam === 'Melk').op") && !!dX.querySelector('#winkelLijst .wrij.oplicht'));
    wX.close();
  }

  /* 5z52. Alleen # is bijzonder: Tab vult de bovenste tag aan, Enter opent het bovenste resultaat (Recepten en Artikelen). */
  if (deel('5z52 app: # met Tab en Enter')) {
    const wR = await receptStart(); const dR = wR.document;
    const las = wR.eval("recepten.find((r) => r.naam === 'Lasagne').id");
    wR.eval("handelen([{ actie: 'zet', soort: 'recept', id: '" + las + "', veld: 'notitie', oud: recepten.find((r) => r.naam === 'Lasagne').notitie, nieuw: 'lekker #ovenschotel' }])");
    wR.eval("scherm.filter = 'K'; tekenArtikelen()"); await slaap(20);
    const vak = dR.getElementById('invoerTekst');
    const inv = async (t) => { vak.focus(); vak.value = t; vak.dispatchEvent(new wR.Event('input')); await slaap(30); };
    const tab = () => { const e = new wR.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); vak.dispatchEvent(e); return e; };
    await inv('#ov'); tab(); await slaap(30);
    controle('Recepten: Tab vult de bovenste tag aan', vak.value === '#ovenschotel', vak.value);
    await inv('#ovenschotel');
    controle('+ uit bij #', dR.getElementById('invoerPlus').classList.contains('uit'));
    vak.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(30);
    controle('Recepten: Enter met # opent het bovenste recept', wR.eval('receptStand.open') === las && !wR.eval("recepten.some((r) => r.naam.startsWith('#'))"));
    wR.eval('receptDicht(true)'); await slaap(20);
    wR.eval("scherm.filter = 'L'; const m = artikelen.find((a) => a.naam === 'Melk'); handelen([{ actie: 'zet', soort: 'artikel', id: m.id, veld: 'notitie', oud: m.notitie, nieuw: 'vol #zuivel' }]); tekenArtikelen()");
    await slaap(20);
    await inv('#zu'); tab(); await slaap(30);
    controle('Artikelen: Tab vult de bovenste tag aan', vak.value === '#zuivel', vak.value);
    wR.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'yog52', velden: { naam: 'Yoghurt', soort: 'regelmatig', notitie: '#koel' } }])"); await slaap(20);
    const yop = () => !!wR.eval("artikelen.find((a) => a.naam === 'Yoghurt').op");
    const was = yop();
    await typEnter(wR, vak, '#koel');
    controle('Artikelen: Enter met # = tik op het bovenste (op de lijst)', !was && yop() && dR.activeElement !== vak, was + ' → ' + yop());
    await inv('Tomaat');
    const e = tab();
    controle('Tab bij "+ Tomaat": gewone Tab, niets toegevoegd', !e.defaultPrevented && !wR.eval("artikelen.some((a) => a.naam === 'Tomaat')"));
    await inv('#zu');
    const se = new wR.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }); vak.dispatchEvent(se); await slaap(20);
    controle('Shift-Tab vult niets aan', !se.defaultPrevented && vak.value === '#zu', vak.value);
    await inv(''); vak.blur();
    /* In een recept: het lijstje met artikelen boven de balk; Tab doet daar niets (anders: meteen een ingrediënt). */
    wR.eval("receptOpenen('" + las + "')"); await slaap(30);
    const ingVoor = wR.eval("receptOpId.get('" + las + "').ingredienten.length");
    await inv('Yog'); const e2 = tab(); await slaap(20);
    controle('in een recept: Tab voegt geen ingrediënt toe', !e2.defaultPrevented && wR.eval("receptOpId.get('" + las + "').ingredienten.length") === ingVoor);
    await inv(''); vak.blur(); wR.eval('receptDicht(true)'); await slaap(20);
    /* Winkels en Doen: Tab vult de tag aan. */
    wR.eval("handelen([{ actie: 'nieuw', soort: 'winkel', id: 'tab52', velden: { naam: 'Tabwinkel', notitie: '#vlakbij' } }, { actie: 'nieuw', soort: 'actie', id: 'tac52', velden: { naam: 'Tabactie', notitie: '#bellen' } }])");
    dR.getElementById('tab-winkels').click(); await slaap(30);
    const wv = dR.getElementById('winkelsTekst');
    wv.focus(); wv.value = '#vl'; wv.dispatchEvent(new wR.Event('input')); await slaap(30);
    wv.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); await slaap(30);
    controle('Winkels: Tab vult de tag aan', wv.value === '#vlakbij', wv.value);
    wv.value = ''; wv.dispatchEvent(new wR.Event('input')); wv.blur();
    dR.getElementById('tab-doen').click(); await slaap(30);
    const dv = dR.getElementById('doenTekst');
    dv.focus(); dv.value = '#be'; dv.dispatchEvent(new wR.Event('input')); await slaap(30);
    dv.dispatchEvent(new wR.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); await slaap(30);
    controle('Doen: Tab vult de tag aan', dv.value === '#bellen', dv.value);
    wR.close();
  }

    if (deel('5z53 app: datumlabels en randen')) {
    const v = datumTekstT(0), g = datumTekstT(-1);
    const odC = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=' + v + 'T08:00\n' +
      'actie;Week klus;datum=' + v.slice(0, 4) + '-W' + '00\nactie;Vandaag;datum=' + v + '\nactie;Kwartaalding;datum=' + v + ';herhaal=kwartaal\n');
    const wC = await start(odC); await rust(1200); const dC = wC.document;
    const nu = wC.eval('weekVan(datumTekst(new Date()))');
    wC.eval("handelen([{ actie: 'zet', soort: 'actie', id: acties.find((a) => a.naam === 'Week klus').id, veld: 'datum', oud: acties.find((a) => a.naam === 'Week klus').datum, nieuw: '" + nu + "' }])"); await slaap(20);
    dC.getElementById('tab-doen').click(); await slaap(40);
    const volg = [...dC.querySelectorAll('#doenLijst .actierij .nm')].map((x) => x.firstChild.textContent);
    controle('vandaag boven de week (op einde)', volg.indexOf('Vandaag') < volg.indexOf('Week klus'), volg.join());
    const rijK = [...dC.querySelectorAll('#doenLijst .actierij')].find((r) => r.querySelector('.nm').textContent === 'Kwartaalding');
    const w = rijK.querySelector('.wanneer');
    controle('alleen de datum is meetbaar (eigen blokje), de herhaling loopt vrij', !!w.querySelector('.pasblok.pas') && !w.classList.contains('pas') && /Kw\./.test(w.textContent));
    /* Bewerkscherm, drie treden */
    rijK.querySelector('.tekst').click(); await slaap(30);
    const lt = () => dC.querySelector('#wanneerBlader label span');
    controle('"vandaag, za 28 nov" (past; korte maand)', /^vandaag, [a-z]{2} \d{1,2} [a-z]{3}$/.test(lt().textContent), lt().textContent);
    wC.eval("Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('pas') ? 100 : 0; } }); Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList.contains('pas') ? (this.textContent.length > 12 ? 200 : 50) : 0; } })");
    wC.eval('tekenWanneer()'); await slaap(80);
    controle('past niet en de middelste ook niet: "vandaag"', lt().textContent === 'vandaag', lt().textContent);
    wC.eval("delete HTMLElement.prototype.clientWidth; delete HTMLElement.prototype.scrollWidth");
    wC.eval("Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('pas') ? 100 : 0; } }); Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return this.classList.contains('pas') ? (this.textContent.length > 20 ? 200 : 50) : 0; } })");
    wC.eval('tekenWanneer()'); await slaap(80);
    controle('de middelste past: "vandaag, za 28 nov" (niet "vandaag, vandaag")', lt().textContent === 'vandaag, ' + wC.eval("(() => { const x = new Date(); return WEEKDAGEN[x.getDay()] + ' ' + x.getDate() + ' ' + MAANDEN[x.getMonth()]; })()"), lt().textContent);
    wC.eval("delete HTMLElement.prototype.clientWidth; delete HTMLElement.prototype.scrollWidth");
    dC.getElementById('actieScherm').querySelector('.kruis, .sluit') && dC.getElementById('actieScherm').querySelector('.kruis, .sluit').click(); await slaap(30);
    /* De ander kocht Melk vandaag ook; ik vink af en tik terug: de aankoopdag blijft. */
    wC.eval("boodschappenStand.id = winkels[0].id; handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'and01', naam: 'Melk', tijd: '" + v + "T07:00' }])"); await slaap(20);
    dC.getElementById('tab-boodschappen').click(); await slaap(30);
    [...dC.querySelectorAll('#winkelLijst .wrij .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    const gek1 = wC.eval("artikelen.find((a) => a.naam === 'Melk').gekocht.join()");
    wC.eval("boodschappenStand.mandjeOpen = true; tekenBoodschappen()"); await slaap(20);
    [...dC.querySelectorAll('#winkelLijst .wrij.gedaan .vink')].find((b) => b.textContent.includes('Melk')).click(); await slaap(40);
    controle('terugtikken laat de aankoopdag staan als de ander die dag ook kocht', wC.eval("!!artikelen.find((a) => a.naam === 'Melk').op") && wC.eval("artikelen.find((a) => a.naam === 'Melk').gekocht.join()") === gek1 && gek1.indexOf(v) !== -1, gek1 + ' → ' + wC.eval("artikelen.find((a) => a.naam === 'Melk').gekocht.join()"));
    /* Daarna maakt de ander zijn aankoop ongedaan (weg uit Aankopen) en ik vink opnieuw af en tik terug:
       nu is er die dag geen andere aankoop meer, dus de dag gaat weg (ook al stond hij er al). */
    wC.eval("handelen([{ actie: 'weg', soort: 'aankoop', id: 'and01' }])"); await slaap(20);
    [...dC.querySelectorAll('#winkelLijst .wrij:not(.gedaan) .vink')].find((b) => b.textContent.includes('Melk')).click(); await rust(1800);
    wC.eval("boodschappenStand.mandjeOpen = true; tekenBoodschappen()"); await slaap(20);
    [...dC.querySelectorAll('#winkelLijst .wrij.gedaan .vink')].find((b) => b.textContent.includes('Melk')).click(); await slaap(40);
    controle('geen andere aankoop die dag meer: terugtikken haalt de dag weg', wC.eval("artikelen.find((a) => a.naam === 'Melk').gekocht.join()").indexOf(v) === -1, wC.eval("artikelen.find((a) => a.naam === 'Melk').gekocht.join()"));
    wC.close();
  }

  /* 5z54. 20 (Op de lijst naar links = notitie), 16 (per 50). */
  if (deel('5z54 artikelen: vegen Op de lijst, per 50')) {
    const v = datumTekstT(0);
    let tekst = 'winkel;Plus;route=Zuivel\nartikel;Melk;ligt=Plus:Zuivel;notitie=halfvol;op=' + v + 'T08:00\nartikel;Brood;op=' + v + 'T08:00\n';
    for (let i = 0; i < 120; i++) tekst += 'artikel;Oud ' + String(i).padStart(3, '0') + ';gekocht=2026-0' + (1 + i % 9) + '-1' + (i % 9) + 'T09:00\n';
    const odD = onedrive(tekst);
    const wD = await start(odD); await rust(1500); const dD = wD.document;
    dD.getElementById('tab-artikelen').click(); await slaap(30);
    const rijL = (n) => [...dD.querySelectorAll('#lijst .item')].find((x) => naamVanRij(x) === n);
    const va = wD.eval('veegActies');
    controle('20/31: Op de lijst naar links = altijd het paneel; geen teller meer', !!va(rijL('Melk')).links && !!va(rijL('Brood')).links && !va(rijL('Melk')).teller);
    va(rijL('Melk')).links(); await slaap(20);
    controle('20: vegen opent het notitiepaneel', /halfvol/.test(dD.body.textContent) && !dD.querySelector('#lijst .teller'));
    wD.eval('sluitKeuze && sluitKeuze()'); await slaap(10);
    /* 16: Niet op de lijst per 50 */
    wD.eval("scherm.filter = 'E'; tekenArtikelen()"); await slaap(30);
    const arch = () => dD.querySelectorAll('#nietOpLijst .item').length, meer = () => dD.querySelector('#nietOpLijst .meerb');
    controle('16: Niet op de lijst toont 50, "Toon meer (nog 70)"', arch() === 50 && !!meer() && meer().textContent === 'Toon meer (nog 70)', arch() + ' ' + (meer() && meer().textContent));
    meer().click(); await slaap(30);
    controle('16: Toon meer: 100, "nog 20"', arch() === 100 && meer().textContent === 'Toon meer (nog 20)');
    wD.eval("scherm.filter = 'L'; tekenArtikelen(); scherm.filter = 'E'; tekenArtikelen()"); await slaap(30);
    controle('16: ander filter en terug: weer 50', arch() === 50);
    /* Lijsten per (Instellingen, per telefoon): 100 → 100 en "nog 20"; bewaard op deze telefoon. */
    dD.getElementById('tab-instellingen').click(); await slaap(30);
    const lp = dD.getElementById('lijstenPer'), vooraf = lp.textContent.trim();
    lp.click(); await slaap(20);
    const keuzes = [...dD.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim()).join();
    [...dD.querySelectorAll('#keuze .optie')].find((o) => o.textContent.trim() === '100').click(); await slaap(30);
    dD.getElementById('tab-artikelen').click(); await slaap(30);
    wD.eval("scherm.filter = 'E'; tekenArtikelen()"); await slaap(30);
    const bewaard = await wD.eval("kvGet('lijstenPer')");
    controle('Lijsten per: 50 standaard, keuzes 50–250; 100 → Niet op de lijst toont 100 en "nog 20"; bewaard op deze telefoon',
      vooraf === '50' && keuzes === '50,100,150,200,250' && lp.textContent.trim() === '100' && arch() === 100 && meer().textContent === 'Toon meer (nog 20)' && bewaard === 100,
      [vooraf, keuzes, lp.textContent.trim(), arch(), meer() && meer().textContent, bewaard].join(' | '));
    const gelezen = wD.eval("KEUZES.lijstenPer.lees(150); [perLijst, scherm.lijstMax, logStand.max, doen.max].join()");
    controle('Lijsten per: bij het openen van de app ingelezen, alle lijsten beginnen bij dat aantal', gelezen === '150,150,150,150', gelezen);
    wD.eval("perLijst = 50; lijstenTerug(); keuzeBewaren('lijstenPer')"); await slaap(20);
    /* 16: Aankopen per 50, aantal per dag over alles */
    const hs = []; for (let i = 0; i < 60; i++) hs.push({ actie: 'aankoop', soort: 'aankoop', id: 'ak' + String(i).padStart(3, '0'), naam: 'Ding ' + i, tijd: v + 'T' + String(8 + Math.floor(i / 60)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0') });
    wD.eval('handelen(' + JSON.stringify(hs) + ')'); await slaap(30);
    wD.eval("logOpenen('aankoop')"); await slaap(30);
    const sch = dD.getElementById('aankopenScherm');
    controle('16: Aankopen toont 50 regels, de dag telt alle 60, "Toon meer (nog 10)"', sch.querySelectorAll('.aankooprij').length === 50 && sch.querySelector('.aankoopgroep .tal').textContent === '60' && sch.querySelector('.meerb').textContent === 'Toon meer (nog 10)');
    sch.querySelector('.meerb').click(); await slaap(30);
    controle('16: Toon meer in Aankopen: alle 60, geen knop meer', sch.querySelectorAll('.aankooprij').length === 60 && !sch.querySelector('.meerb'));
    wD.eval('logSluiten()'); await slaap(20);
    controle('het datumlabel in het bewerkscherm kan krimpen (min-width:0), de pijlen niet', /\.blader \.pas,\.blader label\{min-width:0\}/.test(dD.documentElement.innerHTML) && /\.blader button\{[^}]*flex-shrink:0/.test(dD.documentElement.innerHTML));
    wD.close();
  }

  if (deel('5z60 boodschappen: zoeken in Boodschappen')) {
    const t = datumTekstT(0) + 'T09:00';
    const odZ = onedrive('winkel;Plus;route=Zuivel|Brood\nwinkel;AH\nartikel;Melk;ligt=Plus:Zuivel;op=' + t + '\nartikel;Karnemelk;ligt=Plus:Zuivel;op=' + t + '\nartikel;Brood;ligt=Plus:Brood;op=' + t + '\nartikel;Kaas;ligt=AH;op=' + t + ';notitie=jong #zuivel\nartikel;Melkpoeder;ligt=AH;op=' + t + '\n');
    const wZ = await start(odZ); await rust(1500); const dZ = wZ.document;
    const plus = wZ.eval("winkels.find((w) => w.naam === 'Plus').id");
    wZ.eval("kiesWinkel('" + plus + "')");
    dZ.getElementById('tab-boodschappen').click(); await slaap(30);
    const lijst = dZ.getElementById('winkelLijst'), knop = dZ.getElementById('zoekBood');
    const namen = () => [...lijst.querySelectorAll('.wrij')].map((r) => r.querySelector('.nm').firstChild.textContent).join();
    controle('kop: naam met daaronder het getal · loep · winkelkeuze; alles in- en uitklappen in de winkelkop', knop.previousElementSibling.className === 'koptekst' && knop.previousElementSibling.lastElementChild.id === 'winkelTeller' && knop.nextElementSibling.id === 'winkelKies' && dZ.getElementById('winkelKop').contains(dZ.getElementById('klapAlles')) && knop.getAttribute('aria-pressed') === 'false');
    /* Kaas afvinken (mand), Brood-afdeling en Elders dicht */
    wZ.eval("boodschappenStand.eldersOpen = false; boodschappenStand.afdDicht.add(winkels.find((w) => w.naam === 'Plus').afdelingen.find((a) => a.naam === 'Zuivel').id); tekenBoodschappen()"); await slaap(20);
    const kaas = wZ.eval("artikelen.find((a) => a.naam === 'Kaas').id");
    wZ.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melkpoeder'); boodschappenStand.mandje.set(a.id, { id: a.id, naam: a.naam, winkel: '" + plus + "', op: a.op, datum: '" + datumTekstT(0) + "' }); tekenBoodschappen(); })()"); await slaap(20);
    const teller = dZ.getElementById('winkelTeller').textContent;
    knop.click(); await slaap(20);
    const vak = dZ.getElementById('bzTekst');
    controle('loep: zoekvak onderin, focus, loep paars', !dZ.getElementById('balk-boodschappen').hidden && dZ.activeElement === vak && knop.getAttribute('aria-pressed') === 'true');
    vak.value = 'melk'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(30);
    controle('zoeken "melk": alleen wat past, ook in dichte afdeling, Elders en de mand', namen() === 'Karnemelk,Melk,Melkpoeder,Melkpoeder', namen()); // Melkpoeder: onder Elders (nog op de lijst) en in de mand
    controle('tijdens zoeken geen Aankopen; voortgang over alles', !lijst.querySelector('.naaraankopen') && dZ.getElementById('winkelTeller').textContent === teller);
    vak.value = '#zu'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(30);
    const tags = [...dZ.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.textContent).join(',');
    controle('zoeken met #: het taglijstje met de tags van de lijst', !dZ.getElementById('tagLijst').hidden && /zuivel/.test(tags), tags);
    vak.value = '#zuivel'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(30);
    controle('zoeken "#zuivel": vindt Kaas (op de notitie)', namen() === 'Kaas', namen());
    vak.value = 'xyz'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(20);
    controle('niets gevonden: "Niet op de lijst"', /Niet op de lijst/.test(lijst.textContent) && !lijst.querySelector('.wrij'));
    knop.click(); await slaap(30);
    controle('loep opnieuw: zoeken weg, inklapstand zoals hij was (Zuivel en Elders dicht)', dZ.getElementById('balk-boodschappen').hidden && !namen().includes('Melk,') && !/Karnemelk/.test(namen()) && !!lijst.querySelector('.naaraankopen'), namen());
    knop.click(); await slaap(20); vak.value = 'brood'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(20);
    dZ.getElementById('tab-artikelen').click(); await slaap(20); dZ.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('ander tabblad en terug: niet meer aan het zoeken', dZ.getElementById('balk-boodschappen').hidden && knop.getAttribute('aria-pressed') === 'false' && !!lijst.querySelector('.naaraankopen'));
    /* De terugpijl links in het zoekvak: zoeken helemaal uit (zoals de loep), niet alleen het veld leeg. */
    knop.click(); await slaap(20); vak.value = 'kaas'; vak.dispatchEvent(new wZ.Event('input', { bubbles: true })); await slaap(20);
    dZ.getElementById('bzLinks').click(); await slaap(30);
    controle('terugpijl in het zoekvak: zoeken uit (balk weg, loep niet ingedrukt)', dZ.getElementById('balk-boodschappen').hidden && knop.getAttribute('aria-pressed') === 'false' &&
      !wZ.eval('boodschappenZoek.open'), [dZ.getElementById('balk-boodschappen').hidden, knop.getAttribute('aria-pressed')].join());
    /* De winkelknop rechtsboven: een volle paarse knop met een wit icoon. */
    { const st = wZ.getComputedStyle(dZ.getElementById('winkelKies'));
      controle('winkelknop rechtsboven: wit icoon op een paars verloop, rond', (dZ.querySelector('#winkelKies svg') || { getAttribute: () => '' }).getAttribute('stroke') === wZ.eval('KL.wit') &&
        /linear-gradient/.test(st.backgroundImage || st.background) && st.borderRadius === '50%', [st.backgroundImage, st.background, st.borderRadius].join(' | ')); }
    /* Zonder gekozen winkel heet de knop "Kies winkel", met een winkel "Andere winkel kiezen". */
    controle('winkelknop: naam met winkel "Andere winkel kiezen"', dZ.getElementById('winkelKies').getAttribute('aria-label') === 'Andere winkel kiezen');
    wZ.eval("boodschappenStand.id = null; tekenBoodschappen()"); await slaap(20);
    controle('winkelknop: naam zonder winkel "Kies winkel"', dZ.getElementById('winkelKies').getAttribute('aria-label') === 'Kies winkel', dZ.getElementById('winkelKies').getAttribute('aria-label'));
    /* Escape in het zoekvak en de loep links (leeg vak, geen focus): zoeken ook uit; de focus daarna op het vergrootglas. */
    knop.click(); await slaap(20);
    vak.dispatchEvent(new wZ.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await slaap(30);
    controle('Escape in het zoekvak: zoeken uit, focus op het vergrootglas', !wZ.eval('boodschappenZoek.open') && dZ.activeElement === knop, dZ.activeElement && dZ.activeElement.id);
    knop.click(); await slaap(20); vak.blur(); await slaap(20);
    const links = dZ.getElementById('bzLinks');
    controle('… leeg vak zonder focus: links een loep', links.dataset.typen === 'false', links.dataset.typen);
    links.click(); await slaap(30);
    controle('… een tik op die loep: zoeken uit', !wZ.eval('boodschappenZoek.open') && dZ.getElementById('balk-boodschappen').hidden);
    wZ.close();
  }
  if (deel('5z61 sync: op/van de lijst: recentste wint, met melding')) {
    const odW = onedrive('artikel;Melk;soort=wekelijks;op=2026-11-20T09:00\n');
    const wW = await start(odW); await rust(1500); const dW = wW.document;
    const id = wW.eval("artikelen.find((a) => a.naam === 'Melk').id");
    /* De ander zet Melk opnieuw op de lijst (later); hier wordt afvinken van vóór dat moment verstuurd. */
    const jW = JSON.parse(odW.bestanden['thuis.json'].tekst), mW = Object.values(jW.artikelen)[0];
    mW.op = '2099-01-01T10:00'; mW.opu = '2099-01-01T09:00|2099-01-01T10:00'; odW.zet('thuis.json', JSON.stringify(jW));
    wW.eval("handelen([{ actie: 'zet', soort: 'artikel', id: '" + id + "', veld: 'op', oud: '2026-11-20T09:00', nieuw: '' }])"); await rust(2600);
    const m = dW.getElementById('m-weerop');
    controle('afvinken verloren van later weer erop: blijft op de lijst, melding', !!m && /Melk staat weer op de lijst: de ander zette het er later op\./.test(m.textContent) && wW.eval("!!artikelen.find((a) => a.naam === 'Melk').op"), m && m.textContent);
    wW.close();
  }
  if (deel('5z62 sync: kapot record: overgeslagen, melding, blijft in het bestand')) {
    const odK = onedrive(null);
    odK.zet('thuis.json', JSON.stringify({ versie: '1352908-008', artikelen: { mel01: { naam: 'Melk', op: '2026-11-20T10:00' }, kap01: { naam: 'Raar', soort: 'maandelijks' } } }));
    const wK = await start(odK); await rust(1500); const dK = wK.document;
    const fmt = wK.eval('FORMAAT');
    if (fmt !== '1352908-008') odK.zet('thuis.json', JSON.stringify({ versie: fmt, artikelen: { mel01: { naam: 'Melk', op: '2026-11-20T10:00' }, kap01: { naam: 'Raar', soort: 'maandelijks' } } }));
    await wK.eval('planSync(0)'); await rust(1500);
    const m = dK.getElementById('m-kapot');
    controle('kapot record: de rest werkt (Melk), melding met uitleg', wK.eval("artikelen.some((a) => a.naam === 'Melk') && !artikelen.some((a) => a.naam === 'Raar')") && !!m && /1 regel in thuis\.json klopt niet en wordt overgeslagen/.test(m.textContent), m && m.textContent);
    [...m.querySelectorAll('button')].find((b) => /Sluiten/.test(b.textContent)).click(); await slaap(20);
    wK.eval('bouwModel(); tekenAlles()'); await slaap(20);
    controle('kapot: na Sluiten niet steeds opnieuw', !dK.getElementById('m-kapot'));
    wK.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'mel01', veld: 'op', oud: '2026-11-20T10:00', nieuw: '' }])"); await rust(2600);
    const t = JSON.parse(odK.bestanden['thuis.json'].tekst);
    controle('na schrijven: het kapotte record staat er ongewijzigd in', t.artikelen && JSON.stringify(t.artikelen.kap01) === '{"naam":"Raar","soort":"maandelijks"}' && !t.artikelen.mel01.op, odK.bestanden['thuis.json'].tekst.slice(0, 300));
    wK.close();
  }
  if (deel('5z63 boodschappen: uploads bundelen')) {
    const t0 = datumTekstT(0) + 'T09:00';
    const odU = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=' + t0 + '\nartikel;Kaas;ligt=Plus;op=' + t0 + '\n');
    const wU = await start(odU, { __echteBundel: true }); await rust(1500); const dU = wU.document;
    wU.eval("kiesWinkel(winkels[0].id)"); dU.getElementById('tab-boodschappen').click(); await rust(1500);
    /* Eerst met de ander ook in de winkel (8 s, hooguit 25 s). */
    const bezigAnder = (v) => { if (v) odU.zet('thuis_bezig_abcd1234_Anna.json', '{}'); else delete odU.bestanden['thuis_bezig_abcd1234_Anna.json']; wU.eval("bezig.ander.b = '" + v + "'"); };
    bezigAnder('Anna');
    const puts = () => odU.verzoeken.filter((v) => /^PUT .*id-thuis\.json\/content/.test(v)).length;
    const voor = puts();
    const vink = (n) => [...dU.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === n).querySelector('.vink').click();
    vink('Melk'); await rust(3000); vink('Kaas'); await rust(3000);
    controle('in Boodschappen: na 6 s en twee vinkjes nog niets verstuurd (8 s na de laatste tik)', puts() === voor, puts() - voor);
    await rust(6000);
    controle('8 s na de laatste tik: één upload met allebei', puts() === voor + 1 && /^artikel;Kaas;[^\n]*gekocht/m.test(R(odU.bestanden['thuis.json'].tekst)) && /^artikel;Melk;[^\n]*gekocht/m.test(R(odU.bestanden['thuis.json'].tekst)), puts() - voor);
    vink('Melk'); await rust(500);
    dU.getElementById('tab-artikelen').click(); await rust(2500);
    controle('ander tabblad: meteen versturen', puts() === voor + 2, puts() - voor);
    /* Steeds tikken (elke 5 s): toch na hooguit 25 s versturen. */
    dU.getElementById('tab-boodschappen').click(); await rust(1500);
    const v2 = puts();
    for (let i = 0; i < 6; i++) { wU.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Kaas').id, veld: 'notitie', oud: artikelen.find((a) => a.naam === 'Kaas').notitie || '', nieuw: 'n" + "' + " + i + " }])"); await rust(5000); }
    controle('steeds tikken: binnen 25 s toch verstuurd', puts() > v2, puts() - v2);
    /* De ander niet in de winkel: langer bundelen (20 s na de laatste tik). */
    await rust(9000); bezigAnder('');
    const v3 = puts();
    vink('Melk'); await rust(12000);
    controle('de ander niet bezig: na 12 s nog niets verstuurd', puts() === v3, puts() - v3);
    await rust(9000);
    controle('… na 20 s wel', puts() === v3 + 1, puts() - v3);
    wU.close();
  }
  if (deel('5z63b sync: dagbackup die de andere telefoon vandaag al maakte: niet nog eens uploaden')) {
    const od = onedrive('artikel;Melk;soort=wekelijks\n');
    const kort = datumTekstT(0).replace(/-/g, '');
    od.zet('backups/thuis_backup_' + kort + '.json', J('artikel;Melk;soort=wekelijks\n'));
    const w = await start(od); await rust(1500);
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'x' }])"); await rust(3000);
    const ups = od.verzoeken.filter((v) => /^PUT .*thuis_backup_/.test(v));
    controle('backup van vandaag bestaat al: geen upload, wel onthouden', ups.length === 0 && (await w.eval("kvGet('backupDag')")) === kort, ups.join(' / '));
    w.close();
  }
  if (deel('5z64 boodschappen: zoekbalk Boodschappen niet na een deelscherm')) {
    const odB = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\naankoop;k1111;naam=Melk;tijd=2026-11-20T10:00\n');
    const wB = await start(odB); await rust(1500); const dB = wB.document;
    dB.getElementById('tab-boodschappen').click(); await slaap(30);
    wB.eval("logOpenen('aankoop')"); await slaap(30); wB.eval('logSluiten()'); await slaap(30);
    controle('Aankopen open en dicht: geen zoekbalk', dB.getElementById('balk-boodschappen').hidden);
    dB.getElementById('tab-doen').click(); await slaap(20);
    controle('Doen: geen zoekbalk van Boodschappen', dB.getElementById('balk-boodschappen').hidden && !dB.getElementById('balk-doen').hidden);
    wB.close();
  }
  if (deel('5z68z artikelen: dubbel getikt op het rondje haalt er één af')) {
    const op = '2026-11-20T10:00';
    const w = await start(onedrive('artikel;Appel;op=' + op + '\nartikel;Brood;op=' + op + '\nartikel;Kaas;op=' + op + '\n')); await rust(300); const d = w.document;
    w.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    const eerste = () => d.querySelector('#lijst .item .rondje');
    eerste().click(); eerste().click(); await slaap(50);
    controle('twee tikken vlak na elkaar: alleen Appel eraf (Brood schoof eronder)', w.eval("artikelen.filter((a) => a.op).map((a) => a.naam).join()") === 'Brood,Kaas',
      w.eval("artikelen.filter((a) => a.op).map((a) => a.naam).join()"));
    await slaap(500); w.eval("tekenArtikelen()"); await slaap(20);
    const rij = [...d.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Brood'); rij.querySelector('.rondje').click(); await slaap(50);
    controle('… een halve seconde later telt een tik weer', w.eval("artikelen.filter((a) => a.op).map((a) => a.naam).join()") === 'Kaas');
    w.close();
  }
  if (deel('5z68 boodschappen: Winkel? en Kies winkel inklapbaar')) {
    const odK = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\nartikel;Brood;ligt=Plus;op=2026-11-20T10:00\nartikel;Batterij;op=2026-11-20T10:00\n');
    const wK = await start(odK); await rust(1500); const dK = wK.document;
    dK.getElementById('tab-boodschappen').click(); await slaap(30);
    const L = dK.getElementById('winkelLijst');
    const zonder = () => L.querySelector('.winkelkaart.zonder'), kaart = () => L.querySelector('.winkelkaart:not(.zonder)');
    const rijen = (k) => k ? k.querySelectorAll('.wrij').length : -1;
    controle('zonder winkel: "Kies winkel" met aantal (2) en een pijl, open; "Winkel?" open met pijl', dK.getElementById('winkelNaam').textContent === 'Kies winkel' && dK.getElementById('winkelHier').textContent === '2' && !dK.getElementById('winkelPijl').hidden && rijen(kaart()) === 2 && rijen(zonder()) === 1 && klapStand(zonder().querySelector('.winkelkop')) === 'true', [dK.getElementById('winkelHier').textContent, rijen(kaart()), rijen(zonder())].join());
    zonder().querySelector('h3').click(); await slaap(20);
    controle('tik op "Winkel?": dicht, aantal blijft, knop wordt "Standaard openklappen"', rijen(zonder()) === 0 && zonder().querySelector('.tal').textContent === '1' && dK.getElementById('klapAlles').getAttribute('aria-label') === 'Standaard openklappen');
    zonder().querySelector('.winkelkop .klappijl').click(); await slaap(20);
    controle('tik op de pijl: weer open (één keer gewisseld)', rijen(zonder()) === 1);
    dK.getElementById('winkelNaam').click(); await slaap(20);
    controle('tik op "Kies winkel": de kaart klapt dicht (geen keuzescherm), aantal blijft', rijen(kaart()) === 0 && !dK.getElementById('keuze') && dK.getElementById('winkelHier').textContent === '2');
    dK.getElementById('winkelKies').click(); await slaap(20);
    controle('winkelicoon: opent de winkelkeuze', !!dK.getElementById('keuze'));
    dK.querySelector('#keuze .kruis').click(); await slaap(20);
    dK.getElementById('klapAlles').click(); await slaap(20);
    controle('knop: terug naar de standaard (alles open)', rijen(kaart()) === 2 && rijen(zonder()) === 1 && dK.getElementById('klapAlles').getAttribute('aria-label') === 'Alles dichtklappen');
    dK.getElementById('klapAlles').click(); await slaap(20);
    controle('knop: alles dicht, ook "Kies winkel" en "Winkel?"', rijen(kaart()) === 0 && rijen(zonder()) === 0);
    dK.getElementById('zoekBood').click(); await slaap(20);
    const t = dK.getElementById('bzTekst'); t.value = 'r'; t.dispatchEvent(new wK.Event('input')); await slaap(20);
    controle('zoeken: alles open (Batterij in "Winkel?", Brood in de kaart)', rijen(zonder()) === 1 && rijen(kaart()) === 1, rijen(zonder()) + '/' + rijen(kaart()));
    dK.getElementById('zoekBood').click(); await slaap(20);
    controle('zoeken klaar: weer dicht zoals het was', rijen(kaart()) === 0 && rijen(zonder()) === 0);
    wK.close();
  }
  if (deel('5z65 app: "Sanne is ook bezig…"')) {
    const odP = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\nartikel;Kaas;ligt=Plus\n');
    const wP = await start(odP, { telNaam: 'Bram' }); await rust(1500); const dP = wP.document;
    odP.serverNu = new Date().toISOString(); odP.zet('thuis_bezig_abcdef12_Sanne.json', '{}'); odP.zet('thuis_bezigdoen_abcdef12_Sanne.json', '{}'); odP.serverNu = null;
    odP.serverNu = new Date(Date.now() - 5 * 60e3).toISOString(); odP.zet('thuis_bezig_oud12345_Piet.json', '{}'); odP.serverNu = null;
    odP.serverNu = new Date().toISOString(); odP.zet('thuis_bezig_laptop99_Bram.json', '{}'); odP.serverNu = null;
    dP.getElementById('tab-boodschappen').click(); await rust(800);
    const regel = dP.getElementById('bezigRegel');
    controle('de ander bezig (< 2 min): "Sanne is ook bezig…"; een oud bestandje telt niet', !regel.hidden && regel.textContent === 'Sanne is ook bezig…', regel.hidden + ' ' + regel.textContent);
    delete odP.bestanden['thuis_bezig_abcdef12_Sanne.json']; wP.eval('bezigKijken("b")'); await rust(400);
    controle('je eigen andere toestel (zelfde naam, laptop) telt niet', regel.hidden, regel.textContent);
    delete odP.bestanden['thuis_bezig_laptop99_Bram.json'];
    odP.serverNu = new Date().toISOString(); odP.zet('thuis_bezig_abcdef12_Sanne.json', '{}'); odP.serverNu = null; wP.eval('bezigKijken("b")'); await rust(400);
    const eigen = () => Object.keys(odP.bestanden).find((n) => /^thuis_bezig_[a-z0-9]+_Bram\.json$/.test(n));
    const eigenDoen = () => Object.keys(odP.bestanden).find((n) => /^thuis_bezigdoen_[a-z0-9]+_Bram\.json$/.test(n));
    const klok = Object.keys(odP.bestanden).find((n) => /^thuis_klok_[a-z0-9]+\.json$/.test(n));
    controle('alleen kijken: niet bezig (geen bezig-bestandje; de servertijd via een eigen leeg klokbestandje)', !eigen() && !eigenDoen() && !!klok && odP.bestanden[klok].tekst === '', Object.keys(odP.bestanden).join());
    wP.eval("handelen([{ actie: 'zet', soort: 'winkel', id: [...model.winkels.keys()][0], velden: { notitie: 'x' } }])"); await rust(500);
    controle('een winkel wijzigen: niet bezig', !eigen() && !eigenDoen());
    wP.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Kaas').id, velden: { notitie: 'jong' } }])"); await rust(500);
    controle('een artikel dat niet op de lijst staat wijzigen: niet bezig', !eigen());
    [...dP.querySelectorAll('#winkelLijst .wrij .vink')][0].click(); await rust(2000);
    controle('afvinken: bezig met de boodschappen ("{}"), niet met Doen', odP.bestanden[eigen()].tekst === '{}' && !eigenDoen());
    wP.eval('bezig.verschil = null; bezigKijken("b")'); await rust(300);
    controle('servertijd opnieuw halen (zoals na een herstart): het bezig-bestandje blijft "{}"', odP.bestanden[eigen()].tekst === '{}');
    wP.eval("handelen(opDeLijst(artikelen.find((a) => a.naam === 'Kaas'), tijdstipTekst(new Date())))"); await rust(300);
    controle('nog een wijziging binnen de minuut: niet meteen schrijven, aan het eind van de minuut', !!wP.eval('bezig.klok.b'));
    wP.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'acb1', velden: { naam: 'Bellen' } }])"); await rust(500);
    controle('een actie: bezig met Doen', !!eigenDoen() && odP.bestanden[eigenDoen()].tekst === '{}');
    dP.getElementById('tab-doen').click(); await rust(800);
    const rd = dP.getElementById('bezigDoen');
    controle('Doen: "Sanne is ook bezig…" (bestandje voor Doen); Boodschappen-regel weg', !rd.hidden && rd.textContent === 'Sanne is ook bezig…' && regel.hidden, rd.hidden + ' ' + rd.textContent);
    dP.getElementById('tab-artikelen').click(); await rust(300);
    controle('weg uit Doen: regel weg; bestandjes nooit verwijderd', rd.hidden && !(odP.gewist || []).length);
    dP.getElementById('tab-instellingen').click(); await slaap(30);
    const veld = dP.getElementById('telNaam');
    controle('Instellingen: naam op deze telefoon', veld.value === 'Bram');
    /* Allebei zonder naam ("ander"): dan niet als "je eigen andere toestel" wegfilteren. */
    wP.eval("bezig.naam = ''; ik = ''"); odP.serverNu = new Date().toISOString(); odP.zet('thuis_bezig_zzz99999_ander.json', '{}'); odP.serverNu = null;
    delete odP.bestanden['thuis_bezig_abcdef12_Sanne.json'];
    dP.getElementById('tab-boodschappen').click(); await rust(800);
    controle('zonder namen: "De ander is ook bezig…" blijft zichtbaar', !regel.hidden && regel.textContent === 'De ander is ook bezig…', regel.hidden + ' ' + regel.textContent);
    wP.eval("for (const k of Object.values(bezig.klok)) clearTimeout(k)");
    wP.close();
  }
  if (deel('5z69 instellingen: lokale backup')) {
    const odL = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\n');
    const wL = await start(odL); await rust(1500); const dL = wL.document;
    /* Downloads vangen: elke <a download>-klik met de inhoud van de blob. */
    const dl = [];
    wL.URL.createObjectURL = (b) => { const u = 'blob:' + dl.length; wL.__blobs = Object.assign(wL.__blobs || {}, { [u]: b }); return u; }; wL.URL.revokeObjectURL = () => {};
    wL.HTMLAnchorElement.prototype.click = function () { dl.push({ naam: this.download, blob: wL.__blobs[this.href] }); };
    /* Een nagebootste map (File System Access). */
    const nep = (naam, toestemming) => { const f = new Map(); return { name: naam, kind: 'directory', f, toestemming,
      queryPermission: async () => toestemming.nu, requestPermission: async () => { toestemming.gevraagd = (toestemming.gevraagd || 0) + 1; return toestemming.nu = toestemming.geef; },
      getFileHandle: async (n) => ({ createWritable: async () => { let buf = ''; return { write: async (t) => { buf += t; }, close: async () => { f.set(n, buf); } }; } }),
      entries: async function* () { for (const n of [...f.keys()]) yield [n, { kind: 'file' }]; }, removeEntry: async (n) => { f.delete(n); } }; };
    const toest = { nu: 'granted', geef: 'granted' };
    const map = nep('Backups', toest);
    /* Ten opzichte van vandaag (datumbestendig): twee eerder vandaag (zelfde week), drie twee maanden terug. */
    const nuL = new Date(), j8 = (d) => d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const vandaagL = j8(nuL), m2 = j8(new Date(nuL.getFullYear(), nuL.getMonth() - 2, 1)).slice(0, 6);
    for (const x of [vandaagL + '_0000', vandaagL + '_0001', m2 + '01_0800', m2 + '02_0800', m2 + '03_0800']) { map.f.set('thuis_lokaal_' + x + '.json', '{}'); map.f.set('thuis_lokaal_' + x + '.csv', ''); }
    map.f.set('eigen.txt', 'x');
    wL.showDirectoryPicker = async () => map;
    dL.getElementById('tab-instellingen').click(); await slaap(30);
    controle('standaard uit: schakelaar in de kop, kaart ingeklapt; bij het starten geen herinnering', dL.getElementById('swLokaal').getAttribute('aria-checked') === 'false' && dL.getElementById('lokaalKaart').hidden && !dL.getElementById('m-lokaal'));
    dL.getElementById('swLokaal').click(); await slaap(30);
    controle('aan: Laatste "Nog niet", map Downloads, Herinneren elke week; Bewaren alleen bij een eigen map', !dL.getElementById('lokaalKaart').hidden && dL.getElementById('lokaalLaatst').textContent === 'Nog niet'
      && dL.querySelector('#lokaalMap span').textContent === 'Downloads' && dL.querySelector('#lokaalHerinner span').textContent === 'Elke week' && dL.getElementById('lokaalBewaarRij').hidden && !dL.getElementById('lokaalMapRij').hidden);
    dL.getElementById('btnLokaal').click(); await slaap(80);
    const csv = dl[1] ? await dl[1].blob.text() : '';
    controle('downloaden (Downloads): .json en .csv met datum en tijd; CSV met namen; Laatste = Vandaag', dl.length === 2 && /^thuis_lokaal_\d{8}_\d{4}\.json$/.test(dl[0].naam) && dl[1].naam === dl[0].naam.replace('.json', '.csv')
      && /\nArtikel;Melk;;eenmalig;Plus;/.test(csv) && dL.getElementById('lokaalLaatst').textContent === 'Vandaag' && /Downloads/.test(dL.getElementById('m-lokaal-klaar').textContent), JSON.stringify(dl.map((x) => x.naam)) + csv.slice(0, 200));
    dL.getElementById('lokaalMap').click(); await slaap(20);
    [...dL.querySelectorAll('#keuze .optie')].find((b) => /Andere map/.test(b.textContent)).click(); await slaap(50);
    controle('eigen map kiezen: naam in de regel, Bewaren zichtbaar (12 maanden)', dL.querySelector('#lokaalMap span').textContent === 'Backups' && !dL.getElementById('lokaalBewaarRij').hidden && dL.querySelector('#lokaalBewaar span').textContent === '12 maanden');
    dl.length = 0;
    dL.getElementById('btnLokaal').click(); await slaap(100);
    const namen = [...map.f.keys()].sort();
    controle('in de map: nieuw json+csv, opgeruimd (deze week 2, twee maanden terug 2), eigen bestanden blijven; niets gedownload', dl.length === 0 && namen.length === 9 && namen.includes('eigen.txt')
      && !namen.some((n) => n.includes(vandaagL + '_0000') || n.includes(m2 + '01_0800')) && /Backups/.test(dL.getElementById('m-lokaal-klaar').textContent), namen.join());
    toest.nu = 'prompt'; toest.geef = 'denied';
    dL.getElementById('btnLokaal').click(); await slaap(100);
    controle('geen toestemming voor de map: gevraagd, dan toch naar Downloads met een melding', toest.gevraagd === 1 && dl.length === 2 && /Geen toegang tot de map/.test(dL.getElementById('m-lokaal-klaar').textContent));
    wL.eval('lokaal.laatst = Date.now() - 9 * 864e5; lokaalHerinneren()'); await slaap(20);
    const h = dL.getElementById('m-lokaal');
    controle('herinnering: oranje, "Lokale backup 9 dagen geleden", Downloaden met aftelbalkje en een kruisje', !!h && /^Lokale backup 9 dagen geleden/.test(h.textContent) && !h.classList.contains('info') && !!h.querySelector('.aftel') && !!h.querySelector('.kruisknop'));
    h.querySelector('.kruisknop').click(); await slaap(20);
    controle('kruisje: weg', !dL.getElementById('m-lokaal'));
    wL.eval('lokaal.laatst = Date.now() - 3 * 864e5; lokaalHerinneren()'); await slaap(20);
    controle('binnen de week: geen herinnering', !dL.getElementById('m-lokaal'));
    wL.eval('lokaal.laatst = 0; lokaalHerinneren()'); await slaap(20);
    controle('nog nooit: "Nog geen lokale backup"', /Nog geen lokale backup/.test(dL.getElementById('m-lokaal').textContent));
    dL.getElementById('swLokaal').click(); await slaap(20);
    controle('uit: kaart dicht, herinnering weg', dL.getElementById('lokaalKaart').hidden && !dL.getElementById('m-lokaal'));
    wL.close();
  }
  if (deel('5z70 artikelen: vegen naar rechts: plus of min')) {
    const odV = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus;op=2026-11-20T10:00\nartikel;Kaas;soort=wekelijks;ligt=Plus\n');
    const wV = await start(odV); await rust(1500); const dV = wV.document;
    wV.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(30);
    const ic = (n) => { const r = [...dV.querySelectorAll('#lijst .item')].find((x) => wV.eval('artikelOpId.get(' + JSON.stringify(x.dataset.id) + ').naam') === n); return r ? wV.veegActies(r).rechtsIc : '?'; };
    controle('Artikelen: naar rechts op een artikel dat op de lijst staat = min, anders plus', ic('Melk') === 'min' && ic('Kaas') === 'plus', ic('Melk') + ic('Kaas'));
    wV.close();
  }
  if (deel('5z71w artikelen: paneel open terwijl de ander het verwijdert (ingrediënt, recept, afdeling)')) {
    const w = await start(onedrive('winkel;Plus;route=Zuivel\nartikel;Melk\n')); await rust(300); const d = w.document;
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'rs001', velden: { naam: 'Soep' } }, { actie: 'ingredient', soort: 'recept', id: 'rs001', ingredient: 'ig001', naam: 'Ui', aantal: '1' }])");
    await slaap(30);
    const k = () => d.getElementById('keuze'), opslaan = () => k().querySelector('.bewerkknoppen .knop').click();
    const wegMelding = () => [...d.querySelectorAll('[id^="m-weg"]')].map((m) => m.textContent).join(' | ');
    /* Ingrediënt: open, de ander haalt het weg, dan Opslaan. */
    w.eval("ingredientBewerken(recepten.find((r) => r.id === 'rs001'), recepten.find((r) => r.id === 'rs001').ingredienten.find((x) => x.id === 'ig001'))"); await slaap(20);
    w.eval("pasAllesToe(model, [{ actie: 'ingredient', soort: 'recept', id: 'rs001', ingredient: 'ig001', weg: true }]); afgeleid()");
    k().querySelector('#bewerkNaam').value = 'Uien'; opslaan(); await slaap(30);
    controle('ingrediënt intussen weg: melding met Terugzetten (niet stil)', !k() && /Uien is intussen verwijderd/.test(wegMelding()), wegMelding());
    [...d.querySelectorAll('[id^="m-weg"] button')].find((b) => b.textContent === 'Terugzetten').click(); await slaap(30);
    controle('… Terugzetten: Uien weer in het recept', w.eval("[...model.recepten.get('rs001').ingredienten.values()].map((x) => x.naam).join()") === 'Uien');
    for (const m of d.querySelectorAll('[id^="m-weg"]')) m.remove();
    /* Recept bewerken: open, de ander verwijdert het recept. */
    w.eval("receptBewerken(recepten.find((r) => r.id === 'rs001'))"); await slaap(20);
    w.eval("pasAllesToe(model, [{ actie: 'weg', soort: 'recept', id: 'rs001' }]); afgeleid()");
    k().querySelector('#bewerkNaam').value = 'Tomatensoep'; opslaan(); await slaap(30);
    controle('recept intussen weg: melding met Terugzetten, met de nieuwe naam', !k() && /Tomatensoep is intussen verwijderd/.test(wegMelding()), wegMelding());
    for (const m of d.querySelectorAll('[id^="m-weg"]')) m.remove();
    /* Afdeling: open, de ander haalt de afdeling weg, dan een nieuwe naam opslaan. */
    w.eval("afdelingBewerken(winkels[0], winkels[0].afdelingen[0])"); await slaap(20);
    w.eval("pasAllesToe(model, [{ actie: 'afdWeg', soort: 'winkel', id: winkels[0].id, afd: winkels[0].afdelingen[0].id }]); afgeleid()");
    k().querySelector('#bewerkNaam').value = 'Koeling'; opslaan(); await slaap(30);
    controle('afdeling intussen weg: melding met Terugzetten (niet stil vervallen)', !k() && /Koeling is intussen verwijderd/.test(wegMelding()), wegMelding());
    [...d.querySelectorAll('[id^="m-weg"] button')].find((b) => b.textContent === 'Terugzetten').click(); await slaap(30);
    controle('… Terugzetten: Koeling weer bij Plus', w.eval('winkels[0].afdelingen.map((a) => a.naam).join()') === 'Koeling', w.eval('winkels[0].afdelingen.map((a) => a.naam).join()'));
    w.close();
  }
  if (deel('5z71 boodschappen: aankoop wijzigen')) {
    const odA = onedrive('winkel;Plus\nwinkel;AH\nartikel;Melk;soort=wekelijks;gekocht=2026-11-20T10:00\nartikel;Kaas;soort=wekelijks\n');
    const wA = await start(odA); await rust(1500); const dA = wA.document;
    wA.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'kz001', naam: 'Melk', tijd: '2026-11-20T10:00', winkel: winkels.find((w) => w.naam === 'Plus').id, onzeker: '1' }])"); await rust(300);
    dA.getElementById('tab-boodschappen').click(); await slaap(30);
    wA.eval("logOpenen('aankoop')"); await slaap(50);
    dA.querySelector('#aankopenScherm .aankooprij[data-id="kz001"]').click(); await slaap(30);
    const k = () => dA.getElementById('keuze');
    controle('aankoop: velden Artikel, Datum, Tijd, Winkel ("Plus?")', k().querySelector('#lzNaam').value === 'Melk' && k().querySelector('#lzDatum').value === '2026-11-20' && k().querySelector('#lzTijd').value === '10:00' && k().querySelector('#lzWinkel span').textContent === 'Plus?');
    k().querySelector('#lzNaam').value = 'Kaas'; k().querySelector('#lzDatum').value = '2026-11-21';
    k().querySelector('#lzWinkel').click(); await slaap(30);
    const opties = () => [...k().querySelectorAll('.optie')].map((o) => o.querySelector('.nm').firstChild.textContent);
    controle('winkel kiezen: Huidig met Plus?, Plus (zeker), Onbekend, dan de andere winkels', opties().slice(0, 3).join() === 'Plus?,Plus,Onbekend' && opties().includes('AH'), opties().join());
    [...k().querySelectorAll('.optie')].find((o) => o.querySelector('.nm').firstChild.textContent === 'AH').click(); await slaap(30);
    controle('na de keuze terug in de aankoop, met de ingevulde velden en AH', !!k() && k().querySelector('#lzNaam').value === 'Kaas' && k().querySelector('#lzDatum').value === '2026-11-21' && k().querySelector('#lzWinkel span').textContent === 'AH');
    k().querySelector('#lzOpslaan').click(); await slaap(50);
    const x = wA.eval("JSON.stringify(recordNaarJson('aankoop', model.aankopen.get('kz001')))"), gm = wA.eval("JSON.stringify(model.artikelen.get(artikelen.find((a) => a.naam === 'Melk').id).gekocht)"), gk = wA.eval("JSON.stringify(model.artikelen.get(artikelen.find((a) => a.naam === 'Kaas').id).gekocht)");
    controle('opslaan: aankoop gewijzigd (zeker, AH); de aankoopdag verhuist van Melk naar Kaas', !k() && /"naam":"Kaas","tijd":"2026-11-21T10:00","winkel":"[a-z0-9]+","gewijzigd":"\d{4}-\d\d-\d\dT\d\d:\d\d"}$/.test(x) && !/onzeker/.test(x) && gm === '[]' && gk === '["2026-11-21T10:00"]', x + ' ' + gm + ' ' + gk);
    dA.querySelector('#aankopenScherm .aankooprij[data-id="kz001"]').click(); await slaap(30);
    k().querySelector('#lzNaam').value = ' '; k().querySelector('#lzOpslaan').click(); await slaap(20);
    const pf = () => k() && k().querySelector('.paneelmeldingen #m-paneelfout');
    controle('lege naam: melding in het paneel (niet achter de waas), paneel blijft open', !!k() && !!pf() && !dA.getElementById('m-fout'));
    k().querySelector('#lzNaam').value = '#zuivel'; k().querySelector('#lzOpslaan').click(); await slaap(20);
    controle('naam met # vooraan: melding in het paneel, niet opgeslagen', !!pf() && /met # beginnen/.test(pf().textContent) && wA.eval("model.aankopen.get('kz001').naam") === 'Kaas');
    k().querySelector('#lzNaam').value = 'Kaas'; k().querySelector('#lzDatum').value = '2999-01-01'; k().querySelector('#lzOpslaan').click(); await slaap(20);
    controle('datum in de toekomst: melding in het paneel, paneel blijft open', !!k() && /toekomst/.test(pf().textContent));
    k().querySelector('#lzNaam').value = 'Gouda'; k().querySelector('#lzDatum').value = '2026-11-21';
    k().querySelector('#lzWinkel').click(); await slaap(30);
    k().querySelector('.kruis').click(); await slaap(30);
    controle('winkelkeuze met het kruisje dicht: terug in de aankoop, ingevulde naam bewaard', !!k() && k().querySelector('#lzNaam').value === 'Gouda');
    k().querySelector('#lzWinkel').click(); await slaap(30);
    wA.history.back(); await slaap(150);
    controle('winkelkeuze met de terugknop dicht: terug in de aankoop, naam bewaard', !!k() && !!k().querySelector('#lzNaam') && k().querySelector('#lzNaam').value === 'Gouda', k() && k().innerHTML.slice(0, 120));
    k().querySelector('.kruis').click(); await slaap(20);
    controle('kruisje met wijzigingen: eerst "Wijzigingen opslaan?"', !!k() && /Wijzigingen opslaan\?/.test(k().textContent));
    [...k().querySelectorAll('button')].find((b) => b.textContent === 'Weggooien').click(); await slaap(20);
    controle('… Weggooien: dicht, niets veranderd', !k() && wA.eval("model.aankopen.get('kz001').naam") === 'Kaas');
    dA.querySelector('#aankopenScherm .aankooprij[data-id="kz001"]').click(); await slaap(30);
    k().querySelector('#lzTijd').value = '16:40'; k().querySelector('#lzOpslaan').click(); await slaap(50);
    controle('alleen de tijd verzet (zelfde dag): het artikel krijgt de nieuwe tijd mee', wA.eval("JSON.stringify(model.artikelen.get(artikelen.find((a) => a.naam === 'Kaas').id).gekocht)") === '["2026-11-21T16:40"]', wA.eval("JSON.stringify(model.artikelen.get(artikelen.find((a) => a.naam === 'Kaas').id).gekocht)"));
    dA.querySelector('#aankopenScherm .aankooprij[data-id="kz001"]').click(); await slaap(30);
    k().querySelector('#lzTijd').value = '11:11'; k().querySelector('.opnknop').click(); await slaap(50);
    controle('Opnieuw met een gewijzigde tijd: eerst opgeslagen, dan weer op de lijst', !k() && wA.eval("model.aankopen.get('kz001').tijd") === '2026-11-21T11:11' &&
      wA.eval("!!artikelen.find((a) => a.naam === 'Kaas').op"), wA.eval("model.aankopen.get('kz001').tijd"));
    wA.close();
  }
  if (deel('5z72 boodschappen: Boodschappen leeg: zoeken en klappen uit')) {
    const odL2 = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus\n');
    const wL2 = await start(odL2); await rust(1500); const dL2 = wL2.document;
    dL2.getElementById('tab-boodschappen').click(); await slaap(30);
    const uit = () => [dL2.getElementById('zoekBood').disabled, wL2.eval('KLAP_ALLES.disabled')].join(); // de winkelkop kan los staan
    const leeg = uit();
    wL2.eval("handelen(opDeLijst(artikelen.find((a) => a.naam === 'Melk'), tijdstipTekst(new Date())))"); await slaap(30);
    controle('niets op de lijst: loep en klapknop uit; iets erop: weer aan', leeg === 'true,true' && uit() === 'false,false', leeg + ' / ' + uit());
    wL2.close();
  }
  if (deel('5z73 doen: acties vastzetten en ster')) {
    const nu = new Date(), dt = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
    const gister = dt(new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() - 1)), volgJaar = String(nu.getFullYear() + 1);
    const odP = onedrive('actie;Belasting;datum=' + gister + '\nactie;APK;datum=' + volgJaar + '\nactie;Kerstkaarten;datum=' + volgJaar + '\nactie;Zomaar\n');
    const wP = await start(odP); await rust(1500); const dP = wP.document;
    dP.getElementById('tab-doen').click(); await slaap(30);
    const id = (n) => wP.eval("acties.find((a) => a.naam === " + JSON.stringify(n) + ").id");
    const namen = () => [...dP.querySelectorAll('#doenLijst .actierij .nm')].map((x) => x.textContent).join(',');
    const koppen = () => [...dP.querySelectorAll('#doenLijst .kopbalk')].map((k) => k.firstChild.textContent).join(',');
    /* Leesvenster: punaise en ster in de kop, meteen */
    wP.veegActies(dP.querySelector('.actierij[data-id="' + id('Kerstkaarten') + '"]')).links(); await slaap(20);
    const k = dP.getElementById('keuze');
    controle('leesvenster: punaise en belangrijk (uitroepteken) in de kop, uit; uit is het uitroepteken grijs (niet paars)',
      (k.querySelector('.kop .merk-ster circle') || { getAttribute: () => '' }).getAttribute('fill') === wP.eval('KL.grijs'));
    controle('leesvenster: punaise en belangrijk (uitroepteken) in de kop, uit', !!k.querySelector('.kop .merk-vast') && k.querySelector('.kop .merk-vast').getAttribute('aria-pressed') === 'false' && !!k.querySelector('.kop .merk-ster') && k.querySelector('.kop .merk-ster').getAttribute('aria-label') === 'Belangrijk' && !!k.querySelector('.kop .merk-ster circle') && !k.querySelector('.kop .merk-ster').innerHTML.includes('C62828') && k.querySelector('.kop .merk-ster').nextElementSibling.classList.contains('kruis'));
    k.querySelector('.merk-vast').focus(); k.querySelector('.merk-vast').click(); await slaap(30);
    controle('punaise: de focus blijft op de knop', dP.activeElement === k.querySelector('.merk-vast'));
    controle('punaise: meteen vastgezet (zonder Opslaan), knop aan, in het bestand gaat het mee', k.querySelector('.merk-vast').getAttribute('aria-pressed') === 'true' && wP.eval("model.acties.get(" + JSON.stringify(id('Kerstkaarten')) + ").vast") === '1');
    k.querySelector('.kruis').click(); await slaap(20);
    controle('lijst: blok Vastgezet bovenaan, niet nog eens eronder (daaronder Acties); punaise rechts', koppen() === 'Vastgezet,Acties' && namen().split(',')[0] === 'Kerstkaarten' && namen().split(',').filter((x) => x === 'Kerstkaarten').length === 1 && dP.querySelector('.actierij[data-id="' + id('Kerstkaarten') + '"] .rijmerk svg').getAttribute('width') === '24', koppen() + ' ' + namen());
    for (const f of ['Nu', 'Ooit', 'Herhalend']) {
      [...dP.querySelectorAll('#doenFilters .filter')].find((b) => b.getAttribute('aria-label').startsWith(f + ',')).click(); await slaap(20);
      controle('vastgezet ook in ' + f, koppen().split(',')[0] === 'Vastgezet' && namen().split(',')[0] === 'Kerstkaarten', koppen() + ' ' + namen());
    }
    [...dP.querySelectorAll('#doenFilters .filter')][0].click(); await slaap(20);
    wP.eval("actieOpenen(" + JSON.stringify(id('APK')) + ")"); await slaap(30);
    const kop = dP.querySelector('#actieScherm .wdkop');
    controle('bewerkscherm: punaise en ster in de kop voor het kruisje', !!kop.querySelector('.merk-vast') && kop.querySelector('.merk-ster').nextElementSibling.id === 'actieDicht');
    kop.querySelector('.merk-ster').click(); await slaap(30);
    controle('ster: meteen (zonder Opslaan), geen vraag bij sluiten', wP.eval("model.acties.get(" + JSON.stringify(id('APK')) + ").ster") === '1' && !wP.eval('bdGewijzigd()'));
    dP.getElementById('actieDicht').click(); await slaap(30);
    wP.eval("actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'vast'); actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'ster')"); await slaap(30);
    controle('Vastgezet: belangrijk eerst; schermlezer hoort "vastgezet, belangrijk"', namen().split(',').slice(0, 2).join() === 'Zomaar,Kerstkaarten' && /, vastgezet, belangrijk/.test(dP.querySelector('.actierij[data-id="' + id('Zomaar') + '"] .tekstknop').textContent), namen());
    wP.eval("actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'vast'); actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'ster')"); await slaap(30);
    [...dP.querySelectorAll('#doenFilters .filter')].find((b) => b.getAttribute('aria-label').startsWith('Later,')).click(); await slaap(20);
    controle('Later: met ster bovenaan in de groep', namen().split(',').slice(1).join() === 'APK', namen());
    [...dP.querySelectorAll('#doenFilters .filter')][0].click(); await slaap(20);
    controle('Alles: te laat, dan belangrijk, dan de rest op alfabet; rood uitroepteken rechts (geen ster)', namen() === 'Kerstkaarten,Belasting,APK,Zomaar' && !!dP.querySelector('.actierij[data-id="' + id('APK') + '"] .rijmerk svg circle') && dP.querySelector('.actierij[data-id="' + id('APK') + '"] .rijmerk').innerHTML.includes('C62828') && !dP.querySelector('.actierij[data-id="' + id('APK') + '"] .rijmerk').innerHTML.includes('E0A458'), namen());
    const zoek = (t, f) => { dP.getElementById('doenTekst').value = t; wP.eval("doen.zoekIn = " + JSON.stringify(f) + "; tekenDoen()"); };
    zoek('kaart', 'nu'); await slaap(20);
    controle('zoeken binnen Nu: vastgezet Kerstkaarten (Later) niet erbij', !/Vastgezet/.test(koppen()) && !/Kerstkaarten/.test(namen()), koppen() + ' ' + namen());
    zoek('kaart', 'later'); await slaap(20);
    controle('zoeken binnen Later: wel in het blok Vastgezet', koppen().split(',')[0] === 'Vastgezet' && namen().split(',')[0] === 'Kerstkaarten', koppen() + ' ' + namen());
    zoek('', ''); await slaap(20);
    wP.eval("actieMerk(" + JSON.stringify(id('Kerstkaarten')) + ", 'vast')"); await slaap(30);
    controle('punaise uit: blok weg, weer in de gewone volgorde', !/Vastgezet/.test(koppen()) && namen() === 'Belasting,APK,Kerstkaarten,Zomaar', koppen() + ' ' + namen());
    await rust(2500);
    controle('in het bestand: ster=1 (gedeeld), vast weg', /^actie;APK;.*ster=1/m.test(R(odP.bestanden['thuis.json'].tekst)) && !/vast=1/.test(R(odP.bestanden['thuis.json'].tekst)), R(odP.bestanden['thuis.json'].tekst));
    wP.eval("actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'vast'); actieMerk(" + JSON.stringify(id('Zomaar')) + ", 'ster')"); await slaap(30);
    wP.eval("actieAfronden(acties.find((a) => a.naam === 'Zomaar'))"); await slaap(1800);
    controle('afronden (niet herhalend): punaise en ster eraf', wP.eval("[model.acties.get(" + JSON.stringify(id('Zomaar')) + ").vast, model.acties.get(" + JSON.stringify(id('Zomaar')) + ").ster, !!model.acties.get(" + JSON.stringify(id('Zomaar')) + ").klaar].join()") === ',,true', wP.eval("JSON.stringify(model.acties.get(" + JSON.stringify(id('Zomaar')) + "))"));
    wP.close();
  }
  if (deel('5z74 sync: 401 van Graph: één keer een nieuw token en opnieuw')) {
    const od4 = onedrive('artikel;Melk;soort=wekelijks\n');
    const w4 = await start(od4); await rust(1500);
    const oauth0 = od4.verzoeken.filter((v) => v.includes('/oauth2/')).length;
    od4.token401 = 1;
    w4.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaz01', velden: { naam: 'Kaas', soort: 'wekelijks' } }])"); await rust(2500);
    controle('401: nieuw token gehaald, de ronde lukt toch (geen foutmelding)', od4.verzoeken.filter((v) => v.includes('/oauth2/')).length === oauth0 + 1 && /Kaas/.test(R(od4.bestanden['thuis.json'].tekst)) && !w4.eval('sync.fout'), w4.eval('sync.fout'));
    od4.token401 = 5;
    w4.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaz02', velden: { naam: 'Brie', soort: 'wekelijks' } }])"); await rust(2500);
    controle('401 blijft: maar één nieuwe poging per verzoek (geen lus)', !!w4.eval('sync.fout'), w4.eval('sync.fout'));
    od4.token401 = 0;
    w4.close();
  }
  if (deel('5z75 app: app-breed: focus terug, herladen, lege backup')) {
    const od5 = onedrive('actie;Bellen\nactie;Mailen\n');
    const w5 = await start(od5); await rust(1500); const d5 = w5.document;
    d5.getElementById('tab-doen').click(); await slaap(30);
    const rij = [...d5.querySelectorAll('#doenLijst .actierij')].find((r) => r.querySelector('.nm').textContent === 'Mailen');
    rij.querySelector('.tekstknop').focus(); rij.querySelector('.tekstknop').click(); await slaap(30);
    d5.getElementById('actieDicht').click(); await slaap(30);
    const f = d5.activeElement, fr = f && f.closest && f.closest('[data-id]');
    controle('bewerkscherm dicht: de focus terug op de regel (niet op body)', !!fr && fr.dataset.id === rij.dataset.id, f && f.tagName);
    w5.eval("actieOpenen(acties.find((a) => a.naam === 'Bellen').id)"); await slaap(30);
    d5.getElementById('actieNaam').value = 'Bellen!'; d5.getElementById('actieNaam').dispatchEvent(new w5.Event('input')); await slaap(10);
    let herladen = 0; w5.eval('herlaadMetWachtendeWorker = () => { window.__herladen = (window.__herladen || 0) + 1; }');
    await w5.eval('herlaadVoorUpdate()'); await slaap(30); herladen = w5.eval('window.__herladen || 0');
    controle('herladen met een gewijzigd bewerkscherm: eerst opslaan of weggooien (niets weg)', herladen === 0 && /Sla eerst je wijziging op/.test((d5.getElementById('m-herladen') || {}).textContent || ''));
    w5.close();
    const od6 = onedrive(null);
    const w6 = await start(od6); await rust(800);
    w6.close();
    const od7 = onedrive('artikel;Melk;soort=wekelijks\n');
    const w7b = await start(od7); await rust(1500);
    od7.zet('thuis.json', '{"versie": "FFFFFFFF-FFFF"}');
    const dl = () => od7.verzoeken.filter((v) => v.startsWith('GET https://download.test/')).length;
    w7b.eval('planSync(0)'); await rust(1500); const n1 = dl();
    w7b.eval('planSync(0)'); await rust(1500); w7b.eval('planSync(0)'); await rust(1500);
    controle('nieuwer of onleesbaar bestand: niet elke ronde opnieuw downloaden; Nu synchroniseren wel', n1 >= 1 && dl() === n1 && (w7b.document.getElementById('btnSyncNu').click(), true), n1 + '/' + dl());
    await rust(1500);
    controle('… na Nu synchroniseren één keer opnieuw', dl() === n1 + 1, n1 + '/' + dl());
    w7b.close();
    const w6b = await start(onedrive(null)); await rust(800);
    w6b.eval('lokaalMaken()'); await slaap(30);
    controle('lokale backup van een lege lijst: niet gemaakt, met melding', /geen backup gemaakt/.test((w6b.document.getElementById('m-lokaal-klaar') || {}).textContent || '') && w6b.eval('lokaal.laatst') === 0);
    w6b.close();
  }
  if (deel('5z76 sync: vragen: nieuwere handelingen, herladen, terugzetten uit bestand, wachten, bezig, Nee')) {
    const odV = onedrive('artikel;Melk;soort=wekelijks\n');
    const wV = await start(odV); await rust(1500); const dV = wV.document;
    wV.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'vol' }]); wachtrij.push({ actie: 'toekomst', soort: 'artikel', id: artikelen[0].id, t: tijdstipTekst(new Date()), hid: 'nieuwer', f: 'fffffff-999' })");
    await rust(3000);
    controle('onbekende handeling (nieuwere versie): blijft in de wachtrij; wat ervoor stond is verstuurd', /notitie=vol/.test(R(odV.bestanden['thuis.json'].tekst)) && wV.eval('wachtrij.length') === 1 && wV.eval('wachtrij[0].actie') === 'toekomst', wV.eval('JSON.stringify(wachtrij)'));
    const mn = dV.getElementById('m-nieuwer');
    controle('… met de melding "1 wijziging wacht op de nieuwste versie" en Werk de app bij', !!mn && /1 wijziging wacht op de nieuwste versie/.test(mn.textContent) && /Werk de app bij/.test(mn.querySelector('.knop').textContent));
    const n1 = odV.verzoeken.length; await slaap(2500);
    controle('… en de app blijft het niet steeds opnieuw proberen', odV.verzoeken.length - n1 <= 2, odV.verzoeken.slice(n1).join(' '));
    await wV.eval('afmelden()'); await slaap(30);
    controle('afmelden met een wachtende nieuwere wijziging: eerst de app bijwerken (eigen tekst)', /wacht een wijziging op de nieuwste versie; werk eerst de app bij\. Anders gaat 1 wijziging verloren bij afmelden\./.test((dV.getElementById('m-afmelden') || {}).textContent || ''), (dV.getElementById('m-afmelden') || {}).textContent);
    wV.eval('wachtrij = []'); wV.close();

    { /* De versie van een handeling (f): een bekende wijziging van een nieuwere versie wacht ook (een veld dat deze versie
         niet kent); een onbekende van een oudere versie vervalt met een melding in plaats van de wachtrij op te houden. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("wachtrij.push({ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'kleur', oud: '', nieuw: 'rood', t: tijdstipTekst(new Date()), hid: 'nw2', f: 'fffffff-999' })");
      w.eval('planSync(0)'); await rust(3000);
      controle('bekende wijziging van een nieuwere versie: wacht (vervalt niet)', w.eval('wachtrij.length') === 1 && !d.getElementById('m-vervallen') && !!d.getElementById('m-nieuwer'),
        w.eval('JSON.stringify(wachtrij)'));
      w.eval("wachtrij = [{ actie: 'hoeveelOud', soort: 'artikel', id: artikelen[0].id, t: tijdstipTekst(new Date()), hid: 'od1', wat: 'Melk' }]");
      w.eval('planSync(0)'); await rust(3000);
      controle('onbekende wijziging van een oudere versie: vervalt met een melding, de wachtrij is weer leeg', w.eval('wachtrij.length') === 0 &&
        /oudere versie van de app: Melk/.test((d.getElementById('m-ouder') || {}).textContent || '') && !d.getElementById('m-nieuwer'), w.eval('JSON.stringify(wachtrij)'));
      controle('een nieuwe wijziging draagt de versie (f)', w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'x' }]); wachtrij[wachtrij.length - 1].f") === w.eval('FORMAAT'));
      w.close();
    }
    { /* Een al bijgewerkt venster schreef een nieuwer formaat in de opslag: dit venster houdt zijn lijst en herlaadt. */
      const od = onedrive('artikel;Melk;soort=wekelijks;op=2026-11-14T06:00\n'); const w = await start(od); await rust(1500);
      w.eval('herlaadMetWachtendeWorker = () => { window.__h = (window.__h || 0) + 1; }');
      await w.eval("kvSet('kopie', { tekst: JSON.stringify({ versie: 'fffffff-999', artikelen: {} }), formaat: 'fffffff-999', eTag: 'n' }).then(() => kvSet('stand', 'ander'))");
      await w.eval('standNagaan()'); await slaap(30);
      controle('nieuwer formaat van een ander venster: de lijst blijft staan en het venster herlaadt', namenInLijst(w).join() === 'Melk' && w.eval('window.__h') === 1,
        namenInLijst(w).join() + ' ' + w.eval('window.__h'));
      w.close();
    }

    const odH = onedrive('actie;Bellen\n');
    const wH = await start(odH); await rust(1500); const dH = wH.document;
    wH.eval('herlaadMetWachtendeWorker = () => { window.__herladen = (window.__herladen || 0) + 1; }');
    wH.eval("actieOpenen(acties[0].id)"); await slaap(30);
    dH.getElementById('actieNaam').value = 'Bellen!'; dH.getElementById('actieNaam').dispatchEvent(new wH.Event('input')); await slaap(10);
    await wH.eval('herlaadVoorUpdate({ anderVenster: true })'); await slaap(30);
    const mh = dH.getElementById('m-herladen');
    controle('ander venster werkte bij, hier een gewijzigd bewerkscherm: niet herladen, melding met Herladen', !wH.eval('window.__herladen') && !!mh && /ander venster/.test(mh.textContent) && !!mh.querySelector('.knop'));
    dH.getElementById('actieDicht').click(); await slaap(20);
    const vraag = dH.getElementById('keuze'); if (vraag) [...vraag.querySelectorAll('.knop')][0].click(); await slaap(20);
    await wH.eval('herlaadVoorUpdate({ anderVenster: true })'); await rust(1500);
    controle('… zonder wijzigingen: herlaadt mee', wH.eval('window.__herladen') === 1);
    wH.close();

    const odT = onedrive('artikel;Melk;soort=wekelijks\n');
    const wT = await start(odT); await rust(1500); const dT = wT.document;
    controle('lokale backup: knop Uit bestand terugzetten', !!dT.getElementById('btnLokaalTerug') && dT.getElementById('lokaalBestand').accept === '.json,application/json');
    wT.eval('window.__tekst = ' + JSON.stringify(J('artikel;Thee\nartikel;Koffie\nactie;Bellen\n')));
    wT.eval("lokaalTerugVragen('thuis_lokaal_20261128_2010.json', 0, window.__tekst)"); await slaap(30);
    const kt = dT.getElementById('keuze');
    controle('terugzetten uit bestand: eerst datum, tijd en wat erin staat', !!kt && /28 nov 20:10 · 2 artikelen, 1 actie\. De huidige lijst wordt eerst bewaard\./.test(zj(kt.textContent)), kt && kt.textContent);
    [...kt.querySelectorAll('.bewerkknoppen .knop')].pop().click(); await rust(2500);
    controle('… na bevestigen: teruggezet, de huidige stand bewaard, met Ongedaan maken', wT.eval("artikelen.map((a) => a.naam).sort().join()") === 'Koffie,Thee' && !!odT.bestanden[wT.eval('VOOR_TERUGZETTEN')] && /Ongedaan maken/.test((dT.querySelector('[id^="m-teruggezet-"]') || {}).textContent || ''), wT.eval("artikelen.map((a) => a.naam).join()"));
    wT.eval("lokaalTerugVragen('iets.json', 0, 'geen backup')"); await slaap(20);
    controle('geen leesbare backup: melding, niets gevraagd', /geen leesbare backup/.test(dT.getElementById('m-terug').textContent) && !dT.getElementById('keuze'));
    wT.close();

    const odB = onedrive('artikel;Melk;soort=wekelijks\n');
    const wB = await start(odB); await rust(1500);
    odB.netwerkFout = 3;
    wB.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'a' }])"); await rust(2500);
    controle('mislukt: daarna wachten (10 s), niet meteen weer', wB.eval('sync.mislukt') >= 1 && wB.eval('wachtNaFout()') > 5000, wB.eval('sync.mislukt') + ' ' + wB.eval('wachtNaFout()'));
    const n2 = odB.verzoeken.length; wB.eval('planSync(0)'); await slaap(400);
    controle('… een gewone ronde wacht ook', odB.verzoeken.length === n2, odB.verzoeken.slice(n2).join(' '));
    wB.document.dispatchEvent(new wB.Event('visibilitychange')); await slaap(1000);
    controle('… terug in de app: meteen', odB.verzoeken.length > n2, odB.verzoeken.slice(n2).join(' '));
    odB.netwerkFout = 0;
    wB.document.getElementById('btnSyncNu').click(); await rust(2500);
    controle('… Nu synchroniseren: meteen, en gelukt (wachten weer op nul)', /notitie=a/.test(R(odB.bestanden['thuis.json'].tekst)) && wB.eval('sync.mislukt') === 0, R(odB.bestanden['thuis.json'].tekst));
    wB.eval('sync.mislukt = 2; sync.mislukOp = Date.now()');
    controle('… tweede keer mislukt: 30 s', wB.eval('wachtNaFout()') > 25000 && wB.eval('wachtNaFout()') <= 30000);
    wB.eval('sync.mislukt = 9; sync.mislukOp = Date.now()');
    controle('… hooguit 5 minuten', wB.eval('wachtNaFout()') > 290000 && wB.eval('wachtNaFout()') <= 300000);
    wB.eval('sync.mislukt = 0'); wB.close();

    const odZ = onedrive('artikel;Melk;soort=wekelijks\n');
    odZ.zet('thuis_bezig_abc123_Anna.json', '{}'); odZ.zet('thuis_bezigdoen_abc123_Anna.json', '{}'); odZ.zet('thuis_klok_abc123.json', '');
    const wZ = await start(odZ, { telNaam: 'Anna', telId: 'abc123' }); await rust(1500); const dZ = wZ.document;
    dZ.getElementById('telNaam').value = 'Bea'; dZ.getElementById('telNaam').dispatchEvent(new wZ.Event('change')); await slaap(200);
    controle('andere naam: de eigen oude bezig-bestandjes weg, het klokbestandje blijft', !odZ.bestanden['thuis_bezig_abc123_Anna.json'] && !odZ.bestanden['thuis_bezigdoen_abc123_Anna.json'] && !!odZ.bestanden['thuis_klok_abc123.json'], Object.keys(odZ.bestanden).join());
    await wZ.eval('afmelden()'); await slaap(200);
    controle('afmelden: ook het klokbestandje weg', !odZ.bestanden['thuis_klok_abc123.json'], Object.keys(odZ.bestanden).join());
    wZ.close();

    const odN = onedrive('actie;Bellen;datum=2026-W50;herhaal=week\n');
    const wN = await start(odN); await rust(1500); const dN = wN.document;
    wN.eval("actieOpenen(acties[0].id)"); await slaap(30);
    const kn = [...dN.querySelectorAll('#herhaalSoort button')];
    controle('Herhalen: groen (zoals het filter Herhaal), geen Nee meer, wat niet kan uit', kn.length === 5 && !kn.some((x) => /Nee/.test(x.textContent)) && /stroke="#2F7D32"/.test(kn[1].innerHTML) && kn[1].disabled && !kn[0].disabled && kn[0].getAttribute('aria-pressed') === 'true' && dN.getElementById('herhaalAan').getAttribute('aria-checked') === 'true', kn.map((x) => x.textContent + x.disabled).join());
    wN.close();
  }
  if (deel('5z77 app: notitie: datum en tag')) {
    const odR = onedrive('winkel;Plus;notitie=open zondag\nartikel;Melk;soort=wekelijks;notitie=#zuivel\nactie;Bellen;notitie=nummer\n');
    const wR = await start(odR); await rust(1500); const dR = wR.document;
    const knop = (doel, n) => doel.querySelector('.notknop[aria-label="' + n + '"]');
    wR.eval("actieOpenen(acties[0].id)"); await slaap(30);
    const va = dR.getElementById('actieNotitie'), as = dR.getElementById('actieScherm');
    controle('actie: rechts naast Notitie de knoppen Datum bovenaan en Tag (zoals Doen)', [...as.querySelectorAll('.notknop')].map((b) => b.getAttribute('aria-label')).join() === 'Datum bovenaan,Tag' && va.previousElementSibling.classList.contains('notkop'));
    knop(as, 'Tag').click(); await slaap(20);
    controle('tag: een # op een nieuwe laatste regel, cursor erachter', va.value === 'nummer\n#' && dR.activeElement === va && va.selectionStart === va.value.length, JSON.stringify(va.value) + ' ' + va.selectionStart);
    knop(as, 'Tag').click(); await slaap(20);
    controle('nog eens tag: geen tweede #', va.value === 'nummer\n#', JSON.stringify(va.value));
    va.value = 'nummer\n\n'; wR.eval("regelErbij(document.getElementById('actieNotitie'), 'tag')");
    controle('tag na lege regels: die vallen weg', va.value === 'nummer\n#', JSON.stringify(va.value));
    va.value = ''; wR.eval("regelErbij(document.getElementById('actieNotitie'), 'tag')");
    controle('tag in een lege notitie: alleen #', va.value === '#', JSON.stringify(va.value));
    va.value = 'nummer'; va.dispatchEvent(new wR.Event('input', { bubbles: true })); knop(as, 'Tag').click(); await slaap(20);
    dR.getElementById('actieDicht').click(); await slaap(20);
    const vraag = dR.getElementById('keuze') ? dR.getElementById('keuze').getAttribute('aria-label') : 'geen';
    controle('alleen een tik op Tag (een losse #) is geen wijziging: sluiten zonder "Wijzigingen opslaan?"', vraag !== 'Wijzigingen opslaan?', vraag);
    { const k = dR.getElementById('keuze'); if (k) [...k.querySelectorAll('.knop')][0].click(); } await slaap(20);
    wR.close();
  }
  if (deel('5z78 instellingen: offline terugzetten uit bestand')) {
    const BACKUP = J('artikel;Thee;soort=wekelijks\n');
    for (const keuze of ['Terugzetten', 'Niet terugzetten']) {
      const odO = onedrive('artikel;Melk;soort=wekelijks\n');
      const wO = await start(odO); await rust(1500); const dO = wO.document;
      let online = false; Object.defineProperty(wO.navigator, 'onLine', { get: () => online, configurable: true });
      wO.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen[0].id, veld: 'notitie', oud: '', nieuw: 'vol' }])"); await slaap(50);
      wO.eval('window.__b = ' + JSON.stringify(BACKUP));
      wO.eval("lokaalTerugVragen('thuis_lokaal_20261128_2010.json', 0, window.__b)"); await slaap(30);
      const k = dO.getElementById('keuze');
      if (keuze === 'Terugzetten') {
        const pt = k && k.querySelector('.paneeltekst'), bk = k && k.querySelector('.bewerkknoppen');
        controle('oranje bevestiging zoals Doen: alleen de knop oranje (de tekst gewoon), knoppen 6/16 px', !!pt && !pt.className.includes('waarschuw') &&
          bk.style.padding === '6px 16px 16px', [pt && pt.className, bk && bk.style.padding].join());
      }
      if (keuze === 'Terugzetten') controle('offline: oranje bevestiging met de gevolgen en wat vervalt', !!k && /Je bent offline/.test(k.textContent) && /1 wijziging die nog niet verstuurd is, vervalt\./.test(k.textContent) && !!k.querySelector('.knop.oranje'), k && k.textContent);
      k.querySelector('.knop.oranje').click(); await slaap(50);
      if (keuze === 'Terugzetten') controle('offline teruggezet: de backup in beeld, de wachtrij leeg, de kopie (OneDrive) ongewijzigd, melding', wO.eval("artikelen.map((a) => a.naam).join()") === 'Thee' && wO.eval('wachtrij.length') === 0 && /Melk/.test(wO.eval('kopie.tekst')) && !!dO.getElementById('m-terugklaar') && !!(await wO.eval("kvGet('terugWacht')")));
      wO.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(50);
      online = true; wO.eval('planSync(0, true)'); await rust(2500);
      const v = dO.getElementById('m-terugwacht');
      if (keuze === 'Terugzetten') controle('weer online: eerst de vraag, nog niets geschreven', !!v && /terugzetten in OneDrive\? Het bestand is sindsdien niet gewijzigd\./.test(v.textContent) && /Melk/.test(R(odO.bestanden['thuis.json'].tekst)) && !/Koffie|Thee/.test(R(odO.bestanden['thuis.json'].tekst)), v && v.textContent);
      [...v.querySelectorAll('.knop')].find((b) => b.textContent === keuze).click(); await rust(3000);
      const t = R(odO.bestanden['thuis.json'].tekst);
      if (keuze === 'Terugzetten') controle('Terugzetten: de backup in OneDrive met wat je daarna deed (Koffie); de stand ervoor bewaard; Ongedaan maken', /Thee/.test(t) && /Koffie/.test(t) && !/Melk/.test(t) && !!odO.bestanden['thuis_voor_terugzetten.json'] && !!dO.querySelector('[id^="m-teruggezet-"]') && !(await wO.eval("kvGet('terugWacht')")) && !dO.getElementById('m-terugwacht'), t);
      else controle('Niet terugzetten: de stand van OneDrive met wat je daarna deed (Koffie); geen backup', /Melk/.test(t) && /Koffie/.test(t) && !/Thee/.test(t) && wO.eval("artikelen.map((a) => a.naam).sort().join()") === 'Koffie,Melk' && !dO.getElementById('m-terugwacht'), t);
      wO.close();
    }
    { /* Terugzetten mislukt (geen verbinding meer): de backup blijft wachten en de vraag komt terug. */
      const odF = onedrive('artikel;Melk;soort=wekelijks\n');
      const wF = await start(odF); await rust(1500); const dF = wF.document;
      let on = false; Object.defineProperty(wF.navigator, 'onLine', { get: () => on, configurable: true });
      wF.eval('window.__b = ' + JSON.stringify(BACKUP)); wF.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      dF.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(50);
      on = true; wF.eval('planSync(0, true)'); await rust(2500);
      odF.netwerkFout = 99;
      [...dF.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(2500);
      controle('terugzetten mislukt: de backup blijft wachten (ook in de opslag), niets kwijt', !!(await wF.eval("kvGet('terugWacht')")) && wF.eval("artikelen.map((a) => a.naam).join()") === 'Thee' && /Melk/.test(R(odF.bestanden['thuis.json'].tekst)));
      odF.netwerkFout = 0; wF.close();
    }
    { /* Twee vensters: het ene zet offline terug, het andere ziet de backup en de vraag; kiest het eerste,
         dan zet het tweede niet nog eens terug. */
      const odT = onedrive('artikel;Melk;soort=wekelijks\n');
      const fakeIdb = require('fake-indexeddb'); const gedeeld = new fakeIdb.IDBFactory();
      const w1 = await start(odT, undefined, gedeeld); await rust(1500); const w2 = await start(odT, undefined, gedeeld); await rust(1500);
      let on = false; for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
      w1.eval('window.__b = ' + JSON.stringify(BACKUP)); w1.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      w1.document.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
      on = true; w2.eval('planSync(0, true)'); await rust(2500);
      controle('tweede venster: de backup in beeld en de vraag', w2.eval("artikelen.map((a) => a.naam).join()") === 'Thee' && !!w2.document.getElementById('m-terugwacht'), w2.eval("artikelen.map((a) => a.naam).join()"));
      w1.eval('planSync(0, true)'); await rust(2500);
      [...w1.document.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(3000);
      w1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await rust(3000);
      [...w2.document.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(3000);
      const t = R(odT.bestanden['thuis.json'].tekst);
      controle('tweede venster kiest ook Terugzetten: niet nog eens (Koffie van het eerste blijft)', /Koffie/.test(t) && /Thee/.test(t) && !w2.document.getElementById('m-terugwacht'), t);
      w1.close(); w2.close();
    }
    const odG = onedrive('artikel;Melk;soort=wekelijks\n');
    const wG = await start(odG); await rust(1500); const dG = wG.document;
    let on = false; Object.defineProperty(wG.navigator, 'onLine', { get: () => on, configurable: true });
    wG.eval('window.__b = ' + JSON.stringify(BACKUP)); wG.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
    dG.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(50);
    { const j = JSON.parse(odG.bestanden['thuis.json'].tekst); j.artikelen.kaa01 = { naam: 'Kaas', soort: 'eenmalig' }; odG.zet('thuis.json', JSON.stringify(j)); }
    on = true; wG.eval('planSync(0, true)'); await rust(2500);
    controle('intussen gewijzigd (de ander): dat staat in de vraag', /intussen gewijzigd, mogelijk ook door de ander/.test((dG.getElementById('m-terugwacht') || {}).textContent || ''));
    wG.close();
  }
  if (deel('5z79 doen: volgorde bij bewerken')) {
    const odE = onedrive('winkel;Plus\nartikel;Melk;soort=wekelijks;ligt=Plus\nactie;Bellen;datum=2026-W50\n');
    const wE = await start(odE); await rust(1500); const dE = wE.document;
    const volg = (doel, ids) => [...dE.getElementById(doel).children].map((c) => ids.find((id) => c.querySelector('#' + id) || c.id === id) || '').filter(Boolean).join();
    const A = ['soortLabel', 'artikelNaam', 'artikelNotitie', 'plekken', 'artikelLink', 'gekochtRegel'], C = ['actieNaam', 'actieNotitie', 'wanneerLabel', 'herhaalVeld', 'actieLink'];
    wE.eval("artikelOpenen(artikelen[0].id)"); await slaap(30);
    controle('artikel: Soort, Naam, Notitie, Te koop bij, Link, Gekocht', volg('artikelScherm', A) === 'soortLabel,artikelNaam,artikelNotitie,plekken,artikelLink,gekochtRegel', volg('artikelScherm', A));
    controle('het label Soort niet zichtbaar, wel voor de schermlezer', dE.getElementById('soortLabel').classList.contains('vh') && dE.querySelector('#artikelScherm .soorten').getAttribute('aria-labelledby') === 'soortLabel');
    dE.getElementById('artikelDicht').click(); await slaap(20);
    wE.eval("actieOpenen(acties[0].id)"); await slaap(30);
    controle('actie: Naam, Notitie, Wanneer, Herhalen, Link', volg('actieScherm', C) === 'actieNaam,actieNotitie,wanneerLabel,herhaalVeld,actieLink', volg('actieScherm', C));
    dE.getElementById('actieDicht').click(); await slaap(20);
    dE.getElementById('tab-instellingen').click(); await slaap(30);
    controle('geen instelling Experimenteel', !dE.getElementById('swVolgorde') && !/Experimenteel/.test(dE.getElementById('scherm-instellingen').textContent));
    wE.close();
  }
  if (deel('5z80 doen: Volgende week vanaf')) {
    /* De zondag van volgende week: zonder instelling Later, met "vanaf maandag" altijd Nu (elke dag is ≥ maandag). */
    const z = new Date(); z.setDate(z.getDate() + (7 - z.getDay()) % 7 + 7);
    const vw = z.getFullYear() + '-' + String(z.getMonth() + 1).padStart(2, '0') + '-' + String(z.getDate()).padStart(2, '0');
    const odV = onedrive('actie;Volgende week;datum=' + vw + '\n');
    const wV = await start(odV); await rust(1500); const dV = wV.document;
    const inNu = () => wV.eval("inDoenFilter(acties[0].datum, 'nu', datumTekst(new Date()), '', volgendeWeekVanaf)");
    dV.getElementById('tab-instellingen').click(); await slaap(30);
    const knop = dV.getElementById('volgendeWeek');
    controle('Instellingen, blok Doen: "Volgende week vanaf" met n.v.t.; de zondag van volgende week niet in Nu', dV.getElementById('volgendeWeekLabel').textContent === 'Volgende week vanaf' && knop.textContent.trim() === 'n.v.t.' && !inNu());
    knop.click(); await slaap(30);
    [...dV.getElementById('keuze').querySelectorAll('.optie')].find((o) => /Maandag/.test(o.textContent)).click(); await slaap(30);
    await rust(500);
    dV.getElementById('tab-doen').click(); await slaap(30);
    wV.eval("doen.filter = 'nu'; tekenDoen()"); await slaap(30);
    const kop = [...dV.querySelectorAll('#doenLijst .kopbalk')].map((k) => k.firstChild.textContent).join();
    controle('kop van Nu: "Nu", ook met Volgende week vanaf', kop === 'Nu', kop);
    controle('Maandag: de zondag van volgende week staat in Nu; bewaard op deze telefoon, niet in het bestand', knop.textContent.trim() === 'Maandag' && inNu() && (await wV.eval("kvGet('volgendeWeek')")) === 1 && !/volgendeWeek/.test(odV.bestanden['thuis.json'].tekst), knop.textContent + ' ' + inNu());
    wV.close();
  }
  if (deel('5z81a sync: wachtrij, backup, terugzetten en botsingen')) {
    const BACKUP = J('artikel;Thee;soort=wekelijks\n');
    const fakeIdb = require('fake-indexeddb');
    { /* Herladen in een ander venster overschrijft de wachtrij niet. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
      const w1 = await start(od, undefined, g); await rust(1500); const w2 = await start(od, undefined, g); await rust(1500);
      for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => false, configurable: true });
      w1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(100);
      w2.eval('herlaadMetWachtendeWorker = () => { window.__h = 1; }');
      await w2.eval('herlaadVoorUpdate({ anderVenster: true })'); await slaap(100);
      controle('herladen in het andere venster: de wachtrij (Koffie) blijft in de opslag', (await w1.eval("kvLees('wachtrij')")).some((h) => h.id === 'kof01') && w2.eval('window.__h') === 1);
      w1.close(); w2.close();
    }
    { /* Na een ronde op kenmerk weghalen, niet op aantal. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500);
      const r = w.eval("(() => { const oud = [{ hid: 'a1' }, { hid: 'a2' }]; wachtrij = [{ hid: 'n1' }]; rondeKlaar({ alias: new Map(), opgelost: [], resultaten: [] }, new Set(['a1', 'a2'])); return wachtrij.map((h) => h.hid).join(); })()");
      controle('wachtrij veranderd tijdens de ronde: alleen het verstuurde weg', r === 'n1', r);
      w.eval('wachtrij = []'); w.close();
    }
    { /* Een tweede venster neemt de offline backup over als het in beeld komt (standNagaan). */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
      const w1 = await start(od, undefined, g); await rust(1500); const w2 = await start(od, undefined, g); await rust(1500);
      for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => false, configurable: true });
      w1.eval('window.__b = ' + JSON.stringify(BACKUP)); w1.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      w1.document.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(100);
      await w2.eval('standNagaan()'); await slaap(30);
      controle('tweede venster in beeld: de offline backup ook daar', w2.eval("artikelen.map((a) => a.naam).join()") === 'Thee', w2.eval("artikelen.map((a) => a.naam).join()"));
      w1.close(); w2.close();
    }
    { /* geen thuis.json meer: de backup wordt het bestand; het wolkje is niet meer offline. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
      w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
      w.eval("sync.offline = true; tekenWolk()");
      delete od.bestanden['thuis.json'];
      on = true; w.eval('planSync(0, true)'); await rust(2500);
      const v = d.getElementById('m-terugwacht');
      controle('geen bestand: de vraag zegt dat; het wolkje niet meer offline', !!v && /als nieuwe lijst in OneDrive zetten\? Er staat nog geen thuis\.json/.test(v.textContent) && !w.eval('sync.offline'), v && v.textContent);
      [...v.querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(3000);
      controle('daarna staat de backup als thuis.json in OneDrive', !!od.bestanden['thuis.json'] && /Thee/.test(R(od.bestanden['thuis.json'].tekst)) && !d.getElementById('m-terugwacht'));
      w.close();
    }
    { /* Na de vraag gewijzigd (de ander): bij de tik eerst opnieuw vragen, niet overschrijven. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
      w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
      on = true; w.eval('planSync(0, true)'); await rust(2500);
      controle('eerst "niet gewijzigd"', /sindsdien niet gewijzigd/.test(d.getElementById('m-terugwacht').textContent));
      { const j = JSON.parse(od.bestanden['thuis.json'].tekst); j.artikelen.kaa01 = { naam: 'Kaas', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(j)); }
      [...d.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(2500);
      controle('intussen gewijzigd: niet teruggezet, de vraag opnieuw met "intussen gewijzigd"', /Kaas/.test(R(od.bestanden['thuis.json'].tekst)) && !/Thee/.test(R(od.bestanden['thuis.json'].tekst)) && /intussen gewijzigd/.test(d.getElementById('m-terugwacht').textContent));
      w.close();
    }
    { /* wachtende nieuwere wijziging: eerst bijwerken; niet gekoppeld: eigen tekst. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      Object.defineProperty(w.navigator, 'onLine', { get: () => false, configurable: true });
      w.eval("wachtrij.push({ actie: 'toekomst', soort: 'artikel', id: 'x', hid: 'nw1', f: 'fffffff-999' })");
      w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      controle('offline met een wachtende nieuwere wijziging: eerst de app bijwerken, geen bevestiging', !d.getElementById('keuze') && /werk eerst de app bij/.test(d.getElementById('m-terug').textContent));
      w.eval('wachtrij = []'); w.close();
      const w2 = await start(onedrive(null)); await rust(800); const d2 = w2.document;
      await w2.eval("kvDel('map').then(() => toonStatus())"); await slaap(50);
      w2.eval('window.__b = ' + JSON.stringify(BACKUP)); w2.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      controle('online maar niet gekoppeld: "nog niet gekoppeld", niet "offline"', !!d2.getElementById('keuze') && /nog niet gekoppeld/.test(d2.getElementById('keuze').textContent) && !/Je bent offline/.test(d2.getElementById('keuze').textContent), d2.getElementById('keuze') && d2.getElementById('keuze').textContent);
      w2.close();
    }
    { /* Een directe ronde schuift niet op door een gewone planning tijdens de wachttijd. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500);
      const r = w.eval("(() => { sync.mislukt = 4; sync.mislukOp = Date.now(); planSync(5000, true); const t1 = sync.klokTot; planSync(0); const t2 = sync.klokTot; sync.mislukt = 0; planSync(0, true); return t2 - t1; })()");
      controle('gewone planning na een directe: de directe blijft staan', r === 0, r);
      await rust(2000); w.close();
    }
    { /* Ongedaan maken na offline terugzetten: latere wijzigingen opnieuw toepassen op de oude stand. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
      w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
      w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(50);
      on = true; w.eval('planSync(0, true)'); await rust(2500);
      [...d.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(3000);
      const na = R(od.bestanden['thuis.json'].tekst);
      controle('na terugzetten: backup plus Koffie in OneDrive', /Thee/.test(na) && /Koffie/.test(na) && !/Melk/.test(na), na);
      const m = [...d.querySelectorAll('[id^="m-teruggezet-"]')].pop();
      [...m.querySelectorAll('.knop')].find((b) => b.textContent === 'Ongedaan maken').click(); await rust(3500);
      const terug = R(od.bestanden['thuis.json'].tekst);
      controle('Ongedaan maken: oude stand met Koffie erbij, zonder Thee', /Melk/.test(terug) && /Koffie/.test(terug) && !/Thee/.test(terug) && (terug.match(/Koffie/g) || []).length === 1, terug);
      w.close();
    }
    { /* een wachtende backup: waarschuwen bij afmelden, een andere map en leeg beginnen. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const echtB2 = od.fetch;
      od.fetch = async (u, i) => (u.includes('/shares/') ? { ok: true, status: 200, json: async () => ({ id: 'MAP2', name: 'thuis2', folder: {}, parentReference: { driveId: 'D2' } }) } : echtB2(u, i));
      const w = await start(od); await rust(1500); const d = w.document;
      Object.defineProperty(w.navigator, 'onLine', { get: () => false, configurable: true });
      w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
      d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
      await w.eval('afmelden()'); await slaap(30);
      const ma = d.getElementById('m-afmelden');
      controle('afmelden met een wachtende backup: eerst de waarschuwing, nog aangemeld', !!ma && /teruggezette backup .*vervalt bij afmelden/.test(ma.textContent) && !!w.eval('terugWacht'), ma && ma.textContent);
      [...ma.querySelectorAll('.knop')].find((b) => b.textContent === 'Annuleren').click(); await slaap(20);
      d.getElementById('deellink').value = 'https://1drv.ms/f/s!nieuw'; await w.eval('mapKoppelen()'); await slaap(30);
      const mk = d.getElementById('m-koppelen');
      controle('andere map met een wachtende backup: eerst de waarschuwing', !!mk && /vervalt bij koppelen/.test(mk.textContent) && !!w.eval('terugWacht'), mk && mk.textContent);
      [...mk.querySelectorAll('.knop')].find((b) => b.textContent === 'Annuleren').click(); await slaap(20);
      w.eval('leegBeginnenVraag()'); await slaap(30);
      controle('leeg beginnen noemt de wachtende backup', /teruggezette backup .*vervalt\./.test(d.getElementById('keuze').textContent), d.getElementById('keuze').textContent);
      d.getElementById('keuze').querySelector('.kruis') && d.getElementById('keuze').querySelector('.kruis').click(); await slaap(20);
      await w.eval('afmelden()'); await slaap(30);
      [...d.getElementById('m-afmelden').querySelectorAll('.knop')].find((b) => b.textContent === 'Toch afmelden').click(); await rust(1500);
      controle('Toch afmelden: backup en meldingen weg', !w.eval('terugWacht') && !d.getElementById('m-terugklaar') && !(await w.eval("kvLees('terugWacht')")));
      w.close();
    }
    { /* Terugzetten zonder antwoord: nakijken; staat de backup er, dan gelukt. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      od.verliesAntwoord = true;
      w.eval('window.__b = ' + JSON.stringify(BACKUP));
      const r = await w.eval('terugzetten(window.__b, true)'); await slaap(50);
      controle('verloren antwoord: nagekeken, gelukt; geen foutmelding; de kopie is de backup', r === true && /Thee/.test(R(od.bestanden['thuis.json'].tekst)) && !d.getElementById('m-terug') && w.eval('kopie.eTag') === od.bestanden['thuis.json'].eTag, d.getElementById('m-terug') && d.getElementById('m-terug').textContent);
      od.netwerkFout = 2;
      const r2 = await w.eval("terugzetten(" + JSON.stringify(J('artikel;Kaas;soort=wekelijks\n')) + ", false)"); await slaap(50);
      controle('geen verbinding: gewoon "niet gelukt"', r2 === false && /niet gelukt/.test(d.getElementById('m-terug').textContent), d.getElementById('m-terug') && d.getElementById('m-terug').textContent);
      od.netwerkFout = 0; await rust(1500); w.close();
    }
  {
    const BACKUP = J('artikel;Thee;soort=wekelijks\n');
    const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
    let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
    w.eval('window.__b = ' + JSON.stringify(BACKUP)); w.eval("lokaalTerugVragen('x.json', 0, window.__b)"); await slaap(30);
    d.getElementById('keuze').querySelector('.knop.oranje').click(); await slaap(80);
    delete od.bestanden['thuis.json'];
    on = true; w.eval('planSync(0, true)'); await rust(2500);
    // Na het maken van thuis.json meteen weer offline (zwak bereik)
    const origFetch = od.fetch; let gemaakt = false;
    od.fetch = async (url, init) => { const r = await origFetch(url, init); if (/thuis\.json:\/content\?@microsoft\.graph\.conflictBehavior=fail/.test(url) && init && init.method === 'PUT') { gemaakt = true; on = false; } return r; };
    [...d.getElementById('m-terugwacht').querySelectorAll('.knop')].find((b) => b.textContent === 'Terugzetten').click(); await rust(3000);
    controle('na als nieuwe lijst terugzetten: de lijst blijft in beeld als de verbinding wegvalt (ook na herstart: kopie bewaard)', w.eval("artikelen.map((a) => a.naam).join()") === 'Thee' && !!(await w.eval("kvLees('kopie')")));
    w.close();
  }
  {
    const od = onedrive('artikel;Melk;soort=wekelijks\nartikel;Kaas;soort=wekelijks\n'); const w = await start(od); await rust(1500);
    const ids = w.eval("artikelen.map((a) => a.id)");
    w.eval("meldResultaten([" + ids.map((id, i) => "{ status: 'botsing', h: { actie: 'zet', soort: 'artikel', id: '" + id + "', veld: 'notitie', oud: '', nieuw: 'mijn" + i + "' }, vorige: 'ander" + i + "' }").join(',') + "])");
    await slaap(300);
    const log = await w.eval("kvLees('logboek')");
    controle('twee botsingen in één ronde: beide in het logboek', (log || []).filter((x) => /intussen ook gewijzigd/.test(x)).length === 2);
    w.close();
  }
    { /* Een afgebroken download (status 200, half bestand) is een netwerkfout, geen "beschadigd". */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      { const j = JSON.parse(od.bestanden['thuis.json'].tekst); j.artikelen.kaa01 = { naam: 'Kaas', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(j)); }
      od.afgebroken = true; w.eval('planSync(0, true)'); await rust(2000);
      const mb = d.getElementById('m-bestand');
      controle('afgebroken download: geen melding "beschadigd", niet onthouden als onleesbaar', !mb && !w.eval('onleesbaar.eTag'), mb && mb.textContent);
      w.eval('sync.mislukt = 0; planSync(0, true)'); await rust(2500);
      controle('afgebroken download: de volgende ronde haalt het hele bestand (Kaas in beeld)', w.eval("artikelen.some((a) => a.naam === 'Kaas')"));
      w.close();
    }
  }
  if (deel('5z81b sync: twee vensters tegelijk')) {
    const fakeIdb = require('fake-indexeddb');
    { /* Twee zichtbare vensters, beide een wijziging: samenvoegen, niets kwijt en niets dubbel. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
      const w1 = await start(od, undefined, g); await rust(1500); const w2 = await start(od, undefined, g); await rust(1500);
      let on = false;
      for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
      w1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(150);
      w2.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'the01', velden: { naam: 'Thee', soort: 'wekelijks' } }])"); await slaap(150);
      const q = (await w1.eval("kvLees('wachtrij')")).map((h) => h.id).join();
      controle('twee zichtbare vensters offline: beide wijzigingen in de opgeslagen wachtrij', q === 'kof01,the01', q);
      controle('het tweede venster toont ook Koffie', w2.eval("artikelen.map((a) => a.naam).sort().join()") === 'Koffie,Melk,Thee', w2.eval("artikelen.map((a) => a.naam).sort().join()"));
      /* Venster 1 verstuurt alles; daarna wijzigt venster 2 weer: wat venster 1 verstuurde, gaat niet nog eens. */
      on = true; w1.eval('planSync(0, true)'); await rust(2500);
      const puts = od.puts;
      controle('venster 1 verstuurde beide', /Koffie/.test(R(od.bestanden['thuis.json'].tekst)) && /Thee/.test(R(od.bestanden['thuis.json'].tekst)) && !(await w1.eval("kvLees('wachtrij')")).length);
      on = false;
      w2.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'sui01', velden: { naam: 'Suiker', soort: 'wekelijks' } }])"); await slaap(150);
      const q2 = (await w2.eval("kvLees('wachtrij')")).map((h) => h.id).join();
      controle('daarna in venster 2: alleen de nieuwe wijziging wacht (niets dubbel)', q2 === 'sui01' && w2.eval("wachtrij.map((h) => h.id).join()") === 'sui01', q2 + ' / ' + w2.eval("wachtrij.map((h) => h.id).join()"));
      controle('venster 2 toont alles (de kopie van venster 1 overgenomen)', w2.eval("artikelen.map((a) => a.naam).sort().join()") === 'Koffie,Melk,Suiker,Thee', w2.eval("artikelen.map((a) => a.naam).sort().join()"));
      on = true; w2.eval('planSync(0, true)'); await rust(2500);
      const t = R(od.bestanden['thuis.json'].tekst);
      controle('in OneDrive alles precies één keer', ['Koffie', 'Thee', 'Suiker', 'Melk'].every((n) => (t.match(new RegExp('artikel;' + n + ';', 'g')) || []).length === 1) && od.puts > puts, t);
      w1.close(); w2.close();
    }
    { /* Twee snelle tikken achter elkaar terwijl een ander venster iets opsloeg: geen van beide kwijt. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
      const w1 = await start(od, undefined, g); await rust(1500); const w2 = await start(od, undefined, g); await rust(1500);
      for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => false, configurable: true });
      w1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(150);
      w2.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'a1', velden: { naam: 'A1', soort: 'wekelijks' } }]); handelen([{ actie: 'nieuw', soort: 'artikel', id: 'a2', velden: { naam: 'A2', soort: 'wekelijks' } }])"); await slaap(200);
      const q = (await w2.eval("kvLees('wachtrij')")).map((h) => h.id).join(), m = w2.eval("wachtrij.map((h) => h.id).join()");
      controle('snelle tikken: opslag en geheugen gelijk, alle drie', q === 'kof01,a1,a2' && m === q, q + ' / ' + m);
      w1.close(); w2.close();
    }
    /* Tweede venster stuurt al verstuurde handelingen niet opnieuw. */
  {
    const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
    const w1 = await start(od, undefined, g); await rust(1500); const w2 = await start(od, undefined, g); await rust(1500);
    let on = false;
    for (const w of [w1, w2]) Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
    w1.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kof01', velden: { naam: 'Koffie', soort: 'wekelijks' } }])"); await slaap(150);
    w2.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'the01', velden: { naam: 'Thee', soort: 'wekelijks' } }])"); await slaap(150);
    w2.eval('clearTimeout(sync.klok); sync.klok = 0; window.__gepland = false'); on = true; w1.eval('planSync(0, true)'); await rust(2500);
    // de andere telefoon verwijdert Koffie
    { const j = JSON.parse(od.bestanden['thuis.json'].tekst); delete j.artikelen.kof01; od.zet('thuis.json', JSON.stringify(j)); }
    w2.eval('planSync(0, true)'); await rust(2500);
    const t = R(od.bestanden['thuis.json'].tekst);
    controle('tweede venster: wat het eerste al verstuurde, gaat niet opnieuw (Koffie blijft weg)', !/Koffie/.test(t), t);
    w1.close(); w2.close();
  }
    {
  /* P-D: venster B sluit een ronde af (naRondeOpslaan) terwijl venster A precies dan tikt. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const g = new fakeIdb.IDBFactory();
      const wA = await start(od, undefined, g); await rust(1500); const wB = await start(od, undefined, g); await rust(1500);
      // haak in B: vlak vóór het opslaan van de kopie (na de standcontrole) tikt A iets en wacht tot A het heeft opgeslagen
      wB.__haak = async () => { wA.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'wekelijks' } }])"); await slaap(100); };
      wB.eval("{ const b = kvNaRonde; kvNaRonde = async function () { if (window.__haak) { const h = window.__haak; window.__haak = null; await h(); } return b.apply(this, arguments); }; }");
      wB.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'the01', velden: { naam: 'Thee', soort: 'wekelijks' } }])");
      await rust(4000); await slaap(300);
      const opgeslagen = (await wA.eval("kvLees('wachtrij')")).map((h) => h.id).join();
      // A tikt nog iets (samenvoegend opslaan) en synchroniseert
      wA.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'bro01', velden: { naam: 'Brood', soort: 'wekelijks' } }])"); await rust(4000);
      controle('twee vensters: een tik in A precies tijdens het afronden van een ronde in B gaat niet verloren (Kaas in OneDrive)', /artikel;Kaas;/.test(R(od.bestanden['thuis.json'].tekst)), R(od.bestanden['thuis.json'].tekst));
      wA.close(); wB.close();
    }
  }
  if (deel('5z81c app: weergave en bewerken, diverse randgevallen')) {
    { /* Bewerkpaneel (recept; een winkel heeft geen notitieknoppen): Tag werkt ook daar. */
      const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'soe01', velden: { naam: 'Soep' } }])"); await slaap(30);
      w.eval("receptBewerken(recepten[0])"); await slaap(30);
      const k = d.getElementById('keuze'); k.querySelector('.notknop[aria-label="Tag"]').click(); await slaap(20);
      controle('bewerkpaneel van een recept: Tag zet een # in de notitie', d.getElementById('bewerkNotitie').value === '#', d.getElementById('bewerkNotitie').value);
      w.close();
    }
    { /* Winkel? en Afdeling?: Huidig is "Winkel?" (niet de winkel bovenaan); grijs als kop en als keuze. */
      const od = onedrive('winkel;Jumbo;route=Zuivel\nwinkel;Plus\nartikel;Chia zaad;op=2026-11-29T10:00\nartikel;Yoghurt;ligt=Jumbo;op=2026-11-29T10:00\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("boodschappenStand.id = winkels.find((x) => x.naam === 'Jumbo').id"); w.eval("bijWinkel(artikelen.find((a) => a.naam === 'Chia zaad'))"); await slaap(30);
      const k = d.getElementById('keuze'); const act = k.querySelector('.optie.actief');
      controle('Winkel?: Huidig is "Winkel?" (grijs), niet de gekozen winkel', !!act && act.textContent === 'Winkel?' && act.classList.contains('onbekend') && !/Jumbo/.test(d.getElementById('keuze').querySelector('.optie.actief').textContent), act && act.textContent);
      act.click(); await slaap(50);
      controle('Winkel?: kiezen = zo laten (geen wijziging)', !w.eval('wachtrij.length'));
      w.eval("bijWinkel(artikelen.find((a) => a.naam === 'Chia zaad'))"); await slaap(30);
      [...d.getElementById('keuze').querySelectorAll('.optie')].find((b) => b.textContent === 'Plus').click(); await slaap(50);
      controle('Winkel?: een winkel kiezen legt hem vast', w.eval("artikelen.find((a) => a.naam === 'Chia zaad').plekken.some((p) => winkelOpId.get(p.winkel).naam === 'Plus')"));
      w.eval("waarLigtDit(artikelen.find((a) => a.naam === 'Yoghurt'), winkels.find((x) => x.naam === 'Jumbo'))"); await slaap(30);
      const a2 = d.getElementById('keuze').querySelector('.optie.actief');
      controle('Afdeling?: bovenaan "Afdeling?" grijs en actief', !!a2 && a2.textContent === 'Afdeling?' && a2.classList.contains('onbekend'), a2 && a2.textContent);
      d.getElementById('keuze').querySelector('.kruis').click(); await slaap(30);
      w.close();
    }
    { /* Zonder :has: elke rij met een mveld heeft de klasse metmveld; het winkeldetail metsub. */
      const od = onedrive('winkel;Plus\n'); const w = await start(od); await rust(1500); const d = w.document;
      const rijen = [...d.querySelectorAll('.rij > .mveld')].map((m) => m.parentNode);
      controle('metmveld op elke rij met een keuzeveld', rijen.length >= 9 && rijen.every((r) => r.classList.contains('metmveld')), rijen.length);
      w.close();
    }
    { /* Aankoop uit de afgerond verwijderen: ook de aankoopdag bij het artikel weg. */
      const od = onedrive('winkel;Plus\nartikel;Bessen;ligt=Plus;op=2026-11-20T10:00\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("afvinken(artikelen.find((a) => a.naam === 'Bessen'))"); await rust(2000);
      const voor = w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length");
      const ak = w.eval("[...model.aankopen.values()].find((k) => k.naam === 'Bessen').id");
      w.eval("logRegelWegMetOngedaan('aankoop', '" + ak + "')"); await rust(500);
      const na = w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length");
      controle('aankoop verwijderd: ook de aankoopdag bij het artikel weg', voor === 1 && na === 0, voor + ' -> ' + na);
      [...d.querySelectorAll('.melding button')].find((b) => b.textContent === 'Ongedaan maken').click(); await rust(500);
      controle('Ongedaan maken: aankoop en aankoopdag terug', w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length") === 1 && w.eval("[...model.aankopen.values()].some((k) => k.naam === 'Bessen')"));
      /* Twee aankopen dezelfde dag (de ander kocht het ook): één weg, de dag blijft. */
      const tijd = w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht[0]");
      w.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'ak2', naam: 'Bessen', tijd: '" + tijd + "' }])"); await slaap(50);
      w.eval("logRegelWegMetOngedaan('aankoop', 'ak2')"); await slaap(50);
      controle('twee aankopen die dag: één weg, de dag blijft', w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length") === 1);
      w.close();
    }
    { /* Gekocht in Artikel bewerken: inklapbaar, alle dagen, weghalen bij Opslaan (dag en aankopen). */
      const od = onedrive('winkel;Plus\nartikel;Bessen;ligt=Plus;gekocht=2026-11-20T10:00|2026-11-27T10:00|2026-11-28T09:00\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'akb1', naam: 'Bessen', tijd: '2026-11-27T10:00', winkel: winkels[0].id }])"); await slaap(50);
      const id = w.eval("artikelen.find((a) => a.naam === 'Bessen').id");
      w.eval("artikelOpenen('" + id + "')"); await slaap(30);
      const kop = d.querySelector('#gekochtBlok .kopbalk');
      controle('Gekocht: dicht, met het aantal dagen', !!kop && /3/.test(kop.textContent) && !d.querySelector('#gekochtBlok .gekochtdag'), kop && kop.textContent);
      kop.click(); await slaap(20);
      const rijen = () => [...d.querySelectorAll('#gekochtBlok .gekochtdag')].map((r) => r.querySelector('.dg').textContent + '|' + r.querySelector('.sub').textContent);
      { /* Woorden zoals het aankooppaneel; weekdag bovenaan. */
        w.eval("handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'akb2', naam: 'Bessen', tijd: '2026-11-20T10:00' }, { actie: 'aankoop', soort: 'aankoop', id: 'akb3', naam: 'Bessen', tijd: '2026-11-28T09:00', winkel: 'weg99', onzeker: '1' }])"); await slaap(30);
        w.eval("artikelBewerk.oud = artikelOpId.get(artikelBewerk.id); tekenGekocht()"); await slaap(20);
        const t = rijen().join();
        controle('Gekocht: "Onbekend" zonder winkel, "Verwijderde winkel?" bij een verwijderde (onzekere) winkel', /vr 20 nov\|Onbekend/.test(zj(t)) && /za 28 nov\|Verwijderde winkel\?/.test(zj(t)), t);
        controle('Gekocht: bovenaan met weekdag', /^Laatst gekocht za 28 nov$/.test(zj(d.querySelector('#gekochtRegel .pasblok').textContent)), d.querySelector('#gekochtRegel .pasblok').textContent);
        w.eval("handelen([{ actie: 'weg', soort: 'aankoop', id: 'akb2' }, { actie: 'weg', soort: 'aankoop', id: 'akb3' }]); artikelBewerk.oud = artikelOpId.get(artikelBewerk.id); tekenGekocht()"); await slaap(30);
      }
      controle('Gekocht open: alle dagen, nieuwste eerst; winkel of "niet in Aankopen" op een eigen regel', zj(rijen().join()) === 'za 28 nov|niet in Aankopen,vr 27 nov|Plus,vr 20 nov|niet in Aankopen', rijen().join());
      d.querySelectorAll('#gekochtBlok .prulknop')[0].click(); await slaap(20);
      d.querySelectorAll('#gekochtBlok .prulknop')[0].click(); await slaap(20);
      controle('weghalen: meteen uit de lijst, laatst gekocht schuift mee; nog niets opgeslagen', zj(rijen().join()) === 'vr 20 nov|niet in Aankopen' && /20 nov/.test(d.getElementById('gekochtRegel').textContent) && w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length") === 3, rijen().join());
      d.getElementById('artikelDicht').click(); await slaap(30);
      controle('sluiten na weghalen: eerst de vraag "Wijzigingen opslaan?"', !!d.getElementById('keuze') && d.getElementById('keuze').getAttribute('aria-label') === 'Wijzigingen opslaan?', d.getElementById('keuze') && d.getElementById('keuze').getAttribute('aria-label'));
      w.eval('artikelOpslaan()'); await slaap(50);
      controle('opslaan: de dagen weg bij het artikel, en de aankoop van 27 nov ook uit Aankopen', w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.join()") === '2026-11-20T10:00' && !w.eval("[...model.aankopen.values()].some((k) => k.naam === 'Bessen')"), w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.join()"));
      { const m = [...d.querySelectorAll('[id^="m-weg-"]')].pop();
        controle('na opslaan: melding "2 aankoopdagen van Bessen weggehaald." met Ongedaan maken', !!m && /2 aankoopdagen van Bessen weggehaald\./.test(m.textContent), m && m.textContent);
        [...m.querySelectorAll('.knop')].find((b) => b.textContent === 'Ongedaan maken').click(); await slaap(50);
        controle('Ongedaan maken: dagen en aankoop terug (zelfde aankoop)', w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.length") === 3 && w.eval("model.aankopen.has('akb1') && !!model.aankopen.get('akb1').winkel"), w.eval("artikelen.find((a) => a.naam === 'Bessen').gekocht.join()")); }
      w.close();
    }
    { /* Suggesties aan/uit (per telefoon, standaard aan). */
      const dg = (n) => { const x = new Date(); x.setDate(x.getDate() - n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0') + 'T10:00'; };
      const od = onedrive('artikel;Bessen;gekocht=' + [21, 14, 7].map(dg).join('|') + '\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("toonScherm('artikelen')"); await slaap(50);
      controle('Suggesties: standaard aan, blok zichtbaar', w.eval('weergave.suggesties') === true && !!d.getElementById('suggesties'));
      d.getElementById('swSuggesties').click(); await slaap(50);
      controle('Suggesties uit: blok weg, schakelaar uit, bewaard per telefoon (niet in het bestand)', !d.getElementById('suggesties') && d.getElementById('swSuggesties').getAttribute('aria-checked') === 'false' && (await w.eval("kvLees('weergave')")).suggesties === false && !/suggest/i.test(R(od.bestanden['thuis.json'].tekst)));
      d.getElementById('swSuggesties').click(); await slaap(50);
      controle('Suggesties weer aan: blok terug', !!d.getElementById('suggesties'));
      w.close();
    }
    { /* Icoon voor de naam in de kop: winkel, afdeling, artikel (volgt de soort) en actie. */
      const od = onedrive('winkel;Plus;route=Zuivel\nartikel;Melk;ligt=Plus:Zuivel\nactie;Bellen\n'); const w = await start(od); await rust(1500); const d = w.document;
      const ic = (sel) => { const k = d.querySelector(sel + ' .wdkop .kopicoon svg'); return k ? k.getAttribute('stroke') + ':' + (k.nextElementSibling ? 1 : 0) : '-'; };
      w.eval("toonScherm('winkels'); winkelOpenen(winkels[0].id)"); await slaap(30);
      const k1 = d.querySelector('#winkelDetail .wdkop'), r1 = !!k1.querySelector('.terug + .kopicoon + h2.kort');
      w.eval("afdelingOpenen(winkels[0].afdelingen[0].id)"); await slaap(30);
      const r2 = !!d.querySelector('#winkelDetail .wdkop .terug + .kopicoon + h2.metsub');
      controle('kop: winkel en afdeling met icoon direct na de terugpijl', r1 && r2);
      { /* Tik op het icoon: hele naam (klasse vol), blijft na opnieuw tekenen; nog een tik: ingekort; andere afdeling: ingekort. */
        const kop = () => d.querySelector('#winkelDetail .wdkop'), knop = () => kop().querySelector('button.kopicoon');
        knop().click(); await slaap(10);
        const a1 = kop().classList.contains('vol') && knop().getAttribute('aria-expanded') === 'true';
        w.eval('tekenWinkels()'); await slaap(20);
        const a2 = kop().classList.contains('vol');
        knop().click(); await slaap(10);
        const a3 = !kop().classList.contains('vol') && knop().getAttribute('aria-label') === 'Hele naam tonen';
        knop().click(); w.eval("afdelingDicht(true)"); await slaap(20);
        const a4 = !kop().classList.contains('vol');
        controle('kop: tik op het icoon klapt de naam open en dicht; blijft open bij opnieuw tekenen; terug = ingekort', a1 && a2 && a3 && a4, [a1, a2, a3, a4].join());
        kop().querySelector('h2').click(); await slaap(10);
        const b1 = kop().classList.contains('vol');
        kop().querySelector('h2').click(); await slaap(10);
        controle('kop: ook een tik op de naam klapt open en dicht', b1 && !kop().classList.contains('vol'));
      }
      w.eval("toonScherm('artikelen'); artikelOpenen(artikelen[0].id)"); await slaap(30);
      const s1 = d.querySelector('#artikelKopIcoon svg').getAttribute('stroke');
      [...d.querySelectorAll('#artikelScherm .soorten button')][1].click(); await slaap(20);
      const s2 = d.querySelector('#artikelKopIcoon svg').getAttribute('stroke');
      controle('kop artikel: icoon van de soort, volgt een andere keuze', s1 === '#8E33A6' && s2 === '#1D3FAF', s1 + ' ' + s2);
      d.getElementById('artikelDicht').click(); await slaap(20); const kz = d.getElementById('keuze'); if (kz) [...kz.querySelectorAll('.knop')].find((x) => /weg|Niet/i.test(x.textContent)) && [...kz.querySelectorAll('.knop')].find((x) => /weg|Niet/i.test(x.textContent)).click(); await slaap(20);
      w.eval("toonScherm('doen'); actieOpenen(acties[0].id)"); await slaap(30);
      controle('kop actie: groen klembord', d.querySelector('#actieScherm .wdkop .kopicoon svg').getAttribute('stroke') === '#1F6F43');
      w.close();
    }
  {
    const od = onedrive('winkel;Plus\nartikel;Bessen;ligt=Plus;op=2026-11-29T10:00\n'); const w = await start(od); await rust(1500);
    w.eval("boodschappenStand.id = winkels[0].id; afvinken(artikelen.find((a) => a.naam === 'Bessen'))"); await rust(2500);
    const ak = w.eval("[...model.aankopen.values()].find((k) => k.naam === 'Bessen').id");
    const gisteren = w.eval("verschuif(datumTekst(new Date()), -1, 'dag')");
    w.eval("logOpslaan('aankoop', '" + ak + "', { naam: 'Bessen', datum: '" + gisteren + "', tijd: '09:00', winkel: winkels[0].id, onzeker: '' })"); await rust(2000);
    w.eval("terugOpLijst(artikelen.find((a) => a.naam === 'Bessen').id)"); await rust(2500);
    const g = w.eval("JSON.stringify(artikelen.find((a) => a.naam === 'Bessen').gekocht)"), n = w.eval("model.aankopen.size");
    controle('terugtikken na verzetten van de aankoop: geen aankoopdag zonder aankoop', !(n === 0 && g !== '[]'));
    w.close();
  }
    { /* Winkel zonder afdelingen hergebruikt regels bij typen; wijzigt een artikel, dan een nieuwe regel. */
      const od = onedrive('winkel;Gamma\nartikel;Schroeven;ligt=Gamma\nartikel;Spijkers;ligt=Gamma\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("toonScherm('winkels'); winkelOpenen(winkels[0].id)"); await slaap(30);
      const rij = () => [...d.querySelectorAll('#winkelDetail .item')].find((x) => naamVanRij(x) === 'Schroeven');
      const r1 = rij(); const vak = d.getElementById('winkelsTekst');
      vak.value = 'sch'; vak.dispatchEvent(new w.Event('input')); await slaap(20);
      const r2 = rij();
      w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Schroeven').id, veld: 'notitie', oud: '', nieuw: 'kruiskop' }])"); await slaap(30);
      const r3 = rij();
      controle('winkel zonder afdelingen: typen hergebruikt de regel; na een wijziging een nieuwe regel met de notitie', !!r1 && r1 === r2 && r3 !== r2 && /kruiskop/.test(r3.textContent));
      w.close();
    }
    { /* Receptkop met pannetje, ingekort, open te klappen via icoon en naam. */
      const od = onedrive('artikel;Melk\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'rec01', velden: { naam: 'Lasagne van oma met extra veel kaas en spinazie uit de oven' } }])"); await slaap(30);
      w.eval("toonScherm('artikelen'); scherm.filter = 'K'; tekenArtikelen(); receptOpenen('rec01')"); await slaap(30);
      const kop = () => d.querySelector('#receptBlok .wdkop');
      const a1 = !!kop().querySelector('.terug + button.kopicoon + h2.kort') && kop().querySelector('.kopicoon svg').getAttribute('stroke') === '#B0452A';
      kop().querySelector('button.kopicoon').click(); await slaap(10); const a2 = kop().classList.contains('vol');
      kop().querySelector('h2').click(); await slaap(10); const a3 = !kop().classList.contains('vol');
      controle('receptkop: pannetje na de terugpijl, naam ingekort, tik op icoon of naam klapt open en dicht', a1 && a2 && a3, [a1, a2, a3].join());
      w.close();
    }
    { /* Stempel met een letter in het datumdeel (30 nov 2026 = 135290A): nieuwer dan 1352909-…; ook van venster tot venster. */
      const od = onedrive('artikel;Melk\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("document.getElementById('app-version-stamp').textContent = 'Versie 1352909-00C'; updateBarShown = false; toonUpdateBalk = () => { window.__balk = 1; }; cachedVersionStamp = async () => '135290A-001'");
      await w.eval('checkAppUpdate()'); await slaap(20);
      const a1 = w.eval('window.__balk') === 1 && w.eval('currentVersionStamp()') === '1352909-00C';
      w.eval("window.__balk = 0; document.getElementById('app-version-stamp').textContent = 'Versie 135290A-001'; cachedVersionStamp = async () => '1352909-FFF'");
      await w.eval('checkAppUpdate()'); await slaap(20);
      controle('versiestempel met letter (135290A): geldt als nieuwer dan 1352909-…, en niet andersom', a1 && !w.eval('window.__balk'));
      w.close();
    }
    { /* Alleen eigen caches (thuis-v…), zoals de service worker: een cache van een app met dezelfde stam telt niet. */
      const w = await start(onedrive('artikel;Melk\n')); await rust(800);
      w.eval(`window.caches = { keys: async () => ['thuis-v5', 'thuis-extra-v9'], open: async (n) => ({ match: async () => ({
        text: async () => '<div class="stempel" id="app-version-stamp">Versie ' + (n === 'thuis-v5' ? '1352901-001' : '1352999-001') + '</div>' }) }) }`);
      const st = await w.eval('cachedVersionStamp()');
      controle('bewaarde versie: alleen uit eigen caches (thuis-v…), niet uit thuis-extra', st === '1352901-001', String(st));
      w.close();
    }
    { /* Korte namen in het regeltje: Wk →, Wk 52, dec, Kw. 4, ⟳ Wk/Mnd/Kw./½ jr/Jr; icoon en woord bij elkaar. */
      const od = onedrive('artikel;Melk\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval(`(() => { const v = datumTekst(new Date()), wk = weekVan(v);
        const L = [['A', verschuif(wk, 1, 'week'), 'week'], ['B', verschuif(wk, 3, 'week'), ''], ['C', v.slice(0, 7), 'maand'], ['D', v.slice(0, 4) + '-K4', 'kwartaal'], ['E', String(+v.slice(0, 4) + 1), 'jaar']];
        handelen(L.map(([n, dt, h], i) => ({ actie: 'nieuw', soort: 'actie', id: 'kn' + i, velden: Object.assign({ naam: n, datum: dt }, h ? { herhaal: h } : {}) }))); })()`); await slaap(30);
      d.getElementById('tab-doen').click(); w.eval("doen.filter = 'alles'; tekenDoen()"); await slaap(30);
      const wn = (n) => { const r = [...d.querySelectorAll('#doenLijst .actierij')].find((x) => x.querySelector('.nm').textContent === n); return r ? r.querySelector('.wanneer').textContent.replace(/\s+/g, ' ').trim() : ''; };
      const t = ['A', 'B', 'C', 'D', 'E'].map(wn).join('|');
      controle('regeltje: Wk → (…), Wk N (…), maand kort, Kw. N, korte herhaling', /^Wk → \(.+\) · Wk\|Wk \d+ \(.+\)\|[a-z]{3} · Mnd\|Kw\. 4 · Kw\.\|\d{4} · Jr$/.test(t) && !!d.querySelector('#doenLijst .wanneer .herh svg'), t);
      w.close();
    }
    { /* Afdeling? in Winkels inklapbaar: standaard open, dicht blijft dicht (ook in een andere winkel), bij zoeken open. */
      const od = onedrive('winkel;Plus;route=Zuivel\nwinkel;AH;route=Brood\nartikel;Kaarsen;ligt=Plus\nartikel;Zeep;ligt=AH\n'); const w = await start(od); await rust(1500); const d = w.document;
      w.eval("toonScherm('winkels'); winkelOpenen(winkels.find((x) => x.naam === 'Plus').id)"); await slaap(30);
      const blok = () => d.getElementById('zonderAfd');
      const a1 = !!blok().querySelector('.item');
      blok().querySelector('.klapkop').firstElementChild.click(); await slaap(30);
      const a2 = !!blok() && !blok().querySelector('.item') && blok().querySelector('.tal').textContent === '1';
      w.eval("winkelSluiten(); winkelOpenen(winkels.find((x) => x.naam === 'AH').id)"); await slaap(30);
      const a3 = !!blok() && !blok().querySelector('.item');
      const vak = d.getElementById('winkelsTekst'); vak.value = 'ze'; vak.dispatchEvent(new w.Event('input')); await slaap(30);
      const a4 = !!blok() && !!blok().querySelector('.item');
      controle('Afdeling? in Winkels: open, dicht (aantal blijft), dicht ook in een andere winkel, bij zoeken open', a1 && a2 && a3 && a4, [a1, a2, a3, a4].join());
      w.close();
    }
    { /* Lijstregel van een halfjaarlijkse actie: "half jaar", niet "halfjaar". */
      const od = onedrive('actie;APK;datum=2026-12-01;herhaal=halfjaar\n'); const w = await start(od); await rust(1500); const d = w.document;
      d.getElementById('tab-doen').click(); await slaap(50);
      const t = (d.getElementById('doenLijst') || d.body).textContent.replace(/\s+/g, ' ');
      controle('lijst: herhaling elk half jaar heet kort "½ jr"', /½ jr/.test(t) && !/halfjaar/.test(t), t.slice(0, 300));
      w.close();
    }
  }
  if (deel('5z66 sync: stil opnieuw aanmelden')) {
    const odS = onedrive('artikel;Melk;op=2026-11-20T10:00\n');
    const oud = { access: 'a', accessTot: Date.now() + 3600e3, refresh: 'r', aangemeldOp: Date.now() - 21 * 3600e3, naam: 'Testspeler Een', naamOp: Date.now() };
    const idb1 = new (require('fake-indexeddb').IDBFactory)();
    const w1 = await start(odS, { auth: oud }, idb1); await slaap(400);
    const p1 = await w1.eval("kvGet('pkce')");
    controle('aanmelden: aanmelding ouder dan 20 uur: bij het starten stil naar Microsoft (prompt=none)', !!p1 && p1.stil === true, JSON.stringify(p1));
    w1.close();
    const w1b = await start(odS, { auth: oud }, idb1); await slaap(400);
    const p1b = await w1b.eval("kvGet('pkce')");
    controle('aanmelden: net geprobeerd (omleiding kwam niet terug): niet meteen opnieuw', !!p1b && p1b.state === p1.state, JSON.stringify(p1b));
    w1b.close();
    odS.microsoftWeg = true;
    const w1c = await start(odS, { auth: oud, stilGeprobeerd: 0 }); await slaap(400);
    controle('aanmelden: Microsoft niet bereikbaar (wifi met inlogpagina): blijft in de app, en onthoudt de poging (niet bij elke start weer wachten)',
      !(await w1c.eval("kvGet('pkce')")) && !!(await w1c.eval("kvGet('stilGeprobeerd')")));
    w1c.close(); odS.microsoftWeg = false;
    const w2 = await start(odS, { auth: oud, stilGeprobeerd: 0, pkce: { verifier: 'v', state: 's1', t: Date.now(), stil: true } }, null, 'https://mv-systems-apps.github.io/thuis/thuis.html?error=login_required&state=s1');
    await slaap(400);
    const m2 = w2.document.getElementById('m-aanmelden');
    controle('aanmelden: stil niet gelukt: geen foutmelding, wel de gewone (verloopt over …), en niet meteen opnieuw', !!m2 && /verloopt over/.test(m2.textContent) && !/login_required/.test(m2.textContent) && !!(await w2.eval("kvGet('stilMislukt')")) && !(await w2.eval("kvGet('pkce')")), m2 && m2.textContent);
    w2.close();
    const w3 = await start(odS, { auth: Object.assign({}, oud, { aangemeldOp: Date.now() - 3600e3 }) }); await slaap(400);
    controle('aanmelden: jonger dan 20 uur: niets', !(await w3.eval("kvGet('pkce')")));
    w3.close();
    /* De app bleef in het geheugen; terugkomen na minstens een uur weg telt als starten. */
    const w4 = await start(odS, { auth: Object.assign({}, oud, { aangemeldOp: Date.now() - 3600e3 }) }); await slaap(400);
    let verborgen = false; Object.defineProperty(w4.document, 'hidden', { get: () => verborgen, configurable: true });
    const wissel = async (v) => { verborgen = v; w4.document.dispatchEvent(new w4.Event('visibilitychange')); await slaap(300); };
    await w4.eval("kvSet('auth', Object.assign({}, " + JSON.stringify(oud) + ", { aangemeldOp: Date.now() - 21 * 3600e3 }))");
    await wissel(true); w4.eval('verborgenSinds = Date.now() - 50 * 60e3'); await wissel(false);
    controle('stil aanmelden: 50 minuten weg → niet stil', !(await w4.eval("kvGet('pkce')")));
    await wissel(true); w4.eval('verborgenSinds = Date.now() - 61 * 60e3'); await wissel(false);
    const p4 = await w4.eval("kvGet('pkce')");
    controle('stil aanmelden: meer dan een uur weg en ouder dan 20 uur → stil naar Microsoft', !!p4 && p4.stil === true, JSON.stringify(p4));
    w4.close();
    /* Terugkomen en meteen tikken terwijl de app nog kijkt of Microsoft bereikbaar is: niet midden in het werk weg. */
    const w5 = await start(odS, { auth: Object.assign({}, oud, { aangemeldOp: Date.now() - 3600e3 }) }); await slaap(400);
    let verb5 = false; Object.defineProperty(w5.document, 'hidden', { get: () => verb5, configurable: true });
    await w5.eval("kvSet('auth', Object.assign({}, " + JSON.stringify(oud) + ", { aangemeldOp: Date.now() - 21 * 3600e3 }))");
    verb5 = true; w5.document.dispatchEvent(new w5.Event('visibilitychange')); await slaap(300);
    w5.eval('verborgenSinds = Date.now() - 61 * 60e3'); odS.microsoftWacht = 1500;
    verb5 = false; w5.document.dispatchEvent(new w5.Event('visibilitychange')); await slaap(200);
    w5.document.body.dispatchEvent(new w5.Event('pointerdown', { bubbles: true })); await slaap(2500);
    odS.microsoftWacht = 0;
    controle('stil aanmelden: intussen getikt → blijft in de app', !(await w5.eval("kvGet('pkce')")));
    w5.close();
    /* Starten terwijl de app kijkt of Microsoft bereikbaar is: de koppeling staat al in beeld (niet "Nog niet gekoppeld"). */
    let tijdens = null;
    odS.microsoftWeg = true; odS.microsoftWacht = 1500; odS.bijMicrosoft = () => { const w = vensters[vensters.length - 1]; tijdens = w.eval("gekoppeld && !$('btnAfmelden').hidden && $('mapNaam').textContent === 'thuis'"); };
    const w6 = await start(odS, { auth: oud, stilGeprobeerd: 0 }); await slaap(400);
    odS.microsoftWeg = false; odS.microsoftWacht = 0; odS.bijMicrosoft = null;
    controle('starten: de koppeling meteen in beeld (lijst en instellingen), ook terwijl de app nog naar Microsoft kijkt', tijdens === true, String(tijdens));
    w6.close();
  }
  if (deel('5z66d doen: herhalend afronden: kopie in Gedaan, terugtikken, niet dubbel')) {
    const od = onedrive('actie;Planten water;datum=' + datumTekstT(-1) + ';herhaal=week;notitie=ook balkon\n');
    const w = await start(od); await rust(1500); const d = w.document;
    w.eval("doen.filter = 'alles'; doen.gedaanOpen = true"); d.getElementById('tab-doen').click(); await slaap(30);
    const rijen = () => [...d.querySelectorAll('#doenLijst .actierij')].filter((r) => r.querySelector('.nm').textContent === 'Planten water');
    const voor = datumTekstT(-1);
    rijen()[0].querySelector('.rondje').click(); await slaap(1700); await rust(2500);
    const af = d.getElementById('gedaan');
    const kopie = w.eval("acties.find((a) => a.van)");
    controle('afronden: de herhalende schuift door, in Gedaan een kopie met de keer die af is', rijen().length === 2 && !!af && af.querySelectorAll('.actierij').length === 1 && !!kopie && kopie.datum === voor && kopie.notitie === 'ook balkon' && w.eval("acties.find((a) => a.herhaal).datum") !== voor, JSON.stringify(kopie));
    const t = R(od.bestanden['thuis.json'].tekst);
    controle('in het bestand: de kopie met van, de herhalende met de volgende keer; één regel in Afgerond', new RegExp('^actie;Planten water;datum=' + voor + ';[^\\n]*van=', 'm').test(t) && /^actie;Planten water;[^\n]*herhaal=week/m.test(t) && w.eval('model.afgerond.size') === 1, t);
    /* Terugtikken op de kopie: de herhalende terug naar die keer, kopie en Afgerond-regel weg. */
    af.querySelector('.actierij .rondje').click(); await slaap(100); await rust(2500);
    controle('terugtikken op de kopie: terug naar die keer, kopie en Afgerond-regel weg', !w.eval('acties.some((a) => a.van)') && w.eval("acties.find((a) => a.herhaal).datum") === voor && w.eval('model.afgerond.size') === 0 && !d.getElementById('gedaan'), JSON.stringify([w.eval('acties.length'), w.eval('model.afgerond.size')]));
    /* Dezelfde keer op de andere telefoon afgerond terwijl deze offline afrondt: één kopie, één Afgerond-regel. */
    const w2 = await start(od); await rust(1500);
    let on = false; Object.defineProperty(w.navigator, 'onLine', { get: () => on, configurable: true });
    rijen()[0].querySelector('.rondje').click(); await slaap(1700);
    w2.eval("doen.filter = 'alles'"); w2.document.getElementById('tab-doen').click(); await slaap(30);
    [...w2.document.querySelectorAll('#doenLijst .actierij')].find((r) => r.querySelector('.nm').textContent === 'Planten water').querySelector('.rondje').click(); await slaap(1700); await rust(2500);
    on = true; w.eval('planSync(0, true)'); await rust(2500);
    const t2 = R(od.bestanden['thuis.json'].tekst);
    controle('twee telefoons ronden dezelfde keer af: één kopie, één Afgerond-regel, één keer doorgeschoven', (t2.match(/;van=/g) || []).length === 1 && JSON.parse(od.bestanden['thuis.json'].tekst).afgerond && Object.keys(JSON.parse(od.bestanden['thuis.json'].tekst).afgerond).length === 1 && w.eval("acties.find((a) => a.herhaal).datum") === w.eval("volgendeKeer('" + voor + "', 'week', datumTekst(new Date()))"), t2);
    w.close(); w2.close();
  }
  if (deel('5z66e app: notitie: datum bovenaan (zoals Doen)')) {
    const od = onedrive('actie;Bellen;notitie=eerder gebeld\n');
    const w = await start(od); await rust(1500); const d = w.document;
    w.eval("actieOpenen(acties[0].id)"); await slaap(30);
    const kn = [...d.querySelectorAll('#actieScherm .notknop')].map((b) => b.getAttribute('aria-label'));
    const dk = w.eval("notitieDatum(new Date())"), vak = d.getElementById('actieNotitie');
    d.querySelector('.notknop[aria-label="Datum bovenaan"]').click(); await slaap(10);
    const na1 = vak.value;
    d.querySelector('.notknop[aria-label="Datum bovenaan"]').click(); await slaap(10);
    controle('notitie: knoppen Datum bovenaan en Tag; datum als nieuwe eerste regel, nog een tik voegt niets toe', kn.join() === 'Datum bovenaan,Tag' && /^\d\d-\d\d $/.test(dk) && na1 === dk + '\neerder gebeld' && vak.value === na1 && vak.selectionStart === dk.length, JSON.stringify([kn, na1, vak.value]));
    vak.value = '\nmeer'; w.eval("regelErbij(document.getElementById('actieNotitie'), 'datum')");
    controle('notitie: een lege eerste regel wordt de datumregel', vak.value === dk + '\nmeer', vak.value);
    w.close();
  }
  if (deel('5z66f winkels: winkel bewerken zonder notitieknoppen; Opnieuw slaat een kopie over')) {
    const od = onedrive('winkel;Plus;notitie=open tot 22\nactie;Afval;datum=' + datumTekstT(-1) + ';herhaal=week\n');
    const w = await start(od); await rust(1500); const d = w.document;
    w.eval("winkelBewerken(winkels[0])"); await slaap(30);
    controle('winkel bewerken: notitie zonder de knoppen erboven', !!d.getElementById('bewerkNotitie') && !d.querySelector('#keuze .notknop'));
    w.eval('sluitKeuze()'); await slaap(10);
    w.eval("actieOpenen(acties[0].id)"); await slaap(30);
    controle('actie bewerken: de notitieknoppen blijven', d.querySelectorAll('#actieScherm .notknop').length === 2);
    w.eval('actieDicht()'); await slaap(10);
    w.close();
    /* De kopie staat in het bestand vóór de herhalende (zoals na een sync); Opnieuw op de regel in Afgerond → de
       herhalende staat al open, de kopie blijft afgerond. */
    const j = JSON.parse(J(''));
    j.acties = { a0001: { naam: 'Afval', datum: datumTekstT(-7), klaar: datumTekstT(-6) + 'T10:00', van: 'k0002' }, k0002: { naam: 'Afval', datum: datumTekstT(1), herhaal: 'week', klaar: datumTekstT(-6) + 'T10:00' } };
    j.afgerond = { h0001: { naam: 'Afval', tijd: datumTekstT(-6) + 'T10:00' } };
    const od2 = onedrive(null); od2.zet('thuis.json', JSON.stringify(j));
    const w2 = await start(od2); await rust(1500); const d2 = w2.document;
    w2.eval("logOpnieuw('afgerond', 'h0001')"); await slaap(20);
    controle('Opnieuw in Afgerond bij een herhalende met kopie: "staat al open", de kopie blijft afgerond', /Afval staat al open/.test((d2.getElementById('m-opnieuw') || {}).textContent || '') && !w2.eval("acties.find((a) => a.id === 'a0001').open"), (d2.getElementById('m-opnieuw') || {}).textContent);
    w2.close();
  }
  if (deel('5z66g app: datumregel kort')) {
    const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(800);
    const t = (d, v) => w.eval("wanneerTreden('" + d + "', '" + v + "').join(' / ')");
    const v = '2026-12-04';
    const nu = w.eval('datumTekst(new Date())'), vt = t(nu, nu);
    controle('datumregel vandaag: "vandaag, vr 4 dec", korter "vandaag"', /^vandaag, [a-z]{2} \d{1,2} [a-z]{3} \/ vandaag$/.test(vt), vt);
    const uit = [t('2026-12-09', v), t('2028-02-07', v), t('2026-W49', v), t('2026-W50', v), t('2026-W52', v), t('2027-W02', v), t('2026-12', v), t('2027-01', v), t('2026-K4', v), t('2027', v)];
    controle('datumregel: dag en week met korte maand en wk, maand voluit', uit.join(' | ') === ['wo 9 dec', 'ma 7 feb 2028', 'deze wk (30 nov – 6 dec) / deze wk', 'volgende wk (7–13 dec) / volgende wk', 'wk 52 (21–27 dec) / wk 52', 'wk 2 2027 (11–17 jan) / wk 2 2027', 'december', 'januari 2027', 'kwartaal 4', '2027'].join(' | '), uit.join(' | '));
    w.close();
  }
  if (deel('5z66j boodschappen: Aankopen en Afgerond: elke dag een inklapkop, bij openen alleen vandaag (of de meest recente dag)')) {
    const w = await start(onedrive(BEGIN)), d = w.document;
    const dag = (n) => w.eval("verschuif(datumTekst(new Date()), " + n + ", 'dag')");
    const ak = (id, naam, n) => ({ actie: 'aankoop', soort: 'aankoop', id, naam, tijd: dag(n) + 'T09:00' });
    w.eval('handelen(' + JSON.stringify([ak('kq001', 'Appels', 0), ak('kq002', 'Brood', 0), ak('kq003', 'Kaas', -1), ak('kq004', 'Melk', -3)]) + ')'); await slaap(30);
    const sch = () => d.getElementById('aankopenScherm');
    /* Open of dicht: op de kop, of (bovenste kop, met alles in- en uitklappen erin) op zijn pijltje. */
    const exp = (k) => k.getAttribute('aria-expanded') || k.querySelector('[aria-expanded]').getAttribute('aria-expanded');
    const stand = () => [...sch().querySelectorAll('.aankoopgroep')].map((g) => g.querySelector('.kopnaam').textContent.split(' ')[0] + ':' + exp(g.querySelector('.kopbalk')) + ':' + g.querySelectorAll('.aankooprij').length).join(' ');
    w.eval("logOpenen('aankoop')"); await slaap(30);
    const s1 = stand();
    sch().querySelectorAll('.aankoopgroep .kopbalk')[1].click(); await slaap(30);
    const s2 = stand();
    w.eval('logSluiten()'); w.eval("logOpenen('aankoop')"); await slaap(30);
    const s3 = stand();
    const zk = d.getElementById('logZoek'); zk.value = 'a'; zk.dispatchEvent(new w.Event('input')); await slaap(30);
    const s4 = stand(); zk.value = ''; zk.dispatchEvent(new w.Event('input')); w.eval('logSluiten()');
    controle('aankopen: elke dag een inklapkop, bij openen alleen vandaag open; een tik opent een dag; opnieuw openen: weer alleen vandaag; zoeken: alles open',
      /^Vandaag[^ ]*:true:2 \S+:false:0 \S+:false:0$/.test(s1) && /:true:2 \S+:true:1 \S+:false:0$/.test(s2) && s3 === s1 && /^(\S+:true:[1-9] ?)+$/.test(s4) && s4.split(' ').length >= 2, [s1, s2, s3, s4].join(' | '));
    w.eval("handelen([{ actie: 'weg', soort: 'aankoop', id: 'kq001' }, { actie: 'weg', soort: 'aankoop', id: 'kq002' }])"); await slaap(30);
    w.eval("logOpenen('aankoop')"); await slaap(30);
    const s5 = stand(); w.eval('logSluiten()');
    controle('aankopen: niets vandaag, dan de meest recente dag open', /^\S+:true:1 \S+:false:0$/.test(s5), s5);
    w.eval("handelen([{ actie: 'afgerond', soort: 'afgerond', id: 'hq001', naam: 'Afval', tijd: '" + dag(0) + "T08:00' }, { actie: 'afgerond', soort: 'afgerond', id: 'hq002', naam: 'Ramen', tijd: '" + dag(-2) + "T08:00' }])"); await slaap(30);
    w.eval("logOpenen('afgerond')"); await slaap(30);
    const gs = d.getElementById(w.eval("LOG.afgerond.doel"));
    const s6 = [...gs.querySelectorAll('.aankoopgroep')].map((g) => exp(g.querySelector('.kopbalk')) + ':' + g.querySelectorAll('.aankooprij').length).join(' ');
    w.eval('logSluiten()');
    controle('gedaan: ook per dag inklapbaar, alleen vandaag open', s6 === 'true:1 false:0', s6);
  }
  if (deel('5z66o2 artikelen: getypt met een aantal, dan op het gevonden artikel getikt')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kk001', velden: { naam: 'Koek', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst'); vak.focus(); vak.value = 'koek 3x'; vak.dispatchEvent(new w.Event('input')); await slaap(30);
    const rij = [...d.querySelectorAll('#lijst .item')].find((r) => r.dataset.id === 'kk001');
    rij.querySelector('.naam').click(); await slaap(30);
    const k = w.eval("const a = model.artikelen.get('kk001'); [!!a.op, a.opaantal || ''].join()");
    controle('"koek 3x" typen en dan Koek aantikken: op de lijst met 3 deze keer', k === 'true,3', k);
    w.close();
  }
  if (deel('5z66o artikelen: aantal in de naam bij invoer en wijzigen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kk001', velden: { naam: 'Koek', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst'), typ = (t) => typEnter(w, vak, t);
    await typ('koek 2x');
    const k1 = w.eval("const a = artikelen.find((x) => x.sleutel === 'koek'); [artikelen.filter((x) => /koek/i.test(x.naam)).length, !!a.op, a.rec.opaantal, a.aantal].join()");
    await typ('3x thee');
    const t1 = w.eval("const b = artikelen.find((x) => x.sleutel === 'thee'); b ? [b.naam, !!b.op, b.letter === 'E' ? b.aantal : b.rec.opaantal].join() : 'geen'");
    w.eval("artikelOpenen('kk001')"); await slaap(20);
    const nv = d.getElementById('artikelNaam'); nv.value = 'Koek 4x'; nv.dispatchEvent(new w.Event('input')); await slaap(10);
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    const k2 = w.eval("const c = model.artikelen.get('kk001'); [c.naam, c.aantal || '1'].join()");
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'kk001', veld: 'naam', oud: 'Koek 4x', nieuw: 'Koek' }])"); await slaap(20);
    /* In een winkel: het normale aantal (het komt daar niet op de lijst). */
    nieuweWinkel(w, 'ww001'); w.eval("toonScherm('winkels'); winkelOpenen('ww001')"); await slaap(20);
    const wv = d.getElementById('winkelsTekst');
    await typEnter(w, wv, 'Koek 5x'); await typEnter(w, wv, '2x Rijst');
    const k3 = w.eval("const e = model.artikelen.get('kk001'), f = artikelen.find((x) => x.sleutel === 'rijst'); [e.naam, e.aantal, e.ligt.has('ww001'), f ? f.naam + ':' + f.aantal : 'geen', artikelen.filter((x) => /5x|2x/.test(x.naam)).length].join()");
    controle('aantal in de naam: "koek 2x" zet het bestaande Koek op de lijst met 2 deze keer; "3x thee" maakt Thee met 3; in Artikel bewerken blijft "Koek 4x" de naam (daar wordt niets uitgelezen); in een winkel "Koek 5x"/"2x Rijst" = normaal aantal, ligt daar',
      k1 === '1,true,2,1' && t1 === 'thee,true,3' && k2 === 'Koek 4x,1' && k3 === 'Koek,5,true,Rijst:2,0', [k1, t1, k2, k3].join(' | '));
  }
  /* 5z66p2. Een eigen hoeveelheid voor deze keer (wekelijks): afvinken en terug uit de winkelmand zet hem terug. */
  if (deel('5z66p2 artikelen: terug uit de winkelmand: de hoeveelheid van deze keer komt terug')) {
    const w = await start(onedrive(BEGIN)); await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa6p', velden: { naam: 'Kaas6p', soort: 'wekelijks', hoeveel: '200 g', op: tijdstipTekst(new Date()), ophoeveel: '500 g' } }])`);
    await slaap(20);
    const st = () => w.eval("(() => { const r = model.artikelen.get('kaa6p'); return [!!r.op, r.hoeveel, r.ophoeveel || '-'].join(); })()");
    const voor = st();
    w.eval("afvinken(artikelOpId.get('kaa6p'))"); await slaap(30);
    const weg = st();
    w.eval("terugOpLijst('kaa6p')"); await slaap(40);
    controle('wekelijks met 500 g deze keer (normaal 200 g): afgevinkt en terug uit de mand: weer 500 g deze keer', voor === 'true,200 g,500 g' && weg.startsWith('false') && st() === 'true,200 g,500 g', [voor, weg, st()].join(' | '));
    w.close();
  }
  if (deel('5z66p artikelen: hoeveelheid en aantal vervangen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'winkel', id: 'ww002', velden: { naam: 'Testwinkel' } }, { actie: 'nieuw', soort: 'artikel', id: 'kk002', velden: { naam: 'Koek', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst'), typ = (t) => typEnter(w, vak, t);
    await typ('boter 500g'); await typ('Boter 250gr'); await typ('koek 2x'); await typ('koek 3x');
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'rr002', velden: { naam: 'Rijst', soort: 'wekelijks' } }])");
    await typ('rijst 250g'); await typ('rijst 500g');
    const rijstH = w.eval("model.artikelen.get('rr002').ophoeveel || ''");
    controle('wekelijks: twee keer een hoeveelheid typen vervangt die van deze keer (niet opgeteld)', rijstH === '500 g', rijstH);
    await typ('2 teentjes knoflook'); await typ('knoflook 3 teentjes');
    const kn = w.eval("const k = artikelen.find((x) => x.sleutel === 'knoflook'); [k.rec.hoeveel, (k).eigen].join('/')");
    const rij = (n) => [...d.querySelectorAll('#lijst .item')].find((r) => r.querySelector('.naam > span').textContent === n);
    const lijstRegel = rij('boter') ? rij('boter').querySelector('.hoeveel').textContent : 'geen';
    const koek = w.eval("const k = model.artikelen.get('kk002'); k.opaantal");
    const boterN = String(w.eval("(artikelen.find((x) => x.sleutel === 'boter')).eigen"));
    const volg = rij('boter') ? [...rij('boter').querySelector('.tekst').children].map((x) => x.className.split(' ')[0]).join('>') : '';
    d.getElementById('tab-boodschappen').click(); await slaap(30);
    const wr = [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'boter');
    const bood = wr && wr.querySelector('.hoeveel') ? wr.querySelector('.hoeveel').textContent : 'geen';
    const lees = wr ? wr.querySelector('.vinkrond').getAttribute('aria-label') : '';
    const bid = w.eval("artikelen.find((x) => x.sleutel === 'boter').id");
    /* Deze keer wijzigen: in Artikel bewerken (eenmalig op de lijst: het blok Deze keer), het veld Hoeveelheid. */
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const bewaar = async (tekst) => { rij('boter').querySelector('.tekst').click(); await slaap(20); const v = d.getElementById('artikelHoeveel'), was = v.value;
      v.value = tekst; v.dispatchEvent(new w.Event('input')); d.getElementById('artikelOpslaan').click(); await slaap(40); return was; };
    const veldWas = await bewaar('250 gr');
    const naWeg = w.eval("model.artikelen.get('" + bid + "').hoeveel + '/' + (artikelOpId.get('" + bid + "')).eigen") + '/' + (rij('boter').querySelector('.hoeveel') || {}).textContent;
    await bewaar('250 g + 3 pakjes');
    const fout = (meldingTekst(d, 'm-hoeveel') || 'geen melding') + '/' + w.eval("const r = model.artikelen.get('" + bid + "'); [r.hoeveel, r.verp, (artikelOpId.get(r.id)).eigen].join()");
    /* Afvinken: weg; terug uit de winkelmand: weer terug. */
    w.eval("boodschappenStand.id = 'ww002'"); d.getElementById('tab-boodschappen').click(); await slaap(30);
    const r2 = [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'boter');
    r2.querySelector('.vinkrond').click(); await slaap(1700); await rust(500);
    const naVink = w.eval("model.artikelen.get('" + bid + "').hoeveel || '-'");
    const ak = w.eval("const k = [...model.aankopen.values()].find((x) => x.naam === 'boter'); k ? k.hoeveel || '-' : 'geen'");
    w.eval("logOpenen('aankoop')"); await slaap(30);
    const akRij = [...d.querySelectorAll('#aankopenScherm .aankooprij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'boter');
    const akTekst = akRij && akRij.querySelector('.hoeveel') ? akRij.querySelector('.hoeveel').textContent : 'geen';
    w.eval("logSluiten()"); await slaap(20);
    w.eval("terugOpLijst('" + bid + "')"); await slaap(40);
    const naTerug = w.eval("model.artikelen.get('" + bid + "').hoeveel || '-'");
    controle('typen vervangt: "boter 500g" en daarna "Boter 250gr" = 250 g op een eigen regel onder de naam; "koek 2x" en daarna "koek 3x" = 3; boter 1×; knoflook "2 teentjes" en daarna "3 teentjes" = 3 teentjes, 1×',
      lijstRegel === '250 g' && /^tekstknop>hoeveel/.test(volg) && koek === '3' && boterN === '1' && kn === '3 teen/1', [lijstRegel, volg, koek, boterN, kn].join(' | '));
    controle('hoeveelheid in Boodschappen: dezelfde regel onder de naam; de schermlezer hoort "boter, 250 g, afvinken"',
      bood === '250 g' && lees === 'boter, 250 g, afvinken', [bood, lees].join(' | '));
    controle('hoeveelheid in Artikel bewerken: het veld toont 250 g; wijzigen past de lijst aan; "3 pakjes" erin = aantal deze keer 3 en verpakking pakje, geen melding',
      veldWas === '250 g' && naWeg === '250 g/1/250 g' && fout === 'geen melding/250 g,pakje,3', [veldWas, naWeg, fout].join(' | '));
    controle('hoeveelheid na afvinken: van de lijst, de aankoop houdt hem (ook in Aankopen te zien), eenmalig houdt hem ook (zoals het aantal); terug uit de mand = terug',
      naVink === '250 g' && ak === '250 g' && akTekst === '250 g' && naTerug === '250 g', [naVink, ak, akTekst, naTerug].join(' | '));
  }
  if (deel('5z66q artikelen: een bestaande naam met een hoeveelheid erin blijft heel')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'co001', velden: { naam: 'Cola 1,5l', soort: 'regelmatig' } }, { actie: 'nieuw', soort: 'artikel', id: 'ei001', velden: { naam: 'Eieren 10 stuks', soort: 'regelmatig', op: '2026-12-01T10:00' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'Cola 1,5l');
    const c1 = w.eval("[artikelen.filter((x) => /^cola/i.test(x.naam)).map((x) => x.naam).join('+'), !!model.artikelen.get('co001').op, model.artikelen.get('co001').ophoeveel || '-'].join()");
    /* Artikel bewerken: alleen de notitie wijzigen laat de naam heel. */
    w.eval("artikelOpenen('ei001')"); await slaap(20);
    const nt = d.getElementById('artikelNotitie'); nt.value = 'scharrel'; nt.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    const e1 = w.eval("const e = model.artikelen.get('ei001'); [e.naam, e.aantal || '1', e.opaantal || '-', e.notitie].join()");
    /* Een naam met een maat, ook op de lijst: blijft precies zo, geen hoeveelheid (er raakt niets kwijt). */
    w.eval("artikelOpenen('ei001')"); await slaap(20);
    const nv = d.getElementById('artikelNaam'); nv.value = 'Spa blauw 1,5l'; nv.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    const e2 = w.eval("const e = model.artikelen.get('ei001'); [e.naam, e.ophoeveel || '-'].join()");
    /* Tijdens typen: "eieren 6 stuks" vindt Eieren 10 stuks niet, maar "cola 2x" vindt Cola 1,5l; de hele naam blijft heel. */
    vak.focus(); vak.value = 'cola 1,5l 2x'; vak.dispatchEvent(new w.Event('input')); await slaap(30);
    const z1 = [...d.querySelectorAll('#lijst .item .naam > span')].map((x) => x.textContent).join('+');
    vak.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' })); await slaap(40);
    const c2 = w.eval("[artikelen.filter((x) => /^cola/i.test(x.naam)).length, (artikelOpId.get('co001')).eigen].join()");
    controle('bestaande naam "Cola 1,5l" typen = dat artikel (geen nieuw "Cola"); Artikel bewerken laat de naam heel ("Eieren 10 stuks", "Spa blauw 1,5l"); typen "cola 1,5l 2x" vindt Cola 1,5l en Enter zet Cola 1,5l op 2×',
      c1 === 'Cola 1,5l,true,-' && e1 === 'Eieren 10 stuks,1,-,scharrel' && z1 === 'Cola 1,5l' && c2 === '1,2' && e2 === 'Spa blauw 1,5l,-', [c1, e1, z1, c2, e2].join(' | '));
  }
  if (deel('5z66r winkels: hoeveelheid in een winkel (normaal), typen vervangt ook 20 delen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'winkel', id: 'ww003', velden: { naam: 'Testwinkel' } }, { actie: 'nieuw', soort: 'artikel', id: 'bt003', velden: { naam: 'Boter', soort: 'regelmatig', op: '2026-12-01T10:00', ophoeveel: Array(20).fill('250 g').join('; ') } }])");
    w.eval("toonScherm('winkels'); winkelOpenen('ww003')"); await slaap(20);
    const wv = d.getElementById('winkelsTekst');
    await typEnter(w, wv, 'Kaas 250g'); await typEnter(w, wv, 'Boter 500g');
    const m1 = (meldingTekst(d, 'm-hoeveel') || 'geen melding') + '/' + w.eval("const k = artikelen.find((x) => x.sleutel === 'kaas'); k.rec.hoeveel + '/' + !!k.op + '/' + model.artikelen.get('bt003').hoeveel");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'boter 250g');
    const m2 = meldingTekst(d, 'm-hoeveel') || 'geen melding';
    const n = w.eval("model.artikelen.get('bt003').ophoeveel");
    controle('in een winkel: "Kaas 250g" = normaal 250 g, stil (niet op de lijst), "Boter 500g" ook bij een bestaand artikel; bij 20 delen vervangt "boter 250g" ze, zonder melding',
      m1 === 'geen melding/250 g/false/500 g' && m2 === 'geen melding' && n === '250 g', [m1, m2, n].join(' | '));
  }
  if (deel('5z66s doen: Doen › Alles per 50 met Toon meer')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen(Array.from({ length: 120 }, (_, i) => ({ actie: 'nieuw', soort: 'actie', id: 'pa' + String(i).padStart(3, '0'), velden: { naam: 'Actie ' + String(i).padStart(3, '0') } })))");
    w.eval("toonScherm('doen'); doen.filter = 'alles'; tekenDoen()"); await slaap(20);
    const tel = () => d.querySelectorAll('#doenLijst .actierij').length, meer = () => d.querySelector('#doenLijst .meerb');
    const s1 = [tel(), meer() ? meer().textContent : '-', d.querySelector('#doenLijst .kopbalk').textContent.replace(/\s+/g, '')].join();
    meer().click(); await slaap(20);
    const s2 = [tel(), meer() ? meer().textContent : '-'].join();
    await typEnter(w, d.getElementById('doenTekst'), 'Zzz nieuw'); await slaap(20);
    const s3 = [!!d.querySelector('#doenLijst .actierij .nm') && [...d.querySelectorAll('#doenLijst .actierij')].some((r) => /Zzz nieuw/.test(r.textContent))].join();
    w.eval("doen.filter = 'ooit'; tekenDoen(); doen.filter = 'alles'; tekenDoen()"); await slaap(20);
    const s4 = String(tel());
    controle('Doen › Alles: 50 regels met "Toon meer (nog 70)" (kop telt alles), daarna 100; een nieuwe actie achteraan staat er toch bij; ander filter weer 50',
      s1 === '50,Toon meer (nog 70),Acties120' && s2 === '100,Toon meer (nog 20)' && s3 === 'true' && s4 === '50', [s1, s2, s3, s4].join(' | '));
  }
  if (deel('5z66t boodschappen: regels uit het geheugen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    nieuweWinkel(w, 'ww004');
    w.eval("handelen(['Appel', 'Brood', 'Cola'].map((n, i) => ({ actie: 'nieuw', soort: 'artikel', id: 'bg00' + i, velden: { naam: n, soort: 'regelmatig', op: '2026-12-01T10:00', ligt: { ww004: '' } } })))");
    w.eval("boodschappenStand.id = 'ww004'; toonScherm('boodschappen')"); await slaap(30);
    const rij = (n) => [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === n);
    const a1 = rij('Appel'), b1 = rij('Brood'), c1 = rij('Cola');
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'bg001', veld: 'notitie', oud: '', nieuw: 'volkoren' }])"); await slaap(30);
    const a2 = rij('Appel'), b2 = rij('Brood'), c2 = rij('Cola');
    controle('Boodschappen: na een wijziging aan Brood blijven Appel en Cola dezelfde regel (geheugen); Brood is nieuw met de notitie',
      a2 === a1 && c2 === c1 && b2 !== b1 && /volkoren/.test(b2.textContent), [a2 === a1, c2 === c1, b2 !== b1, b2 && b2.textContent].join());
  }
  if (deel('5z66v recepten: recept met hoeveelheid')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'las09', velden: { naam: 'Lasagne' } }, { actie: 'nieuw', soort: 'artikel', id: 'bot09', velden: { naam: 'Boter', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('las09')"); await slaap(30);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'boter 2x 250g'); await typEnter(w, vak, '2 teentjes knoflook'); await typEnter(w, vak, 'eieren 3x'); await typEnter(w, vak, '2 uien'); vak.blur(); await slaap(20);
    const ing = w.eval("receptOpId.get('las09').ingredienten.map((x) => x.naam + ':' + x.aantal + ':' + (x.hoeveel || '-')).join()");
    const rij = (n) => [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === n);
    const regel = rij('Boter').querySelector('.hoeveel') ? rij('Boter').querySelector('.hoeveel').textContent : 'geen';
    rij('Boter').querySelector('.rondje').click(); await slaap(30);
    const lijst = () => w.eval("(() => { const a = artikelOpId.get('bot09'); return aankoopHoeveel(a) + '/' + receptAantal(a.voor[0]).replace(/\\u00A0/g, ' '); })()");
    const op = lijst();
    /* Het paneel: hoeveelheid wijzigen; de lijst volgt. Onleesbaar: een fout, niets gewijzigd. */
    rij('Boter').querySelector('.icoon').click(); await slaap(20);
    const hv = d.getElementById('bewerkHoeveel'), begin = hv.value;
    hv.value = '300 gr + 2 pakjes'; d.querySelector('#keuze .knop').click(); await slaap(30);
    const fout = !d.getElementById('keuze') && w.eval("const x = receptOpId.get('las09').ingredienten.find((y) => y.naam === 'Boter'); [x.aantal, x.verp, x.hoeveel].join()") === '2,pakje,300 g';
    const volgt = lijst();
    rij('Boter').querySelector('.rondje').click(); await slaap(30);
    const eraf = w.eval("aankoopHoeveel(artikelOpId.get('bot09')) || '-'");
    controle('recept: "boter 2x 250g" = 2× met 250 g, "2 teentjes knoflook"; "eieren 3x" en "2 uien" = stuks (turquoise "3 stuks", geen 3×); turquoise regel; op de lijst "2× 250 g Lasagne" (de aankoop telt 2× 250 g); in het paneel "300 gr + 2 pakjes" = 2 pakjes van 300 g, de lijst volgt; rondje uit = weg',
      ing === 'Boter:2:250 g,eieren:1:3 stuk,knoflook:1:2 teen,uien:1:2 stuk' && rij('eieren').querySelector('.hoeveel').textContent === '3 stuks' && !rij('eieren').querySelector('.aantal') && regel === '250 g' && op === '2× 250 g/2× 250 g · Lasagne' && begin === '250 g' && fout && volgt === '2× 300 g/2 pakjes van 300 g · Lasagne' && eraf === '-',
      [ing, regel, op, begin, fout, volgt, eraf].join(' | '));
  }
  if (deel('5z66v2 recepten: hoeveelheid achter de naam van een bestaand ingrediënt')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'ker09', velden: { naam: 'Kerstbrood' } }, { actie: 'nieuw', soort: 'artikel', id: 'gis09', velden: { naam: 'Gist 7g', soort: 'regelmatig' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('ker09')"); await slaap(30);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'bakpoeder'); await typEnter(w, vak, 'bakpoeder 7g'); await typEnter(w, vak, 'Bakpoeder'); vak.blur(); await slaap(20);
    const ing = (n) => w.eval("(() => { const x = receptOpId.get('ker09').ingredienten.find((y) => y.naam === " + JSON.stringify(n) + "); return x ? [x.naam, x.aantal, x.hoeveel || '-', x.verp || '-'].join(':') : 'weg'; })()");
    const getypt = ing('bakpoeder') + ' ' + w.eval("receptOpId.get('ker09').ingredienten.length");
    w.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'ker09', ingredient: 'van09', naam: 'Vanillesuiker 8g', aantal: '1' }, { actie: 'ingredient', soort: 'recept', id: 'ker09', ingredient: 'gis10', naam: 'Gist 7g', aantal: '1' }])"); await slaap(30);
    const rij = (n) => [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === n);
    rij('Vanillesuiker 8g').querySelector('.icoon').click(); await slaap(20);
    const bn = d.getElementById('bewerkNaam'); bn.value = 'Kaneel 5g'; bn.dispatchEvent(new w.Event('input'));
    d.querySelector('#keuze .knop').click(); await slaap(30);
    rij('Gist 7g').querySelector('.icoon').click(); await slaap(20);
    d.querySelector('#keuze .knop').click(); await slaap(30);
    controle('recept: "bakpoeder 7g" bij een bestaand ingrediënt zet de hoeveelheid (alleen de naam: niets); in het paneel (een bewerkscherm) blijft de naam letterlijk: "Kaneel 5g", "Gist 7g"',
      getypt === 'bakpoeder:1:7 g:- 1' && ing('Kaneel 5g') === 'Kaneel 5g:1:-:-' && ing('Vanillesuiker 8g') === 'weg' && ing('Gist 7g') === 'Gist 7g:1:-:-',
      [getypt, ing('Kaneel 5g'), ing('Gist 7g')].join(' | '));
  }
  if (deel('5z66v3 artikelen: hoeveelheid van een recept is een hint')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    nieuweWinkel(w, 'ww005');
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'las3', velden: { naam: 'Lasagne' } },
      { actie: 'nieuw', soort: 'artikel', id: 'bot3', velden: { naam: 'Boter', soort: 'wekelijks', op: tijdstipTekst(new Date()), ophoeveel: '500 g', ligt: { ww005: '' } } },
      { actie: 'ingredient', soort: 'recept', id: 'las3', ingredient: 'bot3', naam: 'Boter', aantal: '1', hoeveel: '250 g' },
      { actie: 'voor', soort: 'artikel', id: 'bot3', recept: 'las3', naam: 'Lasagne', aantal: '1', ing: 'bot3' }])`);
    w.eval("scherm.filter = 'L'; toonScherm('artikelen')"); await slaap(30);
    const ar = [...d.querySelectorAll('#lijst .item')].find((r) => r.dataset.id === 'bot3');
    const art = ar ? [ar.querySelector('.hoeveel') ? ar.querySelector('.hoeveel').textContent : 'geen', /250\sg\s·\sLasagne/.test(ar.textContent.replace(/\u00A0/g, ' '))].join() : 'geen rij';
    w.eval("boodschappenStand.id = 'ww005'; toonScherm('boodschappen')"); await slaap(30);
    const br = [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Boter');
    const bood = br ? [br.querySelector('.hoeveel') ? br.querySelector('.hoeveel').textContent : 'geen', /250\sg\s·\sLasagne/.test(br.textContent.replace(/\u00A0/g, ' ')),
      br.querySelector('.vinkrond').getAttribute('aria-label')].join() : 'geen rij';
    controle('hoeveelheid met een recept: op de rij (Artikelen en Boodschappen) en voor de schermlezer alleen je eigen 500 g; "250 g Lasagne" staat eronder en telt niet mee',
      art === '500 g,true' && bood === '500 g,true,Boter, aantal: kijk zelf, 500 g, afvinken', [art, bood].join(' | '));
  }
  if (deel('5z66w artikelen: aantal en hoeveelheid normaal in Artikel bewerken')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'pds09', velden: { naam: 'Poedersuiker', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("artikelOpenen('pds09')"); await slaap(20);
    const lab = () => [...d.querySelectorAll('#artikelScherm .veld')].filter((v) => !v.closest('[hidden]')).map((v) => (v.querySelector('label, .vlabel') || {}).textContent).filter(Boolean).slice(0, 4).join();
    const kopZicht = () => { const k = d.getElementById('artikelNormaalKop'); return k.hidden ? '-' : k.textContent + ':' + k.parentElement.dataset.kl; };
    const volg = lab() + '/' + kopZicht();
    [...d.querySelectorAll('#artikelScherm .soorten button')][0].click(); await slaap(20);
    const eenmalig = lab() + '/' + kopZicht();
    [...d.querySelectorAll('#artikelScherm .soorten button')][1].click(); await slaap(20);
    d.querySelector('#artikelAantal .meer').click();
    const hv = d.getElementById('artikelHoeveel'); hv.value = '1/4 kg'; hv.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    const rec = w.eval("const r = model.artikelen.get('pds09'); [r.aantal, r.hoeveel].join()");
    w.eval("artikelOpenen('pds09')"); await slaap(20);
    const terug = d.getElementById('artikelHoeveel').value + '/' + d.querySelector('#artikelAantal .n').textContent;
    const hv2 = d.getElementById('artikelHoeveel'); hv2.value = 'een beetje'; hv2.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    const fout = !d.getElementById('artikelNaam') && w.eval("model.artikelen.get('pds09').hoeveel") === 'een beetje';
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'pds09', veld: 'hoeveel', oud: 'een beetje', nieuw: '250 g' }])"); await slaap(20);
    /* Op de lijst: de hoeveelheid normaal; bij Deze keer leegmaken = deze keer geen. */
    await typEnter(w, d.getElementById('invoerTekst'), 'Poedersuiker'); d.getElementById('invoerTekst').blur(); await slaap(30);
    const rij = () => [...d.querySelectorAll('#lijst .item')].find((r) => r.querySelector('.naam > span').textContent === 'Poedersuiker');
    const lijst = rij() && rij().querySelector('.hoeveel') ? rij().querySelector('.hoeveel').textContent : 'geen';
    rij().querySelector('.tekst').click(); await slaap(20);
    const veld = d.getElementById('artikelOpHoeveel'), dezeKeerVeld = veld.value;
    veld.value = ''; veld.dispatchEvent(new w.Event('input')); d.getElementById('artikelOpslaan').click(); await slaap(30);
    const geen = w.eval("model.artikelen.get('pds09').ophoeveel") + '/' + (rij().querySelector('.hoeveel') ? 'regel' : 'geen regel');
    controle('Artikel bewerken: Naam, kader Normaal (kleur wekelijks) met Aantal, Hoeveelheid, dan Notitie (eenmalig niet op de lijst: geen kader); aantal 2 en "1/4 kg" = 250 g bewaard (normaal); "een beetje" bewaard als tekst (geen fout); op de lijst 250 g, bij Deze keer "250 g"; leegmaken = deze keer geen',
      volg === 'Naam,Aantal,Hoeveelheid,Notitie/Normaal:W' && eenmalig === 'Naam,Aantal,Hoeveelheid,Notitie/-' && rec === '2,250 g' && terug === '250 g/2' && fout && lijst === '250 g' && dezeKeerVeld === '250 g' && geen === '-/geen regel',
      [volg, eenmalig, rec, terug, fout, lijst, dezeKeerVeld, geen].join(' | '));
  }
  if (deel('5z66x artikelen: typen in Wekelijks = normaal')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'eie09', velden: { naam: 'Eieren', soort: 'wekelijks', aantal: '3' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("scherm.filter = 'W'; scherm.nieuwSoort = 'W'; tekenArtikelen()"); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'eieren 1x'); w.eval("scherm.filter = 'W'; tekenArtikelen()"); await typEnter(w, vak, 'poedersuiker 250g');
    const e1 = w.eval("const r = model.artikelen.get('eie09'); [r.aantal || '1', r.opaantal || '-', !!r.op].join()");
    const p1 = w.eval("const a = artikelen.find((x) => x.sleutel === 'poedersuiker'); [a.soort, a.rec.hoeveel, a.rec.ophoeveel || '-', a.hoeveelEigen, !!a.op].join()");
    w.eval("scherm.filter = 'W'; tekenArtikelen()"); await typEnter(w, vak, 'eieren 2x');
    const e2 = w.eval("const r = model.artikelen.get('eie09'); [r.aantal || '1', r.opaantal || '-'].join()");
    /* Op de lijst: deze keer. */
    w.eval("scherm.filter = 'L'; tekenArtikelen()"); await typEnter(w, vak, 'eieren 1x');
    const e3 = w.eval("const r = model.artikelen.get('eie09'); [r.aantal || '1', r.opaantal || '-'].join()");
    controle('typen in Wekelijks: "eieren 1x" = normaal 1 (op de lijst, geen deze keer), "poedersuiker 250g" = nieuw wekelijks met normaal 250 g; nog eens "eieren 2x" = normaal 2; op Op de lijst vervangt "eieren 1x" het aantal deze keer',
      e1 === '1,-,true' && p1 === 'wekelijks,250 g,-,250 g,true' && e2 === '2,-' && e3 === '2,1', [e1, p1, e2, e3].join(' | '));
  }
  if (deel('5z66y artikelen: verpakking als eenheid van het aantal')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'cl009', velden: { naam: 'Cola', soort: 'regelmatig', verp: 'fles' } }, { actie: 'nieuw', soort: 'artikel', id: 'dr009', velden: { naam: 'Drop', soort: 'regelmatig' } }, { actie: 'nieuw', soort: 'recept', id: 'las19', velden: { naam: 'Lasagne' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'twee pakken havermelk'); await typEnter(w, vak, '3 blikken cola'); await typEnter(w, vak, 'drie zakken drop'); vak.blur(); await slaap(20);
    const rij = (n) => [...d.querySelectorAll('#lijst .item')].find((r) => r.querySelector('.naam > span').textContent === n);
    const tal = (n) => rij(n) && rij(n).querySelector('.aantal') ? rij(n).querySelector('.aantal').textContent : 'geen';
    const m1 = w.eval("const a = artikelen.find((x) => x.sleutel === 'havermelk'); [a.naam, a.aantal, a.verp].join()") + '/' + tal('havermelk');
    const c1 = w.eval("model.artikelen.get('cl009').verp") + '/' + tal('Cola') + '/' + tal('Drop');
    /* Artikel bewerken: de keuze naast de teller. */
    const mid = w.eval("artikelen.find((x) => x.sleutel === 'havermelk').id");
    w.eval("artikelOpenen('" + mid + "')"); await slaap(20);
    d.querySelector('#artikelAantal .keuzeknop').click();
    const opties = [...d.querySelectorAll('#keuze .groeplijst .optie')].slice(0, 5).map((o) => o.textContent).join();
    d.querySelector('#keuze .kruis').click();
    kiesVerp(d, '#artikelAantal .keuzeknop', 'pakje'); d.querySelector('#artikelAantal .min').click();
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    const m2 = tal('havermelk');
    /* Recept: "1 pak lasagnebladen" = 1 pak; rondje maakt het artikel met die verpakking. */
    w.eval("receptOpenen('las19')"); await slaap(20);
    await typEnter(w, vak, '1 pak lasagnebladen'); vak.blur(); await slaap(20);
    const ir = [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === 'lasagnebladen');
    const i1 = w.eval("receptOpId.get('las19').ingredienten.map((x) => x.naam + ':' + x.aantal + ':' + x.verp + ':' + (x.hoeveel || '-')).join()") + '/' + ir.querySelector('.aantal').textContent;
    ir.querySelector('.rondje').click(); await slaap(30);
    const a1 = w.eval("(() => { const a = artikelen.find((x) => x.sleutel === 'lasagnebladen'); return a.verp + '/' + receptAantal(a.voor[0]).replace(/\\u00A0/g, ' '); })()");
    w.eval("receptDicht(true)"); await slaap(20);
    controle('verpakking: "twee pakken havermelk" = havermelk, 2, pak, getoond "2 pakken"', m1 === 'havermelk,2,pak/2 pakken', m1);
    controle('verpakking: Cola (fles) blijft fles bij "3 blikken cola"; Drop (zonder) krijgt zak bij "drie zakken drop"', c1 === 'fles/3 flessen/3 zakken', c1);
    controle('verpakking: in Artikel bewerken een eigen keuze naast de teller (?, half, heel, bak, bakje …)', opties === '?,half,heel,bak,bakje', opties);
    controle('verpakking: pakje gekozen en aantal 1 = "1 pakje" op de lijst', m2 === '1 pakje', m2);
    controle('verpakking: recept "1 pak lasagnebladen" = ingrediënt 1 pak (geen stuks)', i1 === 'lasagnebladen:1:pak:-/1 pak', i1);
    controle('verpakking: het rondje maakt het artikel met verpakking pak, receptregel "1 pak Lasagne"', a1 === 'pak/1 pak · Lasagne', a1);
  }
  if (deel('5z67f artikelen: eigen verpakkingskeuze')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'ker19', velden: { naam: 'Kerstbrood' } }, { actie: 'ingredient', soort: 'recept', id: 'ker19', ingredient: 'bot19', naam: 'Boter', aantal: '1' }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('ker19')"); await slaap(30);
    const rij = [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === 'Boter');
    rij.querySelector('.icoon').click(); await slaap(20);
    const knop = d.querySelector('#bewerkAantal .keuzeknop'), voor = knop.textContent;
    knop.click(); await slaap(20);
    const deel = (x) => x.classList.contains('groeprij') ? [...x.children].map((b) => b.textContent).join('|')
      : x.classList.contains('uitklapper') ? '[' + x.querySelector('span').textContent + ' ' + x.querySelector('.tal').textContent + ']' : x.textContent;
    const lees = () => [...d.querySelectorAll('#keuze .groeplijst > *')].map((x) => x.getAttribute('role') === 'group' ? [...x.children].map(deel).join(',') : deel(x)).join(',');
    const groepen = [...d.querySelectorAll('#keuze .groeplijst > [role="group"]')].map((g) => g.getAttribute('aria-label') + ':' + !!g.querySelector('.uitklapper')).join(',')
      + '/' + !d.querySelector('#keuze [role="listbox"]');
    const regels = lees();
    [...d.querySelectorAll('#keuze .uitklapper')].find((x) => x.textContent.startsWith('Verpakking')).click(); await slaap(20);
    const dicht = lees();
    [...d.querySelectorAll('#keuze .uitklapper')].find((x) => x.textContent.startsWith('Verpakking')).click(); await slaap(20);
    const ingVerborgen = !!d.getElementById('keuzeWacht') && d.getElementById('keuzeWacht').hidden;
    [...d.querySelectorAll('#keuze .groeplijst .optie')].find((o) => o.textContent === 'pakje')?.click(); await slaap(20);
    const terug = !d.getElementById('keuzeWacht') && !!d.querySelector('#bewerkAantal .keuzeknop') && d.querySelector('#bewerkAantal .keuzeknop').textContent;
    d.querySelector('#bewerkAantal .keuzeknop')?.click(); await slaap(20);
    const actief = d.querySelector('#keuze .groeplijst .optie.actief')?.textContent || 'geen';
    d.querySelector('#keuze .kruis')?.click(); await slaap(20);
    const naKruis = !!d.querySelector('#bewerkAantal .keuzeknop');
    d.querySelector('#keuze .knop')?.click(); await slaap(30);
    const verp = w.eval("receptOpId.get('ker19').ingredienten.find((x) => x.naam === 'Boter').verp");
    /* el is een eenheid van de hoeveelheid: "olie 1 el" = olie met 1 el (turquoise regel). */
    await typEnter(w, d.getElementById('invoerTekst'), 'olie 1 el'); d.getElementById('invoerTekst').blur(); await slaap(20);
    const olie = [...d.querySelectorAll('#ingredienten .item')].find((x) => x.querySelector('.naam > span').textContent === 'olie');
    const el = olie && olie.querySelector('.hoeveel') ? olie.querySelector('.hoeveel').textContent : 'geen';
    controle('recept: "olie 1 el" = olie met hoeveelheid 1 el', el === '1 el', el);
    controle('verpakking: eigen keuze (geen uitklapmenu), knop toont ? als hij onbekend is; ? bovenaan (ook in de lijst), dan inklapbare koppen Deel, Verpakking (groot en klein naast elkaar) en Groot, elk op alfabet, elk een benoemde groep (schermlezer); over het paneel Ingrediënt, dat terugkomt (ook na het kruisje); gekozen pakje wordt bewaard',
      voor === '?' && regels === '?,[Deel 2],half|heel,[Verpakking 16],bak|bakje,blik|blikje,bos|bosje,doos|doosje,fles|flesje,pak|pakje,pot|potje,zak|zakje,[Groot 2],krat,tray'
      && dicht === '?,[Deel 2],half|heel,[Verpakking 16],[Groot 2],krat,tray' && groepen === 'Deel:true,Verpakking:true,Groot:true/true' && ingVerborgen && terug === 'pakje' && actief === 'pakje' && naKruis && verp === 'pakje',
      [voor, regels, dicht, groepen, ingVerborgen, terug, actief, naKruis, verp].join(' | '));
  }
  if (deel('5z96 app: alles in- en uitklappen in de bovenste kop (Artikelen, Winkels, Doen, Logboek, keuzes)')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    /* Open of dicht per kop (ook een bovenste kop met de knop erin: dan op zijn pijltje). */
    const exp = (k) => (k.getAttribute('aria-expanded') || (k.querySelector('[aria-expanded]') || k).getAttribute('aria-expanded')) === 'true' ? 'o' : 'd';
    /* Het label, en of het icoon klopt (pijlen naar elkaar toe bij "Alles dichtklappen", anders uit elkaar). */
    const meet = (root, sel) => { const k = root.querySelector('.alleskl:not([hidden])');
      const ic = k && (k.innerHTML.includes(w.eval('KLAP_IN')) === (k.getAttribute('aria-label') === 'Alles dichtklappen'));
      return (k ? k.getAttribute('aria-label').split(' ')[0] + (ic ? '' : '!icoon') : '-') + ':' + [...root.querySelectorAll(sel)].map(exp).join(''); };
    const rond = async (root, sel, teken) => { const a = meet(root(), sel); if (!root().querySelector('.alleskl')) return 'geen knop ' + a; root().querySelector('.alleskl').click(); await slaap(30); const b = meet(root(), sel);
      root().querySelector('.alleskl').click(); await slaap(30); return [a, b, meet(root(), sel)].join(' '); };
    /* Artikelen: de lijst, Niet op de lijst en Suggesties (standaard dicht). */
    w.eval("scherm.sugOpen = false; scherm.weggehaald.set(artikelen.find((a) => a.naam === 'Koffie').id, 1); toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen()"); await slaap(30);
    const art = await rond(() => d.getElementById('scherm-artikelen'), '#lijstKop, #scherm-artikelen .blok > .kopbalk, #scherm-artikelen .blok > div.kopbalk');
    /* Winkels: Favorieten en Overige. */
    w.eval("handelen([{ actie: 'nieuw', soort: 'winkel', id: 'wa901', velden: { naam: 'Aldi' } }, { actie: 'nieuw', soort: 'winkel', id: 'wb901', velden: { naam: 'Bakker' } }])");
    w.eval("winkelsStand.favorieten = ['wa901']; toonScherm('winkels'); tekenWinkels()"); await slaap(30);
    const wnk = await rond(() => d.getElementById('winkelsOverzicht'), '.wsectie > .kopbalk');
    w.eval("winkelsStand.favorieten = []; tekenWinkels()"); await slaap(30);
    const eenKop = !d.querySelector('#winkelsOverzicht .alleskl'); // één kop (Winkels): geen knop
    /* Recepten: Favorieten en Overige. */
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'ra901', velden: { naam: 'Soep' } }, { actie: 'nieuw', soort: 'recept', id: 'rb901', velden: { naam: 'Taart' } }]); receptStand.favorieten = ['ra901']; toonScherm('artikelen'); scherm.filter = 'K'; tekenArtikelen()"); await slaap(30);
    const rec = await rond(() => d.getElementById('receptBlok'), '.wsectie > .kopbalk');
    w.eval("scherm.filter = 'L'; tekenArtikelen()");
    /* Een keuzelijst met secties (Welke winkel?): de tweede standaard ingeklapt. */
    w.eval("keuzeLijst({ titel: 'Proef', secties: [{ titel: 'A', opties: [{ id: '1', naam: 'a' }] }, { titel: 'B', ingeklapt: true, opties: [{ id: '2', naam: 'b' }] }], kies: () => {} })"); await slaap(30);
    const sec = await rond(() => d.getElementById('keuze'), '.opties > .uitklapper'); w.eval('sluitKeuze()'); await slaap(20);
    /* Doen: Acties en Gedaan (standaard dicht). */
    w.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'kl900', velden: { naam: 'Open taak' } }, { actie: 'nieuw', soort: 'actie', id: 'kl901', velden: { naam: 'Klare taak' } }])");
    w.eval("handelen([{ actie: 'zet', soort: 'actie', id: 'kl901', veld: 'klaar', oud: '', nieuw: tijdstipTekst(new Date()) }]); doen.vertrekt.clear(); toonScherm('doen'); doen.filter = 'alles'; tekenDoen()"); await slaap(30);
    const dn = await rond(() => d.getElementById('doenLijst'), '.blok .kopbalk');
    /* Tijdens zoeken: geen knop. */
    const dz = d.getElementById('doenTekst'); dz.value = 'taak'; dz.dispatchEvent(new w.Event('input')); await slaap(30);
    const zoek = !d.querySelector('#doenLijst .alleskl') && d.querySelectorAll('#doenLijst .blok .kopbalk').length >= 2; dz.value = ''; dz.dispatchEvent(new w.Event('input')); await slaap(30);
    /* Logboek (Aankopen): standaard alleen vandaag open; dicht = alle dagen. */
    const dag = (n) => w.eval("verschuif(datumTekst(new Date()), " + n + ", 'dag')");
    w.eval('handelen(' + JSON.stringify([0, -1, -2].map((n, i) => ({ actie: 'aankoop', soort: 'aankoop', id: 'kl8' + i, naam: 'X' + i, tijd: dag(n) + 'T09:00' }))) + ')');
    w.eval("logOpenen('aankoop')"); await slaap(30);
    const log = await rond(() => d.getElementById('aankopenScherm'), '.aankoopgroep .kopbalk'); w.eval('logSluiten()');
    /* Keuze Verpakking: drie groepen, standaard open. */
    w.eval("toonScherm('artikelen'); artikelOpenen(artikelen[0].id)"); await slaap(30);
    d.querySelector('#artikelAantal .keuzeknop').click(); await slaap(30);
    const verp = await rond(() => d.getElementById('keuze'), '.groeplijst > [role="group"] > .uitklapper');
    controle('alles in- en uitklappen: in de bovenste kop; standaard → alles dicht → standaard (Artikelen, Winkels, Recepten, een keuzelijst met een ingeklapte sectie, Doen met Gedaan standaard dicht, '
      + 'Aankopen met alleen vandaag open, Verpakking); niet tijdens zoeken en niet bij één kop',
      /^Alles:o+d* Standaard:d+ Alles:o+d*$/.test(art) && wnk === 'Alles:oo Standaard:dd Alles:oo' && /^Alles:o+d Standaard:d+ Alles:o+d$/.test(dn) && zoek
      && log === 'Alles:odd Standaard:ddd Alles:odd' && verp === 'Alles:ooo Standaard:ddd Alles:ooo' && eenKop && rec === 'Alles:oo Standaard:dd Alles:oo'
      && sec === 'Alles:od Standaard:dd Alles:od', [art, wnk, eenKop, rec, sec, dn, zoek, log, verp].join(' | '));
  }
  if (deel('5z95 app: paneel omlaag vegen aan de titelbalk sluit het')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const P = (type, y, el) => { if (!el) return; const e = new w.Event(type, { bubbles: true, cancelable: true }); e.pointerId = 7; e.clientY = y; e.button = 0; el.dispatchEvent(e); };
    const veeg = async (el, dy) => { const kop = d.querySelector('#keuze .kop'); P('pointerdown', 100, el || kop); P('pointermove', 100 + dy, kop); P('pointerup', 100 + dy, kop); await slaap(30); };
    const open = () => w.eval("keuzeLijst({ titel: 'Proef', secties: [{ opties: [{ id: '1', naam: 'a' }] }], kies: () => {} })");
    /* Elke stap begint met een open paneel: een stap die het onterecht sluit, laat de volgende niet vastlopen. */
    const zeker = async () => { if (!d.getElementById('keuze')) { open(); await slaap(20); } };
    open(); await slaap(20);
    await veeg(null, 30); const kort = !!d.getElementById('keuze') && !d.querySelector('#keuze .paneel').style.transform;
    await zeker(); await veeg(d.querySelector('#keuze .kruis'), 150); const vanKnop = !!d.getElementById('keuze');
    /* Omhoog: veert een kwart mee, hooguit 16 px, en terug bij loslaten; sluit niet. */
    await zeker(); const kop = d.querySelector('#keuze .kop'), pn = d.querySelector('#keuze .paneel');
    P('pointerdown', 100, kop); P('pointermove', 80, kop); const veer1 = pn.style.transform; P('pointermove', -100, kop); const veer2 = pn.style.transform;
    P('pointerup', -100, kop); await slaap(30); const veer = [veer1, veer2, pn.style.transform, !!d.getElementById('keuze')].join();
    await zeker(); await veeg(null, 150); const lang = !d.getElementById('keuze');
    /* Een paneel met een wijziging: vegen vraagt eerst "Wijzigingen opslaan?" (zoals het kruisje). */
    w.eval("bewerkPaneel({ titel: 'Ingrediënt', naam: 'Ui', opslaan: () => true })"); await slaap(20);
    const nv = d.getElementById('bewerkNaam'); nv.value = 'Prei'; nv.dispatchEvent(new w.Event('input', { bubbles: true }));
    await veeg(null, 150); const vraag = /Wijzigingen opslaan/.test((d.querySelector('#keuze h3') || {}).textContent || '');
    controle('paneel: omlaag vegen aan de titelbalk sluit (ver genoeg), kort vegen veert terug, niet vanaf een knop; met een wijziging eerst "Wijzigingen opslaan?"',
      kort && vanKnop && lang && vraag, [kort, vanKnop, lang, vraag].join());
    /* Het leesvenster: bovenin het volle oog (zoals Doen), geen lijntjesoog. */
    w.eval("notitiePaneel({ naam: 'Proef', notitie: 'n' }, document.createElement('div'))"); await slaap(20);
    { const s = d.querySelector('#keuze .leesplek svg path'); controle('leesvenster: het volle oog (gevuld, geen lijn)', !!s && s.getAttribute('fill') !== null && s.getAttribute('fill') !== 'none', s && s.outerHTML); }
    { const oud = d.getElementById('keuze'); if (oud) oud.remove(); }
    controle('paneel: omhoog vegen veert een klein stukje mee (een kwart, hooguit 16 px) en terug, sluit niet', veer === 'translateY(-5px),translateY(-16px),,true', veer);
    /* Zoals Doen: voorbij een derde van de hoogte sluit het; daaronder niet (jsdom heeft geen opmaak: een hoogte van 300). */
    /* Eerst het open "Wijzigingen opslaan?" weg: een vers paneel. Een rustige veeg: 500 ms (een eigen klok). */
    { const oud = d.getElementById('keuze'); if (oud) oud.remove(); }
    let nu = 0; w.performance.now = () => nu;
    const rustig = async (dy) => {
      const kp = d.querySelector('#keuze .kop'); d.querySelector('#keuze .paneel').getBoundingClientRect = () => ({ top: 400, bottom: 700, height: 300 });
      P('pointerdown', 100, kp); nu += 500; P('pointermove', 100 + dy, kp); P('pointerup', 100 + dy, kp); await slaap(30);
    };
    await zeker(); await rustig(80); const derdeNiet = !!d.getElementById('keuze');
    await zeker(); await rustig(110); const derdeWel = !d.getElementById('keuze');
    /* Een snelle veeg (60 px in 20 ms) sluit wel, ook onder een derde. */
    await zeker(); { const kp = d.querySelector('#keuze .kop'); d.querySelector('#keuze .paneel').getBoundingClientRect = () => ({ top: 400, bottom: 700, height: 300 });
      P('pointerdown', 100, kp); nu += 20; P('pointermove', 160, kp); P('pointerup', 160, kp); await slaap(30); }
    const snelDicht = !d.getElementById('keuze');
    /* Omhoog op een paneel dat op zijn hoogste staat: het groeit mee en blijft dan het hele scherm onder de kop. */
    await zeker(); const pv = d.querySelector('#keuze .paneel'), kv = d.querySelector('#keuze .kop');
    pv.style.maxHeight = '500px'; pv.getBoundingClientRect = () => ({ top: 260, bottom: 760, height: 500 });
    const volH = w.innerHeight - Math.round(d.querySelector('header').getBoundingClientRect().bottom + 8);
    P('pointerdown', 300, kv); nu += 300; P('pointermove', 200, kv); const groeit = pv.style.height;
    P('pointerup', 200, kv); await slaap(30);
    const kVol = d.getElementById('keuze');
    const vol = [groeit, pv.classList.contains('vol'), pv.style.height, kVol && kVol.style.getPropertyValue('--boven') === (w.innerHeight - volH) + 'px', !!kVol].join();
    /* Vol: de hoogte in CSS (gaat mee met toetsenbord en draaien), niet vast in px. */
    const regel = [...d.styleSheets].flatMap((s) => [...s.cssRules]).find((r) => r.selectorText === '#keuze .paneel.vol');
    controle('paneel: op zijn hoogste omhoog vegen maakt het groter (meegroeiend) en daarna het hele scherm onder de kop, via CSS',
      vol === '600px,true,,true,true' && !!regel && /100dvh/.test(regel.style.height), vol + ' | ' + (regel && regel.cssText));
    controle('paneel: sluiten voorbij een derde van de hoogte (300 hoog: 80 niet, 110 wel) of na een snelle veeg, zoals Doen',
      derdeNiet && derdeWel && snelDicht, [derdeNiet, derdeWel, snelDicht].join());
  }
  if (deel('5z97 instellingen: donkere modus: instelling, stand, onthouden en inlezen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    /* Wat de volgende start zou tonen (het kopscript met de onthouden instelling): D of L. */
    const bijStart = () => { const h = d.documentElement, was = h.classList.contains('donker'); h.classList.remove('donker');
      w.eval(d.head.querySelector('script').textContent); const uit = h.classList.contains('donker') ? 'D' : 'L'; h.classList.toggle('donker', was); return uit; };
    const html = d.documentElement, rij = (id) => !d.getElementById(id).closest('.rij').hidden;
    const kies = async (id, tekst) => { d.getElementById(id).click(); await slaap(20);
      [...d.querySelectorAll('#keuze .optie')].find((o) => o.textContent.trim() === tekst).click(); await slaap(30); };
    d.getElementById('tab-instellingen').click(); await slaap(30);
    const std = [d.getElementById('donkerModus').textContent.trim(), html.classList.contains('donker'), html.classList.contains('klaar'),
      rij('donkerVan'), rij('donkerTot'), rij('donkerSchuif')].join();
    d.getElementById('donkerModus').click(); await slaap(20);
    const keuzes = [...d.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim()).join(); w.eval('sluitKeuze()'); await slaap(20);
    await kies('donkerModus', 'Systeem');
    const sys = w.__media['(prefers-color-scheme: dark)'], sysD = html.classList.contains('donker');
    sys.matches = false; sys.l.forEach((f) => f()); const sysL = html.classList.contains('donker');
    sys.matches = true; sys.l.forEach((f) => f()); const systeem = sysD + '/' + sysL + '/' + html.classList.contains('donker');
    await kies('donkerModus', 'Aan');
    /* Terug in de app: opnieuw uitgerekend (de timer kan stil gestaan hebben). */
    html.classList.remove('donker'); d.dispatchEvent(new w.Event('visibilitychange')); await slaap(20);
    const terug = html.classList.contains('donker');
    const aan = [html.classList.contains('donker'), JSON.stringify(await w.eval("kvGet('donker')")), bijStart(), w.eval('donkerTimer')].join(' ');
    /* Tijdstip: donker vanaf het huidige half uur, licht een uur later → nu donker; licht vanaf het huidige half uur → nu licht. */
    const half = w.eval('const n = new Date(); Math.floor((n.getHours() * 60 + n.getMinutes()) / 30) * 30'), u = (m) => w.eval('uurTekst(' + (m % 1440) + ')');
    await kies('donkerModus', 'Tijdstip');
    const tijdRijen = [rij('donkerVan'), rij('donkerTot'), rij('donkerSchuif'), d.getElementById('donkerVan').textContent.trim(), d.getElementById('donkerTot').textContent.trim()].join();
    d.getElementById('donkerVan').click(); await slaap(20);
    const vanLijst = [...d.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim()); w.eval('sluitKeuze()'); await slaap(20);
    const gelijk = vanLijst.length + '/' + vanLijst.includes('07:00') + '/' + vanLijst.includes('21:00');
    await kies('donkerVan', u(half)); await kies('donkerTot', u(half + 60));
    const tijdD = html.classList.contains('donker') + '/' + (w.eval('donkerTimer') > 0) + '/' + bijStart();
    await kies('donkerVan', u(half + 120)); await kies('donkerTot', u(half));
    const tijdL = html.classList.contains('donker') + '/' + bijStart();
    await kies('donkerModus', 'Zon');
    const zon = [rij('donkerVan'), rij('donkerSchuif'), d.getElementById('donkerSchuif').textContent.trim()].join();
    d.getElementById('donkerSchuif').click(); await slaap(20);
    const schuif = [...d.querySelectorAll('#keuze .optie')].map((o) => o.textContent.trim()).join(); w.eval('sluitKeuze()'); await slaap(20);
    await kies('donkerSchuif', '+30 min');
    const bewaard = JSON.stringify(await w.eval("kvGet('donker')"));
    await kies('donkerModus', 'Uit');
    const uit = html.classList.contains('donker') + '/' + bijStart() + '/' + w.eval('donkerTimer');
    await w.eval('afmelden(true)'); await slaap(50);
    const naAfmelden = w.localStorage.getItem('thuis-donker');
    controle('donkere modus: Uit standaard (licht, pagina zichtbaar), keuzes Uit/Aan/Systeem/Tijdstip/Zon; Systeem volgt de telefoon (ook als die wisselt); Aan → donker, ook na terugkomen in de app, bewaard en onthouden voor de start; '
      + 'Tijdstip toont Donker vanaf 21:00 en Licht vanaf 07:00 (niet dezelfde tijd te kiezen), nu binnen → donker met timer, nu buiten → licht; Zon toont Verschuiving −60…+60; Uit → licht zonder timer; afmelden wist de onthouden stand',
      std === 'Uit,false,true,false,false,false' && keuzes === 'Uit,Aan,Systeem,Tijdstip,Zon' && systeem === 'true/false/true' && terug
      && aan === 'true {"modus":"aan","van":1260,"tot":420,"schuif":0} D 0' && tijdRijen === 'true,true,false,21:00,07:00'
      && gelijk === '47/false/true' && naAfmelden === null && tijdD === 'true/true/D' && tijdL === 'false/L' && zon === 'false,true,0 min'
      && schuif === '−60 min,−45 min,−30 min,−15 min,0 min,+15 min,+30 min,+45 min,+60 min' && /"modus":"zon".*"schuif":30/.test(bewaard) && uit === 'false/L/0',
      [std, keuzes, systeem, terug, aan, tijdRijen, gelijk, naAfmelden, tijdD, tijdL, zon, schuif, bewaard, uit].join(' | '));
    /* Bij het openen ingelezen: Aan uit de opslag → donker. */
    const w2 = await start(onedrive(BEGIN), { donker: { modus: 'aan', van: 1260, tot: 420, schuif: 0 } }); await rust(300);
    const voorTab = w2.document.documentElement.classList.contains('donker');
    w2.document.getElementById('tab-instellingen').click(); await slaap(30);
    const ingelezen = voorTab + '/' + w2.document.getElementById('donkerModus').textContent.trim();
    controle('donkere modus: bij het openen ingelezen (Aan → donker)', ingelezen === 'true/Aan', ingelezen);
  }
  if (deel('5z67g artikelen: eenheid kiezen en suggesties bij de hoeveelheid')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'ker29', velden: { naam: 'Kerstbrood' } }, { actie: 'ingredient', soort: 'recept', id: 'ker29', ingredient: 'oli29', naam: 'Olie', aantal: '1' }, { actie: 'nieuw', soort: 'artikel', id: 'sui29', velden: { naam: 'Suiker', soort: 'eenmalig', op: '2026-11-30T08:00' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('ker29')"); await slaap(30);
    [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === 'Olie').querySelector('.icoon').click(); await slaap(20);
    const hv = d.getElementById('bewerkHoeveel'), knop = d.querySelector('#bewerkHoeveel + .eenhknop');
    const leeg = knop.textContent;
    hv.focus(); hv.value = '2 e'; hv.dispatchEvent(new w.Event('input')); await slaap(20);
    const lijst = d.getElementById('tagLijst'), sug = lijst.hidden ? 'dicht' : [...lijst.querySelectorAll('.tagoptie')].map((b) => b.textContent).join(',');
    /* De focus blijft in het veld: indrukken van een optie (muis of vinger) doet niets met de focus. */
    const houd = ['pointerdown', 'mousedown'].every((t) => { const e = new w.MouseEvent(t, { bubbles: true, cancelable: true }); lijst.querySelector('.tagoptie').dispatchEvent(e); return e.defaultPrevented; });
    controle('lijstje: een optie indrukken houdt de focus in het veld (pointerdown en mousedown)', houd);
    lijst.querySelector('.tagoptie').click(); await slaap(20);
    const na = hv.value + '/' + knop.textContent + '/' + lijst.hidden;
    /* Daarna toont het lijstje tags voor een ander veld: het verlaten van het hoeveelheidsveld laat dat staan. */
    hv.value = '2 e'; hv.dispatchEvent(new w.Event('input')); await slaap(20);
    w.eval("lijstje.open('tags'); lijstje.optie({ naam: 'x', klik: () => {} }); lijstje.toon(document.getElementById('bewerkHoeveel'), true)");
    hv.blur(); hv.dispatchEvent(new w.Event('blur')); await slaap(250);
    const tagsBlijven = !lijst.hidden; lijst.hidden = true;
    hv.value = '2 el'; hv.dispatchEvent(new w.Event('input'));
    knop.click(); await slaap(20);
    const koppen = [...d.querySelectorAll('#keuze .uitklapper span:first-child')].map((x) => x.textContent).join(',');
    const wacht = !!d.getElementById('keuzeWacht');
    [...d.querySelectorAll('#keuze .groeplijst .optie')].find((o) => o.textContent === 'g')?.click(); await slaap(20);
    const gekozen = d.getElementById('bewerkHoeveel').value + '/' + d.querySelector('#bewerkHoeveel + .eenhknop').textContent;
    d.querySelector('#keuze .knop')?.click(); await slaap(30);
    const bewaard = w.eval("receptOpId.get('ker29').ingredienten.find((x) => x.naam === 'Olie').hoeveel");
    w.eval("receptDicht(true)"); await slaap(20);
    /* Artikel bewerken (eenmalig op de lijst: Deze keer): de knop zet de eenheid in het veld; bewaard pas bij Opslaan. */
    w.eval("scherm.filter = 'L'; tekenArtikelen(); artikelOpenen('sui29')"); await slaap(30);
    const wr = () => w.eval('wachtrij.length'), w0 = wr();
    const ah = d.getElementById('artikelHoeveel'); ah.value = '500'; ah.dispatchEvent(new w.Event('input'));
    d.querySelector('#artikelHoeveel + .eenhknop').click(); await slaap(20);
    [...d.querySelectorAll('#keuze .groeplijst .optie')].find((o) => o.textContent === 'g')?.click(); await slaap(30);
    const tussen = d.getElementById('artikelHoeveel').value + '/' + (w.eval("model.artikelen.get('sui29').hoeveel") || '-') + '/' + (wr() - w0);
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    const artikel = w.eval("model.artikelen.get('sui29').hoeveel") === '500 g';
    controle('hoeveelheid: eenheidknop naast het veld ("eenheid" zonder), "2 e" → suggestie el · eetlepel, tik → "2 el"; knop opent Eenheid met koppen Lepels, Gewicht, Inhoud, Overig over het paneel; g → "2 g", bewaard; in Artikel bewerken zet de knop de eenheid in het veld en bewaart pas Opslaan',
      leeg === 'eenheid' && sug === 'eleetlepel' && na === '2 el/el/true' && koppen === 'Lepels,Gewicht,Inhoud,Overig' && wacht && gekozen === '2 g/g' && tagsBlijven && bewaard === '2 g' && tussen === '500 g/-/0' && artikel,
      [leeg, sug, na, tagsBlijven, koppen, wacht, gekozen, bewaard, tussen, artikel].join(' | '));
  }
  if (deel('5z66z artikelen: half en heel')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'brd09', velden: { naam: 'Brood', soort: 'wekelijks' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, 'half brood'); await typEnter(w, vak, 'een half pond kaas'); vak.blur(); await slaap(20);
    const rij = (n) => [...d.querySelectorAll('#lijst .item')].find((r) => r.querySelector('.naam > span').textContent === n);
    const b1 = w.eval("const r = model.artikelen.get('brd09'); [r.verp, !!r.op, artikelen.filter((x) => /brood/i.test(x.naam)).length].join()") + '/' + rij('Brood').querySelector('.aantal').textContent;
    const k1 = w.eval("const a = artikelen.find((x) => x.sleutel === 'kaas'); a.naam + ':' + (a.verp || '-') + ':' + a.hoeveelEigen");
    w.eval("artikelOpenen('brd09')"); await slaap(20);
    const r = d.getElementById('artikelAantal'), knoppen = r.classList.contains('zondergetal') ? 'none' : 'flex';
    kiesVerp(d, '#artikelAantal .keuzeknop', 'pak');
    const na = r.classList.contains('zondergetal') ? 'none' : 'flex';
    w.eval('artikelDicht()'); await slaap(20);
    controle('half en heel: "half brood" = Brood (geen tweede artikel), verpakking half, op de lijst "half"', b1 === 'half,true,1/half', b1);
    controle('half en heel: "een half pond kaas" blijft 250 g kaas', /^kaas:-:250 g$/i.test(k1), k1);
    controle('half en heel: in Artikel bewerken bij half geen teller, bij pak wel', knoppen === 'none' && na !== 'none', knoppen + '/' + na);
  }
  if (deel('5z67a app: half met aantal 2, alleen notitie, drie eieren, winkelmand')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'las29', velden: { naam: 'Lasagne' } }, { actie: 'ingredient', soort: 'recept', id: 'las29', ingredient: 'bla29', naam: 'Bladen', aantal: '1', verp: 'pak' }," +
      " { actie: 'nieuw', soort: 'artikel', id: 'bla29', velden: { naam: 'Bladen', soort: 'regelmatig' } }, { actie: 'nieuw', soort: 'artikel', id: 'brd29', velden: { naam: 'Brood', soort: 'eenmalig', aantal: '2', verp: 'half' } }," +
      " { actie: 'nieuw', soort: 'artikel', id: 'bot29', velden: { naam: 'Boter', soort: 'wekelijks', hoeveel: '250,50 g' } }, { actie: 'nieuw', soort: 'artikel', id: 'mlk29', velden: { naam: 'Havermelk', soort: 'wekelijks', verp: 'pak', op: '2026-12-05T09:00' } }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const vak = d.getElementById('invoerTekst');
    /* 3: half met aantal 2 (oud bestand): openen en sluiten vraagt niets. */
    w.eval("artikelOpenen('brd29')"); await slaap(20);
    const gewijzigd = w.eval('bwGewijzigd()');
    w.eval('artikelDicht()'); await slaap(20);
    controle('half (aantal 2 uit een oud bestand) openen: niets gewijzigd, dus geen vraag', gewijzigd === false);
    /* 4: alleen de notitie wijzigen laat de hoeveelheid precies zo. */
    w.eval("artikelOpenen('bot29')"); await slaap(20);
    const nt = d.getElementById('artikelNotitie'); nt.value = 'ongezouten'; nt.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('alleen de notitie wijzigen stuurt geen andere hoeveelheid mee ("250,50 g" blijft)', w.eval("model.artikelen.get('bot29').hoeveel") === '250,50 g', w.eval("model.artikelen.get('bot29').hoeveel"));
    /* 5: "drie eieren" in een recept = 3 stuks. */
    w.eval("receptOpenen('las29')"); await slaap(20);
    await typEnter(w, vak, 'drie eieren'); vak.blur(); await slaap(20);
    controle('"drie eieren" in een recept = eieren, 3 stuks', w.eval("receptOpId.get('las29').ingredienten.filter((x) => /eieren/i.test(x.naam)).map((x) => x.naam + ':' + x.hoeveel).join()") === 'eieren:3 stuk');
    w.eval('receptDicht(true)'); await slaap(20);
    /* 7: in de winkelmand staat de verpakking ook bij 1, zoals de schermlezer zegt. */
    d.getElementById('tab-boodschappen').click(); await slaap(30);
    const rij = () => [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => r.querySelector('.nm').firstChild.textContent === 'Havermelk');
    rij().querySelector('.vinkrond').click(); await slaap(1700); await rust(300);
    const r = rij();
    const tekst = r && r.querySelector('.aantal') ? r.querySelector('.aantal').textContent : 'geen', lees = r ? r.querySelector('.vinkrond').getAttribute('aria-label') : '';
    controle('in de winkelmand "1 pak" bij Havermelk, en de schermlezer zegt hetzelfde', tekst === '1 pak' && /^1 pak Havermelk/.test(lees), tekst + ' / ' + lees);
  }
  if (deel('5z67b doen: actie terugzetten na verwijderen houdt vast, belangrijk en maanddag')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'hu009', velden: { naam: 'Huur', datum: '2026-01-31', herhaal: 'maand', maanddag: '31', vast: '1', ster: '1' } }])");
    d.getElementById('tab-doen').click(); await slaap(20);
    w.eval("actieOpenen('hu009')"); await slaap(20);
    const nt = d.getElementById('actieNotitie'); nt.value = 'via bank'; nt.dispatchEvent(new w.Event('input'));
    w.eval("handelen([{ actie: 'weg', soort: 'actie', id: 'hu009' }])"); await slaap(50);
    const m = d.getElementById('m-weg-hu009');
    [...m.querySelectorAll('button')].find((b) => /Terugzetten/.test(b.textContent)).click(); await slaap(50);
    const r = w.eval("(() => { const r = model.acties.get('hu009'); return r ? [r.notitie, r.vast, r.ster, r.maanddag, r.herhaal].join() : 'weg'; })()");
    controle('actie terugzetten na verwijderen: notitie zoals ingevuld, en vast, belangrijk en maanddag blijven', r === 'via bank,1,1,31,maand', r);
  }
  if (deel('5z66a app: een ander formaat: één keer per beeldje, alle taken')) {
    const w = await start(onedrive('artikel;Melk\n')); await rust(300);
    w.eval('window.__h = 0; { const h = lijstje.herplaats; lijstje.herplaats = function () { window.__h++; return h.apply(this, arguments); }; }');
    for (let i = 0; i < 3; i++) w.dispatchEvent(new w.Event('resize'));
    await slaap(50);
    controle('drie keer resize kort na elkaar: het lijstje één keer herplaatst', w.eval('window.__h') === 1, String(w.eval('window.__h')));
    w.close();
  }
  if (deel('5z66t2 sync: kopie in een ouder formaat zonder omzetting: keuzes (winkel) blijven')) {
    const od = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\n');
    const id = JSON.parse(od.bestanden['thuis.json'].tekst).winkels ? Object.keys(JSON.parse(od.bestanden['thuis.json'].tekst).winkels)[0] : '';
    const oud = { formaat: '1352900-001', tekst: JSON.stringify({ versie: '1352900-001', winkels: {} }), eTag: 'x' };
    const w = await start(od, { kopie: oud, winkel: id }); await rust(1500);
    controle('ouder formaat (na een update): de gekozen winkel blijft staan', w.eval('boodschappenStand.id') === id && !!id, w.eval('boodschappenStand.id') + ' / ' + id);
    w.close();
  }
  if (deel('5z66a2 doen: openklappen schuift het blok in beeld')) {
    let regels = '';
    for (let i = 0; i < 3; i++) regels += 'actie;Klus ' + i + ';klaar=2026-11-0' + (i + 1) + 'T10:00\n';
    const w = await start(onedrive(regels + 'actie;Open\n')), d = w.document; await rust(300);
    w.eval("toonScherm('doen'); doen.filter = 'alles'; doen.gedaanOpen = false; tekenDoen()"); await slaap(20);
    /* jsdom heeft geen opmaak: het midden 500 hoog, het blok Gedaan van 400 tot 700 (deels onder de rand). */
    w.eval("{ const m = $('midden'); m.getBoundingClientRect = () => ({ top: 0, bottom: 500, height: 500 });" +
      " Object.defineProperty(m, 'scrollTop', { get() { return this.__st || 0; }, set(v) { this.__st = Math.max(0, v); }, configurable: true }); }" +
      "Element.prototype.getBoundingClientRect = function () { return this.id === 'gedaan' ? { top: 400 - $('midden').scrollTop, bottom: 700 - $('midden').scrollTop, height: 300 } : { top: 0, bottom: 0, height: 0 }; }");
    d.getElementById('midden').scrollTop = 0;
    d.querySelector('#gedaan .kopbalk').click(); await slaap(100);
    controle('Gedaan openklappen: het blok schuift in beeld (onderkant boven de rand)', d.getElementById('midden').scrollTop === 214, String(d.getElementById('midden').scrollTop));
    const voor = d.getElementById('midden').scrollTop;
    d.querySelector('#gedaan .kopbalk').click(); await slaap(100);
    controle('dichtklappen schuift niet', d.getElementById('midden').scrollTop === voor);
    w.close();
  }
  if (deel('5z66u doen: Gedaan per "Lijsten per" met Toon meer')) {
    let regels = '';
    for (let i = 0; i < 60; i++) regels += 'actie;Klus ' + String(i).padStart(2, '0') + ';klaar=2026-11-' + String(1 + (i % 28)).padStart(2, '0') + 'T10:00\n';
    const w = await start(onedrive(regels)), d = w.document; await rust(300);
    w.eval("toonScherm('doen'); doen.filter = 'alles'; doen.gedaanOpen = true; tekenDoen()"); await slaap(20);
    const rijen = () => d.querySelectorAll('#gedaan .actierij').length;
    const meer = () => d.querySelector('#gedaan .meerb');
    controle('Gedaan: 50 regels en Toon meer (nog 10)', rijen() === 50 && !!meer() && meer().textContent === 'Toon meer (nog 10)', rijen() + ' ' + (meer() && meer().textContent));
    meer().click(); await slaap(20);
    controle('… een tik: alle 60, geen knop meer', rijen() === 60 && !meer(), String(rijen()));
    w.close();
  }
  if (deel('5z66n doen: Gedaan leegmaken en de dubbele vink')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'gl001', velden: { naam: 'Lamp', klaar: '2026-11-01T10:00' } }, { actie: 'nieuw', soort: 'actie', id: 'gl002', velden: { naam: 'Band', klaar: '2026-11-02T10:00' } }, { actie: 'nieuw', soort: 'actie', id: 'gl003', velden: { naam: 'Open' } }])");
    w.eval("toonScherm('doen'); doen.filter = 'alles'; doen.gedaanOpen = true; tekenDoen()"); await slaap(20);
    const knop = d.querySelector('#gedaan .kopbalk .gedaanleeg');
    const ic = w.eval("[veegActies(document.querySelector('#gedaan .actierij')).rechtsIc, veegActies(document.querySelector('.actierij[data-id=\"gl003\"]')).rechtsIc || 'r', !!VEEG_ICOON.dubbel].join()");
    knop.click(); await slaap(30);
    /* Eerst de vraag; Nee laat alles staan, Ja maakt leeg. */
    const vraag = d.getElementById('keuze') ? [d.querySelector('#keuze h3').textContent, d.querySelector('#keuze .paneeltekst').textContent, [...d.querySelectorAll('#keuze .bewerkknoppen .knop')].map((b) => b.textContent).join('|')].join(' / ') : '';
    [...d.querySelectorAll('#keuze .knop')].find((b) => b.textContent === 'Nee').click(); await slaap(20);
    const naNee = w.eval("[model.acties.has('gl001'), model.acties.has('gl002')].join()");
    d.querySelector('#gedaan .kopbalk .gedaanleeg').click(); await slaap(20);
    [...d.querySelectorAll('#keuze .knop')].find((b) => b.textContent === 'Ja').click(); await slaap(30);
    const na = w.eval("[model.acties.has('gl001'), model.acties.has('gl002'), model.acties.has('gl003'), !!document.getElementById('gedaan')].join()");
    const mel = [...d.querySelectorAll('.melding')].find((m) => /Gedaan leeggemaakt/.test(m.textContent));
    mel.querySelector('.knop').click(); await slaap(30);
    const terug = w.eval("[model.acties.has('gl001'), model.acties.has('gl002'), (model.acties.get('gl001') || {}).klaar].join()");
    controle('Gedaan: knop in de kop vraagt eerst ("2 acties uit Gedaan halen?", Nee laat staan), Ja maakt alle afgeronde acties leeg (open blijft), Ongedaan maken zet ze terug; naar rechts vegen bij Gedaan: dubbele vink',
      !!knop && knop.getAttribute('aria-label') === 'Gedaan leegmaken' && !!knop.querySelector('rect') && !knop.innerHTML.includes('M4 7h16') && ic === 'dubbel,r,true' && vraag === '2 acties uit Gedaan halen? / In Afgerond blijven de naam en de datum staan. / Nee|Ja' && naNee === 'true,true' && na === 'false,false,true,false' && terug === 'true,true,2026-11-01T10:00', [!!knop, ic, vraag, naNee, na, terug].join(' | '));
  }
  if (deel('5z66m app: terug op Artikelen: Thuis afsluiten?')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const terug = async () => { w.history.back(); await slaap(80); };
    const tab = () => [...d.querySelectorAll('nav button')].find((x) => x.getAttribute('aria-current') === 'page').dataset.scherm;
    const vraag = () => { const k = d.getElementById('keuze'); return k ? [k.querySelector('h3').textContent, (k.querySelector('h3 b') || {}).textContent, [...k.querySelectorAll('.bewerkknoppen .knop')].map((x) => x.textContent).join('|')].join(',') : ''; };
    d.getElementById('tab-winkels').click(); await slaap(30);
    await terug(); const s1 = [tab(), vraag()].join();
    await terug(); const s2 = vraag();
    [...d.querySelectorAll('#keuze .knop')].find((x) => x.textContent === 'Nee').click(); await slaap(30);
    const s3 = [tab(), vraag()].join();
    let s3x = '';
    const laag = () => String(w.eval('basisLaag !== null'));
    s3x = laag();
    controle('Nee: de onderste laag weer terug (blijven)', s3x === 'true');
    await terug(); const s4 = [vraag(), laag()].join(); // de vraag zonder eigen stap: nog eens terug sluit de app
    await terug();
    controle('de vraag heeft geen eigen stap: nog eens terug sluit hem niet zelf (de app gaat dicht)', vraag() === 'Thuis afsluiten?,Thuis,Nee|Ja' && laag() === 'false', vraag() + ' ' + laag());
    d.querySelector('#keuze .kruis').click(); await slaap(30);
    const s5 = [tab(), vraag(), laag()].join();
    await terug(); [...d.querySelectorAll('#keuze .knop')].find((x) => x.textContent === 'Ja').click(); await slaap(80);
    const s6 = laag();
    controle('terug: van een ander tabblad naar Artikelen (geen vraag); op Artikelen "Thuis afsluiten?" (Thuis vet) met Nee | Ja, zonder eigen stap; Nee en het kruisje: blijven (onderste laag terug); Ja: verder terug',
      s1 === 'artikelen,' && s2 === 'Thuis afsluiten?,Thuis,Nee|Ja' && s3 === 'artikelen,' && s3x === 'true' && s4 === 'Thuis afsluiten?,Thuis,Nee|Ja,false' &&
      s5 === 'artikelen,,true' && s6 === 'false', [s1, s2, s3, s3x, s4, s5, s6].join(' | '));
    /* Op de telefoon (geen muis): alleen Nee; afsluiten is nog eens terug. */
    w.eval("matchMedia = () => ({ matches: false, addEventListener() {} }); basisLaagOpen()");
    await terug(); controle('telefoon: alleen Nee (afsluiten = nog eens terug)', vraag() === 'Thuis afsluiten?,Thuis,Nee', vraag());
    w.close();
  }
  if (deel('5z66l app: naar links vegen: het oog van Doen')) {
    const w = await start(onedrive(BEGIN));
    const r = w.eval("[VEEG_ICOON.not.includes('M2 12s3.6-7 10-7'), VEEG_ICOON.not.includes('M9 10h6'), VEEG_ICOON.leeg === ''].join()");
    controle('naar links vegen: het oog (geen blaadje), nooit grijs; zonder paneel geen icoon', r === 'true,false,true', r);
  }
  if (deel('5z66k doen: Doen, filter Alles: inklapkop "Acties"')) {
    const w = await start(onedrive(BEGIN)), d = w.document;
    w.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'aq001', velden: { naam: 'Lamp vervangen' } }, { actie: 'nieuw', soort: 'actie', id: 'aq002', velden: { naam: 'Band plakken' } }])");
    w.eval("toonScherm('doen'); doen.filter = 'alles'; tekenDoen()"); await slaap(20);
    const kop = () => d.querySelector('#doenLijst .kopbalk'), rijen = () => d.querySelectorAll('#doenLijst .actierij').length;
    const s1 = [kop().textContent.replace(/\s+/g, ' ').trim(), klapStand(kop()), rijen()].join();
    kop().click(); await slaap(20);
    const s2 = [klapStand(kop()), rijen()].join();
    w.eval("tekenDoen()"); const s3 = [klapStand(kop()), rijen()].join();
    const zk = d.getElementById('doenTekst'); zk.value = 'lamp'; zk.dispatchEvent(new w.Event('input')); await slaap(20);
    const s4 = [klapStand(kop()), rijen()].join(); zk.value = ''; zk.dispatchEvent(new w.Event('input'));
    controle('Doen, Alles: kop "Acties" met het aantal; dicht blijft dicht; tijdens zoeken open', s1 === 'Acties2,true,2' && s2 === 'false,0' && s3 === 'false,0' && s4 === 'true,1', [s1, s2, s3, s4].join(' | '));
  }
  if (deel('5z66i app: meldingen blijven staan, alleen Ongedaan maken gaat vanzelf weg')) {
    const w = await start(onedrive(BEGIN)), d = w.document;
    w.eval("sluitMelding('m-test1', 'Blijft staan.'); melding('m-test2', 'Ook.', []); ongedaanMelding('Gaat weg.', () => {})");
    await slaap(10 * 60e3);
    controle('meldingen: met Sluiten of zonder knoppen na 10 minuten nog in beeld, Ongedaan maken vanzelf weg', !!d.getElementById('m-test1') && !!d.getElementById('m-test2') && d.querySelectorAll('#meldingen .melding').length === 2, d.querySelectorAll('#meldingen .melding').length);
  }
  if (deel('5z66h app: tijdelijke melding haalt een nieuwere met dezelfde naam niet weg')) {
    const od = onedrive('artikel;Melk;soort=wekelijks\n'); const w = await start(od); await rust(800); const d = w.document;
    const duur = w.eval('ONGEDAAN');
    w.eval("melding(M.lokaal, 'Backup opgeslagen', [], 'info'); meldingTijdelijk(M.lokaal)");
    await slaap(Math.round(duur / 2));
    w.eval("melding(M.lokaal, 'Geen toegang tot de map', [], 'fout')");
    await slaap(Math.round(duur / 2) + 400);
    const m = d.getElementById('m-lokaal');
    controle('tijdelijke melding: de nieuwere foutmelding met dezelfde naam blijft staan', !!m && /Geen toegang/.test(m.textContent), m && m.textContent);
    w.eval("meldingTijdelijk(M.lokaal)"); await slaap(duur + 300);
    controle('tijdelijke melding: zonder nieuwere wel weg na de tijd', !d.getElementById('m-lokaal'));
    w.close();
  }
  if (deel('5z66c sync: oude bezig-bestandjes opgeruimd bij de dagbackup')) {
    const od = onedrive('artikel;Melk\n');
    od.zet('thuis_bezig_ab12cd34_Oud.json', '{}'); od.bestanden['thuis_bezig_ab12cd34_Oud.json'].gewijzigd = new Date(Date.now() - 40 * 86400000).toISOString();
    od.zet('thuis_klok_cd34ef56.json', '{}');
    const w = await start(od); await rust(1500);
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(2600);
    controle('dagbackup: bezig-bestandje van 40 dagen oud weg, recent klokbestandje blijft', !od.bestanden['thuis_bezig_ab12cd34_Oud.json'] && !!od.bestanden['thuis_klok_cd34ef56.json'] && Object.keys(od.bestanden).some((n) => /^backups\/thuis_backup_/.test(n)), Object.keys(od.bestanden).join());
    w.close();
  }
  if (deel('5z66b sync: naar de achtergrond met een wachtrij: meteen versturen, ook tijdens de wachttijd')) {
    const od = onedrive('artikel;Melk\n');
    const w = await start(od); await rust(1500);
    let verborgen = false; Object.defineProperty(w.document, 'hidden', { get: () => verborgen, configurable: true });
    od.netwerkFout = 1;
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa01', velden: { naam: 'Kaas', soort: 'eenmalig' } }])"); await rust(2600);
    const fout = w.eval('sync.fout');
    verborgen = true; w.document.dispatchEvent(new w.Event('visibilitychange')); await slaap(600); await rust(1500);
    controle('naar de achtergrond na een mislukte ronde: meteen verstuurd, niet na de wachttijd', !!fout && /Kaas/.test(R(od.bestanden['thuis.json'].tekst)) && w.eval('wachtrij.length') === 0, JSON.stringify([fout, w.eval('wachtrij.length')]));
    w.close();
  }
  if (deel('5z67 sync: netwerkfouten: vastgelopen download, upload gelukt maar antwoord kwijt')) {
    const odN = onedrive('winkel;Plus\nartikel;Melk;ligt=Plus;op=2026-11-20T10:00\n');
    const wN = await start(odN); await rust(1500); const dN = wN.document;
    /* 1. De ander schreef iets; bij ons blijft de download hangen: binnen de tijdsgrens een fout, niets kapot. */
    { const j = JSON.parse(odN.bestanden['thuis.json'].tekst); j.artikelen.kaa01 = { naam: 'Kaas', soort: 'eenmalig' }; odN.zet('thuis.json', JSON.stringify(j)); }
    odN.hangDownload = true;
    wN.eval('planSync(0)'); await rust(11500);
    controle('vastgelopen download: na de tijdsgrens een fout (geen eeuwig "Bezig…"), lijst blijft staan', !wN.eval('sync.bezig') && !!wN.eval('sync.fout') && wN.eval("artikelen.some((a) => a.naam === 'Melk')"), wN.eval('sync.fout'));
    wN.eval('planSync(0, true)'); await rust(1500);
    controle('volgende ronde (direct; anders na de wachttijd): wel binnen (Kaas van de ander)', wN.eval("artikelen.some((a) => a.naam === 'Kaas')") && !wN.eval('sync.fout'), wN.eval('sync.fout'));
    /* 2. Afvinken; de upload lukt, het antwoord gaat verloren: de volgende ronde past de wachtrij nog eens toe, zonder dubbel. */
    odN.verliesAntwoord = true;
    wN.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'k7777', naam: 'Melk', tijd: tijdstipTekst(new Date()) }, { actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: a.op, nieuw: '' }, { actie: 'gekocht', soort: 'artikel', id: a.id, datum: tijdstipTekst(new Date()) }]); })()");
    await rust(2600);
    controle('antwoord kwijt: fout, wachtrij blijft', !!wN.eval('sync.fout') && wN.eval('wachtrij.length') === 3, wN.eval('sync.fout') + ' ' + wN.eval('wachtrij.length'));
    wN.eval('planSync(0, true)'); await rust(2000);
    const tk = R(odN.bestanden['thuis.json'].tekst);
    controle('volgende ronde: wachtrij leeg, één aankoop, één aankoopdag, geen botsing', wN.eval('wachtrij.length') === 0 && (tk.match(/^aankoop;/gm) || []).length === 1 && /^artikel;Melk;[^\n]*gekocht=\d{4}-\d\d-\d\dT\d\d:\d\d$/m.test(tk) && !dN.querySelector('[id^="m-botsing"]'), tk);
    /* 3. Notitie A → B, antwoord kwijt, de ander zet B → C: de herhaling slaat over, C blijft, geen botsing. */
    odN.verliesAntwoord = true;
    wN.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'notitie', oud: a.notitie || '', nieuw: 'B' }]); })()");
    await rust(2600);
    { const j = JSON.parse(odN.bestanden['thuis.json'].tekst); const id = Object.keys(j.artikelen).find((k) => j.artikelen[k].naam === 'Melk'); j.artikelen[id].notitie = 'C'; odN.zet('thuis.json', JSON.stringify(j)); }
    const meldingenVoor = dN.querySelectorAll('.melding').length;
    wN.eval('planSync(0, true)'); await rust(2000);
    const tk3 = R(odN.bestanden['thuis.json'].tekst);
    const log3 = (await wN.eval("kvGet('logboek')")) || [];
    controle('verloren antwoord + wijziging van de ander: C blijft, geen botsing, wachtrij leeg', /^artikel;Melk;[^\n]*notitie=C/m.test(tk3) && wN.eval('wachtrij.length') === 0 && !log3.some((r) => /intussen|botsing/.test(r)) && dN.querySelectorAll('.melding').length <= meldingenVoor && /"verwerkt"/.test(odN.bestanden['thuis.json'].tekst), JSON.stringify([tk3, log3.slice(-3), [...dN.querySelectorAll('.melding')].map((m) => m.textContent)]));
    wN.close();
  }
  if (deel('5z67z sync: zwak bereik: een trage download komt er wel; vastgelopen = "Trage verbinding", niet offline')) {
    const od = onedrive('artikel;Melk;soort=wekelijks;op=2026-11-20T10:00\n');
    const w = await start(od); await rust(1500); const d = w.document;
    { const j = JSON.parse(od.bestanden['thuis.json'].tekst); j.artikelen.kaa01 = { naam: 'Kaas', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(j)); }
    /* 5 stukken, elk na 3 s: 15 s in totaal, langer dan de oude vaste grens (10 s plus 1 s per 25 kB). */
    od.traagDownload = { stukken: 5, ms: 3000 };
    const n0 = od.verzoeken.length;
    w.eval('planSync(0)'); for (let k = 0; k < 8; k++) await slaap(2500); await rust(1500);
    const downloads = od.verzoeken.slice(n0).filter((v) => v.includes('download.test')).length;
    controle('trage maar levende download: komt in één keer binnen (Kaas), geen fout', w.eval("artikelen.some((a) => a.naam === 'Kaas')") && !w.eval('sync.fout') && downloads === 1,
      w.eval('sync.fout') + ' ' + downloads);
    { const j = JSON.parse(od.bestanden['thuis.json'].tekst); j.artikelen.bro01 = { naam: 'Brood', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(j)); }
    od.hangDownload = true;
    w.eval('planSync(0)'); for (let k = 0; k < 30 && !w.eval('sync.traag'); k++) await slaap(500); await slaap(50);
    controle('vastgelopen download: "Trage verbinding" (niet offline) en vanzelf opnieuw', w.eval('sync.traag') && !w.eval('sync.offline') && d.getElementById('wolkTekst').textContent === 'traag' &&
      w.eval('!!sync.klok'), d.getElementById('wolkTekst').textContent + ' ' + w.eval('sync.offline'));
    await slaap(12000); await rust(2000);
    controle('… en de volgende ronde lukt vanzelf (Brood), "traag" weg', w.eval("artikelen.some((a) => a.naam === 'Brood')") && !w.eval('sync.traag'), w.eval('sync.fout'));
    w.close();
  }
  if (deel('5z59 app: starten en terugkomen: niet onnodig tekenen')) {
    const odS = onedrive('winkel;Plus\nartikel;Melk;op=2026-11-20T10:00\n');
    const wS = await start(odS, { auth: { access: 'a', accessTot: Date.now() + 3600e3, refresh: 'r', aangemeldOp: Date.now(), naam: 'Testspeler Een', naamOp: Date.now() } }); await rust(1500);
    wS.eval("window.__n = 0; const o = tekenArtikelen; tekenArtikelen = (...x) => { window.__n++; return o(...x); }");
    await wS.eval('toonStatus()'); await slaap(20);
    controle('toonStatus zonder verandering in koppelen: Artikelen niet opnieuw getekend', wS.eval('window.__n') === 0, wS.eval('window.__n'));
    await wS.eval("kvDel('map').then(() => toonStatus())"); await slaap(30);
    controle('koppelen verandert: wel opnieuw getekend ("Nog niet gekoppeld")', wS.eval('window.__n') === 1 && /Nog niet gekoppeld/.test(wS.document.getElementById('lijst').textContent), wS.eval('window.__n'));
    wS.close();
    /* Starten: de eerste tekening (gegevensLaden) kent de koppeling al, geen "Nog niet gekoppeld" tot toonStatus. */
    const wK = await start(odS); await rust(1500);
    { const wis = [...wK.document.querySelectorAll('button.wis')];
      /* De opgesplitste delen (melding, het paneel van een regel, terugzetten) los: doen wat hun naam zegt. */
      const losse = wK.eval(`[meldingTekst(['a ', { vet: 'b' }]).innerHTML, /lzWinkel/.test(logRegelHtml(true)) && !/lzNotitie/.test(logRegelHtml(true)),
        /lzNotitie/.test(logRegelHtml(false)), terugzettenNagaan({ geenToegang: true }, false).fout.startsWith('Geen toegang'),
        meldingKnoppen('x', [{ tekst: 'Ok', actie: () => {} }]).className].join('|')`);
      controle('melding, regelpaneel en terugzetten in delen: meldingTekst, logRegelHtml, terugzettenNagaan, meldingKnoppen', losse === 'a <b>b</b>|true|true|true|knoppen', losse);
      /* Na het starten: het vangnet in de kop vangt niets meer (gestart), en wat het eerder onthield gaat naar het Logboek. */
      wK.localStorage.setItem('thuis-startfout', JSON.stringify(['2026-11-30 09:00 proef']));
      await wK.eval('startFoutenLoggen(); logboekKetting'); await slaap(30);
      const lb = await wK.eval("kvGet('logboek')");
      controle('starten: gestart, en een onthouden startfout naar het Logboek (en weg uit de opslag)', wK.document.documentElement.classList.contains('gestart') &&
        (lb || []).some((x) => /Opstarten ging mis: 2026-11-30 09:00 proef/.test(x)) && wK.localStorage.getItem('thuis-startfout') === null, JSON.stringify(lb));
      controle('starten: elke wis-knop heeft het kruisje', wis.length >= 5 && wis.every((b) => !!b.querySelector('svg path[d="M6 6l12 12M18 6L6 18"]')), wis.length); }
    await wK.eval('gekoppeld = false; gegevensLaden()'); await slaap(30);
    const lijstK = wK.document.getElementById('lijst').textContent;
    controle('starten: de eerste tekening toont meteen de lijst, niet even "Nog niet gekoppeld"', /Melk/.test(lijstK) && !/Nog niet gekoppeld/.test(lijstK), lijstK.slice(0, 80));
    /* De keuzes lezen tegelijk (bij een koude start telt elke leesactie): meer dan één leesactie tegelijk onderweg. */
    wK.eval("window.__tegelijk = 0; window.__max = 0; { const o = kvGet; kvGet = async (k) => { window.__max = Math.max(window.__max, ++window.__tegelijk); try { return await o(k); } finally { window.__tegelijk--; } }; }");
    await wK.eval('winkelLaden()'); await slaap(20);
    controle('starten: de keuzes tegelijk gelezen, niet na elkaar', wK.eval('window.__max') > 1, wK.eval('window.__max'));
    wK.close();
  }
  if (deel('5z58 app: lange lijsten per 50, ingeklapt niet bouwen')) {
    let tekst = 'winkel;Plus\n';
    for (let i = 0; i < 120; i++) tekst += 'artikel;Wek ' + String(i).padStart(3, '0') + ';soort=wekelijks\n';
    const odL = onedrive(tekst);
    const wL = await start(odL); await rust(1500); const dL = wL.document;
    dL.getElementById('tab-artikelen').click(); await slaap(30);
    wL.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(30);
    const rijen = () => dL.querySelectorAll('#lijst .item').length, meer = () => dL.querySelector('#lijst .meerb');
    controle('Wekelijks: 50 regels en "Toon meer (nog 70)"', rijen() === 50 && !!meer() && meer().textContent === 'Toon meer (nog 70)', rijen() + ' ' + (meer() && meer().textContent));
    meer().click(); await slaap(30);
    controle('Toon meer: 100 regels, nog 20; focus op de nieuwe knop', rijen() === 100 && meer().textContent === 'Toon meer (nog 20)' && dL.activeElement === meer());
    wL.eval("scherm.filter = ''; tekenArtikelen()"); await slaap(30);
    controle('ander filter (Alle): weer 50', rijen() === 50, rijen());
    wL.eval("scherm.zoek = 'Wek'; tekenArtikelen()"); await slaap(30);
    controle('zoeken: ook per 50, "Toon meer (nog 70)"', rijen() === 50 && !!meer() && meer().textContent === 'Toon meer (nog 70)', rijen() + ' ' + (meer() && meer().textContent));
    meer().click(); await slaap(30);
    controle('zoeken: Toon meer → 100', rijen() === 100, rijen());
    wL.eval("scherm.zoek = 'Wek 0'; tekenArtikelen()"); await slaap(30);
    controle('andere zoekterm: weer de eerste 50', rijen() === 50 && meer().textContent === 'Toon meer (nog 50)', rijen() + ' ' + (meer() && meer().textContent));
    wL.eval("scherm.zoek = ''; tekenArtikelen()"); await slaap(30);
    wL.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(30);
    wL.eval("handelen(artikelen.map((a) => ({ actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: '', nieuw: tijdstipTekst(new Date()) })))"); await slaap(50);
    controle('Op de lijst: niet per 50 (alle 120)', rijen() === 120 && !meer(), rijen());
    wL.eval("scherm.dicht.lijst = true; window.__n = 0; const o = rijUitGeheugen; rijUitGeheugen = (...x) => { window.__n++; return o(...x); }; tekenArtikelen()"); await slaap(20);
    controle('ingeklapt: niets gebouwd', rijen() === 0 && wL.eval('window.__n') === 0, wL.eval('window.__n'));
    wL.eval("scherm.dicht.lijst = false; scherm.filter = 'W'; tekenArtikelen()"); await slaap(20);
    const vak = dL.getElementById('invoerTekst'); vak.focus(); vak.value = 'Zzz nieuw'; vak.dispatchEvent(new wL.Event('input')); await slaap(20);
    wL.eval('toevoegen()'); await slaap(60);
    controle('nieuw artikel achteraan (plek 121): de lijst toont het en het licht op', !!dL.querySelector('#lijst .item.oplicht') && naamVanRij(dL.querySelector('#lijst .item.oplicht')) === 'Zzz nieuw', rijen());
    wL.close();
  }
  if (deel('5z57 winkels: favoriete winkels op volgorde')) {
    const t = datumTekstT(0) + 'T09:00';
    const odF = onedrive('winkel;Plus\nwinkel;Jumbo\nwinkel;AH\nwinkel;Gamma\nwinkel;Lidl\nartikel;Melk;ligt=Plus|AH|Gamma;op=' + t + '\nartikel;Kaas;ligt=AH;op=' + t + '\nartikel;Spijker;ligt=Gamma;op=' + t + '\nartikel;Brood;ligt=Plus;op=' + t + '\n');
    const wF = await start(odF); await rust(1500); const dF = wF.document;
    const id = (n) => wF.eval("winkels.find((w) => w.naam === '" + n + "').id");
    wF.eval("winkelsStand.favorieten = ['" + id('Plus') + "','" + id('Jumbo') + "','" + id('AH') + "']; keuzeBewaren('favorieten')");
    dF.getElementById('tab-winkels').click(); await slaap(40);
    const sec = () => [...dF.querySelectorAll('#winkelsOverzicht .wsectie')];
    const namen = (s) => [...s.querySelectorAll('.wkaart .nm')].map((x) => x.firstChild.textContent).join();
    controle('Winkels: favorieten in eigen volgorde, overige alfabetisch', namen(sec()[0]) === 'Plus,Jumbo,AH' && namen(sec()[1]) === 'Gamma,Lidl', namen(sec()[0]) + ' / ' + namen(sec()[1]));
    const knop = sec()[0].querySelector('.volgorde');
    controle('kop Favorieten (de bovenste): naam · getal · alles in- en uitklappen · volgorde · pijl', !!knop && knop.previousElementSibling.classList.contains('alleskl')
      && knop.previousElementSibling.previousElementSibling.classList.contains('tal') && knop.nextElementSibling.classList.contains('klappijl') && knop.getAttribute('aria-pressed') === 'false');
    controle('Overige: geen volgordeknop', !sec()[1].querySelector('.volgorde'));
    knop.click(); await slaap(30);
    controle('sorteren: grepen, knop aan', sec()[0].querySelectorAll('.sleeprij .greep').length === 3 && sec()[0].querySelector('.volgorde').getAttribute('aria-pressed') === 'true');
    /* AH (derde) naar boven slepen: pointer-gebeurtenissen; rijhoogte 56 (jsdom meet 0) */
    const greep = sec()[0].querySelectorAll('.sleeprij .greep')[2];
    const P = (type, y, el) => { const e = new wF.Event(type, { bubbles: true, cancelable: true }); e.pointerId = 1; e.clientY = y; (el || wF).dispatchEvent(e); };
    P('pointerdown', 200, greep); P('pointermove', 200 - 112); P('pointerup', 88); await slaap(40);
    const opgeslagen = (await wF.eval("kvGet('favorieten')") || []).join();
    controle('slepen: AH bovenaan, bewaard per telefoon', wF.eval('winkelsStand.favorieten.join()') === [id('AH'), id('Plus'), id('Jumbo')].join() && namen(sec()[0]) === 'AH,Plus,Jumbo'
      && opgeslagen === [id('AH'), id('Plus'), id('Jumbo')].join(), wF.eval('winkelsStand.favorieten.join()') + ' / ' + opgeslagen);
    /* Met het toetsenbord: Tab naar de greep van Jumbo (derde), pijl omhoog: één plek op; de focus blijft op die greep. */
    { const g = sec()[0].querySelectorAll('.sleeprij .greep')[2];
      const label = g.getAttribute('role') + '|' + g.tabIndex + '|' + g.getAttribute('aria-label');
      g.focus(); g.dispatchEvent(new wF.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); await slaap(40);
      const f = dF.activeElement, rij = f && f.closest('.sleeprij');
      controle('volgorde met het toetsenbord: greep is een knop; pijl omhoog: Jumbo één plek op, focus blijft op zijn greep',
        label === 'button|0|Verplaatsen, pijl omhoog of omlaag' && namen(sec()[0]) === 'AH,Jumbo,Plus' && !!rij && rij.dataset.id === id('Jumbo') && f.classList.contains('greep'),
        label + ' / ' + namen(sec()[0]) + ' / ' + (rij && rij.dataset.id));
      dF.activeElement.dispatchEvent(new wF.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); await slaap(40);
      dF.activeElement.dispatchEvent(new wF.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); await slaap(40);
      controle('… bovenaan: nog eens omhoog doet niets', namen(sec()[0]) === 'Jumbo,AH,Plus', namen(sec()[0]));
      dF.activeElement.dispatchEvent(new wF.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await slaap(40);
      controle('… pijl omlaag: weer één plek terug', namen(sec()[0]) === 'AH,Jumbo,Plus', namen(sec()[0]));
      dF.activeElement.dispatchEvent(new wF.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await slaap(40); } // terug: AH,Plus,Jumbo
    /* Een tik op een rij tijdens schuiven opent de winkel niet. */
    sec()[0].querySelector('.sleeprij .naamknop').click(); await slaap(20);
    controle('schuiven: een tik op een winkel opent hem niet', !wF.eval('winkelsStand.open'), wF.eval('winkelsStand.open'));
    controle('volgorde niet in thuis.json', !/favoriet/i.test(R(odF.bestanden['thuis.json'].tekst)));
    sec()[0].querySelector('.volgorde').click(); await slaap(20);
    controle('klaar: weer gewone rijen', !sec()[0].querySelector('.greep') && namen(sec()[0]) === 'AH,Plus,Jumbo');
    /* Waar is … te koop? */
    wF.eval("boodschappenStand.id = '" + id('Lidl') + "'; bijWinkel(artikelen.find((a) => a.naam === 'Kaas'))"); await slaap(20);
    const opt = () => [...dF.querySelectorAll('#keuze .optie')].map((o) => o.querySelector('.nm').firstChild.textContent).join();
    controle('Waar is … te koop?: Huidig "Winkel?" (niet de winkel bovenaan), dan favorieten in eigen volgorde', opt().startsWith('Winkel?,AH,Plus,Jumbo'), opt());
    dF.querySelector('#keuze .kruis').click(); await slaap(20);
    /* Welke winkel?: binnen Nodig eerst favorieten (AH, Plus), dan Gamma */
    wF.eval("boodschappenStand.id = ''; toonScherm('boodschappen'); winkelKiezen()"); await slaap(20);
    controle('Welke winkel?: in Nodig eerst favorieten in eigen volgorde, dan alfabetisch', opt().startsWith('AH,Plus,Gamma'), opt());
    dF.querySelector('#keuze .kruis').click(); await slaap(20);
    /* Zoeken: geen knop */
    dF.getElementById('tab-winkels').click(); await slaap(20);
    const zv = dF.getElementById('winkelsTekst'); zv.value = 'a'; zv.dispatchEvent(new wF.Event('input')); await slaap(30);
    controle('tijdens zoeken: geen volgordeknop', !dF.querySelector('#winkelsOverzicht .volgorde'));
    wF.close();
  }
  if (deel('5z56 boodschappen: afdeling dicht, sprong naar dichte mand-winkel, oude stand, focus')) {
    const t = datumTekstT(0) + 'T09:00';
    const odK = onedrive('winkel;Plus;route=Zuivel|Brood\nwinkel;AH\nartikel;Melk;ligt=Plus:Zuivel;op=' + t + '\nartikel;Brood;ligt=Plus:Brood;op=' + t + '\nartikel;Kaas;ligt=AH;op=' + t + '\n');
    const wK = await start(odK); await rust(1500); const dK = wK.document;
    const plus = wK.eval("winkels.find((w) => w.naam === 'Plus').id"), ah = wK.eval("winkels.find((w) => w.naam === 'AH').id");
    wK.eval("kiesWinkel('" + plus + "')");
    dK.getElementById('tab-boodschappen').click(); await slaap(30);
    const lijst = dK.getElementById('winkelLijst'), kl = dK.getElementById('klapAlles');
    const afdKop = (n) => [...lijst.querySelectorAll('.afdkop.klapkop')].find((b) => b.querySelector('span').textContent === n);
    controle('afdelingkop: pijltje is een knop met aria-expanded, een naam met getal', !!afdKop('Zuivel') && afdKop('Zuivel').querySelector('.klappijl').tagName === 'BUTTON' && klapStand(afdKop('Zuivel')) === 'true' && afdKop('Zuivel').getAttribute('aria-label') === 'Zuivel, 1');
    afdKop('Zuivel').querySelector('.klappijl').focus(); afdKop('Zuivel').querySelector('.klappijl').click(); await slaap(20);
    controle('afdeling dicht: Melk niet meer te zien, Brood wel', !/Melk/.test(lijst.textContent.replace(/Zuivel/g, '')) || ![...lijst.querySelectorAll('.wrij')].some((r) => /Melk/.test(r.textContent)), [...lijst.querySelectorAll('.wrij')].map((r) => r.textContent).join('|'));
    controle('focus blijft op het pijltje van de afdelingkop na het tekenen', dK.activeElement === afdKop('Zuivel').querySelector('.klappijl'), dK.activeElement && dK.activeElement.outerHTML.slice(0, 60));
    controle('knop: niet de standaard', kl.getAttribute('aria-label') === 'Standaard openklappen');
    /* Afdeling leeg (Melk weg van de lijst): de dichte stand telt niet meer mee */
    wK.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: a.op, nieuw: '' }]); })()"); await rust(300);
    wK.eval("boodschappenStand.mandje.clear(); boodschappenStand.vertraagd.clear(); tekenBoodschappen()"); await slaap(20);
    controle('lege afdeling vergeten: knop weer op de standaard', kl.getAttribute('aria-label') === 'Alles dichtklappen' && wK.eval('boodschappenStand.afdDicht.size') === 0, kl.getAttribute('aria-label') + ' ' + wK.eval('boodschappenStand.afdDicht.size'));
    /* Kaas in de mand bij AH; in Plus is die subkop dicht. De sprong vanuit Artikelen opent hem. */
    const kaas = wK.eval("artikelen.find((a) => a.naam === 'Kaas').id");
    wK.eval("boodschappenStand.mandje.set('" + kaas + "', { id: '" + kaas + "', naam: 'Kaas', winkel: '" + ah + "', op: '', datum: '" + datumTekstT(0) + "' }); tekenBoodschappen()"); await slaap(20);
    const mandSec = () => [...lijst.querySelectorAll('.afd')].find((x) => /Winkelmand/.test(x.textContent));
    controle('Kaas (AH) in de mand: subkop AH dicht in Plus', !!mandSec() && !mandSec().querySelector('.wrij[data-id="' + kaas + '"]') && klapStand(mandSec().querySelector('.subkop')) === 'false');
    wK.eval("naarMand('" + kaas + "')"); await slaap(30);
    controle('naarMand opent de subkop van AH en Kaas licht op', !!mandSec().querySelector('.wrij.oplicht[data-id="' + kaas + '"]'));
    controle('en dat telt als afwijkend', wK.eval('boodschappenStand.mandAnders.size') === 1);
    wK.eval('mandjeLeegmaken()'); await slaap(30);
    controle('mand leeg: mandAnders vergeten, knop op de standaard', wK.eval('boodschappenStand.mandAnders.size') === 0 && kl.getAttribute('aria-label') === 'Alles dichtklappen');
    wK.close();
  }
  if (deel('5z55 boodschappen: mand zonder winkel')) {
    const v = datumTekstT(0);
    let tekst = 'winkel;Plus;route=Zuivel|Brood;notitie=#dichtbij\nartikel;Melk;ligt=Plus:Zuivel;op=' + v + 'T08:00\nartikel;Zeldzaam;gekocht=' + datumTekstT(-330) + 'T09:00\n';
    for (let i = 0; i < 80; i++) tekst += 'artikel;Oud ' + String(i).padStart(3, '0') + ';gekocht=2026-1' + (i % 2) + '-0' + (1 + i % 9) + '\n';
    const odE = onedrive(tekst);
    const wE = await start(odE); await rust(1500); const dE = wE.document;
    dE.getElementById('tab-artikelen').click(); await slaap(30);
    /* Mand zonder gekozen winkel */
    wE.eval("boodschappenStand.id = ''; boodschappenStand.mandje.set('zz', { id: 'zz', naam: 'Zz', winkel: '', op: '', datum: '" + v + "' }); boodschappenStand.mandje.set('aa', { id: 'aa', naam: 'Aa', winkel: 'weg99', op: '', datum: '" + v + "' }); boodschappenStand.mandje.set(artikelen.find((a) => a.naam === 'Melk').id, { id: artikelen.find((a) => a.naam === 'Melk').id, naam: 'Melk', winkel: winkels[0].id, op: '', datum: '" + v + "' }); boodschappenStand.mandjeOpen = true");
    dE.getElementById('tab-boodschappen').click(); await slaap(40);
    const mand = [...dE.querySelectorAll('#winkelLijst .afd')].find((x) => /Winkelmand/.test(x.textContent));
    const volg = mand ? [...mand.querySelectorAll('.subkop, .wrij')].map((r) => r.classList.contains('subkop') ? '[' + r.querySelector('.nm').textContent + ']' : r.querySelector('.nm').firstChild.textContent).join() : '';
    controle('mand zonder gekozen winkel: Plus eerst, "Zonder winkel" achteraan en alfabetisch', volg === '[Plus],Melk,[Zonder winkel],Aa,Zz', volg);
    /* 21: met een gekozen winkel alleen die open; de andere en "Zonder winkel" dicht. */
    wE.eval("boodschappenStand.id = winkels.find((w) => w.naam === 'Plus').id; boodschappenStand.mandAnders = new Set(); tekenBoodschappen()"); await slaap(30);
    const mand2 = [...dE.querySelectorAll('#winkelLijst .afd')].find((x) => /Winkelmand/.test(x.textContent));
    const volg2 = mand2 ? [...mand2.querySelectorAll('.subkop, .wrij')].map((r) => r.classList.contains('subkop') ? '[' + r.querySelector('.nm').textContent + ':' + klapStand(r) + ']' : r.querySelector('.nm').firstChild.textContent).join() : '';
    controle('mand met gekozen winkel: alleen die subkop open (21)', volg2 === '[Plus:true],Melk,[Zonder winkel:false]', volg2);
    wE.close();
  }

  if (deel('5z44a2 recepten: zoeken in recepten en ingrediënten')) {
    const wR = await receptStart(); const dR = wR.document;
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'mrp01', velden: { naam: 'Melkrijstpap' } }, { actie: 'ingredient', soort: 'recept', id: 'mrp01', ingredient: 'mri01', naam: 'Volle melk', aantal: '2' }])"); await slaap(30);
    wR.eval("scherm.filter = 'K'; tekenArtikelen()"); await slaap(20);
    const vak = dR.getElementById('invoerTekst');
    controle('Recepten: placeholder "Recept of ingrediënt"', vak.placeholder === 'Recept of ingrediënt', vak.placeholder);
    vak.value = 'melk'; vak.dispatchEvent(new wR.Event('input')); await slaap(30);
    const blok = () => dR.getElementById('ingTreffers');
    const inhoud = () => blok() ? [...blok().querySelectorAll('.wkaart > *')].map((x) => x.classList.contains('subkop') ? '[' + x.querySelector('.nm').textContent + ' ' + x.querySelector('.tal').textContent + ']' : naamVanRij(x)).join(',') : '';
    controle('zoeken "melk": recept Melkrijstpap, en blok Ingrediënten per recept (alfabetisch) met het aantal', [...dR.querySelectorAll('#receptBlok .receptrij')].map((b) => b.dataset.id).join() === 'mrp01' && blok().querySelector('.kopbalk .tal').textContent === '2' && inhoud() === '[Lasagne 1],Melk,[Melkrijstpap 1],Volle melk', inhoud());
    [...blok().querySelectorAll('.item')].find((x) => naamVanRij(x) === 'Melk').querySelector('.rondje').click(); await slaap(30);
    controle('rondje bij een treffer: voor dat recept op de lijst', wR.eval("artikelen.find((a) => a.naam === 'Melk').voor.map((v) => v.recept).join()") === 'las01');
    [...blok().querySelectorAll('.item')].find((x) => naamVanRij(x) === 'Melk').querySelector('.icoon').click(); await slaap(30);
    controle('icoon bij een treffer: het paneel Ingrediënt (aantal 4)', !blok().querySelector('.teller') && !!dR.getElementById('keuze') && dR.querySelector('#bewerkAantal .n').textContent === '4');
    dR.querySelector('#keuze .kruis').click(); await slaap(20);
    vak.value = 'gehakt'; vak.dispatchEvent(new wR.Event('input')); await slaap(30);
    controle('geen receptnaam past: alleen het blok Ingrediënten', !dR.querySelector('#receptBlok .receptrij') && !dR.querySelector('#receptBlok .leegregel') && inhoud() === '[Lasagne 1],Gehakt', inhoud());
    blok().querySelector('.subkop').click(); await slaap(30);
    controle('tik op de subkop: het recept opent', wR.eval('receptStand.open') === 'las01' && dR.getElementById('invoerTekst').value === '');
    wR.eval('receptDicht(true)'); await slaap(20);
    vak.value = 'xyz'; vak.dispatchEvent(new wR.Event('input')); await slaap(30);
    controle('niets in recepten en ingrediënten: "Niets gevonden"', !!dR.querySelector('#receptBlok .leegregel') && dR.querySelector('#receptBlok .leegregel').textContent === 'Niets gevonden');
    wR.close();
  }

  if (deel('5z44b recepten: op de lijst, van de lijst, winkelmand, verwijderen')) {
    const wR = await receptStart(); const dR = wR.document;
    const { filters, sug, rec, vak, rijR, regels, melk, keuze, rijL, rijW, geh, wrij, balk, melkRij, tel, mk, wm, lamp, sto, prei, kaas } = receptHulp(wR);
    /* Recepten op de lijst */
    /* Beginsituatie: Melk 3 + 5 Lasagne, Gehakt alleen voor Lasagne (2). */
    wR.eval("(() => { const m = artikelen.find((a) => a.naam === 'Melk'), g = artikelen.find((a) => a.naam === 'Gehakt'); handelen([{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', aantal: '5' }, { actie: 'voor', soort: 'artikel', id: m.id, recept: 'las01', naam: 'Lasagne', aantal: '5', ing: 'ime01' }, { actie: 'voor', soort: 'artikel', id: g.id, recept: 'las01', naam: 'Lasagne', aantal: '2', ing: 'igh01' }]); })()"); await slaap(30);
    wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    controle('Op de lijst: Melk "?×" (stond er zelf op, Lasagne erbij) met de receptregel "5× Lasagne", Gehakt (eenmalig, alleen voor het recept) oranje "?×" met "2× Lasagne"', rijL('Melk').querySelector('.aantal.onbekend').textContent === '?×' && rr2(rijL('Melk')) === '5×\u00A0· Lasagne' &&
      rijL('Gehakt').querySelector('.aantal.onbekend').textContent === '?×' && rr2(rijL('Gehakt')) === '2×\u00A0· Lasagne');
    /* Van de lijst en terugtikken onder "Van de lijst gehaald": de recepten komen terug */
    rijL('Melk').querySelector('.rondje').click(); await slaap(450); // een gewone tweede tik, geen dubbeltik
    rijL('Gehakt').querySelector('.rondje').click(); await slaap(20);
    controle('van de lijst: Melk en Gehakt onder "Van de lijst gehaald", recepten eraf', !!rijW('Melk') && !!rijW('Gehakt') && wR.eval("artikelen.find((a) => a.naam === 'Melk').voor.length") === 0);
    rijW('Melk').querySelector('.rondje').click(); await slaap(450); // een gewone tweede tik, geen dubbeltik
    rijW('Gehakt').querySelector('.rondje').click(); await slaap(20);
    controle('terugtikken: Melk weer met Lasagne 5 ("?"), Gehakt weer alleen voor Lasagne (2×)', melk() === '5|5\u00A0Lasagne' && geh() === '2|Lasagne|true', melk() + ' / ' + geh());
    /* Alleen voor een recept op de lijst: + bij Deze keer (Artikel bewerken) = ook zelf nodig (1 + 2 Lasagne = 3×); − doet niets */
    rijL('Gehakt').querySelector('.tekst').click(); await slaap(20);
    controle('Deze keer bij alleen-voor-recept (eenmalig): "?", − uit', dR.querySelector('#artikelAantal .min').disabled && dR.querySelector('#artikelAantal .n').textContent === '?');
    dR.querySelector('#artikelAantal .meer').click(); dR.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('+: eigen aantal telt mee, 3× met "1 + 2 Lasagne"', geh() === '3|1 + 2\u00A0Lasagne|false', geh());
    /* Boodschappen: het regeltje ook daar; afvinken en terugtikken houdt de recepten */
    dR.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('Boodschappen: Gehakt (zelf 1, recepten niet opgeteld): geen getal, geen "?×"', !!wrij('Gehakt') && !wrij('Gehakt').querySelector('.aantal'));
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'opvoor', oud: '', nieuw: '1' }]); })()"); await slaap(30);
    controle('Boodschappen: Gehakt (eenmalig, alleen voor het recept) oranje "?×"', !!wrij('Gehakt') && !!wrij('Gehakt').querySelector('.aantal.onbekend') && wrij('Gehakt').querySelector('.aantal.onbekend').textContent === '?×');
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); handelen(bouwAantalHoeveel(a, { soort: a.letter, verp: a.verp, aantal: a.aantal, hoeveel: null, dkAantal: 1, dkNieuw: true, dkHoeveel: null }, tijdstipTekst(new Date()))); })()"); await slaap(30);
    controle('Boodschappen: Melk "?×" (recepten niet opgeteld) met het regeltje', !!wrij('Melk') && wrij('Melk').querySelector('.aantal.onbekend').textContent === '?×' && rr2(wrij('Melk')) === '5×\u00A0· Lasagne');
    wrij('Melk').querySelector('.vink').click(); await slaap(30);
    controle('afgevinkt: recepten eraf', wR.eval("artikelen.find((a) => a.naam === 'Melk').voor.length") === 0);
    await slaap(1600);
    wR.eval("terugOpLijst(artikelen.find((a) => a.naam === 'Melk').id)"); await slaap(30);
    controle('terugtikken: weer met Lasagne', melk() === '5|5\u00A0Lasagne', melk());
    /* recept verwijderen laat de lijst ongemoeid */
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    [...dR.querySelectorAll('#filters .filter')][4].click(); await slaap(20);
    dR.querySelector('#receptBlok .receptrij').click(); await slaap(30);
    dR.querySelector('#receptBlok .bewerk').click(); await slaap(20);
    dR.querySelector('#keuze .prul').click(); await slaap(30);
    controle('recept verwijderd: lijst ongemoeid, regeltje houdt de naam', wR.eval('recepten.length') === 0 && melk() === '5|5\u00A0Lasagne' && !wR.eval('receptStand.open'), melk());
    /* Hernoemen van een recept: het regeltje op de lijst volgt (ook met de rij uit het geheugen) */
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'pas01', velden: { naam: 'Pasta pesto' } }])"); await slaap(20);
    wR.eval("handelen([{ actie: 'voor', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, recept: 'pas01', naam: 'Pasta pesto', aantal: '1' }])"); await slaap(20);
    dR.getElementById('tab-artikelen').click(); wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    wR.eval("handelen([{ actie: 'zet', soort: 'recept', id: 'pas01', veld: 'naam', oud: 'Pasta pesto', nieuw: 'Pasta verde' }])"); await slaap(30);
    controle('recept hernoemd: het regeltje op de lijst noemt meteen de nieuwe naam', /Pasta verde/.test(rr2(rijL('Melk'))), rr2(rijL('Melk')));
    wR.close();
  }

  if (deel('5z44c recepten: tags, band onder de titel, terug na tag')) {
    const wR = await receptStart(false); const dR = wR.document;
    const { filters, sug, rec, vak, rijR, regels, melk, keuze, rijL, rijW, geh, wrij, balk, melkRij, tel, mk, wm, lamp, sto, prei, kaas } = receptHulp(wR);
    /* Band onder de titel en tags */
    /* Beginsituatie: Plus, Melk (#zuivel) op de lijst, recept Pasta verde (#pasta), een actie met #klusje. */
    wR.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'notitie', oud: '', nieuw: '#zuivel' }, { actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Lamp ophangen', notitie: '#klusje' } }, { actie: 'nieuw', soort: 'recept', id: 'pas01', velden: { naam: 'Pasta verde', notitie: '#pasta' } }])"); await slaap(30);
    wR.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, veld: 'notitie', oud: '', nieuw: 'Tot 21:00 #dichtbij' }])"); await slaap(20);
    dR.getElementById('tab-winkels').click(); await slaap(20);
    wR.eval("winkelOpenen(winkels.find((w) => w.naam === 'Plus').id)"); await slaap(30);
    const kw = dR.querySelector('#winkelDetail .kopnotitie');
    controle('winkel open: notitie en tags in de band onder de kop', !!kw && kw.previousElementSibling.classList.contains('wdkop') && /Tot 21:00/.test(kw.textContent) && /#dichtbij/.test(kw.textContent), kw && kw.textContent);
    wR.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, veld: 'notitie', oud: 'Tot 21:00 #dichtbij', nieuw: '' }])"); await slaap(30);
    controle('winkel zonder notitie of link: geen band', !dR.querySelector('#winkelDetail .kopnotitie'));
    /* Zoeken, tijdens het zoeken de tegel Recepten, dan het pijltje in de zoekbalk: je blijft op Recepten (zoals met het kruisje) */
    dR.getElementById('tab-artikelen').click(); wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    { const iv = dR.getElementById('invoerTekst'); iv.focus(); iv.value = 'pas'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    [...dR.querySelectorAll('#filters .filter')][4].click(); await slaap(20);
    dR.getElementById('invoerTerug').click(); await slaap(20);
    controle('pijltje in de zoekbalk na de tegel Recepten tijdens zoeken: blijft op Recepten', wR.eval('scherm.filter') === 'K' && !dR.getElementById('receptBlok').hidden && dR.getElementById('invoerTekst').value === '', wR.eval('scherm.filter'));
    /* Tikbare tags: zoeken op die tag, waar dat soort staat */
    wR.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, veld: 'notitie', oud: '', nieuw: '#dichtbij' }, { actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'notitie', oud: '', nieuw: '#zuivel' }, { actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Lamp ophangen', notitie: '#klusje' } }, { actie: 'nieuw', soort: 'recept', id: 'pas01', velden: { naam: 'Pasta pesto', notitie: '#pasta' } }])"); await slaap(30);
    dR.getElementById('tab-winkels').click(); await slaap(20);
    wR.eval("winkelOpenen(winkels.find((w) => w.naam === 'Plus').id)"); await slaap(30);
    dR.querySelector('#winkelDetail .kopnotitie .tag').click(); await slaap(30);
    controle('tag in de winkelkop: winkel dicht, Winkels zoekt op #dichtbij', !wR.eval('winkelsStand.open') && dR.getElementById('winkelsTekst').value === '#dichtbij' && !dR.getElementById('scherm-winkels').hidden);
    controle('nergens een tag of link in een knop (winkels, recepten, artikelen, Boodschappen)', !!dR.querySelector('#winkelsOverzicht .winkelrij .naamknop') && !!dR.querySelector('#winkelsOverzicht .winkelrij .tag') && !dR.querySelector('button .tag, button .link'), [!!dR.querySelector('#winkelsOverzicht .winkelrij .naamknop'), !!dR.querySelector('#winkelsOverzicht .winkelrij .tag'), ((dR.querySelector('#scherm-winkels button .tag, #scherm-winkels button .link, #scherm-artikelen button .tag') || {}).closest && dR.querySelector('#scherm-winkels button .tag, #scherm-winkels button .link, #scherm-artikelen button .tag').closest('button').outerHTML.slice(0, 300))].join(' '));
    wR.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, veld: 'link', oud: '', nieuw: 'https://www.plus.nl/' }])"); await slaap(30);
    const plusRij = [...dR.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Plus'));
    controle('winkellijst met link: alleen het icoontje achter de naam, geen link', !!plusRij && !!plusRij.querySelector('.naamknop .heeftlink') && !plusRij.querySelector('.link') && /#dichtbij/.test(plusRij.textContent), wR.eval("JSON.stringify(winkels.find((w) => w.naam === 'Plus').link)") + ' ' + (plusRij && plusRij.innerHTML.slice(0, 400)));
    plusRij.click(); await slaap(30);
    controle('in de winkel zelf: de link staat er wel (tikbaar)', !!dR.querySelector('#winkelDetail .kopnotitie .link'));
    dR.querySelector('#winkelDetail .terug').click(); await slaap(20);
    wR.eval("handelen([{ actie: 'zet', soort: 'winkel', id: winkels.find((w) => w.naam === 'Plus').id, veld: 'link', oud: 'https://www.plus.nl/', nieuw: '' }])"); await slaap(30);
    { const iv = dR.getElementById('winkelsTekst'); iv.value = '#dichtbij'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    dR.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('Boodschappen: geen tags (en geen link) in de rijen; tik op de regel vinkt af (knop = het rondje)', !dR.querySelector('#scherm-boodschappen .wrij .tag') && !dR.querySelector('#scherm-boodschappen .wrij .link') && !!dR.querySelector('#scherm-boodschappen .wrij .vink button.vinkrond[aria-label]'));
    dR.getElementById('tab-artikelen').click(); await slaap(20);
    wR.eval("scherm.filter = ''; tekenArtikelen()"); await slaap(20);
    { const lt = dR.querySelector('#scherm-artikelen .item .notitie .tag');
      controle('tag in een lijst (Op de lijst) is gewone tekst, niet tikbaar, niet in een knop', !!lt && !lt.closest('button') && !lt.classList.contains('tik') && !lt.hasAttribute('role') && !lt.hasAttribute('tabindex')); }
    dR.getElementById('tab-artikelen').click(); await slaap(20);
    wR.eval("receptOpenen('pas01')"); await slaap(30);
    dR.querySelector('#receptBlok .kopnotitie .tag').click(); await slaap(30);
    controle('tag in de receptkop: recept dicht, Recepten zoekt op #pasta (Lasagne is verwijderd: alleen Pasta verde)', !wR.eval('receptStand.open') && wR.eval('receptModus()') && balk() === '#pasta' && rec() === 'Pasta verde:0', balk() + ' ' + rec());
    { const iv = dR.getElementById('invoerTekst'); iv.value = ''; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    wR.eval("doen.filter = 'alles'"); dR.getElementById('tab-doen').click(); await slaap(30);
    controle('tag bij een actie is gewone tekst', !!dR.querySelector('#scherm-doen .notitie .tag') && !dR.querySelector('#scherm-doen .tag.tik'));
    controle('Doen: tag buiten de knop van de actie', !!dR.querySelector('#scherm-doen .actierij .tag') && !dR.querySelector('#scherm-doen button .tag'));
    /* Terug na een tag: het pijltje in de zoekbalk en de terugknop gaan naar waar je was */
    dR.getElementById('tab-artikelen').click(); await slaap(20);
    wR.eval("receptOpenen('pas01')"); await slaap(30);
    wR.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'pas01', ingredient: 'ime02', naam: 'Melk', aantal: '1' }])"); await slaap(30);
    controle('in een recept geen notitie of tags van artikelen; in de band onder de titel tikbaar', !dR.querySelector('#ingredienten .tag') && !!dR.querySelector('#receptBlok .kopnotitie .tag.tik'));
    dR.querySelector('#receptBlok .kopnotitie .tag').click(); await slaap(30);
    controle('tag in de receptkop: zoekt in Recepten', wR.eval('scherm.filter') === 'K' && !wR.eval('receptStand.open') && dR.getElementById('invoerTekst').value === '#pasta');
    dR.getElementById('invoerTerug').click(); await slaap(30);
    controle('pijltje in de zoekbalk: terug in het recept', wR.eval('receptStand.open') === 'pas01' && dR.getElementById('invoerTekst').value === '' && !dR.getElementById('receptBlok').hidden, wR.eval('receptStand.open'));
    dR.querySelector('#receptBlok .kopnotitie .tag').click(); await slaap(30);
    wR.history.back(); await slaap(60);
    controle('terugknop na de tag: ook terug in het recept', wR.eval('receptStand.open') === 'pas01' && dR.getElementById('invoerTekst').value === '', wR.eval('receptStand.open'));
    dR.getElementById('tab-winkels').click(); await slaap(20);
    wR.eval("winkelOpenen(winkels.find((w) => w.naam === 'Plus').id)"); await slaap(30);
    dR.querySelector('#winkelDetail .kopnotitie .tag').click(); await slaap(30);
    dR.getElementById('winkelsLinks').click(); await slaap(30);
    controle('tag in de winkelkop, dan het pijltje: terug in die winkel', wR.eval('winkelsStand.open') === wR.eval("winkels.find((w) => w.naam === 'Plus').id") && dR.getElementById('winkelsTekst').value === '');
    /* Vanuit de tagresultaten iets anders openen: het pijltje en terug werken daarna gewoon */
    wR.eval("winkelSluiten()"); dR.getElementById('tab-artikelen').click(); await slaap(20);
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'spa01', velden: { naam: 'Spaghetti', notitie: '#pasta' } }])"); await slaap(20);
    wR.eval("receptOpenen('spa01')"); await slaap(30);
    dR.querySelector('#receptBlok .kopnotitie .tag').click(); await slaap(30);
    [...dR.querySelectorAll('#receptBlok .receptrij')].find((r) => r.dataset.id === 'pas01').click(); await slaap(30);
    { const iv = dR.getElementById('invoerTekst'); iv.focus(); iv.value = 'xyz'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    dR.getElementById('invoerTerug').click(); await slaap(30);
    controle('tag, dan een ander recept geopend, typen en het pijltje: blijft in dat recept', wR.eval('receptStand.open') === 'pas01' && dR.getElementById('invoerTekst').value === '', wR.eval('receptStand.open'));
    wR.history.back(); await slaap(60);
    controle('daarna sluit terug dat recept (geen hangende terugstap)', !wR.eval('receptStand.open') && wR.eval('receptModus()'), wR.eval('receptStand.open'));
    wR.eval("receptOpenen('spa01')"); await slaap(30);
    dR.querySelector('#receptBlok .kopnotitie .tag').click(); await slaap(30);
    { const iv = dR.getElementById('invoerTekst'); iv.value = '#pas'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    dR.getElementById('invoerTerug').click(); await slaap(30);
    controle('tag, dan zelf de zoektekst veranderd en het pijltje: geen sprong terug naar het recept', !wR.eval('receptStand.open'), wR.eval('receptStand.open'));
    wR.close();
  }

  /* 5z44h. Op de lijst met "?" (kijk zelf hoeveel): in de filters ook "?×", zoals op Op de lijst; alleen voor een recept: geen getal. */
  if (deel('5z44h artikelen: op de lijst met "?": in Wekelijks ook "?×"')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const nu = w.eval('tijdstipTekst(new Date())');
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'mlk4h', velden: { naam: 'Melk4h', soort: 'wekelijks', aantal: '3', op: '${nu}', opvraag: '3' } }])`); await slaap(30);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const aantal = (f) => { w.eval("scherm.filter = '" + f + "'; tekenArtikelen()"); const r = d.querySelector('#scherm-artikelen .item[data-id="mlk4h"]');
      return r ? (r.querySelector('.aantal') || { textContent: '-' }).textContent : 'geen'; };
    const lijst = aantal('L'), wek = aantal('W');
    controle('op de lijst met "?": Op de lijst en Wekelijks allebei "?×" (niet niets, niet het vaste aantal)', lijst === '?×' && wek === '?×', lijst + ' | ' + wek);
    /* Schermlezer: "?×" niet letterlijk ("vraagteken maal") maar "aantal: kijk zelf", ook in Boodschappen. */
    w.eval("scherm.filter = 'L'; tekenArtikelen()");
    const rijL = d.querySelector('#scherm-artikelen .item[data-id="mlk4h"]'), knopL = rijL.querySelector('.tekstknop');
    const leesL = [...knopL.querySelectorAll('.naam > *')].filter((e) => e.getAttribute('aria-hidden') !== 'true').map((e) => e.textContent).join(' ');
    w.eval("boodschappenStand.id = ''"); d.getElementById('tab-boodschappen').click(); await slaap(30);
    const vink = [...d.querySelectorAll('#winkelLijst .wrij')].find((r) => /Melk4h/.test(r.textContent));
    const leesB = vink ? vink.querySelector('.vinkrond').getAttribute('aria-label') : 'geen';
    d.getElementById('tab-artikelen').click(); await slaap(20);
    controle('schermlezer bij "?×": Artikelen en Boodschappen zeggen "aantal: kijk zelf"', /aantal: kijk zelf/.test(leesL) && !/\?×/.test(leesL) && /aantal: kijk zelf/.test(leesB), leesL + ' | ' + leesB);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc44h', velden: { naam: 'Pap' } },
      { actie: 'nieuw', soort: 'artikel', id: 'mlk4h', velden: { naam: 'Melk4h', soort: 'wekelijks', aantal: '3' } }])`);
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'mlk4h', veld: 'op', oud: '', nieuw: '' }])");
    w.eval(`handelen([{ actie: 'voor', soort: 'artikel', id: 'mlk4h', recept: 'rc44h', naam: 'Pap', aantal: '1' }])`); await slaap(30);
    const voor = w.eval("(() => { const a = artikelOpId.get('mlk4h'); return !!a.op + '/' + !!a.opvoor; })()"), wekVoor = aantal('W');
    controle('alleen voor een recept op de lijst: in Wekelijks geen getal', voor === 'true/true' && wekVoor === '-', voor + ' | ' + wekVoor);
    w.close();
  }
  /* 5z44i. Zelf op de lijst (deze keer 3×) én voor een recept; uit het recept halen en Ongedaan maken: weer 3×. */
  if (deel('5z44i recepten: uit het recept halen en Ongedaan maken zet het eigen aantal terug')) {
    const w = await start(onedrive('artikel;Melk;soort=wekelijks;op=2026-11-20T10:00\nrecept;Pap;ingredienten={"i0001":{"naam":"Melk","aantal":"1","hoeveel":"500 ml"}}\n')), d = w.document;
    await rust(800);
    const st = () => w.eval("(() => { const r = model.artikelen.get(artikelen.find((a) => a.naam === 'Melk').id); return [r.opaantal || '-', r.opvraag || '-', r.voor ? Object.keys(r.voor).length : 0].join(); })()");
    w.eval("(() => { const r = recepten[0]; ingredientRondje(r, r.ingredienten[0]); })()"); await slaap(50);
    w.eval("(() => { const a = artikelen.find((a) => a.naam === 'Melk'); handelen([zetA(a.id, 'opvraag', a.rec.opvraag, ''), zetA(a.id, 'opaantal', '', '3', { keer: a.op })]); })()"); await slaap(30);
    const voor = st();
    w.eval("(() => { const r = recepten[0]; ingredientUit(r, r.ingredienten[0]); })()"); await slaap(50);
    [...d.querySelectorAll('.melding button')].find((b) => b.textContent.includes('Ongedaan')).click(); await slaap(50);
    const na = st();
    controle('uit het recept gehaald en Ongedaan maken: eigen aantal weer 3× (geen "?"), het recept weer op de lijst', voor.startsWith('3,-') && na === voor, voor + ' → ' + na);
    w.close();
  }
  if (deel('5z44d recepten: Deze keer en lijstaantal')) {
    const wR = await receptStart(false); const dR = wR.document;
    const { filters, sug, rec, vak, rijR, regels, melk, keuze, rijL, rijW, geh, wrij, balk, melkRij, tel, mk, wm, lamp, sto, prei, kaas } = receptHulp(wR);
    /* Deze keer, lijstaantal, eenmalig */
    /* Beginsituatie: recept Pasta verde. */
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'pas01', velden: { naam: 'Pasta verde' } }])"); await slaap(30);
    wR.eval('winkelSluiten()'); dR.getElementById('tab-artikelen').click(); await slaap(20);
    /* Wekelijks alleen voor een recept: Deze keer "?", Normaal 3 */
    dR.getElementById('tab-artikelen').click(); wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: a.op, nieuw: '' }]); handelen([{ actie: 'voor', soort: 'artikel', id: a.id, recept: 'pas01', naam: 'Pasta verde', aantal: '1' }]); })()"); await slaap(30);
    const mt = () => wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); return a.eigen + '|' + a.aantal + '|' + a.opvoor; })()");
    /* Wekelijks: geen teller; deze keer in Artikel bewerken (het blok Deze keer). */
    const dkOpen = async () => { melkRij().querySelector('.tekst').click(); await slaap(20); return dR.getElementById('artikelOpAantal'); };
    const dkKlik = async (...knoppen) => { const r = await dkOpen(); for (const k of knoppen) r.querySelector('.' + k).click(); const n = r.querySelector('.n').textContent; dR.getElementById('artikelOpslaan').click(); await slaap(30); return n; };
    melkRij().querySelector('.icoon').click(); await slaap(20);
    const geenTeller = !tel();
    let r0 = await dkOpen();
    controle('wekelijks (3) alleen voor een recept: geen teller; "?×" (oranje), Deze keer "?" met − uit, Normaal 3, recept als hint eronder, niets doorgestreept', geenTeller && !dR.getElementById('artikelDezeKeer').hidden && r0.querySelector('.n').textContent === '?' && r0.querySelector('.min').disabled && !dR.getElementById('artikelNaarNormaal').disabled && dR.querySelector('#artikelAantal .n').textContent === '3' && melkRij().querySelector('.aantal.onbekend').textContent === '?×' && !melkRij().querySelector('.normaal') && rr2(melkRij()) === '1×\u00A0· Pasta verde' && mt() === '0|3|true', mt());
    dR.getElementById('artikelNaarNormaal').click();
    controle('bij "?": de knop normaal zet deze keer op 3 (het vaste aantal), dan uit', r0.querySelector('.n').textContent === '3' && dR.getElementById('artikelNaarNormaal').disabled);
    dR.getElementById('artikelDicht').click(); if (dR.getElementById('keuze')) wR.eval('sluitKeuze()'); await slaap(20);
    let n = await dkKlik('meer');
    controle('+ vanaf "?": de standaard (3), je eigen keuze', n === '3' && melkRij().querySelector('.aantal').textContent === '3×' && !melkRij().querySelector('.normaal') && mt() === '3|3|false', mt());
    n = await dkKlik('min');
    controle('−: 2 deze keer, 3× doorgestreept voor 2×', n === '2' && melkRij().querySelector('.normaal').textContent === 'normaal 3×' && melkRij().querySelector('.aantal').textContent === '2×' && mt() === '2|3|false', mt());
    r0 = await dkOpen(); r0.querySelector('.min').click();
    controle('minstens 1, ook met een recept ("?" komt alleen van de recepten)', r0.querySelector('.n').textContent === '1' && r0.querySelector('.min').disabled);
    dR.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('1 bewaard', mt() === '1|3|false', mt());
    /* Een tweede recept erbij: "?" en wat het was (1) doorgestreept; + = wat het was (zo houden) */
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'nieuw', soort: 'recept', id: 'pap01', velden: { naam: 'Pap' } }, { actie: 'voor', soort: 'artikel', id: a.id, recept: 'pap01', naam: 'Pap', aantal: '2' }]); })()"); await slaap(30);
    r0 = await dkOpen();
    controle('recept erbij: "~~1×~~ ?×", Deze keer "?"', melkRij().querySelector('.normaal').textContent === 'normaal 1×' && melkRij().querySelector('.aantal.onbekend').textContent === '?×' && r0.querySelector('.n').textContent === '?' && mt() === '0|3|false', mt());
    dR.getElementById('artikelDicht').click(); await slaap(20);
    n = await dkKlik('meer');
    controle('+: wat het was (1), "?" weg', n === '1' && !melkRij().querySelector('.onbekend') && mt() === '1|3|false', mt());
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'voor', soort: 'artikel', id: a.id, recept: 'pap01', aantal: '' }]); })()"); await slaap(30);
    n = await dkKlik('meer', 'meer');
    controle('recept eraf → "?" (was 1); + + = 2', n === '2' && mt() === '2|3|false', n + ' ' + mt());
    n = await dkKlik('meer');
    controle('+: 3, lijstaantal leeg, niets doorgestreept', n === '3' && !melkRij().querySelector('.normaal') && mt() === '3|3|false', mt());
    /* Regelmatig, vast 1: + is gewoon zelf 1, zonder lijstaantal */
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); handelen([{ actie: 'voor', soort: 'artikel', id: a.id, recept: 'pas01', naam: 'Pasta verde', aantal: '2' }]); tekenArtikelen(); })()"); await slaap(30);
    /* Eenmalig: Deze keer in Artikel bewerken is het aantal zelf (geen Normaal). */
    const gOpen = async () => { rijL('Gehakt').querySelector('.tekst').click(); await slaap(20); return dR.getElementById('artikelAantal'); };
    let ga = await gOpen();
    controle('Gehakt (eenmalig) alleen voor het recept (2): Deze keer "?" met − uit, geen Normaal, achter de naam "?×"', ga.querySelector('.n').textContent === '?' && ga.querySelector('.min').disabled && dR.getElementById('artikelNormaalKop').textContent === 'Deze keer' && dR.getElementById('artikelDezeKeer').hidden && rijL('Gehakt').querySelector('.aantal.onbekend').textContent === '?×');
    ga.querySelector('.meer').click(); dR.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('+: 1, geen lijstaantal nodig', wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); return a.eigen + '|' + (a.rec.opaantal || '-'); })()") === '1|-');
    ga = await gOpen();
    controle('eenmalig: minstens 1', ga.querySelector('.n').textContent === '1' && ga.querySelector('.min').disabled);
    dR.getElementById('artikelDicht').click(); await slaap(20);
    /* Weer alleen voor het recept (zoals na het rondje in het recept) */
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'opvoor', oud: '', nieuw: '1' }]); })()"); await slaap(30);
    /* Boter: zelf op Eenmalig gezet (1), aanvinken in een recept → "?", recept weer uit → blijft staan met "?". */
    { wR.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'bot01', velden: { naam: 'Boter', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }, { actie: 'ingredient', soort: 'recept', id: 'pas01', ingredient: 'ibo01', naam: 'Boter', aantal: '1' }])"); await slaap(30);
      const bt = () => wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Boter'); return !!a.op + '|' + a.eigen + '|' + (a.opvoor || '-'); })()");
      const voor = bt();
      wR.eval("(() => { const r = recepten.find((x) => x.id === 'pas01'); ingredientRondje(r, r.ingredienten.find((x) => x.naam === 'Boter')); })()"); await slaap(30);
      const aan = bt();
      wR.eval("(() => { const r = recepten.find((x) => x.id === 'pas01'); ingredientRondje(r, r.ingredienten.find((x) => x.naam === 'Boter')); })()"); await slaap(30);
      controle('Boter zelf op Eenmalig (1): recept aan → "?", recept uit → blijft staan met "?"', [voor, aan, bt()].join(' ') === 'true|1|- true|0|- true|0|-', [voor, aan, bt()].join(' ')); }
    /* Eenmalig is een bron (tags, een tik opent bewerken), maar toont dezelfde aantallen ("?×") en receptregels als
       de lijst. Het aantal is bij eenmalig "deze keer": daar ophogen maakt het je eigen keuze, het recept uitzetten
       haalt het niet weg. */
    wR.eval("scherm.filter = 'E'; tekenArtikelen()"); await slaap(20);
    { const g = () => [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Gehakt');
      controle('Eenmalig (bron): dezelfde aantallen en receptregels als de lijst ("?×", "2× Pasta verde")', !!g() && g().querySelector('.aantal.onbekend').textContent === '?×' && rr2(g()) === '2×\u00A0· Pasta verde', g() && g().textContent);
      g().querySelector('.tekst').click(); await slaap(20);
      controle('Eenmalig, alleen voor het recept: Deze keer ook "?", − uit', dR.querySelector('#artikelAantal .n').textContent === '?' && dR.querySelector('#artikelAantal .min').disabled);
      dR.querySelector('#artikelAantal .meer').click(); dR.querySelector('#artikelAantal .meer').click(); dR.getElementById('artikelOpslaan').click(); await slaap(30);
      controle('Eenmalig: + + = 2, je eigen keuze', wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); return a.eigen + '|' + !!a.opvoor; })()") === '2|false');
      wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); handelen([{ actie: 'voor', soort: 'artikel', id: a.id, recept: 'pas01', aantal: '' }]); })()"); await slaap(30);
      controle('recept uit na ophogen in Eenmalig: blijft op de lijst, het aantal weer "?"', wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Gehakt'); return !!a.op + '|' + a.eigen; })()") === 'true|0' && g().querySelector('.aantal.onbekend').textContent === '?×');
      g().querySelector('.tekstknop').click(); await slaap(30);
      controle('Eenmalig: tik op de naam = meteen bewerken', !dR.getElementById('artikelScherm').hidden);
      dR.getElementById('artikelDicht').click(); await slaap(20);
      wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20); }
    /* Lijstaantal: op de lijst overal wat je deze keer koopt (zonder doorgestreept normaal buiten Op de lijst); niet op de lijst het vaste aantal */
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: a.op, nieuw: '' }]); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'aantal', oud: a.aantal > 1 ? String(a.aantal) : '', nieuw: '3' }]); })()"); await slaap(20);
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Melk'); handelen(opDeLijst(a, tijdstipTekst(new Date()))); })()"); await slaap(30);
    n = await dkKlik('min');
    controle('Op de lijst: − bij Deze keer maakt 2× deze keer, vast aantal blijft 3, 3× doorgestreept voor 2×, geen regeltje', mk() === '3|2|2|' && melkRij().querySelector('.aantal').textContent === '2×' && melkRij().querySelector('.normaal').textContent === 'normaal 3×' && !melkRij().querySelector('.rregel') && n === '2', mk());
    await dkKlik('meer');
    controle('terug op het vaste aantal: lijstaantal weer leeg, niets doorgestreept', mk() === '3||3|' && !melkRij().querySelector('.normaal'), mk());
    await dkKlik('min');
    wR.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(20);
    controle('Wekelijks, op de lijst: wat je deze keer koopt (2×), niets doorgestreept', melkRij().querySelector('.aantal').textContent === '2×' && !melkRij().querySelector('.normaal'),
      melkRij().querySelector('.aantal').textContent);
    melkRij().querySelector('.tekst').click(); await slaap(20);
    dR.querySelector('#artikelAantal .meer').click(); dR.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('Normaal in Artikel bewerken wijzigt het vaste aantal (4), het lijstaantal blijft 2', mk() === '4|2|2|', mk());
    wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    dR.getElementById('tab-boodschappen').click(); await slaap(30);
    controle('Boodschappen: 4× doorgestreept, 2×', wm().querySelector('.aantal').textContent === '2×' && wm().querySelector('.normaal').textContent === 'normaal 4×');
    wm().querySelector('.vink').click(); await slaap(30);
    controle('afgevinkt: lijstaantal weg', mk() === '4||4|', mk());
    await slaap(1600);
    wR.eval("terugOpLijst(artikelen.find((a) => a.naam === 'Melk').id)"); await slaap(30);
    controle('terugtikken in de winkelmand: weer 2× deze keer', mk() === '4|2|2|', mk());
    dR.getElementById('tab-artikelen').click(); await slaap(20);
    melkRij().querySelector('.rondje').click(); await slaap(20);
    [...dR.querySelectorAll('#weggehaald .item')].find((r) => naamVanRij(r) === 'Melk').querySelector('.rondje').click(); await slaap(30);
    controle('van de lijst en terugtikken: weer 2× deze keer', mk() === '4|2|2|', mk());
    /* Eenmalig: geen apart lijstaantal; Deze keer wijzigt het aantal zelf, overal hetzelfde */
    dR.getElementById('tab-artikelen').click(); wR.eval("scherm.filter = 'L'; handelen([{ actie: 'nieuw', soort: 'artikel', id: 'lam01', velden: { naam: 'Lampje', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }]); tekenArtikelen()"); await slaap(30);
    lamp().querySelector('.tekst').click(); await slaap(20);
    dR.querySelector('#artikelAantal .meer').click(); dR.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('eenmalig op Op de lijst: + wijzigt het aantal zelf (2), geen lijstaantal, niets doorgestreept', wR.eval("(() => { const a = artikelen.find((x) => x.id === 'lam01'); return a.aantal + '|' + (a.rec.opaantal || '') + '|' + a.opAantal; })()") === '2||2' && !lamp().querySelector('.normaal'));
    wR.eval("scherm.filter = 'E'; tekenArtikelen()"); await slaap(20);
    controle('filter Eenmalig: hetzelfde aantal (2×)', lamp().querySelector('.aantal').textContent === '2×');
    wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
    /* Recepten staan los van artikelen: artikel verwijderen raakt het recept niet; naam wijzigen door op de naam te tikken */
    wR.close();
  }

  if (deel('5z44e recepten: kladblok met eigen ingrediënten')) {
    const wR = await receptStart(false); const dR = wR.document;
    const { filters, sug, rec, vak, rijR, regels, melk, keuze, rijL, rijW, geh, wrij, balk, melkRij, tel, mk, wm, lamp, sto, prei, kaas } = receptHulp(wR);
    /* Recepten los van artikelen */
    dR.getElementById('tab-artikelen').click(); await slaap(20);
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'sto01', velden: { naam: 'Stoofpot' } }, { actie: 'ingredient', soort: 'recept', id: 'sto01', ingredient: 'ui001', naam: 'Uien', aantal: '2' }, { actie: 'nieuw', soort: 'artikel', id: 'uie01', velden: { naam: 'Uien', soort: 'eenmalig' } }])"); await slaap(30);
    wR.eval("artikelOpenen('uie01')"); await slaap(30);
    dR.getElementById('artikelWeg').click(); await slaap(30);
    wR.eval("receptOpenen('sto01')"); await slaap(30);
    controle('recept als kladblok: kop "Ingrediënten", invoer "Ingrediënt", blad-icoon, geen notitie of winkels van het artikel', dR.querySelector('#receptBlok .kopbalk h3').textContent === 'Ingrediënten' && dR.getElementById('invoerTekst').placeholder === 'Ingrediënt' &&
      !dR.querySelector('#ingredienten .notitie, #ingredienten .winkels'));
    { const ic = dR.querySelector('#ingredienten .item .icoon'), rd = dR.querySelector('#ingredienten .item .rondje');
      controle('ingrediënt: het icoon geen eigen stop (opent hetzelfde als de naam); rondje een vaste naam, de stand via aria-pressed',
        ic.tabIndex === -1 && ic.getAttribute('aria-hidden') === 'true' && / voor .* op de lijst$/.test(rd.getAttribute('aria-label')) && rd.hasAttribute('aria-pressed'),
        [ic.tabIndex, ic.getAttribute('aria-hidden'), rd.getAttribute('aria-label')].join(' | ')); }
    wR.eval("receptDicht(true)"); await slaap(20);
    controle('artikel Uien verwijderd: het ingrediënt Uien in Stoofpot blijft', wR.eval("!artikelen.find((a) => a.naam === 'Uien') && recepten.find((r) => r.id === 'sto01').ingredienten.map((x) => x.naam).join()") === 'Uien');
    wR.eval("receptOpenen('sto01')"); await slaap(30);
    dR.querySelector('#ingredienten .item .tekst').click(); await slaap(30);
    { const nm = dR.getElementById('bewerkNaam'); nm.value = 'Rode uien'; nm.dispatchEvent(new wR.Event('input')); dR.querySelector('#keuze .knop:not(.tweede)').click(); await slaap(30); }
    controle('tik op de naam: ingrediënt hernoemen (Rode uien)', sto() === 'Rode uien', sto());
    { const iv = dR.getElementById('invoerTekst'); iv.focus(); iv.value = 'pann'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    controle('typen in een recept stelt ook bestaande artikelnamen voor', [...dR.querySelectorAll('#tagLijst .tagoptie')].map((b) => b.getAttribute('aria-label') || '').join().indexOf('Nieuw ingrediënt') !== -1);
    { const iv = dR.getElementById('invoerTekst'); iv.value = ''; iv.dispatchEvent(new wR.Event('input')); iv.blur(); await slaap(20); }
    wR.eval("receptDicht(true)"); await slaap(20);
    /* Artikel hernoemd terwijl het voor een recept op de lijst staat: het recept vindt het terug (geen dubbel artikel) */
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'sou01', velden: { naam: 'Soep' } }, { actie: 'ingredient', soort: 'recept', id: 'sou01', ingredient: 'pre01', naam: 'Prei', aantal: '1' }])"); await slaap(30);
    wR.eval("receptOpenen('sou01')"); await slaap(30);
    dR.querySelector('#ingredienten .item .rondje').click(); await slaap(30);
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Prei'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'naam', oud: 'Prei', nieuw: 'Winterprei' }]); })()"); await slaap(30);
    controle('artikel hernoemd (Winterprei): in het recept staat Prei nog aan', prei().querySelector('.rondje').getAttribute('aria-pressed') === 'true' && naamVanRij(prei()) === 'Prei');
    prei().querySelector('.icoon').click(); await slaap(20);
    dR.querySelector('#bewerkAantal .meer').click(); dR.querySelector('#keuze .knop').click(); await slaap(30);
    controle('aantal in het paneel past de regel op de lijst aan (Winterprei 2×), geen tweede artikel', wR.eval("artikelen.filter((a) => /prei/i.test(a.naam)).map((a) => a.naam + ':' + a.opAantal).join()") === 'Winterprei:2');
    prei().querySelector('.tekstknop').click(); await slaap(20);
    dR.querySelector('#keuze .prul').click(); await slaap(30);
    controle('prullenbak: Winterprei van de lijst (stond er alleen voor Soep)', wR.eval("!artikelen.find((a) => a.naam === 'Winterprei').op"));
    wR.eval("receptDicht(true)"); await slaap(20);
    /* Ingrediënt hernoemen terwijl het op de lijst staat: de regel verhuist naar het artikel met de nieuwe naam */
    wR.eval("handelen([{ actie: 'nieuw', soort: 'recept', id: 'tos01', velden: { naam: 'Tosti' } }, { actie: 'ingredient', soort: 'recept', id: 'tos01', ingredient: 'kaz01', naam: 'kaas', aantal: '2' }, { actie: 'nieuw', soort: 'artikel', id: 'kas01', velden: { naam: 'Kaas', soort: 'regelmatig', op: tijdstipTekst(new Date()) } }])"); await slaap(30);
    wR.eval("(() => { const a = artikelen.find((x) => x.naam === 'Kaas'); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'opaantal', oud: '', nieuw: '3', keer: a.op }]); })()"); await slaap(20);
    wR.eval("receptOpenen('tos01')"); await slaap(30);
    dR.querySelector('#ingredienten .item .rondje').click(); await slaap(30);
    controle('rondje bij "kaas" (andere hoofdletters) gebruikt Kaas; stond er zelf op (lijstaantal 3) → "?" met Tosti 2', kaas('Kaas') === '2|2\u00A0Tosti', kaas('Kaas'));
    dR.querySelector('#ingredienten .item .tekst').click(); await slaap(30);
    { const nm = dR.getElementById('bewerkNaam'); nm.value = 'Geitenkaas'; nm.dispatchEvent(new wR.Event('input')); dR.querySelector('#keuze .knop:not(.tweede)').click(); await slaap(30); }
    controle('ingrediënt hernoemd (Geitenkaas): Kaas zonder Tosti blijft staan met "?", Geitenkaas nieuw eenmalig voor Tosti (2), rondje aan', kaas('Kaas') === '0|' && kaas('Geitenkaas') === '2|Tosti' &&
      dR.querySelector('#ingredienten .item .rondje').getAttribute('aria-pressed') === 'true', kaas('Kaas') + ' / ' + kaas('Geitenkaas'));
    { const iv = dR.getElementById('invoerTekst'); iv.focus(); iv.value = 'rode'; iv.dispatchEvent(new wR.Event('input')); await slaap(20); }
    controle('typen in een recept stelt ook ingrediënten uit andere recepten voor (Rode uien uit Stoofpot)', [...dR.querySelectorAll('#tagLijst .tagoptie .nm')].some((b) => b.textContent === 'Rode uien'), [...dR.querySelectorAll('#tagLijst .tagoptie .nm')].map((b) => b.textContent).join() + ' ' + dR.getElementById('tagLijst').hidden + ' ' + wR.eval("recepten.map((r) => r.naam + ':' + r.ingredienten.map((x) => x.naam).join('/')).join()"));
    { const iv = dR.getElementById('invoerTekst'); iv.value = ''; iv.dispatchEvent(new wR.Event('input')); iv.blur(); await slaap(20); }
    wR.eval("receptDicht(true)"); await slaap(20);
    wR.close();
    wR.close();
  }

  /* 5z93. Dagelijks gebruik: kort weg opent op het laatste tabblad; scherm aan in de winkel; trillen bij afvinken. */
  if (deel('5z93 app: openen op het laatste tabblad, scherm aan in de winkel, trillen bij afvinken')) {
    const actief = (w) => ['winkels', 'artikelen', 'boodschappen', 'doen', 'instellingen'].find((n) => !w.document.getElementById('scherm-' + n).hidden);
    const wK = await start(onedrive(BEGIN), { laatste: { s: 'boodschappen', t: Date.now() - 5 * 60000 } });
    const wL = await start(onedrive(BEGIN), { laatste: { s: 'boodschappen', t: Date.now() - 40 * 60000 } });
    const kortWeg = actief(wK), langWeg = actief(wL); wL.close();
    wK.eval("toonScherm('doen'); naarAchtergrond()"); await rust(200);
    const bewaard = await wK.eval("kvGet('laatste')");
    controle('kort weg (minder dan 30 min): opent op het laatste tabblad; langer weg: Artikelen; bij weggaan onthouden',
      [kortWeg, langWeg, bewaard && bewaard.s].join() === 'boodschappen,artikelen,doen', [kortWeg, langWeg, JSON.stringify(bewaard)].join(' / '));
    wK.close();
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    /* Nagebootst schermslot en trillen. */
    w.eval("window.__slots = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { const s = { los: false, l: [], " +
      "addEventListener(t, f) { this.l.push(f); }, release: async function () { this.los = true; this.l.forEach((f) => f()); } }; window.__slots.push(s); return s; } } });" +
      "window.__tril = []; navigator.vibrate = (ms) => { window.__tril.push(ms); return true; };");
    nieuweWinkel(w, 'wnk01', 'Plus'); await rust(300);
    const slots = () => w.eval("window.__slots.map((s) => (s.los ? 'L' : 'A')).join('')");
    w.eval("kiesWinkel('wnk01')"); d.getElementById('tab-boodschappen').click(); await rust(200);
    const uit = slots();
    d.getElementById('tab-instellingen').click(); await slaap(20);
    d.getElementById('swSchermAan').click(); await slaap(20);
    const opInstellingen = slots();
    d.getElementById('tab-boodschappen').click(); await slaap(50); const inWinkel = slots();
    d.getElementById('tab-artikelen').click(); await slaap(50); const weg = slots();
    d.getElementById('tab-boodschappen').click(); await slaap(50); const terug = slots();
    w.eval('schermAan.aangeraakt -= 31 * 60000; schermAanBijwerken()'); await slaap(50); const lang = slots();
    controle('scherm aan in de winkel: standaard uit; aan: alleen in Boodschappen met een winkel, los bij weggaan en na 30 min zonder aanraken',
      [uit, opInstellingen, inWinkel, weg, terug, lang].join('|') === '||A|L|LA|LL', [uit, opInstellingen, inWinkel, weg, terug, lang].join('|'));
    const melk = w.eval("artikelen.find((a) => a.naam === 'Melk').id");
    w.eval("afvinken(artikelOpId.get('" + melk + "'))"); await slaap(20); const zonder = w.eval('window.__tril.join()');
    w.eval("terugOpLijst('" + melk + "')"); await slaap(20);
    d.getElementById('tab-instellingen').click(); await slaap(20); d.getElementById('swTrillen').click(); await slaap(20);
    d.getElementById('tab-boodschappen').click(); await slaap(20);
    w.eval("afvinken(artikelOpId.get('" + melk + "'))"); await slaap(20); w.eval("terugOpLijst('" + melk + "')"); await slaap(20);
    const met = w.eval('window.__tril.join()');
    controle('trillen bij afvinken: standaard uit; aan: 10 ms bij afvinken en bij terugtikken', zonder === '' && met === '10,10', zonder + ' / ' + met);
    w.close();
  }
  /* 5z90. Terug of sluiten: een bewerkscherm (met Opslaan) sluit met × rechts, een scherm waar je in navigeert gaat
     terug met ‹ links; nooit allebei. */
  if (deel('5z90 app: terug of sluiten: bewerkscherm × rechts, navigeren ‹ links')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    nieuweWinkel(w, 'wnk01', 'Plus');
    w.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Keuken' } }, { actie: 'nieuw', soort: 'recept', id: 'rec01', velden: { naam: 'Soep' } }])");
    await rust(300);
    const kop = () => [...d.querySelectorAll('.wdkop')].find((k) => k.offsetParent !== null || !k.closest('[hidden]'));
    const vorm = () => { const k = kop(); if (!k) return 'geen'; const eerste = k.firstElementChild, laatste = k.lastElementChild;
      return (eerste.classList.contains('terug') ? '‹' : '') + (k.querySelector('[aria-label="Sluiten"]') === laatste ? '×' : (k.querySelector('[aria-label="Sluiten"]') ? '?' : '')); };
    const uit = {};
    w.eval("artikelOpenen(artikelen[0].id)"); await slaap(30); uit.artikel = vorm(); w.eval('artikelDicht()'); await slaap(20);
    w.eval("toonScherm('doen'); actieOpenen('act01')"); await slaap(30); uit.actie = vorm(); w.eval('actieDicht()'); await slaap(20);
    w.eval("toonScherm('winkels'); winkelOpenen('wnk01')"); await slaap(30); uit.winkel = vorm(); w.eval("toonScherm('artikelen')"); await slaap(20);
    w.eval("receptOpenen('rec01')"); await slaap(30); uit.recept = vorm(); w.eval('receptDicht(true)'); await slaap(20);
    w.eval("toonScherm('boodschappen'); logOpenen('aankoop')"); await slaap(30); uit.aankopen = vorm(); w.eval("toonScherm('artikelen')"); await slaap(20);
    w.eval("toonScherm('instellingen'); backupsOpenen()"); await slaap(50); uit.backups = vorm();
    controle('terug of sluiten: Artikel en Actie bewerken × rechts; Winkel, Recept, Aankopen en Backups ‹ links (nooit allebei)',
      JSON.stringify(uit) === '{"artikel":"×","actie":"×","winkel":"‹","recept":"‹","aankopen":"‹","backups":"‹"}', JSON.stringify(uit));
    w.close();
  }
  /* 5z92. Minder verkeer: in Doen hooguit elke 2 minuten de map bekijken (bezig); binnen 15 s terug in de app haalt niets op. */
  if (deel('5z92 doen: bezig-kijken elke 2 minuten; kort weg en terug haalt niets op')) {
    const od = onedrive(BEGIN), w = await start(od), d = w.document; await rust(300);
    const lijsten = () => od.verzoeken.filter((x) => /^GET .*\/children/.test(x)).length;
    d.getElementById('tab-doen').click(); await rust(300);
    const l0 = lijsten();
    w.eval('bezigHierKijken(true)'); await rust(200); const l1 = lijsten();
    w.eval('if (bezig.gekeken) bezig.gekeken.a -= 121000; bezigHierKijken(true)'); await rust(200); const l2 = lijsten();
    w.eval('bezigHierKijken()'); await rust(200); const l3 = lijsten();
    controle('doen: bij openen meteen kijken, bij het verversen pas na 2 minuten weer, bij terugkomen altijd', [l0 >= 1, l1 - l0, l2 - l1, l3 - l2].join() === 'true,0,1,1', [l0, l1, l2, l3].join());
    const v0 = od.verzoeken.length;
    w.eval('verborgenSinds = Date.now() - 5000; terugInBeeld()'); await rust(500); const kort = od.verzoeken.length - v0;
    const v1 = od.verzoeken.length;
    w.eval('sync.laatst -= 31000; verborgenSinds = Date.now() - 20000; terugInBeeld()'); await rust(500); const lang = od.verzoeken.length - v1;
    controle('terug in de app binnen 15 s: geen verzoeken; na langer wel (kenmerken, bezig)', kort === 0 && lang >= 2, kort + '/' + lang);
    w.close();
  }
  /* 5z98. Net gesynct: binnen 30 s na een geslaagde ronde, zonder wachtrij of fout, geen nieuwe ronde bij de vaste ronde, weer
     online of terugkomen; met iets in de wachtrij of na 30 s wel. */
  if (deel('5z98 sync: net gesynct, geen nieuwe ronde binnen 30 s')) {
    const od = onedrive(BEGIN), w = await start(od); await rust(400);
    const rondes = () => od.verzoeken.filter((x) => /^GET .*thuis\.json\?\$select=id,eTag/.test(x)).length;
    const na = async (js) => { const r0 = rondes(); w.eval(js); await rust(600); return rondes() - r0; };
    const vast = await na('vasteRonde()');
    const online = await na("window.dispatchEvent(new Event('online'))");
    const terug = await na('verborgenSinds = Date.now() - 20000; terugInBeeld()');
    const oud = await na('sync.laatst -= 31000; vasteRonde()');
    const metWacht = await na("handelen([{ actie: 'nieuw', soort: 'winkel', id: 'nsw01', velden: { naam: 'Markt' } }]); sync.laatst = Date.now(); vasteRonde()");
    controle('net gesynct: vaste ronde, weer online en terugkomen na 20 s halen niets; na 30 s of met een wijziging wel', [vast, online, terug, oud > 0, metWacht > 0].join() === '0,0,0,true,true', [vast, online, terug, oud, metWacht].join());
    w.close();
  }
  /* 5z99. In de winkel: de lijst van de map (bezig) geeft ook de eTag van thuis.json; gelijk en niets klaar = geen aparte
     controle van thuis.json. Veranderd (de ander vinkte af): wel de gewone ronde. */
  if (deel('5z99 sync: in de winkel één verzoek per 30 s als er niets verandert')) {
    const od = onedrive(BEGIN), w = await start(od); await rust(400);
    w.eval("boodschappenStand.id = 'pls'; toonScherm('boodschappen')"); await rust(800);
    const tel = (re) => od.verzoeken.filter((x) => re.test(x)).length;
    const kijk = () => tel(/^GET .*thuis\.json\?\$select=id,eTag/), lijst = () => tel(/^GET .*MAP\/children/);
    const ronde = async () => { const k0 = kijk(), l0 = lijst(), t0 = w.eval('sync.laatst'); w.eval('sync.laatst -= 31000; winkelVerversen()'); await rust(800);
      return [kijk() - k0, lijst() - l0, w.eval('sync.laatst') > t0 - 31000]; };
    const gelijk = await ronde();
    const jj = JSON.parse(od.bestanden['thuis.json'].tekst); jj.artikelen.wvr01 = { naam: 'Van de ander', soort: 'eenmalig' }; od.zet('thuis.json', JSON.stringify(jj));
    const veranderd = await ronde();
    controle('winkel: niets veranderd = alleen de lijst van de map (en "bijgewerkt" loopt mee); veranderd = ook de gewone ronde',
      JSON.stringify([gelijk, veranderd]) === JSON.stringify([[0, 1, true], [1, 1, true]]), JSON.stringify([gelijk, veranderd]));
    const log = async () => JSON.stringify(await w.eval("kvGet('logboek')") || []);
    const zonder0 = /geen eTag/.test(await log());
    od.lijstZonderETag = true;
    const zonder = await ronde();
    controle('winkel: geeft de echte maplijst geen eTag, dan de gewone ronde en één regel in het logboek', !zonder0 && zonder[0] === 1 && /maplijst geeft geen eTag/.test(await log()), zonder0 + ' ' + JSON.stringify(zonder) + ' ' + await log());
    w.close();
  }
  /* 5z9a. thuis.json verdwenen (melding staat er): de vaste ronde, de winkel en weer online zoeken niet opnieuw; terugkomen
     en Nu synchroniseren wel (de ander kan hem teruggezet hebben). */
  if (deel('5z9a sync: verdwenen bestand niet elke ronde opnieuw zoeken')) {
    const od = onedrive(BEGIN), w = await start(od), d = w.document; await rust(400);
    const bewaard = od.bestanden['thuis.json']; delete od.bestanden['thuis.json'];
    w.eval('sync.laatst = 0; planSync(0, true)'); await rust(800);
    const zoek = () => od.verzoeken.filter((x) => /^GET .*thuis\.json/.test(x)).length;
    const na = async (js) => { const z0 = zoek(); w.eval(js); await rust(800); return zoek() - z0; };
    const melding = !!d.getElementById('m-weg');
    const vast = await na('vasteRonde()');
    w.eval("boodschappenStand.id = 'pls'; toonScherm('boodschappen')"); await rust(300);
    const winkel = await na('winkelVerversen()');
    const online = await na("window.dispatchEvent(new Event('online'))");
    od.bestanden['thuis.json'] = bewaard;
    const terug = await na('verborgenSinds = Date.now() - 20000; terugInBeeld()');
    const daarna = await na('sync.laatst -= 31000; vasteRonde()');
    controle('verdwenen bestand: melding; vaste ronde, winkel en weer online zoeken niet; terugkomen wel (vindt hem terug), daarna weer gewoon',
      [melding, vast, winkel, online, terug > 0, !d.getElementById('m-weg'), daarna > 0].join() === 'true,0,0,0,true,true,true',
      [melding, vast, winkel, online, terug, !d.getElementById('m-weg'), daarna].join());
    w.close();
  }
  /* 5z9b. Eén vorm voor elke inklapkop: een vlak (klapkop) met het pijltje als enige eigen knop voor het inklappen; geen
     kop die zelf een knop is. Ook met alles in- en uitklappen erin (knopInKop vervangt geen kop meer). */
  if (deel('5z9b app: elke inklapkop dezelfde vorm (vlak met pijltje als knop)')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(400);
    const fout = [];
    const kijk = (scherm) => {
      for (const k of d.querySelectorAll('button.kopbalk, button.afdkop, button.uitklapper, button.subkop.klap')) fout.push(scherm + ': knop ' + k.className);
      for (const k of d.querySelectorAll('.klapkop')) if (k.querySelectorAll(':scope > .klappijl').length !== 1 || k.tagName !== 'DIV') fout.push(scherm + ': ' + k.className);
    };
    w.eval("toonScherm('artikelen')"); await slaap(30); kijk('artikelen');
    w.eval("boodschappenStand.mandje.set(artikelen[0].id, { id: artikelen[0].id, naam: artikelen[0].naam, winkel: 'pls', op: '', datum: datumTekst(new Date()) + 'T10:00' }); boodschappenStand.mandjeOpen = true; boodschappenStand.id = 'pls'; toonScherm('boodschappen')"); await slaap(30); kijk('boodschappen');
    const subkop = !!d.querySelector('.subkop.klap');
    w.eval("toonScherm('doen')"); await slaap(30); kijk('doen');
    w.eval("toonScherm('instellingen'); logboekOpenen()"); await slaap(30); kijk('logboek');
    w.eval("sluitKeuze(); toonScherm('artikelen'); groepKeuze({ titel: 'Verpakking', knop: document.body, huidig: '', kies: () => {}, onbekend: true, groepen: verpGroepen() })"); await slaap(30); kijk('verpakking');
    const tel = d.querySelectorAll('.klapkop').length;
    const k = d.querySelector('#keuze .uitklapper.klapkop'), voor = k ? klapStand(k) : 'geen'; if (k) { k.querySelector('span').click(); await slaap(20); }
    const na = k ? klapStand(d.querySelector('#keuze .uitklapper.klapkop')) : 'geen';
    controle('elke inklapkop: een vlak met één pijltje als knop, nergens een kop die zelf een knop is (ook de subkop in de winkelmand); tik op het vlak klapt', !fout.length && tel > 0 && subkop && voor !== na, fout.slice(0, 5).join(' | ') + ' ' + voor + '/' + na);
    w.close();
  }
  /* 5z9c. Welke winkel?: wat ook elders te koop is heet "Ook te koop bij" en staat dicht (met een gekozen winkel of een
     groep Nodig); zonder gekozen winkel en zonder Nodig heet het "Te koop bij" en staat het open. */
  if (deel('5z9c boodschappen: Welke winkel? met Ook te koop bij (dicht)')) {
    const w = await start(onedrive('winkel;Xwinkel\nwinkel;Ywinkel\nwinkel;Zwinkel\n')), d = w.document; await rust(400);
    const id = (n) => w.eval("winkels.find((x) => x.naam === " + JSON.stringify(n) + ").id");
    const x = id('Xwinkel'), y = id('Ywinkel');
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'okb01', velden: { naam: 'Melk', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }, "
      + "{ actie: 'plaats', soort: 'artikel', id: 'okb01', winkel: '" + x + "', afd: '' }, { actie: 'plaats', soort: 'artikel', id: 'okb01', winkel: '" + y + "', afd: '' }])");
    const koppen = () => { w.eval('winkelKiezen()'); const k = [...d.querySelectorAll('#keuze .uitklapper')].map((u) => u.querySelector('span').textContent + ':' + klapStand(u)).join(); w.eval('sluitKeuze()'); return k; };
    w.eval("boodschappenStand.id = ''; toonScherm('boodschappen')"); await slaap(20); const geen = koppen();
    w.eval("boodschappenStand.id = '" + x + "'"); const gekozen = koppen();
    w.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'okb02', velden: { naam: 'Kaas', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }, "
      + "{ actie: 'plaats', soort: 'artikel', id: 'okb02', winkel: '" + y + "', afd: '' }, { actie: 'nieuw', soort: 'artikel', id: 'okb03', velden: { naam: 'Brood', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }, "
      + "{ actie: 'plaats', soort: 'artikel', id: 'okb03', winkel: '" + id('Zwinkel') + "', afd: '' }, { actie: 'plaats', soort: 'artikel', id: 'okb03', winkel: '" + y + "', afd: '' }])");
    w.eval("boodschappenStand.id = ''"); const nodig = koppen();
    controle('Welke winkel?: zonder keuze en zonder Nodig "Te koop bij" open; met een gekozen winkel of Nodig "Ook te koop bij" dicht',
      /^Te koop bij:true/.test(geen) && /Ook te koop bij:false/.test(gekozen) && /Nodig:true/.test(nodig) && /Ook te koop bij:false/.test(nodig) && !/Alternatief/.test(geen + gekozen + nodig),
      [geen, gekozen, nodig].join(' | '));
    w.close();
  }
  /* 5z9d. Ingrediënt zoeken in een recept: een artikel staat in de suggesties met het icoon van zijn soort; het blad
     alleen voor wat uitsluitend als ingrediënt (in een ander recept) bestaat. */
  if (deel('5z9d recepten: suggesties met het icoon van de soort')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(400);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'sk1', velden: { naam: 'Zoeksla', soort: 'regelmatig' } },
      { actie: 'nieuw', soort: 'artikel', id: 'sk2', velden: { naam: 'Zoeksoep', soort: 'eenmalig' } },
      { actie: 'nieuw', soort: 'recept', id: 'zr1', velden: { naam: 'Zoekgerecht' } }, { actie: 'nieuw', soort: 'recept', id: 'zr2', velden: { naam: 'Zoekander' } }]);
      ingredientErbij(receptOpId.get('zr2'), 'Zoekpeper'); toonScherm('artikelen'); receptOpenen('zr1');`);
    await slaap(30);
    const v = d.getElementById('invoerTekst'); v.focus(); v.value = 'zoek'; v.dispatchEvent(new w.Event('input', { bubbles: true })); await slaap(30);
    const ic = (n) => { const o = [...d.querySelectorAll('#tagLijst .tagoptie')].find((b) => b.querySelector('.nm').textContent === n); return o ? o.querySelector('svg').innerHTML : 'geen'; };
    const pad = (l) => w.eval('PADEN.' + l);
    controle('suggesties in een recept: artikel met het icoon van zijn soort (regelmatig, eenmalig), los ingrediënt met het blad',
      ic('Zoeksla') === pad('R') && ic('Zoeksoep') === pad('E') && ic('Zoekpeper') === pad('I'), [ic('Zoeksla').slice(0, 30), ic('Zoeksoep').slice(0, 30), ic('Zoekpeper').slice(0, 30)].join(' | '));
    /* Een artikel verwijderen raakt het recept niet: het ingrediënt met die naam blijft staan. */
    w.eval("invoerLeeg(); ingredientErbij(receptOpId.get('zr1'), 'Zoeksla'); handelen([{ actie: 'weg', soort: 'artikel', id: 'sk1' }])"); await slaap(30);
    controle('artikel verwijderd: het ingrediënt met die naam blijft in het recept', !w.eval("artikelen.some((a) => a.naam === 'Zoeksla')")
      && w.eval("receptOpId.get('zr1').ingredienten.some((x) => x.naam === 'Zoeksla')"), w.eval("JSON.stringify(receptOpId.get('zr1').ingredienten.map((x) => x.naam))"));
    w.close();
  }
  /* 5z9j. Eenmalig op de lijst: Hoeveelheid in het bewerkscherm is die van deze keer ("4l melk"), net als het aantal. */
  if (deel('5z9j artikelen: eenmalige hoeveelheid in het bewerkscherm')) {
    const w = await start(onedrive('winkel;Plus\nartikel;Koffie;soort=wekelijks;hoeveel=500 g\n')), d = w.document; await rust(1200);
    const vak = d.getElementById('invoerTekst');
    await typEnter(w, vak, '4l melk');
    const id = w.eval("artikelen.find((a) => a.naam.toLowerCase() === 'melk').id");
    w.eval("artikelOpenen('" + id + "')"); await slaap(30);
    const hv = d.getElementById('artikelHoeveel');
    controle('eenmalig op de lijst: het veld toont de hoeveelheid van deze keer', hv.value === w.eval("hoeveelAlsTekst(artikelOpId.get('" + id + "').hoeveelEigen)") && hv.value !== '', hv.value);
    hv.value = '2 l'; hv.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    const r = w.eval("JSON.stringify([model.artikelen.get('" + id + "').ophoeveel || '', model.artikelen.get('" + id + "').hoeveel || ''])");
    controle('opslaan: eenmalig, de hoeveelheid hoort bij het artikel (geen aparte deze keer)', r === JSON.stringify(['', w.eval("hoeveelVeldLezen('2 l').delen")]), r);
    const kid = w.eval("artikelen.find((a) => a.naam === 'Koffie').id");
    w.eval("artikelOpenen('" + kid + "')"); await slaap(30);
    controle('wekelijks: het veld blijft wat je normaal koopt', d.getElementById('artikelHoeveel').value === w.eval("hoeveelAlsTekst(artikelOpId.get('" + kid + "').hoeveelNormaal)"), d.getElementById('artikelHoeveel').value);
    w.eval('artikelDicht()'); await slaap(20);
    /* Soort wisselen in het scherm: het veld volgt (deze keer ↔ normaal) zolang je het niet veranderde; niets gewijzigd. */
    const hvT = (veld) => w.eval("hoeveelAlsTekst(artikelOpId.get('" + id + "')." + veld + ")");
    const soortKnop = (n) => [...d.querySelectorAll('#artikelScherm .soorten button')].find((b) => b.textContent.includes(n));
    w.eval("artikelOpenen('" + id + "')"); await slaap(30);
    soortKnop('Wekelijks').click(); await slaap(20);
    const naW = d.getElementById('artikelHoeveel').value;
    soortKnop('Eenmalig').click(); await slaap(20);
    controle('soort wisselen: het veld volgt (Wekelijks: normaal, Eenmalig: deze keer); dan niets gewijzigd', naW === hvT('hoeveelNormaal') && d.getElementById('artikelHoeveel').value === hvT('hoeveelEigen')
      && !w.eval('bwGewijzigd()'), naW + ' / ' + d.getElementById('artikelHoeveel').value);
    /* Alleen de hoeveelheid veranderen = gewijzigd (terug vraagt). */
    const hvv = d.getElementById('artikelHoeveel'); hvv.value = '3 l'; hvv.dispatchEvent(new w.Event('input'));
    controle('alleen de hoeveelheid veranderd: gewijzigd', w.eval('bwGewijzigd()') === true);
    /* Intussen gekocht (door de ander): eenmalig is dan niet meer deze keer; je getypte hoeveelheid wordt de normale. */
    w.eval("(() => { const a = artikelOpId.get('" + id + "'); handelen([zetA(a.id, 'op', a.op, '')]); })()"); await slaap(30);
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    const r2 = w.eval("JSON.stringify([model.artikelen.get('" + id + "').hoeveel || '', !!model.artikelen.get('" + id + "').op])");
    controle('intussen gekocht: getypte hoeveelheid niet stil weg, maar normaal', r2 === JSON.stringify([w.eval("hoeveelVeldLezen('3 l').delen"), false]), r2);
    /* Samengevoegd met een ander artikel terwijl het scherm openstaat: het veld volgt het samengevoegde artikel. */
    w.eval("artikelOpenen('" + id + "')"); await slaap(30);
    w.eval("artikelBewerk.id = '" + kid + "'; artikelBijwerken()"); await slaap(20);
    controle('samengevoegd: het veld toont de hoeveelheid van het andere artikel (zijn soort), niets gewijzigd',
      d.getElementById('artikelHoeveel').value === w.eval("hoeveelAlsTekst(artikelOpId.get('" + kid + "').hoeveelNormaal)") && !w.eval('bwGewijzigd()'),
      d.getElementById('artikelHoeveel').value);
    w.close();
  }
  /* 5z9k. Eenheden in de schermen: ongewijzigd veld laat aantal en verpakking staan; maximaal 20 delen; typen bij een
     artikel dat niet op de lijst staat vervangt allebei; "Cola 1,5 l" = het bestaande "Cola 1,5l". */
  if (deel('5z9k app: eenheden in bewerken, ingrediënt, teller en typen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'mlk91', velden: { naam: 'Melkfles', soort: 'wekelijks', aantal: '3', verp: 'fles', hoeveel: '1 zak' } },
      { actie: 'nieuw', soort: 'artikel', id: 'zui91', velden: { naam: 'Zuivelmelk', soort: 'wekelijks', aantal: '3', hoeveel: '3000 ml' } },
      { actie: 'nieuw', soort: 'artikel', id: 'col91', velden: { naam: 'Cola 1,5l', soort: 'regelmatig' } },
      { actie: 'nieuw', soort: 'recept', id: 'rec91', velden: { naam: 'Soep' } }])`);
    w.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'rec91', ingredient: 'tom91', naam: 'Tomaten', aantal: '3', verp: 'blik', hoeveel: '1 zak' }])");
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const art = (id) => w.eval("(() => { const r = model.artikelen.get('" + id + "'); return [r.aantal, r.verp, r.hoeveel, r.notitie].join(); })()");
    /* Artikel bewerken: alleen de notitie; het veld "1 zak" blijft staan → aantal 3 en fles blijven. */
    w.eval("artikelOpenen('mlk91')"); await slaap(30);
    w.eval("artikelBewerk.notitie = 'koud'"); d.getElementById('artikelOpslaan').click(); await slaap(40);
    controle('bewerken: alleen de notitie gewijzigd → aantal en verpakking blijven (veld "1 zak" ongewijzigd)', art('mlk91') === '3,fles,1 zak,koud', art('mlk91'));
    /* Meer dan 20 delen: de melding. */
    w.eval("artikelOpenen('mlk91')"); await slaap(30);
    const hv = d.getElementById('artikelHoeveel'); hv.value = Array.from({ length: 21 }, (_, i) => (i + 1) + ' g').join(' + '); hv.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(40);
    controle('bewerken: meer dan 20 delen → "Maximaal 20 delen."', /Maximaal 20 delen\./.test(meldingTekst(d, 'm-hoeveel') || ''), meldingTekst(d, 'm-hoeveel') || 'geen melding');
    /* Ingrediënt: alleen de notitie → aantal 3 en blik blijven. */
    w.eval("receptOpenen('rec91')"); await slaap(30);
    const rij = [...d.querySelectorAll('#ingredienten .item')].find((r) => r.querySelector('.naam > span').textContent === 'Tomaten');
    rij.querySelector('.icoon').click(); await slaap(20);
    d.getElementById('bewerkNotitie').value = 'gepeld'; d.querySelector('#keuze .knop').click(); await slaap(30);
    const ing = w.eval("(() => { const x = receptOpId.get('rec91').ingredienten.find((y) => y.naam === 'Tomaten'); return [x.aantal, x.verp, x.hoeveel, x.notitie].join(); })()");
    controle('ingrediënt: alleen de notitie gewijzigd → aantal en verpakking blijven', ing === '3,blik,1 zak,gepeld', ing);
    w.eval('receptDicht(true)'); await slaap(20);
    /* Typen bij een artikel dat niet op de lijst staat: aantal én hoeveelheid zijn wat je typt (niet bovenop normaal). */
    const vak = d.getElementById('invoerTekst');
    w.eval("scherm.filter = ''; tekenArtikelen()");
    await typEnter(w, vak, 'zuivelmelk 1 l');
    const zm = w.eval("(() => { const a = artikelOpId.get('zui91'); return (a).eigen + '/' + hoeveelAlsTekst(a.hoeveelEigen); })()");
    controle('typen "zuivelmelk 1 l" (normaal 3× en 3 l, niet op de lijst) → 1× en 1 l', zm === '1/1 l', zm);
    await typEnter(w, vak, 'Cola 1,5 l');
    controle('"Cola 1,5 l" = het bestaande "Cola 1,5l" (geen nieuw artikel)', w.eval("artikelen.filter((a) => /^cola/i.test(a.naam)).length") === 1 && !!w.eval("artikelOpId.get('col91').op"));
    w.close();
  }
  /* 5z9l. Geen balk met sleutel en betaalkaart boven het toetsenbord (Chrome op Android): zoekvelden zijn type=search,
     velden met één regel in de bewerkschermen tekstvakken (naam groeit mee, link en hoeveelheid scrollen opzij). */
  /* 5z9s. Artikel bewerken: alleen Normaal veranderd, Deze keer niet aangeraakt en gelijk aan normaal: volgt in beeld mee. */
  if (deel('5z9s artikelen: Artikel bewerken, Deze keer volgt Normaal zolang je het niet aanraakt')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'mlk9s', velden: { naam: 'Melk9s', soort: 'wekelijks', aantal: '3', hoeveel: '500 g', op: tijdstipTekst(new Date()) } },
      { actie: 'nieuw', soort: 'artikel', id: 'kaa9s', velden: { naam: 'Kaas9s', soort: 'wekelijks', aantal: '3', op: tijdstipTekst(new Date()), opaantal: '5' } }])`);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const waarden = () => [d.querySelector('#artikelOpAantal .n').textContent, d.getElementById('artikelOpHoeveel').value, d.querySelector('#artikelAantal .n').textContent,
      d.getElementById('artikelHoeveel').value].join('/');
    const hv = (id, x) => { const e = d.getElementById(id); e.value = x; e.dispatchEvent(new w.Event('input')); };
    w.eval("artikelOpenen('mlk9s')"); await slaap(20);
    d.querySelector('#artikelAantal .meer').click(); hv('artikelHoeveel', '1 kg'); await slaap(20);
    const volgt = waarden();
    w.eval('artikelDicht()'); await slaap(20);
    if (d.getElementById('keuze')) { [...d.querySelectorAll('#keuze .knop')].find((b) => /Weggooien|Niet opslaan/.test(b.textContent)).click(); await slaap(20); }
    /* Deze keer zelf aangeraakt, of afwijkend van normaal: blijft staan. */
    w.eval("artikelOpenen('mlk9s')"); await slaap(20);
    d.querySelector('#artikelOpAantal .meer').click(); d.querySelector('#artikelOpAantal .min').click(); d.querySelector('#artikelAantal .meer').click(); await slaap(20);
    const aangeraakt = waarden();
    w.eval('artikelDicht()'); await slaap(20);
    if (d.getElementById('keuze')) { [...d.querySelectorAll('#keuze .knop')].find((b) => /Weggooien|Niet opslaan/.test(b.textContent)).click(); await slaap(20); }
    w.eval("artikelOpenen('kaa9s')"); await slaap(20);
    for (let i = 0; i < 3; i++) d.querySelector('#artikelAantal .meer').click();
    await slaap(20);
    const afwijkend = waarden();
    controle('Deze keer volgt Normaal (4, 1 kg) zolang niet aangeraakt; aangeraakt of afwijkend (5) blijft het staan, ook als normaal er even gelijk aan was',
      volgt === '4/1 kg/4/1 kg' && aangeraakt === '3/500 g/4/500 g' && afwijkend === '5//6/', [volgt, aangeraakt, afwijkend].join(' | '));
    w.close();
  }
  if (deel('5z9t artikelen: Deze keer volgt Normaal niet bij alleen voor recepten, wel weer na de knop normaal')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const hv = (id, x) => { const e = d.getElementById(id); e.value = x; e.dispatchEvent(new w.Event('input')); };
    /* Boter staat alleen voor Lasagne op de lijst: Normaal wijzigen zet hem niet zelf op de lijst. */
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcz9t', velden: { naam: 'Lasagne' } },
      { actie: 'ingredient', soort: 'recept', id: 'rcz9t', ingredient: 'ing9t', naam: 'Boter9t', aantal: '1' },
      { actie: 'nieuw', soort: 'artikel', id: 'bot9t', velden: { naam: 'Boter9t', soort: 'wekelijks', aantal: '2' } }])`); await slaap(30);
    w.eval("handelen(voorHandelingen(receptOpId.get('rcz9t'), receptOpId.get('rcz9t').ingredienten[0], 1))"); await slaap(30);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("artikelOpenen('bot9t')"); await slaap(20);
    hv('artikelHoeveel', '500 g'); await slaap(20);
    const dkVeld = d.getElementById('artikelOpHoeveel').value;
    w.eval('artikelOpslaan()'); await slaap(50);
    const bot = w.eval("(() => { const a = artikelOpId.get('bot9t'); return [a.eigen, !!a.opvoor].join(); })()");
    controle('alleen voor recepten: Normaal 500 g laat Deze keer leeg en zet het artikel niet zelf op de lijst',
      dkVeld === '' && bot === '0,true', dkVeld + ' | ' + bot);
    /* Ook alleen voor recepten: na de knop normaal volgt Deze keer wel (zonder eigen afwijking bij Opslaan). */
    w.eval("artikelOpenen('bot9t')"); await slaap(20);
    d.getElementById('artikelNaarNormaal').click(); await slaap(10);
    d.querySelector('#artikelAantal .meer').click(); await slaap(20);
    const knopVolgt = d.querySelector('#artikelOpAantal .n').textContent + '/' + d.querySelector('#artikelAantal .n').textContent;
    w.eval('artikelOpslaan()'); await slaap(50);
    const botNa = w.eval("(() => { const r = model.artikelen.get('bot9t'); return [r.aantal, r.opaantal || '-'].join(); })()");
    controle('alleen voor recepten, na de knop normaal: Deze keer volgt Normaal (3/3), opgeslagen zonder eigen lijstaantal',
      knopVolgt === '3/3' && botNa === '3,-', knopVolgt + ' | ' + botNa);
    /* Na de knop normaal volgt Deze keer weer, ook als het artikel een eigen lijstaantal had. */
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'kaa9t', velden: { naam: 'Kaas9t', soort: 'wekelijks', aantal: '3', hoeveel: '200 g', op: tijdstipTekst(new Date()), opaantal: '5', ophoeveel: '400 g' } }])`);
    await slaap(20);
    const waarden = () => [d.querySelector('#artikelOpAantal .n').textContent, d.getElementById('artikelOpHoeveel').value, d.querySelector('#artikelAantal .n').textContent,
      d.getElementById('artikelHoeveel').value].join('/');
    w.eval("artikelOpenen('kaa9t')"); await slaap(20);
    const volgtBegin = w.eval('artikelBewerk.dk.volgt');
    d.getElementById('artikelNaarNormaal').click(); await slaap(10);
    d.querySelector('#artikelAantal .meer').click(); hv('artikelHoeveel', '300 g'); await slaap(20);
    const na = waarden();
    w.eval('artikelOpslaan()'); await slaap(50);
    const rec = w.eval("(() => { const r = model.artikelen.get('kaa9t'); return [r.aantal, r.opaantal || '-', r.hoeveel, r.ophoeveel || '-'].join(); })()");
    controle('na de knop normaal volgt Deze keer een latere wijziging van Normaal (4, 300 g); opgeslagen zonder eigen afwijking',
      volgtBegin === false && na === '4/300 g/4/300 g' && rec === '4,-,300 g,-', volgtBegin + ' | ' + na + ' | ' + rec);
    w.close();
  }
  if (deel('5z9m artikelen: Artikel bewerken, Deze keer en Normaal bij Wekelijks en Regelmatig op de lijst')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'mlk9m', velden: { naam: 'Melk9', soort: 'wekelijks', aantal: '2', op: tijdstipTekst(new Date()), opaantal: '3', ophoeveel: '4 l' } },
      { actie: 'nieuw', soort: 'artikel', id: 'kaa9m', velden: { naam: 'Kaas9', soort: 'regelmatig', hoeveel: '500 g' } },
      { actie: 'nieuw', soort: 'artikel', id: 'ein9m', velden: { naam: 'Eenmalig9', op: tijdstipTekst(new Date()) } }])`);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    const zicht = () => [...d.querySelectorAll('#artikelScherm h3, #artikelScherm .veld label, #artikelScherm .vlabel')].filter((x) => !x.closest('[hidden]'))
      .map((x) => x.textContent).filter((t) => ['Deze keer', 'Normaal', 'Aantal', 'Hoeveelheid', 'Hoeveelheid normaal'].includes(t)).join(',');
    const waarden = () => [d.querySelector('#artikelOpAantal .n').textContent, d.getElementById('artikelOpHoeveel').value, d.querySelector('#artikelAantal .n').textContent,
      d.getElementById('artikelHoeveel').value].join('/');
    const rec = (id) => w.eval(`(() => { const r = model.artikelen.get('${id}'); return [r.aantal || '1', r.opaantal || '-', r.ophoeveel || '-', r.hoeveel || '-'].join(); })()`);
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    controle('Wekelijks op de lijst: koppen Deze keer (Aantal, Hoeveelheid) en Normaal (Aantal, Hoeveelheid); deze keer 3 en 4 l, normaal 2 en leeg',
      zicht() === 'Deze keer,Aantal,Hoeveelheid,Normaal,Aantal,Hoeveelheid' && waarden() === '3/4 l/2/' && !d.querySelector('#artikelOpAantal .keuzeknop') && !!d.querySelector('#artikelAantal .keuzeknop'),
      zicht() + ' | ' + waarden());
    const kl = () => [...d.querySelectorAll('#artikelScherm .dkblok')].filter((b) => !b.hidden && b.classList.contains('kader')).map((b) => b.dataset.kl).join();
    controle('kaders: Deze keer in de kleur van eenmalig, Normaal in die van de soort (wekelijks)', kl() === 'E,W', kl());
    /* De knop normaal: aan als deze keer afwijkt; zet aantal en hoeveelheid terug (bewaard bij Opslaan). */
    const nk = () => d.getElementById('artikelNaarNormaal');
    const nkAan = !nk().disabled && nk().textContent === 'normaal' && nk().parentElement.id === 'artikelOpAantal';
    nk().click();
    const nkNa = waarden() + '/' + nk().disabled + '/' + rec('mlk9m');
    w.eval('artikelDicht(); sluitKeuze()'); await slaap(20);
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    const nkNiet = waarden();
    const hn0 = d.getElementById('artikelHoeveel'); hn0.value = '4 l'; hn0.dispatchEvent(new w.Event('input'));
    const nkVolgt = nk().disabled;
    d.querySelector('#artikelAantal .meer').click();
    const nkGelijk = nk().disabled;
    hn0.value = '5 l'; hn0.dispatchEvent(new w.Event('input'));
    const nkHoeveel = nk().disabled;
    w.eval('artikelDicht(); sluitKeuze()'); await slaap(20);
    controle('knop normaal: aan bij 3 en 4 l; tik = 2 en leeg, knop uit, nog niets bewaard; sluiten zonder opslaan laat het staan; ' +
      'normaal ook 4 l maar aantal anders = aan; normaal + (3) = uit; dan normaal 5 l (aantal gelijk, hoeveelheid anders) = aan',
      nkAan && nkNa === '2//2//true/2,3,4 l,-' && nkNiet === '3/4 l/2/' && !nkVolgt && nkGelijk && !nkHoeveel,
      [nkAan, nkNa, nkNiet, nkVolgt, nkGelijk, nkHoeveel].join(' | '));
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    nk().click(); d.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('knop normaal en Opslaan: deze keer weer normaal (geen lijstaantal, geen eigen hoeveelheid)', rec('mlk9m') === '2,-,-,-', rec('mlk9m'));
    w.eval(`handelen([{ actie: 'zet', soort: 'artikel', id: 'mlk9m', veld: 'opaantal', oud: '', nieuw: '3', keer: model.artikelen.get('mlk9m').op },
      { actie: 'zet', soort: 'artikel', id: 'mlk9m', veld: 'ophoeveel', oud: '', nieuw: '4 l' }])`); await slaap(20);
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    const sluitVraagt = () => { d.getElementById('artikelDicht').click(); const v = !!d.getElementById('keuze'); if (v) w.eval('sluitKeuze()'); return v; };
    d.querySelector('#artikelOpAantal .min').click();
    controle('deze keer wijzigen telt als wijziging (sluiten vraagt het)', sluitVraagt());
    const hv = d.getElementById('artikelOpHoeveel'); hv.value = ''; hv.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('opslaan: deze keer 2 (= normaal: lijstaantal leeg), hoeveelheid weg; normaal ongewijzigd', rec('mlk9m') === '2,-,-,-', rec('mlk9m'));
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    d.querySelector('#artikelOpAantal .meer').click(); d.querySelector('#artikelOpAantal .meer').click();
    const hv2 = d.getElementById('artikelOpHoeveel'); hv2.value = '1,5l'; hv2.dispatchEvent(new w.Event('input'));
    const hn = d.getElementById('artikelHoeveel'); hn.value = '1 l'; hn.dispatchEvent(new w.Event('input'));
    d.getElementById('artikelOpslaan').click(); await slaap(30);
    controle('opslaan: deze keer 4× en 1,5 l, normaal 1 l (los van elkaar)', rec('mlk9m') === '2,4,1500 ml,1000 ml', rec('mlk9m'));
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    const naOpen = waarden();
    [...d.querySelectorAll('#artikelScherm .soorten button')][0].click(); await slaap(20);
    const alsEenmalig = zicht();
    [...d.querySelectorAll('#artikelScherm .soorten button')][2].click(); await slaap(20);
    const alsRegelmatig = zicht();
    w.eval('artikelDicht()'); await slaap(20);
    controle('weer open: 4/1,5 l/2/1 l; in het scherm Eenmalig gekozen: alleen Deze keer (het aantal zelf); Regelmatig: weer allebei', naOpen === '4/1,5 l/2/1 l' && alsEenmalig === 'Deze keer,Aantal,Hoeveelheid' &&
      alsRegelmatig === 'Deze keer,Aantal,Hoeveelheid,Normaal,Aantal,Hoeveelheid', [naOpen, alsEenmalig, alsRegelmatig].join(' | '));
    w.eval("artikelOpenen('kaa9m')"); await slaap(20);
    const nietOp = zicht() + '/' + d.getElementById('artikelHoeveel').value, klR = kl();
    w.eval('artikelDicht()'); w.eval("artikelOpenen('ein9m')"); await slaap(20);
    const eenmalig = zicht(), klE = kl();
    controle('kaders: regelmatig Normaal turkoois (R), eenmalig Deze keer (E)', klR === 'R' && klE === 'E', klR + ' ' + klE);
    w.eval('artikelDicht()'); await slaap(20);
    controle('niet op de lijst: alleen Normaal; eenmalig op de lijst: alleen Deze keer', nietOp === 'Normaal,Aantal,Hoeveelheid/500 g' && eenmalig === 'Deze keer,Aantal,Hoeveelheid', nietOp + ' | ' + eenmalig);
    /* Intussen gekocht (van de lijst): het blok gaat weg; een verpakking half: geen aantal bij deze keer. */
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    w.eval("handelen([{ actie: 'zet', soort: 'artikel', id: 'mlk9m', veld: 'op', oud: model.artikelen.get('mlk9m').op, nieuw: '' }])"); await slaap(30);
    const gekocht = zicht();
    w.eval('artikelDicht()'); w.eval("handelen(opDeLijst(artikelOpId.get('mlk9m'), tijdstipTekst(new Date())))"); await slaap(20);
    w.eval("artikelOpenen('mlk9m')"); await slaap(20);
    d.querySelector('#artikelAantal .keuzeknop').click(); await slaap(20);
    [...d.querySelectorAll('#keuze .optie')].find((o) => o.textContent === 'half').click(); await slaap(20);
    const rij = d.getElementById('artikelOpAantal'), zichtbaar = (e) => !!e && !e.closest('[hidden]');
    const half = !zichtbaar(rij.querySelector('.aantalknoppen')) && !zichtbaar(rij.querySelector('.vlabel')) && zichtbaar(d.getElementById('artikelNaarNormaal'));
    w.eval('artikelDicht()'); await slaap(20);
    controle('intussen gekocht: Deze keer weg; verpakking half: geen aantal bij Deze keer, de knop normaal blijft', gekocht === 'Normaal,Aantal,Hoeveelheid' && half, gekocht + ' | ' + half);
  }
  if (deel('5z9n artikelen: Artikel bewerken, randgevallen (opslaan, soortwissel, half/heel, sync, terugzetten, schermlezer)')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const rec = (id) => w.eval(`(() => { const r = model.artikelen.get('${id}'); return r ? [r.aantal || '1', r.opaantal || '-', r.ophoeveel || '-', r.hoeveel || '-', r.verp || '-',
      r.opvoor ? 'voor' : '-', r.opvraag || '-', r.soort].join() : 'weg'; })()`);
    const zv = (id, v) => { const e = d.getElementById(id); e.value = v; e.dispatchEvent(new w.Event('input')); };
    const open = async (id) => { w.eval("artikelOpenen('" + id + "')"); await slaap(20); };
    const opslaan = async () => { d.getElementById('artikelOpslaan').click(); await slaap(30); };
    const soort = async (i) => { [...d.querySelectorAll('#artikelScherm .soorten button')][i].click(); await slaap(20); };
    const n = (id) => d.querySelector('#' + id + ' .n').textContent;
    const nu = w.eval('tijdstipTekst(new Date())');
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc9n1', velden: { naam: 'Rec9n' } },
      { actie: 'nieuw', soort: 'artikel', id: 'w9n01', velden: { naam: 'W9n1', soort: 'wekelijks', aantal: '3', hoeveel: '500 g', op: '${nu}', opaantal: '5', ophoeveel: '1 l' } },
      { actie: 'nieuw', soort: 'artikel', id: 'e9n02', velden: { naam: 'E9n2', soort: 'eenmalig', op: '${nu}', opvoor: '1' } },
      { actie: 'voor', soort: 'artikel', id: 'e9n02', recept: 'rc9n1', naam: 'Rec9n', aantal: '2' },
      { actie: 'nieuw', soort: 'artikel', id: 'w9n03', velden: { naam: 'W9n3', soort: 'wekelijks', verp: 'half', op: '${nu}' } },
      { actie: 'nieuw', soort: 'artikel', id: 'w9n04', velden: { naam: 'W9n4', soort: 'wekelijks', op: '${nu}', opaantal: '3' } },
      { actie: 'nieuw', soort: 'artikel', id: 'e9n05', velden: { naam: 'E9n5', soort: 'eenmalig', aantal: '3', op: '${nu}', opvoor: '1' } },
      { actie: 'voor', soort: 'artikel', id: 'e9n05', recept: 'rc9n1', naam: 'Rec9n', aantal: '1' },
      { actie: 'nieuw', soort: 'artikel', id: 'w9n06', velden: { naam: 'W9n6', soort: 'wekelijks', aantal: '2', op: '${nu}', opaantal: '5', ophoeveel: '1 l' } },
      { actie: 'nieuw', soort: 'artikel', id: 'w9n07', velden: { naam: 'W9n7', soort: 'wekelijks', op: '${nu}' } },
      { actie: 'nieuw', soort: 'artikel', id: 'e9n08', velden: { naam: 'E9n8', soort: 'eenmalig', aantal: '3', op: '${nu}', opvraag: '3' } }])`); await slaap(30);
    /* 1. Normaal en deze keer samen: deze keer tegen het nieuwe normaal. Bij openen tonen de eenheidknoppen de eenheid
       uit hun veld; ook na een andere soort. */
    await open('w9n01');
    const eh = () => d.querySelector('#artikelHoeveel + .eenhknop').textContent + '/' + d.querySelector('#artikelOpHoeveel + .eenhknop').textContent;
    const ehOpen = eh(); await soort(0); const ehE = eh(); await soort(1);
    controle('bewerken: eenheidknoppen volgen hun veld (openen: g en l; eenmalig gekozen: het tweede blok l)', ehOpen === 'g/l' && ehE.startsWith('l/'), ehOpen + ' ' + ehE);
    d.querySelector('#artikelAantal .min').click();
    d.querySelector('#artikelOpAantal .min').click(); d.querySelector('#artikelOpAantal .min').click();
    zv('artikelHoeveel', '1 l'); zv('artikelOpHoeveel', '500 g');
    await opslaan();
    controle('bewerken: normaal 2 en 1 l, deze keer 3 en 500 g in één keer: allebei bewaard', rec('w9n01') === '2,3,500 g,1000 ml,-,-,-,wekelijks', rec('w9n01'));
    /* 2. Eenmalig alleen voor een recept: + en een hoeveelheid samen. */
    await open('e9n02');
    d.querySelector('#artikelAantal .meer').click(); zv('artikelHoeveel', '2 l');
    await opslaan();
    controle('bewerken: eenmalig "?": + en 2 l samen, de hoeveelheid blijft (zelf op de lijst)', rec('e9n02') === '1,-,-,2000 ml,-,-,-,eenmalig', rec('e9n02'));
    /* 3. Half → pak, deze keer 3. */
    await open('w9n03');
    d.querySelector('#artikelAantal .keuzeknop').click(); await slaap(20);
    [...d.querySelectorAll('#keuze .optie')].find((o) => o.textContent === 'pak').click(); await slaap(20);
    d.querySelector('#artikelOpAantal .meer').click(); d.querySelector('#artikelOpAantal .meer').click();
    await opslaan();
    controle('bewerken: half → pak met deze keer 3: niet afgekapt', rec('w9n03') === '1,3,-,-,pak,-,-,wekelijks', rec('w9n03'));
    /* 4. Deze keer 3 → half: deze keer 1, geen lijstaantal. */
    await open('w9n04');
    d.querySelector('#artikelAantal .keuzeknop').click(); await slaap(20);
    [...d.querySelectorAll('#keuze .optie')].find((o) => o.textContent === 'half').click(); await slaap(20);
    const verborgen = d.querySelector('#artikelOpAantal .aantalknoppen').hidden + '/' + n('artikelOpAantal');
    await opslaan();
    controle('bewerken: half kiezen bij deze keer 3: deze keer 1 (teller verborgen), geen lijstaantal', verborgen === 'true/1' && rec('w9n04') === '1,-,-,-,half,-,-,wekelijks', verborgen + ' ' + rec('w9n04'));
    /* 5. Eenmalig "?" → Wekelijks in het scherm. */
    await open('e9n05');
    await soort(1);
    const vijf = [d.getElementById('artikelNormaalKop').textContent, n('artikelAantal'), d.getElementById('artikelDezeKeer').hidden, n('artikelOpAantal')].join();
    await opslaan();
    controle('bewerken: eenmalig "?" → wekelijks: Normaal het vaste aantal 3, Deze keer "?"; opgeslagen: aantal 3 blijft', vijf === 'Normaal,3,false,?' && rec('e9n05') === '3,-,-,-,-,voor,-,wekelijks', vijf + ' ' + rec('e9n05'));
    /* 6. Wekelijks (normaal 2, deze keer 5) → Eenmalig: deze keer gaat mee. */
    await open('w9n06');
    await soort(0);
    const zes = d.getElementById('artikelNormaalKop').textContent + ',' + n('artikelAantal') + ',' + d.getElementById('artikelHoeveel').value +
      ',' + d.getElementById('artikelDezeKeer').hidden;
    await opslaan();
    controle('bewerken: wekelijks → eenmalig: alleen het blok Deze keer met 5 en 1 l (geen tweede Deze keer bovenaan); opgeslagen: aantal 5, geen lijstaantal, 1 l blijft',
      zes === 'Deze keer,5,1 l,true' && rec('w9n06') === '5,-,-,1 l,-,-,-,eenmalig', zes + ' ' + rec('w9n06'));
    /* 9. Verpakking in de hoeveelheid van deze keer: als het artikel er nog geen heeft. */
    await open('w9n07');
    zv('artikelOpHoeveel', '250 g + 3 pakjes');
    await opslaan();
    controle('bewerken: "250 g + 3 pakjes" bij deze keer: aantal 3 en verpakking pakje', rec('w9n07') === '1,3,250 g,-,pakje,-,-,wekelijks', rec('w9n07'));
    /* 10. Schermlezer: de kaders zijn benoemde groepen, de knop voluit. */
    await open('w9n01');
    const groep = (b) => b.getAttribute('role') + ':' + (b.getAttribute('aria-labelledby') ? d.getElementById(b.getAttribute('aria-labelledby')).textContent : '-');
    const tien = [...d.querySelectorAll('#artikelScherm .dkblok')].map(groep).join() + ',' + d.getElementById('artikelNaarNormaal').getAttribute('aria-label');
    w.eval('artikelDicht()'); await slaap(20);
    controle('bewerken: kaders als groep met hun kop, knop "Deze keer zoals normaal"', tien === 'group:Deze keer,group:Normaal,Deze keer zoals normaal', tien);
    /* 11. + vanaf "?" volgt een sync (wat het was). */
    await open('e9n08');
    const voor = w.eval("$('artikelAantal').vanaf");
    w.eval("handelen([zetA('e9n08', 'opvraag', '3', '2')])"); w.eval('artikelBijwerken()'); await slaap(20);
    const na11 = w.eval("$('artikelAantal').vanaf");
    controle('bewerken: + vanaf "?" volgt een sync (3 → 2)', voor === 3 && na11 === 2, voor + ' ' + na11);
    /* 8. Intussen verwijderd, terugzetten: het aantal (eenmalig "?") en je wijzigingen bij Deze keer blijven. */
    w.eval("handelen([zetA('e9n08', 'opvraag', '2', '3')])"); w.eval('artikelBijwerken()'); await slaap(20);
    w.eval("handelen([{ actie: 'weg', soort: 'artikel', id: 'e9n08' }])"); await slaap(30);
    const tz = [...d.querySelectorAll('#meldingen .melding button')].find((b) => b.textContent === 'Terugzetten');
    if (tz) { tz.click(); await slaap(30); }
    controle('bewerken: eenmalig "?" intussen verwijderd, terugzetten: aantal 3 en "?" blijven', !!tz && rec('e9n08') === '3,-,-,-,-,-,3,eenmalig', rec('e9n08'));
    await open('w9n06'); w.eval('artikelDicht()');
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'w9n10', velden: { naam: 'W9n10', soort: 'wekelijks', aantal: '2', op: '${nu}' } }])`); await slaap(20);
    await open('w9n10');
    d.querySelector('#artikelOpAantal .meer').click(); d.querySelector('#artikelOpAantal .meer').click();
    w.eval("handelen([{ actie: 'weg', soort: 'artikel', id: 'w9n10' }])"); await slaap(30);
    const tz2 = [...d.querySelectorAll('#meldingen .melding button')].find((b) => b.textContent === 'Terugzetten');
    if (tz2) { tz2.click(); await slaap(30); }
    controle('bewerken: wekelijks met deze keer 4, intussen verwijderd, terugzetten: deze keer 4 blijft', !!tz2 && rec('w9n10') === '2,4,-,-,-,-,-,wekelijks', rec('w9n10'));
  }
  if (deel('5z9o artikelen: samenvoegen terwijl Artikel bewerken open staat vraagt niet om opslaan')) {
    const odM = onedrive('artikel;Kaas;soort=eenmalig\n');
    const echt = odM.fetch; let offline = false;
    odM.fetch = async (u, i) => { if (offline) throw new TypeError('Failed to fetch'); return echt(u, i); };
    const wM = await start(odM); await rust(800);
    offline = true;
    wM.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'lok01', velden: { naam: 'Melk', soort: 'wekelijks', aantal: '2' } }])`); await slaap(300);
    const j = JSON.parse(odM.bestanden['thuis.json'].tekst); j.artikelen.mlk99 = { naam: 'Melk', soort: 'wekelijks', aantal: '3', notitie: 'van de ander' }; odM.zet('thuis.json', JSON.stringify(j));
    wM.eval("artikelOpenen('lok01')");
    offline = false; wM.eval('planSync(0)'); await slaap(1500);
    const st = [wM.eval('artikelBewerk.oud.id') !== 'lok01', wM.eval('artikelBewerk.nm.aantal'), wM.eval('bwGewijzigd()'), wM.document.querySelector('#artikelAantal .n').textContent].join();
    controle('bewerken: samengevoegd (andere id): aantal 3 van het samengevoegde, niets gewijzigd', st === 'true,3,false,3', st);
    wM.close();
  }
  if (deel('5z9p artikelen: zoeken in Eenheid en Verpakking (ook op een deel)')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'zgk01', velden: { naam: 'Zoekgroep', soort: 'eenmalig' } }])`);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("artikelOpenen('zgk01')"); await slaap(30);
    const zoek = async (q) => { const i = d.getElementById('groepZoek'); i.value = q; i.dispatchEvent(new w.Event('input')); await slaap(10); };
    const zicht = () => [...d.querySelectorAll('#keuze .groeplijst > .optie, #keuze .groeplijst [role=group]')].map((g) => g.classList.contains('optie') ? g.textContent :
      g.getAttribute('aria-label') + '(' + g.querySelector('.tal').textContent + ':' + [...g.querySelectorAll('.optie')].map((o) => o.textContent).join(' ') + ')').join(' ');
    d.querySelector('#artikelHoeveel + .eenhknop').click(); await slaap(20);
    const veld = d.getElementById('groepZoek');
    const leeg = veld.type + '/' + veld.placeholder + '/' + d.querySelector('#keuze .zoeklinks').getAttribute('aria-label') + '/' + (d.activeElement === veld);
    /* Gewicht eerst dichtklappen: zoeken toont hem toch open. */
    [...d.querySelectorAll('#keuze .groeplijst [role=group]')].find((g) => g.getAttribute('aria-label') === 'Gewicht').querySelector('.klapkop').click(); await slaap(10);
    const dicht = !d.querySelector('#keuze [aria-label="Gewicht"] .optie');
    await zoek('gew'); const gew = zicht();
    await zoek('wicht'); const wicht = zicht();
    await zoek('ons'); const ons = zicht() + '/' + d.querySelector('#keuze .zoeklinks').getAttribute('aria-label');
    await zoek('xyz'); const niets = zicht();
    d.querySelector('#keuze .zoeklinks').click(); await slaap(10);
    const terug = veld.value + '/' + d.querySelectorAll('#keuze .groeplijst [role=group]').length;
    controle('Eenheid: zoekbalk onderin (zoeken, niet meteen het toetsenbord); zoekt op eenheden, niet op de kop ("gew", "wicht" = niets); "ons" = alleen ons, open en geteld; niets = leeg; ← maakt leeg',
      leeg === 'search/Zoek eenheid/Zoeken/false' && dicht && gew === '' && wicht === '' && ons === 'Gewicht(1:ons)/Leegmaken' && niets === '' && terug === '/4',
      [leeg, dicht, gew, wicht, ons, niets, terug].join(' | '));
    [...d.querySelectorAll('#keuze .groeplijst [role=group]')].find((g) => g.getAttribute('aria-label') === 'Gewicht').querySelector('.klapkop').click(); await slaap(10);
    await zoek('pon');
    veld.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await slaap(20);
    controle('Eenheid: Enter kiest de bovenste treffer (pond)', !d.getElementById('keuze') && /pond/.test(d.getElementById('artikelHoeveel').value), d.getElementById('artikelHoeveel').value);
    d.querySelector('#artikelAantal .keuzeknop').click(); await slaap(20);
    const vleeg = zicht().startsWith('? ');
    await zoek('pak'); const pak = [...d.querySelectorAll('#keuze .groeplijst .optie')].map((o) => o.textContent);
    await zoek('fl'); const fl = zicht();
    await zoek('onb'); const onb = zicht();
    await zoek('?'); const vraag = zicht();
    /* Zonder treffer is er geen "?": dan rood in de controle hieronder, niet een vastgelopen test. */
    const onbOptie = d.querySelector('#keuze .groeplijst > .optie.onbekend'), lab = onbOptie && onbOptie.getAttribute('aria-label');
    w.eval('sluitKeuze()'); w.eval('artikelDicht(); sluitKeuze()'); await slaap(20);
    controle('Verpakking: "pak" vindt alleen verpakkingen met pak erin, niet alles onder de kop Verpakkingen', pak.length > 0 && pak.every((t) => t.includes('pak')), pak.join());
    controle('Verpakking: ook een zoekbalk; geen verpakking heet "?" (schermlezer: onbekend); "fl" = fles en flesje ("?" weg); "onb" en "?" = "?"',
      vleeg && /^\w+\(2:fles flesje\)$/.test(fl) && onb === '?' && vraag === '?' && lab === 'onbekend', [vleeg, fl, onb, vraag, lab].join(' | '));
  }
  if (deel('5z9r app: opslag: afgebroken vastleggen (volle schijf, alleen abort) geeft de melding en laat de app niet hangen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(800);
    const dbv = await w.eval('db()'), echt = dbv.transaction.bind(dbv);
    /* Na de laatste gelukte put breekt het vastleggen af: zoals bij een volle schijf alleen 'abort', geen 'error'. */
    dbv.transaction = (naam, modus) => {
      const t = echt(naam, modus);
      if (modus !== 'readwrite') return t;
      let open = 0;
      const st = t.objectStore('kv'), put = st.put.bind(st);
      st.put = (...a) => { open++; const r = put(...a); r.addEventListener('success', () => { if (--open === 0) t.abort(); }); return r; };
      t.objectStore = () => st;
      return t;
    };
    d.getElementById('tab-winkels').click(); await slaap(20);
    d.getElementById('winkelsTekst').value = 'Afbreektest'; d.getElementById('winkelsPlus').click();
    await slaap(300);
    const m = d.getElementById('m-opslag');
    dbv.transaction = echt;
    controle('afgebroken opslaan: melding "Opslaan niet gelukt"', !!m && m.querySelector('p').textContent === 'Opslaan niet gelukt', m && m.textContent);
    if (m) { m.querySelector('button').click(); await slaap(200); }
    controle('daarna opnieuw proberen lukt: melding weg', !d.getElementById('m-opslag'));
    w.close();
  }
  if (deel('5z9q app: geen menu van de browser (laptop overal, telefoon behalve in een tekstvak); de eigen menu\'s blijven')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'cmn01', velden: { naam: 'Menutest', soort: 'eenmalig', notitie: 'Een notitie', op: tijdstipTekst(new Date()) } }])`);
    d.getElementById('tab-artikelen').click(); await slaap(30);
    const echt = w.matchMedia;
    const als = (muis) => { w.matchMedia = (q) => ({ matches: /pointer: fine/.test(q) ? muis : echt(q).matches, addEventListener() {} }); };
    const menu = (el) => { const e = new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
    const plekken = () => [d.querySelector('header'), d.getElementById('tab-winkels'), d.getElementById('invoerTekst'), d.querySelector('#scherm-instellingen') || d.body];
    als(true);
    const laptop = plekken().map(menu).join();
    const rij = [...d.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Menutest');
    const eigen = menu(rij.querySelector('.tekst')) && !!d.getElementById('keuze');
    w.eval('sluitKeuze()'); await slaap(20);
    als(false);
    const telefoon = plekken().map(menu).join();
    w.matchMedia = echt;
    controle('laptop: geen browsermenu (kop, tabblad, tekstvak, scherm), de rechtsklik op een rij opent de notitie; telefoon: alleen in een tekstvak het browsermenu',
      laptop === 'true,true,true,true' && eigen && telefoon === 'true,true,false,true', [laptop, eigen, telefoon].join(' | '));
  }
  if (deel('5z9l app: zoekvelden en tekstvakken zonder automatisch invullen')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const zoek = ['invoerTekst', 'logZoek', 'bzTekst', 'doenTekst', 'winkelsTekst'].filter((id) => d.getElementById(id).type !== 'search');
    controle('zoekvelden zijn type=search', !zoek.length, zoek.join());
    controle('Mijn naam (Instellingen) is een tekstvak met één regel', d.getElementById('telNaam').tagName === 'TEXTAREA' && d.getElementById('telNaam').classList.contains('eenregel'));
    w.eval(`handelen([{ actie: 'nieuw', soort: 'artikel', id: 'vel91', velden: { naam: 'Veldtest', soort: 'eenmalig' } },
      { actie: 'nieuw', soort: 'actie', id: 'vel92', velden: { naam: 'Veldactie' } }, { actie: 'nieuw', soort: 'recept', id: 'vel93', velden: { naam: 'Veldrecept' } },
      { actie: 'ingredient', soort: 'recept', id: 'vel93', ingredient: 'vel94', naam: 'Ui', aantal: '1' }])`);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("artikelOpenen('vel91')"); await slaap(30);
    const soortVan = (id) => { const e = d.getElementById(id); return e ? e.tagName + '.' + e.className : 'weg'; };
    const art = ['artikelHoeveel', 'artikelLink'].map(soortVan).join();
    /* Enter maakt geen nieuwe regel; een geplakte regelovergang wordt een spatie. */
    const link = d.getElementById('artikelLink');
    const ev = new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); link.dispatchEvent(ev);
    link.value = 'https://a.nl\nb'; link.dispatchEvent(new w.Event('input'));
    controle('Artikel bewerken: Hoeveelheid en Link één regel; Enter geen nieuwe regel; plakken met regelovergang = spatie',
      art === 'TEXTAREA.eenregel,TEXTAREA.eenregel' && ev.defaultPrevented && link.value === 'https://a.nl b', art + ' | ' + link.value);
    /* Een toets in de naam meet alleen de naam (één keer opmaak berekenen), een regelovergang wordt een spatie. */
    w.eval("window.__gemeten = []; { const echt = vakGroei; vakGroei = (v) => { window.__gemeten.push(v.id); return echt(v); }; }");
    const naamVak = d.getElementById('artikelNaam'); naamVak.value = 'Veld\ntest'; naamVak.dispatchEvent(new w.Event('input'));
    controle('Artikel bewerken: een toets in de naam meet alleen de naam; regelovergang = spatie', w.eval('window.__gemeten.join()') === 'artikelNaam' && naamVak.value === 'Veld test',
      w.eval('window.__gemeten.join()') + ' | ' + naamVak.value);
    w.eval('artikelDicht()'); await slaap(20);
    if (d.getElementById('keuze')) { [...d.querySelectorAll('#keuze .knop')].find((b) => /Weggooien|Niet opslaan/.test(b.textContent)).click(); await slaap(20); }
    d.getElementById('tab-doen').click(); await slaap(20);
    w.eval("actieOpenen('vel92')"); await slaap(30);
    controle('Actie: Link één regel', soortVan('actieLink') === 'TEXTAREA.eenregel', soortVan('actieLink'));
    w.eval('actieDicht()'); await slaap(20);
    d.getElementById('tab-artikelen').click(); await slaap(20);
    w.eval("receptOpenen('vel93')"); await slaap(30);
    d.querySelector('#ingredienten .item .icoon').click(); await slaap(30);
    const nm = d.getElementById('bewerkNaam');
    const paneel = [soortVan('bewerkNaam'), soortVan('bewerkHoeveel')].join();
    nm.value = 'Een hele lange naam die zeker niet op één regel past in het paneel'; nm.dispatchEvent(new w.Event('input'));
    const e2 = new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); nm.dispatchEvent(e2); await slaap(30);
    controle('Ingrediënt: Naam groeit mee, Hoeveelheid één regel; Enter bewaart (geen nieuwe regel)',
      paneel === 'TEXTAREA.groei,TEXTAREA.eenregel' && e2.defaultPrevented && w.eval("receptOpId.get('vel93').ingredienten[0].naam").startsWith('Een hele lange'), paneel);
    w.close();
  }
  /* 5z91. Focusrand alleen bij het toetsenbord: Tab of een pijltje zet hem aan, aanraken weer uit; typen niet. */
  if (deel('5z91 app: focusrand alleen bij het toetsenbord')) {
    const w = await start(onedrive(BEGIN)), d = w.document; await rust(300);
    const h = d.documentElement, toets = (doel, key) => doel.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
    const st = [h.classList.contains('toets')];
    toets(d.body, 'Tab'); st.push(h.classList.contains('toets'));
    d.body.dispatchEvent(new w.Event('pointerdown', { bubbles: true })); st.push(h.classList.contains('toets'));
    toets(d.body, 'ArrowDown'); st.push(h.classList.contains('toets'));
    d.body.dispatchEvent(new w.Event('pointerdown', { bubbles: true }));
    toets(d.getElementById('invoerTekst'), 'ArrowLeft'); toets(d.body, 'a'); st.push(h.classList.contains('toets'));
    controle('focusrand: uit bij start, aan na Tab, uit na aanraken, aan na een pijltje; niet door typen of een pijltje in een veld', st.join() === 'false,true,false,true,false', st.join());
    w.close();
  }
  /* 5z94. Naar links vegen op een ingrediënt: altijd het paneel (notitie, recept met aantal, gegevens van het artikel). */
  if (deel('5z94 recepten: vegen op een ingrediënt opent altijd het paneel')) {
    const wR = await receptStart(); const dR = wR.document;
    const { rijR } = receptHulp(wR);
    wR.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'iba01', naam: 'Basilicum', aantal: '1', hoeveel: '20 g' }, " +
      "{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', notitie: 'Volle melk' }])"); await slaap(30);
    wR.eval("receptOpenen('las01')"); await slaap(30);
    const paneel = async (naam) => {
      const act = wR.eval('veegActies')(rijR(naam)); if (!act.links) return 'geen paneel';
      act.links(); await slaap(30);
      const k = dR.getElementById('keuze'), uit = k ? [k.querySelector('h3').textContent, ...[...k.querySelectorAll('.nregel')].map((n) => (n.classList.contains('grijs') ? 'g:' : '') + n.textContent)].join(' | ') : 'dicht';
      if (k) k.querySelector('.kruis').click(); await slaap(20);
      return uit;
    };
    const geh = await paneel('Gehakt'), bas = await paneel('Basilicum'), mel = await paneel('Melk');
    controle('vegen op een ingrediënt zonder notitie: paneel met recept en aantal, en soort en winkel van het artikel', /^Gehakt \| 2×\u00A0· Lasagne \| g:Eenmalig · 1× \| g:Plus$/.test(geh), geh);
    controle('vegen op een ingrediënt zonder artikel: paneel met recept en hoeveelheid', bas === 'Basilicum | 20\u00A0g\u00A0· Lasagne', bas);
    controle('vegen op een ingrediënt met notitie: de notitie bovenaan', /^Melk \| Volle melk \| 4×\u00A0· Lasagne \| g:Wekelijks · 3× \| g:Plus$/.test(mel), mel);
    wR.close();
  }
  /* 5z44f. Notitie bij een ingrediënt: in het recept, op de lijst (achter de eigen notitie, met blaadje),
     in het artikel (alleen lezen), zoeken op tag, en in Boodschappen een tik op de notitie = alles in een paneel. */
  if (deel('5z44f recepten: notitie bij een ingrediënt')) {
    const wR = await receptStart(); const dR = wR.document;
    const { rijR, rijL, wrij } = receptHulp(wR);
    wR.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'notitie', oud: '', nieuw: 'Halfvol #zuivel' }])"); await slaap(30);
    wR.eval("receptOpenen('las01')"); await slaap(30);
    rijR('Gehakt').querySelector('.tekstknop').click(); await slaap(20);
    const k = dR.getElementById('keuze');
    controle('ingrediënt bewerken: Naam en Notitie, geen Link', !!k && !!k.querySelector('#bewerkNaam') && !!k.querySelector('#bewerkNotitie') && !k.querySelector('#bewerkLink') && k.querySelector('h3').textContent === 'Ingrediënt');
    k.querySelector('#bewerkNotitie').value = 'Rundergehakt\n\n\n500 g #slager '; k.querySelector('.knop').click(); await slaap(30);
    const x = wR.eval("JSON.stringify(model.recepten.get('las01').ingredienten.get('igh01'))");
    controle('ingrediënt: notitie opgeslagen (opgeschoond), naam blijft', x === JSON.stringify({ naam: 'Gehakt', aantal: '2', notitie: 'Rundergehakt\n\n500 g #slager' }) || JSON.parse(x).notitie === 'Rundergehakt\n\n500 g #slager' && JSON.parse(x).naam === 'Gehakt', x);
    controle('recept: notitie onder het ingrediënt (getal en eenheid vast bij elkaar), tags eronder', !!rijR('Gehakt').querySelector('.notitie .ntekst') && rijR('Gehakt').querySelector('.notitie .ntekst').textContent === 'Rundergehakt\n\n500\u00A0g' && rijR('Gehakt').querySelector('.notitie .tag').textContent === '#slager');
    rijR('Gehakt').querySelector('.tekstknop').click(); await slaap(20);
    { const kk = dR.getElementById('keuze'); controle('ingrediënt bewerken: notitie staat er weer', kk.querySelector('#bewerkNotitie').value === 'Rundergehakt\n\n500 g #slager'); kk.querySelector('.kruis').click(); await slaap(20); }
    wR.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', notitie: 'Volle melk' }])"); await slaap(20);
    rijR('Gehakt').querySelector('.rondje').click(); await slaap(20);
    rijR('Melk').querySelector('.rondje').click(); await slaap(20);
    wR.eval("receptDicht(true)"); await slaap(20);
    wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(30);
    const rr = (r) => [...r.querySelectorAll('.notitie > *')].map((c) => c.className + ':' + c.textContent).join(' | ');
    controle('op de lijst: Gehakt alleen voor Lasagne → regel met pannetje en "2× Lasagne", regel met blaadje en de notitie (zonder tags)', !!rijL('Gehakt') && rr(rijL('Gehakt')) === 'rregel:2× · Lasagne | rregel:Rundergehakt 500 g' && !!rijL('Gehakt').querySelector('.rregel svg'), rijL('Gehakt') && rr(rijL('Gehakt')));
    controle('op de lijst: Melk eigen notitie (zonder tags en link), dan de receptregels', rr(rijL('Melk')) === 'ntekst:Halfvol | rregel:4×\u00A0· Lasagne | rregel:Volle melk', rr(rijL('Melk')));
    wR.eval("handelen([{ actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'ime01', notitie: 'Volle melk' }, { actie: 'nieuw', soort: 'recept', id: 'pan01', velden: { naam: 'Pannenkoeken' } }, { actie: 'ingredient', soort: 'recept', id: 'pan01', ingredient: 'ime02', naam: 'Melk', aantal: '1', notitie: 'Halfvol mag ook' }, { actie: 'voor', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, recept: 'pan01', naam: 'Pannenkoeken', aantal: '1', ing: 'ime02' }])"); await slaap(30);
    controle('op de lijst: meer recepten met een notitie → per recept een regel, met de receptnaam', rr(rijL('Melk')) === 'ntekst:Halfvol | rregel:4×\u00A0· Lasagne | rregel:Volle melk | rregel:1×\u00A0· Pannenkoeken | rregel:Halfvol mag ook', rr(rijL('Melk')));
    wR.eval("handelen([{ actie: 'voor', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, recept: 'pan01', aantal: '' }])"); await slaap(30);
    const vak = dR.getElementById('invoerTekst');
    vak.focus(); vak.value = '#slag'; vak.dispatchEvent(new wR.Event('input')); await slaap(20);
    controle('zoeken op een tag uit de notitie van een ingrediënt vindt het artikel (en staat in de tagkeuze)', [...dR.querySelectorAll('#lijst .item')].map(naamVanRij).join() === 'Gehakt' && [...dR.querySelectorAll('#tagLijst .tagoptie')].some((b) => /slager/.test(b.textContent)), [...dR.querySelectorAll('#lijst .item')].map(naamVanRij).join());
    vak.value = ''; vak.dispatchEvent(new wR.Event('input')); vak.blur(); await slaap(20);
    /* 31: vegen = altijd het paneel (notitie, receptregels, grijs soort en winkels); tik = meteen bewerken. */
    wR.eval('veegActies')(rijL('Melk')).links(); await slaap(30);
    { const vol = dR.querySelector('#keuze .notitievol');
      controle('vegen op Op de lijst: paneel met naam, notitie, receptregel en grijs soort en winkels', dR.querySelector('#keuze h3').textContent === 'Melk'
        && !!vol && /Halfvol/.test(vol.textContent) && /4×\u00A0· LasagneVolle melk/.test(vol.textContent) && vol.querySelectorAll('.nregel').length === 5 && /Wekelijks · 3×Plus$/.test(vol.textContent) && vol.querySelectorAll('.nregel.grijs').length === 2, vol && vol.textContent);
      dR.querySelector('#keuze .kruis').click(); await slaap(20); }
    rijL('Melk').querySelector('.tekstknop').click(); await slaap(30);
    { const sch = dR.getElementById('artikelScherm');
      controle('tik op Op de lijst: meteen het bewerkscherm (alle velden, onderbalk)', !sch.hidden && sch.querySelector('.wdkop h2').textContent === 'Artikel' && !dR.getElementById('artikelBewerk') && !sch.querySelector(':scope > .notitievol') && !dR.getElementById('balk-artikel').hidden && !!dR.getElementById('artikelNaam')); }
    const rn = dR.getElementById('artikelRnot');
    controle('artikel bewerken: receptregel (aantal, recept, notitie) onder het notitieveld, alleen lezen; het notitieveld zelf onveranderd', !!rn && !rn.hidden && rn.textContent === '4×\u00A0· LasagneVolle melk' && rn.querySelectorAll('.nregel').length === 2 && !rn.querySelector('textarea,input') && dR.getElementById('artikelNotitie').value === 'Halfvol #zuivel', rn && rn.textContent);
    dR.getElementById('artikelDicht').click(); await slaap(20);
    wR.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(30);
    [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk').querySelector('.tekstknop').click(); await slaap(30);
    { const mw = [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
      controle('filter Wekelijks: tags wel, receptregels en link niet', !!mw && !!mw.querySelector('.ntags .tag') && !mw.querySelector('.rregel') && !mw.querySelector('.link')); }
    controle('artikel vanaf een ander filter (Wekelijks): meteen bewerken', !dR.getElementById('artikelScherm').hidden && !dR.getElementById('artikelBewerk'));
    dR.getElementById('artikelDicht').click(); await slaap(20);
    wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(30);
    dR.getElementById('tab-boodschappen').click(); await slaap(50);
    const vinkVoor = wR.eval('boodschappenStand.mandje.size');
    const vk = wrij('Melk').querySelector('.vink');
    const pe = (type) => { const e = new wR.Event(type, { bubbles: true, cancelable: true }); e.clientX = 50; e.clientY = 50; e.button = 0; vk.dispatchEvent(e); return e; };
    pe('pointerdown'); await slaap(200);
    pe('pointerup'); vk.click(); await slaap(20);
    controle('Boodschappen: kort tikken (0,2 s) op een rij met notitie opent niets en vinkt af', !dR.getElementById('keuze') && wR.eval('boodschappenStand.mandje.size') === vinkVoor + 1, wR.eval('boodschappenStand.mandje.size'));
    wR.eval("terugOpLijst(artikelen.find((a) => a.naam === 'Melk').id)"); await slaap(1700);
    { const v2 = wrij('Melk').querySelector('.vink'); const pe2 = (type, x) => { const e = new wR.Event(type, { bubbles: true, cancelable: true }); e.clientX = x || 50; e.clientY = 50; e.button = 0; e.pointerType = 'touch'; e.isPrimary = true; e.pointerId = 7; v2.dispatchEvent(e); };
      const voor = wR.eval('boodschappenStand.mandje.size');
      pe2('pointerdown'); await slaap(300); pe2('pointerup'); await slaap(20);
      controle('lang indrukken (34): na 0,3 s loslaten = geen paneel', !dR.getElementById('keuze'));
      pe2('pointerdown'); await slaap(560);
      const sel = new wR.Event('selectstart', { bubbles: true, cancelable: true }); dR.querySelector('#keuze h3').dispatchEvent(sel);
      controle('lang indrukken: na ½ s meteen het paneel, vinger nog op het scherm; geen woord selecteren in het paneel', !!dR.getElementById('keuze') && /Melk/.test(dR.querySelector('#keuze h3').textContent) && sel.defaultPrevented && dR.body.classList.contains('geenselectie'));
      { const e = new wR.Event('pointerup', { bubbles: true, cancelable: true }); e.pointerId = 7; dR.getElementById('keuze').dispatchEvent(e); }
      dR.getElementById('keuze').click(); v2.click(); await slaap(20);
      await slaap(80); const sel2 = new wR.Event('selectstart', { bubbles: true, cancelable: true }); dR.querySelector('#keuze h3').dispatchEvent(sel2);
      controle('loslaten: die klik doet niets (paneel blijft open, niet afgevinkt); daarna weer selecteren', !!dR.getElementById('keuze') && wR.eval('boodschappenStand.mandje.size') === voor && wR.eval('rijLang.slik') === 0 && !sel2.defaultPrevented && !dR.body.classList.contains('geenselectie'));
      dR.querySelector('#keuze .kruis').click(); await slaap(20);
      pe2('pointerdown'); await slaap(100); pe2('pointermove', 80); await slaap(500); pe2('pointercancel'); await slaap(20);
      controle('lang indrukken: bewegen breekt af (geen paneel)', !dR.getElementById('keuze'));
      wR.eval('rijVeeg.rij = null'); }
    wR.eval("notitiePaneel(artikelen.find((a) => a.naam === 'Melk'))"); await slaap(20);
    const p = dR.getElementById('keuze');
    controle('paneel met de hele notitie (eigen met icoon, recept met blaadje)', !!p && p.querySelector('h3').textContent === 'Melk' && p.querySelectorAll('.notitievol .nregel').length === 3
      && /Halfvol/.test(p.querySelectorAll('.nregel')[0].textContent) && p.querySelectorAll('.nregel')[1].textContent === '4×\u00A0· Lasagne' && p.querySelectorAll('.nregel')[2].textContent === 'Volle melk' && wR.eval('boodschappenStand.mandje.size') === vinkVoor, p && p.textContent);
    p.querySelector('.kruis').click(); await slaap(20);
    controle('paneel dicht met het kruisje', !dR.getElementById('keuze'));
    { const v3 = wrij('Melk').querySelector('.vink'); const e = new wR.MouseEvent('contextmenu', { bubbles: true, cancelable: true }); v3.dispatchEvent(e);
      controle('rechtermuisknop (laptop): geen menu maar het paneel', e.defaultPrevented && !!dR.getElementById('keuze'));
      dR.querySelector('#keuze .kruis').click(); await slaap(20);
      const t = new wR.MouseEvent('contextmenu', { bubbles: true, cancelable: true }); t.pointerType = 'touch'; v3.dispatchEvent(t);
      controle('lang indrukken op de telefoon (Android meldt contextmenu): geen menu en geen paneel', t.defaultPrevented && !dR.getElementById('keuze')); }
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    { wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
      wR.eval("handelen([{ actie: 'nieuw', soort: 'artikel', id: 'pep09', velden: { naam: 'Peper', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }]); scherm.filter = 'L'; tekenArtikelen()"); await slaap(30);
      wR.eval("handelen([{ actie: 'voor', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Gehakt').id, recept: 'las01', aantal: '' }])"); await slaap(40);
      wR.eval('veegActies')(rijL('Peper')).links(); await slaap(20);
      controle('vegen bij eenmalig zonder notitie en zonder winkel: paneel met alleen "Eenmalig · 1×" (nooit leeg, 31)', [...dR.querySelectorAll('#keuze .notitievol .nregel')].map((x) => x.textContent).join('|') === 'Eenmalig · 1×');
      dR.querySelector('#keuze .kruis').click(); await slaap(20); }
    wR.eval("handelen([{ actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Filter kopen', notitie: 'Maat 30 #klus', link: 'https://www.gamma.nl/' } }]); doen.filter = 'alles'"); dR.getElementById('tab-doen').click(); await slaap(30);
    { const ar = [...dR.querySelectorAll('#doenLijst .actierij')].find((r) => /Filter kopen/.test(r.textContent));
      controle('Doen: in de lijst geen link (wel het ↗-teken achter de naam), wel notitie en tags', !!ar && !ar.querySelector('.link') && !!ar.querySelector('.nm .heeftlink') && /Maat 30/.test(ar.textContent) && !!ar.querySelector('.tag'), ar && ar.textContent); }
    wR.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'link', oud: '', nieuw: 'https://www.ah.nl/melk' }])"); await slaap(20);
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    wR.eval("scherm.filter = 'W'; tekenArtikelen()"); await slaap(20);
    { const w1 = [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
      wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
      const l1 = [...dR.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
      dR.getElementById('tab-boodschappen').click(); await slaap(30);
      const b1 = wrij('Melk');
      controle('↗-teken achter de naam overal: Wekelijks, Op de lijst en Boodschappen; nergens de link zelf', !!w1 && !!w1.querySelector('.naam .heeftlink') && !!l1 && !!l1.querySelector('.heeftlink') && !!b1 && !!b1.querySelector('.heeftlink') && !w1.querySelector('.link') && !l1.querySelector('.link') && !b1.querySelector('.link'));
      wR.eval("handelen([{ actie: 'zet', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Melk').id, veld: 'notitie', oud: artikelen.find((a) => a.naam === 'Melk').notitie, nieuw: 'Halfvol #zuivel' }])"); await slaap(20);
      dR.getElementById('tab-artikelen').click(); await slaap(30);
      wR.eval("scherm.filter = 'L'; tekenArtikelen()"); await slaap(20);
      rijL('Melk').querySelector('.rondje').click(); await slaap(40);
      const wg = [...dR.querySelectorAll('#weggehaald .item')].find((r) => naamVanRij(r) === 'Melk');
      controle('Van de lijst gehaald: zoals Op de lijst, zonder tags, met ↗-teken', !!wg && !wg.querySelector('.tag') && !!wg.querySelector('.heeftlink') && /Halfvol/.test(wg.textContent), wg && wg.textContent);
      wg.querySelector('.rondje').click(); await slaap(40); }
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    controle('van de lijst: de receptnotitie is weg, het artikel zelf houdt geen notitie', !rijL('Gehakt') && wR.eval("artikelen.find((a) => a.naam === 'Gehakt').notitie") === '');
    wR.close();
  }

  /* 5z44g. Consistentie tags en links: per scherm of de tags en het ↗-teken (of de link zelf) er staan.
     Regel: tags bij de bron, niet op Op de lijst (ook Van de lijst gehaald) en niet in Boodschappen; het ↗-teken overal.
     De link zelf alleen in detailschermen (band, leesstand, paneel), nooit in een lijst. */
  if (deel('5z44g app: consistentie tags en links per scherm')) {
    const wR = await receptStart(); const dR = wR.document;
    const gisteren = datumTekstT(-1);
    wR.eval(`(() => { const id = (n) => artikelen.find((a) => a.naam === n).id; const w = winkels.find((x) => x.naam === 'Plus').id;
      handelen([
        { actie: 'zet', soort: 'artikel', id: id('Melk'), veld: 'notitie', oud: '', nieuw: 'Halfvol #zuivel' },
        { actie: 'zet', soort: 'artikel', id: id('Melk'), veld: 'link', oud: '', nieuw: 'https://www.ah.nl/melk' },
        { actie: 'zet', soort: 'artikel', id: id('Gehakt'), veld: 'notitie', oud: '', nieuw: 'Rund #slager' },
        { actie: 'zet', soort: 'artikel', id: id('Gehakt'), veld: 'link', oud: '', nieuw: 'https://www.ah.nl/gehakt' },
        { actie: 'zet', soort: 'artikel', id: id('Eieren'), veld: 'notitie', oud: '', nieuw: 'Scharrel #boer' },
        { actie: 'zet', soort: 'artikel', id: id('Eieren'), veld: 'link', oud: '', nieuw: 'https://www.ah.nl/eieren' },
        { actie: 'nieuw', soort: 'artikel', id: 'arc01', velden: { naam: 'Kaarsen', soort: 'eenmalig', notitie: 'Wit #kerst', link: 'https://www.ikea.nl/', weg: '` + gisteren + `' } },
        { actie: 'zet', soort: 'winkel', id: w, veld: 'notitie', oud: '', nieuw: 'Tot 21:00 #dichtbij' },
        { actie: 'zet', soort: 'winkel', id: w, veld: 'link', oud: '', nieuw: 'https://www.plus.nl/' },
        { actie: 'zet', soort: 'recept', id: 'las01', veld: 'link', oud: '', nieuw: 'https://www.ah.nl/lasagne' },
        { actie: 'ingredient', soort: 'recept', id: 'las01', ingredient: 'igh01', notitie: 'Rundergehakt #slager' },
        { actie: 'nieuw', soort: 'actie', id: 'act01', velden: { naam: 'Filter kopen', notitie: 'Maat 30 #klus', link: 'https://www.gamma.nl/' } },
        { actie: 'zet', soort: 'artikel', id: id('Gehakt'), veld: 'op', oud: '', nieuw: '2026-11-26T09:00' }]); })()`); await slaap(40);
    const st = (el) => el ? (el.querySelector('.tag') ? 'tag' : '-') + '/' + (el.querySelector('.heeftlink') ? '↗' : '-') + '/' + (el.querySelector('.link') ? 'link' : '-') : 'geen';
    const rij = (sel, n) => [...dR.querySelectorAll(sel)].find((r) => (r.querySelector('.naam > span') || r.querySelector('.nm') || r).textContent.trim().startsWith(n));
    const uit = {};
    const tegel = (f) => { wR.eval("scherm.filter = '" + f + "'; scherm.nietOpLijstOpen = true; tekenArtikelen()"); };
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    tegel('L'); await slaap(20); uit['Op de lijst'] = st(rij('#lijst .item', 'Melk'));
    tegel('W'); await slaap(20); uit['Wekelijks'] = st(rij('#lijst .item', 'Melk'));
    tegel('E'); await slaap(20); uit['Eenmalig'] = st(rij('#lijst .item', 'Gehakt')); uit['Niet op de lijst'] = st(rij('#nietOpLijst .item, .nietoplijst', 'Kaarsen'));
    tegel('R'); await slaap(20); uit['Regelmatig'] = st(rij('#lijst .item', 'Eieren'));
    { const v = dR.getElementById('invoerTekst'); v.focus(); v.value = 'melk'; v.dispatchEvent(new wR.Event('input')); await slaap(20);
      uit['Zoeken'] = st(rij('#scherm-artikelen .item', 'Melk')); v.value = ''; v.dispatchEvent(new wR.Event('input')); v.blur(); await slaap(20); }
    tegel('L'); await slaap(20);
    rij('#lijst .item', 'Melk').querySelector('.rondje').click(); await slaap(40);
    uit['Van de lijst gehaald'] = st(rij('#weggehaald .item', 'Melk'));
    rij('#weggehaald .item', 'Melk').querySelector('.rondje').click(); await slaap(40);
    tegel('K'); await slaap(20); uit['Recepten (overzicht)'] = st(rij('#receptBlok .receptrij', 'Lasagne'));
    wR.eval("receptOpenen('las01')"); await slaap(30);
    uit['Recept: band'] = st(dR.querySelector('#receptBlok .kopnotitie')); uit['Recept: ingrediënt'] = st(rij('#ingredienten .item', 'Gehakt'));
    wR.eval("receptDicht(true)"); tegel('L'); await slaap(20);
    wR.eval("notitiePaneel(artikelen.find((a) => a.naam === 'Melk'), artikelLeesVol(artikelen.find((a) => a.naam === 'Melk')))"); await slaap(30);
    uit['Artikel: paneel'] = st(dR.querySelector('#keuze .notitievol')); dR.querySelector('#keuze .kruis').click(); await slaap(20);
    dR.getElementById('tab-boodschappen').click(); await slaap(40);
    uit['Boodschappen'] = st(rij('#winkelLijst .wrij', 'Melk'));
    rij('#winkelLijst .wrij', 'Melk').querySelector('.vink').dispatchEvent(new wR.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await slaap(20);
    uit['Boodschappen: paneel'] = st(dR.querySelector('#keuze .notitievol')); dR.querySelector('#keuze .kruis').click(); await slaap(20);
    dR.getElementById('tab-winkels').click(); await slaap(30);
    uit['Winkels (overzicht)'] = st(rij('#winkelsOverzicht .winkelrij', 'Plus'));
    wR.eval("winkelOpenen(winkels.find((w) => w.naam === 'Plus').id)"); await slaap(30);
    uit['Winkel: band'] = st(dR.querySelector('#winkelDetail .kopnotitie')); uit['Winkel: artikelen'] = st(rij('#winkelDetail .item', 'Melk'));
    wR.eval("doen.filter = 'alles'"); dR.getElementById('tab-doen').click(); await slaap(30);
    uit['Doen'] = st(rij('#doenLijst .actierij', 'Filter kopen'));
    const verwacht = { 'Op de lijst': '-/↗/-', 'Van de lijst gehaald': '-/↗/-', 'Boodschappen': '-/↗/-',
      'Wekelijks': 'tag/↗/-', 'Eenmalig': 'tag/↗/-', 'Niet op de lijst': 'tag/↗/-', 'Regelmatig': 'tag/↗/-', 'Zoeken': 'tag/↗/-', 'Winkel: artikelen': 'tag/↗/-',
      'Winkels (overzicht)': 'tag/↗/-', 'Recepten (overzicht)': 'tag/↗/-', 'Doen': 'tag/↗/-', 'Recept: ingrediënt': 'tag/-/-',
      'Recept: band': 'tag/-/link', 'Winkel: band': 'tag/-/link', 'Artikel: paneel': 'tag/-/link', 'Boodschappen: paneel': 'tag/-/link' };
    for (const [k, v] of Object.entries(verwacht)) controle('consistentie ' + k + ': ' + v, uit[k] === v, uit[k]);
    /* Volgorde in detailschermen: tekst, dan de link op een eigen regel, dan de tags. */
    { const kl = (n) => n ? [...n.children].map((c) => c.className).join('|') : 'geen';
      controle('volgorde in de band van een winkel: tekst, link, tags', kl(dR.querySelector('#winkelDetail .kopnotitie .notitie')) === 'ntekst|nlink|ntags', kl(dR.querySelector('#winkelDetail .kopnotitie .notitie'))); }
    /* Doen (31): vegen = het paneel (notitie, wanneer, herhalen); tik = altijd meteen bewerken. */
    wR.eval("handelen([{ actie: 'zet', soort: 'actie', id: 'act01', veld: 'datum', oud: '', nieuw: '" + datumTekstT(7) + "' }, { actie: 'zet', soort: 'actie', id: 'act01', veld: 'herhaal', oud: '', nieuw: 'maand' }, { actie: 'nieuw', soort: 'actie', id: 'act02', velden: { naam: 'Dakgoot' } }])"); await slaap(30);
    wR.eval('veegActies')(rij('#doenLijst .actierij', 'Filter kopen')).links(); await slaap(30);
    { const sch = dR.getElementById('actieScherm'), vol = dR.querySelector('#keuze .notitievol');
      const regels = vol ? [...vol.querySelectorAll(':scope > .nregel')].map((r) => r.textContent) : [];
      controle('Doen: vegen = paneel (naam in de kop, notitie met link en tags, wanneer, hoe hij herhaalt)', dR.querySelector('#keuze h3').textContent === 'Filter kopen'
        && regels.length === 3 && /Maat 30/.test(regels[0]) && !!vol.querySelector('.nlink .link') && !!vol.querySelector('.ntags .tag') && regels[1] === wR.eval("wanneerTreden('" + datumTekstT(7) + "', datumTekst(new Date()))[0]") && regels[2] === 'Elke maand op de ' + +datumTekstT(7).slice(8) + 'e' + (+datumTekstT(7).slice(8) > 28 ? ', in een kortere maand de laatste dag van de maand' : '') && dR.getElementById('balk-actie').hidden, regels.join(' / '));
      wR.eval("handelen([{ actie: 'zet', soort: 'actie', id: 'act01', veld: 'notitie', oud: 'Maat 30 #klus', nieuw: 'Maat 40 #klus' }])"); await slaap(30);
      { const t = wR.eval("[...actieVol({ open: false, klaar: '2024-03-05 10:00', datum: '2024-03-01', herhaal: '', notitie: 'x', link: '' }).querySelectorAll('.nregel')].map((r) => r.textContent).join('|')");
        controle('Doen: paneel van een afgeronde actie toont "gedaan …", niet de geplande datum', t === 'x|gedaan di 5 maart 2024', t); }
      { const j = new Date().getFullYear(), d = (y) => y + '-03-05';
        const t = wR.eval(`[actieVol({ open: true, datum: '${d(j)}', herhaal: '', notitie: '', link: '' }).textContent, actieVol({ open: true, datum: '${d(j + 1)}', herhaal: '', notitie: '', link: '' }).textContent,
          datumLabel('${d(j)}'), datumLabel('${d(j - 1)}'), logTijd('${d(j - 1)} 20:02'), datumKort('${d(j)}'), datumKort('${d(j - 1)}')].join('|')`);
        const wd = (y) => ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][new Date(y, 2, 5).getDay()], Wd = (y) => wd(y)[0].toUpperCase() + wd(y)[1];
        const verwacht = [wd(j) + ' 5 mrt', wd(j + 1) + ' 5 mrt ' + (j + 1), Wd(j) + ' 5 mrt', Wd(j - 1) + ' 5 mrt ' + (j - 1), '5 mrt ' + (j - 1) + ' 20:02', '5 mrt', '5 mrt ' + (j - 1)].join('|');
        controle('jaartal alleen als het niet dit jaar is: paneel actie, backups/Aankopen, logboek, Niet op de lijst', t === verwacht, t + ' ≠ ' + verwacht); }
      dR.querySelector('#keuze .kruis').click(); await slaap(20);
      rij('#doenLijst .actierij', 'Filter kopen').querySelector('.tekstknop').click(); await slaap(30);
      controle('Doen: tik = meteen het bewerkscherm, met de nieuwe stand (geen botsing bij opslaan)', !sch.hidden && dR.getElementById('actieNotitie').value === 'Maat 40 #klus' && !wR.eval('bdGewijzigd()'), dR.getElementById('actieNotitie').value);
      { const u = dR.getElementById('herhaalUitleg'); controle('Doen: onder Herhalen in tekst hoe de herhaling uitpakt; Nee = geen tekst', /^Elke maand op de \d+e/.test(u.textContent) && !u.hidden, u.textContent);
        [...dR.querySelectorAll('#herhaalSoort button')][0].click(); await slaap(10);
        const wk = dR.getElementById('herhaalUitleg').textContent;
        dR.getElementById('herhaalAan').click(); await slaap(10);
        { const hv = dR.getElementById('herhaalVeld'); controle('Herhalen: geen kopje, de uitleg boven de knoppen', !hv.querySelector('.label2') && hv.firstElementChild.id === 'herhaalUitleg' && hv.lastElementChild.id === 'herhaalSoort'); }
      controle('Doen: herhaaltekst verandert mee (Week = "Elke <dag>", Herh. uit = weg)', /^Elke (zon|maan|dins|woens|donder|vrij|zater)dag$/.test(wk) && dR.getElementById('herhaalUitleg').hidden, wk);
        wR.eval("actieBewerk.herhaal = 'maand'; tekenWanneer()"); }
      controle('Doen: het bewerkscherm (alle velden, onderbalk)', sch.querySelector('.wdkop h2').textContent === 'Actie' && !sch.querySelector(':scope > .notitievol') && !dR.getElementById('balk-actie').hidden && !!dR.getElementById('actieNaam'));
      dR.getElementById('actieDicht').click(); await slaap(20);
      rij('#doenLijst .actierij', 'Dakgoot').querySelector('.tekstknop').click(); await slaap(30);
      controle('Doen: actie zonder notitie opent meteen in het bewerkscherm', !dR.getElementById('actieBewerk') && !!dR.getElementById('actieNaam'));
      dR.getElementById('actieDicht').click(); await slaap(20);
      wR.eval('veegActies')(rij('#doenLijst .actierij', 'Dakgoot')).links(); await slaap(20);
      controle('Doen: vegen zonder notitie en datum: paneel met "geen datum" (nooit leeg, 31)', [...dR.querySelectorAll('#keuze .notitievol .nregel')].map((x) => x.textContent).join('|') === 'geen datum');
      dR.querySelector('#keuze .kruis').click(); await slaap(20); }
    /* Tags van een ingrediëntnotitie: in het paneel op een eigen regel. */
    dR.getElementById('tab-artikelen').click(); await slaap(30);
    wR.eval("scherm.filter = 'L'; tekenArtikelen(); handelen([{ actie: 'voor', soort: 'artikel', id: artikelen.find((a) => a.naam === 'Gehakt').id, recept: 'las01', naam: 'Lasagne', aantal: '2', ing: 'igh01' }]); notitiePaneel(artikelen.find((a) => a.naam === 'Gehakt'), artikelLeesVol(artikelen.find((a) => a.naam === 'Gehakt')))"); await slaap(30);
    { const vol = dR.querySelector('#keuze .notitievol'); const rt = vol && [...vol.querySelectorAll('.rtekst')].find((x) => /Rundergehakt/.test(x.textContent));
      controle('paneel: notitie van het ingrediënt met de tags op een eigen regel', !!rt && rt.querySelector('.ntekst').textContent === 'Rundergehakt' && rt.querySelector('.ntags .tag').textContent === '#slager', rt && rt.innerHTML); }
    if (process.env.TABEL) console.log(JSON.stringify(uit, null, 1));
    wR.close();
  }

  /* 5z39. Weergave (per telefoon): aantallen bij een winkel, de winkels onder een artikel op Artikelen. */
  if (deel('5z39 instellingen: weergave: aantallen bij winkel, winkels bij artikel')) {
    const t = datumTekstT(0) + 'T09:00';
    const odG = onedrive('winkel;Plus;route=Zuivel|Brood\nwinkel;AH\nwinkel;Gamma\n' +
      'artikel;Melk;ligt=Plus:Zuivel|AH;op=' + t + '\nartikel;Kaas;ligt=Plus:Zuivel\nartikel;Stroop;ligt=AH\n');
    const wG = await start(odG, { weergave: undefined }); await rust(1500); const dG = wG.document;
    dG.getElementById('tab-winkels').click(); await slaap(30);
    const subs = () => [...dG.querySelectorAll('#winkelsOverzicht .winkelrij .nm')].map((x) => x.firstChild.textContent + ':' + (x.querySelector('.sub') ? x.querySelector('.sub').textContent : '')).join('|');
    const melk = () => [...dG.querySelectorAll('#lijst .item')].find((r) => naamVanRij(r) === 'Melk');
    controle('standaard: winkels zonder aantallen', subs() === 'AH:|Gamma:|Plus:', subs());
    dG.getElementById('tab-artikelen').click(); await slaap(30);
    controle('standaard: geen winkelsregel onder het artikel', !!melk() && !melk().querySelector('.winkels'));
    dG.getElementById('tab-winkels').click(); await slaap(30);
    [...dG.querySelectorAll('#winkelsOverzicht .winkelrij')].find((r) => r.textContent.startsWith('Plus')).click(); await slaap(30);
    wG.eval("afdelingOpenen(winkels.find((w) => w.naam === 'Plus').afdelingen[0].id)");
    const mw = () => [...dG.querySelectorAll('#winkelDetail .item')].find((r) => naamVanRij(r) === 'Melk');
    controle('standaard: in een winkel ook geen andere winkels onder het artikel', !!mw() && !mw().querySelector('.winkels'));
    dG.getElementById('tab-instellingen').click(); await slaap(30);
    const sw1 = dG.getElementById('swWinkelTal'), sw3 = dG.getElementById('swAankoopWinkel');
    controle('instellingen: schakelaar standaard uit, aan', sw1.getAttribute('aria-checked') === 'false' && sw3.getAttribute('aria-checked') === 'true' && sw1.getAttribute('role') === 'switch');
    sw1.click(); await slaap(30);
    controle('schakelaar aan', sw1.getAttribute('aria-checked') === 'true');
    controle('per telefoon bewaard', wG.eval("JSON.stringify(KEUZES.weergave.waarde())") === '{"winkelTal":true,"aankoopWinkel":true,"suggesties":true,"schermAan":false,"trillen":false}');
    dG.getElementById('tab-winkels').click(); await slaap(30);
    controle('aan: "2 afdelingen, 2 artikelen"; zonder afdelingen alleen artikelen', subs() === 'AH:2 artikelen|Gamma:0 artikelen|Plus:2 afdelingen, 2 artikelen', subs());
    dG.getElementById('tab-artikelen').click(); await slaap(30);
    controle('opgeslagen waarde gaat voor de standaard; een oude "artikelWinkels" wordt genegeerd', wG.eval("(KEUZES.weergave.lees({ winkelTal: true, artikelWinkels: true }), JSON.stringify(weergave))") === '{"winkelTal":true,"aankoopWinkel":true,"suggesties":true,"schermAan":false,"trillen":false}');
    wG.close();
  }

  if (deel('5z9u sync: bestand: geen UTF-8, kapot, nieuwer formaat, nog geen bestand')) {
  let od, w;
  /* 6. Een bestand dat geen UTF-8 is: melding, niets geschreven. */
  od = onedrive(null);
  od.bestanden['thuis.json'] = { bytes: new Uint8Array([0x7B, 0x7D, 0xFF, 0x0A]), eTag: '"x1"', id: 'id-thuis.json' };
  w = await start(od);
  await rust(800);
  controle('geen UTF-8: melding en geen schrijfactie', !!w.document.getElementById('m-bestand') && od.puts === 0,
    'puts=' + od.puts + ' melding=' + !!w.document.getElementById('m-bestand'));

  /* 6b. Kapotte JSON en een nieuwer formaat: melding, niets geschreven. */
  for (const [naam, tekst, woord] of [['kapot', '{"versie": "' + FORMAAT + '", "artikelen": {', 'beschadigd'], ['nieuwer', '{"versie": "FFFFFFFF-FFFF"}', 'nieuwere versie'],
    ['verkeerde opbouw', '{"versie": "' + FORMAAT + '", "artikelen": []}', 'opbouw']]) {
    od = onedrive(null);
    od.bestanden['thuis.json'] = { tekst, eTag: '"x1"', id: 'id-thuis.json' };
    w = await start(od);
    await rust(800);
    const m = w.document.getElementById('m-bestand');
    controle(naam + ': melding en geen schrijfactie', !!m && m.textContent.includes(woord) && od.puts === 0, 'puts=' + od.puts + ' ' + (m && m.textContent));
    if (naam === 'verkeerde opbouw') {
      w.eval('planSync(0)'); await rust(800);
      const log = (await w.eval("kvGet('logboek')")) || [];
      const regels = log.filter((r) => /thuis\.json niet te lezen: artikelen/.test(r));
      controle('verkeerde opbouw: de precieze reden in het logboek, één keer (niet bij elke ronde)', regels.length === 1, JSON.stringify(log));
    }
  }

  /* 7. Nog geen thuis.json: de app maakt hem aan met de standaardinstelling. */
  od = onedrive(null);
  w = await start(od);
  await rust(800);
  { const m = w.document.getElementById('m-weg');
    controle('nieuwe map zonder thuis.json: eerst de vraag, nog niets gemaakt', !!m && /Een nieuwe lege lijst maken/.test(m.textContent) && !od.bestanden['thuis.json'], m && m.textContent);
    [...m.querySelectorAll('button')].find((b) => b.textContent === 'Nieuwe lijst maken').click(); await rust(1200); }
  controle('nieuwe map: thuis.json aangemaakt', !!od.bestanden['thuis.json'],
    JSON.stringify(Object.keys(od.bestanden)));

  }
  /* Met DEEL en niets gedraaid (tikfout, onbekend nummer): niet stil "OK". */
  if (DELEN.length && goed + fout === 0) { console.log('FOUT: geen enkel deel gevonden voor DEEL=' + DELEN.join(',')); process.exit(1); }
  console.log((fout ? 'FOUT' : 'OK') + ': ' + goed + ' goed, ' + fout + ' fout  (' + path.basename(path.dirname(APP)) + '/' + path.basename(APP) + ')');
  process.exit(fout ? 1 : 0);
})().catch((e) => {
  /* Begint met "test kon niet draaien" (mutaties.py herkent er een vastgelopen test aan). */
  console.log('FOUT  test kon niet draaien (deel ' + deelNu + '; de delen daarna zijn niet gedraaid) — ' + e.message + (process.env.STACK ? e.stack : ''));
  process.exit(1);
});
