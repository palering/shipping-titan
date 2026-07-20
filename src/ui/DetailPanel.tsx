/** 底部航线 / 船舶详情面板（可收起，操作带影响预览） */
import React, { useMemo, useState } from 'react';
import { X, Gauge, Repeat, Wrench, ArrowUpCircle, Navigation, MapPin, AlertTriangle, Pencil, Trash2 } from 'lucide-react';
import { useUiStore } from './store';
import { runtime } from './runtime';
import { PORT_BY_ID, SHIP_TYPE_BY_ID } from '@/data/game-data';
import { GOOD_BY_ID } from '@/data/goods';
import { fmtMoney, fmtSignedMoney, fmtEta, fmtHours, previewSpeed } from '@/simulation/calc';
import { remainingToNextPort, reroutePreview, maintenancePreview, seaAreaOf } from './preview';
import { RouteEditor } from './RouteEditor';
import { ShipIcon } from './ShipIcon';
import type { ShipSnap, RouteSnap } from '@/domain/types';

type ActionTab = 'none' | 'speed' | 'reroute' | 'maintain' | 'upgrade';

export function DetailPanel() {
  const selection = useUiStore((s) => s.selection);
  const detailClosed = useUiStore((s) => s.detailClosed);
  const snap = useUiStore((s) => s.snapshot);
  if (!snap || detailClosed) return null;
  if (selection.kind === 'route') {
    const route = snap.routes.find((r) => r.id === selection.id);
    if (route) return <RouteDetail route={route} />;
  }
  if (selection.kind === 'ship') {
    const ship = snap.ships.find((s) => s.id === selection.id);
    if (ship) return <ShipDetail ship={ship} />;
  }
  return null;
}

function PanelShell({ title, subtitle, children, onClose }: { title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="glass anim-slide-up"
      style={{
        position: 'absolute', bottom: 24, left: '50%', transform: 'translateX(-50%)',
        width: 'min(1080px, calc(100vw - 400px))', minWidth: 620,
        height: 'clamp(240px, 27vh, 340px)', display: 'flex', flexDirection: 'column',
      }}
      role="dialog"
      aria-label="详情面板"
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderBottom: '1px solid var(--panel-border-soft)', flex: 'none' }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>
        {subtitle && <div className="label-dim">{subtitle}</div>}
        <div style={{ flex: 1 }} />
        <button className="icon-btn" onClick={onClose} aria-label="收起详情面板" title="收起详情面板"><X size={16} /></button>
      </div>
      <div className="scroll-thin detail-scroll" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
        {children}
      </div>
    </div>
  );
}

/* ---------------- 航线详情 ---------------- */
function RouteDetail({ route }: { route: RouteSnap }) {
  const snap = useUiStore((s) => s.snapshot)!;
  const select = useUiStore((s) => s.select);
  const closeDetail = useUiStore((s) => s.closeDetail);
  const pushToast = useUiStore((s) => s.pushToast);
  const [editing, setEditing] = useState(false);
  const [assignPicked, setAssignPicked] = useState<Set<string>>(new Set());
  const ships = snap.ships.filter((s) => route.shipIds.includes(s.id));
  const idleShips = snap.ships.filter((s) => s.status === 'idle');
  const profit = route.rev30d - route.cost30d;

  const assign = async (shipIds: string[]) => {
    const r = await runtime.host!.command('ASSIGN_SHIPS_TO_ROUTE', undefined, { shipIds, routeId: route.id });
    pushToast(r.ok ? { kind: 'ok', text: `已投入 ${shipIds.length} 艘船` } : { kind: 'err', text: r.reason ?? '分配失败' });
    if (r.ok) setAssignPicked(new Set());
  };

  const removeRoute = async () => {
    const warn = route.shipIds.length > 0 ? `，${route.shipIds.length} 艘在线船舶将卸下待分配` : '';
    if (!window.confirm(`确定关闭航线「${route.name}」？已缴费用不退还${warn}。`)) return;
    const r = await runtime.host!.command('DELETE_ROUTE', route.id);
    pushToast(r.ok ? { kind: 'ok', text: '航线已关闭' } : { kind: 'err', text: r.reason ?? '操作失败' });
    if (r.ok) closeDetail();
  };

  return (
    <PanelShell
      title={route.name}
      subtitle={<>{route.cargoKind} · {route.statusText}</>}
      onClose={closeDetail}
    >
      <div style={{ padding: '12px 16px' }}>
        {/* 挂靠港链 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 14, flexWrap: 'wrap' }}>
          {route.portIds.map((pid, i) => (
            <React.Fragment key={i}>
              {i > 0 && <span style={{ color: 'var(--text-faint)', margin: '0 8px' }}>——</span>}
              <button
                className="btn"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => { select({ kind: 'port', id: pid }); runtime.focusSelection({ kind: 'port', id: pid }); }}
                title={`定位 ${PORT_BY_ID[pid].name}`}
              >
                <MapPin size={11} /> {PORT_BY_ID[pid].name}
              </button>
            </React.Fragment>
          ))}
          {route.portIds.length >= 2 && (
            <>
              <span style={{ color: 'var(--text-faint)', margin: '0 8px' }}>——</span>
              <button
                className="btn"
                style={{ padding: '4px 10px', fontSize: 12, borderStyle: 'dashed' }}
                onClick={() => { const pid = route.portIds[0]; select({ kind: 'port', id: pid }); runtime.focusSelection({ kind: 'port', id: pid }); }}
                title={`闭合回 ${PORT_BY_ID[route.portIds[0]].name}`}
              >
                <MapPin size={11} /> {PORT_BY_ID[route.portIds[0]].name}
              </button>
            </>
          )}
          <span className="label-dim" style={{ marginLeft: 12 }}>按挂港序列循环运营</span>
          <span style={{ flex: 1 }} />
          <button className={`btn ${editing ? 'btn-primary' : ''}`} style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setEditing(!editing)}>
            <Pencil size={11} /> 编辑航线
          </button>
          <button className="btn" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--danger)' }} onClick={() => void removeRoute()}>
            <Trash2 size={11} /> 关闭航线
          </button>
        </div>

        {editing && (
          <div style={{ marginBottom: 14 }}>
            <RouteEditor editRoute={route} onDone={() => setEditing(false)} />
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
          <Field label="分配船舶" value={`${route.shipIds.length} 艘`} />
          <Field label="综合装载率" value={`${(route.avgLoad * 100).toFixed(0)}%`} />
          <Field label="近 30 日收入" value={fmtMoney(route.rev30d)} />
          <Field label="近 30 日成本" value={fmtMoney(route.cost30d)} />
          <Field label="近 30 日利润" value={fmtSignedMoney(profit)} accent={profit >= 0 ? 'var(--ok)' : 'var(--danger)'} />
          <Field label="航线进度" value={`${(route.avgProgress * 100).toFixed(0)}%`} />
          <Field label="风险与延误" value={route.statusText} accent={route.status === 'normal' ? undefined : route.status === 'risk' ? 'var(--danger)' : 'var(--warn)'} />
          <Field label="货种" value={route.cargoKind} />
        </div>

        <div className="label-dim" style={{ marginBottom: 6 }}>在线船舶</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {ships.map((s) => (
            <button key={s.id} className="btn" onClick={() => select({ kind: 'ship', id: s.id })}>
              <Navigation size={12} /> {s.name} · {(s.progress * 100).toFixed(0)}%
            </button>
          ))}
          {ships.length === 0 && <span className="label-dim">暂无船舶在线</span>}
        </div>

        {idleShips.length > 0 && (
          <>
            <div className="label-dim" style={{ marginBottom: 6 }}>指派闲置船（可多选整队投入）</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {idleShips.map((s) => {
                const on = assignPicked.has(s.id);
                return (
                  <button
                    key={s.id}
                    className={`btn ${on ? 'btn-primary' : ''}`}
                    onClick={() => setAssignPicked((prev) => {
                      const next = new Set(prev);
                      if (next.has(s.id)) next.delete(s.id); else next.add(s.id);
                      return next;
                    })}
                  >
                    {s.name} · {SHIP_TYPE_BY_ID[s.typeId].shortName}
                  </button>
                );
              })}
              <button className="btn btn-select" disabled={assignPicked.size === 0} onClick={() => void assign([...assignPicked])}>
                投入 {assignPicked.size > 0 ? `${assignPicked.size} 艘` : ''}
              </button>
              <button className="btn" disabled={idleShips.length === 0} onClick={() => void assign(idleShips.map((s) => s.id))}>
                全部投入
              </button>
            </div>
          </>
        )}
      </div>
    </PanelShell>
  );
}

function Field({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="glass-lighter" style={{ padding: '7px 10px' }}>
      <div className="label-dim" style={{ fontSize: 11 }}>{label}</div>
      <div className="num" style={{ fontSize: 13.5, fontWeight: 600, color: accent ?? 'var(--text)', marginTop: 1 }}>{value}</div>
    </div>
  );
}

/* ---------------- 船舶详情 ---------------- */
function ShipDetail({ ship }: { ship: ShipSnap }) {
  const closeDetail = useUiStore((s) => s.closeDetail);
  const [tab, setTab] = useState<ActionTab>('none');
  const t = SHIP_TYPE_BY_ID[ship.typeId];
  const snapNow = useUiStore((s) => s.snapshot);
  const routeMeta = ship.routeId ? snapNow?.routes.find((r) => r.id === ship.routeId) : null;
  const voyageProfit = ship.voyageRevenue - ship.voyageFuelCost - ship.voyageFees;
  const remainNm = remainingToNextPort(ship);

  return (
    <PanelShell
      title={<>{ship.name} <span style={{ fontSize: 12, color: 'var(--text-dim)', fontWeight: 400 }}>{t.name}</span></>}
      subtitle={<>{routeMeta ? `${routeMeta.name} · ` : ''}{ship.cargoKind}</>}
      onClose={closeDetail}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '230px 1fr 300px', gap: 16, padding: '12px 16px' }}>
        {/* 身份列 */}
        <div>
          <div className="glass-lighter" style={{ padding: 10, display: 'flex', justifyContent: 'center' }}>
            <ShipIcon typeId={ship.typeId} width={150} />
          </div>
          <div style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span className="label-dim">船体状况</span>
              <span className="num" style={{ color: ship.condition < 35 ? 'var(--danger)' : ship.condition < 60 ? 'var(--warn)' : 'var(--ok)' }}>{Math.round(ship.condition)}%</span>
            </div>
            <div className="progress" style={{ marginTop: 4 }}>
              <div style={{ width: `${ship.condition}%`, background: ship.condition < 35 ? 'var(--danger)' : ship.condition < 60 ? 'var(--warn)' : 'var(--accent)' }} />
            </div>
          </div>
          <div style={{ marginTop: 8, fontSize: 12 }} className="label-dim">
            {ship.charter && <div className="badge info" style={{ marginBottom: 4 }}>专线直航中 · 交付后自动返回原航线</div>}
            {ship.maintenanceScheduled && <div className="badge warn" style={{ marginBottom: 4 }}><Wrench size={11} /> 已排期维修</div>}
            {ship.inRiskZone && <div className="badge danger"><AlertTriangle size={11} /> 位于风险海域</div>}
          </div>
        </div>

        {/* 运营字段 + 配载清单 */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, alignContent: 'start' }}>
          <Field label="当前货物" value={`${ship.cargoKind} · ${(ship.loadFactor * 100).toFixed(0)}%`} />
          <Field label="当前位置" value={seaAreaOf(ship.x, ship.y)} />
          <Field label="当前航速" value={ship.status === 'sailing' ? `${ship.speedKn.toFixed(1)} 节` : '—'} />
          <Field label="日均油耗" value={`${ship.fuelTpd.toFixed(0)} 吨/天`} />
          <Field label="本航次费用" value={fmtMoney(ship.voyageFuelCost + ship.voyageFees)} />
          <Field label="预计到港" value={ship.nextPortId ? `${PORT_BY_ID[ship.nextPortId]?.name ?? ''} · ${fmtEta(ship.etaMin)}` : '—'} />
          <Field label="本航次收入" value={fmtMoney(ship.voyageRevenue)} />
          <Field label="本航次利润" value={fmtSignedMoney(voyageProfit)} accent={voyageProfit >= 0 ? 'var(--ok)' : 'var(--danger)'} />
          <Field label="航速升级" value={ship.speedUpgrade > 0 ? `+${ship.speedUpgrade.toFixed(1)} 节` : '未升级'} />
          {/* 配载清单 */}
          <div style={{ gridColumn: '1 / -1' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span className="label-dim">配载清单（{ship.manifest.length} 批 · 容量 {Math.round(ship.capacityUsed * 100)}%）</span>
            </div>
            <div className="progress" style={{ marginBottom: 6 }}>
              <div style={{ width: `${Math.min(100, ship.capacityUsed * 100)}%` }} />
            </div>
            {ship.manifest.length === 0 && <div className="label-dim" style={{ fontSize: 12 }}>空载{ship.status === 'sailing' ? '航行中——到下一港将按当地产需装货' : '——等待装货'}</div>}
            {ship.manifest.map((l, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0', borderBottom: '1px solid var(--panel-border-soft)' }}>
                <span>{GOOD_BY_ID[l.good]?.name ?? l.good} <span className="label-dim num">{l.qty.toLocaleString()}{GOOD_BY_ID[l.good]?.unit}</span></span>
                <span className="label-dim">{PORT_BY_ID[l.from]?.name ?? l.from} → {PORT_BY_ID[l.to]?.name ?? l.to}</span>
                <span className="num" style={{ color: 'var(--ok)' }}>{fmtMoney(l.estRevenue)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* 操作列 */}
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <button className={`btn ${tab === 'speed' ? 'btn-primary' : ''}`} onClick={() => setTab(tab === 'speed' ? 'none' : 'speed')} disabled={ship.status !== 'sailing'}>
              <Gauge size={13} /> 调整航速
            </button>
            <button className={`btn ${tab === 'reroute' ? 'btn-primary' : ''}`} onClick={() => setTab(tab === 'reroute' ? 'none' : 'reroute')} disabled={ship.routeId !== 'R1' || ship.status !== 'sailing'} title={ship.routeId !== 'R1' ? '该航线无备选航路' : ''}>
              <Repeat size={13} /> 改道
            </button>
            <button className={`btn ${tab === 'maintain' ? 'btn-primary' : ''}`} onClick={() => setTab(tab === 'maintain' ? 'none' : 'maintain')} disabled={ship.maintenanceScheduled}>
              <Wrench size={13} /> 安排维修
            </button>
            <button className={`btn ${tab === 'upgrade' ? 'btn-primary' : ''}`} onClick={() => setTab(tab === 'upgrade' ? 'none' : 'upgrade')} disabled={ship.speedUpgrade >= 3}>
              <ArrowUpCircle size={13} /> 升级改造
            </button>
          </div>
          <ActionArea ship={ship} tab={tab} setTab={setTab} remainNm={remainNm} />
        </div>
      </div>
    </PanelShell>
  );
}

function ActionArea({ ship, tab, setTab, remainNm }: { ship: ShipSnap; tab: ActionTab; setTab: (t: ActionTab) => void; remainNm: number | null }) {
  const snap = useUiStore((s) => s.snapshot)!;
  const pushToast = useUiStore((s) => s.pushToast);
  const setReroutePreviewShip = useUiStore((s) => s.setReroutePreviewShip);
  const t = SHIP_TYPE_BY_ID[ship.typeId];
  const [speed, setSpeed] = useState(Math.round(ship.speedKn));
  const maxSpeed = t.maxSpeedKn + ship.speedUpgrade;

  const sp = useMemo(
    () => previewSpeed(ship.typeId, speed, remainNm, ship.fuelTpd, ship.etaMin),
    [speed, ship, remainNm],
  );
  const rp = tab === 'reroute' ? reroutePreview(ship, snap) : null;
  const mp = tab === 'maintain' ? maintenancePreview(ship) : null;

  const run = async (type: string, params: Record<string, unknown>, okText: string) => {
    const r = await runtime.host!.command(type as never, ship.id, params);
    pushToast(r.ok ? { kind: 'ok', text: okText } : { kind: 'err', text: r.reason ?? '操作失败' });
    if (r.ok) setTab('none');
  };

  if (tab === 'none') return null;

  return (
    <div className="glass-lighter anim-fade-in" style={{ marginTop: 8, padding: 10, fontSize: 12 }}>
      {tab === 'speed' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="label-dim">目标航速</span>
            <span className="num" style={{ fontWeight: 700 }}>{speed} 节</span>
          </div>
          <input
            type="range"
            min={t.minSpeedKn} max={maxSpeed} step={1}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            style={{ width: '100%', margin: '8px 0' }}
            aria-label="目标航速"
          />
          <PreviewRow label="日均油耗" value={`${sp.fuelTpd.toFixed(0)} 吨/天`} delta={`${sp.deltaFuelTpd >= 0 ? '+' : ''}${sp.deltaFuelTpd.toFixed(0)}`} deltaBad={sp.deltaFuelTpd > 0} />
          <PreviewRow label="预计到港" value={fmtEta(sp.etaMin)} delta={sp.deltaEtaHours != null ? `${sp.deltaEtaHours >= 0 ? '+' : ''}${sp.deltaEtaHours.toFixed(1)} 小时` : undefined} deltaBad={sp.deltaEtaHours != null && sp.deltaEtaHours > 0} />
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => void run('CHANGE_SHIP_SPEED', { speedKn: speed }, `航速已调整为 ${speed} 节`)}>确认调速</button>
            <button className="btn" onClick={() => setTab('none')}>取消</button>
          </div>
        </>
      )}
      {tab === 'reroute' && rp && (
        <>
          <div className="label-dim" style={{ marginBottom: 6 }}>改道{rp.toVariantLabel}航路 · 影响预览</div>
          <PreviewRow label="航程变化" value={`${rp.deltaNm >= 0 ? '+' : ''}${Math.round(rp.deltaNm).toLocaleString()} 海里`} />
          <PreviewRow label="时间变化" value={`${rp.deltaHours >= 0 ? '+' : ''}${fmtHours(Math.abs(rp.deltaHours)).replace(' 天 ', '天').replace(' 小时', '小时')}`} deltaBad={rp.deltaHours > 0} />
          <PreviewRow label="燃油成本" value={fmtSignedMoney(rp.deltaFuelCost)} deltaBad={rp.deltaFuelCost > 0} />
          <PreviewRow label="运河费节省" value={fmtSignedMoney(rp.canalSaving)} />
          <PreviewRow label="合计成本" value={fmtSignedMoney(rp.deltaTotal)} deltaBad={rp.deltaTotal > 0} accent />
          {rp.avoidsRisk && <div className="badge ok" style={{ marginTop: 4 }}>避开亚丁湾风险区</div>}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button
              className="btn btn-select" style={{ flex: 1 }}
              onMouseEnter={() => setReroutePreviewShip(ship.id)}
              onMouseLeave={() => setReroutePreviewShip(null)}
              onClick={async () => { setReroutePreviewShip(null); await run('REROUTE_VOYAGE', {}, `已改道${rp.toVariantLabel}航路`); }}
            >确认改道</button>
            <button className="btn" onClick={() => { setReroutePreviewShip(null); setTab('none'); }}>取消</button>
          </div>
          <div className="label-dim" style={{ marginTop: 4, fontSize: 11 }}>悬停「确认改道」可在地图上预览备选航路</div>
        </>
      )}
      {tab === 'maintain' && (
        <>
          {mp ? (
            <>
              <div className="label-dim" style={{ marginBottom: 6 }}>坞修安排预览</div>
              <PreviewRow label="维修港" value={mp.portName} />
              <PreviewRow label="到达时间" value={mp.arriveMin === 0 ? '当前已在港' : fmtEta(mp.arriveMin)} />
              <PreviewRow label="停航时间" value={`${mp.days} 天`} />
              <PreviewRow label="维修费用" value={fmtMoney(mp.cost)} accent />
              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => void run('SCHEDULE_MAINTENANCE', {}, '已安排坞修')}>确认安排</button>
                <button className="btn" onClick={() => setTab('none')}>取消</button>
              </div>
            </>
          ) : (
            <div className="label-dim">该航线沿途没有具备船厂的港口，无法安排维修。</div>
          )}
        </>
      )}
      {tab === 'upgrade' && (
        <>
          <div className="label-dim" style={{ marginBottom: 6 }}>主机增压改造 · 影响预览</div>
          <PreviewRow label="最大航速" value={`+1.5 节（至 ${(maxSpeed + 1.5).toFixed(1)} 节）`} />
          <PreviewRow label="改造费用" value={fmtMoney(Math.round(t.price * 0.08))} accent />
          <PreviewRow label="施工时间" value="6 天（下一船厂港）" />
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => void run('UPGRADE_SHIP', {}, '改造已排期')}>确认改造</button>
            <button className="btn" onClick={() => setTab('none')}>取消</button>
          </div>
        </>
      )}
    </div>
  );
}

function PreviewRow({ label, value, delta, deltaBad, accent }: { label: string; value: string; delta?: string; deltaBad?: boolean; accent?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2.5px 0', fontSize: 12 }}>
      <span className="label-dim">{label}</span>
      <span className="num" style={accent ? { fontWeight: 700 } : undefined}>
        {value}
        {delta && <span style={{ marginLeft: 6, color: deltaBad ? 'var(--danger)' : 'var(--ok)' }}>{delta}</span>}
      </span>
    </div>
  );
}
