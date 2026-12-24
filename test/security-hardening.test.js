import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropPrivileges, prepareDataDirectory, validateContainerDataDir } from '../docker-entrypoint.js';
import {
  ARCHIVE_CLOCK_SKEW_MS, ARCHIVE_MAX_BYTES, ARCHIVE_MAX_RECORDS, SOURCE_MAX_LENGTH, SUMMARY_MAX_LENGTH,
  TITLE_MAX_LENGTH, loadArchive, parseArchive, pruneArchive, writeArchive,
} from '../news-archive.js';
import { cleanUrl, createNewsService } from '../news-service.js';
import { refuseRootProcess } from '../server.js';

const NOW = Date.parse('2026-12-24T00:00:00.000Z');

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function validRecord(overrides = {}) {
  return {
    id: 'a'.repeat(24),
    title: 'Valid archived story',
    url: 'https://example.com/valid',
    source: 'Fixture',
    summary: 'A stored summary',
    publishedAt: '2026-12-20T00:00:00.000Z',
    firstSeenAt: '2026-12-20T00:00:00.000Z',
    lastSeenAt: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

function fakeRootProc({ groups = [0], failGroups = false } = {}) {
  const calls = [];
  const proc = {
    uid: 0,
    gid: 0,
    groups: [...groups],
    calls,
    getuid() { return this.uid; },
    getgid() { return this.gid; },
    getgroups() { return this.groups; },
    setgroups(next) {
      calls.push(['setgroups', next]);
      this.groups = failGroups ? [0, 1000] : [...next];
    },
    setgid(gid) { calls.push(['setgid', gid]); this.gid = gid; },
    setuid(uid) { calls.push(['setuid', uid]); this.uid = uid; },
  };
  return proc;
}

test('dropPrivileges clears supplementary groups before setgid and fails closed on leftover root groups', () => {
  const proc = fakeRootProc({ groups: [0, 27] });
  dropPrivileges({ uid: 1000, gid: 1000, proc });
  assert.deepEqual(proc.calls.map(call => call[0]), ['setgroups', 'setgid', 'setuid']);
  assert.deepEqual(proc.calls[0][1], [1000]);
  assert.equal(proc.getuid(), 1000);
  assert.equal(proc.getgid(), 1000);
  assert.deepEqual(proc.getgroups(), [1000]);

  const leftover = fakeRootProc({ failGroups: true });
  assert.throws(() => dropPrivileges({ uid: 1000, gid: 1000, proc: leftover }), /supplementary groups/);
});

test('server refuses to start when the process is still root', () => {
  assert.throws(() => refuseRootProcess({ getuid: () => 0 }), /root/);
  assert.doesNotThrow(() => refuseRootProcess({ getuid: () => 1000 }));
  assert.doesNotThrow(() => refuseRootProcess({ getuid: undefined }));
});

test('loaded archive records drop invalid images, require strings, and enforce ingest limits', () => {
  const longTitle = `Title ${'x'.repeat(TITLE_MAX_LENGTH + 40)}`;
  const longSummary = `Summary ${'y'.repeat(SUMMARY_MAX_LENGTH + 40)}`;
  const longSource = `Source ${'z'.repeat(SOURCE_MAX_LENGTH + 40)}`;
  const parsed = parseArchive({
    articles: {
      good: validRecord({
        url: 'https://example.com/good',
        imageUrl: 'https://cdn.example.com/ok.jpg?utm_source=rss',
        title: longTitle,
        summary: longSummary,
        source: longSource,
        id: 'not-a-valid-id',
      }),
      badImage: validRecord({
        url: 'https://example.com/bad-image',
        imageUrl: 'javascript:alert(1)',
      }),
      badTitle: validRecord({ url: 'https://example.com/bad-title', title: 12 }),
      badSummary: validRecord({ url: 'https://example.com/bad-summary', summary: { text: 'nope' } }),
      badSource: validRecord({ url: 'https://example.com/bad-source', source: null }),
      badDate: validRecord({ url: 'https://example.com/bad-date', publishedAt: 'not-a-date' }),
    },
  }, cleanUrl, { nowMs: NOW });

  const good = parsed.articles['https://example.com/good'];
  assert.equal(good.imageUrl, 'https://cdn.example.com/ok.jpg');
  assert.equal(good.title.length, TITLE_MAX_LENGTH);
  assert.equal(good.summary.length, SUMMARY_MAX_LENGTH);
  assert.equal(good.source.length, SOURCE_MAX_LENGTH);
  assert.equal(good.id, createHash('sha256').update('https://example.com/good').digest('hex').slice(0, 24));
  assert.equal(parsed.articles['https://example.com/bad-image'].imageUrl, undefined);
  assert.equal(parsed.articles['https://example.com/bad-title'], undefined);
  assert.equal(parsed.articles['https://example.com/bad-summary'], undefined);
  assert.equal(parsed.articles['https://example.com/bad-source'], undefined);
  assert.equal(parsed.articles['https://example.com/bad-date'], undefined);
});

test('future firstSeenAt and lastSeenAt cannot bypass 28-day pruning', () => {
  const future = new Date(NOW + 40 * 24 * 60 * 60 * 1000).toISOString();
  const parsed = parseArchive({
    articles: {
      future: validRecord({
        url: 'https://example.com/future',
        firstSeenAt: future,
        lastSeenAt: future,
      }),
    },
  }, cleanUrl, { nowMs: NOW });
  const record = parsed.articles['https://example.com/future'];
  assert.equal(record.lastSeenAt, new Date(NOW).toISOString());
  assert.equal(record.firstSeenAt, new Date(NOW).toISOString());

  const archive = {
    articles: {
      'https://example.com/future-prune': validRecord({
        url: 'https://example.com/future-prune',
        lastSeenAt: new Date(NOW + ARCHIVE_CLOCK_SKEW_MS + 1).toISOString(),
      }),
    },
  };
  pruneArchive(archive, { nowMs: NOW });
  assert.equal(archive.articles['https://example.com/future-prune'], undefined);
});

test('oversized archive files are skipped and parsed records are capped', async t => {
  const dir = await tempDir(t, 'nfs-archive-caps-');
  const huge = join(dir, 'huge.json');
  await writeFile(huge, 'x'.repeat(ARCHIVE_MAX_BYTES + 1));
  const warnings = [];
  const skipped = await loadArchive(huge, cleanUrl, message => warnings.push(message), { nowMs: NOW });
  assert.deepEqual(skipped.articles, {});
  assert.match(warnings.join('\n'), /byte limit/);

  const articles = {};
  for (let i = 0; i < ARCHIVE_MAX_RECORDS + 5; i++) {
    const url = `https://example.com/cap-${i}`;
    articles[url] = validRecord({
      url,
      id: i.toString(16).padStart(24, '0'),
      lastSeenAt: new Date(NOW - i * 1000).toISOString(),
    });
  }
  const capped = parseArchive({ articles }, cleanUrl, { nowMs: NOW });
  assert.equal(Object.keys(capped.articles).length, ARCHIVE_MAX_RECORDS);
  assert.ok(capped.articles['https://example.com/cap-0']);
  assert.equal(capped.articles[`https://example.com/cap-${ARCHIVE_MAX_RECORDS + 4}`], undefined);
});

test('archive and cache writes use exclusive random temp files and ignore pid temp symlinks', async t => {
  const dir = await tempDir(t, 'nfs-archive-temp-');
  const archiveFile = join(dir, 'news-archive.json');
  const victim = join(dir, 'victim.txt');
  await writeFile(victim, 'keep-me');
  await symlink(victim, `${archiveFile}.${process.pid}.tmp`);
  await writeArchive(archiveFile, { version: 1, articles: {} });
  assert.equal(await readFile(victim, 'utf8'), 'keep-me');
  assert.equal((await lstat(archiveFile)).isFile(), true);
  assert.equal((await lstat(`${archiveFile}.${process.pid}.tmp`)).isSymbolicLink(), true);
  assert.equal((await readdir(dir)).some(name => name.startsWith('news-archive.json.') && name.endsWith('.tmp') && name !== `news-archive.json.${process.pid}.tmp`), false);

  const asDir = join(dir, 'as-dir.json');
  await mkdir(asDir);
  await assert.rejects(() => writeArchive(asDir, { version: 1, articles: {} }));
  assert.equal((await readdir(dir)).some(name => name.startsWith('as-dir.json.') && name.endsWith('.tmp')), false);

  const cacheFile = join(dir, 'news.json');
  await symlink(victim, `${cacheFile}.${process.pid}.tmp`);
  const service = createNewsService({
    cacheFile,
    archiveFile: join(dir, 'service-archive.json'),
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    fetchImpl: async () => new Response(`<?xml version="1.0"?><rss version="2.0"><channel><title>Fixture</title><item><title>Live</title><link>https://example.com/live</link><description>Summary</description><pubDate>Wed, 23 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`),
  });
  await service.getNews();
  assert.equal(await readFile(victim, 'utf8'), 'keep-me');
  assert.equal((await lstat(cacheFile)).isFile(), true);
});

test('container data dirs stay on /app/data or /app/.cache and existing dirs are mode 0750', async t => {
  assert.equal(validateContainerDataDir('/app/data').ok, true);
  assert.equal(validateContainerDataDir('/app/.cache').ok, true);
  assert.equal(validateContainerDataDir('/app/secret').ok, false);
  assert.equal(validateContainerDataDir('/app/secret').dir, '/app/.cache');

  const root = await tempDir(t, 'nfs-entrypoint-scope-');
  const data = join(root, 'data');
  await writeFile(join(root, 'placeholder'), 'x');
  await mkdir(data, { mode: 0o777 });
  await chmod(data, 0o777);
  const prepared = await prepareDataDirectory({
    env: { NEWS_DATA_DIR: data },
    appRoot: root,
    uid: process.getuid(),
    gid: process.getgid(),
    warn: () => {},
  });
  assert.equal(prepared.dir, data);
  assert.equal((await lstat(data)).mode & 0o777, 0o750);

  const outside = await tempDir(t, 'nfs-entrypoint-link-');
  await symlink(outside, join(root, '.cache'));
  await assert.rejects(() => prepareDataDirectory({
    env: { NEWS_DATA_DIR: join(root, 'secret') },
    appRoot: root,
    uid: process.getuid(),
    gid: process.getgid(),
    warn: () => {},
  }), /symlink/);
});
