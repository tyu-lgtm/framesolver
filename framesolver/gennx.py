"""開いている MIDAS Gen NX と公式 Open API（MAPI-Key）でつなぐ。

- read_model(): Gen NX のモデル → framesolver の Model（N, mm に換算）
- push_model(): framesolver の Model → Gen NX（空のモデルにだけ書く）
- analyze(): Gen NX で解析
- results(): Gen NX の結果表（変位・反力・梁断面力）を N, mm で取得

キーは OpenBot Vault の MIDAS_MAPI_KEY（ファイル）から読む。画面には出さない。
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

import numpy as np

from .core import Model
from . import section_props as sp

BASE = "https://moa-engineers.midasit.com:443/gen"
KEY_PATHS = [
    os.path.join(os.environ.get("APPDATA", ""), "framesolver", "mapi_key.txt"),     # 他の人の PC: 自分の MAPI-Key をここに置く
    os.path.join(os.environ.get("APPDATA", ""), "OpenBot", "agent-api-keys", ".vault",
                 "agent-787ac859-2620-435f-a29d-6db4a8cddb2c", "MIDAS_MAPI_KEY"),
    os.path.join(os.environ.get("APPDATA", ""), "OpenBot", "agent-api-keys", ".vault", "MIDAS_MAPI_KEY"),
]

F_TO_N = {"N": 1.0, "KN": 1e3, "KGF": 9.80665, "TONF": 9806.65}
L_TO_MM = {"MM": 1.0, "CM": 10.0, "M": 1000.0}


class GenNXError(RuntimeError):
    pass


class GenNX:
    def __init__(self, key=None, timeout=300):
        if key is None:
            for p in KEY_PATHS:
                if os.path.exists(p):
                    key = open(p, encoding="utf-8").read().strip()
                    break
        if not key:
            raise GenNXError("MAPI-Key が見つかりません（%APPDATA%/framesolver/mapi_key.txt に Gen NX の MAPI-Key を 1 行で書いてください）")
        self._key = key
        self.timeout = timeout

    def call(self, method, path, body=None):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method,
                                     headers={"MAPI-Key": self._key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                out = json.loads(r.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as e:
            raise GenNXError(f"{method} {path}: HTTP {e.code} {e.read().decode('utf-8', 'replace')[:300]}") from None
        except urllib.error.URLError as e:
            raise GenNXError(f"Gen NX API に届きません: {e.reason}") from None
        if isinstance(out, dict) and ("error" in out or "Error" in out):
            raise GenNXError(f"{method} {path}: {str(out)[:300]}")
        msg = out.get("message") if isinstance(out, dict) else None
        if isinstance(msg, str) and "client does not exist" in msg.lower():
            raise GenNXError("Gen NX 側で API が未接続です（Apps → API設定 → Connect）")
        return out

    # 読み込みに使う表（ブラウザ版はブラウザが API から取ってきて渡す）
    TABLES = ("UNIT", "NODE", "MATL", "SECT", "ELEM", "CONS", "FRLS", "OFFS", "PZEF", "STLD", "CNLD", "BMLD", "BODF",
              "LCOM-GEN", "NSPR", "RIGD", "STOR", "FBLD", "FBLA")

    @classmethod
    def from_tables(cls, tables):
        """API を呼ばずに、取ってきた表 {名前: {...}} から読む（ブラウザ版）。"""
        g = cls.__new__(cls)
        g._key, g.timeout, g._tables = "", 0, tables or {}
        return g

    def table(self, name):
        """/db/<name> の中身（無ければ {}）。"""
        if getattr(self, "_tables", None) is not None:
            v = self._tables.get(name)
            return v if isinstance(v, dict) else {}
        out = self.call("GET", f"/db/{name}")
        v = out.get(name)
        return v if isinstance(v, dict) else {}

    def units(self):
        u = self.table("UNIT").get("1", {})
        return u.get("FORCE", "N").upper(), u.get("DIST", "MM").upper()

    # ================= 読み込み（Gen NX → framesolver） =================
    def read_model(self):
        fu, lu = self.units()
        fF, fL = F_TO_N.get(fu, 1.0), L_TO_MM.get(lu, 1.0)
        m = Model("Gen NX（接続中のモデル）")
        report = {"not_reflected": [], "units": f"{fu}, {lu}"}
        for nid, n in self.table("NODE").items():
            m.add_node(int(nid), n["X"] * fL, n["Y"] * fL, n["Z"] * fL)
        # 材料
        for mid, mt in self.table("MATL").items():
            E, nu, wd = _material_values(mt, fF, fL)
            if E is None:
                report["not_reflected"].append(f"材料 {mid} {mt.get('NAME', '')}: E を決められない")
                continue
            m.add_material(int(mid), E, nu=nu, density=wd / 9806.65, weight_density=wd)
            m.material_names[int(mid)] = mt.get("NAME", f"材料{mid}")
        # 断面
        m.section_names, m.section_shapes = {}, {}
        for sid, s in self.table("SECT").items():
            m.section_names[int(sid)] = s.get("SECT_NAME", str(sid))
            try:
                shape, dims = _section_shape(s)
                pr = _props_from_shape(shape, [d * fL for d in dims])
                shear = bool((s.get("SECT_BEFORE") or {}).get("USE_SHEAR_DEFORM", False))   # Gen NX の「せん断変形を考慮」
                m.add_section(int(sid), pr.A, pr.Iy, pr.Iz, pr.J, (pr.Asy or 0.0) if shear else 0.0, (pr.Asz or 0.0) if shear else 0.0, Zy=pr.Zy, Zz=pr.Zz)
                m.section_shapes[int(sid)] = (shape, [d * fL for d in dims])
            except Exception as e:  # noqa: BLE001
                report["not_reflected"].append(f"断面 {sid} {s.get('SECT_NAME', '')}: {e}")
        # 要素
        types = {}
        for eid, e in self.table("ELEM").items():
            t = e.get("TYPE", "BEAM").upper()
            types[t] = types.get(t, 0) + 1
            if t not in ("BEAM", "TRUSS", "TENSTR", "COMPTR"):
                continue
            if e["MATL"] not in m.materials or e["SECT"] not in m.sections:
                continue
            m.add_element(int(eid), e["NODE"][0], e["NODE"][1], e["MATL"], e["SECT"],
                          t, angle=e.get("ANGLE", 0) or 0)
        report["element_types"] = types
        # 支点
        for nid, c in self.table("CONS").items():
            for it in c.get("ITEMS", []):
                m.set_support(int(nid), it["CONSTRAINT"][:6])
        # 端部解放
        for eid, r in self.table("FRLS").items():
            e = m.elements.get(int(eid))
            if not e:
                continue
            for it in r.get("ITEMS", []):
                fi, fj = it.get("FLAG_I", "0000000")[:6], it.get("FLAG_J", "0000000")[:6]
                ri, rj = [c == "1" for c in fi], [c == "1" for c in fj]
                e.release_i = ri if any(ri) else None
                e.release_j = rj if any(rj) else None
        # 剛域（梁要素の端部剛域設定・剛域の考慮）
        m.offsets = {}
        for eid, r in self.table("OFFS").items():
            if int(eid) not in m.elements:
                continue
            for it in r.get("ITEMS", []):
                if str(it.get("TYPE", "")).upper() == "GLOBAL":
                    m.offsets[int(eid)] = {"type": "GLOBAL", "i": [it.get(k, 0) * fL for k in ("RGDXi", "RGDYi", "RGDZi")],
                                           "j": [it.get(k, 0) * fL for k in ("RGDXj", "RGDYj", "RGDZj")]}
                else:
                    m.offsets[int(eid)] = {"type": "ELEMENT", "i": [it.get(k, 0) * fL for k in ("RGDYi", "RGDZi")],
                                           "j": [it.get(k, 0) * fL for k in ("RGDYj", "RGDZj")]}
        pz = next(iter(self.table("PZEF").values()), None)
        if pz:
            m.panel_zone = {"on": bool(pz.get("OPT_OFFSET")), "factor": float(pz.get("OFFS_FACTOR", 1.0)), "output": int(pz.get("OUTPUT_POSITION", 1))}
        # 荷重ケース・荷重
        m.defined_cases = [v.get("NAME") for _, v in sorted(self.table("STLD").items(), key=lambda kv: int(kv[0]))]
        for nid, v in self.table("CNLD").items():
            for it in v.get("ITEMS", []):
                m.add_nodal_load(it["LCNAME"], int(nid), fx=it["FX"] * fF, fy=it["FY"] * fF, fz=it["FZ"] * fF,
                                 mx=it["MX"] * fF * fL, my=it["MY"] * fF * fL, mz=it["MZ"] * fF * fL)
        for eid, v in self.table("BMLD").items():
            if int(eid) not in m.elements:
                continue
            for it in v.get("ITEMS", []):
                _add_bmld(m, int(eid), it, fF, fL, report)
        for _, v in self.table("BODF").items():
            fv = v.get("FV", [0, 0, -1])
            m.set_selfweight(v["LCNAME"], *fv[:3])
        for _, c in self.table("LCOM-GEN").items():
            items = [(x["LCNAME"], x["FACTOR"]) for x in c.get("vCOMB", [])]
            if items:
                m.add_combo(c["NAME"], items)
        # 荷重ケースの種類
        m.case_defs = {v.get("NAME"): {"type": v.get("TYPE", "D") or "D", "desc": v.get("DESC", "")}
                       for _, v in sorted(self.table("STLD").items(), key=lambda kv: int(kv[0]))}
        # 節点バネ支持（線形）
        m.springs = {}
        for nid, v in self.table("NSPR").items():
            for it in v.get("ITEMS", []):
                if str(it.get("TYPE", "LINEAR")).upper() != "LINEAR":
                    report["not_reflected"].append(f"節点バネ {nid}: {it.get('TYPE')} は未対応（線形だけ）")
                    continue
                k = list(it.get("SDR", [0] * 6))[:6]
                m.springs[int(nid)] = [k[i] * fF / fL for i in range(3)] + [k[i] * fF * fL for i in range(3, 6)]
        # 剛体連結
        m.rigid_links = []
        for mid, v in self.table("RIGD").items():
            for it in v.get("ITEMS", []):
                m.rigid_links.append({"master": int(mid), "slaves": [int(x) for x in it.get("S_NODE", [])], "dofs": str(it.get("DOF", 111111)).zfill(6)})
        # 層（剛床）
        m.stories = sorted([{"name": v.get("STORY_NAME", k), "level": float(v.get("STORY_LEVEL", 0)) * fL, "rigid": bool(v.get("bFLOOR_DIAPHRAGM"))}
                            for k, v in self.table("STOR").items()], key=lambda s_: s_["level"])
        # 床荷重
        m.floor_types = {}
        for _, v in self.table("FBLD").items():
            m.floor_types[v["NAME"]] = {"desc": v.get("DESC", ""), "items": [[it["LCNAME"], it["FLOOR_LOAD"] * fF / (fL * fL)] for it in v.get("ITEM", [])]}
        m.floor_loads = []
        for _, v in sorted(self.table("FBLA").items(), key=lambda kv: int(kv[0])):
            f = {"type": v.get("FLOOR_LOAD_TYPE_NAME"), "nodes": [int(x) for x in v.get("NODES", [])], "dist": int(v.get("FLOOR_DIST_TYPE", 2)),
                 "dir": v.get("DIR", "GZ"), "proj": bool(v.get("OPT_PROJECTION")), "exclude_inner": bool(v.get("OPT_EXCLUDE_INNER_ELEM_AREA")),
                 "desc": v.get("DESC", ""), "angle": float(v.get("LOAD_ANGLE", 0) or 0)}
            if int(v.get("SUB_BEAM_NUM", 0) or 0):
                report["not_reflected"].append(f"床荷重 {f['type']}: 仮想小梁は未対応")
            m.floor_loads.append(f)
        return m, report

    def open_file(self, path):
        """Gen NX のファイル（.mgbx・.mgb。iGen の .mgb も Gen NX が開ける）を、コピーを Gen NX で開いて読む。
        元のファイルは変えない（Gen NX はコピーの横に .bak を作る）。Gen NX で開いていたモデルは閉じる。"""
        import shutil
        import tempfile
        if not os.path.isfile(path):
            raise GenNXError(f"ファイルがありません: {path}")
        ext = os.path.splitext(path)[1].lower()
        if ext not in (".mgbx", ".mgb"):
            raise GenNXError("Gen NX のファイル（.mgbx・.mgb）を選んでください")
        d = tempfile.mkdtemp(prefix="tecsa_gennx_")
        cp = os.path.join(d, "open" + ext)
        shutil.copyfile(path, cp)
        self.call("POST", "/doc/OPEN", {"Argument": cp})
        m, rep_ = self.read_model()
        m.name = os.path.splitext(os.path.basename(path))[0]
        rep_["source"] = path
        return m, rep_

    # ================= 書き込み（framesolver → Gen NX） =================
    def push_model(self, m: Model, force=False):
        """空の Gen NX モデルに書く。既に節点があれば force=True でないと止める。単位は N, mm にする。"""
        if self.table("NODE") and not force:
            raise GenNXError("Gen NX のモデルが空ではありません（上書きしないため中止）")
        self.call("PUT", "/db/UNIT", {"Assign": {"1": {"FORCE": "N", "DIST": "MM", "HEAT": "KJ", "TEMPER": "C"}}})
        fu, lu = self.units()
        if (fu, lu) != ("N", "MM"):
            raise GenNXError(f"単位を N, mm にできません（いま {fu}, {lu}）")
        mats = {str(k): {"TYPE": "USER", "NAME": f"M{k}",
                         "PARAM": [{"P_TYPE": 2, "ELAST": v.E, "POISN": v.nu, "THERMAL": 1.2e-5,
                                    "DEN": v.weight_density, "MASS": v.density}]}
                for k, v in m.materials.items()}
        self.call("POST", "/db/MATL", {"Assign": mats})
        shapes = getattr(m, "section_shapes", {})
        names = getattr(m, "section_names", {})
        secs = {}
        for sid in m.sections:
            if sid not in shapes:
                raise GenNXError(f"断面 {sid} の形状寸法がありません（Gen NX へ送れない）")
            shape, dims = shapes[sid]
            secs[str(sid)] = {"SECTTYPE": "DBUSER", "SECT_NAME": names.get(sid, f"S{sid}"),
                              "SECT_BEFORE": {"OFFSET_PT": "CC", "OFFSET_CENTER": 0, "USER_OFFSET_REF": 0,
                                              "HORZ_OFFSET_OPT": 0, "USERDEF_OFFSET_YI": 0, "USERDEF_OFFSET_ZI": 0,
                                              "VERT_OFFSET_OPT": 0, "USERDEF_OFFSET_YJ": 0, "USERDEF_OFFSET_ZJ": 0,
                                              "USE_SHEAR_DEFORM": bool(m.sections[sid].Asy or m.sections[sid].Asz),
                                              "USE_WARPING_EFFECT": False, "SHAPE": shape, "DATATYPE": 2,
                                              "SECT_I": {"vSIZE": list(map(float, dims))}}}
        self.call("POST", "/db/SECT", {"Assign": secs})
        self.call("POST", "/db/NODE", {"Assign": {str(k): {"X": v[0], "Y": v[1], "Z": v[2]} for k, v in m.nodes.items()}})
        self.call("POST", "/db/ELEM", {"Assign": {str(e.id): {"TYPE": e.type, "MATL": e.mat, "SECT": e.sec,
                                                               "NODE": [e.n1, e.n2], "ANGLE": e.angle}
                                                  for e in m.elements.values()}})
        if m.supports:
            self.call("POST", "/db/CONS", {"Assign": {str(k): {"ITEMS": [{"ID": 1, "GROUP_NAME": "",
                                                                          "CONSTRAINT": "".join("1" if f else "0" for f in v) + "0"}]}
                                                      for k, v in m.supports.items()}})
        rl = {}
        for e in m.elements.values():
            if e.release_i or e.release_j:
                fl = lambda r: "".join("1" if f else "0" for f in (r or [False] * 6)) + "0"  # noqa: E731
                rl[str(e.id)] = {"ITEMS": [{"ID": 1, "GROUP_NAME": "", "FLAG_I": fl(e.release_i), "VALUE_I": [0] * 7,
                                            "FLAG_J": fl(e.release_j), "VALUE_J": [0] * 7}]}
        if rl:
            self.call("POST", "/db/FRLS", {"Assign": rl})
        lcs = list(dict.fromkeys(list(m.load_cases()) + list(getattr(m, "defined_cases", []))))
        cd = getattr(m, "case_defs", {}) or {}
        self.call("POST", "/db/STLD", {"Assign": {str(i + 1): {"NAME": lc, "TYPE": cd.get(lc, {}).get("type", "D"), "DESC": ""}
                                                  for i, lc in enumerate(lcs)}})
        cn = {}
        for (lc, nid), v in m.nodal_loads.items():
            it = cn.setdefault(str(nid), {"ITEMS": []})["ITEMS"]
            it.append({"ID": len(it) + 1, "LCNAME": lc, "GROUP_NAME": "",
                       "FX": v[0], "FY": v[1], "FZ": v[2], "MX": v[3], "MY": v[4], "MZ": v[5]})
        if cn:
            self.call("POST", "/db/CNLD", {"Assign": cn})
        bm = {}
        for bl in m.beam_loads:
            e = m.elements[bl.elem_id]
            L = float(np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
            d = {"global_x": "GX", "global_y": "GY", "global_z": "GZ",
                 "local_x": "LX", "local_y": "LY", "local_z": "LZ"}[bl.direction.lower()]
            if bl.type == "UNIFORM":
                typ, D, P = "UNILOAD", [0, 1, 0, 0], [bl.w, bl.w, 0, 0]
            elif bl.type == "LINEAR":
                b = L if bl.b is None else bl.b
                w2 = bl.w if bl.w2 is None else bl.w2
                typ = "UNILOAD"            # Gen NX の API では台形も UNILOAD（D1〜D2 で P1→P2。TRAPLOAD は受け付けない）
                D, P = [bl.a / L, b / L, 0, 0], [bl.w, w2, 0, 0]
            else:
                typ, D, P = "CONLOAD", [bl.a / L, 0, 0, 0], [bl.w, 0, 0, 0]
            it = bm.setdefault(str(bl.elem_id), {"ITEMS": []})["ITEMS"]
            it.append({"ID": len(it) + 1, "LCNAME": bl.lc, "GROUP_NAME": "", "CMD": "BEAM", "TYPE": typ,
                       "DIRECTION": d, "USE_PROJECTION": bl.projection, "USE_ECCEN": False, "D": D, "P": P})
        if bm:
            self.call("POST", "/db/BMLD", {"Assign": bm})
        if m.selfweight:
            self.call("POST", "/db/BODF", {"Assign": {str(i + 1): {"LCNAME": lc, "GROUP_NAME": "", "FV": list(v)}
                                                      for i, (lc, v) in enumerate(m.selfweight.items())}})
        self.push_extras(m)
        return {"nodes": len(m.nodes), "elements": len(m.elements), "load_cases": lcs}

    def push_extras(self, m: Model):
        """層（剛床）・節点バネ・剛体連結・剛域・床荷重・荷重組合せ（N, mm）。"""
        if getattr(m, "offsets", None):
            od = {}
            for eid, o in m.offsets.items():
                if str(o["type"]).upper() == "GLOBAL":
                    it = {"TYPE": "GLOBAL", **dict(zip(("RGDXi", "RGDYi", "RGDZi"), o["i"])), **dict(zip(("RGDXj", "RGDYj", "RGDZj"), o["j"]))}
                else:
                    it = {"TYPE": "ELEMENT", **dict(zip(("RGDYi", "RGDZi"), o["i"])), **dict(zip(("RGDYj", "RGDZj"), o["j"]))}
                od[str(eid)] = {"ITEMS": [dict(ID=1, GROUP_NAME="", **it)]}
            self.call("POST", "/db/OFFS", {"Assign": od})
        pz = getattr(m, "panel_zone", None) or {}
        if pz.get("on"):
            body = {"Assign": {"1": {"OPT_OFFSET": True, "OFFS_FACTOR": pz.get("factor", 1.0), "OUTPUT_POSITION": pz.get("output", 1)}}}
            self.call("PUT" if self.table("PZEF") else "POST", "/db/PZEF", body)
        if getattr(m, "springs", None):
            self.call("POST", "/db/NSPR", {"Assign": {str(k): {"ITEMS": [{"ID": 1, "TYPE": "LINEAR", "GROUP_NAME": "",
                                                                          "SDR": list(map(float, v)), "F_S": [False] * 6}]}
                                                      for k, v in m.springs.items()}})
        if getattr(m, "rigid_links", None):
            rg = {}
            for lk in m.rigid_links:
                it = rg.setdefault(str(lk["master"]), {"ITEMS": []})["ITEMS"]
                it.append({"ID": len(it) + 1, "GROUP_NAME": "", "DOF": int(lk["dofs"]), "S_NODE": lk["slaves"]})
            self.call("POST", "/db/RIGD", {"Assign": rg})
        if getattr(m, "stories", None):
            st = {}
            for i, s in enumerate(m.stories):
                st[str(i + 1)] = {"STORY_NAME": s["name"], "STORY_LEVEL": s["level"], "bFLOOR_DIAPHRAGM": bool(s["rigid"]),
                                  "WIND_FLOOR_WIDTH_X": 0, "WIND_FLOOR_WIDTH_Y": 0, "WIND_CENTER_X": 0, "WIND_CENTER_Y": 0,
                                  "WIND_ECCENT_X": 0, "WIND_ECCENT_Y": 0, "SEIS_ACC_ECCENT_X": 0, "SEIS_ACC_ECCENT_Y": 0,
                                  "SEIS_INHERENT_ECCENT_X": 0, "SEIS_INHERENT_ECCENT_Y": 0,
                                  "SEIS_TORSIONAL_AMP_FACTOR_X": 1, "SEIS_TORSIONAL_AMP_FACTOR_Y": 1}
            self.call("POST", "/db/STOR", {"Assign": st})
        if getattr(m, "floor_types", None):
            self.call("POST", "/db/FBLD", {"Assign": {str(i + 1): {"NAME": k, "DESC": v.get("desc", ""),
                                                                   "ITEM": [{"LCNAME": c, "FLOOR_LOAD": q, "OPT_SUB_BEAM_WEIGHT": False}
                                                                            for c, q in v["items"]]}
                                                      for i, (k, v) in enumerate(m.floor_types.items())}})
        if getattr(m, "floor_loads", None):
            fa = {}
            for i, f in enumerate(m.floor_loads):
                d = {"FLOOR_LOAD_TYPE_NAME": f["type"], "FLOOR_DIST_TYPE": int(f["dist"]), "DIR": f.get("dir", "GZ"),
                     "OPT_PROJECTION": bool(f.get("proj")), "DESC": f.get("desc", ""), "GROUP_NAME": "",
                     "NODES": f["nodes"], "OPT_EXCLUDE_INNER_ELEM_AREA": bool(f.get("exclude_inner")),
                     "SUB_BEAM_NUM": 0, "SUB_BEAM_ANGLE": 0, "UNIT_SELF_WIEGHT": 0}
                if int(f["dist"]) == 1:
                    d["LOAD_ANGLE"] = f.get("angle", 0.0)
                fa[str(i + 1)] = d
            self.call("POST", "/db/FBLA", {"Assign": fa})
        if m.combos:
            self.call("POST", "/db/LCOM-GEN", {"Assign": {str(i + 1): {
                "NAME": k, "ACTIVE": "ACTIVE", "iTYPE": 0, "DESC": "",
                "vCOMB": [{"ANAL": "CB" if c in m.combos else "ST", "LCNAME": c, "FACTOR": f} for c, f in items]}
                for i, (k, items) in enumerate(m.combos.items())}})

    def save_as(self, path):
        """無題のモデルは保存しないと解析できない（Gen NX が保存ダイアログで止まる）。"""
        return self.call("POST", "/doc/SAVEAS", {"Argument": path})

    def analyze(self, save_path=None):
        if save_path:
            self.save_as(save_path)
        r = self.call("POST", "/doc/ANAL", {})
        if "not allowed" in str(r.get("message", "")).lower():
            raise GenNXError("Gen NX が解析を受け付けません（モデルのエラー。Gen NX のメッセージウィンドウを確認）")
        return r

    # ================= 結果（Gen NX の結果表 → N, mm） =================
    def _table(self, ttype, lc, kind="ST"):
        r = self.call("POST", "/post/TABLE", {"Argument": {
            "TABLE_NAME": "T", "TABLE_TYPE": ttype, "UNIT": {"FORCE": "N", "DIST": "mm"},
            "STYLES": {"FORMAT": "Fixed", "PLACE": 9}, "LOAD_CASE_NAMES": [f"{lc}({kind})"]}})
        return r.get("T", {"HEAD": [], "DATA": []})

    def results(self, lc, kind="ST"):
        """{'disp': {node: [6]}, 'reactions': {node: [6]}, 'beam': {elem: {'I': [6], 'J': [6], ...}}, 'heads': …}"""
        out = {"disp": {}, "reactions": {}, "beam": {}, "heads": {}}
        T = self._table("DISPLACEMENTG", lc, kind); out["heads"]["disp"] = T["HEAD"]
        for r in T["DATA"]:
            out["disp"][int(r[1])] = [float(x) for x in r[3:9]]
        T = self._table("REACTIONG", lc, kind); out["heads"]["react"] = T["HEAD"]
        for r in T["DATA"]:
            try:
                out["reactions"][int(r[1])] = [float(x) for x in r[3:9]]
            except ValueError:
                pass      # 合計行など
        T = self._table("BEAMFORCE", lc, kind); out["heads"]["beam"] = T["HEAD"]
        for r in T["DATA"]:
            part = str(r[3]).split("[")[0]
            out["beam"].setdefault(int(r[1]), {})[part] = [float(x) for x in r[4:10]]
        return out


# ---------------- 補助 ----------------
def _material_values(mt, fF, fL):
    """(E, nu, 単位体積重量) を N, mm で返す。DB 材料は鋼のみ既定値。"""
    for p in mt.get("PARAM", []):
        if p.get("P_TYPE") == 2 and p.get("ELAST"):
            return (p["ELAST"] * fF / fL ** 2, p.get("POISN", 0.3), p.get("DEN", 0.0) * fF / fL ** 3)
    t = mt.get("TYPE", "").upper()
    if t == "STEEL":
        return 205000.0, 0.3, 7.698e-5
    return None, None, None


_SHAPE_MAP = {"SR": "SR", "P": "P", "SB": "SB", "B": "B", "H": "H", "L": "L", "C": "C", "CC": "CC", "T": "T"}


def _section_shape(s):
    b = s.get("SECT_BEFORE", {})
    shape = b.get("SHAPE", "").upper()
    if b.get("DATATYPE") == 2 and "SECT_I" in b:
        return shape, list(b["SECT_I"].get("vSIZE", []))
    raise ValueError(f"形状 {shape}・DB 断面の寸法取得は未対応")


def _props_from_shape(shape, d):
    if shape == "H":
        return sp.h_section(d[0], d[1], d[2], d[3])
    if shape == "B":
        return sp.box(d[0], d[1], d[2], d[3] or d[2])
    if shape == "CC":
        return sp.lip_channel(d[0], d[1], d[4], d[2])
    if shape == "L":
        return sp.angle(d[0], d[1], d[2])
    if shape == "C":
        return sp.channel(d[0], d[1], d[2], d[3])
    if shape == "SB":                       # Gen NX の並びは [H（せい）, B（幅）]
        return sp.rectangle(d[1], d[0])
    if shape == "T":
        return sp.tee(d[0], d[1], d[2], d[3])
    return sp.from_name(shape, [x for x in d if x] if shape in ("SR", "P") else d)


def _add_bmld(m, eid, it, fF, fL, report):
    from .mgt_bridge import DIRS
    t = it.get("TYPE", "").upper()
    d = DIRS.get(it.get("DIRECTION", "").upper())
    if d is None:
        report["not_reflected"].append(f"梁荷重 要素{eid} 方向 {it.get('DIRECTION')}")
        return
    e = m.elements[eid]
    L = float(np.linalg.norm(np.subtract(m.nodes[e.n2], m.nodes[e.n1])))
    D, P = list(it["D"]), list(it["P"])
    rel = max(D) <= 1.0 + 1e-9
    pos = [x * L if rel else x * fL for x in D]
    proj = bool(it.get("USE_PROJECTION"))
    lc = it["LCNAME"]
    if t == "CONLOAD":
        for a, p in zip(pos, P):
            if p:
                m.add_beam_load(lc, eid, p * fF, d, "POINT", a=a, projection=proj)
    elif t in ("UNILOAD", "TRAPLOAD"):
        p1, p2 = P[0] * fF / fL, P[1] * fF / fL        # UNILOAD も D1〜D2 で P1→P2（台形）
        a1, a2 = pos[0], pos[1] if pos[1] > pos[0] else L
        if a1 < 1e-9 and abs(a2 - L) < 1e-6 and p1 == p2:
            m.add_beam_load(lc, eid, p1, d, "UNIFORM", projection=proj)
        else:
            m.add_beam_load(lc, eid, p1, d, "LINEAR", a=a1, b=a2, w2=p2, projection=proj)
    else:
        report["not_reflected"].append(f"梁荷重 {t}（要素{eid}）")
