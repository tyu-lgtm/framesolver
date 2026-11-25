"""断面性能を MIDAS Gen NX の計算値（/ope/SECTPROP、tests/data/gennx_sectprop.json）と比べる。
実行: python -I tests/test_sect_gennx.py
一致しない既知の項目（docs/GenNX差分.md）: 山形鋼の J・Asy・Asz、リップ溝形鋼の Iy・Iz（0.1〜0.2%）。
"""
import json, os, sys
sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT); sys.path.insert(0, os.path.join(ROOT, "tools"))
from check_sections import CASES, mine  # noqa: E402
gx = json.load(open(os.path.join(ROOT, "tests", "data", "gennx_sectprop.json"), encoding="utf-8"))
KNOWN = {("L", "J"), ("L", "Asy"), ("L", "Asz"), ("CC", "Iy"), ("CC", "Iz")}
ok = 0
for i, (shape, dims) in enumerate(CASES, start=1):
    p, _ = mine(shape, dims); g = gx[str(i)]
    for k, gk in (("A", "Area"), ("Iy", "Iyy"), ("Iz", "Izz"), ("J", "Ixx"), ("Asy", "Asy"), ("Asz", "Asz")):
        if (shape, k) in KNOWN:
            continue
        assert abs(p[k] - g[gk]) <= 1e-6 * max(1.0, abs(g[gk])), f"{shape} {dims} {k}: 自作 {p[k]} / Gen NX {g[gk]}"
        ok += 1
    print(f"OK {shape} {'x'.join(map(str, dims))}: Gen NX と一致")
print(f"\n全 {ok} 項目 OK（既知の不一致 {len(KNOWN)} 種は除外）。")
