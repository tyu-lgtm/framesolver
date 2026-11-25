"""モデルを組み立てて解き、変位・反力・部材端力を返す。"""
from __future__ import annotations

import numpy as np

from .core import (DOF, Model, transform_matrix, local_stiffness,
                   truss_stiffness, fixed_end_forces)


class Result:
    def __init__(self, lc, nodes_order, disp, reactions, member_forces):
        self.lc = lc
        self._order = nodes_order            # node_id のならび
        self.disp = disp                     # {node_id: np.array(6)}
        self.reactions = reactions           # {node_id: np.array(6)}（支点のみ）
        self.member_forces = member_forces   # {elem_id: (f_i(6), f_j(6)) 局所}

    def displacement(self, node_id):
        return self.disp[node_id]

    def reaction(self, node_id):
        return self.reactions.get(node_id)

    def member_force(self, elem_id):
        return self.member_forces[elem_id]


def _elem_stiffness_local(m: Model, e):
    mat = m.materials[e.mat]
    sec = m.sections[e.sec]
    p1, p2 = m.nodes[e.n1], m.nodes[e.n2]
    T, L = transform_matrix(p1, p2, e.angle)
    if e.type in ("TRUSS", "TENSTR", "COMPTR"):
        k = truss_stiffness(mat.E, sec.A, L)
    else:
        k = local_stiffness(mat.E, mat.G, sec.A, sec.Iy, sec.Iz, sec.J, L,
                            Asy=sec.Asy, Asz=sec.Asz)
    return k, T, L


def _apply_releases(k, e):
    """端部ピン（モーメント解放）を静縮約で反映。並進解放は未対応。"""
    rel = []
    for base, flags in ((0, e.release_i), (6, e.release_j)):
        if flags:
            rel += [base + i for i, f in enumerate(flags) if f]
    if not rel:
        return k
    keep = [i for i in range(12) if i not in rel]
    krr = k[np.ix_(rel, rel)]
    krk = k[np.ix_(rel, keep)]
    kkr = k[np.ix_(keep, rel)]
    kkk = k[np.ix_(keep, keep)]
    kcond = kkk - kkr @ np.linalg.solve(krr, krk)
    out = np.zeros((12, 12))
    out[np.ix_(keep, keep)] = kcond
    return out


def assemble_K(model: Model):
    """全体剛性 K（疎行列 CSR）と要素キャッシュ・節点並びを返す。"""
    from scipy import sparse
    order = sorted(model.nodes)
    index = {nid: i for i, nid in enumerate(order)}
    n = len(order) * DOF
    rows, cols, vals = [], [], []
    elem_cache = {}
    for e in model.elements.values():
        k, T, L = _elem_stiffness_local(model, e)
        k = _apply_releases(k, e)
        kg = T.T @ k @ T
        elem_cache[e.id] = (k, T, L, kg)
        d = [index[e.n1] * DOF + i for i in range(DOF)] + \
            [index[e.n2] * DOF + i for i in range(DOF)]
        for a in range(12):
            for b in range(12):
                rows.append(d[a]); cols.append(d[b]); vals.append(kg[a, b])
    K = sparse.csr_matrix((vals, (rows, cols)), shape=(n, n))
    return K, elem_cache, order, index, n


def fixed_mask(model: Model, order, index, n):
    fixed = np.zeros(n, bool)
    for nid, flags in model.supports.items():
        for i, f in enumerate(flags):
            if f:
                fixed[index[nid] * DOF + i] = True
    return fixed


def solve(model: Model, load_cases=None):
    from scipy.sparse.linalg import spsolve
    K, elem_cache, order, index, n = assemble_K(model)

    # 拘束 DOF
    fixed = fixed_mask(model, order, index, n)
    free = ~fixed
    if not free.any():
        raise ValueError("自由な自由度がありません")
    free_idx = np.where(free)[0]
    Kff = K[free_idx][:, free_idx].tocsc()

    results = {}
    for lc in (load_cases or model.load_cases()):
        F = np.zeros(n)
        fef_cache = {}
        # 節点荷重
        for (clc, nid), v in model.nodal_loads.items():
            if clc == lc:
                F[index[nid] * DOF: index[nid] * DOF + DOF] += v
        # 梁荷重 → 等価節点荷重（固定端力の符号反転）
        for bl in model.beam_loads:
            if bl.lc != lc:
                continue
            e = model.elements[bl.elem_id]
            _, T, L, _ = elem_cache[e.id]
            from .core import local_axes
            x, y, z, _ = local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
            fef = fixed_end_forces(bl, x, y, z, L)
            fef_cache[e.id] = fef_cache.get(e.id, np.zeros(12)) + fef
            feq_global = T.T @ fef
            d = [index[e.n1] * DOF + i for i in range(DOF)] + \
                [index[e.n2] * DOF + i for i in range(DOF)]
            F[d] -= feq_global
        # 自重
        if model.gravity is not None and model.gravity[0] == lc:
            _, gx, gy, gz = (model.gravity + (0,))[:4] if len(model.gravity) == 4 \
                else (model.gravity[0], *model.gravity[1])
            for e in model.elements.values():
                mat = model.materials[e.mat]
                sec = model.sections[e.sec]
                _, T, L, _ = elem_cache[e.id]
                w = mat.density * sec.A
                from .core import BeamLoad, local_axes
                x, y, z, _ = local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
                for comp, dirn in ((gx, "global_x"), (gy, "global_y"), (gz, "global_z")):
                    if comp:
                        bl = BeamLoad(lc, e.id, w * comp, dirn, "UNIFORM")
                        fef = fixed_end_forces(bl, x, y, z, L)
                        fef_cache[e.id] = fef_cache.get(e.id, np.zeros(12)) + fef
                        d = [index[e.n1] * DOF + i for i in range(DOF)] + \
                            [index[e.n2] * DOF + i for i in range(DOF)]
                        F[d] -= T.T @ fef

        # 解く（自由 DOF のみ、疎行列）
        u = np.zeros(n)
        u[free_idx] = spsolve(Kff, F[free_idx])

        # 反力
        R = K @ u - F
        disp = {nid: u[index[nid] * DOF: index[nid] * DOF + DOF] for nid in order}
        reactions = {nid: R[index[nid] * DOF: index[nid] * DOF + DOF]
                     for nid in order if any(model.supports.get(nid, [False] * 6))}

        # 部材端力（局所）
        mf = {}
        for e in model.elements.values():
            k, T, L, _ = elem_cache[e.id]
            d = [index[e.n1] * DOF + i for i in range(DOF)] + \
                [index[e.n2] * DOF + i for i in range(DOF)]
            f_local = k @ (T @ u[d]) + fef_cache.get(e.id, np.zeros(12))
            mf[e.id] = (f_local[:6], f_local[6:])
        results[lc] = Result(lc, order, disp, reactions, mf)

    return results
