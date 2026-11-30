import { randomInt, randomUUID } from 'node:crypto';
import type { GameDefinition, GameMatch } from '../../server/game.js';
import { RuleError } from '../../server/game.js';
import type { Outcome, Player } from '../../shared/match.js';
import { isRecord } from '../../shared/value.js';
import { COLORS, GLYPHS, ROUND_TARGETS, SIGNAL_DECK, SIGNAL_RULES, matches } from './shared.js';
import type { Face, HeldCard, RoundResult, SignalSettings, SignalView } from './shared.js';

export function validateSettings(value: unknown): SignalSettings {
  if (!isRecord(value) || Object.keys(value).length !== 1 ||
      !ROUND_TARGETS.some(goal => goal === value.targetWins)) throw new RuleError('Choose 1, 2 or 3 round wins.');
  return { targetWins: value.targetWins as number };
}

interface Entrant extends Player { hand: HeldCard[]; wins: number; forfeited: boolean }

export class SignalMatch implements GameMatch<SignalView> {
  private readonly players: Entrant[];
  private drawPile: HeldCard[] = [];
  private discards: HeldCard[] = [];
  private turn = 0;
  private round = 0;
  private blockedTurns = 0;
  private previousRound: RoundResult | null = null;
  private lastEvent = '';
  private readonly target: number;
  revision = 0;
  deadline = 0;
  outcome: Outcome | null = null;

  constructor(players: Player[], settings: SignalSettings, now: number, private readonly pick: (max: number) => number = randomInt) {
    if (players.length < SIGNAL_DECK.minPlayers || players.length > SIGNAL_DECK.maxPlayers ||
        new Set(players.map(p => p.id)).size !== players.length) throw new RuleError('Signal Deck needs 2–6 different players.');
    this.target = validateSettings(settings).targetWins;
    this.players = players.map(p => ({ ...p, hand: [], wins: 0, forfeited: false }));
    this.deal(now);
  }

  private shuffle(cards: HeldCard[]) {
    for (let i = cards.length - 1; i > 0; i--) {
      const j = this.pick(i + 1);
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
  }

  private deal(now: number) {
    this.round++;
    const deck: HeldCard[] = [];
    for (const color of COLORS) for (const glyph of GLYPHS) {
      for (let i = 0; i < SIGNAL_RULES.copies; i++) deck.push({ id: randomUUID(), color, glyph });
    }
    this.shuffle(deck);
    for (const p of this.players) p.hand = p.forfeited ? [] : deck.splice(-SIGNAL_RULES.handSize);
    this.discards = [deck.pop()!];
    this.drawPile = deck;
    this.blockedTurns = 0;
    const active = this.players.filter(p => !p.forfeited);
    this.turn = this.players.indexOf(active[(this.round - 1) % active.length]);
    this.deadline = now + SIGNAL_RULES.turnMs;
    this.lastEvent = 'Round ' + this.round + ' dealt.';
  }

  private advance(now: number) {
    do { this.turn = (this.turn + 1) % this.players.length; } while (this.players[this.turn].forfeited);
    this.deadline = now + SIGNAL_RULES.turnMs;
  }

  private finish(reason: Outcome['reason'], winners: Entrant[]) {
    this.outcome = {
      reason, winners: winners.map(p => p.id),
      standings: this.players.map(({ id, name, wins, forfeited }) => ({ id, name, score: wins, forfeited })),
    };
  }

  private score(winners: Entrant[], blocked: boolean, now: number) {
    for (const p of winners) p.wins++;
    this.previousRound = { number: this.round, winners: winners.map(p => p.id), blocked };
    const victors = winners.filter(p => p.wins >= this.target);
    if (victors.length) this.finish('completed', victors);
    else this.deal(now);
  }

  private takeCard(): HeldCard | undefined {
    if (!this.drawPile.length && this.discards.length > 1) {
      const top = this.discards.pop()!;
      this.drawPile = this.discards;
      this.discards = [top];
      this.shuffle(this.drawPile);
    }
    return this.drawPile.pop();
  }

  act(player: string, input: unknown, now: number) {
    if (this.outcome || now >= this.deadline) throw new RuleError('That turn has ended.');
    const current = this.players[this.turn];
    if (player !== current.id) throw new RuleError('Wait for your turn.');
    if (!isRecord(input)) throw new RuleError('Unknown card action.');
    const top = this.discards.at(-1)!;
    if (input.kind === 'play') {
      const index = current.hand.findIndex(card => card.id === input.cardId);
      if (index < 0 || !matches(current.hand[index], top)) throw new RuleError('Choose a matching card from your hand.');
      const [card] = current.hand.splice(index, 1);
      this.discards.push(card);
      this.blockedTurns = 0;
      this.lastEvent = current.name + ' played ' + card.color + ' ' + card.glyph + '.';
      this.revision++;
      if (!current.hand.length) this.score([current], false, now);
      else this.advance(now);
      return;
    }
    if (input.kind !== 'draw') throw new RuleError('Unknown card action.');
    if (current.hand.some(card => matches(card, top))) throw new RuleError('Play a matching card before drawing.');
    const card = this.takeCard();
    if (card) {
      current.hand.push(card);
      this.blockedTurns = 0;
      this.lastEvent = current.name + ' drew a card.';
    } else {
      this.blockedTurns++;
      this.lastEvent = current.name + ' passed on an empty draw pile.';
    }
    this.revision++;
    const active = this.players.filter(p => !p.forfeited);
    if (this.blockedTurns >= active.length) {
      const fewest = Math.min(...active.map(p => p.hand.length));
      this.score(active.filter(p => p.hand.length === fewest), true, now);
    } else this.advance(now);
  }

  timeout(now: number) {
    if (this.outcome || now < this.deadline) return;
    this.lastEvent = this.players[this.turn].name + ' ran out of time. Turn passed.';
    this.blockedTurns = 0;
    this.revision++;
    this.advance(now);
  }

  forfeit(id: string, now: number) {
    const p = this.players.find(player => player.id === id);
    if (!p || p.forfeited || this.outcome) return;
    p.forfeited = true;
    this.drawPile.push(...p.hand);
    p.hand = [];
    this.shuffle(this.drawPile);
    this.blockedTurns = 0;
    this.revision++;
    this.lastEvent = p.name + ' left the match.';
    const active = this.players.filter(player => !player.forfeited);
    if (active.length < 2) this.finish('forfeit', active);
    else if (this.players[this.turn] === p) this.advance(now);
  }

  cancel() {
    if (this.outcome) return;
    this.revision++;
    this.finish('cancelled', []);
  }

  view(viewer: string): SignalView {
    const { color, glyph } = this.discards.at(-1)!;
    const top: Face = { color, glyph };
    const self = this.players.find(p => p.id === viewer && !p.forfeited);
    return {
      top, round: this.round, turn: this.players[this.turn].id, drawCount: this.drawPile.length,
      players: this.players.map(({ id, name, hand, wins, forfeited }) => ({ id, name, wins, forfeited, count: hand.length })),
      ...(self ? { hand: self.hand.map(card => ({ ...card })) } : {}),
      previousRound: this.previousRound, lastEvent: this.lastEvent,
    };
  }
}

export const signalDeck: GameDefinition<SignalSettings, SignalView> = {
  info: SIGNAL_DECK, defaults: { targetWins: 1 }, validateSettings,
  start: (players, settings, now) => new SignalMatch(players, settings, now),
};
