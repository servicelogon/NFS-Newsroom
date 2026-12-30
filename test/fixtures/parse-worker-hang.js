import { parentPort } from 'node:worker_threads';

parentPort.on('message', () => {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {}
});
