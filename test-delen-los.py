"""Draait elk deel van de schermtests (thuis-dom.cjs) los, zes tegelijk. Faalt als een deel alleen faalt: dan leunt het
op wat ervoor draait, en zegt een mutatie die alleen dat deel draait niets.   NODE_PATH=... python3 test-delen-los.py"""
import os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

hier = os.path.dirname(os.path.abspath(__file__))
bron = open(os.path.join(hier, 'thuis-dom.cjs'), encoding='utf-8').read()
delen = [m.group(1).split(' ')[0] for m in re.finditer(r"^  if \(deel\('((?:[^'\\]|\\.)*)'", bron, re.M)]  # zoals de kerntest: ook met \' in de naam


def draai(deel):
    r = subprocess.run(['node', os.path.join(hier, 'thuis-dom.cjs')], env=dict(os.environ, DEEL=deel), capture_output=True, text=True, timeout=300)
    fout = [regel for regel in r.stdout.splitlines() if regel.startswith('FOUT ')]
    return deel, r.returncode, fout


slecht = 0
with ThreadPoolExecutor(max_workers=6) as pool:
    for deel, code, fout in pool.map(draai, delen):
        if code:
            slecht += 1
            print(f'{deel}: faalt los' + (' — ' + fout[0][6:120] if fout else ''))
print(f'{len(delen) - slecht} van {len(delen)} delen slagen los')
sys.exit(1 if slecht else 0)
