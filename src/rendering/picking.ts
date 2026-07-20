/**
 * CPU 拾取：船舶 > 港口 > 航线 > 风险区。
 * 在屏幕空间计算，典型场景远低于 100ms。
 */
import type { CameraController } from './camera';
import { PORTS, RISK_ZONES } from '@/data/game-data';
import { routePolylines } from './geometry';
import { pointInPoly, wrapLon } from '@/simulation/geo';
import type { Selection } from '@/domain/types';

export interface PickContext {
  ships: { id: string; x: number; y: number }[];
}

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t, cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

let polylines = routePolylines();
/** 航线集合变化后刷新拾取折线 */
export function refreshPickingRoutes() {
  polylines = routePolylines();
}

export function pick(cam: CameraController, sx: number, sy: number, ctx: PickContext): Selection {
  // 1. 船舶（12px）
  let best: { id: string; d: number } | null = null;
  for (const s of ctx.ships) {
    for (const off of [-360, 0, 360]) {
      const p = cam.worldToScreen(s.x + off, s.y);
      const d = dist2(p.x, p.y, sx, sy);
      if (d < 14 * 14 && (!best || d < best.d)) best = { id: s.id, d };
    }
  }
  if (best) return { kind: 'ship', id: best.id };

  // 2. 港口（14px）
  best = null;
  for (const p of PORTS) {
    for (const off of [-360, 0, 360]) {
      const sp = cam.worldToScreen(p.x + off, p.y);
      const d = dist2(sp.x, sp.y, sx, sy);
      if (d < 15 * 15 && (!best || d < best.d)) best = { id: p.id, d };
    }
  }
  if (best) return { kind: 'port', id: best.id };

  // 3. 航线（8px）
  let bestRoute: { idx: number; d: number } | null = null;
  for (const rl of polylines) {
    for (const off of [-360, 0, 360]) {
      const pts = rl.pts;
      for (let i = 0; i < pts.length / 2 - 1; i++) {
        const a = cam.worldToScreen(pts[i * 2] + off, pts[i * 2 + 1]);
        const b = cam.worldToScreen(pts[(i + 1) * 2] + off, pts[(i + 1) * 2 + 1]);
        // 快速排除
        if (Math.max(a.x, b.x) < sx - 10 || Math.min(a.x, b.x) > sx + 10) continue;
        if (Math.max(a.y, b.y) < sy - 10 || Math.min(a.y, b.y) > sy + 10) continue;
        const d = segDist(sx, sy, a.x, a.y, b.x, b.y);
        if (d < 8 && (!bestRoute || d < bestRoute.d)) bestRoute = { idx: rl.routeIdx, d };
      }
    }
  }
  if (bestRoute != null) return { kind: 'route', id: polylines[bestRoute.idx].id };

  // 4. 风险区
  const w = cam.screenToWorld(sx, sy);
  for (const z of RISK_ZONES) {
    if (pointInPoly(wrapLon(w.x), w.y, z.poly)) return { kind: 'event', id: `risk:${z.id}` };
  }
  return { kind: 'none' };
}
