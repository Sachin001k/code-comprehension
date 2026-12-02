// E2E: run every `code` stage inside the real browser runtime (Web Worker / Pyodide)
// and check hidden tests FAIL on the original code and PASS with the reference solution.
// Requires the dev server (npm run dev). Usage: node scripts/e2e/runtime.mjs [idFilter]
import { launch, BASE } from './browser.mjs';

const filter = process.argv[2] ?? '';
const browser = await launch();
const page = await browser.newPage();
await page.goto(BASE + '/');
page.setDefaultTimeout(0);

const report = await page.evaluate(async (filter) => {
  const PROBLEMS = await (await import('/src/content/index.ts')).loadAllProblems();
  const { runTests } = await import('/src/runner/client.ts');
  const out = [];
  for (const p of PROBLEMS) {
    if (filter && !p.id.includes(filter)) continue;
    for (const s of p.stages) {
      if (s.kind !== 'code') continue;
      const base = Object.fromEntries(p.files.filter((f) => !f.hidden).map((f) => [f.path, f.content]));
      const tests = Object.fromEntries(s.tests.map((t) => [t.path, t.content]));
      const budget = s.timeoutMs ?? 4000;
      const t0 = performance.now();
      const before = await runTests(p.lang, base, tests, budget);
      const after = await runTests(p.lang, { ...base, ...s.solution }, tests, budget);
      const failing = (r) => r.timedOut || !!r.error || !r.results.length || r.results.some((x) => !x.passed);
      const solOk = !failing(after);
      const origCaught = s.task === 'refactor' || failing(before);
      out.push({
        id: `${p.id}/${s.id}`, lang: p.lang, ms: Math.round(performance.now() - t0),
        ok: solOk && origCaught,
        detail: solOk && origCaught ? '' : !solOk
          ? `SOLUTION FAILS: ${after.error ?? ''} ${after.results.filter((x) => !x.passed).map((x) => `${x.name}: ${x.error}`).join(' | ')}`.slice(0, 500)
          : 'original passes all tests',
      });
    }
  }
  return out;
}, filter);

await browser.close();
const bad = report.filter((r) => !r.ok);
const byLang = {};
for (const r of report) byLang[r.lang] = (byLang[r.lang] ?? 0) + 1;
for (const r of bad) console.log(`✗ ${r.id} [${r.lang}] ${r.detail}`);
const slow = report.filter((r) => r.ms > 8000).map((r) => `${r.id} ${r.ms}ms`);
if (slow.length) console.log('slow:', slow.join(', '));
console.log(`\n${report.length} code stages run in-browser ${JSON.stringify(byLang)}: ${report.length - bad.length} ok, ${bad.length} failing`);
process.exit(bad.length ? 1 : 0);
