/**
 * 纯计算函数：油耗、费用、ETA、改道/维修预览。
 * 模拟核心与 UI 共用，保证预览数字与权威结算一致。
 */
import { PORT_BY_ID, SHIP_TYPE_BY_ID, TOLL_FEES, EMISSION_FACTOR } from '@/data/game-data';
import type { ShipTypeDef } from '@/domain/types';

/** 设计航速基准下的日均油耗（吨），三次方近似 */
export function fuelTonsPerDay(type: ShipTypeDef, speedKn: number): number {
  const r = speedKn / type.designSpeedKn;
  return type.fuelBaseTpd * r * r * r;
}

/** 船况对航速的影响因子 */
export function conditionFactor(condition: number): number {
  if (condition < 15) return 0.45;
  if (condition < 30) return 0.7;
  if (condition < 45) return 0.9;
  return 1;
}

/** 日均船况衰减（航行中）——约 300-450 天自然耗尽，对应每年 1 次计划性坞修 */
export function conditionDecayPerDay(type: ShipTypeDef, speedKn: number): number {
  const r = speedKn / type.designSpeedKn;
  return 0.08 + 0.14 * r * r;
}

export function portFee(portId: string, type: ShipTypeDef, congested: boolean): number {
  const p = PORT_BY_ID[portId];
  const scale = 0.35 + Math.min(2.2, type.dwt / 100000);
  return Math.round(p.feeBase * scale * (congested ? 1.3 : 1));
}

/** 关口通行费（运河/海峡）；费率倍率仅作用于运河 */
export function canalFee(waypointKey: string, canalFeeMult: number): number {
  const c = TOLL_FEES[waypointKey];
  if (!c) return 0;
  return Math.round(c.fee * (c.kind === 'canal' ? canalFeeMult : 1));
}

/** 装卸停时（小时） */
export function portStayHours(portId: string, congested: boolean): number {
  const p = PORT_BY_ID[portId];
  const base = 16 / p.efficiency;
  return Math.round(base * (congested ? 2.4 : 1));
}

/** 航段运费收入 */
export function legRevenue(type: ShipTypeDef, distanceNm: number, loadFactor: number): number {
  return Math.round(type.ratePerNm * distanceNm * loadFactor);
}

export function emissionsFor(fuelTons: number): number {
  return fuelTons * EMISSION_FACTOR;
}

/* ---------------- 预览计算 ---------------- */

export interface SpeedPreview {
  speedKn: number;
  fuelTpd: number;
  etaMin: number | null;
  etaDays: number | null;
  deltaFuelTpd: number;
  deltaEtaHours: number | null;
}

/** 调速预览：剩余航程 / 新航速 */
export function previewSpeed(typeId: string, speedKn: number, remainingNm: number | null, currentFuelTpd: number, currentEtaMin: number | null): SpeedPreview {
  const t = SHIP_TYPE_BY_ID[typeId];
  const fuelTpd = fuelTonsPerDay(t, speedKn);
  const etaMin = remainingNm != null && speedKn > 0 ? (remainingNm / speedKn) * 60 : null;
  return {
    speedKn,
    fuelTpd,
    etaMin,
    etaDays: etaMin != null ? etaMin / 1440 : null,
    deltaFuelTpd: fuelTpd - currentFuelTpd,
    deltaEtaHours: etaMin != null && currentEtaMin != null ? (etaMin - currentEtaMin) / 60 : null,
  };
}

export interface ReroutePreviewInfo {
  deltaNm: number;
  deltaHours: number;
  deltaFuelTons: number;
  deltaFuelCost: number;
  deltaCanalFee: number;
  deltaTotal: number;
  fromVariant: 'suez' | 'cape';
  toVariant: 'suez' | 'cape';
  avoidRisk: boolean;
}

export interface MaintenancePreview {
  portId: string;
  portName: string;
  cost: number;
  days: number;
  arriveMin: number | null;
}

/** 格式化 */
export function fmtMoney(v: number): string {
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(0)}K`;
  return `${sign}$${a.toFixed(0)}`;
}

export function fmtSignedMoney(v: number): string {
  return (v >= 0 ? '+' : '') + fmtMoney(v);
}

export function fmtHours(h: number): string {
  const d = Math.floor(h / 24);
  const hh = Math.round(h % 24);
  if (d > 0) return `${d} 天 ${hh} 小时`;
  return `${hh} 小时`;
}

export function fmtEta(minutes: number | null): string {
  if (minutes == null) return '—';
  const d = Math.floor(minutes / 1440);
  const h = Math.round((minutes % 1440) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  return `${h} 小时 ${Math.round(minutes % 60)} 分`;
}
