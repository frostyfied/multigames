import type { GameInfo, Player } from '../../shared/match.js';

export const SIGNAL_DECK = {
  id: 'signal-deck', title: 'Signal Deck', rulesVersion: 1, minPlayers: 2, maxPlayers: 6,
} satisfies GameInfo;
export const COLORS = ['coral', 'indigo', 'gold', 'mint'] as const;
export const GLYPHS = ['orbit', 'spark', 'wave', 'prism'] as const;
export const SYMBOLS = { orbit: '●', spark: '✦', wave: '≋', prism: '◆' } as const;
export const ROUND_TARGETS = [1, 2, 3] as const;
export const SIGNAL_RULES = { handSize: 5, copies: 3, turnMs: 45_000 } as const;
export interface SignalSettings { targetWins: number }
export type SignalMove = { kind: 'play'; cardId: string } | { kind: 'draw' };
export interface Face { color: typeof COLORS[number]; glyph: typeof GLYPHS[number] }
export interface HeldCard extends Face { id: string }
export interface Opponent extends Player { count: number; wins: number; forfeited: boolean }
export interface RoundResult { number: number; winners: string[]; blocked: boolean }
export interface SignalView {
  round: number;
  top: Face;
  turn: string;
  drawCount: number;
  players: Opponent[];
  hand?: HeldCard[];
  previousRound: RoundResult | null;
  lastEvent: string;
}
export function matches(card: Face, top: Face): boolean {
  return card.color === top.color || card.glyph === top.glyph;
}
