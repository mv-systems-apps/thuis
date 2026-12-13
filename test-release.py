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

# check_app rood (na het ophogen): stempel en cacheversie terug, zodat een tweede poging niet nog eens ophoogt.
m = kopie(); voor = lees(m)
ix = m / 'index.html'
ix.write_text(ix.read_text(encoding='utf-8').replace("style-src 'self' 'unsafe-inline'", "style-src 'self'", 1), encoding='utf-8')
r = subprocess.run([sys.executable, str(m / 'release.py'), 'klaarzetten', '--basis', BASIS], capture_output=True, text=True)
check('klaarzetten: check_app rood: stempel en cacheversie weer zoals ze waren', r.returncode != 0 and lees(m) == voor and 'teruggezet' in r.stdout + r.stderr,
      [r.returncode, lees(m), voor, (r.stdout + r.stderr)[-300:]])
shutil.rmtree(m)

# nagaan: een gewijzigd of nieuw bestand dat niet klaarstaat, stopt de release. Eigen notities staan in
# .git/info/exclude en tellen daardoor niet mee; release.py kent zelf geen namen van notities.
m = kopie()
g = lambda *x: subprocess.run(['git', *x], cwd=m, capture_output=True, text=True)
g('init', '-q'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'begin')
nag = lambda: subprocess.run([sys.executable, str(m / 'release.py'), 'nagaan'], capture_output=True, text=True)
(m / 'manifest.json').write_text((m / 'manifest.json').read_text() + ' ', encoding='utf-8')
r1 = nag()
g('add', 'manifest.json'); (m / 'eigen.md').write_text('eigen', encoding='utf-8')
with open(m / '.git' / 'info' / 'exclude', 'a', encoding='utf-8') as f: f.write('\neigen.md\n')
r2 = nag()
(m / 'nieuw.txt').write_text('x', encoding='utf-8')
r3 = nag()
(m / 'nieuw.txt').unlink(); (m / 'suggesties.md').write_text('x', encoding='utf-8')
r4 = nag()
check('nagaan: niet klaargezet stopt; klaargezet en uitgesloten notities: goed; een nieuw bestand stopt, ook met de naam van een oude notitie',
      r1.returncode != 0 and 'manifest.json' in r1.stdout + r1.stderr and r2.returncode == 0 and r3.returncode != 0 and 'nieuw.txt' in r3.stdout + r3.stderr
      and r4.returncode != 0 and 'suggesties.md' in r4.stdout + r4.stderr,
      [r1.returncode, r2.returncode, r3.returncode, r4.returncode, (r1.stdout + r1.stderr)[-200:]])
shutil.rmtree(m)

# nagaan: staat Doen ernaast, dan de gedeelde code vergelijken (check_gedeeld.py van apps-basis): een waarschuwing, geen stop.
m = kopie()
g = lambda *x: subprocess.run(['git', *x], cwd=m, capture_output=True, text=True)
g('init', '-q'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'begin')
doen = m / 'doen-kopie.html'
nagD = lambda: subprocess.run([sys.executable, str(m / 'release.py'), 'nagaan', '--basis', BASIS, '--doen', str(doen)], capture_output=True, text=True)
ts = (m / 'thuis.html').read_text(encoding='utf-8')
doen.write_text(ts, encoding='utf-8'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'doen')
rG = nagD()
naam = re.search(r'^function (\w+)\(', ts, re.M).group(1)
gedeeld = (Path(BASIS) / 'gedeeld' / 'thuis-doen.txt').read_text(encoding='utf-8')
naam = next((x.strip() for x in gedeeld.splitlines() if x.strip() and not x.startswith('#')), naam)
doen.write_text(re.sub(r'^((?:async )?function ' + naam + r'\b[^\n]*\n)', r'\1  /* anders */\n', ts, count=1, flags=re.M), encoding='utf-8')
g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'anders')
rV = nagD()
check('nagaan met Doen ernaast: gelijk = melding "gelijk"; een gedeelde functie anders = LET OP met de naam, maar geen stop',
      rG.returncode == 0 and 'gelijk in' in rG.stdout and rV.returncode == 0 and 'LET OP' in rV.stdout and naam in rV.stdout,
      [rG.returncode, rV.returncode, (rG.stdout + rG.stderr)[-200:], (rV.stdout + rV.stderr)[-300:]])
shutil.rmtree(m)

# zip: na de push een tag met de versie op die commit, ook op de remote; een tweede keer verandert niets.
m = kopie(); bare = Path(tempfile.mkdtemp(prefix='thuis-remote-')); uitm = Path(tempfile.mkdtemp(prefix='thuis-zip-'))
g = lambda *x: subprocess.run(['git', *x], cwd=m, capture_output=True, text=True)
subprocess.run(['git', 'init', '-q', '--bare', str(bare)])
g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'begin')
g('remote', 'add', 'origin', str(bare)); g('push', '-q', 'origin', 'main')
zipr = lambda: subprocess.run([sys.executable, str(m / 'release.py'), 'zip', '--basis', BASIS, '--uit', str(uitm)], capture_output=True, text=True)
z1 = zipr(); z2 = zipr()
versie = lees(m)[0]
op_remote = subprocess.run(['git', 'ls-remote', '--tags', str(bare)], capture_output=True, text=True).stdout
check('zip: een tag met de versie op de gepushte commit, ook op de remote; een tweede keer gaat goed',
      z1.returncode == 0 and z2.returncode == 0 and ('refs/tags/' + versie) in op_remote and g('rev-parse', versie + '^{commit}').stdout.strip() == g('rev-parse', 'HEAD').stdout.strip(),
      [z1.returncode, z2.returncode, (z1.stdout + z1.stderr)[-300:], op_remote[:200]])
# Weigert de remote de tag (de proxy in de cloud): de zip en de lokale tag zijn er; een waarschuwing met de opdracht, geen fout.
haak = bare / 'hooks' / 'pre-receive'; haak.write_text('#!/bin/sh\nwhile read o n r; do case "$r" in refs/tags/*) exit 1;; esac; done\n')
haak.chmod(0o755)
(m / 'thuis.html').write_text((m / 'thuis.html').read_text(encoding='utf-8').replace('Versie ' + versie, 'Versie 1352956-0FF'), encoding='utf-8')
g('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qam', 'twee'); g('push', '-q', 'origin', 'main')
z3 = zipr()
check('zip: weigert de remote de tag, dan zip en lokale tag wel, een waarschuwing met "git push origin 1352956-0FF", exitcode 0',
      z3.returncode == 0 and 'LET OP' in z3.stdout and 'git push origin 1352956-0FF' in z3.stdout and 'Traceback' not in z3.stderr
      and g('rev-parse', '-q', '--verify', 'refs/tags/1352956-0FF').returncode == 0, [z3.returncode, (z3.stdout + z3.stderr)[-300:]])
shutil.rmtree(m); shutil.rmtree(bare); shutil.rmtree(uitm)

print('\n' + ('GEEN FOUTEN' if not fouten else f'{len(fouten)} FOUT(EN): ' + ', '.join(fouten)))
sys.exit(1 if fouten else 0)
