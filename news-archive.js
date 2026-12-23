// Rolling 4-week article archive, stored separately from the live news.json snapshot.
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { externalNewsArticle } from './news-policy.js';

export const ARCHIVE_RETENTION_MS = 28 * 24 * 60 * 60 * 1000;
export const ARCHIVE_VERSION = 1;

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

function copyArticleFields(source = {}) {
  const article = {};
  for (const field of ARTICLE_FIELDS) {
    if (source[field] !== undefined) article[field] = source[field];
  }
  return article;
}

function canonicalRecord(raw, cleanUrl) {
  if (!raw || typeof raw !== 'object') return null;
  const url = cleanUrl(raw.url);
  if (!url) return null;
  const article = externalNewsArticle({ ...copyArticleFields(raw), url });
  if (!article?.title || !article.id) return null;
  const firstSeenAt = parseTime(raw.firstSeenAt) != null ? new Date(parseTime(raw.firstSeenAt)).toISOString() : null;
  const lastSeenAt = parseTime(raw.lastSeenAt) != null ? new Date(parseTime(raw.lastSeenAt)).toISOString() : null;
  if (!firstSeenAt || !lastSeenAt) return null;
  return { ...article, url, firstSeenAt, lastSeenAt };
}

export function emptyArchive() {
  return { version: ARCHIVE_VERSION, updatedAt: null, articles: {} };
}

export function parseArchive(raw, cleanUrl) {
  const archive = emptyArchive();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return archive;
  const records = raw.articles && typeof raw.articles === 'object' && !Array.isArray(raw.articles)
    ? Object.values(raw.articles)
    : Array.isArray(raw.articles) ? raw.articles : [];
  for (const rawRecord of records) {
    const record = canonicalRecord(rawRecord, cleanUrl);
    if (!record) continue;
    const previous = archive.articles[record.url];
    if (!previous || Date.parse(record.lastSeenAt) >= Date.parse(previous.lastSeenAt)) {
      archive.articles[record.url] = previous
        ? { ...record, firstSeenAt: Date.parse(previous.firstSeenAt) <= Date.parse(record.firstSeenAt) ? previous.firstSeenAt : record.firstSeenAt }
        : record;
    }
  }
  if (typeof raw.updatedAt === 'string') archive.updatedAt = raw.updatedAt;
  return archive;
}

export async function loadArchive(archiveFile, cleanUrl, warn = console.warn) {
  if (!archiveFile) return emptyArchive();
  try {
    return parseArchive(JSON.parse(await readFile(archiveFile, 'utf8')), cleanUrl);
  } catch (err) {
    if (err?.code !== 'ENOENT') warn(`News archive unreadable (${archiveFile}): ${err.message}`);
    return emptyArchive();
  }
}

export async function writeArchive(archiveFile, archive) {
  if (!archiveFile) return false;
  await mkdir(dirname(archiveFile), { recursive: true });
  const temp = `${archiveFile}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(archive), { mode: 0o600 });
  await rename(temp, archiveFile);
  await chmod(archiveFile, 0o600);
  return true;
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

export function pruneArchive(archive, { nowMs, liveUrls = new Set(), retentionMs = ARCHIVE_RETENTION_MS } = {}) {
  const cutoff = nowMs - retentionMs;
  for (const [url, record] of Object.entries(archive.articles)) {
    if (liveUrls.has(url)) continue;
    const lastSeen = parseTime(record?.lastSeenAt);
    if (lastSeen == null || lastSeen < cutoff) delete archive.articles[url];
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
    archive = await loadArchive(file, cleanUrl, warn);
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
