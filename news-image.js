// Same-origin card thumbs. Publisher bytes never reach the browser at full size.
import sharp from 'sharp';
import { blockedTarget } from './news-service.js';

export const NEWS_IMAGE_WIDTHS = new Set([224, 296, 960]);
const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 8_000;
const CACHE_LIMIT = 64;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml']);
const MAX_PIXELS = 67_108_864;

export function newsImageQuery(params) {
  for (const key of params.keys()) {
    if (!['src', 'w'].includes(key) || params.getAll(key).length !== 1) throw new Error('Unsupported or repeated query parameter');
  }
  const src = params.get('src');
  const width = params.get('w');
  if (!src || !width || !/^\d+$/.test(width) || !NEWS_IMAGE_WIDTHS.has(Number(width))) throw new Error('Invalid news image');
  return { src, width: Number(width) };
}

export function newsImageAllowList(snapshot) {
  const allowed = new Set();
  for (const article of [...(snapshot?.articles || []), ...(snapshot?.frontPage || [])]) {
    if (typeof article?.imageUrl === 'string' && /^https?:\/\//.test(article.imageUrl)) allowed.add(article.imageUrl);
  }
  return allowed;
}

async function readCapped(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function fetchPublisherImage(src, fetchImpl, timeoutMs, maxBytes) {
  let current = src;
  for (let hop = 0; hop < 4; hop++) {
    if (await blockedTarget(current)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('News image timed out')), timeoutMs);
    try {
      const response = await fetchImpl(current, {
        signal: controller.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'NFSNewsroom/1.0 (news card image)', Accept: 'image/avif,image/webp,image/jpeg,image/png,image/gif' },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) return null;
        current = new URL(location, current).href;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPES.has(type)) {
        await response.body?.cancel();
        return null;
      }
      return await readCapped(response, maxBytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function resizeCard(buffer, width) {
  const height = Math.round(width * 2 / 3);
  const body = await sharp(buffer, { failOn: 'truncated', limitInputPixels: MAX_PIXELS })
    .rotate()
    .resize({ width, height, fit: 'cover', withoutEnlargement: true })
    .webp({ quality: 72 })
    .toBuffer();
  return { body, type: 'image/webp' };
}

export function createNewsImageProxy({ fetchImpl = fetch, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  const cache = new Map();
  return {
    async get({ src, width, allowed }) {
      if (!allowed.has(src)) return null;
      const key = `${width}\n${src}`;
      if (cache.has(key)) return cache.get(key);
      const pending = (async () => {
        const raw = await fetchPublisherImage(src, fetchImpl, timeoutMs, maxBytes);
        if (!raw) return null;
        try { return await resizeCard(raw, width); }
        catch { return null; }
      })();
      cache.set(key, pending);
      pending.then(result => { if (!result) cache.delete(key); }).catch(() => cache.delete(key));
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      return pending;
    },
  };
}
