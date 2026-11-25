"""せん断変形（Timoshenko 梁）を理論式で検算。実行: python -I tests/test_shear.py"""
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402

ok = 0


def close(a, b, rel=1e-4, msg=""):
    global ok
    if abs(a - b) > rel * max(1.0, abs(b)):
        raise AssertionError(f"{msg}: {a:.6g} ≠ {b:.6g}")
    ok += 1
    print(f"OK {msg}: {a:.6g}")


E, nu = 205000.0, 0.3
G = E / (2 * (1 + nu))
Iz = 1.0e8
A = 1.0e4
Asy = 5000.0
J = 2.0e8
L = 3000.0
P = 1000.0


def cantilever(asy):
    m = Model()
    m.add_node(1, 0, 0, 0); m.add_node(2, L, 0, 0)
    m.add_material(1, E, nu)
    m.add_section(1, A, Iz, Iz, J, Asy=asy, Asz=asy)
    m.add_element(1, 1, 2, 1, 1, "BEAM")
    m.set_support(1, "111111")
    m.add_nodal_load("P", 2, fz=-P)       # 梁は X 方向、荷重は局所 y(=global Z)
    return solve(m)["P"].displacement(2)[2]


# せん断なし（Asy=0）は Euler 値に一致
euler = P * L ** 3 / (3 * E * Iz)
close(abs(cantilever(0.0)), euler, msg="Asy=0 は Euler（せん断なし）")

# せん断あり: δ = PL^3/3EI + PL/(G As)
timo = euler + P * L / (G * Asy)
close(abs(cantilever(Asy)), timo, msg="Timoshenko 片持ち δ=PL³/3EI + PL/GAs")

# せん断変形はたわみを増やす
assert abs(cantilever(Asy)) > abs(cantilever(0.0)), "せん断でたわみ増加のはず"
ok += 1
print("OK せん断でたわみ増加")

print(f"\n全 {ok} 項目 OK。せん断項 PL/GAs = {P*L/(G*Asy):.5g} mm")
