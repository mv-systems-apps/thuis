/* Vaste testdatum (30 nov, review): de tests draaien alsof het maandag 30 november 2026 10:00 is (de klok loopt
   vanaf daar gewoon door), zodat vaste datums in de tests niet verouderen.
   TEST_DATUM=echt: de echte klok. TEST_DATUM=2027-01-04T10:00: een andere dag (bijvoorbeeld na de jaarwisseling).
   Geldt voor Node zelf en (via klokVoorVenster) voor elk jsdom-venster. */
'use strict';
const waarde = process.env.TEST_DATUM || '2026-11-30T10:00:00';
const Echt = Date;
const delta = waarde === 'echt' ? 0 : new Echt(waarde).getTime() - Echt.now();
if (isNaN(delta)) throw new Error('TEST_DATUM onleesbaar: ' + waarde);
function maak(Basis) {
  if (!delta) return Basis;
  return class extends Basis {
    constructor(...a) { if (a.length) super(...a); else super(Echt.now() + delta); }
    static now() { return Echt.now() + delta; }
  };
}
global.Date = maak(Echt);
module.exports = { klokVoorVenster: (w) => { w.Date = maak(w.Date); } };
