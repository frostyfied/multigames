import { startServer } from './app.js';
import { readListenOptions } from './listen-options.js';

const options = readListenOptions();
const app = await startServer(options);
console.log('Multigames listening on ' + options.host + ':' + app.port);
console.log('Allowed origins: ' + app.origins.join(', '));
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
