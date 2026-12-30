/**
 * Netty PK transport (port 9001).
 *
 * The PK arena runs on its own Netty endpoint so multiplayer traffic no longer shares
 * the game WebSocket. Frames are newline-delimited JSON: `ws.send(JSON.stringify(m) + "\n")`.
 * A `?pk=legacy` query keeps the old Spring WebSocket path available as a fallback.
 */
export type PkFrame = Record<string, unknown> & { type: string };

export class PkSocket {
  private ws: WebSocket | null = null;
  private token = '';
  private manual = false;
  private attempt = 0;
  private timer: number | null = null;
  private authenticated = false;

  constructor(
    private readonly endpoint: string | number,
    private readonly onFrame: (frame: PkFrame) => void,
    private readonly onStatus: (status: 'connecting' | 'open' | 'reconnecting' | 'closed') => void = () => {},
  ) {}

  get isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.authenticated);
  }

  connect(token: string): void {
    this.token = token;
    this.manual = false;
    this.attempt = 0;
    this.open();
  }

  send(payload: Record<string, unknown>): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  close(): void {
    this.manual = true;
    this.clearTimer();
    this.authenticated = false;
    const old = this.ws;
    this.ws = null;
    if (old) {
      try {
        old.close(1000, 'client logout');
      } catch {
        // Already closing.
      }
    }
    this.onStatus('closed');
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private open(): void {
    this.clearTimer();
    this.onStatus(this.attempt > 0 ? 'reconnecting' : 'connecting');
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = typeof this.endpoint === 'string'
      ? this.endpoint
      : `${scheme}://${window.location.hostname}:${this.endpoint}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) {
        return;
      }
      this.attempt = 0;
      // Netty endpoint authenticates on the first frame.
      ws.send(`${JSON.stringify({ type: 'AUTH', token: this.token })}\n`);
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) {
        return;
      }
      for (const line of String(event.data).split('\n')) {
        const text = line.trim();
        if (!text) {
          continue;
        }
        try {
          const frame = JSON.parse(text) as PkFrame;
          if (!frame || typeof frame.type !== 'string') {
            continue;
          }
          if (frame.type === 'AUTH_OK') {
            this.authenticated = true;
            this.onStatus('open');
            this.send({ type: 'PK_SNAPSHOT' });
            continue;
          }
          if (frame.type === 'ERROR' && frame.code === 'AUTH_FAILED') {
            this.manual = true;
            this.onStatus('closed');
          }
          this.onFrame(frame);
        } catch (error) {
          console.warn('PK 帧解析失败', error);
        }
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) {
        return;
      }
      this.ws = null;
      this.authenticated = false;
      if (this.manual) {
        return;
      }
      this.attempt += 1;
      this.onStatus('reconnecting');
      const delay = Math.min(5000, 500 * this.attempt);
      this.timer = window.setTimeout(() => this.open(), delay);
    };
    ws.onerror = () => {
      // The close handler owns the reconnect policy.
    };
  }
}
