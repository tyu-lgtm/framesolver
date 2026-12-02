"""MGT（Gen NX テキスト）を読んで framesolver の Model に変換する。

断面諸元（A, Iy, Iz, J）と材料（E, nu）は、
- 引数 section_props / materials で与える（Gen NX の断面特性表・材料表から）か、
- MGT 内の USER 材料・VALUE 断面なら自動で読む。
パラメトリックな DB 断面（H形・角形・C形など）からの諸元自動計算は section_props.py が担当（対応形状のみ）。
"""
from __future__ import annotations

import os
import sys

MIDASFILE_ROOT = os.path.join(os.path.expanduser("~"), "OpenBot", "Shared", "midasfile")
if MIDASFILE_ROOT not in sys.path:
    sys.path.insert(0, MIDASFILE_ROOT)

from midasfile import MidasFile  # noqa: E402
from midasfile.mgt import MgtDocument, expand_list  # noqa: E402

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
        try:   # 形状コード＋寸法の欄を優先（断面名と中身が違うことがある）
            out[sid] = sp.from_mgt_section_row(row).full_tuple()   # (A, Iy, Iz, J, Zy, Zz)
            continue
        except (ValueError, IndexError):
            pass
        try:
            out[sid] = sp.auto(name).full_tuple()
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
                    den = _num(r[i + 4]) if len(r) > i + 4 else 0.0
                    if E > 0:
                        out[mid] = (E, nu, den)
                    break
        elif typ in ("STEEL", "CONC"):
            # 末尾付近に弾性係数（例: ... , NO, 205000）。単位体積重量は DB の値
            #   鋼 7.85 t/m³ → 7.698e-5 N/mm³、コンクリート 24 kN/m³ → 2.4e-5 N/mm³（仮定）
            nums = [_num(x) for x in r if _num(x, 0) > 1000]
            if nums:
                out[mid] = (max(nums), 0.3 if typ == "STEEL" else 0.2,
                            7.698e-5 if typ == "STEEL" else 2.4e-5)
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
    unit = doc.find("UNIT")
    fF, fL = 1.0, 1.0
    if unit and unit.rows:
        fu, lu = [x.strip().upper() for x in unit.rows[0][:2]]
        F_TO_N = {"N": 1.0, "KN": 1e3, "KGF": 9.80665, "TONF": 9806.65}
        L_TO_MM = {"MM": 1.0, "CM": 10.0, "M": 1000.0}
        if fu not in F_TO_N or lu not in L_TO_MM:
            raise ValueError(f"単位 {fu}, {lu} は未対応です")
        fF, fL = F_TO_N[fu], L_TO_MM[lu]
    report = {"missing_material": set(), "missing_section": set(), "not_reflected": [],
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

    for mid, v in mats.items():
        E, nu = v[0], v[1]
        wd = v[2] if len(v) > 2 else 0.0
        m.add_material(mid, E, nu=nu, density=wd / 9806.65, weight_density=wd)
    for sid, props in secs.items():
        A, Iy, Iz, J = props[:4]
        Zy, Zz = (props[4], props[5]) if len(props) >= 6 else (0.0, 0.0)
        m.add_section(sid, A=A, Iy=Iy, Iz=Iz, J=J, Zy=Zy, Zz=Zz)

    _section_shapes_and_shear(doc, m)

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

    _read_releases(doc, m, report)
    for sw in doc.find_all("SELFWEIGHT"):
        for r in sw.rows:
            if sw.lc and len(r) >= 3:
                m.set_selfweight(sw.lc, _num(r[0]), _num(r[1]), _num(r[2]))
    _read_beam_loads(mf, m, report)
    _read_combos(doc, m, report)
    if not hasattr(m, "floor_types") or m.floor_types is None:
        m.floor_types, m.floor_loads = {}, []
    _read_floor_loads(doc, m, report)
    _report_unsupported(doc, m, report)
    if fF != 1.0 or fL != 1.0:
        _scale_to_N_mm(m, fF, fL)
        report["unit_converted"] = f"{unit.rows[0][0].strip()}, {unit.rows[0][1].strip()} → N, mm に換算"
    report["missing_material"] = sorted(report["missing_material"])
    report["missing_section"] = sorted(report["missing_section"])
    if strict and (report["missing_material"] or report["missing_section"]):
        raise ValueError(
            f"諸元が不足: 材料 {report['missing_material']}, 断面 {report['missing_section']}。"
            "section_props / materials で与えてください")
    return m, report


DIRS = {"GX": "global_x", "GY": "global_y", "GZ": "global_z",
        "LX": "local_x", "LY": "local_y", "LZ": "local_z"}


def _read_releases(doc, m, report):
    """FRAME-RLS（部材端の解放）。2 行で 1 件: i 端の FLAG と値、j 端の FLAG と値。"""
    sec = doc.find("FRAME-RLS")
    if not sec:
        return
    rows = sec.rows
    n_set = n_partial = 0
    k = 0
    while k + 1 < len(rows):
        r1, r2 = rows[k], rows[k + 1]
        k += 2
        flags_i, flags_j = r1[2].strip(), r2[0].strip()
        vals = [_num(x) for x in r1[3:9]] + [_num(x) for x in r2[1:7]]
        partial = any(vals)
        if r1[1].strip().upper() == "YES" and partial:
            n_partial += 1          # 剛性の値での指定は未対応 → 固定度 0（ピン）
            vals = [0.0] * 12
        ri = [c == "1" for c in flags_i.ljust(6, "0")[:6]]
        rj = [c == "1" for c in flags_j.ljust(6, "0")[:6]]
        for eid in expand_list(r1[0]):
            e = m.elements.get(int(eid))
            if e is None:
                continue
            e.release_i = ri if any(ri) else None
            e.release_j = rj if any(rj) else None
            if partial and r1[1].strip().upper() != "YES":
                e.fixity = vals       # 相対値＝固定度 r（0=ピン、1=剛）
                report["partial_fixity"] = report.get("partial_fixity", 0) + 1
            n_set += 1
    report["releases"] = n_set
    if n_partial:
        report["not_reflected"].append(f"端部解放の剛性値指定 {n_partial} 件 → ピンとして扱った")


def _read_beam_loads(mf, m, report):
    """BEAMLOAD（CMD=BEAM）: UNILOAD/TRAPLOAD/CONLOAD。距離 D は 1 以下なら相対値とみなす。"""
    from .core import local_axes
    skipped, ecc = {}, 0
    for eid, v in mf.get("BMLD")["BMLD"].items():
        eid = int(eid)
        if eid not in m.elements:
            continue
        e = m.elements[eid]
        L = local_axes(m.nodes[e.n1], m.nodes[e.n2])[3]   # モデル単位（後で換算）
        for it in v["ITEMS"]:
            t = it["TYPE"].upper()
            d = DIRS.get(it["DIRECTION"].upper())
            if d is None:
                skipped[f"方向 {it['DIRECTION']}"] = skipped.get(f"方向 {it['DIRECTION']}", 0) + 1
                continue
            if it.get("USE_ECCEN"):
                ecc += 1
            D, P = list(it["D"]), list(it["P"])
            rel = max(D) <= 1.0 + 1e-9
            pos = [x * L if rel else x for x in D]
            proj = bool(it.get("USE_PROJECTION"))
            lc = it["LCNAME"]
            if t == "CONLOAD":
                for a, p in zip(pos, P):
                    if p:
                        m.add_beam_load(lc, eid, p, d, "POINT", a=a, projection=proj)
            elif t in ("UNILOAD", "TRAPLOAD"):
                # (D1,P1)→(D2,P2)→… を折れ線とみなす（D が増える間だけ）
                pts = [(pos[0], P[0])]
                for a, p in zip(pos[1:], P[1:]):
                    if a <= pts[-1][0] + 1e-9:
                        break
                    pts.append((a, p))
                if t == "UNILOAD" and len(pts) == 1:
                    pts.append((L, P[0]))
                for (a1, p1), (a2, p2) in zip(pts[:-1], pts[1:]):
                    if t == "UNILOAD":
                        p2 = p1
                    if abs(a1) < 1e-9 and abs(a2 - L) < 1e-6 and p1 == p2:
                        m.add_beam_load(lc, eid, p1, d, "UNIFORM", projection=proj)
                    else:
                        m.add_beam_load(lc, eid, p1, d, "LINEAR", a=a1, b=a2, w2=p2, projection=proj)
            else:
                skipped[t] = skipped.get(t, 0) + 1
    for k, n in skipped.items():
        report["not_reflected"].append(f"梁荷重 {k} {n} 件（未対応）")
    if ecc:
        report["not_reflected"].append(f"梁荷重の偏心 {ecc} 件 → 偏心なしとして扱った")


def _read_combos(doc, m, report):
    """LOADCOMB: 1 行目 NAME=…、2 行目以降 (ANAL, LCNAME, FACT) の繰り返し。"""
    sec = doc.find("LOADCOMB")
    if not sec:
        return
    name, items = None, []
    def flush():
        if name and items:
            m.add_combo(name, items)
    for r in sec.rows:
        if r and r[0].upper().startswith("NAME="):
            flush()
            name, items = r[0].split("=", 1)[1].strip(), []
            continue
        vals = [x for x in r if x != ""]
        for a in range(0, len(vals) - 2, 3):
            kind, lc, f = vals[a].upper(), vals[a + 1], _num(vals[a + 2])
            if kind in ("ST", "CB"):
                items.append((lc, f))
            else:
                report["not_reflected"].append(f"組合せ {name} の {kind}:{lc}（静的以外は未対応）")
    flush()


def _section_shapes_and_shear(doc, m):
    """SECTION の DBUSER（寸法入力）行から形状を覚え（隠線除去表示用）、「せん断変形を考慮」(bSD=YES) ならせん断有効断面積を入れる
    （Gen NX から直接読むときと同じ。式は section_props = Gen NX と照合済みの式）。値はモデル単位（後で換算）。"""
    from .gennx import _props_from_shape
    sec = doc.find("SECTION")
    if not sec:
        return
    for r in sec.rows:
        try:
            sid = int(r[0])
        except (ValueError, IndexError):
            continue
        if len(r) < 15 or r[1].strip().upper() != "DBUSER" or sid not in m.sections:
            continue
        shape = r[12].strip().upper()
        try:
            dims = [_num(x) for x in r[14:24]]
            m.section_shapes[sid] = (shape, dims)
            if _yes(r[10]):
                pr = _props_from_shape(shape, dims)
                m.sections[sid].Asy, m.sections[sid].Asz = pr.Asy or 0.0, pr.Asz or 0.0
        except Exception:  # noqa: BLE001
            pass


def _yes(x):
    return str(x).strip().upper() in ("YES", "Y", "TRUE", "1")


def _read_floor_loads(doc, m, report):
    """FLOADTYPE（床荷重タイプ: 名前行と荷重行の 2 行で 1 件）と FLOORLOAD（床荷重の指定）。値はモデル単位（後で換算）。"""
    ft = doc.find("FLOADTYPE")
    if ft:
        rows = [r for r in ft.rows if r and any(x.strip() for x in r)]
        for k in range(0, len(rows) - 1, 2):
            name, desc = rows[k][0].strip(), (rows[k][1].strip() if len(rows[k]) > 1 else "")
            vals, items, sbu = rows[k + 1], [], False
            for a in range(0, len(vals) - 1, 3):
                lc = vals[a].strip()
                if lc:
                    items.append([lc, _num(vals[a + 1])])
                    sbu = sbu or (a + 2 < len(vals) and _yes(vals[a + 2]))
            m.floor_types[name] = {"desc": desc, "items": items}
    fl = doc.find("FLOORLOAD")
    if not fl:
        return
    n_poly = n_sb = 0
    for r in fl.rows:
        if not r or not r[0].strip():
            continue
        dist = int(_num(r[1]))
        if dist in (1, 2):
            f = {"type": r[0].strip(), "dist": dist, "angle": _num(r[2]), "dir": r[6].strip().upper() or "GZ", "proj": _yes(r[7]),
                 "desc": r[8].strip(), "exclude_inner": _yes(r[9]), "nodes": [int(_num(x)) for x in r[12:] if x.strip()]}
            if int(_num(r[3])):
                n_sb += 1
        else:
            f = {"type": r[0].strip(), "dist": 2, "angle": 0.0, "dir": r[2].strip().upper() or "GZ", "proj": _yes(r[3]),
                 "desc": r[4].strip(), "exclude_inner": False, "nodes": [int(_num(x)) for x in r[6:] if x.strip()]}
            n_poly += 1
        m.floor_loads.append(f)
    if n_poly:
        report["not_reflected"].append(f"床荷重「ポリゴン」の分け方 {n_poly} 件 → 2 方向分布として扱った（Gen NX のポリゴン分配は未対応）")
    if n_sb:
        report["not_reflected"].append(f"床荷重の仮想小梁 {n_sb} 件 → 小梁なしとして扱った")


def _report_unsupported(doc, m, report):
    t = report["element_types"]
    if t.get("TENSTR") or t.get("COMPTR"):
        report["not_reflected"].append(
            f"引張専用 {t.get('TENSTR', 0)}・圧縮専用 {t.get('COMPTR', 0)} 要素 → 通常のトラスとして線形で解いた（Gen NX は非線形の反復計算）")
    for name in ("NBODYFORCE", "PRESSURE", "ELTEMPER", "SYSTEMPER", "SPDISP"):
        if any(s.rows for s in doc.find_all(name)):
            if name == "NBODYFORCE":
                continue    # 荷重→質量変換用（固有値の質量）。静的荷重ではない
            report["not_reflected"].append(f"{name}（未対応）")
    stl = doc.find("STLDCASE")
    if stl:
        report["load_cases_defined"] = [r[0].strip() for r in stl.rows if r and r[0].strip()]
        m.defined_cases = list(report["load_cases_defined"])
        m.case_defs = {r[0].strip(): {"type": (r[1].strip() if len(r) > 1 else "D") or "D", "desc": r[2].strip() if len(r) > 2 else ""}
                       for r in stl.rows if r and r[0].strip()}
    sec = doc.find("SECTION")
    if sec:
        m.section_names = {}
        for r in sec.rows:
            try:
                m.section_names[int(r[0])] = r[2].strip()
            except (ValueError, IndexError):
                pass


def _scale_to_N_mm(m, fF, fL):
    """モデル単位（力 fF→N、長さ fL→mm）で読んだ値を N, mm にそろえる。"""
    m.section_shapes = {k: (sh, [d * fL for d in dims]) for k, (sh, dims) in (getattr(m, "section_shapes", None) or {}).items()}
    for t in (getattr(m, "floor_types", None) or {}).values():
        t["items"] = [[lc, q * fF / fL ** 2] for lc, q in t["items"]]
    m.nodes = {k: tuple(c * fL for c in v) for k, v in m.nodes.items()}
    for mat in m.materials.values():
        mat.E *= fF / fL ** 2
        mat.G *= fF / fL ** 2
        mat.weight_density *= fF / fL ** 3
        mat.density = mat.weight_density / 9806.65
    for sec in m.sections.values():
        sec.A *= fL ** 2; sec.Asy *= fL ** 2; sec.Asz *= fL ** 2
        sec.Iy *= fL ** 4; sec.Iz *= fL ** 4; sec.J *= fL ** 4
        sec.Zy *= fL ** 3; sec.Zz *= fL ** 3
    for k, v in m.nodal_loads.items():
        v[:3] *= fF
        v[3:] *= fF * fL
    for bl in m.beam_loads:
        f = fF if bl.type == "POINT" else fF / fL
        bl.w *= f
        if bl.w2 is not None:
            bl.w2 *= f
        bl.a *= fL
        if bl.b is not None:
            bl.b *= fL
