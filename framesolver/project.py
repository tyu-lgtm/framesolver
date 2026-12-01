"""モデルの編集コマンド・保存（JSON）・元に戻す。

画面（app.js）から {"op": コマンド名, ...引数} で呼ぶ。引数の単位は内部単位（N, mm）。
コマンド名と入力項目は MIDAS Gen NX のメニューに合わせる:
  節点/要素 … 節点生成・要素生成・押し出し・コピー/移動・分割・削除・要素属性変更
  特性     … 材料・断面
  境界条件 … 支持条件・節点バネ支持・梁要素の端部結合条件・剛体連結
  構造     … 層（剛床）・立体骨組の自動生成
  荷重     … 静的荷重ケース・自重・節点荷重・梁要素荷重・床荷重タイプ／床荷重の指定・
             節点質量・荷重を質量に変換
  結果     … 荷重組合せ
"""
from __future__ import annotations

import copy
import json
import math
import re

import numpy as np

from .core import Model, BeamLoad

G_ACC = 9806.65
LINE_TYPES = ("BEAM", "TRUSS", "TENSTR", "COMPTR")
CASE_TYPES = {"U": "ユーザー定義荷重", "D": "固定荷重", "L": "積載荷重", "LR": "屋根積載荷重",
              "W": "建物風荷重", "E": "地震荷重", "S": "積雪荷重", "T": "温度荷重"}

# 材料 DB（ユーザーが値を直せる）。鋼材は E=205000 N/mm²・ν=0.3・7.85 t/m³。
# コンクリートの E は RC 規準式 3.35e4·(γ/24)²·(Fc/60)^(1/3)、γ=23（Fc≤36）、ν=0.2、単位体積重量 24 kN/m³（RC）。
STEEL = ["SN400B", "SN490B", "SS400", "SM490A", "STKR400", "BCR295", "STK400", "STKN400B", "STKN490B"]


def material_db():
    out = []
    for g in STEEL:
        out.append({"name": g, "kind": "鋼材", "E": 205000.0, "nu": 0.3, "density": 7.85e-9})
    for fc in (18, 21, 24, 27, 30, 33, 36):
        E = 3.35e4 * (23 / 24) ** 2 * (fc / 60) ** (1 / 3)
        out.append({"name": f"Fc{fc}", "kind": "コンクリート", "E": round(E, -1), "nu": 0.2,
                    "density": 24e-6 / G_ACC})
    return out


# ---------------- 保存形式 ----------------
def to_dict(m: Model):
    sec_names = getattr(m, "section_names", {}) or {}
    shapes = getattr(m, "section_shapes", {}) or {}
    return {
        "format": "framesolver-project", "version": 1, "name": m.name,
        "nodes": {str(k): list(v) for k, v in m.nodes.items()},
        "materials": {str(k): {"name": m.material_names.get(k, f"材料{k}"), "E": v.E, "nu": v.nu,
                               "G": v.G, "density": v.density, "wd": v.weight_density}
                      for k, v in m.materials.items()},
        "sections": {str(k): {"name": sec_names.get(k, f"断面{k}"),
                              "shape": list(shapes[k]) if k in shapes else None,
                              "A": s.A, "Iy": s.Iy, "Iz": s.Iz, "J": s.J, "Asy": s.Asy, "Asz": s.Asz,
                              "Zy": s.Zy, "Zz": s.Zz} for k, s in m.sections.items()},
        "elements": [{"id": e.id, "n1": e.n1, "n2": e.n2, "mat": e.mat, "sec": e.sec, "type": e.type,
                      "angle": e.angle, "ri": e.release_i, "rj": e.release_j,
                      "fixity": list(e.fixity) if e.fixity else None} for e in m.elements.values()],
        "supports": {str(k): "".join("1" if f else "0" for f in v) for k, v in m.supports.items()},
        "springs": {str(k): list(map(float, v)) for k, v in m.springs.items()},
        "rigid_links": copy.deepcopy(m.rigid_links),
        "stories": copy.deepcopy(m.stories),
        "case_defs": copy.deepcopy(m.case_defs),
        "selfweight": {k: list(v) for k, v in m.selfweight.items()},
        "nodal_loads": [[lc, n] + list(map(float, v)) for (lc, n), v in m.nodal_loads.items()],
        "beam_loads": [{"lc": b.lc, "elem": b.elem_id, "w": b.w, "dir": b.direction, "type": b.type,
                        "a": b.a, "b": b.b, "w2": b.w2, "proj": b.projection} for b in m.beam_loads],
        "floor_types": copy.deepcopy(m.floor_types),
        "floor_loads": copy.deepcopy(m.floor_loads),
        "combos": {k: {"type": m.combo_types.get(k, "ADD"), "items": [list(t) for t in v]}
                   for k, v in m.combos.items()},
        "nodal_masses": {str(k): list(map(float, v)) for k, v in m.nodal_masses.items()},
        "selfweight_mass": m.selfweight_mass,
        "groups": copy.deepcopy(getattr(m, "groups", {}) or {}),
        "grid": copy.deepcopy(getattr(m, "grid", None)),
        "load_mass": {"items": [list(t) for t in m.load_mass.get("items", [])],
                      "dirs": list(m.load_mass.get("dirs", [True, True, False]))},
        "offsets": {str(k): copy.deepcopy(v) for k, v in (getattr(m, "offsets", {}) or {}).items()},
        "panel_zone": copy.deepcopy(getattr(m, "panel_zone", None) or {"on": False, "factor": 1.0, "output": 1}),
    }


def from_dict(d) -> Model:
    m = Model(d.get("name", ""))
    for k, v in d.get("nodes", {}).items():
        m.add_node(int(k), *v)
    for k, v in d.get("materials", {}).items():
        m.add_material(int(k), v["E"], v.get("nu", 0.3), v.get("G"), v.get("density", 0.0), v.get("wd"))
        m.material_names[int(k)] = v.get("name", f"材料{k}")
    for k, v in d.get("sections", {}).items():
        m.add_section(int(k), v["A"], v["Iy"], v["Iz"], v["J"], v.get("Asy", 0), v.get("Asz", 0),
                      v.get("Zy", 0), v.get("Zz", 0))
        m.section_names[int(k)] = v.get("name", f"断面{k}")
        if v.get("shape"):
            m.section_shapes[int(k)] = (v["shape"][0], list(v["shape"][1]))
    for e in d.get("elements", []):
        m.add_element(e["id"], e["n1"], e["n2"], e["mat"], e["sec"], e.get("type", "BEAM"),
                      e.get("angle", 0.0), e.get("ri"), e.get("rj"))
        if e.get("fixity"):
            m.elements[e["id"]].fixity = list(e["fixity"])
    for k, v in d.get("supports", {}).items():
        m.set_support(int(k), v)
    for k, v in d.get("springs", {}).items():
        m.add_spring(int(k), v)
    m.rigid_links = copy.deepcopy(d.get("rigid_links", []))
    m.stories = copy.deepcopy(d.get("stories", []))
    m.case_defs = copy.deepcopy(d.get("case_defs", {}))
    for k, v in d.get("selfweight", {}).items():
        m.set_selfweight(k, *v)
    for row in d.get("nodal_loads", []):
        m.add_nodal_load(row[0], row[1], *row[2:8])
    for b in d.get("beam_loads", []):
        m.add_beam_load(b["lc"], b["elem"], b["w"], b["dir"], b["type"], a=b.get("a", 0.0),
                        b=b.get("b"), w2=b.get("w2"), projection=b.get("proj", False))
    m.floor_types = copy.deepcopy(d.get("floor_types", {}))
    m.floor_loads = copy.deepcopy(d.get("floor_loads", []))
    for k, v in d.get("combos", {}).items():
        m.add_combo(k, v["items"]); m.combo_types[k] = v.get("type", "ADD")
    for k, v in d.get("nodal_masses", {}).items():
        m.add_nodal_mass(int(k), *v)
    m.selfweight_mass = d.get("selfweight_mass", True)
    m.groups = copy.deepcopy(d.get("groups", {}) or {})
    m.grid = copy.deepcopy(d.get("grid"))
    lm = d.get("load_mass") or {}
    m.load_mass = {"items": [tuple(t) for t in lm.get("items", [])], "dirs": lm.get("dirs", [True, True, False])}
    m.offsets = {int(k): copy.deepcopy(v) for k, v in (d.get("offsets") or {}).items()}
    m.panel_zone = copy.deepcopy(d.get("panel_zone") or {"on": False, "factor": 1.0, "output": 1})
    m.invalidate()
    return m


def save(m: Model, path):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(to_dict(m), f, ensure_ascii=False, indent=1)


def load(path) -> Model:
    with open(path, encoding="utf-8") as f:
        return from_dict(json.load(f))


def adopt(m: Model) -> Model:
    """MGT・Gen NX から読んだモデルを編集できる形にそろえる（属性の不足を補う）。"""
    if m is None:
        return Model()
    for attr, val in (("springs", {}), ("rigid_links", []), ("stories", []), ("floor_types", {}),
                      ("floor_loads", []), ("case_defs", {}), ("combo_types", {}), ("material_names", {}),
                      ("section_names", {}), ("section_shapes", {}), ("selfweight_mass", True),
                      ("load_mass", {"items": [], "dirs": [True, True, False]}), ("offsets", {}),
                      ("panel_zone", {"on": False, "factor": 1.0, "output": 1})):
        if not hasattr(m, attr) or getattr(m, attr) is None:
            setattr(m, attr, copy.deepcopy(val))
    if not m.case_defs:
        for lc in m.load_cases():
            m.case_defs[lc] = {"type": "D", "desc": ""}
    if m.gravity is not None and not m.selfweight:
        m.set_selfweight(m.gravity[0], *m.gravity[1])
    return from_dict(to_dict(m))


# ---------------- 元に戻す ----------------
class History:
    def __init__(self, limit=60):
        self.undo, self.redo, self.limit = [], [], limit

    def push(self, m):
        self.undo.append(to_dict(m)); self.redo.clear()
        if len(self.undo) > self.limit:
            self.undo.pop(0)

    def back(self, m):
        if not self.undo:
            return None
        self.redo.append(to_dict(m))
        return from_dict(self.undo.pop())

    def forward(self, m):
        if not self.redo:
            return None
        self.undo.append(to_dict(m))
        return from_dict(self.redo.pop())


# ---------------- 補助 ----------------
def parse_spacing(text):
    """Gen NX の距離入力 '3@6000, 8000' → [6000, 6000, 6000, 8000]。"""
    out = []
    for tok in re.split(r"[,\s]+", str(text).strip()):
        if not tok:
            continue
        if "@" in tok:
            n, v = tok.split("@"); out += [float(v)] * int(float(n))
        else:
            out.append(float(tok))
    return out


def _tol(m):
    from .constraints import model_tol
    return model_tol(m)


def _next(d):
    return (max(d) + 1) if d else 1


def _find_node(m, p, tol):
    if not m.nodes:
        return None
    ids = list(m.nodes)
    P = np.array([m.nodes[k] for k in ids], float)
    d = np.linalg.norm(P - np.asarray(p, float), axis=1)
    i = int(np.argmin(d))
    return ids[i] if d[i] <= tol else None


def _next_node(m):
    """新しい節点番号: 開始番号（Gen NX の「開始節点番号」）以上で空いている番号。既定は最大 + 1。"""
    st = getattr(m, "_nstart", None)
    if not st:
        return _next(m.nodes)
    k = int(st)
    while k in m.nodes:
        k += 1
    m._nstart = k + 1
    return k


def _next_elem(m):
    st = getattr(m, "_estart", None)
    if not st:
        return _next(m.elements)
    k = int(st)
    while k in m.elements:
        k += 1
    m._estart = k + 1
    return k


def _node_at(m, p, tol, merge=True):
    if merge:
        k = _find_node(m, p, tol)
        if k is not None:
            return k, False
    k = _next_node(m); m.add_node(k, *p)
    return k, True


def _elem_exists(m, a, b):
    for e in m.elements.values():
        if {e.n1, e.n2} == {a, b}:
            return e.id
    return None


def _flags(s, n=6):
    s = str(s or "").ljust(n, "0")[:n]
    return [c == "1" for c in s]


def _check_ms(m, mat, sec):
    if int(mat) not in m.materials:
        raise ValueError(f"材料 {mat} がありません（特性 → 材料 で先に作ってください）")
    if int(sec) not in m.sections:
        raise ValueError(f"断面 {sec} がありません（特性 → 断面 で先に作ってください）")


def _add_elem(m, a, b, mat, sec, etype="BEAM", angle=0.0):
    if a == b:
        return None
    old = _elem_exists(m, a, b)
    if old is not None:
        return None
    eid = _next_elem(m)
    m.add_element(eid, a, b, int(mat), int(sec), etype, float(angle))
    return eid


def _remove_elem(m, eid):
    m.elements.pop(eid, None)
    m.beam_loads = [b for b in m.beam_loads if b.elem_id != eid]


def _used_nodes(m):
    s = set()
    for e in m.elements.values():
        s.add(e.n1); s.add(e.n2)
    return s


def _remove_node(m, nid):
    for eid in [e.id for e in m.elements.values() if nid in (e.n1, e.n2)]:
        _remove_elem(m, eid)
    m.nodes.pop(nid, None)
    m.supports.pop(nid, None); m.springs.pop(nid, None); m.nodal_masses.pop(nid, None)
    for key in [k for k in m.nodal_loads if k[1] == nid]:
        m.nodal_loads.pop(key)
    m.rigid_links = [dict(lk, slaves=[s for s in lk["slaves"] if s != nid])
                     for lk in m.rigid_links if lk["master"] != nid]
    m.rigid_links = [lk for lk in m.rigid_links if lk["slaves"]]
    m.floor_loads = [fl for fl in m.floor_loads if nid not in fl["nodes"]]


# ---------------- コマンド ----------------
def apply(m: Model, op: str, a: dict):
    """コマンドを実行してメッセージを返す。m は直接書き換える。"""
    fn = COMMANDS.get(op)
    if fn is None:
        raise ValueError(f"不明なコマンド {op}")
    m._nstart = int(a["nstart"]) if a.get("nstart") not in (None, "") else None
    m._estart = int(a["estart"]) if a.get("estart") not in (None, "") else None
    try:
        msg = fn(m, a)
    finally:
        m._nstart = m._estart = None
    m.invalidate()
    return msg


def c_node_add(m, a):
    tol = _tol(m); made = 0; ids = []
    cp = a.get("copy") or {}
    n = int(cp.get("n", 0) or 0)
    d = np.array([cp.get("dx", 0), cp.get("dy", 0), cp.get("dz", 0)], float)
    for p in a["coords"]:
        for i in range(n + 1):
            k, new = _node_at(m, np.asarray(p, float) + i * d, tol, a.get("merge", True))
            made += new; ids.append(k)
    if a.get("split", False) and ids:                    # 部材の途中に打った節点で部材を分割
        _split_at_nodes(m, ids, tol)
    return f"節点生成: {made} 個（番号 {ids[0]}〜{ids[-1]}）" if ids else "節点生成: 0 個"


def c_node_delete(m, a):
    ids = [int(i) for i in a["ids"]]
    for k in ids:
        _remove_node(m, k)
    return f"節点削除: {len(ids)} 個（つながる要素・荷重・境界条件も削除）"


def _translate_nodes(m, ids, d, n, mode, tol):
    mp = {}
    if mode == "move":
        for k in ids:
            m.nodes[k] = tuple(np.asarray(m.nodes[k]) + d)
        return {k: k for k in ids}
    for i in range(1, n + 1):
        for k in ids:
            q, _ = _node_at(m, np.asarray(m.nodes[k]) + i * d, tol)
            mp[(k, i)] = q
    return mp


def c_node_translate(m, a):
    ids = [int(i) for i in a["ids"]]; tol = _tol(m)
    d = np.array([a.get("dx", 0), a.get("dy", 0), a.get("dz", 0)], float)
    n = int(a.get("n", 1) or 1); mode = a.get("mode", "copy")
    before = len(m.nodes)
    _translate_nodes(m, ids, d, n, mode, tol)
    return f"節点{'移動' if mode == 'move' else 'コピー'}: {len(ids)} 個" + \
        ("" if mode == "move" else f" → {len(m.nodes) - before} 個を生成")


def c_elem_add(m, a):
    _check_ms(m, a["mat"], a["sec"]); tol = _tol(m)
    made = []
    for pair in a.get("pairs", []):
        n1, n2 = int(pair[0]), int(pair[1])
        if n1 not in m.nodes or n2 not in m.nodes:
            raise ValueError(f"節点 {n1} または {n2} がありません")
        eid = _add_elem(m, n1, n2, a["mat"], a["sec"], a.get("type", "BEAM"), a.get("angle", 0))
        if eid:
            made.append(eid)
    newn = []
    for p1, p2 in a.get("coords", []):
        k1, n1 = _node_at(m, p1, tol); k2, n2 = _node_at(m, p2, tol)
        newn += [k for k, nw in ((k1, n1), (k2, n2)) if nw]
        eid = _add_elem(m, k1, k2, a["mat"], a["sec"], a.get("type", "BEAM"), a.get("angle", 0))
        if eid:
            made.append(eid)
    extra = ""
    if a.get("split_nodes", True) and newn:              # 新しい端点が既存の部材の途中なら、その部材を分割
        c = _split_at_nodes(m, newn, tol)
        extra += f"、既存の部材を端点で分割 {c}" if c else ""
    if a.get("split_cross") and made:                    # 交差する部材どうしを交点で分割（新しい部材と既存の部材だけ調べる）
        before = len(m.elements)
        pts = []
        for i in made:
            ei = m.elements.get(i)
            if not ei:
                continue
            p1, p2 = np.asarray(m.nodes[ei.n1]), np.asarray(m.nodes[ei.n2])
            for ej in list(m.elements.values()):
                if ej.id == i or {ei.n1, ei.n2} & {ej.n1, ej.n2}:
                    continue
                q1, q2 = np.asarray(m.nodes[ej.n1]), np.asarray(m.nodes[ej.n2])
                d1, d2, r = p2 - p1, q2 - q1, p1 - q1
                A_ = np.array([[d1 @ d1, -d1 @ d2], [d1 @ d2, -d2 @ d2]])
                if abs(np.linalg.det(A_)) < 1e-12:
                    continue
                s_, t_ = np.linalg.solve(A_, np.array([-d1 @ r, -d2 @ r]))
                if -1e-9 <= s_ <= 1 + 1e-9 and -1e-9 <= t_ <= 1 + 1e-9 and np.linalg.norm(p1 + s_ * d1 - q1 - t_ * d2) <= tol:
                    pts.append(p1 + s_ * d1)
        nn = {_node_at(m, p_, tol)[0] for p_ in pts}
        for _ in range(3):
            if not _split_at_nodes(m, nn, tol):
                break
        extra += f"、交点で分割（要素 +{len(m.elements) - before}）" if len(m.elements) > before else ""
    return f"要素生成: {len(made)} 個" + (f"（番号 {made[0]}〜{made[-1]}）" if made else "（同じ位置に既にある要素は作りません）") + extra


def c_elem_extrude(m, a):
    """押し出し（節点 → 線要素）。"""
    _check_ms(m, a["mat"], a["sec"]); tol = _tol(m)
    ids = [int(i) for i in a["ids"]]
    n = int(a.get("n", 1) or 1)
    if a.get("dists"):
        steps = parse_spacing(a["dists"])
        v = np.array([a.get("vx", 0), a.get("vy", 0), a.get("vz", 1)], float); v /= np.linalg.norm(v)
        offs = np.cumsum(steps)[:, None] * v[None, :]
    else:
        d = np.array([a.get("dx", 0), a.get("dy", 0), a.get("dz", 0)], float)
        offs = np.array([d * (i + 1) for i in range(n)])
    made = 0
    for k in ids:
        prev = k; p0 = np.asarray(m.nodes[k], float)
        for off in offs:
            q, _ = _node_at(m, p0 + off, tol)
            if _add_elem(m, prev, q, a["mat"], a["sec"], a.get("type", "BEAM"), a.get("angle", 0)):
                made += 1
            prev = q
    return f"押し出し: 線要素 {made} 個を生成"


def c_elem_translate(m, a):
    ids = [int(i) for i in a["ids"]]; tol = _tol(m)
    d = np.array([a.get("dx", 0), a.get("dy", 0), a.get("dz", 0)], float)
    n = int(a.get("n", 1) or 1); mode = a.get("mode", "copy")
    nodes = sorted({x for e in ids for x in (m.elements[e].n1, m.elements[e].n2)})
    if mode == "move":
        shared = [k for k in nodes if any(k in (e.n1, e.n2) for e in m.elements.values() if e.id not in ids)]
        _translate_nodes(m, nodes, d, 1, "move", tol)
        return f"要素移動: {len(ids)} 個" + (f"（他の要素と共有の節点 {len(shared)} 個も動きました）" if shared else "")
    mp = _translate_nodes(m, nodes, d, n, "copy", tol)
    made = 0
    for i in range(1, n + 1):
        for eid in ids:
            e = m.elements[eid]
            new = _add_elem(m, mp[(e.n1, i)], mp[(e.n2, i)], e.mat, e.sec, e.type, e.angle)
            if new:
                ne = m.elements[new]
                ne.release_i, ne.release_j = copy.copy(e.release_i), copy.copy(e.release_j)
                ne.fixity = copy.copy(e.fixity)
                made += 1
    return f"要素コピー: {made} 個を生成"


def c_elem_divide(m, a):
    ids = [int(i) for i in a["ids"]]; n = int(a.get("n", 2))
    if n < 2:
        raise ValueError("分割数は 2 以上")
    tol = _tol(m); made = 0
    for eid in ids:
        e = m.elements.get(eid)
        if e is None:
            continue
        p1, p2 = np.asarray(m.nodes[e.n1]), np.asarray(m.nodes[e.n2])
        L = np.linalg.norm(p2 - p1)
        chain = [e.n1] + [_node_at(m, p1 + (p2 - p1) * i / n, tol)[0] for i in range(1, n)] + [e.n2]
        loads = [b for b in m.beam_loads if b.elem_id == eid]
        m.beam_loads = [b for b in m.beam_loads if b.elem_id != eid]
        ri, rj, fx = e.release_i, e.release_j, e.fixity
        pieces = []
        for i in range(n):
            if i == 0:
                e.n2 = chain[1]; e.release_j = None; pieces.append(e)
                if fx:
                    e.fixity = list(fx[:6]) + [0.0] * 6
            else:
                ne = _next_elem(m)
                m.add_element(ne, chain[i], chain[i + 1], e.mat, e.sec, e.type, e.angle)
                pieces.append(m.elements[ne]); made += 1
        pieces[-1].release_j = rj
        if fx:
            pieces[-1].fixity = [0.0] * 6 + list(fx[6:])
        if n > 1:
            pieces[0].release_i = ri
        seg = L / n
        for b in loads:                             # 梁荷重を各区間へ
            for i, pe in enumerate(pieces):
                s0, s1 = i * seg, (i + 1) * seg
                if b.type == "UNIFORM":
                    m.beam_loads.append(BeamLoad(b.lc, pe.id, b.w, b.direction, "UNIFORM", projection=b.projection))
                elif b.type == "POINT":
                    if s0 - 1e-9 <= b.a < s1 - 1e-9 or (i == n - 1 and abs(b.a - L) < 1e-9):
                        m.beam_loads.append(BeamLoad(b.lc, pe.id, b.w, b.direction, "POINT", a=b.a - s0,
                                                     projection=b.projection))
                else:
                    bb = L if b.b is None else b.b
                    lo, hi = max(b.a, s0), min(bb, s1)
                    if hi - lo > 1e-9:
                        w2 = b.w if b.w2 is None else b.w2
                        f = lambda s: b.w + (w2 - b.w) * (s - b.a) / (bb - b.a)  # noqa: E731
                        m.beam_loads.append(BeamLoad(b.lc, pe.id, f(lo), b.direction, "LINEAR", a=lo - s0,
                                                     b=hi - s0, w2=f(hi), projection=b.projection))
    return f"要素分割: {len(ids)} 個を {n} 分割（{made} 個を追加）"


def c_elem_delete(m, a):
    ids = [int(i) for i in a["ids"]]
    for eid in ids:
        _remove_elem(m, eid)
    freed = 0
    if a.get("free_nodes", True):
        used = _used_nodes(m)
        for k in [k for k in m.nodes if k not in used]:
            if not m.supports.get(k) and not any(n == k for _, n in m.nodal_loads):
                _remove_node(m, k); freed += 1
    return f"要素削除: {len(ids)} 個" + (f"（使われなくなった節点 {freed} 個も削除）" if freed else "")


def c_elem_modify(m, a):
    ids = [int(i) for i in a["ids"]]
    if a.get("mat") not in (None, "") and int(a["mat"]) not in m.materials:
        raise ValueError(f"材料 {a['mat']} がありません")
    if a.get("sec") not in (None, "") and int(a["sec"]) not in m.sections:
        raise ValueError(f"断面 {a['sec']} がありません")
    for eid in ids:
        e = m.elements[eid]
        if a.get("mat") not in (None, ""):
            e.mat = int(a["mat"])
        if a.get("sec") not in (None, ""):
            e.sec = int(a["sec"])
        if a.get("angle") not in (None, ""):
            e.angle = float(a["angle"])
        if a.get("type"):
            e.type = a["type"].upper()
        if a.get("reverse"):
            e.n1, e.n2 = e.n2, e.n1
            e.release_i, e.release_j = e.release_j, e.release_i
    return f"要素属性変更: {len(ids)} 個"


def c_frame_wizard(m, a):
    """立体骨組の自動生成（X・Y のスパン、各階の高さ）。柱・大梁・支点・層（剛床）を作る。"""
    xs = np.concatenate([[0], np.cumsum(parse_spacing(a["xs"]))]) + float(a.get("x0", 0))
    ys = np.concatenate([[0], np.cumsum(parse_spacing(a.get("ys", "") or "0"))]) + float(a.get("y0", 0))
    if len(ys) > 1 and ys[-1] == ys[0]:
        ys = ys[:1]
    zs = np.concatenate([[0], np.cumsum(parse_spacing(a["zs"]))]) + float(a.get("z0", 0))
    for key in ("col_sec", "gx_sec", "gy_sec"):
        if int(a[key]) not in m.sections:
            raise ValueError(f"断面 {a[key]} がありません")
    if int(a["mat"]) not in m.materials:
        raise ValueError(f"材料 {a['mat']} がありません")
    tol = _tol(m) if m.nodes else 1e-3
    nid = {}
    for k, z in enumerate(zs):
        for i, x in enumerate(xs):
            for j, y in enumerate(ys):
                nid[(i, j, k)], _ = _node_at(m, (x, y, z), tol)
    ne = 0
    mat = int(a["mat"])
    for k in range(len(zs)):
        for i in range(len(xs)):
            for j in range(len(ys)):
                if k + 1 < len(zs):
                    ne += bool(_add_elem(m, nid[(i, j, k)], nid[(i, j, k + 1)], mat, a["col_sec"]))
                if k == 0:
                    continue
                if i + 1 < len(xs):
                    ne += bool(_add_elem(m, nid[(i, j, k)], nid[(i + 1, j, k)], mat, a["gx_sec"]))
                if j + 1 < len(ys):
                    ne += bool(_add_elem(m, nid[(i, j, k)], nid[(i, j + 1, k)], mat, a["gy_sec"]))
    base = a.get("base", "111111")
    for i in range(len(xs)):
        for j in range(len(ys)):
            m.set_support(nid[(i, j, 0)], base)
    if a.get("stories", True):
        names = {s["level"] for s in m.stories}
        for k, z in enumerate(zs):
            if not any(abs(z - lv) <= tol for lv in names):
                m.add_story(f"{k + 1}F" if k else "1F", z, rigid=bool(a.get("rigid", True)) and k > 0)
    return f"立体骨組: 節点 {len(nid)}・要素 {ne}（X {len(xs) - 1} スパン × Y {len(ys) - 1} スパン × {len(zs) - 1} 層）"


def c_material_set(m, a):
    mid = int(a["id"]) if a.get("id") not in (None, "") else _next(m.materials)
    dens = a.get("density")
    if dens is None and a.get("weight") is not None:      # 単位体積重量 N/mm³ から
        dens = float(a["weight"]) / G_ACC
    m.add_material(mid, float(a["E"]), float(a.get("nu", 0.3)), None, float(dens or 0.0))
    m.material_names[mid] = a.get("name") or f"材料{mid}"
    return f"材料 {mid}: {m.material_names[mid]}（E={a['E']:g} N/mm²）"


def c_material_delete(m, a):
    mid = int(a["id"])
    used = [e.id for e in m.elements.values() if e.mat == mid]
    if used:
        raise ValueError(f"材料 {mid} は要素 {len(used)} 個で使用中です")
    m.materials.pop(mid, None); m.material_names.pop(mid, None)
    return f"材料 {mid} を削除"


def section_from_input(a):
    """断面の入力 → (Props 相当の dict, shape)。shape は Gen NX の寸法並び。"""
    from .gennx import _props_from_shape
    shape = (a.get("shape") or "VALUE").upper()
    if shape == "VALUE":
        keys = ("A", "Iy", "Iz", "J", "Asy", "Asz", "Zy", "Zz")
        return {k: float(a.get(k) or 0.0) for k in keys}, None
    d = [float(x or 0) for x in a["dims"]]
    dims = {"H": lambda: [d[0], d[1], d[2], d[3], d[1], d[3], 0, 0],
            "B": lambda: [d[0], d[1], d[2], d[3] or d[2]],
            "P": lambda: [d[0], d[1]], "SB": lambda: [d[0], d[1]], "SR": lambda: [d[0]],
            "L": lambda: [d[0], d[1], d[2], d[2]], "C": lambda: [d[0], d[1], d[2], d[3]],
            "CC": lambda: [d[0], d[1], d[3], 0, d[2]], "T": lambda: [d[0], d[1], d[2], d[3]]}[shape]()
    pr = _props_from_shape(shape, dims)
    # せん断有効断面積は Gen NX の式（section_props の各形状。山形鋼は式が不明のため 0）
    Asy, Asz = pr.Asy, pr.Asz
    out = {"A": pr.A, "Iy": pr.Iy, "Iz": pr.Iz, "J": pr.J, "Asy": Asy, "Asz": Asz,
           "Zy": pr.Zy, "Zz": pr.Zz}
    if not a.get("shear", False):          # せん断変形を考えない（Gen NX でせん断断面積 0）
        out["Asy"] = out["Asz"] = 0.0
    return out, (shape, dims)


def c_section_set(m, a):
    sid = int(a["id"]) if a.get("id") not in (None, "") else _next(m.sections)
    p, shape = section_from_input(a)
    m.add_section(sid, p["A"], p["Iy"], p["Iz"], p["J"], p["Asy"], p["Asz"], p["Zy"], p["Zz"])
    m.section_names[sid] = a.get("name") or f"断面{sid}"
    if shape:
        m.section_shapes[sid] = shape
    else:
        m.section_shapes.pop(sid, None)
    return f"断面 {sid}: {m.section_names[sid]}（A={p['A']:.6g} mm²、Iy={p['Iy']:.4g}、Iz={p['Iz']:.4g} mm⁴）"


def c_section_delete(m, a):
    sid = int(a["id"])
    used = [e.id for e in m.elements.values() if e.sec == sid]
    if used:
        raise ValueError(f"断面 {sid} は要素 {len(used)} 個で使用中です")
    m.sections.pop(sid, None); m.section_names.pop(sid, None); m.section_shapes.pop(sid, None)
    return f"断面 {sid} を削除"


def c_support_set(m, a):
    ids = [int(i) for i in a["ids"]]; mode = a.get("mode", "add"); f = _flags(a.get("flags", "111111"))
    for k in ids:
        if mode == "delete":
            m.supports.pop(k, None)
        elif mode == "add":                 # 追加: 既存の拘束に足す
            old = m.supports.get(k, [False] * 6)
            m.set_support(k, [x or y for x, y in zip(old, f)])
        else:                               # 変更: 置き換え
            m.set_support(k, f)
        if k in m.supports and not any(m.supports[k]):
            m.supports.pop(k)
    return f"支持条件（{ {'add': '追加', 'replace': '変更', 'delete': '削除'}[mode] }）: 節点 {len(ids)} 個"


def c_spring_set(m, a):
    ids = [int(i) for i in a["ids"]]
    for k in ids:
        if a.get("mode") == "delete":
            m.springs.pop(k, None)
        else:
            m.add_spring(k, [float(x or 0) for x in a["k"]])
    return f"節点バネ支持: 節点 {len(ids)} 個"


def c_release_set(m, a):
    ids = [int(i) for i in a["ids"]]
    for eid in ids:
        e = m.elements[eid]
        if a.get("mode") == "delete":
            e.release_i = e.release_j = None; e.fixity = None; continue
        ri, rj = _flags(a.get("i")), _flags(a.get("j"))
        e.release_i = ri if any(ri) else None
        e.release_j = rj if any(rj) else None
        if a.get("fixity"):
            e.fixity = [float(x) for x in a["fixity"]]
        else:
            e.fixity = None
    return f"梁要素の端部結合条件: 要素 {len(ids)} 個"


def c_offset_set(m, a):
    """梁要素の端部剛域設定（Gen NX の Beam End Offsets）。type=ELEMENT: i/j=[Ry, Rz]、GLOBAL: i/j=[dx, dy, dz]（N, mm）。"""
    ids = [int(i) for i in a["ids"]]
    if not hasattr(m, "offsets") or m.offsets is None:
        m.offsets = {}
    n = 0
    for eid in ids:
        e = m.elements.get(eid)
        if e is None:
            continue
        if a.get("mode") == "delete":
            n += m.offsets.pop(eid, None) is not None; continue
        if e.type != "BEAM":
            continue                                   # Gen NX と同じく梁要素だけ
        t = str(a.get("type", "ELEMENT")).upper()
        k = 3 if t == "GLOBAL" else 2
        i = [float(v) for v in (a.get("i") or [0] * k)][:k]; j = [float(v) for v in (a.get("j") or [0] * k)][:k]
        if not any(i) and not any(j):
            m.offsets.pop(eid, None); continue
        if t == "ELEMENT" and min(i + j) < 0:
            raise ValueError("要素座標系の剛域長は 0 以上")
        m.offsets[eid] = {"type": t, "i": i, "j": j}; n += 1
    return f"梁要素の端部剛域設定{'（削除）' if a.get('mode') == 'delete' else ''}: 要素 {n} 個"


def c_panel_zone_set(m, a):
    """剛域の考慮（Gen NX の Panel Zone Effects）。"""
    m.panel_zone = {"on": bool(a.get("on")), "factor": float(a.get("factor", 1.0)), "output": int(a.get("output", 1))}
    if not 0 <= m.panel_zone["factor"] <= 1:
        raise ValueError("剛域率は 0〜1")
    return "剛域の考慮: " + (f"自動計算（剛域率 {m.panel_zone['factor']:g}、出力位置 {'剛域端' if m.panel_zone['output'] == 1 else '剛域率を考慮した位置'}）" if m.panel_zone["on"] else "考慮しない")


def c_rigid_link_add(m, a):
    master = int(a["master"]); slaves = [int(s) for s in a["slaves"] if int(s) != master]
    if master not in m.nodes:
        raise ValueError(f"代表節点 {master} がありません")
    if not slaves:
        raise ValueError("従属節点を選んでください")
    # 同じ従属節点の既存の連結は置き換える（Gen NX の「追加」= 新規または変更）
    for lk in m.rigid_links:
        lk["slaves"] = [s for s in lk["slaves"] if s not in slaves]
    m.rigid_links = [lk for lk in m.rigid_links if lk["slaves"]]
    m.add_rigid_link(master, slaves, a.get("dofs", "111111"))
    return f"剛体連結: 代表 {master}、従属 {len(slaves)} 個（{a.get('dofs', '111111')}）"


def c_rigid_link_delete(m, a):
    ids = {int(i) for i in a.get("ids", [])}
    n0 = sum(len(lk["slaves"]) for lk in m.rigid_links)
    for lk in m.rigid_links:
        lk["slaves"] = [s for s in lk["slaves"] if s not in ids]
    m.rigid_links = [lk for lk in m.rigid_links if lk["slaves"] and lk["master"] not in ids]
    return f"剛体連結を解除: {n0 - sum(len(lk['slaves']) for lk in m.rigid_links)} 個"


def c_story_set(m, a):
    m.stories = sorted([{"name": s["name"], "level": float(s["level"]), "rigid": bool(s.get("rigid", True))}
                        for s in a["stories"]], key=lambda s: s["level"])
    return f"層データ: {len(m.stories)} 層"


def c_story_auto(m, a):
    """層データの自動生成: 節点の Z 座標を層とみなす（Gen NX と同じ）。最下層は剛床なし。"""
    tol = _tol(m); levels = []
    for z in sorted(p[2] for k, p in m.nodes.items() if k in _used_nodes(m)):
        if not levels or z - levels[-1] > tol:
            levels.append(z)
    gl = float(a.get("ground", levels[0] if levels else 0.0))
    m.stories = []
    below = [z for z in levels if z < gl - tol]
    for i, z in enumerate(levels):
        if z < gl - tol:
            name = f"B{len(below) - below.index(z)}"
        else:
            name = f"{sum(1 for v in levels if gl - tol <= v <= z + tol)}F"
        m.stories.append({"name": name, "level": z, "rigid": bool(a.get("rigid", True)) and i > 0})
    return f"層データの自動生成: {len(m.stories)} 層（剛床 {sum(s['rigid'] for s in m.stories)}）"


def c_case_set(m, a):
    name = a["name"].strip()
    if not name:
        raise ValueError("荷重ケース名を入れてください")
    old = a.get("old")
    if old and old != name:                         # 名前の変更: 荷重も付け替える
        if name in m.case_defs:
            raise ValueError(f"荷重ケース {name} は既にあります")
        _rename_case(m, old, name)
    defs = {}
    for k, v in m.case_defs.items():
        defs[name if k == old else k] = v
    defs[name] = {"type": a.get("type", "D"), "desc": a.get("desc", "")}
    m.case_defs = defs
    return f"静的荷重ケース: {name}（{CASE_TYPES.get(a.get('type', 'D'), a.get('type'))}）"


def _rename_case(m, old, new):
    m.nodal_loads = {((new if lc == old else lc), n): v for (lc, n), v in m.nodal_loads.items()}
    for b in m.beam_loads:
        if b.lc == old:
            b.lc = new
    if old in m.selfweight:
        m.selfweight[new] = m.selfweight.pop(old)
    for ft in m.floor_types.values():
        ft["items"] = [[new if c == old else c, q] for c, q in ft["items"]]
    for k, items in m.combos.items():
        m.combos[k] = [(new if c == old else c, f) for c, f in items]
    m.load_mass["items"] = [(new if c == old else c, f) for c, f in m.load_mass.get("items", [])]


def c_case_delete(m, a):
    name = a["name"]
    m.case_defs.pop(name, None)
    m.nodal_loads = {k: v for k, v in m.nodal_loads.items() if k[0] != name}
    m.beam_loads = [b for b in m.beam_loads if b.lc != name]
    m.selfweight.pop(name, None)
    for ft in m.floor_types.values():
        ft["items"] = [[c, q] for c, q in ft["items"] if c != name]
    for k in list(m.combos):
        m.combos[k] = [(c, f) for c, f in m.combos[k] if c != name]
    return f"荷重ケース {name} と、その荷重を削除"


def _ensure_case(m, lc):
    if lc not in m.case_defs:
        m.case_defs[lc] = {"type": "D", "desc": ""}


def c_selfweight(m, a):
    lc = a["lc"]
    if a.get("mode") == "delete":
        m.selfweight.pop(lc, None); return f"自重を削除: {lc}"
    _ensure_case(m, lc)
    m.set_selfweight(lc, *[float(x) for x in a["f"]])
    return f"自重: {lc}（係数 {a['f']}）"


def c_nodal_load(m, a):
    lc = a["lc"]; ids = [int(i) for i in a["ids"]]; mode = a.get("mode", "add")
    _ensure_case(m, lc)
    for k in ids:
        if mode in ("replace", "delete"):
            m.nodal_loads.pop((lc, k), None)
        if mode != "delete":
            m.add_nodal_load(lc, k, *[float(x or 0) for x in a["f"]])
    return f"節点荷重（{lc}）: 節点 {len(ids)} 個"


def c_beam_load(m, a):
    lc = a["lc"]; ids = [int(i) for i in a["ids"]]; mode = a.get("mode", "add")
    _ensure_case(m, lc)
    if mode in ("replace", "delete"):
        m.beam_loads = [b for b in m.beam_loads if not (b.lc == lc and b.elem_id in ids)]
    if mode == "delete":
        return f"梁要素荷重を削除（{lc}）: 要素 {len(ids)} 個"
    t = a.get("type", "UNIFORM").upper()
    for eid in ids:
        e = m.elements[eid]
        L = float(np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
        f = L if a.get("rel") else 1.0
        if t == "UNIFORM":
            m.add_beam_load(lc, eid, float(a["w"]), a["dir"], "UNIFORM", projection=bool(a.get("proj")))
        elif t == "POINT":
            m.add_beam_load(lc, eid, float(a["w"]), a["dir"], "POINT", a=float(a["a"]) * f)
        else:
            m.add_beam_load(lc, eid, float(a["w"]), a["dir"], "LINEAR", a=float(a["a"]) * f,
                            b=float(a["b"]) * f, w2=float(a.get("w2", a["w"])), projection=bool(a.get("proj")))
    return f"梁要素荷重（{lc}）: 要素 {len(ids)} 個"


def c_floor_type_set(m, a):
    name = a["name"].strip()
    old = a.get("old")
    if old and old != name:
        m.floor_types.pop(old, None)
        for fl in m.floor_loads:
            if fl["type"] == old:
                fl["type"] = name
    for lc, _ in a["items"]:
        _ensure_case(m, lc)
    m.add_floor_type(name, a["items"], a.get("desc", ""))
    return f"床荷重タイプ: {name}（{len(a['items'])} ケース）"


def c_floor_type_delete(m, a):
    m.floor_types.pop(a["name"], None)
    m.floor_loads = [fl for fl in m.floor_loads if fl["type"] != a["name"]]
    return f"床荷重タイプ {a['name']} を削除"


def c_floor_load_add(m, a):
    if a["type"] not in m.floor_types:
        raise ValueError("床荷重タイプを先に設定してください")
    nodes = [int(k) for k in a["nodes"]]
    m.add_floor_load(a["type"], nodes, a.get("dist", 2), a.get("angle", 0.0), a.get("dir", "GZ"),
                     a.get("proj", False), a.get("exclude_inner", False), a.get("desc", ""))
    from .floorload import distribute
    try:
        _, area, warn = distribute(m, m.floor_loads[-1])
    except ValueError as e:
        m.floor_loads.pop()
        raise ValueError(f"床荷重を指定できません: {e}") from None
    return f"床荷重の指定: {a['type']}（面積 {area / 1e6:.3f} m²）" + ("　" + "／".join(warn) if warn else "")


def c_floor_load_delete(m, a):
    idx = sorted({int(i) for i in a["index"]}, reverse=True)
    for i in idx:
        if 0 <= i < len(m.floor_loads):
            m.floor_loads.pop(i)
    return f"床荷重を削除: {len(idx)} 件"


def c_combo_set(m, a):
    name = a["name"].strip()
    if a.get("old") and a["old"] != name:
        m.combos.pop(a["old"], None); m.combo_types.pop(a["old"], None)
    items = [(str(c), float(f)) for c, f in a["items"] if str(c)]
    if not items:
        raise ValueError("荷重ケースと係数を入れてください")
    m.add_combo(name, items); m.combo_types[name] = a.get("type", "ADD")
    try:
        m.combo_terms(name)
    except ValueError as e:
        m.combos.pop(name); raise e
    return f"荷重組合せ: {name} = " + " + ".join(f"{f:g}×{c}" for c, f in items)


def c_combo_delete(m, a):
    m.combos.pop(a["name"], None); m.combo_types.pop(a["name"], None)
    return f"荷重組合せ {a['name']} を削除"


def c_nodal_mass(m, a):
    ids = [int(i) for i in a["ids"]]
    for k in ids:
        if a.get("mode") == "delete":
            m.nodal_masses.pop(k, None)
        else:
            m.add_nodal_mass(k, *[float(x or 0) for x in a["m"]])
    return f"節点質量: 節点 {len(ids)} 個"


def c_mass_options(m, a):
    if "selfweight_mass" in a:
        m.selfweight_mass = bool(a["selfweight_mass"])
    if "load_mass" in a:
        lm = a["load_mass"]
        m.load_mass = {"items": [(str(c), float(f)) for c, f in lm.get("items", []) if c],
                       "dirs": [bool(x) for x in lm.get("dirs", [True, True, False])]}
    return "質量の設定を更新"


def c_set_name(m, a):
    m.name = a.get("name", "")
    return f"プロジェクト名: {m.name}"


COMMANDS = {
    "node_add": c_node_add, "node_delete": c_node_delete, "node_translate": c_node_translate,
    "elem_add": c_elem_add, "elem_extrude": c_elem_extrude, "elem_translate": c_elem_translate,
    "elem_divide": c_elem_divide, "elem_delete": c_elem_delete, "elem_modify": c_elem_modify,
    "frame_wizard": c_frame_wizard,
    "material_set": c_material_set, "material_delete": c_material_delete,
    "section_set": c_section_set, "section_delete": c_section_delete,
    "support_set": c_support_set, "spring_set": c_spring_set, "release_set": c_release_set,
    "offset_set": c_offset_set, "panel_zone_set": c_panel_zone_set,
    "rigid_link_add": c_rigid_link_add, "rigid_link_delete": c_rigid_link_delete,
    "story_set": c_story_set, "story_auto": c_story_auto,
    "case_set": c_case_set, "case_delete": c_case_delete, "selfweight": c_selfweight,
    "nodal_load": c_nodal_load, "beam_load": c_beam_load,
    "floor_type_set": c_floor_type_set, "floor_type_delete": c_floor_type_delete,
    "floor_load_add": c_floor_load_add, "floor_load_delete": c_floor_load_delete,
    "combo_set": c_combo_set, "combo_delete": c_combo_delete,
    "nodal_mass": c_nodal_mass, "mass_options": c_mass_options, "set_name": c_set_name,
}


# =====================================================================
# 編集（Gen NX の 節点/要素 > コピー/移動・回転・ミラー・分割・マージ・交差点で要素分割・番号整列）
# =====================================================================
def _unit(v):
    v = np.asarray(v, float); n = np.linalg.norm(v)
    if n < 1e-12:
        raise ValueError("方向ベクトルが 0 です")
    return v / n


def _rotmat(axis, ang):
    k = _unit(axis); a = math.radians(ang)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def transforms(a):
    """Gen NX のコピー/移動・回転・ミラーの入力 → 各回の座標変換（累積）の関数リスト。"""
    kind = a.get("kind", "translate")
    if kind == "translate":
        if a.get("how") == "any":
            ax = a.get("axis", "x")
            v = {"x": [1, 0, 0], "y": [0, 1, 0], "z": [0, 0, 1]}.get(ax) or [a.get("vx", 0), a.get("vy", 0), a.get("vz", 0)]
            v = _unit(v)
            offs = np.cumsum(parse_spacing(a["dists"]))
            return [(lambda p, o=o: np.asarray(p) + v * o) for o in offs]
        d = np.array([a.get("dx", 0), a.get("dy", 0), a.get("dz", 0)], float)
        return [(lambda p, i=i: np.asarray(p) + d * i) for i in range(1, int(a.get("n", 1) or 1) + 1)]
    if kind == "rotate":
        if a.get("axis") == "v":
            p0 = np.array(a["p1"], float); ax = np.array(a["p2"], float) - p0
        else:
            p0 = np.array([a.get("px", 0), a.get("py", 0), a.get("pz", 0)], float)
            ax = {"x": [1, 0, 0], "y": [0, 1, 0], "z": [0, 0, 1]}[a.get("axis", "z")]
        if a.get("how") == "any":
            angs = np.cumsum(parse_spacing(a["angles"]))
        else:
            angs = [float(a["angle"]) * i for i in range(1, int(a.get("n", 1) or 1) + 1)]
        return [(lambda p, R=_rotmat(ax, g): p0 + R @ (np.asarray(p) - p0)) for g in angs]
    if kind == "mirror":
        pl = a.get("plane", "yz")
        if pl == "3pt":
            p1, p2, p3 = (np.array(a[k], float) for k in ("p1", "p2", "p3"))
            nrm = _unit(np.cross(p2 - p1, p3 - p1)); o = p1
        else:
            nrm = np.array({"yz": [1, 0, 0], "zx": [0, 1, 0], "xy": [0, 0, 1]}[pl], float)
            o = nrm * float(a.get("c", 0))
        return [lambda p: np.asarray(p) - 2 * ((np.asarray(p) - o) @ nrm) * nrm]
    raise ValueError(f"変換 {kind} は未対応")


def _copy_node_attrs(m, src, dst):
    if src in m.supports:
        m.supports[dst] = list(m.supports[src])
    if src in m.springs:
        m.springs[dst] = np.array(m.springs[src])
    if src in m.nodal_masses:
        m.nodal_masses[dst] = np.array(m.nodal_masses[src])
    for (lc, n), v in list(m.nodal_loads.items()):
        if n == src:
            m.nodal_loads[(lc, dst)] = np.array(v)


def _merge_into(m, keep, drop):
    """節点 drop を keep に統合（要素・属性を付け替え、つぶれた要素は削除）。"""
    if keep == drop or drop not in m.nodes:
        return
    for e in list(m.elements.values()):
        if e.n1 == drop:
            e.n1 = keep
        if e.n2 == drop:
            e.n2 = keep
        if e.n1 == e.n2:
            _remove_elem(m, e.id)
    if drop in m.supports:
        old = m.supports.get(keep, [False] * 6)
        m.supports[keep] = [x or y for x, y in zip(old, m.supports.pop(drop))]
    if drop in m.springs:
        m.springs[keep] = m.springs.get(keep, np.zeros(6)) + m.springs.pop(drop)
    if drop in m.nodal_masses:
        m.nodal_masses[keep] = m.nodal_masses.get(keep, np.zeros(3)) + m.nodal_masses.pop(drop)
    for (lc, n) in [k for k in m.nodal_loads if k[1] == drop]:
        v = m.nodal_loads.pop((lc, n))
        m.nodal_loads[(lc, keep)] = m.nodal_loads.get((lc, keep), np.zeros(6)) + v
    for lk in m.rigid_links:
        if lk["master"] == drop:
            lk["master"] = keep
        lk["slaves"] = [keep if s == drop else s for s in lk["slaves"] if (keep if s == drop else s) != lk["master"]]
    for fl in m.floor_loads:
        fl["nodes"] = [keep if k == drop else k for k in fl["nodes"]]
    m.nodes.pop(drop, None)


def _split_elem(m, eid, fracs, tol):
    """要素を i 端からの比率 fracs（0<f<1）の位置で分割。梁荷重・端部結合を振り分ける。戻り値: 新しい節点の番号。"""
    e = m.elements[eid]
    fr = sorted({round(float(f), 12) for f in fracs if 1e-9 < f < 1 - 1e-9})
    if not fr:
        return []
    p1, p2 = np.asarray(m.nodes[e.n1]), np.asarray(m.nodes[e.n2])
    L = float(np.linalg.norm(p2 - p1))
    chain = [e.n1] + [_node_at(m, p1 + (p2 - p1) * f, tol)[0] for f in fr] + [e.n2]
    cuts = [0.0] + [f * L for f in fr] + [L]
    loads = [b for b in m.beam_loads if b.elem_id == eid]
    m.beam_loads = [b for b in m.beam_loads if b.elem_id != eid]
    ri, rj, fx = e.release_i, e.release_j, e.fixity
    pieces = [e]
    e.n2 = chain[1]; e.release_j = None
    for i in range(1, len(chain) - 1):
        ne = _next_elem(m)
        m.add_element(ne, chain[i], chain[i + 1], e.mat, e.sec, e.type, e.angle)
        pieces.append(m.elements[ne])
    e.release_i = ri; pieces[-1].release_j = rj
    if fx:
        e.fixity = list(fx[:6]) + [0.0] * 6
        pieces[-1].fixity = [0.0] * 6 + list(fx[6:])
    n = len(pieces)
    for b in loads:
        for i, pe in enumerate(pieces):
            s0, s1 = cuts[i], cuts[i + 1]
            if b.type == "UNIFORM":
                m.beam_loads.append(BeamLoad(b.lc, pe.id, b.w, b.direction, "UNIFORM", projection=b.projection))
            elif b.type == "POINT":
                if s0 - 1e-9 <= b.a < s1 - 1e-9 or (i == n - 1 and abs(b.a - L) < 1e-9):
                    m.beam_loads.append(BeamLoad(b.lc, pe.id, b.w, b.direction, "POINT", a=b.a - s0, projection=b.projection))
            else:
                bb = L if b.b is None else b.b
                lo, hi = max(b.a, s0), min(bb, s1)
                if hi - lo > 1e-9:
                    w2 = b.w if b.w2 is None else b.w2
                    f = lambda s, b=b, bb=bb, w2=w2: b.w + (w2 - b.w) * (s - b.a) / (bb - b.a)  # noqa: E731
                    m.beam_loads.append(BeamLoad(b.lc, pe.id, f(lo), b.direction, "LINEAR", a=lo - s0, b=hi - s0,
                                                 w2=f(hi), projection=b.projection))
    return chain[1:-1]


def _split_at_nodes(m, nodes, tol):
    """節点が既存の線要素の途中にあれば、そこで要素を分割（Gen NX「交差点で要素分割」の節点版）。"""
    cnt = 0
    for k in nodes:
        if k not in m.nodes:
            continue
        p = np.asarray(m.nodes[k])
        for e in list(m.elements.values()):
            if k in (e.n1, e.n2):
                continue
            a, b = np.asarray(m.nodes[e.n1]), np.asarray(m.nodes[e.n2])
            ab = b - a; L2 = ab @ ab
            if L2 <= 0:
                continue
            t = (p - a) @ ab / L2
            if 1e-9 < t < 1 - 1e-9 and np.linalg.norm(a + t * ab - p) <= tol:
                _split_elem(m, e.id, [t], tol); cnt += 1
                break
    return cnt


def c_node_transform(m, a):
    """節点のコピー/移動・回転・ミラー。"""
    ids = [int(i) for i in a["ids"] if int(i) in m.nodes]
    if not ids:
        raise ValueError("節点を選択してください")
    tol = float(a.get("tol") or 0) or _tol(m)
    fs = transforms(a)
    mode = a.get("mode", "copy")
    merge = a.get("merge", True)
    made = set()
    if mode == "move":
        f = fs[-1]
        for k in ids:
            m.nodes[k] = tuple(map(float, f(m.nodes[k])))
        if merge:                       # 移動先に既存の節点があれば統合（重複節点のマージ）
            for k in ids:
                if k not in m.nodes:
                    continue
                for j, pj in list(m.nodes.items()):
                    if j != k and np.linalg.norm(np.subtract(pj, m.nodes[k])) <= tol:
                        _merge_into(m, j, k); break
        made = set(ids)
    else:
        for f in fs:
            for k in ids:
                q, new = _node_at(m, f(m.nodes[k]), tol, merge)
                if a.get("copy_attr", True) and q != k:
                    _copy_node_attrs(m, k, q)
                made.add(q)
    sp = _split_at_nodes(m, made, tol) if a.get("intersect", True) else 0
    what = {"translate": "コピー/移動", "rotate": "回転", "mirror": "ミラー"}[a.get("kind", "translate")]
    return f"節点{what}（{'移動' if mode == 'move' else 'コピー'}）: {len(ids)} 個" + \
        (f" → {len(made)} 個" if mode != "move" else "") + (f"、交差点で要素分割 {sp}" if sp else "")


def c_elem_transform(m, a):
    """要素のコピー/移動・回転・ミラー（Gen NX と同じく、移動でも節点は新しく作る）。"""
    ids = [int(i) for i in a["ids"] if int(i) in m.elements]
    if not ids:
        raise ValueError("要素を選択してください")
    tol = float(a.get("tol") or 0) or _tol(m)
    fs = transforms(a)
    mode = a.get("mode", "copy")
    nodes = sorted({x for e in ids for x in (m.elements[e].n1, m.elements[e].n2)})
    made_nodes, made = set(), 0
    if mode == "move":
        f = fs[-1]
        mp = {k: _node_at(m, f(m.nodes[k]), tol)[0] for k in nodes}
        for k, q in mp.items():
            if a.get("copy_node_attr", False) and q != k:
                _copy_node_attrs(m, k, q)
        for eid in ids:
            e = m.elements[eid]
            e.n1, e.n2 = mp[e.n1], mp[e.n2]
        made_nodes = set(mp.values())
        freed = 0
        if a.get("free_delete", True):
            used = _used_nodes(m)
            for k in nodes:
                if k not in used and k not in made_nodes and not m.supports.get(k) and not any(n == k for _, n in m.nodal_loads):
                    _remove_node(m, k); freed += 1
        sp = _split_at_nodes(m, made_nodes, tol) if a.get("intersect", True) else 0
        return f"要素移動: {len(ids)} 個" + (f"（自由節点 {freed} 個を削除）" if freed else "") + (f"、交差点で要素分割 {sp}" if sp else "")
    for f in fs:
        mp = {k: _node_at(m, f(m.nodes[k]), tol)[0] for k in nodes}
        if a.get("copy_node_attr", False):
            for k, q in mp.items():
                if q != k:
                    _copy_node_attrs(m, k, q)
        made_nodes |= set(mp.values())
        for eid in ids:
            e = m.elements[eid]
            new = _add_elem(m, mp[e.n1], mp[e.n2], e.mat, e.sec, e.type, e.angle)
            if not new:
                continue
            made += 1
            ne = m.elements[new]
            if a.get("copy_elem_attr", True):
                ne.release_i, ne.release_j = copy.copy(e.release_i), copy.copy(e.release_j)
                ne.fixity = copy.copy(e.fixity)
                for b in [b for b in m.beam_loads if b.elem_id == eid]:
                    nb = copy.copy(b); nb.elem_id = new; m.beam_loads.append(nb)
    sp = _split_at_nodes(m, made_nodes, tol) if a.get("intersect", True) else 0
    what = {"translate": "コピー", "rotate": "回転コピー", "mirror": "ミラーコピー"}[a.get("kind", "translate")]
    return f"要素{what}: {made} 個を生成" + (f"、交差点で要素分割 {sp}" if sp else "")


def c_elem_divide2(m, a):
    """要素分割（等間隔・任意間隔・比率）。"""
    ids = [int(i) for i in a["ids"] if int(i) in m.elements]
    tol = _tol(m); made = 0
    for eid in ids:
        e = m.elements[eid]
        L = float(np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
        how = a.get("how", "equal")
        if how == "any":
            fr = list(np.cumsum(parse_spacing(a["dists"])) / L)
        elif how == "ratio":
            fr = list(np.cumsum([float(x) for x in re.split(r"[,\s]+", str(a["ratios"]).strip()) if x]))
        else:
            n = int(a.get("n", 2))
            if n < 2:
                raise ValueError("分割数は 2 以上")
            fr = [i / n for i in range(1, n)]
        made += len(_split_elem(m, eid, fr, tol))
    return f"要素分割: {len(ids)} 個（節点 {made} 個を追加）"


def c_node_divide(m, a):
    """節点分割: 2 節点の間に節点を作る（等間隔・任意間隔）。"""
    n1, n2 = int(a["n1"]), int(a["n2"])
    p1, p2 = np.asarray(m.nodes[n1]), np.asarray(m.nodes[n2])
    L = float(np.linalg.norm(p2 - p1)); tol = _tol(m)
    if a.get("how") == "any":
        fr = list(np.cumsum(parse_spacing(a["dists"])) / L)
    else:
        n = int(a.get("n", 2)); fr = [i / n for i in range(1, n)]
    made = [_node_at(m, p1 + (p2 - p1) * f, tol, a.get("merge", True))[0] for f in fr if 0 < f < 1]
    sp = _split_at_nodes(m, made, tol) if a.get("intersect", True) else 0
    return f"節点分割: {len(made)} 個を生成" + (f"、交差点で要素分割 {sp}" if sp else "")


def c_node_merge(m, a):
    """節点マージ: 許容誤差内の節点を、先に入力された（番号の小さい）節点へ統合。"""
    tol = float(a.get("tol") or 0) or _tol(m)
    ids = sorted(int(i) for i in a["ids"]) if a.get("ids") else sorted(m.nodes)
    ids = [k for k in ids if k in m.nodes]
    P = np.array([m.nodes[k] for k in ids], float) if ids else np.zeros((0, 3))
    gone = set(); cnt = 0
    for i, k in enumerate(ids):
        if k in gone:
            continue
        d = np.linalg.norm(P[i + 1:] - P[i], axis=1)
        for j in np.where(d <= tol)[0]:
            kk = ids[i + 1 + j]
            if kk in gone:
                continue
            _merge_into(m, k, kk); gone.add(kk); cnt += 1
    return f"節点マージ: {cnt} 個を統合（許容誤差 {tol:g} mm）"


def c_elem_merge(m, a):
    """要素マージ: 一直線に続く 2 つ以上の線要素（材料・断面・タイプ・β が同じ）を 1 つに統合。"""
    ids = set(int(i) for i in a["ids"]) if a.get("ids") else set(m.elements)
    tol_ang = math.radians(float(a.get("angle_tol", 0.5)))
    merged = 0
    changed = True
    while changed:
        changed = False
        deg = {}
        for e in m.elements.values():
            deg[e.n1] = deg.get(e.n1, 0) + 1; deg[e.n2] = deg.get(e.n2, 0) + 1
        for e in list(m.elements.values()):
            if e.id not in ids or e.id not in m.elements:
                continue
            k = e.n2
            if deg.get(k) != 2 or m.supports.get(k) or k in m.springs or any(n == k for _, n in m.nodal_loads) \
                    or k in m.nodal_masses or any(k == lk["master"] or k in lk["slaves"] for lk in m.rigid_links):
                continue
            f = next((x for x in m.elements.values() if x.id != e.id and k in (x.n1, x.n2) and x.id in ids), None)
            if f is None or (f.mat, f.sec, f.type, f.angle) != (e.mat, e.sec, e.type, e.angle):
                continue
            if (e.release_j and any(e.release_j)) or (f.n1 == k and f.release_i and any(f.release_i)) \
                    or (f.n2 == k and f.release_j and any(f.release_j)):
                continue
            pa, pk = np.asarray(m.nodes[e.n1]), np.asarray(m.nodes[k])
            far = f.n2 if f.n1 == k else f.n1
            pb = np.asarray(m.nodes[far])
            u, v = pk - pa, pb - pk
            if math.acos(max(-1.0, min(1.0, (u @ v) / (np.linalg.norm(u) * np.linalg.norm(v))))) > tol_ang:
                continue
            L1, L2 = float(np.linalg.norm(u)), float(np.linalg.norm(v))
            # 梁荷重を統合後の要素へ（i 端からの距離に直す）
            for b in [b for b in m.beam_loads if b.elem_id in (e.id, f.id)]:
                m.beam_loads.remove(b)
                rev = (b.elem_id == f.id and f.n2 == k)
                off = 0.0 if b.elem_id == e.id else L1
                Lb = L1 if b.elem_id == e.id else L2
                if b.type == "UNIFORM":
                    nb = BeamLoad(b.lc, e.id, b.w, b.direction, "LINEAR", a=off, b=off + Lb, w2=b.w, projection=b.projection)
                elif b.type == "POINT":
                    nb = BeamLoad(b.lc, e.id, b.w, b.direction, "POINT", a=off + ((Lb - b.a) if rev else b.a), projection=b.projection)
                else:
                    bb = Lb if b.b is None else b.b; w2 = b.w if b.w2 is None else b.w2
                    if rev:
                        nb = BeamLoad(b.lc, e.id, w2, b.direction, "LINEAR", a=off + Lb - bb, b=off + Lb - b.a, w2=b.w, projection=b.projection)
                    else:
                        nb = BeamLoad(b.lc, e.id, b.w, b.direction, "LINEAR", a=off + b.a, b=off + bb, w2=w2, projection=b.projection)
                if (b.direction.startswith("local")) and rev:
                    nb.w, nb.w2 = -nb.w, -(nb.w2 if nb.w2 is not None else nb.w)
                m.beam_loads.append(nb)
            e.release_j = (f.release_j if f.n1 == k else f.release_i)
            e.n2 = far
            m.elements.pop(f.id)
            _remove_node(m, k)
            merged += 1; changed = True
            break
    # 同じ要素の UNIFORM 片が全長を覆っていれば UNIFORM に戻す
    for e in m.elements.values():
        L = float(np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
        grp = {}
        for b in m.beam_loads:
            if b.elem_id == e.id and b.type == "LINEAR" and b.w2 == b.w:
                grp.setdefault((b.lc, b.direction, b.w, b.projection), []).append(b)
        for (lc, d, w, pj), lst in grp.items():
            segs = sorted((b.a, b.b) for b in lst)
            if abs(segs[0][0]) < 1e-6 and abs(segs[-1][1] - L) < 1e-6 and all(abs(segs[i][1] - segs[i + 1][0]) < 1e-6 for i in range(len(segs) - 1)):
                for b in lst:
                    m.beam_loads.remove(b)
                m.beam_loads.append(BeamLoad(lc, e.id, w, d, "UNIFORM", projection=pj))
    return f"要素マージ: {merged} 箇所を統合"


def c_elem_intersect(m, a):
    """交差点で要素分割: 交差する線要素の交点に節点を作り、両方の要素を分割。"""
    tol = float(a.get("tol") or 0) or _tol(m)
    ids = [int(i) for i in a["ids"]] if a.get("ids") else list(m.elements)
    ids = [i for i in ids if i in m.elements]
    pts = []
    for ii, i in enumerate(ids):
        ei = m.elements[i]
        p1, p2 = np.asarray(m.nodes[ei.n1]), np.asarray(m.nodes[ei.n2])
        for j in ids[ii + 1:]:
            ej = m.elements[j]
            if {ei.n1, ei.n2} & {ej.n1, ej.n2}:
                continue
            q1, q2 = np.asarray(m.nodes[ej.n1]), np.asarray(m.nodes[ej.n2])
            d1, d2, r = p2 - p1, q2 - q1, p1 - q1
            A = np.array([[d1 @ d1, -d1 @ d2], [d1 @ d2, -d2 @ d2]]); bvec = np.array([-d1 @ r, -d2 @ r])
            if abs(np.linalg.det(A)) < 1e-12:
                continue
            s, t = np.linalg.solve(A, bvec)
            if -1e-9 <= s <= 1 + 1e-9 and -1e-9 <= t <= 1 + 1e-9:
                x1, x2 = p1 + s * d1, q1 + t * d2
                if np.linalg.norm(x1 - x2) <= tol and (1e-9 < s < 1 - 1e-9 or 1e-9 < t < 1 - 1e-9):
                    pts.append((x1 + x2) / 2)
    made = set()
    for p in pts:
        made.add(_node_at(m, p, tol)[0])
    sp = 0
    for _ in range(3):                  # 1 つの要素に交点が複数あるときのため繰り返す
        c = _split_at_nodes(m, made, tol); sp += c
        if not c:
            break
    return f"交差点で要素分割: 交点 {len(made)} 個、分割 {sp} 回"


def c_renumber(m, a):
    """番号整列（節点・要素）: 未使用の番号を詰め、座標の優先順位（例 'ZYX' = Z→Y→X の順に並べる）で振り直す。"""
    order = (a.get("order") or "ZYX").upper()
    idx = {"X": 0, "Y": 1, "Z": 2}
    target = a.get("target", "node")
    start = int(a.get("start") or 1)
    tolr = _tol(m)
    key = lambda p: tuple(round(p[idx[c]] / tolr) for c in order)  # noqa: E731
    if target == "node":
        old = sorted(m.nodes, key=lambda k: key(m.nodes[k]))
        mp = {k: start + i for i, k in enumerate(old)}
        m.nodes = {mp[k]: m.nodes[k] for k in old}
        for e in m.elements.values():
            e.n1, e.n2 = mp[e.n1], mp[e.n2]
        m.supports = {mp[k]: v for k, v in m.supports.items()}
        m.springs = {mp[k]: v for k, v in m.springs.items()}
        m.nodal_masses = {mp[k]: v for k, v in m.nodal_masses.items()}
        m.nodal_loads = {(lc, mp[n]): v for (lc, n), v in m.nodal_loads.items()}
        for lk in m.rigid_links:
            lk["master"] = mp[lk["master"]]; lk["slaves"] = [mp[s] for s in lk["slaves"]]
        for fl in m.floor_loads:
            fl["nodes"] = [mp[k] for k in fl["nodes"]]
        return f"節点番号の整列: {len(mp)} 個（優先順位 {order}、開始 {start}）"
    mid = lambda e: np.add(m.nodes[e.n1], m.nodes[e.n2]) / 2  # noqa: E731
    old = sorted(m.elements, key=lambda k: key(mid(m.elements[k])))
    mp = {k: start + i for i, k in enumerate(old)}
    new = {}
    for k in old:
        e = m.elements[k]; e.id = mp[k]; new[mp[k]] = e
    m.elements = new
    for b in m.beam_loads:
        b.elem_id = mp[b.elem_id]
    return f"要素番号の整列: {len(mp)} 個（優先順位 {order}、開始 {start}）"


def c_node_delete2(m, a):
    ids = [int(i) for i in a["ids"] if int(i) in m.nodes]
    if a.get("free_only"):
        used = _used_nodes(m)
        ids = [k for k in ids if k not in used and not m.supports.get(k) and k not in m.springs
               and not any(n == k for _, n in m.nodal_loads) and k not in m.nodal_masses]
    for k in ids:
        _remove_node(m, k)
    return f"節点削除: {len(ids)} 個" + ("（自由節点のみ）" if a.get("free_only") else "（つながる要素・荷重・境界条件も削除）")


def c_node_edit(m, a):
    """節点テーブルの編集（座標の変更）。rows: [[番号, x, y, z], ...]。新しい番号なら節点を追加。"""
    for r in a["rows"]:
        k = int(r[0]); m.add_node(k, float(r[1]), float(r[2]), float(r[3]))
    return f"節点テーブル: {len(a['rows'])} 行を反映"


def c_elem_edit(m, a):
    """要素テーブルの編集。rows: [[番号, タイプ, 材料, 断面, β, i, j], ...]。"""
    for r in a["rows"]:
        eid, t, mat, sec, ang, n1, n2 = int(r[0]), str(r[1]).upper(), int(r[2]), int(r[3]), float(r[4]), int(r[5]), int(r[6])
        if t not in LINE_TYPES:
            raise ValueError(f"要素 {eid}: タイプ {t} は未対応（BEAM・TRUSS・TENSTR・COMPTR）")
        _check_ms(m, mat, sec)
        if n1 not in m.nodes or n2 not in m.nodes or n1 == n2:
            raise ValueError(f"要素 {eid}: 節点 {n1}, {n2} が正しくありません")
        if eid in m.elements:
            e = m.elements[eid]; e.type, e.mat, e.sec, e.angle, e.n1, e.n2 = t, mat, sec, ang, n1, n2
        else:
            m.add_element(eid, n1, n2, mat, sec, t, ang)
    return f"要素テーブル: {len(a['rows'])} 行を反映"


def c_group_set(m, a):
    """節点/要素グループの定義（選択に使う）。"""
    g = getattr(m, "groups", None)
    if g is None:
        m.groups = g = {}
    name = a["name"].strip()
    if a.get("mode") == "delete":
        g.pop(name, None); return f"グループ {name} を削除"
    g[name] = {"nodes": sorted(int(i) for i in a.get("nodes", [])), "elems": sorted(int(i) for i in a.get("elems", []))}
    return f"グループ {name}: 節点 {len(g[name]['nodes'])}・要素 {len(g[name]['elems'])}"


def c_grid_set(m, a):
    """作業面とグリッド（Gen NX の UCS の平面＋点グリッド・線グリッド）。モデルと一緒に保存する。
    plane: XY（高さ z）/ XZ（y = z の値）/ YZ（x = z の値）。xs・ys は作業面の u・v 方向の線グリッド位置、
    pdx・pdy は点グリッドの間隔（0 で点グリッドなし）。"""
    g = dict(getattr(m, "grid", None) or {})
    g.update({"xs": [float(x) for x in a.get("xs", g.get("xs", []))], "ys": [float(y) for y in a.get("ys", g.get("ys", []))],
              "z": float(a.get("z", g.get("z", 0.0))), "on": bool(a.get("on", g.get("on", True))),
              "plane": a.get("plane", g.get("plane", "XY")), "pdx": float(a.get("pdx", g.get("pdx", 1000.0)) or 0),
              "pdy": float(a.get("pdy", g.get("pdy", a.get("pdx", g.get("pdx", 1000.0)))) or 0),
              "pon": bool(a.get("pon", g.get("pon", True)))})
    m.grid = g
    nm = {"XY": "X-Y 平面 Z", "XZ": "X-Z 平面 Y", "YZ": "Y-Z 平面 X"}[g["plane"]]
    return (f"作業面: {nm}={g['z']:g}　点グリッド {g['pdx']:g}×{g['pdy']:g}" if g["pon"] else f"作業面: {nm}={g['z']:g}") +         (f"　線グリッド {len(g['xs'])}×{len(g['ys'])} 本" if g["xs"] else "")


def c_dxf_import(m, a):
    """DXF の線から節点・要素を作る（Gen NX「外部ファイル読み込み > AutoCAD DXF」）。"""
    from . import dxf
    src = a.get("content") or a.get("path")
    if not src:
        raise ValueError("DXF ファイルを指定してください")
    d = dxf.parse(src)
    f = float(a.get("scale") or 0) or d["units"]
    layers = set(a.get("layers") or d["layers"].keys())
    _check_ms(m, a["mat"], a["sec"])
    off = np.array([a.get("dx", 0), a.get("dy", 0), a.get("dz", 0)], float)
    tol = max(_tol(m), float(a.get("tol") or 1.0))
    made, skipped, new_e = 0, 0, []
    for p1, p2, ly in d["segments"]:
        if ly not in layers:
            continue
        q1 = np.array(p1) * f + off; q2 = np.array(p2) * f + off
        if np.linalg.norm(q2 - q1) <= tol:
            skipped += 1; continue
        k1, _ = _node_at(m, q1, tol); k2, _ = _node_at(m, q2, tol)
        eid = _add_elem(m, k1, k2, a["mat"], a["sec"], a.get("type", "BEAM"), a.get("angle", 0))
        if eid:
            made += 1; new_e.append(eid)
        else:
            skipped += 1
    msg = f"DXF 読み込み: 要素 {made} 個（単位 ×{f:g} mm、重複・長さ 0 の {skipped} 本は作らず）"
    if a.get("intersect", True) and new_e:
        msg += "、" + c_elem_intersect(m, {"ids": new_e, "tol": tol})
    return msg


COMMANDS.update({
    "node_transform": c_node_transform, "elem_transform": c_elem_transform,
    "node_translate": lambda m, a: c_node_transform(m, dict(a, kind="translate")),
    "elem_translate": lambda m, a: c_elem_transform(m, dict(a, kind="translate")),
    "elem_divide": c_elem_divide2, "node_divide": c_node_divide, "node_merge": c_node_merge,
    "elem_merge": c_elem_merge, "elem_intersect": c_elem_intersect, "renumber": c_renumber,
    "node_delete": c_node_delete2, "node_edit": c_node_edit, "elem_edit": c_elem_edit,
    "group_set": c_group_set, "grid_set": c_grid_set, "dxf_import": c_dxf_import,
})
