/** Worker 通信协议 */
import type { Command, CommandResult, SimState, Snapshot, SaveFile, SaveSlotMeta, CareerSetup } from '@/domain/types';

export type MainToWorker =
  | { type: 'init'; savedState?: SimState | null }
  | { type: 'command'; cmd: Command }
  | { type: 'save'; slot: string }
  | { type: 'loadSlot'; slot: string }
  | { type: 'listSaves'; reqId: number }
  | { type: 'exportSlot'; slot: string; reqId: number }
  | { type: 'importSave'; file: SaveFile }
  | { type: 'newGame'; mode: 'career' | 'sandbox'; setup?: CareerSetup }
  | { type: 'advance'; minutes: number }
  | { type: 'reset' };

export type WorkerToMain =
  | { type: 'ready'; restored: boolean; hasSave: boolean }
  | { type: 'snapshot'; snap: Snapshot }
  | { type: 'commandResult'; result: CommandResult }
  | { type: 'saved'; meta: SaveSlotMeta }
  | { type: 'saveList'; reqId: number; list: SaveSlotMeta[] }
  | { type: 'exportData'; reqId: number; file: SaveFile | null }
  | { type: 'loadResult'; ok: boolean; reason?: string }
  | { type: 'autosave'; meta: SaveSlotMeta };
