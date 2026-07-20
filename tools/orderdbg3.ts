import { Player } from './player';
const p = new Player({ name: '订单测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.run(5);
const ship = p.s.ships[0];
const order = p.s.orders.find((o) => o.status === 'open' && (o.good === 'electronics' || o.good === 'consumer'))!;
p.cmd('CREATE_ROUTE', undefined, { portIds: [order.from, order.to] });
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
p.cmd('ACCEPT_ORDER', order.id, { shipId: ship.id });
console.log(`order ${order.id} ${order.from}→${order.to} qty=${order.qty} ddl=d${order.deadlineDay}`);
for (let d = 0; d < 25; d++) {
  p.run(1);
  console.log(`d${p.day} ${ship.status} pos=${Math.round(ship.posNm)} dir=${ship.dir} kn=${ship.speedKn.toFixed(1)} delay=${ship.delayFactor.toFixed(2)} cond=${Math.round(ship.condition)} at=${ship.atPortId ?? '-'} busy=${ship.busyUntil ? Math.round((ship.busyUntil - p.s.minutes) / 60) + 'h' : '-'} mf=[${ship.manifest.map((l) => `${l.good}→${l.to}:${l.qty}`).join(',')}]`);
  if (order.status !== 'active') { console.log('order →', order.status); break; }
}
