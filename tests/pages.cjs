// Playwright: blog, post, tools, and newsroom layout at desktop and phone widths.
const { chromium, devices } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const { createAppServer } = await import('../server.js');
  const postsDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'nfs-pages-'));
  const sample = await fs.readFile('content/posts/entra-default-settings-that-you-should-change.md', 'utf8');
  await fs.writeFile(path.join(postsDirectory, 'entra-default-settings-that-you-should-change.md'), sample);
  const server = createAppServer({ // no live RSS in layout checks
    postsDirectory,
    service: {
      getNews: async () => ({
        articles: [{
          id: 'palette-headline',
          title: 'Palette cloud headline',
          url: 'https://example.com/palette-headline',
          source: 'Fixture Wire',
          publishedAt: '2026-09-01T12:00:00Z',
          summary: 'A searchable newsroom headline',
          category: 'cloud',
        }],
        sources: [],
        updatedAt: null,
      }),
    },
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.__cspViolations.push({
          directive: event.violatedDirective,
          blocked: event.blockedURI,
          source: event.sourceFile || '',
          sample: event.sample || '',
        });
      });
    });
    for (const width of [1440, 390, 320]) { // desktop, iPhone-ish, small phone
      await page.setViewportSize({width, height:1000});
        for (const route of ['/', '/blog/entra-default-settings-that-you-should-change', '/blog/tag/conditional-access', '/tools', '/newsroom', '/about']) {
        await page.goto(base + route);
        assert.equal(await page.getByText(/built by Nate Hess/i).count(), 0, `${route} still shows the header credit`);
        if (route === '/newsroom') {
          assert.equal(await page.getByText(/go beyond the headline/i).count(), 0, 'newsroom still shows the headline line');
          assert.ok(await page.getByRole('link', { name: 'Read the field notes' }).isVisible());
          assert.equal(await page.locator('.newsroom-globe').count(), 1);
          assert.equal(await page.getByRole('button', { name: 'Open coverage dashboard' }).count(), 1);
          assert.equal(await page.locator('#watch').count(), 1);
          assert.equal(await page.locator('#watch').getAttribute('hidden'), '');
          assert.equal(await page.locator('.desktop-nav a[href$="#watch"], .site-menu a[href$="#watch"], .footer-nav a[href$="#watch"]').count(), 0);
        }
        assert.equal(await page.locator('.topbar').getByText(/Nate Hess/i).count(), 0, `${route} topbar credit`);
        assert.equal(await page.locator('main').count(), 1);
        assert.equal(await page.locator('.footer-logo, .footer-starfield, .footer-sky').count(), 0);
        assert.equal(await page.locator('.social-placeholder').count(), 0);
        assert.equal(await page.locator('.footer-contours').count(), 1);
        assert.equal(await page.locator('.footer-name').textContent(), 'New Frontier Security');
        assert.equal(await page.locator('.footer-nav a').count(), 5);
        assert.equal(await page.locator('.footer-nav a[href="/privacy"]').count(), 1);
        assert.equal(await page.locator('.footer-nav [aria-current="page"]').count(), 1);
        assert.equal(await page.locator('footer').getByText('©').count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} overflows at ${width}`);
        if (width > 700) { // CSS breakpoint: desktop nav vs hamburger
          assert.ok(await page.locator('.desktop-nav').isVisible());
          assert.equal(await page.locator('.desktop-nav a').count(), 4);
          assert.equal(await page.locator('.desktop-nav [aria-current="page"]').count(), 1);
          assert.equal(await page.locator('.site-menu').isVisible(), false);
        } else {
          assert.equal(await page.locator('.desktop-nav').isVisible(), false);
          await page.locator('.site-menu summary').click();
          assert.ok(await page.getByRole('navigation', {name:'Mobile navigation'}).isVisible());
          assert.equal(await page.locator('.site-menu [aria-current="page"]').count(), 1);
          assert.ok(await page.locator('.site-menu nav').evaluate(nav => {
            const box = nav.getBoundingClientRect();
            return box.left <= 1 && box.top <= 1 && box.width >= innerWidth - 1 && box.height >= innerHeight - 1;
          }), `menu covers the viewport at ${width}`);
          await page.keyboard.press('Escape');
          assert.equal(await page.locator('.site-menu').getAttribute('open'), null);
          assert.ok(await page.locator('.site-menu summary').evaluate(el => document.activeElement === el));
          assert.equal((await page.locator('.site-menu summary').textContent()).trim(), '');
        }
        assert.equal(await page.locator('.theme-toggle').count(), 0, `${route} still has a theme toggle`);
        assert.equal(await page.getByRole('button', { name: /light mode|dark mode/i }).count(), 0);
        await page.evaluate(() => localStorage.setItem('nfs-theme', 'light'));
        await page.reload();
        assert.notEqual(await page.locator('html').getAttribute('data-theme'), 'light', `${route} still turns light`);
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(19, 18, 16)');
        assert.deepEqual(await page.evaluate(() => window.__cspViolations || []), [], `${route} CSP violations at ${width}`);
        if (route !== '/newsroom') {
          assert.equal(await page.locator('[style]').count(), 0, `${route} still has inline style attributes at ${width}`);
        }
        if (route === '/') {
          const tagColor = await page.locator('a.tag').first().evaluate(el => getComputedStyle(el).getPropertyValue('--tag-color').trim().toLowerCase());
          assert.match(tagColor, /^#[0-9a-f]{6}$/, `home tag keeps a palette color at ${width}`);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} overflows at ${width}`);
        if (route === '/') {
          assert.equal(await page.locator('.figure-row, [data-figure]').count(), 0, `no field-note figures at ${width}`);
          assert.equal(await page.locator('.featured-post, .tool-card').count(), 0);
          const logo = await page.locator('.brand-logo').evaluate(img => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let opaqueWhite = 0;
            let opaqueDark = 0;
            for (let i = 0; i < data.length; i += 16) {
              const alpha = data[i + 3];
              if (alpha < 16) continue;
              if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) opaqueWhite += 1;
              if (data[i] < 40 && data[i + 1] < 40 && data[i + 2] < 40 && alpha > 200) opaqueDark += 1;
            }
            const box = img.getBoundingClientRect();
            return {
              corner: data[3],
              opaqueWhite,
              opaqueDark,
              naturalWidth: img.naturalWidth,
              displayWidth: box.width,
              displayHeight: box.height,
            };
          });
          assert.equal(logo.corner, 0, 'logo corner stays transparent');
          assert.equal(logo.opaqueDark, 0, 'logo has no black field');
          assert.ok(logo.opaqueWhite > 50, 'logo mark is white');
          assert.ok(logo.naturalWidth >= logo.displayWidth * 2, `logo is crisp at ${width}px (${logo.naturalWidth} vs ${logo.displayWidth})`);
          assert.ok(logo.displayHeight <= 60, `logo stays header-sized at ${width}px (${logo.displayHeight})`);
          assert.ok(logo.displayWidth <= 400, `logo stays within the brand cap at ${width}px (${logo.displayWidth})`);
        }
        if (process.env.SCREENSHOTS && width === 390 && route === '/') {
          await page.screenshot({path:'/private/tmp/nfs-blog-light-390.png',fullPage:true});
        }
        if (route === '/') {
          assert.ok(await page.locator('.note-row').first().isVisible(), `note row at ${width}`);
          assert.equal(await page.locator('.featured-post').count(), 0);
          assert.ok(await page.locator('.blog-intro a.rss-link[href="/blog/feed.xml"]').isVisible(), `rss link at ${width}`);
        }
        if (route === '/blog/entra-default-settings-that-you-should-change' && width === 1440) {
          const lefts = await page.evaluate(() => {
            const paragraph = document.querySelector('.prose > p');
            const table = document.querySelector('.prose table');
            return { paragraph: paragraph.getBoundingClientRect().left, table: table.getBoundingClientRect().left };
          });
          assert.ok(Math.abs(lefts.paragraph - lefts.table) < 2, `table left ${lefts.table} vs paragraph ${lefts.paragraph}`);
        }
        if (process.env.SCREENSHOTS && width !== 320 && route !== '/newsroom') {
          await page.locator('.feature-image img, .post-hero img').evaluateAll(images => Promise.all(images.map(img => img.decode())));
          const name = route === '/' ? 'blog' : route === '/tools' ? 'tools' : 'post';
          await page.screenshot({path:`/private/tmp/nfs-${name}-${width}.png`,fullPage:true});
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(base + '/newsroom');
    await page.getByRole('button', { name: 'Open coverage dashboard' }).click();
    assert.ok(await page.locator('#watch').isVisible());
    assert.equal(await page.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'none');
    assert.equal(await page.locator('.site-footer').evaluate(el => getComputedStyle(el).display), 'none');
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('.command-palette').isVisible(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#watch').isVisible(), false);
    assert.ok(await page.locator('.topbar').isVisible());
    await page.goto(base + '/newsroom#watch');
    assert.ok(await page.locator('#watch').isVisible());
    assert.equal(await page.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'none');
    await page.setViewportSize({ width: 390, height: 1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'watch overlay fits at 390');
    assert.equal(await page.locator('.topbar').evaluate(el => getComputedStyle(el).display), 'none');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('#watch').isVisible(), false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const route of ['/', '/blog/entra-default-settings-that-you-should-change', '/blog/tag/conditional-access', '/tools', '/newsroom']) {
      await page.setViewportSize({width:1440, height:1000});
      await page.goto(base + route);
      await page.keyboard.press('Control+k');
      assert.ok(await page.locator('.command-palette').isVisible(), `${route} opens the search palette`);
      assert.ok(await page.locator('#command-palette-input').evaluate(el => document.activeElement === el));
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.command-palette').isVisible(), false);
    }
    await page.goto(base);
    assert.equal(await page.locator('.search-toggle kbd').count(), 0, 'header search stays bare magnifying glass');
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('.command-palette-dialog').evaluate(el => getComputedStyle(el).borderRadius), '0px');
    await page.locator('#command-palette-input').fill('passkey');
    assert.ok(await page.locator('.command-palette-group', { hasText: 'Tools' }).isVisible());
    assert.ok(await page.getByRole('option', { name: /Passkey AAGUID Lookup/ }).isVisible());
    await page.locator('#command-palette-input').fill('cap evaluator');
    assert.ok(await page.getByRole('option', { name: /CAP Evaluator/ }).isVisible());
    await page.locator('#command-palette-input').fill('entra token');
    assert.ok(await page.getByRole('option', { name: /Entra Token Lab/ }).isVisible());
    await page.locator('#command-palette-input').fill('hardening');
    assert.ok(await page.locator('.command-palette-group', { hasText: 'Posts' }).isVisible());
    assert.ok(await page.getByRole('option', { name: /Entra Default Settings That You Should Change/ }).isVisible());
    assert.ok(await page.locator('.command-palette-group', { hasText: 'Tags' }).isVisible());
    assert.ok(await page.getByRole('option', { name: /Hardening\s*Tag archive/ }).isVisible());
    await page.locator('#command-palette-input').fill('palette cloud');
    await page.waitForFunction(() => [...document.querySelectorAll('.command-palette-group')].some(el => el.textContent === 'Newsroom'));
    const newsOption = page.getByRole('option', { name: /Palette cloud headline/ });
    assert.ok(await newsOption.isVisible());
    assert.equal(await newsOption.locator('.command-palette-option-meta').textContent(), 'Fixture Wire · Cloud security');
    await page.locator('#command-palette-input').fill('privacy');
    assert.ok(await page.locator('.command-palette-group', { hasText: 'Pages' }).isVisible());
    assert.ok(await page.getByRole('option', { name: /Privacy/ }).isVisible());
    await page.locator('#command-palette-input').fill('Entra Default Settings');
    assert.ok(await page.locator('.command-palette-group', { hasText: 'Posts' }).isVisible());
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/blog\/entra-default-settings-that-you-should-change$/);

    // Touch devices hide keyboard hints in the command palette.
    const coarseContext = await browser.newContext({ ...devices['iPhone 13'] });
    const coarsePage = await coarseContext.newPage();
    await coarsePage.goto(base);
    await coarsePage.locator('.search-toggle').click();
    assert.ok(await coarsePage.locator('.command-palette').isVisible());
    assert.equal(await coarsePage.locator('.command-palette-hint').isVisible(), false);
    await coarseContext.close();

    // Mobile menu sets inert on siblings, traps Tab/Shift+Tab, restores inert on close, and exposes Search.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base);
    await page.locator('.site-menu summary').click();
    await page.waitForFunction(() => document.querySelector('main')?.inert === true);
    assert.deepEqual(await page.evaluate(() => ['.skip', '.brand', '.search-toggle', 'main', '.site-footer'].map(sel => document.querySelector(sel)?.inert)), [true, true, true, true, true]);
    assert.equal(await page.locator('.site-menu nav a').count(), 4);
    assert.ok(await page.locator('.site-menu nav button.mobile-menu-search').isVisible());
    for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      assert.ok(await page.locator('.site-menu').evaluate(el => el.contains(document.activeElement)), `focus stays in mobile menu after ${key}`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.site-menu').getAttribute('open'), null);
    assert.deepEqual(await page.evaluate(() => ['.skip', '.brand', '.search-toggle', 'main', '.site-footer'].map(sel => document.querySelector(sel)?.inert)), [false, false, false, false, false]);
    // Toggle-close also restores inert cleanly.
    await page.locator('.site-menu summary').click();
    await page.waitForFunction(() => document.querySelector('main')?.inert === true);
    await page.locator('.site-menu summary').click();
    await page.waitForFunction(() => document.querySelector('main')?.inert === false);
    assert.deepEqual(await page.evaluate(() => ['.skip', '.brand', '.search-toggle', 'main', '.site-footer'].map(sel => document.querySelector(sel)?.inert)), [false, false, false, false, false]);
    await page.locator('.site-menu summary').click();
    await page.waitForFunction(() => document.querySelector('main')?.inert === true);
    await page.locator('.mobile-menu-search').click();
    assert.equal(await page.locator('.site-menu').getAttribute('open'), null);
    assert.ok(await page.locator('.command-palette').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.command-palette').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => ['.skip', '.brand', '.search-toggle', 'main', '.site-footer'].map(sel => document.querySelector(sel)?.inert)), [false, false, false, false, false]);
    await page.setViewportSize({width:320, height:1000});
    await page.goto(base);
    await page.evaluate(() => localStorage.setItem('nfs-theme', 'light'));
    await page.goto(base + '/tools');
    assert.notEqual(await page.locator('html').getAttribute('data-theme'), 'light');
    assert.equal(await page.locator('.theme-toggle').count(), 0);
    await page.goto(base);
    assert.equal(await page.locator('.note-row .post-tags .tag').count(), 4);
    await page.locator('.note-row .post-tags .tag', { hasText: 'Identity' }).click();
    assert.ok(page.url().endsWith('/blog/tag/identity'));
    assert.ok(await page.getByRole('heading', { name: 'Identity', exact: true }).isVisible());
    assert.equal(await page.locator('.post-tile').count(), 1);
    await page.goto(base);
    assert.equal(await page.locator('.note-row .tag').count(), 4);
    assert.equal(await page.locator('[data-figure], .figure-row').count(), 0);
    assert.equal(await page.getByText('Stories in the last 24 hours').count(), 0);
    assert.equal(await page.getByRole('link', {name:'Read the story'}).count(), 0);
    assert.equal(await page.locator('.site-footer .social-placeholder').count(), 0);
    assert.ok(await page.getByRole('heading', {name:'Blog', exact:true}).isVisible());
    assert.ok(await page.getByText('Field notes and news from the new frontier of AI, Identity, and Cloud Security').isVisible());
    assert.equal(await page.getByText('Identity, cloud, and the questions worth exploring.').count(), 0);
    assert.equal(await page.locator('.blog-wordmark, .newsroom-logo, .toolbox-wordmark').count(), 0);
    assert.ok(await page.locator('.note-row.is-lead .note-media img').evaluate(img => img.complete && img.naturalWidth > 0));
    await page.locator('#featured-title a').click();
    assert.ok(page.url().endsWith('/blog/entra-default-settings-that-you-should-change'));
    assert.equal(await page.locator('.post-heading .post-tags .tag').count(), 4);
    await page.evaluate(() => document.fonts.ready);
    assert.match(await page.locator('.post-heading h1').evaluate(el => getComputedStyle(el).fontFamily), /Geist/i);
    assert.match(await page.locator('.prose p').first().evaluate(el => getComputedStyle(el).fontFamily), /Geist/i);
    assert.equal(await page.locator('.prose h2').first().evaluate(el => getComputedStyle(el).fontWeight), '400');
    assert.equal(await page.locator('.prose h2').first().evaluate(el => getComputedStyle(el).fontSize), page.viewportSize().width <= 700 ? '25px' : '26px');
    assert.equal(await page.locator('.prose h2').first().evaluate(el => getComputedStyle(el).borderTopWidth), '1px');
    assert.doesNotMatch(await page.locator('.post-heading h1').evaluate(el => getComputedStyle(el).fontFamily), /Georgia|Times New Roman/i);
    assert.doesNotMatch(await page.locator('.prose h2').first().evaluate(el => getComputedStyle(el).fontFamily), /Georgia|Times New Roman/i);
    assert.match(await page.locator('.post-hero img').getAttribute('src'), /^\/assets\/blog\/entra-default-settings\.jpg\?v=[a-f0-9]{12}$/);
    assert.equal(await page.locator('.post-hero img').getAttribute('loading'), 'eager');
    assert.ok(await page.locator('.post-hero img').evaluate(img => img.complete && img.naturalWidth > 0));
    assert.equal(await page.locator('.prose img').count(), 3);
    assert.deepEqual(await page.locator('.prose img').evaluateAll(images => images.map(img => [img.getAttribute('loading'), img.getAttribute('decoding')])), [['lazy', 'async'], ['lazy', 'async'], ['lazy', 'async']]);
    const headingAnchor = page.locator('.prose h2 .heading-anchor').first();
    assert.equal(await headingAnchor.evaluate(el => getComputedStyle(el).opacity), '0');
    await page.locator('.prose h2').first().hover();
    assert.equal(await headingAnchor.evaluate(el => getComputedStyle(el).opacity), '1');
    assert.equal(await page.locator('.prose table').count(), 1);
    assert.ok(await page.getByRole('heading', {name:/Security Defaults vs\. Conditional Access/}).isVisible());
    await page.getByRole('link', {name:'All field notes'}).click();
    await page.locator('.site-menu summary').click();
    await page.getByRole('navigation', {name:'Mobile navigation'}).getByRole('link', {name:'Toolbox'}).click();
    assert.ok(page.url().endsWith('/tools'));
    assert.ok(await page.getByRole('heading', { name: /^Toolbox$/i }).isVisible());
    assert.equal(await page.locator('.toolbox-wordmark').count(), 0);
    assert.equal(await page.locator('.tools-intro .kicker').count(), 0);
    assert.equal(await page.getByText('Built to be useful. Shared to be explored.').count(), 0);
    assert.equal(await page.locator('.tool-launch').count(), 4);
    assert.ok(await page.locator('.trail-stops').isVisible());
    assert.ok(await page.locator('.lookup-code').isVisible());
    assert.ok(await page.locator('#cap-evaluator').isVisible());
    assert.ok(await page.locator('.cap-visual').isVisible());
    assert.ok(await page.locator('#entra-token-lab').isVisible());
    assert.ok(await page.locator('.token-visual').isVisible());
    assert.deepEqual(await page.locator('.tool-row').evaluateAll(rows => rows.map(row => row.id)), ['cap-evaluator', 'copilot-security-trail', 'passkey-aaguid-lookup', 'entra-token-lab']);
    assert.deepEqual(await page.locator('.tool-row h2').allTextContents(), ['CAP Evaluator', 'Copilot Security Trail', 'Passkey AAGUID Lookup', 'Entra Token Lab']);
    assert.equal(await page.locator('.tool-top, .tool-pill, .tool-card').count(), 0);
    const rowBackgrounds = await page.locator('.tool-row').evaluateAll(rows => rows.map(row => getComputedStyle(row).backgroundColor));
    assert.ok(rowBackgrounds.every(color => color === 'rgba(0, 0, 0, 0)'), 'tool rows have no tinted tile');
    const capVisualBg = await page.locator('.cap-visual').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(capVisualBg, 'rgba(0, 0, 0, 0)', 'CAP graphic must sit on the tile with no inset box');
    const tokenVisualBg = await page.locator('.token-visual').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(tokenVisualBg, 'rgba(0, 0, 0, 0)', 'token graphic must sit on the tile with no inset box');
    assert.equal(await page.locator('#entra-token-lab .tool-launch').getAttribute('href'), 'https://servicelogon.github.io/entra-auth-flow-visualizer/');
    assert.equal(await page.locator('.tool-launch').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
    assert.equal(await page.locator('.tool-launch').first().evaluate(el => getComputedStyle(el).color), 'rgb(19, 18, 16)');
    assert.equal(await page.locator('.tool-launch').first().evaluate(el => getComputedStyle(el).borderRadius), '999px');
    const toolButtons = await page.locator('.tool-actions').first().evaluate(row => {
      const open = row.querySelector('.tool-launch').getBoundingClientRect();
      const source = row.querySelector('.source-link');
      const sourceStyle = getComputedStyle(source);
      const sourceBox = source.getBoundingClientRect();
      return {
        openHeight: Math.round(open.height),
        openWidth: Math.round(open.width),
        sourceHeight: Math.round(sourceBox.height),
        sourceWidth: Math.round(sourceBox.width),
        sourceBg: sourceStyle.backgroundColor,
        sourceColor: sourceStyle.color,
      };
    });
    assert.equal(toolButtons.openHeight, 36);
    assert.ok(toolButtons.openWidth > 96, 'Open is wider than the old pill');
    assert.equal(toolButtons.sourceHeight, toolButtons.openHeight);
    assert.equal(toolButtons.sourceWidth, toolButtons.openWidth);
    assert.equal(toolButtons.sourceBg, 'rgba(0, 0, 0, 0)');
    assert.equal(toolButtons.sourceColor, 'rgb(245, 245, 245)');
    // Mobile <=700px places Open and Source side-by-side.
    const mobileToolPair = await page.locator('.tool-actions').first().evaluate(row => {
      const open = row.querySelector('.tool-launch').getBoundingClientRect();
      const source = row.querySelector('.source-link').getBoundingClientRect();
      return { sameRow: Math.abs(open.top - source.top) < 2, sideBySide: source.left > open.right };
    });
    assert.equal(mobileToolPair.sameRow, true, 'mobile Open and Source sit on the same row');
    assert.equal(mobileToolPair.sideBySide, true, 'mobile Source sits to the right of Open');
    // Companion guide link on CAP Evaluator.
    const capGuide = page.locator('#cap-evaluator .tool-guide a');
    assert.ok(await capGuide.isVisible());
    assert.equal(await capGuide.getAttribute('href'), '/blog/introducing-ca-gap-evaluator');
    assert.equal(await capGuide.textContent(), 'Read the walkthrough');
    // 2-line lookup-code at intermediate desktop (1080px, 1000px) and mobile (390px, 320px).
    for (const width of [1440, 1080, 1000, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const lookup = await page.locator('.lookup-code').evaluate(el => {
        const lines = [...el.querySelectorAll('.lookup-line')];
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
        return {
          count: lines.length,
          singleLine: lines.every(line => line.getBoundingClientRect().height <= lineHeight * 1.4),
          noOverflow: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.equal(lookup.count, 2, `lookup-code has 2 spans at ${width}`);
      assert.equal(lookup.singleLine, true, `lookup-code stays 2 lines without wrapping at ${width}`);
      assert.equal(lookup.noOverflow, true, `tools page does not overflow at ${width}`);
    }
    // :target indicator adds Frontier-yellow left bar without tinting .tool-row.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(base + '/tools#entra-token-lab');
    const targetState = await page.locator('#entra-token-lab').evaluate(el => {
      const style = getComputedStyle(el);
      const before = getComputedStyle(el, '::before');
      return {
        bg: style.backgroundColor,
        barWidth: before.width,
        barColor: before.backgroundColor,
      };
    });
    assert.equal(targetState.bg, 'rgba(0, 0, 0, 0)', 'targeted tool-row remains transparent');
    assert.equal(targetState.barWidth, '2px');
    assert.equal(targetState.barColor, 'rgb(247, 255, 0)');
    await page.setViewportSize({ width: 320, height: 1000 });
    for (const anchor of await page.locator('.tool-actions a').all()) assert.match(await anchor.getAttribute('href'), /^https:\/\//);
    for (const anchor of await page.locator('.tool-row a').all()) {
      assert.match(await anchor.getAttribute('rel'), /noopener/);
      assert.equal(await anchor.getAttribute('target'), '_blank');
      assert.match(await anchor.getAttribute('aria-label'), /opens in a new tab/);
    }
    await fs.writeFile(path.join(postsDirectory, 'another-post.md'), sample.replace('Entra Default Settings That You Should Change', 'A second field note').replace('2026-09-14', '2026-09-15')); // drop-in file should appear without restarting the server
    await page.goto(base);
    assert.match(await page.locator('#featured-title').textContent(), /A second field note/);
    assert.equal(await page.locator('.post-tile').count(), 2);
    assert.equal(await page.locator('.note-row').count(), 2);
    assert.equal(await page.locator('[data-figure], .figure-row').count(), 0);
    assert.equal(await page.locator('.feature-image').count(), 0);
    await fs.rm(path.join(postsDirectory, 'another-post.md'));
    await fs.rm(path.join(postsDirectory, 'entra-default-settings-that-you-should-change.md'));
    await page.reload();
    assert.ok(await page.getByText('A new chapter is on the way.').isVisible());
    const response = await page.goto(base + '/blog/missing');
    assert.equal(response.status(),404);
    assert.ok(await page.getByRole('link', {name:'Back to the blog'}).isVisible());
    const missingTag = await page.goto(base + '/blog/tag/not-a-real-tag');
    assert.equal(missingTag.status(), 404);
    assert.ok(await page.getByRole('heading', {name:'No notes under that tag.'}).isVisible());
    const consoleErrors = [];
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        window.__cspViolations.push({
          directive: event.violatedDirective,
          blocked: event.blockedURI,
          source: event.sourceFile || '',
          sample: event.sample || '',
        });
      });
    });
    for (const name of ['building-a-secure-agent-for-active-directory-work.md', 'evilginx-quickstart-guide.md']) {
      await fs.copyFile(path.join('content/posts', name), path.join(postsDirectory, name));
    }
    const readCodeStyles = () => page.evaluate(() => {
      const colorOf = selector => {
        const el = document.querySelector(selector);
        return el ? getComputedStyle(el).color : '';
      };
      const pre = document.querySelector('.prose pre[data-lang="powershell"]');
      const style = getComputedStyle(pre);
      const before = getComputedStyle(pre, '::before');
      const plain = document.querySelector('.prose code.language-markdown')?.closest('pre');
      const plainStyle = plain ? getComputedStyle(plain) : null;
      const plainBefore = plain ? getComputedStyle(plain, '::before') : null;
      const inline = document.querySelector('.prose p code');
      const inlineStyle = getComputedStyle(inline);
      const comment = pre.querySelector('.hljs-comment');
      return {
        paddingTop: style.paddingTop,
        paddingRight: style.paddingRight,
        paddingBottom: style.paddingBottom,
        paddingLeft: style.paddingLeft,
        color: style.color,
        background: style.backgroundColor,
        borderTopWidth: style.borderTopWidth,
        borderTopColor: style.borderTopColor,
        radius: style.borderTopLeftRadius,
        tabSize: style.tabSize,
        whiteSpace: style.whiteSpace,
        fontFamily: style.fontFamily,
        label: before.content,
        labelColor: before.color,
        cmdlet: colorOf('.prose pre[data-lang="powershell"] .hljs-built_in'),
        parameter: colorOf('.prose code.language-powershell .hljs-literal'),
        variable: colorOf('.prose code.language-powershell .hljs-variable'),
        string: colorOf('.prose code.language-powershell .hljs-string'),
        keyword: colorOf('.prose code.language-powershell .hljs-keyword'),
        comment: comment ? getComputedStyle(comment).color : '',
        commentStyle: comment ? getComputedStyle(comment).fontStyle : '',
        plainPadding: plainStyle ? [plainStyle.paddingTop, plainStyle.paddingRight, plainStyle.paddingBottom, plainStyle.paddingLeft].join(' ') : '',
        plainColor: plainStyle ? plainStyle.color : '',
        plainBackground: plainStyle ? plainStyle.backgroundColor : '',
        plainLabel: plainBefore ? plainBefore.content : '',
        plainLang: plain ? plain.getAttribute('data-lang') : 'missing',
        plainSpans: plain ? plain.querySelectorAll('span').length : -1,
        inlineColor: inlineStyle.color,
        inlinePadding: inlineStyle.padding,
        inlineBorder: inlineStyle.borderTopWidth,
        inlineBorderColor: inlineStyle.borderTopColor,
        inlineBackground: inlineStyle.backgroundColor,
      };
    });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(base + '/blog/building-a-secure-agent-for-active-directory-work');
    const adHeadings = await page.evaluate(() => {
      const read = id => {
        const style = getComputedStyle(document.getElementById(id));
        return {
          tag: document.getElementById(id).tagName,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          marginTop: style.marginTop,
          marginBottom: style.marginBottom,
          paddingTop: style.paddingTop,
          borderTopWidth: style.borderTopWidth,
        };
      };
      return {
        promoted: read('what-we-are-doing'),
        original: read('requirements'),
      };
    });
    assert.equal(adHeadings.promoted.tag, 'H2');
    assert.equal(adHeadings.promoted.fontSize, '23px');
    assert.equal(adHeadings.promoted.fontWeight, '400');
    assert.equal(adHeadings.promoted.lineHeight, '27.6px');
    assert.equal(adHeadings.promoted.marginTop, '46px');
    assert.equal(adHeadings.promoted.marginBottom, '17.25px');
    assert.equal(adHeadings.promoted.paddingTop, '0px');
    assert.equal(adHeadings.promoted.borderTopWidth, '0px');
    assert.equal(adHeadings.original.tag, 'H2');
    assert.equal(adHeadings.original.fontSize, '26px');
    assert.equal(adHeadings.original.borderTopWidth, '1px');
    const desktop = await readCodeStyles();
    assert.equal(desktop.paddingTop, '34px');
    assert.equal(desktop.paddingRight, '20px');
    assert.equal(desktop.paddingBottom, '20px');
    assert.equal(desktop.paddingLeft, '20px');
    assert.equal(desktop.color, 'rgb(230, 228, 222)');
    assert.equal(desktop.background, 'rgb(26, 25, 22)');
    assert.equal(desktop.borderTopWidth, '1px');
    assert.equal(desktop.borderTopColor, 'rgb(50, 48, 44)');
    assert.equal(desktop.radius, '5px');
    assert.equal(desktop.tabSize, '4');
    assert.equal(desktop.whiteSpace, 'pre');
    assert.match(desktop.fontFamily, /ui-monospace/);
    assert.match(desktop.fontFamily, /Consolas/);
    assert.equal(desktop.label, '"PowerShell"');
    assert.equal(desktop.labelColor, 'rgb(161, 161, 170)');
    assert.equal(desktop.cmdlet, 'rgb(247, 255, 0)');
    assert.equal(desktop.parameter, 'rgb(220, 214, 198)');
    assert.equal(desktop.variable, 'rgb(242, 211, 138)');
    assert.equal(desktop.string, 'rgb(191, 215, 154)');
    assert.equal(desktop.keyword, 'rgb(227, 166, 220)');
    assert.equal(desktop.comment, 'rgb(154, 149, 139)');
    assert.equal(desktop.commentStyle, 'italic');
    assert.equal(desktop.plainPadding, '20px 20px 20px 20px');
    assert.equal(desktop.plainColor, 'rgb(230, 228, 222)');
    assert.equal(desktop.plainBackground, 'rgb(26, 25, 22)');
    assert.equal(desktop.plainLabel, 'none');
    assert.equal(desktop.plainLang, null);
    assert.equal(desktop.plainSpans, 0);
    assert.equal(desktop.inlineColor, 'rgb(245, 245, 245)');
    assert.equal(desktop.inlinePadding, '1px 5px');
    assert.equal(desktop.inlineBorder, '1px');
    assert.equal(desktop.inlineBorderColor, 'rgb(50, 48, 44)');
    assert.equal(desktop.inlineBackground, 'rgb(38, 37, 33)');
    assert.equal(await page.locator('.prose').getAttribute('data-copyable-code'), 'true');
    const preCount = await page.locator('.prose pre').count();
    assert.ok(preCount > 0);
    assert.equal(await page.locator('.prose .code-block').count(), preCount);
    assert.equal(await page.locator('.prose .code-block .code-copy').count(), preCount);
    assert.equal(await page.locator('.prose .code-block pre[data-lang="powershell"]').first().evaluate(el => getComputedStyle(el, '::before').left), '14px');
    await page.evaluate(() => {
      window.__copiedText = null;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async text => { window.__copiedText = text; } },
      });
    });
    const firstBlock = page.locator('.prose .code-block').first();
    const expectedCode = await firstBlock.locator('pre code').textContent();
    await firstBlock.locator('.code-copy').click();
    assert.equal(await page.evaluate(() => window.__copiedText), expectedCode);
    assert.equal(await firstBlock.locator('.code-copy').textContent(), 'Copied');
    assert.match(await firstBlock.locator('[aria-live="polite"]').textContent(), /copied/i);
    for (const width of [700, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const mobile = await readCodeStyles();
      assert.equal(mobile.paddingTop, '30px', `labelled padding at ${width}`);
      assert.equal(mobile.paddingRight, '16px', `labelled padding at ${width}`);
      assert.equal(mobile.paddingBottom, '16px', `labelled padding at ${width}`);
      assert.equal(mobile.paddingLeft, '16px', `labelled padding at ${width}`);
      assert.equal(mobile.plainPadding, '16px 16px 16px 16px', `plain padding at ${width}`);
      assert.equal(mobile.cmdlet, 'rgb(247, 255, 0)', `cmdlet colour at ${width}`);
      assert.equal(mobile.plainColor, 'rgb(230, 228, 222)', `plain colour at ${width}`);
      assert.equal(mobile.plainSpans, 0, `plain spans at ${width}`);
      assert.equal(mobile.label, '"PowerShell"', `label at ${width}`);
    }
    const adCsp = await page.evaluate(() => window.__cspViolations || []);
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(base + '/blog/evilginx-quickstart-guide');
    const bash = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll('.prose pre[data-lang="bash"]')];
      const pre = blocks.find(block => block.querySelector('.hljs-built_in'));
      const style = getComputedStyle(pre);
      return {
        label: getComputedStyle(blocks[0], '::before').content,
        paddingTop: style.paddingTop,
        cmdlet: getComputedStyle(pre.querySelector('.hljs-built_in')).color,
      };
    });
    assert.equal(bash.label, '"Shell"');
    assert.equal(bash.paddingTop, '34px');
    assert.equal(bash.cmdlet, 'rgb(247, 255, 0)');
    assert.equal(await page.locator('.prose').getAttribute('data-copyable-code'), null);
    assert.equal(await page.locator('.prose .code-copy').count(), 0);
    assert.equal(await page.locator('.prose .code-block').count(), 0);
    const evilCsp = await page.evaluate(() => window.__cspViolations || []);
    await page.goto(base + '/blog/building-a-secure-agent-for-active-directory-work');
    const json = await page.evaluate(() => {
      const pre = document.querySelector('.prose pre[data-lang="json"]');
      return {
        label: getComputedStyle(pre, '::before').content,
        key: getComputedStyle(pre.querySelector('.hljs-attr')).color,
        string: getComputedStyle(pre.querySelector('.hljs-string')).color,
        punct: getComputedStyle(pre.querySelector('.hljs-punctuation')).color,
      };
    });
    assert.equal(json.label, '"JSON"');
    assert.equal(json.key, 'rgb(169, 195, 234)');
    assert.equal(json.string, 'rgb(191, 215, 154)');
    assert.equal(json.punct, 'rgb(181, 177, 168)');
    const adAgainCsp = await page.evaluate(() => window.__cspViolations || []);
    assert.deepEqual(adCsp, []);
    assert.deepEqual(evilCsp, []);
    assert.deepEqual(adAgainCsp, []);
    // The Ackee tracker is allowed by CSP but its CORS response rejects localhost.
    // That pair of console lines is pre-existing; anything else is a regression.
    const unexpectedConsole = consoleErrors.filter(message =>
      !message.includes('ackee-production-ebbc1874.up.railway.app/tracker.js') &&
      message !== 'Failed to load resource: net::ERR_FAILED'
    );
    assert.deepEqual(unexpectedConsole, []);
    assert.deepEqual(errors,[]);
    console.log('Blog, post, tools, newsroom navigation, responsive layouts, and folder refresh checks passed.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(postsDirectory, {recursive:true, force:true});
  }
})().catch(error => { console.error(error); process.exitCode=1; });
