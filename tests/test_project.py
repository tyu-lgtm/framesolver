"""モデル編集コマンド・保存・元に戻すの検算。単位 N, mm。
実行: python -I tests/test_project.py
"""
import math
import os
import sys
import tempfile

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402
from framesolver import project as P  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


def close(a, b, msg, rel=1e-6):
    check(abs(a - b) <= rel * max(1.0, abs(b)), f"{msg}: {a:.6g} ≈ {b:.6g}")


m = Model("テスト")
P.apply(m, "material_set", {"name": "SN400B", "E": 205000, "nu": 0.3, "density": 7.85e-9})
P.apply(m, "section_set", {"name": "□-400x400x16", "shape": "B", "dims": [400, 400, 16, 16]})
P.apply(m, "section_set", {"name": "H-600x200x11x17", "shape": "H", "dims": [600, 200, 11, 17]})
check(len(m.materials) == 1 and len(m.sections) == 2, "材料・断面を作成")
from framesolver.section_props import h_section  # noqa: E402
close(m.sections[2].Iy, h_section(600, 200, 11, 17).Iy, "断面 H の Iy（寸法から）")

# 立体骨組 2x1 スパン 2 層
msg = P.apply(m, "frame_wizard", {"xs": "2@6000", "ys": "8000", "zs": "4000, 3500", "mat": 1,
                                  "col_sec": 1, "gx_sec": 2, "gy_sec": 2, "base": "111111", "rigid": True})
print(msg)
check(len(m.nodes) == 3 * 2 * 3, "骨組 節点数 = 3×2×3")
check(len(m.elements) == 6 * 2 + (4 + 3) * 2, "骨組 要素数 = 柱12 + 梁14")
check(len(m.supports) == 6, "骨組 支点 6")
check([s["rigid"] for s in m.stories] == [False, True, True], "層: 最下層以外は剛床")

# 荷重
P.apply(m, "case_set", {"name": "DL", "type": "D"})
P.apply(m, "case_set", {"name": "EX", "type": "E"})
P.apply(m, "selfweight", {"lc": "DL", "f": [0, 0, -1]})
top = [k for k, p in m.nodes.items() if p[2] == 7500 and p[1] == 0]
P.apply(m, "nodal_load", {"lc": "EX", "ids": top, "f": [10000, 0, 0, 0, 0, 0]})
P.apply(m, "floor_type_set", {"name": "事務室", "items": [["DL", -0.0045]]})
c = {(p[0], p[1]): k for k, p in m.nodes.items() if p[2] == 4000}
P.apply(m, "floor_load_add", {"type": "事務室", "nodes": [c[(0, 0)], c[(12000, 0)], c[(12000, 8000)], c[(0, 8000)]]})
P.apply(m, "combo_set", {"name": "DL+EX", "items": [["DL", 1.0], ["EX", 1.0]]})
r = solve(m)
fz = sum(v[2] for v in r["DL"].reactions.values())
from framesolver.solver import element_loads  # noqa: E402
sw = sum(m.materials[e.mat].weight_density * m.sections[e.sec].A *
         np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])) for e in m.elements.values())
close(fz, 0.0045 * 12000 * 8000 + sw, "DL 反力合計 = 床荷重 + 自重")
close(sum(v[0] for v in r["EX"].reactions.values()), -10000 * len(top), "EX 反力合計 FX")
close(r["DL+EX"].displacement(top[0])[0], r["DL"].displacement(top[0])[0] + r["EX"].displacement(top[0])[0], "組合せ = 重ね合わせ")

# 保存・読込の往復
with tempfile.TemporaryDirectory() as td:
    path = os.path.join(td, "t.fsj")
    P.save(m, path)
    m2 = P.load(path)
r2 = solve(m2)
close(r2["DL+EX"].displacement(top[0])[0], r["DL+EX"].displacement(top[0])[0], "保存→読込で結果が同じ")
check(m2.section_names[2] == "H-600x200x11x17" and m2.stories == m.stories, "名前・層も保存される")

# 分割: 梁荷重を保つ
m3 = Model()
P.apply(m3, "material_set", {"name": "S", "E": 205000, "nu": 0.3})
P.apply(m3, "section_set", {"name": "H", "shape": "H", "dims": [400, 200, 8, 13]})
P.apply(m3, "node_add", {"coords": [[0, 0, 0]], "copy": {"n": 1, "dx": 6000}})
P.apply(m3, "elem_add", {"pairs": [[1, 2]], "mat": 1, "sec": 1})
P.apply(m3, "support_set", {"ids": [1], "flags": "111100", "mode": "replace"})
P.apply(m3, "support_set", {"ids": [2], "flags": "011100", "mode": "replace"})
P.apply(m3, "beam_load", {"lc": "w", "ids": [1], "type": "UNIFORM", "dir": "global_z", "w": -10})
P.apply(m3, "beam_load", {"lc": "P", "ids": [1], "type": "POINT", "dir": "global_z", "w": -10000, "a": 0.5, "rel": True})
ra = solve(m3)
mid_before = None
P.apply(m3, "elem_divide", {"ids": [1], "n": 4})
check(len(m3.elements) == 4 and len(m3.nodes) == 5, "4 分割で要素 4・節点 5")
rb = solve(m3)
for lc in ("w", "P"):
    close(rb[lc].reaction(1)[2], ra[lc].reaction(1)[2], f"分割前後で反力が同じ（{lc}）")
midn = [k for k, p in m3.nodes.items() if abs(p[0] - 3000) < 1e-6][0]
from framesolver.section_props import h_section as hs  # noqa: E402
I = hs(400, 200, 8, 13).Iy
close(rb["P"].displacement(midn)[2], -10000 * 6000 ** 3 / (48 * 205000 * I), "分割後 中央たわみ PL³/48EI")
close(rb["w"].displacement(midn)[2], -5 * 10 * 6000 ** 4 / (384 * 205000 * I), "分割後 中央たわみ 5wL⁴/384EI")

# 押し出し・コピー・削除・元に戻す
h = P.History()
m4 = Model()
P.apply(m4, "material_set", {"name": "S", "E": 205000})
P.apply(m4, "section_set", {"shape": "P", "dims": [216.3, 8.2]})
P.apply(m4, "node_add", {"coords": [[0, 0, 0], [5000, 0, 0]]})
h.push(m4)
P.apply(m4, "elem_extrude", {"ids": [1, 2], "dz": 3000, "n": 3, "mat": 1, "sec": 1})
check(len(m4.elements) == 6 and len(m4.nodes) == 8, "押し出し 2 節点 × 3 回 → 要素 6")
h.push(m4)
P.apply(m4, "elem_translate", {"ids": list(m4.elements), "dy": 4000, "n": 2})
check(len(m4.elements) == 18, "要素コピー 2 回 → 18")
m4 = h.back(m4)
check(len(m4.elements) == 6, "元に戻す → 6")
m4 = h.back(m4)
check(len(m4.elements) == 0 and len(m4.nodes) == 2, "もう一度元に戻す → 要素 0")
m4 = h.forward(m4)
check(len(m4.elements) == 6, "やり直し → 6")
P.apply(m4, "elem_delete", {"ids": [3, 6]})
check(len(m4.elements) == 4 and len(m4.nodes) == 6, "上端の要素を削除 → 使わない節点も消える")

# 端部結合・剛体連結・バネ・層の自動生成
P.apply(m4, "release_set", {"ids": [1], "i": "000011", "j": "000000"})
check(m4.elements[1].release_i == [False, False, False, False, True, True], "端部結合 i 端 My・Mz 解放")
P.apply(m4, "spring_set", {"ids": [1], "k": [1e3, 1e3, 1e4, 0, 0, 0]})
check(list(m4.springs[1]) == [1e3, 1e3, 1e4, 0, 0, 0], "節点バネ")
P.apply(m4, "story_auto", {"rigid": True})
check(len(m4.stories) == 3 and not m4.stories[0]["rigid"], "層の自動生成 3 層")
check(P.parse_spacing("3@6000, 8000") == [6000, 6000, 6000, 8000], "距離入力 3@6000, 8000")

# 荷重ケース名の変更で荷重も付け替わる
P.apply(m, "case_set", {"name": "G", "old": "DL", "type": "D"})
check("G" in m.selfweight and m.floor_types["事務室"]["items"][0][0] == "G" and ("G", 1.0) in m.combos["DL+EX"],
      "荷重ケース名の変更（自重・床荷重・組合せも）")

print(f"\n全 {ok} 項目 OK。")
