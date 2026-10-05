# Lead-Lag: Simple view and Pro view

Date: 2026-10-06. Status: approved by the owner in conversation. Bead: `arbitary-a4f` follow-up.

## Problem

The `/lead-lag` page is correct but written for an analyst. The owner, who will demo it to a client,
could not understand three things: the words (bps, lag, leader, confidence, resolution, break-even),
what the result means for making money, and the Follow Lab (a block of simulation settings and tiles).
The layout itself was not the complaint.

## Goal

A client who has never heard of basis points can open the page and, in under a minute, answer:
who sees price moves first, can that be copied, would copying it make money (in dollars), and what
would have to change for it to make money. The full analysis stays available for questions.

## Non-goals

- No backend change. Every figure is derived in the browser from `GET /api/analytics/{overview,series,follow}`.
- No login, no trading on OKX, KuCoin or MEXC, no auto-trading (separate projects B and C).
- No new claims. The Simple view must say nothing the Pro view would not support.

## Behaviour

- `/lead-lag` shows a **Simple | Pro** switch under the page header. **Simple is the default.**
  `?view=pro` opens Pro directly; `?view=simple` opens Simple. Switching updates the query string
  without a reload.
- **Pro** is today's page, unchanged, moved into its own component.
- Both views are fed by the same page-level hooks (`useLeadLagOverview`, `useFollowStudy`) and the
  same follow parameters, so switching never refetches and server load does not change.
- The follow pair is the measured leader and its slowest follower (existing auto-selection), until
  the user picks another in Pro. Simple names the pair it is evaluating.

### Simple view, top to bottom

1. **Who sees price moves first.** One sentence ("Binance and OKX show price moves first.
   KuCoin shows the same move about 40 ms later. A blink takes about 300 ms.") plus the existing
   head-start ladder under the plain title "Head start over the first mover". A confidence word:
   "How sure: High / Moderate / Low" (the same words as `confidenceLabel`), and when there is no signal, no leader is named.
2. **One live chart.** The existing 20 s scope of all four exchanges, with a plain caption.
3. **Would copying it make money?** A trade-size choice ($1,000, $10,000, $100,000; default $10,000)
   and a fee choice (Standard, Discounted 3 bps, Zero fee; the existing presets). Three tiles for one
   round trip at that size: *Gain before fees*, *Fees paid*, *Result*. The result is marked as a gain
   or a loss in words as well as colour. The assumed fee is always printed beside the tiles.
4. **What would change that.** One sentence giving the fee that breaks even, in dollars for the chosen
   size, and how far the assumed fee is from it.
5. **Footer.** "Replay on recorded data, not a promise. Orders can only be placed on Binance."

## Plain-language rules (`lib/plain-language.ts`, pure, specced)

- Money: `usd = bps * notional / 10_000` (1 bp is $1 per $10,000). Formatted with `fmtMoney` /
  `fmtSignedMoney` from `lib/format.ts`, never an abbreviating formatter.
- A round trip pays the fee twice: `fees = 2 * feeBpsPerSide * notional / 10_000`.
- Wording map: leader becomes "moves first", follower becomes "slower exchange", lag becomes
  "head start", gross edge becomes "gain before fees", break-even fee becomes "fee needed to profit",
  resolution becomes "timing detail". The technical terms remain in the Pro view and in hover text.
- The sentences never promise. Negative net says "you would have lost". Gross at or below zero says
  "no gain even before fees". Fewer than 10 simulated trades, or confidence `none`, says
  "not enough data yet, keep this open a few minutes" and shows no dollar tiles.
- A zero-fee choice carries the caveat that queue position and slippage are not modelled.
- Source files contain no emoji, arrows or pictographs (`lib/no-emoji.spec.ts` enforces it).

## Components

| Unit | Purpose | Depends on |
|---|---|---|
| `lib/plain-language.ts` | Dollar maths and the four answers as structured text | shared-types only |
| `components/leadlag/SimpleView.tsx` | The five Simple blocks | plain-language, `VerdictPanel`-style ladder, `PriceChartPanel` |
| `components/leadlag/ProView.tsx` | Today's page body, moved verbatim | existing components |
| `app/lead-lag/page.tsx` | Owns state and hooks, renders the switch and the chosen view | both views |

## States

Loading: skeletons (as today). Error: the existing `InlineAlert` with `describeError`. Collecting
data (history shorter than the window, or fewer than 10 trades): the explanatory sentence above in
place of the tiles. A refetch keeps the previous frame at reduced opacity, as elsewhere on the page.

## Testing

- Jest specs for `plain-language.ts` (relative imports only): dollar conversion, fee doubling,
  gain, loss, no-gain, insufficient-data and no-signal sentences, break-even in dollars.
- UI typecheck, `next build`, full jest run.
- Visual check on live data at 1440 px and 390 px: no overflow, switch works, `?view=` honoured.

## Commits

One commit for this spec, one for `plain-language.ts` with its spec, one for the Simple view and
the page split, one for the docs update. No push or deploy without the owner's word.
