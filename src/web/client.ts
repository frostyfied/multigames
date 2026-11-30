import { TRIAL, isRoomCode } from '../shared/protocol.js';
import type { Axis, ClientMessage, SeatNumber, ServerMessage } from '../shared/protocol.js';
import { Readings } from '../shared/metrics.js';
import { trialPaths } from '../shared/session.js';
import { RoomConnection, roomRequest as api } from './connection.js';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error('Missing trial control ' + id);
  return item as T;
}
const codeInput = el<HTMLInputElement>('code');
const route = el<HTMLSelectElement>('route');
const announce = (text: string) => { el('room-message').textContent = text; };
const invited = new URL(location.href).searchParams.get('room')?.trim().toUpperCase() ?? '';
if (isRoomCode(invited)) codeInput.value = invited;

let room = '';
let seat: SeatNumber | null = null;
let channel: RoomConnection<ServerMessage> | null = null;
let pingId = 0;
let sequence = 0;
let readings = new Readings();
const encoder = new TextEncoder();
const pings = new Map<number, number>();
const moves = new Map<number, number>();
const held = new Map<string, string>();
const validKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd']);

function entryBusy(busy: boolean) {
  el<HTMLButtonElement>('create').disabled = busy;
  el<HTMLButtonElement>('join').disabled = busy;
}
function status(text: string, online = false) {
  el('status').textContent = text;
  el('status').dataset.online = String(online);
  el<HTMLButtonElement>('retry').disabled = !online;
}
function transmit(message: ClientMessage) { channel?.send(message); }
function movement() {
  if (!channel?.online || !seat) return;
  const values = new Set(held.values());
  const has = (a: string, b: string) => Number(values.has(a) || values.has(b));
  const x = (has('ArrowRight', 'd') - has('ArrowLeft', 'a')) as Axis;
  const y = (has('ArrowDown', 's') - has('ArrowUp', 'w')) as Axis;
  const seq = ++sequence;
  if (moves.size >= 32) moves.delete(moves.keys().next().value!);
  moves.set(seq, performance.now());
  transmit({ type: 'move', seq, x, y });
}
function releaseControls() {
  if (!held.size) return;
  held.clear();
  movement();
}
function updateMetrics() {
  const data = readings.report(route.value);
  const ms = (v: number | null | undefined) => v == null ? '—' : Math.round(v) + ' ms';
  el('rtt').textContent = ms(data.rttMs.p95);
  el('jitter').textContent = ms(data.meanSuccessiveRttDifferenceMs);
  el('gap').textContent = ms(data.snapshotGapMs.p95);
  el('recovery').textContent = ms(data.reconnectMs.at(-1));
}
function clearView() {
  seat = null;
  held.clear();
  moves.clear();
  pings.clear();
  el('seat-label').textContent = '—';
  el('card-title').textContent = 'Waiting';
  el('card-symbol').textContent = '·';
  el('marker-1').hidden = true;
  el('marker-2').hidden = true;
  el('roster').textContent = 'Waiting for the server';
}
function enterLanding(message: string) {
  channel?.close();
  channel = null;
  clearView();
  room = '';
  el('trial').hidden = true;
  el('entry').hidden = false;
  el('entry-message').textContent = message;
  history.replaceState(null, '', '/trial');
  entryBusy(false);
}
function handle(message: ServerMessage, now: number) {
  if (message.type === 'welcome') {
    if (message.version !== TRIAL.version) { enterLanding('The trial was updated. Refresh this page.'); return; }
    seat = message.seat;
    sequence = 0;

    readings.connected(now, message.card.stamp, message.resumed);
    el('seat-label').textContent = 'Seat ' + (seat === 1 ? 'A' : 'B');
    el('card-symbol').textContent = message.card.symbol;
    el('card-title').textContent = message.card.title;
    status('Connected', true);
    announce('');
    updateMetrics();
  } else if (message.type === 'frame') {
    if (!document.hidden) {
      readings.frame(now);
      if (seat) readings.observeMarkers(message.markers, seat);
    }
    for (const n of [1, 2]) {
      const marker = message.markers.find(m => m.seat === n);
      const node = el('marker-' + n);
      node.hidden = !marker;
      if (!marker) continue;
      node.style.left = (100 * marker.x / TRIAL.width) + '%';
      node.style.top = (100 * marker.y / TRIAL.height) + '%';
      node.classList.toggle('offline', !marker.online);
    }
    const count = message.markers.filter(m => m.online).length;
    const roster = count === 1 ? '1 / 2 connected · Invite another player' : count + ' / 2 connected';
    if (el('roster').textContent !== roster) el('roster').textContent = roster;
    const sent = moves.get(message.ack);
    if (sent !== undefined && !document.hidden) readings.inputAck(now - sent);
    for (const id of moves.keys()) if (id <= message.ack) moves.delete(id);
  } else if (message.type === 'pong') {
    const sent = pings.get(message.id);
    if (sent !== undefined && !document.hidden) readings.rtt(now - sent);
    pings.delete(message.id);
    updateMetrics();
  } else if (message.type === 'error') announce(message.message);
}
function enterRoom(key: string) {
  channel?.close();
  room = key;
  readings = new Readings();
  route.value = 'unlabelled';

  clearView();
  announce('');
  updateMetrics();
  el('entry').hidden = true;
  el('trial').hidden = false;
  el('room-code').textContent = key;
  status('Connecting');
  history.replaceState(null, '', '/trial?room=' + key);
  codeInput.value = key;
  channel = new RoomConnection<ServerMessage>(trialPaths, key, {
    message(value, raw) { readings.bytes += encoder.encode(raw).length; handle(value, performance.now()); },
    disconnected() { clearView(); readings.disconnect(performance.now()); status('Reconnecting'); },
    lost: enterLanding,
  });
  channel.start();
}
async function admission(path: string) {
  entryBusy(true);
  el('entry-message').textContent = '';
  try {
    const result = await api(path, 'POST');
    if (result.room) enterRoom(result.room);
  } catch (error) {
    el('entry-message').textContent = error instanceof Error ? error.message : 'Could not join the room.';
  } finally { entryBusy(false); }
}

el('create').onclick = () => void admission('/api/rooms');
el('join-form').onsubmit = e => {
  e.preventDefault();
  const key = codeInput.value.trim().toUpperCase();
  if (!isRoomCode(key)) { el('entry-message').textContent = 'Enter the eight-character room code.'; return; }
  void admission('/api/rooms/' + key + '/join');
};
el('invite').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    announce('Invite link copied.');
  } catch { announce('Share this address or the room code ' + room + '.'); }
};
el('leave').onclick = async () => {
  try { await api('/api/leave', 'POST'); enterLanding('You left the room.'); }
  catch { announce('Could not release the seat. Check your connection and try again.'); }
};
el('retry').onclick = () => channel?.testReconnect();
el('export').onclick = () => {
  const body = JSON.stringify(readings.report(route.value), null, 2);
  const href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'multigames-' + route.value + '-' + Date.now() + '.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
};
function keyOf(event: KeyboardEvent) { return event.key.length === 1 ? event.key.toLowerCase() : event.key; }
window.addEventListener('keydown', e => {
  const key = keyOf(e);
  if (!seat || e.ctrlKey || e.altKey || e.metaKey || !validKeys.has(key) ||
      (e.target instanceof HTMLElement && e.target.closest('select,input,textarea,[contenteditable=true]'))) return;
  e.preventDefault();
  if (!held.has(key)) { held.set(key, key); movement(); }
});
window.addEventListener('keyup', e => { if (held.delete(keyOf(e))) movement(); });
for (const button of el('pad').querySelectorAll<HTMLButtonElement>('button[data-key]')) {
  button.onpointerdown = e => {
    if (!seat) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    held.set('pointer-' + e.pointerId, button.dataset.key!);
    movement();
  };
  button.onlostpointercapture = e => { if (held.delete('pointer-' + e.pointerId)) movement(); };
}
window.addEventListener('blur', releaseControls);
document.addEventListener('visibilitychange', () => { releaseControls(); readings.resetFrameClock(); });
window.setInterval(() => { if (held.size) movement(); }, TRIAL.inputRefreshMs);
window.setInterval(() => {
  if (!seat || document.hidden) return;
  if (pings.size >= 8) pings.delete(pings.keys().next().value!);
  const id = ++pingId;
  pings.set(id, performance.now());
  transmit({ type: 'ping', id });
}, 700);

try {
  const session = await api('/api/session');
  if (session.room) {
    enterRoom(session.room);
    if (invited && invited !== room) announce('You already have a seat here. Leave it to join the other room.');
  } else if (isRoomCode(invited)) {
    el('entry-message').textContent = 'Your invite is ready. Select Join room to take a seat.';
  }
} catch { el('entry-message').textContent = 'Could not reach the trial server. Refresh to try again.'; }
entryBusy(false);
