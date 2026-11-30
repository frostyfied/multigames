import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { dial, localHost, openPeer, post, requestAt } from '../scripts/trial-peer.mjs';
import { partyPaths as paths } from '../dist/shared/session.js';
import { matches } from '../dist/games/signal-deck/shared.js';

async function fixture(t, options) {
  const app = await localHost(process.env.MULTIGAMES_TEST_TRANSPORT !== 'tcp', options);
  t.after(() => app.close());
  return app.endpoint;
}
const open = (base, cookie) => openPeer(base, cookie, { path: paths.live, welcomeType: 'party' });
const joinPath = room => paths.create + '/' + room + '/join';
async function enter(base, room, details) {
  const response = await post(base, room ? joinPath(room) : paths.create, undefined, details);
  assert.equal(response.status, room ? 200 : 201, JSON.stringify(response.body));
  return { peer: await open(base, response.cookie), cookie: response.cookie, room: response.body.room };
}
function latest(peer) { return peer.records.findLast(r => r.message.type === 'party').message; }
async function state(peer, predicate, after = 0) {
  return (await peer.until(m => m.type === 'party' && predicate(m), after)).message;
}
function command(peer, action, id = randomUUID()) {
  const since = peer.records.length;
  peer.send({ type: 'command', id, ...action });
  return peer.until(m => m.type === 'receipt' && m.id === id, since).then(r => r.message);
}
async function readyStart(a, b) {
  const lobby = await state(a, s => s.phase === 'lobby' && s.members.filter(m => m.role === 'player' && m.online).length === 2 &&
    s.setupRevision === latest(a).setupRevision);
  const setup = lobby.setupRevision;
  for (const peer of [a, b]) assert.equal((await command(peer, { action: 'ready', ready: true, setup })).ok, true);
  assert.equal((await command(a, { action: 'start', setup })).ok, true);
  return latest(a).match.id;
}
async function finish(a, b, matchId, checkDuplicate = false) {
  const peers = new Map([a, b].map(p => [p.welcome.you, p]));
  let revision = 0;
  for (let turns = 0; turns < 2000; turns++) {
    const snap = await state(a, s => s.result?.matchId === matchId || (s.match?.id === matchId && s.match.revision >= revision));
    if (snap.result) return snap.result;
    const acting = peers.get(snap.match.view.turn);
    const own = await state(acting, s => s.match?.id === matchId && s.match.revision === snap.match.revision);
    const card = own.match.view.hand.find(c => matches(c, own.match.view.top));
    const move = { action: 'move', matchId, revision: own.match.revision, move: card ? { kind: 'play', cardId: card.id } : { kind: 'draw' } };
    const id = randomUUID();
    const receipt = await command(acting, move, id);
    assert.equal(receipt.ok, true, receipt.error);
    if (checkDuplicate && turns === 0) {
      const repeated = await command(acting, move, id);
      assert.deepEqual(repeated, receipt);
      assert.equal((await command(acting, move)).ok, false);
      assert.equal(latest(acting).match.revision, 1);
    }
    revision = own.match.revision + 1;
    await delay(16);
  }
  assert.fail('The match should finish through legal player actions.');
}

test('two players finish and rematch through the production protocol while a spectator watches and a refreshed seat recovers its hand', async t => {
  const base = await fixture(t);
  const { peer: a, room } = await enter(base, null, { name: 'Frost' });
  const bSeat = await enter(base, room, { name: 'Mira' });
  let b = bSeat.peer;
  const lobby = await state(a, s => s.members.length === 2 && s.members.every(m => m.online));
  const setup = lobby.setupRevision;
  assert.equal((await command(b, { action: 'start', setup })).ok, false);
  assert.equal((await command(a, { action: 'start', setup })).ok, false);
  assert.equal((await command(b, { action: 'settings', setup, settings: { targetWins: 3 } })).ok, false);
  assert.equal((await command(a, { action: 'settings', setup, settings: { targetWins: 99 } })).ok, false);
  const readies = await Promise.all([a, b].map(p => command(p, { action: 'ready', ready: true, setup })));
  assert.ok(readies.every(r => r.ok));
  const firstId = randomUUID();
  const start = { action: 'start', setup };
  const [first, second] = await Promise.all([command(a, start, firstId), command(a, start)]);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.deepEqual(await command(a, start, firstId), first);
  const initial = latest(a);
  const id = initial.match.id;
  const other = await state(b, s => s.match?.id === id);
  assert.equal(initial.match.view.hand.length, 5);
  const privateIds = [initial, other].flatMap(s => s.match.view.hand.map(c => c.id));
  assert.equal(new Set(privateIds).size, 10);
  for (const [owner, foreign] of [[initial, other], [other, initial]]) {
    for (const c of foreign.match.view.hand) assert.ok(!JSON.stringify(owner).includes(c.id));
  }
  const oldTab = once(b.socket, 'close');
  b = await open(base, bSeat.cookie);
  assert.equal((await oldTab)[0], 4001);
  assert.equal(b.welcome.you, other.you);
  assert.deepEqual(b.welcome.match.view.hand, other.match.view.hand);
  const droppedAt = a.records.length;
  await b.drop();
  await state(a, s => !s.members.find(m => m.id === other.you).online, droppedAt);
  b = await open(base, bSeat.cookie);
  assert.equal(b.welcome.match.id, id);
  assert.deepEqual(b.welcome.match.view.hand, other.match.view.hand);
  const spectator = await enter(base, room, { name: 'Dev', role: 'player' });
  const watching = spectator.peer;
  assert.equal(watching.welcome.members.find(m => m.id === watching.welcome.you).role, 'spectator');
  assert.deepEqual(watching.welcome.match.view.players.map(p => p.count), [5, 5]);
  assert.equal((await command(watching, { action: 'move', matchId: id, revision: 0, move: { kind: 'draw' } })).ok, false);
  assert.equal((await command(b, { action: 'move', matchId: id, revision: 0, move: { kind: 'draw' } })).ok, false);
  assert.equal((await command(a, { action: 'move', matchId: id, revision: 0, move: { kind: 'play', cardId: other.match.view.hand[0].id } })).ok, false);
  assert.equal(latest(a).match.revision, 0);
  const result = await finish(a, b, id, true);
  const end = await state(watching, s => s.result?.matchId === id);
  assert.equal(result.reason, 'completed');
  assert.deepEqual((await state(b, s => s.result?.matchId === id)).result, result);
  assert.deepEqual(end.result, result);
  for (const { message, raw } of watching.records) {
    assert.ok(privateIds.every(privateId => !raw.includes(privateId)));
    if (message.type !== 'party' || !message.match) continue;
    assert.deepEqual(Object.keys(message.match.view).sort(), ['drawCount', 'lastEvent', 'players', 'previousRound', 'round', 'top', 'turn'].sort());
    for (const player of message.match.view.players) assert.deepEqual(Object.keys(player).sort(), ['count', 'forfeited', 'id', 'name', 'wins']);
  }
  assert.equal((await command(b, { action: 'rematch', matchId: id })).ok, false);
  assert.equal((await command(a, { action: 'rematch', matchId: id })).ok, true);
  const again = latest(a);
  assert.equal(again.room, room); assert.equal(again.members.length, 3);
  assert.ok(again.members.every(m => !m.ready));
  assert.equal(again.result, null);
  const newId = await readyStart(a, b);
  assert.notEqual(newId, id);
  assert.equal((await command(a, { action: 'cancel', matchId: id })).ok, false);
  const secondResult = await finish(a, b, newId);
  assert.equal(secondResult.reason, 'completed');
  assert.deepEqual((await state(watching, s => s.result?.matchId === newId)).result, secondResult);
});

test('lobby revisions, role changes, seats and party capacity are enforced independently of a match', async t => {
  const base = await fixture(t);
  const { peer: host, room } = await enter(base, null, {});
  const invite = joinPath(room);
  assert.equal(host.welcome.members[0].name, 'Guest 1');
  assert.equal((await post(base, invite, undefined, { name: 'guest 1' })).status, 409);
  assert.equal((await post(base, invite, undefined, { name: 'A'.repeat(25) })).status, 400);
  assert.equal((await post(base, invite, undefined, { role: 'owner' })).status, 400);
  const b = (await enter(base, room, { name: 'B' })).peer;
  let setup = (await state(host, s => s.members.length === 2 && s.members.every(m => m.online))).setupRevision;
  assert.ok((await command(host, { action: 'ready', setup, ready: true })).ok);
  assert.ok((await command(host, { action: 'settings', setup, settings: { targetWins: 1 } })).ok);
  assert.equal(latest(host).setupRevision, setup);
  assert.equal(latest(host).members[0].ready, true);
  assert.ok((await command(host, { action: 'settings', setup, settings: { targetWins: 2 } })).ok);
  assert.equal(latest(host).settings.targetWins, 2);
  assert.ok(latest(host).members.every(m => !m.ready));
  assert.equal((await command(b, { action: 'ready', setup, ready: true })).ok, false);
  setup = latest(host).setupRevision;
  assert.ok((await command(host, { action: 'ready', setup, ready: true })).ok);
  const watch = (await enter(base, room, { role: 'spectator' })).peer;
  const withWatcher = await state(host, s => s.members.length === 3);
  assert.equal(withWatcher.setupRevision, setup);
  assert.equal(withWatcher.members[0].ready, true);
  assert.equal((await command(watch, { action: 'ready', setup, ready: true })).ok, false);
  assert.ok((await command(watch, { action: 'role', role: 'player', setup })).ok);
  const withPlayer = latest(watch);
  assert.ok(withPlayer.members.every(m => !m.ready));
  assert.equal(withPlayer.setupRevision, setup + 1);
  assert.ok((await command(watch, { action: 'role', role: 'spectator', setup: withPlayer.setupRevision })).ok);
  for (let i = 0; i < 5; i++) await enter(base, room, {});
  const full = await state(watch, s => s.members.length === 8 && s.members.every(m => m.online));
  assert.equal(full.members.filter(m => m.role === 'player').length, 6);
  assert.equal(full.members.filter(m => m.role === 'spectator').length, 2);
  assert.equal((await command(watch, { action: 'role', role: 'player', setup: full.setupRevision })).ok, false);
  assert.equal((await post(base, invite, undefined, {})).status, 409);
});

test('an expired host seat transfers controls, forfeits once, and a later join receives the public view', async t => {
  const base = await fixture(t, { graceMs: 650 });
  const a = await enter(base, null, { name: 'Host' });
  const b = await enter(base, a.room, { name: 'Second' });
  await state(a.peer, s => s.members.length === 2 && s.members.every(m => m.online));
  const id = await readyStart(a.peer, b.peer);
  const privateHand = latest(a.peer).match.view.hand;
  await a.peer.drop();
  const offline = await state(b.peer, s => s.match?.id === id && s.members.some(m => !m.online));
  assert.equal(offline.host, a.peer.welcome.you);
  const ended = await state(b.peer, s => s.result?.matchId === id);
  assert.equal(ended.host, b.peer.welcome.you);
  assert.equal(ended.result.reason, 'forfeit');
  assert.deepEqual(ended.result.winners, [b.peer.welcome.you]);
  const session = await requestAt(base, paths.session, { headers: { Cookie: a.cookie } });
  assert.equal((await session.json()).room, null);
  const fresh = await enter(base, a.room, { name: 'Host' });
  assert.notEqual(fresh.peer.welcome.you, a.peer.welcome.you);
  assert.ok(privateHand.every(c => !JSON.stringify(fresh.peer.welcome).includes(c.id)));
  assert.equal(fresh.peer.welcome.members.find(m => m.id === fresh.peer.welcome.you).role, 'spectator');
  assert.ok((await command(b.peer, { action: 'rematch', matchId: id })).ok);
  assert.equal((await post(base, paths.leave, b.cookie)).status, 200);
  const transfer = await state(fresh.peer, s => s.host === fresh.peer.welcome.you);
  assert.equal(transfer.members.length, 1);
});

test('a player reconnecting during grace keeps their forfeit win if the other seat leaves', async t => {
  const base = await fixture(t);
  const a = await enter(base, null, { name: 'A' });
  const b = await enter(base, a.room, { name: 'B' });
  await state(a.peer, s => s.members.length === 2 && s.members.every(m => m.online));
  const id = await readyStart(a.peer, b.peer);
  await b.peer.drop();
  await state(a.peer, s => s.match?.id === id && s.members.some(m => m.id === b.peer.welcome.you && !m.online));
  assert.equal((await post(base, paths.leave, a.cookie)).status, 200);
  const resumed = await open(base, b.cookie);
  assert.equal(resumed.welcome.result.matchId, id);
  assert.equal(resumed.welcome.result.reason, 'forfeit');
  assert.deepEqual(resumed.welcome.result.winners, [b.peer.welcome.you]);
});

test('guest identity is scoped by activity and the built home serves its scripts and styles', async t => {
  const base = await fixture(t);
  const a = await enter(base, null, {});
  const trial = await post(base, '/api/rooms', a.cookie);
  assert.equal(trial.status, 201);
  const denied = dial(base, { headers: { Cookie: trial.cookie } }, paths.live);
  assert.match((await once(denied, 'error'))[0].message, /401/);
  const both = a.cookie + '; ' + trial.cookie;
  for (const [path, room] of [[paths.session, a.room], ['/api/session', trial.body.room]]) {
    assert.equal((await (await requestAt(base, path, { headers: { Cookie: both } })).json()).room, room);
  }
  const html = await (await requestAt(base, '/?party=' + a.room)).text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  assert.equal(files.length, 2);
  for (const path of files) {
    const response = await requestAt(base, path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), path.endsWith('.js') ? /javascript/ : /css/);
    if (path.endsWith('.js')) assert.doesNotMatch(await response.text(), /node:crypto|class SignalMatch|drawPile/);
  }
  assert.equal((await requestAt(base, '/trial')).status, 200);
  assert.equal((await requestAt(base, '/assets/missing.js')).status, 404);
});
