import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureDirectoryNoFollow, validateContainerDataDir, prepareDataDirectory } from '../docker-entrypoint.js';

test('container data dir validation rejects traversal, relative paths, and locations outside /app', () => {
  assert.deepEqual(validateContainerDataDir(undefined), { ok: true, dir: '/app/.cache', fallback: false });
  assert.equal(validateContainerDataDir('/app/data').dir, '/app/data');
  assert.equal(validateContainerDataDir('/app/.cache').ok, true);
  for (const value of ['data', '/app/../etc', '/app/./data', '/etc/passwd', '/app', '/tmp/news', '/app/data/../../etc', '/app/other', '/app/data/nested', '']) {
    if (value === '') {
      assert.equal(validateContainerDataDir(value).dir, '/app/.cache');
      continue;
    }
    const result = validateContainerDataDir(value);
    assert.equal(result.ok, false, value);
    assert.equal(result.dir, '/app/.cache');
  }
  assert.equal(validateContainerDataDir('/app/data\0/etc').ok, false);
});

test('entrypoint creates a real directory and refuses symlink traversal', async t => {
  const root = await mkdtemp(join(tmpdir(), 'nfs-entrypoint-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, 'data');
  await ensureDirectoryNoFollow(data, { appRoot: root });
  assert.equal((await lstat(data)).isDirectory(), true);

  const outside = await mkdtemp(join(tmpdir(), 'nfs-entrypoint-out-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(root, 'linked'));
  await assert.rejects(() => ensureDirectoryNoFollow(join(root, 'linked', 'data'), { appRoot: root }), /symlink/);

  await writeFile(join(root, 'file'), 'nope');
  await assert.rejects(() => ensureDirectoryNoFollow(join(root, 'file'), { appRoot: root }), /not a directory/);

  const prepared = await prepareDataDirectory({
    env: { NEWS_DATA_DIR: join(root, 'data') },
    appRoot: root,
    uid: process.getuid(),
    gid: process.getgid(),
    warn: () => {},
  });
  assert.equal(prepared.dir, join(root, 'data'));
  assert.equal((await lstat(prepared.dir)).isDirectory(), true);

  await mkdir(join(root, 'safe'));
  const fallback = await prepareDataDirectory({
    env: { NEWS_DATA_DIR: join(root, 'linked') },
    appRoot: root,
    uid: process.getuid(),
    gid: process.getgid(),
    warn: () => {},
  });
  assert.equal(fallback.dir, join(root, '.cache'));
});
