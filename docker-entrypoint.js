// Container entrypoint: prepare NEWS_DATA_DIR as root, then run the app as `node`.
// No shell interpolation. Paths are checked with lstat so symlink traversal is rejected.
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { chmod, lchown, lstat, mkdir, open, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startNewsroomServer } from './server.js';

const APP_ROOT = '/app';
const NODE_USER = 'node';
const NODE_UID = 1000;
const NODE_GID = 1000;
const SAFE_FILES = new Set(['news.json', 'news-archive.json']);
const DATA_DIR_MODE = 0o750;

export function allowedContainerDataDirs(appRoot = APP_ROOT) {
  return new Set([`${appRoot}/data`, `${appRoot}/.cache`]);
}

export function validateContainerDataDir(value, { appRoot = APP_ROOT } = {}) {
  const fallback = `${appRoot}/.cache`;
  if (value == null || String(value).trim() === '') return { ok: true, dir: fallback, fallback: false };
  const raw = String(value).trim();
  if (raw.includes('\0') || raw.includes('\n') || raw.includes('\r')) {
    return { ok: false, dir: fallback, fallback: true, reason: 'NEWS_DATA_DIR contains illegal characters' };
  }
  if (!raw.startsWith('/')) {
    return { ok: false, dir: fallback, fallback: true, reason: 'NEWS_DATA_DIR must be an absolute path' };
  }
  const segments = raw.split('/');
  if (segments.includes('..') || segments.includes('.')) {
    return { ok: false, dir: fallback, fallback: true, reason: 'NEWS_DATA_DIR must not contain . or .. segments' };
  }
  const normalized = resolve(raw);
  if (!allowedContainerDataDirs(appRoot).has(normalized)) {
    return { ok: false, dir: fallback, fallback: true, reason: `NEWS_DATA_DIR must be ${appRoot}/data or ${appRoot}/.cache` };
  }
  return { ok: true, dir: normalized, fallback: false };
}

async function lstatOrNull(path) {
  try { return await lstat(path); }
  catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

// Walk from appRoot to the target without following symlinks.
export async function ensureDirectoryNoFollow(dir, { appRoot = APP_ROOT } = {}) {
  const root = resolve(appRoot);
  const target = resolve(dir);
  if (target !== root && !target.startsWith(`${root}/`)) throw new Error(`Refusing to create ${target}`);
  const rootStat = await lstatOrNull(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error(`${root} is not a real directory`);
  let current = root;
  for (const part of target.slice(root.length).split('/').filter(Boolean)) {
    current = `${current}/${part}`;
    const existing = await lstatOrNull(current);
    if (!existing) {
      await mkdir(current, { mode: DATA_DIR_MODE });
      continue;
    }
    if (existing.isSymbolicLink()) throw new Error(`${current} is a symlink`);
    if (!existing.isDirectory()) throw new Error(`${current} is not a directory`);
  }
  await chmod(target, DATA_DIR_MODE);
  return target;
}

function nodeIds() {
  try {
    const uid = Number(execFileSync('id', ['-u', NODE_USER], { encoding: 'utf8' }).trim());
    const gid = Number(execFileSync('id', ['-g', NODE_USER], { encoding: 'utf8' }).trim());
    if (Number.isInteger(uid) && Number.isInteger(gid) && uid > 0 && gid > 0) return { uid, gid };
  } catch { /* Official node:22 image uses uid/gid 1000. */ }
  return { uid: NODE_UID, gid: NODE_GID };
}

async function chownNoFollow(path, uid, gid, { directory = false } = {}) {
  const nofollow = constants.O_NOFOLLOW || 0;
  if (nofollow) {
    const flags = constants.O_RDONLY | nofollow | (directory && constants.O_DIRECTORY ? constants.O_DIRECTORY : 0);
    let handle;
    try {
      handle = await open(path, flags);
      await handle.chown(uid, gid);
      return;
    } catch (err) {
      if (err?.code === 'ELOOP' || err?.code === 'ENOENT') throw err;
    } finally {
      await handle?.close().catch(() => {});
    }
  }
  if (typeof lchown === 'function') {
    await lchown(path, uid, gid);
    return;
  }
  throw new Error(`Unable to chown ${path} without following symlinks`);
}

async function chownIfSafeFile(path, uid, gid) {
  const stat = await lstatOrNull(path);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return;
  await chownNoFollow(path, uid, gid);
}

export async function prepareDataDirectory({
  env = process.env,
  appRoot = APP_ROOT,
  uid,
  gid,
  warn = console.warn,
} = {}) {
  const checked = validateContainerDataDir(env.NEWS_DATA_DIR, { appRoot });
  if (!checked.ok) warn(`${checked.reason}; using ${checked.dir}`);
  const ids = uid != null && gid != null ? { uid, gid } : nodeIds();
  let dir = checked.dir;
  try {
    await ensureDirectoryNoFollow(dir, { appRoot });
  } catch (err) {
    warn(`Unable to prepare ${dir}: ${err.message}; using ${appRoot}/.cache`);
    dir = `${appRoot}/.cache`;
    await ensureDirectoryNoFollow(dir, { appRoot });
  }
  await chmod(dir, DATA_DIR_MODE);
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    await chownNoFollow(dir, ids.uid, ids.gid, { directory: true });
    try {
      for (const name of await readdir(dir)) {
        if (SAFE_FILES.has(name) || name.endsWith('.tmp') || name.startsWith('.write-probe.')) {
          await chownIfSafeFile(`${dir}/${name}`, ids.uid, ids.gid);
        }
      }
    } catch (err) {
      warn(`Could not list ${dir}: ${err.message}`);
    }
  }
  return { dir, ...ids };
}

export function dropPrivileges({ uid = NODE_UID, gid = NODE_GID, proc = process } = {}) {
  if (typeof proc.getuid !== 'function') return;
  if (proc.getuid() !== 0) return;
  if (typeof proc.setgroups === 'function') proc.setgroups([gid]);
  else if (typeof proc.initgroups === 'function') proc.initgroups(NODE_USER, gid);
  else throw new Error('Unable to drop supplementary groups');
  proc.setgid(gid);
  proc.setuid(uid);
  if (proc.getuid() !== uid || proc.getgid() !== gid || proc.getuid() === 0 || proc.getgid() === 0) {
    throw new Error('Failed to drop root privileges');
  }
  if (typeof proc.getgroups === 'function') {
    const groups = proc.getgroups();
    if (!Array.isArray(groups) || groups.includes(0) || groups.some(group => group !== gid)) {
      throw new Error('Failed to drop supplementary groups');
    }
  }
}

export async function runEntrypoint() {
  const prepared = await prepareDataDirectory();
  process.env.NEWS_DATA_DIR = prepared.dir;
  dropPrivileges(prepared);
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    throw new Error('Refusing to start the newsroom as root');
  }
  return startNewsroomServer();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runEntrypoint().catch(err => {
    console.error(`Newsroom entrypoint failed: ${err.message}`);
    process.exitCode = 1;
  });
}
