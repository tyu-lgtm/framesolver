"""断面諸元（A, Iy, Iz, J）を寸法から計算する。

軸の規約（framesolver 準拠）:
  断面は局所 y（幅方向）・局所 z（せい方向）の面内にある。
  Iz = ∫ y^2 dA（z 軸まわり、y=幅方向の距離）
  Iy = ∫ z^2 dA（y 軸まわり、z=せい方向の距離）
  → 通常の鋼材では「せい H」方向が z。強軸曲げは Iy になる。
  Gen NX と軸の呼び方が違う場合は突き合わせ段階で入れ替える。

J（サンテナン ねじり定数）:
  中実        … 近似式（矩形）／厳密（円）
  閉断面(箱・管)… Bredt の式 4Am^2 / ∮(ds/t)
  開断面(H・溝・山形)… Σ (1/3) l t^3（薄肉）
出典に合わせて式を差し替えられるよう、各関数に式を明記する。
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass


@dataclass
class Props:
    A: float
    Iy: float
    Iz: float
    J: float
    cy: float = 0.0   # 図心（基準からのオフセット、必要時）
    cz: float = 0.0
    Zy: float = 0.0   # 断面係数 = Iy / (z方向の最大縁距離)
    Zz: float = 0.0   # 断面係数 = Iz / (y方向の最大縁距離)

    def as_tuple(self):
        return (self.A, self.Iy, self.Iz, self.J)

    def full_tuple(self):
        return (self.A, self.Iy, self.Iz, self.J, self.Zy, self.Zz)


# ---- 矩形の集まりから A・図心・Iy・Iz を求める汎用ヘルパ ----
class _Rect:
    __slots__ = ("wy", "hz", "cy", "cz")

    def __init__(self, wy, hz, cy, cz):
        self.wy = wy    # 幅（y 方向）
        self.hz = hz    # せい（z 方向）
        self.cy = cy    # 図心 y
        self.cz = cz    # 図心 z


def _compose(rects):
    A = sum(r.wy * r.hz for r in rects)
    cy = sum(r.wy * r.hz * r.cy for r in rects) / A
    cz = sum(r.wy * r.hz * r.cz for r in rects) / A
    Iz = sum(r.hz * r.wy ** 3 / 12 + r.wy * r.hz * (r.cy - cy) ** 2 for r in rects)
    Iy = sum(r.wy * r.hz ** 3 / 12 + r.wy * r.hz * (r.cz - cz) ** 2 for r in rects)
    cymax = max(abs(r.cy + s * r.wy / 2 - cy) for r in rects for s in (-1, 1))
    czmax = max(abs(r.cz + s * r.hz / 2 - cz) for r in rects for s in (-1, 1))
    Zz = Iz / cymax if cymax else 0.0
    Zy = Iy / czmax if czmax else 0.0
    return A, Iy, Iz, cy, cz, Zy, Zz


def _J_open_thin(segments):
    """開断面の薄肉ねじり定数 Σ (1/3) l t^3。segments=[(長さ, 厚), ...]"""
    return sum(l * t ** 3 for l, t in segments) / 3.0


# ================= 中実 =================
def rectangle(b, h):
    """中実矩形。b=幅(y), h=せい(z)。J は Roark/便覧の近似式。"""
    A = b * h
    Iz = h * b ** 3 / 12
    Iy = b * h ** 3 / 12
    a, bb = max(b, h) / 2, min(b, h) / 2       # 長半辺 a、短半辺 b
    # J = a b^3 (16/3 - 3.36 (b/a)(1 - b^4/(12 a^4)))  （中実矩形、便覧）
    J = a * bb ** 3 * (16 / 3 - 3.36 * (bb / a) * (1 - (bb ** 4) / (12 * a ** 4)))
    return Props(A, Iy, Iz, J, Zy=Iy / (h / 2), Zz=Iz / (b / 2))


def circle(d):
    r = d / 2
    A = math.pi * r ** 2
    I = math.pi * d ** 4 / 64
    J = math.pi * d ** 4 / 32
    return Props(A, I, I, J, Zy=I / r, Zz=I / r)


def pipe(D, t):
    """円形鋼管。D=外径, t=肉厚。"""
    d = D - 2 * t
    A = math.pi / 4 * (D ** 2 - d ** 2)
    I = math.pi / 64 * (D ** 4 - d ** 4)
    J = math.pi / 32 * (D ** 4 - d ** 4)   # 閉断面＝極二次モーメント
    return Props(A, I, I, J, Zy=I / (D / 2), Zz=I / (D / 2))


# ================= 箱（閉断面） =================
def box(H, B, tw, tf=None):
    """角形鋼管。H=せい, B=幅, tw=ウェブ(縦板)厚, tf=フランジ(横板)厚（省略時 tw）。"""
    tf = tf if tf is not None else tw
    A = B * H - (B - 2 * tw) * (H - 2 * tf)
    Iz = (H * B ** 3 - (H - 2 * tf) * (B - 2 * tw) ** 3) / 12
    Iy = (B * H ** 3 - (B - 2 * tw) * (H - 2 * tf) ** 3) / 12
    # Bredt（単室閉断面）: 中心線で囲む面積 Am、周 ∮ ds/t
    bm = B - tw
    hm = H - tf
    Am = bm * hm
    loop = 2 * (bm / tf + hm / tw)
    J = 4 * Am ** 2 / loop
    return Props(A, Iy, Iz, J, Zy=Iy / (H / 2), Zz=Iz / (B / 2))


# ================= 開断面 =================
def h_section(H, B, tw, tf):
    """H/I 形。H=せい, B=フランジ幅, tw=ウェブ厚, tf=フランジ厚。ウェブは z 方向。"""
    hw = H - 2 * tf
    rects = [
        _Rect(B, tf, 0, (H - tf) / 2),     # 上フランジ
        _Rect(B, tf, 0, -(H - tf) / 2),    # 下フランジ
        _Rect(tw, hw, 0, 0),               # ウェブ
    ]
    A, Iy, Iz, cy, cz, Zy, Zz = _compose(rects)
    J = _J_open_thin([(B, tf), (B, tf), (hw, tw)])
    return Props(A, Iy, Iz, J, Zy=Zy, Zz=Zz)


def tee(H, B, tw, tf):
    """T 形。フランジが上（+z 側）。"""
    hw = H - tf
    rects = [
        _Rect(B, tf, 0, hw + tf / 2),
        _Rect(tw, hw, 0, hw / 2),
    ]
    A, Iy, Iz, cy, cz, Zy, Zz = _compose(rects)
    J = _J_open_thin([(B, tf), (hw, tw)])
    return Props(A, Iy, Iz, J, cz=cz, Zy=Zy, Zz=Zz)


def channel(H, B, tw, tf):
    """溝形鋼（ホット）。背(ウェブ)が y=0 側、フランジが +y に出る。"""
    hw = H - 2 * tf
    rects = [
        _Rect(B, tf, B / 2, (H - tf) / 2),
        _Rect(B, tf, B / 2, -(H - tf) / 2),
        _Rect(tw, hw, tw / 2, 0),
    ]
    A, Iy, Iz, cy, cz, Zy, Zz = _compose(rects)
    J = _J_open_thin([(B, tf), (B, tf), (hw, tw)])
    return Props(A, Iy, Iz, J, cy=cy, Zy=Zy, Zz=Zz)


def lip_channel(H, B, C, t):
    """リップ溝形鋼（軽溝形、冷間成形）C-HxBxCxt。板厚一定 t、薄肉中心線で計算。"""
    # 中心線寸法
    h = H - t          # ウェブ中心線長
    b = B - t          # フランジ中心線長
    c = C - t / 2      # リップ中心線長
    rects = [
        _Rect(t, H, t / 2, 0),                      # ウェブ（縦）
        _Rect(b, t, t + b / 2, (H - t) / 2),        # 上フランジ
        _Rect(b, t, t + b / 2, -(H - t) / 2),       # 下フランジ
        _Rect(t, c, B - t / 2, (H - t) / 2 - c / 2),   # 上リップ（下向き）
        _Rect(t, c, B - t / 2, -(H - t) / 2 + c / 2),  # 下リップ（上向き）
    ]
    A, Iy, Iz, cy, cz, Zy, Zz = _compose(rects)
    J = _J_open_thin([(h, t), (b, t), (b, t), (c, t), (c, t)])
    return Props(A, Iy, Iz, J, cy=cy, Zy=Zy, Zz=Zz)


def angle(A_leg, B_leg, t):
    """等辺・不等辺山形鋼。A_leg=z方向脚長, B_leg=y方向脚長, t=厚。"""
    rects = [
        _Rect(t, A_leg, t / 2, A_leg / 2),       # 縦脚
        _Rect(B_leg - t, t, t + (B_leg - t) / 2, t / 2),  # 横脚
    ]
    A, Iy, Iz, cy, cz, Zy, Zz = _compose(rects)
    J = _J_open_thin([(A_leg, t), (B_leg - t, t)])
    return Props(A, Iy, Iz, J, cy=cy, cz=cz, Zy=Zy, Zz=Zz)


# ================= 名前からの寸法読み取り（簡易） =================
def from_name(shape, dims):
    """shape コードと寸法列から Props。dims は数値のリスト。"""
    s = shape.upper()
    d = [float(x) for x in dims]
    if s in ("SB", "RECT", "RECTANGLE"):
        return rectangle(d[0], d[1])
    if s in ("SR", "SOLIDROUND", "CIRCLE"):
        return circle(d[0])
    if s in ("P", "PIPE"):
        return pipe(d[0], d[1])
    if s in ("B", "BOX", "TUBE"):
        return box(d[0], d[1], d[2], d[3] if len(d) > 3 else None)
    if s in ("H", "I"):
        return h_section(d[0], d[1], d[2], d[3])
    if s in ("T", "TEE"):
        return tee(d[0], d[1], d[2], d[3])
    if s in ("C", "CHANNEL"):
        return channel(d[0], d[1], d[2], d[3])
    if s in ("CC", "LIPC", "LIPCHANNEL"):
        return lip_channel(d[0], d[1], d[2], d[3])
    if s in ("L", "ANGLE"):
        return angle(d[0], d[1], d[2])
    raise ValueError(f"形状 {shape} は未対応です")


# 断面名の接頭辞 → 形状コード
_PREFIX = {
    "C": "CC", "L": "L", "H": "H", "I": "H", "P": "P", "T": "T",
    "□": "B", "角": "B", "BOX": "B", "RHS": "B", "SHS": "B",
    "○": "P", "φ": "P", "PIPE": "P", "STK": "P",
    "SB": "SB", "FB": "SB", "PL": "SB", "RECT": "SB",
}


def parse_name(name):
    """断面名から (形状コード, 寸法リスト) を返す。例 'C-100x50x20x3.2' → ('CC',[100,50,20,3.2])。

    読めない名前（HV1 など）は ValueError。
    """
    base = name.split("_", 1)[0].strip()               # 末尾の _ラベル を除く
    m = re.match(r"^([^\d\-\s×xX*]+)[\-\s]?(.*)$", base)
    if not m:
        raise ValueError(f"断面名を解釈できません: {name!r}")
    prefix = m.group(1).strip()
    shape = _PREFIX.get(prefix.upper(), _PREFIX.get(prefix))
    if shape is None:
        raise ValueError(f"断面名の接頭辞 {prefix!r} が不明: {name!r}")
    nums = re.findall(r"\d+(?:\.\d+)?", m.group(2))
    if not nums:
        raise ValueError(f"断面名に寸法がありません: {name!r}")
    return shape, [float(x) for x in nums]


def auto(name):
    """断面名から Props を計算する。読めなければ ValueError。"""
    shape, dims = parse_name(name)
    return from_name(shape, dims)


# ================= Gen NX の SECTION 行（形状コード＋寸法）から =================
def _db_dims(shape, dbname):
    """DB 断面名（例 'L 50x4'、'B 50x50x3.2'、'SR 20'、'H 400x200x8/13'）→ 寸法リスト。"""
    nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", dbname)]
    s = shape.upper()
    if s == "L" and len(nums) == 2:          # 等辺山形 L 50x4 → 50x50x4
        nums = [nums[0], nums[0], nums[1]]
    if s == "B" and len(nums) == 3:          # 角形鋼管 B 50x50x3.2
        nums = nums + [nums[2]]
    if s == "CC" and len(nums) == 4:         # C 100x50x20x3.2 → H,B,C,t
        return nums
    return nums


def from_mgt_section_row(row):
    """Gen NX の *SECTION 1 行目（DBUSER）から Props。
    書式: iSEC, TYPE, SNAME, [OFFSET 7 欄], bSD, bWE, SHAPE, 1|2, …
      1 → DB, DB断面名 / 2 → 寸法 D1, D2, …（形状ごとの順序は Gen NX と同じ）
    断面名ではなく形状コードと寸法で計算する（名前と中身が違う断面があるため）。"""
    r = [x.strip() for x in row]
    if len(r) < 14 or r[1].upper() != "DBUSER":
        raise ValueError("DBUSER 行ではありません")
    shape, kind = r[12].upper(), r[13]
    if kind == "1":
        dims = _db_dims(shape, r[15] if len(r) > 15 else "")
        if shape == "CC":
            return lip_channel(dims[0], dims[1], dims[2], dims[3])
    else:
        d = [float(x) if x else 0.0 for x in r[14:24]]
        if shape == "CC":                    # H, B, t, (r), C
            return lip_channel(d[0], d[1], d[4], d[2])
        if shape == "H":                     # H, B1, tw, tf1, B2, tf2
            return h_section(d[0], d[1], d[2], d[3])
        if shape == "B":                     # H, B, tw, tf
            return box(d[0], d[1], d[2], d[3] or d[2])
        if shape == "L":                     # H, B, tw, tf
            return angle(d[0], d[1], d[2])
        if shape == "C":                     # H, B1, tw, tf1
            return channel(d[0], d[1], d[2], d[3])
        dims = d
    return from_name(shape, [x for x in dims if x] if shape in ("SR", "P", "SB") else dims)
