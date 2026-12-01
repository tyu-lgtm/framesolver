"""/gxicon/: このPCの Gen NX の SVG アイコンだけを返す（フォルダの外・SVG 以外は返さない）。"""
import os
import sys
import threading
import urllib.request
import urllib.error
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from framesolver import app  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


srv = ThreadingHTTPServer(("127.0.0.1", 0), app.make_handler())
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()


def get(path):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}") as r:
            return r.status, r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        return e.code, ""


check(get("/gxicon/../../../Windows/win.ini")[0] == 404, "フォルダの外は返さない（..）")
check(get("/gxicon/%2e%2e/%2e%2e/Windows/win.ini")[0] == 404, "フォルダの外は返さない（%2e%2e）")
check(get("/gxicon/RibbonMenu/Thumbs.db")[0] == 404, "SVG 以外は返さない")
icon = "/gxicon/RibbonMenu/NodeElement/ico24_nodeelement_nodes_createelement.svg"
if os.path.isdir(app.GENNX_SVG):
    st, ct = get(icon)
    check(st == 200 and "svg" in ct, "Gen NX のアイコンを返す")
else:
    check(get(icon)[0] == 404, "Gen NX が無いPCでは 404（画面は自作の線画に切り替える）")
srv.shutdown()
print(f"\n全 {ok} 項目 OK。")
