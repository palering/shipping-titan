/** 深度体验：以真实玩家节奏经营 150 天，全系统使用，输出观察记录 */
import { Player } from './player';

const p = new Player({ name: '体验航运', hqPortId: 'sha', fundTier: 'steady', perk: 'veteran' });
const obs: string[] = [];
const say = (s: string) => { obs.push(`[d${p.day}] ${s}`); };

// ---- 阶段 1：起步 ----
p.cmd('UNLOCK_PORT', 'sin');
p.cmd('UNLOCK_PORT', 'tyo');
p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo'] });
const f1 = p.s.ships[0];
p.cmd('ASSIGN_SHIP_TO_ROUTE', f1.id, { routeId: 'C1' });
p.run(10);
say(`起步 10 天：现金 ${(p.s.company.cash/1e6).toFixed(1)}M，船 ${f1.name} 装载率 ${(f1.loadFactor*100).toFixed(0)}%，状态 ${f1.status}`);

// 接第一张订单（选航线覆盖的，真实玩家行为）
const o1 = p.s.orders.find((o) => o.status === 'open' && f1.portCalls.some((c) => c.portId === o.from) && f1.portCalls.some((c) => c.portId === o.to));
if (o1) {
  const r = p.cmd('ACCEPT_ORDER', o1.id, { shipId: f1.id });
  say(`接单 ${o1.id} ${o1.from}→${o1.to} ${o1.good} ${o1.qty}：${r.ok ? '成功' : `失败 ${r.reason}`}（船当前航线 [${f1.portCalls.map(c=>c.portId).join(',')}]）`);
} else say('无可承接订单（航线不覆盖）');
p.run(10);
const cash0 = p.s.company.cash;
say(`20 天：现金 ${(cash0/1e6).toFixed(1)}M，任务进度 ${p.s.doneQuests.length}/11：${p.s.doneQuests.join(',')}`);
say(`市场订单情况：open=${p.s.orders.filter(o=>o.status==='open').length} active=${p.s.orders.filter(o=>o.status==='active').length}，已承接 ${p.s.ordersAccepted} 已交付 ${p.s.ordersDone}`);

// ---- 阶段 2：扩张（借贷+订船+人力）----
p.cmd('TAKE_LOAN', undefined, { amount: 30_000_000 });
p.cmd('ORDER_NEW_SHIP', undefined, { typeId: 'feeder', name: '体验二轮' });
const cand = p.s.candidates[0];
if (cand) {
  const r = p.cmd('HIRE_STAFF', cand.id);
  say(`招聘 ${cand.name}(${cand.specialty} L${cand.level})：${r.ok ? '成功' : r.reason}`);
}
p.run(15);
say(`35 天：现金 ${(p.s.company.cash/1e6).toFixed(1)}M，在建 ${p.s.buildQueue.length} 艘（${p.s.buildQueue.map(b=>`${b.name} 剩${Math.ceil((b.deliverAtMin-p.s.minutes)/1440)}天`).join(',')}），授信 ${(p.s.company.creditUsed/1e6).toFixed(0)}/${(p.s.company.creditLine/1e6).toFixed(0)}M`);
p.print('阶段 2');

// ---- 阶段 3：环线 + 部门 ----
p.run(40); // 等新船交付
const ships = p.s.ships;
say(`75 天：船队 ${ships.length} 艘：${ships.map(s=>`${s.name}(${s.typeId},${s.status})`).join(' ')}`);
if (ships.length >= 2) {
  p.cmd('CREATE_ROUTE', undefined, { portIds: ['sha', 'tyo', 'sin'] });
  p.cmd('ASSIGN_SHIP_TO_ROUTE', ships[1].id, { routeId: 'C2' });
  say(`环线 C2 已建并指派 ${ships[1].name}`);
}
// 组建部门（需要对口专家——财务专家做财务部）
const fin = p.s.staff.find((m) => m.specialty === 'finance') ?? p.s.staff[0];
if (fin) {
  p.cmd('ASSIGN_STAFF', fin.id, { dept: fin.specialty });
  const r = p.cmd('FOUND_DEPT', undefined, { dept: fin.specialty });
  say(`组建部门 ${fin.specialty}：${r.ok ? '成功' : r.reason}`);
}
p.cmd('SIGN_CONTRACT', undefined, { routeId: 'C1', good: 'consumer' });
p.run(25);
p.print('阶段 3');
say(`100 天：任务 ${p.s.doneQuests.length}/11 [${p.s.doneQuests.join(',')}]，订单 承接${p.s.ordersAccepted} 交付${p.s.ordersDone}`);

// ---- 阶段 4：观察世界 ----
p.run(50);
p.print('阶段 4');
const loans = p.s.company;
say(`150 天：现金 ${(loans.cash/1e6).toFixed(1)}M，利息日支出 ${p.s.lastInterest}，市场指数 ${Object.entries(p.s.marketIdx).map(([g,i])=>`${g}:${i}`).join(' ')}`);
say(`世界事件：${p.s.worldEvents.map(w=>w.title).join('；') || '无'}`);

console.log('\n========== 观察记录 ==========');
console.log(obs.join('\n'));
console.log('\n========== 事件日志（近 30 条）==========');
console.log(p.s.messages.slice(0, 30).map((m) => `d${Math.floor(m.atMin/1440)} [${m.kind}] ${m.text}`).join('\n'));
