import type { GameInfo, Player } from '../../shared/match.js';

export const ROUTE_CREW = {
  id: 'route-crew', title: 'Route Crew', rulesVersion: 1, minPlayers: 2, maxPlayers: 4,
} satisfies GameInfo;
export const ROUTE_RULES = { driveRange: 3, turnMs: 60_000 } as const;
export const WORK_CARDS = ['rail', 'bridge', 'wild'] as const;
export type WorkCard = typeof WORK_CARDS[number];
export type Stock = Record<WorkCard, number>;
export const CARD_NAMES: Record<WorkCard, string> = { rail: 'Rail', bridge: 'Bridge', wild: 'Wild' };
export const CARD_USES: Record<WorkCard, string> = { rail: 'Land', bridge: 'Water', wild: 'Either terrain' };
export const SUPPLIES = {
  lean: { rail: 7, bridge: 2, wild: 1 },
  standard: { rail: 8, bridge: 3, wild: 2 },
  stocked: { rail: 10, bridge: 4, wild: 3 },
} satisfies Record<string, Stock>;
export const TURN_LIMITS = [16, 18, 24] as const;
export const DELIVERY_TARGETS = [1, 2, 3] as const;

export interface RouteBoard {
  title: string;
  width: number;
  cells: string;
  yard: number;
  stations: number[];
  names: readonly string[];
}

// Y is the freight yard. A, B and C are permanent station platforms.
function board(title: string, rows: string[], names: [string, string, string]): RouteBoard {
  const cells = rows.join('');
  return { title, width: rows[0].length, cells, yard: cells.indexOf('Y'),
    stations: ['A', 'B', 'C'].map(code => cells.indexOf(code)), names };
}
export const BOARDS = {
  'canal-ward': board('Canal Ward', ['.A~..', '..~.B', 'Y.~..', '.#..~', '..~C.'], ['Paper Mill', 'East Market', 'Foundry']),
  'ridge-line': board('Ridge Line', ['A..#B', '.#~..', '.~Y~.', '..~#.', 'C..~.'], ['Lookout', 'Stone Quarry', 'Pine Lodge']),
};
export interface RouteSettings {
  boardId: keyof typeof BOARDS;
  supplies: keyof typeof SUPPLIES;
  deliveries: number;
  turnLimit: number;
}
export const ROUTE_DEFAULTS: RouteSettings = { boardId: 'canal-ward', supplies: 'standard', deliveries: 2, turnLimit: 18 };
export type RouteMove = { kind: 'build'; card: WorkCard; cell: number } | { kind: 'drive'; cell: number } | { kind: 'pass' };
export interface CrewMember extends Player { laid: number; forfeited: boolean }
export interface RouteView {
  turn: string;
  turnsLeft: number;
  train: number;
  tracks: number[];
  stock: Stock;
  manifest: number[];
  delivered: number;
  players: CrewMember[];
  lastEvent: string;
}

export function coordinate(map: RouteBoard, cell: number): string {
  return String.fromCharCode(65 + cell % map.width) + (Math.floor(cell / map.width) + 1);
}
export function placeName(map: RouteBoard, cell: number): string {
  if (cell === map.yard) return 'Freight yard';
  const stop = map.stations.indexOf(cell);
  return stop >= 0 ? map.names[stop] : coordinate(map, cell);
}
export function adjacent(map: RouteBoard, cell: number): number[] {
  const result: number[] = [];
  if (cell >= map.width) result.push(cell - map.width);
  if (cell % map.width < map.width - 1) result.push(cell + 1);
  if (cell + map.width < map.cells.length) result.push(cell + map.width);
  if (cell % map.width > 0) result.push(cell - 1);
  return result;
}

function reachable(map: RouteBoard, rails: Set<number>, start: number, limit: number): Set<number> {
  const visited = new Set([start]);
  let edge = [start];
  for (let distance = 0; edge.length && distance < limit; distance++) {
    const next: number[] = [];
    for (const cell of edge) for (const neighbor of adjacent(map, cell)) {
      if (rails.has(neighbor) && !visited.has(neighbor)) { visited.add(neighbor); next.push(neighbor); }
    }
    edge = next;
  }
  return visited;
}
export function routeOptions(map: RouteBoard, tracks: readonly number[], train: number) {
  const rails = new Set([map.yard, ...map.stations, ...tracks]);
  const connected = reachable(map, rails, map.yard, Infinity);
  const frontier = new Set<number>();
  for (const cell of connected) for (const neighbor of adjacent(map, cell)) {
    if (!rails.has(neighbor) && map.cells[neighbor] !== '#') frontier.add(neighbor);
  }
  const drives = reachable(map, rails, train, ROUTE_RULES.driveRange);
  drives.delete(train);
  return { connected, frontier, drives };
}
export type RouteOptions = ReturnType<typeof routeOptions>;
export function canBuild(map: RouteBoard, options: RouteOptions, stock: Stock, card: WorkCard, cell: number): boolean {
  if (!stock[card] || !options.frontier.has(cell)) return false;
  return card === 'wild' || card === (map.cells[cell] === '~' ? 'bridge' : 'rail');
}
