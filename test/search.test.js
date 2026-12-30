import test from 'node:test';
import assert from 'node:assert/strict';
import { itemMatchesQuery, searchIndex, SITE_TOOLS } from '../blog.js';
import { collectResults } from '../assets/search.js';

test('search index lists published posts, tag archives, and the toolbox entries', () => {
  const catalog = searchIndex([
    { slug: 'first-note', title: 'First note', description: 'Identity field note', date: '2026-09-14', tags: ['Identity', 'Hardening'] },
    { slug: 'second-note', title: 'Second note', description: 'Cloud field note', date: '2026-09-15', tags: ['Cloud', 'identity'] },
  ]);
  assert.deepEqual(catalog.posts, [
    { title: 'First note', href: '/blog/first-note', description: 'Identity field note', tags: ['Identity', 'Hardening'] },
    { title: 'Second note', href: '/blog/second-note', description: 'Cloud field note', tags: ['Cloud', 'identity'] },
  ]);
  assert.deepEqual(catalog.tags, [
    { title: 'Cloud', href: '/blog/tag/cloud', description: 'Tag archive' },
    { title: 'Hardening', href: '/blog/tag/hardening', description: 'Tag archive' },
    { title: 'Identity', href: '/blog/tag/identity', description: 'Tag archive' },
  ]);
  assert.deepEqual(catalog.tools, SITE_TOOLS);
  assert.deepEqual(SITE_TOOLS.map(tool => tool.title), ['CAP Evaluator', 'Copilot Security Trail', 'Passkey AAGUID Lookup', 'Entra Token Lab']);
  assert.equal(catalog.tools.length, SITE_TOOLS.length);
  assert.equal(SITE_TOOLS[0].title, 'CAP Evaluator');
  assert.equal(SITE_TOOLS.some(tool => tool.title === 'CAP Evaluator' && tool.href === '/tools#cap-evaluator'), true);
  assert.equal(SITE_TOOLS.some(tool => tool.title === 'Entra Token Lab' && tool.href === '/tools#entra-token-lab'), true);
  assert.deepEqual(catalog.pages, [
    { title: 'Blog', href: '/', description: 'Field notes and step-by-step guides' },
    { title: 'Newsroom', href: '/newsroom', description: 'Filterable news aggregator with reputable sources' },
    { title: 'About', href: '/about', description: 'Who writes New Frontier Security' },
    { title: 'Privacy', href: '/privacy', description: 'Cookieless analytics disclosure' },
  ]);
});

test('query matching is case-insensitive across title, description, tags, and source', () => {
  const post = { title: 'Entra Default Settings', description: 'Conditional Access field note', tags: ['Hardening', 'MFA'] };
  const headline = { title: 'Cloud posture issue', description: 'Kubernetes exposure', source: 'Fixture Wire' };
  assert.equal(itemMatchesQuery(post, ''), true);
  assert.equal(itemMatchesQuery(post, 'entra'), true);
  assert.equal(itemMatchesQuery(post, 'CONDITIONAL'), true);
  assert.equal(itemMatchesQuery(post, 'hardening'), true);
  assert.equal(itemMatchesQuery(post, 'mfa'), true);
  assert.equal(itemMatchesQuery(post, 'passkey'), false);
  assert.equal(itemMatchesQuery(headline, 'fixture'), true);
  assert.equal(itemMatchesQuery(headline, 'xyz'), false);
});

test('Cmd+K finds About, Newsroom, Privacy, and Blog pages', () => {
  const catalog = searchIndex([]);
  const about = collectResults(catalog, [], 'about');
  assert.equal(about.some(item => item.href === '/about' && item.group === 'Pages'), true);
  const privacy = collectResults(catalog, [], 'privacy');
  assert.equal(privacy.some(item => item.href === '/privacy' && item.group === 'Pages'), true);
  const newsroom = collectResults(catalog, [], 'newsroom');
  assert.equal(newsroom.some(item => item.href === '/newsroom' && item.group === 'Pages'), true);
  const blog = collectResults(catalog, [], 'blog');
  assert.equal(blog.some(item => item.href === '/' && item.title === 'Blog' && item.group === 'Pages'), true);
});
