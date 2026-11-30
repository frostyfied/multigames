import test from 'node:test';
import assert from 'node:assert/strict';
import { SignalMatch, signalDeck, validateSettings } from '../dist/games/signal-deck/rules.js';
import { COLORS, GLYPHS, SIGNAL_RULES, matches } from '../dist/games/signal-deck/shared.js';

function entrants(count) {
  return Array.from({ length: count }, (_, i) => ({ id: 'seat-' + i, name: 'Player ' + (i + 1) }));
}
function random(seed) {
  return max => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 0x100000000 * max); };
}
function roundTrip(game) {
  const publicView = game.view('audience');
  const own = game.view(publicView.turn);
  const playable = own.hand.find(card => matches(card, own.top));
  return { turn: own.turn, input: playable ? { kind: 'play', cardId: playable.id } : { kind: 'draw' } };
}

test('default dealing gives every supported seat a private hand and spectators a public table', () => {
  assert.deepEqual(signalDeck.defaults, { targetWins: 1 });
  for (let seats = 2; seats <= 6; seats++) {
    const roster = entrants(seats);
    const game = new SignalMatch(roster, signalDeck.defaults, 0, random(seats));
    const publicView = game.view('spectator');
    assert.equal(publicView.drawCount, 48 - 1 - seats * 5);
    assert.deepEqual(Object.keys(publicView.top).sort(), ['color', 'glyph']);
    assert.ok(!('hand' in publicView));
    const hands = roster.map(p => game.view(p.id).hand);
    const ids = hands.flat().map(c => c.id);
    assert.equal(new Set(ids).size, seats * 5);
    assert.ok(ids.every(id => !JSON.stringify(publicView).includes(id)));
    for (let i = 0; i < seats; i++) {
      assert.ok(hands[i].every(c => COLORS.includes(c.color) && GLYPHS.includes(c.glyph)));
      const { hand, ...visible } = game.view(roster[i].id);
      assert.deepEqual(visible, publicView);
      assert.equal(hand.length, 5);
      assert.equal(publicView.players[i].count, 5);
    }
    const original = hands[0][0].id;
    hands[0][0].id = 'changed';
    assert.equal(game.view(roster[0].id).hand[0].id, original);
  }
});

test('invalid settings, wrong turns and illegal or foreign cards leave the authoritative state intact', () => {
  for (const bad of [null, [], {}, { targetWins: 0 }, { targetWins: '2' }, { targetWins: 4 }, { targetWins: 1, extra: true }]) {
    assert.throws(() => validateSettings(bad));
  }
  for (const seats of [1, 7]) assert.throws(() => new SignalMatch(entrants(seats), signalDeck.defaults, 0));
  assert.throws(() => new SignalMatch([{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], signalDeck.defaults, 0));
  const game = new SignalMatch(entrants(2), signalDeck.defaults, 0, random(27));
  const before = game.view('seat-0');
  const good = before.hand.find(card => matches(card, before.top));
  const bad = before.hand.find(card => !matches(card, before.top));
  assert.ok(good && bad);
  assert.throws(() => game.act('seat-1', { kind: 'draw' }, 1));
  assert.throws(() => game.act('seat-0', { kind: 'play', cardId: game.view('seat-1').hand[0].id }, 1));
  assert.throws(() => game.act('seat-0', { kind: 'play', cardId: bad.id }, 1));
  assert.throws(() => game.act('seat-0', { kind: 'draw' }, 1));
  assert.throws(() => game.act('seat-0', null, 1));
  assert.deepEqual(game.view('seat-0'), before);
  assert.equal(game.revision, 0);
  game.act('seat-0', { kind: 'play', cardId: good.id }, 1);
  assert.equal(game.revision, 1);
  assert.equal(game.view('seat-0').hand.length, 4);
  assert.equal(game.view('seat-0').turn, 'seat-1');
});

test('games finish across player counts and round targets, preserving the deck through recycling and redeals', () => {
  let recycled = false;
  for (let seats = 2; seats <= 6; seats++) for (const targetWins of [1, 2, 3]) {
    // This six-seat deal exhausts the stock on turn 54.
    const seed = seats === 6 && targetWins === 1 ? 188 : seats * 13 + targetWins;
    const game = new SignalMatch(entrants(seats), { targetWins }, 0, random(seed));
    let discards = 1, turns = 0;
    while (!game.outcome && turns < 3000) {
      const before = game.view('observer');
      const { turn, input } = roundTrip(game);
      game.act(turn, input, ++turns);
      assert.equal(game.revision, turns);
      if (input.kind === 'play') discards++;
      else if (before.drawCount === 0 && discards > 1) { recycled = true; discards = 1; }
      const after = game.view('observer');
      if (after.round !== before.round) {
        discards = 1;
        assert.equal(after.previousRound.number, before.round);
        assert.equal(after.turn, entrants(seats)[(after.round - 1) % seats].id);
        assert.ok(after.players.every(p => p.count === 5));
      }
      assert.equal(after.players.reduce((sum, p) => sum + p.count, 0) + after.drawCount + discards, 48);
    }
    assert.equal(game.outcome?.reason, 'completed');
    assert.ok(game.outcome.winners.length > 0);
    assert.equal(Math.max(...game.outcome.standings.map(p => p.score)), targetWins);
    assert.ok(game.outcome.winners.every(id => game.outcome.standings.find(p => p.id === id).score === targetWins));
  }
  assert.ok(recycled, 'one of the full matches exercised discard recycling');
});

test('turn deadlines, forfeits and cancellation retain a single final outcome', () => {
  const game = new SignalMatch(entrants(3), signalDeck.defaults, 100, random(1));
  const until = 100 + SIGNAL_RULES.turnMs;
  game.timeout(until - 1);
  assert.equal(game.revision, 0);
  assert.throws(() => game.act('seat-0', roundTrip(game).input, until));
  game.timeout(until);
  assert.equal(game.view('observer').turn, 'seat-1');
  assert.equal(game.deadline, until + SIGNAL_RULES.turnMs);
  game.forfeit('seat-1', until + 1);
  assert.equal(game.view('observer').turn, 'seat-2');
  assert.equal(game.view('seat-1').hand, undefined);
  assert.equal(game.view('observer').drawCount, 48 - 5 * 2 - 1);
  game.forfeit('seat-0', until + 2);
  assert.deepEqual(game.outcome.winners, ['seat-2']);
  assert.equal(game.outcome.reason, 'forfeit');
  const final = structuredClone(game.outcome);
  game.cancel(); game.timeout(until * 3); game.forfeit('seat-2', until * 3);
  assert.deepEqual(game.outcome, final);
  const other = new SignalMatch(entrants(2), signalDeck.defaults, 0, random(1));
  other.cancel();
  assert.deepEqual(other.outcome.winners, []);
  assert.equal(other.outcome.reason, 'cancelled');
});
