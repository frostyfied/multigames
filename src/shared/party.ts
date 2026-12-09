import type { GameInfo, Outcome, Player } from './match.js';

export const PARTY = { capacity: 8, maxName: 24, version: 2 } as const;
export type Role = 'player' | 'spectator';
export interface MemberView extends Player { role: Role; online: boolean; ready: boolean }
export interface MatchResult extends Outcome { matchId: string; gameId: string; rulesVersion: number }
export interface PartyView<Settings, GameView> {
  type: 'party';
  version: number;
  room: string;
  you: string;
  host: string;
  members: MemberView[];
  setupRevision: number;
  game: GameInfo;
  settings: Settings;
  phase: 'lobby' | 'playing' | 'results';
  match: { id: string; revision: number; deadline: number; view: GameView } | null;
  result: MatchResult | null;
  serverTime: number;
}

export type PartyAction =
  | { action: 'select-game'; setup: number; gameId: string }
  | { action: 'ready'; setup: number; ready: boolean }
  | { action: 'role'; setup: number; role: Role }
  | { action: 'settings'; setup: number; settings: unknown }
  | { action: 'start'; setup: number }
  | { action: 'move'; matchId: string; revision: number; move: unknown }
  | { action: 'cancel' | 'rematch'; matchId: string };
export interface Receipt { type: 'receipt'; id: string; ok: boolean; error?: string }
export interface MatchInput {
  type: 'input';
  matchId: string;
  input: unknown;
}

export function displayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/gu, ' ');
  if (!name || [...name].length > PARTY.maxName || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name)) return null;
  return name;
}
