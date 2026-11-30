import type { Role } from '../shared/party.js';

export interface Peer {
  readonly id: string;
  readonly online: boolean;
  send(message: object, replaceable?: boolean): void;
}
export interface Admission { name?: string; role?: Role; gameId?: string }
export class AdmissionError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

// The transport owns the cookie, socket and reconnect grace. Activities own their members and views.
export interface Activity {
  readonly code: string;
  readonly size: number;
  join(peer: Peer, options: Admission, now: number): void;
  open(peer: Peer, now: number): void;
  disconnect(peer: Peer, now: number): void;
  leave(peer: Peer, now: number): void;
  receive(peer: Peer, value: unknown, now: number): void;
  dispose(): void;
}
