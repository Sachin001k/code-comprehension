import type { Problem } from '../types';

/**
 * L5 Grandmaster set C: asyncio cancellation leaving a half-booked order (Python),
 * re-entrant dispatch and method bivariance in a market-data event bus (TS),
 * BigDecimal scale and recursive computeIfAbsent in a pricing cache (Java),
 * dangling string_views and suppressed moves in a zero-copy FIX parser (C++).
 */
const problems: Problem[] = [
  // ---------------------------------------------------------------------------
  // 1. Python: asyncio cancellation between "on the wire" and "booked"
  // ---------------------------------------------------------------------------
  {
    id: 'l5-c-py-asyncio-half-booked-order',
    title: 'Cancelled on the Wire, Live at the Exchange',
    level: 5,
    rating: 2680,
    lang: 'python',
    domain: 'trading',
    companies: ['jane-street', 'hrt', 'optiver'],
    tags: ['asyncio', 'cancellation', 'cancelled-error', 'shield', 'exactly-once', 'risk-reservation', 'reconciliation'],
    summary: 'A kill switch cancels an order task mid round trip. The exchange keeps the order, the gateway forgets it, and risk holds a phantom reservation forever.',
    context:
      'Every order goes through `OrderGateway.submit`: reserve notional with pre-trade risk, send to the venue, book the ack. The minute-by-minute drop-copy reconciliation started flagging orders that are **live at the exchange but unknown to the gateway**, and at the same time traders get `RiskLimitBreached` with plenty of real headroom. Both started the day the desk wired a kill switch that calls `task.cancel()` on in-flight submissions.',
    persona: 'confident-intern',
    files: [
      { path: 'main.py', content: `import asyncio

from gateway.models import Order
from gateway.risk import RiskBook
from gateway.service import OrderGateway
from gateway.venue import Venue


async def main():
    log = []
    risk = RiskBook(limit=100, log=log.append)
    venue = Venue(log=log.append, latency=2, reject={"B"})
    gw = OrderGateway(risk, venue, log=log.append)

    await gw.submit(Order("A", 30))
    try:
        await gw.submit(Order("B", 30))
    except Exception as e:
        log.append(f"main saw {type(e).__name__}")

    t = asyncio.create_task(gw.submit(Order("C", 50)))
    await asyncio.sleep(0)          # let C get onto the wire
    t.cancel()                      # trader hits the kill switch
    try:
        await t
    except Exception as e:
        log.append(f"main saw {type(e).__name__}")
    except asyncio.CancelledError:
        log.append(f"C cancelled={t.cancelled()}")

    try:
        await gw.submit(Order("D", 40))
    except Exception as e:
        log.append(f"main saw {type(e).__name__}: {e}")

    print("\\n".join(log))
    print(risk.snapshot(), sorted(venue.live), sorted(gw.open_orders))


asyncio.run(main())
` },
      { path: 'gateway/__init__.py', content: '' },
      { path: 'gateway/models.py', content: `from dataclasses import dataclass


@dataclass(frozen=True)
class Order:
    id: str
    notional: int


class RiskLimitBreached(Exception):
    pass


class VenueReject(Exception):
    pass
` },
      { path: 'gateway/risk.py', content: `"""Pre-trade risk: every order must reserve notional before it goes to the venue."""
from gateway.models import RiskLimitBreached


class RiskBook:
    def __init__(self, limit, log):
        self.limit = limit
        self.log = log
        self.reserved = {}   # order id -> notional on the wire, not yet acked
        self.used = 0        # notional of live, acked orders

    def reserve(self, oid, notional):
        exposure = self.used + sum(self.reserved.values())
        if exposure + notional > self.limit:
            raise RiskLimitBreached(f"{oid} needs {notional}, headroom {self.limit - exposure}")
        self.reserved[oid] = notional
        self.log(f"reserve {oid} {notional}")

    def commit(self, oid):
        self.used += self.reserved.pop(oid)

    def release(self, oid):
        self.log(f"release {oid} {self.reserved.pop(oid)}")

    def snapshot(self):
        return f"used={self.used} reserved={sum(self.reserved.values())}"
` },
      { path: 'gateway/venue.py', content: `"""Simulated exchange session. The order is on the wire as soon as send() is called."""
import asyncio

from gateway.models import VenueReject


class Venue:
    def __init__(self, log, latency=2, reject=()):
        self.log = log
        self.latency = latency      # event-loop ticks until the ack comes back
        self.reject = set(reject)
        self.live = {}              # what the EXCHANGE believes is resting

    async def send(self, order):
        self.log(f"venue recv {order.id}")
        if order.id not in self.reject:
            self.live[order.id] = order    # matching engine has it now
        for _ in range(self.latency):
            await asyncio.sleep(0)         # waiting for the ack packet
        if order.id in self.reject:
            self.log(f"venue reject {order.id}")
            raise VenueReject(f"{order.id} outside price band")
        self.log(f"venue ack {order.id}")
        return f"ack-{order.id}"
` },
      { path: 'gateway/service.py', content: `"""Order gateway: reserve risk, send to the venue, book the result.

Invariant (audited every minute against the venue's drop copy):
  * every order the venue holds live is in open_orders and counted in risk.used
  * risk.reserved only contains orders whose venue round trip is still in flight
"""


class OrderGateway:
    def __init__(self, risk, venue, log):
        self.risk = risk
        self.venue = venue
        self.log = log
        self.open_orders = {}

    async def submit(self, order):
        self.risk.reserve(order.id, order.notional)
        try:
            ack = await self.venue.send(order)
        except Exception as e:
            self.risk.release(order.id)
            self.log(f"{order.id} rejected: {e}")
            raise
        self.open_orders[order.id] = ack
        self.risk.commit(order.id)
        self.log(f"{order.id} live")
        return ack
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Four orders, one kill switch',
        prompt:
          'What does `python3 main.py` print? Track the ready queue step by step: `asyncio.sleep(0)` yields exactly one loop iteration, and `task.cancel()` does not stop anything by itself.',
        entry: 'main.py',
        answer:
          "reserve A 30\nvenue recv A\nvenue ack A\nA live\nreserve B 30\nvenue recv B\nvenue reject B\nrelease B 30\nB rejected: B outside price band\nmain saw VenueReject\nreserve C 50\nvenue recv C\nC cancelled=True\nmain saw RiskLimitBreached: D needs 40, headroom 20\nused=30 reserved=50 ['A', 'C'] ['A']",
        options: [
          "reserve A 30\nvenue recv A\nvenue ack A\nA live\nreserve B 30\nvenue recv B\nvenue reject B\nrelease B 30\nB rejected: B outside price band\nmain saw VenueReject\nreserve C 50\nvenue recv C\nC cancelled=True\nmain saw RiskLimitBreached: D needs 40, headroom 20\nused=30 reserved=50 ['A', 'C'] ['A']",
          "reserve A 30\nvenue recv A\nvenue ack A\nA live\nreserve B 30\nvenue recv B\nvenue reject B\nrelease B 30\nB rejected: B outside price band\nmain saw VenueReject\nreserve C 50\nvenue recv C\nrelease C 50\nC rejected: \nmain saw CancelledError\nreserve D 40\nvenue recv D\nvenue ack D\nD live\nused=70 reserved=0 ['A', 'C', 'D'] ['A', 'D']",
          "reserve A 30\nvenue recv A\nvenue ack A\nA live\nreserve B 30\nvenue recv B\nvenue reject B\nrelease B 30\nB rejected: B outside price band\nmain saw VenueReject\nC cancelled=True\nreserve D 40\nvenue recv D\nvenue ack D\nD live\nused=70 reserved=0 ['A', 'D'] ['A', 'D']",
          "reserve A 30\nvenue recv A\nvenue ack A\nA live\nreserve B 30\nvenue recv B\nvenue reject B\nrelease B 30\nB rejected: B outside price band\nmain saw VenueReject\nreserve C 50\nvenue recv C\nvenue ack C\nC live\nC cancelled=False\nmain saw RiskLimitBreached: D needs 40, headroom 20\nused=80 reserved=0 ['A', 'C'] ['A', 'C']",
        ],
        hints: [
          '`create_task` only schedules C. Who runs first after `await asyncio.sleep(0)` in main: C\'s first step or main\'s continuation?',
          'C runs until its first `await asyncio.sleep(0)` inside `Venue.send`. At that point the venue already has C in `live`. `t.cancel()` then makes the NEXT resumption of C raise `CancelledError` at that await.',
          'Since Python 3.8, `asyncio.CancelledError` derives from `BaseException`, not `Exception`. Which handlers in `submit` and in `main` can catch it?',
        ],
        explanation: `**A and B** are straightforward: A is reserved, sent, acked after two ticks and booked. B reaches the venue, is rejected, and the \`except Exception\` branch releases its 30 and re-raises, so main logs \`main saw VenueReject\`.

**C.** \`create_task\` puts C's first step on the ready queue. main's \`await asyncio.sleep(0)\` yields once, so C runs first: it reserves 50, the venue logs \`venue recv C\` and puts C into \`venue.live\` (the order is on the wire), then C yields at \`sleep(0)\`. main resumes and calls \`t.cancel()\`. C is not waiting on a future, so cancel only sets a flag; when C next resumes, \`CancelledError\` is thrown in at the \`await\` inside \`Venue.send\`.

\`CancelledError\` is a \`BaseException\`, so \`except Exception\` in \`submit\` does **not** run: no release, no log line. The task ends cancelled. In main, \`except Exception\` is skipped too, and \`except asyncio.CancelledError\` logs \`C cancelled=True\`. Nothing prints \`venue ack C\`, because the coroutine that would have read the ack is gone, but the exchange still has the order resting.

**D.** Exposure is now \`used 30 + reserved 50 = 80\`, so a 40 order breaches the 100 limit with "headroom 20", even though the gateway believes only A is live. The final line shows the three-way disagreement: risk holds a phantom 50, the venue has \`['A', 'C']\` live, and the gateway knows only \`['A']\`.`,
        timeLimitSec: 720,
        focusFile: 'main.py',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Where does the reservation leak?',
        prompt: 'After a kill-switch cancel, `risk.reserved` keeps the cancelled order forever. Click the line that lets the cancellation skip all cleanup.',
        file: 'gateway/service.py',
        lines: [20],
        options: [
          '`except Exception` does not catch `asyncio.CancelledError` (a `BaseException` since 3.8), so a cancellation between reserve and booking skips release and booking entirely',
          '`self.risk.reserve` should be awaited, otherwise the reservation happens after the venue call',
          '`raise` inside the except block loses the original traceback and turns the error into a `RuntimeError`',
          '`self.open_orders[order.id] = ack` runs before `commit`, so a concurrent submit can see an order with no risk',
        ],
        correct: 0,
        hints: [
          'List every way control can leave the `await self.venue.send(order)` expression.',
          'Check the exception hierarchy: `issubclass(asyncio.CancelledError, Exception)`.',
        ],
        explanation:
          'There are three ways out of the `await`: a value (booked), an `Exception` (released) and a `CancelledError`, which goes past `except Exception` because it has been a `BaseException` subclass since Python 3.8. That change was made deliberately so that broad `except Exception` handlers stop swallowing cancellations, and the price is that cleanup written as `except Exception` silently skips the cancellation path. Do not jump straight to "catch BaseException and release" though. When the cancel arrives, the order is already on the wire, so releasing would under-count a live order. The next stages deal with that. `reserve` is synchronous, a bare `raise` re-raises the same exception object, and asyncio runs one coroutine at a time, so nothing can interleave between two synchronous lines.',
        timeLimitSec: 360,
        focusFile: 'gateway/service.py',
      },
      {
        id: 's3',
        kind: 'mcq',
        title: 'Cancellation semantics',
        prompt: 'Select **all** true statements about asyncio (Python 3.11+).',
        options: [
          '`except Exception` does not catch `asyncio.CancelledError`',
          'Calling `task.cancel()` on a task that is between steps (for example after a bare `await asyncio.sleep(0)`) only records the request; `CancelledError` is raised inside the task at its next resumption',
          'If a task awaiting `asyncio.shield(inner)` is cancelled, that task still gets `CancelledError`, but `inner` keeps running to completion',
          'When `asyncio.wait_for(coro, timeout)` times out, it leaves `coro` running in the background and only stops waiting for it',
          'Catching `CancelledError` inside `submit` and returning the ack normally is the cleanest way to guarantee booking, because callers never need to know about the cancel',
          'A `finally` block in a cancelled coroutine may still `await` (for example to send a cancel to the venue), but a second `cancel()` will interrupt that `await` as well',
        ],
        correct: [0, 1, 2, 5],
        hints: [
          '`shield` protects the inner awaitable, not the task that awaits it.',
          '`asyncio.timeout()` and `TaskGroup` depend on `CancelledError` actually propagating (they call `uncancel()` on the way out).',
        ],
        explanation:
          '(1) True: it has been a `BaseException` since 3.8. (2) True: a task that yielded a bare `None` has no `_fut_waiter`, so `cancel()` sets `_must_cancel`, and the next `__step` throws `CancelledError` into the coroutine. That is exactly how C dies in stage 1. (3) True: the outer future is cancelled and the inner task carries on. If the inner later fails and nobody awaits it, asyncio logs "exception in shielded future", so someone still has to consume the outcome. (4) False: `wait_for` cancels the inner awaitable, waits for it to finish cancelling, and then raises `TimeoutError`. A timeout therefore has the same "half-applied" risk as the kill switch. (5) False: swallowing a cancellation breaks structured concurrency. `task.cancelled()` becomes False, `asyncio.timeout()` cannot turn the cancel into a `TimeoutError`, and a `TaskGroup` shutting down will wait on a task that refuses to stop. Do the cleanup and then let the `CancelledError` propagate. (6) True: cancellation is just an exception thrown in at an `await`. Cleanup may await, but it can be interrupted again, which is why critical cleanup is moved into a separate task or a done-callback.',
        timeLimitSec: 480,
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: '"Just catch BaseException"',
        prompt: 'An assistant proposes a fix for the leaked reservation. Review it against the invariant in the docstring of `gateway/service.py`.',
        persona: 'confident-intern',
        request: 'Risk reservations leak when the kill switch cancels a submit. Can you fix `submit`?',
        aiReply: `The bug is that \`CancelledError\` isn't an \`Exception\`. Widen the handler so every failure path releases the reservation:

\`\`\`python
    async def submit(self, order):
        self.risk.reserve(order.id, order.notional)
        try:
            ack = await self.venue.send(order)
        except BaseException as e:
            self.risk.release(order.id)
            self.log(f"{order.id} rejected: {e}")
            raise
        self.open_orders[order.id] = ack
        self.risk.commit(order.id)
        self.log(f"{order.id} live")
        return ack
\`\`\`

Now cancellation releases the risk and still propagates. Ship it!`,
        options: [
          'Correct: every exit path now either books or releases, and the cancellation still propagates',
          'Wrong: at the moment of cancellation the order is already live at the venue, so releasing makes risk report ZERO exposure for a resting order (worse than the leak: it allows over-limit trading), and the order is still missing from `open_orders`. The round trip must be allowed to finish and its real outcome booked',
          'Wrong only because `except BaseException` also catches `KeyboardInterrupt`, which should never be handled in library code',
          'Wrong only because the log line will print an empty message for `CancelledError`',
        ],
        correct: 1,
        hints: [
          'Look at `Venue.send`: when does the order enter `venue.live`, compared with when the cancel can arrive?',
          'Which is worse for a risk system: over-counting exposure (false rejects) or under-counting it (unlimited real exposure)?',
        ],
        explanation:
          'The patch turns a fail-safe bug into a fail-dangerous one. Before the fix, a cancelled order left a phantom reservation: risk over-counted and rejected good orders. After the fix, the reservation is released while the order is resting at the exchange, so risk under-counts and the desk can trade through its limit. The gateway still has no record of the order either, so it can never cancel or amend it. The root cause is that "the caller stopped waiting" and "the request did not happen" are different events. Once bytes are on the wire, the only correct outcome is to let the round trip complete (or to query the venue) and book whatever actually happened. The `KeyboardInterrupt` and empty-message points are real but minor.',
        timeLimitSec: 420,
        focusFile: 'gateway/service.py',
      },
      {
        id: 's5',
        kind: 'code',
        task: 'fix',
        title: 'Make submit cancellation-safe',
        prompt: `Fix \`OrderGateway.submit\` in \`gateway/service.py\` so the docstring invariant holds **even when the caller is cancelled**:

- once \`venue.send\` has started, cancelling the caller must not abandon the round trip: its real outcome is booked (ack: \`open_orders\` + \`risk.commit\`; reject: \`risk.release\`) within the venue latency, whether or not anyone is still awaiting;
- the caller still sees \`CancelledError\` (\`task.cancelled()\` is True), and a \`VenueReject\` still propagates to a caller that is waiting;
- behaviour without cancellation (logs, return value, \`RiskLimitBreached\`) is unchanged.`,
        editable: ['gateway/service.py'],
        tests: [{ path: 'tests/test_gateway.py', content: `import asyncio

from gateway.models import Order, RiskLimitBreached, VenueReject
from gateway.risk import RiskBook
from gateway.service import OrderGateway
from gateway.venue import Venue


def make(latency=3, reject=(), limit=100):
    log = []
    risk = RiskBook(limit, log.append)
    venue = Venue(log.append, latency=latency, reject=reject)
    return risk, venue, OrderGateway(risk, venue, log.append)


async def ticks(n=25):
    for _ in range(n):
        await asyncio.sleep(0)


async def cancel_after(gw, order, n):
    t = asyncio.create_task(gw.submit(order))
    for _ in range(n):
        await asyncio.sleep(0)
    t.cancel()
    try:
        await t
    except asyncio.CancelledError:
        pass
    except VenueReject:
        pass
    return t


async def test_happy_path_books_order():
    risk, venue, gw = make()
    assert await gw.submit(Order("A", 30)) == "ack-A"
    assert gw.open_orders == {"A": "ack-A"}
    assert risk.used == 30 and risk.reserved == {}


async def test_venue_reject_releases_and_propagates():
    risk, venue, gw = make(reject={"B"})
    try:
        await gw.submit(Order("B", 30))
        assert False, "expected VenueReject"
    except VenueReject:
        pass
    assert risk.reserved == {} and risk.used == 0 and gw.open_orders == {}


async def test_risk_breach_sends_nothing():
    risk, venue, gw = make(limit=10)
    try:
        await gw.submit(Order("X", 30))
        assert False, "expected RiskLimitBreached"
    except RiskLimitBreached:
        pass
    assert venue.live == {} and risk.reserved == {}


async def test_cancel_in_flight_still_books_the_ack():
    risk, venue, gw = make(latency=3)
    t = await cancel_after(gw, Order("C", 50), 1)
    assert "C" in venue.live
    assert t.cancelled(), "the caller must still see CancelledError"
    await ticks()
    assert gw.open_orders == {"C": "ack-C"}
    assert risk.used == 50 and risk.reserved == {}


async def test_cancel_in_flight_then_reject_releases():
    risk, venue, gw = make(latency=3, reject={"C"})
    t = await cancel_after(gw, Order("C", 50), 1)
    assert t.cancelled()
    await ticks()
    assert gw.open_orders == {} and risk.used == 0 and risk.reserved == {}


async def test_no_phantom_exposure_after_cancelled_reject():
    risk, venue, gw = make(latency=2, reject={"C"})
    await gw.submit(Order("A", 30))
    await cancel_after(gw, Order("C", 50), 1)
    await ticks()
    assert await gw.submit(Order("D", 60)) == "ack-D"
    assert risk.used == 90 and risk.reserved == {}


async def test_drop_copy_reconciles_under_many_cancellations():
    for latency in (1, 2, 4):
        risk, venue, gw = make(latency=latency, reject={"o3", "o6"}, limit=10_000)
        for i in range(9):
            await cancel_after(gw, Order(f"o{i}", 10 * (i + 1)), i % (latency + 3))
        await ticks()
        assert set(venue.live) == set(gw.open_orders), (latency, sorted(venue.live), sorted(gw.open_orders))
        assert risk.used == sum(o.notional for o in venue.live.values())
        assert risk.reserved == {}
` }],
        solution: { 'gateway/service.py': `"""Order gateway: reserve risk, send to the venue, book the result.

Invariant (audited every minute against the venue's drop copy):
  * every order the venue holds live is in open_orders and counted in risk.used
  * risk.reserved only contains orders whose venue round trip is still in flight
"""
import asyncio


class OrderGateway:
    def __init__(self, risk, venue, log):
        self.risk = risk
        self.venue = venue
        self.log = log
        self.open_orders = {}

    async def submit(self, order):
        self.risk.reserve(order.id, order.notional)
        # From here on the order is on the wire. Run the round trip as its own task
        # and book the outcome in a done-callback, so the booking happens exactly once
        # whether or not anybody is still awaiting it.
        rt = asyncio.ensure_future(self.venue.send(order))
        rt.add_done_callback(lambda f: self._settle(order, f))
        # Cancelling the caller cancels only this wait, never the round trip, and the
        # CancelledError still propagates. (asyncio.shield(rt) also works, but logs
        # "exception in shielded future" when a rejected round trip has no awaiter.)
        await asyncio.wait({rt})
        return rt.result()

    def _settle(self, order, fut):
        if fut.cancelled():
            # Loop shutdown: the outcome is unknown, so keep the reservation (fail safe).
            self.log(f"{order.id} unknown")
            return
        exc = fut.exception()
        if exc is not None:
            self.risk.release(order.id)
            self.log(f"{order.id} rejected: {exc}")
            return
        self.open_orders[order.id] = fut.result()
        self.risk.commit(order.id)
        self.log(f"{order.id} live")
` },
        hints: [
          'Run `venue.send(order)` as its own task (`asyncio.ensure_future`), so that cancelling `submit` does not cancel the round trip.',
          'Book the outcome in `rt.add_done_callback(...)`: it runs exactly once when the round trip finishes, whether or not `submit` is still waiting.',
          'Wait with `await asyncio.wait({rt})` (or `asyncio.shield(rt)`): cancelling the waiter cancels only the wait, and `CancelledError` propagates naturally.',
        ],
        explanation: `The key design move is to **separate the caller's lifetime from the request's lifetime**. Once \`venue.send\` has started, the round trip is a fact about the outside world. It becomes its own task, and booking is attached to that task with \`add_done_callback\`, so booking happens exactly once whether the caller is still waiting, was cancelled, or timed out.

The caller then waits through something that does not propagate cancellation inward. \`asyncio.wait({rt})\` and \`asyncio.shield(rt)\` both cancel only the wait. Callbacks run in registration order, so \`_settle\` runs before the waiter wakes, and a caller that is still waiting sees the order already in \`open_orders\`. \`shield\` works as well, but when the caller is gone and the venue rejects, asyncio logs "exception in shielded future". The done-callback calls \`fut.exception()\`, which marks the exception as retrieved.

If the round-trip task itself is cancelled (loop shutdown), the outcome is genuinely unknown. The safe choice is to **keep** the reservation and let reconciliation resolve it. Over-counting risk is recoverable; under-counting is not.

A common alternative, \`except CancelledError: ack = await rt; ...; raise\`, also passes, but it is fragile: a second cancel interrupts the settle await, and the booking logic ends up written twice.`,
        timeLimitSec: 1200,
        focusFile: 'gateway/service.py',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 2. TypeScript: method bivariance + re-entrant synchronous dispatch
  // ---------------------------------------------------------------------------
  {
    id: 'l5-c-ts-event-bus-reentrancy',
    title: 'The Hedge That Fired One Trade Early',
    level: 5,
    rating: 2720,
    lang: 'typescript',
    domain: 'market-data',
    companies: ['citadel', 'two-sigma', 'jane-street'],
    tags: ['event-bus', 're-entrancy', 'variance', 'method-bivariance', 'set-iteration', 'observer-pattern'],
    summary: 'tsc is green, yet VWAP prints NaN, the audit trail records a breach before the trade that caused it, and a one-shot hedger fires on the wrong trade.',
    context:
      'The risk pipeline runs on a synchronous in-process `EventBus`: a position keeper, a VWAP calculator, a compliance audit trail and, since yesterday, a breach handler that installs a one-shot hedger "for the next trade". Compliance flagged that the audit log shows **breach #2 before trade #2**, the VWAP panel has shown `NaN` since the first quote, and the hedger flattened on the trade that caused the breach instead of the next one.',
    persona: 'api-dreamer',
    files: [
      { path: 'src/main.ts', content: `import { EventBus } from './bus';
import type { BaseEvent, BreachEvent, QuoteEvent, TradeEvent } from './events';
import { Audit, PositionKeeper, Vwap } from './handlers';

const log: string[] = [];
const bus = new EventBus();

bus.on<TradeEvent>('trade', new PositionKeeper(bus, 100, log));
bus.on<BaseEvent>('*', new Audit(log));
bus.on<TradeEvent>('*', new Vwap(log));

// On a breach, risk installs a one-shot hedger that flattens on the NEXT trade.
bus.on<BreachEvent>('breach', {
  handle(b) {
    log.push(\`breach \${b.sym} \${b.position}\`);
    const off = bus.on<TradeEvent>('trade', {
      handle(t) {
        off();
        log.push(\`hedge \${t.sym} \${-b.position} after #\${t.seq}\`);
      },
    });
  },
});

const trade = (seq: number, qty: number, px: number): TradeEvent => ({ type: 'trade', seq, sym: 'ESZ6', px, qty });
const quote: QuoteEvent = { type: 'quote', seq: 3, sym: 'ESZ6', bid: 6011.75, ask: 6012.0 };

bus.emit(trade(1, 60, 6012));
bus.emit(trade(2, 50, 6013));
bus.emit(quote);
bus.emit(trade(4, -10, 6011));
console.log(log.join('\\n'));
` },
      { path: 'src/bus.ts', content: `import type { BaseEvent } from './events';

export interface Handler<E extends BaseEvent> {
  handle(e: E): void;
}

/**
 * Synchronous in-process event bus for the market-data / risk pipeline.
 *
 * Contract:
 *  - For each event, exact-type handlers run first, then '*' handlers, each group in subscription order.
 *  - An event emitted from inside a handler is delivered only after every handler has seen
 *    the current event (FIFO across the whole bus).
 *  - A handler subscribed during dispatch does not receive the event being dispatched.
 *  - A handler unsubscribed during dispatch is not called again, not even for the event in flight.
 *  - A handler that throws does not stop the others; the error is passed to onError(err, event).
 */
export class EventBus {
  private subs = new Map<string, Set<Handler<BaseEvent>>>();

  constructor(private onError: (err: unknown, e: BaseEvent) => void = () => {}) {}

  on<E extends BaseEvent>(type: E['type'] | '*', h: Handler<E>): () => void {
    let set = this.subs.get(type);
    if (!set) {
      set = new Set();
      this.subs.set(type, set);
    }
    set.add(h);
    return () => {
      set!.delete(h);
    };
  }

  emit(e: BaseEvent): void {
    for (const key of [e.type, '*']) {
      const set = this.subs.get(key);
      if (!set) continue;
      for (const h of set) h.handle(e);
    }
  }
}
` },
      { path: 'src/events.ts', content: `/** Every message on the bus carries a type tag and a feed sequence number. */
export interface BaseEvent {
  type: string;
  seq: number;
}

export interface TradeEvent extends BaseEvent {
  type: 'trade';
  sym: string;
  px: number;
  qty: number;
}

export interface QuoteEvent extends BaseEvent {
  type: 'quote';
  sym: string;
  bid: number;
  ask: number;
}

export interface BreachEvent extends BaseEvent {
  type: 'breach';
  sym: string;
  position: number;
}
` },
      { path: 'src/handlers.ts', content: `import type { EventBus, Handler } from './bus';
import type { BaseEvent, BreachEvent, TradeEvent } from './events';

/** Running position per symbol; raises a breach when |position| exceeds the limit. */
export class PositionKeeper implements Handler<TradeEvent> {
  readonly pos = new Map<string, number>();
  constructor(private bus: EventBus, private limit: number, private log: string[]) {}

  handle(e: TradeEvent): void {
    const p = (this.pos.get(e.sym) ?? 0) + e.qty;
    this.pos.set(e.sym, p);
    this.log.push(\`pos \${e.sym} \${p}\`);
    if (Math.abs(p) > this.limit) {
      const breach: BreachEvent = { type: 'breach', seq: e.seq, sym: e.sym, position: p };
      this.bus.emit(breach);
    }
  }
}

/** Volume-weighted average price of every print. */
export class Vwap implements Handler<TradeEvent> {
  private notional = 0;
  private volume = 0;
  constructor(private log: string[]) {}

  handle(e: TradeEvent): void {
    this.notional += e.px * e.qty;
    this.volume += e.qty;
    this.log.push(\`vwap \${(this.notional / this.volume).toFixed(2)}\`);
  }
}

/** Compliance audit trail: must record events in the order they happened. */
export class Audit implements Handler<BaseEvent> {
  constructor(private log: string[]) {}

  handle(e: BaseEvent): void {
    this.log.push(\`audit #\${e.seq} \${e.type}\`);
  }
}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Dispatch, nested',
        prompt: 'What does `src/main.ts` print? `emit` is fully synchronous. Pay attention to what a `Set` iterator does when the set changes during iteration.',
        entry: 'src/main.ts',
        answer:
          'pos ESZ6 60\naudit #1 trade\nvwap 6012.00\npos ESZ6 110\nbreach ESZ6 110\naudit #2 breach\nvwap NaN\nhedge ESZ6 -110 after #2\naudit #2 trade\nvwap NaN\naudit #3 quote\nvwap NaN\npos ESZ6 100\naudit #4 trade\nvwap NaN',
        options: [
          'pos ESZ6 60\naudit #1 trade\nvwap 6012.00\npos ESZ6 110\nbreach ESZ6 110\naudit #2 breach\nvwap NaN\nhedge ESZ6 -110 after #2\naudit #2 trade\nvwap NaN\naudit #3 quote\nvwap NaN\npos ESZ6 100\naudit #4 trade\nvwap NaN',
          'pos ESZ6 60\naudit #1 trade\nvwap 6012.00\npos ESZ6 110\naudit #2 trade\nvwap 6012.45\nbreach ESZ6 110\naudit #2 breach\naudit #3 quote\npos ESZ6 100\nhedge ESZ6 -110 after #4\naudit #4 trade\nvwap 6012.55',
          'pos ESZ6 60\naudit #1 trade\nvwap 6012.00\npos ESZ6 110\nbreach ESZ6 110\naudit #2 breach\nvwap NaN\naudit #2 trade\nvwap NaN\naudit #3 quote\nvwap NaN\npos ESZ6 100\nhedge ESZ6 -110 after #4\naudit #4 trade\nvwap NaN',
          'pos ESZ6 60\naudit #1 trade\nvwap 6012.00\npos ESZ6 110\nbreach ESZ6 110\naudit #2 breach\nvwap 6012.45\nhedge ESZ6 -110 after #2\naudit #2 trade\nvwap 6012.45\naudit #3 quote\nvwap 6012.45\npos ESZ6 100\naudit #4 trade\nvwap 6012.55',
        ],
        hints: [
          'The keeper calls `bus.emit(breach)` from inside its `handle`. That nested call runs to completion before the outer `for...of` moves on.',
          'A `Set` iterator visits entries added during iteration if they were not yet visited. The hedger is added to the same `trade` Set that the outer loop is walking.',
          '`Vwap` is registered on `\'*\'`. What is `e.px * e.qty` for a breach or quote event?',
        ],
        explanation: `**Trade #1:** the 'trade' set holds only the keeper (\`pos 60\`). Then the '*' set: Audit, then Vwap (\`6012.00\`).

**Trade #2:** the keeper reaches 110 > 100 and calls \`bus.emit(breach)\` **synchronously**, in the middle of the outer dispatch. The nested dispatch runs the breach handler (\`breach ESZ6 110\`), which subscribes a one-shot hedger to the 'trade' set. The nested '*' loop then runs Audit (\`audit #2 breach\`, before the trade it describes) and Vwap, which computes \`undefined * undefined = NaN\`. From then on, \`notional\` stays NaN forever.

Back in the outer loop, the 'trade' Set iterator now finds the **newly added hedger** and calls it with trade #2, the trade that *caused* the breach. It unsubscribes itself and logs \`hedge … after #2\`. Only then do Audit and Vwap see trade #2.

**Quote #3** reaches only '*' handlers: \`audit #3 quote\`, \`vwap NaN\`. **Trade #4** runs the keeper (100, no breach). The hedger is already gone, then Audit and Vwap.

Three separate defects produce this output: re-entrant dispatch (out-of-order audit), live iteration over a mutable Set (the hedger sees the in-flight event), and a type hole (a trade-only handler registered for every event).`,
        timeLimitSec: 720,
        focusFile: 'src/main.ts',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Why does tsc accept the NaN?',
        prompt: '`strict` is on (including `strictFunctionTypes`) and the build is green, yet `Vwap`, which declares `handle(e: TradeEvent)`, receives quotes and breaches. Click the line in `src/bus.ts` that makes this type-check.',
        file: 'src/bus.ts',
        lines: [23, 4],
        options: [
          '`on<E>(type: E[\'type\'] | \'*\', h: Handler<E>)` lets the caller pick ANY `E` and still subscribe to `\'*\'`. Together with method-syntax `handle(e: E)` (checked bivariantly), a `Handler<TradeEvent>` is accepted where a handler for every event is required',
          '`Map<string, Set<...>>` loses the event type, so the compiler cannot know what is stored; a `WeakMap` would preserve it',
          '`emit(e: BaseEvent)` should be generic, `emit<E>(e: E)`, so that TypeScript can narrow `e` for each handler',
          '`set!.delete(h)` uses a non-null assertion, which disables type checking for the whole closure',
        ],
        correct: 0,
        hints: [
          'Call site: `bus.on<TradeEvent>(\'*\', new Vwap(log))`. Which part of the signature constrains `\'*\'`?',
          'Inside `on`, `set.add(h)` stores a `Handler<E>` in a `Set<Handler<BaseEvent>>`. Under `strictFunctionTypes`, why is that assignment allowed?',
        ],
        explanation:
          'Two holes line up. First, the signature `E[\'type\'] | \'*\'` accepts `\'*\'` for *every* choice of `E`, so a handler that only understands trades can be registered for all events. A wildcard handler must accept `BaseEvent`, which an overload such as `on(type: \'*\', h: Handler<BaseEvent>)` expresses. Second, `set.add(h)` should have been rejected: putting a `Handler<TradeEvent>` where a `Handler<BaseEvent>` is expected is unsound. It compiles because `handle(e: E): void` uses **method syntax**, and `strictFunctionTypes` deliberately exempts methods (they stay bivariant so that types like `Array<T>` keep working). Writing `handle: (e: E) => void`, or marking the parameter `interface Handler<in E>`, makes tsc reject that line. Clicking either line counts. Neither `WeakMap` nor generic `emit` changes the soundness, and `!` only affects nullability.',
        timeLimitSec: 420,
        focusFile: 'src/bus.ts',
      },
      {
        id: 's3',
        kind: 'trace',
        title: 'Inside bus.emit(trade #2)',
        prompt: 'Order the steps exactly as they execute when `main` emits trade #2 against the current `src/bus.ts`.',
        items: [
          'The outer emit starts iterating the \'trade\' Set and calls PositionKeeper.handle, which logs pos 110',
          'The keeper calls bus.emit(breach) synchronously, starting a nested dispatch',
          'The breach handler logs the breach and adds a one-shot hedger to the \'trade\' Set',
          'The nested \'*\' loop runs Audit (audit #2 breach) and Vwap, which turns NaN',
          'The nested emit returns; the outer \'trade\' iterator moves on and finds the newly added hedger',
          'The hedger unsubscribes itself and logs a hedge for trade #2',
          'The outer emit moves to the \'*\' Set: Audit logs audit #2 trade, then Vwap logs NaN',
        ],
        hints: [
          'A synchronous nested call always finishes before its caller continues.',
          'Set iteration is live: it follows insertion order, including entries inserted after the iterator was created.',
        ],
        explanation:
          'Synchronous observers turn "publish" into a nested function call, so whatever a handler emits jumps ahead of everything still pending for the current event. That is how the audit trail gets causality backwards. The hedger bug comes from ECMAScript `Set`/`Map` iteration semantics: iterators are live, entries added during iteration are visited, and entries deleted before being reached are skipped. The fix for both is the one the DOM and most production buses use: (1) **queue** events emitted during dispatch and drain them FIFO from the outermost `emit`, and (2) **snapshot** the target list before calling anyone, while re-checking membership so that handlers removed mid-dispatch are not called.',
        timeLimitSec: 420,
        focusFile: 'src/bus.ts',
      },
      {
        id: 's4',
        kind: 'mcq',
        title: 'Variance and iteration, checked',
        prompt: 'Select **all** true statements.',
        options: [
          'Under `strictFunctionTypes`, parameters of function-typed *properties* are checked contravariantly, but parameters of *method* declarations are still checked bivariantly',
          'Declaring `interface Handler<in E extends BaseEvent>` makes tsc reject assigning `Handler<TradeEvent>` to `Handler<BaseEvent>`, even with method syntax',
          'A `for...of` over a `Set` visits elements added during the loop, and skips elements deleted before the iterator reaches them',
          'Iterating a copy, `for (const h of [...set])`, is on its own enough to satisfy every rule in the `EventBus` contract',
          'The only way to get FIFO delivery for events emitted inside handlers is to make `emit` asynchronous (for example with `queueMicrotask`)',
        ],
        correct: [0, 1, 2],
        hints: [
          'Re-read the contract rule about handlers unsubscribed during dispatch. What does a copy do for them?',
          'A synchronous queue plus a "dispatching" flag is also FIFO.',
        ],
        explanation:
          '(1) True. This is the documented exception in TypeScript: method parameters stay bivariant so that common patterns such as `Array<Dog>` being assignable to `Array<Animal>` keep compiling. (2) True: explicit variance annotations (TS 4.7+) are checked even for method members. (3) True: this is ECMAScript-specified behaviour for `Set` and `Map` iteration. (4) False: a snapshot fixes "late subscriber sees the in-flight event", but a handler unsubscribed mid-dispatch would still be called from the copy, and re-entrant emits would still be delivered out of order. You need both a snapshot with a membership re-check and a queue. (5) False: a synchronous queue drained by the outermost `emit` gives FIFO order deterministically. Going async would also change the API (callers could no longer rely on handlers having run when `emit` returns) and would introduce interleaving with unrelated tasks.',
        timeLimitSec: 420,
      },
      {
        id: 's5',
        kind: 'code',
        task: 'fix',
        title: 'A bus that honours its contract',
        prompt: `Rewrite \`EventBus\` in \`src/bus.ts\` so that it meets **every** rule in its doc comment:

- exact-type handlers first, then \`'*'\` handlers, each group in subscription order;
- events emitted inside a handler are delivered only after all handlers have seen the current event (FIFO);
- a handler subscribed during dispatch does not receive the in-flight event;
- a handler unsubscribed during dispatch is not called again, not even for the in-flight event;
- a throwing handler does not stop the others; the error goes to \`onError(err, event)\`, \`emit\` does not throw, and the bus keeps working.

Bonus (not tested at runtime, but do it): make \`on('*', h)\` accept only a \`Handler<BaseEvent>\`.`,
        editable: ['src/bus.ts'],
        tests: [{ path: 'tests/bus.test.ts', content: `import { EventBus } from '../src/bus';

const ev = (type: string, seq: number, extra: Record<string, unknown> = {}) => ({ type, seq, ...extra });

test('exact-type handlers run before wildcard handlers, in subscription order', () => {
  const bus = new EventBus();
  const seen: string[] = [];
  bus.on('*', { handle: (e: any) => seen.push(\`*1 \${e.type}\`) });
  bus.on('trade', { handle: () => seen.push('t1') });
  bus.on('trade', { handle: () => seen.push('t2') });
  bus.on('*', { handle: (e: any) => seen.push(\`*2 \${e.type}\`) });
  bus.emit(ev('trade', 1));
  bus.emit(ev('quote', 2));
  expect(seen).toEqual(['t1', 't2', '*1 trade', '*2 trade', '*1 quote', '*2 quote']);
});

test('events emitted inside a handler are delivered after the current event (FIFO)', () => {
  const bus = new EventBus();
  const seen: string[] = [];
  bus.on('trade', { handle: (e: any) => { seen.push(\`keeper #\${e.seq}\`); if (e.seq === 1) { bus.emit(ev('breach', 1)); bus.emit(ev('alert', 1)); } } });
  bus.on('trade', { handle: (e: any) => seen.push(\`second #\${e.seq}\`) });
  bus.on('*', { handle: (e: any) => seen.push(\`audit \${e.type}\`) });
  bus.on('breach', { handle: () => { seen.push('breach handler'); bus.emit(ev('trade', 2)); } });
  bus.emit(ev('trade', 1));
  expect(seen).toEqual([
    'keeper #1', 'second #1', 'audit trade',
    'breach handler', 'audit breach',
    'audit alert',
    'keeper #2', 'second #2', 'audit trade',
  ]);
});

test('a handler subscribed during dispatch does not see the in-flight event', () => {
  const bus = new EventBus();
  const seen: string[] = [];
  bus.on('trade', { handle: (e: any) => {
    seen.push(\`first #\${e.seq}\`);
    if (e.seq === 1) bus.on('trade', { handle: (t: any) => seen.push(\`late #\${t.seq}\`) });
  } });
  bus.on('*', { handle: (e: any) => { if (e.seq === 1) bus.on('*', { handle: (t: any) => seen.push(\`late* #\${t.seq}\`) }); } });
  bus.emit(ev('trade', 1));
  bus.emit(ev('trade', 2));
  expect(seen).toEqual(['first #1', 'first #2', 'late #2', 'late* #2']);
});

test('a handler unsubscribed during dispatch is not called for the in-flight event', () => {
  const bus = new EventBus();
  const seen: string[] = [];
  let offB = () => {};
  let offStar = () => {};
  bus.on('trade', { handle: () => { seen.push('a'); offB(); offStar(); } });
  offB = bus.on('trade', { handle: () => seen.push('b') });
  offStar = bus.on('*', { handle: () => seen.push('star') });
  bus.emit(ev('trade', 1));
  bus.emit(ev('trade', 2));
  expect(seen).toEqual(['a', 'a']);
});

test('a one-shot handler fires exactly once even if it re-emits', () => {
  const bus = new EventBus();
  const seen: number[] = [];
  const off = bus.on('trade', { handle: (e: any) => { off(); seen.push(e.seq); bus.emit(ev('trade', e.seq + 1)); } });
  bus.emit(ev('trade', 1));
  expect(seen).toEqual([1]);
});

test('a throwing handler does not stop the others, and the bus keeps working', () => {
  const errors: string[] = [];
  const bus = new EventBus((err: any, e: any) => errors.push(\`\${err.message} @\${e.seq}\`));
  const seen: string[] = [];
  bus.on('trade', { handle: (e: any) => { if (e.seq === 1) throw new Error('bad tick'); seen.push(\`x #\${e.seq}\`); } });
  bus.on('trade', { handle: (e: any) => { seen.push(\`y #\${e.seq}\`); if (e.seq === 1) bus.emit(ev('trade', 2)); } });
  bus.on('*', { handle: (e: any) => seen.push(\`audit #\${e.seq}\`) });
  expect(() => bus.emit(ev('trade', 1))).not.toThrow();
  bus.emit(ev('trade', 3));
  expect(errors).toEqual(['bad tick @1']);
  expect(seen).toEqual(['y #1', 'audit #1', 'x #2', 'y #2', 'audit #2', 'x #3', 'y #3', 'audit #3']);
});
` }],
        solution: { 'src/bus.ts': `import type { BaseEvent } from './events';

/** Function-property syntax (not method syntax) so the parameter is checked contravariantly. */
export interface Handler<in E extends BaseEvent> {
  handle: (e: E) => void;
}

/**
 * Synchronous in-process event bus for the market-data / risk pipeline.
 *
 * Contract:
 *  - For each event, exact-type handlers run first, then '*' handlers, each group in subscription order.
 *  - An event emitted from inside a handler is delivered only after every handler has seen
 *    the current event (FIFO across the whole bus).
 *  - A handler subscribed during dispatch does not receive the event being dispatched.
 *  - A handler unsubscribed during dispatch is not called again, not even for the event in flight.
 *  - A handler that throws does not stop the others; the error is passed to onError(err, event).
 */
export class EventBus {
  private subs = new Map<string, Set<Handler<never>>>();
  private queue: BaseEvent[] = [];
  private dispatching = false;

  constructor(private onError: (err: unknown, e: BaseEvent) => void = () => {}) {}

  /** A wildcard handler must accept ANY event, so '*' only takes Handler<BaseEvent>. */
  on(type: '*', h: Handler<BaseEvent>): () => void;
  on<E extends BaseEvent>(type: E['type'], h: Handler<E>): () => void;
  on(type: string, h: Handler<never>): () => void {
    let set = this.subs.get(type);
    if (!set) {
      set = new Set();
      this.subs.set(type, set);
    }
    const s = set;
    s.add(h);
    return () => {
      s.delete(h);
    };
  }

  emit(e: BaseEvent): void {
    this.queue.push(e);
    if (this.dispatching) return; // re-entrant emit: the outer loop will deliver it in order
    this.dispatching = true;
    try {
      while (this.queue.length > 0) {
        const ev = this.queue.shift()!;
        // Snapshot who should see this event BEFORE calling anyone: late subscribers miss it.
        const targets: [Set<Handler<never>>, Handler<BaseEvent>][] = [];
        for (const key of [ev.type, '*']) {
          const set = this.subs.get(key);
          if (set) for (const h of set) targets.push([set, h as Handler<BaseEvent>]);
        }
        for (const [set, h] of targets) {
          if (!set.has(h as Handler<never>)) continue; // unsubscribed mid-dispatch
          try {
            h.handle(ev);
          } catch (err) {
            this.onError(err, ev);
          }
        }
      }
    } finally {
      this.dispatching = false;
    }
  }
}
` },
        hints: [
          'Keep a `queue` and a `dispatching` flag. `emit` always enqueues; only the outermost call drains the queue in a `while` loop. Reset the flag in `finally`.',
          'For each event, build the target list (exact type, then \'*\') BEFORE calling anyone. Remember which Set each handler came from and skip it if `!set.has(h)` by the time its turn comes.',
          'Wrap each `h.handle(ev)` in try/catch and pass errors to `onError`. For the types, use an overload for \'*\' and function-property syntax (or `in E`) on `Handler`.',
        ],
        explanation: `Three mechanisms, one per class of defect:

1. **Run-to-completion with a queue.** \`emit\` enqueues. If a dispatch is already running, it returns immediately, and the outer loop picks the event up after the current event has reached all of its handlers. This is the same rule the JS event loop applies to tasks, applied inside the bus. \`finally\` resets the flag, so one bad handler can never wedge the bus.
2. **Snapshot plus membership re-check.** The targets are fixed before the first handler runs, so late subscribers miss the in-flight event. Checking \`set.has(h)\` before each call honours unsubscriptions made mid-dispatch. A one-shot handler that calls \`off()\` first is therefore safe even if it re-emits.
3. **Error isolation.** Each call has its own try/catch that reports to \`onError\`. Otherwise an exception in the audit trail would silently prevent risk from seeing the event.

On the type side, the \`'*'\` overload requires \`Handler<BaseEvent>\`, and \`Handler<in E>\` with a function-typed property makes \`bus.on<TradeEvent>('*', new Vwap(log))\` in \`main.ts\` a **compile error**, which is the right outcome: the VWAP should subscribe to \`'trade'\`. Internally, \`Set<Handler<never>>\` is the honest element type for "a handler of some event type": every \`Handler<E>\` is assignable to it, and the one cast happens at the single place where the bus has routed the event by its \`type\` tag.`,
        timeLimitSec: 1200,
        focusFile: 'src/bus.ts',
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 3. Java: BigDecimal scale semantics + recursive computeIfAbsent in a pricing cache
  // ---------------------------------------------------------------------------
  {
    id: 'l5-c-java-bigdecimal-pricing-cache',
    title: '100.0 Is Not 100.00: The Cache That Prices Twice',
    level: 5,
    rating: 2560,
    lang: 'java',
    domain: 'pricing',
    companies: ['optiver', 'de-shaw', 'citadel'],
    tags: ['bigdecimal', 'equals-vs-compareto', 'hashmap', 'computeifabsent', 'concurrentmodificationexception', 'records', 'rounding'],
    summary: 'A theo cache keyed by a record of BigDecimals prices the same strike twice, the fee calculator throws on 3 lots, and every calendar spread dies with ConcurrentModificationException.',
    context:
      'The options market-making pricer memoises theoretical values in `PriceCache`, because each model call is a vol-surface lookup plus a PDE solve. After a feed-handler change started sending strikes as `"100.00"` instead of `"100.0"`, model CPU doubled. Fills of 3 lots crash the fee module, and the new calendar-spread quoting has not produced a single price.',
    persona: 'outdated-docs',
    files: [
      { path: 'src/pricing/Main.java', content: `package pricing;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

public class Main {
    public static void main(String[] args) {
        System.out.println(new BigDecimal(0.1).compareTo(new BigDecimal("0.1")) + " " + BigDecimal.valueOf(0.1));

        Pricer pricer = new Pricer();
        PriceCache cache = new PriceCache(pricer);
        Option c100a = new Option("ESZ6", new BigDecimal("100.0"));
        Option c100b = new Option("ESZ6", new BigDecimal("100.00"));
        cache.price(c100a);
        cache.price(c100b);
        System.out.println("calls=" + pricer.calls() + " size=" + cache.size()
                + " equal=" + c100a.equals(c100b));

        Map<BigDecimal, String> ladder = new TreeMap<>();
        ladder.put(new BigDecimal("100.0"), "a");
        ladder.put(new BigDecimal("100.00"), "b");
        System.out.println("ladder=" + ladder);

        BigDecimal px = Ticks.snap(new BigDecimal("101.237"), new BigDecimal("0.05"));
        System.out.println(px + " " + new BigDecimal("100.00").stripTrailingZeros()
                + " " + new BigDecimal("100.00").stripTrailingZeros().toPlainString());

        System.out.println(Fees.perContract(new BigDecimal("10.00"), 4));
        try {
            System.out.println(Fees.perContract(new BigDecimal("10.00"), 3));
        } catch (ArithmeticException e) {
            System.out.println("fee: " + e.getClass().getSimpleName());
        }

        Option spread = Option.calendar("ESZ6", new BigDecimal("105"), List.of("Z6", "H7"));
        try {
            System.out.println(cache.price(spread));
        } catch (RuntimeException e) {
            System.out.println("spread: " + e.getClass().getSimpleName() + " size=" + cache.size());
        }
    }
}
` },
      { path: 'src/pricing/Option.java', content: `package pricing;

import java.math.BigDecimal;
import java.util.List;

/** An option (or a calendar spread of options) identified by underlying and strike. */
public record Option(String underlying, BigDecimal strike, List<String> legs) {

    public Option(String underlying, BigDecimal strike) {
        this(underlying, strike, List.of());
    }

    public static Option calendar(String underlying, BigDecimal strike, List<String> expiries) {
        return new Option(underlying, strike, expiries);
    }

    public boolean isSpread() {
        return !legs.isEmpty();
    }

    public Option leg(String expiry) {
        return new Option(underlying + expiry, strike);
    }
}
` },
      { path: 'src/pricing/PriceCache.java', content: `package pricing;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.Map;

/**
 * Memoises theoretical values. Model calls are expensive, so each distinct
 * instrument must be priced at most once per market-data snapshot.
 */
public class PriceCache {
    private final Map<Option, BigDecimal> theo = new HashMap<>();
    private final Pricer pricer;

    public PriceCache(Pricer pricer) {
        this.pricer = pricer;
    }

    public BigDecimal price(Option o) {
        return theo.computeIfAbsent(o, this::compute);
    }

    private BigDecimal compute(Option o) {
        if (!o.isSpread()) {
            return pricer.theo(o);
        }
        // calendar spread = far leg - near leg, each priced (and cached) on its own
        BigDecimal near = price(o.leg(o.legs().get(0)));
        BigDecimal far = price(o.leg(o.legs().get(1)));
        return far.subtract(near);
    }

    public int size() {
        return theo.size();
    }
}
` },
      { path: 'src/pricing/Pricer.java', content: `package pricing;

import java.math.BigDecimal;

/** Stand-in for the expensive model call (a vol-surface lookup plus a PDE solve in production). */
public class Pricer {
    private int calls;

    public BigDecimal theo(Option o) {
        calls++;
        // toy model: intrinsic value against a fixed forward of 104.5, never negative
        BigDecimal fwd = new BigDecimal("104.50");
        return fwd.subtract(o.strike()).max(BigDecimal.ZERO);
    }

    public int calls() {
        return calls;
    }
}
` },
      { path: 'src/pricing/Ticks.java', content: `package pricing;

import java.math.BigDecimal;
import java.math.RoundingMode;

public final class Ticks {
    private Ticks() {}

    /** Snap a model price to the nearest valid tick (ties to even, like the exchange). */
    public static BigDecimal snap(BigDecimal price, BigDecimal tick) {
        return price.divide(tick, 0, RoundingMode.HALF_EVEN).multiply(tick);
    }
}
` },
      { path: 'src/pricing/Fees.java', content: `package pricing;

import java.math.BigDecimal;

public final class Fees {
    private Fees() {}

    /** Exchange fee per contract for a fill of {@code contracts} lots. */
    public static BigDecimal perContract(BigDecimal totalFee, int contracts) {
        return totalFee.divide(BigDecimal.valueOf(contracts));
    }
}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Seven lines of BigDecimal',
        prompt: 'What does `java pricing.Main` print (JDK 17+)? Every character counts, including how each BigDecimal renders.',
        entry: 'src/pricing/Main.java',
        answer:
          '1 0.1\ncalls=2 size=2 equal=false\nladder={100.0=b}\n101.25 1E+2 100\n2.50\nfee: ArithmeticException\nspread: ConcurrentModificationException size=4',
        options: [
          '1 0.1\ncalls=2 size=2 equal=false\nladder={100.0=b}\n101.25 1E+2 100\n2.50\nfee: ArithmeticException\nspread: ConcurrentModificationException size=4',
          '0 0.1\ncalls=1 size=1 equal=true\nladder={100.0=b}\n101.25 100 100\n2.5\n3.33\n-1.00',
          '1 0.1000000000000000055511151231257827021181583404541015625\ncalls=2 size=2 equal=false\nladder={100.0=a, 100.00=b}\n101.25 1E+2 100\n2.50\nfee: ArithmeticException\nspread: ConcurrentModificationException size=2',
          '1 0.1\ncalls=2 size=2 equal=false\nladder={100.00=b}\n101.2 1E+2 100\n2.5\nfee: ArithmeticException\nspread: StackOverflowError size=4',
        ],
        hints: [
          '`new BigDecimal(double)` is exact in binary; `BigDecimal.valueOf(double)` goes through `Double.toString`.',
          'A record\'s `equals` calls `equals` on each component, and `BigDecimal.equals` compares scale as well as value. `TreeMap` uses `compareTo` instead.',
          'Since JDK 9, `HashMap.computeIfAbsent` checks whether the map was modified while the mapping function ran.',
        ],
        explanation: `**Line 1.** \`new BigDecimal(0.1)\` is 0.1000000000000000055511…, slightly above 0.1, so \`compareTo\` returns 1. \`valueOf(0.1)\` uses \`Double.toString\` and gives exactly \`0.1\`.

**Line 2.** The record's generated \`equals\` and \`hashCode\` delegate to \`BigDecimal.equals\` and \`hashCode\`, which depend on the **scale**: 100.0 (unscaled 1000, scale 1) and 100.00 (unscaled 10000, scale 2) are different keys. The model runs twice, the cache has two entries, and \`equal=false\`.

**Line 3.** \`TreeMap\` orders keys with \`compareTo\`, which ignores scale, so the second \`put\` finds an "equal" key. It **keeps the original key object** (100.0) and replaces only the value: \`{100.0=b}\`.

**Line 4.** 101.237 / 0.05 = 2024.74, which rounds to 2025 at scale 0. Multiplying by 0.05 (scale 2) gives \`101.25\`. \`stripTrailingZeros()\` of 100.00 is unscaled 1 with scale -2, and \`toString()\` renders a negative scale in scientific notation: \`1E+2\`. \`toPlainString()\` gives \`100\`.

**Lines 5-6.** \`divide(BigDecimal)\` without a \`MathContext\` must produce the exact quotient. 10.00/4 = 2.5, shown at the preferred scale 2 - 0 = 2 as \`2.50\`. 10.00/3 has no terminating decimal expansion, so it throws \`ArithmeticException\`.

**Line 7.** \`computeIfAbsent(spread)\` records \`modCount\` and calls \`compute\`, which calls \`price(leg)\` twice. Those nested \`computeIfAbsent\` calls **insert** the two legs. On return, the outer call sees that \`modCount\` changed and throws \`ConcurrentModificationException\`. The spread is never cached, but the legs are: size 2 + 2 = 4.`,
        timeLimitSec: 780,
        focusFile: 'src/pricing/Main.java',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'Why is the model called twice?',
        prompt: 'After the feed started sending `"100.00"`, every strike is priced twice per snapshot. Click the line that defines the faulty cache-key semantics.',
        file: 'src/pricing/Option.java',
        lines: [7],
        options: [
          'The record derives `equals`/`hashCode` from `BigDecimal.equals`/`hashCode`, which include the scale, so the same strike with a different number of trailing zeros is a different cache key. Normalise in a compact constructor (e.g. `strike = strike.stripTrailingZeros()` or a fixed `setScale`)',
          'Records cannot be used as `HashMap` keys because their `hashCode` is identity-based',
          '`List<String> legs` makes the record mutable, so its hash code changes after insertion',
          'The secondary constructor should call `super()` first, otherwise `strike` is null',
        ],
        correct: 0,
        hints: [
          'What does a record generate for `equals`, and what does it call on each component?',
          '`new BigDecimal("100.0").equals(new BigDecimal("100.00"))` is false.',
        ],
        explanation:
          '`BigDecimal` deliberately makes `equals` (value **and** scale) inconsistent with `compareTo` (value only), and `hashCode` follows `equals`. Records derive their identity from component `equals`, so any record that holds a `BigDecimal` inherits the scale sensitivity. The robust fix is to canonicalise at the boundary, in a compact constructor: `strike = strike.stripTrailingZeros();` (or `setScale(4)` if strikes have a known maximum precision). Then every `Option` with the same numeric strike has the same key. Do not "fix" it by switching to `TreeMap` with a scale-ignoring comparator in one place only: equal-by-compareTo but not-by-equals keys behave differently in every other collection. `List.of(...)` is immutable, records do have value-based `hashCode`, and a record\'s non-canonical constructor delegates to the canonical one with `this(...)`.',
        timeLimitSec: 360,
        focusFile: 'src/pricing/Option.java',
      },
      {
        id: 's3',
        kind: 'trace',
        title: 'How the calendar spread dies',
        prompt: 'Order the steps of `cache.price(spread)` on JDK 9+.',
        items: [
          'price(spread) calls HashMap.computeIfAbsent, finds no mapping and remembers the current modCount',
          'The mapping function compute(spread) calls price(near leg)',
          'A nested computeIfAbsent prices ESZ6Z6 and inserts it, incrementing modCount',
          'price(far leg) prices ESZ6H7 and inserts it, incrementing modCount again',
          'compute returns far minus near to the outer computeIfAbsent',
          'The outer call sees modCount changed and throws ConcurrentModificationException without inserting the spread',
          'main catches the exception; the cache now holds the two legs but not the spread',
        ],
        hints: [
          'The mapping function runs *inside* the outer `computeIfAbsent`, before it inserts anything.',
          'The check happens after the mapping function returns, and the nested inserts are not rolled back.',
        ],
        explanation:
          'The `Map.computeIfAbsent` contract says the mapping function must not modify the map. Before JDK 9, `HashMap` did not check this, and a nested insert that triggered a resize could make the outer call write into a stale table, silently losing entries. JDK 9 added a cheap guard: it compares `modCount` before and after the function and throws `ConcurrentModificationException` if anything changed. Despite the name, there is only one thread here; "concurrent" means "while I was in the middle of an operation". The side effects of the nested calls survive, which is why `size=4`. The fix is to compute dependencies **outside** the compute call: `BigDecimal v = theo.get(o); if (v == null) { v = compute(o); theo.putIfAbsent(o, v); }`, which is safe because `compute` may freely call `price`.',
        timeLimitSec: 420,
        focusFile: 'src/pricing/PriceCache.java',
      },
      {
        id: 's4',
        kind: 'review-ai',
        title: '"Concurrent map, concurrent modification"',
        prompt: 'An assistant proposes a fix for the spread crash. Review it.',
        persona: 'outdated-docs',
        request: 'Calendar spreads throw ConcurrentModificationException in PriceCache. Fix please. (The quoting engine will call price() from several threads next quarter.)',
        aiReply: `Classic: \`HashMap\` isn't built for concurrent modification. Use the concurrent one, which also makes it thread-safe for next quarter:

\`\`\`java
private final Map<Option, BigDecimal> theo = new ConcurrentHashMap<>();

public BigDecimal price(Option o) {
    return theo.computeIfAbsent(o, this::compute);   // CHM allows modification during compute
}
\`\`\`

\`ConcurrentHashMap\` is designed to be modified while it is being used, so the nested \`price()\` calls are fine.`,
        options: [
          'Correct: `ConcurrentHashMap` supports modification during `computeIfAbsent` and fixes the crash',
          'Wrong: `ConcurrentHashMap.computeIfAbsent` also forbids modifying the map from the mapping function. Depending on which bins the keys hash to, the recursive call may happen to work, may throw `IllegalStateException("Recursive update")`, or (on JDK 8) may spin forever. Compute the legs outside the atomic compute, then `putIfAbsent`',
          'Wrong only because `ConcurrentHashMap` does not allow `BigDecimal` values',
          'Wrong only because `ConcurrentHashMap` iteration is weakly consistent, so `size()` may be stale',
        ],
        correct: 1,
        hints: [
          'Read the `ConcurrentHashMap.computeIfAbsent` Javadoc: what does it say about the mapping function?',
          'CHM locks the bin it is computing into. What happens if the nested key hashes into the same bin?',
        ],
        explanation:
          '"Concurrent" in `ConcurrentHashMap` means many threads can operate on the map at the same time. It does not mean a compute function may re-enter the map. During `computeIfAbsent`, CHM places a reservation node in the target bin and holds that bin\'s lock while the function runs. A nested compute that lands in the same bin either detects the reservation and throws `IllegalStateException: Recursive update` (JDK 9+) or, on JDK 8, loops forever (JDK-8062841). If it lands in a different bin it works, so the bug depends on hash codes and table size: it passes tests and fails in production. The Javadoc is explicit that the mapping function "must not attempt to update any other mappings of this map". The holding of bin locks also explains a second problem: a slow PDE solve inside `computeIfAbsent` blocks every other thread whose key shares that bin. The correct shape is to compute dependencies first and publish with `putIfAbsent` (accepting a rare duplicate model call), or to use a per-key future (`computeIfAbsent(k, x -> new CompletableFuture<>())`) and complete it outside the map.',
        timeLimitSec: 420,
        focusFile: 'src/pricing/PriceCache.java',
      },
      {
        id: 's5',
        kind: 'mcq',
        title: 'BigDecimal, the fine print',
        prompt: 'Select **all** true statements.',
        options: [
          '`new BigDecimal("2.50").hashCode() != new BigDecimal("2.5").hashCode()` is allowed (and true in practice), because `hashCode` must only be consistent with `equals`, which treats them as different',
          '`BigDecimal.ZERO.equals(new BigDecimal("0.00"))` is false, so a check like `pnl.equals(BigDecimal.ZERO)` can fail for a P&L that is exactly zero',
          '`stripTrailingZeros().toString()` is safe to put in a FIX price field, because it never produces an exponent',
          '`Fees.perContract` could be fixed with `totalFee.divide(BigDecimal.valueOf(contracts), 2, RoundingMode.HALF_EVEN)`, but then the per-contract fees no longer sum back to the total, so an allocation step is still needed',
          '`Ticks.snap` returns a value with scale 0, because `divide(…, 0, …)` sets the scale to 0',
        ],
        correct: [0, 1, 3],
        hints: [
          'What is the scale of a product? It is the sum of the operands\' scales.',
          '3 x 3.33 = 9.99.',
        ],
        explanation:
          '(1) True: the hash code is derived from the unscaled value and the scale, and differing hashes for unequal objects are fine. (2) True, and a classic production bug. Use `signum() == 0` or `compareTo(BigDecimal.ZERO) == 0` for numeric checks. (3) False: `new BigDecimal("100").stripTrailingZeros()` prints `1E+2`. Use `toPlainString()` on the wire. (4) True: 10.00/3 rounded to cents is 3.33, and 3 x 3.33 = 9.99, so a cent goes missing. Fee and allocation code needs largest-remainder style distribution, just like cash allocation. (5) False: the quotient has scale 0, but `multiply` produces scale 0 + 2 = 2, hence `101.25`.',
        timeLimitSec: 420,
      },
    ],
  },

  // ---------------------------------------------------------------------------
  // 4. C++: zero-copy FIX parser, string_view lifetimes, suppressed moves, SSO
  // ---------------------------------------------------------------------------
  {
    id: 'l5-c-cpp-fix-parser-string-view',
    title: 'Zero-Copy Until It Copies: string_view in a FIX Parser',
    level: 5,
    rating: 2850,
    lang: 'cpp',
    domain: 'parser',
    companies: ['hrt', 'jane-street', 'citadel'],
    tags: ['string-view', 'dangling-reference', 'move-semantics', 'rule-of-five', 'sso', 'vector-reallocation', 'move-if-noexcept'],
    summary: 'A "zero-copy" FIX message deep-copies its buffer on every move, its copies point into someone else\'s bytes, and the duplicate-order check reads freed memory.',
    context:
      'The order-entry gateway parses FIX into `FixMessage` objects whose fields are `std::string_view`s into the message buffer: no per-field allocation. A latency review found that the hot path **copies** every buffer although the code only uses `std::move`. In production, the session layer occasionally rejects a fresh order as a "duplicate resend", and an ASan build of the outbound queue reports `heap-use-after-free` and `stack-use-after-scope` reads from `Field::value`.',
    persona: 'confident-intern',
    files: [
      { path: 'src/main.cpp', content: `#include <cstdio>
#include <string>
#include <utility>
#include <vector>

#include "fix_message.hpp"

static void stats(const char* label) {
  std::printf("%-8s copies=%d moves=%d destroyed=%d\\n", label, g_stats.copies, g_stats.moves,
              FixMessage::destroyed);
}

int main() {
  const std::string order =
      "8=FIX.4.4|35=D|49=CLIENT12|56=VENUE|11=ORD-000123|55=ESZ6|54=1|38=100|44=6012.25|10=128|";
  const std::string heartbeat = "35=0|10=9|";

  FixMessage a(order);
  FixMessage hb(heartbeat);
  std::printf("parsed: %zu %zu fields\\n", a.fieldCount(), hb.fieldCount());
  stats("parse");

  FixMessage b = std::move(a);
  std::printf("b self=%d tag55=%.*s\\n", b.selfContained(), (int)b.get(55).size(), b.get(55).data());
  stats("move");

  std::vector<FixMessage> outq;
  outq.reserve(2);
  outq.push_back(std::move(b));
  outq.push_back(std::move(hb));
  stats("2 push");
  outq.push_back(FixMessage(heartbeat));
  stats("3rd push");
  std::printf("self: %d %d\\n", outq[0].selfContained(), outq[1].selfContained());
}
` },
      { path: 'src/payload.hpp', content: `#pragma once
#include <string>

// Instrumentation for the latency review: counts deep copies vs cheap moves
// of message buffers on the hot path.
struct BufferStats {
  int copies = 0;
  int moves = 0;
};
inline BufferStats g_stats;

// Owns the raw bytes of one FIX message ('|' stands in for SOH).
struct Payload {
  std::string bytes;

  explicit Payload(std::string b) : bytes(std::move(b)) {}
  Payload(const Payload& o) : bytes(o.bytes) { ++g_stats.copies; }
  Payload(Payload&& o) noexcept : bytes(std::move(o.bytes)) { ++g_stats.moves; }
  Payload& operator=(const Payload& o) { bytes = o.bytes; ++g_stats.copies; return *this; }
  Payload& operator=(Payload&& o) noexcept { bytes = std::move(o.bytes); ++g_stats.moves; return *this; }
};
` },
      { path: 'src/fix_message.hpp', content: `#pragma once
#include <functional>
#include <string>
#include <string_view>
#include <vector>

#include "payload.hpp"

// Zero-copy view of one tag=value pair inside the payload.
struct Field {
  int tag;
  std::string_view value;
};

// A parsed FIX message. Parsing never allocates per field: each Field's value
// is a string_view into raw_.
class FixMessage {
 public:
  explicit FixMessage(std::string raw);
  ~FixMessage() { ++destroyed; }

  std::string_view get(int tag) const;
  std::size_t fieldCount() const { return fields_.size(); }

  // True if every field view points into THIS message's own buffer.
  bool selfContained() const {
    const char* lo = raw_.bytes.data();
    const char* hi = lo + raw_.bytes.size();
    for (const Field& f : fields_) {
      if (std::less<const char*>{}(f.value.data(), lo) || std::less<const char*>{}(hi, f.value.data()))
        return false;
    }
    return true;
  }

  static inline int destroyed = 0;

 private:
  Payload raw_;
  std::vector<Field> fields_;
};
` },
      { path: 'src/fix_message.cpp', content: `#include "fix_message.hpp"

#include <charconv>

FixMessage::FixMessage(std::string raw) : raw_(std::move(raw)) {
  std::string_view s = raw_.bytes;
  while (!s.empty()) {
    auto eq = s.find('=');
    auto soh = s.find('|', eq);
    int tag = 0;
    std::from_chars(s.data(), s.data() + eq, tag);
    fields_.push_back({tag, s.substr(eq + 1, soh - eq - 1)});
    s.remove_prefix(soh + 1);
  }
}

std::string_view FixMessage::get(int tag) const {
  for (const Field& f : fields_)
    if (f.tag == tag) return f.value;
  return {};
}
` },
      { path: 'src/session.hpp', content: `#pragma once
#include <string>
#include <string_view>

#include "fix_message.hpp"

// Inbound order session: remembers the last client order id for duplicate detection.
class Session {
 public:
  void onMessage(std::string raw);
  std::string_view lastClOrdId() const { return lastClOrdId_; }
  int orders() const { return orders_; }

 private:
  std::string_view lastClOrdId_;
  int orders_ = 0;
};
` },
      { path: 'src/session.cpp', content: `#include "session.hpp"

void Session::onMessage(std::string raw) {
  FixMessage msg(std::move(raw));
  if (msg.get(35) == "D") {            // NewOrderSingle
    if (msg.get(11) == lastClOrdId_) return;  // duplicate resend
    lastClOrdId_ = msg.get(11);
    ++orders_;
  }
}
` },
    ],
    stages: [
      {
        id: 's1',
        kind: 'predict',
        title: 'Count the copies',
        prompt: 'Built with `clang++ -std=c++20 -O0 src/*.cpp` (libc++), what does `main` print? Every value printed is well defined. Look closely at the special member functions `FixMessage` actually has.',
        entry: 'src/main.cpp',
        answer:
          'parsed: 10 2 fields\nparse    copies=0 moves=0 destroyed=0\nb self=0 tag55=ESZ6\nmove     copies=1 moves=0 destroyed=0\n2 push   copies=3 moves=0 destroyed=0\n3rd push copies=6 moves=0 destroyed=3\nself: 0 0',
        options: [
          'parsed: 10 2 fields\nparse    copies=0 moves=0 destroyed=0\nb self=0 tag55=ESZ6\nmove     copies=1 moves=0 destroyed=0\n2 push   copies=3 moves=0 destroyed=0\n3rd push copies=6 moves=0 destroyed=3\nself: 0 0',
          'parsed: 10 2 fields\nparse    copies=0 moves=0 destroyed=0\nb self=1 tag55=ESZ6\nmove     copies=0 moves=1 destroyed=0\n2 push   copies=0 moves=3 destroyed=0\n3rd push copies=0 moves=6 destroyed=3\nself: 1 1',
          'parsed: 10 2 fields\nparse    copies=0 moves=1 destroyed=0\nb self=0 tag55=ESZ6\nmove     copies=1 moves=1 destroyed=0\n2 push   copies=3 moves=1 destroyed=0\n3rd push copies=4 moves=3 destroyed=3\nself: 0 0',
          'parsed: 10 2 fields\nparse    copies=0 moves=0 destroyed=0\nb self=0 tag55=ESZ6\nmove     copies=1 moves=0 destroyed=0\n2 push   copies=3 moves=0 destroyed=0\n3rd push copies=5 moves=0 destroyed=2\nself: 1 1',
        ],
        hints: [
          '`FixMessage` declares a destructor. Which special member functions does that stop the compiler from declaring implicitly?',
          'With no move constructor, an rvalue `FixMessage` binds to `const FixMessage&`. The implicit copy constructor copies `raw_` (counted) and copies `fields_` verbatim, views included.',
          'The third `push_back` exceeds the reserved capacity: the new element is constructed first, the two old elements are relocated (copy or move?), the old ones are destroyed, and finally the temporary is destroyed.',
        ],
        explanation: `**Parsing** moves a \`std::string\` into \`Payload(std::string)\`. That is a constructor taking a string, not \`Payload\`'s copy or move constructor, so nothing is counted.

**The user-declared destructor** \`~FixMessage() { ++destroyed; }\` is the trap. Under the rule of five, declaring a destructor means the compiler does **not** implicitly declare a move constructor or move assignment. The (deprecated but still generated) implicit copy constructor remains, so \`FixMessage b = std::move(a);\` binds the rvalue to \`const FixMessage&\` and **copies**: copies=1, moves=0. The copied \`fields_\` still holds views into **\`a\`'s** buffer, so \`b.selfContained()\` is 0. \`tag55=ESZ6\` prints correctly only because \`a\` is still alive.

**Two push_backs** within the reserved capacity: two more copies (3). **The third push_back** first builds the temporary \`FixMessage(heartbeat)\`, then reallocates. libc++ constructs the new element from the temporary (copy 4), then relocates the two existing elements. \`std::move_if_noexcept\` would copy here even if a throwing move existed, and since there is no move at all it copies anyway (copies 5 and 6). It destroys the two old elements (2), and the temporary dies at the end of the full expression (3).

**self: 0 0.** \`outq[0]\` is a copy of a copy of a copy of \`a\`, and its views still point into \`a\`. \`outq[1]\` points into \`hb\`. \`outq[2]\` points into the destroyed temporary, so reading its fields is undefined behaviour, which is exactly what ASan reports.`,
        timeLimitSec: 900,
        focusFile: 'src/fix_message.hpp',
      },
      {
        id: 's2',
        kind: 'find-bug',
        title: 'The phantom duplicate',
        prompt: 'The session layer sometimes rejects a brand-new order as a duplicate resend, and `lastClOrdId()` occasionally returns garbage. Click the line that creates the dangling reference.',
        file: 'src/session.cpp',
        lines: [7],
        options: [
          '`lastClOrdId_` stores a `string_view` into `msg`\'s buffer, but `msg` is a local that is destroyed when `onMessage` returns, so the next comparison reads freed (or reused) memory: undefined behaviour',
          '`std::move(raw)` leaves `raw` empty, so `msg` parses an empty string',
          'Comparing `string_view`s with `==` compares pointers, not characters',
          '`++orders_` is not atomic, so two sessions can lose increments',
        ],
        correct: 0,
        hints: [
          'Who owns the characters that `lastClOrdId_` points to, and when is that owner destroyed?',
          'A `string_view` member is a borrowed reference that outlives the function call.',
        ],
        explanation:
          '`std::string_view` is a non-owning pointer plus a length. `msg` (and its `Payload`) die at the closing brace of `onMessage`, so `lastClOrdId_` dangles immediately. On the next message, `msg.get(11) == lastClOrdId_` compares against whatever now occupies that memory. Often that is the *new* message\'s bytes, because the allocator hands back the same block, which is why a fresh order can look like a resend of itself. Short ids in a small-string buffer on the stack are even more likely to be overwritten. The fix is to own the data: `std::string lastClOrdId_;` and `lastClOrdId_.assign(msg.get(11));`. The rule of thumb is that `string_view` belongs in parameters and short-lived locals, almost never in members, unless the owner\'s lifetime is structurally guaranteed. `string_view::operator==` compares characters, and `std::move` into the parameter is what moves the string into `msg`, which then parses it correctly.',
        timeLimitSec: 360,
        focusFile: 'src/session.cpp',
      },
      {
        id: 's3',
        kind: 'review-ai',
        title: '"Just default the move"',
        prompt: 'An assistant proposes a fix for the copies found in the latency review. Review it.',
        persona: 'confident-intern',
        request: 'FixMessage copies its buffer every time we std::move it into the outbound queue. Make moves cheap.',
        aiReply: `The destructor suppresses the implicit move. Bring the moves back:

\`\`\`cpp
class FixMessage {
 public:
  explicit FixMessage(std::string raw);
  ~FixMessage() { ++destroyed; }
  FixMessage(FixMessage&&) noexcept = default;
  FixMessage& operator=(FixMessage&&) noexcept = default;
  ...
\`\`\`

Now \`std::move\` steals the string's heap buffer, the views move along with it, and \`main\` reports \`copies=0\` everywhere. Zero-copy restored!`,
        options: [
          'Correct: the defaulted move steals the heap buffer, so all views stay valid and every copy disappears',
          'Wrong: the copies do disappear, but the views are still raw pointers into the source object. For a long message the moved `std::string` happens to keep the same heap buffer, but a short message (the 10-byte heartbeat) lives in the small-string buffer *inside* the source object and is copied byte by byte, so its views still point into the moved-from object and dangle once it dies. Declaring the moves also deletes the implicit copy constructor. Store offsets instead of views',
          'Wrong only because `= default` move constructors cannot be `noexcept`',
          'Wrong only because declaring move operations requires also declaring a copy assignment operator, otherwise the class does not compile',
        ],
        correct: 1,
        hints: [
          'Where does `std::string` keep 10 characters? Where does it keep 90?',
          'With the patch applied, `outq[0].selfContained()` is 1 and `outq[1].selfContained()` is 0. Why the difference?',
        ],
        explanation:
          'With the patch, `main` prints `copies=0` and `b self=1`, so the change looks perfect, but the last line becomes `self: 1 0`. Moving a `std::string` whose data is on the heap transfers the pointer, so views into it keep pointing at valid bytes that are now owned by the destination. That is an implementation detail, not a guarantee. A short string uses the small-string optimisation: its bytes live inside the `std::string` object, a move copies them into the destination object, and the old views point into the moved-from object. Heartbeats, test requests and short cancels all take this path, so the bug appears only on small messages, typically far from where anyone is looking. On top of that, a user-declared move constructor makes the implicit copy constructor **deleted**, so any code that copied messages stops compiling (better than silently dangling, but a breaking change). The robust design is to make `Field` store `uint32_t offset, length` and build the `string_view` on demand from the message\'s own buffer. Then the rule of zero applies: defaulted copy and move are both correct, and you can drop the user-declared destructor (or keep it and explicitly default all five).',
        timeLimitSec: 480,
        focusFile: 'src/fix_message.hpp',
      },
      {
        id: 's4',
        kind: 'trace',
        title: 'Inside the reallocating push_back',
        prompt: 'Order what happens in `outq.push_back(FixMessage(heartbeat));` (capacity 2, size 2) with the original code and libc++.',
        items: [
          'The temporary FixMessage(heartbeat) is constructed and parsed; its views point into its own small-string buffer',
          'push_back(T&&) finds size == capacity and allocates new storage (capacity 4)',
          'The new element is copy-constructed from the temporary into slot 2 of the new storage',
          'The two existing elements are copy-constructed into the new storage (no move constructor exists)',
          'The two old elements are destroyed and the old storage is freed',
          'push_back returns; at the end of the full-expression the temporary is destroyed, leaving outq[2]\'s views dangling',
        ],
        hints: [
          'Both libc++ and libstdc++ construct the new element before relocating the old ones, so that `v.push_back(v[0])` works.',
          'Temporaries live until the end of the full-expression that created them.',
        ],
        explanation:
          'Building the new element first is required for correctness: the argument may refer to an element of the vector itself (`v.push_back(v.back())`), so it must be read before the old storage is touched. Relocation uses `std::move_if_noexcept`: it moves only when the move constructor is `noexcept` (or the type is move-only), because a throwing move halfway through could not be undone and would break the strong exception guarantee. Here no move constructor exists at all, so everything is a deep copy, three per reallocating push. Finally, the temporary is destroyed after the call. Its copy in `outq[2]` copied the *views*, which point into the temporary\'s inline SSO buffer, so they dangle immediately. ASan reports `stack-use-after-scope` (the bytes were in a stack temporary), while the long-message copies report `heap-use-after-free` once the original owner goes away.',
        timeLimitSec: 420,
        focusFile: 'src/main.cpp',
      },
      {
        id: 's5',
        kind: 'mcq',
        title: 'Special members and lifetimes',
        prompt: 'Select **all** true statements (C++20).',
        options: [
          'A user-declared destructor prevents the implicit declaration of the move constructor and move assignment operator; rvalues then bind to the copy constructor',
          'A user-declared move constructor causes the implicitly-declared copy constructor to be defined as deleted',
          '`std::vector` relocates elements with `std::move_if_noexcept`, so a type whose move constructor may throw is copied during reallocation whenever it is copyable',
          'The C++ standard guarantees that moving a `std::string` preserves `data()`, so `string_view`s into it remain valid after the move',
          'Binding a temporary `std::string` to a `std::string_view` extends the temporary\'s lifetime to that of the view',
          'If `Field` stored `(offset, length)` into the owning buffer instead of a `string_view`, the implicitly-defaulted copy and move operations of `FixMessage` would be correct',
        ],
        correct: [0, 1, 2, 5],
        hints: [
          'Lifetime extension applies to references bound directly to a temporary. Is `string_view` a reference?',
          'SSO is permitted, and every major standard library uses it.',
        ],
        explanation:
          '(1) True: declaring a destructor, copy constructor or copy assignment suppresses the implicit moves, which silently become copies. That is why "I added a logging destructor" can be a performance regression. (2) True: declaring either move operation deletes the implicit copy constructor and copy assignment. (3) True: this preserves the strong exception guarantee, and it is why move constructors should be `noexcept`. (4) False: there is no such guarantee, and with SSO short strings definitely move their bytes. (5) False: `string_view` is a class type constructed from the string through a conversion function. Lifetime extension only applies when a *reference* binds directly to the temporary, so `std::string_view v = std::string("x");` dangles at the semicolon. (6) True: offsets are relative to whatever buffer the object owns, so member-wise copy and move are automatically correct. This is the standard design for zero-copy parsers whose messages must be movable.',
        timeLimitSec: 420,
      },
    ],
  },
];

export default problems;
