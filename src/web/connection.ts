import type { RoomPaths } from '../shared/session.js';

export async function roomRequest(path: string, method = 'GET', data?: object): Promise<{ room: string | null }> {
  const response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
    ...(data ? { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } } : {}),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Request failed.');
  return body;
}

interface ConnectionEvents<M> {
  message(value: M, raw: string): void;
  disconnected(): void;
  lost(reason: string): void;
}
export class RoomConnection<M> {
  private socket?: WebSocket;
  private timer?: number;
  private stopped = false;
  private backoff = 250;
  constructor(private paths: RoomPaths, private code: string, private events: ConnectionEvents<M>) {}
  get online() { return this.socket?.readyState === WebSocket.OPEN; }
  start() {
    if (this.stopped || this.socket) return;
    const url = new URL(this.paths.live, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    this.socket = ws;
    ws.onmessage = event => {
      if (this.socket !== ws) return;
      const message: M = JSON.parse(event.data);
      this.backoff = 250;
      this.events.message(message, event.data);
    };
    ws.onclose = event => {
      if (this.socket !== ws || this.stopped) return;
      this.socket = undefined;
      if (event.code === 4001 || event.code === 4003) {
        this.close();
        this.events.lost(event.code === 4001 ? 'Your seat is open in another tab. Rejoin to take control here.' : 'You left the room.');
        return;
      }
      this.events.disconnected();
      this.timer = window.setTimeout(() => void this.resume(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 3000);
    };
  }
  private async resume() {
    try {
      const session = await roomRequest(this.paths.session);
      if (this.stopped) return;
      if (session.room !== this.code) {
        this.close();
        this.events.lost('Your seat expired. You can join again if the room is still open.');
        return;
      }
    } catch { /* The link can be down during the session check. */ }
    this.start();
  }
  send(message: object): boolean {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount >= 16_384) return false;
    ws.send(JSON.stringify(message));
    return true;
  }
  testReconnect() { this.socket?.close(4000, 'Reconnect trial'); }
  close() {
    this.stopped = true;
    window.clearTimeout(this.timer);
    const ws = this.socket;
    this.socket = undefined;
    ws?.close();
  }
}
