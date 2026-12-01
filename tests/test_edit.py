"""編集コマンド（Gen NX の 節点/要素 メニュー）の検算。単位 N, mm。
実行: python -I tests/test_edit.py
"""
import os
import sys

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402
from framesolver import project as P  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


def base():
    m = Model()
    P.apply(m, "material_set", {"name": "S", "E": 205000, "nu": 0.3, "density": 7.85e-9})
    P.apply(m, "section_set", {"name": "H", "shape": "H", "dims": [400, 200, 8, 13]})
    return m


def at(m, x, y, z):
    return next((k for k, p in m.nodes.items() if np.allclose(p, (x, y, z), atol=1e-6)), None)


# 回転コピー（z 軸、原点まわり 90°×3）
m = base(); P.apply(m, "node_add", {"coords": [[1000, 0, 0]]})
P.apply(m, "node_transform", {"ids": [1], "kind": "rotate", "axis": "z", "angle": 90, "n": 3})
check(all(at(m, *p) for p in [(0, 1000, 0), (-1000, 0, 0), (0, -1000, 0)]), "節点回転 90°×3（右手の法則）")
P.apply(m, "node_transform", {"ids": [1], "kind": "rotate", "axis": "z", "how": "any", "angles": "45, 2@10"})
check(at(m, 1000 * np.cos(np.radians(65)), 1000 * np.sin(np.radians(65)), 0) is not None, "任意角度 45, 2@10 → 累積 65°")

# ミラー（y-z 平面 x=5000）
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [3000, 0, 0]]})
P.apply(m, "elem_add", {"pairs": [[1, 2]], "mat": 1, "sec": 1})
P.apply(m, "elem_transform", {"ids": [1], "kind": "mirror", "plane": "yz", "c": 5000})
check(at(m, 10000, 0, 0) and at(m, 7000, 0, 0) and len(m.elements) == 2, "要素ミラー（y-z 平面 x=5000）")

# 任意間隔コピー（y 方向 2@3000, 4000）
P.apply(m, "elem_transform", {"ids": [1], "kind": "translate", "how": "any", "axis": "y", "dists": "2@3000, 4000"})
check(all(at(m, 0, y, 0) for y in (3000, 6000, 10000)), "要素コピー 任意間隔 2@3000, 4000")

# 要素移動は節点を新しく作る（Gen NX と同じ）。残った自由節点は削除
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [3000, 0, 0], [6000, 0, 0]]})
P.apply(m, "elem_add", {"pairs": [[1, 2], [2, 3]], "mat": 1, "sec": 1})
P.apply(m, "elem_transform", {"ids": [1], "kind": "translate", "mode": "move", "dz": 1000})
e1, e2 = m.elements[1], m.elements[2]
check(m.nodes[2] == (3000, 0, 0) and e2.n1 == 2, "要素移動: 共有節点は動かない")
check(m.nodes[e1.n1][2] == 1000 and m.nodes[e1.n2][2] == 1000 and 1 not in m.nodes, "要素移動: 新しい節点へ、自由節点 1 は削除")

# 節点属性のコピー
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0]]})
P.apply(m, "support_set", {"ids": [1], "flags": "111111", "mode": "replace"})
P.apply(m, "nodal_load", {"lc": "P", "ids": [1], "f": [0, 0, -100, 0, 0, 0]})
P.apply(m, "node_transform", {"ids": [1], "kind": "translate", "dx": 1000, "n": 2})
check(len(m.supports) == 3 and sum(1 for k in m.nodal_loads if k[0] == "P") == 3, "節点コピーで支持・節点荷重もコピー")

# 交差点で要素分割（十字）
m = base()
P.apply(m, "elem_add", {"coords": [[[0, 0, 0], [6000, 0, 0]], [[3000, -3000, 0], [3000, 3000, 0]]], "mat": 1, "sec": 1})
P.apply(m, "elem_intersect", {})
check(len(m.elements) == 4 and at(m, 3000, 0, 0), "交差点で要素分割: 十字 → 4 要素、交点に節点")

# コピーした節点が梁の途中に乗ったら分割
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [6000, 0, 0], [2000, -1000, 0]]})
P.apply(m, "elem_add", {"pairs": [[1, 2]], "mat": 1, "sec": 1})
P.apply(m, "node_transform", {"ids": [3], "kind": "translate", "dy": 1000, "n": 1})
check(len(m.elements) == 2, "交差点で要素分割（節点コピー時）")

# 節点マージ
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [3000, 0, 0], [3000.4, 0, 0], [6000, 0, 0]], "merge": False})
P.apply(m, "elem_add", {"pairs": [[1, 2], [3, 4]], "mat": 1, "sec": 1})
P.apply(m, "node_merge", {"tol": 1.0})
check(len(m.nodes) == 3 and m.elements[2].n1 == 2, "節点マージ（許容誤差 1 mm）")

# 要素分割 → 要素マージで元に戻る（荷重・反力も同じ）
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [6000, 0, 0]]})
P.apply(m, "elem_add", {"pairs": [[1, 2]], "mat": 1, "sec": 1})
P.apply(m, "support_set", {"ids": [1], "flags": "111100", "mode": "replace"}); P.apply(m, "support_set", {"ids": [2], "flags": "011100", "mode": "replace"})
P.apply(m, "beam_load", {"lc": "w", "ids": [1], "type": "UNIFORM", "dir": "global_z", "w": -10})
P.apply(m, "beam_load", {"lc": "P", "ids": [1], "type": "POINT", "dir": "global_z", "w": -10000, "a": 2000})
r0 = solve(m)
P.apply(m, "elem_divide", {"ids": [1], "how": "ratio", "ratios": "0.2, 0.3, 0.25"})
check(len(m.elements) == 4 and at(m, 1200, 0, 0) and at(m, 3000, 0, 0) and at(m, 4500, 0, 0), "要素分割（比率 0.2, 0.3, 0.25）")
P.apply(m, "elem_merge", {})
check(len(m.elements) == 1 and len(m.nodes) == 2, "要素マージ → 1 要素")
r1 = solve(m)
for lc in ("w", "P"):
    check(abs(r1[lc].reaction(1)[2] - r0[lc].reaction(1)[2]) < 1e-6, f"分割→マージで反力が同じ（{lc}）")
check(any(b.type == "UNIFORM" for b in m.beam_loads), "マージ後の等分布は全長等分布に戻る")

# 節点分割（2 節点の間、梁があれば分割）
P.apply(m, "node_divide", {"n1": 1, "n2": 2, "n": 3})
check(len(m.nodes) == 4 and len(m.elements) == 3, "節点分割 3 等分（梁も分割）")

# 番号整列: 結果は変わらない
before = solve(m)["w"].reaction(1)[2]
P.apply(m, "renumber", {"target": "node", "order": "XYZ", "start": 101})
P.apply(m, "renumber", {"target": "elem", "order": "XYZ", "start": 11})
check(min(m.nodes) == 101 and min(m.elements) == 11, "番号整列（開始番号）")
left = at(m, 0, 0, 0)
check(abs(solve(m)["w"].reaction(left)[2] - before) < 1e-6, "番号整列のあとも反力が同じ")

# 開始番号
m = base(); P.apply(m, "node_add", {"coords": [[0, 0, 0], [1000, 0, 0]], "nstart": 1001})
check(sorted(m.nodes) == [1001, 1002], "開始節点番号 1001")

# テーブル編集
P.apply(m, "node_edit", {"rows": [[1002, 2000, 0, 0]]})
P.apply(m, "elem_edit", {"rows": [[5, "BEAM", 1, 1, 30, 1001, 1002]]})
check(m.nodes[1002] == (2000, 0, 0) and m.elements[5].angle == 30, "節点テーブル・要素テーブルの編集")

# 自由節点のみ削除
P.apply(m, "node_add", {"coords": [[9000, 0, 0]]})
P.apply(m, "node_delete", {"ids": list(m.nodes), "free_only": True})
check(len(m.nodes) == 2, "節点削除（自由節点のみ）")

# DXF 読み込み（m 単位、ポリライン・ブロック挿入・交差で分割、画層の選択）
DXF = "\n".join([
    "0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "6", "0", "ENDSEC",
    "0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "2", "BAY", "10", "0", "20", "0", "30", "0",
    "0", "LINE", "8", "B", "10", "0", "20", "0", "30", "0", "11", "6", "21", "0", "31", "0", "0", "ENDBLK", "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES",
    "0", "LWPOLYLINE", "8", "B", "90", "2", "70", "0", "38", "4", "10", "0", "20", "0", "10", "6", "20", "0",
    "0", "INSERT", "8", "B", "2", "BAY", "10", "0", "20", "8", "30", "4",
    "0", "LINE", "8", "X", "10", "3", "20", "-1", "30", "4", "11", "3", "21", "1", "31", "4",
    "0", "ENDSEC", "0", "EOF", ""])
m = base()
P.apply(m, "dxf_import", {"content": DXF, "mat": 1, "sec": 1})
check(at(m, 6000, 8000, 4000) is not None and at(m, 3000, 0, 4000) is not None and len(m.elements) == 5,
      "DXF 読み込み（m→mm、ポリライン・ブロック挿入・交差で分割）")
m2 = base()
P.apply(m2, "dxf_import", {"content": DXF, "mat": 1, "sec": 1, "layers": ["X"]})
check(len(m2.elements) == 1, "DXF 画層の選択")

print(f"\n全 {ok} 項目 OK。")
