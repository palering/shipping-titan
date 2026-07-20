/**
 * 模拟核心：确定性时间推进、船舶、经济与事件。
 * 不依赖 React / DOM / 渲染器；可在 Web Worker 或测试环境运行。
 */
import {
  EPOCH_MS, PORT_BY_ID, PORTS, ROUTE_METAS, SHIP_TYPE_BY_ID, RISK_ZONES,
  INITIAL_SHIPS, INITIAL_BUILD_QUEUE, INITIAL_COMPANY, START_FUEL_INDEX,
  TOLL_FEES, GAME_VERSION, CAREER_FUND_TIERS, PORT_UNLOCK_COST, ROUTE_CREATE_FEE, ROUTE_EDIT_FEE,
  TECH_UPGRADE_COST, DOCK_UPGRADE_COST, MAX_TECH_LEVEL, MAX_DOCK_LEVEL,
  portLink,
} from '@/data/game-data';
import {
  GOODS, GOOD_BY_ID, STOW_COMPAT, PORT_ECONOMY, INDUSTRY_TIMELINE,
  WORLD_EVENT_TEMPLATES, BLOCKABLE_STRAITS, STAFF_NAMES, DEPT_DEFS,
  SHIP_RATE_MULT, LOAD_BY_LVL, ORDER_QTY_RANGE, ORDER_RATE_MULT,
} from '@/data/goods';
import { QUEST_DEFS } from '@/data/quests';
import { Rng } from './rng';
import { buildPathFromLegs, buildPathFromChain, samplePath, pointInPoly, wrapLon, distNm, type BuiltPath } from './geo';
import {
  fuelTonsPerDay, conditionFactor, conditionDecayPerDay, portFee, canalFee,
  portStayHours, emissionsFor,
} from './calc';
import { EVENT_TEMPLATES } from './events';
import type {
  SimState, ShipState, RouteState, Command, CommandResult, Snapshot,
  ShipSnap, RouteSnap, GameEvent, MessageItem, Speed, CompanyState, CareerSetup,
  StaffMember, Specialty, PortCall,
} from '@/domain/types';

let cmdSeq = 0;
export function newCommandId(): string {
  return `cmd_${Date.now().toString(36)}_${(cmdSeq++).toString(36)}`;
}

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

interface RoutePaths { default: BuiltPath; cape?: BuiltPath }

export class SimCore {
  state: SimState;
  private rng: Rng;
  private routePaths: Map<string, RoutePaths> = new Map();

  constructor(saved?: SimState, careerSetup?: CareerSetup) {
    if (saved) {
      this.state = clone(saved);
      this.rng = new Rng(0);
      this.rng.state = this.state.rngState;
    } else {
      const seed = 20260719;
      this.state = careerSetup ? buildCareerState(seed, careerSetup) : buildInitialState(seed);
      this.rng = new Rng(seed);
      this.rng.state = this.state.rngState;
    }
    for (const meta of ROUTE_METAS) {
      this.routePaths.set(meta.id, {
        default: buildPathFromLegs(meta.legs),
        cape: meta.capeLegs ? buildPathFromLegs(meta.capeLegs) : undefined,
      });
    }
    // 恢复自建航线路径
    for (const r of this.state.routes) {
      if (r.custom && r.chain.length) this.routePaths.set(r.id, { default: buildPathFromChain(r.chain, r.portIds) });
    }
    // 启动事件排程
    if (!saved && this.state.consequences.length === 0) {
      this.state.consequences.push({ atMin: 4 * 1440, kind: 'random_check' });
    }
  }

  /* ---------------- 工具 ---------------- */
  private msg(kind: MessageItem['kind'], text: string) {
    this.state.messages.unshift({ id: `m${this.state.minutes}_${this.state.messages.length}`, atMin: this.state.minutes, kind, text });
    if (this.state.messages.length > 48) this.state.messages.length = 48;
  }

  private addCash(amount: number) {
    this.state.company.cash += amount;
    const day = Math.floor(this.state.minutes / 1440);
    const cf = this.state.cashFlow;
    if (cf.length && cf[cf.length - 1].day === day) cf[cf.length - 1].delta += amount;
    else cf.push({ day, delta: amount });
    if (cf.length > 40) cf.splice(0, cf.length - 40);
  }

  private addRouteDaily(routeId: string | null, rev: number, cost: number) {
    if (!routeId) return;
    const day = Math.floor(this.state.minutes / 1440);
    const rd = this.state.routeDaily;
    // 当日记录位于尾部连续段（每天 ≤ 航线数 条），在其中按航线合并
    for (let i = rd.length - 1; i >= 0 && rd[i].day === day; i--) {
      if (rd[i].routeId === routeId) { rd[i].rev += rev; rd[i].cost += cost; return; }
    }
    rd.push({ day, routeId, rev, cost });
    if (rd.length > 4000) rd.splice(0, rd.length - 4000);
  }

  private totalNm(ship: ShipState): number {
    return ship.cumNm[ship.cumNm.length - 1];
  }

  private congestionAt(portId: string): boolean {
    return this.state.congestion.some((c) => c.portId === portId && c.untilMin > this.state.minutes);
  }

  /** 下一挂靠港：循环序列单向行驶，越过末站闭合回首站 */
  private nextPortOf(ship: ShipState): string | null {
    const eps = 0.5;
    for (const pc of ship.portCalls) if (pc.distNm > ship.posNm + eps) return pc.portId;
    return ship.portCalls[0]?.portId ?? null;
  }

  private effectiveSpeed(ship: ShipState): number {
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    const base = Math.min(ship.speedKn + ship.speedUpgrade, t.maxSpeedKn + ship.speedUpgrade);
    return Math.max(4, base * conditionFactor(ship.condition) * ship.delayFactor * this.zoneFactor(ship));
  }

  private zoneFactor(ship: ShipState): number {
    if (!ship.inRiskZone) return 1;
    const z = RISK_ZONES.find((r) => r.id === ship.inRiskZone);
    if (!z) return 1;
    if (z.kind === 'piracy') return this.state.adenMitigated ? 1 : 0.9;
    if (z.kind === 'storm') return 0.82;
    return 1;
  }

  /* ---------------- 时间推进 ---------------- */
  tick(dtMin: number) {
    const s = this.state;
    if (s.paused) return;
    const prevDay = Math.floor(s.minutes / 1440);
    s.minutes += dtMin;
    const day = Math.floor(s.minutes / 1440);

    this.fireScheduledEvents();
    this.processConsequences();

    if (day !== prevDay) {
      // 燃油指数随机游走（确定性）
      s.fuelIndex = Math.min(980, Math.max(380, s.fuelIndex * (1 + this.rng.range(-0.014, 0.017))));
      s.congestion = s.congestion.filter((c) => c.untilMin > s.minutes);
      this.dailyUpdate(day);
    }

    for (const ship of s.ships) this.tickShip(ship, dtMin);

    // 造船交付
    for (let i = s.buildQueue.length - 1; i >= 0; i--) {
      const o = s.buildQueue[i];
      if (o.deliverAtMin <= s.minutes) {
        s.buildQueue.splice(i, 1);
        const t = SHIP_TYPE_BY_ID[o.typeId];
        const ship = this.createShip(o.name, o.typeId, null);
        ship.atPortId = s.company.hqPortId;
        ship.status = 'idle';
        s.ships.push(ship);
        this.msg('success', `${o.name}（${t.shortName}）已交付，停靠${PORT_BY_ID[s.company.hqPortId].name}，可在船队面板分配航线`);
        s.company.reputation = Math.min(100, s.company.reputation + 1);
      }
    }
    s.rngState = this.rng.state;
  }

  /** 每日世界运转：市场指数、产业时间线、世界事件、财务利息、人力 */
  private dailyUpdate(day: number) {
    const s = this.state;

    // 1. 货物市场指数：随机游走 + 均值回归（基准 100）
    for (const g of GOODS) {
      const cur = s.marketIdx[g.id] ?? 100;
      const drift = (100 - cur) * 0.02;
      s.marketIdx[g.id] = Math.round((cur + drift + this.rng.range(-2.2, 2.2)) * 10) / 10;
    }

    // 2. 产业时间线：到日触发，永久改变世界产需
    for (const shift of INDUSTRY_TIMELINE) {
      if (s.firedShifts.includes(shift.id) || day < shift.atDay) continue;
      s.firedShifts.push(shift.id);
      const key = `${shift.portId}|${shift.goodId}`;
      const cur = s.econShift[key] ?? { prod: 0, cons: 0 };
      s.econShift[key] = { prod: cur.prod + (shift.deltaProd ?? 0), cons: cur.cons + (shift.deltaCons ?? 0) };
      this.msg('info', `【世界发展】${shift.news}`);
    }

    // 3. 世界事件：过期清理 + 按排程生成
    const before = s.worldEvents.length;
    s.worldEvents = s.worldEvents.filter((w) => w.endDay > day);
    if (before !== s.worldEvents.length) this.msg('info', '地区局势缓和，受影响的市场与航线逐步恢复正常');
    if (day >= s.worldEventCounter) {
      const tpl = WORLD_EVENT_TEMPLATES[Math.floor(this.rng.next() * WORLD_EVENT_TEMPLATES.length)];
      const duration = Math.round(this.rng.range(tpl.durationDays[0], tpl.durationDays[1]));
      const w: SimState['worldEvents'][number] = {
        id: `we_${day}`,
        kind: tpl.kind,
        title: tpl.title,
        body: tpl.body,
        startDay: day,
        endDay: day + duration,
        magnitude: tpl.magnitude,
      };
      if (tpl.target === 'strait') {
        w.waypointKey = BLOCKABLE_STRAITS[Math.floor(this.rng.next() * BLOCKABLE_STRAITS.length)];
        w.title = `${TOLL_FEES[w.waypointKey!]?.name ?? '海峡'}通行受限`;
        this.msg('warn', `【世界动态】${w.title}：${w.body}`);
      } else if (tpl.target === 'portgood') {
        // 选一个真实存在的"港口×需求货物"组合
        const candidates: { port: string; good: string }[] = [];
        for (const [pid, econ] of Object.entries(PORT_ECONOMY)) {
          if (!s.unlockedPorts.includes(pid)) continue;
          for (const e of econ.consumes) candidates.push({ port: pid, good: e.good });
        }
        if (candidates.length) {
          const pick = candidates[Math.floor(this.rng.next() * candidates.length)];
          w.portId = pick.port;
          w.goodId = pick.good;
          const pname = PORT_BY_ID[pick.port]?.name ?? pick.port;
          w.title = tpl.kind === 'festival' ? `${pname}盛会物资潮` : `${pname}${GOOD_BY_ID[pick.good]?.name}需求激增`;
          this.msg('info', `【世界动态】${w.title}：${w.body}`);
        }
      } else {
        this.msg('warn', `【世界动态】${w.title}：${w.body}`);
      }
      s.worldEvents.push(w);
      s.worldEventCounter = day + Math.round(this.rng.range(16, 30)); // 下一事件排程
    }

    // 4. 贷款利息（日结）与员工薪水
    if (s.company.creditUsed > 0) {
      const interest = Math.round(s.company.creditUsed * this.loanDailyRate());
      this.addCash(-interest);
      s.lastInterest = interest;
    } else s.lastInterest = 0;
    if (s.staff.length) {
      const payroll = s.staff.reduce((sum, m) => sum + m.salary, 0);
      this.addCash(-payroll);
    }

    // 5. 招聘池每 12 天刷新
    if (day - s.candidateDay >= 12) {
      s.candidateDay = day;
      s.candidates = this.rollCandidates(3);
    }

    // 6. 现货订单：逾期未接撤单 / 逾期交付罚没 / 生成新订单
    for (const o of s.orders) {
      if (o.status === 'open' && day > o.expireDay) o.status = 'cancelled';
      if (o.status === 'active' && day > o.deadlineDay) {
        o.status = 'failed';
        s.company.reputation = Math.max(0, s.company.reputation - 2);
        this.msg('warn', `【订单违约】${PORT_BY_ID[o.from]?.name}→${PORT_BY_ID[o.to]?.name}的${GOOD_BY_ID[o.good]?.name}订单逾期未交付，保证金 ${fmtUsd(o.bond)} 被货主罚没`);
        // 已装船的订单货转为普通市场货（按基础运价 9 折结算）；专线船解散专线
        const ship = s.ships.find((sh) => sh.id === o.shipId);
        if (ship?.charter?.orderId === o.id) this.endCharter(ship, false);
        const lot = ship?.manifest.find((l) => l.orderId === o.id);
        if (lot) {
          lot.orderId = undefined;
          lot.rate = (GOOD_BY_ID[lot.good]?.baseRate ?? 0.003) * 0.9;
        }
      }
    }
    s.orders = s.orders.filter((o) => o.status === 'open' || o.status === 'active');
    const openCount = s.orders.filter((o) => o.status === 'open').length;
    if (openCount < 10 && this.rng.next() < 0.7) {
      const n = 1 + Math.floor(this.rng.next() * 2);
      this.rollOrders(day, n);
    }

    // 7. 生涯引导任务：顺序评估，完成即发奖并推进
    if (s.career) {
      const cur = QUEST_DEFS.find((q) => !s.doneQuests.includes(q.id));
      if (cur && this.questMet(cur.id)) {
        s.doneQuests.push(cur.id);
        this.addCash(cur.reward);
        const next = QUEST_DEFS.find((q) => !s.doneQuests.includes(q.id));
        this.msg('success', `【任务完成】${cur.title}，奖励 ${fmtUsd(cur.reward)}${next ? `；新目标：${next.title}` : '。全部引导任务已完成！'}`);
      }
    }
  }

  /** 任务完成条件判定 */
  private questMet(id: string): boolean {
    const s = this.state;
    switch (id) {
      case 'unlock_port': return s.unlockedPorts.length >= 2;
      case 'create_route': return s.routes.some((r) => !r.charter);
      case 'assign_ship': return s.ships.some((sh) => sh.routeId !== null);
      case 'first_revenue': return s.routeDaily.some((d) => d.rev > 0) || s.ordersDone > 0;
      case 'accept_order': return s.ordersAccepted >= 1;
      case 'complete_order': return s.ordersDone >= 1;
      case 'order_ship': return s.buildQueue.length > 0 || s.ships.length >= 2;
      case 'hire_staff': return s.staff.length >= 1;
      case 'found_dept': return s.depts.length >= 1;
      case 'advanced_route': return s.routes.some((r) => !r.charter && (new Set(r.portIds).size >= 3 || new Set(r.portIds).size < r.portIds.length));
      case 'scale_up': return s.routes.filter((r) => !r.charter).length >= 3 && s.ships.length >= 4;
      default: return false;
    }
  }

  /** 生成现货订单：已开拓港口之间、产地有货、目的地有需求的真实运输需求 */
  private rollOrders(day: number, n: number) {
    const s = this.state;
    const ports = s.career ? s.unlockedPorts : Object.keys(PORT_ECONOMY);
    const pool: { from: string; to: string; good: string; dist: number }[] = [];
    for (const from of ports) {
      for (const p of PORT_ECONOMY[from]?.produces ?? []) {
        for (const to of ports) {
          if (to === from) continue;
          if (!(PORT_ECONOMY[to]?.consumes ?? []).some((c) => c.good === p.good)) continue;
          const link = portLink(from, to);
          if (link) pool.push({ from, to, good: p.good, dist: link.distNm });
        }
      }
    }
    // 各积载类型舰队最大舱位：订单货量按"最大兼容船 85%"封顶，保证多数订单可承运
    const fleetCap: Record<string, number> = {};
    for (const sh of s.ships) {
      const cap = SHIP_TYPE_BY_ID[sh.typeId]?.capacityVal ?? 0;
      for (const st of STOW_COMPAT[sh.typeId] ?? []) {
        fleetCap[st] = Math.max(fleetCap[st] ?? 0, cap);
      }
    }
    let added = 0;
    for (let i = 0; i < n * 3 && added < n && pool.length; i++) {
      const pick = pool[Math.floor(this.rng.next() * pool.length)];
      const good = GOOD_BY_ID[pick.good];
      if (!good) continue;
      const [qMin, qMax] = ORDER_QTY_RANGE[good.stow];
      const capLimit = fleetCap[good.stow] ? Math.floor(fleetCap[good.stow] * 0.85) : qMax;
      const hi = Math.max(qMin, Math.min(qMax, capLimit));
      const qty = Math.round(this.rng.range(qMin, hi));
      const idx = (s.marketIdx[pick.good] ?? 100) / 100;
      const premium = this.rng.range(1.3, 1.9); // 相对市场价的溢价——接单的核心理由
      const fee = Math.round((qty * good.baseRate * ORDER_RATE_MULT[good.stow] * pick.dist * idx * premium) / 1000) * 1000;
      if (fee < 30000) continue; // 金额太小的单没有经营意义
      const bond = Math.max(5000, Math.round((fee * 0.12) / 1000) * 1000);
      const transit = Math.ceil(pick.dist / 400); // 按 400 海里/日估在途
      s.orders.push({
        id: `ord_${++s.orderCounter}`,
        from: pick.from, to: pick.to, good: pick.good, qty,
        fee, bond,
        createdDay: day,
        expireDay: day + Math.round(this.rng.range(6, 12)),
        deadlineDay: day + transit + Math.round(this.rng.range(5, 9)),
        status: 'open',
      });
      added++;
    }
    // 仅在市场从空补货时提醒，避免每日刷屏
    if (added > 0 && s.orders.filter((o) => o.status === 'open').length === added) {
      this.msg('info', `市场上新 ${added} 张现货订单，可在「市场」面板承接（溢价 30%-90%）`);
    }
  }

  /** 生成候选人 */
  private rollCandidates(n: number): StaffMember[] {
    const s = this.state;
    const specs: Specialty[] = ['finance', 'ops', 'tech', 'liaison'];
    const out: StaffMember[] = [];
    for (let i = 0; i < n; i++) {
      const level = 1 + Math.floor(this.rng.next() * 3);
      out.push({
        id: `st_${++s.staffCounter}`,
        name: STAFF_NAMES[Math.floor(this.rng.next() * STAFF_NAMES.length)],
        specialty: specs[Math.floor(this.rng.next() * specs.length)],
        level,
        salary: 2500 * level + Math.round(this.rng.range(0, 1200)),
        dept: null,
      });
    }
    return out;
  }

  private tickShip(ship: ShipState, dtMin: number) {
    const s = this.state;
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    const dtH = dtMin / 60;

    if (ship.status === 'idle') return;

    if (ship.status === 'port' || ship.status === 'maintenance') {
      if (ship.busyUntil != null && s.minutes >= ship.busyUntil) this.depart(ship);
      return;
    }

    // 航行中
    if (ship.delayUntil != null && s.minutes >= ship.delayUntil) {
      ship.delayFactor = 1; ship.delayUntil = null;
      this.msg('info', `${ship.name} 已驶出恶劣天气海域，恢复正常航速`);
    }
    const v = this.effectiveSpeed(ship);
    const prev = ship.posNm;
    ship.posNm += v * dtH; // 循环序列：始终正向行驶
    const total = this.totalNm(ship);

    // 运河费
    for (const c of ship.canals) {
      if (prev < c.distNm && ship.posNm >= c.distNm) {
        const blockade = this.straitFeeFactor(c.waypointKey);
        const fee = canalFee(c.waypointKey, s.canalFeeMult) * blockade;
        this.addCash(-fee);
        this.addRouteDaily(ship.routeId, 0, fee);
        ship.voyageFees += fee;
        this.msg(blockade > 1 ? 'warn' : 'info',
          `${ship.name} 通过${TOLL_FEES[c.waypointKey]?.name ?? '关口'}，通行费 ${fmtUsd(fee)}${blockade > 1 ? '（通行受限，费用飙升）' : ''}`);
      }
    }

    // 到港检测（循环序列：单向行驶）
    for (const pc of ship.portCalls) {
      if (prev < pc.distNm && ship.posNm >= pc.distNm) { ship.posNm = pc.distNm; this.arrive(ship, pc.portId); break; }
    }
    if (ship.status !== 'sailing') return;
    // 闭合点即起点港：装卸后归零继续下一圈
    if (ship.posNm >= total) {
      ship.posNm = total;
      const startPc = ship.portCalls[0];
      if (startPc) this.arrive(ship, startPc.portId);
      ship.posNm = 0;
      ship.lastLegDistNm = 0;
    }

    // 成本：燃油 + 固定成本（油价冲击时燃油指数乘冲击因子）
    const fuelT = fuelTonsPerDay(t, v) * dtH / 24; // dtH 小时油耗
    const fuelCost = fuelT * s.fuelIndex * this.oilShockFactor();
    const fixed = t.dailyFixedCost * dtH / 24;
    this.addCash(-(fuelCost + fixed));
    this.addRouteDaily(ship.routeId, 0, fuelCost + fixed);
    ship.voyageFuelCost += fuelCost;
    ship.voyageFuelTons += fuelT;
    s.company.emissionUsedT += emissionsFor(fuelT);

    // 船况衰减
    ship.condition = Math.max(0, ship.condition - conditionDecayPerDay(t, v) * dtH / 24);
    if (ship.condition < 30 && !ship.maintenanceScheduled) {
      // 提醒（仅提示一次/航次）
      if (!ship.inRiskZone) this.msg('warn', `${ship.name} 船况降至 ${Math.round(ship.condition)}%，建议尽快安排维修`);
    }
    if (ship.condition < 15) {
      ship.speedKn = Math.min(ship.speedKn, 10);
    }

    // 风险区检测
    const pos = samplePath(ship.path, ship.cumNm, ship.posNm);
    const wx = wrapLon(pos.x);
    ship.inRiskZone = null;
    for (const z of RISK_ZONES) {
      if (pointInPoly(wx, pos.y, z.poly)) { ship.inRiskZone = z.id; break; }
    }
    ship.x = pos.x; ship.y = pos.y;
    // 返程（dir=-1）航向为路径切线的反方向
    ship.heading = ship.dir === -1 ? pos.heading + Math.PI : pos.heading;
    ship.nextPortId = this.nextPortOf(ship);
  }

  /**
   * 到港装卸：先卸（按批次实际运距结算运费），再装（本港产出 × 后续港需求 × 船型兼容）。
   * 装载量由产业水平决定——可能出现半载、到下一港继续加货、甚至空载返程。
   */
  private handleCargo(ship: ShipState, portId: string) {
    const s = this.state;
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    const capacity = t.capacityVal;
    const compat = STOW_COMPAT[ship.typeId] ?? [];
    const port = PORT_BY_ID[portId];

    // 0. 无法送达的货物（目的港不在当前航线上：航线变更或订单失败残留）——
    //    到港即由当地代理抛售清舱，按已运里程运价的 40% 回收，避免永久占舱
    if (ship.manifest.length) {
      const reachable = new Set(ship.portCalls.map((p) => p.portId));
      for (let i = ship.manifest.length - 1; i >= 0; i--) {
        const lot = ship.manifest[i];
        if (reachable.has(lot.to)) continue;
        const dist = Math.abs(ship.posNm - lot.loadDistNm);
        const salvage = lot.qty * lot.rate * Math.max(dist, 1) * 0.4;
        this.addCash(salvage);
        this.addRouteDaily(ship.routeId, salvage, 0);
        ship.manifest.splice(i, 1);
        this.msg('warn', `${ship.name} 在${port.name}抛售无法送达的 ${lot.qty}${GOOD_BY_ID[lot.good]?.unit ?? ''}${GOOD_BY_ID[lot.good]?.name ?? lot.good}（目的港${PORT_BY_ID[lot.to]?.name ?? lot.to}不在航线上），折价回收 ${fmtUsd(salvage)}`);
      }
    }

    // 1. 卸货结算
    let rev = 0;
    let unloaded = 0;
    const delivered: string[] = [];
    for (let i = ship.manifest.length - 1; i >= 0; i--) {
      const lot = ship.manifest[i];
      if (lot.to !== portId) continue;
      // 订单货：按约定运费一次性结清并返还保证金
      if (lot.orderId) {
        const order = s.orders.find((o) => o.id === lot.orderId);
        if (order && order.status === 'active') {
          order.status = 'done';
          s.ordersDone++;
          const payout = order.fee + order.bond;
          rev += payout;
          unloaded += lot.qty;
          delivered.push(`${lot.qty}${GOOD_BY_ID[lot.good]?.unit ?? ''}${GOOD_BY_ID[lot.good]?.name ?? lot.good}（订单）`);
          s.company.reputation = Math.min(100, s.company.reputation + 0.5);
          this.msg('success', `【订单交付】${ship.name} 在${port.name}交付订单货，运费 ${fmtUsd(order.fee)} 入账，保证金 ${fmtUsd(order.bond)} 返还`);
          ship.manifest.splice(i, 1);
          continue;
        }
      }
      const dist = Math.abs(ship.posNm - lot.loadDistNm);
      const lotRev = lot.qty * lot.rate * dist;
      rev += lotRev;
      unloaded += lot.qty;
      delivered.push(`${lot.qty}${GOOD_BY_ID[lot.good]?.unit ?? ''}${GOOD_BY_ID[lot.good]?.name ?? lot.good}`);
      ship.manifest.splice(i, 1);
    }
    if (rev > 0) {
      this.addCash(rev);
      this.addRouteDaily(ship.routeId, rev, 0);
      ship.voyageRevenue += rev;
      this.msg('info', `${ship.name} 在${port.name}交付${delivered.slice(0, 3).join('、')}${delivered.length > 3 ? ' 等' : ''}，运费收入 ${fmtUsd(rev)}`);
    }

    // 2. 装货
    let used = 0;
    for (const lot of ship.manifest) used += lot.qty;
    let remaining = capacity - used;
    if (remaining < 1 || !ship.routeId) return;
    // 有效位置：循环序列单向行驶，闭合点等价于起点 0
    const total = this.totalNm(ship);
    const effPos = ship.posNm >= total - 0.5 ? 0 : ship.posNm;

    // 2a. 优先装运承接的现货订单（承诺货优先于市场货；订单货来自货主，不占用本港产出）
    const before = remaining;
    remaining = this.loadOrderLots(ship, portId, remaining);
    let loadedAny = remaining < before;

    // 2b. 市场货装载：本港产出 × 后续港需求 × 船型兼容
    const econ = this.portEconLevels(portId);
    if (!econ.produces.size) {
      if (loadedAny) this.notifyLoad(ship, capacity, remaining, port.name);
      return;
    }
    // 循环序列上其余各港均沿行驶方向可达，按运距降序分配（远程优先吃舱位，近程补空）；同港多挂取最近一次
    const seen = new Set<string>();
    const targets: PortCall[] = ship.portCalls
      .filter((pc) => pc.portId !== portId)
      .map((pc) => ({ pc, wrap: pc.distNm > effPos + 0.5 ? pc.distNm - effPos : total - effPos + pc.distNm }))
      .sort((a, b) => a.wrap - b.wrap)
      .filter((t) => (seen.has(t.pc.portId) ? false : (seen.add(t.pc.portId), true)))
      .sort((a, b) => b.wrap - a.wrap)
      .map((t) => t.pc);
    if (!targets.length) {
      if (loadedAny) this.notifyLoad(ship, capacity, remaining, port.name);
      return;
    }
    const opsMult = 1 + 0.06 * this.deptStrength('ops'); // 运营部装载效率
    const shipMult = SHIP_RATE_MULT[ship.typeId] ?? 1;
    for (const pc of targets) {
      if (remaining < 1) break;
      const dest = this.portEconLevels(pc.portId);
      for (const [goodId, prodLvl] of econ.produces) {
        if (remaining < 1) break;
        const good = GOOD_BY_ID[goodId];
        if (!good || !compat.includes(good.stow)) continue;
        const consLvl = dest.consumes.get(goodId) ?? 0;
        if (consLvl <= 0 || prodLvl <= 0) continue;
        const lvl = Math.min(prodLvl, consLvl);
        const want = capacity * (LOAD_BY_LVL[Math.min(5, lvl)] ?? 0) * opsMult;
        const qty = Math.floor(Math.min(want, remaining));
        if (qty < 1) continue;
        const rate = good.baseRate * shipMult * this.freightRateMult(goodId, ship.routeId, pc.portId);
        ship.manifest.push({
          id: `lot_${++s.cargoCounter}`,
          good: goodId, qty, from: portId, to: pc.portId, rate,
          loadDistNm: effPos,
        });
        remaining -= qty;
        loadedAny = true;
      }
    }
    if (loadedAny) this.notifyLoad(ship, capacity, remaining, port.name);
  }

  /** 装货完成播报（装载率） */
  private notifyLoad(ship: ShipState, capacity: number, remaining: number, portName: string) {
    const loadPct = Math.round(((capacity - remaining) / capacity) * 100);
    this.msg('info', `${ship.name} 在${portName}装货完毕，当前装载率 ${loadPct}%`);
  }

  /**
   * 装载该船在指定港口承接的订单货（整票装运，舱位不足则跳过并告警）。
   * 到港装卸与接单即时装载共用。返回装货后剩余舱位。
   */
  private loadOrderLots(ship: ShipState, portId: string, remaining: number): number {
    const s = this.state;
    const compat = STOW_COMPAT[ship.typeId] ?? [];
    const port = PORT_BY_ID[portId];
    const total = this.totalNm(ship);
    const effPos = ship.posNm >= total - 0.5 ? 0 : ship.posNm;
    for (const o of s.orders) {
      if (o.status !== 'active' || o.shipId !== ship.id || o.from !== portId || o.lotId) continue;
      const good = GOOD_BY_ID[o.good];
      if (!good || !compat.includes(good.stow)) continue;
      if (remaining < o.qty) {
        this.msg('warn', `${ship.name} 舱位不足，无法装载订单货 ${o.qty}${good.unit}${good.name}（需整票装运）`);
        continue;
      }
      // 预估结算运距（仅用于展示等效运价；结算按订单约定运费；循环序列取最近挂靠点的绕行距离）
      const pcs = ship.portCalls.filter((p) => p.portId === o.to);
      let estDist = total || 1;
      if (pcs.length) {
        estDist = Math.max(1, Math.min(...pcs.map((p) =>
          p.distNm > effPos + 0.5 ? p.distNm - effPos : total - effPos + p.distNm)));
      }
      o.lotId = `lot_${++s.cargoCounter}`;
      ship.manifest.push({
        id: o.lotId,
        good: o.good, qty: o.qty, from: portId, to: o.to,
        rate: o.fee / (o.qty * estDist),
        loadDistNm: effPos,
        orderId: o.id,
      });
      remaining -= o.qty;
      this.msg('success', `${ship.name} 在${port.name}装上订单货 ${o.qty}${good.unit}${good.name}（限 ${Math.max(0, o.deadlineDay - this.day)} 日内送达${PORT_BY_ID[o.to]?.name}）`);
    }
    return remaining;
  }

  private arrive(ship: ShipState, portId: string) {
    const s = this.state;
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    const port = PORT_BY_ID[portId];
    const congested = this.congestionAt(portId);

    // 装卸（含运费结算）
    this.handleCargo(ship, portId);
    ship.lastLegDistNm = ship.posNm;

    // 港口费
    const fee = portFee(portId, t, congested) * (1 - 0.1 * Math.min(1, this.deptStrength('ops')));
    this.addCash(-fee);
    this.addRouteDaily(ship.routeId, 0, fee);
    ship.voyageFees += fee;

    s.company.reputation = Math.min(100, s.company.reputation + 0.15);
    if (congested) this.msg('warn', `${ship.name} 抵达${port.name}，港口拥堵，待泊时间延长`);

    // 维修
    if (ship.maintenanceScheduled && port.hasYard) {
      ship.status = 'maintenance';
      ship.busyUntil = s.minutes + t.maintenanceDays * 1440;
      this.addCash(-t.maintenanceCost);
      this.addRouteDaily(ship.routeId, 0, t.maintenanceCost);
      this.msg('warn', `${ship.name} 进入${port.name}船厂坞修，预计 ${t.maintenanceDays} 天，费用 ${fmtUsd(t.maintenanceCost)}`);
      ship.atPortId = portId;
      ship.nextPortId = this.nextPortOf(ship);
      return;
    }
    // 升级改造
    if (ship.upgradeScheduled && port.hasYard) {
      ship.status = 'maintenance';
      ship.busyUntil = s.minutes + 6 * 1440;
      const cost = Math.round(t.price * 0.08);
      this.addCash(-cost);
      this.addRouteDaily(ship.routeId, 0, cost);
      ship.speedUpgrade += 1.5;
      ship.upgradeScheduled = false;
      this.msg('success', `${ship.name} 在${port.name}开始主机增压改造（+1.5 节），费用 ${fmtUsd(cost)}`);
      ship.atPortId = portId;
      ship.nextPortId = this.nextPortOf(ship);
      return;
    }

    ship.status = 'port';
    ship.atPortId = portId;
    ship.busyUntil = s.minutes + portStayHours(portId, congested) * 60;
    ship.nextPortId = this.nextPortOf(ship);

    // 订单专线：本港交付完成后解散专线、恢复原航线
    if (ship.charter) {
      const order = s.orders.find((o) => o.id === ship.charter!.orderId);
      if (order?.status === 'done') this.endCharter(ship, true);
    }
  }

  private depart(ship: ShipState) {
    const wasMaintenance = ship.status === 'maintenance';
    if (wasMaintenance) {
      ship.condition = 100;
      ship.maintenanceScheduled = false;
      this.msg('success', `${ship.name} 完成坞修离厂，船况恢复至 100%`);
    }
    ship.status = 'sailing';
    ship.busyUntil = null;
    // 装载率 = 实际配载（空载返程如实反映）
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    let used = 0;
    for (const lot of ship.manifest) used += lot.qty;
    ship.loadFactor = used / t.capacityVal;
    ship.cargoKind = ship.manifest.length
      ? [...new Set(ship.manifest.map((l) => GOOD_BY_ID[l.good]?.name ?? l.good))].slice(0, 2).join('、')
      : '空载';
    ship.lastPortId = ship.atPortId;
    ship.atPortId = null;

    // 循环序列：每过起点港（闭合点已重置 posNm=0）计为新航次
    if (ship.posNm <= 0.5) this.resetVoyage(ship);
    ship.nextPortId = this.nextPortOf(ship);
  }

  private resetVoyage(ship: ShipState) {
    ship.voyageRevenue = 0;
    ship.voyageFuelCost = 0;
    ship.voyageFees = 0;
    ship.voyageFuelTons = 0;
    ship.voyageStartMin = this.state.minutes;
  }

  private createShip(name: string, typeId: string, routeId: string | null): ShipState {
    const t = SHIP_TYPE_BY_ID[typeId];
    const ship: ShipState = {
      id: `ship_${++this.state.shipCounter}`,
      name, typeId, routeId,
      status: 'idle',
      path: [], cumNm: [], portCalls: [], canals: [],
      variant: 'default', pathVersion: 0,
      posNm: 0, dir: 1, speedKn: t.designSpeedKn,
      atPortId: null,
      loadFactor: 0.9, cargoKind: routeId ? (ROUTE_METAS.find((r) => r.id === routeId)?.cargoKind ?? '杂货') : '—',
      manifest: [],
      condition: 92,
      busyUntil: null,
      maintenanceScheduled: false, upgradeScheduled: false,
      speedUpgrade: 0, delayFactor: 1, delayUntil: null,
      voyageRevenue: 0, voyageFuelCost: 0, voyageFees: 0, voyageFuelTons: 0, voyageStartMin: this.state.minutes,
      lastPortId: null, nextPortId: null, lastLegDistNm: 0,
      x: 0, y: 0, heading: 0, inRiskZone: null,
    };
    if (routeId) this.assignRoute(ship, routeId);
    return ship;
  }

  private assignRoute(ship: ShipState, routeId: string) {
    const rp = this.routePaths.get(routeId);
    if (!rp) return;
    const bp = rp.default;
    ship.routeId = routeId;
    ship.variant = 'default';
    ship.path = bp.path.slice();
    ship.cumNm = bp.cumNm.slice();
    ship.portCalls = bp.portCalls.slice();
    ship.canals = bp.canalIdx.slice();
    ship.posNm = 0;
    ship.dir = 1;
    ship.status = 'sailing';
    ship.lastLegDistNm = 0;
    ship.cargoKind = '—';
    ship.pathVersion = ++this.state.pathVersion;
    const pos = samplePath(ship.path, ship.cumNm, 0);
    ship.x = pos.x; ship.y = pos.y; ship.heading = pos.heading;
    ship.nextPortId = this.nextPortOf(ship);
    // 投入即在起点港装货
    const startPort = ship.atPortId ?? bp.portCalls[0]?.portId;
    if (startPort) this.handleCargo(ship, startPort);
    const t = SHIP_TYPE_BY_ID[ship.typeId];
    let used = 0;
    for (const lot of ship.manifest) used += lot.qty;
    ship.loadFactor = used / t.capacityVal;
    if (ship.manifest.length) {
      ship.cargoKind = [...new Set(ship.manifest.map((l) => GOOD_BY_ID[l.good]?.name ?? l.good))].slice(0, 2).join('、');
    }
  }

  /* ---------------- 事件 ---------------- */
  private fireScheduledEvents() {
    const s = this.state;
    const day = Math.floor(s.minutes / 1440);
    for (const tpl of EVENT_TEMPLATES) {
      if (day >= tpl.atDay && !s.firedEvents.includes(tpl.id)) {
        s.firedEvents.push(tpl.id);
        const ev: GameEvent = { id: tpl.id, kind: tpl.kind, title: tpl.title, body: tpl.body, atMin: s.minutes, choices: tpl.choices, resolved: false };
        s.events.unshift(ev);
        if (s.events.length > 12) s.events.length = 12;
        this.applyEventImmediate(tpl.id);
        if (tpl.kind === 'blocking') {
          s.prevSpeed = s.paused ? s.prevSpeed : s.speed;
          s.paused = true;
          this.msg('danger', `【待决策】${tpl.title} —— 模拟已暂停`);
        } else {
          this.msg('warn', tpl.title);
        }
      }
    }
  }

  /** 新闻事件的即时效果 */
  private applyEventImmediate(id: string) {
    const s = this.state;
    switch (id) {
      case 'fuel_rally':
        s.fuelIndex = Math.min(980, s.fuelIndex * 1.07);
        break;
      case 'typhoon_scs': {
        for (const ship of s.ships) {
          const wx = wrapLon(ship.x);
          const zone = RISK_ZONES.find((z) => z.id === 'scs_storm');
          if (zone && pointInPoly(wx, ship.y, zone.poly)) {
            ship.delayFactor = 0.62;
            ship.delayUntil = s.minutes + 48 * 60;
            this.msg('warn', `${ship.name} 受台风影响减速航行，预计延误`);
          }
        }
        break;
      }
      case 'suez_fee':
        s.canalFeeMult = 1.08;
        break;
      case 'labor_talks':
        s.congestion.push({ portId: 'rtm', untilMin: s.minutes + 5 * 1440 });
        break;
      case 'green_incentive':
        s.company.emissionUsedT = Math.max(0, s.company.emissionUsedT - 30000);
        this.addCash(6_000_000);
        break;
    }
  }

  private processConsequences() {
    const s = this.state;
    for (let i = s.consequences.length - 1; i >= 0; i--) {
      const c = s.consequences[i];
      if (c.atMin > s.minutes) continue;
      s.consequences.splice(i, 1);
      if (c.kind === 'random_check') {
        // 确定性随机小事件
        const roll = this.rng.next();
        if (roll < 0.4) {
          // 拥堵优先发生在玩家经营网络内（已开拓港或其航线挂靠港），无关地区不播报
          const network = new Set<string>(s.unlockedPorts);
          for (const r of s.routes) for (const pid of r.portIds) network.add(pid);
          const portIds = Object.keys(PORT_BY_ID).filter((p) => p !== s.company.hqPortId && network.has(p));
          if (portIds.length) {
            const pid = this.rng.pick(portIds);
            s.congestion.push({ portId: pid, untilMin: s.minutes + 4 * 1440 });
            this.msg('warn', `${PORT_BY_ID[pid].name}出现拥堵，装卸效率下降（约 4 天）`);
          }
        } else if (roll < 0.55) {
          s.fuelIndex = Math.min(980, s.fuelIndex * 1.05);
          this.msg('warn', '国际燃油价格短期冲高，涨幅约 5%');
        }
        s.consequences.push({ atMin: s.minutes + Math.round(this.rng.range(4, 8)) * 1440, kind: 'random_check' });
      } else if (c.kind === 'piracy_strike') {
        const r1 = s.ships.filter((sh) => sh.routeId === 'R1' && sh.status === 'sailing');
        const target = r1.length ? this.rng.pick(r1) : null;
        if (target) {
          target.condition = Math.max(5, target.condition - 28);
          const cost = 450_000;
          this.addCash(-cost);
          this.addRouteDaily(target.routeId, 0, cost);
          this.msg('danger', `${target.name} 在亚丁湾遭遇海盗袭击，船体受损（船况 -28%），应急处置费 ${fmtUsd(cost)}`);
        } else {
          this.msg('warn', '海盗袭击警报解除，未造成损失');
        }
      }
    }
  }

  /* ---------------- 命令 ---------------- */
  execute(cmd: Command): CommandResult {
    const s = this.state;
    const ok = (reason?: string): CommandResult => ({ commandId: cmd.id, ok: !reason, reason });
    switch (cmd.type) {
      case 'SET_TIME_SPEED': {
        const speed = cmd.params?.speed as Speed;
        if (speed === 0) { s.prevSpeed = s.speed; s.paused = true; }
        else {
          s.paused = false;
          s.speed = speed;
          s.prevSpeed = speed;
        }
        return ok();
      }
      case 'ORDER_NEW_SHIP': {
        const typeId = cmd.params?.typeId as string;
        const name = (cmd.params?.name as string) || undefined;
        const t = SHIP_TYPE_BY_ID[typeId];
        if (!t) return ok('未知船型');
        if (s.company.techLevel < t.techLevel) return ok(`技术未解锁：需要技术等级 ${t.techLevel}`);
        if (s.company.dockLevel < t.dockLevel) return ok(`船台等级不足：需要 ${t.dockLevel} 级船台`);
        if (s.buildQueue.length >= s.company.dockSlots) return ok('船台已满：等待在建船舶交付');
        if (s.company.cash < t.price) return ok(`资金不足：需要 ${fmtUsd(t.price)}，当前现金 ${fmtUsd(s.company.cash)}`);
        this.addCash(-t.price);
        let shipName = name ?? '';
        if (!shipName) {
          // 自动命名：避开现有船与在建订单的重名
          const taken = new Set([...s.ships.map((sh) => sh.name), ...s.buildQueue.map((o) => o.name)]);
          const chars = ['澜', '岳', '辰', '霄', '澄', '淼', '渊', '泓', '涛', '霁', '溟', '灏'];
          let i = s.shipCounter + s.buildQueue.length;
          do { shipName = `海${chars[i % chars.length]}轮`; i++; } while (taken.has(shipName));
        }
        s.buildQueue.push({
          id: `ord_${s.shipCounter}_${Date.now().toString(36)}`,
          typeId, orderedAtMin: s.minutes,
          deliverAtMin: s.minutes + t.buildDays * 1440,
          price: t.price, name: shipName,
        });
        this.msg('success', `已下单建造 ${shipName}（${t.shortName}），${t.buildDays} 天后交付`);
        return ok();
      }
      case 'ASSIGN_SHIP_TO_ROUTE': {
        const ship = s.ships.find((sh) => sh.id === cmd.targetId);
        const routeId = cmd.params?.routeId as string;
        if (!ship) return ok('船舶不存在');
        if (ship.status !== 'idle') return ok('仅闲置船舶可分配航线');
        if (!this.routePaths.has(routeId)) return ok('航线不存在');
        this.assignRoute(ship, routeId);
        this.msg('success', `${ship.name} 已投入${this.routeName(routeId)}运营`);
        return ok();
      }
      case 'ASSIGN_SHIPS_TO_ROUTE': {
        const shipIds = (cmd.params?.shipIds as string[]) ?? [];
        const routeId = cmd.params?.routeId as string;
        if (!this.routePaths.has(routeId)) return ok('航线不存在');
        if (!shipIds.length) return ok('未选择船舶');
        const assigned: string[] = [];
        const skipped: string[] = [];
        for (const id of shipIds) {
          const ship = s.ships.find((sh) => sh.id === id);
          if (!ship || ship.status !== 'idle') { skipped.push(id); continue; }
          this.assignRoute(ship, routeId);
          assigned.push(ship.name);
        }
        if (!assigned.length) return ok('所选船舶均不可分配（需闲置状态）');
        this.msg('success', `${assigned.join('、')} 已投入${this.routeName(routeId)}运营（${assigned.length} 艘）${skipped.length ? `，${skipped.length} 艘跳过` : ''}`);
        return ok();
      }
      case 'UNLOCK_PORT': {
        const portId = cmd.targetId;
        const port = portId ? PORT_BY_ID[portId] : undefined;
        if (!port) return ok('港口不存在');
        if (!s.career) return ok('当前模式港口已全部解锁');
        if (s.unlockedPorts.includes(port.id)) return ok('该港口已解锁');
        const cost = PORT_UNLOCK_COST[port.level] ?? 6_000_000;
        if (s.company.cash < cost) return ok(`资金不足：开拓挂靠权需 ${fmtUsd(cost)}`);
        this.addCash(-cost);
        s.unlockedPorts.push(port.id);
        this.msg('success', `${port.name}挂靠权已开拓（-${fmtUsd(cost)}），现在可以为其规划航线`);
        return ok();
      }
      case 'CREATE_ROUTE': {
        const portIds = cmd.params?.portIds as string[];
        const err = this.validatePortSeq(portIds);
        if (err) return ok(err);
        // 循环序列：逐段查航路表构建键链（含末站→首站闭合段）
        const chain: string[] = [portIds[0]];
        for (let i = 1; i <= portIds.length; i++) {
          const from = portIds[i - 1];
          const to = portIds[i % portIds.length];
          const link = portLink(from, to);
          if (!link) return ok(`${PORT_BY_ID[from].name} → ${PORT_BY_ID[to].name} 暂无可用航路`);
          chain.push(...link.via, to);
        }
        if (s.company.cash < ROUTE_CREATE_FEE) return ok(`资金不足：创建航线需 ${fmtUsd(ROUTE_CREATE_FEE)}`);
        const bp = buildPathFromChain(chain, portIds);
        const id = `C${++s.routeCounter}`;
        const name = (cmd.params?.name as string)?.trim() || this.routeSeqName(portIds);
        this.addCash(-ROUTE_CREATE_FEE);
        s.routes.push({
          id, name, cargoKind: '综合货',
          chain, portIds: [...portIds],
          rev30d: 0, cost30d: 0, delayed: false, custom: true,
        });
        this.routePaths.set(id, { default: bp });
        this.msg('success', `新航线「${name}」开通：${portIds.length} 站循环，整圈 ${Math.round(bp.totalNm).toLocaleString()} 海里`);
        return ok();
      }
      case 'EDIT_ROUTE': {
        const route = s.routes.find((r) => r.id === cmd.targetId);
        if (!route) return ok('航线不存在');
        if (route.charter) return ok('订单专线不可编辑（交付后自动解散，或在航线面板解散）');
        const newName = (cmd.params?.name as string | undefined)?.trim();
        const portIds = cmd.params?.portIds as string[] | undefined;

        if (portIds) {
          const ids = portIds;
          const err = this.validatePortSeq(ids);
          if (err) return ok(err);
          const unchanged = ids.length === route.portIds.length && ids.every((p, i) => p === route.portIds[i]);
          if (!unchanged) {
            if (s.company.cash < ROUTE_EDIT_FEE) return ok(`资金不足：变更挂靠港需 ${fmtUsd(ROUTE_EDIT_FEE)}`);
            const chain: string[] = [ids[0]];
            for (let i = 1; i <= ids.length; i++) {
              const from = ids[i - 1];
              const to = ids[i % ids.length];
              const link = portLink(from, to);
              if (!link) return ok(`${PORT_BY_ID[from].name} → ${PORT_BY_ID[to].name} 暂无可用航路`);
              chain.push(...link.via, to);
            }
            const bp = buildPathFromChain(chain, ids);
            this.addCash(-ROUTE_EDIT_FEE);
            route.chain = chain;
            route.portIds = [...ids];
            route.custom = true;
            route.chainCape = undefined; // 重定义后原备选航路失效
            this.routePaths.set(route.id, { default: bp });
            // 在航船舶投影到新路径
            for (const ship of s.ships) {
              if (ship.routeId !== route.id) continue;
              if (ship.status === 'sailing') this.reprojectShip(ship, bp);
              else { // 在港/坞修：重置到新路径起点港
                ship.path = bp.path.slice();
                ship.cumNm = bp.cumNm.slice();
                ship.portCalls = bp.portCalls.slice();
                ship.canals = bp.canalIdx.slice();
                ship.posNm = 0; ship.dir = 1;
                ship.pathVersion = ++s.pathVersion;
                ship.nextPortId = this.nextPortOf(ship);
              }
            }
            this.msg('success', `航线「${route.name}」已变更：${ids.map((p) => PORT_BY_ID[p].name).join(' → ')}（-${fmtUsd(ROUTE_EDIT_FEE)}）`);
            // 旧名是系统生成（X—Y线）且未显式改名：同步生成新名
            if (!newName && /—.*线$/.test(route.name)) route.name = this.routeSeqName(ids);
          }
        }
        if (newName && newName !== route.name) {
          route.name = newName;
          this.msg('info', `航线更名为「${newName}」`);
        }
        return ok();
      }
      case 'DELETE_ROUTE': {
        const idx = s.routes.findIndex((r) => r.id === cmd.targetId);
        if (idx < 0) return ok('航线不存在');
        const route = s.routes[idx];
        // 订单专线：解散即放弃对应订单（保证金罚没）
        if (route.charter) {
          const order = s.orders.find((o) => o.id === route.charter!.orderId);
          for (const ship of s.ships) {
            if (ship.charter?.orderId === route.charter!.orderId) {
              ship.charter = null;
              const lot = ship.manifest.find((l) => l.orderId === order?.id);
              if (lot) {
                lot.orderId = undefined;
                lot.rate = (GOOD_BY_ID[lot.good]?.baseRate ?? 0.003) * 0.9;
              }
            }
          }
          if (order && order.status === 'active') {
            order.status = 'cancelled';
            s.company.reputation = Math.max(0, s.company.reputation - 1);
            this.msg('warn', `专线已解散，订单违约：保证金 ${fmtUsd(order.bond)} 被货主罚没`);
          }
        }
        // 在航线上的船舶卸下为闲置，停泊在最近/目标挂靠港
        let offloaded = 0;
        for (const ship of s.ships) {
          if (ship.routeId !== route.id) continue;
          const homePort = ship.atPortId ?? ship.nextPortId ?? route.portIds[0];
          ship.routeId = null;
          ship.status = 'idle';
          ship.atPortId = homePort;
          ship.path = []; ship.cumNm = []; ship.portCalls = []; ship.canals = [];
          ship.posNm = 0; ship.dir = 1;
          ship.busyUntil = null;
          ship.cargoKind = '—';
          const port = PORT_BY_ID[homePort];
          if (port) { ship.x = port.ax; ship.y = port.ay; }
          ship.lastPortId = homePort;
          ship.nextPortId = null;
          ship.pathVersion = ++s.pathVersion;
          offloaded++;
        }
        s.routes.splice(idx, 1);
        this.routePaths.delete(route.id);
        s.pathVersion++;
        this.msg('info', `航线「${route.name}」已关闭${offloaded ? `，${offloaded} 艘船舶卸下待分配` : ''}`);
        return ok();
      }
      case 'UPGRADE_COMPANY': {
        const kind = cmd.params?.kind as 'tech' | 'dock';
        if (kind === 'tech') {
          const next = s.company.techLevel + 1;
          if (next > MAX_TECH_LEVEL) return ok('技术等级已达上限');
          const cost = TECH_UPGRADE_COST[next];
          if (s.company.cash < cost) return ok(`资金不足：技术升级需 ${fmtUsd(cost)}`);
          this.addCash(-cost);
          s.company.techLevel = next;
          this.msg('success', `公司技术等级提升至 ${next} 级，解锁更多船型`);
          return ok();
        }
        if (kind === 'dock') {
          const next = s.company.dockLevel + 1;
          if (next > MAX_DOCK_LEVEL) return ok('船台等级已达上限');
          const cost = DOCK_UPGRADE_COST[next];
          if (s.company.cash < cost) return ok(`资金不足：船台扩建需 ${fmtUsd(cost)}`);
          this.addCash(-cost);
          s.company.dockLevel = next;
          s.company.dockSlots += 1;
          this.msg('success', `船台扩建完成：等级 ${next}，可同时建造 ${s.company.dockSlots} 艘`);
          return ok();
        }
        return ok('未知升级类型');
      }
      /* ---------------- 金融 ---------------- */
      case 'TAKE_LOAN': {
        const amount = Math.round(Number(cmd.params?.amount ?? 0));
        if (!(amount > 0)) return ok('金额无效');
        const limit = s.company.creditLine + (this.deptStrength('finance') > 0 ? 50_000_000 : 0);
        if (s.company.creditUsed + amount > limit) return ok(`超出授信额度（可用 ${fmtUsd(limit - s.company.creditUsed)}）`);
        s.company.creditUsed += amount;
        this.addCash(amount);
        this.msg('success', `银行融资到账 ${fmtUsd(amount)}，日利率 ${(this.loanDailyRate() * 100).toFixed(3)}%，按日计息`);
        return ok();
      }
      case 'REPAY_LOAN': {
        const amount = Math.round(Number(cmd.params?.amount ?? 0));
        if (!(amount > 0)) return ok('金额无效');
        const pay = Math.min(amount, s.company.creditUsed, Math.floor(s.company.cash));
        if (pay <= 0) return ok(s.company.creditUsed <= 0 ? '当前无未偿还贷款' : '现金不足');
        s.company.creditUsed -= pay;
        this.addCash(-pay);
        this.msg('info', `已偿还银行贷款 ${fmtUsd(pay)}，剩余贷款 ${fmtUsd(s.company.creditUsed)}`);
        return ok();
      }
      /* ---------------- 人力 ---------------- */
      case 'HIRE_STAFF': {
        const idx = s.candidates.findIndex((c) => c.id === cmd.targetId);
        if (idx < 0) return ok('候选人不存在或已过期');
        const cand = s.candidates[idx];
        const signOn = cand.salary * 20; // 签约费 = 20 天薪水
        if (s.company.cash < signOn) return ok(`资金不足：签约费需 ${fmtUsd(signOn)}`);
        this.addCash(-signOn);
        s.candidates.splice(idx, 1);
        s.staff.push({ ...cand });
        this.msg('success', `${cand.name} 加入集团（签约费 ${fmtUsd(signOn)}，日薪 ${fmtUsd(cand.salary)}）`);
        return ok();
      }
      case 'DISMISS_STAFF': {
        const idx = s.staff.findIndex((m) => m.id === cmd.targetId);
        if (idx < 0) return ok('员工不存在');
        const m = s.staff[idx];
        const severance = m.salary * 10;
        this.addCash(-severance);
        s.staff.splice(idx, 1);
        this.msg('info', `${m.name} 已离职，支付遣散费 ${fmtUsd(severance)}`);
        return ok();
      }
      case 'ASSIGN_STAFF': {
        const m = s.staff.find((x) => x.id === cmd.targetId);
        if (!m) return ok('员工不存在');
        const dept = (cmd.params?.dept as Specialty | null) ?? null;
        if (dept && !s.depts.includes(dept)) return ok('该部门尚未组建');
        if (dept && dept !== m.specialty) return ok('专业不对口，无法分配到该部门');
        m.dept = dept;
        this.msg('info', dept ? `${m.name} 已调入${DEPT_DEFS.find((d) => d.id === dept)?.name}` : `${m.name} 已转为待分配`);
        return ok();
      }
      case 'FOUND_DEPT': {
        const deptId = cmd.params?.dept as Specialty;
        const def = DEPT_DEFS.find((d) => d.id === deptId);
        if (!def) return ok('部门不存在');
        if (s.depts.includes(deptId)) return ok('该部门已组建');
        if (!s.staff.some((m) => m.specialty === deptId)) return ok(`组建${def.name}需要至少 1 名对口专家`);
        if (s.company.cash < def.foundCost) return ok(`资金不足：组建需 ${fmtUsd(def.foundCost)}`);
        this.addCash(-def.foundCost);
        s.depts.push(deptId);
        for (const m of s.staff) if (m.specialty === deptId && !m.dept) m.dept = deptId;
        this.msg('success', `${def.name}正式组建：${def.effectDesc}`);
        return ok();
      }
      /* ---------------- 运输协议 ---------------- */
      case 'SIGN_CONTRACT': {
        const routeId = cmd.params?.routeId as string;
        const goodId = cmd.params?.good as string;
        const route = s.routes.find((r) => r.id === routeId);
        if (!route) return ok('航线不存在');
        const good = GOOD_BY_ID[goodId];
        if (!good) return ok('货物不存在');
        if (s.contracts.some((c) => c.routeId === routeId && c.good === goodId && c.untilDay >= this.day)) return ok('该航线已有此货种的在约协议');
        const fee = 1_500_000;
        if (s.company.cash < fee) return ok(`资金不足：签约费需 ${fmtUsd(fee)}`);
        this.addCash(-fee);
        s.contracts.push({ id: `ct_${this.day}_${routeId}_${goodId}`, routeId, good: goodId, bonus: 0.2, untilDay: this.day + 90 });
        this.msg('success', `与货主签订 90 天舱位协议：「${route.name}」承运${good.name}运价 +20%`);
        return ok();
      }
      case 'ACCEPT_ORDER': {
        const order = s.orders.find((o) => o.id === cmd.targetId);
        if (!order || order.status !== 'open') return ok('订单不存在或已被承接');
        if (this.day > order.expireDay) return ok('订单已撤单');
        const shipId = cmd.params?.shipId as string;
        const ship = s.ships.find((sh) => sh.id === shipId);
        if (!ship) return ok('船舶不存在');
        const good = GOOD_BY_ID[order.good];
        const compat = STOW_COMPAT[ship.typeId] ?? [];
        if (!good || !compat.includes(good.stow)) return ok(`${ship.name} 船型无法承运${good?.name ?? '该货物'}`);
        const cap = SHIP_TYPE_BY_ID[ship.typeId]?.capacityVal ?? 0;
        if (cap < order.qty) return ok(`${ship.name} 舱位不足：订单需整票装运 ${order.qty}${good.unit}，该船舱位 ${cap}${good.unit}`);
        if (s.company.cash < order.bond) return ok(`资金不足：履约保证金需 ${fmtUsd(order.bond)}`);
        this.addCash(-order.bond);
        order.status = 'active';
        order.shipId = ship.id;
        s.ordersAccepted++;
        // 交付期限自承接之日起算，按"船舶下次抵达装货港的航程 + 运输航程 + 余量"核定（laycan 惯例）
        const orderDist = portLink(order.from, order.to)?.distNm ?? 0;
        const pickupDays = this.estimatePickupDays(ship, order.from, order.qty);
        const transitDays = Math.ceil(orderDist / 400);
        order.deadlineDay = this.day + Math.ceil(pickupDays) + transitDays + Math.round(this.rng.range(3, 6));
        const pname = (pid: string) => PORT_BY_ID[pid]?.name ?? pid;
        // 航线覆盖判定：不覆盖装卸港 → 自动建立订单专线（航次租船：临时直达，交付后船回原航线）
        const covers = ship.portCalls.some((p) => p.portId === order.from) && ship.portCalls.some((p) => p.portId === order.to);
        if (!covers) {
          const charterRoute = this.ensureCharterRoute(order);
          if (!charterRoute) return ok(`${pname(order.from)} → ${pname(order.to)} 暂无可用航路`);
          const hadCargo = ship.manifest.length > 0;
          ship.charter = { orderId: order.id, savedRouteId: ship.routeId };
          this.assignRoute(ship, charterRoute.id); // 改派即靠泊装货港，自动装载订单货
          this.msg('success', `已承接订单（专线直航）：${pname(order.from)}→${pname(order.to)} ${order.qty}${good.unit}${good.name}。${ship.name} 临时改跑专线，交付后自动返回原航线${ship.charter.savedRouteId ? '' : '（原为闲置）'}，保证金 ${fmtUsd(order.bond)} 已冻结${hadCargo ? '；船上原有市场货已按抛售规则折价处理' : ''}`);
          return ok();
        }
        // 覆盖：船正泊于装货港且舱位足够时立即装船
        if (ship.atPortId === order.from) {
          const t0 = SHIP_TYPE_BY_ID[ship.typeId];
          let used0 = 0;
          for (const l of ship.manifest) used0 += l.qty;
          this.loadOrderLots(ship, order.from, t0.capacityVal - used0);
          if (order.lotId) {
            let u = 0;
            for (const l of ship.manifest) u += l.qty;
            ship.loadFactor = u / t0.capacityVal;
          }
        }
        this.msg('success', `已承接订单：${pname(order.from)}→${pname(order.to)} ${order.qty}${good.unit}${good.name}，保证金 ${fmtUsd(order.bond)} 已冻结`);
        return ok();
      }
      case 'CANCEL_ORDER': {
        const order = s.orders.find((o) => o.id === cmd.targetId);
        if (!order || order.status !== 'active') return ok('订单不在履约中');
        order.status = 'cancelled';
        s.company.reputation = Math.max(0, s.company.reputation - 1);
        // 已装船的货转为普通市场货
        const ship = s.ships.find((sh) => sh.id === order.shipId);
        if (ship?.charter?.orderId === order.id) this.endCharter(ship, false);
        const lot = ship?.manifest.find((l) => l.orderId === order.id);
        if (lot) {
          lot.orderId = undefined;
          lot.rate = (GOOD_BY_ID[lot.good]?.baseRate ?? 0.003) * 0.9;
        }
        this.msg('warn', `已放弃订单：保证金 ${fmtUsd(order.bond)} 被货主罚没，公司信誉受损`);
        return ok();
      }
      case 'CHANGE_SHIP_SPEED': {
        const ship = s.ships.find((sh) => sh.id === cmd.targetId);
        if (!ship) return ok('船舶不存在');
        const t = SHIP_TYPE_BY_ID[ship.typeId];
        const v = cmd.params?.speedKn as number;
        const max = t.maxSpeedKn + ship.speedUpgrade;
        if (v < t.minSpeedKn || v > max) return ok(`航速需在 ${t.minSpeedKn}—${max.toFixed(1)} 节之间`);
        if (ship.status !== 'sailing') return ok('船舶不在航行状态');
        ship.speedKn = v;
        return ok();
      }
      case 'REROUTE_VOYAGE': {
        const ship = s.ships.find((sh) => sh.id === cmd.targetId);
        if (!ship || !ship.routeId) return ok('船舶未在航线上');
        const rp = this.routePaths.get(ship.routeId);
        if (!rp?.cape) return ok('该航线无可用备选航路');
        if (ship.status !== 'sailing') return ok('船舶在港期间无法改道');
        this.applyReroute(ship);
        this.msg('info', `${ship.name} 已改道${ship.variant === 'cape' ? '好望角' : '苏伊士运河'}航路`);
        return ok();
      }
      case 'SCHEDULE_MAINTENANCE': {
        const ship = s.ships.find((sh) => sh.id === cmd.targetId);
        if (!ship) return ok('船舶不存在');
        if (ship.maintenanceScheduled) return ok('已安排维修');
        if (ship.condition > 92) return ok('船况良好，暂无需维修');
        ship.maintenanceScheduled = true;
        this.msg('info', `${ship.name} 将在下一个具备船厂的挂靠港进坞维修`);
        return ok();
      }
      case 'UPGRADE_SHIP': {
        const ship = s.ships.find((sh) => sh.id === cmd.targetId);
        if (!ship) return ok('船舶不存在');
        if (ship.upgradeScheduled) return ok('改造已排期');
        if (ship.speedUpgrade >= 3) return ok('已达改造上限');
        const t = SHIP_TYPE_BY_ID[ship.typeId];
        const cost = Math.round(t.price * 0.08);
        const creditAvail = s.company.creditLine - s.company.creditUsed;
        if (s.company.cash < cost && creditAvail < cost) return ok(`资金与授信不足：需要 ${fmtUsd(cost)}`);
        ship.upgradeScheduled = true;
        this.msg('info', `${ship.name} 主机增压改造已排期，将在下一个船厂港实施`);
        return ok();
      }
      case 'RESOLVE_EVENT': {
        const ev = s.events.find((e) => e.id === cmd.targetId && !e.resolved);
        if (!ev) return ok('事件不存在或已处理');
        const choice = cmd.params?.choiceId as string;
        if (ev.id === 'aden_piracy') {
          if (choice === 'convoy') {
            if (s.company.cash < 280_000) return ok('现金不足支付护航费');
            this.addCash(-280_000);
            s.adenMitigated = true;
            s.company.reputation = Math.min(100, s.company.reputation + 4);
            this.msg('success', '已加入多国护航编队，亚丁湾通行恢复正常');
          } else if (choice === 'cape') {
            for (const ship of s.ships) {
              if (ship.routeId === 'R1' && ship.status === 'sailing' && ship.variant !== 'cape') this.applyReroute(ship);
            }
            this.msg('info', '亚欧快线全部在航船舶已改道好望角');
          } else if (choice === 'continue') {
            s.company.reputation = Math.max(0, s.company.reputation - 8);
            s.consequences.push({ atMin: s.minutes + Math.round(this.rng.range(2, 4)) * 1440, kind: 'piracy_strike' });
            this.msg('warn', '维持原航线通行，安保风险上升');
          }
        }
        ev.resolved = true;
        if (!s.events.some((e) => e.kind === 'blocking' && !e.resolved)) {
          s.paused = false;
          s.speed = s.prevSpeed;
        }
        return ok();
      }
    }
    return ok('未知命令');
  }

  private applyReroute(ship: ShipState) {
    const rp = this.routePaths.get(ship.routeId!);
    if (!rp?.cape) return;
    const toVariant = ship.variant === 'cape' ? 'default' : 'cape';
    const bp = toVariant === 'cape' ? rp.cape : rp.default;
    this.reprojectShip(ship, bp);
    ship.variant = toVariant === 'cape' ? 'cape' : 'default';
  }

  /** 将船舶当前地理位置投影到（新）路径最近点，并重载路径数据 */
  private reprojectShip(ship: ShipState, bp: BuiltPath) {
    const cur = samplePath(ship.path, ship.cumNm, ship.posNm);
    let best = { d: Infinity, pos: 0 };
    for (let i = 0; i < bp.cumNm.length - 1; i++) {
      const ax = bp.path[i * 2], ay = bp.path[i * 2 + 1];
      const bx = bp.path[(i + 1) * 2], by = bp.path[(i + 1) * 2 + 1];
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((cur.x - ax) * dx + (cur.y - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t, py = ay + dy * t;
      const d = distNm(cur.x, cur.y, px, py);
      if (d < best.d) best = { d, pos: bp.cumNm[i] + Math.sqrt(len2) * 60 * t * Math.cos(((ay + by) / 2 * Math.PI) / 180) };
    }
    ship.path = bp.path.slice();
    ship.cumNm = bp.cumNm.slice();
    ship.portCalls = bp.portCalls.slice();
    ship.canals = bp.canalIdx.slice();
    ship.posNm = Math.max(0, Math.min(bp.totalNm, best.pos));
    ship.pathVersion = ++this.state.pathVersion;
    ship.nextPortId = this.nextPortOf(ship);
  }

  /** 航线名称（含自建航线） */
  private routeName(routeId: string): string {
    return this.state.routes.find((r) => r.id === routeId)?.name
      ?? ROUTE_METAS.find((r) => r.id === routeId)?.name
      ?? routeId;
  }

  /** 挂港循环序列校验：2-12 站、相邻（含首尾闭合处）不重复、至少 2 个不同港、港口存在且已开拓 */
  private validatePortSeq(portIds: unknown): string | null {
    if (!Array.isArray(portIds) || portIds.length < 2) return '航线至少需要 2 个港口';
    if (portIds.length > 12) return '挂港序列最长 12 站（重复选港可表达折返与回环）';
    const ids = portIds as string[];
    if (new Set(ids).size < 2) return '航线至少需要 2 个不同港口';
    const s = this.state;
    for (const pid of ids) {
      if (!PORT_BY_ID[pid]) return '港口不存在';
      if (!s.unlockedPorts.includes(pid)) return `${PORT_BY_ID[pid].name}尚未开拓挂靠权`;
    }
    for (let i = 1; i < ids.length; i++) if (ids[i] === ids[i - 1]) return '相邻挂靠站重复';
    if (ids.length > 2 && ids[0] === ids[ids.length - 1]) return '序列首尾相同（末站之后自动回到首站，无需重复）';
    return null;
  }

  /** 依据循环序列生成航线名：取序列中最远两港 */
  private routeSeqName(portIds: string[]): string {
    let best: [string, string] = [portIds[0], portIds[1] ?? portIds[0]];
    let bestDist = -1;
    const uniq = [...new Set(portIds)];
    for (const a of uniq) {
      for (const b of uniq) {
        if (a === b) continue;
        const d = portLink(a, b)?.distNm ?? 0;
        if (d > bestDist) { bestDist = d; best = [a, b]; }
      }
    }
    return `${PORT_BY_ID[best[0]].name}—${PORT_BY_ID[best[1]].name}线`;
  }

  /** 建立（或复用）订单专线：直达临时航线，免收开通费，交付/解约后自动解散 */
  private ensureCharterRoute(order: { id: string; from: string; to: string }): RouteState | null {
    const s = this.state;
    const existing = s.routes.find((r) => r.charter?.orderId === order.id);
    if (existing) return existing;
    const link = portLink(order.from, order.to);
    if (!link) return null;
    const chain = [order.from, ...link.via, order.to];
    const bp = buildPathFromChain(chain, [order.from, order.to]);
    const id = `chr_${order.id}`;
    const route: RouteState = {
      id,
      name: `${PORT_BY_ID[order.from]?.name}→${PORT_BY_ID[order.to]?.name} 专线`,
      cargoKind: '订单货',
      chain, portIds: [order.from, order.to],
      rev30d: 0, cost30d: 0, delayed: false, custom: true,
      charter: { orderId: order.id },
    };
    s.routes.push(route);
    this.routePaths.set(id, { default: bp });
    return route;
  }

  /**
   * 结束船舶的订单专线：解散临时航线、恢复原航线（若仍在）或就地闲置。
   * deliver=true 表示订单已交付（正常结束）；false 表示解约/违约/手动解散。
   */
  private endCharter(ship: ShipState, deliver: boolean) {
    const s = this.state;
    const ch = ship.charter;
    if (!ch) return;
    ship.charter = null;
    const charterRoute = s.routes.find((r) => r.charter?.orderId === ch.orderId);
    const onCharterRoute = ship.routeId === charterRoute?.id;
    if (charterRoute) {
      s.routes.splice(s.routes.indexOf(charterRoute), 1);
      this.routePaths.delete(charterRoute.id);
      s.pathVersion++;
    }
    const saved = ch.savedRouteId ? s.routes.find((r) => r.id === ch.savedRouteId) : null;
    if (saved) {
      this.assignRoute(ship, saved.id);
      this.msg('info', `${ship.name} ${deliver ? '完成订单交付，' : ''}已回到「${saved.name}」继续运营`);
    } else if (onCharterRoute || !ship.routeId) {
      // 原航线已不存在：停泊在目的港/当前港待命
      const homePort = ship.atPortId ?? ship.lastPortId ?? ship.nextPortId ?? s.company.hqPortId;
      ship.routeId = null;
      ship.status = 'idle';
      ship.atPortId = homePort;
      ship.path = []; ship.cumNm = []; ship.portCalls = []; ship.canals = [];
      ship.posNm = 0; ship.dir = 1; ship.busyUntil = null; ship.cargoKind = '—';
      const port = PORT_BY_ID[homePort];
      if (port) { ship.x = port.ax; ship.y = port.ay; }
      ship.lastPortId = homePort;
      ship.nextPortId = null;
      ship.pathVersion = ++s.pathVersion;
      this.msg('info', `${ship.name} 任务结束，在${PORT_BY_ID[homePort]?.name ?? '港'}待命（可重新指派航线）`);
    }
  }

  /**
   * 估算船舶下次抵达指定港口的在途天数：
   * 沿循环序列计算到目标挂靠点的绕行距离，按当前航速折算；
   * 不在航线时退化为最近挂靠港的直线航路距离 + 2 天调度损耗。
   */
  private estimatePickupDays(ship: ShipState, portId: string, qty = 0): number {
    const total = this.totalNm(ship);
    const speedNmPerDay = Math.max(8, ship.speedKn) * 24 * 0.9; // 计入港口停时损耗
    if (ship.atPortId === portId) {
      // 正泊于装货港：舱位够即装（0 天）；满载则须先跑完一圈再回来
      const t = SHIP_TYPE_BY_ID[ship.typeId];
      let used = 0;
      for (const l of ship.manifest) used += l.qty;
      if ((t?.capacityVal ?? 0) - used >= qty) return 0;
      return (total || 2000) / speedNmPerDay;
    }
    const pcs = ship.portCalls.filter((p) => p.portId === portId);
    let dist: number;
    if (pcs.length && total > 0) {
      // 循环序列：取沿行驶方向最近的该港挂靠点（恰在本港则按下一圈计）
      dist = Math.min(...pcs.map((pc) => (pc.distNm - ship.posNm + total) % total || total));
    } else {
      // 不在当前航线：最近挂靠港的航路距离 + 2 天调度损耗
      const links = ship.portCalls
        .map((p) => portLink(p.portId, portId)?.distNm ?? Number.POSITIVE_INFINITY)
        .filter((d) => Number.isFinite(d));
      dist = (links.length ? Math.min(...links) : 2000) + 2 * speedNmPerDay;
      if (ship.atPortId) {
        const direct = portLink(ship.atPortId, portId)?.distNm;
        if (direct != null) dist = Math.min(dist, direct + 2 * speedNmPerDay);
      }
    }
    return dist / speedNmPerDay;
  }

  /* ---------------- 世界模型：产业 / 事件 / 部门 ---------------- */

  private get day() { return Math.floor(this.state.minutes / 1440); }

  /** 港口当前产业水平 = 基础 + 时间线偏移 + 需求事件临时加成 */
  private portEconLevels(portId: string): { produces: Map<string, number>; consumes: Map<string, number> } {
    const base = PORT_ECONOMY[portId] ?? { produces: [], consumes: [] };
    const s = this.state;
    const produces = new Map<string, number>();
    const consumes = new Map<string, number>();
    for (const e of base.produces) {
      const shift = s.econShift[`${portId}|${e.good}`];
      produces.set(e.good, Math.max(0, e.level + (shift?.prod ?? 0)));
    }
    for (const e of base.consumes) {
      const shift = s.econShift[`${portId}|${e.good}`];
      consumes.set(e.good, Math.max(0, e.level + (shift?.cons ?? 0)));
    }
    // 需求热潮/盛会：临时 +2
    for (const w of s.worldEvents) {
      if ((w.kind === 'demand_boom' || w.kind === 'festival') && w.portId === portId && w.goodId) {
        consumes.set(w.goodId, (consumes.get(w.goodId) ?? 0) + 2);
      }
    }
    return { produces, consumes };
  }

  /** 油价冲击乘数（峰值 magnitude，随剩余天数线性回归 1） */
  private oilShockFactor(): number {
    let f = 1;
    for (const w of this.state.worldEvents) {
      if (w.kind !== 'oil_shock') continue;
      const remain = Math.max(0, (w.endDay - this.day) / Math.max(1, w.endDay - w.startDay));
      f = Math.max(f, 1 + (w.magnitude - 1) * remain);
    }
    return f;
  }

  /** 关口封锁乘数（无封锁返回 1） */
  private straitFeeFactor(waypointKey: string): number {
    for (const w of this.state.worldEvents) {
      if (w.kind === 'blockade' && w.waypointKey === waypointKey) return w.magnitude;
    }
    return 1;
  }

  /** 货物运价乘数（市场指数 + 需求事件 + 航线协议） */
  private freightRateMult(goodId: string, routeId: string, toPort: string): number {
    const s = this.state;
    let mult = (s.marketIdx[goodId] ?? 100) / 100;
    for (const w of s.worldEvents) {
      if ((w.kind === 'demand_boom' || w.kind === 'festival') && w.portId === toPort && w.goodId === goodId) {
        mult *= 1 + w.magnitude;
      }
    }
    const contract = s.contracts.find((c) => c.routeId === routeId && c.good === goodId && c.untilDay >= this.day);
    if (contract) mult *= 1 + contract.bonus;
    return mult;
  }

  /** 部门在编人数 → 加成强度（0/1/2/3） */
  private deptStrength(id: Specialty): number {
    const s = this.state;
    if (!s.depts.includes(id)) return 0;
    return Math.min(3, s.staff.filter((m) => m.dept === id).length);
  }

  /** 贷款利率（日利率，财务部门 -30%） */
  private loanDailyRate(): number {
    return 0.00025 * (this.deptStrength('finance') > 0 ? 0.7 : 1);
  }

  /* ---------------- 快照 ---------------- */
  snapshot(): Snapshot {
    const s = this.state;
    const day = Math.floor(s.minutes / 1440);
    const date = new Date(EPOCH_MS + s.minutes * 60000);
    const dateStr = `${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月 ${date.getUTCDate()} 日`;
    const clockStr = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;

    const ships: ShipSnap[] = s.ships.map((ship) => {
      const t = SHIP_TYPE_BY_ID[ship.typeId];
      const v = ship.status === 'sailing' ? this.effectiveSpeed(ship) : 0;
      let etaMin: number | null = null;
      if (ship.status === 'sailing' && ship.nextPortId) {
        const pc = ship.portCalls.find((p) => p.portId === ship.nextPortId);
        if (pc) etaMin = (Math.abs(pc.distNm - ship.posNm) / Math.max(4, v)) * 60;
      }
      const total = this.totalNm(ship);
      return {
        id: ship.id, name: ship.name, typeId: ship.typeId, routeId: ship.routeId,
        status: ship.status,
        x: ship.x, y: ship.y, heading: ship.heading,
        speedKn: v, loadFactor: ship.loadFactor, cargoKind: ship.cargoKind,
        condition: ship.condition, nextPortId: ship.nextPortId, lastPortId: ship.lastPortId ?? ship.portCalls[0]?.portId ?? null,
        etaMin,
        fuelTpd: fuelTonsPerDay(t, Math.min(ship.speedKn + ship.speedUpgrade, t.maxSpeedKn + ship.speedUpgrade)),
        voyageRevenue: ship.voyageRevenue, voyageFuelCost: ship.voyageFuelCost, voyageFees: ship.voyageFees,
        maintenanceScheduled: ship.maintenanceScheduled, busyUntil: ship.busyUntil,
        inRiskZone: ship.inRiskZone, delayFactor: ship.delayFactor, speedUpgrade: ship.speedUpgrade,
        pathVersion: ship.pathVersion,
        progress: total > 0 ? (ship.dir === 1 ? ship.posNm / total : 1 - ship.posNm / total) : 0,
        posNm: ship.posNm, totalNm: total, dir: ship.dir,
        variant: ship.variant,
        manifest: ship.manifest.map((l) => {
          const toPc = ship.portCalls.find((p) => p.portId === l.to && p.distNm > l.loadDistNm + 0.5)
            ?? ship.portCalls.find((p) => p.portId === l.to);
          return {
            good: l.good, qty: l.qty, from: l.from, to: l.to,
            estRevenue: toPc ? Math.round(l.qty * l.rate * Math.abs(toPc.distNm - l.loadDistNm)) : 0,
          };
        }),
        capacityUsed: ship.manifest.reduce((a, l) => a + l.qty, 0) / t.capacityVal,
        charter: ship.charter ? { orderId: ship.charter.orderId } : null,
      } as ShipSnap;
    });

    const routes: RouteSnap[] = s.routes.map((r) => {
      const rships = s.ships.filter((sh) => sh.routeId === r.id);
      const avgLoad = rships.length ? rships.reduce((a, sh) => a + sh.loadFactor, 0) / rships.length : 0;
      const avgProgress = rships.length
        ? rships.reduce((a, sh) => a + (sh.dir === 1 ? sh.posNm / this.totalNm(sh) : 1 - sh.posNm / this.totalNm(sh)), 0) / rships.length
        : 0;
      let rev = 0, cost = 0;
      for (const rd of s.routeDaily) {
        if (rd.routeId === r.id && rd.day > day - 30) { rev += rd.rev; cost += rd.cost; }
      }
      let status: RouteSnap['status'] = 'normal';
      let statusText = '正常运营';
      const riskShip = rships.find((sh) => sh.inRiskZone || sh.condition < 35);
      const attnShip = rships.find((sh) => sh.delayFactor < 1 || sh.maintenanceScheduled || sh.status === 'maintenance');
      const cong = r.portIds.some((pid) => this.congestionAt(pid));
      if (riskShip) { status = 'risk'; statusText = riskShip.inRiskZone ? `${riskShip.name} 位于风险区` : `${riskShip.name} 船况告警`; }
      else if (attnShip) { status = 'attention'; statusText = attnShip.status === 'maintenance' ? `${attnShip.name} 坞修中` : attnShip.maintenanceScheduled ? `${attnShip.name} 待维修` : `${attnShip.name} 延误`; }
      else if (cong) { status = 'attention'; statusText = '挂靠港拥堵'; }
      return { id: r.id, name: r.name, cargoKind: r.cargoKind, portIds: [...r.portIds], shipIds: rships.map((sh) => sh.id), avgLoad, avgProgress, rev30d: rev, cost30d: cost, status, statusText, custom: r.custom, charter: r.charter ? { ...r.charter } : undefined };
    });

    // 近 7 日净现金流
    let net7 = 0;
    for (const cf of s.cashFlow) if (cf.day > day - 7) net7 += cf.delta;
    const fleetCapacity = s.ships.reduce((a, sh) => a + SHIP_TYPE_BY_ID[sh.typeId].capacityVal, 0);

    return {
      minutes: s.minutes, day, dateStr, clockStr,
      speed: s.speed, paused: s.paused,
      fuelIndex: Math.round(s.fuelIndex),
      canalFeeMult: s.canalFeeMult,
      company: { ...clone(s.company), netFlow7d: net7, fleetCapacity },
      ships, routes,
      ports: Object.keys(PORT_BY_ID).map((id) => {
        const econ = this.portEconLevels(id);
        return {
          id,
          congestion: this.congestionAt(id),
          shipsAtPort: s.ships.filter((sh) => sh.atPortId === id).length,
          unlocked: !s.career || s.unlockedPorts.includes(id),
          produces: [...econ.produces].filter(([, l]) => l > 0).map(([good, level]) => ({ good, level })),
          consumes: [...econ.consumes].filter(([, l]) => l > 0).map(([good, level]) => ({ good, level })),
        };
      }),
      buildQueue: clone(s.buildQueue),
      events: clone(s.events),
      messages: clone(s.messages.slice(0, 20)),
      congestion: clone(s.congestion),
      pathVersion: s.pathVersion,
      career: s.career,
      worldEvents: clone(s.worldEvents),
      marketIdx: GOODS.map((g) => ({ good: g.id, idx: Math.round((s.marketIdx[g.id] ?? 100) * 10) / 10 })),
      staff: clone(s.staff),
      candidates: clone(s.candidates),
      depts: [...s.depts],
      contracts: clone(s.contracts),
      orders: clone(s.orders.filter((o) => o.status === 'open' || o.status === 'active')),
      quest: (() => {
        if (!s.career) return null;
        const cur = QUEST_DEFS.find((q) => !s.doneQuests.includes(q.id));
        if (!cur) return null;
        return { id: cur.id, title: cur.title, desc: cur.desc, reward: cur.reward, hint: cur.hint, doneCount: s.doneQuests.length, totalCount: QUEST_DEFS.length };
      })(),
      dailyInterest: s.lastInterest,
    };
  }

  serialize(): SimState {
    this.state.rngState = this.rng.state;
    return clone(this.state);
  }
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

/* ---------------- 初始状态 ---------------- */
function buildInitialState(seed: number): SimState {
  const rng = new Rng(seed);
  const routes: RouteState[] = ROUTE_METAS.map((m) => ({
    id: m.id, name: m.name, cargoKind: m.cargoKind,
    chain: [], portIds: m.portIds,
    rev30d: 0, cost30d: 0, delayed: false,
  }));
  const state: SimState = {
    schemaVersion: 1,
    randomSeed: seed,
    rngState: seed,
    minutes: 0,
    speed: 1,
    prevSpeed: 1,
    paused: false,
    fuelIndex: START_FUEL_INDEX,
    canalFeeMult: 1,
    company: { ...(INITIAL_COMPANY as CompanyState) },
    ships: [],
    routes,
    buildQueue: [],
    events: [],
    messages: [],
    congestion: [],
    cashFlow: [{ day: 0, delta: 0 }],
    routeDaily: [],
    consequences: [],
    adenMitigated: false,
    firedEvents: [],
    shipCounter: 0,
    pathVersion: 0,
    career: false,
    unlockedPorts: PORTS.map((pt) => pt.id),
    founderPerk: null,
    routeCounter: 0,
    cargoCounter: 0,
    marketIdx: Object.fromEntries(GOODS.map((g) => [g.id, 100])),
    econShift: {},
    firedShifts: [],
    worldEvents: [],
    worldEventCounter: 14, // 首个世界事件日
    staff: [],
    candidates: [],
    candidateDay: -12,   // 开局即刷新候选人
    depts: [],
    contracts: [],
    staffCounter: 0,
    lastInterest: 0,
    orders: [],
    orderCounter: 0,
    ordersAccepted: 0,
    ordersDone: 0,
    doneQuests: [],
  };

  // 初始船队
  const core = { state } as { state: SimState };
  void core;
  const routePaths = new Map(ROUTE_METAS.map((m) => [m.id, buildPathFromLegs(m.legs)]));
  for (const def of INITIAL_SHIPS) {
    const bp = routePaths.get(def.routeId)!;
    const t = SHIP_TYPE_BY_ID[def.typeId];
    const posNm = def.progress * bp.totalNm;
    const pos = samplePath(bp.path, bp.cumNm, posNm);
    const ship: ShipState = {
      id: `ship_${++state.shipCounter}`,
      name: def.name, typeId: def.typeId, routeId: def.routeId,
      status: 'sailing',
      path: bp.path.slice(), cumNm: bp.cumNm.slice(), portCalls: bp.portCalls.slice(), canals: bp.canalIdx.slice(),
      variant: 'default', pathVersion: 0,
      posNm, dir: 1, speedKn: t.designSpeedKn,
      atPortId: null,
      loadFactor: rng.range(0.78, 0.96),
      cargoKind: ROUTE_METAS.find((r) => r.id === def.routeId)?.cargoKind ?? '杂货',
      condition: Math.round(rng.range(80, 96)),
      busyUntil: null,
      maintenanceScheduled: false, upgradeScheduled: false,
      speedUpgrade: 0, delayFactor: 1, delayUntil: null,
      voyageRevenue: 0, voyageFuelCost: 0, voyageFees: 0, voyageFuelTons: 0, voyageStartMin: 0,
      lastPortId: null, nextPortId: null, lastLegDistNm: posNm,
      x: pos.x, y: pos.y, heading: pos.heading, inRiskZone: null,
      manifest: [],
    };
    // 设置 nextPort / lastPort
    for (const pc of ship.portCalls) {
      if (pc.distNm <= posNm) ship.lastPortId = pc.portId;
      if (pc.distNm > posNm) { ship.nextPortId = pc.portId; break; }
    }
    state.ships.push(ship);
  }
  // 在建订单
  for (const o of INITIAL_BUILD_QUEUE) {
    const t = SHIP_TYPE_BY_ID[o.typeId];
    state.buildQueue.push({
      id: `ord_init_${o.name}`, typeId: o.typeId, orderedAtMin: -(t.buildDays - o.remainingDays) * 1440,
      deliverAtMin: o.remainingDays * 1440, price: t.price, name: o.name,
    });
  }
  state.messages.unshift({ id: 'm0', atMin: 0, kind: 'info', text: '远澜海运集团开始运营，7 艘船舶已投入 6 条航线' });
  return state;
}

/* ---------------- 生涯模式初始状态（从 0 开始） ---------------- */
function buildCareerState(seed: number, setup: CareerSetup): SimState {
  const state = buildInitialState(seed);
  const tier = CAREER_FUND_TIERS.find((t) => t.id === setup.fundTier) ?? CAREER_FUND_TIERS[1];
  const hq = PORT_BY_ID[setup.hqPortId] ?? PORTS[0];
  state.career = true;
  state.founderPerk = setup.perk;
  state.unlockedPorts = [hq.id];
  state.routes = [];
  state.ships = [];
  state.buildQueue = [];
  state.messages = []; // 清掉沙盒开局消息
  state.company = {
    ...(INITIAL_COMPANY as CompanyState),
    name: setup.name.trim() || '新澜海运',
    hqPortId: hq.id,
    cash: tier.cash,
    creditLine: tier.creditLine + (setup.perk === 'banker' ? 80_000_000 : 0),
    techLevel: setup.perk === 'engineer' ? 2 : 1,
    dockLevel: 1,
    dockSlots: 2,
    reputation: 50 + (setup.perk === 'veteran' ? 10 : 0),
  };
  // 创始船：一艘二手支线船，闲置在总部港
  const t = SHIP_TYPE_BY_ID.feeder;
  state.ships.push({
    id: `ship_${++state.shipCounter}`,
    name: '启明星轮', typeId: 'feeder', routeId: null,
    status: 'idle',
    path: [], cumNm: [], portCalls: [], canals: [],
    variant: 'default', pathVersion: 0,
    posNm: 0, dir: 1, speedKn: t.designSpeedKn,
    atPortId: hq.id,
    loadFactor: 0, cargoKind: '集装箱',
    condition: 84,
    busyUntil: null,
    maintenanceScheduled: false, upgradeScheduled: false,
    speedUpgrade: 0, delayFactor: 1, delayUntil: null,
    voyageRevenue: 0, voyageFuelCost: 0, voyageFees: 0, voyageFuelTons: 0, voyageStartMin: 0,
    lastPortId: hq.id, nextPortId: null, lastLegDistNm: 0,
    x: hq.ax, y: hq.ay, heading: 0, inRiskZone: null,
    manifest: [],
  });
  state.messages.unshift(
    { id: 'm0', atMin: 0, kind: 'info', text: `${state.company.name}在${hq.name}宣告成立：开拓新港口、创建航线、订造船舶，从一艘支线船开始你的航运帝国` },
  );
  return state;
}

export { GAME_VERSION };
