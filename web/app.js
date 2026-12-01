/* framesolver ビューア（three.js, Z-up）。画面構成・表の書式は MIDAS Gen NX に合わせる。
 * 局所座標・符号は Gen NX と同じ（水平梁: 局所 z=上、y=水平）。曲げモーメントは引張側に描く。
 * 内部の単位は N, mm。表示単位はステータスバーで切り替え（力 kN/N、長さ mm/m）。
 */
"use strict";
let scene, camera, renderer, controls, raycaster, mouse;
let model = null, stat = null, modal = null, curMode = 0, gx = null;
let G = {};                 // 描画グループ
let animPhase = 0;
let overlay = [];
const $ = id => document.getElementById(id);

// ---------------- 単位 ----------------
const U = () => ({ F: $("unitF").value, L: $("unitL").value });
const cF = v => U().F === "kN" ? v / 1e3 : v;
const cL = v => U().L === "m" ? v / 1e3 : v;
const cM = v => cL(cF(v));
const cW = v => U().L === "m" ? cF(v) * 1e3 : cF(v);      // N/mm → F/L
const uF = () => U().F, uL = () => U().L, uM = () => `${U().F}·${U().L}`, uW = () => `${U().F}/${U().L}`;
function fmt(v, d) { if (!isFinite(v)) return "—"; if (Math.abs(v) < 0.5 * Math.pow(10, -d)) v = 0; return v.toFixed(d); }
// 荷重値など: 1 未満でも有効数字 4 桁を残す（3.6 N/mm を kN/mm で 0.00 にしない）
function fmtS(v, d = 2) { if (!isFinite(v)) return "—"; const a = Math.abs(v);
  if (a === 0) return (0).toFixed(d); if (a >= 1) return v.toFixed(d); return String(Number(v.toPrecision(4))); }
const dF = () => U().F === "kN" ? 3 : 1, dL = () => U().L === "m" ? 6 : 4, dM = () => (U().F === "kN" ? 3 : 0) + (U().L === "m" ? 0 : 0);

// 断面力の成分（Gen NX の呼び名）
const COMP = {
  My: { name: "モーメント-y", unit: () => uM(), cv: v => cM(v), axis: "Z", sgn: -1 },
  Mz: { name: "モーメント-z", unit: () => uM(), cv: v => cM(v), axis: "Y", sgn: -1 },
  Qz: { name: "せん断力-z", unit: () => uF(), cv: v => cF(v), axis: "Z", sgn: 1 },
  Qy: { name: "せん断力-y", unit: () => uF(), cv: v => cF(v), axis: "Y", sgn: 1 },
  N: { name: "軸力", unit: () => uF(), cv: v => cF(v), axis: "Z", sgn: 1 },
  T: { name: "ねじり", unit: () => uM(), cv: v => cM(v), axis: "Z", sgn: 1 },
  sigma: { name: "応力度 σ", unit: () => "N/mm²", cv: v => v, axis: "Z", sgn: 1 },
  tau: { name: "応力度 τ", unit: () => "N/mm²", cv: v => v, axis: "Z", sgn: 1 },
};

// Gen NX 風のコンター（青→水色→緑→黄→赤）
function rainbow(t) {
  t = Math.max(0, Math.min(1, t));
  const stops = [[0, [0, 0, 1]], [0.25, [0, 0.75, 1]], [0.5, [0, 0.85, 0]], [0.75, [1, 0.85, 0]], [1, [1, 0, 0]]];
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [t0, c0] = stops[i - 1], [t1, c1] = stops[i]; const k = (t - t0) / (t1 - t0);
    return new THREE.Color(c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k);
  }
  return new THREE.Color(1, 0, 0);
}
const N_BANDS = 12;
function band(t) { return Math.min(N_BANDS - 1, Math.floor(Math.max(0, Math.min(1, t)) * N_BANDS)) / (N_BANDS - 1); }
function legend(title, vmin, vmax, unit, foot) {
  const el = $("legend");
  if (title === null) { el.classList.add("hidden"); return; }
  let h = `<div class="lt">${title} [${unit}]</div>`;
  for (let i = N_BANDS - 1; i >= 0; i--) {
    const v = vmin + (vmax - vmin) * i / (N_BANDS - 1);
    h += `<div class="lr"><span class="sw" style="background:#${rainbow(i / (N_BANDS - 1)).getHexString()}"></span>${fmt(v, Math.abs(vmax - vmin) < 1 ? 4 : 3)}</div>`;
  }
  if (foot) h += `<div class="lf">${foot}</div>`;
  el.innerHTML = h; el.classList.remove("hidden");
}

// ---------------- 初期化 ----------------
function init() {
  try { const u = JSON.parse(localStorage.getItem("fs_units") || "null"); if (u) { $("unitF").value = u.F; $("unitL").value = u.L; } } catch (e) { /* 既定のまま */ }
  const view = $("view");
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeef0f3);
  camera = new THREE.PerspectiveCamera(35, view.clientWidth / view.clientHeight, 1, 1e8);
  camera.up.set(0, 0, 1);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  renderer.setSize(view.clientWidth, view.clientHeight);
  view.insertBefore(renderer.domElement, view.firstChild);
  controls = new GenControls(camera, renderer.domElement);
  scene.add(new THREE.AmbientLight(0xffffff, 1));
  raycaster = new THREE.Raycaster(); mouse = new THREE.Vector2();
  for (const k of ["model", "deformed", "diagram", "reactions", "loads", "axes"]) { G[k] = new THREE.Group(); scene.add(G[k]); }
  window.addEventListener("resize", onResize);
  new ResizeObserver(onResize).observe(view);
  renderer.domElement.addEventListener("click", onClick);
  bindUI(); animate();
  fetch("/api/files").then(r => r.json()).then(j => {
    (j.files || []).forEach(f => addOpt($("fileSelect"), f, f.split(/[\\/]/).pop()));
    if (j.files && j.files.length) $("mgtPath").value = j.files[0];
  });
  loadModel("/api/current", {});
}
function onResize() {
  requestRender();
  const v = $("view"); if (!v.clientWidth || !v.clientHeight) return;
  camera.aspect = v.clientWidth / v.clientHeight; camera.updateProjectionMatrix();
  renderer.setSize(v.clientWidth, v.clientHeight);
}
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const j = await r.json(); if (!r.ok) throw new Error(j.message || "error"); return j;
}
function addOpt(sel, v, t) { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o); }
function msg(text, cls) { const d = document.createElement("div"); if (cls) d.className = cls; d.innerHTML = text; $("msg").appendChild(d); $("msg").scrollTop = 1e9; }
function status(t) { $("status").textContent = t; }

// ---------------- モデル ----------------
async function loadModel(url, body) {
  status("読込中…");
  try { model = await post(url, body); } catch (e) { msg("読込失敗: " + e.message, "e"); status("読込失敗"); return; }
  stat = null; modal = null; gx = null; curMode = 0;
  if (typeof onModelLoaded === "function") onModelLoaded();
  refreshModelUI(false);
  const nn = Object.keys(model.nodes).length;
  const rep = model.report;
  msg(`モデル読込: ${model.name || "無題"}（節点 ${nn}・要素 ${model.elements.length}）`, "ok");
  if (rep) (rep.not_reflected || []).forEach(t => msg("未反映: " + t, "w"));
  setView("auto"); status("準備完了");
}
// モデルの内容が変わったとき（読込・編集）の画面更新。keepView=true なら視点を保つ
function refreshModelUI(keepView) {
  $("title").textContent = `framesolver - [${model.name || "無題"}]${model.path ? "　" + model.path : ""}`;
  for (const id of ["lcSelect", "lcSelect2"]) {
    const sel = $(id); if (!sel) continue; const cur = sel.value; sel.innerHTML = "";
    (model.load_cases || []).forEach(lc => addOpt(sel, lc, lc + "（ST）"));
    (model.combos || []).forEach(c => addOpt(sel, c, c + "（CB）"));
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  }
  const nn = Object.keys(model.nodes).length;
  let info = `節点 ${nn}<br>要素 ${model.elements.length}<br>支点 ${Object.keys(model.supports).length}`
    + `<br>材料 ${Object.keys(model.materials || {}).length}・断面 ${Object.keys(model.sections || {}).length}`
    + `<br>荷重ケース ${(model.load_cases || []).length}・組合せ ${(model.combos || []).length}`;
  if ((model.stories || []).length) info += `<br>層 ${model.stories.length}（剛床 ${model.stories.filter(s => s.rigid).length}）`;
  const rep = model.report;
  if (rep) {
    if (rep.units) info += `<br>Gen NX の単位 ${rep.units}`;
    if (rep.releases) info += `<br>端部ピン ${rep.releases}（半剛接 ${rep.partial_fixity || 0}）`;
    if (rep.not_reflected && rep.not_reflected.length) info += `<br><span class="warn">未反映 ${rep.not_reflected.length} 件（メッセージ参照）</span>`;
  }
  (model.floor_report || []).forEach(t => info += `<br><span class="warn">${t}</span>`);
  $("modelInfo").innerHTML = info;
  if (typeof updateQuick === "function") updateQuick();
  setMode();
  buildTree(); drawAll(); renderTable();
  if (!keepView && !Object.keys(model.nodes).length) setView("iso");
}
function V(a) { return new THREE.Vector3(a[0], a[1], a[2]); }
function bounds() { const b = new THREE.Box3(); for (const k in model.nodes) b.expandByPoint(V(model.nodes[k]));
  const g = model.grid; if (g && g.on !== false && g.xs && g.xs.length && g.ys.length) for (const x of [Math.min(...g.xs), Math.max(...g.xs)]) for (const y of [Math.min(...g.ys), Math.max(...g.ys)]) b.expandByPoint(V([x, y, g.z]));
  if (b.isEmpty()) b.expandByPoint(V([0, 0, 0])).expandByPoint(V([6000, 6000, 3000]));
  return b; }
function span() {                    // モデルの大きさ（モデルが変わるまで覚えておく）
  if (model && model._span && model._spanN === Object.keys(model.nodes).length) return model._span;
  const v = bounds().getSize(new THREE.Vector3()).length() || 1000;
  if (model) { model._span = v; model._spanN = Object.keys(model.nodes).length; }
  return v; }
function nodeP(k) { return V(model.nodes[k]); }

// 画面上で一番近い要素（線分までの距離が tol ピクセル以内）
function pickElemAt(mx, my, tol = 6) {
  const r = renderer.domElement.getBoundingClientRect(); const scr = {};
  for (const k in model.nodes) { const q = nodeP(k).project(camera); scr[k] = [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height, q.z]; }
  let best = null, bd = tol;
  for (const e of model.elements) {
    const a = scr[e.n1], b = scr[e.n2]; if (!a || !b || a[2] > 1 || b[2] > 1) continue;
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((mx - a[0]) * dx + (my - a[1]) * dy) / L2)) : 0;
    const d = Math.hypot(a[0] + t * dx - mx, a[1] + t * dy - my);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
function setView(kind) {
  const b = bounds(); const c = new THREE.Vector3(); b.getCenter(c);
  const sz = b.getSize(new THREE.Vector3()); const s = sz.length() || 1000;
  if (kind === "auto") kind = sz.y < 1e-6 * s ? "front" : (sz.x < 1e-6 * s ? "right" : "iso");
  const d = s * 1.35;
  // Gen NX の視点（アイソメ図は (-0.483, -0.837, 0.259) の位置から見る）
  const dir = { iso: [-0.483, -0.837, 0.259], front: [0, -1, 0.0001], back: [0, 1, 0.0001], side: [1, 0, 0.0001], right: [1, 0, 0.0001],
    left: [-1, 0, 0.0001], top: [0, -0.0001, 1], bottom: [0, -0.0001, -1], fit: null }[kind];
  controls.target.copy(c);
  if (dir) camera.position.set(c.x + dir[0] * d, c.y + dir[1] * d, c.z + dir[2] * d);
  else { const v = camera.position.clone().sub(c).normalize(); camera.position.copy(c.clone().addScaledVector(v, d)); }
  camera.near = s / 2000; camera.far = s * 100; camera.updateProjectionMatrix();
  requestRender();
}

// 局所座標（Python core.local_axes と同じ規約）
function localAxes(p1, p2, angle) {
  const x = p2.clone().sub(p1).normalize();
  let z = Math.abs(x.z) > 0.9999 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  z = z.sub(x.clone().multiplyScalar(z.dot(x))).normalize();
  let y = new THREE.Vector3().crossVectors(z, x);
  if (angle) { const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const y2 = y.clone().multiplyScalar(c).addScaledVector(z, s), z2 = y.clone().multiplyScalar(-s).addScaledVector(z, c); y = y2; z = z2; }
  return { x, y, z };
}

// ---------------- 描画 ----------------
// 大きいモデル（数千要素）でも固まらないよう、線・点はまとめて 1 つの図形で描く（描画命令を数個にする）。
// 画面は変化があったときだけ描き直す（requestRender）。古い図形・材質は必ず解放する。
let needRender = true;
function requestRender() { needRender = true; }
function clear(g) {
  while (g.children.length) { const c = g.children[0]; g.remove(c);
    c.traverse && c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); }); }
  requestRender();
}
const _col = new THREE.Color();
class SegBatch {                        // 線分をためて 1 つの LineSegments にする
  constructor() { this.p = []; this.c = []; }
  seg(a, b, col, colB) { const c1 = col.isColor ? col : _col.set(col); const r1 = c1.r, g1 = c1.g, b1 = c1.b;
    const c2 = colB ? (colB.isColor ? colB : new THREE.Color(colB)) : null;
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z); this.c.push(r1, g1, b1, c2 ? c2.r : r1, c2 ? c2.g : g1, c2 ? c2.b : b1); }
  poly(pts, col) { for (let i = 0; i + 1 < pts.length; i++) this.seg(pts[i], pts[i + 1], col); }
  polyC(pts, cols) { for (let i = 0; i + 1 < pts.length; i++) this.seg(pts[i], pts[i + 1], cols[i], cols[i + 1]); }
  arrow(from, to, col, head) {
    const d = to.clone().sub(from); const len = d.length(); if (len < 1e-9) return;
    this.seg(from, to, col); const h = head || len * 0.25; d.normalize();
    let u = new THREE.Vector3().crossVectors(d, Math.abs(d.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)).normalize();
    const v = new THREE.Vector3().crossVectors(d, u).normalize(); const base = to.clone().addScaledVector(d, -h);
    for (const w of [u, v]) for (const sg of [1, -1]) this.seg(to, base.clone().addScaledVector(w, sg * h * 0.35), col);
  }
  flush(group, opacity) {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    const o = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: opacity !== undefined && opacity < 1, opacity: opacity === undefined ? 1 : opacity }));
    group.add(o); requestRender(); return o;
  }
}
function pointsObj(pos, cols, size) {   // 点をまとめて 1 つの Points（大きさは画面のピクセル）
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true }));
}
// 互換: 少数の線を描く所（edit.js の一部）向け。1 本ごとに図形を作るので多用しない
function line(pts, color, opacity) {
  const b = new SegBatch(); b.poly(pts, color); const tmp = new THREE.Group(); const o = b.flush(tmp, opacity); return o || new THREE.Group();
}
function arrow(from, to, color, head) { const b = new SegBatch(); b.arrow(from, to, color, head); const tmp = new THREE.Group(); return b.flush(tmp) || new THREE.Group(); }

function drawAll() { drawModel(); if (typeof drawExtras === "function") drawExtras(); drawLoads(); drawDeformed(); drawDiagram(); drawReactions(); updateLegend(); buildOverlay(); badge(); requestRender(); }

function drawModel() {
  clear(G.model);
  const dim = stat && $("chkDeformed").checked;
  let maxAx = 1;
  const colorByForce = $("chkForce").checked && stat;
  if (colorByForce) for (const id in stat.diagrams) { const N = stat.diagrams[id].N; for (const v of N) maxAx = Math.max(maxAx, Math.abs(v)); }
  const hasSel = typeof sel !== "undefined";
  const B = new SegBatch(), pinPos = [], pinCol = [];
  const S = span(), r = S / 400;
  for (const e of model.elements) {
    const a = model.nodes[e.n1], b = model.nodes[e.n2]; if (!a || !b) continue;
    const p1 = V(a), p2 = V(b);
    let col = e.type === "BEAM" ? 0x1f4fa8 : 0x9a6a1f;
    if (colorByForce && stat.diagrams[e.id]) col = rainbow(0.5 + 0.5 * stat.diagrams[e.id].N[0] / maxAx).getHex();
    if (hasSel && sel.elems.has(e.id)) col = 0xff1f3d;
    B.seg(p1, p2, col);
    if (e.pin) for (const [pin, x, y] of [[e.pin[0], p1, p2], [e.pin[1], p2, p1]]) {
      if (!pin) continue; const q = x.clone().lerp(y, Math.min(0.08, r * 4 / x.distanceTo(y))); pinPos.push(q.x, q.y, q.z); pinCol.push(1, 1, 1); }
  }
  B.flush(G.model, dim ? 0.35 : 1);
  if (pinPos.length) {                    // ピン（白丸＋青縁）
    const ring = pointsObj(pinPos, pinCol.map((v, i) => [0.12, 0.31, 0.66][i % 3]), 9); G.model.add(ring);
    G.model.add(pointsObj(pinPos, pinCol, 6));
  }
  const pos = [], cols = [], spos = [], scol = [];
  for (const k in model.nodes) {
    const p = model.nodes[k]; const on = hasSel && sel.nodes.has(+k);
    if (on) { spos.push(p[0], p[1], p[2]); scol.push(1, 0.12, 0.24); continue; }
    const c = model.supports[k] ? [0.04, 0.48, 0.24] : [0.33, 0.33, 0.33];
    pos.push(p[0], p[1], p[2]); cols.push(...c);
  }
  if (pos.length) G.model.add(pointsObj(pos, cols, 4));
  if (spos.length) G.model.add(pointsObj(spos, scol, 8));
}

// ---- 荷重（ケース／組合せ）----
function loadTerms(lc) {
  if (!model.loads) return [];
  if (model.loads.combos && model.loads.combos[lc]) return Object.entries(model.loads.combos[lc]);
  return [[lc, 1]];
}
function elemMap() { if (!model._emap) { model._emap = {}; for (const e of model.elements) model._emap[e.id] = e; } return model._emap; }
function drawLoads() {
  clear(G.loads);
  if (!$("chkLoads").checked || !model.loads) return;
  const lc = $("lcSelect").value; const terms = loadTerms(lc);
  const Lref = span() * 0.08; const col = 0xe8590c; const em = elemMap();
  let maxP = 1e-9, maxW = 1e-9;
  for (const [c] of terms) { const d = model.loads.cases[c]; if (!d) continue;
    d.nodal.forEach(n => maxP = Math.max(maxP, Math.hypot(n[1], n[2], n[3])));
    d.beam.forEach(b => b.type === "POINT" ? maxP = Math.max(maxP, Math.abs(b.w)) : maxW = Math.max(maxW, Math.abs(b.w), Math.abs(b.w2))); }
  const B = new SegBatch();
  for (const [c, fac] of terms) {
    const d = model.loads.cases[c]; if (!d) continue;
    for (const n of d.nodal) {
      const F = new THREE.Vector3(n[1], n[2], n[3]).multiplyScalar(fac); const mag = F.length(); if (mag < 1e-9 || !model.nodes[n[0]]) continue;
      const p = nodeP(n[0]); const len = Lref * Math.max(0.35, mag / maxP);
      B.arrow(p.clone().addScaledVector(F.clone().normalize(), -len), p, col);
    }
    for (const b of d.beam) {
      const e = em[b.elem]; if (!e) continue;
      const p1 = nodeP(e.n1), p2 = nodeP(e.n2); const L = p1.distanceTo(p2); const ax = localAxes(p1, p2, e.angle || 0);
      const dv = { global_x: new THREE.Vector3(1, 0, 0), global_y: new THREE.Vector3(0, 1, 0), global_z: new THREE.Vector3(0, 0, 1),
        local_x: ax.x, local_y: ax.y, local_z: ax.z }[b.dir.toLowerCase()];
      const at = s => p1.clone().lerp(p2, s / L);
      if (b.type === "POINT") {
        const v = b.w * fac; const len = Lref * Math.max(0.35, Math.abs(v) / maxP); const p = at(b.a);
        B.arrow(p.clone().addScaledVector(dv, -Math.sign(v) * len), p, col); continue;
      }
      const a = b.type === "UNIFORM" ? 0 : b.a, bb = b.type === "UNIFORM" ? L : (b.b === null ? L : b.b);
      const n = Math.max(3, Math.round(9 * (bb - a) / L)); const tails = [];
      for (let i = 0; i <= n; i++) {
        const s = a + (bb - a) * i / n; const w = (b.w + (b.w2 - b.w) * i / n) * fac;
        const len = Lref * 0.6 * Math.abs(w) / maxW; const p = at(s); const tail = p.clone().addScaledVector(dv, -Math.sign(w || 1) * len);
        tails.push(tail); if (len > 1e-9) B.arrow(tail, p, col, Lref * 0.12);
      }
      B.poly(tails, col);
    }
  }
  B.flush(G.loads);
}

// ---- 変形図（コンター） ----
function dcomp(d) { const c = $("dispComp").value; return c === "DX" ? d[0] : c === "DY" ? d[1] : c === "DZ" ? d[2] : Math.hypot(d[0], d[1], d[2]); }
function defScale(maxd) { return (parseFloat($("scale").value) / 100) * (span() * 0.12) / Math.max(maxd, 1e-12); }
function maxDisp() {
  let m = 1e-12;
  for (const k in stat.disp) { const d = stat.disp[k]; m = Math.max(m, Math.hypot(d[0], d[1], d[2])); }
  for (const id in stat.diagrams) for (const d of stat.diagrams[id].defo) m = Math.max(m, Math.hypot(d[0], d[1], d[2]));
  return m;
}
function dispRange() {
  let lo = Infinity, hi = -Infinity;
  for (const id in stat.diagrams) for (const d of stat.diagrams[id].defo) { const v = dcomp(d); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (const k in stat.disp) { const v = dcomp(stat.disp[k]); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!isFinite(lo)) lo = hi = 0; if (hi - lo < 1e-12) { hi += 1e-9; lo -= 1e-9; }
  return [lo, hi];
}
let _modeObj = null, _modeMax = 1;
function drawDeformed(phase) {
  if (modal && modal.modes.length && !stat) {
    const sh = modal.modes[curMode].shape;
    if (phase !== undefined && _modeObj && _modeObj.parent === G.deformed && _modeObj.userData.mode === curMode) {   // アニメ: 座標だけ更新
      const f = defScale(_modeMax) * phase; const P = _modeObj.geometry.attributes.position; let i = 0;
      for (const e of model.elements) for (const k of [e.n1, e.n2]) { const p = model.nodes[k], d = sh[k]; P.setXYZ(i++, p[0] + d[0] * f, p[1] + d[1] * f, p[2] + d[2] * f); }
      P.needsUpdate = true; requestRender(); return;
    }
    clear(G.deformed);
    _modeMax = 1e-12; for (const k in sh) _modeMax = Math.max(_modeMax, Math.hypot(sh[k][0], sh[k][1], sh[k][2]));
    const f = defScale(_modeMax) * (phase === undefined ? 1 : phase); const B = new SegBatch();
    for (const e of model.elements) B.seg(nodeP(e.n1).addScaledVector(V(sh[e.n1]), f), nodeP(e.n2).addScaledVector(V(sh[e.n2]), f), 0xd4202c);
    _modeObj = B.flush(G.deformed); if (_modeObj) _modeObj.userData.mode = curMode;
    return;
  }
  clear(G.deformed); _modeObj = null;
  if (!stat || !$("chkDeformed").checked) return;
  const f = defScale(maxDisp()); const [lo, hi] = dispRange(); const useC = !!$("dispComp").value; const red = new THREE.Color(0xd4202c);
  const B = new SegBatch();
  for (const e of model.elements) {
    const dg = stat.diagrams[e.id]; if (!dg) continue; const p1 = nodeP(e.n1), p2 = nodeP(e.n2);
    const dir = p2.clone().sub(p1); const pts = [], cols = [];
    for (let i = 0; i < dg.x.length; i++) {
      pts.push(p1.clone().addScaledVector(dir, dg.x[i] / dg.L).addScaledVector(V(dg.defo[i]), f));
      cols.push(useC ? rainbow(band((dcomp(dg.defo[i]) - lo) / (hi - lo))) : red);
    }
    B.polyC(pts, cols);
  }
  B.flush(G.deformed);
}

// ---- 断面力図（引張側、コンター色） ----
function diagDir(dg, comp) { const c = COMP[comp]; const a = c.axis === "Z" ? dg.axisZ : dg.axisY; return new THREE.Vector3(a[0], a[1], a[2]).multiplyScalar(c.sgn); }
function diagRange(comp) {
  let lo = Infinity, hi = -Infinity, mx = 1e-12;
  for (const id in stat.diagrams) for (const v of stat.diagrams[id][comp]) { lo = Math.min(lo, v); hi = Math.max(hi, v); mx = Math.max(mx, Math.abs(v)); }
  if (hi - lo < 1e-12) { hi += 1e-9; lo -= 1e-9; }
  return [lo, hi, mx];
}
function diagScale(comp) { return span() * 0.10 / diagRange(comp)[2] * parseFloat($("diagScale").value) / 40; }
function drawDiagram() {
  clear(G.diagram);
  const comp = $("diagComp").value; if (!comp || !stat || !stat.diagrams) return;
  const off = diagScale(comp); const [lo, hi] = diagRange(comp); const B = new SegBatch();
  for (const e of model.elements) {
    const dg = stat.diagrams[e.id]; if (!dg) continue;
    const p1 = nodeP(e.n1), p2 = nodeP(e.n2); const ax = diagDir(dg, comp); const dir = p2.clone().sub(p1);
    const vals = dg[comp]; const pts = [p1.clone()], cols = [rainbow(band((vals[0] - lo) / (hi - lo)))];
    for (let i = 0; i < dg.x.length; i++) {
      const base = p1.clone().addScaledVector(dir, dg.x[i] / dg.L); const tip = base.clone().addScaledVector(ax, vals[i] * off);
      const c = rainbow(band((vals[i] - lo) / (hi - lo)));
      pts.push(tip); cols.push(c); B.seg(base, tip, c);
    }
    pts.push(p2.clone()); cols.push(cols[cols.length - 1]);
    B.polyC(pts, cols);
  }
  B.flush(G.diagram);
}
function drawReactions() {
  clear(G.reactions);
  if (!stat || !$("chkReactions").checked) return;
  const L = span() * 0.07; let maxR = 1e-9; const B = new SegBatch();
  for (const k in stat.reactions) { const R = stat.reactions[k]; maxR = Math.max(maxR, Math.hypot(R[0], R[1], R[2])); }
  for (const k in stat.reactions) {
    const R = stat.reactions[k]; const mag = Math.hypot(R[0], R[1], R[2]); if (mag < maxR * 1e-6) continue;
    const d = new THREE.Vector3(R[0], R[1], R[2]).normalize(); const len = L * Math.max(0.3, mag / maxR);
    B.arrow(nodeP(k).addScaledVector(d, -len), nodeP(k), 0x0a7a3d);
  }
  B.flush(G.reactions);
}
function updateLegend() {
  const comp = $("diagComp").value;
  if (stat && comp) { const [lo, hi] = diagRange(comp); const c = COMP[comp];
    legend(`梁要素の断面力 ${c.name}`, c.cv(lo), c.cv(hi), c.unit(), `荷重 ${stat.lc}`); return; }
  if (stat && $("chkDeformed").checked && $("dispComp").value) { const [lo, hi] = dispRange();
    legend(`変位 ${$("dispComp").value === "D" ? "DXYZ" : $("dispComp").value}`, cL(lo), cL(hi), uL(), `荷重 ${stat.lc}`); return; }
  legend(null);
}
function badge() {
  const lc = $("lcSelect").value; let t = `荷重: ${lc || "—"}`;
  if (model.loads) { const tot = [0, 0, 0]; let sw = false;
    for (const [c, f] of loadTerms(lc)) { const d = model.loads.cases[c]; if (!d) continue; d.total.forEach((v, i) => tot[i] += f * v); if (d.selfweight) sw = true; }
    t += `　荷重合計 FX ${fmt(cF(tot[0]), dF())}  FY ${fmt(cF(tot[1]), dF())}  FZ ${fmt(cF(tot[2]), dF())} ${uF()}${sw ? "（自重を含む）" : ""}`; }
  $("lcBadge").textContent = t;
}

// ---------------- 画面上の数値 ----------------
function addLabel(p, text, cls) { overlay.push({ p, text, cls }); }
function labelLimit() { const v = $("labelMax").value; return (v === "all" || model.elements.length <= 60) ? Infinity : parseInt(v); }
function topN(items, n) { return items.length <= n ? items : items.slice().sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, n); }
function buildOverlay() {
  overlay = []; const box = $("labels"); box.innerHTML = "";
  if (!model) return;
  const LIM = labelLimit();
  if ($("chkNodeIds").checked) for (const k in model.nodes) addLabel(nodeP(k), k, "lb-id");
  if ($("chkElemIds").checked) for (const e of model.elements) addLabel(nodeP(e.n1).lerp(nodeP(e.n2), 0.5), "E" + e.id, "lb-id");
  // 荷重値
  if ($("chkLoads").checked && $("chkLoadVal").checked && model.loads) {
    const lc = $("lcSelect").value; const Lref = span() * 0.08; const items = [];
    for (const [c, fac] of loadTerms(lc)) {
      const d = model.loads.cases[c]; if (!d) continue;
      for (const n of d.nodal) { const F = [n[1], n[2], n[3]].map(v => v * fac); const parts = [];
        ["FX", "FY", "FZ"].forEach((nm, i) => { if (Math.abs(F[i]) > 1e-9) parts.push(`${nm} ${fmt(cF(F[i]), 2)}`); });
        if (parts.length) items.push([nodeP(n[0]).add(new THREE.Vector3(0, 0, Lref * 1.1)), Math.hypot(...F), parts.join(" ") + ` ${uF()}`]); }
      for (const b of d.beam) { const e = model.elements.find(x => x.id === b.elem); if (!e) continue;
        const p1 = nodeP(e.n1), p2 = nodeP(e.n2), L = p1.distanceTo(p2);
        const dl = { global_x: "GX", global_y: "GY", global_z: "GZ", local_x: "LX", local_y: "LY", local_z: "LZ" }[b.dir.toLowerCase()];
        if (b.type === "POINT") items.push([p1.clone().lerp(p2, b.a / L).add(new THREE.Vector3(0, 0, Lref * 1.1)), Math.abs(b.w * fac), `${dl} ${fmt(cF(b.w * fac), 2)} ${uF()}`]);
        else { const a = b.type === "UNIFORM" ? 0 : b.a, bb = b.type === "UNIFORM" ? L : (b.b === null ? L : b.b);
          const txt = b.w === b.w2 ? fmtS(cW(b.w * fac)) : `${fmtS(cW(b.w * fac))}〜${fmtS(cW(b.w2 * fac))}`;
          items.push([p1.clone().lerp(p2, (a + bb) / 2 / L).add(new THREE.Vector3(0, 0, Lref * 0.75)), Math.abs(b.w * fac), `${dl} ${txt} ${uW()}`]); } }
    }
    for (const [p, , t] of topN(items, Math.min(400, LIM))) addLabel(p, t, "lb-load");
  }
  if (stat) {
    const f = $("chkDeformed").checked ? defScale(maxDisp()) : 0;
    const dc = $("dispComp").value || "DZ"; const idx = { DX: 0, DY: 1, DZ: 2 }[dc];
    if ($("chkDispVal").checked) {
      let items = Object.keys(stat.disp).filter(k => { const s = model.supports[k]; return !(s && (idx === undefined ? s[0] && s[1] && s[2] : s[idx])); })
        .map(k => [k, idx === undefined ? Math.hypot(...stat.disp[k].slice(0, 3)) : stat.disp[k][idx]]);
      for (const [k, v] of topN(items, Math.min(300, LIM))) addLabel(nodeP(k).addScaledVector(V(stat.disp[k]), f), fmt(cL(v), dL() - 1), "lb-disp");
      const mids = [];
      for (const e of model.elements) { const dg = stat.diagrams[e.id]; if (!dg) continue;
        const cv = d => idx === undefined ? Math.hypot(d[0], d[1], d[2]) : d[idx];
        let im = 0; dg.defo.forEach((d, i) => { if (Math.abs(cv(d)) > Math.abs(cv(dg.defo[im]))) im = i; });
        const n = dg.defo.length - 1, vm = cv(dg.defo[im]);
        if (im === 0 || im === n || Math.abs(vm) <= Math.max(Math.abs(cv(dg.defo[0])), Math.abs(cv(dg.defo[n]))) * 1.0001 + 1e-9) continue;
        mids.push([nodeP(e.n1).lerp(nodeP(e.n2), dg.x[im] / dg.L).addScaledVector(V(dg.defo[im]), f), vm]); }
      for (const [p, v] of topN(mids, Math.min(200, LIM))) addLabel(p, fmt(cL(v), dL() - 1), "lb-disp");
    }
    if ($("chkReactions").checked) {
      const rk = topN(Object.keys(stat.reactions).map(k => [k, Math.hypot(...stat.reactions[k].slice(0, 3))]), LIM).map(a => a[0]);
      const rc = $("reactComp").value;
      for (const k of rk) { const R = stat.reactions[k]; const parts = [];
        ["FX", "FY", "FZ"].forEach((n, i) => { if ((rc === "all" || rc === n) && Math.abs(R[i]) > 1e-3) parts.push(`${rc === "all" ? n + " " : ""}${fmt(cF(R[i]), 2)}`); });
        if (rc === "FXYZ") parts.push(fmt(cF(Math.hypot(R[0], R[1], R[2])), 2));
        ["MX", "MY", "MZ"].forEach((n, i) => { if ((rc === "all" || rc === n) && Math.abs(R[3 + i]) > 1) parts.push(`${rc === "all" ? n + " " : ""}${fmt(cM(R[3 + i]), 2)}`); });
        if (parts.length) addLabel(nodeP(k).add(new THREE.Vector3(0, 0, -span() * 0.05)), parts.join("<br>"), "lb-react"); }
    }
    const comp = $("diagComp").value;
    if (comp && $("chkDiagVal").checked) {
      const c = COMP[comp]; const off = diagScale(comp); const items = [];
      for (const e of model.elements) { const dg = stat.diagrams[e.id]; if (!dg) continue;
        const p1 = nodeP(e.n1), dir = nodeP(e.n2).sub(p1); const ax = diagDir(dg, comp); const vals = dg[comp]; const n = vals.length;
        const at = i => p1.clone().addScaledVector(dir, dg.x[i] / dg.L).addScaledVector(ax, vals[i] * off);
        const pick = [0, n - 1];
        for (let i = 1; i < n - 1; i++) {
          if (Math.abs(dg.x[i] - dg.x[i + 1]) < 1e-6) { pick.push(i, i + 1); continue; }
          if (Math.abs(dg.x[i] - dg.x[i - 1]) < 1e-6) continue;
          if ((vals[i] - vals[i - 1]) * (vals[i + 1] - vals[i]) < 0) pick.push(i);
        }
        const seen = new Set();
        for (const i of [...new Set(pick)]) { const v = c.cv(vals[i]); if (Math.abs(v) < 0.005) continue;
          const key = dg.x[i].toFixed(1) + ":" + v.toFixed(2); if (seen.has(key)) continue; seen.add(key); items.push([at(i), v, Math.abs(vals[i])]); } }
      items.sort((a, b) => b[2] - a[2]);
      for (const [p, v] of items.slice(0, Math.min(400, LIM))) addLabel(p, fmt(v, 2), "lb-diag");
    }
  }
  if (typeof extraLabels === "function") extraLabels();
  for (const o of overlay) { const d = document.createElement("div"); d.className = "lb " + o.cls; d.innerHTML = o.text; box.appendChild(d); o.el = d; }
  requestRender();
}
function placeOverlay() {
  if (!overlay.length) return;
  const v = $("view"); const w = v.clientWidth, h = v.clientHeight;
  for (const o of overlay) { const q = o.p.clone().project(camera);
    if (q.z > 1 || q.z < -1) { o.el.style.display = "none"; continue; }
    o.el.style.display = ""; o.el.style.transform = `translate(${((q.x + 1) / 2 * w).toFixed(1)}px, ${((1 - q.y) / 2 * h).toFixed(1)}px) translate(-50%, -115%)`; }
}

// ---------------- クリック ----------------
function onClick(ev) {
  if (typeof dragMoved === "function" && dragMoved(ev)) return;
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1; mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera); raycaster.params.Line.threshold = span() / 150;
  // 節点スナップ: 画面上で 8px 以内の一番近い節点
  let best = null, bd = 8;
  for (const k in model.nodes) { const q = nodeP(k).project(camera); if (q.z > 1 || q.z < -1) continue;
    const dx = (q.x + 1) / 2 * rect.width - (ev.clientX - rect.left), dy = (1 - q.y) / 2 * rect.height - (ev.clientY - rect.top);
    const d = Math.hypot(dx, dy); if (d < bd) { bd = d; best = k; } }
  const pe = best === null ? pickElemAt(ev.clientX - rect.left, ev.clientY - rect.top) : null;
  const hits = best !== null ? [{ object: { userData: { node: best } } }] : (pe ? [{ object: { userData: { elem: pe } } }] : []);
  if (!hits.length) { if (typeof onEmptyClick === "function") onEmptyClick(ev); return; }
  const nh = hits.find(h => h.object.userData.node);        // 節点を優先（節点スナップ）
  const ud = (nh || hits[0]).object.userData;
  if (typeof onPick === "function" && onPick(ud, ev)) return;
  if (ud.node) {
    const k = ud.node; let s = `<b>節点 ${k}</b><br>座標 (${model.nodes[k].map(x => fmt(cL(x), U().L === "m" ? 3 : 0)).join(", ")}) ${uL()}`;
    if (model.supports[k]) s += `<br>支点 ${model.supports[k].map(f => f ? 1 : 0).join("")}`;
    if (stat) { const d = stat.disp[k];
      s += `<table class="gx"><tr><th>DX</th><th>DY</th><th>DZ</th></tr><tr><td>${fmt(cL(d[0]), dL())}</td><td>${fmt(cL(d[1]), dL())}</td><td>${fmt(cL(d[2]), dL())}</td></tr>`
        + `<tr><th>RX</th><th>RY</th><th>RZ</th></tr><tr><td>${d[3].toExponential(3)}</td><td>${d[4].toExponential(3)}</td><td>${d[5].toExponential(3)}</td></tr></table><div class="muted">変位 ${uL()}、回転 rad</div>`;
      if (stat.reactions[k]) { const R = stat.reactions[k]; s += `反力 FX ${fmt(cF(R[0]), dF())}  FY ${fmt(cF(R[1]), dF())}  FZ ${fmt(cF(R[2]), dF())} ${uF()}`; } }
    $("pick").innerHTML = s;
  } else {
    const e = ud.elem; const sec = model.sections && model.sections[e.sec];
    let s = `<b>要素 ${e.id}</b>（${e.type}）<br>節点 ${e.n1} → ${e.n2}<br>断面 ${e.sec}: ${e.secName}`;
    if (sec) s += `<br>A ${fmt(sec.A, 1)} mm²　Iy ${sec.Iy.toExponential(3)}　Iz ${sec.Iz.toExponential(3)} mm⁴`;
    if (e.pin && (e.pin[0] || e.pin[1])) s += `<br>端部ピン: ${e.pin[0] ? "i端 " : ""}${e.pin[1] ? "j端" : ""}`;
    const d = stat && stat.diagrams && stat.diagrams[e.id];
    if (d) { const n = d.x.length - 1; const mx = a => a.reduce((m, v) => Math.abs(v) > Math.abs(m) ? v : m, 0);
      const row = (nm, i) => `<tr><td class="l">${nm}</td><td>${fmt(cF(d.N[i]), 2)}</td><td>${fmt(cF(d.Qz[i]), 2)}</td><td>${fmt(cM(d.My[i]), 2)}</td><td>${fmt(cM(d.Mz[i]), 2)}</td></tr>`;
      s += `<table class="gx"><tr><th></th><th>軸力</th><th>せん断-z</th><th>曲げ-y</th><th>曲げ-z</th></tr>${row("I", 0)}${row("J", n)}`
        + `<tr><td class="l">最大</td><td>${fmt(cF(mx(d.N)), 2)}</td><td>${fmt(cF(mx(d.Qz)), 2)}</td><td>${fmt(cM(mx(d.My)), 2)}</td><td>${fmt(cM(mx(d.Mz)), 2)}</td></tr></table>`
        + `<div class="muted">力 ${uF()}、モーメント ${uM()}</div>`;
      if (d.has_stress) s += `σmax ${fmt(Math.max(...d.sigma), 1)} N/mm²`; }
    $("pick").innerHTML = s;
  }
}

function animate() {
  requestAnimationFrame(animate);
  if (modal && modal.modes.length && !stat && $("chkAnimate").checked) { animPhase += 0.05; drawDeformed(Math.sin(animPhase)); }
  if (!needRender) return;            // 変化がないときは描かない（重いモデルで固まらないように）
  needRender = false;
  controls.update(); renderer.render(scene, camera); placeOverlay();
}

// ---------------- ツリーメニュー（edit.js の buildTree）----------------
function selectLc(c) { $("lcSelect").value = c; drawLoads(); buildOverlay(); badge(); showTab("loads"); }

// ---------------- 下部の表（Gen NX の結果表と同じ並び） ----------------
let tab = "msg";
function showTab(t) {
  tab = t; document.querySelectorAll("#btabs .btab").forEach(b => b.classList.toggle("sel", b.dataset.t === t));
  $("msg").classList.toggle("hidden", t !== "msg"); $("resBody").classList.toggle("hidden", t === "msg"); renderTable();
}
function tbl(head, rows, note) {
  return `<table class="gx"><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr>${rows.join("")}</table>${note ? `<div class="note">${note}</div>` : ""}`;
}
function renderTable() {
  const b = $("resBody"); if (tab === "msg" || !model) return;
  const lc = stat ? stat.lc : "";
  if (tab === "loads") { b.innerHTML = loadTable(); return; }
  if (tab === "modes") { if (!modal) { b.innerHTML = "<div class='note'>固有値解析をすると出ます。</div>"; return; }
    b.innerHTML = tbl(["モード", "周期 (sec)", "振動数 (Hz)", "有効質量比 X (%)", "Y (%)", "Z (%)"],
      modal.modes.map(m => `<tr><td>${m.mode}</td><td>${fmt(m.T, 4)}</td><td>${fmt(m.f, 4)}</td><td>${fmt(m.massX * 100, 2)}</td><td>${fmt(m.massY * 100, 2)}</td><td>${fmt(m.massZ * 100, 2)}</td></tr>`)); return; }
  if (tab === "cmp") { b.innerHTML = cmpTable(); return; }
  if (!stat) { b.innerHTML = "<div class='note'>解析するとここに数値が出ます。</div>"; return; }
  if (tab === "disp") {
    b.innerHTML = tbl(["節点", "荷重", `DX (${uL()})`, `DY (${uL()})`, `DZ (${uL()})`, "RX ([rad])", "RY ([rad])", "RZ ([rad])"],
      Object.keys(stat.disp).map(n => { const d = stat.disp[n]; return `<tr><td>${n}</td><td class="l">${lc}</td>${[0, 1, 2].map(i => `<td>${fmt(cL(d[i]), dL() + 2)}</td>`).join("")}${[3, 4, 5].map(i => `<td>${d[i].toExponential(6)}</td>`).join("")}</tr>`; }));
  } else if (tab === "react") {
    const sum = [0, 0, 0, 0, 0, 0];
    const rows = Object.keys(stat.reactions).map(n => { const d = stat.reactions[n]; d.forEach((v, i) => sum[i] += v);
      return `<tr><td>${n}</td><td class="l">${lc}</td>${d.map((v, i) => `<td>${fmt(i < 3 ? cF(v) : cM(v), dF() + 1)}</td>`).join("")}</tr>`; });
    rows.push(`<tr class="sum"><td>合計</td><td class="l">${lc}</td>${sum.map((v, i) => `<td>${i < 3 ? fmt(cF(v), dF() + 1) : ""}</td>`).join("")}</tr>`);
    b.innerHTML = tbl(["節点", "荷重", `FX (${uF()})`, `FY (${uF()})`, `FZ (${uF()})`, `MX (${uM()})`, `MY (${uM()})`, `MZ (${uM()})`], rows);
  } else if (tab === "force") {
    const rows = []; let k = 0;
    for (const eid in stat.diagrams) { const d = stat.diagrams[eid]; const n = d.x.length - 1;
      const parts = [["I[" + elemNode(eid, 0) + "]", 0, "I"], ["1/4", qi(d, 0.25), "1/4"], ["2/4", qi(d, 0.5), "2/4"], ["3/4", qi(d, 0.75), "3/4"], ["J[" + elemNode(eid, 1) + "]", n, "J"]];
      for (const [nm, i, key] of parts) {
        // 剛域付きは Gen NX と同じ位置（成分ごとに剛域端・正味長さの 1/4 点）の値
        const v = d.rows ? d.rows[key] : [d.N[i], d.Qy[i], d.Qz[i], d.T[i], d.My[i], d.Mz[i]];
        rows.push(`<tr><td>${eid}</td><td class="l">${lc}</td><td class="l">${nm}</td><td>${fmt(cF(v[0]), dF())}</td><td>${fmt(cF(v[1]), dF())}</td><td>${fmt(cF(v[2]), dF())}</td><td>${fmt(cM(v[3]), dF())}</td><td>${fmt(cM(v[4]), dF())}</td><td>${fmt(cM(v[5]), dF())}</td></tr>`); }
      if (++k >= 2000) break; }
    b.innerHTML = tbl(["要素", "荷重", "位置", `軸力 (${uF()})`, `せん断力-y (${uF()})`, `せん断力-z (${uF()})`, `ねじり (${uM()})`, `モーメント-y (${uM()})`, `モーメント-z (${uM()})`], rows,
      "符号: 軸力 引張+、モーメント-y + で局所 -z 側（梁の下端）引張、せん断力-z = d(モーメント-y)/dx。Gen NX との符号の一致は「Gen NX 比較」で確認。");
  }
}
function elemNode(eid, j) { const e = model.elements.find(x => String(x.id) === String(eid)); return e ? (j ? e.n2 : e.n1) : ""; }
function qi(d, s) { const a = d.xr ? d.xr[0] : 0, b = d.xr ? d.xr[1] : d.L, t = a + s * (b - a);
  let best = 0; d.x.forEach((x, i) => { if (Math.abs(x - t) < Math.abs(d.x[best] - t)) best = i; }); return best; }

function loadTable() {
  if (!model.loads) return "<div class='note'>荷重データがありません。</div>";
  let h = "<div class='note'><b>荷重ケースごとの荷重合計</b>（全体座標、自重を含む）</div>";
  h += tbl(["荷重ケース", `FX (${uF()})`, `FY (${uF()})`, `FZ (${uF()})`, "節点荷重", "梁荷重", "自重"],
    Object.entries(model.loads.cases).map(([c, d]) => `<tr><td class="l">${c}</td>${d.total.map(v => `<td>${fmt(cF(v), dF())}</td>`).join("")}<td>${d.nodal.length}</td><td>${d.beam.length}</td><td>${d.selfweight ? `(${d.selfweight.join(", ")})　${fmt(cF(d.selfweight_total[2]), dF())} ${uF()}` : "—"}</td></tr>`));
  const lc = $("lcSelect").value;
  for (const [c, fac] of loadTerms(lc)) { const d = model.loads.cases[c]; if (!d) continue;
    h += `<div class='note'><b>節点荷重 ${c}</b>${fac !== 1 ? ` ×${fac}` : ""}</div>`;
    h += d.nodal.length ? tbl(["節点", "荷重", `FX (${uF()})`, `FY (${uF()})`, `FZ (${uF()})`, `MX (${uM()})`, `MY (${uM()})`, `MZ (${uM()})`],
      d.nodal.map(n => `<tr><td>${n[0]}</td><td class="l">${c}</td>${n.slice(1).map((v, i) => `<td>${fmt(i < 3 ? cF(v) : cM(v), dF())}</td>`).join("")}</tr>`)) : "<div class='note'>なし</div>";
    h += `<div class='note'><b>梁要素荷重 ${c}</b></div>`;
    h += d.beam.length ? tbl(["要素", "荷重", "種類", "方向", "投影", "位置 x1", "位置 x2", "値 1", "値 2"],
      d.beam.map(b => { const typ = { UNIFORM: "等分布", LINEAR: "分布（部分・台形）", POINT: "集中" }[b.type];
        const dl = { global_x: "GX", global_y: "GY", global_z: "GZ", local_x: "LX", local_y: "LY", local_z: "LZ" }[b.dir.toLowerCase()];
        const un = b.type === "POINT" ? uF() : uW(); const cv = b.type === "POINT" ? cF : cW;
        return `<tr><td>${b.elem}</td><td class="l">${c}</td><td class="l">${typ}</td><td class="l">${dl}</td><td class="l">${b.proj ? "あり" : "なし"}</td>`
          + `<td>${b.type === "UNIFORM" ? "全長" : fmt(cL(b.a), U().L === "m" ? 3 : 0)}</td><td>${b.type === "LINEAR" ? fmt(cL(b.b === null ? NaN : b.b), U().L === "m" ? 3 : 0) : ""}</td>`
          + `<td>${fmtS(cv(b.w), 3)} ${un}</td><td>${b.type === "LINEAR" ? fmtS(cv(b.w2), 3) + " " + un : ""}</td></tr>`; })) : "<div class='note'>なし</div>"; }
  return h;
}

// ---------------- Gen NX 比較 ----------------
function cmpTable() {
  if (!gx) return "<div class='note'>「Gen NX連携」→「Gen NX の結果と比較」で、Gen NX の結果表と自作の結果を並べます。</div>";
  const rel = (a, b) => { const d = Math.abs(a - b), s = Math.max(Math.abs(a), Math.abs(b)); return s < 1e-6 ? 0 : d / s; };
  const cell = (a, b, cv, dg) => { const r = rel(a, b); const big = r > 0.005 && Math.abs(a - b) > 1e-6; return `<td>${fmt(cv(a), dg)}</td><td>${fmt(cv(b), dg)}</td><td class="${big ? "bad" : "good"}">${fmt(r * 100, 2)}%</td>`; };
  let h = `<div class='note'><b>荷重 ${gx.lc}</b>　左: 自作　中: Gen NX　右: 差（0.5% 超は赤）</div>`;
  h += tbl(["節点", "DZ 自作", "DZ Gen NX", "差", "DX 自作", "DX Gen NX", "差"],
    Object.keys(gx.disp).map(n => { const a = stat.disp[n] || [NaN, NaN, NaN], b = gx.disp[n];
      return `<tr><td>${n}</td>${cell(a[2], b[2], cL, dL())}${cell(a[0], b[0], cL, dL())}</tr>`; }));
  h += "<br>" + tbl(["節点", "FZ 自作", "FZ Gen NX", "差", "MY 自作", "MY Gen NX", "差"],
    Object.keys(gx.reactions).map(n => { const a = stat.reactions[n] || [NaN, NaN, NaN, NaN, NaN, NaN], b = gx.reactions[n];
      return `<tr><td>${n}</td>${cell(a[2], b[2], cF, dF())}${cell(a[4], b[4], cM, dF())}</tr>`; }));
  const rows = [];
  // Gen NX の出力位置（I, 1/4, 2/4, 3/4, J）に対応する自作の点。集中荷重の位置と重なるときは直後（J 側）の値
  const at = (d, q) => { const L = d.x[d.x.length - 1]; let k = -1;
    d.x.forEach((v, j) => { if (Math.abs(v - q * L) <= 1e-6 * Math.max(L, 1)) k = j; });
    return q === 0 ? 0 : k; };
  let worst = 0;
  for (const eid in gx.beam) { const d = stat.diagrams[eid]; if (!d) continue;
    for (const [nm, q] of [["I", 0], ["1/4", 0.25], ["2/4", 0.5], ["3/4", 0.75], ["J", 1]]) {
      const g = gx.beam[eid][nm]; const i = d.rows ? 0 : at(d, q); if (!g || i < 0) continue;
      const a = d.rows ? d.rows[nm] : [d.N[i], d.Qy[i], d.Qz[i], d.T[i], d.My[i], d.Mz[i]];
      [0, 2, 4, 5].forEach(c => { if (Math.abs(a[c] - g[c]) > 1e-6) worst = Math.max(worst, rel(a[c], g[c])); });
      rows.push(`<tr><td>${eid}</td><td class="l">${nm}</td>${cell(a[0], g[0], cF, dF())}${cell(a[2], g[2], cF, dF())}${cell(a[4], g[4], cM, dF())}${cell(a[5], g[5], cM, dF())}</tr>`); } }
  h += "<br>" + tbl(["要素", "位置", "軸力 自作", "Gen NX", "差", "せん断-z 自作", "Gen NX", "差", "曲げ-y 自作", "Gen NX", "差", "曲げ-z 自作", "Gen NX", "差"], rows);
  h = h.replace("</div>", `　梁断面力の最大差 <b class="${worst > 0.005 ? "bad" : "good"}">${fmt(worst * 100, 3)}%</b></div>`);
  return h;
}

// ---------------- UI ----------------
function bindUI() {
  document.querySelectorAll(".mtab").forEach(t => t.onclick = () => {
    document.querySelectorAll(".mtab").forEach(x => x.classList.toggle("sel", x === t));
    document.querySelectorAll(".rpanel").forEach(p => p.classList.toggle("show", p.dataset.r === t.dataset.r)); });
  document.querySelectorAll("#btabs .btab").forEach(b => b.onclick = () => showTab(b.dataset.t));
  $("bToggle").onclick = () => { $("bottom").classList.toggle("big"); $("bToggle").textContent = $("bottom").classList.contains("big") ? "▼" : "▲"; setTimeout(onResize, 50); };
  $("btnDemo").onclick = () => loadModel("/api/demo", { name: $("demoSelect").value });
  $("fileSelect").onchange = () => { $("mgtPath").value = $("fileSelect").value; };
  $("btnOpen").onclick = () => { const p = $("mgtPath").value.trim(); if (p) loadModel("/api/open", { path: p }); };
  document.querySelectorAll("[data-v]").forEach(b => b.onclick = () => setView(b.dataset.v));
  $("btnSolve").onclick = solveNow;
  $("btnModal").onclick = async () => {
    status("固有値解析中…");
    try { modal = await post("/api/modal", { num: parseInt($("numModes").value) }); stat = null; curMode = 0;
      const sel = $("modeSelect"); sel.innerHTML = ""; modal.modes.forEach(m => addOpt(sel, m.mode - 1, `${m.mode}次 T=${m.T.toFixed(3)}s`));
      msg(`固有値解析 完了（${modal.modes.length} モード、1次 T=${modal.modes[0].T.toFixed(4)} s）`, "ok"); drawAll(); showTab("modes"); status("固有値解析 完了"); }
    catch (e) { msg("固有値解析失敗: " + e.message, "e"); status("失敗"); }
  };
  $("modeSelect").onchange = () => { curMode = parseInt($("modeSelect").value); drawDeformed(); };
  $("btnTable").onclick = () => showTab("disp");
  $("btnLoadTable").onclick = () => showTab("loads");
  $("lcSelect").onchange = () => { $("lcSelect2").value = $("lcSelect").value; drawLoads(); buildOverlay(); badge(); if (tab === "loads") renderTable(); showResult($("lcSelect").value); };
  $("lcSelect2").onchange = () => { $("lcSelect").value = $("lcSelect2").value; $("lcSelect").onchange(); };
  $("scale").oninput = () => { $("scaleVal").textContent = $("scale").value; drawDeformed(); buildOverlay(); };
  $("diagScale").oninput = () => { $("diagScaleVal").textContent = $("diagScale").value; drawDiagram(); buildOverlay(); };
  $("diagComp").onchange = () => { drawDiagram(); updateLegend(); buildOverlay(); };
  $("dispComp").onchange = () => { drawDeformed(); updateLegend(); buildOverlay(); };
  ["chkDeformed", "chkForce", "chkReactions", "chkLoads", "chkBndr", "chkAxes"].forEach(id => $(id).onchange = () => drawAll());
  $("chkSecName").onchange = () => buildOverlay();
  ["chkDispVal", "chkDiagVal", "chkLoadVal", "labelMax", "chkNodeIds", "chkElemIds", "reactComp"].forEach(id => $(id).onchange = () => buildOverlay());
  ["unitF", "unitL"].forEach(id => $(id).onchange = () => { localStorage.setItem("fs_units", JSON.stringify(U()));
    if (typeof curKey !== "undefined" && curKey) openDlg(curKey); updateLegend(); buildOverlay(); badge(); renderTable(); buildTree(); });
  $("btnGxRead").onclick = () => { msg("Gen NX からモデルを読込中…"); loadModel("/api/gennx/read", {}); };
  $("btnGxPush").onclick = async () => {
    if (!confirm("いま表示しているモデルを Gen NX へ送ります。Gen NX が空のモデル（新規）のときだけ書き込みます。よろしいですか？")) return;
    try { const r = await post("/api/gennx/push", {}); msg(r.message, "ok"); } catch (e) { msg("Gen NX へ送れません: " + e.message, "e"); }
  };
  $("btnGxCompare").onclick = async () => {
    const lc = $("lcSelect").value; status("Gen NX の結果を取得中…");
    try { if (!stat || stat.lc !== lc) await solveNow();
      const r = await post("/api/gennx/results", { lc }); gx = Object.assign({ lc }, r);
      msg(`Gen NX の結果を取得（${lc}）`, "ok"); showTab("cmp"); status("比較 完了"); }
    catch (e) { msg("Gen NX の結果を取得できません: " + e.message, "e"); status("失敗"); }
  };
}
async function solveNow() {
  status("解析中…");
  try {
    const s = await post("/api/analyze", {});
    s.messages.forEach((t, i) => msg(t, i ? "" : "ok"));
    for (const r of s.reaction_sums) msg(`　反力合計 ${r.lc}: FX ${fmt(cF(r.sum[0]), dF())}  FY ${fmt(cF(r.sum[1]), dF())}  FZ ${fmt(cF(r.sum[2]), dF())} ${uF()}`);
    model.analyzed = true; setMode();
    await showResult($("lcSelect").value);
    status("解析 完了"); }
  catch (e) { msg("解析失敗: " + e.message, "e"); status("解析失敗"); }
}
// 解析済みなら、選んだ荷重ケース・組合せの結果を表示（解析はやり直さない）
async function showResult(lc) {
  if (!model.analyzed || !lc) return;
  try { stat = await post("/api/solve", { lc }); modal = null; drawAll(); renderTable(); }
  catch (e) { msg("結果を表示できません: " + e.message, "e"); }
}
function setMode() {
  const m = $("mode"); const post = !!model.analyzed;
  m.textContent = post ? "後処理モード（解析結果あり）" : "前処理モード"; m.className = "modechip " + (post ? "post" : "pre");
}

window.addEventListener("load", init);
