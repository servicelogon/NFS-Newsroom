// Loading state for the newsroom, sent with the page. The filters and headline
// list take up their real space before any story arrives, so nothing jumps.
import { PULSE_TOPICS } from './assets/coverage-pulse.js';
import { TOPIC_BY_ID } from './assets/news-topics.js';
import { SECTORS } from './assets/news-sectors.js';

// Inert stand-ins. assets/newsroom.js replaces them with working buttons.
const topicChip = topic => `<span class="btn btn-ghost filter-pill" style="--topic-color:${TOPIC_BY_ID.get(topic.id)?.color || 'currentColor'}" aria-hidden="true"><span class="filter-pill-dot"></span><span class="coverage-pulse-chip-label">${topic.name}</span><span class="coverage-pulse-chip-count"></span></span>`;
const sectorChip = sector => `<span class="btn btn-ghost filter-pill" aria-hidden="true"><span class="sector-filter-chip-label">${sector.name}</span><span class="filter-pill-count"></span></span>`;
const SKELETON = '<article class="story skeleton-story" aria-hidden="true"><div class="skeleton-line"></div><div class="skeleton-title"><div class="skeleton-line"></div><div class="skeleton-line"></div></div><div class="skeleton-line"></div></article>';

export function newsroomShell(html) {
  return html
    .replace('<!-- topic-chips -->', PULSE_TOPICS.map(topicChip).join(''))
    .replace('<!-- sector-chips -->', SECTORS.map(sectorChip).join(''))
    .replace('<!-- feed-skeleton -->', SKELETON.repeat(4));
}
