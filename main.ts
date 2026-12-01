// BTC scalp race bot (1-minute bars, cbBTC/USDC) for btc-race-4h-20261201-1000.
//
// Strategy: dip accumulator. The dev window drifts up slowly (+290 bps over
// 24 h) with tiny 1-minute noise (mean |move| ~5 bps), so a round trip only
// pays when it catches a real pullback and holds it to a wide target: each
// $100 buy costs ~15 bps in fees, slippage and impact, so the target must
// clear that by a margin.
//
//   * Buy a $100 lot whenever the close sits at least 5 bps below EMA(20):
//     a genuine pullback, not 1 bp of noise. Up to 10 lots at a time, so the
//     bot keeps buying into a deeper dip and stays near-fully invested.
//   * Each lot sells on its own terms: +65 bps take-profit, or -80 bps stop.
//     Lots that hit neither stay long and ride the drift; the stop caps what
//     a falling stretch can take from any one lot.
//   * All lots due on the same bar sell in one order, so no lot can strand
//     below the $100 minimum notional on its own.
//
// All decisions use only the bars the harness sent (closes and their EMA)
// and the fills the harness reported. No clock, no network, no randomness,
// no environment: two runs on the same data produce the same replies.
//
// Lot accounting: every buy creates a lot (quantity and cost from its fill).
// Sells remove quantity FIFO across lots, shrinking a lot's cost in
// proportion, so the exit rules always read each lot's own cost.

import { runBars, type BarsState, type Batch, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// --- Dip accumulator parameters ---
const EMA_SPAN = 20;                  // EMA span (bars) for the pullback reference
const BUY_OFF_BPS = 5;                // buy when close is this far below EMA(20)
const TP_BPS = 65;                    // take profit per lot, over its own cost
const SL_BPS = 80;                    // stop loss per lot, under its own cost
const LOT_SIZE = 100_000_000n;        // quote units ($100) per lot
const MAX_LOTS = 10;                  // most lots held at once

const MIN_NOTIONAL = 100_000_000n;    // quote units ($100), from hello.fees
const MAX_SLIPPAGE_BPS = 100;         // 1% past the close the order was decided on

/** One buy, tracked from its fill: quantity and cost (spend, fees included). */
interface Lot {
  id: string;
  qty: bigint;
  cost: bigint;
}

let ema: number | null = null;        // EMA(EMA_SPAN) of closes, current bar included
const lots: Lot[] = [];               // lots, oldest first
let nextOrder = 1;                    // counter for unique client ids
const pendingBuy = new Map<string, bigint>(); // client id -> notional of a buy awaiting its fill

function applyFills(batch: Batch): void {
  for (const fill of batch.fills) {
    const cid = fill.client_id;
    if (fill.status !== 'filled') {
      pendingBuy.delete(cid);
      continue;
    }
    const qty = BigInt(fill.qty);
    if (fill.side === 'buy') {
      const notional = pendingBuy.get(cid) ?? BigInt(fill.notional_quote_units);
      pendingBuy.delete(cid);
      lots.push({ id: cid, qty, cost: notional });
    } else {
      // A sell removes quantity FIFO across lots, shrinking a lot's cost
      // in proportion when only part of it is sold.
      let remaining = qty;
      while (remaining > 0n && lots.length > 0) {
        const lot = lots[0]!;
        if (lot.qty <= remaining) {
          remaining -= lot.qty;
          lots.shift();
        } else {
          const before = lot.qty;
          lot.qty -= remaining;
          lot.cost = (lot.cost * lot.qty) / before;
          remaining = 0n;
        }
      }
    }
  }
}

function lotExitDue(state: BarsState, lot: Lot): boolean {
  const value = state.value(SYMBOL, lot.qty);
  if (value * 10000n >= lot.cost * BigInt(10000 + TP_BPS)) return true;
  if (value * 10000n <= lot.cost * BigInt(10000 - SL_BPS)) return true;
  return false;
}

function buyOrder(notional: bigint): BuyInput {
  const n = nextOrder++;
  const cid = `b${n}`;
  pendingBuy.set(cid, notional);
  return { side: 'buy', symbol: SYMBOL, client_id: cid, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

function sellOrder(qty: bigint): SellInput {
  const n = nextOrder++;
  return { side: 'sell', symbol: SYMBOL, client_id: `s${n}`, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state, batch) {
    applyFills(batch);
    const bars = batch.bars.filter((b) => b.symbol === SYMBOL);
    if (bars.length === 0) return [];
    const closeRaw = bars[0]!.c;
    const close = Number(closeRaw);
    // EMA includes this close, seeded on the first bar.
    if (ema === null) {
      ema = close;
    } else {
      ema += (2 / (EMA_SPAN + 1)) * (close - ema);
    }

    const orders: OrderInput[] = [];
    // 1) sell every lot whose exit is due, in one order. A sell under $100
    // at the latest close is refused unless it empties the whole position,
    // so a partial sell needs the due lots' combined value to clear $100.
    const due = lots.filter((lot) => lotExitDue(state, lot));
    if (due.length > 0) {
      const totalQty = due.reduce((a, lot) => a + lot.qty, 0n);
      if (state.value(SYMBOL, totalQty) >= MIN_NOTIONAL || due.length === lots.length) {
        orders.push(sellOrder(totalQty));
      }
    }
    // 2) buy a $100 lot on a pullback below EMA, while room and cash allow.
    // The sell above does not fund this buy: only cash on hand counts.
    if (lots.length < MAX_LOTS && state.cash >= LOT_SIZE) {
      if (((ema - close) * 10000) / ema >= BUY_OFF_BPS) {
        orders.push(buyOrder(LOT_SIZE));
      }
    }
    return orders;
  },
});
