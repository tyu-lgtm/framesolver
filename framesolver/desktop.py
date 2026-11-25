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
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
    return p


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
    """画面（JavaScript）から呼ぶ機能。window.pywebview.api.xxx()"""

    def __init__(self):
        self.window = None
        self.proc = None
        self.port = _free_port()

    # ---- 計算サーバー ----
    def start_server(self):
        # 計算サーバーは別プロセス（同じプロセスのスレッドだと、ウィンドウ側の処理と取り合って応答しなくなる）
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        if FROZEN:      # 固定版: 同じ .exe を「サーバー役」で起動
            cmd, cwd = [sys.executable, "--server", str(self.port)], os.path.dirname(sys.executable)
        else:
            cmd, cwd = [sys.executable, "-m", "framesolver.app", str(self.port), "--no-browser"], ROOT
        self.proc = subprocess.Popen(cmd, cwd=cwd, creationflags=flags)
        return _wait(self.port)

    def stop_server(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(5)
            except subprocess.TimeoutExpired:
                self.proc.kill()

    # ---- 画面から呼ぶ ----
    def is_dev(self):
        return not FROZEN

    def restart(self):
        """ソフトの更新（最新版のみ）: サーバーを起動し直す。画面側でモデルを引き継いで読み直す。"""
        if FROZEN:
            return False
        self.stop_server()
        return self.start_server()

    def _dialog(self, kind):
        import webview
        fd = getattr(webview, "FileDialog", None)
        return getattr(fd, kind) if fd else getattr(webview, kind + "_DIALOG")

    def pick_open(self):
        r = self.window.create_file_dialog(self._dialog("OPEN"), allow_multiple=False,
                                           file_types=("framesolver / MIDAS MGT (*.fsj;*.mgt)", "すべてのファイル (*.*)"))
        return r[0] if r else ""

    def pick_save(self, name="無題.fsj", folder=""):
        r = self.window.create_file_dialog(self._dialog("SAVE"), directory=folder or "", save_filename=name,
                                           file_types=("framesolver プロジェクト (*.fsj)",))
        if not r:
            return ""
        return r if isinstance(r, str) else r[0]


def main():
    import webview
    api = Api()
    if not api.start_server():
        raise SystemExit("計算サーバーが起動しません")
    title = "framesolver" + ("" if FROZEN else "（最新版）")
    api.window = webview.create_window(title, f"http://127.0.0.1:{api.port}/", js_api=api,
                                       width=1500, height=900, min_size=(1100, 700), maximized=True,
                                       text_select=True)
    try:
        webview.start(private_mode=False)
    finally:
        api.stop_server()


if __name__ == "__main__":
    main()
