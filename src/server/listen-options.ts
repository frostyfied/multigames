import { parseArgs } from 'node:util';

export function readListenOptions() {
  const { values } = parseArgs({ options: {
    port: { type: 'string', default: '4173' },
    bind: { type: 'string', default: '127.0.0.1' },
    origin: { type: 'string', multiple: true, default: [] },
  } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a port from 1 to 65535.');
  return { port, host: values.bind, origins: values.origin };
}
