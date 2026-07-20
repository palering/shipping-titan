/** 顶部三个功能模块：集团、经营资源、时间 */
import React, { useEffect, useRef, useState } from 'react';
import { Anchor, Fuel, Gauge, Leaf, Bell, Pause, Play, ChevronsRight, ChevronRight, TrendingDown, TrendingUp, Ship } from 'lucide-react';
import { useUiStore } from './store';
import { runtime } from './runtime';
import { fmtMoney, fmtSignedMoney } from '@/simulation/calc';
import { COMPANY_LEVELS, PORT_BY_ID, EPOCH_MS } from '@/data/game-data';

/** 数值变化方向提示 */
function useFlash(value: number): 'up' | 'down' | null {
  const prev = useRef(value);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);
  useEffect(() => {
    if (value > prev.current + 0.001) setFlash('up');
    else if (value < prev.current - 0.001) setFlash('down');
    prev.current = value;
    if (value !== prev.current) {
      const t = setTimeout(() => setFlash(null), 900);
      return () => clearTimeout(t);
    }
  }, [value]);
  return flash;
}

function GroupLogo() {
  return (
    <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
      <rect x="2" y="2" width="32" height="32" rx="5" fill="rgba(45,212,191,0.14)" stroke="rgba(45,212,191,0.5)" />
      <path d="M18 7 v14 M18 21 c-5 0 -8 -3 -8.5 -7 M18 21 c5 0 8 -3 8.5 -7" stroke="#2dd4bf" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <circle cx="18" cy="6.5" r="2.3" fill="none" stroke="#2dd4bf" strokeWidth="2" />
      <path d="M8 26 c2 2 4 2 6 0 c2 2 4 2 6 0 c2 2 4 2 6 0" stroke="#2dd4bf" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}

export function TopGroupModule() {
  const snap = useUiStore((s) => s.snapshot);
  const setNavPanel = useUiStore((s) => s.setNavPanel);
  if (!snap) return null;
  const c = snap.company;
  const hq = PORT_BY_ID[c.hqPortId];
  return (
    <div className="glass" style={{ position: 'absolute', top: 24, left: 24, padding: '12px 16px', display: 'flex', gap: 12, alignItems: 'center', maxWidth: 320 }}>
      <GroupLogo />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: 0.2, whiteSpace: 'nowrap' }}>{c.name}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
          <button
            className="label-dim"
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3 }}
            onClick={() => runtime.focusSelection({ kind: 'port', id: c.hqPortId })}
            title="定位总部港口"
          >
            总部 · {hq.name}
          </button>
          <span className="badge info">{COMPANY_LEVELS[c.level]}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
          <span className="label-dim">声誉</span>
          <div className="progress" style={{ width: 90 }}><div style={{ width: `${c.reputation}%` }} /></div>
          <span className="num" style={{ fontSize: 12 }}>{Math.round(c.reputation)}</span>
        </div>
        {snap.quest && (
          <button
            className="label-dim"
            style={{ background: 'none', border: 'none', padding: 0, marginTop: 6, cursor: 'pointer', textAlign: 'left', fontSize: 11, color: 'var(--select)' }}
            onClick={() => setNavPanel('map')}
            title={`${snap.quest.desc}（点击查看详情）`}
          >
            ▸ 目标 {snap.quest.doneCount + 1}/{snap.quest.totalCount}：{snap.quest.title}
          </button>
        )}
      </div>
      <button className="icon-btn" aria-label="公司概况" title="公司概况" onClick={() => setNavPanel('finance')} style={{ alignSelf: 'flex-start' }}>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

function ResSeg({ label, value, sub, onClick, numeric, trend }: { label: string; value: string; sub?: React.ReactNode; onClick: () => void; numeric?: number; trend?: number }) {
  const flash = useFlash(numeric ?? 0);
  return (
    <button className="seg" onClick={onClick} style={{ background: 'none', border: 'none', color: 'inherit', textAlign: 'left' }}>
      <span className="label-dim" style={{ whiteSpace: 'nowrap' }}>{label}</span>
      <span className={`num ${flash ? `flash-${flash}` : ''}`} style={{ fontSize: 14.5, fontWeight: 600, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {value}
        {trend != null && (trend >= 0 ? <TrendingUp size={13} color="var(--ok)" /> : <TrendingDown size={13} color="var(--danger)" />)}
      </span>
      {sub && <span style={{ fontSize: 11, color: 'var(--text-faint)', whiteSpace: 'nowrap' }}>{sub}</span>}
    </button>
  );
}

export function TopResourcesModule() {
  const snap = useUiStore((s) => s.snapshot);
  if (!snap) return null;
  const c = snap.company;
  const creditAvail = c.creditLine - c.creditUsed;
  const emissionPct = Math.max(0, 100 - (c.emissionUsedT / c.emissionCapT) * 100);
  return (
    <div className="glass" style={{ position: 'absolute', top: 24, left: '50%', transform: 'translateX(-50%)', display: 'flex', padding: '4px 6px', alignItems: 'stretch' }}>
      <ResSeg label="现金" value={fmtMoney(c.cash)} numeric={c.cash} onClick={() => useUiStore.getState().setNavPanel('finance')} />
      <ResSeg label="净现金流 · 7日" value={fmtSignedMoney(c.netFlow7d)} numeric={c.netFlow7d} trend={c.netFlow7d} onClick={() => useUiStore.getState().setNavPanel('finance')} />
      <ResSeg label="可用信用" value={fmtMoney(creditAvail)} numeric={creditAvail} onClick={() => useUiStore.getState().setNavPanel('finance')} />
      <ResSeg label="船队运力" value={fmtCap(c.fleetCapacity)} sub={`${snap.ships.length} 艘在役`} numeric={c.fleetCapacity} onClick={() => useUiStore.getState().setNavPanel('fleet')} />
      <ResSeg label="燃油指数" value={`$${snap.fuelIndex}/t`} numeric={snap.fuelIndex} sub={<><Fuel size={10} style={{ display: 'inline' }} /> 低硫船燃</>} onClick={() => useUiStore.getState().setNavPanel('market')} />
      <ResSeg label="排放额度" value={`${emissionPct.toFixed(0)}%`} numeric={emissionPct} sub={<><Leaf size={10} style={{ display: 'inline' }} /> 合规{emissionPct > 25 ? '良好' : '紧张'}</>} onClick={() => useUiStore.getState().setNavPanel('finance')} />
    </div>
  );
}

function fmtCap(v: number): string {
  if (v >= 10000) return `${(v / 10000).toFixed(1)} 万`;
  return `${v}`;
}

export function TopTimeModule() {
  const snap = useUiStore((s) => s.snapshot);
  const clockMinutes = useUiStore((s) => s.clockMinutes);
  const setMessageLogOpen = useUiStore((s) => s.setMessageLogOpen);
  if (!snap) return null;
  const date = new Date(EPOCH_MS + clockMinutes * 60000);
  const dateStr = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  const clockStr = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
  const pending = snap.events.filter((e) => !e.resolved && e.kind === 'blocking').length;
  const newsCount = snap.messages.filter((m) => m.kind === 'warn' || m.kind === 'danger').length;

  const setSpeed = (speed: number) => {
    void runtime.host?.command('SET_TIME_SPEED', undefined, { speed });
  };
  const speedBtn = (v: number, label: React.ReactNode, title: string, active: boolean) => (
    <button
      className={`icon-btn ${active ? 'active' : ''}`}
      onClick={() => setSpeed(v)}
      aria-label={title}
      title={title}
      style={{ width: 32, height: 30, fontSize: 12, fontWeight: 600 }}
    >
      {label}
    </button>
  );
  return (
    <div className="glass" style={{ position: 'absolute', top: 24, right: 24, padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ textAlign: 'right' }}>
        <div className="num" style={{ fontSize: 14, fontWeight: 600 }}>{dateStr}</div>
        <div className="num label-dim" style={{ fontSize: 12 }}>{clockStr} · 第 {snap.day + 1} 天</div>
      </div>
      <div style={{ display: 'flex', gap: 2, background: 'rgba(30,40,45,0.5)', borderRadius: 4, padding: 2 }}>
        {speedBtn(0, <Pause size={14} />, '暂停', snap.paused)}
        {speedBtn(1, <Play size={14} />, '1 倍速', !snap.paused && snap.speed === 1)}
        {speedBtn(2, <span className="num">2×</span>, '2 倍速', !snap.paused && snap.speed === 2)}
        {speedBtn(4, <span className="num">4×</span>, '4 倍速', !snap.paused && snap.speed === 4)}
      </div>
      <button
        className="icon-btn"
        style={{ position: 'relative', width: 34, height: 32 }}
        aria-label={`消息与事件，${pending + newsCount} 条待处理`}
        title="消息与事件"
        onClick={() => setMessageLogOpen(true)}
      >
        <Bell size={16} />
        {pending + newsCount > 0 && (
          <span
            className="num"
            style={{
              position: 'absolute', top: -4, right: -6, minWidth: 17, height: 17, borderRadius: 8,
              background: pending > 0 ? 'var(--danger)' : 'var(--warn)', color: '#1a1a1a',
              fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px',
            }}
          >
            {pending + newsCount}
          </span>
        )}
      </button>
    </div>
  );
}

/** 占位避免未使用告警 */
export const __icons = { Anchor, Gauge, ChevronsRight, Ship };
