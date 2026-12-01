"""剛域（梁要素の端部剛域設定 /db/OFFS・剛域の考慮 /db/PZEF）を Gen NX で解いて結果を保存する。
実行: python -I tools/bench_offset.py   （Gen NX に新規モデルを作る。単位 N, mm）
結果: tests/data/gennx_offset.json（tests/test_offset.py が自作と比べる）
"""
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model  # noqa: E402
from framesolver import project as P  # noqa: E402

SCR = os.path.join(os.path.dirname(ROOT), "scratch")
OUT = os.path.join(ROOT, "tests", "data", "gennx_offset.json")


def build():
    """A: 両端固定梁（等分布）。B: 門形ラーメン（梁に等分布、柱頭に水平力）。C: 立体の隅（柱に 2 方向の梁）。"""
    m = Model("offset")
    A = lambda op, **k: P.apply(m, op, k)  # noqa: E731
    A("material_set", name="SN400B", E=205000, nu=0.3, density=7.85e-9)
    A("section_set", name="B400", shape="H", dims=[400, 200, 8, 13])      # 1
    A("section_set", name="C400", shape="B", dims=[400, 400, 16, 16])     # 2
    A("section_set", name="G600", shape="H", dims=[600, 200, 11, 17])     # 3
    A("section_set", name="C500x300", shape="B", dims=[500, 300, 16, 16])  # 4（向きで Depth/Width が違う柱）
    A("node_add", coords=[[0, 0, 0], [6000, 0, 0]])                                     # 1, 2
    A("node_add", coords=[[0, 10000, 0], [0, 10000, 4000], [6000, 10000, 4000], [6000, 10000, 0]])   # 3-6
    A("node_add", coords=[[0, 20000, 0], [0, 20000, 3500], [5000, 20000, 3500], [0, 26000, 3500], [5000, 20000, 0], [0, 26000, 0]])  # 7-12
    A("elem_add", pairs=[[1, 2]], mat=1, sec=1)                       # 1 梁
    A("elem_add", pairs=[[3, 4], [6, 5]], mat=1, sec=2)               # 2, 3 柱
    A("elem_add", pairs=[[4, 5]], mat=1, sec=3)                       # 4 梁
    A("elem_add", pairs=[[7, 8]], mat=1, sec=4, angle=30)            # 5 柱（β=30°）
    A("elem_add", pairs=[[11, 9], [12, 10]], mat=1, sec=2)            # 6, 7 柱
    A("elem_add", pairs=[[8, 9], [8, 10]], mat=1, sec=3)              # 8 (X 方向), 9 (Y 方向) 梁
    A("support_set", ids=[1, 2, 3, 6, 7, 11, 12], flags="111111", mode="replace")
    A("case_set", name="D", type="D"); A("case_set", name="H", type="E")
    A("beam_load", lc="D", ids=[1], type="UNIFORM", w=-10, dir="global_z")
    A("beam_load", lc="D", ids=[4], type="UNIFORM", w=-20, dir="global_z")
    A("beam_load", lc="D", ids=[8, 9], type="UNIFORM", w=-15, dir="global_z")
    A("nodal_load", lc="H", ids=[4], f=[100000, 0, 0, 0, 0, 0])
    A("nodal_load", lc="H", ids=[8], f=[60000, 40000, 0, 0, 0, 0])
    return m


OFFS = {  # 直接入力（Gen NX の /db/OFFS の形）
    "1": {"ITEMS": [{"ID": 1, "GROUP_NAME": "", "TYPE": "ELEMENT", "RGDYi": 0, "RGDZi": 500, "RGDYj": 0, "RGDZj": 500}]},
    "4": {"ITEMS": [{"ID": 1, "GROUP_NAME": "", "TYPE": "GLOBAL", "RGDXi": 200, "RGDYi": 0, "RGDZi": 0, "RGDXj": -200, "RGDYj": 0, "RGDZj": 0}]},
    "2": {"ITEMS": [{"ID": 1, "GROUP_NAME": "", "TYPE": "ELEMENT", "RGDYi": 0, "RGDZi": 0, "RGDYj": 300, "RGDZj": 250}]},
}


def run(g, m, label, offs=None, pzef=None):
    g.call("POST", "/doc/NEW", {"Argument": {}})
    g.push_model(m)
    if offs:
        g.call("POST", "/db/OFFS", {"Assign": offs})
    if pzef:
        g.call("PUT" if g.table("PZEF") else "POST", "/db/PZEF", {"Assign": {"1": pzef}})
    g.analyze(os.path.join(SCR, f"gennx_offset_{label}.mgbx"))
    out = {}
    for lc in ("D", "H"):
        r = g.results(lc)
        T = g._table("BEAMFORCE", lc)                      # 位置の名前（I[..], 1/4 …）をそのまま残す
        r["beam_rows"] = [[str(x) for x in row[:4]] + [float(x) for x in row[4:10]] for row in T["DATA"]]
        out[lc] = r
    return out


if __name__ == "__main__":
    from framesolver.gennx import GenNX
    g = GenNX()
    m = build()
    res = {"offs": run(g, m, "offs", offs=OFFS),
           "pz1": run(g, m, "pz1", pzef={"OPT_OFFSET": True, "OFFS_FACTOR": 0.5, "OUTPUT_POSITION": 1}),
           "pz2": run(g, m, "pz2", pzef={"OPT_OFFSET": True, "OFFS_FACTOR": 0.5, "OUTPUT_POSITION": 2}),
           "pzf1": run(g, m, "pzf1", pzef={"OPT_OFFSET": True, "OFFS_FACTOR": 1.0, "OUTPUT_POSITION": 1})}
    res["heads"] = res["offs"]["D"]["heads"]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(res, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    for k in ("offs", "pz1", "pz2"):
        print("==", k)
        for row in res[k]["D"]["beam_rows"]:
            if row[1] in ("1", "4", "8"):
                print(row[1], row[3], [round(v) for v in row[4:10]])
    print("saved", OUT)
