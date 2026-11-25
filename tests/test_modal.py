"""固有値解析を理論値で検算。実行: python -I tests/test_modal.py"""
import math
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model  # noqa: E402
from framesolver.modal import modal  # noqa: E402

ok = 0


def close(a, b, rel=1e-3, msg=""):
    global ok
    if abs(a - b) > rel * max(1e-12, abs(b)):
        raise AssertionError(f"{msg}: {a:.6g} ≠ {b:.6g}（誤差 {abs(a-b)/abs(b)*100:.3f}%）")
    ok += 1
    print(f"OK {msg}: {a:.6g}")


E, nu = 205000.0, 0.3
A, I, J = 1.0e4, 1.0e8, 2.0e8
L = 3000.0

# 1. 片持ち柱 + 先端集中質量（柱の自重は無視）。横方向 SDOF: k=3EI/L^3, T=2π√(m/k)
m_tip = 1000.0   # 質量単位（kg 相当、単位は使う側で整合）
mdl = Model()
mdl.add_node(1, 0, 0, 0); mdl.add_node(2, 0, 0, L)
mdl.add_material(1, E, nu, density=0.0)   # 自重なし
mdl.add_section(1, A, I, I, J)
mdl.add_element(1, 1, 2, 1, 1, "BEAM")
mdl.set_support(1, "111111")
mdl.add_nodal_mass(2, m_tip)
res = modal(mdl, num_modes=6)
k_lat = 3 * E * I / L ** 3
T_sdof = 2 * math.pi * math.sqrt(m_tip / k_lat)
# 最小周期（最長）のモードが横 1 次。X と Y は対称で同じ。
close(res.periods[0], T_sdof, rel=2e-3, msg="片持ち柱+先端質量 1次周期 T=2π√(m/k)")
close(res.periods[1], T_sdof, rel=2e-3, msg="直交方向も同じ周期（対称）")

# 2. 軸方向 SDOF: 棒の先端質量、軸剛性 k=EA/L、T=2π√(m/k)
mdl = Model()
mdl.add_node(1, 0, 0, 0); mdl.add_node(2, L, 0, 0)
mdl.add_material(1, E, nu, density=0.0)
mdl.add_section(1, A, I, I, J)
mdl.add_element(1, 1, 2, 1, 1, "BEAM")
mdl.set_support(1, "111111")
# 先端は軸方向(x)だけ動けるよう他を拘束
mdl.set_support(2, "011111")
mdl.add_nodal_mass(2, m_tip)
res = modal(mdl, num_modes=1)
close(res.periods[0], 2 * math.pi * math.sqrt(m_tip / (E * A / L)),
      msg="軸 SDOF 周期 T=2π√(m/(EA/L))")

# 3. 2 質点せん断系（直列ばね）: 既知の固有円振動数
#    柱2本直列、各層剛性 k=3EI/L^3×... を避け、軸ばねで 2 質点モデルを作る
k = E * A / L            # 各段の軸ばね剛性
mm = 2000.0
mdl = Model()
for i in range(3):
    mdl.add_node(i + 1, i * L, 0, 0)
mdl.add_material(1, E, nu, density=0.0); mdl.add_section(1, A, I, I, J)
mdl.add_element(1, 1, 2, 1, 1, "BEAM"); mdl.add_element(2, 2, 3, 1, 1, "BEAM")
mdl.set_support(1, "111111")
mdl.set_support(2, "011111"); mdl.set_support(3, "011111")
mdl.add_nodal_mass(2, mm); mdl.add_nodal_mass(3, mm)
res = modal(mdl, num_modes=2)
# 2 質点等質量・等ばね直列の固有値: ω^2 = (k/m)(3∓√5)/2
import numpy as np  # noqa: E402
w2 = sorted([(k / mm) * (3 - math.sqrt(5)) / 2, (k / mm) * (3 + math.sqrt(5)) / 2])
omega = [math.sqrt(x) for x in w2]
T_theory = sorted([2 * math.pi / o for o in omega], reverse=True)
close(res.periods[0], T_theory[0], msg="2質点 1次周期")
close(res.periods[1], T_theory[1], msg="2質点 2次周期")
# 有効質量比の合計（X方向）≈ 1（全モードで 100%）
sumX = sum(res.participation_ratio["X"])
close(sumX, 1.0, rel=1e-6, msg="X方向 有効質量比の合計=100%")

print(f"\n全 {ok} 項目 OK。")
