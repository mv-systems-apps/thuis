"""Service worker: de inhoud van een verplicht bestand komt traag of loopt vast (review 13-12-2026).
Een eigen server stuurt de kop van thuis.html meteen en de inhoud in stukken.
- Traag maar levend (een stuk per 2 s, 16 s in totaal): de installatie slaagt.
- Vastgelopen (na het eerste stuk niets meer): de installatie houdt binnen ruim 10 s op,
  in plaats van eeuwig te blijven hangen (dan doet registration.update() niets meer).

  python3 test-sw-trage-inhoud.py            (vanuit de map van de app)
  APP=<map> python3 test-sw-trage-inhoud.py  (een andere versie van de app)
"""
import asyncio, http.server, threading, functools, os, re, sys, time
from playwright.async_api import async_playwright

MAP = os.environ.get('APP') or os.path.dirname(os.path.abspath(__file__))
if os.path.basename(MAP) == 'tests': MAP = os.path.dirname(MAP)
SW = next(f for f in os.listdir(MAP) if re.fullmatch(r'sw-[\w-]+\.js', f))
APP = next(f for f in os.listdir(MAP) if re.fullmatch(r'(?!index)[\w-]+\.html', f))
STAND = {'vast': False}

fouten = []
def check(naam, echt, verwacht):
    ok = echt == verwacht
    print(f"  {'ok  ' if ok else 'FOUT'} {naam}: {echt!r}" + ('' if ok else f" — verwacht {verwacht!r}"))
    if not ok: fouten.append(naam)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self): self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def do_GET(self):
        if self.path.split('?')[0].endswith('/' + APP) and 'sw=' not in self.path:
            inhoud = open(os.path.join(MAP, APP), 'rb').read()
            self.send_response(200); self.send_header('Content-Type', 'text/html'); self.send_header('Content-Length', str(len(inhoud))); self.end_headers()
            stuk = len(inhoud) // 8 + 1
            try:
                for i in range(0, len(inhoud), stuk):
                    self.wfile.write(inhoud[i:i + stuk]); self.wfile.flush()
                    if STAND['vast']: time.sleep(60); return
                    time.sleep(2)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        return super().do_GET()
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=MAP)); srv.daemon_threads = True
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASIS = f'http://127.0.0.1:{srv.server_address[1]}/'
INSTALLEER = """async (sw) => { const t0 = Date.now(); const reg = await navigator.serviceWorker.register(sw);
  const w = reg.installing || reg.waiting || reg.active;
  await new Promise(ok => { if (w.state !== 'installing') return ok(); w.addEventListener('statechange', () => { if (w.state !== 'installing') ok(); }); });
  return [w.state, Date.now() - t0]; }"""

async def poging(p, vast):
    STAND['vast'] = vast
    b = await p.chromium.launch(); pg = await b.new_page()
    await pg.goto(BASIS + 'manifest.json')
    try:
        r = await asyncio.wait_for(pg.evaluate(INSTALLEER, SW), 45)
    except asyncio.TimeoutError:
        r = ['nog bezig na 45 s', 45000]
    await b.close()
    return r

async def main():
    async with async_playwright() as p:
        r = await poging(p, False)
        check(f'trage maar levende inhoud (16 s): de installatie slaagt (duurde {r[1]} ms)', r[0] in ('installed', 'activating', 'activated'), True)
        r = await poging(p, True)
        check(f'vastgelopen inhoud: de installatie houdt op binnen 15 s (duurde {r[1]} ms)', r[0] == 'redundant' and r[1] < 15000, True)
    srv.shutdown()
    print("\n" + ("GEEN FOUTEN" if not fouten else f"{len(fouten)} FOUT(EN): " + ', '.join(fouten)))
    sys.exit(1 if fouten else 0)

asyncio.run(main())
