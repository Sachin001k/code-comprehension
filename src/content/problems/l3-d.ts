import type { Problem } from '../types';

/**
 * Level 3 "Module Navigator" — slice D.
 * NOTE: code lives in template literals, so backticks are escaped as \` and `${` as \${.
 */
const problems: Problem[] = [
  // ---------------------------------------------------------------------------
  // 1. Python — analytics event pipeline whose batches arrive empty
  // ---------------------------------------------------------------------------
  {
    id: 'l3-d-py-analytics-batch-alias',
    title: 'Analytics Pipeline: The Empty Batches',
    level: 3,
    rating: 1560,
    lang: 'python',
    domain: 'analytics',
    companies: ['meta', 'google', 'canva'],
    tags: ['event-pipeline', 'pub-sub', 'aliasing', 'batching', 'dependency-injection'],
    summary: 'Metrics say events were flushed, but the collector receives empty batches. Follow one event from track() to the sink.',
    context:
      'You have joined the product-analytics team. The client SDK calls `track()`; a pipeline validates, enriches and samples each event, then a batcher ships them to the collector in batches. The telemetry dashboard reports thousands of events flushed per minute, yet the warehouse shows **zero rows** since the batching change. The repo below uses an in-memory sink that stands in for the HTTP collector.',
    persona: 'tunnel-vision',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# analytics

Client events flow through a chain of steps into batches for the collector.

## Layout

| Module | Responsibility |
| --- | --- |
| \`analytics/bus.py\` | Synchronous pub/sub used for pipeline telemetry |
| \`analytics/steps.py\` | \`validate\`, \`Enricher\` (adds \`ts\`, \`v\`), \`Sampler\` |
| \`analytics/pipeline.py\` | \`Pipeline.track(event)\`: runs the steps, a step returning \`None\` drops the event |
| \`analytics/batcher.py\` | Buffers events and sends them to the sink in batches |
| \`analytics/sink.py\` | \`MemorySink\`: test double for the HTTP collector |
| \`analytics/metrics.py\` | Subscribes to bus topics and counts flushed / dropped events |
| \`analytics/app.py\` | Composition root |

## Contracts

- A sink owns every batch it receives. The batcher must never touch a batch after sending it.
- \`metrics.flushed\` must equal the number of events the sink received.
- \`purchase\` events are never sampled out.
`,
      },
      {
        path: 'analytics/bus.py',
        content: `class EventBus:
    """Synchronous in-process pub/sub used for pipeline telemetry."""

    def __init__(self):
        self._subs = {}

    def subscribe(self, topic, handler):
        self._subs.setdefault(topic, []).append(handler)

    def publish(self, topic, payload):
        for handler in self._subs.get(topic, []):
            handler(payload)
`,
      },
      {
        path: 'analytics/steps.py',
        content: `REQUIRED = ("name", "user_id")


def validate(event):
    if all(event.get(k) for k in REQUIRED):
        return event
    return None


class Enricher:
    """Adds server-side fields. Never mutates the caller's dict."""

    def __init__(self, clock, app_version):
        self._clock = clock
        self._version = app_version

    def __call__(self, event):
        out = dict(event)
        out["ts"] = self._clock()
        out["v"] = self._version
        return out


class Sampler:
    """Keeps every event named in always_keep, and 1 in every \`rate\` of the rest."""

    def __init__(self, rate, always_keep=()):
        self._rate = rate
        self._keep = set(always_keep)
        self._seen = 0

    def __call__(self, event):
        if event["name"] in self._keep:
            return event
        self._seen += 1
        return event if (self._seen - 1) % self._rate == 0 else None
`,
      },
      {
        path: 'analytics/pipeline.py',
        content: `class Pipeline:
    def __init__(self, steps, batcher, bus):
        self._steps = steps
        self._batcher = batcher
        self._bus = bus

    def track(self, event):
        for step in self._steps:
            event = step(event)
            if event is None:
                self._bus.publish("event.dropped", getattr(step, "__name__", type(step).__name__))
                return
        self._batcher.add(event)

    def close(self):
        self._batcher.flush()
`,
      },
      {
        path: 'analytics/batcher.py',
        content: `class Batcher:
    """Buffers events and hands them to the sink in batches of \`size\`."""

    def __init__(self, sink, bus, size):
        self._sink = sink
        self._bus = bus
        self._size = size
        self._buffer = []

    def add(self, event):
        self._buffer.append(event)
        if len(self._buffer) >= self._size:
            self.flush()

    def flush(self):
        if not self._buffer:
            return
        self._sink.send(self._buffer)
        self._bus.publish("batch.flushed", len(self._buffer))
        self._buffer.clear()
`,
      },
      {
        path: 'analytics/sink.py',
        content: `class MemorySink:
    """Stands in for the HTTP collector: keeps every batch it was sent."""

    def __init__(self):
        self.batches = []

    def send(self, batch):
        self.batches.append(batch)
`,
      },
      {
        path: 'analytics/metrics.py',
        content: `class Metrics:
    def __init__(self, bus):
        self.flushed = 0
        self.dropped = {}
        bus.subscribe("batch.flushed", self._on_flushed)
        bus.subscribe("event.dropped", self._on_dropped)

    def _on_flushed(self, count):
        self.flushed += count

    def _on_dropped(self, step_name):
        self.dropped[step_name] = self.dropped.get(step_name, 0) + 1
`,
      },
      {
        path: 'analytics/app.py',
        content: `from analytics.batcher import Batcher
from analytics.bus import EventBus
from analytics.metrics import Metrics
from analytics.pipeline import Pipeline
from analytics.steps import Enricher, Sampler, validate


def build_pipeline(sink, clock, batch_size=2, sample_rate=2):
    bus = EventBus()
    metrics = Metrics(bus)
    steps = [validate, Enricher(clock, "2.4.0"), Sampler(sample_rate, always_keep={"purchase"})]
    batcher = Batcher(sink, bus, batch_size)
    return Pipeline(steps, batcher, bus), metrics
`,
      },
      {
        path: 'main.py',
        content: `from analytics.app import build_pipeline
from analytics.sink import MemorySink

ticks = iter(range(100, 200))
sink = MemorySink()
pipeline, metrics = build_pipeline(sink, clock=lambda: next(ticks))

pipeline.track({"name": "page_view", "user_id": "u1"})
pipeline.track({"name": "page_view", "user_id": "u2"})
pipeline.track({"name": "purchase", "user_id": "u1", "amount": 30})
pipeline.track({"name": "page_view", "user_id": ""})
pipeline.track({"name": "page_view", "user_id": "u3"})
pipeline.track({"name": "purchase", "user_id": "u3", "amount": 12})
pipeline.close()

print("flushed:", metrics.flushed)
print("dropped:", metrics.dropped)
print("batches:", [len(b) for b in sink.batches])
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Follow a purchase',
        prompt:
          'In `main.py`, the third call tracks a `purchase` for `u1` while one `page_view` is already buffered. Put the steps that call triggers in execution order.',
        items: [
          'Pipeline.track hands the event to validate, which returns it unchanged',
          'Enricher copies the dict and adds ts and v',
          'Sampler finds "purchase" in always_keep and returns the event without counting it',
          'Batcher.add appends the event and the buffer reaches the batch size',
          'Batcher.flush passes its buffer to MemorySink.send',
          'EventBus.publish("batch.flushed", 2) invokes Metrics._on_flushed',
          'Batcher.flush clears its buffer',
        ],
        hints: [
          '`app.py` decides the order of the steps list; `Pipeline.track` just loops over it.',
          'Inside `flush`, the bus is notified before the buffer is cleared.',
        ],
        explanation:
          'The composition root (`app.py`) builds the step list `[validate, Enricher, Sampler]` and injects the sink and bus into the `Batcher`. `track` threads the event through each step, so the enriched copy is what reaches the sampler and the batcher. `purchase` short-circuits the sampler before `_seen` is incremented. Once the buffer holds two events, `flush` sends, publishes (the bus calls `Metrics._on_flushed` synchronously) and finally clears. That last step is the one to keep an eye on.',
        timeLimitSec: 240,
        focusFile: 'analytics/app.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the dashboard',
        prompt: 'Predict the exact output of `main.py`.',
        entry: 'main.py',
        answer: "flushed: 4\ndropped: {'Sampler': 1, 'validate': 1}\nbatches: [0, 0]",
        options: [
          "flushed: 4\ndropped: {'Sampler': 1, 'validate': 1}\nbatches: [2, 2]",
          "flushed: 4\ndropped: {'Sampler': 1, 'validate': 1}\nbatches: [0, 0]",
          "flushed: 0\ndropped: {'Sampler': 1, 'validate': 1}\nbatches: [0, 0]",
          "flushed: 3\ndropped: {'Sampler': 2, 'validate': 1}\nbatches: [2, 1]",
        ],
        hints: [
          'Count sampled `page_view`s: the 1st kept, the 2nd dropped, the 3rd kept. The empty `user_id` fails `validate` first.',
          'What object does `sink.batches[0]` refer to, and what happens to that object right after `send` returns?',
        ],
        explanation:
          'Events: `u1` page_view kept (sample #1), `u2` page_view dropped by the sampler (#2), `u1` purchase kept: the buffer has 2, so it flushes. The empty-user page_view is dropped by `validate` before reaching the sampler. `u3` page_view is sample #3, kept, and the `u3` purchase triggers the second flush. `close()` finds an empty buffer. Metrics counted `len(self._buffer)` **before** the clear, so `flushed: 4` looks healthy. But `MemorySink.send` stored a reference to the batcher\'s own list, and `self._buffer.clear()` empties that same list object. Both stored "batches" are the same, now-empty, list: `[0, 0]`. A real HTTP sink that serialises later (or retries) would see the same thing.',
        timeLimitSec: 360,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Where do the rows go?',
        prompt: 'Click a line in `analytics/batcher.py` that causes the sink\'s batches to be emptied, and choose the root cause.',
        file: 'analytics/batcher.py',
        lines: [18, 20],
        options: [
          'The batcher sends its live buffer list and then clears it in place, so the list the sink stored is emptied too',
          'Metrics should subscribe to "batch.flushed" after the batcher is created',
          '`len(self._buffer) >= self._size` should be `>`, so batches are flushed one event too early',
          'The Enricher returns a copy, so the sink receives different dicts than the ones that were tracked',
        ],
        correct: 0,
        hints: [
          'After `send`, the sink and the batcher both hold a reference. How many list objects exist?',
          '`list.clear()` mutates; `self._buffer = []` rebinds.',
        ],
        explanation:
          'Python passes object references. `send(self._buffer)` gives the sink the batcher\'s list, and `clear()` then mutates that one object, violating the README rule that a sink owns its batch. Either hand over a copy (`list(self._buffer)`) or hand over the list and **rebind** the attribute to a fresh one. Subscription order is irrelevant here, `>=` is correct, and the Enricher copy is deliberate (it protects the caller\'s dict).',
        timeLimitSec: 180,
        focusFile: 'analytics/batcher.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Hand over ownership',
        prompt:
          'Fix the batcher so that each batch the sink receives keeps its events, `metrics.flushed` matches what the sink received, and the batcher keeps working after a flush. Only `analytics/batcher.py` is editable.',
        editable: ['analytics/batcher.py'],
        tests: [
          {
            path: 'tests/test_batcher.py',
            content: `from analytics.app import build_pipeline
from analytics.sink import MemorySink


def make(batch_size=2):
    ticks = iter(range(1000))
    sink = MemorySink()
    pipeline, metrics = build_pipeline(sink, clock=lambda: next(ticks), batch_size=batch_size, sample_rate=1)
    return pipeline, metrics, sink


def users(sink):
    return [[e["user_id"] for e in batch] for batch in sink.batches]


def test_sink_keeps_batch_contents():
    p, m, sink = make()
    for u in ("a", "b", "c", "d"):
        p.track({"name": "click", "user_id": u})
    assert users(sink) == [["a", "b"], ["c", "d"]]


def test_close_flushes_partial_batch():
    p, m, sink = make()
    for u in ("a", "b", "c"):
        p.track({"name": "click", "user_id": u})
    p.close()
    assert users(sink) == [["a", "b"], ["c"]]
    assert m.flushed == 3


def test_metrics_match_sink():
    p, m, sink = make(batch_size=3)
    for u in "abcdefg":
        p.track({"name": "click", "user_id": u})
    p.close()
    assert m.flushed == sum(len(b) for b in sink.batches) == 7


def test_events_are_enriched():
    p, m, sink = make()
    p.track({"name": "click", "user_id": "a"})
    p.track({"name": "click", "user_id": "b"})
    assert sink.batches[0][0]["ts"] == 0
    assert sink.batches[0][1]["v"] == "2.4.0"


def test_close_twice_sends_nothing_extra():
    p, m, sink = make()
    p.track({"name": "click", "user_id": "a"})
    p.close()
    p.close()
    assert users(sink) == [["a"]]
`,
          },
        ],
        solution: {
          'analytics/batcher.py': `class Batcher:
    """Buffers events and hands them to the sink in batches of \`size\`."""

    def __init__(self, sink, bus, size):
        self._sink = sink
        self._bus = bus
        self._size = size
        self._buffer = []

    def add(self, event):
        self._buffer.append(event)
        if len(self._buffer) >= self._size:
            self.flush()

    def flush(self):
        if not self._buffer:
            return
        batch, self._buffer = self._buffer, []
        self._sink.send(batch)
        self._bus.publish("batch.flushed", len(batch))
`,
        },
        hints: [
          'The sink must end up with a list the batcher will never touch again.',
          '`batch, self._buffer = self._buffer, []` swaps in a fresh buffer before sending.',
        ],
        explanation:
          'Swapping in a new list transfers ownership: the sink keeps the old list, the batcher starts filling a brand-new one. `self._sink.send(list(self._buffer))` followed by `clear()` also passes, at the cost of a copy. The cross-file lesson: `Metrics` and `Batcher` looked fine in isolation, and the bug only shows up when you follow the **same object** from `batcher.py` into `sink.py` and notice that both modules hold it.',
        timeLimitSec: 420,
        focusFile: 'analytics/batcher.py',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 2. Python — chunked file upload service assembling in arrival order
  // ---------------------------------------------------------------------------
  {
    id: 'l3-d-py-upload-chunk-order',
    title: 'Upload Service: Checksums That Never Match',
    level: 3,
    rating: 1700,
    lang: 'python',
    domain: 'file-upload',
    companies: ['canva', 'atlassian', 'microsoft'],
    tags: ['chunked-upload', 'dict-ordering', 'dependency-injection', 'callbacks', 'idempotency'],
    summary: 'Since the web client started sending chunks in parallel, large uploads fail their checksum. Follow a chunk from put_chunk to storage.',
    context:
      'The design-assets team owns the resumable upload service. Clients split a file into chunks, start an upload session with the full-file SHA-256, then send the chunks (possibly retried). Last week the web client switched to **parallel** chunk uploads. Small single-chunk files still work; multi-chunk files now fail with `checksum` most of the time.',
    persona: 'confident-intern',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# uploads

Resumable, chunked uploads.

## Layout

| Module | Responsibility |
| --- | --- |
| \`uploads/session.py\` | \`UploadSession\`: collects chunks for one file |
| \`uploads/policy.py\` | \`UploadPolicy\`: allowed extensions and max size; \`UploadRejected\` |
| \`uploads/storage.py\` | \`InMemoryStorage\`: stands in for the blob store |
| \`uploads/service.py\` | \`UploadService\`: \`start\`, \`put_chunk\`; finishes an upload when the last chunk arrives |
| \`uploads/app.py\` | Composition root: injects storage, policy, digest function, event callback, id generator |

## Protocol

1. \`start(filename, total_chunks, sha256)\` returns an upload id.
2. \`put_chunk(id, index, data)\` for every index in \`0 .. total_chunks - 1\`, **in any order**.
   Re-sending a chunk (a retry) is harmless.
3. When all chunks are present the file is assembled **in index order**, checked against the
   policy and the checksum, stored, and an \`upload.done\` / \`upload.failed\` event is emitted.
`,
      },
      {
        path: 'uploads/session.py',
        content: `class UploadSession:
    """Collects the chunks of one file. Clients may send chunks in any order, and may retry."""

    def __init__(self, upload_id, filename, total_chunks, sha256):
        self.upload_id = upload_id
        self.filename = filename
        self.total_chunks = total_chunks
        self.sha256 = sha256
        self.chunks = {}

    def add(self, index, data):
        if index in self.chunks:
            return False  # a retry of a chunk we already have
        self.chunks[index] = data
        return True

    def is_complete(self):
        return len(self.chunks) == self.total_chunks

    def assemble(self):
        return b"".join(self.chunks.values())
`,
      },
      {
        path: 'uploads/policy.py',
        content: `class UploadRejected(Exception):
    pass


class UploadPolicy:
    def __init__(self, max_bytes, allowed_extensions):
        self._max = max_bytes
        self._allowed = {e.lower() for e in allowed_extensions}

    def check(self, filename, size):
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        if ext not in self._allowed:
            raise UploadRejected("extension")
        if size > self._max:
            raise UploadRejected("too-large")
`,
      },
      {
        path: 'uploads/storage.py',
        content: `class InMemoryStorage:
    def __init__(self):
        self._blobs = {}

    def put(self, key, data):
        self._blobs[key] = data

    def get(self, key):
        return self._blobs.get(key)

    def keys(self):
        return sorted(self._blobs)
`,
      },
      {
        path: 'uploads/service.py',
        content: `from uploads.policy import UploadRejected
from uploads.session import UploadSession


class UploadService:
    def __init__(self, storage, policy, digest, emit, ids):
        self._storage = storage
        self._policy = policy
        self._digest = digest
        self._emit = emit
        self._ids = ids
        self._sessions = {}

    def start(self, filename, total_chunks, sha256):
        upload_id = next(self._ids)
        self._sessions[upload_id] = UploadSession(upload_id, filename, total_chunks, sha256)
        return upload_id

    def put_chunk(self, upload_id, index, data):
        session = self._sessions[upload_id]
        if not session.add(index, data) or not session.is_complete():
            return
        del self._sessions[upload_id]
        self._finish(session)

    def _finish(self, session):
        data = session.assemble()
        try:
            self._policy.check(session.filename, len(data))
            if self._digest(data) != session.sha256:
                raise UploadRejected("checksum")
        except UploadRejected as exc:
            self._emit("upload.failed", session.filename, str(exc))
            return
        self._storage.put(session.filename, data)
        self._emit("upload.done", session.filename, len(data))
`,
      },
      {
        path: 'uploads/app.py',
        content: `import hashlib
import itertools

from uploads.policy import UploadPolicy
from uploads.service import UploadService
from uploads.storage import InMemoryStorage


def sha256_hex(data):
    return hashlib.sha256(data).hexdigest()


def build_service(events, max_bytes=1024):
    storage = InMemoryStorage()
    policy = UploadPolicy(max_bytes, ["txt", "png", "csv"])

    def emit(kind, *args):
        events.append((kind,) + args)

    ids = (f"up-{n}" for n in itertools.count(1))
    return UploadService(storage, policy, sha256_hex, emit, ids), storage
`,
      },
      {
        path: 'main.py',
        content: `from uploads.app import build_service, sha256_hex

events = []
svc, storage = build_service(events)


def upload(name, parts, order):
    uid = svc.start(name, len(parts), sha256_hex(b"".join(parts)))
    for i in order:
        svc.put_chunk(uid, i, parts[i])


upload("notes.txt", [b"hello ", b"world"], [0, 1])
upload("data.csv", [b"a,b\\n", b"1,2\\n", b"3,4\\n"], [2, 0, 1])
upload("tool.exe", [b"MZ"], [0])
upload("log.txt", [b"x" * 10, b"y" * 5], [0, 0, 1])

for event in events:
    print(*event)
print(storage.keys())
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'Who depends on whom?',
        prompt: 'Check your map of the wiring before debugging. Which statements are true? Select all that apply.',
        options: [
          '`UploadService` never imports `hashlib`; the digest function is injected by `app.py`',
          'The policy check runs on every `put_chunk`, before all chunks have arrived',
          'A retried chunk (same index) is ignored, and that `put_chunk` call returns without finishing the upload',
          'Each call to `build_service` gets its own storage and its own upload-id sequence',
          'If the policy rejects a file, `upload.done` is still emitted after `upload.failed`',
        ],
        correct: [0, 2, 3],
        hints: [
          'Find the only place `_policy.check` is called.',
          'Look at the `return` inside the `except` block of `_finish`.',
        ],
        explanation:
          '`app.py` is the composition root: it creates the storage, the policy, a fresh id generator and an `emit` closure, and injects `sha256_hex` as `digest`, so the service can be tested with any of them faked. The policy and checksum run only in `_finish`, once the session is complete. `session.add` returns `False` for a duplicate index, and `put_chunk` returns early. The `except` branch emits `upload.failed` and returns, so `upload.done` is never emitted for a rejected file.',
        timeLimitSec: 240,
        focusFile: 'uploads/app.py',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Replay four uploads',
        prompt: '`main.py` uploads four files. The second list in each call is the order in which the chunks arrive. Predict the exact output.',
        entry: 'main.py',
        answer:
          "upload.done notes.txt 11\nupload.failed data.csv checksum\nupload.failed tool.exe extension\nupload.done log.txt 15\n['log.txt', 'notes.txt']",
        options: [
          "upload.done notes.txt 11\nupload.done data.csv 12\nupload.failed tool.exe extension\nupload.done log.txt 15\n['data.csv', 'log.txt', 'notes.txt']",
          "upload.done notes.txt 11\nupload.failed data.csv checksum\nupload.failed tool.exe extension\nupload.done log.txt 15\n['log.txt', 'notes.txt']",
          "upload.done notes.txt 11\nupload.failed data.csv checksum\nupload.failed tool.exe extension\nupload.failed log.txt checksum\n['notes.txt']",
          "upload.done notes.txt 11\nupload.failed data.csv checksum\nupload.failed tool.exe checksum\nupload.done log.txt 15\n['log.txt', 'notes.txt']",
        ],
        hints: [
          'Since Python 3.7, a `dict` iterates in **insertion** order, not key order.',
          'For `tool.exe`, which check in `_finish` runs first?',
          'For `log.txt`, what does the second `put_chunk(uid, 0, ...)` return?',
        ],
        explanation:
          '`notes.txt` arrives in order: `hello world` is 11 bytes and matches. `data.csv` arrives as 2, 0, 1; the dict keeps that insertion order, so `assemble` builds `3,4\\na,b\\n1,2\\n`, whose SHA-256 differs from the client\'s: **checksum**. `tool.exe` is assembled, then the policy rejects its extension before the checksum is even compared. `log.txt` gets chunk 0 twice: the retry is ignored, then chunk 1 completes it (10 + 5 = 15 bytes). Only the two successful files reach storage. The parallel client broke uploads because arrival order stopped matching index order.',
        timeLimitSec: 360,
        focusFile: 'main.py',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'The intern\'s quick fix',
        prompt: 'You asked the assistant for a fix. Review its reply: would you merge it, and why?',
        persona: 'confident-intern',
        request: 'Multi-chunk uploads fail with `checksum` when chunks arrive out of order. Can you fix `UploadSession.assemble`?',
        aiReply:
          'Easy one! Python dicts are unordered, so `values()` comes back in a random order. Just sort before joining:\n\n```python\n    def assemble(self):\n        return b"".join(sorted(self.chunks.values()))\n```\n\nNow the order is deterministic and the checksum will match every time.',
        options: [
          'Accept: sorting makes the order deterministic, which is all the checksum needs',
          'Reject: it sorts the chunk **contents** (bytes compared lexicographically), not the indices, and dicts are not unordered; they keep insertion order, which is the real cause',
          'Reject: `sorted()` cannot compare `bytes` objects and raises `TypeError`',
          'Reject: the fix belongs in `UploadService`, which should refuse chunks that arrive out of order',
        ],
        correct: 1,
        hints: [
          'What does `sorted()` compare here: indices or chunk data?',
          'Try it on `data.csv`: the chunks are `a,b\\n`, `1,2\\n`, `3,4\\n`.',
        ],
        explanation:
          'Determinism is not correctness. `sorted(self.chunks.values())` orders the byte strings themselves, so `data.csv` would become `1,2\\n3,4\\na,b\\n` (digits sort before letters), which still fails the checksum. It only "works" when content order happens to equal index order. The premise is also wrong: dicts preserve insertion order, which is exactly why arrival order leaked into the file. `bytes` objects are comparable, so there is no `TypeError`. Refusing out-of-order chunks would break the documented protocol ("in any order"). The fix is to join by index: `b"".join(self.chunks[i] for i in range(self.total_chunks))`.',
        timeLimitSec: 240,
        focusFile: 'uploads/session.py',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Assemble by index, reject bad indices',
        prompt:
          'Fix `uploads/session.py`:\n\n1. Assemble chunks in **index** order, whatever order they arrived in.\n2. `add` must raise `ValueError` for an index outside `0 .. total_chunks - 1` (today a stray index 7 on a 2-chunk upload counts toward completion and the real chunk is never waited for).\n\nRetries of a valid index must still be ignored.',
        editable: ['uploads/session.py'],
        tests: [
          {
            path: 'tests/test_session.py',
            content: `from uploads.app import build_service, sha256_hex
from uploads.session import UploadSession


def test_assembles_in_index_order():
    s = UploadSession("u", "f.txt", 3, "x")
    s.add(2, b"C")
    s.add(0, b"A")
    s.add(1, b"B")
    assert s.is_complete()
    assert s.assemble() == b"ABC"


def test_out_of_order_upload_succeeds_end_to_end():
    events = []
    svc, storage = build_service(events)
    parts = [b"a,b\\n", b"1,2\\n", b"3,4\\n"]
    uid = svc.start("data.csv", 3, sha256_hex(b"".join(parts)))
    for i in (1, 2, 0):
        svc.put_chunk(uid, i, parts[i])
    assert events == [("upload.done", "data.csv", 12)]
    assert storage.get("data.csv") == b"a,b\\n1,2\\n3,4\\n"


def test_out_of_range_index_rejected():
    s = UploadSession("u", "f.txt", 2, "x")
    for bad in (2, 7, -1):
        try:
            s.add(bad, b"?")
        except ValueError:
            pass
        else:
            raise AssertionError("index %d should be rejected" % bad)
    s.add(0, b"A")
    assert not s.is_complete()


def test_retry_still_ignored():
    s = UploadSession("u", "f.txt", 2, "x")
    assert s.add(0, b"A") is True
    assert s.add(0, b"Z") is False
    assert s.add(1, b"B") is True
    assert s.assemble() == b"AB"
`,
          },
        ],
        solution: {
          'uploads/session.py': `class UploadSession:
    """Collects the chunks of one file. Clients may send chunks in any order, and may retry."""

    def __init__(self, upload_id, filename, total_chunks, sha256):
        self.upload_id = upload_id
        self.filename = filename
        self.total_chunks = total_chunks
        self.sha256 = sha256
        self.chunks = {}

    def add(self, index, data):
        if not 0 <= index < self.total_chunks:
            raise ValueError(f"chunk index {index} outside 0..{self.total_chunks - 1}")
        if index in self.chunks:
            return False  # a retry of a chunk we already have
        self.chunks[index] = data
        return True

    def is_complete(self):
        return len(self.chunks) == self.total_chunks

    def assemble(self):
        return b"".join(self.chunks[i] for i in range(self.total_chunks))
`,
        },
        hints: [
          'Iterate over `range(self.total_chunks)` instead of over the dict.',
          'Python supports chained comparisons: `0 <= index < n`.',
        ],
        explanation:
          'Joining by `range(total_chunks)` makes the byte order a function of the index alone, so arrival order no longer matters. The range check protects the completion rule: `is_complete` counts keys, so any foreign key would let an upload "complete" with a chunk missing, and `assemble` would then raise `KeyError`. Validating at the boundary (`add`) keeps the session\'s invariant simple: its keys are always a subset of `0 .. total_chunks - 1`.',
        timeLimitSec: 420,
        focusFile: 'uploads/session.py',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 3. TypeScript — chat presence with an emitter whose once() skips listeners
  // ---------------------------------------------------------------------------
  {
    id: 'l3-d-ts-presence-once-emitter',
    title: 'Chat Presence: The Host Who Is Never Online',
    level: 3,
    rating: 1880,
    lang: 'typescript',
    domain: 'presence',
    companies: ['meta', 'microsoft', 'atlassian'],
    tags: ['event-emitter', 'once', 'mutation-during-iteration', 'dependency-injection', 'websockets'],
    summary: 'The first person to join a room never shows up in the member list. Trace one "online" event through a home-grown emitter.',
    context:
      'You work on the real-time team of a team-chat product. Each room has a presence tracker fed by websocket connect / disconnect events, an activity feed, and a roster (the member list in the sidebar). Users report that **whoever opens a room is missing from the roster** for the rest of the session, although the activity feed says they joined. Everyone who joins later shows up fine.',
    persona: 'api-dreamer',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# presence

## Layout

| File | Responsibility |
| --- | --- |
| \`src/emitter.ts\` | Small typed event emitter: \`on\`, \`off\`, \`once\`, \`emit\` |
| \`src/types.ts\` | \`PresenceEvents\`: payloads of \`online\` / \`offline\` |
| \`src/presence.ts\` | \`PresenceTracker\`: counts connections per user, emits on 0 -> 1 and 1 -> 0 |
| \`src/activity.ts\` | \`ActivityFeed\`: human-readable lines, plus a one-off "room opened" line |
| \`src/roster.ts\` | \`Roster\`: the set of online users shown in the sidebar |
| \`src/app.ts\` | Composition root: one bus per room, injected into every component |

## Emitter semantics (same as Node's EventEmitter)

- Listeners run synchronously, in registration order.
- A listener added or removed **during** an emit does not change which listeners that emit calls;
  the change applies from the next emit.
- \`once\` listeners run at most once.
`,
      },
      {
        path: 'src/emitter.ts',
        content: `export type Handler<T> = (payload: T) => void;

export class Emitter<Events extends Record<string, unknown>> {
  private handlers = new Map<keyof Events, Handler<any>[]>();

  on<K extends keyof Events>(event: K, fn: Handler<Events[K]>): () => void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
    return () => this.off(event, fn);
  }

  off<K extends keyof Events>(event: K, fn: Handler<Events[K]>): void {
    const list = this.handlers.get(event);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  once<K extends keyof Events>(event: K, fn: Handler<Events[K]>): void {
    const wrapper: Handler<Events[K]> = (payload) => {
      this.off(event, wrapper);
      fn(payload);
    };
    this.on(event, wrapper);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const list = this.handlers.get(event) ?? [];
    for (let i = 0; i < list.length; i++) {
      list[i](payload);
    }
  }
}
`,
      },
      {
        path: 'src/types.ts',
        content: `export type PresenceEvents = {
  online: { userId: string; at: number };
  offline: { userId: string; at: number };
};
`,
      },
      {
        path: 'src/presence.ts',
        content: `import type { Emitter } from './emitter';
import type { PresenceEvents } from './types';

/** A user is online while they have at least one open connection (tab, phone, ...). */
export class PresenceTracker {
  private connections = new Map<string, Set<string>>();

  constructor(private bus: Emitter<PresenceEvents>, private clock: () => number) {}

  connect(userId: string, connId: string): void {
    const conns = this.connections.get(userId) ?? new Set<string>();
    const wasOffline = conns.size === 0;
    conns.add(connId);
    this.connections.set(userId, conns);
    if (wasOffline) this.bus.emit('online', { userId, at: this.clock() });
  }

  disconnect(userId: string, connId: string): void {
    const conns = this.connections.get(userId);
    if (!conns || !conns.delete(connId)) return;
    if (conns.size === 0) {
      this.connections.delete(userId);
      this.bus.emit('offline', { userId, at: this.clock() });
    }
  }

  onlineUsers(): string[] {
    return [...this.connections.keys()].sort();
  }
}
`,
      },
      {
        path: 'src/activity.ts',
        content: `import type { Emitter } from './emitter';
import type { PresenceEvents } from './types';

export class ActivityFeed {
  readonly lines: string[] = [];

  constructor(bus: Emitter<PresenceEvents>) {
    bus.on('online', (e) => {
      this.lines.push(e.at + ' ' + e.userId + ' joined');
    });
    bus.once('online', (e) => {
      this.lines.push(e.at + ' room opened by ' + e.userId);
    });
    bus.on('offline', (e) => {
      this.lines.push(e.at + ' ' + e.userId + ' left');
    });
  }
}
`,
      },
      {
        path: 'src/roster.ts',
        content: `import type { Emitter } from './emitter';
import type { PresenceEvents } from './types';

export class Roster {
  private members = new Set<string>();

  constructor(bus: Emitter<PresenceEvents>) {
    bus.on('online', (e) => {
      this.members.add(e.userId);
    });
    bus.on('offline', (e) => {
      this.members.delete(e.userId);
    });
  }

  list(): string[] {
    return [...this.members].sort();
  }
}
`,
      },
      {
        path: 'src/app.ts',
        content: `import { ActivityFeed } from './activity';
import { Emitter } from './emitter';
import { PresenceTracker } from './presence';
import { Roster } from './roster';
import type { PresenceEvents } from './types';

export function createRoom(clock: () => number) {
  const bus = new Emitter<PresenceEvents>();
  const feed = new ActivityFeed(bus);
  const roster = new Roster(bus);
  const presence = new PresenceTracker(bus, clock);
  return { bus, feed, roster, presence };
}
`,
      },
      {
        path: 'src/main.ts',
        content: `import { createRoom } from './app';

let t = 0;
const room = createRoom(() => ++t);

room.presence.connect('alice', 'a-phone');
room.presence.connect('bob', 'b-web');
room.presence.connect('alice', 'a-laptop');
room.presence.disconnect('alice', 'a-phone');
room.presence.disconnect('bob', 'b-web');
room.presence.connect('carol', 'c-web');

console.log('tracker: ' + room.presence.onlineUsers().join(','));
console.log('roster: ' + room.roster.list().join(','));
console.log(room.feed.lines.join(' | '));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Alice opens the room (as designed)',
        prompt:
          'Ignore the bug for now. Order the steps of `room.presence.connect(\'alice\', \'a-phone\')` on a fresh room, as the README says the emitter should behave.',
        items: [
          'PresenceTracker.connect sees that alice has no open connections',
          'It adds "a-phone" to alice\'s connection set',
          'It calls the injected clock and emits "online" on the injected bus',
          'The feed\'s "joined" listener pushes "1 alice joined"',
          'The once-wrapper removes itself from the "online" listener list',
          'The wrapper calls the feed\'s "room opened" listener',
          'The roster\'s listener adds alice to its members',
        ],
        hints: [
          '`createRoom` constructs the feed before the roster, and the feed registers `on` before `once`.',
          'Look at the order of the two statements inside `wrapper`.',
        ],
        explanation:
          'Registration order determines call order: the `online` list is `[feed joined, once-wrapper, roster add]`. `connect` decides "was offline" **before** adding the connection, then emits with `clock()`. The wrapper unsubscribes itself first (so a re-entrant emit could not call it twice) and then delegates. By the README, the roster listener must still run in this same emit.',
        timeLimitSec: 240,
        focusFile: 'src/app.ts',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'What does the sidebar show?',
        prompt: 'Now run the real code. Predict the exact output of `src/main.ts`.',
        entry: 'src/main.ts',
        answer:
          'tracker: alice,carol\nroster: carol\n1 alice joined | 1 room opened by alice | 2 bob joined | 3 bob left | 4 carol joined',
        options: [
          'tracker: alice,carol\nroster: alice,carol\n1 alice joined | 1 room opened by alice | 2 bob joined | 3 bob left | 4 carol joined',
          'tracker: alice,carol\nroster: carol\n1 alice joined | 1 room opened by alice | 2 bob joined | 3 bob left | 4 carol joined',
          'tracker: carol\nroster: carol\n1 alice joined | 1 room opened by alice | 2 bob joined | 3 bob left | 4 alice left | 5 carol joined',
          'tracker: alice,carol\nroster: alice,carol\n1 alice joined | 1 room opened by alice | 2 bob joined | 3 room opened by bob | 4 bob left | 5 carol joined',
        ],
        hints: [
          'Disconnecting `a-phone` leaves `a-laptop` open. Does anything get emitted?',
          'During the first emit, write down `list` and `i` after the wrapper calls `off`.',
          'The clock only ticks when an event is emitted.',
        ],
        explanation:
          'First emit: `list = [joined, wrapper, rosterAdd]`. `i = 0` runs "joined". `i = 1` runs the wrapper, which **splices itself out of the same array**: now `list = [joined, rosterAdd]`, then it logs "room opened". The loop increments to `i = 2`, which is past the end, so the roster listener is skipped. Alice is online in the tracker but not in the roster. Later emits see a stable two-element list, so bob and carol work. Alice\'s second tab and the phone disconnect never cross 0/1, so no events are emitted and the clock does not tick: bob leaves at 3 and carol joins at 4.',
        timeLimitSec: 420,
        focusFile: 'src/emitter.ts',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Find the skip',
        prompt: 'Click the line in `src/emitter.ts` responsible for skipping a listener, and choose the root cause.',
        file: 'src/emitter.ts',
        lines: [29, 30],
        options: [
          '`emit` iterates the live listener array by index, so when a once-wrapper splices itself out, the next listener shifts into the slot the loop has already passed',
          '`once` should call `fn(payload)` before `this.off(...)`, otherwise the listener is removed before it runs',
          '`off` uses `indexOf`, which cannot find arrow functions, so it removes the wrong listener',
          '`Roster` must be constructed before `ActivityFeed` in `createRoom`, because the emitter only supports one listener per event per component',
        ],
        correct: 0,
        hints: [
          'Removing element `k` from an array shifts every later element left by one.',
          'Would swapping the two lines inside `wrapper` change what `emit` sees after the wrapper returns?',
        ],
        explanation:
          'Mutating a collection while iterating it by index skips the element after the removed one. The listener that gets skipped is whatever follows the `once` wrapper, which is why the symptom showed up in a different file (`roster.ts`) from the cause (`emitter.ts`). Swapping the lines in `wrapper` changes nothing: the splice still happens before control returns to the loop. `indexOf` compares by reference and finds the wrapper fine. Reordering construction in `app.ts` would just move the skip onto another listener.',
        timeLimitSec: 180,
        focusFile: 'src/emitter.ts',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Make emit honour the README',
        prompt:
          'Fix `src/emitter.ts` so it matches the documented semantics: listeners added or removed during an emit only take effect from the next emit, and `once` listeners still run exactly once.',
        editable: ['src/emitter.ts'],
        tests: [
          {
            path: 'tests/emitter.test.ts',
            content: `import { createRoom } from '../src/app';
import { Emitter } from '../src/emitter';

type E = { ping: number };

test('the room opener appears in the roster', () => {
  let t = 0;
  const room = createRoom(() => ++t);
  room.presence.connect('alice', 'a1');
  expect(room.roster.list()).toEqual(['alice']);
  expect(room.feed.lines).toEqual(['1 alice joined', '1 room opened by alice']);
});

test('once runs once and does not skip later listeners', () => {
  const bus = new Emitter<E>();
  const calls: string[] = [];
  bus.once('ping', (n) => calls.push('once' + n));
  bus.on('ping', (n) => calls.push('a' + n));
  bus.on('ping', (n) => calls.push('b' + n));
  bus.emit('ping', 1);
  bus.emit('ping', 2);
  expect(calls).toEqual(['once1', 'a1', 'b1', 'a2', 'b2']);
});

test('a listener that unsubscribes itself does not hide the next one', () => {
  const bus = new Emitter<E>();
  const calls: string[] = [];
  const stop = bus.on('ping', () => {
    calls.push('self');
    stop();
  });
  bus.on('ping', () => calls.push('next'));
  bus.emit('ping', 1);
  bus.emit('ping', 2);
  expect(calls).toEqual(['self', 'next', 'next']);
});

test('a listener added during an emit runs from the next emit', () => {
  const bus = new Emitter<E>();
  const calls: string[] = [];
  bus.once('ping', () => {
    calls.push('first');
    bus.on('ping', () => calls.push('late'));
  });
  bus.emit('ping', 1);
  expect(calls).toEqual(['first']);
  bus.emit('ping', 2);
  expect(calls).toEqual(['first', 'late']);
});

test('emitting an event with no listeners is a no-op', () => {
  const bus = new Emitter<E>();
  expect(() => bus.emit('ping', 1)).not.toThrow();
});
`,
          },
        ],
        solution: {
          'src/emitter.ts': `export type Handler<T> = (payload: T) => void;

export class Emitter<Events extends Record<string, unknown>> {
  private handlers = new Map<keyof Events, Handler<any>[]>();

  on<K extends keyof Events>(event: K, fn: Handler<Events[K]>): () => void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
    return () => this.off(event, fn);
  }

  off<K extends keyof Events>(event: K, fn: Handler<Events[K]>): void {
    const list = this.handlers.get(event);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  once<K extends keyof Events>(event: K, fn: Handler<Events[K]>): void {
    const wrapper: Handler<Events[K]> = (payload) => {
      this.off(event, wrapper);
      fn(payload);
    };
    this.on(event, wrapper);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const snapshot = [...(this.handlers.get(event) ?? [])];
    for (const fn of snapshot) {
      fn(payload);
    }
  }
}
`,
        },
        hints: [
          'Iterate over something that `on` and `off` cannot change.',
          '`[...list]` (or `list.slice()`) copies the array before the loop starts.',
        ],
        explanation:
          'Copying the listener array at the start of `emit` gives each emit a stable snapshot. Removals (by `once`, or a listener calling its own unsubscribe) and additions only affect the next emit, which is exactly Node\'s `EventEmitter` contract. An alternative is copy-on-write in `on` / `off` (replace the array instead of mutating it). The general rule: never mutate a collection you are iterating by index, and remember that **callbacks you call may mutate it for you**.',
        timeLimitSec: 420,
        focusFile: 'src/emitter.ts',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 4. JavaScript — recommendation filter chain applied after top-k
  // ---------------------------------------------------------------------------
  {
    id: 'l3-d-js-recs-filter-after-topk',
    title: 'Recommendations: The Shrinking Carousel',
    level: 3,
    rating: 1640,
    lang: 'javascript',
    domain: 'recommendations',
    companies: ['amazon', 'google', 'uber'],
    tags: ['filter-chain', 'ranking', 'dependency-injection', 'higher-order-functions', 'order-of-operations'],
    summary: 'The "picked for you" carousel should show 3 items but often shows 1 or none. Follow a request through ranker and filters.',
    context:
      'You are on the storefront personalisation team. The "Picked for you" carousel asks the recommender for `limit` items. Product noticed that the carousel is often half empty, and sometimes completely empty for users who browse a lot, even though the catalog has plenty of eligible items. The ranker and each filter have unit tests, and they all pass.',
    persona: 'agent-mode',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# recs

## Layout

| File | Responsibility |
| --- | --- |
| \`src/stores.js\` | \`Catalog\`, \`Inventory\`, \`History\` (in-memory) |
| \`src/filters.js\` | Filter factories \`inStock\`, \`notSeen\`, \`underBudget\` and \`allOf\` |
| \`src/ranker.js\` | \`PopularityRanker\`: sales, plus a boost for the user's favourite category |
| \`src/recommender.js\` | \`Recommender.recommend(ctx, limit)\`: ids of the best eligible items |
| \`src/app.js\` | Composition root: builds the filter chain and injects it |

## Contract

\`recommend(ctx, limit)\` returns the \`limit\` **highest-ranked eligible** items (eligible = passes every
filter), best first. It returns fewer than \`limit\` only when fewer items are eligible.
`,
      },
      {
        path: 'src/stores.js',
        content: `class Catalog {
  constructor(items) {
    this.items = items;
  }

  all() {
    return this.items.slice();
  }
}

class Inventory {
  constructor(stock) {
    this.stock = new Map(Object.entries(stock));
  }

  available(id) {
    return this.stock.get(id) || 0;
  }
}

class History {
  constructor() {
    this.byUser = new Map();
  }

  record(userId, itemId) {
    if (!this.byUser.has(userId)) this.byUser.set(userId, new Set());
    this.byUser.get(userId).add(itemId);
  }

  seen(userId) {
    return this.byUser.get(userId) || new Set();
  }
}

module.exports = { Catalog, Inventory, History };
`,
      },
      {
        path: 'src/filters.js',
        content: `function inStock(inventory) {
  return (item) => inventory.available(item.id) > 0;
}

function notSeen(history) {
  return (item, ctx) => !history.seen(ctx.userId).has(item.id);
}

function underBudget() {
  return (item, ctx) => ctx.budget == null || item.price <= ctx.budget;
}

function allOf(filters) {
  return (item, ctx) => filters.every((f) => f(item, ctx));
}

module.exports = { inStock, notSeen, underBudget, allOf };
`,
      },
      {
        path: 'src/ranker.js',
        content: `class PopularityRanker {
  constructor(favouriteBoost) {
    this.favouriteBoost = favouriteBoost;
  }

  score(item, ctx) {
    const boost = ctx.favourite === item.category ? this.favouriteBoost : 0;
    return item.sales + boost;
  }

  rank(items, ctx) {
    return items
      .map((item) => ({ item, score: this.score(item, ctx) }))
      .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id))
      .map((x) => x.item);
  }
}

module.exports = { PopularityRanker };
`,
      },
      {
        path: 'src/recommender.js',
        content: `class Recommender {
  constructor({ catalog, ranker, filter }) {
    this.catalog = catalog;
    this.ranker = ranker;
    this.filter = filter;
  }

  recommend(ctx, limit = 3) {
    const ranked = this.ranker.rank(this.catalog.all(), ctx);
    const top = ranked.slice(0, limit);
    return top.filter((item) => this.filter(item, ctx)).map((item) => item.id);
  }
}

module.exports = { Recommender };
`,
      },
      {
        path: 'src/app.js',
        content: `const { allOf, inStock, notSeen, underBudget } = require('./filters');
const { PopularityRanker } = require('./ranker');
const { Recommender } = require('./recommender');
const { Catalog, History, Inventory } = require('./stores');

function createRecs({ items, stock }) {
  const catalog = new Catalog(items);
  const inventory = new Inventory(stock);
  const history = new History();
  const filter = allOf([inStock(inventory), notSeen(history), underBudget()]);
  const recommender = new Recommender({ catalog, ranker: new PopularityRanker(25), filter });
  return { recommender, history, inventory };
}

module.exports = { createRecs };
`,
      },
      {
        path: 'main.js',
        content: `const { createRecs } = require('./src/app');

const items = [
  { id: 'mug', category: 'kitchen', price: 12, sales: 90 },
  { id: 'kettle', category: 'kitchen', price: 45, sales: 80 },
  { id: 'lamp', category: 'home', price: 30, sales: 70 },
  { id: 'rug', category: 'home', price: 120, sales: 60 },
  { id: 'pan', category: 'kitchen', price: 25, sales: 50 },
  { id: 'vase', category: 'home', price: 18, sales: 40 },
];
const stock = { mug: 5, kettle: 0, lamp: 3, rug: 2, pan: 9, vase: 4 };

const { recommender, history } = createRecs({ items, stock });
history.record('u1', 'mug');

console.log(JSON.stringify(recommender.recommend({ userId: 'u1', favourite: 'home', budget: 100 })));
console.log(JSON.stringify(recommender.recommend({ userId: 'u2' }, 2)));
history.record('u2', 'mug');
console.log(JSON.stringify(recommender.recommend({ userId: 'u2' }, 2)));
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'mcq',
        title: 'Read the wiring',
        prompt: 'Which statements about this codebase are true? Select all that apply.',
        options: [
          '`Recommender` never imports `filters.js`; it receives one composed predicate from `app.js`',
          '`notSeen` reads the history when the filter runs, so a view recorded after `createRecs` affects the next recommendation',
          '`ranker.rank` sorts the catalog\'s internal `items` array in place, so the catalog order changes after every request',
          '`allOf` stops calling filters for an item as soon as one returns `false`',
          'The budget is applied inside the ranker\'s score',
        ],
        correct: [0, 1, 3],
        hints: [
          '`Catalog.all()` returns `this.items.slice()`. And what does `rank` call `sort` on?',
          '`Array.prototype.every` short-circuits.',
        ],
        explanation:
          '`app.js` composes the three filters with `allOf` and injects the result, so the recommender depends only on "a function `(item, ctx) => boolean`". `notSeen(history)` captures the `History` **object**, not a snapshot, and calls `seen()` on every check. `rank` sorts a freshly mapped array (and `all()` already returned a copy), so the catalog is untouched. `every` stops at the first `false`. The budget lives in `underBudget`, not in the ranker.',
        timeLimitSec: 240,
        focusFile: 'src/app.js',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Reproduce the half-empty carousel',
        prompt: 'Predict the exact output of `main.js`. The ranker gives a +25 boost to items in the user\'s favourite category.',
        entry: 'main.js',
        answer: '["lamp"]\n["mug"]\n[]',
        options: [
          '["lamp","vase","pan"]\n["mug","lamp"]\n["lamp","rug"]',
          '["lamp"]\n["mug"]\n[]',
          '["lamp","mug","rug"]\n["mug","kettle"]\n["mug","kettle"]',
          '["lamp"]\n["mug","lamp"]\n["lamp"]',
        ],
        hints: [
          'Scores for u1 (favourite home): lamp 95, mug 90, rug 85, kettle 80, vase 65, pan 50.',
          'Which three items survive `slice(0, 3)`, and which of those pass all filters?',
        ],
        explanation:
          'For u1 the ranking is lamp, mug, rug, kettle, vase, pan. `slice(0, 3)` keeps lamp, mug, rug; then the filters remove mug (seen) and rug (over budget): `["lamp"]`. For u2 there is no boost: mug, kettle, lamp, ... The top 2 are mug and kettle, and kettle is out of stock: `["mug"]`. After u2 views the mug, both of the top 2 are filtered out: `[]`. Every component is individually correct; the bug is the **order** in which `recommender.js` combines them: truncate, then filter.',
        timeLimitSec: 360,
        focusFile: 'main.js',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: 'The agent\'s patch',
        prompt: 'An agent-mode assistant edited two files to fix the carousel. Review the patch before it lands.',
        persona: 'agent-mode',
        request: 'The carousel is often half empty. Please fix it.',
        aiReply:
          'I made two changes across the codebase:\n\n```diff\n// src/recommender.js\n-    const top = ranked.slice(0, limit);\n-    return top.filter((item) => this.filter(item, ctx)).map((item) => item.id);\n+    const top = ranked.slice(0, limit * 2); // over-fetch to leave room for filtering\n+    return top.filter((item) => this.filter(item, ctx)).slice(0, limit).map((item) => item.id);\n\n// src/app.js\n-  const filter = allOf([inStock(inventory), notSeen(history), underBudget()]);\n+  const filter = allOf([inStock(inventory), underBudget()]); // notSeen was too aggressive\n```\n\nWith these changes all three calls in `main.js` return full results.',
        options: [
          'Accept: over-fetching is a standard technique and removing `notSeen` fixes the empty result',
          'Accept the over-fetch, reject only the `app.js` change',
          'Reject both: over-fetching by a fixed factor only makes the shortfall rarer (it still fails when more than `limit` of the top `2 * limit` are filtered), and dropping `notSeen` silently changes product behaviour. Filter the full ranked list, then take `limit`',
          'Reject both: the real fix is to sort ascending in the ranker so that cheap, unseen items come first',
        ],
        correct: 2,
        hints: [
          'Construct a case where the over-fetch still returns fewer than `limit` eligible items while more exist further down.',
          'Was `notSeen` doing something wrong, or was it just the filter that happened to remove items?',
        ],
        explanation:
          'Agent-mode assistants tend to "fix" a symptom in several files at once. The over-fetch is a heuristic: with `limit = 2`, a user who has seen mug and lamp and with kettle out of stock gets only `["rug"]` from the top four, even though pan and vase are eligible. The README contract requires filtering before truncation. Deleting `notSeen` makes the demo output look full by recommending things users already viewed: a behaviour change nobody asked for, hidden inside a bug fix. Reversing the sort would destroy the ranking.',
        timeLimitSec: 300,
        focusFile: 'src/recommender.js',
      },
      {
        id: 's4',
        kind: 'code',
        task: 'fix',
        title: 'Filter, then take the top',
        prompt:
          'Fix `src/recommender.js` so `recommend(ctx, limit)` honours the README contract: the `limit` highest-ranked **eligible** items, best first, and fewer only when fewer are eligible.',
        editable: ['src/recommender.js'],
        tests: [
          {
            path: 'tests/recommender.test.js',
            content: `const { createRecs } = require('../src/app');

function setup() {
  const items = [
    { id: 'mug', category: 'kitchen', price: 12, sales: 90 },
    { id: 'kettle', category: 'kitchen', price: 45, sales: 80 },
    { id: 'lamp', category: 'home', price: 30, sales: 70 },
    { id: 'rug', category: 'home', price: 120, sales: 60 },
    { id: 'pan', category: 'kitchen', price: 25, sales: 50 },
    { id: 'vase', category: 'home', price: 18, sales: 40 },
  ];
  const stock = { mug: 5, kettle: 0, lamp: 3, rug: 2, pan: 9, vase: 4 };
  return createRecs({ items, stock });
}

test('fills the carousel with eligible items in rank order', () => {
  const { recommender, history } = setup();
  history.record('u1', 'mug');
  expect(recommender.recommend({ userId: 'u1', favourite: 'home', budget: 100 })).toEqual(['lamp', 'vase', 'pan']);
});

test('skips out-of-stock items without losing a slot', () => {
  const { recommender } = setup();
  expect(recommender.recommend({ userId: 'u2' }, 2)).toEqual(['mug', 'lamp']);
});

test('a heavy browser still gets recommendations', () => {
  const { recommender, history } = setup();
  for (const id of ['mug', 'lamp', 'rug']) history.record('u3', id);
  expect(recommender.recommend({ userId: 'u3' }, 2)).toEqual(['pan', 'vase']);
});

test('returns fewer only when fewer are eligible', () => {
  const { recommender } = setup();
  expect(recommender.recommend({ userId: 'u4', budget: 15 }, 3)).toEqual(['mug']);
  expect(recommender.recommend({ userId: 'u4' }, 10)).toHaveLength(5);
});

test('default limit is 3', () => {
  const { recommender } = setup();
  expect(recommender.recommend({ userId: 'u5' })).toEqual(['mug', 'lamp', 'rug']);
});
`,
          },
        ],
        solution: {
          'src/recommender.js': `class Recommender {
  constructor({ catalog, ranker, filter }) {
    this.catalog = catalog;
    this.ranker = ranker;
    this.filter = filter;
  }

  recommend(ctx, limit = 3) {
    const ranked = this.ranker.rank(this.catalog.all(), ctx);
    const eligible = ranked.filter((item) => this.filter(item, ctx));
    return eligible.slice(0, limit).map((item) => item.id);
  }
}

module.exports = { Recommender };
`,
        },
        hints: [
          'Swap two operations.',
          'For large catalogs you could filter lazily and stop after `limit` hits, but the simple version is enough here.',
        ],
        explanation:
          'Filtering the whole ranked list and then slicing makes the result a function of eligibility and rank only. `filter` preserves order, so "best first" still holds. At scale you would filter **before** ranking (cheaper: fewer items to score) or iterate the ranked list and stop at `limit` hits. Both keep the same contract. The cross-file lesson: each module passed its own unit tests; the bug lived in how the composition step **ordered** them.',
        timeLimitSec: 360,
        focusFile: 'src/recommender.js',
      },
    ],
  },
  // ---------------------------------------------------------------------------
  // 5. Java — experiment targeting that compares strings with ==
  // ---------------------------------------------------------------------------
  {
    id: 'l3-d-java-experiment-country-targeting',
    title: 'Experiments: Americans Who Are Not in America',
    level: 3,
    rating: 1760,
    lang: 'java',
    domain: 'experimentation',
    companies: ['uber', 'stripe', 'two-sigma'],
    tags: ['feature-flags', 'string-equality', 'rule-chain', 'lambdas', 'dependency-injection'],
    summary: 'A US-only experiment reaches some US users but not others, and the logs show the same country for both. Follow a user through the rule chain.',
    context:
      'You own the experimentation service. The `new-checkout` experiment is targeted at the US and rolled out to 100% there. Analysts see far fewer exposures than expected: users from the iOS app are included, but users from the web app (whose requests send `country=us` in lower case, sometimes with stray spaces) are not, **even though `UserContext` normalises the country** and the debug log prints `US` for them.',
    persona: 'outdated-docs',
    files: [
      {
        path: 'README.md',
        language: 'markdown',
        content: `# experiments (package \`flags\`)

| File | Responsibility |
| --- | --- |
| \`UserContext.java\` | Request user: id and normalised country (trimmed, upper-case) |
| \`Rules.java\` | \`Rule\` interface + factories: \`allowlist\`, \`onlyCountry\`, \`rollout\` |
| \`Evaluator.java\` | Runs a rule chain for a user; bucketing function is injected |
| \`Main.java\` | Composition root and a small reproduction |

## Rule chain

Each rule returns \`"on"\`, \`"off"\` or \`null\` (no opinion). The evaluator returns the first non-null
decision, or \`"off"\` if every rule abstains. \`onlyCountry(c)\` abstains for users in \`c\` and says
\`"off"\` for everyone else; \`rollout(p)\` says \`"on"\` for buckets below \`p\`.
`,
      },
      {
        path: 'src/main/java/flags/UserContext.java',
        content: `package flags;

public final class UserContext {
    public final String id;
    public final String country;

    public UserContext(String id, String rawCountry) {
        this.id = id;
        this.country = rawCountry == null ? "" : rawCountry.trim().toUpperCase();
    }
}
`,
      },
      {
        path: 'src/main/java/flags/Rules.java',
        content: `package flags;

import java.util.Set;

public final class Rules {
    private Rules() {}

    /** Returns "on", "off", or null when the rule has no opinion about this user. */
    public interface Rule {
        String evaluate(UserContext user, int bucket);
    }

    public static Rule allowlist(Set<String> userIds) {
        return (user, bucket) -> userIds.contains(user.id) ? "on" : null;
    }

    public static Rule onlyCountry(String country) {
        return (user, bucket) -> user.country == country ? null : "off";
    }

    public static Rule rollout(int percent) {
        return (user, bucket) -> bucket < percent ? "on" : "off";
    }
}
`,
      },
      {
        path: 'src/main/java/flags/Evaluator.java',
        content: `package flags;

import java.util.List;
import java.util.function.ToIntFunction;

public class Evaluator {
    private final ToIntFunction<String> bucketer;

    public Evaluator(ToIntFunction<String> bucketer) {
        this.bucketer = bucketer;
    }

    public String evaluate(String flag, List<Rules.Rule> rules, UserContext user) {
        int bucket = bucketer.applyAsInt(flag + ":" + user.id);
        for (Rules.Rule rule : rules) {
            String decision = rule.evaluate(user, bucket);
            if (decision != null) {
                return decision;
            }
        }
        return "off";
    }
}
`,
      },
      {
        path: 'src/main/java/flags/Main.java',
        content: `package flags;

import java.util.List;
import java.util.Set;

public class Main {
    public static void main(String[] args) {
        Evaluator evaluator = new Evaluator(key -> Math.floorMod(key.hashCode(), 100));
        List<Rules.Rule> newCheckout = List.of(
                Rules.allowlist(Set.of("qa-1")),
                Rules.onlyCountry("US"),
                Rules.rollout(100));

        List<UserContext> users = List.of(
                new UserContext("u1", "US"),
                new UserContext("u2", "us"),
                new UserContext("u3", " US "),
                new UserContext("u4", "DE"),
                new UserContext("qa-1", "fr"));

        for (UserContext u : users) {
            System.out.println(u.id + " " + u.country + " -> " + evaluator.evaluate("new-checkout", newCheckout, u));
        }
    }
}
`,
      },
    ],
    stages: [
      {
        id: 's1',
        kind: 'trace',
        title: 'Follow u1 (the iOS user)',
        prompt: 'Order what happens for user `u1` (country `"US"`), from construction to the printed line.',
        items: [
          'Main constructs UserContext("u1", "US"), which trims and upper-cases the country',
          'Main calls evaluator.evaluate("new-checkout", newCheckout, u1)',
          'Evaluator computes the bucket with the injected bucketer on "new-checkout:u1"',
          'The allowlist rule returns null because u1 is not listed',
          'The country rule returns null (u1 is in the target country)',
          'The rollout rule returns "on" because every bucket is below 100',
          'Main prints "u1 US -> on"',
        ],
        hints: [
          'Rules run in the order of the `List.of(...)` in `Main`.',
          'A rule that returns `null` hands the decision to the next one.',
        ],
        explanation:
          'The evaluator owns the control flow (first non-null wins) but not the policy: the rules are lambdas built by factories in `Rules`, and the bucketing function is injected so tests can pin buckets. With `rollout(100)` the bucket value does not matter for this flag. The only rule that can turn a US user away is `onlyCountry`.',
        timeLimitSec: 240,
        focusFile: 'src/main/java/flags/Evaluator.java',
      },
      {
        id: 's2',
        kind: 'predict',
        title: 'Run the reproduction',
        prompt: 'Predict the output of `Main`. Watch the country each user ends up with.',
        entry: 'src/main/java/flags/Main.java',
        answer: 'u1 US -> on\nu2 US -> off\nu3 US -> off\nu4 DE -> off\nqa-1 FR -> on',
        options: [
          'u1 US -> on\nu2 US -> on\nu3 US -> on\nu4 DE -> off\nqa-1 FR -> on',
          'u1 US -> on\nu2 US -> off\nu3 US -> off\nu4 DE -> off\nqa-1 FR -> on',
          'u1 US -> on\nu2 US -> off\nu3 US -> on\nu4 DE -> off\nqa-1 FR -> off',
          'u1 US -> on\nu2 us -> off\nu3  US  -> off\nu4 DE -> off\nqa-1 fr -> on',
        ],
        hints: [
          '`==` on two `String` references asks "same object?", not "same characters?".',
          '`"US".trim()` and `"US".toUpperCase()` return the very same object when nothing changes. `"us".toUpperCase()` and `" US ".trim()` must build new strings.',
          'The allowlist rule runs before the country rule.',
        ],
        explanation:
          'All five countries **print** as normalised, but `onlyCountry` compares references. String literals are interned, so `u1`\'s `"US"` from `Main` survives `trim()` and `toUpperCase()` unchanged (both return `this` when there is nothing to change) and is the same object as the `"US"` literal passed to `onlyCountry`: `on`. For `u2`, `toUpperCase()` allocates a new `"US"`; for `u3`, `trim()` allocates a new `"US"`. Equal text, different objects, so the rule says `off`. `u4` is genuinely not US. `qa-1` hits the allowlist first, so the country rule never runs. This is why iOS (which already sent `US`) worked and the web app did not.',
        timeLimitSec: 360,
        focusFile: 'src/main/java/flags/Main.java',
      },
      {
        id: 's3',
        kind: 'find-bug',
        title: 'Where does targeting go wrong?',
        prompt: 'Click the buggy line and choose the root cause.',
        file: 'src/main/java/flags/Rules.java',
        lines: [18],
        options: [
          '`==` compares String references, so a normalised country built at runtime never equals the literal, even with identical characters',
          '`UserContext` must not call `toUpperCase()` because it returns a copy',
          '`rollout` uses `<` instead of `<=`, so bucket 99 is excluded',
          'The evaluator should keep evaluating after a rule returns `"off"`',
        ],
        correct: 0,
        hints: ['The symptom is in users whose country passed through `UserContext`; the comparison is somewhere else.'],
        explanation:
          'Normalisation in `UserContext` is correct; it is the comparison in another file that defeats it. Reference equality on strings only "works" when both sides happen to be the same interned object, which is why it slipped through tests written with literals. Buckets are `0..99`, so `< 100` already includes every bucket. First-non-null is the documented chain semantics.',
        timeLimitSec: 180,
        focusFile: 'src/main/java/flags/Rules.java',
      },
      {
        id: 's4',
        kind: 'mcq',
        title: 'Pick the fixes',
        prompt: 'Which single-line changes make `u2` and `u3` get `on` without breaking anyone else? Select all that apply.',
        options: [
          'In `onlyCountry`, use `country.equals(user.country) ? null : "off"`',
          'In `onlyCountry`, use `Objects.equals(user.country, country) ? null : "off"` (with `import java.util.Objects`)',
          'In `UserContext`, drop `.trim()` so fewer new strings are created',
          'In `UserContext`, drop `.toUpperCase()` so the original string object is kept',
          'In `onlyCountry`, use `user.country.hashCode() == country.hashCode() ? null : "off"`',
        ],
        correct: [0, 1],
        hints: [
          'After dropping `toUpperCase()`, what is `u2`\'s country?',
          'Can two different strings have the same `hashCode()`?',
        ],
        explanation:
          '`equals` / `Objects.equals` compare characters, which is what targeting needs (`Objects.equals` is also null-safe). Removing `trim()` or `toUpperCase()` does not fix reference equality, and it also breaks normalisation: `" US "` or `"us"` would no longer even have the right characters. Equal hash codes do not imply equal strings (`"Aa"` and `"BB"` collide), so a hash comparison would let some other country in. Linters and IntelliJ flag `==` on strings ("String comparison using ==") for exactly this reason.',
        timeLimitSec: 240,
        focusFile: 'src/main/java/flags/Rules.java',
      },
    ],
  },
];

export default problems;
