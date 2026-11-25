"""framesolver デスクトップアプリの入口（PyInstaller の固定版もこれから作る）。
  framesolver.exe               … 専用ウィンドウで起動
  framesolver.exe --server PORT … 計算サーバー役（ウィンドウ側から自動で起動される）
"""
import sys

if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--server":
        from framesolver.app import serve
        serve(port=int(sys.argv[2]), open_browser=False)
    else:
        from framesolver.desktop import main
        main()
