/**
 * 体感手柄桥：连接控制器 PC 接收端的 ws?role=game 通道。
 *
 * 控制器服务（controller/pc-receiver-demo/server.py）把动作事件（event）和连续姿态（pose）
 * 推给游戏客户端；协议见 docs/hardware/protocol.md v0.2 §8，对接说明见
 * docs/hardware/game-integration.md。
 *
 * 这个模块只负责「连接 / 断线重连 / 解析 JSON / 回调」，不碰游戏状态；
 * 由 main.ts 把 event 翻译成 CAST / STRIKE / REEL_START / REEL_STOP。
 */

export interface ControllerEventMessage {
  name: string;                 // cast | lift | reel
  phase: string | null;         // reel: start | tick | stop
  confidence: number;
  detail: Record<string, unknown>;
  t: number;                    // PC 单调时钟 ms
}

export interface ControllerPoseMessage {
  rodTilt: number;              // 竿仰角 °
  rodDir: number;               // 竿水平朝向 °
  rollRate: number;             // 绕竿轴角速度 °/s
  rollDeg: number;              // 自 reel/start 起累计线轮转角 °
  quality: string;              // uncalibrated | calibrating | ok | lost
  t: number;
}

export interface ControllerStatusMessage {
  phoneConnected: boolean;      // 是否有手机（控制器）连在控制器服务上
  device: string | null;
}

export interface ControllerBridgeHandlers {
  /** 与控制器服务的 WebSocket 连接状态变化 */
  onLinkChange?: (connected: boolean) => void;
  /** 控制器服务转发的 status（手机是否在线） */
  onStatus?: (status: ControllerStatusMessage) => void;
  /** 动作事件 cast / lift / reel */
  onEvent?: (event: ControllerEventMessage) => void;
  /** 约 30Hz 的连续姿态流 */
  onPose?: (pose: ControllerPoseMessage) => void;
}

const DEFAULT_CONTROLLER_PORT = 8443;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 默认地址：与页面同一台主机的 8443（控制器 PC 服务默认 HTTPS/WSS 端口） */
export function defaultControllerUrl(): string {
  const host = window.location.hostname || 'localhost';
  return `wss://${host}:${DEFAULT_CONTROLLER_PORT}/ws?role=game`;
}

/**
 * 解析页面地址里的 ?controller= 参数：
 *   缺省 / 0 / off       → null（不自动连接，可在顶栏点「体感手柄」手动连接）
 *   1 / on               → 默认地址 wss://<当前主机>:8443/ws?role=game
 *   wss://host:8443/ws   → 按给定地址连接（缺 role 自动补 role=game；缺路径补 /ws）
 */
export function controllerUrlFromQuery(search: string): string | null {
  const raw = new URLSearchParams(search).get('controller');
  if (raw === null) {
    return null;
  }
  const value = raw.trim();
  if (value === '' || value === '0' || value === 'off' || value === 'false') {
    return null;
  }
  if (value === '1' || value === 'on' || value === 'true') {
    return defaultControllerUrl();
  }
  let url: URL;
  try {
    url = new URL(value, window.location.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return null;
  }
  if (!url.pathname || url.pathname === '/') {
    url.pathname = '/ws';
  }
  if (!url.searchParams.has('role')) {
    url.searchParams.set('role', 'game');
  }
  return url.toString();
}

/** 控制器服务连接（自动重连，指数退避到 5s） */
export class ControllerBridge {
  private ws: WebSocket | null = null;
  private wanted = false;
  private linkUp = false;
  private retryTimer: number | null = null;
  private retryAttempt = 0;
  private endpointUrl: string;

  constructor(private readonly handlers: ControllerBridgeHandlers, url: string = defaultControllerUrl()) {
    this.endpointUrl = url;
  }

  get endpoint(): string {
    return this.endpointUrl;
  }

  get linkConnected(): boolean {
    return this.linkUp;
  }

  /** 是否处于「想连接」状态（连接中 / 已连接 / 断线重连中） */
  get active(): boolean {
    return this.wanted;
  }

  connect(url?: string): void {
    if (url) {
      this.endpointUrl = url;
    }
    this.wanted = true;
    this.retryAttempt = 0;
    this.closeSocket();
    this.open();
  }

  disconnect(): void {
    this.wanted = false;
    this.retryAttempt = 0;
    this.clearRetry();
    this.closeSocket();
    this.setLinkUp(false);
  }

  private open(): void {
    this.clearRetry();
    if (!this.wanted || this.ws) {
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.endpointUrl);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) {
        return;
      }
      this.retryAttempt = 0;
      this.setLinkUp(true);
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) {
        return;
      }
      this.handleMessage(String(event.data));
    };
    ws.onclose = () => {
      if (this.ws !== ws) {
        return;
      }
      this.ws = null;
      this.setLinkUp(false);
      if (this.wanted) {
        this.scheduleRetry();
      }
    };
    ws.onerror = () => {
      // 浏览器不暴露 WebSocket 错误细节；onclose 会按重试策略重连。
    };
  }

  private closeSocket(): void {
    const old = this.ws;
    this.ws = null;
    if (!old) {
      return;
    }
    old.onopen = null;
    old.onmessage = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close(1000, 'client disconnect');
    } catch {
      // 已经关闭
    }
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null || !this.wanted) {
      return;
    }
    this.retryAttempt += 1;
    const delay = Math.min(5000, 800 * this.retryAttempt);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private setLinkUp(up: boolean): void {
    if (this.linkUp === up) {
      return;
    }
    this.linkUp = up;
    this.handlers.onLinkChange?.(up);
  }

  private handleMessage(text: string): void {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (!isRecord(message) || typeof message.type !== 'string') {
      return;
    }
    if (message.type === 'event') {
      const name = typeof message.name === 'string' ? message.name : '';
      if (!name) {
        return;
      }
      const detail = isRecord(message.detail) ? message.detail : {};
      this.handlers.onEvent?.({
        name,
        phase: typeof detail.phase === 'string' ? detail.phase : null,
        confidence: Number(message.confidence ?? 0),
        detail,
        t: Number(message.t ?? 0),
      });
    } else if (message.type === 'pose') {
      this.handlers.onPose?.({
        rodTilt: Number(message.rod_tilt ?? 0),
        rodDir: Number(message.rod_dir ?? 0),
        rollRate: Number(message.roll_rate ?? 0),
        rollDeg: Number(message.roll_deg ?? 0),
        quality: String(message.quality ?? ''),
        t: Number(message.t ?? 0),
      });
    } else if (message.type === 'status') {
      const controller = isRecord(message.controller) ? message.controller : {};
      this.handlers.onStatus?.({
        phoneConnected: Boolean(controller.connected),
        device: typeof controller.device === 'string' ? controller.device : null,
      });
    }
  }
}
