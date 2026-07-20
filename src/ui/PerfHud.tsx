/** 性能监视器：帧率/帧耗时/内存/模拟核心心跳/实体规模，可在设置面板开关（localStorage 持久化） */
import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { useUiStore } from './store';
import { runtime } from './runtime';

interface PerfData {
  frameMs: number;
  heapMb: number | null;
  heapLimitMb: number | null;
  snapAgeMs: number | null;
  snapKb: number;
  shipCount: number;
  routeCount: number;
  msgCount: number;
  speed: number;
}

export function PerfHud() {
  const show = useUiStore((s) => s.showPerf);
  const fps = useUiStore((s) => s.fps);
  const [perf, setPerf] = useState<PerfData | null>(null);

  useEffect(() => {
    if (!show) return;
    const timer = setInterval(() => setPerf(runtime.getPerf()), 500);
    return () => clearInterval(timer);
  }, [show]);

  if (!show) return null;

  const frameMs = perf?.frameMs ?? 16.7;
  const fpsColor = fps >= 50 ? 'var(--ok)' : fps >= 30 ? 'var(--warn)' : 'var(--danger)';
  const heap = perf?.heapMb ?? null;
  const heapPct = heap != null && perf?.heapLimitMb ? heap / perf.heapLimitMb : null;
  const heapColor = heapPct == null ? 'var(--text-dim)' : heapPct < 0.5 ? 'var(--ok)' : heapPct < 0.75 ? 'var(--warn)' : 'var(--danger)';
  const age = perf?.snapAgeMs ?? null;
  const ageColor = age == null ? 'var(--text-dim)' : age < 600 ? 'var(--ok)' : age < 1500 ? 'var(--warn)' : 'var(--danger)';

  const row = (label: string, value: string, color = 'var(--text-dim)') => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 11, lineHeight: 1.7 }}>
      <span className="label-dim">{label}</span>
      <span className="num" style={{ color }}>{value}</span>
    </div>
  );

  return (
    <div
      className="glass"
      style={{ position: 'absolute', top: 108, right: 24, padding: '8px 12px', minWidth: 168, pointerEvents: 'auto', zIndex: 20 }}
      title="性能监视器（在「设置」面板可关闭）"
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
        <Activity size={11} style={{ color: 'var(--select)' }} />
        <span className="label-dim" style={{ fontSize: 10.5, letterSpacing: 0.5 }}>性能监视</span>
      </div>
      {row('帧率', `${fps} FPS · ${frameMs.toFixed(1)}ms`, fpsColor)}
      {row('JS 堆内存', heap != null ? `${heap.toFixed(0)} MB` : '不支持', heapColor)}
      {row('核心心跳', age != null ? `${age < 1000 ? `${Math.round(age)}ms` : `${(age / 1000).toFixed(1)}s`}前` : '—', ageColor)}
      {row('快照体积', perf ? `${perf.snapKb.toFixed(0)} KB` : '—')}
      {row('实体', `${perf?.shipCount ?? 0} 船 · ${perf?.routeCount ?? 0} 线 · ${perf?.msgCount ?? 0} 消息`)}
      {row('模拟速度', `${perf?.speed ?? 0}×`)}
    </div>
  );
}
