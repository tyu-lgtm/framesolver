/* framesolver 編集画面（MIDAS Gen NX と同じ操作の流れ）。
 * - 左のペインに入力ダイアログ（Gen NX のツリーメニュー位置に出るダイアログと同じ。「適用」で反映、開いたまま続けて入力）
 * - モデル上でクリック選択、Shift+ドラッグで窓選択、番号指定（1to10 15 のような Gen NX の書き方）
 * - 入力値はステータスバーの単位（力 kN/N、長さ mm/m）。材料の E は N/mm²、断面寸法は mm、質量は t（トン）
 * - 解析後にモデルを変えると解析結果を消す（Gen NX の前処理／後処理モードと同じ）
 */
"use strict";

// ---------------- 単位 ----------------
const inv = (f, v) => v / f(1);
const toL = v => inv(cL, v), toF = v => inv(cF, v), toM = v => inv(cM, v), toW = v => inv(cW, v);
const cQ = v => U().L === "m" ? cF(v) * 1e6 : cF(v);            // 面荷重 N/mm² → F/L²
const toQ = v => inv(cQ, v);
const uQ = () => `${uF()}/${uL()}²`;
const nf = v => (v === null || v === undefined || !isFinite(v)) ? "" : String(Number((+v).toPrecision(8)));
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------------- 番号の書き方（Gen NX: 1to10by2 15） ----------------
function parseIds(t) {
  const out = [];
  for (const tok of String(t || "").split(/[\s,]+/)) {
    if (!tok) continue;
    const m = tok.match(/^(\d+)to(\d+)(?:by(\d+))?$/i);
    if (m) { const a = +m[1], b = +m[2], s = +(m[3] || 1); for (let i = a; i <= b; i += s) out.push(i); }
    else if (/^\d+$/.test(tok)) out.push(+tok);
  }
  return [...new Set(out)];
}
function compress(ids) {
  const a = [...ids].map(Number).sort((x, y) => x - y); const out = [];
  for (let i = 0; i < a.length;) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j - i >= 2 ? `${a[i]}to${a[j]}` : (j > i ? `${a[i]} ${a[j]}` : `${a[i]}`)); i = j + 1; }
  return out.join(" ");
}
function parseSpacing(t) {                     // 3@6000, 8000
  const out = [];
  for (const tok of String(t || "").split(/[\s,]+/)) { if (!tok) continue;
    if (tok.includes("@")) { const [n, v] = tok.split("@"); for (let i = 0; i < +n; i++) out.push(+v); } else out.push(+tok); }
  if (out.some(v => !isFinite(v))) throw new Error("距離の書き方が読めません（例 3@6, 8）");
  return out;
}

// ---------------- 選択 ----------------
const sel = { nodes: new Set(), elems: new Set() };
let pickMode = null;            // { hint, fn(nodeId) }
let downPos = null, rectStart = null, rectRemove = false;

function dragMoved(ev) { return downPos && Math.hypot(ev.clientX - downPos[0], ev.clientY - downPos[1]) > 4; }
function selChanged() {
  const n = sel.nodes.size, e = sel.elems.size;
  $("selInfo").textContent = (n || e) ? `選択 節点 ${n}・要素 ${e}` : "選択 なし";
  drawModel(); buildOverlay();
  if (curDlg && curDlg.onSel) curDlg.onSel();
}
function clearSel() { sel.nodes.clear(); sel.elems.clear(); selChanged(); }
function onPick(ud, ev) {
  if (pickMode) { if (ud.node) { pickMode.fn(+ud.node); return true; } return true; }
  pushSel();
  if (ud.node) { const k = +ud.node; sel.nodes.has(k) ? sel.nodes.delete(k) : sel.nodes.add(k); }
  else if (ud.elem) { const k = ud.elem.id; sel.elems.has(k) ? sel.elems.delete(k) : sel.elems.add(k); }
  selChanged();
  return false;                 // プロパティ表示も続ける
}
function onEmptyClick() { }
function setPick(hint, fn) { pickMode = fn ? { hint, fn } : null; const h = $("pickHint");
  if (fn) { h.textContent = hint + "（Esc で終了）"; h.classList.remove("hidden"); } else h.classList.add("hidden"); }

function bindSelection() {
  const view = $("view");
  view.addEventListener("pointerdown", ev => {
    downPos = [ev.clientX, ev.clientY];
    if (ev.button === 0 && !controls.mode && !pickMode && (selMode === "single" || selMode === "window" || selMode === "window-")) {
      rectStart = [ev.clientX, ev.clientY]; rectRemove = ev.ctrlKey || selMode === "window-";
    }
  }, true);
  window.addEventListener("pointermove", ev => {
    if (!rectStart) return;
    if (Math.hypot(ev.clientX - rectStart[0], ev.clientY - rectStart[1]) < 5 && $("selRect").classList.contains("hidden")) return;
    const r = view.getBoundingClientRect(); const b = $("selRect");
    b.classList.toggle("cross", ev.clientX < rectStart[0]);
    const x1 = Math.min(rectStart[0], ev.clientX) - r.left, y1 = Math.min(rectStart[1], ev.clientY) - r.top;
    b.style.left = x1 + "px"; b.style.top = y1 + "px";
    b.style.width = Math.abs(ev.clientX - rectStart[0]) + "px"; b.style.height = Math.abs(ev.clientY - rectStart[1]) + "px";
    b.classList.remove("hidden");
  });
  window.addEventListener("pointerup", ev => {
    if (!rectStart) return;
    const r = view.getBoundingClientRect();
    const xa = Math.min(rectStart[0], ev.clientX) - r.left, xb = Math.max(rectStart[0], ev.clientX) - r.left;
    const ya = Math.min(rectStart[1], ev.clientY) - r.top, yb = Math.max(rectStart[1], ev.clientY) - r.top;
    const crossing = ev.clientX < rectStart[0];        // Gen NX: 右から左へ = 境界と交差する要素も選択
    const shown = !$("selRect").classList.contains("hidden");
    rectStart = null; $("selRect").classList.add("hidden");
    if (!shown || (xb - xa < 3 && yb - ya < 3)) return;
    const w = view.clientWidth, h = view.clientHeight; const inside = {}, scr = {};
    for (const k in model.nodes) { const q = nodeP(k).project(camera);
      const sx = (q.x + 1) / 2 * w, sy = (1 - q.y) / 2 * h; scr[k] = [sx, sy]; inside[k] = sx >= xa && sx <= xb && sy >= ya && sy <= yb && q.z < 1; }
    pushSel(); const op = rectRemove ? "delete" : "add";
    for (const k in inside) if (inside[k]) sel.nodes[op](+k);
    const box = [[xa, ya], [xb, ya], [xb, yb], [xa, yb]];
    for (const e of model.elements) {
      if (inside[e.n1] && inside[e.n2]) sel.elems[op](e.id);
      else if (crossing && (inside[e.n1] || inside[e.n2] || polyHitsSeg(box, scr[e.n1], scr[e.n2], true))) sel.elems[op](e.id); }
    downPos = [ev.clientX + 99, ev.clientY + 99];          // 直後の click を選択に使わない
    selChanged();
  });
  $("selClear").onclick = clearSel;
  $("btnSelNone").onclick = clearSel;
  $("btnSelAll").onclick = () => { Object.keys(model.nodes).forEach(k => sel.nodes.add(+k)); model.elements.forEach(e => sel.elems.add(e.id)); selChanged(); };
  $("selNodeBtn").onclick = () => { parseIds($("selIds").value).filter(k => model.nodes[k]).forEach(k => sel.nodes.add(k)); selChanged(); };
  $("selElemBtn").onclick = () => { const ids = new Set(model.elements.map(e => e.id)); parseIds($("selIds").value).filter(k => ids.has(k)).forEach(k => sel.elems.add(k)); selChanged(); };
  document.addEventListener("keydown", ev => {
    const typing = /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName);
    if (ev.key === "Escape") { if (pickMode) { setPick(null); if (curDlg && curDlg.onPickEnd) curDlg.onPickEnd(); } else clearSel(); return; }
    if (typing) return;
    if (ev.ctrlKey && ev.key.toLowerCase() === "z") { ev.preventDefault(); undoRedo("/api/undo"); }
    else if (ev.ctrlKey && ev.key.toLowerCase() === "y") { ev.preventDefault(); undoRedo("/api/redo"); }
    else if (ev.ctrlKey && ev.key.toLowerCase() === "s") { ev.preventDefault(); quickSave(); }
    else if (ev.key === "Delete" && (sel.elems.size || sel.nodes.size)) deleteSelection();
  });
  document.addEventListener("keydown", ev => { if (ev.ctrlKey && ev.key.toLowerCase() === "s") ev.preventDefault(); }, true);
}
async function deleteSelection() {
  const ne = sel.elems.size, nn = sel.nodes.size;
  if (!confirm(`選択した${ne ? ` 要素 ${ne} 個` : ""}${nn ? ` 節点 ${nn} 個` : ""} を削除しますか？`)) return;
  if (ne) await cmd("elem_delete", { ids: [...sel.elems], free_nodes: true });
  if (nn) await cmd("node_delete", { ids: [...sel.nodes].filter(k => model.nodes[k]) });
}

// ---------------- サーバーとのやり取り ----------------
function onModelLoaded() { sel.nodes.clear(); sel.elems.clear(); $("selInfo").textContent = "選択 なし"; setPick(null);
  if (curKey && DLG[curKey] && DLG[curKey].keep) openDlg(curKey); }
function applyModel(r) {
  model = r; stat = null; modal = null; gx = null;
  for (const k of [...sel.nodes]) if (!model.nodes[k]) sel.nodes.delete(k);
  const eids = new Set(model.elements.map(e => e.id)); for (const k of [...sel.elems]) if (!eids.has(k)) sel.elems.delete(k);
  $("selInfo").textContent = (sel.nodes.size || sel.elems.size) ? `選択 節点 ${sel.nodes.size}・要素 ${sel.elems.size}` : "選択 なし";
  const first = !applyModel.seen; applyModel.seen = true;
  refreshModelUI(true);
  if (first) setView("auto");                    // 編集中は視点を動かさない（Gen NX と同じ）
  applyModel.hadNodes = Object.keys(model.nodes).length > 0;
}
async function cmd(op, args) {
  try { const r = await post("/api/cmd", { op, args }); applyModel(r); msg(esc(r.message), "ok"); status(r.message);
    if (curDlg && curDlg.after) curDlg.after(); return true; }
  catch (e) { msg("入力エラー: " + esc(e.message), "e"); status("入力エラー"); alert(e.message); return false; }
}
async function undoRedo(url) { try { const r = await post(url, {}); applyModel(r); msg(r.message); if (curKey && DLG[curKey].keep) openDlg(curKey); } catch (e) { msg(e.message, "e"); } }
function updateQuick() { $("qUndo").disabled = !model.can_undo; $("qRedo").disabled = !model.can_redo; }
async function quickSave() { if (model.path) { try { const r = await post("/api/save", { path: model.path }); applyModel(r); msg(r.message, "ok"); } catch (e) { msg(e.message, "e"); } } else openDlg("fileSave"); }

// ---------------- 入力ダイアログ ----------------
let curDlg = null, curKey = null;
const F = id => $("f_" + id);
const val = id => F(id) ? F(id).value : "";
const num = (id, d = 0) => { const v = parseFloat(val(id)); return isFinite(v) ? v : d; };
const fs = (lg, inner) => `<div class="fs"><div class="lg">${lg}</div>${inner}</div>`;
const fr = (k, inner) => `<div class="fr"><label class="k">${k}</label>${inner}</div>`;
const inp = (id, v, u) => `<input id="f_${id}" type="text" class="n" value="${esc(v)}">${u !== undefined ? `<span class="u">${u}</span>` : ""}`;
const selH = (id, opts, v) => `<select id="f_${id}">${opts.map(([a, b]) => `<option value="${esc(a)}"${String(a) === String(v) ? " selected" : ""}>${esc(b)}</option>`).join("")}</select>`;
const chk = (id, label, on) => `<label class="chk2"><input type="checkbox" id="f_${id}"${on ? " checked" : ""}> ${label}</label>`;
const radios = (id, opts, v) => opts.map(([a, b]) => `<label class="chk2"><input type="radio" name="f_${id}" value="${a}"${a === v ? " checked" : ""}> ${b}</label>`).join(" ");
const radioVal = id => { const r = document.querySelector(`input[name=f_${id}]:checked`); return r ? r.value : ""; };
const dofBox = (id, labels, flags) => `<div class="dofs">${labels.map((l, i) => `<label><input type="checkbox" id="f_${id}${i}"${flags && flags[i] === "1" ? " checked" : ""}>${l}</label>`).join("")}</div>`;
const dofVal = id => [0, 1, 2, 3, 4, 5].map(i => F(id + i).checked ? "1" : "0").join("");
const setDof = (id, s) => [0, 1, 2, 3, 4, 5].forEach(i => F(id + i).checked = s[i] === "1");
const matOpts = () => Object.entries(model.materials || {}).map(([k, m]) => [k, `${k}: ${m.name}`]);
const secOpts = () => Object.entries(model.sections || {}).map(([k, s]) => [k, `${k}: ${s.name}`]);
const lcOpts = () => (model.load_cases || []).map(c => [c, c]);
const firstKey = o => Object.keys(o || {})[0] || "";
const TYPES = [["BEAM", "梁要素"], ["TRUSS", "トラス要素"], ["TENSTR", "引張専用（トラス扱い）"], ["COMPTR", "圧縮専用（トラス扱い）"]];
const DIRS = [["global_z", "グローバル Z"], ["global_x", "グローバル X"], ["global_y", "グローバル Y"], ["local_z", "ローカル z"], ["local_y", "ローカル y"], ["local_x", "ローカル x"]];

function showLeft(w) { document.querySelectorAll(".ltab").forEach(b => b.classList.toggle("sel", b.dataset.l === w));
  $("tree").classList.toggle("hidden", w !== "tree"); $("dlg").classList.toggle("hidden", w !== "dlg"); }
function openDlg(key) {
  const d = DLG[key]; if (!d) return;
  setPick(null); curKey = key; showLeft("dlg");
  $("dlgTitle").textContent = d.title;
  const body = $("dlgBody"); body.innerHTML = "";
  curDlg = d.build(body) || {};
  $("dlgApply").style.display = curDlg.apply ? "" : "none";
  $("dlgApply").textContent = curDlg.applyLabel || "適用";
}
function closeDlg() { setPick(null); curDlg = null; curKey = null; showLeft("tree"); }

// 選択中の番号を入力欄に入れる（Gen NX と同じく、選んだものが対象）
function idsField(kind) {
  const label = kind === "n" ? "節点" : "要素";
  return fr(label, `<input id="f_ids" type="text" class="n" value="${compress(kind === "n" ? sel.nodes : sel.elems)}" placeholder="選択 or 1to10">`)
    + `<div class="hint">モデル上で${label}を選んでください（クリック／Shift+ドラッグ）。番号の直接入力も可。</div>`;
}
const syncIds = kind => () => { if (F("ids")) F("ids").value = compress(kind === "n" ? sel.nodes : sel.elems); };
function ids(kind) { const t = parseIds(val("ids")); if (!t.length) throw new Error(`${kind === "n" ? "節点" : "要素"}を選択してください`); return t; }
function wrap(fn) { return async () => { try { await fn(); } catch (e) { alert(e.message); msg("入力エラー: " + esc(e.message), "e"); } }; }

const DLG = {
  // ===== ファイル =====
  fileNew: { title: "新規プロジェクト", build(b) {
    b.innerHTML = fs("新規", fr("名称", inp("name", "無題")) + `<div class="hint">いまのモデルは閉じます（保存していない変更は消えます）。</div>`);
    return { applyLabel: "作成", apply: wrap(async () => { if (!confirm("新しいプロジェクトを作りますか？")) return;
      const r = await post("/api/new", { name: val("name") }); applyModel.seen = false; applyModel(r); onModelLoaded(); msg(r.message, "ok"); openDlg("frameWiz"); }) };
  } },
  fileOpen: { title: "開く", build(b) {
    b.innerHTML = fs("ファイルのパス（.fsj または Gen NX の .mgt）", fr("パス", `<input id="f_path" type="text" value="${esc(model.path || "")}">`))
      + fs("このPCから選ぶ（.fsj）", `<input id="f_file" type="file" accept=".fsj,.json">`);
    F("file").onchange = async () => { const f = F("file").files[0]; if (!f) return;
      try { const r = await post("/api/open_content", { content: await f.text() }); applyModel.seen = false; applyModel(r); onModelLoaded(); msg(`開きました: ${esc(f.name)}`, "ok"); } catch (e) { alert(e.message); } };
    return { applyLabel: "開く", apply: wrap(async () => { await loadModel("/api/open", { path: val("path") }); }) };
  } },
  fileSave: { title: "名前を付けて保存", build(b) {
    const def = model.path || ((window.DOCS || "C:\\Users\\Public\\Documents") + "\\" + (model.name || "無題") + ".fsj");
    b.innerHTML = fs("保存先（.fsj = TecSA のプロジェクト）", fr("パス", `<input id="f_path" type="text" value="${esc(def)}">`))
      + `<div class="hint">JSON 形式のテキストです。<a href="/api/export" download="${esc(model.name || "model")}.fsj">ダウンロードして保存</a> もできます。</div>`;
    return { applyLabel: "保存", apply: wrap(async () => {
      let r; try { r = await post("/api/save", { path: val("path") }); }
      catch (e) { if (!/上書き/.test(e.message) || !confirm(e.message)) throw e; r = await post("/api/save", { path: val("path"), overwrite: true }); }
      applyModel(r); msg(r.message, "ok"); }) };
  } },

  // ===== 構造 =====
  story: { title: "層（剛床）", keep: true, build(b) {
    const rows = (model.stories || []).map((s, i) => `<tr><td><input data-i="${i}" data-k="name" value="${esc(s.name)}"></td><td><input data-i="${i}" data-k="level" value="${nf(cL(s.level))}"></td><td style="text-align:center"><input type="checkbox" data-i="${i}" data-k="rigid"${s.rigid ? " checked" : ""}></td><td><button data-del="${i}">×</button></td></tr>`).join("");
    b.innerHTML = fs("層データ", `<div class="lst"><table><tr><th>名称</th><th>レベル (${uL()})</th><th>剛床</th><th></th></tr>${rows}</table></div>`
      + `<div class="btnrow"><button id="f_auto">層データを自動生成</button><button id="f_addrow">行を追加</button></div>`
      + `<div class="hint">剛床: その層のレベルにある節点の DX・DY・RZ を一体に動かします（Gen NX の剛床）。支点と重なる自由度は支点が優先。自動生成は節点の Z 座標を層とし、最下層は剛床なしにします。</div>`);
    const read = () => [...b.querySelectorAll("tr")].slice(1).map(tr => { const g = k => tr.querySelector(`[data-k=${k}]`);
      return { name: g("name").value, level: toL(parseFloat(g("level").value)), rigid: g("rigid").checked }; });
    F("auto").onclick = () => cmd("story_auto", { rigid: true }).then(() => openDlg("story"));
    F("addrow").onclick = () => { const st = read(); st.push({ name: `${st.length + 1}F`, level: st.length ? st[st.length - 1].level + 3000 : 0, rigid: true });
      model.stories = st; openDlg("story"); };
    b.querySelectorAll("[data-del]").forEach(x => x.onclick = () => { const st = read(); st.splice(+x.dataset.del, 1); model.stories = st; openDlg("story"); });
    return { apply: wrap(async () => { await cmd("story_set", { stories: read() }); openDlg("story"); }) };
  } },
  frameWiz: { title: "立体骨組の自動生成", build(b) {
    const L = uL(), d = v => nf(cL(v));
    b.innerHTML = fs("スパン・階高（Gen NX の距離入力 例: 3@" + d(6000) + ", " + d(8000) + "）",
      fr("X 方向", inp("xs", `2@${d(6000)}`, L)) + fr("Y 方向", inp("ys", `${d(8000)}`, L)) + fr("Z（階高）", inp("zs", `${d(4000)}, ${d(3500)}`, L))
      + fr("原点 X,Y,Z", `<input id="f_x0" class="n" value="0"><input id="f_y0" class="n" value="0"><input id="f_z0" class="n" value="0"><span class="u">${L}</span>`))
      + fs("材料・断面", fr("材料", selH("mat", matOpts(), firstKey(model.materials))) + fr("柱", selH("col", secOpts(), firstKey(model.sections)))
        + fr("X 方向の梁", selH("gx", secOpts(), firstKey(model.sections))) + fr("Y 方向の梁", selH("gy", secOpts(), firstKey(model.sections)))
        + (Object.keys(model.sections || {}).length ? "" : `<div class="hint warn">断面がありません。先に 特性 → 断面 で作ってください。<button id="f_gosec">断面を作る</button></div>`))
      + fs("境界・層", fr("柱脚", selH("base", [["111111", "固定"], ["111000", "ピン"]], "111111")) + chk("rigid", "2 層目以上を剛床にする（層データも作る）", true));
    if (F("gosec")) F("gosec").onclick = () => openDlg("section");
    return { applyLabel: "生成", apply: wrap(async () => {
      const sp = id => parseSpacing(val(id)).map(toL).join(",");
      await cmd("frame_wizard", { xs: sp("xs"), ys: val("ys").trim() ? sp("ys") : "", zs: sp("zs"), x0: toL(num("x0")), y0: toL(num("y0")), z0: toL(num("z0")),
        mat: +val("mat"), col_sec: +val("col"), gx_sec: +val("gx"), gy_sec: +val("gy"), base: val("base"), rigid: F("rigid").checked, stories: F("rigid").checked });
      setView("iso"); }) };
  } },

  // ===== 節点/要素 =====
  nodeAdd: { title: "節点生成", build(b) {
    const L = uL();
    b.innerHTML = fs("座標 (x, y, z)", fr("x", inp("x", 0, L)) + fr("y", inp("y", 0, L)) + fr("z", inp("z", 0, L)))
      + fs("コピー", fr("回数", inp("n", 0)) + fr("間隔 dx", inp("dx", 0, L)) + fr("dy", inp("dy", 0, L)) + fr("dz", inp("dz", 0, L)))
      + chk("merge", "重複節点のマージ", true)
      + `<div class="hint">開始番号は自動（最大番号 + 1）。</div>`;
    return { apply: wrap(() => cmd("node_add", { coords: [[toL(num("x")), toL(num("y")), toL(num("z"))]], merge: F("merge").checked,
      copy: { n: num("n"), dx: toL(num("dx")), dy: toL(num("dy")), dz: toL(num("dz")) } })) };
  } },
  elemAdd: { title: "要素生成", build(b) {
    b.innerHTML = fs("要素タイプ", fr("タイプ", selH("type", TYPES, "BEAM")) + fr("材料", selH("mat", matOpts(), firstKey(model.materials)))
        + fr("断面", selH("sec", secOpts(), firstKey(model.sections))) + fr("β 角", inp("ang", 0, "度")))
      + fs("節点の指定", `<div class="btnrow"><button id="f_click">モデル上で節点を 2 つずつクリック</button></div>`
        + fr("節点番号 i, j", `<input id="f_n1" class="n"><input id="f_n2" class="n">`)
        + `<div class="hint">クリック方式は、続けてクリックすると折れ線状に連続して作ります（Esc で終了）。</div>`)
      + fs("座標で指定（節点も作る）", fr("i 端 x,y,z", `<input id="f_p1" class="n" placeholder="0,0,0"><span class="u">${uL()}</span>`)
        + fr("j 端 x,y,z", `<input id="f_p2" class="n" placeholder="6000,0,0"><span class="u">${uL()}</span>`));
    const common = () => ({ type: val("type"), mat: +val("mat"), sec: +val("sec"), angle: num("ang") });
    let last = null;
    F("click").onclick = () => { last = null; setPick("要素の i 端の節点をクリック", async k => {
      if (last === null) { last = k; setPick(`節点 ${k} から j 端の節点をクリック`, pickMode.fn); return; }
      if (k === last) return;
      if (await cmd("elem_add", Object.assign(common(), { pairs: [[last, k]] }))) { last = k; setPick(`節点 ${k} から次の節点をクリック`, pickMode.fn); } }); };
    return { apply: wrap(async () => {
      if (val("n1") && val("n2")) return cmd("elem_add", Object.assign(common(), { pairs: [[+val("n1"), +val("n2")]] }));
      const pt = t => { const a = t.split(/[,\s]+/).map(Number); if (a.length !== 3 || a.some(v => !isFinite(v))) throw new Error("座標は x,y,z の 3 つ"); return a.map(toL); };
      if (val("p1") && val("p2")) return cmd("elem_add", Object.assign(common(), { coords: [[pt(val("p1")), pt(val("p2"))]] }));
      throw new Error("節点番号 i, j か座標を入れてください（またはクリック方式）"); }) };
  } },
  extrude: { title: "押し出し（節点 → 線要素）", build(b) {
    const L = uL();
    b.innerHTML = fs("対象の節点", idsField("n"))
      + fs("要素属性", fr("タイプ", selH("type", TYPES, "BEAM")) + fr("材料", selH("mat", matOpts(), firstKey(model.materials)))
        + fr("断面", selH("sec", secOpts(), firstKey(model.sections))) + fr("β 角", inp("ang", 0, "度")))
      + fs("生成形式", radios("how", [["eq", "等間隔"], ["any", "任意間隔"]], "eq")
        + fr("dx, dy, dz", `<input id="f_dx" class="n" value="0"><input id="f_dy" class="n" value="0"><input id="f_dz" class="n" value="${nf(cL(3000))}"><span class="u">${L}</span>`)
        + fr("回数", inp("n", 1))
        + fr("任意間隔", inp("dists", "", L)) + fr("方向 (x,y,z)", `<input id="f_vx" class="n" value="0"><input id="f_vy" class="n" value="0"><input id="f_vz" class="n" value="1">`)
        + `<div class="hint">任意間隔の例: 4000, 2@3500（Gen NX と同じ書き方）</div>`);
    return { onSel: syncIds("n"), apply: wrap(() => {
      const a = { ids: ids("n"), type: val("type"), mat: +val("mat"), sec: +val("sec"), angle: num("ang") };
      if (radioVal("how") === "any") Object.assign(a, { dists: parseSpacing(val("dists")).map(toL).join(","), vx: num("vx"), vy: num("vy"), vz: num("vz", 1) });
      else Object.assign(a, { dx: toL(num("dx")), dy: toL(num("dy")), dz: toL(num("dz")), n: num("n", 1) });
      return cmd("elem_extrude", a); }) };
  } },
  elemDel: { title: "要素削除", build(b) {
    b.innerHTML = fs("対象", idsField("e")) + chk("free", "使われなくなった節点も削除", true);
    return { onSel: syncIds("e"), applyLabel: "削除", apply: wrap(async () => { const t = ids("e"); if (confirm(`要素 ${t.length} 個を削除しますか？`)) await cmd("elem_delete", { ids: t, free_nodes: F("free").checked }); }) };
  } },
  elemMod: { title: "要素属性変更", build(b) {
    const keep = [["", "（変更しない）"]];
    b.innerHTML = fs("対象", idsField("e"))
      + fs("変更する項目", fr("材料", selH("mat", keep.concat(matOpts()), "")) + fr("断面", selH("sec", keep.concat(secOpts()), ""))
        + fr("タイプ", selH("type", keep.concat(TYPES), "")) + fr("β 角", inp("ang", "", "度")) + chk("rev", "i 端と j 端を入れ替える（要素座標の向きを反転）", false))
      + `<div class="hint">β 角: 要素座標 x 軸まわりの回転（Gen NX と同じ）。水平材は局所 z が上、柱は局所 z が全体 X。表示 → 要素座標軸 で確認できます。</div>`;
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_modify", { ids: ids("e"), mat: val("mat"), sec: val("sec"), type: val("type"), angle: val("ang"), reverse: F("rev").checked })) };
  } },

  // ===== 特性 =====
  material: { title: "材料", keep: true, build(b) {
    const rows = Object.entries(model.materials || {}).map(([k, m]) => `<tr data-id="${k}"><td>${k}</td><td>${esc(m.name)}</td><td>${nf(m.E)}</td><td>${m.nu}</td><td>${nf(m.wd * 1e6)}</td></tr>`).join("");
    b.innerHTML = fs("材料の一覧（行をクリックで編集）", `<div class="lst"><table><tr><th>番号</th><th>名称</th><th>E (N/mm²)</th><th>ν</th><th>γ (kN/m³)</th></tr>${rows}</table></div>`)
      + fs("材料データ", fr("番号", inp("id", "", "空欄=新規")) + fr("名称", inp("name", "SN400B")) + fr("DB から", `<select id="f_db"><option value="">（選ぶと値が入る）</option></select>`)
        + fr("弾性係数 E", inp("E", 205000, "N/mm²")) + fr("ポアソン比", inp("nu", 0.3)) + fr("単位体積重量", inp("w", 76.98, "kN/m³"))
        + `<div class="hint">単位体積重量は自重と質量（質量密度 = γ/g）に使います。鋼 7.85 t/m³ → 76.98 kN/m³。コンクリートの E は RC 規準式（γ=23、Fc から算定）。</div>`)
      + `<div class="btnrow"><button id="f_del">選んだ材料を削除</button></div>`;
    fetch("/api/matdb").then(r => r.json()).then(j => j.materials.forEach(m => addOpt(F("db"), JSON.stringify(m), `${m.kind}: ${m.name}`)));
    F("db").onchange = () => { if (!val("db")) return; const m = JSON.parse(val("db")); F("name").value = m.name; F("E").value = nf(m.E); F("nu").value = m.nu; F("w").value = nf(m.density * 9806.65 * 1e6); };
    b.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => { const m = model.materials[tr.dataset.id];
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on");
      F("id").value = tr.dataset.id; F("name").value = m.name; F("E").value = nf(m.E); F("nu").value = m.nu; F("w").value = nf(m.wd * 1e6); });
    F("del").onclick = () => { if (val("id")) cmd("material_delete", { id: +val("id") }).then(() => openDlg("material")); };
    return { applyLabel: "追加／変更", apply: wrap(async () => { await cmd("material_set", { id: val("id"), name: val("name"), E: num("E"), nu: num("nu", 0.3), weight: num("w") * 1e-6 }); openDlg("material"); }) };
  } },
  section: { title: "断面", keep: true, build(b) {
    const SH = { H: ["H 形鋼", ["H（せい）", "B（幅）", "tw", "tf"]], B: ["角形鋼管（箱形）", ["H", "B", "tw", "tf"]], P: ["鋼管", ["D（外径）", "t"]],
      SB: ["矩形（RC 梁・柱など）", ["H（せい）", "B（幅）"]], SR: ["円形（中実）", ["D"]], L: ["山形鋼", ["H", "B", "t"]],
      C: ["溝形鋼", ["H", "B", "tw", "tf"]], CC: ["リップ溝形鋼", ["H", "B", "C（リップ）", "t"]], VALUE: ["数値入力", []] };
    const rows = Object.entries(model.sections || {}).map(([k, s]) => `<tr data-id="${k}"><td>${k}</td><td>${esc(s.name)}</td><td>${s.shape ? s.shape[0] : "数値"}</td><td>${nf(s.A)}</td><td>${s.Iy.toExponential(3)}</td><td>${s.Iz.toExponential(3)}</td></tr>`).join("");
    b.innerHTML = fs("断面の一覧（行をクリックで編集）", `<div class="lst"><table><tr><th>番号</th><th>名称</th><th>形状</th><th>A (mm²)</th><th>Iy (mm⁴)</th><th>Iz (mm⁴)</th></tr>${rows}</table></div>`)
      + fs("断面データ（寸法は mm）", fr("番号", inp("id", "", "空欄=新規")) + fr("形状", selH("shape", Object.entries(SH).map(([k, v]) => [k, v[0]]), "H"))
        + `<div id="f_dims"></div>` + fr("名称", inp("name", "", "空欄=自動")) + chk("shear", "せん断変形を考慮（せん断断面積を自動計算）", false)
        + `<div id="f_vals"></div>`
        + `<div class="hint">寸法から A・Iy（強軸）・Iz・J を計算します（フィレット・隅 R は無視、カタログ値と数 % 差）。局所 z がせい方向です。</div>`);
    const dimsUI = (vals) => { const s = val("shape"); const labels = SH[s][1];
      F("dims").innerHTML = labels.map((l, i) => fr(l, `<input id="f_d${i}" class="n" value="${vals ? nf(vals[i]) : ""}"><span class="u">mm</span>`)).join("");
      F("vals").innerHTML = s === "VALUE" ? ["A:mm²", "Iy:mm⁴", "Iz:mm⁴", "J:mm⁴", "Zy:mm³", "Zz:mm³", "Asy:mm²", "Asz:mm²"].map(t => { const [k, u] = t.split(":"); return fr(k, inp("v" + k, "", u)); }).join("") : ""; };
    F("shape").onchange = () => dimsUI(); dimsUI([400, 200, 8, 13]);
    b.querySelectorAll("tr[data-id]").forEach(tr => tr.onclick = () => { const s = model.sections[tr.dataset.id];
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on");
      F("id").value = tr.dataset.id; F("name").value = s.name;
      if (s.shape && SH[s.shape[0]]) { F("shape").value = s.shape[0]; const d = s.shape[1];
        const back = { H: [d[0], d[1], d[2], d[3]], B: [d[0], d[1], d[2], d[3]], P: [d[0], d[1]], SB: [d[0], d[1]], SR: [d[0]], L: [d[0], d[1], d[2]], C: [d[0], d[1], d[2], d[3]], CC: [d[0], d[1], d[4], d[2]] }[s.shape[0]];
        dimsUI(back); }
      else { F("shape").value = "VALUE"; dimsUI(); for (const k of ["A", "Iy", "Iz", "J", "Zy", "Zz", "Asy", "Asz"]) F("v" + k).value = nf(s[k]); }
      F("shear").checked = !!(s.Asy || s.Asz); });
    b.insertAdjacentHTML("beforeend", `<div class="btnrow"><button id="f_del">選んだ断面を削除</button></div>`);
    F("del").onclick = () => { if (val("id")) cmd("section_delete", { id: +val("id") }).then(() => openDlg("section")); };
    return { applyLabel: "追加／変更", apply: wrap(async () => {
      const s = val("shape"); const a = { id: val("id"), shape: s, shear: F("shear").checked };
      if (s === "VALUE") for (const k of ["A", "Iy", "Iz", "J", "Zy", "Zz", "Asy", "Asz"]) a[k] = num("v" + k);
      else { a.dims = SH[s][1].map((_, i) => num("d" + i)); if (a.dims.some(v => !(v > 0))) throw new Error("寸法を全部入れてください");
        const tag = { H: "H", B: "□", P: "P", SB: "SB", SR: "φ", L: "L", C: "[", CC: "C" }[s]; a.name = val("name") || `${tag}-${a.dims.map(nf).join("x")}`; }
      if (!a.name) a.name = val("name") || `断面${val("id") || ""}`;
      await cmd("section_set", a); openDlg("section"); }) };
  } },

  // ===== 境界条件 =====
  support: { title: "支持条件", build(b) {
    b.innerHTML = fs("対象", idsField("n")) + fs("オプション", radios("mode", [["add", "追加"], ["replace", "変更"], ["delete", "削除"]], "add"))
      + fs("支持形式（全体座標）", dofBox("d", ["Dx", "Dy", "Dz", "Rx", "Ry", "Rz"], "111111")
        + `<div class="btnrow"><button data-p="111111">固定</button><button data-p="111000">ピン</button><button data-p="001000">ローラー (Dz)</button><button data-p="111000" data-k="D">D-ALL</button><button data-p="000111" data-k="R">R-ALL</button></div>`)
      + `<div class="hint">支持は画面に六角形で表示します（時計回りに Dx, Dy, Dz, Rx, Ry, Rz、拘束は緑）。追加は既存の拘束に足し、変更は置き換えます。</div>`;
    b.querySelectorAll("[data-p]").forEach(x => x.onclick = () => { const p = x.dataset.p;
      if (x.dataset.k === "D") [0, 1, 2].forEach(i => F("d" + i).checked = true); else if (x.dataset.k === "R") [3, 4, 5].forEach(i => F("d" + i).checked = true); else setDof("d", p); });
    return { onSel: syncIds("n"), apply: wrap(() => cmd("support_set", { ids: ids("n"), flags: dofVal("d"), mode: radioVal("mode") })) };
  } },
  spring: { title: "節点バネ支持", build(b) {
    const kw = `${uF()}/${uL()}`, km = `${uM()}/rad`;
    b.innerHTML = fs("対象", idsField("n")) + fs("オプション", radios("mode", [["add", "追加／変更"], ["delete", "削除"]], "add"))
      + fs("線形バネ（全体座標）", fr("SDx", inp("k0", 0, kw)) + fr("SDy", inp("k1", 0, kw)) + fr("SDz", inp("k2", 0, kw))
        + fr("SRx", inp("k3", 0, km)) + fr("SRy", inp("k4", 0, km)) + fr("SRz", inp("k5", 0, km)))
      + `<div class="hint">反力はバネ力（-k·変位）として反力表に出ます。圧縮専用・多線形バネは未対応。</div>`;
    return { onSel: syncIds("n"), apply: wrap(() => cmd("spring_set", { ids: ids("n"), mode: radioVal("mode"),
      k: [0, 1, 2].map(i => toW(num("k" + i))).concat([3, 4, 5].map(i => toM(num("k" + i)))) })) };
  } },
  release: { title: "梁要素の端部結合条件", build(b) {
    const lab = ["Fx", "Fy", "Fz", "Mx", "My", "Mz"];
    b.innerHTML = fs("対象", idsField("e")) + fs("オプション", radios("mode", [["set", "追加／変更"], ["delete", "削除"]], "set"))
      + fs("i 端（チェック = 解除、要素座標）", dofBox("i", lab, "000000")) + fs("j 端", dofBox("j", lab, "000000"))
      + `<div class="btnrow"><button data-p="000011,000011">ピン－ピン</button><button data-p="000011,000000">ピン－固定</button><button data-p="000000,000011">固定－ピン</button><button data-p="000000,000000">固定－固定</button></div>`
      + `<div class="hint">ピンは要素座標 y・z 軸まわりの曲げ（My・Mz）を解除します（Gen NX と同じ）。部分固定（相対値）は MGT・Gen NX から読んだものだけ対応。</div>`;
    b.querySelectorAll("[data-p]").forEach(x => x.onclick = () => { const [i, j] = x.dataset.p.split(","); setDof("i", i); setDof("j", j); });
    return { onSel: syncIds("e"), apply: wrap(() => cmd("release_set", { ids: ids("e"), i: dofVal("i"), j: dofVal("j"), mode: radioVal("mode") })) };
  } },
  rigid: { title: "剛体連結", keep: true, build(b) {
    const rows = (model.rigid_links || []).map((lk, i) => `<tr><td>${lk.master}</td><td>${compress(lk.slaves)}</td><td>${lk.dofs}</td></tr>`).join("");
    b.innerHTML = fs("代表節点", fr("番号", `<input id="f_m" class="n"><button class="sb" id="f_pickm">クリックで指定</button>`))
      + fs("従属節点", idsField("n"))
      + fs("剛体連結の自由度", dofBox("d", ["DX", "DY", "DZ", "RX", "RY", "RZ"], "111111")
        + `<div class="btnrow"><button data-p="111111">剛体</button><button data-p="110001">X-Y 平面</button><button data-p="011100">Y-Z 平面</button><button data-p="101010">X-Z 平面</button></div>`)
      + fs("入力済み（代表・従属・自由度）", `<div class="lst"><table><tr><th>代表</th><th>従属</th><th>自由度</th></tr>${rows}</table></div>`
        + `<div class="btnrow"><button id="f_del">選んだ従属節点の連結を解除</button></div>`)
      + `<div class="hint">従属節点の自由度を代表節点に従属させます（剛体の動き。Gen NX と同じ）。床全体の一体化は 構造 → 層 の剛床が便利です。</div>`;
    b.querySelectorAll("[data-p]").forEach(x => x.onclick = () => setDof("d", x.dataset.p));
    F("pickm").onclick = () => setPick("代表節点をクリック", k => { F("m").value = k; setPick(null); });
    F("del").onclick = () => cmd("rigid_link_delete", { ids: ids("n") }).then(() => openDlg("rigid"));
    return { onSel: syncIds("n"), apply: wrap(async () => { if (!val("m")) throw new Error("代表節点を指定してください");
      await cmd("rigid_link_add", { master: +val("m"), slaves: ids("n"), dofs: dofVal("d") }); openDlg("rigid"); }) };
  } },

  // ===== 荷重 =====
  cases: { title: "静的荷重ケース", keep: true, build(b) {
    const T = model.case_types || {};
    const rows = (model.case_defs || []).map(c => `<tr data-n="${esc(c.name)}"><td>${esc(c.name)}</td><td>${esc(T[c.type] || c.type)} (${c.type})</td><td>${esc(c.desc)}</td></tr>`).join("");
    b.innerHTML = fs("荷重ケース（行をクリックで編集）", `<div class="lst"><table><tr><th>名称</th><th>タイプ</th><th>説明</th></tr>${rows}</table></div>`)
      + fs("入力", fr("名称", inp("name", "")) + fr("タイプ", selH("type", Object.entries(T).map(([k, v]) => [k, `${v} (${k})`]), "D")) + fr("説明", inp("desc", "")))
      + `<div class="btnrow"><button id="f_add">追加</button><button id="f_mod">変更</button><button id="f_del">削除</button></div>`
      + `<div class="hint">名称を変更すると、その荷重（自重・節点・梁・床・組合せ）も新しい名称に付け替えます。削除はその荷重も消します。</div>`;
    let cur = null;
    b.querySelectorAll("tr[data-n]").forEach(tr => tr.onclick = () => { cur = tr.dataset.n; const c = model.case_defs.find(x => x.name === cur);
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on");
      F("name").value = c.name; F("type").value = c.type; F("desc").value = c.desc; });
    F("add").onclick = wrap(async () => { if ((model.load_cases || []).includes(val("name").trim())) throw new Error("同じ名称があります");
      await cmd("case_set", { name: val("name"), type: val("type"), desc: val("desc") }); openDlg("cases"); });
    F("mod").onclick = wrap(async () => { if (!cur) throw new Error("一覧から選んでください"); await cmd("case_set", { name: val("name"), old: cur, type: val("type"), desc: val("desc") }); openDlg("cases"); });
    F("del").onclick = wrap(async () => { if (!cur) throw new Error("一覧から選んでください"); if (confirm(`荷重ケース ${cur} とその荷重を削除しますか？`)) { await cmd("case_delete", { name: cur }); openDlg("cases"); } });
    return {};
  } },
  selfweight: { title: "自重", keep: true, build(b) {
    const rows = Object.entries(model.loads ? Object.fromEntries(Object.entries(model.loads.cases).filter(([, d]) => d.selfweight)) : {})
      .map(([c, d]) => `<tr data-n="${esc(c)}"><td>${esc(c)}</td><td>${d.selfweight.join(", ")}</td><td>${fmt(cF(d.selfweight_total[2]), dF())}</td></tr>`).join("");
    b.innerHTML = fs("荷重ケース", fr("荷重ケース", selH("lc", lcOpts(), (model.load_cases || [])[0])) + `<div class="hint">荷重ケースは 静的荷重ケース で追加します。</div>`)
      + fs("自重の係数", fr("X", inp("x", 0)) + fr("Y", inp("y", 0)) + fr("Z", inp("z", -1)))
      + fs("入力済み", `<div class="lst"><table><tr><th>荷重ケース</th><th>係数 X,Y,Z</th><th>合計 FZ (${uF()})</th></tr>${rows}</table></div>`
        + `<div class="btnrow"><button id="f_del">選んだ荷重ケースの自重を削除</button></div>`)
      + `<div class="hint">要素の断面積 × 単位体積重量 × 長さを等分布で載荷（Gen NX と同じ）。</div>`;
    F("del").onclick = () => cmd("selfweight", { lc: val("lc"), mode: "delete" }).then(() => openDlg("selfweight"));
    return { apply: wrap(async () => { if (!val("lc")) throw new Error("荷重ケースを先に作ってください"); await cmd("selfweight", { lc: val("lc"), f: [num("x"), num("y"), num("z")] }); openDlg("selfweight"); }) };
  } },
  nodalLoad: { title: "節点荷重", build(b) {
    b.innerHTML = fs("荷重ケース", fr("荷重ケース", selH("lc", lcOpts(), $("lcSelect").value)))
      + fs("オプション", radios("mode", [["add", "追加"], ["replace", "変更"], ["delete", "削除"]], "add"))
      + fs("対象", idsField("n"))
      + fs("節点荷重（全体座標）", fr("FX", inp("f0", 0, uF())) + fr("FY", inp("f1", 0, uF())) + fr("FZ", inp("f2", 0, uF()))
        + fr("MX", inp("f3", 0, uM())) + fr("MY", inp("f4", 0, uM())) + fr("MZ", inp("f5", 0, uM())))
      + `<div class="hint">符号は全体座標の向き（下向きは FZ が負）。</div>`;
    return { onSel: syncIds("n"), apply: wrap(() => { if (!val("lc")) throw new Error("荷重ケースを先に作ってください");
      return cmd("nodal_load", { lc: val("lc"), ids: ids("n"), mode: radioVal("mode"), f: [0, 1, 2].map(i => toF(num("f" + i))).concat([3, 4, 5].map(i => toM(num("f" + i)))) }); }) };
  } },
  beamLoad: { title: "梁要素荷重〈要素〉", build(b) {
    b.innerHTML = fs("荷重ケース", fr("荷重ケース", selH("lc", lcOpts(), $("lcSelect").value)))
      + fs("オプション", radios("mode", [["add", "追加"], ["replace", "変更"], ["delete", "削除"]], "add"))
      + fs("対象", idsField("e"))
      + fs("荷重タイプ", fr("タイプ", selH("type", [["UNIFORM", "等分布荷重"], ["LINEAR", "台形分布荷重（部分等分布を含む）"], ["POINT", "集中荷重"]], "UNIFORM"))
        + fr("方向", selH("dir", DIRS, "global_z")) + chk("proj", "投影（グローバル方向の分布荷重を投影長さで載荷）", false))
      + fs("値", radios("rel", [["1", "相対値（要素長さに対する比）"], ["0", "絶対値"]], "1")
        + fr("x1", inp("x1", 0)) + fr("x2", inp("x2", 1)) + fr("w1 / P", `<input id="f_w1" class="n" value="${nf(cW(-10))}"><span class="u" id="f_u1">${uW()}</span>`)
        + fr("w2", `<input id="f_w2" class="n" value="${nf(cW(-10))}"><span class="u">${uW()}</span>`))
      + `<div class="hint">位置は i 端から（相対値 0〜1、または絶対値 ${uL()}）。等分布は位置を使わず全長。集中は x1 の位置に P。重力方向は負。</div>`;
    const upd = () => { const t = val("type"); F("u1").textContent = t === "POINT" ? uF() : uW(); };
    F("type").onchange = upd; upd();
    return { onSel: syncIds("e"), apply: wrap(() => { if (!val("lc")) throw new Error("荷重ケースを先に作ってください");
      const t = val("type"), rel = radioVal("rel") === "1"; const pos = v => rel ? v : toL(v);
      return cmd("beam_load", { lc: val("lc"), ids: ids("e"), mode: radioVal("mode"), type: t, dir: val("dir"), proj: F("proj").checked, rel,
        a: pos(num("x1")), b: pos(num("x2", 1)), w: t === "POINT" ? toF(num("w1")) : toW(num("w1")), w2: toW(num("w2")) }); }) };
  } },
  floorType: { title: "床荷重タイプの設定", keep: true, build(b) {
    const rows = Object.entries(model.floor_types || {}).map(([k, t]) => `<tr data-n="${esc(k)}"><td>${esc(k)}</td><td>${t.items.map(([c, q]) => `${esc(c)} ${fmtS(cQ(q))}`).join("、")}</td><td>${esc(t.desc)}</td></tr>`).join("");
    const lcs = lcOpts();
    const line = (i, c, q) => `<div class="fr">${selH("c" + i, [["", "（なし）"]].concat(lcs), c)}<input id="f_q${i}" class="n" value="${q === "" ? "" : nf(cQ(q))}"><span class="u">${uQ()}</span></div>`;
    b.innerHTML = fs("床荷重タイプ（行をクリックで編集）", `<div class="lst"><table><tr><th>名称</th><th>荷重ケース 値</th><th>説明</th></tr>${rows}</table></div>`)
      + fs("入力", fr("名称", inp("name", "事務室")) + fr("説明", inp("desc", ""))
        + `<div class="hint">荷重ケースと床荷重（単位面積あたり、荷重方向の成分。GZ で重力方向は負 = Gen NX と同じ）</div>`
        + [0, 1, 2, 3, 4].map(i => line(i, i === 0 ? ((model.load_cases || [])[0] || "") : "", i === 0 ? -0.003 : "")).join(""))
      + `<div class="btnrow"><button id="f_del">選んだタイプを削除</button></div>`;
    let cur = null;
    b.querySelectorAll("tr[data-n]").forEach(tr => tr.onclick = () => { cur = tr.dataset.n; const t = model.floor_types[cur];
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on");
      F("name").value = cur; F("desc").value = t.desc || "";
      for (let i = 0; i < 5; i++) { const it = t.items[i]; F("c" + i).value = it ? it[0] : ""; F("q" + i).value = it ? nf(cQ(it[1])) : ""; } });
    F("del").onclick = () => { if (cur && confirm(`床荷重タイプ ${cur} と、その床荷重の指定を削除しますか？`)) cmd("floor_type_delete", { name: cur }).then(() => openDlg("floorType")); };
    return { applyLabel: "追加／変更", apply: wrap(async () => {
      const items = []; for (let i = 0; i < 5; i++) if (val("c" + i) && val("q" + i) !== "") items.push([val("c" + i), toQ(num("q" + i))]);
      if (!items.length) throw new Error("荷重ケースと値を入れてください（荷重ケースは 静的荷重ケース で作ります）");
      await cmd("floor_type_set", { name: val("name"), desc: val("desc"), items, old: cur }); openDlg("floorType"); }) };
  } },
  floorLoad: { title: "床荷重の指定", keep: true, build(b) {
    const rows = (model.floor_loads || []).map((f, i) => `<tr data-i="${i}"><td>${i + 1}</td><td>${esc(f.type)}</td><td>${f.dist}方向</td><td>${f.nodes.join(", ")}</td></tr>`).join("");
    b.innerHTML = fs("床荷重タイプ", fr("タイプ", selH("type", Object.keys(model.floor_types || {}).map(k => [k, k]), firstKey(model.floor_types)))
        + (Object.keys(model.floor_types || {}).length ? "" : `<div class="hint warn">床荷重タイプがありません。<button id="f_goft">床荷重タイプを設定</button></div>`))
      + fs("分布形式", radios("dist", [["2", "2 方向"], ["1", "1 方向"]], "2") + fr("載荷角度 A1", inp("ang", 0, "度"))
        + fr("荷重方向", selH("dir", [["GZ", "グローバル Z"], ["GX", "グローバル X"], ["GY", "グローバル Y"], ["LZ", "ローカル z（床面の法線）"]], "GZ"))
        + chk("proj", "投影", false) + chk("excl", "載荷領域内の内部要素は含まない", false))
      + fs("載荷領域の角の節点（順番に）", fr("節点", `<input id="f_nodes" class="n" placeholder="例 1 2 5 4">`)
        + `<div class="btnrow"><button id="f_pick">角の節点を順にクリック</button><button id="f_clr">クリア</button></div>`
        + `<div class="hint">指定順で床座標が決まります（1→2 が x、右ねじで z）。2 方向: 長方形は 45° 線、三角形は内心、その他は図心で分配。1 方向は A1 の向きに渡します。内部の梁で囲まれた区画ごとに分配します。</div>`)
      + fs("入力済み（行をクリックで選択）", `<div class="lst"><table><tr><th>#</th><th>タイプ</th><th>分布</th><th>節点</th></tr>${rows}</table></div>`
        + `<div class="btnrow"><button id="f_del">選んだ床荷重を削除</button></div>`);
    if (F("goft")) F("goft").onclick = () => openDlg("floorType");
    const done = () => { setPick(null); };
    F("pick").onclick = () => { F("nodes").value = ""; setPick("載荷領域の角の節点を順にクリック（3 つ以上、Esc で終了）", k => {
      const lst = F("nodes").value.trim().split(/\s+/).filter(Boolean).map(Number);
      if (lst[lst.length - 1] === k) return; lst.push(k); F("nodes").value = lst.join(" "); }); };
    F("clr").onclick = () => { F("nodes").value = ""; };
    let cur = null;
    b.querySelectorAll("tr[data-i]").forEach(tr => tr.onclick = () => { cur = +tr.dataset.i; b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on"); });
    F("del").onclick = () => { if (cur !== null) cmd("floor_load_delete", { index: [cur] }).then(() => openDlg("floorLoad")); };
    return { onPickEnd: done, apply: wrap(async () => {
      const nodes = F("nodes").value.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (nodes.length < 3) throw new Error("角の節点を 3 つ以上、順番に指定してください");
      if (!val("type")) throw new Error("床荷重タイプを先に設定してください");
      setPick(null);
      await cmd("floor_load_add", { type: val("type"), nodes, dist: +radioVal("dist"), angle: num("ang"), dir: val("dir"), proj: F("proj").checked, exclude_inner: F("excl").checked });
      openDlg("floorLoad"); }) };
  } },
  nodalMass: { title: "節点質量", build(b) {
    b.innerHTML = fs("対象", idsField("n")) + fs("オプション", radios("mode", [["add", "追加／変更"], ["delete", "削除"]], "add"))
      + fs("並進質量", fr("mX", inp("mx", 0, "t")) + fr("mY", inp("my", 0, "t")) + fr("mZ", inp("mz", 0, "t")))
      + `<div class="hint">質量は t（トン = kN·s²/m）。固有値解析に使います。</div>`;
    return { onSel: syncIds("n"), apply: wrap(() => cmd("nodal_mass", { ids: ids("n"), mode: radioVal("mode"), m: [num("mx"), num("my"), num("mz")] })) };
  } },
  loadMass: { title: "荷重を質量に変換", keep: true, build(b) {
    const lm = model.load_mass || { items: [], dirs: [true, true, false] };
    const line = (i, c, f) => `<div class="fr">${selH("c" + i, [["", "（なし）"]].concat(lcOpts()), c)}<input id="f_k${i}" class="n" value="${f}"><span class="u">倍</span></div>`;
    b.innerHTML = fs("自重", chk("sw", "自重を質量に変換（X, Y, Z）", model.selfweight_mass))
      + fs("質量方向", chk("dx", "X", lm.dirs[0]) + " " + chk("dy", "Y", lm.dirs[1]) + " " + chk("dz", "Z", lm.dirs[2]))
      + fs("荷重ケース / 係数", [0, 1, 2, 3, 4].map(i => line(i, lm.items[i] ? lm.items[i][0] : "", lm.items[i] ? lm.items[i][1] : 1)).join(""))
      + `<div class="hint">指定した荷重ケースの鉛直（全体 Z）成分を g で割って節点の質量にします（梁荷重・床荷重は両端へ配分）。自重は含めません（Gen NX と同じ。自重は上のチェックで）。</div>`;
    return { apply: wrap(async () => {
      const items = []; for (let i = 0; i < 5; i++) if (val("c" + i)) items.push([val("c" + i), num("k" + i, 1)]);
      await cmd("mass_options", { selfweight_mass: F("sw").checked, load_mass: { items, dirs: [F("dx").checked, F("dy").checked, F("dz").checked] } }); openDlg("loadMass"); }) };
  } },

  // ===== 結果 =====
  combo: { title: "荷重組合せ", keep: true, build(b) {
    const defs = model.combo_defs || {};
    const rows = Object.entries(defs).map(([k, c]) => `<tr data-n="${esc(k)}"><td>${esc(k)}</td><td>${c.items.map(([l, f]) => `${f}×${esc(l)}`).join(" + ")}</td></tr>`).join("");
    const opts = [["", "（なし）"]].concat(lcOpts().map(([a]) => [a, a + "（ST）"]), Object.keys(defs).map(k => [k, k + "（CB）"]));
    const line = (i) => `<div class="fr">${selH("c" + i, opts, "")}<input id="f_k${i}" class="n" value="1.0"><span class="u">係数</span></div>`;
    b.innerHTML = fs("荷重組合せ（行をクリックで編集）", `<div class="lst"><table><tr><th>名称</th><th>内容</th></tr>${rows}</table></div>`)
      + fs("入力", fr("名称", inp("name", "")) + fr("タイプ", selH("type", [["ADD", "追加（線形の重ね合わせ）"]], "ADD"))
        + [0, 1, 2, 3, 4, 5].map(line).join(""))
      + `<div class="btnrow"><button id="f_del">選んだ組合せを削除</button></div>`
      + `<div class="hint">結果は各荷重ケースの結果 × 係数の和（Gen NX の「追加」）。エンベロープ・SRSS は未対応。</div>`;
    let cur = null;
    b.querySelectorAll("tr[data-n]").forEach(tr => tr.onclick = () => { cur = tr.dataset.n; const c = defs[cur];
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on");
      F("name").value = cur; for (let i = 0; i < 6; i++) { F("c" + i).value = c.items[i] ? c.items[i][0] : ""; F("k" + i).value = c.items[i] ? c.items[i][1] : 1; } });
    F("del").onclick = () => { if (cur) cmd("combo_delete", { name: cur }).then(() => openDlg("combo")); };
    return { applyLabel: "追加／変更", apply: wrap(async () => { if (!val("name").trim()) throw new Error("名称を入れてください");
      const items = []; for (let i = 0; i < 6; i++) if (val("c" + i)) items.push([val("c" + i), num("k" + i, 1)]);
      await cmd("combo_set", { name: val("name"), type: val("type"), items, old: cur }); openDlg("combo"); }) };
  } },
};

// ---------------- ツリーメニュー（作業ツリー） ----------------
function buildTree() {
  const t = $("tree"); t.innerHTML = "";
  const add = (lv, text, cnt, act, isFolder) => { const d = document.createElement("div"); d.className = "tnode"; d.style.setProperty("--lv", lv);
    d.innerHTML = `<span class="tw">${isFolder ? "▼" : ""}</span>${text}${cnt !== undefined && cnt !== null ? `<span class="cnt">(${cnt})</span>` : ""}`;
    if (act) d.onclick = () => { document.querySelectorAll(".tnode.sel").forEach(x => x.classList.remove("sel")); d.classList.add("sel"); act(); };
    t.appendChild(d); };
  const dlg = k => () => openDlg(k);
  const L = model.loads || { cases: {}, combos: {} };
  add(0, "構造解析", null, null, true);
  add(1, `単位系: ${uF()}, ${uL()}（内部 N, mm）`);
  add(1, "構造", null, null, true);
  add(2, "節点", Object.keys(model.nodes).length, dlg("nodeAdd"));
  add(2, "要素", model.elements.length, dlg("elemAdd"));
  add(2, "材料", Object.keys(model.materials || {}).length, dlg("material"));
  for (const [k, m] of Object.entries(model.materials || {})) add(3, `${k}: ${esc(m.name)}`, null, dlg("material"));
  add(2, "断面", Object.keys(model.sections || {}).length, dlg("section"));
  for (const [k, s] of Object.entries(model.sections || {})) add(3, `${k}: ${esc(s.name)}`, model.elements.filter(e => e.sec === +k).length, () => {
    sel.elems.clear(); model.elements.filter(e => e.sec === +k).forEach(e => sel.elems.add(e.id)); selChanged(); });
  add(2, "層", (model.stories || []).length, dlg("story"));
  add(1, "境界条件", null, null, true);
  add(2, "支持条件", Object.keys(model.supports).length, dlg("support"));
  add(2, "節点バネ支持", Object.keys(model.springs || {}).length, dlg("spring"));
  add(2, "梁要素の端部結合条件", model.elements.filter(e => e.ri !== "000000" || e.rj !== "000000").length, dlg("release"));
  add(2, "剛体連結", (model.rigid_links || []).reduce((s, l) => s + l.slaves.length, 0), dlg("rigid"));
  add(2, "剛床", (model.stories || []).filter(s => s.rigid).length, dlg("story"));
  add(1, "静的荷重", null, null, true);
  add(2, "荷重ケース", (model.load_cases || []).length, dlg("cases"));
  for (const [c, d] of Object.entries(L.cases)) {
    const n = d.nodal.length + d.beam.length + (d.selfweight ? 1 : 0);
    add(3, `${esc(c)}${d.selfweight ? "（自重）" : ""}`, n, () => selectLc(c));
  }
  add(2, "床荷重", (model.floor_loads || []).length, dlg("floorLoad"));
  add(2, "節点質量", Object.keys(model.nodal_masses || {}).length, dlg("nodalMass"));
  add(1, "結果", null, null, true);
  add(2, "荷重組合せ", Object.keys(L.combos).length, dlg("combo"));
  for (const c of Object.keys(L.combos)) add(3, esc(c), null, () => selectLc(c));
  add(2, "変位", null, () => showTab("disp")); add(2, "反力", null, () => showTab("react"));
  add(2, "梁要素の断面力", null, () => showTab("force")); add(2, "固有値", null, () => showTab("modes"));
}

// ---------------- 境界条件・床荷重・要素座標軸の描画 ----------------
function drawExtras() {
  if (!G.extra) { G.extra = new THREE.Group(); scene.add(G.extra); }
  clear(G.extra);
  const S = span();
  if ($("chkBndr").checked) {
    for (const lk of model.rigid_links || []) for (const s of lk.slaves) {
      if (!model.nodes[s] || !model.nodes[lk.master]) continue;
      const g = new THREE.BufferGeometry().setFromPoints([nodeP(lk.master), nodeP(s)]);
      const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0x9333ea, dashSize: S / 150, gapSize: S / 200 })); l.computeLineDistances(); G.extra.add(l);
    }
    const tol = Math.max(1e-3, 1e-6 * S);
    for (const st of model.stories || []) {
      if (!st.rigid) continue;
      const pts = Object.values(model.nodes).filter(p => Math.abs(p[2] - st.level) <= tol).map(p => [p[0], p[1]]);
      const hull = convexHull(pts); if (hull.length < 3) continue;
      const shape = new THREE.Shape(hull.map(p => new THREE.Vector2(p[0], p[1])));
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
      mesh.position.z = st.level; G.extra.add(mesh);
    }
    const SP = new SegBatch();
    for (const k in model.springs || {}) {                  // バネ: 節点の下にジグザグ
      const p = nodeP(k), h = S / 40, w = h / 4; const pts = [p.clone()];
      for (let i = 1; i <= 6; i++) pts.push(p.clone().add(new THREE.Vector3(i % 2 ? w : -w, 0, -h * i / 7)));
      pts.push(p.clone().add(new THREE.Vector3(0, 0, -h))); SP.poly(pts, 0x7c3aed);
    }
    SP.flush(G.extra);
  }
  // 床荷重の載荷領域（表示中の荷重ケースに含まれるものを強調）
  if ($("chkLoads").checked) {
    const lc = $("lcSelect").value; const terms = new Set(loadTerms(lc).map(t => t[0]));
    for (const fl of model.floor_loads || []) {
      const ft = (model.floor_types || {})[fl.type]; if (!ft || fl.nodes.some(k => !model.nodes[k])) continue;
      const on = ft.items.some(([c]) => terms.has(c));
      const P = fl.nodes.map(k => nodeP(k)); P.push(P[0].clone());
      const g = new THREE.BufferGeometry().setFromPoints(P);
      const l = new THREE.Line(g, new THREE.LineDashedMaterial({ color: on ? 0xea580c : 0xbbbbbb, dashSize: S / 120, gapSize: S / 240 })); l.computeLineDistances(); G.extra.add(l);
      if (on && P.length >= 4) {                      // 面（三角形の扇で塗る）
        const geo = new THREE.BufferGeometry(); const v = [];
        for (let i = 1; i < P.length - 2; i++) v.push(...P[0].toArray(), ...P[i].toArray(), ...P[i + 1].toArray());
        geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        G.extra.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.10, side: THREE.DoubleSide, depthWrite: false })));
      }
    }
    // 床荷重から梁へ分配した荷重（台形・三角形）
    const Lref = S * 0.05;
    let maxW = 1e-12; const fb = [];
    for (const [c, fac] of loadTerms(lc)) { const d = model.loads && model.loads.cases[c]; if (!d || !d.floor_beam) continue;
      for (const b of d.floor_beam) { fb.push([b, fac]); maxW = Math.max(maxW, Math.abs(b.w * fac), Math.abs(b.w2 * fac)); } }
    const em = elemMap(); const FB = new SegBatch();
    for (const [b, fac] of fb) { const e = em[b.elem]; if (!e) continue;
      const p1 = nodeP(e.n1), p2 = nodeP(e.n2), L = p1.distanceTo(p2);
      const dv = { global_x: new THREE.Vector3(1, 0, 0), global_y: new THREE.Vector3(0, 1, 0), global_z: new THREE.Vector3(0, 0, 1) }[b.dir] || new THREE.Vector3(0, 0, 1);
      const at = s => p1.clone().lerp(p2, s / L);
      const t1 = at(b.a).addScaledVector(dv, -Math.sign(b.w * fac || 1) * Lref * Math.abs(b.w * fac) / maxW);
      const t2 = at(b.b).addScaledVector(dv, -Math.sign(b.w2 * fac || 1) * Lref * Math.abs(b.w2 * fac) / maxW);
      FB.poly([at(b.a), t1, t2, at(b.b)], 0xf97316);
    }
    FB.flush(G.extra, 0.8);
  }
  if ($("chkAxes").checked) {
    const s = S / 45;
    const AX = new SegBatch();
    for (const e of model.elements) { const p1 = nodeP(e.n1), p2 = nodeP(e.n2); const c = p1.clone().lerp(p2, 0.5); const ax = localAxes(p1, p2, e.angle || 0);
      AX.arrow(c, c.clone().addScaledVector(ax.x, s), 0xdc2626, s * 0.3); AX.arrow(c, c.clone().addScaledVector(ax.y, s), 0x16a34a, s * 0.3); AX.arrow(c, c.clone().addScaledVector(ax.z, s), 0x2563eb, s * 0.3); }
    AX.flush(G.extra);
  }
}
function convexHull(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// 支持条件の六角形（時計回りに Dx, Dy, Dz, Rx, Ry, Rz。拘束 = 緑）— Gen NX と同じ表し方
function hexSvg(f) {
  const r = 8, c = 9; let s = `<svg width="13" height="13" viewBox="0 0 18 18">`;
  for (let i = 0; i < 6; i++) { const a1 = (-90 + 60 * i) * Math.PI / 180, a2 = (-30 + 60 * i) * Math.PI / 180;
    s += `<path d="M${c},${c} L${(c + r * Math.cos(a1)).toFixed(2)},${(c + r * Math.sin(a1)).toFixed(2)} L${(c + r * Math.cos(a2)).toFixed(2)},${(c + r * Math.sin(a2)).toFixed(2)} Z" fill="${f[i] ? "#16a34a" : "#ffffff"}" stroke="#14532d" stroke-width="0.8"/>`; }
  return s + "</svg>";
}
function extraLabels() {
  if ($("chkBndr").checked) {
    const keys = Object.keys(model.supports); const lim = keys.length > 3000 ? 0 : keys.length;
    for (const k of keys.slice(0, lim)) addLabel(nodeP(k), hexSvg(model.supports[k]), "lb-sup");
    for (const k in model.springs || {}) addLabel(nodeP(k).add(new THREE.Vector3(0, 0, -span() / 40)), "バネ", "lb-bnd");
    for (const st of model.stories || []) if (st.rigid) {
      const pts = Object.values(model.nodes).filter(p => Math.abs(p[2] - st.level) <= Math.max(1e-3, 1e-6 * span()));
      if (pts.length) { const mx = Math.min(...pts.map(p => p[0])), my = Math.min(...pts.map(p => p[1]));
        addLabel(new THREE.Vector3(mx, my, st.level), `${esc(st.name)} 剛床`, "lb-bnd"); } }
  }
  if ($("chkSecName").checked && model.elements.length <= 1500)
    for (const e of model.elements) addLabel(nodeP(e.n1).lerp(nodeP(e.n2), 0.5), esc(e.secName), "lb-sec");
  if ($("chkLoads").checked && $("chkLoadVal").checked) {
    const lc = $("lcSelect").value; const terms = loadTerms(lc);
    for (const fl of model.floor_loads || []) {
      const ft = (model.floor_types || {})[fl.type]; if (!ft || fl.nodes.some(k => !model.nodes[k])) continue;
      const vals = []; for (const [c, fac] of terms) for (const [lc2, q] of ft.items) if (lc2 === c) vals.push(q * fac);
      if (!vals.length) continue;
      const cen = new THREE.Vector3(); fl.nodes.forEach(k => cen.add(nodeP(k))); cen.multiplyScalar(1 / fl.nodes.length);
      addLabel(cen, `${esc(fl.type)} ${fl.dir} ${fmtS(cQ(vals.reduce((a, b) => a + b, 0)))} ${uQ()}`, "lb-floor");
    }
  }
}

// ---------------- 初期化 ----------------
function bindEdit() {
  document.querySelectorAll("[data-dlg]").forEach(b => b.onclick = () => openDlg(b.dataset.dlg));
  document.querySelectorAll("[data-tbl]").forEach(b => b.onclick = () => { if (LAY.bhide || LAY.bh < 250) { LAY.bhide = false; LAY.bh = Math.max(LAY.bh, Math.round($("center").clientHeight * 0.5)); applyLayout(); } showTab(b.dataset.tbl); });
  document.querySelectorAll(".ltab").forEach(b => b.onclick = () => showLeft(b.dataset.l));
  $("dlgApply").onclick = () => curDlg && curDlg.apply && curDlg.apply();
  $("dlgClose").onclick = closeDlg;
  $("qUndo").onclick = () => undoRedo("/api/undo"); $("qRedo").onclick = () => undoRedo("/api/redo");
  $("qSave").onclick = quickSave; $("btnSaveR").onclick = quickSave;
  fetch("/api/files").then(r => r.json()).then(j => { window.DOCS = j.docs; });
  bindSelection();
}
window.addEventListener("load", bindEdit);

// =====================================================================
// Gen NX の 節点/要素 編集（コピー/移動・回転・ミラー・分割・マージ・交差点で要素分割・番号整列）
// =====================================================================
const startRow = (kind) => fr(kind === "n" ? "開始節点番号" : "開始番号", `<input id="f_nstart" class="n" placeholder="自動（最大+1）">`
  + (kind === "e" ? `<input id="f_estart" class="n" placeholder="要素 自動">` : ""));
const starts = () => ({ nstart: val("nstart") || undefined, estart: F("estart") ? (val("estart") || undefined) : undefined });
const optsRow = (kind, mode) => chk("merge", "重複節点のマージ", true) + " " + chk("intersect", "交差点で要素分割", true) + " "
  + (kind === "n" ? chk("cattr", "節点属性のコピー（支持・荷重・質量）", true)
    : chk("cnattr", "節点属性のコピー", false) + " " + chk("ceattr", "要素属性のコピー（端部結合・梁荷重）", true) + " " + chk("free", "自由節点の削除（移動のとき）", true));
const optVals = (kind) => kind === "n" ? { merge: F("merge").checked, intersect: F("intersect").checked, copy_attr: F("cattr").checked }
  : { intersect: F("intersect").checked, copy_node_attr: F("cnattr").checked, copy_elem_attr: F("ceattr").checked, free_delete: F("free").checked };
function xformDlg(kind, xf) {
  const tgt = kind === "n" ? "節点" : "要素";
  const title = { translate: `${tgt}コピー/移動`, rotate: `${tgt}回転`, mirror: `${tgt}ミラー` }[xf];
  return { title, build(b) {
    const L = uL(); let body = "";
    if (xf === "translate") body = fs("コピー/移動", radios("how", [["equal", "等間隔"], ["any", "任意間隔"]], "equal")
      + fr("dx, dy, dz", `<input id="f_dx" class="n" value="0"><input id="f_dy" class="n" value="0"><input id="f_dz" class="n" value="0"><span class="u">${L}</span>`)
      + fr("回数", inp("n", 1))
      + fr("軸（任意間隔）", selH("axis", [["x", "x"], ["y", "y"], ["z", "z"], ["v", "指定"]], "x")) + fr("距離", inp("dists", `5, 3@${nf(cL(3000))}`, L))
      + fr("方向ベクトル", `<input id="f_vx" class="n" value="1"><input id="f_vy" class="n" value="0"><input id="f_vz" class="n" value="0">`)
      + `<div class="hint">任意間隔の例: 5, 3, 4.5, 3@5.0（Gen NX と同じ書き方。累積して並べます）</div>`);
    if (xf === "rotate") body = fs("回転", radios("how", [["equal", "等角度"], ["any", "任意角度"]], "equal")
      + fr("回数", inp("n", 1)) + fr("回転角度", inp("angle", 90, "度")) + fr("任意角度", inp("angles", "20, 3@30", "度"))
      + fr("回転軸", selH("axis", [["z", "z 軸"], ["x", "x 軸"], ["y", "y 軸"], ["v", "2 点で指定"]], "z"))
      + fr("軸上の点", `<input id="f_px" class="n" value="0"><input id="f_py" class="n" value="0"><input id="f_pz" class="n" value="0"><span class="u">${L}</span>`)
      + fr("2 点目（指定）", `<input id="f_qx" class="n" value="0"><input id="f_qy" class="n" value="0"><input id="f_qz" class="n" value="1"><span class="u">${L}</span>`)
      + `<div class="hint">角度 &gt; 0 は右手の法則の向き。</div>`);
    if (xf === "mirror") body = fs("対称面", fr("面", selH("plane", [["yz", "y-z 平面（x = 値）"], ["zx", "z-x 平面（y = 値）"], ["xy", "x-y 平面（z = 値）"], ["3pt", "3 点で定義した面"]], "yz"))
      + fr("値", inp("c", 0, L))
      + ["1", "2", "3"].map(i => fr(`点 ${i}`, `<input id="f_a${i}x" class="n" value="0"><input id="f_a${i}y" class="n" value="${i === "2" ? nf(cL(1000)) : 0}"><input id="f_a${i}z" class="n" value="${i === "3" ? nf(cL(1000)) : 0}">`)).join(""));
    b.innerHTML = fs("対象", idsField(kind)) + startRow(kind) + fs("モード", radios("mode", [["copy", "コピー"], ["move", "移動"]], "copy")) + body + fs("オプション", optsRow(kind));
    return { onSel: syncIds(kind), apply: wrap(() => {
      const a = Object.assign({ ids: ids(kind), kind: xf, mode: radioVal("mode") }, starts(), optVals(kind));
      if (xf === "translate") { a.how = radioVal("how");
        if (a.how === "any") Object.assign(a, { axis: val("axis"), dists: parseSpacing(val("dists")).map(toL).join(","), vx: num("vx"), vy: num("vy"), vz: num("vz") });
        else Object.assign(a, { dx: toL(num("dx")), dy: toL(num("dy")), dz: toL(num("dz")), n: num("n", 1) }); }
      if (xf === "rotate") { Object.assign(a, { how: radioVal("how"), n: num("n", 1), angle: num("angle"), angles: val("angles"), axis: val("axis"),
        px: toL(num("px")), py: toL(num("py")), pz: toL(num("pz")) });
        if (a.axis === "v") { a.p1 = [a.px, a.py, a.pz]; a.p2 = [toL(num("qx")), toL(num("qy")), toL(num("qz"))]; } }
      if (xf === "mirror") { Object.assign(a, { plane: val("plane"), c: toL(num("c")) });
        if (a.plane === "3pt") ["1", "2", "3"].forEach(i => a["p" + i] = ["x", "y", "z"].map(c => toL(num(`a${i}${c}`)))); }
      return cmd(kind === "n" ? "node_transform" : "elem_transform", a); }) };
  } };
}
Object.assign(DLG, {
  nodeMove: xformDlg("n", "translate"), nodeRot: xformDlg("n", "rotate"), nodeMir: xformDlg("n", "mirror"),
  elemMove: xformDlg("e", "translate"), elemRot: xformDlg("e", "rotate"), elemMir: xformDlg("e", "mirror"),
  nodeDel: { title: "節点削除", build(b) {
    b.innerHTML = fs("対象", idsField("n")) + chk("free", "自由節点のみ（要素・属性のある節点は消さない）", false)
      + `<div class="hint">自由節点のみでないときは、つながる要素・荷重・境界条件も削除します（Gen NX の Delete キーと同じ）。</div>`;
    return { onSel: syncIds("n"), applyLabel: "削除", apply: wrap(async () => { const t = ids("n"); if (confirm(`節点 ${t.length} 個を削除しますか？`)) await cmd("node_delete", { ids: t, free_only: F("free").checked }); }) };
  } },
  nodeDiv: { title: "節点分割", build(b) {
    b.innerHTML = fs("分割する節点（2 つ）", fr("節点", `<input id="f_n1" class="n"><input id="f_n2" class="n"><button class="sb" id="f_pk">クリックで指定</button>`))
      + startRow("n") + fs("分割", radios("how", [["equal", "等間隔"], ["any", "任意間隔"]], "equal") + fr("分割数", inp("n", 2)) + fr("任意間隔", inp("dists", "", uL())))
      + fs("オプション", chk("merge", "重複節点のマージ", true) + " " + chk("intersect", "交差点で要素分割", true));
    F("pk").onclick = () => { F("n1").value = F("n2").value = ""; setPick("1 つ目の節点をクリック", k => { if (!val("n1")) { F("n1").value = k; setPick("2 つ目の節点をクリック", pickMode.fn); } else { F("n2").value = k; setPick(null); } }); };
    return { apply: wrap(() => cmd("node_divide", Object.assign({ n1: +val("n1"), n2: +val("n2"), how: radioVal("how"), n: num("n", 2),
      dists: val("dists") ? parseSpacing(val("dists")).map(toL).join(",") : "", merge: F("merge").checked, intersect: F("intersect").checked }, starts()))) };
  } },
  nodeMerge: { title: "節点マージ", build(b) {
    b.innerHTML = fs("マージ", radios("scope", [["all", "全て"], ["sel", "選択"]], "all") + idsField("n") + fr("許容誤差", inp("tol", nf(cL(1)), uL())))
      + `<div class="hint">許容誤差内の節点を、先に入力された（番号の小さい）節点へ統合します。荷重・支持も統合。</div>`;
    return { onSel: syncIds("n"), apply: wrap(() => cmd("node_merge", { ids: radioVal("scope") === "sel" ? ids("n") : null, tol: toL(num("tol", 1)) })) };
  } },
  divide: { title: "要素分割", build(b) {
    b.innerHTML = fs("対象", idsField("e")) + startRow("e")
      + fs("分割（骨組）", radios("how", [["equal", "等間隔"], ["any", "任意間隔"], ["ratio", "比率"]], "equal")
        + fr("分割数 x", inp("n", 2)) + fr("任意間隔 x", inp("dists", "", uL())) + fr("比率 x", inp("ratios", "0.25, 0.5", "")))
      + `<div class="hint">任意間隔・比率は i 端から並べます（比率は要素長さに対する値）。梁荷重は分割後の要素に振り分け、端部結合は両端に残します。</div>`;
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_divide", Object.assign({ ids: ids("e"), how: radioVal("how"), n: num("n", 2),
      dists: val("dists") ? parseSpacing(val("dists")).map(toL).join(",") : "", ratios: val("ratios") }, starts()))) };
  } },
  elemMerge: { title: "要素マージ", build(b) {
    b.innerHTML = fs("マージ", radios("scope", [["all", "全て"], ["sel", "選択"]], "all") + idsField("e") + fr("角度の許容誤差", inp("ang", 0.5, "度")))
      + `<div class="hint">一直線に続き、材料・断面・タイプ・β が同じで、間の節点に他の要素・支持・荷重がない線要素を 1 つにします。梁荷重は引き継ぎます。</div>`;
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_merge", { ids: radioVal("scope") === "sel" ? ids("e") : null, angle_tol: num("ang", 0.5) })) };
  } },
  intersect: { title: "交差点で要素分割", build(b) {
    b.innerHTML = fs("対象", radios("scope", [["all", "全て"], ["sel", "選択"]], "all") + idsField("e")) + startRow("e") + fr("許容誤差", inp("tol", nf(cL(1)), uL()));
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_intersect", Object.assign({ ids: radioVal("scope") === "sel" ? ids("e") : null, tol: toL(num("tol", 1)) }, starts()))) };
  } },
  renumber: { title: "番号の整列", build(b) {
    b.innerHTML = fs("対象", radios("target", [["node", "節点"], ["elem", "要素"]], "node") + fr("開始番号", inp("start", 1))
      + fr("優先順位", selH("order", [["ZYX", "Z → Y → X"], ["ZXY", "Z → X → Y"], ["XYZ", "X → Y → Z"], ["YXZ", "Y → X → Z"]], "ZYX")))
      + `<div class="hint">未使用の番号を詰め、座標の順に振り直します（荷重・境界条件も付け替え）。例 Z→Y→X: 下の階から、同じ階は Y、X の小さい順。</div>`;
    return { apply: wrap(() => cmd("renumber", { target: radioVal("target"), start: num("start", 1), order: val("order") })) };
  } },

  // ===== 選択・グループ・グリッド =====
  selAttr: { title: "属性別選択", build(b) {
    const st = (model.stories || []).map(s => [s.name, s.name]);
    b.innerHTML = fs("対象", radios("what", [["e", "要素"], ["n", "節点"]], "e"))
      + fs("属性", fr("種類", selH("kind", [["type", "要素タイプ"], ["mat", "材料"], ["sec", "断面"], ["story", "層"], ["sup", "支持条件"], ["rel", "梁要素の端部結合条件"], ["group", "グループ"]], "sec"))
        + `<div id="f_list" class="lst" style="max-height:200px"></div>`
        + fr("層の範囲", selH("srange", [["floor", "床"], ["up", "+上部"], ["down", "+下部"], ["both", "+両方"]], "floor")))
      + `<div class="btnrow"><button data-op="add">追加</button><button data-op="del">削除</button><button data-op="rep">置換</button><button data-op="and">交差</button></div>`
      + `<div class="hint">床: その層のレベルの節点・梁。+上部: 上の層との間の柱も、+下部: 下の層との間、+両方: 上下とも。</div>`;
    void st;
    const lists = { type: () => [["BEAM", "梁要素"], ["TRUSS", "トラス"], ["TENSTR", "引張専用"], ["COMPTR", "圧縮専用"]],
      mat: () => matOpts(), sec: () => secOpts(), story: () => (model.stories || []).map(s => [s.name, `${s.name}（Z=${nf(cL(s.level))}）`]),
      sup: () => [["any", "支持条件あり"]], rel: () => [["any", "端部結合条件あり"]], group: () => Object.keys(model.groups || {}).map(k => [k, k]) };
    const fill = () => { F("list").innerHTML = `<table>${lists[val("kind")]().map(([k, t]) => `<tr><td><label><input type="checkbox" value="${esc(k)}"> ${esc(t)}</label></td></tr>`).join("")}</table>`; };
    F("kind").onchange = fill; fill();
    b.querySelectorAll("[data-op]").forEach(x => x.onclick = () => {
      const picked = [...F("list").querySelectorAll("input:checked")].map(i => i.value);
      const found = attrSelect(val("kind"), picked, val("srange"));
      pushSel(); const what = radioVal("what"); const set = what === "e" ? sel.elems : sel.nodes; const nf2 = what === "e" ? found.elems : found.nodes;
      if (x.dataset.op === "rep") set.clear();
      if (x.dataset.op === "and") { for (const k of [...set]) if (!nf2.has(k)) set.delete(k); }
      else for (const k of nf2) x.dataset.op === "del" ? set.delete(k) : set.add(k);
      selChanged(); });
    return {};
  } },
  selPlane: { title: "平面で選択", build(b) {
    b.innerHTML = fs("平面", fr("面", selH("pl", [["xy", "x-y 平面（Z = 値）"], ["yz", "y-z 平面（X = 値）"], ["zx", "z-x 平面（Y = 値）"]], "xy")) + fr("値", inp("c", 0, uL()))
      + `<div class="btnrow"><button id="f_pk">節点をクリックして面を決める</button></div>`) + fs("対象", radios("what", [["both", "節点と要素"], ["n", "節点"], ["e", "要素"]], "both"));
    F("pk").onclick = () => setPick("面上の節点をクリック", k => { const i = { xy: 2, yz: 0, zx: 1 }[val("pl")]; F("c").value = nf(cL(model.nodes[k][i])); setPick(null); });
    return { applyLabel: "選択", apply: () => { const i = { xy: 2, yz: 0, zx: 1 }[val("pl")]; const c = toL(num("c")); const tol = Math.max(1e-3, span() * 1e-6);
      const on = k => Math.abs(model.nodes[k][i] - c) <= tol; pushSel(); const w = radioVal("what");
      if (w !== "e") Object.keys(model.nodes).filter(on).forEach(k => sel.nodes.add(+k));
      if (w !== "n") model.elements.filter(e => on(e.n1) && on(e.n2)).forEach(e => sel.elems.add(e.id));
      selChanged(); } };
  } },
  group: { title: "節点/要素グループ", keep: true, build(b) {
    const rows = Object.entries(model.groups || {}).map(([k, g]) => `<tr data-n="${esc(k)}"><td>${esc(k)}</td><td>${g.nodes.length}</td><td>${g.elems.length}</td></tr>`).join("");
    b.innerHTML = fs("グループ（行をクリックで選択）", `<div class="lst"><table><tr><th>名称</th><th>節点</th><th>要素</th></tr>${rows}</table></div>`)
      + fs("定義", fr("名称", inp("name", "グループ1")) + `<div class="hint">いま選択している節点・要素でグループを作ります（同じ名前なら置き換え）。</div>`)
      + `<div class="btnrow"><button id="f_del">削除</button></div>`;
    let cur = null;
    b.querySelectorAll("tr[data-n]").forEach(tr => tr.onclick = () => { cur = tr.dataset.n; const g = model.groups[cur];
      b.querySelectorAll("tr.on").forEach(x => x.classList.remove("on")); tr.classList.add("on"); F("name").value = cur;
      pushSel(); sel.nodes.clear(); sel.elems.clear(); g.nodes.forEach(k => sel.nodes.add(k)); g.elems.forEach(k => sel.elems.add(k)); selChanged(); });
    F("del").onclick = () => { if (cur) cmd("group_set", { name: cur, mode: "delete" }).then(() => openDlg("group")); };
    return { applyLabel: "選択から定義", apply: wrap(async () => { await cmd("group_set", { name: val("name"), nodes: [...sel.nodes], elems: [...sel.elems] }); openDlg("group"); }) };
  } },
  grid: { title: "線グリッド（作業面）", keep: true, build(b) {
    const g = model.grid || { xs: [], ys: [], z: 0, on: true };
    const toSp = a => { if (!a.length) return ""; const d = a.slice(1).map((v, i) => nf(cL(v - a[i]))); return d.join(", "); };
    b.innerHTML = fs("線グリッド（UCS の x-y 平面）", fr("原点 x, y", `<input id="f_ox" class="n" value="${nf(cL(g.xs[0] || 0))}"><input id="f_oy" class="n" value="${nf(cL(g.ys[0] || 0))}"><span class="u">${uL()}</span>`)
        + fr("X 方向（間隔）", inp("xs", toSp(g.xs) || `3@${nf(cL(6000))}`, uL())) + fr("Y 方向（間隔）", inp("ys", toSp(g.ys) || `2@${nf(cL(6000))}`, uL()))
        + fr("作業面 Z", inp("z", nf(cL(g.z || 0)), uL())) + chk("on", "グリッドを表示・スナップする", g.on !== false))
      + `<div class="hint">「反復回数@間隔」で入力（Gen NX と同じ）。グリッドの交点はクリックで拾えます（要素生成・節点生成のクリック）。作業面 Z を階の高さにして階ごとに入力します。</div>`
      + `<div class="btnrow"><button id="f_zpick">節点をクリックして作業面 Z を合わせる</button></div>`;
    F("zpick").onclick = () => setPick("高さを合わせる節点をクリック", k => { F("z").value = nf(cL(model.nodes[k][2])); setPick(null); });
    return { apply: wrap(async () => {
      const acc = (o, t) => { const out = [o]; for (const d of parseSpacing(t)) out.push(out[out.length - 1] + d); return out; };
      await cmd("grid_set", { xs: acc(num("ox"), val("xs")).map(toL), ys: acc(num("oy"), val("ys")).map(toL), z: toL(num("z")), on: F("on").checked });
      setView("iso"); }) };
  } },
});

// 要素生成・節点生成のクリック（節点スナップ＋グリッドスナップ）
DLG.elemAdd.build = (function (orig) { return function (b) {
  const r = orig(b);
  F("click").onclick = () => { let last = null;
    const go = async (p, k) => {
      if (last === null) { last = p; setPick(`${k ? "節点 " + k : "点"} から j 端をクリック（節点・グリッド交点）`, nodeFn, ptFn); return; }
      if (Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < 1e-6) return;
      const ok = await cmd("elem_add", { type: val("type"), mat: +val("mat"), sec: +val("sec"), angle: num("ang"), coords: [[last, p]] });
      if (ok) { last = p; setPick("続けて次の点をクリック（Esc で終了）", nodeFn, ptFn); } };
    const nodeFn = k => go(model.nodes[k].slice(), k), ptFn = p => go(p, null);
    setPick("要素の i 端をクリック（節点・グリッド交点）", nodeFn, ptFn); };
  return r; }; })(DLG.elemAdd.build);
DLG.nodeAdd.build = (function (orig) { return function (b) {
  const r = orig(b);
  b.insertAdjacentHTML("beforeend", `<div class="btnrow"><button id="f_gclick">グリッド交点をクリックして節点生成</button></div>`);
  F("gclick").onclick = () => setPick("節点を作るグリッド交点をクリック（Esc で終了）", null, p => cmd("node_add", { coords: [p], merge: true }));
  return r; }; })(DLG.nodeAdd.build);

// ---- 選択の履歴（前の選択）・属性別選択 ----
const selHist = [];
function pushSel() { selHist.push({ nodes: [...sel.nodes], elems: [...sel.elems] }); if (selHist.length > 30) selHist.shift(); }
function prevSel() { const h = selHist.pop(); if (!h) return; sel.nodes = new Set(h.nodes); sel.elems = new Set(h.elems); selChanged(); }
function invertSel() { pushSel(); const n = new Set(Object.keys(model.nodes).map(Number).filter(k => !sel.nodes.has(k)));
  const e = new Set(model.elements.map(x => x.id).filter(k => !sel.elems.has(k))); sel.nodes = n; sel.elems = e; selChanged(); }
function attrSelect(kind, picked, srange) {
  const out = { nodes: new Set(), elems: new Set() }; const P = new Set(picked.map(String));
  const addE = e => { out.elems.add(e.id); out.nodes.add(e.n1); out.nodes.add(e.n2); };
  if (kind === "type") model.elements.filter(e => P.has(e.type)).forEach(addE);
  if (kind === "mat") model.elements.filter(e => P.has(String(e.mat))).forEach(addE);
  if (kind === "sec") model.elements.filter(e => P.has(String(e.sec))).forEach(addE);
  if (kind === "sup") Object.keys(model.supports).forEach(k => out.nodes.add(+k));
  if (kind === "rel") model.elements.filter(e => e.ri !== "000000" || e.rj !== "000000").forEach(addE);
  if (kind === "group") for (const g of picked) { const d = (model.groups || {})[g]; if (d) { d.nodes.forEach(k => out.nodes.add(k)); d.elems.forEach(k => out.elems.add(k)); } }
  if (kind === "story") {
    const sts = (model.stories || []).slice().sort((a, b) => a.level - b.level); const tol = Math.max(1e-3, span() * 1e-6);
    for (const nm of picked) { const i = sts.findIndex(s => s.name === nm); if (i < 0) continue;
      const z = sts[i].level; let lo = z, hi = z;
      if ((srange === "up" || srange === "both") && sts[i + 1]) hi = sts[i + 1].level;
      if ((srange === "down" || srange === "both") && sts[i - 1]) lo = sts[i - 1].level;
      const inr = k => model.nodes[k][2] >= lo - tol && model.nodes[k][2] <= hi + tol;
      const flo = k => Math.abs(model.nodes[k][2] - z) <= tol;
      model.elements.forEach(e => { if (srange === "floor" ? (flo(e.n1) && flo(e.n2)) : (inr(e.n1) && inr(e.n2))) addE(e); });
      Object.keys(model.nodes).forEach(k => { if (srange === "floor" ? flo(k) : inr(k)) out.nodes.add(+k); }); }
  }
  return out;
}

// ---- グリッドの描画とスナップ ----
const _origSetPick = setPick;
setPick = function (hint, fn, fnPoint) {               // eslint-disable-line no-func-assign
  pickMode = (fn || fnPoint) ? { hint, fn: fn || (() => {}), fnPoint } : null;
  const h = $("pickHint"); if (pickMode) { h.textContent = hint + "（Esc で終了）"; h.classList.remove("hidden"); } else h.classList.add("hidden");
};
void _origSetPick;
function gridPoints() { const g = model.grid; if (!g || g.on === false || !g.xs.length || !g.ys.length) return [];
  const out = []; for (const x of g.xs) for (const y of g.ys) out.push([x, y, g.z]); return out; }
onEmptyClick = function (ev) {                          // eslint-disable-line no-func-assign
  if (!pickMode || !pickMode.fnPoint) return;
  const rect = renderer.domElement.getBoundingClientRect(); let best = null, bd = 12;
  for (const p of gridPoints()) { const q = V(p).project(camera); if (q.z > 1) continue;
    const d = Math.hypot((q.x + 1) / 2 * rect.width - (ev.clientX - rect.left), (1 - q.y) / 2 * rect.height - (ev.clientY - rect.top));
    if (d < bd) { bd = d; best = p; } }
  if (best) pickMode.fnPoint(best.slice()); else status("グリッド交点の近くをクリックしてください");
};
const _drawExtras0 = drawExtras;
drawExtras = function () {                              // eslint-disable-line no-func-assign
  _drawExtras0();
  const g = model.grid; if (!g || g.on === false || !g.xs.length || !g.ys.length) return;
  const x0 = Math.min(...g.xs), x1 = Math.max(...g.xs), y0 = Math.min(...g.ys), y1 = Math.max(...g.ys);
  const GB = new SegBatch();
  for (const x of g.xs) GB.seg(V([x, y0, g.z]), V([x, y1, g.z]), 0x94a3b8);
  for (const y of g.ys) GB.seg(V([x0, y, g.z]), V([x1, y, g.z]), 0x94a3b8);
  GB.flush(G.extra, 0.7);
};
const _extraLabels0 = extraLabels;
extraLabels = function () {                             // eslint-disable-line no-func-assign
  _extraLabels0();
  const g = model.grid; if (!g || g.on === false || !g.xs.length || !g.ys.length) return;
  const y0 = Math.min(...g.ys), x0 = Math.min(...g.xs);
  g.xs.forEach((x, i) => addLabel(V([x, y0, g.z]), `X${i + 1}`, "lb-grid"));
  g.ys.forEach((y, i) => addLabel(V([x0, y, g.z]), `Y${i + 1}`, "lb-grid"));
};

// ---- 節点テーブル・要素テーブル（編集して反映） ----
function editTable(kind) {
  const filt = $("tblSelOnly") && $("tblSelOnly").checked;
  if (kind === "n") {
    let keys = Object.keys(model.nodes).map(Number).sort((a, b) => a - b); if (filt && sel.nodes.size) keys = keys.filter(k => sel.nodes.has(k));
    const over = keys.length > 3000; keys = keys.slice(0, 3000);
    return `<div class="note"><b>節点テーブル</b>（${uL()}）　セルを書き換えて「反映」。新しい番号の行を足すと節点を追加。<label><input type="checkbox" id="tblSelOnly"${filt ? " checked" : ""}> 選択中だけ</label> <button id="tblApply" class="sbtn">反映</button> <button id="tblAdd" class="sbtn">行を追加</button>${over ? " （先頭 3000 行）" : ""}</div>`
      + `<table class="gx et" data-k="n"><tr><th>節点</th><th>X</th><th>Y</th><th>Z</th></tr>${keys.map(k => `<tr><td contenteditable>${k}</td>${model.nodes[k].map(v => `<td contenteditable>${nf(cL(v))}</td>`).join("")}</tr>`).join("")}</table>`;
  }
  let els = model.elements.slice().sort((a, b) => a.id - b.id); if (filt && sel.elems.size) els = els.filter(e => sel.elems.has(e.id));
  const over = els.length > 3000; els = els.slice(0, 3000);
  return `<div class="note"><b>要素テーブル</b>　タイプ BEAM/TRUSS/TENSTR/COMPTR、材料・断面は番号、β は度。<label><input type="checkbox" id="tblSelOnly"${filt ? " checked" : ""}> 選択中だけ</label> <button id="tblApply" class="sbtn">反映</button> <button id="tblAdd" class="sbtn">行を追加</button>${over ? " （先頭 3000 行）" : ""}</div>`
    + `<table class="gx et" data-k="e"><tr><th>要素</th><th>タイプ</th><th>材料</th><th>断面</th><th>β (度)</th><th>節点 i</th><th>節点 j</th><th>断面名</th></tr>${els.map(e => `<tr><td contenteditable>${e.id}</td><td contenteditable>${e.type}</td><td contenteditable>${e.mat}</td><td contenteditable>${e.sec}</td><td contenteditable>${nf(e.angle)}</td><td contenteditable>${e.n1}</td><td contenteditable>${e.n2}</td><td class="l">${esc(e.secName)}</td></tr>`).join("")}</table>`;
}
function bindEditTable(kind) {
  const t = document.querySelector("table.et"); if (!t) return;
  const orig = new Map([...t.rows].slice(1).map(r => [r, [...r.cells].map(c => c.textContent)]));
  if ($("tblSelOnly")) $("tblSelOnly").onchange = () => renderTable();
  $("tblAdd").onclick = () => { const r = t.insertRow(); const n = kind === "n" ? 4 : 7; for (let i = 0; i < n; i++) { const c = r.insertCell(); c.contentEditable = true; } r.cells[0].focus(); };
  $("tblApply").onclick = async () => {
    const rows = [];
    for (const r of [...t.rows].slice(1)) { const v = [...r.cells].map(c => c.textContent.trim()); const o = orig.get(r);
      if (o && v.every((x, i) => x === o[i].trim())) continue; if (!v[0]) continue;
      if (kind === "n") rows.push([+v[0], toL(+v[1]), toL(+v[2]), toL(+v[3])]);
      else rows.push([+v[0], v[1] || "BEAM", +v[2], +v[3], +(v[4] || 0), +v[5], +v[6]]); }
    if (!rows.length) { msg("変更はありません"); return; }
    if (await cmd(kind === "n" ? "node_edit" : "elem_edit", { rows })) showTab(kind === "n" ? "ntable" : "etable"); };
}
const _renderTable0 = renderTable;
renderTable = function () {                             // eslint-disable-line no-func-assign
  if (tab === "ntable" || tab === "etable") { const k = tab === "ntable" ? "n" : "e"; $("resBody").innerHTML = editTable(k); bindEditTable(k); return; }
  _renderTable0();
};

// ---- キー操作（Gen NX のショートカット） ----
document.addEventListener("keydown", ev => {
  if (/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || ev.target.isContentEditable) return;
  const k = ev.key.toLowerCase();
  if (ev.ctrlKey && ev.shiftKey && k === "a") { ev.preventDefault(); $("btnSelAll").click(); }
  else if (ev.ctrlKey && ev.altKey && k === "1") { ev.preventDefault(); openDlg("nodeAdd"); }
  else if (ev.altKey && !ev.ctrlKey && k === "1") { ev.preventDefault(); openDlg("elemAdd"); }
  else if (ev.ctrlKey && ev.altKey && k === "3") { ev.preventDefault(); openDlg("nodeMove"); }
  else if (ev.altKey && !ev.ctrlKey && k === "3") { ev.preventDefault(); openDlg("elemMove"); }
  else if (ev.altKey && !ev.ctrlKey && k === "5") { ev.preventDefault(); openDlg("extrude"); }
  else if (ev.altKey && !ev.ctrlKey && k === "7") { ev.preventDefault(); openDlg("divide"); }
  else if (ev.altKey && !ev.ctrlKey && k === "8") { ev.preventDefault(); openDlg("intersect"); }
  else if (ev.key === "F10") { ev.preventDefault(); openDlg("story"); }
});
window.addEventListener("load", () => {
  $("btnSelInv") && ($("btnSelInv").onclick = invertSel);
  $("btnSelPrev") && ($("btnSelPrev").onclick = prevSel);
});

// =====================================================================
// Gen NX と同じ画面操作（アイコン・ドロップダウン・動的表示・選択モード・右クリック・ステータスバー・ショートカット）
// アイコンは自作の線画（MIDAS の画像は使わない）
// =====================================================================
const IC = {
  node: '<circle cx="12" cy="12" r="4" fill="currentColor"/>', elem: '<path d="M4 18 20 6" stroke-width="2.5"/><circle cx="4" cy="18" r="2.5" fill="currentColor"/><circle cx="20" cy="6" r="2.5" fill="currentColor"/>',
  copy: '<rect x="3" y="7" width="10" height="10"/><rect x="11" y="3" width="10" height="10" stroke-dasharray="2 2"/>', extrude: '<circle cx="6" cy="18" r="2.5" fill="currentColor"/><path d="M6 18 18 6"/><path d="M13 6h5v5"/>',
  divide: '<path d="M3 12h18"/><path d="M9 8v8M15 8v8"/>', merge: '<path d="M3 8h7l4 4h7M3 16h7l4-4"/>', del: '<path d="M5 5l14 14M19 5 5 19" stroke-width="2.5"/>',
  rotate: '<path d="M18 12a6 6 0 1 1-2-4.5"/><path d="M17 3v5h-5"/>', mirror: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7 4 12l5 5zM15 7l5 5-5 5z"/>',
  renum: '<text x="3" y="17" font-size="11" fill="currentColor" stroke="none">123</text>', table: '<rect x="3" y="4" width="18" height="16"/><path d="M3 9h18M3 14h18M9 4v16M15 4v16"/>',
  intersect: '<path d="M4 4l16 16M20 4 4 20"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>', modify: '<path d="M4 20l4-1 11-11-3-3L5 16z"/>',
  axes: '<path d="M5 19V5M5 19h14M5 19l9-6"/>', mat: '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 8v8l8 4 8-4V8"/>', sec: '<path d="M5 4h14M5 20h14M12 4v16" stroke-width="3"/>',
  support: '<path d="M12 5 5 17h14z"/><path d="M4 20h16"/>', spring: '<path d="M12 3v3l-5 2 10 3-10 3 10 3-5 2v2"/>', link: '<path d="M4 16 12 8l8 8" stroke-dasharray="3 2"/><rect x="9" y="5" width="6" height="6"/>',
  release: '<path d="M3 12h7M14 12h7"/><circle cx="12" cy="12" r="3"/>', story: '<path d="M4 20V4h16v16M4 10h16M4 15h16"/>', group: '<rect x="3" y="3" width="8" height="8"/><rect x="13" y="13" width="8" height="8"/><path d="M11 7h4v6"/>',
  wizard: '<path d="M4 20V8h16v12M4 14h16M12 8v12"/><path d="M16 2l1 2 2 1-2 1-1 2-1-2-2-1 2-1z" fill="currentColor"/>', case: '<path d="M5 4h10l4 4v12H5z"/><path d="M8 12h8M8 16h8"/>',
  selfw: '<rect x="5" y="4" width="14" height="6"/><path d="M12 12v8M8 16l4 4 4-4"/>', nload: '<path d="M12 3v14M7 12l5 5 5-5"/><circle cx="12" cy="20" r="2" fill="currentColor"/>',
  bload: '<path d="M3 20h18M5 6v11M10 6v11M15 6v11M20 6v11M3 6h18"/>', floor: '<path d="M3 14l9-5 9 5-9 5z"/><path d="M8 3v7M16 3v7"/>', mass: '<circle cx="12" cy="13" r="7"/><text x="8.5" y="17" font-size="9" fill="currentColor" stroke="none">m</text>',
  summary: '<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>', anal: '<path d="M7 4l12 8-12 8z" fill="currentColor"/>', eigen: '<path d="M3 12c3-8 6 8 9 0s6 8 9 0"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>', unit: '<text x="2" y="16" font-size="10" fill="currentColor" stroke="none">kN·m</text>', setting: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', iso: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  pan: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>', zoom: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M7 10h6M10 7v6"/>',
  rot: '<path d="M4 12a8 8 0 0 1 14-5"/><path d="M18 3v4h-4"/><path d="M20 12a8 8 0 0 1-14 5"/><path d="M6 21v-4h4"/>', select: '<path d="M5 3l12 8-5 1 3 7-2 1-3-7-4 4z" fill="currentColor"/>',
  deselect: '<path d="M5 3l12 8-5 1 3 7-2 1-3-7-4 4z"/><path d="M15 3l6 6M21 3l-6 6"/>', grid: '<path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"/>',
  open: '<path d="M3 7h7l2 2h9v10H3z"/>',
  query: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6"/><text x="7.5" y="13.5" font-size="8" fill="currentColor" stroke="none">?</text>', api: '<path d="M8 8 4 12l4 4M16 8l4 4-4 4M14 5l-4 14"/>',
};
function icon(n) { return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${IC[n] || ""}</svg>`; }

let selMode = "single";                       // single | window | polygon | crossline（末尾 - は選択解除）
let polyPts = [];
const recentNew = { nodes: [], elems: [] };

function polyHitsSeg(poly, a, b, closed) {    // 画面上の折れ線（閉じた多角形）と線分の交差
  const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const d1 = cr(p, q, a), d2 = cr(p, q, b), d3 = cr(a, b, p), d4 = cr(a, b, q);
    if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) return true;
  }
  return false;
}
function inPoly(poly, p) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
  const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c; } return c; }
function screenOf(k) { const r = renderer.domElement.getBoundingClientRect(); const q = nodeP(k).project(camera); return [(q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height, q.z]; }
function drawPoly() {
  let svg = $("polySvg"); if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "polySvg"; $("view").appendChild(svg); }
  svg.innerHTML = polyPts.length ? `<polyline points="${polyPts.map(p => p.join(",")).join(" ")}${selMode.startsWith("polygon") && polyPts.length > 2 ? " " + polyPts[0].join(",") : ""}" />` : "";
}
function finishPoly(ctrl) {
  const op = selMode.endsWith("-") ? "delete" : "add"; const pts = polyPts.slice(); polyPts = []; drawPoly();
  if (pts.length < 2) return; pushSel(); const scr = {};
  for (const k in model.nodes) scr[k] = screenOf(k);
  if (selMode.startsWith("polygon")) {
    const ins = k => inPoly(pts, scr[k]);
    for (const k in model.nodes) if (ins(k)) sel.nodes[op](+k);
    for (const e of model.elements) if ((ins(e.n1) && ins(e.n2)) || (ctrl && polyHitsSeg(pts, scr[e.n1], scr[e.n2], true))) sel.elems[op](e.id);
  } else {                                     // クロスライン: 線と交差する要素
    for (const e of model.elements) if (polyHitsSeg(pts, scr[e.n1], scr[e.n2], false)) sel.elems[op](e.id);
  }
  selChanged();
}
function setSelMode(m) {
  selMode = m; polyPts = []; drawPoly(); controls.mode = null; document.querySelectorAll("[data-cm]").forEach(b => b.classList.remove("on"));
  const t = { single: "単一／ウィンドウ選択（左ドラッグ: 左→右は完全に入ったもの、右→左は交差するものも）", window: "ウィンドウ選択", "window-": "ウィンドウで選択解除",
    polygon: "ポリゴン選択: 頂点をクリック、最後はダブルクリック（Ctrl+ダブルクリックで境界に掛かる要素も）", "polygon-": "ポリゴンで選択解除",
    crossline: "クロスライン選択: 線をクリックで引き、最後はダブルクリック", "crossline-": "クロスラインで選択解除" }[m];
  status(t);
}
function setCamMode(m) { controls.mode = controls.mode === m ? null : m; document.querySelectorAll("[data-cm]").forEach(b => b.classList.toggle("on", b.dataset.cm === controls.mode));
  status(controls.mode ? `${{ pan: "移動", zoom: "ズーム", rotate: "回転" }[controls.mode]}: 左ドラッグで操作（Esc で終了）` : "準備完了"); }

// ---- 右クリックのコンテキストメニュー（Gen NX と同じく、よく使う機能） ----
function ctxMenu(ev) {
  ev.preventDefault(); closeMenus();
  const m = document.createElement("div"); m.className = "ctx"; m.id = "ctx";
  const items = [["全て選択", () => $("btnSelAll").click()], ["全選択解除", clearSel], ["前の選択", prevSel], ["最新のエンティティを選択", selRecent], null,
    ["削除", () => (sel.elems.size || sel.nodes.size) && deleteSelection()], ["要素属性変更", () => openDlg("elemMod")], ["要素コピー/移動", () => openDlg("elemMove")], ["節点コピー/移動", () => openDlg("nodeMove")], null,
    ["初期画面", () => setView("fit")], ["アイソメ図", () => setView("iso")], ["上部", () => setView("top")], ["正面", () => setView("front")], ["右側", () => setView("right")]];
  for (const it of items) { if (!it) { m.appendChild(document.createElement("hr")); continue; }
    const b = document.createElement("button"); b.textContent = it[0]; b.onclick = () => { closeMenus(); it[1](); }; m.appendChild(b); }
  document.body.appendChild(m); m.style.left = ev.clientX + "px"; m.style.top = Math.min(ev.clientY, window.innerHeight - m.offsetHeight - 4) + "px";
}
function closeMenus() { const c = $("ctx"); if (c) c.remove(); document.querySelectorAll(".rdd.open").forEach(d => d.classList.remove("open")); }
function selRecent() { pushSel(); sel.nodes = new Set(recentNew.nodes); sel.elems = new Set(recentNew.elems); selChanged(); }

// ---- ステータスバー（カーソル下の節点・要素、座標、選択数） ----
let hoverRAF = 0;
function hover(ev) {
  if (hoverRAF) return; hoverRAF = requestAnimationFrame(() => { hoverRAF = 0;
    const r = renderer.domElement.getBoundingClientRect(); const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    if (mx < 0 || my < 0 || mx > r.width || my > r.height) return;
    let best = null, bd = 8;
    for (const k in model.nodes) { const s = screenOf(k); if (s[2] > 1) continue; const d = Math.hypot(s[0] - mx, s[1] - my); if (d < bd) { bd = d; best = k; } }
    const f = v => nf(Number(cL(v).toFixed(4)));
    if (best !== null) { const p = model.nodes[best]; $("sbHover").textContent = `節点-${best}`; $("sbU").textContent = `U: ${p.map(f).join(", ")}`; $("sbG").textContent = `G: ${p.map(f).join(", ")}`; return; }
    const he = pickElemAt(mx, my);
    if (he) { const e = he; const p = nodeP(e.n1).lerp(nodeP(e.n2), 0.5).toArray();
      $("sbHover").textContent = `${e.type === "BEAM" ? "線要素" : "トラス要素"}-${e.id}`; $("sbU").textContent = `U: ${p.map(f).join(", ")}`; $("sbG").textContent = `G: ${p.map(f).join(", ")}`; }
    else $("sbHover").textContent = "—";
  });
}

// ---- ツリーメニューのタブ（メニュー・テーブル・グループ） ----
function buildSideTrees() {
  const mk = (rows) => rows.map(([lv, t, act]) => `<div class="tnode" style="--lv:${lv}" ${act ? `data-act="${esc(act)}"` : ""}><span class="tw">${act ? "" : "▼"}</span>${esc(t)}</div>`).join("");
  const menu = [];
  document.querySelectorAll(".rpanel").forEach(p => { const tab = document.querySelector(`.mtab[data-r=${p.dataset.r}]`); if (!tab) return; menu.push([0, tab.textContent.trim()]);
    p.querySelectorAll(".rgroup").forEach(g => { const lab = g.querySelector(".rlabel"); menu.push([1, lab ? lab.textContent : ""]);
      g.querySelectorAll("[data-dlg]").forEach(b => menu.push([2, b.textContent.replace(" ▾", "").trim(), "dlg:" + b.dataset.dlg])); }); });
  $("menuTree").innerHTML = mk(menu);
  $("tableTree").innerHTML = mk([[0, "モデル"], [1, "節点テーブル", "tbl:ntable"], [1, "要素テーブル", "tbl:etable"], [1, "材料テーブル", "dlg:material"], [1, "断面テーブル", "dlg:section"],
    [0, "荷重"], [1, "荷重サマリー", "tbl:loads"], [0, "結果"], [1, "変位", "tbl:disp"], [1, "反力", "tbl:react"], [1, "梁要素の断面力", "tbl:force"], [1, "固有値", "tbl:modes"]]);
  $("groupTree").innerHTML = mk([[0, "構造グループ"]].concat(Object.keys(model.groups || {}).map(g => [1, g, "grp:" + g])).concat([[0, "層"]], (model.stories || []).map(s => [1, s.name, "sty:" + s.name])));
  document.querySelectorAll("#menuTree [data-act], #tableTree [data-act], #groupTree [data-act]").forEach(d => d.onclick = () => {
    const [k, v] = d.dataset.act.split(/:(.*)/);
    if (k === "dlg") openDlg(v);
    if (k === "tbl") { if (!$("bottom").classList.contains("big")) $("bToggle").click(); showTab(v); }
    if (k === "grp") { const g = model.groups[v]; pushSel(); sel.nodes = new Set(g.nodes); sel.elems = new Set(g.elems); selChanged(); }
    if (k === "sty") { const f = attrSelect("story", [v], "floor"); pushSel(); sel.nodes = f.nodes; sel.elems = f.elems; selChanged(); } });
}
const _showLeft0 = showLeft;
showLeft = function (w) {                                // eslint-disable-line no-func-assign
  document.querySelectorAll(".ltab").forEach(b => b.classList.toggle("sel", b.dataset.l === w));
  for (const [id, k] of [["tree", "tree"], ["dlg", "dlg"], ["menuTree", "menu"], ["tableTree", "tables"], ["groupTree", "groups"]]) $(id).classList.toggle("hidden", w !== k);
  if (w === "menu" || w === "tables" || w === "groups") buildSideTrees();
};
void _showLeft0;

// ---- 追加のダイアログ（ファイル・プロジェクト・選択・解析制御） ----
let eigenCtl = { on: false, n: 6 };
Object.assign(DLG, {
  fileImport: { title: "外部ファイル読み込み（MIDAS MGT・MGTX）", build(b) {
    b.innerHTML = fs("Gen NX のテキスト（.mgtx・.mgt）、Gen NX・iGen の本体（.mgbx・.mgb は Gen NX で開いて読む）", fr("パス", `<input id="f_path" type="text" value="${esc($("mgtPath").value)}">`)
      + `<div class="hint">Gen NX の「モデルデータテキスト出力」で書き出した .mgt を読みます。</div>`);
    return { applyLabel: "読み込み", apply: wrap(() => loadModel("/api/open", { path: val("path") })) };
  } },
  fileDemo: { title: "例題を開く", build(b) {
    b.innerHTML = fs("例題", fr("例題", `<select id="f_demo">${[...$("demoSelect").options].map(o => `<option value="${o.value}">${esc(o.textContent)}</option>`).join("")}</select>`));
    return { applyLabel: "開く", apply: wrap(() => loadModel("/api/demo", { name: val("demo") })) };
  } },
  projInfo: { title: "プロジェクト情報", build(b) {
    b.innerHTML = fs("プロジェクト", fr("名称", inp("name", model.name || "")) + fr("保存先", `<span class="muted">${esc(model.path || "（未保存）")}</span>`));
    return { apply: wrap(() => cmd("set_name", { name: val("name") })) };
  } },
  units: { title: "単位系", build(b) {
    b.innerHTML = fs("単位系", fr("長さ", selH("L", [["mm", "mm"], ["m", "m"]], U().L)) + fr("力", selH("F", [["kN", "kN"], ["N", "N"]], U().F)))
      + `<div class="hint">画面に表示されているすべての数値を新しい単位で表示します（内部の値は変わりません）。ステータスバーでも変更できます。</div>`;
    return { apply: () => { $("unitL").value = val("L"); $("unitF").value = val("F"); $("unitF").onchange(); } };
  } },
  basic: { title: "解析モデルの基本設定", build(b) {
    b.innerHTML = fs("質量", chk("sw", "自重を質量に変換（X, Y, Z）", model.selfweight_mass));
    return { apply: wrap(() => cmd("mass_options", { selfweight_mass: F("sw").checked })) };
  } },
  selVolume: { title: "ボリュームで選択", build(b) {
    const L = uL(); const bb = bounds(); const mn = bb.min, mx = bb.max;
    b.innerHTML = fs("XYZ 指定", ["X", "Y", "Z"].map((c, i) => fr(`${c} 最小／最大`, `<input id="f_${c}0" class="n" value="${nf(cL([mn.x, mn.y, mn.z][i]))}"><input id="f_${c}1" class="n" value="${nf(cL([mx.x, mx.y, mx.z][i]))}"><span class="u">${L}</span>`)).join("")
      + `<div class="btnrow"><button id="f_mm">最大最小設定</button></div>`) + fs("対象", radios("what", [["both", "節点と要素"], ["n", "節点"], ["e", "要素"]], "both"));
    F("mm").onclick = () => openDlg("selVolume");
    return { applyLabel: "選択", apply: () => { const lim = ["X", "Y", "Z"].map(c => [toL(num(c + "0")), toL(num(c + "1"))]); const tol = Math.max(1e-3, span() * 1e-6);
      const ins = k => model.nodes[k].every((v, i) => v >= lim[i][0] - tol && v <= lim[i][1] + tol); pushSel(); const w = radioVal("what");
      if (w !== "e") Object.keys(model.nodes).filter(ins).forEach(k => sel.nodes.add(+k));
      if (w !== "n") model.elements.filter(e => ins(e.n1) && ins(e.n2)).forEach(e => sel.elems.add(e.id)); selChanged(); } };
  } },
  eigenCtl: { title: "固有値解析制御", build(b) {
    b.innerHTML = fs("固有値解析", chk("on", "固有値解析を行う（解析実行で静的解析と一緒に）", eigenCtl.on) + fr("解析するモード数", inp("n", eigenCtl.n)))
      + `<div class="hint">質量は 荷重 → 質量（節点質量・荷重を質量に変換）とプロジェクト → 基本設定（自重を質量に変換）。解法は自作の一般化固有値（Gen NX の Subspace／Lanczos とは別。結果は同じになるはずだが未照合）。</div>`;
    return { apply: () => { eigenCtl = { on: F("on").checked, n: num("n", 6) }; $("numModes").value = eigenCtl.n; msg(`固有値解析制御: ${eigenCtl.on ? eigenCtl.n + " モード" : "行わない"}`, "ok"); } };
  } },
});

// ---- 結びつけ ----
window.addEventListener("load", () => {
  document.querySelectorAll("[data-ic]").forEach(b => { b.insertAdjacentHTML("afterbegin", icon(b.dataset.ic)); });
  document.querySelectorAll(".rdd > button").forEach(b => b.onclick = e => { e.stopPropagation(); const d = b.parentElement; const was = d.classList.contains("open"); closeMenus();
    if (was) return; d.classList.add("open");
    const m = d.querySelector(".ddm"), r = b.getBoundingClientRect();          // リボンがスクロールしても切れないよう画面基準で出す
    m.style.position = "fixed"; m.style.left = Math.min(r.left, window.innerWidth - m.offsetWidth - 4) + "px"; m.style.top = r.bottom + "px"; });
  document.querySelectorAll(".ddm button").forEach(b => b.addEventListener("click", () => setTimeout(closeMenus, 0)));
  document.addEventListener("click", e => { if (!e.target.closest(".rdd") && !e.target.closest(".ctx")) closeMenus(); });
  document.querySelectorAll("[data-cm]").forEach(b => b.onclick = () => setCamMode(b.dataset.cm));
  document.querySelectorAll("[data-sm]").forEach(b => b.addEventListener("click", () => setSelMode(b.dataset.sm)));
  document.querySelectorAll("[data-tgl]").forEach(b => b.onclick = () => { const c = $(b.dataset.tgl); c.checked = !c.checked; c.onchange && c.onchange(); b.classList.toggle("on", c.checked); });
  $("btnSelRecent").onclick = selRecent;
  const cv = renderer.domElement;
  cv.addEventListener("contextmenu", ctxMenu);
  cv.addEventListener("pointermove", hover);
  cv.addEventListener("click", ev => {
    if (!selMode.startsWith("polygon") && !selMode.startsWith("crossline")) return;
    ev.stopImmediatePropagation();
    const r = cv.getBoundingClientRect(); polyPts.push([ev.clientX - r.left, ev.clientY - r.top]); drawPoly(); }, true);
  cv.addEventListener("dblclick", ev => { if (selMode.startsWith("polygon") || selMode.startsWith("crossline")) { ev.preventDefault(); finishPoly(ev.ctrlKey); } });
  // 解析実行で固有値も（固有値解析制御があれば）
  const run = $("btnSolve").onclick; $("btnSolve").onclick = async () => { await run(); if (eigenCtl.on) $("btnModal").click(); };
});
document.addEventListener("keydown", ev => {
  if (/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || ev.target.isContentEditable) return;
  const k = ev.key.toLowerCase();
  if (ev.key === "Escape") { closeMenus(); if (controls.mode) setCamMode(controls.mode); if (polyPts.length) { polyPts = []; drawPoly(); } }
  if (ev.ctrlKey && ev.shiftKey && !ev.altKey) {
    const v = { i: "iso", t: "top", b: "bottom", l: "left", r: "right", f: "front", e: "back" }[k];
    if (v) { ev.preventDefault(); setView(v); }
    if (k === "s") { ev.preventDefault(); setSelMode("single"); }
    if (k === "w") { ev.preventDefault(); status("ズームウィンドウは未対応（マウスホイールでズーム）"); }
  }
  if (ev.ctrlKey && !ev.shiftKey && !ev.altKey && k === "0") { ev.preventDefault(); setView("fit"); }
  if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && ev.key.startsWith("Arrow")) { ev.preventDefault(); const d = 40; controls.pan({ ArrowLeft: d, ArrowRight: -d, ArrowUp: 0, ArrowDown: 0 }[ev.key], { ArrowUp: d, ArrowDown: -d, ArrowLeft: 0, ArrowRight: 0 }[ev.key]); }
  if (ev.ctrlKey && ev.altKey && ev.key.startsWith("Arrow")) { ev.preventDefault(); const d = 30; controls.rotate({ ArrowLeft: -d, ArrowRight: d, ArrowUp: 0, ArrowDown: 0 }[ev.key], { ArrowUp: -d, ArrowDown: d, ArrowLeft: 0, ArrowRight: 0 }[ev.key]); }
  if (ev.ctrlKey && ev.altKey && !ev.shiftKey) {
    const d = { "2": "nodeDel", "4": "nodeRot", "6": "nodeMir", "7": "nodeDiv", "8": "nodeMerge" }[k];
    if (d) { ev.preventDefault(); openDlg(d); }
    if (k === "n") { ev.preventDefault(); if (!$("bottom").classList.contains("big")) $("bToggle").click(); showTab("ntable"); }
  }
  if (ev.altKey && !ev.ctrlKey && !ev.shiftKey) { const d = { "2": "elemDel", "4": "elemRot", "6": "elemMir" }[k]; if (d) { ev.preventDefault(); openDlg(d); } }
});
// 新しく作った節点・要素（最新のエンティティ）と選択数（N: , E: ）
const _applyModel0 = applyModel;
applyModel = function (r) {                              // eslint-disable-line no-func-assign
  const pn = new Set(Object.keys(model ? model.nodes : {}).map(Number)), pe = new Set((model ? model.elements : []).map(e => e.id));
  _applyModel0(r);
  const nn = Object.keys(model.nodes).map(Number).filter(k => !pn.has(k)), ne = model.elements.map(e => e.id).filter(k => !pe.has(k));
  if (nn.length || ne.length) { recentNew.nodes = nn; recentNew.elems = ne; }
};
const _selChanged0 = selChanged;
selChanged = function () { _selChanged0(); $("sbNE").textContent = `N: ${sel.nodes.size}, E: ${sel.elems.size}`; };  // eslint-disable-line no-func-assign

// =====================================================================
// デスクトップアプリ（pywebview）: Windows のファイル選択画面、ソフトの更新（開いたまま修正を反映）
// =====================================================================
const desk = () => (window.pywebview && window.pywebview.api) ? window.pywebview.api : null;
async function softUpdate() {
  const api = desk();
  // 作業中のモデルを引き継ぐ（元に戻すの履歴は消える）
  const content = await (await fetch("/api/export")).text();
  sessionStorage.setItem("fs_carry", JSON.stringify({ content, path: model.path || "", units: U() }));
  if (api && await api.is_dev()) { status("ソフトを更新中…"); await api.restart(); }
  location.reload();
}
window.addEventListener("load", async () => {
  $("btnUpdate").onclick = softUpdate;
  const carry = sessionStorage.getItem("fs_carry");
  if (carry) {
    sessionStorage.removeItem("fs_carry");
    const c = JSON.parse(carry);
    setTimeout(async () => { try { const r = await post("/api/open_content", { content: c.content, path: c.path });
      applyModel.seen = false; applyModel(r); onModelLoaded(); msg("ソフトを更新しました（モデルは引き継ぎ。元に戻すの履歴は消えます）", "ok"); }
      catch (e) { msg("モデルの引き継ぎに失敗: " + e.message, "e"); } }, 400);
  }
});
document.addEventListener("keydown", ev => { if (ev.key === "F5") { ev.preventDefault(); softUpdate(); } }, true);
// ファイル選択画面（デスクトップアプリのとき「参照...」を出す）
DLG.fileOpen.build = (function (orig) { return function (b) { const r = orig(b);
  if (desk()) { F("path").insertAdjacentHTML("afterend", `<button class="sb" id="f_browse">参照...</button>`);
    F("browse").onclick = async () => { const p = await desk().pick_open(); if (p) { F("path").value = p; loadModel("/api/open", { path: p }); } }; }
  return r; }; })(DLG.fileOpen.build);
DLG.fileSave.build = (function (orig) { return function (b) { const r = orig(b);
  if (desk()) { F("path").insertAdjacentHTML("afterend", `<button class="sb" id="f_browse">参照...</button>`);
    F("browse").onclick = async () => { const cur = val("path"); const i = Math.max(cur.lastIndexOf("\\"), cur.lastIndexOf("/"));
      const p = await desk().pick_save(cur.slice(i + 1) || "無題.fsj", i > 0 ? cur.slice(0, i) : ""); if (p) F("path").value = p.toLowerCase().endsWith(".fsj") ? p : p + ".fsj"; }; }
  return r; }; })(DLG.fileSave.build);
DLG.fileImport.build = (function (orig) { return function (b) { const r = orig(b);
  if (desk()) { F("path").insertAdjacentHTML("afterend", `<button class="sb" id="f_browse">参照...</button>`);
    F("browse").onclick = async () => { const p = await desk().pick_open(); if (p) F("path").value = p; }; }
  return r; }; })(DLG.fileImport.build);


// =====================================================================
// ウィンドウの大きさを変える（境目をドラッグ。ダブルクリックで隠す・出す。大きさは覚えておく）
// =====================================================================
// 初期の大きさは画面の幅・高さに合わせる（表示倍率が大きい画面でもモデルビューが狭くならないように）
const LAY = Object.assign({ lw: Math.round(Math.max(200, Math.min(300, window.innerWidth * 0.2))), rw: Math.round(Math.max(170, Math.min(250, window.innerWidth * 0.15))),
  bh: Math.round(Math.max(110, Math.min(200, window.innerHeight * 0.22))), lhide: false, rhide: false, bhide: false }, JSON.parse(localStorage.getItem("fs_layout") || "{}"));
function applyLayout() {
  const m = $("main"), c = $("center");
  m.style.setProperty("--lw", (LAY.lhide ? 0 : LAY.lw) + "px");
  m.style.setProperty("--rw", (LAY.rhide ? 0 : LAY.rw) + "px");
  c.style.setProperty("--bh", (LAY.bhide ? 28 : LAY.bh) + "px");
  $("left").classList.toggle("folded", LAY.lhide); $("right").classList.toggle("folded", LAY.rhide); $("bottom").classList.toggle("folded", LAY.bhide);
  $("bottom").classList.toggle("big", LAY.bh > c.clientHeight * 0.45);
  $("bToggle").textContent = LAY.bhide ? "▲" : (LAY.bh > c.clientHeight * 0.45 ? "▼" : "▲");
  localStorage.setItem("fs_layout", JSON.stringify(LAY));
  if (typeof onResize === "function") setTimeout(onResize, 0);
}
window.addEventListener("load", () => {
  applyLayout();
  document.querySelectorAll(".split").forEach(sp => {
    sp.addEventListener("pointerdown", ev => {
      ev.preventDefault(); try { sp.setPointerCapture(ev.pointerId); } catch (e) { /* 合成イベントなど */ } sp.classList.add("drag");
      const k = sp.dataset.s, mr = $("main").getBoundingClientRect(), cr = $("center").getBoundingClientRect();
      const move = e => {
        if (k === "left") { LAY.lhide = false; LAY.lw = Math.max(150, Math.min(e.clientX - mr.left, mr.width * 0.6)); }
        if (k === "right") { LAY.rhide = false; LAY.rw = Math.max(150, Math.min(mr.right - e.clientX, mr.width * 0.6)); }
        if (k === "bottom") { LAY.bhide = false; LAY.bh = Math.max(60, Math.min(cr.bottom - e.clientY, cr.height - 120)); }
        applyLayout(); };
      const up = () => { sp.classList.remove("drag"); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    sp.addEventListener("dblclick", () => { const k = sp.dataset.s;
      if (k === "left") LAY.lhide = !LAY.lhide; if (k === "right") LAY.rhide = !LAY.rhide; if (k === "bottom") LAY.bhide = !LAY.bhide; applyLayout(); });
  });
  // ▲▼: 下のウィンドウを大きく／元に戻す
  $("bToggle").onclick = () => { const ch = $("center").clientHeight;
    if (LAY.bhide) LAY.bhide = false; else if (LAY.bh > ch * 0.45) LAY.bh = LAY.bhSmall || 190; else { LAY.bhSmall = LAY.bh; LAY.bh = Math.round(ch * 0.6); }
    applyLayout(); };
  window.addEventListener("resize", applyLayout);
});

// =====================================================================
// マウスで描く（Gen NX と同じ: 作業面＋点グリッド・線グリッド、節点・要素中点・グリッドへのスナップ、描きかけの線の表示）
// =====================================================================
const DEF_GRID = { xs: [], ys: [], z: 0, on: true, plane: "XY", pdx: 1000, pdy: 1000, pon: true };
function wgrid() { return Object.assign({}, DEF_GRID, model.grid || {}); }
function to3(g, u, v) { return g.plane === "XZ" ? [u, g.z, v] : g.plane === "YZ" ? [g.z, u, v] : [u, v, g.z]; }
function planeNormal(g) { return g.plane === "XZ" ? new THREE.Vector3(0, 1, 0) : g.plane === "YZ" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1); }
function uvOf(g, p) { return g.plane === "XZ" ? [p.x, p.z] : g.plane === "YZ" ? [p.y, p.z] : [p.x, p.y]; }
function rayPlane(mx, my, g) {
  const r = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2((mx / r.width) * 2 - 1, -(my / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const pl = new THREE.Plane(planeNormal(g), -g.z); const hit = new THREE.Vector3();
  return raycaster.ray.intersectPlane(pl, hit) ? hit : null;
}
function gridExtent(g) {           // 点グリッドを描く範囲（モデルの範囲＋余白、作業面上）
  const b = bounds(); const pad = Math.max(g.pdx || 1000, (g.pdy || 1000)) * 3;
  const [u0, v0] = uvOf(g, b.min), [u1, v1] = uvOf(g, b.max);
  return [Math.min(u0, u1) - pad, Math.min(v0, v1) - pad, Math.max(u0, u1) + pad, Math.max(v0, v1) + pad];
}
let snapMid = true;
// 画面の点 (mx, my) をスナップ: 節点 → 要素の中点 → 線グリッドの交点 → 点グリッド → 作業面上の点
function snapAt(mx, my) {
  const g = wgrid(); const tol = 10;
  let best = null, bd = tol;
  for (const k in model.nodes) { const s = screenOf(k); if (s[2] > 1) continue; const d = Math.hypot(s[0] - mx, s[1] - my); if (d < bd) { bd = d; best = { type: "節点", node: +k, p: model.nodes[k].slice() }; } }
  if (best) return best;
  if (snapMid && $("chkSnapNode") && $("chkSnapNode").checked) {
    const r = renderer.domElement.getBoundingClientRect();
    for (const e of model.elements) { const m = nodeP(e.n1).lerp(nodeP(e.n2), 0.5); const q = m.clone().project(camera); if (q.z > 1) continue;
      const d = Math.hypot((q.x + 1) / 2 * r.width - mx, (1 - q.y) / 2 * r.height - my); if (d < bd) { bd = d; best = { type: "要素中点", p: m.toArray(), elem: e.id }; } }
    if (best) return best;
  }
  if (g.on !== false && g.xs.length && g.ys.length && (!$("chkSnapGrid") || $("chkSnapGrid").checked)) {
    const r = renderer.domElement.getBoundingClientRect();
    for (const u of g.xs) for (const v of g.ys) { const P = to3(g, u, v); const q = V(P).project(camera); if (q.z > 1) continue;
      const d = Math.hypot((q.x + 1) / 2 * r.width - mx, (1 - q.y) / 2 * r.height - my); if (d < bd) { bd = d; best = { type: "線グリッド", p: P }; } }
    if (best) return best;
  }
  const hit = rayPlane(mx, my, g); if (!hit) return null;
  let [u, v] = uvOf(g, hit);
  if (g.pon && g.pdx > 0) { u = Math.round(u / g.pdx) * g.pdx; v = Math.round(v / (g.pdy || g.pdx)) * (g.pdy || g.pdx); return { type: "点グリッド", p: to3(g, u, v) }; }
  return { type: "作業面", p: to3(g, u, v) };
}
// 描きかけの線（ラバーバンド）とスナップの印
function drawRubber(mx, my) {
  let svg = $("rubberSvg"); if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.id = "rubberSvg"; $("view").appendChild(svg); }
  if (!pickMode || !pickMode.fnPoint) { svg.innerHTML = ""; return; }
  const s = snapAt(mx, my); if (!s) { svg.innerHTML = ""; return; }
  const r = renderer.domElement.getBoundingClientRect(); const q = V(s.p).project(camera); const sx = (q.x + 1) / 2 * r.width, sy = (1 - q.y) / 2 * r.height;
  let h = `<rect x="${sx - 5}" y="${sy - 5}" width="10" height="10" class="snap ${s.type === "節点" ? "n" : ""}"/>`;
  const f = v => nf(Number(cL(v).toFixed(4)));
  let txt = `${s.type} (${s.p.map(f).join(", ")})`;
  if (pickMode.anchor) { const a = V(pickMode.anchor).project(camera); const ax = (a.x + 1) / 2 * r.width, ay = (1 - a.y) / 2 * r.height;
    h = `<line x1="${ax}" y1="${ay}" x2="${sx}" y2="${sy}"/>` + h;
    const L = Math.hypot(s.p[0] - pickMode.anchor[0], s.p[1] - pickMode.anchor[1], s.p[2] - pickMode.anchor[2]); txt += `　長さ ${f(L)} ${uL()}`; }
  h += `<text x="${sx + 9}" y="${sy - 8}">${esc(txt)}</text>`;
  svg.innerHTML = h;
}
onEmptyClick = function (ev) {                          // eslint-disable-line no-func-assign
  if (!pickMode || !pickMode.fnPoint) return;
  const r = renderer.domElement.getBoundingClientRect(); const s = snapAt(ev.clientX - r.left, ev.clientY - r.top);
  if (!s) return;
  if (s.type === "節点" && pickMode.fn) pickMode.fn(s.node); else pickMode.fnPoint(s.p.slice());
};
const _onPick1 = onPick;
onPick = function (ud, ev) {                            // eslint-disable-line no-func-assign
  if (pickMode && !ud.node) { if (pickMode.fnPoint) onEmptyClick(ev); return true; }   // 描画中は要素の上でもスナップ
  return _onPick1(ud, ev);
};
gridPoints = function () { const g = wgrid(); if (g.on === false || !g.xs.length || !g.ys.length) return [];   // eslint-disable-line no-func-assign
  const out = []; for (const u of g.xs) for (const v of g.ys) out.push(to3(g, u, v)); return out; };
drawExtras = function () {                              // eslint-disable-line no-func-assign
  _drawExtras0();
  const g = wgrid(); const show = model.grid || (pickMode && (pickMode.fnPoint || pickMode.cad));
  if (!show || g.on === false) return;
  const GB = new SegBatch();
  if (g.xs.length && g.ys.length) {
    const u0 = Math.min(...g.xs), u1 = Math.max(...g.xs), v0 = Math.min(...g.ys), v1 = Math.max(...g.ys);
    for (const u of g.xs) GB.seg(V(to3(g, u, v0)), V(to3(g, u, v1)), 0x94a3b8);
    for (const v of g.ys) GB.seg(V(to3(g, u0, v)), V(to3(g, u1, v)), 0x94a3b8);
  }
  GB.flush(G.extra, 0.7);
  if (g.pon && g.pdx > 0) {                             // 点グリッド（多すぎるときは間引いて表示）
    let [a0, b0, a1, b1] = gridExtent(g); let du = g.pdx, dv = g.pdy || g.pdx;
    while (((a1 - a0) / du) * ((b1 - b0) / dv) > 40000) { du *= 2; dv *= 2; }
    const pos = [], col = [];
    for (let u = Math.ceil(a0 / du) * du; u <= a1; u += du) for (let v = Math.ceil(b0 / dv) * dv; v <= b1; v += dv) { pos.push(...to3(g, u, v)); col.push(0.42, 0.47, 0.56); }
    if (pos.length) G.extra.add(pointsObj(pos, col, 3));
  }
};
extraLabels = function () {                             // eslint-disable-line no-func-assign
  _extraLabels0();
  const g = wgrid(); if (!model.grid || g.on === false || !g.xs.length || !g.ys.length) return;
  const v0 = Math.min(...g.ys), u0 = Math.min(...g.xs);
  g.xs.forEach((u, i) => addLabel(V(to3(g, u, v0)), `X${i + 1}`, "lb-grid"));
  g.ys.forEach((v, i) => addLabel(V(to3(g, u0, v)), `${g.plane === "XY" ? "Y" : "Z"}${i + 1}`, "lb-grid"));
};

// 作業面・グリッドのダイアログ（Gen NX: 表示 > グリッド/スナップ、構造 > UCS の平面）
DLG.grid = { title: "作業面・グリッド", keep: true, build(b) {
  const g = wgrid(); const L = uL();
  const toSp = a => { if (!a.length) return ""; return a.slice(1).map((v, i) => nf(cL(v - a[i]))).join(", "); };
  b.innerHTML = fs("作業面（UCS の平面）", fr("平面", selH("plane", [["XY", "X-Y 平面（伏図）"], ["XZ", "X-Z 平面（立面）"], ["YZ", "Y-Z 平面（立面）"]], g.plane))
      + fr("位置", inp("z", nf(cL(g.z)), L)) + `<div class="btnrow"><button id="f_zpick">節点をクリックして位置を合わせる</button></div>`
      + `<div class="hint">X-Y は高さ Z、X-Z は Y の値、Y-Z は X の値。階ごと・通りごとに切り替えて描きます。</div>`)
    + fs("点グリッド", chk("pon", "点グリッドを表示・スナップ", g.pon) + fr("間隔 u, v", `<input id="f_pdx" class="n" value="${nf(cL(g.pdx))}"><input id="f_pdy" class="n" value="${nf(cL(g.pdy))}"><span class="u">${L}</span>`))
    + fs("線グリッド（通り芯）", fr("原点 u, v", `<input id="f_ox" class="n" value="${nf(cL(g.xs[0] || 0))}"><input id="f_oy" class="n" value="${nf(cL(g.ys[0] || 0))}"><span class="u">${L}</span>`)
      + fr("u 方向の間隔", inp("xs", toSp(g.xs), L)) + fr("v 方向の間隔", inp("ys", toSp(g.ys), L))
      + `<div class="hint">「反復回数@間隔」（例 3@6, 8）。交点は優先してスナップします。</div>`)
    + chk("on", "グリッドを使う", g.on !== false);
  F("zpick").onclick = () => setPick("位置を合わせる節点をクリック", k => { const i = { XY: 2, XZ: 1, YZ: 0 }[val("plane")]; F("z").value = nf(cL(model.nodes[k][i])); setPick(null); });
  return { apply: wrap(async () => {
    const acc = (o, t) => { if (!String(t).trim()) return []; const out = [o]; for (const d of parseSpacing(t)) out.push(out[out.length - 1] + d); return out; };
    await cmd("grid_set", { plane: val("plane"), z: toL(num("z")), pon: F("pon").checked, pdx: toL(num("pdx", 1)), pdy: toL(num("pdy", 1)),
      xs: acc(num("ox"), val("xs")).map(toL), ys: acc(num("oy"), val("ys")).map(toL), on: F("on").checked });
    openDlg("grid"); }) };
} };

// 要素生成（クリック）: 作業面上をクリックしていくと連続して梁を描く。描きかけの線と長さを表示
DLG.elemAdd.build = (function (orig) { return function (b) {
  const r = orig(b);
  b.insertAdjacentHTML("afterbegin", `<div class="hint" style="background:#fff7d6;padding:4px 6px;border:1px solid #e0b100">「モデル上で…クリック」を押すと、作業面（構造 > 作業面・グリッド）の上で、節点・要素の中点・グリッドにスナップしながら連続して描けます。Esc で終了。</div>`);
  F("click").onclick = () => { let last = null;
    const go = async (p) => {
      if (last === null) { last = p; pickMode.anchor = p; requestRender(); return; }
      if (Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < 1e-6) return;
      const ok = await cmd("elem_add", { type: val("type"), mat: +val("mat"), sec: +val("sec"), angle: num("ang"), coords: [[last, p]] });
      if (ok) { last = p; setPick("続けて次の点をクリック（Esc で終了）", nodeFn, ptFn); pickMode.anchor = p; } };
    const nodeFn = k => go(model.nodes[k].slice()), ptFn = p => go(p);
    setPick("要素の始点をクリック（節点・要素の中点・グリッドにスナップ）", nodeFn, ptFn); drawExtras(); };
  return r; }; })(DLG.elemAdd.build);

// 外部ファイル読み込み（AutoCAD DXF）
DLG.dxf = { title: "外部ファイル読み込み（AutoCAD DXF）", build(b) {
  let content = null, path = "";
  b.innerHTML = fs("DXF ファイル（ASCII）", `<input id="f_file" type="file" accept=".dxf">` + (desk() ? ` <button class="sb" id="f_browse">参照...</button>` : "") + `<div id="f_info" class="hint">IJCAD・AutoCAD・Rhino で書き出した DXF の線（LINE・ポリライン・ブロック）を部材にします。</div>`)
    + fs("読み込む画層", `<div id="f_layers" class="lst"></div>`)
    + fs("単位・位置", fr("尺度", inp("scale", "", "mm/単位（空欄=ファイルの単位）")) + fr("移動 dx, dy, dz", `<input id="f_ox" class="n" value="0"><input id="f_oy" class="n" value="0"><input id="f_oz" class="n" value="0"><span class="u">${uL()}</span>`))
    + fs("要素", fr("タイプ", selH("type", TYPES, "BEAM")) + fr("材料", selH("mat", matOpts(), firstKey(model.materials))) + fr("断面", selH("sec", secOpts(), firstKey(model.sections)))
      + chk("isect", "交差点で要素分割", true));
  const show = async (body) => {
    try { const r = await post("/api/dxf_layers", body);
      F("info").innerHTML = `線 ${r.count} 本、ファイルの単位 → ${r.units} mm/単位、範囲 (${r.min.map(v => nf(+v.toFixed(3))).join(", ")}) 〜 (${r.max.map(v => nf(+v.toFixed(3))).join(", ")})`;
      F("layers").innerHTML = `<table>${Object.entries(r.layers).map(([k, n]) => `<tr><td><label><input type="checkbox" value="${esc(k)}" checked> ${esc(k)}</label></td><td>${n} 本</td></tr>`).join("")}</table>`;
    } catch (e) { alert(e.message); } };
  F("file").onchange = async () => { const f = F("file").files[0]; if (!f) return; const buf = await f.arrayBuffer();
    let t; try { t = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { t = new TextDecoder("shift_jis").decode(buf); }
    content = t; path = ""; show({ content }); };
  if (F("browse")) F("browse").onclick = async () => { const p = await desk().pick_open(); if (p) { path = p; content = null; show({ path }); } };
  return { applyLabel: "読み込み", apply: wrap(async () => {
    if (!content && !path) throw new Error("DXF ファイルを選んでください");
    const layers = [...F("layers").querySelectorAll("input:checked")].map(i => i.value);
    await cmd("dxf_import", { content: content || undefined, path: path || undefined, layers, scale: num("scale", 0), dx: toL(num("ox")), dy: toL(num("oy")), dz: toL(num("oz")),
      type: val("type"), mat: +val("mat"), sec: +val("sec"), intersect: F("isect").checked });
    setView("iso"); }) };
} };

window.addEventListener("load", () => {
  const cv = renderer.domElement;
  cv.addEventListener("pointermove", ev => { if (pickMode && pickMode.fnPoint) { const r = cv.getBoundingClientRect(); drawRubber(ev.clientX - r.left, ev.clientY - r.top); } });
  // setPick を閉じたらラバーバンドも消す
  const sp = setPick; setPick = function (h, fn, fp) { sp(h, fn, fp); if (!fp) { const s = $("rubberSvg"); if (s) s.innerHTML = ""; } drawExtras(); };  // eslint-disable-line no-func-assign
  const m = document.querySelector(".fmenu .ddm"); if (m) m.insertAdjacentHTML("beforeend", `<button data-dlg="dxf">外部ファイル読み込み（AutoCAD DXF）</button>`);
  const b = m && m.querySelector('[data-dlg="dxf"]'); if (b) b.onclick = () => { closeMenus(); openDlg("dxf"); };
});
