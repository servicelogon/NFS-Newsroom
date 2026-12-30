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

function slimItem(item) {
  return {
    title: item.title,
    link: item.link,
    contentSnippet: item.contentSnippet,
    summary: item.summary,
    content: item.content,
    'content:encoded': item['content:encoded'],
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

parentPort.on('message', async ({ id, xml }) => {
  try {
    const parsed = await parser.parseString(xml);
    const items = Array.isArray(parsed.items) ? parsed.items.slice(0, 500).map(slimItem) : parsed.items;
    parentPort.postMessage({ id, parsed: { items } });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error.message || error) });
  }
});
