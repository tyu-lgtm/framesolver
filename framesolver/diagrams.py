"""断面力（N・Q・M）と応力度（σ・τ）を部材に沿って算定する。

符号規約（局所座標、i 端から距離 x）:
  N(x)  軸力（引張 +）
  Qy,Qz せん断（局所 y, z 方向）
  My,Mz 曲げモーメント（局所 y 軸・z 軸まわり）
  σ(x)  縁応力度の最大 = |N|/A + |My|/Zy + |Mz|/Zz
  τ(x)  平均せん断応力度 = √(Qy²+Qz²)/As（As 無しは A で近似）
いまは全長 UNIFORM の梁荷重まで（自重は未反映）。
"""
from __future__ import annotations

import numpy as np

from .core import local_axes, uniform_local_components
from .solver import solve


def member_diagrams(model, lc, n=11, result=None):
    res = solve(model, [lc])[lc] if result is None else result
    out = {}
    for e in model.elements.values():
        if e.id not in res.member_forces:
            continue
        fi, _ = res.member_forces[e.id]
        x, y, z, L = local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
        wl = np.zeros(3)
        for bl in model.beam_loads:
            if bl.lc == lc and bl.elem_id == e.id and bl.type.upper() == "UNIFORM":
                wl += uniform_local_components(bl, x, y, z)
        xs = np.linspace(0, L, n)
        N = -(fi[0] + wl[0] * xs)
        Qy = fi[1] + wl[1] * xs
        Qz = fi[2] + wl[2] * xs
        Tx = np.full_like(xs, fi[3])
        # dM/dx = Q と整合: M(x) = M(0) + ∫Q dx、M(0) は i 端モーメント
        Mz = -fi[5] + fi[1] * xs + 0.5 * wl[1] * xs ** 2
        My = -fi[4] - fi[2] * xs - 0.5 * wl[2] * xs ** 2   # 局所 z 面は符号反転
        sec = model.sections[e.sec]
        A = sec.A
        sig = np.abs(N) / A
        if sec.Zz:
            sig = sig + np.abs(Mz) / sec.Zz
        if sec.Zy:
            sig = sig + np.abs(My) / sec.Zy
        As = sec.Asy if sec.Asy else A
        tau = np.sqrt(Qy ** 2 + Qz ** 2) / As
        out[e.id] = {
            "x": xs.tolist(), "L": L,
            "N": N.tolist(), "Qy": Qy.tolist(), "Qz": Qz.tolist(),
            "Tx": Tx.tolist(), "My": My.tolist(), "Mz": Mz.tolist(),
            "sigma": sig.tolist(), "tau": tau.tolist(),
            "axisY": list(map(float, y)), "axisZ": list(map(float, z)),
            "has_stress": bool(sec.Zy or sec.Zz),
        }
    return out
