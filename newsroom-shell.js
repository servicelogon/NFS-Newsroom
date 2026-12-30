// Newsroom body. Filter chips occupy their space before counts arrive.
// Story cards are filled per request so /newsroom HTML is readable without JavaScript.
import { PULSE_TOPICS } from './assets/coverage-pulse.js';
import { TOPIC_BY_ID } from './assets/news-topics.js';
import { SECTORS, SECTOR_BY_ID } from './assets/news-sectors.js';
import { newsroomCards } from './article-card-html.js';
import { describeEmptyState } from './newsroom-states.js';
import { escapeHtml } from './blog.js';
import { filtersFromSearch } from './assets/newsroom-filters.js';
import { newsPage } from './news-api.js';

// Inert stand-ins. assets/newsroom.js replaces them with working buttons.
const topicChip = topic => `<span class="btn btn-ghost filter-pill" data-topic-color="${TOPIC_BY_ID.get(topic.id)?.color || 'currentColor'}" aria-hidden="true"><span class="filter-pill-dot"></span><span class="coverage-pulse-chip-label">${topic.name}</span><span class="coverage-pulse-chip-count"></span></span>`;
const sectorChip = sector => `<span class="btn btn-ghost filter-pill" aria-hidden="true"><span class="sector-filter-chip-label">${sector.name}</span><span class="filter-pill-count"></span></span>`;
const SKELETON = '<article class="story skeleton-story" aria-hidden="true"><div class="skeleton-line"></div><div class="skeleton-title"><div class="skeleton-line"></div><div class="skeleton-line"></div></div><div class="skeleton-line"></div></article>';
const insert = (html, needle, value) => html.replace(needle, () => value);

export function newsroomShell(html) {
  return html
    .replace('<!-- topic-chips -->', () => PULSE_TOPICS.map(topicChip).join(''))
    .replace('<!-- sector-chips -->', () => SECTORS.map(sectorChip).join(''))
    .replace('<!-- feed-skeleton -->', () => SKELETON.repeat(4));
}

function briefingStatus(filters, page) {
  const count = Number(page.total) || 0;
  const noun = count === 1 ? 'article' : 'articles';
  const pulseTopic = PULSE_TOPICS.find(item => item.id === filters.topic);
  const sector = SECTOR_BY_ID.get(filters.sector);
  const hasTopic = Boolean(pulseTopic && filters.topic !== 'all');
  const hasSector = Boolean(sector && filters.sector !== 'all');
  const hasQuery = Boolean(filters.query);
  if (!hasTopic && !hasSector && !hasQuery) return 'Showing all coverage.';
  if (hasQuery) {
    const scope = hasTopic && hasSector
      ? `${pulseTopic.name} in ${sector.name}`
      : hasTopic
        ? pulseTopic.name
        : hasSector
          ? sector.name
          : '';
    return scope
      ? `Showing ${scope} matching “${filters.query}”, ${count} ${noun}.`
      : `Showing matches for “${filters.query}”, ${count} ${noun}.`;
  }
  if (hasTopic && hasSector) return `Showing ${pulseTopic.name} in ${sector.name}, ${count} ${noun}.`;
  if (hasTopic) return `Showing ${pulseTopic.name}, ${count} ${noun}.`;
  return `Showing ${sector.name}, ${count} ${noun}.`;
}

function applyFilterChrome(html, filters, page) {
  const topic = TOPIC_BY_ID.get(filters.topic);
  const sector = SECTOR_BY_ID.get(filters.sector);
  const title = filters.topic === 'all' && filters.sector === 'all'
    ? 'Latest coverage'
    : filters.topic !== 'all' && filters.sector !== 'all'
      ? `${topic.name} · ${sector.name}`
      : filters.topic !== 'all'
        ? topic.name
        : sector.name;
  const description = filters.sector !== 'all' && filters.topic === 'all'
    ? sector.description
    : topic.description;
  const filtered = filters.topic !== 'all' || filters.sector !== 'all' || filters.microsoftFilter !== 'all' || Boolean(filters.query);
  const queryValue = filters.query ? ` value="${escapeHtml(filters.query)}"` : '';
  let next = insert(html, '<h2 id="section-title">Latest coverage</h2>', `<h2 id="section-title">${escapeHtml(title)}</h2>`);
  next = insert(next, '<p class="description" id="description">The bigger picture, without the noise.</p>', `<p class="description" id="description">${escapeHtml(description)}</p>`);
  next = insert(next, '<p id="briefing-status" class="briefing-status" role="status" aria-live="polite"></p>', `<p id="briefing-status" class="briefing-status" role="status" aria-live="polite">${escapeHtml(briefingStatus(filters, page))}</p>`);
  next = insert(next, '<input type="search" id="newsroom-query" class="newsroom-query" maxlength="200" placeholder="Filter headlines…" aria-label="Filter newsroom headlines" autocomplete="off" spellcheck="false">', `<input type="search" id="newsroom-query" class="newsroom-query" maxlength="200" placeholder="Filter headlines…" aria-label="Filter newsroom headlines" autocomplete="off" spellcheck="false"${queryValue}>`);
  if (filtered) {
    next = insert(next, '<button type="button" id="clear-filters" class="btn btn-ghost clear-filters-pill" hidden>Clear filters</button>', '<button type="button" id="clear-filters" class="btn btn-ghost clear-filters-pill">Clear filters</button>');
  }
  if (filters.topic === 'microsoft') {
    next = insert(next, '<div class="microsoft-filter" id="microsoft-filter" aria-label="Microsoft feed filters" hidden>', '<div class="microsoft-filter" id="microsoft-filter" aria-label="Microsoft feed filters">');
    for (const value of ['all', 'news', 'message-center']) {
      const pressed = filters.microsoftFilter === value;
      next = insert(next, `data-microsoft-filter="${value}" aria-pressed="${value === 'all' ? 'true' : 'false'}"`, `data-microsoft-filter="${value}" aria-pressed="${pressed}"`);
    }
  }
  return next;
}

function emptyMarkup(empty) {
  if (!empty) {
    return '<div class="empty" id="empty" hidden>\n        <span class="eyebrow" data-empty-eyebrow></span><h2 data-empty-title></h2><p data-empty-copy></p>\n        <div class="empty-actions"><button class="btn btn-ghost" id="reset" type="button" data-empty-reset>Show all coverage</button></div>\n      </div>';
  }
  const resetHidden = empty.reset ? '' : ' hidden';
  return `<div class="empty" id="empty">\n        <span class="eyebrow" data-empty-eyebrow>${escapeHtml(empty.eyebrow)}</span><h2 data-empty-title>${escapeHtml(empty.title)}</h2><p data-empty-copy>${escapeHtml(empty.body)}</p>\n        <div class="empty-actions"${empty.reset ? '' : ' hidden'}><button class="btn btn-ghost" id="reset" type="button" data-empty-reset${resetHidden}>Show all coverage</button></div>\n      </div>`;
}

export function renderNewsroomBody(html, { snapshot = null, search = '', loadError = '' } = {}) {
  const shell = newsroomShell(html);
  if (!snapshot && !loadError) return shell;
  const filters = filtersFromSearch(search);
  const page = snapshot
    ? newsPage(snapshot, { topic: filters.topic, sector: filters.sector, microsoftFilter: filters.microsoftFilter, query: filters.query, limit: 40, offset: 0 })
    : { articles: [], sources: [], total: 0, totalArticles: 0 };
  const cards = newsroomCards(page, { loadError });
  const feed = cards.join('');
  const visibleCount = cards.length;
  const dropped = Math.max(0, (page.articles?.length || 0) - visibleCount);
  const chromePage = dropped
    ? { ...page, total: Math.max(0, (page.total || 0) - dropped), totalArticles: Math.max(0, (page.totalArticles || 0) - dropped) }
    : page;
  const empty = describeEmptyState({
    loading: false,
    articleCount: chromePage.totalArticles || 0,
    visibleCount,
    sources: page.sources || [],
    loadError,
    hasQuery: Boolean(filters.query),
    hasTopic: filters.topic !== 'all',
    hasSector: filters.sector !== 'all',
    view: 'briefing',
  });
  const withChrome = applyFilterChrome(shell, filters, chromePage);
  const withFeed = insert(withChrome, `<div class="feed" id="feed" aria-busy="true">${SKELETON.repeat(4)}</div>`, `<div class="feed" id="feed" aria-busy="false">${feed}</div>`);
  return withFeed.replace(/<div class="empty" id="empty" hidden>[\s\S]*?<\/div>\n    <\/section>/, () => `${emptyMarkup(empty)}\n    </section>`);
}
