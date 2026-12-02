"""Gen NX のテキスト（.mgtx）の読み込み: 床荷重（FLOADTYPE・FLOORLOAD）、荷重ケースの種類、断面の「せん断変形を考慮」(bSD)。
書式は Gen NX 9.8 の書き出しと同じ（木造の実案件ファイルで確かめた。ファイルは公開リポジトリに入れない）。"""
import os
import sys
import tempfile

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from framesolver import solve, project as P  # noqa: E402
from framesolver.mgt_bridge import model_from_mgt  # noqa: E402

ok = 0


def check(cond, msg):
    global ok
    if not cond:
        raise AssertionError(msg)
    ok += 1
    print("OK", msg)


MGTX = """;---------------------------------------------------------------------------
;  MIDAS GEN NX Text(MGTX) File.
;---------------------------------------------------------------------------
*VERSION
   9.8.0
*UNIT    ; Unit System
   KN   , MM, KJ, C
*NODE    ; Nodes
     1, 0, 0, 0
     2, 6000, 0, 0
     3, 6000, 4000, 0
     4, 0, 4000, 0
     5, 0, 0, 3000
     6, 6000, 0, 3000
     7, 6000, 4000, 3000
     8, 0, 4000, 3000
*ELEMENT    ; Elements
     1, BEAM  ,   32,    44,     1,     5,     0,     0
     2, BEAM  ,   32,    44,     2,     6,     0,     0
     3, BEAM  ,   32,    44,     3,     7,     0,     0
     4, BEAM  ,   32,    44,     4,     8,     0,     0
     5, BEAM  ,   32,    44,     5,     6,     0,     0
     6, BEAM  ,   32,    44,     6,     7,     0,     0
     7, BEAM  ,   32,    44,     7,     8,     0,     0
     8, BEAM  ,   32,    44,     8,     5,     0,     0
*MATERIAL    ; Material
   32, USER , E70               , 0, 0, , C, NO, 0, 2,  7.0000e+00,   0.4,  0.0000e+00, 6e-09,     0
*SECTION    ; Section
   44, DBUSER    , 105x180           , CC, 0, 0, 0, 0, 0, 0, YES, NO, SB , 2, 180, 105, 0, 0, 0, 0, 0, 0, 0, 0
*STLDCASE    ; Static Load Cases
   DL2  , D , 仕上げ
   LL   , L , 積載荷重
*CONSTRAINT    ; Supports
   1to4, 111111,
*FLOADTYPE    ; Define Floor Load Type
   L1_屋根, 屋根
   DL2, -8e-07, NO, LL, -6e-07, NO
*FLOORLOAD    ; Floor Loads
   L1_屋根, 2, 0, 0, 0, 0, GZ, NO, 屋根, NO, NO, , 5, 6, 7, 8
*ENDDATA
"""

d = tempfile.mkdtemp()
p = os.path.join(d, "t.mgtx")
open(p, "wb").write(MGTX.encode("cp932"))
m, rep = model_from_mgt(p, strict=False)
m = P.adopt(m)
check(len(m.nodes) == 8 and len(m.elements) == 8 and not rep["missing_section"], "節点・要素・断面を読む")
check(m.case_defs["LL"]["type"] == "L" and m.case_defs["DL2"]["desc"] == "仕上げ", "荷重ケースの種類と説明")
check(abs(m.floor_types["L1_屋根"]["items"][0][1] - (-8e-04)) < 1e-12, "床荷重タイプ（kN/mm2 → N/mm2 に換算: -0.8 kN/m2）")
check(len(m.floor_loads) == 1 and m.floor_loads[0]["dist"] == 2 and m.floor_loads[0]["nodes"] == [5, 6, 7, 8], "床荷重の指定（2 方向、4 節点）")
s = m.sections[44]
check(abs(s.Iy - 105 * 180 ** 3 / 12) < 1e-6 and s.Asy > 0 and s.Asz > 0, "矩形 [H, B] = [180, 105] とせん断変形の考慮（bSD=YES）")
check(m.section_shapes[44][0] == "SB", "断面の形を覚える（隠線除去表示）")
R = solve(m)
check(abs(sum(R["DL2"].reactions.values())[2] - 0.8e-3 * 6000 * 4000) < 1e-3, "床荷重の合計 = 0.8 kN/m2 × 6 m × 4 m（反力の合計）")
check(abs(sum(R["LL"].reactions.values())[2] - 0.6e-3 * 6000 * 4000) < 1e-3, "積載の床荷重も同じく")
print(f"\n全 {ok} 項目 OK。")
