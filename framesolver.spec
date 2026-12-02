# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_submodules

hiddenimports = []
hiddenimports += collect_submodules('framesolver')
# MGT 読み込み（Shared\midasfile）。他の PC でも MGT を開けるよう同梱する
import os as _os, sys as _sys
MIDASFILE = _os.path.join(_os.path.expanduser('~'), 'OpenBot', 'Shared', 'midasfile')
_sys.path.insert(0, MIDASFILE)
hiddenimports += collect_submodules('midasfile')


a = Analysis(
    ['launcher.py'],
    pathex=[MIDASFILE],
    binaries=[],
    datas=[('web', 'web')],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['matplotlib', 'tkinter'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='TecSA',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['assets/framesolver.ico'],
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='TecSA',
)
