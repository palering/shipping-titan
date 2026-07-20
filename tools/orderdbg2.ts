import { Player } from './player';
const p = new Player({ name: '订单测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.run(5);
const ship = p.s.ships[0];
const order = p.s.orders.find((o) => o.status === 'open' && o.good === 'electronics' || o.status === 'open' && o.good === 'consumer');
console.log('order:', order?.id, order?.from, '→', order?.to, order?.good, order?.qty, 'fee', order?.fee);
p.cmd('CREATE_ROUTE', undefined, { portIds: [order!.from, order!.to] });
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
p.cmd('ACCEPT_ORDER', order!.id, { shipId: ship.id });
console.log('accept 后 ddl=d' + order!.deadlineDay, '当前 d' + p.day, '船 pos', Math.round(ship.posNm), 'at', ship.atPortId);
for (let d = 0; d < 40 && order!.status === 'active'; d++) {
  p.run(1);
  if (order!.lotId || d % 4 === 0) console.log(`d${p.day} 船=${ship.status} pos=${Math.round(ship.posNm)} at=${ship.atPortId ?? '-'} lot=${order!.lotId ?? '-'} manifest=[${ship.manifest.map((l) => `${l.good}→${l.to}${l.orderId ? '(ord)' : ''}:${l.qty}`).join(',')}]`);
}
console.log('final:', order!.status);
