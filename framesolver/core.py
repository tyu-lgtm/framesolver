"""3次元 骨組み（梁・柱・トラス）の線形静的解析エンジン。

直接剛性法。単位は使う側でそろえる（例: N, mm → ヤング率 N/mm^2、長さ mm）。
座標は右手系。節点 DOF は [ux, uy, uz, rx, ry, rz] の 6 自由度。
"""
from __future__ import annotations

import numpy as np

DOF = 6


class Model:
    def __init__(self, name=""):
        self.name = name
        self.nodes = {}        # id -> (x, y, z)
        self.materials = {}    # id -> Material
        self.sections = {}     # id -> Section
        self.elements = {}     # id -> Element
        self.supports = {}     # node_id -> [bool x6]（True=拘束）
        self.nodal_loads = {}  # (lc, node_id) -> np.array(6)
        self.beam_loads = []   # BeamLoad の一覧
        self.gravity = None    # 旧形式 (lc, (gx, gy, gz))。新規は selfweight を使う
        self.selfweight = {}   # lc -> (fx, fy, fz) 自重の係数（MIDAS SELFWEIGHT と同じ。鉛直下向きは (0,0,-1)）
        self.combos = {}       # 組合せ名 -> [(荷重ケース名 or 組合せ名, 係数), ...]
        self.nodal_masses = {}  # node_id -> np.array(3)  並進質量（固有値解析用）
        # ---- Gen NX 相当の入力（境界・層・床荷重・質量）----
        self.springs = {}       # node_id -> np.array(6)  節点バネ支持 SDx..SRz（全体座標）
        self.rigid_links = []   # [{"master": id, "slaves": [ids], "dofs": "111111"}] 剛体連結
        self.stories = []       # [{"name": "2F", "level": z, "rigid": True}] 層（剛床）
        self.floor_types = {}   # 名前 -> {"desc": "", "items": [[荷重ケース, q], ...]}  q: 力/長さ²、方向成分の符号付き
        self.floor_loads = []   # [{"type", "nodes": [角の節点], "dist": 1|2, "angle": A1, "dir": "GZ",
        #                          "proj": False, "exclude_inner": False, "desc": ""}]
        self.case_defs = {}     # 荷重ケース名 -> {"type": "D", "desc": ""}（定義順）
        self.combo_types = {}   # 組合せ名 -> "ADD"
        self.material_names = {}
        self.section_names = {}
        self.section_shapes = {}
        self.selfweight_mass = True   # 自重を質量に変換（X, Y, Z）
        self.load_mass = {"items": [], "dirs": [True, True, False]}  # 荷重を質量に変換 [(lc, 係数)]
        self.offsets = {}       # eid -> {"type": "ELEMENT"|"GLOBAL", "i": [...], "j": [...]} 梁要素の端部剛域設定（offsets.py）
        self.panel_zone = {"on": False, "factor": 1.0, "output": 1}   # 剛域の考慮
        self._floor_cache = None

    def invalidate(self):
        """モデルを書き換えたあとに呼ぶ（床荷重の分配結果などのキャッシュを捨てる）。"""
        self._floor_cache = None

    # ---- 組み立て ----
    def add_node(self, nid, x, y, z):
        self.nodes[int(nid)] = (float(x), float(y), float(z))

    def add_material(self, mid, E, nu=0.3, G=None, density=0.0, weight_density=None):
        """density=質量密度（固有値用、例 t/mm³）、weight_density=単位体積重量（自重用、例 N/mm³）。
        weight_density 省略時は density×9806.65。"""
        self.materials[int(mid)] = Material(E, nu, G, density, weight_density)

    def add_section(self, sid, A, Iy, Iz, J, Asy=0.0, Asz=0.0, Zy=0.0, Zz=0.0):
        self.sections[int(sid)] = Section(A, Iy, Iz, J, Asy, Asz, Zy, Zz)

    def add_element(self, eid, n1, n2, mat, sec, etype="BEAM", angle=0.0,
                    release_i=None, release_j=None):
        self.elements[int(eid)] = Element(int(eid), int(n1), int(n2), int(mat),
                                           int(sec), etype, float(angle),
                                           release_i, release_j)

    def set_support(self, node_id, dofs):
        """dofs: 長さ 6 の True/False、または '111000' のような文字列"""
        if isinstance(dofs, str):
            dofs = [c == "1" for c in dofs]
        flags = [bool(b) for b in dofs][:6]          # Gen NX の 7 番目（反りねじり Rw）は使わない
        self.supports[int(node_id)] = flags + [False] * (6 - len(flags))

    def add_nodal_mass(self, node_id, mx, my=None, mz=None):
        """節点の並進質量。my, mz 省略で等方（3方向同じ）。"""
        my = mx if my is None else my
        mz = mx if mz is None else mz
        self.nodal_masses[int(node_id)] = np.array([mx, my, mz], float)

    def add_nodal_load(self, lc, node_id, fx=0, fy=0, fz=0, mx=0, my=0, mz=0):
        key = (lc, int(node_id))
        v = self.nodal_loads.get(key, np.zeros(DOF))
        self.nodal_loads[key] = v + np.array([fx, fy, fz, mx, my, mz], float)

    def add_beam_load(self, lc, elem_id, w, direction="local_y", ltype="UNIFORM",
                      a=0.0, b=None, w2=None, projection=False):
        """梁荷重。距離はすべて i 端からの実長（mm など）。
        UNIFORM: 全長等分布 w
        LINEAR : a〜b に分布、i 側 w・j 側 w2（台形・部分等分布）
        POINT  : 距離 a に集中荷重 w
        projection=True: 全体方向の荷重を投影長さあたりで与える（MIDAS の Projection）。"""
        self.beam_loads.append(BeamLoad(lc, int(elem_id), float(w), direction, ltype,
                                        a=a, b=b, w2=w2, projection=projection))

    def set_selfweight(self, lc, fx=0.0, fy=0.0, fz=-1.0):
        self.selfweight[lc] = (float(fx), float(fy), float(fz))

    def add_combo(self, name, items):
        """items: [(荷重ケース or 組合せ名, 係数), ...]。結果の線形重ね合わせ。"""
        self.combos[name] = [(str(c), float(f)) for c, f in items]

    def add_spring(self, node_id, k):
        """節点バネ支持。k: 長さ 6（SDx, SDy, SDz, SRx, SRy, SRz、全体座標）。"""
        self.springs[int(node_id)] = np.array(k, float)

    def add_rigid_link(self, master, slaves, dofs="111111"):
        self.rigid_links.append({"master": int(master), "slaves": [int(s) for s in slaves],
                                 "dofs": str(dofs)})

    def add_story(self, name, level, rigid=True):
        self.stories.append({"name": str(name), "level": float(level), "rigid": bool(rigid)})
        self.stories.sort(key=lambda s: s["level"])

    def add_floor_type(self, name, items, desc=""):
        """床荷重タイプ。items: [(荷重ケース, q)]。q は方向成分の符号付き（GZ で重力なら負）。"""
        self.floor_types[str(name)] = {"desc": desc, "items": [[str(c), float(q)] for c, q in items]}

    def add_floor_load(self, ftype, nodes, dist=2, angle=0.0, direction="GZ", proj=False,
                       exclude_inner=False, desc=""):
        self.floor_loads.append({"type": str(ftype), "nodes": [int(n) for n in nodes],
                                 "dist": int(dist), "angle": float(angle), "dir": direction,
                                 "proj": bool(proj), "exclude_inner": bool(exclude_inner),
                                 "desc": desc})
        self.invalidate()

    def load_cases(self):
        lcs = {lc for lc, _ in self.nodal_loads} | {b.lc for b in self.beam_loads}
        if self.gravity is not None:
            lcs.add(self.gravity[0])
        lcs |= set(self.selfweight)
        for ft in self.floor_types.values():
            lcs |= {c for c, _ in ft["items"]}
        defined = list(self.case_defs) + [c for c in getattr(self, "defined_cases", []) or []
                                          if c not in self.case_defs]
        return defined + sorted(lcs - set(defined))

    def combo_terms(self, name, factor=1.0, _depth=0):
        """組合せを荷重ケースの係数 {lc: 係数} に展開する（入れ子の組合せも可）。"""
        if _depth > 20:
            raise ValueError(f"組合せ {name} が循環しています")
        out = {}
        for c, f in self.combos[name]:
            if c in self.combos:
                for k, v in self.combo_terms(c, factor * f, _depth + 1).items():
                    out[k] = out.get(k, 0.0) + v
            else:
                out[c] = out.get(c, 0.0) + factor * f
        return out


class Material:
    def __init__(self, E, nu=0.3, G=None, density=0.0, weight_density=None):
        self.E = float(E)
        self.nu = float(nu)
        self.G = float(G) if G is not None else self.E / (2 * (1 + float(nu)))
        self.density = float(density)
        self.weight_density = (float(weight_density) if weight_density is not None
                               else self.density * 9806.65)


class Section:
    def __init__(self, A, Iy, Iz, J, Asy=0.0, Asz=0.0, Zy=0.0, Zz=0.0):
        self.A = float(A)
        self.Iy = float(Iy)   # 局所 y 軸まわり（局所 z 方向のたわみ）
        self.Iz = float(Iz)   # 局所 z 軸まわり（局所 y 方向のたわみ）
        self.J = float(J)
        self.Asy = float(Asy)
        self.Asz = float(Asz)
        self.Zy = float(Zy)   # 断面係数（My 用）= Iy / cz_max
        self.Zz = float(Zz)   # 断面係数（Mz 用）= Iz / cy_max


class Element:
    def __init__(self, eid, n1, n2, mat, sec, etype, angle, release_i, release_j):
        self.id = eid
        self.n1 = n1
        self.n2 = n2
        self.mat = mat
        self.sec = sec
        self.type = etype.upper()
        self.angle = angle  # 局所 x 軸まわりのロール角（度）
        self.release_i = release_i  # 長さ6の True=解放、None で剛
        self.release_j = release_j
        self.fixity = None          # 長さ12。解放 DOF の固定度 r（0=ピン、0<r<1 で半剛接ばね）


class BeamLoad:
    def __init__(self, lc, elem_id, w, direction, ltype, a=0.0, b=None, w2=None,
                 projection=False):
        self.lc = lc
        self.elem_id = elem_id
        self.w = w
        self.direction = direction  # local_x/y/z, global_x/y/z
        self.type = ltype.upper()   # UNIFORM / LINEAR / POINT
        self.a = float(a)
        self.b = None if b is None else float(b)
        self.w2 = None if w2 is None else float(w2)
        self.projection = bool(projection)


# ============ 要素の剛性・座標変換 ============
def local_axes(p1, p2, angle_deg=0.0):
    """局所座標の単位ベクトル (x, y, z) を返す。各行が global 成分。

    規約は MIDAS Gen NX に合わせる（β角=angle）:
      局所 x は節点1→2。
      非鉛直材: 局所 z を「x と全体 Z を含む鉛直面内で上向き」、y = z × x
        （水平梁なら y は水平、z は上。H 形のせい方向 = z、強軸 = Iy）。
      鉛直材: 局所 z を全体 X 方向、y = z × x。
      最後に β 分だけ x まわりに回す（右ねじ）。
    """
    p1 = np.asarray(p1, float)
    p2 = np.asarray(p2, float)
    L = np.linalg.norm(p2 - p1)
    if L == 0:
        raise ValueError("要素の長さが 0 です")
    x = (p2 - p1) / L
    Z = np.array([0.0, 0.0, 1.0])
    if abs(x @ Z) > 0.9999:          # 鉛直材
        z = np.array([1.0, 0.0, 0.0])
    else:
        z = Z
    z = z - (z @ x) * x
    z /= np.linalg.norm(z)
    y = np.cross(z, x)
    if angle_deg:
        a = np.radians(angle_deg)
        c, s = np.cos(a), np.sin(a)
        y, z = c * y + s * z, -s * y + c * z
    return x, y, z, L


def transform_matrix(p1, p2, angle_deg=0.0):
    x, y, z, L = local_axes(p1, p2, angle_deg)
    R = np.vstack([x, y, z])          # 3x3、global→local
    T = np.zeros((12, 12))
    for b in range(4):
        T[3 * b:3 * b + 3, 3 * b:3 * b + 3] = R
    return T, L


def local_stiffness(E, G, A, Iy, Iz, J, L, Asy=0.0, Asz=0.0):
    """12x12 の局所剛性。Asy/Asz>0 ならせん断変形（Timoshenko）を考慮。

    Asy=局所 y 方向のせん断有効断面積、Asz=局所 z 方向。0 で Euler-Bernoulli。
    """
    k = np.zeros((12, 12))
    # 軸
    ea = E * A / L
    k[0, 0] = k[6, 6] = ea
    k[0, 6] = k[6, 0] = -ea
    # ねじり
    gj = G * J / L
    k[3, 3] = k[9, 9] = gj
    k[3, 9] = k[9, 3] = -gj

    def bending(EI, As):
        phi = 0.0 if (As <= 0 or G <= 0) else 12 * EI / (G * As * L ** 2)
        c = EI / (L ** 3 * (1 + phi))
        return (12 * c, 6 * L * c, (4 + phi) * L ** 2 * c, (2 - phi) * L ** 2 * c)

    # 局所 y 方向の曲げ（Iz、せん断は Asy、節点 DOF 1=uy, 5=rz, 7, 11）
    z1, z2, z3, z4 = bending(E * Iz, Asy)
    idx = [1, 5, 7, 11]
    kb = np.array([[z1,  z2, -z1,  z2],
                   [z2,  z3, -z2,  z4],
                   [-z1, -z2, z1, -z2],
                   [z2,  z4, -z2,  z3]])
    for a in range(4):
        for b in range(4):
            k[idx[a], idx[b]] += kb[a, b]
    # 局所 z 方向の曲げ（Iy、せん断は Asz、節点 DOF 2=uz, 4=ry, 8, 10）符号が y 側と逆
    y1, y2, y3, y4 = bending(E * Iy, Asz)
    idx = [2, 4, 8, 10]
    kb = np.array([[y1, -y2, -y1, -y2],
                   [-y2, y3,  y2,  y4],
                   [-y1, y2,  y1,  y2],
                   [-y2, y4,  y2,  y3]])
    for a in range(4):
        for b in range(4):
            k[idx[a], idx[b]] += kb[a, b]
    return k


def truss_stiffness(E, A, L):
    k = np.zeros((12, 12))
    ea = E * A / L
    k[0, 0] = k[6, 6] = ea
    k[0, 6] = k[6, 0] = -ea
    return k


def _dir_vector(load: "BeamLoad", x, y, z):
    """荷重 1 あたりの局所成分 (x, y, z)。投影荷重なら投影長さ比を掛ける。"""
    d = load.direction.lower()
    if d.startswith("global"):
        k = {"global_x": 0, "global_y": 1, "global_z": 2}[d]
        g = np.zeros(3); g[k] = 1.0
        v = np.array([g @ x, g @ y, g @ z])
        if load.projection:      # 荷重方向に直交する面への投影長さ / 実長
            v = v * np.sqrt(max(0.0, 1.0 - x[k] ** 2))
        return v
    return {"local_x": np.array([1.0, 0, 0]), "local_y": np.array([0, 1.0, 0]),
            "local_z": np.array([0, 0, 1.0])}[d]


def uniform_local_components(load: "BeamLoad", x, y, z):
    """全長等分布荷重の局所成分 (wx, wy, wz)。"""
    if load.type != "UNIFORM":
        raise NotImplementedError(f"荷重種類 {load.type} は等分布ではありません")
    return _dir_vector(load, x, y, z) * load.w


def load_pieces(load: "BeamLoad", x, y, z, L):
    """梁荷重を局所座標の「集中荷重」と「直線分布」に分ける。
    返り値: points=[(a, P(3))], segs=[(s1, s2, q1(3), q2(3))]（距離は i 端から実長）"""
    v = _dir_vector(load, x, y, z)
    if load.type == "UNIFORM":
        return [], [(0.0, L, v * load.w, v * load.w)]
    if load.type == "LINEAR":
        s1 = max(0.0, min(L, load.a))
        s2 = L if load.b is None else max(0.0, min(L, load.b))
        w2 = load.w if load.w2 is None else load.w2
        if s2 - s1 <= 1e-12:
            return [], []
        return [], [(s1, s2, v * load.w, v * w2)]
    if load.type == "POINT":
        return [(max(0.0, min(L, load.a)), v * load.w)], []
    raise NotImplementedError(f"荷重種類 {load.type} は未対応です")


_GP = np.polynomial.legendre.leggauss(4)


def seg_gauss(s1, s2, q1, q2):
    """直線分布 [s1,s2] の積分点 (位置, 重み×荷重ベクトル) を返す（4 点 Gauss）。"""
    t, wts = _GP
    xs = 0.5 * (s2 - s1) * t + 0.5 * (s1 + s2)
    out = []
    for xi, wi in zip(xs, wts):
        r = (xi - s1) / (s2 - s1)
        out.append((xi, 0.5 * (s2 - s1) * wi * (q1 + (q2 - q1) * r)))
    return out


def _equiv_point(a, P, L, pinned=False):
    """局所の集中荷重 P(3) を距離 a に置いたときの等価節点荷重 12 成分。
    pinned=False: 両端固定（梁）。True: 単純支持として力だけ両端へ（トラス）。"""
    s = a / L
    if pinned:
        f = np.zeros(12)
        f[0:3] = P * (1 - s)
        f[6:9] = P * s
        return f
    N1 = 1 - 3 * s ** 2 + 2 * s ** 3
    N2 = L * (s - 2 * s ** 2 + s ** 3)
    N3 = 3 * s ** 2 - 2 * s ** 3
    N4 = L * (-s ** 2 + s ** 3)
    f = np.zeros(12)
    f[0], f[6] = P[0] * (1 - s), P[0] * s
    f[1], f[5], f[7], f[11] = P[1] * N1, P[1] * N2, P[1] * N3, P[1] * N4
    f[2], f[4], f[8], f[10] = P[2] * N1, -P[2] * N2, P[2] * N3, -P[2] * N4
    return f


def fixed_end_forces(load: "BeamLoad", x, y, z, L, pinned=False):
    """梁荷重 → 両端固定とした部材の端力（クランプ反力）12 成分、局所座標。
    等価節点荷重 = -(戻り値)、部材端力 = k u + 戻り値 で整合する。
    pinned=True はトラス用（モーメントを持たず、単純支持の反力だけ）。"""
    pts, segs = load_pieces(load, x, y, z, L)
    f = np.zeros(12)
    for a, P in pts:
        f += _equiv_point(a, P, L, pinned)
    for s1, s2, q1, q2 in segs:
        for xi, dP in seg_gauss(s1, s2, q1, q2):
            f += _equiv_point(xi, dP, L, pinned)
    return -f
