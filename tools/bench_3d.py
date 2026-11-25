"""立体モデル（剛床・床荷重・ピン・バネ・剛体連結）を自作と Gen NX の両方で解いて比べる。
実行: python -I tools/bench_3d.py [--push]   （--push: Gen NX の空モデルに送って解析。単位 N, mm）
"""
import json
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402
from framesolver import project as P  # noqa: E402

SAVE = os.path.join(os.path.dirname(ROOT), "scratch", "gennx_bench3d_r.mgbx")


def build():
    m = Model("bench3d")
    A = lambda op, **k: P.apply(m, op, k)  # noqa: E731
    A("material_set", name="SN400B", E=205000, nu=0.3, density=7.85e-9)
    A("section_set", name="C400", shape="B", dims=[400, 400, 16, 16])
    A("section_set", name="G600", shape="H", dims=[600, 200, 11, 17])
    A("section_set", name="B400", shape="H", dims=[400, 200, 8, 13])
    A("frame_wizard", xs="6000,6000", ys="8000", zs="4000,3500", mat=1, col_sec=1, gx_sec=2, gy_sec=2,
      base="111111", rigid=True)
    nid = lambda x, y, z: next(k for k, p in m.nodes.items() if p == (x, y, z))  # noqa: E731
    eid = lambda a, b: next(e.id for e in m.elements.values() if {e.n1, e.n2} == {a, b})  # noqa: E731
    # 2F 1 スパン目に小梁（Y 方向、両端ピン）
    for y in (0, 8000):
        A("elem_divide", ids=[eid(nid(0, y, 4000), nid(6000, y, 4000))], n=2)
    A("elem_add", pairs=[[nid(3000, 0, 4000), nid(3000, 8000, 4000)]], mat=1, sec=3)
    sb = eid(nid(3000, 0, 4000), nid(3000, 8000, 4000))
    A("release_set", ids=[sb], i="000011", j="000011")
    # 3F 1 スパン目に斜めの梁（三角形の区画）
    A("elem_add", pairs=[[nid(0, 0, 7500), nid(6000, 8000, 7500)]], mat=1, sec=3)
    # 柱脚 1 か所を鉛直バネに
    A("support_set", ids=[nid(12000, 8000, 0)], flags="110111", mode="replace")
    A("spring_set", ids=[nid(12000, 8000, 0)], k=[0, 0, 2.0e5, 0, 0, 0])
    # 剛体連結: 柱の中間（剛床の外）から 500 横の持ち出し節点
    A("elem_divide", ids=[eid(nid(12000, 8000, 0), nid(12000, 8000, 4000))], n=2)
    A("node_add", coords=[[12500, 8000, 2000]])
    A("rigid_link_add", master=nid(12000, 8000, 2000), slaves=[nid(12500, 8000, 2000)], dofs="111111")
    # 荷重
    A("case_set", name="DL", type="D"); A("case_set", name="LL", type="L"); A("case_set", name="EX", type="E")
    A("selfweight", lc="DL", f=[0, 0, -1])
    A("floor_type_set", name="事務室", items=[["DL", -0.0035], ["LL", -0.0029]])
    A("floor_type_set", name="屋根", items=[["DL", -0.0045], ["LL", -0.0010]])
    c = lambda x, y, z: nid(x, y, z)  # noqa: E731
    A("floor_load_add", type="事務室", nodes=[c(0, 0, 4000), c(6000, 0, 4000), c(6000, 8000, 4000), c(0, 8000, 4000)], dist=2)
    A("floor_load_add", type="事務室", nodes=[c(6000, 0, 4000), c(12000, 0, 4000), c(12000, 8000, 4000), c(6000, 8000, 4000)], dist=1, angle=0)
    A("floor_load_add", type="屋根", nodes=[c(0, 0, 7500), c(12000, 0, 7500), c(12000, 8000, 7500), c(0, 8000, 7500)], dist=2)
    for x in (0, 6000, 12000):
        A("nodal_load", lc="EX", ids=[c(x, 0, 7500)], f=[50000, 0, 0, 0, 0, 0])
    A("nodal_load", lc="EX", ids=[c(12500, 8000, 2000)], f=[0, 20000, 0, 0, 0, 0])
    A("combo_set", name="DL+LL+EX", items=[["DL", 1.0], ["LL", 1.0], ["EX", 1.0]])
    return m


def mine(m):
    from framesolver.diagrams import member_diagrams
    res = solve(m)
    out = {}
    for lc in list(m.load_cases()) + list(m.combos):
        r = res[lc]
        d = member_diagrams(m, lc, n=13, result=r)
        beam = {}
        for e, dg in d.items():
            L = dg["L"]; pick = {}
            for nm, q in (("I", 0), ("1/4", .25), ("2/4", .5), ("3/4", .75), ("J", 1)):
                ks = [j for j, x in enumerate(dg["x"]) if abs(x - q * L) < 1e-6 * L]
                k = ks[-1] if q > 0 else 0
                pick[nm] = [dg[c][k] for c in ("N", "Qy", "Qz", "T", "My", "Mz")]
            beam[e] = pick
        out[lc] = {"disp": {k: list(v) for k, v in r.disp.items()},
                   "reactions": {k: list(v) for k, v in r.reactions.items()}, "beam": beam}
    return out


def compare(a, b, lc):
    rows = []
    for key, cols in (("disp", range(6)), ("reactions", range(6))):
        scale = max([abs(v) for x in a[key].values() for v in x[:3]] or [1])
        worst = (0, None)
        for k, va in a[key].items():
            vb = b[key].get(k)
            if vb is None:
                continue
            for i in cols:
                s = scale if i < 3 else max([abs(v) for x in a[key].values() for v in x[3:]] or [1])
                d = abs(va[i] - vb[i]) / (s or 1)
                if d > worst[0]:
                    worst = (d, (k, "DX DY DZ RX RY RZ".split()[i], va[i], vb[i]))
        rows.append((key, worst))
    worst = (0, None)
    sc = {i: max([abs(v[i]) for e in a["beam"].values() for v in e.values()] or [1]) for i in range(6)}
    for e, pts in a["beam"].items():
        g = b["beam"].get(e)
        if not g:
            continue
        for nm, va in pts.items():
            vb = g.get(nm)
            if vb is None:
                continue
            for i in (0, 2, 4, 5, 1, 3):
                d = abs(va[i] - vb[i]) / (sc[i] or 1)
                if d > worst[0]:
                    worst = (d, (e, nm, "N Qy Qz T My Mz".split()[i], va[i], vb[i]))
    rows.append(("beam", worst))
    print(f"== {lc}")
    for key, (d, info) in rows:
        print(f"  {key:9s} 最大差 {d * 100:.4f}%（各成分の最大値に対する比）  {info}")
    return rows


if __name__ == "__main__":
    m = build()
    a = mine(m)
    from framesolver.floorload import floor_report
    print("床荷重の警告:", floor_report(m))
    if "--push" in sys.argv:
        from framesolver.gennx import GenNX
        g = GenNX(timeout=600)
        g.call("POST", "/doc/NEW", {"Argument": {}})
        print(g.push_model(m))
        g.analyze(SAVE)
        b = {}
        for lc in list(m.load_cases()) + list(m.combos):
            b[lc] = g.results(lc, "CB" if lc in m.combos else "ST")
        json.dump(b, open(os.path.join(ROOT, "tests", "data", "gennx_bench3d.json"), "w"), ensure_ascii=False)
    else:
        b = json.load(open(os.path.join(ROOT, "tests", "data", "gennx_bench3d.json"), encoding="utf-8"))
        b = {lc: {k: {int(x): y for x, y in v.items()} if isinstance(v, dict) and k != "heads" else v for k, v in r.items()} for lc, r in b.items()}
    for lc in a:
        compare(a[lc], b[lc], lc)
