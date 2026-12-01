import type { Problem } from '../types';

const problems: Problem[] = [
  // ───────────────────────────── 10. Rate limiter sliding window boundary (Python) ─────────────────────────────
  {
    id: 'l4-a-py-rate-limiter-window',
    title: 'Locked Out by the Rate Limiter',
    level: 4,
    rating: 2000,
    lang: 'python',
    domain: 'rate-limiter',
    companies: ['stripe', 'google', 'amazon', 'atlassian'],
    tags: ['sliding-window', 'off-by-one', 'half-open-intervals', 'api-gateway', 'two-bugs'],
    summary: 'Free-tier clients that retry on 429 never get let back in, and even polite clients are rejected one millisecond too long.',
    context: `You are on the **API gateway** team. The free plan allows **3 requests per 1000 ms** per API key, enforced by an exact sliding-log limiter (\`ratelimit/sliding_log.py\`). The intended semantics are in \`docs/RATE_LIMITS.md\`.

Two tickets:
- **GW-77**: a customer's SDK retries every 100 ms after a 429. Once it is rate limited it stays limited *forever*, even though it only gets 429s.
- **GW-80**: a well-behaved client that waits exactly \`Retry-After-Ms\` before retrying still gets a 429.`,
    persona: 'outdated-docs',
    files: [
      {
        path: 'docs/RATE_LIMITS.md',
        language: 'markdown',
        content: `# Rate limits

- Each plan has \`limit\` requests per \`window_ms\`, per client key (API key, else IP).
- An **accepted** request at time \`t\` occupies one slot during the half-open interval
  \`[t, t + window_ms)\`. At \`t + window_ms\` the slot is free again.
- **Rejected requests do not occupy a slot.** Retrying too fast must never extend a lockout.
- A 429 carries \`Retry-After-Ms\`: the exact number of ms until a slot frees up. A client that
  waits exactly that long is accepted.
- Plans with no rule (\`internal\`) are unlimited. Unknown plans are treated as \`free\`.
`,
      },
      {
        path: 'ratelimit/__init__.py',
        content: ``,
      },
      {
        path: 'ratelimit/clock.py',
        content: `class FakeClock:
    """Milliseconds. Production uses a monotonic clock with the same interface."""

    def __init__(self, now_ms=0):
        self.now_ms = now_ms

    def now(self):
        return self.now_ms

    def set(self, ms):
        self.now_ms = ms
`,
      },
      {
        path: 'ratelimit/config.py',
        content: `from dataclasses import dataclass


@dataclass(frozen=True)
class Rule:
    limit: int
    window_ms: int


PLANS = {
    "free": Rule(limit=3, window_ms=1000),
    "pro": Rule(limit=50, window_ms=1000),
    "internal": None,  # unlimited
}
`,
      },
      {
        path: 'ratelimit/decision.py',
        content: `from dataclasses import dataclass


@dataclass(frozen=True)
class Decision:
    allowed: bool
    remaining: int
    retry_after_ms: int = 0
`,
      },
      {
        path: 'ratelimit/sliding_log.py',
        content: `from collections import deque

from ratelimit.decision import Decision


class SlidingLogLimiter:
    """Exact sliding-window limiter: keeps the timestamps of accepted requests."""

    def __init__(self, rule):
        self.rule = rule
        self._logs = {}

    def allow(self, key, now):
        log = self._logs.setdefault(key, deque())
        window_start = now - self.rule.window_ms
        while log and log[0] < window_start:
            log.popleft()
        log.append(now)
        if len(log) <= self.rule.limit:
            return Decision(True, self.rule.limit - len(log))
        retry = log[0] + self.rule.window_ms - now
        return Decision(False, 0, retry)

    def log_size(self, key):
        return len(self._logs.get(key, ()))
`,
      },
      {
        path: 'ratelimit/keys.py',
        content: `def client_key(request):
    """API key if present, otherwise the client IP."""
    api_key = (request.get("api_key") or "").strip()
    if api_key:
        return "key:" + api_key
    return "ip:" + request.get("ip", "unknown")
`,
      },
      {
        path: 'ratelimit/middleware.py',
        content: `from ratelimit.config import PLANS
from ratelimit.keys import client_key
from ratelimit.sliding_log import SlidingLogLimiter


class RateLimitMiddleware:
    def __init__(self, clock, plans=PLANS, limiter_cls=SlidingLogLimiter):
        self.clock = clock
        self.unlimited = {name for name, rule in plans.items() if rule is None}
        self.limiters = {name: limiter_cls(rule) for name, rule in plans.items() if rule is not None}

    def handle(self, request, next_handler):
        plan = request.get("plan", "free")
        if plan in self.unlimited:
            return next_handler(request)
        limiter = self.limiters.get(plan, self.limiters["free"])
        d = limiter.allow(client_key(request), self.clock.now())
        if not d.allowed:
            return {"status": 429, "headers": {"Retry-After-Ms": str(d.retry_after_ms)}}
        resp = next_handler(request)
        resp.setdefault("headers", {})["X-RateLimit-Remaining"] = str(d.remaining)
        return resp
`,
      },
      {
        path: 'main.py',
        content: `from ratelimit.clock import FakeClock
from ratelimit.middleware import RateLimitMiddleware

clock = FakeClock()
mw = RateLimitMiddleware(clock)


def ok(request):
    return {"status": 200}


for t in [0, 100, 200, 300, 999, 1000, 1100, 1500, 2100]:
    clock.set(t)
    r = mw.handle({"api_key": "k1", "plan": "free"}, ok)
    print(t, r["status"], r["headers"].get("Retry-After-Ms", "-"))
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Replay the customer\'s traffic',
        prompt: 'The free plan allows 3 requests per 1000 ms. What does `main.py` print?',
        entry: 'main.py',
        answer: '0 200 -\n100 200 -\n200 200 -\n300 429 700\n999 429 1\n1000 429 0\n1100 429 0\n1500 429 499\n2100 200 -',
        options: ['0 200 -\n100 200 -\n200 200 -\n300 429 700\n999 429 1\n1000 429 0\n1100 429 0\n1500 429 499\n2100 200 -', '0 200 -\n100 200 -\n200 200 -\n300 429 700\n999 429 1\n1000 200 -\n1100 200 -\n1500 200 -\n2100 200 -', '0 200 -\n100 200 -\n200 200 -\n300 429 700\n999 429 1\n1000 429 100\n1100 429 100\n1500 429 499\n2100 200 -', '0 200 -\n100 200 -\n200 200 -\n300 429 700\n999 429 1\n1000 429 0\n1100 200 -\n1500 200 -\n2100 200 -'],
        hints: [
          'Look at **when** `log.append(now)` runs compared with the limit check.',
          'At t=1000, is the entry from t=0 evicted? Compare `log[0] < window_start` with 0 and 1000 - 1000.',
        ],
        explanation: `Both bugs show up here:

- **t=300**: the 4th request is rejected, but \`log.append(now)\` already ran, so the rejection **occupies a slot**. Same at 999, 1000, 1100 and 1500.
- **t=1000**: the slot from t=0 should be free (half-open window), but \`0 < 0\` is false, so it is not evicted. Worse, the response says \`Retry-After-Ms: 0\`: "retry now", while it is rejecting you now.
- **t=1100**: t=0 is finally evicted, but the logged rejections (300, 999, 1000, 1100) keep the count above 3. Retry-After is 0 again.
- **t=1500**: 999, 1000 and 1100 are rejections still sitting in the log, so the client is rejected with 499 ms to wait.
- **t=2100**: the client gets in only because it happened to pause for 600 ms. A client retrying every 100 ms would never get in (GW-77).

A correct limiter accepts 1000, 1100, 1500 and 2100.`,
        timeLimitSec: 540,
        focusFile: 'ratelimit/sliding_log.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'The off-by-one behind GW-80',
        prompt: 'A client waits exactly `Retry-After-Ms` and is still rejected. Click the line responsible and choose the root cause.',
        file: 'ratelimit/sliding_log.py',
        lines: [16],
        options: [
          '`<` keeps an entry that is exactly `window_ms` old, but by the half-open `[t, t + window)` rule its slot is already free. Eviction must use `<=`',
          '`window_start` should be `now + window_ms`',
          '`popleft` removes the newest entry instead of the oldest',
          '`retry` should be computed from `log[-1]`',
        ],
        correct: 0,
        hints: ['With an accepted request at t=0, which interval does its slot occupy? Is 1000 in it?'],
        explanation:
          'A slot used at `t` is busy during `[t, t + window)`, so at `now` the live entries are those with `t > now - window`. An entry with `t == now - window` has expired and must be evicted: `while log and log[0] <= window_start`. With `<`, the limiter is one millisecond stricter than documented, and `Retry-After-Ms` (computed as `log[0] + window - now`) sends clients to exactly the millisecond at which they are still rejected. When the formula and the eviction rule disagree on the boundary, the advertised retry time is a lie.',
        timeLimitSec: 300,
        focusFile: 'ratelimit/sliding_log.py',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Fix the limiter',
        prompt: `There are **two bugs** in \`ratelimit/sliding_log.py\`. Make the limiter match \`docs/RATE_LIMITS.md\` exactly:

- half-open windows (a slot frees at exactly \`t + window_ms\`)
- rejected requests never occupy a slot
- \`Retry-After-Ms\` is exact: waiting that long gets you in, one ms less does not
- memory per key stays bounded by the limit, even for a client that hammers`,
        editable: ['ratelimit/sliding_log.py'],
        tests: [
          {
            path: 'tests/test_limiter_hidden.py',
            content: `from ratelimit.clock import FakeClock
from ratelimit.config import Rule
from ratelimit.middleware import RateLimitMiddleware
from ratelimit.sliding_log import SlidingLogLimiter


def test_slot_frees_exactly_at_window_end():
    lim = SlidingLogLimiter(Rule(3, 1000))
    assert [lim.allow("k", 0).allowed for _ in range(3)] == [True, True, True]
    assert lim.allow("k", 999).allowed is False
    assert lim.allow("k", 1000).allowed is True


def test_rejections_do_not_extend_lockout():
    lim = SlidingLogLimiter(Rule(3, 1000))
    accepted = [t for t in range(0, 2001, 10) if lim.allow("k", t).allowed]
    assert accepted == [0, 10, 20, 1000, 1010, 1020, 2000]
    assert lim.log_size("k") <= 3


def test_retry_after_is_exact():
    lim = SlidingLogLimiter(Rule(3, 1000))
    for t in (0, 100, 200):
        assert lim.allow("k", t).allowed
    d = lim.allow("k", 300)
    assert (d.allowed, d.retry_after_ms) == (False, 700)
    assert lim.allow("k", 999).retry_after_ms == 1
    assert lim.allow("k", 1000).allowed is True
    d = lim.allow("k", 1050)
    assert (d.allowed, d.retry_after_ms) == (False, 50)
    assert lim.allow("k", 1100).allowed is True


def test_remaining_counts_down():
    lim = SlidingLogLimiter(Rule(3, 1000))
    assert [lim.allow("k", t).remaining for t in (0, 1, 2)] == [2, 1, 0]
    assert lim.allow("k", 1000).remaining == 0
    assert lim.allow("k", 1001).remaining == 0
    assert lim.allow("k", 1001).allowed is False


def test_keys_and_plans_isolated():
    clock = FakeClock()
    mw = RateLimitMiddleware(clock)
    ok = lambda req: {"status": 200}
    for _ in range(3):
        assert mw.handle({"api_key": "a"}, ok)["status"] == 200
    assert mw.handle({"api_key": "a"}, ok)["status"] == 429
    assert mw.handle({"api_key": "b"}, ok)["status"] == 200
    assert mw.handle({"ip": "1.2.3.4"}, ok)["status"] == 200
    for _ in range(10):
        assert mw.handle({"api_key": "c", "plan": "internal"}, ok)["status"] == 200
    for _ in range(3):
        assert mw.handle({"api_key": "d", "plan": "mystery"}, ok)["status"] == 200
    assert mw.handle({"api_key": "d", "plan": "mystery"}, ok)["status"] == 429


def test_hammering_client_gets_back_in():
    clock = FakeClock()
    mw = RateLimitMiddleware(clock)
    ok = lambda req: {"status": 200}
    statuses = []
    for t in range(0, 3000, 100):
        clock.set(t)
        statuses.append(mw.handle({"api_key": "sdk"}, ok)["status"])
    assert statuses.count(200) == 9
`,
          },
        ],
        solution: {
          'ratelimit/sliding_log.py': `from collections import deque

from ratelimit.decision import Decision


class SlidingLogLimiter:
    """Exact sliding-window limiter: keeps the timestamps of accepted requests."""

    def __init__(self, rule):
        self.rule = rule
        self._logs = {}

    def allow(self, key, now):
        log = self._logs.setdefault(key, deque())
        window_start = now - self.rule.window_ms
        # a slot taken at t is busy during [t, t + window): expired once t <= now - window
        while log and log[0] <= window_start:
            log.popleft()
        if len(log) < self.rule.limit:
            log.append(now)
            return Decision(True, self.rule.limit - len(log))
        retry = log[0] + self.rule.window_ms - now
        return Decision(False, 0, retry)

    def log_size(self, key):
        return len(self._logs.get(key, ()))
`,
        },
        hints: [
          'Bug 1 is the eviction comparison (see the previous stage).',
          'Bug 2: only append the timestamp **after** you have decided to accept the request.',
          'Once rejections are no longer logged, `log[0]` in the retry formula is the oldest *accepted* request, which is exactly the slot that frees next.',
        ],
        explanation: `Two lines change:

1. \`log[0] <= window_start\`: half-open windows, so an entry exactly \`window_ms\` old is gone.
2. Check \`len(log) < limit\` **before** appending, and append only when accepted.

Why bug 2 locks hammering clients out forever: each rejected attempt was logged, so with retries every 100 ms there are always more than 3 entries in the last 1000 ms. The client's own 429s keep it locked out. It also lets one abusive client grow the deque without bound (a memory DoS on the gateway). After the fix the deque never holds more than \`limit\` entries, and \`Retry-After-Ms = log[0] + window - now\` is exactly when the oldest accepted slot frees up. Test with "wait exactly Retry-After" and "one millisecond less": that pair catches nearly every boundary bug in rate limiters.`,
        timeLimitSec: 900,
        focusFile: 'ratelimit/sliding_log.py',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: '"Just use a fixed window"',
        prompt: 'In the PR thread, the assistant suggests replacing the sliding log with something "simpler and O(1) memory". Review it against the docs.',
        persona: 'outdated-docs',
        request: 'The sliding log is buggy and uses a deque per key. Can we simplify?',
        aiReply: `Yes, the standard approach (as in the classic rate-limiting tutorials) is a fixed-window counter:

\`\`\`python
class FixedWindowLimiter:
    def __init__(self, rule):
        self.rule = rule
        self._counts = {}

    def allow(self, key, now):
        bucket = now // self.rule.window_ms
        n = self._counts.get((key, bucket), 0)
        if n >= self.rule.limit:
            retry = (bucket + 1) * self.rule.window_ms - now
            return Decision(False, 0, retry)
        self._counts[(key, bucket)] = n + 1
        return Decision(True, self.rule.limit - n - 1)
\`\`\`

O(1) time and memory per key, rejected requests aren't counted, and Retry-After is exact. Drop-in replacement via \`limiter_cls=\`.`,
        options: [
          'Accept: it fixes both bugs and is simpler',
          'Reject: a client can send `limit` requests at 999 ms and `limit` more at 1000 ms (6 in 2 ms), which breaks the "3 per any 1000 ms" guarantee. Also, old `(key, bucket)` entries are never deleted, so memory is not O(1)',
          'Reject: `now // window_ms` raises for float timestamps',
          'Reject: `retry` can be negative',
        ],
        correct: 1,
        hints: ['Send 3 requests at t=999 and 3 at t=1000. How many land in the 1000 ms window [999, 1999)?'],
        explanation:
          'Fixed windows are fine when the product requirement is "per calendar second", but the docs promise a **sliding** guarantee: no more than `limit` requests in any `window_ms` span. Fixed windows allow bursts of up to 2 x limit around each boundary. The "O(1) memory" claim is also wrong: `_counts` keeps a key per (client, bucket) forever unless old buckets are cleared. If memory matters, the honest middle ground is the *sliding window counter* (a weighted average of the previous and current bucket), which is approximate and must be documented as such. "As in the classic tutorials" is a hint that the suggestion fits a generic spec, not this one.',
        timeLimitSec: 300,
        focusFile: 'docs/RATE_LIMITS.md',
      },
    ],
  },
  // ───────────────────────────── 11. Config merge deep vs shallow (JS) ─────────────────────────────
  {
    id: 'l4-a-js-config-merge',
    title: 'Who Changed the Connection Pool?',
    level: 4,
    rating: 1950,
    lang: 'javascript',
    domain: 'config',
    companies: ['atlassian', 'canva', 'microsoft', 'uber'],
    tags: ['deep-merge', 'aliasing', 'mutation', 'prototype-pollution', 'two-bugs'],
    summary: 'Production lost its pool minimum, and one tenant\'s regions show up in another tenant\'s config.',
    context: `You are on the **platform** team that owns the layered config loader: \`defaults -> env overlay -> tenant overrides -> CLI flags\`.

Two incidents this week:
- **CFG-12**: after a deploy, production DB pools started with **0** idle connections and the write timeout went back to the driver default. Nobody touched those settings.
- **CFG-15**: tenant *Globex* was served from the **us** region, which only tenant *Acme* has paid for. It happens only when both tenants' configs are loaded in the same process.

Tenant overrides come from customer-editable JSON, so treat them as untrusted.`,
    persona: 'helpful-senior',
    files: [
      {
        path: 'config/defaults.js',
        content: `export const DEFAULTS = {
  server: { host: '0.0.0.0', port: 8080, timeouts: { readMs: 5000, writeMs: 5000 } },
  db: { host: 'localhost', port: 5432, pool: { min: 2, max: 10 } },
  features: { beta: false, regions: ['eu'] },
  log: { level: 'info' },
};
`,
      },
      {
        path: 'config/env/production.js',
        content: `export default {
  server: { timeouts: { readMs: 15000 } },
  db: { host: 'prod-db.internal', pool: { max: 50 } },
  log: { level: 'warn' },
};
`,
      },
      {
        path: 'config/env/staging.js',
        content: `export default {
  db: { host: 'staging-db.internal' },
  features: { beta: true },
};
`,
      },
      {
        path: 'config/env/index.js',
        content: `import production from './production';
import staging from './staging';

export const ENVS = { production, staging, development: {} };
`,
      },
      {
        path: 'config/merge.js',
        content: `export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Deep merge: returns a NEW object; inputs are never modified and the result
 * never shares nested objects or arrays with them.
 * - plain objects merge recursively, at any depth
 * - arrays and scalars from \`source\` replace the target value
 * - \`undefined\` in source is ignored; \`null\` replaces
 */
export function merge(target, source) {
  const out = { ...target };
  for (const [k, v] of Object.entries(source || {})) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(target[k]) ? { ...target[k], ...v } : v;
  }
  return out;
}
`,
      },
      {
        path: 'config/cli.js',
        content: `/** ['--db.pool.max=80', '--features.beta'] -> { db: { pool: { max: 80 } }, features: { beta: true } } */
export function parseCli(argv) {
  const out = {};
  for (const arg of argv || []) {
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    const path = (eq === -1 ? arg.slice(2) : arg.slice(2, eq)).split('.');
    const raw = eq === -1 ? 'true' : arg.slice(eq + 1);
    let node = out;
    for (const seg of path.slice(0, -1)) node = node[seg] = node[seg] || {};
    node[path[path.length - 1]] = coerce(raw);
  }
  return out;
}

function coerce(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\\d+$/.test(raw)) return Number(raw);
  return raw;
}
`,
      },
      {
        path: 'config/normalize.js',
        content: `const LEVELS = ['debug', 'info', 'warn', 'error'];

export function normalize(cfg) {
  cfg.log.level = String(cfg.log.level).toLowerCase();
  if (!LEVELS.includes(cfg.log.level)) throw new Error('bad log level ' + cfg.log.level);
  return cfg;
}
`,
      },
      {
        path: 'config/validate.js',
        content: `export function validate(cfg) {
  const { pool } = cfg.db;
  if (!Number.isInteger(cfg.server.port)) throw new Error('server.port must be an integer');
  if (!Number.isInteger(pool.max) || pool.max < 1) throw new Error('db.pool.max must be >= 1');
  // min is optional: the driver treats a missing min as 0
  if (pool.min !== undefined && pool.min > pool.max) throw new Error('db.pool.min > max');
  if (!Array.isArray(cfg.features.regions) || !cfg.features.regions.length) throw new Error('regions required');
  return cfg;
}
`,
      },
      {
        path: 'config/load.js',
        content: `import { parseCli } from './cli';
import { DEFAULTS } from './defaults';
import { ENVS } from './env/index';
import { merge } from './merge';
import { normalize } from './normalize';
import { validate } from './validate';

/**
 * Layering: defaults -> env -> tenant overrides -> CLI flags.
 * tenant.extraRegions are regions the tenant has paid for, on top of the defaults.
 */
export function loadConfig({ env = 'development', tenant = {}, argv = [] } = {}) {
  const { extraRegions = [], ...tenantOverrides } = tenant;
  let cfg = merge(DEFAULTS, ENVS[env] || {});
  cfg = merge(cfg, tenantOverrides);
  cfg = merge(cfg, parseCli(argv));
  cfg.features.regions.push(...extraRegions);
  return validate(normalize(cfg));
}
`,
      },
      {
        path: 'main.js',
        content: `import { loadConfig } from './config/load';
import { DEFAULTS } from './config/defaults';

const acme = loadConfig({ env: 'production', tenant: { extraRegions: ['us'] }, argv: ['--db.pool.max=80'] });
console.log(JSON.stringify(acme.db.pool), JSON.stringify(acme.server.timeouts));

const globex = loadConfig({ env: 'staging', tenant: { log: { level: 'DEBUG' } } });
console.log(globex.features.regions.join(','), JSON.stringify(globex.db.pool), globex.log.level);

console.log(DEFAULTS.features.regions.join(','));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Reproduce CFG-12 and CFG-15',
        prompt: 'What does `main.js` print?',
        entry: 'main.js',
        answer: '{"max":80} {"readMs":15000}\neu,us {"min":2,"max":10} debug\neu,us',
        options: [
          '{"max":80} {"readMs":15000}\neu,us {"min":2,"max":10} debug\neu,us',
          '{"min":2,"max":80} {"readMs":15000,"writeMs":5000}\neu {"min":2,"max":10} debug\neu',
          '{"max":80} {"readMs":15000}\neu {"min":2,"max":10} debug\neu',
          '{"min":2,"max":80} {"readMs":15000,"writeMs":5000}\neu,us {"min":2,"max":10} debug\neu,us',
          '{"max":80} {"readMs":15000}\neu,us {"min":2,"max":10} DEBUG\neu',
        ],
        hints: [
          '`{ ...target[k], ...v }` merges exactly one level. What happens to `db.pool` when the overlay has its own `pool` object?',
          'Production never mentions `features`. Which array object does `acme.features.regions` point to?',
        ],
        explanation: `**CFG-12**: \`merge\` only goes one level deep. For \`db\` it spreads \`{ ...DEFAULTS.db, ...prod.db }\`, so \`prod.db.pool = { max: 50 }\` **replaces** the whole default pool and \`min\` is gone. The CLI layer then does the same: \`{"max":80}\`. \`server.timeouts\` loses \`writeMs\` the same way. Validation accepts a missing \`min\` (the driver treats it as 0), so nothing complained.

**CFG-15**: production does not touch \`features\`, so \`out.features = DEFAULTS.features\`, the **same object**. \`push(...extraRegions)\` then appends \`'us'\` to \`DEFAULTS.features.regions\`. Globex's config later starts from the polluted defaults: \`eu,us\`. Globex's pool is still \`{min:2,max:10}\` only because it is shared with DEFAULTS too. Lowercasing the log level works because the tenant's \`log\` object was copied by the spread.`,
        timeLimitSec: 540,
        focusFile: 'config/merge.js',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Where does the leak start?',
        prompt: 'The `push` in `load.js` is the line that mutates, but it only does damage because of what `merge` returns. Click the line in `merge.js` that lets the result share nested objects with DEFAULTS, then choose the root cause.',
        file: 'config/merge.js',
        lines: [13, 16],
        options: [
          'Keys that are not overridden are copied by reference (`{ ...target }` / the one-level spread), so nested objects and arrays in the result are the same objects as in DEFAULTS',
          '`Object.entries` skips keys whose value is `undefined`',
          '`isPlainObject` returns true for arrays',
          'The spread operator deep-copies, so the result is too large',
        ],
        correct: 0,
        hints: ['Spread copies one level. What is copied for a property whose value is an object?'],
        explanation:
          'Object spread is a **shallow** copy: `{ ...target }` makes a new top-level object, but every nested value (`features`, `features.regions`, `db.pool`...) is the same reference. The doc comment promises the opposite ("never shares nested objects or arrays"). Any later in-place change (`push`, `sort`, `cfg.x.y = ...`) on a config built this way writes straight into the module-level `DEFAULTS`, which lives for the whole process and is therefore shared across tenants. A correct deep merge must build *new* containers all the way down, cloning untouched branches too.',
        timeLimitSec: 300,
        focusFile: 'config/merge.js',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Write the merge the doc comment promises',
        prompt: `There are **two bugs** behind CFG-12 and CFG-15. Fix them so that:

- \`merge\` merges plain objects recursively at any depth, arrays and scalars from the source **replace** the target value, \`undefined\` is ignored and \`null\` replaces.
- \`merge\` never mutates its inputs and its result shares **no** nested object or array with them.
- Loading one tenant's config never affects another's, or \`DEFAULTS\`.
- Tenant JSON is untrusted: keys \`__proto__\`, \`constructor\` and \`prototype\` must be ignored (no prototype pollution).`,
        editable: ['config/merge.js', 'config/load.js'],
        tests: [
          {
            path: 'tests/config.test.js',
            content: `import { merge } from '../config/merge';
import { loadConfig } from '../config/load';
import { DEFAULTS } from '../config/defaults';

const snapshot = JSON.stringify(DEFAULTS);

test('deep merge at any depth', () => {
  const out = merge({ a: { b: { c: 1, d: 2 }, e: 3 } }, { a: { b: { c: 9 } } });
  expect(out).toEqual({ a: { b: { c: 9, d: 2 }, e: 3 } });
});

test('arrays and scalars replace, undefined ignored, null replaces', () => {
  const out = merge({ r: ['eu', 'apac'], x: 1, y: 2, z: { k: 1 } }, { r: ['us'], x: undefined, y: null, z: 5 });
  expect(out).toEqual({ r: ['us'], x: 1, y: null, z: 5 });
  const obj = merge({ z: 5 }, { z: { k: 1 } });
  expect(obj).toEqual({ z: { k: 1 } });
});

test('result shares nothing with inputs and inputs are untouched', () => {
  const t = { a: { list: [1, 2], deep: { v: 1 } }, keep: { n: 1 } };
  const s = { a: { deep: { w: 2 } }, arr: [3] };
  const tJson = JSON.stringify(t);
  const sJson = JSON.stringify(s);
  const out = merge(t, s);
  expect(out.a.list).not.toBe(t.a.list);
  expect(out.keep).not.toBe(t.keep);
  expect(out.a.deep).not.toBe(t.a.deep);
  expect(out.arr).not.toBe(s.arr);
  out.a.list.push(99);
  out.keep.n = 42;
  out.arr.push(4);
  expect(JSON.stringify(t)).toBe(tJson);
  expect(JSON.stringify(s)).toBe(sJson);
});

test('production keeps nested defaults', () => {
  const c = loadConfig({ env: 'production', argv: ['--db.pool.max=80'] });
  expect(c.db).toEqual({ host: 'prod-db.internal', port: 5432, pool: { min: 2, max: 80 } });
  expect(c.server.timeouts).toEqual({ readMs: 15000, writeMs: 5000 });
  expect(c.log.level).toBe('warn');
});

test('tenants are isolated and DEFAULTS never change', () => {
  const acme = loadConfig({ env: 'production', tenant: { extraRegions: ['us'] } });
  const globex = loadConfig({ env: 'staging', tenant: { log: { level: 'DEBUG' } } });
  const acme2 = loadConfig({ env: 'production', tenant: { extraRegions: ['us'] } });
  expect(acme.features.regions).toEqual(['eu', 'us']);
  expect(globex.features.regions).toEqual(['eu']);
  expect(acme2.features.regions).toEqual(['eu', 'us']);
  expect(globex.log.level).toBe('debug');
  acme.db.pool.max = 1;
  expect(loadConfig({ env: 'staging' }).db.pool).toEqual({ min: 2, max: 10 });
  expect(JSON.stringify(DEFAULTS)).toBe(snapshot);
});

test('untrusted keys cannot pollute prototypes', () => {
  const evil = JSON.parse('{"__proto__": {"polluted": true}, "db": {"constructor": {"prototype": {"polluted2": true}}, "pool": {"min": 3}}}');
  const out = merge(DEFAULTS, evil);
  const probe = {};
  expect(probe.polluted).toBeUndefined();
  expect(probe.polluted2).toBeUndefined();
  expect(out.polluted).toBeUndefined();
  expect(out.db.pool).toEqual({ min: 3, max: 10 });
  const c = loadConfig({ env: 'development', tenant: evil });
  expect(c.polluted).toBeUndefined();
  expect(JSON.stringify(DEFAULTS)).toBe(snapshot);
});
`,
          },
        ],
        solution: {
          'config/merge.js': `export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

/** Deep copy of plain objects and arrays (config values are JSON-like). */
export function cloneDeep(v) {
  if (Array.isArray(v)) return v.map(cloneDeep);
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN.has(k)) continue;
      out[k] = cloneDeep(x);
    }
    return out;
  }
  return v;
}

/**
 * Deep merge: returns a NEW object; inputs are never modified and the result
 * never shares nested objects or arrays with them.
 * - plain objects merge recursively, at any depth
 * - arrays and scalars from \`source\` replace the target value
 * - \`undefined\` in source is ignored; \`null\` replaces
 */
export function merge(target, source) {
  const out = cloneDeep(target || {});
  for (const [k, v] of Object.entries(source || {})) {
    if (v === undefined || FORBIDDEN.has(k)) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? merge(out[k], v) : cloneDeep(v);
  }
  return out;
}
`,
        },
        hints: [
          'Start from a deep **clone** of the target, then walk the source. Recurse only when both sides are plain objects.',
          'Values copied from the source (arrays, objects that replace a scalar) must be cloned too.',
          'Skip dangerous keys in both the clone and the merge loop. `JSON.parse` creates an *own* property named `__proto__`, and assigning `out["__proto__"] = ...` invokes the prototype setter.',
        ],
        explanation: `A deep merge has to do two jobs: **combine** (recurse where both sides are objects) and **detach** (clone every branch it returns). The original did one level of combining and no detaching.

With a correct \`merge\`, the \`push\` in \`load.js\` only touches the freshly cloned array, so you can leave it. Cloning in \`merge\` fixes every caller. Patching just the \`push\` (e.g. \`regions = [...regions, ...extra]\`) would fix CFG-15 but leave other mutations (\`acme.db.pool.max = 1\`) writing into DEFAULTS.

Prototype pollution: \`JSON.parse('{"__proto__": ...}')\` yields an own key named \`__proto__\`. A naive recursive merge does \`merge(out["__proto__"], ...)\` = \`merge(Object.prototype, ...)\` and pollutes every object in the process. Skipping the three dangerous keys (or building results with \`Object.create(null)\`) is the standard defence. This is the CVE class that hit lodash, jQuery and hoek.`,
        timeLimitSec: 1200,
        focusFile: 'config/merge.js',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'Review a senior\'s suggestion',
        prompt: 'A senior engineer\'s assistant proposed this `merge` in the incident channel. Decide whether to accept it.',
        persona: 'helpful-senior',
        request: 'Give me a deep merge that matches the doc comment in config/merge.js and is safe for tenant JSON.',
        aiReply: `\`\`\`js
const UNSAFE = ['__proto__', 'constructor', 'prototype'];

function copy(v) {
  if (Array.isArray(v)) return v.map(copy);
  if (isPlainObject(v)) return merge({}, v);
  return v;
}

export function merge(target, source) {
  const out = {};
  for (const src of [target, source]) {
    for (const k of Object.keys(src || {})) {
      if (UNSAFE.includes(k) || src[k] === undefined) continue;
      out[k] = isPlainObject(src[k]) && isPlainObject(out[k])
        ? merge(out[k], src[k])
        : copy(src[k]);
    }
  }
  return out;
}
\`\`\`

The target's keys are copied first, then the source's keys either recurse into an existing object or replace it with a copy. Every container in the result is new.`,
        options: [
          'Accept: recursive merge, replace semantics for arrays and scalars, fresh containers everywhere, unsafe keys skipped',
          'Reject: arrays should be concatenated, not replaced',
          'Reject: `merge({}, v)` inside `copy` recurses forever',
          'Reject: an `undefined` value in the *target* is now dropped instead of kept, which breaks the contract',
        ],
        correct: 0,
        hints: ['Trace `merge({a:{b:1}}, {a:{c:2}})` and `merge({r:[1]}, {r:[2]})`.', 'Does `copy` ever call `merge` with an argument that contains itself?'],
        explanation:
          'This one is correct. The first pass (source = target) copies every target key into fresh containers via `copy`. The second pass recurses where both sides are plain objects and otherwise replaces with a copy, so arrays and scalars replace and `null` replaces (it is not `undefined`). `copy` calls `merge({}, v)` on a strictly smaller sub-tree, so the recursion ends. Dangerous keys are skipped in both passes. Dropping a target key whose value is `undefined` makes no observable difference: JSON serialisation and `toEqual` both treat it as absent. Not every assistant suggestion is wrong: verify it by tracing, then accept with confidence.',
        timeLimitSec: 420,
        focusFile: 'config/merge.js',
      },
    ],
  },
  // ───────────────────────────── 12. Event sourcing projection replay (TS) ─────────────────────────────
  {
    id: 'l4-a-ts-event-projection-replay',
    title: 'The Rebuild Disagrees With Production',
    level: 4,
    rating: 2400,
    lang: 'typescript',
    domain: 'event-sourcing',
    companies: ['jane-street', 'goldman', 'atlassian', 'stripe'],
    tags: ['event-sourcing', 'projections', 'ordering', 'idempotency', 'clock-skew', 'two-bugs'],
    summary: 'Rebuilding the read model from the event store gives different answers than the live projection, and neither matches finance.',
    context: `You are on the **orders** team. Orders are event-sourced: commands append events to an \`EventStore\` (per-stream \`version\`, global \`position\`), and a \`Projector\` builds the \`OrderSummary\` read model plus a revenue total.

Last week ops rebuilt the read model from scratch (\`Projector.rebuild\`) after a schema change. Afterwards:
- **ES-41**: some shipped orders show as \`paid\` in the support tool after the rebuild.
- **ES-44**: the *live* revenue figure is higher than finance's number. It started going up after the broker was restarted (the broker is at-least-once, and after a restart it may redeliver events and deliver them **out of order**).

The payments service runs on hosts whose clocks drift by a few seconds (\`recordedAt\` comes from the writer's own clock).`,
    persona: 'confident-intern',
    files: [
      {
        path: 'src/events/types.ts',
        content: `interface EventBase<T extends string, D> {
  type: T;
  streamId: string;
  /** 1, 2, 3... per stream, assigned by the store. Gap-free. */
  version: number;
  /** 1, 2, 3... across the whole store, in commit order. */
  position: number;
  /** Wall clock of the WRITER node. Informational only. */
  recordedAt: number;
  data: D;
}

export type OrderPlaced = EventBase<'OrderPlaced', { items: number; totalCents: number }>;
export type PaymentCaptured = EventBase<'PaymentCaptured', { amountCents: number }>;
export type OrderShipped = EventBase<'OrderShipped', { carrier: string }>;
export type OrderCancelled = EventBase<'OrderCancelled', { reason: string }>;
export type RefundIssued = EventBase<'RefundIssued', { amountCents: number }>;

export type DomainEvent = OrderPlaced | PaymentCaptured | OrderShipped | OrderCancelled | RefundIssued;

export interface NewEvent {
  type: DomainEvent['type'];
  data: any;
}
`,
      },
      {
        path: 'src/events/store.ts',
        content: `import { DomainEvent, NewEvent } from './types';

export class ConcurrencyError extends Error {}

export class EventStore {
  private all: DomainEvent[] = [];
  private versions = new Map<string, number>();

  /** Optimistic concurrency: expectedVersion must equal the stream's current version. */
  append(streamId: string, expectedVersion: number, events: NewEvent[], recordedAt: number): DomainEvent[] {
    const current = this.versions.get(streamId) ?? 0;
    if (current !== expectedVersion) {
      throw new ConcurrencyError(streamId + ': expected v' + expectedVersion + ', found v' + current);
    }
    const out = events.map(
      (e, i) =>
        ({
          ...e,
          streamId,
          version: current + i + 1,
          position: this.all.length + i + 1,
          recordedAt,
        }) as DomainEvent,
    );
    this.all.push(...out);
    this.versions.set(streamId, current + events.length);
    return out.map((e) => ({ ...e }));
  }

  readAll(): DomainEvent[] {
    return this.all.map((e) => ({ ...e }));
  }

  readStream(streamId: string): DomainEvent[] {
    return this.all.filter((e) => e.streamId === streamId).map((e) => ({ ...e }));
  }

  version(streamId: string): number {
    return this.versions.get(streamId) ?? 0;
  }
}
`,
      },
      {
        path: 'src/events/broker.ts',
        content: `import { DomainEvent } from './types';

/** At-least-once broker. In production, redelivery and reordering happen after restarts. */
export class Broker {
  private queue: DomainEvent[] = [];

  publish(events: DomainEvent[]): void {
    this.queue.push(...events);
  }

  deliverAll(handler: (e: DomainEvent) => void): number {
    const batch = this.queue;
    this.queue = [];
    batch.forEach((e) => handler(e));
    return batch.length;
  }
}
`,
      },
      {
        path: 'src/sim/clock.ts',
        content: `export class SimClock {
  constructor(public now = 0) {}
  advance(ms: number): void {
    this.now += ms;
  }
}

/** A writer host. Its wall clock is the true time plus a (possibly negative) skew. */
export class WriterNode {
  constructor(public name: string, private skewMs: number, private clock: SimClock) {}
  wallClock(): number {
    return this.clock.now + this.skewMs;
  }
}
`,
      },
      {
        path: 'src/projections/orderSummary.ts',
        content: `import { DomainEvent } from '../events/types';

export type OrderStatus = 'placed' | 'paid' | 'shipped' | 'cancelled' | 'refunded';

export interface OrderSummary {
  orderId: string;
  status: OrderStatus;
  items: number;
  totalCents: number;
  paidCents: number;
  /** Version of the last event applied to this summary. */
  version: number;
}

export class ProjectionError extends Error {}

/** Pure reducer. Assumes it is given a stream's events in version order. */
export function applyOrderEvent(s: OrderSummary | undefined, e: DomainEvent): OrderSummary {
  if (e.type === 'OrderPlaced') {
    return {
      orderId: e.streamId,
      status: 'placed',
      items: e.data.items,
      totalCents: e.data.totalCents,
      paidCents: 0,
      version: e.version,
    };
  }
  if (!s) throw new ProjectionError(e.type + ' for unknown order ' + e.streamId);
  switch (e.type) {
    case 'PaymentCaptured':
      return { ...s, status: 'paid', paidCents: s.paidCents + e.data.amountCents, version: e.version };
    case 'OrderShipped':
      return { ...s, status: 'shipped', version: e.version };
    case 'OrderCancelled':
      return { ...s, status: 'cancelled', version: e.version };
    case 'RefundIssued':
      return { ...s, status: 'refunded', paidCents: s.paidCents - e.data.amountCents, version: e.version };
  }
}
`,
      },
      {
        path: 'src/projections/revenue.ts',
        content: `import { DomainEvent } from '../events/types';

export function revenueDelta(e: DomainEvent): number {
  if (e.type === 'PaymentCaptured') return e.data.amountCents;
  if (e.type === 'RefundIssued') return -e.data.amountCents;
  return 0;
}
`,
      },
      {
        path: 'src/projections/projector.ts',
        content: `import { DomainEvent } from '../events/types';
import { applyOrderEvent, OrderSummary } from './orderSummary';
import { revenueDelta } from './revenue';

export class Projector {
  readonly orders = new Map<string, OrderSummary>();
  revenueCents = 0;
  applied = 0;

  /** Live path: called by the broker for every delivered event. */
  handle(e: DomainEvent): void {
    const next = applyOrderEvent(this.orders.get(e.streamId), e);
    this.orders.set(e.streamId, next);
    this.revenueCents += revenueDelta(e);
    this.applied++;
  }

  /** Rebuild path: throw away the read model and replay the full history. */
  rebuild(events: DomainEvent[]): void {
    this.orders.clear();
    this.revenueCents = 0;
    this.applied = 0;
    const ordered = [...events].sort((a, b) => a.recordedAt - b.recordedAt);
    for (const e of ordered) this.handle(e);
  }
}
`,
      },
      {
        path: 'src/app/commands.ts',
        content: `import { Broker } from '../events/broker';
import { EventStore } from '../events/store';
import { NewEvent } from '../events/types';
import { applyOrderEvent, OrderSummary } from '../projections/orderSummary';
import { WriterNode } from '../sim/clock';

export class CommandError extends Error {}

export class OrderCommands {
  constructor(private store: EventStore, private broker: Broker) {}

  place(node: WriterNode, orderId: string, items: number, totalCents: number): void {
    if (this.store.version(orderId) !== 0) throw new CommandError('order exists');
    this.commit(node, orderId, 0, { type: 'OrderPlaced', data: { items, totalCents } });
  }

  capture(node: WriterNode, orderId: string, amountCents: number): void {
    const { state, version } = this.load(orderId);
    if (state.status !== 'placed') throw new CommandError('cannot capture in ' + state.status);
    this.commit(node, orderId, version, { type: 'PaymentCaptured', data: { amountCents } });
  }

  ship(node: WriterNode, orderId: string, carrier: string): void {
    const { state, version } = this.load(orderId);
    if (state.status !== 'paid') throw new CommandError('cannot ship in ' + state.status);
    this.commit(node, orderId, version, { type: 'OrderShipped', data: { carrier } });
  }

  cancel(node: WriterNode, orderId: string, reason: string): void {
    const { state, version } = this.load(orderId);
    if (state.status !== 'placed' && state.status !== 'paid') throw new CommandError('cannot cancel');
    this.commit(node, orderId, version, { type: 'OrderCancelled', data: { reason } });
  }

  refund(node: WriterNode, orderId: string, amountCents: number): void {
    const { state, version } = this.load(orderId);
    if (state.status !== 'cancelled') throw new CommandError('refund needs a cancelled order');
    if (amountCents > state.paidCents) throw new CommandError('refund exceeds payment');
    this.commit(node, orderId, version, { type: 'RefundIssued', data: { amountCents } });
  }

  private load(orderId: string): { state: OrderSummary; version: number } {
    const events = this.store.readStream(orderId);
    if (!events.length) throw new CommandError('no such order ' + orderId);
    let state: OrderSummary | undefined;
    for (const e of events) state = applyOrderEvent(state, e);
    return { state: state!, version: events[events.length - 1].version };
  }

  private commit(node: WriterNode, orderId: string, expected: number, e: NewEvent): void {
    const written = this.store.append(orderId, expected, [e], node.wallClock());
    this.broker.publish(written);
  }
}
`,
      },
      {
        path: 'src/app/system.ts',
        content: `import { Broker } from '../events/broker';
import { EventStore } from '../events/store';
import { SimClock, WriterNode } from '../sim/clock';
import { OrderCommands } from './commands';

export function buildSystem(paymentsSkewMs = 2000) {
  const clock = new SimClock(1000);
  const store = new EventStore();
  const broker = new Broker();
  const commands = new OrderCommands(store, broker);
  const api = new WriterNode('api-1', 0, clock);
  const payments = new WriterNode('payments-1', paymentsSkewMs, clock);
  return { clock, store, broker, commands, api, payments };
}
`,
      },
      {
        path: 'src/demo.ts',
        content: `import { buildSystem } from './app/system';
import { Projector } from './projections/projector';

const { clock, store, broker, commands, api, payments } = buildSystem();
const live = new Projector();

commands.place(api, 'o1', 2, 5000);
clock.advance(1000);
commands.capture(payments, 'o1', 5000);
clock.advance(1000);
commands.ship(api, 'o1', 'DHL');
commands.place(api, 'o2', 1, 1200);
clock.advance(10);
commands.capture(payments, 'o2', 1200);

broker.deliverAll((e) => live.handle(e));
// consumer restarted before committing its offset: the broker redelivers the last event
const all = store.readAll();
live.handle(all[all.length - 1]);

const rebuilt = new Projector();
rebuilt.rebuild(store.readAll());

for (const [name, p] of [['live', live], ['rebuilt', rebuilt]] as const) {
  console.log(name, p.orders.get('o1')!.status, p.revenueCents, p.orders.get('o2')!.paidCents);
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Live vs rebuilt',
        prompt: 'The payments host\'s clock runs 2000 ms fast. What does `src/demo.ts` print?',
        entry: 'src/demo.ts',
        answer: 'live shipped 7400 2400\nrebuilt paid 6200 1200',
        options: [
          'live shipped 7400 2400\nrebuilt paid 6200 1200',
          'live shipped 6200 1200\nrebuilt shipped 6200 1200',
          'live shipped 7400 2400\nrebuilt shipped 7400 2400',
          'live shipped 6200 1200\nrebuilt paid 6200 1200',
          'live paid 7400 2400\nrebuilt paid 6200 1200',
        ],
        hints: [
          'List each event with its `recordedAt`: the payments node adds 2000 ms.',
          '`handle` has no memory of what it already applied.',
        ],
        explanation: `Events (position: type @recordedAt): 1 o1 Placed @1000, 2 o1 Captured @**4000** (true time 2000 + 2000 skew), 3 o1 Shipped @3000, 4 o2 Placed @3000, 5 o2 Captured @**5010**.

**Live**: delivered in commit order, so o1 ends \`shipped\`. Then the redelivered o2 capture is applied **again**: revenue 5000 + 1200 + 1200 = **7400**, and o2 \`paidCents\` = 2400 (ES-44).

**Rebuilt**: sorting by \`recordedAt\` gives Placed@1000, Shipped@3000, o2 Placed@3000, Captured@4000, o2 Captured@5010. o1's capture is replayed **after** its shipment, so the final status is \`paid\` (ES-41). Revenue happens to be right only because sums do not depend on order. Status reducers do.`,
        timeLimitSec: 600,
        focusFile: 'src/projections/projector.ts',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'What defines event order?',
        prompt: 'Which fields can safely decide the order in which a projection applies events? Select all that apply.',
        options: [
          '`recordedAt`: it is the time the event happened',
          '`position`: the global commit order assigned by the store',
          '`(streamId, version)`: per-stream order assigned by the store under optimistic concurrency',
          'Broker delivery order',
          'A random event UUID sorted lexicographically',
        ],
        correct: [1, 2],
        hints: ['Which of these are assigned by a **single** authority at commit time?', 'Remember the broker reorders after restarts.'],
        explanation: `Order must come from the thing that **decided** it: the event store. \`version\` is gap-free per stream and enforced by optimistic concurrency, which is all a per-aggregate projection needs. \`position\` is a total order across streams (needed for cross-stream read models).

\`recordedAt\` comes from each writer's wall clock: skew, NTP jumps and equal timestamps make it a display field, not an ordering key. Broker order is explicitly not guaranteed here. UUIDs have no order at all (and even time-based UUIDs inherit clock skew).`,
        timeLimitSec: 300,
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Make the projection deterministic',
        prompt: `There are **two bugs** in \`src/projections/projector.ts\`. Fix both so that live handling and rebuild always agree with the event store:

- \`rebuild\` replays in store order, whatever the writers' clocks say.
- \`handle\` is **idempotent**: an event at or below the summary's last applied version for its stream changes nothing (no state change, no revenue, no \`applied++\`).
- \`handle\` tolerates **out-of-order** delivery: an event that arrives early (a gap before it) is held back and applied as soon as the missing versions arrive. It must not throw, even if \`OrderPlaced\` has not arrived yet.
- \`applied\` counts events actually applied to the read model.`,
        editable: ['src/projections/projector.ts'],
        tests: [
          {
            path: 'tests/projector.test.ts',
            content: `import { buildSystem } from '../src/app/system';
import { Projector } from '../src/projections/projector';
import { DomainEvent } from '../src/events/types';

function history(skew = 2000) {
  const sys = buildSystem(skew);
  const { clock, commands, api, payments } = sys;
  commands.place(api, 'o1', 2, 5000);
  clock.advance(1000);
  commands.capture(payments, 'o1', 5000);
  clock.advance(1000);
  commands.ship(api, 'o1', 'DHL');
  commands.place(api, 'o2', 1, 1200);
  clock.advance(10);
  commands.capture(payments, 'o2', 1200);
  commands.place(api, 'o3', 3, 900);
  commands.capture(payments, 'o3', 900);
  clock.advance(5);
  commands.cancel(api, 'o3', 'changed mind');
  commands.refund(api, 'o3', 400);
  return { sys, events: sys.store.readAll() };
}

function snapshot(p: Projector) {
  return {
    orders: [...p.orders.values()].sort((a, b) => a.orderId.localeCompare(b.orderId)),
    revenue: p.revenueCents,
    applied: p.applied,
  };
}

function inOrder(events: DomainEvent[]) {
  const p = new Projector();
  events.forEach((e) => p.handle(e));
  return p;
}

test('rebuild ignores writer clock skew', () => {
  for (const skew of [2000, -2000, 0, 50]) {
    const { events } = history(skew);
    const r = new Projector();
    r.rebuild(events);
    expect(r.orders.get('o1')!.status).toBe('shipped');
    expect(r.orders.get('o3')!.status).toBe('refunded');
    expect(r.revenueCents).toBe(5000 + 1200 + 900 - 400);
    expect(snapshot(r)).toEqual(snapshot(inOrder(events)));
  }
});

test('rebuild twice gives the same answer', () => {
  const { events } = history();
  const r = new Projector();
  r.rebuild(events);
  r.rebuild([...events].reverse());
  expect(snapshot(r)).toEqual(snapshot(inOrder(events)));
  expect(r.applied).toBe(events.length);
});

test('redelivered events are ignored', () => {
  const { events } = history();
  const p = inOrder(events);
  const before = snapshot(p);
  p.handle(events[4]);
  p.handle(events[0]);
  p.handle(events[events.length - 1]);
  expect(snapshot(p)).toEqual(before);
  expect(p.revenueCents).toBe(6700);
});

test('early events are parked until the gap is filled', () => {
  const { events } = history();
  const o1 = events.filter((e) => e.streamId === 'o1');
  const p = new Projector();
  p.handle(o1[0]);
  p.handle(o1[2]);
  expect(p.orders.get('o1')!.status).toBe('placed');
  expect(p.applied).toBe(1);
  p.handle(o1[1]);
  expect(p.orders.get('o1')!.status).toBe('shipped');
  expect(p.orders.get('o1')!.version).toBe(3);
  expect(p.applied).toBe(3);
  expect(p.revenueCents).toBe(5000);
});

test('events before OrderPlaced do not throw', () => {
  const { events } = history();
  const o3 = events.filter((e) => e.streamId === 'o3');
  const p = new Projector();
  expect(() => [3, 1, 2].forEach((i) => p.handle(o3[i]))).not.toThrow();
  expect(p.orders.has('o3')).toBe(false);
  expect(p.revenueCents).toBe(0);
  p.handle(o3[0]);
  expect(p.orders.get('o3')!.status).toBe('refunded');
  expect(p.orders.get('o3')!.paidCents).toBe(500);
  expect(p.revenueCents).toBe(500);
});

test('fully shuffled delivery with duplicates converges', () => {
  const { events } = history();
  const order = [8, 3, 3, 1, 7, 0, 5, 2, 6, 4, 1, 8, 5];
  const p = new Projector();
  order.forEach((i) => p.handle(events[i]));
  expect(snapshot(p)).toEqual(snapshot(inOrder(events)));
});
`,
          },
        ],
        solution: {
          'src/projections/projector.ts': `import { DomainEvent } from '../events/types';
import { applyOrderEvent, OrderSummary } from './orderSummary';
import { revenueDelta } from './revenue';

export class Projector {
  readonly orders = new Map<string, OrderSummary>();
  revenueCents = 0;
  applied = 0;
  /** Events that arrived before their predecessors, per stream, keyed by version. */
  private parked = new Map<string, Map<number, DomainEvent>>();

  /** Live path: called by the broker for every delivered event. */
  handle(e: DomainEvent): void {
    const last = this.orders.get(e.streamId)?.version ?? 0;
    if (e.version <= last) return; // duplicate
    if (e.version > last + 1) {
      let p = this.parked.get(e.streamId);
      if (!p) this.parked.set(e.streamId, (p = new Map()));
      p.set(e.version, e);
      return;
    }
    this.apply(e);
    const p = this.parked.get(e.streamId);
    if (!p) return;
    let nextV = e.version + 1;
    while (p.has(nextV)) {
      const next = p.get(nextV)!;
      p.delete(nextV);
      this.apply(next);
      nextV++;
    }
    if (p.size === 0) this.parked.delete(e.streamId);
  }

  /** Rebuild path: throw away the read model and replay the full history. */
  rebuild(events: DomainEvent[]): void {
    this.orders.clear();
    this.parked.clear();
    this.revenueCents = 0;
    this.applied = 0;
    const ordered = [...events].sort((a, b) => a.position - b.position);
    for (const e of ordered) this.handle(e);
  }

  private apply(e: DomainEvent): void {
    this.orders.set(e.streamId, applyOrderEvent(this.orders.get(e.streamId), e));
    this.revenueCents += revenueDelta(e);
    this.applied++;
  }
}
`,
        },
        hints: [
          'Rebuild: sort by `position` (or by stream, then `version`), never by a wall clock.',
          'Live: compare `e.version` with the summary\'s stored `version`. `<=` means duplicate, `> last + 1` means early.',
          'Keep early events in a per-stream buffer keyed by version. After applying an event, keep applying `version + 1` from the buffer while it is there. Clear the buffer in `rebuild`.',
        ],
        explanation: `**Rebuild** must replay in the order the store committed: \`position\` (or per-stream \`version\`). \`recordedAt\` is a writer's opinion of the time.

**Live** needs the two classic consumer guarantees on top of an at-least-once broker:
- **Idempotency** via the per-stream checkpoint already stored in the read model (\`summary.version\`). Anything at or below it is a duplicate.
- **Reordering** via a small per-stream "parking lot". An early event waits until the gap is filled, then the chain drains in version order. Because the reducer only ever sees gap-free sequences, it can stay pure and simple.

This works because the store guarantees per-stream versions are **gap-free**. In production you would also put a bound or timeout on the parking lot and alert when a gap never fills (it means lost messages), and store the checkpoint in the same transaction as the read-model update.`,
        timeLimitSec: 1500,
        focusFile: 'src/projections/projector.ts',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'Review a simpler ordering guard',
        prompt: 'The assistant proposes a smaller fix for the live path. Review it.',
        persona: 'confident-intern',
        request: 'Make Projector.handle safe against duplicate and out-of-order events.',
        aiReply: `No need for buffers. Just only accept the next expected version:

\`\`\`ts
handle(e: DomainEvent): void {
  const last = this.orders.get(e.streamId)?.version ?? 0;
  if (e.version !== last + 1) return; // duplicate or out of order: skip it
  const next = applyOrderEvent(this.orders.get(e.streamId), e);
  this.orders.set(e.streamId, next);
  this.revenueCents += revenueDelta(e);
  this.applied++;
}
\`\`\`

Duplicates are dropped, and out-of-order events can't corrupt state anymore. ✅`,
        options: [
          'Accept: it handles both duplicates and reordering with less code',
          'Reject: an early event is dropped for good. Once its predecessor arrives, nothing re-applies it unless the broker happens to redeliver it, so the summary stays stuck (e.g. o1 never reaches `shipped`)',
          'Reject: `!==` should be `<`',
          'Reject: `?? 0` treats version 0 as missing',
        ],
        correct: 1,
        hints: ['Deliver o1 v1, v3, v2 in that order. What is the final status?'],
        explanation:
          'Skipping is right for duplicates and **wrong** for early events: it assumes the broker will redeliver every skipped event, which an at-least-once broker does not promise once the message has been acked. With v1, v3, v2 the summary stops at `paid` forever and nothing alerts. "Can\'t corrupt state" is true only in the sense that missing state is not corrupt state. A correct consumer either buffers early events (as in your fix) or deliberately does *not* ack them so the broker redelivers. Both are explicit designs, not a silent `return`.',
        timeLimitSec: 360,
        focusFile: 'src/projections/projector.ts',
      },
    ],
  },
  // ───────────────────────────── 16. Refactor a god-class (Python) ─────────────────────────────
  {
    id: 'l4-a-py-godclass-refactor',
    title: 'Break Up OrderProcessor.checkout',
    level: 4,
    rating: 2200,
    lang: 'python',
    domain: 'checkout',
    companies: ['amazon', 'atlassian', 'canva', 'google'],
    tags: ['refactoring', 'characterization-tests', 'decimal', 'rounding', 'side-effects'],
    summary: 'A 120-line checkout method does pricing, stock, payments, loyalty and receipts. Split it up without moving a single cent.',
    context: `You are on the **checkout** team. \`OrderProcessor.checkout\` has grown into a 120-line method. Every pricing change now takes a week, because nobody can test pricing without also faking stock, payments and email.

The tech lead wants pricing and receipt formatting pulled out into their own modules (see \`docs/REFACTOR_PLAN.md\`). The hard constraint: **behaviour must not change**. Finance reconciles every cent, and customers get the receipt by email.`,
    persona: 'agent-mode',
    files: [
      {
        path: 'docs/REFACTOR_PLAN.md',
        language: 'markdown',
        content: `# Refactor plan: OrderProcessor

Target structure:

- \`shop/pricing.py\`
  - \`@dataclass Quote\`: \`items\` (list of (name, qty, line_total)), \`subtotal\`, \`discount\`,
    \`net\`, \`shipping\`, \`tax\`, \`total\` (all \`Decimal\`)
  - \`class PriceCalculator(catalog)\` with \`quote(customer, merged, code) -> Quote\`
    where \`merged\` is \`{sku: qty}\` and \`code\` is the normalised promo code or None.
    Pure: no stock, payment, points or email side effects.
- \`shop/receipt.py\`
  - \`format_receipt(order_id, quote, points_earned) -> str\`
- \`OrderProcessor.checkout\` keeps its signature and return value, and becomes an orchestrator
  (validate -> quote -> reserve/charge -> bookkeeping -> receipt/email), **at most 40 lines**.

Non-goals: changing prices, rounding, receipt layout, or the order of side effects.
`,
      },
      {
        path: 'shop/__init__.py',
        content: ``,
      },
      {
        path: 'shop/models.py',
        content: `from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Product:
    sku: str
    name: str
    price: Decimal
    weight_kg: Decimal
    taxable: bool = True


@dataclass(frozen=True)
class Line:
    sku: str
    qty: int


@dataclass(frozen=True)
class Customer:
    id: str
    email: str
    region: str
    tier: str = "standard"
`,
      },
      {
        path: 'shop/catalog.py',
        content: `class OutOfStock(Exception):
    pass


class Catalog:
    def __init__(self, products, stock):
        self._products = {p.sku: p for p in products}
        self.stock = dict(stock)
        self.log = []

    def product(self, sku):
        if sku not in self._products:
            raise KeyError("unknown sku " + sku)
        return self._products[sku]

    def reserve(self, sku, qty):
        if self.stock.get(sku, 0) < qty:
            raise OutOfStock("out of stock: " + sku)
        self.stock[sku] -= qty
        self.log.append(("reserve", sku, qty))

    def release(self, sku, qty):
        self.stock[sku] += qty
        self.log.append(("release", sku, qty))
`,
      },
      {
        path: 'shop/payments.py',
        content: `class PaymentDeclined(Exception):
    pass


class FakeGateway:
    def __init__(self, decline=False):
        self.decline = decline
        self.charges = []

    def charge(self, customer_id, amount):
        if self.decline:
            raise PaymentDeclined("card declined")
        self.charges.append((customer_id, amount))
        return "ch_%d" % len(self.charges)
`,
      },
      {
        path: 'shop/notify.py',
        content: `class Outbox:
    def __init__(self):
        self.sent = []

    def send(self, to, subject, body):
        self.sent.append((to, subject, body))
`,
      },
      {
        path: 'shop/order_processor.py',
        content: `from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
TAX_RATES = {"CA": Decimal("0.0725"), "NY": Decimal("0.04"), "OR": Decimal("0")}
PROMOS = {
    "SAVE10": ("pct", Decimal("10")),
    "FIVEOFF": ("fixed", Decimal("5.00")),
    "SHIPFREE": ("ship", None),
}
TIER_DISCOUNT = {"gold": Decimal("0.05"), "silver": Decimal("0.02")}
FREE_SHIPPING_OVER = Decimal("50.00")
BASE_SHIPPING = Decimal("4.99")
PER_KG = Decimal("1.50")


class CheckoutError(Exception):
    pass


class OrderProcessor:
    def __init__(self, catalog, gateway, outbox):
        self.catalog = catalog
        self.gateway = gateway
        self.outbox = outbox
        self.used_promos = set()
        self.points = {}
        self.orders = []
        self._seq = 0

    def checkout(self, customer, lines, promo_code=None):
        # ---- validate
        if not lines:
            raise CheckoutError("empty cart")
        merged = {}
        for line in lines:
            if line.qty <= 0:
                raise CheckoutError("bad qty for " + line.sku)
            merged[line.sku] = merged.get(line.sku, 0) + line.qty
        code = promo_code.strip().upper() if promo_code else None
        if code and code not in PROMOS:
            raise CheckoutError("unknown promo " + code)
        if code and (customer.id, code) in self.used_promos:
            raise CheckoutError("promo already used")

        # ---- price
        subtotal = Decimal("0")
        taxable_subtotal = Decimal("0")
        weight = Decimal("0")
        items = []
        for sku in sorted(merged):
            p = self.catalog.product(sku)
            qty = merged[sku]
            line_total = (p.price * qty).quantize(CENT, ROUND_HALF_UP)
            items.append((p.name, qty, line_total))
            subtotal += line_total
            weight += p.weight_kg * qty
            if p.taxable:
                taxable_subtotal += line_total
        discount = Decimal("0.00")
        free_shipping = False
        if code:
            kind, value = PROMOS[code]
            if kind == "pct":
                discount = (subtotal * value / 100).quantize(CENT, ROUND_HALF_UP)
            elif kind == "fixed":
                discount = min(value, subtotal)
            else:
                free_shipping = True
        tier_rate = TIER_DISCOUNT.get(customer.tier, Decimal("0"))
        discount += ((subtotal - discount) * tier_rate).quantize(CENT, ROUND_HALF_UP)
        net = subtotal - discount
        if free_shipping or net >= FREE_SHIPPING_OVER:
            shipping = Decimal("0.00")
        else:
            shipping = BASE_SHIPPING + PER_KG * weight.to_integral_value(rounding=ROUND_CEILING)
        # discounts reduce the taxable base proportionally
        taxable_net = taxable_subtotal * net / subtotal if subtotal else Decimal("0")
        tax = (taxable_net * TAX_RATES.get(customer.region, Decimal("0"))).quantize(CENT, ROUND_HALF_UP)
        total = net + shipping + tax

        # ---- reserve stock and charge
        reserved = []
        try:
            for sku in sorted(merged):
                self.catalog.reserve(sku, merged[sku])
                reserved.append(sku)
            charge_id = self.gateway.charge(customer.id, total)
        except Exception as e:
            for sku in reserved:
                self.catalog.release(sku, merged[sku])
            raise CheckoutError(str(e))

        # ---- bookkeeping
        if code:
            self.used_promos.add((customer.id, code))
        earned = int(net)  # 1 point per whole currency unit, after discounts, before tax
        if customer.tier == "gold":
            earned *= 2
        self.points[customer.id] = self.points.get(customer.id, 0) + earned
        self._seq += 1
        order_id = "ORD-%05d" % self._seq

        # ---- receipt
        out = ["Order " + order_id]
        for name, qty, line_total in items:
            out.append("  %-12s x%-2d %8s" % (name, qty, line_total))
        out.append("  %-16s %8s" % ("Subtotal", subtotal))
        if discount > 0:
            out.append("  %-16s %8s" % ("Discount", -discount))
        out.append("  %-16s %8s" % ("Shipping", shipping))
        out.append("  %-16s %8s" % ("Tax", tax))
        out.append("  %-16s %8s" % ("Total", total))
        out.append("  Points earned: %d" % earned)
        receipt = "\\n".join(out)

        self.outbox.send(customer.email, "Your order " + order_id, receipt)
        self.orders.append({"id": order_id, "customer": customer.id, "total": total, "charge": charge_id})
        return order_id, receipt
`,
      },
      {
        path: 'shop/fixtures.py',
        content: `from decimal import Decimal

from shop.catalog import Catalog
from shop.models import Product


def demo_catalog():
    return Catalog(
        [
            Product("MUG", "Mug", Decimal("12.50"), Decimal("0.4")),
            Product("TEE", "T-shirt", Decimal("19.99"), Decimal("0.2")),
            Product("BOOK", "Cookbook", Decimal("24.95"), Decimal("1.1"), taxable=False),
            Product("PEN", "Pen", Decimal("1.05"), Decimal("0.02")),
        ],
        {"MUG": 10, "TEE": 10, "BOOK": 2, "PEN": 100},
    )
`,
      },
      {
        path: 'shop/pricing.py',
        content: `# TODO(refactor): PriceCalculator and Quote go here. See docs/REFACTOR_PLAN.md.
`,
      },
      {
        path: 'shop/receipt.py',
        content: `# TODO(refactor): format_receipt goes here. See docs/REFACTOR_PLAN.md.
`,
      },
      {
        path: 'main.py',
        content: `from shop.fixtures import demo_catalog
from shop.models import Customer, Line
from shop.notify import Outbox
from shop.order_processor import OrderProcessor
from shop.payments import FakeGateway

proc = OrderProcessor(demo_catalog(), FakeGateway(), Outbox())
ana = Customer("c1", "ana@example.com", "CA", tier="gold")
order_id, receipt = proc.checkout(ana, [Line("TEE", 1), Line("BOOK", 1), Line("TEE", 1)], promo_code=" save10 ")
print(receipt)
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Characterise before you cut',
        prompt: 'Before refactoring, pin down exactly what `checkout` produces. Ana is a **gold** customer in **CA** and uses promo ` save10 `. Which receipt does `main.py` print?',
        entry: 'main.py',
        answer: 'Order ORD-00001\n  Cookbook     x1     24.95\n  T-shirt      x2     39.98\n  Subtotal            64.93\n  Discount            -9.41\n  Shipping             0.00\n  Tax                  2.48\n  Total               58.00\n  Points earned: 110',
        options: ['Order ORD-00001\n  Cookbook     x1     24.95\n  T-shirt      x2     39.98\n  Subtotal            64.93\n  Discount            -9.41\n  Shipping             0.00\n  Tax                  2.48\n  Total               58.00\n  Points earned: 110', 'Order ORD-00001\n  Cookbook     x1     24.95\n  T-shirt      x2     39.98\n  Subtotal            64.93\n  Discount            -9.74\n  Shipping             0.00\n  Tax                  2.46\n  Total               57.65\n  Points earned: 110', 'Order ORD-00001\n  Cookbook     x1     24.95\n  T-shirt      x2     39.98\n  Subtotal            64.93\n  Discount            -9.41\n  Shipping             0.00\n  Tax                  4.03\n  Total               59.55\n  Points earned: 110', 'Order ORD-00001\n  Cookbook     x1     24.95\n  T-shirt      x2     39.98\n  Subtotal            64.93\n  Discount            -6.49\n  Shipping             0.00\n  Tax                  2.61\n  Total               61.05\n  Points earned: 116'],
        hints: [
          'The two T-shirt lines are merged, and items are listed in sorted SKU order. Promo 10% first, then the gold 5% on what is left.',
          'The Cookbook is not taxable: only the T-shirts\' share of the discounted net is taxed.',
          'Is the net above the free-shipping threshold?',
        ],
        explanation: `Work it through in order:

1. **Merge and sort**: TEE x2 = 39.98, BOOK = 24.95, so subtotal = **64.93**. Items are printed in SKU order, so Cookbook comes first.
2. **Promo** \`" save10 "\` is normalised to SAVE10: 10% of 64.93 = 6.493, rounded HALF_UP = 6.49.
3. **Gold tier** 5% of what is left: (64.93 - 6.49) x 0.05 = 2.922, which rounds to 2.92. Total discount **9.41**, net 55.52.
4. **Shipping**: net 55.52 >= 50, so **0.00**.
5. **Tax**: only the T-shirts are taxable. Their share of the net is 39.98 x 55.52 / 64.93 = 34.186, and x 7.25% = 2.4785, which rounds to **2.48**.
6. **Total** 55.52 + 0 + 2.48 = **58.00**. **Points**: int(55.52) = 55, doubled for gold = **110**.

The distractors are exactly the regressions a careless extraction introduces: tier discount on the full subtotal (-9.74), tax on the whole net (4.03), and the tier discount dropped (-6.49). Write these numbers into characterisation tests **before** you move code.`,
        timeLimitSec: 720,
        focusFile: 'shop/order_processor.py',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'Which "harmless" steps are not harmless?',
        prompt: 'While extracting `PriceCalculator` and `format_receipt`, which of these edits would **change observable behaviour**? Select all that apply.',
        options: [
          'Replacing `.quantize(CENT, ROUND_HALF_UP)` with `round(x, 2)`',
          'Checking the free-shipping threshold against `subtotal` instead of `net`',
          'Moving `self.used_promos.add(...)` above the stock/charge `try` block, "so all promo logic is together"',
          'Iterating `merged` in insertion order instead of `sorted(merged)` in the pricing loop',
          'Passing `items`, `subtotal`, `discount`, `shipping`, `tax`, `total` to a new `format_receipt` instead of building the strings inline',
          'Renaming the local variable `taxable_net` to `taxable_base`',
        ],
        correct: [0, 1, 2, 3],
        hints: [
          'Python\'s `round` on a Decimal uses banker\'s rounding (ROUND_HALF_EVEN).',
          'What happens to a promo code if the card is declined after the code was marked as used?',
        ],
        explanation: `- \`round(Decimal("0.125"), 2)\` is \`0.12\` (half-even), while \`ROUND_HALF_UP\` gives \`0.13\`: cents drift.
- The threshold is on \`net\` (after discounts). Using \`subtotal\` gives free shipping to carts that are below 50 after the promo.
- Today a declined payment leaves the promo unused, so the customer can retry. Moving the \`add\` up burns the code on failure. Ordering of side effects **is** behaviour.
- Item order controls the receipt line order (and the stock reservation order).
- A pure extraction with the same values, or a rename, cannot change anything observable.

Refactoring = changing structure while keeping behaviour. The only way to *know* behaviour is unchanged is characterisation tests written **before** you cut.`,
        timeLimitSec: 420,
        focusFile: 'shop/order_processor.py',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'The agent\'s extraction PR',
        prompt: 'An agent opened a PR that extracts the pricing code. This is the core of its `PriceCalculator.quote` (everything else in the PR was moved verbatim). Review it.',
        persona: 'agent-mode',
        request: 'Extract pricing from OrderProcessor.checkout into shop/pricing.py per docs/REFACTOR_PLAN.md.',
        aiReply: `Extracted and simplified a bit. Discounts are now computed together so they're easier to read:

\`\`\`python
promo = Decimal("0.00")
free_shipping = False
if code:
    kind, value = PROMOS[code]
    if kind == "pct":
        promo = (subtotal * value / 100).quantize(CENT, ROUND_HALF_UP)
    elif kind == "fixed":
        promo = min(value, subtotal)
    else:
        free_shipping = True
tier = (subtotal * TIER_DISCOUNT.get(customer.tier, Decimal("0"))).quantize(CENT, ROUND_HALF_UP)
discount = promo + tier
net = subtotal - discount
\`\`\`

All 14 existing tests pass ✅. I also reformatted 9 other files with black.`,
        options: [
          'Accept: it is the same arithmetic, just reorganised',
          'Reject: the tier discount is now computed on `subtotal` instead of `subtotal - promo`, so gold/silver customers who also use a promo get a bigger discount than before',
          'Reject: `min(value, subtotal)` should be `max`',
          'Reject: `quantize` must be applied to `discount`, not to each part',
        ],
        correct: 1,
        hints: ['In the original, what is `discount` at the moment the tier discount is computed?'],
        explanation:
          'Originally `discount += ((subtotal - discount) * tier_rate)`, so the tier percentage applies to the amount **after** the promo. The "simplified" version applies it to the full subtotal: for Ana (gold, SAVE10, subtotal 64.93) the tier part goes from 2.92 to 3.25 and every downstream number changes. "All existing tests pass" only shows the tests never combined a tier with a promo. Reformatting 9 unrelated files hides the one real change in a huge diff, which is the agent-mode anti-pattern to push back on. Ask for a small, verbatim move first, and simplify later in a separate PR backed by tests.',
        timeLimitSec: 360,
        focusFile: 'shop/order_processor.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'refactor',
        title: 'Do the refactor',
        prompt: `Implement \`docs/REFACTOR_PLAN.md\`:

1. Create \`shop/pricing.py\` with \`Quote\` and \`PriceCalculator(catalog).quote(customer, merged, code)\` (pure).
2. Create \`shop/receipt.py\` with \`format_receipt(order_id, quote, points_earned)\`.
3. Make \`OrderProcessor.checkout\` an orchestrator of **at most 40 lines** that uses them.

Hidden tests are characterisation tests: receipts, totals, emails, stock movements, points, promo usage and error behaviour must be **byte-for-byte identical** to today's. They also check that the new modules exist and agree with \`checkout\`.`,
        editable: ['shop/order_processor.py', 'shop/pricing.py', 'shop/receipt.py'],
        tests: [
          {
            path: 'tests/test_characterisation.py',
            content: `from decimal import Decimal

from shop.catalog import Catalog
from shop.fixtures import demo_catalog
from shop.models import Customer, Line, Product
from shop.notify import Outbox
from shop.order_processor import CheckoutError, OrderProcessor
from shop.payments import FakeGateway

GOLDEN = {'charges': ['58.00', '22.77', '6.49', '51.76', '52.99', '11.68'],
 'emails': [('ana@x.io', 'Your order ORD-00001'),
            ('bo@x.io', 'Your order ORD-00002'),
            ('cy@x.io', 'Your order ORD-00003'),
            ('di@x.io', 'Your order ORD-00004'),
            ('ed@x.io', 'Your order ORD-00005'),
            ('fa@x.io', 'Your order ORD-00006')],
 'points': {'c1': 110, 'c2': 15, 'c3': 0, 'c4': 49, 'c5': 45, 'c6': 8},
 'receipts': {'gold_ca_save10': ('ORD-00001',
                                 'Order ORD-00001\\n'
                                 '  Cookbook     x1     24.95\\n'
                                 '  T-shirt      x2     39.98\\n'
                                 '  Subtotal            64.93\\n'
                                 '  Discount            -9.41\\n'
                                 '  Shipping             0.00\\n'
                                 '  Tax                  2.48\\n'
                                 '  Total               58.00\\n'
                                 '  Points earned: 110'),
              'gold_ny_halfcent': ('ORD-00006',
                                   'Order ORD-00006\\n'
                                   '  Pen          x5      5.25\\n'
                                   '  Subtotal             5.25\\n'
                                   '  Discount            -0.26\\n'
                                   '  Shipping             6.49\\n'
                                   '  Tax                  0.20\\n'
                                   '  Total               11.68\\n'
                                   '  Points earned: 8'),
              'silver_or_fiveoff': ('ORD-00003',
                                    'Order ORD-00003\\n'
                                    '  Pen          x2      2.10\\n'
                                    '  Subtotal             2.10\\n'
                                    '  Discount            -2.10\\n'
                                    '  Shipping             6.49\\n'
                                    '  Tax                  0.00\\n'
                                    '  Total                6.49\\n'
                                    '  Points earned: 0'),
              'std_ca_shipfree': ('ORD-00004',
                                  'Order ORD-00004\\n'
                                  '  Cookbook     x1     24.95\\n'
                                  '  Mug          x2     25.00\\n'
                                  '  Subtotal            49.95\\n'
                                  '  Shipping             0.00\\n'
                                  '  Tax                  1.81\\n'
                                  '  Total               51.76\\n'
                                  '  Points earned: 49'),
              'std_ny_small': ('ORD-00002',
                               'Order ORD-00002\\n'
                               '  Mug          x1     12.50\\n'
                               '  Pen          x3      3.15\\n'
                               '  Subtotal            15.65\\n'
                               '  Shipping             6.49\\n'
                               '  Tax                  0.63\\n'
                               '  Total               22.77\\n'
                               '  Points earned: 15'),
              'std_tx_threshold': ('ORD-00005',
                                   'Order ORD-00005\\n'
                                   '  Mug          x4     50.00\\n'
                                   '  Subtotal            50.00\\n'
                                   '  Discount            -5.00\\n'
                                   '  Shipping             7.99\\n'
                                   '  Tax                  0.00\\n'
                                   '  Total               52.99\\n'
                                   '  Points earned: 45')},
 'stock': {'BOOK': 0, 'MUG': 3, 'PEN': 90, 'TEE': 8}}


def make(decline=False, catalog=None):
    cat = catalog or demo_catalog()
    gw = FakeGateway(decline=decline)
    box = Outbox()
    return OrderProcessor(cat, gw, box), cat, gw, box


SCENARIOS = [
    ("gold_ca_save10", Customer("c1", "ana@x.io", "CA", "gold"), [("TEE", 1), ("BOOK", 1), ("TEE", 1)], " save10 "),
    ("std_ny_small", Customer("c2", "bo@x.io", "NY"), [("PEN", 3), ("MUG", 1)], None),
    ("silver_or_fiveoff", Customer("c3", "cy@x.io", "OR", "silver"), [("PEN", 2)], "FIVEOFF"),
    ("std_ca_shipfree", Customer("c4", "di@x.io", "CA"), [("BOOK", 1), ("MUG", 2)], "shipfree"),
    ("std_tx_threshold", Customer("c5", "ed@x.io", "TX"), [("MUG", 4)], "SAVE10"),
    ("gold_ny_halfcent", Customer("c6", "fa@x.io", "NY", "gold"), [("PEN", 5)], None),
]


def test_golden_receipts_and_side_effects():
    proc, cat, gw, box = make()
    got = {}
    for name, cust, lines, code in SCENARIOS:
        oid, receipt = proc.checkout(cust, [Line(s, q) for s, q in lines], promo_code=code)
        got[name] = (oid, receipt)
    assert got == GOLDEN["receipts"]
    assert [str(a) for _, a in gw.charges] == GOLDEN["charges"]
    assert proc.points == GOLDEN["points"]
    assert cat.stock == GOLDEN["stock"]
    assert [(t, s) for t, s, _ in box.sent] == GOLDEN["emails"]
    assert [b for _, _, b in box.sent] == [GOLDEN["receipts"][name][1] for name, *_ in SCENARIOS]
    assert [o["total"] for o in proc.orders] == [Decimal(c) for c in GOLDEN["charges"]]


def test_promo_single_use_and_normalised():
    proc, *_ = make()
    c = Customer("c1", "a@x.io", "CA")
    proc.checkout(c, [Line("MUG", 1)], promo_code="Save10")
    try:
        proc.checkout(c, [Line("MUG", 1)], promo_code="  SAVE10")
        assert False
    except CheckoutError as e:
        assert str(e) == "promo already used"
    proc.checkout(Customer("c9", "z@x.io", "CA"), [Line("MUG", 1)], promo_code="save10")


def test_declined_payment_releases_stock_and_keeps_promo():
    proc, cat, gw, box = make(decline=True)
    c = Customer("c1", "a@x.io", "CA")
    try:
        proc.checkout(c, [Line("TEE", 2), Line("MUG", 1)], promo_code="SAVE10")
        assert False
    except CheckoutError as e:
        assert str(e) == "card declined"
    assert cat.log == [("reserve", "MUG", 1), ("reserve", "TEE", 2), ("release", "MUG", 1), ("release", "TEE", 2)]
    assert cat.stock["TEE"] == 10 and cat.stock["MUG"] == 10
    assert box.sent == [] and proc.points == {} and proc.orders == []
    gw.decline = False
    proc.checkout(c, [Line("TEE", 2)], promo_code="SAVE10")


def test_out_of_stock_partial_release():
    proc, cat, gw, _ = make()
    try:
        proc.checkout(Customer("c1", "a@x.io", "CA"), [Line("BOOK", 3), Line("MUG", 1)])
        assert False
    except CheckoutError as e:
        assert str(e) == "out of stock: BOOK"
    assert cat.log == []
    assert gw.charges == []


def test_validation_errors():
    proc, *_ = make()
    c = Customer("c1", "a@x.io", "CA")
    for lines, code, msg in [
        ([], None, "empty cart"),
        ([Line("MUG", 0)], None, "bad qty for MUG"),
        ([Line("MUG", 1)], "BOGUS", "unknown promo BOGUS"),
    ]:
        try:
            proc.checkout(c, lines, promo_code=code)
            assert False
        except CheckoutError as e:
            assert str(e) == msg


def test_fixed_promo_larger_than_subtotal():
    cat = Catalog([Product("GUM", "Gum", Decimal("0.99"), Decimal("0.01"))], {"GUM": 5})
    proc, *_ = make(catalog=cat)
    oid, receipt = proc.checkout(Customer("c1", "a@x.io", "NY"), [Line("GUM", 2)], promo_code="fiveoff")
    assert receipt.splitlines()[2:] == [
        "  Subtotal             1.98",
        "  Discount            -1.98",
        "  Shipping             6.49",
        "  Tax                  0.00",
        "  Total                6.49",
        "  Points earned: 0",
    ]
`,
          },
          {
            path: 'tests/test_structure.py',
            content: `import inspect
from decimal import Decimal

from shop.fixtures import demo_catalog
from shop.models import Customer, Line
from shop.notify import Outbox
from shop.order_processor import OrderProcessor
from shop.payments import FakeGateway


def test_pricing_module_is_pure_and_agrees_with_checkout():
    from shop.pricing import PriceCalculator, Quote

    cat = demo_catalog()
    calc = PriceCalculator(cat)
    ana = Customer("c1", "ana@x.io", "CA", "gold")
    q = calc.quote(ana, {"TEE": 2, "BOOK": 1}, "SAVE10")
    assert isinstance(q, Quote)
    assert cat.log == [] and cat.stock["TEE"] == 10
    proc = OrderProcessor(demo_catalog(), FakeGateway(), Outbox())
    _, receipt = proc.checkout(ana, [Line("TEE", 2), Line("BOOK", 1)], promo_code="save10")
    assert proc.orders[0]["total"] == q.total
    assert q.items == [("Cookbook", 1, Decimal("24.95")), ("T-shirt", 2, Decimal("39.98"))]
    assert q.net == q.subtotal - q.discount
    assert q.total == q.net + q.shipping + q.tax


def test_receipt_module_reproduces_receipt():
    from shop.pricing import PriceCalculator
    from shop.receipt import format_receipt

    ana = Customer("c1", "ana@x.io", "CA", "gold")
    q = PriceCalculator(demo_catalog()).quote(ana, {"TEE": 2, "BOOK": 1}, "SAVE10")
    proc = OrderProcessor(demo_catalog(), FakeGateway(), Outbox())
    oid, receipt = proc.checkout(ana, [Line("TEE", 2), Line("BOOK", 1)], promo_code="save10")
    assert format_receipt(oid, q, proc.points["c1"]) == receipt


def test_checkout_is_an_orchestrator():
    src = inspect.getsource(OrderProcessor.checkout)
    assert len(src.splitlines()) <= 40, "checkout is %d lines" % len(src.splitlines())
    assert "PriceCalculator" in inspect.getsource(inspect.getmodule(OrderProcessor)) or "quote(" in src
`,
          },
        ],
        solution: {
          'shop/pricing.py': `from dataclasses import dataclass, field
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
TAX_RATES = {"CA": Decimal("0.0725"), "NY": Decimal("0.04"), "OR": Decimal("0")}
PROMOS = {
    "SAVE10": ("pct", Decimal("10")),
    "FIVEOFF": ("fixed", Decimal("5.00")),
    "SHIPFREE": ("ship", None),
}
TIER_DISCOUNT = {"gold": Decimal("0.05"), "silver": Decimal("0.02")}
FREE_SHIPPING_OVER = Decimal("50.00")
BASE_SHIPPING = Decimal("4.99")
PER_KG = Decimal("1.50")


@dataclass
class Quote:
    items: list = field(default_factory=list)
    subtotal: Decimal = Decimal("0")
    discount: Decimal = Decimal("0.00")
    net: Decimal = Decimal("0")
    shipping: Decimal = Decimal("0.00")
    tax: Decimal = Decimal("0.00")
    total: Decimal = Decimal("0")


class PriceCalculator:
    def __init__(self, catalog):
        self.catalog = catalog

    def quote(self, customer, merged, code):
        q = Quote()
        taxable_subtotal = Decimal("0")
        weight = Decimal("0")
        for sku in sorted(merged):
            p = self.catalog.product(sku)
            qty = merged[sku]
            line_total = (p.price * qty).quantize(CENT, ROUND_HALF_UP)
            q.items.append((p.name, qty, line_total))
            q.subtotal += line_total
            weight += p.weight_kg * qty
            if p.taxable:
                taxable_subtotal += line_total
        free_shipping = self._apply_promo(q, code)
        tier_rate = TIER_DISCOUNT.get(customer.tier, Decimal("0"))
        q.discount += ((q.subtotal - q.discount) * tier_rate).quantize(CENT, ROUND_HALF_UP)
        q.net = q.subtotal - q.discount
        if free_shipping or q.net >= FREE_SHIPPING_OVER:
            q.shipping = Decimal("0.00")
        else:
            q.shipping = BASE_SHIPPING + PER_KG * weight.to_integral_value(rounding=ROUND_CEILING)
        # discounts reduce the taxable base proportionally
        taxable_net = taxable_subtotal * q.net / q.subtotal if q.subtotal else Decimal("0")
        q.tax = (taxable_net * TAX_RATES.get(customer.region, Decimal("0"))).quantize(CENT, ROUND_HALF_UP)
        q.total = q.net + q.shipping + q.tax
        return q

    @staticmethod
    def _apply_promo(q, code):
        """Sets q.discount for the promo; returns True if it grants free shipping."""
        if not code:
            return False
        kind, value = PROMOS[code]
        if kind == "pct":
            q.discount = (q.subtotal * value / 100).quantize(CENT, ROUND_HALF_UP)
        elif kind == "fixed":
            q.discount = min(value, q.subtotal)
        else:
            return True
        return False
`,
          'shop/receipt.py': `def format_receipt(order_id, quote, points_earned):
    out = ["Order " + order_id]
    for name, qty, line_total in quote.items:
        out.append("  %-12s x%-2d %8s" % (name, qty, line_total))
    out.append("  %-16s %8s" % ("Subtotal", quote.subtotal))
    if quote.discount > 0:
        out.append("  %-16s %8s" % ("Discount", -quote.discount))
    out.append("  %-16s %8s" % ("Shipping", quote.shipping))
    out.append("  %-16s %8s" % ("Tax", quote.tax))
    out.append("  %-16s %8s" % ("Total", quote.total))
    out.append("  Points earned: %d" % points_earned)
    return "\\n".join(out)
`,
          'shop/order_processor.py': `from shop.pricing import PROMOS, PriceCalculator
from shop.receipt import format_receipt


class CheckoutError(Exception):
    pass


class OrderProcessor:
    def __init__(self, catalog, gateway, outbox):
        self.catalog = catalog
        self.gateway = gateway
        self.outbox = outbox
        self.pricing = PriceCalculator(catalog)
        self.used_promos = set()
        self.points = {}
        self.orders = []
        self._seq = 0

    def checkout(self, customer, lines, promo_code=None):
        merged, code = self._validate(customer, lines, promo_code)
        quote = self.pricing.quote(customer, merged, code)
        charge_id = self._reserve_and_charge(customer, merged, quote.total)
        if code:
            self.used_promos.add((customer.id, code))
        earned = int(quote.net)  # 1 point per whole currency unit, after discounts, before tax
        if customer.tier == "gold":
            earned *= 2
        self.points[customer.id] = self.points.get(customer.id, 0) + earned
        self._seq += 1
        order_id = "ORD-%05d" % self._seq
        receipt = format_receipt(order_id, quote, earned)
        self.outbox.send(customer.email, "Your order " + order_id, receipt)
        self.orders.append({"id": order_id, "customer": customer.id, "total": quote.total, "charge": charge_id})
        return order_id, receipt

    def _validate(self, customer, lines, promo_code):
        if not lines:
            raise CheckoutError("empty cart")
        merged = {}
        for line in lines:
            if line.qty <= 0:
                raise CheckoutError("bad qty for " + line.sku)
            merged[line.sku] = merged.get(line.sku, 0) + line.qty
        code = promo_code.strip().upper() if promo_code else None
        if code and code not in PROMOS:
            raise CheckoutError("unknown promo " + code)
        if code and (customer.id, code) in self.used_promos:
            raise CheckoutError("promo already used")
        return merged, code

    def _reserve_and_charge(self, customer, merged, total):
        reserved = []
        try:
            for sku in sorted(merged):
                self.catalog.reserve(sku, merged[sku])
                reserved.append(sku)
            return self.gateway.charge(customer.id, total)
        except Exception as e:
            for sku in reserved:
                self.catalog.release(sku, merged[sku])
            raise CheckoutError(str(e))
`,
        },
        hints: [
          'Move code **verbatim** first: pricing block -> `PriceCalculator.quote`, receipt block -> `format_receipt`. Simplify nothing yet.',
          'Keep `sorted(merged)` in both the pricing loop and the reservation loop, the promo bookkeeping **after** a successful charge, and the exact `%`-format strings.',
          'Watch the line budget: `_validate` and `_reserve_and_charge` helpers make the orchestrator short without changing order.',
        ],
        explanation: `A safe extraction works like this:
1. **Characterise**: the golden tests pin receipts, charges, points, stock movements, emails and error messages.
2. **Move verbatim**: the pricing block becomes \`PriceCalculator.quote\` returning a \`Quote\`, and the receipt block becomes \`format_receipt\`. The constants move with the code that uses them. \`PROMOS\` is re-imported for validation, so there is one source of truth.
3. **Keep side-effect order**: validate -> quote (pure) -> reserve -> charge -> promo/points/seq -> receipt -> email -> order record.

Things that look like cleanups but are behaviour changes: \`round()\` instead of HALF_UP quantize, tier discount on the wrong base, threshold on \`subtotal\`, marking promos before payment, dropping \`sorted\`, re-ordering the reserve loop (it changes \`catalog.log\` and the release order).

Notice that the structural tests check *agreement* (\`format_receipt(oid, quote, points) == receipt\`) rather than implementation details. That keeps the refactor honest without locking in one exact design.`,
        timeLimitSec: 2100,
        focusFile: 'shop/order_processor.py',
      },
    ],
  },
  // ───────────────────────────── 17. Java bank transfer deadlock (Java) ─────────────────────────────
  {
    id: 'l4-a-java-transfer-deadlock',
    title: 'Payroll Night Freeze',
    level: 4,
    rating: 2450,
    lang: 'java',
    domain: 'concurrency',
    companies: ['jpmorgan', 'goldman', 'blackrock', 'citadel'],
    tags: ['deadlock', 'lock-ordering', 'synchronized', 'thread-dump', 'java'],
    summary: 'At 02:00 the payroll batch and the refund workers froze together. Read the thread dump, find the cycle, choose a fix that actually holds.',
    context: `You are on the **core banking** team. Last night the payroll batch (\`PayrollJob\`, 8 worker threads) and the refund workers ran at the same time and the JVM stopped making progress: CPU at 0%, no exceptions, health checks timing out. Ops captured a thread dump before restarting (\`docs/INCIDENT.md\`).

Each money movement goes through \`TransferService.transfer\`. Account ids are unique \`long\`s assigned by the database.`,
    persona: 'helpful-senior',
    files: [
      {
        path: 'docs/INCIDENT.md',
        language: 'markdown',
        content: `# INC-2207: payroll freeze

02:00:00 PayrollJob starts (employer account -> employees)
02:00:01 RefundWorker starts processing refunds (employees -> employer, for expense corrections)
02:00:03 throughput drops to 0. No errors.

jstack excerpt:

    "payroll-worker-3" #23 prio=5 os_prio=31 tid=0x... BLOCKED
       java.lang.Thread.State: BLOCKED (on object monitor)
        at bank.TransferService.transfer(TransferService.java:19)
        - waiting to lock <0x000000076b0a1f20> (a bank.Account)
        - locked <0x000000076b0a1e10> (a bank.Account)
        at bank.PayrollJob.lambda$run$0(PayrollJob.java:23)

    "refund-worker-1" #31 prio=5 os_prio=31 tid=0x... BLOCKED
       java.lang.Thread.State: BLOCKED (on object monitor)
        at bank.TransferService.transfer(TransferService.java:19)
        - waiting to lock <0x000000076b0a1e10> (a bank.Account)
        - locked <0x000000076b0a1f20> (a bank.Account)
        at bank.RefundWorker.process(RefundWorker.java:17)

    Found one Java-level deadlock:
    =============================
    "payroll-worker-3": waiting to lock monitor 0x...1f20 (object 0x000000076b0a1f20, a bank.Account),
      which is held by "refund-worker-1"
    "refund-worker-1": waiting to lock monitor 0x...1e10 (object 0x000000076b0a1e10, a bank.Account),
      which is held by "payroll-worker-3"

Heap inspection: 0x...1e10 is Account#1 (employer), 0x...1f20 is Account#7 (an employee).
`,
      },
      {
        path: 'src/bank/InsufficientFundsException.java',
        content: `package bank;

public class InsufficientFundsException extends RuntimeException {
    public InsufficientFundsException(long accountId, long needed, long available) {
        super("account " + accountId + ": needs " + needed + ", has " + available);
    }
}
`,
      },
      {
        path: 'src/bank/Account.java',
        content: `package bank;

public final class Account {
    private final long id;
    private final String owner;
    private long balanceCents;

    public Account(long id, String owner, long openingCents) {
        this.id = id;
        this.owner = owner;
        this.balanceCents = openingCents;
    }

    public long getId() {
        return id;
    }

    public String getOwner() {
        return owner;
    }

    /** Caller must hold this account's monitor. */
    long balance() {
        return balanceCents;
    }

    /** Caller must hold this account's monitor. */
    void debit(long cents) {
        if (cents > balanceCents) {
            throw new InsufficientFundsException(id, cents, balanceCents);
        }
        balanceCents -= cents;
    }

    /** Caller must hold this account's monitor. */
    void credit(long cents) {
        balanceCents += cents;
    }

    @Override
    public String toString() {
        return owner + "#" + id + "=" + balanceCents;
    }
}
`,
      },
      {
        path: 'src/bank/AuditLog.java',
        content: `package bank;

import java.util.ArrayList;
import java.util.List;

public class AuditLog {
    private final List<String> entries = new ArrayList<>();

    public synchronized void record(long fromId, long toId, long cents) {
        entries.add(fromId + "->" + toId + ":" + cents);
    }

    public synchronized List<String> entries() {
        return new ArrayList<>(entries);
    }
}
`,
      },
      {
        path: 'src/bank/TransferService.java',
        content: `package bank;

public class TransferService {
    private final AuditLog audit;

    public TransferService(AuditLog audit) {
        this.audit = audit;
    }

    /**
     * Moves money atomically: both balances change together or not at all.
     * Safe to call from many threads.
     */
    public void transfer(Account from, Account to, long cents) {
        if (cents <= 0) {
            throw new IllegalArgumentException("amount must be positive");
        }
        synchronized (from) {
            synchronized (to) {
                from.debit(cents);
                to.credit(cents);
            }
        }
        audit.record(from.getId(), to.getId(), cents);
    }

    /** Consistent snapshot of several balances. */
    public long totalOf(Account... accounts) {
        long total = 0;
        for (Account a : accounts) {
            synchronized (a) {
                total += a.balance();
            }
        }
        return total;
    }
}
`,
      },
      {
        path: 'src/bank/PayrollJob.java',
        content: `package bank;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class PayrollJob {
    private final TransferService transfers;
    private final Account employer;

    public PayrollJob(TransferService transfers, Account employer) {
        this.transfers = transfers;
        this.employer = employer;
    }

    /** Pays every employee from the employer account using 8 worker threads. */
    public void run(List<Account> employees, long salaryCents) throws InterruptedException {
        ExecutorService pool = Executors.newFixedThreadPool(8);
        for (Account e : employees) {
            pool.submit(() -> {
                // employer -> employee
                transfers.transfer(employer, e, salaryCents);
            });
        }
        pool.shutdown();
        pool.awaitTermination(1, TimeUnit.HOURS);
    }
}
`,
      },
      {
        path: 'src/bank/RefundWorker.java',
        content: `package bank;

public class RefundWorker {
    private final TransferService transfers;
    private final Account employer;

    public RefundWorker(TransferService transfers, Account employer) {
        this.transfers = transfers;
        this.employer = employer;
    }

    /** Expense correction: the employee pays an over-reimbursement back. */
    public void process(Account employee, long cents) {
        if (cents <= 0) {
            return;
        }
        transfers.transfer(employee, employer, cents);
    }
}
`,
      },
      {
        path: 'src/bank/Main.java',
        content: `package bank;

public class Main {
    public static void main(String[] args) {
        AuditLog audit = new AuditLog();
        TransferService svc = new TransferService(audit);
        Account alice = new Account(1, "alice", 10_000);
        Account bob = new Account(2, "bob", 5_000);
        Account carol = new Account(3, "carol", 0);

        svc.transfer(alice, bob, 2_500);
        try {
            svc.transfer(carol, alice, 1);
        } catch (InsufficientFundsException e) {
            System.out.println("rejected: " + e.getMessage());
        }
        svc.transfer(bob, bob, 100);
        svc.transfer(bob, carol, 7_500);

        System.out.println(alice + " " + bob + " " + carol);
        System.out.println(audit.entries().size() + " " + svc.totalOf(alice, bob, carol));
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Single-threaded sanity check',
        prompt: 'Before touching concurrency, make sure you understand the service on one thread. What does `bank.Main` print? (Watch the self-transfer.)',
        entry: 'src/bank/Main.java',
        answer: 'rejected: account 3: needs 1, has 0\nalice#1=7500 bob#2=0 carol#3=7500\n3 15000',
        options: [
          'rejected: account 3: needs 1, has 0\nalice#1=7500 bob#2=0 carol#3=7500\n3 15000',
          'rejected: account 3: needs 1, has 0\nalice#1=7500 bob#2=0 carol#3=7500\n4 15000',
          'rejected: account 3: needs 1, has 0\n(then hangs forever: bob -> bob deadlocks on its own monitor)',
          'rejected: account 3: needs 1, has 0\nalice#1=7500 bob#2=-100 carol#3=7500\n3 14900',
          'alice#1=7499 bob#2=0 carol#3=7501\n4 15000',
        ],
        hints: [
          'Java intrinsic locks (`synchronized`) are **reentrant**: the thread that holds a monitor can enter it again.',
          'Where is `audit.record` called relative to the code that can throw?',
        ],
        explanation:
          'alice -> bob 2500: 7500 / 7500. carol -> alice 1 throws inside the locks *before* `audit.record`, so it is not audited and nothing moves. bob -> bob: the same thread enters `synchronized (bob)` twice, which is fine because monitors are reentrant. It debits and credits the same account (net 0) and **is** audited. bob -> carol 7500 empties bob. Audit has 3 entries, and money is conserved: 15000. One thread can never deadlock on monitors it already holds. Deadlock needs **two** threads waiting on each other.',
        timeLimitSec: 420,
        focusFile: 'src/bank/TransferService.java',
      },
      {
        id: 's2',
        kind: 'trace',
        title: 'Read the thread dump',
        prompt: 'Using `docs/INCIDENT.md`, order the events that produced the freeze.',
        items: [
          'payroll-worker-3 calls transfer(employer#1, employee#7) and locks Account#1 (`from`)',
          'refund-worker-1 calls transfer(employee#7, employer#1) and locks Account#7 (`from`)',
          'payroll-worker-3 tries to lock Account#7 (`to`) and blocks: refund-worker-1 holds it',
          'refund-worker-1 tries to lock Account#1 (`to`) and blocks: payroll-worker-3 holds it',
          'Every other payroll worker blocks on Account#1, held by payroll-worker-3',
          'Throughput drops to 0 with no exception and no CPU use',
        ],
        hints: ['In the dump, "locked" is what a thread holds and "waiting to lock" is what it wants.', 'Who is `from` and who is `to` in each call?'],
        explanation:
          'The classic **lock-order inversion**: one thread locks A then B, the other locks B then A. Each holds what the other wants, which is a cycle in the wait-for graph. All 8 payroll workers need the employer monitor first, so once one of them is stuck the whole pool stops. BLOCKED threads use no CPU, which is why it looks like a "freeze" and not a crash. The thread dump\'s "Found one Java-level deadlock" section does the cycle detection for you. Learn to read it.',
        timeLimitSec: 360,
        focusFile: 'docs/INCIDENT.md',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Point at the cause',
        prompt: 'Click the line where the lock order is decided by the **caller\'s argument order**, then choose the root cause.',
        file: 'src/bank/TransferService.java',
        lines: [18, 19],
        options: [
          'Monitors are acquired in argument order (`from` then `to`), so opposite-direction transfers between the same two accounts lock in opposite orders and can deadlock',
          '`synchronized` on a `final` class is not allowed to nest',
          '`audit.record` is called outside the locks, so the audit can be out of order',
          '`debit` should be called after `credit` to avoid negative balances',
        ],
        correct: 0,
        hints: ['Is there one global order in which any two accounts are always locked?'],
        explanation:
          'Lines 18-19 take the monitors in whatever order the caller passed the accounts. For a deadlock you need: mutual exclusion, hold-and-wait, no preemption, and **circular wait**. Imposing a single global order on lock acquisition (e.g. by unique account id) removes circular wait, so no cycle can form. The audit being outside the lock affects audit ordering, not liveness. Note the line numbers in the jstack (`TransferService.java:19`, the inner `synchronized`) point right here.',
        timeLimitSec: 300,
        focusFile: 'src/bank/TransferService.java',
      },
      {
        id: 's4',
        kind: 'mcq',
        title: 'Which fixes really prevent the deadlock?',
        prompt: 'Select every change that **guarantees** `transfer` can no longer deadlock (with any number of threads and any mix of directions), while keeping each transfer atomic.',
        options: [
          'Lock the account with the smaller `getId()` first, then the other one',
          'Make `balanceCents` `volatile` and remove the `synchronized` blocks',
          'Use one global lock (e.g. `synchronized (TransferService.class)`) around the debit/credit',
          'Use `ReentrantLock.tryLock(timeout)` on both, and if the second fails release the first, back off for a random delay, and retry',
          'Lock `from` and `to` in the order of `System.identityHashCode`',
          'Swap the nesting so `to` is locked before `from`',
        ],
        correct: [0, 2, 3],
        hints: [
          'Does the option remove circular wait, or just make it less likely?',
          'Can two distinct objects have the same identity hash code?',
        ],
        explanation: `- **Order by unique id**: a total order, so no cycle can form. This is the standard fix.
- **Global lock**: trivially deadlock-free and atomic, at the cost of serialising all transfers (could be fine for payroll volumes).
- **tryLock + release + random backoff**: no thread ever waits while holding a lock forever, so there is no deadlock. Random backoff makes livelock very unlikely, but this is more complex to get right.
- \`volatile\` gives visibility, not atomicity: two concurrent debits can both pass the balance check.
- \`identityHashCode\` is **not unique**: collisions are rare but real, and then the order is again decided by argument order. The JCIP book's version needs a third "tie-breaker" lock for that case.
- Swapping the nesting just mirrors the problem: the inversion still happens for opposite directions.`,
        timeLimitSec: 480,
      },
      {
        id: 's5',
        kind: 'review-ai',
        title: 'Review the hot-fix',
        prompt: 'It is 03:00 and the assistant proposes this hot-fix. Review it.',
        persona: 'helpful-senior',
        request: 'Fix the deadlock in TransferService.transfer with a minimal change.',
        aiReply: `Impose a global lock order by account id:

\`\`\`java
public void transfer(Account from, Account to, long cents) {
    if (cents <= 0) {
        throw new IllegalArgumentException("amount must be positive");
    }
    Account first = from.getId() < to.getId() ? from : to;
    Account second = first == from ? to : from;
    synchronized (first) {
        synchronized (second) {
            from.debit(cents);
            to.credit(cents);
        }
    }
    audit.record(from.getId(), to.getId(), cents);
}
\`\`\`

Debit/credit still use \`from\`/\`to\`, so the direction of the money is unchanged. Self-transfers lock the same monitor twice, which is fine because monitors are reentrant.`,
        options: [
          'Accept: ids are unique so this is a total order, money still moves from `from` to `to`, and self-transfers are safe',
          'Reject: when `from == to`, `first == from` is true so `second` is `to`, and locking it twice deadlocks',
          'Reject: it must lock in descending id order to match the database',
          'Reject: `totalOf` must also take locks in id order, or it can deadlock with this code',
        ],
        correct: 0,
        hints: ['`totalOf` takes one monitor at a time. Can a thread that holds at most one lock be part of a cycle?'],
        explanation:
          'This is correct and minimal. Unique ids give a total order. Only the *locking* order changes, not the debit/credit direction. For self-transfers `first == second == from`, and re-entering a monitor the thread already holds is allowed. `totalOf` never holds more than one monitor at a time (it releases each before taking the next), so it cannot be part of a wait cycle. Ascending vs descending does not matter as long as **every** path uses the same order. The follow-up is to make sure any future code path that locks two accounts goes through one helper, so the ordering rule cannot be bypassed.',
        timeLimitSec: 360,
        focusFile: 'src/bank/TransferService.java',
      },
    ],
  },
  // ───────────────────────────── 18. Java stream collectors grouping bug (Java) ─────────────────────────────
  {
    id: 'l4-a-java-stream-grouping',
    title: 'The Desk With Negative Notional',
    level: 4,
    rating: 1900,
    lang: 'java',
    domain: 'risk',
    companies: ['blackrock', 'jpmorgan', 'goldman', 'two-sigma'],
    tags: ['java-streams', 'collectors', 'integer-overflow', 'toMap', 'groupingBy'],
    summary: 'The end-of-day risk report shows a negative notional for RATES, and the "latest trade per trader" view crashes on busy days.',
    context: `You are on the **risk reporting** team. \`DeskReport\` turns the day's trades into the end-of-day summary that goes to the risk committee. It worked fine in the pilot, which used one small desk.

Today:
- The RATES line shows a **negative** total notional.
- The new "latest trade per trader" panel crashes whenever a trader has done more than one trade.

Notionals are stored as \`long\` cents. A single trade is always below $20M.`,
    persona: 'helpful-senior',
    files: [
      {
        path: 'docs/REPORT_SPEC.md',
        language: 'markdown',
        content: `# EOD desk report

1. Per desk, in alphabetical order: total notional (exact, in cents) and the number of trades.
2. Latest trade per trader: the trade with the highest \`seq\` for each trader, traders in alphabetical order.
`,
      },
      {
        path: 'src/trading/Trade.java',
        content: `package trading;

public record Trade(String id, String trader, String desk, String symbol, long notionalCents, int seq) {
}
`,
      },
      {
        path: 'src/trading/TradeRepository.java',
        content: `package trading;

import java.util.List;

public final class TradeRepository {
    private TradeRepository() {
    }

    public static List<Trade> today() {
        return List.of(
                new Trade("T1", "alice", "RATES", "UST10Y", 1_200_000_000L, 1),
                new Trade("T2", "bob", "FX", "EURUSD", 250_000_000L, 2),
                new Trade("T3", "alice", "RATES", "UST2Y", 900_000_000L, 3),
                new Trade("T4", "carol", "EQ", "AAPL", 2_000_000_000L, 4),
                new Trade("T5", "dan", "RATES", "BUND", 300_000_000L, 5),
                new Trade("T6", "bob", "FX", "USDJPY", 50_000_000L, 6));
    }
}
`,
      },
      {
        path: 'src/trading/DeskReport.java',
        content: `package trading;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

public final class DeskReport {
    private DeskReport() {
    }

    /** Total notional per desk, desks in alphabetical order. */
    public static Map<String, Integer> notionalByDesk(List<Trade> trades) {
        return trades.stream()
                .collect(Collectors.groupingBy(
                        Trade::desk,
                        TreeMap::new,
                        Collectors.summingInt(t -> Math.toIntExact(t.notionalCents()))));
    }

    /** Number of trades per desk, desks in alphabetical order. */
    public static Map<String, Long> tradeCountByDesk(List<Trade> trades) {
        return trades.stream()
                .collect(Collectors.groupingBy(Trade::desk, TreeMap::new, Collectors.counting()));
    }

    /** Latest trade (highest seq) per trader. */
    public static Map<String, Trade> latestByTrader(List<Trade> trades) {
        return trades.stream()
                .collect(Collectors.toMap(Trade::trader, t -> t));
    }
}
`,
      },
      {
        path: 'src/trading/ReportPrinter.java',
        content: `package trading;

import java.util.Map;

public final class ReportPrinter {
    private ReportPrinter() {
    }

    public static void printDesks(Map<String, ? extends Number> notional, Map<String, Long> counts) {
        for (Map.Entry<String, ? extends Number> e : notional.entrySet()) {
            System.out.println(e.getKey() + " " + e.getValue() + " (" + counts.get(e.getKey()) + ")");
        }
    }
}
`,
      },
      {
        path: 'src/trading/Main.java',
        content: `package trading;

import java.util.List;

public class Main {
    public static void main(String[] args) {
        List<Trade> trades = TradeRepository.today();
        ReportPrinter.printDesks(DeskReport.notionalByDesk(trades), DeskReport.tradeCountByDesk(trades));
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Reproduce the report',
        prompt: 'What does `trading.Main` print?',
        entry: 'src/trading/Main.java',
        answer: 'EQ 2000000000 (1)\nFX 300000000 (2)\nRATES -1894967296 (3)',
        options: [
          'EQ 2000000000 (1)\nFX 300000000 (2)\nRATES -1894967296 (3)',
          'EQ 2000000000 (1)\nFX 300000000 (2)\nRATES 2400000000 (3)',
          'Exception in thread "main" java.lang.ArithmeticException: integer overflow',
          'RATES -1894967296 (3)\nFX 300000000 (2)\nEQ 2000000000 (1)',
          'EQ 2000000000 (1)\nFX 300000000 (2)\nRATES 2147483647 (3)',
        ],
        hints: [
          '`Math.toIntExact` checks each **individual** value. Does any single trade exceed `Integer.MAX_VALUE` (2,147,483,647)?',
          '`summingInt` adds in `int` arithmetic, which wraps silently. 2,400,000,000 - 2^32 = ?',
        ],
        explanation:
          'Every individual notional fits in an `int`, so `Math.toIntExact` never throws. But `summingInt` keeps an **int** running total: 1,200,000,000 + 900,000,000 + 300,000,000 = 2,400,000,000 > 2,147,483,647, which wraps to 2,400,000,000 - 4,294,967,296 = **-1,894,967,296**. No exception, just a wrong number. `TreeMap::new` keeps desks alphabetical. The guard was on the wrong thing: overflow happens in the **aggregate**, not the elements.',
        timeLimitSec: 420,
        focusFile: 'src/trading/DeskReport.java',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Click the overflow',
        prompt: 'Click the line responsible for the negative RATES total and pick the root cause.',
        file: 'src/trading/DeskReport.java',
        lines: [18],
        options: [
          '`summingInt` accumulates in a 32-bit `int`; the sum of several in-range notionals overflows silently. Use `summingLong(Trade::notionalCents)` with `Map<String, Long>`',
          '`Math.toIntExact` rounds large values down',
          '`TreeMap::new` reorders values and mixes up desks',
          '`groupingBy` with a map factory drops duplicate desks',
        ],
        correct: 0,
        hints: ['What type is the accumulator inside `summingInt`?'],
        explanation:
          '`Collectors.summingInt` stores its running total in an `int[]` and uses plain `+`, so it never checks for overflow. The data is already `long`. Narrowing it to `int` and widening back to report is pure risk. `summingLong` (or `Collectors.reducing(0L, Trade::notionalCents, Math::addExact)` if you want overflow to *throw*) fixes it. For money, prefer exact integer types or `BigDecimal`, never `summingDouble`.',
        timeLimitSec: 240,
        focusFile: 'src/trading/DeskReport.java',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'What does latestByTrader do today?',
        prompt: 'What happens when `DeskReport.latestByTrader(TradeRepository.today())` is called?',
        options: [
          'It throws `IllegalStateException` ("Duplicate key alice ..."), because the two-argument `toMap` has no merge function',
          'It returns a `HashMap` where each trader maps to their **last** trade in list order',
          'It returns a map where each trader maps to their **first** trade in list order',
          'It returns a `TreeMap`, because `Trade::trader` returns a `String`',
          'It throws `NullPointerException` because records have no setters',
        ],
        correct: [0],
        hints: ['Read the Javadoc of `Collectors.toMap(keyMapper, valueMapper)`: what happens on a duplicate key?'],
        explanation:
          'The two-argument `toMap` throws `IllegalStateException` on the first duplicate key (alice appears in T1 and T3; since Java 9 the message is "Duplicate key alice (attempted merging values ...)"). Unlike `HashMap.put`, it does not silently overwrite. The spec also wants traders in alphabetical order and the trade with the highest `seq`, so the fix needs a merge function **and** a map factory: `toMap(Trade::trader, t -> t, BinaryOperator.maxBy(Comparator.comparingInt(Trade::seq)), TreeMap::new)`. "Last one wins" would also be wrong whenever the input list is not sorted by seq.',
        timeLimitSec: 300,
        focusFile: 'src/trading/DeskReport.java',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'Review the patch',
        prompt: 'A senior asked the assistant for a patch that fixes both issues. Review it against `docs/REPORT_SPEC.md`.',
        persona: 'helpful-senior',
        request: 'Fix notionalByDesk and latestByTrader in DeskReport per the spec.',
        aiReply: `\`\`\`java
/** Total notional per desk, desks in alphabetical order. */
public static Map<String, Long> notionalByDesk(List<Trade> trades) {
    return trades.stream()
            .collect(Collectors.groupingBy(
                    Trade::desk,
                    TreeMap::new,
                    Collectors.summingLong(Trade::notionalCents)));
}

/** Latest trade (highest seq) per trader, traders in alphabetical order. */
public static Map<String, Trade> latestByTrader(List<Trade> trades) {
    return trades.stream()
            .collect(Collectors.toMap(
                    Trade::trader,
                    t -> t,
                    BinaryOperator.maxBy(Comparator.comparingInt(Trade::seq)),
                    TreeMap::new));
}
\`\`\`

(plus \`import java.util.Comparator;\` and \`import java.util.function.BinaryOperator;\`). \`ReportPrinter.printDesks\` already takes \`Map<String, ? extends Number>\`, so \`Main\` compiles unchanged.`,
        options: [
          'Accept: exact long sums in alphabetical order, and highest-seq trade per trader in a sorted map',
          'Reject: `summingLong` can also overflow for these values',
          'Reject: the 4-argument `toMap` does not exist; you must use `groupingBy` + `maxBy`',
          'Reject: `maxBy` keeps the first trade on ties, so it returns the earliest trade',
          'Reject: `Main` will not compile because `printDesks` needs a `Map<String, Integer>`',
        ],
        correct: 0,
        hints: ['What is `Long.MAX_VALUE` in dollars?', 'Check the overloads of `Collectors.toMap`.'],
        explanation:
          'This patch is right. `Long.MAX_VALUE` cents is about $92 quadrillion, so `summingLong` is safe here. `toMap(keyMapper, valueMapper, mergeFunction, mapFactory)` is a real overload; `maxBy(comparingInt(seq))` keeps the higher seq, and `seq` values are unique, so ties do not arise. `TreeMap::new` gives alphabetical traders. `printDesks` was already generic over `? extends Number`. When a suggestion is correct, say so and ship it. Rejecting good code costs as much as accepting bad code.',
        timeLimitSec: 360,
        focusFile: 'src/trading/DeskReport.java',
      },
    ],
  },
];

export default problems;
