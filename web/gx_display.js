// Gen NX と同じモデル表示（境界条件・端部条件・剛域・床荷重・梁荷重・節点荷重）。
// 色・形は Gen NX 9.8 の view/CAPTURE の画像から測った値（gennx_ref/disp_*.png）。
// 呼び出し元: app.js drawModel / drawLoads / buildOverlay / placeOverlay、edit.js drawExtras / extraLabels
"use strict";
const GXC = {
  elem: 0x6b8c55, node: [30 / 255, 110 / 255, 221 / 255], ring: "#f9c35a",
  off: 0xb9d2f5, rlink: 0x7de2ac, diaphLine: 0x00ffff,
  bload: 0x6464ff, bhead: 0xff00ff,                    // 梁荷重: 青い線・赤紫の矢じり
  nload: 0x209090, nhead: 0xa6caf0,                    // 節点荷重: 青緑の線・中抜き風の淡い矢じり
  floorFill: 0xdbe9f8, floorEdge: 0x808000, floorLine: 0xb0b060, floorHead: 0x00ffff,
};
// ディスプレイの表示項目（Gen NX の「ディスプレイ」: 境界条件・荷重）
const GXD_DEF = { sup: true, spr: true, rel: true, off: true, offd: false, rlink: true, diaph: true,
  nload: true, bload: true, fload: true, fname: true };
const GXD_NAMES = { sup: "支持条件", spr: "節点バネ", rel: "端部条件（記号）", off: "剛域（記号）", offd: "剛域（数値）",
  rlink: "剛体要素", diaph: "剛床（層）", nload: "節点荷重", bload: "梁荷重", fload: "床荷重", fname: "床荷重の名前" };
function gd(k) { const d = (typeof GXS !== "undefined" && GXS.dsp) || {}; return k in d ? d[k] !== false : GXD_DEF[k]; }

// ---- 面（三角形）をまとめて 1 つの Mesh にする ----
const _perp = d => new THREE.Vector3().crossVectors(d, Math.abs(d.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)).normalize();
class MeshBatch {
  constructor() { this.p = []; this.c = []; }
  tri(a, b, c, col) { const k = col.isColor ? col : new THREE.Color(col);
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); for (let i = 0; i < 3; i++) this.c.push(k.r, k.g, k.b); }
  tube(a, b, r, col, n = 6) {
    const d = b.clone().sub(a); if (d.length() < 1e-9) return; d.normalize();
    const u = _perp(d), v = new THREE.Vector3().crossVectors(d, u);
    const ring = o => { const R = []; for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; R.push(o.clone().addScaledVector(u, r * Math.cos(t)).addScaledVector(v, r * Math.sin(t))); } return R; };
    const A = ring(a), B = ring(b);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.tri(A[i], A[j], B[j], col); this.tri(A[i], B[j], B[i], col); }
  }
  cone(tip, dir, len, r, col, n = 8) {                  // dir: 矢の向き（先端へ）
    const d = dir.clone().normalize(); const base = tip.clone().addScaledVector(d, -len);
    const u = _perp(d), v = new THREE.Vector3().crossVectors(d, u); const R = [];
    for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n; R.push(base.clone().addScaledVector(u, r * Math.cos(t)).addScaledVector(v, r * Math.sin(t))); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.tri(tip, R[i], R[j], col); this.tri(base, R[j], R[i], col); }
  }
  flush(group, opacity = 1) {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide,
      transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
    group.add(o); requestRender(); return o;
  }
}
// 画面の大きさで描く記号（輪）の模様
let _ringTex = null;
function gxRingTex() {
  if (_ringTex) return _ringTex;
  const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d");
  x.strokeStyle = GXC.ring; x.lineWidth = 6; x.beginPath(); x.arc(16, 16, 11, 0, 2 * Math.PI); x.stroke();
  _ringTex = new THREE.CanvasTexture(c); return _ringTex;
}
function gxArm() { return span() * 0.06; }              // 集中荷重の矢の長さ
function gxHead() { return span() * 0.016; }            // 矢じりの長さ

// ---- 要素まわり: 端部条件の輪・剛域 ----
function gxModelSymbols(B) {
  const S = span();
  if (gd("rel")) {
    const pos = [], col = [];
    for (const e of model.elements) {
      const a = model.nodes[e.n1], b = model.nodes[e.n2]; if (!a || !b) continue;
      const ri = e.ri ? e.ri !== "000000" : e.pin && e.pin[0], rj = e.rj ? e.rj !== "000000" : e.pin && e.pin[1];
      const p1 = V(a), p2 = V(b), L = p1.distanceTo(p2);
      for (const [on, x, y] of [[ri, p1, p2], [rj, p2, p1]]) { if (!on || L < 1e-9) continue;
        const q = x.clone().lerp(y, Math.min(0.15, S / 180 / L)); pos.push(q.x, q.y, q.z); col.push(1, 1, 1); }
    }
    if (pos.length) { const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const o = new THREE.Points(g, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, map: gxRingTex(), transparent: true, alphaTest: 0.3, depthTest: false }));
      o.userData.keep = true; o.renderOrder = 3; G.model.add(o); }
  }
  if (gd("off")) {                                        // 剛域（梁要素の端部剛域設定）: 節点から剛域端まで淡い青の太線
    const M = new MeshBatch(), r = S / 450;
    for (const [k, o] of Object.entries(model.offsets || {})) {
      const e = elemMap()[k]; if (!e || !model.nodes[e.n1] || !model.nodes[e.n2]) continue; const p1 = nodeP(e.n1), p2 = nodeP(e.n2);
      if (String(o.type).toUpperCase() === "GLOBAL") { M.tube(p1, p1.clone().add(V(o.i)), r, GXC.off); M.tube(p2, p2.clone().add(V(o.j)), r, GXC.off); continue; }
      const dir = p2.clone().sub(p1).normalize(); const a = Math.max(...o.i), bb = Math.max(...o.j);
      if (a > 0) M.tube(p1, p1.clone().addScaledVector(dir, a), r, GXC.off); if (bb > 0) M.tube(p2, p2.clone().addScaledVector(dir, -bb), r, GXC.off);
    }
    M.flush(G.model, 0.55);
  }
}

// ---- 境界条件: 剛体要素・剛床（線と面）。記号は gxBoundaryLabels（画面上の大きさが一定）----
function gxStoryNodes(st) {
  const tol = Math.max(1e-3, 1e-6 * span());
  return Object.keys(model.nodes).filter(k => Math.abs(model.nodes[k][2] - st.level) <= tol);
}
function gxStoryCenter(keys) { const c = new THREE.Vector3(); keys.forEach(k => c.add(nodeP(k))); return c.multiplyScalar(1 / keys.length); }
function gxBoundary() {
  const S = span();
  if (gd("rlink")) { const M = new MeshBatch();
    for (const lk of model.rigid_links || []) for (const s of lk.slaves) {
      if (model.nodes[s] && model.nodes[lk.master]) M.tube(nodeP(lk.master), nodeP(s), S / 600, GXC.rlink); }
    M.flush(G.extra); }
  if (gd("diaph")) { const B = new SegBatch();
    for (const st of model.stories || []) { if (!st.rigid) continue; const ks = gxStoryNodes(st); if (ks.length < 2) continue;
      const c = gxStoryCenter(ks); for (const k of ks) B.seg(c, nodeP(k), GXC.diaphLine); }
    B.flush(G.extra); }
}
// 支持条件の六角形（時計回りに Dx, Dy, Dz, Rx, Ry, Rz）— Gen NX: 拘束 = 緑、中心に黒丸
function gxHex(flags, on, off, stroke, dot, size = 15) {
  const r = 8, c = 9; let s = `<svg width="${size}" height="${size}" viewBox="0 0 18 18">`;
  for (let i = 0; i < 6; i++) { const a1 = (-90 + 60 * i) * Math.PI / 180, a2 = (-30 + 60 * i) * Math.PI / 180;
    s += `<path d="M${c},${c} L${(c + r * Math.cos(a1)).toFixed(2)},${(c + r * Math.sin(a1)).toFixed(2)} L${(c + r * Math.cos(a2)).toFixed(2)},${(c + r * Math.sin(a2)).toFixed(2)} Z" fill="${flags[i] ? on : off}" stroke="${flags[i] ? on : off}" stroke-width="0.4"/>`; }
  const pts = [...Array(6)].map((_, i) => { const a = (-90 + 60 * i) * Math.PI / 180; return `${(c + r * Math.cos(a)).toFixed(2)},${(c + r * Math.sin(a)).toFixed(2)}`; }).join(" ");
  s += `<polygon points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.6"/>`;
  if (dot) s += `<circle cx="${c}" cy="${c}" r="2.6" fill="${dot}"/>`;
  return s + "</svg>";
}
function gxBoundaryLabels() {
  const lab = (p, h) => overlay.push({ p, text: h, cls: "lb-sym", anchor: "c" });
  if (gd("sup")) { const keys = Object.keys(model.supports); if (keys.length <= 5000)
    for (const k of keys) if (model.nodes[k]) lab(nodeP(k), gxHex(model.supports[k].map(Boolean), "#00ff00", "#ffffff", "#939aa1", "#000")); }
  if (gd("spr")) for (const k in model.springs || {}) if (model.nodes[k])
    lab(nodeP(k), gxHex(model.springs[k].map(v => Math.abs(v) > 0), "#e696e6", "#a1a9b0", "#8b939b", null));
  if (gd("rlink")) for (const lk of model.rigid_links || []) if (model.nodes[lk.master])
    lab(nodeP(lk.master), gxHex([0, 0, 0, 0, 0, 0], "#bef0d5", "#bef0d5", "#7de2ac", null, 17));
  if (gd("diaph")) for (const st of model.stories || []) { if (!st.rigid) continue; const ks = gxStoryNodes(st); if (ks.length < 2) continue;
    lab(gxStoryCenter(ks), `<svg width="16" height="16"><circle cx="8" cy="8" r="7.5" fill="#0000ff"/></svg>`); }
  if (gd("offd")) for (const [k, o] of Object.entries(model.offsets || {})) {
    const e = elemMap()[k]; if (!e || !model.nodes[e.n1] || !model.nodes[e.n2]) continue; const f = v => fmt(cL(v), 3);
    const t = String(o.type).toUpperCase() === "GLOBAL"
      ? `RGDXi=${f(o.i[0])}, RGDYi=${f(o.i[1])}, RGDZi=${f(o.i[2])}<br>RGDXj=${f(o.j[0])}, RGDYj=${f(o.j[1])}, RGDZj=${f(o.j[2])}`
      : `RGDyi(Mzi)=${f(o.i[0])}, RGDzi(Myi)=${f(o.i[1])}<br>RGDyj(Mzj)=${f(o.j[0])}, RGDzj(Myj)=${f(o.j[1])}`;
    overlay.push({ p: nodeP(e.n1).lerp(nodeP(e.n2), 0.5), text: t, cls: "lb-gvm" });
  }
}

// ---- 荷重 ----
const _dirV = (d, ax) => ({ global_x: new THREE.Vector3(1, 0, 0), global_y: new THREE.Vector3(0, 1, 0), global_z: new THREE.Vector3(0, 0, 1),
  local_x: ax && ax.x, local_y: ax && ax.y, local_z: ax && ax.z })[String(d || "global_z").toLowerCase()] || new THREE.Vector3(0, 0, 1);
let GXLL = [];                                            // 荷重値の文字 [位置, 文字の向き（矢の根元側）, 文字, 大きさ]
function gxLoads(terms) {
  GXLL = [];
  const Lc = gxArm(), hl = gxHead(), em = elemMap();
  const B = new SegBatch(), M = new MeshBatch();
  let maxW = 1e-12;
  for (const [c, fac] of terms) { const d = model.loads.cases[c]; if (!d) continue;
    d.beam.forEach(b => { if (b.type !== "POINT") maxW = Math.max(maxW, Math.abs(b.w * fac), Math.abs(b.w2 * fac)); }); }
  for (const [c, fac] of terms) {
    const d = model.loads.cases[c]; if (!d) continue;
    if (gd("nload")) for (const n of d.nodal) {                // 節点荷重: 成分ごとに 1 本（Gen NX と同じ）
      if (!model.nodes[n[0]]) continue; const p = nodeP(n[0]);
      for (let i = 0; i < 6; i++) { const v = n[i + 1] * fac; if (Math.abs(v) < 1e-9) continue;
        const u = new THREE.Vector3(i % 3 === 0 ? 1 : 0, i % 3 === 1 ? 1 : 0, i % 3 === 2 ? 1 : 0).multiplyScalar(Math.sign(v));
        const tail = p.clone().addScaledVector(u, -Lc);
        B.seg(tail, p.clone().addScaledVector(u, -hl), GXC.nload);
        M.cone(p, u, hl, hl * 0.4, GXC.nhead); B.arrow(p.clone().addScaledVector(u, -hl), p, GXC.nload, hl);
        if (i >= 3) M.cone(p.clone().addScaledVector(u, -hl), u, hl, hl * 0.4, GXC.nhead);   // モーメントは二重の矢じり
        GXLL.push([tail, u.clone().negate(), fmt(i < 3 ? cF(v) : cM(v), 2), Math.abs(v)]); }
    }
    if (gd("bload")) for (const b of d.beam) {
      const e = em[b.elem]; if (!e || !model.nodes[e.n1] || !model.nodes[e.n2]) continue;
      const p1 = nodeP(e.n1), p2 = nodeP(e.n2); const L = p1.distanceTo(p2); const ax = localAxes(p1, p2, e.angle || 0);
      const dv = _dirV(b.dir, ax); const at = s => p1.clone().lerp(p2, s / L);
      if (b.type === "POINT") {
        const v = b.w * fac; const u = dv.clone().multiplyScalar(Math.sign(v) || 1); const p = at(b.a); const tail = p.clone().addScaledVector(u, -Lc);
        B.seg(tail, p.clone().addScaledVector(u, -hl), GXC.bload); M.cone(p, u, hl, hl * 0.4, GXC.bhead);
        GXLL.push([tail, u.clone().negate(), fmt(cF(v), 2), Math.abs(v)]); continue;
      }
      const a = b.type === "UNIFORM" ? 0 : b.a, bb = b.type === "UNIFORM" ? L : (b.b === null || b.b === undefined ? L : b.b);
      const ends = [[a, b.w * fac], [bb, b.w2 * fac]].map(([s, w]) => {
        const u = dv.clone().multiplyScalar(Math.sign(w) || 1); const h = Lc * 0.6 * Math.abs(w) / maxW; const p = at(s);
        return { p, u, w, tail: p.clone().addScaledVector(u, -h), h };
      });
      B.seg(ends[0].tail, ends[1].tail, GXC.bload);
      for (const q of ends) { if (q.h > hl * 1.05) B.seg(q.tail, q.p.clone().addScaledVector(q.u, -hl), GXC.bload);
        if (Math.abs(q.w) > 0) M.cone(q.p, q.u, Math.min(hl, q.h || hl), hl * 0.4, GXC.bhead);
        GXLL.push([q.tail, q.u.clone().negate(), fmt(cW(q.w), 2), Math.abs(q.w)]); }
    }
  }
  B.flush(G.loads); M.flush(G.loads);
}
// 床荷重: 淡い青の面・内側の太い縁・梁へ分配した荷重の形（緑がかった線と水色の矢じり）
let GXFL = [];
function gxFloor(lc) {
  GXFL = [];
  if (!gd("fload")) return;
  const terms = loadTerms(lc), names = new Set(terms.map(t => t[0]));
  const F = new MeshBatch(), B = new SegBatch(), M = new MeshBatch();
  for (const fl of model.floor_loads || []) {
    const ft = (model.floor_types || {})[fl.type]; if (!ft || fl.nodes.some(k => !model.nodes[k]) || fl.nodes.length < 3) continue;
    if (!ft.items.some(([c]) => names.has(c))) continue;
    const P = fl.nodes.map(k => nodeP(k)); const C = new THREE.Vector3(); P.forEach(p => C.add(p)); C.multiplyScalar(1 / P.length);
    // 面の向きに合わせて 2 次元にして三角形に分ける（凹んだ形でもよい）
    const nrm = new THREE.Vector3(); for (let i = 0; i < P.length; i++) nrm.add(new THREE.Vector3().crossVectors(P[i].clone().sub(C), P[(i + 1) % P.length].clone().sub(C)));
    if (nrm.length() < 1e-9) continue; nrm.normalize(); const u = _perp(nrm), v = new THREE.Vector3().crossVectors(nrm, u);
    const P2 = P.map(p => new THREE.Vector2(p.clone().sub(C).dot(u), p.clone().sub(C).dot(v)));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(P2, [])) F.tri(P[i], P[j], P[k], GXC.floorFill);
    for (const s of [0.035, 0.042]) { const Q = P.map(p => C.clone().lerp(p, 1 - s)); Q.push(Q[0]); B.poly(Q, GXC.floorEdge); }
    if (gd("fname")) { const dist = fl.dist === 1 ? "One" : fl.dist === 2 ? "Two" : "Polygon";
      const lines = [`${esc(fl.type)}(${dist})`].concat(ft.items.map(([c, q]) => `${esc(c)}：${fmt(cQ(q), 2)}`));
      GXFL.push({ p: C, text: lines.join("<br>"), cls: "lb-gvf", anchor: "c" }); }
  }
  F.flush(G.extra, 0.45);
  // 梁へ分配した荷重
  let maxW = 1e-12; const fb = [];
  for (const [c, fac] of terms) { const d = model.loads && model.loads.cases[c]; if (!d || !d.floor_beam) continue;
    for (const b of d.floor_beam) { fb.push([b, fac]); maxW = Math.max(maxW, Math.abs(b.w * fac), Math.abs(b.w2 * fac)); } }
  const em = elemMap(), Lc = gxArm(), hl = gxHead() * 0.8, seen = new Set();
  for (const [b, fac] of fb) { const e = em[b.elem]; if (!e) continue;
    const p1 = nodeP(e.n1), p2 = nodeP(e.n2), L = p1.distanceTo(p2); if (L < 1e-9) continue;
    const dv = _dirV(b.dir); const at = s => p1.clone().lerp(p2, s / L);
    const q = [[b.a, b.w * fac], [b.b, b.w2 * fac]].map(([s, w]) => { const u = dv.clone().multiplyScalar(Math.sign(w) || 1); const h = Lc * 0.6 * Math.abs(w) / maxW;
      return { s, w, u, p: at(s), t: at(s).addScaledVector(u, -h), h }; });
    B.poly([q[0].p, q[0].t, q[1].t, q[1].p], GXC.floorLine);
    for (const x of q) { const key = `${b.elem}:${x.s.toFixed(1)}:${x.w.toFixed(6)}`; if (seen.has(key)) continue; seen.add(key);
      if (x.h > hl * 1.5) M.cone(x.t.clone().lerp(x.p, 0.45), x.u, hl, hl * 0.4, GXC.floorHead);
      const z = Math.abs(fmt(cW(x.w), 2)) === 0;          // 0 は節点の横に水平に（Gen NX と同じ）
      GXFL.push({ p: x.t, rot: z ? null : x.u.clone().negate(), val: true, text: fmt(cW(x.w), 2), cls: "lb-gv", mag: Math.abs(x.w) }); }
  }
  B.flush(G.extra); M.flush(G.extra);
}
function gxLoadLabels(LIM) {
  if (!$("chkLoadVal").checked) return;
  for (const [p, r, t] of topN(GXLL.map(a => [a, a[3]]), Math.min(600, LIM)).map(a => a[0])) overlay.push({ p, rot: r, text: t, cls: "lb-gv" });
}
function gxFloorLabels(LIM) {
  const named = GXFL.filter(o => !o.val), vals = GXFL.filter(o => o.val);
  for (const o of named) overlay.push(o);
  if ($("chkLoadVal").checked) for (const [o] of topN(vals.map(o => [o, o.mag]), Math.min(600, LIM))) overlay.push(o);
}
// 文字の置き方: rot（矢の根元側の向き）があれば矢に沿って回す、anchor "c" は中心に置く
function gxPlace(o, x, y, w, h) {
  if (o.anchor === "c") return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
  if (!o.rot) return null;
  const q = o.p.clone().project(camera), q2 = o.p.clone().add(o.rot).project(camera);
  const dx = (q2.x - q.x) * w / 2, dy = -(q2.y - q.y) * h / 2; let a = Math.atan2(dy, dx);
  const flip = Math.cos(a) < -1e-3 || (Math.abs(Math.cos(a)) <= 1e-3 && Math.sin(a) > 0);
  if (flip) a += Math.PI;
  const deg = (a * 180 / Math.PI).toFixed(1);
  return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${deg}deg) translate(${flip ? "calc(-100% - 3px)" : "3px"}, -50%)`;
}
