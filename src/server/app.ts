import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { displayName } from '../shared/party.js';
import { isRecord } from '../shared/value.js';
import { RECONNECT_GRACE_MS, isRoomCode, partyPaths, trialPaths } from '../shared/session.js';
import type { RoomPaths } from '../shared/session.js';
import { AdmissionError } from './activity.js';
import type { Activity, Admission, Peer } from './activity.js';
import { PartyRoom } from './party.js';
import { TrialActivity } from './trial-activity.js';

const html = 'text/html; charset=utf-8', js = 'text/javascript; charset=utf-8', css = 'text/css; charset=utf-8';
const trialPage = new URL('../../web/index.html', import.meta.url);
const assets = new Map<string, [URL, string]>([
  ['/', [new URL('../site/index.html', import.meta.url), html]],
  ['/trial', [trialPage, html]], ['/trial/', [trialPage, html]],
  ['/style.css', [new URL('../../web/style.css', import.meta.url), css]],
  ['/web/client.js', [new URL('../web/client.js', import.meta.url), js]],
  ['/web/connection.js', [new URL('../web/connection.js', import.meta.url), js]],
  ['/shared/metrics.js', [new URL('../shared/metrics.js', import.meta.url), js]],
  ['/shared/protocol.js', [new URL('../shared/protocol.js', import.meta.url), js]],
  ['/shared/session.js', [new URL('../shared/session.js', import.meta.url), js]],
]);

class Channel implements Peer {
  readonly id = randomUUID();
  socket?: WebSocket;
  get online() { return this.socket?.readyState === WebSocket.OPEN; }
  send(message: object, replaceable = false) {
    const ws = this.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 256 * 1024) { ws.terminate(); return; }
    if (!replaceable || ws.bufferedAmount < 32 * 1024) ws.send(JSON.stringify(message));
  }
}
interface Space { paths: RoomPaths; cookie: string; make: (code: string, gameId?: string) => Activity; rooms: Map<string, Activity> }
interface Session {
  token: string; space: Space; room: Activity; peer: Channel; expiresAt: number; timer?: NodeJS.Timeout;
}
interface Options { port?: number; host?: string; origins?: string[]; graceMs?: number; maxRooms?: number; socketPath?: string }

function json(res: ServerResponse, status: number, body: object) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
}
function cookie(req: IncomingMessage, name: string, token: string) {
  const secure = req.headers.origin?.startsWith('https://') ? '; Secure' : '';
  return name + '=' + token + '; Path=/; HttpOnly; SameSite=Lax' + secure + (token ? '' : '; Max-Age=0');
}

async function readAdmission(req: IncomingMessage): Promise<Admission> {
  if (!req.headers['transfer-encoding'] && !Number(req.headers['content-length'])) return {};
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new AdmissionError('Expected a JSON object.', 415);
  const parts: Buffer[] = [];
  let size = 0;
  for await (const data of req) {
    size += data.length;
    if (size > 1024) throw new AdmissionError('Guest details are too large.', 413);
    parts.push(data);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(parts).toString()); } catch { throw new AdmissionError('Invalid JSON.', 400); }
  if (!isRecord(body)) throw new AdmissionError('Expected guest details.', 400);
  const options: Admission = {};
  if (body.gameId !== undefined) {
    if (typeof body.gameId !== 'string') throw new AdmissionError('Choose a game from the catalog.', 400);
    options.gameId = body.gameId;
  }
  if (body.name !== undefined && body.name !== '') {
    const name = displayName(body.name);
    if (!name) throw new AdmissionError('Enter a name of up to 24 characters.', 400);
    options.name = name;
  }
  if (body.role !== undefined) {
    if (body.role !== 'player' && body.role !== 'spectator') throw new AdmissionError('Unknown party role.', 400);
    options.role = body.role;
  }
  return options;
}

export async function startServer(options: Options = {}) {
  const host = options.host ?? '127.0.0.1';
  const graceMs = options.graceMs ?? RECONNECT_GRACE_MS;
  const origins = new Set<string>(), hosts = new Set<string>();
  function allowOrigin(value: string) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value.replace(/\/$/, '')) {
      throw new Error('Expected an HTTP(S) origin without credentials, a path, query or fragment.');
    }
    origins.add(url.origin);
    hosts.add(url.host);
  }
  for (const value of options.origins ?? []) allowOrigin(value);
  const trial: Space = { paths: trialPaths, cookie: 'mg_trial', rooms: new Map(), make: code => new TrialActivity(code, graceMs) };
  const parties: Space = { paths: partyPaths, cookie: 'mg_party', rooms: new Map(), make: (code, gameId) => new PartyRoom(code, gameId) };
  const spaces = [trial, parties];
  const sessions = new Map<string, Session>();
  const admissions = new Map<string, { count: number; until: number }>();
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 2048 });
  const alive = new WeakSet<WebSocket>();

  function release(session: Session) {
    if (!sessions.delete(session.token)) return;
    clearTimeout(session.timer);
    const old = session.peer.socket;
    session.peer.socket = undefined;
    session.room.leave(session.peer, performance.now());
    if (!session.room.size) {
      session.room.dispose();
      session.space.rooms.delete(session.room.code);
    }
    old?.close(4003, 'Seat released');
  }
  function reserve(session: Session) {
    clearTimeout(session.timer);
    session.expiresAt = performance.now() + graceMs;
    session.timer = setTimeout(() => release(session), graceMs);
  }
  function sessionFor(req: IncomingMessage, space: Space): Session | undefined {
    const prefix = space.cookie + '=';
    const token = req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(prefix))?.slice(prefix.length);
    const session = token && token.length === 43 ? sessions.get(token) : undefined;
    if (!session || session.space !== space) return;
    if (session.expiresAt <= performance.now()) { release(session); return; }
    return session;
  }
  function admit(ip: string): boolean {
    const now = performance.now();
    let window = admissions.get(ip);
    if (!window || window.until <= now) {
      if (!window && admissions.size >= 512) return false;
      window = { count: 0, until: now + 60_000 };
      admissions.set(ip, window);
    }
    return ++window.count <= 90;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!hosts.has(req.headers.host ?? '')) return json(res, 403, { error: 'Host is not configured.' });
    const [path, query] = (req.url ?? '/').split('?');
    if (req.method === 'GET') {
      if (path === '/api/health') return json(res, 200, { status: 'ready', version: 1 });
      const space = spaces.find(s => s.paths.session === path);
      if (space) return json(res, 200, { room: sessionFor(req, space)?.room.code ?? null });
      let asset = assets.get(path);
      if (path === '/' && new URLSearchParams(query).has('room')) asset = [trialPage, html];
      if (/^\/assets\/[a-zA-Z0-9_-]+\.(css|js)$/.test(path)) {
        asset = [new URL('../site' + path, import.meta.url), path.endsWith('.js') ? js : css];
      }
      if (!asset) return json(res, 404, { error: 'Unknown route.' });
      const connect = [...origins].map(o => o.replace(/^http/, 'ws')).join(' ');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' " +
        connect + "; img-src 'self' data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
      let body: Buffer;
      try { body = await readFile(asset[0]); } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return json(res, 404, { error: 'Asset unavailable. Rebuild or refresh the application.' });
        throw err;
      }
      res.writeHead(200, { 'Content-Type': asset[1] });
      res.end(body);
      return;
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'Method unavailable.' });
    if (!origins.has(req.headers.origin ?? '')) return json(res, 403, { error: 'Origin is not configured.' });
    const space = spaces.find(s => path === s.paths.leave || path === s.paths.create || path.startsWith(s.paths.create + '/'));
    if (!space) return json(res, 404, { error: 'Unknown route.' });
    const create = path === space.paths.create;
    const leave = path === space.paths.leave;
    const joinCode = path.slice(space.paths.create.length + 1).split('/')[0];
    if (!create && !leave && (!isRoomCode(joinCode) || path !== space.paths.create + '/' + joinCode + '/join')) {
      return json(res, 404, { error: 'Room not found.' });
    }
    const hasBody = req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0);
    if (hasBody && (space === trial || leave)) return json(res, 413, { error: 'This action takes an empty body.' });
    const details = hasBody ? await readAdmission(req) : {};
    if (!create && details.gameId !== undefined) return json(res, 400, { error: 'The host chooses the game in the lobby.' });
    const existing = sessionFor(req, space);
    if (leave) {
      if (existing) release(existing);
      res.setHeader('Set-Cookie', cookie(req, space.cookie, ''));
      return json(res, 200, { room: null });
    }
    if (existing) {
      if (!create && existing.room.code === joinCode) return json(res, 200, { room: existing.room.code });
      return json(res, 409, { error: 'Leave your current room before starting another.' });
    }
    if (!admit(req.socket.remoteAddress ?? 'local')) return json(res, 429, { error: 'Too many joins. Try again in a minute.' });
    let room = space.rooms.get(joinCode);
    if (create) {
      if (trial.rooms.size + parties.rooms.size >= (options.maxRooms ?? 64)) return json(res, 503, { error: 'All rooms are in use.' });
      let key = newCode();
      while (space.rooms.has(key)) key = newCode();
      room = space.make(key, details.gameId);
    }
    if (!room) return json(res, 404, { error: 'Room not found or expired.' });
    const peer = new Channel();
    try { room.join(peer, details, performance.now()); } catch (err) {
      if (create) room.dispose();
      throw err;
    }
    if (create) space.rooms.set(room.code, room);
    const token = randomBytes(32).toString('base64url');
    const session: Session = { token, room, space, peer, expiresAt: Infinity };
    sessions.set(token, session);
    reserve(session);
    res.setHeader('Set-Cookie', cookie(req, space.cookie, token));
    return json(res, create ? 201 : 200, { room: room.code });
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch(err => {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      if (err instanceof AdmissionError) json(res, err.status, { error: err.message });
      else json(res, 500, { error: 'The server could not complete this request.' });
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.on('upgrade', (req, raw, head) => {
    raw.on('error', () => raw.destroy());
    const space = spaces.find(s => s.paths.live === req.url);
    if (!space || !hosts.has(req.headers.host ?? '') || !origins.has(req.headers.origin ?? '')) {
      raw.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    const session = sessionFor(req, space);
    if (!session) { raw.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    wss.handleUpgrade(req, raw, head, ws => {
      const { peer, room } = session;
      const old = peer.socket;
      peer.socket = ws;
      clearTimeout(session.timer);
      session.expiresAt = Infinity;
      old?.close(4001, 'Seat opened in another tab');
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        if (peer.socket !== ws) return;
        peer.socket = undefined;
        reserve(session);
        room.disconnect(peer, performance.now());
      });
      room.open(peer, performance.now());
      let start = performance.now(), received = 0;
      ws.on('message', (data, binary) => {
        if (peer.socket !== ws) return;
        const now = performance.now();
        if (now - start >= 1000) { start = now; received = 0; }
        if (++received > 75 || binary) { ws.close(1008, 'Unsupported traffic'); return; }
        let input: unknown;
        try { input = JSON.parse(data.toString()); } catch { input = null; }
        room.receive(peer, input, now);
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    const address = options.socketPath ? { path: options.socketPath } : { port: options.port ?? 4173, host };
    server.listen(address, () => { server.off('error', reject); resolve(); });
  });
  const port = options.socketPath ? 0 : (server.address() as AddressInfo).port;
  if (options.socketPath) allowOrigin('http://localhost');
  else { allowOrigin('http://127.0.0.1:' + port); allowOrigin('http://localhost:' + port); }
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
    const now = performance.now();
    for (const [ip, value] of admissions) if (value.until <= now) admissions.delete(ip);
  }, 15_000);
  return { port, origins: [...origins], allowOrigin,
    async close() {
      clearInterval(heartbeat);
      for (const session of sessions.values()) { clearTimeout(session.timer); session.peer.socket = undefined; }
      for (const space of spaces) for (const room of space.rooms.values()) room.dispose();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}

// Kept for existing Phase 0 probe clients.
export { startServer as startTrial };
