/** 世界地图画布：WebGPU 渲染、指针交互、DOM 标注层、港口卡片与地图控件 */
import React, { useEffect, useRef, useState } from 'react';
import { Plus, Minus, RotateCcw, LocateFixed } from 'lucide-react';
import { runtime } from './runtime';
import { useUiStore } from './store';
import { pick } from '@/rendering/picking';
import { PORT_BY_ID, RISK_ZONES, PORT_UNLOCK_COST } from '@/data/game-data';
import { GOOD_BY_ID } from '@/data/goods';
import { fmtEta, fmtMoney } from '@/simulation/calc';
import type { Selection } from '@/domain/types';

export function MapCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const setHover = useUiStore((s) => s.setHover);
  const select = useUiStore((s) => s.select);
  const hoverRef = useRef<Selection>({ kind: 'none' });
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; sel: Selection } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    void runtime.init(canvas).then((ok) => setReady(ok));
    const ro = new ResizeObserver(() => {
      const r = wrapRef.current!.getBoundingClientRect();
      runtime.renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
    });
    ro.observe(wrapRef.current!);
    const r = wrapRef.current!.getBoundingClientRect();
    runtime.renderer.resize(r.width, r.height, window.devicePixelRatio || 1);
    return () => { ro.disconnect(); runtime.dispose(); };
  }, []);

  const doPick = (e: React.PointerEvent | React.MouseEvent): Selection => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return pick(runtime.renderer.camera, e.clientX - rect.left, e.clientY - rect.top, { ships: runtime.shipPickPositions() });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.moved) {
        runtime.renderer.camera.pan(dx, dy);
        dragRef.current = { x: e.clientX, y: e.clientY, moved: true };
      }
      return;
    }
    // 悬停拾取（每帧一次足够）
    const sel = doPick(e);
    if (JSON.stringify(sel) !== JSON.stringify(hoverRef.current)) {
      hoverRef.current = sel;
      setHover(sel);
    }
    if (sel.kind !== 'none') setHoverTip({ x: e.clientX, y: e.clientY, sel });
    else setHoverTip(null);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d && !d.moved) {
      const sel = doPick(e);
      if (sel.kind === 'none') {
        select({ kind: 'none' });
      } else if (sel.kind === 'event') {
        // 风险区点击：仅提示
        const zid = (sel as { id: string }).id.replace('risk:', '');
        const z = RISK_ZONES.find((r) => r.id === zid);
        if (z) useUiStore.getState().pushToast({ kind: 'info', text: `${z.name}：${z.kind === 'piracy' ? '海盗活动' : '恶劣天气'}风险区，途经船舶将减速` });
      } else {
        select(sel);
      }
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * 0.0012);
    runtime.renderer.camera.zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const sel = doPick(e);
    if (sel.kind !== 'none' && sel.kind !== 'event') {
      select(sel);
      runtime.focusSelection(sel);
    }
  };

  const snap = useUiStore((s) => s.snapshot);
  const hover = useUiStore((s) => s.hover);
  const cursor = dragRef.current?.moved ? 'grabbing' : hover.kind !== 'none' ? 'pointer' : 'grab';

  return (
    <div ref={wrapRef} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', cursor, touchAction: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { setHover({ kind: 'none' }); setHoverTip(null); hoverRef.current = { kind: 'none' }; }}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        aria-label="世界地图"
      />
      {ready && <LabelsLayer />}
      {ready && <PortCard />}
      {ready && <MapControls />}
      {hoverTip && snap && <HoverTooltip tip={hoverTip} />}
    </div>
  );
}

/* ---------------- 悬停提示 ---------------- */
function HoverTooltip({ tip }: { tip: { x: number; y: number; sel: Selection } }) {
  const snap = useUiStore((s) => s.snapshot)!;
  const sel = tip.sel;
  let title = '';
  let lines: string[] = [];
  if (sel.kind === 'ship') {
    const s = snap.ships.find((q) => q.id === sel.id);
    if (!s) return null;
    title = s.name;
    lines = [
      `${PORT_BY_ID[s.lastPortId ?? '']?.name ?? '—'} → ${PORT_BY_ID[s.nextPortId ?? '']?.name ?? '—'}`,
      `航速 ${s.speedKn.toFixed(1)} 节 · 预计到港 ${fmtEta(s.etaMin)}`,
    ];
  } else if (sel.kind === 'port') {
    const p = PORT_BY_ID[sel.id];
    title = p.name;
    lines = [`${p.level} 级港口 · 效率 ${(p.efficiency * 100).toFixed(0)}%`];
  } else if (sel.kind === 'route') {
    const r = snap.routes.find((q) => q.id === sel.id);
    if (!r) return null;
    title = r.name;
    lines = [r.statusText, `装载率 ${(r.avgLoad * 100).toFixed(0)}%`];
  } else if (sel.kind === 'event') {
    const z = RISK_ZONES.find((r) => `risk:${r.id}` === sel.id);
    if (!z) return null;
    title = z.name;
    lines = ['途经船舶减速'];
  } else return null;
  return (
    <div
      className="glass"
      style={{
        position: 'fixed', left: tip.x + 14, top: tip.y + 10, padding: '7px 11px',
        pointerEvents: 'none', zIndex: 60, fontSize: 12, maxWidth: 260,
      }}
    >
      <div style={{ fontWeight: 700 }}>{title}</div>
      {lines.map((l, i) => <div key={i} className="label-dim" style={{ marginTop: 1 }}>{l}</div>)}
    </div>
  );
}

/* ---------------- DOM 标注层 ---------------- */
function LabelsLayer() {
  const layerRef = useRef<HTMLDivElement>(null);
  const labelsOn = useUiStore((s) => s.layers.labels);
  const snap = useUiStore((s) => s.snapshot);
  const selection = useUiStore((s) => s.selection);

  useEffect(() => {
    let raf = 0;
    const ports = Object.values(PORT_BY_ID);
    const els = new Map<string, HTMLDivElement>();
    const layer = layerRef.current!;
    for (const p of ports) {
      const el = document.createElement('div');
      el.className = 'map-label';
      el.textContent = p.name;
      layer.appendChild(el);
      els.set(p.id, el);
    }
    const occupied: { x: number; y: number; w: number; h: number }[] = [];
    const update = () => {
      raf = requestAnimationFrame(update);
      const cam = runtime.renderer.camera;
      const scale = cam.cam.scale;
      const show = useUiStore.getState().layers.labels;
      occupied.length = 0;
      const sorted = [...ports].sort((a, b) => b.level - a.level);
      const sel = useUiStore.getState().selection;
      for (const p of sorted) {
        const el = els.get(p.id)!;
        const isSel = sel.kind === 'port' && sel.id === p.id;
        const visible = show && (p.level >= 4 || scale > 5 || isSel || (p.level >= 3 && scale > 3.2));
        if (!visible) { el.style.display = 'none'; continue; }
        const sp = cam.worldToScreen(p.x, p.y);
        if (sp.x < -60 || sp.x > cam.viewport.w + 60 || sp.y < -30 || sp.y > cam.viewport.h + 30) { el.style.display = 'none'; continue; }
        const w = el.offsetWidth || 50, h = 16;
        const box = { x: sp.x + 8, y: sp.y - h / 2, w, h };
        const hit = !isSel && occupied.some((o) => !(box.x + box.w < o.x || o.x + o.w < box.x || box.y + box.h < o.y || o.y + o.h < box.y));
        if (hit) { el.style.display = 'none'; continue; }
        occupied.push(box);
        el.style.display = 'block';
        el.style.transform = `translate(${box.x}px, ${box.y}px)`;
        el.style.opacity = scale > 3 ? '1' : '0.75';
        el.style.color = isSel ? 'var(--select)' : '';
        el.style.fontWeight = isSel ? '700' : '';
      }
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, []);

  void snap; void selection;
  // 单一返回分支：避免 labels 开关时重建容器导致已注册的标签元素丢失
  return <div ref={layerRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: labelsOn ? 'block' : 'none' }} />;
}

/* ---------------- 港口悬浮卡片 ---------------- */
/** 生涯模式：开拓港口挂靠权 */
function UnlockPortButton({ portId, cost }: { portId: string; cost: number }) {
  const pushToast = useUiStore((s) => s.pushToast);
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ marginTop: 10 }}>
      <div className="label-dim" style={{ fontSize: 12, marginBottom: 6 }}>
        尚未开拓挂靠权——该港口不能用于航线规划
      </div>
      <button
        className="btn btn-select"
        style={{ width: '100%' }}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await runtime.host?.command('UNLOCK_PORT', portId);
          setBusy(false);
          if (r && !r.ok) pushToast({ kind: 'err', text: r.reason ?? '开拓失败' });
        }}
      >
        开拓挂靠权 · {fmtMoney(cost)}
      </button>
    </div>
  );
}

function PortCard() {
  const selection = useUiStore((s) => s.selection);
  const snap = useUiStore((s) => s.snapshot);
  const select = useUiStore((s) => s.select);
  const setNavPanel = useUiStore((s) => s.setNavPanel);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = requestAnimationFrame(update);
      const el = cardRef.current;
      if (!el) return;
      const sel = useUiStore.getState().selection;
      if (sel.kind !== 'port') return;
      const p = PORT_BY_ID[sel.id];
      if (!p) return;
      const sp = runtime.renderer.camera.worldToScreen(p.x, p.y);
      const { w, h } = runtime.renderer.camera.viewport;
      const cw = el.offsetWidth || 250;
      const left = Math.min(Math.max(12, sp.x + 16), w - cw - 12);
      const top = Math.min(Math.max(80, sp.y - 30), h - 220);
      el.style.transform = `translate(${left}px, ${top}px)`;
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (selection.kind !== 'port' || !snap) return null;
  const p = PORT_BY_ID[selection.id];
  if (!p) return null;
  const ps = snap.ports.find((q) => q.id === p.id);
  const isHq = snap.company.hqPortId === p.id;
  const congested = ps?.congestion;

  return (
    <div ref={cardRef} className="glass anim-fade-in" style={{ position: 'absolute', left: 0, top: 0, width: 252, padding: 12, zIndex: 40 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: 700, fontSize: 13.5 }}>{p.name}</span>
        <div style={{ display: 'flex', gap: 4 }}>
          {isHq && <span className="badge info">总部</span>}
          <span className="badge">{p.level} 级港</span>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8, fontSize: 12 }}>
        <div><span className="label-dim">效率</span><div className="num">{(p.efficiency * 100).toFixed(0)}%</div></div>
        <div><span className="label-dim">状态</span><div>{congested ? <span className="badge warn">拥堵</span> : <span className="badge ok">通畅</span>}</div></div>
        <div><span className="label-dim">在泊船舶</span><div className="num">{ps?.shipsAtPort ?? 0} 艘</div></div>
        <div><span className="label-dim">关系</span><div>{isHq ? '集团总部' : p.hasYard ? '合作船厂' : '普通挂靠'}</div></div>
      </div>
      <div style={{ marginTop: 8, fontSize: 12 }} className="label-dim">
        {ps && ps.produces.length > 0 && (
          <div style={{ marginBottom: 3 }}>
            产业输出：{ps.produces.map((e) => `${GOOD_BY_ID[e.good]?.name ?? e.good}${'●'.repeat(Math.min(3, e.level))}`).join('、')}
          </div>
        )}
        {ps && ps.consumes.length > 0 && (
          <div>
            进口需求：{ps.consumes.map((e) => `${GOOD_BY_ID[e.good]?.name ?? e.good}${'○'.repeat(Math.min(3, e.level))}`).join('、')}
          </div>
        )}
      </div>
      {snap.career && ps && !ps.unlocked ? (
        <UnlockPortButton portId={p.id} cost={PORT_UNLOCK_COST[p.level] ?? 6_000_000} />
      ) : (
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <button className="btn" style={{ flex: 1 }} onClick={() => setNavPanel('market')}>查看详情</button>
          <button className="btn" onClick={() => select({ kind: 'none' })}>关闭</button>
        </div>
      )}
    </div>
  );
}

/* ---------------- 地图控件 ---------------- */
function MapControls() {
  const selection = useUiStore((s) => s.selection);
  const zoom = (f: number) => {
    const cam = runtime.renderer.camera;
    cam.zoomAt(cam.viewport.w / 2, cam.viewport.h / 2, f);
  };
  return (
    <div className="glass" style={{ position: 'absolute', right: 24, bottom: 24, display: 'flex', flexDirection: 'column', padding: 4, gap: 2 }}>
      <button className="icon-btn" onClick={() => zoom(1.4)} aria-label="放大" title="放大"><Plus size={16} /></button>
      <button className="icon-btn" onClick={() => zoom(1 / 1.4)} aria-label="缩小" title="缩小"><Minus size={16} /></button>
      <button className="icon-btn" onClick={() => runtime.renderer.camera.resetView()} aria-label="复位视角" title="复位视角"><RotateCcw size={15} /></button>
      <button
        className="icon-btn"
        disabled={selection.kind === 'none' || selection.kind === 'event'}
        onClick={() => runtime.focusSelection(selection)}
        aria-label="定位选中对象"
        title="定位选中对象"
        style={{ opacity: selection.kind === 'none' ? 0.4 : 1 }}
      >
        <LocateFixed size={15} />
      </button>
    </div>
  );
}
