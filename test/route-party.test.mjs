import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { post } from '../scripts/trial-peer.mjs';
import { partyPaths } from '../dist/shared/session.js';
import { ROUTE_DEFAULTS } from '../dist/games/route-crew/shared.js';
import { command, enter, fixture, joinPath, latest, open, readyStart, state } from './party-peers.mjs';
import { deliveryMove } from './route-fixture.mjs';

const select = (peer, gameId, setup = latest(peer).setupRevision) => command(peer, { action: 'select-game', gameId, setup });

test('one party switches games, reconnects a crew member mid-route, shares a victory and starts a fresh match', async t => {
  const base = await fixture(t);
  const { peer: a, room } = await enter(base, null, { name: 'Frost' });
  const bSeat = await enter(base, room, { name: 'River' });
  let b = bSeat.peer;
  const lobby = await state(a, s => s.members.length === 2 && s.members.every(m => m.online));
  assert.equal(lobby.game.id, 'signal-deck');
  assert.ok((await command(a, { action: 'settings', settings: { targetWins: 2 }, setup: lobby.setupRevision })).ok);
  const before = latest(a).setupRevision;
  assert.ok((await command(b, { action: 'ready', setup: before, ready: true })).ok);
  assert.equal((await select(b, 'route-crew', before)).ok, false);
  assert.equal((await select(a, 'unknown-game', before)).ok, false);
  assert.ok((await select(a, 'route-crew', before)).ok);
  const route = latest(a);
  assert.equal(route.room, room); assert.equal(route.host, a.welcome.you);
  assert.ok(route.members.every(m => !m.ready)); assert.deepEqual(route.settings, ROUTE_DEFAULTS);
  assert.equal((await command(a, { action: 'start', setup: before })).ok, false);
  assert.equal((await command(a, { action: 'settings', setup: route.setupRevision, settings: { targetWins: 1 } })).ok, false);
  const settings = { boardId: 'ridge-line', supplies: 'lean', deliveries: 3, turnLimit: 16 };
  assert.ok((await command(a, { action: 'settings', setup: route.setupRevision, settings })).ok);
  const matchId = await readyStart(a, b);
  assert.equal((await select(a, 'signal-deck')).ok, false);
  const watcher = (await enter(base, room, { name: 'Scout' })).peer;
  const witness = watcher.welcome;
  assert.equal(witness.members.find(p => p.id === witness.you).role, 'spectator');
  assert.deepEqual(witness.match.view, latest(a).match.view);
  const pass = { action: 'move', matchId, revision: 0, move: { kind: 'pass' } };
  assert.equal((await command(watcher, pass)).ok, false);
  assert.equal((await command(b, pass)).ok, false);

  for (let revision = 0; revision <= settings.turnLimit; revision++) {
    const snap = await state(a, s => s.result?.matchId === matchId || (s.match?.id === matchId && s.match.revision === revision));
    if (snap.result) break;
    if (revision === 1) {
      const since = a.records.length;
      await b.drop();
      await state(a, s => s.members.some(p => p.id === b.welcome.you && !p.online), since);
      b = await open(base, bSeat.cookie);
      assert.equal(b.welcome.you, bSeat.peer.welcome.you);
      assert.deepEqual(b.welcome.match, snap.match);
    }
    const acting = snap.match.view.turn === a.welcome.you ? a : b;
    const own = await state(acting, s => s.match?.id === matchId && s.match.revision === revision);
    assert.deepEqual((await state(watcher, s => s.match?.id === matchId && s.match.revision === revision)).match.view, own.match.view);
    const action = { action: 'move', matchId, revision, move: deliveryMove(settings, own.match.view) };
    const id = randomUUID();
    const ack = await command(acting, action, id);
    assert.equal(ack.ok, true, ack.error);
    if (!revision) {
      assert.deepEqual(await command(acting, action, id), ack);
      assert.equal((await command(acting, action)).ok, false);
      assert.equal(latest(acting).match.revision, 1);
    }
  }
  const result = (await state(watcher, s => s.result?.matchId === matchId)).result;
  assert.deepEqual(result.winners, [a.welcome.you, b.welcome.you]);
  assert.equal(result.team.completed, 3); assert.equal(result.team.target, 3);
  assert.deepEqual((await state(b, s => s.result?.matchId === matchId)).result, result);

  assert.ok((await command(a, { action: 'rematch', matchId })).ok);
  const freshId = await readyStart(a, b);
  assert.notEqual(freshId, matchId);
  assert.deepEqual(latest(a).match.view.tracks, []);
  assert.equal(latest(a).match.view.turnsLeft, 16);
  assert.ok((await command(a, { action: 'cancel', matchId: freshId })).ok);
  assert.equal(latest(a).result.reason, 'cancelled');
  assert.ok((await command(a, { action: 'rematch', matchId: freshId })).ok);
  assert.ok((await select(a, 'signal-deck')).ok);
  assert.deepEqual(latest(a).settings, { targetWins: 2 });
  assert.ok((await select(a, 'route-crew')).ok);
  assert.deepEqual(latest(a).settings, settings);
  assert.ok((await select(a, 'signal-deck')).ok);
  const nextId = await readyStart(a, b);
  assert.equal(latest(a).room, room); assert.equal(latest(a).members.length, 3);
  assert.equal(latest(a).match.view.hand.length, 5);
  const watchingSignal = await state(watcher, s => s.match?.id === nextId);
  assert.equal(watchingSignal.match.view.hand, undefined);
});

test('direct Route Crew creation respects the four-seat limit and a game switch keeps every party member', async t => {
  const base = await fixture(t);
  for (const gameId of ['missing', 4, '__proto__']) assert.equal((await post(base, partyPaths.create, undefined, { gameId })).status, 400);
  const { peer: host, room } = await enter(base, null, { name: 'Host', gameId: 'route-crew' });
  assert.equal(host.welcome.game.id, 'route-crew');
  assert.equal((await post(base, joinPath(room), undefined, { gameId: 'signal-deck' })).status, 400);
  const peers = [host];
  for (let i = 1; i < 6; i++) peers.push((await enter(base, room, {})).peer);
  const six = await state(host, s => s.members.length === 6 && s.members.every(m => m.online));
  assert.deepEqual(six.members.map(m => m.role), ['player', 'player', 'player', 'player', 'spectator', 'spectator']);
  assert.ok((await select(host, 'signal-deck')).ok);
  let setup = latest(host).setupRevision;
  for (const peer of peers.slice(4)) {
    assert.ok((await command(peer, { action: 'role', role: 'player', setup })).ok);
    setup = latest(peer).setupRevision;
  }
  assert.ok(latest(peers[5]).members.every(m => m.role === 'player'));
  assert.ok((await select(host, 'route-crew', latest(peers[5]).setupRevision)).ok);
  const after = latest(host);
  assert.equal(after.room, room);
  assert.deepEqual(after.members.map(m => [m.id, m.role]), six.members.map(m => [m.id, m.role]));
  assert.ok(after.members.every(m => !m.ready));
  assert.equal((await command(peers[5], { action: 'ready', setup: after.setupRevision, ready: true })).ok, false);
});
