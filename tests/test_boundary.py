"""境界条件（節点バネ・剛体連結・剛床・自動拘束）、床荷重、荷重の質量変換の検算。単位 N, mm。
実行: python -I tests/test_boundary.py
"""
import math
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402
from framesolver.modal import modal, load_masses  # noqa: E402
from framesolver.floorload import floor_beam_loads  # noqa: E402

ok = 0


def close(a, b, rel=1e-6, msg="", absol=1e-9):
    global ok
    if abs(a - b) > max(rel * max(abs(a), abs(b)), absol):
        raise AssertionError(f"{msg}: 計算 {a:.8g} ≠ 理論 {b:.8g}")
    ok += 1
    print(f"OK {msg}: {a:.6g} ≈ {b:.6g}")


E, nu = 205000.0, 0.3
G = E / (2 * (1 + nu))
A, I, J = 1.0e4, 1.0e8, 2.0e8


def base(m):
    m.add_material(1, E, nu)
    m.add_section(1, A, I, I, J)


# ---- 1. 節点バネ支持: 単純梁の右端を鉛直バネに ----
L, P, k = 6000.0, 10000.0, 5000.0
m = Model(); base(m)
for i, x in enumerate([0, L / 2, L], start=1):
    m.add_node(i, x, 0, 0)
m.add_element(1, 1, 2, 1, 1); m.add_element(2, 2, 3, 1, 1)
m.set_support(1, "111100"); m.set_support(3, "010100")
m.add_spring(3, [0, 0, k, 0, 0, 0])
m.add_nodal_load("P", 2, fz=-P)
r = solve(m)["P"]
close(r.reaction(3)[2], P / 2, msg="バネ反力 = P/2")
close(r.displacement(3)[2], -P / 2 / k, msg="バネ変位 = -P/(2k)")
close(r.displacement(2)[2], -(P * L ** 3 / (48 * E * I) + P / (2 * k) / 2), msg="中央たわみ = PL³/48EI + 沈下/2")

# ---- 2. 剛体連結: 片持ち先端から高さ h の節点に水平力 = 先端に P と M=Ph ----
L, h, P = 3000.0, 500.0, 8000.0
m1 = Model(); base(m1)
m1.add_node(1, 0, 0, 0); m1.add_node(2, L, 0, 0); m1.add_node(3, L, 0, h)
m1.add_element(1, 1, 2, 1, 1); m1.set_support(1, "111111")
m1.add_rigid_link(2, [3], "111111")
m1.add_nodal_load("H", 3, fx=P)
r1 = solve(m1)["H"]
m2 = Model(); base(m2)
m2.add_node(1, 0, 0, 0); m2.add_node(2, L, 0, 0)
m2.add_element(1, 1, 2, 1, 1); m2.set_support(1, "111111")
m2.add_nodal_load("H", 2, fx=P, my=P * h)
r2 = solve(m2)["H"]
for i, nm in enumerate("DX DY DZ RX RY RZ".split()):
    close(r1.displacement(2)[i], r2.displacement(2)[i], msg=f"剛体連結 代表節点 {nm} = 等価荷重")
u2 = r2.displacement(2)
close(r1.displacement(3)[0], u2[0] + u2[4] * h, msg="従属節点 DX = DX_m + RY_m·h")
close(r1.displacement(3)[2], u2[2], msg="従属節点 DZ = DZ_m")
close(r1.reaction(1)[4], r2.reaction(1)[4], msg="固定端 MY 一致")
close(r1.displacement(2)[0], P * L / (E * A), msg="軸変形 PL/EA")

# ---- 3. 剛床: 4 本の片持ち柱を剛床でつなぐ。角に水平力 → 並進 + ねじれ ----
H, a, P = 3500.0, 6000.0, 20000.0
m = Model(); base(m)
corners = [(0, 0), (a, 0), (a, a), (0, a)]
for i, (x, y) in enumerate(corners, start=1):
    m.add_node(i, x, y, 0); m.add_node(10 + i, x, y, H)
    m.add_element(i, i, 10 + i, 1, 1); m.set_support(i, "111111")
m.add_story("1F", 0.0, rigid=False); m.add_story("2F", H, rigid=True)
m.add_nodal_load("EX", 11, fx=P)
r = solve(m)["EX"]
kc = 3 * E * I / H ** 3
Kt = 4 * kc * a ** 2 / 2 + 4 * G * J / H
T = P * a / 2                       # 角 (0,0) に +X → 図心 (a/2, a/2) まわり +Mz
th = T / Kt
close(r.displacement(11)[5], th, msg="剛床 ねじれ角 θ = T/Kθ")
close(r.displacement(11)[0], P / (4 * kc) + a / 2 * th, msg="剛床 載荷点 DX = P/4k + a/2·θ")
close(r.displacement(13)[0], P / (4 * kc) - a / 2 * th, msg="剛床 対角 DX = P/4k - a/2·θ")
close(sum(r.reaction(i)[0] for i in range(1, 5)), -P, msg="反力合計 FX = -P")
info = r.info["diaphragms"][0]
close(info["nodes"], 4, msg="剛床の節点数")

# 剛床の固有値: 柱の質量なし、各角に質量 mm（X,Y）→ 並進の周期 T=2π√(Σm/Σk)
mm = 2.0
m.selfweight_mass = False
for i in range(11, 15):
    m.add_nodal_mass(i, mm, mm, 0.0)
mr = modal(m, num_modes=3)
Tth = 2 * math.pi * math.sqrt(4 * mm / (4 * kc))
close(max(mr.periods), Tth, msg="剛床 並進周期 2π√(Σm/Σk)")
close(sum(mr.participation_ratio["X"]), 1.0, rel=1e-6, msg="有効質量比 X 合計 100%")

# ---- 4. 自動拘束: トラスだけの節点（回転・面外が剛性ゼロ）----
m = Model(); base(m)
s, hh, P = 4000.0, 3000.0, 10000.0
m.add_node(1, 0, 0, 0); m.add_node(2, 2 * s, 0, 0); m.add_node(3, s, 0, hh)
m.add_element(1, 1, 3, 1, 1, "TRUSS"); m.add_element(2, 2, 3, 1, 1, "TRUSS")
m.set_support(1, "111000"); m.set_support(2, "111000")
m.add_nodal_load("P", 3, fz=-P)
r = solve(m)["P"]
Lb = math.hypot(s, hh)
close(r.member_force(1)[1][0], -P / (2 * hh / Lb), msg="2 部材トラス 軸力 = -P/(2 sinα)")
close(len(r.info["auto_fixed"]), 3, msg="自動拘束した節点の数")

# ---- 5. 床荷重 ----
def floor_frame(xs, ys, inner_x=None):
    m = Model(); base(m)
    nid = {}
    k = 1
    for x in xs:
        for y in ys:
            m.add_node(k, x, y, 0); m.set_support(k, "111000"); nid[(x, y)] = k; k += 1
    e = 1
    for x in xs:
        for y1, y2 in zip(ys[:-1], ys[1:]):
            m.add_element(e, nid[(x, y1)], nid[(x, y2)], 1, 1); e += 1
    for y in ys:
        for x1, x2 in zip(xs[:-1], xs[1:]):
            m.add_element(e, nid[(x1, y)], nid[(x2, y)], 1, 1); e += 1
    return m, nid


def beam_total(m, lc):
    tot = {}
    for bl in floor_beam_loads(m).get(lc, []):
        tot[bl.elem_id] = tot.get(bl.elem_id, 0.0) + (bl.w + bl.w2) / 2 * (bl.b - bl.a)
    return tot


q = -0.005                           # 5 kN/m²（重力方向 = -GZ）
# 5a. 正方形 2 方向 → 各辺 三角形 qa²/4
a = 6000.0
m, nid = floor_frame([0, a], [0, a])
m.add_floor_type("事務室", [("DL", q)])
m.add_floor_load("事務室", [nid[(0, 0)], nid[(a, 0)], nid[(a, a)], nid[(0, a)]], dist=2)
tot = beam_total(m, "DL")
for eid, v in tot.items():
    close(v, q * a * a / 4, msg=f"正方形 2方向 要素{eid} = qa²/4")
r = solve(m)["DL"]
close(sum(v[2] for v in r.reactions.values()), -q * a * a, msg="正方形 反力合計 = q·面積")
# 5b. 長方形 6x4 2 方向 → 長辺 台形 b(2a-b)/4、短辺 三角形 b²/4
a, b = 6000.0, 4000.0
m, nid = floor_frame([0, a], [0, b])
m.add_floor_type("F", [("DL", q)])
m.add_floor_load("F", [nid[(0, 0)], nid[(a, 0)], nid[(a, b)], nid[(0, b)]], dist=2)
tot = beam_total(m, "DL")
el = {e.id: e for e in m.elements.values()}
for eid, v in tot.items():
    e = el[eid]; Le = np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1]))
    th = q * (b * (2 * a - b) / 4 if Le > 5000 else b * b / 4)
    close(v, th, msg=f"長方形 2方向 要素{eid}（L={Le:.0f}）")
# 5c. 1 方向（A1=0: 1→2 の方向に渡す）→ x 方向の両端の梁に q·a·b/2
m, nid = floor_frame([0, a], [0, b])
m.add_floor_type("F", [("DL", q)])
m.add_floor_load("F", [nid[(0, 0)], nid[(a, 0)], nid[(a, b)], nid[(0, b)]], dist=1, angle=0)
tot = beam_total(m, "DL")
for eid, v in tot.items():
    e = el[eid]; Le = np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1]))
    close(v, q * a * b / 2 if Le < 5000 else 0.0, msg=f"1方向 要素{eid}（L={Le:.0f}）", absol=1e-6)
# 5d. 内部の梁で 2 区画（6x6 を x=3000 で分割）→ 合計は q·面積、中央の梁は台形 2 枚
a = 6000.0
m, nid = floor_frame([0, a / 2, a], [0, a])
m.add_floor_type("F", [("DL", q)])
m.add_floor_load("F", [nid[(0, 0)], nid[(a, 0)], nid[(a, a)], nid[(0, a)]], dist=2)
tot = beam_total(m, "DL")
close(sum(tot.values()), q * a * a, msg="内部梁あり 合計 = q·面積")
mid = [e.id for e in m.elements.values() if m.nodes[e.n1][0] == a / 2 and m.nodes[e.n2][0] == a / 2][0]
bb = a / 2
close(tot[mid], 2 * q * bb * (2 * a - bb) / 4, msg="内部の梁 = 台形 2 枚")
# 5e. 三角形 → 合計 = q·面積
m = Model(); base(m)
for i, (x, y) in enumerate([(0, 0), (6000, 0), (1000, 4000)], start=1):
    m.add_node(i, x, y, 0); m.set_support(i, "111000")
m.add_element(1, 1, 2, 1, 1); m.add_element(2, 2, 3, 1, 1); m.add_element(3, 3, 1, 1, 1)
m.add_floor_type("F", [("DL", q)]); m.add_floor_load("F", [1, 2, 3])
close(sum(beam_total(m, "DL").values()), q * 6000 * 4000 / 2, msg="三角形 合計 = q·面積")

# ---- 6. 荷重を質量に変換 ----
m = Model(); base(m)
m.add_node(1, 0, 0, 0); m.add_node(2, 0, 0, 3000)
m.add_element(1, 1, 2, 1, 1); m.set_support(1, "111111")
m.add_nodal_load("DL", 2, fz=-9806.65 * 3)
m.load_mass = {"items": [("DL", 1.0)], "dirs": [True, True, False]}
close(load_masses(m)[2], 3.0, msg="節点荷重 3t 相当 → 質量 3")
m2, nid = floor_frame([0, 6000], [0, 6000])
m2.add_floor_type("F", [("DL", -0.0098066)]); m2.add_floor_load("F", [1, 3, 4, 2])
m2.load_mass = {"items": [("DL", 1.0)], "dirs": [True, True, False]}
close(sum(load_masses(m2).values()), 0.0098066 * 36e6 / 9806.65, rel=1e-9, msg="床荷重 → 質量合計 = q·面積/g")

print(f"\n全 {ok} 項目 OK。")
