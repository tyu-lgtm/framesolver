"""断面力・応力度を理論値で検算。実行: python -I tests/test_diagrams.py"""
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
# 矩形断面 100x300（せい z=300）の諸元
rp = sp.rectangle(100, 300)


def mk():
    m = Model(); m.add_material(1, E, nu)
    m.add_section(1, rp.A, rp.Iy, rp.Iz, rp.J, Zy=rp.Zy, Zz=rp.Zz)
    return m


# 1. 片持ち梁（X方向）、先端 fz=-P（局所 y=+Z）
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fz=-P)
d = member_diagrams(m, "P", n=11)[1]
close(abs(d["Mz"][0]), P * L, msg="片持ち 固定端 Mz=PL")
close(abs(d["Mz"][-1]), 0.0, msg="片持ち 先端 Mz=0")
close(max(abs(v) for v in d["Qy"]), P, msg="片持ち せん断 Qy=P")
# 応力度 σ=M/Z（固定端）
close(abs(d["sigma"][0]), P * L / rp.Zz, msg="片持ち 固定端 σ=PL/Z")

# 1b. 片持ち梁（X方向）、先端 fy=+P（局所 z 方向の曲げ My）
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fy=P)
d = member_diagrams(m, "P", n=11)[1]
close(abs(d["My"][0]), P * L, msg="片持ち 固定端 My=PL")
close(abs(d["My"][-1]), 0.0, msg="片持ち 先端 My=0")

# 2. 単純梁 + 等分布 w（2要素）
span, w = 6000.0, 2.0
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, span / 2, 0, 0); m.add_node(3, span, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.add_element(2, 2, 3, 1, 1, "BEAM")
m.set_support(1, "111101"); m.set_support(3, "011101")
m.add_beam_load("w", 1, -w, "global_z"); m.add_beam_load("w", 2, -w, "global_z")
d1 = member_diagrams(m, "w", n=11)
# 中央（要素1の j 端）モーメント = wL^2/8
close(abs(d1[1]["Mz"][-1]), w * span ** 2 / 8, msg="単純梁 中央 Mz=wL²/8")
# 支点近く（要素1の i 端）せん断 = wL/2
close(abs(d1[1]["Qy"][0]), w * span / 2, msg="単純梁 支点 Qy=wL/2")
# 中央のせん断 ≈ 0
close(abs(d1[1]["Qy"][-1]), 0.0, rel=1e-6, msg="単純梁 中央 Qy=0")
# 中央 応力度 σ = (wL²/8)/Z
close(abs(d1[1]["sigma"][-1]), (w * span ** 2 / 8) / rp.Zz, msg="単純梁 中央 σ=(wL²/8)/Z")

# 3. 軸力棒 N=P 一定、σ=P/A
m = mk()
m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
m.add_element(1, 1, 2, 1, 1, "BEAM"); m.set_support(1, "111111")
m.add_nodal_load("P", 2, fx=P)
d = member_diagrams(m, "P", n=5)[1]
close(d["N"][0], P, msg="軸力棒 N=P（引張+）")
close(abs(d["sigma"][0]), P / rp.A, msg="軸力棒 σ=P/A")

print(f"\n全 {ok} 項目 OK。矩形100x300: Zz={rp.Zz:.0f}, Zy={rp.Zy:.0f} mm³")
