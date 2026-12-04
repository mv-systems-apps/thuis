/* Vaste testdatum: de tests draaien alsof het maandag 30 november 2026 10:00 is, zodat vaste datums in de tests niet
   verouderen. TEST_DATUM=echt: de echte klok. TEST_DATUM=2027-01-04T10:00: een andere dag (bijvoorbeeld na de
   jaarwisseling). Geldt voor Node zelf en (via klokVoorVenster) voor elk jsdom-venster.

   Twee soorten klok (KLOK):
   - virtueel (standaard): testtijd. Timers (setTimeout, setInterval, requestAnimationFrame) van de vensters en van de
     tests zelf staan in één planner; de tijd staat stil tot een test wacht (verder(ms)): dan schuift de klok op en
     lopen de timers die in die tijd zouden aflopen, in volgorde. Wat echt asynchroon is (IndexedDB, beloftes) krijgt
     tussen elke stap een aantal rondes van de echte lus. Zo wacht niemand echt, en hangt niets af van een drukke machine.
   - echt: de klok loopt vanaf de testdatum gewoon door, en wachten is echt wachten (de oude manier). */
'use strict';
const waarde = process.env.TEST_DATUM || '2026-11-30T10:00:00';
const VIRTUEEL = process.env.KLOK !== 'echt';
const Echt = Date, echteTimers = { setTimeout, clearTimeout, setInterval, clearInterval };
const basis = waarde === 'echt' ? Echt.now() : new Echt(waarde).getTime();
if (isNaN(basis)) throw new Error('TEST_DATUM onleesbaar: ' + waarde);
const delta = waarde === 'echt' ? 0 : basis - Echt.now();

/* ---- planner (alleen virtueel) ---- */
let virt = 0, volg = 0;
const taken = new Map();
const nu = () => basis + virt;
function plan(fn, ms, args, herhaal) {
  const id = ++volg, wacht = Math.max(0, Number(ms) || 0);
  taken.set(id, { id, op: virt + wacht, fn, args, herhaal: herhaal ? Math.max(1, wacht) : 0 });
  return id;
}
function weg(id) { taken.delete(typeof id === 'object' && id ? id.id : id); }
const RONDES = Number(process.env.KLOK_RONDES) || 60; // ruim: vanaf ongeveer 20 rondes is alles groen
async function spoel() { for (let i = 0; i < RONDES; i++) await new Promise((r) => setImmediate(r)); }
async function verder(ms) {
  const doel = virt + Math.max(0, Number(ms) || 0);
  await spoel();
  for (;;) {
    let t = null;
    for (const x of taken.values()) if (x.op <= doel && (!t || x.op < t.op || (x.op === t.op && x.id < t.id))) t = x;
    if (!t) break;
    virt = Math.max(virt, t.op);
    if (t.herhaal) t.op += t.herhaal; else taken.delete(t.id);
    try { if (typeof t.fn === 'function') t.fn(...t.args); } catch (e) { /* zoals een fout in een echte timer: de rest loopt door */ }
    await spoel();
  }
  virt = doel;
  await spoel();
}
const timers = VIRTUEEL ? {
  setTimeout: (fn, ms, ...a) => plan(fn, ms, a, false),
  clearTimeout: weg,
  setInterval: (fn, ms, ...a) => plan(fn, ms, a, true),
  clearInterval: weg
} : echteTimers;

function maak(Basis) {
  if (VIRTUEEL) {
    return class extends Basis {
      constructor(...a) { if (a.length) super(...a); else super(nu()); }
      static now() { return nu(); }
    };
  }
  if (!delta) return Basis;
  return class extends Basis {
    constructor(...a) { if (a.length) super(...a); else super(Echt.now() + delta); }
    static now() { return Echt.now() + delta; }
  };
}
global.Date = maak(Echt);
function klokVoorVenster(w) {
  w.Date = maak(w.Date);
  if (!VIRTUEEL) return;
  w.setTimeout = timers.setTimeout; w.clearTimeout = timers.clearTimeout;
  w.setInterval = timers.setInterval; w.clearInterval = timers.clearInterval;
  w.requestAnimationFrame = (fn) => plan(() => fn(virt), 16, [], false);
  w.cancelAnimationFrame = weg;
}
/* Wachten: virtueel de klok opschuiven, anders echt wachten. */
const slaap = VIRTUEEL ? verder : (ms) => new Promise((r) => echteTimers.setTimeout(r, ms));
module.exports = { klokVoorVenster, slaap, timers, VIRTUEEL };
