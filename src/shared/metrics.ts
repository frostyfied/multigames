import type { Marker, SeatNumber } from './protocol.js';

export function distribution(values: number[]) {
  if (!values.length) return { samples: 0, median: null, p95: null, max: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => Math.round(sorted[Math.ceil(sorted.length * p) - 1] * 100) / 100;
  return { samples: sorted.length, median: at(.5), p95: at(.95), max: at(1) };
}

function record(values: number[], value: number) {
  if (values.length >= 3600) values.shift();
  values.push(value);
}

export class Readings {
  readonly startedAt = new Date().toISOString();
  readonly rtts: number[] = [];
  readonly gaps: number[] = [];
  readonly acknowledgements: number[] = [];
  readonly recoveries: number[] = [];
  private previousFrame: number | null = null;
  private downSince: number | null = null;
  private lastPeer: Marker | undefined;
  private lastCardStamp: string | undefined;
  private restoredSameCard: boolean | null = null;
  private maxOnline = 0;
  private peerMoved = false;
  private resumes = 0;
  frames = 0;
  bytes = 0;

  rtt(ms: number) { record(this.rtts, ms); }
  inputAck(ms: number) { record(this.acknowledgements, ms); }
  resetFrameClock() { this.previousFrame = null; this.lastPeer = undefined; }
  observeMarkers(markers: Marker[], own: SeatNumber) {
    this.maxOnline = Math.max(this.maxOnline, markers.filter(marker => marker.online).length);
    const peer = markers.find(marker => marker.online && marker.seat !== own);
    if (peer && this.lastPeer && (peer.x !== this.lastPeer.x || peer.y !== this.lastPeer.y)) this.peerMoved = true;
    this.lastPeer = peer;
  }
  frame(now: number) {
    this.frames++;
    if (this.previousFrame !== null) record(this.gaps, now - this.previousFrame);
    this.previousFrame = now;
  }
  disconnect(now: number) {
    this.downSince ??= now;
    this.resetFrameClock();
  }
  connected(now: number, stamp?: string, resumed = false) {
    if (resumed) {
      this.resumes++;
      if (this.lastCardStamp && stamp) this.restoredSameCard = this.restoredSameCard !== false && this.lastCardStamp === stamp;
    }
    this.lastCardStamp = stamp;
    if (this.downSince !== null) record(this.recoveries, now - this.downSince);
    this.downSince = null;
    this.resetFrameClock();
  }
  report(route: string) {
    const variation = this.rtts.slice(1).map((value, index) => Math.abs(value - this.rtts[index]));
    const jitter = variation.length ? Math.round(variation.reduce((a, b) => a + b, 0) / variation.length * 100) / 100 : null;
    return {
      format: 1, source: 'browser', route, startedAt: this.startedAt, endedAt: new Date().toISOString(),
      rttMs: distribution(this.rtts), meanSuccessiveRttDifferenceMs: jitter,
      snapshotGapMs: distribution(this.gaps), inputToServerAckMs: distribution(this.acknowledgements),
      reconnectMs: [...this.recoveries], visibleFrames: this.frames, receivedAppPayloadBytes: this.bytes,
      maxConnectedSeats: this.maxOnline, peerMovementObserved: this.peerMoved,
      resumedConnections: this.resumes, samePrivateCardAfterReconnect: this.restoredSameCard,
    };
  }
}
