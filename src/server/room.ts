import { randomBytes, randomInt } from 'node:crypto';
import { TRIAL } from '../shared/protocol.js';
import type { Card, Marker, Move, SeatNumber, ServerMessage } from '../shared/protocol.js';

const cards = [
  ['Orbit', '◎'], ['Comet', '☄'], ['Prism', '◇'],
  ['Nova', '✶'], ['Crescent', '☾'], ['Beacon', '✦'],
] as const;

export interface Seat {
  number: SeatNumber;
  card: Card;
  x: number;
  y: number;
  move: Move | null;
  lastInputAt: number;
  appliedSeq: number;
  connected: boolean;
  connectedBefore: boolean;
  expiresAt: number;
}

export class TrialRoom {
  readonly seats = new Map<SeatNumber, Seat>();
  tick = 0;

  constructor(readonly code: string, readonly graceMs: number = TRIAL.graceMs) {}

  join(now: number): Seat | undefined {
    const number = ([1, 2] as const).find(number => !this.seats.has(number));
    if (!number) return;
    const namesInUse = new Set([...this.seats.values()].map(seat => seat.card.title));
    const choices = cards.filter(([name]) => !namesInUse.has(name));
    const [title, symbol] = choices[randomInt(choices.length)];
    const seat: Seat = {
      number, card: { title, symbol, stamp: randomBytes(12).toString('hex') },
      x: TRIAL.width * (number === 1 ? 0.28 : 0.72), y: TRIAL.height / 2,
      move: null, lastInputAt: 0, appliedSeq: -1,
      connected: false, connectedBefore: false, expiresAt: now + this.graceMs,
    };
    this.seats.set(number, seat);
    return seat;
  }

  attach(seat: Seat): ServerMessage {
    const resumed = seat.connectedBefore;
    seat.connected = true;
    seat.connectedBefore = true;
    seat.expiresAt = Infinity;
    seat.move = null;
    seat.appliedSeq = -1;
    return { type: 'welcome', version: TRIAL.version, room: this.code,
      seat: seat.number, card: seat.card, resumed, graceMs: this.graceMs };
  }

  detach(seat: Seat, now: number) {
    seat.connected = false;
    seat.move = null;
    seat.expiresAt = now + this.graceMs;
  }

  input(seat: Seat, move: Move, now: number) {
    if (!seat.connected || move.seq <= (seat.move?.seq ?? seat.appliedSeq)) return;
    seat.move = move;
    seat.lastInputAt = now;
  }

  step(now: number) {
    this.tick++;
    for (const seat of this.seats.values()) {
      const move = seat.move;
      if (!move) continue;
      seat.appliedSeq = move.seq;
      if (now - seat.lastInputAt >= TRIAL.inputLeaseMs) {
        seat.move = null;
        continue;
      }
      const length = Math.hypot(move.x, move.y);
      if (length === 0) continue;
      const distance = TRIAL.speed / (TRIAL.tickHz * length);
      seat.x = Math.max(TRIAL.radius, Math.min(TRIAL.width - TRIAL.radius, seat.x + move.x * distance));
      seat.y = Math.max(TRIAL.radius, Math.min(TRIAL.height - TRIAL.radius, seat.y + move.y * distance));
    }
  }

  frame(viewer: Seat): Extract<ServerMessage, { type: 'frame' }> {
    const markers: Marker[] = Array.from(this.seats.values(), seat => ({
      seat: seat.number, x: Math.round(seat.x * 10) / 10,
      y: Math.round(seat.y * 10) / 10, online: seat.connected,
    }));
    return { type: 'frame', tick: this.tick, markers, ack: viewer.appliedSeq };
  }
}
