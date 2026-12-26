// Writes smaller WebP copies of every image in assets/blog, plus their dimensions.
// Run `npm run images` after adding or replacing a blog image, and commit the result.
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { imageHash } from '../blog-images.js';

const WIDTHS = [320, 640, 960, 1400];
const source = join(dirname(dirname(fileURLToPath(import.meta.url))), 'assets/blog');
const target = join(source, 'sized');
await mkdir(target, { recursive: true });
const manifest = {};
const written = new Set(['manifest.json']);
const names = (await readdir(source, { withFileTypes: true }))
  .filter(file => file.isFile() && /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpe?g|webp)$/.test(file.name)).map(file => file.name).sort();
const bases = names.map(name => name.replace(/\.[a-z]+$/, ''));
const repeated = bases.find((base, index) => bases.indexOf(base) !== index);
if (repeated) throw new Error(`Two blog images are both named ${repeated}. Rename one of them.`);
for (const name of names) {
  const body = await readFile(join(source, name));
  // autoOrient applies a phone photo's rotation before the size is recorded.
  const { data, info } = await sharp(body).autoOrient().raw().toBuffer({ resolveWithObject: true });
  const pixels = () => sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
  const sizes = [];
  for (const width of WIDTHS.filter(width => width <= info.width)) {
    const copy = await pixels().resize({ width }).webp({ quality: 80, effort: 6 }).toBuffer();
    // A copy larger than the original would slow the page down.
    if (copy.length >= body.length) continue;
    const file = `${name.replace(/\.[a-z]+$/, '')}-${width}.webp`;
    await writeFile(join(target, file), copy);
    written.add(file);
    sizes.push(width);
  }
  manifest[name] = { width: info.width, height: info.height, hash: imageHash(body), sizes };
}
await writeFile(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
for (const file of await readdir(target)) if (!written.has(file)) await unlink(join(target, file));
console.log(`Sized ${names.length} blog images into ${written.size - 1} copies.`);
