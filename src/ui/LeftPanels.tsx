/** 左侧情境面板：地图总览、船队、航线、合同、市场、造船与维修、财务、集团设置 */
import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Wrench, Download, Upload, Trash2 } from 'lucide-react';
import { useUiStore } from './store';
import { PanelHeader } from './LeftNav';
import { runtime } from './runtime';
import { SHIP_TYPES, PORT_BY_ID, SHIP_TYPE_BY_ID, COMPANY_LEVELS, ROUTE_CREATE_FEE, TECH_UPGRADE_COST, DOCK_UPGRADE_COST, MAX_TECH_LEVEL, MAX_DOCK_LEVEL, TOLL_FEES } from '@/data/game-data';
import { GOOD_BY_ID, SPECIALTY_INFO, DEPT_DEFS, STOW_COMPAT } from '@/data/goods';
import { fmtMoney, fmtSignedMoney } from '@/simulation/calc';
import { ShipIcon } from './ShipIcon';
import { parseSaveText, exportSaveFile } from '@/simulation/save';
import { RouteEditor } from './RouteEditor';
import type { ShipSnap } from '@/domain/types';

/* ---------------- 地图总览 ---------------- */
export function MapPanel() {
  const layers = useUiStore((s) => s.layers);
  const toggleLayer = useUiStore((s) => s.toggleLayer);
  const lowFx = useUiStore((s) => s.lowFx);
  const setLowFx = useUiStore((s) => s.setLowFx);
  const fps = useUiStore((s) => s.fps);
  const adapter = useUiStore((s) => s.adapterInfo);
  const items: { k: keyof typeof layers; label: string }[] = [
    { k: 'routes', label: '航线' }, { k: 'ports', label: '港口' }, { k: 'ships', label: '船舶' }, { k: 'risk', label: '风险区域' }, { k: 'labels', label: '地图标注' },
  ];
  return (
    <>
      <PanelHeader title="地图总览" />
      <div className="scroll-thin" style={{ padding: 14, overflowY: 'auto' }}>
        <QuestCard />
        <div className="label-dim" style={{ marginBottom: 8 }}>图层控制</div>
        {items.map((it) => (
          <label key={it.k} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', cursor: 'pointer', fontSize: 13 }}>
            <input type="checkbox" checked={layers[it.k]} onChange={() => toggleLayer(it.k)} style={{ accentColor: 'var(--accent)', width: 15, height: 15 }} />
            {it.label}
          </label>
        ))}
        <div style={{ height: 1, background: 'var(--panel-border-soft)', margin: '10px 0' }} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={() => runtime.renderer.camera.resetView()}><RotateCcw size={13} /> 复位视角</button>
        </div>
        <div style={{ height: 1, background: 'var(--panel-border-soft)', margin: '12px 0' }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 13 }}>
          <input type="checkbox" checked={lowFx} onChange={(e) => setLowFx(e.target.checked)} style={{ accentColor: 'var(--accent)', width: 15, height: 15 }} />
          低特效模式（关闭毛玻璃 / 降低渲染负载）
        </label>
        <div className="label-dim" style={{ marginTop: 12, lineHeight: 1.7 }}>
          渲染后端：WebGPU<br />适配器：{adapter || '—'}<br />帧率：{fps} FPS
        </div>
      </div>
    </>
  );
}

/* ---------------- 生涯引导任务卡 ---------------- */
function QuestCard() {
  const quest = useUiStore((s) => s.snapshot?.quest);
  if (!quest) return null;
  return (
    <div className="glass-lighter" style={{ padding: 12, marginBottom: 12, borderLeft: '3px solid var(--select)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="label-dim">当前目标（{quest.doneCount + 1}/{quest.totalCount}）</span>
        <span className="num" style={{ fontSize: 11.5, color: 'var(--ok)' }}>奖 {fmtMoney(quest.reward)}</span>
      </div>
      <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 3 }}>{quest.title}</div>
      <div className="label-dim" style={{ fontSize: 11.5, lineHeight: 1.55, marginTop: 3 }}>{quest.desc}</div>
      <div style={{ fontSize: 11, marginTop: 5, color: 'var(--select)' }}>▸ {quest.hint}</div>
    </div>
  );
}

/* ---------------- 船队 ---------------- */
export function shipStatusText(s: ShipSnap): { text: string; kind: 'ok' | 'warn' | 'danger' | 'info' | 'idle' } {
  if (s.status === 'maintenance') return { text: '坞修中', kind: 'warn' };
  if (s.status === 'port') return { text: `停靠${PORT_BY_ID[s.lastPortId ?? '']?.name ?? '港口'}`, kind: 'info' };
  if (s.status === 'idle') return { text: '闲置待分配', kind: 'idle' };
  if (s.inRiskZone) return { text: '风险区航行', kind: 'danger' };
  if (s.delayFactor < 1) return { text: '恶劣天气延误', kind: 'warn' };
  if (s.condition < 35) return { text: '船况不佳', kind: 'warn' };
  return { text: '航行中', kind: 'ok' };
}

export function FleetPanel() {
  const snap = useUiStore((s) => s.snapshot);
  const selection = useUiStore((s) => s.selection);
  const select = useUiStore((s) => s.select);
  const [assignRoute, setAssignRoute] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [batchRoute, setBatchRoute] = useState('');
  const pushToast = useUiStore((s) => s.pushToast);
  if (!snap) return null;
  const idle = snap.ships.filter((s) => s.status === 'idle');
  const checkedIdle = idle.filter((s) => checked.has(s.id));
  const toggleCheck = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const assignBatch = async () => {
    const r = await runtime.host!.command('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds: checkedIdle.map((s) => s.id), routeId: batchRoute });
    pushToast(r.ok ? { kind: 'ok', text: `已批量投入 ${checkedIdle.length} 艘` } : { kind: 'err', text: r.reason ?? '分配失败' });
    if (r.ok) { setChecked(new Set()); setBatchRoute(''); }
  };
  return (
    <>
      <PanelHeader title={`船队（${snap.ships.length} 艘）`} />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: '6px 0' }}>
        {idle.length > 1 && (
          <div style={{ padding: '4px 14px 8px', borderBottom: '1px solid var(--panel-border-soft)' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select className="input" style={{ flex: 1 }} value={batchRoute} onChange={(e) => setBatchRoute(e.target.value)} aria-label="批量投入航线">
                <option value="">批量投入航线…</option>
                {snap.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button className="btn btn-primary" disabled={!batchRoute || checkedIdle.length === 0} onClick={() => void assignBatch()}>
                投入 {checkedIdle.length > 0 ? `${checkedIdle.length} 艘` : ''}
              </button>
            </div>
            <div className="label-dim" style={{ marginTop: 4, fontSize: 11.5 }}>勾选下方闲置船，整队一次投入航线</div>
          </div>
        )}
        {snap.ships.map((s) => {
          const t = SHIP_TYPE_BY_ID[s.typeId];
          const st = shipStatusText(s);
          const active = selection.kind === 'ship' && selection.id === s.id;
          return (
            <div
              key={s.id}
              role="button"
              tabIndex={0}
              onClick={() => { select({ kind: 'ship', id: s.id }); runtime.focusSelection({ kind: 'ship', id: s.id }); }}
              onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'ship', id: s.id })}
              style={{
                padding: '9px 14px', cursor: 'pointer', borderLeft: active ? '3px solid var(--select)' : '3px solid transparent',
                background: active ? 'rgba(245,158,11,0.08)' : 'transparent',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>
                  {s.status === 'idle' && idle.length > 1 && (
                    <input
                      type="checkbox"
                      checked={checked.has(s.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleCheck(s.id)}
                      style={{ accentColor: 'var(--accent)', width: 14, height: 14 }}
                      aria-label={`选择 ${s.name}`}
                    />
                  )}
                  {s.name}
                </span>
                <span className={`badge ${st.kind === 'idle' ? '' : st.kind}`}>{st.text}</span>
              </div>
              <div className="label-dim" style={{ marginTop: 3, display: 'flex', justifyContent: 'space-between' }}>
                <span>{t.shortName} · {t.capacityText}</span>
                <span className="num">船况 {Math.round(s.condition)}%</span>
              </div>
              {s.status === 'idle' && (
                <div style={{ display: 'flex', gap: 6, marginTop: 7 }} onClick={(e) => e.stopPropagation()}>
                  <select
                    className="input"
                    style={{ flex: 1 }}
                    value={assignRoute[s.id] ?? ''}
                    onChange={(e) => setAssignRoute({ ...assignRoute, [s.id]: e.target.value })}
                    aria-label={`为 ${s.name} 选择航线`}
                  >
                    <option value="">选择投入航线…</option>
                    {snap.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button
                    className="btn btn-primary"
                    disabled={!assignRoute[s.id]}
                    onClick={async () => {
                      const r = await runtime.host!.command('ASSIGN_SHIP_TO_ROUTE', s.id, { routeId: assignRoute[s.id] });
                      useUiStore.getState().pushToast(r.ok ? { kind: 'ok', text: `${s.name} 已投入航线` } : { kind: 'err', text: r.reason ?? '分配失败' });
                    }}
                  >投入</button>
                </div>
              )}
            </div>
          );
        })}
        {idle.length > 0 && <div className="label-dim" style={{ padding: '8px 14px' }}>{idle.length} 艘闲置船舶可在上方分配航线</div>}
      </div>
    </>
  );
}

/* ---------------- 航线 ---------------- */
export function RoutesPanel() {
  const snap = useUiStore((s) => s.snapshot);
  const selection = useUiStore((s) => s.selection);
  const select = useUiStore((s) => s.select);
  const pushToast = useUiStore((s) => s.pushToast);
  const [creating, setCreating] = useState(false);
  if (!snap) return null;
  return (
    <>
      <PanelHeader title={`航线（${snap.routes.filter((r) => !r.charter).length} 条）`} />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: '6px 0' }}>
        {snap.routes.filter((r) => !r.charter).length === 0 && (
          <div className="label-dim" style={{ padding: '18px 14px', textAlign: 'center', lineHeight: 1.8 }}>
            还没有航线。<br />点击下方「创建航线」，把已开拓的港口串成你的第一条运输线。
          </div>
        )}
        {snap.routes.filter((r) => !r.charter).map((r) => {
          const active = selection.kind === 'route' && selection.id === r.id;
          const kind = r.status === 'risk' ? 'danger' : r.status === 'attention' ? 'warn' : 'ok';
          return (
            <div
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => { select({ kind: 'route', id: r.id }); }}
              onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'route', id: r.id })}
              style={{
                padding: '10px 14px', cursor: 'pointer', borderLeft: active ? '3px solid var(--select)' : '3px solid transparent',
                background: active ? 'rgba(245,158,11,0.08)' : 'transparent',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600 }}>
                  {r.name}
                  {r.custom && <span className="badge info" style={{ marginLeft: 6 }}>自建</span>}
                </span>
                <span className={`badge ${kind}`}>{r.statusText}</span>
              </div>
              <div className="label-dim" style={{ marginTop: 3 }}>
                {r.portIds.map((p) => PORT_BY_ID[p]?.name ?? p).join(' → ')}
                {r.portIds.length >= 2 && ` → ${PORT_BY_ID[r.portIds[0]]?.name ?? r.portIds[0]}（循环）`}
              </div>
              <div style={{ display: 'flex', gap: 14, marginTop: 6, fontSize: 12 }} className="num">
                <span className="label-dim">{r.shipIds.length} 艘船</span>
                <span className="label-dim">装载 {(r.avgLoad * 100).toFixed(0)}%</span>
                <span className="label-dim">30日利润 <span style={{ color: r.rev30d - r.cost30d >= 0 ? 'var(--ok)' : 'var(--danger)' }}>{fmtSignedMoney(r.rev30d - r.cost30d)}</span></span>
              </div>
            </div>
          );
        })}
        {/* 订单专线（临时） */}
        {snap.routes.some((r) => r.charter) && (
          <>
            <div className="label-dim" style={{ padding: '10px 14px 4px', borderTop: '1px solid rgba(255,255,255,0.06)', marginTop: 6 }}>订单专线（交付后自动解散）</div>
            {snap.routes.filter((r) => r.charter).map((r) => {
              const order = snap.orders.find((o) => o.id === r.charter!.orderId);
              return (
                <div key={r.id} style={{ padding: '8px 14px', opacity: 0.92 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                      {r.name}
                      <span className="badge warn" style={{ marginLeft: 6 }}>专线</span>
                    </span>
                    <button
                      className="btn"
                      style={{ padding: '1px 8px', fontSize: 11, color: 'var(--danger)' }}
                      onClick={() => {
                        if (!window.confirm('解散专线将放弃对应订单，保证金被货主罚没。确认解散？')) return;
                        void runtime.host?.command('DELETE_ROUTE', r.id).then((x) => pushToast(x.ok ? { kind: 'ok', text: '专线已解散' } : { kind: 'err', text: x.reason ?? '失败' }));
                      }}
                    >
                      解散
                    </button>
                  </div>
                  <div className="label-dim" style={{ fontSize: 11.5, marginTop: 2 }}>
                    {order ? `订单 ${GOOD_BY_ID[order.good]?.name} ${order.qty}${GOOD_BY_ID[order.good]?.unit} · 剩 ${order.deadlineDay - snap.day} 天 · ${order.shipId ? (snap.ships.find((sh) => sh.id === order.shipId)?.name ?? '') : ''}` : '订单已结束，解散中…'}
                  </div>
                </div>
              );
            })}
          </>
        )}
        <div style={{ padding: '10px 12px' }}>
          {creating ? (
            <RouteEditor onDone={() => setCreating(false)} />
          ) : (
            <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => setCreating(true)}>
              ＋ 创建航线（{fmtMoney(ROUTE_CREATE_FEE)}）
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------------- 合同（简化实现） ---------------- */
export function ContractsPanel() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const [picked, setPicked] = useState<Record<string, string>>({}); // routeId -> good
  if (!snap) return null;
  const day = snap.day;
  const active = snap.contracts.filter((c) => c.untilDay >= day);

  /** 航线挂靠港产需交集中的可签约货种 */
  const signableGoods = (routeId: string): string[] => {
    const r = snap.routes.find((x) => x.id === routeId);
    if (!r) return [];
    const goods = new Set<string>();
    for (const pid of r.portIds) {
      const p = snap.ports.find((x) => x.id === pid);
      for (const e of p?.produces ?? []) goods.add(e.good);
    }
    return [...goods].filter((g) => !active.some((c) => c.routeId === routeId && c.good === g));
  };

  const sign = async (routeId: string) => {
    const good = picked[routeId];
    if (!good) return;
    const r = await runtime.host!.command('SIGN_CONTRACT', undefined, { routeId, good });
    pushToast(r.ok ? { kind: 'ok', text: '协议已签订' } : { kind: 'err', text: r.reason ?? '签订失败' });
  };

  return (
    <>
      <PanelHeader title="运输协议" />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: '6px 0' }}>
        {active.length > 0 && (
          <div style={{ padding: '4px 14px 8px' }}>
            <div className="label-dim" style={{ marginBottom: 6 }}>履约中（{active.length}）</div>
            {active.map((c) => {
              const r = snap.routes.find((x) => x.id === c.routeId);
              return (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--panel-border-soft)', fontSize: 12.5 }}>
                  <span>{r?.name ?? c.routeId} · {GOOD_BY_ID[c.good]?.name ?? c.good}</span>
                  <span className="label-dim num">+{Math.round(c.bonus * 100)}% · 剩 {c.untilDay - day} 天</span>
                </div>
              );
            })}
          </div>
        )}
        <div style={{ padding: '4px 14px' }}>
          <div className="label-dim" style={{ marginBottom: 6 }}>签订新协议（90 天运价 +20%，签约费 $1.5M）</div>
          {snap.routes.filter((r) => !r.charter).map((r) => {
            const goods = signableGoods(r.id);
            if (!goods.length) return null;
            return (
              <div key={r.id} style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '6px 0' }}>
                <span style={{ fontSize: 12.5, flex: 'none', maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                <select className="input" style={{ flex: 1 }} value={picked[r.id] ?? ''} onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.value }))}>
                  <option value="">选择货种…</option>
                  {goods.map((g) => <option key={g} value={g}>{GOOD_BY_ID[g]?.name ?? g}</option>)}
                </select>
                <button className="btn btn-primary" disabled={!picked[r.id] || snap.company.cash < 1_500_000} onClick={() => void sign(r.id)}>签订</button>
              </div>
            );
          })}
          {snap.routes.filter((r) => !r.charter).length === 0 && <div className="label-dim">暂无航线。先在「航线」面板创建航线。</div>}
        </div>
        <div className="label-dim" style={{ padding: '10px 14px', fontSize: 11.5, lineHeight: 1.6 }}>
          长期舱位协议锁定指定货种的运价加成，适合与该货种产需稳定的主力航线搭配。
        </div>
      </div>
    </>
  );
}

/* ---------------- 人力与组织 ---------------- */
export function StaffPanel() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  if (!snap) return null;
  const payroll = snap.staff.reduce((a, m) => a + m.salary, 0);
  const cmd = async (type: 'HIRE_STAFF' | 'DISMISS_STAFF' | 'ASSIGN_STAFF' | 'FOUND_DEPT', targetId?: string, params?: Record<string, unknown>) => {
    const r = await runtime.host!.command(type, targetId, params);
    pushToast(r.ok ? { kind: 'ok', text: '已完成' } : { kind: 'err', text: r.reason ?? '操作失败' });
  };
  const specName = (s: string) => SPECIALTY_INFO[s]?.name ?? s;
  return (
    <>
      <PanelHeader title={`人力与组织（日薪 ${fmtMoney(payroll)}）`} />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: 14 }}>
        {/* 部门（发展树） */}
        <div className="label-dim" style={{ marginBottom: 6 }}>组织建设</div>
        {DEPT_DEFS.map((d) => {
          const founded = snap.depts.includes(d.id);
          const members = snap.staff.filter((m) => m.dept === d.id);
          const hasExpert = snap.staff.some((m) => m.specialty === d.id);
          return (
            <div key={d.id} className="glass-lighter" style={{ padding: 10, marginBottom: 8, opacity: founded ? 1 : 0.92 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>{d.name}</span>
                {founded
                  ? <span className="badge ok">已组建 · {members.length} 人</span>
                  : <button className="btn btn-primary" style={{ padding: '3px 10px', fontSize: 12 }} disabled={!hasExpert || snap.company.cash < d.foundCost} onClick={() => void cmd('FOUND_DEPT', undefined, { dept: d.id })}>组建 {fmtMoney(d.foundCost)}</button>}
              </div>
              <div className="label-dim" style={{ fontSize: 11.5, marginTop: 3 }}>{founded ? d.effectDesc : `条件：${d.requires} · ${d.effectDesc}`}</div>
            </div>
          );
        })}

        {/* 在职员工 */}
        <div className="label-dim" style={{ margin: '10px 0 6px' }}>在职员工（{snap.staff.length}）</div>
        {snap.staff.map((m) => (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--panel-border-soft)', fontSize: 12.5 }}>
            <span style={{ fontWeight: 600 }}>{m.name}</span>
            <span className="label-dim" style={{ fontSize: 11.5 }}>Lv{m.level} {specName(m.specialty)}</span>
            <span style={{ flex: 1 }} />
            {m.dept
              ? <span className="badge ok">{DEPT_DEFS.find((d) => d.id === m.dept)?.name}</span>
              : snap.depts.includes(m.specialty)
                ? <button className="btn" style={{ padding: '2px 8px', fontSize: 11.5 }} onClick={() => void cmd('ASSIGN_STAFF', m.id, { dept: m.specialty })}>调入部门</button>
                : <span className="label-dim" style={{ fontSize: 11.5 }}>待分配</span>}
            <button className="btn" style={{ padding: '2px 8px', fontSize: 11.5, color: 'var(--danger)' }} title={`遣散费 ${fmtMoney(m.salary * 10)}`} onClick={() => void cmd('DISMISS_STAFF', m.id)}>离职</button>
          </div>
        ))}
        {snap.staff.length === 0 && <div className="label-dim" style={{ fontSize: 12 }}>尚无员工。从下方招聘池招募专家。</div>}

        {/* 候选人 */}
        <div className="label-dim" style={{ margin: '10px 0 6px' }}>招聘池（每 12 天刷新）</div>
        {snap.candidates.map((cd) => (
          <div key={cd.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid var(--panel-border-soft)', fontSize: 12.5 }}>
            <span style={{ fontWeight: 600 }}>{cd.name}</span>
            <span className="label-dim" style={{ fontSize: 11.5 }}>Lv{cd.level} {specName(cd.specialty)}</span>
            <span style={{ flex: 1 }} />
            <span className="label-dim num" style={{ fontSize: 11.5 }}>{fmtMoney(cd.salary)}/日</span>
            <button className="btn btn-primary" style={{ padding: '2px 10px', fontSize: 11.5 }} disabled={snap.company.cash < cd.salary * 20} title={`签约费 ${fmtMoney(cd.salary * 20)}`} onClick={() => void cmd('HIRE_STAFF', cd.id)}>签约</button>
          </div>
        ))}
        {snap.candidates.length === 0 && <div className="label-dim" style={{ fontSize: 12 }}>暂无候选人，等待下一批简历。</div>}
      </div>
    </>
  );
}

/* ---------------- 市场与世界动态 ---------------- */
/* ---------------- 现货运输订单 ---------------- */
function SpotOrders() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!snap) return null;
  const day = snap.day;
  const open = snap.orders.filter((o) => o.status === 'open');
  const active = snap.orders.filter((o) => o.status === 'active');

  const compatShips = (goodId: string, qty: number) => {
    const stow = GOOD_BY_ID[goodId]?.stow;
    return snap.ships.filter((sh) =>
      (STOW_COMPAT[sh.typeId] ?? []).includes(stow!)
      && (SHIP_TYPE_BY_ID[sh.typeId]?.capacityVal ?? 0) >= qty);
  };
  const coverage = (ship: ShipSnap, from: string, to: string) => {
    const route = snap.routes.find((r) => r.id === ship.routeId);
    if (!route) return 'idle';
    return route.portIds.includes(from) && route.portIds.includes(to) ? 'covered' : 'partial';
  };

  const accept = async (orderId: string, shipId: string) => {
    setBusy(true);
    const r = await runtime.host?.command('ACCEPT_ORDER', orderId, { shipId });
    setBusy(false);
    if (!r) return;
    pushToast(r.ok ? { kind: 'ok', text: '订单已承接，船舶靠港后自动装货' } : { kind: 'err', text: r.reason ?? '承接失败' });
    if (r.ok) setPickFor(null);
  };
  const cancel = async (orderId: string) => {
    if (!window.confirm('确定放弃该订单？保证金将被货主罚没，信誉受损。')) return;
    const r = await runtime.host?.command('CANCEL_ORDER', orderId);
    pushToast(r?.ok ? { kind: 'ok', text: '已放弃订单' } : { kind: 'err', text: r?.reason ?? '操作失败' });
  };

  return (
    <div className="glass-lighter" style={{ padding: 12, marginBottom: 10, borderLeft: '3px solid var(--select)' }}>
      <div className="label-dim" style={{ marginBottom: 6 }}>现货运输订单（{open.length} 可承接 / {active.length} 履约中）</div>

      {active.map((o) => {
        const g = GOOD_BY_ID[o.good];
        const ship = snap.ships.find((sh) => sh.id === o.shipId);
        const daysLeft = o.deadlineDay - day;
        return (
          <div key={o.id} style={{ padding: '7px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ fontWeight: 600 }}>
                {PORT_BY_ID[o.from]?.name}→{PORT_BY_ID[o.to]?.name} {o.qty}{g?.unit}{g?.name}
              </span>
              <span className="num" style={{ color: daysLeft <= 2 ? 'var(--danger)' : 'var(--warn)' }}>剩 {daysLeft} 天</span>
            </div>
            <div className="label-dim" style={{ fontSize: 11.5, marginTop: 2 }}>
              承运：{ship?.name ?? '—'} · {ship?.charter ? '专线直航 · ' : ''}{o.lotId ? '已装船在途' : '待靠港装货'} · 运费 {fmtMoney(o.fee)}
              <button className="btn" style={{ marginLeft: 8, padding: '1px 8px', fontSize: 11, color: 'var(--danger)' }} onClick={() => void cancel(o.id)}>放弃</button>
            </div>
          </div>
        );
      })}

      {open.map((o) => {
        const g = GOOD_BY_ID[o.good];
        const ships = compatShips(o.good, o.qty);
        const expIn = o.expireDay - day;
        return (
          <div key={o.id} style={{ padding: '7px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ fontWeight: 600 }}>
                {PORT_BY_ID[o.from]?.name}→{PORT_BY_ID[o.to]?.name} {o.qty}{g?.unit}{g?.name}
              </span>
              <span className="num" style={{ color: 'var(--ok)' }}>{fmtMoney(o.fee)}</span>
            </div>
            <div className="label-dim" style={{ fontSize: 11.5, marginTop: 2 }}>
              保证金 {fmtMoney(o.bond)} · {expIn} 天后撤单
              {ships.length > 0
                ? <button className="btn btn-primary" style={{ marginLeft: 8, padding: '1px 10px', fontSize: 11 }} disabled={busy} onClick={() => setPickFor(pickFor === o.id ? null : o.id)}>承接</button>
                : <span style={{ marginLeft: 8, color: 'var(--danger)' }}>舰队无兼容船型/舱位</span>}
            </div>
            {pickFor === o.id && (
              <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {ships.map((sh) => {
                  const cov = coverage(sh, o.from, o.to);
                  const t = SHIP_TYPE_BY_ID[sh.typeId];
                  return (
                    <button key={sh.id} className="btn" style={{ padding: '4px 8px', fontSize: 11.5, textAlign: 'left' }} disabled={busy} onClick={() => void accept(o.id, sh.id)}>
                      {sh.name}（{t?.shortName} {t?.capacityVal}{g?.unit}）
                      <span style={{ marginLeft: 6, fontSize: 11, color: cov === 'covered' ? 'var(--ok)' : 'var(--select)' }}>
                        {cov === 'covered' ? '班轮承运 · 顺路捎带' : '专线直航 · 交付后自动返回'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {open.length === 0 && active.length === 0 && (
        <div className="label-dim" style={{ fontSize: 11.5 }}>暂无订单。货主会定期发布溢价运输需求。</div>
      )}
      <div className="label-dim" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}>
        接单需冻结 12% 保证金；限期交付返还并结清运费，逾期或放弃则罚没。航线覆盖的船只顺路捎带；不覆盖则自动建立专线直航（临时直达航线，交付后船自动返回原航线）。
      </div>
    </div>
  );
}

export function MarketPanel() {
  const snap = useUiStore((s) => s.snapshot);
  if (!snap) return null;
  const day = snap.day;
  const oilShock = snap.worldEvents.find((w) => w.kind === 'oil_shock');
  const industryNews = snap.messages.filter((m) => m.text.includes('【世界发展】')).slice(0, 4);
  return (
    <>
      <PanelHeader title="市场与世界" />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: 14 }}>
        {/* 现货运输订单 */}
        <SpotOrders />

        {/* 进行中的世界事件 */}
        {/* 进行中的世界事件 */}
        {snap.worldEvents.length > 0 && (
          <div className="glass-lighter" style={{ padding: 12, marginBottom: 10, borderLeft: '3px solid var(--warn)' }}>
            <div className="label-dim" style={{ marginBottom: 6 }}>进行中的世界动态</div>
            {snap.worldEvents.map((w) => (
              <div key={w.id} style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span style={{ fontWeight: 600 }}>{w.title}</span>
                  <span className="label-dim num">剩 {Math.max(0, w.endDay - day)} 天</span>
                </div>
                <div className="label-dim" style={{ fontSize: 11.5, lineHeight: 1.55, marginTop: 2 }}>
                  {w.kind === 'oil_shock' && '油价冲击中：燃油成本上升，随局势缓和逐步回落'}
                  {w.kind === 'blockade' && `${TOLL_FEES[w.waypointKey ?? '']?.name ?? '海峡'}通行费 ×${w.magnitude}，排队待泊`}
                  {(w.kind === 'demand_boom' || w.kind === 'festival') && `${PORT_BY_ID[w.portId ?? '']?.name ?? ''}${GOOD_BY_ID[w.goodId ?? '']?.name ?? ''}需求激增，运往该港的该货运价 +${Math.round(w.magnitude * 100)}%`}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 燃油 */}
        <div className="glass-lighter" style={{ padding: 12 }}>
          <div className="label-dim">低硫船用燃油指数</div>
          <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>
            ${snap.fuelIndex}<span style={{ fontSize: 12, color: 'var(--text-dim)' }}> /吨</span>
            {oilShock && <span className="badge danger" style={{ marginLeft: 8 }}>油价冲击</span>}
          </div>
          <div className="label-dim" style={{ marginTop: 4 }}>价格随市场波动，地缘冲突会推高燃油成本。</div>
        </div>

        {/* 货物运价指数 */}
        <div className="glass-lighter" style={{ padding: 12, marginTop: 10 }}>
          <div className="label-dim" style={{ marginBottom: 6 }}>货物运价指数（100 = 基准）</div>
          {snap.marketIdx.map(({ good, idx }) => {
            const g = GOOD_BY_ID[good];
            const delta = idx - 100;
            return (
              <div key={good} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', fontSize: 12.5 }}>
                <span>{g?.name ?? good}<span className="label-dim" style={{ marginLeft: 6, fontSize: 11 }}>{g?.unit}</span></span>
                <span className="num" style={{ color: delta > 3 ? 'var(--ok)' : delta < -3 ? 'var(--danger)' : 'var(--text)' }}>
                  {idx.toFixed(0)} <span style={{ fontSize: 11 }}>{delta >= 0 ? '▲' : '▼'}{Math.abs(delta).toFixed(0)}</span>
                </span>
              </div>
            );
          })}
          <div className="label-dim" style={{ marginTop: 6, fontSize: 11.5 }}>指数每日波动并均值回归，装货时按当时指数锁定运价。</div>
        </div>

        {/* 世界发展新闻 */}
        {industryNews.length > 0 && (
          <div className="glass-lighter" style={{ padding: 12, marginTop: 10 }}>
            <div className="label-dim" style={{ marginBottom: 6 }}>世界发展</div>
            {industryNews.map((m) => (
              <div key={m.id} className="label-dim" style={{ fontSize: 11.5, lineHeight: 1.6, marginBottom: 4 }}>
                · {m.text.replace('【世界发展】', '')}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/* ---------------- 造船与维修 ---------------- */
/** 公司技术 / 船台升级 */
function CompanyUpgrades() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const [busy, setBusy] = useState<string | null>(null);
  if (!snap) return null;
  const c = snap.company;
  const items: { kind: 'tech' | 'dock'; title: string; cur: string; next: string; cost: number | null }[] = [
    {
      kind: 'tech', title: '技术等级', cur: `${c.techLevel} 级`,
      next: c.techLevel >= MAX_TECH_LEVEL ? '已达上限' : `升至 ${c.techLevel + 1} 级（解锁更先进船型）`,
      cost: c.techLevel >= MAX_TECH_LEVEL ? null : TECH_UPGRADE_COST[c.techLevel + 1],
    },
    {
      kind: 'dock', title: '船台扩建', cur: `${c.dockLevel} 级 · ${c.dockSlots} 个船台位`,
      next: c.dockLevel >= MAX_DOCK_LEVEL ? '已达上限' : `升至 ${c.dockLevel + 1} 级并 +1 船台位`,
      cost: c.dockLevel >= MAX_DOCK_LEVEL ? null : DOCK_UPGRADE_COST[c.dockLevel + 1],
    },
  ];
  return (
    <div className="glass-lighter" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="label-dim">公司设施</div>
      {items.map((it) => (
        <div key={it.kind} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12.5 }}>
          <div>
            <span style={{ fontWeight: 600 }}>{it.title}</span>
            <span className="label-dim" style={{ marginLeft: 8 }}>{it.cur}</span>
            <div className="label-dim" style={{ fontSize: 11.5, marginTop: 2 }}>{it.next}</div>
          </div>
          <button
            className="btn"
            style={{ whiteSpace: 'nowrap' }}
            disabled={it.cost == null || busy !== null || c.cash < (it.cost ?? 0)}
            onClick={async () => {
              setBusy(it.kind);
              const r = await runtime.host!.command('UPGRADE_COMPANY', undefined, { kind: it.kind });
              setBusy(null);
              pushToast(r.ok ? { kind: 'ok', text: '升级完成' } : { kind: 'err', text: r.reason ?? '升级失败' });
            }}
          >
            {it.cost == null ? 'MAX' : fmtMoney(it.cost)}
          </button>
        </div>
      ))}
    </div>
  );
}

export function ShipyardPanel() {
  const snap = useUiStore((s) => s.snapshot);
  const selectedType = useUiStore((s) => s.selectedShipType);
  const setSelectedType = useUiStore((s) => s.setSelectedShipType);
  const pushToast = useUiStore((s) => s.pushToast);
  const clockMinutes = useUiStore((s) => s.clockMinutes);
  if (!snap) return null;
  const c = snap.company;

  const check = (typeId: string): { ok: boolean; reason?: string } => {
    const t = SHIP_TYPE_BY_ID[typeId];
    if (c.techLevel < t.techLevel) return { ok: false, reason: `技术未解锁（需技术等级 ${t.techLevel}）` };
    if (c.dockLevel < t.dockLevel) return { ok: false, reason: `船台等级不足（需 ${t.dockLevel} 级船台）` };
    if (snap.buildQueue.length >= c.dockSlots) return { ok: false, reason: '船台已满' };
    if (c.cash < t.price) return { ok: false, reason: `资金不足（差 ${fmtMoney(t.price - c.cash)}）` };
    return { ok: true };
  };

  const order = async (typeId: string) => {
    const r = await runtime.host!.command('ORDER_NEW_SHIP', undefined, { typeId });
    pushToast(r.ok ? { kind: 'ok', text: '订单已提交船厂' } : { kind: 'err', text: r.reason ?? '下单失败' });
  };

  return (
    <>
      <PanelHeader title="造船与维修" extra={<span className="badge info">船台 {snap.buildQueue.length}/{c.dockSlots}</span>} />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <CompanyUpgrades />
        {snap.buildQueue.length > 0 && (
          <div className="glass-lighter" style={{ padding: 10 }}>
            <div className="label-dim" style={{ marginBottom: 6 }}>在建订单</div>
            {snap.buildQueue.map((o) => {
              const t = SHIP_TYPE_BY_ID[o.typeId];
              const total = o.deliverAtMin - o.orderedAtMin;
              const remain = Math.max(0, o.deliverAtMin - clockMinutes);
              const pct = Math.min(100, (1 - remain / total) * 100);
              return (
                <div key={o.id} style={{ marginBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>{o.name} · {t.shortName}</span>
                    <span className="num label-dim">剩余 {Math.ceil(remain / 1440)} 天</span>
                  </div>
                  <div className="progress select" style={{ marginTop: 4 }}><div style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
          </div>
        )}
        {SHIP_TYPES.map((t) => {
          const chk = check(t.id);
          const active = selectedType === t.id;
          return (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedType(active ? null : t.id)}
              onDoubleClick={() => chk.ok && order(t.id)}
              onKeyDown={(e) => e.key === 'Enter' && setSelectedType(t.id)}
              className="glass-lighter ship-card"
              style={{
                padding: 10, cursor: 'pointer',
                borderColor: active ? 'var(--select)' : undefined,
                background: active ? 'rgba(245,158,11,0.10)' : undefined,
              }}
            >
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <div style={{ flex: 'none', opacity: chk.ok ? 1 : 0.45 }}><ShipIcon typeId={t.id} width={96} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{t.name}</div>
                  <div className="label-dim ship-card-meta" style={{ marginTop: 2 }}>{t.capacityText} · {t.designSpeedKn} 节</div>
                  <div className="label-dim" style={{ marginTop: 2 }}>建造 {t.buildDays} 天 · <span className="num" style={{ color: 'var(--text)' }}>{fmtMoney(t.price)}</span></div>
                </div>
              </div>
              {active && (
                <div style={{ marginTop: 8, borderTop: '1px solid var(--panel-border-soft)', paddingTop: 8 }}>
                  <div className="label-dim" style={{ lineHeight: 1.7 }}>
                    日均油耗 {t.fuelBaseTpd} 吨 · 运价 ${t.ratePerNm}/海里<br />
                    需技术等级 {t.techLevel} · {t.dockLevel} 级船台
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    <button className="btn btn-primary" disabled={!chk.ok} onClick={(e) => { e.stopPropagation(); void order(t.id); }}>
                      提交订造
                    </button>
                    {!chk.ok && <span className="badge warn">{chk.reason}</span>}
                    {chk.ok && <span className="label-dim">双击卡片快速订造</span>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        <div className="label-dim" style={{ padding: '2px 4px', lineHeight: 1.7 }}>
          维修与改造：在船舶详情中安排坞修或主机升级；仅 {Object.values(PORT_BY_ID).filter((p) => p.hasYard).map((p) => p.name).join('、')} 具备船厂。
        </div>
      </div>
    </>
  );
}

/* ---------------- 财务 ---------------- */
export function FinancePanel() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  if (!snap) return null;
  const c = snap.company;
  const loan = async (type: 'TAKE_LOAN' | 'REPAY_LOAN', amount: number) => {
    setBusy(true);
    const r = await runtime.host!.command(type, undefined, { amount });
    setBusy(false);
    pushToast(r.ok ? { kind: 'ok', text: type === 'TAKE_LOAN' ? '融资到账' : '还款完成' } : { kind: 'err', text: r.reason ?? '操作失败' });
  };
  const LOAN_STEPS = [10_000_000, 50_000_000];
  const rows: [string, string][] = [
    ['现金', fmtMoney(c.cash)],
    ['净现金流 · 7日', fmtSignedMoney(c.netFlow7d)],
    ['未偿贷款', fmtMoney(c.creditUsed)],
    ['当日利息', snap.dailyInterest > 0 ? `-${fmtMoney(snap.dailyInterest)}` : '—'],
    ['授信额度', `${fmtMoney(Math.max(0, c.creditLine - c.creditUsed))} 可用 / ${fmtMoney(c.creditLine)}`],
    ['船队规模', `${snap.ships.length} 艘 · ${c.fleetCapacity.toLocaleString()} 运力单位`],
    ['累计排放', `${Math.round(c.emissionUsedT).toLocaleString()} t CO₂`],
    ['公司声誉', `${Math.round(c.reputation)} / 100`],
    ['发展阶段', COMPANY_LEVELS[c.level]],
  ];
  return (
    <>
      <PanelHeader title="财务与融资" />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: 14 }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--panel-border-soft)', fontSize: 13 }}>
            <span className="label-dim">{k}</span><span className="num">{v}</span>
          </div>
        ))}
        <div className="glass-lighter" style={{ padding: 12, marginTop: 12 }}>
          <div className="label-dim" style={{ marginBottom: 8 }}>银行信贷（日利率 0.025%，财务部门可降至 0.0175%）</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {LOAN_STEPS.map((amt) => (
              <button key={`b${amt}`} className="btn btn-primary" disabled={busy || c.creditUsed + amt > c.creditLine + 50_000_000} onClick={() => void loan('TAKE_LOAN', amt)}>
                借入 {fmtMoney(amt)}
              </button>
            ))}
            {LOAN_STEPS.map((amt) => (
              <button key={`r${amt}`} className="btn" disabled={busy || c.creditUsed <= 0} onClick={() => void loan('REPAY_LOAN', amt)}>
                偿还 {fmtMoney(amt)}
              </button>
            ))}
          </div>
          <div className="label-dim" style={{ marginTop: 8, fontSize: 11.5, lineHeight: 1.6 }}>
            利息按日自动结算。低息贷款可用于抢占造船窗口或渡过运价低谷，但长期负债会侵蚀利润。
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------- 集团设置：存档 ---------------- */
export function SettingsPanel() {
  const saves = useUiStore((s) => s.saves);
  const setSaves = useUiStore((s) => s.setSaves);
  const pushToast = useUiStore((s) => s.pushToast);
  const showPerf = useUiStore((s) => s.showPerf);
  const setShowPerf = useUiStore((s) => s.setShowPerf);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const list = await runtime.host!.listSaves();
    setSaves(list);
  };
  useEffect(() => { void refresh(); }, []);

  const doSave = async (slot: string) => {
    setBusy(true);
    runtime.host!.save(slot);
    setTimeout(async () => { await refresh(); setBusy(false); pushToast({ kind: 'ok', text: '已保存' }); }, 350);
  };
  const doLoad = (slot: string) => {
    runtime.host!.loadSlot(slot);
    pushToast({ kind: 'info', text: '正在读取存档…' });
  };
  const doExport = async (slot: string) => {
    const file = await runtime.host!.exportSlot(slot);
    if (!file) { pushToast({ kind: 'err', text: '该槽位无存档' }); return; }
    const blob = exportSaveFile(file);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `海运集团存档_${slot}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const doImport = async (f: File) => {
    try {
      const text = await f.text();
      const save = await parseSaveText(text);
      runtime.host!.importSave(save);
      pushToast({ kind: 'ok', text: '存档导入成功' });
    } catch (e) {
      pushToast({ kind: 'err', text: `导入失败：${e instanceof Error ? e.message : '文件无效'}` });
    }
  };

  const slotLabel = (slot: string) => (slot === 'auto' ? '自动存档' : `手动存档 ${slot.replace('slot', '')}`);

  return (
    <>
      <PanelHeader title="集团设置" />
      <div className="scroll-thin" style={{ overflowY: 'auto', padding: 14 }}>
        {/* 性能监视器开关 */}
        <div className="glass-lighter" style={{ padding: 10, marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 12.5 }}>性能监视器</div>
            <div className="label-dim" style={{ fontSize: 11, marginTop: 2 }}>右上角显示帧率、内存、模拟核心心跳与实体规模</div>
          </div>
          <button
            className={`btn ${showPerf ? 'btn-primary' : ''}`}
            style={{ padding: '4px 14px', fontSize: 12, flexShrink: 0 }}
            onClick={() => setShowPerf(!showPerf)}
          >
            {showPerf ? '已开启' : '已关闭'}
          </button>
        </div>
        <div className="label-dim" style={{ marginBottom: 8 }}>本地存档（每 5 个游戏日自动保存）</div>
        {(['auto', 'slot1', 'slot2', 'slot3'] as const).map((slot) => {
          const meta = saves.find((s) => s.slot === slot);
          return (
            <div key={slot} className="glass-lighter" style={{ padding: 10, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>{slotLabel(slot)}</span>
                {meta ? (
                  <span className="label-dim num">{meta.dateStr} · 第{meta.day}天</span>
                ) : (
                  <span className="label-dim">空槽位</span>
                )}
              </div>
              {meta && (
                <div className="label-dim num" style={{ marginTop: 3 }}>
                  现金 {fmtMoney(meta.cash)} · {meta.ships} 艘船 · 保存于 {new Date(meta.savedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                {slot !== 'auto' && <button className="btn" disabled={busy} onClick={() => void doSave(slot)}>保存</button>}
                <button className="btn" disabled={!meta} onClick={() => doLoad(slot)}>读取</button>
                <button className="btn" disabled={!meta} onClick={() => void doExport(slot)} aria-label="导出存档"><Download size={13} /></button>
              </div>
            </div>
          );
        })}
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <button className="btn" onClick={() => fileRef.current?.click()}><Upload size={13} /> 导入存档文件</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = ''; }}
          />
          <button
            className="btn btn-danger"
            onClick={() => {
              if (window.confirm('返回主菜单？当前进度请先手动保存（自动存档也会保留）。')) {
                useUiStore.getState().setAppStage('menu');
                useUiStore.getState().setNavPanel('none');
              }
            }}
          >
            <Trash2 size={13} /> 返回主菜单 / 新游戏
          </button>
        </div>
        <div className="label-dim" style={{ marginTop: 14, lineHeight: 1.7 }}>
          存档保存在浏览器 IndexedDB 中；导出文件可用于备份或迁移。
        </div>
      </div>
    </>
  );
}

export const __panelIcons = { Wrench };
