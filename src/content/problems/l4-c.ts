import type { Problem } from '../types';

/* Level 4 "Debugger & Extender" problems (author slice c). */
const problems: Problem[] = [
  {
    id: "l4-c-py-inventory-hold-expiry",
    title: "The Last iPad, Sold Twice",
    level: 4,
    rating: 2050,
    lang: "python",
    domain: "inventory",
    companies: ["amazon", "apple", "uber"],
    tags: ["ttl", "lazy-expiry", "oversell", "idempotency", "cross-file"],
    summary: "Checkout holds expire lazily, but confirm() never asks whether the hold is still alive: on_hand goes negative.",
    context: `You're on call for **holdco**, the service that reserves stock while shoppers sit on the checkout page.

Incident **INC-4471**: the last iPad Air in a store was sold to two customers and \`on_hand\` reached **-1**. Nobody touched the database by hand, and the sweeper cron was healthy.

Read \`README.md\` for the contract, then reproduce the incident with \`main.py\`.`,
    persona: "confident-intern",
    files: [
      {
        path: "README.md",
        content: `# holdco: checkout inventory holds

When a shopper opens checkout we put a **hold** on the stock so nobody else can
buy the last unit while they type their card number. Holds expire.

## Contract

* A hold is **live** while \`now < expires_at\`. At \`expires_at\` it is dead.
* \`available(sku) = on_hand - sum(qty of LIVE holds)\`.
* \`reserve(sku, qty, ttl)\` creates a hold if \`available >= qty\`, else \`OutOfStock\`.
* \`confirm(hold_id)\` turns a **live** hold into a sale (decrements \`on_hand\`).
  * unknown id -> \`UnknownHold\`
  * expired hold -> \`HoldExpired\`; the hold is discarded and stock is untouched.
    The client must call \`reserve\` again.
* \`release(hold_id)\` is **idempotent** (clients retry on timeouts): it returns
  \`True\` if it released a live hold and \`False\` otherwise (unknown, already
  released, confirmed or expired). It never raises.
* \`sweep()\` is housekeeping run by a cron every 60 s. It deletes dead holds to
  free memory and must **never** change what \`available()\` returns.

## Layout

| file | role |
|------|------|
| \`inventory/clock.py\` | \`FakeClock\` (seconds) |
| \`inventory/errors.py\` | exception types |
| \`inventory/holds.py\` | \`Hold\`, \`HoldBook\` (in-memory hold table) |
| \`inventory/stock.py\` | \`StockLedger\` (on-hand counts + audit log) |
| \`inventory/service.py\` | \`ReservationService\`: the public API |
| \`main.py\` | replay of incident INC-4471 |
`,
        language: "markdown",
      },
      {
        path: "inventory/service.py",
        content: `import itertools

from inventory.errors import OutOfStock, UnknownHold
from inventory.holds import Hold


class ReservationService:
    def __init__(self, stock, holds, clock, default_ttl=600):
        self.stock = stock
        self.holds = holds
        self.clock = clock
        self.default_ttl = default_ttl
        self._ids = itertools.count(1)

    def available(self, sku):
        now = self.clock.now()
        return self.stock.on_hand(sku) - self.holds.held_qty(sku, now)

    def reserve(self, sku, qty, ttl=None):
        if qty <= 0:
            raise ValueError("qty must be positive")
        if self.available(sku) < qty:
            raise OutOfStock(sku)
        ttl = self.default_ttl if ttl is None else ttl
        hold = Hold(f"H{next(self._ids)}", sku, qty, self.clock.now() + ttl)
        self.holds.add(hold)
        return hold.hold_id

    def confirm(self, hold_id):
        hold = self.holds.remove(hold_id)
        if hold is None:
            raise UnknownHold(hold_id)
        self.stock.decrement(hold.sku, hold.qty, f"order:{hold_id}")
        return hold.qty

    def release(self, hold_id):
        if self.holds.remove(hold_id) is None:
            raise UnknownHold(hold_id)
        return True

    def sweep(self):
        now = self.clock.now()
        dead = self.holds.dead(now)
        for h in dead:
            self.holds.remove(h.hold_id)
        return [h.hold_id for h in dead]
`,
      },
      {
        path: "inventory/holds.py",
        content: `from dataclasses import dataclass


@dataclass
class Hold:
    hold_id: str
    sku: str
    qty: int
    expires_at: float

    def is_live(self, now):
        return now < self.expires_at


class HoldBook:
    """Outstanding holds. Dead holds are ignored lazily and purged by sweep()."""

    def __init__(self):
        self._holds = {}

    def add(self, hold):
        self._holds[hold.hold_id] = hold

    def get(self, hold_id):
        return self._holds.get(hold_id)

    def remove(self, hold_id):
        return self._holds.pop(hold_id, None)

    def held_qty(self, sku, now):
        return sum(h.qty for h in self._holds.values() if h.sku == sku and h.is_live(now))

    def dead(self, now):
        return [h for h in self._holds.values() if not h.is_live(now)]

    def __len__(self):
        return len(self._holds)
`,
      },
      {
        path: "inventory/stock.py",
        content: `class StockLedger:
    def __init__(self, on_hand):
        self._on_hand = dict(on_hand)
        self.log = []

    def on_hand(self, sku):
        return self._on_hand.get(sku, 0)

    def decrement(self, sku, qty, reason):
        self._on_hand[sku] = self.on_hand(sku) - qty
        self.log.append((sku, -qty, reason))
`,
      },
      {
        path: "inventory/errors.py",
        content: `class InventoryError(Exception):
    pass


class OutOfStock(InventoryError):
    pass


class UnknownHold(InventoryError):
    pass


class HoldExpired(InventoryError):
    pass
`,
      },
      {
        path: "inventory/clock.py",
        content: `class FakeClock:
    """Deterministic clock in seconds. Production uses time.monotonic()."""

    def __init__(self, t=0.0):
        self.t = t

    def now(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds
`,
      },
      {
        path: "main.py",
        content: `from inventory.clock import FakeClock
from inventory.holds import HoldBook
from inventory.service import ReservationService
from inventory.stock import StockLedger

# INC-4471: the last iPad Air was sold twice.
clock = FakeClock(0)
svc = ReservationService(StockLedger({"ipad-air": 1}), HoldBook(), clock, default_ttl=300)

alice = svc.reserve("ipad-air", 1)
print("after alice:", svc.available("ipad-air"))
clock.advance(300)  # Alice leaves the checkout tab open
print("at 300s:", svc.available("ipad-air"))
bob = svc.reserve("ipad-air", 1)
print("bob holds:", bob)
print("alice confirms:", svc.confirm(alice))
print("bob confirms:", svc.confirm(bob))
print("on hand:", svc.stock.on_hand("ipad-air"))
print("swept:", svc.sweep())
`,
      },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Replay INC-4471",
        prompt: "Run `main.py` in your head. The hold TTL is 300 s and the sweeper has **not** run yet. What does it print?",
        entry: "main.py",
        focusFile: "main.py",
        options: [
          `after alice: 0
at 300s: 1
bob holds: H2
alice confirms: 1
bob confirms: 1
on hand: -1
swept: []`,
          `after alice: 0
at 300s: 0
bob holds: H2
alice confirms: 1
bob confirms: 1
on hand: -1
swept: []`,
          `after alice: 0
at 300s: 1
bob holds: H2
alice confirms: 1
bob confirms: 1
on hand: -1
swept: ['H1']`,
          `after alice: 0
at 300s: 0`,
        ],
        answer: `after alice: 0
at 300s: 1
bob holds: H2
alice confirms: 1
bob confirms: 1
on hand: -1
swept: []`,
        hints: [
          "`Hold.is_live` is `now < expires_at`. At exactly t = 300 is Alice's hold live?",
          "`available()` ignores dead holds, but does `confirm()` look at `is_live` at all?",
          "`confirm` removes the hold from the book. What is left for `sweep()` to find?",
        ],
        explanation: `At t = 300 Alice's hold is dead (\`300 < 300\` is false), so \`held_qty\` ignores it and \`available\` reports **1**. Bob legitimately reserves that unit (H2).

Then \`confirm(alice)\` only checks that the id is still in the \`HoldBook\`. It is, because expiry is **lazy**: dead holds stay in the dict until the sweeper deletes them. So Alice's dead hold is sold, Bob's live hold is sold too, and \`on_hand\` becomes **-1**. Both holds were removed by \`confirm\`, so \`sweep()\` finds nothing.

Lazy expiry is a fine design, but only if **every** reader applies the same liveness check. \`available\` does; \`confirm\` does not.`,
        timeLimitSec: 300,
      },
      {
        id: "s2",
        kind: "trace",
        title: "Trace the double sale",
        prompt: "Order the events, as they execute, that take `on_hand` from 1 to -1 in `main.py`.",
        items: [
          "reserve(alice) adds H1 with expires_at = 300",
          "clock.advance(300) makes H1 dead, but it stays in HoldBook._holds",
          "available() -> held_qty() skips H1 because is_live(300) is False",
          "reserve(bob) sees available == 1 and adds H2",
          "confirm(H1) finds H1 in the book and never checks is_live",
          "StockLedger.decrement: on_hand 1 -> 0",
          "confirm(H2) decrements again: on_hand 0 -> -1",
          "sweep() returns [] because confirm already removed both holds",
        ],
        hints: [
          "Two different readers look at the same dead hold. Which one applies the expiry rule?",
          "The sweeper is a red herring: it runs last and finds nothing.",
        ],
        explanation: "The dead hold H1 is invisible to **availability** (via `held_qty`) but still visible to **confirm** (via `HoldBook.remove`). That inconsistency lets the same unit be promised twice. Running the sweeper more often only shrinks the window; it can never close it, because a confirm can always arrive between expiry and the next sweep.",
        timeLimitSec: 300,
        focusFile: "inventory/service.py",
      },
      {
        id: "s3",
        kind: "find-bug",
        title: "Root cause",
        prompt: "Click the line where the oversell actually happens, then choose the root cause.",
        file: "inventory/service.py",
        lines: [33],
        options: [
          "confirm sells a hold without checking that it is still live, although available() already gave its units away",
          "`is_live` should use `<=` so a hold is still live at exactly `expires_at`",
          "The sweeper interval (60 s) is too long; it should run every second",
          "`StockLedger.decrement` should clamp on_hand at 0",
        ],
        correct: 0,
        hints: [
          "Changing the boundary to `<=` only moves the race by one tick.",
          "Clamping at 0 hides the oversell instead of preventing it: two customers would still be charged.",
        ],
        explanation: "Line 33 decrements stock for a hold that may already be dead. The contract says a dead hold's units are available again the moment it expires, so `confirm` must re-check `hold.is_live(now)` and raise `HoldExpired` otherwise. The boundary, the sweeper interval and clamping all leave the race in place (clamping is worse: the ledger stops showing that you sold something you didn't have).",
        timeLimitSec: 240,
        focusFile: "inventory/service.py",
      },
      {
        id: "s4",
        kind: "code",
        task: "fix",
        title: "Make confirm and release honour expiry",
        prompt: `Fix \`inventory/service.py\` so it follows the README contract:

* \`confirm\` of a **dead** hold raises \`HoldExpired\`, discards the hold and leaves stock untouched (a second confirm then raises \`UnknownHold\`).
* \`release\` is **idempotent**: \`True\` only if it released a live hold, \`False\` for unknown, already released, confirmed or dead holds. It never raises.
* \`sweep()\` must never change what \`available()\` returns.

Visible failure from CI:

\`\`\`
✗ test_release_is_idempotent
  UnknownHold('H1')
\`\`\``,
        editable: ["inventory/service.py"],
        tests: [
          {
            path: "tests/test_holds_hidden.py",
            content: `from inventory.clock import FakeClock
from inventory.errors import HoldExpired, OutOfStock, UnknownHold
from inventory.holds import HoldBook
from inventory.service import ReservationService
from inventory.stock import StockLedger


def make(on_hand=1, ttl=300):
    clock = FakeClock(0)
    svc = ReservationService(StockLedger({"sku": on_hand}), HoldBook(), clock, default_ttl=ttl)
    return svc, clock


def raises(exc, fn, *args):
    try:
        fn(*args)
    except exc:
        return True
    except Exception as e:  # wrong type
        raise AssertionError(f"expected {exc.__name__}, got {type(e).__name__}")
    return False


def test_confirm_live_hold_sells():
    svc, clock = make(on_hand=3)
    h = svc.reserve("sku", 2)
    clock.advance(299)
    assert svc.confirm(h) == 2
    assert svc.stock.on_hand("sku") == 1
    assert svc.available("sku") == 1


def test_confirm_expired_hold_raises_and_never_oversells():
    svc, clock = make(on_hand=1)
    alice = svc.reserve("sku", 1)
    clock.advance(300)
    bob = svc.reserve("sku", 1)
    assert raises(HoldExpired, svc.confirm, alice), "confirming a dead hold must raise HoldExpired"
    assert svc.stock.on_hand("sku") == 1
    assert svc.confirm(bob) == 1
    assert svc.stock.on_hand("sku") == 0


def test_expired_hold_is_discarded_after_failed_confirm():
    svc, clock = make()
    h = svc.reserve("sku", 1)
    clock.advance(1000)
    assert raises(HoldExpired, svc.confirm, h)
    assert raises(UnknownHold, svc.confirm, h)
    assert len(svc.holds) == 0


def test_expiry_boundary_is_exclusive():
    svc, clock = make()
    h = svc.reserve("sku", 1)
    clock.advance(300)
    assert svc.available("sku") == 1
    assert raises(HoldExpired, svc.confirm, h)


def test_unknown_confirm_raises_unknown_hold():
    svc, _ = make()
    assert raises(UnknownHold, svc.confirm, "H404")


def test_release_is_idempotent():
    svc, clock = make(on_hand=2)
    h = svc.reserve("sku", 1)
    assert svc.release(h) is True
    assert svc.release(h) is False
    assert svc.release("H404") is False
    assert svc.available("sku") == 2


def test_release_of_dead_hold_returns_false_before_and_after_sweep():
    svc, clock = make()
    a = svc.reserve("sku", 1)
    clock.advance(301)
    assert svc.release(a) is False
    a2 = svc.reserve("sku", 1)
    clock.advance(301)
    assert svc.sweep() == [a2]
    assert svc.release(a2) is False


def test_release_after_confirm_returns_false():
    svc, _ = make()
    h = svc.reserve("sku", 1)
    svc.confirm(h)
    assert svc.release(h) is False
    assert svc.stock.on_hand("sku") == 0


def test_sweep_never_changes_availability():
    svc, clock = make(on_hand=5)
    svc.reserve("sku", 2, ttl=10)
    svc.reserve("sku", 1, ttl=100)
    clock.advance(50)
    before = svc.available("sku")
    svc.sweep()
    assert svc.available("sku") == before == 4


def test_out_of_stock_still_enforced():
    svc, _ = make(on_hand=1)
    svc.reserve("sku", 1)
    assert raises(OutOfStock, svc.reserve, "sku", 1)
`,
          },
        ],
        solution: {
          "inventory/service.py": `import itertools

from inventory.errors import HoldExpired, OutOfStock, UnknownHold
from inventory.holds import Hold


class ReservationService:
    def __init__(self, stock, holds, clock, default_ttl=600):
        self.stock = stock
        self.holds = holds
        self.clock = clock
        self.default_ttl = default_ttl
        self._ids = itertools.count(1)

    def available(self, sku):
        now = self.clock.now()
        return self.stock.on_hand(sku) - self.holds.held_qty(sku, now)

    def reserve(self, sku, qty, ttl=None):
        if qty <= 0:
            raise ValueError("qty must be positive")
        if self.available(sku) < qty:
            raise OutOfStock(sku)
        ttl = self.default_ttl if ttl is None else ttl
        hold = Hold(f"H{next(self._ids)}", sku, qty, self.clock.now() + ttl)
        self.holds.add(hold)
        return hold.hold_id

    def confirm(self, hold_id):
        hold = self.holds.remove(hold_id)
        if hold is None:
            raise UnknownHold(hold_id)
        # The hold may be dead but not yet swept. Its units already count as
        # available again (held_qty ignores dead holds) and may be held by
        # someone else, so selling them here would oversell.
        if not hold.is_live(self.clock.now()):
            raise HoldExpired(hold_id)
        self.stock.decrement(hold.sku, hold.qty, f"order:{hold_id}")
        return hold.qty

    def release(self, hold_id):
        """Idempotent: True only if a LIVE hold was released."""
        hold = self.holds.remove(hold_id)
        return hold is not None and hold.is_live(self.clock.now())

    def sweep(self):
        now = self.clock.now()
        dead = self.holds.dead(now)
        for h in dead:
            self.holds.remove(h.hold_id)
        return [h.hold_id for h in dead]
`,
        },
        hints: [
          "`Hold.is_live(now)` already exists: use the same rule `available()` uses.",
          "Remove the hold from the book first, then decide: dead -> `raise HoldExpired`, live -> decrement.",
          "For `release`: `hold = self.holds.remove(id)`; return `hold is not None and hold.is_live(now)`.",
        ],
        explanation: `Two changes in \`service.py\`:

1. **confirm** pops the hold, and if \`not hold.is_live(self.clock.now())\` raises \`HoldExpired\`. Popping first means the dead hold is discarded either way, so a retry gets \`UnknownHold\` and the client knows to reserve again.
2. **release** pops and returns \`hold is not None and hold.is_live(now)\`. Retried releases (network timeouts) no longer crash, and releasing a dead hold reports \`False\` because there was nothing left to release.

The general lesson for lazy expiry: put the liveness rule in **one** place (\`Hold.is_live\`) and make every read path (availability, confirm, release, extend...) go through it. The sweeper is then pure garbage collection and its schedule can't affect correctness.`,
        timeLimitSec: 900,
        focusFile: "inventory/service.py",
      },
    ],
  },
  {
    id: "l4-c-py-csv-schema-migrations",
    title: "The Feed That Lost Its Money",
    level: 4,
    rating: 2250,
    lang: "python",
    domain: "parser",
    companies: ["blackrock", "stripe", "jpmorgan"],
    tags: ["schema-evolution", "off-by-one", "float-money", "quadratic", "optimise"],
    summary: "Old-schema CSV feeds silently ingest as zero dollars, and the nightly backfill never finishes.",
    context: `You've joined the settlements team at an asset manager. Custodians upload CSV transaction feeds in three schema versions, and **settle-ingest** upgrades every row to the latest version.

Two reports landed on the same morning:

* Treasury: *"Custodian A's USD total is **0.00** and there is a region called **??**."*
* Ops: *"The 60k-row v1 backfill has been running for 40 minutes."*

No exception was raised anywhere. Start with \`README.md\`.`,
    persona: "tunnel-vision",
    files: [
      {
        path: "README.md",
        content: `# settle-ingest: custodian transaction feeds

Custodians upload CSV feeds. The feed format has changed twice; old custodians
still send old versions, so every file declares its schema on line 1.

\`\`\`
#schema=2
txn_id,account,amount_cents,currency
t4,acc-1,500,USD
\`\`\`

## Schema history

| version | columns | notes |
|---------|---------|-------|
| 1 | \`txn_id,account,amount,currency\` | \`amount\` is a decimal string in major units with 0-2 decimals, may be negative (refunds): \`12.1\`, \`-0.29\`, \`5\` |
| 2 | \`txn_id,account,amount_cents,currency\` | integer cents |
| 3 | \`txn_id,account,amount_cents,currency,region\` | \`region\` added; rows from older feeds are \`US\` |

Every row is upgraded to the **latest** schema before it reaches the ledger.
\`MIGRATIONS[v]\` upgrades a row **from** version \`v\` **to** \`v + 1\`.

Within one file, a repeated \`txn_id\` is a custodian retry: keep the **first**
row and count the rest as duplicates.

## Layout

| file | role |
|------|------|
| \`ingest/schema.py\` | \`LATEST\`, \`COLUMNS\` per version |
| \`ingest/reader.py\` | parse a feed into \`(version, rows)\` |
| \`ingest/migrations.py\` | one function per version step |
| \`ingest/pipeline.py\` | \`ingest(text) -> (records, duplicates)\` |
| \`ingest/report.py\` | totals by \`(region, currency)\` |
| \`main.py\` | replays this morning's three feeds |
`,
        language: "markdown",
      },
      {
        path: "ingest/pipeline.py",
        content: `from ingest.migrations import MIGRATIONS
from ingest.reader import read
from ingest.schema import LATEST


def upgrade(row, version):
    """Bring a row written with schema \`version\` up to LATEST."""
    for v in range(version + 1, LATEST):
        row = MIGRATIONS[v](row)
    return row


def ingest(text):
    """Returns (records, duplicates). Records are in LATEST schema, file order."""
    version, rows = read(text)
    records = []
    duplicates = 0
    for row in rows:
        rec = upgrade(row, version)
        if rec["txn_id"] in [r["txn_id"] for r in records]:
            duplicates += 1
            continue
        # INC-2210: some rows arrived without amount_cents; default instead of crashing.
        rec["amount_cents"] = int(rec.get("amount_cents", 0))
        records.append(rec)
    return records, duplicates
`,
      },
      {
        path: "ingest/migrations.py",
        content: `def v1_to_v2(row):
    """amount (decimal string, major units) -> amount_cents (int)."""
    out = dict(row)
    out["amount_cents"] = int(float(out.pop("amount")) * 100)
    return out


def v2_to_v3(row):
    """region did not exist before v3; all older custodians are US-based."""
    out = dict(row)
    out.setdefault("region", "US")
    return out


# MIGRATIONS[v] upgrades a row FROM version v TO version v + 1.
MIGRATIONS = {
    1: v1_to_v2,
    2: v2_to_v3,
}
`,
      },
      {
        path: "ingest/reader.py",
        content: `from ingest.schema import COLUMNS


def read(text):
    """Parse a feed. Line 1 is '#schema=N', line 2 the header, then data rows."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines or not lines[0].startswith("#schema="):
        raise ValueError("missing #schema line")
    version = int(lines[0].split("=", 1)[1])
    if version not in COLUMNS:
        raise ValueError(f"unknown schema v{version}")
    header = lines[1].split(",")
    if header != COLUMNS[version]:
        raise ValueError(f"header does not match schema v{version}")
    return version, [dict(zip(header, line.split(","))) for line in lines[2:]]
`,
      },
      {
        path: "ingest/schema.py",
        content: `LATEST = 3

# Columns each schema version writes, in file order.
COLUMNS = {
    1: ["txn_id", "account", "amount", "currency"],
    2: ["txn_id", "account", "amount_cents", "currency"],
    3: ["txn_id", "account", "amount_cents", "currency", "region"],
}
`,
      },
      {
        path: "ingest/report.py",
        content: `def totals_by_region(records):
    out = {}
    for r in records:
        key = (r.get("region", "??"), r["currency"])
        out[key] = out.get(key, 0) + r["amount_cents"]
    return dict(sorted(out.items()))


def fmt_cents(c):
    sign = "-" if c < 0 else ""
    c = abs(c)
    return f"{sign}{c // 100}.{c % 100:02d}"
`,
      },
      {
        path: "main.py",
        content: `from ingest.pipeline import ingest
from ingest.report import fmt_cents, totals_by_region

records = []
for name in ["custodian_a_v1.csv", "custodian_b_v2.csv", "custodian_c_v3.csv"]:
    with open(f"feeds/{name}") as f:
        recs, dupes = ingest(f.read())
    records.extend(recs)
    print(f"{name}: {len(recs)} rows, {dupes} duplicates")

for (region, ccy), cents in totals_by_region(records).items():
    print(region, ccy, fmt_cents(cents))
`,
      },
      {
        path: "feeds/custodian_a_v1.csv",
        content: `#schema=1
txn_id,account,amount,currency
t1,acc-9,12.10,USD
t2,acc-4,0.29,USD
t3,acc-9,100,EUR
`,
        language: "text",
      },
      {
        path: "feeds/custodian_b_v2.csv",
        content: `#schema=2
txn_id,account,amount_cents,currency
t4,acc-1,500,USD
t4,acc-1,500,USD
`,
        language: "text",
      },
      {
        path: "feeds/custodian_c_v3.csv",
        content: `#schema=3
txn_id,account,amount_cents,currency,region
t5,acc-2,250,GBP,EU
`,
        language: "text",
      },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Reproduce treasury's report",
        prompt: "What does `main.py` print? Note how `range(version + 1, LATEST)` behaves for each of the three schema versions.",
        entry: "main.py",
        focusFile: "ingest/pipeline.py",
        options: [
          `custodian_a_v1.csv: 3 rows, 0 duplicates
custodian_b_v2.csv: 1 rows, 1 duplicates
custodian_c_v3.csv: 1 rows, 0 duplicates
?? USD 5.00
EU GBP 2.50
US EUR 0.00
US USD 0.00`,
          `custodian_a_v1.csv: 3 rows, 0 duplicates
custodian_b_v2.csv: 1 rows, 1 duplicates
custodian_c_v3.csv: 1 rows, 0 duplicates
EU GBP 2.50
US EUR 100.00
US USD 17.39`,
          `custodian_a_v1.csv: 3 rows, 0 duplicates
custodian_b_v2.csv: 1 rows, 1 duplicates
custodian_c_v3.csv: 1 rows, 0 duplicates
EU GBP 2.50
US EUR 100.00
US USD 17.37`,
          `custodian_a_v1.csv: 3 rows, 0 duplicates
custodian_b_v2.csv: 2 rows, 0 duplicates
custodian_c_v3.csv: 1 rows, 0 duplicates
?? USD 10.00
EU GBP 2.50
US EUR 0.00
US USD 0.00`,
        ],
        answer: `custodian_a_v1.csv: 3 rows, 0 duplicates
custodian_b_v2.csv: 1 rows, 1 duplicates
custodian_c_v3.csv: 1 rows, 0 duplicates
?? USD 5.00
EU GBP 2.50
US EUR 0.00
US USD 0.00`,
        hints: [
          "For a v1 file the loop is `range(2, 3)`: which single migration runs, and on what kind of row?",
          "For a v2 file the loop is `range(3, 3)`. Does the row ever get a `region`?",
          "`rec.get('amount_cents', 0)` and `r.get('region', '??')` turn missing fields into data instead of errors. `'?'` sorts before letters.",
        ],
        explanation: `\`MIGRATIONS[v]\` goes **from** v, but the loop starts at \`version + 1\`:

* **v1** runs only \`MIGRATIONS[2]\` (v2 -> v3) on a v1 row: it gains \`region='US'\`, but \`amount\` is never converted, so \`amount_cents\` is missing and the "INC-2210" default turns it into **0**.
* **v2** runs nothing: no \`region\`, and the report's \`.get('region', '??')\` invents a \`??\` bucket.
* **v3** runs nothing, which happens to be correct.

The duplicate \`t4\` is dropped correctly. Every symptom is silent because two defensive defaults (\`get(..., 0)\` and \`get(..., '??')\`) converted a schema error into plausible-looking data.`,
        timeLimitSec: 360,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Where rows skip a migration",
        prompt: "Click the line responsible for v1 rows never getting `amount_cents` and v2 rows never getting `region`.",
        file: "ingest/pipeline.py",
        lines: [8],
        options: [
          "The loop starts one version too late: MIGRATIONS is keyed by SOURCE version, so it must be range(version, LATEST)",
          "The loop stops one version too early: it must be range(version + 1, LATEST + 1)",
          "MIGRATIONS should be keyed by target version; the dict is wrong, not the loop",
          "reader.read returns the wrong version for v1 files",
        ],
        correct: 0,
        hints: [
          "Read the comment above `MIGRATIONS` in `migrations.py`.",
          "Try option 2 on a v1 file: which keys would it look up, and does key 3 exist?",
        ],
        explanation: "With source-keyed migrations the steps for version `v` are `MIGRATIONS[v], MIGRATIONS[v+1], ..., MIGRATIONS[LATEST-1]`, i.e. `range(version, LATEST)`. Option 2 would look up `MIGRATIONS[3]` and raise `KeyError` for v1 and v2 files. Re-keying the dict (option 3) would also work, but only if the loop changed too; the comment documents the dict, so the loop is the bug. A good guard: assert after upgrading that `set(rec) == set(COLUMNS[LATEST])`. That would have failed loudly on day one.",
        timeLimitSec: 240,
        focusFile: "ingest/pipeline.py",
      },
      {
        id: "s3",
        kind: "mcq",
        title: "Two cents missing",
        prompt: `After fixing the loop, treasury reruns \`main.py\` and gets \`US USD 17.37\`, but the feeds add up to **17.39** (12.10 + 0.29 + 5.00). The culprit is \`int(float(amount) * 100)\` in \`migrations.py\`.

Which replacements give the exact cents for **every** valid v1 amount (0-2 decimals, may be negative: \`12.10\`, \`12.1\`, \`5\`, \`-0.29\`)? Select all that apply.`,
        options: [
          "int(Decimal(amount) * 100)",
          "round(float(amount) * 100)",
          "int(float(amount) * 100 + 0.5)",
          "int(amount.replace('.', ''))",
          "math.floor(float(amount) * 100)",
        ],
        correct: [0, 1],
        hints: [
          "`12.10` has no exact binary representation: `float(\"12.10\") * 100` is `1209.9999999999998`. `int()` truncates toward zero.",
          "Try `-0.29` with the `+ 0.5` trick, and `12.1` with the string trick.",
        ],
        explanation: `* **Decimal** parses the decimal string exactly, so \`Decimal("12.10") * 100 == 1210\`. This is the right tool for money.
* **round()** works too: the float error for 2-decimal amounts of realistic size is far below 0.5 cents, and \`round\` goes to the nearest integer in both directions.
* **+ 0.5 then int()** fails for negatives: \`-28.999... + 0.5 = -28.499...\`, truncated to **-28**.
* **Removing the dot** fails for \`12.1\` (121) and \`5\` (5).
* **floor** has the same problem as \`int\` for positives (1209).

Rule of thumb: never round-trip money through binary floats. Parse it with \`Decimal\` (or as integer minor units) at the boundary.`,
        timeLimitSec: 300,
        focusFile: "ingest/migrations.py",
      },
      {
        id: "s4",
        kind: "code",
        task: "optimise",
        title: "Correct and fast backfill",
        prompt: `Make \`ingest()\` correct **and** fast enough for the nightly backfill:

* every row is upgraded through all migrations to the latest schema,
* v1 amounts become **exact** integer cents (including \`12.1\`, \`5\`, \`-0.29\`),
* duplicates within a file keep the first row,
* a 66 000-row v1 file (60 000 unique ids + 6 000 retries) ingests well within the time limit.

You may edit \`ingest/pipeline.py\` and \`ingest/migrations.py\`.`,
        editable: ["ingest/pipeline.py", "ingest/migrations.py"],
        tests: [
          {
            path: "tests/test_ingest_hidden.py",
            content: `import time

from ingest.pipeline import ingest
from ingest.report import totals_by_region

V1 = "#schema=1\\ntxn_id,account,amount,currency\\n"
V2 = "#schema=2\\ntxn_id,account,amount_cents,currency\\n"
V3 = "#schema=3\\ntxn_id,account,amount_cents,currency,region\\n"


def test_v1_rows_are_upgraded_to_latest():
    recs, d = ingest(V1 + "t1,acc-9,12.10,USD\\n")
    assert d == 0
    assert recs == [{"txn_id": "t1", "account": "acc-9", "amount_cents": 1210, "currency": "USD", "region": "US"}], recs


def test_v1_amounts_are_exact_cents():
    text = V1 + "a,x,12.10,USD\\nb,x,0.29,USD\\nc,x,-0.29,USD\\nd,x,12.1,USD\\ne,x,5,USD\\nf,x,1.15,USD\\ng,x,4.35,USD\\n"
    recs, _ = ingest(text)
    assert [r["amount_cents"] for r in recs] == [1210, 29, -29, 1210, 500, 115, 435], [r["amount_cents"] for r in recs]


def test_v2_rows_get_default_region():
    recs, _ = ingest(V2 + "t4,acc-1,500,USD\\n")
    assert recs[0]["region"] == "US"
    assert recs[0]["amount_cents"] == 500


def test_v3_rows_pass_through():
    recs, _ = ingest(V3 + "t5,acc-2,250,GBP,EU\\n")
    assert recs == [{"txn_id": "t5", "account": "acc-2", "amount_cents": 250, "currency": "GBP", "region": "EU"}]


def test_duplicates_keep_first_row():
    recs, d = ingest(V2 + "t1,a,100,USD\\nt2,a,7,USD\\nt1,a,999,USD\\n")
    assert d == 1
    assert [(r["txn_id"], r["amount_cents"]) for r in recs] == [("t1", 100), ("t2", 7)]


def test_totals_across_versions():
    recs = ingest(V1 + "t1,a,12.10,USD\\nt2,a,0.29,USD\\n")[0] + ingest(V2 + "t4,a,500,USD\\n")[0]
    assert totals_by_region(recs) == {("US", "USD"): 1739}


def test_backfill_60k_rows_scales():
    lines = [f"t{i},acc-{i % 97},{i % 1000}.{i % 100:02d},USD" for i in range(60_000)]
    lines += [f"t{i},acc-0,1.00,USD" for i in range(0, 60_000, 10)]  # custodian retries
    t0 = time.perf_counter()
    recs, d = ingest(V1 + "\\n".join(lines) + "\\n")
    elapsed = time.perf_counter() - t0
    assert len(recs) == 60_000 and d == 6_000
    assert sum(r["amount_cents"] for r in recs) == sum((i % 1000) * 100 + i % 100 for i in range(60_000))
    assert elapsed < 3.0, f"ingest took {elapsed:.2f}s"
`,
          },
        ],
        solution: {
          "ingest/pipeline.py": `from ingest.migrations import MIGRATIONS
from ingest.reader import read
from ingest.schema import LATEST


def upgrade(row, version):
    """Bring a row written with schema \`version\` up to LATEST."""
    # MIGRATIONS[v] goes FROM v, so start at \`version\` itself: v1 runs 1 and 2,
    # v2 runs 2, v3 runs nothing.
    for v in range(version, LATEST):
        row = MIGRATIONS[v](row)
    return row


def ingest(text):
    """Returns (records, duplicates). Records are in LATEST schema, file order."""
    version, rows = read(text)
    records = []
    seen = set()  # O(1) membership instead of rebuilding a list per row
    duplicates = 0
    for row in rows:
        rec = upgrade(row, version)
        if rec["txn_id"] in seen:
            duplicates += 1
            continue
        seen.add(rec["txn_id"])
        # No silent default: after a correct upgrade every row has amount_cents.
        rec["amount_cents"] = int(rec["amount_cents"])
        records.append(rec)
    return records, duplicates
`,
          "ingest/migrations.py": `from decimal import Decimal


def v1_to_v2(row):
    """amount (decimal string, major units) -> amount_cents (int)."""
    out = dict(row)
    # Decimal parses "12.10" exactly; float("12.10") * 100 is 1209.999... and
    # int() truncates it to 1209.
    out["amount_cents"] = int(Decimal(out.pop("amount")) * 100)
    return out


def v2_to_v3(row):
    """region did not exist before v3; all older custodians are US-based."""
    out = dict(row)
    out.setdefault("region", "US")
    return out


# MIGRATIONS[v] upgrades a row FROM version v TO version v + 1.
MIGRATIONS = {
    1: v1_to_v2,
    2: v2_to_v3,
}
`,
        },
        timeoutMs: 6000,
        hints: [
          "Correctness first: the loop bound and the float conversion (stages 2 and 3).",
          "`rec[\"txn_id\"] in [r[\"txn_id\"] for r in records]` builds a brand-new list for every row. How many element copies is that for 60 000 rows?",
          "Keep a `seen` set next to `records`. Membership becomes O(1) and the order of `records` is unchanged.",
        ],
        explanation: `Three fixes:

1. \`range(version, LATEST)\` so every row runs every migration it needs.
2. \`int(Decimal(amount) * 100)\` for exact cents.
3. Replace the per-row list comprehension with a \`seen\` set. The original builds a list of all earlier ids for every row: about n²/2 = **1.8 billion** element copies for 60 000 rows, which is why the backfill never finished. A set makes ingest O(n).

Also drop the \`rec.get("amount_cents", 0)\` default: after a correct upgrade the field always exists, and if it doesn't you want a crash, not a zero-dollar transaction in the ledger.`,
        timeLimitSec: 1200,
        focusFile: "ingest/pipeline.py",
      },
    ],
  },
  {
    id: "l4-c-ts-token-bucket-starvation",
    title: "The Bucket That Never Refills",
    level: 4,
    rating: 2150,
    lang: "typescript",
    domain: "rate-limiter",
    companies: ["stripe", "google", "uber"],
    tags: ["token-bucket", "rounding", "polling-frequency", "starvation", "cross-file"],
    summary: "The SDK sends its first burst and then nothing, but only when the event loop ticks fast.",
    context: `You maintain **throttle-kit**, the client-side limiter inside the Payments SDK. It queues requests and only sends when a per-key token bucket allows it.

Ticket **SDK-982**: *"On the free plan (5 req/s) we send two requests and then the queue is stuck forever. It started when we moved the event loop from 1 s to 100 ms ticks."* Another customer on a 300 ms tick reports *"it works, just slower than 5/s"*.

Read \`README.md\` for the bucket contract.`,
    persona: "confident-intern",
    files: [
      {
        path: "README.md",
        content: `# throttle-kit: client-side rate limiting for the Payments API

Our SDK must never exceed the per-key rate the API grants, or the key gets
\`429\`s and, after repeated violations, a temporary ban. So the SDK queues
requests locally and only sends when a **token bucket** says so.

## Token bucket contract

* A bucket starts **full** (\`capacity\` tokens).
* Tokens accrue **continuously** at \`refillPerSec\`, capped at \`capacity\`.
  Accrual must not depend on how often anyone looks at the bucket: polling every
  1 ms or every 10 s yields the same long-run rate.
* A request of \`cost\` is sent only if \`tokens >= cost\`; then \`tokens -= cost\`.
* \`waitTimeMs(cost)\` = the smallest whole number of ms after which \`cost\`
  tokens will be available (0 if they are available now).

## Dispatch

\`RateLimitedClient.pump()\` is called by the event loop on every tick. It walks
the queue in FIFO order. Once a key's head request is blocked, later requests
for **that key** wait too (no reordering within a key); other keys continue.

| file | role |
|------|------|
| \`src/clock.ts\` | \`Clock\`, \`FakeClock\` (ms) |
| \`src/plans.ts\` | bucket config per plan |
| \`src/bucket.ts\` | \`TokenBucket\` |
| \`src/transport.ts\` | \`RecordingTransport\` (stands in for HTTPS) |
| \`src/client.ts\` | \`RateLimitedClient\`: queue + per-key buckets |
| \`src/main.ts\` | reproduction from ticket SDK-982 |
`,
        language: "markdown",
      },
      {
        path: "src/bucket.ts",
        content: `import { Clock } from './clock';
import { BucketConfig } from './plans';

export class TokenBucket {
  private tokens: number;
  private lastRefill: number;

  constructor(private cfg: BucketConfig, private clock: Clock) {
    this.tokens = cfg.capacity;
    this.lastRefill = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const elapsed = now - this.lastRefill;
    const earned = Math.floor((elapsed * this.cfg.refillPerSec) / 1000);
    this.tokens = Math.min(this.cfg.capacity, this.tokens + earned);
    this.lastRefill = now;
  }

  tryTake(cost = 1): boolean {
    this.refill();
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  /** ms until \`cost\` tokens are available (0 if available now). */
  waitTimeMs(cost = 1): number {
    this.refill();
    if (this.tokens >= cost) return 0;
    return Math.ceil(((cost - this.tokens) * 1000) / this.cfg.refillPerSec);
  }

  available(): number {
    this.refill();
    return this.tokens;
  }
}
`,
      },
      {
        path: "src/client.ts",
        content: `import { TokenBucket } from './bucket';
import { Clock } from './clock';
import { PLANS } from './plans';
import { ApiRequest, Transport } from './transport';

export class RateLimitedClient {
  private buckets = new Map<string, TokenBucket>();
  private queue: ApiRequest[] = [];

  constructor(
    private planOf: Record<string, string>,
    private clock: Clock,
    private transport: Transport,
  ) {}

  private bucketFor(apiKey: string): TokenBucket {
    let b = this.buckets.get(apiKey);
    if (!b) {
      b = new TokenBucket(PLANS[this.planOf[apiKey] ?? 'free'], this.clock);
      this.buckets.set(apiKey, b);
    }
    return b;
  }

  submit(req: ApiRequest): void {
    this.queue.push(req);
  }

  /** Send everything the buckets allow right now. Returns ids sent, in order. */
  pump(): string[] {
    const sent: string[] = [];
    const blocked = new Set<string>();
    const rest: ApiRequest[] = [];
    for (const req of this.queue) {
      if (!blocked.has(req.apiKey) && this.bucketFor(req.apiKey).tryTake(req.cost)) {
        this.transport.send(req);
        sent.push(req.id);
      } else {
        blocked.add(req.apiKey);
        rest.push(req);
      }
    }
    this.queue = rest;
    return sent;
  }

  /** ms until the earliest blocked key could send its head request (Infinity if idle). */
  nextWakeMs(): number {
    let best = Infinity;
    const heads = new Map<string, ApiRequest>();
    for (const req of this.queue) if (!heads.has(req.apiKey)) heads.set(req.apiKey, req);
    for (const [key, req] of heads) best = Math.min(best, this.bucketFor(key).waitTimeMs(req.cost));
    return best;
  }

  pending(): number {
    return this.queue.length;
  }
}
`,
      },
      {
        path: "src/plans.ts",
        content: `export interface BucketConfig {
  capacity: number;
  refillPerSec: number;
}

export const PLANS: Record<string, BucketConfig> = {
  free: { capacity: 2, refillPerSec: 5 },
  standard: { capacity: 10, refillPerSec: 25 },
  enterprise: { capacity: 100, refillPerSec: 400 },
};
`,
      },
      {
        path: "src/transport.ts",
        content: `import { Clock } from './clock';

export interface ApiRequest {
  id: string;
  apiKey: string;
  path: string;
  cost: number;
}

export interface Transport {
  send(req: ApiRequest): void;
}

/** Records what would have gone over the wire, with the send time. */
export class RecordingTransport implements Transport {
  log: string[] = [];
  constructor(private clock: Clock) {}
  send(req: ApiRequest): void {
    this.log.push(\`\${this.clock.now()}ms \${req.id}\`);
  }
}
`,
      },
      {
        path: "src/clock.ts",
        content: `export interface Clock {
  now(): number; // ms
}

export class FakeClock implements Clock {
  constructor(private t = 0) {}
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
`,
      },
      {
        path: "src/main.ts",
        content: `import { FakeClock } from './clock';
import { RateLimitedClient } from './client';
import { RecordingTransport } from './transport';

// SDK-982: "free plan should do 5 req/s, but after the first burst we send nothing".
const clock = new FakeClock(0);
const transport = new RecordingTransport(clock);
const client = new RateLimitedClient({ sk_test_42: 'free' }, clock, transport);

for (let i = 1; i <= 5; i++) {
  client.submit({ id: \`r\${i}\`, apiKey: 'sk_test_42', path: '/v1/charges', cost: 1 });
}

// The event loop ticks every 100 ms for one second.
for (let tick = 0; tick < 10; tick++) {
  client.pump();
  clock.advance(100);
}

console.log(transport.log.join('\\n'));
console.log(\`pending: \${client.pending()}, next wake in \${client.nextWakeMs()}ms\`);
`,
      },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Reproduce SDK-982",
        prompt: "Five requests are queued on a free-plan key (capacity 2, 5 tokens/s). The loop pumps every 100 ms for one second. What does `src/main.ts` print?",
        entry: "src/main.ts",
        focusFile: "src/main.ts",
        options: [
          `0ms r1
0ms r2
pending: 3, next wake in 200ms`,
          `0ms r1
0ms r2
200ms r3
400ms r4
600ms r5
pending: 0, next wake in Infinityms`,
          `0ms r1
0ms r2
100ms r3
200ms r4
300ms r5
pending: 0, next wake in Infinityms`,
          `0ms r1
0ms r2
pending: 3, next wake in Infinityms`,
        ],
        answer: `0ms r1
0ms r2
pending: 3, next wake in 200ms`,
        hints: [
          "Each pump calls `refill()`. With 100 ms elapsed at 5 tokens/s, what is `Math.floor(0.5)`?",
          "After flooring, `lastRefill = now`. What happened to the half token?",
          "`nextWakeMs` asks the same bucket: tokens are 0, so it computes `ceil(1 * 1000 / 5)`.",
        ],
        explanation: `The first pump drains the 2 initial tokens (r1, r2). Every later pump sees 100 ms elapsed, earns \`floor(100 * 5 / 1000) = floor(0.5) = 0\` tokens, **and moves \`lastRefill\` to now**. The half token is thrown away on every tick, so the bucket never gets back to 1.

\`nextWakeMs\` cheerfully says 200 ms, forever: the estimate is right in theory but the bucket can never reach it, because the very act of polling resets the accrual window. A limiter whose throughput depends on how often you look at it is broken by design.`,
        timeLimitSec: 300,
      },
      {
        id: "s2",
        kind: "trace",
        title: "Trace one pump()",
        prompt: "Order what happens when `pump()` processes the **first** queued request for a key that has never been seen before.",
        items: [
          "RateLimitedClient.pump iterates the queue in FIFO order",
          "bucketFor looks up PLANS by the key's plan and creates a full TokenBucket",
          "tryTake calls refill()",
          "refill computes earned = Math.floor(elapsed * refillPerSec / 1000)",
          "refill sets lastRefill = now, discarding any fractional remainder",
          "tryTake compares tokens with cost and subtracts it",
          "RecordingTransport.send logs the request with clock.now()",
          "pump replaces the queue with the requests that were blocked",
        ],
        hints: [
          "The bucket is created lazily, on first use, not in `submit`.",
          "Which statement in `refill` is the destructive one?",
        ],
        explanation: "`pump` -> `bucketFor` (lazy creation, full bucket) -> `tryTake` -> `refill` (floor, then reset `lastRefill`) -> compare/subtract -> `transport.send` -> queue swap. The two statements in `refill` are each harmless alone: flooring is fine if you keep the remainder's time, and resetting `lastRefill` is fine if you keep fractional tokens. Together they destroy every partial token.",
        timeLimitSec: 300,
        focusFile: "src/client.ts",
      },
      {
        id: "s3",
        kind: "review-ai",
        title: "A one-line fix?",
        prompt: "The assistant proposes a minimal patch and says it verified it with `main.ts`. Review it against the README contract.",
        persona: "confident-intern",
        request: "SDK-982: the bucket never refills when we poll every 100ms. Smallest possible fix please.",
        aiReply: `Easy one! The bug is that we reset \`lastRefill\` even when we earned nothing, so the time is lost. Only advance the window when a token was actually earned:

\`\`\`ts
private refill(): void {
  const now = this.clock.now();
  const elapsed = now - this.lastRefill;
  const earned = Math.floor((elapsed * this.cfg.refillPerSec) / 1000);
  if (earned > 0) {
    this.tokens = Math.min(this.cfg.capacity, this.tokens + earned);
    this.lastRefill = now;
  }
}
\`\`\`

I ran \`main.ts\`: r3, r4, r5 now go out at 200, 400 and 600 ms. ✅ Ship it!`,
        options: [
          "Accept: main.ts now matches the expected 5 req/s schedule",
          "Reject: when earned >= 1 it still moves lastRefill to now and drops the fractional part, so a 300 ms loop gets floor(1.5) = 1 token per tick: 3.33 req/s instead of 5",
          "Reject: tokens can now exceed capacity because Math.min is skipped",
          "Reject: it breaks waitTimeMs, which can now return negative values",
        ],
        correct: 1,
        hints: [
          "The patch fixes the 100 ms case because 100 ms + 100 ms = exactly one token. Try a tick that is not a divisor of 200 ms.",
          "At 300 ms: earned = floor(1.5) = 1, then `lastRefill = now`. Where did the 0.5 go?",
        ],
        explanation: `The patch only fixes the case where a tick earns **less than one** token. Whenever it earns 1.5 (300 ms) or 2.8 (7 ms on enterprise), it floors and resets the window exactly as before, so throughput depends on the tick length: 300 ms ticks give 1 token per 300 ms = **3.33 req/s**. That is the second customer's "slower than 5/s" report. \`main.ts\` passes only because 200 ms is a multiple of the 100 ms tick.

Correct fixes keep the remainder: either store fractional tokens (or integer milli-tokens), or advance \`lastRefill\` only by the time that was actually converted into tokens (\`lastRefill += earned * 1000 / rate\`). \`Math.min\` is still applied and \`waitTimeMs\` cannot go negative, so options 3 and 4 are wrong.`,
        timeLimitSec: 420,
        focusFile: "src/bucket.ts",
      },
      {
        id: "s4",
        kind: "code",
        task: "fix",
        title: "Fix the bucket",
        prompt: `Fix \`src/bucket.ts\` so that accrual is continuous and independent of how often the bucket is polled (README contract). Keep the public API (\`tryTake\`, \`waitTimeMs\`, \`available\`).

The hidden tests poll at 1 ms, 5 ms, 100 ms, 250 ms and 300 ms ticks and expect exactly \`refillPerSec\` tokens per second, check the capacity cap, and check \`waitTimeMs\` with partial tokens:

\`\`\`
✗ polling every 300ms yields 5 tokens/s (no lost remainder)
  Expected: 10 to be 15
\`\`\``,
        editable: ["src/bucket.ts"],
        tests: [
          {
            path: "tests/bucket.test.ts",
            content: `import { TokenBucket } from '../src/bucket';
import { FakeClock } from '../src/clock';
import { RateLimitedClient } from '../src/client';
import { RecordingTransport } from '../src/transport';

function sentWhilePolling(pollMs: number, durationMs: number, cfg = { capacity: 2, refillPerSec: 5 }): number {
  const clock = new FakeClock(0);
  const b = new TokenBucket(cfg, clock);
  let sent = 0;
  while (b.tryTake()) sent++; // drain the initial burst
  sent = 0;
  for (let t = 0; t < durationMs; t += pollMs) {
    clock.advance(pollMs);
    while (b.tryTake()) sent++;
  }
  return sent;
}

test('polling every 100ms still yields 5 tokens/s', () => {
  expect(sentWhilePolling(100, 2000)).toBe(10);
});

test('polling every 300ms yields 5 tokens/s (no lost remainder)', () => {
  expect(sentWhilePolling(300, 3000)).toBe(15);
});

test('polling every 1ms yields 5 tokens/s', () => {
  expect(sentWhilePolling(1, 1000)).toBe(5);
});

test('rate is independent of polling for the enterprise plan', () => {
  expect(sentWhilePolling(5, 1000, { capacity: 100, refillPerSec: 400 })).toBe(400);
  expect(sentWhilePolling(250, 2000, { capacity: 10, refillPerSec: 25 })).toBe(50);
});

test('capacity caps accrual after a long idle period', () => {
  const clock = new FakeClock(0);
  const b = new TokenBucket({ capacity: 2, refillPerSec: 5 }, clock);
  clock.advance(60_000);
  expect(b.available()).toBe(2);
  expect(b.tryTake(2)).toBe(true);
  expect(b.tryTake()).toBe(false);
});

test('waitTimeMs accounts for partial tokens', () => {
  const clock = new FakeClock(0);
  const b = new TokenBucket({ capacity: 2, refillPerSec: 5 }, clock);
  b.tryTake(2);
  clock.advance(100);
  expect(b.waitTimeMs(1)).toBe(100);
  clock.advance(60);
  expect(b.waitTimeMs(1)).toBe(40);
  expect(b.waitTimeMs(2)).toBe(240);
  clock.advance(40);
  expect(b.waitTimeMs(1)).toBe(0);
});

test('client drains the SDK-982 queue at 5 req/s with a 100ms event loop', () => {
  const clock = new FakeClock(0);
  const transport = new RecordingTransport(clock);
  const client = new RateLimitedClient({ k: 'free' }, clock, transport);
  for (let i = 1; i <= 5; i++) client.submit({ id: \`r\${i}\`, apiKey: 'k', path: '/v1/charges', cost: 1 });
  for (let tick = 0; tick < 10; tick++) {
    client.pump();
    clock.advance(100);
  }
  expect(transport.log).toEqual(['0ms r1', '0ms r2', '200ms r3', '400ms r4', '600ms r5']);
  expect(client.pending()).toBe(0);
});

test('a blocked key does not block other keys, and keeps FIFO within the key', () => {
  const clock = new FakeClock(0);
  const transport = new RecordingTransport(clock);
  const client = new RateLimitedClient({ a: 'free', b: 'free' }, clock, transport);
  client.submit({ id: 'a1', apiKey: 'a', path: '/', cost: 2 });
  client.submit({ id: 'a2', apiKey: 'a', path: '/', cost: 2 });
  client.submit({ id: 'a3', apiKey: 'a', path: '/', cost: 1 });
  client.submit({ id: 'b1', apiKey: 'b', path: '/', cost: 1 });
  expect(client.pump()).toEqual(['a1', 'b1']);
  expect(client.nextWakeMs()).toBe(400);
  for (let i = 0; i < 4; i++) {
    clock.advance(100);
    client.pump();
  }
  expect(transport.log).toEqual(['0ms a1', '0ms b1', '400ms a2']);
});
`,
          },
        ],
        solution: {
          "src/bucket.ts": `import { Clock } from './clock';
import { BucketConfig } from './plans';

/** 1 token = 1000 milli-tokens. Integer ms * integer rate keeps the maths exact. */
const MILLI = 1000;

export class TokenBucket {
  private milliTokens: number;
  private lastRefill: number;

  constructor(private cfg: BucketConfig, private clock: Clock) {
    this.milliTokens = cfg.capacity * MILLI;
    this.lastRefill = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const elapsed = now - this.lastRefill;
    if (elapsed <= 0) return;
    // Keep the FRACTION of a token. The old code floored to whole tokens and then
    // moved lastRefill to now, discarding the remainder on every call: polled every
    // 100 ms at 5/s it earned floor(0.5) = 0 forever.
    const earned = elapsed * this.cfg.refillPerSec; // ms * tokens/s = milli-tokens
    this.milliTokens = Math.min(this.cfg.capacity * MILLI, this.milliTokens + earned);
    this.lastRefill = now;
  }

  tryTake(cost = 1): boolean {
    this.refill();
    if (this.milliTokens < cost * MILLI) return false;
    this.milliTokens -= cost * MILLI;
    return true;
  }

  /** ms until \`cost\` tokens are available (0 if available now). */
  waitTimeMs(cost = 1): number {
    this.refill();
    const missing = cost * MILLI - this.milliTokens;
    if (missing <= 0) return 0;
    return Math.ceil(missing / this.cfg.refillPerSec);
  }

  available(): number {
    this.refill();
    return this.milliTokens / MILLI;
  }
}
`,
        },
        hints: [
          "Do not throw away the fraction: tokens do not have to be integers internally.",
          "If you worry about float drift, count in integer milli-tokens: `elapsedMs * refillPerSec` is exactly the number of milli-tokens earned.",
          "`waitTimeMs` then becomes `ceil((cost * 1000 - milliTokens) / refillPerSec)`.",
        ],
        explanation: `The reference keeps the bucket in **integer milli-tokens**: \`earned = elapsedMs * refillPerSec\` is exact, \`tryTake\` compares against \`cost * 1000\`, and \`waitTimeMs\` is \`ceil(missing / refillPerSec)\`. Plain fractional tokens (\`earned = elapsed * rate / 1000\` without \`Math.floor\`) also pass, but integer units can't accumulate float error over millions of ticks.

The underlying principle: a rate limiter is an integral over time. Any rounding you apply per observation turns into an error per observation, so its accuracy becomes a function of polling frequency. Round only when you *decide* (\`tokens >= cost\`), never when you *accumulate*.`,
        timeLimitSec: 900,
        focusFile: "src/bucket.ts",
      },
    ],
  },
  {
    id: "l4-c-ts-acl-nearest-grant",
    title: "The Contractor Who Saw the Salaries",
    level: 4,
    rating: 2300,
    lang: "typescript",
    domain: "auth",
    companies: ["atlassian", "google", "microsoft"],
    tags: ["acl", "inheritance", "cache-key", "iteration-order", "two-bugs"],
    summary: `A page-level deny is ignored because the space grant wins, and a cached "view" answers an "admin" check.`,
    context: `You're on the permissions team for **pagekeeper**, the wiki's access-control service.

Security incident **SEC-77**: Carol, a contractor, opened the *Salary bands* page even though that page explicitly denies \`group:contractors\`. While reproducing it, someone noticed Alice showed up as an **admin** of the Handbook, which she has never been granted.

The decision rule in \`README.md\` (DOC-118) is the source of truth.`,
    persona: "agent-mode",
    files: [
      {
        path: "README.md",
        content: `# pagekeeper: permissions for the wiki

Resources form a tree: **space > folder > page**. Grants are attached to any
node and inherit downwards.

\`\`\`ts
{ resource: 'ENG/handbook', principal: 'group:contractors', action: 'view', effect: 'deny' }
\`\`\`

## Principals

A user \`alice\` is matched by \`user:alice\`, \`everyone\`, and \`group:<g>\` for
every group she belongs to **directly or through nested groups**.

## Actions

\`view < edit < admin\`.

* an **allow** of an action also allows every *weaker* action (allow edit => view)
* a **deny** of an action also denies every *stronger* action (deny view => no edit, no admin)

## Decision rule (product-approved, see DOC-118)

1. Walk from the requested resource **up** towards the root.
2. The **nearest** node with at least one grant that matches the user and the
   requested action decides. Grants further up are ignored. (A page can lock
   down something its space opens up, and vice versa.)
3. At that node, **deny beats allow**.
4. No matching grant anywhere => **deny**.

Decisions are cached per (user, action, resource). Any grant change clears the cache.

## Layout

| file | role |
|------|------|
| \`src/model.ts\` | types |
| \`src/actions.ts\` | action ordering, \`covers(grant, action)\` |
| \`src/directory.ts\` | users, nested groups, \`principalsFor(user)\` |
| \`src/tree.ts\` | \`ResourceTree\`, \`lineage(id)\` |
| \`src/breadcrumbs.ts\` | page header breadcrumbs (UI) |
| \`src/resolver.ts\` | \`AclResolver.can(user, action, resource)\` |
| \`src/main.ts\` | reproduction for SEC-77 |
`,
        language: "markdown",
      },
      {
        path: "src/resolver.ts",
        content: `import { covers } from './actions';
import { Directory } from './directory';
import { Action, Grant } from './model';
import { ResourceTree } from './tree';

export class AclResolver {
  private cache = new Map<string, boolean>();

  constructor(
    private tree: ResourceTree,
    private dir: Directory,
    private grants: Grant[],
  ) {}

  can(user: string, action: Action, resource: string): boolean {
    const key = \`\${user}|\${resource}\`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;

    const principals = this.dir.principalsFor(user);
    let decision = false;
    for (const node of this.tree.lineage(resource)) {
      const matching = this.grants.filter(
        (g) => g.resource === node && principals.has(g.principal) && covers(g, action),
      );
      if (matching.length === 0) continue;
      decision = !matching.some((g) => g.effect === 'deny');
      break;
    }

    this.cache.set(key, decision);
    return decision;
  }

  addGrant(g: Grant): void {
    this.grants.push(g);
    this.cache.clear();
  }
}
`,
      },
      {
        path: "src/tree.ts",
        content: `export class ResourceTree {
  private parent = new Map<string, string | null>();
  private title = new Map<string, string>();

  add(id: string, parent: string | null, title: string): this {
    if (parent !== null && !this.parent.has(parent)) throw new Error(\`unknown parent \${parent}\`);
    this.parent.set(id, parent);
    this.title.set(id, title);
    return this;
  }

  titleOf(id: string): string {
    return this.title.get(id) ?? id;
  }

  /** Path from the ROOT down to \`id\` (inclusive), e.g. ['ENG', 'ENG/hb', 'ENG/hb/pay']. */
  lineage(id: string): string[] {
    if (!this.parent.has(id)) throw new Error(\`unknown resource \${id}\`);
    const path: string[] = [];
    for (let cur: string | null = id; cur !== null; cur = this.parent.get(cur) ?? null) {
      path.unshift(cur);
    }
    return path;
  }
}
`,
      },
      {
        path: "src/actions.ts",
        content: `import { Action, Grant } from './model';

const RANK: Record<Action, number> = { view: 1, edit: 2, admin: 3 };

/** Does this grant say something about \`wanted\`? */
export function covers(g: Grant, wanted: Action): boolean {
  return g.effect === 'allow'
    ? RANK[g.action] >= RANK[wanted] // allow edit => allow view
    : RANK[g.action] <= RANK[wanted]; // deny view => deny edit
}
`,
      },
      {
        path: "src/directory.ts",
        content: `import { Principal } from './model';

/** Group membership. Members are 'user:x' or 'group:y' (groups can nest, even cyclically). */
export class Directory {
  constructor(private groups: Record<string, Principal[]>) {}

  principalsFor(user: string): Set<Principal> {
    const out = new Set<Principal>([\`user:\${user}\`, 'everyone']);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [group, members] of Object.entries(this.groups)) {
        const key = \`group:\${group}\`;
        if (!out.has(key) && members.some((m) => out.has(m))) {
          out.add(key);
          changed = true;
        }
      }
    }
    return out;
  }
}
`,
      },
      {
        path: "src/breadcrumbs.ts",
        content: `import { ResourceTree } from './tree';

/** "Engineering / Handbook / Salary bands" shown above every page. */
export function breadcrumbs(tree: ResourceTree, id: string): string {
  return tree.lineage(id).map((n) => tree.titleOf(n)).join(' / ');
}
`,
      },
      {
        path: "src/model.ts",
        content: `export type Action = 'view' | 'edit' | 'admin';
export type Effect = 'allow' | 'deny';

/** 'user:alice' | 'group:eng' | 'everyone' */
export type Principal = string;

export interface Grant {
  resource: string;
  principal: Principal;
  action: Action;
  effect: Effect;
}
`,
      },
      {
        path: "src/main.ts",
        content: `import { breadcrumbs } from './breadcrumbs';
import { Directory } from './directory';
import { AclResolver } from './resolver';
import { ResourceTree } from './tree';

// SEC-77: a contractor opened the salary-bands page.
const tree = new ResourceTree()
  .add('ENG', null, 'Engineering')
  .add('ENG/hb', 'ENG', 'Handbook')
  .add('ENG/hb/pay', 'ENG/hb', 'Salary bands');

const dir = new Directory({
  eng: ['user:alice', 'user:bob', 'group:contractors'],
  contractors: ['user:carol'],
});

const acl = new AclResolver(tree, dir, [
  { resource: 'ENG', principal: 'group:eng', action: 'edit', effect: 'allow' },
  { resource: 'ENG/hb/pay', principal: 'group:contractors', action: 'view', effect: 'deny' },
  { resource: 'ENG/hb', principal: 'user:bob', action: 'admin', effect: 'allow' },
]);

const checks: [string, 'view' | 'edit' | 'admin', string][] = [
  ['carol', 'view', 'ENG/hb/pay'],
  ['alice', 'view', 'ENG/hb'],
  ['alice', 'admin', 'ENG/hb'],
  ['bob', 'admin', 'ENG/hb/pay'],
];
for (const [u, a, r] of checks) console.log(\`\${u} \${a} \${breadcrumbs(tree, r)}: \${acl.can(u, a, r)}\`);
`,
      },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Reproduce SEC-77",
        prompt: "Carol is in `contractors`, which is nested in `eng`. What does `src/main.ts` print? (Checks run in order against **one** resolver.)",
        entry: "src/main.ts",
        focusFile: "src/main.ts",
        options: [
          `carol view Engineering / Handbook / Salary bands: true
alice view Engineering / Handbook: true
alice admin Engineering / Handbook: true
bob admin Engineering / Handbook / Salary bands: true`,
          `carol view Engineering / Handbook / Salary bands: false
alice view Engineering / Handbook: true
alice admin Engineering / Handbook: false
bob admin Engineering / Handbook / Salary bands: true`,
          `carol view Engineering / Handbook / Salary bands: true
alice view Engineering / Handbook: true
alice admin Engineering / Handbook: false
bob admin Engineering / Handbook / Salary bands: true`,
          `carol view Engineering / Handbook / Salary bands: false
alice view Engineering / Handbook: true
alice admin Engineering / Handbook: true
bob admin Engineering / Handbook / Salary bands: false`,
        ],
        answer: `carol view Engineering / Handbook / Salary bands: true
alice view Engineering / Handbook: true
alice admin Engineering / Handbook: true
bob admin Engineering / Handbook / Salary bands: true`,
        hints: [
          "`lineage()` returns the path root-first. Which node does the resolver inspect first, and does it `break` on the first match?",
          "Look at what goes into the cache key. Has `alice|ENG/hb` been computed before the admin check?",
          "For Bob: does `ENG`'s allow-edit cover admin? If not, which node decides?",
        ],
        explanation: `**Carol**: \`lineage('ENG/hb/pay')\` is \`['ENG', 'ENG/hb', 'ENG/hb/pay']\`. The resolver walks it in that order and stops at the first node with a matching grant: \`ENG\`'s \`group:eng allow edit\` (Carol is in eng via contractors; allow edit covers view). The page's deny is never looked at, so the **farthest** grant wins instead of the nearest.

**Alice admin**: the cache key is \`user|resource\`. Her \`view\` check on \`ENG/hb\` cached \`true\`, so the \`admin\` check returns that cached \`true\` without evaluating anything. Correct answer: \`false\` (allow edit does not cover admin).

**Bob**: \`ENG\`'s allow edit doesn't cover admin, so the walk continues to \`ENG/hb\` where Bob has admin: \`true\`, and that is also the right answer, by luck of the data.`,
        timeLimitSec: 420,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Phantom admin",
        prompt: "Click the line that makes Alice appear as an **admin** of the Handbook, then choose the root cause.",
        file: "src/resolver.ts",
        lines: [16],
        options: [
          "The cache key omits the action, so a cached view decision is returned for edit/admin checks",
          "`covers` treats allow-edit as allow-admin",
          "`principalsFor` adds `group:eng` to every user",
          "`addGrant` should not clear the whole cache",
        ],
        correct: 0,
        hints: [
          "Run the admin check on a **fresh** resolver. Does it still return true?",
          "A cache key must contain every input the cached function depends on.",
        ],
        explanation: "On a fresh resolver `can('alice', 'admin', 'ENG/hb')` is `false`; it's only `true` after a view check, which proves the evaluation is right and the **memoisation** is wrong. `can` depends on (user, action, resource) plus the grant set; the key includes only two of those. The grant set is handled by `addGrant` clearing the cache. The fix is `${user}|${action}|${resource}`. Bugs like this survive testing because each check passes in isolation; they appear only in a particular call order.",
        timeLimitSec: 240,
        focusFile: "src/resolver.ts",
      },
      {
        id: "s3",
        kind: "review-ai",
        title: "The agent fixes both bugs",
        prompt: "The assistant, in agent mode, edited two files to fix SEC-77. Review the diff.",
        persona: "agent-mode",
        request: "Fix SEC-77: nearest grant must win, and the phantom admin from the cache.",
        aiReply: `Done! Two edits, all four checks in \`main.ts\` now print the expected values.

\`\`\`diff
--- a/src/tree.ts
+++ b/src/tree.ts
-  /** Path from the ROOT down to \`id\` (inclusive), e.g. ['ENG', 'ENG/hb', 'ENG/hb/pay']. */
+  /** Path from \`id\` UP to the root (inclusive), nearest first. */
   lineage(id: string): string[] {
     ...
-      path.unshift(cur);
+      path.push(cur);
\`\`\`

\`\`\`diff
--- a/src/resolver.ts
+++ b/src/resolver.ts
-    const key = \`\${user}|\${resource}\`;
+    const key = \`\${user}|\${action}|\${resource}\`;
\`\`\`

Changing \`lineage\` at the source is cleaner than reversing it in every caller.`,
        options: [
          "Accept: both root causes are fixed and main.ts prints the correct decisions",
          "Reject: lineage() is shared; breadcrumbs() relies on root-first order, so every page header now reads 'Salary bands / Handbook / Engineering'. Reverse a copy inside the resolver instead",
          `Reject: the new cache key still collides for users whose names contain "|"`,
          "Reject: push() makes lineage O(n²); unshift was the efficient choice",
        ],
        correct: 1,
        hints: [
          "Who else calls `tree.lineage`? Search the repo.",
          "Look at the order `main.ts` prints in the breadcrumb part of each line after the change.",
        ],
        explanation: `The access decisions are now correct, but the agent changed the contract of a **shared** helper. \`breadcrumbs.ts\` maps \`lineage()\` straight into the page header, so every page would render backwards, and \`main.ts\`'s own output changes (the agent only looked at the true/false part). The fix belongs to the consumer that needs a different order: \`[...this.tree.lineage(resource)].reverse()\` in the resolver. (Copy first: reversing in place is only safe as long as \`lineage\` always returns a fresh array.)

The "|" collision is theoretically possible but user ids are validated identifiers, and \`push\` is O(1) while \`unshift\` is O(n), so option 4 has it backwards.`,
        timeLimitSec: 420,
        focusFile: "src/breadcrumbs.ts",
      },
      {
        id: "s4",
        kind: "code",
        task: "fix",
        title: "Fix the resolver",
        prompt: `Fix \`src/resolver.ts\` so \`can()\` follows the DOC-118 decision rule in \`README.md\`:

* the **nearest** node with a matching grant decides; deny beats allow at that node,
* allow covers weaker actions, deny covers stronger ones (already implemented in \`actions.ts\`),
* cached decisions never leak between actions, and \`addGrant\` invalidates them,
* \`tree.lineage()\` and the breadcrumbs keep their root-first order.`,
        editable: ["src/resolver.ts"],
        tests: [
          {
            path: "tests/acl.test.ts",
            content: `import { breadcrumbs } from '../src/breadcrumbs';
import { Directory } from '../src/directory';
import { Grant } from '../src/model';
import { AclResolver } from '../src/resolver';
import { ResourceTree } from '../src/tree';

function world(grants: Grant[]) {
  const tree = new ResourceTree()
    .add('S', null, 'Space')
    .add('S/f', 'S', 'Folder')
    .add('S/f/p', 'S/f', 'Page')
    .add('S/g', 'S', 'Other');
  const dir = new Directory({
    eng: ['user:alice', 'user:bob', 'group:contractors'],
    contractors: ['user:carol'],
    loopA: ['group:loopB', 'user:dave'],
    loopB: ['group:loopA'],
  });
  return { tree, acl: new AclResolver(tree, dir, grants) };
}

const g = (resource: string, principal: string, action: Grant['action'], effect: Grant['effect']): Grant => ({ resource, principal, action, effect });

test('a page-level deny beats a space-level allow (nearest node decides)', () => {
  const { acl } = world([g('S', 'group:eng', 'edit', 'allow'), g('S/f/p', 'group:contractors', 'view', 'deny')]);
  expect(acl.can('carol', 'view', 'S/f/p')).toBe(false);
  expect(acl.can('carol', 'view', 'S/f')).toBe(true);
  expect(acl.can('alice', 'view', 'S/f/p')).toBe(true);
});

test('a page-level allow re-opens what a space-level deny closed', () => {
  const { acl } = world([g('S', 'everyone', 'view', 'deny'), g('S/f', 'user:dave', 'view', 'allow')]);
  expect(acl.can('dave', 'view', 'S/f/p')).toBe(true);
  expect(acl.can('dave', 'view', 'S/g')).toBe(false);
});

test('cache distinguishes actions', () => {
  const { acl } = world([g('S', 'group:eng', 'edit', 'allow')]);
  expect(acl.can('alice', 'view', 'S/f')).toBe(true);
  expect(acl.can('alice', 'admin', 'S/f')).toBe(false);
  expect(acl.can('alice', 'edit', 'S/f')).toBe(true);
  expect(acl.can('alice', 'admin', 'S/f')).toBe(false);
});

test('deny covers stronger actions, allow covers weaker ones', () => {
  const { acl } = world([g('S', 'user:bob', 'admin', 'allow'), g('S/f', 'user:bob', 'edit', 'deny')]);
  expect(acl.can('bob', 'view', 'S/f/p')).toBe(true); // S/f's deny edit says nothing about view
  expect(acl.can('bob', 'edit', 'S/f/p')).toBe(false);
  expect(acl.can('bob', 'admin', 'S/f/p')).toBe(false);
  expect(acl.can('bob', 'admin', 'S/g')).toBe(true);
});

test('deny beats allow at the same node', () => {
  const { acl } = world([g('S/f', 'group:eng', 'view', 'allow'), g('S/f', 'user:alice', 'view', 'deny')]);
  expect(acl.can('alice', 'view', 'S/f/p')).toBe(false);
  expect(acl.can('bob', 'view', 'S/f/p')).toBe(true);
});

test('nested and cyclic groups resolve', () => {
  const { acl } = world([g('S', 'group:loopB', 'view', 'allow')]);
  expect(acl.can('dave', 'view', 'S/f/p')).toBe(true);
  expect(acl.can('alice', 'view', 'S/f/p')).toBe(false);
});

test('addGrant invalidates cached decisions', () => {
  const { acl } = world([g('S', 'group:eng', 'view', 'allow')]);
  expect(acl.can('carol', 'view', 'S/f/p')).toBe(true);
  acl.addGrant(g('S/f/p', 'group:contractors', 'view', 'deny'));
  expect(acl.can('carol', 'view', 'S/f/p')).toBe(false);
});

test('breadcrumbs stay root-first', () => {
  const { tree, acl } = world([g('S', 'everyone', 'view', 'allow')]);
  acl.can('x', 'view', 'S/f/p');
  expect(breadcrumbs(tree, 'S/f/p')).toBe('Space / Folder / Page');
  expect(tree.lineage('S/f/p')).toEqual(['S', 'S/f', 'S/f/p']);
});
`,
          },
        ],
        solution: {
          "src/resolver.ts": `import { covers } from './actions';
import { Directory } from './directory';
import { Action, Grant } from './model';
import { ResourceTree } from './tree';

export class AclResolver {
  private cache = new Map<string, boolean>();

  constructor(
    private tree: ResourceTree,
    private dir: Directory,
    private grants: Grant[],
  ) {}

  can(user: string, action: Action, resource: string): boolean {
    // The decision depends on the action too: view and admin can differ.
    const key = \`\${user}|\${action}|\${resource}\`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;

    const principals = this.dir.principalsFor(user);
    let decision = false;
    // lineage() is root-first (breadcrumb order). The NEAREST node must decide,
    // so walk it leaf-first. Copy before reversing: never mutate a shared path.
    const nearestFirst = [...this.tree.lineage(resource)].reverse();
    for (const node of nearestFirst) {
      const matching = this.grants.filter(
        (g) => g.resource === node && principals.has(g.principal) && covers(g, action),
      );
      if (matching.length === 0) continue;
      decision = !matching.some((g) => g.effect === 'deny');
      break;
    }

    this.cache.set(key, decision);
    return decision;
  }

  addGrant(g: Grant): void {
    this.grants.push(g);
    this.cache.clear();
  }
}
`,
        },
        hints: [
          "Two independent bugs: the iteration order and the cache key.",
          "Walk `[...this.tree.lineage(resource)].reverse()`; do not change `tree.ts`.",
          "Put `action` into the cache key.",
        ],
        explanation: `\`\`\`ts
const key = \`\${user}|\${action}|\${resource}\`;
...
const nearestFirst = [...this.tree.lineage(resource)].reverse();
for (const node of nearestFirst) { ... break on first matching node ... }
\`\`\`

Why "nearest wins" matters: inheritance means *defaults* flow down from the space, and exceptions are attached lower. Walking root-first makes the default override every exception: a contractor deny on a page, or a single-user allow inside a locked space. The hidden tests cover both directions, the deny/allow coverage rules, nested and cyclic groups, cache invalidation, and that breadcrumbs stay untouched.`,
        timeLimitSec: 900,
        focusFile: "src/resolver.ts",
      },
    ],
  },
  {
    id: "l4-c-cpp-search-idf-truncation",
    title: "Nobody Sells Wireless Anything",
    level: 4,
    rating: 2200,
    lang: "cpp",
    domain: "search",
    companies: ["amazon", "apple", "google"],
    tags: ["tf-idf", "integer-division", "ranking", "priority-queue", "inverted-index"],
    summary: "Common query terms score exactly zero, so the store's most popular search returns nothing.",
    context: `You've joined the store search team. **shelf-search** is a small in-memory inverted index ranked with TF-IDF.

Ticket **SEARCH-311**: *"Searching \`wireless\` returns nothing, although three products are wireless-something. \`wireless charger\` works, but the wireless earbuds never show up."*

The tokenizer and the index were unit-tested last quarter. Read \`README.md\`, then \`src/scorer.cpp\`.`,
    persona: "tunnel-vision",
    files: [
      {
        path: "README.md",
        content: `# shelf-search: product search for the store app

A small in-memory inverted index that ranks products with TF-IDF.

* \`tokenize\`: lower-case, split on anything that is not a letter or digit.
* \`idf(term) = ln(N / df)\` where \`N\` = number of live documents and \`df\` =
  number of live documents containing the term. A term in every document has
  idf 0; a rare term has a high idf.
* \`score(doc, query) = sum over query terms of tf(term, doc) * idf(term)\`.
* \`topK\` returns at most \`k\` hits with \`score > 0\`, best score first, ties
  broken by the **smaller doc id**.

Ticket SEARCH-311: *"Searching \`wireless\` returns nothing, although three
products are called wireless-something. \`wireless charger\` works but the
earbuds never show up."*

| file | role |
|------|------|
| \`src/tokenizer.hpp\` | \`tokenize\` |
| \`src/index.hpp\` / \`src/index.cpp\` | \`InvertedIndex\`: add, remove, postings, doc frequency |
| \`src/scorer.hpp\` / \`src/scorer.cpp\` | \`idf\`, \`score\`, \`topK\` |
| \`src/main.cpp\` | reproduction |
`,
        language: "markdown",
      },
      {
        path: "src/main.cpp",
        content: `#include <cstdio>
#include <string>

#include "index.hpp"
#include "scorer.hpp"

static void search(const InvertedIndex& ix, const std::string& q) {
    std::printf("'%s':", q.c_str());
    auto hits = topK(ix, q, 3);
    if (hits.empty()) std::printf(" (no results)");
    for (const Hit& h : hits) std::printf(" d%d=%.3f", h.docId, h.score);
    std::printf("\\n");
}

int main() {
    InvertedIndex ix;
    ix.add(1, "Wireless Headphones, noise-cancelling");
    ix.add(2, "Wired studio headphones");
    ix.add(3, "Wireless charger pad");
    ix.add(4, "Noise-cancelling wireless earbuds");

    search(ix, "wireless");
    search(ix, "wireless charger");
    search(ix, "noise cancelling headphones");

    ix.remove(2);
    search(ix, "headphones");
    return 0;
}
`,
      },
      {
        path: "src/scorer.cpp",
        content: `#include "scorer.hpp"

#include <algorithm>
#include <cmath>
#include <queue>
#include <unordered_map>

#include "tokenizer.hpp"

double idf(const InvertedIndex& ix, const std::string& term) {
    int n = ix.size();
    int df = ix.df(term);
    if (df == 0) return 0.0;
    return std::log(static_cast<double>(n / df));
}

namespace {
// "a is a better hit than b": higher score, then smaller doc id.
bool better(const Hit& a, const Hit& b) {
    if (a.score != b.score) return a.score > b.score;
    return a.docId < b.docId;
}
}  // namespace

std::vector<Hit> topK(const InvertedIndex& ix, const std::string& query, std::size_t k) {
    std::unordered_map<int, double> acc;
    for (const std::string& term : tokenize(query)) {
        double w = idf(ix, term);
        for (int doc : ix.docsWith(term)) acc[doc] += ix.tf(term, doc) * w;
    }

    // Min-heap of the best k so far: top() is the WORST kept hit.
    auto cmp = [](const Hit& a, const Hit& b) { return better(a, b); };
    std::priority_queue<Hit, std::vector<Hit>, decltype(cmp)> heap(cmp);
    for (const auto& [doc, score] : acc) {
        if (score <= 0) continue;
        heap.push({doc, score});
        if (heap.size() > k) heap.pop();
    }

    std::vector<Hit> out;
    while (!heap.empty()) {
        out.push_back(heap.top());
        heap.pop();
    }
    std::reverse(out.begin(), out.end());
    return out;
}
`,
      },
      {
        path: "src/scorer.hpp",
        content: `#pragma once
#include <string>
#include <vector>

#include "index.hpp"

struct Hit {
    int docId;
    double score;
};

double idf(const InvertedIndex& ix, const std::string& term);
std::vector<Hit> topK(const InvertedIndex& ix, const std::string& query, std::size_t k);
`,
      },
      {
        path: "src/index.cpp",
        content: `#include "index.hpp"

#include "tokenizer.hpp"

void InvertedIndex::add(int docId, const std::string& text) {
    remove(docId);  // re-indexing replaces the old version
    std::vector<std::string>& terms = docTerms_[docId];
    for (const std::string& t : tokenize(text)) {
        int& count = postings_[t][docId];
        if (count == 0) terms.push_back(t);
        ++count;
    }
}

void InvertedIndex::remove(int docId) {
    auto it = docTerms_.find(docId);
    if (it == docTerms_.end()) return;
    for (const std::string& t : it->second) {
        auto p = postings_.find(t);
        p->second.erase(docId);
        if (p->second.empty()) postings_.erase(p);
    }
    docTerms_.erase(it);
}

int InvertedIndex::tf(const std::string& term, int docId) const {
    auto p = postings_.find(term);
    if (p == postings_.end()) return 0;
    auto d = p->second.find(docId);
    return d == p->second.end() ? 0 : d->second;
}

int InvertedIndex::df(const std::string& term) const {
    auto p = postings_.find(term);
    return p == postings_.end() ? 0 : static_cast<int>(p->second.size());
}

std::vector<int> InvertedIndex::docsWith(const std::string& term) const {
    std::vector<int> out;
    auto p = postings_.find(term);
    if (p == postings_.end()) return out;
    for (const auto& [doc, _] : p->second) out.push_back(doc);
    return out;
}
`,
      },
      {
        path: "src/index.hpp",
        content: `#pragma once
#include <string>
#include <unordered_map>
#include <vector>

class InvertedIndex {
public:
    void add(int docId, const std::string& text);
    void remove(int docId);

    // term frequency of \`term\` in \`docId\` (0 if absent)
    int tf(const std::string& term, int docId) const;
    // number of live documents that contain \`term\`
    int df(const std::string& term) const;
    // number of live documents
    int size() const { return static_cast<int>(docTerms_.size()); }
    // all live docs containing \`term\`
    std::vector<int> docsWith(const std::string& term) const;

private:
    // term -> (docId -> tf)
    std::unordered_map<std::string, std::unordered_map<int, int>> postings_;
    // docId -> its distinct terms (needed for remove)
    std::unordered_map<int, std::vector<std::string>> docTerms_;
};
`,
      },
      {
        path: "src/tokenizer.hpp",
        content: `#pragma once
#include <cctype>
#include <string>
#include <vector>

inline std::vector<std::string> tokenize(const std::string& text) {
    std::vector<std::string> out;
    std::string cur;
    for (unsigned char c : text) {
        if (std::isalnum(c)) {
            cur += static_cast<char>(std::tolower(c));
        } else if (!cur.empty()) {
            out.push_back(cur);
            cur.clear();
        }
    }
    if (!cur.empty()) out.push_back(cur);
    return out;
}
`,
      },
    ],
    stages: [
      {
        id: "s1",
        kind: "predict",
        title: "Reproduce SEARCH-311",
        prompt: "Four products are indexed, then product 2 is removed before the last search. What does `src/main.cpp` print? (ln 2 = 0.693, ln 3 = 1.099, ln 4 = 1.386, ln 4/3 = 0.288)",
        entry: "src/main.cpp",
        focusFile: "src/main.cpp",
        options: [
          `'wireless': (no results)
'wireless charger': d3=1.386
'noise cancelling headphones': d1=2.079 d4=1.386 d2=0.693
'headphones': d1=1.099`,
          `'wireless': d1=0.288 d3=0.288 d4=0.288
'wireless charger': d3=1.674 d1=0.288 d4=0.288
'noise cancelling headphones': d1=2.079 d4=1.386 d2=0.693
'headphones': d1=1.099`,
          `'wireless': (no results)
'wireless charger': d3=1.386
'noise cancelling headphones': d1=2.079 d4=1.386 d2=0.693
'headphones': d1=0.693`,
          `'wireless': (no results)
'wireless charger': d3=1.386 d1=0.000 d4=0.000
'noise cancelling headphones': d1=2.079 d4=1.386 d2=0.693
'headphones': d1=1.099`,
        ],
        answer: `'wireless': (no results)
'wireless charger': d3=1.386
'noise cancelling headphones': d1=2.079 d4=1.386 d2=0.693
'headphones': d1=1.099`,
        hints: [
          "`wireless` is in 3 of 4 documents. What is `4 / 3` when both are `int`?",
          "The cast to `double` happens **after** the division. `topK` drops hits with `score <= 0`.",
          "`remove(2)` erases d2 from every posting list and from `docTerms_`, so N becomes 3 and df(headphones) becomes 1.",
        ],
        explanation: `\`idf\` computes \`static_cast<double>(n / df)\`: the division is between two \`int\`s and truncates **before** the cast. For \`wireless\`: \`4 / 3 = 1\`, \`ln 1 = 0\`. Every document gets score 0 for it and \`topK\` filters out non-positive scores, so \`wireless\` returns nothing and in \`wireless charger\` only the charger term counts (\`ln(4/1) = 1.386\`).

Terms with \`df\` dividing evenly (\`4/2 = 2\`) are unaffected, which is why \`noise cancelling headphones\` looks perfect and why the bug survived review. In general any term in more than half the documents gets idf 0, i.e. exactly the **popular** terms vanish. After \`remove(2)\`, N = 3 and \`headphones\` has df 1, so \`ln 3 = 1.099\`: removal maintenance in the index is correct.`,
        timeLimitSec: 420,
      },
      {
        id: "s2",
        kind: "find-bug",
        title: "Find the truncation",
        prompt: "Click the line that zeroes out the weight of common terms.",
        file: "src/scorer.cpp",
        lines: [14],
        options: [
          "n / df is integer division; the cast to double is applied to the already-truncated quotient",
          "std::log is the natural log; TF-IDF requires log10",
          "df counts removed documents, so it is too large",
          "The heap comparator keeps the worst k hits instead of the best",
        ],
        correct: 0,
        hints: [
          "The base of the logarithm scales every idf equally; it cannot make a term zero on its own.",
          "Check `remove` in `index.cpp`: does it leave stale postings behind?",
        ],
        explanation: "Line 14 casts the **result** of `n / df`. Since both operands are `int`, C++ performs integer division first (4 / 3 == 1, 3 / 2 == 1, 10 / 6 == 1...). Someone probably added the `static_cast` to silence a conversion warning, which made the line *look* floating-point. The log base only rescales scores, `remove` erases empty posting lists correctly, and the heap really does keep the best k (the comparator makes `top()` the worst kept hit).",
        timeLimitSec: 240,
        focusFile: "src/scorer.cpp",
      },
      {
        id: "s3",
        kind: "mcq",
        title: "Pick every correct fix",
        prompt: "Which replacements for line 14 of `src/scorer.cpp` compute `ln(n / df)` with real division? Select all that apply.",
        options: [
          "return std::log(static_cast<double>(n) / df);",
          "return std::log(n / static_cast<double>(df));",
          "return std::log(1.0 * n / df);",
          "return std::log((double)(n / df));",
          "return std::log(n / df * 1.0);",
          "return std::log(double(n / df) + 0.0);",
        ],
        correct: [0, 1, 2],
        hints: [
          "Conversion must happen to at least one operand **before** `/` is evaluated.",
          "`1.0 * n / df` parses as `(1.0 * n) / df`.",
        ],
        explanation: `The usual arithmetic conversions apply per operator. If either operand of \`/\` is a \`double\`, the other is converted and the division is real. Options 1-3 make an operand \`double\` before dividing (\`1.0 * n\` is evaluated first because \`*\` and \`/\` are left-associative). Options 4-6 all divide two \`int\`s first and convert the truncated result afterwards.

Follow-up worth raising in review: even with real division, a term in **every** document still gets idf 0. Production rankers usually use a smoothed idf such as BM25's \`ln(1 + (N - df + 0.5) / (df + 0.5))\`, which stays positive.`,
        timeLimitSec: 240,
        focusFile: "src/scorer.cpp",
      },
      {
        id: "s4",
        kind: "review-ai",
        title: "Close the ticket faster?",
        prompt: "The assistant only had `src/scorer.cpp` (topK) open when it answered. Review its proposal.",
        persona: "tunnel-vision",
        request: `SEARCH-311: searching "wireless" returns no results. Quick fix?`,
        aiReply: `The filter in \`topK\` is too aggressive. Zero is a valid score, so just stop dropping those hits:

\`\`\`diff
     for (const auto& [doc, score] : acc) {
-        if (score <= 0) continue;
         heap.push({doc, score});
         if (heap.size() > k) heap.pop();
     }
\`\`\`

Now \`wireless\` returns d1, d3, d4. Ticket solved 🎉`,
        options: [
          "Accept: the ticket is about missing results and the patch returns them",
          "Reject: it treats the symptom; the idf of 'wireless' is still 0, so it never influences ranking (in 'wireless charger', the earbuds only appear tied at 0 with the headphones), and zero-score matches violate the README contract",
          "Reject: removing the check lets negative scores into the heap and crashes priority_queue",
          "Reject: the heap would now hold more than k elements",
        ],
        correct: 1,
        hints: [
          "After the patch, what score do d1, d3 and d4 get for `wireless`? Is the order between them meaningful?",
          "README: `topK` returns hits with `score > 0`.",
        ],
        explanation: `The results reappear only because zero-score hits are no longer filtered; they all tie at 0.000 and are ordered by doc id, not relevance. The real defect, integer division in \`idf\`, still removes every common term from the ranking: \`wireless earbuds\` would rank by \`earbuds\` alone. It also breaks the documented \`score > 0\` contract. Negative scores can't occur (tf >= 1, idf >= 0) and wouldn't crash a priority queue anyway, and the \`size() > k\` pop still bounds the heap.

Lesson: when an assistant can only see one file, ask *why* the value is wrong before accepting a change that makes the output *look* right.`,
        timeLimitSec: 360,
        focusFile: "src/scorer.cpp",
      },
    ],
  },
];

export default problems;
