// E2E: play every problem through the real UI with the correct answers and expect a 100% scorecard.
// Covers: options, free-text predict, clicking the bug line in Monaco, trace reordering,
// editing code in Monaco + Run tests + Submit, stage navigation, scorecard.
// Requires the dev server (npm run dev). Usage: node scripts/e2e/playthrough.mjs [idFilter]
import { launch, BASE } from './browser.mjs';

const filter = process.argv[2] ?? '';
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`[${page.url()}] ${e.message}`));

await page.goto(BASE + '/');
const problems = await page.evaluate(async (filter) => {
  const PROBLEMS = await (await import('/src/content/index.ts')).loadAllProblems();
  return PROBLEMS.filter((p) => !filter || p.id.includes(filter));
}, filter);

const failures = [];
let stagesDone = 0;
const t0 = Date.now();

for (const p of problems) {
  try {
    // fresh local state per problem, all levels unlocked (recover if a previous failure left an error page)
    if (!page.url().startsWith(BASE)) await page.goto(BASE + '/');
    await page.evaluate(() => localStorage.setItem('cc-arena-v1', JSON.stringify({ state: { settings: { unlockAll: true, theme: 'dark' } }, version: 0 })));
    await page.goto(`${BASE}/p/${p.id}`);
    await page.waitForSelector('h2', { timeout: 15000 });
    const steps = await page.locator('header button[title]').count();
    if (steps !== p.stages.length) throw new Error(`stepper shows ${steps} stages, expected ${p.stages.length}`);

    for (const [i, s] of p.stages.entries()) {
      await page.waitForFunction((t) => [...document.querySelectorAll('h2')].some((h) => h.textContent === t), s.title, { timeout: 15000 });
      const submit = page.getByRole('button', { name: s.kind === 'code' ? 'Submit solution' : 'Submit', exact: true });

      if (s.kind === 'predict') {
        if (s.options) await page.locator(`[data-opt="${s.options.indexOf(s.answer)}"]`).click();
        else await page.locator('textarea[placeholder^="Type what"]').fill(s.answer);
        await submit.click();
      } else if (s.kind === 'mcq') {
        for (const c of s.correct) await page.locator(`[data-opt="${c}"]`).click();
        await submit.click();
      } else if (s.kind === 'review-ai') {
        await page.locator(`[data-opt="${s.correct}"]`).click();
        await submit.click();
      } else if (s.kind === 'trace') {
        for (let target = 0; target < s.items.length; target++) {
          const order = await page.locator('[data-trace]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-trace'))));
          const at = order.indexOf(target);
          for (let k = at; k > target; k--) await page.locator(`[data-trace="${target}"] button[aria-label="Move up"]`).click();
        }
        await submit.click();
      } else if (s.kind === 'find-bug') {
        await page.waitForFunction((f) => window.__ccEditor?.getModel()?.uri.path.endsWith('/' + f), s.file, { timeout: 15000 });
        await page.evaluate((line) => window.__ccEditor.revealLineInCenter(line, 1 /* Immediate */), s.lines[0]);
        await page.waitForTimeout(250);
        const pos = await page.evaluate((line) => {
          const ed = window.__ccEditor;
          const v = ed.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
          const r = ed.getDomNode().getBoundingClientRect();
          return { x: r.left + v.left + 60, y: r.top + v.top + v.height / 2 };
        }, s.lines[0]);
        await page.mouse.click(pos.x, pos.y);
        await page.waitForSelector(`text=/Selected .*:${s.lines[0]}$/`, { timeout: 5000 });
        await page.locator(`[data-opt="${s.correct}"]`).click();
        await submit.click();
      } else if (s.kind === 'code') {
        for (const [path, content] of Object.entries(s.solution)) {
          await page.locator(`[data-path="${path}"]`).click();
          await page.waitForFunction((f) => window.__ccEditor?.getModel()?.uri.path.endsWith('/' + f), path, { timeout: 15000 });
          await page.evaluate((c) => window.__ccEditor.setValue(c), content);
        }
        await page.getByRole('button', { name: 'Run tests' }).click();
        await page.waitForFunction(() => !document.body.innerText.includes('running…'), null, { timeout: 120000 });
        await page.waitForSelector('text=/\\d+\\/\\d+ passed|error/', { timeout: 120000 });
        await submit.click();
      }

      const next = page.getByRole('button', { name: /Next stage|See scorecard/ });
      await next.waitFor({ timeout: 120000 });
      const verdict = await page.locator('text=/^(Correct|Stage closed|Answer revealed)$/').first().textContent();
      if (verdict !== 'Correct') throw new Error(`stage ${s.id} (${s.kind}) not accepted: ${verdict}`);
      stagesDone++;
      await next.click();
      if (i === p.stages.length - 1) {
        await page.waitForSelector('text=Rubric', { timeout: 15000 });
        const score = await page.locator('text=/^\\d+%$/').first().textContent();
        if (score !== '100%') throw new Error(`scorecard shows ${score}`);
      }
    }
    process.stdout.write('.');
  } catch (e) {
    process.stdout.write('x');
    failures.push(`${p.id}: ${String(e.message).split('\n')[0].slice(0, 300)}`);
  }
}

await browser.close();
console.log('\n');
for (const f of failures) console.log('✗', f);
if (errors.length) console.log('Page errors:\n ' + [...new Set(errors)].slice(0, 15).join('\n '));
console.log(`\n${problems.length} problems, ${stagesDone} stages played through the UI in ${Math.round((Date.now() - t0) / 1000)}s: ${problems.length - failures.length} ok, ${failures.length} failing, ${errors.length} page errors`);
process.exit(failures.length || errors.length ? 1 : 0);
