import { Player } from './player';
const p = new Player({ name: '调试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sin'] });
const ship = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
for (let d = 0; d < 60; d++) {
  p.run(1);
  console.log(`d${p.day} ${ship.status} pos=${Math.round(ship.posNm)} dir=${ship.dir} kn=${ship.speedKn} cond=${Math.round(ship.condition)} delay=${ship.delayFactor.toFixed(2)} busy=${ship.busyUntil ? Math.round((ship.busyUntil - p.s.minutes)/60) + 'h' : '-'} lots=${ship.manifest.length} paused=${p.s.paused}`);
}
