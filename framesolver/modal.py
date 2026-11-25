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


G_ACC = 9806.65   # mm/s²（N・mm 系。質量は N·s²/mm = t）


def load_masses(model: Model):
    """荷重を質量に変換（Gen NX「荷重を質量に変換」）。{node: 質量}。
    指定した荷重ケースの鉛直（全体 Z）成分 ×係数 / g。自重は含めない（Gen NX と同じ）。
    梁荷重・床荷重は両端固定の端部反力として節点に配る。"""
    from .core import local_axes, fixed_end_forces
    from .solver import element_loads
    out = {}
    for lc, fac in model.load_mass.get("items", []):
        for (c, nid), v in model.nodal_loads.items():
            if c == lc:
                out[nid] = out.get(nid, 0.0) - v[2] * fac / G_ACC
        for eid, lst in element_loads(model, lc, include_selfweight=False).items():
            e = model.elements[eid]
            x, y, z, L = local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
            R = np.vstack([x, y, z])
            f = sum((fixed_end_forces(bl, x, y, z, L, pinned=True) for bl in lst), np.zeros(12))
            # 固定端力の符号は「部材に働く端力」なので、節点へ向かう荷重は -f
            fz_i, fz_j = -(R.T @ f[0:3])[2], -(R.T @ f[6:9])[2]
            out[e.n1] = out.get(e.n1, 0.0) - fz_i * fac / G_ACC
            out[e.n2] = out.get(e.n2, 0.0) - fz_j * fac / G_ACC
    return {k: abs(v) for k, v in out.items() if abs(v) > 0}


def lumped_mass(model: Model, order, index, n):
    """集中質量ベクトル（対角）。並進 DOF にのみ質量。"""
    m = np.zeros(n)
    if getattr(model, "selfweight_mass", True):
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
    if getattr(model, "load_mass", None) and model.load_mass.get("items"):
        dirs = model.load_mass.get("dirs", [True, True, False])
        for nid, mm in load_masses(model).items():
            base = index[nid] * DOF
            for d in range(3):
                if dirs[d]:
                    m[base + d] += mm
    return m


def modal(model: Model, num_modes=10):
    from scipy.linalg import eigh

    from scipy import sparse
    from .solver import System
    S = System(model)
    order, index, n = S.order, S.index, S.n
    mvec = lumped_mass(model, order, index, n)
    Mfull = sparse.diags(np.concatenate([mvec, np.zeros(S.nv)]))
    Mr = (S.T.T @ Mfull @ S.T).toarray()
    Kd = S.Kr.toarray()
    free = ~S.fixed_r
    # 自由 DOF を、質量あり(m) と 質量ゼロ(c) に分ける（剛床の代表点は従属節点の質量を持つ）
    rowmass = np.abs(Mr).sum(axis=1)
    mi = np.where(free & (rowmass > 0))[0]
    ci = np.where(free & (rowmass <= 0))[0]
    if len(mi) == 0:
        raise ValueError("質量のある自由 DOF がありません（質量を与えてください）")

    Kmm = Kd[np.ix_(mi, mi)]
    if len(ci):   # 質量ゼロ DOF を静縮約（Guyan）
        Kcc = Kd[np.ix_(ci, ci)]
        Kmc = Kd[np.ix_(mi, ci)]
        Kstar = Kmm - Kmc @ np.linalg.solve(Kcc, Kmc.T)
    else:
        Kstar = Kmm
    M = Mr[np.ix_(mi, mi)]

    k = min(num_modes, len(mi))
    w2, phi_m = eigh(Kstar, M, subset_by_index=[0, k - 1])
    w2 = np.clip(w2, 0, None)
    omega = np.sqrt(w2)
    with np.errstate(divide="ignore"):
        periods = np.where(omega > 0, 2 * np.pi / omega, np.inf)
    freqs = omega / (2 * np.pi)

    # 全 DOF のモード形を復元（質量ゼロ DOF は u_c = -Kcc^-1 Kcm u_m）→ 実節点へ u = T ur
    shapes_r = np.zeros((Kd.shape[0], k))
    shapes_r[mi, :] = phi_m
    if len(ci):
        Kcm = Kd[np.ix_(ci, mi)]
        shapes_r[ci, :] = -np.linalg.solve(Kcc, Kcm @ phi_m)
    shapes = np.asarray(S.T @ shapes_r)[:n, :]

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
