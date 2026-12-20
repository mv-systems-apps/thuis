"""Opmaak in een echte browser: wat de schermtests (jsdom, zonder opmaak) niet kunnen zien.

Delen: zie DELEN hieronder (DEEL=<naam> draait er één; een woord kiest elk deel met dat woord in de titel).

  python3 test-opmaak.py                  (vanuit de map van de app)
  DEEL=vegen python3 test-opmaak.py       (alleen dat deel)
  APP=<map> python3 test-opmaak.py        (een andere versie van de app)
"""
import asyncio, http.server, threading, functools, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from testklok import vaste_klok  # dezelfde vaste testdatum als de DOM-tests
from PIL import Image

MAP = os.environ.get('APP') or os.path.dirname(os.path.abspath(__file__))
if os.path.basename(MAP) == 'tests': MAP = os.path.dirname(MAP)

DELEN = [
    ('melding', 'melding blijft bovenaan in beeld, ook ver naar beneden gescrold'),
    ('tagkeuze', 'tagkeuze boven het notitieveld en het zoekvak; gevonden bovenaan tijdens typen'),
    ('scrollen', 'scrollpositie terug na sluiten; keuzelijstje blijft staan bij typen, sluit bij scrollen'),
    ('slepen', 'afdeling verslepen met aanraken'),
    ('tikvlakken', 'tikvlakken minstens 44 px; tik op de tekst zet een schakelaar om'),
    ('tekst', 'lange winkelnaam op twee regels, niets vet, Standaard tonen kort'),
    ('laptop', 'knijpzoomen mag, tabknoppen, echte scrollbalk'),
    ('notitie', 'notitie met meer regels: in een lijst één regel, in de band alles'),
    ('notitieknoppen', 'Datum en Tag bij een lange notitie: de cursorregel in beeld; vensters scrollen, Opslaan in beeld'),
    ('scrollbalk', 'scrollbalk verspringt niet; Wanneer: knop terug naar nu'),
    ('vegen', 'vegen in Boodschappen en de andere lijsten, lang indrukken, tabwissel'),
    ('kleur', 'kleur van notities (paars, uit een recept bruinrood) en regelafstand in detailschermen'),
    ('vormen', 'focus, randen, ronde hoeken, notitieknoppen, Herhalen, Winkel?, kop met icoon, 17 px'),
    ('smal', 'smal of grote systeemletter: Mijn naam, Actie alleen als het past'),
    ('gedrag', 'tabbalk, meldingen, rondjes; alleen licht bij automatisch donker'),
    ('koppen', 'inklapkoppen, leesvenster, knoppen rechtsboven, aantal en eenheid'),
    ('kortlang', 'kort of lang: alleen wisselen als het moet, lange tekst uit data-lang'),
    ('actie', 'knoppen in Actie, Herhalen op een laag scherm, Winkel? en Volgorde, schuiven'),
    ('panelen', 'koppen zonder :has, contrast, panelen, focusrand, zoekbalk, tekstvakken, Deze keer en Normaal'),
    ('filters', 'filterrijen 40 px; ruimte per knop (1 cijfer 6, 2 cijfers 4, 3 cijfers 3 px); boven de 99 iconen 20 en past het op 360 px; blijven staan bij schuiven, net als de kop van Boodschappen'),
    ('opstarten', 'vangnet: komt het script niet op gang, dan Opnieuw laden; de fout bij de volgende start in het Logboek'),
]
KEUZE = os.environ.get('DEEL', '').strip()  # naam van een deel, of een woord uit de titel; leeg = alles
if KEUZE and not any(KEUZE == n or KEUZE in t for n, t in DELEN):
    sys.exit(f'geen deel gevonden voor DEEL={KEUZE}')
deel_nu = None
def deel(naam):
    global deel_nu
    titel = dict(DELEN)[naam]
    if KEUZE and (KEUZE != naam if KEUZE in dict(DELEN) else KEUZE not in titel): return False
    deel_nu = naam; return True

fouten = []
def check(naam, ok, info=''):
    print(f"  {'ok  ' if ok else 'FOUT'} {naam}" + ('' if ok else f" — {info}  (deel {deel_nu})"))
    if not ok: fouten.append(naam)
def kon_niet(naam, e):
    print(f"  FOUT  test kon niet draaien (deel {naam}; de rest van dit deel is niet gedraaid) — {type(e).__name__}: {str(e).splitlines()[0] if str(e) else ''}")
    fouten.append(naam + ': kon niet draaien')

H = type('S', (http.server.SimpleHTTPRequestHandler,), {'log_message': lambda *a: None})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=MAP))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASIS = f'http://127.0.0.1:{srv.server_address[1]}/'

from testdata import DATA  # winkel Plus met 15 afdelingen, wat artikelen, twee acties met een tag

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        vaste_klok(b)
        ctx = await b.new_context(viewport={'width': 360, 'height': 700}, has_touch=True, is_mobile=True)
        pg = await ctx.new_page()
        pagefout = []
        pg.on('pageerror', lambda e: pagefout.append(str(e)))
        await pg.goto(BASIS + 'thuis.html'); await pg.wait_for_timeout(600)
        await pg.evaluate(DATA); await pg.wait_for_timeout(100)
        from testklok import WAARDE
        if WAARDE != 'echt':
            dag = await pg.evaluate("() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }")
            check('testklok: de pagina rekent met dezelfde vaste datum als de DOM-tests', dag == WAARDE[:10], dag)

        if deel('melding'):
            try:
                # 1. Melding in beeld na verwijderen onderaan een lange lijst
                await pg.evaluate("() => { toonScherm('winkels'); winkelOpenen('pls'); winkelsStand.volgorde = true; tekenWinkels(); document.getElementById('midden').scrollTop = 99999; }")
                await pg.wait_for_timeout(100)
                scroll = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                await pg.click('#afdelingen .sleeprij:last-child .nm'); await pg.wait_for_timeout(100)
                await pg.click('#keuze .prul'); await pg.wait_for_timeout(700)
                r = await pg.evaluate("() => { const m = document.querySelector('.melding'); if (!m) return null; const r = m.getBoundingClientRect(); return [r.top, r.bottom, innerHeight, document.getElementById('midden').scrollTop]; }")
                check('melding: ver gescrold (' + str(scroll) + ' px) en toch helemaal in beeld', scroll > 100 and r is not None and r[0] >= 0 and r[1] <= r[2] and r[3] > 100, r)
                await pg.evaluate("() => { for (const m of document.querySelectorAll('.melding')) m.remove(); winkelsStand.volgorde = false; winkelSluiten(); }")
            except Exception as e: kon_niet('melding', e)

        if deel('tagkeuze'):
            try:
                # 2. Tagkeuze direct boven het notitieveld, en boven de balk onderaan
                await pg.evaluate("() => { toonScherm('doen'); actieOpenen('ac1'); }"); await pg.wait_for_timeout(100)
                await pg.click('#actieNotitie'); await pg.keyboard.press('Control+A'); await pg.keyboard.type('#'); await pg.wait_for_timeout(150)
                t = await pg.evaluate("() => { const l = document.getElementById('tagLijst'), v = document.getElementById('actieNotitie'); return [l.hidden, l.getBoundingClientRect().bottom, v.getBoundingClientRect().top, l.getBoundingClientRect().top]; }")
                check('tagkeuze: zichtbaar, 6 px boven het notitieveld (paarse rand blijft zichtbaar)', not t[0] and round(t[2] - t[1]) == 6 and t[3] >= 0, t)
                await pg.evaluate("() => actieDicht()")
                await pg.evaluate("() => toonScherm('artikelen')"); await pg.wait_for_timeout(100)
                await pg.click('#invoerTekst'); await pg.keyboard.type('#'); await pg.wait_for_timeout(150)
                boven = "() => { const l = document.getElementById('tagLijst'), b = document.querySelector('#balk-artikelen .invoerbalk'); return [l.hidden, Math.round(b.getBoundingClientRect().top - l.getBoundingClientRect().bottom)]; }"
                t1 = await pg.evaluate(boven)
                await pg.evaluate("() => { volleHoogte.h = 2000; typenBijwerken(); }")  # zoals een open toetsenbord: de tabbalk gaat weg; await pg.wait_for_timeout(100)
                t2 = await pg.evaluate(boven)
                tb = await pg.evaluate("() => document.body.classList.contains('typen')")
                check('tagkeuze: 9 px boven het zoekvak (paarse en blauwe rand zichtbaar), ook als de tabbalk verdwijnt', not t1[0] and t1[1] == 9 and tb and not t2[0] and t2[1] == 9, (t1, tb, t2))
                await pg.evaluate("() => { volleHoogte.h = innerHeight; document.body.classList.remove('typen'); const v = document.getElementById('invoerTekst'); v.value = ''; v.dispatchEvent(new Event('input')); v.blur(); }")

                # 2b. Gevonden bovenaan tijdens het typen, ook met weinig treffers en na eerst ver scrollen
                await pg.evaluate("() => { toonScherm('artikelen'); scherm.filter = 'E'; tekenArtikelen(); document.getElementById('midden').scrollTop = 99999; }")
                await pg.wait_for_timeout(100)
                await pg.click('#invoerTekst'); await pg.evaluate("() => { volleHoogte.h = 2000; typenBijwerken(); }")
                await pg.keyboard.type('Artikel 07'); await pg.wait_for_timeout(150)
                g = await pg.evaluate("() => { const f = document.getElementById('filters').getBoundingClientRect(), k = document.getElementById('lijstKop').getBoundingClientRect(), b = document.querySelector('#balk-artikelen .invoerbalk').getBoundingClientRect(), r = [...document.getElementById('lijst').children]; const l = r.length ? r[r.length - 1].getBoundingClientRect() : k; return [document.getElementById('lijstTitel').textContent, Math.round(k.top - f.bottom), Math.round(b.top - l.bottom), r.length, document.body.classList.contains('typen')]; }")
                check('gevonden: kop direct onder de filters (niet naar beneden gezakt), treffers boven het zoekvak', g[0] == 'Gevonden' and 0 <= g[1] <= 20 and g[2] > 0 and g[3] >= 1 and g[4], g)
                await pg.evaluate("() => { volleHoogte.h = innerHeight; document.body.classList.remove('typen'); const v = document.getElementById('invoerTekst'); v.value = ''; v.dispatchEvent(new Event('input')); v.blur(); scherm.filter = ''; tekenArtikelen(); }")
            except Exception as e: kon_niet('tagkeuze', e)

        if deel('scrollen'):
            try:
                # 3. Scrollpositie terug: na het sluiten van een artikel in een afdeling, en na terug uit de afdeling naar de route
                await pg.evaluate("() => { toonScherm('winkels'); winkelOpenen('pls'); document.getElementById('midden').scrollTop = 300; }")
                await pg.wait_for_timeout(100)
                route = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                await pg.evaluate("() => { [...document.querySelectorAll('#afdelingen .afdrij')].find((r) => r.querySelector('.nm').textContent === 'Zuivel').click(); }")
                await pg.wait_for_timeout(100)
                inafd = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                await pg.evaluate("() => { document.getElementById('midden').scrollTop = 200; }")
                voor = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                await pg.evaluate("() => { const r = [...document.querySelectorAll('#winkelDetail .item')].find((x) => x.getBoundingClientRect().top > 150); r.querySelector('.tekst').click(); }")
                await pg.wait_for_timeout(100)
                open_ = await pg.evaluate("() => !document.getElementById('artikelScherm').hidden && document.getElementById('midden').scrollTop")
                await pg.click('#artikelDicht'); await pg.wait_for_timeout(100)
                na = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                check('scrollpositie: editor bovenaan, na sluiten weer op dezelfde plek in de afdeling', voor > 100 and open_ == 0 and na == voor, (voor, open_, na))
                await pg.evaluate("() => document.querySelector('#winkelDetail .terug').click()")
                await pg.wait_for_timeout(100)
                terug = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                check('scrollpositie: afdeling begint bovenaan, terug naar de route op dezelfde plek', route == 300 and inafd == 0 and terug == route, (route, inafd, terug))

                # 3b. Eerste letter na scrollen: het keuzelijstje blijft staan (het scherm gaat naar boven, dat sluit het niet)
                await pg.evaluate("""() => { const h = []; for (let i = 0; i < 20; i++) h.push({ actie: 'nieuw', soort: 'artikel', id: 'zz' + String(i).padStart(3, '0'), velden: { naam: 'Zuivel ' + i, ligt: { pls: 'zui' } } });
                  handelen(h); afdelingOpenen('zui'); document.getElementById('midden').scrollTop = 400; }""")
                await pg.wait_for_timeout(100)
                gescrold = await pg.evaluate("() => document.getElementById('midden').scrollTop")
                await pg.click('#winkelsTekst'); await pg.keyboard.type('z'); await pg.wait_for_timeout(400)
                zicht = await pg.evaluate("() => !document.getElementById('tagLijst').hidden && document.querySelectorAll('#tagLijst .tagoptie').length")
                check('eerste letter na scrollen: keuzelijstje blijft staan', gescrold > 100 and bool(zicht), (gescrold, zicht))
                # Naast het lijstje scrollen (in het lijstje zelf scrollt het lijstje; het staat nu ook vol met wat hier al ligt).
                boven = await pg.evaluate("() => { const l = document.getElementById('tagLijst').getBoundingClientRect(), v = document.getElementById('winkelsTekst').getBoundingClientRect(); return l.top > 120 ? Math.round(l.top) - 40 : Math.round((l.bottom + v.top) / 2); }")
                await pg.mouse.move(195, boven); await pg.mouse.wheel(0, 200); await pg.wait_for_timeout(150)
                # Staat het lijstje over bijna de hele lijst (veel wat hier al ligt), dan scrollt de wieltik niets: dan de lijst zelf.
                await pg.evaluate("() => { const m = document.getElementById('midden'); if (!document.getElementById('tagLijst').hidden && m.scrollTop === 0) m.scrollTop = 200; }"); await pg.wait_for_timeout(150)
                dicht = await pg.evaluate("() => document.getElementById('tagLijst').hidden")
                info = await pg.evaluate("() => { const r = document.getElementById('tagLijst').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), document.querySelectorAll('#tagLijst .tagoptie').length, document.getElementById('midden').scrollTop]; }")
                check('zelf scrollen sluit het keuzelijstje', dicht, (dicht, boven, info))
                await pg.evaluate("() => { const v = document.getElementById('winkelsTekst'); v.value = ''; v.dispatchEvent(new Event('input')); v.blur(); afdelingDicht(true); }")
            except Exception as e: kon_niet('scrollen', e)

        if deel('slepen'):
            try:
                # 4. Afdeling verslepen met aanraken
                await pg.evaluate("() => { toonScherm('winkels'); winkelOpenen('pls'); winkelsStand.volgorde = true; tekenWinkels(); document.getElementById('midden').scrollTop = 0; }")
                await pg.wait_for_timeout(100)
                namen = "() => [...document.querySelectorAll('#afdelingen .sleeprij .nm')].slice(0, 3).map((x) => x.textContent).join()"
                n1 = await pg.evaluate(namen)
                x, y, h = await pg.evaluate("() => { const r = [...document.querySelectorAll('#afdelingen .greep')][2].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, document.querySelector('#afdelingen .sleeprij').getBoundingClientRect().height]; }")
                cdp = await ctx.new_cdp_session(pg)
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
                for i in range(1, 21):
                    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y - 2 * h * i / 20}]})
                    await pg.wait_for_timeout(16)
                await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
                await pg.wait_for_timeout(200)
                n2 = await pg.evaluate(namen)
                check('slepen met aanraken: Brood twee plekken omhoog', n1 == 'Groente,Zuivel,Brood' and n2 == 'Brood,Groente,Zuivel', (n1, n2))
            except Exception as e: kon_niet('slepen', e)

        if deel('tikvlakken'):
            try:
                # 5. Tikvlakken in Boodschappen minstens 44 px (winkelicoon, leegknop)
                await pg.evaluate("""() => { const d = datumTekst(new Date());
                  boodschappenStand.mandje.set('a00', { id: 'a00', naam: 'Artikel 00', winkel: 'pls', op: '', datum: d });
                  boodschappenStand.mandje.set('a02', { id: 'a02', naam: 'Artikel 02', winkel: 'ahh', op: '', datum: d });
                  handelen([{ actie: 'nieuw', soort: 'winkel', id: 'ahh', velden: { naam: 'AH' } }, { actie: 'nieuw', soort: 'artikel', id: 'nb1', velden: { naam: 'Elders', ligt: { ahh: '' } } }]);
                  handelen([{ actie: 'zet', soort: 'artikel', id: 'nb1', veld: 'op', oud: '', nieuw: tijdstipTekst(new Date()) }]);
                  boodschappenStand.id = 'pls'; boodschappenStand.mandjeOpen = true; toonScherm('boodschappen'); }""")
                await pg.wait_for_timeout(150)
                # Tikvlak = waar een tik de knop raakt (ook een onzichtbare rand via ::after telt): gemeten met elementFromPoint.
                TIK = """(e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), mx = (r.left + r.right) / 2, my = (r.top + r.bottom) / 2;
                  const raak = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
                  const maat = (as) => { let d = 0; while (d < 40 && raak(as ? mx + d : mx, as ? my : my + d) && raak(as ? mx - d : mx, as ? my : my - d)) d++; return 2 * d; };
                  return [e.className, maat(true), maat(false), Math.round(r.width), Math.round(r.height)]; }"""
                maten = await pg.evaluate("() => [...document.querySelectorAll('#winkelLijst .alleskl, #winkelLijst .mandleeg')].filter((e) => e.offsetParent).map(" + TIK + ")")
                check('tikvlakken in Boodschappen minstens 44 px', len(maten) >= 2 and all(m[2] >= 44 and (m[1] >= 44) for m in maten), maten)

                # 5b. Tikvlakken elders: Volgorde, ster, potlood, soorticoon; schakelaars over de hele regel
                await pg.evaluate("() => { toonScherm('winkels'); winkelOpenen('pls'); }"); await pg.wait_for_timeout(100)
                m2 = await pg.evaluate("() => [...document.querySelectorAll('#winkelDetail .kopknop, #winkelDetail .icoonknop')].filter((e) => e.offsetParent).map(" + TIK + ")")
                await pg.evaluate("() => afdelingOpenen('zui')"); await pg.wait_for_timeout(100)
                m2 += await pg.evaluate("() => [...document.querySelectorAll('#winkelDetail .item .icoon')].slice(0, 1).map((e) => [e.className, Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])")
                await pg.evaluate("() => { afdelingDicht(true); winkelDicht(); toonScherm('instellingen'); }"); await pg.wait_for_timeout(100)
                m2 += await pg.evaluate("() => ['swWinkelTal', 'swAankoopWinkel'].map((id) => { const r = document.getElementById(id).closest('.rij').getBoundingClientRect(); return [id, Math.round(r.width), Math.round(r.height)]; })")
                check('tikvlakken elders minstens 44 px (Volgorde, ster, potlood, soorticoon, schakelaarregels)', len(m2) >= 6 and all(x[1] >= 44 and x[2] >= 44 for x in m2), m2)
                aan = await pg.evaluate("() => { const v = weergave.winkelTal; document.getElementById('lblWinkelTal').click(); const n = weergave.winkelTal; document.getElementById('lblWinkelTal').click(); return v !== n && weergave.winkelTal === v; }")
                check('tik op de tekst van een schakelaar zet hem om', aan, aan)
                await pg.evaluate("() => toonScherm('boodschappen')")
            except Exception as e: kon_niet('tikvlakken', e)

        if deel('tekst'):
            try:
                # 6. Lange winkelnaam: niet afgekapt maar op twee regels, aantal en knoppen blijven rechts
                await pg.evaluate("() => { handelen([{ actie: 'zet', soort: 'winkel', id: 'pls', veld: 'naam', oud: 'Plus', nieuw: 'Albert Heijn XL Arnhem Centrum' }]); boodschappenStand.id = 'pls'; boodschappenStand.kaartOpen = true; toonScherm('boodschappen'); }")
                await pg.wait_for_timeout(100)
                kop = await pg.evaluate("""() => { const k = document.getElementById('winkelKop'), n = document.getElementById('winkelNaam'), r = (e) => e.getBoundingClientRect();
                  return { tekst: n.textContent, hoog: Math.round(r(n).height), vol: n.scrollWidth <= n.clientWidth, kop: Math.round(r(k).height),
                    rechts: Math.round(r(k).right - r(document.getElementById('winkelPijl')).right), tal: document.getElementById('winkelHier').textContent }; }""")
                await pg.screenshot(path='/tmp/langenaam-echt.png', clip={'x': 0, 'y': 0, 'width': 390, 'height': 300})
                check('lange winkelnaam op twee regels, niet afgekapt', kop['tekst'] == 'Albert Heijn XL Arnhem Centrum' and kop['vol'] and 40 <= kop['hoog'] <= 56 and kop['kop'] >= 46 and 0 <= kop['rechts'] <= 20 and kop['tal'].isdigit(), kop)

                # 7. Niets vet in notities (tags, link) en bij namen van winkels: vet suggereert tikbaar
                await pg.evaluate("() => { boodschappenStand.kaartOpen = false; toonScherm('winkels'); }"); await pg.wait_for_timeout(100)
                gew = await pg.evaluate("""() => { const d = document.createElement('div'); d.className = 'item'; d.appendChild(notitieRegel({ notitie: 'Tekst #tag', link: 'https://www.plus.nl' }));
                  document.getElementById('scherm-winkels').appendChild(d); const w = (e) => e ? getComputedStyle(e).fontWeight : 'geen';
                  const r = [w(d.querySelector('.tag')), w(d.querySelector('.link')), w(document.querySelector('#scherm-winkels .winkelrij .nm'))]; d.remove(); return r; }""")
                check('tags, link en winkelnaam niet vet', gew == ['400', '400', '400'], gew)

                # 8. Standaard tonen: altijd kort, op elke breedte
                await pg.evaluate("() => toonScherm('instellingen')"); await pg.wait_for_timeout(150)
                smal = await pg.evaluate("() => [...document.querySelectorAll('#doenStandaard button')].map((b) => b.textContent).join(' ')")
                await pg.set_viewport_size({'width': 600, 'height': 700}); await pg.wait_for_timeout(400)
                breed = await pg.evaluate("() => [...document.querySelectorAll('#doenStandaard button')].map((b) => b.textContent).join(' ')")
                lucht = await pg.evaluate("() => [...document.querySelectorAll('#doenStandaard button')].every((b) => { const r = document.createRange(); r.selectNodeContents(b); return r.getBoundingClientRect().width <= b.clientWidth - 12; })")
                await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.wait_for_timeout(400)
                check('Standaard tonen: altijd de kortste naam (Alles Nu Later Ooit Herhaal) onder het icoon, overal lucht', smal == breed == 'Alles Nu Later Ooit Herhaal' and lucht, [smal, breed, lucht])
            except Exception as e: kon_niet('tekst', e)

        if deel('laptop'):
            try:
                # 9. Knijpzoomen mag: touchpad (wiel + Ctrl) niet tegengehouden, viewport zonder maximum-scale, touch-action met pinch-zoom
                kz = await pg.evaluate("""() => { const e = new WheelEvent('wheel', { ctrlKey: true, deltaY: -10, cancelable: true, bubbles: true }); document.getElementById('midden').dispatchEvent(e);
                  const rij = document.querySelector('.item, .wrij, .actierij');
                  return [e.defaultPrevented, /maximum-scale|user-scalable/.test(document.querySelector('meta[name=viewport]').content), getComputedStyle(document.documentElement).touchAction,
                    rij ? getComputedStyle(rij).touchAction : 'pan-y pinch-zoom']; }""")
                check('knijpzoomen mag: Ctrl+wiel niet tegengehouden; geen maximum-scale; touch-action met pinch-zoom (ook op een rij)', kz == [False, False, 'manipulation', 'pan-y pinch-zoom'], kz)

                # 10. Laptop: tabknoppen even breed als de inhoud; telefoon: over de hele breedte
                await pg.set_viewport_size({'width': 1280, 'height': 700}); await pg.wait_for_timeout(300)
                tb = await pg.evaluate("() => { const b = [...document.querySelectorAll('nav button')]; const v = document.querySelector('.onderbalk .invoerbalk') || document.querySelector('.invoerbalk'); return [Math.round(b[0].getBoundingClientRect().left), Math.round(b[4].getBoundingClientRect().right), innerWidth]; }")
                await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.wait_for_timeout(300)
                tm = await pg.evaluate("() => { const b = [...document.querySelectorAll('nav button')]; return [Math.round(b[0].getBoundingClientRect().left), Math.round(b[4].getBoundingClientRect().right)]; }")
                check('tabknoppen: op 1280 px binnen 612 px in het midden, op 360 px de hele breedte', tb[0] == (1280 - 612) // 2 and tb[1] == (1280 + 612) // 2 and tm == [0, 360], [tb, tm])

                # 10b. Laptop (echte scrollbalk, 15 px): kop, notitieband, blokken, zoekbalk en tabbalk recht onder elkaar;
                #      telefoon: kop en band van rand tot rand
                lctx = await b.new_context(viewport={'width': 1000, 'height': 700}); lp = await lctx.new_page()
                await lp.goto(BASIS + 'thuis.html'); await lp.wait_for_timeout(600); await lp.evaluate(DATA)
                UITL = """() => { handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcu01', velden: { naam: 'Pizza', notitie: '#Italiaans' } }, { actie: 'ingredient', soort: 'recept', id: 'rcu01', ingredient: 'iu01', naam: 'Bloem', aantal: '1' }]); toonScherm('artikelen'); receptOpenen('rcu01');
                  const m = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }; const bt = [...document.querySelectorAll('nav button')];
                  const uit = [m(document.querySelector('#receptBlok .wdkop')), m(document.querySelector('#receptBlok .kopnotitie')), m(document.querySelector('#receptBlok .blok')), m(document.querySelector('#balk-artikelen .invoerbalk')), [m(bt[0])[0], m(bt[4])[1]], document.getElementById('midden').offsetWidth - document.getElementById('midden').clientWidth];
                  receptDicht(true); return uit; }"""
                await lp.wait_for_timeout(100); ul = await lp.evaluate(UITL)
                r = await lp.evaluate('''() => { toonScherm('doen'); actieOpenen(acties[0].id);
                  const kop = document.querySelector('#actieScherm .notkop'), naam = document.querySelector('label[for="actieNaam"]'), k = kop.querySelector('.notknop').getBoundingClientRect();
                  const res = [Math.round(kop.getBoundingClientRect().height - naam.getBoundingClientRect().height), Math.round(k.top - document.getElementById('actieNaam').getBoundingClientRect().bottom), Math.round(document.getElementById('actieNotitie').getBoundingClientRect().top - k.bottom), Math.round(k.height)];
                  document.getElementById('actieDicht').click(); return res.join(); }''')
                check('notitieknoppen op de laptop (muis): 24 px, 8 px vrij erboven, 6 px tot het veld, regel niet hoger', r == '0,8,6,24', r)
                await lctx.close()
                ut = await pg.evaluate(UITL)
                check('laptop: kop, band, blok, zoekbalk en tabknoppen even breed en recht onder elkaar (ook met scrollbalk); telefoon: kop en band rand tot rand',
                      ul[5] > 0 and ul[0] == ul[1] == ul[2] == ul[3] and abs(ul[4][0] - ul[2][0]) <= 1 and abs(ul[4][1] - ul[2][1]) <= 1 and ut[0] == ut[1] == [0, 360] and ut[2] == ut[3] == [14, 346], [ul, ut])
            except Exception as e: kon_niet('laptop', e)

        if deel('filters'):
            try:
                fctx = await b.new_context(viewport={'width': 360, 'height': 640})
                fp = await fctx.new_page(); await fp.goto(BASIS + 'thuis.html'); await fp.wait_for_timeout(600); await fp.evaluate(DATA); await fp.wait_for_timeout(200)
                # Per knop: ruimte links tot het icoon en rechts na het aantal, de ruimte ertussen en de icoonmaat; en of de rij krap is.
                MEET = """(sel) => { const f = document.querySelector(sel); return [f.classList.contains('krap'), [...f.querySelectorAll('.filter')].map((b) => {
                  const r = b.getBoundingClientRect(), i = b.querySelector('svg').getBoundingClientRect(), n = b.querySelector('.n').getBoundingClientRect();
                  return [Math.round(i.left - r.left), Math.round(r.right - n.right), Math.round(n.left - i.right), Math.round(i.width), Math.round(r.width), b.querySelector('.n').textContent.length]; })]; }"""
                RUIMTE = {1: 6, 2: 4, 3: 3}
                await fp.evaluate("() => { toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen(); }"); await fp.wait_for_timeout(100)
                gewoon = await fp.evaluate(MEET, '#filters')
                check('filters: gewone aantallen → niet krap, ruimte naar het aantal cijfers (1: 6 px, 2: 4 px), icoon 22, even breed',
                      not gewoon[0] and all(x[2] == RUIMTE[x[5]] and x[3] == 22 for x in gewoon[1]) and len({x[4] for x in gewoon[1]}) == 1, gewoon)
                # Meer dan 99 artikelen: de hele rij krap; op 360 px blijft overal ruimte tot de rand.
                await fp.evaluate("""() => { const ids = []; for (let i = 0; i < 120; i++) ids.push('x' + String(i).padStart(4, '0'));
                  handelen(ids.map((id, i) => ({ actie: 'nieuw', soort: 'artikel', id, velden: { naam: 'Proef ' + i, soort: 'eenmalig', op: '2026-12-01T10:00' } }))); tekenArtikelen(); }""")
                await fp.wait_for_timeout(200)
                krap = await fp.evaluate(MEET, '#filters')
                check('filters: een aantal boven de 99 → alle iconen 20, ruimte per knop (3 cijfers: 3 px), even breed, op 360 px overal minstens 2 px tot de rand',
                      krap[0] and all(x[2] == RUIMTE[min(x[5], 3)] and x[3] == 20 and x[0] >= 2 and x[1] >= 2 for x in krap[1]) and len({x[4] for x in krap[1]}) == 1
                      and any(x[5] == 3 for x in krap[1]), krap)
                # Blijven staan: na schuiven staat de rij nog op dezelfde plek, en het vlak erachter dekt wat eronder schuift.
                vast = await fp.evaluate("""async () => { const f = document.getElementById('filters'), m = document.getElementById('midden'); const voor = f.getBoundingClientRect().top;
                  m.scrollTop = 400; await new Promise((r) => setTimeout(r, 50)); const na = f.getBoundingClientRect().top, r = f.getBoundingClientRect();
                  const onder = document.elementFromPoint(r.left - 6, r.top - 6); m.scrollTop = 0;
                  return [Math.round(voor), Math.round(na), getComputedStyle(f, '::before').backgroundColor === getComputedStyle(document.body).backgroundColor || onder === f]; }""")
                check('filters: blijven bij schuiven op hun plek (Artikelen), met het vlak erachter', vast[0] == vast[1] and vast[2], vast)
                await fp.evaluate("() => { toonScherm('doen'); doen.filter = 'alles'; tekenDoen(); }"); await fp.wait_for_timeout(100)
                ds = await fp.evaluate("() => getComputedStyle(document.getElementById('doenFilters')).position")
                check('filters: ook in Doen blijven ze staan (sticky)', ds == 'sticky', ds)
                # Boodschappen: titel, teller, loep, winkelknop en voortgangsbalk blijven bij schuiven staan.
                await fp.evaluate("""() => { handelen(artikelen.filter((a) => !a.op).map((a) => ({ actie: 'zet', soort: 'artikel', id: a.id, veld: 'op', oud: '', nieuw: '2026-12-20T10:00' })));
                  if (winkels[0]) kiesWinkel(winkels[0].id); toonScherm('boodschappen'); }"""); await fp.wait_for_timeout(200)
                bv = await fp.evaluate("""async () => { const v = document.querySelector('#scherm-boodschappen > .voortgang'), m = document.getElementById('midden');
                  const voor = Math.round(v.getBoundingClientRect().top); m.scrollTop = 300; await new Promise((r) => setTimeout(r, 50));
                  const r = v.getBoundingClientRect(), b = document.getElementById('winkelVoortgang').parentNode.getBoundingClientRect();
                  const boven = document.elementFromPoint(r.left + 40, r.top + 10); const uit = [voor, Math.round(r.top), m.scrollTop > 0, v.contains(boven), b.bottom <= r.bottom];
                  m.scrollTop = 0; return uit; }""")
                check('Boodschappen: kop met teller, loep, winkelknop en voortgangsbalk blijft bij schuiven staan (en bovenop)', bv[0] == bv[1] and all(bv[2:]), bv)
                await fctx.close()
            except Exception as e: kon_niet('filters', e)

        if deel('opstarten'):
            try:
                # Vangnet bij het opstarten: het grote script geblokkeerd (een kapotte kopie van de pagina) → na 4 s een knop
                # Opnieuw laden en de fout onthouden; de volgende gewone start zet hem in het Logboek en ruimt hem op.
                octx = await b.new_context(viewport={'width': 360, 'height': 700})
                op = await octx.new_page()
                async def kapot(route):
                    r = await route.fetch(); tekst = await r.text()
                    i = tekst.rindex('<script>'); tekst = tekst[:i] + '<script>' + tekst[i + 8:].replace("'use strict';", "'use strict'; dit is kapot", 1)
                    await route.fulfill(response=r, body=tekst)
                await op.route('**/thuis.html', kapot)
                await op.goto(BASIS + 'thuis.html'); await op.wait_for_timeout(4600)
                knop = await op.evaluate("() => { const k = document.querySelector('body > button'); return [k ? k.textContent : '', getComputedStyle(document.body).visibility]; }")
                fouten = await op.evaluate("() => JSON.parse(localStorage.getItem('thuis-startfout') || '[]')")
                check('opstarten: script kwam niet op gang → knop Opnieuw laden (zichtbaar) en de fout onthouden',
                      knop == ['Opnieuw laden', 'visible'] and any('niet op gang' in f for f in fouten) and any('geblokkeerd' in f for f in fouten), [knop, fouten])
                await op.unroute('**/thuis.html')
                await op.goto(BASIS + 'thuis.html'); await op.wait_for_timeout(1200)
                na = await op.evaluate("async () => [localStorage.getItem('thuis-startfout'), ((await kvGet('logboek')) || []).filter((x) => /Opstarten ging mis/.test(x)).length,"
                                       " document.documentElement.classList.contains('gestart')]")
                check('opstarten: de volgende start zet de onthouden fouten in het Logboek en ruimt ze op', na[0] is None and na[1] >= 2 and na[2], na)
                await octx.close()
            except Exception as e: kon_niet('opstarten', e)

        if deel('notitie'):
            try:
                # 11. Notitie met meer regels: in een lijst 2 regels, in de band onder de titel alles
                nr = await pg.evaluate("""() => { toonScherm('artikelen'); const s = document.getElementById('scherm-artikelen'); const uit = [];
                  for (const [kl, tekst] of [['item', 'Eén'], ['item', 'Een\\nTwee\\nDrie\\nVier'], ['kopnotitie', 'Een\\nTwee\\nDrie\\nVier']]) {
                    const d = document.createElement('div'); d.className = kl; d.appendChild(notitieRegel({ notitie: tekst + ' #tag', link: 'https://www.plus.nl' })); s.appendChild(d);
                    const n = d.querySelector('.ntekst'); uit.push([Math.round(n.getBoundingClientRect().height), n.scrollHeight > n.clientHeight + 1, !!d.querySelector('.ntags .tag'), !!d.querySelector('.link')]); d.remove(); }
                  return uit; }""")
                een = nr[0][0]
                check('notitie met meer regels: lijst 1 regel (rest afgekapt), band alles; tags en link eronder', een > 10 and abs(nr[1][0] - een) <= 2 and nr[1][1] and abs(nr[2][0] - 4 * een) <= 4 and not nr[2][1] and all(x[2] and x[3] for x in nr), nr)
            except Exception as e: kon_niet('notitie', e)

        if deel('notitieknoppen'):
            try:
                # Datum en Tag bij een lange notitie: de regel met de cursor komt in beeld (boven het toetsenbord), ook als
                # het veld hoger is dan het scherm en je aan de andere kant gescrold stond.
                MEET = """async (waar) => {
                  const vak = document.getElementById('actieNotitie');
                  let s = vak.parentElement; while (s && !(['auto', 'scroll'].includes(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)) s = s.parentElement;
                  s.scrollTop = waar === 'datum' ? s.scrollHeight : 0; vak.blur();
                  await new Promise((r) => setTimeout(r, 50));
                  document.querySelector('#actieScherm .notknop[aria-label="' + (waar === 'datum' ? 'Datum bovenaan' : 'Tag') + '"]').click();
                  await new Promise((r) => setTimeout(r, 120));
                  return 'klaar'; }"""
                LEES = """(waar) => {
                  const vak = document.getElementById('actieNotitie');
                  let s = vak.parentElement; while (s && !(['auto', 'scroll'].includes(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)) s = s.parentElement;
                  const sr = s.getBoundingClientRect(), vr = vak.getBoundingClientRect(), lh = parseFloat(getComputedStyle(vak).lineHeight);
                  const kop = s.querySelector('.wdkop'), kopOnder = kop && getComputedStyle(kop).position === 'sticky' ? kop.getBoundingClientRect().bottom : sr.top;
                  const y = waar === 'datum' ? vr.top + parseFloat(getComputedStyle(vak).paddingTop) + lh : vr.bottom - parseFloat(getComputedStyle(vak).paddingBottom);
                  return [y - lh >= kopOnder - 1, y <= Math.min(sr.bottom, innerHeight) + 1, document.activeElement === vak].join(); }"""
                await pg.evaluate("""() => { toonScherm('doen'); actieOpenen(acties[0].id); const vak = document.getElementById('actieNotitie');
                  vak.value = Array.from({ length: 60 }, (_, i) => 'regel ' + (i + 1)).join('\\n'); vak.dispatchEvent(new Event('input', { bubbles: true })); }""")
                # Het toetsenbord komt pas na de tik op: het scherm wordt kleiner (hier: 700 → 420 px hoog).
                uit = []
                for waar in ('datum', 'tag'):
                    await pg.evaluate(MEET, waar); await pg.set_viewport_size({'width': 360, 'height': 420}); await pg.wait_for_timeout(250)
                    uit.append(await pg.evaluate(LEES, waar)); await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.wait_for_timeout(100)
                d, tg = uit
                await pg.evaluate("() => { document.getElementById('actieDicht').click(); const k = document.getElementById('keuze'); if (k) [...k.querySelectorAll('.knop')].pop().click(); }")
                check('notitie van 60 regels: Datum (onderaan gescrold) en Tag (bovenaan gescrold) zetten de regel met de cursor in beeld, ook als het toetsenbord daarna opkomt', d == tg == 'true,true,true', [d, tg])
                # Vensters (Afgerond bewerken, het bewerkpaneel van een recept): de velden scrollen, Opslaan blijft in beeld.
                LANG = "Array.from({ length: 40 }, (_, i) => 'regel ' + (i + 1)).join('\\n')"
                KNOP = "() => { const r = document.querySelector('#keuze .bewerkknoppen').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; }"
                vensters = []
                for hoog in (700, 400):
                    await pg.set_viewport_size({'width': 360, 'height': hoog}); await pg.wait_for_timeout(100)
                    await pg.evaluate("() => { handelen([{ actie: 'afgerond', soort: 'afgerond', id: 'hv001', naam: 'Lang', tijd: '2026-11-20T10:00', notitie: " + LANG + " }]); logRegelPaneel('afgerond', 'hv001'); }")
                    await pg.wait_for_timeout(150); vensters.append(await pg.evaluate(KNOP)); await pg.evaluate('() => sluitKeuze()')
                    await pg.evaluate("() => { handelen([{ actie: 'nieuw', soort: 'recept', id: 'rlv01', velden: { naam: 'Lang', notitie: " + LANG + " } }]); receptBewerken(recepten.find((r) => r.id === 'rlv01')); }")
                    await pg.wait_for_timeout(150); vensters.append(await pg.evaluate(KNOP)); await pg.evaluate('() => sluitKeuze()')
                await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.evaluate("() => { logSluiten(); handelen([{ actie: 'weg', soort: 'afgerond', id: 'hv001' }, { actie: 'weg', soort: 'recept', id: 'rlv01' }]); }")
                check('vensters met een notitie van 40 regels (Afgerond, recept), ook met het toetsenbord open: Opslaan blijft in beeld', vensters == [True] * 4, vensters)
            except Exception as e: kon_niet('notitieknoppen', e)

        if deel('scrollbalk'):
            try:
                # 12. Scrollbalk verspringt niet; label Weergave; knop terug naar nu onder de datum
                sg = await pg.evaluate("() => [getComputedStyle(document.querySelector('main')).scrollbarGutter, document.getElementById('lblWinkelTal').textContent]")
                await pg.evaluate("() => { toonScherm('doen'); actieOpenen('ac1'); actieBewerk.datum = verschuif(datumTekst(new Date()), 3, 'dag'); tekenWanneer(); }"); await pg.wait_for_timeout(100)
                nu = await pg.evaluate("() => { const k = document.querySelector('#wanneerNu button'), b = document.getElementById('wanneerBlader').getBoundingClientRect(), l = document.getElementById('wanneerLabel').getBoundingClientRect(), r = k.getBoundingClientRect(); return [k.textContent, Math.round(b.right - r.right) <= 12, Math.abs((r.top + r.bottom) / 2 - (l.top + l.bottom) / 2) <= 4, r.height >= 44]; }")
                await pg.evaluate("() => actieDicht()")
                check('scrollbalk: ruimte blijft vrij; label "Aantal afdelingen en artikelen bij winkel"; Vandaag rechts in de kopregel van Wanneer, 44 px', sg == ['stable', 'Aantal afdelingen en artikelen bij winkel'] and nu == ['Vandaag', True, True, True], [sg, nu])
            except Exception as e: kon_niet('scrollbalk', e)

        if deel('vegen'):
            try:
                # 13. Vegen over een rij in Boodschappen
                await pg.set_viewport_size({'width': 360, 'height': 700}); await pg.wait_for_timeout(200)
                await pg.evaluate("() => { for (const m of document.querySelectorAll('.melding')) m.remove(); boodschappenStand.id = 'pls'; boodschappenStand.kaartOpen = true; toonScherm('boodschappen'); }"); await pg.wait_for_timeout(300)
                cdp2 = await ctx.new_cdp_session(pg)
                async def veeg(sel, dx, dy=0):
                    x, y = await pg.evaluate("(s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", sel)
                    await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
                    for i in range(1, 13):
                        await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x + dx * i / 12, 'y': y + dy * i / 12}]})
                        await pg.wait_for_timeout(16)
                    await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
                    await pg.wait_for_timeout(250)
                rij0 = "() => [...document.querySelectorAll('#winkelLijst .wrij')].filter((r) => !r.classList.contains('gedaan')).map((r) => r.querySelector('.nm').firstChild.textContent)"
                voor = await pg.evaluate(rij0)
                mstart = await pg.evaluate("() => boodschappenStand.mandje.size")
                eerste = voor[0]
                await pg.evaluate("(n) => { const r = [...document.querySelectorAll('#winkelLijst .wrij')].find((x) => x.querySelector('.nm').firstChild.textContent === n); r.id = 'veegrij'; }", eerste)
                await veeg('#veegrij', 60)
                kort = [await pg.evaluate("() => boodschappenStand.mandje.size"), await pg.evaluate("() => !!document.querySelector('#winkelLijst .wrij.vegen')")]
                await veeg('#veegrij', 200)
                recht = await pg.evaluate("() => boodschappenStand.mandje.size")
                await pg.wait_for_timeout(1700)
                # gewoon tikken (echte aanraking) op een rij met een notitie vinkt af (de tik na lang indrukken niet)
                await pg.evaluate("() => { handelen([{ actie: 'zet', soort: 'artikel', id: 'a03', veld: 'notitie', oud: '', nieuw: 'Tik' }]); tekenBoodschappen(); }"); await pg.wait_for_timeout(100)
                tx, ty = await pg.evaluate("() => { const r = [...document.querySelectorAll('#winkelLijst .wrij')].find((x) => x.querySelector('.nm').firstChild.textContent === 'Artikel 03'); const b = r.querySelector('.ntekst').getBoundingClientRect(); return [b.x + 10, b.y + b.height / 2]; }")
                mt = await pg.evaluate("() => boodschappenStand.mandje.size")
                await pg.touchscreen.tap(tx, ty); await pg.wait_for_timeout(100)
                tik = await pg.evaluate("() => boodschappenStand.mandje.size") == mt + 1
                await pg.wait_for_timeout(1700)
                # links: een rij met een notitie (a00 heeft #zuivel)
                await pg.evaluate("() => { handelen([{ actie: 'zet', soort: 'artikel', id: 'a01', veld: 'notitie', oud: '', nieuw: 'Halfvol' }]); tekenBoodschappen(); const r = [...document.querySelectorAll('#winkelLijst .wrij')].find((x) => x.querySelector('.nm').firstChild.textContent === 'Artikel 01'); r.id = 'veegnot'; }")
                await pg.wait_for_timeout(100)
                await veeg('#veegnot', -200)
                links = await pg.evaluate("() => { const k = document.getElementById('keuze'); const v = !!k && /Halfvol/.test(k.textContent); if (k) k.querySelector('.kruis').click(); return v; }")
                await pg.wait_for_timeout(100)
                m0 = await pg.evaluate("() => boodschappenStand.mandje.size")
                await veeg('#veegnot', 80, 200)
                schuin = [await pg.evaluate("() => boodschappenStand.mandje.size") == m0, await pg.evaluate("() => !document.getElementById('keuze')")]
                # tabwissel: niet in de lijst van Boodschappen, wel op de tabbalk
                await pg.evaluate("() => { const r = document.querySelector('#winkelLijst .wrij:not(.gedaan)'); r.id = 'tabveeg'; }")
                x0, y0 = await pg.evaluate("() => { const r = document.querySelector('.afdkop, #winkelLijst .naaraankopen').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
                for i in range(1, 9): await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 - 15 * i, 'y': y0}]})
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(200)
                nogWinkel = await pg.evaluate("() => !document.getElementById('scherm-boodschappen').hidden")
                xn, yn = await pg.evaluate("() => { const r = document.querySelector('nav').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': xn, 'y': yn}]})
                for i in range(1, 9): await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': xn - 15 * i, 'y': yn}]})
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(200)
                naarDoen = await pg.evaluate("() => !document.getElementById('scherm-doen').hidden")
                panY = await pg.evaluate("() => { const r = document.querySelector('#winkelLijst .wrij'); return r ? getComputedStyle(r).touchAction : 'pan-y pinch-zoom'; }")
                sel = await pg.evaluate("() => [...document.querySelectorAll('#winkelLijst .wrij .vink')].every((v) => getComputedStyle(v).userSelect === 'none')")
                check('vegen (rij: touch-action pan-y en knijpzoom, geen wachten bij scrollen; geen tekstselectie op elke rij): kort = terug, tikken op een rij met notitie vinkt af, ver naar rechts = afgevinkt, naar links = notitie, schuin = niets; in Boodschappen tabwissel alleen op de tabbalk',
                      kort == [mstart, False] and recht == mstart + 1 and tik and links and schuin == [True, True] and nogWinkel and naarDoen and panY == 'pan-y pinch-zoom' and sel, [kort, recht, tik, links, schuin, nogWinkel, naarDoen, panY, sel])

                # 13b. Vegen in de andere lijsten (Artikelen, Doen, Afgerond); lang indrukken doet niets
                await pg.evaluate("() => { toonScherm('artikelen'); scherm.filter = 'W'; tekenArtikelen(); }"); await pg.wait_for_timeout(200)
                await pg.evaluate("() => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'vga01', velden: { naam: 'Veegartikel', soort: 'wekelijks' } }, { actie: 'nieuw', soort: 'artikel', id: 'vga02', velden: { naam: 'Veegleeg', soort: 'wekelijks' } }]); tekenArtikelen(); }"); await pg.wait_for_timeout(100)
                await pg.evaluate("() => { const r = document.querySelector('#lijst .item[data-id=vga01]'); r.id = 'aveeg'; window.__aid = 'vga01'; }")
                await veeg('#aveeg', 200)
                art_r = await pg.evaluate("() => !!artikelOpId.get(window.__aid).op && document.getElementById('artikelScherm').hidden")
                await pg.evaluate("() => { const a = artikelOpId.get(window.__aid); handelen([{ actie: 'zet', soort: 'artikel', id: a.id, veld: 'notitie', oud: a.notitie, nieuw: 'Veegnotitie' }]); tekenArtikelen(); const r = document.querySelector('#lijst .item[data-id=\"' + a.id + '\"]'); r.id = 'aveeg'; }"); await pg.wait_for_timeout(100)
                await veeg('#aveeg', -200)
                # Na vegen (aanraken, geen klik) toonde Chrome de focusrand op het kruisje wel; de app laat hem dan weg (zie 'paneel: focusrand').
                veeg_rand = await pg.evaluate("() => { const k = document.querySelector('#keuze .kruis'); return !k ? 'geen paneel' : document.activeElement === k ? getComputedStyle(k).outlineStyle : 'geen focus'; }")
                art_l = await pg.evaluate("() => { const k = document.getElementById('keuze'); const v = !!k && /Veegnotitie/.test(k.textContent); if (k) k.querySelector('.kruis').click(); return v && document.getElementById('artikelScherm').hidden; }")
                await pg.evaluate("() => { document.querySelector('#lijst .item[data-id=vga02]').id = 'aleeg'; }")
                x, y = await pg.evaluate("() => { const r = document.getElementById('aleeg').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
                for i in range(1, 9): await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x - 15 * i, 'y': y}]}); await pg.wait_for_timeout(16)
                grijs = await pg.evaluate("() => { const o = document.querySelector('#aleeg > .vonder'); return !!o && !o.classList.contains('leeg'); }")
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(300)
                leeg = await pg.evaluate("() => { const k = document.getElementById('keuze'); const v = !!k && /Wekelijks/.test(k.textContent) && document.getElementById('artikelScherm').hidden; if (k) k.querySelector('.kruis').click(); return v; }")
                tab = await pg.evaluate("() => !document.getElementById('scherm-artikelen').hidden")
                # lang indrukken (34): het paneel, net als naar links vegen; geen bewerkscherm erna
                x, y = await pg.evaluate("() => { const r = document.querySelector('#lijst .item[data-id=\"' + window.__aid + '\"] .naam').getBoundingClientRect(); return [r.x + 10, r.y + r.height / 2]; }")
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]}); await pg.wait_for_timeout(650)
                al = await pg.evaluate("() => !!document.getElementById('keuze')")  # al open, vinger nog op het scherm
                await cdp2.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); await pg.wait_for_timeout(300)
                lang = al and await pg.evaluate("() => { const k = document.getElementById('keuze'); const v = !!k && /Veegnotitie/.test(k.textContent) && document.getElementById('artikelScherm').hidden; if (k) k.querySelector('.kruis').click(); if (!document.getElementById('artikelScherm').hidden) artikelDicht(); return v; }")
                # Op de lijst: naar links = de notitie, zoals overal
                await pg.evaluate("() => { scherm.filter = 'L'; tekenArtikelen(); document.querySelector('#lijst .item[data-id=\"' + window.__aid + '\"]').id = 'lveeg'; document.getElementById('lveeg').scrollIntoView({ block: 'center' }); }"); await pg.wait_for_timeout(150)
                await veeg('#lveeg', -200)
                lijst_l = await pg.evaluate("() => { const v = !!document.getElementById('keuze') && document.getElementById('artikelScherm').hidden; sluitKeuze(); scherm.filter = 'W'; tekenArtikelen(); return v; }")
                # Doen: naar rechts = afronden (1,5 s grijs)
                await pg.evaluate("() => { handelen([{ actie: 'nieuw', soort: 'actie', id: 'vg001', velden: { naam: 'Veegactie' } }]); toonScherm('doen'); doen.filter = 'alles'; tekenDoen(); document.querySelector('#doenLijst .actierij[data-id=vg001]').id = 'dveeg'; }"); await pg.wait_for_timeout(150)
                await veeg('#dveeg', 200)
                doen_r = await pg.evaluate("() => doen.vertrekt.has('vg001')")
                await pg.wait_for_timeout(1800)
                # Afgerond: naar links = het venster van de regel (zoals Doen); de regel blijft
                await pg.evaluate("() => { logOpenen('afgerond'); }"); await pg.wait_for_timeout(300)
                await pg.evaluate("() => { const r = [...document.querySelectorAll('#afgerondScherm .aankooprij')].find((x) => /Veegactie/.test(x.textContent)); r.id = 'hveeg'; window.__hid = r.dataset.id; }")
                await veeg('#hveeg', -200)
                weg = await pg.evaluate("() => !!document.getElementById('keuze') && /Afgerond/.test(document.querySelector('#keuze h3').textContent) && model.afgerond.has(window.__hid)")
                await pg.evaluate("() => sluitKeuze()"); await pg.wait_for_timeout(200)
                terug = await pg.evaluate("() => model.afgerond.has(window.__hid)")
                await pg.evaluate("() => logSluiten()")
                # recept: naar links op een ingrediënt met een notitie = die notitie
                await pg.evaluate("() => { handelen([{ actie: 'nieuw', soort: 'recept', id: 'rcv01', velden: { naam: 'Veegrecept' } }, { actie: 'ingredient', soort: 'recept', id: 'rcv01', ingredient: 'ivg01', naam: 'Bloem', aantal: '1', notitie: 'Zelfrijzend' }, { actie: 'ingredient', soort: 'recept', id: 'rcv01', ingredient: 'ivg02', naam: 'Suiker', aantal: '1' }]); toonScherm('artikelen'); receptOpenen('rcv01'); }"); await pg.wait_for_timeout(200)
                await pg.evaluate("() => { document.querySelector('#ingredienten .item[data-ing=ivg01]').id = 'iveeg'; }")
                await veeg('#iveeg', -200)
                ing = await pg.evaluate("() => { const k = document.getElementById('keuze'); const v = !!k && /Zelfrijzend/.test(k.textContent) && /Bloem/.test(k.querySelector('h3').textContent); if (k) k.querySelector('.kruis').click(); receptDicht(true); return v; }")
                check('vegen in de andere lijsten: Artikelen rechts = op de lijst, links = paneel, ook zonder notitie (31; geen tabwissel), lang indrukken = paneel na ½ s met de vinger er nog op, loslaten sluit het niet (geen bewerkscherm); Doen rechts = afronden; Afgerond links = het venster van de regel (de regel blijft); recept links = notitie van het ingrediënt; Op de lijst links = paneel',
                      [art_r, art_l, grijs, leeg, tab, lang, doen_r, weg, terug, ing, lijst_l] == [True] * 11, [art_r, art_l, grijs, leeg, tab, lang, doen_r, weg, terug, ing, lijst_l])

                check('paneel: na vegen geen focusrand op het kruisje (de app laat hem dan weg)', veeg_rand == 'none', veeg_rand)
            except Exception as e: kon_niet('vegen', e)

        if deel('kleur'):
            try:
                # 14. Kleur van notities
                kl = await pg.evaluate("""async () => {
                  handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc1', velden: { naam: 'Lasagne', notitie: 'Voor 4 #pasta' } },
                    { actie: 'ingredient', soort: 'recept', id: 'rc1', ingredient: 'a00', naam: 'Artikel 00', aantal: '2', notitie: 'Halfvol #melk' },
                    { actie: 'voor', soort: 'artikel', id: 'a00', recept: 'rc1', naam: 'Lasagne', aantal: '2', ing: 'a00' },
                    { actie: 'zet', soort: 'artikel', id: 'a00', veld: 'notitie', oud: '#zuivel', nieuw: 'Eigen #zuivel' }]);
                  toonScherm('artikelen'); receptOpenen('rc1'); await new Promise((r) => setTimeout(r, 100));
                  const c = (e) => e ? getComputedStyle(e).color + '/' + getComputedStyle(e).fontStyle : 'geen';
                  const uit = [c(document.querySelector('#receptBlok .kopnotitie .ntekst')), c(document.querySelector('#ingredienten .notitie .ntekst')), c(document.querySelector('#ingredienten .notitie .tag'))];
                  receptDicht(true); scherm.filter = 'L'; tekenArtikelen(); await new Promise((r) => setTimeout(r, 100));
                  const rij = document.querySelector('#lijst .item[data-id="a00"]');
                  uit.push(c(rij && rij.querySelector('.rregel')), c(rij && rij.querySelector('.ntekst')));
                  const vol = (box) => { const r = box ? box.querySelectorAll(':scope > .nregel') : [];
                    return [c(r[0] && r[0].querySelector('.ntekst')), c(r[1] && r[1].querySelector('.rtekst')), c(r[2] && r[2].querySelector('.ntekst')), c(r[2] && r[2].querySelector('.tag'))]; };
                  notitiePaneel(artikelen.find((a) => a.id === 'a00'), artikelLeesVol(artikelen.find((a) => a.id === 'a00'))); await new Promise((r) => setTimeout(r, 100));
                  uit.push(...vol(document.querySelector('#keuze .notitievol'))); sluitKeuze();
                  notitiePaneel(artikelen.find((a) => a.id === 'a00')); await new Promise((r) => setTimeout(r, 100));
                  uit.push(...vol(document.querySelector('#keuze .notitievol'))); sluitKeuze();
                  return uit; }""")
                br, pa = 'rgb(142, 58, 34)/normal', 'rgb(75, 60, 192)/normal'
                check('kleur: receptnotitie, ingrediëntnotitie (en tags) en receptregel bruinrood en recht; eigen notitie paars (lijst, paneel bij vegen, paneel)', kl == [br, br, br, br, pa] + [pa, br, br, br] * 2, kl)
                # 15. Regelafstand in de detailschermen gelijk aan de lijsten
                maat = await pg.evaluate("""async () => {
                  const meet = (box) => { if (!box) return 'geen'; const r = [...box.querySelectorAll(':scope > .nregel')].map((x) => x.getBoundingClientRect());
                    const gaps = []; for (let i = 1; i < r.length; i++) gaps.push(Math.round(r[i].top - r[i - 1].bottom));
                    const f = getComputedStyle(box.querySelector('.nregel')); return f.fontSize + '/' + f.lineHeight + '/' + [...new Set(gaps)].join(','); };
                  scherm.filter = 'L'; tekenArtikelen();
                  notitiePaneel(artikelen.find((a) => a.id === 'a00'), artikelLeesVol(artikelen.find((a) => a.id === 'a00'))); await new Promise((r) => setTimeout(r, 100));
                  const lees = meet(document.querySelector('#keuze .notitievol')); sluitKeuze();
                  artikelOpenen('a00'); await new Promise((r) => setTimeout(r, 100));
                  const bewerk = meet(document.getElementById('artikelRnot')); artikelDicht();
                  notitiePaneel(artikelen.find((a) => a.id === 'a00')); await new Promise((r) => setTimeout(r, 100));
                  const paneel = meet(document.querySelector('#keuze .notitievol')); sluitKeuze();
                  return [lees, bewerk, paneel]; }""")
                check('regelafstand: paneel (vegen), bewerkscherm en paneel 17 px, regelhoogte 22,1 px, geen extra ruimte', all(m == '17px/22.1px/0' for m in maat), maat)
            except Exception as e: kon_niet('kleur', e)

        if deel('vormen'):
            try:
                # 16. Bewerkscherm openen op een touchscherm: focus op de kop, geen invoerveld (dus geen toetsenbord)
                fc = await pg.evaluate("""async () => {
                  artikelOpenen('a00'); await new Promise((r) => setTimeout(r, 100));
                  const e = document.activeElement; const uit = e.tagName + '/' + e.textContent; artikelDicht(); return uit; }""")
                check('bewerkscherm op touch: focus op de kop "Artikel", niet in een invoerveld', fc == 'H2/Artikel', fc)

                # 18. Randen van invoervelden: licht (bewuste keuze, zie ontwerp §7a); versiestempel grijs als de andere grijze tekst
                rand = await pg.evaluate("""async () => { artikelOpenen('a00'); await new Promise((r) => setTimeout(r, 100));
                  const c = getComputedStyle(document.getElementById('artikelNotitie')).borderTopColor; artikelDicht();
                  return [c, getComputedStyle(document.querySelector('.stempel')).color]; }""")
                check('randen invoervelden licht #CFCBE6 (bewuste keuze), versiestempel var(--grijs)', rand == ['rgb(207, 203, 230)', 'rgb(90, 100, 114)'], rand)

                # Afgeronde hoeken: knoppen en velden 6px, kaarten 10px; kop + lijst één blok; ingeklapt de kop rond.
                await pg.evaluate("() => { for (const k of document.querySelectorAll('#keuze')) k.remove(); toonScherm('instellingen'); lokaal.aan = false; tekenLokaal(); }"); await pg.wait_for_timeout(100)
                r = await pg.evaluate('''() => { const cs = (el) => el ? getComputedStyle(el) : null, sel = (q) => cs(document.querySelector(q));
                  const kaart = [...document.querySelectorAll('#scherm-instellingen .blok')].find((b) => b.querySelector('.kopbalk') && b.querySelector('.kaart:not([hidden])'));
                  return [sel('#scherm-instellingen .knop').borderTopLeftRadius, sel('#telNaam').borderTopLeftRadius, cs(kaart.querySelector('.kopbalk')).borderTopLeftRadius,
                    cs(kaart.querySelector('.kopbalk')).borderBottomLeftRadius, cs(kaart.querySelector('.kaart:not([hidden])')).borderTopLeftRadius,
                    cs(kaart.querySelector('.kaart:not([hidden])')).borderBottomLeftRadius, sel('#lokaalKop').borderBottomLeftRadius, sel('#scherm-instellingen .kaart').overflow, sel('#tagLijst').overflowY, sel('#tagLijst').borderTopLeftRadius].join(); }''')
                check('ronde hoeken: knop 6, veld 6, kop boven 10 en onder 0, kaart boven 0 en onder 10, ingeklapte kop rond, kaart knipt af; de taglijst blijft scrollen', r == '6px,6px,10px,0px,0px,10px,10px,hidden,auto,10px', r)
                # Notitieknoppen: de labelregel wordt niet hoger; de knoppen raken het notitieveld niet.
                r = await pg.evaluate('''() => { toonScherm('doen'); actieOpenen(acties[0].id);
                  const kop = document.querySelector('#actieScherm .notkop'), naam = document.querySelector('label[for="actieNaam"]'), vak = document.getElementById('actieNotitie');
                  const k = kop.querySelector('.notknop').getBoundingClientRect(), v = vak.getBoundingClientRect();
                  const res = [Math.round(kop.getBoundingClientRect().height - naam.getBoundingClientRect().height), Math.round(v.top - k.bottom), Math.round(k.height)];
                  document.getElementById('actieDicht').click(); return res.join(); }''')
                check('notitieknoppen: labelregel even hoog als Naam, 4 px tot het veld, 30 px hoog', r == '0,4,30', r)
                # Herhalen kiezen: de uitleg eronder komt in beeld, zonder zelf te scrollen.
                await pg.evaluate("() => { toonScherm('doen'); actieOpenen(acties[0].id); }"); await pg.wait_for_timeout(200)
                await pg.click('#wanneerSoort button[aria-label="Dag"]'); await pg.wait_for_timeout(700)
                await pg.click('#herhaalAan'); await pg.wait_for_timeout(300)
                await pg.click('#herhaalSoort button[aria-label="Mnd, maand"]'); await pg.wait_for_timeout(800)
                r = await pg.evaluate('''() => { const u = document.getElementById('herhaalUitleg').getBoundingClientRect(), m = document.querySelector('main').getBoundingClientRect();
                  const res = [!!document.getElementById('herhaalUitleg').textContent, u.bottom <= m.bottom + 1, u.top >= m.top]; document.getElementById('actieDicht').click();
                  const k = document.getElementById('keuze'); if (k) [...k.querySelectorAll('.knop')][0].click(); return res.join(); }''')
                check('herhalen kiezen: de uitleg staat in beeld', r == 'true,true,true', r)
                # Winkel?: grijs in de lijst en als Huidig in de winkelkiezer.
                r = await pg.evaluate('''() => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'gr1', velden: { naam: 'Grijs test', soort: 'eenmalig' } }, { actie: 'zet', soort: 'artikel', id: 'gr1', veld: 'op', oud: '', nieuw: tijdstipTekst(new Date(Date.now() - 864e5)) }]);
                  toonScherm('boodschappen'); const kop = document.querySelector('.winkelkaart.zonder .winkelkop h3'); const c1 = kop ? getComputedStyle(kop).color : '';
                  bijWinkel(artikelen.find((a) => a.id === 'gr1')); const o = document.querySelector('#keuze .optie.actief'); const c2 = o ? getComputedStyle(o).color + '|' + o.textContent : '';
                  document.querySelector('#keuze .kruis').click(); return c1 + ',' + c2; }''')
                check('Winkel?: grijs in de lijst en in de kiezer', r == 'rgb(90, 100, 114),rgb(90, 100, 114)|Winkel?', r)
                check('geen fouten op de pagina', not pagefout, pagefout)
                # Kop met icoon: icoon dicht bij de pijl (hooguit 8 px tussen pijlpunt en icoon), lange namen blijven binnen 60 px.
                r = await pg.evaluate('''() => { for (const m of document.querySelectorAll('.melding')) m.remove();
                  handelen([{ actie: 'zet', soort: 'winkel', id: 'pls', veld: 'naam', oud: winkelOpId.get('pls').naam, nieuw: 'Albert Heijn XL Utrecht Leidsche Rijn Centrum Noord' }]);
                  toonScherm('winkels'); winkelOpenen('pls'); const uit = [];
                  const meet = () => { const k = document.querySelector('#winkelDetail .wdkop'), p = k.querySelector('.terug svg').getBoundingClientRect(), i = k.querySelector('.kopicoon svg').getBoundingClientRect();
                    uit.push(Math.round(i.left - p.right) + '/' + Math.round(k.getBoundingClientRect().height)); };
                  meet(); afdelingOpenen(winkelOpId.get('pls').afdelingen[0].id); meet(); afdelingDicht(true); winkelSluiten(); return uit; }''')
                check('kop: icoon dicht bij de pijl, lange naam binnen 60 px', all(0 <= int(x.split('/')[0]) <= 8 and int(x.split('/')[1]) <= 61 for x in r), r)
                # 17 px: de korte namen onder de iconen van Wanneer en Herhalen passen ook op 320 px breed.
                c320 = await b.new_context(viewport={'width': 320, 'height': 700}, has_touch=True, is_mobile=True)
                q = await c320.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                r = await q.evaluate('''() => { handelen([{ actie: 'zet', soort: 'actie', id: 'ac1', veld: 'datum', oud: '', nieuw: datumTekst(new Date(Date.now() + 4 * 864e5)) }]); toonScherm('doen'); actieOpenen('ac1'); if (!actieBewerk.herhaal) document.getElementById('herhaalAan').click();
                  const uit = []; for (const b of document.querySelectorAll('#wanneerSoort .segic, #herhaalSoort .segic')) { const sp = b.querySelector('span'); const fs = getComputedStyle(b).fontSize;
                    if (sp.scrollWidth > b.clientWidth || sp.getBoundingClientRect().right > b.getBoundingClientRect().right + 0.5 || fs !== '17px') uit.push(sp.textContent + ':' + fs); }
                  const t = document.getElementById('winkelTeller'); return uit.concat(getComputedStyle(t).fontSize === '17px' ? [] : ['teller ' + getComputedStyle(t).fontSize]); }''')
                check('17 px: knopnamen passen op 320 px, teller 17 px', r == [], r)
                await c320.close()
            except Exception as e: kon_niet('vormen', e)

        if deel('smal'):
            try:
                # Smal of grote systeemletter (nagebootst als 277 px): "Actie" alleen als het past (anders alleen
                # het icoon, nooit midden in het woord gebroken), "Naam op deze telefoon" wordt "Mijn naam". Breed: voluit.
                PAS = '''async () => { toonScherm('instellingen'); await new Promise((k) => setTimeout(k, 150)); const l = document.getElementById('telNaamLabel');
                  const naam = [l.textContent, l.scrollWidth <= l.clientWidth + 1];
                  toonScherm('doen'); actieOpenen('ac1'); await new Promise((k) => setTimeout(k, 150)); const h = document.getElementById('actieKop');
                  const regel = parseFloat(getComputedStyle(h).lineHeight) || 26;
                  return naam.concat([h.classList.contains('alleenicoon'), h.textContent, h.getBoundingClientRect().height <= regel + 1, getComputedStyle(h).color, h.scrollWidth <= h.clientWidth + 1]); }'''
                uit = {}
                for breed in (240, 277, 390):
                    c = await b.new_context(viewport={'width': breed, 'height': 700}, has_touch=True, is_mobile=True)
                    q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                    uit[breed] = await q.evaluate(PAS)
                    if breed == 390:  # draaien of smaller venster: meteen bijgewerkt
                        await q.evaluate("() => { actieDicht(); toonScherm('instellingen'); }"); await q.set_viewport_size({'width': 277, 'height': 700}); await q.wait_for_timeout(300)
                        uit['390→277'] = await q.evaluate("() => document.getElementById('telNaamLabel').textContent")
                    await c.close()
                check('smal (277 px): Mijn naam, past; Actie op één regel, voluit als het past, anders alleen het icoon', uit[277][:2] == ['Mijn naam', True] and uit[277][4] and (uit[277][6] if not uit[277][2] else uit[277][5] == 'rgba(0, 0, 0, 0)'), uit[277])
                check('heel smal (240 px): Actie alleen icoon, één regel, tekst onzichtbaar', uit[240][2:6] == [True, 'Actie', True, 'rgba(0, 0, 0, 0)'], uit[240])
                check('breed (390 px): Naam op deze telefoon en Actie voluit', uit[390][:5] == ['Naam op deze telefoon', True, False, 'Actie', True], uit[390])
                check('smaller venster (390 → 277 px): meteen Mijn naam', uit['390→277'] == 'Mijn naam', uit['390→277'])
            except Exception as e: kon_niet('smal', e)

        if deel('gedrag'):
            try:
                # Gedrag in plaats van zoeken in de broncode: tabbalk, meldingen, verborgen, opslag, invoer, licht, rondjes.
                c = await b.new_context(viewport={'width': 360, 'height': 700}, has_touch=True, is_mobile=True, color_scheme='dark')
                await c.add_init_script("""(() => { window.__persist = 0; try { Object.defineProperty(navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist: async () => { window.__persist++; return true; }, estimate: async () => ({ usage: 0, quota: 1 }) } }); } catch (e) {} })();""")
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(200)
                gd = await q.evaluate("""async () => { const uit = {}, $ = (id) => document.getElementById(id);
                  uit.tabs = [...document.querySelectorAll('nav button')].map((x) => x.getAttribute('aria-label')).join('|');
                  const d = document.createElement('div'); d.className = 'onderbalk'; d.hidden = true; document.body.appendChild(d);
                  uit.verborgen = [...document.querySelectorAll('[hidden]')].every((x) => getComputedStyle(x).display === 'none'); d.remove();
                  uit.persist = [window.__persist, $('appOpslag').textContent];
                  /* De klok voor even vooruit: timers boven 1 s meteen; een gewone melding blijft, een tijdelijke gaat weg. */
                  const st = window.setTimeout; window.setTimeout = (f, ms, ...r) => st(f, ms >= 1000 ? 0 : ms, ...r);
                  melding('m-gewoon', 'Gewone melding.'); ongedaanMelding('Tijdelijk.', () => {});
                  window.setTimeout = st; await new Promise((k) => st(k, 300));
                  uit.blijft = [!!$('m-gewoon'), document.querySelectorAll('#meldingen .melding').length]; $('m-gewoon').remove();
                  meldingWeg && document.querySelectorAll('#meldingen .melding').forEach((m) => m.remove());
                  toonScherm('artikelen'); const balk = $('balk-artikelen').getBoundingClientRect(), nav = document.querySelector('nav').getBoundingClientRect();
                  const loep = $('balk-artikelen').querySelector('svg').getBoundingClientRect(), inv = $('invoerTekst').getBoundingClientRect();
                  uit.invoer = [Math.round(nav.top - balk.bottom), loep.right <= inv.left, !$('soortMenu')];
                  scrollTo(0, 5000); document.scrollingElement.scrollTop = 5000; const n2 = document.querySelector('nav').getBoundingClientRect();
                  uit.tabbalk = [Math.round(innerHeight - n2.bottom), getComputedStyle(document.body).position];
                  $('invoerTekst').focus(); typenBijwerken(); uit.focus = document.body.classList.contains('typen');
                  volleHoogte.h = 2000; typenBijwerken(); uit.toetsenbord = document.body.classList.contains('typen');
                  volleHoogte.h = innerHeight; $('invoerTekst').blur(); typenBijwerken();
                  updateBarShown = false; toonUpdateBalk(); const v = $('meldingen').firstElementChild, k = v && v.querySelector('.knop');
                  uit.versie = [v && v.id, k && k.textContent, k && getComputedStyle(k).backgroundColor]; v && v.remove();
                  melding('m-sys', 'Iets.', [{ tekst: 'Een', actie: () => {} }, { tekst: 'Twee', actie: () => {} }]);
                  const ks = [...$('m-sys').querySelectorAll('.knoppen .knop')].map((x) => [Math.round(x.getBoundingClientRect().width), getComputedStyle(x).backgroundColor, getComputedStyle(x).borderTopWidth, getComputedStyle(x).borderTopColor]);
                  uit.sys = [ks.length === 2 && ks[0][0] === ks[1][0] && ks[0][0] > 100, ks[0] && ks[0].slice(1).join()]; $('m-sys').remove();
                  return uit; }""")
                rd = await q.evaluate("""async () => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'lang1', velden: { naam: 'Een heel erg lange artikelnaam die nooit op een regel past bij smal', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }]);
                  toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen(); await new Promise((k) => setTimeout(k, 100));
                  const r = document.querySelector('#lijst .rondsvg'); const breed = document.createElement('span'); breed.style.cssText = 'flex:none;width:2000px';
                  r.parentNode.appendChild(breed); const w = Math.round(r.getBoundingClientRect().width); breed.remove(); return w; }""")
                await q.set_viewport_size({'width': 240, 'height': 700}); await q.wait_for_timeout(200)
                rd2 = await q.evaluate("() => { const r = document.querySelector('#lijst .item[data-id=\"lang1\"] .rondsvg') || document.querySelector('#lijst .rondsvg'); return r ? Math.round(r.getBoundingClientRect().width) : 0; }")
                await c.close()
                check('tabbalk: precies Winkels, Artikelen, Boodschappen, Doen en Instellingen', gd['tabs'] == 'Winkels|Artikelen|Boodschappen|Doen|Instellingen', gd['tabs'])
                check('verborgen blijft verborgen, ook met een eigen display', gd['verborgen'], gd['verborgen'])
                check('opslag vastzetten gevraagd en getoond bij App', gd['persist'][0] >= 1 and gd['persist'][1] not in ('', '—'), gd['persist'])
                check('meldingen: een gewone blijft staan, een tijdelijke (Ongedaan maken) gaat vanzelf weg', gd['blijft'] == [True, 1], gd['blijft'])
                check('invoer onderaan direct boven de tabbalk, vergrootglas links, geen soortmenu', gd['invoer'][0] in (0, 1) and gd['invoer'][1:] == [True, True], gd['invoer'])
                check('tabbalk blijft onderaan in beeld, ook na scrollen (body vast)', gd['tabbalk'] == [0, 'fixed'], gd['tabbalk'])
                check('tabbalk: niet weg op focus alleen, wel als het toetsenbord het scherm kleiner maakt', gd['focus'] is False and gd['toetsenbord'] is True, [gd['focus'], gd['toetsenbord']])
                # Alleen licht: Chrome met automatisch donker (zoals op sommige telefoons) kleurt de app niet om.
                bd = await p.chromium.launch(args=['--blink-settings=forceDarkModeEnabled=true']); vaste_klok(bd)
                qd = await bd.new_page(viewport={'width': 360, 'height': 700}, color_scheme='dark'); await qd.goto(BASIS + 'thuis.html'); await qd.wait_for_timeout(600); await qd.evaluate(DATA); await qd.wait_for_timeout(200)
                rk = await qd.evaluate("() => { const r = document.querySelector('#lijst .item').getBoundingClientRect(); return [Math.round(r.left + r.width * 0.6), Math.round(r.top + 3)]; }")
                await qd.screenshot(path='/tmp/opmaak-donker.png'); await bd.close()
                kleur = Image.open('/tmp/opmaak-donker.png').convert('RGB').getpixel((rk[0], rk[1]))
                check('alleen licht: met automatisch donker in de browser blijft een rij wit', kleur == (255, 255, 255), kleur)
                check('nieuwe versie: melding bovenaan met gevulde oranje knop Herladen', gd['versie'] == ['m-versie', 'Herladen', 'rgb(224, 164, 88)'], gd['versie'])
                check('meldingen: systeemknoppen even breed over de breedte, wit met paarse rand', gd['sys'] == [True, 'rgb(255, 255, 255),2px,rgb(75, 60, 192)'], gd['sys'])
                check('rondjes krimpen niet, ook niet naast een lange naam op 240 px', rd == rd2 == 28, [rd, rd2])
            except Exception as e: kon_niet('gedrag', e)

        if deel('koppen'):
            try:
                # Inklapkoppen zoals Doen: 41 px hoog, de knoppen erin 32 px (tikvlak 44 px, zie de tikvlakken hierboven).
                c = await b.new_context(viewport={'width': 390, 'height': 700}, has_touch=True, is_mobile=True)
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                kp = await q.evaluate("""() => { const uit = new Set(), kn = new Set(), ach = new Set();
                  const meet = () => { for (const k of document.querySelectorAll('.kopbalk, .winkelkop, .afdkop, button.subkop')) if (k.offsetParent) { uit.add(Math.round(k.getBoundingClientRect().height));
                    for (const x of k.querySelectorAll('.kopknop, .icoonknop')) if (x.offsetParent) { kn.add(Math.round(x.getBoundingClientRect().height)); if (x.getAttribute('aria-pressed') !== 'true') ach.add(getComputedStyle(x).backgroundColor); } } };
                  handelen([{ actie: 'nieuw', soort: 'artikel', id: 'zw001', velden: { naam: 'Zonder winkel', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }]);
                  const d = datumTekst(new Date()) + 'T10:00'; boodschappenStand.mandje.set('a00', { id: 'a00', naam: 'Artikel 00', winkel: 'pls', op: '', datum: d });
                  handelen([{ actie: 'nieuw', soort: 'winkel', id: 'ahs01', velden: { naam: 'AH' } }]); boodschappenStand.mandje.set('a02', { id: 'a02', naam: 'Artikel 02', winkel: 'ahs01', op: '', datum: d });
                  toonScherm('artikelen'); meet(); boodschappenStand.id = 'pls'; boodschappenStand.mandjeOpen = true; toonScherm('boodschappen'); meet();
                  toonScherm('winkels'); meet(); winkelOpenen('pls'); meet(); winkelsStand.volgorde = true; tekenWinkels(); meet(); winkelsStand.volgorde = false; winkelSluiten();
                  handelen([{ actie: 'nieuw', soort: 'artikel', id: 'zaf01', velden: { naam: 'Zonder afdeling', soort: 'eenmalig', op: tijdstipTekst(new Date()), ligt: { pls: '' } } }]);
                  toonScherm('boodschappen'); const nw = document.querySelector('.winkelkaart.zonder .icoonknop.naarwinkel'), wa = document.querySelector('.wrij .icoonknop.waar');
                  return [[...uit].sort().join(), [...kn].sort().join(), nw ? getComputedStyle(nw).backgroundColor : 'geen', [...ach].join(), wa ? getComputedStyle(wa).backgroundColor + ' ' + Math.round(wa.getBoundingClientRect().width) : 'geen']; }""")
                await c.close()
                check('inklapkoppen 41 px zoals Doen (ook Winkel? en de winkels in de winkelmand), knoppen erin 32 px', kp[:2] == ['41', '32'], kp)
                tb = await pg.evaluate("() => { const n = document.querySelector('nav'), i = n.querySelector('svg'); return [Math.round(n.getBoundingClientRect().height), Math.round(i.getBoundingClientRect().width)]; }")
                check('tabbalk 44 px, iconen 24 px, zoals Doen', tb == [44, 24], tb)
                c = await b.new_context(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True)
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                kk = await q.evaluate("""() => { const bg = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.offsetParent).map((x) => getComputedStyle(x).backgroundColor);
                  const uit = []; toonScherm('winkels'); winkelOpenen('pls'); uit.push(...bg('#winkelDetail .wdkop .icoonknop'));
                  winkelsStand.volgorde = true; tekenWinkels(); const r = document.querySelector('#afdelingen .sleeprij');
                  const rij = r ? [r.firstElementChild.tagName.toLowerCase(), r.lastElementChild.className, !!r.querySelector('.potlood')].join() : 'geen';
                  winkelsStand.volgorde = false; tekenWinkels(); winkelBewerken(winkelOpId.get('pls')); uit.push(...bg('#keuze .kruis')); sluitKeuze(); winkelSluiten();
                  toonScherm('artikelen'); artikelOpenen(artikelen[0].id); uit.push(...bg('#artikelScherm .wdkop .icoonknop')); artikelDicht();
                  toonScherm('boodschappen'); uit.push(...bg('#zoekBood'));
                  const wk = getComputedStyle(document.getElementById('winkelKies')), wkStijl = [/linear-gradient/.test(wk.backgroundImage), wk.borderRadius].join();
                  document.getElementById('zoekBood').click(); const zb = getComputedStyle(document.getElementById('zoekBood'));
                  const zbStijl = [zb.backgroundColor !== 'rgba(0, 0, 0, 0)', zb.borderRadius].join(); bzSluiten(true);
                  toonScherm('doen'); actieOpenen('ac1'); uit.push(...bg('#actieScherm .wdkop .icoonknop')); actieDicht();
                  return [[...new Set(uit)].join(), uit.length, rij, wkStijl, zbStijl]; }""")
                await q.evaluate("() => { toonScherm('artikelen'); artikelOpenen(artikelen[0].id); document.getElementById('artikelNaam').focus(); }"); await q.wait_for_timeout(100)
                zien = "() => { const k = document.querySelector('#artikelScherm .notknop'); return [getComputedStyle(k).visibility, getComputedStyle(k).backgroundColor].join(); }"
                nk1 = await q.evaluate(zien)
                await q.focus('#artikelNotitie'); await q.wait_for_timeout(50); nk2 = await q.evaluate(zien)
                await q.tap('#artikelScherm .notknop'); await q.wait_for_timeout(50)
                nk3 = await q.evaluate("() => document.activeElement.id + ',' + getComputedStyle(document.querySelector('#artikelScherm .notknop')).visibility")
                check('notitieknoppen zonder achtergrond, alleen zichtbaar met de focus in de notitie (en na een tik erop)', nk1 == 'hidden,rgba(0, 0, 0, 0)' and nk2 == 'visible,rgba(0, 0, 0, 0)' and nk3 == 'artikelNotitie,visible', [nk1, nk2, nk3])
                # Leesvenster (opzet van Doen): links het oog, rechts de knoppen 4 px uit elkaar zonder achtergrond, de naam eronder.
                lv = await q.evaluate("""() => { sluitKeuze(); toonScherm('doen'); doen.filter = 'alles'; tekenDoen();
                  veegActies(document.querySelector('.actierij[data-id="ac1"]')).links();
                  const k = document.getElementById('keuze'), kop = k.querySelector('.kop'), kn = [...kop.querySelectorAll('button')].map((x) => x.getBoundingClientRect());
                  const tussen = kn.slice(1).map((r, i) => Math.round(r.left - kn[i].right)), h = k.querySelector('h3');
                  const uit = [kn.length, tussen.join('/'), [...new Set([...kop.querySelectorAll('button')].map((x) => getComputedStyle(x).backgroundColor))].join(),
                    !!kop.querySelector('.leesplek svg path[d^="M1.5 12s3.8"]'), !kop.contains(h) && h.getBoundingClientRect().top >= kop.getBoundingClientRect().bottom - 1,
                    getComputedStyle(h).fontSize, getComputedStyle(k.querySelector('.paneel')).backgroundColor];
                  sluitKeuze(); return uit.join(); }""")
                check('leesvenster: het volle oog links, knoppen 4 px uit elkaar zonder achtergrond, naam 20 px eronder, achtergrond van de app', lv == '3,4/4,rgba(0, 0, 0, 0),true,true,20px,rgb(244, 243, 251)', lv)
                # Knoppen rechtsboven: overal 4 px ertussen, zoals Doen. Periodeknoppen: alleen de gekozen met achtergrond.
                q2 = await c.new_page(); await q2.goto(BASIS + 'thuis.html'); await q2.wait_for_timeout(600); await q2.evaluate(DATA); await q2.wait_for_timeout(100)
                tg = await q2.evaluate("""() => { const t = (sel) => { const kn = [...document.querySelectorAll(sel)].filter((x) => x.offsetParent).map((x) => x.getBoundingClientRect()).sort((a, b) => a.left - b.left);
                    return kn.slice(1).map((r, i) => Math.round(r.left - kn[i].right)).join('/'); };
                  const uit = {}; sluitKeuze(); toonScherm('boodschappen'); uit.bood = t('#zoekBood, #winkelKies');
                  toonScherm('winkels'); winkelOpenen('pls'); uit.winkel = t('#winkelDetail .wdkop .icoonknop'); winkelSluiten();
                  if (!model.recepten.size) handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc901', velden: { naam: 'Lasagne' } }]);
                  toonScherm('artikelen'); receptOpenen([...model.recepten.keys()][0]); uit.recept = t('#receptBlok .wdkop .icoonknop');
                  toonScherm('doen'); actieOpenen('ac1'); uit.actie = t('#actieScherm .wdkop .icoonknop'); actieDicht();
                  doen.filter = 'alles'; tekenDoen(); veegActies(document.querySelector('.actierij[data-id="ac1"]')).links(); uit.lees = t('#keuze .kop button'); sluitKeuze();
                  toonScherm('boodschappen'); const na = document.querySelector('#winkelLijst .naaraankopen .rij'); uit.aankopen = na ? getComputedStyle(na).backgroundImage + ' ' + getComputedStyle(na).backgroundColor : 'geen';
                  toonScherm('doen'); actieOpenen('ac1'); document.querySelector('#wanneerSoort button').click();
                  uit.periode = [...new Set([...document.querySelectorAll('#wanneerSoort button')].filter((x) => x.getAttribute('aria-pressed') !== 'true' && x.getAttribute('aria-checked') !== 'true').map((x) => getComputedStyle(x).backgroundColor))].join() + (document.querySelector('#wanneerSoort [aria-pressed="true"]') ? '' : ' (geen gekozen)');
                  actieDicht(); const kz = document.getElementById('keuze'); if (kz) [...kz.querySelectorAll('.knop')].find((b) => /Niet opslaan|Weggooien/.test(b.textContent)).click();
                  return JSON.stringify(uit); }""")
                # Aantal en hoeveelheid: label links gelijk met Naam, + rechts gelijk met het veld (Artikel bewerken en paneel Ingrediënt);
                ht = await q2.evaluate("""() => { toonScherm('artikelen'); handelen([{ actie: 'nieuw', soort: 'artikel', id: 'ht901', velden: { naam: 'Boter', soort: 'eenmalig', hoeveel: '250 g' } }]);
                  const lijn = (naam, label, plus, veld) => { const n = document.querySelector(naam).getBoundingClientRect(), l = document.querySelector(label).getBoundingClientRect(), p = document.querySelector(plus).getBoundingClientRect(), v = document.querySelector(veld).getBoundingClientRect();
                    return Math.round(l.left - n.left) + '/' + Math.round(p.right - v.right) + '/' + Math.round(p.width - v.width) + '/' + Math.round(p.left - document.querySelector(plus.replace('.keuzeknop', '.meer')).getBoundingClientRect().right); };
                  artikelOpenen('ht901'); const a = lijn('label[for="artikelNaam"]', '#artikelAantal .vlabel', '#artikelAantal .keuzeknop', '#artikelHoeveel + .eenhknop'); artikelDicht();
                  if (!model.recepten.size) handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc901', velden: { naam: 'Lasagne' } }]);
                  const r = recepten[0]; handelen([{ actie: 'ingredient', soort: 'recept', id: r.id, ingredient: 'ig901', naam: 'Ui', aantal: '1' }]);
                  receptOpenen(r.id); ingredientBewerken(receptOpId.get(r.id), receptOpId.get(r.id).ingredienten.find((x) => x.id === 'ig901'));
                  const i = lijn('label[for="bewerkNaam"]', '#bewerkAantal .vlabel', '#bewerkAantal .keuzeknop', '#bewerkHoeveel + .eenhknop'); sluitKeuze(); receptDicht(true);
                  return [a, i].join(); }""")
                check('aantal en hoeveelheid: label links gelijk met Naam; de verpakking rechts naast de teller (8 px), even breed als de eenheidknop eronder en rechts gelijk (Artikel bewerken zonder kader, paneel Ingrediënt)', ht == '0/0/0/8,0/0/0/8', ht)
                # De langste eenheid (scheutje) en verpakking (flesje) passen in hun knop: geen tekst over het pijltje (36 px rechts).
                past = await q2.evaluate("""() => { toonScherm('artikelen'); handelen([{ actie: 'zet', soort: 'artikel', id: 'ht901', veld: 'hoeveel', oud: '250 g', nieuw: '1 scheutje' },
                    { actie: 'zet', soort: 'artikel', id: 'ht901', veld: 'verp', oud: '', nieuw: 'flesje' }]);
                  artikelOpenen('ht901'); const meet = (k) => { const r = document.createRange(); r.selectNodeContents(k); const t = r.getBoundingClientRect(), b = k.getBoundingClientRect();
                    return k.textContent + ':' + (t.right <= b.right - 30); };
                  const uit = [meet(document.querySelector('#artikelHoeveel + .eenhknop')), meet(document.querySelector('#artikelAantal .keuzeknop'))].join();
                  artikelDicht(); handelen([{ actie: 'zet', soort: 'artikel', id: 'ht901', veld: 'hoeveel', oud: '1 scheutje', nieuw: '250 g' },
                    { actie: 'zet', soort: 'artikel', id: 'ht901', veld: 'verp', oud: 'flesje', nieuw: '' }]); return uit; }""")
                check('langste eenheid en verpakking passen in hun knop (scheutje, flesje; niet over het pijltje)', past == 'scheutje:true,flesje:true', past)
                # De eenheidknop ziet er overal hetzelfde uit: rand, pijltje, gewone letterdikte en zo hoog als het veld ernaast.
                eh = await q2.evaluate("""() => { toonScherm('artikelen');
                  const stijl = (id) => { const k = document.querySelector('#' + id + ' + .eenhknop'), v = document.getElementById(id), c = getComputedStyle(k);
                    return [c.borderTopWidth, c.borderTopStyle, c.backgroundImage.startsWith('url("data:'), c.fontWeight, Math.round(k.getBoundingClientRect().height - v.getBoundingClientRect().height)].join(' '); };
                  artikelOpenen('ht901'); const a = stijl('artikelHoeveel'); artikelDicht();
                  const r = recepten[0]; receptOpenen(r.id); ingredientBewerken(receptOpId.get(r.id), receptOpId.get(r.id).ingredienten.find((x) => x.id === 'ig901'));
                  const i = stijl('bewerkHoeveel'); sluitKeuze(); receptDicht(true);
                  handelen([{ actie: 'nieuw', soort: 'artikel', id: 'ht902', velden: { naam: 'Melk ht', soort: 'wekelijks', op: '2026-12-01T10:00' } }]);
                  artikelOpenen('ht902'); const t = stijl('artikelOpHoeveel'); artikelDicht();
                  return [a, i, t].join(','); }""")
                check('eenheidknop gelijk in Artikel bewerken (ook in het kader Deze keer) en paneel Ingrediënt: rand, pijltje, gewone letter, zo hoog als het veld',
                      eh == ','.join(['1px solid true 400 0'] * 3), eh)
                hh = await q2.evaluate("""() => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'hh901', velden: { naam: 'Brood', soort: 'wekelijks', verp: 'half' } }]); artikelOpenen('hh901');
                  const k = document.querySelector('#artikelAantal .keuzeknop').getBoundingClientRect(), v = document.querySelector('#artikelHoeveel + .eenhknop').getBoundingClientRect(), l = document.getElementById('artikelAantalLabel').getBoundingClientRect();
                  const uit = [Math.round(k.right - v.right), getComputedStyle(document.querySelector('#artikelAantal .aantalknoppen')).display, Math.round(l.height) < 30, getComputedStyle(document.querySelector('#artikelAantal .keuzeknop')).appearance, getComputedStyle(document.querySelector('#artikelAantal .keuzeknop')).paddingRight].join(); artikelDicht(); return uit; }""")
                check('half of heel: geen teller, het lijstje rechts gelijk met het veld eronder; label op één regel; eigen pijltje met ruimte tot de rand', hh == '0,none,true,none,36px', hh)
                check('knoppen rechtsboven overal 4 px uit elkaar (Boodschappen, Winkel, Recept, Actie bewerken, leesvenster); periodeknoppen zonder achtergrond; Aankopen een lichte kop', tg == '{"bood":"4","winkel":"4","recept":"4","actie":"4/4","lees":"4/4","aankopen":"none rgb(233, 230, 248)","periode":"rgba(0, 0, 0, 0)"}', tg)
                await c.close()
                check('knoppen in de kop van een scherm, de loep in Boodschappen en het kruisje in een paneel zonder achtergrond', kk[0] == 'rgba(0, 0, 0, 0)' and kk[1] >= 8, kk)
                check('Boodschappen: de winkelknop een volle paarse ronde knop; de ingedrukte loep ook rond', kk[3:5] == ['true,50%', 'true,50%'], kk[3:5])
                check('route in Volgorde: afdelingsicoon vooraan, greep rechts, geen potlood', kk[2] == 'svg,greep,false', kk)
                ob = await pg.evaluate("() => [...document.querySelectorAll('.onderbalk')].map((b) => getComputedStyle(b).backgroundColor + '|' + getComputedStyle(b).borderTopWidth + '|' + getComputedStyle(b).boxShadow)")
                check('zoek- en invoerbalk onderaan zonder eigen vlak (transparant, geen lijn of schaduw), zoals Doen', len(ob) >= 3 and set(ob) == {'rgba(0, 0, 0, 0)|0px|none'}, ob)
                gat = await pg.evaluate("() => { toonScherm('artikelen'); const b = document.querySelector('#balk-artikelen .invoerbalk').getBoundingClientRect(), o = b && document.getElementById('balk-artikelen').getBoundingClientRect(), n = document.querySelector('nav').getBoundingClientRect(); return [Math.round(b.top - o.top), Math.round(n.top - b.bottom)]; }")
                check('zoekbalk: 8 px erboven en 8 px tot de tabregel, zoals Doen', gat == [8, 8], gat)
                px = await pg.evaluate("""() => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'px001', velden: { naam: 'Proefx', ligt: { pls: '' } } }]); artikelOpenen('px001');
                  const k = document.querySelector('#artikelScherm .plekrij .icoonknop'); const r = k ? [getComputedStyle(k).backgroundColor, Math.round(k.getBoundingClientRect().width)] : 'geen'; artikelDicht(); return r; }""")
                check('Te koop bij: ✕ zonder achtergrond, tikvlak 44 px', px == ['rgba(0, 0, 0, 0)', 44], px)
                check('Winkel?: het winkelicoon in een rij zonder achtergrond', kp[2] == 'rgba(0, 0, 0, 0)', kp)
                check('knoppen in een inklapkop zonder achtergrond (alleen aan paars)', kp[3] == 'rgba(0, 0, 0, 0)', kp)
                check('Afdeling?: het speldje in een rij zonder achtergrond, tikvlak 44 px', kp[4] == 'rgba(0, 0, 0, 0) 44', kp)
            except Exception as e: kon_niet('koppen', e)

        if deel('filters'):
            try:
                # Filters met 999 passen ook op 320 px (naast het icoon; een aantal boven de 99 maakt de rij krap).
                c = await b.new_context(viewport={'width': 320, 'height': 700}, has_touch=True, is_mobile=True)
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                f9 = await q.evaluate("""() => { const uit = [];
                  for (const sch of ['artikelen', 'doen']) { toonScherm(sch); if (sch === 'doen') tekenDoen(); const f = document.querySelector('#scherm-' + sch + ' .filters');
                    for (const k of f.children) k.querySelector('.n').textContent = '999';
                    filterRijMaten(f, [...f.children].map(() => 999));
                    for (const k of f.children) uit.push(k.scrollWidth <= k.clientWidth + 1); }
                  return uit; }""")
                await c.close()
                check('filters: 999 past ook op 320 px (Artikelen en Doen)', len(f9) == 10 and all(f9), f9)
            except Exception as e: kon_niet('filters', e)

        if deel('kortlang'):
            try:
                # Kort of lang: alleen schrijven als het anders moet (geen heen en weer op de grens); de lange tekst uit data-lang.
                c = await b.new_context(viewport={'width': 390, 'height': 700}, has_touch=True, is_mobile=True)
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                await q.evaluate("() => { toonScherm('instellingen'); }")
                teksten = []
                for breed in list(range(390, 260, -6)) + list(range(260, 392, 6)):
                    # 220 ms: na een andere breedte meet de app opnieuw na 150 ms (zoals alle regels met lang of kort).
                    await q.set_viewport_size({'width': breed, 'height': 700}); await q.wait_for_timeout(220)
                    teksten.append(await q.evaluate("() => document.getElementById('telNaamLabel').textContent"))
                wissels = sum(1 for x, y in zip(teksten, teksten[1:]) if x != y)
                lg = await q.evaluate("""async () => { const l = document.getElementById('telNaamLabel'), beeld = () => new Promise((k) => requestAnimationFrame(() => requestAnimationFrame(k)));
                  l.dataset.lang = 'Naam hier'; pasLabel(l); await beeld(); const u = l.textContent; l.dataset.lang = 'Naam op deze telefoon'; pasLabel(l); await beeld(); return u; }""")
                await c.close()
                check('kort/lang: van breed naar smal en terug precies twee wissels, en weer voluit', wissels == 2 and teksten[0] == teksten[-1] == 'Naam op deze telefoon', [wissels, teksten[0], teksten[-1]])
                check('kort/lang: de lange tekst komt uit data-lang (een gewijzigde lange tekst blijft staan)', lg == 'Naam hier', lg)
            except Exception as e: kon_niet('kortlang', e)

        if deel('actie'):
            try:
                # Knoppen rechtsboven in Actie: 8 px ertussen.
                c = await b.new_context(viewport={'width': 390, 'height': 700}, has_touch=True, is_mobile=True)
                q = await c.new_page(); await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600); await q.evaluate(DATA); await q.wait_for_timeout(100)
                TUSSEN = '''(sel) => { const k = [...document.querySelectorAll(sel + ' .wdkop .icoonknop')].filter((x) => x.offsetParent).map((x) => x.getBoundingClientRect());
                  return k.slice(1).map((r, i) => Math.round(r.left - k[i].right)); }'''
                await q.evaluate("() => { toonScherm('doen'); actieOpenen('ac1'); }"); await q.wait_for_timeout(200)
                ta = await q.evaluate(TUSSEN, '#actieScherm')
                HOOG = '''(sel) => [...document.querySelectorAll(sel)].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().height))'''
                hoog = {'actie': await q.evaluate(HOOG, '#balk-actie .bewerkknoppen > *')}
                await q.evaluate("() => { actieDicht(); toonScherm('artikelen'); artikelOpenen(artikelen[0].id); }"); await q.wait_for_timeout(200)
                hoog['artikel'] = await q.evaluate(HOOG, '#balk-artikel .bewerkknoppen > *')
                await q.evaluate("() => { artikelDicht(); bevestigPaneel({ titel: 'Proef', tekst: 'x', ja: 'Ja', opJa: () => {} }); }"); await q.wait_for_timeout(200)
                hoog['vraag'] = await q.evaluate(HOOG, '#keuze .bewerkknoppen > *')
                await q.evaluate("() => { sluitKeuze(); toonScherm('instellingen'); }"); await q.wait_for_timeout(200)
                sf = await q.evaluate("() => [...document.querySelectorAll('#doenStandaard button span')].map((x) => [x.textContent, getComputedStyle(x).fontSize, x.scrollWidth <= x.parentElement.clientWidth])")
                check('Instellingen, Standaard tonen: namen 15 px zoals Doen, passen', len(sf) == 5 and all(f == '15px' and p for _, f, p in sf), sf)
                # Herh. aanzetten op een laag scherm: Herhalen schuift helemaal in beeld, met ruimte boven de onderbalk.
                await q.evaluate("() => { sluitKeuze(); toonScherm('doen'); actieOpenen('ac1'); actieBewerk.datum = datumTekst(new Date()); actieBewerk.herhaal = ''; tekenWanneer(); }")
                await q.set_viewport_size({'width': 390, 'height': 560}); await q.wait_for_timeout(300)
                voor = await q.evaluate("() => document.getElementById('herhaalAan').getBoundingClientRect().bottom > document.getElementById('balk-actie').getBoundingClientRect().top - 200")
                await q.click('#herhaalAan'); await q.wait_for_timeout(900)
                hz = await q.evaluate("() => { const h = document.getElementById('herhaalSoort').getBoundingClientRect(), u = document.getElementById('herhaalUitleg').getBoundingClientRect(), b = document.getElementById('balk-actie').getBoundingClientRect(), m = document.getElementById('midden').getBoundingClientRect(); return [Math.round(b.top - h.bottom), Math.round(u.top - m.top)]; }")
                check('Herh. aan op een laag scherm: Herhalen helemaal in beeld, minstens 12 px boven de onderbalk', voor and hz[0] >= 12 and hz[1] >= 0, [voor, hz])
                await q.set_viewport_size({'width': 390, 'height': 700}); await q.evaluate("() => actieDicht()")
                # Winkel? (grijs) met een donkere pijl; Volgorde: negen puntjes zonder achtergrond, aan paars.
                kl = await q.evaluate("""() => { handelen([{ actie: 'nieuw', soort: 'artikel', id: 'zou01', velden: { naam: 'Zout', soort: 'eenmalig', op: tijdstipTekst(new Date()) } }]);
                  toonScherm('boodschappen'); kiesWinkel(winkels[0].id); const s = document.querySelector('.winkelkaart.zonder > .winkelkop svg');
                  toonScherm('winkels'); winkelOpenen(winkels[0].id); const v = document.querySelector('.kopbalk .volgorde');
                  const uit = [s && getComputedStyle(s).stroke, v && getComputedStyle(v).backgroundColor, v && v.querySelectorAll('circle').length];
                  v.click(); const v2 = document.querySelector('.kopbalk .volgorde'); uit.push(getComputedStyle(v2).backgroundColor); v2.click(); return uit; }""")
                fv = await q.evaluate("""() => { handelen([{ actie: 'nieuw', soort: 'winkel', id: 'wah01', velden: { naam: 'AH' } }, { actie: 'nieuw', soort: 'winkel', id: 'wju01', velden: { naam: 'Jumbo' } }]);
                  winkelsStand.favorieten = winkels.slice(0, 3).map((w) => w.id); winkelsStand.open = ''; winkelsStand.afd = ''; winkelsStand.favVolgorde = false; toonScherm('winkels'); tekenWinkels();
                  const x0 = Math.round(document.querySelector('#winkelsOverzicht .wkaart .winkelrij svg').getBoundingClientRect().left);
                  winkelsStand.favVolgorde = true; tekenWinkels(); const r = document.querySelector('.sleeprij');
                  const uit = [x0 === Math.round(r.querySelector('svg').getBoundingClientRect().left), r.firstElementChild.tagName.toLowerCase(), r.lastElementChild.className];
                  winkelsStand.favVolgorde = false; tekenWinkels(); return uit; }""")
                check('favorieten op volgorde: winkeltje vooraan (zelfde plek als gewoon), greep rechts', fv == [True, 'svg', 'greep'], fv)
                # Schuiven: dezelfde rij als normaal (hoogte, icoon vanaf links, ruimte tot de naam, link, aantal, notitie), ook bij een winkel
                # met link en notitie en in de route.
                zr = await q.evaluate("""() => { handelen([{ actie: 'zet', soort: 'winkel', id: winkels[0].id, veld: 'link', oud: winkels[0].link || '', nieuw: 'https://example.org' },
                    { actie: 'zet', soort: 'winkel', id: winkels[0].id, veld: 'notitie', oud: winkels[0].notitie || '', nieuw: 'Open tot 22 uur' }]); weergave.winkelTal = true;
                  const maat = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.offsetParent).map((r) => { const ic = r.querySelector('svg').getBoundingClientRect(),
                    nm = r.querySelector('.naamknop, .nm'), t = document.createRange(); t.selectNodeContents(nm); const tr = t.getClientRects()[0], b = r.getBoundingClientRect();
                    return Math.round(b.height) + '/' + Math.round(ic.left - b.left) + '/' + Math.round(tr.left - ic.right) + '/' + Math.round(tr.width) + '/' + r.textContent.replace(/\\s+/g, ''); }).join(' ');
                  winkelsStand.favorieten = winkels.slice(0, 3).map((w) => w.id); winkelsStand.favVolgorde = false; toonScherm('winkels'); tekenWinkels();
                  const fa = maat('#winkelsOverzicht .wsectie:first-child .wkaart > *'); winkelsStand.favVolgorde = true; tekenWinkels();
                  const fb = maat('#winkelsOverzicht .wsectie:first-child .wkaart > *'); winkelsStand.favVolgorde = false; winkelOpenen('pls');
                  const ra = maat('#afdelingen > *'); winkelsStand.volgorde = true; tekenWinkels(); const rb = maat('#afdelingen > *');
                  winkelsStand.volgorde = false; winkelSluiten(); weergave.winkelTal = false; tekenWinkels(); return [fa === fb, ra === rb, fa, fb, ra, rb]; }""")
                check('schuiven: dezelfde rij als normaal, niets verspringt (favorieten met link, aantal en notitie; route met aantal)', zr[0] and zr[1], zr)
                hv = await q.evaluate("""() => { const h = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().height));
                  winkelsStand.favVolgorde = false; tekenWinkels(); const a = h('#winkelsOverzicht .wkaart .winkelrij');
                  winkelsStand.favVolgorde = true; tekenWinkels(); const b = h('#winkelsOverzicht .sleeprij'); const k = document.querySelector('.kopbalk .volgorde');
                  const knop = [k.querySelectorAll('circle').length, getComputedStyle(k.querySelector('svg')).fill, document.querySelector('.sleeprij .greep').querySelectorAll('circle').length];
                  winkelsStand.favVolgorde = false; tekenWinkels(); return [a.join(), b.join(), knop]; }""")
                check('Volgorde: rijen even hoog met en zonder; knop aan = het icoon van Doen (zes puntjes) wit, greep in de rij hetzelfde', hv[0] == hv[1] and hv[2] == [6, 'rgb(255, 255, 255)', 6], hv)
                pr = await q.evaluate("""() => { const m = (p) => [getComputedStyle(p).backgroundColor, getComputedStyle(p).borderTopWidth + ' ' + getComputedStyle(p).borderTopColor, /#B4232A/.test(p.innerHTML)].join('|');
                  const uit = []; toonScherm('doen'); actieOpenen('ac1'); uit.push(m(document.querySelector('#balk-actie .prul'))); actieDicht();
                  toonScherm('artikelen'); artikelOpenen(artikelen[0].id); uit.push(m(document.querySelector('#balk-artikel .prul'))); artikelDicht();
                  handelen([{ actie: 'aankoop', soort: 'aankoop', id: 'akp01', naam: 'Melk', tijd: tijdstipTekst(new Date()) }]); logRegelPaneel('aankoop', 'akp01');
                  uit.push(m(document.querySelector('#keuze .bewerkknoppen .prul'))); const o = document.querySelector('#keuze .opnknop');
                  uit.push(o && o.innerHTML.includes('M4 6h10M4 12h10M4 18h6') && o.innerHTML.includes('M18 14v6M15 17h6')); sluitKeuze();
                  toonScherm('winkels'); winkelBewerken(winkelOpId.get('pls')); uit.push(m(document.querySelector('#keuze .bewerkknoppen .prul'))); sluitKeuze();
                  uit.push(VEEG_ICOON.opn.includes('M18 14v6M15 17h6')); return uit; }""")
                w = 'rgb(255, 255, 255)|2px rgb(180, 35, 42)|true'
                check('prullenbak naast Opslaan: wit met rode rand, rood icoon (actie, artikel, aankoop, winkel)', [pr[0], pr[1], pr[2], pr[4]] == [w, w, w, w], pr)
                check('Opnieuw: het icoon van Doen (lijstje met plus), ook bij vegen', pr[3] is True and pr[5] is True, pr)
                sk = await q.evaluate("""() => { toonScherm('artikelen'); artikelOpenen('zou01'); const k = [...document.querySelectorAll('#artikelScherm .soorten button')];
                  return k.map((b) => b.getAttribute('aria-pressed') === 'true' ? 'aan' : getComputedStyle(b).backgroundColor).join(); }""")
                nw = await q.evaluate("""() => { const uit = []; for (const sch of ['boodschappen', 'artikelen']) { toonScherm(sch); gezien.klaar.clear(); gezien.getoond.clear(); if (sch === 'boodschappen') tekenBoodschappen(); else tekenArtikelen();
                  const n = document.querySelector('#scherm-' + sch + ' .nieuw'); uit.push(n ? getComputedStyle(n).backgroundColor : 'geen'); } return uit; }""")
                check('label nieuw: lichte teal achtergrond, ook in de winkel (rijen .wrij)', nw == ['rgb(221, 241, 242)', 'rgb(221, 241, 242)'], nw)
                mid = await q.evaluate("""() => { toonScherm('artikelen'); gezien.klaar.clear(); gezien.getoond.clear(); tekenArtikelen();
                  const n = document.querySelector('#scherm-artikelen .item .naam .nieuw'); if (!n) return 'geen';
                  const tekst = n.parentNode.firstChild, st = getComputedStyle(n.parentNode), r = document.createRange(); r.selectNodeContents(tekst);
                  const c = document.createElement('canvas').getContext('2d'); c.font = st.fontWeight + ' ' + st.fontSize + ' ' + st.fontFamily;
                  const m = c.measureText(tekst.textContent), t = r.getBoundingClientRect(), b = n.getBoundingClientRect();
                  const basis = t.bottom - m.fontBoundingBoxDescent - (t.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
                  const kapMidden = basis - c.measureText('H').actualBoundingBoxAscent / 2;
                  return Math.round(((b.top + b.bottom) / 2 - kapMidden) * 10) / 10; }""")
                check('label nieuw in Artikelen: midden van het blokje gelijk met het midden van de naam', isinstance(mid, (int, float)) and abs(mid) <= 1, mid)
                fl = await q.evaluate("""() => { const meet = (knoppen) => knoppen.map((b) => { const r = b.getBoundingClientRect(), i = b.querySelector('svg').getBoundingClientRect(), n = b.lastElementChild.getBoundingClientRect();
                    const aan = b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true';
                    return [Math.round(r.height), aan ? 'aan' : getComputedStyle(b).backgroundColor, Math.abs((n.top + n.bottom) / 2 - (i.top + i.bottom) / 2) < 3 && n.left > i.right ? 'naast' : n.top >= i.bottom - 1 ? 'onder' : 'anders'].join(' '); });
                  toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen(); const a = meet([...document.querySelectorAll('#filters .filter')]);
                  toonScherm('doen'); doen.filter = 'alles'; tekenDoen(); const d = meet([...document.querySelectorAll('#scherm-doen .filter')]);
                  toonScherm('instellingen'); tekenInstellingen(); const s = meet([...document.querySelectorAll('#doenStandaard button')]);
                  return { a, d, s }; }""")
                ok = lambda lijst, h, plek: len(lijst) >= 4 and sum(x.endswith(' aan ' + plek) or x.split(' ')[1] == 'aan' for x in lijst) == 1 and all(x.startswith(h + ' ') and x.endswith(plek) and (' aan ' in x or 'rgba(0, 0, 0, 0)' in x) for x in lijst)
                check('filters Artikelen en Doen: 40 px, aantal naast het icoon, alleen het gekozen met achtergrond', ok(fl['a'], '40', 'naast') and ok(fl['d'], '40', 'naast'), fl)
                check('Instellingen, Standaard tonen: 50 px, naam onder het icoon, alleen het gekozen met achtergrond', ok(fl['s'], '50', 'onder'), fl['s'])
                check('Artikel bewerken: soortknoppen alleen de gekozen met achtergrond, zoals de filters', sk.count('rgba(0, 0, 0, 0)') == 2 and sk.count('aan') == 1, sk)
                check('Winkel?: pijl donker; Volgorde: icoon van Doen, geen achtergrond, aan paars', kl == ['rgb(90, 100, 114)', 'rgba(0, 0, 0, 0)', 6, 'rgb(75, 60, 192)'], kl)
                check('kopknoppen Actie: 4 px ertussen (zoals Doen)', len(ta) >= 2 and set(ta) == {4}, ta)
                check('bewerkknoppen (Actie, Artikel, vragen) 48 px hoog, zoals de invoerbalk', all(v and set(v) == {48} for v in hoog.values()), hoog)
                await c.close()
            except Exception as e: kon_niet('actie', e)

        if deel('panelen'):
            try:
                # Zonder :has (iOS 15.0-15.3): koppen even rond als met :has, ook na in- en uitklappen.
                RADII = '''() => [...document.querySelectorAll('.blok > .kopbalk, .blok > .klapkop > .kopbalk')].filter((k) => k.offsetParent).map((k) => k.closest('.blok').id + ':' + getComputedStyle(k).borderBottomLeftRadius).join()'''
                async def radii(pagina):
                    uit = []
                    for scherm in ['artikelen', 'boodschappen', 'doen', 'instellingen']:
                        await pagina.evaluate("(s) => toonScherm(s)", scherm); await pagina.wait_for_timeout(150)
                        uit.append(scherm + '=' + await pagina.evaluate(RADII))
                    await pagina.evaluate("() => { toonScherm('boodschappen'); const k = document.querySelector('.blok .klapkop, .blok .kopbalk.klapbaar, [data-klap]'); if (k) k.click(); }"); await pagina.wait_for_timeout(200)
                    uit.append('ingeklapt=' + await pagina.evaluate(RADII))
                    return uit
                async def vers():
                    c = await b.new_context(viewport={'width': 360, 'height': 700}, has_touch=True, is_mobile=True)
                    q = await c.new_page()
                    await q.goto(BASIS + 'thuis.html'); await q.wait_for_timeout(600)
                    await q.evaluate(DATA); await q.wait_for_timeout(100)
                    return q
                # Contrast, licht en donker: alle zichtbare tekst minstens 4,5:1 met zijn achtergrond (grote tekst 3:1; uitgeschakeld telt
                # niet mee), op Artikelen, Artikel bewerken, Boodschappen, Doen, Instellingen (Weergave) en een keuze.
                CONTRAST = r"""() => {
          const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
          const lum = (m) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
          const achter = (el) => {
            for (let e = el; e; e = e.parentElement) {
              const cs = getComputedStyle(e);
              if (cs.backgroundImage.includes('gradient')) return [75, 60, 192];
              const m = rgb(cs.backgroundColor);
              if (m.length === 3 || (m.length === 4 && m[3] > 0.5)) return m.slice(0, 3);
            }
            return rgb(getComputedStyle(document.body).backgroundColor).slice(0, 3);
          };
          const fout = new Set();
          for (const el of document.querySelectorAll('body *')) {
            if (!el.getClientRects().length || el.closest('[hidden],:disabled,[aria-disabled="true"],svg')) continue;
            if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
            const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || parseFloat(cs.fontSize) === 0) continue; // 0: alleen voor de schermlezer (nieuw)
            let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity; if (op < 0.6) continue;
            const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
            const v = rgb(cs.color), a = achter(el), l1 = lum(v), l2 = lum(a), c = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            const px = parseFloat(cs.fontSize), groot = px >= 24 || (+cs.fontWeight >= 700 && px >= 18.66);
            if (c < (groot ? 3 : 4.5)) fout.add((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) + ' "' + [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('').slice(0, 20) + '" ' + c.toFixed(2));
          }
          return [...fout];
        }"""
                q3 = await vers(); contrast = []
                stappen = [('artikelen', "toonScherm('artikelen')"), ('artikel', "artikelOpenen('a01')"), ('boodschappen', "artikelDicht(); toonScherm('boodschappen')"),
                  ('doen', "toonScherm('doen')"), ('instellingen', "toonScherm('instellingen'); document.getElementById('donkerModus').scrollIntoView({ block: 'center' })"),
                  ('keuze', "document.getElementById('donkerModus').click()"), ('winkels', "sluitKeuze(); toonScherm('winkels')"), ('winkel', "winkelOpenen('pls')"),
                  ('recept', "toonScherm('artikelen'); if (!model.recepten.size) handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc801', velden: { naam: 'Lasagne' } }, "
                    + "{ actie: 'ingredient', soort: 'recept', id: 'rc801', ingredient: 'ig801', naam: 'Ui', aantal: '1' }]); receptOpenen(recepten[0].id)"),
                  ('melding', "receptDicht(true); melding(M.aanmelden, 'De aanmelding bij Microsoft is verlopen.', [{ tekst: 'Opnieuw aanmelden', actie: () => {} }])"),
                  ('logboek', "toonScherm('instellingen'); logboekOpenen()")]
                for modus in ['licht', 'donker']:
                    await q3.evaluate("(d) => { sluitKeuze(); document.documentElement.classList.toggle('donker', d); }", modus == 'donker')
                    for n, js in stappen:
                        await q3.evaluate("() => { " + js + " }"); await q3.wait_for_timeout(200)
                        contrast += [modus + ' ' + n + ': ' + x for x in await q3.evaluate(CONTRAST)]
                check('contrast licht en donker: alle zichtbare tekst minstens 4,5:1 (groot 3:1) op elf schermen', not contrast, contrast[:8])
                # Titelbalk van een paneel: greepje, grote titel in de tekstkleur, lijn eronder, niet hoger dan voorheen (62 px);
                # invoervelden in donker de vlakkleur van de app (niet het grijs van de browser).
                tb = await q3.evaluate("""() => { const uit = []; for (const d of [false, true]) { document.documentElement.classList.toggle('donker', d);
                    sluitKeuze(); toonScherm('artikelen'); artikelOpenen('a01'); document.querySelector('#artikelHoeveel + .eenhknop').click();
                    const kop = document.querySelector('#keuze .kop'), p = document.querySelector('#keuze .paneel');
                    const h3 = getComputedStyle(kop.querySelector('h3'));
                    uit.push([getComputedStyle(p, '::before').width, h3.fontSize, h3.color === getComputedStyle(document.body).color, getComputedStyle(kop).boxShadow !== 'none',
                      Math.round(kop.getBoundingClientRect().height)].join('|'));
                    const ks = getComputedStyle(document.getElementById('keuze')), ps = getComputedStyle(p);
                    uit.push([ks.backgroundColor, ps.backgroundColor, ps.borderTopWidth, ps.boxShadow !== 'none'].join('|'));
                    sluitKeuze(); const la = artikelen[0]; notitiePaneel(la, artikelLeesVol(la));
                    uit.push('lees ' + getComputedStyle(document.querySelector('#keuze .paneel')).backgroundColor); sluitKeuze();
                    artikelDicht();
                    /* Het naamveld in het paneel Ingrediënt (had geen eigen achtergrond: in donker het grijs van de browser). */
                    if (!recepten.some((x) => x.ingredienten.length)) handelen([{ actie: 'nieuw', soort: 'recept', id: 'rc802', velden: { naam: 'Soep' } },
                      { actie: 'ingredient', soort: 'recept', id: 'rc802', ingredient: 'ig802', naam: 'Ui', aantal: '1' }]);
                    const rc = recepten.find((x) => x.ingredienten.length); receptOpenen(rc.id); ingredientBewerken(receptOpId.get(rc.id), receptOpId.get(rc.id).ingredienten[0]);
                    uit.push(getComputedStyle(document.getElementById('bewerkNaam')).backgroundColor); sluitKeuze(); receptDicht(true); }
                  document.documentElement.classList.remove('donker'); return uit; }""")
                goed = '40px|21px|true|true|62'
                check('paneel: titelbalk met greepje, grote titel in de tekstkleur en een lijn, niet hoger (licht en donker); in donker sterkere waas, lichter paneel (ook de velden), lijn en schaduw',
                      tb == [goed, 'rgba(24, 20, 60, 0.35)|rgb(255, 255, 255)|0px|false', 'lees rgb(244, 243, 251)', 'rgb(255, 255, 255)',
                             goed, 'rgba(0, 0, 0, 0.6)|rgb(38, 36, 58)|1px|true', 'lees rgb(38, 36, 58)', 'rgb(38, 36, 58)'], tb)
                # De focusrand op het kruisje bij het openen alleen bij het toetsenbord, niet na een tik (zo doet de browser het al; bewaakt).
                await q3.evaluate("() => { sluitKeuze(); toonScherm('instellingen'); document.getElementById('donkerModus').scrollIntoView({ block: 'center' }); }")
                await q3.click('#donkerModus'); await q3.wait_for_timeout(200)
                na_tik = await q3.evaluate("() => { const k = document.querySelector('#keuze .kruis'); return document.activeElement === k && k.matches(':focus-visible'); }")
                await q3.evaluate("() => { sluitKeuze(); document.getElementById('donkerModus').focus(); }")
                await q3.keyboard.press('Enter'); await q3.wait_for_timeout(200)
                na_toets = await q3.evaluate("() => { const k = document.querySelector('#keuze .kruis'); return document.activeElement === k && k.matches(':focus-visible'); }")
                await q3.evaluate("() => sluitKeuze()")
                rand = "() => { const k = document.querySelector('#keuze .kruis'); return !k ? 'geen paneel' : document.activeElement === k ? getComputedStyle(k).outlineStyle : 'geen focus'; }"
                await q3.evaluate("() => { sluitKeuze(); toonScherm('instellingen'); document.getElementById('donkerModus').focus(); }")
                await q3.keyboard.press('Tab'); await q3.keyboard.press('Shift+Tab'); await q3.keyboard.press('Enter'); await q3.wait_for_timeout(200)
                na_tab = await q3.evaluate(rand)
                await q3.evaluate("() => sluitKeuze()")
                check('paneel: focusrand op het kruisje alleen bij het toetsenbord (na een tik niet)', [na_tik, na_toets, na_tab] == [False, True, 'solid'], [na_tik, na_toets, na_tab])
                # De kleur van de focusrand: paars in licht, cyaan in donker en op paarse vlakken (kop, plusknop); ook op een greep.
                fr = await q3.evaluate("""() => { document.documentElement.classList.add('toets');
                  const kl = (el) => { el.focus(); return el.matches(':focus-visible') ? getComputedStyle(el).outlineColor + ' ' + getComputedStyle(el).outlineStyle : 'geen'; };
                  const uit = [];
                  for (const d of [false, true]) { document.documentElement.classList.toggle('donker', d); toonScherm('artikelen');
                    uit.push(kl(document.querySelector('#filters button:nth-child(2)')), kl(document.getElementById('wolk')), kl(document.getElementById('invoerPlus'))); }
                  document.documentElement.classList.remove('donker'); toonScherm('winkels');
                  winkelOpenen(winkels.find((w) => w.afdelingen.length >= 2).id); winkelsStand.volgorde = true; tekenWinkels();
                  uit.push(kl(document.querySelector('.sleeprij .greep'))); winkelsStand.volgorde = false; winkelSluiten(); return uit; }""")
                await q3.keyboard.press('Shift')
                P, C = 'rgb(75, 60, 192) solid', 'rgb(94, 224, 232) solid'
                check('focusrand: paars in licht, cyaan in donker en in de kop en op de plusknop; ook op een greep (volgorde)', fr == [P, C, C, C, C, C, P], fr)
                # Contrast: schakelaar uit 3:1 tegen het vlak, "(gram)" en de tekst in een leeg veld 4,5:1 (licht en donker),
                # en de grijze hint bij een artikel dat niet op de lijst staat niet nog eens vager.
                ct = await q3.evaluate("""() => {
                  const rgb = (s) => (s.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
                  const L = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
                  const cr = (a, b) => { const x = L(rgb(a)), y = L(rgb(b)); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 10) / 10; };
                  const vlak = () => getComputedStyle(document.documentElement).getPropertyValue('--vlak').trim();
                  const hex = (h) => 'rgb(' + [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',') + ')';
                  const uit = [];
                  for (const d of [false, true]) {
                    document.documentElement.classList.toggle('donker', d); toonScherm('instellingen');
                    const s = [...document.querySelectorAll('.schakel')].find((x) => x.getAttribute('aria-checked') !== 'true') || document.querySelector('.schakel');
                    const was = s.getAttribute('aria-checked'); s.setAttribute('aria-checked', 'false');
                    uit.push(cr(getComputedStyle(s).backgroundColor, hex(vlak())) >= 3); s.setAttribute('aria-checked', was);
                    const inp = document.getElementById('doenTekst');
                    uit.push(cr(getComputedStyle(inp, '::placeholder').color, hex(vlak())) >= 4.5);
                    const o = document.createElement('button'); o.className = 'optie'; o.dataset.uitleg = '(gram)';
                    const k = document.createElement('div'); k.id = 'keuze'; k.appendChild(o); document.body.appendChild(k);
                    uit.push(cr(getComputedStyle(o, '::after').color, hex(vlak())) >= 4.5); k.remove();
                  }
                  document.documentElement.classList.remove('donker'); toonScherm('artikelen');
                  const rij = document.createElement('div'); rij.className = 'item nietoplijst'; rij.innerHTML = '<div class="tekst"><span class="hint">gekocht vandaag</span></div>';
                  document.getElementById('lijst').appendChild(rij);
                  uit.push(getComputedStyle(rij.querySelector('.tekst')).opacity === '1'); rij.remove();
                  return uit; }""")
                check('contrast: schakelaar uit, lege invoer en "(gram)" genoeg (licht en donker); hint "gekocht vandaag" niet vager', ct == [True] * 7, ct)
                # De kop van een scherm blijft heel in beeld bij scrollen (Artikel bewerken, Winkel, Recept).
                sk = await q3.evaluate("""() => { const uit = []; const m = document.getElementById('midden');
                  const meet = (sel) => { m.scrollTop = 0; const k = document.querySelector(sel); m.scrollTop = 10000; const a = m.getBoundingClientRect(), b = k.getBoundingClientRect();
                    const r = Math.round(b.top - a.top) + '/' + Math.round(b.height) + '/' + (m.scrollTop > 0); m.scrollTop = 0; return r; };
                  sluitKeuze(); toonScherm('artikelen'); artikelOpenen('a01'); uit.push(meet('#artikelScherm .wdkop')); artikelDicht();
                  toonScherm('winkels'); winkelOpenen('pls'); uit.push(meet('#winkelDetail .wdkop')); winkelSluiten(); return uit; }""")
                check('kop van een scherm blijft heel in beeld bij scrollen (Artikel bewerken, Winkel)', all(x.startswith('0/') and x.endswith('/true') for x in sk), sk)
                # Een lange keuzelijst opent met de gekozen optie in beeld (Donker vanaf 21:00, niet bovenaan bij 00:00).
                inbeeld = await q3.evaluate("""() => { sluitKeuze(); toonScherm('instellingen'); donkerInst = donkerLezen({ modus: 'tijd', van: 1260, tot: 420 }); tekenDonker();
                  document.getElementById('donkerVan').click(); const o = document.querySelector('#keuze .opties').getBoundingClientRect(),
                  a = document.querySelector('#keuze .optie.actief'), r = a.getBoundingClientRect(); const uit = a.textContent.trim() + '/' + (r.top >= o.top && r.bottom <= o.bottom);
                  sluitKeuze(); donkerInst = donkerLezen(null); donkerBijwerken(); return uit; }""")
                check('lange keuzelijst: de gekozen optie staat bij het openen in beeld (Donker vanaf 21:00)', inbeeld == '21:00/true', inbeeld)
                # Kop Favorieten (Winkels): aantal, alles inklappen, volgorde en pijl met even veel zichtbare ruimte ertussen (licht en donker).
                async def inkt(sel):
                    r = await q3.evaluate("(s) => { const k = document.querySelector(s), t = k.querySelector('.tal').getBoundingClientRect(), b = k.getBoundingClientRect(); "
                      "return [t.left, b.top, b.right - t.left, b.height]; }", sel)
                    await q3.screenshot(path='/tmp/opmaak-kop.png', clip={'x': r[0], 'y': r[1] + 4, 'width': r[2], 'height': r[3] - 8})
                    im = Image.open('/tmp/opmaak-kop.png').convert('RGB'); bg = im.getpixel((im.width - 2, 1)); runs = []
                    for x in range(im.width - 1):
                        if any(sum(abs(u - v) for u, v in zip(im.getpixel((x, y)), bg)) > 120 for y in range(im.height)):
                            if runs and x - runs[-1][1] <= 5: runs[-1][1] = x
                            else: runs.append([x, x])
                    return [b[0] - a[1] - 1 for a, b in zip(runs, runs[1:])]
                await q3.evaluate("""() => { sluitKeuze(); toonScherm('winkels'); handelen(['Plus', 'Jumbo', 'Lidl'].map((n, i) => ({ actie: 'nieuw', soort: 'winkel', id: 'wkf0' + i, velden: { naam: n } })));
                  winkelsStand.favorieten = ['wkf00', 'wkf01', 'wkf02']; tekenWinkels(); }""")
                tussen = []
                for d in [False, True]:
                    await q3.evaluate("(d) => document.documentElement.classList.toggle('donker', d)", d); await q3.wait_for_timeout(150)
                    tussen.append(await inkt('#winkelsOverzicht .kopbalk.klapbaar'))
                await q3.evaluate("() => document.documentElement.classList.remove('donker')")
                check('kop Favorieten: aantal, alles inklappen, volgorde en pijl even ver uit elkaar (19-23 px, licht en donker)',
                      all(len(t) == 3 and all(19 <= x <= 23 for x in t) for t in tussen), tussen)
                # Doen: punaise en uitroepteken rechts in een actieregel onder elkaar, de punaise boven, allebei 20 px.
                pu = await q3.evaluate("""() => { sluitKeuze(); toonScherm('doen');
                  handelen([{ actie: 'nieuw', soort: 'actie', id: 'acp01', velden: { naam: 'Vast en belangrijk', vast: '1', ster: '1' } }]); tekenDoen();
                  const [p, u] = document.querySelector('.actierij[data-id="acp01"] .rijmerk').children, a = p.getBoundingClientRect(), b = u.getBoundingClientRect();
                  return [!p.querySelector('circle') && !!u.querySelector('circle'), Math.round(a.width), Math.round(b.width), a.bottom <= b.top, Math.round(a.left + a.width / 2 - b.left - b.width / 2)]; }""")
                check('Doen: punaise en uitroepteken onder elkaar, punaise boven, 20 px, recht boven elkaar', pu == [True, 20, 20, True, 0], pu)
                # Nieuw (van de ander op de lijst gezet): een label met het woord "nieuw" (17 px, nieuw-kleur op lichtteal), geen stipje.
                ni = await q3.evaluate("""() => { sluitKeuze(); scherm.filter = 'L'; toonScherm('artikelen'); gezien.klaar.clear(); tekenArtikelen();
                  const m = (el) => { if (!el) return 'geen'; const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
                    return [el.textContent, cs.fontSize, cs.borderRadius !== '50%', cs.color, Math.round(r.width) > 20].join(); };
                  const a = m(document.querySelector('#lijst .item .nieuw'));
                  boodschappenStand.id = 'pls'; toonScherm('boodschappen'); gezien.klaar.clear(); tekenBoodschappen();
                  return [a, m(document.querySelector('.wrij .nieuw'))]; }""")
                check('nieuw: een label met het woord (Artikelen en Boodschappen), geen stipje', all(x == 'nieuw,17px,true,rgb(10, 101, 112),true' for x in ni), ni)
                # Prullenbak in donker: hetzelfde rood als Doen (#F07167), rand en icoon.
                pr = await q3.evaluate("""() => { document.documentElement.classList.add('donker'); sluitKeuze(); toonScherm('artikelen'); artikelOpenen('a01');
                  const b = document.getElementById('artikelWeg'), u = [getComputedStyle(b).borderTopColor, getComputedStyle(b.querySelector('svg path, svg polyline, svg line') || b.querySelector('svg')).stroke];
                  artikelDicht(); document.documentElement.classList.remove('donker'); return u; }""")
                check('prullenbak in donker: rood als Doen (#F07167), rand en icoon', pr == ['rgb(240, 113, 103)', 'rgb(240, 113, 103)'], pr)
                # Het vergrootglas links in de invoerbalk: hetzelfde vlak als het invoerveld (licht en donker), geen eigen kleur.
                vg = await q3.evaluate("""() => { const uit = []; for (const d of [false, true]) { document.documentElement.classList.toggle('donker', d); sluitKeuze(); toonScherm('doen');
                    const b = document.querySelector('#balk-doen .invoerbalk'); uit.push(getComputedStyle(b.querySelector('.linksknop')).backgroundColor === getComputedStyle(b).backgroundColor); }
                  document.documentElement.classList.remove('donker'); return uit; }""")
                check('invoerbalk: het vlak van het vergrootglas zoals het invoerveld (licht en donker)', vg == [True, True], vg)
                vk = await q3.evaluate("""() => { const uit = []; for (const d of [false, true]) { document.documentElement.classList.toggle('donker', d); sluitKeuze();
                    toonScherm('boodschappen'); winkelKiezen(); const b = document.querySelector('#keuze .zoekbalk');
                    uit.push(!!b && getComputedStyle(b.querySelector('.zoeklinks')).backgroundColor === getComputedStyle(b).backgroundColor); }
                  sluitKeuze(); document.documentElement.classList.remove('donker'); return uit; }""")
                check('zoekbalk in een paneel: het vlak van het vergrootglas zoals het invoerveld (licht en donker)', vk == [True, True], vk)
                # Elke kop met knoppen: aantal, knoppen en pijltje zichtbaar even ver uit elkaar (19-23 px), het pijltje overal op
                # dezelfde plek (Artikelen, Boodschappen met winkelmand, Winkels, Doen).
                async def kopgaten(scherm_js):
                    await q3.evaluate("() => { " + scherm_js + " }"); await q3.wait_for_timeout(250)
                    koppen = await q3.evaluate("""() => [...document.querySelectorAll('.klapkop, .winkelkop')].filter((k) => k.offsetParent && k.querySelector('.tal')
                      && k.querySelectorAll('button:not([hidden])').length >= 2 && !k.closest('#keuze') && k.getBoundingClientRect().bottom < innerHeight && k.getBoundingClientRect().top >= 0).map((k) => { const t = k.querySelector('.tal').getBoundingClientRect(),
                      r = k.getBoundingClientRect(); return [k.firstElementChild.textContent.trim(), t.left, r.top, r.right, r.height]; })""")
                    await q3.screenshot(path='/tmp/opmaak-koppen.png'); im = Image.open('/tmp/opmaak-koppen.png').convert('RGB'); uit = []
                    for t, x0, y, x1, h in koppen:
                        x0, y, x1, h = int(x0), int(y), int(x1), int(h); runs = []
                        for x in range(x0, x1 - 2):
                            bg = im.getpixel((x, y + 4))  # per kolom: ook op een kop met kleurverloop
                            if any(sum(abs(u - v) for u, v in zip(im.getpixel((x, yy)), bg)) > 120 for yy in range(y + 8, y + h - 8)):
                                if runs and x - runs[-1][1] <= 5: runs[-1][1] = x
                                else: runs.append([x, x])
                        uit.append((t, [b[0] - a[1] - 1 for a, b in zip(runs, runs[1:])], runs[-1][1] if runs else 0))
                    return uit
                await q3.evaluate("""() => { sluitKeuze(); handelen([{ actie: 'nieuw', soort: 'actie', id: 'kgv01', velden: { naam: 'Vast', vast: '1' } }]);
                  boodschappenStand.mandje.set('a03', { id: 'a03', naam: 'Artikel 03', winkel: 'pls', op: '', datum: datumTekst(new Date()) + 'T10:00' }); }""")
                kg = []
                for js in ["toonScherm('artikelen'); scherm.filter = ''; tekenArtikelen()", "boodschappenStand.id = 'pls'; boodschappenStand.mandjeOpen = true; toonScherm('boodschappen')",
                           "toonScherm('winkels')", "toonScherm('doen')"]:
                    kg += await kopgaten(js)
                check('koppen met knoppen: aantal, knoppen en pijltje 19-23 px uit elkaar, de pijltjes recht onder elkaar',
                      len(kg) >= 4 and all(g and all(19 <= x <= 23 for x in g) for _, g, _ in kg) and len({p for _, _, p in kg}) == 1, kg)
                # Tekstvakken van één regel: de tekst staat in het midden (Artikel bewerken, Instellingen).
                await q3.evaluate("""() => { sluitKeuze(); handelen([{ actie: 'nieuw', soort: 'artikel', id: 'tvm01', velden: { naam: 'Melk', soort: 'wekelijks',
                  op: datumTekst(new Date()) + 'T10:00', ophoeveel: '4 l', link: 'https://ah.nl' } }]); }""")
                scheef = []
                for js in ["toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen(); artikelOpenen('tvm01')", "artikelDicht(); toonScherm('instellingen')"]:
                    await q3.evaluate("() => { " + js + " }"); await q3.wait_for_timeout(250)
                    scheef += await q3.evaluate("""() => [...document.querySelectorAll('textarea.eenregel')].filter((e) => e.offsetParent).map((e) => {
                      const c = getComputedStyle(e), h = e.getBoundingClientRect().height, n = (k) => parseFloat(c[k]);
                      return [e.id, h - n('borderTopWidth') - n('borderBottomWidth') - n('lineHeight'), n('paddingTop') + n('paddingBottom'), n('paddingTop') - n('paddingBottom')]; })
                      .filter(([, ruimte, pad, verschil]) => Math.abs(ruimte - pad) > 2 || Math.abs(verschil) > 2)""")
                check('tekstvakken van één regel: de tekst in het midden (ook in de kaders Deze keer en Normaal)', scheef == [], scheef)
                # Artikel bewerken, Wekelijks op de lijst: de tellers van Deze keer en Normaal recht onder elkaar, de velden even breed.
                # Panelen: op een telefoon de hele breedte, op een laptop hooguit 640 px en in het midden (zoals de schermen).
                pb = []
                for breed in (360, 1280):
                  await q3.set_viewport_size({'width': breed, 'height': 700})
                  pb.append(await q3.evaluate("""() => { toonScherm('artikelen'); groepKeuze({ titel: 'Verpakking', knop: document.body, huidig: '', kies: () => {}, onbekend: true, groepen: verpGroepen() });
                    const r = document.querySelector('#keuze .paneel').getBoundingClientRect(), w = document.documentElement.clientWidth; sluitKeuze();
                    return [Math.round(r.width), Math.round(r.left), Math.round(w - r.right)].join(); }"""))
                await q3.set_viewport_size({'width': 360, 'height': 700})
                check('panelen: telefoon de hele breedte, laptop 640 px in het midden', pb[0] == '360,0,0' and pb[1].split(',')[0] == '640' and pb[1].split(',')[1] == pb[1].split(',')[2], pb)
                rk = []
                for breed in (360, 390, 430):
                  await q3.set_viewport_size({'width': breed, 'height': 700})
                  await q3.evaluate("() => { artikelDicht(); artikelOpenen('tvm01'); }"); await q3.wait_for_timeout(200)
                  rk += await q3.evaluate("""() => { const r = (s) => { const x = document.querySelector(s).getBoundingClientRect(); return [Math.round(x.left), Math.round(x.right)]; };
                  const uit = [r('#artikelOpAantal .min'), r('#artikelAantal .min'), r('#artikelOpAantal .meer'), r('#artikelAantal .meer'), r('#artikelOpHoeveel'), r('#artikelHoeveel'),
                    r('#artikelOpAantal .vlabel'), r('#artikelAantal .vlabel')].map(String);
                    /* De knop normaal (in plaats van de verpakking) even breed als de verpakkingsknop: dezelfde letterbreedte (ch). */
                    const plek = document.getElementById('artikelNaarNormaal').getBoundingClientRect().width, knop = document.querySelector('#artikelAantal .keuzeknop').getBoundingClientRect().width;
                    uit.push(String(Math.abs(plek - knop) < 1)); artikelDicht(); return [uit]; }""")
                await q3.set_viewport_size({'width': 360, 'height': 700})
                check('Deze keer en Normaal: tellers recht onder elkaar, velden en labels gelijk (360, 390, 430 px breed)',
                      all(x[0] == x[1] and x[2] == x[3] and x[4] == x[5] and x[6].split(',')[0] == x[7].split(',')[0] and x[8] == 'true' for x in rk), rk)
                met = await radii(await vers())
                check('een kop zonder kaart eronder helemaal rond (:has)', any('10px' in x for x in met), met)
            except Exception as e: kon_niet('panelen', e)

        await b.close()

asyncio.run(main())
print('\n' + ('GEEN FOUTEN' if not fouten else f'{len(fouten)} FOUT(EN): ' + ', '.join(fouten)))
sys.exit(1 if fouten else 0)
