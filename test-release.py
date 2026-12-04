#!/usr/bin/env python3
"""Test van release.py, op een kopie van de map (de echte bestanden blijven ongemoeid).
    APPS_BASIS=<pad naar apps-basis> python3 test-release.py"""
import datetime, importlib.util, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

HIER = Path(__file__).resolve().parent
BASIS = os.environ.get('APPS_BASIS', str(HIER.parent / 'apps-basis'))
fouten = []
def check(naam, ok, info=''):
    print(('  ok   ' if ok else '  FOUT ') + naam + ('' if ok else f' — {info}'))
    if not ok: fouten.append(naam)

spec = importlib.util.spec_from_file_location('release', HIER / 'release.py'); R = importlib.util.module_from_spec(spec); spec.loader.exec_module(R)
d4 = datetime.date(2026, 12, 4)
check('stempel: nieuwe dag begint bij 001', R.volgend_stempel('1352953-003', d4) == '1352954-001', R.volgend_stempel('1352953-003', d4))
check('stempel: dezelfde dag het volgende nummer (hex)', R.volgend_stempel('1352954-009', d4) == '1352954-00A', R.volgend_stempel('1352954-009', d4))
check('stempel: na de jaarwisseling', R.volgend_stempel('1352954-001', datetime.date(2027, 1, 4)) == format(20270104, 'X') + '-001')

def kopie():
    m = Path(tempfile.mkdtemp(prefix='thuis-release-'))
    for f in HIER.iterdir():
        if f.is_file(): shutil.copy(f, m)
    return m

def lees(m):
    t = (m / 'thuis.html').read_text(encoding='utf-8')
    return re.search(r'Versie ([0-9A-F]{7}-[0-9A-F]{3})<', t).group(1), int(re.search(r'CACHE_VERSION = (\d+);', (m / 'sw-thuis.js').read_text()).group(1))

m = kopie(); voor = lees(m)
r = subprocess.run([sys.executable, str(m / 'release.py'), 'klaarzetten', '--basis', BASIS], capture_output=True, text=True)
na = lees(m)
check('klaarzetten: gelukt', r.returncode == 0, (r.stdout + r.stderr)[-600:])
check('klaarzetten: stempel van vandaag, cacheversie +1', na[0] == R.volgend_stempel(voor[0], R.vandaag()) and na[1] == voor[1] + 1, [voor, na])
k = subprocess.run(['node', str(m / 'thuis-tests.cjs')], env=dict(os.environ, APP=str(m / 'thuis.html')), capture_output=True, text=True)
check('klaarzetten: de scripthash klopt (kerntests groen op het resultaat)', k.returncode == 0, k.stdout[-300:])
shutil.rmtree(m)

m = kopie(); voor = lees(m)
t = (m / 'thuis.html').read_text(encoding='utf-8')
(m / 'thuis.html').write_text(t.replace("function aankopenOpDag(aankopen, namen, dag, behalve) {", "function aankopenOpDag(aankopen, namen, dag, behalve) { return [];", 1), encoding='utf-8')
r = subprocess.run([sys.executable, str(m / 'release.py'), 'klaarzetten', '--basis', BASIS], capture_output=True, text=True)
check('klaarzetten: een rode kerntest stopt, en stempel en cacheversie blijven staan', r.returncode != 0 and lees(m) == voor and 'Gestopt: kerntests' in r.stdout + r.stderr, [r.returncode, lees(m), voor])
shutil.rmtree(m)

print('\n' + ('GEEN FOUTEN' if not fouten else f'{len(fouten)} FOUT(EN): ' + ', '.join(fouten)))
sys.exit(1 if fouten else 0)
