// Dimensions and smaller copies of blog images, written by `npm run images`.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
export const imageHash = body => createHash('sha256').update(body).digest('hex').slice(0, 16);

// An image that is new or was replaced since the last run has no entry here.
// The page then serves the original, so a post never breaks.
const IMAGES = new Map();
const isSize = value => Number.isInteger(value) && value > 0;
const isEntry = entry => isSize(entry?.width) && isSize(entry.height) && Array.isArray(entry.sizes) && entry.sizes.every(isSize);
try {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'assets/blog/sized/manifest.json'), 'utf8'));
  for (const [name, entry] of Object.entries(manifest)) {
    try {
      if (isEntry(entry) && imageHash(readFileSync(join(ROOT, 'assets/blog', name))) === entry.hash) IMAGES.set(`/assets/blog/${name}`, entry);
    } catch { /* The original was removed. */ }
  }
} catch { /* No sized copies yet. */ }

export const hasSizedCopies = src => IMAGES.has(src);

export function shareImage(src) {
  if (typeof src !== 'string' || !src) return null;
  if (/^https?:\/\//i.test(src)) return { path: src, type: null, length: null };
  const entry = IMAGES.get(src);
  if (entry?.sizes?.length) {
    const width = Math.max(...entry.sizes);
    const base = src.slice('/assets/blog/'.length).replace(/\.[a-z]+$/, '');
    const path = `/assets/blog/sized/${base}-${width}.webp`;
    try {
      const body = readFileSync(join(ROOT, path.slice(1)));
      return { path, type: 'image/webp', length: body.length };
    } catch {}
  }
  try {
    const body = readFileSync(join(ROOT, src.slice(1)));
    return { path: src, type: src.endsWith('.webp') ? 'image/webp' : 'image/jpeg', length: body.length };
  } catch {
    return { path: src, type: null, length: null };
  }
}

// Attributes for one <img>: [name, value] pairs, or none for an unknown image.
export function imageAttributes(src, sizes) {
  const entry = IMAGES.get(src);
  if (!entry) return [];
  const base = src.slice('/assets/blog/'.length).replace(/\.[a-z]+$/, '');
  return [
    ['width', String(entry.width)],
    ['height', String(entry.height)],
    ...(entry.sizes.length ? [
      ['srcset', entry.sizes.map(width => `/assets/blog/sized/${base}-${width}.webp ${width}w`).join(', ')],
      ['sizes', sizes],
    ] : []),
  ];
}
