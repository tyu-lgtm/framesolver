"""MIDAS Gen NX と同じ数値が出るか（保存した Gen NX の結果表と比べる）。
モデル: tools/bench_3d.py（2 スパン×1 スパン×2 層、剛床、床荷重 2 方向・1 方向・三角形区画、
小梁ピン、柱脚バネ、剛体連結、自重、水平力、組合せ）。Gen NX 2026（N, mm）で解析した結果。
実行: python -I tests/test_gennx_3d.py
"""
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
import bench_3d  # noqa: E402

m = bench_3d.build()
a = bench_3d.mine(m)
raw = json.load(open(os.path.join(ROOT, "tests", "data", "gennx_bench3d.json"), encoding="utf-8"))
ok = 0
for lc, r in raw.items():
    b = {k: {int(x): y for x, y in v.items()} for k, v in r.items() if k != "heads"}
    for key in ("disp", "reactions"):
        s = max(abs(v) for x in a[lc][key].values() for v in x[:3])
        sr = max(abs(v) for x in a[lc][key].values() for v in x[3:]) or 1
        for k, va in a[lc][key].items():
            for i in range(6):
                d = abs(va[i] - b[key][k][i]) / (s if i < 3 else sr)
                assert d < 1e-5, f"{lc} {key} 節点{k} 成分{i}: 自作 {va[i]} / Gen NX {b[key][k][i]}"
        ok += 1; print(f"OK {lc} {key}: 全節点 Gen NX と 0.001% 以内")
    sc = {i: max(abs(v[i]) for e in a[lc]["beam"].values() for v in e.values()) or 1 for i in range(6)}
    worstT = 0.0
    for e, pts in a[lc]["beam"].items():
        for nm, va in pts.items():
            vb = b["beam"][e][nm]
            for i in (0, 1, 2, 4, 5):
                d = abs(va[i] - vb[i]) / sc[i]
                assert d < 1e-4, f"{lc} 要素{e} {nm} {'N Qy Qz T My Mz'.split()[i]}: 自作 {va[i]} / Gen NX {vb[i]}"
            worstT = max(worstT, abs(va[3] - vb[3]) / sc[3])
    ok += 1; print(f"OK {lc} 梁の断面力 N・Qy・Qz・My・Mz: 全要素 5 点 0.01% 以内（ねじり T の差 最大 {worstT * 100:.2f}%）")
    assert worstT < 0.02
print(f"\n全 {ok} 項目 OK。")
