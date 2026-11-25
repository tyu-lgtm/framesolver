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
    if (ev.shiftKey && ev.button === 0) {
      controls.enabled = false; rectStart = [ev.clientX, ev.clientY]; rectRemove = ev.ctrlKey;
      ev.preventDefault(); ev.stopPropagation();
    }
  }, true);
  window.addEventListener("pointermove", ev => {
    if (!rectStart) return;
    const r = view.getBoundingClientRect(); const b = $("selRect");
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
    rectStart = null; $("selRect").classList.add("hidden"); controls.enabled = true;
    if (xb - xa < 3 && yb - ya < 3) return;
    const w = view.clientWidth, h = view.clientHeight; const inside = {};
    for (const k in model.nodes) { const q = nodeP(k).project(camera);
      const sx = (q.x + 1) / 2 * w, sy = (1 - q.y) / 2 * h; inside[k] = sx >= xa && sx <= xb && sy >= ya && sy <= yb && q.z < 1; }
    const op = rectRemove ? "delete" : "add";
    for (const k in inside) if (inside[k]) sel.nodes[op](+k);
    for (const e of model.elements) if (inside[e.n1] && inside[e.n2]) sel.elems[op](e.id);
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
  if (first || (Object.keys(model.nodes).length && !applyModel.hadNodes)) setView("auto");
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
    b.innerHTML = fs("保存先（.fsj = framesolver のプロジェクト）", fr("パス", `<input id="f_path" type="text" value="${esc(def)}">`))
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
  nodeMove: { title: "節点コピー/移動", build(b) {
    const L = uL();
    b.innerHTML = fs("対象", idsField("n")) + fs("形式", radios("mode", [["copy", "コピー"], ["move", "移動"]], "copy"))
      + fs("等間隔", fr("dx", inp("dx", 0, L)) + fr("dy", inp("dy", 0, L)) + fr("dz", inp("dz", 0, L)) + fr("回数", inp("n", 1)));
    return { onSel: syncIds("n"), apply: wrap(() => cmd("node_translate", { ids: ids("n"), mode: radioVal("mode"), n: num("n", 1), dx: toL(num("dx")), dy: toL(num("dy")), dz: toL(num("dz")) })) };
  } },
  nodeDel: { title: "節点削除", build(b) {
    b.innerHTML = fs("対象", idsField("n")) + `<div class="hint">節点につながる要素・荷重・境界条件も削除します。</div>`;
    return { onSel: syncIds("n"), applyLabel: "削除", apply: wrap(async () => { const t = ids("n"); if (confirm(`節点 ${t.length} 個を削除しますか？`)) await cmd("node_delete", { ids: t }); }) };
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
  elemMove: { title: "要素コピー/移動", build(b) {
    const L = uL();
    b.innerHTML = fs("対象", idsField("e")) + fs("形式", radios("mode", [["copy", "コピー"], ["move", "移動"]], "copy"))
      + fs("等間隔", fr("dx", inp("dx", 0, L)) + fr("dy", inp("dy", 0, L)) + fr("dz", inp("dz", 0, L)) + fr("回数", inp("n", 1)))
      + `<div class="hint">コピー先に節点があれば共有します（重複節点のマージ）。端部結合条件もコピーします。</div>`;
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_translate", { ids: ids("e"), mode: radioVal("mode"), n: num("n", 1), dx: toL(num("dx")), dy: toL(num("dy")), dz: toL(num("dz")) })) };
  } },
  divide: { title: "要素分割", build(b) {
    b.innerHTML = fs("対象", idsField("e")) + fs("等分割", fr("分割数", inp("n", 2)))
      + `<div class="hint">梁要素荷重は分割後の各要素に振り分けます。端部結合条件は両端に残ります。</div>`;
    return { onSel: syncIds("e"), apply: wrap(() => cmd("elem_divide", { ids: ids("e"), n: num("n", 2) })) };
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
    for (const k in model.springs || {}) {                  // バネ: 節点の下にジグザグ
      const p = nodeP(k), h = S / 40, w = h / 4; const pts = [p.clone()];
      for (let i = 1; i <= 6; i++) pts.push(p.clone().add(new THREE.Vector3(i % 2 ? w : -w, 0, -h * i / 7)));
      pts.push(p.clone().add(new THREE.Vector3(0, 0, -h))); G.extra.add(line(pts, 0x7c3aed));
    }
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
    const em = {}; model.elements.forEach(e => em[e.id] = e);
    for (const [b, fac] of fb) { const e = em[b.elem]; if (!e) continue;
      const p1 = nodeP(e.n1), p2 = nodeP(e.n2), L = p1.distanceTo(p2);
      const dv = { global_x: new THREE.Vector3(1, 0, 0), global_y: new THREE.Vector3(0, 1, 0), global_z: new THREE.Vector3(0, 0, 1) }[b.dir] || new THREE.Vector3(0, 0, 1);
      const at = s => p1.clone().lerp(p2, s / L);
      const t1 = at(b.a).addScaledVector(dv, -Math.sign(b.w * fac || 1) * Lref * Math.abs(b.w * fac) / maxW);
      const t2 = at(b.b).addScaledVector(dv, -Math.sign(b.w2 * fac || 1) * Lref * Math.abs(b.w2 * fac) / maxW);
      G.extra.add(line([at(b.a), t1, t2, at(b.b)], 0xf97316, 0.8));
    }
  }
  if ($("chkAxes").checked && model.elements.length <= 3000) {
    const s = S / 45;
    for (const e of model.elements) { const p1 = nodeP(e.n1), p2 = nodeP(e.n2); const c = p1.clone().lerp(p2, 0.5); const ax = localAxes(p1, p2, e.angle || 0);
      G.extra.add(arrow(c, c.clone().addScaledVector(ax.x, s), 0xdc2626, s * 0.3), arrow(c, c.clone().addScaledVector(ax.y, s), 0x16a34a, s * 0.3), arrow(c, c.clone().addScaledVector(ax.z, s), 0x2563eb, s * 0.3)); }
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
  const r = 8, c = 9; let s = `<svg width="18" height="18" viewBox="0 0 18 18">`;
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
  document.querySelectorAll(".ltab").forEach(b => b.onclick = () => showLeft(b.dataset.l));
  $("dlgApply").onclick = () => curDlg && curDlg.apply && curDlg.apply();
  $("dlgClose").onclick = closeDlg;
  $("qUndo").onclick = () => undoRedo("/api/undo"); $("qRedo").onclick = () => undoRedo("/api/redo");
  $("qSave").onclick = quickSave; $("btnSaveR").onclick = quickSave;
  fetch("/api/files").then(r => r.json()).then(j => { window.DOCS = j.docs; });
  bindSelection();
}
window.addEventListener("load", bindEdit);
