#!/usr/bin/env python3
"""
Een release van thuis klaarzetten, in vaste volgorde, en na de push de zip maken.
Commit en push doet dit script nooit: dat blijft een losse stap.

    python3 release.py klaarzetten [--basis ../apps-basis] [--sw]
        1. scripthash bijwerken, de kerntests en de kruistest met de vorige versie draaien (rood = stoppen, er is dan
           niets opgehoogd);
        2. het versiestempel in thuis.html zetten: de datum van vandaag in hex, met het volgende nummer van die dag
           (1352954-001, 1352954-002, …; een nieuwe dag begint bij 001);
        3. de cacheversie in sw-thuis.js ophogen en de scripthash opnieuw zetten (update_cache_version.py);
        4. check_app, met het nieuwe stempel (rood: stempel en cacheversie terug, niets opgehoogd); met --sw ook de
           service worker-tests (test-sw-*.py)
           (SW_START="python3 …" als ze via een eigen starter moeten);
        5. een samenvatting: oud en nieuw stempel, cacheversie, gewijzigde bestanden (git status).

    python3 release.py nagaan [--basis ../apps-basis] [--doen ../doen/doen.html]
        Na git add, vóór de commit: weigert als er een gewijzigd of nieuw bestand niet klaarstaat, zodat er niets
        vergeten wordt (zoals manifest.json). Eigen notities horen in .git/info/exclude; dan ziet git ze niet. Staat Doen
        ernaast, dan ook de code die Thuis en Doen delen vergelijken (check_gedeeld.py): een verschil is een waarschuwing.

    python3 release.py zip [--basis ../apps-basis] [--uit map]
        Na de push: de zip uit wat in git staat (maak_zips.py van apps-basis), hernoemd naar thuis-JJJJMMDD-UUMM.zip
        (Europe/Amsterdam), en een tag met de versie (bv. 1352955-00C) op die commit, ook op GitHub (weigert GitHub
        de tag, dan een waarschuwing met de opdracht). Weigert als er nog niet-gecommitte wijzigingen zijn of als de commit
        niet gepusht is.
"""
import argparse, datetime, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from zoneinfo import ZoneInfo

HIER = Path(__file__).resolve().parent
HTML = HIER / 'thuis.html'
SW = HIER / 'sw-thuis.js'
STEMPEL = re.compile(r'(<div class="stempel" id="app-version-stamp">Versie )([0-9A-F]{7})-([0-9A-F]{3})(</div>)')
TZ = ZoneInfo('Europe/Amsterdam')


def vandaag():
    return datetime.datetime.now(TZ).date()


def volgend_stempel(huidig, dag):
    """('1352953-003', 4 dec 2026) -> '1352954-001'; dezelfde dag -> het volgende nummer (hex)."""
    datum = format(int(dag.strftime('%Y%m%d')), 'X')
    oud_datum, oud_nr = huidig.split('-')
    nr = int(oud_nr, 16) + 1 if oud_datum == datum else 1
    if nr > 0xFFF:
        raise SystemExit('Meer dan 4095 versies op één dag?')
    return f'{datum}-{nr:03X}'


def stempel_lezen():
    m = STEMPEL.search(HTML.read_text(encoding='utf-8'))
    if not m:
        raise SystemExit('Geen versiestempel gevonden in thuis.html.')
    return f'{m.group(2)}-{m.group(3)}'


def stempel_zetten(nieuw):
    t = HTML.read_text(encoding='utf-8')
    d, n = nieuw.split('-')
    HTML.write_text(STEMPEL.sub(lambda m: m.group(1) + d + '-' + n + m.group(4), t, count=1), encoding='utf-8')


def cacheversie():
    m = re.search(r'const CACHE_VERSION = (\d+);', SW.read_text(encoding='utf-8'))
    return int(m.group(1)) if m else None


def draai(stap, opdracht, **k):
    print(f'· {stap}')
    r = subprocess.run(opdracht, cwd=HIER, capture_output=True, text=True, **k)
    uit = (r.stdout + r.stderr).strip().splitlines()
    if r.returncode:
        print('\n'.join(uit[-15:]))
        raise SystemExit(f'Gestopt: {stap} is niet gelukt (er is niets opgehoogd als dit vóór stap 2 was).')
    if uit:
        print('  ' + uit[-1])


def check_app(basis):
    draai('check_app', [sys.executable, str(basis / 'check_app.py'), str(HTML), '--basis', str(basis)])


def klaarzetten(a):
    basis = Path(a.basis).resolve()
    if not (basis / 'check_app.py').exists():
        raise SystemExit(f'check_app.py niet gevonden in {basis} (geef --basis).')
    oud, cache_oud = stempel_lezen(), cacheversie()
    draai('scripthash', [sys.executable, str(HIER / 'update_cache_version.py'), '--alleen-hash'])
    draai('kerntests', ['node', str(HIER / 'thuis-tests.cjs')], env=dict(os.environ, APP=str(HTML)))
    # De vorige versie (laatste tag) en deze lezen elkaars bestand (alleen als er een tag is).
    if subprocess.run(['git', 'describe', '--tags', '--abbrev=0', 'HEAD^'], cwd=HIER, capture_output=True).returncode == 0:
        draai('kruistest', ['node', str(HIER / 'test-kruis.cjs')])
    nieuw = volgend_stempel(oud, vandaag())
    # Mislukt stap 3 of 4, dan stempel en cacheversie terug: anders hoogt een tweede poging nog eens op (twee keer +1).
    html_was, sw_was = HTML.read_text(encoding='utf-8'), SW.read_text(encoding='utf-8')
    try:
        stempel_zetten(nieuw)
        draai('cacheversie en scripthash', [sys.executable, str(HIER / 'update_cache_version.py')])
        check_app(basis)
    except BaseException:
        HTML.write_text(html_was, encoding='utf-8'); SW.write_text(sw_was, encoding='utf-8')
        print('Stempel en cacheversie teruggezet (er is niets opgehoogd).', file=sys.stderr)
        raise
    if a.sw:
        start = os.environ.get('SW_START', sys.executable).split()
        for t in sorted(HIER.glob('test-sw-*.py')):
            draai(t.name, start + [str(t)])
    print(f'\nKlaar om te committen: versie {oud} -> {nieuw}, cache thuis-v{cache_oud} -> thuis-v{cacheversie()}.')
    st = subprocess.run(['git', 'status', '--short'], cwd=HIER, capture_output=True, text=True).stdout.strip()
    print(st or '(git: niets gewijzigd)')


def niet_klaar(map_=HIER):
    """De bestanden die gewijzigd of nieuw zijn maar niet klaarstaan voor de commit."""
    st = subprocess.run(['git', 'status', '--porcelain'], cwd=map_, capture_output=True, text=True).stdout.splitlines()
    uit = []
    for r in st:
        werk, naam = r[1], r[3:].strip().strip('"')
        if (r.startswith('??') or werk != ' ') and not naam.startswith('__pycache__'):
            uit.append(naam)
    return uit


def nagaan(a):
    mis = niet_klaar()
    if mis:
        raise SystemExit('Niet klaargezet voor de commit (git add vergeten?): ' + ', '.join(mis))
    print('Alles klaargezet.')
    gedeeld_nagaan(a)


def gedeeld_nagaan(a):
    """Staat Doen ernaast: de code die Thuis en Doen delen vergelijken (check_gedeeld.py van apps-basis). Een verschil
    is een waarschuwing, geen stop: in beide aanpassen, of bewust verschil (de naam uit de lijst halen)."""
    basis, doen = Path(a.basis).resolve(), Path(a.doen).resolve()
    if not (basis / 'check_gedeeld.py').exists() or not doen.exists():
        print('Gedeelde code met Doen: niet vergeleken (geen ' + ('check_gedeeld.py' if doen.exists() else str(doen)) + ').')
        return
    subprocess.run([sys.executable, str(basis / 'check_gedeeld.py'), str(HTML), str(doen)])


def zip_maken(a):
    basis = Path(a.basis).resolve()
    git = lambda *x: subprocess.run(['git', *x], cwd=HIER, capture_output=True, text=True).stdout.strip()
    if git('status', '--porcelain', '--untracked-files=no'):
        raise SystemExit('Er zijn nog niet-gecommitte wijzigingen: eerst committen en pushen.')
    op_github = subprocess.run(['git', 'ls-remote', 'origin', 'refs/heads/main'], cwd=HIER, capture_output=True, text=True).stdout.split()
    if not op_github or op_github[0] != git('rev-parse', 'HEAD'):
        raise SystemExit('De laatste commit staat (nog) niet op GitHub: eerst pushen.')
    uit = Path(a.uit).resolve(); uit.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as bron, tempfile.TemporaryDirectory() as tijdelijk:
        os.symlink(HIER, Path(bron) / 'thuis')
        draai('maak_zips', [sys.executable, str(basis / 'maak_zips.py'), '--clones', bron, '--uit', tijdelijk])
        zips = list(Path(tijdelijk).glob('thuis*.zip'))
        if len(zips) != 1:
            raise SystemExit(f'Verwacht één zip van thuis, gevonden: {[z.name for z in zips]}')
        doel = uit / f"thuis-{datetime.datetime.now(TZ).strftime('%Y%m%d-%H%M')}.zip"
        shutil.move(str(zips[0]), doel)
    print(f'Zip: {doel}')
    # Een tag met de versie op deze commit (ook op GitHub), zodat elke zip bij één commit hoort. Bestaat hij al op een
    # andere commit, dan stoppen (nooit verplaatsen).
    versie = stempel_lezen()
    al = git('rev-parse', '-q', '--verify', 'refs/tags/' + versie + '^{commit}')
    if al and al != git('rev-parse', 'HEAD'):
        raise SystemExit(f'Tag {versie} bestaat al op een andere commit ({al[:7]}).')
    if not al:
        subprocess.run(['git', 'tag', versie], cwd=HIER, check=True)
    # Weigert de remote de tag (de proxy in de cloud laat geen tags door), dan is de release toch klaar: waarschuwen.
    if subprocess.run(['git', 'push', 'origin', 'refs/tags/' + versie], cwd=HIER, capture_output=True).returncode:
        print(f'LET OP: tag {versie} staat alleen hier; de remote weigerde hem. Zelf pushen: git push origin {versie}')
        return
    print(f'Tag: {versie}')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='thuis: release klaarzetten en zip maken')
    s = p.add_subparsers(dest='wat', required=True)
    k = s.add_parser('klaarzetten'); k.add_argument('--basis', default=str(HIER.parent / 'apps-basis')); k.add_argument('--sw', action='store_true')
    n = s.add_parser('nagaan'); n.add_argument('--basis', default=str(HIER.parent / 'apps-basis'))
    n.add_argument('--doen', default=str(HIER.parent / 'doen' / 'doen.html'))
    z = s.add_parser('zip'); z.add_argument('--basis', default=str(HIER.parent / 'apps-basis')); z.add_argument('--uit', default=str(HIER.parent / 'zips'))
    a = p.parse_args()
    {'klaarzetten': klaarzetten, 'nagaan': nagaan, 'zip': zip_maken}[a.wat](a)
