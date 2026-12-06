"""Testgegevens voor de Playwright-tests (test-opmaak.py, test-beeld.py): een functie die in de pagina draait."""

# Een kleine verzameling: winkel Plus met 15 afdelingen, wat artikelen, twee acties met een tag.
DATA = r"""() => {
  const m = leegModel(); const nu = tijdstipTekst(new Date());
  const afd = [['agf', 'Groente'], ['zui', 'Zuivel'], ['brd', 'Brood']];
  for (let i = 0; i < 12; i++) afd.push(['x' + String(i).padStart(2, '0'), 'Afdeling ' + i]);
  m.winkels.set('pls', { id: 'pls', naam: 'Plus', notitie: '', link: '', afdelingen: afd.map(([id, naam]) => ({ id, naam, extra: Object.create(null) })), extra: Object.create(null) });
  const A = (id, naam, af, op) => m.artikelen.set(id, { id, naam, soort: 'eenmalig', ligt: new Map([['pls', af]]), op: op ? nu : '', opdoor: '', aantal: '', notitie: id === 'a00' ? '#zuivel' : '', link: '', weg: '', gekocht: [], voor: new Map(), opvoor: '', extra: Object.create(null) });
  for (let i = 0; i < 20; i++) A('a' + String(i).padStart(2, '0'), 'Artikel ' + String(i).padStart(2, '0'), i < 10 ? 'zui' : 'agf', i % 2);
  model = leesBestand(schrijfBestand(m)).model; afgeleid(); gekoppeld = true;
  handelen([{ actie: 'nieuw', soort: 'actie', id: 'ac1', velden: { naam: 'Keuken', notitie: '#Ronnie' } }, { actie: 'nieuw', soort: 'actie', id: 'ac2', velden: { naam: 'Schilderen', notitie: '#Ronnie' } }]);
  toonScherm('artikelen');
}"""
