/** WGSL 着色器：海洋、陆地、风险区、航线、港口、船舶 */

export const CAMERA_WGSL = /* wgsl */ `
struct Camera {
  cx: f32, cy: f32, scale: f32, time: f32,
  vw: f32, vh: f32, pad0: f32, pad1: f32,
};
@group(0) @binding(0) var<uniform> cam: Camera;

// 世界坐标 → 裁剪空间。静态几何通过 3 个实例副本（-360/0/360）覆盖回卷，
// 动态实体由 CPU 生成可见副本，因此此处不做回卷（避免跨日界线多边形损坏）。
fn worldToClip(x: f32, y: f32, xoff: f32) -> vec4f {
  let dx = x + xoff - cam.cx;
  return vec4f(dx * cam.scale / (cam.vw * 0.5), (y - cam.cy) * cam.scale / (cam.vh * 0.5), 0.0, 1.0);
}
`;

/* ---------------- 海洋 ---------------- */
export const OCEAN_SHADER = CAMERA_WGSL + /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec2f,
  @location(1) ndc: vec2f,
};

@vertex fn vs(@builtin(vertex_index) vi: u32) -> VSOut {
  var positions = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = positions[vi];
  var o: VSOut;
  o.pos = vec4f(p, 0.0, 1.0);
  let wx = cam.cx + p.x * (cam.vw * 0.5) / cam.scale;
  let wy = cam.cy + p.y * (cam.vh * 0.5) / cam.scale;
  o.world = vec2f(wx, wy);
  o.ndc = p;
  return o;
}

fn hash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x),
             mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  let lat = in.world.y;
  // 基础海洋色：随纬度微变的灰蓝
  var col = mix(vec3f(0.075, 0.13, 0.17), vec3f(0.05, 0.09, 0.13), clamp(abs(lat) / 75.0, 0.0, 1.0));
  // 细腻波动噪声
  let n1 = noise(in.world * 0.35 + vec2f(cam.time * 0.015, 0.0));
  let n2 = noise(in.world * 1.4 - vec2f(0.0, cam.time * 0.01));
  col += vec3f(0.012, 0.02, 0.024) * (n1 * 0.7 + n2 * 0.3);
  // 经纬网格（随缩放淡出）
  let gx = abs(fract(in.world.x / 20.0 + 0.5) - 0.5) * 20.0;
  let gy = abs(fract(in.world.y / 20.0 + 0.5) - 0.5) * 20.0;
  let lw = 0.06 + 40.0 / cam.scale * 0.02;
  let grid = 1.0 - min(smoothstep(0.0, lw, gx), 1.0) * 0.0;
  let line = max(1.0 - smoothstep(0.0, lw, gx), 1.0 - smoothstep(0.0, lw, gy));
  let gridAlpha = line * clamp((cam.scale - 2.0) / 30.0, 0.06, 0.10);
  col += vec3f(0.5, 0.62, 0.66) * gridAlpha;
  // 暗角
  let vig = 1.0 - dot(in.ndc * 0.42, in.ndc * 0.42);
  col *= vig;
  return vec4f(col, 1.0);
}
`;

/* ---------------- 陆地 ---------------- */
export const LAND_SHADER = CAMERA_WGSL + /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec2f,
};

@vertex fn vs(@location(0) pos: vec2f, @builtin(instance_index) ii: u32) -> VSOut {
  var offs = array<f32, 3>(-360.0, 0.0, 360.0);
  var o: VSOut;
  o.pos = worldToClip(pos.x, pos.y, offs[ii]);
  o.world = pos;
  return o;
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  // 陆地：低饱和灰蓝，随纬度轻微变化
  var col = mix(vec3f(0.235, 0.28, 0.305), vec3f(0.27, 0.30, 0.30), clamp((in.world.y + 60.0) / 140.0, 0.0, 1.0));
  return vec4f(col, 1.0);
}
`;

/* ---------------- 风险区 ---------------- */
export const RISK_SHADER = CAMERA_WGSL + /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) color: vec4f,
  @location(1) world: vec2f,
};

@vertex fn vs(@location(0) pos: vec2f, @location(1) color: vec4f, @builtin(instance_index) ii: u32) -> VSOut {
  var offs = array<f32, 3>(-360.0, 0.0, 360.0);
  var o: VSOut;
  o.pos = worldToClip(pos.x, pos.y, offs[ii]);
  o.color = color;
  o.world = pos;
  return o;
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  // 斜纹填充 + 缓慢脉冲
  let hatch = step(0.5, fract((in.world.x + in.world.y) * 1.6));
  let pulse = 0.5 + 0.5 * sin(cam.time * 1.4);
  let alpha = in.color.a * (0.07 + hatch * 0.05 + pulse * 0.03);
  return vec4f(in.color.rgb, alpha);
}
`;

/* ---------------- 航线 ---------------- */
export const ROUTE_SHADER = CAMERA_WGSL + /* wgsl */ `
struct RouteParams {
  selectedIdx: f32, widthScale: f32, capeMode: f32, time: f32,
};
@group(0) @binding(1) var<uniform> rp: RouteParams;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) routeIdx: f32,
  @location(1) dist: f32,
  @location(2) side: f32,
};

@vertex fn vs(
  @location(0) pos: vec2f,
  @location(1) normal: vec2f,
  @location(2) dist: f32,
  @location(3) routeIdx: f32,
  @builtin(instance_index) ii: u32
) -> VSOut {
  var offs = array<f32, 3>(-360.0, 0.0, 360.0);
  let isSel = abs(routeIdx - rp.selectedIdx) < 0.5;
  var widthPx = 2.0 * rp.widthScale;
  if (isSel) { widthPx = 4.2 * rp.widthScale; }
  if (rp.capeMode > 0.5) { widthPx = 2.6 * rp.widthScale; }
  let worldPerPx = 1.0 / cam.scale;
  let worldPos = pos + normal * (widthPx * 0.5 * worldPerPx);
  var o: VSOut;
  o.pos = worldToClip(worldPos.x, worldPos.y, offs[ii]);
  o.routeIdx = routeIdx;
  o.dist = dist;
  o.side = sign(normal.x + normal.y * 0.0001);
  return o;
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  let isSel = abs(in.routeIdx - rp.selectedIdx) < 0.5;
  let hasSel = rp.selectedIdx > -0.5;
  // 青绿主色 / 暖橙选择色
  var col = vec3f(0.16, 0.75, 0.68);
  var alpha = 0.55;
  if (rp.capeMode > 0.5) {
    col = vec3f(0.96, 0.66, 0.18);
    let dash = step(0.45, fract(in.dist * 0.012));
    alpha = 0.15 + dash * 0.6;
  } else if (isSel) {
    col = vec3f(0.98, 0.68, 0.16);
    // 流动虚线
    let flow = fract(in.dist * 0.006 - cam.time * 0.45);
    let dash = smoothstep(0.0, 0.15, flow) * (1.0 - smoothstep(0.55, 0.7, flow));
    alpha = 0.55 + 0.45 * dash;
  } else if (hasSel) {
    alpha = 0.30;
  }
  return vec4f(col, alpha);
}
`;

/* ---------------- 港口 ---------------- */
export const PORT_SHADER = CAMERA_WGSL + /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) data: vec4f, // size, flags, level, congestion
};

@vertex fn vs(
  @location(0) corner: vec2f,
  @location(1) iPos: vec2f,
  @location(2) iData: vec4f
) -> VSOut {
  let size = iData.x;
  let base = worldToClip(iPos.x, iPos.y, 0.0);
  let off = vec2f(corner.x * size / (cam.vw * 0.5), corner.y * size / (cam.vh * 0.5));
  var o: VSOut;
  o.pos = vec4f(base.xy + off, 0.0, 1.0);
  o.uv = corner;
  o.data = iData;
  return o;
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  let flags = in.data.y;
  let selected = (flags - floor(flags / 2.0) * 2.0) > 0.5;
  let hovered = (floor(flags / 2.0) - floor(flags / 4.0) * 2.0) > 0.5;
  let congested = (floor(flags / 4.0) - floor(flags / 8.0) * 2.0) > 0.5;
  let risky = (floor(flags / 8.0) - floor(flags / 16.0) * 2.0) > 0.5;
  let locked = (floor(flags / 16.0) - floor(flags / 32.0) * 2.0) > 0.5;

  let uv = in.uv;
  // 菱形节点
  let d = abs(uv.x) + abs(uv.y);
  let aa = 0.12;
  var col = vec3f(0.82, 0.88, 0.89);
  var alpha = 0.0;
  // 主体菱形
  let body = 1.0 - smoothstep(0.62 - aa, 0.62 + aa, d);
  // 描边环
  let ring = (1.0 - smoothstep(0.92 - aa, 0.92 + aa, d)) - body;
  alpha = body * 0.92 + ring;
  col = mix(vec3f(0.10, 0.16, 0.19), col, body);
  if (congested) { col = mix(col, vec3f(0.96, 0.70, 0.20), body * 0.85); }
  if (risky) { col = mix(col, vec3f(0.93, 0.42, 0.40), body * 0.85); }
  if (locked) {
    // 未解锁港口：灰色半透明
    col = mix(col, vec3f(0.40, 0.45, 0.48), 0.8);
    alpha *= 0.42;
  }
  if (hovered) { col = mix(col, vec3f(0.35, 0.85, 0.78), 0.5); }
  if (selected) {
    // 暖橙选中
    col = mix(col, vec3f(0.98, 0.68, 0.16), 0.75);
    let pulse = 0.75 + 0.25 * sin(cam.time * 3.0);
    alpha = min(1.0, alpha * pulse + ring * 0.6);
  }
  if (alpha < 0.02) { discard; }
  return vec4f(col, alpha);
}
`;

/* ---------------- 船舶 ---------------- */
export const SHIP_SHADER = CAMERA_WGSL + /* wgsl */ `
struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) data: vec4f,  // size, flags, typeIdx, unused
  @location(2) heading: f32,
};

@vertex fn vs(
  @location(0) corner: vec2f,
  @location(1) iPos: vec2f,
  @location(2) iData: vec4f, // size, flags, typeIdx, heading
) -> VSOut {
  let size = iData.x;
  let base = worldToClip(iPos.x, iPos.y, 0.0);
  let off = vec2f(corner.x * size / (cam.vw * 0.5), corner.y * size / (cam.vh * 0.5));
  var o: VSOut;
  o.pos = vec4f(base.xy + off, 0.0, 1.0);
  o.uv = corner;
  o.data = vec4f(iData.x, iData.y, iData.z, 0.0);
  o.heading = iData.w;
  return o;
}

fn shipDist(p: vec2f) -> f32 {
  // 船体：长轴 x（船头 +x），半长 1.0
  let taper = smoothstep(0.05, 0.95, p.x) * 0.62;
  let stern = smoothstep(-0.2, -1.0, p.x) * 0.18;
  let hw = 0.40 * (1.0 - taper - stern);
  let d = abs(p) - vec2f(0.78, hw);
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  let flags = in.data.y;
  let selected = (flags - floor(flags / 2.0) * 2.0) > 0.5;
  let hovered = (floor(flags / 2.0) - floor(flags / 4.0) * 2.0) > 0.5;
  let risky = (floor(flags / 4.0) - floor(flags / 8.0) * 2.0) > 0.5;
  let inPort = (floor(flags / 8.0) - floor(flags / 16.0) * 2.0) > 0.5;

  // 旋转到航向
  let c = cos(-in.heading);
  let s = sin(-in.heading);
  let p = vec2f(in.uv.x * c - in.uv.y * s, in.uv.x * s + in.uv.y * c);

  let d = shipDist(p);
  let aa = 0.10;
  let body = 1.0 - smoothstep(-aa, aa, d);
  let edge = (1.0 - smoothstep(0.10 - aa, 0.10 + aa, d)) - body;

  var col = vec3f(0.90, 0.93, 0.94);
  if (inPort) { col = vec3f(0.70, 0.78, 0.80); }
  // 船桥（上层建筑小白块在船尾）
  let bridge = step(abs(p.x + 0.55), 0.13) * step(abs(p.y), 0.20);
  col = mix(col, vec3f(0.55, 0.65, 0.68), bridge * body * 0.8);

  var alpha = body + edge * 0.9;
  var edgeCol = vec3f(0.10, 0.15, 0.18);
  if (risky) {
    let pulse = 0.5 + 0.5 * sin(cam.time * 5.0);
    col = mix(col, vec3f(0.95, 0.45, 0.42), 0.55 * pulse);
    edgeCol = vec3f(0.95, 0.45, 0.42);
  }
  if (hovered) { edgeCol = vec3f(0.35, 0.85, 0.78); }
  if (selected) {
    let pulse = 0.8 + 0.2 * sin(cam.time * 3.0);
    edgeCol = vec3f(0.98, 0.68, 0.16) * pulse;
    alpha = min(1.0, alpha * 1.1);
  }
  let finalCol = mix(edgeCol, col, body);
  if (alpha < 0.02) { discard; }
  return vec4f(finalCol, alpha);
}
`;
