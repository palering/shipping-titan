/** 右侧活动运营列表：航线 / 船舶 两视图，最多 5 条，按风险优先排序 */
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, AlertTriangle, AlertCircle, Clock, CheckCircle2 } from 'lucide-react';
import { useUiStore } from './store';
import { PORT_BY_ID, SHIP_TYPE_BY_ID } from '@/data/game-data';
import { shipStatusText } from './LeftPanels';
import type { RouteSnap, ShipSnap } from '@/domain/types';

function routeRank(r: RouteSnap): number {
  if (r.status === 'risk') return 0;
  if (r.status === 'attention') return 1;
  return 3;
}
function shipRank(s: ShipSnap): number {
  if (s.inRiskZone || s.condition < 35) return 0;
  if (s.status === 'maintenance' || s.maintenanceScheduled || s.delayFactor < 1) return 1;
  if (s.etaMin != null && s.etaMin < 24 * 60) return 2;
  return 3;
}

const STATUS_ICON = {
  risk: <AlertTriangle size={14} color="var(--danger)" />,
  attention: <AlertCircle size={14} color="var(--warn)" />,
  normal: <CheckCircle2 size={14} color="var(--ok)" />,
};

export function OpsList() {
  const snap = useUiStore((s) => s.snapshot);
  const opsTab = useUiStore((s) => s.opsTab);
  const setOpsTab = useUiStore((s) => s.setOpsTab);
  const selection = useUiStore((s) => s.selection);
  const select = useUiStore((s) => s.select);
  const setNavPanel = useUiStore((s) => s.setNavPanel);
  const [collapsed, setCollapsed] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1280);

  React.useEffect(() => {
    const onR = () => setNarrow(window.innerWidth < 1280);
    window.addEventListener('resize', onR);
    return () => window.removeEventListener('resize', onR);
  }, []);

  const routes = useMemo(() => (snap ? [...snap.routes].sort((a, b) => routeRank(a) - routeRank(b)) : []), [snap]);
  const ships = useMemo(() => (snap ? [...snap.ships].sort((a, b) => shipRank(a) - shipRank(b)) : []), [snap]);
  if (!snap) return null;

  const alertCount = routes.filter((r) => r.status !== 'normal').length + ships.filter((s) => shipRank(s) <= 1).length;

  if (narrow && collapsed) {
    return (
      <button
        className="glass icon-btn"
        style={{ position: 'absolute', right: 24, top: '50%', transform: 'translateY(-50%)', width: 40, height: 64, flexDirection: 'column', gap: 4 }}
        onClick={() => setCollapsed(false)}
        aria-label="展开运营列表"
        title="展开运营列表"
      >
        <AlertTriangle size={15} />
        {alertCount > 0 && <span className="num" style={{ fontSize: 10, color: 'var(--warn)' }}>{alertCount}</span>}
      </button>
    );
  }

  return (
    <div
      className="glass"
      style={{
        position: 'absolute', right: 24, top: '50%', transform: 'translateY(-50%)',
        width: 296, maxHeight: '72vh', display: 'flex', flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', padding: '8px 8px 8px 14px', borderBottom: '1px solid var(--panel-border-soft)' }}>
        <div style={{ display: 'flex', gap: 2, flex: 1 }}>
          {(['routes', 'ships'] as const).map((t) => (
            <button
              key={t}
              className={`btn ${opsTab === t ? 'btn-primary' : ''}`}
              style={{ padding: '4px 12px', fontSize: 12 }}
              onClick={() => setOpsTab(t)}
              aria-pressed={opsTab === t}
            >
              {t === 'routes' ? '航线' : '船舶'}
            </button>
          ))}
        </div>
        {narrow && (
          <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setCollapsed(true)} aria-label="收起运营列表">
            <ChevronDown size={14} />
          </button>
        )}
      </div>

      <div className="scroll-thin" style={{ overflowY: 'auto' }}>
        {opsTab === 'routes' && routes.slice(0, 5).map((r) => {
          const active = selection.kind === 'route' && selection.id === r.id;
          return (
            <div
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => select({ kind: 'route', id: r.id })}
              onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'route', id: r.id })}
              style={{
                padding: '10px 14px', cursor: 'pointer', borderBottom: '1px solid var(--panel-border-soft)',
                background: active ? 'rgba(245,158,11,0.10)' : 'transparent',
                borderLeft: active ? '3px solid var(--select)' : '3px solid transparent',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                {STATUS_ICON[r.status]}
                <span style={{ fontWeight: 600, flex: 1 }}>{r.name}</span>
                <span className="label-dim num">{r.shipIds.length} 艘</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11.5 }}>
                <span className="label-dim">{r.statusText}</span>
                <span className="num label-dim">装载 {(r.avgLoad * 100).toFixed(0)}%</span>
              </div>
              <div className="progress" style={{ marginTop: 6 }}><div style={{ width: `${r.avgProgress * 100}%` }} /></div>
            </div>
          );
        })}
        {opsTab === 'ships' && ships.slice(0, 5).map((s) => {
          const active = selection.kind === 'ship' && selection.id === s.id;
          const st = shipStatusText(s);
          const t = SHIP_TYPE_BY_ID[s.typeId];
          return (
            <div
              key={s.id}
              role="button"
              tabIndex={0}
              onClick={() => { select({ kind: 'ship', id: s.id }); }}
              onKeyDown={(e) => e.key === 'Enter' && select({ kind: 'ship', id: s.id })}
              style={{
                padding: '10px 14px', cursor: 'pointer', borderBottom: '1px solid var(--panel-border-soft)',
                background: active ? 'rgba(245,158,11,0.10)' : 'transparent',
                borderLeft: active ? '3px solid var(--select)' : '3px solid transparent',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <span className={`dot ${st.kind === 'idle' ? 'idle' : st.kind}`} />
                <span style={{ fontWeight: 600, flex: 1 }}>{s.name}</span>
                <span className="label-dim">{t.shortName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11.5 }}>
                <span className="label-dim">{st.text}</span>
                <span className="num label-dim">
                  {s.nextPortId ? `→ ${PORT_BY_ID[s.nextPortId]?.name ?? ''}` : '—'}
                </span>
              </div>
              <div className="progress" style={{ marginTop: 6 }}><div style={{ width: `${s.progress * 100}%` }} /></div>
            </div>
          );
        })}
      </div>

      <button
        className="btn"
        style={{ margin: 8, justifyContent: 'center' }}
        onClick={() => setNavPanel(opsTab === 'routes' ? 'routes' : 'fleet')}
      >
        查看全部{opsTab === 'routes' ? `航线（${routes.length}）` : `船舶（${ships.length}）`}
      </button>
    </div>
  );
}

export const __opsIcons = { ChevronUp, Clock };
