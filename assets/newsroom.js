import { TOPIC_BY_ID } from './news-topics.js';
import { SECTORS, SECTOR_BY_ID } from './news-sectors.js';
import { PULSE_TOPICS, describeCoveragePulse, shouldShowCoveragePulse } from './coverage-pulse.js';
import { describeEmptyState, describeFrontPageStatus, summarizeSourceHealth } from '/assets/newsroom-states.js';
import { createArticleCard } from './article-card.js';
import { formatTimestamp } from './dates.js';
import { filtersFromSearch, searchFromFilters } from './newsroom-filters.js';

const $ = selector => document.querySelector(selector);
const state = {
  topic: 'all', sector: 'all', microsoftFilter: 'all', query: '', stories: [], frontPage: [],
  sources: [], total: 0, totalArticles: 0, nextOffset: null, pulseCounts: {}, sectorCounts: {},
  storiesLast24h: 0, checkedAt: null, loading: true, error: '',
};
let controller, switchMotion = false;
let requestId = 0;
let hydrated = false;
let ssrViewKey = '';
let mobileFiltersOpen = false;
let queryTimer = 0;
const viewKey = () => JSON.stringify([state.topic, state.sector, state.microsoftFilter, state.query]);
const PULSE_NOTE = 'Select a category or sector to filter. Category numbers show 24-hour volume; Microsoft coverage overlaps other topics.';
const touchFocusChips = new WeakSet();

function pulseActionLabel(topic, pressed) {
  if (!state.totalArticles) return `Filter briefing to ${topic.name}`;
  return pressed
    ? `${topic.name} filter on, ${topic.count} articles in the last 24 hours. Activate to clear.`
    : `Filter briefing to ${topic.name}, ${topic.count} articles in the last 24 hours`;
}

function paintAllCoveragePill(button) {
  const pressed = state.topic === 'all';
  button.setAttribute('aria-pressed', String(pressed));
  button.setAttribute('aria-label', pressed ? 'All coverage selected' : 'Show all categories');
}

function createAllCoveragePill() {
  const button = document.createElement('button');
  button.id = 'pulse-all-coverage';
  button.className = 'btn btn-ghost filter-pill coverage-pulse-all';
  button.type = 'button';
  button.textContent = 'All coverage';
  paintAllCoveragePill(button);
  button.addEventListener('click', () => {
    if (state.topic === 'all' && state.microsoftFilter === 'all') return;
    switchMotion = true;
    selectTopic('all');
  });
  return button;
}

function paintPulseChip(button, topic) {
  const pressed = state.topic === topic.id;
  button.setAttribute('aria-pressed', String(pressed));
  button.setAttribute('aria-label', pulseActionLabel(topic, pressed));
  button.querySelector('.coverage-pulse-chip-count').textContent = state.totalArticles ? String(topic.count) : '';
}

function previewPulseTopic(topic, color) {
  if (!matchMedia('(hover: hover)').matches || !color) return;
  previewNewsroomGlobe?.({ id: topic.id, color });
}

function createPulseChip(topic) {
  const button = document.createElement('button');
  button.className = 'btn btn-ghost filter-pill coverage-pulse-chip';
  button.type = 'button';
  button.dataset.topic = topic.id;
  const palette = TOPIC_BY_ID.get(topic.id);
  if (palette?.color) button.style.setProperty('--topic-color', palette.color);
  const dot = document.createElement('span');
  dot.className = 'filter-pill-dot';
  dot.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'coverage-pulse-chip-label';
  label.textContent = topic.name;
  const count = document.createElement('span');
  count.className = 'coverage-pulse-chip-count';
  button.append(dot, label, count);
  paintPulseChip(button, topic);
  button.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') touchFocusChips.add(button);
    else touchFocusChips.delete(button);
  });
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    previewPulseTopic(topic, palette?.color || '');
  });
  button.addEventListener('pointerleave', () => {
    if (document.activeElement === button) return;
    clearNewsroomGlobePreview?.();
  });
  button.addEventListener('focus', () => {
    if (touchFocusChips.has(button)) return;
    previewPulseTopic(topic, palette?.color || '');
  });
  button.addEventListener('blur', () => {
    touchFocusChips.delete(button);
    if (button.matches(':hover') && matchMedia('(hover: hover)').matches) return;
    clearNewsroomGlobePreview?.();
  });
  button.addEventListener('click', () => {
    if (state.topic === topic.id) {
      switchMotion = true;
      selectTopic('all');
      return;
    }
    selectTopic(topic.id);
  });
  return button;
}

function sectorActionLabel(sector, count, pressed) {
  if (!state.totalArticles) return sector.id === 'all' ? 'All sectors' : `Filter briefing to ${sector.name} sector`;
  if (sector.id === 'all') return `All sectors, ${count} ${count === 1 ? 'article' : 'articles'}`;
  return pressed
    ? `${sector.name} sector filter on, ${count} ${count === 1 ? 'article' : 'articles'}. Activate to clear.`
    : `Filter briefing to ${sector.name} sector, ${count} ${count === 1 ? 'article' : 'articles'}`;
}

function paintSectorChip(button, sector) {
  const count = Number(state.sectorCounts?.[sector.id]) || 0;
  const pressed = state.sector === sector.id;
  button.setAttribute('aria-pressed', String(pressed));
  button.setAttribute('aria-label', sectorActionLabel(sector, count, pressed));
  button.querySelector('.filter-pill-count').textContent = state.totalArticles ? String(count) : '';
}

function createSectorChip(sector) {
  const button = document.createElement('button');
  button.className = 'btn btn-ghost filter-pill sector-filter-chip';
  button.type = 'button';
  button.dataset.sector = sector.id;
  const label = document.createElement('span');
  label.className = 'sector-filter-chip-label';
  label.textContent = sector.name;
  const count = document.createElement('span');
  count.className = 'filter-pill-count';
  button.append(label, count);
  paintSectorChip(button, sector);
  button.addEventListener('click', () => {
    if (sector.id === 'all') {
      if (state.sector === 'all') return;
      switchMotion = true;
      selectSector('all');
      return;
    }
    if (state.sector === sector.id) {
      switchMotion = true;
      selectSector('all');
      return;
    }
    selectSector(sector.id);
  });
  return button;
}

function renderSectors(mode) {
  const row = $('#sector-filter-row');
  const strip = $('#sector-filter-strip');
  if (!row || !strip) return;
  row.hidden = mode === 'hidden';
  if (mode === 'hidden') {
    strip.replaceChildren();
    return;
  }
  const chips = [...strip.querySelectorAll(':scope > .sector-filter-chip')];
  const reusable = chips.length === SECTORS.length && chips.every((chip, index) => chip.dataset.sector === SECTORS[index].id);
  if (!reusable) strip.replaceChildren(...SECTORS.map(createSectorChip));
  else SECTORS.forEach((sector, index) => paintSectorChip(chips[index], sector));
}

function describeMobileFilterSummary() {
  const topicLabel = state.topic === 'all'
    ? 'All coverage'
    : (PULSE_TOPICS.find(item => item.id === state.topic)?.name || TOPIC_BY_ID.get(state.topic)?.name || 'All coverage');
  const sectorLabel = SECTOR_BY_ID.get(state.sector)?.name || 'All sectors';
  return `Filters · ${topicLabel} · ${sectorLabel}`;
}

function renderMobileFilterBar(mode) {
  const root = $('#coverage-pulse');
  const bar = $('#mobile-filter-bar');
  const toggle = $('#mobile-filter-toggle');
  if (!root || !bar || !toggle) return;
  bar.hidden = mode === 'hidden';
  root.dataset.mobileFiltersOpen = String(mobileFiltersOpen);
  toggle.setAttribute('aria-expanded', String(mobileFiltersOpen));
  toggle.textContent = describeMobileFilterSummary();
}

function renderPulse() {
  const keptSsr = keptSsrCount();
  const waitingOnApi = !hydrated && keptSsr > 0 && !state.totalArticles;
  const articleCount = state.totalArticles || (!state.loading && !waitingOnApi ? keptSsr : 0);
  const mode = shouldShowCoveragePulse({ loading: state.loading || waitingOnApi, articleCount });
  const root = $('#coverage-pulse');
  root.hidden = mode === 'hidden';
  root.dataset.loading = String(mode === 'placeholder');
  root.setAttribute('aria-busy', String(mode === 'placeholder'));
  const strip = $('#coverage-pulse-strip');
  const lead = $('#coverage-pulse-lead');
  renderMobileFilterBar(mode);
  if (mode !== 'hidden') $('.coverage-pulse-note').textContent = PULSE_NOTE;
  if (mode === 'hidden') {
    strip.replaceChildren();
    renderSectors(mode);
    return;
  }
  const { sentence, topics } = describeCoveragePulse(state.pulseCounts);
  // The filters keep their place while loading; only the numbers are missing.
  lead.textContent = mode === 'ready' ? sentence : '\u00a0';
  const allButton = strip.querySelector(':scope > #pulse-all-coverage');
  const chips = [...strip.querySelectorAll(':scope > .coverage-pulse-chip')];
  const reusable = Boolean(allButton) && chips.length === topics.length && chips.every((chip, index) => chip.dataset.topic === topics[index].id);
  if (!reusable) strip.replaceChildren(createAllCoveragePill(), ...topics.map(createPulseChip));
  else {
    paintAllCoveragePill(allButton);
    topics.forEach((topic, index) => paintPulseChip(chips[index], topic));
  }
  renderSectors(mode);
}

function applyEmptyState(root, visibleCount) {
  const empty = describeEmptyState({
    loading: state.loading, articleCount: state.totalArticles, visibleCount, sources: state.sources,
    loadError: state.error, hasQuery: Boolean(state.query),
    hasTopic: state.topic !== 'all', hasSector: state.sector !== 'all', view: 'briefing',
  });
  root.hidden = !empty;
  if (!empty) return;
  root.querySelector('[data-empty-eyebrow]').textContent = empty.eyebrow;
  root.querySelector('[data-empty-title]').textContent = empty.title;
  root.querySelector('[data-empty-copy]').textContent = empty.body;
  root.querySelector('.empty-actions').hidden = !empty.reset;
  root.querySelectorAll('[data-empty-reset]').forEach(button => { button.hidden = !empty.reset; });
  return empty;
}

function ssrStoryCount(container = $('#feed')) {
  return container.querySelectorAll(':scope > .story:not(.skeleton-story)').length;
}

function keptSsrCount() {
  return !hydrated && viewKey() === ssrViewKey ? ssrStoryCount() : 0;
}

function renderCards(container, articles) {
  container.setAttribute('aria-busy', String(state.loading));
  if (articles.length === 0 && !hydrated && viewKey() === ssrViewKey && ssrStoryCount(container)) return;
  if (state.loading && articles.length === 0) {
    container.replaceChildren(...Array.from({ length: 4 }, () => {
      const item = document.createElement('article');
      item.className = 'story skeleton-story';
      item.setAttribute('aria-hidden', 'true');
      item.innerHTML = '<div class="skeleton-line"></div><div class="skeleton-title"><div class="skeleton-line"></div><div class="skeleton-line"></div></div><div class="skeleton-line"></div>';
      return item;
    }));
    return;
  }
  const sources = new Map(state.sources.map(source => [source.name, source]));
  // One ordered DOM list: desktop grid, keyboard traversal, and mobile agree.
  // The first card keeps the lead layout the coverage list already uses.
  container.replaceChildren(...articles.map((story, index) => createArticleCard({ ...story, stale: story.stale || Boolean(state.error) }, { lead: index === 0, source: sources.get(story.source) })).filter(Boolean));
}

function describeBriefingStatus(pulseTopic, sector) {
  const keptSsr = keptSsrCount();
  if (state.loading && !keptSsr) return 'Loading…';
  const count = Number(state.total) || keptSsr || 0;
  const noun = count === 1 ? 'article' : 'articles';
  const hasTopic = Boolean(pulseTopic && state.topic !== 'all');
  const hasSector = Boolean(sector && state.sector !== 'all');
  const hasQuery = Boolean(state.query);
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
      ? `Showing ${scope} matching “${state.query}”, ${count} ${noun}.`
      : `Showing matches for “${state.query}”, ${count} ${noun}.`;
  }
  if (hasTopic && hasSector) return `Showing ${pulseTopic.name} in ${sector.name}, ${count} ${noun}.`;
  if (hasTopic) return `Showing ${pulseTopic.name}, ${count} ${noun}.`;
  return `Showing ${sector.name}, ${count} ${noun}.`;
}

function renderSourceDirectory() {
  const root = $('#source-directory');
  const summary = $('#source-directory-summary');
  const list = $('#source-directory-list');
  if (!root || !summary || !list) return;
  const sources = Array.isArray(state.sources) ? state.sources.filter(source => source && typeof source === 'object') : [];
  if (!sources.length) {
    root.hidden = true;
    list.replaceChildren();
    return;
  }
  root.hidden = false;
  const health = summarizeSourceHealth(sources);
  const reporting = health.ok.length;
  summary.textContent = `${health.total} ${health.total === 1 ? 'source' : 'sources'} · ${reporting} reporting`;
  list.replaceChildren(...sources.map(source => {
    const status = ['ok', 'stale', 'error'].includes(source.status) ? source.status : 'error';
    const item = document.createElement('li');
    item.className = 'source-directory-item';
    const dot = document.createElement('span');
    dot.className = 'source-directory-dot';
    dot.dataset.status = status;
    dot.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'source-directory-name';
    name.textContent = source.name || 'Publisher';
    const badge = document.createElement('span');
    badge.className = 'source-directory-status';
    badge.textContent = status;
    const stamp = document.createElement('span');
    stamp.className = 'source-directory-time';
    stamp.textContent = source.lastSuccessAt ? formatTimestamp(source.lastSuccessAt) : 'Not yet collected';
    item.append(dot, name, badge, stamp);
    if (source.error) {
      const detail = document.createElement('span');
      detail.className = 'source-directory-error';
      detail.textContent = String(source.error);
      item.append(detail);
    }
    return item;
  }));
}

function render() {
  if (switchMotion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const view = $('.content');
    view.classList.remove('is-entering');
    void view.offsetWidth;
    view.classList.add('is-entering');
  }
  switchMotion = false;
  $('#microsoft-filter').hidden = state.topic !== 'microsoft';
  document.querySelectorAll('[data-microsoft-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.microsoftFilter === state.microsoftFilter)));
  const topic = TOPIC_BY_ID.get(state.topic);
  const sector = SECTOR_BY_ID.get(state.sector);
  $('#section-title').textContent = state.topic === 'all' && state.sector === 'all'
    ? 'Latest coverage'
    : state.topic !== 'all' && state.sector !== 'all'
      ? `${topic.name} · ${sector.name}`
      : state.topic !== 'all'
        ? topic.name
        : sector.name;
  $('#description').textContent = state.sector !== 'all' && state.topic === 'all'
    ? sector.description
    : topic.description;
  writeFilters();
  const pulseTopic = PULSE_TOPICS.find(item => item.id === state.topic);
  const briefingText = describeBriefingStatus(pulseTopic, sector);
  const briefingStatus = $('#briefing-status');
  briefingStatus.textContent = briefingText;
  if (briefingText) briefingStatus.setAttribute('aria-label', briefingText);
  else briefingStatus.removeAttribute('aria-label');
  const clearFiltersButton = $('#clear-filters');
  if (clearFiltersButton) {
    clearFiltersButton.hidden = !(state.topic !== 'all' || state.sector !== 'all' || state.microsoftFilter !== 'all' || Boolean(state.query));
  }
  const visibleStories = state.stories.length || keptSsrCount();
  renderCards($('#feed'), state.stories);
  applyEmptyState($('#empty'), visibleStories);
  const more = $('#load-more');
  more.hidden = state.nextOffset === null;
  more.disabled = state.loading;
  more.textContent = state.loading ? 'Loading…' : 'Load More';
  const errorNotice = $('#news-error');
  errorNotice.hidden = !state.error || !visibleStories;
  errorNotice.textContent = errorNotice.hidden ? '' : 'The latest headlines could not be loaded. Showing the last loaded results.';
  renderPulse();
  renderSourceDirectory();
  renderWatch();
  const activeTopic = state.topic !== 'all' ? topic : null;
  syncNewsroomGlobeAccent?.(activeTopic ? { id: activeTopic.id, color: activeTopic.color || '' } : null);
}

async function loadNews({ append = false } = {}) {
  controller?.abort();
  controller = new AbortController();
  const current = controller;
  const id = ++requestId;
  const key = viewKey();
  state.loading = true;
  render();
  const params = new URLSearchParams({
    topic: state.topic,
    sector: state.sector,
    microsoftFilter: state.microsoftFilter,
    query: state.query,
    limit: '40',
    offset: String(append ? state.nextOffset || 0 : 0),
  });
  try {
    const response = await fetch('/api/news?' + params, { cache: 'no-cache', signal: AbortSignal.any([current.signal, AbortSignal.timeout(30000)]) });
    if (!response.ok) throw new Error(`News service returned HTTP ${response.status}.`);
    const data = await response.json();
    if (!Array.isArray(data.articles) || !Array.isArray(data.sources) || !Array.isArray(data.frontPage)) throw new Error('Invalid response from news service.');
    if (id !== requestId || key !== viewKey()) return;
    if (append && state.checkedAt && data.checkedAt !== state.checkedAt) {
      // A refreshed snapshot may have a different ordering; restart paging.
      return await loadNews();
    }
    state.stories = append ? [...state.stories, ...data.articles] : data.articles;
    state.frontPage = data.frontPage;
    for (const field of ['sources', 'total', 'totalArticles', 'nextOffset', 'pulseCounts', 'sectorCounts', 'storiesLast24h', 'checkedAt']) state[field] = data[field];
    state.error = '';
    hydrated = true;
  } catch (error) {
    if (!current.signal.aborted && id === requestId) {
      state.error = `${error.message}${state.stories.length ? ' Showing the last loaded results.' : ''}`;
    }
  } finally {
    if (id === requestId) { state.loading = false; render(); }
  }
}

function selectTopic(topic) {
  state.topic = topic;
  if (topic !== 'microsoft') state.microsoftFilter = 'all';
  state.stories = [];
  state.nextOffset = null;
  loadNews();
}

function selectSector(sector) {
  state.sector = sector;
  state.stories = [];
  state.nextOffset = null;
  loadNews();
}

function reset() {
  clearTimeout(queryTimer);
  state.query = '';
  const queryInput = $('#newsroom-query');
  if (queryInput) queryInput.value = '';
  state.microsoftFilter = 'all';
  state.sector = 'all';
  selectTopic('all');
}

$('#load-more').addEventListener('click', () => loadNews({ append: true }));
$('#clear-filters')?.addEventListener('click', reset);
$('#mobile-filter-toggle')?.addEventListener('click', () => {
  mobileFiltersOpen = !mobileFiltersOpen;
  renderMobileFilterBar(shouldShowCoveragePulse({ loading: state.loading, articleCount: state.totalArticles }));
});
$('#feed').addEventListener('click', event => {
  const chip = event.target.closest('.story-filter-chip');
  if (!chip) return;
  if (chip.dataset.filterTopic) {
    const nextTopic = chip.dataset.filterTopic;
    if (!TOPIC_BY_ID.has(nextTopic) || state.topic === nextTopic) return;
    switchMotion = true;
    selectTopic(nextTopic);
    return;
  }
  if (chip.dataset.filterSector) {
    const nextSector = chip.dataset.filterSector;
    if (!SECTOR_BY_ID.has(nextSector) || state.sector === nextSector) return;
    switchMotion = true;
    selectSector(nextSector);
  }
});
const newsroomQueryInput = $('#newsroom-query');
if (newsroomQueryInput) {
  newsroomQueryInput.addEventListener('input', () => {
    clearTimeout(queryTimer);
    const nextQuery = newsroomQueryInput.value.trim().slice(0, 200);
    queryTimer = setTimeout(() => {
      if (nextQuery === state.query) return;
      state.query = nextQuery;
      state.stories = [];
      state.nextOffset = null;
      loadNews();
    }, 200);
  });
  newsroomQueryInput.addEventListener('keydown', event => {
    if (event.key === 'Escape' && newsroomQueryInput.value) {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(queryTimer);
      newsroomQueryInput.value = '';
      if (state.query) {
        state.query = '';
        state.stories = [];
        state.nextOffset = null;
        loadNews();
      }
    }
  });
}
document.querySelectorAll('[data-empty-reset]').forEach(button => button.addEventListener('click', reset));
document.querySelectorAll('[data-microsoft-filter]').forEach(button => button.addEventListener('click', () => {
  state.microsoftFilter = button.dataset.microsoftFilter;
  state.stories = [];
  state.nextOffset = null;
  loadNews();
}));
function applyUrlFilters() {
  const filters = filtersFromSearch(location.search);
  state.topic = filters.topic;
  state.sector = filters.sector;
  state.microsoftFilter = filters.microsoftFilter;
  state.query = filters.query;
  const queryInput = $('#newsroom-query');
  if (queryInput) queryInput.value = state.query;
}

function writeFilters() {
  const query = searchFromFilters(state);
  const next = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
  if (`${location.pathname}${location.search}${location.hash}` !== next) history.replaceState(null, '', next);
}

let syncNewsroomGlobeAccent = null;
let previewNewsroomGlobe = null;
let clearNewsroomGlobePreview = null;

applyUrlFilters();
ssrViewKey = viewKey();
initNewsroomGlobe();
// Exposed for the browser test harness.
window.loadNews = loadNews;
loadNews();

const WATCH_HASH = '#watch';
const WATCH_HEADLINE_MS = 7000;
const WATCH_REFRESH_MS = 60000;
let watchOpen = false;
let watchPaused = false;
let watchHeadlineIndex = 0;
let watchHeadlineKey = '';
let watchHeadlineTimer = 0;
let watchClockTimer = 0;
let watchRefreshTimer = 0;
let watchLastFocus = null;

function watchElements() {
  return {
    overlay: $('#watch'),
    close: $('#coverage-watch-close'),
    control: document.querySelector('.newsroom-globe-control'),
    home: document.querySelector('.newsroom-globe-home'),
    slot: document.querySelector('.coverage-watch-globe'),
  };
}

function watchInertTargets() {
  return ['.skip', '.topbar', '.masthead', '.workspace', '.newsroom-explore', '.site-footer']
    .map(selector => document.querySelector(selector))
    .filter(Boolean);
}

function watchHashIsOn() {
  return location.hash === WATCH_HASH;
}

function writeWatchHash(open) {
  const next = `${location.pathname}${location.search}${open ? WATCH_HASH : ''}`;
  if (`${location.pathname}${location.search}${location.hash}` !== next) history.replaceState(null, '', next);
}

function watchFocusables(overlay) {
  return [...overlay.querySelectorAll('button, a[href]')].filter(node => !node.hasAttribute('disabled') && node.getClientRects().length);
}

function describeWatchVolume() {
  const count = Number(state.storiesLast24h) || 0;
  return count === 1 ? '1 story in the last 24 hours.' : `${count} stories in the last 24 hours.`;
}

function describeWatchSources() {
  const health = summarizeSourceHealth(state.sources);
  const trouble = health.error.length + health.stale.length;
  if (!health.total) return 'No sources reporting.';
  const ok = `${health.ok.length} ${health.ok.length === 1 ? 'source' : 'sources'} ok`;
  if (!trouble) return `${ok}.`;
  return `${ok}, ${trouble} in trouble.`;
}

function watchHeadlineHref(url) {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : '';
  } catch { return ''; }
}

function paintWatchClock() {
  const clock = $('#coverage-watch-clock');
  if (!clock) return;
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(now);
}

function paintWatchPauseButton() {
  const pause = $('#coverage-watch-pause');
  if (!pause) return;
  pause.setAttribute('aria-pressed', String(watchPaused));
  pause.textContent = watchPaused ? 'Resume' : 'Pause';
}

function paintWatchHeadline() {
  const root = $('#coverage-watch-headlines');
  const controls = $('#coverage-watch-controls');
  const counter = $('#coverage-watch-counter');
  if (!root) return;
  const headlines = (state.frontPage || []).slice(0, 8);
  const key = headlines.map(story => story.id).join('\0');
  if (key !== watchHeadlineKey) {
    watchHeadlineKey = key;
    watchHeadlineIndex = 0;
  }
  if (!headlines.length) {
    if (controls) controls.hidden = true;
    if (counter) counter.textContent = '';
    const empty = describeEmptyState({
      loading: state.loading, articleCount: state.totalArticles, visibleCount: 0,
      sources: state.sources, loadError: state.error, view: 'front-page',
    });
    const sentence = empty?.title || describeFrontPageStatus({ loading: state.loading, headlineCount: 0, empty });
    const copy = document.createElement('p');
    copy.className = 'coverage-watch-headline is-empty';
    copy.textContent = sentence || 'The front page is waiting for today’s briefing.';
    root.replaceChildren(copy);
    return;
  }
  const activeIndex = ((watchHeadlineIndex % headlines.length) + headlines.length) % headlines.length;
  watchHeadlineIndex = activeIndex;
  const story = headlines[activeIndex];
  const href = watchHeadlineHref(story.url);
  const line = document.createElement('p');
  line.className = 'coverage-watch-headline';
  if (href) {
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = story.title;
    line.append(link);
  } else {
    line.append(document.createTextNode(story.title));
  }
  if (story.source) {
    const source = document.createElement('span');
    source.className = 'coverage-watch-headline-source';
    source.textContent = story.source;
    line.append(source);
  }
  root.replaceChildren(line);
  if (controls) controls.hidden = headlines.length < 2;
  if (counter) counter.textContent = `${activeIndex + 1} / ${headlines.length}`;
  paintWatchPauseButton();
}

function renderWatchTopics() {
  const root = $('#coverage-watch-topics');
  if (!root) return;
  const { topics } = describeCoveragePulse(state.pulseCounts);
  const existing = [...root.querySelectorAll(':scope > .coverage-watch-topic')];
  const reusable = existing.length === topics.length && existing.every((node, index) => node.dataset.topic === topics[index].id);
  if (!reusable) {
    root.replaceChildren(...topics.map(topic => {
      const item = document.createElement('div');
      item.className = 'coverage-watch-topic';
      item.dataset.topic = topic.id;
      const palette = TOPIC_BY_ID.get(topic.id);
      if (palette?.color) item.style.setProperty('--topic-color', palette.color);
      const count = document.createElement('span');
      count.className = 'coverage-watch-topic-count';
      const label = document.createElement('span');
      label.className = 'topic coverage-watch-topic-label';
      label.textContent = topic.name;
      item.append(count, label);
      count.textContent = String(topic.count);
      return item;
    }));
    return;
  }
  topics.forEach((topic, index) => {
    existing[index].querySelector('.coverage-watch-topic-count').textContent = String(topic.count);
  });
}

function renderWatch() {
  const overlay = $('#watch');
  if (!overlay || overlay.hidden) return;
  const { sentence } = describeCoveragePulse(state.pulseCounts);
  $('#coverage-watch-lead').textContent = sentence;
  renderWatchTopics();
  $('#coverage-watch-volume').textContent = describeWatchVolume();
  $('#coverage-watch-sources').textContent = describeWatchSources();
  const stamp = formatTimestamp(state.checkedAt);
  $('#coverage-watch-asof').textContent = stamp ? `as of ${stamp}` : '';
  paintWatchClock();
  paintWatchHeadline();
}

function stopWatchTimers() {
  clearInterval(watchHeadlineTimer);
  clearInterval(watchClockTimer);
  clearInterval(watchRefreshTimer);
  watchHeadlineTimer = 0;
  watchClockTimer = 0;
  watchRefreshTimer = 0;
}

function syncWatchHeadlineTimer() {
  clearInterval(watchHeadlineTimer);
  watchHeadlineTimer = 0;
  if (!watchOpen || watchPaused) return;
  watchHeadlineTimer = setInterval(() => {
    const count = Math.min(8, (state.frontPage || []).length);
    if (count < 2) return;
    watchHeadlineIndex = (watchHeadlineIndex + 1) % count;
    paintWatchHeadline();
  }, WATCH_HEADLINE_MS);
}

function stepWatchHeadline(delta) {
  const count = Math.min(8, (state.frontPage || []).length);
  if (count < 2) return;
  watchHeadlineIndex = (watchHeadlineIndex + delta + count) % count;
  paintWatchHeadline();
  syncWatchHeadlineTimer();
}

function startWatchTimers() {
  stopWatchTimers();
  watchClockTimer = setInterval(paintWatchClock, 1000);
  syncWatchHeadlineTimer();
  watchRefreshTimer = setInterval(() => loadNews(), WATCH_REFRESH_MS);
}

function setWatchOpen(open) {
  const { overlay, close, control, home, slot } = watchElements();
  if (!overlay || !control || !home || !slot) return;
  if (open === watchOpen) {
    writeWatchHash(open);
    return;
  }
  watchOpen = open;
  writeWatchHash(open);
  const menu = document.querySelector('.site-menu');
  if (menu) {
    menu.open = false;
    document.documentElement.classList.remove('nav-open');
  }
  if (open) {
    watchPaused = matchMedia('(prefers-reduced-motion: reduce)').matches;
    watchLastFocus = document.activeElement === control ? control : document.activeElement;
    document.body.classList.add('coverage-watch-open');
    watchInertTargets().forEach(node => { node.inert = true; });
    overlay.hidden = false;
    slot.append(control);
    control.setAttribute('aria-expanded', 'true');
    control.setAttribute('aria-label', 'Close coverage dashboard');
    renderWatch();
    startWatchTimers();
    close.focus();
  } else {
    stopWatchTimers();
    home.append(control);
    overlay.hidden = true;
    document.body.classList.remove('coverage-watch-open');
    watchInertTargets().forEach(node => { node.inert = false; });
    control.setAttribute('aria-expanded', 'false');
    control.setAttribute('aria-label', 'Open coverage dashboard');
    const returnTo = watchLastFocus && home.contains(watchLastFocus) ? watchLastFocus : control;
    if (typeof returnTo.focus === 'function') returnTo.focus();
  }
}

function initCoverageWatch() {
  const { overlay, close, control } = watchElements();
  if (!overlay || !close || !control) return;
  control.addEventListener('click', () => setWatchOpen(!watchOpen));
  close.addEventListener('click', () => setWatchOpen(false));
  $('#coverage-watch-prev')?.addEventListener('click', () => stepWatchHeadline(-1));
  $('#coverage-watch-next')?.addEventListener('click', () => stepWatchHeadline(1));
  $('#coverage-watch-pause')?.addEventListener('click', () => {
    watchPaused = !watchPaused;
    paintWatchPauseButton();
    syncWatchHeadlineTimer();
  });
  overlay.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || !watchOpen) return;
    const nodes = watchFocusables(overlay);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  });
  window.addEventListener('keydown', event => {
    if (!watchOpen) return;
    const chord = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey && !event.shiftKey;
    if (chord) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setWatchOpen(false);
    }
  }, true);
  window.addEventListener('hashchange', () => setWatchOpen(watchHashIsOn()));
  if (watchHashIsOn()) setWatchOpen(true);
}

function initGlobePlacement() {
  const band = document.querySelector('.coverage-pulse-band');
  const home = document.querySelector('.newsroom-globe-home');
  if (!band || !home) return;
  const mobile = matchMedia('(max-width: 700px)');
  const sync = () => {
    const active = document.activeElement;
    const preserveFocus = active && home.contains(active);
    if (mobile.matches) {
      if (band.firstElementChild !== home) band.prepend(home);
    } else if (band.lastElementChild !== home) {
      band.append(home);
    }
    if (preserveFocus && document.activeElement !== active && typeof active.focus === 'function') {
      active.focus({ preventScroll: true });
    }
  };
  sync();
  mobile.addEventListener('change', sync);
}

initGlobePlacement();
initCoverageWatch();

// Quiet wireframe beside the category counts. One still frame when motion is reduced.
function initNewsroomGlobe() {
  const canvas = document.querySelector('.newsroom-globe');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let running = false;
  const baseTilt = 0.42;
  const meridianCount = PULSE_TOPICS.length;
  const meridianByTopic = new Map(PULSE_TOPICS.map((topic, index) => [topic.id, index]));
  let accentTopic = '';
  let accentColor = '';
  let accentMeridian = -1;
  let accentAlpha = 0;
  let accentAlphaTarget = 0;
  let committedId = '';
  let committedColor = '';
  let previewId = '';
  let previewColor = '';
  let lastTick = 0;
  let targetYaw = 0;
  let targetTilt = 0;
  let pointerYaw = 0;
  let pointerTilt = 0;

  function size() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 156;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = canvas.width;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function point(lat, lon, rotation, tilt) {
    const x = Math.cos(lat) * Math.sin(lon + rotation);
    const y = Math.sin(lat);
    const z = Math.cos(lat) * Math.cos(lon + rotation);
    return { x, y: y * Math.cos(tilt) - z * Math.sin(tilt), z: y * Math.sin(tilt) + z * Math.cos(tilt) };
  }

  function stroke(samples, rotation, tilt, front) {
    const width = canvas.clientWidth || 156;
    const radius = width * 0.42;
    const cx = width / 2;
    const cy = width / 2;
    ctx.beginPath();
    let drawing = false;
    for (const [lat, lon] of samples) {
      const p = point(lat, lon, rotation, tilt);
      if ((front && p.z < 0) || (!front && p.z >= 0)) { drawing = false; continue; }
      const x = cx + p.x * radius;
      const y = cy - p.y * radius;
      if (!drawing) { ctx.moveTo(x, y); drawing = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function draw(rotation, tilt = baseTilt, time = 0) {
    const width = canvas.clientWidth || 156;
    const watch = document.body.classList.contains('coverage-watch-open');
    const baseStroke = getComputedStyle(canvas).color;
    ctx.clearRect(0, 0, width, width);
    ctx.lineWidth = 1;
    ctx.strokeStyle = baseStroke;
    ctx.beginPath();
    ctx.arc(width / 2, width / 2, width * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    const latitudes = [];
    for (let i = 1; i <= 3; i++) {
      const lat = -Math.PI / 2 + (i * Math.PI) / 4;
      const samples = [];
      for (let step = 0; step <= 64; step++) samples.push([lat, (step / 64) * Math.PI * 2]);
      latitudes.push(samples);
    }
    const meridians = [];
    for (let i = 0; i < meridianCount; i++) {
      const lon = (i / meridianCount) * Math.PI;
      const samples = [];
      for (let step = 0; step <= 96; step++) samples.push([(step / 96) * Math.PI * 2, lon]);
      meridians.push(samples);
    }
    ctx.globalAlpha = 0.28;
    for (const samples of latitudes) stroke(samples, rotation, tilt, false);
    for (const samples of meridians) stroke(samples, rotation, tilt, false);
    ctx.globalAlpha = 0.9;
    for (const samples of latitudes) stroke(samples, rotation, tilt, true);
    const watchPulse = watch && !reduce.matches;
    for (let i = 0; i < meridians.length; i++) {
      if (!watchPulse && accentColor && i === accentMeridian) continue;
      stroke(meridians[i], rotation, tilt, true);
    }
    if (!watchPulse && accentColor && accentAlpha > 0 && accentMeridian >= 0 && accentMeridian < meridians.length) {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = accentAlpha;
      stroke(meridians[accentMeridian], rotation, tilt, true);
      ctx.lineWidth = 1;
      ctx.strokeStyle = baseStroke;
    }
    if (watchPulse) {
      const counts = PULSE_TOPICS.map(topic => Number(state.pulseCounts?.[topic.id]) || 0);
      const peak = Math.max(1, ...counts);
      let lead = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[lead]) lead = i;
      const halo = TOPIC_BY_ID.get(PULSE_TOPICS[lead].id)?.color;
      const radius = width * 0.42;
      const cx = width / 2;
      const cy = width / 2;
      if (halo && counts[lead] > 0) {
        ctx.strokeStyle = halo;
        ctx.lineWidth = Math.max(1.4, width * 0.004);
        ctx.globalAlpha = 0.12 + 0.16 * (0.5 + 0.5 * Math.sin(time * 0.0011));
        ctx.beginPath();
        ctx.arc(cx, cy, radius + Math.max(5, width * 0.014), 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < meridians.length; i++) {
        const color = TOPIC_BY_ID.get(PULSE_TOPICS[i].id)?.color;
        if (!color) continue;
        const weight = counts[i] / peak;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.35;
        ctx.globalAlpha = 0.16 + weight * 0.42;
        stroke(meridians[i], rotation, tilt, true);
        if (counts[i] <= 0) continue;
        const lon = (i / meridianCount) * Math.PI;
        const head = (time * (0.00017 + weight * 0.00032) + i * 0.13) % 1;
        for (let b = 0; b < 5; b++) {
          const p = point(((head - b * 0.02 + 1) % 1) * Math.PI * 2, lon, rotation, tilt);
          if (p.z < 0.04) continue;
          ctx.fillStyle = color;
          ctx.globalAlpha = (0.38 + weight * 0.5) * (1 - b / 5);
          ctx.beginPath();
          ctx.arc(cx + p.x * radius, cy - p.y * radius, (1.7 + weight * 2.6) * (1 - b * 0.12), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.lineWidth = 1;
    }
    ctx.globalAlpha = 1;
    canvas.dataset.globeAccentAlpha = accentAlpha.toFixed(2);
    canvas.dataset.globeWatchPulse = watchPulse ? '1' : '';
  }

  function tick(now) {
    const time = now || 0;
    if (accentAlpha !== accentAlphaTarget) {
      const dt = lastTick ? Math.min(48, time - lastTick) : 16;
      const step = reduce.matches ? 1 : dt / 150;
      const delta = accentAlphaTarget - accentAlpha;
      accentAlpha = Math.abs(delta) <= step ? accentAlphaTarget : accentAlpha + Math.sign(delta) * step;
    }
    if (accentAlpha === 0 && accentColor && !previewColor && !committedColor) {
      accentTopic = '';
      accentColor = '';
      accentMeridian = -1;
    }
    lastTick = time;
    pointerYaw += (targetYaw - pointerYaw) * 0.08;
    pointerTilt += (targetTilt - pointerTilt) * 0.08;
    draw(time * 0.00022 + pointerYaw, baseTilt + pointerTilt, time);
    frame = requestAnimationFrame(tick);
  }

  function start() {
    if (running || reduce.matches) return;
    running = true;
    frame = requestAnimationFrame(tick);
  }

  function stop(still = 0.8) {
    running = false;
    cancelAnimationFrame(frame);
    targetYaw = 0;
    targetTilt = 0;
    pointerYaw = 0;
    pointerTilt = 0;
    draw(still, baseTilt);
  }

  function writeCommittedGlobe() {
    if (committedColor && meridianByTopic.has(committedId)) {
      canvas.style.setProperty('--globe-accent', committedColor);
      canvas.dataset.globeTopic = committedId;
      canvas.dataset.globeMeridian = String(meridianByTopic.get(committedId));
    } else {
      canvas.style.removeProperty('--globe-accent');
      delete canvas.dataset.globeTopic;
      delete canvas.dataset.globeMeridian;
    }
    if (previewColor && meridianByTopic.has(previewId)) {
      canvas.dataset.globePreview = previewId;
      canvas.dataset.globePreviewMeridian = String(meridianByTopic.get(previewId));
    } else {
      delete canvas.dataset.globePreview;
      delete canvas.dataset.globePreviewMeridian;
    }
  }

  // Hover preview fades over 150ms. A committed selection snaps on, so a click does not animate.
  function applyGlobe(fade) {
    const next = previewColor
      ? { id: previewId, color: previewColor, alpha: 0.5 }
      : committedColor
        ? { id: committedId, color: committedColor, alpha: 1 }
        : { id: '', color: '', alpha: 0 };
    const instant = !fade || reduce.matches;
    accentAlphaTarget = next.alpha;
    if (next.color && meridianByTopic.has(next.id)) {
      const changed = next.id !== accentTopic || next.color !== accentColor;
      accentTopic = next.id;
      accentColor = next.color;
      accentMeridian = meridianByTopic.get(next.id);
      if (instant) accentAlpha = next.alpha;
      else if (changed) accentAlpha = 0;
    } else if (instant || accentAlpha === 0) {
      accentTopic = '';
      accentColor = '';
      accentMeridian = -1;
      accentAlpha = 0;
    }
    writeCommittedGlobe();
    if (!running) {
      accentAlpha = accentAlphaTarget;
      if (!accentAlpha && !next.color) {
        accentTopic = '';
        accentColor = '';
        accentMeridian = -1;
      }
      draw(0.8, baseTilt);
    } else canvas.dataset.globeAccentAlpha = accentAlpha.toFixed(2);
  }

  syncNewsroomGlobeAccent = topic => {
    committedId = topic?.id || '';
    committedColor = topic?.color || '';
    previewId = '';
    previewColor = '';
    applyGlobe(false);
  };
  previewNewsroomGlobe = topic => {
    if (!matchMedia('(hover: hover)').matches || !topic?.id || !topic.color) return;
    previewId = topic.id;
    previewColor = topic.color;
    applyGlobe(true);
  };
  clearNewsroomGlobePreview = () => {
    if (!previewColor) return;
    previewId = '';
    previewColor = '';
    applyGlobe(true);
  };

  const control = canvas.closest('.newsroom-globe-control') || canvas;
  const band = canvas.closest('.coverage-pulse-band') || control;
  const onGlobePointerMove = event => {
    if (reduce.matches) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
    targetYaw = nx * 0.28;
    targetTilt = ny * 0.18;
  };
  const onGlobePointerLeave = () => {
    targetYaw = 0;
    targetTilt = 0;
  };
  for (const host of new Set([band, control])) {
    host.addEventListener('pointermove', onGlobePointerMove);
    host.addEventListener('pointerleave', onGlobePointerLeave);
  }

  size();
  reduce.matches ? stop() : start();
  reduce.addEventListener('change', () => {
    if (reduce.matches) accentAlpha = accentAlphaTarget;
    reduce.matches ? stop() : start();
  });
  new ResizeObserver(() => { size(); if (!running) draw(0.8, baseTilt); }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    if (reduce.matches) return;
    entry.isIntersecting ? start() : stop();
  }).observe(canvas);
}
