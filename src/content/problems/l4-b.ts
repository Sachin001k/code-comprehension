import type { Problem } from '../types';

const problems: Problem[] = [
  // ───────────── The Retry Budget That Ran Dry (python) ─────────────
  {
    id: 'l4-b-py-retry-budget-leak',
    title: 'The Retry Budget That Ran Dry',
    level: 4,
    rating: 1950,
    lang: 'python',
    domain: 'payments',
    companies: ['stripe', 'uber', 'google'],
    tags: ['retry', 'exponential-backoff', 'shared-state', 'retry-after', 'idempotency'],
    summary: 'Retries work in the unit tests, but in production the payments API stops retrying a few minutes after every deploy.',
    context: `You are on call for **payments-api**. Calls to the card network go through a small retry middleware (\`httpclient/retry.py\`) that should ride out brief 503s.

The incident (**PAY-311**): right after a deploy, transient 503s are retried and succeed. A few minutes later, *every* 503 goes straight back to the merchant as a failure and no retries show up in the logs. Restarting the pod "fixes" it for a while.

Separately, the card network started sending \`Retry-After: 0.5\` and a crash with \`ValueError\` appeared in the logs.

The policy is in \`docs/RETRY_POLICY.md\`. \`app.py\` replays a slice of the traffic against scripted fakes.`,
    persona: 'tunnel-vision',
    files: [
      {
        path: 'app.py',
        content: `from httpclient.fake import FakeSleeper, FakeTransport
from httpclient.retry import RetryMiddleware

transport = FakeTransport({
    ("GET", "/charges/ch_1"): [503, 503, 200],
    ("GET", "/charges/ch_2"): [503, 503, 200],
    ("POST", "/refunds"): [503, 200],
})
sleeper = FakeSleeper()
client = RetryMiddleware(transport, sleeper)  # one shared instance per process

requests = [
    {"method": "GET", "path": "/charges/ch_1", "headers": {}},
    {"method": "GET", "path": "/charges/ch_2", "headers": {}},
    {"method": "POST", "path": "/refunds", "headers": {"Idempotency-Key": "rf_9"}},
]
for req in requests:
    resp = client.send(req)
    print(req["method"], req["path"], resp["status"], sleeper.take())
`,
      },
      {
        path: 'docs/RETRY_POLICY.md',
        language: 'markdown',
        content: `# Outbound retry policy (payments-api -> card network)

- \`RetryMiddleware\` is created **once per process** in \`app.py\` and shared by every
  request handler (the web server runs handlers on a thread pool).
- Each **request** gets at most \`max_attempts\` attempts in total (default 4).
- Retry only on \`429, 502, 503, 504\`, and only if the method is idempotent
  (\`GET, HEAD, PUT, DELETE, OPTIONS\`) or the request carries an \`Idempotency-Key\` header.
- Before retry number \`n\` (1-based) sleep \`backoff_delay(n)\` = \`min(2.0, 0.1 * 2**(n-1))\` seconds.
- If the response has a \`Retry-After\` header (seconds, may be fractional such as \`"0.5"\`),
  it is a **floor**: sleep \`max(backoff_delay(n), Retry-After)\`.
`,
      },
      {
        path: 'httpclient/__init__.py',
        content: '',
      },
      {
        path: 'httpclient/retry.py',
        content: `from httpclient.backoff import backoff_delay
from httpclient.policy import is_retryable


class RetryMiddleware:
    """Wraps a transport with the retry policy in docs/RETRY_POLICY.md."""

    def __init__(self, transport, sleeper, max_attempts=4):
        self.transport = transport
        self.sleeper = sleeper
        self.max_attempts = max_attempts
        self.attempt = 0

    def send(self, request):
        while True:
            self.attempt += 1
            response = self.transport.send(request)
            if self.attempt >= self.max_attempts or not is_retryable(request, response):
                return response
            delay = backoff_delay(self.attempt)
            retry_after = response["headers"].get("Retry-After")
            if retry_after is not None:
                delay = int(retry_after)
            self.sleeper.sleep(delay)
`,
      },
      {
        path: 'httpclient/backoff.py',
        content: `def backoff_delay(attempt, base=0.1, cap=2.0):
    """Seconds to wait before retry number \`attempt\` (1-based): 0.1, 0.2, 0.4, ... capped."""
    return min(cap, base * (2 ** (attempt - 1)))
`,
      },
      {
        path: 'httpclient/policy.py',
        content: `RETRYABLE_STATUS = {429, 502, 503, 504}
IDEMPOTENT_METHODS = {"GET", "HEAD", "PUT", "DELETE", "OPTIONS"}


def is_retryable(request, response):
    if response["status"] not in RETRYABLE_STATUS:
        return False
    if request["method"] in IDEMPOTENT_METHODS:
        return True
    return "Idempotency-Key" in request.get("headers", {})
`,
      },
      {
        path: 'httpclient/fake.py',
        content: `class FakeTransport:
    """Scripted responses per (method, path). An entry is a status or (status, headers)."""

    def __init__(self, script):
        self.script = {k: list(v) for k, v in script.items()}
        self.calls = []

    def send(self, request):
        key = (request["method"], request["path"])
        self.calls.append(key)
        queue = self.script[key]
        item = queue.pop(0) if len(queue) > 1 else queue[0]
        status, headers = item if isinstance(item, tuple) else (item, {})
        return {"status": status, "headers": dict(headers)}


class FakeSleeper:
    """Records sleeps instead of blocking. Production uses time.sleep."""

    def __init__(self):
        self.sleeps = []

    def sleep(self, seconds):
        self.sleeps.append(seconds)

    def take(self):
        out, self.sleeps = self.sleeps, []
        return out
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Replay the traffic',
        prompt: 'Both GETs are scripted to fail twice with 503 and then succeed. The POST fails once and carries an `Idempotency-Key`. What does `app.py` print?',
        entry: 'app.py',
        answer: `GET /charges/ch_1 200 [0.1, 0.2]
GET /charges/ch_2 503 []
POST /refunds 503 []`,
        options: [
          `GET /charges/ch_1 200 [0.1, 0.2]
GET /charges/ch_2 503 []
POST /refunds 503 []`,
          `GET /charges/ch_1 200 [0.1, 0.2]
GET /charges/ch_2 200 [0.1, 0.2]
POST /refunds 200 [0.1]`,
          `GET /charges/ch_1 200 [0.1, 0.2]
GET /charges/ch_2 200 [0.4, 0.8]
POST /refunds 503 []`,
          `GET /charges/ch_1 200 [0.1, 0.2]
GET /charges/ch_2 503 [0.4]
POST /refunds 503 []`,
        ],
        hints: [
          'Where does the attempt counter live, and is it ever reset?',
          'After the first request, `self.attempt` is 3. What is it on the first attempt of the second request, and what does line 18 do with it?',
        ],
        explanation: `\`self.attempt\` is an **instance** field that is only ever incremented.

- **ch_1**: attempts 1, 2, 3. Sleeps \`backoff_delay(1)=0.1\` and \`backoff_delay(2)=0.2\`, then 200. The counter is now 3.
- **ch_2**: its *first* attempt is \`self.attempt = 4\`, which is \`>= max_attempts\`, so the first 503 is returned with no retry at all.
- **POST /refunds**: it has an \`Idempotency-Key\` so it *is* retryable, but the counter is 5. Again no retry.

This is exactly the incident: the budget is per **process**, not per request. Right after a deploy (fresh instance) retries work. After a handful of retries in total, the middleware never retries again until the pod restarts.`,
        timeLimitSec: 420,
        focusFile: 'httpclient/retry.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Where the budget leaks',
        prompt: 'Click a line that causes PAY-311 and pick the root cause.',
        file: 'httpclient/retry.py',
        lines: [12, 16],
        options: [
          'The attempt counter is stored on the shared middleware instance, so attempts from every request (and every thread) accumulate into one process-wide budget that never resets',
          '`backoff_delay` doubles too fast, so later requests time out',
          '`is_retryable` treats 503 as non-retryable after the first request',
          '`max_attempts` should default to 5 because the first attempt is not a retry',
        ],
        correct: 0,
        hints: [
          'Per the docs, how long should an attempt count live?',
          'The same `client` object handles every request in the process.',
        ],
        explanation: `State that belongs to **one call** must live in that call's frame: a local variable in \`send()\`. Here it lives on \`self\`, and \`app.py\` builds one \`RetryMiddleware\` per process, so the counter is effectively a global.

Why the unit tests passed: each test builds a fresh middleware and sends a single request, which is the one situation where per-instance and per-call state look the same. A useful habit for any long-lived object (middleware, client, service): list every \`self.x\` it writes outside \`__init__\` and ask "is this per object, or per call?"`,
        timeLimitSec: 300,
        focusFile: 'httpclient/retry.py',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'The one-line fix',
        prompt: 'The assistant only had `retry.py` open when it answered. Review its proposal against `docs/RETRY_POLICY.md`.',
        persona: 'tunnel-vision',
        request: 'Retries stop working after a while in prod. Smallest possible fix?',
        aiReply: `The counter is never reset. Reset it at the start of each request:

\`\`\`python
    def send(self, request):
        self.attempt = 0
        while True:
            self.attempt += 1
            ...
\`\`\`

One line, keeps the attribute so existing dashboards that read \`client.attempt\` still work.`,
        options: [
          'Accept: resetting per request restores a full budget for every request',
          'Reject: the middleware is shared across the handler thread pool, so concurrent requests reset and bump each other\'s counter (one can retry forever, another not at all). The counter must be a local variable in `send()`',
          'Reject: it should reset `self.attempt = 1` because the first attempt is not a retry',
          'Reject: `self.attempt` needs a `threading.Lock` around the increment, then the fix is correct',
        ],
        correct: 1,
        hints: [
          'Re-read the first bullet of the retry policy.',
          'Two threads call `send()` at once. Thread A is on attempt 3 when thread B sets `self.attempt = 0`.',
        ],
        explanation: `The suggestion works in a single-threaded test and fails in production. With a shared instance, thread B's \`self.attempt = 0\` rewinds thread A mid-loop (A may retry past \`max_attempts\`, even forever under load), and both threads' increments advance one counter, so B may give up after a single attempt.

A lock does not fix it either: the *meaning* is wrong. There is no single "current attempt" for an object that serves many requests at once. Per-call state goes in a local variable. If a dashboard needs attempt counts, emit a metric per request instead of reading a mutable field. The assistant only saw the file in front of it, not the fact (in the docs) that the object is shared.`,
        timeLimitSec: 360,
        focusFile: 'docs/RETRY_POLICY.md',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Fix the middleware',
        prompt: `Make \`httpclient/retry.py\` follow \`docs/RETRY_POLICY.md\` exactly:

- every request gets its own budget of \`max_attempts\` attempts (and the object stays safe to share between threads)
- \`Retry-After\` may be fractional (\`"0.5"\`) and is a **floor** on the backoff, not a replacement for it
- non-retryable statuses and non-idempotent requests without a key still return immediately`,
        editable: ['httpclient/retry.py'],
        tests: [
          {
            path: 'tests/test_retry_hidden.py',
            content: `from httpclient.fake import FakeSleeper, FakeTransport
from httpclient.retry import RetryMiddleware


def make(script, **kw):
    t, s = FakeTransport(script), FakeSleeper()
    return RetryMiddleware(t, s, **kw), t, s


def test_every_request_gets_its_own_budget():
    c, t, s = make({("GET", "/a"): [503, 503, 503, 200], ("GET", "/b"): [503, 503, 503, 200]})
    assert c.send({"method": "GET", "path": "/a", "headers": {}})["status"] == 200
    assert s.take() == [0.1, 0.2, 0.4]
    assert c.send({"method": "GET", "path": "/b", "headers": {}})["status"] == 200
    assert s.take() == [0.1, 0.2, 0.4]


def test_gives_up_after_max_attempts():
    c, t, s = make({("GET", "/a"): [503]})
    for _ in range(3):
        assert c.send({"method": "GET", "path": "/a", "headers": {}})["status"] == 503
    assert len(t.calls) == 12
    assert s.take() == [0.1, 0.2, 0.4] * 3


def test_post_needs_idempotency_key():
    c, t, s = make({("POST", "/r"): [503, 200]})
    assert c.send({"method": "POST", "path": "/r", "headers": {}})["status"] == 503
    assert len(t.calls) == 1
    c2, t2, s2 = make({("POST", "/r"): [503, 200]})
    assert c2.send({"method": "POST", "path": "/r", "headers": {"Idempotency-Key": "k"}})["status"] == 200
    assert s2.take() == [0.1]


def test_retry_after_is_a_fractional_floor():
    c, t, s = make({("GET", "/a"): [(503, {"Retry-After": "0.5"}), 200]})
    assert c.send({"method": "GET", "path": "/a", "headers": {}})["status"] == 200
    assert s.take() == [0.5]
    c, t, s = make({("GET", "/a"): [(429, {"Retry-After": "0"}), (503, {"Retry-After": "0.05"}), 200]})
    assert c.send({"method": "GET", "path": "/a", "headers": {}})["status"] == 200
    assert s.take() == [0.1, 0.2]


def test_non_retryable_status_returns_immediately():
    c, t, s = make({("GET", "/a"): [400, 200]})
    assert c.send({"method": "GET", "path": "/a", "headers": {}})["status"] == 400
    assert s.take() == []
`,
            hidden: true,
          },
        ],
        solution: {
          'httpclient/retry.py': `from httpclient.backoff import backoff_delay
from httpclient.policy import is_retryable


class RetryMiddleware:
    """Wraps a transport with the retry policy in docs/RETRY_POLICY.md."""

    def __init__(self, transport, sleeper, max_attempts=4):
        self.transport = transport
        self.sleeper = sleeper
        self.max_attempts = max_attempts

    def send(self, request):
        attempt = 0  # per request, per call: never shared between requests or threads
        while True:
            attempt += 1
            response = self.transport.send(request)
            if attempt >= self.max_attempts or not is_retryable(request, response):
                return response
            delay = backoff_delay(attempt)
            retry_after = response["headers"].get("Retry-After")
            if retry_after is not None:
                delay = max(delay, float(retry_after))
            self.sleeper.sleep(delay)
`,
        },
        hints: [
          'Replace `self.attempt` with a local `attempt = 0` at the top of `send()`.',
          '`int("0.5")` raises. Parse with `float(...)`.',
          'A floor means `max(backoff_delay(attempt), retry_after)`. `Retry-After: 0` must not turn into a zero-delay hammering loop.',
        ],
        explanation: `Two changes:

1. **Per-call state.** \`attempt\` is a local in \`send()\`. Each request starts at 0 and nothing is shared between threads, so the object is safe to reuse (which is the point of a long-lived client).
2. **Retry-After as a floor.** \`delay = max(delay, float(retry_after))\`. Replacing the delay with the header has two failure modes: \`int("0.5")\` crashes, and \`Retry-After: 0\` (common from overloaded proxies) turns exponential backoff into a tight loop against a service that is already struggling. Taking the max keeps the server's hint while never backing off *less* than the policy.

Takeaway for retry code reviews: check where the attempt counter lives, which statuses and methods are retried (idempotency!), and how server hints combine with the client's own backoff.`,
        timeLimitSec: 900,
        focusFile: 'httpclient/retry.py',
      },
    ],
  },
  // ───────────── January Usage on the February Invoice (python) ─────────────
  {
    id: 'l4-b-py-billing-local-month',
    title: 'January Usage on the February Invoice',
    level: 4,
    rating: 2050,
    lang: 'python',
    domain: 'billing',
    companies: ['stripe', 'atlassian', 'uber'],
    tags: ['timezones', 'utc', 'month-boundary', 'aggregation', 'unused-parameter'],
    summary: 'Customers on both sides of the date line say usage from the last evening (or first morning) of the month lands on the wrong invoice.',
    context: `You own **usage billing**. Usage events are stored in UTC; invoices are monthly.

Two escalations landed on the same day:
- **Acme** (Los Angeles): "Our month-end batch job ran on the evening of 31 January, but it's billed on our February invoice."
- **Tata** (Bengaluru): "Calls made just after midnight on 1 February were billed in January."

The contract in \`docs/BILLING.md\` is explicit about whose calendar counts. \`main.py\` reproduces both tickets.`,
    persona: 'confident-intern',
    files: [
      {
        path: 'main.py',
        content: `from datetime import datetime, timezone

from billing.invoice import monthly_units
from billing.models import Customer, UsageEvent

UTC = timezone.utc
customers = {
    "acme": Customer("acme", "America/Los_Angeles"),
    "tata": Customer("tata", "Asia/Kolkata"),
}
events = [
    UsageEvent("acme", datetime(2026, 1, 31, 22, 0, tzinfo=UTC), 5),
    UsageEvent("acme", datetime(2026, 2, 1, 6, 30, tzinfo=UTC), 7),
    UsageEvent("acme", datetime(2026, 2, 1, 8, 0, tzinfo=UTC), 11),
    UsageEvent("tata", datetime(2026, 1, 31, 18, 15, tzinfo=UTC), 3),
    UsageEvent("tata", datetime(2026, 1, 31, 18, 45, tzinfo=UTC), 4),
]
for cid in ("acme", "tata"):
    jan = monthly_units(events, customers, cid, 2026, 1)
    feb = monthly_units(events, customers, cid, 2026, 2)
    print(cid, jan, feb)
`,
      },
      {
        path: 'docs/BILLING.md',
        language: 'markdown',
        content: `# Usage billing

- Usage events arrive with a UTC timestamp (\`datetime\` with \`tzinfo=timezone.utc\`).
- Every customer has an IANA time zone name on their account.
- **A customer's month is their local calendar month.** An API call made at
  23:50 on 31 January *in the customer's time zone* is January usage, wherever our servers are.
- Invoices are built from the daily rollup (\`billing/rollup.py\`), which the
  finance warehouse also reads directly, so its day keys must be **local days** too.
`,
      },
      {
        path: 'billing/__init__.py',
        content: '',
      },
      {
        path: 'billing/models.py',
        content: `from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class Customer:
    id: str
    tz: str


@dataclass(frozen=True)
class UsageEvent:
    customer_id: str
    ts: datetime  # aware, UTC
    units: int
`,
      },
      {
        path: 'billing/tz.py',
        content: `from datetime import timedelta, timezone

# Minutes east of UTC.
OFFSETS = {
    "UTC": 0,
    "America/Los_Angeles": -8 * 60,
    "Asia/Kolkata": 5 * 60 + 30,
    "Australia/Sydney": 11 * 60,
}


def zone(name):
    return timezone(timedelta(minutes=OFFSETS[name]), name)


def local_day(ts, tz_name):
    """Calendar date of the aware datetime \`ts\` as seen in \`tz_name\`."""
    return ts.astimezone(zone(tz_name)).date()
`,
      },
      {
        path: 'billing/rollup.py',
        content: `from collections import defaultdict


def daily_totals(events, customers):
    """{(customer_id, day): units}. \`customers\` maps id -> Customer."""
    totals = defaultdict(int)
    for e in events:
        day = e.ts.date()
        totals[(e.customer_id, day)] += e.units
    return dict(totals)
`,
      },
      {
        path: 'billing/invoice.py',
        content: `from billing.rollup import daily_totals


def monthly_units(events, customers, customer_id, year, month):
    totals = daily_totals(events, customers)
    return sum(
        units
        for (cid, day), units in totals.items()
        if cid == customer_id and day.year == year and day.month == month
    )


def invoice_cents(events, customers, customer_id, year, month, unit_price_cents):
    return monthly_units(events, customers, customer_id, year, month) * unit_price_cents
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Reproduce both tickets',
        prompt: 'Acme is UTC-8 and Tata is UTC+5:30. Each line prints `customer january_units february_units`. What does `main.py` print?',
        entry: 'main.py',
        answer: `acme 5 18
tata 7 0`,
        options: [
          `acme 5 18
tata 7 0`,
          `acme 12 11
tata 3 4`,
          `acme 5 18
tata 3 4`,
          `acme 12 11
tata 7 0`,
        ],
        hints: [
          'Follow `monthly_units` into `daily_totals`. Which calendar is used to pick the day?',
          '`e.ts` is an aware UTC datetime. `.date()` on it returns the UTC date.',
        ],
        explanation: `\`daily_totals\` buckets by \`e.ts.date()\`, the **UTC** date, so every event is billed in the month it fell in UTC:

- Acme: 22:00Z on 31 Jan is January (5). 06:30Z and 08:00Z on 1 Feb are February (7 + 11 = 18).
- Tata: both events are 18:xxZ on 31 Jan, so January gets 3 + 4 = 7.

In the customers' own calendars: Acme's 06:30Z on 1 Feb is **22:30 on 31 Jan** in LA (January), so Acme should be \`12 11\`. Tata's 18:45Z is **00:15 on 1 Feb** in Bengaluru (February), so Tata should be \`3 4\`. One bug produces both tickets, in opposite directions, depending on which side of UTC the customer is.`,
        timeLimitSec: 420,
        focusFile: 'billing/rollup.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Whose calendar?',
        prompt: 'Click the line that puts usage in the wrong month and pick the root cause.',
        file: 'billing/rollup.py',
        lines: [8],
        options: [
          'The day key is the UTC date of the event. The contract bills by the customer\'s local calendar, so it must convert to the customer\'s zone (`billing.tz.local_day`) before taking the date. The unused `customers` parameter is the tell',
          '`defaultdict(int)` loses events whose units are 0',
          'The invoice filter in `invoice.py` should compare `day.month == month - 1`',
          '`e.ts.date()` returns the server\'s local date, so the result depends on where the job runs',
        ],
        correct: 0,
        hints: [
          '`daily_totals` receives `customers`. Where is it used?',
          'There is already a helper in `billing/tz.py` that nobody calls.',
        ],
        explanation: `For an aware datetime, \`.date()\` returns the date **in that datetime's own tzinfo**, here UTC. (It is not the server's local date, so option 4 is wrong: the bug is deterministic, which is why it reproduces everywhere.)

Two code smells point straight at it: \`daily_totals\` takes a \`customers\` argument it never reads, and \`billing/tz.py\` has a \`local_day\` helper with no callers. When an aggregation has a parameter it ignores, ask what the author meant to use it for. Fixing it in \`rollup.py\` (rather than patching \`invoice.py\`) matters because the warehouse reads the rollup directly.`,
        timeLimitSec: 300,
        focusFile: 'billing/rollup.py',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Bill by the customer\'s calendar',
        prompt: `Fix \`billing/rollup.py\` so that every day key is the customer's **local** date, as the contract requires. \`monthly_units\` and \`invoice_cents\` should become correct without changing their code, because they read the rollup.

Use the existing helpers in \`billing/tz.py\`.`,
        editable: ['billing/rollup.py'],
        tests: [
          {
            path: 'tests/test_rollup_hidden.py',
            content: `from datetime import date, datetime, timezone

from billing.invoice import invoice_cents, monthly_units
from billing.models import Customer, UsageEvent
from billing.rollup import daily_totals

UTC = timezone.utc
CUSTOMERS = {
    "la": Customer("la", "America/Los_Angeles"),
    "in": Customer("in", "Asia/Kolkata"),
    "syd": Customer("syd", "Australia/Sydney"),
    "utc": Customer("utc", "UTC"),
}


def ev(cid, *args, units=1):
    return UsageEvent(cid, datetime(*args, tzinfo=UTC), units)


def test_rollup_keys_are_local_days():
    events = [ev("la", 2026, 3, 1, 7, 59), ev("la", 2026, 3, 1, 8, 0), ev("in", 2026, 2, 28, 18, 29), ev("in", 2026, 2, 28, 18, 30)]
    assert daily_totals(events, CUSTOMERS) == {
        ("la", date(2026, 2, 28)): 1,
        ("la", date(2026, 3, 1)): 1,
        ("in", date(2026, 2, 28)): 1,
        ("in", date(2026, 3, 1)): 1,
    }


def test_month_boundary_east_and_west():
    events = [
        ev("syd", 2026, 1, 31, 12, 59, units=10),  # 23:59 Jan 31 in Sydney
        ev("syd", 2026, 1, 31, 13, 0, units=20),   # 00:00 Feb 1 in Sydney
        ev("la", 2026, 2, 1, 7, 0, units=3),       # 23:00 Jan 31 in LA
    ]
    assert monthly_units(events, CUSTOMERS, "syd", 2026, 1) == 10
    assert monthly_units(events, CUSTOMERS, "syd", 2026, 2) == 20
    assert monthly_units(events, CUSTOMERS, "la", 2026, 1) == 3
    assert monthly_units(events, CUSTOMERS, "la", 2026, 2) == 0


def test_year_boundary_invoice():
    events = [ev("la", 2026, 1, 1, 5, 0, units=4), ev("la", 2026, 1, 1, 9, 0, units=6)]
    assert invoice_cents(events, CUSTOMERS, "la", 2025, 12, 25) == 100
    assert invoice_cents(events, CUSTOMERS, "la", 2026, 1, 25) == 150


def test_utc_customer_unchanged():
    events = [ev("utc", 2026, 1, 31, 23, 59, units=2), ev("utc", 2026, 2, 1, 0, 0, units=5)]
    assert monthly_units(events, CUSTOMERS, "utc", 2026, 1) == 2
    assert monthly_units(events, CUSTOMERS, "utc", 2026, 2) == 5
`,
            hidden: true,
          },
        ],
        solution: {
          'billing/rollup.py': `from collections import defaultdict

from billing.tz import local_day


def daily_totals(events, customers):
    """{(customer_id, day): units}. \`customers\` maps id -> Customer."""
    totals = defaultdict(int)
    for e in events:
        tz_name = customers[e.customer_id].tz
        day = local_day(e.ts, tz_name)
        totals[(e.customer_id, day)] += e.units
    return dict(totals)
`,
        },
        hints: [
          'Look up the customer\'s zone name with `customers[e.customer_id].tz`.',
          '`local_day(e.ts, tz_name)` converts with `astimezone` before taking the date.',
        ],
        explanation: `\`\`\`python
tz_name = customers[e.customer_id].tz
day = local_day(e.ts, tz_name)
\`\`\`

Rule of thumb for billing and reporting: **store** instants in UTC, **bucket** in the zone of whoever owns the calendar (customer, exchange, store). Converting at bucketing time, in one place, keeps every consumer (invoice, warehouse, dashboards) consistent. The hidden tests use events a minute either side of local midnight, east and west of UTC, plus a year boundary (an LA event at 05:00Z on 1 Jan 2026 belongs to December **2025**). Those are the cases a "shift by a few hours" patch tends to get wrong.`,
        timeLimitSec: 720,
        focusFile: 'billing/rollup.py',
      },
      {
        id: 's4',
        kind: 'mcq',
        title: 'Is the fix finished?',
        prompt: 'Your fix uses `billing/tz.py` as it is. Which statements about the result are true? Select all that apply.',
        options: [
          'Invoices for July are still wrong at the edges for LA and Sydney customers, because `OFFSETS` is a fixed offset per zone and ignores daylight saving (LA is UTC-7 in summer, Sydney UTC+10 in winter)',
          'The right long-term fix is to resolve the IANA name with a tz database (for example `zoneinfo.ZoneInfo(name)`), which picks the offset that applied at each instant',
          'Kolkata (UTC+5:30) cannot be represented with `timedelta(minutes=...)`, so Tata is still wrong',
          'Storing event timestamps in each customer\'s local time instead of UTC would remove the need for any conversion and is the recommended design',
        ],
        correct: [0, 1],
        hints: [
          'What is the UTC offset of Los Angeles on 1 July?',
          'Half-hour offsets are just 330 minutes.',
        ],
        explanation: `A zone name is not an offset. \`America/Los_Angeles\` is UTC-8 in winter and UTC-7 from March to November, and Sydney flips the other way, so a fixed table moves usage between days (and months) during the part of the year when DST is in effect. A real tz database such as \`zoneinfo\` returns the offset that applied *at that instant*, DST transitions and historical rule changes included.

Half-hour (and 45-minute) offsets are fine as \`timedelta(minutes=330)\`. Storing local times is the classic trap: local times are ambiguous during the "fall back" hour, cannot be compared across customers, and break when a customer changes their zone. Keep UTC instants and convert at the edges.`,
        timeLimitSec: 300,
        focusFile: 'billing/tz.py',
      },
    ],
  },
  // ───────────── The $5 Fee at Exactly 1,000 Calls (typescript) ─────────────
  {
    id: 'l4-b-ts-tiered-pricing-boundary',
    title: 'The $5 Fee at Exactly 1,000 Calls',
    level: 4,
    rating: 2150,
    lang: 'typescript',
    domain: 'pricing',
    companies: ['stripe', 'atlassian', 'google', 'canva'],
    tags: ['tiered-pricing', 'inclusive-bounds', 'strategy-pattern', 'extend-feature', 'off-by-one'],
    summary: 'Customers who land exactly on a tier boundary pay the next tier\'s flat fee, and sales wants volume pricing shipped this sprint.',
    context: `You joined the **billing platform** team. Usage prices are tiered (\`src/pricing/\`) and the semantics mirror the public Billing API, documented in \`docs/PRICING.md\`.

Your queue:
- **BILL-208**: a customer who made exactly 1,000 API calls was charged a $5 fee that the price sheet says only applies *above* 1,000.
- **BILL-212**: add \`volume\` pricing. The \`Mode\` type and a stub already exist; the strategy registry is in \`src/pricing/strategies.ts\`.`,
    persona: 'confident-intern',
    files: [
      {
        path: 'src/main.ts',
        content: `import { renderInvoice } from './billing/invoice';
import { PriceSpec } from './pricing/types';

const API_CALLS: PriceSpec = {
  mode: 'graduated',
  tiers: [
    { upTo: 1000, unitCents: 2 },
    { upTo: 5000, unitCents: 1, flatCents: 500 },
    { upTo: null, unitCents: 0.5, flatCents: 2000 },
  ],
};

for (const qty of [999, 1000, 1001, 5000]) {
  console.log(renderInvoice([{ product: 'api-calls', quantity: qty, spec: API_CALLS }])[0]);
}
`,
      },
      {
        path: 'docs/PRICING.md',
        language: 'markdown',
        content: `# Tiered usage pricing (mirrors the public Billing API)

A price has a \`mode\` and ascending \`tiers\`. Each tier has:
- \`upTo\`: **inclusive** upper bound on units, or \`null\` for the last (unbounded) tier
- \`unitCents\`: price per unit in this tier
- \`flatCents\` (optional): a fixed fee charged **once if any unit lands in this tier**

## graduated
Units are split across tiers. With tiers \`[upTo 100 @ 10c, upTo null @ 5c]\`, 150 units cost
\`100*10 + 50*5\`. Exactly 100 units never touch the second tier, so its flat fee is not charged.

## volume
**All** units are priced at the single tier the total quantity falls into (inclusive bounds),
plus that tier's flat fee. 100 units -> tier 1, 101 units -> tier 2 for every unit.
Quantity 0 costs 0.
`,
      },
      {
        path: 'src/pricing/types.ts',
        content: `export interface Tier {
  /** Inclusive upper bound, or null for the last tier. */
  upTo: number | null;
  unitCents: number;
  flatCents?: number;
}

export type Mode = 'graduated' | 'volume';

export interface PriceSpec {
  mode: Mode;
  tiers: Tier[];
}

export type Strategy = (quantity: number, tiers: Tier[]) => number;
`,
      },
      {
        path: 'src/pricing/strategies.ts',
        content: `import { graduated } from './graduated';
import { Mode, PriceSpec, Strategy } from './types';
import { assertValidTiers } from './validate';

const STRATEGIES: Partial<Record<Mode, Strategy>> = {
  graduated,
};

export function priceCents(spec: PriceSpec, quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('quantity must be a non-negative integer');
  assertValidTiers(spec.tiers);
  const strategy = STRATEGIES[spec.mode];
  if (!strategy) throw new Error('unsupported pricing mode: ' + spec.mode);
  return strategy(quantity, spec.tiers);
}
`,
      },
      {
        path: 'src/pricing/graduated.ts',
        content: `import { Tier } from './types';

export function graduated(quantity: number, tiers: Tier[]): number {
  let total = 0;
  let prevUpTo = 0;
  for (const tier of tiers) {
    if (quantity < prevUpTo) break;
    const cap = tier.upTo === null ? quantity : Math.min(quantity, tier.upTo);
    const units = cap - prevUpTo;
    total += units * tier.unitCents + (tier.flatCents ?? 0);
    if (tier.upTo === null) break;
    prevUpTo = tier.upTo;
  }
  return total;
}
`,
      },
      {
        path: 'src/pricing/volume.ts',
        content: `import { Tier } from './types';

// TODO(BILL-212): volume pricing, see docs/PRICING.md.
export function volume(quantity: number, tiers: Tier[]): number {
  throw new Error('volume pricing not implemented');
}
`,
      },
      {
        path: 'src/pricing/validate.ts',
        content: `import { Tier } from './types';

export function assertValidTiers(tiers: Tier[]): void {
  if (!tiers.length) throw new Error('at least one tier required');
  tiers.forEach((t, i) => {
    const last = i === tiers.length - 1;
    if (last !== (t.upTo === null)) throw new Error('only the last tier may be unbounded');
    if (i > 0 && t.upTo !== null && t.upTo <= (tiers[i - 1].upTo as number)) throw new Error('tiers must ascend');
  });
}
`,
      },
      {
        path: 'src/billing/invoice.ts',
        content: `import { priceCents } from '../pricing/strategies';
import { PriceSpec } from '../pricing/types';

export interface LineItem {
  product: string;
  quantity: number;
  spec: PriceSpec;
}

export function formatCents(c: number): string {
  return '$' + (c / 100).toFixed(2);
}

export function renderInvoice(items: LineItem[]): string[] {
  const lines: string[] = [];
  let total = 0;
  for (const item of items) {
    const c = priceCents(item.spec, item.quantity);
    total += c;
    lines.push(item.product + ' x' + item.quantity + ' = ' + formatCents(c));
  }
  lines.push('TOTAL ' + formatCents(total));
  return lines;
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Price the boundaries',
        prompt: 'Tiers: up to 1000 at 2c, up to 5000 at 1c (+$5 flat), above that 0.5c (+$20 flat). What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: `api-calls x999 = $19.98
api-calls x1000 = $25.00
api-calls x1001 = $25.01
api-calls x5000 = $85.00`,
        options: [
          `api-calls x999 = $19.98
api-calls x1000 = $25.00
api-calls x1001 = $25.01
api-calls x5000 = $85.00`,
          `api-calls x999 = $19.98
api-calls x1000 = $20.00
api-calls x1001 = $25.01
api-calls x5000 = $65.00`,
          `api-calls x999 = $19.98
api-calls x1000 = $25.00
api-calls x1001 = $25.01
api-calls x5000 = $65.00`,
          `api-calls x999 = $24.98
api-calls x1000 = $25.00
api-calls x1001 = $25.01
api-calls x5000 = $85.00`,
        ],
        hints: [
          'Trace `graduated(1000, tiers)` one loop iteration at a time. What is `prevUpTo` when the second tier is considered?',
          'With `quantity === prevUpTo`, does the loop break? If not, `units` is 0 but what about `flatCents`?',
        ],
        explanation: `The loop only stops when \`quantity < prevUpTo\`. When the quantity sits **exactly** on a boundary, the next tier is entered with \`units = 0\`, which costs nothing per unit, but its \`flatCents\` is still added.

- 999: tier 1 only, 999 x 2c = $19.98. Correct.
- 1000: tier 1 = $20.00, then tier 2 is entered with 0 units: **+$5 flat** = $25.00. Should be $20.00.
- 1001: $20.00 + 1c + $5 flat = $25.01. Correct, one unit really is in tier 2.
- 5000: $20.00 + $40.00 + $5 flat, then tier 3 entered with 0 units: **+$20 flat** = $85.00. Should be $65.00.

Boundary values (exactly \`upTo\`, one below, one above) are where tiered pricing bugs live. A test suite with only "round" mid-tier quantities never sees this.`,
        timeLimitSec: 480,
        focusFile: 'src/pricing/graduated.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Locate BILL-208',
        prompt: 'Click the line responsible for the extra flat fee and choose the root cause.',
        file: 'src/pricing/graduated.ts',
        lines: [7],
        options: [
          'The exit test uses `<`, so a quantity exactly equal to the previous bound enters the next tier with zero units and still pays its flat fee. With inclusive bounds it must be `quantity <= prevUpTo`',
          '`Math.min(quantity, tier.upTo)` should be `Math.max`',
          '`prevUpTo` should start at 1 because tiers are 1-indexed',
          'The flat fee should be charged per unit, not once per tier',
        ],
        correct: 0,
        hints: ['Which units are in tier 2 when `upTo` of tier 1 is 1000 and inclusive?'],
        explanation: `\`upTo\` is inclusive, so tier 1 covers units 1..1000 and tier 2 starts at unit 1001. Tier \`i\` has at least one unit only when \`quantity > prevUpTo\`, so the guard must stop when \`quantity <= prevUpTo\`.

An equivalent and slightly more defensive fix is to add the flat fee only \`if (units > 0)\`. Either way, the rule in the docs ("charged once if any unit lands in this tier") is a statement about \`units > 0\`, and the code should make that visible.`,
        timeLimitSec: 300,
        focusFile: 'src/pricing/graduated.ts',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'Review the volume strategy',
        prompt: 'Before writing BILL-212 yourself, you ask the assistant for a first draft. Review it against `docs/PRICING.md`.',
        persona: 'confident-intern',
        request: 'Write the volume pricing strategy for src/pricing/volume.ts.',
        aiReply: `Easy one, volume pricing just picks the tier and multiplies:

\`\`\`ts
export function volume(quantity: number, tiers: Tier[]): number {
  const tier = tiers.find((t) => t.upTo === null || quantity < t.upTo)!;
  return quantity * tier.unitCents + (tier.flatCents ?? 0);
}
\`\`\`

The last tier has \`upTo: null\`, so \`find\` always returns something. Register it in \`STRATEGIES\` and you're done.`,
        options: [
          'Accept: it matches the docs and the non-null assertion is safe because validation guarantees an unbounded last tier',
          'Reject: `quantity < t.upTo` treats bounds as exclusive, so exactly 1000 units are priced at tier 2 (with its flat fee); and a quantity of 0 is charged tier 1\'s flat fee, but the docs say 0 costs 0',
          'Reject: volume pricing should split units across tiers like graduated',
          'Reject: `find` is O(n) and must be replaced by binary search over tiers',
        ],
        correct: 1,
        hints: [
          'Price 1000 units with the main.ts tiers using this draft.',
          'What does the draft return for quantity 0 if tier 1 has a flat fee?',
        ],
        explanation: `It repeats BILL-208 in a new place: the docs say \`upTo\` is **inclusive**, so the test is \`quantity <= t.upTo\`. With \`<\`, 1000 units jump to tier 2, and under volume pricing that reprices *every* unit, so the error is large.

The second issue is the empty case: the docs say quantity 0 costs 0, but the draft returns tier 1's flat fee. The \`!\` is actually fine given \`assertValidTiers\` runs first. That is the kind of confident detail that makes the rest of the reply look more checked than it is. Option 3 describes graduated pricing, and the tier count is tiny, so complexity is not the concern.`,
        timeLimitSec: 360,
        focusFile: 'docs/PRICING.md',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'feature',
        title: 'Ship BILL-208 and BILL-212',
        prompt: `1. Fix the boundary bug in \`graduated.ts\`.
2. Implement \`volume\` in \`src/pricing/volume.ts\` per \`docs/PRICING.md\` (inclusive bounds, flat fee of the chosen tier, 0 units costs 0).
3. Register it in the existing strategy registry so \`priceCents\` and \`renderInvoice\` support \`mode: 'volume'\`. Validation and error messages must keep working for both modes.`,
        editable: ['src/pricing/graduated.ts', 'src/pricing/volume.ts', 'src/pricing/strategies.ts'],
        tests: [
          {
            path: 'tests/pricing.test.ts',
            content: `import { renderInvoice } from '../src/billing/invoice';
import { priceCents } from '../src/pricing/strategies';
import { PriceSpec, Tier } from '../src/pricing/types';

const TIERS: Tier[] = [
  { upTo: 1000, unitCents: 2 },
  { upTo: 5000, unitCents: 1, flatCents: 500 },
  { upTo: null, unitCents: 0.5, flatCents: 2000 },
];
const G: PriceSpec = { mode: 'graduated', tiers: TIERS };
const V: PriceSpec = { mode: 'volume', tiers: TIERS };

test('graduated: exact tier boundaries do not pay the next flat fee', () => {
  expect(priceCents(G, 0)).toBe(0);
  expect(priceCents(G, 1000)).toBe(2000);
  expect(priceCents(G, 1001)).toBe(2501);
  expect(priceCents(G, 5000)).toBe(6500);
  expect(priceCents(G, 5002)).toBe(8501);
});

test('volume: whole quantity at the tier it lands in (inclusive bounds)', () => {
  expect(priceCents(V, 1)).toBe(2);
  expect(priceCents(V, 1000)).toBe(2000);
  expect(priceCents(V, 1001)).toBe(1001 + 500);
  expect(priceCents(V, 5000)).toBe(5000 + 500);
  expect(priceCents(V, 6000)).toBe(3000 + 2000);
});

test('volume: zero units cost nothing, even with a flat fee on tier 1', () => {
  const spec: PriceSpec = { mode: 'volume', tiers: [{ upTo: 10, unitCents: 100, flatCents: 999 }, { upTo: null, unitCents: 50 }] };
  expect(priceCents(spec, 0)).toBe(0);
  expect(priceCents(spec, 10)).toBe(1999);
  expect(priceCents(spec, 11)).toBe(550);
});

test('validation and errors still go through priceCents', () => {
  expect(() => priceCents({ mode: 'volume', tiers: [{ upTo: 5, unitCents: 1 }] }, 3)).toThrow('unbounded');
  expect(() => priceCents(V, -1)).toThrow('non-negative');
  expect(() => priceCents({ mode: 'flat' as never, tiers: TIERS }, 1)).toThrow('unsupported');
});

test('invoice mixes both modes', () => {
  const lines = renderInvoice([
    { product: 'api', quantity: 1000, spec: G },
    { product: 'seats', quantity: 1001, spec: V },
  ]);
  expect(lines).toEqual(['api x1000 = $20.00', 'seats x1001 = $15.01', 'TOTAL $35.01']);
});
`,
            hidden: true,
          },
        ],
        solution: {
          'src/pricing/graduated.ts': `import { Tier } from './types';

export function graduated(quantity: number, tiers: Tier[]): number {
  let total = 0;
  let prevUpTo = 0;
  for (const tier of tiers) {
    // bounds are inclusive: if quantity == prevUpTo, no unit reaches this tier (and no flat fee)
    if (quantity <= prevUpTo) break;
    const cap = tier.upTo === null ? quantity : Math.min(quantity, tier.upTo);
    const units = cap - prevUpTo;
    total += units * tier.unitCents + (tier.flatCents ?? 0);
    if (tier.upTo === null) break;
    prevUpTo = tier.upTo;
  }
  return total;
}
`,
          'src/pricing/strategies.ts': `import { graduated } from './graduated';
import { Mode, PriceSpec, Strategy } from './types';
import { assertValidTiers } from './validate';
import { volume } from './volume';

const STRATEGIES: Partial<Record<Mode, Strategy>> = {
  graduated,
  volume,
};

export function priceCents(spec: PriceSpec, quantity: number): number {
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('quantity must be a non-negative integer');
  assertValidTiers(spec.tiers);
  const strategy = STRATEGIES[spec.mode];
  if (!strategy) throw new Error('unsupported pricing mode: ' + spec.mode);
  return strategy(quantity, spec.tiers);
}
`,
          'src/pricing/volume.ts': `import { Tier } from './types';

export function volume(quantity: number, tiers: Tier[]): number {
  if (quantity === 0) return 0;
  const tier = tiers.find((t) => t.upTo === null || quantity <= t.upTo);
  if (!tier) throw new Error('no tier for quantity ' + quantity);
  return quantity * tier.unitCents + (tier.flatCents ?? 0);
}
`,
        },
        hints: [
          'Graduated: stop when `quantity <= prevUpTo`.',
          'Volume: `tiers.find((t) => t.upTo === null || quantity <= t.upTo)`, and return 0 early for quantity 0.',
          'Import `volume` in `strategies.ts` and add it to `STRATEGIES`. No change to `priceCents` is needed.',
        ],
        explanation: `The registry pattern is the point of this stage: \`priceCents\` already validates input and dispatches by \`mode\`, so the new mode is one function plus one registry entry, and it gets validation and error handling for free. Putting an \`if (spec.mode === 'volume')\` branch inside \`priceCents\` would also pass, but it is the kind of change that makes the next mode harder.

Both bugs are one comparison operator. Inclusive versus exclusive bounds should be decided once (in the docs), then tested at \`upTo - 1\`, \`upTo\` and \`upTo + 1\` for every tier. The hidden tests do that for both modes.`,
        timeLimitSec: 1080,
        focusFile: 'src/pricing/strategies.ts',
      },
    ],
  },
  // ───────────── The Declined Card That Ate the Stock (typescript) ─────────────
  {
    id: 'l4-b-ts-checkout-saga-compensation',
    title: 'The Declined Card That Ate the Stock',
    level: 4,
    rating: 2250,
    lang: 'typescript',
    domain: 'checkout',
    companies: ['amazon', 'uber', 'atlassian', 'apple'],
    tags: ['saga', 'compensation', 'async-await', 'error-handling', 'distributed-transactions'],
    summary: 'Every declined card permanently removes stock from sale, and the checkout API returns 500 instead of "payment failed".',
    context: `You are on the **checkout** team. A checkout is a saga of three steps across three services (\`src/checkout.ts\`): reserve stock, charge the card, create a shipping label. If a step fails, the steps that already **completed** are undone in reverse order (\`src/saga/runner.ts\`).

Incident **CHK-77**: inventory for popular SKUs slowly drifts down although orders are not shipping. The drift correlates with declined cards. At the same time, the API returns HTTP 500 instead of a clean "payment failed" for those orders.

\`src/main.ts\` replays one good order and one with a declined card against in-memory fakes.`,
    persona: 'agent-mode',
    files: [
      {
        path: 'src/main.ts',
        content: `import { checkout, Order } from './checkout';
import { Inventory } from './services/inventory';
import { Payments } from './services/payments';
import { Shipping } from './services/shipping';

const services = {
  inv: new Inventory({ 'sku-red': 5 }),
  pay: new Payments(new Set(['4000-0002'])),
  ship: new Shipping(),
};

const orders: Order[] = [
  { id: 'o1', sku: 'sku-red', qty: 2, card: '4242-4242', cents: 3000, postcode: '2000' },
  { id: 'o2', sku: 'sku-red', qty: 1, card: '4000-0002', cents: 1500, postcode: '2000' },
];

async function main() {
  const log: string[] = [];
  for (const order of orders) {
    try {
      const r = await checkout(order, services, log);
      log.push(order.id + ' -> ' + (r.ok ? 'confirmed' : 'rolled back at ' + r.failedStep));
    } catch (e) {
      log.push(order.id + ' -> crashed: ' + (e as Error).message);
    }
  }
  for (const line of log) console.log(line);
  console.log('sku-red available: ' + services.inv.available('sku-red'));
}

main();
`,
      },
      {
        path: 'src/checkout.ts',
        content: `import { runSaga } from './saga/runner';
import { SagaResult, Step } from './saga/types';
import { Inventory } from './services/inventory';
import { Payments } from './services/payments';
import { Shipping } from './services/shipping';

export interface Order {
  id: string;
  sku: string;
  qty: number;
  card: string;
  cents: number;
  postcode: string;
}

export interface Services {
  inv: Inventory;
  pay: Payments;
  ship: Shipping;
}

type Ctx = { order: Order } & Services;

const STEPS: Step<Ctx>[] = [
  {
    name: 'reserve-stock',
    run: (c) => c.inv.reserve(c.order.id, c.order.sku, c.order.qty),
    compensate: (c) => c.inv.release(c.order.id),
  },
  {
    name: 'charge-card',
    run: (c) => c.pay.charge(c.order.id, c.order.card, c.order.cents),
    compensate: (c) => c.pay.refund(c.order.id),
  },
  {
    name: 'create-label',
    run: (c) => c.ship.createLabel(c.order.id, c.order.postcode),
    compensate: (c) => c.ship.voidLabel(c.order.id),
  },
];

export function checkout(order: Order, services: Services, log: string[]): Promise<SagaResult> {
  return runSaga(STEPS, { order, ...services }, log);
}
`,
      },
      {
        path: 'src/saga/types.ts',
        content: `export interface Step<C> {
  name: string;
  run(ctx: C): Promise<void>;
  /** Undo a step that COMPLETED. Never called for a step whose run() threw. */
  compensate?(ctx: C): Promise<void>;
}

export interface SagaResult {
  ok: boolean;
  failedStep?: string;
}
`,
      },
      {
        path: 'src/saga/runner.ts',
        content: `import { SagaResult, Step } from './types';

/**
 * Runs steps in order. If one fails, compensates every completed step in
 * reverse order, then resolves { ok: false }. Never rejects.
 */
export async function runSaga<C>(steps: Step<C>[], ctx: C, log: string[]): Promise<SagaResult> {
  const done: Step<C>[] = [];
  for (const step of steps) {
    try {
      done.push(step);
      await step.run(ctx);
      log.push('ok ' + step.name);
    } catch (err) {
      log.push('fail ' + step.name + ': ' + (err as Error).message);
      for (const s of done.reverse()) {
        if (s.compensate) {
          await s.compensate(ctx);
          log.push('undo ' + s.name);
        }
      }
      return { ok: false, failedStep: step.name };
    }
  }
  return { ok: true };
}
`,
      },
      {
        path: 'src/services/inventory.ts',
        content: `export class Inventory {
  private stock = new Map<string, number>();
  private holds = new Map<string, { sku: string; qty: number }>();

  constructor(initial: Record<string, number>) {
    for (const sku of Object.keys(initial)) this.stock.set(sku, initial[sku]);
  }

  async reserve(orderId: string, sku: string, qty: number): Promise<void> {
    const have = this.stock.get(sku) ?? 0;
    if (have < qty) throw new Error('out of stock: ' + sku);
    this.stock.set(sku, have - qty);
    this.holds.set(orderId, { sku, qty });
  }

  async release(orderId: string): Promise<void> {
    const hold = this.holds.get(orderId);
    if (!hold) return;
    this.stock.set(hold.sku, (this.stock.get(hold.sku) ?? 0) + hold.qty);
    this.holds.delete(orderId);
  }

  available(sku: string): number {
    return this.stock.get(sku) ?? 0;
  }
}
`,
      },
      {
        path: 'src/services/payments.ts',
        content: `export class Payments {
  private charges = new Map<string, number>();

  constructor(private declinedCards: Set<string> = new Set()) {}

  async charge(orderId: string, card: string, cents: number): Promise<void> {
    if (this.declinedCards.has(card)) throw new Error('card declined');
    this.charges.set(orderId, cents);
  }

  /** The PSP rejects refunds for charges it never captured. */
  async refund(orderId: string): Promise<void> {
    if (!this.charges.has(orderId)) throw new Error('no charge for ' + orderId);
    this.charges.delete(orderId);
  }

  captured(orderId: string): number {
    return this.charges.get(orderId) ?? 0;
  }
}
`,
      },
      {
        path: 'src/services/shipping.ts',
        content: `export class Shipping {
  private labels = new Set<string>();

  constructor(private blockedPostcodes: Set<string> = new Set()) {}

  async createLabel(orderId: string, postcode: string): Promise<void> {
    if (this.blockedPostcodes.has(postcode)) throw new Error('carrier refused ' + postcode);
    this.labels.add(orderId);
  }

  async voidLabel(orderId: string): Promise<void> {
    if (!this.labels.delete(orderId)) throw new Error('no label for ' + orderId);
  }

  hasLabel(orderId: string): boolean {
    return this.labels.has(orderId);
  }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Replay CHK-77',
        prompt: 'The SKU starts with 5 units. o1 buys 2 with a good card; o2 buys 1 with a card the payment fake declines. What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: `ok reserve-stock
ok charge-card
ok create-label
o1 -> confirmed
ok reserve-stock
fail charge-card: card declined
o2 -> crashed: no charge for o2
sku-red available: 2`,
        options: [
          `ok reserve-stock
ok charge-card
ok create-label
o1 -> confirmed
ok reserve-stock
fail charge-card: card declined
o2 -> crashed: no charge for o2
sku-red available: 2`,
          `ok reserve-stock
ok charge-card
ok create-label
o1 -> confirmed
ok reserve-stock
fail charge-card: card declined
undo reserve-stock
o2 -> rolled back at charge-card
sku-red available: 3`,
          `ok reserve-stock
ok charge-card
ok create-label
o1 -> confirmed
ok reserve-stock
fail charge-card: card declined
undo charge-card
undo reserve-stock
o2 -> rolled back at charge-card
sku-red available: 3`,
          `ok reserve-stock
ok charge-card
ok create-label
o1 -> confirmed
ok reserve-stock
fail charge-card: card declined
undo reserve-stock
o2 -> crashed: no charge for o2
sku-red available: 3`,
        ],
        hints: [
          'When `charge-card` throws, which steps are in `done`?',
          '`done.reverse()` puts `charge-card` first. What does `Payments.refund` do for an order that was never charged, and is that call inside a try?',
        ],
        explanation: `\`done.push(step)\` runs **before** \`step.run\`, so the step that failed is in \`done\` and gets "compensated".

For o2: \`reserve-stock\` succeeds (stock 3 to 2). \`charge-card\` is pushed, then throws \`card declined\`. Compensation walks \`done\` in reverse, so it starts with \`charge-card\`: \`refund('o2')\` throws \`no charge for o2\` because nothing was captured. That throw is inside the \`catch\` block with no handler of its own, so it escapes \`runSaga\`, \`release\` never runs, and \`main\` reports a crash.

Result: the declined order leaks one unit of stock (2 instead of 3), and the caller sees an exception instead of \`{ ok: false }\`: both symptoms of CHK-77 from one line.`,
        timeLimitSec: 540,
        focusFile: 'src/saga/runner.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Root cause',
        prompt: 'Click the line that starts the chain of failures and choose the explanation.',
        file: 'src/saga/runner.ts',
        lines: [11],
        options: [
          'The step is recorded as done before it has run, so a step whose `run()` threw is compensated. Its compensation (a refund of a charge that never happened) throws, which aborts all remaining compensations',
          '`done.reverse()` should be `done` (forward order), so stock is released first',
          '`await step.run(ctx)` is missing a `.catch`, so the rejection is unhandled',
          '`Inventory.release` silently returns when there is no hold, hiding the leak',
        ],
        correct: 0,
        hints: ['Read the doc comment on `compensate` in `src/saga/types.ts`.'],
        explanation: `The contract (\`types.ts\`): *"Undo a step that COMPLETED. Never called for a step whose run() threw."* The runner breaks it by pushing to \`done\` before \`run()\` resolves.

Reversing to forward order (option 2) would hide the symptom in this one scenario, but it is wrong in general: compensations must run newest first, because later steps can depend on earlier ones (you void the label before refunding, and refund before releasing stock). \`await\` inside \`try\` does catch the rejection, so option 3 is wrong. \`release\` returning quietly when there is no hold is correct: compensations should be idempotent. The other half of the bug, a compensation failure aborting the rest, is something you will fix in the code stage.`,
        timeLimitSec: 360,
        focusFile: 'src/saga/types.ts',
      },
      {
        id: 's3',
        kind: 'trace',
        title: 'Trace the fixed rollback',
        prompt: 'After the fix, a customer pays with a good card but the carrier refuses their postcode. Put the calls in the order they happen.',
        items: [
          'Inventory.reserve holds the units for the order',
          'Payments.charge captures the amount',
          'runner logs "ok charge-card" and records the step as done',
          'Shipping.createLabel throws "carrier refused"',
          'runner logs "fail create-label: ..."',
          'Payments.refund (compensate charge-card)',
          'Inventory.release (compensate reserve-stock)',
          'runSaga resolves { ok: false, failedStep: "create-label" }',
        ],
        hints: [
          'A step is recorded only after its `run()` resolves, so `create-label` is never compensated.',
          'Compensations run newest first.',
        ],
        explanation: `Run forward and record a step only after it **completes**; on failure, log it, then compensate the completed steps from newest to oldest, then resolve (never reject).

\`voidLabel\` is never called, because no label was created. Calling it would throw \`no label for ...\`, the same class of bug as the original. Refund comes before release so that you never have stock back on sale for an order whose money you still hold. It is also the mirror image of the forward order, which is the general rule for sagas.`,
        timeLimitSec: 360,
        focusFile: 'src/saga/runner.ts',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Make the runner honour its contract',
        prompt: `Fix \`src/saga/runner.ts\` so that \`runSaga\`:

- compensates **only** steps whose \`run()\` completed, newest first
- keeps compensating the remaining steps if one compensation throws, logging \`undo-failed <name>: <message>\` for it (and \`undo <name>\` for each one that succeeds)
- **never rejects**: it always resolves \`{ ok: false, failedStep }\` on failure and \`{ ok: true }\` on success

Keep the existing log lines (\`ok <name>\`, \`fail <name>: <message>\`) unchanged.`,
        editable: ['src/saga/runner.ts'],
        tests: [
          {
            path: 'tests/saga.test.ts',
            content: `import { checkout, Order } from '../src/checkout';
import { runSaga } from '../src/saga/runner';
import { Step } from '../src/saga/types';
import { Inventory } from '../src/services/inventory';
import { Payments } from '../src/services/payments';
import { Shipping } from '../src/services/shipping';

function setup() {
  return {
    inv: new Inventory({ sku: 5 }),
    pay: new Payments(new Set(['bad-card'])),
    ship: new Shipping(new Set(['99999'])),
  };
}
const order = (o: Partial<Order>): Order => ({ id: 'o', sku: 'sku', qty: 2, card: 'good', cents: 100, postcode: '2000', ...o });

test('declined card: stock is released and the saga resolves', async () => {
  const s = setup();
  const log: string[] = [];
  const r = await checkout(order({ id: 'a', card: 'bad-card' }), s, log);
  expect(r).toEqual({ ok: false, failedStep: 'charge-card' });
  expect(s.inv.available('sku')).toBe(5);
  expect(log).toEqual(['ok reserve-stock', 'fail charge-card: card declined', 'undo reserve-stock']);
});

test('carrier refusal: refund then release, newest first', async () => {
  const s = setup();
  const log: string[] = [];
  const r = await checkout(order({ id: 'b', postcode: '99999' }), s, log);
  expect(r.ok).toBe(false);
  expect(s.pay.captured('b')).toBe(0);
  expect(s.inv.available('sku')).toBe(5);
  expect(log).toEqual([
    'ok reserve-stock',
    'ok charge-card',
    'fail create-label: carrier refused 99999',
    'undo charge-card',
    'undo reserve-stock',
  ]);
});

test('a failing compensation does not stop the others', async () => {
  const calls: string[] = [];
  const steps: Step<null>[] = [
    { name: 'a', run: async () => { calls.push('run a'); }, compensate: async () => { calls.push('undo a'); } },
    { name: 'b', run: async () => { calls.push('run b'); }, compensate: async () => { throw new Error('psp down'); } },
    { name: 'c', run: async () => { throw new Error('boom'); }, compensate: async () => { calls.push('undo c'); } },
  ];
  const log: string[] = [];
  const r = await runSaga(steps, null, log);
  expect(r).toEqual({ ok: false, failedStep: 'c' });
  expect(calls).toEqual(['run a', 'run b', 'undo a']);
  expect(log).toEqual(['ok a', 'ok b', 'fail c: boom', 'undo-failed b: psp down', 'undo a']);
});

test('happy path untouched and services shared across orders', async () => {
  const s = setup();
  const log: string[] = [];
  expect(await checkout(order({ id: 'x' }), s, log)).toEqual({ ok: true });
  expect((await checkout(order({ id: 'y', card: 'bad-card' }), s, log)).ok).toBe(false);
  expect(s.inv.available('sku')).toBe(3);
  expect(s.ship.hasLabel('x')).toBe(true);
  expect(s.pay.captured('x')).toBe(100);
});
`,
            hidden: true,
          },
        ],
        solution: {
          'src/saga/runner.ts': `import { SagaResult, Step } from './types';

/**
 * Runs steps in order. If one fails, compensates every completed step in
 * reverse order, then resolves { ok: false }. Never rejects.
 */
export async function runSaga<C>(steps: Step<C>[], ctx: C, log: string[]): Promise<SagaResult> {
  const done: Step<C>[] = [];
  for (const step of steps) {
    try {
      await step.run(ctx);
    } catch (err) {
      log.push('fail ' + step.name + ': ' + (err as Error).message);
      // only steps that completed; newest first; one failed undo must not stop the others
      for (const s of [...done].reverse()) {
        if (!s.compensate) continue;
        try {
          await s.compensate(ctx);
          log.push('undo ' + s.name);
        } catch (undoErr) {
          log.push('undo-failed ' + s.name + ': ' + (undoErr as Error).message);
        }
      }
      return { ok: false, failedStep: step.name };
    }
    done.push(step);
    log.push('ok ' + step.name);
  }
  return { ok: true };
}
`,
        },
        hints: [
          'Move `done.push(step)` (and the `ok` log) to after `await step.run(ctx)`.',
          'Wrap each `await s.compensate(ctx)` in its own try/catch.',
          'Iterate over `[...done].reverse()` so you do not mutate shared state while reading it.',
        ],
        explanation: `\`\`\`ts
for (const step of steps) {
  try {
    await step.run(ctx);
  } catch (err) {
    log.push('fail ' + step.name + ': ' + (err as Error).message);
    for (const s of [...done].reverse()) {
      if (!s.compensate) continue;
      try { await s.compensate(ctx); log.push('undo ' + s.name); }
      catch (e) { log.push('undo-failed ' + s.name + ': ' + (e as Error).message); }
    }
    return { ok: false, failedStep: step.name };
  }
  done.push(step);
  log.push('ok ' + step.name);
}
\`\`\`

A rollback is best effort by nature: the PSP may be down when you try to refund, and that must not stop you from releasing stock. In a real system a failed compensation is also written to a retry queue or dead-letter table so that it is eventually completed. Logging \`undo-failed\` here is the hook for that.`,
        timeLimitSec: 900,
        focusFile: 'src/saga/runner.ts',
      },
    ],
  },
  // ───────────── Duplicates Through the Dedup Stage (javascript) ─────────────
  {
    id: 'l4-b-js-ingest-dedup-window',
    title: 'Duplicates Through the Dedup Stage',
    level: 4,
    rating: 2100,
    lang: 'javascript',
    domain: 'log-processor',
    companies: ['google', 'meta', 'amazon', 'blackrock'],
    tags: ['deduplication', 'at-least-once', 'sliding-window', 'complexity', 'optimise'],
    summary: 'Broker redeliveries sail through dedup, and the stage falls over at peak volume.',
    context: `You own the **ingest** stage of an analytics pipeline. The broker is at-least-once, so the \`Deduper\` (\`pipeline/dedup.js\`) is supposed to drop redeliveries within a time window. The rules are in \`docs/DEDUP.md\`.

Two problems from the on-call handover:
- Daily counts are a few percent too high, and the excess matches the broker's redelivery rate.
- During the Black Friday load test the stage's CPU went to 100% and lag grew without bound at about 50k events per window.

\`main.js\` runs a tiny captured feed through the pipeline.`,
    persona: 'lazy-copier',
    files: [
      {
        path: 'main.js',
        content: `import { parseLines } from './pipeline/parse';
import { runPipeline } from './pipeline/run';

const feed = [
  '{"source":"pos","eventId":"e1","ts":1000,"receivedAt":1001}',
  '{"source":"pos","eventId":"e1","ts":1000,"receivedAt":1001}',
  '{"source":"pos","eventId":"e1","ts":1000,"receivedAt":1450}',
  '{"eventId":"e2","source":"pos","ts":1200,"receivedAt":1201}',
  '{"source":"pos","eventId":"e2","ts":1200,"receivedAt":1201}',
  '{"source":"web","eventId":"e1","ts":1300,"receivedAt":1302}',
  '{"source":"pos","eventId":"e1","ts":6000,"receivedAt":6001}',
].join('\\n');

const out = runPipeline(parseLines(feed), { windowMs: 5000 });
console.log(out.accepted.map((e) => e.source + '/' + e.eventId + '@' + e.receivedAt).join(' '));
console.log('dropped=' + out.dropped + ' tracked=' + out.tracked);
`,
      },
      {
        path: 'docs/DEDUP.md',
        language: 'markdown',
        content: `# Ingest dedup

Producers publish with **at-least-once** delivery: the broker redelivers an event
(same \`source\` + \`eventId\`) whenever an ack is lost. Each delivery gets a fresh
\`receivedAt\` and producers do not guarantee JSON key order.

- Event identity is \`(source, eventId)\`. Nothing else.
- A delivery is a duplicate if the same identity was **accepted** less than
  \`windowMs\` ago (by event \`ts\`, which is non-decreasing on the ingest stream).
- After \`windowMs\` the identity may be accepted again (ids are recycled by some producers).
- Peak volume: ~200k events per window per partition. Dedup must be O(1) amortised per event.
`,
      },
      {
        path: 'pipeline/key.js',
        content: `/** Identity used for dedup. See docs/DEDUP.md. */
export function dedupKey(evt) {
  return JSON.stringify(evt);
}
`,
      },
      {
        path: 'pipeline/dedup.js',
        content: `import { dedupKey } from './key';

export class Deduper {
  constructor({ windowMs }) {
    this.windowMs = windowMs;
    this.seen = []; // { key, ts } of accepted events
  }

  /** true if the event should be processed, false if it is a duplicate. */
  accept(evt) {
    const key = dedupKey(evt);
    this.seen = this.seen.filter((s) => evt.ts - s.ts < this.windowMs);
    if (this.seen.some((s) => s.key === key)) return false;
    this.seen.push({ key, ts: evt.ts });
    return true;
  }

  size() {
    return this.seen.length;
  }
}
`,
      },
      {
        path: 'pipeline/run.js',
        content: `import { Deduper } from './dedup';

export function runPipeline(events, { windowMs }) {
  const dedup = new Deduper({ windowMs });
  const accepted = [];
  let dropped = 0;
  for (const evt of events) {
    if (dedup.accept(evt)) accepted.push(evt);
    else dropped += 1;
  }
  return { accepted, dropped, tracked: dedup.size() };
}
`,
      },
      {
        path: 'pipeline/parse.js',
        content: `/** One JSON object per line; blank lines are skipped. */
export function parseLines(text) {
  return text
    .split('\\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Run the captured feed',
        prompt: 'Line 2 is a byte-identical redelivery, line 3 a redelivery with a new `receivedAt`, line 4/5 the same event with different key order. What does `main.js` print?',
        entry: 'main.js',
        answer: `pos/e1@1001 pos/e1@1450 pos/e2@1201 pos/e2@1201 web/e1@1302 pos/e1@6001
dropped=1 tracked=4`,
        options: [
          `pos/e1@1001 pos/e1@1450 pos/e2@1201 pos/e2@1201 web/e1@1302 pos/e1@6001
dropped=1 tracked=4`,
          `pos/e1@1001 pos/e2@1201 web/e1@1302 pos/e1@6001
dropped=3 tracked=3`,
          `pos/e1@1001 pos/e1@1450 pos/e2@1201 web/e1@1302 pos/e1@6001
dropped=2 tracked=4`,
          `pos/e1@1001 pos/e1@1450 pos/e2@1201 pos/e2@1201 web/e1@1302
dropped=2 tracked=5`,
        ],
        hints: [
          'The dedup key is `JSON.stringify` of the whole event. Which deliveries produce exactly the same string?',
          '`JSON.parse` keeps key order, and `JSON.stringify` writes keys in that order.',
          'At ts=6000 with a 5000 ms window, which accepted entries survive the filter `6000 - ts < 5000`?',
        ],
        explanation: `The key is the whole event serialised, so only the **byte-identical** redelivery (line 2) is dropped:

- line 3 differs in \`receivedAt\`, which the broker sets on every delivery, so it is a "new" event.
- lines 4 and 5 are the same object with keys in a different order. \`JSON.stringify\` preserves insertion order, so the strings differ.
- \`web/e1\` is a different identity and is correctly accepted.
- at ts=6000 the entries from ts=1000 have aged out (\`5000 < 5000\` is false), so \`pos/e1\` is accepted again, as the docs allow.

Tracked after the last event: the two \`e2\` entries, \`web/e1\`, and the new \`pos/e1\` = 4. With identity \`(source, eventId)\` you would get \`dropped=3 tracked=3\`.`,
        timeLimitSec: 480,
        focusFile: 'pipeline/key.js',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Why redeliveries get through',
        prompt: 'Click the line that lets redeliveries through and pick the root cause.',
        file: 'pipeline/key.js',
        lines: [3],
        options: [
          'The key serialises the whole delivery, including per-delivery metadata (`receivedAt`) and producer key order, instead of only the identity `(source, eventId)`',
          '`JSON.stringify` is non-deterministic across Node versions',
          'The window filter in `dedup.js` uses `<` instead of `<=`',
          '`parseLines` trims the lines, which changes the JSON',
        ],
        correct: 0,
        hints: ['Docs: "Event identity is `(source, eventId)`. Nothing else."'],
        explanation: 'Dedup is only as good as its identity function. Hashing the whole payload is tempting ("if anything differs, it is a different event"), but at-least-once brokers stamp delivery metadata on every attempt, and producers built on different JSON libraries emit keys in different orders. The fix is to build the key from the identity fields only, in a fixed shape, for example `JSON.stringify([evt.source, evt.eventId])`. The array form also avoids separator collisions like `\'a:b\' + \':\' + \'c\'` vs `\'a\' + \':\' + \'b:c\'`.',
        timeLimitSec: 300,
        focusFile: 'docs/DEDUP.md',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: '"Just use a Set"',
        prompt: 'You ask the assistant to make the dedup fast. Review its answer against `docs/DEDUP.md`.',
        persona: 'lazy-copier',
        request: 'Deduper.accept is O(n) per event and melts at peak load. Make it O(1).',
        aiReply: `Swap the array for a Set, lookups become O(1):

\`\`\`js
export class Deduper {
  constructor() {
    this.seen = new Set();
  }

  accept(evt) {
    const key = dedupKey(evt);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  size() {
    return this.seen.size;
  }
}
\`\`\``,
        options: [
          'Accept: it is O(1) per event and drops every duplicate',
          'Reject: it drops the time window entirely, so memory grows with every identity ever seen (until the process OOMs) and recycled ids are rejected forever, which breaks the documented semantics',
          'Reject: `Set.has` is O(log n) in V8',
          'Reject: it should use a `WeakSet` so old keys are garbage-collected automatically',
        ],
        correct: 1,
        hints: [
          'What happens to `seen.size` after a week of traffic?',
          'Docs: "After `windowMs` the identity may be accepted again."',
        ],
        explanation: `The reply fixes the complexity by deleting the requirement that caused it. Without expiry, memory is unbounded on an infinite stream, and an id that a producer legitimately reuses after the window is dropped forever: silent data loss, the worst failure mode for a pipeline.

You need **both** structures: a hash set (or map) for O(1) membership, and a FIFO of \`(key, ts)\` in acceptance order so you can expire from the front. Because \`ts\` is non-decreasing, each entry is enqueued once and dequeued once: O(1) amortised. A \`WeakSet\` cannot hold strings and is collected by reachability, not by time. Also note what the reply quietly dropped: the \`windowMs\` constructor option. Lazy rewrites tend to lose a parameter or a branch.`,
        timeLimitSec: 360,
        focusFile: 'pipeline/dedup.js',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'optimise',
        title: 'Correct and O(1) amortised',
        prompt: `Make the dedup stage correct **and** fast:

1. \`dedupKey\` must use only the identity \`(source, eventId)\` without separator collisions.
2. \`Deduper.accept\` must be O(1) amortised and keep the window semantics: duplicate if the same identity was **accepted** less than \`windowMs\` ago; exactly \`windowMs\` later it is accepted again; rejected deliveries do not extend the window.
3. \`size()\` returns how many accepted identities are still inside the window. Memory must stay bounded by the window.

Hidden tests push 400k events through one window within the time limit.`,
        editable: ['pipeline/key.js', 'pipeline/dedup.js'],
        tests: [
          {
            path: 'tests/dedup.test.js',
            content: `import { Deduper } from '../pipeline/dedup';
import { runPipeline } from '../pipeline/run';

const ev = (source, eventId, ts, extra = {}) => ({ source, eventId, ts, receivedAt: ts + 1, ...extra });

test('redeliveries with a new receivedAt or another key order are duplicates', () => {
  const d = new Deduper({ windowMs: 1000 });
  expect(d.accept(ev('pos', 'e1', 10))).toBe(true);
  expect(d.accept({ ...ev('pos', 'e1', 10), receivedAt: 999 })).toBe(false);
  expect(d.accept({ ts: 20, eventId: 'e1', receivedAt: 5, source: 'pos' })).toBe(false);
  expect(d.accept(ev('web', 'e1', 30))).toBe(true);
});

test('identity does not collide across fields', () => {
  const d = new Deduper({ windowMs: 1000 });
  expect(d.accept(ev('a:b', 'c', 1))).toBe(true);
  expect(d.accept(ev('a', 'b:c', 2))).toBe(true);
});

test('window is half-open: exactly windowMs later is accepted again', () => {
  const d = new Deduper({ windowMs: 100 });
  expect(d.accept(ev('s', 'x', 0))).toBe(true);
  expect(d.accept(ev('s', 'x', 99))).toBe(false);
  expect(d.accept(ev('s', 'x', 100))).toBe(true);
  expect(d.accept(ev('s', 'x', 150))).toBe(false);
  expect(d.size()).toBe(1);
});

test('rejected duplicates do not extend the window', () => {
  const d = new Deduper({ windowMs: 100 });
  expect(d.accept(ev('s', 'x', 0))).toBe(true);
  expect(d.accept(ev('s', 'x', 90))).toBe(false);
  expect(d.accept(ev('s', 'x', 100))).toBe(true);
});

test('pipeline summary', () => {
  const evs = [ev('pos', 'e1', 1000), ev('pos', 'e1', 1000, { receivedAt: 1450 }), ev('pos', 'e2', 1200), ev('pos', 'e1', 6000)];
  const out = runPipeline(evs, { windowMs: 5000 });
  expect(out.accepted.map((e) => e.eventId + '@' + e.ts)).toEqual(['e1@1000', 'e2@1200', 'e1@6000']);
  expect(out.dropped).toBe(1);
  expect(out.tracked).toBe(2);
});

test('200k distinct events in one window, plus 200k redeliveries, stays fast', () => {
  const evs = [];
  for (let i = 0; i < 200000; i++) evs.push(ev('pos', 'id' + i, i));
  for (let i = 0; i < 200000; i++) evs.push(ev('pos', 'id' + i, 200000, { receivedAt: 1 }));
  const out = runPipeline(evs, { windowMs: 1e9 });
  expect(out.accepted.length).toBe(200000);
  expect(out.dropped).toBe(200000);
});

test('memory stays bounded by the window on a long stream', () => {
  const d = new Deduper({ windowMs: 1000 });
  for (let i = 0; i < 300000; i++) d.accept(ev('pos', 'id' + i, i));
  expect(d.size()).toBe(1000);
});
`,
            hidden: true,
          },
        ],
        solution: {
          'pipeline/dedup.js': `import { dedupKey } from './key';

export class Deduper {
  constructor({ windowMs }) {
    this.windowMs = windowMs;
    this.live = new Set(); // keys accepted within the window: O(1) lookup
    this.queue = []; // { key, ts } in acceptance order; ts is non-decreasing
    this.head = 0; // queue[head..] is still inside the window
  }

  /** true if the event should be processed, false if it is a duplicate. */
  accept(evt) {
    // evict from the front only: every entry is enqueued and dequeued once -> O(1) amortised
    while (this.head < this.queue.length && evt.ts - this.queue[this.head].ts >= this.windowMs) {
      this.live.delete(this.queue[this.head].key);
      this.head += 1;
    }
    if (this.head > 4096 && this.head * 2 > this.queue.length) {
      this.queue = this.queue.slice(this.head);
      this.head = 0;
    }
    const key = dedupKey(evt);
    if (this.live.has(key)) return false;
    this.live.add(key);
    this.queue.push({ key, ts: evt.ts });
    return true;
  }

  size() {
    return this.queue.length - this.head;
  }
}
`,
          'pipeline/key.js': `/** Identity used for dedup. See docs/DEDUP.md. */
export function dedupKey(evt) {
  // only the identity fields; the array form cannot collide like 'a:b' + 'c' vs 'a' + 'b:c'
  return JSON.stringify([evt.source, evt.eventId]);
}
`,
        },
        timeoutMs: 3000,
        hints: [
          'Key: `JSON.stringify([evt.source, evt.eventId])`.',
          'Keep a `Set` of live keys plus an array queue of `{ key, ts }` with a `head` index. `Array.prototype.shift` is O(n), so avoid it.',
          'Before checking membership, pop from the head while `evt.ts - queue[head].ts >= windowMs`, deleting those keys from the set. Compact the array occasionally.',
        ],
        explanation: `The original does two O(n) passes per event (\`filter\` and \`some\`) and allocates a new array each time: O(n^2) per window, which is why the load test melted at 50k.

The fix combines a \`Set\` for membership with a FIFO queue for expiry:

- expiry: while the oldest accepted entry is \`>= windowMs\` old, delete its key and advance \`head\`. Since \`ts\` never decreases, the queue is sorted, so only the front can expire.
- lookup and insert: O(1) in the set. Only **accepted** events are enqueued, so duplicates cannot extend the window.
- compaction: slice off the consumed prefix once \`head\` is past half the array, which keeps memory proportional to the live window.

If the stream were not ordered by \`ts\` (multiple partitions merged), the queue would no longer be sorted. You would then need a min-heap keyed by \`ts\`, or bucketed expiry with a small allowed lateness. That is a good follow-up question in an interview.`,
        timeLimitSec: 1200,
        focusFile: 'pipeline/dedup.js',
      },
    ],
  },
  // ───────────── The Quote Cache That Returns null (java) ─────────────
  {
    id: 'l4-b-java-quote-cache-lru-ttl',
    title: 'The Quote Cache That Returns null',
    level: 4,
    rating: 2000,
    lang: 'java',
    domain: 'cache',
    companies: ['blackrock', 'goldman', 'jpmorgan', 'citadel'],
    tags: ['lru', 'ttl', 'linkedhashmap', 'check-then-act', 'null-handling'],
    summary: 'The market-data bill doubled after the cache shipped, and once a second the pricing service hands out a null price.',
    context: `You are on the **portfolio analytics** team at an asset manager. Every quote from the vendor feed is billed per call, so \`PriceService\` sits behind an \`LruTtlCache\` (capacity-bounded, least-recently-used eviction, 1 s TTL).

Two tickets:
- **MD-140**: vendor calls are far higher than the cache's design hit rate predicts. The hottest symbols are the ones being refetched.
- **MD-143**: risk jobs intermittently die with a \`NullPointerException\` when they unbox a price returned by \`PriceService.price\`.

\`src/Main.java\` reproduces both with a fake clock.`,
    persona: 'helpful-senior',
    files: [
      {
        path: 'src/Main.java',
        content: `import cache.FakeClock;
import cache.LruTtlCache;
import quotes.PriceService;
import quotes.QuoteFeed;

public class Main {
    public static void main(String[] args) {
        FakeClock clock = new FakeClock();
        LruTtlCache<String, Double> cache = new LruTtlCache<>(2, 1000, clock);
        QuoteFeed feed = new QuoteFeed();
        PriceService svc = new PriceService(cache, feed);

        for (String s : new String[] {"AAPL", "MSFT", "AAPL", "GOOG", "AAPL"}) {
            svc.price(s);
        }
        System.out.println("fetches=" + feed.fetches() + " keys=" + cache.keys());

        clock.advance(1000);
        System.out.println("GOOG=" + svc.price("GOOG"));
        System.out.println("GOOG=" + svc.price("GOOG"));
        System.out.println("fetches=" + feed.fetches() + " keys=" + cache.keys());
    }
}
`,
      },
      {
        path: 'src/quotes/PriceService.java',
        content: `package quotes;

import cache.LruTtlCache;

public final class PriceService {
    private final LruTtlCache<String, Double> cache;
    private final QuoteFeed feed;

    public PriceService(LruTtlCache<String, Double> cache, QuoteFeed feed) {
        this.cache = cache;
        this.feed = feed;
    }

    public Double price(String symbol) {
        if (cache.containsKey(symbol)) {
            return cache.get(symbol);
        }
        double px = feed.fetch(symbol);
        cache.put(symbol, px);
        return px;
    }
}
`,
      },
      {
        path: 'src/quotes/QuoteFeed.java',
        content: `package quotes;

import java.util.Map;

/** Stand-in for the vendor market-data API: slow and billed per call. */
public final class QuoteFeed {
    private static final Map<String, Double> LAST = Map.of("AAPL", 190.5, "MSFT", 410.25, "GOOG", 171.0);
    private int fetches;

    public double fetch(String symbol) {
        fetches++;
        return LAST.get(symbol);
    }

    public int fetches() {
        return fetches;
    }
}
`,
      },
      {
        path: 'src/cache/LruTtlCache.java',
        content: `package cache;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Bounded LRU cache: evicts the least recently USED key; entries expire ttlMillis after put. */
public final class LruTtlCache<K, V> {
    private static final class Entry<V> {
        final V value;
        final long expiresAt;

        Entry(V value, long expiresAt) {
            this.value = value;
            this.expiresAt = expiresAt;
        }
    }

    private final long ttlMillis;
    private final Clock clock;
    private final LinkedHashMap<K, Entry<V>> map;

    public LruTtlCache(int capacity, long ttlMillis, Clock clock) {
        this.ttlMillis = ttlMillis;
        this.clock = clock;
        this.map = new LinkedHashMap<K, Entry<V>>(16, 0.75f, false) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<K, Entry<V>> eldest) {
                return size() > capacity;
            }
        };
    }

    /** Returns null on a miss or if the entry has expired. */
    public V get(K key) {
        Entry<V> e = map.get(key);
        if (e == null) {
            return null;
        }
        if (clock.nowMillis() >= e.expiresAt) {
            map.remove(key);
            return null;
        }
        return e.value;
    }

    public void put(K key, V value) {
        map.put(key, new Entry<>(value, clock.nowMillis() + ttlMillis));
    }

    public boolean containsKey(K key) {
        return map.containsKey(key);
    }

    /** Keys from eldest (next to evict) to newest. */
    public List<K> keys() {
        return new ArrayList<>(map.keySet());
    }
}
`,
      },
      {
        path: 'src/cache/Clock.java',
        content: `package cache;

public interface Clock {
    long nowMillis();
}
`,
      },
      {
        path: 'src/cache/FakeClock.java',
        content: `package cache;

public final class FakeClock implements Clock {
    private long now;

    public long nowMillis() {
        return now;
    }

    public void advance(long ms) {
        now += ms;
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Run the reproduction',
        prompt: 'Capacity 2, TTL 1000 ms. What does `src/Main.java` print?',
        entry: 'src/Main.java',
        answer: `fetches=4 keys=[GOOG, AAPL]
GOOG=null
GOOG=171.0
fetches=5 keys=[AAPL, GOOG]`,
        options: [
          `fetches=4 keys=[GOOG, AAPL]
GOOG=null
GOOG=171.0
fetches=5 keys=[AAPL, GOOG]`,
          `fetches=3 keys=[GOOG, AAPL]
GOOG=null
GOOG=171.0
fetches=4 keys=[AAPL, GOOG]`,
          `fetches=4 keys=[GOOG, AAPL]
GOOG=171.0
GOOG=171.0
fetches=5 keys=[AAPL, GOOG]`,
          `fetches=3 keys=[GOOG, AAPL]
GOOG=171.0
GOOG=171.0
fetches=4 keys=[GOOG, AAPL]`,
        ],
        hints: [
          'Look at the third constructor argument of the `LinkedHashMap`. What order does `false` mean?',
          'After the clock advances by exactly the TTL, what does `containsKey` return for GOOG, and what does `get` return?',
        ],
        explanation: `**Eviction.** \`new LinkedHashMap<>(16, 0.75f, false)\` keeps **insertion** order, so \`get\` does not refresh recency and the cache is FIFO:

- AAPL miss (1), MSFT miss (2), AAPL hit (order unchanged: AAPL is still eldest)
- GOOG miss (3) evicts **AAPL**, the hottest key. Then AAPL miss (4) evicts MSFT.

A true LRU would have evicted MSFT and served the second AAPL from cache: 3 fetches.

**Expiry.** After \`advance(1000)\`, GOOG has \`now >= expiresAt\`. \`containsKey\` does not check expiry, so \`price\` takes the "hit" branch, and \`get\` notices the expiry, removes the entry and returns \`null\`. The service hands \`null\` to the caller. The next call is a clean miss: fetch 5, \`171.0\`.`,
        timeLimitSec: 540,
        focusFile: 'src/cache/LruTtlCache.java',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'MD-140: hot keys evicted',
        prompt: 'Click the line that makes the cache evict the hottest symbols and choose the root cause.',
        file: 'src/cache/LruTtlCache.java',
        lines: [27],
        options: [
          '`accessOrder = false` keeps insertion order, so `removeEldestEntry` evicts the oldest *inserted* key (FIFO), however often it is read. It must be `true` for LRU',
          '`size() > capacity` should be `size() >= capacity`',
          'The load factor 0.75 causes rehashing that reorders entries',
          '`removeEldestEntry` is never called because the map is wrapped in another class',
        ],
        correct: 0,
        hints: [
          'Check the `LinkedHashMap(int, float, boolean)` constructor javadoc: what is the boolean?',
        ],
        explanation: `\`LinkedHashMap(initialCapacity, loadFactor, accessOrder)\`: with \`accessOrder = true\`, every \`get\`/\`put\` moves the entry to the tail, and \`removeEldestEntry\` (called after each insertion) evicts the head, the least recently *used* entry. With \`false\` you get FIFO, which evicts hot keys on a fixed schedule: exactly the vendor-bill symptom.

\`size() > capacity\` is right: it runs after the insert, so the map briefly holds \`capacity + 1\` and drops back to \`capacity\`. \`>=\` would leave the cache one entry short.`,
        timeLimitSec: 300,
        focusFile: 'src/cache/LruTtlCache.java',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'MD-143: where the null comes from',
        prompt: 'The NPE is in the callers, but the null is born elsewhere. Click the line that lets `price()` return `null` and pick the root cause.',
        file: 'src/quotes/PriceService.java',
        lines: [15, 16],
        options: [
          'Check-then-act across two calls: `containsKey` ignores expiry, so an expired entry passes the check and `get` then returns `null` (treating the entry as expired) which is returned as the price',
          '`feed.fetch` returns `null` for unknown symbols',
          'Autoboxing `double px` to `Double` produces `null` when the price is 0',
          '`cache.put` is called before `feed.fetch` completes',
        ],
        correct: 0,
        hints: [
          'Do `containsKey` and `get` agree about what an expired entry is?',
          'Even if they agreed, with a real clock time can pass between the two calls.',
        ],
        explanation: `\`containsKey\` and \`get\` answer different questions ("is there an entry?" and "is there a *live* entry?"), and the service combines them as if they were one. Any time an entry has expired but has not yet been removed, \`price\` returns \`null\`.

Even if you taught \`containsKey\` about TTL, the pattern stays broken: with a real clock the entry can expire *between* the two calls (classic check-then-act), and under concurrency another thread can evict it. The robust shape is **one lookup**: \`Double px = cache.get(symbol); if (px != null) return px;\` then fetch and put. For a cache that may legitimately store \`null\`, return an \`Optional\` or a sentinel instead of overloading \`null\`.`,
        timeLimitSec: 360,
        focusFile: 'src/quotes/PriceService.java',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'Production-ready?',
        prompt: 'The PR fixes both bugs. Before merging, you ask the assistant whether the cache is ready for the multi-threaded risk engine, which shares one `PriceService` across a thread pool.',
        persona: 'helpful-senior',
        request: 'Fixed accessOrder=true and PriceService now does a single get(). Safe to share across our thread pool?',
        aiReply: `Not yet. A few things to know:

1. With \`accessOrder = true\`, **\`get\` is a structural modification**: it relinks the entry to the tail. Two threads calling \`get\` concurrently on a plain \`LinkedHashMap\` can corrupt the linked list, even with no \`put\` at all.
2. So you need mutual exclusion for reads too. The simplest correct option is to make \`get\`, \`put\` and \`keys\` \`synchronized\` on the cache (a \`ReadWriteLock\` read lock would **not** be enough for \`get\`).
3. \`PriceService.price\` will still let two threads that miss at the same time both call the vendor. If that cost matters, coalesce in-flight loads, for example with a per-key \`CompletableFuture\`.`,
        options: [
          'The reply is correct on all three points',
          'Point 1 is wrong: `get` on a `LinkedHashMap` never modifies the map, so concurrent reads are safe',
          'Point 2 is wrong: a `ReadWriteLock` read lock is enough for `get` because it only reads the value',
          'Point 3 is wrong: `synchronized` on the cache also prevents duplicate vendor calls',
        ],
        correct: 0,
        hints: [
          'In access-order mode, what does `LinkedHashMap.get` do to the entry it found?',
          'Locks on the cache are released between the service\'s `get` and its `put`.',
        ],
        explanation: `Sometimes the assistant is right, and the skill is confirming it rather than reflexively rejecting.

1. The \`LinkedHashMap\` javadoc: *"In access-ordered linked hash maps, merely querying the map with \`get\` is a structural modification."* Concurrent \`get\` calls race on the linked list.
2. Because \`get\` writes, a read lock (which admits many readers at once) does not protect it. You need an exclusive lock (\`synchronized\`, or a \`ReentrantLock\`), or a purpose-built concurrent cache such as Caffeine.
3. Synchronising each cache method does not make the service's *get, fetch, put* sequence atomic. Two threads can both miss and both pay for a vendor call (a cache stampede). Coalescing in-flight loads, as \`computeIfAbsent\`-style loaders do, fixes that.`,
        timeLimitSec: 420,
        focusFile: 'src/cache/LruTtlCache.java',
      },
    ],
  },
];

export default problems;
