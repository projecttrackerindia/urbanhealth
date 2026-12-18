#!/usr/bin/env node
// Crawls the built site in dist/ and fails on broken internal links, missing #fragments, missing assets and
// basic SEO/a11y gaps (title, meta description, canonical, one <h1>, img alt, lang). Also checks that the refund
// rules from contract §6 appear on the refund page. Usage: node scripts/check-links.mjs [distDir]
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, relative, extname, dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
if (!existsSync(root)) {
  console.error(`No build output at ${root}. Run "npm run build" (astro build) first.`);
  process.exit(1);
}

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const files = await walk(root);
const htmlFiles = files.filter((f) => f.endsWith('.html'));
const idsByFile = new Map();
const pageText = new Map();
const problems = [];
let linkCount = 0;

const attrRe = /\s(href|src|srcset|content)=("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const idRe = /\sid=("([^"]*)"|'([^']*)'|([^\s>]+))/gi;

for (const f of htmlFiles) {
  const html = await readFile(f, 'utf8');
  pageText.set(f, html);
  const ids = new Set();
  for (const m of html.matchAll(idRe)) ids.add(m[2] ?? m[3] ?? m[4]);
  idsByFile.set(f, ids);
}

function targetFile(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  const abs = join(root, p);
  if (p.endsWith('/')) return join(abs, 'index.html');
  if (existsSync(abs) && extname(abs)) return abs;
  if (existsSync(join(abs, 'index.html'))) return join(abs, 'index.html');
  if (existsSync(abs + '.html')) return abs + '.html';
  return abs;
}

for (const f of htmlFiles) {
  const html = pageText.get(f);
  const rel = '/' + relative(root, f);
  const isRedirect = /http-equiv="refresh"/i.test(html);

  for (const m of html.matchAll(attrRe)) {
    const attr = m[1].toLowerCase();
    const raw = (m[3] ?? m[4] ?? m[5] ?? '').trim();
    if (attr === 'content') continue; // meta content: checked below for og:image only
    const values = attr === 'srcset' ? raw.split(',').map((s) => s.trim().split(/\s+/)[0]) : [raw];
    for (const v of values) {
      if (!v || /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(v)) continue;
      linkCount++;
      const [pathPart, frag] = v.split('#');
      let file;
      if (pathPart === '') file = f; // same-page #fragment
      else if (pathPart.startsWith('/')) file = targetFile(pathPart);
      else file = targetFile('/' + relative(root, resolve(dirname(f), pathPart)) + (pathPart.endsWith('/') ? '/' : ''));
      if (!existsSync(file) || !(await stat(file)).isFile()) {
        problems.push(`${rel}: broken link ${v}`);
        continue;
      }
      if (frag && file.endsWith('.html')) {
        const ids = idsByFile.get(file);
        if (ids && !ids.has(decodeURIComponent(frag))) problems.push(`${rel}: missing anchor #${frag} in ${v}`);
      }
    }
  }

  if (isRedirect) continue;
  // Page-level SEO and accessibility basics.
  if (!/<html[^>]+lang="/i.test(html)) problems.push(`${rel}: <html> has no lang`);
  if (!/<title>[^<]{5,}<\/title>/i.test(html)) problems.push(`${rel}: missing <title>`);
  if (!/<meta name="description" content="[^"]{30,}"/i.test(html)) problems.push(`${rel}: missing or short meta description`);
  if (!/<link rel="canonical" href="https?:\/\//i.test(html)) problems.push(`${rel}: missing canonical`);
  if (!/<meta property="og:image" content="https?:\/\/[^"]+"/i.test(html)) problems.push(`${rel}: missing og:image`);
  const h1s = html.match(/<h1[\s>]/gi) || [];
  if (h1s.length !== 1) problems.push(`${rel}: expected one <h1>, found ${h1s.length}`);
  for (const img of html.match(/<img\b[^>]*>/gi) || []) if (!/\salt=/i.test(img)) problems.push(`${rel}: <img> without alt`);
  for (const ld of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
    try { JSON.parse(ld[1]); } catch { problems.push(`${rel}: invalid JSON-LD`); }
  }
  const dupIds = [...html.matchAll(idRe)].map((m) => m[2] ?? m[3] ?? m[4]).filter((id, i, a) => a.indexOf(id) !== i);
  if (dupIds.length) problems.push(`${rel}: duplicate ids ${[...new Set(dupIds)].join(', ')}`);
}

// Required files.
for (const need of ['index.html', '404.html', 'robots.txt', 'sitemap-index.xml', 'og.png', 'favicon.svg']) {
  if (!existsSync(join(root, need))) problems.push(`missing /${need}`);
}

// Required pages.
const pages = ['doctors', 'lab-tests', 'diet', 'partners', 'about', 'contact', 'help', 'privacy', 'terms', 'refund-policy'];
for (const p of pages) if (!existsSync(join(root, p, 'index.html'))) problems.push(`missing page /${p}/`);

// Refund wording must carry the contract §6 rules.
const refund = pageText.get(join(root, 'refund-policy', 'index.html')) || '';
const text = refund.replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ');
for (const phrase of [
  '4 hours or more before the start time', 'Full refund of the fee',
  'Between 1 and 4 hours before the start time', '50% of the fee',
  'Less than 1 hour before the start time, or a no-show', 'No refund',
  '100% refund, including the ₹19 platform fee',
  'platform fee of ₹19', 'includes 18% GST',
  'within 7 days of a completed visit has no fee and no platform fee',
  'rescheduled for free once, up to 2 hours before',
  'Draft — to be reviewed by your lawyer',
]) if (!text.includes(phrase)) problems.push(`refund-policy: missing "${phrase}"`);
for (const p of ['privacy', 'terms']) {
  const t = pageText.get(join(root, p, 'index.html')) || '';
  if (!t.includes('Draft — to be reviewed by your lawyer')) problems.push(`${p}: missing draft notice`);
}
// Partner signup CTA.
const partners = pageText.get(join(root, 'partners', 'index.html')) || '';
if (!/href="https?:\/\/[^"]+\/hospital\/signup"/.test(partners)) problems.push('partners: no link to PARTNER_APP_URL/hospital/signup');

if (problems.length) {
  console.error(`Link check FAILED: ${problems.length} problem(s) in ${htmlFiles.length} HTML files`);
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log(`Link check passed: ${htmlFiles.length} HTML files, ${linkCount} internal links and anchors, 0 problems.`);
