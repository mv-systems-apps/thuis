"""Beeldtest voor een opknapbeurt: dezelfde schermen (licht en donker) van de vorige versie uit git en van de werkmap,
pixel voor pixel vergeleken. Een verschil is niet altijd fout (een bewuste wijziging); de test laat zien wáár, met
plaatjes. Hoort niet bij de gewone testreeks.

  python3 test-beeld.py              vergelijken met HEAD
  python3 test-beeld.py <ref>        vergelijken met een andere versie (bv. HEAD~1 of een tag)
  UIT=<map> python3 test-beeld.py    waar de plaatjes komen (standaard /tmp/thuis-beeld): <scherm>-oud/-nieuw/-verschil.png

Exitcode 0 = geen verschil, 1 = verschil.
"""
import asyncio, functools, http.server, io, os, subprocess, sys, tarfile, tempfile, threading
from playwright.async_api import async_playwright
from PIL import Image, ImageChops
sys.dont_write_bytecode = True
HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HIER)
from testklok import vaste_klok
from testdata import DATA

REF = next((a for a in sys.argv[1:] if not a.startswith('-')), 'HEAD')
UIT = os.environ.get('UIT', '/tmp/thuis-beeld')
DREMPEL = 24  # som van de kleurverschillen per pixel: daaronder is het afronding (verloop, randen)

# Extra gegevens, zodat elk soort kop en rij in beeld komt: favorieten, acties met punaise, de winkelmand.
EXTRA = """() => {
  handelen(['Jumbo', 'Lidl', 'Markt'].map((n, i) => ({ actie: 'nieuw', soort: 'winkel', id: 'bwk0' + i, velden: { naam: n } })));
  handelen([{ actie: 'nieuw', soort: 'actie', id: 'bac01', velden: { naam: 'Vast en belangrijk', vast: '1', ster: '1' } }]);
  handelen([{ actie: 'nieuw', soort: 'artikel', id: 'bwe01', velden: { naam: 'Melk wekelijks', soort: 'wekelijks' } }]);
  winkelsStand.favorieten = ['bwk00', 'bwk01', 'bwk02'];
  boodschappenStand.mandje.set('a03', { id: 'a03', naam: 'Artikel 03', winkel: 'pls', op: '', datum: datumTekst(new Date()) + 'T10:00' });
}"""
SCHERMEN = [
    ('artikelen', "toonScherm('artikelen'); scherm.filter = 'L'; tekenArtikelen()"),
    ('artikelen-alles', "scherm.filter = ''; tekenArtikelen()"),
    ('artikelen-wekelijks', "scherm.filter = 'W'; tekenArtikelen()"),
    ('artikel', "scherm.filter = 'L'; tekenArtikelen(); artikelOpenen('a01')"),
    ('boodschappen', "artikelDicht(); boodschappenStand.id = 'pls'; boodschappenStand.mandjeOpen = true; toonScherm('boodschappen')"),
    ('winkels', "toonScherm('winkels')"),
    ('winkel', "winkelOpenen('pls')"),
    ('doen', "winkelSluiten(); toonScherm('doen')"),
    ('instellingen', "toonScherm('instellingen')"),
    ('logboek', "logboekOpenen()"),
    ('verpakking', "sluitKeuze(); toonScherm('artikelen'); groepKeuze({ titel: 'Verpakking', knop: document.body, huidig: '', kies: () => {}, "
                   "onbekend: true, groepen: verpGroepen() })"),
]


def server(map_):
    h = type('S', (http.server.SimpleHTTPRequestHandler,), {'log_message': lambda *a: None})
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(h, directory=map_))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{s.server_address[1]}/'


def versie_uit_git(ref, doel):
    """De bestanden van die versie (git archive) in een tijdelijke map."""
    data = subprocess.run(['git', 'archive', ref], cwd=HIER, capture_output=True, check=True).stdout
    tarfile.open(fileobj=io.BytesIO(data)).extractall(doel, filter='data')


async def schermen(browser, basis):
    """{ naam: png-bytes } voor elk scherm, licht en donker."""
    c = await browser.new_context(viewport={'width': 390, 'height': 1400}, has_touch=True, is_mobile=True)
    q = await c.new_page()
    await q.goto(basis + 'thuis.html'); await q.wait_for_timeout(600)
    # Geen overgangen of animaties: een schakelaar die nog schuift (stand pas na het inlezen gezet) gaf soms een verschil
    # van een paar pixels; zo is elk plaatje de eindstand.
    await q.add_style_tag(content='*,*::before,*::after{transition:none!important;animation:none!important}')
    await q.evaluate(DATA); await q.evaluate(EXTRA); await q.wait_for_timeout(100)
    uit = {}
    for donker in (False, True):
        await q.evaluate("(d) => { sluitKeuze(); document.documentElement.classList.toggle('donker', d); }", donker)
        for naam, js in SCHERMEN:
            await q.evaluate('() => { ' + js + ' }'); await q.wait_for_timeout(250)
            uit[naam + ('-donker' if donker else '')] = await q.screenshot(animations='disabled')
    await c.close()
    return uit


def vergelijk(oud, nieuw):
    """Het vlak waarin de twee echt verschillen (boven de drempel), of None; plus het verschilplaatje."""
    a, b = Image.open(io.BytesIO(oud)).convert('RGB'), Image.open(io.BytesIO(nieuw)).convert('RGB')
    if a.size != b.size:
        return (0, 0) + b.size, None
    d = ImageChops.difference(a, b)
    masker = d.convert('L').point(lambda v: 255 if v * 3 > DREMPEL else 0)
    return masker.getbbox(), masker


async def main():
    os.makedirs(UIT, exist_ok=True)
    with tempfile.TemporaryDirectory() as oudmap:
        versie_uit_git(REF, oudmap)
        async with async_playwright() as p:
            b = vaste_klok(await p.chromium.launch())
            oud, nieuw = await schermen(b, server(oudmap)), await schermen(b, server(HIER))
            await b.close()
    verschil = []
    for naam in nieuw:
        vlak, masker = vergelijk(oud[naam], nieuw[naam])
        if not vlak:
            print(f'  gelijk    {naam}')
            continue
        verschil.append(naam)
        print(f'  VERSCHIL  {naam}: {vlak}')
        for soort, png in (('oud', oud[naam]), ('nieuw', nieuw[naam])):
            open(os.path.join(UIT, f'{naam}-{soort}.png'), 'wb').write(png)
        if masker: masker.save(os.path.join(UIT, f'{naam}-verschil.png'))
    print(f'\n{len(nieuw) - len(verschil)} van {len(nieuw)} schermen gelijk aan {REF}' + (f'; plaatjes in {UIT}' if verschil else ''))
    return 1 if verschil else 0


sys.exit(asyncio.run(main()))
