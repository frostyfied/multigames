import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { command, enter, fixture, latest, open, readyStart, state } from './party-peers.mjs';
import { FoundryTable } from '../dist/games/knockout-foundry/table.js';
import { FOUNDRY_DEFAULTS, KEYS } from '../dist/games/knockout-foundry/shared.js';

const fighter = (snapshot, id) => snapshot.match.view.fighters.find(p => p.id === id);
test('the realtime stage broadcasts motion and hits, restores a seat, scores a ringout and reopens the lobby', { timeout: 20_000 }, async t => {
  const base = await fixture(t);
  const a = await enter(base, null, { name: 'Copper', gameId: 'knockout-foundry' });
  const b = await enter(base, a.room, { name: 'Rivet' });
  const setup = latest(b.peer).setupRevision;
  const settings = { ...FOUNDRY_DEFAULTS, rounds: 1, stocks: 1, conveyors: false };
  assert.equal((await command(a.peer, { action: 'settings', setup, settings })).ok, true);
  const matchId = await readyStart(a.peer, b.peer);
  const spectator = (await enter(base, a.room, { name: 'Gauge' })).peer;
  const start = await state(spectator, s => s.match?.id === matchId && s.match.view.phase === 'fight');
  const aId = a.peer.welcome.you, bId = b.peer.welcome.you;
  const packet = (peer, seq, keys, target = matchId) => peer.send({ type: 'input', matchId: target, input: { seq, keys } });
  packet(spectator, 0, KEYS.right);
  packet(a.peer, 0, KEYS.right, 'wrong-match');
  await wait(100);
  assert.equal(fighter(latest(a.peer), aId).x, fighter(start, aId).x);
  assert.equal(start.match.view.fighters.length, 2);

  let seq = 1;
  const held = setInterval(() => packet(a.peer, seq++, KEYS.right), 45);
  t.after(() => clearInterval(held));
  const close = await state(spectator, s => s.match?.id === matchId && fighter(s, bId).x - fighter(s, aId).x < 60);
  clearInterval(held);
  packet(a.peer, seq++, 0);
  packet(a.peer, seq++, KEYS.strike);
  await wait(60);
  packet(a.peer, seq++, 0);
  const hit = await state(b.peer, s => s.match?.id === matchId && fighter(s, bId).damage === 12);
  assert.ok(hit.match.revision > close.match.revision);
  assert.ok(hit.match.view.effects.some(event => event.kind === 'hit'));

  await b.peer.drop();
  const offline = await state(spectator, s => s.match?.id === matchId && s.members.some(p => p.id === bId && !p.online));
  const rejoined = await open(base, b.cookie);
  assert.equal(rejoined.welcome.you, bId);
  assert.equal(rejoined.welcome.match.id, matchId);
  assert.equal(fighter(rejoined.welcome, bId).damage, 12);
  assert.ok(rejoined.welcome.match.revision >= offline.match.revision);
  let nextSeq = 0;
  const walkOut = setInterval(() => packet(rejoined, nextSeq++, KEYS.right), 45);
  t.after(() => clearInterval(walkOut));
  const round = await state(spectator, s => s.match?.id === matchId && s.match.view.phase === 'break');
  clearInterval(walkOut);
  assert.deepEqual(round.match.view.roundWinners, [aId]);
  assert.equal(fighter(round, bId).stocks, 0);
  assert.ok(round.match.view.effects.some(event => event.kind === 'fall'));
  const ended = await state(a.peer, s => s.result?.matchId === matchId);
  assert.deepEqual(ended.result.winners, [aId]);
  const terminal = await state(rejoined, s => s.result?.matchId === matchId);
  assert.deepEqual(terminal.result, ended.result);
  assert.equal((await command(a.peer, { action: 'rematch', matchId })).ok, true);
  const rematch = await readyStart(a.peer, rejoined);
  assert.notEqual(rematch, matchId);
  assert.ok(latest(a.peer).match.view.fighters.every(p => p.stocks === 1 && p.damage === 0));
  assert.equal((await command(a.peer, { action: 'cancel', matchId: rematch })).ok, true);
});

test('fighters get the HUD, sound and touch controls while spectators see a read-only stage', async () => {
  const { FoundryMatch } = await import('../dist/games/knockout-foundry/rules.js');
  const match = new FoundryMatch([{ id: 'a', name: 'Copper' }, { id: 'b', name: 'Rivet' }], FOUNDRY_DEFAULTS, 0);
  const render = viewerId => renderToStaticMarkup(h(FoundryTable, { game: match.view(), viewerId, settings: FOUNDRY_DEFAULTS,
    remainingMs: 2500, receivedAt: performance.now(), disabled: false, input: () => true }));
  const player = render('a');
  assert.match(player, /<canvas/);
  assert.match(player, /Round 1 starts soon/);
  assert.match(player, /2 stocks/);
  assert.match(player, /aria-label="Strike"/);
  assert.match(player, /Sound off/);
  assert.match(render('spectator'), /Spectating/);
  assert.doesNotMatch(render('spectator'), /aria-label="Touch controls"/);
});

test('six simultaneous fighters and two spectators share the same arena state', { timeout: 12_000 }, async t => {
  const base = await fixture(t);
  const host = await enter(base, null, { gameId: 'knockout-foundry' });
  const peers = [host.peer];
  for (let i = 1; i < 8; i++) peers.push((await enter(base, host.room, {})).peer);
  const lobby = await state(host.peer, s => s.members.length === 8 && s.members.every(p => p.online));
  assert.deepEqual(lobby.members.map(p => p.role), ['player', 'player', 'player', 'player', 'player', 'player', 'spectator', 'spectator']);
  for (const peer of peers.slice(0, 6)) {
    assert.ok((await command(peer, { action: 'ready', setup: lobby.setupRevision, ready: true })).ok);
  }
  assert.ok((await command(host.peer, { action: 'start', setup: lobby.setupRevision })).ok);
  const id = latest(host.peer).match.id;
  const playing = await state(host.peer, s => s.match?.id === id && s.match.view.phase === 'fight');
  peers.slice(0, 6).forEach(peer => peer.send({ type: 'input', matchId: id, input: { seq: 1, keys: KEYS.jump } }));
  const inAir = await state(peers[7], s => s.match?.id === id && s.match.view.fighters.every(p => p.platform === -1 && p.jumps === 1));
  assert.ok(inAir.match.revision > playing.match.revision);
  const hostsView = await state(host.peer, s => s.match?.id === id && s.match.revision === inAir.match.revision);
  assert.deepEqual(inAir.match.view, hostsView.match.view);
  assert.ok((await command(host.peer, { action: 'cancel', matchId: id })).ok);
});
