import { BASE_PRICES, getSymbol } from "./symbols";
import type { Candle, Timeframe } from "./types";

const TF_MS: Record<Timeframe, number> = {
  M1: 60_000,
  M5: 300_000,
  M15: 900_000,
  H1: 3_600_000,
  H4: 14_400_000,
};

function hashSeed(symbol: string, dayIndex: number): number {
  let h = 2166136261;
  const s = `${symbol}:${dayIndex}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  return function rand() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic synthetic OHLC for backtests — reproducible per symbol. */
export function generateCandles(
  symbol: string,
  timeframe: Timeframe,
  bars: number,
  endTime = Date.now(),
): Candle[] {
  const spec = getSymbol(symbol);
  const base = BASE_PRICES[symbol] ?? 100;
  const step = TF_MS[timeframe];
  const start = endTime - bars * step;
  // Reseed every few seconds so paper ticks see fresh signal regimes
  const daySeed = Math.floor(endTime / 4_000);
  const rand = mulberry32(hashSeed(symbol, daySeed));

  const volMap: Record<string, number> = {
    metal: 0.0014,
    crypto: 0.0065,
    forex: 0.00055,
    index: 0.0018,
  };
  const vol = volMap[spec.category] ?? 0.0015;

  const candles: Candle[] = [];
  let price = base * (0.97 + rand() * 0.06);

  for (let i = 0; i < bars; i++) {
    const t = start + i * step;
    // Mild mean reversion + regime bursts
    const drift = (base - price) * 0.002 + (rand() - 0.5) * vol * price;
    const shock = rand() < 0.02 ? (rand() - 0.5) * vol * 4 * price : 0;
    const open = price;
    const close = Math.max(0.0001, open + drift + shock);
    const wick = Math.abs(drift) * (0.5 + rand());
    const high = Math.max(open, close) + wick;
    const low = Math.min(open, close) - wick;
    const volume = 50 + rand() * 200 + (Math.abs(shock) > 0 ? 300 : 0);
    candles.push({
      time: t,
      open: +open.toFixed(spec.digits),
      high: +high.toFixed(spec.digits),
      low: +low.toFixed(spec.digits),
      close: +close.toFixed(spec.digits),
      volume: +volume.toFixed(2),
    });
    price = close;
  }
  return candles;
}

/**
 * Offsets that turn a candle's prices into bid and ask prices.
 * Real MT5 candles are bid prices with a recorded spread: bid = price, ask = price + spread.
 * Simulated candles are mid prices: bid/ask = price ∓ half the symbol's typical spread.
 */
export function candleQuoteOffsets(
  symbol: string,
  candle: Candle,
): { bid: number; ask: number } {
  if (candle.spread != null && candle.spread >= 0) {
    return { bid: 0, ask: candle.spread };
  }
  const half = getSymbol(symbol).typicalSpread / 2;
  return { bid: -half, ask: half };
}

export function quoteFromCandle(
  symbol: string,
  candle: Candle,
): { bid: number; ask: number } {
  const spec = getSymbol(symbol);
  const off = candleQuoteOffsets(symbol, candle);
  return {
    bid: +(candle.close + off.bid).toFixed(spec.digits),
    ask: +(candle.close + off.ask).toFixed(spec.digits),
  };
}

export function liveQuote(symbol: string, now = Date.now()): {
  bid: number;
  ask: number;
  time: number;
} {
  const candles = generateCandles(symbol, "M1", 120, now);
  const last = candles[candles.length - 1]!;
  const q = quoteFromCandle(symbol, last);
  // Micro jitter within the bar
  const spec = getSymbol(symbol);
  const jitter = (Math.sin(now / 7000 + symbol.length) * 0.15 + 0.05) * spec.typicalSpread;
  return {
    bid: +(q.bid + jitter).toFixed(spec.digits),
    ask: +(q.ask + jitter).toFixed(spec.digits),
    time: now,
  };
}
