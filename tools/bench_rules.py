"""剛床と剛体連結・支点が重なるときの Gen NX の動きを確かめる（解析できるか、結果が同じか）。
実行: python -I tools/bench_rules.py
"""
import os, sys
sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
import bench_3d  # noqa: E402
from framesolver import project as P, solve  # noqa: E402
from framesolver.gennx import GenNX, GenNXError  # noqa: E402

SAVE = os.path.join(os.path.dirname(ROOT), "scratch", "gennx_rules.mgbx")


def variant(kind):
    m = bench_3d.build()
    nid = lambda x, y, z: next(k for k, p in m.nodes.items() if p == (x, y, z))  # noqa: E731
    if kind.startswith("link_"):
        dofs = kind.split("_")[1]
        P.apply(m, "node_add", {"coords": [[0, 8000, 4500]]})
        P.apply(m, "rigid_link_add", {"master": nid(0, 8000, 4000), "slaves": [nid(0, 8000, 4500)], "dofs": dofs})
        P.apply(m, "nodal_load", {"lc": "EX", "ids": [nid(0, 8000, 4500)], "f": [0, 0, -30000, 0, 0, 0]})
    if kind == "base_rigid":
        m.stories[0]["rigid"] = True
    return m


g = GenNX(timeout=600)
for kind in ("link_001110", "link_100000", "link_111111", "base_rigid"):
    m = variant(kind)
    try:
        r = solve(m)["EX"]; mine = f"解ける（節点 {list(m.nodes)[-1]} DZ={r.disp[list(m.nodes)[-1]][2]:.6f}）"
    except ValueError as e:
        r = None; mine = f"エラー: {str(e)[:60]}"
    g.call("POST", "/doc/NEW", {"Argument": {}})
    g.push_model(m)
    try:
        g.analyze(SAVE); res = g.results("EX")
        gen = "解析できる"
        if r is not None:
            worst = max(abs(r.disp[k][i] - res["disp"][k][i]) for k in r.disp for i in range(3))
            gen += f"（変位の最大差 {worst:.2e} mm）"
    except GenNXError as e:
        gen = f"解析できない: {str(e)[:50]}"
    print(f"{kind:14s} 自作: {mine}\n{'':14s} Gen NX: {gen}")
