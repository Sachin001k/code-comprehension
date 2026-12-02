import type { Problem } from '../types';

/**
 * Level 3 "Module Navigator" — slice C.
 * NOTE: code lives in template literals, so backticks are escaped as \` and `${` as \${.
 */
const problems: Problem[] = [
  // ---------------------------------------------------------------------------
  // 1. Python — i18n fallback chain with a resolver cache
  // ---------------------------------------------------------------------------
  {
    id: 'l3-c-py-i18n-fallback-cache',
    title: 'i18n: Portuguese for Everyone',
    level: 3,
    rating: 1580,
    lang: 'python',
    domain: 'i18n',
    companies: ['canva', 'atlassian', 'google'],
    tags: ['i18n', 'fallback-chain', 'memoization', 'cache-keys', 'dependency-injection'],
    summary: 'After a deploy, English users see Portuguese greetings. Follow a message key through the fallback chain and its cache.',
    context:
      'You have joined the localisation platform team. A performance change added a cache to the locale resolver last week. Since then, support has received screenshots of English users seeing "Olá" and Brazilian users seeing English checkout buttons, but only *sometimes*: it depends on who hit the server first after a restart.',
    persona: 'tunnel-vision',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# i18n

Translates message keys for a requested locale, falling back to less specific locales.

## Layout

| Module | Responsibility |
| --- | --- |
| \`i18n/app.py\` | Composition root: message catalog, wiring of resolver, translator and missing-key report |
| \`i18n/catalog.py\` | Read-only \`{locale: {key: message}}\` store |
| \`i18n/resolver.py\` | Builds the fallback chain and finds the first locale that has a key (cached) |
| \`i18n/plural.py\` | Picks the plural category (\`one\` / \`other\`) for a count |
| \`i18n/translator.py\` | \`t(locale, key, count=None, **params)\`: resolve, pluralise, interpolate |
| \`i18n/missing.py\` | Collects keys that no locale could translate |

## Fallback contract

For \`pt-BR\` the chain is \`pt-BR -> pt -> en\` (\`en\` is the default locale).
The first locale in the chain that defines the key wins. A regional locale only needs to
define the keys that differ from its language, e.g. \`pt-BR\` overrides \`checkout\` only.

Plural categories are chosen with the **requested** locale's rules (French treats 0 as
singular), even when the message text comes from a fallback locale.
`,
      },
      {
        path: 'i18n/catalog.py',
        content: `class Catalog:
    """Read-only message store: {locale: {key: message}}."""

    def __init__(self, messages):
        self._messages = messages

    def get(self, locale, key):
        return self._messages.get(locale, {}).get(key)

    def locales(self):
        return sorted(self._messages)
`,
      },
      {
        path: 'i18n/resolver.py',
        content: `class FallbackResolver:
    """Finds the most specific locale that has a message for a key."""

    def __init__(self, catalog, default_locale="en"):
        self._catalog = catalog
        self._default = default_locale
        self._cache = {}

    def chain(self, locale):
        parts = locale.split("-")
        chain = ["-".join(parts[:i]) for i in range(len(parts), 0, -1)]
        if self._default not in chain:
            chain.append(self._default)
        return chain

    def resolve(self, locale, key):
        """Returns (source_locale, message), or (None, None) if no locale has the key."""
        if key in self._cache:
            return self._cache[key]
        for candidate in self.chain(locale):
            message = self._catalog.get(candidate, key)
            if message is not None:
                self._cache[key] = (candidate, message)
                return candidate, message
        return None, None
`,
      },
      {
        path: 'i18n/plural.py',
        content: `def plural_category(locale, count):
    """Tiny CLDR subset. French treats 0 and 1 as 'one'."""
    lang = locale.split("-")[0]
    if lang == "fr":
        return "one" if count in (0, 1) else "other"
    return "one" if count == 1 else "other"
`,
      },
      {
        path: 'i18n/translator.py',
        content: `from i18n.plural import plural_category


class Translator:
    def __init__(self, resolver, on_missing=None):
        self._resolver = resolver
        self._on_missing = on_missing or (lambda locale, key: None)

    def t(self, locale, key, count=None, **params):
        source, message = self._resolver.resolve(locale, key)
        if message is None:
            self._on_missing(locale, key)
            return key
        if isinstance(message, dict):
            message = message[plural_category(locale, count)]
        if count is not None:
            params["count"] = count
        return message.format(**params)
`,
      },
      {
        path: 'i18n/missing.py',
        content: `class MissingKeyReport:
    """Remembers each locale:key pair that could not be translated, once."""

    def __init__(self):
        self.seen = []

    def record(self, locale, key):
        entry = f"{locale}:{key}"
        if entry not in self.seen:
            self.seen.append(entry)
`,
      },
      {
        path: 'i18n/app.py',
        content: `from i18n.catalog import Catalog
from i18n.missing import MissingKeyReport
from i18n.resolver import FallbackResolver
from i18n.translator import Translator

MESSAGES = {
    "en": {
        "greeting": "Hello, {name}!",
        "cart.items": {"one": "{count} item in your cart", "other": "{count} items in your cart"},
        "checkout": "Checkout",
    },
    "pt": {
        "greeting": "Olá, {name}!",
        "cart.items": {"one": "{count} item no carrinho", "other": "{count} itens no carrinho"},
    },
    "pt-BR": {
        "checkout": "Finalizar compra",
    },
    "fr": {
        "greeting": "Bonjour, {name} !",
        "cart.items": {"one": "{count} article dans votre panier", "other": "{count} articles dans votre panier"},
    },
}


def build_translator(messages=MESSAGES, default_locale="en"):
    report = MissingKeyReport()
    resolver = FallbackResolver(Catalog(messages), default_locale)
    return Translator(resolver, on_missing=report.record), report
`,
      },
      {
        path: 'main.py',
        content: `from i18n.app import build_translator

t, report = build_translator()

print(t.t("pt-BR", "greeting", name="Ana"))
print(t.t("en", "greeting", name="Sam"))
print(t.t("fr-CA", "cart.items", count=0))
print(t.t("en", "cart.items", count=0))
print(t.t("en", "checkout"))
print(t.t("pt-BR", "checkout"))
print(t.t("de", "wishlist"))
print(report.seen)
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'Map the modules',
        prompt: 'Before reproducing anything, check your understanding of the wiring. Which statements are true? Select all that apply.',
        options: [
          '`Translator` never imports `MissingKeyReport`; it only receives a callable (`report.record`) through its constructor',
          '`FallbackResolver.chain("pt-BR")` returns `["pt-BR", "pt", "en"]`',
          '`plural_category` is called with the locale the message was *found* in (`source`), not the requested one',
          'A key that no locale defines is never stored in the resolver cache',
          '`Catalog.get` raises `KeyError` for a locale that is not in the catalog',
        ],
        correct: [0, 1, 3],
        hints: [
          'Look at the arguments passed to `plural_category` in `translator.py`. Is `source` used anywhere?',
          'In `resolver.py`, which `return` path writes to `self._cache`?',
        ],
        explanation:
          '`app.py` injects `on_missing=report.record`, so the translator depends only on "something callable" (dependency injection through a callback). `chain` builds `pt-BR`, then `pt`, then appends the default `en`. `plural_category(locale, count)` uses the **requested** locale, as the README demands; `source` is unpacked but unused. Only successful lookups are cached; the miss path returns `(None, None)` without writing. `Catalog.get` uses `.get(locale, {})`, so an unknown locale yields `None`, not an exception.',
        timeLimitSec: 240,
        focusFile: 'i18n/app.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the screenshots',
        prompt: '`main.py` translates a few keys for different locales using one shared translator (as one server process would). What does it print?',
        entry: 'main.py',
        answer:
          "Olá, Ana!\nOlá, Sam!\n0 article dans votre panier\n0 articles dans votre panier\nCheckout\nCheckout\nwishlist\n['de:wishlist']",
        options: [
          "Olá, Ana!\nHello, Sam!\n0 article dans votre panier\n0 items in your cart\nCheckout\nFinalizar compra\nwishlist\n['de:wishlist']",
          "Olá, Ana!\nOlá, Sam!\n0 article dans votre panier\n0 articles dans votre panier\nCheckout\nCheckout\nwishlist\n['de:wishlist']",
          "Olá, Ana!\nOlá, Sam!\n0 article dans votre panier\n0 article dans votre panier\nCheckout\nCheckout\nwishlist\n['de:wishlist']",
          "Olá, Ana!\nOlá, Sam!\n0 articles dans votre panier\n0 articles dans votre panier\nCheckout\nFinalizar compra\nwishlist\n[]",
        ],
        hints: [
          'Write down the cache contents after each call. What exactly is the cache key?',
          'The cached value for `cart.items` is the French plural dict. Which locale is passed to `plural_category` on the second call?',
        ],
        explanation:
          'The cache is keyed by `key` alone. Call 1 resolves `greeting` for `pt-BR` via `pt` and caches `("pt", "Olá, {name}!")`. Call 2 (`en`) hits that entry: **"Olá, Sam!"**. Call 3 caches the French `cart.items` dict; French rules make 0 singular. Call 4 (`en`) gets the French dict from the cache, but `plural_category("en", 0)` is `other`, so it prints the French plural. Call 5 caches English `checkout`, so call 6 (`pt-BR`) gets "Checkout" instead of "Finalizar compra". `de:wishlist` misses everywhere, returns the key and is reported once. The output depends on request order, which is why the bug looked random in production.',
        timeLimitSec: 360,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Point at the root cause',
        prompt: 'Click the line that causes one locale\'s translation to leak into another locale, and choose the root cause.',
        file: 'i18n/resolver.py',
        lines: [18, 19, 23],
        options: [
          'The cache key omits the locale, so the first locale to resolve a key decides the answer for every locale',
          '`chain()` puts the default locale first, so English always wins',
          'The cache should store only the message, not the `(source, message)` tuple',
          '`message is not None` should be `if message:` so empty strings fall back',
        ],
        correct: 0,
        hints: [
          'The result of `resolve` depends on two inputs. How many of them does the cache look at?',
        ],
        explanation:
          '`resolve(locale, key)` is a function of **both** arguments, but it is memoised on `key` only. A cache key must include every input that can change the result. Here that is `(locale, key)`, or alternatively the resolved chain. `chain()` correctly appends the default last. Storing the tuple is fine. The `is not None` test is intentional: an empty translation is still a translation.',
        timeLimitSec: 180,
        focusFile: 'i18n/resolver.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Fix the cache',
        prompt:
          'Fix the resolver so that every locale gets its own correct translation regardless of request order. Keep the cache: a repeated `resolve(locale, key)` must not touch the catalog again.',
        editable: ['i18n/resolver.py'],
        tests: [
          {
            path: 'tests/test_i18n.py',
            content: `from i18n.app import build_translator
from i18n.catalog import Catalog
from i18n.resolver import FallbackResolver


def test_each_locale_gets_its_own_message():
    t, _ = build_translator()
    assert t.t("pt-BR", "greeting", name="A") == "Olá, A!"
    assert t.t("en", "greeting", name="B") == "Hello, B!"
    assert t.t("fr", "greeting", name="C") == "Bonjour, C !"


def test_regional_override_after_default_lookup():
    t, _ = build_translator()
    assert t.t("en", "checkout") == "Checkout"
    assert t.t("pt-BR", "checkout") == "Finalizar compra"
    assert t.t("pt", "checkout") == "Checkout"


def test_plural_forms_follow_requested_locale():
    t, _ = build_translator()
    assert t.t("fr-CA", "cart.items", count=0) == "0 article dans votre panier"
    assert t.t("en", "cart.items", count=0) == "0 items in your cart"
    assert t.t("pt-BR", "cart.items", count=1) == "1 item no carrinho"


def test_cache_is_still_used():
    calls = []

    class CountingCatalog(Catalog):
        def get(self, locale, key):
            calls.append((locale, key))
            return super().get(locale, key)

    r = FallbackResolver(CountingCatalog({"en": {"a": "A"}, "pt": {"a": "P"}}))
    assert r.resolve("pt-BR", "a") == ("pt", "P")
    n = len(calls)
    assert r.resolve("pt-BR", "a") == ("pt", "P")
    assert len(calls) == n
    assert r.resolve("en", "a") == ("en", "A")


def test_missing_keys_reported_once_per_locale():
    t, report = build_translator()
    assert t.t("de", "wishlist") == "wishlist"
    t.t("de", "wishlist")
    t.t("es", "wishlist")
    assert report.seen == ["de:wishlist", "es:wishlist"]
`,
          },
        ],
        solution: {
          'i18n/resolver.py': `class FallbackResolver:
    """Finds the most specific locale that has a message for a key."""

    def __init__(self, catalog, default_locale="en"):
        self._catalog = catalog
        self._default = default_locale
        self._cache = {}

    def chain(self, locale):
        parts = locale.split("-")
        chain = ["-".join(parts[:i]) for i in range(len(parts), 0, -1)]
        if self._default not in chain:
            chain.append(self._default)
        return chain

    def resolve(self, locale, key):
        """Returns (source_locale, message), or (None, None) if no locale has the key."""
        cache_key = (locale, key)
        if cache_key in self._cache:
            return self._cache[cache_key]
        for candidate in self.chain(locale):
            message = self._catalog.get(candidate, key)
            if message is not None:
                self._cache[cache_key] = (candidate, message)
                return candidate, message
        return None, None
`,
        },
        hints: [
          'List every argument that can change what `resolve` returns.',
          'Tuples are hashable: `self._cache[(locale, key)]` is a valid dict key.',
        ],
        explanation:
          'Keying the cache on `(locale, key)` makes the memoised function match the real one: same inputs, same output. The fix stays inside the resolver. Other modules never knew the cache existed, which is exactly why the bug surfaced far away in the translator output. A finer-grained alternative is caching per `(candidate, key)` inside the loop, which shares work between `pt-BR` and `pt`. Either passes, as long as no locale\'s answer is reused for another.',
        timeLimitSec: 480,
        focusFile: 'i18n/resolver.py',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 2. Python — CLI argument parser with a leaking default
  // ---------------------------------------------------------------------------
  {
    id: 'l3-c-py-cli-batch-parser',
    title: 'Deploy CLI: Tags From Another Line',
    level: 3,
    rating: 1680,
    lang: 'python',
    domain: 'cli',
    companies: ['google', 'microsoft', 'generic'],
    tags: ['argument-parsing', 'tokenizer', 'mutable-default', 'aliasing', 'command-dispatch'],
    summary: 'In batch mode, every deploy inherits the tags of the deploys before it. Trace argv through tokenizer, parser and dispatcher.',
    context:
      'The release team runs the in-house `tool` CLI in **batch mode**: one Python process reads a file of commands and runs each line. Yesterday a plain `deploy web --env=prod` went out tagged `canary`, and the canary router sent 100% of production traffic to it. Running the same line on its own produces no tags.',
    persona: 'confident-intern',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# tool

A tiny argparse-like CLI used by release automation.

## Layout

| Module | Responsibility |
| --- | --- |
| \`cli/spec.py\` | \`Option\` and \`Command\` declarations, \`UsageError\` |
| \`cli/tokenizer.py\` | argv -> \`(kind, name, value)\` tokens (\`--a=b\`, \`-abc\`, \`--\`) |
| \`cli/parser.py\` | tokens + command spec -> \`(values, positionals)\` |
| \`cli/commands.py\` | The command registry (\`COMMANDS\`) and handlers |
| \`cli/app.py\` | \`run(argv)\`: dispatch, usage errors, exit codes |

## Options

- \`takes_value=False\` makes a flag: present means \`True\`.
- \`multiple=True\` collects every occurrence into a list (e.g. \`-t a -t b\`).
- Short flags can be grouped: \`-nt v1\` is \`-n -t v1\`.

Batch mode calls \`run()\` once per line **in the same process**.
`,
      },
      {
        path: 'cli/spec.py',
        content: `class UsageError(Exception):
    pass


class Option:
    """Declares one --long option. dest is the long name with dashes as underscores."""

    def __init__(self, name, short=None, takes_value=True, default=None, multiple=False):
        self.name = name
        self.short = short
        self.takes_value = takes_value
        self.default = default
        self.multiple = multiple
        self.dest = name.replace("-", "_")


class Command:
    def __init__(self, name, options, handler):
        self.name = name
        self.options = options
        self.handler = handler

    def find(self, token_name):
        for opt in self.options:
            if token_name in (opt.name, opt.short):
                return opt
        raise UsageError(f"unknown option: {token_name}")
`,
      },
      {
        path: 'cli/tokenizer.py',
        content: `def tokenize(argv):
    """Turns argv into (kind, name, value) tuples.

    --name=value -> ("opt", "name", "value")
    --name       -> ("opt", "name", None)
    -abc         -> ("opt", "a", None), ("opt", "b", None), ("opt", "c", None)
    --           -> every later argument is positional
    anything else -> ("pos", None, arg)
    """
    tokens = []
    rest_positional = False
    for arg in argv:
        if rest_positional:
            tokens.append(("pos", None, arg))
        elif arg == "--":
            rest_positional = True
        elif arg.startswith("--"):
            name, eq, value = arg[2:].partition("=")
            tokens.append(("opt", name, value if eq else None))
        elif arg.startswith("-") and len(arg) > 1:
            for ch in arg[1:]:
                tokens.append(("opt", ch, None))
        else:
            tokens.append(("pos", None, arg))
    return tokens
`,
      },
      {
        path: 'cli/parser.py',
        content: `from cli.spec import UsageError
from cli.tokenizer import tokenize


def parse(command, argv):
    """Returns (values, positionals) for one invocation of a command."""
    values = {opt.dest: opt.default for opt in command.options}
    positionals = []
    tokens = tokenize(argv)
    i = 0
    while i < len(tokens):
        kind, name, value = tokens[i]
        i += 1
        if kind == "pos":
            positionals.append(value)
            continue
        opt = command.find(name)
        if not opt.takes_value:
            values[opt.dest] = True
            continue
        if value is None:
            if i >= len(tokens) or tokens[i][0] != "pos":
                raise UsageError(f"--{opt.name} needs a value")
            value = tokens[i][2]
            i += 1
        if opt.multiple:
            values[opt.dest].append(value)
        else:
            values[opt.dest] = value
    return values, positionals
`,
      },
      {
        path: 'cli/commands.py',
        content: `from cli.spec import Command, Option


def deploy(values, positionals):
    service = positionals[0] if positionals else "?"
    mode = "dry-run" if values["dry_run"] else "live"
    return f"deploy {service} env={values['env']} tags={values['tag']} {mode}"


def rollback(values, positionals):
    service = positionals[0] if positionals else "?"
    return f"rollback {service} steps={values['steps']}"


COMMANDS = {
    "deploy": Command(
        "deploy",
        [
            Option("env", short="e", default="staging"),
            Option("tag", short="t", default=[], multiple=True),
            Option("dry-run", short="n", takes_value=False, default=False),
        ],
        deploy,
    ),
    "rollback": Command("rollback", [Option("steps", short="s", default="1")], rollback),
}
`,
      },
      {
        path: 'cli/app.py',
        content: `from cli.commands import COMMANDS
from cli.parser import parse
from cli.spec import UsageError


def run(argv, out=print):
    if not argv or argv[0] not in COMMANDS:
        out("usage: tool <" + "|".join(sorted(COMMANDS)) + "> [options]")
        return 2
    command = COMMANDS[argv[0]]
    try:
        values, positionals = parse(command, argv[1:])
    except UsageError as exc:
        out(f"error: {exc}")
        return 2
    out(command.handler(values, positionals))
    return 0
`,
      },
      {
        path: 'main.py',
        content: `import shlex

from cli.app import run

BATCH = """
deploy api -t v2 --tag=canary -n
deploy web --env=prod
rollback api --steps
deploy worker -nt hotfix
"""

for line in BATCH.strip().splitlines():
    code = run(shlex.split(line))
    print("exit", code)
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Trace one batch line',
        prompt: 'Order the steps that run for the batch line `deploy worker -nt hotfix`, from `run()` to the printed result.',
        items: [
          'run() looks up COMMANDS["deploy"] using argv[0]',
          'parse() builds the values dict from each Option\'s default',
          'tokenize() splits "-nt" into two option tokens, n and t',
          'Command.find("n") returns the dry-run flag and parse() stores True',
          'Command.find("t") returns the tag option; parse() consumes "hotfix" as its value',
          'parse() appends "hotfix" to values["tag"]',
          'deploy() formats the summary string from values and positionals',
          'run() passes the string to out() and returns 0',
        ],
        hints: [
          '`parse` calls `tokenize` *after* it has prepared `values`.',
          '`-t` has no `=value`, so its value comes from the next token, which must be positional.',
        ],
        explanation:
          '`run` dispatches on `argv[0]`. `parse` first seeds `values` from the declared defaults, then tokenises the rest. `-nt` becomes `("opt","n",None), ("opt","t",None)`; `n` is a flag (`takes_value=False`) and `t` takes the next positional token, `hotfix`. Because `tag` is `multiple=True`, the value is **appended** to whatever list `values["tag"]` already refers to. Keep that last step in mind.',
        timeLimitSec: 300,
        focusFile: 'cli/parser.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Run the batch',
        prompt: 'Predict the full output of `main.py`.',
        entry: 'main.py',
        answer:
          "deploy api env=staging tags=['v2', 'canary'] dry-run\nexit 0\ndeploy web env=prod tags=['v2', 'canary'] live\nexit 0\nerror: --steps needs a value\nexit 2\ndeploy worker env=staging tags=['v2', 'canary', 'hotfix'] dry-run\nexit 0",
        options: [
          "deploy api env=staging tags=['v2', 'canary'] dry-run\nexit 0\ndeploy web env=prod tags=[] live\nexit 0\nerror: --steps needs a value\nexit 2\ndeploy worker env=staging tags=['hotfix'] dry-run\nexit 0",
          "deploy api env=staging tags=['v2', 'canary'] dry-run\nexit 0\ndeploy web env=prod tags=['v2', 'canary'] live\nexit 0\nerror: --steps needs a value\nexit 2\ndeploy worker env=staging tags=['v2', 'canary', 'hotfix'] dry-run\nexit 0",
          "deploy api env=staging tags=['v2', 'canary'] dry-run\nexit 0\ndeploy web env=prod tags=['v2', 'canary'] live\nexit 0\nrollback api steps=1\nexit 0\ndeploy worker env=staging tags=['v2', 'canary', 'hotfix'] dry-run\nexit 0",
          "deploy api env=staging tags=['v2', 'canary'] dry-run\nexit 0\ndeploy web env=prod tags=['v2', 'canary'] dry-run\nexit 0\nerror: --steps needs a value\nexit 2\ndeploy worker env=staging tags=['v2', 'canary', 'hotfix'] dry-run\nexit 0",
        ],
        hints: [
          'How many list objects are created for the `tag` default over the whole batch?',
          '`--steps` has no `=`, and it is the last argument. What does `parse` do when there is no next positional token?',
        ],
        explanation:
          '`Option("tag", default=[])` is evaluated **once**, when `cli/commands.py` is imported. `parse` copies the *reference* into `values`, and `.append` mutates that single list, so the declared default itself grows. Line 2 has no `-t` but prints the tags from line 1. Line 4 appends `hotfix` to the same list. The `dry_run` flag is a plain assignment (`values[...] = True`) on a fresh dict, so it does not leak. `--steps` with nothing after it raises `UsageError`, giving exit code 2.',
        timeLimitSec: 360,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'A copy, but which one?',
        prompt: 'The assistant proposes a one-line fix in `cli/parser.py`. Should you accept it?',
        persona: 'confident-intern',
        request: 'Tags from one batch line show up in the next one. Fix parse().',
        aiReply: `Classic shared-state bug: \`values\` is built straight from the spec. Just copy it so each parse gets its own dict:

\`\`\`python
    values = dict({opt.dest: opt.default for opt in command.options})
\`\`\`

Now every invocation starts from a fresh copy of the defaults. ✅`,
        options: [
          'Accept: each call now gets its own dictionary, so nothing can leak',
          'Reject: the dict was already new on every call; the shared object is the list inside it, and a shallow copy still references that same list',
          'Reject: `dict()` cannot be called on a dict comprehension',
          'Reject: it breaks flags, because `True` cannot be stored in a copied dict',
        ],
        correct: 1,
        hints: [
          'The comprehension already runs on every call. Is the *dict* really what is shared?',
          'After the fix, compare `values["tag"] is COMMANDS["deploy"].options[1].default`.',
        ],
        explanation:
          'A dict comprehension already creates a new dict on every call, so wrapping it in `dict()` changes nothing. The aliasing is one level deeper: the **value** stored under `"tag"` is the one list object created at import time. A shallow copy copies the references, not the lists. The fix must create a new list per parse, e.g. `list(opt.default or [])` for `multiple` options, or declare defaults immutably (a tuple) and build the list in the parser.',
        timeLimitSec: 240,
        focusFile: 'cli/parser.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Stop the leak',
        prompt:
          'Fix the bug so that every `run()` / `parse()` call starts from the declared defaults, and the declared defaults are never modified. Existing behaviour (flags, grouped shorts, `--`, usage errors) must not change.',
        editable: ['cli/parser.py', 'cli/spec.py', 'cli/commands.py'],
        tests: [
          {
            path: 'tests/test_cli.py',
            content: `from cli.app import run
from cli.commands import COMMANDS
from cli.parser import parse


def capture(argv):
    out = []
    code = run(argv, out=out.append)
    return code, out


def test_tags_do_not_leak_between_runs():
    assert capture(["deploy", "api", "-t", "v2"]) == (0, ["deploy api env=staging tags=['v2'] live"])
    assert capture(["deploy", "web"]) == (0, ["deploy web env=staging tags=[] live"])


def test_declared_default_not_mutated():
    parse(COMMANDS["deploy"], ["-t", "x", "--tag=y"])
    opt = [o for o in COMMANDS["deploy"].options if o.dest == "tag"][0]
    assert list(opt.default) == []


def test_parse_results_are_independent():
    a, _ = parse(COMMANDS["deploy"], ["-t", "one"])
    b, _ = parse(COMMANDS["deploy"], [])
    assert a["tag"] == ["one"]
    assert b["tag"] == []
    assert a["tag"] is not b["tag"]


def test_existing_behaviour_kept():
    assert capture(["deploy", "worker", "-nt", "hotfix", "--env=prod"]) == (
        0,
        ["deploy worker env=prod tags=['hotfix'] dry-run"],
    )
    assert capture(["rollback", "api", "--steps"]) == (2, ["error: --steps needs a value"])
    assert capture(["rollback", "api", "-s", "3"]) == (0, ["rollback api steps=3"])
    assert capture(["deploy", "--", "-weird"]) == (0, ["deploy -weird env=staging tags=[] live"])
    assert capture(["deploy", "--region=eu"]) == (2, ["error: unknown option: region"])
`,
          },
        ],
        solution: {
          'cli/parser.py': `from cli.spec import UsageError
from cli.tokenizer import tokenize


def initial_value(opt):
    """A fresh value per invocation: never hand out the declared default list itself."""
    if opt.multiple:
        return list(opt.default or [])
    return opt.default


def parse(command, argv):
    """Returns (values, positionals) for one invocation of a command."""
    values = {opt.dest: initial_value(opt) for opt in command.options}
    positionals = []
    tokens = tokenize(argv)
    i = 0
    while i < len(tokens):
        kind, name, value = tokens[i]
        i += 1
        if kind == "pos":
            positionals.append(value)
            continue
        opt = command.find(name)
        if not opt.takes_value:
            values[opt.dest] = True
            continue
        if value is None:
            if i >= len(tokens) or tokens[i][0] != "pos":
                raise UsageError(f"--{opt.name} needs a value")
            value = tokens[i][2]
            i += 1
        if opt.multiple:
            values[opt.dest].append(value)
        else:
            values[opt.dest] = value
    return values, positionals
`,
        },
        hints: [
          'The object that survives between calls is created in `cli/commands.py` at import time. Where is it handed out?',
          'For `multiple` options, start each parse with `list(opt.default or [])`.',
        ],
        explanation:
          'The registry is module-level state that lives as long as the process. Anything handed out from it must be copied before it is mutated. Creating a new list per parse (`list(opt.default or [])`) makes each invocation independent and keeps the spec immutable. This is the same failure mode as Python\'s `def f(x=[])` mutable default, just spread across two files: the default is declared in `commands.py` and mutated in `parser.py`. Declaring `default=()` and converting in the parser would also work.',
        timeLimitSec: 480,
        focusFile: 'cli/parser.py',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 3. TypeScript — Koa-style middleware pipeline with a non-awaited next()
  // ---------------------------------------------------------------------------
  {
    id: 'l3-c-ts-middleware-await-next',
    title: 'API Gateway: The Response That Left Early',
    level: 3,
    rating: 1780,
    lang: 'typescript',
    domain: 'http-middleware',
    companies: ['stripe', 'uber', 'amazon'],
    tags: ['middleware', 'onion-model', 'async-await', 'error-boundary', 'dependency-injection'],
    summary: 'Authenticated order lookups return an empty 404 and errors escape the error boundary. Walk the onion.',
    context:
      'You own the orders gateway. Public endpoints work fine, but every **authenticated** request returns `404` with an empty body, even for orders that exist. On-call also sees "unhandled promise rejection" warnings for unknown order ids, even though there is an error-boundary middleware. The repository fakes a 5 ms database round trip.',
    persona: 'api-dreamer',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# orders-gateway

A Koa-style middleware pipeline ("onion model").

## Layout

| File | Responsibility |
| --- | --- |
| \`src/types.ts\` | \`Ctx\`, \`Middleware\`, \`Next\` |
| \`src/pipeline.ts\` | \`Pipeline.use()\` and \`handle(req)\`: runs middleware in order |
| \`src/middleware/accessLog.ts\` | Logs \`> METHOD path\` on the way in, \`< status\` on the way out |
| \`src/middleware/errors.ts\` | \`HttpError\` + \`errorBoundary()\`: turns thrown errors into responses |
| \`src/middleware/auth.ts\` | \`requireApiKey(keys)\`: resolves the tenant from \`x-api-key\` |
| \`src/router.ts\` | \`Router.get(path, handler)\` with \`:params\`; \`middleware()\` |
| \`src/orders.ts\` | \`OrderRepo\` (injected) and the order routes |
| \`src/app.ts\` | Composition root: wiring order of the middleware |

## The onion

Each middleware receives \`next\`. Code **before** \`await next()\` runs on the way in;
code **after** it runs once everything downstream has finished (including async work).
A middleware that does not await (or return) \`next()\` cuts the onion in half.
`,
      },
      {
        path: 'src/types.ts',
        content: `export interface Req {
  method: string;
  path: string;
  headers: Record<string, string>;
}

export interface Res {
  status: number;
  body: unknown;
}

export interface Ctx {
  req: Req;
  res: Res;
  state: Record<string, unknown>;
  log: string[];
}

export type Next = () => Promise<void>;
export type Middleware = (ctx: Ctx, next: Next) => Promise<void> | void;
`,
      },
      {
        path: 'src/pipeline.ts',
        content: `import type { Ctx, Middleware, Req } from './types';

export class Pipeline {
  private stack: Middleware[] = [];

  use(mw: Middleware): this {
    this.stack.push(mw);
    return this;
  }

  async handle(req: Req): Promise<Ctx> {
    const ctx: Ctx = { req, res: { status: 404, body: null }, state: {}, log: [] };
    const dispatch = async (i: number): Promise<void> => {
      const mw = this.stack[i];
      if (!mw) return;
      await mw(ctx, () => dispatch(i + 1));
    };
    await dispatch(0);
    return ctx;
  }
}
`,
      },
      {
        path: 'src/middleware/accessLog.ts',
        content: `import type { Middleware } from '../types';

export function accessLog(): Middleware {
  return async (ctx, next) => {
    ctx.log.push('> ' + ctx.req.method + ' ' + ctx.req.path);
    await next();
    ctx.log.push('< ' + ctx.res.status);
  };
}
`,
      },
      {
        path: 'src/middleware/errors.ts',
        content: `import type { Middleware } from '../types';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function errorBoundary(): Middleware {
  return async (ctx, next) => {
    try {
      await next();
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      ctx.res.status = status;
      ctx.res.body = { error: status === 500 ? 'internal' : (err as Error).message };
      ctx.log.push('! ' + (err as Error).message);
    }
  };
}
`,
      },
      {
        path: 'src/middleware/auth.ts',
        content: `import type { Middleware } from '../types';
import { HttpError } from './errors';

export function requireApiKey(keys: Map<string, string>): Middleware {
  return async (ctx, next) => {
    if (ctx.req.path.startsWith('/public/')) {
      return next();
    }
    const key = ctx.req.headers['x-api-key'];
    const tenant = key ? keys.get(key) : undefined;
    if (!tenant) {
      throw new HttpError(401, 'missing or invalid api key');
    }
    ctx.state.tenant = tenant;
    next();
  };
}
`,
      },
      {
        path: 'src/router.ts',
        content: `import type { Ctx, Middleware } from './types';

type Handler = (ctx: Ctx, params: Record<string, string>) => Promise<void>;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  get(path: string, handler: Handler): this {
    const keys: string[] = [];
    const source = path.replace(/:(\\w+)/g, (_m: string, k: string) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.routes.push({ method: 'GET', pattern: new RegExp('^' + source + '$'), keys, handler });
    return this;
  }

  middleware(): Middleware {
    return async (ctx, next) => {
      for (const r of this.routes) {
        if (r.method !== ctx.req.method) continue;
        const m = r.pattern.exec(ctx.req.path);
        if (!m) continue;
        const params: Record<string, string> = {};
        r.keys.forEach((k, i) => (params[k] = m[i + 1]));
        await r.handler(ctx, params);
        return;
      }
      await next();
    };
  }
}
`,
      },
      {
        path: 'src/orders.ts',
        content: `import { HttpError } from './middleware/errors';
import type { Router } from './router';

export interface Order {
  id: string;
  total: number;
}

export interface OrderRepo {
  find(tenant: string, id: string): Promise<Order | undefined>;
}

export class InMemoryOrderRepo implements OrderRepo {
  constructor(private rows: Record<string, Order[]>) {}

  async find(tenant: string, id: string): Promise<Order | undefined> {
    await new Promise((r) => setTimeout(r, 5)); // simulated DB round trip
    return (this.rows[tenant] ?? []).find((o) => o.id === id);
  }
}

export function registerOrderRoutes(router: Router, repo: OrderRepo): void {
  router.get('/public/health', async (ctx) => {
    ctx.res.status = 200;
    ctx.res.body = { ok: true };
  });
  router.get('/orders/:id', async (ctx, params) => {
    const order = await repo.find(ctx.state.tenant as string, params.id);
    if (!order) throw new HttpError(404, 'order ' + params.id + ' not found');
    ctx.res.status = 200;
    ctx.res.body = order;
  });
}
`,
      },
      {
        path: 'src/app.ts',
        content: `import { accessLog } from './middleware/accessLog';
import { requireApiKey } from './middleware/auth';
import { errorBoundary } from './middleware/errors';
import type { OrderRepo } from './orders';
import { registerOrderRoutes } from './orders';
import { Pipeline } from './pipeline';
import { Router } from './router';

export function createApp(repo: OrderRepo, apiKeys: Map<string, string>): Pipeline {
  const router = new Router();
  registerOrderRoutes(router, repo);
  return new Pipeline()
    .use(accessLog())
    .use(errorBoundary())
    .use(requireApiKey(apiKeys))
    .use(router.middleware());
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { createApp } from './app';
import { InMemoryOrderRepo } from './orders';

async function main(): Promise<void> {
  const repo = new InMemoryOrderRepo({ acme: [{ id: '7', total: 120 }] });
  const app = createApp(repo, new Map([['k-acme', 'acme']]));
  const requests = [
    { method: 'GET', path: '/public/health', headers: {} },
    { method: 'GET', path: '/orders/7', headers: { 'x-api-key': 'k-acme' } },
    { method: 'GET', path: '/orders/7', headers: {} },
  ];
  for (const req of requests) {
    const ctx = await app.handle(req);
    console.log(ctx.res.status, JSON.stringify(ctx.res.body), '|', ctx.log.join(' '));
  }
}

main();
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Walk the onion (as designed)',
        prompt:
          'Ignore the bug for now. Order the steps for an **authenticated** `GET /orders/7` with a valid key, as the README says the pipeline *should* run it.',
        items: [
          'accessLog pushes "> GET /orders/7"',
          'errorBoundary enters its try block and awaits next()',
          'requireApiKey maps x-api-key to a tenant and stores it in ctx.state',
          'Router middleware matches /orders/:id and extracts params.id = "7"',
          'The handler awaits repo.find(tenant, "7")',
          'The handler sets status 200 and the order as body',
          'errorBoundary\'s await next() resolves without an exception',
          'accessLog pushes "< 200"',
        ],
        hints: [
          'Registration order in `src/app.ts` is the order on the way **in**.',
          'Code after `await next()` runs on the way **out**, innermost first.',
        ],
        explanation:
          '`Pipeline.handle` calls `dispatch(0)`, and each `next` is `() => dispatch(i + 1)`. On the way in: accessLog, errorBoundary, auth, router, handler. On the way out the awaits unwind in reverse: errorBoundary\'s `try` completes, then accessLog logs the final status. That ordering only holds if **every** middleware awaits or returns `next()`.',
        timeLimitSec: 300,
        focusFile: 'src/app.ts',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'What does the client actually get?',
        prompt: 'Now run the real code. Predict the output of `src/main.ts`.',
        entry: 'src/main.ts',
        answer:
          '200 {"ok":true} | > GET /public/health < 200\n404 null | > GET /orders/7 < 404\n401 {"error":"missing or invalid api key"} | > GET /orders/7 ! missing or invalid api key < 401',
        options: [
          '200 {"ok":true} | > GET /public/health < 200\n200 {"id":"7","total":120} | > GET /orders/7 < 200\n401 {"error":"missing or invalid api key"} | > GET /orders/7 ! missing or invalid api key < 401',
          '200 {"ok":true} | > GET /public/health < 200\n404 null | > GET /orders/7 < 404\n401 {"error":"missing or invalid api key"} | > GET /orders/7 ! missing or invalid api key < 401',
          '404 null | > GET /public/health < 404\n404 null | > GET /orders/7 < 404\n401 {"error":"missing or invalid api key"} | > GET /orders/7 ! missing or invalid api key < 401',
          '200 {"ok":true} | > GET /public/health < 200\n404 null | > GET /orders/7 < 404\n404 null | > GET /orders/7 < 404',
        ],
        hints: [
          'Compare how `requireApiKey` calls `next` on the public branch versus the authenticated branch.',
          'The repo waits 5 ms on a timer. Does anything upstream wait for it on the authenticated path?',
          'The 401 is thrown *before* the problematic line.',
        ],
        explanation:
          'Public path: `return next()` hands the router\'s promise back, so everything is awaited: 200. Authenticated path: `next();` starts the router, which runs synchronously until the handler hits `await repo.find(...)` on a 5 ms timer, and then auth\'s async function **returns immediately**. errorBoundary and accessLog unwind, `handle` resolves, and the client gets the default `404 null`. Five milliseconds later the handler sets 200 on a response nobody reads. The missing key throws synchronously inside auth\'s async function, so its promise rejects and errorBoundary catches it: 401. For an unknown order, the handler\'s later `throw` rejects a promise nobody awaits, which explains the "unhandled rejection" warnings.',
        timeLimitSec: 420,
        focusFile: 'src/middleware/auth.ts',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Find the cut in the onion',
        prompt: 'Click the line that detaches the downstream middleware from the rest of the pipeline, and choose the root cause.',
        file: 'src/middleware/auth.ts',
        lines: [15],
        options: [
          '`next()` is neither awaited nor returned, so auth\'s promise resolves before the router and handler finish, and their errors bypass errorBoundary',
          'The public-path check should use `===` instead of `startsWith`',
          '`throw` inside an async middleware cannot be caught by an upstream `try/catch`',
          'errorBoundary must be registered after requireApiKey to catch its errors',
        ],
        correct: 0,
        hints: ['Two lines in this file call `next`. Only one of them keeps the promise.'],
        explanation:
          'In an async middleware, `next()` returns the promise for **everything downstream**. Dropping it means the upstream `await next()` (in errorBoundary and accessLog) only waits for auth\'s own body. A throw inside an async function becomes a rejection of *that function\'s* promise, which the upstream `await` does catch, as the 401 case shows. errorBoundary must be **before** auth to catch its errors, and it is.',
        timeLimitSec: 180,
        focusFile: 'src/middleware/auth.ts',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Reconnect the pipeline',
        prompt:
          'Fix the gateway so that authenticated requests return the handler\'s response, handler errors (such as unknown orders) are turned into responses by `errorBoundary`, and the access log records the **final** status.',
        editable: ['src/middleware/auth.ts'],
        tests: [
          {
            path: 'tests/gateway.test.ts',
            content: `import { createApp } from '../src/app';
import { InMemoryOrderRepo } from '../src/orders';

function setup() {
  const repo = new InMemoryOrderRepo({ acme: [{ id: '7', total: 120 }], globex: [{ id: '8', total: 5 }] });
  return createApp(repo, new Map([['k-acme', 'acme'], ['k-globex', 'globex']]));
}

function get(path: string, key?: string) {
  return { method: 'GET', path, headers: key ? { 'x-api-key': key } : {} };
}

test('authenticated lookup returns the order and logs the final status', async () => {
  const ctx = await setup().handle(get('/orders/7', 'k-acme'));
  expect(ctx.res.status).toBe(200);
  expect(ctx.res.body).toEqual({ id: '7', total: 120 });
  expect(ctx.log).toEqual(['> GET /orders/7', '< 200']);
});

test('handler errors are caught by the error boundary (tenant isolation)', async () => {
  const ctx = await setup().handle(get('/orders/7', 'k-globex'));
  expect(ctx.res.status).toBe(404);
  expect(ctx.res.body).toEqual({ error: 'order 7 not found' });
  expect(ctx.log).toEqual(['> GET /orders/7', '! order 7 not found', '< 404']);
});

test('public and anonymous behaviour unchanged', async () => {
  const app = setup();
  const health = await app.handle(get('/public/health'));
  expect(health.res.status).toBe(200);
  const anon = await app.handle(get('/orders/7'));
  expect(anon.res.status).toBe(401);
  expect(anon.res.body).toEqual({ error: 'missing or invalid api key' });
});

test('unknown route with a valid key falls through to the default 404', async () => {
  const ctx = await setup().handle(get('/nope', 'k-acme'));
  expect(ctx.res.status).toBe(404);
  expect(ctx.res.body).toBeNull();
  expect(ctx.log).toEqual(['> GET /nope', '< 404']);
});
`,
          },
        ],
        solution: {
          'src/middleware/auth.ts': `import type { Middleware } from '../types';
import { HttpError } from './errors';

export function requireApiKey(keys: Map<string, string>): Middleware {
  return async (ctx, next) => {
    if (ctx.req.path.startsWith('/public/')) {
      return next();
    }
    const key = ctx.req.headers['x-api-key'];
    const tenant = key ? keys.get(key) : undefined;
    if (!tenant) {
      throw new HttpError(401, 'missing or invalid api key');
    }
    ctx.state.tenant = tenant;
    await next();
  };
}
`,
        },
        hints: [
          'One keyword fixes it.',
          'Either `await next();` or `return next();` keeps the downstream promise in the chain.',
        ],
        explanation:
          '`await next()` restores the contract: auth\'s promise now settles only after the router and handler settle, and a downstream rejection propagates up to errorBoundary\'s `try`. `return next()` works too, because an async function adopts a returned promise. The lesson for multi-file pipelines: a missing `await` in **one** middleware breaks guarantees for the middlewares around it, in other files. Linters flag this as "floating promise" (`@typescript-eslint/no-floating-promises`).',
        timeLimitSec: 420,
        focusFile: 'src/middleware/auth.ts',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 4. JavaScript — ORM-like repository with lifecycle events and dirty checking
  // ---------------------------------------------------------------------------
  {
    id: 'l3-c-js-repository-dirty-check',
    title: 'Repository Layer: The Silent Update',
    level: 3,
    rating: 1840,
    lang: 'javascript',
    domain: 'orm',
    companies: ['meta', 'atlassian', 'canva'],
    tags: ['repository-pattern', 'event-emitter', 'dirty-checking', 'aliasing', 'lifecycle-hooks'],
    summary: 'Plan upgrades never reach the audit log, and unsaved edits end up in the database. Follow an entity from load to save.',
    context:
      'Compliance flagged two problems with the user service: (1) plan changes are not in the audit log, and (2) a support script that only *previewed* an email change somehow changed the stored email, skipping the lower-casing hook. The persistence layer is a small home-grown ORM: a `Database` of `Table`s, a generic `Repository` with dirty checking, and lifecycle events on an `Emitter`.',
    persona: 'lazy-copier',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# users-service

## Layout

| File | Responsibility |
| --- | --- |
| \`src/db.js\` | \`Database\` / \`Table\`: in-memory rows keyed by id |
| \`src/emitter.js\` | Minimal synchronous event emitter |
| \`src/diff.js\` | \`diff(before, after)\`: sorted list of changed field names |
| \`src/repository.js\` | Generic \`Repository\`: \`findById\`, \`save\` with dirty checking + events |
| \`src/users.js\` | \`UserRepository\`: normalises emails in \`users:beforeSave\` |
| \`src/audit.js\` | \`AuditLog\`: listens to \`users:created\` / \`users:updated\` |
| \`src/app.js\` | Composition root |

## Persistence contract

- Entities returned by \`findById\` are **detached**: editing one changes nothing until \`save()\`.
- \`save()\` emits \`<table>:beforeSave\`, compares the entity with the stored row, writes only
  if something changed, then emits \`<table>:updated\` with the changed field names.
`,
      },
      {
        path: 'src/db.js',
        content: `class Table {
  constructor() {
    this.rows = new Map();
    this.nextId = 1;
  }

  insert(data) {
    const row = { ...data, id: this.nextId++ };
    this.rows.set(row.id, row);
    return { ...row };
  }

  get(id) {
    return this.rows.get(id);
  }

  update(id, data) {
    if (!this.rows.has(id)) throw new Error('no row ' + id);
    const row = { ...data, id };
    this.rows.set(id, row);
    return { ...row };
  }
}

class Database {
  constructor() {
    this.tables = new Map();
  }

  table(name) {
    if (!this.tables.has(name)) this.tables.set(name, new Table());
    return this.tables.get(name);
  }
}

module.exports = { Database };
`,
      },
      {
        path: 'src/emitter.js',
        content: `class Emitter {
  constructor() {
    this.listeners = {};
  }

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) {
    this.listeners[event] = (this.listeners[event] || []).filter((f) => f !== fn);
  }

  emit(event, payload) {
    for (const fn of this.listeners[event] || []) fn(payload);
  }
}

module.exports = { Emitter };
`,
      },
      {
        path: 'src/diff.js',
        content: `function diff(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => before[k] !== after[k]).sort();
}

module.exports = { diff };
`,
      },
      {
        path: 'src/repository.js',
        content: `const { diff } = require('./diff');

class Repository {
  constructor(db, tableName, events) {
    this.table = db.table(tableName);
    this.name = tableName;
    this.events = events;
  }

  findById(id) {
    return this.table.get(id) || null;
  }

  save(entity) {
    this.events.emit(this.name + ':beforeSave', entity);
    if (entity.id == null) {
      const row = this.table.insert(entity);
      entity.id = row.id;
      this.events.emit(this.name + ':created', { id: row.id });
      return entity;
    }
    const current = this.table.get(entity.id);
    const changed = diff(current, entity);
    if (changed.length === 0) return entity;
    this.table.update(entity.id, entity);
    this.events.emit(this.name + ':updated', { id: entity.id, changed });
    return entity;
  }
}

module.exports = { Repository };
`,
      },
      {
        path: 'src/users.js',
        content: `const { Repository } = require('./repository');

class UserRepository extends Repository {
  constructor(db, events) {
    super(db, 'users', events);
    events.on('users:beforeSave', (user) => {
      user.email = user.email.trim().toLowerCase();
    });
  }
}

module.exports = { UserRepository };
`,
      },
      {
        path: 'src/audit.js',
        content: `class AuditLog {
  constructor(events) {
    this.entries = [];
    events.on('users:created', (e) => this.entries.push('created users#' + e.id));
    events.on('users:updated', (e) => this.entries.push('updated users#' + e.id + ' ' + e.changed.join(',')));
  }
}

module.exports = { AuditLog };
`,
      },
      {
        path: 'src/app.js',
        content: `const { AuditLog } = require('./audit');
const { Database } = require('./db');
const { Emitter } = require('./emitter');
const { UserRepository } = require('./users');

function createApp() {
  const db = new Database();
  const events = new Emitter();
  const audit = new AuditLog(events);
  const users = new UserRepository(db, events);
  return { db, events, audit, users };
}

module.exports = { createApp };
`,
      },
      {
        path: 'main.js',
        content: `const { createApp } = require('./src/app');

const { users, audit } = createApp();

const ana = users.save({ name: 'Ana', email: ' Ana@Example.com ', plan: 'free' });
console.log('saved', ana.id, ana.email);

const upgrade = users.findById(ana.id);
upgrade.plan = 'pro';
users.save(upgrade);
console.log('plan', users.findById(ana.id).plan);

const preview = users.findById(ana.id);
preview.email = 'Ana@NEW.example';
console.log('email', users.findById(ana.id).email);

console.log('audit', audit.entries.join(' | '));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'Who listens to what?',
        prompt: 'Select every true statement about how the modules are connected.',
        options: [
          '`UserRepository` and `AuditLog` never import each other; they communicate only through events on the shared `Emitter` built in `app.js`',
          'The email hook runs on the caller\'s object, before the repository decides between insert and update',
          '`Table.insert` stores the caller\'s object itself, so later edits to `ana` change the stored row',
          '`save()` emits `users:updated` only when `diff` reports at least one changed field',
          '`AuditLog` must be constructed after `UserRepository`, otherwise it misses events',
        ],
        correct: [0, 1, 3],
        hints: [
          'Read `Table.insert` carefully: what does `{ ...data, id }` create?',
          'Listeners are only needed before the first `emit`, not before other constructors run.',
        ],
        explanation:
          '`app.js` builds one `Emitter` and injects it into both; neither knows about the other (observer pattern). `beforeSave` fires first in `save()` and mutates the entity in place. `insert` spreads `data` into a **new** object, so the caller\'s `ana` is not the stored row. `save()` returns early when `changed.length === 0`. Construction order between `AuditLog` and `UserRepository` does not matter, because both subscribe before any `save()` call.',
        timeLimitSec: 240,
        focusFile: 'src/app.js',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the compliance findings',
        prompt: 'Predict the output of `main.js`.',
        entry: 'main.js',
        answer: 'saved 1 ana@example.com\nplan pro\nemail Ana@NEW.example\naudit created users#1',
        options: [
          'saved 1 ana@example.com\nplan pro\nemail ana@example.com\naudit created users#1 | updated users#1 plan',
          'saved 1 ana@example.com\nplan pro\nemail Ana@NEW.example\naudit created users#1',
          'saved 1 ana@example.com\nplan free\nemail ana@example.com\naudit created users#1',
          'saved 1  Ana@Example.com \nplan pro\nemail Ana@NEW.example\naudit created users#1 | updated users#1 plan',
        ],
        hints: [
          'Is the object returned by `findById` a copy, or the row inside the `Map`?',
          'When `save(upgrade)` runs, what are `current` and `entity`, and what does `diff` return for them?',
        ],
        explanation:
          '`Table.get` returns the stored row itself. Setting `upgrade.plan = "pro"` edits the "database" directly. In `save`, `current` and `entity` are the **same object**, so `diff` finds nothing, `save` returns early and `users:updated` is never emitted. The plan is still `pro`, because the stored row was mutated. The preview edit never calls `save`, but it mutates the stored row anyway, bypassing the lower-casing hook. Both compliance findings come from the same aliasing bug.',
        timeLimitSec: 360,
        focusFile: 'main.js',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'Snapshot at the wrong moment',
        prompt: 'The assistant proposes a fix in `src/repository.js`. Should you accept it?',
        persona: 'lazy-copier',
        request: 'save() thinks nothing changed when I edit a loaded user. Fix the dirty check.',
        aiReply: `The diff compares an object with itself. Snapshot the stored row before diffing:

\`\`\`js
    const current = { ...this.table.get(entity.id) };
    const changed = diff(current, entity);
\`\`\`

Now \`current\` is a separate object, so the diff will see the plan change.`,
        options: [
          'Accept: `current` is now a distinct object, so `diff` works',
          'Reject: the copy is taken inside `save()`, after the caller has already mutated the shared row, so `current` already holds the new values and the diff is still empty; the preview edit also still leaks into storage',
          'Reject: object spread does not copy own properties',
          'Reject: `diff` needs `JSON.stringify` to compare objects',
        ],
        correct: 1,
        hints: ['When was `upgrade.plan = "pro"` written, and into which object?'],
        explanation:
          'A snapshot is only useful if it is taken **before** the mutation. By the time `save()` runs, the caller has already written into the stored row (they were the same object), so copying it now copies the modified state. The detachment has to happen at the boundary where rows leave the storage layer, in `Table.get` or `findById`. That one change fixes both findings.',
        timeLimitSec: 240,
        focusFile: 'src/repository.js',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Detach loaded entities',
        prompt:
          'Make entities returned by `findById` detached, as the README promises. Editing a loaded entity must not touch storage until `save()`, and saving it must emit `users:updated` with the changed fields (after the `beforeSave` hook has run).',
        editable: ['src/db.js', 'src/repository.js'],
        tests: [
          {
            path: 'tests/repository.test.js',
            content: `const { createApp } = require('../src/app');

function seed() {
  const app = createApp();
  const u = app.users.save({ name: 'Ana', email: 'a@x.io', plan: 'free' });
  return { ...app, id: u.id };
}

test('saving an edited entity emits an update with the changed fields', () => {
  const { users, audit, id } = seed();
  const loaded = users.findById(id);
  loaded.plan = 'pro';
  loaded.name = 'Ana B';
  users.save(loaded);
  expect(audit.entries).toEqual(['created users#1', 'updated users#1 name,plan']);
  expect(users.findById(id).plan).toBe('pro');
});

test('editing without save does not change storage', () => {
  const { users, audit, id } = seed();
  const preview = users.findById(id);
  preview.email = 'X@Y.Z';
  expect(users.findById(id).email).toBe('a@x.io');
  expect(audit.entries).toEqual(['created users#1']);
});

test('beforeSave normalisation still applies on update', () => {
  const { users, audit, id } = seed();
  const loaded = users.findById(id);
  loaded.email = '  B@X.IO ';
  users.save(loaded);
  expect(users.findById(id).email).toBe('b@x.io');
  expect(audit.entries[1]).toBe('updated users#1 email');
});

test('saving an unchanged entity is a no-op', () => {
  const { users, audit, id } = seed();
  users.save(users.findById(id));
  expect(audit.entries).toEqual(['created users#1']);
});

test('unknown id returns null', () => {
  const { users } = seed();
  expect(users.findById(99)).toBeNull();
});
`,
          },
        ],
        solution: {
          'src/db.js': `class Table {
  constructor() {
    this.rows = new Map();
    this.nextId = 1;
  }

  insert(data) {
    const row = { ...data, id: this.nextId++ };
    this.rows.set(row.id, row);
    return { ...row };
  }

  get(id) {
    const row = this.rows.get(id);
    return row ? { ...row } : undefined;
  }

  update(id, data) {
    if (!this.rows.has(id)) throw new Error('no row ' + id);
    const row = { ...data, id };
    this.rows.set(id, row);
    return { ...row };
  }
}

class Database {
  constructor() {
    this.tables = new Map();
  }

  table(name) {
    if (!this.tables.has(name)) this.tables.set(name, new Table());
    return this.tables.get(name);
  }
}

module.exports = { Database };
`,
        },
        hints: [
          '`insert` and `update` already return copies. Which method does not?',
          'Copy in `Table.get`, so both `findById` and the dirty check inside `save` see an independent snapshot.',
        ],
        explanation:
          'Returning `{ ...row }` from `Table.get` makes the storage layer the only owner of its rows. `findById` hands out a detached copy, and `save` compares that copy against a fresh copy of the stored row, so `diff` sees the real changes and the `updated` event fires. Unsaved edits can no longer leak, and every write goes through `save()`, so the email hook always runs. Real ORMs make the same choice: Hibernate keeps a separate snapshot per loaded entity, and others return immutable records. A shallow copy is enough here because rows are flat; nested objects would need a deep copy.',
        timeLimitSec: 480,
        focusFile: 'src/db.js',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 5. Java — layered configuration with reversed precedence
  // ---------------------------------------------------------------------------
  {
    id: 'l3-c-java-layered-config',
    title: 'Config Loader: Defaults Always Win',
    level: 3,
    rating: 1620,
    lang: 'java',
    domain: 'config',
    companies: ['goldman', 'jpmorgan', 'blackrock'],
    tags: ['configuration', 'precedence', 'dependency-injection', 'optional', 'interfaces'],
    summary: 'Production ignores every environment override. Follow a key through three config sources.',
    context:
      'The trading-reports service reads its settings from three layers: built-in defaults, a deployment file, and environment variables. Ops set `APP_DB_POOL_SIZE=32` and `APP_FEATURE_SEARCH=false` in production, but the service still starts with a pool of 10 and search enabled. All the sources are injected as interfaces so they can be faked in tests (here: plain maps).',
    persona: 'helpful-senior',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# layered-config (package \`config\`)

| File | Responsibility |
| --- | --- |
| \`ConfigSource.java\` | Interface: \`name()\`, \`get(key) -> Optional<String>\` |
| \`MapSource.java\` | Source backed by a \`Map\` (defaults, deployment file) |
| \`EnvSource.java\` | Maps \`db.pool.size\` to \`APP_DB_POOL_SIZE\` and reads an injected env map |
| \`LayeredConfig.java\` | Combines sources; typed getters; records which source answered each key |
| \`AppSettings.java\` | The settings object the app uses, built from a \`LayeredConfig\` |
| \`Main.java\` | Composition root |

## Precedence

Sources are passed **lowest precedence first**: \`defaults, file, env\`.
A later source overrides an earlier one, so an environment variable always beats the file,
and the file beats the defaults.
`,
      },
      {
        path: 'src/main/java/config/ConfigSource.java',
        content: `package config;

import java.util.Optional;

public interface ConfigSource {
    String name();

    Optional<String> get(String key);
}
`,
      },
      {
        path: 'src/main/java/config/MapSource.java',
        content: `package config;

import java.util.Map;
import java.util.Optional;

public class MapSource implements ConfigSource {
    private final String name;
    private final Map<String, String> values;

    public MapSource(String name, Map<String, String> values) {
        this.name = name;
        this.values = values;
    }

    @Override
    public String name() {
        return name;
    }

    @Override
    public Optional<String> get(String key) {
        return Optional.ofNullable(values.get(key));
    }
}
`,
      },
      {
        path: 'src/main/java/config/EnvSource.java',
        content: `package config;

import java.util.Map;
import java.util.Optional;

public class EnvSource implements ConfigSource {
    private final String prefix;
    private final Map<String, String> env;

    public EnvSource(String prefix, Map<String, String> env) {
        this.prefix = prefix;
        this.env = env;
    }

    @Override
    public String name() {
        return "env";
    }

    @Override
    public Optional<String> get(String key) {
        String envKey = prefix + key.toUpperCase().replace('.', '_').replace('-', '_');
        return Optional.ofNullable(env.get(envKey));
    }
}
`,
      },
      {
        path: 'src/main/java/config/LayeredConfig.java',
        content: `package config;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Looks keys up in several sources. Sources are given LOWEST precedence first
 * (defaults, file, env): a later source overrides an earlier one.
 */
public class LayeredConfig {
    private final List<ConfigSource> sources;
    private final List<String> trace = new ArrayList<>();

    public LayeredConfig(List<ConfigSource> sources) {
        this.sources = List.copyOf(sources);
    }

    public Optional<String> lookup(String key) {
        for (ConfigSource source : sources) {
            Optional<String> value = source.get(key);
            if (value.isPresent()) {
                trace.add(key + "<-" + source.name());
                return value;
            }
        }
        trace.add(key + "<-missing");
        return Optional.empty();
    }

    public String getString(String key, String fallback) {
        return lookup(key).orElse(fallback);
    }

    public int getInt(String key, int fallback) {
        return lookup(key).map(String::trim).map(Integer::parseInt).orElse(fallback);
    }

    public boolean getBool(String key) {
        return lookup(key).map(Boolean::parseBoolean).orElse(false);
    }

    public List<String> trace() {
        return trace;
    }
}
`,
      },
      {
        path: 'src/main/java/config/AppSettings.java',
        content: `package config;

public class AppSettings {
    public final String dbUrl;
    public final int poolSize;
    public final boolean searchEnabled;

    public AppSettings(LayeredConfig cfg) {
        this.dbUrl = cfg.getString("db.url", "jdbc:h2:mem:app");
        this.poolSize = cfg.getInt("db.pool.size", 4);
        this.searchEnabled = cfg.getBool("feature.search");
    }
}
`,
      },
      {
        path: 'src/main/java/config/Main.java',
        content: `package config;

import java.util.List;
import java.util.Map;

public class Main {
    public static void main(String[] args) {
        ConfigSource defaults = new MapSource("defaults", Map.of(
                "db.url", "jdbc:postgresql://localhost/reports",
                "db.pool.size", "10"));
        ConfigSource file = new MapSource("file", Map.of(
                "db.url", "jdbc:postgresql://db.prod/reports",
                "feature.search", "true"));
        ConfigSource env = new EnvSource("APP_", Map.of(
                "APP_DB_POOL_SIZE", " 32 ",
                "APP_FEATURE_SEARCH", "false",
                "HOME", "/home/svc"));

        LayeredConfig cfg = new LayeredConfig(List.of(defaults, file, env));
        AppSettings settings = new AppSettings(cfg);

        System.out.println("url=" + settings.dbUrl);
        System.out.println("pool=" + settings.poolSize);
        System.out.println("search=" + settings.searchEnabled);
        System.out.println(String.join(", ", cfg.trace()));
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Follow one setting',
        prompt: 'Order the calls that happen when `AppSettings` reads `poolSize`, assuming the environment variable is the source that answers (the documented behaviour).',
        items: [
          'Main injects the LayeredConfig into the AppSettings constructor',
          'AppSettings calls cfg.getInt("db.pool.size", 4)',
          'getInt delegates to lookup("db.pool.size")',
          'EnvSource.get turns the key into "APP_DB_POOL_SIZE"',
          'EnvSource returns Optional[" 32 "] from the injected env map',
          'lookup records "db.pool.size<-env" in the trace',
          'getInt trims the value and parses it to 32',
        ],
        hints: [
          'Typed getters all go through one method.',
          '`map(String::trim)` runs before `map(Integer::parseInt)`.',
        ],
        explanation:
          'The typed getter is a thin wrapper over `lookup`, which asks each `ConfigSource` through the interface. `EnvSource` translates the dotted key into an env-var name (`toUpperCase`, then `.` and `-` become `_`), and the `Optional` pipeline in `getInt` trims before parsing, so `" 32 "` is safe. Because everything is injected, `AppSettings` neither knows nor cares where a value came from. That is why the `trace` exists.',
        timeLimitSec: 240,
        focusFile: 'src/main/java/config/LayeredConfig.java',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'What does production see?',
        prompt: 'Predict the output of `Main`.',
        entry: 'src/main/java/config/Main.java',
        answer:
          'url=jdbc:postgresql://localhost/reports\npool=10\nsearch=true\ndb.url<-defaults, db.pool.size<-defaults, feature.search<-file',
        options: [
          'url=jdbc:postgresql://db.prod/reports\npool=32\nsearch=false\ndb.url<-file, db.pool.size<-env, feature.search<-env',
          'url=jdbc:postgresql://localhost/reports\npool=10\nsearch=true\ndb.url<-defaults, db.pool.size<-defaults, feature.search<-file',
          'url=jdbc:postgresql://localhost/reports\npool=10\nsearch=false\ndb.url<-defaults, db.pool.size<-defaults, feature.search<-env',
          'url=jdbc:postgresql://db.prod/reports\npool=10\nsearch=true\ndb.url<-file, db.pool.size<-defaults, feature.search<-file',
        ],
        hints: [
          'In which order does `lookup` visit the sources, and when does it stop?',
          '`feature.search` is not in the defaults map. Which source is asked next?',
        ],
        explanation:
          '`lookup` walks the list front to back and returns on the **first** hit. The list is `defaults, file, env`, so the lowest-precedence source answers whenever it has the key: `db.url` and `db.pool.size` come from defaults. `feature.search` is absent from defaults, so the file answers `true` before env is ever asked. The trace makes this visible: env never appears. The code applies first-match-wins to a list documented as lowest-first, which reverses the precedence.',
        timeLimitSec: 300,
        focusFile: 'src/main/java/config/Main.java',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Where is precedence decided?',
        prompt: 'Click the line in `LayeredConfig.java` that makes the lowest-precedence source win, and choose the root cause.',
        file: 'src/main/java/config/LayeredConfig.java',
        lines: [20, 24],
        options: [
          'The loop returns the first match while iterating lowest-precedence first; it must search from the last source backwards (or keep the last match)',
          '`List.copyOf` reorders the sources',
          '`EnvSource` builds the wrong variable name, so env never matches',
          '`Optional.ofNullable` should be `Optional.of`',
        ],
        correct: 0,
        hints: ['Read the class Javadoc, then read the `for` loop. Do they agree?'],
        explanation:
          'Precedence comes from two things together: the **order** of the list and the **rule** that picks a winner (first match or last match). The Javadoc and `Main` agree on the order (lowest first), but `lookup` uses first-match, which is only correct for a highest-first list. `List.copyOf` preserves order. `EnvSource` maps keys correctly: env would answer if it were ever asked. `Optional.of` would throw a `NullPointerException` on a missing key.',
        timeLimitSec: 180,
        focusFile: 'src/main/java/config/LayeredConfig.java',
      },
      {
        id: 's4',
        kind: 'mcq',
        title: 'Choose a safe fix',
        prompt: 'Which changes make `Main` print the documented values (`pool=32`, `search=false`, prod URL) **and** keep the documented "lowest precedence first" constructor contract? Select all that apply.',
        options: [
          'In `lookup`, iterate with `for (int i = sources.size() - 1; i >= 0; i--)` and keep returning the first hit',
          'In `lookup`, loop over all sources without returning early, remember the last present value and its source, then record the trace and return it after the loop',
          'In `lookup`, call `Collections.reverse(sources)` before the loop',
          'In `Main`, pass `List.of(env, file, defaults)` and leave `LayeredConfig` unchanged',
          'In `MapSource`, use a `HashMap` instead of `Map.of` so lookups are ordered',
        ],
        correct: [0, 1],
        hints: [
          '`List.copyOf` returns an unmodifiable list. What happens when you reverse it in place?',
          'Option D changes the output, but read the question again: which contract does it break?',
        ],
        explanation:
          'Scanning backwards with first-match, or scanning forwards with last-match, both give "later overrides earlier" and keep the constructor contract. `Collections.reverse` on the `List.copyOf` result throws `UnsupportedOperationException`. Even on a mutable list it would flip the order again on every lookup. Reordering in `Main` fixes this one call site, but it silently changes the meaning of the constructor argument, so every other caller (and the Javadoc) would now be wrong. Map ordering is irrelevant, since each source is queried by key.',
        timeLimitSec: 240,
        focusFile: 'src/main/java/config/LayeredConfig.java',
      },
    ],
  },
];

export default problems;
