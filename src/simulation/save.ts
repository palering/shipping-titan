/**
 * 存档：IndexedDB 持久化、导入导出与版本迁移。
 * IndexedDB 仅承担持久化，不作为运行时查询模型。
 */
import type { SaveFile, SaveSlotMeta, SimState } from '@/domain/types';
import { GAME_VERSION, SCHEMA_VERSION, EPOCH_MS, PORTS, portLink } from '@/data/game-data';
import { expandChain, buildPathFromChain, distNm } from './geo';

const DB_NAME = 'shipping-group-sim';
const STORE = 'saves';
export const SLOTS = ['auto', 'slot1', 'slot2', 'slot3'] as const;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPut(slot: string, value: SaveFile): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, slot);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

export async function idbGet(slot: string): Promise<SaveFile | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(slot);
    req.onsuccess = () => { db.close(); resolve((req.result as SaveFile) ?? null); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export async function idbList(): Promise<SaveSlotMeta[]> {
  const out: SaveSlotMeta[] = [];
  for (const slot of SLOTS) {
    try {
      const f = await idbGet(slot);
      if (f) out.push(metaOf(slot, f));
    } catch { /* 忽略损坏槽位 */ }
  }
  return out;
}

export function metaOf(slot: string, f: SaveFile): SaveSlotMeta {
  const day = Math.floor(f.state.minutes / 1440);
  const date = new Date(EPOCH_MS + f.state.minutes * 60000);
  return {
    slot,
    name: slot === 'auto' ? '自动存档' : `手动存档 ${slot.replace('slot', '')}`,
    savedAt: f.savedAt,
    day,
    dateStr: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`,
    cash: f.state.company.cash,
    ships: f.state.ships.length,
  };
}

/* ---------------- 序列化与迁移 ---------------- */

export function makeSaveFile(state: SimState): SaveFile {
  return {
    schemaVersion: SCHEMA_VERSION,
    gameVersion: GAME_VERSION,
    createdAt: Date.now(),
    savedAt: Date.now(),
    randomSeed: state.randomSeed,
    state,
  };
}

/** 顺序迁移函数表：from version N → N+1 */
const MIGRATIONS: Record<number, (state: SimState) => SimState> = {
  // 示例：0 → 1（预留）
  0: (s) => ({ ...s, schemaVersion: 1 }),
  // 1 → 2：补充生涯模式字段（旧存档视为沙盒模式，全部港口已解锁）
  1: (s) => ({
    ...s,
    schemaVersion: 2,
    career: s.career ?? false,
    unlockedPorts: s.unlockedPorts ?? PORTS.map((p) => p.id),
    founderPerk: s.founderPerk ?? null,
    routeCounter: s.routeCounter ?? 0,
  }),
  // 2 → 3：货物/产业/世界事件/金融/人力系统字段
  2: (s) => ({
    ...s,
    schemaVersion: 3,
    cargoCounter: s.cargoCounter ?? 0,
    marketIdx: s.marketIdx ?? {},
    econShift: s.econShift ?? {},
    firedShifts: s.firedShifts ?? [],
    worldEvents: s.worldEvents ?? [],
    worldEventCounter: s.worldEventCounter ?? (Math.floor(s.minutes / 1440) + 14),
    staff: s.staff ?? [],
    candidates: s.candidates ?? [],
    candidateDay: s.candidateDay ?? -12,
    depts: s.depts ?? [],
    contracts: s.contracts ?? [],
    staffCounter: s.staffCounter ?? 0,
    lastInterest: s.lastInterest ?? 0,
    ships: s.ships.map((sh) => ({ ...sh, manifest: sh.manifest ?? [] })),
  }),
  // 3 → 4：航线运行模式（往返/环线，历史字段，v8 起废除）
  3: (s) => ({
    ...s,
    schemaVersion: 4,
    routes: s.routes.map((r) => ({ ...r, pattern: (r as { pattern?: string }).pattern ?? 'shuttle' })) as SimState['routes'],
  }),
  // 4 → 5：现货运输订单
  4: (s) => ({
    ...s,
    schemaVersion: 5,
    orders: s.orders ?? [],
    orderCounter: s.orderCounter ?? 0,
  }),
  // 5 → 6：订单统计与生涯引导任务
  5: (s) => ({
    ...s,
    schemaVersion: 6,
    ordersAccepted: s.ordersAccepted ?? 0,
    ordersDone: s.ordersDone ?? 0,
    doneQuests: s.doneQuests ?? [],
  }),
  // 6 → 7：订单专线（船舶 charter 状态）
  6: (s) => ({
    ...s,
    schemaVersion: 7,
    ships: s.ships.map((sh) => ({ ...sh, charter: sh.charter ?? null })),
  }),
  // 7 → 8：航线底层重构——pattern（shuttle/loop）废除，统一为挂港循环序列；
  //        旧往返航线 [A,B,C] 展开为 [A,B,C,B]，在航船按位置映射到新序列
  7: (s) => {
    const expandSeq = (ids: string[], pattern?: string): string[] =>
      pattern === 'shuttle' && ids.length > 2 ? [...ids, ...ids.slice(1, -1).reverse()] : [...ids];
    const routes = s.routes.map((r) => {
      const pattern = (r as { pattern?: string }).pattern;
      const ids = expandSeq(r.portIds, pattern);
      const chain: string[] = [ids[0]];
      let ok = ids.length >= 2;
      if (ok) {
        for (let i = 1; i <= ids.length; i++) {
          const link = portLink(ids[i - 1], ids[i % ids.length]);
          if (!link) { ok = false; break; }
          chain.push(...link.via, ids[i % ids.length]);
        }
      }
      const rest = { ...(r as unknown as Record<string, unknown>) };
      delete rest.pattern;
      return { ...rest, portIds: ids, chain: ok ? chain : r.chain } as SimState['routes'][number];
    });
    const ships = s.ships.map((sh) => {
      const oldRoute = s.routes.find((r) => r.id === sh.routeId);
      const newRoute = routes.find((r) => r.id === sh.routeId);
      if (!newRoute || sh.status === 'idle') return { ...sh, dir: 1 as const };
      // 旧折返段位置映射：dir=-1 → 新序列位置 2L-pos（L=旧单程链长）
      let pos = sh.posNm;
      if (sh.dir === -1 && (oldRoute as { pattern?: string })?.pattern === 'shuttle') {
        // 旧单程链长 L（海里）：沿展开路径累计
        const ep = expandChain(oldRoute!.chain);
        let l = 0;
        for (let i = 1; i < ep.length / 2; i++) l += distNm(ep[(i - 1) * 2], ep[(i - 1) * 2 + 1], ep[i * 2], ep[i * 2 + 1]);
        pos = Math.max(0, 2 * l - pos);
      }
      const bp = buildPathFromChain(newRoute.chain, newRoute.portIds);
      return {
        ...sh, dir: 1 as const,
        posNm: Math.min(pos, bp.totalNm),
        path: bp.path, cumNm: bp.cumNm, portCalls: bp.portCalls, canals: bp.canalIdx,
      };
    });
    return { ...s, schemaVersion: 8, routes, ships };
  },
};

export function migrateSave(file: SaveFile): SaveFile {
  let v = file.schemaVersion;
  let state = file.state;
  while (v < SCHEMA_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`缺少从存档版本 ${v} 的迁移路径`);
    state = m(state);
    v++;
  }
  return { ...file, schemaVersion: SCHEMA_VERSION, state };
}

export function validateSave(file: unknown): file is SaveFile {
  if (!file || typeof file !== 'object') return false;
  const f = file as SaveFile;
  return (
    typeof f.schemaVersion === 'number' &&
    typeof f.gameVersion === 'string' &&
    typeof f.randomSeed === 'number' &&
    !!f.state &&
    typeof f.state.minutes === 'number' &&
    Array.isArray(f.state.ships) &&
    Array.isArray(f.state.routes) &&
    !!f.state.company &&
    typeof f.state.company.cash === 'number'
  );
}

export function exportSaveFile(file: SaveFile): Blob {
  return new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
}

export async function parseSaveText(text: string): Promise<SaveFile> {
  const data = JSON.parse(text) as unknown;
  if (!validateSave(data)) throw new Error('存档格式无效或已损坏');
  return migrateSave(data);
}
