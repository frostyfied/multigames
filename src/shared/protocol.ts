import { RECONNECT_GRACE_MS } from './session.js';
export { isRoomCode } from './session.js';

export const TRIAL = {
  version: 1,
  seats: 2,
  width: 960,
  height: 480,
  radius: 17,
  speed: 210,
  tickHz: 30,
  snapshotHz: 15,
  inputLeaseMs: 450,
  inputRefreshMs: 140,
  graceMs: RECONNECT_GRACE_MS,
} as const;

export type Axis = -1 | 0 | 1;
export type SeatNumber = 1 | 2;
export interface Direction { x: Axis; y: Axis }
export interface Move extends Direction { type: 'move'; seq: number }
export interface Card { title: string; symbol: string; stamp: string }
export interface Marker { seat: SeatNumber; x: number; y: number; online: boolean }
export type ClientMessage = Move | { type: 'ping'; id: number };
export type ServerMessage =
  | { type: 'welcome'; version: number; room: string; seat: SeatNumber; card: Card; resumed: boolean; graceMs: number }
  | { type: 'frame'; tick: number; markers: Marker[]; ack: number }
  | { type: 'pong'; id: number }
  | { type: 'error'; message: string };

function isSequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isAxis(value: unknown): value is Axis {
  return value === -1 || value === 0 || value === 1;
}

export function parseClientMessage(value: unknown): ClientMessage | null {
  if (!value || typeof value !== 'object') return null;
  if (!('type' in value)) return null;
  if (value.type === 'ping' && 'id' in value && isSequence(value.id)) {
    return { type: 'ping', id: value.id };
  }
  if (value.type === 'move' && 'seq' in value && isSequence(value.seq)
      && 'x' in value && isAxis(value.x) && 'y' in value && isAxis(value.y)) {
    return { type: 'move', seq: value.seq, x: value.x, y: value.y };
  }
  return null;
}
