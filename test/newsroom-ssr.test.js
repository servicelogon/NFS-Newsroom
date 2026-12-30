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
  assert.match(html, /<h2 id="section-title">Identity security<\/h2>/);
  assert.match(html, /id="description">Access, authentication, tokens, and account compromise\./);
  assert.match(html, /Showing Identity, 1 article/);
  assert.doesNotMatch(html, /id="clear-filters"[^>]*\shidden/);
});

test('GET /newsroom puts the shareable query in the first HTML', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [
        story,
        { ...story, id: 'rare-1', title: 'Rare searchable token', url: 'https://example.com/rare', category: 'vulnerabilities' },
      ],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom?q=Rare')).text();
  assert.match(html, /Rare searchable token/);
  assert.doesNotMatch(html, /Crawlable identity headline/);
  assert.match(html, /id="newsroom-query"[^>]*value="Rare"/);
  assert.match(html, /Showing matches for “Rare”, 1 article/);
});

test('GET /newsroom keeps $& and $$ in a headline', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{
        ...story,
        title: 'Price $& and $$ hold',
        summary: 'Lead copy with $& and $$',
      }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.match(html, /Price \$&amp; and \$\$ hold/);
  assert.match(html, /Lead copy with \$&amp; and \$\$/);
  assert.equal((html.match(/id="feed"/g) || []).length, 1);
  assert.doesNotMatch(html, /skeleton-story/);
});

test('GET /newsroom cards use same-origin news image URLs', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{ ...story, imageUrl: 'https://cdn.example/lead.jpg' }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.match(html, /src="\/api\/news-image\?src=https%3A%2F%2Fcdn\.example%2Flead\.jpg&amp;w=960"/);
  assert.match(html, /width="960"/);
  assert.match(html, /height="640"/);
  assert.doesNotMatch(html, /src="https:\/\/cdn\.example\/lead\.jpg"/);
});

test('GET /newsroom cards use topic data attributes and no inline styles', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [story],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  const card = html.match(/<article class="story[^"]*"[^>]*>/);
  assert.ok(card, 'server-rendered story card');
  assert.doesNotMatch(card[0], /\sstyle=/);
  assert.match(card[0], /data-topic="identity"/);
  assert.doesNotMatch(html, /<article class="story[^"]*"[^>]*\sstyle=/);
});

test('GET /newsroom keeps dollar signs and asset paths in story titles', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{
        ...story,
        title: 'Avoid $& in /assets/site.js notes',
        summary: 'Lead copy with $& and /assets/site.js',
      }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.match(html, /Avoid \$&amp; in \/assets\/site\.js notes/);
  assert.match(html, /Lead copy with \$&amp; and \/assets\/site\.js/);
  assert.equal((html.match(/id="feed"/g) || []).length, 1);
  assert.doesNotMatch(html, /skeleton-story/);
  assert.match(html, /src="\/assets\/newsroom\.js\?v=[a-f0-9]{12}"/);
});

test('GET /newsroom keeps a dollar sign in the shareable query field', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{ ...story, title: 'Price $& hold', url: 'https://example.com/price' }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom?q=' + encodeURIComponent('$&'))).text();
  assert.match(html, /Price \$&amp; hold/);
  assert.match(html, /id="newsroom-query"[^>]*value="\$&amp;"/);
  assert.equal((html.match(/id="feed"/g) || []).length, 1);
});

test('GET /newsroom counts only the cards that survive an unsafe URL drop', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [
        story,
        { ...story, id: 'bad-mixed', title: 'Dropped mixed unsafe', url: 'javascript:alert(1)' },
      ],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom?topic=identity')).text();
  assert.match(html, /Crawlable identity headline/);
  assert.doesNotMatch(html, /Dropped mixed unsafe/);
  assert.match(html, /Showing Identity, 1 article/);
  assert.doesNotMatch(html, /Showing Identity, 2 articles/);
});

test('GET /newsroom shows the empty state when every story URL is unsafe', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{ ...story, id: 'bad-only', title: 'Dropped unsafe link', url: 'javascript:alert(1)' }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.doesNotMatch(html, /Dropped unsafe link/);
  assert.doesNotMatch(html, /<h2><a href=/);
  assert.match(html, /<div class="empty" id="empty">/);
  assert.doesNotMatch(html, /<div class="empty" id="empty" hidden>/);
  assert.match(html, /No articles to show/);
});

test('GET /newsroom leaves publisher URLs that contain /assets/ paths unchanged', async t => {
  const base = await withServer(t, {
    getNews: async () => ({
      articles: [{
        ...story,
        title: 'Publisher path includes /assets/site.js',
        url: 'https://news.example/assets/site.js',
        imageUrl: 'https://cdn.example/assets/newsroom.css',
      }],
      sources: [{ name: 'Fixture Wire', status: 'ok' }],
    }),
  });
  const html = await (await fetch(base + '/newsroom')).text();
  assert.match(html, /href="https:\/\/news\.example\/assets\/site\.js"/);
  assert.match(html, /src="\/api\/news-image\?src=https%3A%2F%2Fcdn\.example%2Fassets%2Fnewsroom\.css&amp;w=960"/);
  assert.doesNotMatch(html, /https:\/\/news\.example\/assets\/site\.js\?v=/);
  assert.doesNotMatch(html, /cdn\.example\/assets\/newsroom\.css\?v=/);
  assert.match(html, /src="\/assets\/newsroom\.js\?v=[a-f0-9]{12}"/);
});
