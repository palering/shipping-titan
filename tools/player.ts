/**
 * Node 直驾 autopilot：脱离浏览器直接驱动 SimCore 游玩整个游戏。
 * 用途：AI 代理游玩调试、经济平衡性扫描、回归验证。
 *
 * 运行：npx tsx tools/play.ts [scenario]   （默认 career_basic）
 */
import { SimCore } from '@/simulation/core';
import { PORT_BY_ID, SHIP_TYPE_BY_ID, CAREER_FUND_TIERS, PORT_UNLOCK_COST } from '@/data/game-data';
import { fmtMoney } from '@/simulation/calc';
import type { CareerSetup, CommandResult, CommandType } from '@/domain/types';

const MIN_PER_STEP = 8; // 与 worker/loop.ts 一致

let seq = 0;

export class Player {
  core: SimCore;
  log: string[] = [];

  constructor(savedOrSetup?: CareerSetup) {
    this.core = savedOrSetup ? new SimCore(undefined, savedOrSetup) : new SimCore();
  }

  cmd(type: CommandType, targetId?: string, params?: Record<string, unknown>): CommandResult {
    const r = this.core.execute({ id: `ap_${seq++}`, type, targetId, params, issuedAt: this.core.state.minutes });
    if (!r.ok) this.note(`命令失败 ${type}: ${r.reason}`);
    return r;
  }

  note(s: string) { this.log.push(`[day ${this.day}] ${s}`); }

  get day() { return Math.floor(this.core.state.minutes / 1440); }
  get s() { return this.core.state; }

  /** 推进指定游戏日（自动解除阻断事件、按 4x 步进） */
  run(days: number, speed: 1 | 2 | 4 = 4) {
    this.cmd('SET_TIME_SPEED', undefined, { speed });
    const target = this.s.minutes + days * 1440;
    let guard = days * 1440 * 4; // 防死循环
    while (this.s.minutes < target && guard-- > 0) {
      // 阻断事件自动决策：选第一个选项
      const ev = this.s.events.find((e) => !e.resolved && e.kind === 'blocking');
      if (ev) {
        const choice = ev.choices[0]?.id ?? 'continue';
        this.note(`自动决策事件「${ev.title}」→ ${choice}`);
        this.cmd('RESOLVE_EVENT', ev.id, { choiceId: choice });
      }
      this.core.tick(MIN_PER_STEP * (this.s.paused ? 0 : this.s.speed));
      if (this.s.paused) { // 非事件原因的暂停：直接恢复
        this.s.paused = false;
      }
    }
  }

  /** 现金与经营摘要 */
  summary() {
    const s = this.s;
    const day = this.day;
    let net7 = 0;
    for (const cf of s.cashFlow) if (cf.day > day - 7) net7 += cf.delta;
    return {
      day,
      cash: Math.round(s.company.cash),
      cashText: fmtMoney(s.company.cash),
      netFlow7d: Math.round(net7),
      ships: s.ships.length,
      routes: s.routes.length,
      unlocked: s.unlockedPorts.length,
      tech: s.company.techLevel,
      dock: s.company.dockLevel,
      rep: Math.round(s.company.reputation),
    };
  }

  routeReport() {
    const day = this.day;
    return this.s.routes.map((r) => {
      let rev = 0, cost = 0;
      for (const rd of this.s.routeDaily) if (rd.routeId === r.id && rd.day > day - 30) { rev += rd.rev; cost += rd.cost; }
      const ships = this.s.ships.filter((sh) => sh.routeId === r.id).length;
      return `  ${r.id} ${r.name} [${r.portIds.map((p) => PORT_BY_ID[p].name).join('→')}] ${ships}船 30日利润 ${fmtMoney(rev - cost)}`;
    }).join('\n');
  }

  shipReport() {
    return this.s.ships.map((sh) => {
      const t = SHIP_TYPE_BY_ID[sh.typeId];
      return `  ${sh.name}(${t.shortName}) ${sh.status}${sh.routeId ? `→${sh.routeId}` : ''} 船况${Math.round(sh.condition)}% 航次盈亏 ${fmtMoney(sh.voyageRevenue - sh.voyageFuelCost - sh.voyageFees)}`;
    }).join('\n');
  }

  print(tag: string) {
    const m = this.summary();
    console.log(`\n=== ${tag} | 第 ${m.day} 天 | 现金 ${m.cashText} | 7日净流 ${fmtMoney(m.netFlow7d)} | 船 ${m.ships} 航线 ${m.routes} 港 ${m.unlocked} | 技${m.tech} 台${m.dock} 誉${m.rep}`);
    if (this.s.routes.length) console.log(this.routeReport());
    console.log(this.shipReport());
  }
}

