/* TecSA ブラウザ版の起動（サーバー無し）。
 * 計算部分（Python の framesolver パッケージ）を Pyodide（ブラウザで動く Python）で動かし、
 * 画面が呼ぶ /api/... を、ページの中の Python に直接つなぐ（fetch の置き換え）。
 * 使う人ごとにモデルは別々（このブラウザの中だけ）。モデルはこのブラウザに自動で保存し、次に開いたとき戻す。
 * デスクトップ版（サーバーあり）ではこのファイルは読み込まない。
 */
"use strict";
window.TECSA_WEB = true;
(function () {
  const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
  const KEY = "tecsa_model_v1";
  const realFetch = window.fetch.bind(window);
  let py = null, handle = null;

  // 読み込み中の表示
  const ov = document.createElement("div");
  ov.id = "bootOv";
  ov.innerHTML = `<div class="bx"><div class="lg">TecSA</div><div class="sb">tectonica Structural Analysis（テスト版・ブラウザ版）</div>
    <div id="bootMsg">計算エンジンを準備しています…（初回は 30 秒〜1 分ほど。2 回目からは速くなります）</div><div class="bar"><i id="bootBar"></i></div></div>`;
  const css = document.createElement("style");
  css.textContent = `#bootOv{position:fixed;inset:0;z-index:999;background:#21272a;color:#e8eaed;display:flex;align-items:center;justify-content:center;font-family:"Meiryo UI",sans-serif}
    #bootOv .bx{width:460px;text-align:center}#bootOv .lg{font-size:40px;font-weight:700;letter-spacing:2px}#bootOv .sb{color:#a3aab1;margin:4px 0 24px}
    #bootMsg{font-size:13px;margin-bottom:10px}#bootOv .bar{height:6px;background:#3a4248;border-radius:3px;overflow:hidden}#bootBar{display:block;height:100%;width:3%;background:#e0335c;transition:width .4s}`;
  document.head.appendChild(css);
  const setP = (t, w) => { const m = document.getElementById("bootMsg"), b = document.getElementById("bootBar"); if (m && t) m.textContent = t; if (b) b.style.width = w + "%"; };
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(ov));

  const ready = (async () => {
    await new Promise((res, rej) => { const s = document.createElement("script"); s.src = PYODIDE + "pyodide.js"; s.onload = res; s.onerror = () => rej(new Error("Pyodide を読み込めません（インターネット接続を確認）")); document.head.appendChild(s); });
    setP("Python を起動しています…", 20);
    py = await loadPyodide({ indexURL: PYODIDE });
    setP("数値計算ライブラリ（numpy・scipy）を読み込んでいます…", 40);
    await py.loadPackage(["numpy", "scipy"]);
    setP("解析プログラムを読み込んでいます…", 80);
    const src = await (await realFetch("py.json")).json();
    for (const [name, text] of Object.entries(src)) {
      py.FS.mkdirTree("/home/pyodide/" + name.split("/")[0]); py.FS.writeFile("/home/pyodide/" + name, text); }
    py.runPython(`
import sys, json
sys.path.insert(0, "/home/pyodide")
from types import SimpleNamespace
from framesolver import app, project as _P
_H = app.make_handler()
class _W(_H):
    server = SimpleNamespace(server_address=("127.0.0.1", 0))
    def __init__(self):
        pass
def tecsa_handle(method, path, body):
    h = _W(); h.path = path; out = {}
    b = json.loads(body) if body else {}
    h._body = lambda: b
    def send(code, obj=None, raw=None, ctype="application/json"):
        if raw is None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        out["r"] = (int(code), raw.decode("utf-8", "replace"), ctype)
    h._send = send
    getattr(h, "do_" + method)()
    return out.get("r", (500, json.dumps({"message": "no response"}), "application/json"))
def tecsa_restore(text):
    app._set_model(_P.from_dict(json.loads(text)))
def tecsa_export():
    m = app.STATE.get("model")
    return json.dumps(_P.to_dict(m), ensure_ascii=False) if m is not None else ""
`);
    handle = py.globals.get("tecsa_handle");
    const saved = localStorage.getItem(KEY);
    if (saved) { try { py.globals.get("tecsa_restore")(saved); } catch (e) { console.warn("保存したモデルを戻せません", e); } }
    setP("準備できました", 100);
    setTimeout(() => ov.remove(), 250);
  })();
  ready.catch(e => setP("起動できません: " + e.message, 100));

  // モデルをこのブラウザに保存（変更のあと少し待ってから）
  let saveT = 0;
  const autosave = () => { clearTimeout(saveT); saveT = setTimeout(() => {
    try { const t = py.globals.get("tecsa_export")(); if (t) localStorage.setItem(KEY, t); } catch (e) { console.warn("自動保存できません（大きすぎる可能性）", e); } }, 800); };

  const NOT_WEB = /^\/api\/(gennx\/(?!read_tables)|v1\/open|v1\/save|save|open$)/;
  window.fetch = async function (input, init) {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
    await ready;
    const method = ((init && init.method) || "GET").toUpperCase();
    if (NOT_WEB.test(url.pathname) && !(url.pathname === "/api/open" && init && String(init.body || "").includes("/tmp/upload"))) {
      const msg = url.pathname.startsWith("/api/gennx") ? "Gen NX との連携はブラウザ版では使えません（デスクトップ版で使えます）"
        : "ブラウザ版はこのPCのファイルを直接読み書きしません。保存は「名前を付けて保存」（ダウンロード）、開くはファイルを選んでください";
      return new Response(JSON.stringify({ message: msg }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    const body = init && init.body ? String(init.body) : "";
    const r = handle(method, url.pathname + url.search, body).toJs();
    if (method !== "GET") autosave();
    return new Response(r[1], { status: r[0], headers: { "Content-Type": r[2] } });
  };

  // ファイルを Python 側の仮の場所に書く（MGT・DXF をファイル選択で読むとき）
  window.tecsaWriteFile = async (name, text) => { await ready; const p = "/tmp/upload/" + name.replace(/[\/:*?"<>|]/g, "_"); /* 日本語のファイル名はそのまま */ py.FS.mkdirTree("/tmp/upload");
    py.FS.writeFile(p, typeof text === "string" ? text : new Uint8Array(text)); return p; };   // 元のバイト列のまま（Shift-JIS の MGT も読める）
  // 保存（.fsj をダウンロード）
  window.tecsaDownload = async (name) => {
    await ready; const t = py.globals.get("tecsa_export")();
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "application/json" }));
    a.download = (name || "model").replace(/[\\/:*?"<>|]/g, "_") + ".fsj"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  // /api/export へのリンク（ダウンロード）もページの中で処理
  document.addEventListener("click", e => { const a = e.target.closest && e.target.closest('a[href="/api/export"]');
    if (a) { e.preventDefault(); window.tecsaDownload(a.getAttribute("download") ? a.getAttribute("download").replace(/\.fsj$/, "") : "model"); } }, true);
})();
