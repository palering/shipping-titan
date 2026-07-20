import { Player } from './player';
const p = new Player({ name: '环线测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo');
// 1) 环线：sha→tyo→sin→sha 闭合
console.log('create loop:', p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sin'] }));
const ship = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C1' });
const r1 = p.s.routes[0];
console.log('portIds:', JSON.stringify(r1.portIds), '| portCalls:', ship.portCalls.map(pc=>`${pc.portId}@${Math.round(pc.distNm)}`).join(' '), '| total:', Math.round(ship.cumNm[ship.cumNm.length-1]));
// 跑 40 天观察是否持续单向（dir 恒 1）且正常到港装卸
let arrivals = 0, maxPos = 0, dirFlips = 0, lastDir = 1;
for (let d = 0; d < 40; d++) {
  p.run(1);
  maxPos = Math.max(maxPos, ship.posNm);
  if (ship.dir !== lastDir) { dirFlips++; lastDir = ship.dir; }
}
console.log(`环线 40 天: dir 翻转 ${dirFlips} 次（应 0）| 现金 ${(p.s.company.cash/1e6).toFixed(1)}M | 状态 ${ship.status} posNm=${Math.round(ship.posNm)}/${Math.round(ship.cumNm[ship.cumNm.length-1])} lots=${ship.manifest.length}`);
// 2) 局部回环：sha→tyo→sha→sin（枢纽回环，sha 停 2 次）
console.log('\ncreate pendulum:', p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sha','sin'] }));
const ship2 = p.s.ships[0]; // 同一艘船改派（先卸下）
p.cmd('ASSIGN_SHIP_TO_ROUTE', ship.id, { routeId: 'C2' }); // 船在航线上不可分配？需闲置——直接新实例
const p2 = new Player({ name: '回环测试', hqPortId: 'sha', fundTier: 'rich', perk: 'veteran' });
p2.cmd('UNLOCK_PORT', 'sin'); p2.cmd('UNLOCK_PORT', 'tyo');
p2.cmd('CREATE_ROUTE', undefined, { portIds: ['sha','tyo','sha','sin'] });
const sh2 = p2.s.ships[0];
p2.cmd('ASSIGN_SHIP_TO_ROUTE', sh2.id, { routeId: 'C1' });
console.log('回环 portCalls:', sh2.portCalls.map(pc=>`${pc.portId}@${Math.round(pc.distNm)}`).join(' '));
p2.run(30);
console.log(`回环 30 天: 状态 ${sh2.status} posNm=${Math.round(sh2.posNm)} dir=${sh2.dir} lots=${sh2.manifest.length} 现金 ${(p2.s.company.cash/1e6).toFixed(1)}M`);
