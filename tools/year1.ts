import { Player } from './player';
// 一年期生涯全流程：积极但理性的玩家策略
const p = new Player({ name: '周年集团', hqPortId: 'sha', fundTier: 'steady', perk: 'veteran' });
const c = p.cmd.bind(p);
const tryCmd = (label: string, r: { ok: boolean; reason?: string }) => { console.log(`${label}:`, r.ok ? 'OK' : `失败(${r.reason})`); return r.ok; };

// 开局：横滨+新加坡线，订 2 艘 feeder
tryCmd('unlock tyo', c('UNLOCK_PORT', 'tyo'));
tryCmd('unlock sin', c('UNLOCK_PORT', 'sin'));
tryCmd('C1 sha-tyo', c('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] }));
tryCmd('C2 sha-sin', c('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
tryCmd('启明星→C1', c('ASSIGN_SHIP_TO_ROUTE', p.s.ships[0].id, { routeId: 'C1' }));
tryCmd('订 feeder×2', c('ORDER_NEW_SHIP', undefined, { typeId: 'feeder' }) && c('ORDER_NEW_SHIP', undefined, { typeId: 'feeder' }));
p.print('开局');

for (let d = 0; d < 360; d += 30) {
  p.run(30);
  // 玩家行为模拟：闲置船投入到船最少的航线；船况 <60 安排维修
  for (const sh of p.s.ships) {
    if (sh.status === 'idle') {
      const routes = p.s.routes.map(r => ({ id: r.id, n: p.s.ships.filter(x => x.routeId === r.id).length }));
      routes.sort((a, b) => a.n - b.n);
      if (routes[0]) tryCmd(`${sh.name}→${routes[0].id}`, c('ASSIGN_SHIP_TO_ROUTE', sh.id, { routeId: routes[0].id }));
    }
    if (sh.condition < 60 && !sh.maintenanceScheduled) c('SCHEDULE_MAINTENANCE', sh.id);
  }
  p.print(`第 ${p.day} 天`);
  // 中期：现金 >120M 升船台+技术，解锁欧洲
  if (p.day >= 150 && p.s.company.cash > 120_000_000 && p.s.company.dockLevel === 1) {
    tryCmd('升船台', c('UPGRADE_COMPANY', undefined, { kind: 'dock' }));
    tryCmd('unlock rtm', c('UNLOCK_PORT', 'rtm'));
    tryCmd('C3 欧亚线', c('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin', 'rtm'], name: '欧亚远洋线' }));
    tryCmd('订 container', c('ORDER_NEW_SHIP', undefined, { typeId: 'container' }));
  }
}
console.log('\n最终船队:');
for (const sh of p.s.ships) console.log(`  ${sh.name} (${sh.typeId}) ${sh.status} 航线=${sh.routeId} 船况=${Math.round(sh.condition)}%`);
