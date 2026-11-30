import assert from 'node:assert/strict';
import { BOARDS, ROUTE_RULES, adjacent } from '../dist/games/route-crew/shared.js';

// Known connected lines on each authored map, in an order a crew can actually build.
const lines = { 'canal-ward': [11, 6, 12, 13, 14, 18], 'ridge-line': [11, 10, 5, 15, 13, 8, 9] };

export function driveTo(view, map, target) {
  const rails = new Set([map.yard, ...map.stations, ...view.tracks]);
  const paths = [[view.train]];
  const seen = new Set([view.train]);
  for (const path of paths) {
    const cell = path.at(-1);
    if (cell === target) return { kind: 'drive', cell: path[Math.min(ROUTE_RULES.driveRange, path.length - 1)] };
    for (const next of adjacent(map, cell)) if (rails.has(next) && !seen.has(next)) {
      seen.add(next); paths.push([...path, next]);
    }
  }
  assert.fail('The fixture line should reach the station.');
}

export function deliveryMove(settings, view) {
  const map = BOARDS[settings.boardId];
  const cell = lines[settings.boardId].find(n => !view.tracks.includes(n));
  if (cell === undefined) return driveTo(view, map, view.manifest[view.delivered]);
  const terrainCard = map.cells[cell] === '~' ? 'bridge' : 'rail';
  return { kind: 'build', cell, card: view.stock[terrainCard] > 0 ? terrainCard : 'wild' };
}
