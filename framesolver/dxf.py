"""DXF（AutoCAD・IJCAD・Rhino の書き出し）から線を読み、部材にする（Gen NX「外部ファイル読み込み > AutoCAD DXF」相当）。

読むもの: LINE、LWPOLYLINE（標高 38）、POLYLINE＋VERTEX（2D/3D）、INSERT（ブロック内の線、移動・尺度・回転を適用）。
テキストの DXF（ASCII）のみ。バイナリ DXF・DWG は未対応。
単位: ヘッダーの $INSUNITS（4=mm、5=cm、6=m）から mm に直す。無ければ mm とみなす。
"""
from __future__ import annotations

import math

UNIT_TO_MM = {0: 1.0, 1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0, 6: 1000.0}


def _pairs(text):
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for i in range(0, len(lines) - 1, 2):
        yield lines[i].strip(), lines[i + 1].strip()


def _read_text(path_or_text):
    if "\n" in path_or_text and ("SECTION" in path_or_text[:5000] or "EOF" in path_or_text[-200:]):
        return path_or_text
    raw = open(path_or_text, "rb").read()
    for enc in ("utf-8", "cp932"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            pass
    return raw.decode("latin-1")


def parse(path_or_text):
    """戻り値: {"segments": [((x,y,z),(x,y,z),layer)], "units": mm換算係数, "layers": {名前: 本数}}。"""
    text = _read_text(path_or_text)
    pairs = list(_pairs(text))
    if pairs and pairs[0][0] == "AutoCAD Binary DXF":
        raise ValueError("バイナリ DXF は未対応です（ASCII の DXF で書き出してください）")
    units = 1.0
    for i, (c, v) in enumerate(pairs):
        if c == "9" and v == "$INSUNITS" and i + 1 < len(pairs):
            units = UNIT_TO_MM.get(int(float(pairs[i + 1][1])), 1.0)
            break
    # セクションに分ける
    blocks, ents, sec, cur_block = {}, [], None, None
    i = 0
    while i < len(pairs):
        c, v = pairs[i]
        if c == "0" and v == "SECTION":
            sec = pairs[i + 1][1] if i + 1 < len(pairs) else None
            i += 2; continue
        if c == "0" and v == "ENDSEC":
            sec = None; i += 1; continue
        if c == "0":
            ent = {"type": v, "codes": []}
            j = i + 1
            while j < len(pairs) and pairs[j][0] != "0":
                ent["codes"].append(pairs[j]); j += 1
            if sec == "BLOCKS":
                if v == "BLOCK":
                    name = next((b for a, b in ent["codes"] if a == "2"), "")
                    base = [float(next((b for a, b in ent["codes"] if a == k), 0)) for k in ("10", "20", "30")]
                    cur_block = name; blocks[name] = {"base": base, "ents": []}
                elif v == "ENDBLK":
                    cur_block = None
                elif cur_block is not None:
                    blocks[cur_block]["ents"].append(ent)
            elif sec == "ENTITIES":
                ents.append(ent)
            i = j; continue
        i += 1
    segs = []
    _collect(ents, blocks, segs, _identity(), None, 0)
    layers = {}
    for _, _, ly in segs:
        layers[ly] = layers.get(ly, 0) + 1
    return {"segments": segs, "units": units, "layers": layers}


def _identity():
    return (1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0)   # sx, sy, sz, rot(rad), tx, ty, tz


def _apply(t, p):
    sx, sy, sz, r, tx, ty, tz = t
    x, y, z = p[0] * sx, p[1] * sy, p[2] * sz
    c, s = math.cos(r), math.sin(r)
    return (x * c - y * s + tx, x * s + y * c + ty, z + tz)


def _compose(outer, inner):
    """outer ∘ inner（inner を先に適用）。回転は Z まわりのみ、尺度は一様とみなして合成。"""
    sx, sy, sz, r, tx, ty, tz = inner
    ox, oy, oz, orr, otx, oty, otz = outer
    o = _apply(outer, (tx, ty, tz))
    return (sx * ox, sy * oy, sz * oz, r + orr, o[0], o[1], o[2])


def _collect(ents, blocks, segs, T, poly, depth):
    k = 0
    while k < len(ents):
        e = ents[k]; t = e["type"]; d = {}
        for a, b in e["codes"]:
            d.setdefault(a, []).append(b)
        layer = (d.get("8") or ["0"])[0]
        f = lambda key, idx=0, default=0.0: float(d[key][idx]) if key in d and len(d[key]) > idx else default  # noqa: E731
        if t == "LINE":
            p1, p2 = (f("10"), f("20"), f("30")), (f("11"), f("21"), f("31"))
            segs.append((_apply(T, p1), _apply(T, p2), layer))
        elif t == "LWPOLYLINE":
            el = f("38")
            pts = [(float(x), float(y), el) for x, y in zip(d.get("10", []), d.get("20", []))]
            closed = int(f("70")) & 1
            for a, b in zip(pts[:-1], pts[1:]):
                segs.append((_apply(T, a), _apply(T, b), layer))
            if closed and len(pts) > 2:
                segs.append((_apply(T, pts[-1]), _apply(T, pts[0]), layer))
        elif t == "POLYLINE":
            closed = int(f("70")) & 1; pts = []; k += 1
            while k < len(ents) and ents[k]["type"] == "VERTEX":
                vd = {}
                for a, b in ents[k]["codes"]:
                    vd.setdefault(a, []).append(b)
                pts.append(tuple(float((vd.get(c) or [0])[0]) for c in ("10", "20", "30"))); k += 1
            for a, b in zip(pts[:-1], pts[1:]):
                segs.append((_apply(T, a), _apply(T, b), layer))
            if closed and len(pts) > 2:
                segs.append((_apply(T, pts[-1]), _apply(T, pts[0]), layer))
            continue
        elif t == "INSERT" and depth < 8:
            name = (d.get("2") or [""])[0]
            blk = blocks.get(name)
            if blk:
                bx, by, bz = blk["base"]
                ins = (f("41", default=1.0), f("42", default=1.0), f("43", default=1.0), math.radians(f("50")),
                       f("10"), f("20"), f("30"))
                pre = (1.0, 1.0, 1.0, 0.0, -bx, -by, -bz)
                _collect(blk["ents"], blocks, segs, _compose(T, _compose(ins, pre)), None, depth + 1)
        k += 1
