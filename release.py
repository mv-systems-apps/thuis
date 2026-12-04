#!/usr/bin/env python3
"""
Een release van thuis klaarzetten, in vaste volgorde, en na de push de zip maken.
Commit en push doet dit script nooit: dat blijft een losse stap.

    python3 release.py klaarzetten [--basis ../apps-basis] [--sw]
        1. scripthash bijwerken en de kerntests en check_app draaien (rood = stoppen, er is dan niets opgehoogd);
        2. het versiestempel in thuis.html zetten: de datum van vandaag in hex, met het volgende nummer van die dag
           (1352954-001, 1352954-002, …; een nieuwe dag begint bij 001);
        3. de cacheversie in sw-thuis.js ophogen en de scripthash opnieuw zetten (update_cache_version.py);
        4. check_app nog eens, met het nieuwe stempel; met --sw ook de zes service worker-tests
           (SW_START="python3 …" als ze via een eigen starter moeten);
        5. een samenvatting: oud en nieuw stempel, cacheversie, gewijzigde bestanden (git status).

    python3 release.py zip [--basis ../apps-basis] [--uit map]
        Na de push: de zip uit wat in git staat (maak_zips.py van apps-basis), hernoemd naar thuis-JJJJMMDD-UUMM.zip
        (Europe/Amsterdam). Weigert als er nog niet-gecommitte wijzigingen zijn of als de commit niet gepusht is.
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
    nieuw = volgend_stempel(oud, vandaag())
    stempel_zetten(nieuw)
    draai('cacheversie en scripthash', [sys.executable, str(HIER / 'update_cache_version.py')])
    check_app(basis)
    if a.sw:
        start = os.environ.get('SW_START', sys.executable).split()
        for t in sorted(HIER.glob('test-sw-*.py')):
            draai(t.name, start + [str(t)])
    print(f'\nKlaar om te committen: versie {oud} -> {nieuw}, cache thuis-v{cache_oud} -> thuis-v{cacheversie()}.')
    st = subprocess.run(['git', 'status', '--short'], cwd=HIER, capture_output=True, text=True).stdout.strip()
    print(st or '(git: niets gewijzigd)')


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


if __name__ == '__main__':
    p = argparse.ArgumentParser(description='thuis: release klaarzetten en zip maken')
    s = p.add_subparsers(dest='wat', required=True)
    k = s.add_parser('klaarzetten'); k.add_argument('--basis', default=str(HIER.parent / 'apps-basis')); k.add_argument('--sw', action='store_true')
    z = s.add_parser('zip'); z.add_argument('--basis', default=str(HIER.parent / 'apps-basis')); z.add_argument('--uit', default=str(HIER.parent / 'zips'))
    a = p.parse_args()
    klaarzetten(a) if a.wat == 'klaarzetten' else zip_maken(a)
