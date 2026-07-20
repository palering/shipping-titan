/** UI 侧航线路径注册表：内置航线 + 玩家自建航线（快照驱动动态扩展） */
import { ROUTE_METAS } from '@/data/game-data';
import { buildPathFromLegs, buildPathFromChain, chainFromPortIds, type BuiltPath } from '@/simulation/geo';
import type { RouteSnap } from '@/domain/types';

const routePaths = new Map<string, { default: BuiltPath; cape?: BuiltPath }>(
  ROUTE_METAS.map((m) => [
    m.id,
    { default: buildPathFromLegs(m.legs), cape: m.capeLegs ? buildPathFromLegs(m.capeLegs) : undefined },
  ]),
);
/** 路径签名：挂港或模式变化时重建（编辑航线场景） */
const routeSigs = new Map<string, string>();

export function getRoutePath(id: string): { default: BuiltPath; cape?: BuiltPath } | null {
  return routePaths.get(id) ?? null;
}

/** 同步自建航线路径（含编辑重建与删除清理）；返回是否有变更 */
export function ensureRoutePaths(routes: RouteSnap[]): boolean {
  let changed = false;
  const alive = new Set(routes.map((r) => r.id));
  for (const id of [...routePaths.keys()]) {
    if (!alive.has(id) && !ROUTE_METAS.some((m) => m.id === id)) {
      routePaths.delete(id);
      routeSigs.delete(id);
      changed = true;
    }
  }
  for (const r of routes) {
    const sig = r.portIds.join(',');
    if (routePaths.has(r.id) && routeSigs.get(r.id) === sig) continue;
    // 挂港循环序列：链尾追加回首站的闭合段
    const ids = r.portIds.length >= 2 ? [...r.portIds, r.portIds[0]] : r.portIds;
    const chain = chainFromPortIds(ids);
    if (!chain) continue;
    routePaths.set(r.id, { default: buildPathFromChain(chain, r.portIds) });
    routeSigs.set(r.id, sig);
    changed = true;
  }
  return changed;
}
