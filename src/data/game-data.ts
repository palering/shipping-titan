/**
 * 游戏静态数据：港口属性、船型、航线元数据与初始状态构建。
 * 地理坐标来自 game-geo.json（Natural Earth 110m 简化处理）。
 */
import type { PortDef, RouteLegDef, ShipTypeDef, RiskZoneDef } from '@/domain/types';
import geoJson from './game-geo.json';
import portLinksJson from './port-links.json';

export const GAME_VERSION = '0.2.0';
export const SCHEMA_VERSION = 8;
/** 游戏起始时间：2026-01-05 08:00 */
export const EPOCH_MS = Date.UTC(2026, 0, 5, 8, 0, 0);

interface GeoData {
  ports: { id: string; name: string; x: number; y: number; ax: number; ay: number; level: number }[];
  waypoints: { id: string; x: number; y: number }[];
  routes: Record<string, RouteLegDef[]>;
  capeAlt: RouteLegDef[];
  riskZones: RiskZoneDef[];
}
const geo = geoJson as unknown as GeoData;

/* ---------------- 港口业务属性 ---------------- */
const PORT_META: Record<string, { efficiency: number; feeBase: number; hasYard: boolean; demand: string; output: string }> = {
  sha: { efficiency: 0.95, feeBase: 68000, hasYard: true,  demand: '机电设备、原材料', output: '电子产品、消费品' },
  sin: { efficiency: 0.96, feeBase: 72000, hasYard: true,  demand: '转运集装箱、燃油', output: '转运货物、化工品' },
  rtm: { efficiency: 0.92, feeBase: 81000, hasYard: true,  demand: '集装箱、原油',       output: '机械设备、化工品' },
  ham: { efficiency: 0.88, feeBase: 64000, hasYard: false, demand: '集装箱、杂货',       output: '汽车、机械' },
  lax: { efficiency: 0.80, feeBase: 76000, hasYard: false, demand: '消费品、电子产品',   output: '农产品、废料' },
  nyc: { efficiency: 0.82, feeBase: 79000, hasYard: false, demand: '集装箱、汽车',       output: '废纸、化工品' },
  san: { efficiency: 0.70, feeBase: 52000, hasYard: false, demand: '机械设备',           output: '大豆、咖啡、矿石' },
  dur: { efficiency: 0.68, feeBase: 46000, hasYard: false, demand: '集装箱、燃油',       output: '矿产、农产品' },
  bom: { efficiency: 0.74, feeBase: 50000, hasYard: false, demand: '原油、机械',         output: '纺织品、药品' },
  tyo: { efficiency: 0.93, feeBase: 70000, hasYard: false, demand: '原材料、食品',       output: '汽车、精密仪器' },
  syd: { efficiency: 0.84, feeBase: 58000, hasYard: false, demand: '集装箱、车辆',       output: '羊毛、矿产、葡萄酒' },
  jeb: { efficiency: 0.90, feeBase: 62000, hasYard: false, demand: '建材、消费品',       output: '原油、石化产品' },
  col: { efficiency: 0.72, feeBase: 48000, hasYard: false, demand: '转运集装箱',         output: '咖啡、香蕉' },
  sue: { efficiency: 0.86, feeBase: 44000, hasYard: false, demand: '转运服务、燃油',     output: '运河通行服务' },
};

export const PORTS: PortDef[] = geo.ports.map((p) => ({
  ...p,
  ...(PORT_META[p.id] ?? { efficiency: 0.75, feeBase: 50000, hasYard: false, demand: '—', output: '—' }),
}));
export const PORT_BY_ID: Record<string, PortDef> = Object.fromEntries(PORTS.map((p) => [p.id, p]));

export const WAYPOINTS: Record<string, { x: number; y: number }> =
  Object.fromEntries(geo.waypoints.map((w) => [w.id, { x: w.x, y: w.y }]));

export const RISK_ZONES: RiskZoneDef[] = geo.riskZones;

/* ---------------- 航线元数据 ---------------- */
export interface RouteMeta {
  id: string; name: string; cargoKind: string;
  legs: RouteLegDef[]; capeLegs?: RouteLegDef[];
  portIds: string[];
}

function portIdsOf(legs: RouteLegDef[]): string[] {
  const ids = [legs[0].from];
  for (const l of legs) ids.push(l.to);
  return ids;
}

export const ROUTE_METAS: RouteMeta[] = [
  { id: 'R1', name: '亚欧快线',   cargoKind: '集装箱 · 电子与消费品', legs: geo.routes.R1, capeLegs: geo.capeAlt, portIds: portIdsOf(geo.routes.R1) },
  { id: 'R2', name: '跨太平洋线', cargoKind: '集装箱 · 跨境电商',     legs: geo.routes.R2, portIds: portIdsOf(geo.routes.R2) },
  { id: 'R3', name: '北大西洋线', cargoKind: '汽车 · 整车',           legs: geo.routes.R3, portIds: portIdsOf(geo.routes.R3) },
  { id: 'R4', name: '南美东岸线', cargoKind: '散货 · 大豆与矿石',     legs: geo.routes.R4, portIds: portIdsOf(geo.routes.R4) },
  { id: 'R5', name: '印度洋南非线', cargoKind: '杂货 · 机械设备',     legs: geo.routes.R5, portIds: portIdsOf(geo.routes.R5) },
  { id: 'R6', name: '中东原油线', cargoKind: '原油',                 legs: geo.routes.R6, portIds: portIdsOf(geo.routes.R6) },
  { id: 'R7', name: '澳新线',     cargoKind: '集装箱 · 综合货',       legs: geo.routes.R7, portIds: portIdsOf(geo.routes.R7) },
  { id: 'R8', name: '美洲巴拿马线', cargoKind: '集装箱 · 农产品',     legs: geo.routes.R8, portIds: portIdsOf(geo.routes.R8) },
];

/**
 * 关口通行费：via 中的关键点 → 通行费。
 * kind = canal（运河，受运河费率倍率影响）/ strait（海峡关口，费率固定）。
 */
export const TOLL_FEES: Record<string, { name: string; fee: number; kind: 'canal' | 'strait' }> = {
  canS: { name: '苏伊士运河', fee: 460000, kind: 'canal' },
  canP: { name: '巴拿马运河', fee: 380000, kind: 'canal' },
  gib: { name: '直布罗陀海峡', fee: 62000, kind: 'strait' },
  mlcW: { name: '马六甲海峡', fee: 54000, kind: 'strait' },
  ho2: { name: '霍尔木兹海峡', fee: 47000, kind: 'strait' },
  bam: { name: '曼德海峡', fee: 42000, kind: 'strait' },
  dow: { name: '多佛尔海峡', fee: 26000, kind: 'strait' },
};
/** 兼容旧名（运河子集） */
export const CANAL_FEES: Record<string, { name: string; fee: number }> = Object.fromEntries(
  Object.entries(TOLL_FEES).filter(([, v]) => v.kind === 'canal').map(([k, v]) => [k, v]),
);

/* ---------------- 船型 ---------------- */
export const SHIP_TYPES: ShipTypeDef[] = [
  { id: 'feeder',    name: '支线集装箱船',   shortName: '支线船',   capacityText: '1,100 TEU',   capacityVal: 1100,   unit: 'TEU', dwt: 14000,  designSpeedKn: 16,   minSpeedKn: 10, maxSpeedKn: 19, price: 12_000_000,  buildDays: 40, fuelBaseTpd: 14,  dailyFixedCost: 3600,  ratePerNm: 180, techLevel: 1, dockLevel: 1, maintenanceCost: 900_000,  maintenanceDays: 5 },
  { id: 'container', name: '巴拿马型集装箱船', shortName: '集装箱船', capacityText: '8,500 TEU',  capacityVal: 8500,   unit: 'TEU', dwt: 101000, designSpeedKn: 20,   minSpeedKn: 12, maxSpeedKn: 23, price: 95_000_000,  buildDays: 100, fuelBaseTpd: 96,  dailyFixedCost: 14800, ratePerNm: 380, techLevel: 1, dockLevel: 2, maintenanceCost: 4_600_000,  maintenanceDays: 14 },
  { id: 'bulk',      name: '卡姆萨型散货船',  shortName: '散货船',   capacityText: '82,000 DWT', capacityVal: 82000,  unit: 'DWT', dwt: 82000,  designSpeedKn: 14.5, minSpeedKn: 10, maxSpeedKn: 17, price: 38_000_000,  buildDays: 85, fuelBaseTpd: 52,  dailyFixedCost: 11000, ratePerNm: 185, techLevel: 1, dockLevel: 2, maintenanceCost: 2_800_000,  maintenanceDays: 12 },
  { id: 'tanker',    name: '超大型油轮 VLCC', shortName: '油轮',     capacityText: '320,000 DWT',capacityVal: 320000, unit: 'DWT', dwt: 320000, designSpeedKn: 15.5, minSpeedKn: 11, maxSpeedKn: 18, price: 108_000_000, buildDays: 110, fuelBaseTpd: 92,  dailyFixedCost: 16500, ratePerNm: 340, techLevel: 1, dockLevel: 2, maintenanceCost: 6_200_000,  maintenanceDays: 16 },
  { id: 'roro',      name: '汽车滚装船',     shortName: '滚装船',   capacityText: '5,500 CEU',   capacityVal: 5500,   unit: 'CEU', dwt: 21200,  designSpeedKn: 18,   minSpeedKn: 12, maxSpeedKn: 21, price: 72_000_000,  buildDays: 75, fuelBaseTpd: 60,  dailyFixedCost: 12600, ratePerNm: 240, techLevel: 1, dockLevel: 2, maintenanceCost: 3_400_000,  maintenanceDays: 11 },
  { id: 'lng',       name: 'LNG 运输船',     shortName: 'LNG 船',   capacityText: '174,000 m³',  capacityVal: 174000, unit: 'm³',  dwt: 97500,  designSpeedKn: 19.5, minSpeedKn: 13, maxSpeedKn: 22, price: 215_000_000, buildDays: 130, fuelBaseTpd: 80,  dailyFixedCost: 19800, ratePerNm: 480, techLevel: 2, dockLevel: 3, maintenanceCost: 9_800_000,  maintenanceDays: 20 },
];
export const SHIP_TYPE_BY_ID: Record<string, ShipTypeDef> = Object.fromEntries(SHIP_TYPES.map((t) => [t.id, t]));

/* ---------------- 初始船队 ---------------- */
export const INITIAL_SHIPS: { name: string; typeId: string; routeId: string; progress: number }[] = [
  { name: '海星轮', typeId: 'container', routeId: 'R1', progress: 0.18 },
  { name: '海云轮', typeId: 'container', routeId: 'R1', progress: 0.62 },
  { name: '海骏轮', typeId: 'container', routeId: 'R2', progress: 0.40 },
  { name: '海丰轮', typeId: 'roro',      routeId: 'R3', progress: 0.55 },
  { name: '海岳轮', typeId: 'bulk',      routeId: 'R4', progress: 0.30 },
  { name: '海鸥轮', typeId: 'feeder',    routeId: 'R5', progress: 0.70 },
  { name: '海澜轮', typeId: 'tanker',    routeId: 'R6', progress: 0.45 },
];

export const INITIAL_BUILD_QUEUE: { typeId: string; name: string; remainingDays: number }[] = [
  { typeId: 'feeder', name: '海曦轮', remainingDays: 32 },
];

export const INITIAL_COMPANY = {
  name: '远澜海运集团',
  hqPortId: 'sha',
  cash: 260_000_000,
  creditLine: 150_000_000,
  creditUsed: 0,
  level: 1,
  techLevel: 1,
  dockLevel: 2,
  dockSlots: 2,
  reputation: 62,
  emissionCapT: 400_000,
  emissionUsedT: 0,
};

export const COMPANY_LEVELS = ['', 'Ⅰ · 区域承运人', 'Ⅱ · 远洋承运人', 'Ⅲ · 全球航运集团'];

export const START_FUEL_INDEX = 648;      // 美元/吨
export const EMISSION_FACTOR = 3.15;      // 吨CO2 / 吨燃油

/** 航速选项（节） */
export function speedOptionsFor(typeId: string): number[] {
  const t = SHIP_TYPE_BY_ID[typeId];
  const out: number[] = [];
  for (let v = t.minSpeedKn; v <= t.maxSpeedKn; v += 1) out.push(v);
  return out;
}

/* ---------------- 生涯模式 ---------------- */
export interface FundTier { id: string; name: string; cash: number; creditLine: number; desc: string }
export const CAREER_FUND_TIERS: FundTier[] = [
  { id: 'tight', name: '拮据起步', cash: 90_000_000, creditLine: 60_000_000, desc: '$90M 现金 · $60M 授信 —— 每一分钱都要精打细算' },
  { id: 'steady', name: '稳健起步', cash: 160_000_000, creditLine: 100_000_000, desc: '$160M 现金 · $100M 授信 —— 可订造中型船，从容扩张' },
  { id: 'rich', name: '雄厚资本', cash: 280_000_000, creditLine: 180_000_000, desc: '$280M 现金 · $180M 授信 —— 开局即可布局远洋干线' },
];
export interface FounderPerk { id: string; name: string; desc: string }
export const CAREER_PERKS: FounderPerk[] = [
  { id: 'veteran', name: '航运老手', desc: '创始团队深耕远洋航运：初始声誉 +10，更快赢得合同' },
  { id: 'banker', name: '财务专家', desc: '银行关系深厚：授信额度 +$80M' },
  { id: 'engineer', name: '技术总监', desc: '造船技术前置：技术等级 Ⅱ，可订造 LNG 运输船' },
];
/** 港口开拓（解锁挂靠权）费用：按港口等级 */
export const PORT_UNLOCK_COST: Record<number, number> = { 1: 3_000_000, 2: 4_000_000, 3: 6_000_000, 4: 10_000_000, 5: 16_000_000 };
/** 创建航线行政费用 */
export const ROUTE_CREATE_FEE = 2_000_000;
/** 编辑航线（变更挂靠港）行政费用；仅改名免费 */
export const ROUTE_EDIT_FEE = 1_000_000;
/** 公司升级成本：技术等级（解锁船型） */
export const TECH_UPGRADE_COST: Record<number, number> = { 2: 60_000_000, 3: 140_000_000 };
/** 船台升级成本（提升船台等级 +1 并增加 1 个船台位） */
export const DOCK_UPGRADE_COST: Record<number, number> = { 2: 45_000_000, 3: 95_000_000 };
export const MAX_TECH_LEVEL = 3;
export const MAX_DOCK_LEVEL = 3;

/** 港口两两航路表（Python 离线生成：航路点图最短路，全部经海路验证） */
const PORT_LINKS: Record<string, { via: string[]; distNm: number }> = portLinksJson as unknown as Record<string, { via: string[]; distNm: number }>;
/** 查询两港间航路：via 键序列与海里数；无路径返回 null */
export function portLink(from: string, to: string): { via: string[]; distNm: number } | null {
  return PORT_LINKS[`${from}>${to}`] ?? null;
}
