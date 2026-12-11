"""Service worker: bij het activeren ruimt de worker alleen eigen oude caches op
(<stam>-v<nummer>). Een cache van een andere app blijft staan, ook als zijn naam met
dezelfde stam begint (<stam>-extra-v3), want alle apps op deze origin delen de cacheopslag.

  python3 test-sw-opruimen.py            (vanuit de map van de app)
  APP=<map> python3 test-sw-opruimen.py  (een andere versie van de app)
"""
import asyncio, http.server, threading, functools, os, re, sys
from playwright.async_api import async_playwright

MAP = os.environ.get('APP') or os.path.dirname(os.path.abspath(__file__))
SW = next(f for f in os.listdir(MAP) if re.fullmatch(r'sw-[\w-]+\.js', f))
STAM = SW[3:-3]
_sw = open(os.path.join(MAP, SW), encoding='utf-8').read()
VOOR = re.search(r"""['"]([\w-]+-v)['"]""", _sw).group(1)
NIEUW = VOOR + re.search(r'const CACHE_VERSION\s*=\s*(\d+)', _sw).group(1)
OUD = VOOR + '1'
ANDER = STAM + '-extra-v3'
VREEMD = 'andere-app-v99'

fouten = []
def check(naam, echt, verwacht):
    ok = echt == verwacht
    print(f"  {'ok  ' if ok else 'FOUT'} {naam}: {echt!r}" + ('' if ok else f" — verwacht {verwacht!r}"))
    if not ok: fouten.append(naam)

H = type('S', (http.server.SimpleHTTPRequestHandler,), {'log_message': lambda *a: None})
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=MAP))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASIS = f'http://127.0.0.1:{srv.server_address[1]}/'

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await (await b.new_context()).new_page()
        await pg.goto(BASIS + 'manifest.json')   # zelfde origin, zonder de app (die registreert zelf)
        await pg.evaluate("async (namen) => { for (const n of namen) await caches.open(n); }", [OUD, ANDER, VREEMD])
        keys = await pg.evaluate("""async (sw) => {
          const reg = await navigator.serviceWorker.register(sw);
          const w = reg.installing || reg.waiting || reg.active;
          await new Promise(ok => { if (w.state === 'activated') return ok(); w.addEventListener('statechange', () => { if (w.state === 'activated') ok(); }); });
          return await caches.keys();
        }""", SW)
        await b.close()
    check('de nieuwe cache bestaat', NIEUW in keys, True)
    check('de eigen oude cache is opgeruimd', OUD in keys, False)
    check('de cache van een app met dezelfde stam blijft', ANDER in keys, True)
    check('de cache van een andere app blijft', VREEMD in keys, True)

asyncio.run(main())
print('GEEN FOUTEN' if not fouten else f'{len(fouten)} FOUT(EN)')
sys.exit(1 if fouten else 0)
