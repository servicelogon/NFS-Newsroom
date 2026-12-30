// Same-origin card thumbs. Publisher bytes never reach the browser at full size.
import sharp from 'sharp';
import { blockedTarget, pinnedFetch, withPinnedDns } from './news-service.js';

sharp.concurrency(1);
sharp.cache(false);

export const NEWS_IMAGE_WIDTHS = new Set([224, 296, 960]);
const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 8_000;
const CACHE_LIMIT = 64;
// 8192x5464 is the largest catalog JPEG (Village Roadshow / CSO). 44,761,088 pixels.
const MAX_PIXELS = 44_761_088;
const MAX_SVG_EDGE = 1024;
const FETCH_LIMIT = 4;
const FETCH_QUEUE = 4;
const BUSY = Symbol('busy');

export { BUSY };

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

function createLimiter(limit, queueLimit) {
  let active = 0;
  const queue = [];
  return async function run(task) {
    if (active >= limit) {
      if (queue.length >= queueLimit) {
        const error = new Error('News image busy');
        error.code = 'EBUSY';
        throw error;
      }
      await new Promise((resolve, reject) => queue.push({ resolve, reject }));
    } else {
      active += 1;
    }
    try { return await task(); }
    finally {
      const next = queue.shift();
      if (next) next.resolve();
      else active -= 1;
    }
  };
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

function looksLikeSvg(buffer) {
  const start = buffer.subarray(0, 256).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  return start.startsWith('<svg') || (start.startsWith('<?xml') && /<svg[\s>]/i.test(start));
}

function imageKind(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png';
  if (buffer.length >= 6) {
    const gif = buffer.subarray(0, 6).toString('ascii');
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    const compatible = buffer.subarray(16, Math.min(buffer.length, 64)).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || compatible.includes('avif') || compatible.includes('avis')) return 'avif';
  }
  if (looksLikeSvg(buffer)) return 'svg';
  return null;
}

function svgDimension(value) {
  if (!value) return null;
  const text = String(value).trim();
  const match = text.match(/^([0-9]*\.?[0-9]+)(px)?$/i);
  if (!match) return Number.POSITIVE_INFINITY;
  return Number(match[1]);
}

function svgTooLarge(buffer) {
  const text = buffer.toString('utf8');
  const tag = text.match(/<svg\b[^>]*>/i)?.[0] || '';
  const width = svgDimension(tag.match(/\bwidth\s*=\s*["']([^"']+)["']/i)?.[1]);
  const height = svgDimension(tag.match(/\bheight\s*=\s*["']([^"']+)["']/i)?.[1]);
  const viewBox = tag.match(/\bviewBox\s*=\s*["']([^"']+)["']/i)?.[1]?.trim().split(/[\s,]+/).map(Number);
  if (width === Number.POSITIVE_INFINITY || height === Number.POSITIVE_INFINITY) return true;
  const edges = [width, height, viewBox?.[2], viewBox?.[3]].filter(value => Number.isFinite(value) && value > 0);
  if (!edges.length) return true;
  return edges.some(edge => edge > MAX_SVG_EDGE) || ((width || viewBox?.[2] || 0) * (height || viewBox?.[3] || 0) > MAX_PIXELS);
}

async function fetchPublisherImage(src, fetchImpl, timeoutMs, maxBytes) {
  let current = src;
  for (let hop = 0; hop < 4; hop++) {
    const hopResult = await withPinnedDns(async () => {
      if (await blockedTarget(current)) return { done: true, value: null };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('News image timed out')), timeoutMs);
      try {
        const response = await fetchImpl(current, {
          signal: controller.signal,
          redirect: 'manual',
          headers: { 'User-Agent': 'NFSNewsroom/1.0 (news card image)', Accept: 'image/avif,image/webp,image/jpeg,image/png,image/gif,image/svg+xml' },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (!location) return { done: true, value: null };
          return { done: false, next: new URL(location, current).href };
        }
        if (!response.ok) {
          await response.body?.cancel();
          return { done: true, value: null };
        }
        const raw = await readCapped(response, maxBytes);
        if (!raw) return { done: true, value: null };
        const kind = imageKind(raw);
        if (!kind) return { done: true, value: null };
        if (kind === 'svg' && svgTooLarge(raw)) return { done: true, value: null };
        return { done: true, value: raw };
      } catch {
        return { done: true, value: null };
      } finally {
        clearTimeout(timer);
      }
    });
    if (hopResult.done) return hopResult.value;
    current = hopResult.next;
  }
  return null;
}

async function resizeCard(buffer, width) {
  const height = Math.round(width * 2 / 3);
  const image = sharp(buffer, { failOn: 'truncated', limitInputPixels: MAX_PIXELS });
  if (looksLikeSvg(buffer)) {
    const meta = await image.metadata();
    if ((meta.width || 0) > MAX_SVG_EDGE || (meta.height || 0) > MAX_SVG_EDGE) return null;
  }
  const body = await image
    .rotate()
    .resize({ width, height, fit: 'cover', withoutEnlargement: true })
    .webp({ quality: 72 })
    .toBuffer();
  return { body, type: 'image/webp' };
}

export function createNewsImageProxy({ fetchImpl = pinnedFetch, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  const cache = new Map();
  const limit = createLimiter(FETCH_LIMIT, FETCH_QUEUE);
  return {
    async get({ src, width, allowed }) {
      if (!allowed.has(src)) return null;
      const key = `${width}\n${src}`;
      if (cache.has(key)) return cache.get(key);
      const pending = (async () => {
        try {
          return await limit(async () => {
            const raw = await fetchPublisherImage(src, fetchImpl, timeoutMs, maxBytes);
            if (!raw) return null;
            try { return await resizeCard(raw, width); }
            catch { return null; }
          });
        } catch (error) {
          if (error?.code === 'EBUSY') return BUSY;
          return null;
        }
      })();
      cache.set(key, pending);
      pending.then(result => { if (!result || result === BUSY) cache.delete(key); }).catch(() => cache.delete(key));
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      return pending;
    },
  };
}
