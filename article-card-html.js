// HTML for one newsroom card. The browser builds the same shape in assets/article-card.js.
import { TOPIC_BY_ID, isMessageCenterStory, MESSAGE_CENTER_IMAGE } from './assets/news-topics.js';
import { primarySpecificSector } from './assets/news-sectors.js';
import { formatTimestamp } from './assets/dates.js';
import { cardImage } from './assets/article-card.js';
import { escapeHtml } from './blog.js';

const safeUrl = value => {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};

function storyTime(publishedAt) {
  if (Number.isFinite(Date.parse(publishedAt))) {
    return `<time datetime="${escapeHtml(publishedAt)}" title="Publisher publication date">${escapeHtml(formatTimestamp(publishedAt))}</time>`;
  }
  return '<time>Publication date unavailable</time>';
}

function storyBadges(story, source) {
  const badges = [];
  if (isMessageCenterStory(story)) {
    badges.push('<span class="message-center-badge" title="Community RSS preview; not tenant-specific Microsoft 365 messages">Message Center</span>');
  }
  if (story.stale || source.status === 'stale') {
    const title = source.lastSuccessAt ? `Feed last collected ${formatTimestamp(source.lastSuccessAt)}` : 'This publisher could not be refreshed';
    badges.push(`<span class="stale-badge" title="${escapeHtml(title)}">Cached story</span>`);
  }
  return badges.join('');
}

export function articleCardHtml(story, { lead = false, source = {} } = {}) {
  const href = safeUrl(story.url);
  if (!href || typeof story.title !== 'string') return '';
  const topic = TOPIC_BY_ID.get(story.category || story.topic) || TOPIC_BY_ID.get('operations');
  const title = isMessageCenterStory(story) ? story.title.replace(/^MC\d+\s*[–—:-]\s*/i, '') : story.title;
  const specificSector = primarySpecificSector(story);
  const imageUrl = isMessageCenterStory(story) ? MESSAGE_CENTER_IMAGE : safeUrl(story.imageUrl);
  const classes = `story${lead ? ' lead-story' : ' story-row'}${isMessageCenterStory(story) ? ' message-center-story' : ''}`;
  const card = imageUrl ? cardImage(imageUrl, lead) : null;
  const media = card
    ? `<div class="story-media"><img src="${escapeHtml(card.src)}" alt="${escapeHtml(title)}" width="${card.width}" height="${card.height}" loading="${lead ? 'eager' : 'lazy'}" decoding="async"${lead ? ' fetchpriority="high"' : ''} referrerpolicy="no-referrer"></div>`
    : '';
  const sector = specificSector
    ? `<button type="button" class="story-sector story-filter-chip" data-filter-sector="${escapeHtml(specificSector.id)}" aria-label="${escapeHtml(`Filter by ${specificSector.name}`)}">${escapeHtml(specificSector.name)}</button>`
    : '';
  const deck = lead && story.summary ? `<p class="story-deck">${escapeHtml(story.summary)}</p>` : '';
  return `<article class="${classes}" data-article-id="${escapeHtml(story.id || '')}" data-topic="${escapeHtml(topic.id)}">${media}<div class="story-copy">${storyTime(story.publishedAt)}<h2><a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a></h2>${deck}<div class="story-meta"><span class="story-source">${escapeHtml(story.source || 'Publisher')}</span><button type="button" class="topic story-filter-chip" data-filter-topic="${escapeHtml(topic.id)}" aria-label="${escapeHtml(`Filter by ${topic.name}`)}">${escapeHtml(topic.name)}</button>${sector}${storyBadges(story, source)}</div></div></article>`;
}

export function newsroomCards(page, { loadError = '' } = {}) {
  const sources = new Map((page.sources || []).map(source => [source.name, source]));
  return (page.articles || []).map((story, index) => articleCardHtml(
    { ...story, stale: story.stale || Boolean(loadError) },
    { lead: index === 0, source: sources.get(story.source) || {} },
  )).filter(Boolean);
}

export function newsroomFeedHtml(page, options = {}) {
  return newsroomCards(page, options).join('');
}
