/** 主线程模拟宿主：封装 Worker 通信 */
import type { MainToWorker, WorkerToMain } from './protocol';
import type { Command, CommandResult, CommandType, SaveSlotMeta, SaveFile, Snapshot, CareerSetup } from '@/domain/types';
import { newCommandId } from '@/simulation/core';

type SnapshotHandler = (snap: Snapshot) => void;

export class SimHost {
  private worker: Worker;
  private snapHandlers = new Set<SnapshotHandler>();
  private pendingCmds = new Map<string, (r: CommandResult) => void>();
  private pendingReqs = new Map<number, (msg: WorkerToMain) => void>();
  private reqSeq = 1;
  onAutosave: ((meta: SaveSlotMeta) => void) | null = null;
  onReady: ((restored: boolean, hasSave: boolean) => void) | null = null;

  constructor() {
    this.worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
      const msg = ev.data;
      switch (msg.type) {
        case 'snapshot':
          for (const h of this.snapHandlers) h(msg.snap);
          break;
        case 'commandResult': {
          const cb = this.pendingCmds.get(msg.result.commandId);
          if (cb) { this.pendingCmds.delete(msg.result.commandId); cb(msg.result); }
          break;
        }
        case 'saveList':
        case 'exportData': {
          const cb = this.pendingReqs.get(msg.reqId);
          if (cb) { this.pendingReqs.delete(msg.reqId); cb(msg); }
          break;
        }
        case 'autosave': this.onAutosave?.(msg.meta); break;
        case 'ready': this.onReady?.(msg.restored, msg.hasSave); break;
        case 'saved': this.onAutosave?.(msg.meta); break;
        case 'loadResult': break;
      }
    };
  }

  private send(msg: MainToWorker) { this.worker.postMessage(msg); }

  init() { this.send({ type: 'init' }); }

  onSnapshot(h: SnapshotHandler): () => void {
    this.snapHandlers.add(h);
    return () => this.snapHandlers.delete(h);
  }

  command(type: CommandType, targetId?: string, params?: Record<string, unknown>): Promise<CommandResult> {
    const cmd: Command = { id: newCommandId(), type, targetId, params, issuedAt: 0 };
    return new Promise((resolve) => {
      this.pendingCmds.set(cmd.id, resolve);
      this.send({ type: 'command', cmd });
      setTimeout(() => {
        if (this.pendingCmds.delete(cmd.id)) resolve({ commandId: cmd.id, ok: false, reason: '命令超时' });
      }, 4000);
    });
  }

  save(slot: string) { this.send({ type: 'save', slot }); }
  loadSlot(slot: string) { this.send({ type: 'loadSlot', slot }); }
  reset() { this.send({ type: 'reset' }); }
  /** 开始新游戏：生涯（带创建设置）或沙盒展示模式 */
  newGame(mode: 'career' | 'sandbox', setup?: CareerSetup) { this.send({ type: 'newGame', mode, setup }); }
  /** 调试/E2E：同步推进游戏时间（分钟） */
  advance(minutes: number) { this.send({ type: 'advance', minutes }); }

  listSaves(): Promise<SaveSlotMeta[]> {
    const reqId = this.reqSeq++;
    return new Promise((resolve) => {
      this.pendingReqs.set(reqId, (msg) => resolve(msg.type === 'saveList' ? msg.list : []));
      this.send({ type: 'listSaves', reqId });
    });
  }

  exportSlot(slot: string): Promise<SaveFile | null> {
    const reqId = this.reqSeq++;
    return new Promise((resolve) => {
      this.pendingReqs.set(reqId, (msg) => resolve(msg.type === 'exportData' ? msg.file : null));
      this.send({ type: 'exportSlot', slot, reqId });
    });
  }

  importSave(file: SaveFile) { this.send({ type: 'importSave', file }); }

  dispose() { this.worker.terminate(); }
}
