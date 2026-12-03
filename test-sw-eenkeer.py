"""Nieuwe versie: één keer om herladen vragen, niet twee keer (29-11-2026, als doen 1352909-00E).
De oude worker zet de nieuwe pagina al in zijn eigen cache (stale-while-revalidate): eerste melding, en na Herladen
draait de nieuwe versie. Daarna is de nieuwe worker (nieuwe cachenaam) pas klaar en wacht; dat gaf een tweede
melding terwijl er niets nieuws meer te laden was. Nu: is de nieuwste versie in de caches niet nieuwer dan wat
draait, dan neemt de wachtende worker stil over (geen melding, niet herladen).

  python3 test-sw-eenkeer.py            (vanuit de map van de app)
  APP=<map> python3 test-sw-eenkeer.py  (een andere versie van de app)
"""
import asyncio, http.server, threading, functools, os, re, sys, shutil, tempfile
from playwright.async_api import async_playwright

MAP = os.environ.get('APP') or os.path.dirname(os.path.abspath(__file__))
if os.path.basename(MAP) == 'tests': MAP = os.path.dirname(MAP)
WERK = tempfile.mkdtemp(prefix='thuis-eenkeer-')
for f in os.listdir(MAP):
    if os.path.isfile(os.path.join(MAP, f)) and not f.endswith(('.py', '.cjs', '.md')): shutil.copy(os.path.join(MAP, f), WERK)
APP = os.path.join(WERK, 'thuis.html'); SW = os.path.join(WERK, 'sw-thuis.js')
TEKST = open(APP, encoding='utf-8').read(); SWTEKST = open(SW, encoding='utf-8').read()
OUD = re.search(r'Versie ([0-9A-F]{7}-[0-9A-F]{3})', TEKST).group(1)
NIEUW = OUD[:8] + 'FFF'
CV = int(re.search(r'const CACHE_VERSION = (\d+);', SWTEKST).group(1))

fouten = []
def check(naam, echt, verwacht):
    ok = echt == verwacht
    print(f"  {'ok  ' if ok else 'FOUT'} {naam}: {echt!r}" + ('' if ok else f" — verwacht {verwacht!r}"))
    if not ok: fouten.append(naam)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self): self.send_header('Cache-Control', 'no-store'); super().end_headers()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=WERK)); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASIS = f'http://127.0.0.1:{srv.server_address[1]}/'

STEMPEL = "() => (document.getElementById('app-version-stamp') || {}).textContent || ''"
MELDING = "() => !!document.getElementById('m-versie')"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page()
        await pg.goto(BASIS + 'thuis.html')
        await pg.evaluate("() => navigator.serviceWorker.ready")
        await pg.reload(); await pg.wait_for_timeout(800)
        check('1. de service worker bedient de pagina', await pg.evaluate("() => !!navigator.serviceWorker.controller"), True)
        # 2. Nieuwe versie op de server: nieuw stempel en een nieuwe cachenaam.
        open(APP, 'w', encoding='utf-8').write(TEKST.replace('Versie ' + OUD, 'Versie ' + NIEUW))
        open(SW, 'w', encoding='utf-8').write(SWTEKST.replace(f'const CACHE_VERSION = {CV};', f'const CACHE_VERSION = {CV + 1};'))
        # 3. Opnieuw laden: eerst de oude versie (uit de cache), dan de melding.
        await pg.reload(); await pg.wait_for_timeout(300)
        check('3. eerst nog de oude versie', await pg.evaluate(STEMPEL), 'Versie ' + OUD)
        for _ in range(60):
            if await pg.evaluate(MELDING): break
            await pg.wait_for_timeout(250)
        check('3. de melding "Nieuwe versie beschikbaar"', await pg.evaluate(MELDING), True)
        # 4. Eén tik op Herladen: de nieuwe versie.
        async with pg.expect_navigation(timeout=20000):
            await pg.click('#m-versie .knop')
        await pg.wait_for_timeout(500)
        check('4. na één tik op Herladen de nieuwe versie', await pg.evaluate(STEMPEL), 'Versie ' + NIEUW)
        # 5. De nieuwe worker neemt stil over; geen tweede melding.
        await pg.wait_for_timeout(8000)
        await pg.evaluate("() => checkAppUpdate()"); await pg.wait_for_timeout(1500)  # ook na een gewone controle niet (als doen)
        r = await pg.evaluate("""async () => { const reg = await navigator.serviceWorker.getRegistration();
          return [!!document.getElementById('m-versie'), !!(reg && reg.waiting), (await caches.keys()).includes('thuis-v' + %d)]; }""" % (CV + 1))
        check('5. geen tweede melding, geen wachtende worker, de nieuwe cache bestaat', r, [False, False, True])
        await b.close()
    srv.shutdown()
    shutil.rmtree(WERK, ignore_errors=True)
    print("\n" + ("GEEN FOUTEN" if not fouten else f"{len(fouten)} FOUT(EN): " + ', '.join(fouten)))
    sys.exit(1 if fouten else 0)

asyncio.run(main())
