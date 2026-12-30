// News service and HTTP allow-list tests. Shared RSS fixture is at the bottom of this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_LOOKUP_BUDGET_MS } from '../news-service.js';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const backend = await import('../server.js').catch(() => ({})); // empty object so later asserts fail clearly if import breaks
test('disk TTL cache coalesces refreshes and preserves stale data with errors', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-cache-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'cache.json');
  let calls = 0, time = Date.now(), offline = false;
  const options = { cacheFile, ttlMs: 100, now: () => time, fetchImpl: async () => {
    calls++;
    if (offline) return new Response('blocked', { status: 403 });
    return new Response(fixture);
  } };
  const service = backend.createNewsService(options);
  const [first] = await Promise.all([service.getNews(), service.getNews()]); // overlapping calls must share one refresh
  assert.equal(calls, backend.FEEDS.length);
  await service.getNews();
  assert.equal(calls, backend.FEEDS.length);
  assert.ok(JSON.parse(await readFile(cacheFile, 'utf8')));
  const restarted = backend.createNewsService(options);
  await restarted.getNews();
  assert.equal(calls, backend.FEEDS.length);
  time += 101; offline = true;
  const stale = await restarted.getNews();
  assert.deepEqual(stale.articles.map(a => ({ ...a, stale: false })), first.articles);
  assert.ok(stale.articles.every(a => a.stale));
  assert.equal(stale.updatedAt, first.updatedAt);
  assert.ok(stale.sources.every(s => s.status === 'stale' && /403/.test(s.error)));
});
test('upstream failures, malformed XML, size limits, timeout and redirects are bounded', async t => {
  for (const mode of ['http', 'xml', 'size', 'timeout', 'redirect']) {
    const service = await setup(t, { timeoutMs: 20, maxBytes: 1000, fetchImpl: async (_url, options) => {
      if (!options?.signal) return new Response(fixture);
      if (mode === 'http') return new Response('denied', { status: 403 });
      if (mode === 'xml') return new Response('<broken');
      if (mode === 'size') return new Response('x'.repeat(1001));
      if (mode === 'redirect') { assert.equal(options.redirect, 'error'); return new Response('', { status: 302 }); }
      return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('timeout'))));
    } });
    const result = await service.getNews();
    assert.equal(result.articles.length, 0, mode);
    assert.equal(result.updatedAt, null);
    assert.ok(result.sources.every(s => s.status === 'error' && s.error), mode);
  }
});
test('a failed feed fetch logs a warning without the feed URL', async t => {
  const warnings = [];
  const original = console.warn;
  console.warn = message => warnings.push(String(message));
  t.after(() => { console.warn = original; });
  const service = await setup(t, {
    feeds: [{ name: 'Broken Wire', url: 'https://example.com/secret-feed.xml?token=abc' }],
    fetchImpl: async () => { throw new Error('offline'); },
  });
  await service.getNews();
  assert.ok(warnings.some(line => /Broken Wire/.test(line) && /offline/.test(line)));
  assert.equal(warnings.some(line => /secret-feed|token=abc|https:\/\/example\.com/.test(line)), false);
});
test('a feed may raise its own size limit without raising the default', async t => {
  const body = fixture + ' '.repeat(1000);
  const service = await setup(t, { maxBytes: fixture.length + 10, feeds: [
    { name: 'Large', url: 'https://example.com/large', maxBytes: body.length + 10 },
    { name: 'Default', url: 'https://example.com/default' },
  ], fetchImpl: async () => new Response(body) });
  const { sources } = await service.getNews();
  assert.deepEqual(sources.map(source => source.status), ['ok', 'error']);
  assert.match(sources[1].error, /size limit/);
  const raised = backend.FEEDS.filter(feed => feed.maxBytes).map(feed => feed.name);
  assert.deepEqual(raised, ['CISA Advisories']);
});
test('a listen failure exits instead of leaving the refresh timer running', async t => {
  const blocker = createServer();
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(0, '0.0.0.0', resolve);
  });
  t.after(() => new Promise(resolve => blocker.close(resolve)));
  const port = blocker.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'nfs-listen-error-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), NEWS_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL'); });
  const exited = await Promise.race([
    new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal, timedOut: false }))),
    new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 8000)),
  ]);
  assert.equal(exited.timedOut, false, 'listen failure must exit the process');
  assert.equal(exited.code, 1);
});

test('health check is public JSON and does not fetch news', async t => {
  let calls = 0;
  const server = backend.createAppServer({ service: { getNews: async () => { calls++; return { articles: [], sources: [] }; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.match(health.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await health.json(), { ok: true });
  const head = await fetch(`${base}/health`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(calls, 0);
});
test('HTTP serves app and API only, rejects arbitrary files and user feed URLs', async t => {
  assert.equal(typeof backend.createAppServer, 'function');
  const service = await setup(t);
  const server = backend.createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<!doctype html>/i);
  const logo = await fetch(`${base}/assets/newsroom-logo.png`);
  assert.equal(logo.status, 404);
  const mmc = await fetch(`${base}/assets/mmc-logo.webp`);
  assert.equal(mmc.status, 200);
  assert.match(mmc.headers.get('content-type'), /image\/webp/);
  const favicon = await fetch(`${base}/favicon.ico`);
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get('content-type'), /image\/x-icon|image\/vnd\.microsoft\.icon/);
  const faviconPng = await fetch(`${base}/assets/favicon-32.png`);
  assert.equal(faviconPng.status, 200);
  assert.match(faviconPng.headers.get('content-type'), /image\/png/);
  const states = await fetch(`${base}/assets/newsroom-states.js`);
  assert.equal(states.status, 200);
  assert.match(states.headers.get('content-type'), /javascript/);
  assert.match(await states.text(), /describeEmptyState/);
  const weather = await fetch(`${base}/assets/coverage-pulse.js`);
  assert.equal(weather.status, 200);
  assert.match(weather.headers.get('content-type'), /javascript/);
  assert.match(await weather.text(), /describeCoveragePulse/);
  const api = await fetch(`${base}/api/news`);
  assert.equal(api.status, 200);
  assert.equal(api.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  assert.equal((await api.json()).articles.length, 1);
  for (const path of ['/server.js', '/package.json', '/.cache/news.json', '/.git/config', '/index.previous.html', '/api/news?url=http://localhost']) {
    const response = await fetch(base + path);
    assert.equal(response.status, path.includes('?') ? 400 : 404, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
  }
  assert.equal((await fetch(base + '/api/news', { method: 'POST' })).status, 405);
});
test('catalog changes preserve cached batches by source name and refresh additions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-migrate-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'news.json');
  const feeds = [{name: 'New', url: 'https://example.com/new'}, {name: 'Old', url: 'https://example.com/old'}];
  const saved = {id:'saved', title:'Saved', url:'https://example.com/saved', source:'Old', category:'operations', publishedAt:null, summary:''};
  await writeFile(cacheFile, JSON.stringify({version:1, checkedAt:Date.now(), updatedAt:null, batches:[{source:{name:'Old',status:'ok'},articles:[saved]}, {source:{name:'Removed',status:'ok'},articles:[]}]}));
  let calls = 0;
  const result = await backend.createNewsService({feeds,cacheFile, fetchImpl:async()=>{calls++; throw new Error('offline');}}).getNews();
  assert.equal(calls, 2);
  assert.deepEqual(result.sources.map(s=>[s.name,s.status]), [['New','error'],['Old','stale']]);
  assert.deepEqual(result.articles,[{ ...saved, stale: true }]);
});
test('large catalogs bound concurrency and stop queued work at total deadline', async t => {
  const feeds = Array.from({length:40}, (_,i)=>({name:`Feed ${i}`,url:`https://example.com/${i}`}));
  let active=0, peak=0, calls=0;
  const service = await setup(t, {feeds, concurrency:4, totalTimeoutMs:80, timeoutMs:1000, fetchImpl:async (_url,{signal})=>{
    calls++; active++; peak=Math.max(peak,active);
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{active--; reject(signal.reason);},{once:true}));
  }});
  const start=performance.now(); const result=await service.getNews();
  assert.ok(peak<=4, `peak concurrency ${peak}`);
  assert.equal(calls,4);
  assert.ok(performance.now()-start<500);
  assert.equal(active,0);
  assert.equal(result.sources.length,40);
  assert.ok(result.sources.every(s=>s.status==='error'));
});
test('Cloud and identity topics are classified ahead of general security buckets', async t => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title>
    <item><title>Okta OAuth token phishing campaign</title><link>https://example.com/identity</link><description>SSO session credentials targeted</description></item>
    <item><title>Kubernetes cloud posture issue</title><link>https://example.com/cloud</link><description>AWS storage bucket and container exposure</description></item>
    <item><title>Kubernetes CVE patched in cloud controller</title><link>https://example.com/cloud-cve</link><description>Azure cluster exploit fixed</description></item>
  </channel></rss>`;
  const service = await setup(t, {feeds:[{name:'Focused',url:'https://example.com/rss'}], fetchImpl:async()=>new Response(xml)});
  const news = await service.getNews();
  const byUrl = new Map(news.articles.map(a => [a.url, a]));
  assert.equal(byUrl.get('https://example.com/identity').category, 'identity');
  assert.equal(byUrl.get('https://example.com/cloud').category, 'cloud');
  assert.equal(byUrl.get('https://example.com/cloud-cve').category, 'vulnerabilities');
  for (const article of news.articles) {
    assert.equal(typeof article.topicScore, 'number');
    assert.ok(article.topicScore >= 0 && article.topicScore <= 1);
  }
  assert.ok(Array.isArray(news.frontPageIds));
  assert.ok(news.frontPageIds.includes(byUrl.get('https://example.com/identity').id));
  assert.ok(news.frontPageIds.includes(byUrl.get('https://example.com/cloud').id));
  assert.ok(!news.frontPageIds.includes(byUrl.get('https://example.com/cloud-cve').id));
});
test('Microsoft feeds keep stronger cloud, identity and vulnerability signals out of the Microsoft category', async t => {
  const service = await setup(t, {feeds:[{name:'MSRC',url:'https://example.com/rss',category:'microsoft'}]});
  const article = (await service.getNews()).articles[0];
  assert.equal(article.category, 'vulnerabilities');
  assert.equal(article.sourceCategory, 'microsoft');
});
test('verified catalog contains 24 unique feeds with five Microsoft sources including Message Center preview', () => {
  assert.equal(backend.FEEDS.length, 24);
  assert.equal(new Set(backend.FEEDS.map(f=>f.name)).size,24);
  assert.deepEqual(
    backend.FEEDS.filter(f => f.category === 'microsoft').map(f => f.name),
    [
      'Microsoft Security Blog',
      'Defender for Cloud Blog',
      'Microsoft Entra Blog',
      'Microsoft Security Community',
      'MS Message Center',
    ],
  );
  assert.ok(!backend.FEEDS.some(f=>/msrc/i.test(f.name+f.url)));
  assert.ok(backend.FEEDS.some(f=>f.url==='https://msmessagecenter.com/feed.xml'));
  assert.ok(backend.FEEDS.some(f=>f.url==='https://unit42.paloaltonetworks.com/feed/'));
  assert.ok(backend.FEEDS.some(f=>f.url==='https://www.paloaltonetworks.com/blog/feed/'));
  assert.ok(backend.FEEDS.some(f=>f.url==='https://trustedsec.com/feed.rss'));
  assert.ok(backend.FEEDS.some(f=>f.url==='https://www.malwarebytes.com/blog/feed/index.xml'));
  assert.ok(backend.FEEDS.every(f=>f.url.startsWith('https://')));
});
test('default byte budget admits MSRC-sized feeds but stays bounded at 3 MB', async t => {
  for (const [size, status] of [[2_300_000,'ok'],[3_000_001,'error']]) {
    const xml = fixture.replace('</channel>', `<!--${'x'.repeat(size)}--></channel>`);
    const service=await setup(t,{feeds:[{name:'MSRC',url:'https://example.com/rss',category:'microsoft'}],fetchImpl:async()=>new Response(xml)});
    assert.equal((await service.getNews()).sources[0].status,status);
  }
});
const fixture = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title><item><title>Critical CVE vulnerability fixed</title><link>https://example.com/story?utm_source=rss</link><pubDate>Mon, 07 Sep 2026 10:00:00 GMT</pubDate><description><![CDATA[<p><img src="https://example.com/image.jpg?utm_campaign=x" />A &amp; B patch</p>]]></description><enclosure url="https://example.com/enclosure.jpg" type="image/jpeg" /></item><item><title>Duplicate</title><link>https://example.com/story</link></item><item><title>Bad URL</title><link>javascript:alert(1)</link></item></channel></rss>`; // duplicate URL + javascript: link should be stripped
async function setup(t, options = {}) { // isolated cache dir plus the shared RSS fixture unless overridden
  const dir = await mkdtemp(join(tmpdir(), 'beacon-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(typeof backend.createNewsService, 'function', 'news service exists');
  return backend.createNewsService({ cacheFile: join(dir, 'news.json'), fetchImpl: async () => new Response(fixture), ...options });
}
test('RSS produces sanitized, URL-deduplicated articles and source statuses', async t => {
  const service = await setup(t);
  const result = await service.getNews();
  assert.equal(result.articles.length, 1);
  const article = result.articles[0];
  assert.equal(article.url, 'https://example.com/story');
  assert.equal(article.title, 'Critical CVE vulnerability fixed');
  assert.equal(article.summary, 'A & B patch');
  assert.equal(article.imageUrl, 'https://example.com/enclosure.jpg');
  assert.equal(article.category, 'vulnerabilities');
  assert.equal(article.publishedAt, '2026-09-07T10:00:00.000Z');
  assert.match(article.id, /^[a-f0-9]{24}$/);
  assert.equal(result.sources.length, backend.FEEDS.length);
  assert.ok(result.sources.every(s => s.status === 'ok'));
  assert.ok(Date.parse(result.updatedAt));
});
test('Record CMS pictures are served over https, including ones already cached as http', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-record-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const httpImage = 'http://cms.therecord.media/uploads/moscow_film_institute_49bf734972.jpg';
  const httpsImage = 'https://cms.therecord.media/uploads/moscow_film_institute_49bf734972.jpg';
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>The Record</title><item><title>Record story</title><link>https://therecord.media/story</link><enclosure url="${httpImage}" type="image/jpeg"/></item></channel></rss>`;
  const fresh = backend.createNewsService({
    cacheFile: join(dir, 'fresh.json'), feeds: [{ name: 'The Record', url: 'https://therecord.media/feed' }],
    fetchImpl: async () => new Response(xml),
  });
  assert.equal((await fresh.getNews()).articles[0].imageUrl, httpsImage);
  const checkedAt = Date.now();
  await writeFile(join(dir, 'cached.json'), JSON.stringify({
    version: 1, checkedAt, updatedAt: new Date(checkedAt).toISOString(), images: {},
    batches: [{
      feedUrl: 'https://therecord.media/feed',
      source: { name: 'The Record', status: 'ok', checkedAt: new Date(checkedAt).toISOString(), lastSuccessAt: new Date(checkedAt).toISOString() },
      articles: [{ id: 'a'.repeat(24), title: 'Cached story', url: 'https://therecord.media/cached', source: 'The Record', publishedAt: new Date(checkedAt).toISOString(), summary: 'Cached', imageUrl: httpImage, category: 'incidents', topicScore: 1 }],
    }],
  }));
  const cached = backend.createNewsService({
    cacheFile: join(dir, 'cached.json'), feeds: [{ name: 'The Record', url: 'https://therecord.media/feed' }],
    fetchImpl: async () => { throw new Error('cache hit should not fetch'); },
  });
  assert.equal((await cached.getNews()).articles[0].imageUrl, httpsImage);
});

test('Message Center stories keep the MMC logo and do not fetch article screenshots', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-mmc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mc = `<?xml version="1.0"?><rss version="2.0"><channel><title>MS Message Center</title><item><title>MC100 — Screenshot post</title><link>https://msmessagecenter.com/MC100/</link><description>Admin center change</description><enclosure url="https://msmessagecenter.com/message-images/MC100.png" type="image/png"/></item><item><title>Bare message</title><link>https://msmessagecenter.com/MC101/</link><description>No picture in the feed</description></item></channel></rss>`;
  const other = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title><item><title>Publisher story</title><link>https://example.com/publisher</link><description>Keeps its picture</description><enclosure url="https://example.com/publisher.jpg" type="image/jpeg"/></item></channel></rss>`;
  const seen = [];
  const service = backend.createNewsService({
    cacheFile: join(dir, 'news.json'), ttlMs: 10, minRefreshMs: 0, now: () => Date.now(),
    feeds: [
      { name: 'MS Message Center', url: 'https://msmessagecenter.com/feed.xml', category: 'microsoft' },
      { name: 'Example Wire', url: 'https://example.com/rss' },
    ],
    fetchImpl: async url => {
      const href = String(url);
      seen.push(href);
      if (href.endsWith('/feed.xml')) return new Response(mc);
      if (href.endsWith('/rss')) return new Response(other);
      return new Response('<html><head><meta property="og:image" content="https://cdn.example.com/shot.jpg"></head></html>');
    },
  });
  const result = await service.getNews();
  const byUrl = new Map(result.articles.map(item => [item.url, item]));
  assert.equal(byUrl.get('https://msmessagecenter.com/MC100/').imageUrl, '/assets/mmc-logo.webp');
  assert.equal(byUrl.get('https://msmessagecenter.com/MC101/').imageUrl, '/assets/mmc-logo.webp');
  assert.equal(byUrl.get('https://example.com/publisher').imageUrl, 'https://example.com/publisher.jpg');
  assert.equal(seen.some(href => href.includes('msmessagecenter.com/MC')), false);
  const time = Date.now();
  const cacheFile = join(dir, 'remembered.json');
  await writeFile(cacheFile, JSON.stringify({
    version: 1, checkedAt: time, updatedAt: new Date(time).toISOString(),
    images: { 'https://msmessagecenter.com/MC100/': 'https://msmessagecenter.com/message-images/MC100.png' },
    batches: [{
      feedUrl: 'https://msmessagecenter.com/feed.xml',
      source: { name: 'MS Message Center', status: 'ok', lastSuccessAt: new Date(time).toISOString() },
      articles: [{ id: 'mc', title: 'MC100 — Screenshot post', url: 'https://msmessagecenter.com/MC100/', source: 'MS Message Center', publishedAt: new Date(time).toISOString(), summary: 'Admin center change', imageUrl: 'https://msmessagecenter.com/message-images/MC100.png', category: 'microsoft', topicScore: 1 }],
    }],
  }));
  let cacheReads = 0;
  const cached = backend.createNewsService({
    cacheFile, ttlMs: 60_000, now: () => time,
    feeds: [{ name: 'MS Message Center', url: 'https://msmessagecenter.com/feed.xml', category: 'microsoft' }],
    fetchImpl: async () => { cacheReads++; return new Response(mc); },
  });
  const hit = await cached.getNews();
  assert.equal(cacheReads, 0);
  assert.equal(hit.articles[0].imageUrl, '/assets/mmc-logo.webp');
  assert.equal(hit.articles[0].title, 'MC100 — Screenshot post');
});

test('article pages fill in og:image when the feed has no picture, and a miss is remembered', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-og-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title><item><title>Bare story</title><link>https://8.8.8.8/bare</link><description>No picture in the feed</description></item><item><title>Logo only</title><link>https://8.8.8.8/logo-story</link><description>Brand mark</description></item><item><title>Local</title><link>http://127.0.0.1/admin</link><description>Do not fetch</description></item></channel></rss>`;
  const pages = {
    'https://8.8.8.8/bare': '<html><head><meta property="og:image" content="https://cdn.example.com/story.jpg?utm_source=rss"></head><body></body></html>',
    'https://8.8.8.8/logo-story': '<html><head><meta property="og:image" content="https://example.com/logo.webp"><meta name="twitter:image" content="https://cdn.example.com/real.jpg"></head></html>',
  };
  const seen = [];
  let time = Date.now();
  const service = backend.createNewsService({
    cacheFile: join(dir, 'news.json'), feeds: [{ name: 'Pages', url: 'https://example.com/rss' }],
    now: () => time, ttlMs: 10, minRefreshMs: 0, imageBudgetMs: 2_000,
    fetchImpl: async (url, options) => {
      const href = String(url);
      seen.push(href);
      if (href.endsWith('/rss')) return new Response(xml);
      if (href.includes('127.0.0.1')) throw new Error('private fetch');
      if (!href.endsWith('/rss')) assert.equal(options.redirect, 'manual');
      return new Response(pages[href] || '<html><head></head></html>');
    },
  });
  const first = await service.getNews();
  const byUrl = new Map(first.articles.map(item => [item.url, item]));
  assert.equal(byUrl.get('https://8.8.8.8/bare').imageUrl, 'https://cdn.example.com/story.jpg');
  assert.equal(byUrl.get('https://8.8.8.8/logo-story').imageUrl, 'https://cdn.example.com/real.jpg');
  assert.equal(byUrl.get('http://127.0.0.1/admin').imageUrl, undefined);
  assert.equal(seen.some(href => href.includes('127.0.0.1')), false);
  const pageCalls = seen.filter(href => href.includes('8.8.8.8/') && !href.endsWith('/rss')).length;
  time += 11;
  await service.getNews();
  assert.equal(seen.filter(href => href.includes('8.8.8.8/') && !href.endsWith('/rss')).length, pageCalls);
});

test('image lookup fills the front page and the first page without crawling the rest of the catalog', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-image-scope-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const day = 24 * 60 * 60 * 1000;
  const item = (title, url, ageDays) => `<item><title>${title}</title><link>${url}</link><pubDate>${new Date(Date.now() - ageDays * day).toUTCString()}</pubDate><description>No picture in the feed</description></item>`;
  const archive = Array.from({ length: 45 }, (_, index) => item(`Weekly roundup ${index}`, `https://8.8.8.8/old-${index}`, index + 2));
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title>${archive.join('')}${item('Kubernetes cloud posture issue', 'https://8.8.8.8/lead', 0)}</channel></rss>`;
  const seen = [];
  const service = backend.createNewsService({
    cacheFile: join(dir, 'news.json'),
    feeds: [{ name: 'Pages', url: 'https://example.com/rss' }],
    imageBudgetMs: 5_000,
    fetchImpl: async url => {
      const href = String(url);
      seen.push(href);
      if (href.endsWith('/rss')) return new Response(xml);
      if (href.includes('/old-44')) await new Promise(() => {});
      return new Response('<html><head><meta property="og:image" content="https://cdn.example.com/story.jpg"></head></html>');
    },
  });
  const result = await Promise.race([
    service.getNews(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('image crawl held the refresh')), 3_000)),
  ]);
  const lead = result.articles.find(article => article.url === 'https://8.8.8.8/lead');
  assert.equal(lead.imageUrl, 'https://cdn.example.com/story.jpg');
  assert.equal(seen.includes('https://8.8.8.8/lead'), true);
  assert.equal(seen.includes('https://8.8.8.8/old-0'), true);
  assert.equal(seen.includes('https://8.8.8.8/old-44'), false);
});

test('a slow article page cannot hold image lookup past its budget', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'beacon-image-budget-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title><item><title>Kubernetes cloud posture issue</title><link>https://8.8.8.8/lead</link><description>AWS storage bucket exposure</description></item></channel></rss>`;
  const service = backend.createNewsService({
    cacheFile: join(dir, 'news.json'),
    feeds: [{ name: 'Pages', url: 'https://example.com/rss' }],
    imageBudgetMs: 300,
    fetchImpl: async (url, { signal }) => {
      if (String(url).endsWith('/rss')) return new Response(xml);
      await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const start = performance.now();
  const result = await service.getNews();
  assert.equal(IMAGE_LOOKUP_BUDGET_MS, 8_000);
  assert.ok(performance.now() - start < 1_500, 'refresh stayed inside the image budget');
  assert.equal(result.articles[0].imageUrl, undefined);
  assert.equal(result.articles[0].title, 'Kubernetes cloud posture issue');
});

test('RSS images include media thumbnails and encoded pictures, not only enclosures', async t => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Security</title><item><title>Thumbnail story</title><link>https://example.com/thumb</link><description>No inline image</description><media:thumbnail url="https://example.com/thumb.jpg"/></item><item><title>Encoded story</title><link>https://example.com/encoded</link><description>Plain summary</description><content:encoded><![CDATA[<p><img src="https://example.com/encoded.jpg" width="1200" height="800"/></p>]]></content:encoded></item><item><title>Video only</title><link>https://example.com/video</link><description>Clip</description><media:content url="https://example.com/clip.mp4" type="video/mp4" medium="video"/></item></channel></rss>`;
  const service = await setup(t, { feeds: [{ name: 'Images', url: 'https://example.com/rss', category: 'operations' }], fetchImpl: async () => new Response(xml) });
  const byUrl = new Map((await service.getNews()).articles.map(item => [item.url, item]));
  assert.equal(byUrl.get('https://example.com/thumb').imageUrl, 'https://example.com/thumb.jpg');
  assert.equal(byUrl.get('https://example.com/encoded').imageUrl, 'https://example.com/encoded.jpg');
  assert.equal(byUrl.get('https://example.com/video').imageUrl, undefined);
});

test('future-dated stories keep their date but do not lead the newsroom', async t => {
  const now = Date.parse('2026-12-26T06:00:00Z');
  const item = (title, date) => `<item><title>${title}</title><link>https://example.com/${encodeURIComponent(title)}</link><description>Entra ID identity token theft</description><pubDate>${new Date(date).toUTCString()}</pubDate></item>`;
  const service = await setup(t, { now: () => now, fetchImpl: async () => new Response(`<rss version="2.0"><channel><title>Fixture</title>${[
    item('Entra ID event promo', now + 45 * 86400000), item('Entra ID older story', now - 7200000), item('Entra ID slightly fast clock', now + 600000),
  ].join('')}</channel></rss>`) });
  const { articles, frontPageIds } = await service.getNews();
  assert.deepEqual(articles.map(article => article.title), ['Entra ID slightly fast clock', 'Entra ID older story', 'Entra ID event promo']);
  assert.equal(articles[2].publishedAt, new Date(now + 45 * 86400000).toISOString());
  assert.equal(frontPageIds[0], articles[0].id);
});

test('page requests get saved stories at once while expired feeds refresh behind them', async t => {
  let time = Date.parse('2026-12-26T06:00:00Z'), title = 'First', release = null, calls = 0;
  const feed = () => new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/><pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }], now: () => time, ttlMs: 1000, minRefreshMs: 0,
    fetchImpl: async () => { calls++; if (release) await release.promise; return feed(); },
  });
  t.after(() => { release?.resolve(); service.stop?.(); });
  const read = async () => (await service.getNews({ background: true })).articles[0].title;
  assert.equal(await read(), 'First', 'a cold start waits for the feeds');
  assert.equal(await read(), 'First');
  assert.equal(calls, 1, 'fresh stories are not fetched again');

  title = 'Second'; time += 2000; release = Promise.withResolvers();
  assert.equal(await read(), 'First', 'expired stories are served while the refresh is still running');
  assert.equal(await read(), 'First');
  assert.equal(calls, 2, 'one refresh is shared');
  release.resolve(); await service.getNews(); release = null;
  assert.equal(await read(), 'Second');

  title = 'Third'; time += 20_000; release = Promise.withResolvers();
  const started = Date.now();
  assert.equal(await read(), 'Second', 'stories older than an hour are still served without waiting');
  assert.ok(Date.now() - started < 200, 'an old snapshot does not wait on the refresh');
  release.resolve(); await service.getNews();
});

test('a description image survives a long content:encoded body', async t => {
  const encoded = `<p>${'Security researchers published a long technical write-up. '.repeat(180)}</p>`;
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Fixture</title><item><title>Description image hidden</title><link>https://example.com/hidden-desc</link><description><![CDATA[<p><img src="https://cdn.example.com/desc-only.jpg" width="800" height="450"/>Short summary with the story picture.</p>]]></description><content:encoded><![CDATA[${encoded}]]></content:encoded></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    imageBudgetMs: 50,
    fetchImpl: async url => String(url) === 'https://example.com/rss' ? new Response(xml) : new Response('no page', { status: 404 }),
  });
  t.after(() => service.stop?.());
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].imageUrl, 'https://cdn.example.com/desc-only.jpg');
});

test('an image after 8000 characters of content:encoded is still used', async t => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Fixture</title><item><title>Late image</title><link>https://example.com/late</link><description>Plain summary</description><content:encoded><![CDATA[<p>${'A'.repeat(8200)}<img src="https://cdn.example.com/late.jpg" width="1200" height="800"/></p>]]></content:encoded></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    imageBudgetMs: 50,
    fetchImpl: async url => String(url) === 'https://example.com/rss' ? new Response(xml) : new Response('no page', { status: 404 }),
  });
  t.after(() => service.stop?.());
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].imageUrl, 'https://cdn.example.com/late.jpg');
});

test('unclosed img HTML in a feed keeps cached /api/news p95 at or under 200 ms', { timeout: 20000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-img-p95-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'news.json');
  const cached = '<rss version="2.0"><channel><title>Fixture</title><item><title>Cached headline</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>';
  const xml = `<rss version="2.0"><channel><title>Fixture</title>${Array.from({ length: 40 }, (_, i) => `<item><title>Img ${i}</title><link>https://example.com/img-${i}</link><description><![CDATA[${'<img src="https://example.com/a.jpg" '.repeat(700)}]]></description></item>`).join('')}</channel></rss>`;
  const seed = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(cached),
  });
  await seed.getNews();
  seed.stop();
  const service = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    minRefreshMs: 0, parseTimeoutMs: 5000,
    fetchImpl: async () => new Response(xml),
  });
  t.after(() => service.stop());
  const server = backend.createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const first = await fetch(base + '/api/news');
  assert.equal(first.status, 200);
  assert.equal((await first.json()).articles[0].title, 'Cached headline');
  const refresh = service.getNews({ force: true });
  const times = [];
  while (times.length < 120) {
    const started = performance.now();
    const response = await fetch(base + '/api/news');
    await response.arrayBuffer();
    assert.equal(response.status, 200);
    times.push(performance.now() - started);
  }
  const snapshot = await refresh;
  assert.equal(snapshot.sources[0].status, 'ok');
  assert.equal(snapshot.articles[0].title, 'Img 0');
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
  assert.ok(times.length >= 100, `needed 100 requests, got ${times.length}`);
  assert.ok(p95 <= 200, `cached /api/news p95 ${p95.toFixed(2)} ms exceeded 200 ms during unclosed img refresh`);
});

test('a feed image inside a tag longer than 2000 characters is still used', async t => {
  const prefix = '<img src="https://cdn.example.com/long-tag.jpg" alt="';
  const suffix = '" width="1200" height="800"/>';
  const tag = prefix + 'x'.repeat(2200 - prefix.length - suffix.length) + suffix;
  const xml = `<rss version="2.0"><channel><title>Fixture</title><item><title>Long tag</title><link>https://example.com/long-tag</link><description><![CDATA[<p>${tag}Caption</p>]]></description></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    imageBudgetMs: 40,
    fetchImpl: async url => String(url).includes('/rss') ? new Response(xml) : new Response('no', { status: 404 }),
  });
  t.after(() => service.stop?.());
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].imageUrl, 'https://cdn.example.com/long-tag.jpg');
});

test('a title wrapped in a long HTML tag is published as plain text', async t => {
  const xml = `<rss version="2.0"><channel><title>Fixture</title><item><title><![CDATA[<span title="${'T'.repeat(2100)}">Visible headline</span>]]></title><link>https://example.com/long-title</link><description>Plain summary</description><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(xml),
  });
  t.after(() => service.stop?.());
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].title, 'Visible headline');
  assert.doesNotMatch(snapshot.articles[0].title, /</);
});

test('an image-only description with a long tag does not leak markup into the summary', async t => {
  const prefix = '<img src="https://cdn.example.com/long-only.jpg" alt="';
  const suffix = '"/>';
  const tag = prefix + 'x'.repeat(2182 - prefix.length - suffix.length) + suffix;
  const xml = `<rss version="2.0"><channel><title>Fixture</title><item><title>Long only</title><link>https://example.com/long-only</link><description><![CDATA[${tag}]]></description></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    imageBudgetMs: 40,
    fetchImpl: async url => String(url).includes('/rss') ? new Response(xml) : new Response('no', { status: 404 }),
  });
  t.after(() => service.stop?.());
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].summary || '', '');
  assert.doesNotMatch(String(snapshot.articles[0].summary || ''), /<img/i);
});

test('long angle-bracket titles keep cached /api/news p95 at or under 200 ms', { timeout: 20000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-lt-p95-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'news.json');
  const cached = '<rss version="2.0"><channel><title>Fixture</title><item><title>Cached headline</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>';
  const xml = `<rss version="2.0"><channel><title>Fixture</title>${Array.from({ length: 40 }, (_, i) => `<item><title>${'&lt;'.repeat(8000)}</title><link>https://example.com/lt-${i}</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/><description>plain summary ${i}</description></item>`).join('')}</channel></rss>`;
  const seed = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(cached),
  });
  await seed.getNews();
  seed.stop();
  const service = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    minRefreshMs: 0, parseTimeoutMs: 5000,
    fetchImpl: async () => new Response(xml),
  });
  t.after(() => service.stop());
  const server = backend.createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const first = await fetch(base + '/api/news');
  assert.equal((await first.json()).articles[0].title, 'Cached headline');
  const refresh = service.getNews({ force: true });
  const times = [];
  while (times.length < 120) {
    const started = performance.now();
    const response = await fetch(base + '/api/news');
    await response.arrayBuffer();
    times.push(performance.now() - started);
  }
  await refresh;
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
  assert.ok(p95 <= 200, `cached /api/news p95 ${p95.toFixed(2)} ms exceeded 200 ms during long-title refresh`);
});

test('stop during image lookup does not start more article fetches', async t => {
  const rss = `<rss version="2.0"><channel><title>Fixture</title>${Array.from({ length: 8 }, (_, i) => `<item><title>Story ${i}</title><link>https://example.com/story-${i}</link><description>No image here</description></item>`).join('')}</channel></rss>`;
  const fetches = [];
  let stopped = false;
  const imageStarted = Promise.withResolvers();
  const held = Promise.withResolvers();
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    imageBudgetMs: 8_000,
    fetchImpl: async (url, options) => {
      fetches.push({ url: String(url), stopped, aborted: Boolean(options?.signal?.aborted) });
      if (String(url).includes('/rss')) return new Response(rss);
      imageStarted.resolve();
      await held.promise;
      return new Response('<html><head></head></html>', { headers: { 'content-type': 'text/html' } });
    },
  });
  t.after(() => service.stop?.());
  const refresh = service.getNews();
  await imageStarted.promise;
  stopped = true;
  service.stop();
  held.resolve();
  await refresh.catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 50));
  const after = fetches.filter(entry => entry.stopped);
  assert.equal(after.length, 0, `image lookup started ${after.length} fetches after stop`);
});

test('a configured feed with pathological HTML cannot leave refresh pending past the parse timeout', { timeout: 8000 }, async t => {
  const xml = `<rss version="2.0"><channel><title>Fixture</title><item><title>Slow</title><link>https://example.com/slow</link><description><![CDATA[${'<div'.repeat(20_000)}]]></description></item></channel></rss>`;
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    parseTimeoutMs: 1500,
    fetchImpl: async () => new Response(xml),
  });
  t.after(() => service.stop?.());
  const started = Date.now();
  const settled = await Promise.race([
    service.getNews().then(value => ({ timedOut: false, value })),
    new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 5000)),
  ]);
  assert.equal(settled.timedOut, false, 'pathological HTML left refresh pending past the parse timeout');
  assert.ok(Date.now() - started < 5000);
  assert.ok(['ok', 'error', 'stale'].includes(settled.value.sources[0].status));
});

test('stop during startup snapshot load does not start publisher fetches', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-stop-load-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cacheFile = join(dir, 'news.json');
  const feed = () => new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>Cached</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>`);
  const seed = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    now: () => Date.now() - 10 * 60_000, fetchImpl: async () => feed(),
  });
  await seed.getNews();
  seed.stop();
  let calls = 0;
  const service = backend.createNewsService({
    cacheFile, feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => { calls++; return feed(); },
  });
  t.after(() => service.stop());
  service.start();
  service.stop();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(calls, 0, 'shutdown during snapshot load must not start a publisher fetch');
});

test('a background timer refreshes without a request and stop ends the timer', async t => {
  let calls = 0, title = 'First';
  const feed = () => new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/><pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }], ttlMs: 40, minRefreshMs: 0,
    fetchImpl: async () => { calls++; return feed(); },
  });
  t.after(() => service.stop());
  assert.equal((await service.getNews()).articles[0].title, 'First');
  const afterSeed = calls;
  title = 'Second';
  service.start();
  const deadline = Date.now() + 1000;
  let refreshed = 'First';
  while (Date.now() < deadline) {
    refreshed = (await service.getNews({ background: true })).articles[0].title;
    if (calls > afterSeed && refreshed === 'Second') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(calls > afterSeed, 'the timer refreshes without an HTTP request');
  assert.equal(refreshed, 'Second');
  service.stop();
  const afterStop = calls;
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(calls, afterStop, 'stop prevents later timer refreshes');
});

test('overlapping timer and request refreshes share one fetch', async t => {
  let time = Date.parse('2026-12-26T06:00:00Z'), title = 'First', release = null, calls = 0;
  const feed = () => new Response(`<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/><pubDate>Fri, 25 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`);
  const service = await setup(t, {
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }], now: () => time, ttlMs: 1000, minRefreshMs: 0,
    fetchImpl: async () => { calls++; if (release) await release.promise; return feed(); },
  });
  t.after(() => { release?.resolve(); service.stop(); });
  assert.equal((await service.getNews()).articles[0].title, 'First');
  title = 'Second'; time += 2000; release = Promise.withResolvers();
  service.start();
  const started = Date.now();
  while (calls < 2 && Date.now() - started < 1000) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 2, 'the timer starts one refresh');
  assert.equal((await service.getNews({ background: true })).articles[0].title, 'First');
  assert.equal(calls, 2, 'a request during the timer refresh does not start another fetch');
  release.resolve();
  await service.getNews();
});
