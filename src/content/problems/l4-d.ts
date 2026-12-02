import type { Problem } from '../types';

/* Level 4 "Debugger & Extender" problems (author slice d). */
const problems: Problem[] = [
  {
    id: "l4-d-py-lease-fencing-token",
    title: "Two Workers, One Settlement Lock",
    level: 4,
    rating: 2200,
    lang: "python",
    domain: "concurrency",
    companies: ["google", "uber", "stripe"],
    tags: ["distributed-lock", "lease", "fencing-token", "heartbeat", "cross-file"],
    summary: "Heartbeats stack TTLs so a dead worker holds the lock for ages, and the takeover reuses its fencing token so its stale write still lands.",
    context: `You're on the payments-infra rotation. The nightly **settlement** job runs on two workers; a lease in the coordination store decides which one may post to the ledger.

Incident **LOCK-310**: worker-a's host froze in a long GC pause. worker-b only took over **40 s later** (the TTL is 10 s), and when worker-a woke up it posted a stale batch on top of worker-b's. The ledger is supposed to refuse writes from a fenced-out holder.

Read \`README.md\`, then replay the incident with \`main.py\`.`,
    persona: "confident-intern",
    files: [
      {
        path: "README.md",
        content: `# leasekit: leases with fencing tokens

A **lease** is a lock that expires. The holder keeps it alive with heartbeats;
if the holder dies or stalls, the lease runs out and someone else may take it.

## Contract

* \`acquire(key, owner)\` succeeds if the key is free, the current lease has
  expired (\`expires_at <= now\`), or \`owner\` already holds a live lease
  (idempotent: same token, deadline pushed to \`now + ttl\`).
* Every **new term** (first acquire, takeover of an expired lease, or re-acquire
  after your own lease lapsed) gets a fresh **fencing token** from
  \`LeaseStore.next_token()\`, which is strictly increasing.
* \`renew(lease)\` (heartbeat) sets the deadline to \`now + ttl\`. Heartbeats
  never stack: a holder that stops heartbeating loses the lease **one TTL after
  its last heartbeat**. Renewing a dead or taken-over lease raises \`LeaseLost\`.
* \`release(lease)\` deletes the lease only if it is still the current term.

## Fencing

A paused process cannot know its lease expired. So every write to the
protected resource carries the token, and \`FencedLedger\` refuses tokens lower
than the highest it has seen. That only works if a newer term **always** has a
higher token than any older term.

| file | role |
|------|------|
| \`locks/clock.py\` | \`FakeClock\` (seconds) |
| \`locks/store.py\` | \`Lease\`, \`LeaseStore\` (stand-in for etcd/ZooKeeper) |
| \`locks/lease.py\` | \`LeaseManager\`: acquire / renew / release |
| \`locks/fenced.py\` | \`FencedLedger\`: the protected resource |
| \`main.py\` | replay of LOCK-310 |
`,
        language: "markdown",
      },
      { path: "main.py", content: `from locks.clock import FakeClock
from locks.fenced import FencedLedger, StaleToken
from locks.lease import LeaseManager
from locks.store import LeaseStore

# LOCK-310 replay: the nightly settlement job runs on two workers; only the
# lease holder may post to the ledger. TTL 10 s, heartbeat every 3 s.
clock = FakeClock()
mgr = LeaseManager(LeaseStore(), clock, ttl=10)
ledger = FencedLedger()

a = mgr.acquire("settlement", "worker-a")
print(f"t={clock.now():g} a holds token={a.token} until {a.expires_at:g}")
for _ in range(3):
    clock.advance(3)
    mgr.renew(a)
print(f"t={clock.now():g} a renewed until {a.expires_at:g}")

# worker-a's host stalls (long GC pause). worker-b polls every 10 s.
for _ in range(5):
    clock.advance(10)
    b = mgr.acquire("settlement", "worker-b")
    print(f"t={clock.now():g} b acquire -> {None if b is None else b.token}")
    if b is not None:
        break

ledger.write(b.token, "b: batch 42")
# worker-a wakes up and finishes the write it started before the pause.
try:
    ledger.write(a.token, "a: batch 41 (stale)")
    print("a's stale write ACCEPTED")
except StaleToken as e:
    print(f"a's stale write rejected: {e}")
print(ledger.entries)
` },
      { path: "locks/lease.py", content: `from locks.store import Lease


class LeaseLost(Exception):
    pass


class LeaseManager:
    def __init__(self, store, clock, ttl=10):
        self.store = store
        self.clock = clock
        self.ttl = ttl

    def acquire(self, key, owner):
        """Return a Lease if \`owner\` now holds \`key\`, else None."""
        now = self.clock.now()
        cur = self.store.get(key)
        if cur is not None and cur.expires_at > now and cur.owner != owner:
            return None
        if cur is None:
            token = self.store.next_token()
        else:
            token = cur.token
        lease = Lease(key, owner, token, now + self.ttl)
        self.store.put(lease)
        return lease

    def renew(self, lease):
        """Heartbeat: keep the lease alive for another \`ttl\` seconds from now."""
        now = self.clock.now()
        cur = self.store.get(lease.key)
        if cur is None or cur.owner != lease.owner or cur.token != lease.token:
            raise LeaseLost(lease.key)
        if cur.expires_at <= now:
            raise LeaseLost(lease.key)
        cur.expires_at = cur.expires_at + self.ttl
        lease.expires_at = cur.expires_at
        return lease

    def release(self, lease):
        cur = self.store.get(lease.key)
        if cur is not None and cur.owner == lease.owner and cur.token == lease.token:
            self.store.delete(lease.key)
            return True
        return False
` },
      { path: "locks/store.py", content: `from dataclasses import dataclass


@dataclass
class Lease:
    key: str
    owner: str
    token: int
    expires_at: float


class LeaseStore:
    """In-memory stand-in for the coordination service (think etcd / ZooKeeper).

    get/put are the only primitives. next_token() is a strictly increasing,
    store-wide counter: no two calls ever return the same value.
    """

    def __init__(self):
        self._leases = {}
        self._counter = 0

    def get(self, key):
        return self._leases.get(key)

    def put(self, lease):
        self._leases[lease.key] = lease

    def delete(self, key):
        self._leases.pop(key, None)

    def next_token(self):
        self._counter += 1
        return self._counter
` },
      { path: "locks/fenced.py", content: `class StaleToken(Exception):
    pass


class FencedLedger:
    """The protected resource. Every write carries the writer's fencing token.

    A write is refused if its token is LOWER than the highest token already
    seen, so a writer that lost its lease (and was replaced by a holder with a
    newer token) can never overwrite the new holder's work.
    """

    def __init__(self):
        self.highest = 0
        self.entries = []

    def write(self, token, entry):
        if token < self.highest:
            raise StaleToken(f"token {token} < {self.highest}")
        self.highest = token
        self.entries.append(entry)
` },
      { path: "locks/clock.py", content: `class FakeClock:
    """Seconds since an arbitrary epoch. Tests and replays drive it by hand."""

    def __init__(self, t=0.0):
        self.t = t

    def now(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds
` },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay LOCK-310",
        prompt: "worker-a heartbeats three times, then stalls. worker-b polls every 10 s, writes, and then worker-a wakes up and writes too. What does `main.py` print?",
        entry: "main.py",
        focusFile: "main.py",
        options: [
          `t=0 a holds token=1 until 10
t=9 a renewed until 40
t=19 b acquire -> None
t=29 b acquire -> None
t=39 b acquire -> None
t=49 b acquire -> 1
a's stale write ACCEPTED
['b: batch 42', 'a: batch 41 (stale)']`,
          `t=0 a holds token=1 until 10
t=9 a renewed until 19
t=19 b acquire -> 2
a's stale write rejected: token 1 < 2
['b: batch 42']`,
          `t=0 a holds token=1 until 10
t=9 a renewed until 40
t=19 b acquire -> None
t=29 b acquire -> None
t=39 b acquire -> None
t=49 b acquire -> 2
a's stale write rejected: token 1 < 2
['b: batch 42']`,
          `t=0 a holds token=1 until 10
t=9 a renewed until 19
t=19 b acquire -> 1
a's stale write ACCEPTED
['b: batch 42', 'a: batch 41 (stale)']`,
        ],
        answer: `t=0 a holds token=1 until 10
t=9 a renewed until 40
t=19 b acquire -> None
t=29 b acquire -> None
t=39 b acquire -> None
t=49 b acquire -> 1
a's stale write ACCEPTED
['b: batch 42', 'a: batch 41 (stale)']`,
        hints: [
          "`renew` adds the TTL to `cur.expires_at`, not to `now`. Apply it three times starting from 10.",
          "At t=39 the lease still says `expires_at = 40`, and `40 > 39`. At t=49 it has expired, but `cur` is not `None`: which branch picks the token?",
          "`FencedLedger.write` only refuses `token < highest`. Is `1 < 1`?",
        ],
        explanation: `Two independent bugs line up:

1. **Heartbeats stack.** \`renew\` does \`expires_at = expires_at + ttl\`, so three heartbeats push the deadline from 10 to **40** instead of to \`9 + 10 = 19\`. A worker that heartbeats N times and dies keeps the lock for N extra TTLs; that is the 40 s outage.
2. **Takeover reuses the token.** When worker-b finally acquires at t=49, the old lease row still exists, so \`acquire\` takes the \`else\` branch and copies \`cur.token\` (1). Both terms now carry token 1, and the ledger's \`1 < 1\` check is false, so worker-a's stale write is accepted.

Option 2 is what the contract promises. Options 3 and 4 each fix only one of the two bugs.`,
        timeLimitSec: 360,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Why does the fence not fence?",
        prompt: "Focus on the second symptom: worker-a's stale write is accepted even after worker-b took over. Click the line in `locks/lease.py` responsible, then pick the root cause.",
        file: "locks/lease.py",
        lines: [22, 23],
        options: [
          "A takeover of an expired lease copies the previous term's token, so the old and new holder share a fencing token and the ledger cannot tell them apart",
          "`FencedLedger.write` should compare with `<=`; the lease code is fine",
          "`next_token()` is per key, so tokens for different keys collide",
          "`acquire` should refuse to take over an expired lease until `sweep` deletes it",
        ],
        correct: 0,
        hints: [
          "When is `cur` not `None` at the moment of a takeover?",
          "Fencing works only if every new term gets a token that no earlier term had. Which line hands out an old one?",
        ],
        explanation: `\`if cur is None: next_token() else: token = cur.token\` treats "a row exists" as "this is the same term". But an expired row from a **different** owner is exactly the takeover case, and it must get a new, higher token. Reusing the token means the paused ex-holder and the new holder write with the same number, and no comparison on the ledger side can separate them.

The correct rule is: keep the token only for an idempotent re-acquire of a lease *you still hold and that is still live*; every other path calls \`next_token()\`. Making the ledger strict (\`<=\`) would break the current holder's own second write (see the next stage), and \`next_token\` is store-wide, not per key.`,
        timeLimitSec: 300,
        focusFile: "locks/lease.py",
      },
      {
        id: "s3",
        kind: "review-ai",
        title: "A one-character fence",
        prompt: "The assistant proposes a fix for the stale write. Review it against the README.",
        persona: "confident-intern",
        request: "LOCK-310: a stale holder's write got into the ledger after takeover. Smallest fix please.",
        aiReply: `The ledger accepts a token **equal** to the highest one. A stale writer has an old token, so just make the check strict:

\`\`\`python
def write(self, token, entry):
    if token <= self.highest:
        raise StaleToken(f"token {token} <= {self.highest}")
    self.highest = token
    self.entries.append(entry)
\`\`\`

Replayed \`main.py\`: a's stale write is now rejected. ✅ No changes needed in \`lease.py\`.`,
        options: [
          "Accept: equal tokens can only come from a stale writer, so rejecting them is safe",
          "Reject: a holder writes many times in one term with the same token, so its own second write is now refused; and the real defect, both terms sharing token 1, is still there (b's first write also gets refused if a wrote first)",
          "Reject: the comparison should be `token > self.highest`",
          "Reject: it raises the wrong exception type",
        ],
        correct: 1,
        hints: [
          "How many writes does one lease term usually make?",
          "With this patch, what happens to worker-b's first write if worker-a wrote with token 1 before it stalled?",
        ],
        explanation: `A fencing token identifies a **term**, not a single write. Within one term the holder writes again and again with the same token, so equal tokens are normal and must be accepted. The strict check refuses the legitimate holder's second write.

It also does not fix LOCK-310: both terms still carry token 1. If worker-a had written once before stalling, worker-b's first write (token 1, equal) would now be refused while worker-a's earlier write stands, which is the opposite of what fencing is for. The bug is upstream, in \`acquire\`: a new term must get a strictly higher token. The ledger's \`<\` check is correct as written.`,
        timeLimitSec: 360,
        focusFile: "locks/fenced.py",
      },
      {
        id: "s4",
        kind: "code",
        task: "fix",
        title: "Fix the lease manager",
        prompt: `Fix \`locks/lease.py\` so it honours the README contract:

* heartbeats set the deadline to \`now + ttl\` (no stacking);
* every new term gets a fresh token from \`store.next_token()\`; only a live re-acquire by the same owner keeps its token.

Do not change \`FencedLedger\`. Hidden tests include:

\`\`\`
✗ test_takeover_of_expired_lease_gets_a_newer_token
  AssertionError: (1, 1)
✗ test_many_heartbeats_do_not_accumulate
  AssertionError: 1010.0
\`\`\``,
        editable: ["locks/lease.py"],
        tests: [
          { path: "tests/test_lease_hidden.py", content: `from locks.clock import FakeClock
from locks.fenced import FencedLedger, StaleToken
from locks.lease import LeaseLost, LeaseManager
from locks.store import LeaseStore


def setup(ttl=10):
    clock = FakeClock()
    return clock, LeaseManager(LeaseStore(), clock, ttl=ttl)


def test_renew_extends_from_now_not_from_old_expiry():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    for _ in range(3):
        clock.advance(3)
        mgr.renew(a)
    assert a.expires_at == 19, a.expires_at
    assert mgr.store.get("k").expires_at == 19


def test_many_heartbeats_do_not_accumulate():
    clock, mgr = setup(ttl=10)
    a = mgr.acquire("k", "a")
    for _ in range(100):
        clock.advance(1)
        mgr.renew(a)
    assert a.expires_at == 110, a.expires_at


def test_crashed_holder_frees_lock_one_ttl_after_last_heartbeat():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    clock.advance(9)
    mgr.renew(a)
    clock.advance(9.5)
    assert mgr.acquire("k", "b") is None
    clock.advance(0.5)
    b = mgr.acquire("k", "b")
    assert b is not None and b.owner == "b"


def test_takeover_of_expired_lease_gets_a_newer_token():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    clock.advance(10)
    b = mgr.acquire("k", "b")
    assert b is not None
    assert b.token > a.token, (a.token, b.token)


def test_reacquire_after_own_expiry_gets_newer_token():
    clock, mgr = setup()
    a1 = mgr.acquire("k", "a")
    clock.advance(15)
    a2 = mgr.acquire("k", "a")
    assert a2.token > a1.token


def test_tokens_are_unique_across_keys():
    clock, mgr = setup()
    x = mgr.acquire("x", "a")
    y = mgr.acquire("y", "a")
    assert x.token != y.token


def test_stale_writer_is_fenced_out():
    clock, mgr = setup()
    ledger = FencedLedger()
    a = mgr.acquire("k", "a")
    ledger.write(a.token, "a1")
    clock.advance(30)
    b = mgr.acquire("k", "b")
    ledger.write(b.token, "b1")
    try:
        ledger.write(a.token, "a2")
        assert False, "stale write accepted"
    except StaleToken:
        pass
    assert ledger.entries == ["a1", "b1"]


def test_holder_can_write_repeatedly_with_same_token():
    clock, mgr = setup()
    ledger = FencedLedger()
    a = mgr.acquire("k", "a")
    for i in range(3):
        ledger.write(a.token, i)
        clock.advance(3)
        mgr.renew(a)
    assert ledger.entries == [0, 1, 2]


def test_renew_after_expiry_or_takeover_raises():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    clock.advance(10)
    try:
        mgr.renew(a)
        assert False, "renewed a dead lease"
    except LeaseLost:
        pass
    b = mgr.acquire("k", "b")
    try:
        mgr.renew(a)
        assert False, "renewed someone else's lease"
    except LeaseLost:
        pass
    assert mgr.renew(b).expires_at == 20


def test_live_reacquire_by_same_owner_is_idempotent():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    clock.advance(4)
    again = mgr.acquire("k", "a")
    assert again.token == a.token
    assert again.expires_at == 14
    assert mgr.acquire("k", "b") is None


def test_release_only_by_current_holder():
    clock, mgr = setup()
    a = mgr.acquire("k", "a")
    clock.advance(10)
    b = mgr.acquire("k", "b")
    assert mgr.release(a) is False
    assert mgr.release(b) is True
    assert mgr.store.get("k") is None
` },
        ],
        solution: {
          "locks/lease.py": `from locks.store import Lease


class LeaseLost(Exception):
    pass


class LeaseManager:
    def __init__(self, store, clock, ttl=10):
        self.store = store
        self.clock = clock
        self.ttl = ttl

    def acquire(self, key, owner):
        """Return a Lease if \`owner\` now holds \`key\`, else None."""
        now = self.clock.now()
        cur = self.store.get(key)
        if cur is not None and cur.expires_at > now and cur.owner != owner:
            return None
        if cur is not None and cur.owner == owner and cur.expires_at > now:
            # Idempotent re-acquire of a lease we still hold: keep the token.
            token = cur.token
        else:
            # A new term (first acquire, takeover, or our own lease lapsed):
            # it MUST get a fresh, higher fencing token, or a paused ex-holder
            # writing with the old token is indistinguishable from us.
            token = self.store.next_token()
        lease = Lease(key, owner, token, now + self.ttl)
        self.store.put(lease)
        return lease

    def renew(self, lease):
        """Heartbeat: keep the lease alive for another \`ttl\` seconds from now."""
        now = self.clock.now()
        cur = self.store.get(lease.key)
        if cur is None or cur.owner != lease.owner or cur.token != lease.token:
            raise LeaseLost(lease.key)
        if cur.expires_at <= now:
            raise LeaseLost(lease.key)
        cur.expires_at = now + self.ttl  # a heartbeat moves the deadline, it does not stack TTLs
        lease.expires_at = cur.expires_at
        return lease

    def release(self, lease):
        cur = self.store.get(lease.key)
        if cur is not None and cur.owner == lease.owner and cur.token == lease.token:
            self.store.delete(lease.key)
            return True
        return False
`,
        },
        hints: [
          "One line in `renew`: what should the deadline be relative to?",
          "In `acquire`, list the cases: free key, expired lease of someone else, expired lease of mine, live lease of mine. Which ONE keeps the token?",
          "`if cur is not None and cur.owner == owner and cur.expires_at > now: token = cur.token` else `next_token()`.",
        ],
        explanation: `Two one-line changes, both about **time-bounded identity**:

* \`renew\`: \`cur.expires_at = now + self.ttl\`. A heartbeat says "I am alive now", so the lease must die one TTL after the *last* heartbeat. Adding to the old deadline turns every heartbeat into credit that a dead process keeps spending.
* \`acquire\`: keep the token only for a live re-acquire by the same owner. Takeovers, and re-acquires after your own lease lapsed, are new terms and call \`next_token()\`. The second case matters too: if your lease lapsed, someone may have held it in between, and your old self may still have writes in flight.

With strictly increasing tokens per term, \`FencedLedger\`'s \`token < highest\` check is exactly right: same-term writes pass, older-term writes fail.`,
        timeLimitSec: 900,
        focusFile: "locks/lease.py",
      },
    ],
  },
  {
    id: "l4-d-ts-histogram-le-buckets",
    title: "The 250 ms That Counted as Slow",
    level: 4,
    rating: 2000,
    lang: "typescript",
    domain: "observability",
    companies: ["google", "apple", "atlassian"],
    tags: ["histogram", "binary-search", "inclusive-bounds", "quantile", "feature"],
    summary: "Latencies exactly on a bucket bound land one bucket too high, the SLO dashboard under-reports, and p50 still needs implementing.",
    context: `You've joined the observability team that owns **promlite**, the in-process metrics library every TypeScript service links.

Ticket **OBS-212**: *"The checkout load test is pinned at exactly 250 ms, yet the SLO panel says only 14% of requests finish within 250 ms."*

Ticket **OBS-219** (yours next): implement \`quantile()\` so the services can log p50/p99 without a Prometheus server.

Read \`README.md\` first.`,
    persona: "tunnel-vision",
    files: [
      {
        path: "README.md",
        content: `# promlite: Prometheus-compatible histograms

A histogram has fixed **upper bounds** \`b0 < b1 < ... < bn-1\` plus an implicit
\`+Inf\` bucket. Bounds are **inclusive** ("le" = less than or equal):

| value | bucket |
|-------|--------|
| \`v <= b0\` | 0 |
| \`b(i-1) < v <= b(i)\` | i |
| \`v > b(n-1)\` | +Inf (index n) |

\`counts[i]\` holds per-bucket counts; the exposition format and the SLO code use
**cumulative** counts (\`le="0.25"\` = everything \`<= 0.25\`).

## quantile(h, q) (OBS-219)

Same estimate as PromQL \`histogram_quantile\`:

* \`q\` must be in \`(0, 1]\`, else throw \`RangeError\`. Empty histogram -> \`NaN\`.
* \`rank = q * count\`. Find the first bucket whose cumulative count is \`>= rank\`.
* If that is the \`+Inf\` bucket, return the highest finite bound.
* Otherwise interpolate linearly between the bucket's lower bound (previous
  bound, or **0** for the first bucket) and its upper bound:
  \`lower + (upper - lower) * (rank - countBelow) / countInBucket\`.

| file | role |
|------|------|
| \`src/buckets.ts\` | bucket layouts and \`bucketIndex\` |
| \`src/histogram.ts\` | \`Histogram\`: observe, cumulative |
| \`src/exporter.ts\` | text exposition |
| \`src/slo.ts\` | \`fractionWithin\` for the SLO panel |
| \`src/quantile.ts\` | \`quantile\` (TODO) |
| \`src/main.ts\` | OBS-212 replay |
`,
        language: "markdown",
      },
      { path: "src/main.ts", content: `import { LATENCY_SECONDS } from './buckets';
import { expose } from './exporter';
import { Histogram } from './histogram';
import { fractionWithin } from './slo';

// OBS-212: "checkout p99 SLO says 0% of requests finish within 250ms, but the
// load test is pinned at exactly 250ms." Replay of the load-test samples:
const h = new Histogram('checkout_latency_seconds', LATENCY_SECONDS.slice(4, 8));
for (const v of [0.1, 0.25, 0.25, 0.25, 0.3, 0.5, 1.2]) h.observe(v);

console.log(expose(h));
console.log(\`within 250ms: \${fractionWithin(h, 0.25).toFixed(3)}\`);
` },
      { path: "src/buckets.ts", content: `/**
 * Bucket layouts. Boundaries are UPPER bounds and are INCLUSIVE ("le" = less
 * than or equal), Prometheus style: an observation of exactly 0.25 s belongs to
 * the le="0.25" bucket. A final implicit +Inf bucket catches everything else.
 */
export const LATENCY_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export function linearBuckets(start: number, width: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i * width);
}

/**
 * Index of the bucket that \`value\` falls into: the first bound >= value.
 * Returns bounds.length for the +Inf bucket.
 */
export function bucketIndex(bounds: number[], value: number): number {
  let lo = 0;
  let hi = bounds.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bounds[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
` },
      { path: "src/histogram.ts", content: `import { bucketIndex } from './buckets';

export class Histogram {
  /** counts[i] = observations in bucket i ONLY (not cumulative). Last slot is +Inf. */
  readonly counts: number[];
  sum = 0;
  count = 0;

  constructor(readonly name: string, readonly bounds: number[]) {
    for (let i = 1; i < bounds.length; i++) {
      if (!(bounds[i] > bounds[i - 1])) throw new Error(\`\${name}: bounds must be strictly increasing\`);
    }
    this.counts = new Array(bounds.length + 1).fill(0);
  }

  observe(value: number): void {
    this.counts[bucketIndex(this.bounds, value)]++;
    this.sum += value;
    this.count++;
  }

  /** Cumulative counts per bound, the shape the exposition format wants. */
  cumulative(): { le: string; count: number }[] {
    let running = 0;
    const out: { le: string; count: number }[] = [];
    for (let i = 0; i < this.counts.length; i++) {
      running += this.counts[i];
      out.push({ le: i < this.bounds.length ? String(this.bounds[i]) : '+Inf', count: running });
    }
    return out;
  }
}
` },
      { path: "src/exporter.ts", content: `import { Histogram } from './histogram';

/** Prometheus text exposition for one histogram. */
export function expose(h: Histogram): string {
  const lines = [\`# TYPE \${h.name} histogram\`];
  for (const { le, count } of h.cumulative()) {
    lines.push(\`\${h.name}_bucket{le="\${le}"} \${count}\`);
  }
  lines.push(\`\${h.name}_sum \${+h.sum.toFixed(6)}\`);
  lines.push(\`\${h.name}_count \${h.count}\`);
  return lines.join('\\n');
}
` },
      { path: "src/slo.ts", content: `import { Histogram } from './histogram';

/**
 * Fraction of requests at or under \`thresholdSeconds\`. Only exact when the
 * threshold is one of the bucket bounds (the SLO dashboards guarantee that).
 */
export function fractionWithin(h: Histogram, thresholdSeconds: number): number {
  if (h.count === 0) return 1;
  const row = h.cumulative().find((r) => r.le !== '+Inf' && Number(r.le) === thresholdSeconds);
  if (!row) throw new Error(\`no bucket bound at \${thresholdSeconds}\`);
  return row.count / h.count;
}
` },
      { path: "src/quantile.ts", content: `import { Histogram } from './histogram';

/**
 * Estimate the q-quantile (0 <= q <= 1) from bucket counts, like PromQL's
 * histogram_quantile(). NOT IMPLEMENTED YET: see ticket OBS-219.
 */
export function quantile(h: Histogram, q: number): number {
  throw new Error('quantile: not implemented');
}
` },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay OBS-212",
        prompt: "Seven samples, three of them exactly 0.25 s, go into a histogram with bounds `[0.1, 0.25, 0.5, 1]`. What does `src/main.ts` print?",
        entry: "src/main.ts",
        focusFile: "src/main.ts",
        options: [
          `# TYPE checkout_latency_seconds histogram
checkout_latency_seconds_bucket{le="0.1"} 0
checkout_latency_seconds_bucket{le="0.25"} 1
checkout_latency_seconds_bucket{le="0.5"} 5
checkout_latency_seconds_bucket{le="1"} 6
checkout_latency_seconds_bucket{le="+Inf"} 7
checkout_latency_seconds_sum 2.85
checkout_latency_seconds_count 7
within 250ms: 0.143`,
          `# TYPE checkout_latency_seconds histogram
checkout_latency_seconds_bucket{le="0.1"} 1
checkout_latency_seconds_bucket{le="0.25"} 4
checkout_latency_seconds_bucket{le="0.5"} 6
checkout_latency_seconds_bucket{le="1"} 6
checkout_latency_seconds_bucket{le="+Inf"} 7
checkout_latency_seconds_sum 2.85
checkout_latency_seconds_count 7
within 250ms: 0.571`,
          `# TYPE checkout_latency_seconds histogram
checkout_latency_seconds_bucket{le="0.1"} 0
checkout_latency_seconds_bucket{le="0.25"} 1
checkout_latency_seconds_bucket{le="0.5"} 4
checkout_latency_seconds_bucket{le="1"} 1
checkout_latency_seconds_bucket{le="+Inf"} 1
checkout_latency_seconds_sum 2.85
checkout_latency_seconds_count 7
within 250ms: 0.143`,
          `# TYPE checkout_latency_seconds histogram
checkout_latency_seconds_bucket{le="0.1"} 0
checkout_latency_seconds_bucket{le="0.25"} 1
checkout_latency_seconds_bucket{le="0.5"} 5
checkout_latency_seconds_bucket{le="1"} 6
checkout_latency_seconds_bucket{le="+Inf"} 7
checkout_latency_seconds_sum 2.85
checkout_latency_seconds_count 7
within 250ms: 0.000`,
        ],
        answer: `# TYPE checkout_latency_seconds histogram
checkout_latency_seconds_bucket{le="0.1"} 0
checkout_latency_seconds_bucket{le="0.25"} 1
checkout_latency_seconds_bucket{le="0.5"} 5
checkout_latency_seconds_bucket{le="1"} 6
checkout_latency_seconds_bucket{le="+Inf"} 7
checkout_latency_seconds_sum 2.85
checkout_latency_seconds_count 7
within 250ms: 0.143`,
        hints: [
          "`LATENCY_SECONDS.slice(4, 8)` is `[0.1, 0.25, 0.5, 1]`.",
          "Run `bucketIndex` for 0.1: the loop moves `lo` past a bound whenever `bound <= value`. Where does 0.1 end up?",
          "Every value that sits exactly on a bound moves one bucket up; `cumulative()` itself is correct.",
        ],
        explanation: `\`bucketIndex\` advances past any bound that is \`<= value\`, so it returns the first bound **strictly greater** than the value. Every sample sitting exactly on a bound is pushed one bucket up: 0.1 -> (0.1, 0.25], each 0.25 -> (0.25, 0.5], 0.5 -> (0.5, 1]. Per-bucket counts become \`[0, 1, 4, 1, 1]\` instead of \`[1, 3, 2, 0, 1]\`.

\`cumulative()\` and the exporter are fine, so the cumulative lines are 0, 1, 5, 6, 7, and the SLO panel reads \`1 / 7 = 0.143\` instead of \`4 / 7 = 0.571\`. \`_sum\` and \`_count\` never use the bucket index, so they are right, which is why nobody noticed. Option 3 forgets that exposition is cumulative.`,
        timeLimitSec: 360,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Point at the boundary",
        prompt: "Click the line that sends a value equal to a bound into the next bucket, then choose the root cause.",
        file: "src/buckets.ts",
        lines: [21],
        options: [
          "The search finds the first bound > value (upper-exclusive) while the contract says le, the first bound >= value; the comparison must be `<`",
          "`(lo + hi) >> 1` overflows for large arrays",
          "`hi` should start at `bounds.length - 1`, otherwise +Inf is unreachable",
          "Floating-point error: 0.25 is not exactly representable, so it compares greater than itself",
        ],
        correct: 0,
        hints: [
          "This is a lower-bound / upper-bound binary search. Which one does the doc comment ask for?",
          "0.25 is exactly representable in binary (it is 2^-2), so floats are not the excuse here.",
        ],
        explanation: `The doc comment says "the first bound >= value". The loop invariant \`if (bounds[mid] <= value) lo = mid + 1\` skips every bound equal to the value, so it implements *upper_bound* (first bound \`> value\`) instead of *lower_bound*. Changing it to \`bounds[mid] < value\` makes equal values stop at their own bound.

\`>> 1\` is safe for any array that fits in memory, \`hi = bounds.length\` is what makes the +Inf slot reachable, and 0.25, 0.5 and 1 are exact binary fractions. Latency tests pinned at round numbers are precisely when "exactly on the bound" matters.`,
        timeLimitSec: 240,
        focusFile: "src/buckets.ts",
      },
      {
        id: "s3",
        kind: "mcq",
        title: "Blast radius",
        prompt: "Before the fix ships, the on-call wants to know which numbers in the OBS-212 replay were wrong. Select **all** that were affected by the `bucketIndex` bug.",
        options: [
          "The exported `le=\"0.25\"` line",
          "The SLO value `fractionWithin(h, 0.25)`",
          "`checkout_latency_seconds_sum`",
          "`checkout_latency_seconds_count`",
          "The exported `le=\"+Inf\"` line",
          "The exported `le=\"1\"` line",
        ],
        correct: [0, 1],
        hints: [
          "`_sum` and `_count` are updated in `observe` without the bucket index.",
          "Cumulative `le=\"1\"` counts everything <= 1. Did any sample move across the 1.0 bound?",
        ],
        explanation: `Only cumulative lines whose bound had a sample sitting exactly on it, or just below it, change. \`le="0.25"\` (1 instead of 4) and the SLO built on it are wrong. So is \`le="0.5"\` (5 instead of 6), which was not offered.

\`le="1"\` is 6 either way: the 0.5 sample moved from (0.25, 0.5] to (0.5, 1], but both are still <= 1, and no sample was exactly 1. \`+Inf\` always equals \`count\`. \`_sum\` and \`_count\` do not depend on buckets at all. The lesson: an off-by-one in bucketing corrupts *some* cumulative lines and leaves totals intact, which makes it easy to miss in a quick sanity check.`,
        timeLimitSec: 300,
        focusFile: "src/histogram.ts",
      },
      {
        id: "s4",
        kind: "code",
        task: "feature",
        title: "OBS-219: quantile() on correct buckets",
        prompt: `Implement \`quantile(h, q)\` in \`src/quantile.ts\` exactly as the README specifies, and fix \`bucketIndex\` so the buckets it reads are right.

Follow the existing pattern: read \`h.counts\` and \`h.bounds\`; do not add state to \`Histogram\`. Hidden tests include:

\`\`\`
✗ median interpolates linearly inside its bucket
  Error: quantile: not implemented
✗ a value equal to a bound lands in that bound (le is inclusive)
  Expected: 2 to be 1
\`\`\``,
        editable: ["src/quantile.ts", "src/buckets.ts"],
        tests: [
          { path: "tests/quantile.test.ts", content: `import { bucketIndex, linearBuckets, LATENCY_SECONDS } from '../src/buckets';
import { expose } from '../src/exporter';
import { Histogram } from '../src/histogram';
import { quantile } from '../src/quantile';
import { fractionWithin } from '../src/slo';

function hist(bounds: number[], values: number[]): Histogram {
  const h = new Histogram('t', bounds);
  for (const v of values) h.observe(v);
  return h;
}

test('a value equal to a bound lands in that bound (le is inclusive)', () => {
  const b = [0.1, 0.25, 0.5, 1];
  expect(bucketIndex(b, 0.25)).toBe(1);
  expect(bucketIndex(b, 0.1)).toBe(0);
  expect(bucketIndex(b, 1)).toBe(3);
  expect(bucketIndex(b, 0.2500001)).toBe(2);
  expect(bucketIndex(b, 0)).toBe(0);
  expect(bucketIndex(b, 7)).toBe(4);
});

test('OBS-212: 4 of 7 samples are within 250ms', () => {
  const h = hist(LATENCY_SECONDS.slice(4, 8), [0.1, 0.25, 0.25, 0.25, 0.3, 0.5, 1.2]);
  expect(h.counts).toEqual([1, 3, 2, 0, 1]);
  expect(fractionWithin(h, 0.25)).toBeCloseTo(4 / 7, 9);
  expect(expose(h)).toContain('t_bucket{le="0.5"} 6');
});

test('median interpolates linearly inside its bucket', () => {
  const h = hist([0.1, 0.25, 0.5, 1], [0.1, 0.25, 0.25, 0.25, 0.3, 0.5, 1.2]);
  // rank 3.5 -> bucket (0.1, 0.25], 1 below, 3 inside: 0.1 + 0.15 * 2.5/3
  expect(quantile(h, 0.5)).toBeCloseTo(0.225, 9);
});

test('quantile at an exact bucket edge returns that bound', () => {
  const h = hist([1, 2, 3, 4], [1, 2, 3, 4]);
  expect(quantile(h, 0.5)).toBeCloseTo(2, 9);
  expect(quantile(h, 0.25)).toBeCloseTo(1, 9);
  expect(quantile(h, 1)).toBeCloseTo(4, 9);
});

test('first bucket interpolates from 0', () => {
  const h = hist([10, 20], [1, 2, 3, 4]);
  expect(quantile(h, 0.5)).toBeCloseTo(5, 9);
});

test('rank in the +Inf bucket returns the highest finite bound', () => {
  const h = hist([0.1, 0.25, 0.5, 1], [0.1, 0.25, 0.25, 0.25, 0.3, 0.5, 1.2]);
  expect(quantile(h, 0.99)).toBe(1);
});

test('empty buckets in the middle are skipped', () => {
  const h = hist(linearBuckets(10, 10, 5), [5, 5, 45, 45]); // bounds 10..50
  expect(quantile(h, 0.5)).toBeCloseTo(10, 9);
  expect(quantile(h, 0.75)).toBeCloseTo(45, 9);
});

test('empty histogram gives NaN; q outside (0,1] throws', () => {
  expect(Number.isNaN(quantile(new Histogram('e', [1, 2]), 0.5))).toBe(true);
  const h = hist([1, 2], [1]);
  expect(() => quantile(h, 0)).toThrow();
  expect(() => quantile(h, 1.5)).toThrow();
});
` },
        ],
        solution: {
          "src/buckets.ts": `/**
 * Bucket layouts. Boundaries are UPPER bounds and are INCLUSIVE ("le" = less
 * than or equal), Prometheus style: an observation of exactly 0.25 s belongs to
 * the le="0.25" bucket. A final implicit +Inf bucket catches everything else.
 */
export const LATENCY_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export function linearBuckets(start: number, width: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i * width);
}

/**
 * Index of the bucket that \`value\` falls into: the first bound >= value.
 * Returns bounds.length for the +Inf bucket.
 */
export function bucketIndex(bounds: number[], value: number): number {
  let lo = 0;
  let hi = bounds.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bounds[mid] < value) lo = mid + 1; // equal belongs HERE: le is inclusive
    else hi = mid;
  }
  return lo;
}
`,
          "src/quantile.ts": `import { Histogram } from './histogram';

/**
 * Estimate the q-quantile (0 < q <= 1) from bucket counts, like PromQL's
 * histogram_quantile(): find the bucket holding the q * count-th observation
 * and interpolate linearly inside it, assuming values are spread evenly.
 */
export function quantile(h: Histogram, q: number): number {
  if (!(q > 0 && q <= 1)) throw new RangeError(\`quantile: q must be in (0, 1], got \${q}\`);
  if (h.count === 0) return NaN;
  const rank = q * h.count;
  let below = 0; // observations in buckets before i
  for (let i = 0; i < h.counts.length; i++) {
    const inBucket = h.counts[i];
    if (below + inBucket >= rank) {
      // The +Inf bucket has no upper bound: report the highest finite one.
      if (i === h.bounds.length) return h.bounds[h.bounds.length - 1];
      const lower = i === 0 ? 0 : h.bounds[i - 1];
      const upper = h.bounds[i];
      return lower + ((upper - lower) * (rank - below)) / inBucket;
    }
    below += inBucket;
  }
  return h.bounds[h.bounds.length - 1];
}
`,
        },
        hints: [
          "Validate `q` first, then handle `count === 0`.",
          "Walk the per-bucket counts keeping `below` (sum of earlier buckets). The first bucket with `below + counts[i] >= rank` holds the rank.",
          "Because it is the FIRST such bucket and rank > 0, `counts[i]` is never 0 there, so the division is safe.",
        ],
        explanation: `Walking per-bucket counts with a running \`below\` gives both numbers the interpolation needs: \`rank - below\` is how far into the bucket the rank is, and \`counts[i]\` is the bucket's width in observations. The README's three edge cases map to three lines: \`RangeError\` for bad \`q\`, \`NaN\` for an empty histogram, and the highest finite bound when the rank falls in \`+Inf\` (there is no upper edge to interpolate towards).

Requiring \`q > 0\` is what keeps the division safe: with \`rank > 0\`, the first bucket with \`below + counts[i] >= rank\` must contain at least one observation. The quantile is only as good as the buckets it reads, so the \`<\` fix in \`bucketIndex\` is part of the feature: with the old search, a p50 over three samples of exactly 1 s would interpolate inside (1, 2] instead of returning 1.`,
        timeLimitSec: 900,
        focusFile: "src/quantile.ts",
      },
    ],
  },
  {
    id: "l4-d-js-resolver-n-plus-one",
    title: "The Board That Named the Wrong Author",
    level: 4,
    rating: 2300,
    lang: "javascript",
    domain: "graphql",
    companies: ["atlassian", "meta", "amazon"],
    tags: ["dataloader", "n-plus-one", "batching", "event-loop", "optimise"],
    summary: "A batching loader assumes the database returns rows in key order, and the comments field still issues one query per issue.",
    context: `You're on the **boards** team. The issue board is served by a small GraphQL-style executor: each field has a resolver, and a request-scoped \`BatchLoader\` collects lookups so a whole page of authors costs one query.

Two tickets landed the same morning:

* **BUG-1204**: *"Issues show the wrong author. It looks random, but it's the same wrong name on every refresh."*
* **PERF-77**: *"The 2 000-issue board takes 4+ seconds. The DB dashboard shows thousands of tiny \`comments\` queries per page load."*

Read \`README.md\` for the loader contract.`,
    persona: "confident-intern",
    files: [
      {
        path: "README.md",
        content: `# boards-api: issue board resolvers

## Execution model

\`execute(ctx, projectId, selection)\` loads the project's issues, then resolves
each requested field. Object fields (\`author\`, \`comments\`) have resolvers in
\`src/resolvers.js\`; sibling fields resolve concurrently.

## BatchLoader contract (src/loader.js)

* \`load(key)\` returns a promise and is cached per key for the request.
* All keys requested before the next macrotask are passed to \`batchFn(keys)\`
  in **one** call.
* \`batchFn\` must resolve to an array **the same length as \`keys\`**, where
  \`values[i]\` is the value for \`keys[i]\` (\`null\` if not found).

## Database (src/db.js)

Every method is one round trip (~2 ms) and is counted in \`db.stats.queries\`.
\`IN (...)\` queries return rows \`ORDER BY id\` and **skip** ids that don't exist.

A board page must cost a **constant** number of queries, whatever its size.

| file | role |
|------|------|
| \`src/db.js\` | fake SQL driver |
| \`src/loader.js\` | \`BatchLoader\` |
| \`src/context.js\` | per-request context: loaders live here |
| \`src/resolvers.js\` | field resolvers |
| \`src/executor.js\` | walks the selection |
| \`src/seed.js\` | fixture generator for load tests |
| \`src/main.js\` | 3-issue replay of BUG-1204 |
`,
        language: "markdown",
      },
      { path: "src/main.js", content: `const { Db } = require('./db');
const { createContext } = require('./context');
const { execute } = require('./executor');

// PERF-77 / BUG-1204 replay: a 3-issue board.
const db = new Db({
  users: [
    { id: 1, name: 'ana' },
    { id: 2, name: 'ben' },
    { id: 3, name: 'chen' },
  ],
  issues: [
    { id: 10, projectId: 'JIRA', title: 'Login loop', authorId: 3 },
    { id: 11, projectId: 'JIRA', title: 'Slow board', authorId: 1 },
    { id: 12, projectId: 'JIRA', title: 'Dark mode', authorId: 3 },
  ],
  comments: [
    { id: 100, issueId: 10, authorId: 2, body: 'repro on Safari' },
    { id: 101, issueId: 12, authorId: 1, body: '+1' },
  ],
});

execute(createContext(db), 'JIRA', {
  title: true,
  author: { name: true },
  comments: { body: true, author: { name: true } },
}).then((issues) => {
  for (const i of issues) {
    const cs = i.comments.map((c) => \`\${c.author.name}: \${c.body}\`).join('; ');
    console.log(\`\${i.title} by \${i.author.name} [\${cs}]\`);
  }
  console.log(\`queries: \${db.stats.queries}\`);
});
` },
      { path: "src/context.js", content: `const { BatchLoader } = require('./loader');

// One context per incoming request, so caches never leak between users.
function createContext(db) {
  return {
    db,
    userLoader: new BatchLoader(async (ids) => db.usersByIds(ids)),
  };
}

module.exports = { createContext };
` },
      { path: "src/resolvers.js", content: `// Field resolvers, GraphQL style: each field gets (parent, ctx) and returns a
// value or a promise. The executor resolves sibling fields concurrently.
const resolvers = {
  Query: {
    issues: (_, ctx, args) => ctx.db.issuesByProject(args.projectId),
  },
  Issue: {
    author: (issue, ctx) => ctx.userLoader.load(issue.authorId),
    comments: (issue, ctx) => ctx.db.commentsByIssue(issue.id),
  },
  Comment: {
    author: (comment, ctx) => ctx.userLoader.load(comment.authorId),
  },
};

module.exports = { resolvers };
` },
      { path: "src/loader.js", content: `// Request-scoped batching loader (the DataLoader pattern).
//
// load(key) returns a promise. All keys requested in the same tick are
// collected and passed to batchFn ONCE, after the current microtasks have run.
// batchFn(keys) must resolve to an array of values in the SAME ORDER as keys
// (values[i] belongs to keys[i]).
class BatchLoader {
  constructor(batchFn) {
    this.batchFn = batchFn;
    this.cache = new Map();
    this.queue = [];
  }

  load(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const p = new Promise((resolve, reject) => {
      this.queue.push({ key, resolve, reject });
      if (this.queue.length === 1) setTimeout(() => this.dispatch(), 0);
    });
    this.cache.set(key, p);
    return p;
  }

  async dispatch() {
    const batch = this.queue;
    this.queue = [];
    try {
      const values = await this.batchFn(batch.map((b) => b.key));
      batch.forEach((b, i) => b.resolve(values[i]));
    } catch (err) {
      batch.forEach((b) => b.reject(err));
    }
  }
}

module.exports = { BatchLoader };
` },
      { path: "src/executor.js", content: `const { resolvers } = require('./resolvers');

// A tiny executor for queries shaped like
//   { issues(projectId) { id title author { name } comments { body author { name } } } }
// \`selection\` maps field name -> sub-selection (or true for a scalar).
// Object fields have a resolver; scalar fields are read straight off the row.
async function resolveObject(type, row, selection, ctx) {
  const out = {};
  await Promise.all(Object.entries(selection).map(async ([field, sub]) => {
    const fn = resolvers[type] && resolvers[type][field];
    const value = fn ? await fn(row, ctx) : row[field];
    out[field] = sub === true ? value : await resolveValue(childType(type, field), value, sub, ctx);
  }));
  return out;
}

async function resolveValue(type, value, sub, ctx) {
  if (value == null) return null;
  if (Array.isArray(value)) return Promise.all(value.map((v) => resolveObject(type, v, sub, ctx)));
  return resolveObject(type, value, sub, ctx);
}

const CHILD_TYPES = {
  'Issue.author': 'User',
  'Issue.comments': 'Comment',
  'Comment.author': 'User',
};
function childType(type, field) {
  return CHILD_TYPES[\`\${type}.\${field}\`];
}

async function execute(ctx, projectId, selection) {
  const issues = await resolvers.Query.issues(null, ctx, { projectId });
  return resolveValue('Issue', issues, selection, ctx);
}

module.exports = { execute };
` },
      { path: "src/db.js", content: `// Fake SQL database. Every query pays a fixed round-trip cost (LATENCY_MS of
// blocking work, like a synchronous driver) and is counted in db.stats.
const LATENCY_MS = 2;

function roundTrip(db) {
  db.stats.queries++;
  const end = Date.now() + LATENCY_MS;
  while (Date.now() < end) { /* waiting on the network */ }
}

class Db {
  constructor({ users, issues, comments }) {
    this.users = users;       // [{ id, name }]
    this.issues = issues;     // [{ id, projectId, title, authorId }]
    this.comments = comments; // [{ id, issueId, authorId, body }]
    this.stats = { queries: 0 };
  }

  /** SELECT * FROM issues WHERE projectId = ? ORDER BY id */
  issuesByProject(projectId) {
    roundTrip(this);
    return this.issues.filter((i) => i.projectId === projectId);
  }

  /** SELECT * FROM users WHERE id IN (...) ORDER BY id. Missing ids are simply absent. */
  usersByIds(ids) {
    roundTrip(this);
    const want = new Set(ids);
    return this.users.filter((u) => want.has(u.id)).sort((a, b) => a.id - b.id);
  }

  /** SELECT * FROM comments WHERE issueId = ? ORDER BY id */
  commentsByIssue(issueId) {
    roundTrip(this);
    return this.comments.filter((c) => c.issueId === issueId);
  }

  /** SELECT * FROM comments WHERE issueId IN (...) ORDER BY id */
  commentsByIssueIds(issueIds) {
    roundTrip(this);
    const want = new Set(issueIds);
    return this.comments.filter((c) => want.has(c.issueId));
  }
}

module.exports = { Db };
` },
      { path: "src/seed.js", content: `// Deterministic fixture generator shared by main.js and the load tests.
function seed({ users, issues, commentsPerIssue }) {
  const u = [];
  for (let i = 1; i <= users; i++) u.push({ id: i, name: \`user\${i}\` });
  const is = [];
  const cs = [];
  let cid = 1;
  for (let i = 1; i <= issues; i++) {
    is.push({ id: i, projectId: 'JIRA', title: \`Issue \${i}\`, authorId: ((i * 7) % users) + 1 });
    for (let k = 0; k < commentsPerIssue; k++) {
      cs.push({ id: cid, issueId: i, authorId: ((cid * 3) % users) + 1, body: \`c\${cid}\` });
      cid++;
    }
  }
  return { users: u, issues: is, comments: cs };
}

module.exports = { seed };
` },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay BUG-1204",
        prompt: "Three issues (authors 3, 1, 3) and two comments (authors 2, 1). Work out which keys reach `usersByIds` in which order, and what comes back. What does `src/main.js` print?",
        entry: "src/main.js",
        focusFile: "src/main.js",
        options: [
          `Login loop by ana [chen: repro on Safari]
Slow board by ben []
Dark mode by ana [ben: +1]
queries: 5`,
          `Login loop by chen [ben: repro on Safari]
Slow board by ana []
Dark mode by chen [ana: +1]
queries: 5`,
          `Login loop by ana [ben: repro on Safari]
Slow board by chen []
Dark mode by ana [chen: +1]
queries: 6`,
          `Login loop by ana [chen: repro on Safari]
Slow board by ben []
Dark mode by ana [ben: +1]
queries: 3`,
        ],
        answer: `Login loop by ana [chen: repro on Safari]
Slow board by ben []
Dark mode by ana [ben: +1]
queries: 5`,
        hints: [
          "The loader dispatches in a `setTimeout`. The comments resolver is synchronous, so comment authors are requested before that timer fires: one batch.",
          "Keys in request order: 3 (issue 10), 1 (issue 11), issue 12 hits the cache, then 2 (comment 100), comment 101 hits the cache for 1. So keys = [3, 1, 2].",
          "`usersByIds` returns rows ORDER BY id: [ana, ben, chen]. The loader resolves keys[i] with values[i].",
        ],
        explanation: `All \`load\` calls happen in microtasks before the loader's \`setTimeout(0)\` fires, so there is a single batch with keys **[3, 1, 2]** (issue 12's 3 and comment 101's 1 come from the cache). \`usersByIds\` answers \`ORDER BY id\`: \`[ana(1), ben(2), chen(3)]\`. The loader pairs by position: 3 -> ana, 1 -> ben, 2 -> chen.

That explains "random but stable" wrong authors: the mapping depends only on the order keys were requested, which is deterministic for a given board. The query count is 1 (issues) + **3** (one \`commentsByIssue\` per issue) + 1 (users) = 5. Option 2 is the correct data, option 3 assumes two batches, option 4 assumes comments are already batched.`,
        timeLimitSec: 420,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Who broke the contract?",
        prompt: "Click the line responsible for BUG-1204 and choose the root cause.",
        file: "src/context.js",
        lines: [7],
        options: [
          "The batch function returns the DB rows as-is; they are ordered by id and skip missing users, but the loader contract needs values[i] for keys[i]",
          "`BatchLoader.dispatch` should sort the keys before calling batchFn",
          "The loader cache returns the wrong promise for duplicate keys",
          "`usersByIds` has a bug: an IN query must return rows in the order of its parameters",
        ],
        correct: 0,
        hints: [
          "Read the contract in `loader.js` and the doc comment on `usersByIds` side by side.",
          "What happens to the positions if one of the requested users was deleted?",
        ],
        explanation: `The loader's contract is positional, and SQL \`IN (...)\` gives no ordering guarantee and silently drops missing ids. The adapter between them is the batch function in \`context.js\`, and it passes rows straight through. Even if the DB happened to return key order, a single deleted user would shift every later author by one.

The fix belongs in the batch function: index the rows by id and return \`ids.map(id => byId.get(id) ?? null)\`. Sorting keys inside the loader would only work by coincidence (and still breaks on missing rows), and "fixing" the DB to preserve parameter order is not something real databases promise.`,
        timeLimitSec: 300,
        focusFile: "src/context.js",
      },
      {
        id: "s3",
        kind: "review-ai",
        title: "Parallelise it?",
        prompt: "For PERF-77, the assistant suggests a change to the `comments` resolver. Review it.",
        persona: "confident-intern",
        request: "PERF-77: the board with 2000 issues is slow because of the comments field. Speed it up.",
        aiReply: `The executor awaits each comments lookup, so they run one after another. Fire them all at once instead:

\`\`\`js
Issue: {
  author: (issue, ctx) => ctx.userLoader.load(issue.authorId),
  comments: async (issue, ctx) => {
    await Promise.resolve(); // yield so all issues start together
    return ctx.db.commentsByIssue(issue.id);
  },
},
\`\`\`

Now all 2000 comment queries are in flight concurrently, so the page costs roughly one round trip instead of 2000. 🚀`,
        options: [
          "Accept: Promise.all over concurrent queries hides the latency",
          "Reject: it still makes one query per issue (2000 round trips, and here the driver is synchronous so nothing overlaps); the fix is a commentLoader that batches issue ids into one commentsByIssueIds call",
          "Reject: `await Promise.resolve()` deadlocks the executor",
          "Reject: comments must be resolved before authors, so the ordering breaks",
        ],
        correct: 1,
        hints: [
          "Count `db.stats.queries` after the change.",
          "Look at `roundTrip` in `db.js`: can two calls overlap?",
        ],
        explanation: `Concurrency is not batching. The patch changes *when* each \`commentsByIssue\` starts, not *how many* there are: still 2000 queries. With this synchronous driver each one blocks the thread for its full round trip, so nothing overlaps at all. Even with a real async driver, 2000 concurrent queries per page load would exhaust the connection pool and hammer the DB, which is the PERF-77 dashboard symptom.

The fix is the pattern the codebase already uses for authors: a request-scoped \`commentLoader\` whose batch function makes **one** \`commentsByIssueIds\` call and groups rows back into per-key arrays (empty array for issues with no comments). The yield does not deadlock anything, and sibling fields have no ordering requirement.`,
        timeLimitSec: 360,
        focusFile: "src/resolvers.js",
      },
      {
        id: "s4",
        kind: "code",
        task: "optimise",
        title: "Fix BUG-1204 and PERF-77",
        prompt: `Make the board correct **and** constant-cost:

1. Fix the user batch function so values line up with keys (\`null\` for missing users).
2. Add a \`commentLoader\` to the context following the \`userLoader\` pattern, backed by \`db.commentsByIssueIds\`, and use it in the \`comments\` resolver. Issues with no comments get \`[]\`; comments stay in id order.

Hidden tests include a 2 000-issue board that must finish within the time limit using **at most 4 queries** (issues, comments, and at most two user batches):

\`\`\`
✗ PERF-77: a 2000-issue board needs a constant number of queries
  Expected: 'user50' to be 'user1'
\`\`\``,
        editable: ["src/context.js", "src/resolvers.js"],
        tests: [
          { path: "tests/board.test.js", content: `const { Db } = require('../src/db');
const { createContext } = require('../src/context');
const { execute } = require('../src/executor');
const { seed } = require('../src/seed');

const FULL = { id: true, title: true, author: { name: true }, comments: { id: true, body: true, author: { name: true } } };

test('authors are matched by id, not by position (BUG-1204)', async () => {
  const db = new Db({
    users: [{ id: 1, name: 'ana' }, { id: 2, name: 'ben' }, { id: 3, name: 'chen' }],
    issues: [
      { id: 10, projectId: 'P', title: 'a', authorId: 3 },
      { id: 11, projectId: 'P', title: 'b', authorId: 1 },
    ],
    comments: [{ id: 100, issueId: 10, authorId: 2, body: 'x' }],
  });
  const out = await execute(createContext(db), 'P', FULL);
  expect(out.map((i) => i.author.name)).toEqual(['chen', 'ana']);
  expect(out[0].comments[0].author.name).toBe('ben');
});

test('a deleted user resolves to null and does not shift the others', async () => {
  const db = new Db({
    users: [{ id: 1, name: 'ana' }, { id: 3, name: 'chen' }],
    issues: [
      { id: 1, projectId: 'P', title: 'a', authorId: 3 },
      { id: 2, projectId: 'P', title: 'b', authorId: 2 },
      { id: 3, projectId: 'P', title: 'c', authorId: 1 },
    ],
    comments: [],
  });
  const out = await execute(createContext(db), 'P', { title: true, author: { name: true } });
  expect(out.map((i) => (i.author ? i.author.name : null))).toEqual(['chen', null, 'ana']);
});

test('issues without comments get an empty list, comments keep id order', async () => {
  const db = new Db({
    users: [{ id: 1, name: 'ana' }],
    issues: [
      { id: 1, projectId: 'P', title: 'a', authorId: 1 },
      { id: 2, projectId: 'P', title: 'b', authorId: 1 },
    ],
    comments: [
      { id: 5, issueId: 2, authorId: 1, body: 'first' },
      { id: 6, issueId: 2, authorId: 1, body: 'second' },
    ],
  });
  const out = await execute(createContext(db), 'P', FULL);
  expect(out[0].comments).toEqual([]);
  expect(out[1].comments.map((c) => c.body)).toEqual(['first', 'second']);
});

test('PERF-77: a 2000-issue board needs a constant number of queries', async () => {
  const db = new Db(seed({ users: 50, issues: 2000, commentsPerIssue: 3 }));
  const out = await execute(createContext(db), 'JIRA', FULL);
  expect(out).toHaveLength(2000);
  expect(out[1999].comments).toHaveLength(3);
  expect(out[1999].author.name).toBe(\`user\${((2000 * 7) % 50) + 1}\`);
  expect(out[1999].comments[2].author.name).toBe(\`user\${((6000 * 3) % 50) + 1}\`);
  expect(db.stats.queries).toBeLessThanOrEqual(4);
});

test('caches are per request: a second context sees new data', async () => {
  const data = { users: [{ id: 1, name: 'ana' }], issues: [{ id: 1, projectId: 'P', title: 'a', authorId: 1 }], comments: [] };
  const db = new Db(data);
  await execute(createContext(db), 'P', FULL);
  data.users[0].name = 'ana v2';
  data.comments.push({ id: 9, issueId: 1, authorId: 1, body: 'new' });
  const out = await execute(createContext(db), 'P', FULL);
  expect(out[0].author.name).toBe('ana v2');
  expect(out[0].comments.map((c) => c.body)).toEqual(['new']);
});
` },
        ],
        solution: {
          "src/context.js": `const { BatchLoader } = require('./loader');

// One context per incoming request, so caches never leak between users.
function createContext(db) {
  return {
    db,
    // usersByIds returns rows ORDER BY id and skips unknown ids, so re-key the
    // rows: the loader contract is values[i] belongs to keys[i].
    userLoader: new BatchLoader(async (ids) => {
      const byId = new Map(db.usersByIds(ids).map((u) => [u.id, u]));
      return ids.map((id) => byId.get(id) ?? null);
    }),
    // One query for every issue's comments on the page instead of one per issue.
    commentLoader: new BatchLoader(async (issueIds) => {
      const byIssue = new Map(issueIds.map((id) => [id, []]));
      for (const c of db.commentsByIssueIds(issueIds)) byIssue.get(c.issueId).push(c);
      return issueIds.map((id) => byIssue.get(id));
    }),
  };
}

module.exports = { createContext };
`,
          "src/resolvers.js": `// Field resolvers, GraphQL style: each field gets (parent, ctx) and returns a
// value or a promise. The executor resolves sibling fields concurrently.
const resolvers = {
  Query: {
    issues: (_, ctx, args) => ctx.db.issuesByProject(args.projectId),
  },
  Issue: {
    author: (issue, ctx) => ctx.userLoader.load(issue.authorId),
    comments: (issue, ctx) => ctx.commentLoader.load(issue.id),
  },
  Comment: {
    author: (comment, ctx) => ctx.userLoader.load(comment.authorId),
  },
};

module.exports = { resolvers };
`,
        },
        timeoutMs: 2000,
        hints: [
          "User fix: `const byId = new Map(rows.map(u => [u.id, u])); return ids.map(id => byId.get(id) ?? null);`",
          "Comments: pre-create `new Map(issueIds.map(id => [id, []]))`, push each row into its issue's array, then map the keys.",
          "Loaders must be created inside `createContext`, never at module level, or one user's cache leaks into the next request.",
        ],
        explanation: `Both bugs come from treating a batch as something other than a **keyed** result:

* The user batch function now re-keys rows by id, so order and missing rows no longer matter.
* \`commentLoader\` collects every issue id requested in the tick, makes **one** \`commentsByIssueIds\` call, and groups rows into per-issue arrays. Seeding each key with \`[]\` keeps the array length equal to \`keys.length\` and gives comment-less issues an empty list rather than \`undefined\`.

A 2 000-issue page drops from 2 002 queries (about 4 s of round trips) to at most 4: issues, comments, the issue-author batch, and one more user batch for comment authors not already cached (the comment rows only arrive after the first user batch was dispatched). In the load test every comment author is already cached, so it is 3. The count no longer grows with the page. Keeping loaders in \`createContext\` makes the caches per request, which the last hidden test checks.`,
        timeLimitSec: 1200,
        focusFile: "src/context.js",
      },
    ],
  },
  {
    id: "l4-d-py-room-booking-overlap",
    title: "Everest Is Booked Until Forever",
    level: 4,
    rating: 1950,
    lang: "python",
    domain: "booking",
    companies: ["atlassian", "amazon", "uber"],
    tags: ["intervals", "half-open", "bisect", "indexing", "optimise"],
    summary: "Back-to-back meetings are rejected as clashes, and the nightly calendar sync scans every booking in the building for every request.",
    context: `You've joined the workplace-tools team. **roomsync** owns meeting-room bookings and runs a nightly import that replays every request from the Outlook bridge.

* **ROOM-88**: *"I can't book Everest at 10:00 even though the 9:00 stand-up ends at 10:00."*
* **ROOM-91**: *"The nightly sync for the Sydney office (60k requests, 20 rooms, two months) was killed after 3 hours."*

Read \`README.md\`, then reproduce ROOM-88 with \`main.py\`.`,
    persona: "helpful-senior",
    files: [
      {
        path: "README.md",
        content: `# roomsync: meeting-room bookings

Times are integer minutes since the sync window opened (day 0, 00:00).
A booking occupies the **half-open** interval \`[start, end)\`: a meeting that
ends at 10:00 and one that starts at 10:00 do not clash.

## RoomCalendar

* \`book(room, start, end, who)\` -> \`Booking\` with the next id, or raises
  \`Conflict\` (carrying the clashing booking) if it overlaps a booking in the
  **same room**. A rejected request does not consume an id.
  \`start >= end\` raises \`ValueError\`.
* \`cancel(booking_id)\` -> \`True\` if a booking was removed, else \`False\`.
* \`day(room)\` -> that room's bookings sorted by start.

Invariant: bookings in one room never overlap.

## Nightly sync

\`import_requests(calendar, requests)\` replays requests in order and returns
\`(accepted, rejected)\`. ROOM-91: a large office sends ~60 000 requests per
night; the job must finish in seconds.

| file | role |
|------|------|
| \`rooms/models.py\` | \`Booking\`, \`Conflict\`, \`fmt\` |
| \`rooms/overlap.py\` | interval predicate |
| \`rooms/calendar.py\` | \`RoomCalendar\` |
| \`rooms/importer.py\` | nightly replay |
| \`rooms/synthetic.py\` | deterministic load-test requests |
| \`main.py\` | ROOM-88 replay |
`,
        language: "markdown",
      },
      { path: "main.py", content: `from rooms.calendar import RoomCalendar
from rooms.models import Conflict, fmt

# ROOM-88: "I can't book Everest at 10:00 even though the 9:00 stand-up ends at 10:00."
cal = RoomCalendar()
requests = [
    ("everest", 9 * 60, 10 * 60, "standup"),
    ("everest", 10 * 60, 11 * 60, "design review"),
    ("everest", 9 * 60 + 30, 9 * 60 + 45, "1:1"),
    ("k2", 10 * 60, 11 * 60, "interview"),
    ("everest", 11 * 60, 12 * 60, "lunch & learn"),
]
for room, start, end, who in requests:
    try:
        b = cal.book(room, start, end, who)
        print(f"#{b.id} {room} {fmt(start)}-{fmt(end)} {who}")
    except Conflict as e:
        print(f"REJECTED {who}: {e}")
print([b.who for b in cal.day("everest")])
` },
      { path: "rooms/calendar.py", content: `from rooms.models import Booking, Conflict
from rooms.overlap import overlaps


class RoomCalendar:
    """All bookings for one office, one day. Bookings in a room never overlap."""

    def __init__(self):
        self._bookings = []
        self._next_id = 1

    def book(self, room, start, end, who):
        if not start < end:
            raise ValueError("empty or negative booking")
        candidate = Booking(self._next_id, room, start, end, who)
        for b in self._bookings:
            if b.room == room and overlaps(start, end, b.start, b.end):
                raise Conflict(candidate, b)
        self._bookings.append(candidate)
        self._next_id += 1
        return candidate

    def cancel(self, booking_id):
        for i, b in enumerate(self._bookings):
            if b.id == booking_id:
                del self._bookings[i]
                return True
        return False

    def day(self, room):
        return sorted((b for b in self._bookings if b.room == room), key=lambda b: b.start)
` },
      { path: "rooms/overlap.py", content: `def overlaps(a_start, a_end, b_start, b_end):
    """True if the half-open intervals [a_start, a_end) and [b_start, b_end) share a minute."""
    return a_start <= b_end and b_start <= a_end
` },
      { path: "rooms/models.py", content: `from dataclasses import dataclass


@dataclass(frozen=True)
class Booking:
    id: int
    room: str
    start: int  # minutes since the sync window opened (day 0, 00:00), inclusive
    end: int    # EXCLUSIVE: the booking occupies [start, end)
    who: str


class Conflict(Exception):
    def __init__(self, booking, clash):
        super().__init__(f"{booking.room} {fmt(booking.start)}-{fmt(booking.end)} clashes with #{clash.id}")
        self.clash = clash


def fmt(minute):
    day, m = divmod(minute, 24 * 60)
    hhmm = f"{m // 60:02d}:{m % 60:02d}"
    return hhmm if day == 0 else f"d{day} {hhmm}"
` },
      { path: "rooms/importer.py", content: `from rooms.models import Conflict


def import_requests(calendar, requests):
    """Replay booking requests (room, start, end, who) in order.

    Returns (accepted, rejected): rejected requests are the ones that clash
    with an earlier accepted booking. Used by the nightly Outlook sync.
    """
    accepted, rejected = 0, 0
    for room, start, end, who in requests:
        try:
            calendar.book(room, start, end, who)
            accepted += 1
        except Conflict:
            rejected += 1
    return accepted, rejected
` },
      { path: "rooms/synthetic.py", content: `def synthetic_requests(n, rooms=20, days=30, seed=7):
    """Deterministic pseudo-random booking requests for load tests (an LCG, so
    the same n always gives the same requests on every Python)."""
    x = seed
    span = days * 24 * 60

    def rand(k):
        nonlocal x
        x = (x * 1103515245 + 12345) % 2**31
        return (x >> 16) % k

    out = []
    for _ in range(n):
        room = f"room-{rand(rooms)}"
        start = rand(span // 5) * 5
        length = 15 * (1 + rand(4))
        out.append((room, start, start + length, f"u{rand(997)}"))
    return out
` },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay ROOM-88",
        prompt: "Five requests, four of them for Everest. What does `main.py` print? Watch the booking ids.",
        entry: "main.py",
        focusFile: "main.py",
        options: [
          `#1 everest 09:00-10:00 standup
REJECTED design review: everest 10:00-11:00 clashes with #1
REJECTED 1:1: everest 09:30-09:45 clashes with #1
#2 k2 10:00-11:00 interview
#3 everest 11:00-12:00 lunch & learn
['standup', 'lunch & learn']`,
          `#1 everest 09:00-10:00 standup
#2 everest 10:00-11:00 design review
REJECTED 1:1: everest 09:30-09:45 clashes with #1
#3 k2 10:00-11:00 interview
#4 everest 11:00-12:00 lunch & learn
['standup', 'design review', 'lunch & learn']`,
          `#1 everest 09:00-10:00 standup
REJECTED design review: everest 10:00-11:00 clashes with #1
REJECTED 1:1: everest 09:30-09:45 clashes with #1
#4 k2 10:00-11:00 interview
#5 everest 11:00-12:00 lunch & learn
['standup', 'lunch & learn']`,
          `#1 everest 09:00-10:00 standup
REJECTED design review: everest 10:00-11:00 clashes with #1
REJECTED 1:1: everest 09:30-09:45 clashes with #1
REJECTED interview: k2 10:00-11:00 clashes with #1
#2 everest 11:00-12:00 lunch & learn
['standup', 'lunch & learn']`,
        ],
        answer: `#1 everest 09:00-10:00 standup
REJECTED design review: everest 10:00-11:00 clashes with #1
REJECTED 1:1: everest 09:30-09:45 clashes with #1
#2 k2 10:00-11:00 interview
#3 everest 11:00-12:00 lunch & learn
['standup', 'lunch & learn']`,
        hints: [
          "`overlaps(600, 660, 540, 600)`: is `600 <= 600`?",
          "`_next_id` is only incremented after the append, so rejected requests do not burn an id.",
          "The scan filters on `b.room == room`, so k2 never compares against Everest.",
        ],
        explanation: `\`overlaps\` uses \`<=\` on both sides, which is the test for **closed** intervals \`[start, end]\`. The design review starts at 600 and the stand-up ends at 600, so \`600 <= 600\` reports a clash: exactly ROOM-88. The 9:30 1:1 genuinely overlaps.

Ids come from \`_next_id\`, which only moves after a successful append, so the interview is #2 and lunch & learn is #3 (option 3 burns ids on rejections). The room filter keeps k2 independent (option 4). Option 2 is what the half-open contract promises.`,
        timeLimitSec: 300,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Closed or half-open?",
        prompt: "Click the buggy line behind ROOM-88 and choose the root cause.",
        file: "rooms/overlap.py",
        lines: [3],
        options: [
          "It tests closed intervals: with `<=`, intervals that only touch at an endpoint count as overlapping; half-open intervals need strict `<` on both comparisons",
          "The argument order is swapped: it should be `a_start <= b_start and a_end <= b_end`",
          "It misses the case where one booking fully contains the other",
          "It should be `or`, not `and`",
        ],
        correct: 0,
        hints: [
          "Two intervals overlap iff each one starts before the other ends. Before, or at-or-before?",
          "Try `[9:00, 10:00)` and `[10:00, 11:00)`: which minute do they share?",
        ],
        explanation: `For half-open intervals, \`[a1, a2)\` and \`[b1, b2)\` share a minute iff \`a1 < b2 and b1 < a2\`. The code's \`<=\` is the closed-interval version, which also counts touching endpoints. Containment is already covered by the two-comparison form (if A contains B, then \`a1 <= b1 < b2\` and \`b1 < b2 <= a2\`), and \`or\` would make almost every pair overlap.

This one character is the classic interval bug; writing the convention (\`[start, end)\`) next to the data model, as \`models.py\` does, is what lets you spot it.`,
        timeLimitSec: 240,
        focusFile: "rooms/overlap.py",
      },
      {
        id: "s3",
        kind: "mcq",
        title: "Why ROOM-91 never finishes",
        prompt: "The nightly import of 60 000 requests was killed after 3 hours. Select **all** true statements.",
        options: [
          "Each `book()` scans every accepted booking in the office, not just the requested room's",
          "The import as a whole is quadratic in the number of requests",
          "Fixing `overlaps` to strict `<` would also fix the run time",
          "If each room's bookings are kept sorted by start, a new booking can only clash with its two neighbours at the bisect insertion point",
          "Sorting `_bookings` once at the end of the import would make it fast",
          "`cancel()` is the bottleneck of the import",
        ],
        correct: [0, 1, 3],
        hints: [
          "Look at the loop in `book`: what does it iterate over before checking `b.room`?",
          "A room's bookings never overlap. If they are sorted by start, how are their ends ordered?",
        ],
        explanation: `\`book\` walks the whole \`_bookings\` list and only then filters by room, so request k costs O(k) and the import costs O(n²): tens of thousands of accepted bookings times 60 000 requests is billions of comparisons. The predicate's \`<\` vs \`<=\` changes the answer, not the cost, and sorting after the fact helps nothing because the work is in the checks. \`import_requests\` never calls \`cancel\`.

The key insight for the fix: since a room's bookings never overlap, sorting them by start also sorts them by end. So for a new interval, everything left of its \`bisect\` position ends before the left neighbour ends, and everything right of it starts after the right neighbour starts. Checking those two neighbours is enough, making each booking O(log n) to locate.`,
        timeLimitSec: 360,
        focusFile: "rooms/calendar.py",
      },
      {
        id: "s4",
        kind: "code",
        task: "optimise",
        title: "Make the nightly sync finish",
        prompt: `Fix ROOM-88 and make \`RoomCalendar\` fast enough for ROOM-91. Keep the public API and every behaviour in the README (ids, \`Conflict.clash\`, \`cancel\`, \`day\` sorted by start).

The hidden load test imports 60 000 synthetic requests, cancels half the accepted bookings, imports 8 000 more, and must finish in well under the time limit:

\`\`\`
✗ test_nightly_sync_60k_requests
  timed out
\`\`\``,
        editable: ["rooms/calendar.py", "rooms/overlap.py"],
        tests: [
          { path: "tests/test_calendar_hidden.py", content: `import time

from rooms.calendar import RoomCalendar
from rooms.importer import import_requests
from rooms.models import Conflict
from rooms.overlap import overlaps
from rooms.synthetic import synthetic_requests


def test_back_to_back_bookings_do_not_overlap():
    assert not overlaps(540, 600, 600, 660)
    assert not overlaps(600, 660, 540, 600)
    assert overlaps(540, 600, 599, 660)
    assert overlaps(540, 600, 550, 560)
    assert overlaps(550, 560, 540, 600)


def test_room88_replay():
    cal = RoomCalendar()
    cal.book("everest", 540, 600, "standup")
    b = cal.book("everest", 600, 660, "design review")
    assert b.id == 2
    try:
        cal.book("everest", 570, 585, "1:1")
        assert False, "overlap accepted"
    except Conflict as e:
        assert e.clash.id == 1
    assert [x.who for x in cal.day("everest")] == ["standup", "design review"]


def test_conflict_with_the_following_booking():
    cal = RoomCalendar()
    cal.book("a", 600, 660, "later")
    try:
        cal.book("a", 570, 601, "earlier")
        assert False, "overlap with next booking accepted"
    except Conflict as e:
        assert e.clash.who == "later"


def test_enclosing_and_identical_bookings_conflict():
    cal = RoomCalendar()
    cal.book("a", 600, 615, "short")
    for s, e in [(540, 720), (600, 615), (605, 610)]:
        try:
            cal.book("a", s, e, "x")
            assert False, (s, e)
        except Conflict:
            pass


def test_rooms_are_independent_and_day_is_sorted():
    cal = RoomCalendar()
    cal.book("a", 700, 760, "3")
    cal.book("b", 600, 700, "other room")
    cal.book("a", 500, 560, "1")
    cal.book("a", 600, 700, "2")
    assert [b.who for b in cal.day("a")] == ["1", "2", "3"]
    assert [b.who for b in cal.day("b")] == ["other room"]
    assert cal.day("nowhere") == []


def test_cancel_frees_the_slot():
    cal = RoomCalendar()
    b = cal.book("a", 600, 660, "x")
    assert cal.cancel(b.id) is True
    assert cal.cancel(b.id) is False
    assert cal.cancel(999) is False
    c = cal.book("a", 630, 690, "y")
    assert c.id == 2
    assert [x.who for x in cal.day("a")] == ["y"]


def test_invalid_interval_rejected():
    cal = RoomCalendar()
    for s, e in [(600, 600), (600, 540)]:
        try:
            cal.book("a", s, e, "x")
            assert False
        except ValueError:
            pass


def test_nightly_sync_60k_requests():
    cal = RoomCalendar()
    reqs = synthetic_requests(60000, days=60)
    t = time.perf_counter()
    assert import_requests(cal, reqs) == (26260, 33740)
    cancelled = sum(cal.cancel(i) for i in range(1, 26261, 2))
    assert cancelled == 13130
    again = import_requests(cal, synthetic_requests(8000, days=60, seed=99))
    total = sum(len(cal.day(f"room-{r}")) for r in range(20))
    assert total == 26260 - 13130 + again[0]
    for r in range(20):
        day = cal.day(f"room-{r}")
        assert all(a.end <= b.start for a, b in zip(day, day[1:]))
    assert time.perf_counter() - t < 3.0
` },
        ],
        solution: {
          "rooms/calendar.py": `import bisect

from rooms.models import Booking, Conflict
from rooms.overlap import overlaps


class RoomCalendar:
    """All bookings for one office. Bookings in a room never overlap.

    Index: per room, bookings sorted by start (plus a parallel list of starts
    for bisect). Because a room's bookings never overlap, sorting by start also
    sorts them by end, so a new interval can only clash with its two
    neighbours in that order: O(log n) to find them instead of O(n) to scan.
    """

    def __init__(self):
        self._rows = {}    # room -> [Booking] sorted by start
        self._starts = {}  # room -> [start] parallel to _rows[room]
        self._by_id = {}
        self._next_id = 1

    def book(self, room, start, end, who):
        if not start < end:
            raise ValueError("empty or negative booking")
        candidate = Booking(self._next_id, room, start, end, who)
        rows = self._rows.setdefault(room, [])
        starts = self._starts.setdefault(room, [])
        i = bisect.bisect_left(starts, start)
        for j in (i - 1, i):
            if 0 <= j < len(rows) and overlaps(start, end, rows[j].start, rows[j].end):
                raise Conflict(candidate, rows[j])
        rows.insert(i, candidate)
        starts.insert(i, start)
        self._by_id[candidate.id] = candidate
        self._next_id += 1
        return candidate

    def cancel(self, booking_id):
        b = self._by_id.pop(booking_id, None)
        if b is None:
            return False
        starts = self._starts[b.room]
        i = bisect.bisect_left(starts, b.start)  # starts are unique within a room
        del starts[i]
        del self._rows[b.room][i]
        return True

    def day(self, room):
        return list(self._rows.get(room, []))
`,
          "rooms/overlap.py": `def overlaps(a_start, a_end, b_start, b_end):
    """True if the half-open intervals [a_start, a_end) and [b_start, b_end) share a minute."""
    # Strict: [9:00, 10:00) and [10:00, 11:00) touch but share no minute.
    return a_start < b_end and b_start < a_end
`,
        },
        timeoutMs: 4000,
        hints: [
          "Start with `overlaps`: strict `<` on both comparisons.",
          "Index by room: `dict[room] -> list of bookings sorted by start`, plus a parallel list of starts for `bisect.bisect_left`.",
          "Check only `rows[i-1]` and `rows[i]` for clashes, then `insert` at `i`. Keep a `dict[id] -> Booking` so `cancel` can find the room and position directly.",
        ],
        explanation: `Two changes:

1. **Correctness:** \`a_start < b_end and b_start < a_end\` (half-open).
2. **Complexity:** per-room sorted lists. \`bisect_left(starts, start)\` finds the insertion point; because a room's bookings are disjoint and sorted by start, only the bookings at \`i - 1\` and \`i\` can overlap the new one. \`list.insert\` is an O(n) memmove but runs in C, so it is tiny next to a Python-level scan. \`cancel\` uses an id index and bisects within the room, and \`day\` simply returns a copy of the already sorted list.

The original cost was O(total bookings) Python-level comparisons per request, O(n²) per import. The new cost is O(log k) comparisons per request, where k is the room's size: the 60k import drops from hours to about a tenth of a second. Indexing by room alone already helps a lot; bisecting is what keeps a busy room cheap.`,
        timeLimitSec: 1200,
        focusFile: "rooms/calendar.py",
      },
    ],
  },
  {
    id: "l4-d-java-webhook-secret-rotation",
    title: "The Secret Rotation That Broke the New Servers",
    level: 4,
    rating: 2100,
    lang: "java",
    domain: "webhooks",
    companies: ["stripe", "blackrock", "apple"],
    tags: ["hmac", "signature-header", "secret-rotation", "timing-attack", "cross-file"],
    summary: "During a secret rotation the header carries two v1 signatures, the parser keeps only the last one, and the servers with the NEW secret reject every event.",
    context: `You're on the payouts team. Partner webhooks are verified with an HMAC-SHA256 signature header, Stripe style.

Incident **SEC-512**: at 14:00 ops rotated the endpoint secret. During the gradual rollout, servers still on the **old** secret kept working, but servers that already had the **new** secret rejected every payout event with \`MISMATCH\`. The rollout was paused and the partner retried events for hours.

Read \`README.md\`, then replay the incident with \`Main.java\`.`,
    persona: "confident-intern",
    files: [
      {
        path: "README.md",
        content: `# webhook-verify

## Header format

\`\`\`
Acme-Signature: t=1700000000,v1=<hex>,v1=<hex>,v0=<hex>
\`\`\`

* \`t\` is the send time in unix seconds.
* Each \`v1\` is \`hex(HMAC_SHA256(secret, t + "." + payload))\`. While a secret is
  being rotated the sender signs with **every active secret**, so the header
  carries one \`v1\` per secret, in no guaranteed order.
* Other schemes (\`v0\`) are ignored.

## Verification

1. Parse the header. Missing/garbled \`t\` -> \`BAD_HEADER\`. No \`v1\` -> \`NO_SIGNATURE\`.
2. \`|now - t| > tolerance\` -> \`STALE\` (replay protection).
3. \`OK\` if **any** \`v1\` matches the HMAC under **any** secret this server knows,
   compared in constant time. Otherwise \`MISMATCH\`.

| file | role |
|------|------|
| \`SignatureHeader.java\` | header parser |
| \`WebhookVerifier.java\` | the checks above |
| \`Hmac.java\` | HMAC-SHA256 hex |
| \`Sender.java\` | test double for the partner (signs with every active secret) |
| \`Main.java\` | SEC-512 replay |
`,
        language: "markdown",
      },
      { path: "src/main/java/com/acme/webhooks/Main.java", content: `package com.acme.webhooks;

import java.util.List;

public class Main {
    public static void main(String[] args) {
        long now = 1_700_000_000L;
        String body = "{\\"type\\":\\"payout.paid\\",\\"id\\":\\"evt_1\\"}";

        // SEC-512 replay. Ops rotated the endpoint secret at 14:00: the sender now
        // signs with [whsec_new, whsec_old]. Our app servers roll out the new
        // secret gradually, so some still only know whsec_old.
        List<String> senderSecrets = List.of("whsec_new", "whsec_old");
        String rotated = Sender.header(now, body, senderSecrets);

        WebhookVerifier oldBox = new WebhookVerifier(List.of("whsec_old"), 300, () -> now);
        WebhookVerifier newBox = new WebhookVerifier(List.of("whsec_new"), 300, () -> now);
        WebhookVerifier both = new WebhookVerifier(List.of("whsec_new", "whsec_old"), 300, () -> now);

        System.out.println("old server:  " + oldBox.verify(body, rotated));
        System.out.println("new server:  " + newBox.verify(body, rotated));
        System.out.println("both:        " + both.verify(body, rotated));

        String single = Sender.header(now - 400, body, List.of("whsec_new"));
        System.out.println("late retry:  " + newBox.verify(body, single));
        System.out.println("tampered:    " + newBox.verify(body.replace("evt_1", "evt_2"), Sender.header(now, body, List.of("whsec_new"))));
        System.out.println("no v1:       " + newBox.verify(body, "t=" + now + ",v0=deadbeef"));
    }
}
` },
      { path: "src/main/java/com/acme/webhooks/SignatureHeader.java", content: `package com.acme.webhooks;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Parses "Acme-Signature: t=1700000000,v1=ab12...,v1=cd34...,v0=ef56...".
 * During a secret rotation the sender signs with EVERY active secret, so the
 * header may carry several v1 entries. Unknown schemes (v0) are ignored.
 */
final class SignatureHeader {
    final long timestamp;
    final List<String> v1Signatures;

    private SignatureHeader(long timestamp, List<String> v1Signatures) {
        this.timestamp = timestamp;
        this.v1Signatures = v1Signatures;
    }

    static SignatureHeader parse(String header) {
        Map<String, String> fields = new HashMap<>();
        for (String part : header.split(",")) {
            String[] kv = part.trim().split("=", 2);
            if (kv.length == 2) fields.put(kv[0], kv[1]);
        }
        if (!fields.containsKey("t")) throw new IllegalArgumentException("missing timestamp");
        List<String> sigs = new ArrayList<>();
        if (fields.containsKey("v1")) sigs.add(fields.get("v1"));
        return new SignatureHeader(Long.parseLong(fields.get("t")), sigs);
    }
}
` },
      { path: "src/main/java/com/acme/webhooks/WebhookVerifier.java", content: `package com.acme.webhooks;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

public final class WebhookVerifier {
    public enum Result { OK, BAD_HEADER, NO_SIGNATURE, STALE, MISMATCH }

    private final List<String> secrets; // every secret currently active for this endpoint
    private final long toleranceSeconds;
    private final Clock clock;

    public WebhookVerifier(List<String> secrets, long toleranceSeconds, Clock clock) {
        this.secrets = secrets;
        this.toleranceSeconds = toleranceSeconds;
        this.clock = clock;
    }

    public Result verify(String payload, String header) {
        SignatureHeader h;
        try {
            h = SignatureHeader.parse(header);
        } catch (IllegalArgumentException e) {
            return Result.BAD_HEADER;
        }
        if (h.v1Signatures.isEmpty()) return Result.NO_SIGNATURE;
        if (Math.abs(clock.nowSeconds() - h.timestamp) > toleranceSeconds) return Result.STALE;

        String signedPayload = h.timestamp + "." + payload;
        for (String secret : secrets) {
            byte[] expected = Hmac.sha256Hex(secret, signedPayload).getBytes(StandardCharsets.UTF_8);
            for (String sig : h.v1Signatures) {
                if (MessageDigest.isEqual(expected, sig.getBytes(StandardCharsets.UTF_8))) return Result.OK;
            }
        }
        return Result.MISMATCH;
    }

    public interface Clock {
        long nowSeconds();
    }
}
` },
      { path: "src/main/java/com/acme/webhooks/Hmac.java", content: `package com.acme.webhooks;

import java.nio.charset.StandardCharsets;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class Hmac {
    private Hmac() {}

    /** Lower-case hex HMAC-SHA256 of {@code message} under {@code secret}. */
    static String sha256Hex(String secret, String message) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] raw = mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(raw.length * 2);
            for (byte b : raw) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
` },
      { path: "src/main/java/com/acme/webhooks/Sender.java", content: `package com.acme.webhooks;

import java.util.List;

/** Test double for the platform that SENDS webhooks (it signs with every active secret). */
final class Sender {
    static String header(long t, String payload, List<String> activeSecrets) {
        StringBuilder sb = new StringBuilder("t=" + t);
        for (String s : activeSecrets) sb.append(",v1=").append(Hmac.sha256Hex(s, t + "." + payload));
        return sb.toString();
    }
}
` },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay SEC-512",
        prompt: "The sender signs with `[whsec_new, whsec_old]`. Three servers know different secrets. What does `Main.java` print?",
        entry: "src/main/java/com/acme/webhooks/Main.java",
        focusFile: "src/main/java/com/acme/webhooks/Main.java",
        options: [
          `old server:  OK
new server:  MISMATCH
both:        OK
late retry:  STALE
tampered:    MISMATCH
no v1:       NO_SIGNATURE`,
          `old server:  OK
new server:  OK
both:        OK
late retry:  STALE
tampered:    MISMATCH
no v1:       NO_SIGNATURE`,
          `old server:  MISMATCH
new server:  OK
both:        OK
late retry:  STALE
tampered:    MISMATCH
no v1:       NO_SIGNATURE`,
          `old server:  OK
new server:  MISMATCH
both:        OK
late retry:  MISMATCH
tampered:    MISMATCH
no v1:       BAD_HEADER`,
        ],
        answer: `old server:  OK
new server:  MISMATCH
both:        OK
late retry:  STALE
tampered:    MISMATCH
no v1:       NO_SIGNATURE`,
        hints: [
          "`Sender.header` appends `v1=` entries in the order of the secret list: new first, then old.",
          "`SignatureHeader.parse` stores fields in a `HashMap<String, String>`. What does a second `put(\"v1\", ...)` do?",
          "The staleness check runs before any HMAC is computed. `v0` is parsed but never becomes a v1 signature.",
        ],
        explanation: `The header is \`t=...,v1=<sig under new>,v1=<sig under old>\`. \`parse\` puts every field into a \`HashMap\`, so the second \`v1\` **overwrites** the first: only the old secret's signature survives. Servers that know \`whsec_old\` (alone or with the new one) find a match; the server that only knows \`whsec_new\` has nothing to match, which is exactly the "new servers fail" pattern of SEC-512.

The late retry is 400 s old, past the 300 s tolerance, so it is \`STALE\` before any HMAC runs. Tampering changes the signed payload, so it is \`MISMATCH\`. A header with only \`v0\` parses fine (it has \`t\`) but yields no v1 signatures: \`NO_SIGNATURE\`.`,
        timeLimitSec: 360,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Where does the second signature go?",
        prompt: "Click the line in `SignatureHeader.java` that loses a signature, then choose the root cause.",
        file: "src/main/java/com/acme/webhooks/SignatureHeader.java",
        lines: [26, 30],
        options: [
          "Fields are collected in a Map<String, String>, so repeated v1 keys overwrite each other and only the last signature reaches the verifier",
          "`split(\"=\", 2)` truncates hex signatures that contain '='",
          "`split(\",\")` should be `split(\";\")`",
          "`Long.parseLong` throws on large timestamps, which is reported as MISMATCH",
        ],
        correct: 0,
        hints: [
          "The README says the header may carry several `v1` entries. Which data structure here can hold only one value per key?",
          "Line 30 reads back a single `v1` from that map.",
        ],
        explanation: `A header with repeated keys is a **multimap**, not a map. \`fields.put(kv[0], kv[1])\` silently replaces the earlier \`v1\`, and line 30 can then only ever add one signature to \`v1Signatures\`, even though the field is a list and the verifier already loops over it. Which one survives depends on the sender's order, so the bug looks like "some servers fail" rather than "verification is broken".

The fix is to collect \`v1\` values into the list as you split (\`if (kv[0].equals("v1")) sigs.add(kv[1])\`) and keep the map only for single-valued fields such as \`t\`. Hex never contains \`=\`, the limit of 2 is correct, and a bad timestamp throws \`NumberFormatException\`, a subclass of \`IllegalArgumentException\`, so it becomes \`BAD_HEADER\`.`,
        timeLimitSec: 300,
        focusFile: "src/main/java/com/acme/webhooks/SignatureHeader.java",
      },
      {
        id: "s3",
        kind: "trace",
        title: "Trace a rejected event on a new server",
        prompt: "Order what happens when the server that only knows `whsec_new` verifies the rotated header.",
        items: [
          "WebhookVerifier.verify calls SignatureHeader.parse(header)",
          "parse splits the header on ',' and each part on the first '='",
          "fields.put(\"v1\", ...) replaces the new-secret signature with the old-secret one",
          "parse returns a header whose v1Signatures holds only the old-secret signature",
          "verify checks |now - t| against toleranceSeconds",
          "verify builds signedPayload as t + \".\" + payload",
          "Hmac.sha256Hex(whsec_new, signedPayload) is compared with MessageDigest.isEqual",
          "no signature matches, so verify returns MISMATCH",
        ],
        hints: [
          "Parsing finishes completely before any check in `verify` runs.",
          "Staleness is checked before the (more expensive) HMAC.",
        ],
        explanation: "`verify` -> `parse` (split, overwrite in the map, a one-element list) -> empty check -> staleness -> build `t.payload` -> HMAC under each known secret compared in constant time -> `MISMATCH`. The verifier's double loop over secrets and signatures is correct; it is simply fed a list that the parser already truncated.",
        timeLimitSec: 300,
        focusFile: "src/main/java/com/acme/webhooks/WebhookVerifier.java",
      },
      {
        id: "s4",
        kind: "review-ai",
        title: "Review the hot-fix",
        prompt: "The assistant sends a patch for SEC-512. Review it before the rollout resumes.",
        persona: "confident-intern",
        request: "SEC-512: the header has several v1 signatures and we lose one. Fix the parser and clean up verify while you're there.",
        aiReply: `Parser: collect every \`v1\` instead of using the map for it.

\`\`\`java
for (String part : header.split(",")) {
    String[] kv = part.trim().split("=", 2);
    if (kv.length != 2) continue;
    if (kv[0].equals("v1")) sigs.add(kv[1]);
    else fields.put(kv[0], kv[1]);
}
\`\`\`

And \`verify\` is over-engineered: no need for byte arrays and \`MessageDigest\`, plain string comparison is simpler and does the same thing:

\`\`\`java
for (String secret : secrets) {
    String expected = Hmac.sha256Hex(secret, signedPayload);
    for (String sig : h.v1Signatures) {
        if (expected.equals(sig)) return Result.OK;
    }
}
\`\`\`

Main now prints OK for all three servers. ✅`,
        options: [
          "Accept: the parser fix is right and String.equals compares contents, so behaviour is identical",
          "Reject: the parser fix is right, but String.equals returns at the first differing character, so response timing leaks how many leading hex digits of a forged signature are correct; keep MessageDigest.isEqual",
          "Reject: String.equals compares references, so nothing will ever match",
          "Reject: the parser must keep only the FIRST v1, because the newest secret is always listed first",
        ],
        correct: 1,
        hints: [
          "Behaviour on valid input is identical. What about timing on invalid input?",
          "The README says signatures must be compared in constant time. Why would a verifier care?",
        ],
        explanation: `The parser half is correct: every \`v1\` goes into the list, single-valued fields stay in the map. The "cleanup" reintroduces a classic vulnerability. \`String.equals\` stops at the first mismatching character, so an attacker who can send many requests and measure latency can recover a valid signature for a forged payload one hex digit at a time. \`MessageDigest.isEqual\` takes time independent of where the inputs differ (it is constant-time since Java 6u17), which is why the README requires it.

\`String.equals\` does compare contents (option 3 confuses it with \`==\`), and relying on order (option 4) is exactly the assumption the README rules out: rotation headers carry signatures in no guaranteed order.`,
        timeLimitSec: 360,
        focusFile: "src/main/java/com/acme/webhooks/WebhookVerifier.java",
      },
    ],
  },
];

export default problems;
