import test from 'node:test';
import assert from 'node:assert/strict';
import { TrialRoom } from '../dist/server/room.js';
import { TRIAL, parseClientMessage } from '../dist/shared/protocol.js';
import { Readings, distribution } from '../dist/shared/metrics.js';

test('each seat gets a different private card, public frames contain only marker fields', () => {
  const room = new TrialRoom('ABCD2345');
  const a = room.join(0), b = room.join(0);
  assert.equal(room.join(1), undefined);
  const wa = room.attach(a), wb = room.attach(b);
  assert.notEqual(wa.card.title, wb.card.title);
  assert.notEqual(wa.card.stamp, wb.card.stamp);
  for (const frame of [room.frame(a), room.frame(b)]) {
    assert.equal(frame.markers.length, 2);
    assert.deepEqual(Object.keys(frame.markers[0]).sort(), ['online', 'seat', 'x', 'y']);
    assert.ok(!JSON.stringify(frame).includes(wa.card.stamp));
    assert.ok(!JSON.stringify(frame).includes(wb.card.stamp));
  }
});

test('movement is server-timed, normalized, bounded, monotonically sequenced and leased', () => {
  const room = new TrialRoom('ABCD2345');
  const seat = room.join(0);
  room.attach(seat);
  const start = { x: seat.x, y: seat.y };
  room.input(seat, { type: 'move', seq: 4, x: 1, y: 1 }, 0);
  room.input(seat, { type: 'move', seq: 3, x: -1, y: -1 }, 1);
  room.step(30);
  assert.ok(Math.abs(Math.hypot(seat.x - start.x, seat.y - start.y) - TRIAL.speed/TRIAL.tickHz) < 1e-8);
  const x = seat.x;
  room.step(TRIAL.inputLeaseMs);
  assert.equal(seat.x, x);
  room.input(seat, { type: 'move', seq: 4, x: -1, y: -1 }, 501);
  room.step(510);
  assert.equal(seat.x, x);
  for (let i = 5; i < 200; i++) {
    room.input(seat, { type: 'move', seq: i, x: 1, y: 0 }, i * 1000);
    room.step(i * 1000);
  }
  assert.equal(seat.x, TRIAL.width - TRIAL.radius);
  room.detach(seat, 210_000);
  const resumed = room.attach(seat);
  assert.equal(resumed.resumed, true);
  assert.equal(room.frame(seat).ack, -1);
});

test('wire intents have bounded axes and safe sequence numbers', () => {
  for (const invalid of [null, {}, { type: 'move', seq: 1, x: 2, y: 0 }, { type: 'ping', id: -1 }])
    assert.equal(parseClientMessage(invalid), null);
  assert.deepEqual(parseClientMessage({ type: 'move', seq: 3, x: 0, y: 1, score: 900 }), { type: 'move', seq: 3, x: 0, y: 1 });
});

test('browser summaries exclude frame gaps across a reconnect and use measured RTT differences', () => {
  const r = new Readings();
  r.connected(0, 'local-test-card');
  r.frame(0); r.frame(65); r.disconnect(100); r.connected(950, 'local-test-card', true); r.frame(975); r.frame(1042);
  const peer = { seat: 2, x: 60, y: 50, online: true };
  r.observeMarkers([{ seat: 1, x: 20, y: 30, online: true }, peer], 1);
  r.observeMarkers([{ ...peer, x: 61 }], 1);
  r.rtt(10); r.rtt(16); r.rtt(12);
  const report = r.report('lan');
  assert.deepEqual(report.reconnectMs, [850]);
  assert.equal(report.snapshotGapMs.max, 67);
  assert.equal(report.meanSuccessiveRttDifferenceMs, 5);
  assert.equal(report.maxConnectedSeats, 2);
  assert.equal(report.peerMovementObserved, true);
  assert.equal(report.samePrivateCardAfterReconnect, true);
  assert.ok(!JSON.stringify(report).includes('local-test-card'));
  assert.deepEqual(distribution([]), { samples: 0, median: null, p95: null, max: null });
});
