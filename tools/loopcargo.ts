import { Player } from './player';
const p = new Player({ name: '环线货运', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sin'] });
const ship = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
// 逐 tick 跟踪：靠港时记录装卸
let lastStatus = ship.status;
const log: string[] = [];
for (let i = 0; i < 60 * 45; i++) {
  p.core.tick(32);
  if (ship.status === 'port' && lastStatus !== 'port') {
    log.push(`d${Math.floor(p.s.minutes/1440)} 靠 ${ship.atPortId} pos=${Math.round(ship.posNm)}`);
  }
  if (ship.status !== 'port' && lastStatus === 'port') {
    log.push(`   离 ${ship.lastPortId} -> 载 ${ship.manifest.length} 票 [${ship.manifest.map(l=>`${l.good}→${l.to}`).join(',')}]`);
  }
  lastStatus = ship.status;
}
console.log(log.join('\n'));
console.log('现金:', (p.s.company.cash/1e6).toFixed(1), 'M | 船型:', ship.typeId);
