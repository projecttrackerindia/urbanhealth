// Prints one line per failed UI test: title :: first errors. Usage: node scripts/ui-failures.mjs .results/ui-mock.json
import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync(process.argv[2] ?? '.results/ui-mock.json', 'utf8'));
const out = [];
const walk = (s) => { for (const sp of s.specs ?? []) for (const t of sp.tests ?? []) { const r = t.results.at(-1); if (r && !['passed', 'skipped'].includes(r.status)) out.push(`${sp.title.slice(0, 45)} :: ${(r.errors ?? []).map((e) => (e.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').slice(0, 300)).join(' || ')}`); } for (const c of s.suites ?? []) walk(c); };
for (const s of j.suites) walk(s);
console.log(out.join('\n'));
