"""モデルを組み立てて解き、変位・反力・部材端力を返す。"""
from __future__ import annotations

import numpy as np

from .core import (DOF, Model, transform_matrix, local_stiffness,
                   truss_stiffness, fixed_end_forces)


class Result:
    def __init__(self, lc, nodes_order, disp, reactions, member_forces, member_disp=None):
        self.lc = lc
        self._order = nodes_order            # node_id のならび
        self.disp = disp                     # {node_id: np.array(6)}
        self.reactions = reactions           # {node_id: np.array(6)}（支点のみ）
        self.member_forces = member_forces   # {elem_id: (f_i(6), f_j(6)) 局所}
        # {elem_id: 局所の部材端変位 12 成分}。ピン端は部材側の回転角（節点と異なる）
        self.member_disp = member_disp or {}

    def displacement(self, node_id):
        return self.disp[node_id]

    def reaction(self, node_id):
        return self.reactions.get(node_id)

    def member_force(self, elem_id):
        return self.member_forces[elem_id]

    @staticmethod
    def combine(name, parts):
        """[(Result, 係数)] の線形重ね合わせ。"""
        r0 = parts[0][0]
        disp = {n: sum(f * r.disp[n] for r, f in parts) for n in r0.disp}
        reac = {n: sum(f * r.reactions[n] for r, f in parts) for n in r0.reactions}
        mf = {e: (sum(f * r.member_forces[e][0] for r, f in parts),
                  sum(f * r.member_forces[e][1] for r, f in parts)) for e in r0.member_forces}
        md = {e: sum(f * r.member_disp[e] for r, f in parts) for e in r0.member_disp}
        return Result(name, r0._order, disp, reac, mf, md)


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


def _offset_stiffness(m: Model, e, o):
    """剛域付きの要素: (剛域端の局所剛性 k_raw, 節点の全体自由度 → 剛域端の局所自由度 B, 剛域端の部材長)。"""
    from .offsets import stiffness_local, H_local, H_global
    from .core import local_axes
    mat, sec = m.materials[e.mat], m.sections[e.sec]
    p1, p2 = np.asarray(m.nodes[e.n1], float), np.asarray(m.nodes[e.n2], float)
    if o.kind == "global":                     # 剛域端どうしの間に要素を作り直す
        q1, q2 = p1 + o.gi, p2 + o.gj
        T, L = transform_matrix(tuple(q1), tuple(q2), e.angle)
        k = local_stiffness(mat.E, mat.G, sec.A, sec.Iy, sec.Iz, sec.J, L, Asy=sec.Asy, Asz=sec.Asz)
        B = T @ H_global(o.gi, o.gj)
        m._offc[e.id] = {"o": o, "axes": local_axes(tuple(q1), tuple(q2), e.angle), "Tn": None, "L": L}
        return k, B, L
    T, L = transform_matrix(tuple(p1), tuple(p2), e.angle)
    Ly, Lz = L - o.sy[0] - o.sy[1], L - o.sz[0] - o.sz[1]
    if Ly <= 0 or Lz <= 0:
        raise ValueError(f"要素 {e.id}: 剛域の長さの合計が部材長 {L:.1f} 以上です")
    k = stiffness_local(mat.E, mat.G, sec.A, sec.Iy, sec.Iz, sec.J, L, Ly, Lz, Asy=sec.Asy, Asz=sec.Asz)
    m._offc[e.id] = {"o": o, "axes": local_axes(tuple(p1), tuple(p2), e.angle), "Tn": T, "L": L}
    return k, H_local(o) @ T, L


def load_points(loads, x, y, z, L, cuts=()):
    """梁荷重 → 局所の荷重点 [(s, P(3))]。分布は cuts（剛域の境界）で切って 4 点 Gauss。"""
    from .core import load_pieces, seg_gauss
    out = []
    for bl in loads:
        pts, segs = load_pieces(bl, x, y, z, L)
        out += [(a, np.asarray(P, float)) for a, P in pts]
        for s1, s2, q1, q2 in segs:
            edges = sorted({s1, s2} | {c for c in cuts if s1 < c < s2})
            for c1, c2 in zip(edges[:-1], edges[1:]):
                qa = q1 + (q2 - q1) * (c1 - s1) / (s2 - s1); qb = q1 + (q2 - q1) * (c2 - s1) / (s2 - s1)
                out += seg_gauss(c1, c2, qa, qb)
    return out


def offset_cuts(o, L):
    return [v for v in (o.sy[0], o.sz[0], o.oy[0], o.oz[0], L - o.sy[1], L - o.sz[1], L - o.oy[1], L - o.oz[1]) if 0 < v < L]


def _released(e):
    if e.type in ("TRUSS", "TENSTR", "COMPTR"):
        return []
    rel = []
    for base, flags in ((0, e.release_i), (6, e.release_j)):
        if flags:
            rel += [base + i for i, f in enumerate(flags) if f]
    return rel


def _end_springs(m, e, rel, L):
    """解放 DOF の端部ばね剛性。固定度 r（0=ピン、1=剛）から k = 3EI·r/((1-r)L) など。"""
    fx = getattr(e, "fixity", None)
    if not fx:
        return [0.0] * len(rel)
    mat, sec = m.materials[e.mat], m.sections[e.sec]
    base = {0: mat.E * sec.A, 1: 3 * mat.E * sec.Iz, 2: 3 * mat.E * sec.Iy,
            3: mat.G * sec.J, 4: 3 * mat.E * sec.Iy, 5: 3 * mat.E * sec.Iz}
    out = []
    for j in rel:
        r = fx[j] if j < len(fx) else 0.0
        r = min(max(r, 0.0), 0.999999)
        out.append(base[j % 6] * r / ((1 - r) * L) if r > 0 else 0.0)
    return out


def _ext_parts(m, e, k):
    """端部解放（ばね付き）を内部 DOF で表した拡大剛性の分割 (rel, Knn, Knr, Krr_inv, Krn)。"""
    rel = _released(e)
    if not rel:
        return None
    L = m._L_cache[e.id] if hasattr(m, "_L_cache") else None
    if L is None:
        import numpy as _np
        L = float(_np.linalg.norm(_np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
    nr = len(rel)
    mp = list(range(12))
    for t, j in enumerate(rel):
        mp[j] = 12 + t
    K = np.zeros((12 + nr, 12 + nr))
    K[np.ix_(mp, mp)] += k
    for t, (j, ks) in enumerate(zip(rel, _end_springs(m, e, rel, L))):
        if ks:
            K[j, j] += ks; K[12 + t, 12 + t] += ks
            K[j, 12 + t] -= ks; K[12 + t, j] -= ks
    Krr_inv = np.linalg.pinv(K[12:, 12:])
    return rel, K[:12, :12], K[:12, 12:], Krr_inv, K[12:, :12]


def _apply_releases(k, e, m=None):
    """端部解放（ピン・半剛接ばね）を静縮約した 12x12 剛性。"""
    parts = _ext_parts(m, e, k) if m is not None else None
    if parts is None:
        return k
    rel, Knn, Knr, Krr_inv, Krn = parts
    return Knn - Knr @ Krr_inv @ Krn


def _condense_fef(k, e, fef, m=None):
    """部材側の固定端力を節点側へ縮約（ピン端の固定端モーメントは相手端へ回る）。"""
    parts = _ext_parts(m, e, k) if m is not None else None
    if parts is None:
        return fef
    rel, Knn, Knr, Krr_inv, Krn = parts
    fn = fef.copy(); fn[rel] = 0.0
    return fn - Knr @ Krr_inv @ fef[rel]


def _full_local_disp(k, e, u_loc, fef, m=None):
    """部材側の端変位 12 成分（ピン・半剛接端は部材の回転角を復元）。"""
    parts = _ext_parts(m, e, k) if m is not None else None
    if parts is None:
        return u_loc
    rel, Knn, Knr, Krr_inv, Krn = parts
    u = u_loc.copy()
    u[rel] = -Krr_inv @ (Krn @ u_loc + fef[rel])
    return u


def assemble_K(model: Model):
    """全体剛性 K（疎行列 CSR）と要素キャッシュ・節点並びを返す。"""
    from scipy import sparse
    order = sorted(model.nodes)
    index = {nid: i for i, nid in enumerate(order)}
    n = len(order) * DOF
    rows, cols, vals = [], [], []
    elem_cache = {}
    from .offsets import element_offsets
    offs = element_offsets(model)
    model._offc = {}
    for e in model.elements.values():
        o = offs.get(e.id)
        if o is None:
            k_raw, T, L = _elem_stiffness_local(model, e)
            B = T
        else:
            k_raw, B, L = _offset_stiffness(model, e, o)
        k = _apply_releases(k_raw, e, model)
        kg = B.T @ k @ B
        elem_cache[e.id] = (k, B, L, kg, k_raw)
        d = [index[e.n1] * DOF + i for i in range(DOF)] + \
            [index[e.n2] * DOF + i for i in range(DOF)]
        for a in range(12):
            for b in range(12):
                rows.append(d[a]); cols.append(d[b]); vals.append(kg[a, b])
    for nid, kv in getattr(model, "springs", {}).items():   # 節点バネ支持（全体座標）
        if nid in index:
            for i in range(DOF):
                if kv[i]:
                    rows.append(index[nid] * DOF + i); cols.append(index[nid] * DOF + i); vals.append(float(kv[i]))
    K = sparse.csr_matrix((vals, (rows, cols)), shape=(n, n))
    return K, elem_cache, order, index, n


class System:
    """境界条件を入れた連立方程式（剛体連結・剛床・自動拘束を含む）。solve と modal で共用。"""

    def __init__(self, model: Model):
        from scipy import sparse
        from .constraints import build_mpc, transform
        if not model.elements:
            raise ValueError("要素がありません（材料・断面が読めず全要素が除外された可能性）")
        K, elem_cache, order, index, n = assemble_K(model)
        fixed = fixed_mask(model, order, index, n)
        rel, nv, info = build_mpc(model, order, index, n, fixed)
        ntot = n + nv
        if nv:
            K = sparse.block_diag([K, sparse.csr_matrix((nv, nv))]).tocsr()
        T, kept = transform(rel, ntot)
        Kr = (T.T @ K @ T).tocsr()
        fixed_full = np.concatenate([fixed, np.zeros(nv, bool)])
        fixed_r = fixed_full[kept].copy()
        # 剛性ゼロの自由度（どこにもつながらない）を自動拘束
        diag = np.abs(Kr.diagonal())
        dmax = diag.max() if len(diag) else 1.0
        zero = (~fixed_r) & (diag <= 1e-12 * max(dmax, 1e-300))
        auto_nodes = {}
        inv = {i: nid for nid, i in index.items()}
        for c in np.where(zero)[0]:
            d = kept[c]
            if d < n:
                auto_nodes.setdefault(inv[d // DOF], []).append("DX DY DZ RX RY RZ".split()[d % DOF])
        fixed_r |= zero
        self.model, self.K, self.elem_cache, self.order, self.index = model, K, elem_cache, order, index
        self.n, self.nv, self.ntot, self.T, self.kept, self.Kr = n, nv, ntot, T, kept, Kr
        self.fixed = fixed
        self.fixed_r = fixed_r
        self.free_r = np.where(~fixed_r)[0]
        self.info = dict(info, auto_fixed=auto_nodes)
        self._lu = None

    def lu(self):
        from scipy.sparse.linalg import splu
        if self._lu is None and len(self.free_r):
            Kff = self.Kr[self.free_r][:, self.free_r].tocsc()
            try:
                self._lu = splu(Kff)
            except RuntimeError:
                raise ValueError(self._singular_msg()) from None
        return self._lu

    def solve_u(self, F):
        """F: 実節点の荷重 (n)。戻り値 u (n)。"""
        Ff = np.concatenate([F, np.zeros(self.nv)])
        Fr = self.T.T @ Ff
        ur = np.zeros(self.Kr.shape[0])
        lu = self.lu()
        if lu is not None:
            ur[self.free_r] = lu.solve(Fr[self.free_r])
            # 不安定（機構）の検出: 残差が大きい、または変位が非現実的に大きい
            res = self.Kr[self.free_r][:, self.free_r] @ ur[self.free_r] - Fr[self.free_r]
            if not np.all(np.isfinite(ur)) or np.linalg.norm(res) > 1e-6 * max(np.linalg.norm(Fr), 1e-9) + 1e-9:
                raise ValueError(self._singular_msg())
        return (self.T @ ur)[:self.n]

    def _singular_msg(self):
        sr = self.info.get("support_released") or {}
        if sr:
            return ("剛性行列が特異です（不安定）。剛床の層にある支点 " + "、".join(map(str, list(sr)[:6]))
                    + (" ほか" if len(sr) > 6 else "") + " の DX・DY・RZ を Gen NX と同じく外したため、水平に止まっていません。"
                    "最下層（支点の層）の剛床を外してください")
        return "剛性行列が特異です（支点不足・不安定な部分があります）"


def fixed_mask(model: Model, order, index, n):
    fixed = np.zeros(n, bool)
    for nid, flags in model.supports.items():
        for i, f in enumerate(flags):
            if f:
                fixed[index[nid] * DOF + i] = True
    return fixed


def element_loads(model: Model, lc, include_selfweight=True):
    """荷重ケース lc の梁荷重（自重を含む）を {elem_id: [BeamLoad...]} で返す。"""
    from .core import BeamLoad
    out = {}
    for bl in model.beam_loads:
        if bl.lc == lc:
            out.setdefault(bl.elem_id, []).append(bl)
    if getattr(model, "floor_loads", None):
        from .floorload import floor_beam_loads
        for bl in floor_beam_loads(model).get(lc, []):
            out.setdefault(bl.elem_id, []).append(bl)
    if not include_selfweight:
        return out
    sw = model.selfweight.get(lc)
    if sw is None and model.gravity is not None and model.gravity[0] == lc:
        sw = tuple(model.gravity[1])
    if sw is not None:
        for e in model.elements.values():
            w = model.materials[e.mat].weight_density * model.sections[e.sec].A
            for comp, dirn in zip(sw, ("global_x", "global_y", "global_z")):
                if comp and w:
                    out.setdefault(e.id, []).append(BeamLoad(lc, e.id, w * comp, dirn, "UNIFORM"))
    return out


def solve(model: Model, load_cases=None):
    """静的解析。load_cases に組合せ名を入れると、構成する荷重ケースを解いて重ね合わせる。"""
    from .core import local_axes
    sysm = System(model)
    K, elem_cache, order, index, n = sysm.K, sysm.elem_cache, sysm.order, sysm.index, sysm.n
    springs = getattr(model, "springs", {})

    req = list(load_cases or (model.load_cases() + list(model.combos)))
    basic = []
    for name in req:
        lcs = model.combo_terms(name) if name in model.combos else {name: 1.0}
        for lc in lcs:
            if lc not in basic:
                basic.append(lc)

    axes = {e.id: local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
            for e in model.elements.values()}
    base_res = {}
    for lc in basic:
        F = np.zeros(n)
        fef_raw = {}
        fface = {}
        for (clc, nid), v in model.nodal_loads.items():
            if clc == lc:
                F[index[nid] * DOF: index[nid] * DOF + DOF] += v
        offc = getattr(model, "_offc", {})
        for eid, loads in element_loads(model, lc).items():
            if eid in offc:                                  # 剛域付き
                oc = offc[eid]; o = oc["o"]; x, y, z, L = oc["axes"]
                if o.kind == "global":
                    f = np.zeros(12)
                    for bl in loads:
                        f += fixed_end_forces(bl, x, y, z, L)
                    fef_raw[eid] = f
                    continue
                from .offsets import fef_local, H_out
                f_face, f_zone = fef_local(o, load_points(loads, x, y, z, L, offset_cuts(o, L)), L)
                fface[eid] = f_face
                e = model.elements[eid]
                d = [index[e.n1] * DOF + i for i in range(DOF)] + [index[e.n2] * DOF + i for i in range(DOF)]
                F[d] -= oc["Tn"].T @ (H_out(o).T @ f_face + f_zone)   # 面の固定端力は腕 o で、剛域内の荷重は直接節点へ
                continue
            x, y, z, L = axes[eid]
            f = np.zeros(12)
            truss = model.elements[eid].type in ("TRUSS", "TENSTR", "COMPTR")
            for bl in loads:
                f += fixed_end_forces(bl, x, y, z, L, pinned=truss)
            fef_raw[eid] = f
        fef_c = {}
        for eid, f in fef_raw.items():
            e = model.elements[eid]
            k, T, L, _, k_raw = elem_cache[eid]
            fc = _condense_fef(k_raw, e, f, model)
            fef_c[eid] = fc
            d = [index[e.n1] * DOF + i for i in range(DOF)] + \
                [index[e.n2] * DOF + i for i in range(DOF)]
            F[d] -= T.T @ fc

        u = sysm.solve_u(F)
        R = (K[:n, :n] @ u - F)
        disp = {nid: u[index[nid] * DOF: index[nid] * DOF + DOF] for nid in order}
        reactions = {}
        for nid in order:
            sup = list(sysm.fixed[index[nid] * DOF: index[nid] * DOF + DOF])   # 剛床で外れた支点は反力なし
            kv = springs.get(nid)
            if not any(sup) and kv is None:
                continue
            b = index[nid] * DOF
            r = np.where(sup, R[b:b + DOF], 0.0)
            if kv is not None:                     # バネ反力 = -k u（構造に働く力）
                r = r + np.where(sup, 0.0, -np.asarray(kv) * u[b:b + DOF])
            reactions[nid] = r
        mf, md = {}, {}
        for e in model.elements.values():
            k, T, L, _, k_raw = elem_cache[e.id]
            d = [index[e.n1] * DOF + i for i in range(DOF)] + \
                [index[e.n2] * DOF + i for i in range(DOF)]
            u_loc = T @ u[d]
            md[e.id] = _full_local_disp(k_raw, e, u_loc, fef_raw.get(e.id, np.zeros(12)), model)
            # 部材端力 = 部材側の剛性 × 部材側の端変位 + 固定端力（ばね端でも部材側の力）
            f_local = k_raw @ md[e.id] + fef_raw.get(e.id, np.zeros(12))
            oc = getattr(model, "_offc", {}).get(e.id)
            if oc is not None and oc["o"].kind == "local":    # 剛域付き: 出力位置（剛域端）の力 = 弾性分を移す + 面の固定端力
                from .offsets import H_out, H_local
                Ho, Hs = H_out(oc["o"]), H_local(oc["o"])
                f_local = np.linalg.solve(Ho.T, Hs.T @ (k_raw @ md[e.id])) + fface.get(e.id, np.zeros(12))
            mf[e.id] = (f_local[:6], f_local[6:])
        base_res[lc] = Result(lc, order, disp, reactions, mf, md)
        base_res[lc].info = sysm.info

    results = {}
    for name in req:
        if name in model.combos:
            parts = [(base_res[lc], f) for lc, f in model.combo_terms(name).items()]
            results[name] = Result.combine(name, parts)
            results[name].info = sysm.info
        else:
            results[name] = base_res[name]
    return results
