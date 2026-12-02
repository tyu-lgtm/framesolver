/* Gen NX と同じ画面の動き（ribbon.js が作ったリボン・ツールバーの動作、ツリーメニュー、節点生成・要素生成の入力画面、
 * 隠線除去表示・要素縮小表示・透視図・アクティブ、直交の Z 方向）。最後に読み込む。
 * Gen NX の画面は 2026-12-01 にこのPCの Gen NX を撮って確かめた（gennx_ref/）。確かめられない所は docs/GenNX差分.md。
 */
"use strict";
const GXS = Object.assign({ hidden: false, shrink: false, persp: false, nodes: true }, JSON.parse(localStorage.getItem("fs_gxview") || "{}"));
const UZ = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--uz")) || 1;
const UZ_BASE = 0.8;                                   // 100% = 以前の 80%（ユーザーの指定）
function gxSetZoom(z) { z = Math.max(0.6, Math.min(2.5, +z || 1)); document.documentElement.style.setProperty("--uz", z * UZ_BASE); localStorage.setItem("fs_uizoom", z);
  const s = $("uiZoom"); if (s) { if (![...s.options].some(o => +o.value === z)) s.add(new Option(Math.round(z * 100) + "%", z)); s.value = String(z); }
  if (typeof applyLayout === "function") applyLayout(); if (typeof onResize === "function") onResize(); }
const saveGXS = () => localStorage.setItem("fs_gxview", JSON.stringify({ hidden: GXS.hidden, shrink: GXS.shrink, persp: GXS.persp, nodes: GXS.nodes }));

// ================= 自作の線画アイコン（ブラウザ版・Gen NX が無い PC） =================
const WIC = [["選択解除", "deselect"], ["解除", "deselect"], ["選択", "select"], ["節点荷重", "nload"], ["梁要素荷重", "bload"], ["梁風圧", "bload"], ["床荷重", "floor"], ["自重", "selfw"],
  ["質量", "mass"], ["荷重ケース", "case"], ["荷重組合せ", "case"], ["サマリー", "summary"], ["テーブル", "table"], ["交差", "intersect"], ["属性", "modify"], ["座標軸", "axes"],
  ["材料", "mat"], ["断面", "sec"], ["厚さ", "sec"], ["支持", "support"], ["バネ", "spring"], ["連結", "link"], ["リンク", "link"], ["結合", "release"], ["剛域", "release"],
  ["層", "story"], ["グループ", "group"], ["ウィザード", "wizard"], ["基本構造", "wizard"], ["骨組", "wizard"], ["解析実行", "anal"], ["固有", "eigen"], ["モード", "eigen"],
  ["情報", "info"], ["単位", "unit"], ["設定", "setting"], ["プレファレンス", "setting"], ["初期画面", "fit"], ["フィット", "fit"], ["視点", "iso"], ["アイソメ", "iso"],
  ["上部", "iso"], ["正面", "iso"], ["右側", "iso"], ["移動", "pan"], ["ズーム", "zoom"], ["回転", "rotate"], ["グリッド", "grid"], ["スナップ", "grid"], ["開く", "open"],
  ["読み込み", "open"], ["照会", "query"], ["API", "api"], ["接続", "api"], ["生成", "node"], ["節点", "node"], ["要素", "elem"], ["梁", "elem"], ["柱", "elem"],
  ["コピー", "copy"], ["押し出し", "extrude"], ["分割", "divide"], ["マージ", "merge"], ["削除", "del"], ["ミラー", "mirror"], ["番号", "renum"], ["反力", "support"],
  ["変形", "eigen"], ["変位", "eigen"], ["断面力", "bload"], ["応力", "bload"], ["保存", "open"], ["新規", "info"], ["元に戻す", "rotate"], ["やり直し", "rotate"]];
function gxDrawIcons() {
  document.querySelectorAll(".gi.wic:not(.done)").forEach(sp => {
    const l = sp.dataset.l || ""; const hit = WIC.find(([k]) => l.includes(k));
    sp.innerHTML = hit && typeof icon === "function" ? icon(hit[1]) : `<span class="wl">${esc(l.replace(/[（(].*$/, "").slice(0, 2) || "・")}</span>`;
    sp.classList.add("done"); });
}
window.gxDrawIcons = gxDrawIcons;

// ================= 結果の表示（Gen NX と同じく 1 種類ずつ: 反力・変形・断面力・応力度・モード） =================
let RV = "none"; const RVLAST = { force: "My", stress: "sigma", disp: "DZ" };
function gxRV(kind, draw = true) {
  const set = (id, v) => { const e = $(id); if (!e) return; if (e.type === "checkbox") e.checked = v; else e.value = v; };
  const dc = $("diagComp").value;
  if (RV === "force" && dc && !["sigma", "tau"].includes(dc)) RVLAST.force = dc;
  if (RV === "stress" && ["sigma", "tau"].includes(dc)) RVLAST.stress = dc;
  if (RV === "deform" && $("dispComp").value) RVLAST.disp = $("dispComp").value;
  RV = kind;
  set("chkReactions", kind === "react");
  set("chkDeformed", kind === "deform" || kind === "contour" || kind === "mode");
  set("chkDispVal", kind === "deform");
  if (kind === "deform") set("dispComp", RVLAST.disp);
  if (kind === "contour" && !$("dispComp").value) set("dispComp", "D");
  set("diagComp", kind === "force" ? RVLAST.force : kind === "stress" ? RVLAST.stress : "");
  if (kind === "force" || kind === "stress") set("chkDiagVal", true);
  if (draw && model) drawAll();
}

// ================= リボン・ツールバーの動作 =================
function gxCloseDD() { document.querySelectorAll(".gdd.open, .gfmenu.open").forEach(d => d.classList.remove("open")); document.querySelectorAll(".gb.open").forEach(b => b.classList.remove("open")); }
function gxNA(label) { msg(`「${esc(label)}」はまだありません（Gen NX との違いは docs/GenNX差分.md に記録）。`, "w"); status(`「${label}」は未対応`); }
function gxRun(a, label) {
  if (!a || a === "g") return;
  if (a === "na" || a === "dd") return gxNA(label);
  const [k, v] = a.split(/:(.*)/);
  if (k === "dlg") { if (DLG[v]) openDlg(v); else gxNA(label); return; }
  if (k === "v") return setView(v);
  if (k === "sm") return setSelMode(v);
  if (k === "cm") return setCamMode(v);
  if (k === "tbl") { if (LAY.bhide || LAY.bh < 250) { LAY.bhide = false; LAY.bh = Math.max(LAY.bh, Math.round($("center").clientHeight * 0.45)); applyLayout(); } return showTab(v); }
  if (k === "click") { const b = $(v); if (b) b.click(); return; }
  if (k === "tgl") { const c = $(v); if (!c) return; c.checked = !c.checked; c.onchange && c.onchange(); gxSyncState(); return; }
  if (k === "fn") { const f = GXFN[v]; if (f) f(label); else gxNA(label); }
}
const GXFN = {
  noop() { },
  redraw() { drawAll(); },
  prevView() { const p = GXFN._prev; if (!p) return; camera.position.copy(p[0]); controls.target.copy(p[1]); controls.update(); },
  panL() { controls.pan(60, 0); }, panR() { controls.pan(-60, 0); }, panU() { controls.pan(0, 60); }, panD() { controls.pan(0, -60); },
  zoomIn() { controls.zoom(1 / 1.25); }, zoomOut() { controls.zoom(1.25); },
  rotL() { controls.rotate(-40, 0); }, rotR() { controls.rotate(40, 0); }, rotU() { controls.rotate(0, -40); }, rotD() { controls.rotate(0, 40); },
  capture() { renderer.render(scene, camera); const a = document.createElement("a"); a.href = renderer.domElement.toDataURL("image/png"); a.download = (model.name || "model") + ".png"; a.click(); },
  fullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => gxNA("全体画面")); },
  gcs() { status("GCS（全体座標系）で表示しています"); },
  save() { quickSave(); }, undo() { $("qUndo").click(); }, redo() { $("qRedo").click(); },
  toggleWork() { showLeft($("dlg").classList.contains("hidden") ? (curKey ? "dlg" : "tree") : "tree"); },
  preMode() { status("モデル作成モード"); }, postMode() { if (!model.analyzed) msg("解析結果がありません。解析実行（F5）してください。", "w"); },
  tglHidden() { GXS.hidden = !GXS.hidden; saveGXS(); drawAll(); gxSyncState(); },
  tglShrink() { GXS.shrink = !GXS.shrink; saveGXS(); drawAll(); gxSyncState(); },
  tglPersp() { GXS.persp = !GXS.persp; saveGXS(); gxApplyPersp(true); gxSyncState(); },
  tglNodes() { GXS.nodes = !GXS.nodes; saveGXS(); drawAll(); gxSyncState(); },
  tglTreeL() { LAY.lhide = !LAY.lhide; applyLayout(); gxSyncState(); },
  tglTreeR() { LAY.rhide = !LAY.rhide; applyLayout(); gxBuildRight(); gxSyncState(); },
  tglMsgWin() { LAY.bhide = !LAY.bhide; applyLayout(); gxSyncState(); },
  tglPGrid() { gxGrid({ pon: !wgrid().pon }); }, tglLGrid() { gxGrid({ on: wgrid().on === false }); },
  snapGrid() { gxSnap("grid"); }, snapLine() { gxSnap("grid"); }, snapNode() { gxSnap("end"); }, snapElem() { gxSnap("mid", "int", "perp", "near"); },
  snapAll() { for (const k in CAD.osnap) CAD.osnap[k] = true; gxSnapSave(); }, snapNone() { for (const k in CAD.osnap) CAD.osnap[k] = false; gxSnapSave(); },
  actOn() { gxAct("on"); }, actOff() { gxAct("off"); }, actAll() { gxAct("all"); }, actInv() { gxAct("inv"); }, actPrev() { gxAct("prev"); }, actAttr() { openDlg("selAttr"); msg("属性別に選んでから「アクティブ」を押してください。"); },
  queryNode() { setSelMode("single"); GXQ = true; status("節点照会: 節点をクリックするとメッセージウィンドウに出ます（Esc で終了）"); },
  queryElem() { setSelMode("single"); GXQ = true; status("要素照会: 要素をクリックするとメッセージウィンドウに出ます（Esc で終了）"); },
};
async function gxGrid(patch) { const g = wgrid(); await cmd("grid_set", Object.assign({ plane: g.plane, z: g.z, pon: g.pon, pdx: g.pdx, pdy: g.pdy, xs: g.xs, ys: g.ys, on: g.on !== false }, patch)); gxSyncState(); }
function gxSnap(...ks) { const on = !ks.every(k => CAD.osnap[k]); ks.forEach(k => CAD.osnap[k] = on); gxSnapSave(); }
function gxSnapSave() { localStorage.setItem("fs_osnap", JSON.stringify(CAD.osnap)); document.querySelectorAll("[data-os]").forEach(c => c.checked = !!CAD.osnap[c.dataset.os]); gxSyncState(); }
function gxSyncState() {
  const g = model ? wgrid() : {};
  const st = { hidden: GXS.hidden, shrink: GXS.shrink, persp: GXS.persp, nodes: GXS.nodes, nid: $("chkNodeIds").checked, eid: $("chkElemIds").checked, axes: $("chkAxes").checked,
    tml: !LAY.lhide, tmr: !LAY.rhide, msgw: !LAY.bhide, pgrid: !!g.pon, lgrid: g.on !== false && (g.xs || []).length > 0, sgrid: CAD.osnap.grid, sline: CAD.osnap.grid, snode: CAD.osnap.end, selem: CAD.osnap.mid };
  document.querySelectorAll("[data-st]").forEach(b => b.classList.toggle("on", !!st[b.dataset.st]));
}

// ================= アクティブ（表示する範囲を絞る） =================
let ACT = null; const actHist = [];
function gxAct(op) {
  const allN = Object.keys(model.nodes).map(Number), allE = model.elements.map(e => e.id);
  const cur = ACT || { nodes: new Set(allN), elems: new Set(allE) };
  actHist.push(ACT); if (actHist.length > 20) actHist.shift();
  if (op === "all") ACT = null;
  else if (op === "prev") { actHist.pop(); ACT = actHist.pop() || null; }
  else if (op === "inv") ACT = { nodes: new Set(allN.filter(k => !cur.nodes.has(k))), elems: new Set(allE.filter(k => !cur.elems.has(k))) };
  else {
    if (!sel.nodes.size && !sel.elems.size) { msg("先に節点・要素を選択してください。", "w"); actHist.pop(); return; }
    const sn = new Set(sel.nodes), se = new Set(sel.elems);
    for (const e of model.elements) if (se.has(e.id)) { sn.add(e.n1); sn.add(e.n2); }
    if (op === "on") ACT = { nodes: sn, elems: se };
    else ACT = { nodes: new Set([...cur.nodes].filter(k => !sn.has(k) || model.elements.some(e => cur.elems.has(e.id) && !se.has(e.id) && (e.n1 === k || e.n2 === k)))), elems: new Set([...cur.elems].filter(k => !se.has(k))) };
    clearSel();
  }
  drawAll(); status(ACT ? `アクティブ: 節点 ${ACT.nodes.size}, 要素 ${ACT.elems.size}` : "すべてアクティブ");
}
// 描画・選択では、非アクティブの節点・要素を一時的に外す
function gxWithActive(fn) {
  if (!ACT || !model) return fn();
  const nodes = model.nodes, elems = model.elements; const nn = {};
  for (const k in nodes) if (ACT.nodes.has(+k)) nn[k] = nodes[k];
  model.nodes = nn; model.elements = elems.filter(e => ACT.elems.has(e.id));
  try { return fn(); } finally { model.nodes = nodes; model.elements = elems; }
}

// ================= 隠線除去表示（断面形状の立体）・要素縮小表示・透視図 =================
function gxProfile(shape) {                    // 断面の形（局所 y = 横, z = 縦, 図心まわり）→ THREE.Shape
  if (!shape) return null;
  const [s, d] = shape; const S = new THREE.Shape(); const poly = (pts, path) => { path.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) path.lineTo(p[0], p[1]); path.closePath(); };
  const rect = (b, h, path) => poly([[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, h / 2], [-b / 2, h / 2]], path);
  const circ = (r, path, cw) => path.absarc(0, 0, r, 0, Math.PI * 2, !!cw);
  if (s === "H") { const [H, B, tw, tf, B2 = B, tf2 = tf] = d; const hb = H / 2;
    poly([[-B2 / 2, -hb], [B2 / 2, -hb], [B2 / 2, -hb + tf2], [tw / 2, -hb + tf2], [tw / 2, hb - tf], [B / 2, hb - tf], [B / 2, hb], [-B / 2, hb], [-B / 2, hb - tf], [-tw / 2, hb - tf], [-tw / 2, -hb + tf2], [-B2 / 2, -hb + tf2]], S); return S; }
  if (s === "B") { const [H, B, tw, tf = tw] = d; rect(B, H, S); const h = new THREE.Path(); rect(B - 2 * tw, H - 2 * tf, h); S.holes.push(h); return S; }
  if (s === "P") { const [D, t] = d; circ(D / 2, S); const h = new THREE.Path(); circ(D / 2 - t, h, true); S.holes.push(h); return S; }
  if (s === "SR") { circ(d[0] / 2, S); return S; }
  if (s === "SB") { rect(d[1], d[0], S); return S; }
  if (s === "T") { const [H, B, tw, tf] = d; const zc = H / 2; poly([[-tw / 2, -zc], [tw / 2, -zc], [tw / 2, zc - tf], [B / 2, zc - tf], [B / 2, zc], [-B / 2, zc], [-B / 2, zc - tf], [-tw / 2, zc - tf]], S); return S; }
  if (s === "C" || s === "CC") { const [H, B, tw, tf = tw] = d; const hb = H / 2, b = B / 2;
    poly([[-b, -hb], [b, -hb], [b, -hb + tf], [-b + tw, -hb + tf], [-b + tw, hb - tf], [b, hb - tf], [b, hb], [-b, hb]], S); return S; }
  if (s === "L") { const [H, B, tw, tf = tw] = d; poly([[-B / 2, -H / 2], [B / 2, -H / 2], [B / 2, -H / 2 + tf], [-B / 2 + tw, -H / 2 + tf], [-B / 2 + tw, H / 2], [-B / 2, H / 2]], S); return S; }
  return null;
}
const _profCache = {};
function gxSolids() {
  const pos = [], nor = [], col = [];
  const hasSel = typeof sel !== "undefined"; const cBeam = new THREE.Color(0xb9c7dc), cTruss = new THREE.Color(0xd8c3a0), cSel = new THREE.Color(0xff1f3d);
  const m4 = new THREE.Matrix4(), nm = new THREE.Matrix3(), tmp = new THREE.Vector3();
  for (const e of model.elements) {
    const sec = model.sections[String(e.sec)]; if (!sec || !sec.shape) continue;
    const key = JSON.stringify(sec.shape); let geo = _profCache[key];
    if (geo === undefined) { const sh = gxProfile(sec.shape); geo = sh ? new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false, curveSegments: 16 }).toNonIndexed() : null; if (geo) geo.computeVertexNormals(); _profCache[key] = geo; }
    if (!geo) continue;
    const p1 = nodeP(e.n1), p2 = nodeP(e.n2); let L = p1.distanceTo(p2); if (L < 1e-9) continue;
    const ax = localAxes(p1, p2, e.angle || 0); let o = p1.clone();
    if (GXS.shrink) { o = p1.clone().addScaledVector(ax.x, L * 0.1); L *= 0.8; }
    m4.makeBasis(ax.y, ax.z, ax.x.clone().multiplyScalar(L)).setPosition(o); nm.getNormalMatrix(m4);
    const c = hasSel && sel.elems.has(e.id) ? cSel : (e.type === "BEAM" ? cBeam : cTruss);
    const P = geo.attributes.position.array, N = geo.attributes.normal.array;
    for (let i = 0; i < P.length; i += 3) {
      tmp.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m4); pos.push(tmp.x, tmp.y, tmp.z);
      tmp.set(N[i], N[i + 1], N[i + 2]).applyMatrix3(nm).normalize(); nor.push(tmp.x, tmp.y, tmp.z); col.push(c.r, c.g, c.b);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  const grp = new THREE.Group(); grp.add(mesh);
  grp.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), new THREE.LineBasicMaterial({ color: 0x3b4a5e, transparent: true, opacity: 0.55 })));
  return grp;
}
let _light = null;
function gxLights() { if (_light) return; _light = new THREE.DirectionalLight(0xffffff, 0.75); camera.add(_light); _light.position.set(0.3, 0.6, 1); scene.add(camera);
  scene.children.filter(o => o.isAmbientLight).forEach(a => a.intensity = 0.62); }
// 透視図を切ると平行投影（Gen NX の既定）。画角を小さくして遠くから見る（見える大きさは同じに保つ）
const FOV_PERSP = 35, FOV_PARA = 1.2;
function gxApplyPersp(keepSize) {
  const want = GXS.persp ? FOV_PERSP : FOV_PARA; if (Math.abs(camera.fov - want) < 1e-9) return;
  const k = Math.tan(camera.fov * Math.PI / 360) / Math.tan(want * Math.PI / 360);
  if (keepSize) { const off = camera.position.clone().sub(controls.target).multiplyScalar(k); camera.position.copy(controls.target).add(off); }
  camera.fov = want; gxClip(); camera.updateProjectionMatrix(); requestRender();
}
function gxClip() { const d = camera.position.distanceTo(controls.target); const s = model ? span() : 1e4; camera.near = Math.max(d - s * 5, d * 0.01, 1); camera.far = d + s * 50; camera.updateProjectionMatrix(); }

// ================= Gen NX と同じツリーメニュー（左） =================
const CMD_CAT = {
  節点: [["nodeAdd", "節点生成"], ["nodeDel", "節点削除"], ["nodeMove", "節点コピー/移動"], ["nodeRot", "節点回転"], ["nodeMir", "節点ミラー"], ["nodeDiv", "節点分割"], ["nodeMerge", "節点マージ"], ["renumber", "番号の整列"]],
  要素: [["elemAdd", "要素生成"], ["elemDel", "要素削除"], ["elemMove", "要素コピー/移動"], ["extrude", "押し出し"], ["elemRot", "要素回転"], ["elemMir", "要素ミラー"], ["divide", "要素分割"], ["elemMerge", "要素マージ"], ["intersect", "交差点で要素分割"], ["elemMod", "要素属性変更"]],
  境界: [["support", "支持条件"], ["spring", "節点バネ支持"], ["release", "梁要素の端部結合条件"], ["offset", "梁要素の端部剛域設定"], ["rigid", "剛体連結"]],
  質量: [["nodalMass", "節点質量"], ["loadMass", "荷重を質量に変換"]],
  荷重: [["selfweight", "自重"], ["nodalLoad", "節点荷重"], ["beamLoad", "梁要素荷重"], ["floorLoad", "床荷重の指定"]],
};
const catOf = k => Object.keys(CMD_CAT).find(c => CMD_CAT[c].some(x => x[0] === k));
let gxLeftW = "tree";
function gxBuildLeft() {
  const lt = document.querySelector("#left .ltabs");
  lt.outerHTML = `<div class="tmTitle">ツリーメニュー<span class="tmPin" title="固定">⊥</span></div>
    <div class="tmTabs"><button class="sel" data-tm="tree">ツリーメニュー</button><button data-tm="task">タスクペイン</button></div>
    <div class="tmSub" id="tmSub"></div>`;
  document.querySelectorAll("[data-tm]").forEach(b => b.onclick = () => { if (b.dataset.tm === "task") return gxNA("タスクペイン"); });
  $("dlgTitle").outerHTML = `<div id="dlgCmd" class="dlgCmd"><select id="cmdSel"></select><button class="dots" title="">…</button><span id="dlgTitle" hidden></span></div>`;
  $("cmdSel").onchange = () => openDlg($("cmdSel").value);
  // 閉じる（左）・適用（右）の並び
  const bt = $("dlgBtns"); bt.appendChild($("dlgApply")); bt.insertBefore($("dlgClose"), bt.firstChild);
  gxSub(null);
}
function gxSub(key) {                         // 2 段目のタブ: 通常は メニュー/テーブル/グループ/作業/報告書、コマンド中は 節点/要素/境界/質量/荷重
  const s = $("tmSub"); const cat = key && catOf(key);
  if (key && cat) {
    s.innerHTML = Object.keys(CMD_CAT).map(c => `<button class="${c === cat ? "sel" : ""}" data-cat="${c}">${c}</button>`).join("");
    s.querySelectorAll("[data-cat]").forEach(b => b.onclick = () => openDlg(CMD_CAT[b.dataset.cat][0][0]));
    $("cmdSel").innerHTML = CMD_CAT[cat].map(([k, t]) => `<option value="${k}"${k === key ? " selected" : ""}>${t}</option>`).join("");
  } else if (key) {
    s.innerHTML = `<button class="sel">${esc(DLG[key].title)}</button>`;
    $("cmdSel").innerHTML = `<option>${esc(DLG[key].title)}</option>`;
  } else {
    const w = gxLeftW === "dlg" ? "tree" : gxLeftW;
    s.innerHTML = [["menu", "メニュー"], ["tables", "テーブル"], ["groups", "グループ"], ["tree", "作業"], ["report", "報告書"]].map(([k, t]) => `<button class="${k === w ? "sel" : ""}" data-l2="${k}">${t}</button>`).join("");
    s.querySelectorAll("[data-l2]").forEach(b => b.onclick = () => { if (b.dataset.l2 === "report") return gxNA("報告書"); showLeft(b.dataset.l2); gxSub(null); });
  }
}

let GXQ = false, RTAB = localStorage.getItem("fs_rtab") || "tree";
function gxBuildRightShell() {
  const r = $("right"); const keep = document.createElement("div"); keep.style.display = "none"; keep.id = "rightLegacy";
  while (r.firstChild) keep.appendChild(r.firstChild);
  document.body.appendChild(keep);                     // プロパティ・モデル情報は使わない（id は残す）
  r.innerHTML = `<div class="tmTitle">ツリーメニュー 2<span class="tmPin" title="隠す" id="rClose">×</span></div>
    <div class="tmSub" id="rSub">${[["menu", "メニュー"], ["tables", "テーブル"], ["groups", "グループ"], ["tree", "作業"]].map(([k, t]) => `<button data-rt="${k}">${t}</button>`).join("")}</div>
    <div id="rTree" class="rtree"></div>`;
  r.querySelectorAll("[data-rt]").forEach(b => b.onclick = () => { RTAB = b.dataset.rt; localStorage.setItem("fs_rtab", RTAB); gxBuildRight(); });
  $("rClose").onclick = () => GXFN.tglTreeR();
  $("rTree").onclick = e => { const n = e.target.closest(".tnode"); if (!n) return;
    const src = { menu: "menuTree", tables: "tableTree", groups: "groupTree", tree: "tree" }[RTAB];
    const left = $(src).querySelectorAll(".tnode")[+n.dataset.ri]; if (left) left.click(); };
}
function gxBuildRight() {
  if (!$("rTree") || LAY.rhide || !model) return;
  document.querySelectorAll("#rSub [data-rt]").forEach(b => b.classList.toggle("sel", b.dataset.rt === RTAB));
  if (RTAB === "tree") buildTree(); else buildSideTrees();
  const src = $({ menu: "menuTree", tables: "tableTree", groups: "groupTree", tree: "tree" }[RTAB]);
  $("rTree").innerHTML = src.innerHTML;
  $("rTree").querySelectorAll(".tnode").forEach((n, i) => n.dataset.ri = i);
}

// ================= 節点生成・要素生成（Gen NX と同じ入力画面。クリック配置＝CAD を内蔵） =================
const ETYPES = [["BEAM", "一般梁/テーパー断面梁要素"], ["TRUSS", "トラス要素"], ["TENSTR", "引張専用要素"], ["COMPTR", "圧縮専用要素"],
  ["PLATE", "板要素"], ["PSTRS", "平面応力要素"], ["PSTRN", "平面ひずみ要素"], ["AXISYM", "軸対称要素"], ["SOLID", "ソリッド要素"], ["WALL", "壁要素"]];
const nextId = o => { const ks = Object.keys(o || {}).map(Number); return ks.length ? Math.max(...ks) + 1 : 1; };
const gfs = (lg, inner) => `<fieldset class="gfs"><legend>${lg}</legend>${inner}</fieldset>`;
const dots = id => `<button class="dots" id="f_${id}" type="button">…</button>`;
function elemFig(t) {                         // 要素タイプの図（自作。Gen NX の図と同じ内容: 局所軸 x, y, z、N1, N2、Ref.）
  const beam = t === "BEAM";
  return `<svg viewBox="0 0 300 200" class="efig"><rect x="1" y="1" width="298" height="198" rx="4" fill="#fff" stroke="#d7dbe0"/>
    ${beam ? `<path d="M90 160 L90 60 Q120 50 150 62 T210 58 L220 120 Z" fill="none" stroke="#9aa3ad" stroke-dasharray="3 3"/>` : ""}
    <path d="M90 160 L220 120" stroke="#333" stroke-width="1.6"/><path d="M220 120 L268 104" stroke="#333"/><path d="M266 98 L272 103 L264 107" fill="#333"/>
    <text x="272" y="100" font-size="12">x</text><path d="M90 160 L90 50" stroke="#333"/><path d="M86 56 L90 46 L94 56" fill="#333"/><text x="84" y="42" font-size="12">z</text>
    <path d="M90 160 L44 140" stroke="#333"/><path d="M48 134 L40 138 L50 144" fill="#333"/><text x="30" y="136" font-size="12">y</text>
    ${beam ? `<circle cx="150" cy="80" r="5" fill="#f5b400"/><text x="156" y="66" font-size="11">Ref.</text>` : ""}
    <circle cx="90" cy="160" r="9" fill="#f5b400"/><circle cx="220" cy="120" r="9" fill="#f5b400"/><text x="80" y="188" font-size="12" fill="#c08000">N1</text><text x="212" y="148" font-size="12" fill="#c08000">N2</text></svg>`;
}
function gxNodeAddBuild(b) {
  const L = uL();
  b.innerHTML = `<div class="grow2"><label>開始節点番号　:</label><input id="f_nstart" class="ro" value="${nextId(model.nodes)}">${dots("nsd")}</div>`
    + gfs("座標 (x,y,z)", `<div class="grow2"><input id="f_xyz" class="wide" value="0, 0, 0"><span class="u">${L}</span></div>`)
    + gfs("コピー", `<div class="grow2"><label>回数 :</label><input id="f_n" type="number" min="0" value="0" class="spin"></div><div class="glab">距離 (dx,dy,dz) :</div><div class="grow2"><input id="f_dxyz" class="wide" value="0, 0, 0"><span class="u">${L}</span></div>`)
    + `<div class="grow2 chkrow">${chk("merge", "重複節点のマージ", true)}${dots("mgd")}</div><div class="grow2 chkrow">${chk("split", "交差点で要素分割", true)}${dots("spd")}</div>`
    + `<div class="ghint">モデル上をクリックしても節点を打てます（左下のスナップが効く）。座標の入力: ${L}</div>`;
  const xyz = t => { const a = String(t).split(/[,\s]+/).filter(Boolean).map(Number); if (a.length !== 3 || a.some(v => !isFinite(v))) throw new Error("座標は x, y, z の 3 つ"); return a.map(toL); };
  setTimeout(() => { F("xyz").focus(); F("xyz").select(); }, 0);
  cadBegin("point");
  return { apply: wrap(async () => { const d = xyz(val("dxyz"));
    await cmd("node_add", { coords: [xyz(val("xyz"))], merge: F("merge").checked, split: F("split").checked, copy: { n: num("n"), dx: d[0], dy: d[1], dz: d[2] } });
    F("nstart").value = nextId(model.nodes); }) };
}
function gxElemAddBuild(b) {
  const L = uL(); const m0 = firstKey(model.materials), s0 = firstKey(model.sections);
  const opts = (o, v) => Object.entries(o || {}).map(([k, x]) => `<option value="${k}"${String(k) === String(v) ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  b.innerHTML = gfs("開始番号", `<div class="grow2"><label>節点番号 :</label><input id="f_nstart" class="ro" value="${nextId(model.nodes)}">${dots("nsd")}</div>`
      + `<div class="grow2"><label>要素番号 :</label><input id="f_estart" class="ro" value="${nextId(Object.fromEntries(model.elements.map(e => [e.id, 1])))}">${dots("esd")}</div>`)
    + gfs("要素タイプ", `<select id="f_ctype" class="wide">${ETYPES.map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select><div id="f_fig">${elemFig("BEAM")}</div>`)
    + gfs("材料", `<div class="grow3"><span>番号</span><span>名称</span></div><div class="grow3"><input id="f_cmatn" class="num" value="${m0}"><select id="f_cmat">${opts(model.materials, m0)}</select>${dots("matd")}</div>`)
    + gfs("断面", `<div class="grow3"><span>番号</span><span>名称</span></div><div class="grow3"><input id="f_csecn" class="num" value="${s0}"><select id="f_csec">${opts(model.sections, s0)}</select>${dots("secd")}</div>`)
    + gfs("断面の向き", `<div class="grow2">${radios("ori", [["beta", "β-角度"], ["ref", "参照点"], ["vec", "参照ベクトル"]], "beta")}</div><div class="grow2"><input id="f_cang" class="wide" value="0"><span class="u">[deg]</span></div>`)
    + `<div class="grow2 chkrow">${chk("ortho", "直交", !!CAD.orthoOn)}</div>`
    + gfs("交差分割", `<div class="grow2">${chk("isn", "節点", true)}${chk("ise", "要素", CAD.splitCross)}</div>`)
    + gfs("構成節点", `<div class="grow2"><select id="f_cmode"><option value="xyz">x,y,z</option><option value="node">節点番号</option></select><input id="f_conn" class="wide" placeholder="例 0,0,0（Enter で 1 点）"><button class="en" id="f_en" type="button">En</button></div>`)
    + `<div class="ghint">モデル上でクリックしていくと連続して作れます（Shift: 直交 X/Y/Z、Ctrl: 鉛直、右クリック・Enter: 区切る、Esc: 終了）。数字を打つと左下のコマンドラインに入ります。</div>`
    + (Object.keys(model.sections || {}).length ? "" : `<div class="ghint warn">断面がありません。材料/断面 → 断面 で作ってください。</div>`);
  const sync = (n, s) => { F(n).onchange = () => { F(s).value = F(n).value; }; F(s).onchange = () => { F(n).value = F(s).value; }; };
  sync("cmatn", "cmat"); sync("csecn", "csec");
  F("matd").onclick = () => openDlg("material"); F("secd").onclick = () => openDlg("section");
  F("ctype").onchange = () => { F("fig").innerHTML = elemFig(val("ctype")); if (!["BEAM", "TRUSS", "TENSTR", "COMPTR"].includes(val("ctype"))) msg(`「${esc(F("ctype").selectedOptions[0].textContent)}」はまだ作れません（線要素だけ）。`, "w"); };
  document.querySelectorAll("input[name=f_ori]").forEach(r => r.onchange = () => { if (radioVal("ori") !== "beta") { msg("断面の向きの「参照点」「参照ベクトル」はまだありません。β-角度で入れてください。", "w"); document.querySelector("input[name=f_ori][value=beta]").checked = true; } });
  F("ortho").onchange = () => { CAD.orthoOn = F("ortho").checked; const o = $("osOrtho"); if (o) o.checked = CAD.orthoOn; };
  F("ise").onchange = () => { CAD.splitCross = F("ise").checked; };
  const conn = async () => {
    const t = val("conn").trim(); if (!t) return; F("conn").value = "";
    if (val("cmode") === "node") { const ids = parseIds(t.replace(/,/g, " ")); if (ids.length < 2) throw new Error("節点番号を 2 つ以上（例 1, 2）");
      for (let i = 0; i + 1 < ids.length; i++) await cmd("elem_add", Object.assign(gxEOpts(), { pairs: [[ids[i], ids[i + 1]]] })); return; }
    await cadTyped(t);
  };
  F("en").onclick = () => conn().catch(e => { msg("入力: " + esc(e.message), "e"); });
  F("conn").onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); F("en").click(); } };
  cadBegin("line");
  return { apply: wrap(conn) };
}
function gxEOpts() { const t = val("ctype") || "BEAM"; if (!["BEAM", "TRUSS", "TENSTR", "COMPTR"].includes(t)) throw new Error("この要素タイプはまだ作れません（線要素だけ）");
  return { type: t, mat: +val("cmat"), sec: +val("csec"), angle: num("cang"), split_nodes: F("isn") ? F("isn").checked : true, split_cross: F("ise") ? F("ise").checked : CAD.splitCross,
    nstart: val("nstart") || undefined, estart: val("estart") || undefined }; }
// CAD ツールを入力画面から始める（cad.js の cadStart は CAD モデリング画面を開くので使わない）
function cadBegin(tool) { CAD.tool = tool; CAD.anchor = null; CAD.snap = null; pickMode = { cad: true, hint: "" }; cadPrompt(); drawExtras(); requestRender(); }

// ================= 結果の表示（Gen NX: 結果 > 反力・変形・断面力・応力度 の入力画面） =================
const lcSel = () => `<select id="f_lc" class="wide">${[...$("lcSelect").options].map(o => `<option value="${esc(o.value)}"${o.value === $("lcSelect").value ? " selected" : ""}>${esc(o.textContent)}</option>`).join("")}</select>`;
const legacyOpts = id => [...$(id).options].map(o => [o.value, o.textContent]);
function setLegacy(id, v) { const e = $(id); if (!e) return; if (e.type === "checkbox") e.checked = v; else e.value = v; (e.onchange || e.oninput || (() => { }))(); }
async function applyLc() { if (val("lc") !== $("lcSelect").value) { $("lcSelect").value = val("lc"); $("lcSelect").onchange(); } if (!model.analyzed) msg("解析結果がありません。解析実行（F5）してください。", "w"); }
Object.assign(DLG, {
  projStatus: { title: "プロジェクト入力状況", build(b) {
    const L = model.loads || { cases: {} };
    b.innerHTML = gfs("モデル", `<table class="gst">${[["節点", Object.keys(model.nodes).length], ["要素", model.elements.length], ["材料", Object.keys(model.materials || {}).length], ["断面", Object.keys(model.sections || {}).length],
      ["支持条件", Object.keys(model.supports || {}).length], ["層", (model.stories || []).length], ["荷重ケース", Object.keys(L.cases || {}).length], ["荷重組合せ", Object.keys(model.combos || {}).length]].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`);
    return {}; } },
  display: { title: "ディスプレイ", build(b) {
    b.innerHTML = gfs("節点・要素", chk("d_nid", "節点番号", $("chkNodeIds").checked) + chk("d_eid", "要素番号", $("chkElemIds").checked) + chk("d_sec", "断面名", $("chkSecName").checked) + chk("d_nodes", "節点表示", GXS.nodes))
      + gfs("境界条件・荷重", chk("d_bnd", "境界条件", $("chkBndr").checked) + chk("d_ax", "要素座標軸", $("chkAxes").checked) + chk("d_ld", "荷重", $("chkLoads").checked) + chk("d_lv", "荷重値", $("chkLoadVal").checked))
      + gfs("表示する荷重", lcSel())
      + gfs("描画", chk("d_hid", "隠線除去表示", GXS.hidden) + chk("d_shr", "要素縮小表示", GXS.shrink) + chk("d_per", "透視図", GXS.persp) + chk("d_frc", "軸力で色分け", $("chkForce").checked));
    return { apply: async () => { setLegacy("chkNodeIds", F("d_nid").checked); setLegacy("chkElemIds", F("d_eid").checked); setLegacy("chkSecName", F("d_sec").checked);
      setLegacy("chkBndr", F("d_bnd").checked); setLegacy("chkAxes", F("d_ax").checked); setLegacy("chkLoads", F("d_ld").checked); setLegacy("chkLoadVal", F("d_lv").checked); setLegacy("chkForce", F("d_frc").checked);
      GXS.nodes = F("d_nodes").checked; GXS.hidden = F("d_hid").checked; GXS.shrink = F("d_shr").checked; const p = F("d_per").checked; saveGXS();
      if (p !== GXS.persp) GXFN.tglPersp(); await applyLc(); drawAll(); gxSyncState(); } };
  } },
  rReact: { title: "反力/モーメント", build(b) {
    b.innerHTML = gfs("荷重ケース/荷重組合せ", lcSel()) + gfs("成分", `<select id="f_rc" class="wide">${legacyOpts("reactComp").map(([v, t]) => `<option value="${v}"${v === $("reactComp").value ? " selected" : ""}>${t}</option>`).join("")}</select>`)
      + gfs("表示タイプ", chk("r_on", "反力の矢印", $("chkReactions").checked) + chk("r_val", "数値", true));
    return { apply: async () => { await applyLc(); setLegacy("reactComp", val("rc")); setLegacy("chkReactions", F("r_on").checked); } };
  } },
  rDeform: { title: "変形図", build(b) {
    b.innerHTML = gfs("荷重ケース/荷重組合せ", lcSel()) + gfs("成分", `<select id="f_dc" class="wide">${legacyOpts("dispComp").map(([v, t]) => `<option value="${v}"${v === $("dispComp").value ? " selected" : ""}>${t}</option>`).join("")}</select>`)
      + gfs("表示タイプ", chk("d_on", "変形図", $("chkDeformed").checked) + chk("d_val", "数値", $("chkDispVal").checked) + `<div class="grow2"><label>変形の倍率</label><input id="f_ds" type="number" class="num" value="${$("scale").value}"></div>`);
    return { apply: async () => { await applyLc(); setLegacy("dispComp", val("dc")); setLegacy("chkDeformed", F("d_on").checked); setLegacy("chkDispVal", F("d_val").checked); $("scale").value = val("ds"); $("scale").oninput(); } };
  } },
  rForce: { title: "梁要素の断面力図", build(b) {
    const comps = legacyOpts("diagComp").filter(([v]) => !["sigma", "tau"].includes(v));
    b.innerHTML = gfs("荷重ケース/荷重組合せ", lcSel()) + gfs("成分", `<select id="f_fc" class="wide">${comps.map(([v, t]) => `<option value="${v}"${v === $("diagComp").value ? " selected" : ""}>${t}</option>`).join("")}</select>`)
      + gfs("表示タイプ", chk("f_val", "数値", $("chkDiagVal").checked) + `<div class="grow2"><label>図の大きさ</label><input id="f_fs" type="number" class="num" value="${$("diagScale").value}"></div>`);
    return { apply: async () => { await applyLc(); setLegacy("diagComp", val("fc")); setLegacy("chkDiagVal", F("f_val").checked); $("diagScale").value = val("fs"); $("diagScale").oninput(); } };
  } },
  rStress: { title: "梁要素の応力度", build(b) {
    b.innerHTML = gfs("荷重ケース/荷重組合せ", lcSel()) + gfs("成分", `<select id="f_sc" class="wide"><option value="sigma">σ（軸＋曲げ）</option><option value="tau">τ（せん断）</option></select>`)
      + gfs("表示タイプ", chk("s_val", "数値", $("chkDiagVal").checked));
    return { apply: async () => { await applyLc(); setLegacy("diagComp", val("sc")); setLegacy("chkDiagVal", F("s_val").checked); } };
  } },
  rContour: { title: "変位等高線", build(b) {
    b.innerHTML = gfs("荷重ケース/荷重組合せ", lcSel()) + gfs("成分", `<select id="f_cc" class="wide"><option value="D">DXYZ</option><option value="DX">DX</option><option value="DY">DY</option><option value="DZ">DZ</option></select>`);
    return { apply: async () => { await applyLc(); setLegacy("dispComp", val("cc")); setLegacy("chkDeformed", true); } };
  } },
  rMode: { title: "固有モード形状", build(b) {
    b.innerHTML = gfs("モード", `<select id="f_md" class="wide">${legacyOpts("modeSelect").map(([v, t]) => `<option value="${v}">${t}</option>`).join("") || "<option>（固有値解析をしてください）</option>"}</select>`)
      + gfs("表示", chk("m_an", "アニメーション", $("chkAnimate").checked));
    return { apply: async () => { if (!$("modeSelect").options.length) { msg("固有値解析の結果がありません。解析 → 固有値解析 で設定して解析実行してください。", "w"); return; }
      setLegacy("modeSelect", val("md")); setLegacy("chkAnimate", F("m_an").checked); } };
  } },
  aiApi: { title: "API 設定（AI から操作）", build(b) {
    const url = location.origin;
    const txt = `TecSA（tectonica Structural Analysis、立体骨組の解析ソフト）を HTTP API で操作してください。接続先: ${url}
まず GET ${url}/api/v1 を読んで使い方を確認し、GET ${url}/api/v1/commands でコマンドと例を見てください。単位は N, mm, rad。
モデルは POST ${url}/api/v1/commands {"commands":[{"op":..., "args":...}]} で作り、POST ${url}/api/v1/analyze で解析、GET ${url}/api/v1/results?lc=荷重ケース名 で結果を読みます。`;
    b.innerHTML = gfs("接続先（このPCの中だけ）", `<div class="grow2"><input class="wide" readonly value="${url}"></div>`)
      + gfs("AI に渡す説明（コピーして ChatGPT・Copilot などに貼る）", `<textarea id="f_aitxt" style="width:100%;height:150px;font-size:12px">${esc(txt)}</textarea><div class="btnrow"><button id="f_copy">コピー</button><a href="/api/v1" target="_blank">使い方（JSON）</a> <a href="/api/openapi.json" target="_blank">OpenAPI</a></div>`)
      + `<div class="ghint">AI がモデルを変えると、この画面も自動で最新になります。AI はこのPCで動くもの（Copilot のエージェント、Codex など、コマンドや HTTP を実行できるもの）から使えます。ブラウザ版の ChatGPT からはこのPCに届きません（docs/AI_API.md）。</div>`;
    F("copy").onclick = () => { F("aitxt").select(); navigator.clipboard ? navigator.clipboard.writeText(F("aitxt").value) : document.execCommand("copy"); status("コピーしました"); };
    return {}; } },
  openGen: { title: "Gen NX・iGen のファイルを開く", build(b) {
    if (window.TECSA_WEB) return gxWebGenRead(b);
    b.innerHTML = gfs("ファイル（.mgbx = Gen NX、.mgb = 旧 Gen・iGen）", `<div class="grow2"><input id="f_path" class="wide" placeholder="ファイルのフルパス">${desk() ? `<button class="sb" id="f_browse">参照...</button>` : ""}</div>`)
      + `<div class="ghint">このPCで起動している Gen NX にファイルのコピーを開かせ、API で全データを読みます（元のファイルは変えません）。<br>`
      + `<b>Gen NX で今開いているモデルは閉じます。</b>Gen NX 側で保存してから実行してください。Gen NX が起動して API が接続されている必要があります（Apps → 接続）。<br>`
      + `読めるもの: 節点・要素（梁・トラス）・材料・断面・支点・バネ・剛体連結・端部結合・剛域・層（剛床）・荷重ケース・節点荷重・梁荷重・自重・床荷重・荷重組合せ。板・壁要素などは読みません（読めなかったものはメッセージに出ます）。</div>`;
    b.insertAdjacentHTML("beforeend", gfs("ファイルを指定せずに読む", `<div class="btnrow"><button id="f_cur">Gen NX で今開いているモデルを読む</button></div><div class="ghint">Gen NX で自分でファイルを開いてから押すと、Gen NX の中を閉じずに読めます。</div>`));
    F("cur").onclick = () => loadModel("/api/gennx/read", {});
    if (F("browse")) F("browse").onclick = async () => { const p = await desk().pick_open(); if (p) F("path").value = p; };
    return { applyLabel: "開く", apply: wrap(async () => {
      if (!val("path")) throw new Error("ファイルを選んでください");
      if (!confirm("Gen NX で今開いているモデルを閉じて、このファイルを開きます。よろしいですか？")) return;
      status("Gen NX で開いています…"); await loadModel("/api/open", { path: val("path") }); }) };
  } },
  gennxLink: { title: "API（Gen NX と接続）", build(b) {
    b.innerHTML = gfs("開いている Gen NX", `<div class="btnrow col"><button id="f_gr">Gen NX から読込</button><button id="f_gp">Gen NX へ送る（空のモデルのときだけ）</button><button id="f_gc">Gen NX の結果と比較</button></div>`)
      + `<div class="ghint">MIDAS API（MAPI-Key は保管庫）で、このPCで開いている Gen NX とつなぎます。</div>`;
    F("gr").onclick = () => $("btnGxRead").click(); F("gp").onclick = () => $("btnGxPush").click(); F("gc").onclick = () => $("btnGxCompare").click();
    return {}; } },
});
// ---- 梁要素の端部剛域設定・剛域の考慮（Gen NX と同じ項目。計算は Gen NX と一致を確認済み: tests/test_offset.py） ----
Object.assign(DLG, {
  offset: { title: "梁要素の端部剛域設定", keep: true, build(b) {
    const L = uL(); const o0 = (() => { const k = [...sel.elems][0]; return k && model.offsets ? model.offsets[String(k)] : null; })();
    const t0 = o0 ? o0.type : "ELEMENT"; const v = (a, i) => (a && a[i] !== undefined) ? nf(cL(a[i])) : 0;
    b.innerHTML = fs("対象", idsField("e")) + gfs("オプション", radios("mode", [["set", "追加／置換"], ["delete", "削除"]], "set"))
      + gfs("剛域の座標系", radios("ot", [["ELEMENT", "要素座標系"], ["GLOBAL", "全体座標系"]], t0))
      + `<div id="f_oe">${gfs("i 端", `<div class="grow2"><label>RGDYi（x-y 面）</label><input id="f_eyi" class="num" value="${o0 && t0 === "ELEMENT" ? v(o0.i, 0) : 0}"><span class="u">${L}</span></div><div class="grow2"><label>RGDZi（x-z 面）</label><input id="f_ezi" class="num" value="${o0 && t0 === "ELEMENT" ? v(o0.i, 1) : 0}"><span class="u">${L}</span></div>`)
        + gfs("j 端", `<div class="grow2"><label>RGDYj（x-y 面）</label><input id="f_eyj" class="num" value="${o0 && t0 === "ELEMENT" ? v(o0.j, 0) : 0}"><span class="u">${L}</span></div><div class="grow2"><label>RGDZj（x-z 面）</label><input id="f_ezj" class="num" value="${o0 && t0 === "ELEMENT" ? v(o0.j, 1) : 0}"><span class="u">${L}</span></div>`)}</div>`
      + `<div id="f_og">${gfs("i 端（節点 → 剛域端のベクトル）", ["X", "Y", "Z"].map((c, i) => `<div class="grow2"><label>RGD${c}i</label><input id="f_g${c}i" class="num" value="${o0 && t0 === "GLOBAL" ? v(o0.i, i) : 0}"><span class="u">${L}</span></div>`).join(""))
        + gfs("j 端", ["X", "Y", "Z"].map((c, i) => `<div class="grow2"><label>RGD${c}j</label><input id="f_g${c}j" class="num" value="${o0 && t0 === "GLOBAL" ? v(o0.j, i) : 0}"><span class="u">${L}</span></div>`).join(""))}</div>`
      + `<div class="ghint">要素座標系: 面ごとの剛域長（x-y 面 = Mz・Qy、x-z 面 = My・Qz。軸・ねじりは節点間の全長）。剛域内の荷重は節点へ直接伝わり、断面力は剛域端で出ます。<br>全体座標系: 節点から剛域端へのベクトル。要素は剛域端どうしの間に作り直されます。<br>入力済み: ${Object.keys(model.offsets || {}).length} 要素</div>`;
    const sw = () => { const g = radioVal("ot") === "GLOBAL"; F("oe").style.display = g ? "none" : ""; F("og").style.display = g ? "" : "none"; };
    document.querySelectorAll("input[name=f_ot]").forEach(r => r.onchange = sw); sw();
    return { onSel: syncIds("e"), apply: wrap(async () => {
      const g = radioVal("ot") === "GLOBAL";
      const i = g ? ["X", "Y", "Z"].map(c => toL(num(`g${c}i`))) : [toL(num("eyi")), toL(num("ezi"))];
      const j = g ? ["X", "Y", "Z"].map(c => toL(num(`g${c}j`))) : [toL(num("eyj")), toL(num("ezj"))];
      await cmd("offset_set", { ids: ids("e"), type: radioVal("ot"), i, j, mode: radioVal("mode") }); }) };
  } },
  panelZone: { title: "剛域の考慮", build(b) {
    const pz = model.panel_zone || { on: false, factor: 1, output: 1 };
    b.innerHTML = gfs("", radios("on", [["1", "剛域長を自動計算"], ["0", "考慮しない"]], pz.on ? "1" : "0"))
      + gfs("剛域長の自動計算", `<div class="grow2"><label>剛域率 :</label><input id="f_zf" class="num" value="${pz.factor}"></div>`
        + `<div class="glab">断面力の出力位置 :</div>` + radios("out", [["1", "剛域端（パネル面）"], ["2", "剛域率を考慮した位置"]], String(pz.output)))
      + `<div class="ghint">柱（全体 Z に平行な梁要素）は柱頭だけ、取り付く梁のせいの 1/2（方向で cos²θ・sin²θ に分ける）。梁は両端、柱の寸法の 1/2（Depth·cos²θ/2 + Width·sin²θ/2）。剛性はその長さ × 剛域率。<br>`
        + `Gen NX で解いて確かめた扱い（マニュアルの柱の式には 1/2 が無いが、実際は 1/2）。直接入力（梁要素の端部剛域設定）がある要素はそちらが優先。<br>`
        + `SS7 の RC 規定（面から 0.25D 入った所）は、剛域率ではなく直接入力で入れてください。</div>`;
    return { apply: wrap(() => cmd("panel_zone_set", { on: radioVal("on") === "1", factor: num("zf", 1), output: +radioVal("out") })) };
  } },
});
for (const [key, kind] of [["rReact", "react"], ["rDeform", "deform"], ["rForce", "force"], ["rStress", "stress"], ["rContour", "contour"], ["rMode", "mode"]]) {
  const orig = DLG[key].build;
  DLG[key].build = function (b) {
    gxRV(kind, false);                                 // 画面の初期値（変形図なら DZ、断面力なら前回の成分）を入れてから開く
    const r = orig(b); const ap = r.apply;
    r.apply = async () => { gxRV(kind); await ap(); };
    setTimeout(() => { if (curKey === key) r.apply(); }, 0);      // Gen NX と同じく、選んだらすぐ表示
    return r; };
}
DLG.nodeAdd = { title: "節点生成", keep: true, build: gxNodeAddBuild };
DLG.elemAdd = { title: "要素生成", keep: true, build: gxElemAddBuild };

// ================= 直交に Z 方向（Shift またはチェック「直交」: 直前の点から X・Y・Z のうちカーソルに近い軸の向き） =================
function gxOrtho(mx, my) {
  const A = V(CAD.anchor); const ray = cursorRay(mx, my); const g = wgrid(); let best = null;
  for (const [nm, ax] of [["X", new THREE.Vector3(1, 0, 0)], ["Y", new THREE.Vector3(0, 1, 0)], ["Z", new THREE.Vector3(0, 0, 1)]]) {
    const c = closestSegSeg(A, A.clone().add(ax), ray.origin, ray.origin.clone().add(ray.direction)); if (!c) continue;
    const s = scr(c.pa.toArray()); const d = Math.hypot(s[0] - mx, s[1] - my);
    if (!best || d < best.d) best = { d, nm, ax, L: c.s };
  }
  if (!best) return null;
  let L = best.L; const st = (g.pon && g.pdx > 0) && CAD.osnap.grid ? g.pdx : 0; if (st) L = Math.round(L / st) * st;
  return { t: "ortho", d: 0, p: A.clone().addScaledVector(best.ax, L).toArray(), axis: best.nm };
}

// ================= 組み込み =================
// ================= ブラウザ版: Gen NX で開いているモデルを読む（MIDAS API をブラウザから直接） =================
const MAPI = "https://moa-engineers.midasit.com:443/gen";
const GX_TABLES = ["UNIT", "NODE", "MATL", "SECT", "ELEM", "CONS", "FRLS", "OFFS", "PZEF", "STLD", "CNLD", "BMLD", "BODF",
  "LCOM-GEN", "NSPR", "RIGD", "STOR", "FBLD", "FBLA"];
function gxWebGenRead(b) {
  const saved = localStorage.getItem("tecsa_mapi_key") || "";
  b.innerHTML = gfs("手順", `<div class="ghint" style="margin:0">1. このPCで Gen NX を起動し、読みたいファイル（.mgbx・iGen/旧 Gen の .mgb）を Gen NX で開く<br>`
      + `2. Gen NX の Apps → API 設定 で MAPI-Key を確認し、Apps → 接続 を押す<br>3. 下に MAPI-Key を入れて「読込」</div>`)
    + gfs("MAPI-Key（Gen NX の API キー）", `<div class="grow2"><input id="f_key" class="wide" type="password" value="${esc(saved)}" autocomplete="off"></div>${chk("keep", "このブラウザに覚える", !!saved)}`)
    + `<div class="ghint">Gen NX で今開いているモデルを、MIDAS の API（${MAPI}）から直接読みます。キーは MIDAS にだけ送り、TecSA や他の所には送りません。<br>`
    + `読めるもの: 節点・梁/トラス要素・材料・断面・支点・バネ・剛体連結・端部結合・剛域・層（剛床）・荷重ケース・節点荷重・梁荷重・自重・床荷重・荷重組合せ。</div>`;
  return { applyLabel: "読込", apply: wrap(async () => {
    const key = val("key").trim(); if (!key) throw new Error("MAPI-Key を入れてください");
    if (F("keep").checked) localStorage.setItem("tecsa_mapi_key", key); else localStorage.removeItem("tecsa_mapi_key");
    status("Gen NX から読んでいます…"); const tables = {};
    for (const t of GX_TABLES) {
      let r;
      try { r = await fetch(`${MAPI}/db/${t}`, { headers: { "MAPI-Key": key } }); }
      catch (e) { throw new Error("MIDAS の API に届きません（インターネット接続を確認）"); }
      const j = await r.json().catch(() => ({}));
      const m = JSON.stringify(j).toLowerCase();
      if (m.includes("client does not exist")) throw new Error("Gen NX が API に接続されていません（Gen NX の Apps → 接続 を押してください）");
      if (r.status === 401 || r.status === 403 || m.includes("invalid") && m.includes("key")) throw new Error("MAPI-Key が違います");
      if (j && j[t]) tables[t] = j[t];
    }
    if (!tables.NODE) throw new Error("Gen NX のモデルに節点がありません（Gen NX でファイルを開いてから）");
    await loadModel("/api/gennx/read_tables", { tables, name: "Gen NX から読込" }); }) };
}

// ================= ブラウザ版（boot.js）だけの違い =================
function gxWebMode() {
  if (!window.TECSA_WEB) return;
  quickSave = function () { window.tecsaDownload(model.name || "model"); status("ダウンロードしました（.fsj）"); };   // eslint-disable-line no-func-assign
  DLG.fileSave = { title: "名前を付けて保存", build(b) {
    b.innerHTML = gfs("ファイル名", `<div class="grow2"><input id="f_nm" class="wide" value="${esc(model.name || "model")}"><span class="u">.fsj</span></div>`)
      + `<div class="ghint">ブラウザ版は .fsj ファイルをダウンロードして保存します。開くときは「プロジェクトを開く」でそのファイルを選びます。<br>`
      + `作業中のモデルは、このブラウザにも自動で保存され、次に開いたときに戻ります（別の PC・別のブラウザには移りません）。</div>`;
    return { applyLabel: "ダウンロード", apply: () => window.tecsaDownload(val("nm")) }; } };
  DLG.fileOpen = { title: "プロジェクトを開く", build(b) {
    b.innerHTML = gfs("このPCから選ぶ（.fsj）", `<input id="f_file" type="file" accept=".fsj,.json">`);
    F("file").onchange = async () => { const f = F("file").files[0]; if (!f) return;
      try { const r = await post("/api/open_content", { content: await f.text() }); applyModel.seen = false; applyModel(r); onModelLoaded(); msg(`開きました: ${esc(f.name)}`, "ok"); } catch (e) { alert(e.message); } };
    return {}; } };
  DLG.fileImport = { title: "外部ファイル読み込み（MIDAS MGT・MGTX）", build(b) {
    b.innerHTML = gfs("Gen NX のテキストファイル（.mgtx・.mgt）", `<input id="f_file" type="file" accept=".mgtx,.mgt,.mgbx,.mgb">`)
      + `<div class="ghint">Gen NX の「ファイル → 書き出し」で書き出した .mgtx（Gen NX テキスト）または .mgt を選んでください。Gen NX が無くても読めます。<br>`
      + `.mgbx・.mgb（Gen NX・iGen の本体ファイル）は ≡ →「Gen NX・iGen のファイルを開く」から（Gen NX で開いて読む）。</div>`;
    F("file").onchange = async () => { const f = F("file").files[0]; if (!f) return;
      if (/\.(mgbx|mgb)$/i.test(f.name)) { msg("このファイル（.mgbx・.mgb）は Gen NX の本体ファイルです。Gen NX で開いてから ≡ →「Gen NX・iGen のファイルを開く」で読むか、Gen NX で .mgtx に書き出して選んでください。", "w"); return; }
      const path = await window.tecsaWriteFile(f.name, await f.arrayBuffer()); await loadModel("/api/open", { path }); };
    return {}; } };
  const aiMsg = `<div class="ghint">ブラウザ版には AI 用の API はありません（このページの中だけで計算しているため、外から操作できません）。<br>`
    + `AI（Copilot・Codex など）から操作したいときは、デスクトップ版（TecSA.exe）を使ってください。</div>`;
  DLG.aiApi = { title: "API 設定（AI から操作）", build(b) { b.innerHTML = aiMsg; return {}; } };
  DLG.gennxLink = { title: "Gen NX から読込", build: gxWebGenRead };
  const up = $("btnUpdate"); if (up) up.style.display = "none";
}

// デスクトップ版: 外部ファイル読み込みで .mgbx・.mgb を選んだら、Gen NX のモデルを閉じる前に確認
if (!window.TECSA_WEB) { const fi = DLG.fileImport.build; DLG.fileImport.build = function (b) { const r = fi(b); const ap = r.apply;
  r.apply = async () => { if (/\.(mgbx|mgb)"?$/i.test(val("path").trim()) && !confirm("Gen NX で今開いているモデルを閉じて、このファイルを開いて読みます。よろしいですか？")) return; return ap(); }; return r; }; }

window.addEventListener("load", () => {
  if (!localStorage.getItem("fs_layout_v2")) { LAY.rhide = true; localStorage.setItem("fs_layout_v2", "1"); applyLayout(); }   // 右はツリーメニュー 2（最初は隠す）
  gxBuildRightShell();
  gxRV("none");
  new MutationObserver(() => { if (GXQ && $("pick").innerHTML.trim()) msg($("pick").innerHTML); }).observe($("pick"), { childList: true });
  document.addEventListener("keydown", e => { if (e.key === "Escape") GXQ = false; });
  gxDrawIcons();
  gxWebMode();
  gxBuildLeft();
  // 上のリボン・タブ
  document.querySelectorAll(".gtab").forEach(t => t.onclick = () => {
    document.querySelectorAll(".gtab").forEach(x => x.classList.toggle("sel", x === t));
    document.querySelectorAll(".gpanel").forEach(p => p.classList.toggle("show", p.dataset.gt === t.dataset.gt)); gxCloseDD(); });
  document.querySelectorAll(".gb").forEach(b => b.onclick = e => {
    e.stopPropagation(); const w = b.parentElement; const dd = w.querySelector(".gdd");
    if (b.classList.contains("dis")) return;
    if (dd) { const was = dd.classList.contains("open"); gxCloseDD(); if (was) return; dd.classList.add("open"); b.classList.add("open");
      const r = b.getBoundingClientRect(); const z = UZ(); dd.style.left = Math.min(r.left, window.innerWidth - dd.offsetWidth * z - 4) / z + "px"; dd.style.top = r.bottom / z + "px"; return; }
    gxCloseDD(); gxRun(b.dataset.a, b.dataset.l); });
  document.querySelectorAll(".gdi").forEach(b => b.onclick = e => { e.stopPropagation(); if (b.classList.contains("dis")) return; gxCloseDD(); gxRun(b.dataset.a, b.dataset.l); });
  document.querySelectorAll(".qb").forEach(b => b.onclick = () => gxRun(b.dataset.a, b.dataset.l));
  document.addEventListener("click", e => { if (!e.target.closest(".gbw") && !e.target.closest(".gfmenu") && !e.target.closest("#gHam")) gxCloseDD(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") gxCloseDD(); });
  // ≡▾（ファイル）
  const fm = document.createElement("div"); fm.className = "gfmenu";
  fm.innerHTML = [["新規プロジェクト", "dlg:fileNew"], ["プロジェクトを開く", "dlg:fileOpen"], ["保存", "fn:save"], ["名前を付けて保存", "dlg:fileSave"], "-", ["外部ファイル読み込み（MIDAS MGT・MGTX）", "dlg:fileImport"],
    ["外部ファイル読み込み（AutoCAD DXF）", "dlg:dxf"], ["Gen NX・iGen のファイルを開く（.mgbx・.mgb）", "dlg:openGen"], ["例題を開く", "dlg:fileDemo"], "-", ...(window.TECSA_WEB ? [] : [["ソフトの更新（修正を反映、F5）", "click:btnUpdate"]])]
    .map(x => x === "-" ? "<hr>" : `<button data-a="${x[1]}" data-l="${x[0]}">${x[0]}</button>`).join("");
  document.body.appendChild(fm);
  fm.querySelectorAll("button").forEach(b => b.onclick = () => { gxCloseDD(); gxRun(b.dataset.a, b.dataset.l); });
  $("gHam").onclick = e => { e.stopPropagation(); const was = fm.classList.contains("open"); gxCloseDD(); if (was) return; const r = $("gHam").getBoundingClientRect(); const z = UZ(); fm.style.left = r.left / z + "px"; fm.style.top = r.bottom / z + "px"; fm.classList.add("open"); };
  // 画面の大きさ（ステータスバー。Gen NX の右下の % と同じ位置）・Ctrl+Shift+＋／－
  $("unitF").insertAdjacentHTML("beforebegin", `<span class="uzl" title="リボン・文字の大きさ">画面</span><select id="uiZoom" title="リボン・文字の大きさ（Ctrl+Shift+＋／－）">${[0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map(v => `<option value="${v}">${Math.round(v * 100)}%</option>`).join("")}</select>`);
  $("uiZoom").onchange = () => gxSetZoom($("uiZoom").value);
  gxSetZoom(localStorage.getItem("fs_uizoom") || 1);
  document.addEventListener("keydown", ev => { if (!(ev.ctrlKey && ev.shiftKey)) return; const st = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]; const i = st.findIndex(v => v >= UZ() / UZ_BASE - 1e-6);
    if (ev.key === "+" || ev.key === ";" || ev.code === "Equal" || ev.code === "NumpadAdd") { ev.preventDefault(); gxSetZoom(st[Math.min(st.length - 1, i + 1)]); }
    if (ev.key === "-" || ev.key === "_" || ev.code === "Minus" || ev.code === "NumpadSubtract") { ev.preventDefault(); gxSetZoom(st[Math.max(0, i - 1)]); } });
  // 番号で選択（Gen NX のツールバーの「選択された節点／要素の数」の欄）
  for (const [id, kind] of [["qN", "n"], ["qE", "e"]]) $(id).onkeydown = ev => { if (ev.key !== "Enter") return; ev.preventDefault();
    const ids = parseIds($(id).value); pushSel(); if (kind === "n") ids.filter(k => model.nodes[k]).forEach(k => sel.nodes.add(k));
    else { const es = new Set(model.elements.map(e => e.id)); ids.filter(k => es.has(k)).forEach(k => sel.elems.add(k)); } selChanged(); $(id).blur(); };
  // 開く・閉じる（ツリーメニューの 2 段目を切り替え、要素生成・節点生成の CAD を止める）
  const od = openDlg; openDlg = function (key) {                    // eslint-disable-line no-func-assign
    if (CAD.tool) { CAD.tool = null; CAD.anchor = null; CAD.snap = null; if (pickMode && pickMode.cad) pickMode = null; cadDraw(); cadPrompt(); }
    od(key); if (DLG[key]) { gxSub(key); } };
  const cd = closeDlg; closeDlg = function () { if (CAD.tool) cadStop(); cd(); gxSub(null); };   // eslint-disable-line no-func-assign
  $("dlgClose").onclick = () => closeDlg();
  const sl = showLeft; showLeft = function (w) { gxLeftW = w; sl(w); if (w !== "dlg") gxSub(null); };   // eslint-disable-line no-func-assign
  // Esc: 描きかけがあれば区切るだけ、無ければ入力画面を閉じる（要素生成・節点生成の間はクリックで置ける）
  const cs = cadStop; cadStop = function () {                       // eslint-disable-line no-func-assign
    if (curKey === "elemAdd" || curKey === "nodeAdd") { if (CAD.anchor) { CAD.anchor = null; cadPrompt(); cadDraw(); return; } CAD.tool = null; closeDlg(); return; }
    cs(); };
  // クリックで置いたら入力欄（座標・開始番号）も更新
  const cp = cadPlace; cadPlace = async function (p) {              // eslint-disable-line no-func-assign
    await cp(p);
    if (curKey === "nodeAdd" && F("xyz")) { F("xyz").value = p.map(v => nf(Number(cL(v).toFixed(6)))).join(", "); F("nstart").value = nextId(model.nodes); }
    if (curKey === "elemAdd" && F("estart")) { F("nstart").value = nextId(model.nodes); F("estart").value = nextId(Object.fromEntries(model.elements.map(e => [e.id, 1]))); } };
  const snap0 = cadSnap; cadSnap = function (mx, my) {               // eslint-disable-line no-func-assign
    const s = snap0(mx, my); if (s && s.t === "ortho" && CAD.anchor) return gxOrtho(mx, my) || s; return s; };
  SNAPNAME.ortho = "直交";
  const cdraw = cadDraw; cadDraw = function () { cdraw(); const s = CAD.snap; if (CAD.tool && s && s.t === "ortho" && s.axis) { const t = document.querySelector("#cadSvg text"); if (t) t.textContent = t.textContent.replace("直交", `直交 ${s.axis}`); } };   // eslint-disable-line no-func-assign
  // 描画: アクティブ・節点表示・隠線除去
  const dm = drawModel; drawModel = function () {                    // eslint-disable-line no-func-assign
    gxWithActive(() => {
      dm();
      if (!GXS.nodes) G.model.children.filter(o => o.isPoints).forEach(o => { G.model.remove(o); o.geometry.dispose(); o.material.dispose(); });
      const lines = G.model.children.find(o => o.isLineSegments);
      if (GXS.shrink && lines) {                                     // 要素縮小表示: 線を両端から 10% ずつ縮める
        const a = lines.geometry.attributes.position.array;
        for (let i = 0; i < a.length; i += 6) for (let k = 0; k < 3; k++) { const p = a[i + k], q = a[i + 3 + k]; a[i + k] = p + (q - p) * 0.1; a[i + 3 + k] = q - (q - p) * 0.1; }
        lines.geometry.attributes.position.needsUpdate = true; }
      if (GXS.hidden) { gxLights(); const s = gxSolids(); if (s) { G.model.add(s); if (lines) { lines.material.transparent = true; lines.material.opacity = 0.3; } } }
      // 剛域（直接入力）: 節点から剛域端までを太い赤紫で（Gen NX の剛域表示に相当。剛域の考慮の自動計算分は描かない）
      const RB = new SegBatch();
      for (const [k, o] of Object.entries(model.offsets || {})) {
        const e = elemMap()[k]; if (!e) continue; const p1 = nodeP(e.n1), p2 = nodeP(e.n2);
        if (o.type === "GLOBAL") { RB.seg(p1, p1.clone().add(V(o.i)), 0xc026d3); RB.seg(p2, p2.clone().add(V(o.j)), 0xc026d3); continue; }
        const dir = p2.clone().sub(p1).normalize(); const a = Math.max(...o.i), bb = Math.max(...o.j);
        if (a > 0) RB.seg(p1, p1.clone().addScaledVector(dir, a), 0xc026d3); if (bb > 0) RB.seg(p2, p2.clone().addScaledVector(dir, -bb), 0xc026d3);
      }
      const ro = RB.flush(G.model); if (ro) ro.material.linewidth = 3;
    }); };
  for (const nm of ["drawLoads", "drawDeformed", "drawDiagram", "drawReactions", "buildOverlay"]) { const f = window[nm]; if (typeof f === "function") window[nm] = function (...a) {
    // 結果の表示中は荷重を描かない（Gen NX と同じ。重なって見にくいため）
    const c = $("chkLoads"), hide = RV !== "none" && c.checked && (nm === "drawLoads" || nm === "buildOverlay");
    if (hide) c.checked = false;
    try { return gxWithActive(() => f(...a)); } finally { if (hide) c.checked = true; } }; }
  if (typeof pickElemAt === "function") { const pe = pickElemAt; pickElemAt = function (...a) { return gxWithActive(() => pe(...a)); }; }   // eslint-disable-line no-func-assign
  // 視点: 平行投影（Gen NX の既定）を保つ
  const sv = setView; setView = function (k) { GXFN._prev = [camera.position.clone(), controls.target.clone()]; const p = GXS.persp; GXS.persp = true; camera.fov = FOV_PERSP; sv(k); GXS.persp = p; gxApplyPersp(true); };   // eslint-disable-line no-func-assign
  const up = controls.update.bind(controls); controls.update = function () { gxClip(); up(); };
  // 選択数をツールバーの欄に
  const sc = selChanged; selChanged = function () { sc(); $("qN").placeholder = `${sel.nodes.size}`; $("qE").placeholder = `${sel.elems.size}`; };   // eslint-disable-line no-func-assign
  // モデルを読んだら状態を合わせる
  const afterSolve = () => { if (RV === "none") msg("結果を見るには、結果タブの「反力」「変形」「断面力」「応力度」から選んでください（Gen NX と同じく 1 種類ずつ表示）。"); gxBuildRight(); };
  const bs = $("btnSolve").onclick; $("btnSolve").onclick = async () => { await bs(); afterSolve(); };
  const am = applyModel; applyModel = function (r) { const keepAct = ACT; am(r); setTimeout(gxBuildRight, 0); if (keepAct) { ACT = { nodes: new Set([...keepAct.nodes].filter(k => model.nodes[k])), elems: new Set([...keepAct.elems].filter(k => model.elements.some(e => e.id === k))) }; } gxSyncState(); };   // eslint-disable-line no-func-assign
  // ステータスバーの「選択」表示を Gen NX と同じ書き方に
  gxSyncState();
  // AI など外から変わったら読み直す（GET /api/v1/rev を見る）
  let lastRev = null, busy = false;
  // 自分（この画面）の操作のあとは番号を合わせる（外からの変更と取り違えない）
  const post0 = post; post = async function (...a) { const r = await post0(...a);   // eslint-disable-line no-func-assign
    try { lastRev = (await (await fetch("/api/v1/rev")).json()).rev; } catch (e) { /* 無視 */ } return r; };
  const am2 = applyModel; applyModel = function (r) { if (r && r.rev !== undefined) lastRev = r.rev; am2(r); };   // eslint-disable-line no-func-assign
  setInterval(async () => {
    if (busy || document.hidden || window.TECSA_WEB) return;
    try { busy = true; const j = await (await fetch("/api/v1/rev")).json();
      if (lastRev !== null && j.rev !== lastRev) { lastRev = j.rev; const r = await post("/api/current", {}); applyModel(r);
        if (model.analyzed && $("lcSelect").value) await showResult($("lcSelect").value); status("外部（API）からの変更を読み込みました"); }
      else if (lastRev === null) lastRev = j.rev;
    } catch (e) { /* サーバー再起動中など */ } finally { busy = false; }
  }, 1500);
});
