import type { Outcome, Player } from '../../shared/match.js';
import { isRecord } from '../../shared/value.js';
import { RuleError } from '../../server/game.js';
import type { GameDefinition, GameMatch } from '../../server/game.js';
import { shuffle } from '../../server/shuffle.js';
import { BOARDS, CARD_NAMES, DELIVERY_TARGETS, ROUTE_CREW, ROUTE_DEFAULTS, ROUTE_RULES, SUPPLIES, TURN_LIMITS, WORK_CARDS,
  canBuild, coordinate, placeName, routeOptions } from './shared.js';
import type { CrewMember, RouteBoard, RouteSettings, RouteView, Stock } from './shared.js';

export function validateRouteSettings(value: unknown): RouteSettings {
  if (!isRecord(value) || Object.keys(value).length !== 4) throw new RuleError('Choose a board, supply kit, delivery goal and turn limit.');
  const boardId = Object.keys(BOARDS).find(id => id === value.boardId) as RouteSettings['boardId'] | undefined;
  const supplies = Object.keys(SUPPLIES).find(id => id === value.supplies) as RouteSettings['supplies'] | undefined;
  const deliveries = DELIVERY_TARGETS.find(count => count === value.deliveries);
  const turnLimit = TURN_LIMITS.find(limit => limit === value.turnLimit);
  if (!boardId) throw new RuleError('Choose an available route board.');
  if (!supplies) throw new RuleError('Choose an available supply kit.');
  if (!deliveries) throw new RuleError('Choose a goal of 1, 2 or 3 deliveries.');
  if (!turnLimit) throw new RuleError('Choose one of the available turn limits.');
  return { boardId, supplies, deliveries, turnLimit };
}

export class RouteMatch implements GameMatch<RouteView> {
  private readonly map: RouteBoard;
  private readonly stock: Stock;
  private readonly manifest: number[];
  private readonly players: CrewMember[];
  private readonly tracks: number[] = [];
  private train: number;
  private turn = 0;
  private delivered = 0;
  private turnsLeft: number;
  private lastEvent = 'The train is at the freight yard.';
  revision = 0;
  deadline: number;
  outcome: Outcome | null = null;

  constructor(roster: Player[], settings: RouteSettings, now: number, pick?: (max: number) => number) {
    if (roster.length < ROUTE_CREW.minPlayers || roster.length > ROUTE_CREW.maxPlayers ||
        new Set(roster.map(p => p.id)).size !== roster.length) throw new RuleError('Route Crew needs 2–4 different players.');
    const preset = validateRouteSettings(settings);
    this.map = BOARDS[preset.boardId];
    this.stock = { ...SUPPLIES[preset.supplies] };
    this.train = this.map.yard;
    this.turnsLeft = preset.turnLimit;
    const stops = [...this.map.stations];
    shuffle(stops, pick);
    this.manifest = stops.slice(0, preset.deliveries);
    this.players = roster.map(p => ({ ...p, laid: 0, forfeited: false }));
    this.deadline = now + ROUTE_RULES.turnMs;
  }

  private nextSeat(now: number) {
    do { this.turn = (this.turn + 1) % this.players.length; } while (this.players[this.turn].forfeited);
    this.deadline = now + ROUTE_RULES.turnMs;
  }

  private finish(reason: Outcome['reason'], detail: string) {
    this.outcome = {
      reason,
      winners: this.delivered === this.manifest.length ? this.players.filter(p => !p.forfeited).map(p => p.id) : [],
      standings: this.players.map(p => ({ id: p.id, name: p.name, score: p.laid, forfeited: p.forfeited })),
      team: { objective: 'Deliveries', completed: this.delivered, target: this.manifest.length, detail },
    };
  }

  private endTurn(now: number) {
    this.revision++;
    this.turnsLeft--;
    if (this.delivered === this.manifest.length) {
      this.finish('completed', 'The train reached every stop on the manifest.');
    } else if (this.turnsLeft === 0) {
      this.finish('completed', 'The shift ended before the last delivery.');
    } else {
      const options = routeOptions(this.map, this.tracks, this.train);
      const needsTrack = this.manifest.slice(this.delivered).some(stop => !options.connected.has(stop));
      const canExtend = [...options.frontier].some(cell => WORK_CARDS.some(card => canBuild(this.map, options, this.stock, card, cell)));
      if (needsTrack && !canExtend) this.finish('completed', 'The crew ran out of usable track before connecting every stop.');
      else this.nextSeat(now);
    }
  }

  act(player: string, input: unknown, now: number) {
    if (this.outcome || now >= this.deadline) throw new RuleError('That turn has ended.');
    const current = this.players[this.turn];
    if (player !== current.id) throw new RuleError('Wait for your turn.');
    if (!isRecord(input)) throw new RuleError('Choose a Route Crew action.');
    if (input.kind === 'pass') {
      this.lastEvent = current.name + ' passed.';
    } else {
      const cell = input.cell;
      if (typeof cell !== 'number' || !Number.isInteger(cell) || cell < 0 || cell >= this.map.cells.length) {
        throw new RuleError('Choose a square on the board.');
      }
      const options = routeOptions(this.map, this.tracks, this.train);
      if (input.kind === 'build') {
        const card = WORK_CARDS.find(kind => kind === input.card);
        if (!card || !canBuild(this.map, options, this.stock, card, cell)) {
          throw new RuleError('Use an available work card on matching terrain next to the connected line.');
        }
        this.stock[card]--;
        this.tracks.push(cell);
        current.laid++;
        this.lastEvent = current.name + ' used ' + CARD_NAMES[card] + ' at ' + coordinate(this.map, cell) + '.';
      } else if (input.kind === 'drive') {
        if (!options.drives.has(cell)) throw new RuleError('Drive up to three connected squares from the train.');
        this.train = cell;
        const delivery = cell === this.manifest[this.delivered];
        if (delivery) this.delivered++;
        this.lastEvent = current.name + (delivery ? ' delivered to ' : ' drove to ') + placeName(this.map, cell) + '.';
      } else throw new RuleError('Choose a Route Crew action.');
    }
    this.endTurn(now);
  }

  timeout(now: number) {
    if (this.outcome || now < this.deadline) return;
    this.lastEvent = this.players[this.turn].name + ' ran out of time. Turn passed.';
    this.endTurn(now);
  }

  forfeit(id: string, now: number) {
    const member = this.players.find(p => p.id === id);
    if (this.outcome || !member || member.forfeited) return;
    member.forfeited = true;
    this.revision++;
    this.lastEvent = member.name + ' left the crew.';
    if (this.players.filter(p => !p.forfeited).length < ROUTE_CREW.minPlayers) {
      this.finish('forfeit', 'The shift closed because fewer than two crew members remained.');
    } else if (member === this.players[this.turn]) this.nextSeat(now);
  }

  cancel() {
    if (this.outcome) return;
    this.revision++;
    this.finish('cancelled', 'The host called off the shift.');
  }

  view(): RouteView {
    return { train: this.train, tracks: [...this.tracks], stock: { ...this.stock }, manifest: [...this.manifest],
      delivered: this.delivered, turn: this.players[this.turn].id, turnsLeft: this.turnsLeft,
      players: this.players.map(p => ({ ...p })), lastEvent: this.lastEvent };
  }
}

export const routeCrew: GameDefinition<RouteSettings, RouteView> = {
  info: ROUTE_CREW, defaults: ROUTE_DEFAULTS, validateSettings: validateRouteSettings,
  start: (players, settings, now) => new RouteMatch(players, settings, now),
};
