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
        self.gravity = None    # 自重を入れるなら (gx, gy, gz) 加速度。None で無し
        self.nodal_masses = {}  # node_id -> np.array(3)  並進質量（固有値解析用）

    # ---- 組み立て ----
    def add_node(self, nid, x, y, z):
        self.nodes[int(nid)] = (float(x), float(y), float(z))

    def add_material(self, mid, E, nu=0.3, G=None, density=0.0):
        self.materials[int(mid)] = Material(E, nu, G, density)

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
        self.supports[int(node_id)] = [bool(b) for b in dofs]

    def add_nodal_mass(self, node_id, mx, my=None, mz=None):
        """節点の並進質量。my, mz 省略で等方（3方向同じ）。"""
        my = mx if my is None else my
        mz = mx if mz is None else mz
        self.nodal_masses[int(node_id)] = np.array([mx, my, mz], float)

    def add_nodal_load(self, lc, node_id, fx=0, fy=0, fz=0, mx=0, my=0, mz=0):
        key = (lc, int(node_id))
        v = self.nodal_loads.get(key, np.zeros(DOF))
        self.nodal_loads[key] = v + np.array([fx, fy, fz, mx, my, mz], float)

    def add_beam_load(self, lc, elem_id, w, direction="local_y", ltype="UNIFORM"):
        self.beam_loads.append(BeamLoad(lc, int(elem_id), float(w), direction, ltype))

    def load_cases(self):
        lcs = {lc for lc, _ in self.nodal_loads} | {b.lc for b in self.beam_loads}
        if self.gravity is not None:
            lcs.add(self.gravity[0])
        return sorted(lcs)


class Material:
    def __init__(self, E, nu=0.3, G=None, density=0.0):
        self.E = float(E)
        self.nu = float(nu)
        self.G = float(G) if G is not None else self.E / (2 * (1 + float(nu)))
        self.density = float(density)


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


class BeamLoad:
    def __init__(self, lc, elem_id, w, direction, ltype):
        self.lc = lc
        self.elem_id = elem_id
        self.w = w
        self.direction = direction  # local_y, local_z, global_X/Y/Z
        self.type = ltype.upper()


# ============ 要素の剛性・座標変換 ============
def local_axes(p1, p2, angle_deg=0.0):
    """局所座標の単位ベクトル (x, y, z) を返す。各行が global 成分。

    規約: 局所 x は節点1→2。非鉛直材では局所 y を鉛直面内で上向きに。
    鉛直材では局所 y を global X に。最後に angle 分だけ x まわりに回す。
    """
    p1 = np.asarray(p1, float)
    p2 = np.asarray(p2, float)
    L = np.linalg.norm(p2 - p1)
    if L == 0:
        raise ValueError("要素の長さが 0 です")
    x = (p2 - p1) / L
    Z = np.array([0.0, 0.0, 1.0])
    if abs(x @ Z) > 0.9999:          # 鉛直材
        y = np.array([1.0, 0.0, 0.0])
        y = y - (y @ x) * x
        y /= np.linalg.norm(y)
    else:
        y = Z - (Z @ x) * x          # 鉛直面内の上向き成分
        y /= np.linalg.norm(y)
    z = np.cross(x, y)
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


def uniform_local_components(load: "BeamLoad", x, y, z):
    """等分布荷重の局所成分 (wx, wy, wz) を返す。"""
    if load.type != "UNIFORM":
        raise NotImplementedError(f"荷重種類 {load.type} は未対応です")
    d = load.direction.lower()
    if d.startswith("global"):
        g = {"global_x": [1, 0, 0], "global_y": [0, 1, 0], "global_z": [0, 0, 1]}[d]
        g = np.array(g, float) * load.w
        return np.array([g @ x, g @ y, g @ z])
    if d == "local_x":
        return np.array([load.w, 0, 0.0])
    if d == "local_y":
        return np.array([0, load.w, 0.0])
    if d == "local_z":
        return np.array([0, 0, load.w])
    raise ValueError(f"方向 {load.direction} が不明です")


def fixed_end_forces(load: "BeamLoad", x, y, z, L):
    """等分布荷重 → 局所の固定端力 12 成分。いまは全長 UNIFORM のみ。"""
    wx, wy, wz = uniform_local_components(load, x, y, z)
    f = np.zeros(12)
    # 軸（局所 x）
    f[0] = f[6] = wx * L / 2
    # 局所 y 方向（曲げは z 軸まわり rz=5,11）
    f[1] = f[7] = wy * L / 2
    f[5] = wy * L ** 2 / 12
    f[11] = -wy * L ** 2 / 12
    # 局所 z 方向（曲げは y 軸まわり ry=4,10、符号反転）
    f[2] = f[8] = wz * L / 2
    f[4] = -wz * L ** 2 / 12
    f[10] = wz * L ** 2 / 12
    # f はここまで「荷重の合力」。固定端力（クランプ反力）はその逆向き。
    # 等価節点荷重 = -(クランプ反力)、部材端力 = k u + クランプ反力 で整合する。
    return -f
