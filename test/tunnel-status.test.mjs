import test from 'node:test';
import assert from 'node:assert/strict';
import { watchTunnelStatus } from '../scripts/tunnel-status.mjs';

const banner = '2026-11-30T08:50:00Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable): |';
const issued = '2026-11-30T08:50:00Z INF |  https://mint-card-draw.trycloudflare.com   |';
const connected = '2026-11-30T08:50:01Z INF Registered tunnel connection connIndex=0 protocol=quic';

test('publishes the issued Quick Tunnel address once the connector registers, in either event order', () => {
  for (const lines of [[banner, issued, connected], [connected, banner, issued]]) {
    const output = [...lines, issued, connected].map(watchTunnelStatus()).filter(Boolean);
    assert.deepEqual(output, ['https://mint-card-draw.trycloudflare.com']);
  }
});

test('provider errors, incidental URLs and an unregistered tunnel never become an invite', () => {
  const lines = [
    'ERR Failed to request a quick tunnel: Post "https://api.trycloudflare.com/tunnel": lookup failed',
    'INF https://api.trycloudflare.com', connected, issued, banner,
    'INF | https://api.trycloudflare.com |', 'INF | https://abc.trycloudflare.com.example.org |',
  ];
  assert.deepEqual(lines.map(watchTunnelStatus()).filter(Boolean), []);
  assert.deepEqual([banner, issued].map(watchTunnelStatus()).filter(Boolean), []);
});
