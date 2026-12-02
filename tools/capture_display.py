"""Gen NX の表示（境界条件・荷重）の見本画像を撮る（view/DISPLAY・view/CAPTURE）。
実行: python -I tools/capture_display.py   （Gen NX に新規モデルを作る）
出力: <作業フォルダ>/gennx_ref/disp_*.png
"""
import importlib.util
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from framesolver import project as P  # noqa: E402
from framesolver.gennx import GenNX  # noqa: E402

OUT = os.path.join(os.path.dirname(ROOT), "gennx_ref")


def build():
    spec = importlib.util.spec_from_file_location("b", os.path.join(ROOT, "tools", "bench_3d.py"))
    b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
    m = b.build()
    A = lambda op, **k: P.apply(m, op, k)  # noqa: E731
    nid = lambda x, y, z: next(k for k, p in m.nodes.items() if p == (x, y, z))  # noqa: E731
    eid = lambda a, c: next(e.id for e in m.elements.values() if {e.n1, e.n2} == {a, c})  # noqa: E731
    g3 = eid(nid(6000, 8000, 7500), nid(12000, 8000, 7500))      # 3F の X 方向の梁
    g2 = eid(nid(6000, 0, 4000), nid(12000, 0, 4000))
    A("case_set", name="BL", type="L")
    A("beam_load", lc="BL", ids=[g3], type="UNIFORM", w=-10, dir="global_z")
    A("beam_load", lc="BL", ids=[g2], type="POINT", a=2000, w=-30000, dir="global_z")
    A("beam_load", lc="BL", ids=[g2], type="LINEAR", a=3000, b=6000, w=-5, w2=-15, dir="global_z")
    A("nodal_load", lc="BL", ids=[nid(12000, 0, 7500)], f=[0, 0, -20000, 0, 0, 0])
    A("nodal_load", lc="BL", ids=[nid(0, 8000, 7500)], f=[15000, 0, 0, 0, 0, 0])
    A("offset_set", ids=[g3, g2], type="ELEMENT", i=[0, 300], j=[0, 300])
    return m


def cap(g, name, display, lc=None, angle=(30, 25)):
    arg = {"EXPORT_PATH": os.path.join(OUT, f"disp_{name}.png"), "WIDTH": 1600, "HEIGHT": 1000, "SET_MODE": "pre",
           "ANGLE": {"HORIZONTAL": angle[0], "VERTICAL": angle[1]}, "DISPLAY": display}
    if lc:
        display.setdefault("LOAD", {})["CASE_SELECTION"] = {"TYPE": "ST", "NAME": lc}
    print(name, g.call("POST", "/view/CAPTURE", {"Argument": arg}))


OFF = {"NODE": {"NODE": True, "NODE_NUMBER": False}, "BOUNDARY": {k: False for k in (
    "SUPPORT", "POINT_SPRING_SUPPORT", "BEAM_END_RELEASE_SYMBOL", "BEAM_END_RELEASE_DIGIT", "BEAM_END_OFFSET_SYMBOL",
    "BEAM_END_OFFSET_DIGIT", "RIGID_LINK", "STORY_DIAPHRAGM")},
    "LOAD": {k: False for k in ("NODAL_LOAD", "BEAM_LOAD", "FLOOR_LOAD", "FLOOR_LOAD_NAME", "FLOOR_LOAD_AREA")}}


def disp(**kw):
    import copy
    d = copy.deepcopy(OFF)
    for grp, items in kw.items():
        d.setdefault(grp, {}).update(items)
    return d


if __name__ == "__main__":
    g = GenNX(timeout=300)
    if g.table("NODE"):
        g.call("POST", "/doc/NEW", {"Argument": {}})
    g.push_model(build())
    os.makedirs(OUT, exist_ok=True)
    cap(g, "boundary", disp(BOUNDARY={"SUPPORT": True, "POINT_SPRING_SUPPORT": True, "BEAM_END_RELEASE_SYMBOL": True,
                                      "BEAM_END_OFFSET_SYMBOL": True, "RIGID_LINK": True, "STORY_DIAPHRAGM": True}))
    cap(g, "release_digit", disp(BOUNDARY={"BEAM_END_RELEASE_SYMBOL": True, "BEAM_END_RELEASE_DIGIT": True, "BEAM_END_OFFSET_DIGIT": True}))
    val = {"LOAD_VALUE": {"FORMAT": "Fixed", "PLACE": 2}}
    cap(g, "floor_dl", disp(LOAD=dict(FLOOR_LOAD=True, FLOOR_LOAD_NAME=True, **val)), lc="DL")
    cap(g, "floor_area", disp(LOAD=dict(FLOOR_LOAD=True, FLOOR_LOAD_AREA=True, **val)), lc="LL")
    cap(g, "beam_nodal", disp(LOAD=dict(NODAL_LOAD=True, BEAM_LOAD=True, **val)), lc="BL")
    cap(g, "nodal_ex", disp(LOAD=dict(NODAL_LOAD=True, **val)), lc="EX")
    cap(g, "beam_front", disp(LOAD=dict(NODAL_LOAD=True, BEAM_LOAD=True, **val)), lc="BL", angle=(0, 0))
