// Builds e2e/REPORT.md from .results/{api,ui-mock,ui-real}.json + SCREENS.md/SCENARIOS.md + .run/status.json.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => { try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); } catch { return null; } };
const clean = (s = '') => String(s).replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim().slice(0, 400);
const icon = { passed: 'PASS', failed: 'FAIL', skipped: 'SKIP', pending: 'SKIP', todo: 'SKIP', timedOut: 'FAIL', interrupted: 'FAIL', notrun: 'NOT RUN' };

// ---- screens ----
const screensMd = fs.readFileSync(path.join(root, 'SCREENS.md'), 'utf8');
const screenRows = [...screensMd.matchAll(/^\| ([MWAP]\d+[a-z]?) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => ({ id: m[1], name: m[2].trim(), route: m[3].trim() }));
const scenMd = fs.readFileSync(path.join(root, 'SCENARIOS.md'), 'utf8');
const scenRows = [...scenMd.matchAll(/^\| (S\d+[a-z]?) \| ([^|]+) \|/gm)].map((m) => ({ id: m[1], name: m[2].trim() }));

function uiResults(file) {
  const j = read(file);
  const out = new Map();
  if (!j) return out;
  const walk = (suite) => {
    for (const sp of suite.specs ?? []) {
      for (const t of sp.tests ?? []) {
        const r = t.results?.[t.results.length - 1];
        const id = (sp.title.match(/^([MWAP]\d+[a-z]?|F-[A-Z]+\d+)\b/) ?? [])[1];
        if (!id) continue;
        const status = t.status === 'skipped' ? 'skipped' : r?.status ?? 'notrun';
        const err = (r?.errors ?? []).map((e) => clean(e.message)).filter(Boolean);
        const prev = out.get(id) ?? { id, title: sp.title, project: t.projectName, statuses: [], errors: [] };
        prev.statuses.push(status === 'expected' ? 'passed' : status);
        prev.errors.push(...err);
        out.set(id, prev);
      }
    }
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of j.suites ?? []) walk(s);
  return out;
}
const agg = (sts) => (!sts?.length ? 'notrun' : sts.some((s) => s === 'failed' || s === 'timedOut') ? 'failed' : sts.every((s) => s === 'skipped') ? 'skipped' : 'passed');

// ---- api ----
function apiResults(file) {
const api = read(file);
const scen = new Map();
const apiFileErrors = [];
if (api) {
  for (const f of api.testResults ?? []) {
    if (f.status === 'failed' && !(f.assertionResults ?? []).length) apiFileErrors.push(`${path.basename(f.name)}: ${clean(f.message)}`);
    for (const a of f.assertionResults ?? []) {
      const title = a.title ?? a.fullName;
      const ids = [];
      const range = title.match(/^S(\d+)[–-]S(\d+)/);
      if (range) for (let i = +range[1]; i <= +range[2]; i++) ids.push(`S${i}`);
      else { const m = title.match(/^(S\d+)[a-z]?\b/); if (m) ids.push(m[1]); }
      for (const id of ids) {
        const prev = scen.get(id) ?? { statuses: [], errors: [], tests: 0 };
        prev.tests++;
        prev.statuses.push(a.status);
        if (a.status === 'failed') prev.errors.push(`${clean(title)} → ${clean((a.failureMessages ?? [])[0])}`);
        scen.set(id, prev);
      }
    }
  }
}
return { api, scen, apiFileErrors };
}
const runs = [1, 2, 3].filter((n) => fs.existsSync(path.join(root, `.results/run${n}`)));
const apiRuns = runs.map((n) => apiResults(`.results/run${n}/api.json`));
const uiRuns = runs.map((n) => uiResults(`.results/run${n}/ui-real.json`));
const { api, scen, apiFileErrors } = apiRuns.length ? apiRuns[apiRuns.length - 1] : apiResults('.results/api.json');

const mock = uiResults('.results/ui-mock.json');
const real = uiRuns.length ? uiRuns[uiRuns.length - 1] : uiResults('.results/ui-real.json');
const perRun = (maps, id) => maps.map((m) => icon[agg(m.get(id)?.statuses)]).join(' / ');
const status = read('.run/status.json') ?? {};

const count = (rows, get) => rows.reduce((c, r) => { const s = get(r); c[s] = (c[s] ?? 0) + 1; return c; }, {});
const fmt = (c) => ['passed', 'failed', 'skipped', 'notrun'].map((k) => `${k} ${c[k] ?? 0}`).join(' · ');

let md = `# Urban Health Next — E2E report\n\nGenerated ${new Date().toISOString()} by \`e2e/run-all.sh\`.\n\n`;
const triage = read('triage.json');
if (triage) { md += `## Triage (real API run)\n\n`; for (const sec of triage.sections) md += `### ${sec.title}\n\n${sec.items.map((i) => `- ${i}`).join('\n')}\n\n`; }
md += `## Environment\n\n| Component | Status |\n|---|---|\n`;
for (const [k, v] of Object.entries(status)) md += `| ${k} | ${clean(v)} |\n`;
md += `\n## Summary\n\n`;
md += `- Screens defined: **${screenRows.length}** (SCREENS.md) · UI specs: mock ${mock.size}, real ${real.size}\n`;
md += `- Screens (mock mode): ${fmt(count(screenRows, (r) => agg(mock.get(r.id)?.statuses)))}\n`;
md += `- Screens (real API): ${fmt(count(screenRows, (r) => agg(real.get(r.id)?.statuses)))}\n`;
md += `- Scenarios defined: **${scenRows.length}** (SCENARIOS.md) · API tests run: ${api?.numTotalTests ?? 0} (passed ${api?.numPassedTests ?? 0}, failed ${api?.numFailedTests ?? 0}, skipped ${(api?.numPendingTests ?? 0) + (api?.numTodoTests ?? 0)})\n`;
md += `- Scenarios: ${fmt(count(scenRows, (r) => agg(scen.get(r.id)?.statuses)))}\n`;
apiRuns.forEach((r, i) => { md += `- Pass ${i + 1} — API tests: ${r.api?.numPassedTests ?? 0} passed, ${r.api?.numFailedTests ?? 0} failed, ${(r.api?.numPendingTests ?? 0) + (r.api?.numTodoTests ?? 0)} skipped of ${r.api?.numTotalTests ?? 0}\n`; });
uiRuns.forEach((m, i) => { const all = [...m.values()]; const c = (st) => all.filter((x) => agg(x.statuses) === st).length; md += `- Pass ${i + 1} — real-API UI (screens + journeys): ${c('passed')} passed, ${c('failed')} failed\n`; });
if (runs.length > 1) {
  const flakyS = scenRows.filter((r) => new Set(apiRuns.map((x) => agg(x.scen.get(r.id)?.statuses))).size > 1).map((r) => r.id);
  const ids = new Set(uiRuns.flatMap((m) => [...m.keys()]));
  const flakyU = [...ids].filter((id) => new Set(uiRuns.map((m) => agg(m.get(id)?.statuses))).size > 1);
  md += `- Flaky (differ between passes): scenarios ${flakyS.join(', ') || 'none'}; UI ${flakyU.join(', ') || 'none'}\n`;
}
if (apiFileErrors.length) md += `\n**API suite errors:**\n${apiFileErrors.map((e) => `- ${e}`).join('\n')}\n`;

const diff = read('.results/contract-diff.json');
const findings = read('findings.json');
md += `\n## Static cross-lane checks\n\n`;
if (diff) {
  md += `API registers ${diff.apiRoutes} routes. Client calls with **no matching API route** (\`scripts/contract-diff.mjs\`):\n\n| App | Call | File |\n|---|---|---|\n`;
  for (const [app, r] of Object.entries(diff.apps)) for (const m of r.missing) md += `| ${app} | \`${m.key}\` | ${m.file} |\n`;
}
if (findings) {
  md += `\nRequest-shape and other findings (\`e2e/findings.json\`):\n\n| App | Sev | Where | What |\n|---|---|---|---|\n`;
  for (const f of findings.items) md += `| ${f.app} | ${f.sev} | ${clean(f.where)} | ${clean(f.what)} |\n`;
}
md += `\n## Screens\n\nScreenshots: \`e2e/screenshots/<app>/<ID>.png\` (mock) and \`e2e/screenshots/real/<app>/<ID>.png\`.\n\n| ID | Screen | Route | Mock | Real API (pass 1 / 2) | First failure |\n|---|---|---|---|---|---|\n`;
for (const r of screenRows) {
  const m = mock.get(r.id); const x = real.get(r.id);
  const err = (x?.errors?.[0] ?? m?.errors?.[0] ?? '');
  md += `| ${r.id} | ${clean(r.name)} | ${clean(r.route)} | ${icon[agg(m?.statuses)]} | ${uiRuns.length ? perRun(uiRuns, r.id) : icon[agg(x?.statuses)]} | ${err} |\n`;
}
const flowIds = [...new Set([...mock.keys(), ...real.keys()].filter((k) => k.startsWith('F-')))].sort();
md += `\n## Cross-screen journeys (ui/flows)\n\n| Journey | Mock | Real API | First failure |\n|---|---|---|---|\n`;
for (const id of flowIds) {
  const m = mock.get(id); const x = real.get(id);
  md += `| ${clean((m ?? x).title)} | ${icon[agg(m?.statuses)]} | ${uiRuns.length ? perRun(uiRuns, id) : icon[agg(x?.statuses)]} | ${x?.errors?.[0] ?? m?.errors?.[0] ?? ''} |\n`;
}
md += `\n## Scenarios\n\n| ID | Scenario | Result (pass 1 / 2) | Tests | First failure |\n|---|---|---|---|---|\n`;
for (const r of scenRows) {
  const s = scen.get(r.id);
  const res = apiRuns.length ? apiRuns.map((x) => icon[agg(x.scen.get(r.id)?.statuses)]).join(' / ') : icon[agg(s?.statuses)];
  md += `| ${r.id} | ${clean(r.name)} | ${res} | ${s?.tests ?? 0} | ${s?.errors?.[0] ?? ''} |\n`;
}
const failures = [...scen.entries()].flatMap(([id, s]) => s.errors.map((e) => `- **${id}** ${e}`));
if (failures.length) md += `\n## All scenario failures\n\n${failures.join('\n')}\n`;
fs.writeFileSync(path.join(root, 'REPORT.md'), md);
console.log(`REPORT.md written: ${screenRows.length} screens, ${scenRows.length} scenarios`);
