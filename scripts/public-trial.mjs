import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { startServer } from '../dist/server/app.js';
import { watchTunnelStatus } from './tunnel-status.mjs';
import { readListenOptions } from '../dist/server/listen-options.js';

// Own the port before publishing it. Never expose a service left running by another application.
const app = await startServer(readListenOptions());
const target = 'http://127.0.0.1:' + app.port;
const tunnel = spawn('cloudflared', ['tunnel', '--url', target], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stopping = false;
const issuedOrigin = watchTunnelStatus();
let failureHint = '';
async function stop(message, failed = false) {
  if (stopping) return;
  stopping = true;
  clearTimeout(deadline);
  if (message) console.error(message);
  if (failed) process.exitCode = 1;
  tunnel.kill();
  await app.close();
}
const deadline = setTimeout(() => { void stop('The public tunnel did not connect within 45 seconds. Check cloudflared and outbound network access.', true); }, 45_000);
for (const stream of [tunnel.stdout, tunnel.stderr]) {
  createInterface({ input: stream }).on('line', line => {
    if (/no such host|lookup .* failed/i.test(line)) failureHint = ' Cloudflare DNS lookup failed.';
    const publicOrigin = issuedOrigin(line);
    if (!publicOrigin || stopping) return;
    app.allowOrigin(publicOrigin);
    clearTimeout(deadline);
    console.log('Local: ' + target + '\nPublic: ' + publicOrigin);
    console.log('Create your party on the public address. The network trial is at /trial. Ctrl+C closes the tunnel.');
  });
}
tunnel.on('error', error => { void stop(error.code === 'ENOENT'
  ? 'cloudflared was not found on PATH. Install it on the host, then restart the public launcher.'
  : 'Could not launch cloudflared: ' + error.message, true); });
tunnel.on('close', code => { if (!stopping) void stop('Tunnel closed (exit ' + code + ').' + failureHint, true); });
process.once('SIGINT', () => { void stop(); });
process.once('SIGTERM', () => { void stop(); });
