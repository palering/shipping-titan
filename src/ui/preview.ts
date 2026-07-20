/** 主线程预览计算：调速 / 改道 / 维修，与模拟核心使用同一套公式 */
import { SHIP_TYPE_BY_ID, PORT_BY_ID } from '@/data/game-data';
import { distNm, type BuiltPath } from '@/simulation/geo';
import { fuelTonsPerDay, canalFee } from '@/simulation/calc';
import { getRoutePath } from './routePaths';
import type { ShipSnap, Snapshot } from '@/domain/types';

export function routePath(routeId: string): { def: BuiltPath; cape?: BuiltPath } | null {
  const hit = getRoutePath(routeId);
  if (!hit) return null;
  return { def: hit.default, cape: hit.cape };
}

/** 下一挂靠港剩余海里 */
export function remainingToNextPort(ship: ShipSnap): number | null {
  if (!ship.routeId || !ship.nextPortId) return null;
  const rp = routePath(ship.routeId);
  if (!rp) return null;
  const bp = ship.variant === 'cape' && rp.cape ? rp.cape : rp.def;
  const pc = bp.portCalls.find((p) => p.portId === ship.nextPortId);
  if (!pc) return null;
  return Math.abs(pc.distNm - ship.posNm);
}

export interface ReroutePreview {
  toVariantLabel: string;
  deltaNm: number;
  deltaHours: number;
  deltaFuelTons: number;
  deltaFuelCost: number;
  canalSaving: number;
  deltaTotal: number;
  avoidsRisk: boolean;
}

/** 改道预览：对比当前变体与备选变体的剩余航程 */
export function reroutePreview(ship: ShipSnap, snap: Snapshot): ReroutePreview | null {
  if (ship.routeId !== 'R1' || ship.status !== 'sailing') return null;
  const rp = routePath('R1');
  if (!rp?.cape) return null;
  const t = SHIP_TYPE_BY_ID[ship.typeId];
  const cur = ship.variant === 'cape' ? rp.cape : rp.def;
  const alt = ship.variant === 'cape' ? rp.def : rp.cape;

  // 当前位置投影到备选路径
  let best = { d: Infinity, pos: 0 };
  for (let i = 0; i < alt.cumNm.length - 1; i++) {
    const ax = alt.path[i * 2], ay = alt.path[i * 2 + 1];
    const bx = alt.path[(i + 1) * 2], by = alt.path[(i + 1) * 2 + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let tt = ((ship.x - ax) * dx + (ship.y - ay) * dy) / len2;
    tt = Math.max(0, Math.min(1, tt));
    const d = distNm(ship.x, ship.y, ax + dx * tt, ay + dy * tt);
    if (d < best.d) best = { d, pos: alt.cumNm[i] + Math.sqrt(len2) * 60 * tt * Math.cos(((ay + by) / 2 * Math.PI) / 180) };
  }
  const v = Math.max(8, ship.speedKn);
  const curRemaining = ship.dir === 1 ? cur.totalNm - ship.posNm : ship.posNm;
  const altRemaining = ship.dir === 1 ? alt.totalNm - best.pos : best.pos;
  const deltaNm = altRemaining - curRemaining;
  const deltaHours = deltaNm / v;
  const fuelTpd = fuelTonsPerDay(t, v);
  const deltaFuelTons = (deltaHours / 24) * fuelTpd;
  const deltaFuelCost = deltaFuelTons * snap.fuelIndex;

  // 前方运河费差异
  const aheadFee = (bp: BuiltPath) =>
    bp.canalIdx
      .filter((c) => (ship.dir === 1 ? c.distNm > ship.posNm : c.distNm < ship.posNm))
      .reduce((a, c) => a + canalFee(c.waypointKey, snap.canalFeeMult), 0);
  const curFee = aheadFee(cur);
  const altFee = (() => {
    const bp = alt;
    return bp.canalIdx
      .filter((c) => (ship.dir === 1 ? c.distNm > best.pos : c.distNm < best.pos))
      .reduce((a, c) => a + canalFee(c.waypointKey, snap.canalFeeMult), 0);
  })();
  const canalSaving = curFee - altFee;

  return {
    toVariantLabel: ship.variant === 'cape' ? '苏伊士运河' : '好望角',
    deltaNm, deltaHours, deltaFuelTons, deltaFuelCost, canalSaving,
    deltaTotal: deltaFuelCost - canalSaving,
    avoidsRisk: ship.variant !== 'cape',
  };
}

export interface MaintenancePreviewInfo {
  portId: string;
  portName: string;
  arriveMin: number;
  days: number;
  cost: number;
}

/** 维修预览：下一个具备船厂的挂靠港 */
export function maintenancePreview(ship: ShipSnap): MaintenancePreviewInfo | null {
  if (!ship.routeId) return null;
  const rp = routePath(ship.routeId);
  if (!rp) return null;
  const bp = ship.variant === 'cape' && rp.cape ? rp.cape : rp.def;
  const eps = 1;
  const calls = ship.dir === 1
    ? bp.portCalls.filter((p) => p.distNm > ship.posNm + eps)
    : bp.portCalls.filter((p) => p.distNm < ship.posNm - eps).reverse();
  // 若当前在港且该港有船厂，立即可修
  const t = SHIP_TYPE_BY_ID[ship.typeId];
  const v = Math.max(8, ship.speedKn);
  if (ship.status === 'port' && ship.lastPortId && PORT_BY_ID[ship.lastPortId]?.hasYard) {
    return { portId: ship.lastPortId, portName: PORT_BY_ID[ship.lastPortId].name, arriveMin: 0, days: t.maintenanceDays, cost: t.maintenanceCost };
  }
  for (const pc of calls) {
    if (PORT_BY_ID[pc.portId]?.hasYard) {
      return {
        portId: pc.portId,
        portName: PORT_BY_ID[pc.portId].name,
        arriveMin: (Math.abs(pc.distNm - ship.posNm) / v) * 60,
        days: t.maintenanceDays,
        cost: t.maintenanceCost,
      };
    }
  }
  return null;
}

/** 海域名称（粗略） */
export function seaAreaOf(x: number, y: number): string {
  let lon = x % 360;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  const areas: [number, number, number, number, string][] = [
    [105, 125, 0, 25, '南海'], [120, 145, 25, 45, '西北太平洋'], [95, 110, -5, 8, '爪哇海'],
    [55, 75, 5, 28, '阿拉伯海'], [40, 60, 20, 30, '波斯湾'], [30, 45, 10, 20, '红海'],
    [30, 42, 30, 42, '地中海东部'], [-6, 30, 30, 42, '地中海'], [42, 60, 8, 18, '亚丁湾'],
    [60, 100, -10, 10, '印度洋'], [-45, -10, 35, 60, '北大西洋'], [-85, -70, 5, 25, '加勒比海'],
    [-130, -110, 25, 45, '东北太平洋'], [140, 175, -5, 40, '西太平洋'], [-180, -130, 30, 50, '北太平洋'],
    [-50, -30, -30, 5, '南大西洋'], [0, 20, 35, 60, '欧洲北海'], [110, 155, -45, -25, '澳洲海域'],
    [20, 40, -40, -20, '南非海域'], [95, 100, 0, 10, '马六甲海峡'],
  ];
  for (const [x0, x1, y0, y1, name] of areas) {
    if (lon >= x0 && lon <= x1 && y >= y0 && y <= y1) return name;
  }
  if (y > 40) return '北方海域';
  if (y < -30) return '南方海域';
  return '开阔大洋';
}
