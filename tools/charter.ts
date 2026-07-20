/** 专线直航验证：接不覆盖订单 → 自动建专线 → 交付 → 船回原航线 */
import { Player } from './player';
const p = new Player({ name: '专线测试', hqPortId: 'sha', fundTier: 'steady', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin');
p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] });
const f1 = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', f1.id, { routeId: 'C1' });
p.run(6);
const o1 = p.s.orders.filter((o) => o.status === 'open').find((o) => o.to === 'sin' || o.from === 'sin') ?? p.s.orders[0];
console.log(`接单 ${o1.id} ${o1.from}→${o1.to} ${o1.good} ${o1.qty}（船在 C1 sha↔tyo）`);
const r = p.cmd('ACCEPT_ORDER', o1.id, { shipId: f1.id });
console.log('结果:', r.ok ? '成功' : r.reason);
console.log('charter:', JSON.stringify(f1.charter), '| routeId:', f1.routeId, '| 专线航线:', p.s.routes.filter((x) => x.charter).map((x) => x.name).join(','));
console.log('manifest:', f1.manifest.map((l) => `${l.good}→${l.to}:${l.qty}${l.orderId ? '(ord)' : ''}`).join(', '));
for (let d = 0; d < 30 && o1.status === 'active'; d++) p.run(1);
console.log(`\n${o1.status} | 船 routeId=${f1.routeId} charter=${JSON.stringify(f1.charter)} | 专线还在? ${p.s.routes.some((x) => x.charter)}`);
console.log(`现金 ${(p.s.company.cash / 1e6).toFixed(1)}M | 声誉 ${p.s.company.reputation.toFixed(1)} | 已交付订单 ${p.s.ordersDone}`);
