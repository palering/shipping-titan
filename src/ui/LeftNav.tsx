/** 左侧主导航 + 情境面板容器 */
import React from 'react';
import {
  Map, Ship, Route as RouteIcon, FileText, LineChart, HardHat, Landmark, Users, Settings,
} from 'lucide-react';
import { useUiStore, type NavPanel } from './store';
import { MapPanel, FleetPanel, RoutesPanel, ContractsPanel, MarketPanel, ShipyardPanel, FinancePanel, StaffPanel, SettingsPanel } from './LeftPanels';

const NAV_ITEMS: { id: Exclude<NavPanel, 'none'>; label: string; icon: React.ReactNode }[] = [
  { id: 'map', label: '地图总览', icon: <Map size={18} /> },
  { id: 'fleet', label: '船队', icon: <Ship size={18} /> },
  { id: 'routes', label: '航线', icon: <RouteIcon size={18} /> },
  { id: 'contracts', label: '合同', icon: <FileText size={18} /> },
  { id: 'market', label: '市场', icon: <LineChart size={18} /> },
  { id: 'shipyard', label: '造船与维修', icon: <HardHat size={18} /> },
  { id: 'finance', label: '财务', icon: <Landmark size={18} /> },
  { id: 'staff', label: '人力', icon: <Users size={18} /> },
  { id: 'settings', label: '集团设置', icon: <Settings size={18} /> },
];

export function LeftNav() {
  const navPanel = useUiStore((s) => s.navPanel);
  const setNavPanel = useUiStore((s) => s.setNavPanel);
  const buildCount = useUiStore((s) => s.snapshot?.buildQueue.length ?? 0);

  return (
    <>
      <div
        className="glass"
        style={{
          position: 'absolute', left: 24, top: '50%', transform: 'translateY(-50%)',
          display: 'flex', flexDirection: 'column', gap: 2, padding: 6,
        }}
        role="navigation"
        aria-label="主导航"
      >
        {NAV_ITEMS.map((item) => {
          const active = navPanel === item.id;
          return (
            <button
              key={item.id}
              className={`icon-btn ${active ? 'active' : ''}`}
              style={{ width: 40, height: 40, position: 'relative' }}
              onClick={() => setNavPanel(item.id)}
              aria-label={item.label}
              aria-pressed={active}
              title={item.label}
            >
              {item.icon}
              {item.id === 'shipyard' && buildCount > 0 && (
                <span className="num" style={{ position: 'absolute', top: 1, right: 1, fontSize: 9.5, background: 'var(--select)', color: '#201500', borderRadius: 6, padding: '0 3px', fontWeight: 700 }}>{buildCount}</span>
              )}
            </button>
          );
        })}
      </div>
      {navPanel !== 'none' && (
        <div
          className="glass anim-slide-right"
          style={{
            position: 'absolute', left: 24 + 56 + 12, top: '50%', transform: 'translateY(-50%)',
            width: 320, maxHeight: '76vh', display: 'flex', flexDirection: 'column',
          }}
        >
          {navPanel === 'map' && <MapPanel />}
          {navPanel === 'fleet' && <FleetPanel />}
          {navPanel === 'routes' && <RoutesPanel />}
          {navPanel === 'contracts' && <ContractsPanel />}
          {navPanel === 'market' && <MarketPanel />}
          {navPanel === 'shipyard' && <ShipyardPanel />}
          {navPanel === 'finance' && <FinancePanel />}
          {navPanel === 'staff' && <StaffPanel />}
          {navPanel === 'settings' && <SettingsPanel />}
        </div>
      )}
    </>
  );
}

export function PanelHeader({ title, extra }: { title: string; extra?: React.ReactNode }) {
  const setNavPanel = useUiStore((s) => s.setNavPanel);
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderBottom: '1px solid var(--panel-border-soft)', flex: 'none' }}>
      <span style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {extra}
        <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setNavPanel(useUiStore.getState().navPanel)} aria-label="收起面板" title="收起面板">✕</button>
      </div>
    </div>
  );
}
