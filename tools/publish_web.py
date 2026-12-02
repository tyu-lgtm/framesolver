"""TecSA ブラウザ版を GitHub Pages に出す（gh-pages ブランチを作り直して送る）。
実行: python -I tools/build_web.py && python -I tools/publish_web.py
公開先: https://tyu-lgtm.github.io/framesolver/
"""
import os
import subprocess
import sys
import tempfile
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(os.path.dirname(ROOT), "tecsa_site")


def git(*a, cwd):
    subprocess.run(["git", *a], cwd=cwd, check=True)


def main():
    if not os.path.isfile(os.path.join(SITE, "index.html")):
        sys.exit("先に tools/build_web.py を実行してください")
    url = subprocess.run(["git", "remote", "get-url", "origin"], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    rev = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    tmp = tempfile.mkdtemp(prefix="tecsa_pages_")
    try:
        for f in os.listdir(SITE):
            if f.startswith("_"):              # 確認用のファイル（_t など）は出さない
                continue
            s = os.path.join(SITE, f)
            (shutil.copytree if os.path.isdir(s) else shutil.copyfile)(s, os.path.join(tmp, f))
        git("init", "-q", "-b", "gh-pages", cwd=tmp)
        git("add", "-A", cwd=tmp)
        git("-c", "user.name=tyu-lgtm", "-c", "user.email=tyu-lgtm@users.noreply.github.com",
            "commit", "-q", "-m", f"TecSA ブラウザ版（main {rev} から作成）", cwd=tmp)
        git("push", "-q", "-f", url, "gh-pages", cwd=tmp)
        print("送りました: gh-pages ←", rev)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
