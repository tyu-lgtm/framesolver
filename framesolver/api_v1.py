"""外部の AI・プログラムから framesolver を操作する API（v1）。ChatGPT・Copilot・Codex など。

方針
- 決まった形の HTTP + JSON。単位はすべて N, mm, rad（荷重 N, N/mm, N·mm、応力 N/mm²）。
- このPCの中だけ（127.0.0.1）。デスクトップ版は 最新版 8771・固定版 8772（使用中なら別の番号。
  実際の番号は %APPDATA%\\framesolver\\api.json に書く）。
- 画面を開いたまま AI が操作すると、画面は自動で最新のモデルに切り替わる（GET /api/v1/rev を画面が見ている）。
- 使い方の説明は GET /api/v1（AI はまずここを読む）と GET /api/openapi.json。docs/AI_API.md も同じ内容。
"""
from __future__ import annotations

import inspect
import re

VERSION = "1.0"

# 主なコマンドの説明と例（例は tests/test_api_v1.py で実際に動かして確かめている）
HELP = {
    "material_set": ("材料を追加・変更（id 省略で新規）。E: ヤング係数 N/mm²、nu: ポアソン比、density: 質量密度 t/mm³（自重・質量用。鋼 7.85e-9）",
                     {"name": "SN400B", "E": 205000, "nu": 0.3, "density": 7.85e-9}),
    "section_set": ("断面を追加・変更（id 省略で新規）。shape: H（dims=[H,B,tw,tf]）、B 角形鋼管（[H,B,t,t]）、P 鋼管（[D,t]）、"
                    "SB 矩形（[H,B]）、SR 円（[D]）、T・C・L・CC。断面性能は Gen NX と同じ式で計算", {"name": "H-400x200", "shape": "H", "dims": [400, 200, 8, 13]}),
    "node_add": ("節点を作る。coords: [[x,y,z], ...]（mm）。merge: 同じ位置の節点はまとめる（既定 true）", {"coords": [[0, 0, 0], [6000, 0, 0], [0, 0, 4000], [6000, 0, 4000]]}),
    "elem_add": ("要素を作る。pairs: [[節点i,節点j], ...] か coords: [[[x,y,z],[x,y,z]], ...]。type: BEAM（梁）/TRUSS/TENSTR/COMPTR。"
                 "mat・sec: 材料・断面の番号。angle: β角（度）", {"pairs": [[1, 3], [2, 4], [3, 4]], "mat": 1, "sec": 1, "type": "BEAM"}),
    "support_set": ("支持条件。ids: 節点番号、flags: 'DX DY DZ RX RY RZ' を 1/0 の 6 文字（'111111' 固定、'111000' ピン）。mode: add/replace/delete",
                    {"ids": [1, 2], "flags": "111111"}),
    "case_set": ("静的荷重ケース。name、type: D（固定）/L（積載）/E（地震）/W（風）など", {"name": "DL", "type": "D"}),
    "selfweight": ("自重。lc: 荷重ケース、f: [fx,fy,fz] 係数（下向きは [0,0,-1]）", {"lc": "DL", "f": [0, 0, -1]}),
    "nodal_load": ("節点荷重。f: [FX,FY,FZ,MX,MY,MZ]（N, N·mm）。mode: add/replace/delete", {"lc": "EX", "ids": [3], "f": [50000, 0, 0, 0, 0, 0]}),
    "beam_load": ("梁要素荷重。type: UNIFORM（全長等分布、w N/mm）/POINT（集中、a: i端からの距離 mm、w N）/LINEAR（a〜b に w→w2）。"
                  "dir: global_x/y/z・local_x/y/z。proj: 投影", {"lc": "DL", "ids": [3], "type": "UNIFORM", "w": -20, "dir": "global_z"}),
    "combo_set": ("荷重組合せ（線形の足し合わせ）。items: [[荷重ケース, 係数], ...]", {"name": "DL+EX", "items": [["DL", 1.0], ["EX", 1.0]]}),
    "release_set": ("梁要素の端部結合条件（ピン）。i・j: 'Fx Fy Fz Mx My Mz' を 1=解放 の 6 文字。両端ピン: i='000011', j='000011'", {"ids": [3], "i": "000011", "j": "000011"}),
    "offset_set": ("梁要素の端部剛域設定（Gen NX と同じ）。type=ELEMENT: i・j=[x-y 面の剛域長, x-z 面の剛域長]（mm）、GLOBAL: i・j=[dx,dy,dz]",
                   {"ids": [3], "type": "ELEMENT", "i": [0, 200], "j": [0, 200]}),
    "panel_zone_set": ("剛域の考慮（自動計算）。on、factor: 剛域率 0〜1、output: 1=剛域端 2=剛域率の位置", {"on": True, "factor": 1.0, "output": 1}),
    "spring_set": ("節点バネ支持。k: [SDx,SDy,SDz,SRx,SRy,SRz]（N/mm, N·mm/rad）", {"ids": [1], "k": [0, 0, 1e5, 0, 0, 0]}),
    "rigid_link_add": ("剛体連結。master: 代表節点、slaves: 従属節点、dofs: 6 文字", {"master": 3, "slaves": [4], "dofs": "111111"}),
    "story_auto": ("層（剛床）を節点の Z 座標から自動で作る。rigid: 剛床にする（最下層は剛床なし）", {"rigid": True}),
    "frame_wizard": ("立体骨組の自動生成。xs・ys: スパン（'2@6000,8000'）、zs: 階高、mat、col_sec・gx_sec・gy_sec: 柱・X 梁・Y 梁の断面、base: 柱脚の拘束",
                     {"xs": "2@6000", "ys": "8000", "zs": "4000,3500", "mat": 1, "col_sec": 1, "gx_sec": 1, "gy_sec": 1, "base": "111111", "rigid": True}),
    "node_delete": ("節点を削除（つながる要素・荷重・境界も消える）", {"ids": [4]}),
    "elem_delete": ("要素を削除。free_nodes: 使われなくなった節点も消す（既定 true）", {"ids": [3]}),
    "elem_divide": ("要素分割。how: eq（n 等分）/ any（dists: 長さの並び）/ ratio（ratios）", {"ids": [3], "how": "eq", "n": 2}),
    "set_name": ("プロジェクト名", {"name": "テスト"}),
}


def command_list():
    """全コマンド: 説明・必須/任意の引数（ソースから自動で拾う）・例。"""
    from . import project as P
    out = {}
    for op, f in P.COMMANDS.items():
        src = inspect.getsource(f)
        req = sorted(set(re.findall(r'a\["(\w+)"\]', src)) - set(re.findall(r'a\.get\("(\w+)"', src)))
        opt = sorted(set(re.findall(r'a\.get\("(\w+)"', src)))
        d, ex = HELP.get(op, ((f.__doc__ or "").strip().split("\n")[0], None))
        out[op] = {"description": d, "args_required": req, "args_optional": opt, "example": ex}
    return out


def guide(port=None):
    """AI が最初に読む説明（GET /api/v1）。"""
    base = f"http://127.0.0.1:{port}" if port else "http://127.0.0.1:<port>"
    return {
        "name": "framesolver", "api_version": VERSION,
        "what": "立体骨組（梁・柱・トラス）の線形静的解析・固有値解析。MIDAS Gen NX と同じ計算（照合済み）。テスト版。",
        "units": "N, mm, rad（荷重 N・N/mm・N·mm、応力 N/mm²）。結果も同じ単位。",
        "base_url": base,
        "how_to": [
            "1. POST /api/v1/new {name} で空のモデル（材料 SN400B 付き）、または POST /api/v1/open {path} で .fsj/.mgt を開く",
            "2. POST /api/v1/commands {commands:[{op, args}, ...]} で材料・断面・節点・要素・支点・荷重を入れる（GET /api/v1/commands に全コマンドと例）",
            "3. POST /api/v1/analyze で解析",
            "4. GET /api/v1/results?lc=荷重ケース名 で変位・反力・梁の断面力（I・1/4・2/4・3/4・J、Gen NX の結果表と同じ並び）",
            "5. POST /api/v1/save {path} で保存（.fsj）。GET /api/v1/model でモデル全体の JSON",
        ],
        "notes": [
            "コマンドが 1 つでも失敗すると、その batch はそこで止まり、失敗したコマンドは元に戻る（それまでのものは残る）",
            "モデルを変えると解析結果は消える（Gen NX と同じ）。もう一度 analyze する",
            "画面（framesolver のウィンドウ）を開いていれば、AI の変更はすぐ画面に出る",
            "番号の範囲は '1to10' の文字列ではなく数値の配列で渡す",
        ],
        "endpoints": {
            "GET /api/v1": "この説明", "GET /api/v1/commands": "全コマンド（説明・引数・例）", "GET /api/v1/model": "モデル全体（.fsj と同じ JSON）",
            "GET /api/v1/summary": "モデルの概要（節点数・要素数・荷重ケースなど）", "GET /api/v1/results?lc=": "解析結果", "GET /api/v1/rev": "変更番号",
            "POST /api/v1/new": "{name}", "POST /api/v1/open": "{path}", "POST /api/v1/save": "{path, overwrite}", "PUT /api/v1/model": "モデル全体を置き換え（.fsj の JSON）",
            "POST /api/v1/command": "{op, args}", "POST /api/v1/commands": "{commands:[{op,args}...]}", "POST /api/v1/undo": "", "POST /api/v1/redo": "",
            "POST /api/v1/analyze": "全荷重ケース・組合せを解析", "POST /api/v1/modal": "{num} 固有値解析", "GET /api/openapi.json": "OpenAPI 3 の説明書",
        },
    }


def summary(m, state):
    return {"name": m.name, "path": state.get("path"), "nodes": len(m.nodes), "elements": len(m.elements),
            "materials": {str(k): m.material_names.get(k, "") for k in m.materials},
            "sections": {str(k): m.section_names.get(k, "") for k in m.sections},
            "supports": len(m.supports), "load_cases": m.load_cases(), "combos": list(m.combos),
            "analyzed": state.get("results") is not None, "rev": state.get("rev", 0)}


def results(m, res, lc):
    """変位・反力・梁の断面力（Gen NX の結果表と同じ位置 I・1/4・2/4・3/4・J。成分 [N, Qy, Qz, T, My, Mz]）。"""
    from .diagrams import member_diagrams
    import numpy as np
    if lc not in res:
        raise ValueError(f"荷重ケース・組合せ {lc} の結果がありません（候補: {', '.join(res)}）")
    r = res[lc]
    dg = member_diagrams(m, lc, n=13, result=r)
    beam = {}
    for eid, d in dg.items():
        if "rows" in d:
            beam[str(eid)] = {k: list(map(float, v)) for k, v in d["rows"].items()}
            continue
        a0, a1 = d.get("xr", [0, d["L"]]); xs = np.array(d["x"]); row = {}
        for nm, f in (("I", 0), ("1/4", .25), ("2/4", .5), ("3/4", .75), ("J", 1)):
            i = int(np.argmin(np.abs(xs - (a0 + f * (a1 - a0)))))
            if nm == "J":
                i = len(xs) - 1
            row[nm] = [float(d[c][i]) for c in ("N", "Qy", "Qz", "T", "My", "Mz")]
        beam[str(eid)] = row
    rs = np.sum([v for v in r.reactions.values()], axis=0) if r.reactions else np.zeros(6)
    return {"lc": lc, "units": "N, mm, rad",
            "displacements": {str(k): list(map(float, v)) for k, v in r.disp.items()},
            "reactions": {str(k): list(map(float, v)) for k, v in r.reactions.items()},
            "reaction_sum": list(map(float, rs)),
            "beam_forces": beam, "beam_force_components": ["N", "Qy", "Qz", "T", "My", "Mz"],
            "sign": "N 引張+、My + で局所 -z 側（水平梁の下端）引張、Qz = -dMy/dx（Gen NX と同じ）"}


def openapi(port=None):
    """OpenAPI 3.0（ChatGPT の GPTs Actions・Copilot などに読み込ませる説明書）。"""
    url = f"http://127.0.0.1:{port}" if port else "http://127.0.0.1:8772"
    obj = {"type": "object"}
    cmd = {"type": "object", "required": ["op"], "properties": {"op": {"type": "string", "description": "コマンド名（GET /api/v1/commands）"},
                                                                 "args": {"type": "object"}}}

    def op(summary_, body=None, params=None):
        o = {"summary": summary_, "responses": {"200": {"description": "OK", "content": {"application/json": {"schema": obj}}},
                                                 "500": {"description": "エラー（message に理由）"}}}
        if body is not None:
            o["requestBody"] = {"required": True, "content": {"application/json": {"schema": body}}}
        if params:
            o["parameters"] = params
        return o
    path_s = {"type": "object", "properties": {"path": {"type": "string"}, "overwrite": {"type": "boolean"}}}
    return {
        "openapi": "3.0.3",
        "info": {"title": "framesolver API", "version": VERSION,
                 "description": "立体骨組の線形解析（MIDAS Gen NX と同じ計算）。単位 N, mm, rad。まず GET /api/v1 を読む。"},
        "servers": [{"url": url}],
        "paths": {
            "/api/v1": {"get": op("使い方の説明")},
            "/api/v1/commands": {"get": op("全コマンドの説明・引数・例"),
                                 "post": op("コマンドをまとめて実行", {"type": "object", "required": ["commands"],
                                                                     "properties": {"commands": {"type": "array", "items": cmd}}})},
            "/api/v1/command": {"post": op("コマンドを 1 つ実行", cmd)},
            "/api/v1/model": {"get": op("モデル全体（.fsj と同じ JSON）"), "put": op("モデル全体を置き換え", obj)},
            "/api/v1/summary": {"get": op("モデルの概要")},
            "/api/v1/new": {"post": op("新規モデル", {"type": "object", "properties": {"name": {"type": "string"}}})},
            "/api/v1/open": {"post": op("ファイルを開く（.fsj / Gen NX の .mgt）", path_s)},
            "/api/v1/save": {"post": op("保存（.fsj）", path_s)},
            "/api/v1/undo": {"post": op("元に戻す")}, "/api/v1/redo": {"post": op("やり直し")},
            "/api/v1/analyze": {"post": op("解析（全荷重ケース・組合せ）")},
            "/api/v1/results": {"get": op("解析結果（変位・反力・梁の断面力）", params=[{"name": "lc", "in": "query", "required": True, "schema": {"type": "string"}}])},
            "/api/v1/modal": {"post": op("固有値解析", {"type": "object", "properties": {"num": {"type": "integer"}}})},
            "/api/v1/rev": {"get": op("変更番号（画面の自動更新用）")},
        },
    }
