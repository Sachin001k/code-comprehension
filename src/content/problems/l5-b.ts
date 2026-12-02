import type { Problem } from '../types';

/**
 * L5 Grandmaster set B: event-loop scheduling (JS), float cents in a rebalancer (Python),
 * lambda capture semantics in a limit engine (C++), structural-typing holes with money (TS).
 */
const problems: Problem[] = [
  // ---------------------------------------------------------------------------
  // 1. Priority job scheduler: nextTick vs microtasks, slot leak on rejection
  // ---------------------------------------------------------------------------
  {
    id: 'l5-b-js-priority-scheduler-ticks',
    title: 'The Scheduler That Never Goes Idle',
    level: 5,
    rating: 2720,
    lang: 'javascript',
    domain: 'scheduler',
    companies: ['hrt', 'jane-street', 'citadel'],
    tags: ['event-loop', 'microtasks', 'process-nextTick', 'promises', 'concurrency-limit', 'error-handling'],
    summary: 'A priority job scheduler starts low-priority work first, leaks a slot on every failure and never reports idle. Count the ticks, then fix it.',
    context:
      'Intraday risk jobs (greeks, margin pulls, VaR) all go through one `Scheduler` with a concurrency cap. Since the VaR job started failing on empty books, the risk dashboard has been stuck showing the previous cycle, and the desk heads say equity greeks keep waiting behind FX.',
    persona: 'confident-intern',
    files: [
      { path: 'src/scheduler.js', content: `/**
 * Scheduler: runs async risk recalculation jobs with a concurrency cap and priorities.
 *
 * Contract:
 *  - add(name, priority, fn) returns a Promise that settles with fn's outcome.
 *  - At most \`concurrency\` jobs run at once.
 *  - Jobs added during the same synchronous turn start highest priority first
 *    (ties: insertion order). Nothing starts synchronously inside add().
 *  - A job that rejects, or throws synchronously, rejects only its OWN promise and frees its slot.
 *  - onIdle() resolves once no job is queued or running.
 */
class Scheduler {
  constructor({ concurrency = 2, log = () => {} } = {}) {
    this.concurrency = concurrency;
    this.queue = [];
    this.running = 0;
    this.idle = [];
    this.log = log;
  }

  add(name, priority, fn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ name, priority, fn, resolve, reject });
      this.queue.sort((a, b) => b.priority - a.priority);
      this._pump();
    });
  }

  _pump() {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      this.running++;
      this.log(\`start \${job.name}\`);
      job.fn().then((value) => {
        this.running--;
        this.log(\`done \${job.name}\`);
        job.resolve(value);
        this._pump();
      }, job.reject);
    }
    if (this.running === 0 && this.queue.length === 0) {
      for (const wake of this.idle.splice(0)) wake();
    }
  }

  onIdle() {
    return new Promise((resolve) => {
      if (this.running === 0 && this.queue.length === 0) resolve();
      else this.idle.push(resolve);
    });
  }
}

module.exports = { Scheduler };
` },
      { path: 'src/jobs.js', content: `/** Job factories used by the risk service. Each returns an async thunk for Scheduler.add. */

// Recompute greeks for a book: pure CPU, but yields once to the microtask queue.
const greeks = (book, log) => async () => {
  log.push(\`run \${book}\`);
  await null;
  return \`\${book}:greeks\`;
};

// Pull a margin snapshot from the clearing house: resolves on a timer.
const margin = (book, ms, log) => async () => {
  log.push(\`run \${book}\`);
  await new Promise((r) => setTimeout(r, ms));
  return \`\${book}:margin\`;
};

// The VaR job validates its input before doing anything async.
const varJob = (book, log) => async () => {
  log.push(\`run \${book}\`);
  throw new Error(\`\${book} has no positions\`);
};

module.exports = { greeks, margin, varJob };
` },
      { path: 'src/main.js', content: `const { Scheduler } = require('./scheduler');
const { greeks, margin, varJob } = require('./jobs');

const log = [];
const s = new Scheduler({ concurrency: 2, log: (m) => log.push(m) });
const report = (p) =>
  p.then((v) => log.push(\`ok \${v}\`), (e) => log.push(\`err \${e.message}\`));

report(s.add('fx', 1, greeks('fx', log)));
report(s.add('rates', 5, margin('rates', 5, log)));
report(s.add('credit', 9, varJob('credit', log)));
report(s.add('equity', 7, greeks('equity', log)));

s.onIdle().then(() => log.push('idle'));
process.nextTick(() => log.push('tick'));
queueMicrotask(() => log.push('micro'));
log.push('sync');

setTimeout(() => console.log(log.join('\\n')), 50);
` },
      { path: 'README.md', language: 'markdown', content: `# risk-scheduler

Intraday risk jobs (greeks, margin pulls, VaR) are funnelled through one
\`Scheduler\` so the pricing cluster is never hit by more than \`concurrency\`
jobs at once. Higher \`priority\` wins: VaR (9) > equity greeks (7) > rates (5) > fx (1).

\`onIdle()\` gates the end-of-cycle snapshot publish: if it never resolves,
the risk dashboard shows the previous cycle's numbers.
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'One cycle, tick by tick',
        prompt:
          'Run `node src/main.js`. What does it print? Keep track of the nextTick queue, the microtask queue and timers separately, and note exactly when each `_pump()` happens.',
        entry: 'src/main.js',
        answer:
          'start fx\nrun fx\nstart rates\nrun rates\nsync\ntick\nmicro\ndone fx\nstart credit\nrun credit\nok fx:greeks\nerr credit has no positions\ndone rates\nstart equity\nrun equity\nok rates:margin\ndone equity\nok equity:greeks',
        options: [
          'start fx\nrun fx\nstart rates\nrun rates\nsync\ntick\nmicro\ndone fx\nstart credit\nrun credit\nok fx:greeks\nerr credit has no positions\ndone rates\nstart equity\nrun equity\nok rates:margin\ndone equity\nok equity:greeks',
          'start fx\nrun fx\nstart rates\nrun rates\nsync\ntick\nmicro\ndone fx\nstart credit\nrun credit\nok fx:greeks\nerr credit has no positions\ndone rates\nstart equity\nrun equity\nok rates:margin\ndone equity\nok equity:greeks\nidle',
          'start fx\nrun fx\nstart rates\nrun rates\nsync\nmicro\ntick\ndone fx\nstart credit\nrun credit\nok fx:greeks\nerr credit has no positions\nstart equity\nrun equity\ndone equity\nok equity:greeks\ndone rates\nok rates:margin\nidle',
          'sync\ntick\nstart credit\nrun credit\nstart equity\nrun equity\nmicro\nerr credit has no positions\ndone credit\nstart rates\nrun rates\nok equity:greeks\ndone equity\nstart fx\nrun fx\nok fx:greeks\ndone fx\nok rates:margin\ndone rates\nidle',
        ],
        hints: [
          '`add()` calls `_pump()` inside the Promise executor, which runs synchronously, so `fx` and `rates` start before `credit` and `equity` are even queued.',
          'In a CommonJS main script, the nextTick queue drains before the promise microtask queue. Within the microtask queue it is strict FIFO: fx\'s `await null` was queued before `queueMicrotask`.',
          'Look at what `.then(onFulfilled, job.reject)` does when `credit` rejects. Does `running` ever go back down?',
        ],
        explanation: `**Synchronous phase.** \`add('fx')\` runs the executor and \`_pump()\`. The queue is \`[fx]\` and \`running\` is 0, so the scheduler logs \`start fx\` and calls \`job.fn()\`. The job body runs synchronously up to its first \`await\` (\`run fx\`), and \`await null\` queues microtask **M1** (fx resumes). \`add('rates')\` starts next (\`start rates\`, \`run rates\`, 5 ms timer). That fills both slots, so \`credit\` (9) and \`equity\` (7) only get queued and sorted. Priorities cannot help work that has *already started*. \`onIdle()\` parks its resolver. \`nextTick\` is queued, \`queueMicrotask\` queues **M2**, and the script pushes \`sync\`.

**Draining.** Node runs the nextTick queue first (\`tick\`), then microtasks in FIFO order:
- **M1:** fx returns \`'fx:greeks'\`. The async function's promise fulfils, which queues the pump's \`.then\` reaction as **M3**.
- **M2:** \`micro\`.
- **M3:** \`running--\` (now 1), \`done fx\`, then \`job.resolve\` queues the \`report\` handler (**M4**). \`_pump()\` starts \`credit\`, which throws immediately (an async function turns this into a rejected promise), so \`.then(…, job.reject)\` queues **M5**. \`running\` is back to **2**.
- **M4:** \`ok fx:greeks\`. **M5:** \`job.reject\` rejects credit's promise, and **M6** prints \`err credit…\`.

There is no \`done credit\`, because the rejection path never runs \`running--\` or \`_pump()\`. One slot is now **permanently** used, so \`equity\` has to wait for the 5 ms \`rates\` timer. After that: \`done rates\`, \`start equity\`, \`run equity\`, \`ok rates:margin\`, then \`done equity\` and \`ok equity:greeks\`. When the queue empties, \`running\` is still 1 (the leaked slot), so **\`idle\` is never logged**. That is why the dashboard keeps showing the previous cycle.`,
        timeLimitSec: 720,
        focusFile: 'src/main.js',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Where does the slot go?',
        prompt: 'After one VaR failure, `onIdle()` never resolves again and throughput drops by one job for each failure. Click the line responsible.',
        file: 'src/scheduler.js',
        lines: [39, 34],
        options: [
          'The rejection handler is just `job.reject`: a failed job never runs `this.running--` or `_pump()`, so its slot leaks forever and the idle check can never pass',
          '`Array.prototype.sort` is unstable, so equal-priority jobs land in random order and some never run',
          '`this.running++` should come after `job.fn()` so a job is not counted until it is really running',
          '`job.resolve(value)` is called before `_pump()`, so the next job starts one tick too late',
        ],
        correct: 0,
        hints: [
          'Follow `running` along both settlement paths of the promise returned by `job.fn()`.',
          'The bookkeeping (`running--`, `done`, `_pump()`) only exists inside `onFulfilled`.',
        ],
        explanation:
          '`p.then(onFulfilled, job.reject)` splits success and failure, and all of the bookkeeping lives in the success branch. Each rejection therefore leaks one concurrency slot. After `concurrency` failures the scheduler deadlocks: jobs stay queued forever and `onIdle()` never fires. The robust pattern is to settle the caller first and then run the bookkeeping on a path that executes either way: `new Promise(r => r(job.fn())).then(job.resolve, job.reject).then(release)`. Note that `.finally(release)` on the job promise alone is not enough if `job.fn()` throws synchronously (see the next stage). `sort` has been required to be stable since ES2019, and `resolve` before `_pump` costs no extra tick.',
        timeLimitSec: 300,
        focusFile: 'src/scheduler.js',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'What else is wrong?',
        prompt: 'Select **all** true statements about the scheduler as written.',
        options: [
          'Because `add()` calls `_pump()` synchronously, the first job added in a turn starts before any higher-priority job added later in the same turn',
          'In a CommonJS main script, `process.nextTick` callbacks queued during the script run before promise reactions queued during the script',
          'If `job.fn` throws synchronously while `_pump` runs inside the `.then` callback of an earlier job, the exception rejects the promise returned by that `.then`, not the thrower\'s own promise, so the thrower\'s caller waits forever (and Node reports an unhandled rejection)',
          'Wrapping the body of `_pump` in `queueMicrotask` would be enough on its own to fix the slot leak',
          '`await null` in `greeks` resumes after exactly one tick, so `done fx` is logged before `micro`',
        ],
        correct: [0, 1, 2],
        hints: [
          'Where is the call stack when `_pump()` runs the second time? It is inside a promise reaction, not inside the executor of the job being started.',
          'An exception thrown inside a `.then` callback becomes the rejection of the promise that `.then` returned.',
        ],
        explanation:
          '(1) Priority only reorders jobs that are still *queued*. Starting synchronously in `add` means the first `add` of a burst always wins. The fix is to defer the pump with one `queueMicrotask` per turn so a whole burst is sorted before anything starts. (2) True: Node drains `process.nextTick` before the promise job queue. (3) True, and subtle: the first time, `_pump` happens to run inside the new job\'s own executor, so a synchronous throw rejects the right promise by luck. Later pumps run inside a reaction callback, so the throw escapes into the derived promise of `.then(...)`, which nobody handles. The thrower\'s promise never settles, and `running++` has already happened. Normalise the call with `new Promise(r => r(job.fn()))`. (4) False: deferring changes *when* jobs start, not the missing `running--` on rejection. (5) False: fx resumes in one tick, but its fulfilment then *queues* the pump reaction behind `micro`.',
        timeLimitSec: 480,
        focusFile: 'src/scheduler.js',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Make the scheduler honour its contract',
        prompt: `Fix \`src/scheduler.js\` so that it meets **every** line of its doc comment:

- nothing starts synchronously inside \`add()\`, and all jobs added in the same synchronous turn start highest priority first (ties in insertion order);
- the concurrency cap is never exceeded;
- a job that rejects, **or throws synchronously**, rejects only its own promise and frees its slot;
- \`onIdle()\` resolves once nothing is queued or running, including after failures.`,
        editable: ['src/scheduler.js'],
        tests: [{ path: 'tests/scheduler.test.js', content: `const { Scheduler } = require('../src/scheduler');

const within = (p, ms = 200) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timed out waiting')), ms))]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('nothing starts synchronously inside add()', async () => {
  const s = new Scheduler({ concurrency: 2 });
  let started = false;
  const p = s.add('a', 1, async () => { started = true; return 1; });
  expect(started).toBe(false);
  expect(await within(p)).toBe(1);
  expect(started).toBe(true);
});

test('jobs added in the same turn start highest priority first, ties FIFO', async () => {
  const order = [];
  const s = new Scheduler({ concurrency: 1 });
  const mk = (n) => async () => { order.push(n); await null; return n; };
  const ps = [
    s.add('low', 1, mk('low')),
    s.add('midA', 5, mk('midA')),
    s.add('high', 9, mk('high')),
    s.add('midB', 5, mk('midB')),
  ];
  await within(Promise.all(ps));
  expect(order).toEqual(['high', 'midA', 'midB', 'low']);
});

test('a rejected job frees its slot and only rejects its own promise', async () => {
  const s = new Scheduler({ concurrency: 1 });
  const bad = s.add('bad', 9, async () => { await null; throw new Error('boom'); });
  const good = s.add('good', 1, async () => 'fine');
  await expect(bad).rejects.toThrow('boom');
  expect(await within(good)).toBe('fine');
  await within(s.onIdle());
});

test('a synchronous throw rejects the job that threw, not another one', async () => {
  const s = new Scheduler({ concurrency: 2 });
  const okP = s.add('ok', 1, async () => 'ok');
  const syncP = s.add('sync', 1, () => { throw new Error('sync boom'); });
  await expect(syncP).rejects.toThrow('sync boom');
  expect(await within(okP)).toBe('ok');
  await within(s.onIdle());
});

test('concurrency cap is never exceeded and every job runs', async () => {
  const s = new Scheduler({ concurrency: 3 });
  let live = 0, peak = 0, done = 0;
  const ps = [];
  for (let i = 0; i < 12; i++) {
    ps.push(s.add(\`j\${i}\`, i % 4, async () => {
      live++; peak = Math.max(peak, live);
      await sleep(i % 3);
      live--; done++;
      if (i % 5 === 0) throw new Error(\`j\${i}\`);
      return i;
    }));
  }
  const settled = await within(Promise.allSettled(ps), 1000);
  expect(peak).toBe(3);
  expect(done).toBe(12);
  expect(settled.filter((r) => r.status === 'rejected').length).toBe(3);
  await within(s.onIdle());
});

test('onIdle waits for in-flight jobs and resolves after failures', async () => {
  const s = new Scheduler({ concurrency: 2 });
  const events = [];
  s.add('slow', 1, async () => { await sleep(10); events.push('slow'); }).catch(() => {});
  s.add('fail', 2, async () => { events.push('fail'); throw new Error('x'); }).catch(() => {});
  await within(s.onIdle(), 500);
  expect(events).toEqual(['fail', 'slow']);
  await within(s.onIdle());
});
` }],
        solution: { 'src/scheduler.js': `/**
 * Scheduler: runs async risk recalculation jobs with a concurrency cap and priorities.
 *
 * Contract:
 *  - add(name, priority, fn) returns a Promise that settles with fn's outcome.
 *  - At most \`concurrency\` jobs run at once.
 *  - Jobs added during the same synchronous turn start highest priority first
 *    (ties: insertion order). Nothing starts synchronously inside add().
 *  - A job that rejects, or throws synchronously, rejects only its OWN promise and frees its slot.
 *  - onIdle() resolves once no job is queued or running.
 */
class Scheduler {
  constructor({ concurrency = 2, log = () => {} } = {}) {
    this.concurrency = concurrency;
    this.queue = [];
    this.running = 0;
    this.idle = [];
    this.log = log;
    this.seq = 0;
    this.pumpScheduled = false;
  }

  add(name, priority, fn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ name, priority, seq: this.seq++, fn, resolve, reject });
      // Defer: every add() in this synchronous turn is queued before anything starts.
      if (!this.pumpScheduled) {
        this.pumpScheduled = true;
        queueMicrotask(() => {
          this.pumpScheduled = false;
          this._pump();
        });
      }
    });
  }

  _pump() {
    this.queue.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
    while (this.running < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      this.running++;
      this.log(\`start \${job.name}\`);
      // new Promise(r => r(fn())) turns a synchronous throw into a rejection of THIS job
      // and adopts non-promise return values.
      new Promise((r) => r(job.fn()))
        .then(job.resolve, job.reject)
        .then(() => {
          this.running--;
          this.log(\`done \${job.name}\`);
          this._pump();
        });
    }
    if (this.running === 0 && this.queue.length === 0 && !this.pumpScheduled) {
      for (const wake of this.idle.splice(0)) wake();
    }
  }

  onIdle() {
    return new Promise((resolve) => {
      if (this.running === 0 && this.queue.length === 0) resolve();
      else this.idle.push(resolve);
    });
  }
}

module.exports = { Scheduler };
` },
        hints: [
          'Schedule one deferred pump per synchronous turn (a `pumpScheduled` flag plus `queueMicrotask`), and sort inside `_pump` with a sequence-number tie-break.',
          'Normalise the job call: `new Promise((r) => r(job.fn()))` turns a synchronous throw into a rejection of *that* job and accepts plain return values.',
          'Settle the caller, then release the slot on a path that runs for both outcomes: `.then(job.resolve, job.reject).then(release)`.',
        ],
        explanation: `Three separate defects, each needing its own mechanism:

1. **Priority inversion from eager starts.** Deferring the pump to a microtask lets every \`add()\` in the current turn enqueue before any job starts. A single \`pumpScheduled\` flag coalesces a burst of 1,000 adds into one pump. Sort on \`priority desc, seq asc\` so ties stay FIFO without depending on how the queue happened to be ordered.
2. **Slot leak.** Release (\`running--\`, then \`_pump()\`) must run whether the job succeeded or failed. Chaining \`.then(job.resolve, job.reject).then(release)\` guarantees this: \`resolve\` and \`reject\` never throw, so the second \`.then\` always fires.
3. **Synchronous throws in the wrong place.** \`job.fn().then\` calls user code bare. If it throws inside a reaction, the error escapes into an unrelated promise. \`new Promise(r => r(job.fn()))\` catches the throw at the boundary and also adopts non-promise return values.

Finally, the idle check must not fire while a pump is still scheduled (jobs were added but not started), which is why it also checks \`!this.pumpScheduled\`.`,
        timeLimitSec: 1200,
        focusFile: 'src/scheduler.js',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 2. Portfolio rebalancer: float cents, plug weights, banker's rounding, Hamilton
  // ---------------------------------------------------------------------------
  {
    id: 'l5-b-py-rebalancer-float-cents',
    title: 'The Rebalancer That Shorts Cash',
    level: 5,
    rating: 2580,
    lang: 'python',
    domain: 'portfolio',
    companies: ['two-sigma', 'blackrock', 'citadel'],
    tags: ['floating-point', 'decimal', 'rounding', 'round-half-even', 'largest-remainder', 'allocation'],
    summary: 'A weights "plug" goes negative by 2e-16, `math.floor` turns that into a sell order, and block allocations lose a cent every night. Predict, diagnose, and allocate exactly.',
    context:
      'The model-portfolio rebalancer sends whole-share orders to the broker every morning, and post-trade allocation splits each block fill across client accounts. This week the broker rejected an order to **sell 1 unit of CASH**, and the custodian\'s nightly reconciliation is off by a cent on most three-way splits.',
    persona: 'confident-intern',
    files: [
      { path: 'main.py', content: `import math
from decimal import Decimal

from rebalance.allocate import allocate
from rebalance.sizing import target_shares, to_cents
from rebalance.targets import normalise

weights = normalise({'SPY': 0.6, 'TLT': 0.3, 'GLD': 0.1, 'CASH': 0.0})
print(weights['SPY'], weights['CASH'] < 0)

nav = to_cents(10_000.00)
for sym, px in [('SPY', 512.35), ('TLT', 4.35), ('CASH', 1.00)]:
    print(sym, to_cents(px), target_shares(nav, weights[sym], to_cents(px)))

alloc = allocate(100.00, {'alice': 1, 'bob': 1, 'carol': 1})
print(alloc['alice'], math.fsum(alloc.values()) == 100.0)

print(round(2.675, 2), round(0.125, 2), round(2.5), round(3.5))
print(Decimal(2.675).quantize(Decimal('0.01')), Decimal('2.675').quantize(Decimal('0.01')))
` },
      { path: 'rebalance/__init__.py', content: '' },
      { path: 'rebalance/targets.py', content: `"""Target weights for the model portfolio."""


def normalise(weights: dict[str, float]) -> dict[str, float]:
    """Scale weights so they sum to 1.

    The LAST asset absorbs any rounding residue, so the result always
    sums to exactly 1.0 (compliance checks \`sum == 1\`).
    """
    names = list(weights)
    total = 0.0
    for name in names:
        total += weights[name]
    out = {name: weights[name] / total for name in names[:-1]}
    used = 0.0
    for name in names[:-1]:
        used += out[name]
    out[names[-1]] = 1.0 - used
    return out
` },
      { path: 'rebalance/sizing.py', content: `"""Turn target weights into whole-share orders. All money is in integer cents."""
import math


def to_cents(dollars: float) -> int:
    """Convert a dollar price from the market-data feed to integer cents."""
    return int(dollars * 100)


def target_shares(nav_cents: int, weight: float, price_cents: int) -> int:
    """Whole shares to hold so the position is at most \`weight\` of NAV."""
    return math.floor(nav_cents * weight / price_cents)


def orders(nav_cents: int, weights: dict[str, float], prices: dict[str, float],
           held: dict[str, int]) -> dict[str, int]:
    """Signed share deltas to send to the broker (positive = buy)."""
    out = {}
    for sym, w in weights.items():
        delta = target_shares(nav_cents, w, to_cents(prices[sym])) - held.get(sym, 0)
        if delta:
            out[sym] = delta
    return out
` },
      { path: 'rebalance/allocate.py', content: `"""Split a block amount across client accounts (post-trade allocation)."""
from decimal import Decimal


def allocate(total, weights: dict[str, int]) -> dict[str, Decimal]:
    """Split \`total\` dollars across accounts pro rata to \`weights\`, in whole cents.

    Contract (audited by the custodian every night):
      * \`total\` may be a str, int, Decimal or float; a float means its shortest
        repr (100.1 means exactly 100.10). It never has more than 2 decimals.
      * Weights are non-negative ints, strs or Decimals with at least one > 0.
      * Every result is a Decimal with exactly 2 decimal places, >= 0.
      * Results sum to EXACTLY \`total\`.
      * Largest-remainder (Hamilton) method: each account first gets the
        floor of its exact share in cents; leftover cents go one each to the
        largest fractional remainders, ties broken by account name ascending.
    """
    wsum = sum(weights.values())
    return {acct: round(total * w / wsum, 2) for acct, w in weights.items()}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Seven lines of float damage',
        prompt: 'What does `python3 main.py` print? Every digit counts.',
        entry: 'main.py',
        answer: '0.6000000000000001 True\nSPY 51235 11\nTLT 434 691\nCASH 100 -1\n33.33 False\n2.67 0.12 2 4\n2.67 2.68',
        options: [
          '0.6000000000000001 True\nSPY 51235 11\nTLT 434 691\nCASH 100 -1\n33.33 False\n2.67 0.12 2 4\n2.67 2.68',
          '0.6 False\nSPY 51235 11\nTLT 435 689\nCASH 100 0\n33.33 True\n2.68 0.13 3 4\n2.68 2.68',
          '0.6 False\nSPY 51235 11\nTLT 434 691\nCASH 100 0\n33.33 False\n2.67 0.13 2 4\n2.67 2.68',
          '0.6000000000000001 True\nSPY 51235 11\nTLT 435 689\nCASH 100 -1\n33.34 False\n2.67 0.12 2 4\n2.68 2.68',
        ],
        hints: [
          'Add 0.6 + 0.3 first: the result is 0.8999999999999999. Then dividing by a total that is slightly below 1 pushes every normalised weight slightly *up*.',
          '`int()` truncates toward zero and `math.floor` rounds toward minus infinity. They differ for both 434.99999999999994 and -2.2e-12.',
          'Python\'s `round` and `Decimal.quantize` both default to round-half-even, and they work on the value that is *actually stored*.',
        ],
        explanation: `**Line 1.** \`0.6 + 0.3 = 0.8999999999999999\`, and adding 0.1 gives \`0.9999999999999999\`. Dividing by that total nudges each weight up: SPY becomes \`0.6000000000000001\`. The three normalised weights then sum to \`1.0000000000000002\`, so the CASH "plug" is \`1.0 - used = -2.220446049250313e-16\`, which is **negative**.

**Lines 2-4.** NAV is \`1_000_000\` cents. \`512.35 * 100\` happens to give 51235.0, so SPY gets \`floor(11.7…) = 11\` shares. But \`4.35\` is stored as 4.34999999999999964…, so \`4.35 * 100 = 434.99999999999994\` and \`int()\` **truncates** it to 434. TLT is now sized off the wrong price: \`floor(691.2…) = 691\` instead of 689. CASH gives \`1e6 * -2.2e-16 / 100 = -2.2e-12\`, and \`math.floor\` of that is **-1**: an order to sell one unit you do not hold.

**Line 5.** \`round(100.0 / 3, 2)\` is 33.33 for all three accounts. \`math.fsum\` gives the correctly rounded sum of those three doubles, which is 99.99, not 100. A cent has vanished.

**Line 6.** \`2.675\` is really 2.67499999…, so it rounds to 2.67. \`0.125\` is exactly representable and therefore a true tie, which goes to the even digit (0.12). \`round(2.5) = 2\` and \`round(3.5) = 4\` (banker's rounding).

**Line 7.** \`Decimal(2.675)\` captures the exact binary expansion 2.674999…, so quantizing gives 2.67. \`Decimal('2.675')\` is an exact tie, and ROUND_HALF_EVEN takes it to 2.68.`,
        timeLimitSec: 720,
        focusFile: 'main.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Who created the CASH sell?',
        prompt: 'The broker rejected `sell 1 CASH`. `math.floor` turned a negative weight into -1 shares, but which line *created* the negative weight? Click it.',
        file: 'rebalance/targets.py',
        lines: [18],
        options: [
          'The plug `1.0 - used` assumes the other normalised weights sum to at most 1. After float division they can sum to 1.0000000000000002, which gives the last asset a tiny negative weight',
          'Dividing by `total` is redundant because `total` is already exactly 1.0 for these inputs',
          '`list(weights)` does not preserve insertion order, so the plug lands on a random asset',
          '`weights[name] / total` raises ZeroDivisionError for the zero CASH weight',
        ],
        correct: 0,
        hints: [
          'Print `used` just before the plug line.',
          'A "plug" makes the sum come out exact by shifting all of the error onto one element. What happens when that element\'s true value is 0?',
        ],
        explanation:
          'Plugging a residual into the last bucket is common practice, and it is safe only when the residual is guaranteed non-negative and you clamp or reconcile *in the integer domain*. Here the other three weights, each rounded up by the division, sum to 1.0000000000000002, so CASH gets -2.2e-16. Two lines later `math.floor` treats "a hair below zero" as "-1 share". The robust fix is to size in integers: compute target **cents** per asset with exact arithmetic (Decimal or fractions), floor to shares, and assign leftovers by largest remainder. Never let a float weight feed `floor` directly. Since Python 3.7, dicts are guaranteed to preserve insertion order, and `0.0 / x` is simply 0.0.',
        timeLimitSec: 360,
        focusFile: 'rebalance/targets.py',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Float folklore, checked',
        prompt: 'Select **all** true statements.',
        options: [
          '`int(4.35 * 100)` is 434 because 4.35 is stored as slightly less than 4.35 and `int()` truncates toward zero; `round(4.35 * 100)` would give 435',
          '`round(0.125, 2)` is 0.12 because Python rounds exact ties to even, even though 0.125 is exactly representable in binary',
          'Replacing the manual `total += w` loop in `normalise` with `sum(weights.values())` gives the same `total` on every CPython version',
          '`Decimal(2.675)` holds the float\'s exact binary value 2.67499999999999982236431605997495353221893310546875, so no rounding mode applied to it can recover the intended 2.68 tie',
          '`Decimal(1) / Decimal(3) * 3 == Decimal(1)` is True because Decimal arithmetic is exact',
        ],
        correct: [0, 1, 3],
        hints: [
          'CPython 3.12 changed how `sum()` adds floats.',
          'Decimal is exact for decimal *literals*, not for every operation: division still rounds to the context precision.',
        ],
        explanation:
          '(1) True: the stored value is 434.99999999999994, `int` truncates it and `round` takes the nearest integer. (2) True: ties go to even, and 0.125 is a genuine tie. (3) **False**, and it is a trap in real code: since CPython 3.12, `sum()` on floats uses Neumaier compensated summation, so `sum([0.6, 0.3, 0.1, 0.0])` is `1.0` on 3.12+ but `0.9999999999999999` on 3.11. The same code produces different weights, and different orders, depending on the interpreter version. If you need reproducible numerics, use `math.fsum` (correctly rounded on every version) or integers. (4) True: constructing a Decimal from a float is exact, so the damage happened earlier, when the decimal string was parsed into a float. Build Decimals from strings. (5) False: `1/3` rounds to 28 significant digits, so the product is `0.9999999999999999999999999999`.',
        timeLimitSec: 420,
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'The residue plug, again',
        prompt: 'An assistant offers a quick fix for the reconciliation breaks. Review it against the contract in `rebalance/allocate.py`.',
        persona: 'confident-intern',
        request: 'Can you make `allocate` reconcile exactly? The custodian keeps flagging off-by-a-cent splits.',
        aiReply: `Easy, just switch to Decimal and push the rounding residue onto the last account:

\`\`\`python
from decimal import Decimal

def allocate(total, weights):
    wsum = sum(weights.values())
    out = {a: round(Decimal(total) * w / wsum, 2) for a, w in weights.items()}
    # put any rounding residue on the last account so it reconciles
    last = list(out)[-1]
    out[last] += Decimal(total) - sum(out.values())
    return out
\`\`\`

Decimal is exact, so this always sums to \`total\`. Ship it!`,
        options: [
          'Correct: Decimal is exact and the residue plug guarantees reconciliation',
          'Wrong: `Decimal(total)` on a float captures its binary expansion (100.1 becomes 100.0999999999999943…), so the results sum to that value and the last account gets a non-cent amount. It also dumps every residue cent on one account instead of using largest remainders as the contract requires',
          'Wrong only because `round()` does not accept Decimal arguments',
          'Wrong only because dict ordering is undefined, so "last" is a random account',
        ],
        correct: 1,
        hints: [
          'Evaluate `Decimal(100.1)` in your head (or in a REPL).',
          'Re-read the contract: which account gets each leftover cent?',
        ],
        explanation:
          'The reply makes two mistakes. First, `Decimal(float)` is *exact*, but exact in binary: `Decimal(100.1)` is `100.099999999999994315658113919198513031005859375`. The plug forces the outputs to sum to that number, so one account receives something like `33.3699999999…`. Convert through `str()` (the float\'s shortest repr) or keep money as strings end to end. Second, even with a correct total, a "residue to last account" plug is not the Hamilton method: three-way splits always give the extra cent to the same client, which is an allocation-fairness problem, and the contract explicitly requires largest remainder with name tie-breaks. `round(Decimal, 2)` does work (it returns a Decimal, rounded half-even), and dicts have preserved insertion order since 3.7.',
        timeLimitSec: 360,
        focusFile: 'rebalance/allocate.py',
      },
      {
        id: 's5',
        kind: 'code',
        task: 'fix',
        title: 'Allocate to the cent',
        prompt: `Rewrite \`allocate\` in \`rebalance/allocate.py\` so that it meets its doc comment exactly:

- accept \`total\` as str / int / Decimal / float (a float means its shortest repr);
- return a \`Decimal\` with exactly two decimal places per account, never negative;
- results sum to **exactly** \`total\`;
- use largest remainder (Hamilton): floor every share in cents, then hand out the leftover cents one at a time to the largest fractional remainders, breaking ties by account name.`,
        editable: ['rebalance/allocate.py'],
        tests: [{ path: 'tests/test_allocate.py', content: `from decimal import Decimal

from rebalance.allocate import allocate

D = Decimal


def _check_invariants(total, res):
    for v in res.values():
        assert isinstance(v, Decimal)
        assert v >= 0
        assert v == v.quantize(D('0.01'))
        assert v.as_tuple().exponent == -2
    assert sum(res.values()) == D(str(total))


def test_three_way_split_hands_the_extra_cent_to_first_name():
    res = allocate('100.00', {'carol': 1, 'alice': 1, 'bob': 1})
    assert res == {'alice': D('33.34'), 'bob': D('33.33'), 'carol': D('33.33')}
    _check_invariants('100.00', res)


def test_largest_remainder_not_largest_weight():
    # exact shares in cents: 333.3, 333.3, 333.4 -> floors 333,333,333, one cent left, goes to c
    res = allocate('10.00', {'a': 3333, 'b': 3333, 'c': 3334})
    assert res == {'a': D('3.33'), 'b': D('3.33'), 'c': D('3.34')}


def test_float_total_means_its_shortest_repr():
    res = allocate(0.29, {'x': 1})
    assert res == {'x': D('0.29')}
    res = allocate(100.1, {'x': 1, 'y': 1})
    assert res == {'x': D('50.05'), 'y': D('50.05')}


def test_round_half_even_trap():
    # naive round(x, 2) on 0.125 gives 0.12 for both: a cent disappears
    res = allocate('0.25', {'a': 1, 'b': 1})
    assert res == {'a': D('0.13'), 'b': D('0.12')}
    _check_invariants('0.25', res)


def test_zero_weight_and_tiny_totals():
    res = allocate('0.02', {'z': 1, 'y': 1, 'x': 1, 'w': 0})
    assert res == {'w': D('0.00'), 'x': D('0.01'), 'y': D('0.01'), 'z': D('0.00')}
    _check_invariants('0.02', res)


def test_many_accounts_always_reconcile():
    weights = {f'acct{i:02d}': (i * 7919) % 97 + 1 for i in range(40)}
    for total in ['0.01', '1.00', '99.99', '12345.67', '1000000.03']:
        res = allocate(total, weights)
        _check_invariants(total, res)
        assert set(res) == set(weights)


def test_decimal_and_str_weights():
    res = allocate(D('1.00'), {'a': '0.1', 'b': D('0.2'), 'c': '0.7'})
    assert res == {'a': D('0.10'), 'b': D('0.20'), 'c': D('0.70')}
` }],
        solution: { 'rebalance/allocate.py': `"""Split a block amount across client accounts (post-trade allocation)."""
from decimal import Decimal


def allocate(total, weights: dict[str, int]) -> dict[str, Decimal]:
    """Split \`total\` dollars across accounts pro rata to \`weights\`, in whole cents.

    Contract (audited by the custodian every night):
      * \`total\` may be a str, int, Decimal or float; a float means its shortest
        repr (100.1 means exactly 100.10). It never has more than 2 decimals.
      * Weights are non-negative ints, strs or Decimals with at least one > 0.
      * Every result is a Decimal with exactly 2 decimal places, >= 0.
      * Results sum to EXACTLY \`total\`.
      * Largest-remainder (Hamilton) method: each account first gets the
        floor of its exact share in cents; leftover cents go one each to the
        largest fractional remainders, ties broken by account name ascending.
    """
    # str() of a float is its shortest round-tripping repr, so 0.29 -> '0.29', not 0.28999...
    cents = int(Decimal(str(total)) * 100)
    ws = {acct: Decimal(str(w)) for acct, w in weights.items()}
    wsum = sum(ws.values())

    # Exact integer arithmetic: share_i = cents * w_i / wsum as a fraction.
    # Scale weights to integers so floor/remainder are exact (no Decimal context rounding).
    scale = max((-w.as_tuple().exponent for w in ws.values()), default=0)
    scale = max(scale, 0)
    iw = {acct: int(w.scaleb(scale)) for acct, w in ws.items()}
    iwsum = sum(iw.values())

    base, rem = {}, {}
    for acct, w in iw.items():
        q, r = divmod(cents * w, iwsum)
        base[acct], rem[acct] = q, r
    left = cents - sum(base.values())
    for acct in sorted(iw, key=lambda a: (-rem[a], a))[:left]:
        base[acct] += 1
    return {acct: (Decimal(base[acct]) / 100).quantize(Decimal('0.01')) for acct in sorted(iw)}
` },
        hints: [
          'Work in integer cents: `cents = int(Decimal(str(total)) * 100)`.',
          'Turn the weights into integers too (scale by a power of 10), then `divmod(cents * w, wsum)` gives an exact floor and an exact remainder with no rounding at all.',
          'Sort accounts by `(-remainder, name)` and give one cent to each of the first `cents - sum(floors)` of them.',
        ],
        explanation: `The core idea is to **never let a fractional amount of money exist**. Convert the total to integer cents through \`str()\`, so a float means what its repr says. Scale the weights to integers, and \`divmod(cents * w_i, Σw)\` gives every account an exact floor and an exact remainder. The floors sum to at most \`cents\`, and the shortfall is always less than the number of accounts. Handing those leftover cents to the largest remainders (ties broken by name) is Hamilton's method. It reconciles by construction, never goes negative, and is deterministic, which is what auditors need.

\`round(x, 2)\` per account fails in two ways: ties round to even (0.125 and 0.125 both become 0.12, so a cent disappears), and independent rounding has no global constraint at all. Pure \`Decimal\` division also rounds, to 28 significant digits; integer \`divmod\` avoids rounding entirely.`,
        timeLimitSec: 1200,
        focusFile: 'rebalance/allocate.py',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 3. C++ limit engine: lambda captures, std::function copies, accumulate init type
  // ---------------------------------------------------------------------------
  {
    id: 'l5-b-cpp-lambda-capture-limits',
    title: 'Copies, Captures and a Pager That Forgets',
    level: 5,
    rating: 2650,
    lang: 'cpp',
    domain: 'risk',
    companies: ['citadel', 'hrt', 'optiver'],
    tags: ['lambdas', 'std-function', 'capture-semantics', 'dangling-reference', 'std-accumulate', 'implicit-conversion'],
    summary: 'A pre-trade limit engine built from lambdas: `[=]` that captures `this`, a mutable throttle copied three times, and `std::accumulate` with an `int` seed.',
    context:
      'The pre-trade limit engine composes `std::function` checks. Risk says a tightened gross limit "took effect before it was supposed to", on-call was paged a different number of times than the throttle allows, the EOD gross notional report is wrong, and a new per-symbol limit feature sometimes approves everything in release builds.',
    persona: 'api-dreamer',
    files: [
      { path: 'src/main.cpp', content: `#include <cstdio>
#include <string>
#include <vector>

#include "exposure.hpp"
#include "limits.hpp"

int main() {
  auto throttle = makeThrottle(2);
  Alert pager = throttle;
  LimitEngine engine(pager);

  Desk desk{"delta-one", 1000.0};
  engine.add(desk.grossCheck());
  desk.grossLimit = 500.0;  // risk tightens the limit after start-up

  std::printf("approve 750: %d\\n", engine.approve("ESZ4", 750.0));
  std::printf("approve 400: %d\\n", engine.approve("ESZ4", 400.0));

  int paged = 0;
  for (int i = 0; i < 3; ++i) paged += engine.alert_("reject ESZ4");
  std::printf("paged via engine: %d\\n", paged);
  std::printf("pager direct: %d, throttle direct: %d\\n", pager("x"), throttle("x"));

  std::vector<double> fills{1.5, 2.5, 3.9, -0.6};
  std::printf("gross: %.2f\\n", grossNotional(fills));
  std::printf("net: %lld\\n", static_cast<long long>(netShares({3000000000LL, 2000000000LL})));
}
` },
      { path: 'src/limits.hpp', content: `#pragma once
#include <functional>
#include <map>
#include <string>
#include <vector>

// A pre-trade check: returns true if the order may go out.
using Check = std::function<bool(const std::string& sym, double notional)>;
using Alert = std::function<bool(const std::string& msg)>;

struct DeskConfig {
  std::string desk;
  std::map<std::string, double> symbolLimits;  // per-symbol max notional
};

class LimitEngine {
 public:
  explicit LimitEngine(Alert alert) : alert_(std::move(alert)) {}

  void add(Check c) { checks_.push_back(std::move(c)); }
  void installSymbolLimits(const DeskConfig& cfg);
  bool approve(const std::string& sym, double notional);

  Alert alert_;
 private:
  std::vector<Check> checks_;
};

// Desk-wide gross limit. The engine re-reads the limit when risk updates it intraday.
struct Desk {
  std::string name;
  double grossLimit;
  Check grossCheck() {
    return [=](const std::string&, double n) { return n <= grossLimit; };
  }
};

// Alert throttle: let the first \`burst\` alerts through, swallow the rest.
inline auto makeThrottle(int burst) {
  return [burst, sent = 0](const std::string&) mutable { return ++sent <= burst; };
}
` },
      { path: 'src/engine.cpp', content: `#include "limits.hpp"

void LimitEngine::installSymbolLimits(const DeskConfig& cfg) {
  for (auto [sym, limit] : cfg.symbolLimits) {
    add([&](const std::string& s, double n) {
      return s != sym || n <= limit;
    });
  }
}

bool LimitEngine::approve(const std::string& sym, double notional) {
  for (auto& check : checks_) {
    if (!check(sym, notional)) {
      alert_("reject " + sym);
      return false;
    }
  }
  return true;
}
` },
      { path: 'src/exposure.hpp', content: `#pragma once
#include <cstdint>
#include <numeric>
#include <vector>

// Sum of fill notionals for the end-of-day report.
inline double grossNotional(const std::vector<double>& fills) {
  return std::accumulate(fills.begin(), fills.end(), 0);
}

// Net share position across venues.
inline std::int64_t netShares(const std::vector<std::int64_t>& legs) {
  return std::accumulate(legs.begin(), legs.end(), 0);
}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Six lines, four object models',
        prompt: 'Compiled with `clang++ -std=c++20`, what does `main` print? (Compiled with `-std=c++20`, the narrowing conversions here are fully defined.)',
        entry: 'src/main.cpp',
        answer: 'approve 750: 0\napprove 400: 1\npaged via engine: 1\npager direct: 1, throttle direct: 1\ngross: 5.00\nnet: 705032704',
        options: [
          'approve 750: 0\napprove 400: 1\npaged via engine: 1\npager direct: 1, throttle direct: 1\ngross: 5.00\nnet: 705032704',
          'approve 750: 1\napprove 400: 1\npaged via engine: 2\npager direct: 0, throttle direct: 0\ngross: 7.30\nnet: 5000000000',
          'approve 750: 0\napprove 400: 1\npaged via engine: 1\npager direct: 0, throttle direct: 0\ngross: 7.30\nnet: 5000000000',
          'approve 750: 0\napprove 400: 1\npaged via engine: 2\npager direct: 1, throttle direct: 1\ngross: 6.00\nnet: 705032704',
        ],
        hints: [
          '`[=]` in a member function does not copy `grossLimit`. What does it actually capture?',
          '`Alert pager = throttle;` and `LimitEngine engine(pager)` each make a copy. A `mutable` lambda\'s state lives in the closure object.',
          '`std::accumulate`\'s accumulator has the type of the *init* argument, and every partial sum is converted back to that type.',
        ],
        explanation: `**Approvals.** \`grossCheck()\` uses \`[=]\`, but \`grossLimit\` is a member, so the lambda really captures \`this\` and reads \`this->grossLimit\` at call time. Risk lowers the limit to 500 *after* the check is installed, and the check sees it: 750 is rejected (0) and 400 is approved (1).

**Throttles.** There are three independent closure objects. \`throttle\` is the original, \`pager\` is a \`std::function\` holding a *copy* (taken when \`sent == 0\`), and the engine's \`alert_\` is another copy (the constructor takes \`Alert\` by value and moves from the parameter). The 750 rejection called \`alert_\` once, so the engine's \`sent\` is 1. The loop then pushes it to 2 (true), 3 (false) and 4 (false), so only 1 more page gets through. Calling \`pager\` and \`throttle\` directly each takes their *own* counter from 0 to 1, so both return true. Their relative evaluation order in \`printf\` does not matter because they share nothing.

**gross.** The seed \`0\` makes the accumulator an \`int\`: 0+1.5 → 1, 1+2.5 = 3.5 → 3, 3+3.9 = 6.9 → 6, 6−0.6 = 5.4 → 5. That prints \`5.00\` instead of 7.30.

**net.** Again an \`int\` seed. \`0 + 3000000000LL\` is computed in \`long long\` and then converted to \`int\`, which C++20 defines as modular: −1294967296. Adding \`2000000000LL\` gives 705032704, which fits. There is no signed-overflow UB, because every addition happens in 64 bits; only the narrowing back to the accumulator type loses information.`,
        timeLimitSec: 780,
        focusFile: 'src/main.cpp',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Per-symbol limits that approve anything',
        prompt: '`installSymbolLimits` works in debug builds but approves wildly oversized orders under `-O2`. Click the defective line.',
        file: 'src/engine.cpp',
        lines: [4, 5],
        options: [
          '`auto [sym, limit]` binds to a per-iteration *copy* of the map entry, and `[&]` captures references to it. The copy is destroyed at the end of each iteration, so every installed check reads a dangling reference (UB)',
          'Structured bindings cannot be captured by lambdas, so this only compiles thanks to a compiler extension',
          '`s != sym || n <= limit` should use `&&`; as written, every symbol is checked against every limit',
          '`add` takes `Check` by value, so the lambda is copied and the captured limits are lost',
        ],
        correct: 0,
        hints: [
          'What is the lifetime of the object that `auto [sym, limit]` introduces in a range-for?',
          'A lambda stored in a `std::function` and called later outlives the scope in which it was created. Only by-value captures are safe there.',
        ],
        explanation:
          '`for (auto [sym, limit] : map)` copies each `std::pair<const std::string, double>` into a hidden variable that lives for **one iteration**. `[&]` stores references to `sym` and `limit` inside that variable. When the check runs later from `approve`, the storage is gone, so the program reads freed stack memory. In debug builds that memory often still holds the last pair, which looks almost right; at `-O2` it can contain anything. The fix is to capture by value, `[sym, limit]` (capturing structured bindings is legal since C++20), or `[sym = sym, limit = limit]` for older standards. Copying a `std::function` copies the closure along with its captured values, so `add`\'s by-value parameter is harmless.',
        timeLimitSec: 420,
        focusFile: 'src/engine.cpp',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Capture semantics',
        prompt: 'Select **all** true statements.',
        options: [
          '`[=]` inside a member function captures `this` (the pointer), not a copy of `grossLimit`. C++20 deprecates this implicit capture, and `[=, *this]` would capture a copy of the whole `Desk`',
          'If `Desk` objects lived in a `std::vector<Desk>` that later reallocated, checks returned by `grossCheck()` would read through a dangling `this`',
          'Copying a `std::function` that holds a `mutable` lambda copies the lambda\'s captured state, so each copy has its own `sent` counter',
          '`std::accumulate(fills.begin(), fills.end(), 0)` promotes its accumulator to `double` because the elements are doubles',
          '`netShares` has undefined behaviour because `int + int` overflows',
        ],
        correct: [0, 1, 2],
        hints: ['Look at the signature: `template<class It, class T> T accumulate(It, It, T init)`.'],
        explanation:
          '(1) True: members are reached through `this`, so `[=]` silently captures the pointer. That is why `-Wdeprecated-this-capture` fires, and why `[*this]` / `[=, *this]` exist for snapshot semantics. (2) True: the closure stores a raw pointer, so any move, reallocation or destruction of the `Desk` leaves it dangling. (3) True: `std::function` owns its own copy of the callable, and copying the wrapper copies the closure. To share state, capture a `std::shared_ptr`, or wrap a reference with `std::ref`. (4) False: `T` is deduced from `init` (`int`), and every `init + *it` (a `double`) is converted back to `int`. Write `0.0`. (5) False: the additions are `int + long long`, carried out in `long long`. Only the conversion back to `int` loses bits, which is implementation-defined before C++20 and modular since.',
        timeLimitSec: 420,
        focusFile: 'src/limits.hpp',
      },
      {
        id: 's4',
        kind: 'trace',
        title: 'Inside approve("ESZ4", 750.0)',
        prompt: 'Put the steps of the first `engine.approve("ESZ4", 750.0)` call in execution order.',
        items: [
          '`approve` walks `checks_` and invokes the `std::function` that wraps `grossCheck()`\'s closure',
          'The closure reads `this->grossLimit` through the captured `Desk*` and sees 500.0',
          '`750.0 <= 500.0` is false, so the check returns false',
          '`approve` builds the temporary `std::string` "reject ESZ4"',
          '`alert_` (the engine\'s own copy of the throttle) runs, and its `sent` goes from 0 to 1',
          '`1 <= 2`, so the alert returns true, and `approve` discards that value',
          '`approve` returns false, which `printf("%d")` prints as 0',
        ],
        hints: ['The limit that is read is whatever value the `Desk` holds *at call time*.'],
        explanation:
          'Every call goes through `std::function`\'s type-erased invoker into the closure. The closure dereferences the stored `Desk*` (the captured `this`), which is why the post-install change to 500 is visible. The rejection branch builds the message, invokes the engine\'s private throttle copy, and ignores its boolean result. That is also why `paged via engine` counts one alert that `main` never sees.',
        timeLimitSec: 360,
        focusFile: 'src/engine.cpp',
      },
      {
        id: 's5',
        kind: 'review-ai',
        title: 'One counter to rule them all',
        prompt: 'An assistant proposes making all throttle copies share state. Would you merge it?',
        persona: 'confident-intern',
        request: 'Every copy of the throttle has its own counter. Make all copies share one so we page at most twice.',
        aiReply: `Use a function-local static, which is guaranteed to be a single object:

\`\`\`cpp
inline auto makeThrottle(int burst) {
  return [burst](const std::string&) {
    static int sent = 0;   // shared by every copy of this throttle
    return ++sent <= burst;
  };
}
\`\`\`

Copies of the lambda now share \`sent\`, and you get to drop \`mutable\` too.`,
        options: [
          'Correct: a function-local static is exactly one counter per throttle',
          'Wrong: the static lives in the closure type\'s `operator()`, and every call to `makeThrottle` returns the *same* closure type, so every throttle for every desk (whatever its `burst`) shares one process-wide counter. `++sent` is also a data race if alerts fire from several threads. Share state explicitly, e.g. capture a `std::shared_ptr<std::atomic<int>>` created per throttle',
          'Wrong: lambdas cannot contain static local variables',
          'Wrong only because `burst` should be captured by reference',
        ],
        correct: 1,
        hints: ['How many distinct closure *types* does `makeThrottle` produce, no matter how many times it is called?'],
        explanation:
          'A lambda expression defines one unique closure type at its point in the source, and `makeThrottle` contains a single lambda expression. A `static` inside `operator()` is therefore one object for the whole program. The "fix" turns per-throttle state into a global: desk A\'s alerts use up desk B\'s burst. The static is initialised thread-safely, but `++sent` itself is not atomic, so concurrent alerts race (UB). Use explicit shared ownership instead, e.g. `[burst, sent = std::make_shared<std::atomic<int>>(0)](const std::string&) { return sent->fetch_add(1) < burst; }`. Copies share one counter, and independent throttles stay independent. Lambdas may declare statics, and capturing `burst` by reference would dangle.',
        timeLimitSec: 420,
        focusFile: 'src/limits.hpp',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 4. TypeScript: structural typing holes + minor-unit exponents
  // ---------------------------------------------------------------------------
  {
    id: 'l5-b-ts-currency-structural-holes',
    title: 'Yen in the Dollar Book',
    level: 5,
    rating: 2690,
    lang: 'typescript',
    domain: 'pnl',
    companies: ['jane-street', 'optiver', 'two-sigma', 'stripe'],
    tags: ['type-system', 'method-bivariance', 'array-covariance', 'type-assertions', 'money', 'iso-4217'],
    summary: '`tsc --strict` is clean, yet a JPY fill lands in the USD book at 100x and a KWD fee rides inside `UsdFill[]`. Find each hole, then make Money exact.',
    context:
      'The US equities P&L jumped by $285k after a Tokyo venue was connected to the shared gateway. The codebase compiles with `strict: true` and zero errors, and the team insists that the types make currency mix-ups impossible.',
    persona: 'outdated-docs',
    files: [
      { path: 'src/main.ts', content: `import { Gateway } from './gateway';
import { UsdBook, UsdFill, bookFee, usd } from './fills';
import { format, money } from './money';

const book = new UsdBook();
const gw = new Gateway();
gw.register(book);

gw.publish({ sym: 'AAPL', qty: 10, px: usd('187.25') });
gw.publish({ sym: '7203.T', qty: 100, px: money('2850', 'JPY') });
console.log(format(book.notional));

const usdFills: UsdFill[] = [{ sym: 'MSFT', qty: 1, px: usd('1.005') }];
bookFee(usdFills, money('0.125', 'KWD'));
for (const f of usdFills) console.log(f.sym, format(f.px));

console.log(format(money('-0.07', 'KWD')), format(money('1500', 'JPY')));
` },
      { path: 'src/money.ts', content: `export type Ccy = 'USD' | 'EUR' | 'JPY' | 'KWD';

/** An amount in integer MINOR units of \`ccy\` (cents for USD, yen for JPY, fils for KWD). */
export interface Money {
  readonly minor: number;
  readonly ccy: Ccy;
}

export interface UsdMoney extends Money {
  readonly ccy: 'USD';
}

/** ISO 4217 minor-unit exponents. */
export const DIGITS: Record<Ccy, number> = { USD: 2, EUR: 2, JPY: 0, KWD: 3 };

/**
 * Parse a decimal string such as "1234.5", "-0.07" or "1500" into Money.
 * Must be exact (no binary floating point) and must use the currency's own exponent.
 * Throws if the string has more decimals than the currency allows.
 */
export function money(amount: string, ccy: Ccy): Money {
  return { minor: Math.round(parseFloat(amount) * 100), ccy };
}

/** Same-currency addition. Adding different currencies is a bug and must throw. */
export function add(a: Money, b: Money): Money {
  return { minor: a.minor + b.minor, ccy: a.ccy };
}

/** "1234.50 USD", "1500 JPY", "-0.070 KWD": exactly DIGITS[ccy] decimals. */
export function format(m: Money): string {
  return \`\${(m.minor / 100).toFixed(2)} \${m.ccy}\`;
}
` },
      { path: 'src/fills.ts', content: `import { Money, UsdMoney, add, money } from './money';

export interface Fill {
  sym: string;
  qty: number;
  px: Money;
}

export interface UsdFill extends Fill {
  px: UsdMoney;
}

/** Anything that consumes fills from the gateway. */
export interface FillSink {
  onFill(f: Fill): void;
}

/** The US cash-equities book. Only ever wired to US venues... in theory. */
export class UsdBook implements FillSink {
  notional: UsdMoney = { minor: 0, ccy: 'USD' };
  onFill(f: UsdFill) {
    const n = add(this.notional, { minor: f.px.minor * f.qty, ccy: f.px.ccy });
    this.notional = n as UsdMoney;
  }
}

/** Book exchange fees as synthetic fills so they flow through the same P&L path. */
export function bookFee(fills: Fill[], fee: Money): void {
  fills.push({ sym: 'FEE', qty: -1, px: fee });
}

export const usd = (s: string) => money(s, 'USD') as UsdMoney;
` },
      { path: 'src/gateway.ts', content: `import { Fill, FillSink } from './fills';

/** Fans every fill out to every registered sink, regardless of currency. */
export class Gateway {
  private sinks: FillSink[] = [];
  register(s: FillSink) {
    this.sinks.push(s);
  }
  publish(f: Fill) {
    for (const s of this.sinks) s.onFill(f);
  }
}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'What the types did not stop',
        prompt: 'Types are erased at runtime. What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: '286872.50 USD\nMSFT 1.00 USD\nFEE 0.13 KWD\n-0.07 KWD 1500.00 JPY',
        options: [
          '286872.50 USD\nMSFT 1.00 USD\nFEE 0.13 KWD\n-0.07 KWD 1500.00 JPY',
          '4722.50 USD\nMSFT 1.00 USD\nFEE 0.13 KWD\n-0.07 KWD 1500.00 JPY',
          '1872.50 USD\nMSFT 1.01 USD\nFEE 0.125 KWD\n-0.070 KWD 1500 JPY',
          '286872.50 USD\nMSFT 1.01 USD\nFEE 0.13 KWD\n-0.07 KWD 1500.00 JPY',
        ],
        hints: [
          '`money` multiplies by 100 for every currency, including JPY.',
          '`UsdBook.onFill` is called with the JPY fill as well, and nothing checks `ccy` at runtime.',
          '`1.005` is stored as 1.00499999999999989…, so `1.005 * 100` comes out just below 100.5.',
        ],
        explanation: `**Line 1.** AAPL: \`187.25 * 100 = 18725\` minor units × 10 = 187250. The JPY fill: \`money('2850', 'JPY')\` scales by 100 as well, so 285000 "minor units", × 100 shares = 28,500,000. \`Gateway\` fans the fill out to every sink, \`UsdBook.onFill\` adds it without checking the currency, and \`add\` keeps \`a.ccy\`. The total is 28,687,250, formatted as \`286872.50 USD\`. A ¥285,000 trade (about $1.9k) was booked as $285,000.

**Line 2.** \`parseFloat('1.005') * 100 = 100.49999999999999\`, and \`Math.round\` gives 100, so the output is \`1.00\`. (The correct behaviour for USD is to reject a third decimal.)

**Line 3.** \`bookFee(usdFills, …)\` compiles thanks to array covariance and pushes a KWD fill into \`UsdFill[]\`. \`0.125 * 100 = 12.5\` rounds to 13, printed as \`0.13 KWD\`. KWD has 3 decimals, so it should be 125 fils, \`0.125 KWD\`.

**Line 4.** -0.07 KWD becomes -7 instead of -70, and JPY prints with two decimals that it does not have.`,
        timeLimitSec: 600,
        focusFile: 'src/main.ts',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'Why strict mode said nothing',
        prompt: '`tsc --strict` reports zero errors for this repo. Select **every** language rule that let a non-USD value reach USD-typed code.',
        options: [
          'Members declared with method syntax (`onFill(f: Fill): void`) are compared bivariantly even under `strictFunctionTypes`, so `UsdBook.onFill(f: UsdFill)` is accepted as implementing `FillSink`',
          'Arrays are covariant: `UsdFill[]` is assignable to `Fill[]`, so `bookFee` can push a non-USD fill into it',
          '`n as UsdMoney` is a type assertion. It compiles because `Money` and `UsdMoney` are comparable, and it does no runtime check',
          '`readonly ccy: \'USD\'` is enforced at runtime by an implicit `Object.freeze`, but only for literals',
          'Declaring `type USD = number; type JPY = number;` and using them for amounts would have turned the mix-up into a compile error',
        ],
        correct: [0, 1, 2],
        hints: [
          'TypeScript deliberately keeps a few unsound rules because the sound alternatives are too painful in practice. Two of them are here.',
          'Type aliases are just names: structurally, `USD` and `JPY` would both be `number`.',
        ],
        explanation:
          '(1) `strictFunctionTypes` checks parameters contravariantly **only for function-type properties**. Method and constructor declarations are exempt, so that `Array<Dog>` stays assignable to `Array<Animal>`. (2) That same exemption makes arrays covariant, which is unsound for writes: `bookFee` sees `Fill[]` and pushes a KWD fee into what the caller still believes is `UsdFill[]`. (3) `as` asks the compiler to trust you, and nothing is checked at runtime. (4) is false: `readonly` is compile-time only. (5) is false: aliases are transparent. For nominal-like safety, use *branded* types (`number & { readonly __ccy: \'USD\' }`) and construct them only through a validating function.',
        timeLimitSec: 420,
        focusFile: 'src/fills.ts',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'The line that opted out',
        prompt: 'Which single line of `src/fills.ts`, if written differently, would turn `gw.register(book)` into a compile error?',
        file: 'src/fills.ts',
        lines: [15],
        options: [
          'The method-shorthand signature `onFill(f: Fill): void;`. Written as the property `onFill: (f: Fill) => void;`, strict function types apply and `UsdBook` no longer implements `FillSink`',
          '`implements FillSink` on `UsdBook`: tsc ignores `implements` clauses unless `noImplicitOverride` is on',
          '`notional: UsdMoney = …`: the field initialiser widens `UsdBook`\'s type to `FillSink`',
          '`export const usd = …`: the cast in `usd()` is what lets JPY values through `register`',
        ],
        correct: 0,
        hints: ['The contravariance check is skipped based on how the *target* member is declared.'],
        explanation:
          'With the property form, `tsc --strict` reports *"Property \'onFill\' in type \'UsdBook\' is not assignable to the same property in base type \'FillSink\'… Type \'Fill\' is not assignable to type \'UsdFill\'"*, and `gw.register(book)` is rejected as well. That is the compiler protection the team assumed they already had. It is still only compile-time: fills from a venue arrive as JSON, so `UsdBook` should also check `f.px.ccy === \'USD\'` at runtime, and `add` should refuse mismatched currencies.',
        timeLimitSec: 360,
        focusFile: 'src/fills.ts',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'Just flip a flag?',
        prompt: 'An assistant claims a single tsconfig flag closes the hole. Evaluate the claim.',
        persona: 'outdated-docs',
        request: 'How do we get the compiler to stop JPY fills from reaching UsdBook?',
        aiReply: `Turn on \`strictFunctionTypes\` in \`tsconfig.json\`. It is off by default, and once it is on, function parameters are checked contravariantly, so \`onFill(f: UsdFill)\` can no longer implement \`onFill(f: Fill)\`:

\`\`\`json
{ "compilerOptions": { "strict": true, "strictFunctionTypes": true } }
\`\`\`

No code changes needed.`,
        options: [
          'Correct: enabling `strictFunctionTypes` makes this a compile error',
          'Wrong: `strict: true` already enables `strictFunctionTypes`, and the flag deliberately exempts method-syntax members. You must change `onFill` to a property signature, and still validate `ccy` at runtime because fills arrive as untyped data',
          'Wrong: `strictFunctionTypes` only checks return types, not parameters',
          'Correct, but `noImplicitAny` is also needed for it to take effect',
        ],
        correct: 1,
        hints: ['Check what `strict` turns on, and re-read the method-versus-property rule from the previous stage.'],
        explanation:
          'The reply is outdated on two counts. `strict` has implied `strictFunctionTypes` since TS 2.6, so the flag is already on in this repo, and it has never applied to method shorthand. The real fixes are: (a) declare callbacks as function-typed properties so parameter checks are contravariant; (b) use branded currency types created only by a validating constructor; (c) since TypeScript cannot see across the network boundary, assert `ccy` at runtime wherever money enters a currency-specific book. A plausible flag change that alters nothing is exactly the kind of fix that ships and then gets blamed when the bug recurs.',
        timeLimitSec: 360,
        focusFile: 'src/fills.ts',
      },
      {
        id: 's5',
        kind: 'code',
        task: 'fix',
        title: 'Exact, currency-aware Money',
        prompt: `Rewrite \`money\`, \`add\` and \`format\` in \`src/money.ts\` to meet their doc comments exactly:

- \`money(amount, ccy)\` parses a plain decimal string (optional leading \`-\`, digits, optional \`.digits\`) **exactly** into integer minor units, using \`DIGITS[ccy]\`. Throw on malformed input or on more decimals than the currency allows. Never return \`-0\`.
- \`add\` throws (with a message mentioning "currency") when the currencies differ.
- \`format\` prints exactly \`DIGITS[ccy]\` decimals, with no decimal point for JPY, and handles negatives such as \`-0.05 USD\`.`,
        editable: ['src/money.ts'],
        tests: [{ path: 'tests/money.test.ts', content: `import { money, add, format, DIGITS } from '../src/money';

test('parses with each currency\\'s own exponent', () => {
  expect(money('1234.5', 'USD').minor).toBe(123450);
  expect(money('2850', 'JPY').minor).toBe(2850);
  expect(money('1.005', 'KWD').minor).toBe(1005);
  expect(money('0.125', 'KWD').minor).toBe(125);
  expect(money('19.99', 'EUR').minor).toBe(1999);
  expect(DIGITS.JPY).toBe(0);
});

test('parsing is exact, never via binary floating point', () => {
  expect(money('1.15', 'USD').minor).toBe(115);
  expect(money('0.29', 'USD').minor).toBe(29);
  expect(money('90071992547409.91', 'USD').minor).toBe(9007199254740991);
  expect(money('1.000', 'KWD').minor).toBe(1000);
});

test('negatives, and no negative zero', () => {
  expect(money('-0.07', 'KWD').minor).toBe(-70);
  expect(money('-12', 'JPY').minor).toBe(-12);
  expect(money('-0.00', 'USD').minor).toBe(0);
});

test('too many decimals or malformed input throws', () => {
  expect(() => money('1.005', 'USD')).toThrow();
  expect(() => money('1.5', 'JPY')).toThrow();
  expect(() => money('1e3', 'USD')).toThrow();
  expect(() => money('1.2.3', 'USD')).toThrow();
  expect(() => money('', 'USD')).toThrow();
  expect(() => money('abc', 'EUR')).toThrow();
});

test('add refuses to mix currencies', () => {
  const a = money('187.25', 'USD');
  expect(add(a, money('0.75', 'USD'))).toEqual({ minor: 18800, ccy: 'USD' });
  expect(() => add(a, money('2850', 'JPY'))).toThrow(/currenc/i);
  expect(() => add(money('1', 'KWD'), money('1', 'EUR'))).toThrow(/currenc/i);
});

test('format uses the currency exponent and handles signs', () => {
  expect(format(money('1500', 'JPY'))).toBe('1500 JPY');
  expect(format(money('-0.07', 'KWD'))).toBe('-0.070 KWD');
  expect(format(money('1234.5', 'USD'))).toBe('1234.50 USD');
  expect(format({ minor: -5, ccy: 'USD' })).toBe('-0.05 USD');
  expect(format({ minor: 0, ccy: 'EUR' })).toBe('0.00 EUR');
  expect(format({ minor: 9007199254740991, ccy: 'USD' })).toBe('90071992547409.91 USD');
});
` }],
        solution: { 'src/money.ts': `export type Ccy = 'USD' | 'EUR' | 'JPY' | 'KWD';

/** An amount in integer MINOR units of \`ccy\` (cents for USD, yen for JPY, fils for KWD). */
export interface Money {
  readonly minor: number;
  readonly ccy: Ccy;
}

export interface UsdMoney extends Money {
  readonly ccy: 'USD';
}

/** ISO 4217 minor-unit exponents. */
export const DIGITS: Record<Ccy, number> = { USD: 2, EUR: 2, JPY: 0, KWD: 3 };

/**
 * Parse a decimal string such as "1234.5", "-0.07" or "1500" into Money.
 * Must be exact (no binary floating point) and must use the currency's own exponent.
 * Throws if the string has more decimals than the currency allows.
 */
export function money(amount: string, ccy: Ccy): Money {
  const m = /^(-)?(\\d+)(?:\\.(\\d+))?$/.exec(amount);
  if (!m) throw new Error(\`malformed amount: "\${amount}"\`);
  const digits = DIGITS[ccy];
  const frac = m[3] ?? '';
  if (frac.length > digits) throw new Error(\`\${amount} has more than \${digits} decimals for \${ccy}\`);
  // Pure string concatenation: "1.005" KWD -> "1" + "005" -> 1005. No float ever exists.
  const minor = Number(m[2] + frac.padEnd(digits, '0'));
  if (!Number.isSafeInteger(minor)) throw new RangeError(\`\${amount} \${ccy} exceeds 2^53 minor units\`);
  return { minor: m[1] && minor !== 0 ? -minor : minor, ccy };
}

/** Same-currency addition. Adding different currencies is a bug and must throw. */
export function add(a: Money, b: Money): Money {
  if (a.ccy !== b.ccy) throw new Error(\`currency mismatch: \${a.ccy} + \${b.ccy}\`);
  return { minor: a.minor + b.minor, ccy: a.ccy };
}

/** "1234.50 USD", "1500 JPY", "-0.070 KWD": exactly DIGITS[ccy] decimals. */
export function format(m: Money): string {
  const digits = DIGITS[m.ccy];
  const s = String(Math.abs(m.minor)).padStart(digits + 1, '0');
  const body = digits === 0 ? s : \`\${s.slice(0, -digits)}.\${s.slice(-digits)}\`;
  return \`\${m.minor < 0 ? '-' : ''}\${body} \${m.ccy}\`;
}
` },
        hints: [
          'Parse with a regex such as `/^(-)?(\\d+)(?:\\.(\\d+))?$/`, then build the integer from **strings**: integer part + fraction padded to `DIGITS[ccy]`.',
          'Guard with `Number.isSafeInteger`, and only negate when the magnitude is non-zero (`-0` fails `Object.is`).',
          'For `format`, pad `String(Math.abs(minor))` to `digits + 1` characters and insert the point `digits` characters from the right.',
        ],
        explanation: `Money bugs come from two places: **binary floating point** and **assuming every currency has two decimals**. Building the minor-unit integer by string concatenation (\`"1" + "005"\` for 1.005 KWD) means no float ever exists, so \`1.005\` cannot turn into \`100.49999…\`. Reading the exponent from ISO 4217 (\`JPY: 0\`, \`KWD: 3\`) fixes the 100x yen error and the lost fils. Rejecting excess precision is the honest choice for prices: silently rounding \`1.005 USD\` hides an upstream bug. \`format\` works on the absolute integer and adds the sign separately, because \`(-5 / 100).toFixed(2)\` only happens to work and the sign is lost entirely for any value between -1 and 0 if you split into integer and fraction parts.

Runtime currency checks in \`add\` are the backstop for every unsound spot in the type system covered in the earlier stages.`,
        timeLimitSec: 1200,
        focusFile: 'src/money.ts',
      },
    ],
  },
];

export default problems;
