import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { dial, localHost, openPeer, post, requestAt } from '../scripts/trial-peer.mjs';
import { runProbe } from '../scripts/probe.mjs';

async function fixture(t, options) {
  const app = await localHost(process.env.MULTIGAMES_TEST_TRANSPORT !== 'tcp', options);
  t.after(() => app.close());
  return app.endpoint;
}

test('two network clients verify wire privacy, both movements and private seat recovery', async t => {
  const base = await fixture(t);
  const report = await runProbe(base, typeof base === 'string' ? 'loopback' : 'local-ipc', 1200);
  assert.equal(report.wireCapture.otherCardOccurrences, 0);
  const [a, b] = report.wireCapture.sameTickExample;
  assert.equal(a.frame.tick, b.frame.tick);
  assert.deepEqual(a.frame.markers, b.frame.markers);
  assert.ok(report.snapshotGapMs.samples > 4);
  assert.ok(report.rttMs.samples > 0);
});

test('same-seat takeover fences the old connection and expired seats can be reused', async t => {
  const base = await fixture(t, { graceMs: 350 });
  const a = await post(base, '/api/rooms');
  const b = await post(base, '/api/rooms/' + a.body.room + '/join');
  const original = await openPeer(base, a.cookie);
  const other = await openPeer(base, b.cookie);
  const closed = once(original.socket, 'close');
  const replacement = await openPeer(base, a.cookie);
  assert.equal((await closed)[0], 4001);
  assert.equal(replacement.welcome.card.stamp, original.welcome.card.stamp);
  assert.equal((await post(base, '/api/rooms/' + a.body.room + '/join')).status, 409);
  await replacement.drop();
  await other.until(m => m.type === 'frame' && m.markers.some(s => s.seat === 1 && !s.online));
  await delay(420);
  const current = await requestAt(base, '/api/session', { headers: { Cookie: a.cookie } });
  assert.equal((await current.json()).room, null);
  const newlyJoined = await post(base, '/api/rooms/' + a.body.room + '/join');
  const fresh = await openPeer(base, newlyJoined.cookie);
  assert.equal(fresh.welcome.resumed, false);
  assert.notEqual(fresh.welcome.card.stamp, original.welcome.card.stamp);
});

test('rooms stay isolated and admission checks the actual browser origin and guest session', async t => {
  const base = await fixture(t);
  const a = await post(base, '/api/rooms'), b = await post(base, '/api/rooms');
  const left = await openPeer(base, a.cookie), right = await openPeer(base, b.cookie);
  assert.notEqual(a.body.room, b.body.room);
  await left.until(m => m.type === 'frame' && m.tick >= 4);
  for (const peer of [left, right]) {
    const frames = peer.records.filter(x => x.message.type === 'frame');
    assert.ok(frames.length > 0);
    assert.ok(frames.every(row => row.message.markers.length === 1));
  }
  const response = await requestAt(base, '/api/rooms', { method: 'POST', headers: { Origin: 'https://unconfigured.invalid' } });
  assert.equal(response.status, 403);
  const denied = dial(base);
  const [error] = await once(denied, 'error');
  assert.match(error.message, /401/);
  const wrongOrigin = dial(base, { origin: 'https://unconfigured.invalid', headers: { Cookie: a.cookie } });
  const [wrong] = await once(wrongOrigin, 'error');
  assert.match(wrong.message, /403/);
});

test('configured HTTPS ingress issues a secure HttpOnly cookie and an empty room expires', async t => {
  const base = await fixture(t, { origins: ['https://trial.example'], graceMs: 130 });
  const response = await requestAt(base, '/api/rooms', { method: 'POST', headers: { Origin: 'https://trial.example' } });
  assert.equal(response.status, 201);
  const header = response.headers.get('set-cookie');
  assert.match(header, /; Secure/);
  assert.match(header, /; HttpOnly/);
  const { room } = await response.json();
  await delay(190);
  assert.equal((await post(base, '/api/rooms/' + room + '/join')).status, 404);
});

test('the browser entry serves its full module graph and every bound control exists', async t => {
  const base = await fixture(t);
  const home = await requestAt(base, '/?room=TEST2345');
  assert.equal(home.status, 200);
  assert.equal(home.headers.get('referrer-policy'), 'same-origin');
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await home.text();
  const css = await requestAt(base, '/style.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const seen = new Set();
  async function checkModule(path) {
    if (seen.has(path)) return;
    seen.add(path);
    const response = await requestAt(base, path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /javascript/);
    const script = await response.text();
    for (const [, id] of script.matchAll(/\bel\('([\w-]+)'\)/g)) assert.ok(html.includes('id="' + id + '"'), id);
    for (const [, dep] of script.matchAll(/from '([^']+)'/g)) {
      await checkModule(new URL(dep, 'http://localhost' + path).pathname);
    }
  }
  await checkModule(html.match(/<script type="module" src="([^"]+)"/)[1]);
  assert.ok(seen.has('/shared/protocol.js') && seen.has('/shared/metrics.js'));
});
