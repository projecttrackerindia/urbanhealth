// Static check: every (method, path) an app calls must exist in services/api routes.
// Writes .results/contract-diff.json and prints a table. Run: node scripts/contract-diff.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' || e.name === 'mock' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)])) : []);

// API routes
const api = new Set();
for (const f of walk(path.join(root, 'services/api/src')).filter((f) => f.endsWith('.ts'))) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/app\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g)) {
    const method = m[1].toUpperCase();
    const tpl = m[2].match(/\$\{(\w+)\}/);
    // Routes registered in a loop: for (const x of ['a','b']) / for (const [x, y] of [['a','b'], ...]) app.post(`/p/${x}`)
    const before = s.slice(Math.max(0, m.index - 600), m.index);
    const loop = tpl && [...before.matchAll(/for \(const (\[?\s*\w+[^\]]*\]?) of (\[[\s\S]*?\]) as const\)/g)].pop();
    if (tpl && loop) {
      const destructured = loop[1].trim().startsWith('[');
      const vals = destructured ? [...loop[2].matchAll(/\[\s*'([^']+)'/g)].map((x) => x[1]) : [...loop[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
      for (const v of vals) api.add(`${method} ${norm(m[2].replace(tpl[0], v))}`);
    } else api.add(`${method} ${norm(m[2])}`);
  }
}
function norm(p) {
  return p.replace(/\?.*$/, '').replace(/\$\{[^}]+\}/g, ':p').replace(/:[A-Za-z_]+/g, ':p').replace(/\/+$/, '') || '/';
}

const apps = { web: 'apps/web/src/api', admin: 'apps/admin/src/api', mobile: 'apps/mobile/src/api' };
const out = {};
for (const [app, dir] of Object.entries(apps)) {
  const calls = [];
  for (const f of walk(path.join(root, dir)).filter((f) => /\.(ts|tsx)$/.test(f) && !/mock|test/.test(f))) {
    const s = fs.readFileSync(f, 'utf8');
    // http.get('/x'), http.post(`/x/${id}`), api.get(...), client.request('GET', '/x'), request('POST', `/x`)
    for (const m of s.matchAll(/\b(?:http|api|client|c)\.(get|post|put|patch|del|delete|csv)\s*(?:<[^>()]*>)?\(\s*(['"`])(\/[^'"`]*)\2/g)) {
      const method = { del: 'DELETE', delete: 'DELETE', csv: 'GET' }[m[1]] ?? m[1].toUpperCase();
      calls.push({ method, path: m[3], file: path.relative(root, f) });
    }
    for (const m of s.matchAll(/\b(?:request|call)(?:<[^>()]*>)?\(\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*,\s*(['"`])(\/[^'"`]*)\2/g)) calls.push({ method: m[1], path: m[3], file: path.relative(root, f) });
    for (const m of s.matchAll(/method:\s*['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*,\s*path:\s*(['"`])(\/[^'"`]*)\2/g)) calls.push({ method: m[1], path: m[3], file: path.relative(root, f) });
  }
  const seen = new Set();
  const missing = [];
  for (const c of calls) {
    const key = `${c.method} ${norm(c.path)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!api.has(key)) missing.push({ ...c, key });
  }
  out[app] = { calls: seen.size, missing };
}
fs.mkdirSync(path.join(root, 'e2e/.results'), { recursive: true });
fs.writeFileSync(path.join(root, 'e2e/.results/contract-diff.json'), JSON.stringify({ apiRoutes: api.size, apps: out }, null, 1));
console.log(`API routes: ${api.size}`);
for (const [app, r] of Object.entries(out)) {
  console.log(`\n${app}: ${r.calls} distinct calls, ${r.missing.length} with no API route`);
  for (const m of r.missing) console.log(`  ${m.key.padEnd(55)} ${m.file}`);
}
