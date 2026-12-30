import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createAppServer } from '../server.js';
import { blockedTarget, createNewsService, pinnedFetch, withPinnedDns } from '../news-service.js';


const PUBLIC = 'https://8.8.8.8/story.jpg';

async function jpeg(width = 800, height = 533) {
  return sharp({ create: { width, height, channels: 3, background: '#335577' } }).jpeg({ quality: 90 }).toBuffer();
}

function story(imageUrl, url = 'https://8.8.8.8/story') {
  return {
    id: 'a'.repeat(24),
    title: 'Fixture story',
    url,
    source: 'Fixture',
    publishedAt: '2026-12-29T00:00:00.000Z',
    summary: 'Summary',
    category: 'cloud',
    topicScore: 1,
    imageUrl,
  };
}

async function withServer(t, { articles, fetchImpl, ...options }) {
  const snapshot = {
    articles,
    liveArticles: articles,
    frontPageIds: articles[0] ? [articles[0].id] : [],
    sources: [],
    updatedAt: new Date().toISOString(),
    checkedAt: new Date().toISOString(),
  };
  const server = createAppServer({
    service: { getNews: async () => snapshot },
    fetchImpl,
    ...options,
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function startPort80Publisher(t, { mode, body }) {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-port80-'));
  const hitsFile = join(dir, 'hits');
  const bodyFile = join(dir, 'body');
  if (body) await writeFile(bodyFile, body);
  await writeFile(hitsFile, '0');
  await chmod(hitsFile, 0o666);
  const script = fileURLToPath(new URL('./fixtures/port80-publisher.mjs', import.meta.url));
  const child = spawn('sudo', ['-n', process.execPath, script, hitsFile, mode, bodyFile], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    spawn('sudo', ['-n', 'pkill', '-f', 'port80-publisher.mjs']);
    await new Promise(resolve => setTimeout(resolve, 100));
    await rm(dir, { recursive: true, force: true });
  });
  const started = Date.now();
  while (Date.now() - started < 3000) {
    try {
      const response = await fetch('http://127.0.0.1/health-probe', { signal: AbortSignal.timeout(200) });
      if (response.ok || response.status === 200) {
        return {
          hits: async () => Number(await readFile(hitsFile, 'utf8')),
        };
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('port 80 publisher did not start');
}

function patchLookup(hostname, sequence) {
  const original = dns.lookup.bind(dns);
  const originalPromises = dnsPromises.lookup.bind(dnsPromises);
  let index = 0;
  const nextAddress = () => sequence[Math.min(index++, sequence.length - 1)];
  const reply = (options, callback, address) => {
    if (options && typeof options === 'object' && options.all) callback(null, [{ address, family: 4 }]);
    else callback(null, address, 4);
  };
  dns.lookup = (host, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (host === hostname) return reply(options, callback, nextAddress());
    return original(host, options, callback);
  };
  dnsPromises.lookup = async (host, options) => {
    if (host !== hostname) return originalPromises(host, options);
    const address = nextAddress();
    if (options && typeof options === 'object' && options.all) return [{ address, family: 4 }];
    return { address, family: 4 };
  };
  syncBuiltinESMExports();
  return () => {
    dns.lookup = original;
    dnsPromises.lookup = originalPromises;
    syncBuiltinESMExports();
  };
}

test('DNS rebinding cannot fetch a loopback card image after a public first lookup', async t => {
  const body = await jpeg();
  const publisher = await startPort80Publisher(t, { mode: 'jpeg', body });

  const restore = patchLookup('rebind.test', ['8.8.8.8', '127.0.0.1']);
  t.after(restore);

  const src = 'http://rebind.test/card.jpg';
  const base = await withServer(t, { articles: [story(src)] });
  const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`);
  assert.equal(response.status, 404);
  assert.equal(await publisher.hits(), 0);
});

test('DNS rebinding cannot fetch a loopback article page after a public first lookup', async t => {
  const publisher = await startPort80Publisher(t, { mode: 'html' });

  const restore = patchLookup('rebind.test', ['8.8.8.8', '127.0.0.1']);
  t.after(restore);

  const dir = await mkdtemp(join(tmpdir(), 'nfs-rebind-og-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Security</title><item><title>Bare story</title><link>http://rebind.test/story</link><description>No picture in the feed</description></item></channel></rss>`;
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'),
    feeds: [{ name: 'Pages', url: 'https://8.8.8.8/rss' }],
    fetchImpl: async (url, options) => {
      if (String(url).endsWith('/rss')) return new Response(xml);
      return pinnedFetch(url, { ...options, redirect: 'manual' });
    },
  });
  const snapshot = await service.getNews();
  assert.equal(snapshot.articles[0].imageUrl, undefined);
  assert.equal(await publisher.hits(), 0);
});

test('a failed DNS lookup blocks the card image fetch', async t => {
  const restore = (() => {
    const original = dns.lookup.bind(dns);
    const originalPromises = dnsPromises.lookup.bind(dnsPromises);
    dns.lookup = (host, options, callback) => {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      if (host === 'missing.test') {
        const error = new Error('getaddrinfo ENOTFOUND missing.test');
        error.code = 'ENOTFOUND';
        return callback(error);
      }
      return original(host, options, callback);
    };
    dnsPromises.lookup = async (host, options) => {
      if (host === 'missing.test') {
        const error = new Error('getaddrinfo ENOTFOUND missing.test');
        error.code = 'ENOTFOUND';
        throw error;
      }
      return originalPromises(host, options);
    };
    syncBuiltinESMExports();
    return () => {
      dns.lookup = original;
      dnsPromises.lookup = originalPromises;
      syncBuiltinESMExports();
    };
  })();
  t.after(restore);

  assert.equal(await blockedTarget('https://missing.test/card.jpg'), true);

  let fetches = 0;
  const src = 'https://missing.test/card.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => {
      fetches += 1;
      return new Response(await jpeg(), { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
  assert.equal(fetches, 0);
});

test('card image fetches and sharp jobs stay within four concurrent slots', async t => {
  const original = await jpeg();
  let inflight = 0;
  let peak = 0;
  const articles = Array.from({ length: 8 }, (_, i) => story(`https://8.8.8.8/card-${i}.jpg`));
  const base = await withServer(t, {
    articles,
    fetchImpl: async () => {
      inflight += 1;
      peak = Math.max(peak, inflight);
      await new Promise(resolve => setTimeout(resolve, 80));
      inflight -= 1;
      return new Response(original, { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  const responses = await Promise.all(articles.map(article => (
    fetch(`${base}/api/news-image?src=${encodeURIComponent(article.imageUrl)}&w=296`)
  )));
  assert.ok(peak <= 4, `peak concurrent fetches ${peak}`);
  assert.ok(responses.some(response => response.status === 200));
  assert.ok(responses.every(response => response.status === 200 || response.status === 503));
});

test('news card images are rate limited per client address and ignore spoofed forwarded headers', async t => {
  const original = await jpeg();
  const articles = Array.from({ length: 12 }, (_, i) => story(`https://8.8.8.8/rate-${i}.jpg`));
  const base = await withServer(t, {
    articles,
    imageRateLimit: { windowMs: 60_000, max: 3 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const statuses = [];
  for (const article of articles) {
    const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(article.imageUrl)}&w=296`, {
      headers: { 'x-forwarded-for': `198.51.100.${statuses.length + 1}, 203.0.113.10` },
    });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses.slice(0, 3), [200, 200, 200]);
  assert.ok(statuses.slice(3).every(status => status === 429), statuses.join(','));
});

test('two real clients in X-Forwarded-For get distinct image rate-limit buckets', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/two-clients.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 2 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = forwarded => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, {
    headers: { 'x-forwarded-for': forwarded },
  });
  assert.equal((await hit('198.51.100.1, 203.0.113.20')).status, 200);
  assert.equal((await hit('198.51.100.2, 203.0.113.20')).status, 200);
  assert.equal((await hit('198.51.100.3, 203.0.113.20')).status, 429);
  assert.equal((await hit('198.51.100.4, 203.0.113.21')).status, 200);
  assert.equal((await hit('::ffff:203.0.113.20')).status, 429);
  assert.equal((await hit('::ffff:cb00:7114')).status, 429);
  assert.equal((await hit('0:0:0:0:0:ffff:203.0.113.20')).status, 429);
  assert.equal((await hit('0000:0000:0000:0000:0000:ffff:cb00:7114')).status, 429);
});

test('a malformed left-most hop does not move a limited client onto the socket bucket', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/malformed-left.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 1 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = forwarded => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, {
    headers: { 'x-forwarded-for': forwarded },
  });
  assert.equal((await hit('198.51.100.1, 203.0.113.10')).status, 200);
  assert.equal((await hit('198.51.100.2, 203.0.113.10')).status, 429);
  assert.equal((await hit('not-an-ip, 203.0.113.10')).status, 429);
});

test('expanded IPv6 spellings share one image rate-limit bucket', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/ipv6-spelling.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 1 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = forwarded => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, {
    headers: { 'x-forwarded-for': forwarded },
  });
  assert.equal((await hit('2001:db8::1')).status, 200);
  assert.equal((await hit('2001:db8:0:0:0:0:0:1')).status, 429);
});

test('a missing or garbage X-Forwarded-For falls back to the socket address', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/fallback.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 2 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = headers => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, { headers });
  assert.equal((await hit({})).status, 200);
  assert.equal((await hit({ 'x-forwarded-for': 'not-an-ip' })).status, 200);
  assert.equal((await hit({ 'x-forwarded-for': '' })).status, 429);
  assert.equal((await hit({ 'x-forwarded-for': '203.0.113.30' })).status, 200);
});

test('a short X-Forwarded-For chain falls back when trusted hops are not all present', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/short-chain.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 1, trustedHops: 2 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = forwarded => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, {
    headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
  });
  assert.equal((await hit('203.0.113.40')).status, 200);
  assert.equal((await hit()).status, 429);
  assert.equal((await hit('198.51.100.9, 203.0.113.41')).status, 200);
});

test('the image rate-limit map evicts the oldest client when it reaches the size cap', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/evict.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    imageRateLimit: { windowMs: 60_000, max: 1, maxEntries: 2 },
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const hit = ip => fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`, {
    headers: { 'x-forwarded-for': ip },
  });
  assert.equal((await hit('203.0.113.50')).status, 200);
  assert.equal((await hit('203.0.113.50')).status, 429);
  assert.equal((await hit('203.0.113.51')).status, 200);
  assert.equal((await hit('203.0.113.52')).status, 200);
  assert.equal((await hit('203.0.113.50')).status, 200);
});

test('the default image rate limit allows five uncached newsroom pages from one address', async t => {
  const original = await jpeg();
  const src = 'https://8.8.8.8/page-burst.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => new Response(original, { headers: { 'content-type': 'image/jpeg' } }),
  });
  const statuses = [];
  for (let i = 0; i < 200; i += 1) {
    const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`);
    statuses.push(response.status);
  }
  assert.equal(statuses.filter(status => status === 429).length, 0, statuses.join(','));
  assert.ok(statuses.every(status => status === 200), statuses.join(','));
});

test('card images are accepted by magic bytes for jpeg png webp gif and avif', async t => {
  const fixtures = {
    jpeg: await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).jpeg().toBuffer(),
    png: await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).png().toBuffer(),
    webp: await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).webp().toBuffer(),
    gif: await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).gif().toBuffer(),
  };
  try {
    fixtures.avif = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).avif().toBuffer();
  } catch {
    fixtures.avif = null;
  }
  const articles = Object.keys(fixtures).filter(kind => fixtures[kind]).map(kind => story(`https://8.8.8.8/${kind}.bin`));
  const base = await withServer(t, {
    articles,
    fetchImpl: async url => {
      const kind = String(url).split('/').pop().replace('.bin', '');
      return new Response(fixtures[kind], { headers: { 'content-type': 'application/octet-stream' } });
    },
  });
  for (const article of articles) {
    const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(article.imageUrl)}&w=296`);
    assert.equal(response.status, 200, article.imageUrl);
    assert.equal(response.headers.get('content-type'), 'image/webp');
  }
});

test('a TIFF body labelled as JPEG is rejected', async t => {
  const tiff = await sharp({ create: { width: 640, height: 400, channels: 3, background: '#224466' } }).tiff().toBuffer();
  const src = 'https://8.8.8.8/disguised.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => new Response(tiff, { headers: { 'content-type': 'image/jpeg' } }),
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
});

test('catalog SVG card images stay rasterized and oversized SVG is rejected', async t => {
  const ok = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="59" height="76"><rect width="59" height="76" fill="#0B73D5"/></svg>');
  const huge = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8000" height="8000"><rect width="8000" height="8000" fill="#0B73D5"/></svg>');
  const base = await withServer(t, {
    articles: [story('https://8.8.8.8/icon.svg'), story('https://8.8.8.8/huge.svg')],
    fetchImpl: async url => new Response(String(url).includes('huge') ? huge : ok, { headers: { 'content-type': 'image/svg+xml' } }),
  });
  const good = await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://8.8.8.8/icon.svg')}&w=296`);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('content-type'), 'image/webp');
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://8.8.8.8/huge.svg')}&w=296`)).status, 404);
});

test('SVG dimension caps still apply when attributes, style, or one edge hide the raster size', async t => {
  const cases = {
    quoted: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 59 76" data-x=">" width="1025" height="1025"><rect width="1025" height="1025" fill="#0B73D5"/></svg>',
    style: '<svg xmlns="http://www.w3.org/2000/svg" width="59" height="76" style="width:1025px;height:1025px"><rect width="1025" height="1025" fill="#0B73D5"/></svg>',
    widthOnly: '<svg xmlns="http://www.w3.org/2000/svg" width="59"><rect width="1025" height="1025" fill="#0B73D5"/></svg>',
  };
  const articles = Object.keys(cases).map((name, index) => story(`https://8.8.8.8/${name}.svg`, `https://8.8.8.8/story-${index}`));
  const base = await withServer(t, {
    articles,
    fetchImpl: async url => new Response(cases[String(url).split('/').pop().replace('.svg', '')], { headers: { 'content-type': 'image/svg+xml' } }),
  });
  for (const name of Object.keys(cases)) {
    assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(`https://8.8.8.8/${name}.svg`)}&w=296`)).status, 404, name);
  }
});

test('an SVG with no width, height, or viewBox is rejected', async t => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1025" height="1025" fill="#0B73D5"/></svg>');
  const src = 'https://8.8.8.8/nodims.svg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => new Response(svg, { headers: { 'content-type': 'image/svg+xml' } }),
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
});

test('publisher images above the catalog pixel cap are rejected', async t => {
  const huge = await jpeg(8192, 5465);
  const src = 'https://8.8.8.8/too-many-pixels.jpg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => new Response(huge, { headers: { 'content-type': 'image/jpeg' } }),
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
});

test('only ports 80 and 443 are fetched for card images', async t => {
  let fetches = 0;
  const src = 'https://8.8.8.8:8443/story.jpg';
  const base = await withServer(t, {
    articles: [story(src), story('http://8.8.8.8:22/story.jpg')],
    fetchImpl: async () => {
      fetches += 1;
      return new Response(await jpeg(), { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('http://8.8.8.8:22/story.jpg')}&w=296`)).status, 404);
  assert.equal(fetches, 0);
});

test('benchmark and documentation address ranges are blocked', async () => {
  for (const target of [
    'https://198.18.0.1/card.jpg',
    'https://198.19.255.255/card.jpg',
    'https://192.0.2.1/card.jpg',
    'https://198.51.100.1/card.jpg',
    'https://203.0.113.1/card.jpg',
    'https://[2001:db8::1]/card.jpg',
  ]) {
    assert.equal(await blockedTarget(target), true, target);
  }
  assert.equal(await blockedTarget('https://8.8.8.8/card.jpg'), false);
  assert.equal(await blockedTarget('https://[2001:4860:4860::8888]/card.jpg'), false);
});

test('a trailing-dot host stays on the address already validated', async t => {
  const original = dns.lookup.bind(dns);
  const originalPromises = dnsPromises.lookup.bind(dnsPromises);
  const seen = [];
  dns.lookup = (host, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    seen.push(host);
    if (host === 'rebind.test' || host === 'rebind.test.') {
      if (options && typeof options === 'object' && options.all) return callback(null, [{ address: '1.1.1.1', family: 4 }]);
      return callback(null, '1.1.1.1', 4);
    }
    return original(host, options, callback);
  };
  dnsPromises.lookup = async (host, options) => {
    seen.push(host);
    if (host === 'rebind.test' || host === 'rebind.test.') {
      if (options && typeof options === 'object' && options.all) return [{ address: '8.8.8.8', family: 4 }];
      return { address: '8.8.8.8', family: 4 };
    }
    return originalPromises(host, options);
  };
  syncBuiltinESMExports();
  t.after(() => {
    dns.lookup = original;
    dnsPromises.lookup = originalPromises;
    syncBuiltinESMExports();
  });
  await withPinnedDns(async () => {
    assert.equal(await blockedTarget('http://rebind.test./story'), false);
    try {
      const response = await pinnedFetch('http://rebind.test./story', {
        redirect: 'manual',
        signal: AbortSignal.timeout(2500),
      });
      const server = response.headers.get('server');
      await response.body?.cancel();
      assert.notEqual(server, 'cloudflare', `connected to the second lookup: ${response.status} ${server}`);
      assert.fail(`expected the validated address 8.8.8.8 to be unreachable, got ${response.status}`);
    } catch (error) {
      if (error?.code === 'ERR_ASSERTION') throw error;
      const detail = String(error.cause?.code || error.code || error.name || error.message);
      assert.match(detail, /TimeoutError|ABORT_ERR|UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|AbortError|^23$/);
    }
  });
  assert.deepEqual(seen, ['rebind.test']);
});

test('a later public DNS answer cannot replace the address already validated', async t => {
  const restore = patchLookup('rebind.test', ['8.8.8.8', '1.1.1.1']);
  t.after(restore);
  await withPinnedDns(async () => {
    assert.equal(await blockedTarget('http://rebind.test/story'), false);
    try {
      const response = await pinnedFetch('http://rebind.test/story', {
        redirect: 'manual',
        signal: AbortSignal.timeout(2500),
      });
      const server = response.headers.get('server');
      await response.body?.cancel();
      assert.notEqual(server, 'cloudflare', `connected to the second lookup: ${response.status} ${server}`);
      assert.fail(`expected the validated address 8.8.8.8 to be unreachable, got ${response.status}`);
    } catch (error) {
      if (error?.code === 'ERR_ASSERTION') throw error;
      const detail = String(error.cause?.code || error.code || error.name || error.message);
      assert.match(detail, /TimeoutError|ABORT_ERR|UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|AbortError|^23$/);
    }
  });
});

test('SVG dimensions with CSS units above the edge cap are rejected', async t => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="90in" height="90in"><rect width="100%" height="100%" fill="#0B73D5"/></svg>';
  const src = 'https://8.8.8.8/units.svg';
  const base = await withServer(t, {
    articles: [story(src)],
    fetchImpl: async () => new Response(svg, { headers: { 'content-type': 'image/svg+xml' } }),
  });
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`)).status, 404);
});

test('DNS answers in IPv6 mapped, link-local, NAT64, and 6to4 private forms are blocked', async t => {
  const originalPromises = dnsPromises.lookup.bind(dnsPromises);
  const answers = [
    '::ffff:7f00:1',
    'fe90::1',
    'febf::1',
    '64:ff9b::7f00:1',
    '64:ff9b::a9fe:a9fe',
    '2002:7f00:1::',
    '2002:a9fe:a9fe::',
  ];
  t.after(() => {
    dnsPromises.lookup = originalPromises;
    syncBuiltinESMExports();
  });
  for (const address of answers) {
    dnsPromises.lookup = async () => [{ address, family: 6 }];
    syncBuiltinESMExports();
    assert.equal(await blockedTarget('https://rebind.test/card.jpg'), true, address);
  }
  dnsPromises.lookup = async () => [{ address: '2001:4860:4860::8888', family: 6 }];
  syncBuiltinESMExports();
  assert.equal(await blockedTarget('https://rebind.test/card.jpg'), false);
});
