/* Veldheer — online sessie: iedereen rekent dezelfde wereld na.
   - Elke actie is een opdracht met een tick-nummer. Alle telefoons voeren de opdrachten van een tick
     in dezelfde volgorde uit (op sleutel), en rekenen daarna één tick verder.
   - Komt een opdracht te laat binnen (tick al voorbij), dan springt de sessie terug naar een eerdere
     momentopname en rekent opnieuw vooruit. Dat gaat snel: een heel spel narekenen kost ±1 seconde.
   - Om de minuut wordt een controlegetal vergeleken met de maker van het spel.
   Bevat geen DOM, zodat het ook in node getest kan worden. */
(function (root) {
'use strict';
const E = root.Veldheer;

const SNAP_REAL = 5;      // momentopname elke ±5 s echte tijd
const SNAP_KEEP = 90;     // ±7,5 minuut terug
const CHECK_REAL = 60;    // controlegetal elke minuut
const CONFIRM_REAL = 20;  // ...pas delen als die tick 20 s oud is
const PROTO = 2;          // versie van het opdrachtformaat (2: afzender in 'by', niet meer in 'u')

// zoals Firebase opslaat: zonder null/undefined en zonder lege objecten
function clean(v) {
  if (v === null || v === undefined) return undefined;
  if (typeof v !== 'object') return v;
  const o = {};
  for (const k in v) { const x = clean(v[k]); if (x !== undefined) o[k] = x; }
  return Object.keys(o).length ? o : undefined;
}

function Session(o) {
  this.code = o.code; this.me = o.me; this.uid = o.uid;
  this.meta = o.meta; this.net = o.net;
  this.onResult = o.onResult || null;
  this.initJSON = o.init;
  this.speed = this.meta.speed;
  this.tr = E.tickReal(this.speed);
  this.endTick = Math.ceil(E.GAME_LEN / E.tickLen(this.speed)) + 2;
  this.snapEvery = Math.max(1, Math.round(SNAP_REAL / this.tr));
  this.checkEvery = Math.max(this.snapEvery, Math.round(CHECK_REAL / this.tr / this.snapEvery) * this.snapEvery);
  this.confirm = Math.round(CONFIRM_REAL / this.tr);
  this.delay = Math.max(1, Math.ceil(0.6 / this.tr));
  this.cmds = new Map();        // sleutel → opdracht
  this.byTick = new Map();      // tick → [opdrachten] op sleutel gesorteerd
  this.snaps = [];              // [{ tick, json }] oplopend
  this.hashes = new Map();      // tick → controlegetal
  this.reported = new Set();    // sleutels waarvan de uitkomst al gemeld is
  this.dirty = null;
  this.version = 0;             // telt op als this.S door een nieuw object vervangen wordt
  this.replays = 0;
  this.S = JSON.parse(this.initJSON);
}
const P = Session.prototype;

P.slotOf = function (uid) { const s = this.meta.slots || {}; return uid in s ? s[uid] : -1; };
P.clockTick = function () {
  const m = this.meta;
  if (!m.startAt) return 0;
  const now = this.net.now();
  const paused = (m.pausedMs || 0) + (m.pausedAt ? Math.max(0, now - m.pausedAt) : 0);
  return Math.max(0, Math.floor((now - m.startAt - paused) / 1000 / this.tr));
};
P.target = function () { return Math.min(this.clockTick(), this.endTick); };
P.behind = function () { return this.S.over ? 0 : Math.max(0, this.target() - this.S.tick); };
P.paused = function () { return !!this.meta.pausedAt; };
P.stopped = function () { return !!this.meta.stop; }; // stopgezet door de beheerder

// een opdracht uit de database
P.add = function (key, c) {
  if (!c || this.cmds.has(key) || typeof c.t !== 'number' || !(c.t >= 0) || typeof c.k !== 'string') return;
  // afzender: 'by' (oude opdrachten hadden hem in 'u'); niet van die speler: negeren (op elke telefoon hetzelfde)
  if (this.slotOf(c.by != null ? c.by : c.u) !== c.p) return;
  c = Object.assign({}, c, { _k: key, t: Math.floor(c.t) });
  this.cmds.set(key, c);
  const L = this.byTick.get(c.t);
  if (L) { L.push(c); L.sort((a, b) => (a._k < b._k ? -1 : a._k > b._k ? 1 : 0)); } else this.byTick.set(c.t, [c]);
  if (c.t < this.S.tick) this.dirty = this.dirty == null ? c.t : Math.min(this.dirty, c.t);
};
P.remove = function (key) {
  const c = this.cmds.get(key);
  if (!c) return;
  this.cmds.delete(key);
  const L = this.byTick.get(c.t);
  if (L) { const i = L.indexOf(c); if (i >= 0) L.splice(i, 1); if (!L.length) this.byTick.delete(c.t); }
  if (c.t < this.S.tick) this.dirty = this.dirty == null ? c.t : Math.min(this.dirty, c.t);
};

P.replace = function (S) { this.S = S; this.version++; };
P.rollbackTo = function (t) {
  let i = this.snaps.length - 1;
  while (i >= 0 && this.snaps[i].tick > t) i--;
  if (i >= 0) {
    this.snaps.length = i + 1;
    this.replace(JSON.parse(this.snaps[i].json));
  } else {
    this.snaps.length = 0;
    if (this.base && this.base.tick <= t) this.replace(JSON.parse(this.base.json));
    else { this.base = null; this.replace(JSON.parse(this.initJSON)); }
  }
  this.replays++;
};

// reken door tot de klok (met een tijdsbudget per frame)
P.update = function (budgetMs) {
  const t0 = Date.now();
  if (this.dirty != null) { const d = this.dirty; this.dirty = null; this.rollbackTo(d); }
  const target = this.target();
  const S0 = this.S;
  let n = 0;
  while (this.S === S0 && this.S.tick < target && !this.S.over) {
    this.tick();
    if ((++n & 15) === 0 && Date.now() - t0 > budgetMs) break;
  }
  return this.behind();
};
P.tick = function () {
  const S = this.S, tk = S.tick;
  if (tk % this.snapEvery === 0) this.snapshot();
  E.runTick(S, this.byTick.get(tk), (c, res) => {
    if (c.p !== this.me || this.reported.has(c._k)) return;
    this.reported.add(c._k);
    if (this.onResult) this.onResult(c, res);
  });
};
P.snapshot = function () {
  const S = this.S, json = E.stateJSON(S);
  if (this.snaps.length && this.snaps[this.snaps.length - 1].tick >= S.tick) this.snaps.length = this.snaps.findIndex(s => s.tick >= S.tick);
  this.snaps.push({ tick: S.tick, json });
  if (this.snaps.length > SNAP_KEEP) this.snaps.splice(0, this.snaps.length - SNAP_KEEP);
  if (S.tick % this.checkEvery === 0) {
    this.hashes.set(S.tick, E.hashStr(json));
    if (this.hashes.size > 40) this.hashes.delete(this.hashes.keys().next().value);
  }
};
// controlegetal om te delen: de nieuwste tick die oud genoeg is
P.checkToShare = function () {
  let best = null;
  for (const [t, h] of this.hashes) if (t <= this.S.tick - this.confirm && (!best || t > best.tick)) best = { tick: t, h };
  return best;
};
// vergelijk met dat van een ander; geeft true bij een verschil
P.compare = function (chk) {
  if (!chk || !this.hashes.has(chk.tick)) return false;
  return this.hashes.get(chk.tick) !== chk.h;
};
// helemaal opnieuw narekenen vanaf het begin (na een verschil)
P.resync = function () { this.snaps.length = 0; this.base = null; this.hashes.clear(); this.replace(JSON.parse(this.initJSON)); this.replays++; };

// een opdracht van jezelf versturen
// De opdracht krijgt de vorige tick: jouw eigen telefoon rekent die meteen opnieuw (direct resultaat),
// de anderen doen dat zodra hij binnenkomt. Terugrekenen kost maar een paar milliseconden.
P.issue = function (c) {
  if (!this.net.connected()) return null;
  if (this.S.over || this.stopped()) return null;
  const t = Math.max(0, this.S.tick - 1);
  const cmd = clean(Object.assign({}, c, { t, p: this.me, by: this.uid }));
  const key = this.net.push(cmd);
  if (key) this.add(key, JSON.parse(JSON.stringify(cmd)));
  return key;
};
P.pending = function () {
  let n = 0;
  for (const c of this.cmds.values()) if (c.p === this.me && c.t >= this.S.tick) n++;
  return n;
};

// opslaan op het toestel: momentopname + welke opdrachten erin zitten
P.keyInfo = function (tick) {
  const keys = [];
  for (const c of this.cmds.values()) if (c.t < tick) keys.push(c._k);
  keys.sort();
  return { n: keys.length, kh: E.hashStr(keys.join(',')) };
};
P.saveData = function () {
  const S = this.S;
  const ki = this.keyInfo(S.tick);
  return { tick: S.tick, json: E.stateJSON(S), n: ki.n, kh: ki.kh };
};
// begin vanaf een opgeslagen momentopname als die bij de bekende opdrachten past
P.restore = function (d) {
  if (!d || typeof d.json !== 'string' || !(d.tick >= 0)) return false;
  const ki = this.keyInfo(d.tick);
  if (ki.n !== d.n || ki.kh !== d.kh) return false;
  try {
    const S = JSON.parse(d.json);
    if (S.tick !== d.tick) return false;
    this.base = { tick: d.tick, json: d.json };
    this.snaps.length = 0;
    this.replace(S);
    return true;
  } catch (e) { return false; }
};

Session.PROTO = PROTO;
root.VeldheerSession = Session;
})(typeof window !== 'undefined' ? window : globalThis);
