/** 事件模板：少量可复现事件（首期简化实现） */
export interface EventTemplate {
  id: string;
  atDay: number;          // 触发游戏日
  kind: 'news' | 'blocking';
  title: string;
  body: string;
  choices?: { id: string; label: string; hint: string }[];
}

export const EVENT_TEMPLATES: EventTemplate[] = [
  {
    id: 'fuel_rally', atDay: 3, kind: 'news',
    title: '船用燃油价格上行',
    body: '受主要产油国减产影响，船用燃油价格指数上涨 7%。运营成本将随之上升，建议关注油耗与航速策略。',
  },
  {
    id: 'typhoon_scs', atDay: 6, kind: 'news',
    title: '台风「海棠」逼近南海',
    body: '气象部门发布台风预警：未来 48 小时南海海域将出现恶劣天气，途经船舶航速下降并可能延误。',
  },
  {
    id: 'suez_fee', atDay: 10, kind: 'news',
    title: '苏伊士运河通行费上调',
    body: '苏伊士运河管理局宣布通行费上调 8%，即日生效。亚欧航线成本将小幅上升。',
  },
  {
    id: 'aden_piracy', atDay: 14, kind: 'blocking',
    title: '亚丁湾海盗活动警报',
    body: '多国护航力量通报：亚丁湾海域海盗活动显著增加，欧亚航线船舶面临安全威胁。请决定集团应对策略。',
    choices: [
      { id: 'convoy', label: '加入护航编队', hint: '支付 $280K 护航费，风险区恢复正常通行，声誉 +4' },
      { id: 'cape', label: '欧亚船舶改道好望角', hint: '亚欧快线全部船舶改道，航程增加约 30%，免运河费' },
      { id: 'continue', label: '维持原航线', hint: '不增加成本，但船舶可能遇袭受损，声誉 -8' },
    ],
  },
  {
    id: 'labor_talks', atDay: 22, kind: 'news',
    title: '鹿特丹港劳资谈判僵局',
    body: '鹿特丹港工会与资方谈判陷入僵局，港口作业效率下降，挂靠船舶停时延长。',
  },
  {
    id: 'green_incentive', atDay: 30, kind: 'news',
    title: '绿色航运激励政策出台',
    body: '多国联合推出低排放航运激励计划，集团排放合规表现良好，获得碳配额奖励。',
  },
];
