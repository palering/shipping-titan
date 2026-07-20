/**
 * 地理与航路计算：等距圆柱投影下的海里距离、路径展开、回卷处理。
 * 1 纬度度 = 60 海里。
 */
import { PORT_BY_ID, WAYPOINTS, TOLL_FEES, portLink } from '@/data/game-data';
import type { RouteLegDef } from '@/domain/types';

export const NM_PER_DEG = 60;

/** 两点间海里距离（等距圆柱近似，x 未回卷亦可） */
export function distNm(ax: number, ay: number, bx: number, by: number): number {
  let dx = bx - ax;
  if (dx > 180) dx -= 360;
  if (dx < -180) dx += 360;
  const my = (ay + by) / 2;
  const dxn = dx * Math.cos((my * Math.PI) / 180) * NM_PER_DEG;
  const dyn = (by - ay) * NM_PER_DEG;
  return Math.hypot(dxn, dyn);
}

export function anchorOf(key: string): { x: number; y: number } {
  const p = PORT_BY_ID[key];
  if (p) return { x: p.ax, y: p.ay };
  const w = WAYPOINTS[key];
  if (w) return w;
  throw new Error(`未知航路点: ${key}`);
}

/** 展开键链为坐标点，并按经度连续性回卷展开（避免跨日界线长线段） */
export function expandChain(chain: string[]): number[] {
  const out: number[] = [];
  let offset = 0;
  let prevX: number | null = null;
  for (const key of chain) {
    let { x, y } = anchorOf(key);
    if (prevX !== null) {
      let xx = x + offset;
      while (xx - prevX > 180) { offset -= 360; xx = x + offset; }
      while (xx - prevX < -180) { offset += 360; xx = x + offset; }
      x = xx;
    }
    out.push(x, y);
    prevX = x;
  }
  return out;
}

export interface BuiltPath {
  path: number[];       // 展平坐标（未回卷）
  cumNm: number[];      // 每个点的累计海里
  totalNm: number;
  portCalls: { portId: string; distNm: number }[];
  canalIdx: { waypointKey: string; distNm: number }[];
}

/** 由港口航段定义构建完整航路（含挂靠港里程、运河费位置） */
export function buildPathFromLegs(legs: RouteLegDef[]): BuiltPath {
  const chain: string[] = [];
  const portKeys: string[] = [];
  legs.forEach((leg, i) => {
    if (i === 0) { chain.push(leg.from); portKeys.push(leg.from); }
    for (const v of leg.via) chain.push(v);
    chain.push(leg.to); portKeys.push(leg.to);
  });
  return buildPathFromChain(chain);
}

/** 由港口序列构建完整键链（查两两航路表）；任一段无航路返回 null */
export function chainFromPortIds(portIds: string[]): string[] | null {
  if (portIds.length < 2) return null;
  const chain: string[] = [portIds[0]];
  for (let i = 1; i < portIds.length; i++) {
    const link = portLink(portIds[i - 1], portIds[i]);
    if (!link) return null;
    chain.push(...link.via, portIds[i]);
  }
  return chain;
}

/**
 * 由完整键链（港口 + 航路点）构建路径（自建航线使用）。
 * stopSeq：玩家选定的挂港序列（可含重复港表达局部回环）——
 * 某港口在链上第 n 次出现时，仅当它在 stopSeq 中出现次数 ≥ n 才停靠；
 * 这样"玩家重复选定的枢纽港每次都停"，而"途经的咽喉港（不在序列内）过而不停"。
 * stopSeq 缺省：链上所有港口首次出现处停靠（兼容旧调用）。
 */
export function buildPathFromChain(chain: string[], stopSeq?: string[]): BuiltPath {
  const path = expandChain(chain);
  const cumNm: number[] = [0];
  for (let i = 1; i < path.length / 2; i++) {
    cumNm.push(cumNm[i - 1] + distNm(path[(i - 1) * 2], path[(i - 1) * 2 + 1], path[i * 2], path[i * 2 + 1]));
  }
  const stopCount = new Map<string, number>();
  if (stopSeq) for (const p of stopSeq) stopCount.set(p, (stopCount.get(p) ?? 0) + 1);
  // 挂靠港与关口（运河/海峡）点：键 → 路径索引
  const portCalls: { portId: string; distNm: number }[] = [];
  const canalIdx: { waypointKey: string; distNm: number }[] = [];
  const seen = new Map<string, number>();
  chain.forEach((key, i) => {
    if (PORT_BY_ID[key]) {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (stopSeq ? n <= (stopCount.get(key) ?? 0) : n === 1) {
        portCalls.push({ portId: key, distNm: cumNm[i] });
      }
    } else if (TOLL_FEES[key]) canalIdx.push({ waypointKey: key, distNm: cumNm[i] });
  });
  return { path, cumNm, totalNm: cumNm[cumNm.length - 1], portCalls, canalIdx };
}

/** 沿路径按里程采样位置与航向 */
export function samplePath(path: number[], cumNm: number[], posNm: number): { x: number; y: number; heading: number } {
  const total = cumNm[cumNm.length - 1];
  const p = Math.max(0, Math.min(total, posNm));
  let lo = 0, hi = cumNm.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumNm[mid] <= p) lo = mid; else hi = mid;
  }
  const d = cumNm[hi] - cumNm[lo] || 1;
  const t = (p - cumNm[lo]) / d;
  const ax = path[lo * 2], ay = path[lo * 2 + 1];
  const bx = path[hi * 2], by = path[hi * 2 + 1];
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, heading: Math.atan2(by - ay, bx - ax) };
}

/** 经度回卷到 [-180,180) */
export function wrapLon(x: number): number {
  let v = x % 360;
  if (v >= 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

/** 点是否在多边形内（射线法，poly 为展平坐标） */
export function pointInPoly(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2], yi = poly[i * 2 + 1];
    const xj = poly[j * 2], yj = poly[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
