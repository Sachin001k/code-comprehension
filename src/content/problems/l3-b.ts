import type { Problem } from '../types';

const problems: Problem[] = [
  // ───────────────────────────────────────────────────────────────────────────
  // 1. Double-entry ledger refunds (Python)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-py-ledger-refund-reversal',
    title: 'Ledger: The Refund That Doubled Revenue',
    level: 3,
    rating: 1620,
    lang: 'python',
    domain: 'ledger',
    companies: ['stripe', 'amazon', 'goldman'],
    tags: ['double-entry', 'tracing', 'dependency-injection', 'invariants'],
    summary: 'A tiny double-entry ledger with payments and refunds. After a full refund, revenue went UP. Every entry still balances.',
    context:
      'You have joined the **merchant ledger** team. Finance flagged that after a customer was fully refunded, the revenue account went *up* instead of back down, yet the journal never rejected a single entry. Payment processing rules: the processor keeps its fee on refunds, so a refund **debits `revenue` and credits `cash`** for the refunded amount and never touches `fees`. Debit-normal accounts (`asset`, `expense`) report `debit - credit`; the others report `credit - debit`.',
    persona: 'tunnel-vision',
    files: [
      {
        path: 'main.py',
        content: `from ledger.app import build

app = build()
app.payments.capture("p1", 10000)
app.payments.capture("p2", 5000)
app.refunds.refund("p2", 5000)

for code in ("cash", "fees", "revenue"):
    print(code, app.balances.of(code))

try:
    app.refunds.refund("p2", 1)
except Exception as e:
    print(type(e).__name__ + ":", e)
`,
      },
      {
        path: 'ledger/app.py',
        content: `from types import SimpleNamespace

from ledger.balances import Balances
from ledger.journal import Chart, Journal
from ledger.payments import PaymentService
from ledger.refunds import RefundService

ACCOUNTS = {"cash": "asset", "fees": "expense", "revenue": "revenue"}


def build():
    """Composition root: one chart and one journal shared by every service."""
    chart = Chart(ACCOUNTS)
    journal = Journal(chart)
    return SimpleNamespace(
        journal=journal,
        balances=Balances(chart, journal),
        payments=PaymentService(journal),
        refunds=RefundService(journal),
    )
`,
      },
      {
        path: 'ledger/journal.py',
        content: `from dataclasses import dataclass

DEBIT_NORMAL = {"asset", "expense"}


@dataclass(frozen=True)
class Line:
    account: str
    debit: int = 0
    credit: int = 0


class UnbalancedEntry(Exception):
    pass


class Chart:
    """Chart of accounts: code -> kind (asset, liability, revenue, expense)."""

    def __init__(self, accounts):
        self._kinds = dict(accounts)

    def kind(self, code):
        if code not in self._kinds:
            raise KeyError("unknown account " + code)
        return self._kinds[code]

    def debit_normal(self, code):
        return self.kind(code) in DEBIT_NORMAL


class Journal:
    """Append-only. An entry is accepted only if total debits == total credits."""

    def __init__(self, chart):
        self.chart = chart
        self.entries = []

    def post(self, ref, lines):
        for line in lines:
            self.chart.kind(line.account)
        debits = sum(line.debit for line in lines)
        credits = sum(line.credit for line in lines)
        if debits != credits:
            raise UnbalancedEntry(f"{ref}: debits {debits} != credits {credits}")
        self.entries.append((ref, list(lines)))

    def find(self, ref):
        for entry_ref, lines in self.entries:
            if entry_ref == ref:
                return lines
        return None
`,
      },
      {
        path: 'ledger/balances.py',
        content: `class Balances:
    """Read model over the journal. Balances are reported on each account's normal side."""

    def __init__(self, chart, journal):
        self.chart = chart
        self.journal = journal

    def of(self, code):
        net = 0
        for _, lines in self.journal.entries:
            for line in lines:
                if line.account == code:
                    net += line.debit - line.credit
        return net if self.chart.debit_normal(code) else -net
`,
      },
      {
        path: 'ledger/payments.py',
        content: `from ledger.journal import Line

FEE_BPS = 290  # the processor keeps 2.9% of every capture


class PaymentService:
    def __init__(self, journal):
        self.journal = journal

    def capture(self, payment_id, amount):
        fee = amount * FEE_BPS // 10000
        self.journal.post("pay:" + payment_id, [
            Line("cash", debit=amount - fee),
            Line("fees", debit=fee),
            Line("revenue", credit=amount),
        ])
        return fee
`,
      },
      {
        path: 'ledger/refunds.py',
        content: `from ledger.journal import Line


class RefundError(Exception):
    pass


class RefundService:
    def __init__(self, journal):
        self.journal = journal
        self.refunded = {}

    def refund(self, payment_id, amount):
        original = self.journal.find("pay:" + payment_id)
        if original is None:
            raise RefundError("unknown payment " + payment_id)
        captured = sum(line.credit for line in original if line.account == "revenue")
        already = self.refunded.get(payment_id, 0)
        if amount <= 0 or already + amount > captured:
            raise RefundError(f"cannot refund {amount}: {captured - already} left")
        ratio = amount / captured
        reversal = [
            Line(line.account, debit=round(line.debit * ratio), credit=round(line.credit * ratio))
            for line in original
        ]
        self.journal.post(f"refund:{payment_id}:{already + amount}", reversal)
        self.refunded[payment_id] = already + amount
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Trace a refund',
        prompt:
          'Starting from `app.refunds.refund("p2", 5000)` and ending with `app.balances.of("revenue")`, put the steps in execution order.',
        items: [
          'RefundService.refund looks up the original entry with journal.find("pay:p2")',
          'It sums the revenue credits of that entry to get the captured amount',
          'It checks the amount against what has already been refunded',
          'It builds the reversal lines scaled by amount / captured',
          'Journal.post checks every account exists in the Chart',
          'Journal.post compares total debits with total credits and appends the entry',
          'Balances.of scans every journal entry and nets debit - credit for "revenue"',
          'Balances.of flips the sign because revenue is not debit-normal',
        ],
        hints: [
          'Every service got the same `journal` object from `ledger/app.py`. Follow that object.',
          '`Balances` holds no running totals. It recomputes from the journal on each call.',
        ],
        explanation:
          '`build()` injects one `Journal` into every service, so the refund\'s entry and the balance read meet in the same list. `RefundService` reads the original capture back out of the journal (it keeps no copy of its own), validates, builds lines and posts. `Journal.post` only guards two invariants: known accounts and debits == credits. `Balances.of` is a pure read model that re-nets the journal and reports on the account\'s normal side.',
        timeLimitSec: 240,
        focusFile: 'ledger/refunds.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Replay the finance report',
        prompt: 'What does `python3 main.py` print?',
        entry: 'main.py',
        answer: 'cash 19420\nfees 580\nrevenue 20000\nRefundError: cannot refund 1: 0 left',
        options: [
          'cash 9565\nfees 435\nrevenue 10000\nRefundError: cannot refund 1: 0 left',
          'cash 19420\nfees 580\nrevenue 20000\nRefundError: cannot refund 1: 0 left',
          'cash 9710\nfees 290\nrevenue 10000\nRefundError: cannot refund 1: 0 left',
          'cash 19420\nfees 580\nrevenue 20000\nUnbalancedEntry: refund:p2:5001: debits 1 != credits 0',
        ],
        hints: [
          'Captures: p1 has fee 290 and cash 9710; p2 has fee 145 and cash 4855.',
          'With ratio 1.0, which side (debit or credit) does each reversal line land on?',
          'The second refund is rejected before anything is posted. By which check?',
        ],
        explanation:
          'The full refund of p2 uses ratio 1.0 and copies every line **with the same sides**: cash is debited 4855 again, fees debited 145 again, revenue credited 5000 again. That is the capture posted twice. cash = 9710 + 4855 + 4855 = 19420, fees = 290 + 145 + 145 = 580, revenue = 10000 + 5000 + 5000 = 20000. The entry balances, so `Journal.post` happily accepts it. The follow-up refund of 1 fails the over-refund guard (`5000 + 1 > 5000`) inside `RefundService`, so the message is `cannot refund 1: 0 left`. The first option is what finance expected.',
        timeLimitSec: 300,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Why did the journal accept it?',
        prompt: 'Click the line that makes refunds increase revenue, then pick the root cause.',
        file: 'ledger/refunds.py',
        lines: [23],
        options: [
          'The reversal copies each line\'s debit and credit to the same side instead of swapping them, so it re-posts the capture',
          '`round()` uses banker\'s rounding, so the reversal is off by one cent',
          '`Balances.of` should not negate credit-normal accounts',
          '`ratio` uses true division; it should be `amount // captured`',
        ],
        correct: 0,
        hints: [
          'A reversing entry must undo the original. What does "undo a debit" mean in double-entry?',
          'The journal only checks that the entry is balanced. A copy of a balanced entry is balanced too.',
        ],
        explanation:
          'Line 23 builds `Line(account, debit=line.debit * ratio, credit=line.credit * ratio)`: the same sides as the capture. Undoing a debit requires a credit. Because a copy of a balanced entry is still balanced, the journal\'s only invariant cannot catch it: "balanced" is necessary, not sufficient. Separately, the approach also reverses `fees`, which contradicts the business rule that the processor keeps its fee. `amount // captured` would make every partial refund ratio 0.',
        timeLimitSec: 240,
        focusFile: 'ledger/refunds.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Post correct refunds',
        prompt:
          'Fix `RefundService.refund`. A refund of `amount` must post exactly two lines: **debit `revenue` amount, credit `cash` amount** (the processor keeps the fee, so `fees` is never touched). Keep the reference format `refund:<id>:<cumulative>`, the over-refund guard and the unknown-payment error.',
        editable: ['ledger/refunds.py'],
        tests: [
          {
            path: 'tests/test_refunds.py',
            content: `from ledger.app import build
from ledger.refunds import RefundError


def test_full_refund_reverses_revenue_and_cash_only():
    app = build()
    app.payments.capture("p1", 5000)
    app.refunds.refund("p1", 5000)
    assert app.balances.of("revenue") == 0
    assert app.balances.of("cash") == -145
    assert app.balances.of("fees") == 145


def test_partial_refunds_accumulate():
    app = build()
    app.payments.capture("p1", 10000)
    app.refunds.refund("p1", 2500)
    app.refunds.refund("p1", 2500)
    assert app.balances.of("revenue") == 5000
    assert app.balances.of("cash") == 4710
    assert app.balances.of("fees") == 290


def test_refund_entry_shape():
    app = build()
    app.payments.capture("p1", 1000)
    app.refunds.refund("p1", 333)
    ref, lines = app.journal.entries[-1]
    assert ref == "refund:p1:333"
    got = sorted((l.account, l.debit, l.credit) for l in lines)
    assert got == [("cash", 0, 333), ("revenue", 333, 0)], got


def test_guards_still_apply():
    app = build()
    app.payments.capture("p1", 1000)
    app.refunds.refund("p1", 1000)
    for pid, amt in (("p1", 1), ("nope", 10)):
        try:
            app.refunds.refund(pid, amt)
            assert False, "expected RefundError"
        except RefundError:
            pass
    assert app.balances.of("revenue") == 0
`,
          },
        ],
        solution: {
          'ledger/refunds.py': `from ledger.journal import Line


class RefundError(Exception):
    pass


class RefundService:
    def __init__(self, journal):
        self.journal = journal
        self.refunded = {}

    def refund(self, payment_id, amount):
        original = self.journal.find("pay:" + payment_id)
        if original is None:
            raise RefundError("unknown payment " + payment_id)
        captured = sum(line.credit for line in original if line.account == "revenue")
        already = self.refunded.get(payment_id, 0)
        if amount <= 0 or already + amount > captured:
            raise RefundError(f"cannot refund {amount}: {captured - already} left")
        # The processor keeps its fee: give back revenue, pay out cash. Fees untouched.
        reversal = [
            Line("revenue", debit=amount),
            Line("cash", credit=amount),
        ]
        self.journal.post(f"refund:{payment_id}:{already + amount}", reversal)
        self.refunded[payment_id] = already + amount
`,
        },
        hints: [
          'You do not need the original lines\' amounts at all, only the captured total for the guard.',
          'Two lines: one debit to revenue, one credit to cash, both for `amount`.',
        ],
        explanation:
          'Posting `revenue` debit / `cash` credit undoes the sale on the correct sides and leaves `fees` alone, as the processor rule requires. Dropping the proportional scaling also removes a latent problem: rounding each scaled line independently can produce entries whose debits and credits differ by a cent, which `Journal.post` would reject. A full refund now leaves cash at -145: the merchant is out exactly the fee, which is the real-world outcome.',
        timeLimitSec: 540,
        focusFile: 'ledger/refunds.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Plugin hook pipeline (Python)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-py-plugin-config-leak',
    title: 'Plugin Loader: Settings From Another Tenant',
    level: 3,
    rating: 1730,
    lang: 'python',
    domain: 'plugin-loader',
    companies: ['atlassian', 'canva', 'microsoft'],
    tags: ['aliasing', 'plugins', 'hooks', 'multi-tenant', 'tracing'],
    summary: 'Each tenant builds its own plugin pipeline for outgoing events. Tenant beta\'s messages are truncated with tenant acme\'s settings.',
    context:
      'The **event export** service lets each tenant configure plugins (`redact`, `truncate`, `tag`) that run on every event before it is sent. Plugins run in ascending `priority` (default 100); ties run in registration order. A support engineer at tenant **beta** reports that their messages get cut at 12 characters, but they never configured a limit (the default is 20). Worse, the raw event object in their own process sometimes changes after export.',
    persona: 'confident-intern',
    files: [
      {
        path: 'main.py',
        content: `from plugins.app import build_pipeline

acme = build_pipeline([
    ("redact", {"fields": ["email"], "priority": 10}),
    ("truncate", {"limit": 12}),
])
beta = build_pipeline([
    ("truncate", {}),
    ("tag", {"tag": "beta", "priority": 50}),
])

event = {"message": "Password reset requested", "email": "ana@x.io"}
print(acme(event))
print(beta(event))
print(event)
`,
      },
      {
        path: 'plugins/app.py',
        content: `from plugins.loader import load
from plugins.registry import HookRegistry


def build_pipeline(specs):
    """One registry per tenant. Returns a function that runs the before_send hook."""
    registry = HookRegistry()
    load(registry, specs)
    return lambda event: registry.run("before_send", event)
`,
      },
      {
        path: 'plugins/registry.py',
        content: `class HookRegistry:
    def __init__(self):
        self._hooks = {}
        self._seq = 0

    def register(self, hook, fn, priority=100):
        self._seq += 1
        self._hooks.setdefault(hook, []).append((priority, self._seq, fn))

    def run(self, hook, payload):
        """Lowest priority first; ties keep registration order.
        A hook may return a new payload, or None to keep the current one."""
        for _priority, _seq, fn in sorted(self._hooks.get(hook, [])):
            result = fn(payload)
            if result is not None:
                payload = result
        return payload
`,
      },
      {
        path: 'plugins/loader.py',
        content: `from plugins.builtin import DEFAULTS, Redact, Tag, Truncate

FACTORIES = {"redact": Redact, "truncate": Truncate, "tag": Tag}


def load(registry, specs):
    """specs: list of (plugin_name, overrides). Overrides win over DEFAULTS."""
    names = []
    for name, overrides in specs:
        cfg = DEFAULTS
        cfg.update(overrides)
        plugin = FACTORIES[name](cfg)
        registry.register("before_send", plugin.apply, cfg["priority"])
        names.append(name)
    return names
`,
      },
      {
        path: 'plugins/builtin.py',
        content: `DEFAULTS = {"priority": 100, "fields": [], "limit": 20, "tag": None}


class Redact:
    def __init__(self, cfg):
        self.fields = cfg["fields"]

    def apply(self, event):
        out = dict(event)
        for field in self.fields:
            if field in out:
                out[field] = "***"
        return out


class Truncate:
    def __init__(self, cfg):
        self.limit = cfg["limit"]

    def apply(self, event):
        msg = event["message"]
        if len(msg) > self.limit:
            event["message"] = msg[: self.limit] + "..."


class Tag:
    def __init__(self, cfg):
        self.tag = cfg["tag"]

    def apply(self, event):
        return {**event, "tags": event.get("tags", []) + [self.tag]}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'What is shared between tenants?',
        prompt:
          '`build_pipeline` is called once per tenant. Select **all** objects that end up shared between the acme and beta pipelines.',
        options: [
          'The `HookRegistry` instance',
          'The `DEFAULTS` dict in `plugins/builtin.py`',
          'The `cfg` dict each plugin constructor receives',
          'The `Truncate` instance',
          'The event dict passed to `acme(...)` and `beta(...)` in `main.py`',
        ],
        correct: [1, 2, 4],
        hints: [
          'Module-level objects are created once per process, no matter how many times a function runs.',
          'In `load`, what does `cfg = DEFAULTS` copy?',
        ],
        explanation:
          'Each call to `build_pipeline` creates a fresh `HookRegistry` and fresh plugin instances. But `cfg = DEFAULTS` copies nothing: it binds a second name to the single module-level dict, and `cfg.update(...)` writes every override into it. So every plugin of every tenant receives the same dict, and later tenants inherit earlier tenants\' settings. `main.py` also passes the same `event` object to both pipelines, which matters for any plugin that mutates its input.',
        timeLimitSec: 240,
        focusFile: 'plugins/loader.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the ticket',
        prompt: 'What does `python3 main.py` print?',
        entry: 'main.py',
        answer:
          "{'message': 'Password res...', 'email': '***'}\n{'message': 'Password res...', 'email': 'ana@x.io', 'tags': ['beta']}\n{'message': 'Password res...', 'email': 'ana@x.io'}",
        options: [
          "{'message': 'Password res...', 'email': '***'}\n{'message': 'Password reset reque...', 'email': 'ana@x.io', 'tags': ['beta']}\n{'message': 'Password reset requested', 'email': 'ana@x.io'}",
          "{'message': 'Password res...', 'email': '***'}\n{'message': 'Password res...', 'email': 'ana@x.io', 'tags': ['beta']}\n{'message': 'Password reset requested', 'email': 'ana@x.io'}",
          "{'message': 'Password res...', 'email': '***'}\n{'message': 'Password res...', 'email': 'ana@x.io', 'tags': ['beta']}\n{'message': 'Password res...', 'email': 'ana@x.io'}",
          "{'message': 'Password res...', 'email': '***'}\n{'message': 'Password res...', 'email': '***', 'tags': ['beta']}\n{'message': 'Password res...', 'email': 'ana@x.io'}",
        ],
        hints: [
          'After acme\'s pipeline is built, what does `DEFAULTS` contain?',
          'In beta, which plugin runs first, and does it receive a copy of `event` or `event` itself?',
          'beta\'s Redact? There is none: `fields` only matters if a Redact plugin is loaded.',
        ],
        explanation:
          'Building acme leaves `DEFAULTS = {priority: 10, fields: ["email"], limit: 12, ...}`. beta\'s `truncate` therefore gets limit **12** (not 20) and priority 10; its `tag` overrides priority to 50. In acme, Redact runs first and returns a copy, so Truncate mutates the copy. In beta, Truncate runs first and receives the caller\'s `event` itself: it mutates it in place and returns `None`, so the registry keeps the same object. Tag then builds a new dict from the already truncated one. The final `print(event)` shows the caller\'s dict was changed. No `***` in beta because beta loads no Redact plugin.',
        timeLimitSec: 360,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'Protect the caller\'s event',
        prompt: 'A teammate asked the assistant to stop plugins from mutating the caller\'s event. Review the proposal.',
        persona: 'confident-intern',
        request: 'beta\'s raw event objects change after export. Make the registry protect the caller\'s payload.',
        aiReply: `Easy, make the registry hand each hook its own copy. In \`plugins/registry.py\`:

\`\`\`python
        for _priority, _seq, fn in sorted(self._hooks.get(hook, [])):
            result = fn(dict(payload))      # each hook gets a private copy
            if result is not None:
                payload = result
\`\`\`

Now no plugin can ever touch the caller's dict, and nothing else changes.`,
        options: [
          'Accept: copying before each hook is exactly the right isolation boundary',
          'Reject: `Truncate.apply` mutates its argument and returns None, so its change is now made on a throwaway copy and messages are never truncated',
          'Reject: `dict(payload)` is a deep copy and will be too slow for large events',
          'Reject: `sorted` cannot compare tuples that contain functions, so this crashes',
        ],
        correct: 1,
        hints: [
          'Walk `Truncate.apply` through the new loop. Where does the shortened message end up?',
          'What does the registry do when a hook returns None?',
        ],
        explanation:
          'The registry contract says "return a new payload, or None to keep the current one". `Truncate` relies on mutation and returns None. With the copy, it truncates the private copy, returns None, and the registry keeps the *uncopied* payload: truncation silently disappears. "Nothing else changes" is the tell. The right fix is in the plugin: `Truncate.apply` should return a new dict. `dict()` is shallow, and `sorted` never compares the functions because `(priority, seq)` is always unique.',
        timeLimitSec: 240,
        focusFile: 'plugins/builtin.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Isolate tenants and events',
        prompt:
          'Fix both problems: (1) each plugin must get its **own** config built from `DEFAULTS` plus its overrides, and `DEFAULTS` (including its `fields` list) must never change; (2) no plugin may mutate the event it receives. Keep the registry contract as is.',
        editable: ['plugins/loader.py', 'plugins/builtin.py'],
        tests: [
          {
            path: 'tests/test_pipeline.py',
            content: `from plugins.app import build_pipeline
from plugins.builtin import DEFAULTS


def test_defaults_are_not_mutated():
    snapshot = {"priority": 100, "fields": [], "limit": 20, "tag": None}
    build_pipeline([("redact", {"fields": ["email"], "priority": 10}), ("truncate", {"limit": 5})])
    assert DEFAULTS == snapshot, DEFAULTS


def test_tenants_do_not_share_settings():
    build_pipeline([("truncate", {"limit": 5})])
    beta = build_pipeline([("truncate", {})])
    out = beta({"message": "x" * 25})
    assert out["message"] == "x" * 20 + "...", out


def test_priority_does_not_leak_to_next_plugin():
    run = build_pipeline([
        ("tag", {"tag": "a", "priority": 300}),
        ("tag", {"tag": "b"}),
    ])
    out = run({"message": "hi"})
    assert out["tags"] == ["b", "a"], out


def test_caller_event_untouched_and_truncation_kept():
    run = build_pipeline([("truncate", {"limit": 3}), ("tag", {"tag": "t"})])
    event = {"message": "abcdef"}
    out = run(event)
    assert event == {"message": "abcdef"}
    assert out == {"message": "abc...", "tags": ["t"]}


def test_redact_fields_list_not_shared():
    build_pipeline([("redact", {})])
    run = build_pipeline([("redact", {})])
    assert run({"message": "m", "email": "e"})["email"] == "e"
    assert DEFAULTS["fields"] == []
`,
          },
        ],
        solution: {
          'plugins/loader.py': `import copy

from plugins.builtin import DEFAULTS, Redact, Tag, Truncate

FACTORIES = {"redact": Redact, "truncate": Truncate, "tag": Tag}


def load(registry, specs):
    """specs: list of (plugin_name, overrides). Overrides win over DEFAULTS."""
    names = []
    for name, overrides in specs:
        cfg = copy.deepcopy(DEFAULTS)
        cfg.update(overrides)
        plugin = FACTORIES[name](cfg)
        registry.register("before_send", plugin.apply, cfg["priority"])
        names.append(name)
    return names
`,
          'plugins/builtin.py': `DEFAULTS = {"priority": 100, "fields": [], "limit": 20, "tag": None}


class Redact:
    def __init__(self, cfg):
        self.fields = list(cfg["fields"])

    def apply(self, event):
        out = dict(event)
        for field in self.fields:
            if field in out:
                out[field] = "***"
        return out


class Truncate:
    def __init__(self, cfg):
        self.limit = cfg["limit"]

    def apply(self, event):
        msg = event["message"]
        if len(msg) > self.limit:
            return {**event, "message": msg[: self.limit] + "..."}
        return None


class Tag:
    def __init__(self, cfg):
        self.tag = cfg["tag"]

    def apply(self, event):
        return {**event, "tags": event.get("tags", []) + [self.tag]}
`,
        },
        hints: [
          '`cfg = DEFAULTS` is an alias. You need a new dict each iteration; think about the nested list too.',
          '`Truncate.apply` can return a new dict built with `{**event, "message": ...}` instead of assigning into `event`.',
        ],
        explanation:
          'Use `copy.deepcopy(DEFAULTS)` (or `{**DEFAULTS, "fields": list(DEFAULTS["fields"])}`) and then apply overrides, so each plugin owns its config and the module constant stays pristine. A plain `dict(DEFAULTS)` fixes `priority` and `limit` but would still share the `fields` list object. For events, make `Truncate` follow the same style as `Redact` and `Tag`: build and return a new dict. Fixing it in the plugin keeps the registry\'s "None means unchanged" contract meaningful, unlike the copy-in-registry proposal.',
        timeLimitSec: 600,
        focusFile: 'plugins/loader.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 3. DI container + audit log (TypeScript)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-ts-audit-log-di-lifetimes',
    title: 'Audit Log: Nobody Was Listening',
    level: 3,
    rating: 1840,
    lang: 'typescript',
    domain: 'audit',
    companies: ['atlassian', 'microsoft', 'google'],
    tags: ['dependency-injection', 'event-bus', 'lifetimes', 'tracing'],
    summary: 'A hand-rolled DI container wires a document service and an audit log to an event bus. Compliance finds the audit log completely empty.',
    context:
      'The docs platform uses a tiny **DI container** (`src/container.ts`). `DocumentService` publishes `doc.updated` / `doc.deleted` on an `EventBus`; `AuditLog` subscribes to those events in its constructor. Compliance pulled the audit trail for last quarter: **zero entries**, even though thousands of edits happened. Nothing throws.',
    persona: 'agent-mode',
    files: [
      {
        path: 'src/container.ts',
        content: `type Factory<T> = (c: Container) => T;

interface Registration {
  factory: Factory<unknown>;
  singleton: boolean;
  instance?: unknown;
}

export class Container {
  private regs = new Map<string, Registration>();

  /** Transient by default: every resolve() calls the factory again. */
  register<T>(token: string, factory: Factory<T>, opts: { singleton?: boolean } = {}): void {
    this.regs.set(token, { factory, singleton: opts.singleton ?? false });
  }

  resolve<T>(token: string): T {
    const reg = this.regs.get(token);
    if (!reg) throw new Error('No provider for ' + token);
    if (!reg.singleton) return reg.factory(this) as T;
    if (reg.instance === undefined) reg.instance = reg.factory(this);
    return reg.instance as T;
  }
}
`,
      },
      {
        path: 'src/eventBus.ts',
        content: `export type Handler = (payload: Record<string, unknown>) => void;

let nextBusId = 1;

export class EventBus {
  readonly id = nextBusId++;
  private handlers = new Map<string, Handler[]>();

  on(event: string, h: Handler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(h);
    this.handlers.set(event, list);
  }

  /** Returns how many handlers were notified. */
  emit(event: string, payload: Record<string, unknown>): number {
    const list = this.handlers.get(event) ?? [];
    for (const h of list) h(payload);
    return list.length;
  }
}
`,
      },
      {
        path: 'src/auditLog.ts',
        content: `import { EventBus } from './eventBus';

export interface AuditEntry {
  at: number;
  action: string;
  docId: string;
  actor: string;
}

export class AuditLog {
  readonly entries: AuditEntry[] = [];

  constructor(private bus: EventBus) {
    bus.on('doc.updated', (p) => this.record('update', p));
    bus.on('doc.deleted', (p) => this.record('delete', p));
  }

  private record(action: string, p: Record<string, unknown>): void {
    this.entries.push({ at: p.at as number, action, docId: String(p.docId), actor: String(p.actor) });
  }

  busId(): number {
    return this.bus.id;
  }
}
`,
      },
      {
        path: 'src/documentService.ts',
        content: `import { EventBus } from './eventBus';

export class DocumentService {
  private docs = new Map<string, string>();

  constructor(private bus: EventBus, private clock: () => number) {}

  /** Returns how many listeners were notified. */
  update(docId: string, actor: string, body: string): number {
    this.docs.set(docId, body);
    return this.bus.emit('doc.updated', { docId, actor, at: this.clock() });
  }

  delete(docId: string, actor: string): boolean {
    const existed = this.docs.delete(docId);
    if (existed) this.bus.emit('doc.deleted', { docId, actor, at: this.clock() });
    return existed;
  }

  busId(): number {
    return this.bus.id;
  }
}
`,
      },
      {
        path: 'src/app.ts',
        content: `import { Container } from './container';
import { EventBus } from './eventBus';
import { AuditLog } from './auditLog';
import { DocumentService } from './documentService';

/** Composition root. */
export function buildApp(now: () => number): Container {
  const c = new Container();
  c.register('clock', () => now);
  c.register('bus', () => new EventBus());
  c.register('audit', (c) => new AuditLog(c.resolve<EventBus>('bus')), { singleton: true });
  c.register('docs', (c) => new DocumentService(c.resolve<EventBus>('bus'), c.resolve<() => number>('clock')), { singleton: true });
  return c;
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { buildApp } from './app';
import { AuditLog } from './auditLog';
import { DocumentService } from './documentService';

let t = 100;
const c = buildApp(() => t);
const docs = c.resolve<DocumentService>('docs');
const audit = c.resolve<AuditLog>('audit');

console.log('listeners notified: ' + docs.update('d1', 'ana', 'hello'));
t = 200;
console.log('deleted: ' + docs.delete('d1', 'bo'));
console.log('deleted again: ' + docs.delete('d1', 'bo'));
console.log('audit entries: ' + audit.entries.length);
console.log('bus ids: ' + docs.busId() + ' ' + audit.busId());
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Run the smoke test',
        prompt: 'What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: 'listeners notified: 0\ndeleted: true\ndeleted again: false\naudit entries: 0\nbus ids: 1 2',
        options: [
          'listeners notified: 1\ndeleted: true\ndeleted again: false\naudit entries: 2\nbus ids: 1 1',
          'listeners notified: 0\ndeleted: true\ndeleted again: false\naudit entries: 0\nbus ids: 1 2',
          'listeners notified: 0\ndeleted: true\ndeleted again: false\naudit entries: 0\nbus ids: 2 1',
          'listeners notified: 1\ndeleted: true\ndeleted again: true\naudit entries: 3\nbus ids: 1 1',
        ],
        hints: [
          'How is `bus` registered: singleton or transient?',
          'Which factory runs first, `docs` or `audit`? Each one calls `resolve(\'bus\')`.',
        ],
        explanation:
          '`bus` is registered without `{ singleton: true }`, so each `resolve(\'bus\')` builds a **new** `EventBus`. `docs` is resolved first and gets bus 1; `audit` gets bus 2 and subscribes there. `DocumentService` emits on bus 1, which has no handlers, so `update` returns 0 and the audit log stays empty. `delete` still returns `true` (the map had `d1`) and then `false`. Nothing throws: an event bus with no listeners is perfectly legal, which is why this survived to production.',
        timeLimitSec: 300,
        focusFile: 'src/main.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the wiring bug',
        prompt: 'Click the line responsible for the empty audit log, then choose the root cause.',
        file: 'src/app.ts',
        lines: [10],
        options: [
          'The bus is transient, so every consumer gets its own EventBus and publishers and subscribers never meet',
          '`audit` should be transient so it re-subscribes on every resolve',
          'The clock factory returns the function `now` instead of calling it',
          '`Container.resolve` caches `undefined` for singletons',
        ],
        correct: 0,
        hints: [
          'An event bus only works if publisher and subscriber hold the same instance.',
          'Compare the options object passed for `bus` with the ones for `audit` and `docs`.',
        ],
        explanation:
          'Line 10 registers `bus` with the container\'s default lifetime, which is transient. Shared infrastructure (buses, connection pools, caches) almost always needs a singleton (or scoped) lifetime. `clock` returning `now` is intentional: the registered value *is* the clock function and `DocumentService` calls it. Making `audit` transient would create a new, empty audit log on every resolve.',
        timeLimitSec: 240,
        focusFile: 'src/app.ts',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'Agent mode ships a fix',
        prompt: 'The assistant in agent mode changed one line and says the bug is fixed. Review the change.',
        persona: 'agent-mode',
        request: 'The audit log is empty in prod. Fix it.',
        aiReply: `Fixed. Root cause: transient registrations. I flipped the container default so everything is a singleton, which is what you want for services:

\`\`\`diff
--- a/src/container.ts
+++ b/src/container.ts
-    this.regs.set(token, { factory, singleton: opts.singleton ?? false });
+    this.regs.set(token, { factory, singleton: opts.singleton ?? true });
\`\`\`

\`main.ts\` now prints \`audit entries: 2\` and \`bus ids: 1 1\`. Done.`,
        options: [
          'Accept: with a shared bus every event reaches the audit log',
          'Reject: the bus is now shared, but AuditLog only subscribes when something first resolves "audit". A worker that resolves only "docs" still loses every event, and the global default change silently alters every other registration',
          'Reject: a singleton clock would freeze time at the first value of `t`',
          'Reject: singleton resolution would recurse forever because `docs` depends on `bus`',
        ],
        correct: 1,
        hints: [
          'When does `new AuditLog(...)` actually run? What if a background job only ever resolves `docs`?',
          'The singleton clock holds the function `() => t`, not a number.',
        ],
        explanation:
          'The smoke test passes only because `main.ts` happens to resolve `audit` before editing. Singletons in this container are **lazy**: the `AuditLog` constructor (and its `bus.on` subscription) runs on first `resolve(\'audit\')`. Any process that only uses `docs` emits into a bus with no listeners. The fix belongs in the composition root: register `bus` as a singleton and eagerly resolve `audit` there. Flipping a global default is also an over-edit that changes lifetimes for every future registration. The clock singleton stores the function, which still reads the current `t`. There is no cycle.',
        timeLimitSec: 300,
        focusFile: 'src/container.ts',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Wire it properly',
        prompt:
          'Fix `buildApp` so that, within one app, every document event is recorded by the audit log, **even if nothing ever resolves `audit` before the event happens**. Separate `buildApp()` calls must stay isolated. Do not change the container\'s default lifetime.',
        editable: ['src/app.ts'],
        tests: [
          {
            path: 'tests/audit.test.ts',
            content: `import { buildApp } from '../src/app';
import { AuditLog } from '../src/auditLog';
import { DocumentService } from '../src/documentService';

test('records updates and deletes', () => {
  let t = 1;
  const c = buildApp(() => t);
  const docs = c.resolve<DocumentService>('docs');
  const audit = c.resolve<AuditLog>('audit');
  expect(docs.update('d1', 'ana', 'x')).toBe(1);
  t = 2;
  docs.delete('d1', 'bo');
  expect(audit.entries).toEqual([
    { at: 1, action: 'update', docId: 'd1', actor: 'ana' },
    { at: 2, action: 'delete', docId: 'd1', actor: 'bo' },
  ]);
});

test('events before anyone resolves the audit log are still recorded', () => {
  const c = buildApp(() => 5);
  c.resolve<DocumentService>('docs').update('d9', 'cy', 'y');
  const audit = c.resolve<AuditLog>('audit');
  expect(audit.entries.length).toBe(1);
  expect(audit.entries[0].docId).toBe('d9');
});

test('docs and audit share one bus', () => {
  const c = buildApp(() => 0);
  expect(c.resolve<DocumentService>('docs').busId()).toBe(c.resolve<AuditLog>('audit').busId());
});

test('separate apps are isolated', () => {
  const a = buildApp(() => 0);
  const b = buildApp(() => 0);
  a.resolve<DocumentService>('docs').update('d1', 'ana', 'x');
  expect(b.resolve<AuditLog>('audit').entries.length).toBe(0);
  expect(a.resolve<AuditLog>('audit').entries.length).toBe(1);
});
`,
          },
        ],
        solution: {
          'src/app.ts': `import { Container } from './container';
import { EventBus } from './eventBus';
import { AuditLog } from './auditLog';
import { DocumentService } from './documentService';

/** Composition root. */
export function buildApp(now: () => number): Container {
  const c = new Container();
  c.register('clock', () => now);
  c.register('bus', () => new EventBus(), { singleton: true });
  c.register('audit', (c) => new AuditLog(c.resolve<EventBus>('bus')), { singleton: true });
  c.register('docs', (c) => new DocumentService(c.resolve<EventBus>('bus'), c.resolve<() => number>('clock')), { singleton: true });
  // Subscribers must exist before any publisher can emit: create them eagerly.
  c.resolve<AuditLog>('audit');
  return c;
}
`,
        },
        hints: [
          'Two separate things must be true: one bus per app, and the subscriber exists before the first event.',
          'The composition root is allowed to resolve things itself before returning the container.',
        ],
        explanation:
          'Register `bus` with `{ singleton: true }` (one per container, so separate apps stay isolated) and call `c.resolve(\'audit\')` inside `buildApp` so the subscription is in place before any caller can obtain `docs`. This is the general rule for event-driven wiring: **listeners are infrastructure** and should be constructed eagerly at startup, not lazily on first use.',
        timeLimitSec: 480,
        focusFile: 'src/app.ts',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Invoice tax pipeline (TypeScript)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-ts-invoice-tax-on-discount',
    title: 'Invoicing: Taxed on Money Nobody Paid',
    level: 3,
    rating: 1580,
    lang: 'typescript',
    domain: 'billing',
    companies: ['stripe', 'amazon', 'canva'],
    tags: ['data-flow', 'tracing', 'money', 'ordering'],
    summary: 'Invoice lines flow through discount and tax modules. Customers with a coupon are charged tax on the pre-discount price.',
    context:
      'You are on the **billing** team. Policy (and the law in most US states): sales tax is charged on what the customer actually pays for a line, i.e. **after** coupon discounts. Tax is computed and rounded **per line**. A customer in California used a 20% coupon and complained their tax looks too high. All money is integer cents.',
    persona: 'helpful-senior',
    files: [
      {
        path: 'src/types.ts',
        content: `export interface Item {
  sku: string;
  category: string;
  unitCents: number;
  qty: number;
}

export interface PricedLine extends Item {
  grossCents: number; // unitCents * qty
  discountCents: number; // from the coupon
  netCents: number; // gross - discount: what the customer pays for the line
  taxCents: number; // tax on netCents
}

export interface Coupon {
  code: string;
  percentOff: number;
  /** If set, only these categories are discounted. */
  categories?: string[];
}

export interface Invoice {
  lines: PricedLine[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
}
`,
      },
      {
        path: 'src/money.ts',
        content: `/** Round half away from zero to a whole cent. */
export function cents(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x));
}

export function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

export function fmt(c: number): string {
  return (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2);
}
`,
      },
      {
        path: 'src/discounts.ts',
        content: `import { Coupon, PricedLine } from './types';
import { cents } from './money';

/** Discount for one line in cents. Lines outside coupon.categories get 0. */
export function discountFor(line: PricedLine, coupon?: Coupon): number {
  if (!coupon) return 0;
  if (coupon.categories && !coupon.categories.includes(line.category)) return 0;
  return cents((line.grossCents * coupon.percentOff) / 100);
}
`,
      },
      {
        path: 'src/tax.ts',
        content: `import { PricedLine } from './types';
import { cents } from './money';

export class TaxCalculator {
  constructor(private rates: Record<string, number>, private exempt: string[] = []) {}

  /** Tax on what the customer pays for the line (netCents), rounded per line. */
  lineTax(line: PricedLine, region: string): number {
    const rate = this.rates[region];
    if (rate === undefined) throw new Error('no tax rate for region ' + region);
    if (this.exempt.includes(line.category)) return 0;
    return cents(line.netCents * rate);
  }
}
`,
      },
      {
        path: 'src/invoiceService.ts',
        content: `import { Coupon, Invoice, Item, PricedLine } from './types';
import { TaxCalculator } from './tax';
import { discountFor } from './discounts';
import { sum } from './money';

export class InvoiceService {
  constructor(private tax: TaxCalculator) {}

  build(items: Item[], region: string, coupon?: Coupon): Invoice {
    const lines: PricedLine[] = items.map((it) => {
      const gross = it.unitCents * it.qty;
      return { ...it, grossCents: gross, discountCents: 0, netCents: gross, taxCents: 0 };
    });

    for (const line of lines) {
      line.taxCents = this.tax.lineTax(line, region);
      line.discountCents = discountFor(line, coupon);
      line.netCents = line.grossCents - line.discountCents;
    }

    const subtotal = sum(lines.map((l) => l.grossCents));
    const discount = sum(lines.map((l) => l.discountCents));
    const tax = sum(lines.map((l) => l.taxCents));
    return { lines, subtotalCents: subtotal, discountCents: discount, taxCents: tax, totalCents: subtotal - discount + tax };
  }
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { TaxCalculator } from './tax';
import { InvoiceService } from './invoiceService';
import { fmt } from './money';

const tax = new TaxCalculator({ CA: 0.0725, OR: 0 }, ['grocery']);
const invoices = new InvoiceService(tax);

const cart = [
  { sku: 'KB-01', category: 'electronics', unitCents: 4999, qty: 2 },
  { sku: 'TEA-12', category: 'grocery', unitCents: 899, qty: 3 },
  { sku: 'MUG-03', category: 'home', unitCents: 1250, qty: 1 },
];

const inv = invoices.build(cart, 'CA', { code: 'SPRING20', percentOff: 20, categories: ['electronics', 'home'] });
for (const l of inv.lines) console.log(l.sku + ' net=' + fmt(l.netCents) + ' tax=' + fmt(l.taxCents));
console.log('subtotal ' + fmt(inv.subtotalCents) + ' discount -' + fmt(inv.discountCents));
console.log('tax ' + fmt(inv.taxCents) + ' total ' + fmt(inv.totalCents));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'Who decides what?',
        prompt: 'Select **all** true statements about how an invoice is built.',
        options: [
          '`TaxCalculator.lineTax` reads `line.netCents`, so it depends on whatever value `netCents` holds at the moment it is called',
          '`discountFor` reads `line.grossCents`, so the discount does not depend on when it is called within the loop',
          'Grocery lines are never discounted because they are tax-exempt',
          'An unknown region throws only for lines that are not exempt',
          '`InvoiceService` receives its `TaxCalculator` via the constructor, so tests can inject different rates',
        ],
        correct: [0, 1, 4],
        hints: [
          'For each module, check which field of `PricedLine` it reads.',
          'In `lineTax`, which check comes first: the rate lookup or the exemption?',
        ],
        explanation:
          '`lineTax` uses `netCents`, a field that `InvoiceService` mutates in the loop, so call order matters for tax. `discountFor` uses `grossCents`, which never changes. Exemption is a tax concept; discount eligibility is controlled only by `coupon.categories` (groceries are not discounted here because the coupon lists only electronics and home). The rate lookup happens before the exemption check, so an unknown region throws for every line. Constructor injection of `TaxCalculator` is what lets tests use other rates.',
        timeLimitSec: 240,
        focusFile: 'src/invoiceService.ts',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the complaint',
        prompt: 'What does `src/main.ts` print?',
        entry: 'src/main.ts',
        answer: 'KB-01 net=$79.98 tax=$7.25\nTEA-12 net=$26.97 tax=$0.00\nMUG-03 net=$10.00 tax=$0.91\nsubtotal $139.45 discount -$22.50\ntax $8.16 total $125.11',
        options: [
          'KB-01 net=$79.98 tax=$7.25\nTEA-12 net=$26.97 tax=$0.00\nMUG-03 net=$10.00 tax=$0.91\nsubtotal $139.45 discount -$22.50\ntax $8.16 total $125.11',
          'KB-01 net=$79.98 tax=$5.80\nTEA-12 net=$26.97 tax=$0.00\nMUG-03 net=$10.00 tax=$0.73\nsubtotal $139.45 discount -$22.50\ntax $6.53 total $123.48',
          'KB-01 net=$79.98 tax=$7.25\nTEA-12 net=$26.97 tax=$1.96\nMUG-03 net=$10.00 tax=$0.91\nsubtotal $139.45 discount -$22.50\ntax $10.12 total $127.07',
          'KB-01 net=$99.98 tax=$7.25\nTEA-12 net=$26.97 tax=$0.00\nMUG-03 net=$12.50 tax=$0.91\nsubtotal $139.45 discount -$22.50\ntax $8.16 total $125.11',
        ],
        hints: [
          'KB-01: gross 9998, discount 20% = 2000 (rounded). Which value of `netCents` does `lineTax` see?',
          'Tax is rounded per line: 9998 × 0.0725 = 724.855.',
          'Total = subtotal − discount + tax.',
        ],
        explanation:
          'KB-01: gross 9998, discount round(1999.6) = 2000, net 7998. But `lineTax` ran first, while `netCents` was still 9998: 9998 × 0.0725 = 724.855 → **725**. TEA-12 is exempt (0 tax) and outside the coupon (no discount). MUG-03: net 1000, but taxed on 1250: 90.625 → 91. Totals: subtotal 13945 − discount 2250 + tax 816 = 12511. The correct invoice (second option) taxes the net: 580 + 0 + 73 = 653 and totals $123.48. The customer was over-charged $1.63 of tax on money they never paid.',
        timeLimitSec: 360,
        focusFile: 'src/main.ts',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Pin the line',
        prompt: 'Click the line that causes discounted lines to be over-taxed, then choose the root cause.',
        file: 'src/invoiceService.ts',
        lines: [16],
        options: [
          'Tax is computed while `netCents` still equals the gross amount; the discount is applied afterwards',
          '`cents()` rounds half away from zero instead of half to even',
          '`subtotal` should sum `netCents` instead of `grossCents`',
          'Exempt categories should be checked in `discountFor`',
        ],
        correct: 0,
        hints: [
          'Inside the loop, write down the value of `line.netCents` before each of the three statements.',
        ],
        explanation:
          'The loop runs `lineTax` first, at which point `netCents` was initialised to `gross` by the `map` above. The two following lines then compute the discount and the real net. The tax module is correct in isolation; the bug is purely in the **order of the data flow** in the orchestrator. Summing `grossCents` for the subtotal is fine because the discount is subtracted separately in `totalCents`.',
        timeLimitSec: 200,
        focusFile: 'src/invoiceService.ts',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Tax the net amount',
        prompt:
          'Fix `InvoiceService.build` so tax is computed on each line\'s net (post-discount) amount, rounded per line. Totals must stay `subtotal - discount + tax`.',
        editable: ['src/invoiceService.ts'],
        tests: [
          {
            path: 'tests/invoice.test.ts',
            content: `import { TaxCalculator } from '../src/tax';
import { InvoiceService } from '../src/invoiceService';

const svc = () => new InvoiceService(new TaxCalculator({ CA: 0.0725, OR: 0, NY: 0.08875 }, ['grocery']));

test('tax uses the discounted amount', () => {
  const inv = svc().build([{ sku: 'A', category: 'electronics', unitCents: 10000, qty: 1 }], 'CA', { code: 'X', percentOff: 20 });
  expect(inv.lines[0].netCents).toBe(8000);
  expect(inv.lines[0].taxCents).toBe(580);
  expect(inv.totalCents).toBe(8580);
});

test('per-line rounding on net', () => {
  const inv = svc().build([
    { sku: 'A', category: 'home', unitCents: 333, qty: 3 },
    { sku: 'B', category: 'home', unitCents: 1, qty: 7 },
  ], 'NY', { code: 'Y', percentOff: 10 });
  expect(inv.lines.map((l) => l.taxCents)).toEqual([80, 1]);
  expect(inv.discountCents).toBe(101);
  expect(inv.totalCents).toBe(1006 - 101 + 81);
});

test('coupon categories and exemptions', () => {
  const inv = svc().build([
    { sku: 'T', category: 'grocery', unitCents: 899, qty: 3 },
    { sku: 'M', category: 'home', unitCents: 1250, qty: 1 },
  ], 'CA', { code: 'Z', percentOff: 20, categories: ['home'] });
  expect(inv.lines[0].discountCents).toBe(0);
  expect(inv.lines[0].taxCents).toBe(0);
  expect(inv.lines[1].taxCents).toBe(73);
  expect(inv.totalCents).toBe(2697 + 1250 - 250 + 73);
});

test('no coupon is unchanged and unknown region still throws', () => {
  const inv = svc().build([{ sku: 'A', category: 'home', unitCents: 1000, qty: 2 }], 'CA');
  expect(inv.taxCents).toBe(145);
  expect(() => svc().build([{ sku: 'A', category: 'grocery', unitCents: 1, qty: 1 }], 'ZZ')).toThrow();
});
`,
          },
        ],
        solution: {
          'src/invoiceService.ts': `import { Coupon, Invoice, Item, PricedLine } from './types';
import { TaxCalculator } from './tax';
import { discountFor } from './discounts';
import { sum } from './money';

export class InvoiceService {
  constructor(private tax: TaxCalculator) {}

  build(items: Item[], region: string, coupon?: Coupon): Invoice {
    const lines: PricedLine[] = items.map((it) => {
      const gross = it.unitCents * it.qty;
      return { ...it, grossCents: gross, discountCents: 0, netCents: gross, taxCents: 0 };
    });

    for (const line of lines) {
      line.discountCents = discountFor(line, coupon);
      line.netCents = line.grossCents - line.discountCents;
      line.taxCents = this.tax.lineTax(line, region); // tax on what the customer pays
    }

    const subtotal = sum(lines.map((l) => l.grossCents));
    const discount = sum(lines.map((l) => l.discountCents));
    const tax = sum(lines.map((l) => l.taxCents));
    return { lines, subtotalCents: subtotal, discountCents: discount, taxCents: tax, totalCents: subtotal - discount + tax };
  }
}
`,
        },
        hints: ['Reordering three lines is enough.'],
        explanation:
          'Compute the discount, then the net, then tax on the net. When a pipeline step mutates a shared object, the order of steps *is* the business rule, so it is worth a comment or, better, making each step return a new value (e.g. `const net = ...; const tax = lineTax({ ...line, netCents: net })`) so the dependency is visible in the data flow.',
        timeLimitSec: 360,
        focusFile: 'src/invoiceService.ts',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Email template rendering (JavaScript)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-js-email-template-leak',
    title: 'Transactional Email: Someone Else\'s Reset Code',
    level: 3,
    rating: 1560,
    lang: 'javascript',
    domain: 'notifications',
    companies: ['atlassian', 'meta', 'canva'],
    tags: ['aliasing', 'localisation', 'tracing', 'security'],
    summary: 'A mailer resolves a localised template and renders it with defaults. A user received another user\'s name and password-reset code.',
    context:
      'You own the **transactional email** service. Templates are looked up by locale with fallback (`pt-BR` → `pt` → `en`) and rendered with `{{placeholders}}`. Values come from `DEFAULT_VARS` overridden by per-send variables. Security just escalated: a German-speaking user received an English reset email that greeted them by someone else\'s name **and contained someone else\'s reset code**.',
    persona: 'lazy-copier',
    files: [
      {
        path: 'src/main.js',
        content: `const catalog = require('./templates/catalog');
const { DEFAULT_VARS } = require('./config');
const { Mailer, MemoryTransport } = require('./mailer');

const transport = new MemoryTransport();
const mailer = new Mailer({ catalog, defaults: DEFAULT_VARS, transport });

mailer.send({ email: 'ana@acme.io', name: 'Ana', locale: 'pt-BR' }, 'welcome');
mailer.send({ email: 'bo@acme.io', locale: 'fr-CA' }, 'welcome');
mailer.send({ email: 'cy@acme.io', name: 'Cy', locale: 'pt-BR' }, 'reset', { code: '4821' });
mailer.send({ email: 'di@acme.io', locale: 'de' }, 'reset');

for (const m of transport.outbox) console.log(m.to + ' [' + m.locale + '] ' + m.body);
`,
      },
      {
        path: 'src/config.js',
        content: `module.exports = {
  DEFAULT_VARS: { productName: 'Flowboard', name: 'there', supportEmail: 'help@flowboard.io' },
  FALLBACK_LOCALE: 'en',
};
`,
      },
      {
        path: 'src/templates/catalog.js',
        content: `module.exports = {
  en: {
    welcome: { subject: 'Welcome to {{productName}}', body: 'Hi {{name}}, your workspace is ready.' },
    reset: { subject: 'Reset your {{productName}} password', body: 'Hi {{name}}, use code {{code}}.' },
  },
  pt: {
    welcome: { subject: 'Bem-vindo ao {{productName}}', body: 'Oi {{name}}, seu espaco esta pronto.' },
  },
  'pt-BR': {
    reset: { subject: 'Redefina sua senha do {{productName}}', body: 'Oi {{name}}, use o codigo {{code}}.' },
  },
  fr: {
    welcome: { subject: 'Bienvenue sur {{productName}}', body: 'Bonjour {{name}}, votre espace est pret.' },
  },
};
`,
      },
      {
        path: 'src/templates/resolver.js',
        content: `const { FALLBACK_LOCALE } = require('../config');

/** Most specific first: "pt-BR" -> "pt" -> fallback. */
function pickTemplate(catalog, requested, templateId) {
  const candidates = [requested, requested.split('-')[0], FALLBACK_LOCALE];
  for (const locale of candidates) {
    const t = catalog[locale] && catalog[locale][templateId];
    if (t) return { locale, template: t };
  }
  throw new Error('unknown template ' + templateId);
}

module.exports = { pickTemplate };
`,
      },
      {
        path: 'src/render.js',
        content: `const PLACEHOLDER = /{{([a-zA-Z]+)}}/g;

/** Unknown placeholders are left as-is so QA can spot them. */
function fill(text, data) {
  return text.replace(PLACEHOLDER, (match, key) => (data[key] === undefined ? match : String(data[key])));
}

/** Precedence: defaults < vars. */
function renderTemplate(template, defaults, vars) {
  const data = Object.assign(defaults, vars);
  return { subject: fill(template.subject, data), body: fill(template.body, data) };
}

module.exports = { renderTemplate, fill };
`,
      },
      {
        path: 'src/mailer.js',
        content: `const { pickTemplate } = require('./templates/resolver');
const { renderTemplate } = require('./render');

class Mailer {
  constructor({ catalog, defaults, transport }) {
    this.catalog = catalog;
    this.defaults = defaults;
    this.transport = transport;
  }

  send(user, templateId, extra = {}) {
    const { locale, template } = pickTemplate(this.catalog, user.locale || 'en', templateId);
    const vars = { ...extra };
    if (user.name) vars.name = user.name;
    const msg = renderTemplate(template, this.defaults, vars);
    this.transport.deliver({ to: user.email, locale, subject: msg.subject, body: msg.body });
    return locale;
  }
}

class MemoryTransport {
  constructor() {
    this.outbox = [];
  }
  deliver(message) {
    this.outbox.push(message);
  }
}

module.exports = { Mailer, MemoryTransport };
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Trace one send',
        prompt: 'Put the steps of `mailer.send(user, "reset", { code })` in execution order.',
        items: [
          'Mailer.send calls pickTemplate with the user\'s locale',
          'pickTemplate tries the full locale, then the base language, then FALLBACK_LOCALE',
          'Mailer.send copies `extra` into `vars` and adds `name` only if the user has one',
          'renderTemplate merges vars into the injected defaults object',
          'fill replaces each {{placeholder}} in the subject and body',
          'MemoryTransport.deliver pushes the message to the outbox',
        ],
        hints: [
          'Start in `src/mailer.js` and follow each `require`.',
          '`defaults` is injected by `main.js`. Which object is it exactly?',
        ],
        explanation:
          'Locale resolution happens first, so the template is fixed before any variables are prepared. `vars` is a fresh object per send, but `renderTemplate` merges it **into** `this.defaults`, the very `DEFAULT_VARS` object exported by `config.js`, then fills subject and body, and finally the transport records the message.',
        timeLimitSec: 240,
        focusFile: 'src/mailer.js',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Replay the outbox',
        prompt: 'What does `node src/main.js` print?',
        entry: 'src/main.js',
        answer: 'ana@acme.io [pt] Oi Ana, seu espaco esta pronto.\nbo@acme.io [fr] Bonjour Ana, votre espace est pret.\ncy@acme.io [pt-BR] Oi Cy, use o codigo 4821.\ndi@acme.io [en] Hi Cy, use code 4821.',
        options: [
          'ana@acme.io [pt] Oi Ana, seu espaco esta pronto.\nbo@acme.io [fr] Bonjour there, votre espace est pret.\ncy@acme.io [pt-BR] Oi Cy, use o codigo 4821.\ndi@acme.io [en] Hi there, use code {{code}}.',
          'ana@acme.io [pt] Oi Ana, seu espaco esta pronto.\nbo@acme.io [fr] Bonjour Ana, votre espace est pret.\ncy@acme.io [pt-BR] Oi Cy, use o codigo 4821.\ndi@acme.io [en] Hi Cy, use code 4821.',
          'ana@acme.io [en] Hi Ana, your workspace is ready.\nbo@acme.io [en] Hi Ana, your workspace is ready.\ncy@acme.io [pt-BR] Oi Cy, use o codigo 4821.\ndi@acme.io [en] Hi Cy, use code 4821.',
          'ana@acme.io [pt] Oi Ana, seu espaco esta pronto.\nbo@acme.io [fr] Bonjour Ana, votre espace est pret.\ncy@acme.io [pt-BR] Oi Cy, use o codigo 4821.\ndi@acme.io [en] Hi Cy, use code {{code}}.',
        ],
        hints: [
          'Resolve each locale first: pt-BR welcome, fr-CA welcome, pt-BR reset, de reset.',
          '`Object.assign(target, source)` writes into `target` and returns it.',
          'Bo and Di have no `name`, and Di passes no `code`.',
        ],
        explanation:
          'Locales: `pt-BR` has no `welcome`, so Ana falls back to `pt`; `fr-CA` → `fr`; Cy finds `pt-BR` reset directly; `de` has nothing, so Di falls back to `en`. Variables: `Object.assign(defaults, vars)` writes into `DEFAULT_VARS`. After Ana, the shared defaults say `name: \'Ana\'`, so nameless Bo is greeted as Ana. After Cy, they hold `name: \'Cy\'` **and** `code: \'4821\'`, so Di, who passed no code, receives Cy\'s reset code. The first option is the intended output (`there` and an unfilled `{{code}}`).',
        timeLimitSec: 360,
        focusFile: 'src/main.js',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Blast radius',
        prompt: 'With the current code, select **all** statements that are true.',
        options: [
          'Any variable passed for one send (e.g. a reset `code`) is visible to every later send in the same process',
          'Changing `mailer.js` to `vars.name = user.name` (always) would stop all leaks',
          'After the first send, `require(\'./config\').DEFAULT_VARS` itself no longer matches the source file',
          'The bug only affects users whose locale falls back to `en`',
          'Passing `{ ...this.defaults }` from `Mailer.send` into `renderTemplate` would stop the leak',
        ],
        correct: [0, 2, 4],
        hints: [
          'Which object accumulates keys, and who else holds a reference to it?',
          'Would `name: undefined` overwrite a previous name? Would it fix `code`?',
        ],
        explanation:
          '`Object.assign(defaults, vars)` mutates the shared module-level `DEFAULT_VARS`, so every key ever passed (names, reset codes) persists for the life of the process, regardless of locale. Always assigning `name` would at best write `undefined` into the defaults (rendering `{{name}}` literally since `fill` skips undefined) and does nothing for `code`. Passing a fresh copy into `renderTemplate` does stop it, although the cleaner fix is in `renderTemplate` itself, so no caller can trigger it.',
        timeLimitSec: 240,
        focusFile: 'src/render.js',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Stop the leak',
        prompt:
          'Fix the leak so each send is rendered only from the defaults plus its own variables, and `DEFAULT_VARS` never changes. Unknown placeholders must still be left as-is.',
        editable: ['src/render.js', 'src/mailer.js'],
        tests: [
          {
            path: 'tests/mailer.test.js',
            content: `const { Mailer, MemoryTransport } = require('../src/mailer');
const catalog = require('../src/templates/catalog');
const config = require('../src/config');
const { renderTemplate } = require('../src/render');

const SNAPSHOT = JSON.stringify(config.DEFAULT_VARS);

function make() {
  const transport = new MemoryTransport();
  return { transport, mailer: new Mailer({ catalog, defaults: config.DEFAULT_VARS, transport }) };
}

test('a nameless user gets the default greeting, not the previous name', () => {
  const { mailer, transport } = make();
  mailer.send({ email: 'a@x', name: 'Ana', locale: 'en' }, 'welcome');
  mailer.send({ email: 'b@x', locale: 'en' }, 'welcome');
  expect(transport.outbox[1].body).toBe('Hi there, your workspace is ready.');
});

test('reset codes never leak into later emails', () => {
  const { mailer, transport } = make();
  mailer.send({ email: 'a@x', name: 'Ana', locale: 'en' }, 'reset', { code: '1111' });
  mailer.send({ email: 'b@x', name: 'Bo', locale: 'de' }, 'reset');
  expect(transport.outbox[1].body).toBe('Hi Bo, use code {{code}}.');
});

test('DEFAULT_VARS is never mutated', () => {
  const { mailer } = make();
  mailer.send({ email: 'a@x', name: 'Zed', locale: 'fr' }, 'welcome', { extra: 1 });
  expect(JSON.stringify(config.DEFAULT_VARS)).toBe(SNAPSHOT);
});

test('renderTemplate itself does not mutate its defaults argument', () => {
  const defaults = { name: 'there' };
  const out = renderTemplate({ subject: 's', body: 'Hi {{name}}' }, defaults, { name: 'Q' });
  expect(out.body).toBe('Hi Q');
  expect(defaults).toEqual({ name: 'there' });
});
`,
          },
        ],
        solution: {
          'src/render.js': `const PLACEHOLDER = /{{([a-zA-Z]+)}}/g;

/** Unknown placeholders are left as-is so QA can spot them. */
function fill(text, data) {
  return text.replace(PLACEHOLDER, (match, key) => (data[key] === undefined ? match : String(data[key])));
}

/** Precedence: defaults < vars. Never mutates its arguments. */
function renderTemplate(template, defaults, vars) {
  const data = { ...defaults, ...vars };
  return { subject: fill(template.subject, data), body: fill(template.body, data) };
}

module.exports = { renderTemplate, fill };
`,
        },
        hints: [
          'The fix is one line in `render.js`.',
          '`Object.assign({}, defaults, vars)` or `{ ...defaults, ...vars }` builds a new object.',
        ],
        explanation:
          'Merge into a **new** object: `{ ...defaults, ...vars }`. Fixing it in `renderTemplate` (rather than in `Mailer.send`) protects every caller, which the last test checks. In production you would also freeze shared config (`Object.freeze(DEFAULT_VARS)`), which turns this class of bug into a loud error in strict mode instead of a data leak.',
        timeLimitSec: 360,
        focusFile: 'src/render.js',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 6. Ride surge pricing (Java)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'l3-b-java-ride-surge-pricing',
    title: 'Ride Fares: The Surge That Never Surged',
    level: 3,
    rating: 1690,
    lang: 'java',
    domain: 'pricing',
    companies: ['uber', 'amazon', 'google'],
    tags: ['strategy-pattern', 'dependency-injection', 'integer-division', 'tracing'],
    summary: 'A fare calculator takes an injected surge strategy backed by a demand feed. Downtown is short of drivers, yet riders pay the normal fare.',
    context:
      'You joined the **marketplace pricing** team. Fares are `base + perKm * km + perMin * minutes`, multiplied by a surge multiplier, rounded to the cent, with a minimum fare. The surge is `openRequests / idleDrivers`, rounded to one decimal, never below 1.0 and capped (3.0). Ops reports: downtown has 18 open requests and 12 idle drivers, so a 1.5x surge was expected, but riders are charged 1.0x.',
    persona: 'confident-intern',
    files: [
      {
        path: 'src/main/java/pricing/Main.java',
        content: `package pricing;

public class Main {
    public static void main(String[] args) {
        InMemoryDemand demand = new InMemoryDemand();
        demand.set("downtown", 18, 12);
        demand.set("airport", 25, 10);
        demand.set("suburb", 3, 5);
        demand.set("stadium", 40, 0);

        FareCalculator fares = new FareCalculator(new DemandSurge(demand, 3.0));
        for (String zone : new String[] {"downtown", "airport", "suburb", "stadium"}) {
            System.out.println(zone + " x" + fares.multiplier(zone) + " fare=" + fares.quoteCents(zone, 5.0, 12));
        }

        FareCalculator flat = new FareCalculator(zone -> 1.0);
        System.out.println("short trip fare=" + flat.quoteCents("suburb", 1.0, 3));
    }
}
`,
      },
      {
        path: 'src/main/java/pricing/SurgeStrategy.java',
        content: `package pricing;

/** Decides the surge multiplier for a zone. Injected into FareCalculator. */
@FunctionalInterface
public interface SurgeStrategy {
    double multiplier(String zone);
}
`,
      },
      {
        path: 'src/main/java/pricing/DemandSource.java',
        content: `package pricing;

import java.util.HashMap;
import java.util.Map;

public interface DemandSource {
    int openRequests(String zone);
    int idleDrivers(String zone);
}

/** Test/demo implementation. Production reads from the dispatch service. */
class InMemoryDemand implements DemandSource {
    private final Map<String, int[]> zones = new HashMap<>();

    void set(String zone, int requests, int drivers) {
        zones.put(zone, new int[] {requests, drivers});
    }

    public int openRequests(String zone) {
        return zones.getOrDefault(zone, new int[] {0, 0})[0];
    }

    public int idleDrivers(String zone) {
        return zones.getOrDefault(zone, new int[] {0, 0})[1];
    }
}
`,
      },
      {
        path: 'src/main/java/pricing/DemandSurge.java',
        content: `package pricing;

public class DemandSurge implements SurgeStrategy {
    private final DemandSource demand;
    private final double cap;

    public DemandSurge(DemandSource demand, double cap) {
        this.demand = demand;
        this.cap = cap;
    }

    @Override
    public double multiplier(String zone) {
        int requests = demand.openRequests(zone);
        int drivers = demand.idleDrivers(zone);
        if (drivers == 0) {
            return requests == 0 ? 1.0 : cap;
        }
        double ratio = requests / drivers;
        if (ratio <= 1.0) {
            return 1.0;
        }
        return Math.min(cap, Math.round(ratio * 10) / 10.0);
    }
}
`,
      },
      {
        path: 'src/main/java/pricing/FareCalculator.java',
        content: `package pricing;

public class FareCalculator {
    static final int BASE_CENTS = 250;
    static final int PER_KM_CENTS = 120;
    static final int PER_MIN_CENTS = 30;
    static final int MIN_FARE_CENTS = 700;

    private final SurgeStrategy surge;

    public FareCalculator(SurgeStrategy surge) {
        this.surge = surge;
    }

    public double multiplier(String zone) {
        return surge.multiplier(zone);
    }

    public long quoteCents(String zone, double km, int minutes) {
        double raw = BASE_CENTS + PER_KM_CENTS * km + PER_MIN_CENTS * minutes;
        long fare = Math.round(raw * surge.multiplier(zone));
        return Math.max(fare, MIN_FARE_CENTS);
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'How is pricing wired?',
        prompt: 'Select **all** true statements.',
        options: [
          '`FareCalculator` does not know where demand data comes from; it only depends on `SurgeStrategy`',
          '`zone -> 1.0` compiles because `SurgeStrategy` has exactly one abstract method',
          '`InMemoryDemand` can be used from a different package because `DemandSource` is public',
          'The minimum fare is applied before the surge multiplier',
          'To unit-test `FareCalculator` without any demand data you can inject a lambda',
        ],
        correct: [0, 1, 4],
        hints: [
          'Look at the access modifier on `class InMemoryDemand`.',
          'Read `quoteCents` line by line: where is `Math.max`?',
        ],
        explanation:
          '`FareCalculator` takes a `SurgeStrategy` in its constructor, so it is decoupled from `DemandSurge` and `DemandSource`; tests can pass a lambda because the interface is functional. `InMemoryDemand` is package-private (no `public`), so it is invisible outside `pricing` regardless of the interface\'s visibility. `Math.max(fare, MIN_FARE_CENTS)` runs after surging, so the floor applies to the surged fare.',
        timeLimitSec: 240,
        focusFile: 'src/main/java/pricing/FareCalculator.java',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Quote four zones',
        prompt: 'What does `Main` print?',
        entry: 'src/main/java/pricing/Main.java',
        answer: 'downtown x1.0 fare=1210\nairport x2.0 fare=2420\nsuburb x1.0 fare=1210\nstadium x3.0 fare=3630\nshort trip fare=700',
        options: [
          'downtown x1.5 fare=1815\nairport x2.5 fare=3025\nsuburb x1.0 fare=1210\nstadium x3.0 fare=3630\nshort trip fare=700',
          'downtown x1.0 fare=1210\nairport x2.0 fare=2420\nsuburb x1.0 fare=1210\nstadium x3.0 fare=3630\nshort trip fare=700',
          'downtown x1.0 fare=1210\nairport x2.0 fare=2420\nsuburb x1.0 fare=1210\nstadium x3.0 fare=3630\nshort trip fare=460',
          'downtown x1.0 fare=1210\nairport x2.0 fare=2420\nsuburb x1.0 fare=1210\nstadium: ArithmeticException / by zero\nshort trip fare=700',
        ],
        hints: [
          'The raw fare for 5 km / 12 min is 250 + 600 + 360 = 1210 cents.',
          'What is the type of `requests / drivers` before it is stored into a `double`?',
          'The stadium has 0 idle drivers. Which branch handles that?',
        ],
        explanation:
          '`requests / drivers` is `int / int`: 18 / 12 = 1 and 25 / 10 = 2, widened to 1.0 and 2.0 only afterwards. Downtown hits `ratio <= 1.0` and returns 1.0; the airport gets 2.0 instead of 2.5. Suburb is 3 / 5 = 0 → 1.0 (correct by luck). The stadium never divides: the `drivers == 0` guard returns the cap 3.0, so there is no ArithmeticException. Fares: 1210 × multiplier. The flat calculator\'s short trip is 250 + 120 + 90 = 460, raised to the 700 minimum. The first option is what the README intends.',
        timeLimitSec: 360,
        focusFile: 'src/main/java/pricing/Main.java',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Where did 1.5 go?',
        prompt: 'Click the line that turns downtown\'s 1.5x surge into 1.0x, then choose the root cause.',
        file: 'src/main/java/pricing/DemandSurge.java',
        lines: [19],
        options: [
          '`requests / drivers` is integer division; the fraction is discarded before the result is widened to double',
          '`Math.round(ratio * 10) / 10.0` truncates to whole numbers',
          '`ratio <= 1.0` should be `ratio < 1.0`',
          'The cap is applied with `Math.min` instead of `Math.max`',
        ],
        correct: 0,
        hints: ['Evaluate the right-hand side by itself first. Only then does Java look at the variable\'s type.'],
        explanation:
          'Java evaluates `requests / drivers` as `int / int = int` (18 / 12 = 1), **then** widens 1 to 1.0 for the assignment. Declaring the variable as `double` does not change how the right-hand side is computed. `Math.round(x * 10) / 10.0` divides by a double literal and keeps one decimal. With ratio exactly 1.0, both `<=` and `<` return 1.0.',
        timeLimitSec: 200,
        focusFile: 'src/main/java/pricing/DemandSurge.java',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: 'The one-character fix',
        prompt: 'The assistant proposes a fix. Review it.',
        persona: 'confident-intern',
        request: 'Downtown surge shows 1.0 instead of 1.5. Fix DemandSurge.',
        aiReply: `Classic integer division! Just cast to double:

\`\`\`java
        double ratio = (double) (requests / drivers);
\`\`\`

Now downtown gives 1.5 and the airport 2.5.`,
        options: [
          'Accept: the cast makes the division floating-point',
          'Reject: the parentheses make the integer division happen first and only the result (1) is cast; it must be `(double) requests / drivers`',
          'Reject: casting to double loses precision for large request counts',
          'Reject: the bug is in FareCalculator, which should use BigDecimal',
        ],
        correct: 1,
        hints: ['What is inside the parentheses, and what type does it have?'],
        explanation:
          'A cast applies to the expression immediately to its right. In `(double) (requests / drivers)` that expression is the parenthesised integer division, so 18 / 12 is still 1 before the cast. `(double) requests / drivers` casts `requests` first, which promotes the division to floating point (18.0 / 12 = 1.5). The claim "now downtown gives 1.5" was never actually run: a confident claim is not a test.',
        timeLimitSec: 200,
        focusFile: 'src/main/java/pricing/DemandSurge.java',
      },
    ],
  },
];

export default problems;
