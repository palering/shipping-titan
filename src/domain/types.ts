/**
 * 领域类型：实体、选择状态、命令、快照。
 * 模拟核心、Worker 协议、UI 与渲染层共享此文件。
 */

/** 统一选择状态（9.3） */
export type Selection =
  | { kind: 'none' }
  | { kind: 'port'; id: string }
  | { kind: 'route'; id: string }
  | { kind: 'ship'; id: string }
  | { kind: 'event'; id: string };

export type Speed = 0 | 1 | 2 | 4;

/** 玩家命令（9.2）——所有改变模拟状态的操作必须以命令进入模拟核心 */
export type CommandType =
  | 'SET_TIME_SPEED'
  | 'ORDER_NEW_SHIP'
  | 'ASSIGN_SHIP_TO_ROUTE'
  | 'CHANGE_SHIP_SPEED'
  | 'REROUTE_VOYAGE'
  | 'SCHEDULE_MAINTENANCE'
  | 'UPGRADE_SHIP'
  | 'RESOLVE_EVENT'
  | 'UNLOCK_PORT'
  | 'CREATE_ROUTE'
  | 'EDIT_ROUTE'
  | 'DELETE_ROUTE'
  | 'ASSIGN_SHIPS_TO_ROUTE'
  | 'UPGRADE_COMPANY'
  | 'HIRE_STAFF'
  | 'DISMISS_STAFF'
  | 'ASSIGN_STAFF'
  | 'FOUND_DEPT'
  | 'TAKE_LOAN'
  | 'REPAY_LOAN'
  | 'SIGN_CONTRACT'
  | 'ACCEPT_ORDER'
  | 'CANCEL_ORDER';

export interface Command {
  id: string;
  type: CommandType;
  targetId?: string;
  params?: Record<string, unknown>;
  /** 发起时的游戏时间（分钟） */
  issuedAt: number;
}

export interface CommandResult {
  commandId: string;
  ok: boolean;
  reason?: string;
}

/* ---------------- 静态数据 ---------------- */

export interface PortDef {
  id: string;
  name: string;
  x: number; y: number;      // 城市（标签/节点）坐标
  ax: number; ay: number;    // 海上锚点（航线端点）
  level: number;             // 港口等级 1-5
  efficiency: number;        // 装卸效率 0.5-1
  feeBase: number;           // 基础港口费
  hasYard: boolean;          // 是否具备修船/造船能力
  demand: string;            // 主要需求
  output: string;            // 主要输出
}

export interface WaypointDef { id: string; x: number; y: number }

export interface RouteLegDef { from: string; to: string; via: string[] }

export interface ShipTypeDef {
  id: string;
  name: string;
  shortName: string;
  capacityText: string;      // 展示用：如 "8,500 TEU"
  capacityVal: number;       // 运力数值
  unit: string;
  dwt: number;
  designSpeedKn: number;
  minSpeedKn: number;
  maxSpeedKn: number;
  price: number;
  buildDays: number;
  fuelBaseTpd: number;       // 设计航速下日均油耗（吨）
  dailyFixedCost: number;    // 日均固定成本（船员等）
  ratePerNm: number;         // 单位航程运价
  techLevel: number;         // 所需公司技术等级
  dockLevel: number;         // 所需船台等级
  maintenanceCost: number;   // 一次坞修费用
  maintenanceDays: number;
}

export type RiskKind = 'piracy' | 'storm' | 'congestion';

export interface RiskZoneDef {
  id: string; name: string; kind: RiskKind; severity: 1 | 2 | 3;
  poly: number[];            // 展平 [x0,y0,...]
}

/* ---------------- 货物与产业 ---------------- */

/** 积载方式：决定船型与货物的兼容关系 */
export type StowType = 'container' | 'bulk' | 'liquid' | 'vehicle' | 'gas';

export interface GoodDef {
  id: string;
  name: string;
  stow: StowType;
  /** 基准运价：$/容量单位/海里 */
  baseRate: number;
  unit: string;
}

/** 港口产业条目：level 0-3 表示产业规模 */
export interface IndustryEntry { good: string; level: number }

/** 产业时间线（世界发展预设）：触发时永久改变港口产需并发布新闻 */
export interface IndustryShift {
  id: string;
  atDay: number;
  portId: string;
  goodId: string;
  deltaProd?: number;
  deltaCons?: number;
  news: string;
}

/** 船上货物批次 */
export interface CargoLot {
  id: string;
  good: string;
  qty: number;               // 占用容量单位
  from: string;              // 装货港
  to: string;                // 目的港
  /** 锁定运价（$/单位/海里，装货时按市场指数等确定） */
  rate: number;
  /** 装载时的航线里程（用于结算运距） */
  loadDistNm: number;
  /** 关联的现货订单（订单货运费单独结算） */
  orderId?: string;
}

/** 持续性世界事件（有生命周期的世界动态） */
export interface WorldEvent {
  id: string;
  kind: 'oil_shock' | 'blockade' | 'demand_boom' | 'festival';
  title: string;
  body: string;
  startDay: number;
  endDay: number;
  /** 关联对象：关口 waypoint / 港口 id */
  waypointKey?: string;
  portId?: string;
  goodId?: string;
  magnitude: number;         // 强度（各 kind 自定语义）
}

/** 员工 */
export type Specialty = 'finance' | 'ops' | 'tech' | 'liaison';
export interface StaffMember {
  id: string;
  name: string;
  specialty: Specialty;
  level: number;             // 1-3
  salary: number;            // 日薪 $
  dept: Specialty | null;    // 已分配部门
}

/** 运输协议（航线级长期合同） */
export interface FreightContract {
  id: string;
  routeId: string;
  good: string;
  bonus: number;             // 运价加成（0.2 = +20%）
  untilDay: number;
}

/** 现货运输订单（市场可承接的真实业务：保证金接单、限期交付、逾期罚没） */
export interface FreightOrder {
  id: string;
  from: string;              // 装货港
  to: string;                // 目的港
  good: string;
  qty: number;
  /** 约定运费总额（交付一次性支付，含溢价） */
  fee: number;
  /** 履约保证金（接单时冻结，交付返还，逾期/取消罚没） */
  bond: number;
  createdDay: number;
  /** 接单截止（逾期无人承接则从市场撤下） */
  expireDay: number;
  /** 交付截止（游戏日） */
  deadlineDay: number;
  status: 'open' | 'active' | 'done' | 'failed' | 'cancelled';
  /** 承接船舶 */
  shipId?: string;
  /** 装船后关联的货物批次 */
  lotId?: string;
}

/* ---------------- 模拟状态实体 ---------------- */

export type ShipStatus = 'sailing' | 'port' | 'maintenance' | 'idle';

export interface PortCall {
  portId: string;
  /** 在航线里程上的位置（海里） */
  distNm: number;
}

export interface ShipState {
  id: string;
  name: string;
  typeId: string;
  routeId: string | null;
  status: ShipStatus;
  /** 当前航路点链（展平未回卷坐标） */
  path: number[];
  /** 各点累计里程（海里），与 path 对应 */
  cumNm: number[];
  /** 沿途挂靠港（按里程排序） */
  portCalls: PortCall[];
  /** 沿途运河点（扣费位置） */
  canals: { waypointKey: string; distNm: number }[];
  /** 航线变体（如 苏伊士 / 好望角） */
  variant: string;
  pathVersion: number;
  /** 当前位置：里程（海里，0..totalNm） */
  posNm: number;
  dir: 1 | -1;
  speedKn: number;
  atPortId: string | null;
  loadFactor: number;
  cargoKind: string;
  condition: number;         // 0-100
  /** 停留/维修 结束时间（游戏分钟） */
  busyUntil: number | null;
  maintenanceScheduled: boolean;
  upgradeScheduled: boolean;
  speedUpgrade: number;      // 已升级的航速加成
  delayFactor: number;       // 临时减速因子（风暴等）
  delayUntil: number | null;
  /** 本航次累计 */
  voyageRevenue: number;
  voyageFuelCost: number;
  voyageFees: number;
  voyageFuelTons: number;
  voyageStartMin: number;
  lastPortId: string | null;
  nextPortId: string | null;
  lastLegDistNm: number;
  /** 上次快照位置（用于 UI 插值校正） */
  x: number; y: number; heading: number;
  inRiskZone: string | null;
  /** 配载清单（船载货物批次） */
  manifest: CargoLot[];
  /** 订单专线状态：船临时脱离原航线执行航次任务，完成后自动恢复 */
  charter?: { orderId: string; savedRouteId: string | null } | null;
}

/**
 * 航线 = 挂港循环序列：船严格按序列单向循环行驶，末站之后回到首站。
 * 一切运行模式都是序列内容的差异：
 *   点对点往返 [A,B]、环线 [A,B,C]、折返班轮 [A,B,C,B]（ABCBA）、
 *   局部回环 [A,B,A,C]（枢纽 A 双挂）……
 * 序列中重复出现的港口每次经过均停靠；链上途经的未列名港口过而不停。
 */
export interface RouteState {
  id: string;
  name: string;
  cargoKind: string;
  chain: string[];           // 港口+航路点 键链（含末站→首站闭合段）
  chainCape?: string[];      // 好望角备选链
  portIds: string[];         // 挂港循环序列（允许重复港口表达折返/回环）
  /** 近30日实际 */
  rev30d: number; cost30d: number;
  delayed: boolean;
  /** 玩家自建航线 */
  custom?: boolean;
  /** 订单专线（临时直达航线，随订单完成自动解散；不在常规航线管理中出现） */
  charter?: { orderId: string };
}

export interface BuildOrder {
  id: string;
  typeId: string;
  orderedAtMin: number;
  deliverAtMin: number;
  price: number;
  name: string;
}

export type EventKind = 'news' | 'blocking';

export interface GameEvent {
  id: string;
  kind: EventKind;
  title: string;
  body: string;
  atMin: number;
  choices?: { id: string; label: string; hint: string }[];
  resolved: boolean;
}

export interface MessageItem {
  id: string;
  atMin: number;
  kind: 'info' | 'warn' | 'danger' | 'success';
  text: string;
}

export interface CompanyState {
  name: string;
  hqPortId: string;
  level: number;
  techLevel: number;
  dockLevel: number;
  dockSlots: number;
  reputation: number;
  cash: number;
  creditLine: number;
  creditUsed: number;
  emissionCapT: number;
  emissionUsedT: number;
}

export interface SimState {
  schemaVersion: number;
  randomSeed: number;
  rngState: number;
  minutes: number;           // 自开局累计游戏分钟
  speed: Speed;
  prevSpeed: Speed;
  paused: boolean;
  fuelIndex: number;         // 美元/吨
  canalFeeMult: number;
  company: CompanyState;
  ships: ShipState[];
  routes: RouteState[];
  buildQueue: BuildOrder[];
  events: GameEvent[];
  messages: MessageItem[];
  congestion: { portId: string; untilMin: number }[];
  cashFlow: { day: number; delta: number }[];
  routeDaily: { day: number; routeId: string; rev: number; cost: number }[];
  consequences: { atMin: number; kind: string; shipId?: string }[];
  adenMitigated: boolean;
  firedEvents: string[];
  shipCounter: number;
  pathVersion: number;
  /** 生涯模式（从 0 开始）；false = 展示/沙盒模式 */
  career: boolean;
  /** 已解锁（可挂靠）港口；沙盒模式为全部 */
  unlockedPorts: string[];
  /** 创始团队 perk id（生涯模式） */
  founderPerk: string | null;
  /** 自建航线计数 */
  routeCounter: number;
  /** 货物批次计数 */
  cargoCounter: number;
  /** 货物市场指数（goodId → 100 为基准） */
  marketIdx: Record<string, number>;
  /** 产业动态偏移（portId|goodId → 产/需 level 偏移） */
  econShift: Record<string, { prod: number; cons: number }>;
  /** 已触发的产业时间线 */
  firedShifts: string[];
  /** 进行中的世界事件（持续性） */
  worldEvents: WorldEvent[];
  /** 世界事件排程计数 */
  worldEventCounter: number;
  /** 在职员工 */
  staff: StaffMember[];
  /** 招聘池候选人 */
  candidates: StaffMember[];
  /** 候选人刷新日 */
  candidateDay: number;
  /** 已组建部门 */
  depts: Specialty[];
  /** 运输协议 */
  contracts: FreightContract[];
  /** 员工计数 */
  staffCounter: number;
  /** 当日利息支出（快照展示） */
  lastInterest: number;
  /** 现货运输订单（含已承接） */
  orders: FreightOrder[];
  /** 订单计数 */
  orderCounter: number;
  /** 已承接订单数（任务判定） */
  ordersAccepted: number;
  /** 已交付订单数（任务判定） */
  ordersDone: number;
  /** 已完成的引导任务 id（生涯模式） */
  doneQuests: string[];
}

/* ---------------- 快照（Worker → UI） ---------------- */

export interface ShipSnap {
  id: string; name: string; typeId: string; routeId: string | null;
  status: ShipStatus;
  x: number; y: number; heading: number;
  speedKn: number; loadFactor: number; cargoKind: string;
  condition: number; nextPortId: string | null; lastPortId: string | null;
  etaMin: number | null; fuelTpd: number;
  voyageRevenue: number; voyageFuelCost: number; voyageFees: number;
  maintenanceScheduled: boolean; busyUntil: number | null;
  inRiskZone: string | null; delayFactor: number; speedUpgrade: number;
  pathVersion: number;
  /** 单程进度 0-1（含方向） */
  progress: number;
  posNm: number; totalNm: number; dir: 1 | -1;
  /** 航线变体（default / cape） */
  variant: string;
  /** 配载批次（UI 展示用） */
  manifest: { good: string; qty: number; from: string; to: string; estRevenue: number }[];
  /** 已用容量 0-1 */
  capacityUsed: number;
  /** 订单专线状态（执行航次任务中） */
  charter?: { orderId: string } | null;
}

export interface RouteSnap {
  id: string; name: string; cargoKind: string;
  /** 挂港循环序列（船按此单向循环） */
  portIds: string[];
  shipIds: string[];
  avgLoad: number; avgProgress: number;
  rev30d: number; cost30d: number;
  status: 'normal' | 'attention' | 'risk';
  statusText: string;
  /** 玩家自建航线 */
  custom?: boolean;
  /** 订单专线（临时直达航线） */
  charter?: { orderId: string };
}

export interface PortSnap {
  id: string; congestion: boolean; shipsAtPort: number;
  /** 已解锁可挂靠（生涯模式） */
  unlocked: boolean;
  /** 当前产出（含动态偏移与事件） */
  produces: { good: string; level: number }[];
  /** 当前需求 */
  consumes: { good: string; level: number }[];
}

export interface Snapshot {
  minutes: number;
  day: number;
  dateStr: string;
  clockStr: string;
  speed: Speed; paused: boolean;
  fuelIndex: number;
  canalFeeMult: number;
  company: CompanyState & { netFlow7d: number; fleetCapacity: number };
  ships: ShipSnap[];
  routes: RouteSnap[];
  ports: PortSnap[];
  buildQueue: BuildOrder[];
  events: GameEvent[];
  messages: MessageItem[];
  congestion: { portId: string; untilMin: number }[];
  pathVersion: number;
  career: boolean;
  /** 进行中的世界事件 */
  worldEvents: WorldEvent[];
  /** 货物市场指数（100 基准） */
  marketIdx: { good: string; idx: number }[];
  /** 在职员工与候选人 */
  staff: StaffMember[];
  candidates: StaffMember[];
  depts: Specialty[];
  contracts: FreightContract[];
  /** 现货订单（open 可承接 / active 进行中） */
  orders: FreightOrder[];
  /** 当前引导任务（生涯模式；全部完成为 null） */
  quest: { id: string; title: string; desc: string; reward: number; hint: string; doneCount: number; totalCount: number } | null;
  /** 当日利息支出（展示） */
  dailyInterest: number;
}

/* ---------------- 存档 ---------------- */

export interface SaveFile {
  schemaVersion: number;
  gameVersion: string;
  createdAt: number;
  savedAt: number;
  randomSeed: number;
  state: SimState;
}

export interface SaveSlotMeta {
  slot: string;
  name: string;
  savedAt: number;
  day: number;
  dateStr: string;
  cash: number;
  ships: number;
}

/** 生涯模式创建设置 */
export interface CareerSetup {
  /** 集团名称 */
  name: string;
  /** 总部港 */
  hqPortId: string;
  /** 资金档 id：tight / steady / rich */
  fundTier: string;
  /** 创始团队 perk id：veteran / banker / engineer */
  perk: string;
}
