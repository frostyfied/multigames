import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteMatch, validateRouteSettings } from '../dist/games/route-crew/rules.js';
import { BOARDS, ROUTE_DEFAULTS, ROUTE_RULES, SUPPLIES, adjacent, routeOptions } from '../dist/games/route-crew/shared.js';
import { deliveryMove, driveTo } from './route-fixture.mjs';

const crew = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Crew ' + (i + 1) }));
const ordered = max => max - 1;
const fresh = (settings = {}, n = 2) => new RouteMatch(crew(n), { ...ROUTE_DEFAULTS, ...settings }, 0, ordered);
function act(game, move) { game.act(game.view().turn, move, game.revision + 1); }

test('authored boards have unique named platforms and default turns, supplies and objectives are shared', () => {
  for (const map of Object.values(BOARDS)) {
    assert.equal(map.cells.length % map.width, 0);
    assert.equal([...map.cells].filter(c => c === 'Y').length, 1);
    for (const code of 'ABC') assert.equal([...map.cells].filter(c => c === code).length, 1);
    assert.equal(map.names.length, map.stations.length);
    assert.deepEqual(adjacent(map, 4).sort((a, b) => a - b), [3, 9]);
    assert.ok(!routeOptions(map, [], map.yard).connected.has(map.stations[0]));
  }
  const game = fresh();
  const v = game.view('p0');
  assert.deepEqual(v, game.view('spectator'));
  assert.deepEqual(v.stock, SUPPLIES.standard);
  assert.equal(v.turnsLeft, 18);
  assert.equal(v.manifest.length, 2);
  v.stock.rail = 0; v.manifest.pop(); v.players[0].laid = 99; v.tracks.push(5);
  assert.equal(game.view().stock.rail, 8);
  assert.equal(game.view().players[0].laid, 0);
  assert.deepEqual(game.view().tracks, []);
  assert.equal(game.view().manifest.length, 2);
});

test('board, supply kit, target and deadline settings reject invalid values and unsupported rosters', () => {
  for (const value of [null, {}, { ...ROUTE_DEFAULTS, supplies: 'toString' }, { ...ROUTE_DEFAULTS, boardId: '__proto__' },
    { ...ROUTE_DEFAULTS, deliveries: 0 }, { ...ROUTE_DEFAULTS, deliveries: '2' }, { ...ROUTE_DEFAULTS, turnLimit: 0 },
    { ...ROUTE_DEFAULTS, score: 20 }]) assert.throws(() => validateRouteSettings(value));
  for (const n of [1, 5]) assert.throws(() => fresh({}, n));
  assert.throws(() => new RouteMatch([crew(1)[0], crew(1)[0]], ROUTE_DEFAULTS, 0));
});

test('construction and driving enforce connectivity, terrain, authority, coordinates and drive range before spending anything', () => {
  const game = fresh();
  function denied(player, input) {
    const before = game.view(), revision = game.revision, deadline = game.deadline;
    assert.throws(() => game.act(player, input, 1));
    assert.deepEqual(game.view(), before); assert.equal(game.revision, revision); assert.equal(game.deadline, deadline);
  }
  denied('p1', { kind: 'pass' }); denied('spectator', { kind: 'pass' });
  for (const cell of [-1, 25, 1.5, '11', 0, 10]) denied('p0', { kind: 'build', card: 'rail', cell });
  denied('p0', { kind: 'drive', cell: 9 }); denied('p0', { kind: 'build', card: 'bridge', cell: 11 });
  act(game, { kind: 'build', card: 'rail', cell: 11 });
  for (const [card, cell] of [['rail', 12], ['rail', 11], ['wild', 16], ['invented', 6]]) denied('p1', { kind: 'build', card, cell });
  act(game, { kind: 'build', card: 'bridge', cell: 12 });
  act(game, { kind: 'build', card: 'wild', cell: 13 });
  act(game, { kind: 'build', card: 'rail', cell: 14 });
  denied(game.view().turn, { kind: 'drive', cell: 14 });
  act(game, { kind: 'drive', cell: 13 });
  assert.equal(game.view().train, 13);
  assert.deepEqual(game.view().stock, { rail: 6, bridge: 2, wild: 1 });
  assert.equal(game.view().delivered, 0);
});

test('every three-stop order on both boards is winnable with lean supplies and the shortest shift for 2–4 players', () => {
  for (const boardId of Object.keys(BOARDS)) for (const seats of [2, 3, 4]) {
    const manifests = new Set();
    for (let first = 0; first < 3; first++) for (let second = 0; second < 2; second++) {
      const sequence = [first, second];
      const settings = { boardId, supplies: 'lean', deliveries: 3, turnLimit: 16 };
      const game = new RouteMatch(crew(seats), settings, 0, () => sequence.shift());
      manifests.add(game.view().manifest.join(','));
      while (!game.outcome && game.revision < settings.turnLimit) act(game, deliveryMove(settings, game.view()));
      assert.deepEqual(game.outcome?.winners, crew(seats).map(p => p.id));
      assert.equal(game.outcome.team.completed, 3);
      assert.equal(game.outcome.reason, 'completed');
      assert.equal(game.outcome.standings.reduce((sum, p) => sum + p.score, 0), game.view().tracks.length);
    }
    assert.equal(manifests.size, 6);
  }
});

test('a delivery must end at the next ordered stop, and the final turn can still win', () => {
  const game = fresh({ deliveries: 2 });
  while (game.view().tracks.length < 6) act(game, deliveryMove(ROUTE_DEFAULTS, game.view()));
  const map = BOARDS['canal-ward'];
  const [first, second] = game.view().manifest;
  while (game.view().train !== second) act(game, driveTo(game.view(), map, second));
  assert.equal(game.view().delivered, 0);
  while (game.view().train !== first) act(game, driveTo(game.view(), map, first));
  assert.equal(game.view().delivered, 1);
  const final = fresh({ deliveries: 1, turnLimit: 16 });
  while (final.view().turnsLeft > 3) act(final, { kind: 'pass' });
  act(final, { kind: 'build', card: 'rail', cell: 11 });
  act(final, { kind: 'build', card: 'rail', cell: 6 });
  act(final, { kind: 'drive', cell: 1 });
  assert.equal(final.view().turnsLeft, 0);
  assert.deepEqual(final.outcome.winners, ['p0', 'p1']);
});

test('an empty inventory ends an unconnected shift but a connected crew can still drive to victory', () => {
  const settings = { boardId: 'ridge-line', supplies: 'lean', deliveries: 3, turnLimit: 24 };
  const stranded = fresh(settings);
  for (const [card, cell] of [['wild', 7], ['bridge', 11], ['bridge', 17], ['rail', 16], ['rail', 21],
    ['rail', 2], ['rail', 22], ['rail', 10], ['rail', 15], ['rail', 5]]) act(stranded, { kind: 'build', card, cell });
  assert.ok(stranded.view().turnsLeft > 0);
  assert.deepEqual(stranded.outcome.winners, []);
  assert.match(stranded.outcome.team.detail, /usable track/);
  const connected = fresh(settings);
  while (connected.view().tracks.length < 7) act(connected, deliveryMove(settings, connected.view()));
  for (const [card, cell] of [['rail', 1], ['rail', 14], ['wild', 7]]) act(connected, { kind: 'build', card, cell });
  assert.deepEqual(connected.view().stock, { rail: 0, bridge: 0, wild: 0 });
  assert.equal(connected.outcome, null);
  while (!connected.outcome) act(connected, deliveryMove(settings, connected.view()));
  assert.deepEqual(connected.outcome.winners, ['p0', 'p1']);
});

test('timeouts spend shared turns, disconnect expiry can end a shift, and terminal results are stable', () => {
  const game = fresh();
  game.timeout(game.deadline - 1);
  assert.equal(game.revision, 0);
  assert.throws(() => game.act('p0', { kind: 'pass' }, game.deadline));
  game.timeout(game.deadline);
  assert.equal(game.view().turnsLeft, 17);
  assert.equal(game.view().turn, 'p1');
  assert.equal(game.deadline, 2 * ROUTE_RULES.turnMs);
  while (!game.outcome) game.timeout(game.deadline);
  assert.deepEqual(game.outcome.winners, []);
  assert.equal(game.outcome.reason, 'completed');
  assert.match(game.outcome.team.detail, /shift ended/);
  const result = structuredClone(game.outcome);
  game.forfeit('p1', 2); game.cancel(); game.timeout(Infinity);
  assert.deepEqual(game.outcome, result);
  const other = fresh({}, 3);
  other.forfeit('p0', 100); other.forfeit('p0', 101);
  assert.equal(other.view().turn, 'p1'); assert.equal(other.outcome, null); assert.equal(other.revision, 1);
  other.forfeit('p2', 102);
  assert.equal(other.outcome.reason, 'forfeit'); assert.deepEqual(other.outcome.winners, []);
  assert.equal(other.outcome.standings.filter(p => p.forfeited).length, 2);
  const cancelled = fresh(); cancelled.cancel();
  assert.equal(cancelled.outcome.reason, 'cancelled'); assert.deepEqual(cancelled.outcome.winners, []);
});
