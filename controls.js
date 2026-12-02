/* Gen NX と同じマウス操作の視点制御（OrbitControls の代わり）。
 * - 左クリック／左ドラッグ: 選択（ドラッグはウィンドウ選択。edit.js が担当）
 * - ホイール: ズーム（カーソル位置を中心に）
 * - ホイールボタンのドラッグ: 移動（パン）
 * - Ctrl + ホイールボタンのドラッグ: 回転（全体 Z 軸まわり＋画面の水平軸まわり）
 *   ※ Gen NX の初期設定のマウス割り当ては公式マニュアルで確認できていない（推定。docs/GenNX差分.md）
 * - 表示タブの「移動」「ズーム」「回転」を押すと、左ドラッグがその操作になる（Gen NX の動的表示と同じ、Esc で戻る）
 *   回転: 左に動かすと全体 Z 軸まわり反時計回り、上に動かすと画面水平軸まわり（Gen NX マニュアルの説明どおり）
 *   ズーム: 上または右へ動かすと拡大、下または左で縮小（同上）
 */
"use strict";
class GenControls {
  constructor(camera, dom) {
    this.camera = camera; this.dom = dom; this.target = new THREE.Vector3(); this.enabled = true;
    this.mode = null;               // null | "pan" | "zoom" | "rotate"（左ドラッグの割り当て）
    this._drag = null;
    dom.addEventListener("pointerdown", e => this._down(e));
    window.addEventListener("pointermove", e => this._move(e));
    window.addEventListener("pointerup", () => { this._drag = null; });
    dom.addEventListener("wheel", e => { e.preventDefault(); this._zoomAt(e, e.deltaY > 0 ? 1.15 : 1 / 1.15); }, { passive: false });
    dom.addEventListener("auxclick", e => e.preventDefault());
    dom.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
  }
  update() { this.camera.lookAt(this.target); if (window.requestRender) window.requestRender(); }
  _down(e) {
    if (!this.enabled) return;
    let kind = null;
    if (e.button === 1) kind = e.ctrlKey ? "rotate" : "pan";
    else if (e.button === 0 && this.mode && !e.shiftKey) kind = this.mode;
    if (!kind) return;
    e.preventDefault();
    this._drag = { kind, x: e.clientX, y: e.clientY };
    this.dom.setPointerCapture && this.dom.setPointerCapture(e.pointerId);
  }
  _move(e) {
    const d = this._drag; if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY;
    if (d.kind === "pan") this.pan(dx, dy);
    else if (d.kind === "rotate") this.rotate(dx, dy);
    else if (d.kind === "zoom") this.zoom(Math.pow(1.01, -(dx - dy)));
  }
  pan(dx, dy) {
    const h = this.dom.clientHeight || 1; const dist = this.camera.position.distanceTo(this.target);
    const s = 2 * dist * Math.tan(this.camera.fov * Math.PI / 360) / h;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    const off = right.multiplyScalar(-dx * s).add(up.multiplyScalar(dy * s));
    this.camera.position.add(off); this.target.add(off); this.update();
  }
  rotate(dx, dy) {
    const off = this.camera.position.clone().sub(this.target);
    const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -dx * 0.008);
    off.applyQuaternion(qz);
    const right = new THREE.Vector3().crossVectors(this.camera.up, off).normalize();
    const qx = new THREE.Quaternion().setFromAxisAngle(right, -dy * 0.008);
    const off2 = off.clone().applyQuaternion(qx);
    if (Math.abs(off2.clone().normalize().z) < 0.999) off.copy(off2);
    this.camera.position.copy(this.target).add(off); this.update();
  }
  zoom(f) {
    const off = this.camera.position.clone().sub(this.target).multiplyScalar(f);
    this.camera.position.copy(this.target).add(off); this.update();
  }
  _zoomAt(e, f) {                    // カーソル位置を中心に拡大縮小
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector3(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5);
    const p = ndc.unproject(this.camera); const dir = p.sub(this.camera.position).normalize();
    const dist = this.camera.position.distanceTo(this.target);
    const pt = this.camera.position.clone().addScaledVector(dir, dist);
    const k = 1 - f;
    this.camera.position.addScaledVector(pt.clone().sub(this.camera.position), k);
    this.target.addScaledVector(pt.clone().sub(this.target), k);
    this.update();
  }
}
