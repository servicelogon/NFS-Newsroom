import test from 'node:test';
import assert from 'node:assert/strict';
import { filtersFromSearch, searchFromFilters } from '../assets/newsroom-filters.js';

test('newsroom filters round-trip topic, Microsoft view, and sector through the shareable query string', () => {
  const all = { topic: 'all', microsoftFilter: 'all', sector: 'all', query: '' };
  assert.deepEqual(filtersFromSearch(''), all);
  assert.deepEqual(filtersFromSearch('?front'), all);
  assert.deepEqual(filtersFromSearch('?front=1'), all);
  assert.deepEqual(filtersFromSearch('?topic=identity'), { topic: 'identity', microsoftFilter: 'all', sector: 'all', query: '' });
  assert.deepEqual(filtersFromSearch('?topic=ai'), { topic: 'ai', microsoftFilter: 'all', sector: 'all', query: '' });
  assert.equal(searchFromFilters({ topic: 'ai', microsoftFilter: 'all', sector: 'all', query: '' }), 'topic=ai');
  assert.deepEqual(filtersFromSearch('?topic=all'), all);
  assert.deepEqual(filtersFromSearch('?topic=all&microsoft=news'), all);
  assert.deepEqual(filtersFromSearch('?topic=microsoft&microsoft=news&search=entra'), {
    topic: 'microsoft', microsoftFilter: 'news', sector: 'all', query: '',
  });
  assert.deepEqual(filtersFromSearch('?topic=identity&microsoft=news'), {
    topic: 'identity', microsoftFilter: 'all', sector: 'all', query: '',
  });
  assert.deepEqual(filtersFromSearch('?microsoft=message-center'), {
    topic: 'microsoft', microsoftFilter: 'message-center', sector: 'all', query: '',
  });
  assert.deepEqual(filtersFromSearch('?sector=healthcare'), {
    topic: 'all', microsoftFilter: 'all', sector: 'healthcare', query: '',
  });
  assert.deepEqual(filtersFromSearch('?topic=incidents&sector=healthcare'), {
    topic: 'incidents', microsoftFilter: 'all', sector: 'healthcare', query: '',
  });
  assert.deepEqual(filtersFromSearch('?topic=microsoft&microsoft=news&sector=government'), {
    topic: 'microsoft', microsoftFilter: 'news', sector: 'government', query: '',
  });
  assert.deepEqual(filtersFromSearch('?sector=all'), all);
  assert.deepEqual(filtersFromSearch('?sector=nope'), all);
  assert.deepEqual(filtersFromSearch('?topic=cloud&sector=nope'), {
    topic: 'cloud', microsoftFilter: 'all', sector: 'all', query: '',
  });
  assert.deepEqual(filtersFromSearch('?search=%20token%20'), all);
  assert.deepEqual(filtersFromSearch('?topic=nope'), all);
  assert.equal(searchFromFilters({ topic: 'all', microsoftFilter: 'all', sector: 'all', query: '' }), '');
  assert.equal(searchFromFilters({ front: true, topic: 'identity', microsoftFilter: 'news', sector: 'all', query: 'x' }), 'topic=identity&q=x');
  assert.equal(searchFromFilters({ topic: 'identity', microsoftFilter: 'all', sector: 'all', query: '' }), 'topic=identity');
  assert.equal(searchFromFilters({ topic: 'all', microsoftFilter: 'all', sector: 'finance' }), 'sector=finance');
  assert.equal(searchFromFilters({ topic: 'incidents', microsoftFilter: 'all', sector: 'healthcare' }), 'topic=incidents&sector=healthcare');
  assert.equal(searchFromFilters({ topic: 'microsoft', microsoftFilter: 'news', sector: 'government', query: 'entra id' }), 'topic=microsoft&microsoft=news&sector=government&q=entra+id');
  assert.equal(searchFromFilters(filtersFromSearch('?topic=all&search=cloud')), '');
  assert.equal(searchFromFilters(filtersFromSearch('?front=1&topic=identity')), 'topic=identity');
  assert.equal(searchFromFilters(filtersFromSearch('?topic=incidents&sector=critical-infra')), 'topic=incidents&sector=critical-infra');

  // N2: keyword query (`q`) round-trips alongside topic, microsoft, and sector, trims whitespace, omits blank, and clamps at 200 chars.
  assert.deepEqual(filtersFromSearch('?q=entra'), { topic: 'all', microsoftFilter: 'all', sector: 'all', query: 'entra' });
  assert.deepEqual(filtersFromSearch('?q=%20%20token%20theft%20%20'), { topic: 'all', microsoftFilter: 'all', sector: 'all', query: 'token theft' });
  assert.deepEqual(filtersFromSearch('?q=%20%20%20'), all);
  assert.equal(searchFromFilters({ topic: 'all', microsoftFilter: 'all', sector: 'all', query: '   ' }), '');
  const longQuery = 'a'.repeat(250);
  assert.equal(filtersFromSearch(`?q=${longQuery}`).query.length, 200);
  assert.equal(searchFromFilters({ topic: 'all', microsoftFilter: 'all', sector: 'all', query: `  ${longQuery}  ` }), `q=${'a'.repeat(200)}`);
  assert.equal(
    searchFromFilters(filtersFromSearch('?topic=incidents&sector=healthcare&q=ransomware')),
    'topic=incidents&sector=healthcare&q=ransomware',
  );
});
