"""断面力（N・Q・M）と応力度（σ・τ）、部材途中の変形を算定する。

局所座標は MIDAS Gen NX と同じ（core.local_axes）。水平梁なら x=材軸、z=上、y=水平。

断面力の符号規約（i 端から距離 x の断面、i 端側の部分に働く内力）:
  N   軸力。引張 +
  My  局所 y 軸まわりの曲げ。+ で局所 -z 側が引張（水平梁の鉛直荷重では下端引張=正）
  Mz  局所 z 軸まわりの曲げ。+ で局所 -y 側が引張
  Qz・Qy せん断。MIDAS Gen NX と同符号（Qz = -dMy/dx。単純梁の左支点で Qz=-wL/2）
  T   ねじり
  σ   縁応力度の最大 = |N|/A + |My|/Zy + |Mz|/Zz
  τ   平均せん断応力度 = √(Qy²+Qz²)/As（As 無しは A で近似）
応力図は M を引張側に描く（日本の慣用）。

部材途中の変形 = 部材端の変位・回転（ピン端は部材側の回転角）による 3 次補間
              + 部材荷重による両端固定梁のたわみ（グリーン関数）。オイラー梁として厳密。
集中荷重の位置ではせん断が跳ぶので、その位置を 2 回（直前・直後）出力する。
"""
from __future__ import annotations

import numpy as np

from .core import local_axes
from .solver import solve


def _hermite(xs, L):
    s = xs / L
    N1 = 1 - 3 * s ** 2 + 2 * s ** 3
    N2 = L * (s - 2 * s ** 2 + s ** 3)
    N3 = 3 * s ** 2 - 2 * s ** 3
    N4 = L * (-s ** 2 + s ** 3)
    return N1, N2, N3, N4


def _green_ff(x, a, L):
    """両端固定梁: 位置 a の単位荷重による位置 x のたわみ × EI。"""
    b = L - a
    if x <= a:
        return b * b * x * x * (3 * a * L - (3 * a + b) * x) / (6 * L ** 3)
    xx = L - x
    return a * a * xx * xx * (3 * b * L - (3 * b + a) * xx) / (6 * L ** 3)


def member_diagrams(model, lc, n=11, result=None):
    from .solver import element_loads
    from .core import load_pieces, seg_gauss
    res = solve(model, [lc])[lc] if result is None else result
    terms = model.combo_terms(lc) if lc in model.combos else {lc: 1.0}
    loads = {}
    for blc, fac in terms.items():
        for eid, lst in element_loads(model, blc).items():
            loads.setdefault(eid, []).extend((bl, fac) for bl in lst)
    out = {}
    Emax = max((mt.E for mt in model.materials.values()), default=1.0)
    offc = getattr(model, "_offc", {}) or {}
    for e in model.elements.values():
        if e.id not in res.member_forces:
            continue
        if e.id in offc and offc[e.id]["o"].kind == "local":
            out[e.id] = _offset_diagram(model, e, res, offc[e.id], [(bl, fac) for bl, fac in loads.get(e.id, [])], n)
            continue
        truss = e.type in ("TRUSS", "TENSTR", "COMPTR")
        # ダミー材（E が最大の 1/1000 未満）: 部材途中の変形は意味を持たないので直線で表す
        dummy = model.materials[e.mat].E < 1e-3 * Emax
        fi, _ = res.member_forces[e.id]
        x, y, z, L = local_axes(model.nodes[e.n1], model.nodes[e.n2], e.angle)
        x0g = 0.0
        if e.id in offc:                         # 全体座標系の剛域: 剛域端どうしの間の要素
            x, y, z, L = offc[e.id]["axes"]; x0g = float(np.dot(offc[e.id]["o"].gi, x))
        pts, segs = [], []
        for bl, fac in loads.get(e.id, []):
            p_, s_ = load_pieces(bl, x, y, z, L)
            pts += [(a, P * fac) for a, P in p_]
            segs += [(s1, s2, q1 * fac, q2 * fac) for s1, s2, q1, q2 in s_]
        # 出力位置: 等分割＋分布荷重の端＋集中荷重位置（直前 -1・直後 +1 の 2 回）
        base = set(round(v, 9) for v in np.linspace(0, L, n))
        for s1, s2, _, _ in segs:
            base |= {round(s1, 9), round(s2, 9)}
        pa = {round(a, 9) for a, _ in pts if 0 < a < L}
        st = sorted([(v, +1) for v in base | pa] + [(a, -1) for a in pa])
        xs = np.array([v for v, _ in st]); side = [sd for _, sd in st]

        F = np.zeros((len(xs), 3)); Mload = np.zeros((len(xs), 3))  # 区間 [0,x] の荷重の合力と x まわりの腕×力
        for k, xv in enumerate(xs):
            for a, P in pts:
                if a < xv - 1e-9 or (abs(a - xv) <= 1e-9 and side[k] > 0 and xv > 0):
                    F[k] += P; Mload[k] += P * (xv - a)
            for s1, s2, q1, q2 in segs:
                t2 = min(xv, s2)
                if t2 <= s1:
                    continue
                # [s1, t2] の部分を Gauss で積分（線形分布）
                qa = q1; qb = q1 + (q2 - q1) * (t2 - s1) / (s2 - s1)
                for xi, dP in seg_gauss(s1, t2, qa, qb):
                    F[k] += dP; Mload[k] += dP * (xv - xi)
        N = -(fi[0] + F[:, 0])
        # せん断は Gen NX と同符号にする（内力 dM/dx の逆符号）
        Qy = -(fi[1] + F[:, 1])
        Qz = -(fi[2] + F[:, 2])
        T = np.full_like(xs, -fi[3])
        Mz = -fi[5] + fi[1] * xs + Mload[:, 1]
        My = fi[4] + fi[2] * xs + Mload[:, 2]
        sec = model.sections[e.sec]
        A = sec.A
        sig = np.abs(N) / A
        if sec.Zz:
            sig = sig + np.abs(Mz) / sec.Zz
        if sec.Zy:
            sig = sig + np.abs(My) / sec.Zy
        As = sec.Asy if sec.Asy else A
        tau = np.sqrt(Qy ** 2 + Qz ** 2) / As

        # 部材途中の変形（全体座標の並進）
        R = np.vstack([x, y, z])
        if e.id in res.member_disp:
            ul = np.asarray(res.member_disp[e.id], float)
        else:
            di, dj = np.asarray(res.disp[e.n1], float), np.asarray(res.disp[e.n2], float)
            ul = np.concatenate([R @ di[:3], R @ di[3:], R @ dj[:3], R @ dj[3:]])
        ui, ri, uj, rj = ul[0:3], ul[3:6], ul[6:9], ul[9:12]
        N1, N2, N3, N4 = _hermite(xs, L)
        s = xs / L
        u = ui[0] * (1 - s) + uj[0] * s
        if truss or dummy:       # 端の並進を直線で結ぶ
            v = ui[1] * (1 - s) + uj[1] * s
            w = ui[2] * (1 - s) + uj[2] * s
        else:
            v = N1 * ui[1] + N2 * ri[2] + N3 * uj[1] + N4 * rj[2]          # dv/dx = θz
            w = N1 * ui[2] - N2 * ri[1] + N3 * uj[2] - N4 * rj[1]          # dw/dx = -θy
        if truss:                # トラスは軸力のみ（横荷重は両端節点へ単純支持で伝達済み）
            Qy = Qy * 0; Qz = Qz * 0; My = My * 0; Mz = Mz * 0; T = T * 0
            sig = np.abs(N) / A
            tau = tau * 0
        if e.type == "BEAM" and not dummy and (pts or segs):
            E = model.materials[e.mat].E
            loadpts = list(pts)
            for s1, s2, q1, q2 in segs:      # 分布は細かく分けて積分
                edges = np.linspace(s1, s2, 9)
                for c1, c2 in zip(edges[:-1], edges[1:]):
                    qa = q1 + (q2 - q1) * (c1 - s1) / (s2 - s1)
                    qb = q1 + (q2 - q1) * (c2 - s1) / (s2 - s1)
                    loadpts += seg_gauss(c1, c2, qa, qb)
            for k, xv in enumerate(xs):
                gy = gz = 0.0
                for a, P in loadpts:
                    g = _green_ff(xv, a, L)
                    gy += P[1] * g; gz += P[2] * g
                if sec.Iz:
                    v[k] += gy / (E * sec.Iz)
                if sec.Iy:
                    w[k] += gz / (E * sec.Iy)
        defo = np.outer(u, x) + np.outer(v, y) + np.outer(w, z)

        out[e.id] = {
            "x": (xs + x0g).tolist(), "L": L, "xr": [x0g, x0g + L],
            "N": N.tolist(), "Qy": Qy.tolist(), "Qz": Qz.tolist(),
            "T": T.tolist(), "My": My.tolist(), "Mz": Mz.tolist(),
            "sigma": sig.tolist(), "tau": tau.tolist(),
            "defo": defo.tolist(),
            "axisY": list(map(float, y)), "axisZ": list(map(float, z)),
            "has_stress": bool(sec.Zy or sec.Zz),
            "truss": truss, "dummy": bool(dummy),
        }
    return out


def _offset_diagram(model, e, res, oc, loads, n):
    """剛域付き（要素座標系・剛域の考慮）の断面力。出力は剛域端（o）から反対の剛域端まで（Gen NX と同じ位置）。
    x は節点 i からの距離。曲げ・せん断は面ごとに出力位置から、軸・ねじりは節点から。"""
    from .core import load_pieces, seg_gauss
    o = oc["o"]; x, y, z, L = oc["axes"]
    fi, _ = res.member_forces[e.id]
    pts, segs = [], []
    for bl, fac in loads:
        p_, s_ = load_pieces(bl, x, y, z, L)
        pts += [(a, P * fac) for a, P in p_]
        segs += [(s1, s2, q1 * fac, q2 * fac) for s1, s2, q1, q2 in s_]

    def acc(lo, hi, xv, comp):
        """区間 (lo, hi) の荷重のうち xv より手前の分: (合力, xv まわりのモーメント)。分布は厳密に積分。"""
        Fq = Mq = 0.0
        for a, P in pts:
            if lo < a < min(xv, hi):
                Fq += P[comp]; Mq += P[comp] * (xv - a)
        for s1, s2, q1, q2 in segs:
            t1, t2 = max(s1, lo), min(s2, hi, xv)
            if t2 <= t1:
                continue
            qa = q1 + (q2 - q1) * (t1 - s1) / (s2 - s1); qb = q1 + (q2 - q1) * (t2 - s1) / (s2 - s1)
            for xi, dP in seg_gauss(t1, t2, qa, qb):
                Fq += dP[comp]; Mq += dP[comp] * (xv - xi)
        return Fq, Mq

    def at(xv):
        """位置 xv の (N, Qy, Qz, My, Mz)。"""
        n_ = -(fi[0] + acc(-1.0, L + 1.0, xv, 0)[0])
        Fq, Mq = acc(o.oy[0], L - o.oy[1], xv, 1)
        qy = -(fi[1] + Fq); mz = -fi[5] + fi[1] * (xv - o.oy[0]) + Mq
        Fq, Mq = acc(o.oz[0], L - o.oz[1], xv, 2)
        qz = -(fi[2] + Fq); my = fi[4] + fi[2] * (xv - o.oz[0]) + Mq
        return n_, qy, qz, my, mz

    # Gen NX の結果表の位置（I・1/4・2/4・3/4・J）は成分ごとに、その面の剛域端から（x-y 面: Qy・Mz、x-z 面: Qz・My）
    yr, zr = (o.oy[0], L - o.oy[1]), (o.oz[0], L - o.oz[1])
    rows = {}
    for nm, f in (("I", 0), ("1/4", .25), ("2/4", .5), ("3/4", .75), ("J", 1)):
        xy, xz = yr[0] + f * (yr[1] - yr[0]), zr[0] + f * (zr[1] - zr[0])
        ny, qy, _, _, mz = at(xy); nz, _, qz, my, _ = at(xz)
        rows[nm] = [nz, qy, qz, -fi[3], my, mz]
    a0, a1 = max(yr[0], zr[0]), min(yr[1], zr[1])      # 図は両方の面の剛域端の内側だけ（Gen NX と同じく剛域内は描かない）
    xs = np.unique(np.round(np.concatenate([np.linspace(a0, a1, n), np.linspace(*yr, 5), np.linspace(*zr, 5)]
                                           + [[a] for a, _ in pts if a0 < a < a1]), 9))
    N = np.zeros(len(xs)); Qy = np.zeros(len(xs)); Qz = np.zeros(len(xs)); My = np.zeros(len(xs)); Mz = np.zeros(len(xs))
    for k, xv in enumerate(xs):
        N[k], Qy[k], Qz[k], My[k], Mz[k] = at(xv)
    T = np.full_like(xs, -fi[3])
    sec = model.sections[e.sec]
    sig = np.abs(N) / sec.A + (np.abs(Mz) / sec.Zz if sec.Zz else 0) + (np.abs(My) / sec.Zy if sec.Zy else 0)
    tau = np.sqrt(Qy ** 2 + Qz ** 2) / (sec.Asy if sec.Asy else sec.A)
    # 変形（表示用）: 節点の変位から 3 次補間（剛域の中の形は近似）
    R = np.vstack([x, y, z])
    di, dj = np.asarray(res.disp[e.n1], float), np.asarray(res.disp[e.n2], float)
    ui, ri, uj, rj = R @ di[:3], R @ di[3:], R @ dj[:3], R @ dj[3:]
    N1, N2, N3, N4 = _hermite(xs, L); s = xs / L
    u = ui[0] * (1 - s) + uj[0] * s
    v = N1 * ui[1] + N2 * ri[2] + N3 * uj[1] + N4 * rj[2]
    w = N1 * ui[2] - N2 * ri[1] + N3 * uj[2] - N4 * rj[1]
    defo = np.outer(u, x) + np.outer(v, y) + np.outer(w, z)
    return {"x": xs.tolist(), "L": L, "xr": [float(zr[0]), float(zr[1])], "xry": [float(yr[0]), float(yr[1])],
            "rows": {k: list(map(float, v)) for k, v in rows.items()},
            "N": N.tolist(), "Qy": Qy.tolist(), "Qz": Qz.tolist(), "T": T.tolist(), "My": My.tolist(), "Mz": Mz.tolist(),
            "sigma": sig.tolist(), "tau": tau.tolist(), "defo": defo.tolist(),
            "axisY": list(map(float, y)), "axisZ": list(map(float, z)), "has_stress": bool(sec.Zy or sec.Zz),
            "truss": False, "dummy": False}
