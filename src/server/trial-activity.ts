import { TRIAL, parseClientMessage } from '../shared/protocol.js';
import { AdmissionError } from './activity.js';
import type { Activity, Admission, Peer } from './activity.js';
import { TrialRoom } from './room.js';
import type { Seat } from './room.js';

export class TrialActivity implements Activity {
  private readonly room: TrialRoom;
  private readonly seats = new Map<Peer, Seat>();
  private readonly timer: NodeJS.Timeout;
  private previous = performance.now();
  private accumulated = 0;
  constructor(readonly code: string, graceMs: number) {
    this.room = new TrialRoom(code, graceMs);
    this.timer = setInterval(() => this.tick(), Math.floor(500 / TRIAL.tickHz));
  }
  get size() { return this.seats.size; }
  join(peer: Peer, _options: Admission, now: number) {
    const seat = this.room.join(now);
    if (!seat) throw new AdmissionError('Both seats are taken. A disconnected seat is reserved briefly.');
    this.seats.set(peer, seat);
  }
  open(peer: Peer) {
    const seat = this.seats.get(peer)!;
    peer.send(this.room.attach(seat));
    peer.send(this.room.frame(seat));
  }
  disconnect(peer: Peer, now: number) { this.room.detach(this.seats.get(peer)!, now); }
  leave(peer: Peer) {
    this.room.seats.delete(this.seats.get(peer)!.number);
    this.seats.delete(peer);
  }
  receive(peer: Peer, value: unknown, now: number) {
    const msg = parseClientMessage(value);
    if (!msg) return peer.send({ type: 'error', message: 'Invalid trial input.' });
    if (msg.type === 'ping') peer.send({ type: 'pong', id: msg.id });
    else this.room.input(this.seats.get(peer)!, msg, now);
  }
  private tick() {
    const now = performance.now();
    const step = 1000 / TRIAL.tickHz;
    this.accumulated = Math.min(4 * step, this.accumulated + now - this.previous);
    this.previous = now;
    let publish = false;
    while (this.accumulated >= step) {
      this.accumulated -= step;
      this.room.step(now);
      if (this.room.tick % (TRIAL.tickHz / TRIAL.snapshotHz) === 0) publish = true;
    }
    if (publish) for (const [peer, seat] of this.seats) {
      if (peer.online) peer.send(this.room.frame(seat), true);
    }
  }
  dispose() { clearInterval(this.timer); }
}
