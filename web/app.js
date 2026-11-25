/* framesolver 3D ビューア（three.js, Z-up）
 * 局所座標・符号は MIDAS Gen NX と同じ（水平梁: 局所 z=上、y=水平）。
 * 応力図: 曲げモーメントは引張側に描く。せん断は Q=dM/dx で正を局所 +z(+y) 側。
 * 表示単位: 長さ mm、力 kN、モーメント kN·m、応力度 N/mm²。
 */
"use strict";
let scene, camera, renderer, controls, raycaster, mouse;
let model = null, stat = null, modal = null, curMode = 0;
let groupUndeformed, groupDeformed, groupReactions, groupLabels, groupDiagram;
let animPhase = 0;
let overlay = [];   // 画面上の数値ラベル {p: Vector3, el: div}
const $ = id => document.getElementById(id);

const COMP = {
  My: { name: "曲げ My", unit: "kN·m", k: 1e-6, axis: "Z", sgn: -1 },  // 引張側（局所 -z 側）
  Mz: { name: "曲げ Mz", unit: "kN·m", k: 1e-6, axis: "Y", sgn: -1 },  // 引張側（局所 -y 側）
  Qz: { name: "せん断 Qz", unit: "kN", k: 1e-3, axis: "Z", sgn: 1 },
  Qy: { name: "せん断 Qy", unit: "kN", k: 1e-3, axis: "Y", sgn: 1 },
  N: { name: "軸力 N", unit: "kN", k: 1e-3, axis: "Z", sgn: 1 },
  T: { name: "ねじり T", unit: "kN·m", k: 1e-6, axis: "Z", sgn: 1 },
  sigma: { name: "応力度 σ", unit: "N/mm²", k: 1, axis: "Z", sgn: 1 },
  tau: { name: "応力度 τ", unit: "N/mm²", k: 1, axis: "Z", sgn: 1 },
};

function init() {
  const view = $("view");
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1017);
  camera = new THREE.PerspectiveCamera(40, view.clientWidth / view.clientHeight, 1, 1e7);
  camera.up.set(0, 0, 1);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(view.clientWidth, view.clientHeight);
  view.insertBefore(renderer.domElement, view.firstChild);
  controls = new THREE.OrbitControls(camera, renderer.domElement);
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  raycaster = new THREE.Raycaster(); mouse = new THREE.Vector2();
  groupUndeformed = new THREE.Group(); groupDeformed = new THREE.Group();
  groupReactions = new THREE.Group(); groupLabels = new THREE.Group();
  groupDiagram = new THREE.Group();
  scene.add(groupUndeformed, groupDeformed, groupReactions, groupLabels, groupDiagram);
  window.addEventListener("resize", onResize);
  renderer.domElement.addEventListener("click", onClick);
  animate();
  bindUI();
  fetch("/api/files").then(r => r.json()).then(j => {
    const sel = $("fileSelect");
    (j.files || []).forEach(f => { const o = document.createElement("option"); o.value = f; o.textContent = f.split(/[\\/]/).pop(); sel.appendChild(o); });
    if (j.files && j.files.length) $("mgtPath").value = j.files[0];
  });
  loadModel("/api/demo", { name: "simplebeam" });
}

function onResize() {
  const v = $("view");
  camera.aspect = v.clientWidth / v.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(v.clientWidth, v.clientHeight);
}

async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || "error");
  return j;
}

async function loadModel(url, body) {
  $("solveInfo").textContent = "読込中…";
  try { model = await post(url, body); }
  catch (e) { alert("読込失敗: " + e.message); $("solveInfo").textContent = ""; return; }
  stat = null; modal = null; curMode = 0;
  $("modelName").textContent = "モデル: " + model.name;
  const nn = Object.keys(model.nodes).length, ne = model.elements.length;
  let info = `節点 ${nn} / 要素 ${ne} / 支点 ${Object.keys(model.supports).length}`;
  const rep = model.report;
  if (rep) {
    if (rep.releases) info += `<br>端部ピン ${rep.releases}（うち半剛接 ${rep.partial_fixity || 0}）`;
    if (rep.section_name_failed && Object.keys(rep.section_name_failed).length)
      info += `<br>諸元未取得の断面: ${Object.keys(rep.section_name_failed).join(",")}`;
    if (rep.not_reflected && rep.not_reflected.length)
      info += `<br><span class="warn">未反映: ${rep.not_reflected.join("<br>")}</span>`;
  }
  $("modelInfo").innerHTML = info;
  const sel = $("lcSelect"); sel.innerHTML = "";
  (model.load_cases || []).forEach(lc => addOpt(sel, lc, lc));
  (model.combos || []).forEach(c => addOpt(sel, c, "組合せ " + c));
  $("solveInfo").textContent = ""; $("modeTable").innerHTML = ""; $("modeSelect").innerHTML = "";
  drawAll(); fitView(); renderResults();
}
function addOpt(sel, v, t) { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o); }

function V(a) { return new THREE.Vector3(a[0], a[1], a[2]); }
function bounds() { const b = new THREE.Box3(); for (const k in model.nodes) b.expandByPoint(V(model.nodes[k])); return b; }
function span() { return bounds().getSize(new THREE.Vector3()).length() || 1000; }

function fitView() {
  const b = bounds(); const c = new THREE.Vector3(); b.getCenter(c);
  const sz = b.getSize(new THREE.Vector3());
  const size = sz.length() || 1000;
  controls.target.copy(c);
  // 平面的なモデル（梁の立面など）は正面（-Y 方向）から見る
  if (sz.y < 1e-6 * size) camera.position.set(c.x, c.y - size * 1.6, c.z + size * 0.05);
  else camera.position.set(c.x + size * 0.8, c.y - size * 1.0, c.z + size * 0.7);
  camera.near = size / 1000; camera.far = size * 50; camera.updateProjectionMatrix();
}

function clear(g) { while (g.children.length) { const c = g.children[0]; g.remove(c); if (c.geometry) c.geometry.dispose(); } }
function line(pts, color, opacity) {
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  const m = new THREE.LineBasicMaterial({ color, transparent: opacity !== undefined, opacity: opacity === undefined ? 1 : opacity });
  return new THREE.Line(g, m);
}

function drawAll() { drawModel(); drawDeformed(); drawDiagram(); drawReactions(); buildOverlay(); }

function drawModel() {
  clear(groupUndeformed); clear(groupLabels);
  const sp = span(); const r = sp / 300;
  const dim = stat && $("chkDeformed").checked;
  for (const e of model.elements) {
    const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
    const col = e.type === "BEAM" ? 0x8fa3bf : 0xc08f5a;
    const l = line([p1, p2], col, dim ? 0.45 : 1); l.userData = { elem: e }; groupUndeformed.add(l);
    // ピン端は小さな白丸
    [[e.pin && e.pin[0], p1, p2], [e.pin && e.pin[1], p2, p1]].forEach(([pin, a, b]) => {
      if (!pin) return;
      const s = new THREE.Mesh(new THREE.SphereGeometry(r * 0.8, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      s.position.copy(a.clone().lerp(b, Math.min(0.08, r * 3 / a.distanceTo(b)))); groupUndeformed.add(s);
    });
  }
  for (const k in model.nodes) {
    const sup = model.supports[k];
    const s = new THREE.Mesh(new THREE.SphereGeometry(sup ? r * 1.6 : r, 8, 8),
      new THREE.MeshBasicMaterial({ color: sup ? 0x2fd08f : 0x5a6b85 }));
    s.position.copy(V(model.nodes[k])); s.userData = { node: k }; groupUndeformed.add(s);
    if (sup) groupUndeformed.add(supportSymbol(V(model.nodes[k]), sup, r * 5));
  }
  if ($("chkNodeIds").checked) for (const k in model.nodes) groupLabels.add(spriteLabel(k, V(model.nodes[k])));
}

// 支点記号: 固定=四角、ピン=三角、ローラー=三角＋線（立面 XZ 面に描く）
function supportSymbol(p, f, s) {
  const g = new THREE.Group();
  const rot = f[3] && f[4] && f[5];
  const col = 0x2fd08f;
  if (rot) {
    g.add(line([p.clone().add(new THREE.Vector3(-s, 0, 0)), p.clone().add(new THREE.Vector3(s, 0, 0))], col));
    for (let i = -2; i <= 2; i++) g.add(line([p.clone().add(new THREE.Vector3(i * s / 2.5, 0, 0)), p.clone().add(new THREE.Vector3(i * s / 2.5 - s / 3, 0, -s / 2))], col));
  } else {
    const a = p.clone().add(new THREE.Vector3(-s * 0.6, 0, -s)), b = p.clone().add(new THREE.Vector3(s * 0.6, 0, -s));
    g.add(line([p, a, b, p], col));
    if (!f[0]) g.add(line([a.clone().add(new THREE.Vector3(-s * 0.3, 0, -s * 0.3)), b.clone().add(new THREE.Vector3(s * 0.3, 0, -s * 0.3))], col));
  }
  return g;
}

function spriteLabel(text, pos) {
  const cv = document.createElement("canvas"); cv.width = 128; cv.height = 64;
  const ctx = cv.getContext("2d"); ctx.fillStyle = "#ffd86b"; ctx.font = "32px sans-serif"; ctx.fillText(text, 8, 40);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true }));
  const s = span() / 25; sp.scale.set(s, s / 2, 1); sp.position.copy(pos); return sp;
}

// ---- 変形図（部材途中も曲線） ----
function defScale(maxd) { return (parseFloat($("scale").value) / 100) * (span() * 0.12) / Math.max(maxd, 1e-12); }

function drawDeformed(phase) {
  clear(groupDeformed);
  if (modal && modal.modes.length && !stat) {
    const sh = modal.modes[curMode].shape;
    let maxd = 1e-12; for (const k in sh) maxd = Math.max(maxd, Math.hypot(sh[k][0], sh[k][1], sh[k][2]));
    const f = defScale(maxd) * (phase === undefined ? 1 : phase);
    for (const e of model.elements) {
      const a = V(model.nodes[e.n1]).addScaledVector(V(sh[e.n1]), f), b = V(model.nodes[e.n2]).addScaledVector(V(sh[e.n2]), f);
      groupDeformed.add(line([a, b], 0xff5c7a));
    }
    return;
  }
  if (!stat || !$("chkDeformed").checked) return;
  const f = defScale(maxDisp());
  for (const e of model.elements) {
    const dg = stat.diagrams[e.id]; const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
    if (!dg) { groupDeformed.add(line([p1.clone().addScaledVector(V(stat.disp[e.n1]), f), p2.clone().addScaledVector(V(stat.disp[e.n2]), f)], 0xff5c7a)); continue; }
    const dir = p2.clone().sub(p1); const pts = [];
    for (let i = 0; i < dg.x.length; i++) pts.push(p1.clone().addScaledVector(dir, dg.x[i] / dg.L).addScaledVector(V(dg.defo[i]), f));
    groupDeformed.add(line(pts, 0xff5c7a));
  }
}
function maxDisp() {
  let m = 1e-12;
  for (const k in stat.disp) { const d = stat.disp[k]; m = Math.max(m, Math.hypot(d[0], d[1], d[2])); }
  for (const id in stat.diagrams) for (const d of stat.diagrams[id].defo) m = Math.max(m, Math.hypot(d[0], d[1], d[2]));
  return m;
}

// ---- 応力図 ----
function diagOffsetDir(dg, comp) {
  const c = COMP[comp]; const a = c.axis === "Z" ? dg.axisZ : dg.axisY;
  return new THREE.Vector3(a[0], a[1], a[2]).multiplyScalar(c.sgn);
}
function diagScaleFactor(comp) {
  let maxv = 1e-12;
  for (const id in stat.diagrams) for (const v of stat.diagrams[id][comp]) maxv = Math.max(maxv, Math.abs(v));
  return span() * 0.10 / maxv * parseFloat($("diagScale").value) / 40;
}
function drawDiagram() {
  clear(groupDiagram);
  const comp = $("diagComp").value;
  if (!comp || !stat || !stat.diagrams) return;
  const off = diagScaleFactor(comp);
  const col = (comp === "sigma" || comp === "tau") ? 0xffc14d : (comp[0] === "M" ? 0x4dd2ff : comp[0] === "Q" ? 0x9cff6b : 0xff9de2);
  for (const e of model.elements) {
    const dg = stat.diagrams[e.id]; if (!dg) continue;
    const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
    const ax = diagOffsetDir(dg, comp); const dir = p2.clone().sub(p1);
    const vals = dg[comp]; const pts = [p1.clone()];
    for (let i = 0; i < dg.x.length; i++) {
      const base = p1.clone().addScaledVector(dir, dg.x[i] / dg.L);
      const tip = base.clone().addScaledVector(ax, vals[i] * off);
      pts.push(tip);
      groupDiagram.add(line([base, tip], col, 0.35));   // ハッチ
    }
    pts.push(p2.clone());
    groupDiagram.add(line(pts, col));
  }
}

function drawReactions() {
  clear(groupReactions);
  if (!stat || !$("chkReactions").checked) return;
  const L = span() * 0.07; let maxR = 1e-9;
  for (const k in stat.reactions) { const R = stat.reactions[k]; maxR = Math.max(maxR, Math.hypot(R[0], R[1], R[2])); }
  for (const k in stat.reactions) {
    const R = stat.reactions[k]; const mag = Math.hypot(R[0], R[1], R[2]); if (mag < maxR * 1e-6) continue;
    const d = new THREE.Vector3(R[0], R[1], R[2]).normalize(); const len = L * Math.max(0.3, mag / maxR);
    const origin = V(model.nodes[k]).addScaledVector(d, -len);
    groupReactions.add(new THREE.ArrowHelper(d, origin, len, 0x2fd08f, len * 0.25, len * 0.15));
  }
}

// ---- 画面上の数値（節点・部材端に表示） ----
function fmtN(v, d) { if (Math.abs(v) < 0.5 * Math.pow(10, -d)) v = 0; return v.toFixed(d); }
function addLabel(p, text, cls) { overlay.push({ p, text, cls }); }

function labelLimit() {
  const v = $("labelMax").value;
  if (v === "all" || model.elements.length <= 60) return Infinity;
  return parseInt(v);
}
function buildOverlay() {
  overlay = [];
  const LIM = model ? labelLimit() : Infinity;
  const box = $("labels"); box.innerHTML = "";
  if (stat) {
    const f = $("chkDeformed").checked ? defScale(maxDisp()) : 0;
    const pos = k => V(model.nodes[k]).addScaledVector(V(stat.disp[k]), f);
    // 変位
    const dc = $("dispComp").value;
    if (dc) {
      const idx = { DX: 0, DY: 1, DZ: 2 }[dc];
      let items = Object.keys(stat.disp).filter(k => { const sp = model.supports[k]; return !(sp && (idx === undefined ? sp[0] && sp[1] && sp[2] : sp[idx])); })
        .map(k => { const d = stat.disp[k]; return [k, idx === undefined ? Math.hypot(d[0], d[1], d[2]) : d[idx]]; });
      items = topN(items, Math.min(300, LIM));
      for (const [k, v] of items) addLabel(pos(k), `${dc} ${fmtN(v, 3)}`, "lb-disp");
      // 部材途中の最大たわみ（端の値より大きいとき）
      const mids = [];
      for (const e of model.elements) {
        const dg = stat.diagrams[e.id]; if (!dg) continue;
        const comp = d => idx === undefined ? Math.hypot(d[0], d[1], d[2]) : d[idx];
        let im = 0; dg.defo.forEach((d, i) => { if (Math.abs(comp(d)) > Math.abs(comp(dg.defo[im]))) im = i; });
        const n = dg.defo.length - 1, vm = comp(dg.defo[im]);
        if (im === 0 || im === n || Math.abs(vm) <= Math.max(Math.abs(comp(dg.defo[0])), Math.abs(comp(dg.defo[n]))) * 1.0001 + 1e-9) continue;
        const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
        mids.push([p1.clone().lerp(p2, dg.x[im] / dg.L).addScaledVector(V(dg.defo[im]), f), vm]);
      }
      for (const [p, v] of topN(mids, Math.min(200, LIM))) addLabel(p, `${dc} ${fmtN(v, 3)}`, "lb-disp");
    }
    // 反力
    if ($("chkReactVal").checked) {
      const rk = topN(Object.keys(stat.reactions).map(k => [k, Math.hypot(...stat.reactions[k].slice(0, 3))]), LIM).map(a => a[0]);
      for (const k of rk) {
        const R = stat.reactions[k]; const parts = [];
        ["FX", "FY", "FZ"].forEach((n, i) => { if (Math.abs(R[i]) > 1e-3) parts.push(`${n} ${fmtN(R[i] / 1e3, 2)}`); });
        ["MX", "MY", "MZ"].forEach((n, i) => { if (Math.abs(R[3 + i]) > 1) parts.push(`${n} ${fmtN(R[3 + i] / 1e6, 2)}`); });
        if (parts.length) addLabel(V(model.nodes[k]).add(new THREE.Vector3(0, 0, -span() * 0.03)), parts.join("<br>"), "lb-react");
      }
    }
    // 応力図の値（i 端・j 端・途中の最大）
    const comp = $("diagComp").value;
    if (comp && $("chkDiagVal").checked) {
      const c = COMP[comp]; const off = diagScaleFactor(comp); const items = [];
      for (const e of model.elements) {
        const dg = stat.diagrams[e.id]; if (!dg) continue;
        const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]); const ax = diagOffsetDir(dg, comp); const dir = p2.clone().sub(p1);
        const vals = dg[comp]; const n = vals.length;
        const at = i => p1.clone().addScaledVector(dir, dg.x[i] / dg.L).addScaledVector(ax, vals[i] * off);
        const pick = [0, n - 1];
        // 途中の極値（増減が変わる点）と、集中荷重位置（同じ x が 2 回）の直前・直後
        for (let i = 1; i < n - 1; i++) {
          if (Math.abs(dg.x[i] - dg.x[i + 1]) < 1e-6) { pick.push(i, i + 1); continue; }
          if (Math.abs(dg.x[i] - dg.x[i - 1]) < 1e-6) continue;
          const a = vals[i] - vals[i - 1], b = vals[i + 1] - vals[i];
          if (a * b < 0) pick.push(i);
        }
        const seen = new Set();
        for (const i of [...new Set(pick)]) {
          const v = vals[i] * c.k; if (Math.abs(v) < 0.005) continue;
          const key = dg.x[i].toFixed(1) + ":" + v.toFixed(2); if (seen.has(key)) continue; seen.add(key);
          items.push([at(i), v, Math.abs(vals[i])]);
        }
      }
      items.sort((a, b) => b[2] - a[2]);
      for (const [p, v] of items.slice(0, Math.min(400, LIM))) addLabel(p, fmtN(v, 2), "lb-diag");
    }
  }
  for (const o of overlay) { const d = document.createElement("div"); d.className = "lb " + o.cls; d.innerHTML = o.text; box.appendChild(d); o.el = d; }
  placeOverlay();
}
function topN(items, n) {
  if (items.length <= n) return items;
  return items.slice().sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, n);
}
function placeOverlay() {
  if (!overlay.length) return;
  const v = $("view"); const w = v.clientWidth, h = v.clientHeight;
  for (const o of overlay) {
    const q = o.p.clone().project(camera);
    if (q.z > 1 || q.z < -1) { o.el.style.display = "none"; continue; }
    o.el.style.display = "";
    o.el.style.transform = `translate(${((q.x + 1) / 2 * w).toFixed(1)}px, ${((1 - q.y) / 2 * h).toFixed(1)}px) translate(-50%, -120%)`;
  }
}

function onClick(ev) {
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  raycaster.params.Line.threshold = span() / 150;
  const hits = raycaster.intersectObjects(groupUndeformed.children, false).filter(h => h.object.userData.node || h.object.userData.elem);
  if (!hits.length) return;
  const ud = hits[0].object.userData;
  if (ud.node) {
    let s = `<b>節点 ${ud.node}</b>  (${model.nodes[ud.node].map(x => x.toFixed(0)).join(", ")})`;
    if (stat && stat.disp[ud.node]) { const d = stat.disp[ud.node];
      s += `<br>DX ${fmtN(d[0], 3)}  DY ${fmtN(d[1], 3)}  DZ ${fmtN(d[2], 3)} mm<br>RX ${d[3].toExponential(2)}  RY ${d[4].toExponential(2)}  RZ ${d[5].toExponential(2)} rad`; }
    if (stat && stat.reactions[ud.node]) { const R = stat.reactions[ud.node];
      s += `<br>反力 FX ${fmtN(R[0] / 1e3, 2)}  FY ${fmtN(R[1] / 1e3, 2)}  FZ ${fmtN(R[2] / 1e3, 2)} kN`; }
    $("pick").innerHTML = s;
  } else if (ud.elem) {
    const e = ud.elem; let s = `<b>要素 ${e.id}</b> ${e.type}  ${e.n1}→${e.n2}<br>断面 ${e.sec}: ${e.secName}`;
    const d = stat && stat.diagrams && stat.diagrams[e.id];
    if (d) {
      const n = d.x.length - 1, k6 = v => fmtN(v * 1e-6, 2), k3 = v => fmtN(v * 1e-3, 2);
      const mx = a => a.reduce((m, v) => Math.abs(v) > Math.abs(m) ? v : m, 0);
      s += `<table><tr><th></th><th>N</th><th>Qy</th><th>Qz</th><th>My</th><th>Mz</th></tr>`
        + `<tr><td>i端</td><td>${k3(d.N[0])}</td><td>${k3(d.Qy[0])}</td><td>${k3(d.Qz[0])}</td><td>${k6(d.My[0])}</td><td>${k6(d.Mz[0])}</td></tr>`
        + `<tr><td>j端</td><td>${k3(d.N[n])}</td><td>${k3(d.Qy[n])}</td><td>${k3(d.Qz[n])}</td><td>${k6(d.My[n])}</td><td>${k6(d.Mz[n])}</td></tr>`
        + `<tr><td>最大</td><td>${k3(mx(d.N))}</td><td>${k3(mx(d.Qy))}</td><td>${k3(mx(d.Qz))}</td><td>${k6(mx(d.My))}</td><td>${k6(mx(d.Mz))}</td></tr></table>`
        + `<div class="muted">N・Q kN、M kN·m</div>`;
      s += d.has_stress ? `σ最大 ${fmtN(Math.max(...d.sigma), 1)}  τ最大 ${fmtN(Math.max(...d.tau), 2)} N/mm²` : "（断面係数未設定）";
    }
    $("pick").innerHTML = s;
  }
}

function animate() {
  requestAnimationFrame(animate);
  if (modal && modal.modes.length && !stat && $("chkAnimate").checked) { animPhase += 0.05; drawDeformed(Math.sin(animPhase)); }
  controls.update(); renderer.render(scene, camera); placeOverlay();
}

// ---- 数値表（Gen NX の結果表と同じ並び） ----
let resTab = "disp";
function renderResults() {
  const body = $("resBody");
  if (!stat && !modal) { body.innerHTML = "<div class='muted'>解析するとここに数値が出ます。</div>"; return; }
  const lc = stat ? stat.lc : "";
  if (resTab === "disp" && stat) {
    let h = "<table><tr><th>節点</th><th>荷重</th><th>DX (mm)</th><th>DY (mm)</th><th>DZ (mm)</th><th>RX (rad)</th><th>RY (rad)</th><th>RZ (rad)</th></tr>";
    for (const n in stat.disp) { const d = stat.disp[n];
      h += `<tr><td>${n}</td><td>${lc}</td>` + d.map((v, i) => `<td>${i < 3 ? fmtN(v, 4) : v.toExponential(3)}</td>`).join("") + "</tr>"; }
    body.innerHTML = h + "</table>";
  } else if (resTab === "react" && stat) {
    let h = "<table><tr><th>節点</th><th>荷重</th><th>FX (kN)</th><th>FY (kN)</th><th>FZ (kN)</th><th>MX (kN·m)</th><th>MY (kN·m)</th><th>MZ (kN·m)</th></tr>";
    const sum = [0, 0, 0];
    for (const n in stat.reactions) { const d = stat.reactions[n]; for (let i = 0; i < 3; i++) sum[i] += d[i];
      h += `<tr><td>${n}</td><td>${lc}</td>` + d.map((v, i) => `<td>${fmtN(i < 3 ? v / 1e3 : v / 1e6, 3)}</td>`).join("") + "</tr>"; }
    h += `<tr><th>合計</th><td></td>` + sum.map(v => `<th>${fmtN(v / 1e3, 3)}</th>`).join("") + "<td></td><td></td><td></td></tr>";
    body.innerHTML = h + "</table>";
  } else if (resTab === "force" && stat) {
    let h = "<table><tr><th>要素</th><th>荷重</th><th>位置</th><th>軸力 N (kN)</th><th>せん断 Qy (kN)</th><th>せん断 Qz (kN)</th><th>ねじり T (kN·m)</th><th>曲げ My (kN·m)</th><th>曲げ Mz (kN·m)</th><th>σmax (N/mm²)</th></tr>";
    let rows = 0;
    for (const eid in stat.diagrams) { const d = stat.diagrams[eid]; const n = d.x.length - 1;
      for (const [nm, i] of [["I", 0], ["J", n]]) {
        h += `<tr><td>${eid}</td><td>${lc}</td><td>${nm}</td><td>${fmtN(d.N[i] / 1e3, 3)}</td><td>${fmtN(d.Qy[i] / 1e3, 3)}</td><td>${fmtN(d.Qz[i] / 1e3, 3)}</td>`
          + `<td>${fmtN(d.T[i] / 1e6, 3)}</td><td>${fmtN(d.My[i] / 1e6, 3)}</td><td>${fmtN(d.Mz[i] / 1e6, 3)}</td><td>${d.has_stress ? fmtN(d.sigma[i], 1) : "—"}</td></tr>`;
      }
      if (++rows >= 3000) { h += "<tr><td colspan=10>（先頭 3000 要素まで）</td></tr>"; break; }
    }
    body.innerHTML = h + "</table><div class='muted'>符号: N 引張+、My 下端(局所-z)引張+、Mz 局所-y側引張+、Qz=dMy/dx、Qy=dMz/dx。Gen NX の表との符号一致は未照合。</div>";
  } else if (modal) {
    let h = "<table><tr><th>モード</th><th>周期 T (s)</th><th>振動数 (Hz)</th><th>有効質量比 X</th><th>Y</th><th>Z</th></tr>";
    modal.modes.forEach(m => h += `<tr><td>${m.mode}</td><td>${fmtN(m.T, 4)}</td><td>${fmtN(m.f, 3)}</td><td>${fmtN(m.massX * 100, 1)}%</td><td>${fmtN(m.massY * 100, 1)}%</td><td>${fmtN(m.massZ * 100, 1)}%</td></tr>`);
    body.innerHTML = h + "</table>";
  } else body.innerHTML = "<div class='muted'>この表は静的解析後に出ます。</div>";
}

function bindUI() {
  $("btnDemo").onclick = () => loadModel("/api/demo", { name: $("demoSelect").value });
  $("fileSelect").onchange = () => { $("mgtPath").value = $("fileSelect").value; };
  $("btnOpen").onclick = () => { const p = $("mgtPath").value.trim(); if (p) loadModel("/api/open", { path: p }); };
  $("btnTable").onclick = () => { $("results").classList.toggle("hidden"); renderResults(); };
  $("resClose").onclick = () => $("results").classList.add("hidden");
  document.querySelectorAll("#resTabs .tab").forEach(t => t.onclick = () => {
    resTab = t.dataset.t; document.querySelectorAll("#resTabs .tab").forEach(x => x.classList.toggle("sel", x === t)); renderResults();
  });
  $("btnSolve").onclick = async () => {
    $("solveInfo").textContent = "解析中…";
    try {
      stat = await post("/api/solve", { lc: $("lcSelect").value }); modal = null;
      const sumZ = Object.values(stat.reactions).reduce((s, r) => s + r[2], 0);
      $("solveInfo").textContent = `解析完了: ${stat.lc}　反力合計 FZ = ${fmtN(sumZ / 1e3, 3)} kN`;
      drawAll(); renderResults();
    } catch (e) { $("solveInfo").textContent = ""; alert("解析失敗: " + e.message); }
  };
  $("btnModal").onclick = async () => {
    try { modal = await post("/api/modal", { num: parseInt($("numModes").value) }); stat = null; curMode = 0;
      renderModes(); drawAll(); renderResults(); }
    catch (e) { alert("固有値解析失敗: " + e.message); }
  };
  $("modeSelect").onchange = () => { curMode = parseInt($("modeSelect").value); highlightMode(); drawDeformed(); };
  $("scale").oninput = () => { $("scaleVal").textContent = $("scale").value; drawDeformed(); buildOverlay(); };
  $("diagScale").oninput = () => { $("diagScaleVal").textContent = $("diagScale").value; drawDiagram(); buildOverlay(); };
  $("diagComp").onchange = () => { drawDiagram(); buildOverlay(); };
  ["chkDeformed"].forEach(id => $(id).onchange = () => drawAll());
  $("chkReactions").onchange = () => drawReactions();
  ["dispComp", "chkReactVal", "chkDiagVal", "labelMax"].forEach(id => $(id).onchange = () => buildOverlay());
  $("chkNodeIds").onchange = () => drawModel();
}

function renderModes() {
  const sel = $("modeSelect"); sel.innerHTML = "";
  modal.modes.forEach(m => addOpt(sel, m.mode - 1, `${m.mode}次  T=${m.T.toFixed(3)}s`));
  let html = "<tr><th>次</th><th>T[s]</th><th>有効質量X</th><th>Y</th></tr>";
  modal.modes.forEach(m => { html += `<tr data-m="${m.mode - 1}"><td>${m.mode}</td><td>${m.T.toFixed(3)}</td><td>${(m.massX * 100).toFixed(0)}%</td><td>${(m.massY * 100).toFixed(0)}%</td></tr>`; });
  $("modeTable").innerHTML = html;
  $("modeTable").querySelectorAll("tr[data-m]").forEach(tr => tr.onclick = () => { curMode = parseInt(tr.dataset.m); $("modeSelect").value = curMode; highlightMode(); drawDeformed(); });
  highlightMode();
}
function highlightMode() {
  $("modeTable").querySelectorAll("tr[data-m]").forEach(tr => tr.classList.toggle("sel", parseInt(tr.dataset.m) === curMode));
}

init();
