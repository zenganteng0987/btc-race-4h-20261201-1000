[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/zenganteng0987/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/zenganteng0987/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

# btc-race-4h-20261201-1000

A trading bot for the make.fun "BTC scalp race on 1-minute bars" bounty. It trades
Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, starting from 1,000 USDC
of paper money, long only.

## Strategy

Dip accumulator — one engine, many small lots:

- **Buy the pullback.** Whenever the close sits at least 5 bps below EMA(20), buy
  a $100 lot. Up to 10 lots at a time, so the bot keeps buying into a deeper dip
  and stays near-fully invested instead of firing one big order at a single print.
- **Sell each lot on its own terms.** A lot exits at +65 bps take-profit or at a
  -80 bps stop, measured against its own cost. Lots that hit neither stay long
  and ride the drift; the stop caps what a falling stretch can take from any
  one lot.
- **Sell due lots together.** All lots due on the same bar sell in one order, so
  no lot can strand below the $100 minimum notional on its own.

Why this shape: the dev window drifts up slowly (+290 bps over 24 h) with tiny
1-minute noise (mean |move| ~5 bps), and a $100 round trip costs ~15 bps in fees,
slippage and impact. A trade only pays when it catches a real pullback and holds
it to a wide target — a 1 bp dip against a fast EMA with a 12 bp target (the
previous edition's oscillator) loses money on this window, and a single
full-size dip buy trades too rarely for the 20-trade guardrail.

## Local dev grade

Dev window (24h, 1,440 bars, official `grade-local --driver process`):
**net PnL +$10.8052, 198 trades, fees $11.69, max drawdown 2.65%, 0 rejected
orders**. Trades per 4-hour block: 30 / 64 / 27 / 22 / 25 / 30 — every block
above the 20-trade guardrail. Passes the dev gate (net PnL > $0) with margin
and meets the race guardrails (≥ 20 trades, drawdown ≤ 25%) in every block of
the dev window.

## Run

`node main.ts` (Node 22+, type stripping, standard library only). The bot speaks
`agent-fun/bars-replay/v1` on stdin/stdout (via `vendor/makefun-bars.ts`, the kit's
SDK shim, unchanged). No network, no wall clock, no randomness: two runs on the
same data produce the same replies.
