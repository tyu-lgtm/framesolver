"""TecSA ブラウザ版（サーバー無し）を作る。出力: <リポジトリの外>/tecsa_site/
画面のファイル＋計算部分（framesolver/*.py を py.json にまとめる）。計算はブラウザの中の Pyodide で動く（web/boot.js）。
公開先: GitHub Pages（gh-pages ブランチ。tools/publish_web.ps1）。
実行: python -I tools/build_web.py
"""
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(ROOT), "tecsa_site")
WEB = os.path.join(ROOT, "web")
FILES = ["style.css", "gennx.css", "boot.js", "controls.js", "app.js", "ribbon.js", "edit.js", "cad.js", "gennx_ui.js", "gx_display.js", "lib/three.min.js"]
SKIP_PY = {"desktop.py"}                   # ウィンドウ（pywebview）用。ブラウザ版には不要


def main():
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):              # 中身だけ消す（確認用に配信中でもフォルダは残す）
        q = os.path.join(OUT, f)
        shutil.rmtree(q) if os.path.isdir(q) else os.remove(q)
    os.makedirs(os.path.join(OUT, "lib"))
    for f in FILES:
        shutil.copyfile(os.path.join(WEB, f), os.path.join(OUT, f))
    html = open(os.path.join(WEB, "index.html"), encoding="utf-8").read()
    html = html.replace('<link rel="stylesheet" href="/style.css">', '<script src="/boot.js"></script>\n<link rel="stylesheet" href="/style.css">', 1)
    assert "/boot.js" in html
    html = html.replace('src="/', 'src="./').replace('href="/', 'href="./')      # サブフォルダ（GitHub Pages）でも動く
    open(os.path.join(OUT, "index.html"), "w", encoding="utf-8").write(html)
    src = {}
    pkg = os.path.join(ROOT, "framesolver")
    for f in sorted(os.listdir(pkg)):
        if f.endswith(".py") and f not in SKIP_PY:
            src["framesolver/" + f] = open(os.path.join(pkg, f), encoding="utf-8").read()
    mf = os.path.join(os.path.expanduser("~"), "OpenBot", "Shared", "midasfile", "midasfile")   # MGT 読み込み
    for f in sorted(os.listdir(mf)):
        if f.endswith(".py") and f not in ("server.py", "__main__.py"):
            src["midasfile/" + f] = open(os.path.join(mf, f), encoding="utf-8").read()
    json.dump(src, open(os.path.join(OUT, "py.json"), "w", encoding="utf-8"), ensure_ascii=False)
    tot, n = 0, 0
    for dp, _, fs in os.walk(OUT):
        for f in fs:
            sz = os.path.getsize(os.path.join(dp, f)); tot += sz; n += 1
            if sz > 1_000_000:
                sys.exit(f"1 MB を超えるファイル: {f} {sz}")
    open(os.path.join(OUT, ".nojekyll"), "w").close()                            # GitHub Pages: そのまま配る
    print(f"{OUT}: {n} ファイル {tot / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
