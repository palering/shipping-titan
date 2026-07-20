/**
 * 模拟 Worker：时间推进、命令应用、自动存档。
 * 模拟核心不在 React 渲染周期中运行。
 */
import { SimCore } from '@/simulation/core';
import { makeSaveFile, idbPut, idbGet, idbList, metaOf, migrateSave } from '@/simulation/save';
import { advanceOnce, STEP_MS } from './loop';
import type { MainToWorker, WorkerToMain } from './protocol';
import type { Command } from '@/domain/types';

const ctx = self as unknown as Worker;

let core: SimCore | null = null;
let lastSnapshot = 0;
let lastAutosaveDay = -1;
/** 用户明确开始/恢复一局后才允许写自动存档（主菜单阶段的默认背景局不得覆盖玩家存档） */
let sessionActive = false;

function post(msg: WorkerToMain) { ctx.postMessage(msg); }

function snapshot(force = false) {
  if (!core) return;
  const now = performance.now();
  if (!force && now - lastSnapshot < 180) return;
  lastSnapshot = now;
  post({ type: 'snapshot', snap: core.snapshot() });
}

async function autosave() {
  if (!core || !sessionActive) return;
  const day = Math.floor(core.state.minutes / 1440);
  if (day < 2 || day - lastAutosaveDay < 5) return;
  lastAutosaveDay = day;
  try {
    const file = makeSaveFile(core.serialize());
    await idbPut('auto', file);
    post({ type: 'autosave', meta: metaOf('auto', file) });
  } catch (e) {
    console.error('自动保存失败', e);
  }
}

setInterval(() => {
  if (!core) return;
  // 本步若触发阻断事件导致自动暂停，必须强制同步快照，
  // 否则暂停后不再推进、普通快照被节流，UI 永远不知道已暂停（假死）。
  const force = advanceOnce(core);
  snapshot(force);
  void autosave();
}, STEP_MS);

ctx.onmessage = async (ev: MessageEvent<MainToWorker>) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'init': {
      // 不自动恢复存档：检测到存档仅上报 hasSave，由主菜单提供「继续经营」
      let hasSave = false;
      let restored = false;
      const state = msg.savedState ?? null;
      if (state) restored = true;
      else {
        try {
          const auto = await idbGet('auto');
          if (auto) hasSave = true;
        } catch { /* 无存档或损坏则新开 */ }
      }
      core = new SimCore(state ?? undefined);
      post({ type: 'ready', restored, hasSave });
      snapshot(true);
      break;
    }
    case 'advance': {
      // 调试/E2E 钩子：同步推进指定分钟数（自动以首个选项解决阻断事件，避免暂停卡死）
      if (!core) return;
      const step = 32;
      const target = core.state.minutes + msg.minutes;
      let guard = Math.ceil(msg.minutes / step) + 10;
      while (core.state.minutes < target && guard-- > 0) {
        const ev = core.state.events.find((e) => !e.resolved && e.kind === 'blocking');
        if (ev) {
          core.execute({
            id: `adv_${core.state.minutes}`,
            type: 'RESOLVE_EVENT', targetId: ev.id,
            params: { choiceId: ev.choices?.[0]?.id ?? 'continue' },
            issuedAt: core.state.minutes,
          });
        }
        core.tick(step);
      }
      snapshot(true);
      break;
    }
    case 'command': {
      if (!core) return;
      const cmd: Command = { ...msg.cmd, issuedAt: core.state.minutes };
      const result = core.execute(cmd);
      post({ type: 'commandResult', result });
      snapshot(true);
      break;
    }
    case 'save': {
      if (!core) return;
      try {
        const file = makeSaveFile(core.serialize());
        await idbPut(msg.slot, file);
        post({ type: 'saved', meta: metaOf(msg.slot, file) });
      } catch (e) {
        post({ type: 'loadResult', ok: false, reason: `保存失败：${String(e)}` });
      }
      break;
    }
    case 'newGame': {
      core = msg.mode === 'career' && msg.setup ? new SimCore(undefined, msg.setup) : new SimCore();
      lastAutosaveDay = -1;
      sessionActive = true;
      post({ type: 'loadResult', ok: true });
      snapshot(true);
      void autosave();
      break;
    }
    case 'loadSlot': {
      try {
        const file = await idbGet(msg.slot);
        if (!file) { post({ type: 'loadResult', ok: false, reason: '存档不存在' }); return; }
        core = new SimCore(migrateSave(file).state);
        sessionActive = true;
        lastAutosaveDay = -1;
        post({ type: 'loadResult', ok: true });
        snapshot(true);
      } catch (e) {
        post({ type: 'loadResult', ok: false, reason: `读取存档失败：${String(e)}` });
      }
      break;
    }
    case 'listSaves': {
      try { post({ type: 'saveList', reqId: msg.reqId, list: await idbList() }); }
      catch { post({ type: 'saveList', reqId: msg.reqId, list: [] }); }
      break;
    }
    case 'exportSlot': {
      try { post({ type: 'exportData', reqId: msg.reqId, file: await idbGet(msg.slot) }); }
      catch { post({ type: 'exportData', reqId: msg.reqId, file: null }); }
      break;
    }
    case 'importSave': {
      try {
        core = new SimCore(migrateSave(msg.file).state);
        sessionActive = true;
        const file = makeSaveFile(core.serialize());
        await idbPut('auto', file);
        post({ type: 'loadResult', ok: true });
        snapshot(true);
      } catch (e) {
        post({ type: 'loadResult', ok: false, reason: `导入失败：${String(e)}` });
      }
      break;
    }
    case 'reset': {
      core = new SimCore();
      sessionActive = true;
      lastAutosaveDay = -1;
      post({ type: 'loadResult', ok: true });
      snapshot(true);
      break;
    }
  }
};
