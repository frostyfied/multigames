import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localHost, openPeer, post } from '../scripts/trial-peer.mjs';
import { partyPaths as paths } from '../dist/shared/session.js';

export async function fixture(t, options) {
  const app = await localHost(process.env.MULTIGAMES_TEST_TRANSPORT !== 'tcp', options);
  t.after(() => app.close());
  return app.endpoint;
}
export const open = (base, cookie) => openPeer(base, cookie, { path: paths.live, welcomeType: 'party' });
export const joinPath = room => paths.create + '/' + room + '/join';
export async function enter(base, room, details) {
  const response = await post(base, room ? joinPath(room) : paths.create, undefined, details);
  assert.equal(response.status, room ? 200 : 201, JSON.stringify(response.body));
  return { peer: await open(base, response.cookie), cookie: response.cookie, room: response.body.room };
}
export function latest(peer) { return peer.records.findLast(r => r.message.type === 'party').message; }
export async function state(peer, predicate, after = 0) {
  return (await peer.until(m => m.type === 'party' && predicate(m), after)).message;
}
export function command(peer, action, id = randomUUID()) {
  const since = peer.records.length;
  peer.send({ type: 'command', id, ...action });
  return peer.until(m => m.type === 'receipt' && m.id === id, since).then(r => r.message);
}
export async function readyStart(a, b) {
  const lobby = await state(a, s => s.phase === 'lobby' && s.members.filter(m => m.role === 'player' && m.online).length === 2 &&
    s.setupRevision === latest(a).setupRevision);
  const setup = lobby.setupRevision;
  for (const peer of [a, b]) assert.equal((await command(peer, { action: 'ready', ready: true, setup })).ok, true);
  assert.equal((await command(a, { action: 'start', setup })).ok, true);
  return latest(a).match.id;
}
