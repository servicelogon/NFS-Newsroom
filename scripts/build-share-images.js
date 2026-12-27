// Draw the 1200x630 preview cards shown when the home, newsroom, or toolbox
// address is shared. Run `npm run images:share` after changing the text here.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT = join(ROOT, 'assets/share');
const dataUrl = async (path, type) => `data:${type};base64,${(await readFile(join(ROOT, path))).toString('base64')}`;
const font = await dataUrl('assets/fonts/geist-latin.woff2', 'font/woff2');
const logo = await dataUrl('assets/new-frontier-security-logo.png', 'image/png');

const line = (shape, opacity = 1) => shape.replace('/>', ` stroke-opacity="${opacity}"/>`);
const globe = [
  line('<circle cx="250" cy="250" r="230"/>'),
  ...[45, 110, 165, 205].map((rx, index) => line(`<ellipse cx="250" cy="250" rx="${rx}" ry="230"/>`, 0.8 - index * 0.12)),
  ...[-150, -75, 0, 75, 150].map(y => line(`<ellipse cx="250" cy="${250 + y}" rx="${Math.sqrt(230 ** 2 - y ** 2)}" ry="${Math.sqrt(230 ** 2 - y ** 2) / 7}"/>`, 0.6)),
].join('');
const cells = ['on', 'on', 'part', 'gap', 'on', 'part', 'on', 'on', 'gap', 'on', 'on', 'part', 'on', 'on', 'on', 'gap'];
const grid = cells.map((kind, index) => {
  const at = `x="${20 + (index % 4) * 118}" y="${20 + Math.floor(index / 4) * 118}" width="104" height="104" rx="14"`;
  if (kind === 'gap') return `<rect ${at} stroke="#f7ff00" stroke-width="3" stroke-dasharray="10 8"/>`;
  return `<rect ${at} fill="#f5f5f5" fill-opacity="${kind === 'on' ? 0.16 : 0.05}" stroke-opacity=".45"/>`;
}).join('');
const contours = Array.from({ length: 9 }, (_, index) => {
  const r = 235 - index * 25;
  return line(`<ellipse cx="${250 + index * 5}" cy="${250 - index * 4}" rx="${r}" ry="${r * 0.82}" transform="rotate(${-24 + index * 5} 250 250)"/>`, 0.35 + index * 0.07);
}).join('');

const CARDS = {
  site: { title: 'Field notes on AI, identity, and cloud security', art: contours },
  newsroom: { title: 'Newsroom', text: 'Cloud and identity security news, linked to the original reporting', art: globe },
  toolbox: { title: 'Toolbox', text: 'Free tools for identity and cloud security work', art: grid },
};

const page = ({ title, text, art }) => `<!doctype html><style>
@font-face { font-family:Geist; font-weight:400 600; src:url(${font}); }
* { box-sizing:border-box; margin:0; }
body { width:1200px; height:630px; padding:64px 72px; display:grid; grid-template-columns:600px 1fr; background:#131210; color:#f5f5f5; font-family:Geist; }
div { display:flex; flex-direction:column; justify-content:space-between; align-items:flex-start; }
img { height:92px; }
h1 { font-weight:400; font-size:${text ? 104 : 68}px; line-height:1.1; letter-spacing:-.035em; }
p { margin-top:20px; max-width:540px; font-size:32px; line-height:1.4; color:#d0d0d4; }
svg { align-self:center; justify-self:end; width:430px; height:430px; }
</style><div><img src="${logo}" alt=""><section><h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</section></div><svg viewBox="0 0 500 500" fill="none" stroke="#f5f5f5" stroke-width="2">${art}</svg>`;

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
try {
  const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const [name, card] of Object.entries(CARDS)) {
    await tab.setContent(page(card));
    await tab.evaluate(() => document.fonts.ready);
    await tab.screenshot({ path: join(OUT, `${name}.png`) });
    console.log(`assets/share/${name}.png`);
  }
} finally {
  await browser.close();
}
