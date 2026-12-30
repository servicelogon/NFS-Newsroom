// /newsroom HTML must include story headlines without executing JavaScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.js';

const story = {
  id: 'ssr-1',
  title: 'Crawlable identity headline',
  url: 'https://example.com/crawlable-identity',
  source: 'Fixture Wire',
  publishedAt: '2026-12-29T16:00:00.000Z',
  summary: 'A publisher excerpt for the lead card.',
  category: 'identity',
  sectors: ['government'],
};

async function withServer(t, service) {
  const server = createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('GET /newsroom HTML contains story headlines and publisher links', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [story],
      sources: [{ name: 'Fixture Wire', status: 'ok', lastSuccessAt: story.publishedAt }],
      frontPageIds: [story.id],
      updatedAt: story.publishedAt,
      checkedAt: story.publishedAt,
    }),
  });
  const response = await fetch(base + '/newsroom');
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Crawlable identity headline/);
  assert.match(html, /href="https:\/\/example.com\/crawlable-identity"/);
  assert.match(html, /Fixture Wire/);
  assert.doesNotMatch(html, /Enable JavaScript to browse live news/);
  assert.doesNotMatch(html, /skeleton-story/);
});

test('GET /newsroom escapes headline markup and drops unsafe story URLs', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [
        { ...story, id: 'xss', title: '<script>alert(1)</script>', url: 'https://example.com/safe' },
        { ...story, id: 'bad-url', title: 'Dropped unsafe link', url: 'javascript:alert(1)' },
      ],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /Dropped unsafe link/);
  assert.doesNotMatch(html, /javascript:alert/);
});

test('GET /newsroom stays 200 and shows the empty state when news loading fails', async t => {
  const base = await withServer(t, { getNews: async () => { throw new Error('offline'); } });
  const response = await fetch(base + '/newsroom');
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /The briefing could not be loaded/);
  assert.doesNotMatch(html, /<h2><a href=/);
});

test('GET /newsroom applies the shareable topic filter in the first HTML', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [
        story,
        { ...story, id: 'cloud-1', title: 'Cloud only headline', url: 'https://example.com/cloud', category: 'cloud' },
      ],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom?topic=identity')).text();
  assert.match(html, /Crawlable identity headline/);
  assert.doesNotMatch(html, /Cloud only headline/);
});
