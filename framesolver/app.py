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

import sys as _sys
if getattr(_sys, "frozen", False):          # PyInstaller の .exe（web フォルダを同梱）
    WEB = os.path.join(getattr(_sys, "_MEIPASS", os.path.dirname(_sys.executable)), "web")
else:
    WEB = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web"))

GENNX_SVG = os.environ.get("FS_GENNX_SVG", r"C:\Program Files\MIDAS\MIDAS GEN NX\SVG")

LOCK = threading.RLock()
STATE = {"model": None, "name": "(未読込)", "report": None, "results": None, "path": None, "hist": None, "rev": 0}


def _bump():
    """モデル・結果が変わったら数を進める（画面が見て、AI など外からの変更を自動で読み直す）。"""
    STATE["rev"] = STATE.get("rev", 0) + 1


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


def _beam_base(name, Lb, nodes_x, sup):
    from .section_props import h_section
    m = Model(name)
    for k, xv in enumerate(nodes_x, start=1):
        m.add_node(k, xv, 0, 0)
    m.add_material(1, 205000, 0.3)
    hp = h_section(400, 200, 8, 13)            # H-400x200x8x13（強軸 Iy）
    m.add_section(1, hp.A, hp.Iy, hp.Iz, hp.J, Zy=hp.Zy, Zz=hp.Zz)
    m.section_names = {1: "H-400x200x8x13"}
    m.section_shapes = {1: ("H", [400, 200, 8, 13, 200, 13, 0, 0])}   # Gen NX へ送るときの寸法
    for k in range(1, len(nodes_x)):
        m.add_element(k, k, k + 1, 1, 1, "BEAM")
    for nid, flags in sup.items():
        m.set_support(nid, flags)
    return m


def empty_model(name="無題"):
    """起動時・新規: 空のモデル（材料 SN400B だけ用意。Gen NX の新規と同じく何も無い所から）。"""
    from . import project as P
    m = Model(name)
    P.apply(m, "material_set", {"name": "SN400B", "E": 205000.0, "nu": 0.3, "density": 7.85e-9})
    return m


def demo_simple_beam():
    """単純梁＋中央集中荷重。理論: 中央たわみ PL³/48EI、中央 M=PL/4、反力 P/2。"""
    m = _beam_base("単純梁 中央集中 P=10kN（L=6m, H-400x200x8x13）", 6000.0,
                   [0, 3000, 6000], {1: "111100", 3: "011100"})
    m.add_nodal_load("P", 2, fz=-10000.0)
    return m


def demo_simple_beam_member():
    """単純梁（1 要素）＋部材途中 a=2m に集中荷重。理論: M=Pab/L、反力 Pb/L・Pa/L。"""
    m = _beam_base("単純梁 部材途中の集中 P=10kN @2m（L=6m）", 6000.0,
                   [0, 6000], {1: "111100", 2: "011100"})
    m.add_beam_load("P", 1, -10000.0, "global_z", "POINT", a=2000.0)
    return m


def demo_simple_udl():
    """単純梁＋等分布 w=10 kN/m。理論: 中央 M=wL²/8、中央たわみ 5wL⁴/384EI。"""
    m = _beam_base("単純梁 等分布 w=10kN/m（L=6m）", 6000.0,
                   [0, 6000], {1: "111100", 2: "011100"})
    m.add_beam_load("w", 1, -10.0, "global_z")
    return m


def demo_cantilever():
    """片持ち梁＋先端集中。理論: 固定端 M=-PL（上端引張）、先端たわみ PL³/3EI。"""
    m = _beam_base("片持ち梁 先端集中 P=10kN（L=3m）", 3000.0,
                   [0, 3000], {1: "111111"})
    m.add_nodal_load("P", 2, fz=-10000.0)
    return m


def demo_fixed_udl():
    """両端固定梁＋等分布。理論: 端 M=-wL²/12、中央 M=+wL²/24、中央たわみ wL⁴/384EI。"""
    m = _beam_base("両端固定梁 等分布 w=10kN/m（L=6m）", 6000.0,
                   [0, 6000], {1: "111111", 2: "111111"})
    m.add_beam_load("w", 1, -10.0, "global_z")
    return m


DEMOS = {"frame": demo_model, "simplebeam": demo_simple_beam,
         "simplebeam_member": demo_simple_beam_member, "simple_udl": demo_simple_udl,
         "cantilever": demo_cantilever, "fixed_udl": demo_fixed_udl}

SAMPLE_MGT = [os.path.join(os.path.expanduser("~"), "OpenBot", "Shared", "midasfile",
                           "samples", "sample1.mgt")]


def load_data(m: Model):
    """荷重ケースごとの荷重（表示用）と合計（全体 X, Y, Z、N）。"""
    import numpy as np
    from .core import local_axes, load_pieces
    from .solver import element_loads
    lcs = list(m.load_cases())
    out = {}
    for lc in lcs:
        nodal = [[n] + list(map(float, v)) for (c, n), v in m.nodal_loads.items() if c == lc]
        beam = [{"elem": b.elem_id, "type": b.type, "dir": b.direction, "w": b.w,
                 "w2": b.w2 if b.w2 is not None else b.w, "a": b.a, "b": b.b, "proj": b.projection}
                for b in m.beam_loads if b.lc == lc]
        tot = np.zeros(3)
        for n in nodal:
            tot += n[1:4]
        parts = {"selfweight": np.zeros(3), "floor": np.zeros(3), "beam": np.zeros(3)}
        floor_beam = []
        for eid, loads in element_loads(m, lc).items():
            e = m.elements[eid]
            x, y, z, L = local_axes(m.nodes[e.n1], m.nodes[e.n2], e.angle)
            R = np.vstack([x, y, z])
            for bl in loads:
                pts, segs = load_pieces(bl, x, y, z, L)
                f = sum((R.T @ P for _, P in pts), np.zeros(3)) + \
                    sum((R.T @ ((q1 + q2) / 2 * (s2 - s1)) for s1, s2, q1, q2 in segs), np.zeros(3))
                tot += f
                src = getattr(bl, "source", None) or ("beam" if bl in m.beam_loads else "selfweight")
                parts[src] += f
                if src == "floor":
                    floor_beam.append({"elem": eid, "dir": bl.direction, "a": bl.a, "b": bl.b,
                                       "w": bl.w, "w2": bl.w2})
        out[lc] = {"nodal": nodal, "beam": beam, "floor_beam": floor_beam,
                   "selfweight": m.selfweight.get(lc),
                   "total": list(map(float, tot)), "selfweight_total": list(map(float, parts["selfweight"])),
                   "floor_total": list(map(float, parts["floor"]))}
    combos = {c: m.combo_terms(c) for c in m.combos}
    return {"cases": out, "combos": combos}


def model_geometry(m: Model):
    from .floorload import floor_report
    from .project import CASE_TYPES
    names = m.section_names or {}
    flag = lambda f: "".join("1" if x else "0" for x in f) if f else "000000"  # noqa: E731
    return {
        "name": m.name,
        "nodes": {str(n): list(xyz) for n, xyz in m.nodes.items()},
        "elements": [{"id": e.id, "n1": e.n1, "n2": e.n2, "type": e.type, "sec": e.sec, "mat": e.mat,
                      "angle": e.angle, "secName": names.get(e.sec, str(e.sec)),
                      "ri": flag(e.release_i), "rj": flag(e.release_j),
                      "pin": [bool(e.release_i and any(e.release_i[3:])),
                              bool(e.release_j and any(e.release_j[3:]))]}
                     for e in m.elements.values()],
        "supports": {str(n): flags for n, flags in m.supports.items()},
        "springs": {str(n): list(map(float, k)) for n, k in m.springs.items()},
        "rigid_links": m.rigid_links,
        "stories": m.stories,
        "load_cases": m.load_cases(),
        "case_defs": [{"name": c, "type": m.case_defs.get(c, {}).get("type", "D"),
                       "desc": m.case_defs.get(c, {}).get("desc", "")} for c in m.load_cases()],
        "case_types": CASE_TYPES,
        "combos": list(m.combos),
        "combo_defs": {k: {"type": m.combo_types.get(k, "ADD"), "items": [list(t) for t in v]}
                       for k, v in m.combos.items()},
        "loads": load_data(m),
        "floor_types": m.floor_types,
        "floor_loads": m.floor_loads,
        "floor_report": floor_report(m) if m.floor_loads else [],
        "nodal_masses": {str(k): list(map(float, v)) for k, v in m.nodal_masses.items()},
        "selfweight_mass": m.selfweight_mass,
        "load_mass": {"items": [list(t) for t in m.load_mass.get("items", [])],
                      "dirs": list(m.load_mass.get("dirs", [True, True, False]))},
        "materials": {str(k): {"name": m.material_names.get(k, f"材料{k}"), "E": v.E, "nu": v.nu,
                               "density": v.density, "wd": v.weight_density} for k, v in m.materials.items()},
        "sections": {str(k): {"name": names.get(k, str(k)), "A": v.A, "Iy": v.Iy, "Iz": v.Iz, "J": v.J,
                              "Asy": v.Asy, "Asz": v.Asz, "Zy": v.Zy, "Zz": v.Zz,
                              "shape": list(m.section_shapes[k]) if k in m.section_shapes else None}
                     for k, v in m.sections.items()},
        "groups": getattr(m, "groups", {}) or {},
        "grid": getattr(m, "grid", None),
        "offsets": {str(k): v for k, v in (getattr(m, "offsets", {}) or {}).items()},
        "panel_zone": getattr(m, "panel_zone", None) or {"on": False, "factor": 1.0, "output": 1},
        "path": STATE.get("path"),
        "can_undo": bool(STATE["hist"] and STATE["hist"].undo),
        "can_redo": bool(STATE["hist"] and STATE["hist"].redo),
        "analyzed": STATE.get("results") is not None,
    }


def _results():
    """解析結果（全荷重ケース・組合せ）。モデルを変えると消える（Gen NX と同じ）。"""
    if STATE.get("results") is None:
        import time
        t0 = time.time()
        STATE["results"] = solve(STATE["model"])
        STATE["solve_time"] = time.time() - t0
    return STATE["results"]


def static_result(m: Model, lc):
    res = _results()
    if lc not in res:
        raise ValueError(f"荷重ケース {lc} の結果がありません")
    r = res[lc]
    diag = member_diagrams(m, lc, n=13, result=r)   # 12 等分: Gen NX の 1/4・2/4・3/4 点を含む
    return {
        "lc": lc,
        "disp": {str(n): list(map(float, r.disp[n])) for n in m.nodes},
        "reactions": {str(n): list(map(float, v)) for n, v in r.reactions.items()},
        "member_forces": {str(eid): [list(map(float, fi)), list(map(float, fj))]
                          for eid, (fi, fj) in r.member_forces.items()},
        "diagrams": {str(eid): d for eid, d in diag.items()},
    }


def analysis_summary():
    import numpy as np
    m = STATE["model"]
    res = _results()
    any_r = next(iter(res.values())) if res else None
    info = getattr(any_r, "info", {}) if any_r is not None else {}
    lines = [f"線形静的解析 完了（荷重ケース {len(m.load_cases())}・組合せ {len(m.combos)}、"
             f"{STATE.get('solve_time', 0):.2f} 秒）"]
    for d in info.get("diaphragms", []):
        lines.append(f"剛床 {d['name']}（Z={d['level']:.0f}）: 節点 {d['nodes']} 個を代表点 "
                     f"({d['center'][0]:.0f}, {d['center'][1]:.0f}) に従属")
    if info.get("released"):
        lines.append(f"支点と重なる剛床・剛体連結の自由度 {info['released']} 個は支点を優先")
    af = info.get("auto_fixed") or {}
    if af:
        ex = "、".join(f"{k}({'・'.join(v)})" for k, v in list(af.items())[:8])
        lines.append(f"剛性のない自由度を自動拘束: 節点 {len(af)} 個（例 {ex}{' ほか' if len(af) > 8 else ''}）")
    rows = []
    for lc in m.load_cases():
        r = res[lc]
        s = np.sum([v for v in r.reactions.values()], axis=0) if r.reactions else np.zeros(6)
        rows.append({"lc": lc, "sum": list(map(float, s))})
    return {"messages": lines, "reaction_sums": rows}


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


def _set_model(m, path=None, report=None, keep_history=False):
    from .project import adopt, History
    STATE["model"] = adopt(m)
    STATE["path"] = path
    STATE["report"] = report
    STATE["results"] = None
    _bump()
    if not keep_history:
        STATE["hist"] = History()


DOCS = os.path.join(os.path.expanduser("~"), "Documents", "framesolver")


def make_handler():
    from . import project as P

    class H(BaseHTTPRequestHandler):
        def _send(self, code, obj=None, raw=None, ctype="application/json"):
            if raw is None:
                raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype + ("; charset=utf-8" if "json" in ctype or "html" in ctype or "javascript" in ctype or "css" in ctype else ""))
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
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

        def _geo(self, extra=None):
            return self._send(200, model_geometry(STATE["model"]) | {"report": STATE["report"], "rev": STATE.get("rev", 0)} | (extra or {}))

        def _port(self):
            return self.server.server_address[1]

        def _ensure_model(self):
            if STATE["model"] is None:
                _set_model(empty_model())
            return STATE["model"]

        def _do_cmd(self, op, args):
            """コマンド 1 つ（履歴に積む。失敗したら元に戻す）。"""
            m = self._ensure_model()
            STATE["hist"].push(m)
            try:
                msg = P.apply(m, op, args or {})
            except Exception:
                STATE["model"] = STATE["hist"].back(m); STATE["hist"].redo.clear()
                raise
            had = STATE.get("results") is not None
            STATE["results"] = None
            _bump()
            return msg + ("（モデルを変更したので解析結果を削除しました）" if had else "")

        def _v1_get(self, p, q):
            from . import api_v1 as A
            if p in ("/api/v1", "/api/v1/"):
                return self._send(200, A.guide(self._port()))
            if p == "/api/openapi.json":
                return self._send(200, A.openapi(self._port()))
            if p == "/api/v1/commands":
                return self._send(200, A.command_list())
            if p == "/api/v1/rev":
                return self._send(200, {"rev": STATE.get("rev", 0)})
            with LOCK:
                m = self._ensure_model()
                if p == "/api/v1/model":
                    return self._send(200, P.to_dict(m))
                if p == "/api/v1/summary":
                    return self._send(200, A.summary(m, STATE))
                if p == "/api/v1/results":
                    lc = (q.get("lc") or [""])[0]
                    return self._send(200, A.results(m, _results(), lc))
            return self._send(404, {"message": "unknown api（GET /api/v1 に一覧）"})

        def _v1_post(self, p, body):
            from . import api_v1 as A
            if p == "/api/v1/command":
                msg = self._do_cmd(body["op"], body.get("args", {}))
                return self._send(200, {"ok": True, "message": msg, "summary": A.summary(STATE["model"], STATE)})
            if p == "/api/v1/commands":
                done = []
                for i, c in enumerate(body.get("commands", [])):
                    try:
                        done.append(self._do_cmd(c["op"], c.get("args", {})))
                    except Exception as e:  # noqa: BLE001
                        return self._send(400, {"ok": False, "failed_index": i, "failed_op": c.get("op"), "message": str(e),
                                                "done": done, "summary": A.summary(STATE["model"], STATE)})
                return self._send(200, {"ok": True, "messages": done, "summary": A.summary(STATE["model"], STATE)})
            if p == "/api/v1/analyze":
                STATE["results"] = None
                r = analysis_summary(); _bump()
                return self._send(200, r)
            if p == "/api/v1/new":
                m = Model(body.get("name") or "無題")
                P.apply(m, "material_set", {"name": "SN400B", "E": 205000.0, "nu": 0.3, "density": 7.85e-9})
                _set_model(m)
                return self._send(200, {"ok": True, "message": "新規モデル（材料 1: SN400B）", "summary": A.summary(m, STATE)})
            if p in ("/api/v1/open", "/api/v1/save", "/api/v1/undo", "/api/v1/redo", "/api/v1/modal"):
                return None      # 既存の処理へ
            return self._send(404, {"message": "unknown api（GET /api/v1 に一覧）"})

        def do_PUT(self):
            p = self.path.split("?")[0]
            with LOCK:
                try:
                    if p == "/api/v1/model":
                        _set_model(P.from_dict(self._body()))
                        from . import api_v1 as A
                        return self._send(200, {"ok": True, "summary": A.summary(STATE["model"], STATE)})
                    return self._send(404, {"message": "unknown api"})
                except Exception as e:  # noqa: BLE001
                    return self._send(500, {"message": str(e)})

        def do_GET(self):
            p = self.path.split("?")[0]
            if p.startswith("/api/v1") or p == "/api/openapi.json":
                from urllib.parse import urlparse, parse_qs
                try:
                    return self._v1_get(p, parse_qs(urlparse(self.path).query))
                except Exception as e:  # noqa: BLE001
                    return self._send(500, {"message": str(e)})
            if p == "/api/files":
                return self._send(200, {"files": [f for f in SAMPLE_MGT if os.path.exists(f)],
                                        "docs": DOCS})
            if p == "/":
                return self._static("index.html")
            if p == "/api/model":
                with LOCK:
                    if STATE["model"] is None:
                        _set_model(demo_model())
                    return self._geo()
            if p == "/api/matdb":
                return self._send(200, {"materials": P.material_db()})
            if p == "/api/export":
                raw = json.dumps(P.to_dict(STATE["model"]), ensure_ascii=False, indent=1).encode("utf-8")
                return self._send(200, raw=raw, ctype="application/json")
            if p.startswith("/gxicon/"):
                return self._gxicon(p[len("/gxicon/"):])
            return self._static(p)

        def _gxicon(self, rel):
            # リボンのアイコンは、このPCに入っている Gen NX の SVG をその場で読む（リポジトリには入れない）。
            # Gen NX が無いPCでは 404 → 画面側が自作の線画に切り替える。
            from urllib.parse import unquote
            base = os.path.normpath(GENNX_SVG)
            path = os.path.normpath(os.path.join(base, unquote(rel).replace("/", os.sep)))
            if not path.startswith(base + os.sep) or not path.lower().endswith(".svg") or not os.path.isfile(path):
                return self._send(404, {"message": "not found"})
            self._send(200, raw=open(path, "rb").read(), ctype="image/svg+xml")

        def do_POST(self):
            with LOCK:
                return self._post()

        def _post(self):
            p = self.path.split("?")[0]
            try:
                body = self._body()
                if p.startswith("/api/v1/"):
                    r = self._v1_post(p, body)
                    if r is not None or p not in ("/api/v1/open", "/api/v1/save", "/api/v1/undo", "/api/v1/redo", "/api/v1/modal"):
                        return r
                    p = p.replace("/api/v1/", "/api/")           # 既存の処理（開く・保存・元に戻す・固有値）
                if p == "/api/current":
                    if STATE["model"] is None:
                        _set_model(empty_model())
                    return self._geo()
                if p == "/api/demo":
                    _set_model(DEMOS.get(body.get("name", "simplebeam"), demo_model)())
                    return self._geo()
                if p == "/api/new":
                    m = Model(body.get("name") or "無題")
                    P.apply(m, "material_set", {"name": "SN400B", "E": 205000.0, "nu": 0.3, "density": 7.85e-9})
                    _set_model(m)
                    return self._geo({"message": "新規プロジェクト（材料 SN400B を用意しました）"})
                if p == "/api/open":
                    path = body["path"].strip().strip('"')
                    if path.lower().endswith((".mgbx", ".mgb")):           # Gen NX・iGen のファイル: Gen NX に開かせて読む
                        from .gennx import GenNX
                        m, rep = GenNX().open_file(path)
                        _set_model(m, None, rep)
                        return self._geo({"message": f"Gen NX で開いて読み込みました: {os.path.basename(path)}"
                                                     + ("（反映できなかったもの: " + "、".join(rep["not_reflected"]) + "）" if rep.get("not_reflected") else "")})
                    if path.lower().endswith((".mgt", ".mgtx")):
                        from .mgt_bridge import model_from_mgt
                        m, rep = model_from_mgt(path, strict=False)
                        rep = {k: (list(v) if isinstance(v, (set,)) else v) for k, v in rep.items()}
                        _set_model(m, None, rep)
                    else:
                        _set_model(P.load(path), path)
                    return self._geo()
                if p == "/api/dxf_layers":
                    from . import dxf
                    d = dxf.parse(body.get("content") or body["path"])
                    import numpy as np
                    pts_ = np.array([q for s_ in d["segments"] for q in s_[:2]]) if d["segments"] else np.zeros((1, 3))
                    return self._send(200, {"layers": d["layers"], "units": d["units"], "count": len(d["segments"]),
                                            "min": pts_.min(0).tolist(), "max": pts_.max(0).tolist()})
                if p == "/api/open_content":
                    _set_model(P.from_dict(json.loads(body["content"])), body.get("path") or None)
                    return self._geo()
                if p == "/api/save":
                    path = (body.get("path") or STATE.get("path") or "").strip().strip('"')
                    if not path:
                        raise ValueError("保存先を入れてください")
                    if not path.lower().endswith(".fsj"):
                        path += ".fsj"
                    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
                    if os.path.exists(path) and path != STATE.get("path") and not body.get("overwrite"):
                        return self._send(409, {"message": f"{path} は既にあります。上書きしますか？", "exists": True})
                    P.save(STATE["model"], path); STATE["path"] = path
                    return self._geo({"message": f"保存しました: {path}"})
                if p == "/api/cmd":
                    return self._geo({"message": self._do_cmd(body["op"], body.get("args", {}))})
                if p in ("/api/undo", "/api/redo"):
                    h = STATE["hist"]
                    m = h.back(STATE["model"]) if p == "/api/undo" else h.forward(STATE["model"])
                    if m is None:
                        return self._geo({"message": "これ以上ありません"})
                    STATE["model"] = m; STATE["results"] = None; _bump()
                    return self._geo({"message": "元に戻しました" if p == "/api/undo" else "やり直しました"})
                if p == "/api/gennx/read_tables":                   # ブラウザ版: ブラウザが Gen NX の API から取った表
                    from .gennx import GenNX
                    m, rep = GenNX.from_tables(body.get("tables") or {}).read_model()
                    m.name = body.get("name") or "Gen NX から読込"
                    _set_model(m, None, rep)
                    return self._geo({"message": "Gen NX で開いているモデルを読み込みました"})
                if p == "/api/gennx/read":
                    from .gennx import GenNX
                    m, rep = GenNX().read_model()
                    _set_model(m, None, rep)
                    return self._geo()
                if p == "/api/gennx/push":
                    from .gennx import GenNX
                    r = GenNX().push_model(STATE["model"])
                    return self._send(200, {"message": f"Gen NX へ送信: 節点 {r['nodes']}・要素 {r['elements']}"})
                if p == "/api/gennx/results":
                    from .gennx import GenNX
                    g = GenNX()
                    if body.get("analyze"):
                        g.analyze(body.get("save_path") or None)
                    r = g.results(body["lc"])
                    conv = lambda d: {str(k): v for k, v in d.items()}  # noqa: E731
                    return self._send(200, {"disp": conv(r["disp"]), "reactions": conv(r["reactions"]),
                                            "beam": conv(r["beam"]), "heads": r["heads"]})
                if p == "/api/analyze":
                    STATE["results"] = None
                    r = analysis_summary(); _bump()
                    return self._send(200, r)
                if p == "/api/solve":
                    return self._send(200, static_result(STATE["model"], body["lc"]))
                if p == "/api/modal":
                    return self._send(200, modal_result(STATE["model"], int(body.get("num", 6))))
                return self._send(404, {"message": "unknown api"})
            except Exception as e:  # noqa: BLE001
                import traceback
                return self._send(500, {"message": f"{e}" if isinstance(e, (ValueError, KeyError)) else f"{type(e).__name__}: {e}",
                                        "trace": traceback.format_exc()})

        def log_message(self, *a):
            pass
    return H


def _watch_parent(pid):
    """デスクトップアプリの計算サーバー: ウィンドウ側のプロセスが終わったら自分も終わる（裏に残らないように）。"""
    import ctypes
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x00100000, False, int(pid))          # SYNCHRONIZE
    if not h:
        os._exit(0)
    k32.WaitForSingleObject(h, 0xFFFFFFFF)
    os._exit(0)


def _write_port_file(port, parent):
    """AI が接続先を見つけられるよう、いまの番号を %APPDATA%/framesolver/api.json に書く。"""
    try:
        d = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "framesolver")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "api.json"), "w", encoding="utf-8") as f:
            json.dump({"url": f"http://127.0.0.1:{port}", "port": port, "pid": os.getpid(), "desktop": bool(parent),
                       "guide": f"http://127.0.0.1:{port}/api/v1"}, f, ensure_ascii=False)
    except OSError:
        pass


def serve(port=8765, open_browser=True, parent=None):
    if parent and os.name == "nt":
        threading.Thread(target=_watch_parent, args=(parent,), daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler())
    url = f"http://127.0.0.1:{port}/"
    _write_port_file(port, parent)
    print(f"framesolver アプリ: {url}  （Ctrl+C で終了）")
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    import sys
    par = sys.argv[sys.argv.index("--parent") + 1] if "--parent" in sys.argv else None
    serve(port=int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765,
          open_browser="--no-browser" not in sys.argv, parent=par)
