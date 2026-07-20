/**
 * 几何构建：陆地三角化、风险区网格、航线挤出网格。
 * 静态几何仅在加载时构建一次进入 GPU。
 */
import earcut from 'earcut';
import geoJson from '@/data/world-geo.json';
import { ROUTE_METAS, RISK_ZONES } from '@/data/game-data';
import { expandChain, distNm } from '@/simulation/geo';

/* ---------------- 陆地 ---------------- */
export function buildLandMesh(): { positions: Float32Array; count: number } {
  const polys = (geoJson as { polys: number[][] }).polys;
  const verts: number[] = [];
  for (const flat of polys) {
    const idx = earcut(flat);
    for (const i of idx) verts.push(flat[i * 2], flat[i * 2 + 1]);
  }
  return { positions: new Float32Array(verts), count: verts.length / 2 };
}

/* ---------------- 风险区 ---------------- */
export interface RiskZoneMesh { vertexData: Float32Array; ranges: { id: string; offset: number; count: number }[] }

export function buildRiskMeshes(): RiskZoneMesh {
  const verts: number[] = [];
  const ranges: RiskZoneMesh['ranges'] = [];
  for (const z of RISK_ZONES) {
    const color = z.kind === 'piracy' ? [0.94, 0.45, 0.42] : z.kind === 'storm' ? [0.96, 0.72, 0.25] : [0.9, 0.6, 0.3];
    const idx = earcut(z.poly);
    const offset = verts.length / 6;
    for (const i of idx) {
      verts.push(z.poly[i * 2], z.poly[i * 2 + 1], color[0], color[1], color[2], z.severity === 2 ? 1 : 0.7);
    }
    ranges.push({ id: z.id, offset, count: idx.length });
  }
  return { vertexData: new Float32Array(verts), ranges };
}

/* ---------------- 航线 ---------------- */
/**
 * 顶点布局（6 floats）：x, y, nx, ny（含 miter 长度的法线）, dist（海里）, routeIdx
 */
export interface RouteMesh {
  vertexData: Float32Array;
  count: number;
  ranges: { routeIdx: number; offset: number; count: number }[];
}

export function chainOfLegs(legs: { from: string; to: string; via: string[] }[]): string[] {
  const chain: string[] = [];
  legs.forEach((leg, i) => {
    if (i === 0) chain.push(leg.from);
    for (const v of leg.via) chain.push(v);
    chain.push(leg.to);
  });
  return chain;
}

function buildPolylineMesh(pts: number[], routeIdx: number, out: number[]): { offset: number; count: number } {
  const n = pts.length / 2;
  const offset = out.length / 6;
  // 累计里程
  const cum: number[] = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + distNm(pts[(i - 1) * 2], pts[(i - 1) * 2 + 1], pts[i * 2], pts[i * 2 + 1]));
  // 法线（miter）
  const normals: number[] = [];
  for (let i = 0; i < n; i++) {
    let dx1 = 0, dy1 = 0, dx2 = 0, dy2 = 0;
    if (i > 0) { dx1 = pts[i * 2] - pts[(i - 1) * 2]; dy1 = pts[i * 2 + 1] - pts[(i - 1) * 2 + 1]; }
    if (i < n - 1) { dx2 = pts[(i + 1) * 2] - pts[i * 2]; dy2 = pts[(i + 1) * 2 + 1] - pts[i * 2 + 1]; }
    if (i === 0) { dx1 = dx2; dy1 = dy2; }
    if (i === n - 1) { dx2 = dx1; dy2 = dy1; }
    const l1 = Math.hypot(dx1, dy1) || 1, l2 = Math.hypot(dx2, dy2) || 1;
    // 段法线
    const n1x = -dy1 / l1, n1y = dx1 / l1;
    const n2x = -dy2 / l2, n2y = dx2 / l2;
    let mx = n1x + n2x, my = n1y + n2y;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;
    const dot = Math.max(0.35, mx * n1x + my * n1y);
    mx /= dot; my /= dot;
    normals.push(mx, my);
  }
  let vertCount = 0;
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2], ay = pts[i * 2 + 1], anx = normals[i * 2], any = normals[i * 2 + 1];
    const bx = pts[(i + 1) * 2], by = pts[(i + 1) * 2 + 1], bnx = normals[(i + 1) * 2], bny = normals[(i + 1) * 2 + 1];
    const da = cum[i], db = cum[i + 1];
    // 两个三角形
    out.push(ax, ay, anx, any, da, routeIdx, bx, by, bnx, bny, db, routeIdx, ax, ay, -anx, -any, da, routeIdx);
    out.push(bx, by, bnx, bny, db, routeIdx, bx, by, -bnx, -bny, db, routeIdx, ax, ay, -anx, -any, da, routeIdx);
    vertCount += 6;
  }
  return { offset, count: vertCount };
}

/** 航线链注册表（索引 = 快照 routes 顺序）：支持自建航线动态扩展 */
let ROUTE_CHAINS: { id: string; chain: string[]; capeChain?: string[] }[] = ROUTE_METAS.map((m) => ({
  id: m.id,
  chain: chainOfLegs(m.legs),
  capeChain: m.capeLegs ? chainOfLegs(m.capeLegs) : undefined,
}));

/** 重建航线链注册表（自建航线增删时调用，随后需 rebuildRoutes + 刷新拾取） */
export function setRouteChains(chains: { id: string; chain: string[]; capeChain?: string[] }[]) {
  ROUTE_CHAINS = chains;
}

export function buildRouteMeshes(): { main: RouteMesh; cape: RouteMesh } {
  const mainVerts: number[] = [];
  const mainRanges: RouteMesh['ranges'] = [];
  const capeVerts: number[] = [];
  const capeRanges: RouteMesh['ranges'] = [];
  ROUTE_CHAINS.forEach((m, i) => {
    const pts = expandChain(m.chain);
    const r = buildPolylineMesh(pts, i, mainVerts);
    mainRanges.push({ routeIdx: i, offset: r.offset, count: r.count });
    if (m.capeChain) {
      const cpts = expandChain(m.capeChain);
      const cr = buildPolylineMesh(cpts, i, capeVerts);
      capeRanges.push({ routeIdx: i, offset: cr.offset, count: cr.count });
    }
  });
  return {
    main: { vertexData: new Float32Array(mainVerts), count: mainVerts.length / 6, ranges: mainRanges },
    cape: { vertexData: new Float32Array(capeVerts), count: capeVerts.length / 6, ranges: capeRanges },
  };
}

/** 航线折线（用于 CPU 拾取与标签锚点） */
export function routePolylines(): { routeIdx: number; id: string; pts: number[] }[] {
  return ROUTE_CHAINS.map((m, i) => ({ routeIdx: i, id: m.id, pts: expandChain(m.chain) }));
}
