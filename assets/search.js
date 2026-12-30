// Shared by browser search and the server's cached news index.
export function searchHaystack(item = {}) {
  return [
    item.title,
    item.description ?? item.summary,
    item.source,
    Array.isArray(item.tags) ? item.tags.join(' ') : '',
  ].filter(Boolean).join(' ').toLowerCase();
}

export function itemMatchesQuery(item, query) {
  return searchHaystack(item).includes(String(query || '').trim().toLowerCase());
}

export function collectResults(index, articles, query, topicById = new Map()) {
  const q = String(query || '').trim().toLowerCase();
  const pages = (index.pages || []).filter(item => itemMatchesQuery(item, q)).map(item => ({ ...item, kind: 'page', group: 'Pages' }));
  const posts = (index.posts || []).filter(item => itemMatchesQuery(item, q)).map(item => ({ ...item, kind: 'post', group: 'Posts' }));
  const tools = (index.tools || []).filter(item => itemMatchesQuery(item, q)).map(item => ({ ...item, kind: 'tool', group: 'Tools' }));
  const tags = q
    ? (index.tags || []).filter(item => itemMatchesQuery(item, q)).slice(0, 5).map(item => ({ ...item, kind: 'tag', group: 'Tags' }))
    : [];
  const headlines = (articles || [])
    .filter(item => item && typeof item.title === 'string' && typeof item.url === 'string' && itemMatchesQuery({ title: item.title, description: item.summary, source: item.source }, q))
    .slice(0, q ? 20 : 8)
    .map(item => {
      const topic = item.category && item.category !== 'all' ? topicById.get(item.category) : null;
      const description = [item.source, topic?.name].filter(Boolean).join(' · ');
      return {
        title: item.title,
        href: item.url,
        description,
        kind: 'news',
        group: 'Newsroom',
        external: true,
      };
    });
  return [...pages, ...posts, ...tools, ...tags, ...headlines];
}
