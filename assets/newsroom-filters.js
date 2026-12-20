// Shareable newsroom selection: topic, Microsoft view, and sector.
// All coverage is the only browse mode. A blank query, ?front, or an unknown value lands there.

import { TOPIC_BY_ID } from './news-topics.js';
import { SECTOR_BY_ID } from './news-sectors.js';

const MICROSOFT_FILTERS = new Set(['news', 'message-center']);

export function filtersFromSearch(search = '') {
  const params = new URLSearchParams(String(search).replace(/^\?/, ''));
  const topicParam = params.get('topic');
  const microsoftParam = params.get('microsoft');
  const sectorParam = params.get('sector');
  const topicValid = Boolean(topicParam && TOPIC_BY_ID.has(topicParam));
  const microsoftValid = MICROSOFT_FILTERS.has(microsoftParam);
  const sectorValid = Boolean(sectorParam && SECTOR_BY_ID.has(sectorParam) && sectorParam !== 'all');
  const sector = sectorValid ? sectorParam : 'all';

  if (!topicValid && !microsoftValid) {
    return { topic: 'all', microsoftFilter: 'all', sector, query: '' };
  }
  const topic = topicValid ? topicParam : 'microsoft';
  return {
    topic,
    microsoftFilter: topic === 'microsoft' && microsoftValid ? microsoftParam : 'all',
    sector,
    query: '',
  };
}

export function searchFromFilters({ topic = 'all', microsoftFilter = 'all', sector = 'all' } = {}) {
  const params = new URLSearchParams();
  if (topic && topic !== 'all' && TOPIC_BY_ID.has(topic)) {
    params.set('topic', topic);
    if (topic === 'microsoft' && microsoftFilter && microsoftFilter !== 'all') params.set('microsoft', microsoftFilter);
  }
  if (sector && sector !== 'all' && SECTOR_BY_ID.has(sector)) {
    params.set('sector', sector);
  }
  return params.toString();
}
