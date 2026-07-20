/** 生涯引导任务链：循序渐进的经营目标，完成后发放奖励并解锁下一项 */
export interface QuestDef {
  id: string;
  title: string;
  desc: string;
  reward: number;
  hint: string;
}

export const QUEST_DEFS: QuestDef[] = [
  {
    id: 'unlock_port', title: '开拓挂靠港', reward: 300_000,
    desc: '在「港口」面板开拓一个新的挂靠港，把网络扩展到总部之外。',
    hint: '左侧导航「港口」→ 选择港口 → 支付开拓费',
  },
  {
    id: 'create_route', title: '开通首条航线', reward: 400_000,
    desc: '创建一条连接两个港口的航线。往返班轮适合点对点，环线适合多港循环。',
    hint: '「航线」→ 创建航线 → 选模式与挂港顺序',
  },
  {
    id: 'assign_ship', title: '首船上线', reward: 300_000,
    desc: '把一艘闲置船舶指派到航线上，开始承运货物。',
    hint: '「船舶」→ 闲置船 → 选择投入航线',
  },
  {
    id: 'first_revenue', title: '第一桶金', reward: 600_000,
    desc: '完成一次货运交付，赚到第一笔运费。',
    hint: '船到港自动装卸结算；船只详情可见配载清单',
  },
  {
    id: 'accept_order', title: '承接现货订单', reward: 500_000,
    desc: '在「市场」面板承接一张现货订单。溢价可观，但要冻结保证金并限期交付。',
    hint: '「市场」→ 现货订单 → 选择兼容船舶承接',
  },
  {
    id: 'complete_order', title: '如期交付', reward: 800_000,
    desc: '在截止日期前把订单货送达目的港，证明自己值得信赖。',
    hint: '关注订单剩余天数；让船尽快靠泊目的港',
  },
  {
    id: 'order_ship', title: '扩充船队', reward: 1_000_000,
    desc: '订造一艘新船。不同船型对应不同货类与航线经济。',
    hint: '「造船」→ 订造新船（注意船台与技术等级）',
  },
  {
    id: 'hire_staff', title: '招贤纳士', reward: 500_000,
    desc: '招聘一名员工。不同专长对应金融、运营、技术、地区关系加成。',
    hint: '「人力」→ 候选人 → 签约',
  },
  {
    id: 'found_dept', title: '组建部门', reward: 1_200_000,
    desc: '组建第一个职能部门，获得全局经营加成。',
    hint: '「人力」→ 部门 → 组建（需对口专家）',
  },
  {
    id: 'advanced_route', title: '网络规划师', reward: 1_500_000,
    desc: '设计一条高级航线：三港以上的循环网络，或用重复挂港排出折返/回环序列（如 ABCBA）。',
    hint: '创建航线：挂港 3 站以上，或用「镜像返程」排出折返序列',
  },
  {
    id: 'scale_up', title: '初具规模', reward: 2_500_000,
    desc: '同时运营 3 条航线、拥有 4 艘船舶，成为区域性航运集团。',
    hint: '航线 ≥ 3 且船舶 ≥ 4',
  },
];
