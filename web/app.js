/* framesolver 3D ビューア（three.js, Z-up） */
"use strict";
let scene, camera, renderer, controls, raycaster, mouse;
let model = null, stat = null, modal = null, curMode = 0;
let groupUndeformed, groupDeformed, groupReactions, groupLabels, groupDiagram;
let animPhase = 0;
const $ = id => document.getElementById(id);

function init() {
  const view = $("view");
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1017);
  camera = new THREE.PerspectiveCamera(50, view.clientWidth / view.clientHeight, 1, 1e7);
  camera.up.set(0, 0, 1);
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(view.clientWidth, view.clientHeight);
  view.appendChild(renderer.domElement);
  controls = new THREE.OrbitControls(camera, renderer.domElement);
  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const dir = new THREE.DirectionalLight(0xffffff, 0.6); dir.position.set(1, 1, 2); scene.add(dir);
  scene.add(new THREE.AxesHelper(2000));
  raycaster = new THREE.Raycaster(); raycaster.params.Line.threshold = 60; mouse = new THREE.Vector2();
  groupUndeformed = new THREE.Group(); groupDeformed = new THREE.Group();
  groupReactions = new THREE.Group(); groupLabels = new THREE.Group();
  groupDiagram = new THREE.Group();
  scene.add(groupUndeformed, groupDeformed, groupReactions, groupLabels, groupDiagram);
  window.addEventListener("resize", onResize);
  renderer.domElement.addEventListener("click", onClick);
  animate();
  bindUI();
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
  try {
    model = body === undefined ? await (await fetch(url)).json() : (body ? await post(url, body) : await (await fetch(url)).json());
  } catch (e) { alert("読込失敗: " + e.message); return; }
  stat = null; modal = null; curMode = 0;
  $("modelName").textContent = "モデル: " + model.name;
  const nn = Object.keys(model.nodes).length, ne = model.elements.length;
  let info = `節点 ${nn} / 要素 ${ne} / 支点 ${Object.keys(model.supports).length}`;
  if (model.report && model.report.section_name_failed && Object.keys(model.report.section_name_failed).length)
    info += `<br>諸元未取得の断面: ${Object.keys(model.report.section_name_failed).join(",")}`;
  $("modelInfo").innerHTML = info;
  const sel = $("lcSelect"); sel.innerHTML = "";
  (model.load_cases || []).forEach(lc => { const o = document.createElement("option"); o.value = o.textContent = lc; sel.appendChild(o); });
  $("solveInfo").textContent = ""; $("modeTable").innerHTML = ""; $("modeSelect").innerHTML = "";
  drawModel(); fitView();
}

function V(a) { return new THREE.Vector3(a[0], a[1], a[2]); }

function bounds() {
  const b = new THREE.Box3();
  for (const k in model.nodes) b.expandByPoint(V(model.nodes[k]));
  return b;
}

function fitView() {
  const b = bounds(); const c = new THREE.Vector3(); b.getCenter(c);
  const size = b.getSize(new THREE.Vector3()).length() || 1000;
  controls.target.copy(c);
  camera.position.set(c.x + size * 0.7, c.y - size * 0.9, c.z + size * 0.6);
  camera.near = size / 1000; camera.far = size * 20; camera.updateProjectionMatrix();
}

function clear(g) { while (g.children.length) g.remove(g.children[0]); }

function forceColor(t) { // -1..1 → 青(圧縮)〜赤(引張)
  t = Math.max(-1, Math.min(1, t));
  return t >= 0 ? new THREE.Color(1, 1 - t, 1 - t) : new THREE.Color(1 + t, 1 + t, 1);
}

function drawModel() {
  clear(groupUndeformed); clear(groupLabels);
  const colorByForce = $("chkForce").checked && stat;
  let maxAx = 1;
  if (colorByForce) for (const e of model.elements) { const f = stat.member_forces[e.id]; if (f) maxAx = Math.max(maxAx, Math.abs(f[0][0])); }
  for (const e of model.elements) {
    const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
    let col = e.type === "BEAM" ? 0x8fa3bf : 0xc08f5a;
    if (colorByForce) { const f = stat.member_forces[e.id]; if (f) col = forceColor(-f[0][0] / maxAx).getHex(); }
    const g = new THREE.BufferGeometry().setFromPoints([p1, p2]);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col }));
    line.userData = { elem: e }; groupUndeformed.add(line);
  }
  // 節点
  const b = bounds(); const r = b.getSize(new THREE.Vector3()).length() / 200 || 20;
  for (const k in model.nodes) {
    const isSup = model.supports[k];
    const geo = new THREE.SphereGeometry(isSup ? r * 1.8 : r, 8, 8);
    const mat = new THREE.MeshBasicMaterial({ color: isSup ? 0x2fd08f : 0x5a6b85 });
    const s = new THREE.Mesh(geo, mat); s.position.copy(V(model.nodes[k]));
    s.userData = { node: k }; groupUndeformed.add(s);
  }
  if ($("chkNodeIds").checked) for (const k in model.nodes) groupLabels.add(makeLabel(k, V(model.nodes[k])));
}

function makeLabel(text, pos) {
  const cv = document.createElement("canvas"); cv.width = 128; cv.height = 64;
  const ctx = cv.getContext("2d"); ctx.fillStyle = "#ffd86b"; ctx.font = "32px sans-serif";
  ctx.fillText(text, 8, 40);
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  const b = bounds(); const s = b.getSize(new THREE.Vector3()).length() / 20;
  sp.scale.set(s, s / 2, 1); sp.position.copy(pos); return sp;
}

function drawDeformed(phaseScale) {
  clear(groupDeformed); clear(groupReactions);
  const showDef = ($("chkDeformed").checked && stat) || (modal && modal.modes.length);
  if (!showDef) return;
  const sc = parseFloat($("scale").value);
  let dispOf;
  if (modal && modal.modes.length && !stat) {
    const sh = modal.modes[curMode].shape;
    dispOf = k => sh[k];
  } else if (stat) {
    dispOf = k => stat.disp[k];
  } else return;
  // 変形スケール: モデル寸法に対して正規化
  const b = bounds(); const span = b.getSize(new THREE.Vector3()).length();
  let maxd = 1e-9;
  for (const k in model.nodes) { const d = dispOf(k); maxd = Math.max(maxd, Math.hypot(d[0], d[1], d[2])); }
  const norm = (sc / 100) * (span * 0.15) / maxd * (phaseScale === undefined ? 1 : phaseScale);
  const dpos = {};
  for (const k in model.nodes) {
    const p = model.nodes[k], d = dispOf(k);
    dpos[k] = new THREE.Vector3(p[0] + d[0] * norm, p[1] + d[1] * norm, p[2] + d[2] * norm);
  }
  for (const e of model.elements) {
    const g = new THREE.BufferGeometry().setFromPoints([dpos[e.n1], dpos[e.n2]]);
    groupDeformed.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff5c7a })));
  }
  if (stat && $("chkReactions").checked) drawReactions(span);
  drawDiagram();
}

// 応力図（N/Q/M/σ/τ）を部材に沿って描く
function drawDiagram() {
  clear(groupDiagram);
  const comp = $("diagComp").value;
  if (!comp || !stat || !stat.diagrams) return;
  const b = bounds(); const span = b.getSize(new THREE.Vector3()).length();
  const uscale = parseFloat($("diagScale").value) / 100;
  // 全要素の最大値で正規化
  let maxv = 1e-12;
  for (const eid in stat.diagrams) for (const v of stat.diagrams[eid][comp]) maxv = Math.max(maxv, Math.abs(v));
  const off = span * 0.12 / maxv * uscale;
  // Mz/Qy は局所 y 方向、My/Qz は局所 z 方向にオフセット。N/σ/τ は y 方向。
  const useZ = (comp === "My" || comp === "Qz");
  for (const e of model.elements) {
    const dg = stat.diagrams[e.id]; if (!dg) continue;
    const p1 = V(model.nodes[e.n1]), p2 = V(model.nodes[e.n2]);
    const ax = useZ ? dg.axisZ : dg.axisY;
    const axis = new THREE.Vector3(ax[0], ax[1], ax[2]);
    const dir = p2.clone().sub(p1);
    const xs = dg.x, vals = dg[comp], L = dg.L;
    const pts = [p1.clone()];
    for (let i = 0; i < xs.length; i++) {
      const base = p1.clone().addScaledVector(dir, xs[i] / L);
      pts.push(base.clone().addScaledVector(axis, vals[i] * off));
    }
    pts.push(p2.clone());
    const col = (comp === "sigma" || comp === "tau") ? 0xffc14d : 0x4dd2ff;
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    groupDiagram.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: col })));
    // ハッチ（基線から図形への細線）
    for (let i = 0; i < xs.length; i++) {
      const base = p1.clone().addScaledVector(dir, xs[i] / L);
      const tip = base.clone().addScaledVector(axis, vals[i] * off);
      const gg = new THREE.BufferGeometry().setFromPoints([base, tip]);
      groupDiagram.add(new THREE.Line(gg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.4 })));
    }
  }
}

function drawReactions(span) {
  const L = span * 0.08;
  let maxR = 1;
  for (const k in stat.reactions) { const R = stat.reactions[k]; maxR = Math.max(maxR, Math.hypot(R[0], R[1], R[2])); }
  for (const k in stat.reactions) {
    const R = stat.reactions[k]; const mag = Math.hypot(R[0], R[1], R[2]); if (mag < 1e-6) continue;
    const d = new THREE.Vector3(R[0], R[1], R[2]).normalize();
    const origin = V(model.nodes[k]).addScaledVector(d, -L * mag / maxR);
    groupReactions.add(new THREE.ArrowHelper(d, origin, L * mag / maxR, 0x2fd08f, L * 0.25, L * 0.15));
  }
}

function onClick(ev) {
  const rect = renderer.domElement.getBoundingClientRect();
  mouse.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  mouse.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(mouse, camera);
  const hits = raycaster.intersectObjects(groupUndeformed.children, false);
  if (!hits.length) return;
  const ud = hits[0].object.userData;
  if (ud.node) {
    let s = `節点 ${ud.node}  座標 ${model.nodes[ud.node].map(x => x.toFixed(0)).join(", ")}`;
    if (stat && stat.disp[ud.node]) { const d = stat.disp[ud.node]; s += `<br>変位 ux=${d[0].toExponential(3)} uy=${d[1].toExponential(3)} uz=${d[2].toExponential(3)}`; }
    if (stat && stat.reactions[ud.node]) { const R = stat.reactions[ud.node]; s += `<br>反力 Fx=${R[0].toFixed(1)} Fy=${R[1].toFixed(1)} Fz=${R[2].toFixed(1)}`; }
    $("pick").innerHTML = s;
  } else if (ud.elem) {
    const e = ud.elem; let s = `要素 ${e.id} (${e.type})  節点 ${e.n1}→${e.n2}`;
    if (stat && stat.diagrams && stat.diagrams[e.id]) {
      const d = stat.diagrams[e.id]; const mx = a => Math.max(...a.map(Math.abs));
      s += `<br>N最大 ${mx(d.N).toFixed(1)}  Qy最大 ${mx(d.Qy).toFixed(1)}`;
      s += `<br>Mz最大 ${mx(d.Mz).toFixed(0)}  My最大 ${mx(d.My).toFixed(0)}`;
      if (d.has_stress) s += `<br>σ最大 ${mx(d.sigma).toFixed(1)} N/mm²  τ最大 ${mx(d.tau).toFixed(2)}`;
      else s += `<br>（応力度は断面係数未設定）`;
    } else if (stat && stat.member_forces[e.id]) { const f = stat.member_forces[e.id][0];
      s += `<br>i端 N=${f[0].toFixed(1)} Qy=${f[1].toFixed(1)} Mz=${f[5].toFixed(0)}`; }
    $("pick").innerHTML = s;
  }
}

function animate() {
  requestAnimationFrame(animate);
  if (modal && modal.modes.length && !stat && $("chkAnimate").checked) {
    animPhase += 0.05; drawDeformed(Math.sin(animPhase));
  }
  controls.update(); renderer.render(scene, camera);
}

let resTab = "disp";
function fmt(v, d) { return (v === 0 ? 0 : v).toFixed(d === undefined ? 3 : d); }

function renderResults() {
  const body = $("resBody");
  if (!stat && !modal) { body.innerHTML = "<div class='muted'>解析するとここに数値が出ます。</div>"; return; }
  if (resTab === "disp" && stat) {
    let h = "<table><tr><th>節点</th><th>DX</th><th>DY</th><th>DZ</th><th>RX</th><th>RY</th><th>RZ</th></tr>";
    for (const n in stat.disp) { const d = stat.disp[n];
      h += `<tr><td>${n}</td>` + d.map((v, i) => `<td>${i < 3 ? fmt(v, 4) : v.toExponential(2)}</td>`).join("") + "</tr>"; }
    body.innerHTML = h + "</table><div class='muted'>並進 DX,DY,DZ は mm、回転 RX,RY,RZ は rad</div>";
  } else if (resTab === "react" && stat) {
    let h = "<table><tr><th>節点</th><th>FX</th><th>FY</th><th>FZ</th><th>MX</th><th>MY</th><th>MZ</th></tr>";
    for (const n in stat.reactions) { const d = stat.reactions[n];
      h += `<tr><td>${n}</td>` + d.map(v => `<td>${fmt(v, 1)}</td>`).join("") + "</tr>"; }
    body.innerHTML = h + "</table><div class='muted'>力 N、モーメント N·mm</div>";
  } else if (resTab === "force" && stat) {
    const mx = a => Math.max(...a.map(Math.abs));
    let h = "<table><tr><th>要素</th><th>N最大</th><th>Qy最大</th><th>Qz最大</th><th>My最大</th><th>Mz最大</th><th>σ最大</th><th>τ最大</th></tr>";
    for (const eid in stat.diagrams) { const d = stat.diagrams[eid];
      h += `<tr><td>${eid}</td><td>${fmt(mx(d.N), 1)}</td><td>${fmt(mx(d.Qy), 1)}</td><td>${fmt(mx(d.Qz), 1)}</td>`
        + `<td>${fmt(mx(d.My), 0)}</td><td>${fmt(mx(d.Mz), 0)}</td>`
        + `<td>${d.has_stress ? fmt(mx(d.sigma), 1) : "—"}</td><td>${d.has_stress ? fmt(mx(d.tau), 2) : "—"}</td></tr>`; }
    body.innerHTML = h + "</table><div class='muted'>N·Q は N、M は N·mm、σ·τ は N/mm²（各部材の最大絶対値）</div>";
  } else if (modal) {
    let h = "<table><tr><th>モード</th><th>周期T[s]</th><th>振動数[Hz]</th><th>有効質量X</th><th>Y</th><th>Z</th></tr>";
    modal.modes.forEach(m => h += `<tr><td>${m.mode}</td><td>${fmt(m.T, 4)}</td><td>${fmt(m.f, 3)}</td><td>${fmt(m.massX * 100, 1)}%</td><td>${fmt(m.massY * 100, 1)}%</td><td>${fmt(m.massZ * 100, 1)}%</td></tr>`);
    body.innerHTML = h + "</table>";
  } else body.innerHTML = "<div class='muted'>この表は静的解析後に出ます。</div>";
}

function bindUI() {
  $("btnDemo").onclick = () => loadModel("/api/demo", { name: $("demoSelect").value });
  $("btnTable").onclick = () => { $("results").classList.toggle("hidden"); renderResults(); onResize(); };
  $("resClose").onclick = () => { $("results").classList.add("hidden"); onResize(); };
  document.querySelectorAll("#resTabs .tab").forEach(t => t.onclick = () => {
    resTab = t.dataset.t; document.querySelectorAll("#resTabs .tab").forEach(x => x.classList.toggle("sel", x === t)); renderResults();
  });
  $("btnOpen").onclick = () => { const p = $("mgtPath").value.trim(); if (p) loadModel("/api/open", { path: p }); };
  $("btnSolve").onclick = async () => {
    try { stat = await post("/api/solve", { lc: $("lcSelect").value }); modal = null;
      $("solveInfo").textContent = `解析完了: ${stat.lc}`; drawModel(); drawDeformed(); renderResults(); }
    catch (e) { alert("解析失敗: " + e.message); }
  };
  $("btnModal").onclick = async () => {
    try { modal = await post("/api/modal", { num: parseInt($("numModes").value) }); stat = null; curMode = 0;
      renderModes(); drawModel(); drawDeformed(); renderResults(); }
    catch (e) { alert("固有値解析失敗: " + e.message); }
  };
  $("modeSelect").onchange = () => { curMode = parseInt($("modeSelect").value); highlightMode(); drawDeformed(); };
  $("scale").oninput = () => { $("scaleVal").textContent = $("scale").value; drawDeformed(); };
  $("diagScale").oninput = () => { $("diagScaleVal").textContent = $("diagScale").value; drawDiagram(); };
  $("diagComp").onchange = () => drawDiagram();
  ["chkDeformed", "chkReactions"].forEach(id => $(id).onchange = () => drawDeformed());
  ["chkForce", "chkNodeIds"].forEach(id => $(id).onchange = () => drawModel());
}

function renderModes() {
  const sel = $("modeSelect"); sel.innerHTML = "";
  modal.modes.forEach(m => { const o = document.createElement("option"); o.value = m.mode - 1;
    o.textContent = `${m.mode}次  T=${m.T.toFixed(3)}s`; sel.appendChild(o); });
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
