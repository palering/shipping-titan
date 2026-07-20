import { Player } from './player';
// 积极扩张策略：tight 档开局立刻多港多线多船
const p = new Player({ name: '积极集团', hqPortId: 'sha', fundTier: 'tight', perk: 'engineer' });
const c = p.cmd.bind(p);
console.log('unlock tyo:', c('UNLOCK_PORT', 'tyo').ok, '| unlock sin:', c('UNLOCK_PORT', 'sin').ok);
console.log('route1:', c('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] }));
console.log('route2:', c('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
console.log('assign founder→C1:', c('ASSIGN_SHIP_TO_ROUTE', p.s.ships[0].id, { routeId: 'C1' }));
console.log('order 2 feeders:', c('ORDER_NEW_SHIP', undefined, { typeId: 'feeder' }).ok, c('ORDER_NEW_SHIP', undefined, { typeId: 'feeder' }));
p.print('开局布局完成');
for (let d = 0; d < 240; d += 30) {
  p.run(30);
  p.print(`第 ${p.day} 天`);
  // 新交付船自动投入航线
  for (const sh of p.s.ships) if (sh.status === 'idle') {
    const r = p.cmd('ASSIGN_SHIP_TO_ROUTE', sh.id, { routeId: p.s.routes[0]?.id });
    if (r.ok) console.log(`  → ${sh.name} 自动投入 ${p.s.routes[0]?.id}`);
  }
}
console.log('\n事件日志（部分）:'); for (const l of p.log.slice(0, 10)) console.log(' ', l);
