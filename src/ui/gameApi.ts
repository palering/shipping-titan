/**
 * 浏览器内高层互操作接口（window.__game）：
 * 供自动化探针、调试控制台与 AI 代理直接游玩本游戏。
 * 所有写操作仍经 Worker 命令进入模拟核心，保证与玩家操作同权。
 */
import { runtime } from './runtime';
import { useUiStore } from './store';
import { PORT_BY_ID, SHIP_TYPE_BY_ID, SHIP_TYPES } from '@/data/game-data';
import { fmtMoney } from '@/simulation/calc';
import type { CommandResult, CommandType, Snapshot } from '@/domain/types';

function needHost() {
  const h = runtime.host;
  if (!h) throw new Error('模拟尚未就绪（Worker 未初始化）');
  return h;
}
function snap(): Snapshot {
  const s = useUiStore.getState().snapshot;
  if (!s) throw new Error('暂无快照（游戏未开始）');
  return s;
}

/** 常用诊断摘要：现金 / 船队 / 航线 / 日期 */
function summary() {
  const s = snap();
  return {
    day: s.day, date: s.dateStr, cash: Math.round(s.company.cash), cashText: fmtMoney(s.company.cash),
    netFlow7d: Math.round(s.company.netFlow7d),
    career: s.career, tech: s.company.techLevel, dock: s.company.dockLevel,
    ships: s.ships.map((sh) => ({
      id: sh.id, name: sh.name, type: sh.typeId, status: sh.status, route: sh.routeId,
      at: sh.status === 'port' ? sh.lastPortId : sh.nextPortId, cond: Math.round(sh.condition),
      charter: sh.charter ? { ...sh.charter } : null,
    })),
    routes: s.routes.map((r) => ({
      id: r.id, name: r.name, ports: r.portIds, ships: r.shipIds.length,
      profit30d: Math.round(r.rev30d - r.cost30d),
    })),
    unlocked: s.ports.filter((p) => p.unlocked).map((p) => p.id),
    buildQueue: s.buildQueue.map((o) => ({ name: o.name, type: o.typeId, daysLeft: Math.ceil((o.deliverAtMin - s.minutes) / 1440) })),
    worldEvents: s.worldEvents.map((w) => ({ kind: w.kind, title: w.title, daysLeft: Math.max(0, w.endDay - s.day) })),
    staff: { count: s.staff.length, candidates: s.candidates.length, depts: s.depts },
    loan: { used: s.company.creditUsed, line: s.company.creditLine, dailyInterest: s.dailyInterest },
    messages: s.messages.slice(0, 8).map((m) => m.text),
  };
}

async function cmd(type: CommandType, targetId?: string, params?: Record<string, unknown>): Promise<CommandResult> {
  return needHost().command(type, targetId, params);
}

export const gameApi = {
  /** 诊断摘要 */
  summary,
  /** 完整快照（原始） */
  raw: () => snap(),
  /** 通用命令通道（与 UI 完全同权） */
  cmd,

  /* -------- 生涯 -------- */
  newCareer: (setup: { name: string; hqPortId: string; fundTier: string; perk: string }) => {
    needHost().newGame('career', setup);
    useUiStore.getState().setSessionStarted(true);
    useUiStore.getState().setAppStage('game');
  },
  newSandbox: () => {
    needHost().newGame('sandbox');
    useUiStore.getState().setSessionStarted(true);
    useUiStore.getState().setAppStage('game');
  },
  continueSave: () => {
    needHost().loadSlot('auto');
    useUiStore.getState().setSessionStarted(true);
    useUiStore.getState().setAppStage('game');
  },

  /* -------- 经营操作 -------- */
  unlock: (portId: string) => cmd('UNLOCK_PORT', portId),
  createRoute: (portIds: string[], name?: string) => cmd('CREATE_ROUTE', undefined, { portIds, name }),
  editRoute: (routeId: string, opts: { portIds?: string[]; name?: string }) => cmd('EDIT_ROUTE', routeId, opts),
  deleteRoute: (routeId: string) => cmd('DELETE_ROUTE', routeId),
  assign: (shipId: string, routeId: string) => cmd('ASSIGN_SHIP_TO_ROUTE', shipId, { routeId }),
  assignAll: (routeId: string) => {
    const idle = snap().ships.filter((s) => s.status === 'idle').map((s) => s.id);
    return cmd('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds: idle, routeId });
  },
  assignFleet: (shipIds: string[], routeId: string) => cmd('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds, routeId }),
  order: (typeId: string, name?: string) => cmd('ORDER_NEW_SHIP', undefined, { typeId, name }),
  upgradeCompany: (kind: 'tech' | 'dock') => cmd('UPGRADE_COMPANY', undefined, { kind }),
  setSpeed: (speed: 0 | 1 | 2 | 4) => cmd('SET_TIME_SPEED', undefined, { speed }),
  /** 调试/E2E：推进游戏时间（分钟），快照回传后生效 */
  advance: (minutes: number) => { needHost().advance(minutes); },
  /* -------- 金融 -------- */
  takeLoan: (amount: number) => cmd('TAKE_LOAN', undefined, { amount }),
  repayLoan: (amount: number) => cmd('REPAY_LOAN', undefined, { amount }),
  /* -------- 人力 -------- */
  hire: (candidateId: string) => cmd('HIRE_STAFF', candidateId),
  dismiss: (staffId: string) => cmd('DISMISS_STAFF', staffId),
  assignStaff: (staffId: string, dept: string | null) => cmd('ASSIGN_STAFF', staffId, { dept }),
  foundDept: (dept: 'finance' | 'ops' | 'tech' | 'liaison') => cmd('FOUND_DEPT', undefined, { dept }),
  /* -------- 市场 -------- */
  signContract: (routeId: string, good: string) => cmd('SIGN_CONTRACT', undefined, { routeId, good }),
  acceptOrder: (orderId: string, shipId: string) => cmd('ACCEPT_ORDER', orderId, { shipId }),
  cancelOrder: (orderId: string) => cmd('CANCEL_ORDER', orderId),
  setShipSpeed: (shipId: string, speedKn: number) => cmd('CHANGE_SHIP_SPEED', shipId, { speedKn }),
  maintain: (shipId: string) => cmd('SCHEDULE_MAINTENANCE', shipId),

  /* -------- 查询辅助 -------- */
  idleShips: () => snap().ships.filter((s) => s.status === 'idle').map((s) => ({ id: s.id, name: s.name, type: s.typeId })),
  shipTypes: () => SHIP_TYPES.map((t) => ({ id: t.id, name: t.name, price: t.price, tech: t.techLevel, dock: t.dockLevel, rate: t.ratePerNm })),
  ports: () => Object.values(PORT_BY_ID).map((p) => ({ id: p.id, name: p.name, level: p.level, unlocked: snap().ports.find((x) => x.id === p.id)?.unlocked })),
  route: (id: string) => snap().routes.find((r) => r.id === id),
  orders: () => snap().orders.map((o) => ({ ...o })),
  ship: (id: string) => {
    const s = snap().ships.find((x) => x.id === id);
    return s ? { ...s, typeName: SHIP_TYPE_BY_ID[s.typeId].name } : undefined;
  },
};

declare global {
  interface Window { __game?: typeof gameApi }
}
window.__game = gameApi;
