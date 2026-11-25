"""framesolver のデスクトップ風アプリ。ローカルサーバー＋ブラウザ3Dビューア。

起動:  python -m framesolver.app        （既定ポート 8765、ブラウザを開く）
API はこの PC の中だけ（127.0.0.1）。外部には公開しない。
"""
from __future__ import annotations

import json
import os
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .core import Model
from .solver import solve
from .modal import modal
from .diagrams import member_diagrams

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web")
WEB = os.path.abspath(WEB)

STATE = {"model": None, "name": "(未読込)", "report": None}


def demo_model():
    """2層×1スパン×1スパンの立体ラーメン（見本）。単位 N, mm。"""
    m = Model("デモ（2層ラーメン）")
    s, h = 6000.0, 3500.0
    k = 1
    coords = {}
    for st in range(3):            # z: 0,1,2 層
        for i in range(2):
            for j in range(2):
                coords[k] = (i * s, j * s, st * h)
                m.add_node(k, *coords[k])
                if st == 0:
                    m.set_support(k, "111111")
                k += 1
    m.add_material(1, 205000, 0.3, density=7.85e-9)
    from .section_props import box
    bp = box(400, 400, 16)                          # 角形鋼管 400x400x16
    m.add_section(1, bp.A, bp.Iy, bp.Iz, bp.J, Zy=bp.Zy, Zz=bp.Zz)
    e = 1

    def nid(i, j, st):
        return st * 4 + i * 2 + j + 1
    for st in range(3):
        for i in range(2):
            for j in range(2):
                if st < 2:                              # 柱
                    m.add_element(e, nid(i, j, st), nid(i, j, st + 1), 1, 1, "BEAM"); e += 1
        if st >= 1:                                     # 梁（各層）
            m.add_element(e, nid(0, 0, st), nid(1, 0, st), 1, 1, "BEAM"); e += 1
            m.add_element(e, nid(1, 0, st), nid(1, 1, st), 1, 1, "BEAM"); e += 1
            m.add_element(e, nid(1, 1, st), nid(0, 1, st), 1, 1, "BEAM"); e += 1
            m.add_element(e, nid(0, 1, st), nid(0, 0, st), 1, 1, "BEAM"); e += 1
    # 地震風の水平荷重（X）と鉛直荷重
    for st in (1, 2):
        for i in range(2):
            for j in range(2):
                m.add_nodal_load("EX", nid(i, j, st), fx=20000)
                m.add_nodal_load("DL", nid(i, j, st), fz=-30000)
                m.add_nodal_mass(nid(i, j, st), 3000)
    return m


def demo_simple_beam():
    """単純梁＋中央集中荷重（いちばん簡単な例）。単位 N, mm。
    理論: 中央たわみ PL³/48EI、中央 M=PL/4、各反力 P/2。
    """
    from .section_props import h_section
    m = Model("単純梁（中央集中荷重 P=10kN）")
    Lb, P = 6000.0, 10000.0
    m.add_node(1, 0, 0, 0)
    m.add_node(2, Lb / 2, 0, 0)
    m.add_node(3, Lb, 0, 0)
    m.add_material(1, 205000, 0.3)
    hp = h_section(400, 200, 8, 13)            # H-400x200x8x13
    m.add_section(1, hp.A, hp.Iy, hp.Iz, hp.J, Zy=hp.Zy, Zz=hp.Zz)
    m.add_element(1, 1, 2, 1, 1, "BEAM")
    m.add_element(2, 2, 3, 1, 1, "BEAM")
    m.set_support(1, "111101")                 # ピン（Ry 自由）
    m.set_support(3, "011101")                 # ローラー（Dx, Ry 自由）
    m.add_nodal_load("P", 2, fz=-P)            # 中央に下向き集中荷重
    return m


DEMOS = {"frame": demo_model, "simplebeam": demo_simple_beam}


def model_geometry(m: Model):
    return {
        "name": m.name,
        "nodes": {str(n): list(xyz) for n, xyz in m.nodes.items()},
        "elements": [{"id": e.id, "n1": e.n1, "n2": e.n2, "type": e.type}
                     for e in m.elements.values()],
        "supports": {str(n): flags for n, flags in m.supports.items()},
        "load_cases": m.load_cases(),
    }


def static_result(m: Model, lc):
    r = solve(m, [lc])[lc]
    diag = member_diagrams(m, lc, n=11, result=r)
    return {
        "lc": lc,
        "disp": {str(n): list(map(float, r.disp[n])) for n in m.nodes},
        "reactions": {str(n): list(map(float, v)) for n, v in r.reactions.items()},
        "member_forces": {str(eid): [list(map(float, fi)), list(map(float, fj))]
                          for eid, (fi, fj) in r.member_forces.items()},
        "diagrams": {str(eid): d for eid, d in diag.items()},
    }


def modal_result(m: Model, num):
    res = modal(m, num_modes=num)
    out = []
    for i, T in enumerate(res.periods):
        shape = {}
        for n in m.nodes:
            base = res._index[n] * 6
            shape[str(n)] = list(map(float, res.shapes[base:base + 6, i]))
        out.append({"mode": i + 1, "T": float(T), "f": float(res.frequencies[i]),
                    "massX": float(res.participation_ratio["X"][i]),
                    "massY": float(res.participation_ratio["Y"][i]),
                    "massZ": float(res.participation_ratio["Z"][i]),
                    "shape": shape})
    return {"modes": out}


def make_handler():
    class H(BaseHTTPRequestHandler):
        def _send(self, code, obj=None, raw=None, ctype="application/json"):
            if raw is None:
                raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype + ("; charset=utf-8" if "json" in ctype or "html" in ctype or "javascript" in ctype or "css" in ctype else ""))
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(n) or b"{}") if n else {}

        def _static(self, rel):
            path = os.path.normpath(os.path.join(WEB, rel.lstrip("/")))
            if not path.startswith(WEB) or not os.path.isfile(path):
                return self._send(404, {"message": "not found"})
            ext = os.path.splitext(path)[1]
            ctype = {".html": "text/html", ".js": "application/javascript",
                     ".css": "text/css"}.get(ext, "application/octet-stream")
            self._send(200, raw=open(path, "rb").read(), ctype=ctype)

        def do_GET(self):
            p = self.path.split("?")[0]
            if p == "/":
                return self._static("index.html")
            if p == "/api/model":
                if STATE["model"] is None:
                    STATE["model"] = demo_model(); STATE["name"] = STATE["model"].name
                return self._send(200, model_geometry(STATE["model"]) | {"report": STATE["report"]})
            return self._static(p)

        def do_POST(self):
            p = self.path.split("?")[0]
            try:
                body = self._body()
                if p == "/api/demo":
                    name = body.get("name", "frame")
                    STATE["model"] = DEMOS.get(name, demo_model)(); STATE["report"] = None
                    return self._send(200, model_geometry(STATE["model"]))
                if p == "/api/open":
                    from .mgt_bridge import model_from_mgt
                    m, rep = model_from_mgt(body["path"], strict=False)
                    rep = {k: (list(v) if isinstance(v, (set,)) else v) for k, v in rep.items()}
                    STATE["model"] = m; STATE["report"] = rep
                    return self._send(200, model_geometry(m) | {"report": rep})
                if p == "/api/solve":
                    return self._send(200, static_result(STATE["model"], body["lc"]))
                if p == "/api/modal":
                    return self._send(200, modal_result(STATE["model"], int(body.get("num", 6))))
                return self._send(404, {"message": "unknown api"})
            except Exception as e:  # noqa: BLE001
                import traceback
                return self._send(500, {"message": f"{type(e).__name__}: {e}",
                                        "trace": traceback.format_exc()})

        def log_message(self, *a):
            pass
    return H


def serve(port=8765, open_browser=True):
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler())
    url = f"http://127.0.0.1:{port}/"
    print(f"framesolver アプリ: {url}  （Ctrl+C で終了）")
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    import sys
    serve(port=int(sys.argv[1]) if len(sys.argv) > 1 else 8765)
