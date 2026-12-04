"""Vaste testdatum voor de Playwright-tests, gelijk aan test-klok.cjs (de DOM-tests): alsof het maandag 30 november
2026 10:00 is, de klok loopt vanaf daar door. TEST_DATUM=echt: de echte klok; TEST_DATUM=2027-01-04T10:00: een andere dag."""
import os, json

WAARDE = os.environ.get('TEST_DATUM', '2026-11-30T10:00:00')
JS = '' if WAARDE == 'echt' else '''(() => { const E = Date, delta = new E(%s).getTime() - E.now();
  if (isNaN(delta)) throw new Error('TEST_DATUM onleesbaar');
  class D extends E { constructor(...a) { if (a.length) super(...a); else super(E.now() + delta); } static now() { return E.now() + delta; } }
  globalThis.Date = D; })();''' % json.dumps(WAARDE)


def vaste_klok(browser):
    """Elke nieuwe context en pagina van deze browser krijgt de testklok, vóór het eerste script van de pagina."""
    if not JS:
        return browser
    nc, np = browser.new_context, browser.new_page

    async def new_context(**k):
        c = await nc(**k)
        await c.add_init_script(JS)
        return c

    async def new_page(**k):
        p = await np(**k)
        await p.add_init_script(JS)
        return p
    browser.new_context, browser.new_page = new_context, new_page
    return browser
