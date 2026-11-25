"""手計算で答えがわかる例で検算する。単位は N, mm。
実行: python -I tests/test_validate.py
"""
import math
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402

ok = 0


def close(a, b, rel=1e-4, msg=""):
    global ok
    if abs(a - b) > rel * max(1.0, abs(b)):
        raise AssertionError(f"{msg}: 計算 {a:.6g} ≠ 理論 {b:.6g}")
    ok += 1
    print(f"OK {msg}: {a:.6g} ≈ {b:.6g}")


E = 205000.0          # N/mm^2
nu = 0.3
A = 1.0e4             # mm^2
I = 1.0e8             # mm^4
J = 2.0e8
L = 3000.0            # mm


def cantilever(p1, p2, load_dir, I_use):
    """片持ち梁。p1 固定、p2 先端に単位荷重 1000 N を load_dir 方向。"""
    m = Model()
    m.add_node(1, *p1)
    m.add_node(2, *p2)
    m.add_material(1, E, nu)
    m.add_section(1, A, I_use, I_use, J)
    m.add_element(1, 1, 2, 1, 1, "BEAM")
    m.set_support(1, "111111")
    m.add_nodal_load("P", 2, **load_dir)
    return solve(m)["P"]


# 1. 片持ち梁の先端たわみ δ = P L^3 / (3 E I)、向きを変えても同じ
P = 1000.0
theory = P * L ** 3 / (3 * E * I)
cases = {
    "X方向の梁・Z荷重": ((0, 0, 0), (L, 0, 0), {"fz": -P}, "uz", 2),
    "Y方向の梁・Z荷重": ((0, 0, 0), (0, L, 0), {"fz": -P}, "uz", 2),
    "鉛直の柱・X荷重":   ((0, 0, 0), (0, 0, L), {"fx": P}, "ux", 0),
    "斜材(1,1,1)方向":   ((0, 0, 0), (L / math.sqrt(3),) * 3, None, None, None),
}
for name, (p1, p2, ld, comp, idx) in cases.items():
    if ld is None:
        continue
    r = cantilever(p1, p2, ld, I)
    close(abs(r.displacement(2)[idx]), theory, msg=f"片持ち先端たわみ [{name}]")

# 斜材: 軸に直交する向きに荷重 → 同じ曲げたわみになるはず
import numpy as np  # noqa: E402
p2 = np.array([L / math.sqrt(3)] * 3)
axis = p2 / np.linalg.norm(p2)
perp = np.cross(axis, [0, 0, 1]); perp /= np.linalg.norm(perp)
m = Model(); m.add_node(1, 0, 0, 0); m.add_node(2, *p2)
m.add_material(1, E, nu); m.add_section(1, A, I, I, J)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fx=perp[0] * P, fy=perp[1] * P, fz=perp[2] * P)
r = solve(m)["P"]
tip = r.displacement(2)[:3]
close(float(tip @ perp), theory, msg="片持ち先端たわみ [斜材・軸直交荷重]")

# 2. 片持ち梁の固定端モーメント = P L、せん断 = P
r = cantilever((0, 0, 0), (L, 0, 0), {"fz": -P}, I)
close(abs(r.reaction(1)[4]), P * L, msg="固定端モーメント My")
close(abs(r.reaction(1)[2]), P, msg="固定端せん断 Fz")

# 3. 軸力棒 δ = P L /(E A)
m = Model(); m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_material(1, E, nu); m.add_section(1, A, I, I, J)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fx=P)
close(solve(m)["P"].displacement(2)[0], P * L / (E * A), msg="軸変形")

# 4. ねじり θ = T L /(G J)
m = Model(); m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_material(1, E, nu); m.add_section(1, A, I, I, J)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
T = 1.0e6
m.add_nodal_load("P", 2, mx=T)
G = E / (2 * (1 + nu))
close(solve(m)["P"].displacement(2)[3], T * L / (G * J), msg="ねじれ角")

# 5. 単純梁 + 等分布荷重 w: 反力 wL/2、中央モーメント wL^2/8、中央たわみ 5wL^4/384EI
span = 6000.0
w = 2.0  # N/mm（下向き）
nmid = 3
m = Model()
m.add_node(1, 0, 0, 0); m.add_node(2, span / 2, 0, 0); m.add_node(3, span, 0, 0)
m.add_material(1, E, nu); m.add_section(1, A, I, I, J)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.add_element(2, 2, 3, 1, 1, "BEAM")
m.set_support(1, "111101")   # ピン（回転 ry は自由、ねじり rx は拘束）
m.set_support(3, "011101")   # ローラー（x方向は自由）
m.add_beam_load("w", 1, -w, "global_z")
m.add_beam_load("w", 2, -w, "global_z")
r = solve(m)["w"]
close(r.reaction(1)[2], w * span / 2, msg="単純梁 反力")
close(abs(r.displacement(2)[2]), 5 * w * span ** 4 / (384 * E * I), msg="単純梁 中央たわみ")
# 中央モーメント: 鉛直荷重の水平梁は局所 y 軸まわり（My）。要素1の j 端
close(abs(r.member_force(1)[1][4]), w * span ** 2 / 8, msg="単純梁 中央モーメント My")

# 5b. 単純梁＋中央集中荷重 P: 中央たわみ PL³/48EI、反力 P/2、中央 M=PL/4
Pb, Lb = 10000.0, 6000.0
m = Model()
m.add_node(1, 0, 0, 0); m.add_node(2, Lb / 2, 0, 0); m.add_node(3, Lb, 0, 0)
m.add_material(1, E, nu); m.add_section(1, A, I, I, J)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.add_element(2, 2, 3, 1, 1, "BEAM")
m.set_support(1, "111101"); m.set_support(3, "011101")
m.add_nodal_load("P", 2, fz=-Pb)
rp = solve(m)["P"]
close(abs(rp.displacement(2)[2]), Pb * Lb ** 3 / (48 * E * I), msg="単純梁 集中荷重 中央たわみ PL³/48EI")
close(rp.reaction(1)[2], Pb / 2, msg="単純梁 集中荷重 反力 P/2")

# 5c. 強軸・弱軸の向き（MIDAS 規約）: 水平梁の鉛直荷重は強軸 Iy、柱の X 荷重も Iy
Is, Iw = 2.0e8, 1.0e7
for name, p2, ld, idx in [("水平梁 Z荷重→強軸Iy", (L, 0, 0), {"fz": -P}, 2),
                          ("水平梁 Y荷重→弱軸Iz", (L, 0, 0), {"fy": P}, 1),
                          ("柱 X荷重→強軸Iy", (0, 0, L), {"fx": P}, 0),
                          ("柱 Y荷重→弱軸Iz", (0, 0, L), {"fy": P}, 1)]:
    m = Model(); m.add_node(1, 0, 0, 0); m.add_node(2, *p2)
    m.add_material(1, E, nu); m.add_section(1, A, Is, Iw, J)
    m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
    m.add_nodal_load("P", 2, **ld)
    Iuse = Is if "強軸" in name else Iw
    close(abs(solve(m)["P"].displacement(2)[idx]), P * L ** 3 / (3 * E * Iuse), msg=f"軸の向き [{name}]")

# 6. 全体の釣り合い（反力合計 = 荷重合計）
total_r = sum(r.reaction(n)[2] for n in (1, 3))
close(total_r, w * span, msg="鉛直反力の総和 = 全荷重")

print(f"\n全 {ok} 項目 OK。")
