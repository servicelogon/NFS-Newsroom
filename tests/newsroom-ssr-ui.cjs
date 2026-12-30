const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');

(async () => {
  const { createAppServer } = await import('../server.js');
  const story = {
    id: 'ssr-keep', title: 'SSR headline stays after API failure', url: 'https://example.com/ssr-keep',
    source: 'Fixture Wire', publishedAt: new Date().toISOString(), summary: 'Excerpt',
    category: 'identity', sectors: ['government'],
  };
  let calls = 0;
  const server = createAppServer({ service: { getNews: async () => {
    calls += 1;
    if (calls === 1) {
      return {
        articles: [story], frontPageIds: [story.id], updatedAt: story.publishedAt, checkedAt: story.publishedAt,
        sources: [{ name: 'Fixture Wire', status: 'ok', lastSuccessAt: story.publishedAt }],
      };
    }
    throw new Error('Service offline');
  } } });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const apiFailed = page.waitForResponse(response => response.url().includes('/api/news') && !response.ok());
    await page.goto(base + '/newsroom');
    await expect(page.locator('#feed h2')).toHaveText('SSR headline stays after API failure');
    const feedHtml = await page.locator('#feed').innerHTML();
    await apiFailed;
    await expect(page.locator('#feed h2')).toHaveText('SSR headline stays after API failure');
    assert.equal(await page.locator('#feed').innerHTML(), feedHtml);
    await expect(page.locator('#empty')).toBeHidden();
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#briefing-status')).toHaveText('Showing all coverage.');
    await expect(page.locator('#coverage-pulse')).toBeVisible();
    await expect(page.locator('#coverage-pulse-lead')).not.toHaveText('No stories published in the last 24 hours.');
    console.log('SSR headlines stay visible when the first /api/news request fails.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

(async () => {
  const { chromium, expect } = require('@playwright/test');
  const { createAppServer } = await import('../server.js');
  const story = {
    id: 'ssr-net', title: 'SSR headline stays after network error', url: 'https://example.com/ssr-net',
    source: 'Fixture Wire', publishedAt: new Date().toISOString(), summary: 'Excerpt',
    category: 'identity', sectors: ['government'],
  };
  const server = createAppServer({ service: { getNews: async () => ({
    articles: [story], frontPageIds: [story.id], updatedAt: story.publishedAt, checkedAt: story.publishedAt,
    sources: [{ name: 'Fixture Wire', status: 'ok', lastSuccessAt: story.publishedAt }],
  }) } });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.route('**/api/news**', route => route.abort('failed'));
    await page.goto(base + '/newsroom');
    await expect(page.locator('#feed h2')).toHaveText('SSR headline stays after network error');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .skeleton-story')).toHaveCount(0);
    await expect(page.locator('#empty')).toBeHidden();
    const feedHtml = await page.locator('#feed').innerHTML();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#feed').innerHTML(), feedHtml);
    await expect(page.locator('#feed h2')).toHaveText('SSR headline stays after network error');
    console.log('SSR headlines stay visible when the first /api/news request hits a network error.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

(async () => {
  const { chromium, expect } = require('@playwright/test');
  const { createAppServer } = await import('../server.js');
  const story = {
    id: 'ssr-csp', title: 'Identity card keeps its topic color', url: 'https://example.com/ssr-csp',
    source: 'Fixture Wire', publishedAt: new Date().toISOString(), summary: 'Excerpt',
    category: 'identity', sectors: ['government'],
  };
  const server = createAppServer({ service: { getNews: async () => ({
    articles: [story], frontPageIds: [story.id], updatedAt: story.publishedAt, checkedAt: story.publishedAt,
    sources: [{ name: 'Fixture Wire', status: 'ok', lastSuccessAt: story.publishedAt }],
  }) } });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 1440, height: 1000 } });
    await page.route('**/newsroom', async route => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      headers['content-security-policy'] = String(headers['content-security-policy'] || '').replace("style-src 'self' 'unsafe-inline'", "style-src 'self'");
      await route.fulfill({ response, headers, body: await response.body() });
    });
    await page.goto(base + '/newsroom');
    const card = page.locator('#feed > .story').first();
    await expect(card).toBeVisible();
    assert.equal(await card.getAttribute('style'), null);
    assert.equal(await card.getAttribute('data-topic'), 'identity');
    assert.equal(await card.evaluate(el => getComputedStyle(el).getPropertyValue('--topic-color').trim().toLowerCase()), '#a855f7');
    console.log('Newsroom cards keep topic colors under style-src self.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

(async () => {
  const { chromium, expect } = require('@playwright/test');
  const { createAppServer, selectFrontPage } = await import('../server.js');
  const now = Date.now();
  const articles = Array.from({ length: 12 }, (_, i) => ({
    id: String(i),
    title: i % 2 ? `Identity headline ${i}` : `Cloud headline ${i}`,
    url: `https://example.com/${i}`,
    source: 'Fixture Wire',
    publishedAt: new Date(now - i * 3600000).toISOString(),
    summary: 'Excerpt',
    category: i % 2 ? 'identity' : 'cloud',
    sectors: ['cross-sector'],
  }));
  const snapshot = {
    articles, frontPageIds: selectFrontPage(articles),
    updatedAt: new Date(now).toISOString(), checkedAt: new Date(now).toISOString(),
    sources: [{ name: 'Fixture Wire', status: 'ok', lastSuccessAt: new Date(now).toISOString() }],
  };
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const server = createAppServer({ service: { getNews: async () => {
    calls += 1;
    if (calls > 1) await gate;
    return snapshot;
  } } });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(base + '/newsroom');
    await expect(page.locator('#feed > .story:not(.skeleton-story)')).toHaveCount(12);
    await page.locator('.coverage-pulse-chip[data-topic="identity"]').click();
    await expect(page.locator('#section-title')).toHaveText('Identity security');
    await expect(page.locator('#feed h2', { hasText: 'Cloud headline' })).toHaveCount(0);
    release();
    await expect(page.locator('#feed h2', { hasText: 'Identity headline' })).toHaveCount(6);
    await expect(page.locator('#feed h2', { hasText: 'Cloud headline' })).toHaveCount(0);
    console.log('A filter click during the first /api/news drops the unfiltered SSR cards.');
  } finally {
    release?.();
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
