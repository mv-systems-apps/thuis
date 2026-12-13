"""Prestatiegrens als regressietest (review 3.4): 2000 artikelen, 60 recepten, 300 acties en 500 aankopen in Chrome met
4x tragere processor (een middenklasse telefoon). Elke meting moet onder een ruime grens blijven (zo'n 2,5x de stand
van 28-11-2026); te traag = FOUT. Gebruik: python3 test-prestaties.py   (Chrome via playwright; APP=map met thuis.html)
"""
import asyncio, http.server, threading, functools, json, sys, os
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from testklok import vaste_klok  # dezelfde vaste testdatum als de DOM-tests
H = type('S', (http.server.SimpleHTTPRequestHandler,), {'log_message': lambda *a: None})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=os.environ.get('APP') or os.path.dirname(os.path.abspath(__file__))))
threading.Thread(target=srv.serve_forever, daemon=True).start()
N = 2000
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
DATA = """(N) => { gekoppeld = true; const v = datumTekst(new Date()); const hs = [];
  const W = ['Plus','Albert Heijn','Jumbo','Lidl','Gamma','Kruidvat'];
  W.forEach((n, i) => { hs.push({ actie: 'nieuw', soort: 'winkel', id: 'w' + i + 'xyz', velden: { naam: n } }); for (let a = 0; a < 12; a++) hs.push({ actie: 'afdErbij', soort: 'winkel', id: 'w' + i + 'xyz', afd: { id: 'a' + i + 'x' + a, naam: 'Afdeling ' + a } }); });
  const S = ['eenmalig','wekelijks','regelmatig'];
  for (let i = 0; i < N; i++) { const id = 'ar' + String(i).padStart(5, '0'); const g = []; for (let k = 0; k < 6; k++) g.push(verschuif(v, -(k * 9 + i % 7), 'dag') + 'T1' + (k % 10) + ':00');
    hs.push({ actie: 'nieuw', soort: 'artikel', id, velden: { naam: 'Artikel ' + i + (i % 13 ? '' : ' melk'), soort: S[i % 3], notitie: i % 5 ? '' : 'notitie #tag' + (i % 20), gekocht: g, op: i % 4 ? '' : v + 'T08:00' } });
    hs.push({ actie: 'plaats', soort: 'artikel', id, winkel: 'w' + (i % 6) + 'xyz', afd: 'a' + (i % 6) + 'x' + (i % 12) }); }
  for (let r = 0; r < 60; r++) { hs.push({ actie: 'nieuw', soort: 'recept', id: 're' + String(r).padStart(4, '0'), velden: { naam: 'Recept ' + r } });
    for (let k = 0; k < 10; k++) hs.push({ actie: 'ingredient', soort: 'recept', id: 're' + String(r).padStart(4, '0'), ingredient: 'in' + r + 'x' + k, naam: 'Artikel ' + ((r * 31 + k * 7) % N), aantal: '1' }); }
  for (let a = 0; a < 300; a++) hs.push({ actie: 'nieuw', soort: 'actie', id: 'ac' + String(a).padStart(4, '0'), velden: { naam: 'Actie ' + a, datum: a % 3 ? verschuif(v, a % 40 - 5, 'dag') : '' } });
  for (let k = 0; k < 500; k++) hs.push({ actie: 'aankoop', soort: 'aankoop', id: 'ak' + String(k).padStart(4, '0'), naam: 'Artikel ' + (k * 7 % N), tijd: verschuif(v, -Math.floor(k / 10), 'dag') + 'T10:' + String(k % 60).padStart(2, '0'), winkel: 'w' + (k % 6) + 'xyz' });
  /* Een winkel zonder afdelingen met 400 artikelen (review 30 nov): typen in het zoekvak. */
  hs.push({ actie: 'nieuw', soort: 'winkel', id: 'w9xyz', velden: { naam: 'Bouwmarkt' } });
  for (let i = 0; i < 400; i++) hs.push({ actie: 'plaats', soort: 'artikel', id: 'ar' + String(i * 5).padStart(5, '0'), winkel: 'w9xyz', afd: '' });
  const t0 = performance.now(); handelen(hs); return performance.now() - t0; }"""
MEET = """async () => {
  const uit = {}; const m = (naam, f) => { const t0 = performance.now(); f(); const d = performance.now() - t0; uit[naam] = Math.round(d); };
  const lay = () => document.body.offsetHeight;
  { const t = schrijfBestand(model); uit['rondgang gelijk'] = t === schrijfBestand(leesBestand(t).model) && !synchroniseer(t, [], new Date(), null).gewijzigd; }
  m('synchroniseer zonder wachtrij', () => synchroniseer(schrijfBestand(model), [], new Date(), null));
  m('bestand schrijven', () => schrijfBestand(model)); uit['bestand KB'] = Math.round(schrijfBestand(model).length / 1024);
  m('lezen + model', () => { const r = leesBestand(schrijfBestand(model)); });
  toonScherm('artikelen');
  for (const f of ['L', 'W', 'R', 'E', '']) m('Artikelen filter ' + (f || 'alles'), () => { scherm.filter = f; rijGeheugen.clear(); tekenArtikelen(); lay(); });
  m('Artikelen alles (2e keer, geheugen)', () => { tekenArtikelen(); lay(); });
  const vak = document.getElementById('invoerTekst');
  const typ = (t) => { vak.value = t; vak.dispatchEvent(new Event('input')); lay(); };
  vak.focus(); m('zoeken "m"', () => typ('m')); m('zoeken "me"', () => typ('me')); m('zoeken "mel"', () => typ('mel'));
  /* Typen met een hoeveelheid: de naam wordt uitgelezen en er wordt gezocht op "artikel 12" (review 5 dec). */
  typ('artikel 1'); m('typen met een hoeveelheid "artikel 12 250g"', () => typ('artikel 12 250g')); typ('mel');
  m('zoeken B "/art"', () => typ('/art')); m('zoeken B "/arti"', () => typ('/arti')); typ(''); vak.blur();
  m('één artikel op de lijst (handelen)', () => { handelen(opDeLijst(artikelen.find((a) => !a.op), tijdstipTekst(new Date()))); lay(); });
  toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen();
  m('  afgeleid()', () => afgeleid());
  m('    opNaam artikelen', () => opNaam(model.artikelen));
  m('    normNaam+zoekVorm alle', () => { for (const r of model.artikelen.values()) { normNaam(r.naam); zoekVorm(r.naam); } });
  m('    voorVan alle', () => { for (const r of model.artikelen.values()) voorVan(r, model); });
  m('    receptLijst', () => receptLijst(model)); m('    actieLijst', () => actieLijst(model)); m('  tekenAlles() op Op de lijst', () => { tekenAlles(); lay(); });
  m('  pasAllesToe 1 handeling', () => pasAllesToe(model, [{ actie: 'zet', soort: 'artikel', id: artikelen[5].id, veld: 'notitie', oud: artikelen[5].notitie || '', nieuw: 'x', t: tijdstipTekst(new Date()) }]));
  m('  bewaar-voorbereiding: JSON wachtrij', () => JSON.stringify(wachtrij));
  m('tab Boodschappen', () => { boodschappenStand.id = winkels[0].id; toonScherm('boodschappen'); lay(); });
  /* Na afvinken tekent Boodschappen opnieuw; de regels komen uit het geheugen (review 5 dec). */
  m('Boodschappen opnieuw tekenen (na afvinken)', () => { tekenBoodschappen(); lay(); });
  m('tab Doen', () => { toonScherm('doen'); lay(); });
  /* Een actie afronden: handelen en Doen opnieuw (per 50). */
  m('actie afronden (Doen)', () => { const a = acties.find((x) => x.open && !x.herhaal); actieAfronden(a); lay(); });
  m('Aankopen openen', () => { toonScherm('boodschappen'); logOpenen('aankoop'); lay(); });
  logSluiten();
  m('Recepten', () => { toonScherm('artikelen'); scherm.filter = 'K'; tekenArtikelen(); lay(); });
  m('Winkels + winkel open', () => { toonScherm('winkels'); winkelOpenen(winkels[0].id); lay(); });
  m('afdeling open', () => { afdelingOpenen(winkels[0].afdelingen[0].id); lay(); });
  { afdelingDicht(true); winkelOpenen('w9xyz'); lay(); const wv = document.getElementById('winkelsTekst');
    const tw = (t) => { wv.value = t; wv.dispatchEvent(new Event('input')); lay(); };
    m('winkel zonder afdelingen: typen "a"', () => tw('a')); m('winkel zonder afdelingen: typen "ar"', () => tw('ar')); m('winkel zonder afdelingen: typen "art"', () => tw('art')); tw(''); }
  return uit; }"""
TIK_BEGIN = """() => { toonScherm('boodschappen'); window.__tik = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__tik.push([e.name, e.duration]); }).observe({ type: 'event', durationThreshold: 16, buffered: false }); }"""
TIK_EIND = """() => { const max = (namen) => Math.round(Math.max(0, ...window.__tik.filter((x) => namen.includes(x[0])).map((x) => x[1])));
  return { 'tik tot scherm: afvinken': max(['pointerdown', 'pointerup', 'click']), 'tik tot scherm: typen per toets': max(['keydown', 'keypress', 'keyup', 'input', 'beforeinput']) }; }"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME)
        vaste_klok(b)
        pg = await b.new_page(viewport={'width':390,'height':800})
        cdp = await pg.context.new_cdp_session(pg)
        await pg.goto(f'http://127.0.0.1:{srv.server_address[1]}/thuis.html'); await pg.wait_for_timeout(800)
        t = await pg.evaluate(DATA, N)
        await cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
        r = await pg.evaluate(MEET)
        # Van tik tot scherm (zoals de telefoon het voelt): echte tikken en toetsen, gemeten met de Event Timing API
        # (wachten + verwerken + tekenen), het langste per soort.
        await pg.evaluate(TIK_BEGIN)
        for _ in range(3):
            await pg.click('#winkelLijst .wrij:not(.afgevinkt) .vink'); await pg.wait_for_timeout(400)
        await pg.evaluate("() => { toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen(); }")
        await pg.click('#invoerTekst'); await pg.wait_for_timeout(300)
        await pg.keyboard.type('mel', delay=300); await pg.wait_for_timeout(500)
        r.update(await pg.evaluate(TIK_EIND))
        await b.close()
    GRENS = {'synchroniseer zonder wachtrij': 250, 'lezen + model': 450, 'Artikelen filter L': 450, 'Artikelen filter W': 300,
             'Artikelen filter R': 300, 'Artikelen filter E': 300, 'Artikelen filter alles': 300, 'zoeken "m"': 300, 'zoeken "mel"': 120,
             'zoeken B "/art"': 300, 'één artikel op de lijst (handelen)': 300, '  tekenAlles() op Op de lijst': 250,
             'tab Boodschappen': 350, 'tab Doen': 600, 'Aankopen openen': 700, 'Recepten': 400,
             'Boodschappen opnieuw tekenen (na afvinken)': 250, 'actie afronden (Doen)': 400, 'typen met een hoeveelheid "artikel 12 250g"': 120,
             'tik tot scherm: afvinken': 500, 'tik tot scherm: typen per toets': 500,
             'winkel zonder afdelingen: typen "a"': 120, 'winkel zonder afdelingen: typen "ar"': 120, 'winkel zonder afdelingen: typen "art"': 120}
    fout = 0
    if r.get('rondgang gelijk') is not True: print('  FOUT schrijven en lezen geven niet hetzelfde bestand'); fout += 1
    for k, g in GRENS.items():
        ok = r.get(k, 1e9) <= g
        print(f"  {'ok  ' if ok else 'FOUT'} {k.strip()}: {r.get(k)} ms (grens {g})")
        fout += 0 if ok else 1
    print('\n' + ('GEEN FOUTEN' if not fout else f'{fout} FOUT(EN)'))
    sys.exit(1 if fout else 0)
asyncio.run(main())
