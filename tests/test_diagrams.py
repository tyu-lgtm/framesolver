"""断面力・応力度・部材途中の変形を理論値で検算（符号も確認）。
実行: python -I tests/test_diagrams.py
符号規約（MIDAS 局所座標）: My+ で下端(-z)引張、Qz=dMy/dx、N 引張+。
"""
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, section_props as sp  # noqa: E402
from framesolver.diagrams import member_diagrams  # noqa: E402

ok = 0


def close(a, b, rel=2e-3, msg=""):
    global ok
    if abs(a - b) > rel * max(1.0, abs(b)):
        raise AssertionError(f"{msg}: {a:.6g} ≠ {b:.6g}")
    ok += 1
    print(f"OK {msg}: {a:.6g}")


E, nu = 205000.0, 0.3
P, L = 1000.0, 3000.0
rp = sp.rectangle(100, 300)      # 幅100・せい300（せい方向=局所z、強軸=Iy）


def mk():
    m = Model(); m.add_material(1, E, nu)
    m.add_section(1, rp.A, rp.Iy, rp.Iz, rp.J, Zy=rp.Zy, Zz=rp.Zz)
    return m


# 1. 片持ち梁（X方向、左固定）先端 fz=-P → 固定端は上端引張 = My 負
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fz=-P)
d = member_diagrams(m, "P", n=11)[1]
close(d["My"][0], -P * L, msg="片持ち 固定端 My=-PL（上端引張）")
close(d["My"][-1], 0.0, msg="片持ち 先端 My=0")
close(d["Qz"][5], -P, msg="片持ち Qz=-P（Gen NX 符号）")
close(d["sigma"][0], P * L / rp.Zy, msg="片持ち 固定端 σ=PL/Zy（強軸）")
close(d["defo"][-1][2], -P * L ** 3 / (3 * E * rp.Iy), msg="片持ち 先端たわみ（曲線の端）")
xm = L / 2
close(d["defo"][5][2], -P * xm ** 2 * (3 * L - xm) / (6 * E * rp.Iy), msg="片持ち 中間たわみ Px²(3L-x)/6EI")

# 1b. 片持ち梁、先端 fy=+P（弱軸 Mz）。固定端は -y 側引張 = Mz 正
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fy=P)
d = member_diagrams(m, "P", n=11)[1]
close(d["Mz"][0], P * L, msg="片持ち 固定端 Mz=+PL")
close(d["Mz"][-1], 0.0, msg="片持ち 先端 Mz=0")
close(d["sigma"][0], P * L / rp.Zz, msg="片持ち 固定端 σ=PL/Zz（弱軸）")

# 2. 単純梁 + 等分布 w（2要素）→ 中央は下端引張 = My 正
span, w = 6000.0, 2.0
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, span / 2, 0, 0); m.add_node(3, span, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.add_element(2, 2, 3, 1, 1, "BEAM")
m.set_support(1, "111101"); m.set_support(3, "011101")
m.add_beam_load("w", 1, -w, "global_z"); m.add_beam_load("w", 2, -w, "global_z")
d1 = member_diagrams(m, "w", n=11)
close(d1[1]["My"][-1], w * span ** 2 / 8, msg="単純梁 中央 My=+wL²/8")
close(d1[1]["My"][0], 0.0, msg="単純梁 支点 My=0")
close(d1[1]["Qz"][0], -w * span / 2, msg="単純梁 左支点 Qz=-wL/2（Gen NX）")
close(d1[2]["Qz"][-1], w * span / 2, msg="単純梁 右支点 Qz=+wL/2（Gen NX）")
close(d1[1]["Qz"][-1], 0.0, rel=1e-6, msg="単純梁 中央 Qz=0")
close(d1[1]["sigma"][-1], (w * span ** 2 / 8) / rp.Zy, msg="単純梁 中央 σ=(wL²/8)/Zy")
x4 = span / 4      # 要素1の中点 = L/4 点のたわみ w x(L³-2Lx²+x³)/24EI
close(d1[1]["defo"][5][2], -w * x4 * (span ** 3 - 2 * span * x4 ** 2 + x4 ** 3) / (24 * E * rp.Iy),
      msg="単純梁 L/4 点たわみ（曲線）")

# 3. 単純梁 + 中央集中 P → 中央 My=+PL/4、左 Qz=+P/2、右 Qz=-P/2
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, span / 2, 0, 0); m.add_node(3, span, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.add_element(2, 2, 3, 1, 1, "BEAM")
m.set_support(1, "111101"); m.set_support(3, "011101")
m.add_nodal_load("P", 2, fz=-P)
d3 = member_diagrams(m, "P", n=11)
close(d3[1]["My"][-1], P * span / 4, msg="単純梁 集中 中央 My=+PL/4")
close(d3[2]["My"][0], P * span / 4, msg="単純梁 集中 中央 My（要素2側も同じ）")
close(d3[1]["Qz"][0], -P / 2, msg="単純梁 集中 左 Qz=-P/2（Gen NX）")
close(d3[2]["Qz"][0], P / 2, msg="単純梁 集中 右 Qz=+P/2（Gen NX）")
close(d3[1]["defo"][5][2], -P * x4 * (3 * span ** 2 - 4 * x4 ** 2) / (48 * E * rp.Iy),
      msg="単純梁 集中 L/4 点たわみ Px(3L²-4x²)/48EI")

# 4. 柱（鉛直、下端固定）頂部 fx=+P → 下端は -z(=-X)側引張… 局所 z=全体X なので My=-PL
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, 0, 0, L)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fx=P)
d = member_diagrams(m, "P", n=11)[1]
close(abs(d["My"][0]), P * L, msg="柱 X荷重 下端 |My|=PL（強軸）")
close(d["defo"][-1][0], P * L ** 3 / (3 * E * rp.Iy), msg="柱 頂部変位（強軸）")

# 5. 軸力棒 N=P 一定、σ=P/A
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fx=P)
d = member_diagrams(m, "P", n=5)[1]
close(d["N"][0], P, msg="軸力棒 N=+P（引張）")
close(d["sigma"][0], P / rp.A, msg="軸力棒 σ=P/A")

print(f"\n全 {ok} 項目 OK。矩形100x300: Zy={rp.Zy:.0f}, Zz={rp.Zz:.0f} mm³")

# ---- 部材途中の荷重・ピン端・組合せ（2026-11-25 追加）----
ok2 = 0
# 6. 単純梁 1 要素、部材途中 a=2000 に集中 P（下向き） L=6000
Lb, a, b = 6000.0, 2000.0, 4000.0
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, Lb, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM")
m.set_support(1, "111100"); m.set_support(2, "011100")
m.add_beam_load("P", 1, -P, "global_z", "POINT", a=a)
from framesolver import solve  # noqa: E402
r = solve(m)["P"]
close(r.reaction(1)[2], P * b / Lb, msg="部材途中集中 反力 Pb/L")
close(r.reaction(2)[2], P * a / Lb, msg="部材途中集中 反力 Pa/L")
d = member_diagrams(m, "P", n=7)[1]
k = [i for i, xv in enumerate(d["x"]) if abs(xv - a) < 1e-6]
close(d["My"][k[0]], P * a * b / Lb, msg="部材途中集中 荷重点 My=Pab/L")
close(d["Qz"][k[0]], -P * b / Lb, msg="部材途中集中 荷重点直前 Qz=-Pb/L（Gen NX）")
close(d["Qz"][k[1]], P * a / Lb, msg="部材途中集中 荷重点直後 Qz=+Pa/L（Gen NX）")
close(d["defo"][k[0]][2], -P * a * a * b * b / (3 * E * rp.Iy * Lb), msg="部材途中集中 荷重点たわみ Pa²b²/3EIL")

# 7. 端部ピン（端部解放）: 両端固定支点でも、支点側の部材端をピンにすれば単純梁と同じ
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, Lb / 2, 0, 0); m.add_node(3, Lb, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM", release_i=[0, 0, 0, 0, 1, 1])
m.add_element(2, 2, 3, 1, 1, "BEAM", release_j=[0, 0, 0, 0, 1, 1])
m.set_support(1, "111111"); m.set_support(3, "111111")
m.add_beam_load("w", 1, -w, "global_z"); m.add_beam_load("w", 2, -w, "global_z")
r = solve(m)["w"]
close(abs(r.reaction(1)[4]), 0.0, msg="端部ピン 支点モーメント=0")
d = member_diagrams(m, "w", n=11)[1]
close(d["My"][-1], w * Lb ** 2 / 8, msg="端部ピン 中央 My=wL²/8（単純梁と同じ）")
close(d["My"][0], 0.0, msg="端部ピン ピン端 My=0")
close(d["defo"][-1][2], -5 * w * Lb ** 4 / (384 * E * rp.Iy), msg="端部ピン 中央たわみ 5wL⁴/384EI")
x4 = Lb / 4
close(d["defo"][5][2], -w * x4 * (Lb ** 3 - 2 * Lb * x4 ** 2 + x4 ** 3) / (24 * E * rp.Iy),
      msg="端部ピン L/4 点たわみ（ピン端の部材回転角を復元）")

# 8. 部分等分布（台形） 0〜L/2 に w、単純梁 → 反力 R1 = 3wL/8
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, Lb, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM")
m.set_support(1, "111100"); m.set_support(2, "011100")
m.add_beam_load("q", 1, -w, "global_z", "LINEAR", a=0, b=Lb / 2)
r = solve(m)["q"]
close(r.reaction(1)[2], 3 * w * Lb / 8, msg="半分等分布 反力 3wL/8")
close(r.reaction(2)[2], w * Lb / 8, msg="半分等分布 反力 wL/8")

# 9. 自重と組合せ
m = mk()
m.materials[1].weight_density = 7.85e-5
m.add_node(1, 0, 0, 0); m.add_node(2, Lb, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM")
m.set_support(1, "111100"); m.set_support(2, "011100")
m.set_selfweight("DL", 0, 0, -1)
m.add_nodal_load("LL", 2, fz=0)
m.add_beam_load("LL", 1, -w, "global_z")
m.add_combo("1.2DL+LL", [("DL", 1.2), ("LL", 1.0)])
rs = solve(m, ["DL", "LL", "1.2DL+LL"])
wsw = 7.85e-5 * rp.A
close(rs["DL"].reaction(1)[2], wsw * Lb / 2, msg="自重 反力 γAL/2")
close(rs["1.2DL+LL"].reaction(1)[2], 1.2 * wsw * Lb / 2 + w * Lb / 2, msg="組合せ 反力 1.2DL+LL")
d = member_diagrams(m, "1.2DL+LL", n=11, result=rs["1.2DL+LL"])[1]
close(d["My"][5], (1.2 * wsw + w) * Lb ** 2 / 8, msg="組合せ 中央 My")
print(f"追加分も含め 全 {ok} 項目 OK。")

# 10. トラスの横荷重（自重など）は単純支持として両端節点へ。モーメントを伝えない
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, Lb, 0, 0)
m.add_element(1, 1, 2, 1, 1, "TRUSS")
m.set_support(1, "111111"); m.set_support(2, "111111")
m.add_beam_load("P", 1, -P, "global_z", "POINT", a=a)
r = solve(m)["P"]
close(r.reaction(1)[2], P * b / Lb, msg="トラス 横集中 反力 Pb/L（単純支持）")
close(abs(r.reaction(1)[4]) + abs(r.reaction(2)[4]), 0.0, msg="トラス 横荷重で支点モーメント 0")
d = member_diagrams(m, "P")[1]
close(max(abs(v) for v in d["My"]), 0.0, msg="トラス 曲げ図なし")
print(f"トラス分も含め 全 {ok} 項目 OK。")
