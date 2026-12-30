import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer, createNewsService } from '../server.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chosenEncoding } from '../http-response.js';

test('bounded pages preserve full coverage, front-page stories, topic counts and compact search', async t => {
  const now = new Date().toISOString();
  const articles = Array.from({ length: 150 }, (_, i) => ({
    id: String(i), title: `Story ${i}`, summary: i === 149 ? 'Rare searchable token' : 'News summary',
    url: `https://example.com/${i}`, category: i === 149 ? 'identity' : 'vulnerabilities',
    source: 'Fixture', publishedAt: now,
  }));
  const snapshot = { articles, sources: [{ name: 'Fixture', status: 'ok' }], frontPageIds: ['149'], updatedAt: now, checkedAt: now };
  const server = createAppServer({ service: { getNews: async () => snapshot } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async path => (await fetch(base + path)).json();
  const first = await get('/api/news');
  assert.equal(first.articles.length, 40);
  assert.equal(first.total, 150);
  assert.equal(first.nextOffset, 40);
  assert.equal(first.frontPage[0].id, '149');
  assert.equal(first.topicCounts.vulnerabilities, 149);
  assert.equal(first.pulseCounts.vulnerabilities, 149);
  const last = await get('/api/news?offset=120');
  assert.equal(last.articles.length, 30);
  assert.equal(last.articles.at(-1).id, '149');
  assert.equal(last.nextOffset, null);
  assert.equal((await get('/api/news?topic=identity')).articles[0].id, '149');
  const search = await get('/api/search?query=RARE');
  assert.equal(search.articles[0].title, 'Story 149');
  assert.equal(search.articles[0].category, 'identity');
  assert.equal(search.articles[0].summary, undefined);
  assert.equal(search.articles[0].imageUrl, undefined);
  assert.equal((await get('/api/search?query=Story')).articles.length, 20);
  for (const query of ['limit=101', 'limit=0', 'limit=-1', 'offset=1.2', 'offset=100001', 'topic=bad', 'sector=bad', 'sector=healthcare&sector=finance', 'microsoftFilter=bad', 'refresh=0', 'refresh=1', 'query=' + 'x'.repeat(201), 'topic=cloud&topic=identity', 'url=https://example.com']) {
    const response = await fetch(base + '/api/news?' + query);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await fetch(base + '/api/search?url=https://example.com')).status, 400);
});

test('sector filtering supports combined topic + sector, topic-scoped sectorCounts, and legacy cache backfill', async t => {
  const now = new Date().toISOString();
  const articles = [
    { id: 'h1', title: 'Regional hospital network hit by ransomware', summary: 'Patient records exposed', url: 'https://example.com/h1', source: 'Wire', category: 'incidents', publishedAt: now },
    { id: 'f1', title: 'Credit union payment processor breach', summary: 'Online banking disrupted', url: 'https://example.com/f1', source: 'Wire', category: 'incidents', publishedAt: now, sectors: ['finance'] },
    { id: 'g1', title: 'CISA ICS advisory for water utilities', summary: 'SCADA flaw patched', url: 'https://example.com/g1', source: 'CISA Advisories', category: 'vulnerabilities', publishedAt: now },
    { id: 'c1', title: 'Chrome zero-day patched', summary: 'Emergency update', url: 'https://example.com/c1', source: 'Wire', category: 'vulnerabilities', publishedAt: now },
  ];
  const server = createAppServer({ service: { getNews: async () => ({ articles, sources: [], updatedAt: now, checkedAt: now }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async path => (await fetch(base + path)).json();

  const all = await get('/api/news');
  assert.equal(all.sectorCounts.all, 4);
  assert.equal(all.sectorCounts.healthcare, 1);
  assert.equal(all.sectorCounts.finance, 1);
  assert.equal(all.sectorCounts['critical-infra'], 1);
  assert.equal(all.sectorCounts['cross-sector'], 1);
  assert.deepEqual(all.articles.find(a => a.id === 'h1').sectors, ['healthcare']);
  assert.deepEqual(all.articles.find(a => a.id === 'g1').sectors, ['critical-infra']);

  const healthIncidents = await get('/api/news?topic=incidents&sector=healthcare');
  assert.deepEqual(healthIncidents.articles.map(a => a.id), ['h1']);
  assert.equal(healthIncidents.total, 1);
  assert.equal(healthIncidents.sectorCounts.all, 2);
  assert.equal(healthIncidents.sectorCounts.healthcare, 1);
  assert.equal(healthIncidents.sectorCounts.finance, 1);
  assert.equal(healthIncidents.sectorCounts['critical-infra'], 0);

  const emptyCombo = await get('/api/news?topic=vulnerabilities&sector=healthcare');
  assert.equal(emptyCombo.articles.length, 0);
  assert.equal(emptyCombo.total, 0);
  assert.equal(emptyCombo.sectorCounts['critical-infra'], 1);
});

test('Microsoft server filters exclude CVEs and distinguish community previews', async t => {
  const articles = [
    { id: '1', title: 'Entra update', source: 'Microsoft Entra Blog', category: 'identity', url: 'https://example.com/1' },
    { id: '2', title: 'CVE-2026-1234 advisory', source: 'Microsoft Entra Blog', category: 'vulnerabilities', url: 'https://example.com/2' },
    { id: '3', title: 'MC123456 — New admin setting', source: 'MS Message Center', category: 'microsoft', url: 'https://example.com/3' },
    { id: '4', title: 'Security advisory', source: 'MSRC Security Update Guide', category: 'vulnerabilities', url: 'https://example.com/4' },
  ];
  const server = createAppServer({ service: { getNews: async () => ({ articles, sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/news?topic=microsoft`;
  assert.deepEqual((await (await fetch(base)).json()).articles.map(a => a.id), ['1', '3']);
  assert.deepEqual((await (await fetch(base + '&microsoftFilter=news')).json()).articles.map(a => a.id), ['1']);
  const center = await (await fetch(base + '&microsoftFilter=message-center')).json();
  assert.deepEqual(center.articles.map(a => a.id), ['3']);
  assert.equal(center.articles[0].imageUrl, '/assets/mmc-logo.webp');
  assert.equal((await (await fetch(base + '&microsoftFilter=news')).json()).articles[0].imageUrl, undefined);
});

test('/api/news returns the disk cache while a cold refresh is still held open', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-cold-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'news.json');
  const feeds = [{ name: 'Fixture', url: 'https://example.com/rss' }];
  const xml = title => `<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/><pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`;
  let time = Date.parse('2026-12-26T06:00:00Z');
  const seed = createNewsService({
    cacheFile, feeds, now: () => time, ttlMs: 1000, minRefreshMs: 0,
    fetchImpl: async () => new Response(xml('Cached headline')),
  });
  assert.equal((await seed.getNews()).articles[0].title, 'Cached headline');

  time += 2 * 60 * 60 * 1000;
  const held = Promise.withResolvers();
  const fetchStarted = Promise.withResolvers();
  const cold = createNewsService({
    cacheFile, feeds, now: () => time, ttlMs: 1000, minRefreshMs: 0,
    fetchImpl: async () => { fetchStarted.resolve(); await held.promise; return new Response(xml('Fresh headline')); },
  });
  t.after(() => { held.resolve(); cold.stop?.(); });
  const server = createAppServer({ service: cold });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const pending = fetch(base + '/api/news').then(async response => {
    assert.equal(response.status, 200);
    return response.json();
  });
  await fetchStarted.promise;
  const body = await Promise.race([
    pending,
    new Promise((_, reject) => setTimeout(() => reject(new Error('/api/news waited on the held refresh')), 500)),
  ]);
  assert.equal(body.articles[0].title, 'Cached headline');
  let refreshFinished = false;
  held.promise.then(() => { refreshFinished = true; });
  assert.equal(refreshFinished, false, 'the held fetch is still open when /api/news returns');
  held.resolve();
  await cold.getNews();
});

test('/api/news returns the cache on the first request after one hour idle', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-idle-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-26T06:00:00Z');
  const held = Promise.withResolvers();
  let hold = false;
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    now: () => time, ttlMs: 300_000, minRefreshMs: 0,
    fetchImpl: async () => {
      if (hold) await held.promise;
      return new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>Cached headline</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>`);
    },
  });
  t.after(() => { held.resolve(); service.stop?.(); });
  assert.equal((await service.getNews()).articles[0].title, 'Cached headline');
  hold = true;
  time += 60 * 60 * 1000 + 1;
  const server = createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const pending = fetch(`http://127.0.0.1:${server.address().port}/api/news`).then(response => response.json());
  const body = await Promise.race([
    pending,
    new Promise((_, reject) => setTimeout(() => reject(new Error('/api/news waited after one hour idle')), 500)),
  ]);
  assert.equal(body.articles[0].title, 'Cached headline');
  held.resolve();
  await service.getNews();
});

test('/api/news returns the cache while an internal refresh is held open', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-force-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-26T06:00:00Z');
  const held = Promise.withResolvers();
  const fetchStarted = Promise.withResolvers();
  let hold = false;
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    now: () => time, ttlMs: 60_000, minRefreshMs: 0,
    fetchImpl: async () => {
      if (hold) { fetchStarted.resolve(); await held.promise; }
      return new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>Cached headline</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>`);
    },
  });
  t.after(() => { held.resolve(); service.stop?.(); });
  assert.equal((await service.getNews()).articles[0].title, 'Cached headline');
  hold = true; time += 31_000;
  const refresh = service.getNews({ force: true });
  await fetchStarted.promise;
  const server = createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const pending = fetch(`http://127.0.0.1:${server.address().port}/api/news`).then(async response => {
    assert.equal(response.status, 200);
    return response.json();
  });
  const body = await Promise.race([
    pending,
    new Promise((_, reject) => setTimeout(() => reject(new Error('/api/news waited on the held internal refresh')), 500)),
  ]);
  assert.equal(body.articles[0].title, 'Cached headline');
  held.resolve();
  await refresh;
});

test('snapshots are reused, manual refresh is throttled, and stale articles expire', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-retention-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let time = Date.now(), calls = 0, offline = false;
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'), feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    ttlMs: 1000, minRefreshMs: 50, maxStaleMs: 2000, now: () => time,
    fetchImpl: async () => {
      calls++;
      if (offline) throw new Error('Offline');
      return new Response('<rss version="2.0"><channel><title>Fixture</title><item><title>Identity token</title><link>https://example.com/story</link></item></channel></rss>');
    },
  });
  const first = await service.getNews();
  assert.equal(await service.getNews(), first);
  assert.equal(await service.getNews({ force: true }), first);
  assert.equal(calls, 2); // the feed, then the article page because the item has no picture
  time += 51;
  assert.notEqual(await service.getNews({ force: true }), first);
  assert.equal(calls, 3); // the page had no story image, so the next refresh does not fetch it again
  offline = true;
  time += 1001;
  const stale = await service.getNews();
  assert.equal(stale.sources[0].status, 'stale');
  assert.equal(stale.articles[0].stale, true);
  assert.equal(stale.sources[0].lastSuccessAt, new Date(time - 1001).toISOString());
  time += 1001;
  const expired = await service.getNews();
  assert.equal(expired.sources[0].status, 'error');
  assert.equal(expired.articles.length, 1);
  assert.equal(expired.articles[0].url, 'https://example.com/story');
  assert.equal(expired.liveArticles.length, 0);
});

test('compression honors explicit exclusions and module dependencies have content versions', async t => {
  assert.equal(chosenEncoding('br;q=0, gzip;q=0, *;q=1'), null);
  assert.equal(chosenEncoding('br;q=0.3, gzip;q=0.8'), 'gzip');
  const server = createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const asset = await fetch(base + '/assets/newsroom.js');
  const etag = asset.headers.get('etag');
  assert.match(await asset.text(), /from '\/assets\/article-card\.js\?v=[a-f0-9]{12}'/);
  const conditional = await fetch(base + '/assets/newsroom.js', { headers: { 'If-None-Match': etag } });
  assert.equal(conditional.status, 304);
  assert.equal(await conditional.text(), '');
});
