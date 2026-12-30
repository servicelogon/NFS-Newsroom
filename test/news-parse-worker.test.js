import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createNewsService } from '../news-service.js';
import { createAppServer } from '../server.js';

const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const rss = '<rss version="2.0"><channel><title>Fixture</title><item><title>Cached headline</title><link>https://example.com/story</link><enclosure url="https://example.com/a.jpg" type="image/jpeg"/></item></channel></rss>';

async function withService(t, options) {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-parse-worker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const service = createNewsService({
    cacheFile: join(dir, 'news.json'),
    feeds: [{ name: 'Fixture', url: 'https://example.com/rss' }],
    minRefreshMs: 0,
    fetchImpl: async () => new Response(rss),
    ...options,
  });
  t.after(() => service.stop?.());
  return service;
}

function settleWithin(promise, ms, label) {
  return Promise.race([
    promise.then(value => ({ timedOut: false, value }), error => ({ timedOut: false, error })),
    new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), ms)),
  ]).then(result => {
    assert.equal(result.timedOut, false, label);
    return result;
  });
}

test('a parser worker that exits before replying does not leave refresh pending', { timeout: 8000 }, async t => {
  const service = await withService(t, {
    parseTimeoutMs: 1500,
    parseWorkerUrl: fixture('parse-worker-exit.js'),
  });
  const first = service.getNews();
  const second = service.getNews();
  const settled = await settleWithin(Promise.all([first, second]), 4000, 'refresh stayed pending after the parser worker exited');
  if (settled.error) throw settled.error;
  const [snapshot] = settled.value;
  assert.equal(snapshot.sources[0].status, 'error');
});

test('a hung parser worker times out and a later refresh can spawn a new worker', { timeout: 10000 }, async t => {
  const hungService = await withService(t, {
    parseTimeoutMs: 400,
    parseWorkerUrl: fixture('parse-worker-hang.js'),
  });
  const hung = await settleWithin(hungService.getNews(), 3000, 'hung parser left refresh pending past the parse timeout');
  if (hung.error) throw hung.error;
  assert.equal(hung.value.sources[0].status, 'error');
  hungService.stop();
  const recoveredService = await withService(t, { parseTimeoutMs: 1500 });
  const recovered = await settleWithin(recoveredService.getNews(), 3000, 'refresh stayed pending after the hung worker was replaced');
  if (recovered.error) throw recovered.error;
  assert.equal(recovered.value.articles[0].title, 'Cached headline');
});

test('parser worker output with a non-array items field is rejected', { timeout: 8000 }, async t => {
  const service = await withService(t, {
    parseTimeoutMs: 1500,
    parseWorkerUrl: fixture('parse-worker-bad-shape.js'),
  });
  const settled = await settleWithin(service.getNews(), 4000, 'invalid parser output left refresh pending');
  if (settled.error) throw settled.error;
  assert.equal(settled.value.sources[0].status, 'error');
  assert.equal(settled.value.articles.length, 0);
});

test('GET /api/news?refresh=1 returns 400 and does not fetch publishers', async t => {
  let calls = 0;
  const service = await withService(t, {
    fetchImpl: async () => { calls++; return new Response(rss); },
  });
  await service.getNews();
  const afterSeed = calls;
  const server = createAppServer({ service });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/news?refresh=1`);
  assert.equal(response.status, 400);
  assert.equal(calls, afterSeed);
});

test('SIGTERM exits while a parser worker is hung', { timeout: 12000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nfs-parse-stop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/hung-parse-child.js', import.meta.url))], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL'); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('child did not become ready')), 5000);
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('ready')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`child exited before ready: ${code}`));
    });
  });
  await new Promise(resolve => setTimeout(resolve, 400));
  child.kill('SIGTERM');
  const exited = await Promise.race([
    new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal, timedOut: false }))),
    new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 4000)),
  ]);
  assert.equal(exited.timedOut, false, 'SIGTERM left the process alive while the parser worker was hung');
});
