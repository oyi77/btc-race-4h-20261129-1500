// main.ts — scalp mean-reversion/trend on CBBTC 1-min bars
// Buy when price dips below recent VWAP/mean, sell into strength.
import { runBars } from './vendor/makefun-bars.ts';

// 100 USDC = 100_000_000 raw units (USDC has 6 decimals)
const MIN_NOTIONAL_USDC_RAW = 100_000_000n;
const MAX_SLIPPAGE_BPS = 500; // 5%, wide enough not to reject but bounded
const PRICE_HISTORY_MAX = 20; // rolling window for mean-reversion

// ---------------------------------------------------------- state

let priceHistory: bigint[] = [];
let vwapSum = 0n;
let vwapCount = 0n;

// ---------------------------------------------------------- hooks

export function onHello(state: BarsState): void {
  priceHistory = [];
  vwapSum = 0n;
  vwapCount = 0n;
}

export async function onBatch(state: BarsState, batch: Batch): Promise<
  Array<{
    side: 'buy' | 'sell';
    client_id: string;
    symbol: string;
    notional_quote_units: string;
    max_slippage_bps: number;
  }>
> {
  const orders: Array<{
    side: 'buy' | 'sell';
    client_id: string;
    symbol: string;
    notional_quote_units: string;
    max_slippage_bps: number;
  }> = [];

  const symbol = 'CBBTC';
  const latestBar = state.latest.get(symbol);
  if (!latestBar) return orders;

  const close = BigInt(latestBar.c);
  priceHistory.push(close);
  if (priceHistory.length > PRICE_HISTORY_MAX) priceHistory.shift();

  // Rolling mean of recent closes
  let mean = 0n;
  if (priceHistory.length > 0) {
    for (const p of priceHistory) mean += p;
    mean = mean / BigInt(priceHistory.length);
  }

  // Running VWAP from bar volume
  const volume = latestBar.v ? BigInt(latestBar.v) : 0n;
  if (volume > 0n && latestBar.o && latestBar.c) {
    vwapSum += close * volume;
    vwapCount += volume;
  }

  const referencePrice = vwapCount >= 5n ? vwapSum / vwapCount : mean;
  if (referencePrice === 0n) return orders;

  const priceDiff = close - referencePrice;
  const cash = state.cash;
  const equity = state.equity;
  const pos = state.positions.get(symbol);
  const hasPosition = pos !== undefined;

  if (!hasPosition) {
    // Buy the dip when price dips below reference (VWAP/mean)
    if (priceDiff < 0n && cash >= MIN_NOTIONAL_USDC_RAW) {
      // Respect 100% equity weight cap; cash is naturally <= equity
      const amount = cash < equity ? cash : equity;
      if (amount >= MIN_NOTIONAL_USDC_RAW) {
        orders.push({
          side: 'buy',
          client_id: state.clientId(),
          symbol,
          notional_quote_units: amount.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }
  } else {
    // Sell into strength when price rises above reference
    const posQty = BigInt(pos!.qty);
    if (priceDiff > 0n && posQty > 0n && !state.warmingUp) {
      orders.push({
        side: 'sell',
        client_id: state.clientId(),
        symbol,
        qty: posQty.toString(),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
  }

  return orders;
}

// ---------------------------------------------------------- run

await runBars({ onHello, onBatch });
