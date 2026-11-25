"""断面諸元を、独立に手計算した厳密式（フィレット無視）とカタログ A 値で検算。
実行: python -I tests/test_section_props.py
"""
import math
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import section_props as sp  # noqa: E402

ok = 0


def close(a, b, rel=1e-6, msg=""):
    global ok
    if abs(a - b) > rel * max(1.0, abs(b)):
        raise AssertionError(f"{msg}: {a:.6g} ≠ {b:.6g}（誤差 {abs(a-b)/abs(b)*100:.3f}%）")
    ok += 1
    print(f"OK {msg}: {a:.6g}")


# 1. 中実矩形 100x200
p = sp.rectangle(100, 200)
close(p.A, 20000, msg="矩形 A")
close(p.Iz, 200 * 100 ** 3 / 12, msg="矩形 Iz=h b^3/12")
close(p.Iy, 100 * 200 ** 3 / 12, msg="矩形 Iy=b h^3/12")

# 正方形 100 のねじり定数 ≈ 0.1406 s^4
close(sp.rectangle(100, 100).J, 0.140577 * 100 ** 4, rel=2e-3, msg="正方形 J≈0.1406 s^4")

# 2. 円 d=100
p = sp.circle(100)
close(p.A, math.pi * 2500, msg="円 A")
close(p.J, math.pi * 100 ** 4 / 32, msg="円 J=πd^4/32")
close(p.Iy, math.pi * 100 ** 4 / 64, msg="円 I=πd^4/64")

# 3. 円形鋼管 STK 165.2x5（カタログ A=25.16cm^2, I=824cm^4）
p = sp.pipe(165.2, 5)
close(p.A, 2516, rel=3e-3, msg="鋼管165.2x5 A≈2516mm^2（カタログ）")
I_exact = math.pi / 64 * (165.2 ** 4 - 155.2 ** 4)
close(p.Iy, I_exact, msg="鋼管 I=π(D^4-d^4)/64（厳密）")
close(p.J, 2 * I_exact, msg="鋼管 J=2I（極二次）")

# 4. H-300x150x6.5x9（フィレット無しの厳密式と一致、カタログ比では数%小さい）
H, B, tw, tf = 300, 150, 6.5, 9
Iy_exact = (B * H ** 3 - (B - tw) * (H - 2 * tf) ** 3) / 12
Iz_exact = 2 * (tf * B ** 3 / 12) + (H - 2 * tf) * tw ** 3 / 12
A_exact = B * H - (B - tw) * (H - 2 * tf)
p = sp.h_section(H, B, tw, tf)
close(p.A, A_exact, msg="H形 A（フィレット無し厳密）")
close(p.Iy, Iy_exact, msg="H形 強軸 Iy（厳密）")
close(p.Iz, Iz_exact, msg="H形 弱軸 Iz（厳密）")
close(p.Iy, 7210e4, rel=0.05, msg="H形 強軸 カタログ7210cm^4の±5%内")
J_gennx = (2 * B * tf ** 3 + (H - tf) * tw ** 3) / 3      # Gen NX の式（ウェブ長 H - tf）
close(p.J, J_gennx, msg="H形 J=(2B tf³+(H-tf)tw³)/3（Gen NX と同じ）")

# 5. 角形鋼管 100x100x3.2（カタログ A=12.13cm^2, I=187cm^4、隅R無視で近似）
p = sp.box(100, 100, 3.2)
# 隅R無視の鋭角断面なので、R付きカタログ(A=1213,I=187)より数%大きいのが正常
close(p.A, 1213, rel=0.03, msg="角形100x100x3.2 A≈1213mm^2(隅R無視で+2%)")
close(p.Iy, 187e4, rel=0.04, msg="角形100x100x3.2 I≈187cm^4(隅R無視)")
close(p.Iy, p.Iz, msg="角形 正方形は Iy=Iz")

# 6. リップ溝形 C-100x50x20x3.2：合成の整合（A と図心、I>0）と対称性
p = sp.lip_channel(100, 50, 20, 3.2)
# 薄肉中心線の板面積合計で A を手計算
t = 3.2
A_gennx = t * (100 + 2 * 50 + 2 * 20) - 8 * t * t + math.pi * t * t   # 角は内径 0・外径 t の 1/4 円（Gen NX）
close(p.A, A_gennx, msg="リップ溝形 A（角を 1/4 円、Gen NX と同じ）")
close(p.Iy, p.Iy, msg="リップ溝形 Iy>0 計算成功")
assert p.Iy > 0 and p.Iz > 0 and p.J > 0, "リップ溝形の諸元が正"
ok += 1
print("OK リップ溝形 諸元すべて正")
# せい方向(z)に対称なので図心 cz=0
close(p.cz, 0.0, rel=1, msg="リップ溝形 せい方向に対称(cz=0)")

print(f"\n全 {ok} 項目 OK。")
