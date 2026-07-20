/** 覆盖层：阻断事件决策、消息记录、操作反馈、WebGPU 兼容性页、设备丢失 */
import React, { useEffect } from 'react';
import { AlertTriangle, X, Info, CheckCircle2, AlertCircle, Download } from 'lucide-react';
import { useUiStore } from './store';
import { runtime } from './runtime';
import { exportSaveFile } from '@/simulation/save';

/* ---------------- 阻断型事件 ---------------- */
export function EventModal() {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const eventModalId = useUiStore((s) => s.eventModalId);
  const setEventModalId = useUiStore((s) => s.setEventModalId);

  const blocking = snap?.events.find((e) => e.kind === 'blocking' && !e.resolved);
  useEffect(() => {
    if (blocking && !eventModalId) setEventModalId(blocking.id);
  }, [blocking?.id]);
  const ev = snap?.events.find((e) => e.id === (eventModalId ?? blocking?.id) && !e.resolved);
  if (!ev) return null;

  const choose = async (choiceId: string) => {
    const r = await runtime.host!.command('RESOLVE_EVENT', ev.id, { choiceId });
    pushToast(r.ok ? { kind: 'ok', text: '决策已执行' } : { kind: 'err', text: r.reason ?? '执行失败' });
    setEventModalId(null);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(10, 16, 20, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }} role="dialog" aria-modal="true" aria-label={ev.title}>
      <div className="glass anim-slide-up" style={{ width: 520, padding: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: '1px solid var(--panel-border-soft)' }}>
          <AlertTriangle size={18} color="var(--danger)" />
          <span style={{ fontSize: 15, fontWeight: 700 }}>{ev.title}</span>
        </div>
        <div style={{ padding: '14px 18px', lineHeight: 1.8, color: 'var(--text-dim)', fontSize: 13 }}>{ev.body}</div>
        <div style={{ padding: '0 18px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ev.choices?.map((c) => (
            <button key={c.id} className="btn" style={{ justifyContent: 'flex-start', padding: '10px 14px', textAlign: 'left' }} onClick={() => void choose(c.id)}>
              <span style={{ fontWeight: 600 }}>{c.label}</span>
              <span className="label-dim" style={{ marginLeft: 8, fontWeight: 400 }}>{c.hint}</span>
            </button>
          ))}
        </div>
        <div className="label-dim" style={{ padding: '0 18px 12px', fontSize: 11.5 }}>模拟已自动暂停，处理后恢复此前速度。</div>
      </div>
    </div>
  );
}

/* ---------------- 消息记录 ---------------- */
const MSG_ICON = {
  info: <Info size={13} color="var(--text-dim)" />,
  warn: <AlertCircle size={13} color="var(--warn)" />,
  danger: <AlertTriangle size={13} color="var(--danger)" />,
  success: <CheckCircle2 size={13} color="var(--ok)" />,
};

export function MessageLog() {
  const open = useUiStore((s) => s.messageLogOpen);
  const setOpen = useUiStore((s) => s.setMessageLogOpen);
  const snap = useUiStore((s) => s.snapshot);
  if (!open || !snap) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 80 }} onClick={() => setOpen(false)}>
      <div
        className="glass anim-slide-right"
        style={{ position: 'absolute', right: 24, top: 88, width: 380, maxHeight: '70vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid var(--panel-border-soft)' }}>
          <span style={{ fontWeight: 700 }}>消息与事件记录</span>
          <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setOpen(false)} aria-label="关闭消息记录"><X size={14} /></button>
        </div>
        <div className="scroll-thin" style={{ overflowY: 'auto', padding: '6px 0' }}>
          {snap.messages.map((m) => (
            <div key={m.id} style={{ display: 'flex', gap: 8, padding: '7px 14px', alignItems: 'flex-start', borderBottom: '1px solid rgba(220,230,232,0.06)' }}>
              <span style={{ marginTop: 2, flex: 'none' }}>{MSG_ICON[m.kind]}</span>
              <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                {m.text}
                <div className="label-dim" style={{ fontSize: 10.5, marginTop: 1 }}>第 {Math.floor(m.atMin / 1440) + 1} 天 {String(Math.floor((m.atMin % 1440) / 60)).padStart(2, '0')}:{String(Math.floor(m.atMin % 60)).padStart(2, '0')}</div>
              </div>
            </div>
          ))}
          {snap.messages.length === 0 && <div className="label-dim" style={{ padding: 14 }}>暂无消息</div>}
        </div>
      </div>
    </div>
  );
}

/* ---------------- 操作反馈 Toast ---------------- */
export function Toasts() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  useEffect(() => {
    if (toasts.length === 0) return;
    const t = setTimeout(() => dismiss(toasts[0].id), 3800);
    return () => clearTimeout(t);
  }, [toasts]);
  return (
    <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 95, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {toasts.map((t) => (
        <div key={t.id} className="glass anim-slide-up" style={{ padding: '9px 14px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, borderLeft: `3px solid ${t.kind === 'ok' ? 'var(--ok)' : t.kind === 'err' ? 'var(--danger)' : 'var(--accent)'}` }}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/* ---------------- WebGPU 兼容性页 ---------------- */
const ERROR_TEXT: Record<string, string> = {
  NO_WEBGPU_API: '当前浏览器不支持 WebGPU（navigator.gpu 不可用）',
  NO_ADAPTER: '未能获取 WebGPU 适配器（GPU 不受支持或被禁用）',
  NO_DEVICE: '无法创建 WebGPU 设备',
  NO_CONTEXT: '无法创建 WebGPU 画布上下文',
  INSECURE: 'WebGPU 需要 HTTPS 或 localhost 安全上下文',
};

export function CompatPage({ code }: { code: string | null }) {
  const [hasSave, setHasSave] = React.useState(false);
  useEffect(() => {
    void runtime.host?.listSaves().then((l) => setHasSave(l.length > 0));
  }, []);
  const doExport = async () => {
    const file = await runtime.host!.exportSlot('auto');
    if (!file) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(exportSaveFile(file));
    a.download = '海运集团存档_备份.json';
    a.click();
  };
  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(160deg, #10181d, #0d1418)' }}>
      <div className="glass" style={{ width: 560, padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <AlertTriangle size={26} color="var(--warn)" />
          <span style={{ fontSize: 18, fontWeight: 700 }}>无法启动：需要 WebGPU</span>
        </div>
        <p style={{ lineHeight: 1.9, color: 'var(--text-dim)', marginTop: 14 }}>
          本游戏的世界地图基于 WebGPU 渲染。{ERROR_TEXT[code ?? ''] ?? '初始化 WebGPU 失败'}。
        </p>
        <div className="glass-lighter" style={{ padding: 14, fontSize: 12.5, lineHeight: 2 }}>
          建议：<br />
          · 使用最新版 Chrome / Edge 113+、Firefox 141+ 或 Safari 26+；<br />
          · 确认浏览器已启用硬件加速；<br />
          · 通过 HTTPS 或 localhost 访问本页面；<br />
          · 远程桌面或部分虚拟机环境可能无法使用 GPU。
        </div>
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button className="btn btn-primary" onClick={() => location.reload()}>重试</button>
          {hasSave && <button className="btn" onClick={() => void doExport()}><Download size={13} /> 导出本地存档</button>}
        </div>
      </div>
    </div>
  );
}

/* ---------------- 设备丢失 ---------------- */
export function DeviceLostOverlay() {
  const deviceState = useUiStore((s) => s.deviceState);
  if (deviceState !== 'lost' && deviceState !== 'recovering' && deviceState !== 'failed') return null;
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(10, 16, 20, 0.6)', zIndex: 85, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="glass" style={{ padding: 26, width: 440, textAlign: 'center' }}>
        {deviceState === 'failed' ? (
          <>
            <AlertTriangle size={24} color="var(--danger)" />
            <div style={{ fontSize: 16, fontWeight: 700, marginTop: 10 }}>渲染设备无法恢复</div>
            <p className="label-dim" style={{ lineHeight: 1.8, marginTop: 8 }}>GPU 设备丢失且恢复失败。游戏进度已自动保存，可刷新页面重试。</p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 12 }}>
              <button className="btn btn-primary" onClick={() => location.reload()}>刷新页面</button>
            </div>
          </>
        ) : (
          <>
            <div className="num" style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>渲染设备丢失，正在恢复…</div>
            <p className="label-dim" style={{ marginTop: 8 }}>模拟已暂停，恢复后自动继续。</p>
          </>
        )}
      </div>
    </div>
  );
}
