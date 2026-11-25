"""剛体連結・剛床（多点拘束）と、剛性ゼロ自由度の自動拘束。

MIDAS Gen NX の考え方に合わせる:
- 剛体連結: 従属節点の指定自由度を代表節点に従属させる（剛体の運動）。
    DX_s = DX_m + RY_m·dz - RZ_m·dy,  DY_s = DY_m + RZ_m·dx - RX_m·dz,
    DZ_s = DZ_m + RX_m·dy - RY_m·dx,  R*_s = R*_m   （d = 従属 - 代表）
- 剛床: 層（レベル Z）にある節点の DX・DY・RZ を、層の代表点（仮想節点）に従属させる。
    Gen NX は質量重心に代表節点を作る。静的解析の結果は代表点の位置に依らないので、
    ここでは層の節点の図心に仮想の代表点を置く。
- 剛床の節点にある支点は、剛床と重なる DX・DY・RZ を外す（Gen NX で確認: 剛床が優先され、
  最下層を剛床にすると水平に止まらず不安定になる。Gen NX は 1e+103 の値を出して続けるが、ここではエラーで止める）。
- 剛体連結の従属節点が支点のときは支点を優先する（Gen NX の動きは未確認）。
- どの要素・バネ・支点にもつながらない自由度（トラスだけの節点の回転など）は自動で拘束する
  （Gen NX も特異性エラーを防ぐため自動拘束する）。

全体の未知数 u（実節点 n + 仮想 nv）を独立な未知数 ur で u = T ur と表し、
Kr = Tᵀ K T、Fr = Tᵀ F を解く。
"""
from __future__ import annotations

import numpy as np

DOF = 6


def _story_nodes(model, level, tol):
    used = set()
    for e in model.elements.values():
        used.add(e.n1); used.add(e.n2)
    return [n for n, p in model.nodes.items() if abs(p[2] - level) <= tol and n in used]


def model_tol(model):
    if not model.nodes:
        return 1e-3
    P = np.array(list(model.nodes.values()))
    span = float(np.linalg.norm(P.max(0) - P.min(0))) or 1.0
    return max(1e-3, 1e-6 * span)


def build_mpc(model, order, index, n, fixed):
    """多点拘束を作る。戻り値 (relations, nv, info)。
    relations: {従属 DOF: {独立 DOF: 係数}}（DOF は 0..n+nv-1）。"""
    rel = {}
    info = {"diaphragms": [], "links": 0, "released": 0, "support_released": {}}

    def put(sd, coefs, what):
        if fixed[sd]:
            info["released"] += 1          # 支点優先（拘束を外す）
            return
        if sd in rel:
            nid = index_inv[sd // DOF]
            raise ValueError(f"節点 {nid} の自由度 {'DX DY DZ RX RY RZ'.split()[sd % DOF]} に"
                             f"剛体連結・剛床が重複しています（{what}）")
        rel[sd] = coefs

    index_inv = {i: nid for nid, i in index.items()}
    # Gen NX: 剛床の節点に剛体連結を与え、剛床の自由度（DX・DY・RZ）と重なるとエラー
    tol0 = model_tol(model)
    dia = {}
    for st in model.stories:
        if st.get("rigid"):
            for k in _story_nodes(model, st["level"], tol0):
                dia[k] = st["name"]
    for lk in model.rigid_links:
        d = (lk.get("dofs") or "111111").ljust(6, "0")
        if d[0] == "1" or d[1] == "1" or d[5] == "1":
            for k in [lk["master"]] + list(lk["slaves"]):
                if k in dia:
                    raise ValueError(f"剛体連結（代表 {lk['master']}）の節点 {k} は剛床 {dia[k]} にあり、"
                                     "DX・DY・RZ が剛床と重なります（Gen NX でもエラー）。剛体連結の自由度を DZ・RX・RY だけにするか、剛床を外してください")
    # 剛体連結
    for lk in model.rigid_links:
        m = lk["master"]
        if m not in index:
            raise ValueError(f"剛体連結の代表節点 {m} がありません")
        pm = np.array(model.nodes[m]); bm = index[m] * DOF
        dofs = [c == "1" for c in (lk.get("dofs") or "111111").ljust(6, "0")[:6]]
        for s in lk["slaves"]:
            if s == m or s not in index:
                continue
            d = np.array(model.nodes[s]) - pm; bs = index[s] * DOF
            terms = [
                {bm + 0: 1.0, bm + 4: d[2], bm + 5: -d[1]},
                {bm + 1: 1.0, bm + 5: d[0], bm + 3: -d[2]},
                {bm + 2: 1.0, bm + 3: d[1], bm + 4: -d[0]},
                {bm + 3: 1.0}, {bm + 4: 1.0}, {bm + 5: 1.0}]
            for k in range(6):
                if dofs[k]:
                    put(bs + k, {j: c for j, c in terms[k].items() if c != 0.0}, f"剛体連結 代表 {m}")
            info["links"] += 1
    # 剛床
    tol = model_tol(model)
    nv = 0
    for st in model.stories:
        if not st.get("rigid"):
            continue
        nodes = _story_nodes(model, st["level"], tol)
        if len(nodes) < 2:
            continue
        P = np.array([model.nodes[k] for k in nodes])
        xc, yc = P[:, 0].mean(), P[:, 1].mean()
        v = n + nv; nv += 3                     # 仮想の代表点 (ux, uy, rz)
        for k in nodes:
            x, y, _ = model.nodes[k]; b = index[k] * DOF
            # Gen NX と同じ: 剛床の節点の支点は、剛床と重なる DX・DY・RZ を外す（剛床が優先）
            for d in (0, 1, 5):
                if fixed[b + d]:
                    fixed[b + d] = False
                    info["support_released"].setdefault(k, []).append("DX DY DZ RX RY RZ".split()[d])
            put(b + 0, {v: 1.0, v + 2: -(y - yc)}, f"剛床 {st['name']}")
            put(b + 1, {v + 1: 1.0, v + 2: (x - xc)}, f"剛床 {st['name']}")
            put(b + 5, {v + 2: 1.0}, f"剛床 {st['name']}")
        info["diaphragms"].append({"name": st["name"], "level": st["level"], "nodes": len(nodes),
                                   "center": [float(xc), float(yc)]})
    # 連鎖（代表が別の従属）を解く
    for _ in range(20):
        changed = False
        for sd, coefs in rel.items():
            if any(j in rel for j in coefs):
                new = {}
                for j, c in coefs.items():
                    if j in rel:
                        for jj, cc in rel[j].items():
                            new[jj] = new.get(jj, 0.0) + c * cc
                    else:
                        new[j] = new.get(j, 0.0) + c
                if sd in new:
                    raise ValueError("剛体連結が循環しています")
                rel[sd] = new; changed = True
        if not changed:
            break
    return rel, nv, info


def transform(rel, ntot):
    """u(ntot) = T ur。戻り値 (T: csr, kept: 独立 DOF の全体番号の配列)。"""
    from scipy import sparse
    kept = np.array([i for i in range(ntot) if i not in rel], int)
    col = {int(d): c for c, d in enumerate(kept)}
    rows, cols, vals = [], [], []
    for d in kept:
        rows.append(int(d)); cols.append(col[int(d)]); vals.append(1.0)
    for sd, coefs in rel.items():
        for j, c in coefs.items():
            rows.append(sd); cols.append(col[j]); vals.append(c)
    T = sparse.csr_matrix((vals, (rows, cols)), shape=(ntot, len(kept)))
    return T, kept
