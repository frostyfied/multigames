import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { distribution } from '../dist/shared/metrics.js';
import { localHost, openPeer, post } from './trial-peer.mjs';

function peerPosition(message, seat) {
  return message.type === 'frame' ? message.markers.find(marker => marker.seat === seat)?.x : undefined;
}

function inspectPair(peers, otherCard) {
  let checked = 0;
  for (const peer of peers) for (const { raw, message } of peer.records) {
    assert.ok(![otherCard.stamp, otherCard.title, otherCard.symbol].some(value => raw.includes(value)), 'Another seat received private card data');
    if (message.type === 'welcome') {
      assert.deepEqual(Object.keys(message).sort(), ['card', 'graceMs', 'resumed', 'room', 'seat', 'type', 'version']);
      assert.deepEqual(Object.keys(message.card).sort(), ['stamp', 'symbol', 'title']);
    }
    if (message.type === 'frame') {
      assert.deepEqual(Object.keys(message).sort(), ['ack', 'markers', 'tick', 'type']);
      for (const marker of message.markers) assert.deepEqual(Object.keys(marker).sort(), ['online', 'seat', 'x', 'y']);
    }
    checked++;
  }
  return checked;
}

export async function runProbe(base, label, durationMs = 8000) {
  const peers = [], cookies = [];
  const rtts = [], ackTimes = [];
  const startedAt = new Date().toISOString();
  try {
    const first = await post(base, '/api/rooms');
    assert.equal(first.status, 201, first.body.error);
    cookies.push(first.cookie);
    const second = await post(base, '/api/rooms/' + first.body.room + '/join');
    assert.equal(second.status, 200, second.body.error);
    cookies.push(second.cookie);
    const a = await openPeer(base, first.cookie);
    peers.push(a);
    const b = await openPeer(base, second.cookie);
    peers.push(b);
    assert.notEqual(a.welcome.card.stamp, b.welcome.card.stamp);
    const both = (await b.until(m => m.type === 'frame' && m.markers.filter(x => x.online).length === 2)).message;
    const startA = peerPosition(both, a.welcome.seat);
    const startB = peerPosition(both, b.welcome.seat);
    a.send({ type: 'move', seq: 0, x: 1, y: 0 });
    b.send({ type: 'move', seq: 0, x: -1, y: 0 });
    await Promise.all([
      b.until(m => peerPosition(m, a.welcome.seat) > startA),
      a.until(m => peerPosition(m, b.welcome.seat) < startB),
    ]);
    await a.drop();
    await b.until(m => m.type === 'frame' && m.markers.some(marker => marker.seat === a.welcome.seat && !marker.online));
    await delay(250);
    const reconnectStart = performance.now();
    const restored = await openPeer(base, first.cookie);
    peers.push(restored);
    const reconnectMs = performance.now() - reconnectStart;
    assert.equal(restored.welcome.resumed, true);
    assert.equal(restored.welcome.seat, a.welcome.seat);
    assert.deepEqual(restored.welcome.card, a.welcome.card);

    const begin = performance.now();
    let id = 0;
    while (performance.now() - begin < durationMs) {
      const start = performance.now();
      const offset = restored.records.length;
      const dir = Math.floor((start - begin) / 800) % 2 ? -1 : 1;
      restored.send({ type: 'ping', id });
      restored.send({ type: 'move', seq: id, x: dir, y: 0 });
      const [pong, ack] = await Promise.all([
        restored.until(m => m.type === 'pong' && m.id === id, offset),
        restored.until(m => m.type === 'frame' && m.ack === id, offset),
      ]);
      rtts.push(pong.at - start);
      ackTimes.push(ack.at - start);
      id++;
      await delay(Math.max(0, 150 - (performance.now() - start)));
    }
    const captures = {
      seatA: inspectPair([a, restored], b.welcome.card), seatB: inspectPair([b], a.welcome.card),
      otherCardOccurrences: 0, welcomeFields: Object.keys(a.welcome).sort(),
      snapshotFields: Object.keys(both).sort(), publicMarkerFields: Object.keys(both.markers[0]).sort(),
    };
    const sampleA = restored.records.find(row => row.message.type === 'frame' &&
      row.message.markers.every(marker => marker.online) && row.message.markers.length === 2 &&
      b.records.some(other => other.message.type === 'frame' && other.message.tick === row.message.tick &&
        other.message.markers.every(marker => marker.online)));
    assert.ok(sampleA, 'Expected a tick observed by both connected seats');
    const sampleB = b.records.find(row => row.message.type === 'frame' && row.message.tick === sampleA.message.tick &&
      row.message.markers.every(marker => marker.online));
    captures.sameTickExample = [
      { viewer: restored.welcome.seat, ownCardFieldsOnWelcome: Object.keys(restored.welcome.card).sort(), frame: sampleA.message },
      { viewer: b.welcome.seat, ownCardFieldsOnWelcome: Object.keys(b.welcome.card).sort(), frame: sampleB.message },
    ];
    const frames = restored.records.filter(row => row.message.type === 'frame' && row.at >= begin);
    const gaps = frames.slice(1).map((frame, index) => frame.at - frames[index].at);
    const jitter = rtts.slice(1).map((v, index) => Math.abs(v - rtts[index]));
    return {
      format: 1, source: 'two-client-probe', route: label, startedAt, endedAt: new Date().toISOString(),
      sampleDurationMs: Math.round(performance.now() - begin), rttMs: distribution(rtts),
      meanSuccessiveRttDifferenceMs: jitter.length ? Math.round(jitter.reduce((a, b) => a + b, 0) / jitter.length * 100) / 100 : null,
      snapshotGapMs: distribution(gaps), inputToServerAckMs: distribution(ackTimes),
      reconnectHandshakeMs: +reconnectMs.toFixed(2), seatAndCardRestored: true, bothPlayersSawPeerMove: true,
      wireCapture: captures,
    };
  } finally {
    await Promise.allSettled(peers.map(peer => peer.drop()));
    await Promise.allSettled(cookies.map(cookie => post(base, '/api/leave', cookie)));
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: 'string' }, label: { type: 'string' }, seconds: { type: 'string', default: '10' }, out: { type: 'string' },
    ipc: { type: 'boolean', default: false },
  } });
  const seconds = Number(values.seconds);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 300) throw new Error('Choose a duration from 1 to 300 seconds.');
  if (values.ipc && values.url) throw new Error('IPC is a local protocol test. Supply either --ipc or --url.');
  const local = values.url ? null : await localHost(values.ipc);
  try {
    const base = values.url ? new URL(values.url).origin : local.endpoint;
    const label = values.ipc ? 'local-ipc' : values.label ?? (local ? 'loopback' : 'unlabelled');
    const report = await runProbe(base, label, seconds * 1000);
    const data = JSON.stringify(report, null, 2) + '\n';
    if (values.out) { await mkdir(dirname(values.out), { recursive: true }); await writeFile(values.out, data); }
    process.stdout.write(data);
  } finally { await local?.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
