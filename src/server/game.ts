import type { GameInfo, Outcome, Player } from '../shared/match.js';

export class RuleError extends Error {}
export interface RealtimeMatch {
  readonly stepMs: number;
  readonly snapshotEvery: number;
  step(now: number): void;
  input(player: string, input: unknown, now: number): void;
  release(player: string): void;
}
export interface GameMatch<View> {
  readonly revision: number;
  readonly deadline: number;
  readonly outcome: Outcome | null;
  readonly realtime?: RealtimeMatch;
  view(viewer: string): View;
  act(player: string, input: unknown, now: number): void;
  timeout(now: number): void;
  forfeit(player: string, now: number): void;
  cancel(): void;
}
export interface GameDefinition<Settings, View> {
  info: GameInfo;
  defaults: Settings;
  validateSettings(value: unknown): Settings;
  start(players: Player[], settings: Settings, now: number): GameMatch<View>;
}
