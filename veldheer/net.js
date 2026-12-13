/* Veldheer — verbinding met Firebase Realtime Database (online spelen).
   Laadt de Firebase-bibliotheek pas als je online gaat spelen, zodat alleen spelen ook offline werkt.
   De instellingen staan in config.js (window.VELDHEER_FIREBASE). */
(function (root) {
'use strict';

const VERSIONS = ['12.12.0'];
const PARTS = ['app', 'auth', 'database'];
const SOURCES = [
  ...VERSIONS.map(v => PARTS.map(p => `https://www.gstatic.com/firebasejs/${v}/firebase-${p}-compat.js`)),
  PARTS.map(p => `https://cdnjs.cloudflare.com/ajax/libs/firebase/12.3.0/firebase-${p}-compat.min.js`),
];

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = () => res();
    s.onerror = () => { s.remove(); rej(new Error('kan ' + src + ' niet laden')); };
    document.head.appendChild(s);
  });
}
async function loadSDK() {
  if (root.firebase && root.firebase.database && root.firebase.auth) return;
  let last = null;
  for (const set of SOURCES) {
    try {
      for (const src of set) {
        const part = (src.match(/firebase-(\w+)-compat/) || [])[1];
        if (root.firebase && (part === 'app' || root.firebase[part])) continue;
        await loadScript(src);
      }
      if (root.firebase && root.firebase.database && root.firebase.auth) return;
    } catch (e) { last = e; }
  }
  throw last || new Error('Firebase kon niet geladen worden');
}

const N = { ready: false, uid: null, offset: 0, connected: false, db: null, TS: null, listeners: new Set() };

N.configured = () => {
  const c = root.VELDHEER_FIREBASE;
  return !!(c && c.apiKey && c.databaseURL);
};

function waitAuth(auth) {
  return new Promise((res, rej) => {
    let done = false;
    const off = auth.onAuthStateChanged(u => {
      if (done) return;
      done = true;
      try { off(); } catch (e) { /* oud */ }
      if (u) res(u); else auth.signInAnonymously().then(c => res(c.user), rej);
    }, err => { if (!done) { done = true; rej(err); } });
  });
}

let initP = null;
N.init = function () {
  if (N.ready) return Promise.resolve(N.uid);
  if (!N.configured()) return Promise.reject(new Error('Online spelen is nog niet ingesteld (config.js).'));
  if (initP) return initP;
  initP = (async () => {
    await loadSDK();
    const fb = root.firebase;
    if (!fb.apps || !fb.apps.length) fb.initializeApp(root.VELDHEER_FIREBASE);
    const user = await Promise.race([waitAuth(fb.auth()), new Promise((_, rej) => setTimeout(() => rej(new Error('Inloggen duurt te lang. Staat Anoniem inloggen aan in Firebase?')), 15000))]);
    N.uid = user.uid;
    N.db = fb.database();
    N.TS = fb.database.ServerValue.TIMESTAMP;
    N.db.ref('.info/serverTimeOffset').on('value', s => { N.offset = +s.val() || 0; });
    N.db.ref('.info/connected').on('value', s => { N.connected = !!s.val(); N.listeners.forEach(f => { try { f(N.connected); } catch (e) { /* negeren */ } }); });
    N.ready = true;
    return N.uid;
  })();
  initP.catch(() => { initP = null; });
  return initP;
};
N.onConnection = f => { N.listeners.add(f); return () => N.listeners.delete(f); };
N.now = () => Date.now() + N.offset;
N.ref = path => N.db.ref(path);
N.get = path => N.db.ref(path).once('value').then(s => s.val());
N.set = (path, v) => N.db.ref(path).set(v);
N.update = (path, obj) => N.db.ref(path).update(obj);
N.remove = path => N.db.ref(path).remove();
N.watch = (path, cb) => {
  const ref = N.db.ref(path);
  const fn = ref.on('value', s => cb(s.val()), () => cb(null));
  return () => ref.off('value', fn);
};
// alle kinderen (in sleutelvolgorde) en daarna elke nieuwe; resolve zodra de bestaande binnen zijn
N.watchChildren = (path, onAdd, onRemove) => {
  const ref = N.db.ref(path);
  const fa = ref.on('child_added', s => onAdd(s.key, s.val()));
  const fr = ref.on('child_removed', s => onRemove && onRemove(s.key));
  const unsub = () => { ref.off('child_added', fa); ref.off('child_removed', fr); };
  const ready = ref.once('value').then(() => true);
  return { unsub, ready };
};
N.push = (path, v) => {
  const r = N.db.ref(path).push();
  r.set(v).catch(e => { if (N.onPushError) N.onPushError(e); });
  return r.key;
};
N.presence = path => {
  const ref = N.db.ref(path);
  ref.update({ on: true, seen: N.TS }).catch(() => {});
  ref.onDisconnect().update({ on: false, seen: N.TS });
  return () => { ref.onDisconnect().cancel(); ref.update({ on: false, seen: N.TS }).catch(() => {}); };
};

root.VeldheerNet = N;
})(typeof window !== 'undefined' ? window : globalThis);
