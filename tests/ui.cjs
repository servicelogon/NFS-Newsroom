// Browser contracts against the real page shell and paginated HTTP routes.
const { chromium, devices, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
(async () => {
  const { createAppServer, selectFrontPage } = await import('../server.js');
  const sharp = (await import('sharp')).default;
  const publisherJpeg = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#172638' } }).jpeg().toBuffer();
  const publisherFetch = async () => new Response(publisherJpeg, { headers: { 'content-type': 'image/jpeg' } });
  const now = Date.now();
  const articles = Array.from({ length: 105 }, (_, i) => ({
    id: String(i), title: i === 104 ? 'Rare searchable token report' : `Fixture ${i} ${i % 2 ? 'identity' : 'cloud'} headline`,
    url: `https://example.com/${i}`, source: `Publisher ${i % 4}`, publishedAt: new Date(now - i * 3600000).toISOString(),
    summary: 'A cloud and identity security excerpt.', category: i === 104 ? 'vulnerabilities' : i % 2 ? 'identity' : 'cloud', topicScore: 0.8,
    sectors: i === 104 ? ['critical-infra'] : ['cross-sector'],
  }));
  articles[2] = { ...articles[2], title: 'Fixture Entra update', source: 'Microsoft Entra Blog', category: 'identity', sectors: ['government'] };
  articles[3] = { ...articles[3], title: 'MC123456 — Fixture admin center update', source: 'MS Message Center', category: 'microsoft', sectors: ['cross-sector'] };
  articles[4] = { ...articles[4], title: 'CVE-2026-1234 advisory', source: 'Microsoft Entra Blog', category: 'vulnerabilities', sectors: ['cross-sector'] };
  articles[6] = { ...articles[6], title: 'Fixture Copilot identity token theft', category: 'ai', sectors: ['cross-sector'] };
  articles[7] = { ...articles[7], title: 'Regional hospital network ransomware incident', category: 'incidents', sectors: ['healthcare'] };
  articles[8] = { ...articles[8], title: 'Credit union payment processor breach', category: 'incidents', sectors: ['finance'] };
  articles[9] = { ...articles[9], title: 'National retail chain customer data leak', category: 'incidents', sectors: ['private'] };
  articles[0].imageUrl = 'https://8.8.8.8/advisory.jpg';
  articles[1].imageUrl = 'https://8.8.8.8/advisory.jpg';
  articles[0].stale = true;
  let snapshot = {
    articles, frontPageIds: selectFrontPage(articles), updatedAt: new Date(now).toISOString(), checkedAt: new Date(now).toISOString(),
    sources: [
      { name: 'Publisher 0', status: 'stale', lastSuccessAt: new Date(now - 3600000).toISOString(), error: 'HTTP 503' },
      { name: 'Microsoft Entra Blog', status: 'ok', lastSuccessAt: new Date(now).toISOString() },
      { name: 'Offline Wire', status: 'error', error: '<script>never markup</script>' },
    ],
  };
  let offline = false, release;
  let gate = new Promise(resolve => { release = resolve; });
  const server = createAppServer({ service: { getNews: async () => {
    if (offline) throw new Error('Service offline');
    return snapshot;
  } }, fetchImpl: publisherFetch });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.__cspViolations.push({
          directive: event.violatedDirective,
          blocked: event.blockedURI,
          sample: event.sample || '',
        });
      });
    });
    await page.route(url => url.pathname === '/api/news', async route => {
      if (gate) await gate;
      await route.continue();
    });
    await page.goto(base + '/newsroom');
    await expect(page.locator('#feed > .story:not(.skeleton-story)')).toHaveCount(40);
    await expect(page.locator('#feed .skeleton-story')).toHaveCount(0);
    await expect(page.locator('#coverage-pulse')).toHaveAttribute('data-loading', 'true');
    await expect(page.locator('#empty')).toBeHidden();
    release(); gate = null;
    await expect(page.locator('#feed .skeleton-story')).toHaveCount(0);
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sector-filter-strip [data-sector="all"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Front page' })).toHaveCount(0);
    const cardImage = page.locator('.story-media img').first();
    assert.equal(await cardImage.getAttribute('alt'), await cardImage.evaluate(img => img.closest('article').querySelector('h2').textContent));
    assert.notEqual(await cardImage.getAttribute('alt'), '');
    assert.match(await cardImage.evaluate(img => getComputedStyle(img).filter), /grayscale/);
    const zoned = await browser.newPage({ timezoneId: 'America/Los_Angeles', viewport: { width: 1440, height: 1000 } });
    await zoned.goto(base + '/newsroom');
    await expect(zoned.locator('#feed .story time').first()).toBeVisible();
    assert.equal(await zoned.locator('#feed .story time').first().evaluate(time => time.textContent === new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(time.dateTime))), true);
    await zoned.close();
    await expect(page.locator('#refresh-news, #feed-status, #source-health, [data-empty-retry]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /refresh|retry|try again/i })).toHaveCount(0);
    await expect(page.locator('#news-error')).toBeHidden();
    await expect(page.locator('#feed .stale-badge').first()).toHaveText('Cached story');
    await expect(page.locator('#coverage-pulse [data-topic]')).toHaveCount(8);
    await expect(page.locator('#sector-filter-strip [data-sector]')).toHaveCount(7);
    await expect(page.locator('#topic-select')).toHaveCount(0);
    await expect(page.locator('#coverage-pulse summary, .pulse-icon, .coverage-pulse-panel')).toHaveCount(0);
    await expect(page.locator('#mobile-filter-bar')).toBeHidden();
    await expect(page.locator('#coverage-pulse-strip')).toBeVisible();
    await expect(page.locator('#sector-filter-strip')).toBeVisible();
    await expect(page.locator('#clear-filters')).toBeHidden();
    await expect(page.locator('#newsroom-query')).toBeVisible();

    const pulseBand = await page.evaluate(() => {
      const lead = document.querySelector('#coverage-pulse-lead').getBoundingClientRect();
      const strip = document.querySelector('#coverage-pulse-strip').getBoundingClientRect();
      const sectorStrip = document.querySelector('#sector-filter-strip').getBoundingClientRect();
      const globe = document.querySelector('.newsroom-globe').getBoundingClientRect();
      const pills = [...document.querySelectorAll('#coverage-pulse-strip .filter-pill, #sector-filter-strip .filter-pill')].map(pill => {
        const rect = pill.getBoundingClientRect();
        const style = getComputedStyle(pill);
        return { radius: style.borderRadius, height: rect.height, width: rect.width };
      });
      return {
        leadLeft: lead.left, leadTop: lead.top, stripLeft: strip.left, stripRight: strip.right,
        sectorLeft: sectorStrip.left, sectorBottom: sectorStrip.bottom,
        globeLeft: globe.left, globeRight: globe.right, globeWidth: globe.width,
        bandRight: document.querySelector('.coverage-pulse-band').getBoundingClientRect().right,
        pills,
      };
    });
    assert.ok(Math.abs(pulseBand.stripLeft - pulseBand.leadLeft) < 2, 'category pills align with the coverage lead');
    assert.ok(Math.abs(pulseBand.sectorLeft - pulseBand.leadLeft) < 2, 'sector pills align with the coverage lead');
    assert.ok(pulseBand.globeLeft >= pulseBand.stripRight - 1, 'the globe sits to the right of the filter pills');
    assert.ok(pulseBand.globeWidth >= 140, 'the globe keeps its desktop size');
    assert.ok(pulseBand.bandRight - pulseBand.globeRight < 2, 'the globe is right-aligned');
    assert.equal(await page.evaluate(() => {
      const band = document.querySelector('.coverage-pulse-band');
      return band.lastElementChild?.classList.contains('newsroom-globe-home');
    }), true, 'desktop keeps the globe after the filters in DOM and tab order');
    assert.ok(pulseBand.pills.every(p => p.radius === '999px' && p.height >= 44), 'every category and sector button is a >=44px rounded pill');
    await expect(page.locator('#coverage-pulse [data-topic="vulnerabilities"]')).toBeVisible();
    await expect(page.locator('.coverage-pulse-note')).toHaveText('Select a category or sector to filter. Category numbers show 24-hour volume; Microsoft coverage overlaps other topics.');
    await expect(page.locator('#coverage-pulse-strip')).toHaveAttribute('aria-label', 'Topic filters');
    await expect(page.locator('#sector-filter-strip')).toHaveAttribute('aria-label', 'Sector filters');
    assert.equal(await page.locator('.newsroom-toolbar').evaluate(el => getComputedStyle(el).borderTopWidth), '1px');

    const pulseStyle = await page.evaluate(() => {
      const dots = {};
      for (const chip of document.querySelectorAll('#coverage-pulse-strip [data-topic]')) {
        dots[chip.dataset.topic] = {
          hex: getComputedStyle(chip).getPropertyValue('--topic-color').trim().toLowerCase(),
          dotBg: getComputedStyle(chip.querySelector('.filter-pill-dot')).backgroundColor,
        };
      }
      return dots;
    });
    const expectedPulseColors = {
      cloud: '#3b82f6',
      identity: '#a855f7',
      ai: '#06b6d4',
      vulnerabilities: '#ef4444',
      incidents: '#f97316',
      malware: '#ec4899',
      operations: '#10b981',
      microsoft: '#6366f1',
    };
    for (const [id, hex] of Object.entries(expectedPulseColors)) {
      assert.equal(pulseStyle[id]?.hex, hex, `${id} keeps the feed tag palette`);
      assert.notEqual(pulseStyle[id]?.dotBg, 'rgba(0, 0, 0, 0)', `${id} renders a visible topic dot`);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#coverage-pulse-strip')).toBeVisible();
    await expect(page.locator('#coverage-pulse [data-topic]')).toHaveCount(8);

    // Combined topic + sector filtering, toggle-off preservation, URL persistence, and empty-state reset.
    await page.locator('#sector-filter-strip [data-sector="healthcare"]').click();
    await expect(page.locator('#sector-filter-strip [data-sector="healthcare"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#section-title')).toHaveText('Healthcare');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .story h2')).toHaveText('Regional hospital network ransomware incident');
    await expect(page.locator('#feed .story-sector')).toHaveText('Healthcare');
    assert.equal(new URL(page.url()).search, '?sector=healthcare');

    await page.locator('#coverage-pulse [data-topic="incidents"]').click();
    await expect(page.locator('#section-title')).toHaveText('Incidents · Healthcare');
    await expect(page.locator('#briefing-status')).toHaveText('Showing Incidents in Healthcare, 1 article.');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    assert.equal(new URL(page.url()).search, '?topic=incidents&sector=healthcare');
    // Topic-scoped sectorCounts update for Incidents (3 incidents total: healthcare, finance, private).
    await expect(page.locator('#sector-filter-strip [data-sector="all"] .filter-pill-count')).toHaveText('3');
    await expect(page.locator('#sector-filter-strip [data-sector="finance"] .filter-pill-count')).toHaveText('1');
    await expect(page.locator('#sector-filter-strip [data-sector="government"] .filter-pill-count')).toHaveText('0');

    // Clicking a 0-count combination triggers the combined empty state and reset clears both filters.
    await page.locator('#sector-filter-strip [data-sector="government"]').click();
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#empty [data-empty-copy]')).toContainText('topic or sector');
    await page.locator('#reset').click();
    await expect(page.locator('#section-title')).toHaveText('Latest coverage');
    await expect(page.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sector-filter-strip [data-sector="all"]')).toHaveAttribute('aria-pressed', 'true');
    assert.equal(new URL(page.url()).search, '');

    // Toggling off an active topic preserves the active sector; toggling off sector preserves topic.
    await page.locator('#coverage-pulse [data-topic="incidents"]').click();
    await page.locator('#sector-filter-strip [data-sector="finance"]').click();
    await expect(page.locator('#section-title')).toHaveText('Incidents · Finance');
    await page.locator('#coverage-pulse [data-topic="incidents"]').click();
    await expect(page.locator('#section-title')).toHaveText('Finance');
    await expect(page.locator('#sector-filter-strip [data-sector="finance"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#sector-filter-strip [data-sector="finance"]').click();
    await expect(page.locator('#section-title')).toHaveText('Latest coverage');
    await expect(page.locator('#feed > .story')).toHaveCount(40);

    // Direct URL load with combined topic + sector.
    await page.goto(base + '/newsroom?topic=incidents&sector=private');
    await expect(page.locator('#section-title')).toHaveText('Incidents · Private sector');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .story h2')).toHaveText('National retail chain customer data leak');
    await page.locator('#sector-filter-strip [data-sector="all"]').click();
    await page.locator('#pulse-all-coverage').click();
    await expect(page.locator('#feed > .story')).toHaveCount(40);

    // N2: Inline keyword filter + URL round-trip + contextual Clear filters pill.
    await page.locator('#newsroom-query').fill('Rare searchable token');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .story h2')).toHaveText('Rare searchable token report');
    await expect(page.locator('#clear-filters')).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Rare searchable token');
    await page.locator('#coverage-pulse [data-topic="vulnerabilities"]').click();
    await page.locator('#sector-filter-strip [data-sector="critical-infra"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    assert.equal(new URL(page.url()).search, '?topic=vulnerabilities&sector=critical-infra&q=Rare+searchable+token');
    await page.reload();
    await expect(page.locator('#newsroom-query')).toHaveValue('Rare searchable token');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#clear-filters')).toBeVisible();
    await page.locator('#clear-filters').click();
    await expect(page.locator('#newsroom-query')).toHaveValue('');
    await expect(page.locator('#clear-filters')).toBeHidden();
    await expect(page.locator('#section-title')).toHaveText('Latest coverage');
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    assert.equal(new URL(page.url()).search, '');

    // N3: Story card metadata chips act as interactive filter shortcuts without altering UTC timestamps.
    const healthcareCard = page.locator('#feed .story', { hasText: 'Regional hospital network ransomware incident' });
    await expect(healthcareCard.locator('button.story-sector[data-filter-sector="healthcare"]')).toHaveAttribute('aria-label', 'Filter by Healthcare');
    await expect(healthcareCard.locator('button.topic[data-filter-topic="incidents"]')).toHaveAttribute('aria-label', 'Filter by Incidents');
    await healthcareCard.locator('button.story-sector[data-filter-sector="healthcare"]').click();
    await expect(page.locator('#section-title')).toHaveText('Healthcare');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    assert.equal(new URL(page.url()).search, '?sector=healthcare');
    await page.locator('#feed button.topic[data-filter-topic="incidents"]').first().click();
    await expect(page.locator('#section-title')).toHaveText('Incidents · Healthcare');
    assert.equal(new URL(page.url()).search, '?topic=incidents&sector=healthcare');
    await page.locator('#clear-filters').click();
    await expect(page.locator('#feed > .story')).toHaveCount(40);

    // N4: Quiet Source Directory drawer in .feed-note with XSS-safe rendering and UTC timestamps.
    await expect(page.locator('#source-directory')).toBeVisible();
    assert.equal(await page.locator('#source-directory').evaluate(el => el.open), false);
    await expect(page.locator('#source-directory-summary')).toHaveText('3 sources · 1 reporting');
    await page.locator('#source-directory-summary').click();
    assert.equal(await page.locator('#source-directory').evaluate(el => el.open), true);
    await expect(page.locator('#source-directory-list .source-directory-item')).toHaveCount(3);
    await expect(page.locator('#source-directory-list')).toContainText('Microsoft Entra Blog');
    await expect(page.locator('#source-directory-list')).toContainText('Offline Wire');
    await expect(page.locator('#source-directory-list')).toContainText('<script>never markup</script>');
    await expect(page.locator('#source-directory-list script')).toHaveCount(0);
    await page.locator('#source-directory-summary').click();
    assert.equal(await page.locator('#source-directory').evaluate(el => el.open), false);

    // A single DOM ordering is preserved at every breakpoint.
    const desktopOrder = await page.locator('#feed > .story').evaluateAll(nodes => nodes.map(node => node.dataset.articleId));
    assert.deepEqual(desktopOrder, articles.slice(0, 40).map(article => article.id));
    await page.setViewportSize({ width: 390, height: 900 });
    assert.doesNotMatch(await page.locator('main').innerText(), /The stories worth your attention|headlines shaping the brief|Go beyond the headline/);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator('#mobile-filter-toggle')).toBeVisible();
      await expect(page.locator('#mobile-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#mobile-filter-toggle')).toHaveText('Filters · All coverage · All sectors');
      await expect(page.locator('#newsroom-filter-groups')).toBeHidden();
      assert.ok(await page.locator('#newsroom-query').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), `headline filter is at least 16px at ${width}px so iOS does not zoom on focus`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `collapsed controls fit at ${width}px`);
      const collapsedLeadTop = await page.locator('#feed .lead-story').evaluate(el => el.getBoundingClientRect().top);
      assert.ok(collapsedLeadTop < 600, `lead story sits near the fold at ${width}px (${Math.round(collapsedLeadTop)}px)`);

      // On mobile, the globe sits directly below the Newsroom heading, above the "Most coverage" line,
      // and precedes the filter toggle in DOM and keyboard tab order.
      const mobilePlacement = await page.evaluate(() => {
        const title = document.querySelector('.page-title').getBoundingClientRect();
        const globe = document.querySelector('.newsroom-globe-control').getBoundingClientRect();
        const lead = document.querySelector('#coverage-pulse-lead').getBoundingClientRect();
        const toggle = document.querySelector('#mobile-filter-toggle').getBoundingClientRect();
        const band = document.querySelector('.coverage-pulse-band');
        return {
          titleBottom: title.bottom,
          globeTop: globe.top, globeBottom: globe.bottom, globeWidth: globe.width,
          leadTop: lead.top, leadBottom: lead.bottom,
          toggleTop: toggle.top,
          firstChildIsGlobe: band.firstElementChild?.classList.contains('newsroom-globe-home'),
        };
      });
      assert.equal(mobilePlacement.firstChildIsGlobe, true, `mobile places the globe first in DOM order at ${width}px`);
      assert.ok(mobilePlacement.globeTop >= mobilePlacement.titleBottom - 1, `globe sits below Newsroom heading at ${width}px`);
      assert.ok(mobilePlacement.leadTop >= mobilePlacement.globeBottom - 1, `globe sits above the "Most coverage" line at ${width}px`);
      assert.ok(mobilePlacement.toggleTop >= mobilePlacement.leadBottom - 1, `filters sit below the "Most coverage" line at ${width}px`);

      // Globe button remains visible, tabs directly to the filter toggle, and opens #watch without expanding filters.
      await expect(page.locator('.newsroom-globe-control')).toBeVisible();
      await page.locator('.newsroom-globe-control').focus();
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'mobile-filter-toggle', `tab moves from globe to filters at ${width}px`);
      await page.locator('.newsroom-globe-control').click();
      await expect(page.locator('#watch')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#watch')).toBeHidden();
      assert.ok(await page.locator('.newsroom-globe-control').evaluate(el => el === document.activeElement), `closing #watch returns focus to the mobile globe at ${width}px`);
      assert.ok(await page.evaluate(() => {
        const globe = document.querySelector('.newsroom-globe-control').getBoundingClientRect();
        const lead = document.querySelector('#coverage-pulse-lead').getBoundingClientRect();
        return lead.top >= globe.bottom - 1;
      }), `closing #watch keeps the globe above the "Most coverage" line at ${width}px`);
      await expect(page.locator('#mobile-filter-toggle')).toHaveAttribute('aria-expanded', 'false');

      // Expanding the disclosure reveals wrapped >=44px Category and Sector pills without overflow.
      await page.locator('#mobile-filter-toggle').click();
      await expect(page.locator('#mobile-filter-toggle')).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#newsroom-filter-groups')).toBeVisible();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `expanded controls fit at ${width}px`);
      for (const selector of ['#coverage-pulse-strip', '#sector-filter-strip']) {
        const stripBox = await page.locator(selector).boundingBox();
        assert.ok(stripBox.x >= 0 && stripBox.x + stripBox.width <= width + 1, `${selector} fits at ${width}px`);
        const boxes = await page.locator(`${selector} .filter-pill`).evaluateAll(nodes => nodes.map(node => {
          const rect = node.getBoundingClientRect();
          return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, w: rect.width, h: rect.height };
        }));
        for (const box of boxes) {
          assert.ok(box.w >= 44 && box.h >= 44, `${selector} hit box is ${box.w}x${box.h} at ${width}px`);
          assert.ok(box.right <= width + 1, `${selector} pill stays inside viewport at ${width}px`);
        }
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i];
            const b = boxes[j];
            const overlap = a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;
            assert.equal(overlap, false, `${selector} pills overlap at ${width}px`);
          }
        }
      }
      await page.locator('#coverage-pulse [data-topic="vulnerabilities"]').click();
      await expect(page.locator('#feed > .story')).toHaveCount(2);
      await expect(page.locator('#coverage-pulse-strip')).toBeVisible();
      await expect(page.locator('#mobile-filter-toggle')).toHaveText('Filters · Vulnerabilities · All sectors');
      await expect(page.locator('#section-title')).toHaveText('Vulnerabilities');
      assert.ok(await page.locator('#section-title').evaluate(el => parseFloat(getComputedStyle(el).fontSize) <= 18));
      assert.ok(await page.locator('#description').evaluate(el => getComputedStyle(el).position === 'absolute' && el.getBoundingClientRect().height <= 1));
      await expect(page.locator('#coverage-pulse [data-topic="vulnerabilities"]')).toHaveAttribute('aria-pressed', 'true');
      await page.locator('#pulse-all-coverage').click();
      await expect(page.locator('#feed > .story')).toHaveCount(40);
      await expect(page.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#mobile-filter-toggle')).toHaveText('Filters · All coverage · All sectors');

      // Source directory open at narrow widths stays overflow-free.
      if (width === 320) {
        await page.locator('#source-directory-summary').click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'open source directory fits at 320px');
        await page.locator('#source-directory-summary').click();
      }

      await page.locator('#mobile-filter-toggle').click();
      await expect(page.locator('#mobile-filter-toggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#newsroom-filter-groups')).toBeHidden();
    }
    assert.deepEqual(await page.locator('#feed > .story').evaluateAll(nodes => nodes.map(node => node.dataset.articleId)), desktopOrder);
    const positions = await page.locator('#feed > .story').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
    assert.ok(positions.every((top, i) => i === 0 || top > positions[i - 1]), 'mobile visual order follows the ranked DOM');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(page.locator('#coverage-pulse-strip')).toBeVisible();
    // The media-query change event that moves the globe can arrive a frame after the CSS applies.
    await expect.poll(() => page.evaluate(() => document.querySelector('.coverage-pulse-band')
      .lastElementChild?.classList.contains('newsroom-globe-home')), 'returning to desktop moves the globe after the filters').toBe(true);
    const restoredDesktop = await page.evaluate(() => {
      const strip = document.querySelector('#coverage-pulse-strip').getBoundingClientRect();
      const globe = document.querySelector('.newsroom-globe').getBoundingClientRect();
      const band = document.querySelector('.coverage-pulse-band');
      return {
        globeLeft: globe.left, stripRight: strip.right, globeWidth: globe.width,
        bandRight: band.getBoundingClientRect().right, globeRight: globe.right,
        lastChildIsGlobe: band.lastElementChild?.classList.contains('newsroom-globe-home'),
      };
    });
    assert.equal(restoredDesktop.lastChildIsGlobe, true, 'returning to desktop restores the globe after filters in DOM order');
    assert.ok(restoredDesktop.globeLeft >= restoredDesktop.stripRight - 1, 'returning to desktop restores the globe to the right of filters');
    assert.ok(restoredDesktop.globeWidth >= 140, 'returning to desktop restores globe size');
    assert.ok(restoredDesktop.bandRight - restoredDesktop.globeRight < 2, 'returning to desktop keeps the globe right-aligned');
    await expect(page.locator('#briefing-view')).toBeVisible();
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.locator('#load-more')).toHaveText('Load More');
    await expect(page.locator('#load-more')).not.toHaveText(/\d/);
    await expect(page.locator('#feed .story-row .story-media img')).toHaveCount(2);
    assert.deepEqual((await page.locator('#feed .story-row .story-media img').evaluateAll(nodes => nodes.map(img => img.getAttribute('src')))).sort(), ['/api/news-image?src=' + encodeURIComponent('https://8.8.8.8/advisory.jpg') + '&w=296', '/assets/mmc-logo.webp']);
    const cardWebp = await page.request.get(base + '/api/news-image?src=' + encodeURIComponent('https://8.8.8.8/advisory.jpg') + '&w=296');
    assert.equal(cardWebp.status(), 200);
    assert.equal(cardWebp.headers()['content-type'], 'image/webp');
    assert.equal((await cardWebp.body()).subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(await page.locator('#feed .story-row .story-media img').first().getAttribute('width'), '296');
    assert.equal(await page.locator('#feed .story-row .story-media img').first().getAttribute('height'), '197');
    assert.equal(await page.locator('#feed .lead-story .story-media img').getAttribute('width'), '960');
    assert.equal(await page.locator('#feed .lead-story .story-media img').getAttribute('height'), '640');
    const primaryWidth = await page.locator('#feed .lead-story .story-media').evaluate(el => el.getBoundingClientRect().width);
    const rowWidth = await page.locator('#feed .story-row .story-media').first().evaluate(el => el.getBoundingClientRect().width);
    assert.ok(primaryWidth > rowWidth * 2, 'the first story image stays easy to spot');
    await expect(page.locator('#search, .news-search, #clear')).toHaveCount(0);
    await page.locator('#load-more').click();
    await expect(page.locator('#feed > .story')).toHaveCount(80);
    await expect(page.locator('#load-more')).toHaveText('Load More');
    await page.locator('#load-more').click();
    await expect(page.locator('#feed > .story')).toHaveCount(105);
    assert.deepEqual(await page.locator('#feed > .story').evaluateAll(nodes => nodes.map(node => node.dataset.articleId)), articles.map(a => a.id));
    await expect(page.locator('#load-more')).toBeHidden();
    await page.locator('#coverage-pulse [data-topic="cloud"]').click();
    await page.locator('#pulse-all-coverage').click();
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    snapshot = { ...snapshot, articles: articles.map((article, i) => i === 0 ? { ...article, title: 'Updated lead headline' } : article), checkedAt: new Date(now + 1000).toISOString() };
    await page.locator('#load-more').click();
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.locator('#load-more')).toBeEnabled();
    await expect(page.locator('#load-more')).toHaveText('Load More');
    await expect(page.locator('#feed .story h2').first()).toHaveText('Updated lead headline');
    await page.locator('#coverage-pulse [data-topic="microsoft"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(2);
    await expect(page.locator('#feed')).not.toContainText('CVE');
    await expect(page.locator('.message-center-badge')).toHaveText('Message Center');
    await expect(page.locator('.message-center-story h2')).toHaveText('Fixture admin center update');
    await page.locator('[data-microsoft-filter="news"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .story h2')).toHaveText('Fixture Entra update');
    await page.locator('[data-microsoft-filter="message-center"]').click();
    await expect(page.locator('#feed .story h2')).toHaveText('Fixture admin center update');
    await expect(page.locator('#feed .story-media img')).toHaveAttribute('src', '/assets/mmc-logo.webp');
    await expect(page.locator('#feed .story-media img')).toHaveCSS('object-fit', 'contain');
    await page.locator('#coverage-pulse [data-topic="vulnerabilities"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(2);

    await page.goto(base + '/newsroom?topic=ai');
    await expect(page.locator('#section-title')).toHaveText('AI security');
    await expect(page.locator('#coverage-pulse [data-topic="ai"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await page.goto(base + '/newsroom?topic=identity');
    await expect(page.locator('#section-title')).toHaveText('Identity security');
    await expect(page.locator('#briefing-view')).toBeVisible();
    await expect(page.locator('#front-page, #front-page-link')).toHaveCount(0);
    assert.equal(new URL(page.url()).searchParams.get('topic'), 'identity');
    await expect.poll(() => new URL(page.url()).searchParams.get('topic')).toBe('identity');
    await page.goto(base + '/newsroom?topic=microsoft&microsoft=message-center&search=admin');
    await expect(page.locator('#section-title')).toHaveText('Microsoft');
    await expect(page.locator('[data-microsoft-filter="message-center"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#search')).toHaveCount(0);
    assert.equal(await page.locator('[data-microsoft-filter="all"]').evaluate(el => getComputedStyle(el).borderTopWidth), '1px');
    await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBe(null);
    await page.locator('#pulse-all-coverage').click();
    await expect(page.locator('#section-title')).toHaveText('Latest coverage');
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    assert.equal(new URL(page.url()).search, '');
    await page.goto(base + '/newsroom?front=1#front');
    await expect(page.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#section-title')).toHaveText('Latest coverage');
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.getByRole('button', { name: 'Front page' })).toHaveCount(0);
    assert.equal(new URL(page.url()).search, '');

    // Each category highlights a distinct sequential meridian line on the newsroom globe.
    const globePage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await globePage.goto(base + '/newsroom');
    await expect(globePage.locator('#coverage-pulse [data-topic="cloud"]')).toBeVisible();
    const readGlobeState = () => globePage.evaluate(() => {
      const canvas = document.querySelector('.newsroom-globe');
      return {
        topic: canvas.dataset.globeTopic || '',
        meridian: canvas.dataset.globeMeridian ?? '',
        accent: canvas.style.getPropertyValue('--globe-accent').trim().toLowerCase(),
        dataUrl: canvas.toDataURL(),
      };
    });
    const neutralGlobe = await readGlobeState();
    assert.equal(neutralGlobe.topic, '');
    assert.equal(neutralGlobe.meridian, '');
    assert.equal(neutralGlobe.accent, '');
    const seenDataUrls = new Set([neutralGlobe.dataUrl]);
    const topicOrder = ['cloud', 'identity', 'ai', 'vulnerabilities', 'incidents', 'malware', 'operations', 'microsoft'];
    for (let i = 0; i < topicOrder.length; i++) {
      const id = topicOrder[i];
      await globePage.locator(`#coverage-pulse [data-topic="${id}"]`).click();
      await expect(globePage.locator('.newsroom-globe')).toHaveAttribute('data-globe-topic', id);
      const current = await readGlobeState();
      assert.equal(current.meridian, String(i), `${id} maps to meridian ${i}`);
      assert.equal(current.accent, expectedPulseColors[id], `${id} uses its topic highlight color`);
      assert.ok(!seenDataUrls.has(current.dataUrl), `${id} renders a distinct highlighted globe line`);
      seenDataUrls.add(current.dataUrl);
    }
    await globePage.locator('#pulse-all-coverage').click();
    await expect(globePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-topic', /.+/);
    assert.equal((await readGlobeState()).dataUrl, neutralGlobe.dataUrl, 'All coverage resets the globe to neutral');
    await globePage.close();

    const watchPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await watchPage.goto(base + '/newsroom');
    await expect(watchPage.getByRole('button', { name: 'Open coverage dashboard' })).toBeVisible();
    assert.equal(await watchPage.locator('#watch').getAttribute('hidden'), '');
    await watchPage.getByRole('button', { name: 'Open coverage dashboard' }).click();
    await expect(watchPage.locator('#watch')).toBeVisible();
    assert.equal(new URL(watchPage.url()).hash, '#watch');
    assert.equal(await watchPage.locator('body').evaluate(el => el.classList.contains('coverage-watch-open')), true);
    assert.equal(await watchPage.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'none');
    assert.equal(await watchPage.locator('.site-footer').evaluate(el => getComputedStyle(el).display), 'none');
    assert.ok(await watchPage.locator('#coverage-watch-close').evaluate(el => el === document.activeElement), 'focus moves into the overlay');
    await expect(watchPage.locator('#coverage-watch-lead')).toContainText('Most coverage in');
    await expect(watchPage.locator('#watch [data-topic]')).toHaveCount(8);
    await expect(watchPage.locator('#watch button[data-topic], #watch [data-topic][aria-pressed]')).toHaveCount(0);
    await expect(watchPage.locator('#coverage-watch-volume')).toContainText('stories in the last 24 hours');
    await expect(watchPage.locator('#coverage-watch-sources')).toContainText('in trouble');
    await expect(watchPage.locator('#coverage-watch-headlines a')).toHaveCount(1);
    assert.equal(await watchPage.locator('#coverage-watch-headlines a').getAttribute('target'), '_blank');
    assert.equal(await watchPage.locator('.coverage-watch-topic-label').first().evaluate(el => getComputedStyle(el).fontWeight), '600');
    await expect(watchPage.locator('#coverage-watch-controls')).toBeVisible();
    await expect(watchPage.locator('#coverage-watch-counter')).toHaveText(/^1 \/ \d+$/);
    const firstWatchHeadline = await watchPage.locator('#coverage-watch-headlines a').textContent();
    await watchPage.locator('#coverage-watch-next').click();
    await expect(watchPage.locator('#coverage-watch-counter')).toHaveText(/^2 \/ \d+$/);
    assert.notEqual(await watchPage.locator('#coverage-watch-headlines a').textContent(), firstWatchHeadline);
    await watchPage.locator('#coverage-watch-prev').click();
    await expect(watchPage.locator('#coverage-watch-counter')).toHaveText(/^1 \/ \d+$/);
    await expect(watchPage.locator('#coverage-watch-headlines a')).toHaveText(firstWatchHeadline);
    await expect(watchPage.locator('#coverage-watch-pause')).toHaveText('Pause');
    await expect(watchPage.locator('#coverage-watch-pause')).toHaveAttribute('aria-pressed', 'false');
    await watchPage.locator('#coverage-watch-pause').click();
    await expect(watchPage.locator('#coverage-watch-pause')).toHaveText('Resume');
    await expect(watchPage.locator('#coverage-watch-pause')).toHaveAttribute('aria-pressed', 'true');
    await watchPage.locator('#coverage-watch-pause').click();
    await expect(watchPage.locator('#coverage-watch-pause')).toHaveText('Pause');
    const globeSize = await watchPage.locator('#watch .newsroom-globe').evaluate(el => el.getBoundingClientRect().width);
    assert.ok(globeSize >= 280 && globeSize <= 640, `watch globe is ${globeSize}px`);
    await expect.poll(() => watchPage.locator('#watch .newsroom-globe').getAttribute('data-globe-watch-pulse')).toBe('1');
    const topicHits = await watchPage.locator('#watch .newsroom-globe').evaluate(canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const targets = [[59, 130, 246], [168, 85, 247], [6, 182, 212], [239, 68, 68], [249, 115, 22], [236, 72, 153], [16, 185, 129], [99, 102, 241]];
      let hits = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 50) continue;
        for (const [r, g, b] of targets) {
          if (Math.abs(data[i] - r) < 42 && Math.abs(data[i + 1] - g) < 42 && Math.abs(data[i + 2] - b) < 42) {
            hits += 1;
            break;
          }
        }
      }
      return hits;
    });
    assert.ok(topicHits > 20, `watch globe paints topic colors (${topicHits} hits)`);
    await watchPage.locator('#watch [data-topic="cloud"]').click();
    await expect(watchPage.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
    await expect(watchPage.locator('#coverage-pulse [data-topic="cloud"]')).toHaveAttribute('aria-pressed', 'false');
    assert.equal(new URL(watchPage.url()).search, '');
    await watchPage.keyboard.press('Control+k');
    await expect(watchPage.locator('.command-palette')).toBeHidden();
    await watchPage.keyboard.press('Escape');
    await expect(watchPage.locator('#watch')).toBeHidden();
    await expect(watchPage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-watch-pulse', '1');
    assert.equal(new URL(watchPage.url()).hash, '');
    assert.ok(await watchPage.locator('.newsroom-globe-control').evaluate(el => el === document.activeElement), 'focus returns to the globe');
    assert.equal(await watchPage.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'flex');
    await watchPage.locator('.newsroom-globe-control').focus();
    await watchPage.keyboard.press('Enter');
    await expect(watchPage.locator('#watch')).toBeVisible();
    await watchPage.getByRole('button', { name: 'Close coverage dashboard' }).click();
    await expect(watchPage.locator('#watch')).toBeHidden();
    await watchPage.keyboard.press('Space');
    await expect(watchPage.locator('#watch')).toBeVisible();
    await watchPage.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(watchPage.locator('#watch')).toBeHidden();
    await watchPage.goto(base + '/newsroom#watch');
    await expect(watchPage.locator('#watch')).toBeVisible();
    assert.equal(await watchPage.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'none');
    await watchPage.setViewportSize({ width: 390, height: 900 });
    assert.ok(await watchPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'watch view fits at 390px');
    const stack = await watchPage.evaluate(() => {
      const globe = document.querySelector('#watch .newsroom-globe').getBoundingClientRect();
      const lead = document.querySelector('#coverage-watch-lead').getBoundingClientRect();
      const topics = document.querySelector('#coverage-watch-topics').getBoundingClientRect();
      return { globeBottom: globe.bottom, leadTop: lead.top, topicsTop: topics.top, globeWidth: globe.width };
    });
    assert.ok(stack.leadTop >= stack.globeBottom - 1, 'narrow watch stacks the lead under the globe');
    assert.ok(stack.topicsTop >= stack.leadTop - 1, 'narrow watch stacks topics under the lead');
    assert.ok(stack.globeWidth < 390, 'narrow watch globe stays on screen');
    await watchPage.close();

    const stillWatch = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await stillWatch.goto(base + '/newsroom#watch');
    await expect(stillWatch.locator('#watch .newsroom-globe')).toBeVisible();
    await expect(stillWatch.locator('#watch .newsroom-globe')).not.toHaveAttribute('data-globe-watch-pulse', '1');
    await expect(stillWatch.locator('#coverage-watch-pause')).toHaveText('Resume');
    await expect(stillWatch.locator('#coverage-watch-pause')).toHaveAttribute('aria-pressed', 'true');
    await expect(stillWatch.locator('#coverage-watch-counter')).toHaveText(/^1 \/ \d+$/);
    const reducedFirstHeadline = await stillWatch.locator('#coverage-watch-headlines a').textContent();
    await stillWatch.locator('#coverage-watch-next').click();
    await expect(stillWatch.locator('#coverage-watch-counter')).toHaveText(/^2 \/ \d+$/);
    assert.notEqual(await stillWatch.locator('#coverage-watch-headlines a').textContent(), reducedFirstHeadline);
    await stillWatch.locator('#coverage-watch-prev').click();
    await expect(stillWatch.locator('#coverage-watch-counter')).toHaveText(/^1 \/ \d+$/);
    const stillFrame = await stillWatch.locator('#watch .newsroom-globe').evaluate(canvas => canvas.toDataURL());
    await stillWatch.waitForTimeout(280);
    assert.equal(await stillWatch.locator('#watch .newsroom-globe').evaluate(canvas => canvas.toDataURL()), stillFrame, 'reduced motion keeps a still watch globe');
    await stillWatch.close();

    const emptyWatch = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const previousSnapshot = snapshot;
    snapshot = { ...snapshot, articles: [], frontPageIds: [], sources: [{ name: 'Offline Wire', status: 'error', error: 'HTTP 503' }] };
    await emptyWatch.goto(base + '/newsroom#watch');
    await expect(emptyWatch.locator('#coverage-watch-headlines')).toContainText('News sources are not responding.');
    await expect(emptyWatch.locator('#coverage-watch-headlines a')).toHaveCount(0);
    snapshot = previousSnapshot;
    await emptyWatch.close();

    // Rounded category pills: hover/focus globe preview, active primary fill, toggle, and focus ring.
    const pulsePage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await pulsePage.goto(base + '/newsroom');
    const operations = pulsePage.locator('#coverage-pulse [data-topic="operations"]');
    const cloudChip = pulsePage.locator('#coverage-pulse [data-topic="cloud"]');
    await expect(operations).toBeVisible();
    await expect(pulsePage.getByRole('group', { name: 'Topic filters' })).toBeVisible();
    await expect(pulsePage.getByRole('group', { name: 'Sector filters' })).toBeVisible();
    const chipCount = async id => (await pulsePage.locator(`#coverage-pulse [data-topic="${id}"] .coverage-pulse-chip-count`).innerText()).trim();
    const identityCount = await chipCount('identity');
    const operationsCount = await chipCount('operations');
    await expect(pulsePage.locator('#coverage-pulse [data-topic="identity"]')).toHaveAttribute('aria-label', `Filter briefing to Identity, ${identityCount} articles in the last 24 hours`);
    await expect(operations).toHaveAttribute('aria-label', `Filter briefing to Operations, ${operationsCount} articles in the last 24 hours`);
    assert.equal(await cloudChip.evaluate(el => getComputedStyle(el).cursor), 'pointer');
    assert.equal(await cloudChip.evaluate(el => getComputedStyle(el).borderRadius), '999px');
    const still = await pulsePage.locator('.newsroom-globe').evaluate(canvas => canvas.toDataURL());
    await pulsePage.waitForTimeout(280);
    assert.notEqual(await pulsePage.locator('.newsroom-globe').evaluate(canvas => canvas.toDataURL()), still, 'the globe is turning, so a hover preview can fade');
    await pulsePage.mouse.move(0, 0);
    await expect(pulsePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-preview', /.+/);
    await expect.poll(() => pulsePage.locator('.newsroom-globe').getAttribute('data-globe-accent-alpha')).toBe('0.00');
    const fadeStart = await pulsePage.evaluate(() => {
      document.querySelector('#coverage-pulse [data-topic="cloud"]').dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
      const canvas = document.querySelector('.newsroom-globe');
      return { alpha: canvas.dataset.globeAccentAlpha, preview: canvas.dataset.globePreview || '', meridian: canvas.dataset.globePreviewMeridian || '', topic: canvas.dataset.globeTopic || '' };
    });
    assert.equal(fadeStart.preview, 'cloud');
    assert.equal(fadeStart.meridian, '0');
    assert.equal(fadeStart.topic, '');
    assert.ok(Number(fadeStart.alpha) < 0.5, `preview starts fading (${fadeStart.alpha})`);
    await expect.poll(() => pulsePage.locator('.newsroom-globe').getAttribute('data-globe-accent-alpha')).toBe('0.50');
    await pulsePage.evaluate(() => document.querySelector('#coverage-pulse [data-topic="cloud"]').dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' })));
    await expect(pulsePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-preview', /.+/);
    await expect.poll(() => pulsePage.locator('.newsroom-globe').getAttribute('data-globe-accent-alpha')).toBe('0.00');
    await pulsePage.locator('#coverage-pulse [data-topic="identity"]').focus();
    await expect(pulsePage.locator('.newsroom-globe')).toHaveAttribute('data-globe-preview', 'identity');
    await pulsePage.locator('#pulse-all-coverage').focus();
    await expect(pulsePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-preview', /.+/);
    const outline = await cloudChip.evaluate(el => {
      el.focus({ focusVisible: true });
      const style = getComputedStyle(el);
      return { width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor };
    });
    assert.equal(outline.width, '2px');
    assert.equal(outline.offset, '3px');
    assert.equal(outline.color, 'rgb(247, 255, 0)');
    await pulsePage.evaluate(() => document.activeElement?.blur());
    const touched = await pulsePage.evaluate(() => {
      document.querySelector('#coverage-pulse [data-topic="malware"]').dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' }));
      return document.querySelector('.newsroom-globe').dataset.globePreview || '';
    });
    assert.equal(touched, '', 'touch does not preview a meridian');
    await operations.click();
    await expect(operations).toHaveAttribute('aria-pressed', 'true');
    await expect(operations).toHaveAttribute('aria-label', `Operations filter on, ${operationsCount} articles in the last 24 hours. Activate to clear.`);
    await expect(pulsePage.locator('#section-title')).toHaveText('Security operations');
    await expect(pulsePage.locator('#briefing-status')).toHaveText('Showing Operations, 0 articles.');
    await expect(pulsePage.locator('.newsroom-globe')).toHaveAttribute('data-globe-topic', 'operations');
    await expect(pulsePage.locator('.newsroom-globe')).toHaveAttribute('data-globe-meridian', '6');
    const selectedStyle = await operations.evaluate(el => ({
      bg: getComputedStyle(el).backgroundColor,
      color: getComputedStyle(el).color,
    }));
    assert.equal(selectedStyle.bg, 'rgb(255, 255, 255)', 'selected pill uses white primary fill');
    assert.equal(selectedStyle.color, 'rgb(19, 18, 16)', 'selected pill uses dark ink');
    await operations.click();
    await expect(operations).toHaveAttribute('aria-pressed', 'false');
    await expect(operations).toHaveAttribute('aria-label', `Filter briefing to Operations, ${operationsCount} articles in the last 24 hours`);
    assert.equal(new URL(pulsePage.url()).search, '');
    await expect(pulsePage.locator('#briefing-view')).toBeVisible();
    await expect(pulsePage.locator('#section-title')).toHaveText('Latest coverage');
    await expect(pulsePage.locator('#briefing-status')).toHaveText('Showing all coverage.');
    await expect(pulsePage.locator('#pulse-all-coverage')).toHaveAttribute('aria-pressed', 'true');
    await expect(pulsePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-topic', /.+/);
    await expect(pulsePage.locator('.newsroom-globe')).not.toHaveAttribute('data-globe-meridian', /.+/);
    await expect(pulsePage.locator('#feed > .story')).toHaveCount(40);
    await pulsePage.close();

    const quietPage = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
    await quietPage.goto(base + '/newsroom');
    await expect(quietPage.locator('#coverage-pulse [data-topic="cloud"]')).toBeVisible();
    assert.equal(await quietPage.locator('#coverage-pulse [data-topic="cloud"]').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    const quietPreview = await quietPage.evaluate(() => {
      const neutral = document.querySelector('.newsroom-globe').toDataURL();
      document.querySelector('#coverage-pulse [data-topic="incidents"]').dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
      const canvas = document.querySelector('.newsroom-globe');
      return { alpha: canvas.dataset.globeAccentAlpha, preview: canvas.dataset.globePreview || '', url: canvas.toDataURL(), neutral };
    });
    assert.equal(quietPreview.alpha, '0.50');
    assert.equal(quietPreview.preview, 'incidents');
    assert.notEqual(quietPreview.url, quietPreview.neutral);
    await quietPage.evaluate(() => document.querySelector('#coverage-pulse [data-topic="incidents"]').dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' })));
    assert.equal(await quietPage.locator('.newsroom-globe').evaluate(canvas => canvas.toDataURL()), quietPreview.neutral);
    await quietPage.close();

    const coarseContext = await browser.newContext({ ...devices['iPhone 13'] });
    const coarsePage = await coarseContext.newPage();
    await coarsePage.goto(base + '/newsroom');
    await coarsePage.locator('#mobile-filter-toggle').click();
    await expect(coarsePage.locator('#coverage-pulse [data-topic="cloud"]')).toBeVisible();
    const noHover = await coarsePage.evaluate(() => {
      const button = document.querySelector('#coverage-pulse [data-topic="cloud"]');
      button.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
      return { preview: document.querySelector('.newsroom-globe').dataset.globePreview || '', hover: matchMedia('(hover: hover)').matches };
    });
    assert.equal(noHover.hover, false);
    assert.equal(noHover.preview, '');
    await coarseContext.close();

    // Search is discoverable, queries the full collection, and contains focus.
    await page.getByRole('button', { name: 'Search the site', exact: true }).click();
    await expect(page.locator('.shell')).toHaveAttribute('inert', '');
    for (const key of ['Tab', 'Shift+Tab', 'Tab']) {
      await page.keyboard.press(key);
      assert.ok(await page.locator('.command-palette-dialog').evaluate(dialog => dialog.contains(document.activeElement)));
    }
    await page.locator('#command-palette-input').fill('Rare searchable token');
    await expect(page.getByRole('option', { name: /Rare searchable token report/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.command-palette')).toBeHidden();
    assert.ok(await page.locator('.search-toggle').evaluate(button => button === document.activeElement));
    assert.equal(await page.locator('.shell').getAttribute('inert'), null);
    await page.keyboard.press('Control+k');
    await page.locator('#command-palette-input').fill('passkey');
    await expect(page.getByRole('option', { name: /Passkey AAGUID Lookup/ })).toBeVisible();
    await page.locator('#command-palette-input').fill('conditional access');
    await expect(page.getByRole('option', { name: /CAP Evaluator/ })).toBeVisible();
    await page.locator('#command-palette-input').fill('');
    await expect(page.locator('.command-palette-option').nth(1)).toBeVisible();
    const paletteOption = page.locator('.command-palette-option').nth(1);
    const focusFill = await paletteOption.evaluate(el => {
      el.focus({ focusVisible: true });
      return getComputedStyle(el).backgroundColor;
    });
    const activeFill = await page.locator('.command-palette-option.is-active').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(focusFill, activeFill);
    assert.notEqual(focusFill, 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('Escape');

    // Failures retain loaded results or show an empty state without manual retries.
    await page.locator('#coverage-pulse [data-topic="vulnerabilities"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(2);
    offline = true;
    await page.evaluate(() => window.loadNews());
    await expect(page.locator('#feed > .story')).toHaveCount(2);
    await expect(page.locator('#news-error')).toContainText('Showing the last loaded results');
    await page.locator('#coverage-pulse [data-topic="cloud"]').click();
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#empty .empty-actions')).toBeHidden();
    await expect(page.getByRole('button', { name: /refresh|retry|try again/i })).toHaveCount(0);
    await expect(page.locator('#feed > .story')).toHaveCount(0);
    offline = false;
    await page.locator('#pulse-all-coverage').click();
    await page.reload();
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await page.locator('#coverage-pulse [data-topic="cloud"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.locator('#news-error')).toBeHidden();
    assert.equal(new URL(page.url()).searchParams.get('topic'), 'cloud');
    snapshot = { ...snapshot, articles: [], frontPageIds: [], sources: [{ name: 'Offline Wire', status: 'error', error: 'HTTP 503' }] };
    await page.evaluate(() => window.loadNews());
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#empty')).toContainText('Offline Wire');
    await expect(page.locator('#coverage-pulse')).toBeHidden();
    offline = true;
    await page.goto(base + '/newsroom');
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#empty')).toContainText('could not be loaded');
    await expect(page.locator('#briefing-status')).not.toContainText('0 headlines');
    await expect(page.locator('#feed > .story')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Front page' })).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__cspViolations || []), [], 'newsroom CSP violations');
    console.log('Newsroom paging, rounded category & sector filters, full-catalog search, mobile order, focus, Microsoft filters, globe, watch, and recovery checks passed.');
  } finally {
    release?.();
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; }).then(() => {
// Option B: archived stories stay in the unified feed, filters, newsroom search, and Cmd+K.
return (async () => {
  const { createAppServer, createNewsService, selectFrontPage } = await import('../server.js');
  const sharp = (await import('sharp')).default;
  const publisherJpeg = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#172638' } }).jpeg().toBuffer();
  const publisherFetch = async () => new Response(publisherJpeg, { headers: { 'content-type': 'image/jpeg' } });
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nfs-archive-ui-'));
  const now = Date.now();
  const liveItems = Array.from({ length: 42 }, (_, i) => {
    const published = new Date(now - i * 3600000).toUTCString();
    const title = i === 0 ? 'Live Kubernetes cloud posture issue' : `Live fixture ${i} cloud headline`;
    return `<item><title>${title}</title><link>https://example.com/live-${i}</link><pubDate>${published}</pubDate><description>Current catalog story</description><enclosure url="https://8.8.8.8/live-${i}.jpg" type="image/jpeg"/></item>`;
  });
  await fs.writeFile(path.join(dir, 'news-archive.json'), JSON.stringify({
    version: 1,
    articles: {
      'https://example.com/archived-hospital': {
        id: 'archivedhospital00000001',
        title: 'Archived hospital ransomware token',
        url: 'https://example.com/archived-hospital',
        source: 'Archive Wire',
        publishedAt: new Date(now - 10 * 24 * 3600000).toISOString(),
        summary: 'Rare archived searchable phrase',
        category: 'incidents',
        topicScore: 0.8,
        sectors: ['healthcare'],
        imageUrl: 'https://8.8.8.8/archived.jpg',
        firstSeenAt: new Date(now - 10 * 24 * 3600000).toISOString(),
        lastSeenAt: new Date(now - 2 * 24 * 3600000).toISOString(),
      },
      'https://example.com/archived-entra': {
        id: 'archivedentra0000000001',
        title: 'Archived Entra identity outage',
        url: 'https://example.com/archived-entra',
        source: 'Archive Wire',
        publishedAt: new Date(now - 2 * 3600000).toISOString(),
        summary: 'Dropped from RSS but published today',
        category: 'identity',
        topicScore: 0.99,
        sectors: ['government'],
        firstSeenAt: new Date(now - 2 * 3600000).toISOString(),
        lastSeenAt: new Date(now - 3600000).toISOString(),
      },
    },
  }));
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Fixture</title>${liveItems.join('')}</channel></rss>`;
  const service = createNewsService({
    cacheFile: path.join(dir, 'news.json'),
    archiveFile: path.join(dir, 'news-archive.json'),
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async url => {
      if (String(url).endsWith('/rss')) return new Response(xml);
      throw new Error(`unexpected fetch ${url}`);
    },
  });
  const snapshot = await service.getNews();
  const server = createAppServer({ service, fetchImpl: publisherFetch });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(base + '/newsroom');
    await expect(page.locator('#feed > .story')).toHaveCount(40);
    await expect(page.locator('#load-more')).toBeVisible();
    await expect(page.locator('#load-more')).toHaveText('Load More');
    await expect(page.locator('#load-more')).not.toHaveText(/\d/);
    assert.equal(snapshot.articles.length, 44);
    assert.equal(snapshot.liveArticles.length, 42);
    assert.equal(snapshot.frontPageIds.includes('archivedentra0000000001'), false);
    assert.deepEqual(snapshot.frontPageIds, selectFrontPage(snapshot.liveArticles));
    const api = await (await fetch(base + '/api/news')).json();
    assert.equal(api.totalArticles, 44);
    assert.equal(api.storiesLast24h, snapshot.liveArticles.filter(article => Date.now() - Date.parse(article.publishedAt) <= 86400000).length);
    assert.equal(api.pulseCounts.identity, 0);
    await page.locator('#load-more').click();
    await expect(page.locator('#feed > .story')).toHaveCount(44);
    await expect(page.locator('#feed .story h2', { hasText: 'Archived hospital ransomware token' })).toHaveCount(1);

    await page.locator('#coverage-pulse [data-topic="incidents"]').click();
    await expect(page.locator('#feed .story h2')).toHaveText('Archived hospital ransomware token');
    await page.locator('#sector-filter-strip [data-sector="healthcare"]').click();
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await page.locator('#clear-filters').click();

    await page.locator('#newsroom-query').fill('Rare archived searchable');
    await expect(page.locator('#feed > .story')).toHaveCount(1);
    await expect(page.locator('#feed .story h2')).toHaveText('Archived hospital ransomware token');

    await page.keyboard.press('Meta+K');
    const palette = page.locator('.command-palette');
    if (await palette.isHidden()) await page.keyboard.press('Control+K');
    await expect(palette).toBeVisible();
    await page.locator('#command-palette-input').fill('Archived hospital ransomware');
    await expect(page.locator('#command-palette-results')).toContainText('Archived hospital ransomware token');
    console.log('Archived unified feed, filters, newsroom search, and Cmd+K checks passed.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
}).catch(error => { console.error(error); process.exitCode = 1; });
