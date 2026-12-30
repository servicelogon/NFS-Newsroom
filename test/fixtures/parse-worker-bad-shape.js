import { parentPort } from 'node:worker_threads';

parentPort.on('message', ({ id }) => {
  parentPort.postMessage({ id, parsed: { items: 'not-an-array' } });
});
