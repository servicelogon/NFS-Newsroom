// Resolve a writable news data directory without crashing refresh or startup.
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

export const DEFAULT_NEWS_DATA_DIRNAME = '.cache';

export function defaultNewsDataDir(root) {
  return join(root, DEFAULT_NEWS_DATA_DIRNAME);
}

// Relative NEWS_DATA_DIR values resolve from the app root, matching `.cache`.
export function configuredNewsDataDir({ env = process.env, root } = {}) {
  const raw = env?.NEWS_DATA_DIR;
  if (raw == null || String(raw).trim() === '') return { dir: defaultNewsDataDir(root), configured: false };
  const value = String(raw).trim();
  if (value.includes('\0')) return { dir: null, configured: true, invalid: true };
  return { dir: isAbsolute(value) ? resolve(value) : resolve(root, value), configured: true };
}

export async function probeWritableDir(dir) {
  if (!dir) return false;
  const probe = join(dir, `.write-probe.${process.pid}.${Date.now()}`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(probe, 'ok', { mode: 0o600 });
    await unlink(probe);
    return true;
  } catch {
    try { await unlink(probe); } catch { /* Probe never created, or the directory vanished. */ }
    return false;
  }
}

// Prefer NEWS_DATA_DIR, then `.cache`, then live-only memory if neither is writable.
export async function resolveNewsDataDir({ env = process.env, root, warn = console.warn } = {}) {
  const fallback = defaultNewsDataDir(root);
  const configured = configuredNewsDataDir({ env, root });
  if (configured.invalid) {
    warn('NEWS_DATA_DIR is invalid; falling back to .cache');
  } else if (configured.dir && await probeWritableDir(configured.dir)) {
    return { dir: configured.dir, source: configured.configured ? 'env' : 'default', writable: true };
  } else if (configured.configured) {
    warn(`NEWS_DATA_DIR ${configured.dir} is not mounted or writable; falling back to ${fallback}`);
  }

  if (await probeWritableDir(fallback)) {
    return { dir: fallback, source: 'fallback', writable: true };
  }
  warn(`News data directory ${fallback} is not writable; serving live articles only`);
  return { dir: null, source: 'memory', writable: false };
}
