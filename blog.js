// blog.js — public blog, tools page, search index, and HTML document shell.
//
// Markdown files in the posts directory become HTML on each request. The same
// module also builds the tools page, the Cmd+K search index, sitemap/robots
// output, and the shared chrome (nav, SEO tags, skip link, footer).
//
// There is no published hostname in this repo. Set SITE_ORIGIN to a bare
// origin (scheme + host only, no path or trailing slash) so canonical URLs,
// Open Graph tags, sitemap.xml, and robots.txt use absolute links. When it is
// unset, those links stay root-relative instead of inventing a domain.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import MarkdownIt from 'markdown-it';

// The common bundle has bash, json, and markdown, but not PowerShell.
// Registering the bundled grammar also adds the ps, ps1, and pwsh aliases.
hljs.registerLanguage('powershell', powershell);
import { formatCalendarDate } from './assets/dates.js';
import { imageAttributes, shareImage } from './blog-images.js';
import { categoryColor } from './assets/news-topics.js';
export { searchHaystack, itemMatchesQuery } from './assets/search.js';

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------
// Page HTML uses &#39; for apostrophe. XML (sitemap) needs &apos; instead.
// Two maps keep that distinction from leaking into the wrong document type.

export const escapeHtml = value => String(value).replace(
  /[&<>"']/g,
  char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
);

const xmlEscape = value => String(value).replace(
  /[&<>"']/g,
  char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]
);

// ---------------------------------------------------------------------------
// Public origin and URLs
// ---------------------------------------------------------------------------
// Accept only a bare http(s) origin. Credentials, a query, a hash, or a path
// other than `/` would produce canonical URLs we do not want, so those inputs
// become '' and callers fall back to root-relative links.

export function normalizeOrigin(value) {
  const raw = String(value ?? '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    ) return '';
    return url.origin;
  } catch {
    return '';
  }
}

export const SITE_ORIGIN = normalizeOrigin(process.env.SITE_ORIGIN);
if (process.env.NODE_ENV === 'production' && !/^https:\/\/[^/]+$/.test(SITE_ORIGIN)) {
  throw new Error('SITE_ORIGIN must be a non-empty https origin in production');
}

// Prefix a path with the origin when one is set. Paths are forced to start
// with `/` so we never concatenate into `https://hostblog/slug`.

export function absoluteUrl(origin, path) {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return origin ? `${normalizeOrigin(origin)}${normalized}` : normalized;
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------
// Lowercase hyphenated slug for `/blog/tag/...`. Empty if the label has no
// letters or digits, so punctuation-only tags never become a URL.

export function tagSlug(tag) {
  return String(tag ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Retired tags whose pages may be bookmarked or indexed. Each goes to the tag
// that replaced it, unless a post uses the old tag again.
export const RETIRED_TAGS = new Map(Object.entries({
  entra: 'microsoft-entra',
  microsoft: 'microsoft-entra',
  azure: 'microsoft-entra',
  mfa: 'conditional-access',
  'identity-security': 'identity',
  'hybrid-identity': 'identity',
  automation: 'ai',
  evilginx: 'phishing',
  evilginx2: 'phishing',
  'session-hijacking': 'phishing',
  cybersecurity: 'phishing',
  healthcare: 'threat-intelligence',
  'blue-team': 'threat-intelligence',
}));

// One sitemap/archive entry per slug. The label is the first spelling we saw;
// lastmod is the newest post date so crawlers re-fetch when a tagged post is
// added.

export function collectTags(posts) {
  const tags = new Map();
  for (const post of posts) {
    for (const tag of post.tags || []) {
      const slug = tagSlug(tag);
      if (!slug) continue;
      const label = String(tag).trim();
      const current = tags.get(slug);
      if (!current) tags.set(slug, { slug, label, lastmod: post.date });
      else if (post.date > current.lastmod) current.lastmod = post.date;
    }
  }
  return [...tags.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

// ---------------------------------------------------------------------------
// Author
// ---------------------------------------------------------------------------
// Shown on /about, linked from bylines, and named in each post's article data.

export const AUTHOR = {
  name: 'Nate Hess',
  path: '/about',
  // Icon shapes are from Simple Icons (CC0).
  links: [
    { label: 'GitHub', href: 'https://github.com/servicelogon', icon: '<path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>' },
    { label: 'Medium', href: 'https://medium.com/@nateahess', icon: '<path d="M13.54 12a6.8 6.8 0 01-6.77 6.82A6.8 6.8 0 010 12a6.8 6.8 0 016.77-6.82A6.8 6.8 0 0113.54 12zM20.96 12c0 3.54-1.51 6.42-3.38 6.42-1.87 0-3.39-2.88-3.39-6.42s1.52-6.42 3.39-6.42 3.38 2.88 3.38 6.42M24 12c0 3.17-.53 5.75-1.19 5.75-.66 0-1.19-2.58-1.19-5.75s.53-5.75 1.19-5.75C23.47 6.25 24 8.83 24 12z"/>' },
    { label: 'X', href: 'https://x.com/servicelogon', icon: '<path d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z"/>' },
  ],
};

// ---------------------------------------------------------------------------
// SEO, sitemap, robots
// ---------------------------------------------------------------------------
// Canonical, Open Graph, and Twitter tags. Optional fields (robots, image,
// published time) are empty strings that filter(Boolean) drops so we do not
// emit blank meta tags. An image that is already http(s) is passed through;
// a site path is resolved with absoluteUrl. Twitter uses summary_large_image
// only when an image is present.

// 1200x630 cards for pages without a photo of their own. Built by
// scripts/build-share-images.js.
export const SHARE_IMAGES = {
  site: { src: '/assets/share/site.png', alt: 'New Frontier Security: field notes on AI, identity, and cloud security' },
  newsroom: { src: '/assets/share/newsroom.png', alt: 'New Frontier Security Newsroom' },
  toolbox: { src: '/assets/share/toolbox.png', alt: 'New Frontier Security Toolbox' },
};

export function seoHead({
  title,
  description,
  path,
  origin = '',
  image = null,
  imageAlt = '',
  type = 'website',
    published = null,
  author = null,
  robots = null
}) {
  const url = absoluteUrl(origin, path);
  const shared = image && !/^https?:\/\//i.test(image) ? (shareImage(image)?.path || image) : image;
  const imageUrl = !shared
    ? null
    : /^https?:\/\//i.test(shared)
      ? shared
      : absoluteUrl(origin, shared);
  return [
    robots ? `<meta name="robots" content="${escapeHtml(robots)}">` : '',
    `<link rel="icon" href="/favicon.ico" sizes="any">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="/assets/favicon-32.png">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="/assets/apple-touch-icon.png">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta property="og:site_name" content="New Frontier Security">`,
    `<meta property="og:type" content="${escapeHtml(type)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    imageUrl ? `<meta property="og:image" content="${escapeHtml(imageUrl)}">` : '',
    imageUrl && imageAlt ? `<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">` : '',
    published ? `<meta property="article:published_time" content="${escapeHtml(published)}">` : '',
    author ? `<meta name="author" content="${escapeHtml(author)}">` : '',
    `<meta name="twitter:card" content="${imageUrl ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    imageUrl ? `<meta name="twitter:image" content="${escapeHtml(imageUrl)}">` : '',
  ].filter(Boolean).join('');
}

// schema.org details for one post. A JSON script tag is data, so the CSP does
// not treat it as an executable script; `<` is escaped as in the search index.

const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

const publisher = origin => ({
  '@type': 'Organization',
  name: 'New Frontier Security',
  url: absoluteUrl(origin, '/'),
  logo: { '@type': 'ImageObject', url: absoluteUrl(origin, '/assets/new-frontier-security-logo.png') },
});

function breadcrumbs(origin, items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(origin, item.path),
    })),
  };
}

function graphLd(nodes) {
  return jsonLd({ '@context': 'https://schema.org', '@graph': nodes });
}

export function pageData(type, { origin = '', path, name, description, crumbs }) {
  return graphLd([
    {
      '@type': type,
      name,
      description,
      url: absoluteUrl(origin, path),
      publisher: publisher(origin),
    },
    breadcrumbs(origin, crumbs),
  ]);
}

export function articleData(post, origin = '') {
  const url = absoluteUrl(origin, `/blog/${post.slug}`);
  const shared = post.image ? (shareImage(post.image)?.path || post.image) : null;
  const image = shared && (/^https?:/i.test(shared) ? shared : absoluteUrl(origin, shared));
  const known = post.author === AUTHOR.name;
  const data = {
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated || post.date,
    mainEntityOfPage: url,
    url,
    ...(image ? { image: [image] } : {}),
    author: {
      '@type': 'Person',
      name: post.author,
      ...(known ? { url: absoluteUrl(origin, AUTHOR.path), sameAs: AUTHOR.links.map(link => link.href) } : {}),
    },
    publisher: publisher(origin),
    ...(post.tags?.length ? { keywords: post.tags.join(', ') } : {}),
  };
  return graphLd([
    data,
    breadcrumbs(origin, [
      { name: 'Blog', path: '/' },
      { name: post.title, path: `/blog/${post.slug}` },
    ]),
  ]);
}

// Field notes only. The newsroom keeps its own pages and does not get a feed.

export function feedXml(posts, origin = '') {
  const items = posts.map(post => {
    const link = absoluteUrl(origin, `/blog/${post.slug}`);
    const pubDate = new Date(`${post.date}T12:00:00Z`).toUTCString();
    const image = post.image ? shareImage(post.image) : null;
    const enclosure = image?.path && image.length
      ? `<enclosure url="${xmlEscape(absoluteUrl(origin, image.path))}" length="${image.length}" type="${xmlEscape(image.type || 'image/jpeg')}"/>`
      : '';
    return `    <item><title>${xmlEscape(post.title)}</title><link>${xmlEscape(link)}</link><guid isPermaLink="true">${xmlEscape(link)}</guid><pubDate>${xmlEscape(pubDate)}</pubDate><description>${xmlEscape(post.description)}</description>${enclosure}</item>`;
  }).join('\n');
  const latest = posts[0]?.date ? new Date(`${posts[0].date}T12:00:00Z`).toUTCString() : new Date().toUTCString();
  const self = xmlEscape(absoluteUrl(origin, '/blog/feed.xml'));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n  <channel>\n    <title>Notes from the Frontier</title>\n    <link>${xmlEscape(absoluteUrl(origin, '/'))}</link>\n    <atom:link href="${self}" rel="self" type="application/rss+xml"/>\n    <description>Notes, ideas, and field guides on identity and cloud security by Nate Hess.</description>\n    <language>en-us</language>\n    <lastBuildDate>${xmlEscape(latest)}</lastBuildDate>\n${items}\n  </channel>\n</rss>\n`;
}

export function securityTxt(origin = '') {
  const expires = '2027-12-29T00:00:00.000Z';
  const canonical = origin ? `Canonical: ${absoluteUrl(origin, '/.well-known/security.txt')}\n` : '';
  return `Contact: https://github.com/servicelogon/NFS-Newsroom/security/advisories/new\nExpires: ${expires}\n${canonical}`;
}

// Home, newsroom, tools, about, privacy, each post, and each tag archive. lastmod
// is omitted on the static routes because those pages are not dated.

export function sitemapXml(posts, origin = '') {
  const urls = [
    { loc: absoluteUrl(origin, '/') },
    { loc: absoluteUrl(origin, '/newsroom') },
    { loc: absoluteUrl(origin, '/tools') },
    { loc: absoluteUrl(origin, '/about') },
    { loc: absoluteUrl(origin, '/privacy') },
    ...posts.map(post => ({ loc: absoluteUrl(origin, `/blog/${post.slug}`), lastmod: post.date })),
    ...collectTags(posts).map(tag => ({ loc: absoluteUrl(origin, `/blog/tag/${tag.slug}`), lastmod: tag.lastmod })),
  ];
  const body = urls.map(url => `  <url><loc>${xmlEscape(url.loc)}</loc>${url.lastmod ? `<lastmod>${xmlEscape(url.lastmod)}</lastmod>` : ''}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

// Allow all crawlers and point them at the sitemap (absolute when SITE_ORIGIN
// is set).

export function robotsTxt(origin = '') {
  return `User-agent: *\nAllow: /\n\nSitemap: ${absoluteUrl(origin, '/sitemap.xml')}\n`;
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------
// Raw HTML is off so a post cannot inject <script> or event handlers. URLs in
// the text are auto-linked; typographer turns quotes into typographic ones.
// Fences use highlight.js when the language is known. Markdown prompts, plain
// text, and unlabeled fences stay escaped text with no token spans: colouring
// them paints list dashes and filenames. An unknown fence is escaped too, so
// it cannot emit raw markup. data-lang is only added for a highlighted language.

const PLAIN_CODE_LANGUAGES = new Set(['markdown', 'md', 'text', 'plaintext', 'plain', 'txt']);

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
  highlight(code, language) {
    const normalizedLanguage = String(language || '').trim().toLowerCase();
    // Only a token of letters, digits, +, - may become a CSS class or data-lang.
    // That stops a fence label like `bash"><script>` from breaking out of the attribute.
    const safeLanguage = /^[a-z0-9+-]+$/.test(normalizedLanguage) ? normalizedLanguage : '';
    const className = safeLanguage ? ` language-${safeLanguage}` : '';
    const plain = PLAIN_CODE_LANGUAGES.has(normalizedLanguage);
    const known = Boolean(normalizedLanguage) && !plain && hljs.getLanguage(normalizedLanguage);
    const highlighted = known
      ? hljs.highlight(code, { language: normalizedLanguage, ignoreIllegals: true }).value
      : escapeHtml(code);
    const dataLang = known && safeLanguage ? ` data-lang="${safeLanguage}"` : '';
    return `<pre class="hljs"${dataLang} tabindex="0"><code class="hljs${className}">${highlighted}</code></pre>`;
  },
});

// Obsidian callouts: a blockquote whose first line is [!type] Title. The title
// is that line; later lines are the body. A quotation without the marker stays
// a pull quote. Icons are the Lucide set Obsidian uses, inlined so the page
// does not fetch them. Unknown types use the note icon and color.
const calloutSvg = paths => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const calloutMap = entries => Object.assign(Object.create(null), entries);
const CALLOUT_ICONS = calloutMap({
  note: calloutSvg('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'),
  summary: calloutSvg('<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>'),
  info: calloutSvg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
  todo: calloutSvg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  tip: calloutSvg('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>'),
  success: calloutSvg('<path d="M20 6 9 17l-5-5"/>'),
  question: calloutSvg('<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>'),
  warning: calloutSvg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
  fail: calloutSvg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  error: calloutSvg('<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>'),
  bug: calloutSvg('<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>'),
  example: calloutSvg('<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>'),
  quote: calloutSvg('<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>'),
});
const CALLOUT_GROUP = calloutMap({
  note: 'note', default: 'note',
  abstract: 'summary', summary: 'summary', tldr: 'summary',
  info: 'info', todo: 'todo',
  tip: 'tip', hint: 'tip', important: 'tip',
  success: 'success', check: 'success', done: 'success',
  question: 'question', help: 'question', faq: 'question',
  warning: 'warning', caution: 'warning', attention: 'warning',
  failure: 'fail', fail: 'fail', missing: 'fail',
  danger: 'error', error: 'error', bug: 'bug', example: 'example',
  quote: 'quote', cite: 'quote',
});
const CALLOUT_TITLES = calloutMap({
  note: 'Note', abstract: 'Abstract', summary: 'Summary', tldr: 'TLDR',
  info: 'Info', todo: 'Todo', tip: 'Tip', hint: 'Hint', important: 'Important',
  success: 'Success', check: 'Check', done: 'Done',
  question: 'Question', help: 'Help', faq: 'FAQ',
  warning: 'Warning', caution: 'Caution', attention: 'Attention',
  failure: 'Failure', fail: 'Fail', missing: 'Missing',
  danger: 'Danger', error: 'Error', bug: 'Bug', example: 'Example',
  quote: 'Quote', cite: 'Cite',
});

function calloutInlineEmpty(inline) {
  return !(inline.children || []).some(token => token.type !== 'text' && token.type !== 'softbreak' && token.type !== 'hardbreak' || (token.type === 'text' && token.content.trim() !== ''));
}

// Split a leading [!type] line out of the first paragraph. Returns null when
// this blockquote is an ordinary quotation.
function readCallout(inline, Token) {
  const children = inline.children;
  if (!children?.length || children[0].type !== 'text') return null;
  const match = children[0].content.match(/^\[!([A-Za-z][\w-]*)\]([+-])?[ \t]*/);
  if (!match) return null;
  const type = match[1].toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(type)) return null;
  children[0].content = children[0].content.slice(match[0].length);
  if (!children[0].content) children.shift();
  const breakAt = children.findIndex(token => token.type === 'softbreak' || token.type === 'hardbreak');
  const title = breakAt === -1 ? children.splice(0) : children.splice(0, breakAt);
  if (breakAt !== -1) children.shift();
  while (title.length && title[0].type === 'text' && !title[0].content.trim()) title.shift();
  while (title.length && title.at(-1).type === 'text' && !title.at(-1).content.trim()) title.pop();
  if (!title.length) {
    const label = new Token('text', '', 0);
    label.content = CALLOUT_TITLES[type] || type.charAt(0).toUpperCase() + type.slice(1);
    title.push(label);
  }
  return { type, title };
}

// After text_join so escaped characters in a title are real text tokens.
// Ranges keep the token objects: splicing an empty inner callout shifts indexes.
markdown.core.ruler.after('text_join', 'obsidian_callouts', state => {
  const ranges = [];
  const stack = [];
  for (const token of state.tokens) {
    if (token.type === 'blockquote_open') stack.push(token);
    else if (token.type === 'blockquote_close' && stack.length) ranges.push([stack.pop(), token]);
  }
  for (const [openToken, closeToken] of ranges) {
    let openIndex = state.tokens.indexOf(openToken);
    let closeIndex = state.tokens.indexOf(closeToken);
    if (openIndex < 0 || closeIndex <= openIndex) continue;
    let inlineIndex = -1;
    for (let index = openIndex + 1; index < closeIndex; index++) {
      if (state.tokens[index].type === 'inline') { inlineIndex = index; break; }
    }
    if (inlineIndex < 0) continue;
    const callout = readCallout(state.tokens[inlineIndex], state.Token);
    if (!callout) continue;
    const inline = state.tokens[inlineIndex];
    if (calloutInlineEmpty(inline) && state.tokens[inlineIndex - 1]?.type === 'paragraph_open' && state.tokens[inlineIndex + 1]?.type === 'paragraph_close') {
      state.tokens.splice(inlineIndex - 1, 3);
    }
    openIndex = state.tokens.indexOf(openToken);
    closeIndex = state.tokens.indexOf(closeToken);
    const hasBody = closeIndex > openIndex + 1;
    openToken.type = 'callout_open';
    openToken.tag = 'aside';
    openToken.meta = { ...callout, hasBody };
    closeToken.type = 'callout_close';
    closeToken.tag = 'aside';
    closeToken.meta = { hasBody };
  }
});

markdown.renderer.rules.callout_open = (tokens, index, options, env, self) => {
  const { type, title, hasBody } = tokens[index].meta;
  const group = CALLOUT_GROUP[type] || 'note';
  const titleHtml = self.renderInline(title, options, env);
  return `<aside class="callout" data-callout="${type}"><div class="callout-title"><div class="callout-icon" aria-hidden="true">${CALLOUT_ICONS[group] || CALLOUT_ICONS.note}</div><div class="callout-title-inner">${titleHtml}</div></div>${hasBody ? '<div class="callout-content">' : ''}`;
};
markdown.renderer.rules.callout_close = (tokens, index) => `${tokens[index].meta.hasBody ? '</div>' : ''}</aside>\n`;

// ---------------------------------------------------------------------------
// Front matter
// ---------------------------------------------------------------------------
// Posts use a small YAML subset, not a full parser: booleans, [inline, lists],
// quoted strings, and `key:` followed by `- item` lines. Nested parse so
// [true, "x"] becomes typed values instead of leftover quotes. Empty items
// after a split are dropped.

function frontmatterValue(value) {
  const trimmed = value.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^\[.*\]$/.test(trimmed)) return trimmed.slice(1, -1).split(',').map(item => frontmatterValue(item)).filter(Boolean);
  return trimmed.replace(/^(['"])(.*)\1$/, '$2');
}

// `key: value` sets a scalar. `key:` with an empty value starts a list; the
// following `- item` lines append to it. Any other line is ignored so a
// comment or blank line in the YAML block cannot crash the load.

function parseFrontmatter(source) {
  const data = {};
  let listKey = null;
  for (const line of source.split('\n')) {
    // `- item` continues the last `key:` that had an empty value (a list).
    const listItem = line.match(/^\s*-\s+(.+)$/);
    if (listItem && listKey) {
      data[listKey].push(frontmatterValue(listItem[1]));
      continue;
    }
    listKey = null;
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!field) continue;
    const [, key, value = ''] = field;
    if (!value.trim()) {
      data[key] = [];
      listKey = key;
    } else data[key] = frontmatterValue(value);
  }
  return data;
}

const requiredString = (data, key) => {
  if (typeof data[key] !== 'string' || !data[key].trim()) throw new Error(`Missing ${key}`);
  return data[key].trim();
};

// Hero images: a local /assets/blog/<kebab>.jpg|webp path, or an https URL.
// http, data:, and arbitrary filesystem paths are dropped so a post cannot
// point at private files or mixed-content URLs.

const optionalImage = value => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const image = value.trim();
  if (/^\/assets\/blog\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpe?g|webp)$/i.test(image)) return image;
  try {
    const url = new URL(image);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
};

// ---------------------------------------------------------------------------
// Post loading
// ---------------------------------------------------------------------------
// Check file metadata on every request so dropping in, editing, or removing a
// post needs no restart. A missing directory is an empty blog, not a crash.
// One bad file is skipped with a warning so it cannot take the whole blog
// down.

// Add stable heading anchors while Markdown is rendered; no browser rewrite is needed.
markdown.renderer.rules.heading_open = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  if (['h2', 'h3'].includes(token.tag)) {
    const text = (tokens[index + 1]?.children || []).filter(t => ['text', 'code_inline'].includes(t.type)).map(t => t.content).join('');
    const base = tagSlug(text) || 'section';
    env.headingIds ||= new Set();
    let id = base, suffix = 2;
    while (env.headingIds.has(id)) id = `${base}-${suffix++}`;
    env.headingIds.add(id);
    token.attrSet('id', id);
    (env.toc ||= []).push({ id, title: text, level: Number(token.tag.slice(1)) });
  }
  return renderer.renderToken(tokens, index, options);
};

markdown.renderer.rules.heading_close = (tokens, index) => {
  const close = tokens[index];
  const open = tokens[index - 2];
  const id = open?.attrGet?.('id');
  if (!id || !['h2', 'h3'].includes(close.tag)) return `</${close.tag}>\n`;
  const title = tokens[index - 1]?.content || 'this section';
  return `<a class="heading-anchor" href="#${escapeHtml(id)}" aria-label="Link to ${escapeHtml(title)}"><span aria-hidden="true">#</span></a></${close.tag}>\n`;
};

// Rendered widths at each breakpoint, so the browser can pick the smallest copy that fits.
const POST_SIZES = '(max-width: 700px) calc(100vw - 40px), 672px';
const LEAD_SIZES = '(max-width: 700px) calc(100vw - 40px), (max-width: 1440px) 58vw, 790px';
const THUMB_SIZES = '(max-width: 700px) 112px, 148px';
const attributeHtml = pairs => pairs.map(([name, value]) => ` ${name}="${escapeHtml(value)}"`).join('');

const renderImage = markdown.renderer.rules.image;
markdown.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index];
  token.attrSet('loading', 'lazy');
  token.attrSet('decoding', 'async');
  for (const [name, value] of imageAttributes(token.attrGet('src'), POST_SIZES)) token.attrSet(name, value);
  return renderImage(tokens, index, options, env, self);
};

const renderTableOpen = markdown.renderer.rules.table_open || ((tokens, index, options, env, self) => self.renderToken(tokens, index, options));
const renderTableClose = markdown.renderer.rules.table_close || ((tokens, index, options, env, self) => self.renderToken(tokens, index, options));
markdown.renderer.rules.table_open = (tokens, index, options, env, self) => `<div class="table-scroll" tabindex="0">${renderTableOpen(tokens, index, options, env, self)}`;
markdown.renderer.rules.table_close = (tokens, index, options, env, self) => `${renderTableClose(tokens, index, options, env, self)}</div>`;

export function parsePost(source, slug, { includeDrafts = false } = {}) {
  source = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const frontmatter = source.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/);
  if (!frontmatter) throw new Error('Expected YAML front matter');
  const data = parseFrontmatter(frontmatter[1]);
  if (data.draft === true && !includeDrafts) return null;
  const title = requiredString(data, 'title');
  const description = requiredString(data, 'description');
  const date = requiredString(data, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Expected a valid YYYY-MM-DD date');
  const updated = typeof data.updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.updated.trim()) && Number.isFinite(Date.parse(data.updated.trim())) && new Date(data.updated.trim()).toISOString().slice(0, 10) === data.updated.trim()
    ? data.updated.trim()
    : date;
  const body = frontmatter[2];
  const image = optionalImage(data.image);
  if (data.image && !image) throw new Error('Expected an HTTPS or /assets/blog image');
  const env = {};
  const html = markdown.render(body, env);
  return {
    slug, title, description, date, updated,
    author: typeof data.author === 'string' ? data.author : AUTHOR.name,
    tags: Array.isArray(data.tags) ? data.tags.filter(tag => typeof tag === 'string').slice(0, 5) : [],
    draft: data.draft === true, sample: data.sample === true,
    copyableCode: data.copyableCode === true,
    showDeck: data.showDeck !== false,
    ...(image ? { image, imageAlt: typeof data.imageAlt === 'string' && data.imageAlt.trim() ? data.imageAlt.trim() : title } : {}),
    minutes: Math.max(1, Math.ceil(body.trim().split(/\s+/).length / 220)),
    html, toc: env.toc || [],
  };
}

// Stat on each request to preserve immediate folder updates; only changed
// files are reread, parsed, and highlighted. Concurrent readers share work.
const directories = new Map();
export async function loadPosts(directory) {
  let files;
  try { files = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') { directories.delete(directory); return []; } throw error; }
  if (!directories.has(directory)) {
    if (directories.size >= 16) directories.delete(directories.keys().next().value);
    directories.set(directory, new Map());
  }
  const cache = directories.get(directory);
  const names = files.filter(file => file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(file.name)).map(file => file.name);
  for (const name of cache.keys()) if (!names.includes(name)) cache.delete(name);
  const posts = await Promise.all(names.map(async name => {
    try {
      const file = join(directory, name);
      const info = await stat(file);
      const signature = `${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.ino}`;
      if (cache.get(name)?.signature !== signature) {
        const post = readFile(file, 'utf8').then(source => parsePost(source, name.slice(0, -3))).catch(error => {
          console.warn(`Skipping blog post ${name}: ${error.message}`);
          return null;
        });
        cache.set(name, { signature, post });
      }
      return await cache.get(name).post;
    } catch (error) {
      cache.delete(name);
      if (error.code !== 'ENOENT') console.warn(`Skipping blog post ${name}: ${error.message}`);
      return null;
    }
  }));
  return posts.filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// Toolbox cards and the Cmd+K palette share one sentence per tool.
// hrefs jump to the matching card on /tools via the fragment id.

const TOOLBOX = [
  {
    id: 'cap-evaluator',
    title: 'CAP Evaluator',
    description: 'Import Entra Conditional Access policies and see what’s enforced, partial, or missing.',
    visual: `<div class="tool-visual cap-visual" aria-hidden="true"><span class="cap-prompt">POLICIES → GAPS</span><div class="cap-map"><span class="cap-col">MFA</span><span class="cap-col">Device</span><span class="cap-col">Location</span><span class="cap-col">Session</span><span class="cap-cell is-on"></span><span class="cap-cell is-on"></span><span class="cap-cell is-partial"></span><span class="cap-cell is-gap">GAP</span><span class="cap-cell is-on"></span><span class="cap-cell is-partial"></span><span class="cap-cell is-on"></span><span class="cap-cell is-gap">GAP</span></div><span class="cap-answer">The hole is the finding.</span></div>`,
    launchHref: 'https://servicelogon.github.io/CAP-Evaluator/',
    launchLabel: 'Check the gaps (opens in a new tab)',
    sourceHref: 'https://github.com/servicelogon/CAP-Evaluator',
    guideHref: '/blog/introducing-ca-gap-evaluator',
    guideLabel: 'Read the walkthrough',
  },
  {
    id: 'copilot-security-trail',
    title: 'Copilot Security Trail',
    description: 'Five stops through Copilot security, data protection, and Zero Trust.',
    visual: `<div class="tool-visual trail-stops" aria-label="Five trail stations"><span>01<small>Data</small></span><i></i><span>02<small>Protection</small></span><i></i><span>03<small>Readiness</small></span><i></i><span>04<small>Agents</small></span><i></i><span>05<small>Zero Trust</small></span></div>`,
    launchHref: 'https://servicelogon.github.io/copilot-security-trail/',
    launchLabel: 'Hit the trail (opens in a new tab)',
    sourceHref: 'https://github.com/servicelogon/copilot-security-trail',
  },
  {
    id: 'passkey-aaguid-lookup',
    title: 'Passkey AAGUID Lookup',
    description: 'Match an AAGUID to its passkey provider, or browse the directory.',
    visual: `<div class="tool-visual lookup-visual" aria-hidden="true"><span class="lookup-prompt">AAGUID → PROVIDER</span><div class="lookup-code"><span class="lookup-line">xxxxxxxx-xxxx-xxxx</span><span class="lookup-line">-xxxx-xxxxxxxxxxxx</span></div><span class="lookup-answer">A little less mystery.</span></div>`,
    launchHref: 'https://servicelogon.github.io/PasskeyLookup/',
    launchLabel: 'Meet your passkey (opens in a new tab)',
    sourceHref: 'https://github.com/servicelogon/PasskeyLookup',
    note: 'Provider labels use community data; they aren’t a basis for security decisions.',
  },
  {
    id: 'entra-token-lab',
    title: 'Entra Token Lab',
    description: 'Watch a Microsoft Entra sign-in hand off its authorization code, ID token, access token, and refresh token.',
    visual: `<div class="tool-visual token-visual" aria-hidden="true"><span class="token-prompt">SIGN-IN → TICKETS</span><div class="token-flow"><span class="token-node"><b>CODE</b><small>once</small></span><i></i><span class="token-node is-held"><b>ID</b><small>who</small></span><i></i><span class="token-node is-held"><b>ACCESS</b><small>what</small></span><i></i><span class="token-node"><b>REFRESH</b><small>again</small></span></div><span class="token-answer">Each ticket answers one question.</span></div>`,
    launchHref: 'https://servicelogon.github.io/entra-auth-flow-visualizer/',
    launchLabel: 'Watch the flow (opens in a new tab)',
    sourceHref: 'https://github.com/servicelogon/entra-auth-flow-visualizer',
  },
];

export const SITE_TOOLS = TOOLBOX.map(tool => ({
  title: tool.title,
  href: `/tools#${tool.id}`,
  description: tool.description,
}));

function toolCard(tool) {
  const guide = tool.guideHref && tool.guideLabel
    ? `<p class="tool-guide"><a href="${escapeHtml(tool.guideHref)}" target="_blank" rel="noopener" aria-label="${escapeHtml(`${tool.guideLabel} (opens in a new tab)`)}">${escapeHtml(tool.guideLabel)}</a></p>`
    : '';
  const note = tool.note ? `<p class="tool-note">${escapeHtml(tool.note)}</p>` : '';
  return `<article class="tool-row" id="${escapeHtml(tool.id)}">${tool.visual}<div class="tool-copy"><h2>${escapeHtml(tool.title)}</h2><p>${escapeHtml(tool.description)}</p>${guide}${note}</div><div class="tool-actions"><a class="tool-launch btn btn-primary" href="${escapeHtml(tool.launchHref)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(tool.launchLabel)}">Open</a><a class="source-link btn btn-ghost" href="${escapeHtml(tool.sourceHref)}" target="_blank" rel="noopener noreferrer" aria-label="Source on GitHub (opens in a new tab)">Source</a></div></article>`;
}

// Published posts, tag archives, and SITE_TOOLS. The client reads this JSON;
// news headlines are merged in elsewhere and may include `source` and `category`.

export function searchIndex(posts = []) {
  return {
    posts: posts.map(post => ({
      title: post.title,
      href: `/blog/${post.slug}`,
      description: post.description,
      tags: Array.isArray(post.tags) ? post.tags : [],
    })),
    tags: collectTags(posts).map(tag => ({
      title: tag.label,
      href: `/blog/tag/${tag.slug}`,
      description: 'Tag archive',
    })),
    tools: SITE_TOOLS,
    pages: [
      { title: 'Blog', href: '/', description: 'Field notes and step-by-step guides' },
      { title: 'Newsroom', href: '/newsroom', description: 'Filterable news aggregator with reputable sources' },
      { title: 'About', href: '/about', description: 'Who writes New Frontier Security' },
      { title: 'Privacy', href: '/privacy', description: 'Cookieless analytics disclosure' },
    ],
  };
}

// Embed the index in a JSON script tag. Replacing `<` with `\u003c` stops a
// title like `</script>` from closing the tag and turning the rest into HTML
// (XSS).

export function searchIndexScript(posts = []) {
  return `<script type="application/json" id="nfs-search-index">${JSON.stringify(searchIndex(posts)).replace(/</g, '\\u003c')}</script>`;
}

// ---------------------------------------------------------------------------
// Document shell
// ---------------------------------------------------------------------------
// Desktop nav and the mobile <details> menu share one link
// list so the two places cannot drift. aria-current marks the active page.

const NAV_LINKS = [['Blog', '/'], ['Newsroom', '/newsroom'], ['Toolbox', '/tools'], ['About', '/about']];
export function navigation(active) {
  const links = NAV_LINKS.map(([name, href]) => `<a href="${href}"${active === name ? ' aria-current="page"' : ''}>${name}</a>`).join('');
  return `<div class="header-actions"><nav class="desktop-nav" aria-label="Main navigation">${links}</nav><button class="search-toggle" type="button" aria-label="Search the site" title="Search the site (Ctrl or Cmd + K)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></button><details class="site-menu"><summary aria-label="Open navigation menu"><span class="hamburger" aria-hidden="true"></span></summary><nav aria-label="Mobile navigation">${links}</nav></details></div>`;
}

function footerNav(active) {
  const links = NAV_LINKS.map(([name, href]) => `<a href="${href}"${active === name ? ' aria-current="page"' : ''}>${name}</a>`).join('');
  return `${links}<a href="/privacy"${active === 'Privacy' ? ' aria-current="page"' : ''}>Privacy</a>`;
}

function footerBase(active) {
  return `<div class="footer-base"><div class="footer-base-inner"><p class="footer-name">New Frontier Security</p><nav class="footer-nav" aria-label="Footer">${footerNav(active)}</nav></div></div>`;
}

function siteFooter(active) {
  return `<footer class="site-footer"><canvas class="footer-contours" aria-hidden="true"></canvas>${footerBase(active)}</footer>`;
}

// Shared document used by every public HTML page: SEO head, Ackee tracker,
// search index, skip link, brand, nav, main, footer.

// Automatic tracker from ackee-tracker 3.7.2. integrity is the sha384 of the
// file served on 2026-12-14; crossorigin="anonymous" lets the browser check
// it. data-ackee-opts is the documented JSON shape and Ackee's defaults:
// detailed off, ignore localhost, ignore own visits. Full page loads record
// each visit; this site has no client-side router.
const ACKEE_TRACKER = `<script async src="https://ackee-production-ebbc1874.up.railway.app/tracker.js" integrity="sha384-MahfbWyul7id8VVEunLDKhK7LZM5PlwERwTGpSHiDSk2+juD4o8ajDo73XnSCmR0" crossorigin="anonymous" data-ackee-server="https://ackee-production-ebbc1874.up.railway.app" data-ackee-domain-id="c092ec75-5be1-48b8-af13-866b9f924b55" data-ackee-opts='{ "detailed": false, "ignoreLocalhost": true, "ignoreOwnVisits": true }'></script>`;

export function layout(title, description, active, body, seo = {}) {
  const documentTitle = active === 'Newsroom' ? 'New Frontier Security — Newsroom' : `${title} — New Frontier Security`;
  // Posts and tag pages pass a photo; the rest share the site card.
  const card = seo.image ? { src: seo.image, alt: seo.imageAlt } : seo.card || SHARE_IMAGES.site;
  const head = seoHead({
    title: documentTitle,
    description,
    path: seo.path || '/',
    origin: seo.origin || '',
    image: card.src,
    imageAlt: card.alt || '',
    type: seo.type || 'website',
    published: seo.published || null,
    author: seo.author || null,
    robots: seo.robots || null
  }) + (seo.data || '');
  const feed = active === 'Blog'
    ? `<link rel="alternate" type="application/rss+xml" title="Notes from the Frontier" href="${escapeHtml(absoluteUrl(seo.origin || '', '/blog/feed.xml'))}">`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="description" content="${escapeHtml(description)}"><title>${escapeHtml(documentTitle)}</title>${head}${feed}<link rel="preload" href="/assets/fonts/geist-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/assets/site.css"><script type="module" src="/assets/site.js"></script>${(seo.styles || []).map(path => `<link rel="stylesheet" href="${path}">`).join('')}${(seo.scripts || []).map(path => `<script type="module" src="${path}"></script>`).join('')}${searchIndexScript(seo.posts || [])}${ACKEE_TRACKER}</head><body class="publication ${seo.bodyClass || ''}"><a class="skip" href="#main">Skip to content</a><div class="shell"><header class="topbar"><a class="brand" href="/" aria-label="New Frontier Security home"><img class="brand-logo" src="/assets/new-frontier-security-logo.png" width="837" height="349" alt="New Frontier Security"></a>${navigation(active)}</header><main id="main" tabindex="-1">${body}</main></div>${siteFooter(active)}</body></html>`;
}

// Same UTC calendar day as the newsroom. Noon UTC keeps a YYYY-MM-DD value
// from slipping to the previous evening in US timezones.

const dateLabel = date => formatCalendarDate(date);

const metadata = post => `<div class="post-meta"><time datetime="${post.date}">${dateLabel(post.date)}</time><span>${post.minutes} min read</span>${post.sample ? '<span class="sample-label">Sample post</span>' : ''}</div>`;

// One chip per slug so "Entra" and "entra" do not both render. The visible
// label keeps the author's original spelling.

function tagChips(post) {
  const seen = new Set();
  const items = [];
  for (const tag of post.tags) {
    const label = String(tag).trim();
    const slug = tagSlug(label);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    items.push(`<li><a class="tag" style="--tag-color:${categoryColor(label)}" href="/blog/tag/${slug}">${escapeHtml(label)}</a></li>`);
  }
  return items.length ? `<ul class="post-tags">${items.join('')}</ul>` : '';
}

const noteMedia = (post, lead) => post.image
  ? `<a class="note-media" href="/blog/${post.slug}" tabindex="-1" aria-hidden="true"><img src="${escapeHtml(post.image)}" alt=""${lead ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"${attributeHtml(imageAttributes(post.image, lead ? LEAD_SIZES : THUMB_SIZES))}></a>`
  : '';

// Newest note is a featured image and deck. The rest are dated rows with a thumbnail.
const noteRow = (post, { latest = false } = {}) => {
  const color = post.tags?.[0] ? categoryColor(post.tags[0]) : '';
  return `<article class="note-row post-tile${latest ? ' is-lead' : ''}"${color ? ` style="--topic-color:${color}"` : ''}>${noteMedia(post, latest)}<div class="note-copy"><time datetime="${post.date}">${dateLabel(post.date)}</time><h2${latest ? ' id="featured-title"' : ''}><a href="/blog/${post.slug}">${escapeHtml(post.title)}</a></h2>${latest ? `<p class="note-deck">${escapeHtml(post.description)}</p>` : ''}${tagChips(post)}</div></article>`;
};

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
// Home: one opening line, then every note as a hairline row.

export function blogPage(posts, seo = {}) {
  return layout('Blog', 'Notes, ideas, and field guides on identity and cloud security by Nate Hess.', 'Blog', `
    <section class="page-intro blog-intro"><div class="blog-intro-head"><h1>Blog</h1><a class="rss-link" href="/blog/feed.xml">RSS</a></div><p class="opening-line">Field notes and news from the new frontier of AI, Identity, and Cloud Security</p></section>
    ${posts.length ? `<section class="note-index" aria-label="Field notes">${posts.map((post, index) => noteRow(post, { latest: index === 0 })).join('')}</section>` : '<section class="empty-state"><h2>A new chapter is on the way.</h2><p>Check back soon for the first field note.</p></section>'}`, { path: '/', origin: seo.origin || '', image: posts[0]?.image || null, imageAlt: posts[0]?.imageAlt || '', posts, data: pageData('Blog', { origin: seo.origin || '', path: '/', name: 'Notes from the Frontier', description: 'Notes, ideas, and field guides on identity and cloud security by Nate Hess.', crumbs: [{ name: 'Blog', path: '/' }] }) });
}

// Single post: heading, optional hero, rendered Markdown. Open Graph type is
// article and published is the post date so shares show as an article.

export function postPage(post, seo = {}) {
  return layout(post.title, post.description, 'Blog', `<article class="post-page"><a class="internal-button back-link" href="/">All field notes</a><header class="post-heading"><h1>${escapeHtml(post.title)}</h1>${post.showDeck === false ? '' : `<p class="post-deck">${escapeHtml(post.description)}</p>`}${metadata(post)}${tagChips(post)}<p class="byline">By ${post.author === AUTHOR.name ? `<a href="${AUTHOR.path}" rel="author">${escapeHtml(post.author)}</a>` : escapeHtml(post.author)}</p></header>${post.image ? `<figure class="post-hero"><img src="${escapeHtml(post.image)}" alt="${escapeHtml(post.imageAlt)}" loading="eager" fetchpriority="high" decoding="async"${attributeHtml(imageAttributes(post.image, POST_SIZES))}></figure>` : ''}${post.sample ? '<aside class="sample-note">This is a placeholder post to try out the blog. Replace it with your own field notes when you’re ready.</aside>' : ''}${post.toc?.filter(item => item.level === 2).length > 2 ? `<nav class="post-contents" aria-label="On this page"><h2>On this page</h2><ol>${post.toc.filter(item => item.level === 2).map(item => `<li><a href="#${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></li>`).join('')}</ol></nav>` : ''}<div class="prose"${post.copyableCode ? ' data-copyable-code="true"' : ''}>${post.html}</div>${relatedPosts(post, seo.posts || [])}<a class="internal-button post-return" href="/">Back to the blog</a></article>`, { path: `/blog/${post.slug}`, origin: seo.origin || '', image: post.image || null, imageAlt: post.imageAlt || '', type: 'article', published: post.date, author: post.author, data: articleData(post, seo.origin || ''), posts: seo.posts || [post] });
}

function relatedPosts(post, posts) {
  const tags = new Set((post.tags || []).map(tagSlug));
  const others = posts.filter(candidate => candidate.slug !== post.slug);
  const matched = others
    .map(candidate => ({ post: candidate, score: (candidate.tags || []).filter(tag => tags.has(tagSlug(tag))).length }))
    .filter(candidate => candidate.score > 0)
    .sort((a, b) => b.score - a.score || b.post.date.localeCompare(a.post.date) || a.post.slug.localeCompare(b.post.slug))
    .slice(0, 2)
    .map(candidate => candidate.post);
  const picks = matched.length
    ? matched
    : [...others].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug)).slice(0, 2);
  return picks.length ? `<aside class="related-posts"><h2>Continue exploring</h2><div class="note-index">${picks.map(item => noteRow(item)).join('')}</div></aside>` : '';
}

// Archive of posts that share a tag. The intro noun is singular when there
// is only one matching note.

export function tagPage(label, posts, seo = {}) {
  const count = posts.length;
  const noun = count === 1 ? 'field note' : 'field notes';
  return layout(label, `Field notes tagged ${label}.`, 'Blog', `
    <section class="page-intro tag-intro"><p class="kicker">Tag</p><h1>${escapeHtml(label)}</h1><p class="opening-line">${count} ${noun} with this tag.</p></section>
    <section class="note-index" aria-label="Field notes tagged ${escapeHtml(label)}">${posts.map(post => noteRow(post)).join('')}</section>
    <p class="text-link-row"><a href="/">All field notes</a></p>`, { path: `/blog/tag/${tagSlug(label)}`, origin: seo.origin || '', image: posts.find(post => post.image)?.image || null, posts: seo.posts || posts, data: pageData('CollectionPage', { origin: seo.origin || '', path: `/blog/tag/${tagSlug(label)}`, name: label, description: `Field notes tagged ${label}.`, crumbs: [{ name: 'Blog', path: '/' }, { name: label, path: `/blog/tag/${tagSlug(label)}` }] }) });
}

// 404 pages send noindex so missing tag/post URLs are not indexed.

export function tagNotFoundPage(seo = {}) {
  return layout('Tag not found', 'No published field notes use this tag.', 'Blog', '<section class="empty-state"><p class="kicker">404 / OFF THE MAP</p><h1>No notes under that tag.</h1><p>That tag is not on any published field note.</p><a class="internal-button" href="/">Back to the blog</a></section>', { path: seo.path || '/blog/tag', origin: seo.origin || '', robots: 'noindex', posts: seo.posts || [] });
}

export function notFoundPage(seo = {}) {
  return layout('Post not found', 'This field note could not be found.', 'Blog', '<section class="empty-state"><p class="kicker">404 / OFF THE MAP</p><h1>This trail ends here.</h1><p>That post may have moved or is still being written.</p><a class="internal-button" href="/">Back to the blog</a></section>', { path: seo.path || '/blog', origin: seo.origin || '', robots: 'noindex', posts: seo.posts || [] });
}

export function pageNotFoundPage(seo = {}) {
  return layout('Page not found', 'This page could not be found.', '', '<section class="empty-state"><p class="kicker">404 / OFF THE MAP</p><h1>This trail ends here.</h1><p>Nothing is published at that address.</p><a class="internal-button" href="/">Back to the blog</a></section>', { path: seo.path || '/', origin: seo.origin || '', robots: 'noindex', posts: seo.posts || [] });
}

// Who writes the site and how to reach them. Links come from AUTHOR.

export function aboutPage(seo = {}) {
  const contacts = AUTHOR.links.map(link => `<li><a href="${escapeHtml(link.href)}" target="_blank" rel="me noopener noreferrer" title="${escapeHtml(link.label)}" aria-label="${escapeHtml(`${link.label} (opens in a new tab)`)}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${link.icon}</svg></a></li>`).join('');
  return layout('About', `New Frontier Security is an independent collection of field notes, news, and tools by ${AUTHOR.name}.`, 'About', `
    <section class="page-intro about-intro"><h1>About</h1><p class="opening-line">New Frontier Security is an independent collection of field notes, news, and tools covering security concepts across Identity, Cloud, and AI. This is a place where I’ll be sharing the things I’ve learned along my journey. <span class="about-signature">- ${escapeHtml(AUTHOR.name)}</span></p></section>
    <div class="about-page">
      <section><h2>What’s here</h2><ul class="about-list"><li><a href="/">Blog</a><span>Field notes and step-by-step guides</span></li><li><a href="/newsroom">Newsroom</a><span>Filterable news aggregator with reputable sources</span></li><li><a href="/tools">Toolbox</a><span>Free and open source tools</span></li></ul></section>
      <section><h2>Get in touch</h2><ul class="about-social">${contacts}</ul><p>Found a mistake in a post or a problem with the site? <a href="https://github.com/servicelogon/NFS-Newsroom/issues" target="_blank" rel="noopener noreferrer" aria-label="Open an issue on GitHub (opens in a new tab)">Open an issue on GitHub</a>.</p></section>
    </div>`, { path: AUTHOR.path, origin: seo.origin || '', posts: seo.posts || [], data: graphLd([
      { '@type': 'Person', name: AUTHOR.name, url: absoluteUrl(seo.origin || '', AUTHOR.path), sameAs: AUTHOR.links.map(link => link.href) },
      publisher(seo.origin || ''),
      breadcrumbs(seo.origin || '', [{ name: 'Blog', path: '/' }, { name: 'About', path: AUTHOR.path }]),
    ]) });
}

// Cookieless analytics disclosure. The footer links here; the header nav does not.

export function privacyPage(seo = {}) {
  return layout('Privacy', 'Cookieless, self-hosted analytics on New Frontier Security.', 'Privacy', `
    <section class="page-intro"><h1>Privacy</h1><p class="opening-line">This site uses cookieless, self-hosted Ackee analytics. It records page URLs and referrers. Ackee doesn't store IP addresses or other personal identifiable information. Those records are stored on the site's own infrastructure.</p></section>`, { path: '/privacy', origin: seo.origin || '', posts: seo.posts || [], data: pageData('WebPage', { origin: seo.origin || '', path: '/privacy', name: 'Privacy', description: 'Cookieless, self-hosted analytics on New Frontier Security.', crumbs: [{ name: 'Blog', path: '/' }, { name: 'Privacy', path: '/privacy' }] }) });
}

// Static toolbox page. The tools live on GitHub Pages; this server only
// renders the list and outbound links. Diagrams stay inside each row.

export function toolsPage(seo = {}) {
  return layout('Toolbox', 'Explore CAP Evaluator, Copilot Security Trail, Passkey AAGUID Lookup, and Entra Token Lab. Tools by Nate Hess.', 'Toolbox', `
    <section class="page-intro tools-intro"><h1>Toolbox</h1><p class="opening-line">Tools for working in the Identity and Cloud security space.</p></section>
    <section class="tool-list" aria-label="Identity and security tools">
      ${TOOLBOX.map(toolCard).join('\n      ')}
    </section>`, { path: '/tools', origin: seo.origin || '', card: SHARE_IMAGES.toolbox, posts: seo.posts || [], data: pageData('CollectionPage', { origin: seo.origin || '', path: '/tools', name: 'Toolbox', description: 'Explore CAP Evaluator, Copilot Security Trail, Passkey AAGUID Lookup, and Entra Token Lab. Tools by Nate Hess.', crumbs: [{ name: 'Blog', path: '/' }, { name: 'Toolbox', path: '/tools' }] }) });
}
