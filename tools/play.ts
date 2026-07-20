/** 剧本 CLI：npx tsx tools/play.ts [scenario] */
import { Player } from './player';
import { PORT_BY_ID } from '@/data/game-data';
import { fmtMoney } from '@/simulation/calc';
import { CAREER_FUND_TIERS, PORT_UNLOCK_COST } from '@/data/game-data';

/* ================= 剧本 ================= */

/** 生涯局基础闭环：创业 → 首航线 → 首船 → 扩张 */
function careerBasic(tier = 'steady', perk = 'veteran') {
  const p = new Player({ name: '自动驾驶集团', hqPortId: 'sha', fundTier: tier, perk });
  p.print(`创业（${tier}/${perk}）`);

  // 开局：解锁新加坡、建首条航线、投入启明星轮
  console.log('unlock sin:', p.cmd('UNLOCK_PORT', 'sin'));
  console.log('create sha-sin:', p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
  const founder = p.s.ships[0];
  console.log('assign:', p.cmd('ASSIGN_SHIP_TO_ROUTE', founder.id, { routeId: 'C1' }));
  p.print('首航出发');
  p.run(15);
  p.print('首航 15 天');

  // 攒到钱就扩张：订第二艘 feeder、开香港线
  p.run(15);
  p.print('30 天');
  if (p.s.company.cash > 20_000_000) {
    console.log('order feeder:', p.cmd('ORDER_NEW_SHIP', undefined, { typeId: 'feeder', name: '副驾一号' }));
  }
  p.run(60);
  p.print('90 天');
  p.run(60);
  p.print('150 天');
  return p;
}

/** 平衡性扫描：三档资金 × 短/长航线，90 天现金流曲线 */
function balanceScan() {
  for (const tier of CAREER_FUND_TIERS) {
    for (const dest of ['tyo', 'sin'] as const) {
      const p = new Player({ name: `扫描${tier.id}`, hqPortId: 'sha', fundTier: tier.id, perk: 'veteran' });
      p.cmd('UNLOCK_PORT', dest);
      p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', dest] });
      p.cmd('ASSIGN_SHIP_TO_ROUTE', p.s.ships[0].id, { routeId: 'C1' });
      const curve: string[] = [];
      for (let d = 0; d < 90; d += 10) {
        p.run(10);
        curve.push(`d${p.day}:${fmtMoney(p.s.company.cash)}`);
      }
      const cost = PORT_UNLOCK_COST[PORT_BY_ID[dest].level];
      console.log(`tier=${tier.id} sha→${dest}(解锁${fmtMoney(cost)}) ${curve.join(' ')}`);
    }
  }
}

/** 航线编辑/删除/批量指派回归 */
function editOps() {
  const p = new Player({ name: '编辑测试', hqPortId: 'sha', fundTier: 'rich', perk: 'engineer' });
  p.cmd('UNLOCK_PORT', 'sin'); p.cmd('UNLOCK_PORT', 'tyo'); p.cmd('UNLOCK_PORT', 'rtm');
  console.log('create:', p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'sin'] }));
  p.cmd('ASSIGN_SHIP_TO_ROUTE', p.s.ships[0].id, { routeId: 'C1' });
  p.run(6);
  const before = p.s.ships[0];
  console.log(`编辑前: ${before.name} posNm=${Math.round(before.posNm)} status=${before.status}`);
  console.log('edit(加 tyo):', p.cmd('EDIT_ROUTE', 'C1', { portIds: ['sha', 'tyo', 'sin'] }));
  const after = p.s.ships[0];
  console.log(`编辑后: ${after.name} posNm=${Math.round(after.posNm)} status=${after.status} portCalls=${after.portCalls.length}`);
  console.log('edit(改名):', p.cmd('EDIT_ROUTE', 'C1', { name: '东南亚快线' }));
  p.run(20);
  p.print('编辑后 20 天');
  console.log('delete:', p.cmd('DELETE_ROUTE', 'C1'));
  console.log('删后船状态:', p.s.ships[0].status, 'at', p.s.ships[0].atPortId, '| 航线数:', p.s.routes.length);
  return p;
}

const scenarios: Record<string, () => unknown> = {
  career_basic: () => careerBasic(),
  career_tight: () => careerBasic('tight'),
  balance_scan: balanceScan,
  edit_ops: editOps,
};

const name = process.argv[2] ?? 'career_basic';
const fn = scenarios[name];
if (!fn) { console.error(`未知剧本 ${name}，可选：${Object.keys(scenarios).join(', ')}`); process.exit(1); }
fn();
