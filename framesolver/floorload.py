"""床荷重（MIDAS Gen NX の「床荷重タイプの設定」「床荷重の指定」）を梁荷重に分配する。

- 載荷領域: 角の節点を順に指定した平面多角形。床座標系は 1→2 番目の節点が x、
  指定順の右ねじが z（Gen NX と同じ）。
- 領域内の梁（内部要素）で小区画に分け、小区画ごとに周囲の梁へ分配する。
  「載荷領域内の内部要素は含まない」なら領域全体を 1 区画とする。
- 2 方向分布:
    三角形 … 角の二等分線（内心）で分ける（亀甲分割と同じ考え方）
    長方形 … 45°線で分ける（長辺は台形、短辺は三角形）
    その他 … 図心を頂点とする三角形の面積で分ける（Gen NX の「ポリゴン-図心」）
- 1 方向分布: 荷重載荷角度 A1 の方向に帯で渡し、両端の梁に半分ずつ（凸形の区画で厳密）。
- 荷重値 q は方向成分の符号付き（GZ 方向で重力なら負）。投影ありは面の傾きを考慮。
- 未対応: モデル化されていない小梁、壁への分配。

戻り値の梁荷重は core.BeamLoad の LINEAR（i 端からの実長、台形）で、
既存の梁荷重と同じく固定端力・断面力図・荷重表に入る。
"""
from __future__ import annotations

import math

import numpy as np

from .core import BeamLoad

LINE_TYPES = ("BEAM", "TRUSS", "TENSTR", "COMPTR")


def floor_beam_loads(model):
    """{荷重ケース: [BeamLoad]}（キャッシュ付き）。"""
    cache = getattr(model, "_floor_cache", None)
    if cache is not None:
        return cache["loads"]
    loads, report = {}, []
    for k, fl in enumerate(model.floor_loads):
        ft = model.floor_types.get(fl["type"])
        if not ft:
            report.append(f"床荷重 {k + 1}: 床荷重タイプ「{fl['type']}」がありません")
            continue
        try:
            pieces, area, warn = distribute(model, fl)
        except ValueError as e:
            report.append(f"床荷重 {k + 1}: {e}")
            continue
        report += [f"床荷重 {k + 1}: {w}" for w in warn]
        for lc, q in ft["items"]:
            for eid, a, b, w1, w2, gdir, fac in pieces:
                if abs(w1) + abs(w2) == 0:
                    continue
                bl = BeamLoad(lc, eid, q * w1 * fac, gdir, "LINEAR", a=a, b=b, w2=q * w2 * fac)
                bl.source = "floor"
                loads.setdefault(lc, []).append(bl)
    model._floor_cache = {"loads": loads, "report": report}
    return loads


def floor_report(model):
    floor_beam_loads(model)
    return model._floor_cache["report"]


# ---------------- 幾何 ----------------
def _cr(a, b):
    return float(a[0] * b[1] - a[1] * b[0])


def _plane(P):
    """多角形の点列 P(3D) から原点・床座標系 (ex, ey, ez) を返す。"""
    nrm = np.zeros(3)
    for i in range(len(P)):                      # Newell 法
        a, b = P[i], P[(i + 1) % len(P)]
        nrm += np.array([(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]),
                         (a[0] - b[0]) * (a[1] + b[1])])
    if np.linalg.norm(nrm) < 1e-12:
        raise ValueError("載荷領域の節点が一直線上にあります")
    ez = nrm / np.linalg.norm(nrm)
    ex = P[1] - P[0]; ex = ex - (ex @ ez) * ez; ex /= np.linalg.norm(ex)
    ey = np.cross(ez, ex)
    return P[0], ex, ey, ez


def _area(poly):
    s = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % len(poly)]
        s += x1 * y2 - x2 * y1
    return s / 2


def _centroid(poly):
    A = _area(poly); cx = cy = 0.0
    for i in range(len(poly)):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % len(poly)]
        c = x1 * y2 - x2 * y1
        cx += (x1 + x2) * c; cy += (y1 + y2) * c
    return np.array([cx / (6 * A), cy / (6 * A)])


def _on_seg(p, a, b, tol):
    ab = b - a; L = np.linalg.norm(ab)
    if L < tol:
        return np.linalg.norm(p - a) <= tol
    t = (p - a) @ ab / L ** 2
    return -tol / L <= t <= 1 + tol / L and abs(_cr(ab, p - a)) / L <= tol


def _inside(p, poly, tol):
    for i in range(len(poly)):
        if _on_seg(p, poly[i], poly[(i + 1) % len(poly)], tol):
            return True
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[(i + 1) % len(poly)]
        if (y1 > p[1]) != (y2 > p[1]) and p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1:
            c = not c
    return c


def _faces(nodes2d, edges):
    """平面グラフ（節点 2D 座標・辺 (u, v, eid)）の内側の面（反時計回りの節点列と辺 eid 列）。"""
    adj = {}
    for u, v, eid in edges:
        adj.setdefault(u, []).append((v, eid)); adj.setdefault(v, []).append((u, eid))
    ang = lambda u, v: math.atan2(nodes2d[v][1] - nodes2d[u][1], nodes2d[v][0] - nodes2d[u][0])  # noqa: E731
    for u in adj:
        adj[u].sort(key=lambda t: ang(u, t[0]))
    used, faces = set(), []
    for u, v, eid in edges:
        for a, b, e0 in ((u, v, eid), (v, u, eid)):
            if (a, b, e0) in used:
                continue
            cyc, ecyc = [], []
            x, y, ee = a, b, e0
            for _ in range(10000):
                used.add((x, y, ee)); cyc.append(x); ecyc.append(ee)
                lst = adj[y]
                k = next(i for i, t in enumerate(lst) if t[0] == x and t[1] == ee)
                nx, ne = lst[(k - 1) % len(lst)]       # 時計回りで次（左手の面をたどる）
                x, y, ee = y, nx, ne
                if (x, y, ee) == (a, b, e0):
                    break
            poly = [nodes2d[k] for k in cyc]
            if len(cyc) >= 3 and _area(poly) > 1e-9:
                faces.append((cyc, ecyc))
    return faces


def _simplify(cyc, ecyc, P2, tol):
    """一直線に並ぶ頂点をまとめる。戻り値: 幾何学的な頂点 index のリストと、各辺に載る (eid, 始点節点, 終点節点) の列。"""
    n = len(cyc)
    keep = []
    for i in range(n):
        a, b, c = P2[cyc[i - 1]], P2[cyc[i]], P2[cyc[(i + 1) % n]]
        u, v = b - a, c - b
        if abs(_cr(u, v)) > tol * (np.linalg.norm(u) + np.linalg.norm(v)) or u @ v < 0:
            keep.append(i)
    if len(keep) < 3:
        return None
    gedges = []
    for k, i in enumerate(keep):
        j = keep[(k + 1) % len(keep)]
        chain, t = [], i
        while True:
            chain.append((ecyc[t], cyc[t], cyc[(t + 1) % n]))
            t = (t + 1) % n
            if t == j:
                break
        gedges.append(chain)
    return [cyc[i] for i in keep], gedges


def _dist_two_way(G):
    """2 方向分布。G: 幾何頂点（反時計回り 2D）。各辺の強度の折れ線 [(t, h)]（h = 負担幅）。"""
    m = len(G)
    L = [np.linalg.norm(G[(i + 1) % m] - G[i]) for i in range(m)]
    out = []
    if m == 4 and all(abs((G[(i + 1) % 4] - G[i]) @ (G[(i + 2) % 4] - G[(i + 1) % 4]))
                      <= 1e-6 * L[i] * L[(i + 1) % 4] for i in range(4)):   # 長方形: 45°線
        for i in range(4):
            a, b = L[i], L[(i + 1) % 4]
            if a >= b - 1e-9:
                out.append([(0, 0), (b / 2, b / 2), (a - b / 2, b / 2), (a, 0)])
            else:
                out.append([(0, 0), (a / 2, a / 2), (a, 0)])
        return out, "長方形（45°線）"
    if m == 3:                                     # 三角形: 内心
        A, B, C = G
        a, b, c = np.linalg.norm(B - C), np.linalg.norm(C - A), np.linalg.norm(A - B)
        apex = (a * A + b * B + c * C) / (a + b + c)
        how = "三角形（内心）"
    else:
        apex = _centroid(G); how = "多角形（図心）"
    for i in range(m):
        p, q = G[i], G[(i + 1) % m]
        Li = L[i]; tdir = (q - p) / Li
        tf = (apex - p) @ tdir
        h = abs(_cr(tdir, apex - p))
        area = h * Li / 2
        tf = min(max(tf, 0.0), Li)
        peak = 2 * area / Li                       # 面積を保つ三角形分布（足が辺内なら厳密）
        out.append([(0, 0), (tf, peak), (Li, 0)] if 0 < tf < Li else
                   ([(0, peak), (Li, 0)] if tf <= 0 else [(0, 0), (Li, peak)]))
    return out, how


def _chord(G, p, d):
    """点 p を通り方向 d の直線が凸多角形 G を切る長さ。"""
    ts = []
    for i in range(len(G)):
        a, b = G[i], G[(i + 1) % len(G)]
        e = b - a; den = d[0] * (-e[1]) - d[1] * (-e[0])
        if abs(den) < 1e-14:
            continue
        r = a - p
        t = (r[0] * (-e[1]) - r[1] * (-e[0])) / den
        s = (d[0] * r[1] - d[1] * r[0]) / den
        if -1e-9 <= s <= 1 + 1e-9:
            ts.append(t)
    return (max(ts) - min(ts)) if len(ts) >= 2 else 0.0


def _dist_one_way(G, d):
    m = len(G); out = []
    nrm = np.array([-d[1], d[0]])
    for i in range(m):
        p, q = G[i], G[(i + 1) % m]
        Li = np.linalg.norm(q - p); tdir = (q - p) / Li
        s = abs(tdir[0] * d[1] - tdir[1] * d[0])     # |sin θ|
        if s < 1e-9:
            out.append([(0, 0), (Li, 0)]); continue
        ts = {0.0, Li}
        for v in G:                                 # 頂点を通る帯の境界が辺と交わる位置
            den = tdir @ nrm
            t = ((v - p) @ nrm) / den
            if 0 < t < Li:
                ts.add(t)
        pts = []
        for t in sorted(ts):
            x = p + tdir * t
            pts.append((t, _chord(G, x, d) / 2 * s))
        out.append(pts)
    return out, "1方向"


def _interp(pts, t):
    for (t1, h1), (t2, h2) in zip(pts[:-1], pts[1:]):
        if t1 - 1e-9 <= t <= t2 + 1e-9:
            return h1 if t2 - t1 < 1e-12 else h1 + (h2 - h1) * (t - t1) / (t2 - t1)
    return 0.0


def distribute(model, fl):
    """床荷重 1 件を梁へ分配。戻り値: (pieces, 面積, 警告)。
    pieces: [(eid, a, b, h1, h2, 方向, 係数)] … h は負担幅、荷重 = q·h·係数。"""
    tol = 1e-3 * 1.0
    ids = fl["nodes"]
    if len(ids) < 3:
        raise ValueError("載荷領域の節点は 3 つ以上必要です")
    for k in ids:
        if k not in model.nodes:
            raise ValueError(f"節点 {k} がありません")
    P = np.array([model.nodes[k] for k in ids], float)
    o, ex, ey, ez = _plane(P)
    to2 = lambda p: np.array([(np.asarray(p) - o) @ ex, (np.asarray(p) - o) @ ey])  # noqa: E731
    poly = [to2(p) for p in P]
    if _area(poly) < 0:
        poly = poly[::-1]
    span = max(np.ptp(np.array(poly), axis=0)) or 1.0
    tol = max(1e-3, 1e-6 * span)
    warn = []
    # 領域内・領域上の線要素
    P2, edges = {}, []
    for e in model.elements.values():
        if e.type not in LINE_TYPES:
            continue
        ok = True
        for nid in (e.n1, e.n2):
            p = np.asarray(model.nodes[nid])
            if abs((p - o) @ ez) > tol * 10:
                ok = False; break
            q = to2(p)
            if not _inside(q, poly, tol):
                ok = False; break
            P2[nid] = q
        if not ok:
            continue
        if fl.get("exclude_inner"):
            a, b = P2[e.n1], P2[e.n2]
            if not any(_on_seg(a, poly[i], poly[(i + 1) % len(poly)], tol) and
                       _on_seg(b, poly[i], poly[(i + 1) % len(poly)], tol) for i in range(len(poly))):
                continue
        edges.append((e.n1, e.n2, e.id))
    if not edges:
        raise ValueError("載荷領域の周りに梁がありません")
    faces = _faces(P2, edges)
    if not faces:
        raise ValueError("梁で閉じた区画ができません（周囲の梁が途切れていないか確認）")
    total_area = abs(_area(poly))
    face_area = 0.0
    gdir = {"GX": "global_x", "GY": "global_y", "GZ": "global_z"}.get(fl.get("dir", "GZ").upper())
    fac = 1.0
    if gdir is None:                                # 床座標の方向（LX/LY/LZ）→ 全体成分に分ける
        v = {"LX": ex, "LY": ey, "LZ": ez}[fl["dir"].upper()]
        comps = [("global_x", v[0]), ("global_y", v[1]), ("global_z", v[2])]
    else:
        g = {"global_x": 0, "global_y": 1, "global_z": 2}[gdir]
        if fl.get("proj"):
            fac = abs(ez[g])
        comps = [(gdir, 1.0)]
    pieces = []
    for cyc, ecyc in faces:
        G2 = [P2[k] for k in cyc]
        c = _centroid(G2)
        if not _inside(c, poly, tol):
            continue
        face_area += _area(G2)
        simp = _simplify(cyc, ecyc, P2, tol)
        if simp is None:
            continue
        gv, gedges = simp
        G = [P2[k] for k in gv]
        if fl.get("dist", 2) == 1:
            a1 = math.radians(fl.get("angle", 0.0))
            dist, how = _dist_one_way(G, np.array([math.cos(a1), math.sin(a1)]))
        else:
            dist, how = _dist_two_way(G)
        convex = all(_cr(G[(i + 1) % len(G)] - G[i], G[(i + 2) % len(G)] - G[(i + 1) % len(G)]) > -1e-9
                     for i in range(len(G)))
        if not convex:
            warn.append("凹形の区画は図心法で近似しました")
        for gi, chain in enumerate(gedges):
            pts = dist[gi]
            g0 = G[gi]; tdir = (G[(gi + 1) % len(G)] - g0); tdir /= np.linalg.norm(tdir)
            for eid, na, nb in chain:
                ta, tb = (P2[na] - g0) @ tdir, (P2[nb] - g0) @ tdir
                e = model.elements[eid]
                Le = np.linalg.norm(np.subtract(model.nodes[e.n2], model.nodes[e.n1]))
                lo, hi = min(ta, tb), max(ta, tb)
                brk = sorted({lo, hi} | {t for t, _ in pts if lo < t < hi})
                for t1, t2 in zip(brk[:-1], brk[1:]):
                    h1, h2 = _interp(pts, t1), _interp(pts, t2)
                    # 要素 i 端からの距離へ
                    if e.n1 == na:
                        s1, s2 = (t1 - ta) if ta <= tb else (ta - t1), (t2 - ta) if ta <= tb else (ta - t2)
                    else:
                        s1, s2 = Le - ((t1 - ta) if ta <= tb else (ta - t1)), Le - ((t2 - ta) if ta <= tb else (ta - t2))
                    if s1 > s2:
                        s1, s2, h1, h2 = s2, s1, h2, h1
                    for gd, cf in comps:
                        if abs(cf) > 1e-12:
                            pieces.append((eid, max(0.0, s1), min(Le, s2), h1, h2, gd, fac * cf))
    if face_area < total_area * (1 - 1e-6):
        warn.append(f"梁で囲まれた面積 {face_area:.4g} が領域の面積 {total_area:.4g} より小さい（周囲の梁が途切れている可能性）")
    return pieces, total_area, warn
