/**
 * WebGPU 世界渲染器：设备生命周期、渲染管线与每帧绘制。
 * 业务层仅通过此类访问 GPU；React 组件不直接创建 GPU 资源。
 */
import { OCEAN_SHADER, LAND_SHADER, RISK_SHADER, ROUTE_SHADER, PORT_SHADER, SHIP_SHADER } from './shaders';
import { buildLandMesh, buildRiskMeshes, buildRouteMeshes } from './geometry';
import { CameraController } from './camera';

export interface RendererCapabilities {
  backend: 'webgpu';
  adapterInfo: string;
  maxTextureSize: number;
}

export interface RenderShip {
  id: string; x: number; y: number; heading: number; size: number; flags: number; typeIdx: number;
}
export interface RenderPort { id: string; x: number; y: number; level: number; flags: number }

export interface RenderFrame {
  time: number;
  ships: RenderShip[];
  ports: RenderPort[];
  selectedRouteIdx: number;
  capeMode: 0 | 1 | 2;      // 0 隐藏 1 预览 2 启用
  layers: { routes: boolean; ports: boolean; ships: boolean; risk: boolean };
  lowFx: boolean;
}

export type DeviceLostHandler = (reason: string) => void;

export class WebGPUWorldRenderer {
  readonly camera = new CameraController();
  private device: GPUDevice | null = null;
  private ctx: GPUCanvasContext | null = null;
  private format: GPUTextureFormat = 'bgra8unorm';
  private canvas: HTMLCanvasElement | null = null;
  private onDeviceLost: DeviceLostHandler | null = null;
  private disposed = false;

  private pipelines: Record<string, GPURenderPipeline> = {};
  private cameraBuf!: GPUBuffer;
  private routeParamBuf!: GPUBuffer;
  private bindGroups: Record<string, GPUBindGroup> = {};
  private landBuf!: GPUBuffer; private landCount = 0;
  private riskBuf!: GPUBuffer; private riskRanges: { offset: number; count: number }[] = [];
  private routeBuf!: GPUBuffer; private routeCount = 0;
  private capeBuf!: GPUBuffer; private capeCount = 0;
  private quadBuf!: GPUBuffer;
  private portInstBuf!: GPUBuffer;
  private shipInstBuf!: GPUBuffer;
  private dpr = 1;
  private lowFx = false;

  async initialize(canvas: HTMLCanvasElement, onDeviceLost: DeviceLostHandler): Promise<RendererCapabilities> {
    this.canvas = canvas;
    this.onDeviceLost = onDeviceLost;
    if (!navigator.gpu) throw new Error('NO_WEBGPU_API');
    let adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('NO_ADAPTER');
    const device = await adapter.requestDevice();
    if (!device) throw new Error('NO_DEVICE');
    this.device = device;
    device.onuncapturederror = (e) => {
      console.error('WebGPU 未捕获错误:', e.error.message);
    };
    device.lost.then((info) => {
      if (this.disposed) return;
      console.warn('WebGPU device lost:', info.reason, info.message);
      this.onDeviceLost?.(info.reason);
    });
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('NO_CONTEXT');
    this.ctx = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.configure();

    this.createResources();
    const info = adapter.info;
    return {
      backend: 'webgpu',
      adapterInfo: info ? `${info.vendor} ${info.architecture}`.trim() || 'WebGPU Adapter' : 'WebGPU Adapter',
      maxTextureSize: device.limits.maxTextureDimension2D,
    };
  }

  private configure() {
    if (!this.device || !this.ctx || !this.canvas) return;
    this.ctx.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
  }

  setLowFx(v: boolean) { this.lowFx = v; }

  private createResources() {
    const device = this.device!;
    // 静态几何
    const land = buildLandMesh();
    this.landCount = land.count;
    this.landBuf = this.makeBuffer(land.positions, GPUBufferUsage.VERTEX);
    const risk = buildRiskMeshes();
    this.riskBuf = this.makeBuffer(risk.vertexData, GPUBufferUsage.VERTEX);
    this.riskRanges = risk.ranges.map((r) => ({ offset: r.offset, count: r.count }));
    const routes = buildRouteMeshes();
    this.routeBuf = this.makeBuffer(routes.main.vertexData, GPUBufferUsage.VERTEX);
    this.routeCount = routes.main.count;
    this.capeBuf = this.makeBuffer(routes.cape.vertexData, GPUBufferUsage.VERTEX);
    this.capeCount = routes.cape.count;
    this.quadBuf = this.makeBuffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1]), GPUBufferUsage.VERTEX);

    this.cameraBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.routeParamBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.portInstBuf = device.createBuffer({ size: 64 * 4 * 6 * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.shipInstBuf = device.createBuffer({ size: 256 * 4 * 6 * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });

    const blend: GPUBlendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const bgl0 = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    const bglRoute = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    const pl0 = device.createPipelineLayout({ bindGroupLayouts: [bgl0] });
    const plRoute = device.createPipelineLayout({ bindGroupLayouts: [bglRoute] });

    const mk = (code: string, layout: GPUPipelineLayout, buffers: GPUVertexBufferLayout[], useBlend: boolean): GPURenderPipeline => {
      const mod = device.createShaderModule({ code });
      return device.createRenderPipeline({
        layout,
        vertex: { module: mod, entryPoint: 'vs', buffers },
        fragment: { module: mod, entryPoint: 'fs', targets: [{ format: this.format, blend: useBlend ? blend : undefined }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      });
    };

    this.pipelines.ocean = mk(OCEAN_SHADER, pl0, [], false);
    this.pipelines.land = mk(LAND_SHADER, pl0, [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }], false);
    this.pipelines.risk = mk(RISK_SHADER, pl0, [{
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x2' },
        { shaderLocation: 1, offset: 8, format: 'float32x4' },
      ],
    }], true);
    this.pipelines.route = mk(ROUTE_SHADER, plRoute, [{
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x2' },
        { shaderLocation: 1, offset: 8, format: 'float32x2' },
        { shaderLocation: 2, offset: 16, format: 'float32' },
        { shaderLocation: 3, offset: 20, format: 'float32' },
      ],
    }], true);
    // 实例数据单缓冲交错布局：每实例 6 个 f32（iPos.xy + iData.xyzw），共 24 字节。
    // 注意：着色器消费的每个槽位都必须在绘制前绑定，否则整帧命令缓冲被判无效。
    const instLayout: GPUVertexBufferLayout[] = [
      { arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] },
      {
        arrayStride: 24, stepMode: 'instance',
        attributes: [
          { shaderLocation: 1, offset: 0, format: 'float32x2' },
          { shaderLocation: 2, offset: 8, format: 'float32x4' },
        ],
      },
    ];
    this.pipelines.port = mk(PORT_SHADER, pl0, instLayout, true);
    this.pipelines.ship = mk(SHIP_SHADER, pl0, instLayout, true);

    this.bindGroups.cam = device.createBindGroup({ layout: bgl0, entries: [{ binding: 0, resource: { buffer: this.cameraBuf } }] });
    this.bindGroups.route = device.createBindGroup({
      layout: bglRoute,
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuf } },
        { binding: 1, resource: { buffer: this.routeParamBuf } },
      ],
    });
  }

  private makeBuffer(data: Float32Array, usage: GPUBufferUsageFlags): GPUBuffer {
    const device = this.device!;
    const buf = device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buf, 0, data as Float32Array<ArrayBuffer>);
    return buf;
  }

  resize(width: number, height: number, dpr: number) {
    if (!this.canvas) return;
    const maxDpr = this.lowFx ? 1 : 2;
    this.dpr = Math.min(dpr, maxDpr);
    const w = Math.max(8, Math.floor(width * this.dpr));
    const h = Math.max(8, Math.floor(height * this.dpr));
    // 仅在尺寸真正变化时重设位图尺寸——canvas.width 赋值会销毁位图，
    // 面板开合动画期间 ResizeObserver 连续触发，重复赋值会造成画面闪烁。
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.camera.resize(width, height);
  }

  /** 每帧渲染 */
  render(frame: RenderFrame) {
    const device = this.device;
    const ctx = this.ctx;
    if (!device || !ctx) return;
    const encoder = device.createCommandEncoder();
    const view = ctx.getCurrentTexture().createView();
    this.encodeFrame(encoder, view, frame);
    device.queue.submit([encoder.finish()]);
  }

  /** 将一帧完整场景录制到指定视图的渲染通道（render 与离屏诊断共用） */
  private encodeFrame(encoder: GPUCommandEncoder, view: GPUTextureView, frame: RenderFrame) {
    const device = this.device!;
    const cam = this.camera.cam;
    const { w, h } = this.camera.viewport;

    device.queue.writeBuffer(this.cameraBuf, 0, new Float32Array([cam.cx, cam.cy, cam.scale * this.dpr, frame.time, w * this.dpr, h * this.dpr, 0, 0]));

    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', clearValue: { r: 0.05, g: 0.09, b: 0.12, a: 1 }, storeOp: 'store' }],
    });

    // 1. 海洋
    pass.setPipeline(this.pipelines.ocean);
    pass.setBindGroup(0, this.bindGroups.cam);
    pass.draw(3);

    // 2. 陆地
    pass.setPipeline(this.pipelines.land);
    pass.setBindGroup(0, this.bindGroups.cam);
    pass.setVertexBuffer(0, this.landBuf);
    pass.draw(this.landCount, 3);

    // 3. 风险区
    if (frame.layers.risk) {
      pass.setPipeline(this.pipelines.risk);
      pass.setBindGroup(0, this.bindGroups.cam);
      pass.setVertexBuffer(0, this.riskBuf);
      for (const r of this.riskRanges) pass.draw(r.count, 3, r.offset, 0);
    }

    // 4-5. 航线（含好望角备选）
    if (frame.layers.routes) {
      pass.setPipeline(this.pipelines.route);
      pass.setBindGroup(0, this.bindGroups.route);
      device.queue.writeBuffer(this.routeParamBuf, 0, new Float32Array([frame.selectedRouteIdx, 1, 0, frame.time]));
      pass.setVertexBuffer(0, this.routeBuf);
      pass.draw(this.routeCount, 3);
      if (frame.capeMode > 0 && this.capeCount > 0) {
        device.queue.writeBuffer(this.routeParamBuf, 0, new Float32Array([-1, 1, 1, frame.time]));
        pass.setVertexBuffer(0, this.capeBuf);
        pass.draw(this.capeCount, 3);
      }
    }

    // 6. 港口
    if (frame.layers.ports && frame.ports.length) {
      const data = new Float32Array(frame.ports.length * 3 * 6);
      let k = 0;
      for (const p of frame.ports) {
        for (const off of [-360, 0, 360]) {
          data[k++] = p.x + off; data[k++] = p.y;
          data[k++] = 7 + p.level * 1.6; data[k++] = p.flags; data[k++] = p.level; data[k++] = 0;
        }
      }
      device.queue.writeBuffer(this.portInstBuf, 0, data);
      pass.setPipeline(this.pipelines.port);
      pass.setBindGroup(0, this.bindGroups.cam);
      pass.setVertexBuffer(0, this.quadBuf);
      pass.setVertexBuffer(1, this.portInstBuf);
      pass.draw(6, frame.ports.length * 3);
    }

    // 7. 船舶
    if (frame.layers.ships && frame.ships.length) {
      const data = new Float32Array(frame.ships.length * 3 * 6);
      let k = 0;
      for (const s of frame.ships) {
        for (const off of [-360, 0, 360]) {
          data[k++] = s.x + off; data[k++] = s.y;
          data[k++] = s.size; data[k++] = s.flags; data[k++] = s.typeIdx; data[k++] = s.heading;
        }
      }
      device.queue.writeBuffer(this.shipInstBuf, 0, data);
      pass.setPipeline(this.pipelines.ship);
      pass.setBindGroup(0, this.bindGroups.cam);
      pass.setVertexBuffer(0, this.quadBuf);
      pass.setVertexBuffer(1, this.shipInstBuf);
      pass.draw(6, frame.ships.length * 3);
    }

    pass.end();
  }

  /**
   * 诊断：将一帧渲染到离屏纹理并回读像素。
   * 不经过画布呈现环节，用于区分「渲染异常」与「呈现/合成异常」。
   */
  async debugRenderOffscreen(frame: RenderFrame): Promise<{ data: Uint8Array; width: number; height: number; bytesPerRow: number } | null> {
    const device = this.device;
    if (!device) return null;
    const width = 960, height = 540;
    const tex = device.createTexture({ size: { width, height }, format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const encoder = device.createCommandEncoder();
    this.encodeFrame(encoder, tex.createView(), frame);
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    const buf = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    encoder.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow }, { width, height });
    device.queue.submit([encoder.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const data = new Uint8Array(buf.getMappedRange()).slice();
    buf.unmap();
    buf.destroy();
    tex.destroy();
    return { data, width, height, bytesPerRow };
  }

  /** 航线集合变化（自建航线）后重建航线网格缓冲 */
  rebuildRoutes() {
    const device = this.device;
    if (!device) return;
    const routes = buildRouteMeshes();
    this.routeBuf.destroy();
    this.routeBuf = this.makeBuffer(routes.main.vertexData, GPUBufferUsage.VERTEX);
    this.routeCount = routes.main.count;
    this.capeBuf.destroy();
    this.capeBuf = this.makeBuffer(routes.cape.vertexData, GPUBufferUsage.VERTEX);
    this.capeCount = routes.cape.count;
  }

  /** 设备丢失后的恢复 */
  async recover(): Promise<boolean> {
    if (!this.canvas) return false;
    try {
      this.destroyGpu();
      await this.initialize(this.canvas, this.onDeviceLost!);
      return true;
    } catch (e) {
      console.error('WebGPU 恢复失败', e);
      return false;
    }
  }

  private destroyGpu() {
    for (const b of [this.landBuf, this.riskBuf, this.routeBuf, this.capeBuf, this.quadBuf, this.cameraBuf, this.routeParamBuf, this.portInstBuf, this.shipInstBuf]) {
      try { b?.destroy(); } catch { /* 忽略 */ }
    }
    try { this.device?.destroy(); } catch { /* 忽略 */ }
    this.device = null;
  }

  dispose() {
    this.disposed = true;
    this.destroyGpu();
  }
}
