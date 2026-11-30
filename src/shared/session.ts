export const RECONNECT_GRACE_MS = 90_000;

export interface RoomPaths {
  create: string;
  session: string;
  leave: string;
  live: string;
}
export const trialPaths: RoomPaths = { create: '/api/rooms', session: '/api/session', leave: '/api/leave', live: '/live' };
export const partyPaths: RoomPaths = { create: '/api/parties', session: '/api/parties/session', leave: '/api/parties/leave', live: '/party/live' };
export function isRoomCode(value: string): boolean { return /^[A-HJ-NP-Z2-9]{8}$/.test(value); }
