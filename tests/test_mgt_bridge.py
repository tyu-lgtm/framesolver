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
SAMPLE = os.path.join(SHARED := os.path.join(os.path.expanduser("~"), "OpenBot", "Shared"), "midasfile", "samples", "sample1.mgt")
if os.path.exists(SAMPLE):
    ms, rep = model_from_mgt(SAMPLE, strict=False)
    check(len(ms.nodes) == 2369, f"実サンプル 節点 {len(ms.nodes)}")
    check(len(ms.supports) > 0, f"実サンプル 支点 {len(ms.supports)}")
    check(len(ms.sections) == 12, f"断面の形状欄から自動計算 {len(ms.sections)}/12")
    check(not rep["section_name_failed"], "諸元を取れない断面なし")
    import math as _m
    s6 = ms.sections[6]      # 名前は C-100x50x20x2.3 だが中身は L 50x4（DB）
    check(abs(s6.A - (50 * 4 + 46 * 4)) < 1e-6, f"名前と中身が違う断面6は中身(L-50x4)で計算 A={s6.A}")
    check(abs(ms.sections[31].A - _m.pi * 12 ** 2 / 4) < 1e-6, "丸鋼 SR12（寸法欄）A=πd²/4")
    check(rep.get("releases", 0) > 2000, f"端部解放 {rep.get('releases')} 件を読込")
    check(rep.get("partial_fixity", 0) == 229, f"半剛接（固定度）{rep.get('partial_fixity')} 件")
    check(ms.selfweight.get("DL1") == (0.0, 0.0, -1.0), "自重 DL1 (0,0,-1)")
    check(set(ms.combos) == {"TL", "TL+EX", "TL+EY"}, f"荷重組合せ {sorted(ms.combos)}")
    print("  実サンプル 要素種別:", rep["element_types"])
    print("  自動計算できた断面:", sorted(ms.sections))
else:
    print("  （実サンプルMGTが見つからないのでスキップ）")

print(f"\n全 {ok} 項目 OK。一時フォルダ: {TMP}")
