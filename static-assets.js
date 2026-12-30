// Exact reviewed scripts/brand assets plus filename-validated blog images.
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareBody } from './http-response.js';
const ROOT = dirname(fileURLToPath(import.meta.url));
const files = new Map([
  ['/assets/site.css', ['assets/site.css', 'text/css; charset=utf-8']],
  ['/assets/site.js', ['assets/site.js', 'text/javascript; charset=utf-8']],
  ['/assets/newsroom-states.js', ['newsroom-states.js', 'text/javascript; charset=utf-8']],
  ['/assets/newsroom-logo.png', ['assets/newsroom-logo.png', 'image/png']],
  ['/assets/new-frontier-security-logo.png', ['assets/new-frontier-security-logo.png', 'image/png']],
  ['/assets/notes-from-the-frontier.png', ['assets/notes-from-the-frontier.png', 'image/png']],
  ['/assets/toolbox-wordmark.png', ['assets/toolbox-wordmark.png', 'image/png']],
  ['/assets/nfs-footer-mark.png', ['assets/nfs-footer-mark.png', 'image/png']],
  ['/assets/mmc-logo.webp', ['assets/mmc-logo.webp', 'image/webp']],
  ['/favicon.ico', ['assets/favicon.ico', 'image/x-icon']],
  ['/assets/favicon.ico', ['assets/favicon.ico', 'image/x-icon']],
  ['/assets/favicon-32.png', ['assets/favicon-32.png', 'image/png']],
  ['/assets/apple-touch-icon.png', ['assets/apple-touch-icon.png', 'image/png']],
]);
for (const name of ['search.js', 'news-topics.js', 'news-sectors.js', 'coverage-pulse.js', 'dates.js', 'article-card.js', 'newsroom-filters.js', 'newsroom.js']) files.set(`/assets/${name}`, [`assets/${name}`, 'text/javascript; charset=utf-8']);
files.set('/assets/newsroom.css', ['assets/newsroom.css', 'text/css; charset=utf-8']);
for (const file of await readdir(join(ROOT, 'assets/fonts'), { withFileTypes: true })) {
  if (file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.woff2$/.test(file.name)) {
    files.set(`/assets/fonts/${file.name}`, [`assets/fonts/${file.name}`, 'font/woff2']);
  }
}
for (const file of await readdir(join(ROOT, 'assets/blog'), { withFileTypes: true })) {
  if (file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpe?g|webp)$/.test(file.name)) {
    files.set(`/assets/blog/${file.name}`, [`assets/blog/${file.name}`, file.name.endsWith('.webp') ? 'image/webp' : 'image/jpeg']);
  }
}
for (const file of await readdir(join(ROOT, 'assets/blog/sized'), { withFileTypes: true }).catch(() => [])) {
  if (file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/.test(file.name)) {
    files.set(`/assets/blog/sized/${file.name}`, [`assets/blog/sized/${file.name}`, 'image/webp']);
  }
}
for (const name of ['site', 'newsroom', 'toolbox']) files.set(`/assets/share/${name}.png`, [`assets/share/${name}.png`, 'image/png']);
export const STATIC = new Map();
const loading = new Set();
async function prepare(path) {
  if (STATIC.has(path)) return STATIC.get(path);
  if (loading.has(path)) throw new Error(`Circular public module import: ${path}`);
  loading.add(path);
  const [file, type] = files.get(path);
  let body = await readFile(join(ROOT, file));
  if (type.startsWith('text/javascript')) {
    let source = body.toString('utf8');
    // Pin dependencies as well as the entry module. A redeploy cannot mix an
    // immutable entry with a browser's older unversioned dependency.
    const imports = [...source.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)];
    for (const match of imports) {
      const dependency = match[1].startsWith('/') ? match[1] : posix.join(posix.dirname(path), match[1]);
      if (!files.has(dependency)) throw new Error(`Unmapped public module: ${dependency}`);
      const asset = await prepare(dependency);
      source = source.replace(match[0], match[0].replace(match[1], `${dependency}?v=${asset.hash}`));
    }
    body = Buffer.from(source);
  } else if (type.startsWith('text/css')) {
    // Match the versioned font preload in the page head, or the browser
    // downloads the same font twice.
    let source = body.toString('utf8');
    for (const [match, dependency] of source.matchAll(/url\((\/assets\/[^)'"?#]+)\)/g)) {
      if (!files.has(dependency)) throw new Error(`Unmapped stylesheet asset: ${dependency}`);
      source = source.replace(match, `url(${dependency}?v=${(await prepare(dependency)).hash})`);
    }
    body = Buffer.from(source);
  }
  const asset = await prepareBody(body, type);
  STATIC.set(path, asset);
  loading.delete(path);
  return asset;
}
for (const path of files.keys()) await prepare(path);
function versionedAssetUrl(url, origin) {
  const raw = String(url || '').trim();
  if (!raw) return url;
  let path = '';
  if (raw.startsWith('/assets/')) path = raw.split(/[?#]/)[0];
  else if (origin) {
    try {
      const parsed = new URL(raw);
      if (parsed.origin !== new URL(origin).origin) return url;
      path = parsed.pathname;
    } catch { return url; }
  } else return url;
  const asset = STATIC.get(path);
  if (!asset || !path.startsWith('/assets/')) return url;
  return raw.replace(path, `${path}?v=${asset.hash}`);
}

function versionedSrcset(value, origin) {
  return String(value).split(',').map(part => {
    const token = part.trim();
    if (!token) return part;
    const match = token.match(/^(\S+)(.*)$/);
    return `${versionedAssetUrl(match[1], origin)}${match[2]}`;
  }).join(', ');
}

const JSON_LD_URL_KEYS = new Set(['url', 'image', 'logo', 'contentUrl', 'thumbnailUrl', 'embedUrl', 'item']);

function versionedJsonLd(json, origin) {
  try {
    const walk = (value, key = '') => {
      if (typeof value === 'string') return JSON_LD_URL_KEYS.has(key) ? versionedAssetUrl(value, origin) : value;
      if (Array.isArray(value)) return value.map(item => walk(item, key));
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([child, item]) => [child, walk(item, child)]));
      }
      return value;
    };
    return JSON.stringify(walk(JSON.parse(json))).replace(/</g, '\\u003c');
  } catch { return json; }
}

export function versionedHtml(html, origin = '') {
  let out = String(html);
  out = out.replace(/(href|src)="([^"]*)"/g, (full, attr, value) => `${attr}="${versionedAssetUrl(value, origin)}"`);
  out = out.replace(/((?:property|name)="(?:og:image|twitter:image)" content)="([^"]*)"/g, (full, attr, value) => `${attr}="${versionedAssetUrl(value, origin)}"`);
  out = out.replace(/srcset="([^"]*)"/g, (full, value) => `srcset="${versionedSrcset(value, origin)}"`);
  return out.replace(/<script type="application\/ld\+json">([^<]*)<\/script>/g, (full, json) => `<script type="application/ld+json">${versionedJsonLd(json, origin)}</script>`);
}
