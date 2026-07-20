/**
 * 货物、港口产业与世界发展时间线。
 * 产需结构基于现实经济地理：制造业东移、资源南移、能源中东。
 */
import type { GoodDef, IndustryEntry, IndustryShift, StowType } from '@/domain/types';

/* ---------------- 货物 ---------------- */
/** baseRate：$/单位/海里（按"主力船型跑代表航线、正常装载下日净利健康"标定） */
export const GOODS: GoodDef[] = [
  { id: 'electronics', name: '电子产品', stow: 'container', baseRate: 0.045, unit: 'TEU' },
  { id: 'consumer',    name: '日用消费品', stow: 'container', baseRate: 0.035, unit: 'TEU' },
  { id: 'machinery',   name: '机械设备', stow: 'container', baseRate: 0.040, unit: 'TEU' },
  { id: 'coffee',      name: '咖啡与农产品', stow: 'container', baseRate: 0.028, unit: 'TEU' },
  { id: 'vehicles',    name: '汽车整车', stow: 'vehicle', baseRate: 0.032, unit: 'CEU' },
  { id: 'crude',       name: '原油',     stow: 'liquid',  baseRate: 0.0022, unit: '吨' },
  { id: 'refined',     name: '成品油',   stow: 'liquid',  baseRate: 0.0028, unit: '吨' },
  { id: 'ore',         name: '金属矿石', stow: 'bulk',    baseRate: 0.0040, unit: '吨' },
  { id: 'grain',       name: '粮食大豆', stow: 'bulk',    baseRate: 0.0036, unit: '吨' },
  { id: 'lng',         name: '液化天然气', stow: 'gas',   baseRate: 0.0020, unit: 'm³' },
];
export const GOOD_BY_ID: Record<string, GoodDef> = Object.fromEntries(GOODS.map((g) => [g.id, g]));

/**
 * 船型运价系数：支线/滚装船单位运价显著高于干线大船
 * （贴近现实：支线快航与特种运输溢价；大船靠单位成本优势获利）。
 */
export const SHIP_RATE_MULT: Record<string, number> = {
  feeder: 3.5, roro: 3.0, lng: 1.2,
  container: 1.0, bulk: 1.0, tanker: 1.0,
};

/** 产业水平 → 可装载比例（1 级产业也能装近半船，3 级满载） */
export const LOAD_BY_LVL: Record<number, number> = { 0: 0, 1: 0.45, 2: 0.7, 3: 0.95, 4: 1.0, 5: 1.0 };

/** 现货订单标定：积载类型 → 订单货量区间 / 定价基准运价系数（对标该货类主力船型） */
export const ORDER_QTY_RANGE: Record<StowType, [number, number]> = {
  container: [200, 2600],
  vehicle: [300, 4000],
  bulk: [4000, 50000],
  liquid: [8000, 120000],
  gas: [10000, 120000],
};
export const ORDER_RATE_MULT: Record<StowType, number> = {
  container: 3.5, vehicle: 3.0, bulk: 1.0, liquid: 1.0, gas: 1.2,
};

/** 船型积载兼容：stow 类型 → 可装货物 */
export const STOW_COMPAT: Record<string, StowType[]> = {
  feeder: ['container'],
  container: ['container'],
  roro: ['vehicle', 'container'],
  bulk: ['bulk'],
  tanker: ['liquid'],
  lng: ['gas'],
};

/* ---------------- 港口产业（产需 level 0-3） ---------------- */
export const PORT_ECONOMY: Record<string, { produces: IndustryEntry[]; consumes: IndustryEntry[] }> = {
  sha: { produces: [{ good: 'electronics', level: 3 }, { good: 'consumer', level: 3 }, { good: 'machinery', level: 2 }],
         consumes: [{ good: 'crude', level: 2 }, { good: 'ore', level: 3 }, { good: 'lng', level: 2 }, { good: 'grain', level: 2 }, { good: 'electronics', level: 2 }, { good: 'machinery', level: 1 }] },
  tyo: { produces: [{ good: 'vehicles', level: 3 }, { good: 'machinery', level: 3 }, { good: 'electronics', level: 2 }],
         consumes: [{ good: 'crude', level: 2 }, { good: 'lng', level: 3 }, { good: 'ore', level: 2 }, { good: 'grain', level: 2 }, { good: 'consumer', level: 2 }, { good: 'electronics', level: 1 }] },
  sin: { produces: [{ good: 'refined', level: 3 }, { good: 'electronics', level: 1 }, { good: 'consumer', level: 1 }],
         consumes: [{ good: 'crude', level: 3 }, { good: 'consumer', level: 1 }, { good: 'electronics', level: 1 }, { good: 'coffee', level: 1 }, { good: 'machinery', level: 1 }] },
  rtm: { produces: [{ good: 'machinery', level: 2 }, { good: 'refined', level: 2 }, { good: 'vehicles', level: 2 }],
         consumes: [{ good: 'crude', level: 3 }, { good: 'ore', level: 2 }, { good: 'grain', level: 3 }, { good: 'consumer', level: 2 }, { good: 'electronics', level: 2 }, { good: 'coffee', level: 2 }, { good: 'machinery', level: 1 }] },
  ham: { produces: [{ good: 'vehicles', level: 3 }, { good: 'machinery', level: 3 }],
         consumes: [{ good: 'electronics', level: 2 }, { good: 'consumer', level: 2 }, { good: 'grain', level: 1 }, { good: 'coffee', level: 2 }] },
  lax: { produces: [{ good: 'grain', level: 2 }],
         consumes: [{ good: 'electronics', level: 3 }, { good: 'consumer', level: 3 }, { good: 'vehicles', level: 2 }, { good: 'machinery', level: 1 }] },
  nyc: { produces: [{ good: 'machinery', level: 1 }],
         consumes: [{ good: 'consumer', level: 3 }, { good: 'electronics', level: 2 }, { good: 'vehicles', level: 2 }, { good: 'coffee', level: 3 }, { good: 'refined', level: 1 }] },
  san: { produces: [{ good: 'grain', level: 3 }, { good: 'ore', level: 2 }, { good: 'coffee', level: 3 }],
         consumes: [{ good: 'machinery', level: 2 }, { good: 'consumer', level: 1 }, { good: 'refined', level: 1 }, { good: 'electronics', level: 1 }] },
  dur: { produces: [{ good: 'ore', level: 3 }, { good: 'coffee', level: 1 }],
         consumes: [{ good: 'machinery', level: 2 }, { good: 'consumer', level: 2 }, { good: 'refined', level: 1 }, { good: 'electronics', level: 1 }] },
  bom: { produces: [{ good: 'consumer', level: 2 }, { good: 'machinery', level: 1 }],
         consumes: [{ good: 'crude', level: 2 }, { good: 'electronics', level: 1 }, { good: 'machinery', level: 2 }] },
  syd: { produces: [{ good: 'ore', level: 2 }, { good: 'grain', level: 2 }],
         consumes: [{ good: 'consumer', level: 2 }, { good: 'machinery', level: 1 }, { good: 'refined', level: 2 }, { good: 'vehicles', level: 1 }, { good: 'electronics', level: 1 }] },
  jeb: { produces: [{ good: 'crude', level: 3 }, { good: 'lng', level: 2 }],
         consumes: [{ good: 'machinery', level: 1 }, { good: 'consumer', level: 1 }, { good: 'vehicles', level: 1 }, { good: 'electronics', level: 1 }] },
  col: { produces: [{ good: 'coffee', level: 3 }, { good: 'consumer', level: 1 }],
         consumes: [{ good: 'machinery', level: 1 }, { good: 'refined', level: 1 }, { good: 'electronics', level: 1 }] },
  sue: { produces: [{ good: 'refined', level: 1 }],
         consumes: [] },
};

/* ---------------- 世界发展时间线（预设产业变迁） ---------------- */
export const INDUSTRY_TIMELINE: IndustryShift[] = [
  { id: 'sha_chip', atDay: 35, portId: 'sha', goodId: 'electronics', deltaProd: 1,
    news: '浦东集成电路产业园四期投产，上海电子产品出口能力跃升' },
  { id: 'san_grain', atDay: 55, portId: 'san', goodId: 'grain', deltaProd: 1,
    news: '巴西大豆创纪录丰收，桑托斯港粮食码头昼夜运转' },
  { id: 'jeb_cut', atDay: 80, portId: 'jeb', goodId: 'crude', deltaProd: -1,
    news: '海湾产油国达成减产协议，杰贝阿里原油装船量下降' },
  { id: 'bom_mfg', atDay: 110, portId: 'bom', goodId: 'consumer', deltaProd: 1,
    news: '「印度制造」计划见效，孟买消费品出口集群成型' },
  { id: 'syd_ore', atDay: 140, portId: 'syd', goodId: 'ore', deltaProd: 1,
    news: '西澳新铁矿投产，悉尼矿石出口增量' },
  { id: 'ham_ev', atDay: 170, portId: 'ham', goodId: 'vehicles', deltaProd: 1,
    news: '汉堡电动汽车出口中心启用，整车滚装业务放量' },
  { id: 'lax_grain', atDay: 210, portId: 'lax', goodId: 'grain', deltaProd: 1,
    news: '北美粮食丰收，洛杉矶农产品出口走廊扩容' },
  { id: 'rtm_crude', atDay: 240, portId: 'rtm', goodId: 'crude', deltaCons: -1,
    news: '鹿特丹炼厂绿色转型启动，原油进口需求下降' },
  { id: 'rtm_refined', atDay: 248, portId: 'rtm', goodId: 'refined', deltaProd: 1,
    news: '鹿特丹清洁燃料装置投产，成品油出口能力上升' },
  { id: 'sin_chip', atDay: 280, portId: 'sin', goodId: 'electronics', deltaProd: 1,
    news: '新加坡半导体封测基地扩产，电子产品转口增量' },
  { id: 'col_coffee', atDay: 320, portId: 'col', goodId: 'coffee', deltaProd: 1,
    news: '巴拿马精品咖啡声名鹊起，出口量价齐升' },
  { id: 'tyo_ev', atDay: 365, portId: 'tyo', goodId: 'vehicles', deltaProd: -1,
    news: '横滨车企加速海外建厂，本土整车出口分流' },
];

/* ---------------- 世界事件模板（持续性动态） ---------------- */
export interface WorldEventTpl {
  kind: 'oil_shock' | 'blockade' | 'demand_boom' | 'festival';
  title: string;
  body: string;
  durationDays: [number, number];
  magnitude: number;
  /** 目标选择：关口 / 港口+货物 */
  target: 'strait' | 'portgood' | 'none';
}
export const WORLD_EVENT_TEMPLATES: WorldEventTpl[] = [
  { kind: 'oil_shock', title: '地缘冲突推高油价', body: '主要产油区局势紧张，国际油价短期暴涨，船用燃油成本大幅上升。', durationDays: [12, 20], magnitude: 1.45, target: 'none' },
  { kind: 'blockade', title: '海峡通行受限', body: '地区局势紧张，海峡通行受到限制，船舶需排队等候通过，通行费飙升。', durationDays: [8, 14], magnitude: 5, target: 'strait' },
  { kind: 'demand_boom', title: '地区需求激增', body: '目的地市场消费旺盛，进口商加价抢舱，该方向货物运价上浮。', durationDays: [20, 30], magnitude: 0.5, target: 'portgood' },
  { kind: 'festival', title: '国际盛会物资潮', body: '大型国际赛事与展会筹备启动，主办地物资进口需求集中爆发。', durationDays: [25, 35], magnitude: 0.65, target: 'portgood' },
];

/** 可被封锁的咽喉关口 */
export const BLOCKABLE_STRAITS = ['mlcW', 'ho2', 'bam', 'gib', 'dow'];

/** 员工姓名池 */
export const STAFF_NAMES = [
  '沈远洋', '顾海峰', '林晓港', '苏定波', '周启帆', '韩听澜', '高既明', '叶知航',
  '秦朗', '杜若飞', '何静深', '马征舷', '罗一苇', '梁栖梧', '宋既白', '唐见山',
  '陆乘风', '江晚舟', '程万里', '许云帆',
];
export const SPECIALTY_INFO: Record<string, { name: string; desc: string }> = {
  finance: { name: '金融专家', desc: '融资谈判与资本运作' },
  ops: { name: '运营专家', desc: '航线调度与港口协同' },
  tech: { name: '技术专家', desc: '船舶工程与效率改进' },
  liaison: { name: '外联专家', desc: '港口关系与风险斡旋' },
};

/** 部门定义（发展树节点） */
export interface DeptDef {
  id: 'finance' | 'ops' | 'tech' | 'liaison';
  name: string;
  foundCost: number;
  requires: string;   // 组建条件描述
  effectDesc: string;
}
export const DEPT_DEFS: DeptDef[] = [
  { id: 'finance', name: '财务部', foundCost: 20_000_000, requires: '至少 1 名金融专家', effectDesc: '贷款利率 -30% · 授信额度 +$50M' },
  { id: 'ops', name: '运营部', foundCost: 15_000_000, requires: '至少 1 名运营专家', effectDesc: '装载效率提升 · 港口费 -10%' },
  { id: 'tech', name: '技术部', foundCost: 25_000_000, requires: '至少 1 名技术专家', effectDesc: '船况衰减 -25% · 航速改造上限 +1' },
  { id: 'liaison', name: '外联部', foundCost: 12_000_000, requires: '至少 1 名外联专家', effectDesc: '港口开拓费 -25% · 突发事件损失减半' },
];
