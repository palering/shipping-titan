/** 痛点复现：玩家看到市场订单 → 直接接单 → 船航线不覆盖 → 会发生什么 */
import { Player } from './player';
const p = new Player({ name: '痛点体验', hqPortId: 'sha', fundTier: 'steady', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin');
p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] });
const f1 = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', f1.id, { routeId: 'C1' });
p.run(6);
// 市场订单列表（玩家视角）
const open = p.s.orders.filter((o) => o.status === 'open');
console.log('市场订单：');
for (const o of open) console.log(`  ${o.id} ${o.from}→${o.to} ${o.good} ${o.qty} fee=${(o.fee/1e3).toFixed(0)}k`);
// 玩家随便接一张（不管航线覆盖）——真实新手行为
const o1 = open[0];
const r = p.cmd('ACCEPT_ORDER', o1.id, { shipId: f1.id });
console.log(`\n接单 ${o1.id} ${o1.from}→${o1.to}：${r.ok ? '成功' : r.reason}`);
console.log(`船航线挂港：[${f1.portCalls.map((c) => c.portId).join(',')}]，订单需要 ${o1.from}→${o1.to}`);
p.run(20);
console.log(`\n20 天后：订单状态=${o1.status}，船在 ${f1.atPortId ?? f1.nextPortId}，现金=${(p.s.company.cash/1e6).toFixed(1)}M，声誉=${p.s.company.reputation.toFixed(1)}`);
