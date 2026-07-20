/**
 * Copilot 入口：左下角悬浮按钮 + 面板。
 * 为后续 AI Agent 接入提供：状态展示、能力清单、配置入口。
 * 当前已就绪：浏览器内本地接口（window.__game），供自动化与 AI 代理直接游玩。
 */
import { useState } from 'react';
import { Bot, X, CheckCircle2, CircleDashed, KeyRound, Terminal } from 'lucide-react';
import { useUiStore } from './store';

const CAPABILITIES = [
  { name: '经营诊断', desc: 'summary() 现金 / 船队 / 航线 / 在建', ready: true },
  { name: '港口开拓与航线管理', desc: 'unlock / createRoute / editRoute / deleteRoute', ready: true },
  { name: '船队调度', desc: 'assign / assignFleet / order / setShipSpeed', ready: true },
  { name: '金融操作', desc: 'cmd TAKE_LOAN / REPAY_LOAN', ready: true },
  { name: '远程 AI 代理', desc: '配置模型服务后由 AI 自主经营', ready: false },
];

export function CopilotWidget() {
  const [open, setOpen] = useState(false);
  const hasSnap = useUiStore((s) => !!s.snapshot);
  const appStage = useUiStore((s) => s.appStage);
  const [endpoint, setEndpoint] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [saved, setSaved] = useState(false);

  if (!hasSnap || appStage !== 'game') return null;

  return (
    <>
      {/* 悬浮按钮 */}
      <button
        onClick={() => setOpen(!open)}
        title="Copilot · AI 经营助手"
        style={{
          position: 'fixed', left: 14, bottom: 14, zIndex: 40,
          width: 44, height: 44, borderRadius: '50%',
          background: open ? 'var(--accent)' : 'rgba(18,26,30,0.88)',
          border: '1px solid var(--panel-border)', color: open ? '#0b0f10' : 'var(--accent)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'pointer', backdropFilter: 'blur(8px)',
          boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
          transition: 'background 0.15s, color 0.15s',
        }}
      >
        <Bot size={22} />
      </button>

      {/* 面板 */}
      {open && (
        <div className="glass" style={{
          position: 'fixed', left: 14, bottom: 68, zIndex: 40, width: 320,
          borderRadius: 10, overflow: 'hidden', animation: 'slideUp 0.18s ease',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--panel-border)' }}>
            <Bot size={16} style={{ color: 'var(--accent)' }} />
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>Copilot · AI 经营助手</span>
            <span style={{ flex: 1 }} />
            <button className="btn" style={{ padding: 2 }} onClick={() => setOpen(false)}><X size={14} /></button>
          </div>
          <div style={{ padding: 14, maxHeight: 380, overflowY: 'auto' }} className="scroll-thin">
            {/* 状态 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, fontSize: 12.5 }}>
              <span className="label-dim">本地控制接口</span>
              <span className="badge ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={11} /> 已就绪</span>
              <span className="label-dim" style={{ marginLeft: 8 }}>远程代理</span>
              <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><CircleDashed size={11} /> 未接入</span>
            </div>

            {/* 能力清单 */}
            <div className="label-dim" style={{ marginBottom: 5 }}>能力清单</div>
            {CAPABILITIES.map((c) => (
              <div key={c.name} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0', fontSize: 12 }}>
                <span style={{ color: c.ready ? 'var(--ok)' : 'var(--text-faint)', marginTop: 1 }}>
                  {c.ready ? <CheckCircle2 size={12} /> : <CircleDashed size={12} />}
                </span>
                <div>
                  <div style={{ fontWeight: 500 }}>{c.name}</div>
                  <div className="label-dim" style={{ fontSize: 11 }}>{c.desc}</div>
                </div>
              </div>
            ))}

            {/* 配置 */}
            <div className="label-dim" style={{ margin: '10px 0 5px', display: 'flex', alignItems: 'center', gap: 5 }}>
              <KeyRound size={12} /> 远程代理配置（预留）
            </div>
            <input
              className="input" style={{ width: '100%', marginBottom: 6, fontSize: 12 }} placeholder="模型服务地址（如 https://api.example.com）"
              value={endpoint} onChange={(e) => setEndpoint(e.target.value)}
            />
            <input
              className="input" style={{ width: '100%', marginBottom: 6, fontSize: 12 }} placeholder="API Key" type="password"
              value={apiKey} onChange={(e) => setApiKey(e.target.value)}
            />
            <button
              className="btn btn-primary" style={{ width: '100%' }}
              disabled={!endpoint}
              onClick={() => { setSaved(true); setTimeout(() => setSaved(false), 1500); }}
            >
              {saved ? '已保存配置' : '保存配置（接入后生效）'}
            </button>

            {/* 开发者入口 */}
            <div className="label-dim" style={{ marginTop: 10, fontSize: 11, lineHeight: 1.6, display: 'flex', gap: 5 }}>
              <Terminal size={12} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>本地接口暴露于 <code style={{ color: 'var(--accent)' }}>window.__game</code>：浏览器控制台或自动化探针可直接调用，与玩家操作完全同权。</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
