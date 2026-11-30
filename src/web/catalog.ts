import { ROUTE_CREW } from '../games/route-crew/shared.js';
import type { RouteMove, RouteSettings, RouteView } from '../games/route-crew/shared.js';
import { RouteIntro, RouteRules, RouteSetup, RouteTable } from '../games/route-crew/table.js';
import { SIGNAL_DECK } from '../games/signal-deck/shared.js';
import type { SignalMove, SignalSettings, SignalView } from '../games/signal-deck/shared.js';
import { GameIntro, SignalRules, SignalSetup, SignalTable } from '../games/signal-deck/table.js';
import { gameScreen } from './game-screen.js';

export const defaultClient = gameScreen<SignalSettings, SignalView, SignalMove>({
  info: SIGNAL_DECK, Intro: GameIntro, Rules: SignalRules, Setup: SignalSetup, Table: SignalTable, scoreLabel: 'Round wins',
  rosterDetails: view => new Map(view.players.map(p => [p.id,
    p.count + (p.count === 1 ? ' card' : ' cards') + ' · ' + p.wins + (p.wins === 1 ? ' win' : ' wins')])),
});
const routeClient = gameScreen<RouteSettings, RouteView, RouteMove>({
  info: ROUTE_CREW, Intro: RouteIntro, Rules: RouteRules, Setup: RouteSetup, Table: RouteTable, scoreLabel: 'Track tiles laid',
  rosterDetails: view => new Map(view.players.map(p => [p.id, p.id === view.turn ? 'On duty' : p.laid + (p.laid === 1 ? ' tile' : ' tiles')])),
});
export const clientCatalog = new Map([defaultClient, routeClient].map(game => [game.info.id, game]));
export const gameChoices = [...clientCatalog.values()].map(game => game.info);
