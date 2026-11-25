"""Gen NX が計算する断面性能（/ope/SECTPROP）と自作（section_props）を形状ごとに比べる。
実行: python -I tools/check_sections.py [--push]   --push: Gen NX を新規にして断面を送る（N, mm）
結果は tests/data/gennx_sectprop.json に保存（テストで使う）。
"""
import json, os, sys
sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver.project import section_from_input  # noqa: E402

# (形状, 入力寸法 dims は project.section_from_input の並び)
CASES = [
    ("H", [600, 200, 11, 17]), ("H", [400, 200, 8, 13]), ("H", [300, 300, 10, 15]), ("H", [150, 75, 5, 7]),
    ("B", [400, 400, 16, 16]), ("B", [300, 200, 9, 12]), ("B", [100, 100, 3.2, 3.2]),
    ("P", [216.3, 8.2]), ("P", [48.6, 2.3]),
    ("SB", [600, 300]), ("SB", [100, 400]), ("SR", [50]),
    ("L", [50, 50, 4]), ("L", [100, 75, 7]),
    ("C", [150, 75, 6.5, 10]), ("C", [100, 50, 5, 7.5]),
    ("CC", [100, 50, 20, 3.2]), ("CC", [150, 65, 20, 2.3]),
    ("T", [200, 200, 8, 12]), ("T", [100, 150, 6, 9]),
]
PATH = os.path.join(ROOT, "tests", "data", "gennx_sectprop.json")


def mine(shape, dims):
    p, sh = section_from_input({"shape": shape, "dims": dims, "shear": True})
    return p, sh


if __name__ == "__main__":
    if "--push" in sys.argv:
        from framesolver.gennx import GenNX
        g = GenNX(timeout=120)
        g.call("POST", "/doc/NEW", {"Argument": {}})
        g.call("PUT", "/db/UNIT", {"Assign": {"1": {"FORCE": "N", "DIST": "MM", "HEAT": "KJ", "TEMPER": "C"}}})
        secs = {}
        for i, (shape, dims) in enumerate(CASES, start=1):
            _, (sh, vs) = mine(shape, dims)
            secs[str(i)] = {"SECTTYPE": "DBUSER", "SECT_NAME": f"{shape}-{'x'.join(map(str, dims))}",
                            "SECT_BEFORE": {"OFFSET_PT": "CC", "OFFSET_CENTER": 0, "USER_OFFSET_REF": 0, "HORZ_OFFSET_OPT": 0,
                                            "USERDEF_OFFSET_YI": 0, "USERDEF_OFFSET_ZI": 0, "VERT_OFFSET_OPT": 0,
                                            "USERDEF_OFFSET_YJ": 0, "USERDEF_OFFSET_ZJ": 0, "USE_SHEAR_DEFORM": True,
                                            "USE_WARPING_EFFECT": False, "SHAPE": sh, "DATATYPE": 2, "SECT_I": {"vSIZE": vs}}}
        g.call("POST", "/db/SECT", {"Assign": secs})
        r = g.call("GET", "/ope/SECTPROP", None)["SECTPROP"]
        out = {k: {row[0]: float(row[1]) for row in v["DATA"] if row[1] not in ("",)} for k, v in r.items()}
        out["_sent"] = {k: v["SECT_BEFORE"]["SECT_I"]["vSIZE"] for k, v in secs.items()}
        json.dump(out, open(PATH, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    gx = json.load(open(PATH, encoding="utf-8"))
    keys = [("A", "Area"), ("Iy", "Iyy"), ("Iz", "Izz"), ("J", "Ixx"), ("Asy", "Asy"), ("Asz", "Asz")]
    print(f"{'断面':22s}" + "".join(f"{k:>16s}" for k, _ in keys))
    for i, (shape, dims) in enumerate(CASES, start=1):
        p, _ = mine(shape, dims); g = gx.get(str(i), {})
        cells = []
        for k, gk in keys:
            a, b = p[k], g.get(gk, float("nan"))
            d = (a - b) / b * 100 if b else float("nan")
            cells.append(f"{d:+15.4f}%" if abs(d) > 5e-5 else f"{'一致':>15s}")
        print(f"{shape + ' ' + 'x'.join(map(str, dims)):22s}" + "".join(cells))
