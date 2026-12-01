"""剛域（梁要素の端部剛域設定・剛域の考慮）。MIDAS Gen NX と同じ扱い（2026-12-01 Gen NX で解いて確認、tests/test_offset.py）。

入力（Model）
  m.offsets[eid] = {"type": "ELEMENT", "i": [Ry, Rz], "j": [Ry, Rz]}   要素座標系。Ry: x-y 面（Mz）、Rz: x-z 面（My）の剛域長
                 = {"type": "GLOBAL",  "i": [dx, dy, dz], "j": [dx, dy, dz]}  全体座標系。節点から剛域端へのベクトル
  m.panel_zone = {"on": bool, "factor": ZF, "output": 1|2}   剛域の考慮（自動計算）。1=剛域端（パネル面）, 2=係数を掛けた位置

Gen NX の扱い（確認したこと）
  ELEMENT: 要素の軸・長さは節点間のまま。曲げ・せん断は面ごとに L - Ri - Rj の部分だけがたわむ（両端は剛な腕）。
           軸・ねじりは節点間の全長。荷重は全長に載り、剛域内の荷重は力とモーメントのまま節点へ伝わる。
           断面力は剛域端と正味長さの 1/4 点で出す。
  GLOBAL : 要素を「剛域端どうし」の間に作り直す（軸・長さ・剛性・荷重の範囲すべて）。節点と剛域端は剛体でつなぐ。
  剛域の考慮: 柱（全体 Z に平行な梁要素）は柱頭だけ RCy = BD·cos²θ/2, RCz = BD·sin²θ/2（BD: 取り付く梁のせい。
           マニュアルの式は /2 が無いが、Gen NX で解いて合わせると半分だった。
           θ: 梁と柱の局所 z 軸の角度、方向ごとに最大）。梁（X-Y 面内の梁要素）は両端 RB = Depth·cos²θ/2 + Width·sin²θ/2
           （柱の局所 z 方向の寸法・y 方向の寸法）。剛性は ZF·R。出力位置 1: 荷重・出力は R（パネル面）、2: ZF·R。
           剛域内の荷重はせん断力だけ節点へ（Gen NX のマニュアル。モーメント分は未確認）。端部が解放の端は考えない。
"""
from __future__ import annotations

import numpy as np

from .core import local_axes

EPS = 1e-9


def _vertical(m, e):
    p1, p2 = np.asarray(m.nodes[e.n1], float), np.asarray(m.nodes[e.n2], float)
    d = p2 - p1; L = np.linalg.norm(d)
    return L > 0 and abs(d[2]) / L > 1 - 1e-6


def _horizontal(m, e):
    p1, p2 = np.asarray(m.nodes[e.n1], float), np.asarray(m.nodes[e.n2], float)
    d = p2 - p1; L = np.linalg.norm(d)
    return L > 0 and abs(d[2]) / L < 1e-6


def _dims(m, sid):
    """断面の (局所 z 方向の寸法 = せい, 局所 y 方向の寸法 = 幅)。形が無ければ (0, 0)。"""
    sh = (getattr(m, "section_shapes", {}) or {}).get(sid)
    if not sh:
        return 0.0, 0.0
    s, d = sh[0].upper(), list(sh[1])
    if s in ("P", "SR") or len(d) < 2:
        return float(d[0]), float(d[0])
    return float(d[0]), float(d[1])


def _released_end(e, end):
    fl = e.release_i if end == 0 else e.release_j
    return bool(fl) and any(fl[3:6])


def panel_zones(m):
    """剛域の考慮: {eid: {"ay": (i, j), "az": (i, j)}}（係数を掛ける前の R）。"""
    out = {}
    beams = [e for e in m.elements.values() if e.type == "BEAM"]
    cols = [e for e in beams if _vertical(m, e)]
    girs = [e for e in beams if _horizontal(m, e)]
    at = {}
    for e in girs:
        at.setdefault(e.n1, []).append(e); at.setdefault(e.n2, []).append(e)
    colat = {}
    for c in cols:
        colat.setdefault(c.n1, []).append(c); colat.setdefault(c.n2, []).append(c)
    for c in cols:
        x, y, z, L = local_axes(m.nodes[c.n1], m.nodes[c.n2], c.angle)
        top = c.n2 if m.nodes[c.n2][2] > m.nodes[c.n1][2] else c.n1
        end = 1 if top == c.n2 else 0
        if _released_end(c, end):
            continue
        ry = rz = 0.0
        for g in at.get(top, []):
            other = g.n2 if g.n1 == top else g.n1
            d = np.subtract(m.nodes[other], m.nodes[top]); d = d / np.linalg.norm(d)
            BD = _dims(m, g.sec)[0]
            c2 = float(d @ z) ** 2
            rz = max(rz, BD * c2 / 2)        # RCy: 局所 y 軸まわり（x-z 面）。Gen NX で確かめると BD/2（マニュアルの式は BD）
            ry = max(ry, BD * (1 - c2) / 2)  # RCz: 局所 z 軸まわり（x-y 面）
        if ry or rz:
            ay, az = [0.0, 0.0], [0.0, 0.0]
            ay[end], az[end] = ry, rz
            out[c.id] = {"ay": tuple(ay), "az": tuple(az)}
    for g in girs:
        R = [0.0, 0.0]
        for end, nd in ((0, g.n1), (1, g.n2)):
            if _released_end(g, end):
                continue
            other = g.n2 if end == 0 else g.n1
            d = np.subtract(m.nodes[other], m.nodes[nd]); d = d / np.linalg.norm(d)
            for c in colat.get(nd, []):
                _, _, zc, _ = local_axes(m.nodes[c.n1], m.nodes[c.n2], c.angle)
                Dp, Wd = _dims(m, c.sec)
                c2 = float(d @ zc) ** 2
                R[end] = max(R[end], Dp * c2 / 2 + Wd * (1 - c2) / 2)
        if R[0] or R[1]:
            out[g.id] = {"ay": tuple(R), "az": tuple(R)}
    return out


class Off:
    """1 要素の剛域。s*: 剛性の腕、o*: 固定端力の範囲・剛域内荷重の範囲・断面力の出力位置（面ごと (i, j)）。"""

    def __init__(self, kind, sy=(0, 0), sz=(0, 0), oy=None, oz=None, shear_only=False, gi=None, gj=None):
        self.kind = kind                      # "local"（ELEMENT・剛域の考慮）/ "global"
        self.sy, self.sz = tuple(map(float, sy)), tuple(map(float, sz))
        self.oy = tuple(map(float, oy)) if oy is not None else self.sy
        self.oz = tuple(map(float, oz)) if oz is not None else self.sz
        self.shear_only = shear_only
        self.gi = np.zeros(3) if gi is None else np.asarray(gi, float)
        self.gj = np.zeros(3) if gj is None else np.asarray(gj, float)


def element_offsets(m):
    """{eid: Off}。直接入力（m.offsets）が剛域の考慮より優先。"""
    out = {}
    pz = getattr(m, "panel_zone", None) or {}
    if pz.get("on"):
        zf = float(pz.get("factor", 1.0)); outp = int(pz.get("output", 1))
        for eid, r in panel_zones(m).items():
            sy = tuple(zf * v for v in r["ay"]); sz = tuple(zf * v for v in r["az"])
            oy, oz = (r["ay"], r["az"]) if outp == 1 else (sy, sz)
            out[eid] = Off("local", sy, sz, oy, oz, shear_only=True)
    for eid, o in (getattr(m, "offsets", {}) or {}).items():
        e = m.elements.get(int(eid))
        if e is None or e.type != "BEAM":
            continue
        if str(o.get("type", "ELEMENT")).upper() == "GLOBAL":
            out[e.id] = Off("global", gi=o.get("i", [0, 0, 0]), gj=o.get("j", [0, 0, 0]))
        else:
            i, j = list(o.get("i", [0, 0])), list(o.get("j", [0, 0]))
            out[e.id] = Off("local", (i[0], j[0]), (i[1], j[1]))
    return out


# ---------------- 剛性・変換 ----------------
def stiffness_local(E, G, A, Iy, Iz, J, L, Ly, Lz, Asy=0.0, Asz=0.0):
    """軸・ねじりは L、x-y 面の曲げは Ly、x-z 面は Lz の長さで作った 12x12（剛域端の自由度）。"""
    from .core import local_stiffness
    k = local_stiffness(E, G, A, Iy, Iz, J, L, Asy, Asz)
    ky = local_stiffness(E, G, A, Iy, Iz, J, Ly, Asy, Asz)
    kz = local_stiffness(E, G, A, Iy, Iz, J, Lz, Asy, Asz)
    iy, iz = [1, 5, 7, 11], [2, 4, 8, 10]
    k[np.ix_(iy, iy)] = ky[np.ix_(iy, iy)]
    k[np.ix_(iz, iz)] = kz[np.ix_(iz, iz)]
    return k


def H_arms(ay, az):
    """節点の局所自由度 → 腕の先（x-y 面の腕 ay=(i, j)、x-z 面 az）の局所自由度（剛な腕）。"""
    H = np.eye(12)
    H[1, 5] = ay[0];  H[7, 11] = -ay[1]       # v' = v + a·θz（i）、v - b·θz（j）
    H[2, 4] = -az[0]; H[8, 10] = az[1]        # w' = w - a·θy（i）、w + b·θy（j）
    return H


def H_local(o: Off):
    """節点の局所自由度 → 剛域端（剛性の腕）の局所自由度。"""
    return H_arms(o.sy, o.sz)


def H_out(o: Off):
    """節点の局所自由度 → 出力位置（荷重を分ける面）の局所自由度。"""
    return H_arms(o.oy, o.oz)


def H_global(gi, gj):
    """節点の全体自由度 → 剛域端（節点 + g）の全体自由度。u' = u + θ × g。"""
    H = np.eye(12)
    for b, g in ((0, gi), (6, gj)):
        gx, gy, gz = g
        S = np.array([[0, gz, -gy], [-gz, 0, gx], [gy, -gx, 0]])    # θ × g = S θ
        H[b:b + 3, b + 3:b + 6] = S
    return H


# ---------------- 荷重 ----------------
def _herm(t, Lp, P):
    """長さ Lp の両端固定梁の位置 t に横荷重 P（y, z 成分）を置いたときの等価節点荷重（剛域端の自由度、12）。"""
    f = np.zeros(12)
    for comp, idx, sg in ((1, (1, 5, 7, 11), 1.0), (2, (2, 4, 8, 10), -1.0)):
        Lq, tq = Lp[comp], t[comp]
        if Lq <= EPS or P[comp] == 0:
            continue
        s = min(max(tq / Lq, 0.0), 1.0)
        N1 = 1 - 3 * s ** 2 + 2 * s ** 3; N2 = Lq * (s - 2 * s ** 2 + s ** 3)
        N3 = 3 * s ** 2 - 2 * s ** 3; N4 = Lq * (-s ** 2 + s ** 3)
        a, b, c, d = idx
        f[a] += P[comp] * N1; f[b] += sg * P[comp] * N2; f[c] += P[comp] * N3; f[d] += sg * P[comp] * N4
    return f


def fef_local(o: Off, loadpts, L):
    """局所の荷重点 [(位置 s, P(3))]（節点 i からの距離）→ (f_face, f_zone)。
    f_face: 出力位置（o）どうしの間を両端固定とした端力（クランプ反力、出力位置の自由度 12）。
            Gen NX は固定端力をこの長さで求め、腕 o で節点へ移す（剛性の腕 s とは別。剛域の考慮・出力位置=剛域端で確認）。
    f_zone: 剛域内（[0, o_i]・[L-o_j, L]）の荷重のクランプ反力（節点の局所 12）。
            直接入力: 力とモーメント（r×P）。剛域の考慮: せん断力だけ（Gen NX で確認）。"""
    f_face = np.zeros(12); f_zone = np.zeros(12)
    Ly, Lz = L - o.oy[0] - o.oy[1], L - o.oz[0] - o.oz[1]
    for s, P in loadpts:
        P = np.asarray(P, float)
        # 軸方向は全長で直線に分ける（軸剛性は全長）
        f_face[0] -= P[0] * (1 - s / L); f_face[6] -= P[0] * s / L
        for comp, (oi, oj) in ((1, o.oy), (2, o.oz)):
            if P[comp] == 0:
                continue
            q = np.zeros(3); q[comp] = P[comp]
            if s <= oi + EPS or s >= L - oj - EPS:            # 剛域（荷重を節点へ回す範囲）
                end = 0 if s <= oi + EPS else 1
                r = s if end == 0 else s - L
                b = 6 * end
                f_zone[b + comp] -= q[comp]
                if not o.shear_only:                          # モーメントも（r × P）
                    if comp == 1:
                        f_zone[b + 5] -= r * q[1]
                    else:
                        f_zone[b + 4] -= -r * q[2]
            else:
                f_face -= _herm(np.array([0.0, s - oi, s - oi]), (0.0, Ly, Lz), q)
    return f_face, f_zone
