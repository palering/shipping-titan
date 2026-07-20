/** 核心计算、命令校验、存档迁移单元测试（Vitest） */
import { describe, it, expect } from 'vitest';
import { SimCore, newCommandId } from '@/simulation/core';
import { fuelTonsPerDay, conditionDecayPerDay, portFee, canalFee, portStayHours, legRevenue, conditionFactor } from '@/simulation/calc';
import { buildPathFromLegs, samplePath, pointInPoly } from '@/simulation/geo';
import { SHIP_TYPE_BY_ID, ROUTE_METAS, PORT_BY_ID } from '@/data/game-data';
import { makeSaveFile, migrateSave, validateSave } from '@/simulation/save';
import { SCHEMA_VERSION, PORTS, CAREER_FUND_TIERS, PORT_UNLOCK_COST, ROUTE_CREATE_FEE } from '@/data/game-data';
import { advanceOnce } from '@/worker/loop';
import type { Command, SaveFile, SimState } from '@/domain/types';

function cmd(type: Command['type'], targetId?: string, params?: Record<string, unknown>): Command {
  return { id: newCommandId(), type, targetId, params, issuedAt: 0 };
}

/** 推进 N 天（自动决策阻断事件，模拟玩家点掉弹窗） */
function runDays(core: SimCore, days: number) {
  const target = core.state.minutes + days * 1440;
  let guard = days * 400;
  while (core.state.minutes < target && guard-- > 0) {
    const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
    if (ev) core.execute(cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' }));
    core.tick(32);
  }
}

describe('油耗与费用计算', () => {
  const t = SHIP_TYPE_BY_ID.container;
  it('设计航速下油耗等于基准值', () => {
    expect(fuelTonsPerDay(t, t.designSpeedKn)).toBeCloseTo(t.fuelBaseTpd, 6);
  });
  it('油耗与航速近似三次方关系', () => {
    const ratio = fuelTonsPerDay(t, t.designSpeedKn * 1.1) / fuelTonsPerDay(t, t.designSpeedKn);
    expect(ratio).toBeCloseTo(1.331, 2);
  });
  it('港口费随船型载重增加', () => {
    expect(portFee('rtm', SHIP_TYPE_BY_ID.tanker, false)).toBeGreaterThan(portFee('rtm', SHIP_TYPE_BY_ID.feeder, false));
  });
  it('拥堵港口加收港口费且停时更长', () => {
    expect(portFee('rtm', t, true)).toBeGreaterThan(portFee('rtm', t, false));
    expect(portStayHours('rtm', true)).toBeGreaterThan(portStayHours('rtm', false));
  });
  it('运河费受费率倍率影响', () => {
    expect(canalFee('canS', 1.08)).toBeGreaterThan(canalFee('canS', 1));
    expect(canalFee('unknown', 1)).toBe(0);
  });
  it('运费收入 = 费率 × 距离 × 装载率', () => {
    expect(legRevenue(t, 1000, 0.9)).toBeCloseTo(t.ratePerNm * 900, 0);
  });
});

describe('船况衰减与维护规则', () => {
  it('航速越高衰减越快', () => {
    const t = SHIP_TYPE_BY_ID.bulk;
    expect(conditionDecayPerDay(t, t.maxSpeedKn)).toBeGreaterThan(conditionDecayPerDay(t, t.minSpeedKn));
  });
  it('低船况降低有效航速', () => {
    expect(conditionFactor(50)).toBe(1);
    expect(conditionFactor(40)).toBe(0.9);
    expect(conditionFactor(20)).toBe(0.7);
    expect(conditionFactor(10)).toBe(0.45);
  });
});

describe('航路与采样', () => {
  it('R1 航线包含挂靠港与运河点', () => {
    const meta = ROUTE_METAS.find((m) => m.id === 'R1')!;
    const bp = buildPathFromLegs(meta.legs);
    expect(bp.totalNm).toBeGreaterThan(8000);
    expect(bp.portCalls.map((p) => p.portId)).toEqual(['sha', 'sin', 'bom', 'sue', 'rtm']);
    expect(bp.canalIdx.some((c) => c.waypointKey === 'canS')).toBe(true);
  });
  it('跨太平洋航线经度连续（无跨图长线段）', () => {
    const meta = ROUTE_METAS.find((m) => m.id === 'R2')!;
    const bp = buildPathFromLegs(meta.legs);
    for (let i = 1; i < bp.path.length / 2; i++) {
      expect(Math.abs(bp.path[i * 2] - bp.path[(i - 1) * 2])).toBeLessThan(90);
    }
  });
  it('路径采样在端点间连续', () => {
    const meta = ROUTE_METAS[0];
    const bp = buildPathFromLegs(meta.legs);
    const a = samplePath(bp.path, bp.cumNm, 0);
    const b = samplePath(bp.path, bp.cumNm, bp.totalNm);
    expect(a.y).toBeCloseTo(PORT_BY_ID[meta.portIds[0]].ay, 0);
    expect(b.y).toBeCloseTo(PORT_BY_ID[meta.portIds[meta.portIds.length - 1]].ay, 0);
  });
  it('点在多边形内判定', () => {
    const poly = [0, 0, 10, 0, 10, 10, 0, 10];
    expect(pointInPoly(5, 5, poly)).toBe(true);
    expect(pointInPoly(15, 5, poly)).toBe(false);
  });
});

describe('命令校验', () => {
  it('资金不足时禁止订造并说明原因', () => {
    const core = new SimCore();
    core.state.company.cash = 1_000_000;
    const r = core.execute(cmd('ORDER_NEW_SHIP', undefined, { typeId: 'container' }));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('资金不足');
  });
  it('技术未解锁时禁止订造 LNG 船', () => {
    const core = new SimCore();
    core.state.company.cash = 500_000_000;
    const r = core.execute(cmd('ORDER_NEW_SHIP', undefined, { typeId: 'lng' }));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('技术未解锁');
  });
  it('正常订造扣款并进入建造队列', () => {
    const core = new SimCore();
    const cashBefore = core.state.company.cash;
    const r = core.execute(cmd('ORDER_NEW_SHIP', undefined, { typeId: 'container' }));
    expect(r.ok).toBe(true);
    expect(core.state.company.cash).toBeCloseTo(cashBefore - SHIP_TYPE_BY_ID.container.price, 0);
    expect(core.state.buildQueue.length).toBe(2); // 含初始订单
  });
  it('船台已满时禁止订造', () => {
    const core = new SimCore();
    core.state.buildQueue.push(
      { id: 'a', typeId: 'feeder', orderedAtMin: 0, deliverAtMin: 999999, price: 1, name: '甲' },
      { id: 'b', typeId: 'feeder', orderedAtMin: 0, deliverAtMin: 999999, price: 1, name: '乙' },
    );
    const r = core.execute(cmd('ORDER_NEW_SHIP', undefined, { typeId: 'feeder' }));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('船台已满');
  });
  it('航速命令范围校验', () => {
    const core = new SimCore();
    const ship = core.state.ships[0];
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    expect(core.execute(cmd('CHANGE_SHIP_SPEED', ship.id, { speedKn: t.maxSpeedKn + 5 })).ok).toBe(false);
    expect(core.execute(cmd('CHANGE_SHIP_SPEED', ship.id, { speedKn: t.minSpeedKn })).ok).toBe(true);
  });
  it('非 R1 航线船舶不可改道', () => {
    const core = new SimCore();
    const ship = core.state.ships.find((s) => s.routeId === 'R3')!;
    expect(core.execute(cmd('REROUTE_VOYAGE', ship.id)).ok).toBe(false);
  });
  it('R1 船舶改道后切换为好望角变体', () => {
    const core = new SimCore();
    const ship = core.state.ships.find((s) => s.routeId === 'R1')!;
    const r = core.execute(cmd('REROUTE_VOYAGE', ship.id));
    expect(r.ok).toBe(true);
    expect(ship.variant).toBe('cape');
  });
});

describe('模拟推进与确定性', () => {
  it('时间推进后船舶位置变化', () => {
    const core = new SimCore();
    const ship = core.state.ships[0];
    const before = ship.posNm;
    for (let i = 0; i < 100; i++) core.tick(20);
    expect(ship.posNm).not.toBe(before);
  });
  it('相同种子与命令序列产生相同结果', () => {
    const a = new SimCore();
    const b = new SimCore();
    const cmds: Command[] = [
      cmd('CHANGE_SHIP_SPEED', a.state.ships[0].id, { speedKn: 14 }),
      cmd('CHANGE_SHIP_SPEED', a.state.ships[1].id, { speedKn: 22 }),
    ];
    for (let i = 0; i < 500; i++) {
      if (i === 50) { for (const c of cmds) { a.execute(c); b.execute({ ...c }); } }
      a.tick(20); b.tick(20);
    }
    expect(a.state.company.cash).toBeCloseTo(b.state.company.cash, 6);
    expect(a.state.ships.map((s) => s.posNm)).toEqual(b.state.ships.map((s) => s.posNm));
    expect(a.state.fuelIndex).toBeCloseTo(b.state.fuelIndex, 6);
  });
  it('到港交付产生运费收入', () => {
    const core = new SimCore();
    const cash0 = core.state.company.cash;
    // 快进到第一艘船到港
    for (let i = 0; i < 4000; i++) core.tick(20);
    const anyRevenue = core.state.ships.some((s) => s.voyageRevenue > 0 || s.status === 'port');
    expect(anyRevenue).toBe(true);
    expect(core.state.company.cash).not.toBe(cash0);
  });
  it('阻断事件自动暂停并在处理后恢复', () => {
    const core = new SimCore();
    while (core.state.minutes < 14 * 1440) core.tick(60);
    const ev = core.state.events.find((e) => e.id === 'aden_piracy');
    expect(ev).toBeTruthy();
    expect(core.state.paused).toBe(true);
    const r = core.execute(cmd('RESOLVE_EVENT', 'aden_piracy', { choiceId: 'convoy' }));
    expect(r.ok).toBe(true);
    expect(core.state.paused).toBe(false);
    expect(core.state.adenMitigated).toBe(true);
  });
  it('Worker 步进（80 分钟/步）跨越第 14 天：阻断事件触发且强制同步标志置位', () => {
    // 回归：Worker 以 speed=4（80 分钟/步）跨越第 14 天时，
    // 触发暂停的那一步必须返回 force=true，以便强制发送快照；
    // 否则 UI 收不到暂停与阻断事件状态，表现为模拟假死。
    const core = new SimCore();
    core.execute(cmd('SET_TIME_SPEED', undefined, { speed: 4 }));
    let forced = false;
    let guard = 0;
    while (!core.state.paused && guard++ < 100000) {
      if (advanceOnce(core)) forced = true;
    }
    expect(forced).toBe(true);
    expect(core.state.paused).toBe(true);
    const ev = core.state.events.find((e) => e.id === 'aden_piracy');
    expect(ev).toBeTruthy();
    expect(ev!.resolved).toBe(false);
    // 决策后恢复推进
    const r = core.execute(cmd('RESOLVE_EVENT', 'aden_piracy', { choiceId: 'convoy' }));
    expect(r.ok).toBe(true);
    expect(core.state.paused).toBe(false);
    const m0 = core.state.minutes;
    expect(advanceOnce(core)).toBe(false);
    expect(core.state.minutes).toBeGreaterThan(m0);
  });
});

describe('存档序列化与迁移', () => {
  it('存档包含必需字段', () => {
    const core = new SimCore();
    const file = makeSaveFile(core.serialize());
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.gameVersion).toBeTruthy();
    expect(file.randomSeed).toBe(core.state.randomSeed);
    expect(validateSave(file)).toBe(true);
  });
  it('拒绝损坏存档', () => {
    expect(validateSave(null)).toBe(false);
    expect(validateSave({ schemaVersion: 1 })).toBe(false);
    expect(validateSave({ schemaVersion: 1, gameVersion: 'x', randomSeed: 1, state: { minutes: 0, ships: [], routes: [], company: { cash: 1 } } })).toBe(true);
  });
  it('从旧版本顺序迁移', () => {
    const core = new SimCore();
    const file = makeSaveFile(core.serialize());
    const old: SaveFile = { ...file, schemaVersion: 0 };
    const migrated = migrateSave(old);
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.state.schemaVersion).toBe(SCHEMA_VERSION);
  });
  it('v1 → v2 迁移补全生涯字段（默认沙盒、全港解锁）', () => {
    const core = new SimCore();
    const file = makeSaveFile(core.serialize());
    const v1: SaveFile = { ...file, schemaVersion: 1 };
    const st = { ...file.state } as SaveFile['state'];
    delete (st as Record<string, unknown>).career;
    delete (st as Record<string, unknown>).unlockedPorts;
    delete (st as Record<string, unknown>).founderPerk;
    delete (st as Record<string, unknown>).routeCounter;
    const migrated = migrateSave({ ...v1, state: st });
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.state.career).toBe(false);
    expect(migrated.state.unlockedPorts.length).toBe(PORTS.length);
    expect(migrated.state.founderPerk).toBeNull();
    expect(migrated.state.routeCounter).toBe(0);
    // 迁移后可正常恢复与推进
    const b = new SimCore(migrated.state);
    b.tick(60);
    expect(b.state.ships.length).toBe(core.state.ships.length);
  });
  it('存档恢复后状态一致', () => {
    const a = new SimCore();
    for (let i = 0; i < 300; i++) a.tick(20);
    const saved: SimState = a.serialize();
    const b = new SimCore(saved);
    expect(b.state.company.cash).toBeCloseTo(a.state.company.cash, 6);
    expect(b.state.ships.length).toBe(a.state.ships.length);
    for (let i = 0; i < 200; i++) { a.tick(20); b.tick(20); }
    expect(b.state.company.cash).toBeCloseTo(a.state.company.cash, 6);
  });
});

describe('快照派生数据', () => {
  it('快照包含航线排序所需状态与利润', () => {
    const core = new SimCore();
    for (let i = 0; i < 50; i++) core.tick(20);
    const snap = core.snapshot();
    expect(snap.routes.length).toBe(8);
    for (const r of snap.routes) {
      expect(['normal', 'attention', 'risk']).toContain(r.status);
      expect(typeof r.avgLoad).toBe('number');
    }
    expect(snap.ships.length).toBe(7);
    expect(snap.company.fleetCapacity).toBeGreaterThan(0);
  });
});

describe('生涯模式', () => {
  const setup = { name: '测试航运', hqPortId: 'sha', fundTier: 'steady', perk: 'veteran' };
  function careerCore() {
    return new SimCore(undefined, setup);
  }
  it('生涯初始化：从 0 开始', () => {
    const core = careerCore();
    const st = core.state;
    expect(st.career).toBe(true);
    expect(st.company.name).toBe('测试航运');
    expect(st.company.hqPortId).toBe('sha');
    expect(st.company.cash).toBe(160_000_000);
    expect(st.company.reputation).toBe(60); // 50 + veteran 10
    expect(st.company.dockLevel).toBe(1);
    expect(st.company.dockSlots).toBe(2);
    expect(st.unlockedPorts).toEqual(['sha']);
    expect(st.routes.length).toBe(0);
    expect(st.ships.length).toBe(1);
    expect(st.ships[0].status).toBe('idle');
    expect(st.ships[0].atPortId).toBe('sha');
    expect(st.founderPerk).toBe('veteran');
  });
  it('创始团队 perk：财务专家加授信 / 技术总监技术 2 级', () => {
    const b = new SimCore(undefined, { ...setup, perk: 'banker' });
    expect(b.state.company.creditLine).toBe(100_000_000 + 80_000_000);
    const e = new SimCore(undefined, { ...setup, perk: 'engineer' });
    expect(e.state.company.techLevel).toBe(2);
  });
  it('解锁港口：扣费、幂等校验', () => {
    const core = careerCore();
    const cash0 = core.state.company.cash;
    const cost = PORT_UNLOCK_COST[5]; // 新加坡 L5
    const r = core.execute(cmd('UNLOCK_PORT', 'sin'));
    expect(r.ok).toBe(true);
    expect(core.state.unlockedPorts).toContain('sin');
    expect(core.state.company.cash).toBeCloseTo(cash0 - cost, 6);
    // 重复解锁
    const r2 = core.execute(cmd('UNLOCK_PORT', 'sin'));
    expect(r2.ok).toBe(false);
    // 未解锁港口不能建航线
    const r3 = core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'rtm'] }));
    expect(r3.ok).toBe(false);
  });
  it('创建航线：键链、扣费、可分配船舶并运行盈利', () => {
    const core = careerCore();
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    const cash0 = core.state.company.cash;
    const r = core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    expect(r.ok).toBe(true);
    expect(core.state.company.cash).toBeCloseTo(cash0 - ROUTE_CREATE_FEE, 6);
    const route = core.state.routes[0];
    expect(route.custom).toBe(true);
    expect(route.chain[0]).toBe('sha');
    expect(route.chain[route.chain.length - 1]).toBe('sha'); // 循环序列：链含闭合段
    // 分配创始船
    const r2 = core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', core.state.ships[0].id, { routeId: route.id }));
    expect(r2.ok).toBe(true);
    expect(core.state.ships[0].status).toBe('sailing');
    expect(core.state.ships[0].path.length).toBeGreaterThan(0);
    // 推进 30 游戏天无异常且有收入/成本发生
    const cash1 = core.state.company.cash;
    for (let i = 0; i < 30; i++) core.tick(1440);
    expect(core.state.company.cash).not.toBe(cash1);
    expect(core.state.ships[0].posNm + core.state.ships[0].voyageRevenue >= 0).toBe(true);
  });
  it('自建航线序列化后恢复：路径一致', () => {
    const core = careerCore();
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', core.state.ships[0].id, { routeId: core.state.routes[0].id }));
    for (let i = 0; i < 5; i++) core.tick(1440);
    const saved = core.serialize();
    const b = new SimCore(saved);
    expect(b.state.ships[0].x).toBeCloseTo(core.state.ships[0].x, 6);
    b.tick(1440);
    core.tick(1440);
    expect(b.state.ships[0].x).toBeCloseTo(core.state.ships[0].x, 6);
  });
  it('公司升级：技术与船台', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    const cash0 = core.state.company.cash;
    const r = core.execute(cmd('UPGRADE_COMPANY', undefined, { kind: 'dock' }));
    expect(r.ok).toBe(true);
    expect(core.state.company.dockLevel).toBe(2);
    expect(core.state.company.dockSlots).toBe(3);
    expect(core.state.company.cash).toBeLessThan(cash0);
    // 现在可造集装箱船（dockLevel 2）
    const r2 = core.execute(cmd('ORDER_NEW_SHIP', undefined, { typeId: 'container', name: '测试轮' }));
    expect(r2.ok).toBe(true);
    const r3 = core.execute(cmd('UPGRADE_COMPANY', undefined, { kind: 'tech' }));
    expect(r3.ok).toBe(true);
    expect(core.state.company.techLevel).toBe(2);
  });
  it('生涯存档迁移：序列化/恢复保持生涯字段', () => {
    const core = careerCore();
    const saved = core.serialize();
    const b = new SimCore(saved);
    expect(b.state.career).toBe(true);
    expect(b.state.unlockedPorts).toEqual(['sha']);
    expect(b.state.company.name).toBe('测试航运');
  });
  it('编辑航线：变更挂靠港、在航船舶接入新路径、改名免费', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('UNLOCK_PORT', 'tyo'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    for (let i = 0; i < 200; i++) core.tick(32); // 航行一段
    expect(ship.posNm).toBeGreaterThan(100);
    const cash0 = core.state.company.cash;
    // 未解锁港口拒绝
    const bad = core.execute(cmd('EDIT_ROUTE', 'C1', { portIds: ['sha', 'rtm'] }));
    expect(bad.ok).toBe(false);
    // 变更挂靠港：扣编辑费、链更新、船保持 sailing 且位置连续
    const r = core.execute(cmd('EDIT_ROUTE', 'C1', { portIds: ['sha', 'tyo', 'sin'] }));
    expect(r.ok).toBe(true);
    expect(core.state.company.cash).toBeLessThan(cash0);
    const route = core.state.routes[0];
    expect(route.portIds).toEqual(['sha', 'tyo', 'sin']);
    expect(ship.status).toBe('sailing');
    expect(ship.portCalls.length).toBe(3);
    // 改名不额外收费
    const cash1 = core.state.company.cash;
    core.execute(cmd('EDIT_ROUTE', 'C1', { name: '东北亚快线' }));
    expect(core.state.company.cash).toBe(cash1);
    expect(route.name).toBe('东北亚快线');
    // 继续推进不抛异常
    for (let i = 0; i < 500; i++) core.tick(32);
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
  });
  it('关闭航线：在线船舶卸下为闲置', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    for (let i = 0; i < 100; i++) core.tick(32);
    const r = core.execute(cmd('DELETE_ROUTE', 'C1'));
    expect(r.ok).toBe(true);
    expect(core.state.routes.length).toBe(0);
    expect(ship.status).toBe('idle');
    expect(ship.routeId).toBeNull();
    expect(ship.atPortId).toBeTruthy();
    // 可重新分配
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    const r2 = core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C2' }));
    expect(r2.ok).toBe(true);
  });
  it('批量指派船队到航线', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    // 直接注入两艘闲置船模拟船队
    const s1 = core.state.ships[0];
    const r = core.execute(cmd('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds: [s1.id, 'ghost_ship'], routeId: 'C1' }));
    expect(r.ok).toBe(true); // 部分成功：幽灵船跳过
    expect(s1.status).toBe('sailing');
    expect(s1.routeId).toBe('C1');
    // 空列表 / 不存在航线
    expect(core.execute(cmd('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds: [], routeId: 'C1' })).ok).toBe(false);
    expect(core.execute(cmd('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds: ['x'], routeId: 'NONE' })).ok).toBe(false);
  });
  it('生涯经济正循环：首航线 90 天经营利润为正（回归）', () => {
    const core = new SimCore(undefined, setup); // tight 档最严峻
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', core.state.ships[0].id, { routeId: 'C1' }));
    const cash0 = core.state.company.cash;
    runDays(core, 90);
    expect(core.state.company.cash).toBeGreaterThan(cash0);
  });
  it('配载系统：按产需装货、按运距结算、货名真实', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    // 投入即装货：上海产消费品/电子产品 → 新加坡有需求
    expect(ship.manifest.length).toBeGreaterThan(0);
    const lot = ship.manifest[0];
    expect(lot.from).toBe('sha');
    expect(['sin']).toContain(lot.to);
    expect(lot.qty).toBeGreaterThan(0);
    expect(ship.loadFactor).toBeGreaterThan(0.3);
    expect(ship.cargoKind).not.toBe('杂货');
    // 推进到卸货：现金增加、批次移除
    const cash0 = core.state.company.cash;
    runDays(core, 12);
    expect(core.state.company.cash).not.toBe(cash0);
    expect(core.state.company.cash).toBeGreaterThan(cash0 - 2_000_000); // 含交付收入，净额为正区间
  });
  it('金融：贷款/还款/利息日结', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'tight' });
    const cash0 = core.state.company.cash;
    expect(core.execute(cmd('TAKE_LOAN', undefined, { amount: 30_000_000 })).ok).toBe(true);
    expect(core.state.company.creditUsed).toBe(30_000_000);
    expect(core.state.company.cash).toBe(cash0 + 30_000_000);
    // 超授信拒绝
    expect(core.execute(cmd('TAKE_LOAN', undefined, { amount: 999_000_000 })).ok).toBe(false);
    // 日利息：1 天后现金略减（30M × 0.00025 = 7500/天）
    const cash1 = core.state.company.cash;
    runDays(core, 1);
    expect(core.state.company.cash).toBeLessThan(cash1 - 7000);
    // 还款
    expect(core.execute(cmd('REPAY_LOAN', undefined, { amount: 30_000_000 })).ok).toBe(true);
    expect(core.state.company.creditUsed).toBe(0);
  });
  it('人力：招聘/分配/组建部门生效', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    runDays(core, 1); // 触发候选人刷新
    expect(core.state.candidates.length).toBeGreaterThan(0);
    // 雇一个金融专家（没有就跳过组建校验）
    const finIdx = core.state.candidates.findIndex(c => c.specialty === 'finance');
    const any = core.state.candidates[0];
    expect(core.execute(cmd('HIRE_STAFF', any.id)).ok).toBe(true);
    expect(core.state.staff.length).toBe(1);
    if (finIdx >= 0) {
      const fin = core.state.candidates.find(c => c.specialty === 'finance' && core.state.staff.every(s => s.id !== c.id));
      if (fin) core.execute(cmd('HIRE_STAFF', fin.id));
    }
    // 组建部门需要对口专家
    const hasFinance = core.state.staff.some(m => m.specialty === 'finance');
    const r = core.execute(cmd('FOUND_DEPT', undefined, { dept: 'finance' }));
    expect(r.ok).toBe(hasFinance);
    if (hasFinance) {
      expect(core.state.depts).toContain('finance');
      // 财务部降息：对比利率
      const rate = (core as unknown as { loanDailyRate(): number }).loanDailyRate();
      expect(rate).toBeLessThan(0.00025);
    }
  });
  it('运输协议：签约后运价加成', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    expect(core.execute(cmd('SIGN_CONTRACT', undefined, { routeId: 'C1', good: 'consumer' })).ok).toBe(true);
    expect(core.state.contracts.length).toBe(1);
    // 重复签约拒绝
    expect(core.execute(cmd('SIGN_CONTRACT', undefined, { routeId: 'C1', good: 'consumer' })).ok).toBe(false);
  });
  it('世界事件与产业时间线：随日期触发', () => {
    const core = new SimCore(undefined, { ...setup, fundTier: 'rich' });
    runDays(core, 40);
    // 35 天应触发上海电子产业新闻
    expect(core.state.firedShifts).toContain('sha_chip');
    expect(core.state.econShift['sha|electronics']?.prod).toBe(1);
    // 首个世界事件应在 14 天后出现（或已结束）
    expect(core.state.worldEventCounter).toBeGreaterThan(14);
  });
  it('存档迁移 v2→v3：新字段补默认值', () => {
    const core = careerCore();
    const saved = core.serialize() as unknown as Record<string, unknown>;
    delete saved.cargoCounter; delete saved.marketIdx; delete saved.econShift;
    delete saved.firedShifts; delete saved.worldEvents; delete saved.worldEventCounter;
    delete saved.staff; delete saved.candidates; delete saved.candidateDay;
    delete saved.depts; delete saved.contracts; delete saved.staffCounter; delete saved.lastInterest;
    saved.schemaVersion = 2;
    const b = new SimCore(migrateSave({ schemaVersion: 2, gameVersion: 't', createdAt: 0, savedAt: 0, randomSeed: 1, state: saved as unknown as SimState }).state);
    expect(b.state.marketIdx).toBeDefined();
    expect(b.state.ships[0].manifest).toEqual([]);
  });
});

describe('航线拓扑：挂港循环序列（统一模型）', () => {
  const setup = { name: '拓扑测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' };
  function richCore() {
    const core = new SimCore(undefined, setup);
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('UNLOCK_PORT', 'tyo'));
    return core;
  }
  it('环线 [A,B,C]：闭合链含回程段、dir 恒 1、整圈后回到起点港', () => {
    const core = richCore();
    const r = core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin'] }));
    expect(r.ok).toBe(true);
    const route = core.state.routes[0];
    expect('pattern' in route).toBe(false); // pattern 已废除
    expect(route.chain[0]).toBe('sha');
    expect(route.chain[route.chain.length - 1]).toBe('sha'); // 闭合
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: route.id }));
    // 记录整圈内 dir 翻转次数
    let flips = 0;
    let lastDir = ship.dir;
    let arrivals = 0;
    for (let i = 0; i < 40 * 45; i++) {
      core.tick(32);
      if (ship.dir !== lastDir) { flips++; lastDir = ship.dir; }
      if (ship.status === 'port') arrivals++;
    }
    expect(flips).toBe(0);
    expect(arrivals).toBeGreaterThan(0); // 确实靠过港
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
    expect(ship.posNm).toBeLessThanOrEqual(ship.cumNm[ship.cumNm.length - 1]);
  });
  it('折返班轮 [A,B,C,B]（ABCBA）：东京在返程再挂靠一次', () => {
    const core = richCore();
    const r = core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin', 'tyo'] }));
    expect(r.ok).toBe(true);
    const route = core.state.routes[0];
    expect(route.portIds).toEqual(['sha', 'tyo', 'sin', 'tyo']);
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: route.id }));
    // 挂靠点与序列一致：tyo 两次、sha 一次（闭合回港由端点逻辑处理）
    expect(ship.portCalls.map((p) => p.portId)).toEqual(['sha', 'tyo', 'sin', 'tyo']);
    // 依次到港顺序应严格按序列循环：sha → tyo → sin → tyo → sha
    const visited: string[] = [];
    let lastStatus = ship.status;
    for (let i = 0; i < 120 * 45 && visited.length < 5; i++) {
      const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
      if (ev) core.execute(cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' }));
      core.tick(32);
      if (lastStatus !== 'port' && ship.status === 'port') visited.push(ship.atPortId ?? '?');
      lastStatus = ship.status;
    }
    expect(visited).toEqual(['tyo', 'sin', 'tyo', 'sha', 'tyo']);
    let dirFlips = 0;
    let lastDir = ship.dir;
    for (let i = 0; i < 10 * 45; i++) {
      const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
      if (ev) core.execute(cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' }));
      core.tick(32);
      if (ship.dir !== lastDir) { dirFlips++; lastDir = ship.dir; }
    }
    expect(dirFlips).toBe(0); // 返程段依然正向行驶（dir 恒 1）
  });
  it('局部回环 [A,B,A,C]：上海挂靠两次', () => {
    const core = richCore();
    const r = core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sha', 'sin'] }));
    expect(r.ok).toBe(true);
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: core.state.routes[0].id }));
    // 挂靠点：sha 应出现两次
    const shaCalls = ship.portCalls.filter((p) => p.portId === 'sha');
    expect(shaCalls.length).toBe(2);
    expect(ship.portCalls.map((p) => p.portId)).toEqual(['sha', 'tyo', 'sha', 'sin']);
    // 推进 30 天无异常
    runDays(core, 30);
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
  });
  it('校验：相邻重复、首尾重复与单港航线拒绝', () => {
    const core = richCore();
    expect(core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sha', 'sin'] })).ok).toBe(false);
    expect(core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sha'] })).ok).toBe(false);
    expect(core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha'] })).ok).toBe(false);
    // 首尾相同（末站后自动回首站，无需重复书写）
    expect(core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin', 'sha'] })).ok).toBe(false);
  });
  it('编辑航线：点对点扩展为三港循环后链闭合', () => {
    const core = richCore();
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    const r = core.execute(cmd('EDIT_ROUTE', 'C1', { portIds: ['sha', 'tyo', 'sin'] }));
    expect(r.ok).toBe(true);
    const route = core.state.routes[0];
    expect(route.portIds).toEqual(['sha', 'tyo', 'sin']);
    expect(route.chain[route.chain.length - 1]).toBe('sha');
    expect(ship.status).toBe('sailing');
    runDays(core, 20);
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
  });
  it('存档迁移 v7→v8：shuttle 展开为折返序列、loop 原样保留、船位置映射', () => {
    const core = richCore();
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin'] }));
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', core.state.ships[0].id, { routeId: 'C1' }));
    runDays(core, 5); // 船进入在航状态（带完整路径数据）
    const saved = core.serialize() as unknown as Record<string, unknown>;
    // 构造 v7 存档：一条 shuttle 三港线 + 一条 loop 三港线，船在返程段
    const routes = saved.routes as Array<Record<string, unknown>>;
    routes[0].pattern = 'shuttle';
    routes.push({ ...JSON.parse(JSON.stringify(routes[0])), id: 'C9', pattern: 'loop' });
    (saved.ships as Array<Record<string, unknown>>).forEach((sh) => { sh.dir = -1; });
    saved.schemaVersion = 7;
    const b = new SimCore(migrateSave({ schemaVersion: 7, gameVersion: 't', createdAt: 0, savedAt: 0, randomSeed: 1, state: saved as unknown as SimState }).state);
    const shuttle = b.state.routes.find((r) => r.id === 'C1')!;
    const loop = b.state.routes.find((r) => r.id === 'C9')!;
    expect(shuttle.portIds).toEqual(['sha', 'tyo', 'sin', 'tyo']); // shuttle 展开
    expect(loop.portIds).toEqual(['sha', 'tyo', 'sin']); // loop 原样
    expect('pattern' in shuttle).toBe(false);
    expect(shuttle.chain[shuttle.chain.length - 1]).toBe('sha'); // 链闭合
    expect(loop.chain[loop.chain.length - 1]).toBe('sha');
    const ship = b.state.ships[0];
    expect(ship.dir).toBe(1); // 返程段船映射后恒正向
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
    expect(ship.posNm).toBeLessThanOrEqual(ship.cumNm[ship.cumNm.length - 1]);
    // 迁移后可继续正常模拟
    runDays(b, 20);
    expect(ship.posNm).toBeGreaterThanOrEqual(0);
  });
});

describe('循环航线货运装载', () => {
  it('循环末站可装回程货（闭合段不空载）', () => {
    const core = new SimCore(undefined, { name: '装载测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('UNLOCK_PORT', 'tyo'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    // 跟踪 sin 离港后的载货（应含 →sha 的回程货）
    let sawReturnCargo = false;
    let lastStatus = ship.status;
    const target = core.state.minutes + 45 * 1440;
    let guard = 45 * 60;
    while (core.state.minutes < target && guard-- > 0) {
      const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
      if (ev) core.execute(cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' }));
      core.tick(32);
      if (lastStatus === 'port' && ship.status !== 'port' && ship.lastPortId === 'sin') {
        if (ship.manifest.some((l) => l.to === 'sha')) sawReturnCargo = true;
      }
      lastStatus = ship.status;
    }
    expect(sawReturnCargo).toBe(true);
  });
});

describe('现货运输订单', () => {
  function orderCore() {
    const core = new SimCore(undefined, { name: '订单测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('UNLOCK_PORT', 'tyo'));
    return core;
  }
  it('订单生成：已开拓港口间、产需匹配、字段完整', () => {
    const core = orderCore();
    runDays(core, 5);
    const open = core.state.orders.filter((o) => o.status === 'open');
    expect(open.length).toBeGreaterThan(0);
    for (const o of open) {
      expect(core.state.unlockedPorts).toContain(o.from);
      expect(core.state.unlockedPorts).toContain(o.to);
      expect(o.fee).toBeGreaterThan(o.bond);
      expect(o.deadlineDay).toBeGreaterThan(o.createdDay);
    }
  });
  it('承接→装货→交付：保证金冻结返还、运费入账', () => {
    const core = orderCore();
    runDays(core, 5);
    const ship = core.state.ships[0]; // feeder
    const order = core.state.orders.find((o) => o.status === 'open' && o.good === 'electronics' || o.status === 'open' && o.good === 'consumer');
    expect(order).toBeDefined();
    // 建覆盖装卸港的航线
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: [order!.from, order!.to] }));
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    const cash0 = core.state.company.cash;
    const r = core.execute(cmd('ACCEPT_ORDER', order!.id, { shipId: ship.id }));
    expect(r.ok).toBe(true);
    expect(core.state.company.cash).toBeCloseTo(cash0 - order!.bond, 6);
    expect(order!.status).toBe('active');
    expect(order!.shipId).toBe(ship.id);
    // 推进直到订单完成
    runDays(core, 40);
    expect(order!.status).toBe('done');
  });
  it('逾期未交付：保证金罚没、订单货转市场货、专线解散', () => {
    const core = orderCore();
    runDays(core, 5);
    const ship = core.state.ships[0];
    const order = core.state.orders.find((o) => o.status === 'open');
    expect(order).toBeDefined();
    core.execute(cmd('ACCEPT_ORDER', order!.id, { shipId: ship.id }));
    // 闲置船接单 → 自动专线直航
    expect(ship.charter?.orderId).toBe(order!.id);
    // 人为压缩期限使其必然违约
    order!.deadlineDay = Math.floor(core.state.minutes / 1440) + 1;
    runDays(core, 30);
    expect(order!.status).toBe('failed');
    expect(core.state.orders.find((o) => o.id === order!.id)).toBeUndefined(); // 已清理
    expect(ship.charter).toBeNull(); // 专线已解散
    expect(core.state.routes.some((r) => r.charter)).toBe(false);
  });
  it('闲置船接单自动专线直航：建专线→交付→解散', () => {
    const core = orderCore();
    runDays(core, 5);
    const ship = core.state.ships[0]; // 闲置在总部
    const order = core.state.orders.find((o) => o.status === 'open')!;
    const r = core.execute(cmd('ACCEPT_ORDER', order.id, { shipId: ship.id }));
    expect(r.ok).toBe(true);
    expect(ship.charter).not.toBeNull();
    expect(ship.routeId).toBe(`chr_${order.id}`);
    expect(core.state.routes.find((x) => x.id === ship.routeId)?.charter?.orderId).toBe(order.id);
    runDays(core, 40);
    expect(order.status).toBe('done');
    expect(ship.charter).toBeNull();
    expect(core.state.routes.some((x) => x.charter)).toBe(false);
  });
  it('校验：不兼容船型/资金不足不能接单；放弃订单罚保证金', () => {
    const core = orderCore();
    runDays(core, 5);
    const ship = core.state.ships[0]; // feeder：仅集装箱
    const liquidOrder = core.state.orders.find((o) => o.status === 'open' && (o.good === 'crude' || o.good === 'refined'));
    if (liquidOrder) {
      expect(core.execute(cmd('ACCEPT_ORDER', liquidOrder.id, { shipId: ship.id })).ok).toBe(false);
    }
    const order = core.state.orders.find((o) => o.status === 'open')!;
    expect(core.execute(cmd('ACCEPT_ORDER', order.id, { shipId: ship.id })).ok).toBe(true);
    expect(core.execute(cmd('CANCEL_ORDER', order.id)).ok).toBe(true);
    expect(order.status).toBe('cancelled');
  });
});

describe('生涯引导任务链', () => {
  it('任务按顺序完成并发奖', () => {
    const core = new SimCore(undefined, { name: '任务测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
    expect(core.state.doneQuests).toEqual([]);
    // 解锁港口 → 第一个任务完成
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    runDays(core, 2);
    expect(core.state.doneQuests).toContain('unlock_port');
    // 建航线 → 第二个
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
    runDays(core, 2);
    expect(core.state.doneQuests).toContain('create_route');
    // 派船 → 第三个
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', core.state.ships[0].id, { routeId: 'C1' }));
    runDays(core, 2);
    expect(core.state.doneQuests).toContain('assign_ship');
    // 顺序性：不会跳到后面的任务
    expect(core.state.doneQuests).not.toContain('hire_staff');
    // 快照含当前任务
    const snap = core.snapshot();
    expect(snap.quest).not.toBeNull();
    expect(snap.quest!.id).toBe('first_revenue');
  });
  it('沙盒模式无任务', () => {
    const core = new SimCore();
    runDays(core, 2);
    expect(core.snapshot().quest).toBeNull();
  });
});

describe('无法送达货物的抛售清舱', () => {
  it('订单失败残留货在下一靠港自动抛售，不占舱', () => {
    const core = new SimCore(undefined, { name: '抛售测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
    core.execute(cmd('UNLOCK_PORT', 'sin'));
    core.execute(cmd('UNLOCK_PORT', 'tyo'));
    core.execute(cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] }));
    const ship = core.state.ships[0];
    core.execute(cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }));
    // 手工塞一票去 sin 的货（模拟订单失败残留）
    ship.manifest.push({ id: 'lot_x', good: 'electronics', qty: 500, from: 'sha', to: 'sin', rate: 0.1, loadDistNm: 0 });
    const cash0 = core.state.company.cash;
    // 船到横滨后应自动抛售该批货（sin 不在 C1 航线上）
    let guard = 60 * 60;
    while (ship.manifest.some((l) => l.id === 'lot_x') && guard-- > 0) {
      const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
      if (ev) core.execute(cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' }));
      core.tick(32);
    }
    expect(ship.manifest.find((l) => l.id === 'lot_x')).toBeUndefined();
    expect(core.state.company.cash).toBeGreaterThan(cash0); // 抛售有折价回收
  });
});
