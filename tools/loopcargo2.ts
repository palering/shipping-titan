import { Player } from './player';
const p = new Player({ name: '环线货运', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sin'] });
const ship = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
let lastStatus = ship.status;
const log: string[] = [];
for (let i = 0; i < 45 * 45 && log.length < 40; i++) {
  // 自动决策阻断事件，避免暂停
  const ev = p.s.events.find((e) => !e.resolved && e.kind === 'blocking');
  if (ev) p.cmd('RESOLVE_EVENT', ev.id, { choiceId: ev.choices[0]?.id ?? 'continue' });
  p.core.tick(32);
  if (ship.status === 'port' && lastStatus !== 'port') {
    log.push(`d${p.day} 靠 ${ship.atPortId} pos=${Math.round(ship.posNm)} 载=${ship.manifest.map(l=>`${l.good}→${l.to}`).join(',')||'空'}`);
  }
  if (ship.status !== 'port' && lastStatus === 'port') {
    log.push(`   离港后 载=${ship.manifest.map(l=>`${l.good}→${l.to}`).join(',')||'空'}`);
  }
  lastStatus = ship.status;
}
console.log(log.join('\n'));
console.log('现金:', (p.s.company.cash/1e6).toFixed(1), 'M');
