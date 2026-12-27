/* Veldheer — mobiele interface: startmenu, online lobby, HUD, panelen, opslaan en de hoofdlus. */
(function () {
'use strict';
const E = window.Veldheer, SC = window.Scene3D, N = window.VeldheerNet, Session = window.VeldheerSession;
const $ = s => document.querySelector(s);
const SAVE_KEY = 'veldheer.save.v1', PREF_KEY = 'veldheer.prefs.v1', MY_KEY = 'veldheer.mijnspellen';
let S = null, me = 0, curId = null, paused = false, view3d = 'dorp', nav = 'dorp', has3D = false, endShown = false, deadShown = false, hiddenAt = 0;
let MP = null; // online sessie (VeldheerSession) of null bij alleen spelen
const OL = { code: null, meta: null, players: {}, unsubs: [], lobbyUnsubs: [], snapAt: 0, saveAt: 0, chkAt: 0, mism: 0, open: [] };
let seenEv = 0;
const readSet = new Set();
const sheet = { kind: null, arg: null, html: null, title: null };
const forms = { train: {}, send: { target: -1, mode: 'plunder', units: {} }, chat: '' };
const prefs = Object.assign({ quality: 'hoog', naam: '' }, load(PREF_KEY) || {});
const newOpts = { name: 'Eikenhof', speed: 'normaal', diff: 'normaal', opponents: 3, tribe: 'kroon' };
const olOpts = { speed: 'normaal', diff: 'normaal', pcs: 2 };
let menuStep = 'start', confirmFn = null, menuMsg = '', loadPct = 0;

/* ---------- hulpjes ---------- */
function load(k) { try { const s = localStorage.getItem(k); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function store(k, v) { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return true; } catch (e) { return false; } }
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = id => `<svg class="ic"><use href="#i-${id}"/></svg>`;
const ROLE_IC = { def: 'speer', off: 'zwaard', spy: 'verkenner', cav: 'ruiter', ram: 'ram', chief: 'edele', settler: 'dorp', wild: 'rover' };
const uic = k => ic(window.Veldheer.UNITS[k] ? ROLE_IC[window.Veldheer.UNITS[k].role] || 'zwaard' : 'zwaard');
const num = n => Math.floor(Math.max(0, n)).toLocaleString('nl-NL');
const ME = () => S.players[me];
function cap() {
  const v = S.villages[curId];
  if (v && v.kind === 'dorp' && v.owner === me) return v;
  curId = ME().capital;
  if (has3D) SC.setPersp(me, curId);
  return S.villages[curId];
}
function setCur(id) { curId = id; if (has3D) SC.setPersp(me, curId); }
const vname = id => id >= 0 && S.villages[id] ? S.villages[id].name : '?';
const rate = () => E.rate(S.speed);
const pauses = () => E.SPEEDS[S.speed].pause;
const online = () => !!MP;
const isHost = () => !!(MP && OL.meta && N.uid === OL.meta.host);
function fmt(sec) {
  sec = Math.max(0, Math.ceil(sec));
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m < 60) return m + 'm ' + String(s).padStart(2, '0') + 's';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'u ' + String(m % 60).padStart(2, '0') + 'm';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'u';
}
const fmtGs = gs => fmt(gs / rate());
function perReal(perGm) { const ps = perGm / 60 * rate(); return pauses() ? ps * 60 : ps * 3600; }
const pu = () => pauses() ? '/min' : '/uur';
function costHtml(cost, v, n) {
  n = n || 1;
  return '<div class="costs">' + E.RES.map(r => `<span class="cost${v && v.res[r] + 1e-6 < cost[r] * n ? ' lack' : ''}">${ic(r)}${num(cost[r] * n)}</span>`).join('') + '</div>';
}
function unitsInline(u) { return Object.keys(u).filter(k => u[k] > 0).map(k => `${num(u[k])} ${E.UNITS[k].name.toLowerCase()}`).join(', ') || '—'; }
const MODE = { aanval: 'Aanval', plunder: 'Plundering', verkennen: 'Verkenning', terug: 'Terugkeer', stichten: 'Kolonisten', verplaatsen: 'Verplaatsing' };
let postTab = 'rap';
const dot = c => `<span class="dot" style="background:${c}"></span>`;

function toast(text, kind) {
  const box = $('#toasts'), d = document.createElement('div');
  d.className = 'toast ' + (kind || ''); d.textContent = text;
  box.appendChild(d);
  while (box.children.length > (document.body.classList.contains('sheet-open') ? 1 : 2)) box.firstChild.remove();
  setTimeout(() => d.remove(), 2600);
}
function modal(html) { $('#modal-card').innerHTML = html; $('#modal').classList.remove('hide'); }
function closeModal() { $('#modal').classList.add('hide'); }
function confirmBox(title, text, yes, fn) {
  confirmFn = fn;
  modal(`<h2>${esc(title)}</h2><p class="p">${esc(text)}</p><div class="btns"><button class="btn war" data-act="confirm-yes">${esc(yes)}</button><button class="btn alt" data-act="modal-close">Annuleren</button></div>`);
}

/* ---------- opdrachten: alleen meteen, online via de sessie ---------- */
function doCmd(c) {
  if (!S) return;
  if (MP) {
    if (!MP.issue(c)) { toast(MP.stopped() ? 'De beheerder heeft dit spel stopgezet.' : N.connected ? 'Dat kan nu niet.' : 'Geen verbinding. Probeer het zo opnieuw.', 'bad'); return; }
    MP.update(40); // eigen opdracht meteen uitvoeren (de uitkomst komt via onResult)
    syncMP();
    return;
  }
  onResult(c, E.exec(S, me, c));
}
function syncMP() {
  if (MP && MP.S !== S) { S = MP.S; if (has3D) { SC.swapState(S); SC.sync(); } }
}
function onResult(c, res) {
  syncMP();
  if (!S) return;
  if (!res.ok) { if (res.msg) toast(res.msg, 'bad'); }
  else switch (c.k) {
    case 'build': toast(`${res.name} ${res.r.queued ? 'staat in de wachtrij (niveau ' + res.r.next + ')' : res.r.lvl === 0 ? 'wordt gebouwd' : 'wordt niveau ' + res.r.next}`, 'good'); break;
    case 'train': toast(`${res.n} × ${E.UNITS[res.u].name} in training`, 'good'); forms.train[res.u] = 1; break;
    case 'send': {
      const tv = S.villages[c.to];
      if (c.mode === 'stichten') toast(`Kolonisten vertrokken · aankomst over ${fmtGs(res.m.arrive - S.t)}`, 'good');
      else if (c.mode === 'verplaatsen') toast(`Troepen onderweg naar ${tv.name} · ${fmtGs(res.m.arrive - S.t)}`, 'good');
      else toast(`${MODE[c.mode]} op ${tv.kind === 'oase' ? 'de oase' : tv.name} vertrokken · aankomst over ${fmtGs(res.m.arrive - S.t)}`, 'good');
      break;
    }
    case 'pull': toast(`Troepen van ${res.from} onderweg · aankomst over ${fmtGs(res.m.arrive - S.t)}`, 'good'); break;
    case 'unq': toast('Uit de wachtrij gehaald. Je krijgt je grondstoffen terug.', ''); break;
    case 'focus': { const v = S.villages[c.v]; toast(c.f === 'uit' ? `${v.name}: je bouwt nu alles zelf` : `${v.name}: de rentmeester richt zich op ${E.FOCUS[c.f].name.toLowerCase()}`, ''); break; }
    case 'repeat': { const v = S.villages[c.v]; toast(res.stop ? 'Herhalen gestopt' : `${v.name}: traint steeds ${c.n} × ${E.UNITS[c.u].name}`, res.stop ? '' : 'good'); break; }
    case 'diplo': toast(res.msg, 'good'); break;
    case 'claim': toast(`Beloning ontvangen voor “${res.q.t}”`, 'good'); break;
  }
  if (has3D && ['build', 'send', 'pull', 'unq'].includes(c.k)) SC.sync();
  if (sheet.kind) renderSheet(true);
  updateHud(); updateQuest();
}

/* ---------- opslaan ---------- */
const cloud = { ref: null, busy: false, last: '', remote: null };
function saveLocal() {
  if (!S) return;
  if (MP) { saveOnline(); return; }
  drainEvents();
  S.savedAt = Date.now(); S.cur = curId;
  S.ui = { seen: seenEv, read: [...readSet].slice(-300) };
  store(SAVE_KEY, JSON.stringify(S));
}
function saveOnline() {
  if (!MP || !OL.code) return;
  const d = MP.saveData();
  d.seen = seenEv; d.read = [...readSet].slice(-300); d.cur = curId;
  if (!store('veldheer.mp.' + OL.code, d)) {
    // vol: oude online spellen opruimen
    for (const g of myGames()) if (g.code !== OL.code) try { localStorage.removeItem('veldheer.mp.' + g.code); } catch (e) { /* leeg */ }
    store('veldheer.mp.' + OL.code, d);
  }
}
async function saveCloud() {
  if (!cloud.ref || cloud.busy || !S || MP) return;
  const json = JSON.stringify(S);
  if (json === cloud.last) return;
  cloud.busy = true;
  try {
    await cloud.ref.set({ v: 1, savedAt: S.savedAt || Date.now(), json });
    cloud.last = json; cloud.remote = { savedAt: S.savedAt, json };
  } catch (e) {
    const c = e && e.code;
    if (c && c !== 'unavailable' && c !== 'resource_exhausted') cloud.ref = null;
  }
  cloud.busy = false;
}
function saveNow() { saveLocal(); saveCloud(); }
async function initCloud() {
  try {
    const cl = window.claude;
    if (!cl || typeof cl.use !== 'function') return;
    const [db, user] = await Promise.all([cl.use('db'), cl.use('user')]);
    if (!db || !user) return;
    const id = await user.id();
    if (!id) return;
    cloud.ref = db.collection('data/users/' + id).doc('spel');
    const snap = await Promise.race([cloud.ref.get(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))]);
    if (snap && snap.exists) {
      const d = snap.data();
      if (d && typeof d.json === 'string') cloud.remote = { savedAt: +d.savedAt || 0, json: d.json };
    }
    if (!S && menuStep === 'start') renderMenu();
  } catch (e) { /* zonder cloud gewoon verder */ }
}
function pollCloud() { let n = 0; const t = setInterval(() => { if (window.claude || ++n > 20) { clearInterval(t); initCloud(); } }, 150); }
function bestSave() {
  let best = null;
  try { const s = localStorage.getItem(SAVE_KEY); if (s) { const o = JSON.parse(s); if (o && o.v >= 1 && o.v <= E.VERSION) best = o; } } catch (e) { /* leeg */ }
  if (cloud.remote) {
    try { const o = JSON.parse(cloud.remote.json); if (o && o.v >= 1 && o.v <= E.VERSION && (!best || (o.savedAt || 0) > (best.savedAt || 0))) best = o; } catch (e) { /* leeg */ }
  }
  return best && !best.over ? best : null;
}
// spel als bestand bewaren of terugzetten (alleen spelen)
function exportGame() {
  if (!S || MP) return;
  saveLocal();
  const blob = new Blob([JSON.stringify(S)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'veldheer-' + (S.villages[S.players[0].capital].name || 'spel').replace(/[^A-Za-z0-9 _-]/g, '') + '.json';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Spel opgeslagen als bestand', 'good');
}
function importGame(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const o = JSON.parse(fr.result);
      if (!o || !o.players || !o.villages || !(o.v >= 1 && o.v <= E.VERSION)) throw new Error('geen Veldheer-spel');
      store(SAVE_KEY, JSON.stringify(o));
      menuStep = 'start'; renderMenu();
      toast('Spel geïmporteerd. Tik op Doorgaan.', 'good');
    } catch (e) { toast('Dit bestand is geen Veldheer-spel.', 'bad'); }
  };
  fr.readAsText(file);
}

/* ---------- startmenu ---------- */
const DIFF_TXT = {
  makkelijk: 'Tegenstanders groeien trager, vallen zelden aan en gebruiken geen edelen.',
  normaal: 'Een eerlijke strijd. Na de beginnersbescherming kun je aanvallen verwachten.',
  moeilijk: 'Tegenstanders krijgen meer grondstoffen, beginnen sterker en vallen vaak aan.',
};
const VNAMES = ['Eikenhof', 'Lindeburg', 'Hazelburcht', 'Wilgendaal', 'Berkenrode', 'Essenwoud', 'Iepenhof', 'Beukenstein'];
function speedBtns(cur, act) {
  return Object.keys(E.SPEEDS).map(k => {
    const s = E.SPEEDS[k];
    return `<button class="${cur === k ? 'on' : ''}" data-act="${act}" data-v="${k}"><b>${s.name}</b><span>${s.desc}${act === 'opt-speed' ? ' · ' + (s.pause ? 'pauzeert' : 'loopt door') : ''}</span></button>`;
  }).join('');
}
function tribeBtns(cur, act) {
  return E.TRIBE_KEYS.map(k => { const t = E.TRIBES[k]; return `<button class="${cur === k ? 'on' : ''}" data-act="${act}" data-v="${k}"><b>${t.name}</b><span>${t.desc}</span><span class="perk">${t.perks.join(' · ')}</span></button>`; }).join('');
}
function renderMenu() {
  const m = $('#menu');
  $('#screen').classList.toggle('wide', menuStep !== 'start');
  if (menuStep === 'nieuw') {
    const df = Object.keys(E.DIFFS).map(k => `<button class="${newOpts.diff === k ? 'on' : ''}" data-act="opt-diff" data-v="${k}">${E.DIFFS[k].name}</button>`).join('');
    m.innerHTML = `
      <div class="card"><h3>Naam van je dorp</h3><input class="field" id="f-name" maxlength="24" value="${esc(newOpts.name)}" autocomplete="off"></div>
      <div class="card"><h3>Kies je volk</h3><div class="opt one">${tribeBtns(newOpts.tribe, 'opt-tribe')}</div></div>
      <div class="card"><h3>Speelduur</h3><div class="opt">${speedBtns(newOpts.speed, 'opt-speed')}</div><p class="sub" style="margin:8px 0 0">Blitz en Normaal pauzeren als je de app sluit. Lang en Episch lopen door, zoals Travian: kom af en toe kijken.</p></div>
      <div class="card"><h3>Moeilijkheid</h3><div class="seg">${df}</div><p class="sub" style="margin:0">${DIFF_TXT[newOpts.diff]}</p></div>
      <div class="card"><h3>Computertegenstanders</h3><div class="step" style="margin:0"><button data-act="opt-opp" data-d="-1" aria-label="Minder">−</button><output>${newOpts.opponents}</output><button data-act="opt-opp" data-d="1" aria-label="Meer">+</button><span class="sub">Meer tegenstanders = grotere kaart</span></div></div>
      <button class="btn go wide" data-act="start">Begin het spel</button>
      <button class="btn alt wide" data-act="menu-back">Terug</button>`;
    return;
  }
  if (menuStep === 'online') return renderOnlineHome(m);
  if (menuStep === 'online-nieuw') return renderOnlineNew(m);
  if (menuStep === 'lobby') return renderLobby(m);
  if (menuStep === 'beheer') return renderAdmin(m);
  if (menuStep === 'laden') {
    m.innerHTML = `<div class="card"><h3>${esc(menuMsg || 'Bezig…')}</h3><div class="prog" style="margin-top:10px"><s style="width:${Math.round(loadPct * 100)}%"></s></div></div>
      <button class="btn alt wide" data-act="ol-cancel">Annuleren</button>`;
    return;
  }
  if (menuStep === 'fout') {
    m.innerHTML = `<div class="warn">${esc(menuMsg)}</div><button class="btn alt wide" data-act="ol-home">Terug</button>`;
    return;
  }
  const sv = bestSave();
  let cont = '';
  if (sv) {
    const left = (E.GAME_LEN - sv.t) / E.rate(sv.speed);
    cont = `<button class="btn go wide" data-act="continue" style="min-height:58px;flex-direction:column;gap:0"><span>Doorgaan</span><span style="font-size:12.5px;opacity:.9">${esc(sv.villages[sv.players[0].capital].name)} · ${E.TRIBES[sv.players[0].tribe || 'woud'].name} · ${E.SPEEDS[sv.speed].name} · nog ${fmt(left)}</span></button>`;
  }
  const mg = myGames().filter(g => g.status !== 'klaar').length;
  m.innerHTML = `${cont}<button class="btn wide${sv ? ' alt' : ''}" data-act="new-open" style="min-height:54px">Nieuw spel tegen de computer</button>
    <button class="btn wide alt" data-act="ol-home" style="min-height:54px">${ic('zwaarden')}Samen spelen (online)${mg ? ` · ${mg}` : ''}</button>
    <p class="fine">Je voortgang wordt op dit toestel bewaard${cloud.ref ? ' en in je Claude-account' : ''}. <a href="#" data-act="import">Spel importeren</a>${N && N.configured() ? ' · <a href="#" data-act="bh-open">Beheer</a>' : ''}</p>
    <input type="file" id="f-import" accept=".json,application/json" class="hide">`;
}

/* ---------- online: menu en lobby ---------- */
function myGames() { return (load(MY_KEY) || []).filter(g => g && g.code); }
function saveMyGame(code, info) {
  const L = myGames().filter(g => g.code !== code);
  L.unshift(Object.assign({ code, at: Date.now() }, info));
  store(MY_KEY, L.slice(0, 12));
}
function dropMyGame(code) { store(MY_KEY, myGames().filter(g => g.code !== code)); try { localStorage.removeItem('veldheer.mp.' + code); } catch (e) { /* leeg */ } }
function naam() { return (prefs.naam || '').trim(); }
function olFail(msg) { olStop(); menuStep = 'fout'; menuMsg = msg; renderMenu(); }
function needName() {
  const el = $('#f-naam');
  if (el) { prefs.naam = el.value.trim().slice(0, 18); store(PREF_KEY, prefs); }
  if (!naam()) { toast('Vul eerst je naam in.', 'bad'); if (el) el.focus(); return false; }
  return true;
}
function renderOnlineHome(m) {
  if (!N || !N.configured()) {
    m.innerHTML = `<div class="card"><h3>Online spelen is nog niet ingesteld</h3><p class="p">De maker van deze site moet eerst een gratis Firebase-project koppelen in <b>config.js</b>.</p></div><button class="btn alt wide" data-act="menu-back">Terug</button>`;
    return;
  }
  const mine = myGames().map(g => `<button class="li" data-act="ol-open" data-code="${esc(g.code)}"><span class="uic">${ic(g.status === 'lobby' ? 'tijd' : 'dorp')}</span><span class="grow"><span class="tt">${esc(g.village || g.code)}</span><br><span class="sub">Code ${esc(g.code)} · ${esc(E.SPEEDS[g.speed] ? E.SPEEDS[g.speed].name : '')}${g.status === 'lobby' ? ' · wacht op start' : ''}</span></span><span class="r">${ic('pijl')}</span></button>`).join('');
  m.innerHTML = `
    <div class="card"><h3>Jouw naam</h3><input class="field" id="f-naam" maxlength="18" value="${esc(prefs.naam || '')}" placeholder="Bijvoorbeeld Jeroen" autocomplete="off"></div>
    ${mine ? `<div class="card"><h3>Mijn online spellen</h3><div class="list">${mine}</div></div>` : ''}
    <button class="btn go wide" data-act="ol-new">Nieuw online spel maken</button>
    <div class="card"><h3>Meedoen met een code</h3><div class="row" style="gap:8px"><input class="field grow" id="f-code" maxlength="6" placeholder="ABCDE" autocomplete="off" style="text-transform:uppercase;letter-spacing:3px"><button class="btn" data-act="ol-join">Meedoen</button></div></div>
    <div class="card"><h3>Open spellen</h3><div id="ol-open" class="list">${openList()}</div></div>
    <button class="btn alt wide" data-act="menu-back">Terug</button>`;
  watchOpen();
}
function openList() {
  if (!N.ready) return '<p class="sub">Verbinden…</p>';
  const L = OL.open;
  if (!L.length) return '<p class="sub">Er wacht nu geen spel op spelers. Maak er zelf een en deel de link.</p>';
  return L.map(g => `<button class="li" data-act="ol-joincode" data-code="${esc(g.code)}"><span class="uic">${ic('zwaarden')}</span><span class="grow"><span class="tt">Spel van ${esc(g.hostName || '?')}</span><br><span class="sub">${esc(E.SPEEDS[g.speed] ? E.SPEEDS[g.speed].name : '')} · ${esc(E.DIFFS[g.diff] ? E.DIFFS[g.diff].name : '')} · ${g.pcs || 0} computer${g.pcs === 1 ? '' : 's'}${g.n ? ` · ${g.n} speler${g.n > 1 ? 's' : ''}` : ''}</span></span><span class="r">Meedoen</span></button>`).join('');
}
function watchOpen() {
  if (OL.openUnsub) return;
  N.init().then(() => {
    if (OL.openUnsub || (menuStep !== 'online')) { const el = $('#ol-open'); if (el) el.innerHTML = openList(); return; }
    OL.openUnsub = N.watch('lobby', all => {
      const now = N.now();
      OL.open = Object.keys(all || {}).map(code => Object.assign({ code }, all[code])).filter(g => g && g.created && now - g.created < 12 * 3600e3).sort((a, b) => b.created - a.created).slice(0, 20);
      const el = $('#ol-open'); if (el) el.innerHTML = openList();
    });
  }).catch(e => { const el = $('#ol-open'); if (el) el.innerHTML = `<div class="warn">${esc(e.message || 'Geen verbinding.')}</div>`; });
}
function stopOpen() { if (OL.openUnsub) { OL.openUnsub(); OL.openUnsub = null; } }
function renderOnlineNew(m) {
  const df = Object.keys(E.DIFFS).map(k => `<button class="${olOpts.diff === k ? 'on' : ''}" data-act="ol-diff" data-v="${k}">${E.DIFFS[k].name}</button>`).join('');
  m.innerHTML = `
    <div class="card"><h3>Speelduur</h3><div class="opt">${speedBtns(olOpts.speed, 'ol-speed')}</div><p class="sub" style="margin:8px 0 0">Online loopt de tijd voor iedereen door, ook als je de app sluit. De maker kan Blitz en Normaal pauzeren.</p></div>
    <div class="card"><h3>Moeilijkheid van de computers</h3><div class="seg">${df}</div></div>
    <div class="card"><h3>Computertegenstanders</h3><div class="step" style="margin:0"><button data-act="ol-pcs" data-d="-1" aria-label="Minder">−</button><output>${olOpts.pcs}</output><button data-act="ol-pcs" data-d="1" aria-label="Meer">+</button><span class="sub">Naast de mensen (max. ${E.MAX_PLAYERS} spelers samen)</span></div></div>
    <button class="btn go wide" data-act="ol-create">Maak het spel</button>
    <button class="btn alt wide" data-act="ol-home">Terug</button>`;
}
function lobbyPlayers() {
  const ps = OL.players || {};
  return Object.keys(ps).map(uid => Object.assign({ uid }, ps[uid])).filter(p => p.name).sort((a, b) => (a.joined || 0) - (b.joined || 0));
}
function renderLobby(m) {
  const meta = OL.meta || {}, host = meta.host === N.uid, mine = (OL.players || {})[N.uid] || {};
  const link = shareLink(OL.code);
  m.innerHTML = `
    <div class="card" style="text-align:center"><h3>Spelcode</h3><div class="bigcode">${esc(OL.code)}</div>
      <p class="sub" style="margin:4px 0 10px">Stuur de link naar je vrienden. Ze openen hem en doen meteen mee.</p>
      <div class="row" style="gap:8px;justify-content:center"><button class="btn" data-act="ol-share">${ic('pijl')}Link delen</button><button class="btn alt" data-act="ol-copy">Kopieer</button></div>
      <p class="fine" style="margin:8px 0 0;word-break:break-all">${esc(link)}</p></div>
    <div class="card"><h3>Spelers</h3><div id="ol-players" class="list">${lobbyList()}</div></div>
    <div class="card"><h3>Jouw volk</h3><div class="opt one">${tribeBtns(mine.tribe || 'kroon', 'ol-tribe')}</div></div>
    <div class="card"><h3>Naam van je dorp</h3><input class="field" id="f-dorp" maxlength="24" value="${esc(mine.village || '')}" autocomplete="off"></div>
    <div class="card"><h3>Instellingen</h3><p class="p" style="margin:0">${esc(E.SPEEDS[meta.speed] ? E.SPEEDS[meta.speed].name + ' (' + E.SPEEDS[meta.speed].desc.split(' · ')[0] + ')' : '')} · ${esc(E.DIFFS[meta.diff] ? E.DIFFS[meta.diff].name : '')} · ${meta.pcs || 0} computertegenstander${meta.pcs === 1 ? '' : 's'}</p></div>
    ${host ? `<button class="btn go wide" data-act="ol-start">Start het spel</button><p class="fine">Start zodra iedereen er is. Wie later komt, kan niet meer meedoen. Alleen de beheerder kan een spel verwijderen.</p>` : `<p class="fine">Wachten tot ${esc(meta.hostName || 'de maker')} het spel start…</p>`}
    ${host ? '<button class="btn alt wide" data-act="ol-home">Terug</button>' : '<button class="btn alt wide" data-act="ol-leave">Verlaten</button>'}`;
}
function lobbyList() {
  const meta = OL.meta || {};
  const L = lobbyPlayers();
  const rows = L.map((p, i) => `<div class="li" style="cursor:default">${dot(E.COLORS[i])}<span class="grow"><span class="tt">${esc(p.name)}${p.uid === N.uid ? ' (jij)' : ''}${p.uid === meta.host ? ' · maker' : ''}</span><br><span class="sub">${esc(E.TRIBES[p.tribe] ? E.TRIBES[p.tribe].name : '')} · ${esc(p.village || '')}</span></span></div>`).join('');
  const pcs = meta.pcs ? `<p class="sub" style="margin:6px 0 0">+ ${meta.pcs} computertegenstander${meta.pcs === 1 ? '' : 's'}</p>` : '';
  const over = L.length + (meta.pcs || 0) > E.MAX_PLAYERS ? `<div class="warn">Te veel spelers: maximaal ${E.MAX_PLAYERS} samen (mensen + computers).</div>` : '';
  return (rows || '<p class="sub">Nog niemand.</p>') + pcs + over;
}
function shareLink(code) { return location.origin + location.pathname + '?spel=' + code; }
function genCode() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 5; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }
function olStopLobby() { OL.lobbyUnsubs.forEach(f => { try { f(); } catch (e) { /* leeg */ } }); OL.lobbyUnsubs = []; }
function olStop() {
  olStopLobby(); stopOpen();
  OL.unsubs.forEach(f => { try { f(); } catch (e) { /* leeg */ } });
  OL.unsubs = [];
}
async function olCreate() {
  if (!needName()) return;
  menuStep = 'laden'; menuMsg = 'Spel maken…'; loadPct = 0.3; renderMenu();
  try {
    await N.init();
    let code = null;
    for (let k = 0; k < 6 && !code; k++) { const c = genCode(); if (!(await N.get(`games/${c}/meta`))) code = c; }
    if (!code) throw new Error('Kon geen vrije code vinden. Probeer opnieuw.');
    const meta = { host: N.uid, hostName: naam(), speed: olOpts.speed, diff: olOpts.diff, pcs: olOpts.pcs, status: 'lobby', created: N.TS, v: E.VERSION };
    await N.set(`games/${code}/meta`, meta);
    await N.set(`games/${code}/players/${N.uid}`, { name: naam(), tribe: newOpts.tribe, village: VNAMES[0], joined: N.TS });
    await N.set(`lobby/${code}`, { host: N.uid, hostName: naam(), speed: olOpts.speed, diff: olOpts.diff, pcs: olOpts.pcs, created: N.TS, n: 1 });
    saveMyGame(code, { village: VNAMES[0], speed: olOpts.speed, status: 'lobby' });
    olLobby(code);
  } catch (e) { olFail(fbErr(e)); }
}
async function olJoin(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 4) { toast('Vul een geldige code in.', 'bad'); return; }
  if (!needName()) return;
  menuStep = 'laden'; menuMsg = 'Meedoen met ' + code + '…'; loadPct = 0.3; renderMenu();
  try {
    await N.init();
    const meta = await N.get(`games/${code}/meta`);
    if (!meta) return olFail(`Er is geen spel met code ${code}.`);
    if (meta.status === 'run') {
      if (meta.slots && N.uid in meta.slots) return olLoad(code);
      return olFail('Dit spel is al begonnen. Vraag de maker om een nieuw spel.');
    }
    const ps = (await N.get(`games/${code}/players`)) || {};
    if (!(N.uid in ps)) {
      const n = Object.keys(ps).length;
      if (n + (meta.pcs || 0) >= E.MAX_PLAYERS) return olFail('Dit spel zit vol.');
      await N.set(`games/${code}/players/${N.uid}`, { name: naam(), tribe: newOpts.tribe, village: VNAMES[n % VNAMES.length], joined: N.TS });
    }
    saveMyGame(code, { village: (ps[N.uid] && ps[N.uid].village) || VNAMES[Object.keys(ps).length % VNAMES.length], speed: meta.speed, status: 'lobby' });
    olLobby(code);
  } catch (e) { olFail(fbErr(e)); }
}
function olOpen(code) {
  const g = myGames().find(x => x.code === code);
  if (g && g.status === 'run') olLoad(code); else olJoin(code);
}
function olLobby(code) {
  olStop();
  OL.code = code; OL.meta = null; OL.players = {};
  menuStep = 'lobby'; menuMsg = '';
  $('#menu').innerHTML = '<p class="fine">Laden…</p>';
  let first = true;
  OL.lobbyUnsubs.push(N.watch(`games/${code}/meta`, (meta, err) => {
    if (menuStep !== 'lobby' || OL.code !== code) return;
    if (err) return olFail(fbErr(err));
    if (!meta) { dropMyGame(code); return olFail('Dit spel is verwijderd.'); }
    OL.meta = meta;
    if (meta.status === 'run') { olStopLobby(); return olLoad(code); }
    if (first) { first = false; renderMenu(); }
  }));
  OL.lobbyUnsubs.push(N.watch(`games/${code}/players`, ps => {
    if (OL.code !== code) return;
    OL.players = ps || {};
    if (OL.meta && OL.meta.host === N.uid) N.update(`lobby/${code}`, { n: Object.keys(OL.players).length }).catch(() => {});
    if (menuStep !== 'lobby') return;
    const el = $('#ol-players');
    if (el) el.innerHTML = lobbyList(); else if (OL.meta) renderMenu();
  }));
}
async function olLeave() {
  const code = OL.code;
  olStop();
  try { await N.remove(`games/${code}/players/${N.uid}`); } catch (e) { /* toch weg */ }
  dropMyGame(code);
  OL.code = null; menuStep = 'online'; renderMenu();
}
async function olStart() {
  const meta = OL.meta, L = lobbyPlayers();
  if (!meta || meta.host !== N.uid) return;
  if (L.length + (meta.pcs || 0) > E.MAX_PLAYERS) { toast(`Maximaal ${E.MAX_PLAYERS} spelers samen.`, 'bad'); return; }
  if (L.length < 2 && !(meta.pcs > 0)) { toast('Je hebt minstens één tegenstander nodig: wacht op een speler of voeg een computer toe.', 'bad'); return; }
  const code = OL.code;
  menuStep = 'laden'; menuMsg = 'Wereld maken…'; loadPct = 0.2; renderMenu();
  try {
    const humans = L.map(p => ({ name: p.name, tribe: E.TRIBES[p.tribe] ? p.tribe : 'kroon', village: p.village || 'Dorp', uid: p.uid }));
    const S0 = E.newGame({ speed: meta.speed, diff: meta.diff, opponents: meta.pcs || 0, humans, gid: code, seed: Math.floor(Math.random() * 2147483647) });
    const slots = {};
    L.forEach((p, i) => { slots[p.uid] = i; });
    olStopLobby();
    await N.update(`games/${code}`, { init: E.stateJSON(S0), 'meta/slots': slots, 'meta/startAt': N.TS, 'meta/pausedMs': 0, 'meta/pv': Session.PROTO, 'meta/status': 'run' });
    N.remove(`lobby/${code}`).catch(() => {});
    olLoad(code);
  } catch (e) { olFail(fbErr(e)); }
}
function fbErr(e) {
  const m = (e && (e.code || e.message)) || '';
  if (/permission|PERMISSION/.test(m)) return 'Geen toegang tot de database. Kloppen de regels in Firebase (stap 3)?';
  if (/network|offline|unavailable/i.test(m)) return 'Geen verbinding met internet.';
  return e && e.message ? e.message : 'Er ging iets mis.';
}
async function olLoad(code) {
  olStop();
  menuStep = 'laden'; menuMsg = 'Spel laden…'; loadPct = 0.05; renderMenu();
  try {
    await N.init();
    let meta = await N.get(`games/${code}/meta`);
    if (meta && meta.status === 'run' && !(meta.slots && N.uid in meta.slots)) { await new Promise(r => setTimeout(r, 800)); meta = await N.get(`games/${code}/meta`); }
    if (!meta) { dropMyGame(code); return olFail('Dit spel bestaat niet meer.'); }
    if (meta.status !== 'run') return olLobby(code);
    if (!meta.slots || !(N.uid in meta.slots)) return olFail('Je doet niet mee aan dit spel.');
    if ((meta.pv || 1) > Session.PROTO) return olFail('Dit spel gebruikt een nieuwere versie van Veldheer. Sluit de app helemaal af en open hem opnieuw.');
    const init = await N.get(`games/${code}/init`);
    if (typeof init !== 'string') return olFail('De wereld van dit spel ontbreekt.');
    loadPct = 0.2; renderMenu();
    OL.code = code; OL.meta = meta; OL.mism = 0;
    const pid = meta.slots[N.uid];
    const sess = new Session({ code, me: pid, uid: N.uid, meta, init, onResult,
      net: { now: N.now, connected: () => N.connected, push: c => N.push(`games/${code}/cmds`, c) } });
    const w = N.watchChildren(`games/${code}/cmds`, (k, v) => sess.add(k, v), k => sess.remove(k));
    OL.unsubs.push(w.unsub);
    await w.ready;
    for (const k of sess.cmds.keys()) sess.reported.add(k);
    const local = load('veldheer.mp.' + code);
    if (!sess.restore(local)) sess.restore(await N.get(`games/${code}/snap`));
    let gone = false;
    OL.unsubs.push(N.watch(`games/${code}/meta`, (m, err) => {
      if (err) return;
      if (!m) { gone = true; if (MP === sess) olGone(code); return; }
      const was = sess.stopped();
      OL.meta = m; sess.meta = m;
      if (MP === sess && was !== sess.stopped()) showStopped();
    }));
    OL.unsubs.push(N.watch(`games/${code}/players`, ps => { OL.players = ps || {}; if (MP === sess) checkPeers(); }));
    OL.unsubs.push(N.presence(`games/${code}/players/${N.uid}`));
    menuMsg = 'Bijrekenen…';
    const total = Math.max(1, sess.behind());
    while (sess.behind() > 0 && menuStep === 'laden') {
      sess.update(60);
      loadPct = 0.25 + 0.75 * (1 - sess.behind() / total);
      const bar = $('#menu .prog s'); if (bar) bar.style.width = Math.round(loadPct * 100) + '%';
      await new Promise(r => setTimeout(r, 0));
    }
    if (menuStep !== 'laden') { olStop(); return; }
    if (gone) { dropMyGame(code); return olFail('Dit spel is verwijderd.'); }
    MP = sess; S = sess.S; me = pid;
    readSet.clear(); (local && local.read || []).forEach(id => readSet.add(id));
    const lastId = Math.max(0, ...((S.ev[me] || []).map(e => e.id)));
    seenEv = local && local.seen ? local.seen : lastId;
    curId = local && local.cur != null ? local.cur : null;
    saveMyGame(code, { village: S.villages[S.players[me].capital].name, speed: S.speed, status: 'run' });
    endShown = !!S.over; deadShown = !S.players[me].alive; paused = false;
    enterGame();
    const missed = (S.ev[me] || []).filter(e => e.id > seenEv && !e.minor && !e.chat);
    seenEv = lastId;
    if (MP.stopped()) showStopped();
    else if (missed.length > 2) welcomeBack(missed, null);
    else missed.forEach(e => toast(e.text, e.kind));
  } catch (e) { olFail(fbErr(e)); }
}
// de beheerder heeft het spel verwijderd terwijl je speelt
function olGone(code) {
  toMenu();
  dropMyGame(code);
  olFail('De beheerder heeft dit spel verwijderd.');
}
// de beheerder heeft het spel stopgezet of laat het weer verder gaan
function showStopped() {
  if (S.over) return;
  if (MP.stopped()) modal('<h2>Spel stopgezet</h2><p class="p" id="stopgezet">De beheerder heeft dit spel stopgezet. Je kunt de wereld nog bekijken, maar niets meer doen.</p><div class="btns"><button class="btn" data-act="quit">Naar het hoofdmenu</button><button class="btn alt" data-act="modal-close">Bekijk de wereld</button></div>');
  else { if ($('#stopgezet')) closeModal(); toast('Het spel gaat weer verder.', 'good'); }
  if (sheet.kind) renderSheet(true);
}
function welcomeBack(evs, ms) {
  const list = evs.slice(-16).map(e => `<div class="${e.kind}">${esc(e.text)}</div>`).join('');
  modal(`<h2>Welkom terug</h2><p class="p">${ms ? `Je was ${fmt(ms / 1000)} weg. ` : ''}Intussen gebeurde dit:</p><div class="evl">${list}</div><div class="btns"><button class="btn go" data-act="modal-close">Verder</button></div>`);
}
// controlegetallen vergelijken met de maker; bij een verschil opnieuw narekenen
function checkPeers() {
  if (!MP || !OL.meta) return;
  const host = OL.players[OL.meta.host];
  if (OL.meta.host === N.uid || !host || !host.chk) return;
  if (MP.compare(host.chk)) {
    OL.mism++;
    if (OL.mism === 2) { MP.resync(); toast('Je spel liep niet gelijk en wordt opnieuw berekend.', ''); }
    else if (OL.mism === 4) N.get(`games/${OL.code}/snap`).then(sn => { if (MP && MP.restore(sn)) toast('Spel gelijkgezet met de maker.', ''); OL.mism = 0; });
  } else if (MP.hashes.has(host.chk.tick)) OL.mism = 0;
}
function olTick(now) {
  if (!MP) return;
  if (now - OL.chkAt > 15000) {
    OL.chkAt = now;
    const c = MP.checkToShare();
    if (c && N.connected) N.update(`games/${OL.code}/players/${N.uid}`, { chk: c }).catch(() => {});
    checkPeers();
  }
  if (now - OL.saveAt > 20000) { OL.saveAt = now; saveOnline(); }
  if (isHost() && now - OL.snapAt > 180000 && N.connected) {
    OL.snapAt = now;
    const d = MP.saveData();
    if (d.json.length < 900000) N.set(`games/${OL.code}/snap`, d).catch(() => {});
  }
}
function olPause(on) {
  if (!isHost() || MP.stopped()) return;
  const m = OL.meta;
  if (on && !m.pausedAt) N.update(`games/${OL.code}/meta`, { pausedAt: N.TS }).catch(() => {});
  else if (!on && m.pausedAt) N.update(`games/${OL.code}/meta`, { pausedAt: null, pausedMs: (m.pausedMs || 0) + Math.max(0, N.now() - m.pausedAt) }).catch(() => {});
}

/* ---------- beheer: inloggen, spellen stopzetten en verwijderen ---------- */
const BH = { games: null, err: '', busy: false };
function bhErr(e) {
  const m = (e && (e.code || e.message)) || '';
  if (/invalid-credential|invalid-login|wrong-password|user-not-found|invalid-email/i.test(m)) return 'Gebruikersnaam of wachtwoord klopt niet.';
  if (/too-many-requests/.test(m)) return 'Te vaak geprobeerd. Wacht even en probeer het opnieuw.';
  if (/operation-not-allowed/.test(m)) return 'Inloggen met een wachtwoord staat nog niet aan in Firebase (zie BEHEER.md).';
  if (/permission/i.test(m)) return 'Dit account heeft geen beheerdersrechten, of de regels in Firebase zijn nog niet bijgewerkt (zie BEHEER.md).';
  return fbErr(e);
}
function renderAdmin(m) {
  const back = '<button class="btn alt wide" data-act="menu-back">Terug</button>';
  const err = BH.err ? `<div class="warn">${esc(BH.err)}</div>` : '';
  if (BH.busy) { m.innerHTML = `<div class="card"><h3>Beheer</h3><p class="p" style="margin:0">Bezig…</p></div>${back}`; return; }
  if (!N.admin.loggedIn()) {
    m.innerHTML = `${err}<form class="card" id="bh-form"><h3>Inloggen als beheerder</h3>
      <div style="display:grid;gap:8px"><input class="field" id="f-bh-naam" placeholder="Gebruikersnaam" aria-label="Gebruikersnaam" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false">
      <input class="field" id="f-bh-ww" type="password" placeholder="Wachtwoord" aria-label="Wachtwoord" autocomplete="current-password">
      <button class="btn go wide" type="submit">Inloggen</button></div></form>${back}`;
    return;
  }
  const rows = (BH.games || []).map(g => {
    const t = g.meta, run = t.status === 'run', code = esc(g.code);
    const st = t.stop ? 'Stopgezet' : run ? (t.pausedAt ? 'Gepauzeerd' : 'Bezig') : t.status === 'lobby' ? 'Wacht op start' : 'Onvolledig';
    const names = g.players.map(p => p && p.name).filter(Boolean).join(', ');
    const info = [E.SPEEDS[t.speed] && E.SPEEDS[t.speed].name, t.created && new Date(t.created).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ');
    return `<div class="card"><div class="row" style="gap:8px"><span class="grow"><span class="tt">${code} · ${st}</span><br><span class="sub">Spel van ${esc(t.hostName || '?')}${info ? ' · ' + esc(info) : ''}</span></span></div>
      <p class="sub" style="margin:4px 0 10px">Spelers: ${esc(names || 'geen')}</p>
      <div class="row" style="gap:8px">${run ? `<button class="btn alt grow" data-act="${t.stop ? 'bh-resume' : 'bh-stop'}" data-code="${code}">${t.stop ? 'Hervatten' : 'Stopzetten'}</button>` : ''}<button class="btn war grow" data-act="bh-del" data-code="${code}">Verwijderen</button></div></div>`;
  }).join('');
  m.innerHTML = `${err}${BH.games ? rows || '<div class="card"><p class="p" style="margin:0">Er zijn geen online spellen.</p></div>' : ''}
    <button class="btn wide" data-act="bh-open">Vernieuwen</button>
    <button class="btn alt wide" data-act="bh-logout">Uitloggen</button>${back}`;
}
// voer iets uit als beheerder en toon daarna de verse lijst
async function bhRun(fn, done) {
  if (BH.busy) return;
  BH.busy = true; BH.err = '';
  const show = () => { if (menuStep === 'beheer') renderMenu(); };
  show();
  try {
    await N.admin.init();
    if (fn) await fn();
    if (done) toast(done, 'good');
    BH.games = N.admin.loggedIn() ? (await N.admin.list()).sort((a, b) => (b.meta.created || 0) - (a.meta.created || 0)) : null;
  } catch (e) {
    BH.err = bhErr(e);
    if (e && /permission/i.test(e.code || '')) { BH.games = null; await N.admin.logout().catch(() => {}); }
  }
  BH.busy = false;
  show();
}

/* ---------- spel starten en laden ---------- */
function enterGame() {
  $('#screen').classList.add('hide');
  $('#hud').classList.remove('hide');
  $('#nav').classList.remove('hide');
  $('#no3d').classList.toggle('hide', has3D);
  document.body.classList.toggle('online', !!MP);
  buildResRow();
  if (has3D) { SC.setPersp(me, curId); SC.setState(S); }
  cap();
  forms.send = { target: -1, mode: 'plunder', units: {} };
  closeSheet();
  navTo('dorp');
  updateHud(); updateQuest();
}
function startNew() {
  const go = () => {
    closeModal();
    MP = null; me = 0;
    S = E.newGame(newOpts);
    curId = S.players[0].capital; seenEv = 0; readSet.clear();
    endShown = false; deadShown = false; paused = false;
    enterGame();
    saveNow();
    toast(E.assist(S).start ? 'Snelle start! De rentmeester bouwt je dorp op (richting kiezen via Overzicht). Jij richt je op leger, verkennen en veroveren.' : 'Welkom, veldheer! Tik op een veld om te beginnen.', 'good');
  };
  if (bestSave()) confirmBox('Nieuw spel beginnen?', 'Je huidige spel wordt overschreven.', 'Ja, begin opnieuw', go);
  else go();
}
function continueGame() {
  const sv = bestSave();
  if (!sv) { renderMenu(); return; }
  MP = null; me = 0;
  const legacyRead = sv.v < 3 ? (sv.reports || []).filter(r => r.read).map(r => r.id) : null;
  S = E.migrate(sv);
  curId = S.cur;
  readSet.clear();
  (legacyRead || (S.ui && S.ui.read) || []).forEach(id => readSet.add(id));
  seenEv = S.ui && S.ui.seen != null ? S.ui.seen : Math.max(0, ...((S.ev[0] || []).map(e => e.id)));
  endShown = !!S.over; deadShown = false; paused = false;
  enterGame();
  if (pauses()) showPause('Welkom terug', 'Het spel stond op pauze. Klaar om verder te gaan?');
  else catchUp(Date.now() - (S.savedAt || Date.now()));
}
function toMenu() {
  saveNow();
  if (MP) { olStop(); MP = null; OL.code = null; }
  S = null; closeSheet(); closeModal();
  document.body.classList.remove('online', 'alert', 'multi');
  $('#hud').classList.add('hide'); $('#nav').classList.add('hide'); $('#quest').classList.add('hide'); $('#fab').classList.add('hide'); $('#no3d').classList.add('hide');
  $('#labels').querySelectorAll('.lbl').forEach(l => { l.style.display = 'none'; });
  $('#screen').classList.remove('hide');
  menuStep = 'start'; renderMenu();
}
function catchUp(ms) {
  if (!S || S.over || MP || pauses() || ms < 1000) return;
  drainEvents();
  E.advance(S, ms / 1000 * rate());
  const evs = (S.ev[me] || []).filter(e => e.id > seenEv);
  seenEv = Math.max(seenEv, ...evs.map(e => e.id));
  const big = evs.filter(e => !e.minor);
  if (ms > 60000 && evs.length) welcomeBack(evs, ms);
  else big.slice(-2).forEach(e => toast(e.text, e.kind));
  if (has3D) SC.sync();
}
function showPause(title, text) {
  if (MP) return;
  paused = true;
  modal(`<h2>${esc(title || 'Gepauzeerd')}</h2><p class="p">${esc(text || 'De tijd staat stil tot je verder gaat.')}</p><div class="btns"><button class="btn go" data-act="resume">Verder spelen</button><button class="btn alt" data-act="quit">Naar het hoofdmenu</button></div>`);
}
function showEnd() {
  endShown = true;
  saveNow();
  const o = E.outcome(S, me), rk = E.ranking(S);
  if (MP) saveMyGame(OL.code, { village: S.villages[ME().capital].name, speed: S.speed, status: 'klaar' });
  const title = o.result === 'gewonnen' ? 'Gewonnen!' : o.result === 'verloren' ? 'Verloren' : 'Tijd voorbij';
  const rows = rk.map((r, i) => `<tr><td>${i + 1}. ${dot(r.color)} ${esc(r.name)}${r.id === me ? ' (jij)' : ''}${r.alive ? '' : ' (verslagen)'}</td><td>${num(r.score)}</td></tr>`).join('');
  const st = ME().stats || {};
  modal(`<h2>${title}</h2><p class="p">${esc(o.reason)}</p><table><thead><tr><th>Speler</th><th>Punten</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="sub" style="margin-top:10px">Dorpen: ${E.ownVillages(S, me).length} · Oases: ${st.oases || 0} · Roverskampen verslagen: ${st.campWins || 0} · Aanvallen afgeslagen: ${st.defended || 0}</p>
    <div class="btns"><button class="btn go" data-act="end-new">${MP ? 'Naar het menu' : 'Nieuw spel'}</button><button class="btn alt" data-act="modal-close">Bekijk de wereld</button></div>`);
}
function showDead() {
  deadShown = true;
  modal(`<h2>Je bent verslagen</h2><p class="p">Je hoofddorp is veroverd. De anderen spelen nog door; je kunt blijven kijken hoe het afloopt.</p><div class="btns"><button class="btn alt" data-act="modal-close">Blijven kijken</button><button class="btn" data-act="quit">Naar het menu</button></div>`);
}

/* ---------- HUD ---------- */
const hud = {};
function buildResRow() {
  $('#resrow').innerHTML = E.RES.map(r => `<button class="res" id="res-${r}" data-act="res" data-r="${r}" aria-label="${E.RES_NAME[r]}">${ic(r)}<b>0</b><i><s></s></i></button>`).join('');
  for (const r of E.RES) { const n = $('#res-' + r); hud[r] = { n, b: n.querySelector('b'), s: n.querySelector('s') }; }
  hud.clock = $('#clock span'); hud.score = $('#score span'); hud.mode = $('#mode');
}
function hostileMoves() { return S.moves.filter(m => m.owner !== me && m.mode !== 'terug' && m.mode !== 'verplaatsen' && m.to >= 0 && S.villages[m.to].owner === me).sort((a, b) => a.arrive - b.arrive); }
function updateHud() {
  const v = cap(), pm = E.prodPerMin(S, v);
  for (const r of E.RES) {
    const h = hud[r], c = E.capOf(v, r);
    h.b.textContent = num(v.res[r]);
    h.s.style.width = Math.min(100, v.res[r] / c * 100).toFixed(1) + '%';
    h.n.classList.toggle('full', v.res[r] >= c * 0.98);
    if (r === 'g') h.n.classList.toggle('neg', pm.g - pm.up < 0);
  }
  const nv = E.ownVillages(S, me).length;
  hud.mode.textContent = v.name;
  $('#vprev').classList.toggle('hide', nv < 2); $('#vnext').classList.toggle('hide', nv < 2);
  document.querySelector('.vsw').classList.toggle('multi', nv > 1);
  document.body.classList.toggle('multi', nv > 1);
  const left = (E.GAME_LEN - S.t) / rate();
  const isPaused = MP ? MP.paused() : paused;
  hud.clock.textContent = S.over ? 'Afgelopen' : MP && MP.stopped() ? 'Gestopt' : isPaused ? 'Pauze' : MP && !N.connected ? 'Offline' : MP && MP.behind() > 3 ? 'Bijwerken' : pauses() ? `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}` : fmt(left);
  $('#clock').classList.toggle('warnc', !!(MP && (!N.connected || isPaused)));
  const act = v.builds.filter(b => b.key !== 'wonder').length, nq = (v.queue || []).length, fo = E.focusOf(S, v);
  const bt = fo !== 'uit' ? (nq ? '+' + nq : '') : `${2 - act}${nq ? ' +' + nq : ''}`;
  const bc = $('#bld');
  if (bc.dataset.t !== bt) { bc.querySelector('span').textContent = bt; bc.dataset.t = bt; }
  bc.classList.toggle('free', fo === 'uit' && act < 2 && !nq);
  bc.classList.toggle('auto', fo !== 'uit');
  hud.score.textContent = num(E.score(S, ME()));
  $('#btn-pause').classList.toggle('hide', !pauses() || (MP && (!isHost() || MP.stopped())) || !!S.over);
  const unread = S.reports.filter(r => r.pid === me && !readSet.has(r.id)).length;
  const bp = $('#b-post'); bp.classList.toggle('hide', !unread); bp.textContent = unread > 9 ? '9+' : unread;
  const hm = hostileMoves();
  $('#b-leger').classList.toggle('hide', !hm.length);
  const bn = $('#banner');
  bn.classList.toggle('hide', !hm.length);
  document.body.classList.toggle('alert', !!hm.length);
  if (hm.length) bn.querySelector('span').textContent = `${hm.length > 1 ? hm.length + ' aanvallen' : hm[0].mode === 'verkennen' ? 'Verkenners' : 'Aanval'} op komst · ${fmtGs(hm[0].arrive - S.t)}`;
  const fab = $('#fab');
  fab.classList.toggle('hide', !!S.over && false);
  fab.querySelector('span').textContent = view3d === 'dorp' ? 'Overzicht' : 'Doelen';
}
let questHtml = '';
function updateQuest() {
  const q = $('#quest'), st = S && !S.over && ME().alive ? E.questState(S, me) : null;
  if (!st) { q.classList.add('hide'); return; }
  q.classList.remove('hide');
  q.classList.toggle('done', st.done);
  const html = `<span class="qi">${ic(st.done ? 'vink' : 'ster')}</span><span><small>${st.done ? 'Doel behaald! Tik voor je beloning' : `Doel ${st.idx + 1} van ${E.QUESTS.length}`}</small>${esc(st.q.t)}</span>`;
  if (html !== questHtml) { q.innerHTML = html; questHtml = html; }
}
// kleine meldingen gaan alleen naar het logboek; belangrijke worden kort getoond (niet over een open paneel)
function drainEvents() {
  if (!S) return;
  const L = S.ev[me];
  if (!L || !L.length || L[L.length - 1].id <= seenEv) return;
  const evs = L.filter(e => e.id > seenEv);
  seenEv = L[L.length - 1].id;
  const chat = evs.filter(e => e.chat);
  if (chat.length && !(sheet.kind === 'post' && postTab === 'chat')) { OL.unreadChat = (OL.unreadChat || 0) + chat.length; }
  const shown = evs.filter(e => !e.minor);
  if (!shown.length) return;
  if (document.body.classList.contains('sheet-open')) { const imp = shown.filter(e => e.incoming || e.big); if (imp.length) toast(imp[imp.length - 1].text, imp[imp.length - 1].kind); return; }
  if (shown.length > 2) toast(`${shown.length} nieuwe meldingen · zie Berichten`, '');
  else shown.forEach(e => toast(e.text, e.kind));
}

/* ---------- labels in 3D ---------- */
function labelFn(kind, key) {
  if (!S) return '';
  const v = cap();
  if (kind === 'v') {
    const vv = S.villages[key];
    if (vv.kind === 'kamp') return `<span class="vtag camp"><i style="background:#444"></i>Kamp ${vv.lvl}</span>`;
    if (vv.kind === 'oase') { const oo = vv.owner >= 0 ? S.players[vv.owner] : null; return `<span class="vtag camp"><i style="background:${oo ? oo.color : '#2e9e6b'}"></i>${E.bonusText(vv.bonus).replace(/ (hout|klei|ijzer|graan)/, m => ' ' + m.trim())}</span>`; }
    const o = S.players[vv.owner];
    return `<span class="vtag${vv.owner === me ? ' me' : ''}${vv.id === curId ? ' cur' : ''}"><i style="background:${o.color}"></i>${esc(vv.name)}</span>`;
  }
  if (kind === 'w') {
    if (!S.wonderOpen || v.id !== ME().capital) return '';
    const wb = v.builds.find(b => b.key === 'wonder');
    return `<span class="pin${wb ? ' bz' : ''}"><b>${v.b.wonder || 0}</b>Wereldwonder${wb ? ' ' + fmtGs(wb.end - S.t) : ''}</span>`;
  }
  let lvl, k2 = key, isF = kind === 'f';
  if (kind === 's') {
    const t = v.slots[key];
    if (!t) return v.builds.filter(b => b.key !== 'wonder').length < 2 ? '<span class="pin solo"><b>+</b></span>' : '';
    k2 = t;
  }
  lvl = isF ? v.fields[key] : (v.b[k2] || 0);
  const busy = v.builds.find(b => b.kind === (isF ? 'f' : 'b') && b.key === k2);
  const name = isF ? E.FIELD[E.FIELD_TYPES[key]].name : E.BLD[k2].name;
  const nm = kind === 'm' ? '<span>Muur</span>' : `<span class="nm">${name}</span>`;
  const nq = (v.queue || []).filter(q => q.kind === (isF ? 'f' : 'b') && q.key === k2).length;
  const qn = nq ? `<i class="q">+${nq}</i>` : '';
  if (busy) return `<span class="pin bz"><b>${lvl}</b>${nm}${fmtGs(busy.end - S.t)}${qn}</span>`;
  const bi = E.buildInfo(S, v, isF ? 'f' : 'b', k2), ok = bi.ok && !bi.queued;
  return `<span class="pin${ok ? ' up' : ''}"><b>${lvl}</b>${nm}${ok ? ic('pijl') : ''}${qn}</span>`;
}
function onTap(kind, key) {
  if (!S) return;
  if (!kind) { closeSheet(); return; }
  if (kind === 'f') openSheet('f', key);
  else if (kind === 's') openSheet('s', key);
  else if (kind === 'h' || kind === 'm') openSheet('b', key);
  else if (kind === 'w') { if (S.wonderOpen && cap().id === ME().capital) openSheet('b', 'wonder'); }
  else if (kind === 't') { const vv = S.villages.find(v => v.x === key.x && v.y === key.y); openSheet('t', vv ? { vid: vv.id } : key); }
}

/* ---------- navigatie en bladen ---------- */
function navTo(n) {
  if (!S) return;
  if (n === nav && (n === 'leger' || n === 'post' || n === 'meer') && sheet.kind) { closeSheet(); return; }
  nav = n;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.nav === n));
  if (n === 'dorp' || n === 'kaart') {
    view3d = n;
    closeSheet();
    if (has3D) SC.setView(n);
    else openSheet(n === 'dorp' ? 'lijst' : 'doelen', null, true);
    updateHud();
  } else openSheet(n, null, true);
}
function openSheet(kind, arg, tall) {
  sheet.kind = kind; sheet.arg = arg; sheet.html = null;
  const sh = $('#sheet');
  sh.classList.toggle('tall', !!tall);
  sh.classList.add('open'); sh.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sheet-open');
  const tb = $('#toasts'); while (tb.children.length > 1) tb.firstChild.remove();
  renderSheet(true);
  $('#sh-body').scrollTop = 0;
}
function closeSheet() {
  sheet.kind = null;
  const sh = $('#sheet');
  sh.classList.remove('open'); sh.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('sheet-open');
  if (has3D && SC) SC.clearSelection();
  if (S && (nav === 'leger' || nav === 'post' || nav === 'meer')) {
    nav = view3d;
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.nav === nav));
  }
}
function renderSheet(force) {
  if (!sheet.kind || !S) return;
  const r = PANELS[sheet.kind] && PANELS[sheet.kind](sheet.arg);
  if (!r) { closeSheet(); return; }
  const body = $('#sh-body');
  if (force || r.html !== sheet.html || r.title !== sheet.title) {
    const st = body.scrollTop;
    $('#sh-title').textContent = r.title;
    $('#sh-sub').innerHTML = r.sub || '';
    body.innerHTML = r.html;
    sheet.html = r.html; sheet.title = r.title;
    if (!force) body.scrollTop = st;
  }
  live();
}
function affordIn(costs) {
  const v = cap(), pm = E.prodPerMin(S, v);
  let worst = 0;
  E.RES.forEach((r, i) => {
    const need = costs[i] - v.res[r];
    if (need <= 0) return;
    const net = (r === 'g' ? pm.g - pm.up : pm[r]) / 60;
    worst = Math.max(worst, net > 0 ? need / net : Infinity);
  });
  return worst === Infinity ? 'nooit (graantekort)' : fmtGs(worst);
}
function live() {
  const body = $('#sh-body');
  body.querySelectorAll('[data-end]').forEach(n => { n.textContent = fmtGs(+n.dataset.end - S.t); });
  body.querySelectorAll('[data-prog]').forEach(n => { const [a, b] = n.dataset.prog.split('|').map(Number); n.style.width = Math.min(100, Math.max(0, (S.t - a) / Math.max(0.001, b - a) * 100)).toFixed(1) + '%'; });
  body.querySelectorAll('[data-afford]').forEach(n => { n.textContent = affordIn(n.dataset.afford.split(',').map(Number)); });
  body.querySelectorAll('[data-ago]').forEach(n => { n.textContent = fmtGs(S.t - +n.dataset.ago); });
}

/* ---------- panelen ---------- */
function reasonShort(inf) { return { bouwers: 'Bouwers bezig', geld: 'Te weinig', opslag: 'Opslag te klein', req: 'Vereisten', bezig: 'In aanbouw', max: 'Maximaal' }[inf.reason] || 'Niet mogelijk'; }
function upgradeBlock(v, kind, key, slot) {
  const inf = E.buildInfo(S, v, kind, key, slot);
  const name = E.targetName(kind, key);
  let h = '';
  const act = v.builds.find(b => b.kind === kind && b.key === key);
  if (act) h += `<div class="sec"><h3>In aanbouw</h3><div class="stat"><span>Wordt niveau ${act.lvl}</span><b data-end="${act.end}"></b></div><div class="prog"><s data-prog="${act.start}|${act.end}"></s></div></div>`;
  const qd = (v.queue || []).filter(q => q.kind === kind && q.key === key);
  if (qd.length) h += `<p class="sub" style="margin:-6px 0 12px">In de wachtrij: niveau ${qd.map(q => q.lvl).join(', ')}</p>`;
  if (inf.reason === 'bezig') return h;
  if (inf.reason === 'max') return h + (act || qd.length ? '' : '<div class="okmsg">Maximaal niveau bereikt.</div>');
  const label = inf.queued ? `Zet niveau ${inf.next} in de wachtrij` : inf.lvl === 0 && !act ? `Bouw ${name}` : `Verbeter naar niveau ${inf.next}`;
  const attrs = `data-act="build" data-k="${kind}" data-key="${key}"${slot != null ? ` data-slot="${slot}"` : ''}`;
  const Q = E.assist(S).queue || 0;
  let btn;
  if (inf.ok) btn = `<button class="btn ${inf.queued ? '' : 'go'} wide" ${attrs}>${ic('pijl')}${label}</button>`;
  else if (inf.reason === 'bouwers') btn = `<button class="btn wide" disabled>${Q ? 'Bouwmeesters en wachtrij zijn vol' : 'Beide bouwmeesters zijn bezig'}</button>`;
  else if (inf.reason === 'geld') btn = `<button class="btn wide" disabled>Genoeg grondstoffen over&nbsp;<span data-afford="${E.RES.map(r => inf.cost[r]).join(',')}"></span></button>`;
  else if (inf.reason === 'opslag') btn = `<div class="warn">Te duur voor je opslag. Verbeter eerst je ${inf.cost.g > E.capCrop(v) ? 'Graanschuur' : 'Opslagplaats'}.</div>`;
  else if (inf.reason === 'req') btn = `<div class="warn">Vereist: ${inf.miss.map(m => `${m.name} ${m.lvl}`).join(', ')}</div>`;
  else if (inf.reason === 'plannen') btn = '<div class="warn">De bouwplannen zijn nog niet gevonden. Ze duiken op na ruim een derde van het spel.</div>';
  else if (inf.reason === 'hoofddorp') btn = '<div class="warn">Het wereldwonder kan alleen in je hoofddorp.</div>';
  else btn = '<div class="warn">Kies een lege bouwplaats.</div>';
  const head = inf.queued ? `Niveau ${inf.next} · start zodra er een bouwmeester vrij is` : inf.lvl === 0 && !act ? 'Bouwen' : 'Volgend niveau';
  return h + `<div class="sec"><h3>${head}</h3>${costHtml(inf.cost, v)}<p class="p">${ic('tijd')} Bouwtijd ${fmtGs(inf.time)}</p>${btn}</div>`;
}
function buildersBlock(v) {
  const rows = v.builds.map(b => `<div class="stat"><span>${E.targetName(b.kind, b.key)} → ${b.lvl}</span><b data-end="${b.end}"></b></div>`).join('');
  const Q = E.assist(S).queue || 0;
  const q = (v.queue || []).map((x, i) => `<div class="stat"><span>${E.targetName(x.kind, x.key)} → ${x.lvl}</span><button class="mini" data-act="unq" data-i="${i}">Annuleer</button></div>`).join('');
  const fo = E.focusOf(S, v);
  const st = E.assist(S).steward ? `<p class="sub" style="margin:0 0 8px">${fo !== 'uit' ? `De rentmeester bouwt automatisch (richting: ${E.FOCUS[fo].name}). Wijzig dit via Overzicht.` : 'De rentmeester staat uit. Zet hem aan via Overzicht.'}</p>` : '';
  return `<div class="sec"><h3>Bouwmeesters ${v.builds.filter(b => b.key !== 'wonder').length}/2</h3>${st}${rows || '<p class="p">Beide bouwmeesters zijn vrij.</p>'}${Q ? `<h3 style="margin-top:10px">Wachtrij ${(v.queue || []).length}/${Q}</h3>${q || '<p class="p">Leeg. Tik op een gebouw of veld om iets in de wachtrij te zetten; je betaalt meteen.</p>'}` : ''}</div>`;
}
const pct = x => Math.round(x * 100) + '%';
function effRow(label, now, next) { return `<div class="stat"><span>${label}</span><b>${now}${next != null ? ` <span class="arr">→ ${next}</span>` : ''}</b></div>`; }
function effects(v, type, l) {
  const B = E.BLD[type], mx = l >= B.max, n = mx ? null : l + 1;
  const f = (fn) => [fn(l), n == null ? null : fn(n)];
  switch (type) {
    case 'hoofdgebouw': { const [a, b] = f(x => pct(Math.pow(0.955, Math.max(0, x - 1)))); const [c, d] = f(x => (x >= 5) + (x >= 10) + (x >= 15)); return effRow('Bouwtijd', a, b) + effRow('Oases voor dit dorp', `${E.oasesOf(S, v).length} van ${c}`, d !== c ? d : null); }
    case 'muur': { const wp = E.wallPct(S, v); const [a, b] = f(x => '+' + String(Math.round(x * wp * 1000) / 10).replace('.', ',') + '%'); const [c, d] = f(x => 20 + 8 * x); return effRow('Verdedigingsbonus', a, b) + effRow('Basisverdediging', c, d); }
    case 'opslag': { const [a, b] = f(x => num(E.capAt(x))); return effRow('Opslag per grondstof', a, b); }
    case 'graanschuur': { const [a, b] = f(x => num(E.capAt(x))); return effRow('Graanopslag', a, b); }
    case 'kazerne': case 'stal': case 'werkplaats': case 'raadhuis': {
      const [a, b] = f(x => pct(Math.pow(0.92, Math.max(0, x - 1))));
      let s = effRow('Trainingstijd', a, b);
      if (type === 'raadhuis') { const [c, d] = f(x => '+' + num(perReal(1 + 0.5 * x)) + pu()); const [e1, e2] = f(x => Math.floor(x / 3)); s += effRow('Extra dorpen vanuit hier', e1, e2 !== e1 ? e2 : null) + effRow('Jouw dorpen', `${E.ownVillages(S, me).length} van ${E.maxVillages(S, me)}`) + effRow('Loyaliteitsherstel', c, d) + effRow('Loyaliteit van je dorp', Math.round(v.loyalty) + '%'); }
      return s;
    }
    case 'smederij': { const [a, b] = f(x => '+' + 2 * x + '%'); return effRow('Aanval en verdediging', a, b); }
    case 'schuilplaats': { const hm = E.TRIBES[ME().tribe].hide; const [a, b] = f(x => num(E.hideAt(x) * hm)); return effRow('Verborgen per grondstof', a, b); }
    case 'wonder': {
      const others = S.villages.filter(x => x.kind === 'dorp' && (x.b.wonder || 0) > 0 && x.owner !== me).map(x => effRow(`<span class="dot" style="background:${S.players[x.owner].color}"></span> ${esc(S.players[x.owner].name)}`, `niveau ${x.b.wonder}`)).join('');
      return effRow('Jouw wonder', `${l} van 20`) + (others ? `<h3 style="margin:10px 0 6px">Wonderen van anderen</h3>${others}` : '<p class="p">Nog niemand anders bouwt aan een wonder.</p>');
    }
  }
  return '';
}
function trainBlock(v, type) {
  const cards = E.unitsOf(E.tribeOf(S, v)).filter(u => E.UNITS[u].bld === type).map(u => {
    const U = E.UNITS[u], ti = E.trainInfo(S, v, u);
    const n = Math.max(1, forms.train[u] || 1);
    const head = `<div class="row"><span class="uic">${uic(u)}</span><div class="grow"><div class="tt">${U.name}</div><div class="sub">Aanval ${U.att} · Verdediging ${U.di}/${U.dc} · Snelheid ${U.spd} · Draagt ${U.carry} · Eet ${U.up} graan</div></div></div>`;
    if (ti.miss.length) return `<div class="card off">${head}<p class="sub" style="margin:8px 0 0">Vereist: ${ti.miss.map(m => m.name + ' ' + m.lvl).join(', ')}</p></div>`;
    return `<div class="card">${head}<p class="p" style="margin:8px 0 4px">${U.desc}</p>${costHtml(U.cost, v, n)}<span class="meta">${ic('tijd')}${fmtGs(ti.each * n)} voor ${n}</span>
      <div class="step"><button data-act="tr" data-u="${u}" data-d="-1" aria-label="Minder">−</button><output>${n}</output><button data-act="tr" data-u="${u}" data-d="1" aria-label="Meer">+</button><button class="mx" data-act="tr" data-u="${u}" data-d="10">+10</button><button class="mx" data-act="trmax" data-u="${u}">Max</button><button class="btn go" data-act="train" data-u="${u}"${ti.max >= n ? '' : ' disabled'}>Train</button></div>
      ${E.assist(S).repeat ? `<div class="step" style="margin-top:6px"><button class="mx${v.repeat && v.repeat[type] && v.repeat[type].u === u ? ' on' : ''}" data-act="herh" data-u="${u}" style="width:auto">${ic('tijd')} Blijf ${n} trainen</button><span class="sub">Traint deze groep steeds opnieuw zodra de rij leeg is.</span></div>` : ''}</div>`;
  }).join('');
  const q = v.train[type].map(it => `<div class="stat"><span>${it.n} × ${E.UNITS[it.u].name}</span><b data-end="${it.end}"></b></div>`).join('');
  const rp = v.repeat && v.repeat[type];
  const rpHtml = rp ? `<div class="okmsg row" style="gap:8px"><span class="grow">Herhaalt steeds ${rp.n} × ${E.UNITS[rp.u].name}</span><button class="mini" data-act="herh-stop" data-b="${type}">Stop</button></div>` : '';
  return `<div class="sec"><h3>Troepen trainen</h3>${rpHtml}${cards}</div>${q ? `<div class="sec"><h3>Wachtrij</h3>${q}</div>` : ''}`;
}
function lastSpy(vid) { return S.reports.find(r => r.kind === 'verkenning' && r.to && r.to.id === vid && r.spy); }
function sendForm(v, tv) {
  const f = forms.send;
  if (f.target !== tv.id) { f.target = tv.id; f.units = {}; f.mode = tv.owner === me && tv.kind === 'dorp' ? 'verplaatsen' : tv.kind === 'oase' && tv.owner !== me ? 'aanval' : 'plunder'; }
  const move = f.mode === 'verplaatsen';
  const seg = [['plunder', 'Plunderen'], ['aanval', 'Aanvallen'], ['verkennen', 'Verkennen']]
    .map(([k, t]) => `<button class="${f.mode === k ? 'on' : ''}" data-act="smode" data-m="${k}">${t}</button>`).join('');
  const desc = {
    plunder: 'Snel toeslaan voor buit. Beide kanten verliezen minder troepen.',
    aanval: tv.kind === 'oase' ? 'Vecht tot het einde. Blijven er geen dieren over, dan neem je de oase in.' : 'Vecht tot het einde. Rammen slopen de muur (en daarna een wonder), edelen verlagen de loyaliteit.',
    verkennen: 'Stuur alleen verkenners om troepen, grondstoffen en muur te bekijken.',
  }[f.mode];
  const avail = Object.keys(v.units).filter(u => (v.units[u] || 0) > 0 && !E.UNITS[u].hidden && (move || E.UNITS[u].role !== 'settler') && (f.mode !== 'verkennen' || E.UNITS[u].role === 'spy'));
  for (const u in f.units) if (!avail.includes(u) || f.units[u] > (v.units[u] || 0)) f.units[u] = Math.min(f.units[u], avail.includes(u) ? v.units[u] : 0);
  const rows = avail.map(u => {
    const n = f.units[u] || 0;
    return `<div class="card"><div class="row"><span class="uic">${uic(u)}</span><div class="grow"><div class="tt">${E.UNITS[u].name}</div><div class="sub">${num(v.units[u])} thuis</div></div></div>
      <div class="step"><button data-act="su" data-u="${u}" data-d="-1" aria-label="Minder">−</button><output>${n}</output><button data-act="su" data-u="${u}" data-d="1" aria-label="Meer">+</button><button class="mx" data-act="su" data-u="${u}" data-d="10">+10</button><button class="mx" data-act="sall" data-u="${u}">Alles</button></div></div>`;
  }).join('');
  let total = 0, att = 0, carry = 0;
  for (const u in f.units) { const n = f.units[u] || 0; total += n; att += n * E.UNITS[u].att * E.smith(v); carry += n * E.UNITS[u].carry; }
  const tt = total ? E.travelTime(v, tv, f.units) : 0;
  const prot = tv.kind === 'dorp' && tv.owner > 0 ? '' : '';
  const allBtn = avail.length ? `<p style="margin:0 0 10px"><button class="btn alt" data-act="sallatk">${move ? 'Alle troepen' : f.mode === 'verkennen' ? 'Alle verkenners' : 'Alle aanvallers'}</button></p>` : '';
  if (move) {
    let tot = 0;
    for (const k in f.units) tot += f.units[k] || 0;
    return `<div class="sec"><h3>Troepen verplaatsen naar ${esc(tv.name)}</h3><p class="p">De troepen verhuizen en blijven daar, bijvoorbeeld om een bedreigd dorp te verdedigen of om vanuit daar aan te vallen.</p>${allBtn}
      ${avail.length ? rows : '<div class="warn">Je hebt geen troepen in ' + esc(v.name) + '.</div>'}
      ${tot ? `<div class="stat"><span>Reistijd</span><b>${fmtGs(E.travelTime(v, tv, f.units))}</b></div>` : ''}
      <button class="btn go wide" data-act="send"${tot ? '' : ' disabled'}>${ic('pijl')}Verplaats ${num(tot)} troepen</button></div>`;
  }
  return `<div class="sec"><h3>Leger sturen</h3><div class="seg">${seg}</div><p class="p">${desc}</p>${allBtn}
    ${avail.length ? rows : '<div class="warn">Je hebt hiervoor geen troepen thuis. Train ze in de Kazerne of Stal.</div>'}
    ${total ? `<div class="stat"><span>Aanvalskracht</span><b>${num(att)}</b></div><div class="stat"><span>Draagt buit</span><b>${num(carry)}</b></div><div class="stat"><span>Reistijd (enkele reis)</span><b>${fmtGs(tt)}</b></div>` : ''}
    ${prot}<button class="btn ${f.mode === 'verkennen' ? '' : 'war'} wide" data-act="send"${total ? '' : ' disabled'}>${ic('zwaarden')}${f.mode === 'verkennen' ? 'Verkenners sturen' : f.mode === 'aanval' ? 'Aanvallen' : 'Plunderen'}</button></div>`;
}
function unitTable(units, lost, title) {
  const keys = Object.keys(units).filter(k => units[k] > 0);
  if (!keys.length) return `<p class="p">${title}: geen troepen.</p>`;
  return `<table><thead><tr><th>${title}</th><th>Aantal</th>${lost ? '<th>Verloren</th>' : ''}</tr></thead><tbody>${keys.map(k => `<tr><td>${E.UNITS[k].name}</td><td>${num(units[k])}</td>${lost ? `<td class="${lost[k] ? 'lose' : ''}">${num(lost[k] || 0)}</td>` : ''}</tr>`).join('')}</tbody></table>`;
}
function ownerName(o) { return o == null || o < 0 ? 'Rovers' : S.players[o] ? S.players[o].name : '?'; }

function foundPanel(v, x, y) {
  const t = S.tiles[y * S.n + x];
  const why = E.canFoundAt(S, x, y);
  const k = v.units.kolonist || 0, free = E.freeSlots(S, me);
  const pos = { x, y };
  let h = `<p class="p">${why ? esc(why) : 'Een geschikte plek voor een nieuw dorp.'}</p>`;
  if (!why) {
    h += effRow(`Kolonisten in ${esc(v.name)}`, `${k} van 3`) + effRow('Plek voor nieuwe dorpen', Math.max(0, free)) + effRow('Reistijd', fmtGs(E.travelTime(v, pos, { kolonist: 3 })));
    if (free <= 0) h += '<div class="warn">Verbeter een Raadhuis naar niveau 3 (of 6, 9) voor plek voor een extra dorp.</div>';
    else if (k < 3) h += `<div class="warn">Train eerst drie kolonisten in het Raadhuis van ${esc(v.name)}.</div>`;
    h += `<button class="btn go wide" data-act="found" data-x="${x}" data-y="${y}"${free > 0 && k >= 3 ? '' : ' disabled'}>${ic('dorp')}Sticht hier een dorp</button>`;
  }
  return { title: E.TERRAIN[t], sub: `Veld ${x}|${y} · afstand ${E.dist(v, pos).toFixed(1).replace('.', ',')}`, html: h };
}

const PANELS = {
  f(idx) {
    const v = cap(), t = E.FIELD_TYPES[idx], l = v.fields[idx];
    const nxt = l < E.FIELD_MAX ? num(perReal(E.FIELD_PROD[l + 1])) + pu() : null;
    return { title: E.FIELD[t].name, sub: `Niveau ${l} · levert ${E.RES_NAME[t].toLowerCase()}`,
      html: `<div class="sec">${effRow(`${ic(t)} Productie`, num(perReal(E.FIELD_PROD[l])) + pu(), nxt)}</div>${upgradeBlock(v, 'f', idx)}${buildersBlock(v)}` };
  },
  s(idx) {
    const v = cap(), type = v.slots[idx];
    if (type) return PANELS.b(type);
    const list = E.SLOT_TYPES.filter(k => !v.slots.includes(k)).map(k => ({ k, inf: E.buildInfo(S, v, 'b', k, idx) }))
      .sort((a, b) => (a.inf.reason === 'req') - (b.inf.reason === 'req'));
    const cards = list.map(({ k, inf }) => {
      const B = E.BLD[k], off = inf.reason === 'req';
      const foot = off ? `<p class="sub" style="margin:0">Vereist: ${inf.miss.map(m => m.name + ' ' + m.lvl).join(', ')}</p>`
        : `${costHtml(inf.cost, v)}<div class="row"><span class="meta">${ic('tijd')}${fmtGs(inf.time)}</span><span class="grow"></span>${inf.ok ? `<button class="btn go" data-act="build" data-k="b" data-key="${k}" data-slot="${idx}">Bouw</button>` : `<button class="btn" disabled>${reasonShort(inf)}</button>`}</div>`;
      return `<div class="card${off ? ' off' : ''}"><div class="tt">${B.name}</div><p class="p" style="margin:2px 0 6px">${B.desc}</p>${foot}</div>`;
    }).join('');
    return { title: 'Lege bouwplaats', sub: 'Kies wat je hier wilt bouwen', html: (cards || '<p class="p">Alle gebouwen staan er al.</p>') + buildersBlock(v) };
  },
  b(type) {
    const v = cap(), B = E.BLD[type], l = v.b[type] || 0;
    const tr = E.TRAIN_BLD.includes(type) && l > 0 ? trainBlock(v, type) : '';
    return { title: B.name, sub: `Niveau ${l}`, html: `<p class="p">${B.desc}</p><div class="sec">${effects(v, type, l)}</div>${upgradeBlock(v, 'b', type)}${tr}${buildersBlock(v)}` };
  },
  t(a) {
    const v = cap();
    const tv = a.vid != null ? S.villages[a.vid] : null;
    if (!tv) return foundPanel(v, a.x, a.y);
    const d = E.dist(v, tv).toFixed(1).replace('.', ',');
    if (tv.kind === 'dorp' && tv.owner === me) {
      const here = tv.id === v.id;
      return { title: tv.name, sub: (tv.id === ME().capital ? 'Jouw hoofddorp' : 'Jouw dorp') + (here ? '' : ` · afstand ${d}`),
        html: `${effRow('Inwoners', num(E.popOf(tv)))}${effRow('Loyaliteit', Math.round(tv.loyalty) + '%')}${effRow('Oases', E.oasesOf(S, tv).length)}
          ${here ? `<button class="btn wide" data-act="goto-dorp">${ic('dorp')}Naar het dorp</button>` : `<button class="btn wide" data-act="setcur" data-id="${tv.id}">${ic('dorp')}Ga naar ${esc(tv.name)}</button>${sendForm(v, tv)}`}` };
    }
    const owner = tv.owner >= 0 ? S.players[tv.owner] : null;
    let info = '', peace = false, r = null;
    if (tv.kind === 'kamp') info = `<p class="p">Een roverskamp (niveau ${tv.lvl}). Rovers verdedigen slecht maar hebben buit liggen. Hun aantal groeit langzaam terug na een aanval.</p>`;
    else if (tv.kind === 'oase') {
      const chk = E.canAnnex(S, v, tv);
      info = effRow('Bonus voor het dorp', E.bonusText(tv.bonus)) +
        (owner ? effRow(`${dot(owner.color)} In handen van ${esc(owner.name)}`, esc(vname(tv.parent))) : unitTable(tv.units, null, 'Wilde dieren')) +
        `<p class="p" style="margin-top:8px">${tv.owner === me ? 'Deze oase is van jou.' : chk.ok ? `Win een aanval vanuit ${esc(v.name)} zonder dat er dieren overblijven en de oase is van jou.` : esc(chk.why)}</p>`;
      if (tv.owner === me) return { title: `Oase niveau ${tv.lvl}`, sub: `Hoort bij ${esc(vname(tv.parent))}`, html: info };
      if (owner) { r = E.relOf(S, me, owner.id); peace = E.peaceful(S, me, owner.id); }
    } else {
      r = E.relOf(S, me, owner.id); peace = E.peaceful(S, me, owner.id);
      info = `${effRow(`${dot(owner.color)} ${esc(owner.name)}${owner.human ? ' (speler)' : ''} · ${E.TRIBES[owner.tribe].short}`, num(E.popOf(tv)) + ' inwoners')}
        ${effRow('Relatie', E.REL[r.st])}${tv.id === owner.capital ? effRow('Hoofddorp', 'ja') : ''}
        <button class="btn alt wide" data-act="diplo" data-id="${owner.id}">Diplomatie met ${esc(owner.name)}</button>`;
    }
    const spy = lastSpy(tv.id);
    let spyHtml = '';
    if (spy) {
      const s2 = spy.spy;
      spyHtml = `<div class="sec"><h3>Laatste verkenning · <span data-ago="${spy.t}"></span> geleden</h3>${costHtml(s2.res)}${unitTable(s2.units, null, 'Troepen')}<div class="stat" style="margin-top:6px"><span>Muur</span><b>${s2.b.muur || 0}</b></div><div class="stat"><span>Loyaliteit</span><b>${s2.loyalty}%</b></div></div>`;
    }
    const kindName = tv.kind === 'kamp' ? 'Roverskamp' : tv.kind === 'oase' ? (owner ? 'Ingenomen oase' : 'Wilde oase') : 'Dorp';
    return { title: tv.kind === 'oase' ? `Oase niveau ${tv.lvl}` : tv.name, sub: `${kindName} · afstand ${d}`,
      html: `<div class="sec">${info}</div>${spyHtml}${peace ? `<div class="okmsg">Je hebt ${E.REL[r.st].toLowerCase()} met ${esc(owner.name)}. Zeg het verdrag eerst op als je wilt aanvallen.</div>` : sendForm(v, tv)}` };
  },
  dorpen() {
    const vs = E.ownVillages(S, me), capId = ME().capital;
    const rows = vs.map(x => {
      const inc = S.moves.filter(m => m.to === x.id && m.owner !== me && m.mode !== 'terug').length;
      return `<button class="li" data-act="setcur" data-id="${x.id}"><span class="uic">${ic('dorp')}</span><span class="grow"><span class="tt">${esc(x.name)}${x.id === capId ? ' · hoofddorp' : ''}</span><br><span class="sub">${num(E.popOf(x))} inwoners · ${E.FOCUS[E.focusOf(S, x)].name.toLowerCase()} · ${x.builds.length} in aanbouw${inc ? ` · <span class="lose">${inc} aanval${inc > 1 ? 'len' : ''} op komst</span>` : ''}</span></span><span class="r">${x.id === curId ? ic('vink') : ''}</span></button>`;
    }).join('');
    return { title: 'Je dorpen', sub: `${vs.length} van ${E.maxVillages(S, me)} plekken in gebruik`, html: `<div class="list">${rows || '<p class="p">Je hebt geen dorpen meer.</p>'}</div>
      <p class="p" style="margin-top:12px">Een Raadhuis op niveau 3, 6 en 9 geeft plek voor een extra dorp. Sticht er een met drie kolonisten op een leeg grasveld, of verover er een met edelen.</p>` };
  },
  diplo(pid) {
    const p = S.players[pid];
    if (!p || pid === me) return null;
    if (!p.alive) return { title: p.name, sub: 'Verslagen', html: '<p class="p">Deze tegenstander is verslagen.</p>' };
    const r = E.relOf(S, me, pid), v = cap();
    const acts = [];
    const gift = [250, 1000].map(a => `<button class="btn alt" data-act="dp" data-a="gift" data-amt="${a}" data-id="${pid}"${E.RES.every(x => v.res[x] >= a) ? '' : ' disabled'}>${num(a)} van elk</button>`).join('');
    if (p.human) {
      const pr = r.prop, theirs = pr && pr.from === pid, mine = pr && pr.from === me;
      if (r.st === 'oorlog' || r.st === 'neutraal') { if (!mine) acts.push(['vrede', theirs && pr.st === 'vrede' ? 'Vrede accepteren' : 'Vrede voorstellen', 'go']); }
      if (r.st === 'vrede' && !mine) acts.push(['bond', theirs && pr.st === 'bond' ? 'Bondgenootschap accepteren' : 'Bondgenootschap voorstellen', 'go']);
      if (theirs) acts.push(['weiger', 'Voorstel afwijzen', 'alt']);
      if (mine) acts.push(['weiger', 'Voorstel intrekken', 'alt']);
      if (r.st === 'vrede' || r.st === 'bond') acts.push(['opzeggen', 'Verdrag opzeggen', 'war']);
      if (r.st === 'neutraal') acts.push(['oorlog', 'Oorlog verklaren', 'war']);
      const on = OL.players && p.uid && OL.players[p.uid] && OL.players[p.uid].on;
      const propTxt = theirs ? `<div class="okmsg">${esc(p.name)} stelt ${pr.st === 'bond' ? 'een bondgenootschap' : 'vrede'} voor.</div>` : mine ? `<p class="sub">Je voorstel (${pr.st === 'bond' ? 'bondgenootschap' : 'vrede'}) wacht op antwoord.</p>` : '';
      return { title: p.name, sub: `Speler · ${E.TRIBES[p.tribe].name} · ${E.REL[r.st]}`, html: `
        <div class="sec">${effRow('Dorpen', E.ownVillages(S, pid).length)}${effRow('Punten', num(E.score(S, p)))}${effRow('Relatie', E.REL[r.st])}${MP ? effRow('Nu online', on ? '<span class="win">ja</span>' : 'nee') : ''}</div>
        ${propTxt}
        <div class="sec"><h3>Voorstellen</h3><div class="list">${acts.map(([k, t, c]) => `<button class="btn ${c} wide" data-act="dp" data-a="${k}" data-id="${pid}">${t}</button>`).join('')}</div></div>
        <div class="sec"><h3>Grondstoffen sturen vanuit ${esc(v.name)}</h3><div class="row" style="gap:8px;flex-wrap:wrap">${gift}</div><p class="sub" style="margin:6px 0 0">Komt meteen aan in het hoofddorp van ${esc(p.name)}.</p></div>
        <div class="sec"><h3>Bericht</h3><div class="row" style="gap:8px"><input class="field grow" id="f-pm" maxlength="200" placeholder="Privébericht aan ${esc(p.name)}" autocomplete="off"><button class="btn" data-act="pm" data-id="${pid}">Stuur</button></div></div>
        <p class="p"><b>Vrede</b>: jullie kunnen elkaar niet aanvallen. <b>Bondgenoten</b> winnen samen als alle anderen verslagen zijn. Een voorstel moet de ander accepteren.</p>` };
    }
    const att = Math.round(r.att);
    if (r.st === 'oorlog' || r.st === 'neutraal') acts.push(['vrede', 'Vrede voorstellen', 'go']);
    if (r.st === 'vrede') acts.push(['bond', 'Bondgenootschap voorstellen', 'go']);
    if (r.st === 'vrede' || r.st === 'bond') acts.push(['opzeggen', 'Verdrag opzeggen', 'war']);
    if (r.st === 'neutraal') acts.push(['oorlog', 'Oorlog verklaren', 'war']);
    return { title: p.name, sub: `${E.TRIBES[p.tribe].name} · ${E.REL[r.st]}`, html: `
      <div class="sec">${effRow('Karakter', E.PERS[p.ai.pers].name)}${effRow('Dorpen', E.ownVillages(S, pid).length)}${effRow('Punten', num(E.score(S, p)))}${effRow('Relatie', E.REL[r.st])}
        <div class="stat" style="display:block"><div class="row"><span class="grow">Houding tegenover jou</span><b>${att}</b></div><div class="meter"><s style="left:calc(${(att + 100) / 2}% - 2px)"></s></div></div></div>
      <div class="sec"><h3>Geschenk sturen vanuit ${esc(v.name)}</h3><div class="row" style="gap:8px;flex-wrap:wrap">${gift}</div><p class="sub" style="margin:6px 0 0">Geschenken verbeteren de houding. Aanvallen maakt die snel slechter.</p></div>
      <div class="sec"><h3>Voorstellen</h3><div class="list">${acts.map(([k, t, c]) => `<button class="btn ${c} wide" data-act="dp" data-a="${k}" data-id="${pid}">${t}</button>`).join('')}</div></div>
      <p class="p"><b>Vrede</b>: jullie vallen elkaar niet aan. <b>Bondgenoot</b> (houding 60 of meer): valt met je mee aan, en als al je andere vijanden verslagen zijn, win je samen.</p>` };
  },
  lijst() {
    const v = cap();
    const fields = ['w', 'c', 'i', 'g'].map(r => {
      const items = E.FIELD_TYPES.map((t, i) => [t, i]).filter(x => x[0] === r).map(([, i]) => {
        const busy = v.builds.some(b => b.kind === 'f' && b.key === i);
        return `<button class="li" data-act="open" data-k="f" data-key="${i}"><span class="uic">${ic(r)}</span><span class="grow tt">${E.FIELD[r].name}</span><span class="r">${busy ? '<span class="sub">bouwt</span> ' : ''}${v.fields[i]}</span></button>`;
      }).join('');
      return items;
    }).join('');
    const wonderLi = S.wonderOpen && v.id === ME().capital ? `<button class="li" data-act="open" data-k="b" data-key="wonder"><span class="grow tt">Wereldwonder</span><span class="r">${v.b.wonder || 0}</span></button>` : '';
    const blds = wonderLi + ['hoofdgebouw', 'muur'].map(k => `<button class="li" data-act="open" data-k="b" data-key="${k}"><span class="grow tt">${E.BLD[k].name}</span><span class="r">${v.b[k] || 0}</span></button>`).join('') +
      v.slots.map((t, i) => t ? `<button class="li" data-act="open" data-k="s" data-key="${i}"><span class="grow tt">${E.BLD[t].name}</span><span class="r">${v.b[t] || 0}</span></button>`
        : `<button class="li" data-act="open" data-k="s" data-key="${i}"><span class="grow tt" style="color:var(--mut)">Lege bouwplaats ${i + 1}</span><span class="r">+</span></button>`).join('');
    const A = E.assist(S);
    const fo = E.focusOf(S, v);
    const stew = A.steward ? `<div class="card"><div class="tt">Rentmeester van ${esc(v.name)}</div><div class="sub">Kies een richting. De rentmeester bouwt met vrije bouwmeesters; jouw wachtrij gaat altijd voor.</div>
      <div class="fgrid">${Object.keys(E.FOCUS).map(k => `<button class="${fo === k ? 'on' : ''}" data-act="focus" data-f="${k}">${E.FOCUS[k].name}</button>`).join('')}</div><p class="sub" style="margin:0">${E.FOCUS[fo].desc}</p></div>` : '';
    return { title: esc(v.name), sub: 'Overzicht van je dorp', html: `${stew}<div class="sec"><h3>Gebouwen</h3><div class="list">${blds}</div></div><div class="sec"><h3>Velden</h3><div class="list">${fields}</div></div>` };
  },
  doelen() {
    const v = cap();
    const rows = S.villages.filter(x => x !== v).map(x => ({ x, d: E.dist(v, x) })).sort((a, b) => a.d - b.d).map(({ x, d }) => {
      const o = x.owner >= 0 ? S.players[x.owner] : null;
      const sub = x.kind === 'kamp' ? `Roverskamp niveau ${x.lvl}` : x.kind === 'oase' ? `Oase · ${E.bonusText(x.bonus)}${o ? ' · ' + esc(o.name) : ''}`
        : `${x.owner === me ? 'Jouw dorp' : esc(o.name) + (o.human ? ' (speler)' : '') + ' · ' + E.REL[E.relOf(S, me, o.id).st]} · ${num(E.popOf(x))} inwoners`;
      const nm = x.kind === 'oase' ? `Oase niveau ${x.lvl}` : esc(x.name);
      return `<button class="li" data-act="tile" data-id="${x.id}">${dot(o ? o.color : x.kind === 'oase' ? '#2e9e6b' : '#444')}<span class="grow"><span class="tt">${nm}</span><br><span class="sub">${sub}</span></span><span class="r">${d.toFixed(1).replace('.', ',')}</span></button>`;
    }).join('');
    return { title: 'Op de kaart', sub: `Gezien vanuit ${esc(v.name)}, gesorteerd op afstand`, html: `<p class="p">Tip: tik op de kaart op een leeg grasveld om er een dorp te stichten.</p><div class="list">${rows}</div>` };
  },
  leger() {
    const v = cap(), pm = E.prodPerMin(S, v);
    const home = Object.keys(v.units).filter(u => (v.units[u] || 0) > 0).map(u => `<div class="tile">${uic(u)}<b>${num(v.units[u])}</b><span class="sub">${E.UNITS[u].name}</span></div>`).join('');
    const hm = hostileMoves().map(m => `<div class="stat"><span class="lose">${m.mode === 'verkennen' ? 'Verkenners' : 'Aanval'} van ${esc(S.players[m.owner].name)} → ${esc(vname(m.to))}</span><b data-end="${m.arrive}"></b></div>`).join('');
    const own = S.moves.filter(m => m.owner === me).sort((a, b) => a.arrive - b.arrive).map(m => {
      let lbl;
      if (m.mode === 'terug') lbl = m.from >= 0 ? `Terug van ${esc(vname(m.from))} naar ${esc(vname(m.to))}` : `Kolonisten keren terug naar ${esc(vname(m.to))}`;
      else if (m.mode === 'stichten') lbl = `Kolonisten naar ${m.tx}|${m.ty}`;
      else if (m.mode === 'verplaatsen') lbl = `Verplaatsing ${esc(vname(m.from))} → ${esc(vname(m.to))}`;
      else lbl = `${MODE[m.mode]} op ${esc(S.villages[m.to].kind === 'oase' ? 'oase' : vname(m.to))}`;
      return `<div class="stat"><span>${lbl}<br><span class="sub">${unitsInline(m.units)}${m.loot ? ' · buit ' + num(E.sumRes(m.loot)) : ''}</span></span><b data-end="${m.arrive}"></b></div>`;
    }).join('');
    const train = E.TRAIN_BLD.flatMap(b => v.train[b].map(it => `<div class="stat"><span>${it.n} × ${E.UNITS[it.u].name}</span><b data-end="${it.end}"></b></div>`)).join('');
    const others = E.ownVillages(S, me).filter(x => x !== v).map(x => {
      const n = Object.values(x.units).reduce((s2, k) => s2 + k, 0);
      return `<div class="card row" style="gap:8px"><div class="grow"><div class="tt">${esc(x.name)}</div><div class="sub">${num(n)} troepen thuis · ${fmtGs(E.travelTime(x, v, x.units))} reizen</div></div><button class="mini" style="color:var(--blue)" data-act="setcur" data-id="${x.id}">Ga erheen</button><button class="mini" style="color:var(--green)" data-act="pull" data-id="${x.id}"${n ? '' : ' disabled'}>Alles hierheen</button></div>`;
    }).join('');
    return { title: `Leger van ${v.name}`, sub: `Graan: ${num(perReal(pm.g))}${pu()} productie, ${num(perReal(pm.up))}${pu()} verbruik`, html:
      (hm ? `<div class="sec"><h3>Inkomend</h3>${hm}<p class="sub">Tip: train verdedigers en verbeter je muur voordat ze aankomen.</p></div>` : '') +
      `<div class="sec"><h3>Thuis in ${esc(v.name)}</h3>${home ? `<div class="grid3">${home}</div>` : '<p class="p">Nog geen troepen. Bouw een Kazerne (Hoofdgebouw 3 nodig).</p>'}</div>` +
      (own ? `<div class="sec"><h3>Onderweg</h3>${own}</div>` : '') +
      (train ? `<div class="sec"><h3>In training</h3>${train}</div>` : '') +
      (others ? `<div class="sec"><h3>Je andere dorpen</h3>${others}<p class="sub">“Alles hierheen” verplaatst alle troepen van dat dorp naar ${esc(v.name)}. Ze blijven hier.</p></div>` : '') };
  },
  post() {
    const multi = S.players.filter(p => p.human).length > 1;
    if (!multi && postTab === 'chat') postTab = 'rap';
    const mine = S.reports.filter(r => r.pid === me);
    const tabs = [['rap', 'Rapporten'], ['log', 'Logboek']].concat(multi ? [['chat', 'Chat' + (OL.unreadChat ? ` (${OL.unreadChat})` : '')]] : []);
    const seg = `<div class="seg">${tabs.map(([k, t]) => `<button class="${postTab === k ? 'on' : ''}" data-act="posttab" data-t="${k}">${t}</button>`).join('')}</div>`;
    if (postTab === 'log') {
      const lg = (S.ev[me] || []).slice().reverse().filter(e => !e.chat).map(e => `<div class="stat" style="font-size:13.5px"><span class="${e.kind === 'bad' ? 'lose' : ''}">${esc(e.text)}</span><b class="sub" style="font-weight:800"><span data-ago="${e.t}"></span></b></div>`).join('');
      return { title: 'Berichten', sub: 'Alles wat er gebeurde, nieuwste eerst', html: seg + (lg || '<p class="p">Nog niets gebeurd.</p>') };
    }
    if (postTab === 'chat') {
      OL.unreadChat = 0;
      const msgs = (S.chat || []).filter(c => c.to < 0 || c.to === me || c.p === me).slice(-60).map(c => {
        const p = S.players[c.p], priv = c.to >= 0 ? ` → ${esc(S.players[c.to] ? S.players[c.to].name : '?')}` : '';
        return `<div class="chat${c.p === me ? ' mine' : ''}">${dot(p.color)}<b>${esc(p.name)}${priv}</b> ${esc(c.text)} <span class="sub"><span data-ago="${c.t}"></span></span></div>`;
      }).join('');
      return { title: 'Berichten', sub: 'Chat met alle spelers', html: seg + `<div class="chatbox">${msgs || '<p class="p">Nog geen berichten. Zeg hallo!</p>'}</div>
        <div class="row" style="gap:8px;margin-top:10px"><input class="field grow" id="f-chat" maxlength="200" placeholder="Bericht aan iedereen" autocomplete="off" value="${esc(forms.chat || '')}"><button class="btn go" data-act="chat">Stuur</button></div>
        <p class="sub" style="margin:6px 0 0">Een privébericht stuur je via Diplomatie bij die speler.</p>` };
    }
    const rows = mine.map(r => {
      const icn = r.kind === 'verkenning' || r.kind === 'verkend' ? 'verkenner' : r.kind === 'verdediging' ? 'schild' : r.kind === 'nieuws' ? 'post' : 'zwaarden';
      const res = r.win == null ? '' : r.win ? '<span class="win">gewonnen</span>' : '<span class="lose">verloren</span>';
      return `<button class="li${readSet.has(r.id) ? '' : ' unread'}" data-act="rep" data-id="${r.id}"><span class="uic">${ic(icn)}</span><span class="grow"><span class="tt">${esc(r.title)}</span><br><span class="sub">${res}${res ? ' · ' : ''}<span data-ago="${r.t}"></span> geleden</span></span></button>`;
    }).join('');
    return { title: 'Berichten', sub: `${mine.length} rapporten`, html: seg + (rows ? `<div class="list">${rows}</div><p style="margin:12px 0 0"><button class="btn alt wide" data-act="readall">Alles als gelezen markeren</button></p>` : '<p class="p">Nog geen rapporten. Gevechten en verkenningen verschijnen hier.</p>') };
  },
  rep(id) {
    const r = S.reports.find(x => x.id === id && x.pid === me);
    if (!r) return PANELS.post();
    let h = `<p style="margin:0 0 10px"><button class="btn alt" data-act="tab" data-tab="post">${ic('terug')}Alle berichten</button></p>`;
    if (r.win != null) h += `<div class="${r.win ? 'okmsg' : 'warn'}">${r.win ? 'Gewonnen' : 'Verloren'}</div>`;
    if (r.from) h += `<p class="p">Van <b>${esc(r.from.name)}</b> (${esc(ownerName(r.from.owner))}) naar <b>${esc(r.to.name)}</b> (${esc(ownerName(r.to.owner))})</p>`;
    if (r.kind === 'nieuws') h += `<p class="p">${esc(r.title)}. Diens dorpen zijn nu van de winnaar.</p>`;
    if (r.att) h += `<div class="sec">${unitTable(r.att.units, r.att.lost, 'Aanvaller')}</div>`;
    if (r.def) h += `<div class="sec">${unitTable(r.def.units, r.def.lost, 'Verdediger')}</div>`;
    else if (r.kind === 'aanval' || r.kind === 'plunder') h += '<p class="p">Niemand kwam terug om te vertellen wat er in het dorp stond.</p>';
    if (r.loot && E.sumRes(r.loot) > 0) h += `<div class="sec"><h3>Buit</h3>${costHtml(r.loot)}</div>`;
    if (r.wall && r.wall[0] !== r.wall[1]) h += effRow('Muur gesloopt', r.wall[0], r.wall[1]);
    if (r.loyalty) h += effRow('Loyaliteit', r.loyalty[0] + '%', r.loyalty[1] + '%');
    if (r.wonder) h += effRow('Wereldwonder beschadigd', r.wonder[0], r.wonder[1]);
    if (r.conquered) h += `<div class="okmsg">${esc(r.to.name)} is veroverd!</div>`;
    if (r.annexed) h += '<div class="okmsg">De oase is ingenomen!</div>';
    if (r.note) h += `<div class="warn">${esc(r.note)}</div>`;
    if (r.kind === 'verkenning') {
      if (r.spy) {
        const sp = r.spy;
        h += `<div class="sec"><h3>Grondstoffen (${num(sp.hide)} per soort verborgen)</h3>${costHtml(sp.res)}</div><div class="sec">${unitTable(sp.units, null, 'Troepen')}</div>
          <div class="sec"><h3>Gebouwen</h3>${Object.keys(sp.b).filter(k => sp.b[k] > 0).map(k => effRow(E.BLD[k].name, sp.b[k])).join('')}${effRow('Loyaliteit', sp.loyalty + '%')}</div>`;
      } else h += '<p class="p">Al je verkenners zijn gesneuveld. Stuur er meer.</p>';
    }
    if (r.kind === 'verkend') h += '<p class="p">Je verkenners hebben vijandelijke spionnen gezien.</p>';
    const tvr = r.to && S.villages[r.to.id];
    if (r.from && r.from.owner === me && r.att && ['aanval', 'plunder', 'verkenning'].includes(r.kind) && tvr && tvr.owner !== me && S.villages[r.from.id].owner === me)
      h += `<p style="margin:12px 0 0"><button class="btn war wide" data-act="again" data-id="${r.id}">${ic('zwaarden')}Stuur opnieuw vanuit ${esc(vname(r.from.id))}</button></p>`;
    return { title: r.title, sub: `<span data-ago="${r.t}"></span> geleden`, html: h };
  },
  meer() {
    const rk = E.ranking(S), st = ME().alive ? E.questState(S, me) : null;
    const onl = uid => MP && uid && OL.players[uid] && OL.players[uid].on;
    const rows = rk.map((r, i) => { const p = S.players[r.id]; return `<tr><td>${i + 1}. ${dot(r.color)} ${esc(r.name)}${r.id === me ? ' (jij)' : p.human ? ` <span class="sub">speler${onl(p.uid) ? ' · online' : ''}</span>` : ''}${r.alive ? '' : ' ✝'}<br><span class="sub">${E.TRIBES[r.tribe].short} · ${r.villages} ${r.villages === 1 ? 'dorp' : 'dorpen'}${r.wonder ? ' · wonder ' + r.wonder : ''}</span></td><td>${num(r.pop)}</td><td>${num(r.score)}</td></tr>`; }).join('');
    const q = st ? `<div class="card"><div class="tt">${esc(st.q.t)}</div><p class="p" style="margin:4px 0">${esc(st.q.hint || '')}</p>${costHtml(st.q.r)}${st.done ? '<button class="btn go wide" data-act="claim">Beloning ophalen</button>' : ''}</div>` : '<p class="p">Alle doelen behaald. Knap werk!</p>';
    const qual = [['laag', 'Zuinig'], ['hoog', 'Normaal'], ['ultra', 'Extra mooi']].map(([k, t]) => `<button class="${prefs.quality === k ? 'on' : ''}" data-act="quality" data-q="${k}">${t}</button>`).join('');
    const dip = S.players.filter(p => p.id !== me).map(p => {
      const r = E.relOf(S, me, p.id), pr = r.prop && r.prop.from === p.id;
      return `<button class="li" data-act="diplo" data-id="${p.id}">${dot(p.color)}<span class="grow"><span class="tt">${esc(p.name)}${p.human ? ' · speler' : ''}</span><br><span class="sub">${E.TRIBES[p.tribe].name}${p.alive ? '' : ' · verslagen'}${pr ? ' · <span class="win">voorstel!</span>' : ''}</span></span><span class="r ${r.st === 'oorlog' ? 'lose' : r.st === 'bond' || r.st === 'vrede' ? 'win' : ''}">${p.alive ? E.REL[r.st] : '—'}</span></button>`;
    }).join('');
    const D = E.DIFFS[S.diff], T = E.TRIBES[ME().tribe];
    const wonder = S.wonderOpen ? 'De bouwplannen zijn gevonden. Bouw het wonder in je hoofddorp (Hoofdgebouw 10 nodig).' : `De bouwplannen duiken op over ${fmtGs(E.GAME_LEN * 0.35 - S.t)}.`;
    const game = MP ? `
        <div class="li" style="cursor:default"><span class="grow tt">Spelcode ${esc(OL.code)}</span><span class="sub">${N.connected ? 'verbonden' : 'offline'}</span></div>
        ${isHost() && pauses() && !S.over && !MP.stopped() ? `<button class="li" data-act="pause"><span class="grow tt">${MP.paused() ? 'Ga verder (voor iedereen)' : 'Pauzeer voor iedereen'}</span></button>` : ''}
        <button class="li" data-act="quit"><span class="grow tt">Naar het hoofdmenu</span><span class="sub">het spel loopt door</span></button>`
      : `${pauses() && !S.over ? `<button class="li" data-act="pause"><span class="grow tt">Pauzeer het spel</span></button>` : ''}
        <button class="li" data-act="save"><span class="grow tt">Nu opslaan</span><span class="sub">${cloud.ref ? 'toestel + account' : 'op dit toestel'}</span></button>
        <button class="li" data-act="export"><span class="grow tt">Exporteer als bestand</span><span class="sub">om te bewaren of over te zetten</span></button>
        <button class="li" data-act="quit"><span class="grow tt">Naar het hoofdmenu</span></button>`;
    return { title: 'Meer', sub: `${T.name} · ${E.SPEEDS[S.speed].name} · ${D.name}${MP ? ' · online' : ''}`, html: `
      <div class="sec"><h3>Ranglijst</h3><table><thead><tr><th>Speler</th><th>Inwoners</th><th>Punten</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="sub" style="margin:6px 0 0">Punten = inwoners + gevechtspunten + 250 per verovering + 60 per wonderniveau.</p></div>
      <div class="sec"><h3>Diplomatie</h3><div class="list">${dip}</div></div>
      <div class="sec"><h3>Wereldwonder</h3><p class="p">${wonder}</p></div>
      ${ME().alive ? `<div class="sec"><h3>Huidig doel</h3>${q}</div>` : ''}
      <div class="sec"><h3>Spel</h3><div class="list">${game}</div></div>
      <div class="sec"><h3>Graphics</h3><div class="seg">${qual}</div><p class="sub" style="margin:0">Extra mooi voegt meer bomen, bloemen, dieren en scherpere schaduwen toe. Kost meer batterij.</p></div>
      <div class="sec"><h3>Op je beginscherm zetten</h3><p class="p"><b>iPhone:</b> open deze pagina in Safari, tik op Deel en kies “Zet op beginscherm”.<br><b>Android:</b> open hem in Chrome, tik op ⋮ en kies “Toevoegen aan startscherm”.</p></div>
      <div class="sec"><h3>Spelregels in het kort</h3>
        <p class="p"><b>Bediening.</b> Sleep om te draaien of te schuiven, knijp om te zoomen en tik om te kiezen. Dubbeltik op een lege plek om het beeld terug te zetten.</p>
        ${MP ? `<p class="p"><b>Online.</b> De tijd loopt voor iedereen door, ook als je de app sluit. Je acties worden binnen een tel voor alle spelers uitgevoerd. Spelers kunnen elkaar aanvallen na de beginnersbescherming (${fmtGs(D.protect)}).</p>` : ''}
        ${E.assist(S).steward ? `<p class="p"><b>Rentmeester.</b> Kies per dorp een richting (Economie, Verdediging, Leger of Groei) via Overzicht of de hamer bovenaan. Hij bouwt met vrije bouwmeesters; wat jij in de wachtrij zet gaat altijd voor.</p>
        <p class="p"><b>Blijf trainen.</b> In de Kazerne, Stal en andere gebouwen kun je een groep steeds opnieuw laten trainen. Dat pauzeert als de rentmeester spaart of je graan opraakt.</p>` : ''}
        <p class="p"><b>Troepen delen.</b> Verplaats troepen tussen je dorpen via de kaart of met “Alles hierheen” onder Leger. Wissel van dorp met de pijltjes naast de dorpsnaam.</p>
        <p class="p"><b>Jouw volk: ${T.name}.</b> ${T.perks.join('. ')}.</p>
        <p class="p"><b>Grondstoffen.</b> De velden buiten de muur leveren hout, klei, ijzer en graan. Troepen eten graan: zakt je graan onder nul, dan verhongeren ze.</p>
        <p class="p"><b>Bouwen.</b> Elk dorp heeft twee bouwmeesters. Het Hoofdgebouw maakt alles sneller, de Opslagplaats en Graanschuur laten je meer bewaren.</p>
        <p class="p"><b>Meer dorpen.</b> Train drie kolonisten in het Raadhuis en stuur ze naar een leeg grasveld. Raadhuis 3, 6 en 9 geven elk plek voor een extra dorp. Wissel van dorp via de naam bovenaan.</p>
        <p class="p"><b>Oases.</b> Versla de dieren in een oase binnen 3,5 velden met een aanval en ze levert je dorp extra grondstoffen. Hoofdgebouw 5, 10 en 15 geven elk plek voor een oase.</p>
        <p class="p"><b>Plunderen of aanvallen.</b> Plunderen kost minder troepen. Aanvallen vecht tot het einde en is nodig voor rammen, edelen en oases.</p>
        <p class="p"><b>Veroveren.</b> Win aanvallen met edelen tot de loyaliteit van een dorp 0 is. Neem je een hoofddorp in, dan is die tegenstander verslagen.</p>
        <p class="p"><b>Diplomatie.</b> Sluit vrede of word bondgenoot. Geschenken verbeteren de houding, aanvallen verslechteren die.</p>
        <p class="p"><b>Winnen.</b> Versla alle vijanden (bondgenoten mogen blijven), voltooi als eerste het wereldwonder, of heb de meeste punten als de tijd om is. Je eerste ${fmtGs(D.protect)} ben je beschermd tegen aanvallen.</p></div>` };
  },
};

/* ---------- snel wisselen tussen dorpen ---------- */
function cycleVillage(dir) {
  const vs = E.ownVillages(S, me);
  if (vs.length < 2) return;
  const i = vs.findIndex(x => x.id === cap().id);
  const nx = vs[(i + dir + vs.length) % vs.length];
  setCur(nx.id); forms.send.target = -1;
  if (sheet.kind && ['f', 's', 'b', 't'].includes(sheet.kind)) closeSheet();
  else if (sheet.kind) renderSheet(true);
  if (has3D) SC.sync();
  updateHud();
}

/* ---------- acties ---------- */
function act(b) {
  const d = b.dataset, a = d.act;
  switch (a) {
    case 'close': closeSheet(); return;
    case 'modal-close': closeModal(); return;
    case 'confirm-yes': { const f = confirmFn; confirmFn = null; closeModal(); if (f) f(); return; }
    case 'new-open': menuStep = 'nieuw'; renderMenu(); $('#screen').scrollTop = 0; return;
    case 'menu-back': stopOpen(); menuStep = 'start'; renderMenu(); return;
    case 'opt-speed': newOpts.speed = d.v; renderMenu(); return;
    case 'opt-diff': newOpts.diff = d.v; renderMenu(); return;
    case 'opt-tribe': newOpts.tribe = d.v; renderMenu(); return;
    case 'opt-opp': newOpts.opponents = Math.max(1, Math.min(6, newOpts.opponents + +d.d)); renderMenu(); return;
    case 'start': { const nm = ($('#f-name') && $('#f-name').value.trim()) || 'Eikenhof'; newOpts.name = nm.slice(0, 24); startNew(); return; }
    case 'continue': continueGame(); return;
    case 'end-new': closeModal(); if (MP) { toMenu(); return; } toMenu(); menuStep = 'nieuw'; renderMenu(); return;
    case 'import': { const f = $('#f-import'); if (f) f.click(); return; }
    // beheer
    case 'bh-open': menuStep = 'beheer'; $('#screen').scrollTop = 0; bhRun(); return;
    case 'bh-logout': bhRun(() => N.admin.logout()); return;
    case 'bh-stop': confirmBox(`Spel ${d.code} stopzetten?`, 'De tijd staat stil en niemand kan nog iets doen. Je kunt het spel later hervatten.', 'Ja, stopzetten', () => bhRun(() => N.admin.stop(d.code), 'Spel stopgezet')); return;
    case 'bh-resume': bhRun(() => N.admin.resume(d.code), 'Spel hervat'); return;
    case 'bh-del': confirmBox(`Spel ${d.code} verwijderen?`, 'Het spel verdwijnt voor alle spelers. Dit kan niet ongedaan gemaakt worden.', 'Ja, verwijderen', () => bhRun(() => N.admin.remove(d.code), 'Spel verwijderd')); return;
    // online menu
    case 'ol-home': olStop(); MP = null; menuStep = 'online'; menuMsg = ''; renderMenu(); $('#screen').scrollTop = 0; return;
    case 'ol-new': if (!needName()) return; menuStep = 'online-nieuw'; renderMenu(); $('#screen').scrollTop = 0; return;
    case 'ol-speed': olOpts.speed = d.v; renderMenu(); return;
    case 'ol-diff': olOpts.diff = d.v; renderMenu(); return;
    case 'ol-pcs': olOpts.pcs = Math.max(0, Math.min(E.MAX_PLAYERS - 2, olOpts.pcs + +d.d)); renderMenu(); return;
    case 'ol-create': olCreate(); return;
    case 'ol-join': olJoin(($('#f-code') || {}).value); return;
    case 'ol-joincode': olJoin(d.code); return;
    case 'ol-open': if (!needName()) return; olOpen(d.code); return;
    case 'ol-start': olStart(); return;
    case 'ol-leave': confirmBox('Spel verlaten?', 'Je kunt later opnieuw meedoen zolang het spel nog niet begonnen is.', 'Ja', olLeave); return;
    case 'ol-cancel': olStop(); menuStep = 'online'; renderMenu(); return;
    case 'ol-tribe': N.update(`games/${OL.code}/players/${N.uid}`, { tribe: d.v }).then(() => renderMenu()).catch(() => toast('Opslaan lukt niet.', 'bad')); newOpts.tribe = d.v; return;
    case 'ol-share': {
      const url = shareLink(OL.code), text = `Speel Veldheer met me! Code ${OL.code}`;
      if (navigator.share) navigator.share({ title: 'Veldheer', text, url }).catch(() => {});
      else copyText(url);
      return;
    }
    case 'ol-copy': copyText(shareLink(OL.code)); return;
  }
  if (!S) return;
  const v = cap();
  switch (a) {
    case 'build': {
      const key = d.k === 'f' ? +d.key : d.key;
      doCmd({ k: 'build', v: v.id, kind: d.k, key, slot: d.slot != null ? +d.slot : null });
      return;
    }
    case 'tr': forms.train[d.u] = Math.max(1, Math.min(9999, (forms.train[d.u] || 1) + +d.d - (+d.d === 10 && (forms.train[d.u] || 1) === 1 ? 1 : 0))); renderSheet(); return;
    case 'trmax': forms.train[d.u] = Math.max(1, E.trainInfo(S, v, d.u).max); renderSheet(); return;
    case 'train': doCmd({ k: 'train', v: v.id, u: d.u, n: Math.max(1, forms.train[d.u] || 1) }); return;
    case 'smode': { forms.send.mode = d.m; if (d.m === 'verkennen') { const u = {}; for (const k in forms.send.units) if (E.UNITS[k].role === 'spy') u[k] = forms.send.units[k]; forms.send.units = u; } renderSheet(); return; }
    case 'su': { const have = v.units[d.u] || 0; forms.send.units[d.u] = Math.max(0, Math.min(have, (forms.send.units[d.u] || 0) + +d.d)); renderSheet(); return; }
    case 'sall': forms.send.units[d.u] = v.units[d.u] || 0; renderSheet(); return;
    case 'send': {
      const f = forms.send, units = {};
      for (const k in f.units) if (f.units[k] > 0) units[k] = f.units[k];
      doCmd({ k: 'send', v: v.id, to: f.target, units, mode: f.mode });
      f.units = {}; closeSheet();
      return;
    }
    case 'open': { const k = d.k, key = k === 'b' ? d.key : +d.key; openSheet(k, key); return; }
    case 'tile': {
      const tv = S.villages[+d.id];
      if (has3D) { if (view3d !== 'kaart') navTo('kaart'); SC.focusTile(tv.x, tv.y); }
      openSheet('t', { vid: tv.id });
      return;
    }
    case 'goto-dorp': navTo('dorp'); return;
    case 'dorpen': openSheet('dorpen', null, true); return;
    case 'focus': doCmd({ k: 'focus', v: v.id, f: d.f }); return;
    case 'herh': {
      const U = E.UNITS[d.u], n = Math.max(1, forms.train[d.u] || 1);
      const on = v.repeat && v.repeat[U.bld] && v.repeat[U.bld].u === d.u;
      doCmd(on ? { k: 'repeat', v: v.id, b: U.bld } : { k: 'repeat', v: v.id, u: d.u, n });
      return;
    }
    case 'herh-stop': doCmd({ k: 'repeat', v: v.id, b: d.b }); return;
    case 'posttab': postTab = d.t; renderSheet(true); $('#sh-body').scrollTop = postTab === 'chat' ? 1e6 : 0; if (postTab === 'chat') setTimeout(() => { const i = $('#f-chat'); if (i) i.focus(); }, 50); return;
    case 'chat': {
      const i = $('#f-chat'), text = i ? i.value.trim() : '';
      if (!text) return;
      doCmd({ k: 'chat', text }); forms.chat = ''; if (i) i.value = '';
      return;
    }
    case 'pm': {
      const i = $('#f-pm'), text = i ? i.value.trim() : '';
      if (!text) return;
      doCmd({ k: 'chat', text, to: +d.id }); if (i) i.value = '';
      toast('Bericht verstuurd', 'good');
      return;
    }
    case 'pull': {
      const x = S.villages[+d.id];
      if (!x || x.owner !== me) return;
      doCmd({ k: 'pull', v: v.id, from: x.id });
      return;
    }
    case 'unq': doCmd({ k: 'unq', v: v.id, i: +d.i }); return;
    case 'sallatk': {
      const f = forms.send; f.units = {};
      for (const k in v.units) {
        const u = E.UNITS[k];
        if (u.hidden || !v.units[k]) continue;
        if (f.mode === 'verplaatsen' || (f.mode === 'verkennen' ? u.role === 'spy' : (u.role === 'off' || u.role === 'cav' || (u.role === 'ram' && f.mode === 'aanval')))) f.units[k] = v.units[k];
      }
      if (!Object.keys(f.units).length) toast('Je hebt geen aanvallers thuis.', 'bad');
      renderSheet(); return;
    }
    case 'again': {
      const r = S.reports.find(x => x.id === +d.id);
      if (!r) return;
      const fv = S.villages[r.from.id], tv = S.villages[r.to.id];
      if (!fv || fv.owner !== me) return;
      setCur(fv.id);
      const units = {};
      for (const k in r.att.units) { const n = Math.min(r.att.units[k], fv.units[k] || 0); if (n > 0) units[k] = n; }
      forms.send = { target: tv.id, mode: r.kind === 'verkenning' ? 'verkennen' : r.kind, units };
      if (!Object.keys(units).length) toast('Die troepen zijn nog niet terug.', 'bad');
      if (has3D) { SC.sync(); navTo('kaart'); SC.focusTile(tv.x, tv.y); }
      openSheet('t', { vid: tv.id });
      return;
    }
    case 'setcur': {
      const x = S.villages[+d.id];
      if (!x || x.owner !== me) return;
      setCur(x.id); forms.send.target = -1;
      if (has3D) SC.sync();
      navTo('dorp'); updateHud();
      toast(`Je bent nu in ${x.name}`, '');
      return;
    }
    case 'found': doCmd({ k: 'send', v: v.id, to: -1, units: { kolonist: 3 }, mode: 'stichten', tile: { x: +d.x, y: +d.y } }); closeSheet(); return;
    case 'diplo': openSheet('diplo', +d.id, true); return;
    case 'dp': doCmd({ k: 'diplo', to: +d.id, a: d.a, amt: +d.amt || 0, v: v.id }); return;
    case 'rep': { readSet.add(+d.id); openSheet('rep', +d.id, true); updateHud(); return; }
    case 'tab': openSheet(d.tab, null, true); return;
    case 'readall': S.reports.forEach(r => { if (r.pid === me) readSet.add(r.id); }); renderSheet(true); updateHud(); return;
    case 'claim': doCmd({ k: 'claim', v: v.id }); return;
    case 'pause': closeSheet(); if (MP) olPause(!MP.paused()); else showPause(); return;
    case 'resume': paused = false; closeModal(); return;
    case 'save': saveNow(); toast('Spel opgeslagen', 'good'); return;
    case 'export': exportGame(); return;
    case 'quit': toMenu(); return;
    case 'quality': prefs.quality = d.q; store(PREF_KEY, prefs); if (has3D) SC.setQuality(d.q); renderSheet(true); return;
    case 'res': {
      const r = d.r, pm = E.prodPerMin(S, v), c = E.capOf(v, r);
      const net = r === 'g' ? pm.g - pm.up : pm[r];
      toast(`${E.RES_NAME[r]}: ${net < 0 ? '−' : '+'}${num(Math.abs(perReal(net)))}${pu()} · opslag ${num(c)}`, net < 0 ? 'bad' : '');
      return;
    }
  }
}
function copyText(t) {
  const done = () => toast('Link gekopieerd', 'good');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => prompt('Kopieer deze link:', t));
  else prompt('Kopieer deze link:', t);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act],[data-nav],#banner,#quest,#fab,#btn-pause,#mode,#vprev,#vnext,#bld');
  if (!b || b.disabled) return;
  if (b.tagName === 'A') e.preventDefault();
  if (b.dataset.nav) { navTo(b.dataset.nav); return; }
  if (b.id === 'banner') { navTo('leger'); return; }
  if (b.id === 'btn-pause') { if (S && pauses() && !S.over) { if (MP) olPause(!MP.paused()); else showPause(); } return; }
  if (b.id === 'fab') { if (S) openSheet(view3d === 'dorp' ? 'lijst' : 'doelen', null, true); return; }
  if (b.id === 'mode') { if (S) openSheet('dorpen', null, true); return; }
  if (b.id === 'vprev' || b.id === 'vnext') { if (S) cycleVillage(b.id === 'vnext' ? 1 : -1); return; }
  if (b.id === 'bld') { if (S) openSheet('lijst', null, true); return; }
  if (b.id === 'quest') {
    const st = S && E.questState(S, me);
    if (!st) return;
    if (st.done) doCmd({ k: 'claim', v: cap().id });
    else toast(st.q.hint || st.q.t, '');
    return;
  }
  act(b);
});
document.addEventListener('input', e => {
  if (e.target.id === 'f-name') newOpts.name = e.target.value.slice(0, 24);
  if (e.target.id === 'f-naam') { prefs.naam = e.target.value.trim().slice(0, 18); store(PREF_KEY, prefs); }
  if (e.target.id === 'f-chat') forms.chat = e.target.value;
});
document.addEventListener('change', e => {
  if (e.target.id === 'f-dorp' && OL.code && N.ready) {
    const nm = e.target.value.trim().slice(0, 24);
    if (nm) N.update(`games/${OL.code}/players/${N.uid}`, { village: nm }).catch(() => {});
  }
  if (e.target.id === 'f-import' && e.target.files && e.target.files[0]) importGame(e.target.files[0]);
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'bh-form') return;
  e.preventDefault();
  const nm = $('#f-bh-naam').value, ww = $('#f-bh-ww').value;
  if (!nm.trim() || !ww) { toast('Vul je gebruikersnaam en wachtwoord in.', 'bad'); return; }
  bhRun(() => N.admin.login(nm, ww));
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'f-chat') act({ dataset: { act: 'chat' } });
  else if (e.target.id === 'f-code') act({ dataset: { act: 'ol-join' } });
  else if (e.target.id === 'f-pm') { const b = document.querySelector('[data-act="pm"]'); if (b) act(b); }
});

/* ---------- foutmeldingen ---------- */
const seenErr = new Set();
function showErr(msg) {
  if (seenErr.has(msg) || seenErr.size > 5) return;
  seenErr.add(msg);
  toast('Technische fout (' + msg.slice(0, 90) + '). Maak gerust een screenshot voor Claude.', 'bad');
}
function guard(tag, fn) { try { fn(); } catch (e) { showErr(`${tag}: ${e && e.message ? e.message : e}`); } }
window.addEventListener('error', e => { if (e && e.message) showErr(e.message); });

/* ---------- hoofdlus ---------- */
let last = performance.now(), uiAcc = 0, syncAcc = 0, saveAcc = 0, cloudAcc = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
  last = now;
  if (!S) return;
  if (MP) guard('online', () => {
    MP.update(14);
    syncMP();
    olTick(now);
  });
  else guard('spel', () => { if (!S.over && !paused) E.advance(S, dt * rate()); });
  if (!S) return;
  guard('meldingen', drainEvents);
  uiAcc += dt;
  if (uiAcc > 0.2) { uiAcc = 0; guard('balk', updateHud); guard('paneel', () => renderSheet(false)); guard('doel', updateQuest); }
  syncAcc += dt;
  if (has3D && syncAcc > 0.3) { syncAcc = 0; guard('3d', () => SC.sync()); }
  if (S.over && !endShown) guard('einde', showEnd);
  else if (MP && !S.over && !ME().alive && !deadShown) guard('einde', showDead);
  saveAcc += dt; cloudAcc += dt;
  if (!MP && saveAcc > 5) { saveAcc = 0; guard('opslaan', saveLocal); }
  if (cloudAcc > 60) { cloudAcc = 0; saveCloud(); }
  if (has3D) guard('3d', () => SC.frame(dt));
}
document.addEventListener('visibilitychange', () => {
  if (!S) return;
  if (document.hidden) {
    hiddenAt = Date.now();
    saveNow();
    if (!MP && pauses() && !S.over) paused = true;
  } else {
    const ms = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0; last = performance.now();
    if (MP) return; // online rekent de lus vanzelf bij
    if (pauses()) { if (!S.over && paused && $('#modal').classList.contains('hide')) showPause(); }
    else catchUp(ms);
  }
});
window.addEventListener('pagehide', () => { if (S) saveLocal(); });
window.addEventListener('resize', () => { if (has3D) SC.resize(); });

function boot() {
  try {
    if (window.THREE && SC) {
      SC.init($('#gl'), { labels: $('#labels'), labelFn, onTap, quality: prefs.quality });
      SC.onError(showErr);
      has3D = true;
    }
  } catch (err) { has3D = false; if (window.console) console.error(err); }
  const code = new URLSearchParams(location.search).get('spel');
  if (code && N && N.configured()) {
    history.replaceState(null, '', location.pathname);
    menuStep = 'online'; renderMenu();
    if (naam()) olOpen(code.toUpperCase()); else { toast('Vul je naam in en tik op Meedoen.', ''); const i = $('#f-code'); if (i) i.value = code.toUpperCase(); }
  } else renderMenu();
  requestAnimationFrame(t => { last = t; loop(t); });
  pollCloud();
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !window.claude) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
window.__veldheer = { get S() { return S; }, get me() { return me; }, get MP() { return MP; }, E, OL };
})();
