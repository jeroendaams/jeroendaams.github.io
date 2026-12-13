/* Veldheer — 3D-weergave (Three.js r128): dorp en wereldkaart in low-poly stijl,
   met touch-bediening (slepen, knijpen, tikken) en zwevende labels. */
(function (root) {
'use strict';
const SC = {};
let T, E, renderer, camera, canvas, labelBox, labelFn, onTap;
const P = { me: 0, cur: null }; // wie kijkt er (online: jouw spelernummer) en welk dorp
const meP = () => S.players[P.me] || S.players[0];
let S = null, view = 'dorp', quality = 'hoog', detail = 1, clockT = 0, frameSkip = 0;
const ray = { rc: null, v2: null };

/* ---------- caches en bouwstenen ---------- */
const geoC = new Map(), matC = new Map();
function G(key, make) { let g = geoC.get(key); if (!g) { g = make(); geoC.set(key, g); } return g; }
function flat(g) { const n = g.index ? g.toNonIndexed() : g; n.computeVertexNormals(); return n; }
function M(color, extra) {
  const key = String(color) + (extra ? JSON.stringify(extra) : '');
  let m = matC.get(key);
  if (!m) {
    const Cls = extra && extra.basic ? T.MeshBasicMaterial : T.MeshLambertMaterial;
    const o = Object.assign({ color }, extra || {}); delete o.basic;
    m = new Cls(o); matC.set(key, m);
  }
  return m;
}
function mesh(geo, color, o) {
  const m = new T.Mesh(geo, color && color.isMaterial ? color : M(color));
  m.castShadow = !(o && o.noCast); m.receiveShadow = !!(o && o.recv);
  return m;
}
const f2 = x => Math.round(x * 100) / 100;
const box = (w, h, d) => G(`b${f2(w)},${f2(h)},${f2(d)}`, () => flat(new T.BoxGeometry(f2(w), f2(h), f2(d))));
const cyl = (rt, rb, h, s = 8) => G(`c${f2(rt)},${f2(rb)},${f2(h)},${s}`, () => flat(new T.CylinderGeometry(f2(rt), f2(rb), f2(h), s)));
const cone = (r, h, s = 6) => G(`k${f2(r)},${f2(h)},${s}`, () => flat(new T.ConeGeometry(f2(r), f2(h), s)));
const ico = (r, d = 0) => G(`i${f2(r)},${d}`, () => flat(new T.IcosahedronGeometry(f2(r), d)));
const dode = r => G(`d${f2(r)}`, () => flat(new T.DodecahedronGeometry(f2(r), 0)));
const prism = (r, len) => G(`p${f2(r)},${f2(len)}`, () => { const g = new T.CylinderGeometry(f2(r), f2(r), f2(len), 3); g.rotateX(-Math.PI / 2); g.rotateY(Math.PI / 2); return flat(g); });
function srand(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => (s = s * 16807 % 2147483647) / 2147483647; }
function put(o, x, y, z, parent) { o.position.set(x, y, z); if (parent) parent.add(o); return o; }

function house(w, d, h, wall, roof, roofScale) {
  const g = new T.Group();
  put(mesh(box(w, h, d), wall), 0, h / 2, 0, g);
  const r = (d + 0.3) / 1.732, rs = roofScale || 1;
  const pr = put(mesh(prism(r, w + 0.3), roof), 0, h + r / 2 * rs, 0, g);
  pr.scale.y = rs;
  return g;
}
function pyramidRoof(w, h, color) { const m = mesh(cone(w * 0.78, h, 4), color); m.rotation.y = Math.PI / 4; return m; }
function flag(color, h) {
  const g = new T.Group();
  put(mesh(cyl(0.035, 0.035, h, 4), 0x5b4636), 0, h / 2, 0, g);
  const f = put(mesh(box(0.55, 0.34, 0.03), color), 0.29, h - 0.2, 0, g);
  g.userData.flag = f;
  return g;
}
const instMatC = new Map();
function MI(color, colored, extra) {
  const key = (colored ? 'c' : 'u') + String(color) + (extra ? JSON.stringify(extra) : '');
  let m = instMatC.get(key);
  if (!m) { m = new T.MeshLambertMaterial(Object.assign({ color }, extra || {})); instMatC.set(key, m); }
  return m;
}
function inst(geo, color, list, opts) {
  const colored = list.some(it => it[8] != null);
  const im = new T.InstancedMesh(geo, MI(colored ? 0xffffff : color, colored), list.length);
  im.frustumCulled = false;
  const m4 = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), p = new T.Vector3(), s = new T.Vector3();
  list.forEach((it, i) => {
    p.set(it[0], it[1], it[2]); e.set(it[4] || 0, it[3] || 0, it[9] || 0); q.setFromEuler(e);
    s.set(it[5] || 1, it[6] || it[5] || 1, it[7] || it[5] || 1);
    m4.compose(p, q, s); im.setMatrixAt(i, m4);
    if (colored) im.setColorAt(i, new T.Color(it[8] != null ? it[8] : color));
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = !(opts && opts.noCast); im.receiveShadow = !!(opts && opts.recv);
  return im;
}

/* ---------- dorp ---------- */
const FIELD_R = 17.5, SLOT_R = 6.9, WALL_R = 10.9, PLOT_R = 2.7, ROAD_R = 13.9;
const GAP = Math.PI / 2, GAPW = 0.16;
const V = { scene: null, sun: null, plots: {}, cam: { az: 0.25, pol: 0.9, d: 48 }, labels: null, sel: null, clouds: [], anims: [] };
const FIELD_COL = { w: 0x4c8738, c: 0xb8693a, i: 0x8d9097, g: 0xc9a540 };
function fieldPos(i) { const a = (i * 30 + 15) * Math.PI / 180; return [Math.cos(a) * FIELD_R, Math.sin(a) * FIELD_R]; }
function slotPos(i) { const a = (i * 45 + 22.5) * Math.PI / 180; return [Math.cos(a) * SLOT_R, Math.sin(a) * SLOT_R]; }
function inGap(a, w) { return Math.abs(((a - GAP + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < (w || GAPW); }
function hillY(x, z) {
  const d = Math.hypot(x, z);
  if (d <= 24) return 0;
  let y = (d - 24) * 0.1 * (0.6 + 0.4 * Math.sin(x * 0.17) * Math.cos(z * 0.13));
  if (Math.abs(x) < 2.6 && z > 0) y *= 0.2;
  return y;
}
// platte ring (weg of looppad), met een opening bij de poort als gapW > 0
function ringGeo(R, w, gapW) {
  return G(`ring${f2(R)},${f2(w)},${f2(gapW)}`, () => {
    const g = new T.RingGeometry(R - w / 2, R + w / 2, 96, 1, -Math.PI / 2 + gapW, Math.PI * 2 - 2 * gapW);
    g.rotateX(-Math.PI / 2);
    return g;
  });
}
// ronde band (bindbalk van een palissade) met opening bij de poort
function bandGeo(R, r) {
  return G(`band${f2(R)},${f2(r)}`, () => {
    const g = new T.TorusGeometry(R, r, 3, 120, Math.PI * 2 - 2 * GAPW);
    g.rotateX(Math.PI / 2);
    g.rotateY(-(GAP + GAPW));
    return g;
  });
}

/* hal met stenen voet, vakwerk, ramen met luiken, deur en eventueel schoorsteen */
function hall(w, d, h, wall, roof, o) {
  o = o || {};
  const g = new T.Group(), base = 0.28, top = base + h;
  put(mesh(box(w + 0.14, base, d + 0.14), 0x9d968b), 0, base / 2, 0, g);
  put(mesh(box(w, h, d), wall), 0, base + h / 2, 0, g);
  const r = (d + 0.4) / 1.732, rs = o.roofScale || 1;
  put(mesh(prism(r, w + 0.4), roof), 0, top + r / 2 * rs, 0, g).scale.y = rs;
  if (o.beams !== false) {
    const bc = 0x553a25, posts = [], hb = [], sb = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push([sx * w / 2, base + h / 2, sz * d / 2]);
    for (const sz of [-1, 1]) { hb.push([0, top - 0.05, sz * (d / 2 + 0.02)]); hb.push([0, base + 0.06, sz * (d / 2 + 0.02)]); }
    for (const sx of [-1, 1]) sb.push([sx * (w / 2 + 0.02), top - 0.05, 0]);
    g.add(inst(box(0.13, h, 0.13), bc, posts, { noCast: true }));
    g.add(inst(box(w, 0.09, 0.05), bc, hb, { noCast: true }));
    g.add(inst(box(0.05, 0.09, d), bc, sb, { noCast: true }));
  }
  const nw = o.win != null ? o.win : Math.max(1, Math.floor(w / 0.85));
  if (nw > 0) {
    const wins = [], shut = [], wy = base + h * 0.58;
    for (let k = 0; k < nw; k++) {
      const x = -w / 2 + (k + 0.5) * w / nw;
      for (const sz of [1, -1]) {
        if (sz === 1 && o.door !== false && Math.abs(x) < 0.4) continue;
        wins.push([x, wy, sz * (d / 2 + 0.02)]);
        shut.push([x - 0.17, wy, sz * (d / 2 + 0.03)]); shut.push([x + 0.17, wy, sz * (d / 2 + 0.03)]);
      }
    }
    if (wins.length) { g.add(inst(box(0.24, 0.3, 0.05), 0x2e2a27, wins, { noCast: true })); g.add(inst(box(0.08, 0.32, 0.05), o.shutter || 0x3f6a3a, shut, { noCast: true })); }
  }
  if (o.door !== false) {
    put(mesh(box(0.5, 0.78, 0.06), 0x6b4a2f, { noCast: true }), 0, base + 0.39, d / 2 + 0.03, g);
    put(mesh(box(0.8, 0.1, 0.4), 0x9d968b), 0, 0.05, d / 2 + 0.25, g);
  }
  if (o.chimney) put(mesh(box(0.32, 0.95, 0.32), 0x8b847a), w * 0.28, top + r * 0.35, -d * 0.18, g);
  g.userData.top = top;
  return g;
}
function barrels(g, list) { if (list.length) g.add(inst(cyl(0.17, 0.17, 0.42, 8), 0x8a5a33, list.map(p => [p[0], 0.21, p[1]]))); }
function crates(g, list) { if (list.length) g.add(inst(box(0.38, 0.38, 0.38), 0xc49a5e, list.map(p => [p[0], 0.19 + (p[2] || 0) * 0.38, p[1], p[3] || 0]))); }
function horse(col) {
  const g = new T.Group();
  put(mesh(box(0.85, 0.34, 0.3), col), 0, 0.62, 0, g);
  g.add(inst(box(0.08, 0.46, 0.08), 0x3d2a1c, [[-0.32, 0.23, -0.1], [-0.32, 0.23, 0.1], [0.32, 0.23, -0.1], [0.32, 0.23, 0.1]]));
  const nk = put(mesh(box(0.18, 0.42, 0.16), col), 0.42, 0.86, 0, g); nk.rotation.z = -0.5;
  put(mesh(box(0.36, 0.16, 0.14), col), 0.6, 1.02, 0, g);
  put(mesh(box(0.06, 0.3, 0.06), 0x2a1d14), -0.46, 0.6, 0, g).rotation.z = 0.4;
  return g;
}
function person(shirt) {
  const g = new T.Group();
  put(mesh(box(0.2, 0.26, 0.14), 0x4a3b30), 0, 0.13, 0, g);
  put(mesh(cyl(0.12, 0.15, 0.36, 6), shirt), 0, 0.44, 0, g);
  put(mesh(ico(0.11), 0xf0c8a0), 0, 0.72, 0, g);
  return g;
}
function crenels(R, y, n, col, g, size) {
  const list = [];
  for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2; list.push([Math.cos(a) * R, y, Math.sin(a) * R, -a]); }
  g.add(inst(box(size || 0.18, 0.22, 0.18), col, list));
}
function tower(g, x, z, h, r, roofCol, o) {
  o = o || {};
  const t = put(new T.Group(), x, 0, z, g);
  put(mesh(cyl(r, r * 1.1, h, 10), o.col || 0xb7b1a6), 0, h / 2, 0, t);
  put(mesh(cyl(r * 1.12, r * 1.12, 0.12, 10), 0xa49e93), 0, h, 0, t);
  crenels(r * 1.05, h + 0.14, 8, 0xa49e93, t, r * 0.3);
  if (roofCol != null) put(mesh(cone(r * 1.3, r * 2, 10), roofCol), 0, h + 0.22 + r, 0, t);
  const wl = [];
  for (let k = 0; k < (o.win || 2); k++) { const a = k * Math.PI * 2 / (o.win || 2) + 0.4; wl.push([Math.cos(a) * r * 1.01, h * 0.62, Math.sin(a) * r * 1.01, -a + Math.PI / 2]); }
  t.add(inst(box(0.12, 0.3, 0.06), 0x2e2a27, wl, { noCast: true }));
  return t;
}

function buildVillageScene() {
  V.anims = [];
  const sc = new T.Scene();
  sc.background = new T.Color(0xa9d6ee);
  sc.fog = new T.Fog(0xa9d6ee, 70, 170);
  sc.add(new T.HemisphereLight(0xeef6ff, 0x6c8a4a, 0.72));
  const sun = new T.DirectionalLight(0xfff0d6, 0.82);
  sun.position.set(20, 36, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(detail >= 2 ? 4096 : 2048, detail >= 2 ? 4096 : 2048);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 5, far: 100 });
  sun.shadow.bias = -0.0006;
  sun.shadow.camera.updateProjectionMatrix();
  sc.add(sun); V.sun = sun;

  // golvend grasland
  const pg = new T.PlaneGeometry(240, 240, 80, 80);
  pg.rotateX(-Math.PI / 2);
  const pos = pg.attributes.position, rr = srand(77);
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k);
    pos.setY(k, hillY(x, z) + (Math.hypot(x, z) > 24 ? rr() * 0.5 : 0) - 0.02);
  }
  const ground = flat(pg);
  const cols = new Float32Array(ground.attributes.position.count * 3);
  const c = new T.Color(), r2 = srand(5);
  for (let k = 0; k < cols.length / 9; k++) {
    const hgt = ground.attributes.position.getY(k * 3);
    c.setHex(hgt > 3.2 ? 0x7fa35a : 0x86bd57).offsetHSL(0, 0, (r2() - 0.5) * 0.06);
    for (let j = 0; j < 3; j++) { cols[k * 9 + j * 3] = c.r; cols[k * 9 + j * 3 + 1] = c.g; cols[k * 9 + j * 3 + 2] = c.b; }
  }
  ground.setAttribute('color', new T.BufferAttribute(cols, 3));
  const gm = new T.Mesh(ground, new T.MeshLambertMaterial({ vertexColors: true }));
  gm.receiveShadow = true; sc.add(gm);

  // plein, wegen en paden
  const dirt = 0xd4bd8e, road = 0xc6aa78;
  put(mesh(cyl(WALL_R + 0.6, WALL_R + 0.8, 0.08, 64), dirt, { recv: true, noCast: true }), 0, 0.03, 0, sc);
  put(mesh(cyl(3.3, 3.4, 0.1, 32), 0xbfb6a3, { recv: true, noCast: true }), 0, 0.05, 0, sc);
  const rm = new T.Mesh(ringGeo(ROAD_R, 1.3, 0), M(road)); rm.position.y = 0.04; rm.receiveShadow = true; sc.add(rm);
  put(mesh(box(1.8, 0.07, 26 - WALL_R), road, { recv: true, noCast: true }), 0, 0.045, (WALL_R + 26) / 2, sc);
  put(mesh(box(1.5, 0.07, WALL_R - 3.2), road, { recv: true, noCast: true }), 0, 0.055, (WALL_R + 3.2) / 2, sc);
  for (let i = 0; i < 8; i++) {
    const a = (i * 45 + 22.5) * Math.PI / 180, len = SLOT_R - 3.4;
    const s = put(mesh(box(0.9, 0.06, len), road, { recv: true, noCast: true }), Math.cos(a) * (3.4 + len / 2 - 0.6), 0.055, Math.sin(a) * (3.4 + len / 2 - 0.6), sc);
    s.rotation.y = Math.PI / 2 - a;
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 + 15) * Math.PI / 180, len = FIELD_R - PLOT_R - ROAD_R;
    const s = put(mesh(box(0.7, 0.06, len), road, { recv: true, noCast: true }), Math.cos(a) * (ROAD_R + len / 2), 0.045, Math.sin(a) * (ROAD_R + len / 2), sc);
    s.rotation.y = Math.PI / 2 - a;
  }
  // put en marktkraam op het plein
  const well = put(new T.Group(), 1.9, 0, 4.4, sc);
  put(mesh(cyl(0.5, 0.55, 0.55, 10), 0xa49e93), 0, 0.28, 0, well);
  put(mesh(cyl(0.38, 0.38, 0.05, 10), 0x4a86c0, { noCast: true }), 0, 0.53, 0, well);
  for (const sx of [-1, 1]) put(mesh(box(0.08, 1.1, 0.08), 0x6b4a2f), sx * 0.45, 0.8, 0, well);
  put(pyramidRoof(1.2, 0.45, 0x8a4a2f), 0, 1.5, 0, well);
  const stall = put(new T.Group(), -2.0, 0, 4.3, sc);
  stall.rotation.y = 0.5;
  put(mesh(box(1.3, 0.5, 0.6), 0x8a6a45), 0, 0.25, 0, stall);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(mesh(box(0.06, 1.2, 0.06), 0x6b4a2f), sx * 0.6, 0.6, sz * 0.28, stall);
  put(mesh(box(1.5, 0.05, 0.8), 0xd9443a), 0, 1.22, 0, stall).rotation.x = 0.15;
  const fruit = [];
  for (let k = 0; k < 6; k++) fruit.push([-0.45 + k * 0.18, 0.56, 0.05]);
  stall.add(inst(ico(0.08), 0xe8a33b, fruit));
  // lantaarns langs de hoofdweg
  const lp = [], lt = [];
  for (let k = 0; k < 4; k++) for (const sx of [-1, 1]) { const z = WALL_R + 2 + k * 3.2; lp.push([sx * 1.3, 0.55, z]); lt.push([sx * 1.3, 1.15, z]); }
  sc.add(inst(box(0.07, 1.1, 0.07), 0x4a3a2c, lp));
  sc.add(inst(box(0.18, 0.2, 0.18), 0xffd27a, lt, { noCast: true }));
  // struiken en rotsen tussen muur en velden
  const rb = srand(21), bush = [], rock = [];
  for (let k = 0; k < 60; k++) {
    const a = rb() * Math.PI * 2, d = WALL_R + 1.2 + rb() * 1.6;
    if (inGap(a, 0.3)) continue;
    const s = 0.35 + rb() * 0.35;
    bush.push([Math.cos(a) * d, s * 0.5, Math.sin(a) * d, rb() * 3, 0, s, s * 0.8, s, new T.Color(0x4f9a43).offsetHSL(0, 0, (rb() - 0.5) * 0.1).getHex()]);
  }
  for (let k = 0; k < 30; k++) {
    const a = rb() * Math.PI * 2, d = 21 + rb() * 3;
    if (inGap(a, 0.15)) continue;
    rock.push([Math.cos(a) * d, 0.15, Math.sin(a) * d, rb() * 3, rb(), 0.4 + rb() * 0.5]);
  }
  sc.add(inst(ico(0.6), 0xffffff, bush));
  sc.add(inst(dode(0.6), 0x8d9097, rock));

  // bos rondom
  const rt = srand(31), trunks = [], low = [], high = [];
  for (let k = 0; k < 190; k++) {
    const a = rt() * Math.PI * 2, d = 23.5 + rt() * 42;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x) < 3.2 && z > 0) continue;
    const s = 0.9 + rt() * 1.0, y = hillY(x, z);
    const col = new T.Color(0x3e7d3a).offsetHSL((rt() - 0.5) * 0.04, 0, (rt() - 0.5) * 0.08).getHex();
    trunks.push([x, y + 0.2 * s, z, 0, 0, s]);
    low.push([x, y + 0.8 * s, z, rt() * 3, 0, s, s, s, col]);
    high.push([x, y + 1.25 * s, z, rt() * 3, 0, s, s, s, col]);
  }
  sc.add(inst(cyl(0.08, 0.11, 0.4, 5), 0x7a5230, trunks));
  sc.add(inst(cone(0.55, 0.95, 6), 0xffffff, low));
  sc.add(inst(cone(0.38, 0.7, 6), 0xffffff, high));
  const rm2 = srand(9);
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2 + rm2() * 0.3, d = 88 + rm2() * 16, h = 18 + rm2() * 14;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    put(mesh(cone(h * 0.8, h, 5), 0x8d96a0, { noCast: true }), x, h / 2 + 2, z, sc).rotation.y = rm2() * 3;
    put(mesh(cone(h * 0.27, h * 0.33, 5), 0xf3f6f8, { noCast: true }), x, h * 0.84 + 2, z, sc).rotation.y = rm2() * 3;
  }
  V.clouds = [];
  const rc = srand(13), nc = detail >= 2 ? 12 : 8;
  for (let k = 0; k < nc; k++) {
    const g = makeCloud(rc, detail >= 2, false);
    const a = k / nc * Math.PI * 2 + rc() * 0.4, r = 46 + rc() * 28;
    put(g, Math.cos(a) * r, 16 + rc() * 8, Math.sin(a) * r, sc);
    g.rotation.y = rc() * Math.PI;
    Object.assign(g.userData, { a, r, speed: 0.006 + rc() * 0.008 });
    V.clouds.push(g);
  }
  // onzichtbare wolken die alleen een schaduw over het dorp laten trekken
  for (let k = 0; k < 3; k++) {
    const g = makeCloud(rc, true, true);
    put(g, -40 + k * 30, 34, -12 + k * 10, sc);
    Object.assign(g.userData, { drift: 0.9 + rc() * 0.6, shadowOnly: true });
    V.clouds.push(g);
  }
  if (detail >= 2) addUltraVillage(sc);
  // dorpelingen die rondlopen
  const shirts = [0x3f6db3, 0xb4503a, 0x6a8f3a, 0xc98a12, 0x7a4fa3, 0x4a4a4a];
  for (let k = 0; k < 7; k++) {
    const p = put(person(shirts[k % shirts.length]), 0, 0, 0, sc);
    const outer = k < 4, R0 = outer ? ROAD_R : 4.9, sp = (outer ? 0.07 : 0.11) * (k % 2 ? 1 : -1), off = k * 0.9;
    V.anims.push(t => {
      const a = off + t * sp;
      p.position.set(Math.cos(a) * R0, Math.abs(Math.sin(t * 7 + k)) * 0.05, Math.sin(a) * R0);
      p.rotation.y = -a + (sp > 0 ? Math.PI : 0);
    });
  }
  const ring = new T.Mesh(new T.RingGeometry(1, 1.1, 48), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: T.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.visible = false; sc.add(ring); V.sel = ring;

  V.scene = sc;
  V.plots = {};
  const mk = (id, x, z, ly) => {
    const g = new T.Group(); g.position.set(x, 0, z); sc.add(g);
    const el = document.createElement('div'); el.className = 'lbl'; V.labels.appendChild(el);
    V.plots[id] = { g, sig: null, anims: [], el, html: '', anchor: new T.Vector3(x, ly, z) };
  };
  for (let i = 0; i < 12; i++) { const [x, z] = fieldPos(i); mk('f' + i, x, z, 2.6); }
  for (let i = 0; i < 8; i++) { const [x, z] = slotPos(i); mk('s' + i, x, z, 4.2); }
  mk('h', 0, 0, 6.6);
  mk('m', 0, 0, 0);
  mk('w', 0, -4.7, 4.6);
  for (const k in V.plots) { const p = V.plots[k]; p.kind = k[0]; p.key = k === 'h' ? 'hoofdgebouw' : k === 'm' ? 'muur' : k === 'w' ? 'wonder' : +k.slice(1); }
  V.vid = -1;
  const wa = 60 * Math.PI / 180;
  V.plots.m.anchor.set(Math.cos(wa) * WALL_R, 3.4, Math.sin(wa) * WALL_R);
}

/* pluizige wolk: zachte bollen met een platte onderkant, eigen materiaal om te kunnen vervagen */
function makeCloud(rc, big, shadowOnly) {
  const g = new T.Group();
  const mat = new T.MeshLambertMaterial({ color: 0xffffff, emissive: 0xb7c9da, emissiveIntensity: 0.35, transparent: true, opacity: 0.92, depthWrite: false });
  if (shadowOnly) { mat.colorWrite = false; mat.opacity = 0; }
  const n = big ? 8 : 6, len = big ? 9 : 7;
  for (let j = 0; j < n; j++) {
    const r = 1.4 + rc() * 1.5, x = (j / (n - 1) - 0.5) * len + (rc() - 0.5);
    const m = new T.Mesh(G('cloud' + r.toFixed(1), () => new T.IcosahedronGeometry(+r.toFixed(1), 2)), mat);
    m.position.set(x, r * 0.35 + rc() * 0.6 - Math.abs(x) * 0.12, (rc() - 0.5) * 2.2);
    m.scale.y = 0.78; m.castShadow = true; g.add(m);
  }
  const base = new T.Mesh(G('cloudb', () => new T.IcosahedronGeometry(1, 2)), mat);
  base.scale.set(len * 0.62, 0.7, 2.2); base.castShadow = true; g.add(base);
  g.userData.mat = mat;
  return g;
}

/* extra details voor de kwaliteit 'Extra mooi' */
function addUltraVillage(sc) {
  const rr = srand(404);
  const free = (x, z) => {
    const d = Math.hypot(x, z);
    if (d < WALL_R + 3 || (Math.abs(x) < 2.2 && z > 0)) return false;
    if (Math.abs(d - ROAD_R) < 1) return false;
    for (let i = 0; i < 12; i++) { const [fx, fz] = fieldPos(i); if (Math.hypot(x - fx, z - fz) < PLOT_R + 0.6) return false; }
    return Math.hypot(x + 27, z - 9) > 5;
  };
  const tufts = [], flowers = [], fcol = [0xffffff, 0xf2d34b, 0xb57ad6, 0xe0574f, 0x7fb3e8];
  for (let k = 0; k < 2600 && tufts.length < 1100; k++) {
    const a = rr() * Math.PI * 2, d = 12 + rr() * 50, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!free(x, z)) continue;
    const s = 0.5 + rr() * 0.6;
    tufts.push([x, hillY(x, z) + 0.12 * s, z, rr() * 3, 0, s, s * (0.8 + rr() * 0.6), s, new T.Color(0x5e9e3f).offsetHSL((rr() - 0.5) * 0.05, 0, (rr() - 0.5) * 0.12).getHex()]);
    if (rr() < 0.3) flowers.push([x + 0.3, hillY(x, z) + 0.16, z + 0.2, 0, 0, 1, 1, 1, fcol[Math.floor(rr() * fcol.length)]]);
  }
  sc.add(inst(cone(0.12, 0.3, 4), 0xffffff, tufts, { noCast: true }));
  sc.add(inst(ico(0.07), 0xffffff, flowers, { noCast: true }));
  // extra bos met loofbomen
  const tr = [], cr = [];
  for (let k = 0; k < 260; k++) {
    const a = rr() * Math.PI * 2, d = 24 + rr() * 44, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if ((Math.abs(x) < 3.2 && z > 0) || Math.hypot(x + 27, z - 9) < 6) continue;
    const s = 0.9 + rr() * 0.9, y = hillY(x, z);
    tr.push([x, y + 0.35 * s, z, 0, 0, s]);
    cr.push([x, y + 1.05 * s, z, rr() * 3, 0, s, s * 0.9, s, new T.Color(0x5da94b).offsetHSL((rr() - 0.5) * 0.06, 0, (rr() - 0.5) * 0.12).getHex()]);
  }
  sc.add(inst(cyl(0.09, 0.13, 0.7, 5), 0x7a5230, tr));
  sc.add(inst(ico(0.6, 1), 0xffffff, cr));
  // vijver met riet
  const pond = put(new T.Group(), -27, hillY(-27, 9) + 0.35, 9, sc);
  put(mesh(cyl(4.2, 4.4, 0.12, 24), 0xcbb98f, { recv: true, noCast: true }), 0, 0.03, 0, pond);
  const water = put(new T.Mesh(cyl(3.6, 3.6, 0.1, 24), new T.MeshLambertMaterial({ color: 0x4f97cf, transparent: true, opacity: 0.88 })), 0, 0.1, 0, pond);
  water.receiveShadow = true;
  V.anims.push(t => { water.material.opacity = 0.82 + Math.sin(t * 1.3) * 0.06; });
  const reeds = [];
  for (let k = 0; k < 40; k++) { const a = rr() * Math.PI * 2, d = 3.3 + rr() * 0.9; reeds.push([Math.cos(a) * d, 0.4, Math.sin(a) * d, 0, (rr() - 0.5) * 0.3, 1, 0.7 + rr() * 0.6, 1]); }
  pond.add(inst(cyl(0.03, 0.03, 0.8, 4), 0x6f8f3a, reeds));
  pond.add(inst(ico(0.35), 0x9d968b, [[2.6, 0.15, 2.4, 0, 0, 1, 0.6, 1], [-3.1, 0.15, -1.5, 0, 0, 1.3, 0.7, 1]]));
  // schapen en koeien in de wei
  const flock = [];
  for (let k = 0; k < 9; k++) {
    const cow = k >= 7, g = new T.Group();
    put(mesh(box(cow ? 0.8 : 0.55, cow ? 0.42 : 0.34, cow ? 0.38 : 0.32), cow ? 0xf2efe8 : 0xf4f1ea), 0, cow ? 0.55 : 0.4, 0, g);
    if (cow) put(mesh(box(0.3, 0.2, 0.39), 0x3a3330), 0.15, 0.62, 0, g);
    put(mesh(box(cow ? 0.28 : 0.2, cow ? 0.24 : 0.18, cow ? 0.24 : 0.18), cow ? 0x3a3330 : 0x2f2a27), cow ? 0.5 : 0.36, cow ? 0.68 : 0.5, 0, g);
    g.add(inst(box(0.07, cow ? 0.34 : 0.24, 0.07), 0x2f2a27, [[-0.18, cow ? 0.17 : 0.12, -0.1], [-0.18, cow ? 0.17 : 0.12, 0.1], [0.18, cow ? 0.17 : 0.12, -0.1], [0.18, cow ? 0.17 : 0.12, 0.1]]));
    const a0 = 3.4 + rr() * 0.9, d0 = 25 + rr() * 6;
    const x0 = Math.cos(a0) * d0, z0 = Math.sin(a0) * d0, ph = rr() * 10;
    put(g, x0, hillY(x0, z0), z0, sc);
    flock.push(g);
    V.anims.push(t => { const w = t * 0.05 + ph; g.position.x = x0 + Math.sin(w) * 1.2; g.position.z = z0 + Math.cos(w * 0.8) * 1.2; g.rotation.y = Math.atan2(Math.cos(w) * 1.2, -Math.sin(w * 0.8)) ; });
  }
  // vogels die rondcirkelen
  for (let k = 0; k < 6; k++) {
    const b = new T.Group(), wl = new T.Group(), wr = new T.Group();
    put(mesh(box(0.5, 0.04, 0.16), 0x333333, { noCast: true }), -0.25, 0, 0, wl);
    put(mesh(box(0.5, 0.04, 0.16), 0x333333, { noCast: true }), 0.25, 0, 0, wr);
    b.add(wl); b.add(wr); sc.add(b);
    const R0 = 14 + k * 3, h0 = 13 + (k % 3) * 2, sp = 0.12 + k * 0.02, ph = k * 1.7;
    V.anims.push(t => { const a = t * sp + ph; b.position.set(Math.cos(a) * R0, h0 + Math.sin(t + k) * 0.5, Math.sin(a) * R0); b.rotation.y = -a; const f = Math.sin(t * 9 + k) * 0.5; wl.rotation.z = f; wr.rotation.z = -f; });
  }
  // meer dorpelingen
  const shirts = [0x3f6db3, 0xb4503a, 0x6a8f3a, 0xc98a12, 0x7a4fa3, 0x4a4a4a, 0x2e8b8b];
  for (let k = 0; k < 8; k++) {
    const p = put(person(shirts[k % shirts.length]), 0, 0, 0, sc);
    const R0 = k % 2 ? ROAD_R + 0.3 : 8.4, sp = 0.06 + (k % 3) * 0.02, off = k * 0.8 + 0.4;
    V.anims.push(t => { const a = off - t * sp; p.position.set(Math.cos(a) * R0, Math.abs(Math.sin(t * 7 + k)) * 0.05, Math.sin(a) * R0); p.rotation.y = -a; });
  }
}

/* wereldwonder: getrapte tempel die met elk niveau hoger wordt */
function buildWonder(p, lvl) {
  const g = p.g;
  if (!S || !S.wonderOpen) return;
  put(mesh(cyl(2.0, 2.1, 0.12, 20), 0xd9cfb8, { recv: true, noCast: true }), 0, 0.06, 0, g);
  if (lvl <= 0) {
    const st = [];
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; st.push([Math.cos(a) * 1.7, 0.35, Math.sin(a) * 1.7]); }
    g.add(inst(box(0.18, 0.7, 0.18), 0xefe9dc, st));
    put(mesh(box(1.2, 0.2, 1.2), 0xefe9dc), 0, 0.2, 0, g);
    return;
  }
  const steps = Math.min(5, 1 + Math.floor(lvl / 4));
  let y = 0.12;
  for (let k = 0; k < steps; k++) {
    const w = 3.2 - k * 0.5, h = 0.42;
    put(mesh(box(w, h, w), k % 2 ? 0xe7e0d0 : 0xf3eee2), 0, y + h / 2, 0, g);
    const cr = [];
    for (let j = 0; j < 4; j++) { const a = j * Math.PI / 2 + Math.PI / 4; cr.push([Math.cos(a) * w * 0.68, y + h + 0.12, Math.sin(a) * w * 0.68]); }
    g.add(inst(box(0.18, 0.24, 0.18), 0xd8b04a, cr));
    y += h;
  }
  const sh = 0.6 + lvl * 0.16;
  put(mesh(cyl(0.32, 0.5, sh, 8), 0xf3eee2), 0, y + sh / 2, 0, g);
  const gold = lvl >= 10 ? M(0xe8c35a, { emissive: 0x6a4a10 }) : M(0xd8b04a);
  put(mesh(cone(0.42, 0.8, 8), gold), 0, y + sh + 0.4, 0, g);
  if (lvl >= 15) {
    const gem = put(mesh(G('gem', () => flat(new T.OctahedronGeometry(0.35, 0))), M(0x8fd8ff, { basic: true }), { noCast: true }), 0, y + sh + 1.25, 0, g);
    p.anims.push(t => { gem.rotation.y = t * 1.5; gem.position.y = y + sh + 1.25 + Math.sin(t * 2) * 0.1; });
  }
  for (const sx of [-1, 1]) { const f = put(flag(meP().color, 1.6), sx * 1.75, 0, 1.75, g); p.anims.push(t => { f.userData.flag.rotation.y = Math.sin(t * 3 + sx) * 0.25; }); }
}

function scaffold(w, h) {
  const g = new T.Group(), c = 0x9b7a52, posts = [], bars = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push([sx * w / 2, h / 2, sz * w / 2]);
  g.add(inst(cyl(0.05, 0.05, h, 4), c, posts));
  for (const y of [h * 0.35, h * 0.7, h]) {
    bars.push([0, y, w / 2, 0, 0, w, 1, 1], [0, y, -w / 2, 0, 0, w, 1, 1], [w / 2, y, 0, Math.PI / 2, 0, w, 1, 1], [-w / 2, y, 0, Math.PI / 2, 0, w, 1, 1]);
  }
  g.add(inst(box(1, 0.07, 0.07), c, bars));
  put(mesh(box(w * 0.5, 0.08, w * 0.3), 0xc9a36a), 0, h * 0.7 + 0.05, 0, g);
  // kraan met hijslast
  const cr = put(new T.Group(), w / 2, 0, -w / 2, g);
  put(mesh(box(0.1, h + 1, 0.1), 0x7a5a3a), 0, (h + 1) / 2, 0, cr);
  put(mesh(box(1.4, 0.08, 0.08), 0x7a5a3a), -0.6, h + 1, 0, cr);
  put(mesh(box(0.3, 0.25, 0.3), 0xa4a09a), -1.2, h + 0.4, 0, cr);
  return g;
}

function fence(g, R, n, col) {
  const posts = [], rails = [];
  for (let k = 0; k < n; k++) {
    const a = k / n * Math.PI * 2, b = (k + 1) / n * Math.PI * 2;
    posts.push([Math.cos(a) * R, 0.28, Math.sin(a) * R]);
    const mx = (Math.cos(a) + Math.cos(b)) / 2 * R, mz = (Math.sin(a) + Math.sin(b)) / 2 * R, len = 2 * R * Math.sin(Math.PI / n);
    rails.push([mx, 0.42, mz, -(a + b) / 2 + Math.PI / 2, 0, len, 1, 1]);
  }
  g.add(inst(box(0.08, 0.5, 0.08), col || 0x8a6a45, posts));
  g.add(inst(box(1, 0.06, 0.05), col || 0x8a6a45, rails, { noCast: true }));
}

function buildField(p, type, lvl, idx) {
  const g = p.g, rnd = srand(1000 + idx * 97 + lvl * 7), R = PLOT_R;
  put(mesh(cyl(R, R + 0.1, 0.14, 14), FIELD_COL[type], { recv: true, noCast: true }), 0, 0.07, 0, g);
  const at = (r) => { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r; return [Math.cos(a) * d, Math.sin(a) * d]; };
  const toC = Math.atan2(-p.g.position.x, -p.g.position.z); // richting naar het dorp
  const side = (d, da) => [Math.sin(toC + (da || 0)) * d, Math.cos(toC + (da || 0)) * d];
  if (lvl >= 2) fence(g, R + 0.05, 18, 0x8a6a45);
  if (type === 'w') {
    const n = 3 + Math.round(lvl * 1.3), tr = [], lo = [], hi = [];
    for (let k = 0; k < n; k++) {
      const [x, z] = at(R - 0.5);
      const [hx, hz] = side(1.4);
      if (lvl >= 1 && Math.hypot(x - hx, z - hz) < 1.0) continue;
      const sc = 0.55 + lvl * 0.045 + rnd() * 0.3, ry = rnd() * 3;
      const col = new T.Color(0x3e7d3a).offsetHSL((rnd() - 0.5) * 0.04, 0, (rnd() - 0.5) * 0.1).getHex();
      tr.push([x, 0.12 + 0.2 * sc, z, ry, 0, sc]); lo.push([x, 0.12 + 0.8 * sc, z, ry, 0, sc, sc, sc, col]); hi.push([x, 0.12 + 1.25 * sc, z, ry, 0, sc, sc, sc, col]);
    }
    if (tr.length) { g.add(inst(cyl(0.08, 0.11, 0.4, 5), 0x7a5230, tr)); g.add(inst(cone(0.55, 0.95, 6), 0xffffff, lo)); g.add(inst(cone(0.38, 0.7, 6), 0xffffff, hi)); }
    const st = [];
    for (let k = 0; k < Math.min(6, Math.floor(lvl / 1.5)); k++) { const [x, z] = at(R - 0.4); st.push([x, 0.2, z]); }
    if (st.length) g.add(inst(cyl(0.16, 0.19, 0.16, 7), 0x9a6b3f, st));
    if (lvl >= 1) {
      const [hx, hz] = side(1.4);
      const h = put(hall(1.2, 0.9, 0.6, 0xb98b5a, 0x6e4b2e, { win: 1, beams: false, chimney: lvl >= 5 }), hx, 0.12, hz, g); h.rotation.y = toC;
      const [lx, lz] = side(1.4, 0.75), logs = [];
      for (let k = 0; k < Math.min(6, 1 + Math.floor(lvl / 2)); k++) logs.push([lx + ((k % 3) - 1) * 0.22, 0.24 + Math.floor(k / 3) * 0.2, lz, 0, Math.PI / 2]);
      g.add(inst(cyl(0.11, 0.11, 0.9, 6), 0x9a6538, logs));
    }
    if (lvl >= 4) { const [sx, sz] = side(0.9, -0.9); const saw = put(new T.Group(), sx, 0.12, sz, g); put(mesh(box(0.8, 0.08, 0.12), 0x7a5a3a), 0, 0.45, 0, saw); for (const k of [-0.3, 0.3]) put(mesh(box(0.06, 0.45, 0.35), 0x6b4a2f), k, 0.22, 0, saw); }
  } else if (type === 'c') {
    put(mesh(cyl(1.3, 0.9, 0.06, 12), 0x8f4f2a, { recv: true, noCast: true }), -0.3, 0.15, -0.3, g);
    if (lvl >= 2) put(mesh(cyl(0.55, 0.55, 0.03, 12), 0x5a8fbf, { noCast: true }), -0.5, 0.18, -0.4, g);
    const mounds = [];
    for (let k = 0; k < 2 + Math.ceil(lvl * 0.7); k++) { const [x, z] = at(R - 0.6); const s = 0.4 + rnd() * 0.35; mounds.push([x, 0.14, z, rnd() * 3, 0, s, s * 0.5, s]); }
    g.add(inst(ico(1), 0xc87b46, mounds));
    const bricks = [];
    for (let k = 0; k < Math.floor(lvl / 2) + 1; k++) {
      const [x, z] = at(R - 0.8), ry = rnd() * 3, layers = 1 + Math.min(3, Math.floor(lvl / 3));
      for (let y = 0; y < layers; y++) for (let j = 0; j < 2; j++) bricks.push([x + Math.cos(ry) * j * 0.26, 0.2 + y * 0.13, z - Math.sin(ry) * j * 0.26, ry]);
    }
    g.add(inst(box(0.24, 0.12, 0.4), 0xa4512c, bricks));
    if (lvl >= 3) {
      const [kx, kz] = side(1.4);
      const kiln = put(new T.Group(), kx, 0.12, kz, g);
      put(mesh(ico(0.6, 1), 0xb0603a), 0, 0.3, 0, kiln).scale.set(1, 0.9, 1);
      put(mesh(box(0.3, 0.3, 0.1), M(0xff8a2a, { basic: true }), { noCast: true }), Math.sin(toC) * 0.55, 0.25, Math.cos(toC) * 0.55, kiln).rotation.y = toC;
      put(mesh(cyl(0.12, 0.14, 0.5, 6), 0x8b847a), 0, 0.95, 0, kiln);
    }
    if (lvl >= 6) { const [bx, bz] = side(1.0, 1.0); const wb = put(new T.Group(), bx, 0.12, bz, g); put(mesh(box(0.6, 0.22, 0.38), 0x7a5a3a), 0, 0.3, 0, wb); put(mesh(cyl(0.12, 0.12, 0.06, 8), 0x3d2a1c), 0.35, 0.12, 0, wb).rotation.x = Math.PI / 2; }
  } else if (type === 'i') {
    const rocks = [];
    for (let k = 0; k < 3 + Math.ceil(lvl / 2); k++) { const [x, z] = at(R - 0.6); const s = 0.4 + rnd() * 0.5; rocks.push([x, 0.3, z, rnd() * 3, rnd() * 3, s, s, s, new T.Color(0x6b6f78).offsetHSL(0, 0, (rnd() - 0.5) * 0.1).getHex()]); }
    g.add(inst(dode(1), 0xffffff, rocks));
    const ore = [];
    for (let k = 0; k < lvl * 2; k++) { const [x, z] = at(R - 0.5); ore.push([x, 0.2, z, 0, 0, 1, 1, 1, k % 3 ? 0x4b6aa0 : 0xc98a4b]); }
    if (ore.length) g.add(inst(ico(0.1), 0xffffff, ore));
    if (lvl >= 1) {
      const [mx, mz] = side(-1.1);
      const mine = put(new T.Group(), mx, 0.12, mz, g); mine.rotation.y = toC;
      put(mesh(ico(1.0, 0), 0x777b84), 0, 0.3, -0.35, mine).scale.set(1.2, 0.8, 0.9);
      put(mesh(box(0.8, 0.8, 0.3), 0x26262a), 0, 0.4, 0.35, mine);
      for (const sx of [-0.45, 0.45]) put(mesh(box(0.12, 0.95, 0.12), 0x8a6a45), sx, 0.47, 0.5, mine);
      put(mesh(box(1.1, 0.12, 0.16), 0x8a6a45), 0, 0.95, 0.5, mine);
      if (lvl >= 2) {
        const sl = [];
        for (let k = 0; k < 6; k++) sl.push([0, 0.04, 0.7 + k * 0.28]);
        mine.add(inst(box(0.6, 0.05, 0.1), 0x6b4a2f, sl, { noCast: true }));
        for (const sx of [-0.2, 0.2]) put(mesh(box(0.04, 0.05, 1.7), 0x8d9097, { noCast: true }), sx, 0.08, 1.4, mine);
      }
      if (lvl >= 4) {
        const cart = put(new T.Group(), 0, 0.1, 1.5, mine);
        put(mesh(box(0.45, 0.3, 0.6), 0x5d5d63), 0, 0.25, 0, cart);
        put(mesh(box(0.38, 0.1, 0.5), 0x4b6aa0, { noCast: true }), 0, 0.42, 0, cart);
        cart.add(inst(cyl(0.09, 0.09, 0.05, 8), 0x2a2a2a, [[-0.24, 0.09, -0.2], [0.24, 0.09, -0.2], [-0.24, 0.09, 0.2], [0.24, 0.09, 0.2]].map(q => [q[0], q[1], q[2], 0, 0, 1, 1, 1, null, Math.PI / 2])));
      }
      if (lvl >= 3) { put(mesh(box(0.06, 0.9, 0.06), 0x4a3a2c), 0.6, 0.45, 0.7, mine); put(mesh(box(0.14, 0.16, 0.14), M(0xffd27a, { basic: true }), { noCast: true }), 0.6, 0.95, 0.7, mine); }
    }
  } else {
    const rows = Math.min(10, 4 + lvl), ra = [], rb2 = [], rh = 0.18 + lvl * 0.025;
    for (let k = 0; k < rows; k++) {
      const z = -(R - 0.55) + k * (2 * (R - 0.55) / (rows - 1));
      const len = 2 * Math.sqrt(Math.max(0.1, (R - 0.45) * (R - 0.45) - z * z)) * 0.85;
      (k % 2 ? ra : rb2).push([0, 0.14 + rh / 2, z, 0, 0, len, rh, 1]);
    }
    if (ra.length) g.add(inst(box(1, 1, 0.22), 0xe9c94a, ra));
    if (rb2.length) g.add(inst(box(1, 1, 0.22), 0xd3a937, rb2));
    if (lvl >= 2) {
      const [sx, sz] = side(-1.2, 0.6), scr = put(new T.Group(), sx, 0.12, sz, g);
      put(mesh(cyl(0.035, 0.035, 1.1, 4), 0x6b4a2f), 0, 0.55, 0, scr);
      put(mesh(box(0.75, 0.06, 0.06), 0x6b4a2f), 0, 0.85, 0, scr);
      put(mesh(box(0.3, 0.38, 0.14), 0x8a4a2f), 0, 0.85, 0, scr);
      put(mesh(ico(0.13), 0xe8c88a), 0, 1.15, 0, scr);
      put(mesh(cone(0.22, 0.16, 6), 0xc9a540), 0, 1.28, 0, scr);
    }
    if (lvl >= 4) {
      const hay = [];
      for (let k = 0; k < Math.min(4, lvl - 3); k++) { const [hx, hz] = side(1.9, -0.5 + k * 0.32); hay.push([hx, 0.42, hz, toC, Math.PI / 2]); }
      g.add(inst(cyl(0.28, 0.28, 0.45, 10), 0xe6c56a, hay));
    }
    if (lvl >= 6) {
      const [wx, wz] = side(1.5, 0.7);
      const wm = put(new T.Group(), wx, 0.12, wz, g); wm.rotation.y = toC;
      put(mesh(cyl(0.28, 0.42, 2.0, 8), 0xf0e8da), 0, 1.0, 0, wm);
      put(mesh(cone(0.42, 0.55, 8), 0x9c4a2a), 0, 2.27, 0, wm);
      put(mesh(box(0.22, 0.32, 0.05), 0x6b4a2f, { noCast: true }), 0, 0.2, 0.37, wm);
      const bl = put(new T.Group(), 0, 1.8, 0.45, wm);
      for (let k = 0; k < 4; k++) {
        const arm = put(new T.Group(), 0, 0, 0, bl); arm.rotation.z = k * Math.PI / 2;
        put(mesh(box(0.06, 1.1, 0.04), 0x6b4a2f), 0, 0.55, 0, arm);
        put(mesh(box(0.28, 0.8, 0.02), 0xf6f1e6), 0.17, 0.62, 0, arm);
      }
      p.anims.push(t => { bl.rotation.z = t * 1.2; });
    }
    if (lvl >= 8) { const [fx, fz] = side(-1.6, -0.8); const fh = put(hall(1.1, 0.9, 0.55, 0xf1e2c4, 0xb4503a, { win: 1 }), fx, 0.12, fz, g); fh.rotation.y = toC; }
  }
}

function buildBuilding(p, type, lvl) {
  const g = p.g;
  const pc = S ? meP().color : '#2f6fdb';
  if (lvl <= 0 && type !== 'hoofdgebouw') {
    put(mesh(cyl(1.7, 1.8, 0.12, 16), 0xcfc6b0, { recv: true, noCast: true }), 0, 0.06, 0, g);
    put(mesh(box(1.0, 0.06, 0.2), 0xffffff, { noCast: true }), 0, 0.14, 0, g);
    put(mesh(box(0.2, 0.06, 1.0), 0xffffff, { noCast: true }), 0, 0.14, 0, g);
    const stakes = [];
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; stakes.push([Math.cos(a) * 1.4, 0.2, Math.sin(a) * 1.4]); }
    g.add(inst(box(0.07, 0.4, 0.07), 0x8a6a45, stakes));
    return;
  }
  const s = 1 + Math.min(lvl, 20) * 0.016;
  const grp = new T.Group(); grp.scale.setScalar(s); g.add(grp);
  put(mesh(cyl(1.95, 2.05, 0.1, 16), 0xc2b8a0, { recv: true, noCast: true }), 0, 0.05, 0, g);
  const face = new T.Group(); grp.add(face);
  face.rotation.y = type === 'hoofdgebouw' ? 0 : Math.atan2(-p.g.position.x, -p.g.position.z);
  const flagAnim = (f, ph) => p.anims.push(t => { f.userData.flag.rotation.y = Math.sin(t * 3 + ph) * 0.25; });
  switch (type) {
    case 'hoofdgebouw': {
      put(hall(3.4, 2.3, 1.6, 0xf1e2c4, 0xb4503a, { chimney: true, shutter: 0x2f5ea8 }), 0, 0, 0.35, face);
      const th = 3.0 + lvl * 0.1;
      const tw = tower(face, -1.45, -0.95, th, 0.72, 0xb4503a, { col: 0xddd1b8, win: 3 });
      const f = put(flag(pc, 1.3), 0, th + 1.55, 0, tw); flagAnim(f, 0);
      if (lvl >= 5) tower(face, 1.5, -0.95, th * 0.75, 0.55, 0xb4503a, { col: 0xddd1b8 });
      if (lvl >= 10) { const an = put(hall(1.6, 1.3, 1.0, 0xf1e2c4, 0xb4503a, { win: 1, shutter: 0x2f5ea8 }), -2.0, 0, 1.2, face); an.rotation.y = Math.PI / 2; }
      if (lvl >= 15) for (const sx of [-0.75, 0.75]) { const b = put(flag(pc, 2.0), sx, 0, 1.75, face); flagAnim(b, sx * 3); }
      put(mesh(box(1.4, 0.14, 0.6), 0x9d968b), 0, 0.07, 1.85, face);
      barrels(face, [[1.4, 1.4], [1.7, 1.25]]);
      break;
    }
    case 'opslag': {
      put(hall(3.2, 1.9, 1.15, 0xa87b4f, 0x6b4a2f, { win: 2, shutter: 0x6b4a2f, door: false }), 0, 0, 0, face);
      put(mesh(box(1.0, 0.95, 0.06), 0x5b3d26, { noCast: true }), 0, 0.28 + 0.48, 0.99, face);
      put(mesh(box(0.06, 0.95, 0.07), 0x8a6a45, { noCast: true }), 0, 0.76, 1.0, face);
      const cr = [];
      for (let k = 0; k < Math.min(8, 2 + Math.floor(lvl / 2)); k++) cr.push([-1.4 + (k % 4) * 0.42, 1.3, Math.floor(k / 4), (k % 2) * 0.3]);
      crates(face, cr);
      barrels(face, lvl >= 4 ? [[1.3, 1.3], [1.6, 1.15], [1.45, 1.6]] : [[1.3, 1.3]]);
      if (lvl >= 8) { const ex = put(hall(1.4, 1.2, 0.9, 0xa87b4f, 0x6b4a2f, { win: 1, door: false }), -1.9, 0, -0.6, face); ex.rotation.y = Math.PI / 2; }
      break;
    }
    case 'graanschuur': {
      const n = lvl >= 10 ? 3 : lvl >= 4 ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const x = -0.9 + k * 1.05, h = 1.8 + (k === 0 ? 0.3 : 0);
        put(mesh(cyl(0.6, 0.65, h, 12), 0xeadbb3), x, h / 2, -0.4, face);
        const bands = [[x, h * 0.33, -0.4], [x, h * 0.66, -0.4]];
        face.add(inst(cyl(0.66, 0.66, 0.06, 12), 0xb9a77f, bands, { noCast: true }));
        put(mesh(cone(0.8, 0.75, 12), 0x9c4a2a), x, h + 0.37, -0.4, face);
      }
      put(hall(1.4, 1.0, 0.7, 0xd9c79c, 0x9c4a2a, { win: 0 }), 0.9, 0, 0.7, face);
      const sacks = [];
      for (let k = 0; k < 2 + Math.min(4, Math.floor(lvl / 3)); k++) sacks.push([-0.9 + k * 0.3, 0.18, 1.0, 0, 0, 1, 0.8, 1]);
      face.add(inst(ico(0.2), 0xe1cf9e, sacks));
      break;
    }
    case 'kazerne': {
      put(hall(3.3, 1.8, 1.25, 0xbfb8aa, 0x51627f, { shutter: 0x51627f, beams: false }), 0, 0, -0.35, face);
      const dummies = Math.min(3, 1 + Math.floor(lvl / 4));
      for (let k = 0; k < dummies; k++) {
        const d = put(new T.Group(), -1.1 + k * 0.9, 0, 1.25, face);
        put(mesh(cyl(0.04, 0.04, 1.0, 4), 0x6b4a2f), 0, 0.5, 0, d);
        put(mesh(cyl(0.16, 0.18, 0.45, 6), 0xd7c08a), 0, 0.75, 0, d);
        put(mesh(box(0.6, 0.07, 0.07), 0x6b4a2f), 0, 0.85, 0, d);
        put(mesh(ico(0.13), 0xd7c08a), 0, 1.1, 0, d);
      }
      const rack = put(new T.Group(), 1.35, 0, 1.15, face);
      put(mesh(box(0.8, 0.08, 0.1), 0x6b4a2f), 0, 0.75, 0, rack);
      const sp = [], tips = [];
      for (let k = 0; k < 4; k++) { sp.push([-0.3 + k * 0.2, 0.7, 0.05]); tips.push([-0.3 + k * 0.2, 1.48, 0.05]); }
      rack.add(inst(cyl(0.025, 0.025, 1.4, 4), 0x7a5534, sp));
      rack.add(inst(cone(0.06, 0.18, 4), 0xc9ccd2, tips));
      const f = put(flag(pc, 2.0), -1.8, 0, 0.9, face); flagAnim(f, 1);
      if (lvl >= 8) tower(face, 1.75, -0.9, 2.4, 0.45, 0x51627f);
      break;
    }
    case 'smederij': {
      put(hall(2.3, 1.7, 1.05, 0x8f7a66, 0x4b4b4b, { win: 1, shutter: 0x3d3d42 }), -0.4, 0, -0.3, face);
      put(mesh(box(0.42, 1.4, 0.42), 0x6d6a66), 0.45, 1.3, -0.65, face);
      put(mesh(box(0.3, 0.08, 0.3), M(0xff7a2a, { basic: true }), { noCast: true }), 0.45, 2.02, -0.65, face);
      const lean = put(new T.Group(), 1.25, 0, 0.3, face);
      for (const sz of [-0.5, 0.5]) put(mesh(box(0.08, 1.0, 0.08), 0x6b4a2f), 0.4, 0.5, sz, lean);
      put(mesh(box(1.0, 0.07, 1.2), 0x4b4b4b), 0.1, 1.0, 0, lean).rotation.z = 0.25;
      put(mesh(box(0.5, 0.45, 0.45), 0x5a524a), -0.1, 0.23, 0, lean);
      put(mesh(box(0.25, 0.08, 0.25), M(0xff8a2a, { basic: true }), { noCast: true }), -0.1, 0.47, 0, lean);
      const anv = put(new T.Group(), 0.4, 0, 1.3, face);
      put(mesh(box(0.18, 0.3, 0.18), 0x4a3a2c), 0, 0.15, 0, anv);
      put(mesh(box(0.45, 0.14, 0.2), 0x3d3d42), 0, 0.37, 0, anv);
      barrels(face, [[-1.3, 1.2]]);
      const puffs = [];
      for (let k = 0; k < 3; k++) puffs.push(put(mesh(ico(0.28), 0xd8d8d8, { noCast: true }), 0.45, 2.1, -0.65, face));
      p.anims.push(t => puffs.forEach((m, k) => { const ph = (t * 0.35 + k / 3) % 1; m.position.y = 2.1 + ph * 1.8; m.position.x = 0.45 + ph * 0.5; m.scale.setScalar(Math.sin(ph * Math.PI) * 1.3 + 0.05); }));
      break;
    }
    case 'stal': {
      put(hall(2.8, 1.5, 1.05, 0xb08a5a, 0x7a4b2a, { win: 3, shutter: 0x7a4b2a, door: false }), 0, 0, -0.8, face);
      const pad = [];
      const n = 14, R = 1.2;
      for (let k = 0; k <= n; k++) { const x = -1.6 + k * (3.2 / n); pad.push([x, 0.25, 1.4]); }
      for (let k = 0; k < 4; k++) { pad.push([-1.6, 0.25, -0.05 + k * 0.48]); pad.push([1.6, 0.25, -0.05 + k * 0.48]); }
      face.add(inst(box(0.07, 0.5, 0.07), 0x8a6a45, pad));
      face.add(inst(box(1, 0.05, 0.05), 0x8a6a45, [[0, 0.42, 1.4, 0, 0, 3.2, 1, 1], [-1.6, 0.42, 0.65, Math.PI / 2, 0, 1.5, 1, 1], [1.6, 0.42, 0.65, Math.PI / 2, 0, 1.5, 1, 1]], { noCast: true }));
      void R;
      const horses = Math.min(3, 1 + Math.floor(lvl / 5));
      const hc = [0x7b4a2a, 0x3d2a1c, 0xd8c7a8];
      for (let k = 0; k < horses; k++) { const h = put(horse(hc[k]), -0.9 + k * 0.9, 0, 0.55 + (k % 2) * 0.3, face); h.rotation.y = k % 2 ? 0.6 : -0.4; }
      face.add(inst(cyl(0.3, 0.3, 0.45, 10), 0xe6c56a, [[1.25, 0.32, -0.1, 0, Math.PI / 2], [1.25, 0.32, 0.4, 0, Math.PI / 2]]));
      put(mesh(box(0.6, 0.25, 0.3), 0x6b4a2f), -1.1, 0.13, -0.05, face);
      break;
    }
    case 'werkplaats': {
      const legs = [];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push([sx * 1.3, 0.75, sz * 0.9]);
      face.add(inst(box(0.14, 1.5, 0.14), 0x7a5a3a, legs));
      put(pyramidRoof(2.6, 0.8, 0x6b4a2f), 0, 1.9, 0, face).scale.set(1.25, 1, 0.9);
      const ram = put(new T.Group(), 0, 0, 0, face);
      const log = put(mesh(cyl(0.18, 0.18, 1.9, 8), 0x8a5a33), 0, 0.55, 0, ram); log.rotation.z = Math.PI / 2;
      put(mesh(cone(0.2, 0.34, 8), 0x6e6e74), 1.1, 0.55, 0, ram).rotation.z = -Math.PI / 2;
      ram.add(inst(cyl(0.22, 0.22, 0.09, 10), 0x5b4033, [[-0.55, 0.22, -0.32, 0, Math.PI / 2], [0.55, 0.22, -0.32, 0, Math.PI / 2], [-0.55, 0.22, 0.32, 0, Math.PI / 2], [0.55, 0.22, 0.32, 0, Math.PI / 2]]));
      for (const sx of [-0.5, 0.5]) { put(mesh(box(0.08, 0.9, 0.08), 0x6b4a2f), sx, 0.9, 0, ram); }
      put(mesh(box(1.2, 0.08, 0.08), 0x6b4a2f), 0, 1.35, 0, ram);
      const lumber = [];
      for (let k = 0; k < 6; k++) lumber.push([-1.2 + (k % 3) * 0.12, 0.1 + Math.floor(k / 3) * 0.12, 1.45]);
      face.add(inst(box(0.1, 0.1, 1.3), 0xb58a5a, lumber.map(q => [q[0] + 0.9, q[1], q[2] - 0.2, Math.PI / 2])));
      if (lvl >= 5) { const cat = put(new T.Group(), -1.7, 0, 1.1, face); put(mesh(box(0.8, 0.18, 0.5), 0x7a5a3a), 0, 0.2, 0, cat); const arm = put(mesh(box(0.08, 1.1, 0.08), 0x6b4a2f), 0.1, 0.65, 0, cat); arm.rotation.z = 0.6; }
      break;
    }
    case 'schuilplaats': {
      const m = put(mesh(ico(1.3, 1), 0x7c8f4f), 0, 0, -0.2, face); m.scale.set(1, 0.6, 1);
      put(mesh(box(0.9, 0.85, 0.35), 0x9d968b), 0, 0.42, 1.0, face);
      put(mesh(box(0.55, 0.65, 0.06), 0x5b4033, { noCast: true }), 0, 0.33, 1.19, face);
      put(mesh(box(1.0, 0.12, 0.4), 0x8b847a), 0, 0.9, 1.0, face);
      face.add(inst(cyl(0.06, 0.06, 0.35, 6), 0x8b847a, [[-0.5, 0.82, -0.6], [0.55, 0.75, -0.3]]));
      const grass = [];
      for (let k = 0; k < 5; k++) { const a = k * 1.3; grass.push([Math.cos(a) * 0.8, 0.62, -0.2 + Math.sin(a) * 0.8, 0, 0, 0.25]); }
      face.add(inst(ico(1), 0x5d9a47, grass));
      break;
    }
    case 'raadhuis': {
      put(mesh(box(3.0, 0.3, 2.3), 0xdcd3c4), 0, 0.15, -0.1, face);
      put(mesh(box(2.7, 1.45, 1.9), 0xf4efe6), 0, 1.0, -0.2, face);
      put(mesh(box(2.9, 0.16, 2.1), 0xdcd3c4), 0, 1.8, -0.2, face);
      put(mesh(ico(0.85, 1), 0x3f6db3), 0, 1.95, -0.2, face).scale.set(1, 0.8, 1);
      put(mesh(cyl(0.05, 0.05, 0.6, 4), 0xc9a540), 0, 2.85, -0.2, face);
      const cols2 = [];
      for (let k = 0; k < 5; k++) cols2.push([-1.1 + k * 0.55, 0.95, 1.05]);
      face.add(inst(cyl(0.1, 0.11, 1.35, 8), 0xffffff, cols2));
      put(mesh(box(2.8, 0.14, 0.5), 0xdcd3c4), 0, 1.68, 1.05, face);
      put(mesh(prism(0.4, 2.8), 0xdcd3c4), 0, 1.92, 1.05, face).scale.y = 0.6;
      put(mesh(box(1.5, 0.12, 0.5), 0xdcd3c4), 0, 0.06, 1.45, face);
      const wl = [];
      for (let k = 0; k < 4; k++) wl.push([-0.9 + k * 0.6, 1.0, 0.71]);
      face.add(inst(box(0.24, 0.5, 0.05), 0x2e2a27, wl, { noCast: true }));
      const f = put(flag(pc, 1.3), 1.2, 1.88, -0.9, face); flagAnim(f, 2);
      if (lvl >= 5) { const st = put(new T.Group(), -1.7, 0, 1.4, face); put(mesh(box(0.5, 0.5, 0.5), 0xbfb6a3), 0, 0.25, 0, st); put(mesh(cyl(0.12, 0.16, 0.55, 6), 0xa9a399), 0, 0.78, 0, st); put(mesh(ico(0.13), 0xa9a399), 0, 1.15, 0, st); }
      break;
    }
  }
}

function buildWall(p, lvl) {
  const g = p.g, R = WALL_R, pc = S ? meP().color : '#2f6fdb';
  const rr = srand(55 + lvl);
  if (lvl <= 0) {
    const list = [];
    for (let k = 0; k < 64; k++) { const a = k / 64 * Math.PI * 2; if (inGap(a)) continue; list.push([Math.cos(a) * R, 0.06, Math.sin(a) * R, -a, 0, 1, 1, 1, new T.Color(0xb8ad98).offsetHSL(0, 0, (rr() - 0.5) * 0.08).getHex()]); }
    g.add(inst(box(0.4, 0.12, 0.3), 0xffffff, list, { noCast: true }));
    return;
  }
  const stone = lvl >= 7, grand = lvl >= 14;
  const h = stone ? 1.3 + lvl * 0.07 : 0.85 + lvl * 0.08;
  if (!stone) {
    const posts = [], tips = [], n = Math.round(Math.PI * 2 * R / 0.3);
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2; if (inGap(a)) continue;
      const hh = h * (0.9 + (k % 3) * 0.06);
      const col = new T.Color(0x9c7046).offsetHSL(0, 0, (rr() - 0.5) * 0.08).getHex();
      posts.push([Math.cos(a) * R, hh / 2, Math.sin(a) * R, 0, 0, 1, hh, 1, col]);
      tips.push([Math.cos(a) * R, hh + 0.12, Math.sin(a) * R]);
    }
    g.add(inst(cyl(0.15, 0.16, 1, 5), 0xffffff, posts));
    g.add(inst(cone(0.15, 0.25, 5), 0x8a6038, tips));
    for (const y of [h * 0.3, h * 0.72]) { const b = new T.Mesh(bandGeo(R - 0.16, 0.05), M(0x6b4a2f)); b.position.y = y; g.add(b); }
    if (lvl >= 3) {
      const walk = new T.Mesh(ringGeo(R - 0.55, 0.6, GAPW), M(0x8a6a45, { side: T.DoubleSide })); walk.position.y = h * 0.65; walk.castShadow = true; g.add(walk);
      const legs = [];
      for (let k = 0; k < 40; k++) { const a = k / 40 * Math.PI * 2; if (inGap(a)) continue; legs.push([Math.cos(a) * (R - 0.75), h * 0.32, Math.sin(a) * (R - 0.75), 0, 0, 1, h * 0.65, 1]); }
      g.add(inst(box(0.08, 1, 0.08), 0x6b4a2f, legs));
    }
    if (lvl >= 4) for (let k = 0; k < 4; k++) {
      const a = (k * 90 + 45) * Math.PI / 180, x = Math.cos(a) * (R + 0.1), z = Math.sin(a) * (R + 0.1);
      const wt = put(new T.Group(), x, 0, z, g);
      const lg = [];
      for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) lg.push([sx, (h + 1.2) / 2, sz]);
      wt.add(inst(box(0.12, h + 1.2, 0.12), 0x7a5434, lg));
      put(mesh(box(1.1, 0.12, 1.1), 0x8a6a45), 0, h + 1.2, 0, wt);
      put(pyramidRoof(1.3, 0.7, 0x6b4a2f), 0, h + 1.6, 0, wt);
    }
  } else {
    const segs = [], cren = [], n = Math.round(Math.PI * 2 * R / 0.9);
    for (let k = 0; k < n; k++) {
      const a = (k + 0.5) / n * Math.PI * 2; if (inGap(a)) continue;
      const col = new T.Color(grand ? 0xc4bfb4 : 0xb9b4aa).offsetHSL(0, 0, (rr() - 0.5) * 0.07).getHex();
      segs.push([Math.cos(a) * R, h / 2, Math.sin(a) * R, -a + Math.PI / 2, 0, 1, h, 1, col]);
      for (const o of [-0.25, 0.25]) {
        const aa = a + o / R;
        cren.push([Math.cos(aa) * (R + 0.15), h + 0.16, Math.sin(aa) * (R + 0.15), -aa + Math.PI / 2]);
      }
    }
    g.add(inst(box(0.98, 1, 0.7), 0xffffff, segs));
    g.add(inst(box(0.26, 0.32, 0.22), 0xa9a399, cren));
    const walk = new T.Mesh(ringGeo(R - 0.1, 0.72, GAPW), M(0x9d968b, { side: T.DoubleSide })); walk.position.y = h + 0.01; g.add(walk);
    const slits = [];
    for (let k = 0; k < n; k += 2) { const a = (k + 0.5) / n * Math.PI * 2; if (inGap(a, 0.3)) continue; slits.push([Math.cos(a) * (R + 0.36), h * 0.55, Math.sin(a) * (R + 0.36), -a + Math.PI / 2]); }
    g.add(inst(box(0.08, 0.35, 0.04), 0x2e2a27, slits, { noCast: true }));
    const roofCol = grand ? 0x3f6db3 : 0x8d887f;
    for (let k = 0; k < 8; k++) {
      const a = (k * 45 + 22.5) * Math.PI / 180; if (inGap(a, 0.3)) continue;
      const t = tower(g, Math.cos(a) * R, Math.sin(a) * R, h + 1.1, 0.72, roofCol, { col: 0xaea89d, win: 3 });
      if (grand) { const f = put(flag(pc, 1.0), 0, h + 2.7, 0, t); p.anims.push(tt => { f.userData.flag.rotation.y = Math.sin(tt * 3 + k) * 0.25; }); }
    }
  }
  // poort
  const gh = h + (stone ? 1.5 : 0.9);
  for (const s of [-1, 1]) {
    const a = GAP + s * (GAPW + 0.04);
    const x = Math.cos(a) * R, z = Math.sin(a) * R;
    if (stone) tower(g, x, z, gh, 0.75, grand ? 0x3f6db3 : 0x8d887f, { col: 0xaea89d });
    else { put(mesh(box(0.55, gh, 0.55), 0x8a6038), x, gh / 2, z, g); put(pyramidRoof(0.8, 0.5, 0x6b4a2f), x, gh + 0.25, z, g); }
  }
  put(mesh(box(3.6, stone ? 0.6 : 0.3, 0.7), stone ? 0xa9a399 : 0x7a5434), 0, h + (stone ? 0.35 : 0.3), R, g);
  for (const s of [-1, 1]) { const d = put(mesh(box(0.85, h * 0.9, 0.08), 0x6b4a2f), s * 1.05, h * 0.45, R + 0.55, g); d.rotation.y = s * 1.1; }
  if (stone) for (const s of [-1, 1]) { const b = put(mesh(box(0.45, 0.9, 0.04), pc, { noCast: true }), s * 0.75, h * 0.6, R + 0.38, g); void b; }
}

function plotSig(v, kind, key) {
  const busy = v.builds.some(b => b.kind === (kind === 'f' ? 'f' : 'b') && b.key === key);
  if (kind === 'f') return `${v.fields[key]}|${busy}`;
  return `${key}|${v.b[key] || 0}|${busy}`;
}
function rebuildPlot(p, sig, make, busy, scafW, scafH) {
  if (p.sig === sig) return;
  p.sig = sig; p.anims = [];
  while (p.g.children.length) p.g.remove(p.g.children[0]);
  make();
  if (busy) p.g.add(scaffold(scafW, scafH));
}
function syncVillage() {
  if (!S || !V.scene) return;
  const vid = P.cur != null && S.villages[P.cur] && S.villages[P.cur].owner === P.me ? P.cur : meP().capital;
  const v = S.villages[vid];
  if (V.vid !== vid) { V.vid = vid; for (const k in V.plots) V.plots[k].sig = null; selectPlot(null); }
  const pw = V.plots.w, isCap = vid === meP().capital;
  rebuildPlot(pw, `${isCap}|${S.wonderOpen}|${v.b.wonder || 0}|${v.builds.some(b => b.key === 'wonder')}`, () => { if (isCap) buildWonder(pw, v.b.wonder || 0); }, isCap && v.builds.some(b => b.key === 'wonder'), 3.2, 2.4);
  for (let i = 0; i < 12; i++) {
    const p = V.plots['f' + i], busy = v.builds.some(b => b.kind === 'f' && b.key === i);
    rebuildPlot(p, plotSig(v, 'f', i), () => buildField(p, E.FIELD_TYPES[i], v.fields[i], i), busy, 1.8, 1.6);
  }
  for (let i = 0; i < 8; i++) {
    const p = V.plots['s' + i], type = v.slots[i];
    const busy = type && v.builds.some(b => b.kind === 'b' && b.key === type);
    const sig = type ? plotSig(v, 's', type) : 'leeg';
    rebuildPlot(p, sig, () => type ? buildBuilding(p, type, v.b[type] || 0) : buildBuilding(p, 'leeg', 0), busy, 3.2, 2.6);
  }
  const ph = V.plots.h, hb = v.builds.some(b => b.key === 'hoofdgebouw');
  rebuildPlot(ph, plotSig(v, 'h', 'hoofdgebouw'), () => buildBuilding(ph, 'hoofdgebouw', v.b.hoofdgebouw), hb, 4.0, 3.4);
  const pm = V.plots.m;
  rebuildPlot(pm, plotSig(v, 'm', 'muur'), () => buildWall(pm, v.b.muur || 0), false);
}

/* ---------- wereldkaart ---------- */
const TS = 2;
const W = { scene: null, n: 0, vil: new Map(), mv: new Map(), sel: null, cam: { x: 0, z: 0, d: 30 }, labels: null, fires: [], built: null };
const TERR_COL = [0x8cc15d, 0x5f9a45, 0xa7b56a, 0x9a9a94, 0x5ea7d8];
const TERR_H = [0.5, 0.5, 0.7, 0.8, 0.22];
function tilePos(x, y) { return [(x - (W.n - 1) / 2) * TS, (y - (W.n - 1) / 2) * TS]; }

function buildWorldScene() {
  const n = S.n; W.n = n;
  const sc = new T.Scene();
  sc.background = new T.Color(0xa9d6ee);
  sc.fog = new T.Fog(0xa9d6ee, 70, 160);
  sc.add(new T.HemisphereLight(0xeef6ff, 0x6c8a4a, 0.72));
  const sun = new T.DirectionalLight(0xfff0d6, 0.8);
  sun.position.set(20, 40, 14);
  sun.castShadow = true;
  const half = n * TS / 2 + 2;
  sun.shadow.mapSize.set(detail >= 2 ? 4096 : 2048, detail >= 2 ? 4096 : 2048);
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 5, far: 120 });
  sun.shadow.bias = -0.0008;
  sun.shadow.camera.updateProjectionMatrix();
  sc.add(sun);
  put(mesh(box(400, 0.2, 400), 0x5b9fd0, { recv: true, noCast: true }), 0, 0.05, 0, sc);
  const rr = srand(S.seed % 100000 + 3);
  const tiles = [], trees = [], hills = [], mts = [], snow = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const t = S.tiles[y * n + x], [px, pz] = tilePos(x, y), h = TERR_H[t];
    const c = new T.Color(TERR_COL[t]).offsetHSL((rr() - 0.5) * 0.02, 0, (rr() - 0.5) * 0.07);
    tiles.push([px, h / 2, pz, 0, 0, 1, h, 1, c.getHex()]);
    const occupied = S.villages.some(v => v.x === x && v.y === y);
    if (occupied) continue;
    if (t === 1) for (let k = 0; k < (detail >= 2 ? 6 : 3); k++) { const s = 0.55 + rr() * 0.35; trees.push([px + (rr() - 0.5) * 1.3, h + 0.55 * s, pz + (rr() - 0.5) * 1.3, rr() * 3, 0, s]); }
    if (t === 2) for (let k = 0; k < 2; k++) hills.push([px + (rr() - 0.5) * 0.8, h, pz + (rr() - 0.5) * 0.8, rr() * 3, 0, 0.9 + rr() * 0.4, 0.45, 0.9 + rr() * 0.4]);
    if (t === 3) { const s = 0.9 + rr() * 0.4; mts.push([px, h + 0.75 * s, pz, rr() * 3, 0, s]); snow.push([px, h + 1.28 * s, pz, rr() * 3, 0, s]); }
  }
  sc.add(inst(box(TS * 0.97, 1, TS * 0.97), 0xffffff, tiles, { recv: true, noCast: true }));
  if (trees.length) sc.add(inst(cone(0.42, 1.1, 6), 0x3e7d3a, trees));
  if (hills.length) sc.add(inst(ico(0.6, 0), 0x98a95e, hills));
  if (mts.length) { sc.add(inst(cone(0.85, 1.5, 5), 0x8e9098, mts)); sc.add(inst(cone(0.32, 0.45, 5), 0xf4f6f8, snow)); }
  const ring = new T.Mesh(new T.RingGeometry(1.05, 1.25, 4, 1), new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide, transparent: true, opacity: 0.95 }));
  ring.rotation.x = -Math.PI / 2; ring.rotation.z = Math.PI / 4; ring.visible = false; sc.add(ring); W.sel = ring;
  W.scene = sc;
  W.vil.forEach(o => o.el.remove()); W.vil.clear();
  W.mv.clear();
  const hv = S.villages[P.cur != null && S.villages[P.cur] ? P.cur : meP().capital], [hx, hz] = tilePos(hv.x, hv.y);
  W.cam.x = hx; W.cam.z = hz;
  W.built = S;
}

function tileH(x, y) { return TERR_H[S.tiles[y * S.n + x]] || TERR_H[0]; }
function villageModel(v) {
  const g = new T.Group();
  const own = v.owner >= 0 ? S.players[v.owner] : null;
  const col = own ? own.color : '#4a4a4a';
  const rr = srand(v.id * 31 + 7);
  if (v.kind === 'oase') {
    const r0 = Object.keys(v.bonus)[0];
    put(mesh(cyl(0.45, 0.48, 0.06, 12), 0x4f97cf, { noCast: true, recv: true }), 0.15, 0.03, 0.1, g);
    const pal = [];
    for (let k = 0; k < 3; k++) { const a = k * 2.1 + 0.5; pal.push([Math.cos(a) * 0.6, 0.35, Math.sin(a) * 0.6]); }
    g.add(inst(cyl(0.04, 0.06, 0.7, 5), 0x8a6a45, pal));
    g.add(inst(cone(0.32, 0.25, 6), 0x3f9a4a, pal.map(q => [q[0], 0.75, q[2]])));
    const deco = { w: [0x3e7d3a, cone(0.2, 0.5, 6)], c: [0xc87b46, ico(0.2)], i: [0x777b84, dode(0.2)], g: [0xe3b23b, ico(0.16)] }[r0];
    g.add(inst(deco[1], deco[0], [[-0.5, 0.2, -0.3], [-0.3, 0.2, 0.55], [0.55, 0.2, -0.45]]));
    if (own) { const f = put(flag(col, 1.0), -0.1, 0, -0.55, g); g.userData.flag = f.userData.flag; }
    else if (Object.values(v.units).some(n => n > 0)) g.add(inst(box(0.2, 0.12, 0.1), 0x6b4a2f, [[0.1, 0.08, -0.2, 0.5], [-0.25, 0.08, 0.15, 2]]));
    return g;
  }
  if (v.kind === 'kamp') {
    for (let k = 0; k < 2 + v.lvl; k++) { const a = k / (2 + v.lvl) * Math.PI * 2; put(mesh(cone(0.28, 0.5, 4), k % 2 ? 0x9b6b43 : 0xb8925a), Math.cos(a) * 0.5, 0.25, Math.sin(a) * 0.5, g).rotation.y = rr() * 3; }
    const fire = put(mesh(cone(0.12, 0.3, 5), M(0xff8a2a, { basic: true }), { noCast: true }), 0, 0.15, 0, g);
    g.userData.fire = fire;
    put(flag('#3b3b3b', 0.9), 0.55, 0, -0.5, g);
    return g;
  }
  const pop = E.popOf(v);
  const nh = Math.min(7, 3 + Math.floor(pop / 40));
  for (let k = 0; k < nh; k++) {
    const a = k / nh * Math.PI * 2 + 0.4, d = 0.55 + (k % 2) * 0.12;
    const h = put(house(0.34, 0.3, 0.22, 0xf1e2c4, k % 3 ? 0xb4503a : 0x8a5a3a), Math.cos(a) * d, 0, Math.sin(a) * d, g);
    h.rotation.y = -a;
  }
  put(mesh(cyl(0.2, 0.24, 0.75, 8), 0xe2d2b0), 0, 0.375, 0, g);
  put(mesh(cone(0.3, 0.4, 8), col), 0, 0.95, 0, g);
  const f = put(flag(col, 1.35), 0.05, 0, 0.05, g); g.userData.flag = f.userData.flag;
  if ((v.b.muur || 0) > 0) {
    const wall = new T.Mesh(new T.CylinderGeometry(0.88, 0.88, 0.22 + Math.min(v.b.muur, 20) * 0.012, 18, 1, true), M((v.b.muur || 0) >= 7 ? 0xb9b4aa : 0x9c7046, { side: T.DoubleSide }));
    wall.position.y = 0.12; wall.castShadow = true; g.add(wall);
  }
  if ((v.b.wonder || 0) > 0) {
    const wh = 0.4 + v.b.wonder * 0.06;
    put(mesh(box(0.42, 0.2, 0.42), 0xf3eee2), 0.55, 0.1, -0.55, g);
    put(mesh(cyl(0.1, 0.16, wh, 6), 0xf3eee2), 0.55, 0.2 + wh / 2, -0.55, g);
    put(mesh(cone(0.14, 0.25, 6), 0xd8b04a), 0.55, 0.32 + wh, -0.55, g);
  }
  return g;
}

function syncWorld() {
  if (!S || !W.scene) return;
  for (const v of S.villages) {
    const sig = `${v.owner}|${v.kind}|${v.kind === 'kamp' ? v.lvl : v.kind === 'oase' ? Object.values(v.units).some(n => n > 0) : Math.floor(E.popOf(v) / 40)}|${(v.b.muur || 0) > 0}|${(v.b.muur || 0) >= 7}|${Math.ceil((v.b.wonder || 0) / 4)}`;
    let o = W.vil.get(v.id);
    if (!o) {
      const el = document.createElement('div'); el.className = 'lbl lblw'; W.labels.appendChild(el);
      const [px, pz] = tilePos(v.x, v.y);
      o = { g: null, sig: null, el, html: '', kind: 'v', key: v.id, anchor: new T.Vector3(px, 2.3, pz) };
      W.vil.set(v.id, o);
    }
    if (o.sig !== sig) {
      if (o.g) W.scene.remove(o.g);
      const [px, pz] = tilePos(v.x, v.y);
      o.g = put(villageModel(v), px, tileH(v.x, v.y), pz, W.scene);
      o.sig = sig;
    }
  }
  // legers onderweg
  const seen = new Set();
  for (const m of S.moves) {
    seen.add(m.id);
    if (W.mv.has(m.id)) continue;
    const a = m.from >= 0 ? S.villages[m.from] : { x: m.fx, y: m.fy, owner: -1 };
    const b = m.to >= 0 ? S.villages[m.to] : { x: m.tx, y: m.ty, owner: -1 };
    if (a.x == null || b.x == null) continue;
    const [ax, az] = tilePos(a.x, a.y), [bx, bz] = tilePos(b.x, b.y);
    const hostile = b.owner === P.me && m.owner !== P.me && m.mode !== 'terug';
    const col = hostile ? 0xe5484d : new T.Color(S.players[m.owner].color).getHex();
    const geo = new T.BufferGeometry().setFromPoints([new T.Vector3(ax, 0.62, az), new T.Vector3(bx, 0.62, bz)]);
    const line = new T.Line(geo, new T.LineDashedMaterial({ color: col, dashSize: 0.35, gapSize: 0.25, transparent: true, opacity: m.mode === 'terug' ? 0.45 : 0.9 }));
    line.computeLineDistances();
    W.scene.add(line);
    const g = new T.Group();
    put(mesh(cyl(0.2, 0.24, 0.12, 8), 0x3b3b3b), 0, 0.06, 0, g);
    const fl = put(flag(S.players[m.owner].color, 0.85), 0, 0.1, 0, g);
    if (m.mode === 'verkennen') fl.scale.setScalar(0.7);
    W.scene.add(g);
    W.mv.set(m.id, { g, line, m, a: new T.Vector3(ax, TERR_H[0], az), b: new T.Vector3(bx, TERR_H[0], bz) });
  }
  for (const [id, o] of W.mv) if (!seen.has(id)) { W.scene.remove(o.g); W.scene.remove(o.line); o.line.geometry.dispose(); o.line.material.dispose(); W.mv.delete(id); }
}

/* ---------- camera en invoer ---------- */
function fovFor(aspect) { return aspect < 1 ? 58 : 45; }
function defaultDist(radius) {
  const asp = camera.aspect, vf = camera.fov * Math.PI / 180;
  const hf = 2 * Math.atan(Math.tan(vf / 2) * asp);
  return Math.min(radius / Math.tan(Math.min(hf, vf) / 2), 90);
}
function placeCamera() {
  if (view === 'dorp') {
    const c = V.cam;
    camera.position.set(c.d * Math.sin(c.pol) * Math.sin(c.az), c.d * Math.cos(c.pol), c.d * Math.sin(c.pol) * Math.cos(c.az));
    camera.lookAt(0, 0.6, 0);
    if (V.scene) { V.scene.fog.near = c.d + 25; V.scene.fog.far = c.d + 120; }
  } else {
    const c = W.cam, pol = 0.78;
    camera.position.set(c.x, c.d * Math.cos(pol), c.z + c.d * Math.sin(pol));
    camera.lookAt(c.x, 0.5, c.z);
    if (W.scene) { W.scene.fog.near = c.d + 25; W.scene.fog.far = c.d + 100; }
  }
}
function clampCams() {
  const v = V.cam; v.d = Math.max(13, Math.min(95, v.d)); v.pol = Math.max(0.3, Math.min(1.02, v.pol));
  const w = W.cam, half = W.n * TS / 2;
  w.d = Math.max(8, Math.min(60, w.d)); w.x = Math.max(-half, Math.min(half, w.x)); w.z = Math.max(-half, Math.min(half, w.z));
}
function bindInput() {
  const ptr = new Map();
  let gest = null, pinch = 0, mid = null;
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptr.size === 1) gest = { x0: e.clientX, y0: e.clientY, t0: performance.now(), moved: 0, multi: false };
    else if (gest) gest.multi = true;
    if (ptr.size === 2) { const [a, b] = [...ptr.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  });
  canvas.addEventListener('pointermove', e => {
    const p = ptr.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (ptr.size === 1) {
      if (gest) gest.moved += Math.abs(dx) + Math.abs(dy);
      if (gest && gest.moved < 6) return;
      if (view === 'dorp') { V.cam.az -= dx * 0.0075; V.cam.pol -= dy * 0.005; }
      else { const k = W.cam.d * 0.0021; W.cam.x -= dx * k; W.cam.z -= dy * k * 1.35; }
    } else if (ptr.size === 2) {
      const [a, b] = [...ptr.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), m2 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch > 0) { const r = pinch / Math.max(d, 1); if (view === 'dorp') V.cam.d *= r; else W.cam.d *= r; }
      if (view === 'kaart' && mid) { const k = W.cam.d * 0.0021; W.cam.x -= (m2.x - mid.x) * k; W.cam.z -= (m2.y - mid.y) * k * 1.35; }
      pinch = d; mid = m2;
    }
    clampCams();
  });
  const up = e => {
    if (!ptr.has(e.pointerId)) return;
    ptr.delete(e.pointerId);
    if (ptr.size < 2) { pinch = 0; mid = null; }
    if (ptr.size === 0 && gest && !gest.multi && gest.moved < 10 && performance.now() - gest.t0 < 500 && e.type === 'pointerup') pick(e.clientX, e.clientY);
    if (ptr.size === 0) gest = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); const f = Math.exp(e.deltaY * 0.0012); if (view === 'dorp') V.cam.d *= f; else W.cam.d *= f; clampCams(); }, { passive: false });
}
function ndc(x, y) { const r = canvas.getBoundingClientRect(); ray.v2.set((x - r.left) / r.width * 2 - 1, -((y - r.top) / r.height) * 2 + 1); }
function pick(x, y) {
  ndc(x, y);
  ray.rc.setFromCamera(ray.v2, camera);
  if (view === 'dorp') {
    const objs = Object.values(V.plots).map(p => p.g);
    const hit = ray.rc.intersectObjects(objs, true)[0];
    let id = null;
    if (hit) { let o = hit.object; while (o && !id) { for (const k in V.plots) if (V.plots[k].g === o) id = k; o = o.parent; } }
    if (!id) {
      const pt = new T.Vector3();
      if (ray.rc.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -0.2), pt)) {
        const d = Math.hypot(pt.x, pt.z);
        if (d < 2.9) id = 'h';
        else if (Math.hypot(pt.x, pt.z + 4.7) < 1.9 && V.plots.w.g.children.length) id = 'w';
        else if (Math.abs(d - WALL_R) < 1.0) id = 'm';
        else {
          let best = 9;
          for (let i = 0; i < 12; i++) { const [fx, fz] = fieldPos(i), dd = Math.hypot(pt.x - fx, pt.z - fz); if (dd < PLOT_R + 0.5 && dd < best) { best = dd; id = 'f' + i; } }
          for (let i = 0; i < 8; i++) { const [sx, sz] = slotPos(i), dd = Math.hypot(pt.x - sx, pt.z - sz); if (dd < 2.6 && dd < best) { best = dd; id = 's' + i; } }
        }
      }
    }
    if (id) { selectPlot(id); onTap && onTap(id[0], id === 'h' ? 'hoofdgebouw' : id === 'm' ? 'muur' : +id.slice(1)); }
    else { selectPlot(null); onTap && onTap(null); emptyTap(); }
  } else {
    const pt = new T.Vector3();
    if (!ray.rc.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -0.5), pt)) return;
    const x = Math.round(pt.x / TS + (W.n - 1) / 2), y = Math.round(pt.z / TS + (W.n - 1) / 2);
    if (x < 0 || y < 0 || x >= W.n || y >= W.n) { onTap && onTap(null); emptyTap(); return; }
    SC.selectTile(x, y);
    onTap && onTap('t', { x, y });
  }
}
let lastEmpty = 0;
function emptyTap() { const n = performance.now(); if (n - lastEmpty < 400) { SC.resetCamera(); lastEmpty = 0; } else lastEmpty = n; }
function selectPlot(id) {
  if (!V.sel) return;
  if (!id || id === 'm') { V.sel.visible = false; return; }
  const p = V.plots[id];
  V.sel.visible = true;
  V.sel.position.set(p.g.position.x, 0.2, p.g.position.z);
  const s = id[0] === 'f' ? PLOT_R + 0.3 : id === 'h' ? 3.0 : id === 'w' ? 2.2 : 2.3;
  V.sel.scale.set(s, s, s);
}

/* ---------- labels ---------- */
const tmpV3 = { a: null, b: null };
function hideEl(o) { if (o.el.style.display !== 'none') o.el.style.display = 'none'; }
// labels: alleen voor de camera, dichtbij eerst, en overlappende labels worden verborgen
function placeLabels(list, show, content, remeasure) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const va = tmpV3.a || (tmpV3.a = new T.Vector3()), vb = tmpV3.b || (tmpV3.b = new T.Vector3());
  const items = [];
  for (const o of list) {
    if (!show) { hideEl(o); continue; }
    if (content) {
      let html = o.html;
      try { html = labelFn ? labelFn(o.kind, o.key) : ''; } catch (e) { report(e, 'label'); }
      if (html !== o.html) { o.el.innerHTML = html; o.html = html; o.dim = null; }
    }
    if (!o.html) { hideEl(o); continue; }
    va.copy(o.anchor).applyMatrix4(camera.matrixWorldInverse);
    const depth = -va.z;
    if (depth < 1.5) { hideEl(o); continue; }
    vb.copy(o.anchor).project(camera);
    if (Math.abs(vb.x) > 1.1 || Math.abs(vb.y) > 1.1) { hideEl(o); continue; }
    items.push({ o, x: (vb.x + 1) / 2 * w, y: (1 - vb.y) / 2 * h, depth });
  }
  items.sort((p, q) => p.depth - q.depth);
  const placed = [];
  for (const it of items) {
    const o = it.o;
    if (!o.dim || remeasure) { o.el.style.display = ''; o.dim = [o.el.offsetWidth || 40, o.el.offsetHeight || 22]; }
    const l = it.x - o.dim[0] / 2, r = it.x + o.dim[0] / 2, t = it.y - o.dim[1], b = it.y;
    let hit = false;
    for (const p of placed) {
      if (Math.min(r, p[1]) - Math.max(l, p[0]) > 4 && Math.min(b, p[3]) - Math.max(t, p[2]) > 4) { hit = true; break; }
    }
    if (hit) { hideEl(o); continue; }
    placed.push([l, r, t, b]);
    if (o.el.style.display === 'none') o.el.style.display = '';
    o.el.style.transform = `translate(${it.x.toFixed(1)}px,${it.y.toFixed(1)}px) translate(-50%,-100%)`;
  }
}
let errCb = null, lastNear = null;
function report(e, tag) { if (errCb) errCb(`${tag}: ${e && e.message ? e.message : e}`); }
let labelTick = 0;

/* ---------- publieke functies ---------- */
SC.init = function (cnv, opts) {
  T = root.THREE; E = root.Veldheer;
  if (!T) throw new Error('Three.js ontbreekt');
  canvas = cnv; labelFn = opts.labelFn; onTap = opts.onTap;
  labelBox = opts.labels;
  V.labels = document.createElement('div'); W.labels = document.createElement('div');
  labelBox.appendChild(V.labels); labelBox.appendChild(W.labels);
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  camera = new T.PerspectiveCamera(50, 1, 0.5, 300);
  ray.rc = new T.Raycaster(); ray.v2 = new T.Vector2();
  detail = opts.quality === 'ultra' ? 2 : 1;
  buildVillageScene();
  bindInput();
  SC.setQuality(opts.quality || 'hoog');
  SC.resize();
};
SC.setState = function (state) {
  S = state;
  for (const k in V.plots) V.plots[k].sig = null;
  if (W.scene) { W.scene.traverse(o => { if (o.isLine) { o.geometry.dispose(); o.material.dispose(); } }); }
  W.mv.clear();
  buildWorldScene();
  syncVillage(); syncWorld();
  V.cam.d = defaultDist(13); V.cam.az = 0.25; V.cam.pol = 0.88;
  W.cam.d = defaultDist(9);
  clampCams();
};
// online wordt de wereld na een correctie vervangen door een nieuw object; de 3D-wereld blijft staan
SC.swapState = function (state) { S = state; };
SC.setPersp = function (me, cur) { P.me = me | 0; P.cur = cur; };
SC.setView = function (vw) {
  view = vw;
  V.labels.style.display = vw === 'dorp' ? '' : 'none';
  W.labels.style.display = vw === 'kaart' ? '' : 'none';
  if (vw === 'dorp') selectPlot(null); else if (W.sel) W.sel.visible = false;
};
SC.getView = () => view;
SC.sync = function () { syncVillage(); syncWorld(); labelTick = 0; };
SC.selectTile = function (x, y) {
  if (!W.sel) return;
  const [px, pz] = tilePos(x, y);
  W.sel.visible = true; W.sel.position.set(px, 0.62, pz);
};
SC.focusTile = function (x, y) { const [px, pz] = tilePos(x, y); W.cam.x = px; W.cam.z = pz + 1; clampCams(); SC.selectTile(x, y); };
SC.clearSelection = function () { selectPlot(null); if (W.sel) W.sel.visible = false; };
SC.setQuality = function (q) {
  quality = q;
  if (!renderer) return;
  renderer.setPixelRatio(q === 'laag' ? 1 : Math.min(root.devicePixelRatio || 1, q === 'ultra' ? 2.5 : 1.75));
  renderer.shadowMap.enabled = q !== 'laag';
  const nd = q === 'ultra' ? 2 : 1;
  if (nd !== detail && V.scene) {
    detail = nd;
    V.labels.innerHTML = '';
    buildVillageScene();
    if (S) {
      const cam = Object.assign({}, W.cam);
      if (W.scene) W.scene.traverse(o => { if (o.isLine) { o.geometry.dispose(); o.material.dispose(); } });
      W.mv.clear(); buildWorldScene(); Object.assign(W.cam, cam);
      syncVillage(); syncWorld();
    }
    SC.setView(view);
  }
  matC.forEach(m => { m.needsUpdate = true; });
  [V.scene, W.scene].forEach(sc => sc && sc.traverse(o => { if (o.material) o.material.needsUpdate = true; }));
  SC.resize();
};
SC.resize = function () {
  if (!renderer) return;
  const w = canvas.clientWidth || root.innerWidth, h = canvas.clientHeight || root.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.fov = fovFor(camera.aspect);
  camera.updateProjectionMatrix();
};
SC.frame = function (dt) {
  if (!renderer || !S) return;
  clockT += dt;
  if (quality === 'laag' && (frameSkip = (frameSkip + 1) % 2) === 1) return;
  const t = clockT;
  if (view === 'dorp') {
    for (const k in V.plots) { const p = V.plots[k]; for (const a of p.anims) { try { a(t); } catch (e) { report(e, 'animatie'); p.anims = []; break; } } }
    try { for (const a of V.anims) a(t); } catch (e) { report(e, 'animatie'); V.anims = []; }
    try {
      for (const c of V.clouds) {
        const u = c.userData;
        if (u.shadowOnly) { c.position.x += u.drift * dt; if (c.position.x > 45) c.position.x = -45; continue; }
        u.a += u.speed * dt;
        c.position.x = Math.cos(u.a) * u.r; c.position.z = Math.sin(u.a) * u.r;
        const dd = c.position.distanceTo(camera.position);
        u.mat.opacity = Math.max(0, Math.min(0.92, (dd - 14) / 18));
        c.visible = u.mat.opacity > 0.02;
      }
      if (V.sel.visible) V.sel.material.opacity = 0.6 + Math.sin(t * 4) * 0.3;
    } catch (e) { report(e, 'wolken'); }
  } else if (W.scene) {
    try {
      for (const o of W.vil.values()) { if (o.g && o.g.userData.flag) o.g.userData.flag.rotation.y = Math.sin(t * 3 + o.anchor.x) * 0.25; if (o.g && o.g.userData.fire) o.g.userData.fire.scale.y = 0.8 + Math.sin(t * 13 + o.anchor.z) * 0.25; }
      for (const o of W.mv.values()) {
        const m = o.m, k = Math.max(0, Math.min(1, (S.t - m.start) / Math.max(0.001, m.arrive - m.start)));
        o.g.position.lerpVectors(o.a, o.b, k);
        o.g.position.y = TERR_H[0] + Math.abs(Math.sin(t * 6 + m.id)) * 0.08;
      }
      if (W.sel.visible) W.sel.material.opacity = 0.6 + Math.sin(t * 4) * 0.35;
    } catch (e) { report(e, 'kaart'); }
  }
  const near = view === 'dorp' && V.cam.d < 34;
  const remeasure = near !== lastNear;
  if (remeasure) { labelBox.classList.toggle('near', near); lastNear = near; }
  placeCamera();
  camera.updateMatrixWorld();
  const content = (++labelTick % 8) === 1;
  try { placeLabels(Object.values(V.plots), view === 'dorp', content, remeasure); } catch (e) { report(e, 'labels'); }
  try { placeLabels([...W.vil.values()], view === 'kaart', content, remeasure); } catch (e) { report(e, 'labels'); }
  try { renderer.render(view === 'dorp' ? V.scene : W.scene, camera); } catch (e) { report(e, 'tekenen'); }
};
SC.onError = f => { errCb = f; };
SC.resetCamera = function () {
  if (view === 'dorp') { V.cam.az = 0.25; V.cam.pol = 0.88; V.cam.d = defaultDist(13); }
  else if (S) { const v = S.villages[P.cur != null && S.villages[P.cur] ? P.cur : meP().capital]; const [px, pz] = tilePos(v.x, v.y); W.cam.x = px; W.cam.z = pz; W.cam.d = defaultDist(9); }
  clampCams();
};
SC.villageIdAt = function (x, y) { return S ? S.villages.find(v => v.x === x && v.y === y) : null; };

root.Scene3D = SC;
})(typeof window !== 'undefined' ? window : globalThis);
