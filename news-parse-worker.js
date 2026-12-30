import { parentPort } from 'node:worker_threads';
import Parser from 'rss-parser';

const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'media:content', { keepArray: true }],
      ['media:thumbnail', 'media:thumbnail', { keepArray: true }],
      ['media:group', 'media:group', { keepArray: true }],
    ],
  },
});

parentPort.on('message', async ({ id, xml }) => {
  try {
    parentPort.postMessage({ id, parsed: await parser.parseString(xml) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error.message || error) });
  }
});
