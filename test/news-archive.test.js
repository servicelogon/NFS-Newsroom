import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer, createNewsService } from '../server.js';
import { ARCHIVE_RETENTION_MS, parseArchive, pruneArchive, rememberLiveArticles } from '../news-archive.js';
import { cleanUrl } from '../news-service.js';
import { resolveNewsDataDir } from '../news-data-dir.js';
import { newsPage, headlineSearch } from '../news-api.js';
import { selectFrontPage } from '../topic-classifier.js';
import { isWithinLast24h } from '../assets/coverage-pulse.js';

const DAY = 24 * 60 * 60 * 1000;

function rss(items) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Fixture</title>${items.join('')}</channel></rss>`;
}

function item({ title, url, description = 'Summary', image, pubDate }) {
  return `<item><title>${title}</title><link>${url}</link><description>${description}</description>${image ? `<enclosure url="${image}" type="image/jpeg"/>` : ''}${pubDate ? `<pubDate>${pubDate}</pubDate>` : ''}</item>`;
}

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('archive keys canonical URLs and preserves firstSeenAt while updating fields', async t => {
  const dir = await tempDir(t, 'nfs-archive-merge-');
  const cacheFile = join(dir, 'news.json');
  const archiveFile = join(dir, 'news-archive.json');
  let time = Date.parse('2026-12-01T00:00:00.000Z');
  let xml = rss([item({
    title: 'Original title',
    url: 'https://example.com/story?utm_source=rss',
    description: 'Original summary',
    image: 'https://cdn.example.com/one.jpg',
    pubDate: 'Mon, 01 Dec 2026 00:00:00 GMT',
  })]);
  const service = createNewsService({
    cacheFile, archiveFile, ttlMs: 10, minRefreshMs: 0, now: () => time,
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(xml),
  });
  const first = await service.getNews();
  assert.equal(first.articles.length, 1);
  assert.equal(first.articles[0].url, 'https://example.com/story');
  const stored = JSON.parse(await readFile(archiveFile, 'utf8'));
  const record = stored.articles['https://example.com/story'];
  assert.equal(record.firstSeenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(record.lastSeenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(record.imageUrl, 'https://cdn.example.com/one.jpg');
  assert.equal((await stat(archiveFile)).mode & 0o777, 0o600);

  time += 60_000;
  xml = rss([item({
    title: 'Updated title',
    url: 'https://example.com/story?utm_campaign=later',
    description: 'Updated summary',
    pubDate: 'Tue, 02 Dec 2026 00:00:00 GMT',
  })]);
  const second = await service.getNews({ force: true });
  assert.equal(second.articles[0].title, 'Updated title');
  assert.equal(second.articles[0].summary, 'Updated summary');
  assert.equal(second.articles[0].imageUrl, 'https://cdn.example.com/one.jpg');
  assert.equal(second.articles[0].publishedAt, '2026-12-02T00:00:00.000Z');
  const updated = JSON.parse(await readFile(archiveFile, 'utf8')).articles['https://example.com/story'];
  assert.equal(updated.firstSeenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(updated.lastSeenAt, '2026-12-01T00:01:00.000Z');
  assert.equal(updated.title, 'Updated title');
  assert.equal(updated.imageUrl, 'https://cdn.example.com/one.jpg');
});

test('live and archived articles merge by canonical URL without duplicates', async t => {
  const dir = await tempDir(t, 'nfs-archive-dedupe-');
  const archiveFile = join(dir, 'news-archive.json');
  await writeFile(archiveFile, JSON.stringify({
    version: 1,
    articles: {
      'https://example.com/story': {
        id: 'aaaaaaaaaaaaaaaaaaaaaaaa', title: 'Archived duplicate', url: 'https://example.com/story?utm_source=old',
        source: 'Fixture', publishedAt: '2026-11-01T00:00:00.000Z', summary: 'Old', category: 'cloud', topicScore: 0.8,
        firstSeenAt: '2026-11-01T00:00:00.000Z', lastSeenAt: '2026-11-20T00:00:00.000Z',
      },
      'https://example.com/archived-only': {
        id: 'bbbbbbbbbbbbbbbbbbbbbbbb', title: 'Archived unique healthcare story', url: 'https://example.com/archived-only',
        source: 'Fixture', publishedAt: '2026-11-15T00:00:00.000Z', summary: 'Hospital ransomware', category: 'incidents',
        topicScore: 0.7, sectors: ['healthcare'], firstSeenAt: '2026-11-15T00:00:00.000Z', lastSeenAt: '2026-11-20T00:00:00.000Z',
        imageUrl: 'https://cdn.example.com/archived.jpg',
      },
    },
  }));
  const time = Date.parse('2026-12-01T00:00:00.000Z');
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), archiveFile, now: () => time, ttlMs: 60_000,
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(rss([item({
      title: 'Live title', url: 'https://example.com/story?utm_medium=rss',
      image: 'https://cdn.example.com/live.jpg', pubDate: 'Tue, 01 Dec 2026 00:00:00 GMT',
    })])),
  });
  const news = await service.getNews();
  assert.deepEqual(news.articles.map(article => article.url).sort(), ['https://example.com/archived-only', 'https://example.com/story']);
  assert.equal(news.articles.find(article => article.url === 'https://example.com/story').title, 'Live title');
  assert.equal(news.liveArticles.length, 1);
  assert.equal(news.articles.find(article => article.url === 'https://example.com/archived-only').imageUrl, 'https://cdn.example.com/archived.jpg');
});

test('28-day lastSeenAt pruning keeps live-batch items even when lastSeenAt is old', () => {
  const nowMs = Date.parse('2026-12-23T00:00:00.000Z');
  const archive = parseArchive({
    articles: {
      'https://example.com/fresh': {
        id: '1'.repeat(24), title: 'Fresh', url: 'https://example.com/fresh', source: 'Fixture',
        summary: 'Fresh summary', publishedAt: '2026-12-01T00:00:00.000Z',
        firstSeenAt: '2026-12-01T00:00:00.000Z', lastSeenAt: '2026-12-20T00:00:00.000Z',
      },
      'https://example.com/expired': {
        id: '2'.repeat(24), title: 'Expired', url: 'https://example.com/expired', source: 'Fixture',
        summary: 'Expired summary', publishedAt: '2026-10-01T00:00:00.000Z',
        firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-11-20T00:00:00.000Z',
      },
      'https://example.com/live-old': {
        id: '3'.repeat(24), title: 'Still live', url: 'https://example.com/live-old', source: 'Fixture',
        summary: 'Live summary', publishedAt: '2026-10-01T00:00:00.000Z',
        firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
      },
    },
  }, cleanUrl, { nowMs });
  pruneArchive(archive, { nowMs, liveUrls: new Set(['https://example.com/live-old']), retentionMs: ARCHIVE_RETENTION_MS });
  assert.deepEqual(Object.keys(archive.articles).sort(), ['https://example.com/fresh', 'https://example.com/live-old']);
  assert.equal(ARCHIVE_RETENTION_MS, 28 * 24 * 60 * 60 * 1000);
});

test('refresh prunes archived stories older than 28 days unless they remain in the live batch', async t => {
  const dir = await tempDir(t, 'nfs-archive-prune-');
  const archiveFile = join(dir, 'news-archive.json');
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  await writeFile(archiveFile, JSON.stringify({
    version: 1,
    articles: {
      'https://example.com/expired': {
        id: 'e'.repeat(24), title: 'Expired archive story', url: 'https://example.com/expired', source: 'Fixture',
        publishedAt: '2026-10-01T00:00:00.000Z', summary: 'Gone', category: 'cloud', topicScore: 0.9,
        firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: new Date(nowMs - ARCHIVE_RETENTION_MS - DAY).toISOString(),
      },
      'https://example.com/kept': {
        id: 'k'.repeat(24), title: 'Kept archive story', url: 'https://example.com/kept', source: 'Fixture',
        publishedAt: '2026-12-01T00:00:00.000Z', summary: 'Still in window', category: 'identity', topicScore: 0.9,
        firstSeenAt: '2026-12-01T00:00:00.000Z', lastSeenAt: new Date(nowMs - 10 * DAY).toISOString(),
      },
      'https://example.com/live-old': {
        id: 'l'.repeat(24), title: 'Old live story', url: 'https://example.com/live-old', source: 'Fixture',
        publishedAt: '2026-10-01T00:00:00.000Z', summary: 'Publisher date is old', category: 'operations', topicScore: 0.2,
        firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: new Date(nowMs - ARCHIVE_RETENTION_MS - DAY).toISOString(),
      },
    },
  }));
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), archiveFile, now: () => nowMs,
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(rss([item({
      title: 'Old live story', url: 'https://example.com/live-old', pubDate: 'Thu, 01 Oct 2026 00:00:00 GMT',
      image: 'https://cdn.example.com/live.jpg',
    })])),
  });
  const news = await service.getNews();
  const urls = news.articles.map(article => article.url).sort();
  assert.deepEqual(urls, ['https://example.com/kept', 'https://example.com/live-old']);
  const stored = JSON.parse(await readFile(archiveFile, 'utf8')).articles;
  assert.equal(stored['https://example.com/expired'], undefined);
  assert.ok(stored['https://example.com/kept']);
  assert.equal(stored['https://example.com/live-old'].lastSeenAt, new Date(nowMs).toISOString());
});

test('archived-only items do not trigger new OG image lookups', async t => {
  const dir = await tempDir(t, 'nfs-archive-og-');
  const archiveFile = join(dir, 'news-archive.json');
  await writeFile(archiveFile, JSON.stringify({
    version: 1,
    articles: {
      'https://example.com/archived-bare': {
        id: 'a'.repeat(24), title: 'Archived bare story', url: 'https://example.com/archived-bare', source: 'Fixture',
        publishedAt: '2026-12-10T00:00:00.000Z', summary: 'No picture stored', category: 'cloud', topicScore: 0.8,
        firstSeenAt: '2026-12-10T00:00:00.000Z', lastSeenAt: '2026-12-20T00:00:00.000Z',
      },
      'https://example.com/archived-image': {
        id: 'b'.repeat(24), title: 'Archived pictured story', url: 'https://example.com/archived-image', source: 'Fixture',
        publishedAt: '2026-12-11T00:00:00.000Z', summary: 'Has a stored picture', category: 'identity', topicScore: 0.8,
        imageUrl: 'https://cdn.example.com/stored.jpg',
        firstSeenAt: '2026-12-11T00:00:00.000Z', lastSeenAt: '2026-12-20T00:00:00.000Z',
      },
    },
  }));
  const seen = [];
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), archiveFile, now: () => Date.parse('2026-12-23T00:00:00.000Z'),
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async url => {
      const href = String(url);
      seen.push(href);
      if (href.endsWith('/rss')) {
        return new Response(rss([item({
          title: 'Live pictured', url: 'https://example.com/live', image: 'https://cdn.example.com/live.jpg',
          pubDate: 'Wed, 23 Dec 2026 00:00:00 GMT',
        })]));
      }
      return new Response('<html><head><meta property="og:image" content="https://cdn.example.com/og.jpg"></head></html>');
    },
  });
  const news = await service.getNews();
  assert.equal(news.articles.length, 3);
  assert.equal(seen.some(href => href.includes('archived-bare') || href.includes('archived-image')), false);
  assert.equal(news.articles.find(article => article.url === 'https://example.com/archived-image').imageUrl, 'https://cdn.example.com/stored.jpg');
});

test('missing, corrupt, and unwritable archives fall back without breaking refresh', async t => {
  const dir = await tempDir(t, 'nfs-archive-fallback-');
  const feeds = [{ name: 'Fixture', url: 'https://example.com/rss' }];
  const fetchImpl = async () => new Response(rss([item({
    title: 'Live only', url: 'https://example.com/live', image: 'https://cdn.example.com/live.jpg',
  })]));

  const missing = createNewsService({ cacheFile: join(dir, 'missing.json'), archiveFile: join(dir, 'no-such-archive.json'), feeds, fetchImpl });
  assert.equal((await missing.getNews()).articles[0].title, 'Live only');

  const corruptFile = join(dir, 'corrupt.json');
  await writeFile(corruptFile, '{not json');
  const corrupt = createNewsService({ cacheFile: join(dir, 'corrupt-cache.json'), archiveFile: corruptFile, feeds, fetchImpl });
  assert.equal((await corrupt.getNews()).articles.length, 1);

  const locked = await tempDir(t, 'nfs-archive-locked-');
  await chmod(locked, 0o555);
  t.after(() => chmod(locked, 0o755).catch(() => {}));
  const unwritable = createNewsService({
    cacheFile: join(locked, 'news.json'), archiveFile: join(locked, 'news-archive.json'), feeds, fetchImpl,
  });
  const live = await unwritable.getNews();
  assert.equal(live.articles[0].url, 'https://example.com/live');
  assert.equal(live.sources[0].status, 'ok');
});

test('unwritable NEWS_DATA_DIR falls back to .cache or live-only memory', async t => {
  const root = await tempDir(t, 'nfs-data-root-');
  const blocked = join(root, 'blocked');
  await writeFile(blocked, 'not a directory');
  const warnings = [];
  const fallback = await resolveNewsDataDir({
    env: { NEWS_DATA_DIR: blocked },
    root,
    warn: message => warnings.push(message),
  });
  assert.equal(fallback.dir, join(root, '.cache'));
  assert.equal(fallback.writable, true);
  assert.match(warnings.join('\n'), /not mounted or writable/);

  const lockedRoot = await tempDir(t, 'nfs-data-locked-');
  await chmod(lockedRoot, 0o555);
  t.after(() => chmod(lockedRoot, 0o755).catch(() => {}));
  const memory = await resolveNewsDataDir({
    env: { NEWS_DATA_DIR: join(lockedRoot, 'data') },
    root: lockedRoot,
    warn: () => {},
  });
  assert.equal(memory.dir, null);
  assert.equal(memory.writable, false);

  const serviceRoot = await tempDir(t, 'nfs-data-service-');
  const serviceBlocked = join(serviceRoot, 'volume');
  await writeFile(serviceBlocked, 'nope');
  const service = createNewsService({
    root: serviceRoot, dataDir: serviceBlocked,
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(rss([item({
      title: 'Fallback live', url: 'https://example.com/fallback', image: 'https://cdn.example.com/live.jpg',
    })])),
  });
  const news = await service.getNews();
  assert.equal(news.articles[0].title, 'Fallback live');
  const cached = JSON.parse(await readFile(join(serviceRoot, '.cache/news.json'), 'utf8'));
  assert.equal(cached.batches[0].articles[0].url, 'https://example.com/fallback');
});

test('Option B unified feed paginates, filters, and searches archived stories without distorting live metrics', async t => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  const live = Array.from({ length: 45 }, (_, i) => ({
    id: `live${String(i).padStart(20, '0')}`.slice(0, 24),
    title: i === 0 ? 'Live Kubernetes cloud posture issue' : `Live story ${i}`,
    summary: 'Current catalog',
    url: `https://example.com/live-${i}`,
    source: `Publisher ${i % 3}`,
    category: i === 0 ? 'cloud' : 'vulnerabilities',
    topicScore: i === 0 ? 0.9 : 0.2,
    publishedAt: new Date(now - i * 60 * 60 * 1000).toISOString(),
    sectors: ['cross-sector'],
  }));
  const archived = {
    id: 'archivedhealthcare000001',
    title: 'Archived hospital ransomware token',
    summary: 'Rare archived searchable phrase',
    url: 'https://example.com/archived-hospital',
    source: 'Archive Wire',
    category: 'incidents',
    topicScore: 0.8,
    publishedAt: new Date(now - 10 * DAY).toISOString(),
    sectors: ['healthcare'],
    imageUrl: 'https://cdn.example.com/archived.jpg',
  };
  const recentArchived = {
    id: 'archivedrecentcloud00001',
    title: 'Archived Entra identity outage',
    summary: 'Dropped from RSS but published today',
    url: 'https://example.com/archived-entra',
    source: 'Archive Wire',
    category: 'identity',
    topicScore: 0.95,
    publishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    sectors: ['government'],
  };
  const articles = [...live, archived, recentArchived].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const snapshot = {
    articles,
    liveArticles: live,
    sources: [{ name: 'Fixture', status: 'ok' }],
    frontPageIds: selectFrontPage(live),
    updatedAt: new Date(now).toISOString(),
    checkedAt: new Date(now).toISOString(),
  };
  const page = newsPage(snapshot, { limit: 40, offset: 0 });
  assert.equal(page.totalArticles, 47);
  assert.equal(page.articles.length, 40);
  assert.equal(page.nextOffset, 40);
  const last = newsPage(snapshot, { limit: 40, offset: 40 });
  assert.equal(last.articles.some(article => article.url === archived.url), true);
  assert.equal(newsPage(snapshot, { topic: 'incidents' }).articles[0].url, archived.url);
  assert.equal(newsPage(snapshot, { sector: 'healthcare' }).articles[0].url, archived.url);
  assert.equal(newsPage(snapshot, { query: 'Rare archived searchable' }).articles[0].url, archived.url);
  assert.equal(headlineSearch(snapshot, 'hospital ransomware').articles[0].url, archived.url);
  assert.equal(page.storiesLast24h, live.filter(article => isWithinLast24h(article.publishedAt)).length);
  assert.equal(page.storiesLast24h < articles.filter(article => isWithinLast24h(article.publishedAt)).length, true);
  assert.equal(page.pulseCounts.identity, 0);
  assert.equal(page.pulseCounts.incidents, 0);
  assert.equal(page.frontPageIds.includes(recentArchived.id), false);
  assert.deepEqual(page.frontPageIds, selectFrontPage(live));

  const server = createAppServer({ service: { getNews: async () => snapshot } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const search = await (await fetch(`${base}/api/search?query=archived%20hospital`)).json();
  assert.equal(search.articles[0].title, archived.title);
  const filtered = await (await fetch(`${base}/api/news?topic=incidents&sector=healthcare&query=ransomware`)).json();
  assert.equal(filtered.articles[0].url, archived.url);
  const paged = await (await fetch(`${base}/api/news?offset=40`)).json();
  assert.equal(paged.articles.some(article => article.url === archived.url), true);
});

test('rememberLiveArticles keeps original firstSeenAt across canonical URL variants', () => {
  const archive = parseArchive({ articles: {} }, cleanUrl);
  rememberLiveArticles(archive, [{
    id: 'c'.repeat(24), title: 'First', url: 'https://example.com/canon?utm_source=rss', source: 'Fixture',
    summary: 'One', category: 'cloud', topicScore: 0.5,
  }], { nowMs: Date.parse('2026-12-01T00:00:00.000Z'), cleanUrl });
  rememberLiveArticles(archive, [{
    id: 'c'.repeat(24), title: 'Second', url: 'https://example.com/canon', source: 'Fixture',
    summary: 'Two', category: 'identity', topicScore: 0.7, imageUrl: 'https://cdn.example.com/two.jpg',
  }], { nowMs: Date.parse('2026-12-02T00:00:00.000Z'), cleanUrl });
  const record = archive.articles['https://example.com/canon'];
  assert.equal(record.firstSeenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(record.lastSeenAt, '2026-12-02T00:00:00.000Z');
  assert.equal(record.title, 'Second');
  assert.equal(record.category, 'identity');
});
