// Newsroom body. Filter chips occupy their space before counts arrive.
// Story cards are filled per request so /newsroom HTML is readable without JavaScript.
import { PULSE_TOPICS } from './assets/coverage-pulse.js';
import { TOPIC_BY_ID } from './assets/news-topics.js';
import { SECTORS } from './assets/news-sectors.js';
import { newsroomFeedHtml } from './article-card-html.js';
import { describeEmptyState } from './newsroom-states.js';
import { escapeHtml } from './blog.js';
import { filtersFromSearch } from './assets/newsroom-filters.js';
import { newsPage } from './news-api.js';

const topicChip = topic => `<span class="btn btn-ghost filter-pill" style="--topic-color:${TOPIC_BY_ID.get(topic.id)?.color || 'currentColor'}" aria-hidden="true"><span class="filter-pill-dot"></span><span class="coverage-pulse-chip-label">${topic.name}</span><span class="coverage-pulse-chip-count"></span></span>`;
const sectorChip = sector => `<span class="btn btn-ghost filter-pill" aria-hidden="true"><span class="sector-filter-chip-label">${sector.name}</span><span class="filter-pill-count"></span></span>`;
const SKELETON = '<article class="story skeleton-story" aria-hidden="true"><div class="skeleton-line"></div><div class="skeleton-title"><div class="skeleton-line"></div><div class="skeleton-line"></div></div><div class="skeleton-line"></div></article>';

export function newsroomShell(html) {
  return html
    .replace('<!-- topic-chips -->', PULSE_TOPICS.map(topicChip).join(''))
    .replace('<!-- sector-chips -->', SECTORS.map(sectorChip).join(''))
    .replace('<!-- feed-skeleton -->', SKELETON.repeat(4));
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
  const feed = newsroomFeedHtml(page, { loadError });
  const empty = describeEmptyState({
    loading: false,
    articleCount: page.totalArticles || 0,
    visibleCount: page.articles?.length || 0,
    sources: page.sources || [],
    loadError,
    hasQuery: Boolean(filters.query),
    hasTopic: filters.topic !== 'all',
    hasSector: filters.sector !== 'all',
    view: 'briefing',
  });
  return shell
    .replace(`<div class="feed" id="feed" aria-busy="true">${SKELETON.repeat(4)}</div>`, `<div class="feed" id="feed" aria-busy="false">${feed}</div>`)
    .replace(/<div class="empty" id="empty" hidden>[\s\S]*?<\/div>\n    <\/section>/, `${emptyMarkup(empty)}\n    </section>`);
}
