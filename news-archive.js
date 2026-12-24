// Rolling 4-week article archive, stored separately from the live news.json snapshot.
import { createHash, randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { externalNewsArticle } from './news-policy.js';
import { MESSAGE_CENTER_IMAGE } from './assets/news-topics.js';

export const ARCHIVE_RETENTION_MS = 28 * 24 * 60 * 60 * 1000;
export const ARCHIVE_VERSION = 1;
export const ARCHIVE_MAX_BYTES = 20 * 1024 * 1024;
export const ARCHIVE_MAX_RECORDS = 20_000;
export const ARCHIVE_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const TITLE_MAX_LENGTH = 500;
export const SUMMARY_MAX_LENGTH = 600;
export const SOURCE_MAX_LENGTH = 200;

const ARTICLE_ID = /^[a-f0-9]{24}$/;
const ARTICLE_FIELDS = [
  'id', 'title', 'url', 'source', 'publishedAt', 'summary', 'imageUrl',
  'sourceCategory', 'category', 'topicScore', 'sectors', 'sectorScore',
];

function isoNow(nowMs) {
  return new Date(nowMs).toISOString();
}

function parseTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function articleId(url) {
  return createHash('sha256').update(url).digest('hex').slice(0, 24);
}

function boundedTimestamp(value, nowMs, skewMs = ARCHIVE_CLOCK_SKEW_MS) {
  const time = parseTime(value);
  if (time == null) return null;
  if (time > nowMs + skewMs) return isoNow(nowMs);
  return new Date(time).toISOString();
}

function copyArticleFields(source = {}) {
  const article = {};
  for (const field of ARTICLE_FIELDS) {
    if (source[field] !== undefined) article[field] = source[field];
  }
  return article;
}

function canonicalRecord(raw, cleanUrl, nowMs) {
  if (!raw || typeof raw !== 'object') return null;
  const url = cleanUrl(raw.url);
  if (!url) return null;
  if (typeof raw.title !== 'string' || typeof raw.summary !== 'string' || typeof raw.source !== 'string') return null;
  const title = raw.title.trim().slice(0, TITLE_MAX_LENGTH);
  const summary = raw.summary.slice(0, SUMMARY_MAX_LENGTH);
  const source = raw.source.trim().slice(0, SOURCE_MAX_LENGTH);
  if (!title || !source) return null;
  const publishedMs = parseTime(raw.publishedAt);
  if (publishedMs == null) return null;
  const imageUrl = raw.imageUrl === MESSAGE_CENTER_IMAGE
    ? MESSAGE_CENTER_IMAGE
    : (raw.imageUrl == null || raw.imageUrl === '' ? undefined : cleanUrl(raw.imageUrl));
  const id = typeof raw.id === 'string' && ARTICLE_ID.test(raw.id) ? raw.id : articleId(url);
  const fields = copyArticleFields(raw);
  delete fields.imageUrl;
  const article = externalNewsArticle({
    ...fields,
    id,
    title,
    summary,
    source,
    url,
    publishedAt: new Date(publishedMs).toISOString(),
    ...(imageUrl ? { imageUrl } : {}),
  });
  if (!article?.title || !article.id) return null;
  if (article.imageUrl && article.imageUrl !== MESSAGE_CENTER_IMAGE) {
    const cleanedImage = cleanUrl(article.imageUrl);
    if (cleanedImage) article.imageUrl = cleanedImage;
    else delete article.imageUrl;
  }
  const firstSeenAt = boundedTimestamp(raw.firstSeenAt, nowMs);
  const lastSeenAt = boundedTimestamp(raw.lastSeenAt, nowMs);
  if (!firstSeenAt || !lastSeenAt) return null;
  return {
    ...article,
    url,
    firstSeenAt: Date.parse(firstSeenAt) <= Date.parse(lastSeenAt) ? firstSeenAt : lastSeenAt,
    lastSeenAt,
  };
}

export function emptyArchive() {
  return { version: ARCHIVE_VERSION, updatedAt: null, articles: {} };
}

export function parseArchive(raw, cleanUrl, { nowMs = Date.now(), maxRecords = ARCHIVE_MAX_RECORDS } = {}) {
  const archive = emptyArchive();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return archive;
  const records = raw.articles && typeof raw.articles === 'object' && !Array.isArray(raw.articles)
    ? Object.values(raw.articles)
    : Array.isArray(raw.articles) ? raw.articles : [];
  for (const rawRecord of records) {
    const record = canonicalRecord(rawRecord, cleanUrl, nowMs);
    if (!record) continue;
    const previous = archive.articles[record.url];
    if (!previous || Date.parse(record.lastSeenAt) >= Date.parse(previous.lastSeenAt)) {
      archive.articles[record.url] = previous
        ? { ...record, firstSeenAt: Date.parse(previous.firstSeenAt) <= Date.parse(record.firstSeenAt) ? previous.firstSeenAt : record.firstSeenAt }
        : record;
    }
  }
  const urls = Object.keys(archive.articles);
  if (urls.length > maxRecords) {
    urls.sort((a, b) => Date.parse(archive.articles[b].lastSeenAt) - Date.parse(archive.articles[a].lastSeenAt));
    for (const url of urls.slice(maxRecords)) delete archive.articles[url];
  }
  if (typeof raw.updatedAt === 'string') archive.updatedAt = raw.updatedAt;
  return archive;
}

export async function loadArchive(archiveFile, cleanUrl, warn = console.warn, { nowMs = Date.now(), maxBytes = ARCHIVE_MAX_BYTES, maxRecords = ARCHIVE_MAX_RECORDS } = {}) {
  if (!archiveFile) return emptyArchive();
  try {
    const info = await lstat(archiveFile);
    if (info.isSymbolicLink() || !info.isFile()) {
      warn(`News archive unreadable (${archiveFile}): not a regular file`);
      return emptyArchive();
    }
    if (info.size > maxBytes) {
      warn(`News archive unreadable (${archiveFile}): exceeds ${maxBytes} byte limit`);
      return emptyArchive();
    }
    return parseArchive(JSON.parse(await readFile(archiveFile, 'utf8')), cleanUrl, { nowMs, maxRecords });
  } catch (err) {
    if (err?.code !== 'ENOENT') warn(`News archive unreadable (${archiveFile}): ${err.message}`);
    return emptyArchive();
  }
}

export async function writeArchive(archiveFile, archive) {
  if (!archiveFile) return false;
  await mkdir(dirname(archiveFile), { recursive: true });
  const temp = `${archiveFile}.${randomBytes(16).toString('hex')}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(archive), { flag: 'wx', mode: 0o600 });
    await rename(temp, archiveFile);
    await chmod(archiveFile, 0o600);
    return true;
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

function mergeImage(next, previous) {
  if (typeof next?.imageUrl === 'string' && next.imageUrl) return next.imageUrl;
  if (typeof previous?.imageUrl === 'string' && previous.imageUrl) return previous.imageUrl;
  return next?.imageUrl;
}

// Live batches win field updates; original firstSeenAt is preserved; lastSeenAt always bumps.
export function rememberLiveArticles(archive, liveArticles, { nowMs, cleanUrl }) {
  const seenAt = isoNow(nowMs);
  const liveUrls = new Set();
  for (const raw of liveArticles) {
    const url = cleanUrl(raw?.url);
    const article = url ? externalNewsArticle({ ...raw, url }) : null;
    if (!article?.title || !article.id) continue;
    liveUrls.add(url);
    const previous = archive.articles[url];
    const imageUrl = mergeImage(article, previous);
    const next = {
      ...copyArticleFields(article),
      url,
      firstSeenAt: previous?.firstSeenAt || seenAt,
      lastSeenAt: seenAt,
    };
    if (imageUrl) next.imageUrl = imageUrl;
    else delete next.imageUrl;
    archive.articles[url] = next;
  }
  archive.updatedAt = seenAt;
  return liveUrls;
}

export function pruneArchive(archive, { nowMs, liveUrls = new Set(), retentionMs = ARCHIVE_RETENTION_MS, skewMs = ARCHIVE_CLOCK_SKEW_MS } = {}) {
  const cutoff = nowMs - retentionMs;
  const latest = nowMs + skewMs;
  for (const [url, record] of Object.entries(archive.articles)) {
    if (liveUrls.has(url)) continue;
    const lastSeen = parseTime(record?.lastSeenAt);
    if (lastSeen == null || lastSeen < cutoff || lastSeen > latest) delete archive.articles[url];
  }
  return archive;
}

export function archivedOnlyArticles(archive, liveUrls = new Set()) {
  return Object.values(archive.articles)
    .filter(record => record?.url && !liveUrls.has(record.url))
    .map(record => copyArticleFields(record));
}

export function archivedImageUrl(archive, url) {
  const imageUrl = archive?.articles?.[url]?.imageUrl;
  return typeof imageUrl === 'string' && imageUrl ? imageUrl : null;
}

export function createNewsArchive({ archiveFile, cleanUrl, now = Date.now, warn = console.warn, retentionMs = ARCHIVE_RETENTION_MS } = {}) {
  let archive = emptyArchive();
  let loaded = false;
  let file = archiveFile || null;

  async function ensureLoaded() {
    if (loaded) return archive;
    loaded = true;
    archive = await loadArchive(file, cleanUrl, warn, { nowMs: now() });
    return archive;
  }

  return {
    setFile(nextFile) { file = nextFile || null; loaded = false; archive = emptyArchive(); },
    getFile() { return file; },
    async load() { return ensureLoaded(); },
    snapshot() { return archive; },
    imageUrl(url) { return archivedImageUrl(archive, url); },
    archivedOnly(liveUrls) { return archivedOnlyArticles(archive, liveUrls); },
    async remember(liveArticles) {
      await ensureLoaded();
      const liveUrls = rememberLiveArticles(archive, liveArticles, { nowMs: now(), cleanUrl });
      pruneArchive(archive, { nowMs: now(), liveUrls, retentionMs });
      if (!file) return { archive, persisted: false, liveUrls };
      try {
        await writeArchive(file, archive);
        return { archive, persisted: true, liveUrls };
      } catch (err) {
        warn(`News archive write failed: ${err.message}`);
        return { archive, persisted: false, liveUrls };
      }
    },
  };
}
