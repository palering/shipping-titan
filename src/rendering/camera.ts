/**
 * 相机：平移、连续缩放、视口约束与平滑定位。
 * 世界坐标 = 经纬度（等距圆柱），x 支持回卷。
 */
import { wrapLon } from '@/simulation/geo';

export interface Camera { cx: number; cy: number; scale: number }

export class CameraController {
  cam: Camera = { cx: 10, cy: 25, scale: 5 };
  private vw = 1920; private vh = 1080;
  private anim: { from: Camera; to: Camera; start: number; dur: number } | null = null;
  minScale = 1.6; maxScale = 420;

  resize(w: number, h: number) { this.vw = w; this.vh = h; }

  clampCam() {
    this.cam.scale = Math.max(this.minScale, Math.min(this.maxScale, this.cam.scale));
    this.cam.cx = wrapLon(this.cam.cx);
    const halfH = this.vh / 2 / this.cam.scale;
    const limit = 82;
    this.cam.cy = Math.max(-limit + Math.min(halfH, 20), Math.min(limit - Math.min(halfH, 20), this.cam.cy));
  }

  worldToScreen(x: number, y: number): { x: number; y: number } {
    let dx = x - this.cam.cx;
    if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
    return { x: this.vw / 2 + dx * this.cam.scale, y: this.vh / 2 - (y - this.cam.cy) * this.cam.scale };
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: wrapLon(this.cam.cx + (sx - this.vw / 2) / this.cam.scale),
      y: this.cam.cy - (sy - this.vh / 2) / this.cam.scale,
    };
  }

  pan(dxPx: number, dyPx: number) {
    this.anim = null;
    this.cam.cx -= dxPx / this.cam.scale;
    this.cam.cy += dyPx / this.cam.scale;
    this.clampCam();
  }

  zoomAt(sx: number, sy: number, factor: number) {
    this.anim = null;
    const before = this.screenToWorld(sx, sy);
    this.cam.scale *= factor;
    this.cam.scale = Math.max(this.minScale, Math.min(this.maxScale, this.cam.scale));
    const after = this.screenToWorld(sx, sy);
    let dx = before.x - after.x;
    if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
    this.cam.cx += dx;
    this.cam.cy += before.y - after.y;
    this.clampCam();
  }

  /** 平滑定位（可被打断） */
  flyTo(x: number, y: number, scale?: number, dur = 420) {
    let dx = x - this.cam.cx;
    if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
    this.anim = {
      from: { ...this.cam },
      to: { cx: this.cam.cx + dx, cy: y, scale: scale ?? Math.max(this.cam.scale, 60) },
      start: performance.now(), dur,
    };
  }

  resetView() {
    this.anim = {
      from: { ...this.cam },
      to: { cx: 10, cy: 22, scale: Math.min(this.vw / 380, this.vh / 190) },
      start: performance.now(), dur: 500,
    };
  }

  interrupt() { this.anim = null; }

  /** 每帧调用：推进相机动画 */
  update(now: number) {
    if (!this.anim) return;
    const t = Math.min(1, (now - this.anim.start) / this.anim.dur);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // easeInOutQuad
    this.cam.cx = this.anim.from.cx + (this.anim.to.cx - this.anim.from.cx) * e;
    this.cam.cy = this.anim.from.cy + (this.anim.to.cy - this.anim.from.cy) * e;
    this.cam.scale = this.anim.from.scale + (this.anim.to.scale - this.anim.from.scale) * e;
    this.clampCam();
    if (t >= 1) this.anim = null;
  }

  get viewport() { return { w: this.vw, h: this.vh }; }
}
