/* Veldheer — spelregels, simulatie en computertegenstanders (fase 3: ook online).
   Bevat geen DOM of Three.js, zodat dit ook headless (node) getest kan worden.
   De simulatie is deterministisch: met dezelfde begintoestand en dezelfde opdrachten
   op dezelfde ticks komt elke telefoon op exact dezelfde wereld uit. */
(function (root) {
'use strict';

const VERSION = 3;
const GAME_LEN = 3600;             // elk potje duurt 3600 "spelseconden"
const RES = ['w', 'c', 'i', 'g'];
const RES_NAME = { w: 'Hout', c: 'Klei', i: 'IJzer', g: 'Graan' };

const SPEEDS = {
  blitz:   { name: 'Blitz',   minutes: 20,    pause: true,  desc: '± 20 minuten · vliegende start', assist: { start: 'vol', queue: 4, steward: true, autoQuest: true, repeat: true } },
  normaal: { name: 'Normaal', minutes: 60,    pause: true,  desc: '± 1 uur · snelle start', assist: { start: 'licht', queue: 3, steward: true, autoQuest: true, repeat: true } },
  lang:    { name: 'Lang',    minutes: 4320,  pause: false, desc: '± 3 dagen', assist: {} },
  episch:  { name: 'Episch',  minutes: 14400, pause: false, desc: '± 10 dagen', assist: {} },
};
const DIFFS = {
  makkelijk: { name: 'Makkelijk', bonus: 0.85, noise: 0.35, ratio: 1.05, protect: 720, chiefs: false, atk: [240, 420], mil: 0.75, start: 0, camp: 0.15, campRatio: 0.95, expand: 1, wonder: false },
  normaal:   { name: 'Normaal',   bonus: 1.05, noise: 0.15, ratio: 1.25, protect: 480, chiefs: true,  atk: [150, 280], mil: 1.0,  start: 0, camp: 0.3,  campRatio: 0.8,  expand: 2, wonder: true },
  moeilijk:  { name: 'Moeilijk',  bonus: 1.3,  noise: 0.05, ratio: 1.35, protect: 330, chiefs: true,  atk: [100, 190], mil: 1.2,  start: 1, camp: 0.45, campRatio: 0.7,  expand: 3, wonder: true },
};
const PERS = {
  krijger:    { name: 'Krijger',    eco: 0.9,  mil: 0.85, off: 0.7, wall: 0.7, atk: 0.75, hate: 1.2, base: -20 },
  verdediger: { name: 'Verdediger', eco: 1.0,  mil: 0.6,  off: 0.3, wall: 1.4, atk: 1.4,  hate: 0.6, base: 10 },
  bouwer:     { name: 'Bouwer',     eco: 1.2,  mil: 0.45, off: 0.5, wall: 1.0, atk: 1.2,  hate: 0.8, base: 20 },
};

/* ---------- volken ---------- */
const TRIBES = {
  kroon: { name: 'Kroonlanders', short: 'Kroon', wall: 0.06, hide: 1, raid: 1,
    desc: 'Gedisciplineerde legioenen en de sterkste muren. Evenwichtig en vergevingsgezind: een goede eerste keuze.',
    perks: ['Muur geeft +6% per niveau', 'Sterke ridders'],
    units: { def: 'piek', off: 'legioen', spy: 'verspieder', cav: 'ridder', ram: 'k_ram', chief: 'gouverneur' } },
  noord: { name: 'Noordmannen', short: 'Noord', wall: 0.035, hide: 1, raid: 0.66,
    desc: 'Goedkope, felle aanvallers die veel buit meesjouwen. Hun verdediging is zwakker.',
    perks: ['Plunderaars negeren 1/3 van een schuilplaats', 'Goedkope rammen', 'Muur geeft maar +3,5% per niveau'],
    units: { def: 'schild', off: 'knots', spy: 'speurder', cav: 'bijl', ram: 'n_ram', chief: 'hoofdman' } },
  woud: { name: 'Woudvolk', short: 'Woud', wall: 0.045, hide: 2, raid: 1,
    desc: 'Snelle ruiters en taaie verdedigers. Verstoppen hun voorraad slim.',
    perks: ['Schuilplaats verbergt het dubbele', 'De snelste ruiters en padvinders'],
    units: { def: 'speer', off: 'zwaard', spy: 'verkenner', cav: 'ruiter', ram: 'ram', chief: 'edele' } },
};
const TRIBE_KEYS = Object.keys(TRIBES);

const FIELD_TYPES = ['w', 'w', 'w', 'c', 'c', 'c', 'i', 'i', 'i', 'g', 'g', 'g'];
const FIELD = {
  w: { name: 'Houthakker', cost: { w: 20, c: 45, i: 30, g: 25 } },
  c: { name: 'Leemgroeve', cost: { w: 40, c: 20, i: 40, g: 20 } },
  i: { name: 'IJzermijn',  cost: { w: 45, c: 40, i: 15, g: 20 } },
  g: { name: 'Graanakker', cost: { w: 40, c: 45, i: 35, g: 0 } },
};
const FIELD_MAX = 10;
const FIELD_PROD = [30, 55, 85, 120, 165, 220, 290, 375, 480, 610, 770]; // per spelminuut per veld

const BLD = {
  hoofdgebouw: { name: 'Hoofdgebouw', max: 20, cost: { w: 70, c: 40, i: 60, g: 20 }, time: 30, req: {}, fixed: true,
    desc: 'Het hart van je dorp. Elk niveau verkort alle bouwtijden. Op niveau 5, 10 en 15 kun je een extra oase innemen.' },
  muur: { name: 'Muur', max: 20, cost: { w: 70, c: 90, i: 170, g: 70 }, time: 30, req: {}, fixed: true,
    desc: 'Geeft verdedigers een bonus en extra basisverdediging. Stormrammen slopen hem.' },
  opslag: { name: 'Opslagplaats', max: 20, cost: { w: 130, c: 160, i: 90, g: 40 }, time: 25, req: { hoofdgebouw: 1 },
    desc: 'Vergroot de opslag van hout, klei en ijzer.' },
  graanschuur: { name: 'Graanschuur', max: 20, cost: { w: 80, c: 100, i: 70, g: 20 }, time: 22, req: { hoofdgebouw: 1 },
    desc: 'Vergroot de opslag van graan.' },
  kazerne: { name: 'Kazerne', max: 20, cost: { w: 210, c: 140, i: 260, g: 120 }, time: 40, req: { hoofdgebouw: 3 },
    desc: 'Train voetvolk. Elk niveau traint sneller.' },
  smederij: { name: 'Smederij', max: 10, cost: { w: 180, c: 250, i: 500, g: 160 }, time: 45, req: { hoofdgebouw: 3, kazerne: 1 },
    desc: 'Betere wapens: +2% aanval en verdediging per niveau voor troepen uit dit dorp.' },
  stal: { name: 'Stal', max: 20, cost: { w: 260, c: 140, i: 220, g: 100 }, time: 50, req: { kazerne: 3, smederij: 1 },
    desc: 'Train verkenners en ruiters. Elk niveau traint sneller.' },
  werkplaats: { name: 'Werkplaats', max: 10, cost: { w: 460, c: 510, i: 600, g: 320 }, time: 70, req: { hoofdgebouw: 5, stal: 1 },
    desc: 'Bouw stormrammen. Ze slopen eerst de muur en daarna het wereldwonder.' },
  schuilplaats: { name: 'Schuilplaats', max: 10, cost: { w: 40, c: 50, i: 30, g: 10 }, time: 15, req: {},
    desc: 'Verbergt een deel van je grondstoffen voor plunderaars.' },
  raadhuis: { name: 'Raadhuis', max: 10, cost: { w: 580, c: 460, i: 350, g: 180 }, time: 80, req: { hoofdgebouw: 5, opslag: 3 },
    desc: 'Train kolonisten om nieuwe dorpen te stichten en edelen om dorpen te veroveren. Op niveau 3, 6 en 9 krijg je plek voor een extra dorp.' },
  wonder: { name: 'Wereldwonder', max: 20, cost: { w: 250, c: 250, i: 250, g: 250 }, k: 1.09, time: 25, tk: 1.06, req: { hoofdgebouw: 10 }, fixed: true, special: true,
    desc: 'Wie het wonder als eerste naar niveau 20 brengt, wint het spel. Alleen in je hoofddorp, zodra de bouwplannen gevonden zijn.' },
};
const SLOT_TYPES = ['opslag', 'graanschuur', 'kazerne', 'smederij', 'stal', 'werkplaats', 'schuilplaats', 'raadhuis'];
const TRAIN_BLD = ['kazerne', 'stal', 'werkplaats', 'raadhuis'];
const ROLE_BLD = { def: 'kazerne', off: 'kazerne', spy: 'stal', cav: 'stal', ram: 'werkplaats', chief: 'raadhuis', settler: 'raadhuis' };

const U = (o) => Object.assign({ carry: 0, up: 1, hidden: false }, o, { bld: o.bld || ROLE_BLD[o.role] });
const UNITS = {
  // Woudvolk (de oorspronkelijke eenheden, ook voor oude opslagbestanden)
  speer: U({ tribe: 'woud', role: 'def', name: 'Speerdrager', att: 12, di: 40, dc: 50, spd: 7, carry: 40, cost: { w: 95, c: 75, i: 40, g: 40 }, time: 9, req: { kazerne: 1 }, desc: 'Goedkope verdediger, sterk tegen ruiters.' }),
  zwaard: U({ tribe: 'woud', role: 'off', name: 'Zwaardvechter', att: 40, di: 30, dc: 25, spd: 6, carry: 50, cost: { w: 120, c: 100, i: 150, g: 30 }, time: 12, req: { kazerne: 3, smederij: 1 }, desc: 'Aanvallend voetvolk.' }),
  verkenner: U({ tribe: 'woud', role: 'spy', name: 'Padvinder', att: 0, di: 10, dc: 10, spd: 22, cost: { w: 100, c: 80, i: 40, g: 40 }, time: 8, req: { stal: 1 }, cav: true, desc: 'Razendsnelle spion: bekijkt troepen, grondstoffen en muur.' }),
  ruiter: U({ tribe: 'woud', role: 'cav', name: 'Woudruiter', att: 110, di: 45, dc: 40, spd: 17, carry: 75, up: 3, cost: { w: 350, c: 300, i: 280, g: 80 }, time: 18, req: { stal: 3 }, cav: true, desc: 'De snelste ruiter, ook bruikbaar als verdediger.' }),
  ram: U({ tribe: 'woud', role: 'ram', name: 'Stormram', att: 60, di: 30, dc: 60, spd: 4, up: 3, cost: { w: 900, c: 360, i: 500, g: 70 }, time: 30, req: { werkplaats: 1 }, desc: 'Sloopt muurniveaus bij een gewonnen aanval.' }),
  edele: U({ tribe: 'woud', role: 'chief', name: 'Druïde', att: 40, di: 60, dc: 40, spd: 5, up: 5, cost: { w: 3000, c: 2600, i: 3000, g: 2200 }, time: 90, req: { raadhuis: 5 }, desc: 'Verlaagt de loyaliteit van een dorp met 20–30 bij een gewonnen aanval. Op 0 is het dorp van jou.' }),
  // Kroonlanders
  piek: U({ tribe: 'kroon', role: 'def', name: 'Piekenier', att: 15, di: 42, dc: 52, spd: 6, carry: 30, cost: { w: 100, c: 90, i: 60, g: 40 }, time: 10, req: { kazerne: 1 }, desc: 'Stevige verdediger met een lange piek.' }),
  legioen: U({ tribe: 'kroon', role: 'off', name: 'Legioensoldaat', att: 50, di: 35, dc: 25, spd: 5, carry: 45, cost: { w: 150, c: 140, i: 180, g: 40 }, time: 14, req: { kazerne: 3, smederij: 1 }, desc: 'Gedisciplineerd voetvolk dat goed aanvalt en redelijk verdedigt.' }),
  verspieder: U({ tribe: 'kroon', role: 'spy', name: 'Verspieder', att: 0, di: 12, dc: 12, spd: 16, cost: { w: 100, c: 80, i: 50, g: 40 }, time: 8, req: { stal: 1 }, cav: true, desc: 'Bespioneert troepen, grondstoffen en muur.' }),
  ridder: U({ tribe: 'kroon', role: 'cav', name: 'Ridder', att: 150, di: 55, dc: 40, spd: 11, carry: 80, up: 4, cost: { w: 500, c: 380, i: 450, g: 110 }, time: 24, req: { stal: 3 }, cav: true, desc: 'Zwaar gepantserde ruiter met enorme aanvalskracht.' }),
  k_ram: U({ tribe: 'kroon', role: 'ram', name: 'Stormram', att: 60, di: 30, dc: 60, spd: 4, up: 3, cost: { w: 900, c: 360, i: 500, g: 70 }, time: 30, req: { werkplaats: 1 }, desc: 'Sloopt muurniveaus bij een gewonnen aanval.' }),
  gouverneur: U({ tribe: 'kroon', role: 'chief', name: 'Gouverneur', att: 50, di: 55, dc: 45, spd: 4, up: 5, cost: { w: 3000, c: 2600, i: 3000, g: 2200 }, time: 90, req: { raadhuis: 5 }, desc: 'Verlaagt de loyaliteit van een dorp met 20–30 bij een gewonnen aanval.' }),
  // Noordmannen
  knots: U({ tribe: 'noord', role: 'off', name: 'Knotsdrager', att: 40, di: 18, dc: 8, spd: 7, carry: 60, cost: { w: 80, c: 60, i: 70, g: 40 }, time: 8, req: { kazerne: 1 }, desc: 'Spotgoedkope plunderaar, vanaf het begin beschikbaar.' }),
  schild: U({ tribe: 'noord', role: 'def', name: 'Schilddrager', att: 12, di: 36, dc: 52, spd: 6, carry: 35, cost: { w: 110, c: 100, i: 60, g: 40 }, time: 10, req: { kazerne: 3, smederij: 1 }, desc: 'Verdediger met een groot rond schild.' }),
  speurder: U({ tribe: 'noord', role: 'spy', name: 'Speurder', att: 0, di: 10, dc: 10, spd: 18, cost: { w: 100, c: 80, i: 40, g: 40 }, time: 8, req: { stal: 1 }, cav: true, desc: 'Bespioneert troepen, grondstoffen en muur.' }),
  bijl: U({ tribe: 'noord', role: 'cav', name: 'Bijlruiter', att: 135, di: 35, dc: 45, spd: 11, carry: 110, up: 3, cost: { w: 420, c: 300, i: 380, g: 90 }, time: 21, req: { stal: 3 }, cav: true, desc: 'Woeste ruiter die de meeste buit meeneemt.' }),
  n_ram: U({ tribe: 'noord', role: 'ram', name: 'Stormram', att: 60, di: 30, dc: 60, spd: 4, up: 3, cost: { w: 700, c: 300, i: 400, g: 70 }, time: 26, req: { werkplaats: 1 }, desc: 'Goedkoper dan bij andere volken.' }),
  hoofdman: U({ tribe: 'noord', role: 'chief', name: 'Hoofdman', att: 45, di: 50, dc: 40, spd: 5, up: 5, cost: { w: 3000, c: 2600, i: 3000, g: 2200 }, time: 90, req: { raadhuis: 5 }, desc: 'Verlaagt de loyaliteit van een dorp met 20–30 bij een gewonnen aanval.' }),
  // voor iedereen
  kolonist: U({ tribe: 'all', role: 'settler', name: 'Kolonist', att: 0, di: 20, dc: 20, spd: 5, cost: { w: 750, c: 800, i: 700, g: 750 }, time: 45, req: { raadhuis: 1 }, desc: 'Drie kolonisten stichten samen een nieuw dorp op grasland.' }),
  // neutraal
  rover: U({ tribe: 'wild', role: 'wild', name: 'Rover', att: 20, di: 5, dc: 5, spd: 6, up: 0, pts: 0.3, cost: { w: 0, c: 0, i: 0, g: 0 }, time: 0, req: {}, hidden: true }),
  rat: U({ tribe: 'wild', role: 'wild', name: 'Rat', att: 10, di: 25, dc: 20, spd: 6, up: 0, pts: 0.5, cost: { w: 0, c: 0, i: 0, g: 0 }, time: 0, req: {}, hidden: true }),
  zwijn: U({ tribe: 'wild', role: 'wild', name: 'Wild zwijn', att: 45, di: 60, dc: 40, spd: 6, up: 0, pts: 1, cost: { w: 0, c: 0, i: 0, g: 0 }, time: 0, req: {}, hidden: true }),
  wolf: U({ tribe: 'wild', role: 'wild', name: 'Wolf', att: 60, di: 45, dc: 60, spd: 6, up: 0, pts: 1.5, cost: { w: 0, c: 0, i: 0, g: 0 }, time: 0, req: {}, hidden: true }),
  beer: U({ tribe: 'wild', role: 'wild', name: 'Beer', att: 110, di: 140, dc: 110, spd: 6, up: 0, pts: 3, cost: { w: 0, c: 0, i: 0, g: 0 }, time: 0, req: {}, hidden: true }),
};
const UNIT_KEYS = Object.keys(UNITS).filter(k => !UNITS[k].hidden);
const CAMP = { 1: { rovers: 10, res: 600 }, 2: { rovers: 25, res: 1400 }, 3: { rovers: 60, res: 3000 } };
const OASIS = { 1: { animals: { rat: 8, zwijn: 3 }, res: 500 }, 2: { animals: { zwijn: 8, wolf: 6 }, res: 900 }, 3: { animals: { wolf: 10, beer: 6 }, res: 1500 } };
const OASIS_BONUS = [{ g: 0.25 }, { w: 0.25 }, { c: 0.25 }, { i: 0.25 }, { g: 0.5 }]; // per terreintype

const PC_NAMES = ['Graaf Aldric', 'Vrouwe Isolde', 'Hertog Bram', 'Jonker Wolter', 'Gravin Machteld', 'Baron Roderik'];
const PC_VILL = ['Ravenburcht', 'Wolfskuil', 'Zilverdal', 'Hoogmoor', 'Kraaiennest', 'Valkenrode'];
const NEW_NAMES = ['Beekdal', 'Molenhoek', 'Lindewoud', 'Valkenhorst', 'Duinrode', 'Hazelaar', 'Ruwmoor', 'Steenwijk', 'Varenhof', 'IJzerdal', 'Wilgenoord', 'Rotsheuvel', 'Zwartwater', 'Hoogveld', 'Eikendaal', 'Grauwkamp', 'Kriekenburg', 'Distelrode'];
const COLORS = ['#2f6fdb', '#d94a3d', '#e08a1e', '#8a4fd1', '#159b8f', '#c2408a', '#6b5a3a', '#7d9a1e'];
const MAX_PLAYERS = 8;
const TERRAIN = ['Grasland', 'Bos', 'Heuvels', 'Bergen', 'Meer'];
const REL = { oorlog: 'Oorlog', neutraal: 'Neutraal', vrede: 'Vrede', bond: 'Bondgenoot' };

/* ---------- formules ---------- */
const r5 = x => Math.round(x / 5) * 5;
// Math.pow en Math.hypot mogen per browser in de laatste decimaal verschillen; dit niet (alleen * en sqrt).
function pw(b, e) { let r = 1; for (let i = 0; i < e; i++) r *= b; return r; }
function p15(x) { return x * Math.sqrt(x); }
function scaleCost(base, k, lvl) { const o = {}; for (const r of RES) o[r] = r5(base[r] * pw(k, lvl - 1)); return o; }
function hgFactor(v) { return pw(0.955, Math.max(0, (v.b.hoofdgebouw || 1) - 1)); }
function fieldCost(idx, lvl) { return scaleCost(FIELD[FIELD_TYPES[idx]].cost, 1.4, lvl); }
function fieldTime(v, lvl) { return 10 * pw(1.4, lvl - 1) * hgFactor(v); }
function bldCost(type, lvl) { return scaleCost(BLD[type].cost, BLD[type].k || 1.3, lvl); }
function bldTime(v, type, lvl) { return BLD[type].time * pw(BLD[type].tk || 1.3, lvl - 1) * hgFactor(v); }
function capAt(l) { return l ? Math.round(1500 * pw(1.3, l - 1) / 100) * 100 : 1200; }
function capRes(v) { return capAt(v.b.opslag || 0); }
function capCrop(v) { return capAt(v.b.graanschuur || 0); }
function capOf(v, r) { return r === 'g' ? capCrop(v) : capRes(v); }
function hideAt(l) { return l ? Math.round(150 * pw(1.3, l - 1)) : 0; }
function smith(v) { return 1 + 0.02 * (v.b.smederij || 0); }
function trainFactor(v, b) { return pw(0.92, Math.max(0, (v.b[b] || 1) - 1)); }
function loyaltyRegen(v) { return 1 + 0.5 * (v.b.raadhuis || 0); } // per spelminuut
function rate(speed) { return GAME_LEN / (SPEEDS[speed].minutes * 60); }
function dist(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }
function isHumanV(S, v) { return isHuman(S, v.owner); }
function isHuman(S, pid) { const p = pid >= 0 ? S.players[pid] : null; return !!(p && p.human); }
function humans(S) { return S.players.filter(p => p.human); }
function tribeOf(S, v) { const p = v && v.owner >= 0 ? S.players[v.owner] : null; return p ? p.tribe : null; }
function wallPct(S, v) { const t = tribeOf(S, v); return t ? TRIBES[t].wall : 0.05; }
function wallMult(l, pct) { return 1 + (pct == null ? 0.05 : pct) * l; }
function hideAmt(S, v, attackerTribe) {
  const t = tribeOf(S, v);
  let h = hideAt(v.b.schuilplaats || 0) * (t ? TRIBES[t].hide : 1);
  if (attackerTribe) h *= TRIBES[attackerTribe].raid;
  return Math.round(h);
}
function oasisSlots(v) { const h = v.b.hoofdgebouw || 0; return (h >= 5) + (h >= 10) + (h >= 15); }
function roleUnit(tribe, role) { return role === 'settler' ? 'kolonist' : TRIBES[tribe] ? TRIBES[tribe].units[role] : null; }
function unitsOf(tribe) { return UNIT_KEYS.filter(k => UNITS[k].tribe === tribe || UNITS[k].tribe === 'all'); }

function rnd(S) {
  let t = (S.seed = (S.seed + 0x6D2B79F5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function missingReq(v, req) {
  const out = [];
  for (const k in req) if ((v.b[k] || 0) < req[k]) out.push({ k, lvl: req[k], name: BLD[k].name });
  return out;
}
function afford(v, cost, n = 1) { return RES.every(r => v.res[r] >= cost[r] * n - 1e-6); }
function pay(v, cost, n = 1) { for (const r of RES) v.res[r] = Math.max(0, v.res[r] - cost[r] * n); }
function maxAfford(v, cost) {
  let n = Infinity;
  for (const r of RES) if (cost[r] > 0) n = Math.min(n, Math.floor(v.res[r] / cost[r] + 1e-9));
  return n === Infinity ? 0 : n;
}
function addRes(v, amt) { for (const r of RES) v.res[r] = Math.min(capOf(v, r), v.res[r] + (amt[r] || 0)); }
function emptyTrain() { return { kazerne: [], stal: [], werkplaats: [], raadhuis: [] }; }
// meldingen per menselijke speler; elk heeft een oplopend id zodat de interface niets dubbel toont
function note(S, pid, text, kind, extra) {
  if (!isHuman(S, pid)) return;
  const L = S.ev[pid] || (S.ev[pid] = []);
  L.push(Object.assign({ id: ++S.evId, text, kind: kind || 'info', t: S.t }, extra || {}));
  if (L.length > 120) L.splice(0, L.length - 120);
}
function noteAll(S, text, kind, extra, except) { for (const p of S.players) if (p.human && p.id !== except) note(S, p.id, text, kind, extra); }
function ownVillages(S, pid) { return S.villages.filter(v => v.kind === 'dorp' && v.owner === pid); }
function entityAt(S, x, y) { return S.villages.find(v => v.x === x && v.y === y) || null; }

/* ---------- nieuw spel ---------- */
function newGame(o) {
  const S = {
    v: VERSION, t: 0, tick: 0, speed: o.speed, diff: o.diff, seed: (o.seed != null ? o.seed : (Date.now() & 0x7fffffff)) | 0,
    nextId: 1, players: [], villages: [], moves: [], reports: [], ev: {}, evId: 0, rel: {}, wonderOpen: false,
    stats: { battles: 0 }, over: null, nextSlow: 0, nextQ: 0,
    created: Date.now(), savedAt: Date.now(), names: 0,
  };
  S.gid = o.gid || ('g' + (S.seed >>> 0).toString(36) + Date.now().toString(36));
  // mensen: één (alleen spelen) of meer (online)
  const H = (o.humans && o.humans.length ? o.humans : [{ name: 'Jij', tribe: o.tribe, village: o.name }]).slice(0, MAX_PLAYERS);
  const opp = Math.max(H.length > 1 ? 0 : 1, Math.min(MAX_PLAYERS - H.length, Math.min(6, o.opponents | 0)));
  const total = H.length + opp;
  const n = Math.min(27, 13 + 2 * (total - 1));
  S.n = n;
  S.tiles = genTerrain(S, n);
  const taken = [];
  const pick = (minD, cands, okTile) => {
    let best = null;
    for (let k = 0; k < cands; k++) {
      const x = 1 + Math.floor(rnd(S) * (n - 2)), y = 1 + Math.floor(rnd(S) * (n - 2));
      const t = S.tiles[y * n + x];
      if (okTile ? !okTile(t) : (t === 4 && rnd(S) < 0.9)) continue;
      let d = 99;
      for (const p of taken) d = Math.min(d, dist(p, { x, y }));
      if (d < minD) continue;
      if (!best || d > best.d) best = { x, y, d };
    }
    if (best) taken.push(best);
    return best;
  };
  const D = DIFFS[S.diff];
  H.forEach((h, i) => {
    const tribe = TRIBES[h.tribe] ? h.tribe : 'kroon';
    const hp = { id: i, name: String(h.name || (i ? 'Speler ' + (i + 1) : 'Jij')).slice(0, 18), human: true, color: COLORS[i], alive: true, capital: 0, att: 0, def: 0, conquered: 0, tribe,
      quest: 0, stats: { campWins: 0, spies: 0, attacks: 0, defended: 0, founded: 0, oases: 0 } };
    if (h.uid) hp.uid = h.uid;
    S.players.push(hp);
    let pos;
    if (i === 0 && H.length === 1) {
      const lo = Math.floor(n * 0.3), span = Math.max(1, Math.ceil(n * 0.4));
      pos = { x: lo + Math.floor(rnd(S) * span), y: lo + Math.floor(rnd(S) * span) };
      taken.push(pos);
    } else for (let minD = 7; !pos && minD > 1; minD--) pos = pick(minD, 40);
    hp.capital = makeVillage(S, i, String(h.village || 'Eikenhof').slice(0, 24), pos.x, pos.y).id;
  });
  const persOrder = Object.keys(PERS);
  for (let k = persOrder.length - 1; k > 0; k--) { const j = Math.floor(rnd(S) * (k + 1)); const t = persOrder[k]; persOrder[k] = persOrder[j]; persOrder[j] = t; }
  if (opp && !persOrder.slice(0, opp).includes('krijger')) persOrder[0] = 'krijger';
  let wonderers = 0;
  for (let k = 0; k < opp; k++) {
    const pers = persOrder[k % 3];
    const wantsWonder = D.wonder && (pers !== 'verdediger' || wonderers === 0) && (wonderers === 0 || rnd(S) < 0.5);
    if (wantsWonder) wonderers++;
    const id = H.length + k;
    const p = { id, name: PC_NAMES[k], human: false, color: COLORS[id], alive: true, capital: -1, att: 0, def: 0, conquered: 0,
      tribe: TRIBE_KEYS[Math.floor(rnd(S) * 3)],
      ai: { pers, next: 2 + k, nextAtk: D.protect * 0.6 + rnd(S) * 120, wonder: wantsWonder, expanded: 0 } };
    S.players.push(p);
    for (const h of S.players) if (h.human) S.rel[relKey(h.id, id)] = { st: 'neutraal', att: PERS[pers].base };
    let pos = null;
    for (let minD = 6; !pos && minD > 1; minD--) pos = pick(minD, 30);
    const v = makeVillage(S, p.id, PC_VILL[k], pos.x, pos.y);
    p.capital = v.id;
    if (D.start) v.fields = v.fields.map(() => D.start);
    if (assist(S).start) headStart(S, v, p.tribe, (assist(S).start === 'vol' ? 2 : 1) + D.start, assist(S).start);
  }
  for (const a of S.players) for (const b of S.players) if (a.human && b.human && a.id < b.id) S.rel[relKey(a.id, b.id)] = { st: 'neutraal', att: 0 };
  const camps = Math.round(n * n / 34);
  for (let k = 0; k < camps; k++) {
    const pos = pick(2.2, 25);
    if (!pos) continue;
    const r = rnd(S), lvl = r < 0.5 ? 1 : r < 0.85 ? 2 : 3;
    const c = makeVillage(S, -1, 'Roverskamp', pos.x, pos.y, 'kamp');
    c.lvl = lvl; c.units = { rover: CAMP[lvl].rovers };
    for (const rr of RES) c.res[rr] = CAMP[lvl].res;
  }
  for (const hp of S.players) {
    if (!hp.human) continue;
    const hv = S.villages[hp.capital];
    S.villages.filter(v => v.kind === 'kamp').sort((a, b) => dist(a, hv) - dist(b, hv)).slice(0, 2).forEach(c => {
      c.lvl = 1; c.units = { rover: CAMP[1].rovers }; for (const rr of RES) c.res[rr] = CAMP[1].res;
    });
  }
  // oases: houden hun terrein
  const oases = Math.round(n * n / 22);
  for (let k = 0; k < oases; k++) {
    const pos = pick(1.9, 25, t => t !== 3 || rnd(S) < 0.5);
    if (!pos) continue;
    const t = S.tiles[pos.y * n + pos.x];
    const r = rnd(S), lvl = r < 0.45 ? 1 : r < 0.8 ? 2 : 3;
    const oa = makeVillage(S, -1, 'Oase', pos.x, pos.y, 'oase', true);
    oa.lvl = lvl; oa.parent = -1; oa.units = Object.assign({}, OASIS[lvl].animals);
    oa.bonus = Object.assign({}, OASIS_BONUS[t]);
    for (const rr of RES) oa.res[rr] = OASIS[lvl].res;
  }
  if (assist(S).start) {
    for (const hp of S.players) {
      if (!hp.human) continue;
      const hv0 = S.villages[hp.capital];
      headStart(S, hv0, hp.tribe, assist(S).start === 'vol' ? 2 : 1, assist(S).start);
      while (QUESTS[hp.quest] && QUESTS[hp.quest].ok(S, hv0, hp.id)) hp.quest++;
    }
  }
  refreshOases(S);
  S.cur = S.players[0].capital;
  return S;
}

function makeVillage(S, owner, name, x, y, kind, keepTerrain) {
  const v = {
    id: S.villages.length, owner, name, x, y, kind: kind || 'dorp',
    fields: new Array(12).fill(0), b: { hoofdgebouw: kind && kind !== 'dorp' ? 0 : 1, muur: 0 }, slots: new Array(8).fill(null),
    res: { w: 500, c: 500, i: 500, g: 500 }, units: {}, builds: [], train: emptyTrain(),
    loyalty: 100, starve: 0, ob: { w: 0, c: 0, i: 0, g: 0 }, founded: S.t,
  };
  S.villages.push(v);
  if (!keepTerrain) S.tiles[y * S.n + x] = 0;
  return v;
}
function newName(S, owner) {
  const used = new Set(S.villages.map(v => v.name));
  for (let k = 0; k < NEW_NAMES.length; k++) {
    const nm = NEW_NAMES[(S.names + k) % NEW_NAMES.length];
    if (!used.has(nm)) { S.names++; return nm; }
  }
  S.names++;
  return (isHuman(S, owner) ? 'Dorp ' : 'Vesting ') + S.names;
}

function genTerrain(S, n) {
  const W = [], M = [];
  for (let k = 0; k < 4; k++) W.push([0.25 + rnd(S) * 0.7, 0.25 + rnd(S) * 0.7, rnd(S) * 6.28, rnd(S) * 6.28]);
  for (let k = 0; k < 3; k++) M.push([0.3 + rnd(S) * 0.8, 0.3 + rnd(S) * 0.8, rnd(S) * 6.28, rnd(S) * 6.28]);
  const tiles = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let h = 0, m = 0;
    for (const w of W) h += Math.sin(x * w[0] + w[2]) * Math.cos(y * w[1] + w[3]);
    for (const w of M) m += Math.sin(x * w[0] + w[2] + y * 0.3) * Math.cos(y * w[1] + w[3]);
    h /= 4; m /= 3;
    h += (rnd(S) - 0.5) * 0.12;
    tiles.push(h > 0.42 ? 3 : h > 0.24 ? 2 : h < -0.45 ? 4 : m > 0.12 ? 1 : 0);
  }
  return tiles;
}

/* oude opslag (fase 1 en 2) bijwerken */
function migrate(S) {
  if (!S || !S.players) return S;
  if (!S.v || S.v < 2) {
    for (const p of S.players) {
      p.tribe = p.tribe || 'woud';
      if (!p.human && p.ai) { p.ai.expanded = p.ai.expanded || 0; p.ai.wonder = false; }
    }
    S.rel = S.rel || {};
    for (const p of S.players) if (!p.human && !S.rel[p.id]) S.rel[p.id] = { st: 'neutraal', att: PERS[p.ai.pers] ? PERS[p.ai.pers].base : 0 };
    for (const v of S.villages) { if (v.vassal) delete v.vassal; v.ob = v.ob || { w: 0, c: 0, i: 0, g: 0 }; if (v.founded == null) v.founded = 0; }
    S.wonderOpen = S.t >= GAME_LEN * 0.35;
    S.stats.founded = S.stats.founded || 0; S.stats.oases = S.stats.oases || 0;
    S.names = S.names || 0;
    S.v = 2;
  }
  if (S.v < 3) {
    // fase 2 → 3: alles per speler, relaties per paar
    const h = S.players[0], st = S.stats || {};
    h.stats = { campWins: st.campWins || 0, spies: st.spies || 0, attacks: st.attacks || 0, defended: st.defended || 0, founded: st.founded || 0, oases: st.oases || 0 };
    h.quest = S.quest || 0;
    S.stats = { battles: st.battles || 0 };
    const rel = {};
    for (const k in (S.rel || {})) rel[relKey(0, +k)] = S.rel[k];
    S.rel = rel;
    S.ev = { 0: [] }; S.evId = 0;
    for (const e of (S.log || []).slice().reverse()) S.ev[0].push({ id: ++S.evId, text: e.text, kind: e.kind, t: e.t });
    if (S.steward === false) for (const v of S.villages) if (v.owner === 0 && v.kind === 'dorp' && !v.focus) v.focus = 'uit';
    delete S.log; delete S.events; delete S.quest; delete S.steward;
    for (const r of S.reports) r.pid = 0;
    if (S.over && !S.over.kind) S.over = { kind: 'legacy', win: S.over.result === 'gewonnen' ? [0] : [], t: S.over.t, reason: S.over.reason };
    S.gid = S.gid || ('sp' + (S.created || 0).toString(36));
    S.tick = 0; S.nextQ = 0;
    S.v = VERSION;
  }
  if (S.cur == null || !S.villages[S.cur] || S.villages[S.cur].owner !== 0) S.cur = S.players[0].capital;
  refreshOases(S);
  return S;
}

/* ---------- oases ---------- */
function refreshOases(S) {
  for (const v of S.villages) if (v.kind === 'dorp') v.ob = { w: 0, c: 0, i: 0, g: 0 };
  for (const o of S.villages) {
    if (o.kind !== 'oase' || o.owner < 0 || o.parent < 0) continue;
    const v = S.villages[o.parent];
    if (!v || v.owner !== o.owner) { o.owner = -1; o.parent = -1; continue; }
    for (const r in o.bonus) v.ob[r] += o.bonus[r];
  }
}
function oasesOf(S, v) { return S.villages.filter(o => o.kind === 'oase' && o.parent === v.id && o.owner === v.owner); }
function canAnnex(S, v, o) {
  if (!v || v.kind !== 'dorp' || !o || o.kind !== 'oase') return { ok: false, why: 'geen oase' };
  if (dist(v, o) > 3.6) return { ok: false, why: 'Te ver weg: een oase moet binnen 3,5 velden van je dorp liggen.' };
  if (oasesOf(S, v).length >= oasisSlots(v)) return { ok: false, why: 'Geen plek: verbeter het Hoofdgebouw (niveau 5, 10, 15) voor meer oases.' };
  return { ok: true };
}

/* ---------- economie ---------- */
function prodPerMin(S, v) {
  const out = { w: 10, c: 10, i: 10, g: 10, up: 0 };
  if (v.kind !== 'dorp') return out;
  for (let k = 0; k < 12; k++) out[FIELD_TYPES[k]] += FIELD_PROD[v.fields[k]];
  const p = S.players[v.owner];
  const bonus = p && !p.human ? DIFFS[S.diff].bonus : 1;
  const ob = v.ob || {};
  for (const r of RES) out[r] *= bonus * (1 + (ob[r] || 0));
  out.up = upkeepPerMin(S, v);
  return out;
}
function upkeepPerMin(S, v) {
  let u = 0;
  for (const k in v.units) u += v.units[k] * UNITS[k].up;
  for (const m of S.moves) {
    if (m.owner !== v.owner) continue;
    if ((m.mode !== 'terug' && m.from === v.id) || (m.mode === 'terug' && m.to === v.id))
      for (const k in m.units) u += m.units[k] * UNITS[k].up;
  }
  return u;
}
function economy(S, v, dt) {
  const pm = prodPerMin(S, v), f = dt / 60;
  const cR = capRes(v), cG = capCrop(v);
  v.res.w = Math.min(cR, v.res.w + pm.w * f);
  v.res.c = Math.min(cR, v.res.c + pm.c * f);
  v.res.i = Math.min(cR, v.res.i + pm.i * f);
  v.res.g = Math.min(cG, v.res.g + (pm.g - pm.up) * f);
  if (v.res.g < 0) {
    v.res.g = 0; v.starve += dt;
    if (v.starve > 4) { v.starve = 0; starveOne(S, v); }
  } else v.starve = 0;
  if (v.loyalty < 100) v.loyalty = Math.min(100, v.loyalty + loyaltyRegen(v) * f);
}
function starveOne(S, v) {
  let best = null;
  for (const k in v.units) if (v.units[k] > 0 && (!best || UNITS[k].up > UNITS[best].up)) best = k;
  if (!best) return;
  v.units[best]--;
  note(S, v.owner, `Graantekort in ${v.name}! Een ${UNITS[best].name.toLowerCase()} is verhongerd.`, 'bad');
}

/* ---------- tempo-hulp (Blitz en Normaal) ---------- */
function assist(S) { return (SPEEDS[S.speed] && SPEEDS[S.speed].assist) || {}; }
function stewardOn(S) { return !!assist(S).steward; }
const FOCUS = {
  eco:   { name: 'Economie',    desc: 'Velden, opslag en hoofdgebouw. Snelste groei.', fw: 1.0, reserve: 0.2 },
  def:   { name: 'Verdediging', desc: 'Muur, kazerne en schuilplaats eerst.', fw: 0.85, reserve: 0.25 },
  mil:   { name: 'Leger',       desc: 'Kazerne, stal, smederij en werkplaats.', fw: 0.85, reserve: 0.25 },
  groei: { name: 'Groei',       desc: 'Hoofdgebouw en raadhuis voor nieuwe dorpen en oases.', fw: 0.9, reserve: 0.25 },
  uit:   { name: 'Uit',         desc: 'Je bouwt alles zelf.' },
};
function focusOf(S, v) {
  if (!assist(S).steward || !isHuman(S, v.owner)) return 'uit';
  if (v.focus && FOCUS[v.focus]) return v.focus;
  return 'eco';
}
function headStart(S, v, tribe, fieldLvl, kind) {
  v.fields = v.fields.map(l => Math.max(l, fieldLvl));
  const full = kind !== 'licht';
  v.b.hoofdgebouw = full ? 5 : 3; v.b.muur = full ? 2 : 1;
  const lv = full ? { opslag: 4, graanschuur: 3, kazerne: 3, smederij: 1, schuilplaats: 2 } : { opslag: 2, graanschuur: 2, kazerne: 1 };
  Object.keys(lv).forEach((k, i) => { v.slots[i] = k; v.b[k] = lv[k]; });
  const r0 = full ? 1500 : 1000;
  v.res = { w: r0, c: r0, i: r0, g: r0 };
  v.units[roleUnit(tribe, 'def')] = full ? 15 : 8;
  if (full) v.units[roleUnit(tribe, 'off')] = 10;
}
function stewardWants(v, focus, F) {
  switch (focus) {
    case 'eco': return { hoofdgebouw: F + 1.5, opslag: F + 0.5, graanschuur: F - 0.5, muur: F * 0.4, kazerne: F * 0.3, schuilplaats: Math.min(3, F * 0.4) };
    case 'def': return { muur: F + 3, kazerne: F + 0.5, smederij: F * 0.6, schuilplaats: F * 0.8, hoofdgebouw: F + 0.5, opslag: F, graanschuur: F - 1 };
    case 'mil': return { kazerne: F + 2, stal: F + 0.5, smederij: F + 0.5, werkplaats: (v.b.hoofdgebouw || 0) >= 5 ? F * 0.5 : 0, hoofdgebouw: F + 0.5, opslag: F, graanschuur: F, muur: F * 0.4 };
    case 'groei': return { hoofdgebouw: F + 3, raadhuis: (v.b.hoofdgebouw || 0) >= 5 ? F + 1 : 0, opslag: F + 1, graanschuur: F, muur: F * 0.4, kazerne: F * 0.3 };
  }
  return {};
}
// de rentmeester bouwt volgens de gekozen richting met vrije bouwmeesters; jouw wachtrij gaat altijd voor
function steward(S, v) {
  const focus = focusOf(S, v), Fo = FOCUS[focus];
  if (focus === 'uit' || (v.queue && v.queue.length) || v.builds.filter(b => b.key !== 'wonder').length >= 2) { v.stewWant = null; return; }
  if (S.t < (v.stewNext || 0)) return;
  v.stewNext = S.t + 1;
  const pm = prodPerMin(S, v), cropLow = pm.g - pm.up < pm.g * 0.15;
  const F = v.fields.reduce((a, l) => a + l, 0) / 12;
  const cR = capRes(v), cG = capCrop(v);
  const fill = Math.max(v.res.w, v.res.c, v.res.i) / cR, fillG = v.res.g / cG;
  const avgS = (v.res.w + v.res.c + v.res.i) / 3;
  const busy = (kind, key) => v.builds.some(b => b.kind === kind && b.key === key);
  const C = [];
  for (let i = 0; i < 12; i++) {
    const l = v.fields[i], r = FIELD_TYPES[i];
    if (l >= FIELD_MAX || busy('f', i)) continue;
    const sf = Math.max(0.6, Math.min(2, Math.sqrt((avgS + 200) / (v.res[r] + 200))));
    const need = r === 'g' ? (cropLow ? 2.5 : 0.9) : sf;
    C.push({ kind: 'f', key: i, s: Fo.fw * need * 2 / (1 + l * 0.25) });
  }
  const want = stewardWants(v, focus, F);
  for (const k in want) {
    const lvl = v.b[k] || 0;
    if (want[k] - lvl < 0.5 || lvl >= BLD[k].max || busy('b', k)) continue;
    C.push({ kind: 'b', key: k, s: 1 + Math.min(4, want[k] - lvl) * 0.5 });
  }
  for (const c of C) {
    if (c.kind !== 'b') continue;
    if (c.key === 'opslag' && fill > 0.8) c.s += 3;
    if (c.key === 'graanschuur' && fillG > 0.8) c.s += 3;
  }
  if (fill > 0.8 && !C.some(c => c.key === 'opslag') && (v.b.opslag || 0) < BLD.opslag.max && !busy('b', 'opslag')) C.push({ kind: 'b', key: 'opslag', s: 4 });
  if (fillG > 0.8 && !C.some(c => c.key === 'graanschuur') && (v.b.graanschuur || 0) < BLD.graanschuur.max && !busy('b', 'graanschuur')) C.push({ kind: 'b', key: 'graanschuur', s: 4 });
  C.sort((a, b) => b.s - a.s);
  const free = 2 - v.builds.filter(b => b.key !== 'wonder').length;
  let saveFor = null;
  for (let j = 0; j < Math.min(6, C.length); j++) {
    const c = C[j];
    let slot = null;
    if (c.kind === 'b' && !BLD[c.key].fixed && !v.slots.includes(c.key)) { slot = v.slots.indexOf(null); if (slot < 0) continue; }
    const inf = buildInfo(S, v, c.kind, c.key, slot);
    if (inf.reason === 'req' || inf.reason === 'slot' || inf.reason === 'max') continue;
    if (inf.reason === 'opslag') {
      const st = inf.cost.g > cG ? 'graanschuur' : 'opslag';
      const si = BLD[st].fixed || v.slots.includes(st) ? null : v.slots.indexOf(null);
      const i2 = buildInfo(S, v, 'b', st, si);
      if (i2.ok && !i2.queued) { startBuild(S, v, 'b', st, si); v.builds[v.builds.length - 1].auto = true; }
      return;
    }
    if (inf.queued || (inf.reason && inf.reason !== 'geld')) break;
    if (!inf.ok || RES.some(r => v.res[r] - inf.cost[r] < capOf(v, r) * Fo.reserve)) {
      if (!saveFor) saveFor = { cost: inf.cost, reserve: Fo.reserve };
      if (free <= 1) break; // één bouwmeester vrij: sparen voor de beste keuze
      continue;             // twee vrij: de ene bouwt alvast iets betaalbaars
    }
    startBuild(S, v, c.kind, c.key, slot);
    v.builds[v.builds.length - 1].auto = true;
    v.stewWant = free <= 1 ? null : saveFor;
    return;
  }
  v.stewWant = saveFor;
}
// herhaalde training: zodra de wachtrij van een gebouw leeg raakt, wordt dezelfde groep opnieuw getraind
function repeatTraining(S, v) {
  if (!v.repeat) return;
  for (const b in v.repeat) {
    const r = v.repeat[b];
    if (!r || !UNITS[r.u]) continue;
    const d = UNITS[r.u], q = v.train[b];
    const each = d.time * trainFactor(v, d.bld);
    if (q.length && q[q.length - 1].end - S.t > each * 2) continue;
    if (missingReq(v, d.req).length) continue;
    const sw = v.stewWant; // de rentmeester spaart: training wacht tot het gebouw betaald is
    if (RES.some(x => v.res[x] - d.cost[x] * r.n < capOf(v, x) * (sw ? sw.reserve : 0.15) + (sw ? sw.cost[x] : 0))) continue;
    const pm = prodPerMin(S, v);
    if (d.up > 0 && pm.g - pm.up - d.up * r.n < 0) continue;
    startTrain(S, v, r.u, r.n);
  }
}
function queueSize(S, v) { return isHuman(S, v.owner) ? (assist(S).queue || 0) : 0; }
function pendingLvl(v, kind, key) {
  let l = kind === 'f' ? v.fields[key] : (v.b[key] || 0);
  for (const b of v.builds) if (b.kind === kind && b.key === key) l = Math.max(l, b.lvl);
  for (const q of v.queue || []) if (q.kind === kind && q.key === key) l = Math.max(l, q.lvl);
  return l;
}
function startQueued(S, v) {
  let i = 0;
  while (v.queue && i < v.queue.length) {
    if (v.builds.filter(b => b.key !== 'wonder').length >= 2) break;
    const q = v.queue[i];
    if (v.builds.some(b => b.kind === q.kind && b.key === q.key)) { i++; continue; }
    v.queue.splice(i, 1);
    const time = q.kind === 'f' ? fieldTime(v, q.lvl) : bldTime(v, q.key, q.lvl);
    v.builds.push({ kind: q.kind, key: q.key, lvl: q.lvl, start: S.t, end: S.t + time });
  }
}
function cancelQueued(S, v, idx) {
  const q = v.queue && v.queue[idx];
  if (!q) return false;
  const drop = v.queue.filter(x => x.kind === q.kind && x.key === q.key && x.lvl >= q.lvl);
  v.queue = v.queue.filter(x => !drop.includes(x));
  for (const x of drop) addRes(v, x.cost);
  if (q.kind === 'b' && !BLD[q.key].fixed && !(v.b[q.key] || 0) && !v.builds.some(b => b.key === q.key)) {
    const si = v.slots.indexOf(q.key);
    if (si >= 0) v.slots[si] = null;
  }
  return true;
}
/* ---------- bouwen ---------- */
function buildInfo(S, v, kind, key, slot) {
  const isF = kind === 'f';
  const lvl = isF ? v.fields[key] : (v.b[key] || 0);
  const max = isF ? FIELD_MAX : BLD[key].max;
  const Q = key === 'wonder' ? 0 : queueSize(S, v);
  const busy = v.builds.find(b => b.kind === kind && b.key === key);
  if (busy && !Q) return { ok: false, reason: 'bezig', busy, lvl, max };
  const base = Q ? pendingLvl(v, kind, key) : lvl;
  if (base >= max) return { ok: false, reason: busy ? 'bezig' : 'max', busy, lvl, max };
  const next = base + 1;
  const cost = isF ? fieldCost(key, next) : bldCost(key, next);
  const time = isF ? fieldTime(v, next) : bldTime(v, key, next);
  const info = { lvl, max, next, cost, time, busy };
  if (!isF) {
    if (key === 'wonder') {
      if (!S.wonderOpen) return Object.assign(info, { ok: false, reason: 'plannen' });
      const p = S.players[v.owner];
      if (!p || p.capital !== v.id) return Object.assign(info, { ok: false, reason: 'hoofddorp' });
    }
    const miss = missingReq(v, BLD[key].req);
    if (miss.length) return Object.assign(info, { ok: false, reason: 'req', miss });
    if (!BLD[key].fixed && !v.slots.includes(key) && (slot == null || slot < 0 || v.slots[slot])) return Object.assign(info, { ok: false, reason: 'slot' });
  }
  if (RES.some(r => cost[r] > capOf(v, r))) return Object.assign(info, { ok: false, reason: 'opslag' });
  const full = key !== 'wonder' && v.builds.filter(b => b.key !== 'wonder').length >= 2;
  if (full || busy || (Q && v.queue && v.queue.length)) {
    if (!Q || (v.queue || []).length >= Q) return Object.assign(info, { ok: false, reason: busy ? 'bezig' : 'bouwers' });
    info.queued = true;
  }
  if (!afford(v, cost)) return Object.assign(info, { ok: false, reason: 'geld' });
  return Object.assign(info, { ok: true });
}
function startBuild(S, v, kind, key, slot) {
  const inf = buildInfo(S, v, kind, key, slot);
  if (!inf.ok) return inf;
  pay(v, inf.cost);
  if (kind === 'b' && !BLD[key].fixed && !v.slots.includes(key)) v.slots[slot] = key;
  if (inf.queued) (v.queue || (v.queue = [])).push({ kind, key, lvl: inf.next, cost: inf.cost });
  else v.builds.push({ kind, key, lvl: inf.next, start: S.t, end: S.t + inf.time });
  return inf;
}
function targetName(kind, key) { return kind === 'f' ? FIELD[FIELD_TYPES[key]].name : BLD[key].name; }
function processBuilds(S, v) {
  for (let k = v.builds.length - 1; k >= 0; k--) {
    const b = v.builds[k];
    if (S.t < b.end) continue;
    v.builds.splice(k, 1);
    if (b.kind === 'f') v.fields[b.key] = Math.max(v.fields[b.key], b.lvl); else v.b[b.key] = Math.max(v.b[b.key] || 0, b.lvl);
    if (b.key === 'hoofdgebouw') refreshOases(S);
    note(S, v.owner, `${v.name}: ${targetName(b.kind, b.key)} is nu niveau ${b.lvl}${b.auto ? ' (rentmeester)' : ''}`, 'good', { build: true, minor: true });
    if (b.key === 'wonder' && (b.lvl % 5 === 0 || b.lvl >= 17))
      noteAll(S, `Let op: ${S.players[v.owner].name} heeft het wereldwonder op niveau ${b.lvl}!`, 'bad', { big: true }, v.owner);
  }
}

/* ---------- trainen ---------- */
function canTrainHere(S, v, u) { const d = UNITS[u], t = tribeOf(S, v); return !!d && !d.hidden && (d.tribe === 'all' || d.tribe === t); }
function trainInfo(S, v, u) {
  const d = UNITS[u];
  return { miss: missingReq(v, d.req), each: d.time * trainFactor(v, d.bld), max: maxAfford(v, d.cost), has: (v.b[d.bld] || 0) > 0 };
}
function startTrain(S, v, u, n) {
  n = Math.floor(n);
  const d = UNITS[u];
  if (!canTrainHere(S, v, u) || n < 1) return false;
  if (missingReq(v, d.req).length || !afford(v, d.cost, n)) return false;
  pay(v, d.cost, n);
  const q = v.train[d.bld];
  const tail = q.length ? q[q.length - 1].end : S.t;
  const each = d.time * trainFactor(v, d.bld);
  q.push({ u, n, total: n, each, next: tail + each, end: tail + each * n });
  return true;
}
function processTraining(S, v) {
  for (const b of TRAIN_BLD) {
    const q = v.train[b];
    while (q.length && S.t >= q[0].next) {
      const it = q[0];
      v.units[it.u] = (v.units[it.u] || 0) + 1;
      it.n--;
      if (it.n <= 0) {
        q.shift();
        note(S, v.owner, `${v.name}: ${it.total} × ${UNITS[it.u].name} klaar`, 'good', { minor: true });
      } else it.next += it.each;
    }
  }
}
function countUnits(S, pid, k) {
  let n = 0;
  for (const v of S.villages) if (v.owner === pid && v.kind === 'dorp') n += v.units[k] || 0;
  for (const m of S.moves) if (m.owner === pid) n += m.units[k] || 0;
  return n;
}
function countRole(S, pid, role) {
  let n = 0;
  const add = u => { for (const k in u) if (UNITS[k].role === role) n += u[k]; };
  for (const v of S.villages) if (v.owner === pid && v.kind === 'dorp') add(v.units);
  for (const m of S.moves) if (m.owner === pid) add(m.units);
  return n;
}

/* ---------- uitbreiden ---------- */
function maxVillages(S, pid) { let n = 1; for (const v of ownVillages(S, pid)) n += Math.floor((v.b.raadhuis || 0) / 3); return n; }
function pendingFound(S, pid) { return S.moves.filter(m => m.owner === pid && m.mode === 'stichten').length; }
function freeSlots(S, pid) { return maxVillages(S, pid) - ownVillages(S, pid).length - pendingFound(S, pid); }
function canFoundAt(S, x, y) {
  if (x < 0 || y < 0 || x >= S.n || y >= S.n) return 'Buiten de kaart.';
  if (entityAt(S, x, y)) return 'Hier staat al iets.';
  if (S.tiles[y * S.n + x] !== 0) return 'Je kunt alleen op grasland een dorp stichten.';
  if (S.moves.some(m => m.mode === 'stichten' && m.tx === x && m.ty === y)) return 'Er zijn al kolonisten onderweg naar deze plek.';
  return null;
}

/* ---------- diplomatie ---------- */
// relaties per paar spelers; 'att' is de houding van een computerspeler tegenover een mens
function relKey(a, b) { return a < b ? a + '|' + b : b + '|' + a; }
const REL0 = { st: 'neutraal', att: 0 };
function relOf(S, a, b) {
  if (b == null) { b = a; a = 0; }
  return S.rel[relKey(a, b)] || REL0;
}
function relGet(S, a, b) { const k = relKey(a, b); return S.rel[k] || (S.rel[k] = { st: 'neutraal', att: 0 }); }
function peaceful(S, a, b) {
  if (a === b) return true;
  if (a < 0 || b < 0) return false;
  if (!isHuman(S, a) && !isHuman(S, b)) return false;
  const st = relOf(S, a, b).st;
  return st === 'vrede' || st === 'bond';
}
function strength(S, pid) {
  let s = 0;
  for (const v of ownVillages(S, pid)) for (const k in v.units) { const u = UNITS[k]; s += v.units[k] * (u.att + (u.di + u.dc) / 2); }
  return s + score(S, S.players[pid]) * 5;
}
const PROP = { vrede: 'vrede', bond: 'een bondgenootschap' };
// me = de speler die de actie doet (altijd een mens), pid = de ander, vid = dorp waaruit een geschenk komt
function diplo(S, me, pid, action, amount, vid) {
  const P = S.players[me], p = S.players[pid];
  if (!P || !P.human || pid === me) return { ok: false, msg: 'Ongeldige actie.' };
  if (!p || !p.alive) return { ok: false, msg: 'Deze speler kan niet meer onderhandelen.' };
  const r = relGet(S, me, pid);
  if (action === 'gift') {
    let v = S.villages[vid];
    if (!v || v.owner !== me || v.kind !== 'dorp') v = S.villages[P.capital];
    const amt = Math.max(0, Math.floor(amount || 0));
    if (!amt || RES.some(x => v.res[x] < amt)) return { ok: false, msg: 'Je hebt niet genoeg grondstoffen in dit dorp.' };
    for (const x of RES) v.res[x] -= amt;
    const cap = S.villages[p.capital];
    if (cap) addRes(cap, { w: amt, c: amt, i: amt, g: amt });
    if (p.human) {
      note(S, pid, `${P.name} stuurt je een geschenk: ${amt} van elke grondstof (naar ${cap.name}).`, 'good', { big: true });
      return { ok: true, msg: `Je geschenk is aangekomen bij ${p.name}.` };
    }
    const before = r.att;
    r.att = Math.min(100, r.att + amt * 4 / 350);
    return { ok: true, msg: `${p.name} neemt je geschenk aan (houding ${Math.round(before)} → ${Math.round(r.att)}).` };
  }
  if (action === 'oorlog') {
    if (r.st === 'oorlog') return { ok: false, msg: 'Jullie zijn al in oorlog.' };
    if (r.st !== 'neutraal') return { ok: false, msg: 'Zeg eerst je verdrag op.' };
    r.st = 'oorlog'; r.att = Math.max(-100, r.att - 30); r.prop = null;
    note(S, pid, `${P.name} verklaart je de oorlog!`, 'bad', { big: true });
    return { ok: true, msg: `Je hebt ${p.name} de oorlog verklaard.` };
  }
  if (action === 'opzeggen') {
    if (r.st !== 'vrede' && r.st !== 'bond') return { ok: false, msg: 'Er is geen verdrag om op te zeggen.' };
    r.st = 'neutraal'; r.att = Math.max(-100, r.att - 25); r.prop = null;
    note(S, pid, `${P.name} heeft jullie verdrag opgezegd.`, 'bad', { big: true });
    return { ok: true, msg: `Je verdrag met ${p.name} is opgezegd.` };
  }
  if (p.human) return diploHuman(S, P, p, r, action);
  const cool = r.cool || 0;
  if (S.t < cool) return { ok: false, msg: `${p.name} wil nu niet praten. Probeer het later opnieuw.` };
  if (action === 'vrede') {
    if (r.st === 'vrede' || r.st === 'bond') return { ok: false, msg: 'Jullie hebben al vrede.' };
    const ratio = strength(S, me) / Math.max(1, strength(S, pid));
    const need = r.st === 'oorlog' ? 20 : 0;
    if (r.att >= need || (ratio > 1.4 && r.att >= need - 30)) {
      r.st = 'vrede';
      return { ok: true, msg: `${p.name} gaat akkoord met vrede. Jullie vallen elkaar niet meer aan.` };
    }
    r.att -= 3; r.cool = S.t + 120;
    return { ok: false, msg: `${p.name} weigert. Een geschenk kan helpen (houding ${Math.round(r.att)}, nodig ${need}).` };
  }
  if (action === 'bond') {
    if (r.st === 'bond') return { ok: false, msg: 'Jullie zijn al bondgenoten.' };
    if (r.st !== 'vrede') return { ok: false, msg: 'Sluit eerst vrede.' };
    if (r.att >= 60) { r.st = 'bond'; return { ok: true, msg: `${p.name} wordt je bondgenoot en valt voortaan met je mee aan.` }; }
    r.cool = S.t + 120;
    return { ok: false, msg: `${p.name} vertrouwt je nog niet genoeg (houding ${Math.round(r.att)}, nodig 60).` };
  }
  return { ok: false, msg: 'Onbekende actie.' };
}
// tussen mensen: een voorstel moet door de ander geaccepteerd worden
function diploHuman(S, P, p, r, action) {
  if (action === 'vrede' || action === 'bond') {
    if (action === 'vrede' && (r.st === 'vrede' || r.st === 'bond')) return { ok: false, msg: 'Jullie hebben al vrede.' };
    if (action === 'bond' && r.st === 'bond') return { ok: false, msg: 'Jullie zijn al bondgenoten.' };
    if (action === 'bond' && r.st !== 'vrede') return { ok: false, msg: 'Sluit eerst vrede.' };
    if (r.prop && r.prop.from === p.id && r.prop.st === action) return diploHuman(S, P, p, r, 'accept');
    r.prop = { from: P.id, st: action, t: S.t };
    note(S, p.id, `${P.name} stelt ${PROP[action]} voor. Open Diplomatie om te antwoorden.`, 'good', { big: true, diplo: P.id });
    return { ok: true, msg: `Voorstel verstuurd naar ${p.name}.` };
  }
  if (action === 'accept') {
    if (!r.prop || r.prop.from !== p.id) return { ok: false, msg: 'Er ligt geen voorstel.' };
    r.st = r.prop.st; r.prop = null;
    const txt = r.st === 'bond' ? 'bondgenoten' : 'in vrede';
    note(S, p.id, `${P.name} accepteert: jullie zijn nu ${txt}.`, 'good', { big: true });
    return { ok: true, msg: `Jij en ${p.name} zijn nu ${txt}.` };
  }
  if (action === 'weiger') {
    if (!r.prop) return { ok: false, msg: 'Er ligt geen voorstel.' };
    const from = r.prop.from; r.prop = null;
    if (from !== P.id) note(S, from, `${P.name} wijst je voorstel af.`, 'bad');
    return { ok: true, msg: from === P.id ? 'Voorstel ingetrokken.' : 'Voorstel afgewezen.' };
  }
  return { ok: false, msg: 'Onbekende actie.' };
}

/* ---------- legers ---------- */
function slowest(units) {
  let s = Infinity;
  for (const k in units) if (units[k] > 0) s = Math.min(s, UNITS[k].spd);
  return s;
}
function travelTime(a, b, units) { const s = slowest(units); return s === Infinity ? 0 : dist(a, b) / s * 60; }

function sendArmy(S, owner, fromId, toId, units, mode, tile) {
  S.lastError = '';
  const fail = msg => { S.lastError = msg; return null; };
  const v = S.villages[fromId];
  if (!v || v.owner !== owner || v.kind !== 'dorp') return fail('Ongeldig dorp.');
  if (!['aanval', 'plunder', 'verkennen', 'stichten', 'verplaatsen'].includes(mode)) return fail('Ongeldige opdracht.');
  let tv = null, tgt;
  if (mode === 'stichten') {
    if (!tile) return fail('Kies een plek.');
    const why = canFoundAt(S, tile.x, tile.y);
    if (why) return fail(why);
    if (freeSlots(S, owner) <= 0) return fail('Geen plek voor een nieuw dorp: verbeter een Raadhuis (niveau 3, 6, 9).');
    tgt = { x: tile.x, y: tile.y };
  } else {
    tv = S.villages[toId];
    if (!tv || fromId === toId) return fail('Ongeldig doel.');
    if (mode === 'verplaatsen') { if (tv.owner !== owner || tv.kind !== 'dorp') return fail('Je kunt alleen troepen naar je eigen dorpen verplaatsen.'); }
    else if (tv.owner === owner) return fail('Dat is van jou.');
    if (mode !== 'verplaatsen' && tv.owner >= 0 && peaceful(S, owner, tv.owner)) return fail(`Je hebt een verdrag met ${S.players[tv.owner].name}. Zeg het eerst op.`);
    if (mode !== 'verplaatsen' && isHuman(S, owner) && isHuman(S, tv.owner) && S.t < DIFFS[S.diff].protect)
      return fail(`${S.players[tv.owner].name} heeft nog beginnersbescherming. Mensen kunnen elkaar pas later aanvallen.`);
    tgt = tv;
  }
  const u2 = {};
  let total = 0;
  for (const k in units) {
    const n = Math.floor(units[k] || 0);
    if (n <= 0) continue;
    if ((v.units[k] || 0) < n || !UNITS[k] || UNITS[k].hidden) return fail('Niet genoeg troepen.');
    if (UNITS[k].role === 'settler' && mode !== 'stichten' && mode !== 'verplaatsen') return fail('Kolonisten vechten niet mee.');
    u2[k] = n; total += n;
  }
  if (!total) return fail('Kies eerst troepen.');
  if (mode === 'verkennen' && Object.keys(u2).some(k => UNITS[k].role !== 'spy')) return fail('Stuur alleen verkenners.');
  if (mode === 'stichten') {
    if (Object.keys(u2).some(k => k !== 'kolonist') || (u2.kolonist || 0) < 3) return fail('Je hebt drie kolonisten nodig.');
    u2.kolonist = 3; total = 3;
  }
  for (const k in u2) v.units[k] -= u2[k];
  const dur = travelTime(v, tgt, u2);
  const m = { id: S.nextId++, owner, from: fromId, to: tv ? tv.id : -1, units: u2, mode, start: S.t, arrive: S.t + dur };
  if (!tv) { m.tx = tgt.x; m.ty = tgt.y; }
  S.moves.push(m);
  if (isHuman(S, owner) && tv && mode !== 'verplaatsen') {
    S.players[owner].stats.attacks++;
    if (tv.owner >= 0 && mode !== 'verkennen') {
      const r = relGet(S, owner, tv.owner);
      if (r.st === 'neutraal') {
        r.st = 'oorlog'; r.prop = null;
        note(S, owner, `${S.players[tv.owner].name} beschouwt dit als een oorlogsverklaring.`, 'bad');
        if (isHuman(S, tv.owner)) note(S, tv.owner, `${S.players[owner].name} valt je aan: jullie zijn nu in oorlog.`, 'bad');
      }
      if (!isHuman(S, tv.owner)) r.att = Math.max(-100, r.att - (r.st === 'oorlog' ? 6 : 30));
      allyJoin(S, tv, mode, owner);
    }
  }
  if (tv && isHuman(S, tv.owner) && owner !== tv.owner && mode !== 'verplaatsen') {
    note(S, tv.owner, `${mode === 'verkennen' ? 'Verkenners' : 'Aanval'} van ${S.players[owner].name} op weg naar ${tv.name}!`, 'bad', { incoming: true });
  }
  return m;
}
function allyJoin(S, tv, mode, attacker) {
  for (const p of S.players) {
    if (p.human || !p.alive || p.id === tv.owner || relOf(S, attacker, p.id).st !== 'bond') continue;
    if (tv.owner >= 0 && peaceful(S, p.id, tv.owner)) continue;
    const src = ownVillages(S, p.id).sort((a, b) => dist(a, tv) - dist(b, tv))[0];
    if (!src) continue;
    const units = {};
    let pw = 0;
    for (const k in src.units) { const u = UNITS[k]; if ((u.role === 'off' || u.role === 'cav') && src.units[k] > 0) { units[k] = Math.floor(src.units[k] * 0.6); pw += units[k] * u.att; } }
    if (pw < 150) continue;
    if (sendArmy(S, p.id, src.id, tv.id, units, mode)) note(S, attacker, `Bondgenoot ${p.name} stuurt troepen mee naar ${tv.name}.`, 'good');
  }
}

function processMoves(S) {
  let due = null;
  for (const m of S.moves) if (S.t >= m.arrive) (due || (due = [])).push(m);
  if (!due) return;
  S.moves = S.moves.filter(m => S.t < m.arrive);
  due.sort((a, b) => a.arrive - b.arrive);
  for (const m of due) {
    const p = S.players[m.owner];
    if (!p || !p.alive) continue;
    arrive(S, m);
  }
}
function sumRes(o) { return o ? RES.reduce((s, r) => s + (o[r] || 0), 0) : 0; }

function arrive(S, m) {
  if (m.mode === 'stichten') return found(S, m);
  const tv = S.villages[m.to];
  if (m.mode === 'verplaatsen') {
    if (tv.owner !== m.owner) { sendHome(S, m, tv, m.units, null); return; }
    for (const k in m.units) tv.units[k] = (tv.units[k] || 0) + m.units[k];
    note(S, m.owner, `Troepen aangekomen in ${tv.name}`, 'good', { minor: true });
    return;
  }
  if (m.mode !== 'terug' && tv.owner === m.owner) { sendHome(S, m, tv, m.units, null); return; }
  if (m.mode === 'terug') {
    if (tv.owner !== m.owner) return;
    for (const k in m.units) tv.units[k] = (tv.units[k] || 0) + m.units[k];
    if (m.loot) addRes(tv, m.loot);
    if (isHuman(S, m.owner)) {
      const l = Math.round(sumRes(m.loot));
      note(S, m.owner, l > 0 ? `Je troepen zijn terug in ${tv.name} met ${l} buit` : `Je troepen zijn terug in ${tv.name}`, 'good', { minor: true });
    }
    return;
  }
  if (tv.owner >= 0 && peaceful(S, m.owner, tv.owner)) { sendHome(S, m, tv, m.units, null); return; }
  const av = S.villages[m.from];
  if (m.mode === 'verkennen') scout(S, m, av, tv); else battle(S, m, av, tv);
}

function found(S, m) {
  const home = S.villages[m.from];
  const why = canFoundAt(S, m.tx, m.ty);
  if (why || ownVillages(S, m.owner).length >= maxVillages(S, m.owner)) {
    note(S, m.owner, `Je kolonisten konden zich niet vestigen: ${why || 'geen plek in je raadhuizen'}`, 'bad');
    sendHome(S, m, { x: m.tx, y: m.ty }, m.units, null);
    return;
  }
  const nv = makeVillage(S, m.owner, newName(S, m.owner), m.tx, m.ty);
  nv.res = { w: 400, c: 400, i: 400, g: 400 };
  m.units.kolonist -= 3;
  if (isHuman(S, m.owner)) { S.players[m.owner].stats.founded++; note(S, m.owner, `Nieuw dorp gesticht: ${nv.name}!`, 'good', { big: true, village: nv.id }); }
  if (Object.values(m.units).some(n => n > 0)) sendHome(S, m, nv, m.units, null);
  void home;
}

function defensePower(S, tv, offI, offC) {
  const off = offI + offC;
  const fi = off > 0 ? offI / off : 1, fc = 1 - fi;
  let d = 0;
  for (const k in tv.units) { const u = UNITS[k]; d += tv.units[k] * (u.di * fi + u.dc * fc); }
  d *= smith(tv);
  const wall = tv.b.muur || 0;
  if (tv.kind === 'dorp') d += 20 + 8 * wall;
  return d * wallMult(wall, wallPct(S, tv));
}

function applyLoss(S, units, f) {
  const lost = {};
  for (const k in units) {
    const n = units[k];
    if (!n) continue;
    const l = Math.min(n, Math.floor(n * f + rnd(S)));
    if (l > 0) { lost[k] = l; units[k] = n - l; }
  }
  return lost;
}
function pointsOf(lost) { let p = 0; for (const k in lost) p += lost[k] * (UNITS[k].pts || UNITS[k].up); return p; }

function battle(S, m, av, tv) {
  const smA = smith(av), wall0 = tv.b.muur || 0, loy0 = tv.loyalty, won0 = tv.b.wonder || 0;
  let offI = 0, offC = 0;
  for (const k in m.units) { const d = UNITS[k], a = d.att * m.units[k] * smA; if (d.cav) offC += a; else offI += a; }
  const off = offI + offC;
  const def = defensePower(S, tv, offI, offC);
  const win = off > def;
  S.stats.battles = (S.stats.battles || 0) + 1;
  const W = win ? off : def, L = win ? def : off;
  const x = W > 0 ? p15(L / W) : 1;
  let la, ld;
  if (m.mode === 'aanval') { la = win ? x : 1; ld = win ? 1 : x; }
  else { const a = x / (1 + x), b = 1 / (1 + x); la = win ? a : b; ld = win ? b : a; }
  const attSent = Object.assign({}, m.units), defHad = Object.assign({}, tv.units);
  const attLost = applyLoss(S, m.units, la);
  const defLost = applyLoss(S, tv.units, ld);
  const ap = S.players[m.owner], dp = tv.owner >= 0 ? S.players[tv.owner] : null;
  ap.att += pointsOf(defLost);
  if (dp) dp.def += pointsOf(attLost);

  let wall1 = wall0, won1 = won0, loot = null, conquered = false, loy1 = loy0, annexed = false, memo = '';
  const ramK = Object.keys(m.units).find(k => UNITS[k].role === 'ram');
  const chiefK = Object.keys(m.units).find(k => UNITS[k].role === 'chief');
  if (win) {
    if (m.mode === 'aanval' && ramK && m.units[ramK] > 0 && tv.kind === 'dorp') {
      const pts = m.units[ramK] * 2 * smA / (1 + wall0 * 0.25);
      const drop = Math.floor(pts);
      wall1 = Math.max(0, wall0 - drop);
      if (drop > wall0 && won0 > 0) won1 = Math.max(0, won0 - Math.floor((drop - wall0) / 3));
      tv.b.muur = wall1; tv.b.wonder = won1;
      if (wall1 < wall0) { const bi = tv.builds.findIndex(b => b.key === 'muur'); if (bi >= 0) tv.builds.splice(bi, 1); }
      if (won1 < won0) { const bi = tv.builds.findIndex(b => b.key === 'wonder'); if (bi >= 0) tv.builds.splice(bi, 1); note(S, tv.owner, `Rammen hebben je wereldwonder beschadigd (niveau ${won1})!`, 'bad'); }
    }
    let carry = 0;
    for (const k in m.units) carry += m.units[k] * UNITS[k].carry;
    if (carry > 0) {
      const hid = tv.kind === 'dorp' ? hideAmt(S, tv, ap.tribe) : 0;
      const avail = {};
      for (const r of RES) avail[r] = Math.max(0, tv.res[r] - hid);
      loot = { w: 0, c: 0, i: 0, g: 0 };
      let left = carry;
      for (let pass = 0; pass < 4 && left > 0.5; pass++) {
        const open = RES.filter(r => avail[r] - loot[r] > 0.5);
        if (!open.length) break;
        const each = left / open.length;
        for (const r of open) { const take = Math.min(each, avail[r] - loot[r]); loot[r] += take; left -= take; }
      }
      for (const r of RES) { loot[r] = Math.floor(loot[r]); tv.res[r] -= loot[r]; }
    }
    if (m.mode === 'aanval' && chiefK && m.units[chiefK] > 0 && tv.kind === 'dorp' && tv.owner >= 0) {
      let drop = 0;
      for (let k = 0; k < m.units[chiefK]; k++) drop += 20 + rnd(S) * 10;
      const slots = freeSlots(S, m.owner);
      const floor = slots > 0 ? 0 : 1;
      tv.loyalty = Math.max(floor, tv.loyalty - drop);
      loy1 = tv.loyalty;
      if (floor === 1 && tv.loyalty <= 1) memo = 'Geen plek in je raadhuizen om dit dorp over te nemen.';
      if (tv.loyalty <= 0) { m.units[chiefK]--; conquered = true; }
    }
    if (tv.kind === 'oase' && m.mode === 'aanval' && !Object.values(tv.units).some(n => n > 0) && tv.owner !== m.owner) {
      const chk = canAnnex(S, av, tv);
      if (chk.ok) { annexed = true; } else memo = chk.why;
    }
    if (tv.kind === 'kamp' && isHuman(S, m.owner)) S.players[m.owner].stats.campWins++;
  } else if (isHuman(S, tv.owner)) S.players[tv.owner].stats.defended++;

  const aliveAtt = Object.values(m.units).some(n => n > 0);
  const base = {
    from: { id: av.id, name: av.name, owner: av.owner }, to: { id: tv.id, name: tv.name, owner: tv.owner },
    att: { units: attSent, lost: attLost }, loot, wall: [wall0, wall1], wonder: won1 !== won0 ? [won0, won1] : null,
    loyalty: chiefK ? [Math.round(loy0), Math.round(loy1)] : null, conquered, annexed,
  };
  if (isHuman(S, m.owner)) addReport(S, m.owner, Object.assign({}, base, {
    kind: m.mode === 'aanval' ? 'aanval' : 'plunder', title: `${m.mode === 'aanval' ? 'Aanval' : 'Plundering'} op ${tv.name}`, win,
    def: aliveAtt ? { units: defHad, lost: defLost } : null, note: memo }));
  if (isHuman(S, tv.owner)) addReport(S, tv.owner, Object.assign({}, base, {
    kind: 'verdediging', title: `${av.name} viel ${tv.name} aan`, win: !win, def: { units: defHad, lost: defLost }, note: '' }));
  if (annexed) annex(S, av, tv);
  if (conquered) conquer(S, tv, m.owner);
  sendHome(S, m, tv, m.units, loot);
}

function annex(S, v, o) {
  const prev = o.owner;
  o.owner = v.owner; o.parent = v.id; o.units = {};
  refreshOases(S);
  if (isHuman(S, v.owner)) { S.players[v.owner].stats.oases++; note(S, v.owner, `${v.name} heeft een oase ingenomen: ${bonusText(o.bonus)}`, 'good', { big: true }); }
  if (prev >= 0 && prev !== v.owner) note(S, prev, `${S.players[v.owner].name} heeft jouw oase ingenomen.`, 'bad');
}
function bonusText(b) { return Object.keys(b).map(r => `+${Math.round(b[r] * 100)}% ${RES_NAME[r].toLowerCase()}`).join(', '); }

function scout(S, m, av, tv) {
  const k0 = Object.keys(m.units).find(k => UNITS[k].role === 'spy');
  const n = k0 ? m.units[k0] : 0;
  const a = n * 35 * smith(av);
  let dn = 0;
  for (const k in tv.units) if (UNITS[k].role === 'spy') dn += tv.units[k];
  const d = dn * 20 * smith(tv);
  const f = d <= 0 ? 0 : (a > d ? p15(d / a) : 1);
  const lost = applyLoss(S, m.units, f);
  const ok = (m.units[k0] || 0) > 0;
  if (isHuman(S, m.owner)) {
    S.players[m.owner].stats.spies++;
    const info = ok ? {
      res: { w: Math.floor(tv.res.w), c: Math.floor(tv.res.c), i: Math.floor(tv.res.i), g: Math.floor(tv.res.g) },
      units: Object.assign({}, tv.units), b: Object.assign({}, tv.b), loyalty: Math.round(tv.loyalty),
      fields: tv.fields.reduce((s, l) => s + l, 0), hide: tv.kind === 'dorp' ? hideAmt(S, tv, S.players[m.owner].tribe) : 0,
    } : null;
    addReport(S, m.owner, { kind: 'verkenning', title: `Verkenning van ${tv.name}`, win: ok,
      from: { id: av.id, name: av.name, owner: av.owner }, to: { id: tv.id, name: tv.name, owner: tv.owner },
      att: { units: { [k0]: n }, lost }, spy: info });
  }
  if (isHuman(S, tv.owner) && dn > 0) {
    addReport(S, tv.owner, { kind: 'verkend', title: `${av.name} verkende ${tv.name}`, win: !ok,
      from: { id: av.id, name: av.name, owner: av.owner }, to: { id: tv.id, name: tv.name, owner: tv.owner },
      att: { units: { [k0]: n }, lost } });
  }
  sendHome(S, m, tv, m.units, null);
}

function sendHome(S, m, tv, units, loot) {
  const clean = {};
  let total = 0;
  for (const k in units) if (units[k] > 0) { clean[k] = units[k]; total += units[k]; }
  if (!total) return;
  const home = S.villages[m.from];
  if (!home || home.owner !== m.owner) return;
  const dur = travelTime(tv, home, clean);
  const mv = { id: S.nextId++, owner: m.owner, from: tv.id != null ? tv.id : -1, to: home.id, units: clean, mode: 'terug', start: S.t, arrive: S.t + dur,
    loot: loot && sumRes(loot) > 0 ? loot : null };
  if (tv.id == null) { mv.fx = tv.x; mv.fy = tv.y; }
  S.moves.push(mv);
}

function conquer(S, tv, newOwner) {
  const oldOwner = tv.owner, oldP = S.players[oldOwner], np = S.players[newOwner];
  const wasCap = oldP && oldP.alive && oldP.capital === tv.id;
  const take = v => {
    v.owner = newOwner; v.units = {}; v.builds = []; v.queue = []; v.train = emptyTrain(); v.loyalty = 30;
    if (v.b.wonder) v.b.wonder = 0;
    for (const o of S.villages) if (o.kind === 'oase' && o.parent === v.id) o.owner = newOwner;
  };
  take(tv);
  np.conquered++;
  if (wasCap) {
    oldP.alive = false;
    for (const v of S.villages) if (v.kind === 'dorp' && v.owner === oldOwner) take(v);
    for (const o of S.villages) if (o.kind === 'oase' && o.owner === oldOwner) { o.owner = -1; o.parent = -1; }
    S.moves = S.moves.filter(mm => mm.owner !== oldOwner);
    note(S, newOwner, `${oldP.name} is verslagen! Zijn dorpen zijn nu van jou.`, 'good', { big: true });
    note(S, oldOwner, `Je hoofddorp ${tv.name} is veroverd door ${np.name}. Je bent verslagen.`, 'bad', { big: true });
    for (const h of S.players) {
      if (!h.human || h.id === newOwner || h.id === oldOwner) continue;
      note(S, h.id, `${np.name} heeft ${oldP.name} verslagen.`, 'info');
      addReport(S, h.id, { kind: 'nieuws', title: `${np.name} versloeg ${oldP.name}`, win: null, from: null, to: { id: tv.id, name: tv.name, owner: newOwner } });
    }
  } else {
    note(S, newOwner, `${tv.name} is veroverd en is nu jouw dorp!`, 'good', { big: true, village: tv.id });
    note(S, oldOwner, `Je dorp ${tv.name} is veroverd door ${np.name}.`, 'bad', { big: true });
  }
  refreshOases(S);
}

function addReport(S, pid, r) {
  r.id = S.nextId++; r.t = S.t; r.pid = pid;
  S.reports.unshift(r);
  let n = 0;
  for (let k = 0; k < S.reports.length; k++) if (S.reports[k].pid === pid && ++n > 50) { S.reports.splice(k, 1); break; }
  if (r.kind !== 'nieuws') note(S, pid, r.title + (r.win == null ? '' : r.win ? ' — gewonnen' : ' — verloren'), r.win ? 'good' : 'bad', { report: r.id });
}

/* ---------- neutrale plekken ---------- */
function campTick(S, v) {
  const C = CAMP[v.lvl];
  const target = Math.round(C.rovers * (1 + S.t / 1500));
  const cur = v.units.rover || 0;
  if (cur < target) v.units.rover = cur + Math.max(1, Math.ceil((target - cur) * 0.12));
  const cap = C.res * (1 + S.t / 1200);
  for (const r of RES) v.res[r] = Math.min(cap, v.res[r] + cap * 0.05);
}
function oasisTick(S, o) {
  const C = OASIS[o.lvl];
  const cap = C.res * (1 + S.t / 1500);
  for (const r of RES) o.res[r] = Math.min(cap, o.res[r] + cap * 0.04);
  if (o.owner >= 0) return;
  const g = 1 + S.t / 1800;
  for (const k in C.animals) {
    const target = Math.round(C.animals[k] * g), cur = o.units[k] || 0;
    if (cur < target) o.units[k] = cur + Math.max(1, Math.ceil((target - cur) * 0.08));
  }
}

/* ---------- simulatie ---------- */
function advance(S, dt) {
  while (dt > 1e-9 && !S.over) {
    const d = Math.min(1, dt, GAME_LEN - S.t + 1e-6);
    dt -= d;
    step(S, Math.max(d, 1e-6));
  }
}
function step(S, dt) {
  S.t += dt;
  for (const v of S.villages) {
    if (v.kind !== 'dorp' || v.owner < 0) continue;
    economy(S, v, dt);
    if (v.builds.length) processBuilds(S, v);
    if (isHuman(S, v.owner)) {
      if (v.queue && v.queue.length) startQueued(S, v);
      steward(S, v);
      if (v.repeat && assist(S).repeat) repeatTraining(S, v);
    }
    processTraining(S, v);
  }
  processMoves(S);
  if (!S.wonderOpen && S.t >= GAME_LEN * 0.35) {
    S.wonderOpen = true;
    noteAll(S, 'De bouwplannen voor het wereldwonder zijn gevonden! Bouw het in je hoofddorp (Hoofdgebouw 10).', 'good', { big: true });
  }
  if (S.t >= S.nextSlow) {
    S.nextSlow = S.t + 15;
    for (const v of S.villages) { if (v.kind === 'kamp') campTick(S, v); else if (v.kind === 'oase') oasisTick(S, v); }
    relTick(S);
  }
  for (const p of S.players) {
    if (p.human || !p.alive || S.t < p.ai.next) continue;
    p.ai.next = S.t + 3 + rnd(S) * 3;
    aiThink(S, p);
  }
  if (assist(S).autoQuest && S.t >= (S.nextQ || 0)) {
    S.nextQ = S.t + 1;
    for (const p of S.players) {
      if (!p.human || !p.alive) continue;
      for (let k = 0; k < 3; k++) {
        const st = questState(S, p.id);
        if (!st || !st.done) break;
        claimQuest(S, p.id, p.capital);
        note(S, p.id, `Doel behaald: ${st.q.t}. Beloning ontvangen!`, 'good', { quest: true });
      }
    }
  }
  checkEnd(S);
}
function relTick(S) {
  for (const p of S.players) {
    if (p.human || !p.alive) continue;
    for (const h of S.players) {
      if (!h.human || !h.alive) continue;
      const r = S.rel[relKey(h.id, p.id)];
      if (!r) continue;
      const base = (PERS[p.ai.pers] ? PERS[p.ai.pers].base : 0) + (r.st === 'oorlog' ? -25 : r.st === 'bond' ? 15 : 0);
      r.att += (base - r.att) * 0.012;
      if (r.st === 'vrede' && r.att < -30) { r.st = 'neutraal'; note(S, h.id, `${p.name} heeft de vrede opgezegd!`, 'bad'); }
      if (r.st === 'neutraal' && r.att < -45) { r.st = 'oorlog'; note(S, h.id, `${p.name} verklaart je de oorlog!`, 'bad'); }
    }
  }
}

// S.over is voor iedereen hetzelfde; de interface vertaalt het naar "gewonnen" of "verloren" voor jou
function checkEnd(S) {
  if (S.over) return;
  if (!S.players.some(p => p.human && p.alive)) { S.over = { kind: 'dood', win: [], t: S.t }; return; }
  const w = S.villages.find(v => v.kind === 'dorp' && (v.b.wonder || 0) >= 20);
  if (w) { S.over = { kind: 'wonder', win: [w.owner], t: S.t }; return; }
  const alive = S.players.filter(p => p.alive), aliveH = alive.filter(p => p.human);
  if (alive.length < S.players.length && aliveH.every(h => alive.every(q => q.id === h.id || relOf(S, h.id, q.id).st === 'bond'))) {
    S.over = { kind: 'bond', win: aliveH.map(p => p.id), t: S.t }; return;
  }
  if (S.t >= GAME_LEN) { const rk = ranking(S); S.over = { kind: 'tijd', win: [rk[0].id], t: S.t }; }
}
// uitslag voor één speler: { result: 'gewonnen' | 'verloren' | 'tijd', reason, place }
function outcome(S, pid) {
  const o = S.over;
  if (!o) return null;
  const P = S.players[pid], won = o.win.includes(pid);
  const rk = ranking(S), place = rk.findIndex(r => r.id === pid) + 1;
  if (o.kind === 'legacy') return { result: won ? 'gewonnen' : o.reason && /tijd/i.test(o.reason) ? 'tijd' : 'verloren', reason: o.reason || '', place };
  if (o.kind === 'dood') return { result: 'verloren', reason: 'Je hoofddorp is veroverd.', place };
  if (o.kind === 'wonder') return won ? { result: 'gewonnen', reason: 'Jouw wereldwonder is voltooid. Je naam leeft voort!', place }
    : { result: 'verloren', reason: `${S.players[o.win[0]].name} heeft het wereldwonder voltooid.`, place };
  if (o.kind === 'bond') {
    if (!won) return { result: 'verloren', reason: P && !P.alive ? 'Je hoofddorp is veroverd.' : 'Je bent verslagen.', place };
    const others = S.players.filter(p => p.alive && p.id !== pid);
    if (!others.length) return { result: 'gewonnen', reason: 'Alle tegenstanders zijn verslagen!', place };
    if (o.win.length > 1) return { result: 'gewonnen', reason: 'Samen met je bondgenoten heb je alle vijanden verslagen. Het rijk is van jullie!', place };
    return { result: 'gewonnen', reason: 'Je vijanden zijn verslagen en de rest is je bondgenoot. Het rijk is van jou!', place };
  }
  return place === 1 ? { result: 'gewonnen', reason: 'De tijd is om en jij hebt de meeste punten!', place }
    : { result: 'tijd', reason: `De tijd is om. Je eindigt op plaats ${place}.`, place };
}

/* ---------- punten ---------- */
function popOf(v) {
  if (v.kind !== 'dorp') return 0;
  let s = 0;
  for (const l of v.fields) s += l * 2;
  for (const k in v.b) if (k !== 'wonder') s += (v.b[k] || 0) * 3;
  return s;
}
function score(S, p) {
  let s = p.att + p.def + p.conquered * 250;
  for (const v of S.villages) if (v.owner === p.id && v.kind === 'dorp') s += popOf(v) + (v.b.wonder || 0) * 60;
  return Math.round(s);
}
function ranking(S) {
  return S.players.map(p => {
    const vs = ownVillages(S, p.id);
    return { id: p.id, name: p.name, color: p.color, alive: p.alive, score: score(S, p), tribe: p.tribe,
      pop: vs.reduce((s, v) => s + popOf(v), 0), att: Math.round(p.att), def: Math.round(p.def), villages: vs.length,
      wonder: vs.reduce((m, v) => Math.max(m, v.b.wonder || 0), 0), human: !!p.human };
  }).sort((a, b) => (b.alive - a.alive) || (b.score - a.score));
}

/* ---------- computertegenstanders ---------- */
function armyPower(v) {
  let off = 0, def = 0;
  for (const k in v.units) {
    const u = UNITS[k], n = v.units[k];
    if (u.role === 'off' || u.role === 'cav') off += n * u.att; else if (u.role === 'def') def += n * (u.di + u.dc) / 2;
  }
  return { off, def };
}

function aiThink(S, p) {
  const vs = ownVillages(S, p.id);
  if (!vs.length) return;
  const D = DIFFS[S.diff], P = PERS[p.ai.pers], prog = S.t / GAME_LEN;
  const ms = Math.min(0.9, P.mil * D.mil * (0.7 + prog * 0.6));
  for (const v of vs) {
    const isCap = v.id === p.capital;
    const keepSave = isCap && p.ai.save ? 0.6 : 0;
    if (isCap) aiWonder(S, v, p, D, prog);
    if (S.t > 90 && rnd(S) < ms) {
      aiTrain(S, v, p, D, P, prog, 0.85);
      for (let k = 0; k < 2 && aiBuilders(v) < 2; k++) if (!aiBuild(S, v, p, D, P, prog, keepSave)) break;
    } else {
      for (let k = 0; k < 2 && aiBuilders(v) < 2; k++) if (!aiBuild(S, v, p, D, P, prog, S.t < 90 ? 0 : keepSave || 0.25)) break;
      aiTrain(S, v, p, D, P, prog, 0.35);
    }
    if (S.t >= (v.nextAtk || p.ai.nextAtk)) aiAttack(S, v, p, D, P, prog);
  }
  aiExpand(S, p, D, prog);
}
function aiBuilders(v) { return v.builds.filter(b => b.key !== 'wonder').length; }

function aiWonder(S, v, p, D, prog) {
  if (!p.ai.wonder || !S.wonderOpen || (v.b.hoofdgebouw || 0) < 10) return;
  const inf = buildInfo(S, v, 'b', 'wonder');
  if (inf.ok) startBuild(S, v, 'b', 'wonder');
}

function aiBuild(S, v, p, D, P, prog, keep) {
  const pm = prodPerMin(S, v);
  const cropNet = pm.g - pm.up;
  const cR = capRes(v), cG = capCrop(v);
  const fill = Math.max(v.res.w, v.res.c, v.res.i) / cR, fillG = v.res.g / cG;
  const C = [];
  const avg = (pm.w + pm.c + pm.i) / 3, avgS = (v.res.w + v.res.c + v.res.i) / 3;
  for (let i = 0; i < 12; i++) {
    const r = FIELD_TYPES[i];
    const sf = Math.max(0.6, Math.min(2, Math.sqrt((avgS + 200) / (v.res[r] + 200))));
    const need = r === 'g' ? (cropNet < pm.g * 0.3 ? 2.2 : 0.85) : sf * avg / Math.max(pm[r], 1);
    C.push({ kind: 'f', key: i, s: P.eco * need * 2 / (1 + v.fields[i] * 0.18) });
  }
  const hg = v.b.hoofdgebouw || 0, isCap = v.id === p.capital;
  const age = Math.max(0, (S.t - (v.founded || 0)) / GAME_LEN);
  const pr = isCap ? prog : Math.min(prog, age * 1.4);
  const want = {
    hoofdgebouw: 2 + 11 * pr * P.eco,
    opslag: 1 + 9 * pr,
    graanschuur: 6 * pr,
    kazerne: S.t > 90 ? 1 + 8 * pr : 0,
    smederij: S.t > 360 ? 1 + 7 * pr : 0,
    stal: S.t > 540 ? 1 + 8 * pr : 0,
    werkplaats: S.t > 1100 && P.off >= 0.5 && isCap ? 1 + 4 * pr : 0,
    schuilplaats: 1 + 4 * Math.min(pr * 3, 1),
    muur: P.wall * (1 + 14 * pr),
    raadhuis: isCap && prog > 0.12 ? 3 + 5 * prog : 0,
  };
  if (isCap && (D.chiefs || p.ai.wonder) && prog > 0.3) { want.hoofdgebouw = Math.max(want.hoofdgebouw, p.ai.wonder ? 10.5 : 8.5); want.opslag = Math.max(want.opslag, 5.5); }
  if (isCap && p.ai.wonder && S.wonderOpen) {
    const wl = (v.b.wonder || 0) + 1, need = bldCost('wonder', Math.min(20, wl)).w;
    let lv = v.b.opslag || 0; while (capAt(lv) < need && lv < 20) lv++;
    want.opslag = Math.max(want.opslag, lv + 0.5); want.graanschuur = Math.max(want.graanschuur, lv + 0.5);
  }
  for (const k in want) {
    const lvl = v.b[k] || 0;
    if (lvl >= want[k] || lvl >= BLD[k].max) continue;
    let s = 0.5 + Math.min(3, want[k] - lvl) * 0.45;
    if (k === 'opslag' && fill > 0.85) s += 3;
    if (k === 'graanschuur' && fillG > 0.85) s += 3;
    C.push({ kind: 'b', key: k, s });
  }
  C.sort((a, b) => b.s - a.s);
  for (let j = 0; j < Math.min(5, C.length); j++) {
    const c = C[j];
    let slot = null;
    if (c.kind === 'b' && !BLD[c.key].fixed && !v.slots.includes(c.key)) { slot = v.slots.indexOf(null); if (slot < 0) continue; }
    const inf = buildInfo(S, v, c.kind, c.key, slot);
    if (inf.ok && RES.every(r => v.res[r] * (1 - keep) >= inf.cost[r])) { startBuild(S, v, c.kind, c.key, slot); return true; }
    if (inf.ok) continue;
    if (j === 0 && inf.reason === 'geld' && rnd(S) < 0.4) return false;
  }
  return false;
}

function aiTrain(S, v, p, D, P, prog, share) {
  if (S.t < 60) return;
  const pm = prodPerMin(S, v);
  const net = pm.g - pm.up;
  const incoming = S.moves.some(m => m.to === v.id && m.mode !== 'terug' && m.owner !== p.id && m.arrive - S.t < 120);
  if (incoming) share = Math.min(1, share * 1.8);
  const t = p.tribe;
  const R = role => roleUnit(t, role);
  const avail = k => !missingReq(v, UNITS[k].req).length;
  const { off, def } = armyPower(v);
  const wantOff = incoming ? 0.1 : P.off;
  const ai = p.ai, isCap = v.id === p.capital;
  if (isCap && !incoming && !ai.save && S.t > (ai.saveCool || 0)) {
    if (ai.expanded < D.expand && prog > 0.12 && freeSlots(S, p.id) > 0 && avail('kolonist') && countRole(S, p.id, 'settler') < 3) ai.save = { until: S.t + 300, role: 'settler' };
    else if (D.chiefs && avail(R('chief')) && countRole(S, p.id, 'chief') < 3 && prog > 0.4 && freeSlots(S, p.id) > 0) ai.save = { until: S.t + 240, role: 'chief' };
  }
  if (ai.save && (typeof ai.save !== 'object' || S.t > ai.save.until || incoming)) { ai.save = 0; ai.saveCool = S.t + 200; }
  const order = [];
  if (isCap && ai.save) order.push(R(ai.save.role));
  else {
    if (avail(R('spy')) && countRole(S, p.id, 'spy') < 3 * ownVillages(S, p.id).length) order.push(R('spy'));
    if (avail(R('ram')) && P.off >= 0.5 && countRole(S, p.id, 'ram') < 2 + Math.floor(prog * 8) && rnd(S) < 0.3) order.push(R('ram'));
    if (off / (off + def + 1) < wantOff) {
      if (avail(R('cav')) && rnd(S) < 0.55) order.push(R('cav'));
      if (avail(R('off'))) order.push(R('off'));
    }
    if (avail(R('def'))) order.push(R('def'));
    if (avail(R('off')) && !order.includes(R('off'))) order.push(R('off'));
  }
  for (const u of order) {
    if (!u || !UNITS[u]) continue;
    const d = UNITS[u];
    const q = v.train[d.bld];
    const queued = q.length ? q[q.length - 1].end - S.t : 0;
    if (queued > 90) continue;
    const big = d.role === 'chief' || d.role === 'settler';
    const sh = big ? 1 : share;
    let n = Infinity;
    for (const r of RES) {
      const reserve = big ? 0 : capOf(v, r) * (r === 'g' ? 0.08 : 0.05);
      n = Math.min(n, Math.floor(Math.max(0, v.res[r] - reserve) * sh / d.cost[r]));
    }
    if (d.role === 'chief') n = Math.min(n, 1);
    if (d.role === 'settler') n = Math.min(n, 3 - countRole(S, p.id, 'settler'));
    if (d.role === 'spy') n = Math.min(n, 3);
    n = Math.min(n, Math.ceil((120 - queued) / (d.time * trainFactor(v, d.bld))));
    n = Math.min(n, Math.floor((net - pm.g * 0.05) / d.up));
    if (n >= 1) {
      startTrain(S, v, u, n);
      if (big && (d.role === 'chief' || countRole(S, p.id, 'settler') >= 3)) { ai.save = 0; ai.saveCool = S.t + 120; }
      return;
    }
    if (big) return;
  }
}

function aiExpand(S, p, D, prog) {
  if (p.ai.expanded >= D.expand || prog < 0.12 || freeSlots(S, p.id) <= 0) return;
  for (const v of ownVillages(S, p.id)) {
    if ((v.units.kolonist || 0) < 3) continue;
    let best = null;
    for (let y = Math.max(0, v.y - 6); y <= Math.min(S.n - 1, v.y + 6); y++) for (let x = Math.max(0, v.x - 6); x <= Math.min(S.n - 1, v.x + 6); x++) {
      const dx0 = x - v.x, dy0 = y - v.y, d = Math.sqrt(dx0 * dx0 + dy0 * dy0);
      if (d < 2.5 || d > 6 || canFoundAt(S, x, y)) continue;
      let near = 99;
      for (const o of S.villages) if (o.kind === 'dorp' && o.owner !== p.id) near = Math.min(near, dist(o, { x, y }));
      if (near < 2.5) continue;
      const sc = -d + Math.min(near, 6) * 0.5 + rnd(S);
      if (!best || sc > best.sc) best = { x, y, sc };
    }
    if (best && sendArmy(S, p.id, v.id, -1, { kolonist: 3 }, 'stichten', best)) { p.ai.expanded++; return; }
  }
}

function aiAttack(S, v, p, D, P, prog) {
  const H = v.units, sm = smith(v);
  const t = p.tribe, R = role => roleUnit(t, role);
  const army = {};
  for (const k in H) if (H[k] > 0 && (UNITS[k].role === 'off' || UNITS[k].role === 'cav')) army[k] = H[k];
  const dk = R('def');
  if (P.off >= 0.6 && (H[dk] || 0) > 40) army[dk] = Math.floor(H[dk] * 0.4);
  let offI = 0, offC = 0, carry = 0;
  for (const k in army) { const u = UNITS[k], a = army[k] * u.att * sm; if (u.cav) offC += a; else offI += a; carry += army[k] * u.carry; }
  const power = offI + offC;
  const next = (lo, hi) => { v.nextAtk = S.t + lo + rnd(S) * (hi - lo); if (v.id === p.capital) p.ai.nextAtk = v.nextAtk; };
  if (power < 120) { next(40, 60); return; }
  // het menselijke doelwit: de dichtstbijzijnde levende mens (elk mens heeft een eigen relatie met deze computerspeler)
  let hp = null, hd = Infinity;
  for (const q of S.players) {
    if (!q.human || !q.alive) continue;
    const cv = S.villages[q.capital], d0 = cv ? dist(v, cv) : Infinity;
    if (d0 < hd) { hd = d0; hp = q; }
  }
  const hrel = hp ? relOf(S, hp.id, p.id) : REL0, friendly = !hp || hrel.st === 'vrede' || hrel.st === 'bond', war = hrel.st === 'oorlog';
  const hateOf = pid => P.hate * (relOf(S, pid, p.id).st === 'oorlog' ? 1.6 : 1);
  const hate = P.hate * (war ? 1.6 : 1);
  const human = hp ? S.villages[hp.capital] : null;
  const sk = R('spy');
  if (!friendly && (H[sk] || 0) >= 2 && rnd(S) < 0.2 && S.t >= D.protect && human && human.owner === hp.id)
    sendArmy(S, p.id, v.id, human.id, { [sk]: 2 }, 'verkennen');
  let best = null;
  if (!friendly && human && human.owner === hp.id && S.t >= D.protect && dist(v, human) < 14 && rnd(S) < D.camp * hate) {
    const est = defensePower(S, human, offI, offC) * (1 + (rnd(S) * 2 - 1) * D.noise);
    if (power >= est * D.campRatio) best = { tv: human, sc: 1e9, est };
  }
  for (const tv of S.villages) {
    if (best && best.sc === 1e9) break;
    if (tv.owner === p.id) continue;
    if (tv.owner >= 0 && peaceful(S, p.id, tv.owner)) continue;
    const isH = isHumanV(S, tv);
    if (isH && S.t < D.protect) continue;
    const dd = dist(v, tv);
    if (dd > 12) continue;
    const est = defensePower(S, tv, offI, offC) * (1 + (rnd(S) * 2 - 1) * D.noise);
    let val, annexWish = false;
    if (tv.kind === 'oase') {
      annexWish = tv.owner !== p.id && canAnnex(S, v, tv).ok;
      if (power < est * (annexWish ? 1.6 : D.ratio)) continue;
      val = Math.min(carry, sumRes(tv.res)) + (annexWish ? 500 : 0);
    } else {
      const ht = isH ? hateOf(tv.owner) : 0;
      if (power < est * D.ratio * (isH ? 1.15 - ht * 0.2 : 1)) continue;
      const hid = tv.kind === 'dorp' ? hideAmt(S, tv, t) : 0;
      let av = 0;
      for (const r of RES) av += Math.max(0, tv.res[r] - hid);
      val = Math.min(carry, av);
      if (isH) val += 300 * ht * (S.diff === 'makkelijk' ? 0.6 : 1);
      if (tv.kind === 'dorp' && !isH) val += 150;
    }
    const sc = val / (1 + dd * 0.18);
    if (!best || sc > best.sc) best = { tv, sc, est, annexWish };
  }
  if (!best) { next(50, 70); return; }
  const tv = best.tv, units = Object.assign({}, army);
  let mode = 'plunder';
  if (best.annexWish) mode = 'aanval';
  if (power > best.est * 2.5 && tv.kind === 'dorp') mode = 'aanval';
  const rk = R('ram'), ck = R('chief');
  if ((H[rk] || 0) > 0 && ((tv.b.muur || 0) >= 3 || (tv.b.wonder || 0) > 0) && tv.kind === 'dorp') { units[rk] = H[rk]; mode = 'aanval'; }
  if (D.chiefs && (H[ck] || 0) > 0 && tv.kind === 'dorp' && tv.owner >= 0 && power > best.est * 2 && freeSlots(S, p.id) > 0) { units[ck] = H[ck]; mode = 'aanval'; }
  sendArmy(S, p.id, v.id, tv.id, units, mode);
  const lo = D.atk[0] * P.atk, hi = D.atk[1] * P.atk;
  next(lo, hi);
}

/* ---------- doelen ---------- */
const allF = (v, l) => v.fields.every(x => x >= l);
const pstat = (S, pid, k) => (S.players[pid].stats || {})[k] || 0;
const QUESTS = [
  { t: 'Verbeter een Houthakker naar niveau 1', hint: 'Tik op een bosveld buiten de muur.', ok: (S, v) => v.fields.some((l, i) => FIELD_TYPES[i] === 'w' && l >= 1), r: { w: 60, c: 150, i: 150, g: 100 } },
  { t: 'Breng alle 12 velden naar niveau 1', hint: 'Je hebt twee bouwmeesters: gebruik ze allebei.', ok: (S, v) => allF(v, 1), r: { w: 300, c: 300, i: 300, g: 300 } },
  { t: 'Bouw een Opslagplaats', hint: 'Tik op een lege bouwplaats binnen de muur.', ok: (S, v) => (v.b.opslag || 0) >= 1, r: { w: 250, c: 250, i: 250, g: 150 } },
  { t: 'Verbeter het Hoofdgebouw naar niveau 3', hint: 'Het hoofdgebouw staat in het midden.', ok: (S, v) => (v.b.hoofdgebouw || 0) >= 3, r: { w: 300, c: 300, i: 300, g: 200 } },
  { t: 'Bouw een Kazerne', hint: 'Daar train je je eerste soldaten.', ok: (S, v) => (v.b.kazerne || 0) >= 1, r: { w: 300, c: 250, i: 350, g: 200 } },
  { t: 'Train 10 soldaten', hint: 'Open de Kazerne en kies het aantal.', ok: (S, v, pid) => countRole(S, pid, 'def') + countRole(S, pid, 'off') >= 10, r: { w: 400, c: 400, i: 300, g: 400 } },
  { t: 'Bouw de Muur naar niveau 3', hint: 'Tik op de muur rond je dorp.', ok: (S, v) => (v.b.muur || 0) >= 3, r: { w: 400, c: 400, i: 500, g: 300 } },
  { t: 'Versla een roverskamp', hint: 'Open de kaart, tik op een kamp en kies Plunderen.', ok: (S, v, pid) => pstat(S, pid, 'campWins') >= 1, r: { w: 500, c: 500, i: 500, g: 500 } },
  { t: 'Bouw een Smederij', hint: 'Nodig voor sterkere troepen en de stal.', ok: (S, v) => (v.b.smederij || 0) >= 1, r: { w: 500, c: 600, i: 800, g: 400 } },
  { t: 'Bouw een Stal', hint: 'Vereist Kazerne 3 en Smederij 1.', ok: (S, v) => (v.b.stal || 0) >= 1, r: { w: 600, c: 500, i: 600, g: 400 } },
  { t: 'Verken een tegenstander', hint: 'Train verkenners in de stal en stuur ze naar een vijand.', ok: (S, v, pid) => pstat(S, pid, 'spies') >= 1, r: { w: 600, c: 600, i: 600, g: 600 } },
  { t: 'Breng alle velden naar niveau 4', hint: 'Meer productie = groter leger.', ok: (S, v) => allF(v, 4), r: { w: 1200, c: 1200, i: 1200, g: 1000 } },
  { t: 'Bouw een Raadhuis', hint: 'Vereist Hoofdgebouw 5 en Opslagplaats 3.', ok: (S, v) => (v.b.raadhuis || 0) >= 1, r: { w: 1500, c: 1500, i: 1500, g: 1500 } },
  { t: 'Train 3 kolonisten', hint: 'In het Raadhuis. Voor een tweede dorp heb je Raadhuis 3 nodig.', ok: (S, v, pid) => countRole(S, pid, 'settler') >= 3 || ownVillages(S, pid).length > 1, r: { w: 1500, c: 1500, i: 1500, g: 1500 } },
  { t: 'Sticht een tweede dorp', hint: 'Tik op de kaart op een leeg grasveld en stuur je kolonisten.', ok: (S, v, pid) => ownVillages(S, pid).length > 1, r: { w: 2000, c: 2000, i: 2000, g: 2000 } },
  { t: 'Neem een oase in', hint: 'Hoofdgebouw 5 nodig. Val een oase binnen 3,5 velden aan tot er geen dieren meer zijn.', ok: (S, v, pid) => pstat(S, pid, 'oases') >= 1, r: { w: 1500, c: 1500, i: 1500, g: 1500 } },
  { t: 'Sluit vrede met een tegenstander', hint: 'Open Meer → Diplomatie. Een geschenk helpt.', ok: (S, v, pid) => S.players.some(q => q.id !== pid && (relOf(S, pid, q.id).st === 'vrede' || relOf(S, pid, q.id).st === 'bond')), r: { w: 1000, c: 1000, i: 1000, g: 1000 } },
  { t: 'Train een edele', hint: 'Vereist Raadhuis 5.', ok: (S, v, pid) => countRole(S, pid, 'chief') >= 1 || S.players[pid].conquered > 0, r: { w: 2500, c: 2500, i: 2500, g: 2500 } },
  { t: 'Verover een dorp', hint: 'Win aanvallen met edelen tot de loyaliteit 0 is.', ok: (S, v, pid) => S.players[pid].conquered >= 1, r: { w: 3000, c: 3000, i: 3000, g: 3000 } },
];
function questState(S, pid) {
  pid = pid || 0;
  const P = S.players[pid];
  if (!P || !P.human) return null;
  const q = QUESTS[P.quest || 0];
  if (!q) return null;
  const v = S.villages[P.capital];
  return { q, idx: P.quest || 0, done: !!v && v.owner === pid && q.ok(S, v, pid) };
}
function claimQuest(S, pid, vid) {
  pid = pid || 0;
  const st = questState(S, pid);
  if (!st || !st.done) return false;
  const P = S.players[pid];
  let v = S.villages[vid];
  if (!v || v.owner !== pid || v.kind !== 'dorp') v = S.villages[P.capital];
  addRes(v, st.q.r);
  P.quest = (P.quest || 0) + 1;
  return true;
}

/* ---------- opdrachten (ook online) ---------- */
// Elke actie van een mens is een opdracht. Alleen spelen: meteen uitvoeren. Online: op een afgesproken tick,
// in dezelfde volgorde op elke telefoon. exec geeft { ok, msg, ...} terug voor de melding bij de speler zelf.
const REASON = { bouwers: 'Bouwmeesters en wachtrij zijn vol.', geld: 'Te weinig grondstoffen.', opslag: 'Te duur voor je opslag.', req: 'Nog niet aan de vereisten voldaan.',
  bezig: 'Wordt al gebouwd.', max: 'Maximaal niveau bereikt.', plannen: 'De bouwplannen zijn nog niet gevonden.', hoofddorp: 'Alleen in je hoofddorp.', slot: 'Kies een lege bouwplaats.' };
function exec(S, pid, c) {
  const P = S.players[pid];
  if (!c || !P || !P.human) return { ok: false, msg: 'Ongeldige opdracht.' };
  if (S.over && c.k !== 'chat') return { ok: false, msg: 'Het spel is afgelopen.' };
  if (!P.alive && c.k !== 'chat') return { ok: false, msg: 'Je bent verslagen.' };
  const own = id => { const v = S.villages[id]; return v && v.kind === 'dorp' && v.owner === pid ? v : null; };
  const v = c.v != null ? own(c.v) : null;
  const needV = () => ({ ok: false, msg: 'Dit dorp is niet (meer) van jou.' });
  switch (c.k) {
    case 'build': {
      if (!v) return needV();
      const kind = c.kind === 'f' ? 'f' : 'b', key = kind === 'f' ? c.key | 0 : String(c.key);
      if (kind === 'f' ? !(key >= 0 && key < 12) : !BLD[key]) return { ok: false, msg: 'Ongeldig gebouw.' };
      const r = startBuild(S, v, kind, key, c.slot == null ? null : c.slot | 0);
      return r.ok ? { ok: true, r, name: targetName(kind, key) } : { ok: false, msg: REASON[r.reason] || 'Dat lukt nu niet.' };
    }
    case 'unq': if (!v) return needV(); return cancelQueued(S, v, c.i | 0) ? { ok: true } : { ok: false, msg: 'Niet meer in de wachtrij.' };
    case 'train': {
      if (!v) return needV();
      if (!UNITS[c.u]) return { ok: false, msg: 'Onbekende eenheid.' };
      const n = Math.max(1, Math.min(9999, c.n | 0));
      return startTrain(S, v, c.u, n) ? { ok: true, n, u: c.u } : { ok: false, msg: 'Te weinig grondstoffen.' };
    }
    case 'send': {
      if (!v) return needV();
      const units = {};
      for (const k in (c.units || {})) if (UNITS[k]) units[k] = Math.max(0, c.units[k] | 0);
      const tile = c.tile ? { x: c.tile.x | 0, y: c.tile.y | 0 } : null;
      const m = sendArmy(S, pid, v.id, c.to == null ? -1 : c.to | 0, units, c.mode, tile);
      return m ? { ok: true, m } : { ok: false, msg: S.lastError || 'Dat lukt niet.' };
    }
    case 'pull': {
      const from = own(c.from);
      if (!v || !from) return needV();
      const units = {};
      for (const k in from.units) if (from.units[k] > 0 && !UNITS[k].hidden) units[k] = from.units[k];
      const m = sendArmy(S, pid, from.id, v.id, units, 'verplaatsen');
      return m ? { ok: true, m, from: from.name } : { ok: false, msg: S.lastError || 'Geen troepen om te verplaatsen.' };
    }
    case 'focus': if (!v) return needV(); if (!FOCUS[c.f]) return { ok: false, msg: 'Onbekende richting.' }; v.focus = c.f; v.stewWant = null; return { ok: true };
    case 'repeat': {
      if (!v) return needV();
      v.repeat = v.repeat || {};
      if (!c.u) { delete v.repeat[c.b]; return { ok: true, stop: true }; }
      const U = UNITS[c.u];
      if (!U || !canTrainHere(S, v, c.u)) return { ok: false, msg: 'Ongeldige eenheid.' };
      v.repeat[U.bld] = { u: c.u, n: Math.max(1, Math.min(999, c.n | 0)) };
      return { ok: true };
    }
    case 'diplo': return diplo(S, pid, c.to | 0, c.a, c.amt, c.v);
    case 'claim': { const st = questState(S, pid); return claimQuest(S, pid, c.v) ? { ok: true, q: st.q } : { ok: false, msg: 'Dit doel is nog niet behaald.' }; }
    case 'chat': {
      const text = String(c.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) return { ok: false, msg: '' };
      S.chat = S.chat || [];
      S.chat.push({ id: S.nextId++, p: pid, to: c.to == null ? -1 : c.to | 0, text, t: S.t });
      if (S.chat.length > 150) S.chat.splice(0, S.chat.length - 150);
      if (c.to == null || c.to < 0) noteAll(S, `${P.name}: ${text}`, 'chat', { chat: true, from: pid }, pid);
      else note(S, c.to | 0, `${P.name} (privé): ${text}`, 'chat', { chat: true, from: pid });
      return { ok: true, silent: true };
    }
  }
  return { ok: false, msg: 'Onbekende opdracht.' };
}

/* ---------- online: vaste ticks ---------- */
// Elke telefoon rekent in exact dezelfde stappen. Een tick is ±1/3 s (Blitz) tot ±4 s (Episch) echte tijd.
const TICK_REAL = { blitz: 1 / 3, normaal: 1, lang: 2, episch: 4 };
function tickLen(speed) { return Math.min(1, rate(speed) * (TICK_REAL[speed] || 1)); }
function tickReal(speed) { return tickLen(speed) / rate(speed); }
// voer één tick uit: eerst de opdrachten van deze tick (al gesorteerd), dan de simulatie
function runTick(S, cmds, onResult) {
  if (cmds) for (const c of cmds) {
    const res = exec(S, c.p, c);
    if (onResult) onResult(c, res);
  }
  if (!S.over) advance(S, tickLen(S.speed));
  S.tick = (S.tick || 0) + 1;
}
// controlegetal van de spelwereld (zonder wat alleen de interface gebruikt)
const NOHASH = { savedAt: 1, created: 1, cur: 1, log: 1, lastError: 1 };
function stateJSON(S) { return JSON.stringify(S, (k, x) => (NOHASH[k] ? undefined : x)); }
function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
function stateHash(S) { return hashStr(stateJSON(S)); }

root.Veldheer = {
  VERSION, GAME_LEN, RES, RES_NAME, SPEEDS, DIFFS, PERS, TRIBES, TRIBE_KEYS, FIELD_TYPES, FIELD, FIELD_MAX, FIELD_PROD, BLD, SLOT_TYPES, TRAIN_BLD,
  UNITS, UNIT_KEYS, CAMP, OASIS, TERRAIN, QUESTS, REL,
  newGame, migrate, advance, assist, stewardOn, FOCUS, focusOf, cancelQueued, pendingLvl, rate, dist, prodPerMin, upkeepPerMin, capRes, capCrop, capOf, capAt, hideAmt, hideAt, smith, wallMult, wallPct,
  hgFactor, trainFactor, loyaltyRegen, buildInfo, startBuild, trainInfo, startTrain, canTrainHere, sendArmy, travelTime, slowest,
  fieldCost, bldCost, missingReq, afford, maxAfford, countUnits, countRole, popOf, score, ranking, questState, claimQuest, targetName,
  defensePower, sumRes, aiThink, unitsOf, roleUnit, tribeOf, ownVillages, entityAt, maxVillages, freeSlots, canFoundAt, oasisSlots, oasesOf,
  canAnnex, bonusText, diplo, relOf, peaceful, strength,
  MAX_PLAYERS, COLORS, isHuman, humans, relKey, outcome, exec, REASON, TICK_REAL, tickLen, tickReal, runTick, stateJSON, stateHash, hashStr,
};
})(typeof window !== 'undefined' ? window : globalThis);
