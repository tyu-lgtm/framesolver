"""MGT（Gen NX テキスト）を読んで framesolver の Model に変換する。

断面諸元（A, Iy, Iz, J）と材料（E, nu）は、
- 引数 section_props / materials で与える（Gen NX の断面特性表・材料表から）か、
- MGT 内の USER 材料・VALUE 断面なら自動で読む。
パラメトリックな DB 断面（H形・角形・C形など）からの諸元自動計算は section_props.py が担当（対応形状のみ）。
"""
from __future__ import annotations

import os
import sys

MIDASFILE_ROOT = r"C:\Users\拓真\OpenBot\Shared\midasfile"
if MIDASFILE_ROOT not in sys.path:
    sys.path.insert(0, MIDASFILE_ROOT)

from midasfile import MidasFile  # noqa: E402
from midasfile.mgt import MgtDocument  # noqa: E402

from .core import Model  # noqa: E402
from . import section_props as sp  # noqa: E402

LINE_TYPES = {"BEAM", "TRUSS", "TENSTR", "COMPTR"}


def auto_sections_from_names(doc: MgtDocument):
    """SECTION の断面名から諸元を自動計算。{sec_id:(A,Iy,Iz,J)} と 読めなかった名前。"""
    out, failed = {}, {}
    sec = doc.find("SECTION")
    if not sec:
        return out, failed
    for row in sec.rows:
        try:
            sid = int(row[0])
        except (ValueError, IndexError):
            continue
        name = row[2].strip() if len(row) > 2 else ""
        try:
            out[sid] = sp.auto(name).full_tuple()   # (A, Iy, Iz, J, Zy, Zz)
        except ValueError as e:
            failed[sid] = f"{name}: {e}"
    return out, failed


def _num(s, default=0.0):
    try:
        return float(str(s).strip())
    except (ValueError, AttributeError):
        return default


def parse_materials(doc: MgtDocument):
    """MATERIAL セクションから {mat_id: (E, nu)} を読む。読めた分だけ返す。"""
    out = {}
    sec = doc.find("MATERIAL")
    if not sec:
        return out
    for r in sec.rows:
        try:
            mid = int(r[0])
        except (ValueError, IndexError):
            continue
        typ = r[1].strip().upper() if len(r) > 1 else ""
        # USER: ... , 2, ELAST, POISN, THERMAL, DEN, MASS  → DATA1 種別 2 の後に弾性係数
        if typ == "USER":
            # "2" の位置を探し、その直後を E, nu とする
            for i in range(2, len(r) - 2):
                if r[i].strip() == "2":
                    E = _num(r[i + 1])
                    nu = _num(r[i + 2], 0.3)
                    if E > 0:
                        out[mid] = (E, nu)
                    break
        elif typ in ("STEEL", "CONC"):
            # 末尾付近に弾性係数（例: ... , NO, 205000）
            nums = [_num(x) for x in r if _num(x, 0) > 1000]
            if nums:
                out[mid] = (max(nums), 0.3)
    return out


def parse_value_sections(doc: MgtDocument):
    """VALUE 型断面から {sec_id: (A, Iy, Iz, J)} を読む。2行目に AREA,ASy,ASz,Ixx,Iyy,Izz。"""
    out = {}
    sec = doc.find("SECTION")
    if not sec:
        return out
    for row in sec.rows:
        if len(row) < 10:
            continue
        try:
            sid = int(row[0])
        except ValueError:
            continue
        # VALUE 断面は TYPE に "VALUE"、諸元が同じ論理行の後半に入る
        if "VALUE" not in [c.strip().upper() for c in row[:3]]:
            continue
        nums = [_num(c) for c in row]
        # AREA, ASy, ASz, Ixx(=J), Iyy, Izz を探す（実装は VALUE 出力に合わせて要調整）
        # ここでは section_props での明示指定を推奨し、自動は控えめに
    return out


def section_props_from_table(path, id_col="iSEC"):
    """Gen NX が書き出した断面特性表（Excel/CSV）から {sec_id:(A,Iy,Iz,J)}。

    列名はヘッダのキーワードで拾う（A / Area、Iyy、Izz、Ixx or J）。
    Gen NX の実際の列名に合わせて必要なら調整する。
    """
    from midasfile import read_table
    t = read_table(path)
    head = [str(h) for h in t["HEAD"]]

    def col(*keys):
        for i, h in enumerate(head):
            hl = h.lower().replace(" ", "")
            if any(k in hl for k in keys):
                return i
        return None

    ci = col("isec", "sect", "id", "番号")
    cA = col("area", "断面積") or col("a")
    cIy = col("iyy", "iy")
    cIz = col("izz", "iz")
    cJ = col("ixx", "ij", "j", "ねじり")
    out = {}
    for r in t["DATA"]:
        try:
            sid = int(float(r[ci]))
        except (ValueError, TypeError, IndexError):
            continue
        try:
            out[sid] = (float(r[cA]), float(r[cIy]), float(r[cIz]), float(r[cJ]))
        except (ValueError, TypeError, IndexError):
            continue
    return out


def model_from_mgt(path, section_props=None, materials=None, load_cases=None,
                   strict=True, auto_sections=True):
    """MGT から Model を作る。

    section_props: {sec_id: (A, Iy, Iz, J)}（Gen NX 断面特性表などから。最優先）
    materials:     {mat_id: (E, nu)}（省略時は MGT から読める分のみ）
    auto_sections: True なら断面名から諸元を自動計算（section_props で上書き可）。
    strict=True なら、材料・断面が欠けている要素があるとエラー。
    返り値: (model, report)  report に未対応・欠落の情報。
    """
    mf = MidasFile(path)
    doc = mf.doc
    m = Model(name=os.path.basename(path))
    report = {"missing_material": set(), "missing_section": set(),
              "skipped_elements": 0, "element_types": {}, "section_name_failed": {}}

    mats = dict(parse_materials(doc))
    if materials:
        mats.update({int(k): v for k, v in materials.items()})
    secs = dict(parse_value_sections(doc))
    if auto_sections:
        auto, failed = auto_sections_from_names(doc)
        secs.update(auto)
        report["section_name_failed"] = failed
    if section_props:
        secs.update({int(k): tuple(v) for k, v in section_props.items()})
        for k in section_props:
            report["section_name_failed"].pop(int(k), None)

    for mid, (E, nu) in mats.items():
        m.add_material(mid, E, nu=nu)
    for sid, props in secs.items():
        A, Iy, Iz, J = props[:4]
        Zy, Zz = (props[4], props[5]) if len(props) >= 6 else (0.0, 0.0)
        m.add_section(sid, A=A, Iy=Iy, Iz=Iz, J=J, Zy=Zy, Zz=Zz)

    for nid, nd in mf.get("NODE")["NODE"].items():
        m.add_node(int(nid), nd["X"], nd["Y"], nd["Z"])

    for eid, e in mf.get("ELEM")["ELEM"].items():
        t = e["TYPE"]
        report["element_types"][t] = report["element_types"].get(t, 0) + 1
        if t not in LINE_TYPES:
            report["skipped_elements"] += 1
            continue
        mat, sec = e["MATL"], e["SECT"]
        if mat not in mats:
            report["missing_material"].add(mat)
        if sec not in secs:
            report["missing_section"].add(sec)
        if mat not in mats or sec not in secs:
            report["skipped_elements"] += 1
            continue
        n1, n2 = e["NODE"][0], e["NODE"][1]
        angle = e.get("ANGLE", 0) or 0
        etype = "TRUSS" if t in ("TRUSS", "TENSTR", "COMPTR") else "BEAM"
        m.add_element(int(eid), n1, n2, mat, sec, etype, angle=angle)

    for nid, c in mf.get("CONS")["CONS"].items():
        m.set_support(int(nid), c["ITEMS"][0]["CONSTRAINT"])

    for nid, v in mf.get("CNLD")["CNLD"].items():
        for it in v["ITEMS"]:
            m.add_nodal_load(it["LCNAME"], int(nid),
                             fx=it["FX"], fy=it["FY"], fz=it["FZ"],
                             mx=it["MX"], my=it["MY"], mz=it["MZ"])

    for eid, v in mf.get("BMLD")["BMLD"].items():
        if int(eid) not in m.elements:
            continue
        for it in v["ITEMS"]:
            if it["TYPE"].upper() != "UNILOAD":
                continue
            w = it["P"][0]
            d = {"GX": "global_x", "GY": "global_y", "GZ": "global_z",
                 "LX": "local_x", "LY": "local_y", "LZ": "local_z"}.get(
                     it["DIRECTION"].upper(), "global_z")
            m.add_beam_load(it["LCNAME"], int(eid), w, d, "UNIFORM")

    report["missing_material"] = sorted(report["missing_material"])
    report["missing_section"] = sorted(report["missing_section"])
    if strict and (report["missing_material"] or report["missing_section"]):
        raise ValueError(
            f"諸元が不足: 材料 {report['missing_material']}, 断面 {report['missing_section']}。"
            "section_props / materials で与えてください")
    return m, report
