/** 应用根组件：全屏地图 + 悬浮 UI 模块 */
import { useEffect } from 'react';
import { MapCanvas } from './ui/MapCanvas';
import { TopGroupModule, TopResourcesModule, TopTimeModule } from './ui/TopBar';
import { LeftNav } from './ui/LeftNav';
import { OpsList } from './ui/OpsList';
import { DetailPanel } from './ui/DetailPanel';
import { EventModal, MessageLog, Toasts, CompatPage, DeviceLostOverlay } from './ui/Overlays';
import { MainMenu } from './ui/MainMenu';
import { CopilotWidget } from './ui/CopilotWidget';
import { PerfHud } from './ui/PerfHud';
import { useUiStore } from './ui/store';

export default function App() {
  const deviceState = useUiStore((s) => s.deviceState);
  const deviceError = useUiStore((s) => s.deviceError);
  const lowFx = useUiStore((s) => s.lowFx);
  const hasSnap = useUiStore((s) => !!s.snapshot);

  useEffect(() => {
    document.body.classList.toggle('low-fx', lowFx);
  }, [lowFx]);

  if (deviceState === 'unsupported') {
    return <CompatPage code={deviceError} />;
  }

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <MapCanvas />
      {hasSnap && (
        <>
          <TopGroupModule />
          <TopResourcesModule />
          <TopTimeModule />
          <LeftNav />
          <OpsList />
          <DetailPanel />
          <CopilotWidget />
          <PerfHud />
        </>
      )}
      <EventModal />
      <MessageLog />
      <DeviceLostOverlay />
      <Toasts />
      <MainMenu />
      {!hasSnap && deviceState === 'ok' && (
        <div style={{ position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          <div className="glass" style={{ padding: '14px 22px', fontSize: 13.5 }}>正在启动模拟核心…</div>
        </div>
      )}
    </div>
  );
}
