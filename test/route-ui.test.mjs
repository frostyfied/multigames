import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { RouteMatch } from '../dist/games/route-crew/rules.js';
import { ROUTE_CREW, ROUTE_DEFAULTS } from '../dist/games/route-crew/shared.js';
import { RouteRules, RouteSetup, RouteTable } from '../dist/games/route-crew/table.js';
import { clientCatalog, gameChoices } from '../dist/web/catalog.js';
import { GamePicker, Results } from '../dist/web/party-ui.js';

const noop = () => {};
const crew = [{ id: 'a', name: 'Alex' }, { id: 'b', name: 'Bee' }];
function board(viewerId, settings = ROUTE_DEFAULTS, disabled = false) {
  const game = new RouteMatch(crew, settings, 0, max => max - 1);
  return html(h(RouteTable, { game: game.view(), settings, viewerId, remainingMs: 60000,
    receivedAt: performance.now(), disabled, move: noop }));
}
function buttons(markup) { return [...markup.matchAll(/<button\b[^>]*>/g)].map(match => match[0]); }

test('both games are selectable and Route Crew exposes board, inventory, turn limit and victory settings', () => {
  const picker = html(h(GamePicker, { games: gameChoices, value: 'signal-deck', disabled: false, seated: 6, change: noop }));
  assert.match(picker, /Signal Deck/); assert.match(picker, /Route Crew/); assert.match(picker, /first 4 seated members/);
  const game = clientCatalog.get(ROUTE_CREW.id);
  assert.match(html(h(game.Intro)), /<h1>Route Crew<\/h1>/);
  const settings = html(h(RouteSetup, { settings: ROUTE_DEFAULTS, canEdit: true, disabled: false, change: noop }));
  assert.equal((settings.match(/<select/g) ?? []).length, 4);
  assert.match(settings, /Canal Ward/); assert.match(settings, /Ridge Line/); assert.match(settings, /18 turns/);
  assert.match(html(h(RouteSetup, { settings: ROUTE_DEFAULTS, canEdit: false, disabled: false, change: noop })), /fieldset[^>]*disabled/);
  assert.match(html(h(RouteRules)), /60 seconds/);
});

test('the current player gets legal board targets, while other seats, spectators and reconnecting clients get a read-only board', () => {
  const playing = board('a');
  const cells = buttons(playing).filter(tag => tag.includes('route-cell'));
  assert.equal(cells.length, 25);
  const active = cells.filter(tag => !tag.includes('disabled'));
  assert.equal(active.length, 3);
  assert.ok(active.every(tag => tag.includes('Build with Rail')));
  assert.match(playing, /Paper Mill/); assert.match(playing, /18 crew turns left/); assert.match(playing, /Pass turn/);
  const ridge = buttons(board('a', { ...ROUTE_DEFAULTS, boardId: 'ridge-line' })).filter(s => s.includes('route-cell') && !s.includes('disabled'));
  assert.equal(ridge.length, 4); assert.ok(ridge.every(s => s.includes('Build with Bridge')));
  for (const passive of [board('b'), board('spectator'), board('a', ROUTE_DEFAULTS, true)]) {
    assert.ok(buttons(passive).filter(tag => tag.includes('route-cell')).every(tag => tag.includes('disabled')));
  }
  const watch = board('spectator');
  assert.match(watch, /shared board and supplies/); assert.doesNotMatch(watch, /Pass turn/);
});

test('team results report shared deliveries for victories, missed shifts, short crews and cancellations', () => {
  const team = { objective: 'Deliveries', completed: 1, target: 2, detail: 'The shift ended.' };
  const result = { matchId: 'train', gameId: 'route-crew', reason: 'completed', team, winners: [], standings: crew.map(p => ({ ...p, score: 2, forfeited: false })) };
  const render = changes => html(h(Results, { party: { host: 'a', you: 'a', game: ROUTE_CREW, result: { ...result, ...changes } },
    disabled: false, send: noop, scoreLabel: 'Track tiles laid' }));
  assert.match(render({}), /Team defeat/); assert.match(render({}), /1\/2/);
  assert.match(render({ winners: ['a', 'b'], team: { ...team, completed: 2 } }), /Team victory/);
  assert.doesNotMatch(render({ reason: 'forfeit' }), /last remaining player won/);
  assert.match(render({ reason: 'cancelled' }), /Match cancelled/);
});
