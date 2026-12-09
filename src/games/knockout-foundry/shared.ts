import type { GameInfo, Player } from '../../shared/match.js';

export const FOUNDRY = {
  id: 'knockout-foundry', title: 'Knockout Foundry', rulesVersion: 1, minPlayers: 2, maxPlayers: 6,
} satisfies GameInfo;
export const WIDTH = 960;
export const HEIGHT = 540;
export const STEP_MS = 1000 / 60;
export const INPUT_LEASE_MS = 250;
export const ROUND_READY_MS = 2500;
export const ROUND_BREAK_MS = 2800;
export const ROUND_SECONDS = [60, 75, 90] as const;
export const ROUND_WINS = [1, 2, 3] as const;
export const STOCKS = [1, 2, 3] as const;
export const COLORS = ['#54e4d6', '#ff9862', '#a6adff', '#ffd35c', '#f590ca', '#a6e472'] as const;
export const KEYS = { left: 1, right: 2, jump: 4, dash: 8, strike: 16 } as const;
export const INPUT_MASK = Object.values(KEYS).reduce<number>((mask, key) => mask | key, 0);
export const CHARGE_MS = 550;
export const CHARGED_MS = 300;
export const DASH_MS = 145;
export const DASH_COOLDOWN_MS = 730;
export const BODY_HEIGHT = 39;
export const BELT_INSET = 345;
export const SPAWNS = [
  { x: 356, y: 410 }, { x: 604, y: 410 }, { x: 295, y: 294 },
  { x: 664, y: 294 }, { x: 422, y: 410 }, { x: 538, y: 410 },
] as const;

export interface FoundrySettings { rounds: number; seconds: number; stocks: number; conveyors: boolean }
export const FOUNDRY_DEFAULTS: FoundrySettings = { rounds: 2, seconds: 75, stocks: 2, conveyors: true };
export interface FoundryInput { seq: number; keys: number; clear?: boolean }
export interface Body {
  x: number; y: number; vx: number; vy: number;
  facing: -1 | 1; platform: number; jumps: number;
  dash: number; cooldown: number; stun: number;
}
export interface Fighter extends Player, Body {
  slot: number; stocks: number; damage: number; wins: number; charge: number;
  shield: number; swing: number; entry: number; alive: boolean; forfeited: boolean;
}
export interface FoundryEffect { id: number; kind: 'hit' | 'heavy' | 'fall' | 'turn'; x: number; y: number }
export interface FoundryView {
  round: number; phase: 'ready' | 'fight' | 'break'; arenaMs: number; belt: number;
  fighters: Fighter[]; effects: FoundryEffect[]; roundWinners: string[];
}

interface Platform { x: number; y: number; width: number }
export function platforms(arenaMs: number): Platform[] {
  return [
    { x: 180, y: 410, width: 600 },
    { x: 225, y: 294, width: 155 },
    { x: 580, y: 294, width: 155 },
    { x: 418 + Math.sin(arenaMs / 1450) * 123, y: 200, width: 124 },
  ];
}

export function walk(body: Body, keys: number, pressed: number, arenaMs: number, belt: number) {
  const dt = STEP_MS / 1000;
  const floors = platforms(arenaMs);
  const direction = Number(!!(keys & KEYS.right)) - Number(!!(keys & KEYS.left));
  body.cooldown = Math.max(0, body.cooldown - STEP_MS);
  body.dash = Math.max(0, body.dash - STEP_MS);
  const stunned = body.stun > 0;
  body.stun = Math.max(0, body.stun - STEP_MS);
  if (!stunned && !body.dash) {
    if (direction) body.facing = direction < 0 ? -1 : 1;
    if ((pressed & KEYS.jump) && body.jumps > 0) {
      body.vy = body.jumps === 2 ? -635 : -535;
      body.platform = -1;
      body.jumps--;
    }
    if ((pressed & KEYS.dash) && body.cooldown === 0) {
      body.dash = DASH_MS;
      body.cooldown = DASH_COOLDOWN_MS;
      body.vx = body.facing * 570;
      body.vy = 0;
    } else {
      const target = direction * 278;
      const change = (body.platform >= 0 ? 2250 : 1450) * dt;
      body.vx += Math.max(-change, Math.min(change, target - body.vx));
    }
  } else if (stunned) body.vx *= 0.987;

  const lastY = body.y;
  const floor = floors[body.platform];
  const ridesLift = body.platform === 3;
  const ride = ridesLift ? floor.x - platforms(arenaMs - STEP_MS)[3].x : 0;
  const edge = body.x < BELT_INSET ? -1 : body.x > WIDTH - BELT_INSET ? 1 : 0;
  const conveyor = body.platform === 0 ? edge * belt * 72 : 0;
  body.x += (body.vx + conveyor) * dt + ride;
  if (floor && body.x >= floor.x && body.x <= floor.x + floor.width && body.vy >= 0) {
    body.vy = 0;
    body.y = floor.y;
    return;
  }
  if (body.platform >= 0) body.jumps = Math.min(body.jumps, 1);
  body.platform = -1;
  if (!body.dash) body.vy = Math.min(1100, body.vy + 1580 * dt);
  body.y += body.vy * dt;
  // Test from highest to lowest so a landing always catches the first floor crossed.
  for (let index = floors.length - 1; index >= 0; index--) {
    const p = floors[index];
    if (body.vy >= 0 && lastY <= p.y && body.y >= p.y && body.x >= p.x && body.x <= p.x + p.width) {
      body.y = p.y;
      body.vy = 0;
      body.platform = index;
      body.jumps = 2;
      break;
    }
  }
}

export function outside(body: Body) {
  return body.x < -65 || body.x > WIDTH + 65 || body.y > HEIGHT + 55 || body.y < -130;
}
