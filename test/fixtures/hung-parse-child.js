import { createNewsService } from '../../news-service.js';
import { createAppServer } from '../../server.js';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const xml = `<rss version="2.0"><channel><title>Fixture</title><item><title>Slow</title><link>https://example.com/slow</link><description><![CDATA[${'<div'.repeat(20_000)}]]></description></item></channel></rss>`;
const dir = await mkdtemp(join(tmpdir(), 'nfs-parse-stop-'));
const service = createNewsService({
  cacheFile: join(dir, 'news.json'),
  feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
  fetchImpl: async () => new Response(xml),
});
const server = createAppServer({ service });
server.listen(0, '127.0.0.1', () => {
  service.start();
  service.getNews();
  console.log('ready');
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  service.stop();
  server.close();
  setTimeout(() => process.exit(0), 3000).unref();
});
