// Site routes; feed ingestion, API selection, assets, and responses are separate modules.
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FEEDS } from './sources.js';
import { classify, selectFrontPage } from './topic-classifier.js';
import { createNewsService } from './news-service.js';
import { newsroomShell } from './newsroom-shell.js';
import { newsQuery, newsPage, headlineSearch } from './news-api.js';
import { STATIC, versionedHtml } from './static-assets.js';
import { CACHE, createResponseSender } from './http-response.js';
import { BUSY, createNewsImageProxy, newsImageAllowList, newsImageQuery } from './news-image.js';
import { pinnedFetch } from './news-service.js';
import { loadPosts, blogPage, postPage, tagPage, tagNotFoundPage, toolsPage, aboutPage, privacyPage, notFoundPage, pageNotFoundPage, layout, sitemapXml, feedXml, robotsTxt, tagSlug, SITE_ORIGIN, SHARE_IMAGES, RETIRED_TAGS, normalizeOrigin, pageData, securityTxt } from './blog.js';
export { FEEDS, classify, selectFrontPage, createNewsService };
const ROOT = dirname(fileURLToPath(import.meta.url));
const newsroomBody = newsroomShell(await readFile(join(ROOT, 'index.html'), 'utf8'));
const NEWSROOM_DESCRIPTION = 'A considered view of cloud and identity security news, linked to the original reporting.';

// HTTP handler: GET/HEAD only. Routes are an allow-list — unknown paths 404.
function expandIpv6(value) {
  let text = String(value || '').toLowerCase();
  if (text.includes('.')) {
    const split = text.lastIndexOf(':');
    const v4 = text.slice(split + 1);
    if (isIP(v4) !== 4) return null;
    const [a, b, c, d] = v4.split('.').map(Number);
    text = `${text.slice(0, split)}:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const fill = 8 - left.length - right.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
  const groups = [...left, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...right];
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map(group => group.padStart(4, '0'));
}

function compressIpv6(groups) {
  let bestStart = -1;
  let bestLength = 0;
  for (let i = 0; i < groups.length; ) {
    if (groups[i] !== '0000') { i += 1; continue; }
    let j = i;
    while (j < groups.length && groups[j] === '0000') j += 1;
    if (j - i > bestLength) { bestStart = i; bestLength = j - i; }
    i = j;
  }
  const words = groups.map(group => group.replace(/^0+/, '') || '0');
  if (bestLength < 2) return words.join(':');
  return `${words.slice(0, bestStart).join(':')}::${words.slice(bestStart + bestLength).join(':')}`;
}

function normalizeIp(value) {
  let text = String(value || '').trim();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const kind = isIP(text);
  if (kind === 4) return text;
  if (kind !== 6) return '';
  const groups = expandIpv6(text);
  if (!groups) return '';
  if (groups.slice(0, 5).every(group => group === '0000') && groups[5] === 'ffff') {
    const hi = Number.parseInt(groups[6], 16);
    const lo = Number.parseInt(groups[7], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return compressIpv6(groups);
}

function trustedHopCount(value) {
  const hops = Number(value ?? process.env.NEWS_IMAGE_TRUSTED_HOPS ?? 1);
  return Number.isInteger(hops) && hops >= 1 && hops <= 8 ? hops : 1;
}

function clientAddress(req, trustedHops) {
  const fallback = normalizeIp(req.socket?.remoteAddress) || 'unknown';
  const header = req.headers['x-forwarded-for'];
  if (typeof header !== 'string' || !header.trim()) return fallback;
  const parts = header.split(',');
  if (parts.length < trustedHops) return fallback;
  return normalizeIp(parts[parts.length - trustedHops]) || fallback;
}

function createImageRateLimit({ windowMs = 60_000, max = 1200, maxEntries = 4096 } = {}) {
  const hits = new Map();
  return address => {
    const now = Date.now();
    if (!hits.has(address) && hits.size >= maxEntries) {
      for (const [key, stamps] of hits) {
        if (!stamps.length || now - stamps[stamps.length - 1] >= windowMs) hits.delete(key);
      }
      while (!hits.has(address) && hits.size >= maxEntries) hits.delete(hits.keys().next().value);
    }
    const recent = (hits.get(address) || []).filter(stamp => now - stamp < windowMs);
    if (recent.length >= max) {
      hits.set(address, recent);
      return false;
    }
    recent.push(now);
    hits.set(address, recent);
    return true;
  };
}

export function createAppServer({ service = createNewsService(), postsDirectory = join(ROOT, 'content/posts'), siteOrigin = SITE_ORIGIN, fetchImpl = pinnedFetch, imageRateLimit } = {}) {
  const origin = normalizeOrigin(siteOrigin);
  const respond = createResponseSender(versionedHtml);
  const images = createNewsImageProxy({ fetchImpl });
  const trustedHops = trustedHopCount(imageRateLimit?.trustedHops);
  const allowImageRequest = createImageRateLimit(imageRateLimit);
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Strict-Transport-Security', 'max-age=86400');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // CSP path matching applies only when the request has not been redirected;
    // tracker.js and /api answer directly, so the paths are enforced. img-src
    // allows any https host: publishers change image hosts without notice, and
    // a post may use any https image.
    // style-src 'unsafe-inline' covers tag and topic color attributes. The
    // search index is type="application/json", not an executable script.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://ackee-production-ebbc1874.up.railway.app/tracker.js; connect-src 'self' https://ackee-production-ebbc1874.up.railway.app/api; img-src 'self' https:; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'");
    const send = (status, body, type, cacheControl, asset) => respond(req, res, status, body, type, cacheControl, asset);
    const html = (status, body) => send(status, body, 'text/html; charset=utf-8', status === 200 ? CACHE.html : CACHE.error);
    try {
      if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return await send(405, 'Method not allowed'); }
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') {
        return await send(200, JSON.stringify({ ok: true }), 'application/json; charset=utf-8');
      }
      const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/\.$/, '').toLowerCase();
      if (origin && host === 'nfs-newsroom-production.up.railway.app') {
        res.writeHead(301, { Location: `${origin}${url.pathname}${url.search}`, 'Cache-Control': CACHE.meta });
        return res.end();
      }
      if (url.pathname === '/.well-known/security.txt') return await send(200, securityTxt(origin), 'text/plain; charset=utf-8', CACHE.meta);
      if (url.pathname === '/robots.txt') return await send(200, robotsTxt(origin), 'text/plain; charset=utf-8', CACHE.meta);
      if (url.pathname === '/sitemap.xml') return await send(200, sitemapXml(await loadPosts(postsDirectory), origin), 'application/xml; charset=utf-8', CACHE.meta);
      if (url.pathname === '/blog/feed.xml') return await send(200, feedXml(await loadPosts(postsDirectory), origin), 'application/rss+xml; charset=utf-8', CACHE.meta);
      if (url.pathname === '/api/news' || url.pathname === '/api/search') {
        let options;
        const search = url.pathname === '/api/search';
        try { options = newsQuery(url.searchParams, { search }); }
        catch (error) { return await send(400, error.message); }
        const snapshot = await service.getNews({ force: options.force, background: true });
        const data = search ? headlineSearch(snapshot, options.query) : newsPage(snapshot, options);
        return await send(200, JSON.stringify(data), 'application/json; charset=utf-8', options.force ? CACHE.error : CACHE.api);
      }
      if (url.pathname === '/api/news-image') {
        let query;
        try { query = newsImageQuery(url.searchParams); }
        catch (error) { return await send(400, error.message); }
        if (!allowImageRequest(clientAddress(req, trustedHops))) return await send(429, 'Too many requests');
        const snapshot = await service.getNews({ background: true });
        const image = await images.get({ ...query, allowed: newsImageAllowList(snapshot) });
        if (image === BUSY) return await send(503, 'Busy');
        if (!image) return await send(404, 'Not found');
        return await send(200, image.body, image.type, CACHE.newsImage);
      }
      if (['/', '/index.html', '/blog', '/blog/'].includes(url.pathname)) {
        return await html(200, blogPage(await loadPosts(postsDirectory), { origin }));
      }
      if (['/tools', '/tools/'].includes(url.pathname)) return await html(200, toolsPage({ origin, posts: await loadPosts(postsDirectory) }));
      if (['/about', '/about/'].includes(url.pathname)) return await html(200, aboutPage({ origin, posts: await loadPosts(postsDirectory) }));
      if (['/privacy', '/privacy/'].includes(url.pathname)) return await html(200, privacyPage({ origin, posts: await loadPosts(postsDirectory) }));
      if (url.pathname === '/newsroom' || url.pathname === '/newsroom/') {
        return await html(200, layout('Newsroom', NEWSROOM_DESCRIPTION, 'Newsroom', newsroomBody, {
          path: '/newsroom', origin, card: SHARE_IMAGES.newsroom, posts: await loadPosts(postsDirectory),
          data: pageData('CollectionPage', { origin, path: '/newsroom', name: 'Newsroom', description: NEWSROOM_DESCRIPTION, crumbs: [{ name: 'Blog', path: '/' }, { name: 'Newsroom', path: '/newsroom' }] }),
          styles: ['/assets/newsroom.css'], scripts: ['/assets/newsroom.js'], bodyClass: 'newsroom',
        }));
      }
      const tagRoute = url.pathname.match(/^\/blog\/tag\/([^/]+)\/?$/);
      if (tagRoute) {
        let segment = tagRoute[1];
        try { segment = decodeURIComponent(segment); }
        catch { return await html(404, tagNotFoundPage({ origin, path: url.pathname })); }
        const slug = tagSlug(segment);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return await html(404, tagNotFoundPage({ origin, path: url.pathname }));
        if (segment !== slug) {
          res.writeHead(301, { Location: `/blog/tag/${slug}`, 'Cache-Control': CACHE.meta });
          return res.end();
        }
        const posts = await loadPosts(postsDirectory);
        const matches = posts.filter(post => post.tags.some(tag => tagSlug(tag) === slug));
        if (!matches.length && RETIRED_TAGS.has(slug)) {
          res.writeHead(301, { Location: `/blog/tag/${RETIRED_TAGS.get(slug)}`, 'Cache-Control': CACHE.meta });
          return res.end();
        }
        if (!matches.length) return await html(404, tagNotFoundPage({ origin, path: `/blog/tag/${slug}`, posts }));
        const label = matches.flatMap(post => post.tags).find(tag => tagSlug(tag) === slug);
        return await html(200, tagPage(label, matches, { origin, posts }));
      }
      if (url.pathname.startsWith('/blog/')) {
        // Slugs must match the on-disk filename pattern; anything else is a 404, not a path walk.
        const slug = url.pathname.slice(6).replace(/\/$/, '');
        const posts = await loadPosts(postsDirectory);
        const post = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? posts.find(post => post.slug === slug) : null;
        return await html(post ? 200 : 404, post ? postPage(post, { origin, posts }) : notFoundPage({ origin, path: slug ? `/blog/${slug}` : url.pathname, posts }));
      }
      const asset = STATIC.get(url.pathname);
      if (!asset) {
        // Scripts and API clients get plain text; a mistyped page address gets the site shell.
        if (/^\/(?:assets|api)(?:\/|$)/.test(url.pathname)) return await send(404, 'Not found');
        return await html(404, pageNotFoundPage({ origin, path: url.pathname, posts: await loadPosts(postsDirectory) }));
      }
      const version = asset.hash;
      const cacheControl = version && url.searchParams.get('v') === version ? CACHE.assetImmutable : CACHE.assetShort;
      return await send(200, asset.encoded.identity, asset.type, cacheControl, asset);
    } catch (err) {
      console.error(`Newsroom request failed: ${err.message}`);
      return await send(500, 'Internal server error');
    }
  });
}

function localNetworkAddress() { // first non-loopback IPv4 for the LAN preview URL
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return null;
}
export function refuseRootProcess({ getuid = process.getuid } = {}) {
  if (typeof getuid === 'function' && getuid() === 0) {
    throw new Error('Refusing to start the newsroom as root');
  }
}

export function startNewsroomServer() {
  refuseRootProcess();
  const port = Number(process.env.PORT || 3000);
  const server = createAppServer();
  server.listen(port, '0.0.0.0', () => {
    const activePort = server.address().port;
    const lan = localNetworkAddress();
    console.log('New Frontier Security: http://127.0.0.1:' + activePort);
    if (lan) console.log('Network preview: http://' + lan + ':' + activePort);
  });
  server.on('error', err => { console.error(err.message); process.exitCode = 1; });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
  return server;
}

// Tests import this file; only bind a port when it is run as `node server.js`.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startNewsroomServer();
}
