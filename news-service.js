// Bounded feed ingestion and a persisted snapshot; HTTP paging lives in news-api.js.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { lookup as dnsLookup } from 'node:dns';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Agent, fetch as undiciFetch } from 'undici';
import { FEEDS } from './sources.js';
import { classify, selectFrontPage, sortTime } from './topic-classifier.js';
import { classifySector } from './sector-classifier.js';
import { MESSAGE_CENTER_IMAGE } from './assets/news-topics.js';
import { externalNewsArticle } from './news-policy.js';
import { createNewsArchive } from './news-archive.js';
import { resolveNewsDataDir } from './news-data-dir.js';
const ROOT = dirname(fileURLToPath(import.meta.url));

// Strip markup so classification and summaries never see raw HTML from a feed.
function stripTags(value) {
  const source = String(value);
  let out = '';
  let index = 0;
  while (index < source.length) {
    const start = source.indexOf('<', index);
    if (start < 0) {
      out += source.slice(index);
      break;
    }
    out += source.slice(index, start);
    const end = source.indexOf('>', start + 1);
    if (end < 0) {
      out += source.slice(start);
      break;
    }
    out += ' ';
    index = end + 1;
  }
  return out;
}

function text(value = '') {
  return stripTags(value).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
}


// The Record's CMS answers these pictures over https. Upgrade them so the
// newsroom does not request http images. Other http URLs stay unchanged.
function httpsRecordImage(value) {
  if (typeof value !== 'string' || !value.startsWith('http://')) return value;
  try {
    const url = new URL(value);
    if (url.hostname !== 'cms.therecord.media') return value;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return value;
  }
}

// Allow only http(s) article/image URLs; drop tracking params and credentials.
export function cleanUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch {
    return null;
  }
}

function mediaCandidate(node) {
  if (!node) return null;
  if (typeof node === 'string') return cleanUrl(node);
  if (Array.isArray(node)) {
    for (const entry of node) {
      const found = mediaCandidate(entry);
      if (found) return found;
    }
    return null;
  }
  const kind = `${node.$?.type || ''} ${node.$?.medium || ''}`;
  if (/video|audio/.test(kind) && !/image/.test(kind)) return null;
  return cleanUrl(node.$?.url || node.url) || mediaCandidate(node['media:content']) || mediaCandidate(node['media:thumbnail']);
}

function htmlImage(html) {
  const source = String(html || '');
  const lower = source.toLowerCase();
  let index = 0;
  while (index < source.length) {
    const start = lower.indexOf('<img', index);
    if (start < 0) return null;
    const end = source.indexOf('>', start);
    if (end < 0) {
      index = start + 4;
      continue;
    }
    const tag = source.slice(start, end + 1);
    index = end + 1;
    if (/\b(?:width|height)=["']1["']|spacer|pixel|tracking|badge/i.test(tag)) continue;
    const src = tag.match(/\bsrc=["']([^"']+)["']/i);
    const url = src && cleanUrl(src[1]);
    if (url) return url;
  }
  return null;
}

function itemHtmlImage(item) {
  for (const html of [item.htmlImageUrl, item['content:encoded'], item.content, item.summary, item.description]) {
    const url = typeof html === 'string' && /^https?:/i.test(html) ? cleanUrl(html) : htmlImage(html);
    if (url) return url;
  }
  return null;
}

const IMAGE_META = ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'];

function yieldLoop() {
  return new Promise(resolve => setImmediate(resolve));
}

const PARSE_ITEM_CAP = 500;
const PARSE_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 64,
  codeRangeSizeMb: 32,
  stackSizeMb: 4,
};

let parseWorker = null;
let parseSeq = 0;
let parseChain = Promise.resolve();
const pendingParses = new Map();

function parsedFeed(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.items)) {
    throw new Error('Invalid parser output');
  }
  return { items: value.items.slice(0, PARSE_ITEM_CAP) };
}

function rejectPendingParses(err) {
  const error = err instanceof Error ? err : new Error(String(err));
  for (const pending of pendingParses.values()) {
    clearTimeout(pending.timer);
    pending.reject(error);
  }
  pendingParses.clear();
}

function resetParseWorker(err) {
  const worker = parseWorker;
  parseWorker = null;
  if (worker) {
    worker.removeAllListeners();
    worker.terminate().catch(() => {});
  }
  if (err) rejectPendingParses(err);
}

function getParseWorker(workerUrl) {
  if (parseWorker) return parseWorker;
  parseWorker = new Worker(workerUrl, { name: 'news-parse', resourceLimits: PARSE_RESOURCE_LIMITS });
  const worker = parseWorker;
  worker.on('message', message => {
    const pending = pendingParses.get(message?.id);
    if (!pending) return;
    pendingParses.delete(message.id);
    clearTimeout(pending.timer);
    if (!pendingParses.size) worker.unref();
    try {
      if (message.error) pending.reject(new Error(message.error));
      else pending.resolve(parsedFeed(message.parsed));
    } catch (err) {
      pending.reject(err);
    }
  });
  const fail = err => {
    if (parseWorker === worker) resetParseWorker(err);
  };
  worker.on('error', fail);
  worker.on('messageerror', fail);
  worker.on('exit', code => {
    if (parseWorker === worker) resetParseWorker(new Error(`Parser worker exited (${code})`));
  });
  worker.unref();
  return worker;
}

function parseFeedXml(xml, workerUrl, parseTimeoutMs) {
  const run = () => {
    const worker = getParseWorker(workerUrl);
    const id = ++parseSeq;
    worker.ref();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        resetParseWorker(new Error('Feed parse timed out'));
      }, parseTimeoutMs);
      pendingParses.set(id, { resolve, reject, timer });
      worker.postMessage({ id, xml });
    });
  };
  const pending = parseChain.then(run, run);
  parseChain = pending.then(() => {}, () => {});
  return pending;
}

export function stopParseWorker() {
  resetParseWorker(new Error('Newsroom parser stopped'));
}

function decodeEntities(value) {
  return String(value).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function tagAttrs(tag) {
  const attrs = {};
  for (const attr of tag.matchAll(/([:\w-]+)\s*=\s*["']([^"']*)["']/gi)) attrs[attr[1].toLowerCase()] = decodeEntities(attr[2]);
  return attrs;
}

// Site marks and tracking pixels are not story art.
function isStoryImage(value) {
  let path = '';
  try { path = decodeURIComponent(new URL(value).pathname).toLowerCase(); } catch { return false; }
  if (/(?:^|\/)(?:logo|favicon|apple-touch-icon|sprite|site-icon|avatar|gravatar)(?:[-_.][^/]*)?$/.test(path)) return false;
  if (/spacer|pixel|tracking|1x1|badge|favicon/.test(path)) return false;
  return true;
}

// Open Graph, Twitter, or image_src. The first real story image wins; logos do not.
function pageImage(html, pageUrl) {
  const buckets = new Map(IMAGE_META.map(name => [name, []]));
  const linked = [];
  for (const tag of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = tagAttrs(tag[0]);
    const name = attrs.property || attrs.name || '';
    if (buckets.has(name) && attrs.content) buckets.get(name).push(attrs.content);
  }
  for (const tag of String(html || '').matchAll(/<link\b[^>]*>/gi)) {
    const attrs = tagAttrs(tag[0]);
    if (/\bimage_src\b/i.test(attrs.rel || '') && attrs.href) linked.push(attrs.href);
  }
  for (const raw of [...IMAGE_META.flatMap(name => buckets.get(name)), ...linked]) {
    let absolute;
    try { absolute = new URL(raw, pageUrl).href; } catch { continue; }
    const cleaned = cleanUrl(absolute);
    if (cleaned && isStoryImage(cleaned)) return cleaned;
  }
  return null;
}

function isPublicIp(address) {
  let ip = String(address).toLowerCase();
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (isIP(mapped) === 4) ip = mapped;
  }
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (isIP(ip) !== 6) return false;
  const parts = parseIpv6(ip);
  if (!parts) return false;
  if (parts.every(part => part === 0) || (parts.slice(0, 7).every(part => part === 0) && parts[7] === 1)) return false;
  if ((parts[0] & 0xffc0) === 0xfe80 || (parts[0] & 0xffc0) === 0xfec0) return false;
  if ((parts[0] & 0xfe00) === 0xfc00 || (parts[0] & 0xff00) === 0xff00) return false;
  if (parts[0] === 0x2001 && parts[1] === 0x0db8) return false;
  const embedded = embeddedIpv4(parts);
  if (embedded) return isPublicIp(embedded);
  return true;
}

function parseIpv6(ip) {
  const [head, tail] = ip.split('::');
  const expand = parts => {
    const out = [];
    for (const part of parts) {
      if (!part) continue;
      if (part.includes('.')) {
        const octets = part.split('.').map(Number);
        if (octets.length !== 4 || octets.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        const value = Number.parseInt(part, 16);
        if (!Number.isInteger(value)) return null;
        out.push(value);
      }
    }
    return out;
  };
  const left = expand(head ? head.split(':') : []);
  const right = expand(ip.includes('::') && tail ? tail.split(':') : []);
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (!ip.includes('::') && missing !== 0)) return null;
  return [...left, ...Array(ip.includes('::') ? missing : 0).fill(0), ...right];
}

function embeddedIpv4(parts) {
  const ipv4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (parts.slice(0, 5).every(part => part === 0) && parts[5] === 0xffff) return ipv4(parts[6], parts[7]);
  if (parts.slice(0, 6).every(part => part === 0)) return ipv4(parts[6], parts[7]);
  if (parts[0] === 0x64 && parts[1] === 0xff9b && parts.slice(2, 6).every(part => part === 0)) return ipv4(parts[6], parts[7]);
  if (parts[0] === 0x2002) return ipv4(parts[1], parts[2]);
  return null;
}

function allowedPort(url) {
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  return port === 80 || port === 443;
}

function targetHost(url) {
  let host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host;
}

const pinnedRecords = new AsyncLocalStorage();

export function withPinnedDns(fn) {
  return pinnedRecords.run(new Map(), fn);
}

function blockedLookupError() {
  const error = new Error('Blocked address');
  error.code = 'ENOTFOUND';
  return error;
}

function pinnedLookup(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  const finish = (error, records) => {
    if (error) return callback(error);
    if (!records.length || records.some(record => !isPublicIp(record.address))) return callback(blockedLookupError());
    if (options && typeof options === 'object' && options.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  };
  let host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (isIP(host)) {
    const family = isIP(host);
    return finish(null, [{ address: host, family }]);
  }
  const cached = pinnedRecords.getStore()?.get(host);
  if (cached) return finish(null, cached);
  dnsLookup(host, { all: true, verbatim: true }, (error, records) => {
    if (error) return callback(error);
    finish(null, records || []);
  });
}

const pinnedAgent = new Agent({ connect: { lookup: pinnedLookup } });

export function pinnedFetch(url, options = {}) {
  return undiciFetch(url, { ...options, dispatcher: pinnedAgent });
}

// Article links come from the feed catalog, but a poisoned item must not reach loopback or cloud metadata.
export async function blockedTarget(value) {
  let url;
  try { url = new URL(value); } catch { return true; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return true;
  if (!allowedPort(url)) return true;
  const host = targetHost(url);
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (!host.includes('.') && !isIP(host))) return true;
  if (isIP(host)) return !isPublicIp(host);
  try {
    const records = await lookup(host, { all: true, verbatim: true });
    if (!records.length || records.some(record => !isPublicIp(record.address))) return true;
    pinnedRecords.getStore()?.set(host, records);
  } catch { return true; }
  return false;
}

async function readHead(response, maxBytes) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      size += value.byteLength;
      if (/<\/head>/i.test(Buffer.concat(chunks).toString('utf8'))) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

// '' means the page was checked and has no story image. null means try again later.
async function fetchArticleImage(pageUrl, fetchImpl, timeoutMs, budgetSignal) {
  let current = pageUrl;
  for (let hop = 0; hop < 4; hop++) {
    if (budgetSignal.aborted) return null;
    const hopResult = await withPinnedDns(async () => {
      if (await blockedTarget(current)) return { done: true, value: '' };
      if (budgetSignal.aborted) return { done: true, value: null };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('Article request timed out')), timeoutMs);
      try {
        const response = await fetchImpl(current, {
          signal: AbortSignal.any([controller.signal, budgetSignal]),
          redirect: 'manual',
          headers: { 'User-Agent': 'NFSNewsroom/1.0 (article image lookup)', Accept: 'text/html,application/xhtml+xml' },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (!location) return { done: true, value: '' };
          return { done: false, next: new URL(location, current).href };
        }
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          return { done: true, value: response.status === 429 || response.status >= 500 ? null : '' };
        }
        const html = await readHead(response, 256_000);
        return { done: true, value: pageImage(html, current) || '' };
      } catch {
        return { done: true, value: null };
      } finally { clearTimeout(timer); }
    });
    if (hopResult.done) return hopResult.value;
    current = hopResult.next;
  }
  return '';
}

async function discoverImages(items, { fetchImpl, timeoutMs, budgetMs, concurrency, signal }) {
  const found = new Map();
  if (!items.length) return found;
  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(new Error('Image lookup deadline')), budgetMs);
  const budgetSignal = signal ? AbortSignal.any([budget.signal, signal]) : budget.signal;
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, Math.floor(concurrency))) }, async () => {
      while (next < items.length && !budgetSignal.aborted) {
        const item = items[next++];
        if (budgetSignal.aborted) break;
        const image = await fetchArticleImage(item.url, fetchImpl, timeoutMs, budgetSignal);
        if (image === null) continue;
        found.set(item.url, image);
        if (image) item.imageUrl = image;
      }
    }));
  } finally { clearTimeout(timer); }
  return found;
}

// Prefer a real image enclosure, then Media RSS, then the first picture in the post HTML.
function imageUrl(item) {
  const tagged = [
    item.enclosure?.type?.startsWith('image/') ? item.enclosure.url : null,
    mediaCandidate(item['media:content']),
    mediaCandidate(item['media:thumbnail']),
    mediaCandidate(item['media:group']),
    item.image?.url || (typeof item.image === 'string' ? item.image : null),
  ].map(cleanUrl).find(Boolean);
  if (tagged) return httpsRecordImage(tagged);
  return httpsRecordImage(itemHtmlImage(item));
}

// Drop items without a safe URL or title. Id is a short hash of the canonical URL.
function article(item, source, forcedCategory) {
  const href = cleanUrl(item.link);
  if (!href) return null;
  const title = text(item.title).slice(0, 500);
  if (!title) return null;
  const summary = text(item.contentSnippet || item.summary || item.content).slice(0, 600);
  const date = Date.parse(item.isoDate || item.pubDate);
  const image = imageUrl(item);
  const classified = classify({
    title,
    summary,
    rssCategories: item.categories || [],
    source,
    forcedCategory,
  });
  const sector = classifySector({
    title,
    summary,
    rssCategories: item.categories || [],
  });
  return externalNewsArticle({ id: createHash('sha256').update(href).digest('hex').slice(0, 24), title, url: href, source,
    publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : null, summary,
    ...(image ? { imageUrl: image } : {}),
    ...(classified.sourceCategory ? { sourceCategory: classified.sourceCategory } : {}),
    category: classified.category,
    topicScore: classified.topicScore,
    sectors: sector.sectors,
    sectorScore: sector.sectorScore });
}

// Bounded RSS fetch: no redirects, hard timeout, stream capped at maxBytes.
async function fetchFeed(url, fetchImpl, timeoutMs, maxBytes, refreshSignal, parseWorkerUrl, parseTimeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Feed request timed out')), timeoutMs);
  try {
    // redirect:'error' blocks open-redirect hops; refreshSignal aborts leftover fetches at the global deadline.
    const response = await fetchImpl(url, { signal: AbortSignal.any([controller.signal, refreshSignal]), redirect: 'error', headers: { 'User-Agent': 'NFSNewsroom/1.0 RSS reader', Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw new Error('Feed exceeds size limit'); }
    if (!response.body) throw new Error('Empty feed');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { await reader.cancel(); throw new Error('Feed exceeds size limit'); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    const xml = Buffer.concat(chunks).toString('utf8');
    return await parseFeedXml(xml, parseWorkerUrl, parseTimeoutMs);
  } finally { clearTimeout(timer); }
}

// The page paints at most the front page plus the first page of headlines.
// Scraping every other article held the news request long enough for the browser to give up.
const IMAGE_LOOKUP_PAGE = 40;
export const IMAGE_LOOKUP_BUDGET_MS = 8_000;

function imageLookupTargets(pending, batches, nowMs) {
  if (!pending.length) return pending;
  const preview = output({ batches, checkedAt: nowMs, updatedAt: null }, 0);
  const rank = new Map();
  preview.frontPageIds.forEach((id, index) => rank.set(id, index));
  for (const [index, article] of preview.articles.slice(0, IMAGE_LOOKUP_PAGE).entries()) {
    if (!rank.has(article.id)) rank.set(article.id, preview.frontPageIds.length + index);
  }
  return pending.filter(item => rank.has(item.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id));
}

async function writeAtomic(file, contents) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomBytes(16).toString('hex')}.tmp`;
  try {
    await writeFile(temp, contents, { flag: 'wx', mode: 0o600 });
    await rename(temp, file); // atomic replace so a crash never leaves a half-written cache
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

// Aggregates all feeds, persists a 5-minute disk cache, and coalesces overlapping getNews() calls.
export function createNewsService({ feeds = FEEDS, fetchImpl = pinnedFetch, cacheFile, archiveFile, dataDir, root = ROOT, ttlMs = 300_000, now = Date.now, timeoutMs = 8_000, concurrency = 8, totalTimeoutMs = 24_000, maxBytes = 3_000_000, maxStaleMs = 7 * 24 * 60 * 60 * 1000, minRefreshMs = 30_000, imageBudgetMs = IMAGE_LOOKUP_BUDGET_MS, imageConcurrency = 8, parseTimeoutMs = 5_000, parseWorkerUrl = new URL('./news-parse-worker.js', import.meta.url) } = {}) {
  let cache = null, inflight = null, loading = null, pathsReady = false, timer = null, looping = false, stopped = false, refreshAbort = null;
  let resolvedCacheFile = cacheFile || null;
  let resolvedArchiveFile = archiveFile || (cacheFile ? join(dirname(cacheFile), 'news-archive.json') : null);
  const archive = createNewsArchive({ archiveFile: resolvedArchiveFile, cleanUrl, now });
  const snapshots = new WeakMap();
  const snapshot = value => {
    if (!snapshots.has(value)) snapshots.set(value, output(value, minRefreshMs, archive));
    return snapshots.get(value);
  };
  async function resolvePaths() {
    if (pathsReady) return;
    pathsReady = true;
    if (resolvedCacheFile) {
      if (!resolvedArchiveFile) resolvedArchiveFile = join(dirname(resolvedCacheFile), 'news-archive.json');
      archive.setFile(resolvedArchiveFile);
      return;
    }
    const resolved = await resolveNewsDataDir({
      env: dataDir ? { NEWS_DATA_DIR: dataDir } : process.env,
      root,
    });
    if (!resolved.dir) {
      resolvedCacheFile = null;
      resolvedArchiveFile = null;
      archive.setFile(null);
      return;
    }
    resolvedCacheFile = join(resolved.dir, 'news.json');
    resolvedArchiveFile = archiveFile || join(resolved.dir, 'news-archive.json');
    archive.setFile(resolvedArchiveFile);
  }
  function loadSaved() {
    loading ||= (async () => {
      await resolvePaths();
      await archive.load();
      try {
        if (!resolvedCacheFile) throw new Error('no cache file');
        const disk = JSON.parse(await readFile(resolvedCacheFile, 'utf8'));
        if (disk.version === 1 && Number.isFinite(disk.checkedAt) && Array.isArray(disk.batches) && disk.batches.every(b => typeof b.source?.name === 'string' && Array.isArray(b.articles))) {
          const byName = new Map(disk.batches.map(b => [b.source.name, b]));
          // Reuse articles by source name if the catalog changed; force a refresh when names don't match.
          const sameCatalog = disk.batches.length === feeds.length && feeds.every(f => byName.get(f.name)?.feedUrl === f.url);
          cache = { ...disk, checkedAt: sameCatalog ? disk.checkedAt : 0, batches: feeds.map(f => {
            const batch = byName.get(f.name);
            if (!batch) return { source: { name: f.name, status: 'error' }, articles: [] };
            return { ...batch, source: { ...batch.source, lastSuccessAt: batch.source.lastSuccessAt || disk.updatedAt || new Date(disk.checkedAt).toISOString() } };
          }) };
        }
      } catch { /* Missing/corrupt cache is a cold start. */ }
    })();
    return loading;
  }
  async function refresh(force = false) {
    const controller = new AbortController();
    refreshAbort = controller;
    try {
    await loadSaved();
    if (stopped || controller.signal.aborted) {
      if (cache) return snapshot(cache);
      throw controller.signal.reason || new Error('Newsroom refresh stopped');
    }
    if (cache && now() - cache.checkedAt >= 0 && now() - cache.checkedAt < (force ? minRefreshMs : ttlMs)) return snapshot(cache);
    let successes = 0;
    const timer = setTimeout(() => controller.abort(new Error('Refresh deadline exceeded')), totalTimeoutMs);
    const batches = new Array(feeds.length);
    let next = 0;
    const load = async feed => {
      try {
        controller.signal.throwIfAborted();
        const parsed = await fetchFeed(feed.url, fetchImpl, timeoutMs, feed.maxBytes || maxBytes, controller.signal, parseWorkerUrl, parseTimeoutMs);
        successes++;
        const articles = [];
        for (const item of parsed.items) {
          const mapped = article(item, feed.name, feed.category);
          if (mapped) articles.push(mapped);
          await yieldLoop();
        }
        return { feedUrl: feed.url, articles, source: { name: feed.name, status: 'ok', checkedAt: new Date(now()).toISOString(), lastSuccessAt: new Date(now()).toISOString() } };
      } catch (err) {
        console.warn(`Newsroom feed failed for ${feed.name}: ${String(err.message).slice(0, 200)}`);
        // Keep the last good articles for this source rather than emptying the feed.
        const previous = cache?.batches.find(b => b.source.name === feed.name);
        const lastSuccessAt = previous?.source.lastSuccessAt || null;
        const age = now() - Date.parse(lastSuccessAt);
        const articles = Number.isFinite(age) && age >= 0 && age <= maxStaleMs ? previous.articles : [];
        return { feedUrl: feed.url, articles, source: { name: feed.name, status: articles.length ? 'stale' : 'error', lastSuccessAt, checkedAt: new Date(now()).toISOString(), error: String(err.message).slice(0, 200) } };
      }
    };
    try {
      // Fixed-size worker pool: each worker pulls the next feed index until the list (or deadline) is done.
      await Promise.all(Array.from({length: Math.min(feeds.length, Math.max(1, Math.floor(concurrency)))}, async () => {
        while (next < feeds.length) {
          const i = next++;
          batches[i] = await load(feeds[i]);
          await yieldLoop();
        }
      }));
    } finally {
      clearTimeout(timer);
    }
    const remembered = cache?.images && typeof cache.images === 'object' ? cache.images : {};
    const fromFeed = new Set();
    const pending = [];
    const queued = new Set();
    for (const batch of batches) {
      if (batch?.source?.status !== 'ok') continue;
      for (const item of batch.articles) if (item?.url && item.imageUrl) fromFeed.add(item.url);
      await yieldLoop();
    }
    for (const batch of batches) {
      if (batch?.source?.status !== 'ok') continue;
      for (const item of batch.articles) {
        if (!item?.url || fromFeed.has(item.url) || queued.has(item.url)) continue;
        const storedImage = archive.imageUrl(item.url);
        const archivedImage = storedImage === MESSAGE_CENTER_IMAGE ? storedImage : cleanUrl(storedImage);
        if (archivedImage) {
          item.imageUrl = archivedImage;
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(remembered, item.url)) {
          if (remembered[item.url]) item.imageUrl = remembered[item.url];
          continue;
        }
        queued.add(item.url);
        pending.push(item);
      }
      await yieldLoop();
    }
    // Feeds stay inside their deadline. Only the stories this page can show are looked up, and a miss is remembered.
    await yieldLoop();
    const discovered = await discoverImages(imageLookupTargets(pending, batches, now()), { fetchImpl, timeoutMs: Math.min(timeoutMs, 6_000), budgetMs: imageBudgetMs, concurrency: imageConcurrency, signal: controller.signal });
    const images = {};
    for (const batch of batches) {
      for (const item of batch?.articles || []) {
        if (!item?.url || fromFeed.has(item.url)) continue;
        const known = discovered.has(item.url) ? discovered.get(item.url) : (Object.prototype.hasOwnProperty.call(remembered, item.url) ? remembered[item.url] : null);
        if (known === null) continue;
        images[item.url] = known || '';
        if (known && !item.imageUrl) item.imageUrl = known;
      }
    }
    cache = { version: 1, checkedAt: now(), updatedAt: successes ? new Date(now()).toISOString() : cache?.updatedAt || null, batches, images };
    snapshot(cache);
    await yieldLoop();
    const liveArticles = [];
    for (const batch of batches) for (const item of batch?.articles || []) if (item?.url) liveArticles.push(item);
    await archive.remember(liveArticles);
    if (resolvedCacheFile) {
      try { await writeAtomic(resolvedCacheFile, JSON.stringify(cache)); }
      catch (err) { console.warn(`Newsroom cache write failed: ${err.message}`); }
    }
    snapshots.delete(cache);
    return snapshot(cache);
    } finally {
      if (refreshAbort === controller) refreshAbort = null;
    }
  }
  // One refresh at a time; overlapping callers share the same promise.
  function refreshOnce(force) {
    if (!inflight) inflight = refresh(force).finally(() => { inflight = null; });
    return inflight;
  }
  function kickRefresh(force) {
    refreshOnce(force).catch(error => {
      console.warn(`Newsroom background refresh failed: ${error.message}`);
    });
  }
  async function getNewsInBackground(force) {
    await loadSaved();
    if (!cache) return refreshOnce(false);
    const saved = snapshot(cache);
    const age = Number.isFinite(cache.checkedAt) ? now() - cache.checkedAt : Infinity;
    if (force || !(age >= 0 && age < ttlMs)) kickRefresh(force);
    return saved;
  }
  async function loop() {
    if (!looping) return;
    try { await refreshOnce(false); }
    catch (error) { console.warn(`Newsroom background refresh failed: ${error.message}`); }
    if (!looping) return;
    timer = setTimeout(loop, ttlMs);
  }
  return {
    getNews({ force = false, background = false } = {}) {
      return background ? getNewsInBackground(force) : refreshOnce(force);
    },
    start() {
      if (looping) return;
      looping = true;
      loop();
    },
    stop() {
      stopped = true;
      looping = false;
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
      refreshAbort?.abort(new Error('Newsroom refresh stopped'));
      stopParseWorker();
    },
  };
}

function publishedArticle(article, stale) {
  const published = { ...article, stale };
  delete published.firstSeenAt;
  delete published.lastSeenAt;
  if (typeof published.imageUrl === 'string') published.imageUrl = httpsRecordImage(published.imageUrl);
  return published;
}

// Flatten batches, drop duplicate URLs, newest first. Used by both TTL hits and fresh refreshes.
function output(cache, minRefreshMs, archive) {
  const newestFirst = (a, b) => sortTime(b.publishedAt, cache.checkedAt) - sortTime(a.publishedAt, cache.checkedAt);
  const unique = new Map();
  const sources = [];
  for (const batch of cache.batches) {
    let articleCount = 0;
    for (const cached of batch.articles) {
      const article = externalNewsArticle(cached);
      if (!article) continue;
      articleCount++;
      if (!unique.has(article.url)) unique.set(article.url, publishedArticle(article, batch.source.status === 'stale'));
    }
    sources.push({ ...batch.source, articleCount });
  }
  const liveArticles = [...unique.values()].sort(newestFirst);
  const liveUrls = new Set(unique.keys());
  for (const cached of archive?.archivedOnly(liveUrls) || []) {
    const article = externalNewsArticle(cached);
    if (!article || unique.has(article.url)) continue;
    unique.set(article.url, publishedArticle(article, false));
  }
  const articles = [...unique.values()].sort(newestFirst);
  return {
    articles, liveArticles, sources, updatedAt: cache.updatedAt, checkedAt: new Date(cache.checkedAt).toISOString(),
    refreshAvailableAt: new Date(cache.checkedAt + minRefreshMs).toISOString(), frontPageIds: selectFrontPage(liveArticles, { now: cache.checkedAt }),
  };
}
