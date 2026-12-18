// Regenerates public/og.png and the PNG icons from SVG sources. Run once after changing the art: node scripts/make-images.mjs
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
const here = new URL('.', import.meta.url);
const og = await readFile(new URL('assets/og.svg', here));
await sharp(og).png({ compressionLevel: 9 }).toFile(new URL('../public/og.png', here).pathname);
const icon = await readFile(new URL('../public/favicon.svg', here));
for (const s of [192, 512]) await sharp(icon, { density: 600 }).resize(s, s).png().toFile(new URL(`../public/icon-${s}.png`, here).pathname);
console.log('images written');
