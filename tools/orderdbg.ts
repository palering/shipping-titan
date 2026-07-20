import { Player } from './player';
const p = new Player({ name: '订单调试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.run(5);
const ship = p.s.ships[0];
const open = p.s.orders.filter((o) => o.status === 'open');
console.log('open orders:', open.map((o) => `${o.id} ${o.from}→${o.to} ${o.good} ${o.qty} fee=${(o.fee/1e3).toFixed(0)}k ddl=d${o.deadlineDay}`).join('\n  '));
const order = open.find((o) => o.good === 'electronics' || o.good === 'consumer') ?? open[0];
p.cmd('CREATE_ROUTE', undefined, { portIds: [order.from, order.to] });
console.log('assign:', p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' }).ok);
console.log('accept:', p.cmd('ACCEPT_ORDER', order.id, { shipId: ship.id }));
for (let d = 0; d < 40 && (order.status === 'active' || order.status === 'open'); d++) {
  p.run(1);
  if (d % 3 === 0 || order.status !== 'active') {
    console.log(`d${p.day} order=${order.status} ddl=d${order.deadlineDay} lot=${order.lotId ?? '-'} ship=${ship.status} pos=${Math.round(ship.posNm)} at=${ship.atPortId ?? '-'} manifest=[${ship.manifest.map((l) => `${l.good}→${l.to}${l.orderId ? '(ord)' : ''}`).join(',')}]`);
  }
}
console.log('final:', order.status, '| cash', (p.s.company.cash / 1e6).toFixed(1), 'M');
