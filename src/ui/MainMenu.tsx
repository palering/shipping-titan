/** 主菜单与生涯创建向导：集团名 / 总部港 / 创始资金 / 创始团队 */
import { useMemo, useState } from 'react';
import { useUiStore } from './store';
import { runtime } from './runtime';
import { PORTS, CAREER_FUND_TIERS, CAREER_PERKS } from '@/data/game-data';
import type { CareerSetup } from '@/domain/types';

const card: React.CSSProperties = {
  border: '1px solid var(--panel-border)', borderRadius: 6, padding: '10px 12px',
  cursor: 'pointer', transition: 'all 120ms',
};
const cardActive: React.CSSProperties = {
  ...card, borderColor: 'var(--accent)', background: 'rgba(45,212,191,0.10)',
};

export function MainMenu() {
  const stage = useUiStore((s) => s.appStage);
  const sessionStarted = useUiStore((s) => s.sessionStarted);
  if (stage !== 'menu') return null;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(8,13,16,0.55)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }}>
      {sessionStarted ? <ResumeOrNew /> : <Home />}
    </div>
  );
}

/** 已有进行中的游戏（从设置页回到菜单）：继续 or 重开 */
function ResumeOrNew() {
  const setAppStage = useUiStore((s) => s.setAppStage);
  const [fresh, setFresh] = useState(false);
  if (fresh) return <Home />;
  return (
    <div className="glass" style={{ padding: '28px 34px', borderRadius: 8, width: 420, textAlign: 'center' }}>
      <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>海运集团 · 模拟经营</div>
      <div className="label-dim" style={{ marginBottom: 18 }}>当前有一局进行中的游戏</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <button className="btn btn-primary" onClick={() => setAppStage('game')}>继续经营</button>
        <button className="btn" onClick={() => setFresh(true)}>开始新游戏</button>
      </div>
    </div>
  );
}

/** 主菜单首页：模式选择 */
function Home() {
  const [mode, setMode] = useState<'none' | 'career'>('none');
  if (mode === 'career') return <CareerWizard onBack={() => setMode('none')} />;
  return (
    <div className="glass" style={{ padding: '30px 38px', borderRadius: 8, width: 520 }}>
      <div style={{ textAlign: 'center', marginBottom: 22 }}>
        <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: 1 }}>海运集团 · 模拟经营</div>
        <div className="label-dim" style={{ marginTop: 6 }}>WebGPU 世界地图 · 确定性模拟 · 从一艘船到全球船队</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ContinueButton />
        <button className="btn btn-primary" style={{ padding: '14px 0', fontSize: 15 }} onClick={() => setMode('career')}>
          创建集团 · 从零开始
        </button>
        <div className="label-dim" style={{ textAlign: 'center', fontSize: 12, marginTop: -6 }}>
          命名集团、选择总部、招募创始团队，逐步开拓港口、订造船舶、创建航线
        </div>
        <SandboxButton />
      </div>
    </div>
  );
}

/** 检测到自动存档时显示：恢复到上次经营的局 */
function ContinueButton() {
  const hasSave = useUiStore((s) => s.hasSave);
  const setAppStage = useUiStore((s) => s.setAppStage);
  if (!hasSave) return null;
  return (
    <button
      className="btn btn-primary"
      style={{ padding: '14px 0', fontSize: 15 }}
      onClick={() => {
        runtime.host?.loadSlot('auto');
        useUiStore.getState().setSessionStarted(true);
        setAppStage('game');
      }}
    >
      继续经营 · 恢复上次存档
    </button>
  );
}

function SandboxButton() {
  const setAppStage = useUiStore((s) => s.setAppStage);
  return (
    <>
      <button
        className="btn"
        style={{ padding: '12px 0', marginTop: 6 }}
        onClick={() => { runtime.host?.newGame('sandbox'); useUiStore.getState().setSessionStarted(true); setAppStage('game'); }}
      >
        进入展示模式
      </button>
      <div className="label-dim" style={{ textAlign: 'center', fontSize: 12, marginTop: -4 }}>
        成熟集团开局：7 艘船、6 条航线，适合快速体验与测试
      </div>
    </>
  );
}

/** 生涯创建向导 */
function CareerWizard({ onBack }: { onBack: () => void }) {
  const setAppStage = useUiStore((s) => s.setAppStage);
  const [name, setName] = useState('');
  const [hq, setHq] = useState('sha');
  const [tier, setTier] = useState('steady');
  const [perk, setPerk] = useState('veteran');
  const valid = useMemo(() => name.trim().length >= 2, [name]);

  const start = () => {
    const setup: CareerSetup = { name: name.trim(), hqPortId: hq, fundTier: tier, perk };
    runtime.host?.newGame('career', setup);
    useUiStore.getState().setSessionStarted(true);
    setAppStage('game');
  };

  return (
    <div className="glass" style={{ padding: '24px 30px', borderRadius: 8, width: 560, maxHeight: '86vh', overflowY: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <button className="btn" style={{ padding: '4px 10px' }} onClick={onBack}>←</button>
        <div style={{ fontSize: 18, fontWeight: 700 }}>创建集团</div>
      </div>

      <div className="label-dim" style={{ marginBottom: 6 }}>集团名称</div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="例如：星澜海运集团（至少 2 字）"
        maxLength={16}
        style={{
          width: '100%', padding: '9px 12px', borderRadius: 6, fontSize: 14,
          background: 'rgba(20,28,32,0.7)', border: '1px solid var(--panel-border)', color: 'var(--text)', outline: 'none',
        }}
      />

      <div className="label-dim" style={{ margin: '14px 0 6px' }}>总部港（初始解锁，创始船停泊地）</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
        {PORTS.map((p) => (
          <div key={p.id} role="button" tabIndex={0}
            onClick={() => setHq(p.id)} onKeyDown={(e) => e.key === 'Enter' && setHq(p.id)}
            style={hq === p.id ? cardActive : card}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
            <div className="label-dim" style={{ fontSize: 11 }}>{'★'.repeat(p.level)}</div>
          </div>
        ))}
      </div>

      <div className="label-dim" style={{ margin: '14px 0 6px' }}>创始资金</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        {CAREER_FUND_TIERS.map((t) => (
          <div key={t.id} role="button" tabIndex={0}
            onClick={() => setTier(t.id)} onKeyDown={(e) => e.key === 'Enter' && setTier(t.id)}
            style={tier === t.id ? cardActive : card}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{t.name}</div>
            <div className="label-dim" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>{t.desc}</div>
          </div>
        ))}
      </div>

      <div className="label-dim" style={{ margin: '14px 0 6px' }}>创始团队</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        {CAREER_PERKS.map((p) => (
          <div key={p.id} role="button" tabIndex={0}
            onClick={() => setPerk(p.id)} onKeyDown={(e) => e.key === 'Enter' && setPerk(p.id)}
            style={perk === p.id ? cardActive : card}>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{p.name}</div>
            <div className="label-dim" style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.5 }}>{p.desc}</div>
          </div>
        ))}
      </div>

      <button
        className="btn btn-primary"
        disabled={!valid}
        style={{ width: '100%', padding: '12px 0', marginTop: 20, fontSize: 15 }}
        onClick={start}
      >
        {valid ? `以「${name.trim()}」启航` : '请输入集团名称（至少 2 字）'}
      </button>
    </div>
  );
}
