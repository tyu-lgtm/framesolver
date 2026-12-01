"""外部の AI から使う API（v1）。サーバーを立てて HTTP で操作し、直接解いた結果と同じになるか、例が全部動くかを確かめる。"""
import json
import os
import sys
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from framesolver import app, solve  # noqa: E402
from framesolver import project as P  # noqa: E402
from framesolver import api_v1 as A  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


srv = ThreadingHTTPServer(("127.0.0.1", 0), app.make_handler())
URL = f"http://127.0.0.1:{srv.server_address[1]}"
threading.Thread(target=srv.serve_forever, daemon=True).start()


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(URL + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


st, g = call("GET", "/api/v1")
check(st == 200 and g["units"].startswith("N, mm") and "how_to" in g, "GET /api/v1: 使い方の説明")
st, o = call("GET", "/api/openapi.json")
check(st == 200 and o["openapi"].startswith("3.") and "/api/v1/commands" in o["paths"], "OpenAPI の説明書")
st, cl = call("GET", "/api/v1/commands")
check(st == 200 and set(cl) == set(P.COMMANDS) and all("description" in v for v in cl.values()), "全コマンドの一覧")

# 門形ラーメンを API だけで作って解く（説明の例そのもの）
H = A.HELP
seq = [("material_set", H["material_set"][1]), ("section_set", H["section_set"][1]), ("node_add", H["node_add"][1]),
       ("elem_add", H["elem_add"][1]), ("support_set", H["support_set"][1]), ("case_set", H["case_set"][1]),
       ("selfweight", H["selfweight"][1]), ("beam_load", H["beam_load"][1]), ("nodal_load", H["nodal_load"][1]),
       ("combo_set", H["combo_set"][1])]
call("POST", "/api/v1/new", {"name": "api"})
r0 = call("GET", "/api/v1/rev")[1]["rev"]
st, r = call("POST", "/api/v1/commands", {"commands": [{"op": a, "args": b} for a, b in seq]})
check(st == 200 and r["ok"] and r["summary"]["elements"] == 3, "コマンドをまとめて実行（門形ラーメン）")
check(call("GET", "/api/v1/rev")[1]["rev"] > r0, "変更番号が進む（画面が自動で読み直す）")
st, a = call("POST", "/api/v1/analyze", {})
check(st == 200, "解析")
st, res = call("GET", "/api/v1/results?lc=DL%2BEX")
m = P.from_dict(call("GET", "/api/v1/model")[1])
R = solve(m)["DL+EX"]
check(st == 200 and np.allclose(res["displacements"]["4"], R.disp[4]) and np.allclose(res["reactions"]["1"], R.reactions[1]),
      "結果（組合せ）: 変位・反力が直接解いたものと同じ")
check(set(res["beam_forces"]["3"]) == {"I", "1/4", "2/4", "3/4", "J"} and abs(res["reaction_sum"][0] + 50000) < 1e-6,
      "梁の断面力が I・1/4・2/4・3/4・J、反力の合計 = -水平力")
# 失敗は止まって理由を返す
st, r = call("POST", "/api/v1/commands", {"commands": [{"op": "case_set", "args": {"name": "LL"}}, {"op": "elem_add", "args": {"pairs": [[1, 99]], "mat": 1, "sec": 1}}]})
check(st == 400 and r["failed_index"] == 1 and "99" in r["message"] and "LL" in r["summary"]["load_cases"], "失敗したコマンドで止まり、理由と番号を返す")
st, r = call("GET", "/api/v1/results?lc=XX")
check(st == 500 and "XX" in r["message"], "無い荷重ケースはエラー")
# 例が全部動く（門形を土台に 1 つずつ）
base = call("GET", "/api/v1/model")[1]
bad = []
for op, (d, ex) in H.items():
    call("PUT", "/api/v1/model", base)
    st, r = call("POST", "/api/v1/command", {"op": op, "args": ex})
    if st != 200:
        bad.append((op, r.get("message")))
check(not bad, f"説明の例 {len(H)} 個がすべて動く {bad}")
# 保存・開く
path = os.path.join(os.environ.get("TEMP", "."), "fs_api_test.fsj")
st, r = call("POST", "/api/v1/save", {"path": path, "overwrite": True})
check(st == 200 and os.path.exists(path), "保存")
call("PUT", "/api/v1/model", base)
call("POST", "/api/v1/save", {"path": path, "overwrite": True})
call("POST", "/api/v1/new", {})
st, r = call("POST", "/api/v1/open", {"path": path})
saved = call("GET", "/api/v1/summary")[1]
check(st == 200 and saved["elements"] == len(base["elements"]) and saved["path"] == path, "開く（保存したモデルが戻る）")
os.remove(path)
srv.shutdown()
print(f"\n全 {ok} 項目 OK。")
