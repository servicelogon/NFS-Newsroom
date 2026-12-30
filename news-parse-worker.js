import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import Parser from 'rss-parser';
import { PARSE_TEXT_CAP, capFeedXml } from './news-parse-cap.js';

const require = createRequire(import.meta.url);
const rssUtils = require('rss-parser/lib/utils.js');
const stripHtml = rssUtils.stripHtml;
rssUtils.stripHtml = value => stripHtml(String(value ?? '').slice(0, PARSE_TEXT_CAP));

function capText(value) {
  return typeof value === 'string' && value.length > PARSE_TEXT_CAP ? value.slice(0, PARSE_TEXT_CAP) : value;
}

const parser = new Parser({
  customFields: {
    item: [
      ['media:content', 'media:content', { keepArray: true }],
      ['media:thumbnail', 'media:thumbnail', { keepArray: true }],
      ['media:group', 'media:group', { keepArray: true }],
    ],
  },
});

function slimItem(item) {
  return {
    title: item.title,
    link: item.link,
    contentSnippet: capText(item.contentSnippet),
    summary: capText(item.summary),
    content: capText(item.content),
    'content:encoded': capText(item['content:encoded']),
    isoDate: item.isoDate,
    pubDate: item.pubDate,
    categories: item.categories,
    image: item.image,
    enclosure: item.enclosure,
    'media:content': item['media:content'],
    'media:thumbnail': item['media:thumbnail'],
    'media:group': item['media:group'],
  };
}

if (parentPort) {
  parentPort.on('message', async ({ id, xml }) => {
    try {
      const parsed = await parser.parseString(capFeedXml(xml));
      const items = Array.isArray(parsed.items) ? parsed.items.slice(0, 500).map(slimItem) : parsed.items;
      parentPort.postMessage({ id, parsed: { items } });
    } catch (error) {
      parentPort.postMessage({ id, error: String(error.message || error) });
    }
  });
}
