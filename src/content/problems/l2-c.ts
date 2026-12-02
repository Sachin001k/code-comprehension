import type { Problem } from '../types';

/**
 * Level 2 "Function Tracer", slice C.
 * Shallow copies, memoised mutable results, default parameters, default sort,
 * recursive BOM explosion, Integer caching, backtracking state.
 */
const problems: Problem[] = [
  // ───────────────────────────────────────────────────────────── Python 1
  {
    id: 'l2-c-py-rate-card-shallow-copy',
    title: 'One Customer\'s Discount, Everyone\'s Price',
    level: 2,
    rating: 1200,
    lang: 'python',
    domain: 'pricing',
    companies: ['amazon', 'uber', 'generic'],
    tags: ['shallow-copy', 'deep-copy', 'nested-dicts', 'augmented-assignment'],
    summary: 'A per-customer rate card is built from a shared template with copy.copy. The nested parts are still shared.',
    context:
      'The shipping service builds a rate card per customer from `BASE_CARD`. Sales gave **acme** a cheaper EU rate and a remote-area surcharge. Since that deploy, **globex** is also paying the acme EU rate, and every quote has an extra surcharge.',
    persona: 'confident-intern',
    files: [
      {
        path: 'rates/card.py',
        content: `import copy

BASE_CARD = {
    "currency": "USD",
    "zones": {"domestic": 5.00, "eu": 12.50, "asia": 18.00},
    "surcharges": ["fuel"],
}


def card_for(customer, overrides=None, extra_surcharges=()):
    card = copy.copy(BASE_CARD)
    card["customer"] = customer
    for zone, price in (overrides or {}).items():
        card["zones"][zone] = price
    card["surcharges"] += list(extra_surcharges)
    return card


def quote(card, zone, kg):
    per_kg = card["zones"][zone]
    fee = 2.0 * len(card["surcharges"])
    return round(per_kg * kg + fee, 2)
`,
      },
      {
        path: 'main.py',
        content: `from rates.card import BASE_CARD, card_for, quote

acme = card_for("acme", {"eu": 9.00}, ["remote-area"])
globex = card_for("globex")
globex["currency"] = "EUR"

print(quote(acme, "eu", 2), quote(globex, "eu", 2))
print(BASE_CARD["zones"]["eu"], BASE_CARD["surcharges"])
print(BASE_CARD["currency"], "customer" in BASE_CARD)
print(acme["zones"] is globex["zones"])
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the quotes',
        prompt: 'Predict exactly what `main.py` prints.',
        entry: 'main.py',
        answer: "22.0 22.0\n9.0 ['fuel', 'remote-area']\nUSD False\nTrue",
        options: [
          "22.0 29.0\n12.5 ['fuel']\nUSD False\nFalse",
          "22.0 22.0\n9.0 ['fuel', 'remote-area']\nUSD False\nTrue",
          "22.0 22.0\n9.0 ['fuel', 'remote-area']\nEUR True\nTrue",
          "22.0 27.0\n9.0 ['fuel']\nUSD False\nTrue",
        ],
        hints: [
          '`copy.copy` makes a new outer dict, but its values are the same objects as in `BASE_CARD`.',
          '`card["zones"][zone] = price` does not assign a key on `card`; it mutates the dict that `card["zones"]` points to.',
          'For a list, `x += y` is an in-place `extend`, not `x = x + y`.',
        ],
        explanation:
          '`copy.copy(BASE_CARD)` creates a **new top-level dict** whose values are references to the **same** `zones` dict and `surcharges` list.\n\n- `card["customer"] = ...` and `globex["currency"] = "EUR"` rebind keys on the copy, so `BASE_CARD` keeps `USD` and has no `customer` key.\n- `card["zones"]["eu"] = 9.00` mutates the shared `zones` dict, so `BASE_CARD` and every later card see 9.0.\n- `card["surcharges"] += ["remote-area"]` calls `list.__iadd__`, which extends the shared list in place before storing it back under the same key.\n\nBoth quotes are therefore `9.0 * 2 + 2.0 * 2 = 22.0`, and `acme["zones"] is globex["zones"]` is `True`.',
        timeLimitSec: 240,
        focusFile: 'rates/card.py',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'Which statements touch BASE_CARD?',
        prompt:
          'With the original code, which statements change what `BASE_CARD` contains? Select all that apply.',
        options: [
          '`card["customer"] = customer`',
          '`card["zones"][zone] = price`',
          '`card["surcharges"] += list(extra_surcharges)` (when extras are given)',
          '`globex["currency"] = "EUR"` in `main.py`',
        ],
        correct: [1, 2],
        hints: [
          'Ask of each statement: does it rebind a key on the outer copy, or reach into a shared inner object?',
          'Would `card["surcharges"] = card["surcharges"] + extras` behave differently from `+=`?',
        ],
        explanation:
          'Assigning a key on the shallow copy (`customer`, `currency`) only changes the copy. Indexing *through* a shared value and assigning (`card["zones"][zone] = ...`) mutates the shared dict. The `+=` case trips people up: for lists it extends in place, so `BASE_CARD["surcharges"]` grows. `card["surcharges"] = card["surcharges"] + extras` would have built a new list and left the template alone.',
        timeLimitSec: 180,
        focusFile: 'rates/card.py',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Isolate each customer\'s card',
        prompt:
          'Fix `card_for` so building a card never changes `BASE_CARD` or any other customer\'s card. `quote` must keep working.',
        editable: ['rates/card.py'],
        tests: [
          {
            path: 'tests/test_card.py',
            content: `from rates.card import BASE_CARD, card_for, quote


def test_override_does_not_leak_into_template():
    card_for("acme", {"eu": 9.00})
    assert BASE_CARD["zones"]["eu"] == 12.50


def test_surcharges_do_not_leak():
    card_for("acme", None, ["remote-area"])
    assert BASE_CARD["surcharges"] == ["fuel"]


def test_cards_are_independent():
    a = card_for("a", {"asia": 1.0}, ["x"])
    b = card_for("b")
    assert b["zones"]["asia"] == 18.00
    assert b["surcharges"] == ["fuel"]
    assert a["zones"] is not b["zones"]
    assert quote(a, "asia", 2) == 6.0
    assert quote(b, "eu", 2) == 27.0


def test_customer_set():
    assert card_for("z")["customer"] == "z"
    assert "customer" not in BASE_CARD
`,
          },
        ],
        solution: {
          'rates/card.py': `import copy

BASE_CARD = {
    "currency": "USD",
    "zones": {"domestic": 5.00, "eu": 12.50, "asia": 18.00},
    "surcharges": ["fuel"],
}


def card_for(customer, overrides=None, extra_surcharges=()):
    card = copy.deepcopy(BASE_CARD)
    card["customer"] = customer
    for zone, price in (overrides or {}).items():
        card["zones"][zone] = price
    card["surcharges"] += list(extra_surcharges)
    return card


def quote(card, zone, kg):
    per_kg = card["zones"][zone]
    fee = 2.0 * len(card["surcharges"])
    return round(per_kg * kg + fee, 2)
`,
        },
        hints: [
          'The template has two levels of nesting. Copy both.',
          '`copy.deepcopy` recursively copies nested containers.',
        ],
        explanation:
          '`copy.deepcopy(BASE_CARD)` gives each card its own `zones` dict and `surcharges` list. A hand-written alternative is `{**BASE_CARD, "zones": dict(BASE_CARD["zones"]), "surcharges": list(BASE_CARD["surcharges"])}`. That works but has to be updated whenever the template gains another nested field. The tests use a fresh card after an earlier one was customised, which is the case that leaked under `copy.copy`.',
        timeLimitSec: 300,
        focusFile: 'rates/card.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── Python 2
  {
    id: 'l2-c-py-rbac-lru-cache-poison',
    title: 'Viewers Who Can Export',
    level: 2,
    rating: 1450,
    lang: 'python',
    domain: 'auth',
    companies: ['atlassian', 'microsoft', 'google'],
    tags: ['memoisation', 'lru-cache', 'cache-poisoning', 'recursion', 'aliasing'],
    summary: 'Recursive role resolution is memoised with lru_cache. A caller mutates the cached list.',
    context:
      'Permissions are resolved recursively through role inheritance and memoised with `functools.lru_cache`. Security found a plain **viewer** session that can `doc:export`, even though only the `beta-export` flag should grant that. Oddly, **editors** are not affected but **billing** users are.',
    files: [
      {
        path: 'auth/roles.py',
        content: `from functools import lru_cache

ROLE_PARENTS = {
    "viewer": [],
    "editor": ["viewer"],
    "billing": ["viewer"],
    "admin": ["editor", "billing"],
}

ROLE_GRANTS = {
    "viewer": ["doc:read"],
    "editor": ["doc:write"],
    "billing": ["invoice:read"],
    "admin": ["user:manage"],
}


@lru_cache(maxsize=None)
def permissions(role):
    perms = list(ROLE_GRANTS[role])
    for parent in ROLE_PARENTS[role]:
        for p in permissions(parent):
            if p not in perms:
                perms.append(p)
    return perms
`,
      },
      {
        path: 'auth/session.py',
        content: `from auth.roles import permissions


def session_perms(role, feature_flags=()):
    perms = permissions(role)
    if "beta-export" in feature_flags:
        perms.append("doc:export")
    return perms
`,
      },
      {
        path: 'main.py',
        content: `from auth.roles import permissions
from auth.session import session_perms

print(session_perms("editor"))
print(session_perms("viewer", ["beta-export"]))
print(session_perms("admin"))
print(permissions("viewer") is permissions("viewer"), permissions.cache_info().hits)
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the permission sets',
        prompt: 'Predict exactly what `main.py` prints.',
        entry: 'main.py',
        answer:
          "['doc:write', 'doc:read']\n['doc:read', 'doc:export']\n['user:manage', 'doc:write', 'doc:read', 'invoice:read', 'doc:export']\nTrue 5",
        options: [
          "['doc:write', 'doc:read']\n['doc:read', 'doc:export']\n['user:manage', 'doc:write', 'doc:read', 'invoice:read']\nTrue 5",
          "['doc:write', 'doc:read']\n['doc:read', 'doc:export']\n['user:manage', 'doc:write', 'doc:read', 'invoice:read', 'doc:export']\nTrue 5",
          "['doc:write', 'doc:read']\n['doc:read', 'doc:export']\n['user:manage', 'doc:write', 'doc:read', 'doc:export', 'invoice:read']\nTrue 3",
          "['doc:write', 'doc:read']\n['doc:read', 'doc:export']\n['user:manage', 'doc:write', 'doc:read', 'invoice:read', 'doc:export']\nFalse 3",
        ],
        hints: [
          '`lru_cache` stores the returned object itself, not a copy. Every hit returns that same list.',
          'The editor list was built before the viewer list was mutated. The billing list was built after.',
          'Count hits: one in the viewer session, two inside admin\'s resolution, two on the last line.',
        ],
        explanation:
          'Call 1 resolves `editor` (miss), which resolves `viewer` (miss). Editor\'s list is a fresh list holding copies of the *strings*, so it is `[doc:write, doc:read]` forever.\n\nCall 2 hits the cache for `viewer` and `append`s `doc:export` to **the cached list**. The cache is now poisoned for every future viewer.\n\nCall 3 resolves `admin` (miss): `editor` is a hit (still clean), `billing` is a miss and pulls the poisoned viewer list (hit), so billing inherits `doc:export` and passes it on to admin.\n\nThe last line returns the same cached object twice (`True`). Hits: viewer in call 2, editor and viewer inside call 3, and the two calls on the last line, so 5.',
        timeLimitSec: 300,
        focusFile: 'auth/roles.py',
      },
      {
        id: 's2',
        kind: 'trace',
        title: 'Trace session_perms("admin")',
        prompt:
          'Order what happens during the **third** call, `session_perms("admin")`, given the state left by the first two calls.',
        items: [
          'permissions("admin") misses the cache and copies ROLE_GRANTS["admin"]',
          'permissions("editor") hits the cache and returns [doc:write, doc:read]',
          'permissions("billing") misses the cache and copies ROLE_GRANTS["billing"]',
          'permissions("viewer") hits the cache and returns the list already holding doc:export',
          'billing\'s list is stored in the cache with doc:export inside it',
          'admin\'s list is stored in the cache and returned to session_perms',
        ],
        hints: [
          'Parents are visited in the order listed in `ROLE_PARENTS["admin"]`.',
          'A result is only stored in the cache when the decorated call returns.',
        ],
        explanation:
          'Memoised recursion still runs depth-first. `admin` starts first but is cached last, because `lru_cache` stores a value only when the wrapped function returns. Inside it, `editor` is a hit (cached in call 1, before the mutation) and `billing` is a fresh miss whose own recursion hits the poisoned `viewer` entry. That is why editors look fine while billing and admin users are affected.',
        timeLimitSec: 240,
        focusFile: 'auth/roles.py',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Make the cache safe to share',
        prompt:
          'Fix the code so no caller can change what `permissions()` returns for later callers. `session_perms` must still return a **list**, and it must include `"doc:export"` only when the `beta-export` flag is passed.',
        editable: ['auth/roles.py', 'auth/session.py'],
        tests: [
          {
            path: 'tests/test_perms.py',
            content: `from auth.roles import permissions
from auth.session import session_perms


def test_flag_does_not_leak_to_plain_viewer():
    assert "doc:export" in session_perms("viewer", ["beta-export"])
    assert "doc:export" not in session_perms("viewer")


def test_flag_does_not_leak_through_inheritance():
    session_perms("viewer", ["beta-export"])
    assert "doc:export" not in session_perms("billing")
    assert "doc:export" not in session_perms("admin")


def test_cached_value_cannot_be_mutated_by_callers():
    p = session_perms("editor", ["beta-export"])
    p.append("evil")
    assert "evil" not in permissions("editor")
    assert "evil" not in session_perms("editor")


def test_returns_list_with_inherited_perms():
    out = session_perms("admin")
    assert isinstance(out, list)
    assert sorted(out) == ["doc:read", "doc:write", "invoice:read", "user:manage"]
`,
          },
        ],
        solution: {
          'auth/roles.py': `from functools import lru_cache

ROLE_PARENTS = {
    "viewer": [],
    "editor": ["viewer"],
    "billing": ["viewer"],
    "admin": ["editor", "billing"],
}

ROLE_GRANTS = {
    "viewer": ["doc:read"],
    "editor": ["doc:write"],
    "billing": ["invoice:read"],
    "admin": ["user:manage"],
}


@lru_cache(maxsize=None)
def permissions(role):
    perms = list(ROLE_GRANTS[role])
    for parent in ROLE_PARENTS[role]:
        for p in permissions(parent):
            if p not in perms:
                perms.append(p)
    return tuple(perms)
`,
          'auth/session.py': `from auth.roles import permissions


def session_perms(role, feature_flags=()):
    perms = list(permissions(role))
    if "beta-export" in feature_flags:
        perms.append("doc:export")
    return perms
`,
        },
        hints: [
          'Either return something immutable from the cached function, or copy before mutating. Doing both is the most robust.',
          'A `tuple` cannot be appended to, so a future caller that forgets to copy gets an error instead of silent corruption.',
        ],
        explanation:
          'Returning a `tuple` from the memoised function makes the shared value immutable, and `list(permissions(role))` in `session_perms` gives each session its own list to extend. Copying only in `session_perms` also passes the tests, but leaves the trap armed for the next caller. The general rule: **a memoised function must return immutable values, or every caller must treat the result as read-only.**',
        timeLimitSec: 360,
        focusFile: 'auth/session.py',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── JavaScript 1
  {
    id: 'l2-c-js-prefs-nullish-defaults',
    title: 'Midnight Digest Arrives at 9am',
    level: 2,
    rating: 1250,
    lang: 'javascript',
    domain: 'notifications',
    companies: ['canva', 'atlassian', 'meta'],
    tags: ['default-parameters', 'destructuring', 'nullish-coalescing', 'falsy-values'],
    summary: 'Destructuring defaults only fire on undefined, and || overrides valid zeros. Notification preferences go wrong both ways.',
    context:
      'User notification preferences come from a database column that may be missing, `null`, or partially filled. The spec: **`null` or missing means "use the default"**. `digestHour: 0` (midnight) and `quietHours: false` are valid choices. `pageSize` must be a positive number, otherwise the default is used.',
    files: [
      {
        path: 'src/prefs.js',
        content: `const DEFAULTS = { pageSize: 25, quietHours: true, digestHour: 9 };

function resolvePrefs(stored = {}) {
  const {
    pageSize = DEFAULTS.pageSize,
    quietHours = DEFAULTS.quietHours,
    digestHour = DEFAULTS.digestHour,
  } = stored;
  return {
    pageSize: pageSize || DEFAULTS.pageSize,
    quietHours,
    digestHour: digestHour || DEFAULTS.digestHour,
  };
}

module.exports = { resolvePrefs, DEFAULTS };
`,
      },
      {
        path: 'main.js',
        content: `const { resolvePrefs } = require('./src/prefs');

const users = [
  { id: 'u1', prefs: undefined },
  { id: 'u2', prefs: { digestHour: 0, quietHours: false } },
  { id: 'u3', prefs: { pageSize: null, quietHours: null } },
  { id: 'u4', prefs: { pageSize: 0, digestHour: undefined } },
];

for (const u of users) {
  const p = resolvePrefs(u.prefs);
  console.log(u.id, p.pageSize, p.quietHours, p.digestHour);
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the resolved prefs',
        prompt: 'Predict exactly what `node main.js` prints.',
        entry: 'main.js',
        answer: 'u1 25 true 9\nu2 25 false 9\nu3 25 null 9\nu4 25 true 9',
        options: [
          'u1 25 true 9\nu2 25 false 0\nu3 25 true 9\nu4 25 true 9',
          'u1 25 true 9\nu2 25 false 9\nu3 25 null 9\nu4 25 true 9',
          'u1 25 true 9\nu2 25 true 9\nu3 25 null 9\nu4 0 true 9',
          'u1 25 true 9\nu2 25 false 9\nu3 null null 9\nu4 0 true undefined',
        ],
        hints: [
          'A destructuring default (`x = d`) is used only when the value is exactly `undefined`.',
          '`a || b` returns `b` for **every** falsy `a`: `0`, `""`, `null`, `undefined`, `false`, `NaN`.',
          '`quietHours` has no `||` fallback after destructuring.',
        ],
        explanation:
          '- **u1**: `prefs` is `undefined`, so the parameter default `{}` applies and every destructuring default fires.\n- **u2**: `digestHour: 0` is not `undefined`, so destructuring keeps 0, but then `0 || 9` turns it into 9, losing the midnight choice. `quietHours: false` survives because it has no `||`.\n- **u3**: `null` is not `undefined`, so the destructuring defaults do **not** fire. `pageSize` is rescued by `null || 25`, but `quietHours` comes through as `null`.\n- **u4**: `0 || 25` gives 25 (correct by spec), and an explicit `undefined` does trigger the destructuring default.\n\nThe code mixes two mechanisms with different blind spots: defaults miss `null`, `||` also catches valid falsy values.',
        timeLimitSec: 240,
        focusFile: 'src/prefs.js',
      },
      {
        id: 's2',
        kind: 'mcq',
        title: 'Which calls crash or misbehave?',
        prompt:
          'Against the spec in the briefing, which calls to the **original** `resolvePrefs` give a wrong result or throw? Select all that apply.',
        options: [
          '`resolvePrefs()`',
          '`resolvePrefs(null)`',
          '`resolvePrefs({ digestHour: 0 })`',
          '`resolvePrefs({ quietHours: false })`',
          '`resolvePrefs({ quietHours: null })`',
        ],
        correct: [1, 2, 4],
        hints: [
          'Parameter defaults follow the same rule as destructuring defaults.',
          'What happens when you destructure from `null`?',
        ],
        explanation:
          '`resolvePrefs(null)`: the parameter default `= {}` does not fire for `null`, and `const { pageSize } = null` throws `TypeError: Cannot destructure property`. A missing DB row that comes back as `null` crashes the request.\n\n`{ digestHour: 0 }` becomes 9 because of `||`. `{ quietHours: null }` stays `null` because destructuring defaults ignore `null`. `resolvePrefs()` and `{ quietHours: false }` are handled correctly.',
        timeLimitSec: 180,
        focusFile: 'src/prefs.js',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Honour the spec',
        prompt:
          'Fix `resolvePrefs` so that:\n\n- `null`, `undefined`, or a missing field uses the default (including `resolvePrefs(null)`),\n- `digestHour: 0` and `quietHours: false` are kept,\n- `pageSize` falls back to the default unless it is a positive number.',
        editable: ['src/prefs.js'],
        tests: [
          {
            path: 'tests/prefs.test.js',
            content: `const { resolvePrefs } = require('../src/prefs');

test('null prefs use defaults', () => {
  expect(resolvePrefs(null)).toEqual({ pageSize: 25, quietHours: true, digestHour: 9 });
  expect(resolvePrefs()).toEqual({ pageSize: 25, quietHours: true, digestHour: 9 });
});

test('midnight digest is kept', () => {
  expect(resolvePrefs({ digestHour: 0 }).digestHour).toBe(0);
});

test('null fields fall back to defaults', () => {
  const p = resolvePrefs({ pageSize: null, quietHours: null, digestHour: null });
  expect(p).toEqual({ pageSize: 25, quietHours: true, digestHour: 9 });
});

test('false quietHours is kept', () => {
  expect(resolvePrefs({ quietHours: false }).quietHours).toBe(false);
});

test('non-positive page size falls back', () => {
  expect(resolvePrefs({ pageSize: 0 }).pageSize).toBe(25);
  expect(resolvePrefs({ pageSize: -5 }).pageSize).toBe(25);
  expect(resolvePrefs({ pageSize: 50 }).pageSize).toBe(50);
});
`,
          },
        ],
        solution: {
          'src/prefs.js': `const DEFAULTS = { pageSize: 25, quietHours: true, digestHour: 9 };

function resolvePrefs(stored) {
  const s = stored ?? {};
  const pageSize = s.pageSize > 0 ? s.pageSize : DEFAULTS.pageSize;
  return {
    pageSize,
    quietHours: s.quietHours ?? DEFAULTS.quietHours,
    digestHour: s.digestHour ?? DEFAULTS.digestHour,
  };
}

module.exports = { resolvePrefs, DEFAULTS };
`,
        },
        hints: [
          '`??` falls back only for `null` and `undefined`, which is exactly the spec\'s "missing".',
          'Normalise the argument first: `const s = stored ?? {}`.',
          '`pageSize` has its own rule; a comparison like `> 0` is clearer than relying on falsiness.',
        ],
        explanation:
          'Use one mechanism that matches the spec. `stored ?? {}` handles both `undefined` and `null` arguments. `x ?? default` treats only `null`/`undefined` as missing, so `0` and `false` survive. `pageSize` has a different rule (must be positive), so it gets an explicit check rather than `||`, which would also have let negative numbers through.',
        timeLimitSec: 300,
        focusFile: 'src/prefs.js',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── JavaScript 2
  {
    id: 'l2-c-js-latency-default-sort',
    title: 'p90 Latency Is 9ms',
    level: 2,
    rating: 1300,
    lang: 'javascript',
    domain: 'observability',
    companies: ['google', 'amazon', 'uber', 'stripe'],
    tags: ['default-sort', 'lexicographic-order', 'in-place-mutation', 'percentiles'],
    summary: 'Array.prototype.sort() with no comparator sorts numbers as strings, and it sorts the caller\'s array too.',
    context:
      'The SRE dashboard says the checkout API has **p90 = 9ms** while users complain about one-second pages. The raw samples look fine. After the report runs, the raw samples are also in a strange order.',
    files: [
      {
        path: 'src/stats.js',
        content: `function percentile(samples, p) {
  const sorted = samples.sort();
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function summarize(samples) {
  return {
    p50: percentile(samples, 50),
    p90: percentile(samples, 90),
    max: Math.max(...samples),
  };
}

module.exports = { percentile, summarize };
`,
      },
      {
        path: 'main.js',
        content: `const { summarize } = require('./src/stats');

const latencies = [120, 85, 9, 1500, 230, 40, 1000, 75, 300, 95];
const report = summarize(latencies);

console.log(report.p50, report.p90, report.max);
console.log(latencies.slice(0, 3).join(','));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the dashboard',
        prompt: 'Predict exactly what `node main.js` prints.',
        entry: 'main.js',
        answer: '300 9 1500\n1000,120,1500',
        options: [
          '95 1000 1500\n120,85,9',
          '95 1000 1500\n9,40,75',
          '300 9 1500\n120,85,9',
          '300 9 1500\n1000,120,1500',
        ],
        hints: [
          'With no comparator, `sort` converts elements to strings and compares them by UTF-16 code units.',
          'As strings, `"9"` sorts after `"85"` and `"1000"` sorts before `"120"`.',
          '`sort` returns the **same** array it sorted.',
        ],
        explanation:
          'String order of the samples is `1000, 120, 1500, 230, 300, 40, 75, 85, 9, 95`. With 10 samples, p50 uses index `ceil(5) - 1 = 4` (300) and p90 uses index `ceil(9) - 1 = 8` (9). `Math.max` compares numerically, so max is still 1500.\n\n`samples.sort()` sorts in place and returns the same array, so `sorted` is an alias of `latencies` and the caller\'s array is now in string order: `1000,120,1500,...`.',
        timeLimitSec: 240,
        focusFile: 'src/stats.js',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the root cause',
        prompt: 'Click the line responsible for both symptoms, then pick the explanation.',
        file: 'src/stats.js',
        lines: [2],
        options: [
          'The index formula is off by one; it should be `Math.floor((p / 100) * sorted.length)`.',
          '`sort()` without a comparator orders numbers as strings, and it mutates and returns the input array rather than a copy.',
          '`Math.max(...samples)` reads the array after it was sorted, so it returns the wrong value.',
          '`summarize` calls `percentile` twice, so the second call re-sorts already sorted data into a different order.',
        ],
        correct: 1,
        hints: [
          'The index formula is the standard nearest-rank method. Check it with sorted numbers before blaming it.',
          'Which line both reorders the data and decides the order?',
        ],
        explanation:
          'Line 2 is both bugs at once. The default comparator is lexicographic, which gives the wrong p50/p90. And `Array.prototype.sort` works in place, so `percentile` silently reorders its caller\'s data. Re-sorting already sorted data is harmless (sort is deterministic), and `Math.max` does not care about order.',
        timeLimitSec: 150,
        focusFile: 'src/stats.js',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Numeric, non-mutating percentiles',
        prompt:
          'Fix `percentile` so it sorts numerically and never modifies the array it is given. Keep the nearest-rank formula.',
        editable: ['src/stats.js'],
        tests: [
          {
            path: 'tests/stats.test.js',
            content: `const { percentile, summarize } = require('../src/stats');

test('numeric percentiles', () => {
  const xs = [120, 85, 9, 1500, 230, 40, 1000, 75, 300, 95];
  expect(percentile(xs, 50)).toBe(95);
  expect(percentile(xs.slice(), 90)).toBe(1000);
  expect(percentile([5, 100, 20], 100)).toBe(100);
});

test('input is not mutated', () => {
  const xs = [120, 85, 9, 1500];
  summarize(xs);
  expect(xs).toEqual([120, 85, 9, 1500]);
});

test('summary', () => {
  expect(summarize([10, 2, 33, 4])).toEqual({ p50: 4, p90: 33, max: 33 });
});

test('single sample', () => {
  expect(percentile([7], 50)).toBe(7);
});
`,
          },
        ],
        solution: {
          'src/stats.js': `function percentile(samples, p) {
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

function summarize(samples) {
  return {
    p50: percentile(samples, 50),
    p90: percentile(samples, 90),
    max: Math.max(...samples),
  };
}

module.exports = { percentile, summarize };
`,
        },
        hints: [
          'A numeric comparator returns a negative, zero, or positive number: `(a, b) => a - b`.',
          'Copy first (`[...samples]` or `samples.slice()`), or use `toSorted` where available.',
        ],
        explanation:
          '`[...samples].sort((a, b) => a - b)` fixes both problems. Modern runtimes also offer `samples.toSorted((a, b) => a - b)`, which returns a new array. Always pass a comparator when sorting numbers in JavaScript; the default is meant for strings.',
        timeLimitSec: 240,
        focusFile: 'src/stats.js',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── TypeScript
  {
    id: 'l2-c-ts-bom-explode-visited',
    title: 'The Bike With Half Its Bolts',
    level: 2,
    rating: 1450,
    lang: 'typescript',
    domain: 'inventory',
    companies: ['amazon', 'apple', 'generic'],
    tags: ['recursion', 'dag', 'visited-set', 'cycle-detection'],
    summary: 'A recursive bill-of-materials explosion uses a visited set as a cycle guard, and undercounts shared parts.',
    context:
      'Manufacturing explodes a product\'s bill of materials (BOM) into raw-part totals for purchasing. Someone added a `seen` set after a bad BOM with a cycle hung the job. Since then, the line keeps running out of **bolts**.',
    files: [
      {
        path: 'src/bom.ts',
        content: `export interface Part {
  id: string;
  children: { id: string; qty: number }[];
}

export type Catalog = Record<string, Part>;

export function explode(
  catalog: Catalog,
  id: string,
  multiplier = 1,
  totals: Map<string, number> = new Map(),
  seen: Set<string> = new Set(),
): Map<string, number> {
  if (seen.has(id)) return totals;
  seen.add(id);
  const part = catalog[id];
  if (part.children.length === 0) {
    totals.set(id, (totals.get(id) ?? 0) + multiplier);
    return totals;
  }
  for (const c of part.children) {
    explode(catalog, c.id, multiplier * c.qty, totals, seen);
  }
  return totals;
}
`,
      },
      {
        path: 'main.ts',
        content: `import { explode, Catalog } from './src/bom';

const catalog: Catalog = {
  bike: { id: 'bike', children: [{ id: 'frame', qty: 1 }, { id: 'wheel', qty: 2 }] },
  frame: { id: 'frame', children: [{ id: 'bolt', qty: 4 }, { id: 'tube', qty: 3 }] },
  wheel: { id: 'wheel', children: [{ id: 'spoke', qty: 32 }, { id: 'bolt', qty: 2 }] },
  bolt: { id: 'bolt', children: [] },
  tube: { id: 'tube', children: [] },
  spoke: { id: 'spoke', children: [] },
};

const totals = explode(catalog, 'bike');
const rows = [...totals].sort((a, b) => a[0].localeCompare(b[0]));
for (const [id, n] of rows) console.log(id + ': ' + n);
console.log('parts: ' + explode(catalog, 'wheel').size);
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the purchase list',
        prompt: 'Predict exactly what `main.ts` prints.',
        entry: 'main.ts',
        answer: 'bolt: 4\nspoke: 64\ntube: 3\nparts: 2',
        options: [
          'bolt: 8\nspoke: 64\ntube: 3\nparts: 2',
          'bolt: 4\nspoke: 64\ntube: 3\nparts: 2',
          'bolt: 4\nspoke: 32\ntube: 3\nparts: 2',
          'bolt: 4\nspoke: 64\ntube: 3\nparts: 0',
        ],
        hints: [
          'The `seen` set is shared by every recursive call of one explosion. What is in it when `wheel` reaches `bolt`?',
          'Default parameters in TypeScript/JavaScript are evaluated on **each** call, so the second `explode(...)` starts with a new Map and Set.',
        ],
        explanation:
          'Frame is explored first and adds `bolt` with multiplier 4 and `tube` with 3. Wheel is reached with multiplier 2: `spoke` gets 2 x 32 = 64, but `bolt` is already in `seen`, so the hub bolts (2 x 2 = 4) are skipped. Purchasing orders 4 bolts instead of 8.\n\nThe second call is independent: unlike Python, JS default parameters are re-evaluated per call, so `explode(catalog, "wheel")` gets a fresh Map and Set and finds 2 distinct parts.',
        timeLimitSec: 240,
        focusFile: 'src/bom.ts',
      },
      {
        id: 's2',
        kind: 'trace',
        title: 'Trace the recursion',
        prompt: 'Order the calls made by `explode(catalog, "bike")` (the first call in `main.ts`).',
        items: [
          'explode(bike, 1) adds bike to seen',
          'explode(frame, 1)',
          'explode(bolt, 4) adds 4 to bolt',
          'explode(tube, 3) adds 3 to tube',
          'explode(wheel, 2)',
          'explode(spoke, 64) adds 64 to spoke',
          'explode(bolt, 4) returns early: bolt is already in seen',
        ],
        hints: [
          'Depth-first: a child\'s whole subtree finishes before the next sibling starts.',
          'Each child call gets `multiplier * c.qty`.',
        ],
        explanation:
          'The recursion is depth-first in `children` order: bike, then frame\'s whole subtree (bolt, tube), then wheel\'s (spoke, bolt). The second bolt call arrives with multiplier 2 x 2 = 4 and is discarded by the `seen` check. A visited set suits graph *search* (do I reach X?), but quantity roll-ups must count every path to a shared part. The tree here is a DAG, not a cycle.',
        timeLimitSec: 210,
        focusFile: 'src/bom.ts',
      },
      {
        id: 's3',
        kind: 'code',
        task: 'fix',
        title: 'Count shared parts, still catch cycles',
        prompt:
          'Fix `explode` so a part reached through several sub-assemblies is counted every time. A **cyclic** BOM must throw an `Error` instead of hanging or being silently ignored. Keep the signature callable as `explode(catalog, id)`.',
        editable: ['src/bom.ts'],
        tests: [
          {
            path: 'tests/bom.test.ts',
            content: `import { explode, Catalog } from '../src/bom';

const catalog: Catalog = {
  bike: { id: 'bike', children: [{ id: 'frame', qty: 1 }, { id: 'wheel', qty: 2 }] },
  frame: { id: 'frame', children: [{ id: 'bolt', qty: 4 }, { id: 'tube', qty: 3 }] },
  wheel: { id: 'wheel', children: [{ id: 'spoke', qty: 32 }, { id: 'bolt', qty: 2 }] },
  bolt: { id: 'bolt', children: [] },
  tube: { id: 'tube', children: [] },
  spoke: { id: 'spoke', children: [] },
};

test('shared parts are counted on every path', () => {
  const t = explode(catalog, 'bike');
  expect(t.get('bolt')).toBe(8);
  expect(t.get('spoke')).toBe(64);
  expect(t.get('tube')).toBe(3);
});

test('same sub-assembly listed twice', () => {
  const c: Catalog = {
    kit: { id: 'kit', children: [{ id: 'pack', qty: 1 }, { id: 'pack', qty: 2 }] },
    pack: { id: 'pack', children: [{ id: 'screw', qty: 5 }] },
    screw: { id: 'screw', children: [] },
  };
  expect(explode(c, 'kit').get('screw')).toBe(15);
});

test('cycle throws', () => {
  const c: Catalog = {
    a: { id: 'a', children: [{ id: 'b', qty: 1 }] },
    b: { id: 'b', children: [{ id: 'a', qty: 1 }] },
  };
  expect(() => explode(c, 'a')).toThrow();
});

test('independent calls', () => {
  explode(catalog, 'bike');
  expect(explode(catalog, 'wheel').get('bolt')).toBe(2);
});
`,
          },
        ],
        solution: {
          'src/bom.ts': `export interface Part {
  id: string;
  children: { id: string; qty: number }[];
}

export type Catalog = Record<string, Part>;

export function explode(
  catalog: Catalog,
  id: string,
  multiplier = 1,
  totals: Map<string, number> = new Map(),
  path: Set<string> = new Set(),
): Map<string, number> {
  if (path.has(id)) throw new Error('cycle in BOM at ' + id);
  const part = catalog[id];
  if (part.children.length === 0) {
    totals.set(id, (totals.get(id) ?? 0) + multiplier);
    return totals;
  }
  path.add(id);
  for (const c of part.children) {
    explode(catalog, c.id, multiplier * c.qty, totals, path);
  }
  path.delete(id);
  return totals;
}
`,
        },
        hints: [
          'A cycle means a part appears in its own **ancestry**, not merely that it was visited before.',
          'Track the current path: add the id before recursing into children and remove it afterwards (backtracking).',
        ],
        explanation:
          'Replace the global "ever visited" set with the **current recursion path**. Add the id before exploring children and delete it after. A shared part reached from two branches is then not on the path the second time and is counted again, while a real cycle finds its own id on the path and throws. The original code fails the cycle test too: it returned silently, hiding a broken BOM.',
        timeLimitSec: 360,
        focusFile: 'src/bom.ts',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── Java
  {
    id: 'l2-c-java-stock-integer-cache',
    title: 'Stock Count Mismatch Above 127',
    level: 2,
    rating: 1400,
    lang: 'java',
    domain: 'inventory',
    companies: ['amazon', 'jpmorgan', 'microsoft'],
    tags: ['autoboxing', 'integer-cache', 'reference-equality', 'integer-division'],
    summary: 'A warehouse reconciler compares boxed Integers with != and computes a percentage with integer division.',
    context:
      'Nightly stock reconciliation compares system counts with physical counts. Small SKUs reconcile fine, but **every bulk SKU** is flagged as a mismatch even when the numbers agree, and the dashboard shows a match rate of 0%.',
    files: [
      {
        path: 'Main.java',
        content: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Map<String, Integer> system = new LinkedHashMap<>();
        Map<String, Integer> counted = new LinkedHashMap<>();
        system.put("SKU-A", 40);
        counted.put("SKU-A", 40);
        system.put("SKU-B", 127);
        counted.put("SKU-B", 127);
        system.put("SKU-C", 128);
        counted.put("SKU-C", 128);
        system.put("SKU-D", 5000);
        counted.put("SKU-D", 4999 + 1);

        Reconciler r = new Reconciler();
        List<String> bad = r.mismatches(system, counted);
        System.out.println(bad);
        int matched = system.size() - bad.size();
        System.out.println(r.matchRatePercent(matched, system.size()) + "%");
        System.out.println(system.get("SKU-D").equals(counted.get("SKU-D")));
    }
}
`,
      },
      {
        path: 'Reconciler.java',
        content: `import java.util.*;

public class Reconciler {
    public List<String> mismatches(Map<String, Integer> expected, Map<String, Integer> actual) {
        List<String> out = new ArrayList<>();
        for (String sku : expected.keySet()) {
            Integer want = expected.get(sku);
            Integer got = actual.get(sku);
            if (want != got) {
                out.add(sku);
            }
        }
        return out;
    }

    public int matchRatePercent(int matched, int total) {
        return matched / total * 100;
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the reconciliation',
        prompt: 'Predict exactly what `Main` prints.',
        entry: 'Main.java',
        answer: '[SKU-C, SKU-D]\n0%\ntrue',
        options: [
          '[]\n100%\ntrue',
          '[SKU-C, SKU-D]\n50%\ntrue',
          '[SKU-C, SKU-D]\n0%\ntrue',
          '[SKU-D]\n0%\nfalse',
        ],
        hints: [
          '`map.put("X", 40)` autoboxes via `Integer.valueOf(40)`. Which values does `Integer.valueOf` return cached objects for?',
          'On two `Integer` references, `!=` compares identity, not value.',
          '`2 / 4` in `int` arithmetic is evaluated before `* 100`.',
        ],
        explanation:
          '`Integer.valueOf` returns a cached instance for values in **-128..127**. 40 and 127 come from the cache, so both maps hold the same object and `!=` is false. 128 and 5000 create fresh objects each time (`4999 + 1` is a compile-time constant 5000, boxed separately), so `!=` is true even though the values are equal.\n\nTwo of four SKUs match, and `2 / 4 * 100` is `0 * 100 = 0`, because integer division truncates before the multiplication. `.equals` compares values, so the last line is `true`.',
        timeLimitSec: 240,
        focusFile: 'Reconciler.java',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Why only bulk SKUs?',
        prompt: 'Click the line that wrongly flags matching bulk SKUs, then pick the cause.',
        file: 'Reconciler.java',
        lines: [9],
        options: [
          '`LinkedHashMap` changes the key order, so SKUs are compared against the wrong counts.',
          '`!=` on `Integer` objects compares references; only values in the Integer cache (-128..127) share an instance.',
          '`actual.get(sku)` returns `null` for large counts because the map rehashes.',
          'The loop should iterate `actual.keySet()` instead of `expected.keySet()`.',
        ],
        correct: 1,
        hints: [
          'The bug depends on the **size** of the number. What in Java behaves differently above 127?',
        ],
        explanation:
          'Line 9 compares two `Integer` references. It "works" in tests with small numbers because of the Integer cache, then fails in production with bulk counts. Use `!want.equals(got)` or, null-safe, `!Objects.equals(want, got)`. Unboxing one side (`want.intValue() != got`) also works but throws on `null`.',
        timeLimitSec: 150,
        focusFile: 'Reconciler.java',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Fix the percentage',
        prompt:
          'Which replacements for the body of `matchRatePercent` return `50` for `(2, 4)` and `66` for `(2, 3)`? Select all that apply.',
        options: [
          '`return matched * 100 / total;`',
          '`return (int) ((double) matched / total * 100);`',
          '`return (int) (matched / total * 100.0);`',
          '`return Math.round(matched / total * 100);`',
          '`return (int) (matched / (double) total) * 100;`',
        ],
        correct: [0, 1],
        hints: [
          'Find the first operation in each expression and ask whether both of its operands are `int`.',
          '`100 / 3` is 33.',
        ],
        explanation:
          '`matched * 100 / total` multiplies first, so `200 / 4 = 50` and `200 / 3 = 66`. Casting `matched` to `double` makes the division floating-point: `0.666... * 100 = 66.66...`, truncated to 66.\n\n`matched / total * 100.0` still does the `int` division first (0) and only then widens. `Math.round(...)` compiles (the `int` widens to `float`, and `Math.round(float)` returns `int`), but it rounds a value that is already 0. In the last option the cast binds tighter than `*`: `(int) 0.5` is 0, then `0 * 100` is 0. Cast placement matters as much as operand types.',
        timeLimitSec: 180,
        focusFile: 'Reconciler.java',
      },
    ],
  },

  // ───────────────────────────────────────────────────────────── C++
  {
    id: 'l2-c-cpp-routes-backtracking',
    title: 'Flight Routes That Remember Too Much',
    level: 2,
    rating: 1550,
    lang: 'cpp',
    domain: 'graph',
    companies: ['google', 'uber', 'optiver'],
    tags: ['recursion', 'backtracking', 'references', 'dfs'],
    summary: 'A DFS route finder shares one path vector by reference. An early return skips the pop_back.',
    context:
      'The travel search lists every itinerary from an origin to a destination. For SYD to PER it returns a duplicated route and a route that flies through Brisbane **after** Adelaide, which has no such leg.',
    files: [
      {
        path: 'main.cpp',
        content: `#include <iostream>
#include <map>
#include <string>
#include <vector>

using Graph = std::map<std::string, std::vector<std::string>>;

void routes(const Graph& g, const std::string& at, const std::string& dest,
            std::vector<std::string>& path, std::vector<std::string>& out) {
    path.push_back(at);
    if (at == dest) {
        std::string s;
        for (size_t i = 0; i < path.size(); ++i) s += (i ? ">" : "") + path[i];
        out.push_back(s);
        return;
    }
    auto it = g.find(at);
    if (it != g.end()) {
        for (const auto& next : it->second) routes(g, next, dest, path, out);
    }
    path.pop_back();
}

int main() {
    Graph g = {
        {"SYD", {"MEL", "BNE"}},
        {"MEL", {"ADL", "PER"}},
        {"ADL", {"PER"}},
        {"BNE", {"PER"}},
    };
    std::vector<std::string> path, out;
    routes(g, "SYD", "PER", path, out);
    for (const auto& r : out) std::cout << r << "\\n";
    std::cout << "leftover: " << path.size() << "\\n";
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Predict the itineraries',
        prompt: 'Predict exactly what the program prints.',
        entry: 'main.cpp',
        answer: 'SYD>MEL>ADL>PER\nSYD>MEL>ADL>PER\nSYD>MEL>ADL>BNE>PER\nleftover: 3',
        options: [
          'SYD>MEL>ADL>PER\nSYD>MEL>PER\nSYD>BNE>PER\nleftover: 0',
          'SYD>MEL>ADL>PER\nSYD>MEL>ADL>PER>PER\nSYD>MEL>ADL>PER>PER>BNE>PER\nleftover: 5',
          'SYD>MEL>ADL>PER\nSYD>MEL>ADL>PER\nSYD>MEL>ADL>BNE>PER\nleftover: 3',
          'SYD>MEL>ADL>PER\nSYD>MEL>PER\nSYD>MEL>BNE>PER\nleftover: 1',
        ],
        hints: [
          'Every call pushes exactly once. Which calls pop?',
          'When the call for ADL finishes, its `pop_back()` removes the **last** element, which is not ADL.',
          'Keep a written stack of `path` after every push and pop.',
        ],
        explanation:
          'Reaching PER pushes it and returns **without popping**. Each caller\'s `pop_back()` then removes the wrong element:\n\n1. `[SYD MEL ADL PER]` is recorded. ADL\'s pop removes PER, leaving `[SYD MEL ADL]`.\n2. MEL tries PER: `[SYD MEL ADL PER]` is recorded again. MEL\'s pop removes PER, leaving `[SYD MEL ADL]`.\n3. SYD tries BNE: push BNE, then PER, record `SYD>MEL>ADL>BNE>PER`. BNE pops PER, SYD pops BNE.\n\nThree elements remain. Because `path` is shared by reference, one missing pop corrupts every later route.',
        timeLimitSec: 300,
        focusFile: 'main.cpp',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Find the missing undo',
        prompt: 'Click the line that breaks the push/pop pairing, then pick the root cause.',
        file: 'main.cpp',
        lines: [15],
        options: [
          '`path` should be `const` because `routes` only reads it.',
          'The early `return` at the destination skips `path.pop_back()`, so the shared path keeps the destination.',
          '`std::map` iteration order makes the DFS visit BNE before MEL.',
          '`s += (i ? ">" : "") + path[i]` adds a separator before the first element.',
        ],
        correct: 1,
        hints: [
          'Backtracking requires every exit from the function to undo the push made at the top.',
        ],
        explanation:
          'Line 15 is an exit that skips the undo. In backtracking with a shared mutable buffer, every path out of the function (including early returns and exceptions) must restore the state it changed. The separator expression is correct: `(i ? ">" : "")` is empty for `i == 0`, and `const char* + std::string` yields a `std::string`.',
        timeLimitSec: 150,
        focusFile: 'main.cpp',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Which fixes are correct in general?',
        prompt:
          'Which changes make `routes` correct for **any** graph (including a destination with outgoing legs)? Select all that apply.',
        options: [
          'Add `path.pop_back();` immediately before the `return;` on line 15.',
          'Change the parameter to `std::vector<std::string> path` (by value) and keep the rest unchanged.',
          'Delete the `return;` on line 15 and keep the rest unchanged.',
          'Move `path.push_back(at);` below the `if (at == dest)` block.',
        ],
        correct: [0, 1],
        hints: [
          'If the destination has outgoing legs, what does removing the `return` do?',
          'Passing by value gives each call its own copy. Is that correct? Is it cheap?',
        ],
        explanation:
          'Popping before the return restores the invariant directly. Passing `path` by value is also correct: each frame gets its own copy, so callers never see changes (it costs a copy per call, which is the usual trade-off).\n\nDeleting the `return` happens to work here because PER has no outgoing legs, but with an edge such as `PER -> SYD` the search would continue *past* the destination. Moving the push below the check means the destination is never added, so recorded routes end at the previous stop.',
        timeLimitSec: 180,
        focusFile: 'main.cpp',
      },
    ],
  },
];

export default problems;
