"""MGT→Model の橋渡しを、自作の小さな MGT と実サンプルで確かめる。
実行: python -I tests/test_mgt_bridge.py
"""
import os
import sys
import tempfile

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import Model, solve  # noqa: E402
from framesolver.mgt_bridge import model_from_mgt  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    assert cond, msg
    ok += 1
    print("OK", msg)


# USER 材料（E, nu 明示）と単純な門形ラーメンの最小 MGT を手書き
E, nu = 205000.0, 0.3
A, Iy, Iz, J = 1.0e4, 5.0e7, 8.0e7, 1.0e6
H, W, P = 3000.0, 4000.0, 10000.0   # 柱高, スパン, 水平荷重

MGT = f"""*UNIT
   N , MM, KJ, C
*MATERIAL
   1, USER , steel, 0, 0, , C, NO, 0, 2, {E:.6e}, {nu}, 1.2e-05, 0, 0
*SECTION
   1, VALUE, S1, CC, 0,0,0, 2, 0,0,0,0,0,0,0,0, 0
*NODE
   1, 0, 0, 0
   2, 0, 0, {H}
   3, {W}, 0, {H}
   4, {W}, 0, 0
*ELEMENT
   1, BEAM, 1, 1, 1, 2, 0, 0
   2, BEAM, 1, 1, 2, 3, 0, 0
   3, BEAM, 1, 1, 3, 4, 0, 0
*CONSTRAINT
   1 4, 111111,
*USE-STLD, EX
*CONLOAD
   2, {P}, 0, 0, 0, 0, 0, ,
*ENDDATA
"""

TMP = tempfile.mkdtemp(prefix="mgtbridge_")
path = os.path.join(TMP, "portal.mgt")
open(path, "wb").write(MGT.encode("cp932"))

# VALUE 断面の自動読取は未実装なので section_props で諸元を与える
m, report = model_from_mgt(path, section_props={1: (A, Iy, Iz, J)})
check(len(m.nodes) == 4, "節点4")
check(len(m.elements) == 3, "要素3")
check(report["skipped_elements"] == 0, "飛ばした要素なし")
check(1 in m.materials and abs(m.materials[1].E - E) < 1, "USER材料のEを自動読取")
r = solve(m)["EX"]

# 同じ門形を直接組んで比較（完全一致するはず）
d = Model()
for nid, xyz in {1: (0, 0, 0), 2: (0, 0, H), 3: (W, 0, H), 4: (W, 0, 0)}.items():
    d.add_node(nid, *xyz)
d.add_material(1, E, nu=nu)
d.add_section(1, A, Iy, Iz, J)
d.add_element(1, 1, 2, 1, 1, "BEAM")
d.add_element(2, 2, 3, 1, 1, "BEAM")
d.add_element(3, 3, 4, 1, 1, "BEAM")
d.set_support(1, "111111")
d.set_support(4, "111111")
d.add_nodal_load("EX", 2, fx=P)
rd = solve(d)["EX"]

import numpy as np  # noqa: E402
for nid in (2, 3):
    check(np.allclose(r.displacement(nid), rd.displacement(nid)),
          f"節点{nid}の変位が直接組みと一致")
check(np.allclose(r.reaction(1), rd.reaction(1)), "支点1の反力が一致")
# 水平反力の総和 = 水平荷重
tot = r.reaction(1)[0] + r.reaction(4)[0]
check(abs(tot + P) < 1e-6, "水平反力の総和 = -水平荷重（釣り合い）")

# 実サンプル MGT の地形が読めるか（諸元なしで strict=False、要素は飛ばされる）
SAMPLE = os.path.join(SHARED := r"C:\Users\拓真\OpenBot\Shared", "midasfile", "samples", "sample1.mgt")
if os.path.exists(SAMPLE):
    ms, rep = model_from_mgt(SAMPLE, strict=False)
    check(len(ms.nodes) == 2369, f"実サンプル 節点 {len(ms.nodes)}")
    check(len(ms.supports) > 0, f"実サンプル 支点 {len(ms.supports)}")
    check(len(ms.sections) == 9, f"断面名から自動計算 {len(ms.sections)}/12（寸法入りC・L・箱）")
    check(set(rep["section_name_failed"]) == {31, 33, 99},
          "寸法が名前に無い3断面(HV1,V1,ダミー)は要・手入力/表")
    print("  実サンプル 要素種別:", rep["element_types"])
    print("  自動計算できた断面:", sorted(ms.sections))
else:
    print("  （実サンプルMGTが見つからないのでスキップ）")

print(f"\n全 {ok} 項目 OK。一時フォルダ: {TMP}")
