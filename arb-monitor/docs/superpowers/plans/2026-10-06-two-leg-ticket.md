# Two-leg ticket (plan 5)

> Compact plan: decisions and test list. The code is written test-first and committed with this note.

Spec: `docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md` (section "Two-leg ticket"). Builds on plans 1 to 4.
Does not enable any exchange, connect a key, deploy, or place a real order.

## Decisions (and where this differs from the spec, on purpose)

1. **Legs are market orders in this version.** The spec said limit orders that cancel if not filled at once (IOC). MEXC's BTCUSDT does not
   offer an IOC order type (its public `orderTypes` are LIMIT, MARKET, LIMIT_MAKER), and the other three each spell IOC differently, so a
   uniform IOC leg is a separate piece of work. A market order also never rests on the book. The price protection is therefore the pre-trade
   edge check, the per-order cap on each leg, and the per-day cap on both together. The UI says plainly that the fill price can differ from
   the quote.
2. **Two phases under the one placement lock.** `prepare` both legs first (parse, enabled, connected, guardrails; the second leg's
   guardrail check includes the first leg's notional via `pendingUsd`, so both count toward the daily cap), then check balances and the
   expected edge, and only then send. Any refusal in phase one sends nothing. Each leg is sent through the same persist and audit path as a
   single order; the legs are tied together by one `order.pair` audit entry that lists both order ids (no schema change).
3. **Balances are checked before anything is sent, and fail closed.** USDT on the buy exchange covers the buy notional; base asset on the
   sell exchange covers the size. An exchange that cannot report a balance blocks the pair (`pair_balance_unknown`).
4. **Expected edge** from the live reference quotes: buy at the buy exchange's ask, sell at the sell exchange's bid, minus the taker fee on
   both. A negative result is refused (`pair_negative_edge`) unless the request carries `acceptNegativeEdge: true`.
5. **What happens when one leg does not fill is the owner's choice per ticket** (`ifOneLegFails`): `show` (default) records the exposure and
   offers the closing order, `auto_close` sends the reverse market order itself (through the same guarded path, so it can be refused too),
   `sequential` sends the leg the owner names first and the second only after it fills.
6. **Outcome and exposure** are derived from the legs by one pure function. `filled_both`: both legs filled the same size. `none`: neither
   filled. `exposed`: anything else, with the closing order described (sell the excess on the buy exchange, or buy back the shortfall on the
   sell exchange). If a leg's result is unconfirmed or still open, the exposure is marked **uncertain** and no closing order is offered:
   the owner must check the exchange first.
7. **Closing is never silent.** The API only ever sends a closing order itself under `auto_close`. Under `show` the UI hands the described
   order to the normal single-order ticket, so it goes through the usual review dialog.

## Tasks

1. Shared types (`pair-types.ts`), pure logic (`pair.ts`: request parsing, expected edge, outcome and exposure) with tests.
2. `GuardInput.pendingUsd`, `GuardrailService.referencePriceFor`.
3. `ExecutionService`: split into prepare and send (single-order behaviour unchanged, all existing tests stay green), then `placePair`.
4. `POST /api/execution/pair`.
5. UI: pair ticket, review, result, and the hand-off of a closing order to the single ticket.
