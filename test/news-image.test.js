import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createAppServer } from '../server.js';

const SOURCE = 'https://cdn.example.com/story.jpg';

async function jpeg(width, height) {
  return sharp({ create: { width, height, channels: 3, background: '#335577' } }).jpeg({ quality: 90 }).toBuffer();
}

async function withServer(t, { articles, fetchImpl }) {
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
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function story(imageUrl) {
  return {
    id: 'a'.repeat(24),
    title: 'Fixture story',
    url: 'https://example.com/story',
    source: 'Fixture',
    publishedAt: '2026-12-29T00:00:00.000Z',
    summary: 'Summary',
    category: 'cloud',
    topicScore: 1,
    imageUrl,
  };
}

test('news card images are served as smaller same-origin WebP with cache headers and dimensions', async t => {
  const original = await jpeg(1600, 1067);
  const base = await withServer(t, {
    articles: [story(SOURCE)],
    fetchImpl: async url => {
      assert.equal(String(url), SOURCE);
      return new Response(original, { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(SOURCE)}&w=296`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.match(response.headers.get('cache-control'), /public/);
  assert.match(response.headers.get('cache-control'), /max-age=/);
  const body = Buffer.from(await response.arrayBuffer());
  assert.ok(body.length < original.length, 'resized card image is smaller than the publisher file');
  const meta = await sharp(body).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 296);
  assert.equal(meta.height, 197);
});

test('news card image proxy rejects unknown URLs, private targets, redirects to private IPs, oversized bodies, and non-images', async t => {
  const original = await jpeg(800, 533);
  const seen = [];
  const base = await withServer(t, {
    articles: [
      story(SOURCE),
      story('http://127.0.0.1/secret.jpg'),
      story('https://cdn.example.com/redirect.jpg'),
      story('https://cdn.example.com/huge.jpg'),
      story('https://cdn.example.com/page.html'),
    ],
    fetchImpl: async (url, options) => {
      const href = String(url);
      seen.push(href);
      assert.equal(options.redirect, 'manual');
      if (href.includes('127.0.0.1')) throw new Error('private fetch');
      if (href.endsWith('/redirect.jpg')) {
        return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/secret.jpg' } });
      }
      if (href.endsWith('/huge.jpg')) {
        return new Response(Buffer.alloc(5_000_001), { headers: { 'content-type': 'image/jpeg', 'content-length': '5000001' } });
      }
      if (href.endsWith('/page.html')) {
        return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
      }
      return new Response(original, { headers: { 'content-type': 'image/jpeg' } });
    },
  });

  assert.equal((await fetch(`${base}/api/news-image`)).status, 400);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent(SOURCE)}&w=12`)).status, 400);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://cdn.example.com/other.jpg')}&w=296`)).status, 404);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('http://127.0.0.1/secret.jpg')}&w=296`)).status, 404);
  assert.equal(seen.some(href => href.includes('127.0.0.1')), false);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://cdn.example.com/redirect.jpg')}&w=296`)).status, 404);
  assert.equal(seen.some(href => href.includes('127.0.0.1')), false);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://cdn.example.com/huge.jpg')}&w=296`)).status, 404);
  assert.equal((await fetch(`${base}/api/news-image?src=${encodeURIComponent('https://cdn.example.com/page.html')}&w=296`)).status, 404);
});

async function assertCardWebp(base, src) {
  const response = await fetch(`${base}/api/news-image?src=${encodeURIComponent(src)}&w=296`);
  assert.equal(response.status, 200, src);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 296);
  assert.equal(meta.height, 197);
}

test('catalog SVG card images are rasterized to WebP', async t => {
  const svgUrl = 'https://cdn.example.com/icon.svg';
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#0B73D5"/></svg>');
  const base = await withServer(t, {
    articles: [story(svgUrl)],
    fetchImpl: async url => {
      assert.equal(String(url), svgUrl);
      return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
    },
  });
  await assertCardWebp(base, svgUrl);
});

test('publisher images above 40 million pixels still become card WebP', async t => {
  const hugeUrl = 'https://cdn.example.com/huge-pixels.jpg';
  const huge = await jpeg(8192, 5464);
  const base = await withServer(t, {
    articles: [story(hugeUrl)],
    fetchImpl: async url => {
      assert.equal(String(url), hugeUrl);
      return new Response(huge, { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  await assertCardWebp(base, hugeUrl);
});

test('cached news card images are reused without a second publisher fetch', async t => {
  const original = await jpeg(900, 600);
  let fetches = 0;
  const base = await withServer(t, {
    articles: [story(SOURCE)],
    fetchImpl: async () => {
      fetches++;
      return new Response(original, { headers: { 'content-type': 'image/jpeg' } });
    },
  });
  const url = `${base}/api/news-image?src=${encodeURIComponent(SOURCE)}&w=296`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url)).status, 200);
  assert.equal(fetches, 1);
});
