// E2E against the real Supabase project in .env.local:
// anon access, sign-up trigger, RLS, tamper protection, server-side Elo, replay protection, leaderboard,
// and the full UI loop (sign in through the app, solve a problem, rating lands in the database).
// Creates/reuses one test account (e2e_bot); its credentials are stored in .env.local (git-ignored).
// Usage: node scripts/e2e/supabase.mjs [--no-ui]
import { createClient } from '@supabase/supabase-js';
import { readFileSync, appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { launch, BASE } from './browser.mjs';

const ENV_FILE = '.env.local';
const env = Object.fromEntries(
  readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => /^\s*[A-Z0-9_]+=/.test(l)).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
  }),
);
const URL_ = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_ANON_KEY;
if (!URL_ || !KEY) throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing in .env.local');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ` (${extra})` : ''}`); };

// ---- mirror of src/lib/rating.ts
const expected = (r, p) => 1 / (1 + Math.pow(10, (p - r) / 400));
const updateRating = (r, p, s, n) => Math.max(100, Math.round(r + (n < 10 ? 48 : n < 30 ? 32 : 20) * (s - expected(r, p))));

// ---------------------------------------------------------------- anon
const anon = createClient(URL_, KEY, { auth: { persistSession: false } });
{
  const { count, error } = await anon.from('problems').select('id', { count: 'exact', head: true });
  ok('anon can read problems', !error && count > 0, `${count} rows`);
  const r = await anon.rpc('submit_problem', { p_problem_id: 'x', p_score: 1, p_stages: {}, p_time_sec: 1 });
  ok('anon cannot call submit_problem', !!r.error);
  const lb = await anon.from('leaderboard').select('username').limit(5);
  ok('anon can read leaderboard', !lb.error);
  const pp = await anon.from('problem_progress').select('*').limit(1);
  ok('anon sees no progress rows', !pp.error ? (pp.data ?? []).length === 0 : true);
}

// ---------------------------------------------------------------- test account
let email = env.E2E_EMAIL, password = env.E2E_PASSWORD;
const db = createClient(URL_, KEY, { auth: { persistSession: false } });
if (!email || !password) {
  email = `e2e-bot-${randomBytes(3).toString('hex')}@codecomprehend.test`;
  password = randomBytes(18).toString('base64url');
  const { data, error } = await db.auth.signUp({ email, password });
  ok('sign up test account', !error && !!data.session, error?.message ?? (data.session ? '' : 'no session: email confirmation is on'));
  if (error || !data.session) process.exit(1);
  appendFileSync(ENV_FILE, `\n# e2e test account (scripts/e2e/supabase.mjs)\nE2E_EMAIL=${email}\nE2E_PASSWORD=${password}\n`);
} else {
  const { error } = await db.auth.signInWithPassword({ email, password });
  ok('sign in test account', !error, error?.message);
  if (error) process.exit(1);
}
const { data: { user } } = await db.auth.getUser();

let { data: prof } = await db.from('profiles').select('*').eq('id', user.id).single();
ok('profile auto-created by sign-up trigger', !!prof, prof ? `username=${prof.username}, rating=${prof.rating}` : '');
if (prof.username !== 'e2e_bot') {
  const { error } = await db.from('profiles').update({ username: 'e2e_bot', display_name: 'E2E bot' }).eq('id', user.id);
  ok('can update own username', !error, error?.message);
}

// tamper protection
{
  const before = (await db.from('profiles').select('rating, rated_count').eq('id', user.id).single()).data;
  await db.from('profiles').update({ rating: 3000, rated_count: 999 }).eq('id', user.id);
  const after = (await db.from('profiles').select('rating, rated_count').eq('id', user.id).single()).data;
  ok('cannot set own rating directly', after.rating === before.rating && after.rated_count === before.rated_count, `rating stays ${after.rating}`);
}

// pick a problem the bot has not completed
const { data: probs } = await db.from('problems').select('id, rating, level').order('rating');
const { data: done } = await db.from('problem_progress').select('problem_id, completed').eq('user_id', user.id);
const doneIds = new Set((done ?? []).filter((d) => d.completed).map((d) => d.problem_id));
const fresh = probs.filter((p) => !doneIds.has(p.id));
ok('found unsolved problems for the bot', fresh.length >= 2, `${fresh.length} left`);

// progress upsert like pushStages(), and completion can't be forged
{
  const target = fresh[0];
  const { error } = await db.from('problem_progress').upsert({ user_id: user.id, problem_id: target.id, stages: { s1: { done: true, score: 1 } } }, { onConflict: 'user_id,problem_id' });
  ok('upsert in-progress stages', !error, error?.message);
  await db.from('problem_progress').update({ completed: true, best_score: 1, rating_delta: 999 }).eq('user_id', user.id).eq('problem_id', target.id);
  const { data: row } = await db.from('problem_progress').select('completed, rating_delta').eq('user_id', user.id).eq('problem_id', target.id).single();
  ok('cannot mark a problem completed without submit_problem', row.completed === false && row.rating_delta === null);
}

// server-side Elo
{
  const target = fresh[0];
  prof = (await db.from('profiles').select('*').eq('id', user.id).single()).data;
  const score = 0.75;
  const { data, error } = await db.rpc('submit_problem', { p_problem_id: target.id, p_score: score, p_stages: {}, p_time_sec: 123, p_mode: 'practice' });
  const want = updateRating(prof.rating, target.rating, score, prof.rated_count);
  ok('submit_problem returns the same rating as the client formula', !error && data.rating === want, error?.message ?? `${prof.rating} -> ${data.rating} (expected ${want}) vs problem ${target.rating}`);
  const again = await db.rpc('submit_problem', { p_problem_id: target.id, p_score: 1, p_stages: {}, p_time_sec: 1 });
  ok('replaying a solved problem is not re-rated', !again.error && again.data.alreadyRated === true && again.data.delta === 0);
  const bad = await db.rpc('submit_problem', { p_problem_id: 'does-not-exist', p_score: 1, p_stages: {}, p_time_sec: 1 });
  ok('unknown problem id is rejected', !!bad.error);
  const { data: att } = await db.from('attempts').select('problem_id, rating_before, rating_after').eq('user_id', user.id).eq('problem_id', target.id);
  ok('attempts are logged', (att ?? []).length >= 2, `${att?.length} rows`);
  const { data: me } = await db.from('profiles').select('rating, solved_count, streak, last_active').eq('id', user.id).single();
  ok('profile stats updated (solved, streak, last_active)', me.solved_count >= 1 && me.streak >= 1 && !!me.last_active, JSON.stringify(me));
}

// RLS: other users' progress is invisible
{
  const { data } = await db.from('problem_progress').select('user_id');
  ok('RLS: only own progress rows are visible', (data ?? []).every((r) => r.user_id === user.id));
  const { data: lb } = await anon.from('leaderboard').select('username');
  ok('test account is hidden from the public leaderboard', !(lb ?? []).some((r) => r.username === 'e2e_bot'), (lb ?? []).some((r) => r.username === 'e2e_bot') ? 'run supabase/migrations/0003_hide_test_accounts.sql' : '');
}

// streaks (migration 0004): any practice counts, local day accepted only within ±1 day of UTC
{
  const utc = new Date().toISOString().slice(0, 10);
  const shift = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const first = await db.rpc('record_activity', { p_day: utc });
  if (first.error?.code === 'PGRST202') {
    ok('record_activity exists', false, 'run supabase/migrations/0004_streak_local_day.sql');
  } else {
    const before = (await db.from('profiles').select('streak, last_active').eq('id', user.id).single()).data;
    ok('record_activity records practice', !first.error && first.data.streak >= 1 && !!first.data.last_active, first.error?.message ?? JSON.stringify(first.data));
    const again = await db.rpc('record_activity', { p_day: before.last_active });
    ok('same day twice does not grow the streak', !again.error && again.data.streak === before.streak, JSON.stringify(again.data));
    const future = await db.rpc('record_activity', { p_day: shift(utc, 10) });
    ok('a forged future day is clamped', !future.error && future.data.last_active <= shift(utc, 1), JSON.stringify(future.data));
    const past = await db.rpc('record_activity', { p_day: '2020-01-01' });
    ok('a forged past day changes nothing', !past.error && past.data.streak === future.data.streak && past.data.last_active === future.data.last_active);
    const direct = await db.rpc('cc_bump_streak', { uid: user.id, d: shift(utc, 1) });
    ok('internal streak function is not callable by users', !!direct.error);
    await db.from('profiles').update({ streak: 999 }).eq('id', user.id);
    const { data: me } = await db.from('profiles').select('streak').eq('id', user.id).single();
    ok('cannot set own streak directly', me.streak !== 999, `streak ${me.streak}`);
  }
}

// edge function presence (informational)
{
  const r = await fetch(`${URL_}/functions/v1/ai-assistant`, { method: 'OPTIONS' });
  console.log(`ℹ AI edge function: ${r.status === 404 ? 'not deployed (offline assistant in use)' : `deployed (HTTP ${r.status})`}`);
}

// ---------------------------------------------------------------- UI loop
if (!process.argv.includes('--no-ui')) {
  const target = fresh.find((p, i) => i > 0 && p.level === 1) ?? fresh[1];
  const before = (await db.from('profiles').select('rating').eq('id', user.id).single()).data.rating;
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE + '/login');
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('main').getByRole('button', { name: /^Sign in$/ }).click();
  await page.waitForURL(BASE + '/', { timeout: 15000 });
  ok('UI: sign in through the login page', true);
  await page.waitForFunction((r) => document.body.innerText.includes(String(r)), before, { timeout: 15000 }).catch(() => {});
  ok('UI: header shows the server rating after sign-in', await page.locator(`header >> text=${before}`).count() > 0, `rating ${before}`);

  // Solve target problem by revealing every stage (score 0) - exercises remote submit without needing answers here.
  await page.goto(`${BASE}/p/${target.id}`);
  await page.waitForSelector('h2');
  for (;;) {
    const reveal = page.getByRole('button', { name: /Give up & reveal/ });
    if (await reveal.count()) await reveal.first().click();
    const next = page.getByRole('button', { name: /Next stage|See scorecard/ });
    await next.waitFor({ timeout: 15000 });
    const last = (await next.textContent()).includes('scorecard');
    await next.click();
    if (last) break;
  }
  await page.waitForSelector('text=Rubric');
  await page.waitForTimeout(2500);
  const after = (await db.from('profiles').select('rating, rated_count').eq('id', user.id).single()).data;
  const { data: prow } = await db.from('problem_progress').select('completed, rating_delta').eq('user_id', user.id).eq('problem_id', target.id).single();
  ok('UI: completing a problem is recorded server-side', prow?.completed === true, `problem ${target.id}`);
  ok('UI: server rating changed after a 0% result', after.rating < before, `${before} -> ${after.rating}`);
  const shown = await page.locator('text=/^[+-]?\\d+$/').allTextContents();
  ok('UI: scorecard shows the server rating delta', shown.includes(String(after.rating - before)), `delta ${after.rating - before}`);
  ok('UI: no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
  await browser.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
