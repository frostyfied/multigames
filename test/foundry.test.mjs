import assert from 'node:assert/strict';
import test from 'node:test';
import { FoundryMatch, validateFoundrySettings } from '../dist/games/knockout-foundry/rules.js';
import { FOUNDRY_DEFAULTS, KEYS, ROUND_READY_MS, STEP_MS, platforms } from '../dist/games/knockout-foundry/shared.js';

const roster = Array.from({ length: 6 }, (_, slot) => ({ id: 'p' + slot, name: 'Fighter ' + slot }));
function arena(settings = {}, n = 2) {
  const game = new FoundryMatch(roster.slice(0, n), { ...FOUNDRY_DEFAULTS, conveyors: false, ...settings }, 0);
  let now = ROUND_READY_MS, seq = 0;
  game.step(now);
  return {
    game,
    fighter: (slot = 0) => game.view().fighters[slot],
    tick(count = 1, a, b) {
      for (let tick = 0; tick < count; tick++) {
        if (a !== undefined) game.input('p0', { keys: a, seq: seq++ }, now);
        if (b !== undefined) game.input('p1', { keys: b, seq: seq++ }, now);
        game.step(now += STEP_MS);
      }
    },
    time: () => now,
  };
}

test('settings and seat limits are validated, and all six fighters get distinct spawn points', () => {
  for (const bad of [null, {}, { ...FOUNDRY_DEFAULTS, stocks: 7 }, { ...FOUNDRY_DEFAULTS, seconds: 12 },
    { ...FOUNDRY_DEFAULTS, rounds: '2' }, { ...FOUNDRY_DEFAULTS, conveyors: 1 }]) {
    assert.throws(() => validateFoundrySettings(bad));
  }
  assert.throws(() => arena({}, 1));
  assert.throws(() => new FoundryMatch([roster[0], roster[0]], FOUNDRY_DEFAULTS, 0));
  const { game } = arena({}, 6);
  assert.deepEqual(game.view().fighters.map(p => p.stocks), [2, 2, 2, 2, 2, 2]);
  assert.equal(new Set(game.view().fighters.map(p => p.x + '/' + p.y)).size, 6);
});

test('fighter movement responds to input edges, expires lost input, and resumes with a new sequence', () => {
  const rig = arena(), { game } = rig;
  const baseline = rig.fighter();
  game.input('p0', { seq: 190, keys: KEYS.right }, rig.time());
  game.input('p0', { seq: 189, keys: KEYS.left }, rig.time());
  game.input('p0', { seq: 191, keys: 32768 }, rig.time());
  rig.tick(8);
  assert.ok(rig.fighter().x > baseline.x);
  rig.tick(45);
  assert.equal(rig.fighter().vx, 0);
  const standing = rig.fighter();
  game.release('p0');
  rig.tick(1, KEYS.jump);
  assert.ok(rig.fighter().y < standing.y);
  assert.equal(rig.fighter().jumps, 1);
  rig.tick(1, 0);
  rig.tick(1, KEYS.jump);
  assert.equal(rig.fighter().jumps, 0);
  rig.tick(1, 0);
  const velocity = rig.fighter().vy;
  rig.tick(1, KEYS.jump);
  assert.ok(rig.fighter().vy > velocity);
  rig.tick(1, KEYS.dash);
  assert.ok(rig.fighter().dash > 0);
  const cooldown = rig.fighter().cooldown;
  rig.tick(12, 0);
  rig.tick(1, KEYS.dash);
  assert.equal(rig.fighter().dash, 0);
  assert.ok(rig.fighter().cooldown < cooldown);
});

function inRange() {
  const rig = arena();
  rig.tick(45, KEYS.right);
  rig.tick(6, 0);
  assert.ok(rig.fighter(1).x - rig.fighter().x < 65);
  return rig;
}
test('strikes increase damage and launch speed, charged hits hit harder, and a timed dash dodges', () => {
  const quick = inRange();
  quick.tick(1, KEYS.strike);
  quick.tick(1, 0);
  const launched = quick.fighter(1);
  assert.equal(launched.damage, 12);
  assert.ok(launched.vx > 250 && launched.vy < 0);
  assert.equal(quick.game.view().effects.at(-1).kind, 'hit');

  const charged = inRange();
  charged.tick(21, KEYS.strike);
  charged.tick(1, 0);
  assert.equal(charged.fighter(1).damage, 24);
  assert.ok(charged.fighter(1).vx > launched.vx);
  assert.equal(charged.game.view().effects.at(-1).kind, 'heavy');

  const dodge = inRange();
  dodge.tick(1, KEYS.strike);
  dodge.tick(1, 0, KEYS.dash);
  assert.equal(dodge.fighter(1).damage, 0);

  const blurred = inRange();
  blurred.tick(18, KEYS.strike);
  blurred.game.input('p0', { seq: 1000, keys: 0, clear: true }, blurred.time());
  blurred.tick();
  assert.equal(blurred.fighter(1).damage, 0);
});

test('a fall costs one stock, a respawn is protected, and the last stock decides the round and match', () => {
  const rig = arena({ rounds: 1 }), { game } = rig;
  while (rig.fighter(1).alive && rig.time() < ROUND_READY_MS + 3500) rig.tick(1, 0, KEYS.right);
  assert.equal(rig.fighter(1).stocks, 1);
  assert.equal(rig.fighter(1).alive, false);
  rig.tick(50, 0, 0);
  assert.equal(rig.fighter(1).alive, true);
  assert.ok(rig.fighter(1).shield > 0);
  assert.equal(rig.fighter(1).damage, 0);
  while (game.view().phase === 'fight' && rig.time() < ROUND_READY_MS + 7500) rig.tick(1, 0, KEYS.right);
  assert.deepEqual(game.view().roundWinners, ['p0']);
  game.step(game.deadline);
  assert.deepEqual(game.outcome.winners, ['p0']);
  assert.deepEqual(game.outcome.standings.map(f => f.score), [1, 0]);
});

test('the lift moves, conveyors reverse, and tied rounds end in a bounded draw', () => {
  const { game } = arena({ rounds: 1, seconds: 60, conveyors: true });
  assert.notEqual(platforms(0)[3].x, platforms(500)[3].x);
  game.step(ROUND_READY_MS + 30_000);
  assert.equal(game.view().belt, -1);
  assert.equal(game.view().effects.at(-1).kind, 'turn');
  let changes = 0;
  while (!game.outcome && changes < 20) { game.step(game.deadline); changes++; }
  assert.equal(game.view().round, 5);
  assert.deepEqual(game.outcome.winners, []);
  const other = arena({}, 3).game;
  other.forfeit('p0', ROUND_READY_MS + 100);
  assert.equal(other.outcome, null);
  other.forfeit('p2', ROUND_READY_MS + 120);
  assert.deepEqual(other.outcome.winners, ['p1']);
  assert.equal(other.outcome.reason, 'forfeit');
});

test('a round break restores stocks and rotates spawns while carrying wins into the next round', () => {
  const { game } = arena({ rounds: 2, stocks: 1 });
  const starts = game.view().fighters.map(p => p.x);
  let stamp = ROUND_READY_MS;
  for (let seq = 0; game.view().phase === 'fight' && seq < 160; seq++) {
    game.input('p1', { seq, keys: KEYS.right }, stamp);
    game.step(stamp += STEP_MS);
  }
  assert.deepEqual(game.view().roundWinners, ['p0']);
  assert.equal(game.outcome, null);
  game.step(game.deadline);
  const next = game.view();
  assert.equal(next.round, 2);
  assert.equal(next.phase, 'ready');
  assert.deepEqual(next.fighters.map(p => p.wins), [1, 0]);
  assert.deepEqual(next.fighters.map(p => p.stocks), [1, 1]);
  assert.notDeepEqual(next.fighters.map(p => p.x), starts);
});
