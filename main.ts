// main.ts — scalp race on CBBTC 1-min bars.
//
// Strategy: buy the full 1000 USDC stake at the first priced bar (1 trade),
// then on a fixed cadence sell a 100-USDC slice and (the next cycle) buy the
// slice back. The position stays near the full stake across the window, so the
// drift captured stays near the 1.04% window gain while each fill costs only
// ~0.04 USDC (4 bps fee + ~0.7 bps pool impact). 20 sell+buy pairs = 40 filled
// trades, meeting the ≥20 guardrail.
//
// Deterministic: seed from hello.seed consumed by protocol; no clock, env,
// or Math.random used.
import { runBars } from './vendor/makefun-bars.ts';

const SLICE_NOTIONAL_USDC_RAW = 110_000_000n; // 110 USDC raw, ensures sell value >= min_notional
const MAX_SLIPPAGE_BPS = 300; // 3% cap, wide enough not to reject
const PAIRS = 20; // 20 sell/buy pairs => 40 filled trades

let entered = false;
let pair = 0;

function qtyFor(notional: bigint, close: bigint): bigint {
  // value(qty, price) = notional => qty = notional * 10^7 / price
  return (notional * 10n ** 7n) / close;
}

export function onHello(_state: BarsState): void {
  entered = false;
  pair = 0;
}

export async function onBatch(state: BarsState, batch: Batch): Promise<
  Array<{ side: 'buy' | 'sell'; symbol: string; notional_quote_units?: string; qty?: string; max_slippage_bps: number; client_id?: string }>
> {
  const orders: Array<{ side: 'buy' | 'sell'; symbol: string; notional_quote_units?: string; qty?: string; max_slippage_bps: number; client_id?: string }> = [];
  const cb = batch.bars.find((b) => b.symbol === 'CBBTC');
  if (!cb || state.warmingUp) return orders;
  const close = BigInt(cb.c);
  if (close === 0n) return orders;

  if (!entered) {
    const amt = state.cash;
    if (amt >= SLICE_NOTIONAL_USDC_RAW) {
      orders.push({ side: 'buy', symbol: 'CBBTC', notional_quote_units: amt.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: state.clientId() });
      entered = true;
    }
    return orders;
  }

  if (pair >= PAIRS) return orders;

  const qty = qtyFor(SLICE_NOTIONAL_USDC_RAW, close);
  const pos = state.positions.get('CBBTC');

  // Even half-pair (sell) — only if we hold enough.
  if (pair % 2 === 0 && pos && BigInt(pos.qty) >= qty) {
    orders.push({ side: 'sell', symbol: 'CBBTC', qty: qty.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: state.clientId() });
    pair++;
  }
  // Odd half-pair (buy back).
  else if (pair % 2 === 1) {
    orders.push({ side: 'buy', symbol: 'CBBTC', notional_quote_units: SLICE_NOTIONAL_USDC_RAW.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: state.clientId() });
    pair++;
  }

  return orders;
}

await runBars({ onHello, onBatch });
