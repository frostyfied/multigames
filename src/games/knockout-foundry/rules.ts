import type { GameDefinition, GameMatch, RealtimeMatch } from '../../server/game.js';
import { RuleError } from '../../server/game.js';
import type { Outcome, Player } from '../../shared/match.js';
import { isRecord } from '../../shared/value.js';
import { BODY_HEIGHT, CHARGED_MS, CHARGE_MS, FOUNDRY, FOUNDRY_DEFAULTS, HEIGHT, INPUT_LEASE_MS, INPUT_MASK, KEYS,
  ROUND_BREAK_MS, ROUND_READY_MS, ROUND_SECONDS, ROUND_WINS, SPAWNS, STEP_MS, STOCKS, WIDTH, outside, walk } from './shared.js';
import type { Fighter, FoundryEffect, FoundrySettings, FoundryView } from './shared.js';

const RESPAWN_MS = 720;
const SHIELD_MS = 700;

export function validateFoundrySettings(value: unknown): FoundrySettings {
  if (!isRecord(value) || Object.keys(value).length !== 4) throw new RuleError('Choose the Foundry match settings.');
  const rounds = ROUND_WINS.find(n => n === value.rounds);
  const seconds = ROUND_SECONDS.find(n => n === value.seconds);
  const stocks = STOCKS.find(n => n === value.stocks);
  if (!rounds || !seconds || !stocks || typeof value.conveyors !== 'boolean') {
    throw new RuleError('Choose an available round target, time limit and stock count.');
  }
  return { rounds, seconds, stocks, conveyors: value.conveyors };
}

interface Controls {
  seq: number; keys: number; pressed: number; released: number; at: number;
}
const neutral = (): Controls => ({ seq: -1, keys: 0, pressed: 0, released: 0, at: -Infinity });
interface Seat {
  fighter: Fighter;
  controls: Controls;
  autoStrike: boolean;
  appearAt: number;
}

export class FoundryMatch implements GameMatch<FoundryView>, RealtimeMatch {
  readonly realtime = this;
  readonly stepMs = STEP_MS;
  readonly snapshotEvery = 3;
  readonly settings: FoundrySettings;
  private readonly seats: Seat[];
  private readonly effects: FoundryEffect[] = [];
  private effectId = 0;
  private round = 0;
  private phase: FoundryView['phase'] = 'ready';
  private arenaMs = 0;
  private belt = 0;
  private fightAt = 0;
  private roundWinners: string[] = [];
  private finished = false;
  revision = 0;
  deadline = 0;
  outcome: Outcome | null = null;

  constructor(players: Player[], settings: FoundrySettings, now: number) {
    if (players.length < FOUNDRY.minPlayers || players.length > FOUNDRY.maxPlayers ||
      new Set(players.map(player => player.id)).size !== players.length) {
      throw new RuleError('Knockout Foundry needs two to six different players.');
    }
    this.settings = validateFoundrySettings(settings);
    this.seats = players.map((player, slot) => ({
      fighter: {
        ...player, ...SPAWNS[slot], slot, stocks: 0, damage: 0, wins: 0, charge: 0, shield: 0, swing: 0,
        entry: 0, alive: false, forfeited: false, vx: 0, vy: 0, facing: 1, platform: -1, jumps: 2, dash: 0, cooldown: 0, stun: 0,
      }, controls: neutral(), autoStrike: false, appearAt: Infinity,
    }));
    this.prepareRound(now);
  }

  private spawn(seat: Seat, immunity = 0) {
    const p = seat.fighter;
    const slot = (p.slot + 2 * (this.round - 1)) % SPAWNS.length;
    const at = SPAWNS[slot];
    Object.assign(p, at, { vx: 0, vy: 0, facing: at.x < WIDTH / 2 ? 1 : -1,
      platform: slot === 2 ? 1 : slot === 3 ? 2 : 0,
      jumps: 2, dash: 0, cooldown: 0, stun: 0, alive: true, damage: 0, charge: 0, swing: 0,
      shield: immunity, entry: p.entry + 1 });
    seat.autoStrike = false;
    seat.appearAt = Infinity;
  }

  private prepareRound(now: number) {
    this.round++;
    this.phase = 'ready';
    this.arenaMs = 0;
    this.belt = this.settings.conveyors ? 1 : 0;
    this.roundWinners = [];
    this.deadline = now + ROUND_READY_MS;
    for (const seat of this.seats) if (!seat.fighter.forfeited) {
      seat.fighter.stocks = this.settings.stocks;
      this.spawn(seat);
      this.clearEdges(seat);
    }
  }

  private clearEdges(seat: Seat) {
    seat.controls.pressed = 0;
    seat.controls.released = 0;
  }

  input(playerId: string, input: unknown, now: number) {
    if (!isRecord(input) || typeof input.seq !== 'number' || !Number.isSafeInteger(input.seq) || input.seq < 0 ||
      typeof input.keys !== 'number' || !Number.isInteger(input.keys) || input.keys < 0 || input.keys > INPUT_MASK ||
      (input.clear !== undefined && typeof input.clear !== 'boolean')) return;
    const seat = this.seats.find(p => p.fighter.id === playerId);
    if (!seat || seat.fighter.forfeited || input.seq <= seat.controls.seq) return;
    const control = seat.controls;
    if (input.clear) {
      this.release(playerId);
      seat.controls.seq = input.seq;
      return;
    }
    if (now - control.at > INPUT_LEASE_MS) {
      control.keys = 0;
      this.clearEdges(seat);
      seat.fighter.charge = 0;
      seat.autoStrike = false;
    }
    control.pressed |= input.keys & ~control.keys;
    control.released |= control.keys & ~input.keys;
    control.keys = input.keys;
    control.seq = input.seq;
    control.at = now;
  }

  release(playerId: string) {
    const seat = this.seats.find(p => p.fighter.id === playerId);
    if (!seat) return;
    seat.controls = neutral();
    seat.fighter.charge = 0;
    seat.autoStrike = false;
  }

  act() { throw new RuleError('Use the arena controls to move and attack.'); }

  private effect(kind: FoundryEffect['kind'], x: number, y: number) {
    this.effects.push({ id: ++this.effectId, kind, x, y });
    if (this.effects.length > 8) this.effects.shift();
  }

  private takeStock(seat: Seat, now: number) {
    const p = seat.fighter;
    this.effect('fall', Math.max(18, Math.min(WIDTH - 18, p.x)), Math.max(35, Math.min(HEIGHT - 18, p.y)));
    p.stocks--;
    p.alive = false;
    p.charge = 0;
    if (p.stocks) seat.appearAt = now + RESPAWN_MS;
  }

  private strike(seat: Seat): boolean | undefined {
    const p = seat.fighter;
    const { keys, pressed, released } = seat.controls;
    if (p.stun || p.dash) { p.charge = 0; return; }
    if ((pressed & KEYS.strike) && !(released & KEYS.strike)) seat.autoStrike = false;
    if (!seat.autoStrike && !p.swing && ((keys | pressed) & KEYS.strike)) p.charge = Math.min(CHARGE_MS, p.charge + STEP_MS);
    const full = p.charge >= CHARGE_MS;
    const landedRelease = Boolean(released & KEYS.strike);
    if (!full && !landedRelease) return;
    const charge = p.charge;
    p.charge = 0;
    seat.autoStrike = full && !landedRelease;
    if (!charge) return;
    p.swing = full || charge >= CHARGED_MS ? 310 : 225;
    return full || charge >= CHARGED_MS;
  }

  private resolveHits(attacks: { attacker: Fighter; heavy: boolean }[]) {
    for (const { fighter } of this.seats) {
      if (!fighter.alive || fighter.shield > 0 || fighter.dash > 0) continue;
      const hit = attacks.filter(({ attacker, heavy }) => {
        const forward = (fighter.x - attacker.x) * attacker.facing;
        return fighter !== attacker && forward >= -9 && forward <= (heavy ? 94 : 67) &&
          Math.abs(fighter.y - attacker.y) <= (heavy ? 47 : 37);
      }).sort((a, b) => Number(b.heavy) - Number(a.heavy))[0];
      if (!hit) continue;
      fighter.damage = Math.min(299, fighter.damage + (hit.heavy ? 24 : 12));
      fighter.charge = 0;
      fighter.stun = hit.heavy ? 420 : 265;
      fighter.vx = (hit.heavy ? 410 + fighter.damage * 4.3 : 248 + fighter.damage * 2.8) * hit.attacker.facing;
      fighter.vy = -(hit.heavy ? 285 + fighter.damage * 2.1 : 192 + fighter.damage * 1.2);
      fighter.platform = -1;
      this.effect(hit.heavy ? 'heavy' : 'hit', fighter.x, fighter.y - BODY_HEIGHT / 2);
    }
  }

  step(now: number) {
    if (this.outcome) return;
    this.revision++;
    if (now >= this.deadline) { this.timeout(now); return; }
    if (this.phase !== 'fight') return;
    this.arenaMs = now - this.fightAt;
    if (this.belt === 1 && this.arenaMs >= this.settings.seconds * 500) {
      this.belt = -1;
      this.effect('turn', WIDTH / 2, 410);
    }
    const attacks: { attacker: Fighter; heavy: boolean }[] = [];
    for (const seat of this.seats) {
      const p = seat.fighter, control = seat.controls;
      if (now - control.at > INPUT_LEASE_MS) {
        control.keys = 0;
        this.clearEdges(seat);
        p.charge = 0;
        seat.autoStrike = false;
      }
      if (!p.alive && now >= seat.appearAt) this.spawn(seat, SHIELD_MS);
      if (p.alive) {
        p.shield = Math.max(0, p.shield - STEP_MS);
        p.swing = Math.max(0, p.swing - STEP_MS);
        walk(p, control.keys, control.pressed, this.arenaMs, this.belt);
        if (outside(p)) this.takeStock(seat, now);
        else {
          const heavy = this.strike(seat);
          if (heavy !== undefined) attacks.push({ attacker: p, heavy });
        }
      }
      this.clearEdges(seat);
    }
    this.resolveHits(attacks);
    const remaining = this.seats.filter(s => s.fighter.stocks > 0 && !s.fighter.forfeited);
    if (remaining.length <= 1) this.endRound(now, remaining.map(s => s.fighter));
  }

  private endRound(now: number, winners: Fighter[]) {
    this.roundWinners = winners.map(p => p.id);
    for (const p of winners) p.wins++;
    this.finished = winners.some(p => p.wins >= this.settings.rounds) || this.round >= this.settings.rounds * 2 + 3;
    this.phase = 'break';
    this.deadline = now + ROUND_BREAK_MS;
    for (const seat of this.seats) { seat.fighter.charge = 0; seat.fighter.swing = 0; }
  }

  private finish(reason: Outcome['reason'], winners: Fighter[]) {
    this.outcome = {
      reason, winners: winners.map(p => p.id),
      standings: this.seats.map(({ fighter: p }) => ({ id: p.id, name: p.name, score: p.wins, forfeited: p.forfeited })),
    };
  }

  timeout(now: number) {
    if (this.outcome || now < this.deadline) return;
    if (this.phase === 'ready') {
      this.phase = 'fight';
      this.fightAt = now;
      this.deadline = now + this.settings.seconds * 1000;
      for (const seat of this.seats) this.clearEdges(seat);
    } else if (this.phase === 'fight') {
      const stillIn = this.seats.map(s => s.fighter).filter(p => !p.forfeited && p.stocks > 0)
        .sort((a, b) => b.stocks - a.stocks || a.damage - b.damage);
      const [first, second] = stillIn;
      const soleLeader = first && (!second || first.stocks !== second.stocks || first.damage !== second.damage);
      this.endRound(now, soleLeader ? [first] : []);
    } else if (this.finished) {
      const ranked = this.seats.map(s => s.fighter).filter(p => !p.forfeited).sort((a, b) => b.wins - a.wins);
      this.finish('completed', ranked[0] && ranked[0].wins !== ranked[1]?.wins ? [ranked[0]] : []);
    } else this.prepareRound(now);
  }

  forfeit(playerId: string, now: number) {
    const seat = this.seats.find(p => p.fighter.id === playerId);
    if (!seat || this.outcome || seat.fighter.forfeited) return;
    this.release(playerId);
    Object.assign(seat.fighter, { alive: false, forfeited: true, stocks: 0 });
    seat.appearAt = Infinity;
    this.revision++;
    const present = this.seats.map(s => s.fighter).filter(p => !p.forfeited);
    if (present.length < 2) this.finish('forfeit', present);
    else if (this.phase === 'fight' && present.filter(p => p.stocks).length <= 1) {
      this.endRound(now, present.filter(p => p.stocks));
    }
  }

  cancel() {
    if (!this.outcome) { this.revision++; this.finish('cancelled', []); }
  }

  view(): FoundryView {
    return { round: this.round, phase: this.phase, arenaMs: Math.round(this.arenaMs), belt: this.belt,
      fighters: this.seats.map(({ fighter }) => ({ ...fighter, x: Math.round(fighter.x * 10) / 10,
        y: Math.round(fighter.y * 10) / 10, vx: Math.round(fighter.vx), vy: Math.round(fighter.vy) })),
      effects: [...this.effects], roundWinners: [...this.roundWinners] };
  }
}

export const knockoutFoundry: GameDefinition<FoundrySettings, FoundryView> = {
  info: FOUNDRY, defaults: FOUNDRY_DEFAULTS, validateSettings: validateFoundrySettings,
  start: (players, settings, now) => new FoundryMatch(players, settings, now),
};
