import { knockoutFoundry } from '../games/knockout-foundry/rules.js';
import { routeCrew } from '../games/route-crew/rules.js';
import { signalDeck } from '../games/signal-deck/rules.js';
import type { GameInfo, Player } from '../shared/match.js';
import type { GameDefinition, GameMatch } from './game.js';

export interface GameSetup {
  settings: object;
  start(players: Player[], now: number): GameMatch<unknown>;
}
export interface RegisteredGame {
  info: GameInfo;
  defaults: object;
  configure(input: unknown): GameSetup;
}

function register<S extends object, V>(game: GameDefinition<S, V>): RegisteredGame {
  return {
    info: game.info, defaults: game.defaults,
    configure(input) {
      const settings = game.validateSettings(input);
      return { settings, start: (players, now) => game.start(players, structuredClone(settings), now) };
    },
  };
}

export const defaultGame = register(signalDeck);
export const gameCatalog = new Map([defaultGame, register(routeCrew), register(knockoutFoundry)].map(game => [game.info.id, game]));
