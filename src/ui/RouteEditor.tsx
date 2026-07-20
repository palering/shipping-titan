/** 航线创建 / 编辑器：航线即挂港循环序列——船按序列单向循环行驶，末站后自动回到首站。
 *  一切运行模式都是序列内容的差异：点对点 [A,B]、环线 [A,B,C]、折返班轮 [A,B,C,B]、局部回环 [A,B,A,C]…… */
import { useState } from 'react';
import { useUiStore } from './store';
import { runtime } from './runtime';
import { PORT_BY_ID, ROUTE_CREATE_FEE, ROUTE_EDIT_FEE, portLink } from '@/data/game-data';
import { fmtMoney } from '@/simulation/calc';
import type { RouteSnap } from '@/domain/types';

const MAX_STOPS = 12;

export function RouteEditor({ editRoute, onDone }: { editRoute?: RouteSnap; onDone: () => void }) {
  const snap = useUiStore((s) => s.snapshot);
  const pushToast = useUiStore((s) => s.pushToast);
  const [chain, setChain] = useState<string[]>(editRoute ? [...editRoute.portIds] : []);
  const [name, setName] = useState(editRoute?.name ?? '');
  const [busy, setBusy] = useState(false);
  if (!snap) return null;
  const unlocked = snap.ports.filter((p) => p.unlocked).map((p) => p.id);

  // 航程：序列各段 + 末站→首站闭合段
  let totalNm = 0;
  let broken = false;
  if (chain.length >= 2) {
    for (let i = 1; i <= chain.length; i++) {
      const link = portLink(chain[i - 1], chain[i % chain.length]);
      if (!link) { broken = true; break; }
      totalNm += link.distNm;
    }
  }
  const distinct = new Set(chain).size;
  const firstName = chain.length ? PORT_BY_ID[chain[0]].name : '';
  const autoName = chain.length >= 2 ? routeSeqLabel(chain) : '';

  const chainChanged = editRoute
    ? chain.length !== editRoute.portIds.length || chain.some((p, i) => p !== editRoute.portIds[i])
    : true;
  const nameChanged = editRoute ? name.trim() !== editRoute.name && name.trim().length > 0 : true;
  const fee = editRoute ? (chainChanged ? ROUTE_EDIT_FEE : 0) : ROUTE_CREATE_FEE;
  const valid = chain.length >= 2 && distinct >= 2 && !broken;
  const canSubmit = valid && !busy && snap.company.cash >= fee
    && (editRoute ? (chainChanged || nameChanged) : true);

  /** 追加挂港：允许重复选同一港表达折返/回环，但不允许与上一站相同 */
  const append = (pid: string) => {
    setChain((c) => {
      if (c.length >= MAX_STOPS) return c;
      if (c[c.length - 1] === pid) return c;
      return [...c, pid];
    });
  };
  const removeAt = (idx: number) => setChain((c) => c.filter((_, i) => i !== idx));
  /** 镜像返程：中间港逆序追加——[A,B,C] → [A,B,C,B]（即 ABCBA 折返班轮） */
  const mirrorReturn = () => {
    setChain((c) => {
      if (c.length < 3) return c;
      const mirror = c.slice(1, -1).reverse();
      const next = [...c, ...mirror];
      return next.length <= MAX_STOPS ? next : c;
    });
  };
  const headTailDup = chain.length > 2 && chain[0] === chain[chain.length - 1];

  const submit = async () => {
    setBusy(true);
    const r = editRoute
      ? await runtime.host?.command('EDIT_ROUTE', editRoute.id, {
          portIds: chainChanged ? chain : undefined,
          name: name.trim() !== editRoute.name ? name.trim() : undefined,
        })
      : await runtime.host?.command('CREATE_ROUTE', undefined, {
          portIds: chain, name: name.trim() || undefined,
        });
    setBusy(false);
    if (!r) return;
    if (!r.ok) { pushToast({ kind: 'err', text: r.reason ?? '操作失败' }); return; }
    pushToast({ kind: 'ok', text: editRoute ? '航线已更新' : '航线已开通，去船队面板分配船舶' });
    onDone();
  };

  return (
    <div style={{ border: '1px solid var(--panel-border)', borderRadius: 6, padding: 10 }}>
      {/* 选港 */}
      <div className="label-dim" style={{ marginBottom: 6 }}>
        {editRoute ? `编辑「${editRoute.name}」` : '按挂靠顺序点选港口'}（{chain.length}/{MAX_STOPS}）
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {unlocked.map((pid) => {
          const isLast = chain[chain.length - 1] === pid;
          const full = chain.length >= MAX_STOPS;
          return (
            <button
              key={pid}
              className="btn"
              style={{ padding: '4px 9px', fontSize: 12, opacity: isLast || full ? 0.4 : 1 }}
              disabled={isLast || full}
              onClick={() => append(pid)}
            >
              {PORT_BY_ID[pid].name}
            </button>
          );
        })}
      </div>

      {/* 挂港循环序列 */}
      {chain.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginTop: 8 }}>
          {chain.map((pid, i) => (
            <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {i > 0 && <span className="label-dim" style={{ fontSize: 11 }}>→</span>}
              <button
                className="btn btn-primary"
                style={{ padding: '3px 8px', fontSize: 12 }}
                title="点击移除该站"
                onClick={() => removeAt(i)}
              >
                {i + 1}·{PORT_BY_ID[pid].name} ✕
              </button>
            </span>
          ))}
          {chain.length >= 2 && (
            <span className="label-dim" style={{ fontSize: 11 }}>→（回{firstName}，循环）</span>
          )}
        </div>
      )}

      {/* 快捷操作 */}
      {chain.length >= 3 && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button className="btn" style={{ padding: '3px 10px', fontSize: 11.5 }} onClick={mirrorReturn} title="把中间港逆序追加，形成 ABCBA 折返班轮">
            ⇄ 镜像返程（ABCBA）
          </button>
          <button className="btn" style={{ padding: '3px 10px', fontSize: 11.5 }} onClick={() => setChain((c) => c.slice(0, 1))} title="只保留首站重来">
            清空序列
          </button>
        </div>
      )}

      {chain.length >= 2 && (
        <div className="label-dim num" style={{ marginTop: 8, fontSize: 12 }}>
          {broken
            ? '所选港口间暂无可用航路'
            : distinct < 2
              ? '至少需要 2 个不同港口'
              : headTailDup
                ? '首尾同港：末站之后自动回到首站，请移除末尾重复'
                : <>整圈约 {Math.round(totalNm).toLocaleString()} 海里 · 预计名称「{name.trim() || autoName}」</>}
        </div>
      )}
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={`航线名称（留空自动：${autoName || '—'}）`}
        maxLength={14}
        style={{
          width: '100%', marginTop: 8, padding: '7px 10px', borderRadius: 6, fontSize: 12.5,
          background: 'rgba(20,28,32,0.7)', border: '1px solid var(--panel-border)', color: 'var(--text)', outline: 'none',
        }}
      />
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button className="btn btn-primary" style={{ flex: 1 }} disabled={!canSubmit || headTailDup} onClick={() => void submit()}>
          {editRoute
            ? chainChanged ? `保存变更（${fmtMoney(fee)}）` : '保存（仅改名免费）'
            : `创建（${fmtMoney(fee)}）`}
        </button>
        <button className="btn" onClick={onDone}>取消</button>
      </div>
      {editRoute && editRoute.shipIds.length > 0 && chainChanged && (
        <div className="label-dim" style={{ marginTop: 6, fontSize: 11.5 }}>
          该航线有 {editRoute.shipIds.length} 艘船在运营，变更后在航船舶将就近接入新路径。
        </div>
      )}
    </div>
  );
}

/** 序列摘要名：取序列中相距最远的两港 */
function routeSeqLabel(portIds: string[]): string {
  let best: [string, string] = [portIds[0], portIds[1] ?? portIds[0]];
  let bestDist = -1;
  const uniq = [...new Set(portIds)];
  for (const a of uniq) {
    for (const b of uniq) {
      if (a === b) continue;
      const d = portLink(a, b)?.distNm ?? 0;
      if (d > bestDist) { bestDist = d; best = [a, b]; }
    }
  }
  return `${PORT_BY_ID[best[0]].name}—${PORT_BY_ID[best[1]].name}线`;
}
