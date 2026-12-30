// Blog markdown loading and HTTP routes for posts, tools, and newsroom assets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { loadPosts, parsePost, postPage, blogPage, SITE_ORIGIN, searchIndex, searchIndexScript, SITE_TOOLS, escapeHtml, collectTags, RETIRED_TAGS } from '../blog.js';
import { createAppServer } from '../server.js';
const source = (title, date = '2026-09-14', extra = '', body = '## Heading\n\n**Strong** and [safe](https://example.com).') => `---\ntitle: ${title}\ndescription: A test field note\ndate: ${date}\n${extra}---\n${body}`;
async function directory(t) { // temp posts folder, deleted after the test
  const dir = await mkdtemp(join(tmpdir(), 'nfs-posts-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  return dir;
}
test('field note labels use a vivid category color and the title hover matches the first tag', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'note.md'), source('Entra note', '2026-10-29', 'tags:\n  - Entra\n  - Security\n  - Microsoft\n'));
  const html = blogPage(await loadPosts(dir));
  assert.match(html, /data-topic-color="#a855f7"/);
  assert.match(html, /data-tag-color="#a855f7"[^>]*>Entra</);
  assert.match(html, /data-tag-color="#10b981"[^>]*>Security</);
  assert.match(html, /data-tag-color="#6366f1"[^>]*>Microsoft</);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.doesNotMatch(html, /#b7d4f2|#d4c6f2|#f2c6c6/);
});
test('posts load newest first, support Markdown, and reflect folder edits without a restart', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'first.md'), source('First', '2026-09-01'));
  await writeFile(join(dir, 'second.md'), source('Second'));
  let posts = await loadPosts(dir);
  assert.deepEqual(posts.map(p => p.slug), ['second', 'first']);
  assert.match(posts[0].html, /<h2 id="heading">Heading<a class="heading-anchor" href="#heading" aria-label="Link to Heading"><span aria-hidden="true">#<\/span><\/a><\/h2>/);
  assert.match(posts[0].html, /<strong>Strong<\/strong>/);
  await writeFile(join(dir, 'second.md'), source('Edited title'));
  posts = await loadPosts(dir);
  assert.equal(posts[0].title, 'Edited title');
  await rm(join(dir, 'second.md'));
  assert.equal((await loadPosts(dir)).length, 1);
});
test('drafts, malformed metadata, invalid dates and non-post files are excluded', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'draft.md'), source('Draft', '2026-09-14', 'draft: true\n'));
  await writeFile(join(dir, 'invalid.md'), 'no front matter');
  await writeFile(join(dir, 'bad-date.md'), source('Bad date', '2026-02-30'));
  await writeFile(join(dir, 'README.md'), source('Instructions')); // kebab-case slugs only; README.md is skipped
  await writeFile(join(dir, 'good.md'), source('Good'));
  assert.deepEqual((await loadPosts(dir)).map(p => p.slug), ['good']);
  assert.deepEqual(await loadPosts(join(dir, 'missing')), []);
});
test('Markdown escapes raw HTML and refuses executable links', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'safe.md'), source('Safe', '2026-09-14', '', '<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n<img src=x onerror=alert(1)>'));
  const [post] = await loadPosts(dir);
  assert.doesNotMatch(post.html, /<script|<img|href="javascript:/);
  assert.match(post.html, /&lt;script&gt;/);
});
test('Markdown code fences are syntax highlighted without exposing source HTML', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'shell.md'), source('Shell', '2026-09-14', '', '```bash\nprintf "hello"\n```'));
  const [post] = await loadPosts(dir);
  assert.match(post.html, /<pre class="hljs" data-lang="bash" tabindex="0"><code class="hljs language-bash">/);
  assert.match(post.html, /hljs-string/);
  assert.doesNotMatch(post.html, /<script/);
});
test('PowerShell fences are highlighted and labelled; plain fences stay untokenised', () => {
  const post = parsePost(source('Code', '2026-09-14', '', [
    '```powershell',
    'Get-ADUser -Filter "name" | Select-Object $user',
    '# keep this',
    'foreach ($a in $list) { }',
    '```',
    '',
    '```PowerShell',
    'Set-ADUser -Identity $user',
    '```',
    '',
    '```markdown',
    '- item',
    'file-<yyyy-MM-dd>.md',
    '```',
    '',
    '```text',
    'plain <tag>',
    '```',
    '',
    '```md',
    '## Title',
    '```',
    '',
    '```plaintext',
    'alpha',
    '```',
    '',
    '```plain',
    'alpha',
    '```',
    '',
    '```txt',
    'alpha',
    '```',
    '',
    '```',
    'unlabeled <b>nope</b>',
    '```',
    '',
    '<script>alert(1)</script>',
    '',
    '```bash',
    '<img src=x onerror=alert(1)>',
    '```',
  ].join('\n')), 'code');
  const powershell = [...post.html.matchAll(/<pre class="hljs" data-lang="powershell" tabindex="0"><code class="hljs language-powershell">([\s\S]*?)<\/code><\/pre>/g)];
  assert.equal(powershell.length, 2);
  assert.match(powershell[0][1], /<span class="hljs-built_in">Get-ADUser<\/span>/);
  assert.match(powershell[0][1], /<span class="hljs-built_in">Select-Object<\/span>/);
  assert.match(powershell[0][1], /<span class="hljs-literal">-Filter<\/span>/);
  assert.match(powershell[0][1], /<span class="hljs-variable">\$user<\/span>/);
  assert.match(powershell[0][1], /<span class="hljs-comment"># keep this<\/span>/);
  assert.match(powershell[0][1], /<span class="hljs-keyword">foreach<\/span>/);
  assert.match(powershell[1][1], /<span class="hljs-built_in">Set-ADUser<\/span>/);
  assert.match(powershell[1][1], /<span class="hljs-literal">-Identity<\/span>/);
  for (const lang of ['markdown', 'text', 'md', 'plaintext', 'plain', 'txt']) {
    const block = post.html.match(new RegExp(`<pre class="hljs" tabindex="0"><code class="hljs language-${lang}">([\\s\\S]*?)<\\/code><\\/pre>`));
    assert.ok(block, lang);
    assert.doesNotMatch(block[0], /data-lang/);
    assert.doesNotMatch(block[1], /<span/);
  }
  assert.match(post.html, /language-markdown">- item\nfile-&lt;yyyy-MM-dd&gt;\.md/);
  const unlabeled = post.html.match(/<pre class="hljs" tabindex="0"><code class="hljs">([\s\S]*?)<\/code><\/pre>/);
  assert.ok(unlabeled);
  assert.doesNotMatch(unlabeled[0], /data-lang/);
  assert.doesNotMatch(unlabeled[1], /<span/);
  assert.match(unlabeled[1], /&lt;b&gt;nope&lt;\/b&gt;/);
  assert.match(post.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const bash = post.html.match(/<pre class="hljs" data-lang="bash" tabindex="0"><code class="hljs language-bash">([\s\S]*?)<\/code><\/pre>/);
  assert.ok(bash);
  assert.match(bash[1], /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(post.html, /<script|<img|href="javascript:/);
});
test('HTTP serves blog, post, tools, newsroom and assets; drafts and arbitrary files stay private', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'published.md'), source('Published'));
  await writeFile(join(dir, 'draft.md'), source('Draft', '2026-09-14', 'draft: true\n'));
  const server = createAppServer({ postsDirectory:dir, service:{ getNews:async () => ({ articles:[], sources:[] }) } }); // stub news so this test never hits RSS
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/', '/index.html', '/blog', '/blog/', '/blog/published', '/blog/published/', '/tools', '/tools/', '/newsroom', '/newsroom/', '/favicon.ico', '/assets/favicon.ico', '/assets/favicon-32.png', '/assets/apple-touch-icon.png', '/assets/site.css', '/assets/site.js', '/assets/fonts/geist-latin.woff2', '/assets/fonts/geist-latin-italic.woff2', '/assets/new-frontier-security-logo.png', '/assets/mmc-logo.webp', '/assets/blog/entra-default-settings-header.jpg', '/assets/blog/entra-block-legacy-authentication.jpg', '/assets/blog/entra-user-default-permissions.jpg', '/assets/blog/entra-user-consent-settings.jpg', '/assets/blog/evilginx-quickstart-header.webp', '/assets/blog/entra-conditional-access-baselines-header.webp', '/assets/blog/entra-conditional-access-policy-list.webp', '/assets/blog/introducing-ca-gap-evaluator-header.webp', '/assets/blog/ca-gap-evaluator-heatmap.webp']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
  }
  for (const path of ['/assets/newsroom-logo.png', '/assets/toolbox-wordmark.png', '/assets/nfs-footer-mark.png', '/assets/notes-from-the-frontier.png']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  const home = await (await fetch(base)).text();
  assert.match(home, /href="\/blog\/published"/);
  assert.match(home, /<h1>Blog<\/h1>/);
  assert.doesNotMatch(home, /notes-from-the-frontier\.png/);
  assert.match(home, /Field notes and news from the new frontier of AI, Identity, and Cloud Security/);
  assert.doesNotMatch(home, /Identity, cloud, and the questions worth exploring/);
  assert.match(home, /id="nfs-search-index"/);
  assert.match(home, /"href":"\/blog\/published"/);
  assert.doesNotMatch(home, /\/blog\/draft/);
  const tools = await (await fetch(base + '/tools')).text();
  assert.match(tools, /id="nfs-search-index"/);
  assert.match(tools, /<h1>Toolbox<\/h1>/);
  assert.doesNotMatch(tools, /toolbox-wordmark\.png/);
  assert.doesNotMatch(tools, /THE TOOLBOX/);
  assert.doesNotMatch(tools, /Built to be useful/);
  assert.match(tools, />Toolbox<\/a>/);
  assert.doesNotMatch(tools, /Serious security/);
  assert.match(tools, /id="copilot-security-trail"/);
  assert.match(tools, /id="cap-evaluator"/);
  assert.match(tools, /Tools for working in the Identity and Cloud security space\./);
  assert.match(tools, /content="Explore CAP Evaluator, Copilot Security Trail, Passkey AAGUID Lookup, and Entra Token Lab\. Tools by Nate Hess\."/);
  assert.doesNotMatch(tools, /Entra Token Lab, tools by Nate Hess/);
  for (const tool of SITE_TOOLS) {
    const id = tool.href.split('#')[1];
    const card = tools.slice(tools.indexOf(`id="${id}"`));
    assert.ok(card.includes(`<h2>${escapeHtml(tool.title)}</h2><p>${escapeHtml(tool.description)}</p>`), tool.title);
  }
  assert.doesNotMatch(tools, /READY TO EXPLORE|01 \/ EVALUATE|02 \/ EXPLORE|03 \/ IDENTIFY|04 \/ TRACE/);
  assert.match(tools, /id="cap-evaluator"[\s\S]*id="copilot-security-trail"[\s\S]*id="passkey-aaguid-lookup"[\s\S]*id="entra-token-lab"/);
  assert.match(tools, /<h2>CAP Evaluator<\/h2>[\s\S]*<h2>Copilot Security Trail<\/h2>[\s\S]*<h2>Passkey AAGUID Lookup<\/h2>[\s\S]*<h2>Entra Token Lab<\/h2>/);
  assert.match(tools, /https:\/\/servicelogon.github.io\/copilot-security-trail\//);
  assert.match(tools, /https:\/\/servicelogon.github.io\/PasskeyLookup\//);
  assert.match(tools, /https:\/\/servicelogon.github.io\/CAP-Evaluator\//);
  assert.match(tools, /https:\/\/servicelogon.github.io\/entra-auth-flow-visualizer\//);
  assert.match(tools, /https:\/\/github\.com\/servicelogon\/CAP-Evaluator/);
  assert.match(tools, /https:\/\/github\.com\/servicelogon\/entra-auth-flow-visualizer/);
  assert.match(tools, /<p class="tool-guide"><a href="\/blog\/introducing-ca-gap-evaluator" target="_blank" rel="noopener" aria-label="Read the walkthrough \(opens in a new tab\)">Read the walkthrough<\/a><\/p>/);
  assert.match(tools, /<div class="lookup-code"><span class="lookup-line">xxxxxxxx-xxxx-xxxx<\/span><span class="lookup-line">-xxxx-xxxxxxxxxxxx<\/span><\/div>/);
  assert.match(tools, /"title":"Entra Token Lab","href":"\/tools#entra-token-lab"/);
  assert.match(tools, /aria-label="Hit the trail \(opens in a new tab\)"/);
  assert.match(tools, /aria-label="Meet your passkey \(opens in a new tab\)"/);
  assert.match(tools, /aria-label="Check the gaps \(opens in a new tab\)"/);
  assert.match(tools, /aria-label="Watch the flow \(opens in a new tab\)"/);
  assert.match(tools, /aria-label="Source on GitHub \(opens in a new tab\)"/);
  assert.doesNotMatch(tools, /rel="alternate"/);
  assert.doesNotMatch(tools, /BUILT BY NATE HESS/);
  assert.doesNotMatch(home, /BUILT BY NATE HESS/);
  const newsroom = await (await fetch(base + '/newsroom')).text();
  const tracker = `<script async src="https://ackee-production-ebbc1874.up.railway.app/tracker.js" integrity="sha384-MahfbWyul7id8VVEunLDKhK7LZM5PlwERwTGpSHiDSk2+juD4o8ajDo73XnSCmR0" crossorigin="anonymous" data-ackee-server="https://ackee-production-ebbc1874.up.railway.app" data-ackee-domain-id="c092ec75-5be1-48b8-af13-866b9f924b55" data-ackee-opts='{ "detailed": false, "ignoreLocalhost": true, "ignoreOwnVisits": true }'></script>`;
  const missing = await (await fetch(base + '/blog/missing')).text();
  for (const html of [home, tools, newsroom, missing]) {
    assert.equal(html.includes(tracker), true);
    assert.match(html, /<footer[\s\S]*<a href="\/privacy">Privacy<\/a>/);
  }
  const privacy = await fetch(base + '/privacy');
  assert.equal(privacy.status, 200);
  assert.equal(privacy.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(privacy.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(privacy.headers.get('content-security-policy-report-only'), null);
  assert.equal(privacy.headers.get('content-security-policy'), "default-src 'self'; script-src 'self' https://ackee-production-ebbc1874.up.railway.app/tracker.js; connect-src 'self' https://ackee-production-ebbc1874.up.railway.app/api; img-src 'self' https:; style-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'");
  assert.doesNotMatch(privacy.headers.get('content-security-policy'), /unsafe-inline/);
  assert.equal(privacy.headers.get('strict-transport-security'), 'max-age=86400');
  assert.equal(privacy.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=(), payment=()');
  assert.equal(privacy.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(privacy.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.doesNotMatch(newsroom, /\sstyle="|<style[\s>]/);
  assert.match(newsroom, /data-topic-color="#3b82f6"/);
  assert.doesNotMatch(newsroom, /Enable JavaScript to browse live news/);
  const privacyHtml = await privacy.text();
  assert.match(privacyHtml, /This site uses cookieless, self-hosted Ackee analytics\. It records page URLs and referrers\. Ackee doesn't store IP addresses or other personal identifiable information\. Those records are stored on the site's own infrastructure\./);
  assert.doesNotMatch(privacyHtml, /basic device and browser info|no personal data/);
  assert.match(privacyHtml, /<footer[\s\S]*<a href="\/privacy" aria-current="page">Privacy<\/a>/);
  assert.equal(privacyHtml.includes(tracker), true);
  assert.equal(newsroom.match(/<h1\b/g).length, 1);
  assert.match(newsroom, /<h1 class="page-title">Newsroom<\/h1>/);
  assert.match(newsroom, /<h2 id="section-title">Latest coverage<\/h2>/);
  assert.match(newsroom, /id="pulse-all-coverage"[^>]*>All coverage<\/button>/);
  assert.doesNotMatch(newsroom, /Front page|id="front-page"/);
  assert.doesNotMatch(newsroom, /BUILT BY NATE HESS/);
  assert.doesNotMatch(newsroom, /Go beyond the headline/);
  assert.match(newsroom, /Read the field notes/);
  assert.doesNotMatch(newsroom, /rel="alternate"/);
  assert.match(home, /rel="alternate" type="application\/rss\+xml" title="Notes from the Frontier" href="\/blog\/feed\.xml"/);
  for (const path of ['/blog/draft', '/blog/missing', '/blog/%2e%2e%2fserver', '/content/posts/published.md', '/blog.js', '/assets/../package.json']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }
  const missingPage = await fetch(base + '/contact');
  assert.equal(missingPage.status, 404);
  assert.equal(missingPage.headers.get('cache-control'), 'no-store');
  const missingPageHtml = await missingPage.text();
  assert.match(missingPageHtml, /This trail ends here/);
  assert.match(missingPageHtml, /<meta name="robots" content="noindex">/);
  for (const path of ['/assets/missing.js', '/api/missing']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), 'Not found', path);
  }
  assert.equal(await (await fetch(base + '/blog/published', {method:'HEAD'})).text(), ''); // HEAD must not return a body
  assert.equal((await fetch(base + '/tools', {method:'POST'})).status, 405);
  await rm(join(dir, 'published.md'));
  assert.match(await (await fetch(base)).text(), /A new chapter is on the way/);
});
function rawGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}
test('tag pages, sitemap, social tags, and cache headers', async t => {
  if (process.env.NODE_ENV === 'production') assert.match(SITE_ORIGIN, /^https:\/\/[^/]+$/);
  else assert.match(SITE_ORIGIN, /^$|^https?:\/\/[^/]+$/);
  const dir = await directory(t);
  await writeFile(join(dir, 'published.md'), source('Published', '2026-09-14', 'tags:\n  - Identity\n  - Cloud Security\nimage: /assets/blog/entra-default-settings-header.jpg\nimageAlt: Header\n'));
  await writeFile(join(dir, 'notes.md'), source('Notes', '2026-09-01', 'tags: [Notes]\n'));
  await writeFile(join(dir, 'draft.md'), source('Draft', '2026-09-20', 'draft: true\ntags: [Secret]\n'));
  await writeFile(join(dir, 'marked.md'), source('Marked', '2026-08-01', 'tags:\n  - "<script>"\n'));
  const server = createAppServer({ postsDirectory: dir, siteOrigin: 'https://nfs.example/', service: { getNews: async () => ({ articles: [], sources: [], updatedAt: null }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const home = await (await fetch(base)).text();
  assert.match(home, /<a class="tag" data-tag-color="#a855f7" href="\/blog\/tag\/identity">Identity<\/a>/);
  assert.match(home, /<a class="tag" data-tag-color="#3b82f6" href="\/blog\/tag\/cloud-security">Cloud Security<\/a>/);
  assert.match(home, /<a class="tag" data-tag-color="#6366f1" href="\/blog\/tag\/script">&lt;script&gt;<\/a>/);
  assert.doesNotMatch(home, /\sstyle="/);
  assert.doesNotMatch(home, /<a class="tag"[^>]*>\s*<script>/);
  assert.match(home, /rel="canonical" href="https:\/\/nfs\.example\/"/);
  assert.match(home, /rel="icon" href="\/favicon\.ico" sizes="any"/);
  assert.match(home, /rel="icon" type="image\/png" sizes="32x32" href="\/assets\/favicon-32\.png\?v=[a-f0-9]{12}"/);
  assert.match(home, /rel="apple-touch-icon" sizes="180x180" href="\/assets\/apple-touch-icon\.png\?v=[a-f0-9]{12}"/);
  assert.match(home, /class="brand-logo" src="\/assets\/new-frontier-security-logo\.png\?v=[a-f0-9]{12}" width="837" height="349"/);
  assert.doesNotMatch(home, /theme-toggle|theme\.js|Switch to light mode|data-theme/);
  assert.match(home, /property="og:image" content="https:\/\/nfs\.example\/assets\/blog\/sized\/entra-default-settings-header-1400\.webp\?v=[a-f0-9]{12}"/);
  assert.match(home, /name="twitter:card" content="summary_large_image"/);
  assert.equal((await fetch(base)).headers.get('cache-control'), 'no-cache');
  const post = await (await fetch(base + '/blog/published')).text();
  assert.match(post, /<ul class="post-tags">.*href="\/blog\/tag\/identity"/s);
  assert.match(post, /data-tag-color="#a855f7"/);
  assert.doesNotMatch(post, /\sstyle="/);
  assert.match(post, /property="og:type" content="article"/);
  assert.match(post, /property="og:image" content="https:\/\/nfs\.example\/assets\/blog\/sized\/entra-default-settings-header-1400\.webp\?v=[a-f0-9]{12}"/);
  assert.match(post, /rel="canonical" href="https:\/\/nfs\.example\/blog\/published"/);
  assert.match(post, /rel="alternate" type="application\/rss\+xml" title="Notes from the Frontier" href="https:\/\/nfs\.example\/blog\/feed\.xml"/);
  assert.match(post, /<time datetime="2026-09-14">September 14, 2026<\/time>/);
  const notes = await (await fetch(base + '/blog/notes')).text();
  assert.match(notes, /property="og:image" content="https:\/\/nfs\.example\/assets\/share\/site\.png\?v=[a-f0-9]{12}"/);
  assert.match(post, /property="og:image:alt" content="Header"/);
  const cards = { newsroom: 'newsroom', tools: 'toolbox', about: 'site', privacy: 'site' };
  for (const [path, card] of Object.entries(cards)) {
    const image = (await (await fetch(`${base}/${path}`)).text()).match(/property="og:image" content="https:\/\/nfs\.example(\/assets\/share\/([a-z]+)\.png\?v=[a-f0-9]{12})"/);
    assert.equal(image?.[2], card, path);
    const png = Buffer.from(await (await fetch(base + image[1])).arrayBuffer());
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], `${card} card size`);
  }
  const tag = await fetch(base + '/blog/tag/identity');
  assert.equal(tag.status, 200);
  assert.equal(tag.headers.get('cache-control'), 'no-cache');
  const tagHtml = await tag.text();
  assert.match(tagHtml, /<h1>Identity<\/h1>/);
  assert.match(tagHtml, /href="\/blog\/published"/);
  assert.doesNotMatch(tagHtml, /href="\/blog\/notes"/);
  assert.match(tagHtml, /rel="canonical" href="https:\/\/nfs\.example\/blog\/tag\/identity"/);
  const redirected = await fetch(base + '/blog/tag/Cloud%20Security', { redirect: 'manual' });
  assert.equal(redirected.status, 301);
  assert.equal(redirected.headers.get('location'), '/blog/tag/cloud-security');
  const missingTag = await fetch(base + '/blog/tag/secret');
  assert.equal(missingTag.status, 404);
  assert.equal(missingTag.headers.get('cache-control'), 'no-store');
  assert.match(await missingTag.text(), /No notes under that tag/);
  assert.equal((await fetch(base + '/blog/tag/!!!')).status, 404);
  const tools = await (await fetch(base + '/tools')).text();
  assert.match(tools, /property="og:title" content="Toolbox — New Frontier Security"/);
  assert.match(tools, /rel="canonical" href="https:\/\/nfs\.example\/tools"/);
  const newsroom = await (await fetch(base + '/newsroom')).text();
  assert.match(newsroom, /property="og:title" content="New Frontier Security — Newsroom"/);
  assert.match(newsroom, /rel="canonical" href="https:\/\/nfs\.example\/newsroom"/);
  assert.match(newsroom, /id="nfs-search-index"/);
  assert.match(newsroom, /"href":"\/blog\/published"/);
  assert.match(newsroom, /"tags":\["Identity","Cloud Security"\]/);
  assert.match(newsroom, /"href":"\/blog\/tag\/cloud-security","description":"Tag archive"/);
  assert.match(searchIndexScript([{ slug: 'x', title: '<script>', description: 'note' }]), /\\u003cscript>/);
  assert.match(newsroom, /name="twitter:card" content="summary_large_image"/);
  assert.match(newsroom, /rel="icon" type="image\/png" sizes="32x32" href="\/assets\/favicon-32\.png\?v=[a-f0-9]{12}"/);
  assert.match(newsroom, /rel="apple-touch-icon" sizes="180x180" href="\/assets\/apple-touch-icon\.png\?v=[a-f0-9]{12}"/);
  assert.match(post, /rel="icon" href="\/favicon\.ico"/);
  assert.match(tagHtml, /rel="apple-touch-icon"/);
  assert.match(tools, /rel="icon" type="image\/png" sizes="32x32"/);
  const sitemap = await fetch(base + '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
  assert.equal(sitemap.headers.get('cache-control'), 'no-cache');
  const xml = await sitemap.text();
  for (const loc of ['https://nfs.example/</loc>', 'https://nfs.example/newsroom', 'https://nfs.example/tools', 'https://nfs.example/about', 'https://nfs.example/privacy', 'https://nfs.example/blog/published', 'https://nfs.example/blog/notes', 'https://nfs.example/blog/tag/identity', 'https://nfs.example/blog/tag/cloud-security', 'https://nfs.example/blog/tag/notes']) {
    assert.match(xml, new RegExp(loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.doesNotMatch(xml, /secret|draft/);
  assert.match(xml, /<lastmod>2026-09-14<\/lastmod>/);
  const robots = await fetch(base + '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/nfs\.example\/sitemap\.xml\n/);
  const feed = await fetch(base + '/blog/feed.xml');
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type'), /rss\+xml/);
  assert.equal(feed.headers.get('cache-control'), 'no-cache');
  const rss = await feed.text();
  assert.match(rss, /<rss version="2.0" xmlns:atom="http:\/\/www.w3.org\/2005\/Atom">/);
  assert.match(rss, /<atom:link href="https:\/\/nfs\.example\/blog\/feed\.xml" rel="self" type="application\/rss\+xml"\/>/);
  assert.match(rss, /<lastBuildDate>[^<]+<\/lastBuildDate>/);
  assert.match(rss, /<title>Published<\/title>/);
  assert.match(rss, /<link>https:\/\/nfs\.example\/blog\/published<\/link>/);
  assert.match(rss, /<pubDate>[^<]*14 Sep 2026/);
  assert.match(rss, /<enclosure url="https:\/\/nfs\.example\/assets\/blog\/sized\/entra-default-settings-header-1400\.webp" length="\d+" type="image\/webp"\/>/);
  assert.doesNotMatch(rss, /Draft|Secret/);
  const feedBr = await rawGet(base + '/blog/feed.xml', { 'Accept-Encoding': 'br' });
  assert.equal(feedBr.status, 200);
  assert.equal(feedBr.headers['content-encoding'], 'br');
  assert.match(brotliDecompressSync(feedBr.body).toString('utf8'), /<atom:link /);
  assert.doesNotMatch(await (await fetch(base + '/newsroom')).text(), /\/blog\/feed\.xml/);
  const cssHref = home.match(/\/assets\/site\.css\?v=([a-f0-9]{12})/);
  assert.ok(cssHref);
  const versioned = await fetch(base + cssHref[0]);
  const preload = home.match(/rel="preload" href="([^"]+)" as="font"/);
  assert.match(preload[1], /\?v=[a-f0-9]{12}$/);
  assert.ok((await versioned.clone().text()).includes(`url(${preload[1]})`), 'preload and stylesheet must name the same font URL');
  assert.equal(versioned.status, 200);
  assert.equal(versioned.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const unversioned = await fetch(base + '/assets/site.css');
  assert.equal(unversioned.headers.get('cache-control'), 'public, max-age=300');
  const staleVersion = await fetch(base + '/assets/site.css?v=deadbeef0000');
  assert.equal(staleVersion.status, 200);
  assert.equal(staleVersion.headers.get('cache-control'), 'public, max-age=300');
  const gzip = await rawGet(base + '/assets/site.css?v=' + cssHref[1], { 'Accept-Encoding': 'gzip' });
  assert.equal(gzip.status, 200);
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.match(gzip.headers.vary, /Accept-Encoding/);
  assert.match(gzip.headers['cache-control'], /immutable/);
  const css = gunzipSync(gzip.body).toString('utf8');
  assert.match(css, /--accent/);
  assert.match(css, /font-family: Geist;/);
  assert.match(css, /--sans:Geist,system-ui/);
  assert.doesNotMatch(css, /Georgia|--serif/);
  assert.match(css, /\.command-palette-option:focus-visible \{ background:var\(--hover\); \}/);
  assert.match(gunzipSync(gzip.body).toString('utf8'), /\.prose table \{ display:block; max-width:760px; overflow-x:auto; border-collapse:collapse; font-size:16px; margin:28px auto; \}/);
  const brotli = await rawGet(base + '/', { 'Accept-Encoding': 'br' });
  assert.equal(brotli.headers['content-encoding'], 'br');
  assert.match(brotliDecompressSync(brotli.body).toString('utf8'), /Identity/);
  const image = await rawGet(base + '/assets/new-frontier-security-logo.png', { 'Accept-Encoding': 'gzip, br' });
  assert.equal(image.headers['content-encoding'], undefined);
  assert.match(image.headers['content-type'], /image\/png/);
  const api = await fetch(base + '/api/news');
  assert.equal(api.status, 200);
  assert.equal(api.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  const rejected = await fetch(base + '/api/news?url=http://localhost');
  assert.equal(rejected.status, 400);
  assert.equal(rejected.headers.get('cache-control'), 'no-store');
  const failing = createAppServer({ postsDirectory: dir, service: { getNews: async () => { throw new Error('offline'); } } });
  await new Promise(resolve => failing.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => failing.close(resolve)));
  const failed = await fetch(`http://127.0.0.1:${failing.address().port}/api/news`);
  assert.equal(failed.status, 500);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
});

test('contents anchors remain unique for repeated headings and overlapping slugs', () => {
  const post = parsePost(source('Anchors', '2026-09-14', '', '## Identity\n\n## Identity\n\n## Identity-2'), 'anchors');
  assert.equal(new Set(post.toc.map(item => item.id)).size, 3);
  for (const item of post.toc) {
    assert.ok(post.html.includes(`id="${item.id}"`));
    assert.match(post.html, new RegExp(`href="#${item.id}" class="heading-anchor"|class="heading-anchor" href="#${item.id}"`));
  }
});

test('obsidian callouts keep their words and leave real quotations as pull quotes', () => {
  const post = parsePost(source('Callouts', '2026-09-14', '', [
    '>[!note] NOTE',
    '>This looks like a **LOT** of work.',
    '',
    '> [!tip] A **tools** folder.',
    '',
    '> [!warning]',
    '> Watch the edge.',
    '',
    '> [!tip]- Folded title',
    '',
    '> A real quotation.',
    '',
    '> [!note] <script>alert(1)</script>',
  ].join('\n')), 'callouts');
  const note = post.html.match(/<aside class="callout" data-callout="note">[\s\S]*?<\/aside>/g);
  assert.equal(note.length, 2);
  assert.match(note[0], /class="callout-title-inner">NOTE</);
  assert.match(note[0], /class="callout-content"[\s\S]*<strong>LOT<\/strong>/);
  const tip = post.html.match(/<aside class="callout" data-callout="tip">[\s\S]*?<\/aside>/g);
  assert.equal(tip.length, 2);
  assert.match(tip[0], /A <strong>tools<\/strong> folder\./);
  assert.doesNotMatch(tip[0], /callout-content/);
  assert.match(post.html, /data-callout="warning"[\s\S]*class="callout-title-inner">Warning</);
  assert.match(post.html, /Watch the edge\./);
  assert.match(tip[1], /Folded title/);
  assert.doesNotMatch(tip[1], /\[!tip\]|-\s*Folded/);
  assert.match(post.html, /<blockquote>\n<p>A real quotation\.<\/p>\n<\/blockquote>/);
  assert.equal((post.html.match(/<blockquote>/g) || []).length, 1);
  assert.doesNotMatch(post.html, /<script>/);
  assert.match(note[1], /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('callouts survive nested empty bodies, escaped titles, and prototype type names', () => {
  const nested = parsePost(source('Nested', '2026-09-14', '', '> [!note] Outer\n> > [!tip]\n'), 'nested');
  assert.match(nested.html, /data-callout="note"[\s\S]*callout-title-inner">Outer</);
  assert.match(nested.html, /data-callout="tip"[\s\S]*callout-title-inner">Tip</);
  assert.doesNotMatch(nested.html, /callout-content">\s*<\/div>/);
  const emptyOuter = parsePost(source('Empty', '2026-09-14', '', '> [!note]\n> > [!tip]\n'), 'empty');
  assert.match(emptyOuter.html, /callout-title-inner">Note</);
  assert.match(emptyOuter.html, /callout-title-inner">Tip</);
  const escaped = parsePost(source('Escaped', '2026-09-14', '', '> [!note] &lt;b&gt;\n> kept\n'), 'escaped');
  assert.match(escaped.html, /callout-title-inner">&lt;b&gt;</);
  assert.match(escaped.html, /<p>kept<\/p>/);
  assert.doesNotMatch(escaped.html, /<b>/);
  const named = parsePost(source('Named', '2026-09-14', '', '> [!constructor]\n> body\n\n> [!toString]\n> also\n'), 'named');
  assert.match(named.html, /data-callout="constructor"[\s\S]*callout-title-inner">Constructor</);
  assert.match(named.html, /data-callout="tostring"[\s\S]*callout-title-inner">Tostring</);
  assert.match(named.html, /<svg viewBox="0 0 24 24"/);
  assert.doesNotMatch(named.html, /undefined|native code/);
});

test('inline figures wait and the hero image stays eager', () => {
  const post = parsePost(source('Images', '2026-09-14', 'image: /assets/blog/entra-default-settings-header.jpg\nimageAlt: Header\n', '![Diagram](/assets/blog/entra-block-legacy-authentication.jpg)\n'), 'images');
  assert.match(post.html, /<img src="\/assets\/blog\/entra-block-legacy-authentication\.jpg" alt="Diagram" loading="lazy" decoding="async" width="1100" height="774" srcset="\/assets\/blog\/sized\/entra-block-legacy-authentication-320\.webp 320w, /);
  const html = postPage(post, { posts: [post] });
  assert.match(html, /class="post-hero"><img src="\/assets\/blog\/entra-default-settings-header\.jpg" alt="Header" loading="eager" fetchpriority="high" decoding="async" width="2048" height="1365" srcset="/);
  assert.match(html, /<time datetime="2026-09-14">September 14, 2026<\/time>/);
});

test('posts name the author and carry article data', async () => {
  const post = parsePost(source('A </script> title', '2026-09-14', 'author: Nate Hess\ntags: [Identity]\nimage: /assets/blog/byod-hero.jpg\n'), 'a-title');
  const html = postPage(post, { origin: 'https://nfs.example' });
  const json = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1];
  const parsed = JSON.parse(json);
  const data = (parsed['@graph'] || [parsed]).find(node => node['@type'] === 'BlogPosting');
  assert.equal(data.headline, 'A </script> title');
  assert.equal(data.datePublished, '2026-09-14');
  assert.equal(data.url, 'https://nfs.example/blog/a-title');
  assert.deepEqual(data.image, ['https://nfs.example/assets/blog/sized/byod-hero-960.webp']);
  assert.equal(data.dateModified, '2026-09-14');
  assert.equal(data.author.url, 'https://nfs.example/about');
  assert.match(html, /By <a href="\/about" rel="author">Nate Hess<\/a>/);
  const guest = postPage(parsePost(source('Guest', '2026-09-14', 'author: Someone Else\n'), 'guest'), {});
  assert.match(guest, /By Someone Else</);
  assert.doesNotMatch(guest, /rel="author"/);
});

test('published posts share one byline and a small set of tags, and retired tag pages redirect', async t => {
  const posts = await loadPosts(new URL('../content/posts', import.meta.url).pathname);
  assert.deepEqual([...new Set(posts.map(post => post.author))], ['Nate Hess']);
  const live = new Set(collectTags(posts).map(tag => tag.slug));
  for (const [from, to] of RETIRED_TAGS) {
    assert.equal(live.has(from), false, `${from} is in use again; remove it from RETIRED_TAGS`);
    assert.ok(live.has(to), `${from} redirects to ${to}, which no post uses`);
  }
  const server = createAppServer({ service: { getNews: async () => ({ articles: [], sources: [], updatedAt: null }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const retired = await fetch(`${base}/blog/tag/entra`, { redirect: 'manual' });
  assert.equal(retired.status, 301);
  assert.equal(retired.headers.get('location'), '/blog/tag/microsoft-entra');
  const about = await (await fetch(`${base}/about`)).text();
  assert.match(about, /<h1>About<\/h1>/);
  assert.match(about, /href="\/about" aria-current="page"/);
  assert.match(about, /independent collection of field notes, news, and tools covering security concepts across Identity, Cloud, and AI\. This is a place where I’ll be sharing the things I’ve learned along my journey\. <span class="about-signature">- Nate Hess<\/span>/);
  for (const [label, href] of [['GitHub', 'https://github.com/servicelogon'], ['Medium', 'https://medium.com/@nateahess'], ['X', 'https://x.com/servicelogon']]) {
    assert.ok(about.includes(`href="${href}" target="_blank" rel="me noopener noreferrer" title="${label}" aria-label="${label} (opens in a new tab)"><svg`), label);
  }
});

test('related notes fall back to the two newest other posts when tags do not overlap', () => {
  const current = parsePost(source('Current', '2026-09-14', 'tags: [Unique]\n'), 'current');
  const older = parsePost(source('Older', '2026-09-01', 'tags: [Other]\n'), 'older');
  const newer = parsePost(source('Newer', '2026-09-20', 'tags: [Else]\n'), 'newer');
  const newest = parsePost(source('Newest', '2026-09-21', 'tags: [Else]\n'), 'newest');
  const fallback = postPage(current, { posts: [newest, newer, current, older] });
  assert.match(fallback, /Continue exploring/);
  assert.match(fallback, /href="\/blog\/newest"/);
  assert.match(fallback, /href="\/blog\/newer"/);
  assert.doesNotMatch(fallback, /href="\/blog\/older"/);
  const shared = parsePost(source('Shared', '2026-08-01', 'tags: [Unique]\n'), 'shared');
  const tagged = postPage(current, { posts: [newest, current, shared] });
  assert.match(tagged, /href="\/blog\/shared"/);
  assert.doesNotMatch(tagged, /href="\/blog\/newest"/);
  assert.doesNotMatch(postPage(current, { posts: [current] }), /Continue exploring/);
});

test('published notes highlight PowerShell, JSON, and bash, and leave markdown and text plain', async () => {
  const posts = await loadPosts(join(dirname(fileURLToPath(import.meta.url)), '../content/posts'));
  const ad = posts.find(item => item.slug === 'building-a-secure-agent-for-active-directory-work');
  const evil = posts.find(item => item.slug === 'evilginx-quickstart-guide');
  assert.equal(ad.copyableCode, true);
  assert.equal(evil.copyableCode, false);
  assert.equal(ad.html.match(/data-lang="powershell"/g).length, 24);
  assert.match(ad.html, /<span class="hljs-built_in">Get-KdsRootKey<\/span>/);
  assert.match(ad.html, /<span class="hljs-built_in">New-ADServiceAccount<\/span>/);
  const markdown = ad.html.match(/<pre class="hljs" tabindex="0"><code class="hljs language-markdown">([\s\S]*?)<\/code><\/pre>/);
  assert.ok(markdown);
  assert.doesNotMatch(markdown[0], /data-lang/);
  assert.doesNotMatch(markdown[1], /<span/);
  const text = ad.html.match(/<pre class="hljs" tabindex="0"><code class="hljs language-text">([\s\S]*?)<\/code><\/pre>/);
  assert.ok(text);
  assert.doesNotMatch(text[0], /data-lang/);
  assert.doesNotMatch(text[1], /<span/);
  assert.equal(ad.html.match(/data-lang="json"/g).length, 3);
  assert.equal(evil.html.match(/data-lang="bash"/g).length, 12);
  assert.doesNotMatch(ad.html + evil.html, /data-lang="(?:markdown|text|plaintext|plain|txt|md)"/);
});

test('published posts include the CA Gap Evaluator note in the blog and search index', async () => {
  const posts = await loadPosts(join(dirname(fileURLToPath(import.meta.url)), '../content/posts'));
  const post = posts.find(item => item.slug === 'introducing-ca-gap-evaluator');
  assert.ok(post);
  assert.equal(post.draft, false);
  assert.equal(post.title, 'Introducing CA Gap Evaluator');
  assert.equal(post.image, '/assets/blog/conditional-access-gap-evaluator.jpg');
  assert.match(post.html, /src="\/assets\/blog\/ca-gap-evaluator-heatmap\.webp"/);
  assert.match(post.html, /loading="lazy" decoding="async"/);
  assert.match(post.html, /https:\/\/servicelogon\.github\.io\/CAP-Evaluator\//);
  assert.match(post.html, /https:\/\/github\.com\/servicelogon\/CAP-Evaluator/);
  assert.doesNotMatch(post.html, /<h1/);
  assert.ok(searchIndex(posts).posts.some(item => item.href === '/blog/introducing-ca-gap-evaluator'));
});

test('copyableCode frontmatter defaults to false and opts in on postPage; blogPage surfaces quiet RSS link', () => {
  const defaultPost = parsePost(source('Default', '2026-09-14', '', '```bash\necho hi\n```'), 'default-post');
  const optedOut = parsePost(source('Opted Out', '2026-09-14', 'copyableCode: false\n', '```bash\necho hi\n```'), 'opted-out');
  const nonBool = parsePost(source('Non Bool', '2026-09-14', 'copyableCode: yes\n', '```bash\necho hi\n```'), 'non-bool');
  const optedIn = parsePost(source('Opted In', '2026-09-14', 'copyableCode: true\n', '```powershell\nGet-ADUser\n```'), 'opted-in');
  assert.equal(defaultPost.copyableCode, false);
  assert.equal(optedOut.copyableCode, false);
  assert.equal(nonBool.copyableCode, false);
  assert.equal(optedIn.copyableCode, true);
  assert.doesNotMatch(postPage(defaultPost), /data-copyable-code/);
  assert.doesNotMatch(postPage(optedOut), /data-copyable-code/);
  assert.doesNotMatch(postPage(nonBool), /data-copyable-code/);
  assert.match(postPage(optedIn), /<div class="prose" data-copyable-code="true">/);
  const home = blogPage([optedIn]);
  assert.match(home, /class="page-intro blog-intro"[\s\S]*<a class="rss-link" href="\/blog\/feed\.xml">RSS<\/a>/);
  assert.doesNotMatch(home, /class="footer-nav"[\s\S]*\/blog\/feed\.xml/);
});

test('asset versioning leaves title and description text unchanged', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'asset-text.md'), source('/assets/site.js', '2026-09-14', 'description: /assets/site.css\n'));
  const server = createAppServer({ postsDirectory: dir, siteOrigin: 'https://nfs.example', service: { getNews: async () => ({ articles: [], sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const html = await (await fetch(`http://127.0.0.1:${server.address().port}/blog/asset-text`)).text();
  assert.match(html, /<h1>\/assets\/site\.js<\/h1>/);
  assert.match(html, /name="description" content="\/assets\/site\.css"/);
  assert.match(html, /property="og:description" content="\/assets\/site\.css"/);
  assert.match(html, /"headline":"\/assets\/site\.js"/);
  assert.match(html, /"description":"\/assets\/site\.css"/);
  assert.match(html, /"logo":\{"@type":"ImageObject","url":"https:\/\/nfs\.example\/assets\/new-frontier-security-logo\.png\?v=[a-f0-9]{12}"\}/);
});

test('blog lists send sized copies, and an image without copies falls back to the original', () => {
  const post = (slug, date, image) => parsePost(`---\ntitle: ${slug}\ndescription: d\ndate: ${date}\nimage: ${image}\n---\nBody`, slug);
  const html = blogPage([
    post('lead', '2026-12-02', '/assets/blog/entra-default-settings.jpg'),
    post('row', '2026-12-01', '/assets/blog/byod-hero.jpg'),
    post('new', '2026-11-30', '/assets/blog/not-sized-yet.jpg'),
  ]);
  const [lead, row, added] = [...html.matchAll(/class="note-media"[^>]*>(<img[^>]*>)/g)].map(match => match[1]);
  assert.match(lead, /fetchpriority="high"/);
  assert.doesNotMatch(lead, /loading="lazy"/);
  assert.match(row, /loading="lazy".*width="1024" height="682" srcset="[^"]*byod-hero-320\.webp 320w.*sizes="[^"]*148px"/);
  assert.equal(added, '<img src="/assets/blog/not-sized-yet.jpg" alt="" loading="lazy" decoding="async">');
});

test('stylesheets map tag and topic color data attributes onto the existing custom properties', async () => {
  const { readFile } = await import('node:fs/promises');
  const { TOPICS, categoryColor } = await import('../assets/news-topics.js');
  const css = await readFile(new URL('../assets/site.css', import.meta.url), 'utf8');
  const newsroomCss = await readFile(new URL('../assets/newsroom.css', import.meta.url), 'utf8');
  const colors = new Set([...TOPICS.map(topic => topic.color), categoryColor('UnknownLabelXYZ'), categoryColor('')]);
  for (const hex of colors) {
    assert.match(css, new RegExp(`\\[data-tag-color="${hex}"\\][^}]*--tag-color:${hex}`));
    assert.match(css, new RegExp(`\\[data-topic-color="${hex}"\\][^}]*--topic-color:${hex}`));
  }
  assert.match(newsroomCss, /@media\s*\(scripting:\s*none\)\s*\{[^}]*#coverage-pulse[^}]*display:\s*none/);
  assert.doesNotMatch(newsroomCss, /@media\s*\(scripting:\s*none\)\s*\{[^}]*#feed[^}]*display:\s*none/);
});

test('security.txt is plain text with a contact URL and an expiry about a year out', async t => {
  const server = createAppServer({ service: { getNews: async () => ({ articles: [], sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/.well-known/security.txt`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/plain/);
  const body = await response.text();
  assert.match(body, /^Contact: https:\/\/github\.com\/servicelogon\/NFS-Newsroom\/security\/advisories\/new$/m);
  const expires = body.match(/^Expires: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)$/m);
  assert.ok(expires, body);
  const delta = Date.parse(expires[1]) - Date.now();
  assert.ok(delta > 300 * 24 * 60 * 60 * 1000 && delta < 400 * 24 * 60 * 60 * 1000, expires[1]);
});

test('home, about, newsroom, tools, privacy, and tag pages emit absolute JSON-LD and breadcrumbs', async t => {
  const dir = await directory(t);
  await writeFile(join(dir, 'published.md'), source('Published', '2026-09-14', 'tags:\n  - Identity\nupdated: 2026-10-01\nimage: /assets/blog/entra-default-settings-header.jpg\n'));
  const server = createAppServer({ postsDirectory: dir, siteOrigin: 'https://nfs.example', service: { getNews: async () => ({ articles: [], sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const pages = [
    ['/', 'Blog'],
    ['/about', 'Person'],
    ['/newsroom', 'CollectionPage'],
    ['/tools', 'CollectionPage'],
    ['/privacy', 'WebPage'],
    ['/blog/tag/identity', 'CollectionPage'],
  ];
  for (const [path, type] of pages) {
    const html = await (await fetch(base + path)).text();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(match => JSON.parse(match[1]));
    assert.ok(blocks.length, path);
    const graph = blocks.flatMap(block => block['@graph'] || [block]);
    assert.ok(graph.some(node => node['@type'] === type), `${path} ${type}`);
    const crumbs = graph.find(node => node['@type'] === 'BreadcrumbList');
    assert.ok(crumbs, `${path} breadcrumbs`);
    assert.ok(crumbs.itemListElement.every(item => /^https:\/\/nfs\.example\//.test(item.item)), path);
  }
  const about = JSON.parse((await (await fetch(base + '/about')).text()).match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const aboutGraph = about['@graph'] || [about];
  assert.equal(aboutGraph.find(node => node['@type'] === 'Person').name, 'Nate Hess');
  const postHtml = await (await fetch(base + '/blog/published')).text();
  const postData = JSON.parse(postHtml.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
  const posting = (postData['@graph'] || [postData]).find(node => node['@type'] === 'BlogPosting');
  assert.equal(posting.dateModified, '2026-10-01');
  assert.equal(posting.url, 'https://nfs.example/blog/published');
});

test('the AD post does not skip heading levels', async () => {
  const posts = await loadPosts(join(dirname(fileURLToPath(import.meta.url)), '../content/posts'));
  const ad = posts.find(post => post.slug === 'building-a-secure-agent-for-active-directory-work');
  const levels = [1, ...[...ad.html.matchAll(/<h([1-6])\b/g)].map(match => Number(match[1]))];
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i] <= levels[i - 1] + 1, `heading ${levels[i]} after ${levels[i - 1]}`);
  }
});

test('the Entra defaults post header, share image, and JSON-LD derive from entra-default-settings.jpg', async t => {
  const posts = await loadPosts(join(dirname(fileURLToPath(import.meta.url)), '../content/posts'));
  const entra = posts.find(post => post.slug === 'entra-default-settings-that-you-should-change');
  assert.equal(entra.image, '/assets/blog/entra-default-settings.jpg');
  const fromOriginal = /\/assets\/blog\/(?:sized\/)?entra-default-settings(?:-\d+)?\.(?:jpe?g|webp)(?:\?v=[a-f0-9]{12})?$/;
  const html = postPage(entra, { origin: 'https://nfs.example', posts });
  assert.match(html, /class="post-hero"><img src="\/assets\/blog\/entra-default-settings\.jpg"/);
  const og = html.match(/property="og:image" content="([^"]+)"/)[1];
  assert.match(og, fromOriginal);
  const posting = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'].find(node => node['@type'] === 'BlogPosting');
  assert.match(posting.image[0], fromOriginal);
  const home = blogPage(posts, { origin: 'https://nfs.example' });
  assert.match(home, /<a class="note-media" href="\/blog\/entra-default-settings-that-you-should-change"[^>]*><img src="\/assets\/blog\/entra-default-settings\.jpg"/);
  const server = createAppServer({ siteOrigin: 'https://nfs.example', service: { getNews: async () => ({ articles: [], sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const served = await (await fetch(`${base}/blog/entra-default-settings-that-you-should-change`)).text();
  const servedOg = served.match(/property="og:image" content="([^"]+)"/)[1];
  assert.match(servedOg, fromOriginal);
  const servedPosting = JSON.parse(served.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'].find(node => node['@type'] === 'BlogPosting');
  assert.match(servedPosting.image[0], fromOriginal);
  const servedHome = await (await fetch(base)).text();
  assert.match(servedHome, /<a class="note-media" href="\/blog\/entra-default-settings-that-you-should-change"[^>]*><img src="\/assets\/blog\/entra-default-settings\.jpg\?v=[a-f0-9]{12}"/);
});

test('Railway host redirects to SITE_ORIGIN except for /health', async t => {
  const server = createAppServer({ siteOrigin: 'https://nfs.example', service: { getNews: async () => ({ articles: [], sources: [] }) } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const redirected = await rawGet(`http://127.0.0.1:${port}/about?x=1`, { Host: 'nfs-newsroom-production.up.railway.app' });
  assert.equal(redirected.status, 301);
  assert.equal(redirected.headers.location, 'https://nfs.example/about?x=1');
  const dotted = await rawGet(`http://127.0.0.1:${port}/about?x=1`, { Host: 'nfs-newsroom-production.up.railway.app.' });
  assert.equal(dotted.status, 301);
  assert.equal(dotted.headers.location, 'https://nfs.example/about?x=1');
  const health = await rawGet(`http://127.0.0.1:${port}/health`, { Host: 'nfs-newsroom-production.up.railway.app' });
  assert.equal(health.status, 200);
  const dottedHealth = await rawGet(`http://127.0.0.1:${port}/health`, { Host: 'nfs-newsroom-production.up.railway.app.' });
  assert.equal(dottedHealth.status, 200);
  const local = await rawGet(`http://127.0.0.1:${port}/about`, { Host: `127.0.0.1:${port}` });
  assert.equal(local.status, 200);
});

test('production SITE_ORIGIN must be a non-empty https origin', async () => {
  const { spawnSync } = await import('node:child_process');
  const run = env => spawnSync(process.execPath, ['--input-type=module', '-e', 'await import("./blog.js");'], {
    cwd: join(dirname(fileURLToPath(import.meta.url)), '..'),
    env: { ...process.env, NODE_ENV: 'production', ...env },
    encoding: 'utf8',
  });
  assert.equal(run({ SITE_ORIGIN: 'https://www.newfrontiersecurity.net' }).status, 0);
  assert.notEqual(run({ SITE_ORIGIN: '' }).status, 0);
  assert.notEqual(run({ SITE_ORIGIN: 'http://www.newfrontiersecurity.net' }).status, 0);
});
