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
        "load_mass": {"items": [list(t) for t in m.load_mass.get("items", [])],
                      "dirs": list(m.load_mass.get("dirs", [True, True, False]))},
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
    lm = d.get("load_mass") or {}
    m.load_mass = {"items": [tuple(t) for t in lm.get("items", [])], "dirs": lm.get("dirs", [True, True, False])}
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
                      ("load_mass", {"items": [], "dirs": [True, True, False]})):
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
    p = np.asarray(p, float)
    for k, q in m.nodes.items():
        if np.linalg.norm(np.asarray(q) - p) <= tol:
            return k
    return None


def _node_at(m, p, tol, merge=True):
    if merge:
        k = _find_node(m, p, tol)
        if k is not None:
            return k, False
    k = _next(m.nodes); m.add_node(k, *p)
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
    eid = _next(m.elements)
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
    msg = fn(m, a)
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
    for p1, p2 in a.get("coords", []):
        k1, _ = _node_at(m, p1, tol); k2, _ = _node_at(m, p2, tol)
        eid = _add_elem(m, k1, k2, a["mat"], a["sec"], a.get("type", "BEAM"), a.get("angle", 0))
        if eid:
            made.append(eid)
    return f"要素生成: {len(made)} 個" + (f"（番号 {made[0]}〜{made[-1]}）" if made else "（同じ位置に既にある要素は作りません）")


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
                ne = _next(m.elements)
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
            "CC": lambda: [d[0], d[1], d[3], 0, d[2]]}[shape]()
    pr = _props_from_shape(shape, dims)
    # せん断有効断面積（Gen NX と同じ考え方の近似: H・溝形は せい×ウェブ、箱は 2·せい·厚、管は A/2、矩形は A/1.2）
    Asz = Asy = 0.0
    if shape in ("H", "C"):
        Asz = d[0] * d[2]; Asy = 2 * d[1] * d[3] / 1.2
    elif shape == "B":
        Asz = 2 * d[0] * d[2]; Asy = 2 * d[1] * (d[3] or d[2])
    elif shape == "P":
        Asz = Asy = pr.A / 2
    elif shape in ("SB", "SR"):
        Asz = Asy = pr.A / (1.2 if shape == "SB" else 1.111)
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
    "rigid_link_add": c_rigid_link_add, "rigid_link_delete": c_rigid_link_delete,
    "story_set": c_story_set, "story_auto": c_story_auto,
    "case_set": c_case_set, "case_delete": c_case_delete, "selfweight": c_selfweight,
    "nodal_load": c_nodal_load, "beam_load": c_beam_load,
    "floor_type_set": c_floor_type_set, "floor_type_delete": c_floor_type_delete,
    "floor_load_add": c_floor_load_add, "floor_load_delete": c_floor_load_delete,
    "combo_set": c_combo_set, "combo_delete": c_combo_delete,
    "nodal_mass": c_nodal_mass, "mass_options": c_mass_options, "set_name": c_set_name,
}
