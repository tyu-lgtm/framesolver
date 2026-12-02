/* CAD 風モデリング（Rhino・CAD と同じ考え方で、空間に自由に節点を打ち、クリックで部材を置く）。
 *
 * ツール:  節点（クリックした所に節点）／要素（クリックでつないで梁・柱・トラスを連続配置）
 * オブジェクトスナップ（下のバーで入/切）: 端点（節点）・中点・交点・垂直・近接（部材上）・グリッド
 *   - 何にもスナップしないときは作業面（構造 > 作業面・グリッド）の上の点
 *   - Shift を押しながら: 直交（作業面の軸方向に固定）
 *   - Ctrl を押しながら: 鉛直（直前の点から作業面に垂直に上げ下げ。柱を描くとき）
 * 数値入力（コマンドライン。キーを打つと自動で入る。単位はステータスバーの単位）:
 *   長さだけ       … 今マウスがある向きにその長さ（例 6 → 6 m 先）
 *   x,y,z          … 絶対座標          x,y   … 作業面上の座標
 *   @dx,dy,dz      … 直前の点からの相対  @du,dv … 作業面上の相対
 *   @長さ<角度     … 作業面上の極座標（角度は作業面の u 軸から反時計回り）
 * 右クリック・Enter・ダブルクリック: 連続をいったん区切る　Esc: ツールを終える
 * 部材の途中に節点・端点を置くと、その部材を分割する（Gen NX の「交差点で要素分割」）。
 */
"use strict";
const OSNAP_DEF = { end: true, mid: true, int: true, perp: true, near: true, grid: true };
const CAD = { tool: null, anchor: null, snap: null, shift: false, ctrl: false, mouse: null,
  osnap: Object.assign({}, OSNAP_DEF, JSON.parse(localStorage.getItem("fs_osnap") || "{}")), splitCross: true };
const SNAPNAME = { end: "端点", mid: "中点", int: "交点", perp: "垂直", near: "近接", gline: "通り芯", grid: "点グリッド", plane: "作業面", elev: "鉛直", ortho: "直交", typed: "入力" };

function planeAxes(g) {
  return g.plane === "XZ" ? [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)]
    : g.plane === "YZ" ? [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)]
      : [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
}
// 画面座標のキャッシュ（カメラ・モデルが変わったときだけ計算し直す）
let _pc = null;
function projCache() {
  const key = camera.matrixWorld.elements.join(",") + "|" + camera.projectionMatrix.elements[0] + "|" + renderer.domElement.clientWidth;
  if (_pc && _pc.key === key && _pc.model === model) return _pc;
  const r = renderer.domElement.getBoundingClientRect(); const nodes = {};
  for (const k in model.nodes) { const q = nodeP(k).project(camera); nodes[k] = [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height, q.z]; }
  _pc = { key, model, nodes, w: r.width, h: r.height };
  return _pc;
}
function scr(p) { const q = V(p).project(camera); return [(q.x + 1) / 2 * _pc.w, (1 - q.y) / 2 * _pc.h, q.z]; }
function segDist(a, b, mx, my) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((mx - a[0]) * dx + (my - a[1]) * dy) / L2)) : 0;
  return [Math.hypot(a[0] + t * dx - mx, a[1] + t * dy - my), t];
}
function cursorRay(mx, my) {
  const ndc = new THREE.Vector2((mx / _pc.w) * 2 - 1, -(my / _pc.h) * 2 + 1);
  raycaster.setFromCamera(ndc, camera); return raycaster.ray;
}
// 2 本の線分（3D）の最近点
function closestSegSeg(p1, p2, q1, q2) {
  const d1 = p2.clone().sub(p1), d2 = q2.clone().sub(q1), r = p1.clone().sub(q1);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2), den = a * e - b * b;
  if (den < 1e-12) return null;
  const s = (b * f - c * e) / den, t = (a * f - b * c) / den;
  return { s, t, pa: p1.clone().addScaledVector(d1, s), pb: q1.clone().addScaledVector(d2, t) };
}

function cadSnap(mx, my) {
  const pc = projCache(); const os = CAD.osnap; const g = wgrid(); const tol3 = Math.max(1, span() * 1e-6);
  const AP = 12;                                    // スナップの範囲（ピクセル）
  const cands = [];
  // 端点（節点）
  if (os.end) for (const k in pc.nodes) { const s = pc.nodes[k]; if (s[2] > 1) continue; const d = Math.hypot(s[0] - mx, s[1] - my); if (d < AP) cands.push({ t: "end", d, p: model.nodes[k].slice(), node: +k }); }
  // カーソル近くの部材
  const near = [];
  for (const e of model.elements) { const a = pc.nodes[e.n1], b = pc.nodes[e.n2]; if (!a || !b || a[2] > 1 || b[2] > 1) continue;
    const [d, t] = segDist(a, b, mx, my); if (d < AP + 6) near.push({ e, d, t }); }
  near.sort((x, y) => x.d - y.d); near.splice(40);
  for (const { e } of near) {
    const p1 = nodeP(e.n1), p2 = nodeP(e.n2);
    if (os.mid) { const m = p1.clone().lerp(p2, 0.5); const s = scr(m.toArray()); const d = Math.hypot(s[0] - mx, s[1] - my); if (d < AP) cands.push({ t: "mid", d, p: m.toArray(), elem: e.id }); }
    if (os.perp && CAD.anchor) {                     // 直前の点からこの部材への垂線の足
      const A = V(CAD.anchor), dir = p2.clone().sub(p1); const t = A.clone().sub(p1).dot(dir) / dir.lengthSq();
      if (t > 1e-6 && t < 1 - 1e-6) { const f = p1.clone().addScaledVector(dir, t); const s = scr(f.toArray()); const d = Math.hypot(s[0] - mx, s[1] - my); if (d < AP) cands.push({ t: "perp", d, p: f.toArray(), elem: e.id }); }
    }
  }
  if (os.int) for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {   // 交点（実際に交わるもの）
    const a = near[i].e, b = near[j].e; if (a.n1 === b.n1 || a.n1 === b.n2 || a.n2 === b.n1 || a.n2 === b.n2) continue;
    const c = closestSegSeg(nodeP(a.n1), nodeP(a.n2), nodeP(b.n1), nodeP(b.n2));
    if (!c || c.s < -1e-6 || c.s > 1 + 1e-6 || c.t < -1e-6 || c.t > 1 + 1e-6 || c.pa.distanceTo(c.pb) > tol3) continue;
    const s = scr(c.pa.toArray()); const d = Math.hypot(s[0] - mx, s[1] - my); if (d < AP) cands.push({ t: "int", d, p: c.pa.toArray() });
  }
  if (os.grid && g.on !== false && g.xs.length && g.ys.length) for (const u of g.xs) for (const v of g.ys) {
    const P = to3(g, u, v); const s = scr(P); const d = Math.hypot(s[0] - mx, s[1] - my); if (d < AP) cands.push({ t: "gline", d, p: P }); }
  if (os.near && near.length && near[0].d < AP - 2) {   // 近接: 部材の上でカーソルに一番近い点
    const e = near[0].e; const ray = cursorRay(mx, my); const p1 = nodeP(e.n1), p2 = nodeP(e.n2);
    const c = closestSegSeg(p1, p2, ray.origin, ray.origin.clone().add(ray.direction));
    if (c) { const s = Math.max(0, Math.min(1, c.s)); cands.push({ t: "near", d: near[0].d, p: p1.clone().lerp(p2, s).toArray(), elem: e.id }); }
  }
  const W = { end: 0, int: 1, mid: 2, perp: 3, gline: 4, near: 9 };
  if (cands.length && !CAD.ctrl) { cands.sort((x, y) => (x.d + W[x.t]) - (y.d + W[y.t])); return cands[0]; }
  // スナップなし: 鉛直（Ctrl）か作業面上（点グリッド）
  const [U, Vv, N] = planeAxes(g);
  if (CAD.ctrl && CAD.anchor) {
    const A = V(CAD.anchor); const ray = cursorRay(mx, my);
    const c = closestSegSeg(A, A.clone().add(N), ray.origin, ray.origin.clone().add(ray.direction));
    if (c) { let h = c.s; const st = (g.pon && g.pdx > 0) && os.grid ? g.pdx : 0; if (st) h = Math.round(h / st) * st;
      return { t: "elev", d: 0, p: A.clone().addScaledVector(N, h).toArray() }; }
  }
  const hit = rayPlane(mx, my, g); if (!hit) return null;
  let p = hit.clone();
  if ((CAD.shift || CAD.orthoOn) && CAD.anchor) {      // 直交: 直前の点から作業面の u・v（または垂直）方向に固定
    const A = V(CAD.anchor); const dv = p.clone().sub(A);
    const comps = [[U, dv.dot(U)], [Vv, dv.dot(Vv)]]; comps.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]));
    let L = comps[0][1]; const st = (g.pon && g.pdx > 0) && os.grid ? g.pdx : 0; if (st) L = Math.round(L / st) * st;
    p = A.clone().addScaledVector(comps[0][0], L);
    return { t: "ortho", d: 0, p: p.toArray() };
  }
  if (os.grid && g.pon && g.pdx > 0) { const [u, v] = uvOf(g, p); return { t: "grid", d: 0, p: to3(g, Math.round(u / g.pdx) * g.pdx, Math.round(v / (g.pdy || g.pdx)) * (g.pdy || g.pdx)) }; }
  return { t: "plane", d: 0, p: p.toArray() };
}

// ---- 表示（スナップの印・描きかけの線・説明） ----
function cadDraw() {
  let svg = $("cadSvg"); if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "cadSvg"; $("view").appendChild(svg); }
  if (!CAD.tool || !CAD.snap) { svg.innerHTML = ""; return; }
  projCache(); const s = CAD.snap; const [x, y] = scr(s.p); let h = "";
  const f = v => nf(Number(cL(v).toFixed(4)));
  if (CAD.anchor) { const [ax, ay] = scr(CAD.anchor); h += `<line class="rb" x1="${ax}" y1="${ay}" x2="${x}" y2="${y}"/><circle class="anc" cx="${ax}" cy="${ay}" r="4"/>`; }
  const glyph = { end: `<rect x="${x - 6}" y="${y - 6}" width="12" height="12"/>`, mid: `<path d="M${x} ${y - 7}L${x + 7} ${y + 5}H${x - 7}Z"/>`,
    int: `<path d="M${x - 6} ${y - 6}L${x + 6} ${y + 6}M${x + 6} ${y - 6}L${x - 6} ${y + 6}"/>`, perp: `<path d="M${x - 7} ${y + 6}H${x + 7}M${x} ${y + 6}V${y - 7}"/>`,
    near: `<path d="M${x} ${y - 7}L${x + 7} ${y}L${x} ${y + 7}L${x - 7} ${y}Z"/>`, gline: `<path d="M${x - 7} ${y}H${x + 7}M${x} ${y - 7}V${y + 7}"/>`,
    grid: `<circle cx="${x}" cy="${y}" r="4"/>`, plane: `<circle cx="${x}" cy="${y}" r="3"/>`, elev: `<path d="M${x} ${y - 9}V${y + 9}M${x - 4} ${y - 5}L${x} ${y - 9}L${x + 4} ${y - 5}"/>`,
    ortho: `<path d="M${x - 6} ${y}H${x + 6}M${x} ${y - 6}V${y + 6}"/>` }[s.t] || "";
  h += `<g class="g ${s.t}">${glyph}</g>`;
  let txt = `${SNAPNAME[s.t]}  ${s.p.map(f).join(", ")}`;
  if (CAD.anchor) { const L = Math.hypot(s.p[0] - CAD.anchor[0], s.p[1] - CAD.anchor[1], s.p[2] - CAD.anchor[2]); txt += `   長さ ${f(L)} ${uL()}`; }
  h += `<text x="${x + 12}" y="${y - 10}">${esc(txt)}</text>`;
  svg.innerHTML = h;
}
function cadPrompt() {
  const p = $("cmdPrompt"); if (!p) return;
  if (!CAD.tool) { $("cmdbar").classList.add("hidden"); return; }
  $("cmdbar").classList.remove("hidden");
  p.textContent = CAD.tool === "point" ? "節点の位置をクリック、または座標を入力" :
    (CAD.anchor ? "次の点（右クリック・Enter で区切る／Esc で終了）" : "要素の始点をクリック、または座標を入力");
}

// ---- 操作 ----
function cadStart(tool) {
  CAD.tool = tool; CAD.anchor = null; CAD.snap = null;
  pickMode = { cad: true, hint: "" };                // ウィンドウ選択を止める
  document.querySelectorAll("[data-cad]").forEach(b => b.classList.toggle("on", b.dataset.cad === tool));
  openDlg("cad"); cadPrompt(); drawExtras(); requestRender();
  status(tool === "point" ? "節点: クリックで配置（Esc で終了）" : "要素: クリックでつないで配置（Shift 直交／Ctrl 鉛直／右クリックで区切り／Esc で終了）");
}
function cadStop() {
  CAD.tool = null; CAD.anchor = null; CAD.snap = null; if (pickMode && pickMode.cad) pickMode = null;
  document.querySelectorAll("[data-cad]").forEach(b => b.classList.remove("on"));
  cadDraw(); cadPrompt(); drawExtras(); requestRender(); status("準備完了");
}
async function cadPlace(p) {
  if (CAD.tool === "point") { await cmd("node_add", { coords: [p], merge: true, split: true }); return; }
  if (!CAD.anchor) { CAD.anchor = p; cadPrompt(); cadDraw(); return; }
  if (Math.hypot(p[0] - CAD.anchor[0], p[1] - CAD.anchor[1], p[2] - CAD.anchor[2]) < 1e-6) return;
  const o = cadOpts();
  const ok = await cmd("elem_add", { type: o.type, mat: o.mat, sec: o.sec, angle: o.angle, coords: [[CAD.anchor, p]], split_nodes: true, split_cross: CAD.splitCross });
  if (ok) { CAD.anchor = p; cadPrompt(); }
}
function cadOpts() { return { type: (F("ctype") || {}).value || "BEAM", mat: +((F("cmat") || {}).value || firstKey(model.materials)),
  sec: +((F("csec") || {}).value || firstKey(model.sections)), angle: +(((F("cang") || {}).value) || 0) }; }
function cadTyped(text) {                            // コマンドラインの数値入力
  const g = wgrid(); const [U, Vv] = planeAxes(g); const t = text.trim().replace(/，/g, ",").replace(/＠/g, "@");
  if (!t) { CAD.anchor = null; cadPrompt(); return; }
  const nums = s => s.split(",").map(x => toL(parseFloat(x)));
  let p = null;
  if (t.startsWith("@")) {
    if (!CAD.anchor) throw new Error("相対座標は 2 点目から使えます");
    const A = V(CAD.anchor), b = t.slice(1);
    if (b.includes("<")) { const [L, ang] = b.split("<").map(parseFloat); const a = ang * Math.PI / 180;
      p = A.clone().addScaledVector(U, toL(L) * Math.cos(a)).addScaledVector(Vv, toL(L) * Math.sin(a)); }
    else { const n = nums(b); p = n.length >= 3 ? A.clone().add(new THREE.Vector3(n[0], n[1], n[2])) : A.clone().addScaledVector(U, n[0]).addScaledVector(Vv, n[1] || 0); }
  } else if (t.includes(",")) {
    const n = nums(t); p = n.length >= 3 ? new THREE.Vector3(n[0], n[1], n[2]) : V(to3(g, n[0], n[1] || 0));
  } else {
    const L = toL(parseFloat(t)); if (!isFinite(L)) throw new Error("入力が読めません");
    if (!CAD.anchor || !CAD.snap) throw new Error("長さだけの入力は 2 点目から（マウスで向きを示してから）");
    const A = V(CAD.anchor), d = V(CAD.snap.p).sub(A); if (d.length() < 1e-9) throw new Error("マウスで向きを示してください");
    p = A.clone().addScaledVector(d.normalize(), L);
  }
  if (p.toArray().some(v => !isFinite(v))) throw new Error("入力が読めません");
  CAD.snap = { t: "typed", d: 0, p: p.toArray() };
  return cadPlace(p.toArray());
}

DLG.cad = { title: "CAD モデリング", keep: true, build(b) {
  b.innerHTML = fs("ツール", `<div class="btnrow"><button id="f_tp" class="${CAD.tool === "point" ? "on" : ""}">節点（クリックで配置）</button><button id="f_tl" class="${CAD.tool === "line" ? "on" : ""}">要素（クリックでつなぐ）</button><button id="f_ts">終了（Esc）</button></div>`)
    + fs("要素の属性", fr("タイプ", selH("ctype", TYPES, "BEAM")) + fr("材料", selH("cmat", matOpts(), firstKey(model.materials)))
      + fr("断面", selH("csec", secOpts(), firstKey(model.sections))) + fr("β 角", inp("cang", 0, "度"))
      + chk("cx", "交差する部材を交点で分割", CAD.splitCross)
      + (Object.keys(model.sections || {}).length ? "" : `<div class="hint warn">断面がありません。<button id="f_gosec">断面を作る</button></div>`))
    + fs("作業面", `<div class="hint">${({ XY: "X-Y 平面 Z", XZ: "X-Z 平面 Y", YZ: "Y-Z 平面 X" })[wgrid().plane]} = ${nf(cL(wgrid().z))} ${uL()}　点グリッド ${nf(cL(wgrid().pdx))} ${uL()}</div><div class="btnrow"><button id="f_wp">作業面・グリッドを変える</button></div>`)
    + `<div class="hint"><b>操作</b><br>クリック: 配置（下のバーのスナップが効く）<br>Shift: 直交　Ctrl: 鉛直（柱）<br>キー入力: 長さ／x,y,z／@dx,dy,dz／@長さ&lt;角度<br>右クリック・Enter: 区切る　Esc: 終了<br>部材の途中に置くと、その部材を分割します。</div>`;
  F("tp").onclick = () => cadStart("point"); F("tl").onclick = () => cadStart("line"); F("ts").onclick = cadStop;
  F("cx").onchange = () => { CAD.splitCross = F("cx").checked; };
  F("wp").onclick = () => openDlg("grid"); if (F("gosec")) F("gosec").onclick = () => openDlg("section");
  return {};
} };

// ---- 画面への組み込み ----
window.addEventListener("load", () => {
  const view = $("view"), cv = renderer.domElement;
  view.insertAdjacentHTML("beforeend", `<div id="osnapbar">${Object.entries({ end: "端点", mid: "中点", int: "交点", perp: "垂直", near: "近接", grid: "グリッド" })
    .map(([k, t]) => `<label><input type="checkbox" data-os="${k}"${CAD.osnap[k] ? " checked" : ""}>${t}</label>`).join("")}<label><input type="checkbox" id="osOrtho">直交</label></div>
    <div id="cmdbar" class="hidden"><span id="cmdPrompt"></span><input id="cmdInput" placeholder="長さ ／ x,y,z ／ @dx,dy,dz ／ @長さ<角度"></div>`);
  document.querySelectorAll("[data-os]").forEach(c => c.onchange = () => { CAD.osnap[c.dataset.os] = c.checked; localStorage.setItem("fs_osnap", JSON.stringify(CAD.osnap)); });
  $("osOrtho").onchange = () => { CAD.orthoOn = $("osOrtho").checked; };
  let raf = 0;
  cv.addEventListener("pointermove", ev => { if (!CAD.tool) return; CAD.shift = ev.shiftKey; CAD.ctrl = ev.ctrlKey;
    const r = cv.getBoundingClientRect(); CAD.mouse = [ev.clientX - r.left, ev.clientY - r.top];
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; CAD.snap = cadSnap(CAD.mouse[0], CAD.mouse[1]); cadDraw(); }); });
  cv.addEventListener("click", ev => { if (!CAD.tool) return; ev.stopImmediatePropagation(); ev.preventDefault();
    if (typeof dragMoved === "function" && dragMoved(ev)) return;
    const r = cv.getBoundingClientRect(); CAD.shift = ev.shiftKey; CAD.ctrl = ev.ctrlKey;
    const s = cadSnap(ev.clientX - r.left, ev.clientY - r.top); if (s) { CAD.snap = s; cadPlace(s.p); } }, true);
  cv.addEventListener("contextmenu", ev => { if (!CAD.tool) return; ev.preventDefault(); ev.stopImmediatePropagation(); CAD.anchor = null; cadPrompt(); cadDraw(); }, true);
  cv.addEventListener("dblclick", ev => { if (!CAD.tool) return; ev.stopImmediatePropagation(); CAD.anchor = null; cadPrompt(); cadDraw(); }, true);
  document.addEventListener("keydown", ev => {
    if (!CAD.tool) return;
    if (ev.key === "Shift" || ev.key === "Control") { CAD.shift = ev.shiftKey; CAD.ctrl = ev.ctrlKey; if (CAD.mouse) { CAD.snap = cadSnap(...CAD.mouse); cadDraw(); } }
    const inCmd = ev.target === $("cmdInput");
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); if (inCmd && $("cmdInput").value) { $("cmdInput").value = ""; return; } $("cmdInput").blur(); cadStop(); return; }
    if (inCmd) {
      if (ev.key === "Enter") { ev.preventDefault(); const t = $("cmdInput").value; $("cmdInput").value = "";
        Promise.resolve().then(() => cadTyped(t)).catch(e => { msg("入力: " + esc(e.message), "e"); status(e.message); }); }
      return;
    }
    if (/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || ev.target.isContentEditable || ev.ctrlKey || ev.altKey) return;
    if (ev.key === "Enter") { ev.preventDefault(); CAD.anchor = null; cadPrompt(); cadDraw(); return; }
    if (/^[0-9@.\-<,]$/.test(ev.key)) { $("cmdInput").focus(); }      // 数字を打ち始めたらコマンドラインへ
  }, true);
  document.addEventListener("keyup", ev => { if (!CAD.tool) return; if (ev.key === "Shift" || ev.key === "Control") { CAD.shift = ev.shiftKey; CAD.ctrl = ev.ctrlKey; if (CAD.mouse) { CAD.snap = cadSnap(...CAD.mouse); cadDraw(); } } });
  // リボン（節点/要素 タブの先頭に CAD ツール）
  const gen = document.querySelector('.rpanel[data-r="nodeelem"] .rgroup');
  if (gen) gen.insertAdjacentHTML("beforebegin", `<div class="rgroup"><div class="ritems"><button class="rb" data-cad="point">${icon("node")}節点<br>（クリック）</button><button class="rb" data-cad="line">${icon("elem")}要素<br>（クリック）</button></div><div class="rlabel">CAD モデリング</div></div>`);
  document.querySelectorAll("[data-cad]").forEach(b => b.onclick = () => (CAD.tool === b.dataset.cad ? cadStop() : cadStart(b.dataset.cad)));
  // 視点が変わったらスナップ表示を描き直す
  const rr = requestRender; window.requestRender = requestRender = function () { rr(); if (CAD.tool && CAD.mouse) { _pc = null; requestAnimationFrame(cadDraw); } };  // eslint-disable-line no-func-assign
});
