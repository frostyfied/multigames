import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { GameIntro, SignalRules, SignalSetup, SignalTable } from '../dist/games/signal-deck/table.js';
import { Lobby, Landing, Results, Roster } from '../dist/web/party-ui.js';
import { SIGNAL_DECK } from '../dist/games/signal-deck/shared.js';

const noop = () => {};
const members = [
  { id: 'a', name: 'Alex', online: true, role: 'player', ready: true },
  { id: 'b', name: 'Bee', online: true, role: 'player', ready: false },
  { id: 's', name: 'Sol', online: true, role: 'spectator', ready: false },
];
const lobby = { phase: 'lobby', room: 'TEST2345', you: 'a', host: 'a', members, game: SIGNAL_DECK,
  settings: { targetWins: 1 }, setupRevision: 2, match: null, result: null };
function disabledButton(markup, label) {
  const tag = [...markup.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].find(([, , text]) => text === label);
  assert.ok(tag, 'Expected button ' + label);
  return tag[1].includes('disabled');
}

test('invites open the joining form and the create screen can preview the selected game', () => {
  const invite = html(h(Landing, { invite: 'TEST2345', enter: noop, disabled: false }, h(GameIntro)));
  assert.match(invite, /value="TEST2345"/);
  assert.match(invite, /Join as spectator/);
  assert.doesNotMatch(invite, /<h1>Signal Deck<\/h1>/);
  assert.match(html(h(SignalRules)), /45 seconds/);
  const landing = html(h(Landing, { invite: '', enter: noop, disabled: false }, h(GameIntro)));
  assert.match(landing, /Create party/);
  assert.match(landing, /<h1>Signal Deck<\/h1>/);
  assert.doesNotMatch(landing, /8-character code/);
});

test('start becomes available only for a ready host lobby, and a spectator sees seat controls', () => {
  const host = html(h(Lobby, { party: lobby, disabled: false, send: noop }));
  assert.equal(disabledButton(host, 'Start match'), true);
  const ready = { ...lobby, members: members.map(m => ({ ...m, ready: m.role === 'player' })) };
  assert.equal(disabledButton(html(h(Lobby, { party: ready, disabled: false, send: noop })), 'Start match'), false);
  const spectator = { ...ready, you: 's' };
  const watching = html(h(Lobby, { party: spectator, disabled: false, send: noop }));
  assert.match(watching, /Take a seat/);
  assert.doesNotMatch(watching, /Start match|Ready up/);
  assert.match(html(h(SignalSetup, { settings: lobby.settings, canEdit: false, disabled: false, change: noop })), /First to 1/);
  assert.match(html(h(Roster, { party: spectator })), /Watching/);
});

test('table enables only legal hand cards, directs a blocked player to draw, and shows spectators no hand', () => {
  const players = members.slice(0, 2).map(m => ({ id: m.id, name: m.name, wins: 0, count: 2, forfeited: false }));
  const game = { round: 1, top: { color: 'gold', glyph: 'wave' }, turn: 'a', drawCount: 37, players, previousRound: null, lastEvent: 'Round 1 dealt.' };
  const hand = [{ color: 'gold', glyph: 'prism', id: 'mine1' }, { color: 'mint', glyph: 'spark', id: 'mine2' }];
  function table(you, view, disabled = false) {
    return html(h(SignalTable, { game: view, viewerId: you, settings: lobby.settings, remainingMs: 45000,
      disabled, move: noop, receivedAt: performance.now() }));
  }
  const playing = table('a', { ...game, hand });
  assert.match(playing, /Your private hand/);
  const cardButton = (markup, label) => {
    const tag = [...markup.matchAll(/<button\b[^>]*>/g)].map(m => m[0]).find(s => s.includes('aria-label="' + label + '"'));
    assert.ok(tag, label);
    return tag.includes('disabled');
  };
  assert.equal(cardButton(playing, 'Play gold prism'), false);
  assert.equal(cardButton(playing, 'Play mint spark'), true);
  assert.equal(cardButton(playing, 'Draw one card'), true);
  assert.equal(cardButton(table('a', { ...game, hand: [hand[1]] }), 'Draw one card'), false);
  assert.equal(cardButton(table('a', { ...game, hand }, true), 'Play gold prism'), true);
  const watch = table('s', game);
  assert.doesNotMatch(watch, /Your private hand|Play mint spark|Play gold prism/);
  assert.match(watch, /spectating/);
});

test('results survive former players leaving the roster and only the host can reopen the lobby', () => {
  const result = { matchId: 'M1', reason: 'forfeit', winners: ['b'], standings: [
    { id: 'a', name: 'Alex', score: 1, forfeited: true }, { id: 'b', name: 'Bee', score: 0, forfeited: false },
  ] };
  const party = { ...lobby, phase: 'results', you: 'b', host: 'b', members: members.slice(1), result };
  const render = p => html(h(Results, { party: p, disabled: false, send: noop, scoreLabel: 'Round wins' }));
  const host = render(party);
  assert.match(host, /Bee wins/); assert.match(host, /Alex/); assert.match(host, /Rematch in this party/);
  assert.doesNotMatch(render({ ...party, you: 's' }), /Rematch in this party/);
  assert.match(render({ ...party, result: { ...result, reason: 'cancelled', winners: [] } }), /Match cancelled/);
});
