import { TOPICS, TOPIC_BY_ID, matchesTopic, isMicrosoftStory } from './assets/news-topics.js';
import { SECTORS, SECTOR_BY_ID, matchesSector } from './assets/news-sectors.js';
import { classifySector } from './sector-classifier.js';
import { searchHaystack } from './assets/search.js';
import { countLast24h, isWithinLast24h } from './assets/coverage-pulse.js';
import { externalNewsArticle } from './news-policy.js';

const ALLOWED = new Set(['topic', 'sector', 'query', 'offset', 'limit', 'microsoftFilter', 'refresh']);
export function newsQuery(params, { search = false } = {}) {
  const allowed = search ? new Set(['query']) : ALLOWED;
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) throw new Error('Unsupported or repeated query parameter');
  }
  const integer = (key, fallback, max, min = 0) => {
    if (!params.has(key)) return fallback;
    const raw = params.get(key);
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new Error(`Invalid ${key}`);
    return Number(raw);
  };
  const topic = params.get('topic') || 'all';
  const sector = params.get('sector') || 'all';
  const microsoftFilter = params.get('microsoftFilter') || 'all';
  const query = (params.get('query') || '').trim();
  if (!TOPIC_BY_ID.has(topic) || !SECTOR_BY_ID.has(sector) || !['all', 'news', 'message-center'].includes(microsoftFilter) || query.length > 200) throw new Error('Invalid news filter');
  if (params.has('refresh') && params.get('refresh') !== '1') throw new Error('Invalid refresh');
  return { topic, sector, microsoftFilter, query, offset: integer('offset', 0, 100_000), limit: integer('limit', 40, 100, 1), force: params.get('refresh') === '1' };
}

function withSectors(article) {
  if (Array.isArray(article.sectors) && article.sectors.length) return article;
  const classified = classifySector({ title: article.title, summary: article.summary });
  return { ...article, sectors: classified.sectors, sectorScore: classified.sectorScore };
}

// Weak keys release old snapshots; one normalization/search index per refresh.
const indexes = new WeakMap();
function indexFor(snapshot) {
  if (!indexes.has(snapshot)) {
    const articles = (snapshot.articles || []).map(externalNewsArticle).filter(Boolean).map(withSectors);
    const liveSource = Array.isArray(snapshot.liveArticles) ? snapshot.liveArticles : snapshot.articles;
    const liveArticles = (liveSource || []).map(externalNewsArticle).filter(Boolean).map(withSectors);
    indexes.set(snapshot, {
      articles, liveArticles, entries: articles.map(article => ({ article, text: searchHaystack(article) })),
      topicCounts: Object.fromEntries(TOPICS.map(topic => [topic.id, articles.filter(a => matchesTopic(a, topic.id)).length])),
      frontPage: (() => {
        const byId = new Map(articles.map(article => [article.id, article]));
        return (snapshot.frontPageIds || []).map(id => byId.get(id)).filter(Boolean).slice(0, 8);
      })(),
    });
  }
  return indexes.get(snapshot);
}

export function newsPage(snapshot, options = {}) {
  const { topic = 'all', sector = 'all', microsoftFilter = 'all', query = '', offset = 0, limit = 40 } = options;
  const index = indexFor(snapshot);
  const q = query.toLowerCase();
  const topicEntries = index.entries.filter(({ article, text }) => matchesTopic(article, topic, microsoftFilter) && text.includes(q));
  const sectorCounts = Object.fromEntries(SECTORS.map(item => [
    item.id,
    item.id === 'all'
      ? topicEntries.length
      : topicEntries.filter(({ article }) => matchesSector(article, item.id)).length,
  ]));
  const matches = sector === 'all'
    ? topicEntries
    : topicEntries.filter(({ article }) => matchesSector(article, sector));
  const minute = Math.floor(Date.now() / 60000);
  if (index.pulseMinute !== minute) {
    index.pulseMinute = minute;
    index.pulseCounts = countLast24h(index.liveArticles, { isMicrosoftStory });
    index.storiesLast24h = index.liveArticles.filter(article => isWithinLast24h(article.publishedAt)).length;
  }
  const articles = matches.slice(offset, offset + limit).map(entry => entry.article);
  return {
    articles, sources: snapshot.sources || [], updatedAt: snapshot.updatedAt || null,
    checkedAt: snapshot.checkedAt || null, refreshAvailableAt: snapshot.refreshAvailableAt || null,
    frontPage: index.frontPage, frontPageIds: index.frontPage.map(article => article.id),
    topicCounts: index.topicCounts,
    sectorCounts,
    pulseCounts: index.pulseCounts, storiesLast24h: index.storiesLast24h,
    total: matches.length, totalArticles: index.entries.length,
    offset, limit, nextOffset: offset + articles.length < matches.length ? offset + articles.length : null,
  };
}

export function headlineSearch(snapshot, query = '') {
  const q = query.toLowerCase();
  return { articles: indexFor(snapshot).entries.filter(entry => entry.text.includes(q)).slice(0, q ? 20 : 8)
    .map(({ article }) => ({
      title: article.title,
      url: article.url,
      source: article.source,
      category: article.category || article.topic || '',
      stale: Boolean(article.stale),
    })) };
}
