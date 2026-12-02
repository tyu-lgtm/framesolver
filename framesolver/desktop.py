"""framesolver のデスクトップアプリ（専用ウィンドウ）。

- 最新版（ソースから起動）: 計算サーバーを別プロセスで動かす。画面の「ソフトの更新」で
  サーバーを起動し直して画面を読み直すので、ソースの修正が開いたまま反映される（作業中のモデルは引き継ぐ）。
- 固定版（PyInstaller の .exe）: 同じ .exe を --server で別プロセスとして起動（ソースの修正は作り直しで反映）。
- 保存・開くは Windows のファイル選択画面（js_api の pick_open / pick_save）。
- 通信はこの PC の中だけ（127.0.0.1、空いているポートを自動で使う）。
"""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
import urllib.request

FROZEN = getattr(sys, "frozen", False)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _free_port():
    # 画面の設定（倍率・スナップ・単位など）はポートごとに保存されるので、決まった番号を優先する。
    # 最新版 8771、固定版 8772。使用中（2 つ目を開いた等）なら空いている番号。
    pref = 8772 if getattr(sys, "frozen", False) else 8771
    for p in (pref, 0):
        s = socket.socket()
        try:
            s.bind(("127.0.0.1", p)); return s.getsockname()[1]
        except OSError:
            continue
        finally:
            s.close()
    return 0


def _wait(port, timeout=30):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/files", timeout=1).read()
            return True
        except Exception:  # noqa: BLE001
            time.sleep(0.15)
    return False


class Api:
    """画面（JavaScript）から呼ぶ機能。window.pywebview.api.xxx()
    注意: pywebview は js_api の属性をたどって画面に公開する。ウィンドウやプロセスを普通の属性に持たせると
    それをたどってウィンドウが「応答なし」になるので、内部の値は必ず _ で始まる名前にする。"""

    def __init__(self):
        self._window = None
        self._proc = None
        self._port = _free_port()

    # ---- 計算サーバー ----
    def _start_server(self):
        # 計算サーバーは別プロセス（同じプロセスのスレッドだと、ウィンドウ側の処理と取り合って応答しなくなる）
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        if FROZEN:      # 固定版: 同じ .exe を「サーバー役」で起動
            cmd, cwd = [sys.executable, "--server", str(self._port), "--parent", str(os.getpid())], os.path.dirname(sys.executable)
        else:
            cmd, cwd = [sys.executable, "-m", "framesolver.app", str(self._port), "--no-browser", "--parent", str(os.getpid())], ROOT
        self._proc = subprocess.Popen(cmd, cwd=cwd, creationflags=flags)
        return _wait(self._port)

    def _stop_server(self):
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()
            try:
                self._proc.wait(5)
            except subprocess.TimeoutExpired:
                self._proc.kill()

    # ---- 画面から呼ぶ ----
    def is_dev(self):
        return not FROZEN

    def restart(self):
        """ソフトの更新（最新版のみ）: サーバーを起動し直す。画面側でモデルを引き継いで読み直す。"""
        if FROZEN:
            return False
        self._stop_server()
        return self._start_server()

    def _dialog(self, kind):  # noqa: D401（_ で始まるので画面には出ない）
        import webview
        fd = getattr(webview, "FileDialog", None)
        return getattr(fd, kind) if fd else getattr(webview, kind + "_DIALOG")

    def pick_open(self):
        r = self._window.create_file_dialog(self._dialog("OPEN"), allow_multiple=False,
                                           file_types=("TecSA・Gen NX・iGen・MGT (*.fsj;*.mgbx;*.mgb;*.mgt;*.mgtx)", "Gen NX テキスト (*.mgt;*.mgtx)", "Gen NX・iGen (*.mgbx;*.mgb)", "すべてのファイル (*.*)"))
        return r[0] if r else ""

    def pick_save(self, name="無題.fsj", folder=""):
        r = self._window.create_file_dialog(self._dialog("SAVE"), directory=folder or "", save_filename=name,
                                           file_types=("TecSA プロジェクト (*.fsj)",))
        if not r:
            return ""
        return r if isinstance(r, str) else r[0]


def main():
    import webview
    api = Api()
    if not api._start_server():
        raise SystemExit("計算サーバーが起動しません")
    title = "TecSA" + ("（テスト版）" if FROZEN else "（最新版）")
    api._window = webview.create_window(title, f"http://127.0.0.1:{api._port}/", js_api=api,
                                       width=1500, height=900, min_size=(1100, 700), maximized=True,
                                       text_select=True)
    try:
        webview.start(private_mode=False)
    finally:
        api._stop_server()


if __name__ == "__main__":
    main()
