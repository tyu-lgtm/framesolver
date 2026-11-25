"""固有値解析（周期・振動数・刺激係数・有効質量比）。

質量は集中質量（lumped）。各要素の質量 ρ·A·L を両端節点の並進 DOF に半分ずつ。
節点質量（add_nodal_mass）も足す。回転 DOF の質量は 0。
質量ゼロの自由 DOF は静縮約（Guyan）で消してから一般固有値問題を解く。
"""
from __future__ import annotations

import numpy as np

from .core import DOF, Model, transform_matrix
from .solver import assemble_K, fixed_mask


class ModalResult:
    def __init__(self, periods, freqs, shapes, part_ratio, order, index):
        self.periods = periods          # 周期 T [s]（短い順でなく固有値昇順）
        self.frequencies = freqs        # 固有振動数 [Hz]
        self.shapes = shapes            # (n, nmode) 全 DOF のモード形
        self.participation_ratio = part_ratio  # {"X":[...], "Y":[...], "Z":[...]} 有効質量比
        self._order = order
        self._index = index

    def summary(self):
        out = []
        for i, T in enumerate(self.periods):
            out.append({
                "mode": i + 1, "T": T, "f": self.frequencies[i],
                "massX": self.participation_ratio["X"][i],
                "massY": self.participation_ratio["Y"][i],
                "massZ": self.participation_ratio["Z"][i],
            })
        return out


def lumped_mass(model: Model, order, index, n):
    """集中質量ベクトル（対角）。並進 DOF にのみ質量。"""
    m = np.zeros(n)
    for e in model.elements.values():
        mat = model.materials[e.mat]
        sec = model.sections[e.sec]
        p1, p2 = model.nodes[e.n1], model.nodes[e.n2]
        _, L = transform_matrix(p1, p2, e.angle)
        em = mat.density * sec.A * L
        for nid in (e.n1, e.n2):
            base = index[nid] * DOF
            m[base:base + 3] += em / 2.0
    for nid, mv in model.nodal_masses.items():
        base = index[nid] * DOF
        m[base:base + 3] += mv
    return m


def modal(model: Model, num_modes=10):
    from scipy.linalg import eigh

    K, _, order, index, n = assemble_K(model)
    Kd = K.toarray()
    mvec = lumped_mass(model, order, index, n)

    fixed = fixed_mask(model, order, index, n)
    free = ~fixed
    # 自由 DOF を、質量あり(m) と 質量ゼロ(c) に分ける
    has_mass = free & (mvec > 0)
    massless = free & (mvec <= 0)
    mi = np.where(has_mass)[0]
    ci = np.where(massless)[0]
    if len(mi) == 0:
        raise ValueError("質量のある自由 DOF がありません（質量を与えてください）")

    Kmm = Kd[np.ix_(mi, mi)]
    if len(ci):   # 質量ゼロ DOF を静縮約（Guyan）
        Kcc = Kd[np.ix_(ci, ci)]
        Kmc = Kd[np.ix_(mi, ci)]
        Kstar = Kmm - Kmc @ np.linalg.solve(Kcc, Kmc.T)
    else:
        Kstar = Kmm
    M = np.diag(mvec[mi])

    k = min(num_modes, len(mi))
    w2, phi_m = eigh(Kstar, M, subset_by_index=[0, k - 1])
    w2 = np.clip(w2, 0, None)
    omega = np.sqrt(w2)
    with np.errstate(divide="ignore"):
        periods = np.where(omega > 0, 2 * np.pi / omega, np.inf)
    freqs = omega / (2 * np.pi)

    # 全 DOF のモード形を復元（質量ゼロ DOF は u_c = -Kcc^-1 Kcm u_m）
    shapes = np.zeros((n, k))
    shapes[mi, :] = phi_m
    if len(ci):
        Kcm = Kd[np.ix_(ci, mi)]
        shapes[ci, :] = -np.linalg.solve(Kcc, Kcm @ phi_m)

    # 刺激係数・有効質量比（方向 X,Y,Z）
    total = {"X": 0.0, "Y": 0.0, "Z": 0.0}
    for nid in order:
        mv = mvec[index[nid] * DOF: index[nid] * DOF + 3]
        total["X"] += mv[0]; total["Y"] += mv[1]; total["Z"] += mv[2]
    ratios = {"X": [], "Y": [], "Z": []}
    Mfull_diag = mvec.copy()
    for j in range(k):
        phi = shapes[:, j]
        gen_m = float(phi @ (Mfull_diag * phi))        # 一般化質量
        for d, comp in enumerate(("X", "Y", "Z")):
            r = np.zeros(n)
            for nid in order:
                r[index[nid] * DOF + d] = 1.0
            Lpf = float(phi @ (Mfull_diag * r))         # 刺激
            eff = Lpf ** 2 / gen_m if gen_m > 0 else 0.0
            ratios[comp].append(eff / total[comp] if total[comp] > 0 else 0.0)
    return ModalResult(periods, freqs, shapes, ratios, order, index)
