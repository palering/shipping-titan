/** UI 状态（Zustand）：选择、面板、图层、设备状态与最新快照 */
import { create } from 'zustand';
import type { Selection, Snapshot, SaveSlotMeta } from '@/domain/types';

export type NavPanel = 'none' | 'map' | 'fleet' | 'routes' | 'contracts' | 'market' | 'shipyard' | 'finance' | 'staff' | 'settings';
export type DeviceState = 'checking' | 'ok' | 'unsupported' | 'lost' | 'recovering' | 'failed';

export interface Toast { id: number; kind: 'ok' | 'err' | 'info'; text: string }

interface UiState {
  snapshot: Snapshot | null;
  selection: Selection;
  hover: Selection;
  /** 应用阶段：主菜单 / 游戏中 */
  appStage: 'menu' | 'game';
  /** 本局是否由用户明确开始（选择模式或恢复存档）；区分自动启动的默认局 */
  sessionStarted: boolean;
  /** 是否存在自动存档（主菜单显示「继续经营」） */
  hasSave: boolean;
  navPanel: NavPanel;
  opsTab: 'routes' | 'ships';
  detailClosed: boolean;
  layers: { routes: boolean; ports: boolean; ships: boolean; risk: boolean; labels: boolean };
  lowFx: boolean;
  deviceState: DeviceState;
  deviceError: string | null;
  adapterInfo: string;
  selectedShipType: string | null;
  reroutePreviewShip: string | null;
  eventModalId: string | null;
  messageLogOpen: boolean;
  toasts: Toast[];
  clockMinutes: number;
  fps: number;
  saves: SaveSlotMeta[];
  /** 性能监视器开关（localStorage 持久化） */
  showPerf: boolean;

  setSnapshot: (s: Snapshot) => void;
  select: (sel: Selection) => void;
  setHover: (sel: Selection) => void;
  setNavPanel: (p: NavPanel) => void;
  setAppStage: (s: 'menu' | 'game') => void;
  setSessionStarted: (v: boolean) => void;
  setHasSave: (v: boolean) => void;
  setOpsTab: (t: 'routes' | 'ships') => void;
  closeDetail: () => void;
  toggleLayer: (k: keyof UiState['layers']) => void;
  setLowFx: (v: boolean) => void;
  setDevice: (s: DeviceState, err?: string | null) => void;
  setAdapterInfo: (s: string) => void;
  setSelectedShipType: (id: string | null) => void;
  setReroutePreviewShip: (id: string | null) => void;
  setEventModalId: (id: string | null) => void;
  setMessageLogOpen: (v: boolean) => void;
  pushToast: (t: Omit<Toast, 'id'>) => void;
  dismissToast: (id: number) => void;
  setClock: (m: number) => void;
  setFps: (f: number) => void;
  setSaves: (s: SaveSlotMeta[]) => void;
  setShowPerf: (v: boolean) => void;
}

let toastSeq = 1;

export const useUiStore = create<UiState>((set) => ({
  snapshot: null,
  selection: { kind: 'none' },
  hover: { kind: 'none' },
  appStage: 'menu',
  sessionStarted: false,
  hasSave: false,
  navPanel: 'none',
  opsTab: 'routes',
  detailClosed: false,
  layers: { routes: true, ports: true, ships: true, risk: true, labels: true },
  lowFx: false,
  deviceState: 'checking',
  deviceError: null,
  adapterInfo: '',
  selectedShipType: null,
  reroutePreviewShip: null,
  eventModalId: null,
  messageLogOpen: false,
  toasts: [],
  clockMinutes: 0,
  fps: 0,
  saves: [],
  showPerf: localStorage.getItem('showPerf') === '1',

  setSnapshot: (snapshot) => set({ snapshot }),
  select: (selection) => set({ selection, detailClosed: false }),
  setHover: (hover) => set({ hover }),
  setNavPanel: (navPanel) => set((s) => ({ navPanel: s.navPanel === navPanel ? 'none' : navPanel })),
  setAppStage: (appStage: 'menu' | 'game') => set({ appStage }),
  setSessionStarted: (v: boolean) => set({ sessionStarted: v }),
  setHasSave: (v: boolean) => set({ hasSave: v }),
  setOpsTab: (opsTab) => set({ opsTab }),
  closeDetail: () => set({ detailClosed: true }),
  toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
  setLowFx: (lowFx) => set({ lowFx }),
  setDevice: (deviceState, err = null) => set({ deviceState, deviceError: err }),
  setAdapterInfo: (adapterInfo) => set({ adapterInfo }),
  setSelectedShipType: (selectedShipType) => set({ selectedShipType }),
  setReroutePreviewShip: (reroutePreviewShip) => set({ reroutePreviewShip }),
  setEventModalId: (eventModalId) => set({ eventModalId }),
  setMessageLogOpen: (messageLogOpen) => set({ messageLogOpen }),
  pushToast: (t) => set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id: toastSeq++ }] })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setClock: (clockMinutes) => set({ clockMinutes }),
  setFps: (fps) => set({ fps }),
  setSaves: (saves) => set({ saves }),
  setShowPerf: (showPerf) => {
    try { localStorage.setItem('showPerf', showPerf ? '1' : '0'); } catch { /* 隐私模式 */ }
    set({ showPerf });
  },
}));

// 调试暴露
(window as unknown as { __uiStore?: typeof useUiStore }).__uiStore = useUiStore;
