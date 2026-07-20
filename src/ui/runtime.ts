/**
 * 游戏运行时：持有渲染器、模拟宿主与插值状态，驱动 rAF 帧循环。
 * React 组件通过 store 消费快照，不直接参与渲染循环。
 */
import { WebGPUWorldRenderer, type RenderShip, type RenderPort, type RenderFrame } from '@/rendering/renderer';
import { SimHost } from '@/worker/host';
import { PORTS, ROUTE_METAS } from '@/data/game-data';
import { samplePath, wrapLon, chainFromPortIds } from '@/simulation/geo';
import { getRoutePath, ensureRoutePaths } from './routePaths';
import { setRouteChains, chainOfLegs } from '@/rendering/geometry';
import { refreshPickingRoutes } from '@/rendering/picking';
import { useUiStore } from './store';
import './gameApi';
import type { Snapshot, Selection } from '@/domain/types';

/** 1 倍速下每个真实毫秒推进的游戏分钟（与 Worker 步进一致） */
import { MIN_PER_STEP, STEP_MS } from '@/worker/loop';
const MIN_PER_MS = MIN_PER_STEP / STEP_MS;

interface ShipInterp {
  // 权威状态（来自快照）
  x: number; y: number; heading: number;
  posNm: number; totalNm: number; dir: 1 | -1;
  routeId: string | null; variant: string; pathVersion: number;
  /** 下一挂靠港（航行方向）——外推里程到此钳制，避免冲过港口再回跳 */
  nextPortId: string | null;
  /** 当前真实毫秒推进的海里数（已含游戏速度与暂停因子） */
  nmPerMs: number;
  /** 最近一次权威快照到达的真实时刻（用于外推权威里程，消除快照间隔内的回拉抖动） */
  authAt: number;
  status: string; flags: number; typeIdx: number; size: number;
  // 渲染状态（平滑）
  rPosNm: number;
  rx: number; ry: number; rHeading: number;
}

class GameRuntime {
  renderer = new WebGPUWorldRenderer();
  host: SimHost | null = null;
  snap: Snapshot | null = null;
  /** 最近一帧的渲染数据（诊断用：离屏回读可复用生产帧验证渲染正确性） */
  lastRenderFrame: RenderFrame | null = null;
  private shipInterp = new Map<string, ShipInterp>();
  private raf = 0;
  private lastFrame = 0;
  private running = false;
  private fpsAcc = 0; private fpsN = 0; private fpsLast = 0;
  /** 性能监视：帧耗时滑动均值 / 末次快照时刻 / 快照体积估计 */
  private frameMsEma = 16.7;
  private lastSnapAt = 0;
  private snapBytes = 0;
  /** 性能监视数据（PerfHud 轮询） */
  getPerf() {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    return {
      frameMs: this.frameMsEma,
      heapMb: mem ? mem.usedJSHeapSize / 1048576 : null,
      heapLimitMb: mem ? mem.jsHeapSizeLimit / 1048576 : null,
      snapAgeMs: this.lastSnapAt ? performance.now() - this.lastSnapAt : null,
      snapKb: this.snapBytes / 1024,
      shipCount: this.snap?.ships.length ?? 0,
      routeCount: this.snap?.routes.length ?? 0,
      msgCount: this.snap?.messages.length ?? 0,
      simMinutes: this.snap?.minutes ?? 0,
      speed: this.snap?.speed ?? 0,
    };
  }
  displayMinutes = 0;
  private lastClockPush = 0;
  private shipTypeIdx: Record<string, number> = { container: 0, bulk: 1, tanker: 2, lng: 3, roro: 4, feeder: 5 };

  private initialized = false;

  async init(canvas: HTMLCanvasElement) {
    if (this.initialized) return true;
    this.initialized = true;
    (window as unknown as { __runtime: GameRuntime }).__runtime = this;
    const st = useUiStore.getState();
    st.setDevice('checking');
    try {
      const caps = await this.renderer.initialize(canvas, (reason) => this.handleDeviceLost(reason));
      useUiStore.getState().setAdapterInfo(caps.adapterInfo);
      useUiStore.getState().setDevice('ok');
    } catch (e) {
      const code = e instanceof Error ? e.message : 'UNKNOWN';
      // E2E 测试钩子：?e2e=1 时无 GPU 也继续启动（渲染循环空转，模拟核心与 UI 照常工作）
      if (new URLSearchParams(location.search).has('e2e')) {
        useUiStore.getState().setAdapterInfo(`e2e-stub (${code})`);
        useUiStore.getState().setDevice('ok');
      } else {
        useUiStore.getState().setDevice('unsupported', code);
        return false;
      }
    }
    this.host = new SimHost();
    this.host.onSnapshot((snap) => this.onSnapshot(snap));
    this.host.onReady = (restored, hasSave) => {
      useUiStore.getState().setHasSave(hasSave || restored);
      if (restored) {
        useUiStore.getState().setSessionStarted(true);
        useUiStore.getState().setAppStage('game');
        useUiStore.getState().pushToast({ kind: 'info', text: '已恢复最近的自动存档' });
      } else {
        useUiStore.getState().setAppStage('menu');
      }
    };
    this.host.onAutosave = () => { /* 自动保存完成，可刷新存档列表 */ };
    this.host.init();
    this.start();
    return true;
  }

  private recoverAttempts = 0;
  private lastOkAt = 0;

  private handleDeviceLost(reason: string) {
    const st = useUiStore.getState();
    if (st.deviceState !== 'ok') return;
    st.setDevice('lost', reason);
    // 记录丢失前的运行速度，恢复后原速继续（若此前已暂停则保持暂停）
    const snapNow = this.snap;
    const resumeSpeed = snapNow ? (snapNow.paused ? 0 : snapNow.speed) : 1;
    void (async () => {
      useUiStore.getState().setDevice('recovering');
      await this.host?.command('SET_TIME_SPEED', undefined, { speed: 0 });
      // 设备稳定运行超过 30 秒则重置恢复计数
      if (performance.now() - this.lastOkAt > 30_000) this.recoverAttempts = 0;
      this.recoverAttempts++;
      if (this.recoverAttempts > 4) {
        useUiStore.getState().setDevice('failed');
        return;
      }
      const ok = await this.renderer.recover();
      if (ok) {
        this.lastOkAt = performance.now();
        useUiStore.getState().setDevice('ok');
        useUiStore.getState().pushToast({ kind: 'ok', text: '渲染设备已恢复' });
        if (resumeSpeed > 0) await this.host?.command('SET_TIME_SPEED', undefined, { speed: resumeSpeed });
      } else {
        useUiStore.getState().setDevice('failed');
      }
    })();
  }

  private routeSig = '';

  /** 航线集合变化时：同步自建路径、重建渲染网格与拾取折线 */
  private syncRoutes(snap: Snapshot) {
    const sig = snap.routes.map((r) => `${r.id}:${r.portIds.join(',')}`).join('|');
    if (sig === this.routeSig) return;
    this.routeSig = sig;
    ensureRoutePaths(snap.routes);
    setRouteChains(
      snap.routes.map((r) => {
        const meta = ROUTE_METAS.find((m) => m.id === r.id);
        if (meta) {
          return { id: r.id, chain: chainOfLegs(meta.legs), capeChain: meta.capeLegs ? chainOfLegs(meta.capeLegs) : undefined };
        }
        // 挂港循环序列：链尾追加回到首站的闭合段
        const ids = r.portIds.length >= 2 ? [...r.portIds, r.portIds[0]] : r.portIds;
        return { id: r.id, chain: chainFromPortIds(ids) ?? [...ids] };
      }),
    );
    this.renderer.rebuildRoutes();
    refreshPickingRoutes();
  }

  private onSnapshot(snap: Snapshot) {
    this.syncRoutes(snap);
    this.snap = snap;
    this.displayMinutes = snap.minutes;
    this.lastSnapAt = performance.now();
    if (useUiStore.getState().showPerf) this.snapBytes = JSON.stringify(snap).length;
    for (const s of snap.ships) {
      // 节 = 海里/小时 → 海里/游戏分 ÷ 60；× 游戏分/真实毫秒 = 海里/真实毫秒
      const nmPerMs = s.status === 'sailing' && !snap.paused ? (s.speedKn / 60) * MIN_PER_MS * snap.speed : 0;
      const flags =
        (s.inRiskZone ? 4 : 0) |
        (s.status === 'port' || s.status === 'maintenance' ? 8 : 0);
      const typeIdx = this.shipTypeIdx[s.typeId] ?? 0;
      const it = this.shipInterp.get(s.id);
      if (!it) {
        this.shipInterp.set(s.id, {
          x: s.x, y: s.y, heading: s.heading,
          posNm: s.posNm, totalNm: s.totalNm, dir: s.dir,
          routeId: s.routeId, variant: s.variant, pathVersion: s.pathVersion, nextPortId: s.nextPortId,
          nmPerMs, authAt: performance.now(), status: s.status, flags, typeIdx, size: shipSize(s.typeId),
          rPosNm: s.posNm, rx: s.x, ry: s.y, rHeading: s.heading,
        });
      } else {
        it.authAt = performance.now();
        it.x = s.x; it.y = s.y; it.heading = s.heading;
        it.posNm = s.posNm; it.totalNm = s.totalNm; it.dir = s.dir;
        it.nextPortId = s.nextPortId;
        it.nmPerMs = nmPerMs;
        it.status = s.status; it.flags = flags; it.typeIdx = typeIdx; it.size = shipSize(s.typeId);
        // 路径切换（改道/新分配）或渲染里程严重偏离权威值：直接对齐
        if (
          it.routeId !== s.routeId || it.variant !== s.variant || it.pathVersion !== s.pathVersion ||
          Math.abs(it.rPosNm - s.posNm) > 400
        ) {
          it.routeId = s.routeId; it.variant = s.variant; it.pathVersion = s.pathVersion;
          it.rPosNm = s.posNm;
          it.rx = s.x; it.ry = s.y; it.rHeading = s.heading;
        }
      }
    }
    const ids = new Set(snap.ships.map((s) => s.id));
    for (const k of this.shipInterp.keys()) if (!ids.has(k)) this.shipInterp.delete(k);
    useUiStore.getState().setSnapshot(snap);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(100, now - this.lastFrame);
      this.lastFrame = now;
      this.frame(now, dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private frame(now: number, dt: number) {
    const st = useUiStore.getState();
    const snap = this.snap;
    this.renderer.camera.update(now);
    // 游戏时钟插值
    if (snap && !snap.paused) this.displayMinutes += dt * MIN_PER_MS * snap.speed;
    if (now - this.lastClockPush > 250) {
      this.lastClockPush = now;
      st.setClock(this.displayMinutes);
    }
    // FPS 统计
    this.fpsAcc += dt; this.fpsN++;
    this.frameMsEma += (dt - this.frameMsEma) * 0.05;
    if (now - this.fpsLast > 1500) {
      st.setFps(Math.round(1000 / (this.fpsAcc / Math.max(1, this.fpsN))));
      this.fpsAcc = 0; this.fpsN = 0; this.fpsLast = now;
    }

    // 船舶插值：沿航线里程推进并采样路径（轨迹严格贴航线、航向为路径切线），
    // 再向快照权威里程平滑回拉以消除误差累积。
    const ships: RenderShip[] = [];
    const sel = st.selection;
    const hov = st.hover;
    for (const [id, it] of this.shipInterp) {
      if (it.status === 'sailing') {
        const rp = it.routeId ? getRoutePath(it.routeId) : null;
        const bp = rp ? (it.variant === 'cape' && rp.cape ? rp.cape : rp.default) : undefined;
        // 外推上限：下一挂靠港（模拟到港即停，外推不得冲过港口）
        let limitNm = it.dir === 1 ? it.totalNm : 0;
        if (bp && it.nextPortId) {
          const pc = bp.portCalls.find((p) => p.portId === it.nextPortId);
          if (pc) limitNm = pc.distNm;
        }
        const clampDir = (v: number) => {
          const a = it.dir === 1 ? Math.min(v, limitNm) : Math.max(v, limitNm);
          return Math.max(0, Math.min(it.totalNm, a));
        };
        it.rPosNm = clampDir(it.rPosNm + it.dir * it.nmPerMs * dt);
        // 回拉目标：外推后的权威里程（快照里程 + 到达间隔 × 速率），避免快照间隔内前后抖动
        const authNow = clampDir(it.posNm + it.dir * it.nmPerMs * (now - it.authAt));
        it.rPosNm = clampDir(it.rPosNm + (authNow - it.rPosNm) * Math.min(1, dt * 0.012));
        if (bp) {
          const pos = samplePath(bp.path, bp.cumNm, it.rPosNm);
          it.rx = pos.x; it.ry = pos.y;
          // 返程航向为路径切线的反方向
          it.rHeading = it.dir === -1 ? pos.heading + Math.PI : pos.heading;
        } else {
          // 无路径数据：退化为向权威位置回拉
          const k = Math.min(1, dt * 0.012);
          let dx = it.x - it.rx;
          if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
          it.rx += dx * k;
          it.ry += (it.y - it.ry) * k;
          it.rHeading = it.heading;
        }
      } else {
        // 在港/闲置/维修：锚定权威位置
        it.rx = it.x; it.ry = it.y; it.rHeading = it.heading;
        it.rPosNm = it.posNm;
      }
      let flags = it.flags;
      if (sel.kind === 'ship' && sel.id === id) flags |= 1;
      if (hov.kind === 'ship' && hov.id === id) flags |= 2;
      ships.push({ id, x: it.rx, y: it.ry, heading: it.rHeading, size: it.size, flags, typeIdx: it.typeIdx });
    }

    // 港口实例（快照未到时使用静态数据渲染基础地图）
    const ports: RenderPort[] = PORTS.map((p) => {
      const ps = snap?.ports.find((q) => q.id === p.id);
      let flags = 0;
      if (sel.kind === 'port' && sel.id === p.id) flags |= 1;
      if (hov.kind === 'port' && hov.id === p.id) flags |= 2;
      if (ps?.congestion) flags |= 4;
      if (snap?.career && ps && !ps.unlocked) flags |= 16; // 未解锁（生涯模式）
      return { id: p.id, x: p.x, y: p.y, level: p.level, flags };
    });

    // 航线选中
    let selectedRouteIdx = -1;
    if (snap) {
      if (sel.kind === 'route') {
        const idx = snap.routes.findIndex((r) => r.id === (sel as { id: string }).id);
        if (idx >= 0) selectedRouteIdx = idx;
      } else if (sel.kind === 'ship') {
        const sh = snap.ships.find((s) => s.id === (sel as { id: string }).id);
        if (sh?.routeId) selectedRouteIdx = snap.routes.findIndex((r) => r.id === sh.routeId);
      }
    }

    // 好望角预览/启用
    const capeMode: 0 | 1 | 2 = st.reroutePreviewShip ? 1 : 0;

    const frame: RenderFrame = {
      time: now / 1000,
      ships, ports,
      selectedRouteIdx,
      capeMode,
      layers: st.layers,
      lowFx: st.lowFx,
    };
    this.lastRenderFrame = frame;
    this.renderer.render(frame);
  }

  /** 供拾取使用的船舶屏幕位置 */
  shipPickPositions(): { id: string; x: number; y: number }[] {
    const out: { id: string; x: number; y: number }[] = [];
    for (const [id, it] of this.shipInterp) out.push({ id, x: wrapLon(it.rx), y: it.ry });
    return out;
  }

  focusSelection(sel: Selection) {
    const cam = this.renderer.camera;
    if (sel.kind === 'port') {
      const p = PORTS.find((q) => q.id === sel.id);
      if (p) cam.flyTo(p.x, p.y, Math.max(cam.cam.scale, 42));
    } else if (sel.kind === 'ship') {
      const it = this.shipInterp.get(sel.id);
      if (it) cam.flyTo(wrapLon(it.rx), it.ry, Math.max(cam.cam.scale, 30));
    } else if (sel.kind === 'route') {
      cam.resetView();
    }
  }

  dispose() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.host?.dispose();
    this.renderer.dispose();
  }
}

function shipSize(typeId: string): number {
  switch (typeId) {
    case 'tanker': return 22;
    case 'container': return 20;
    case 'lng': return 19;
    case 'bulk': return 18;
    case 'roro': return 16;
    default: return 13;
  }
}

export const runtime = new GameRuntime();
