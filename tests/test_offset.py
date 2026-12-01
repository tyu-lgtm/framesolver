"""剛域（梁要素の端部剛域設定・剛域の考慮）を Gen NX と比べる。
Gen NX の結果は tools/bench_offset.py で取った tests/data/gennx_offset.json（2026-12-01、Gen NX で解析）。
変位・反力・梁の断面力（剛域端 I・1/4・2/4・3/4・J）を比べる。"""
import importlib.util
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
from framesolver import solve  # noqa: E402
from framesolver.diagrams import member_diagrams  # noqa: E402
from framesolver import project as P  # noqa: E402

spec = importlib.util.spec_from_file_location("bench_offset", os.path.join(HERE, "..", "tools", "bench_offset.py"))
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
G = json.load(open(os.path.join(HERE, "data", "gennx_offset.json"), encoding="utf-8"))
ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


def conv(O):
    out = {}
    for k, v in O.items():
        it = v["ITEMS"][0]
        if it["TYPE"] == "GLOBAL":
            out[int(k)] = {"type": "GLOBAL", "i": [it["RGDXi"], it["RGDYi"], it["RGDZi"]], "j": [it["RGDXj"], it["RGDYj"], it["RGDZj"]]}
        else:
            out[int(k)] = {"type": "ELEMENT", "i": [it["RGDYi"], it["RGDZi"]], "j": [it["RGDYj"], it["RGDZj"]]}
    return out


CFG = {"offs": ("直接入力（要素座標系・全体座標系）", dict(offsets=conv(B.OFFS))),
       "pz1": ("剛域の考慮 係数 0.5・出力=剛域端", dict(pz={"on": True, "factor": .5, "output": 1})),
       "pz2": ("剛域の考慮 係数 0.5・出力=係数の位置", dict(pz={"on": True, "factor": .5, "output": 2})),
       "pzf1": ("剛域の考慮 係数 1.0", dict(pz={"on": True, "factor": 1.0, "output": 1}))}
POS = {"I": 0, "1/4": .25, "2/4": .5, "3/4": .75, "J": 1}

for key, (label, c) in CFG.items():
    m = B.build(); m.offsets = c.get("offsets", {}); m.panel_zone = c.get("pz", {"on": False})
    R = solve(m)
    wd = wr = wf = 0.0
    for lc in ("D", "H"):
        g = G[key][lc]
        dmax = max(abs(x) for v in g["disp"].values() for x in v[:3])
        for n, v in g["disp"].items():
            wd = max(wd, np.abs(np.array(v[:3]) - R[lc].disp[int(n)][:3]).max() / dmax)
        for n, v in g["reactions"].items():
            wr = max(wr, np.abs(np.array(v) - R[lc].reactions[int(n)]).max() / max(np.abs(v).max(), 1.0))
        dg = member_diagrams(m, lc, n=13, result=R[lc])
        for row in g["beam_rows"]:
            eid, pos, gv = int(row[1]), row[3].split("[")[0], np.array(row[4:10])
            d = dg[eid]
            if "rows" in d:                          # 剛域付き: 成分ごとの位置（Gen NX と同じ）
                mine = np.array(d["rows"][pos])
            else:
                a0, a1 = d["xr"]; xt = a0 + POS[pos] * (a1 - a0)
                i = [i for i, xv in enumerate(d["x"]) if abs(xv - xt) < 1e-6][0]
                mine = np.array([d["N"][i], d["Qy"][i], d["Qz"][i], d["T"][i], d["My"][i], d["Mz"][i]])
            err = np.abs(mine - gv).max() / max(np.abs(gv).max(), 1e3)
            if err > wf:
                wf = err; worst_row = (lc, eid, pos, [round(v) for v in gv], [round(v) for v in mine])
    print(f"  {label}: 変位 {wd:.1e}、反力 {wr:.1e}、断面力 {wf:.1e}（最大差の行 {worst_row}）")
    check(wd < 1e-6, f"{label}: 変位が Gen NX と一致")
    check(wr < 1e-6, f"{label}: 反力が Gen NX と一致")
    check(wf < 1e-4, f"{label}: 梁の断面力（剛域端・1/4 点）が Gen NX と一致")

# 保存・読込で剛域が残る
m = B.build(); m.offsets = conv(B.OFFS); m.panel_zone = {"on": True, "factor": 0.7, "output": 2}
m2 = P.from_dict(json.loads(json.dumps(P.to_dict(m))))
check(m2.offsets == m.offsets and m2.panel_zone == m.panel_zone, "保存・読込で剛域が残る")
print(f"\n全 {ok} 項目 OK。")
