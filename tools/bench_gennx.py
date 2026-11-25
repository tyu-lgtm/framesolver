"""Gen NX との突き合わせ: デモ 5 種を 1 つのモデルに並べて空の Gen NX へ送り、
Gen NX で解析した結果と framesolver の結果を比べる。
実行: python -I tools/bench_gennx.py [--push]   （--push で Gen NX へ送って解析。無ければ結果だけ読む）
"""
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver.core import Model  # noqa: E402
from framesolver import app  # noqa: E402
from framesolver.solver import solve  # noqa: E402
from framesolver.diagrams import member_diagrams  # noqa: E402
from framesolver.gennx import GenNX  # noqa: E402

DEMOS = [("C1", app.demo_simple_beam), ("C2", app.demo_simple_beam_member), ("C3", app.demo_simple_udl),
         ("C4", app.demo_cantilever), ("C5", app.demo_fixed_udl)]


def combined():
    M = Model("Gen NX 突き合わせ（デモ 5 種）")
    M.section_names, M.section_shapes = {}, {}
    nofs = eofs = 0
    info = []
    for k, (tag, f) in enumerate(DEMOS):
        d = f()
        y = k * 3000.0
        M.add_material(1, 205000, 0.3)
        M.sections[1] = d.sections[1]; M.section_names[1] = d.section_names[1]; M.section_shapes[1] = d.section_shapes[1]
        for n, (x, _, z) in d.nodes.items():
            M.add_node(n + nofs, x, y, z)
        for e in d.elements.values():
            M.add_element(e.id + eofs, e.n1 + nofs, e.n2 + nofs, 1, 1, e.type)
        for n, fl in d.supports.items():
            M.set_support(n + nofs, fl)
        lc = tag
        for (_, n), v in d.nodal_loads.items():
            M.add_nodal_load(lc, n + nofs, *v)
        for bl in d.beam_loads:
            M.add_beam_load(lc, bl.elem_id + eofs, bl.w, bl.direction, bl.type, a=bl.a, b=bl.b, w2=bl.w2)
        info.append((tag, d.name, nofs, eofs, sorted(d.nodes), sorted(d.elements)))
        nofs += 100; eofs += 100
    return M, info


def main():
    M, info = combined()
    g = GenNX()
    if "--push" in sys.argv:
        print("Gen NX へ送信:", g.push_model(M))
        print("解析:", g.analyze())
    ours = solve(M)
    worst = 0.0
    for tag, name, nofs, eofs, nodes, elems in info:
        print(f"\n== {tag} {name}")
        gr = g.results(tag)
        r = ours[tag]
        dg = member_diagrams(M, tag, result=r)
        for n in nodes:
            a, b = r.disp[n + nofs], np.array(gr["disp"].get(n + nofs, [np.nan] * 6))
            print(f"  節点{n} 変位 DZ  自作 {a[2]: .5f}  GenNX {b[2]: .5f} mm   RY 自作 {a[4]: .4e} GenNX {b[4]: .4e}")
            worst = max(worst, abs(a[2] - b[2]))
            if n + nofs in r.reactions:
                ra, rb = r.reactions[n + nofs], gr["reactions"].get(n + nofs, [np.nan] * 6)
                print(f"        反力 FZ  自作 {ra[2]: .3f}  GenNX {rb[2]: .3f} N   MY 自作 {ra[4]: .1f} GenNX {rb[4]: .1f}")
        for e in elems:
            d = dg[e + eofs]; nn = len(d["x"]) - 1
            gb = gr["beam"].get(e + eofs, {})
            for part, i in (("I", 0), ("J", nn)):
                ours6 = [d["N"][i], d["Qy"][i], d["Qz"][i], d["T"][i], d["My"][i], d["Mz"][i]]
                gx = gb.get(part, [np.nan] * 6)
                print(f"  要素{e} {part}  自作 N,Qy,Qz,T,My,Mz = " + ", ".join(f"{v:.1f}" for v in ours6))
                print(f"           GenNX                = " + ", ".join(f"{v:.1f}" for v in gx))
            for part in [p for p in gb if p not in ("I", "J")]:
                print(f"  要素{e} {part}  GenNX = " + ", ".join(f"{v:.1f}" for v in gb[part]))
    print("\nGen NX の表の見出し:", {k: v for k, v in gr["heads"].items()})
    print(f"最大の変位差 DZ = {worst:.2e} mm")


if __name__ == "__main__":
    main()
