import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startTrial } from '../dist/server/app.js';

export async function localHost(ipc = false, options = {}) {
  const name = 'mg-trial-' + randomUUID();
  const socketPath = ipc ? (process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name + '.sock')) : undefined;
  const app = await startTrial({ ...options, port: 0, socketPath });
  const endpoint = ipc ? { origin: 'http://localhost', socketPath } : 'http://127.0.0.1:' + app.port;
  return { endpoint, close: () => app.close() };
}

function origin(base) { return typeof base === 'string' ? base : base.origin; }

export function requestAt(base, path, init = {}) {
  const signal = AbortSignal.timeout(8000);
  if (typeof base === 'string') return fetch(base + path, { ...init, signal });
  return new Promise((resolve, reject) => {
    const req = request(origin(base) + path, { ...init, signal, socketPath: base.socketPath, agent: false }, res => {
      const chunks = [];
      res.on('data', data => chunks.push(data));
      res.on('error', reject);
      res.on('end', () => {
        const headers = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

export function dial(base, options = {}, path = '/live') {
  const endpoint = new URL(path, origin(base));
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(endpoint, { origin: origin(base), handshakeTimeout: 8000,
    ...(typeof base === 'string' ? {} : { createConnection: () => connect(base.socketPath) }), ...options });
}

export async function post(base, path, cookie, data) {
  const headers = { Origin: origin(base) };
  if (cookie) headers.Cookie = cookie;
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  const response = await requestAt(base, path, { method: 'POST', headers, body: JSON.stringify(data) });
  const body = await response.json();
  return { status: response.status, body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

export async function openPeer(base, cookie, { path = '/live', welcomeType = 'welcome' } = {}) {
  const socket = dial(base, { headers: { Cookie: cookie } }, path);
  const events = new EventEmitter();
  const records = [];
  let terminal;
  socket.on('error', error => { terminal = error; events.emit('change'); });
  socket.on('close', () => { terminal ??= new Error('Connection closed'); events.emit('change'); });
  socket.on('message', bytes => {
    const raw = bytes.toString();
    records.push({ message: JSON.parse(raw), raw, at: performance.now(), bytes: bytes.length });
    events.emit('change');
  });
  function until(predicate, start = 0, timeout = 6000) {
    return new Promise((resolve, reject) => {
      let index = start;
      function finish(error, result) {
        clearTimeout(timer);
        events.off('change', examine);
        if (error) reject(error); else resolve(result);
      }
      function examine() {
        while (index < records.length) {
          const row = records[index++];
          if (predicate(row.message)) { finish(null, row); return; }
        }
        if (terminal) finish(terminal);
      }
      const timer = setTimeout(() => finish(new Error('Timed out waiting for a room message')), timeout);
      events.on('change', examine);
      examine();
    });
  }
  try {
    const { message: welcome } = await until(m => m.type === welcomeType);
    return { socket, records, until, welcome,
      send: message => socket.send(JSON.stringify(message)),
      drop: () => new Promise(resolve => {
        if (socket.readyState === WebSocket.CLOSED) { resolve(); return; }
        socket.once('close', resolve);
        socket.terminate();
      }),
    };
  } catch (error) { socket.terminate(); throw error; }
}
