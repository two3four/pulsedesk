import {
  atr,
  closesOf,
  emaSeries,
  highest,
  lowest,
  rsi,
} from "../indicators";
import type { Candle, Signal, StrategyMeta } from "../types";

/** Tag in the order comment that marks Gold Trend Pullback trades (survives a restart). */
export const GOLD_TREND_TAG = "GTP";
/** Tag in the order comment that marks Gold Confluence trades. */
export const GOLD_CONFLUENCE_TAG = "GCF";
/** Tag in the order comment that marks BTC Scalper trades. */
export const BTC_SCALPER_TAG = "BSC";

/** Swing points: bar j is a pivot high/low if it beats `k` bars on each side. */
function swingPivots(candles: Candle[], k: number) {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let j = k; j < candles.length - k; j++) {
    let isHigh = true;
    let isLow = true;
    for (let m = j - k; m <= j + k; m++) {
      if (m === j) continue;
      if (candles[m]!.high >= candles[j]!.high) isHigh = false;
      if (candles[m]!.low <= candles[j]!.low) isLow = false;
    }
    if (isHigh) highs.push(j);
    if (isLow) lows.push(j);
  }
  return { highs, lows };
}

/** Last index in an ascending list that is <= limit, or -1. */
function lastAtOrBefore(list: number[], limit: number): number {
  for (let m = list.length - 1; m >= 0; m--) if (list[m]! <= limit) return m;
  return -1;
}

/**
 * Gold Confluence: trend + EMA20 pullback + Fibonacci 38.2–61.8% retracement of
 * the last swing + an older swing high/low (horizontal S/R) near the touch.
 */
function confluenceSignal(
  symbol: string,
  candles: Candle[],
  closes: number[],
  a: number,
): Signal | null {
  const K = 5; // swing strength (bars each side)
  const FIB_MIN = 0.382;
  const FIB_MAX = 0.618;
  const SR_TOLERANCE = 0.5; // × ATR
  const e20 = emaSeries(closes, 20);
  const e50 = emaSeries(closes, 50);
  const e200 = emaSeries(closes, 200);
  const i = closes.length - 1;
  if (e20[i] == null || e50[i] == null || e200[i] == null) return null;
  const x = candles[i]!;
  const up = e50[i]! > e200[i]! && x.close > e200[i]!;
  const down = e50[i]! < e200[i]! && x.close < e200[i]!;
  if (!up && !down) return null;

  const { highs, lows } = swingPivots(candles, K);
  const confirmed = i - K; // a pivot needs K later bars before it is known
  const nearOldLevel = (price: number, skip: number[]) => {
    for (const list of [highs, lows]) {
      for (let m = lastAtOrBefore(list, confirmed); m >= 0 && list[m]! >= i - 400; m--) {
        const j = list[m]!;
        if (skip.includes(j)) continue;
        const level = list === highs ? candles[j]!.high : candles[j]!.low;
        if (Math.abs(level - price) <= SR_TOLERANCE * a) return true;
      }
    }
    return false;
  };

  if (up) {
    if (!(x.close > x.open)) return null;
    const hIdx = lastAtOrBefore(highs, confirmed);
    if (hIdx < 0) return null;
    const H = highs[hIdx]!;
    const lIdx = lastAtOrBefore(lows, H - 1);
    if (lIdx < 0) return null;
    const L = lows[lIdx]!;
    const swingHigh = candles[H]!.high;
    const swingLow = candles[L]!.low;
    if (swingHigh <= swingLow || i - H > 60 || x.low <= swingLow) return null;
    const emaTouch = x.low <= e20[i]! + 0.25 * a && x.close > e20[i]!;
    const retrace = (swingHigh - x.low) / (swingHigh - swingLow);
    const fib = retrace >= FIB_MIN && retrace <= FIB_MAX;
    if (!emaTouch || !fib || !nearOldLevel(x.low, [H, L])) return null;
    return mkSignal(symbol, "buy", 0.62, `${GOLD_CONFLUENCE_TAG} buy`, a * 1.5, 0);
  }

  if (!(x.close < x.open)) return null;
  const lIdx = lastAtOrBefore(lows, confirmed);
  if (lIdx < 0) return null;
  const L = lows[lIdx]!;
  const hIdx = lastAtOrBefore(highs, L - 1);
  if (hIdx < 0) return null;
  const H = highs[hIdx]!;
  const swingHigh = candles[H]!.high;
  const swingLow = candles[L]!.low;
  if (swingHigh <= swingLow || i - L > 60 || x.high >= swingHigh) return null;
  const emaTouch = x.high >= e20[i]! - 0.25 * a && x.close < e20[i]!;
  const retrace = (x.high - swingLow) / (swingHigh - swingLow);
  const fib = retrace >= FIB_MIN && retrace <= FIB_MAX;
  if (!emaTouch || !fib || !nearOldLevel(x.high, [H, L])) return null;
  return mkSignal(symbol, "sell", 0.62, `${GOLD_CONFLUENCE_TAG} sell`, a * 1.5, 0);
}

/**
 * Tested Dec 2026 on real Exness MT5 history with each bar's recorded spread.
 * Only Gold Trend Pullback passed: chosen on 2022-09..2025-09 data, then run once on
 * unseen 2025-09..2026-12 data (271 trades, profit factor 1.44, 5 of 6 quarters up).
 * The other bots lost on 1.4–4 years of history and are kept only for comparison.
 */
export const STRATEGIES: StrategyMeta[] = [
  {
    id: "gold-trend",
    name: "Gold Trend Pullback",
    description:
      "PASSED real-history test. XAUUSD H1: trend = EMA50 vs EMA200; enter when price dips to EMA20 and closes back with the trend. SL 1.5×ATR, no TP: breakeven at +1R, then trail 3×ATR.",
    symbols: ["XAUUSD"],
    timeframe: "H1",
    style: "swing",
    markets: ["metal"],
    lookback: 600,
    trailAtr: 3,
    commentTag: GOLD_TREND_TAG,
  },
  {
    id: "gold-confluence",
    name: "Gold Confluence (Trend+EMA+S/R+Fib)",
    description:
      "PASSED real-history test. XAUUSD H1, all four must agree: trend (EMA50 vs EMA200), pullback to EMA20, a 38.2–61.8% Fibonacci retracement of the last swing, and an old swing high/low within 0.5×ATR. SL 1.5×ATR, no TP: breakeven at +1R, then trail 3×ATR. Fewer, higher-quality trades than Gold Trend Pullback.",
    symbols: ["XAUUSD"],
    timeframe: "H1",
    style: "swing",
    markets: ["metal"],
    lookback: 600,
    trailAtr: 3,
    commentTag: GOLD_CONFLUENCE_TAG,
  },
  {
    id: "btc-scalper",
    name: "BTC Scalper M5 (experimental)",
    description:
      "EXPERIMENT — weak evidence. BTCUSD M5, 24×7: EMA9 crosses EMA21 in the direction of EMA200. SL 2×ATR; quick profit: TP at 1.5R (3×ATR), breakeven at +1R, then trail 2×ATR. Real-data test (Oct–Dec 2026): unseen 3 weeks PF 1.42, ~5 trades/day; training only PF 1.09. TP at 0.5R lost money. 1-minute versions and trading every minute all lost. Demo only.",
    symbols: ["BTCUSD"],
    timeframe: "M5",
    style: "scalp",
    markets: ["crypto"],
    lookback: 600,
    trailAtr: 2,
    commentTag: BTC_SCALPER_TAG,
  },
  {
    id: "gold-pulse",
    name: "Gold Pulse Scalper",
    description:
      "FAILED real-history test (lost in 6 of 6 periods). XAUUSD M5: EMA 8/21 cross or pullback, RSI filter; SL 1.2×ATR, TP 1.8×ATR.",
    symbols: ["XAUUSD"],
    timeframe: "M5",
    style: "scalp",
    markets: ["metal"],
  },
  {
    id: "btc-thrust",
    name: "BTC Thrust Momentum",
    description:
      "FAILED real-history test (lost in 8 of 8 periods). BTCUSD M15, 24×7: 12-bar breakout or near-breakout with RSI momentum; SL 1.5×ATR, TP 2.4×ATR.",
    symbols: ["BTCUSD"],
    timeframe: "M15",
    style: "intraday",
    markets: ["crypto"],
  },
  {
    id: "fx-rider",
    name: "FX Trend Rider",
    description:
      "NOT TESTED on long real history (download GBPUSD/USDJPY/USDCHF history in MT5 first). H1 pullbacks on GBPUSD, USDCHF, USDJPY.",
    symbols: ["GBPUSD", "USDJPY", "USDCHF"],
    timeframe: "H1",
    style: "swing",
    markets: ["forex"],
  },
  {
    id: "multi-break",
    name: "Multi-Asset Breakout",
    description:
      "FAILED real-history test on gold (lost in 7 of 8 periods); indices not tested. Breakouts on XAUUSD, NAS100, US500.",
    symbols: ["XAUUSD", "NAS100", "US500"],
    timeframe: "M15",
    style: "intraday",
    markets: ["metal", "index"],
  },
];

export function getStrategy(id: string): StrategyMeta {
  const s = STRATEGIES.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown strategy: ${id}`);
  return s;
}

function mkSignal(
  symbol: string,
  side: Signal["side"],
  confidence: number,
  reason: string,
  sl: number,
  tp: number,
): Signal {
  return { symbol, side, confidence, reason, slDistance: sl, tpDistance: tp };
}

export function generateSignal(
  strategyId: string,
  symbol: string,
  candles: Candle[],
): Signal | null {
  if (candles.length < 60) return null;
  const closes = closesOf(candles);
  const last = candles[candles.length - 1]!;
  const a = atr(candles, 14);
  if (!a || a <= 0) return null;

  switch (strategyId) {
    case "gold-confluence":
      return confluenceSignal(symbol, candles, closes, a);
    case "btc-scalper": {
      const e9 = emaSeries(closes, 9);
      const e21 = emaSeries(closes, 21);
      const e200 = emaSeries(closes, 200);
      const i = closes.length - 1;
      if (e9[i] == null || e21[i] == null || e9[i - 1] == null || e21[i - 1] == null || e200[i] == null)
        return null;
      if (e9[i - 1]! <= e21[i - 1]! && e9[i]! > e21[i]! && last.close > e200[i]!) {
        return mkSignal(symbol, "buy", 0.55, `${BTC_SCALPER_TAG} buy`, a * 2, a * 3);
      }
      if (e9[i - 1]! >= e21[i - 1]! && e9[i]! < e21[i]! && last.close < e200[i]!) {
        return mkSignal(symbol, "sell", 0.55, `${BTC_SCALPER_TAG} sell`, a * 2, a * 3);
      }
      return null;
    }
    case "gold-trend": {
      const e20 = emaSeries(closes, 20);
      const e50 = emaSeries(closes, 50);
      const e200 = emaSeries(closes, 200);
      const i = closes.length - 1;
      if (e20[i] == null || e50[i] == null || e200[i] == null) return null;
      const up = e50[i]! > e200[i]! && last.close > e200[i]!;
      const down = e50[i]! < e200[i]! && last.close < e200[i]!;
      // Reason stays short: MT5 keeps 26 comment characters and the tag must survive.
      if (up && last.low <= e20[i]! && last.close > e20[i]! && last.close > last.open) {
        return mkSignal(symbol, "buy", 0.6, `${GOLD_TREND_TAG} dip buy`, a * 1.5, 0);
      }
      if (down && last.high >= e20[i]! && last.close < e20[i]! && last.close < last.open) {
        return mkSignal(symbol, "sell", 0.6, `${GOLD_TREND_TAG} rally sell`, a * 1.5, 0);
      }
      return null;
    }
    case "gold-pulse": {
      const e8 = emaSeries(closes, 8);
      const e21 = emaSeries(closes, 21);
      const i = closes.length - 1;
      const prev = i - 1;
      if (e8[i] == null || e21[i] == null || e8[prev] == null || e21[prev] == null)
        return null;
      const r = rsi(closes, 14);
      if (r == null) return null;
      const crossedUp = e8[prev]! <= e21[prev]! && e8[i]! > e21[i]!;
      const crossedDn = e8[prev]! >= e21[prev]! && e8[i]! < e21[i]!;
      // Pullback continuation when stacked (not every bar)
      const pullUp =
        e8[i]! > e21[i]! &&
        last.low <= e8[i]! &&
        last.close > e8[i]! &&
        closes[i]! > closes[i - 1]!;
      const pullDn =
        e8[i]! < e21[i]! &&
        last.high >= e8[i]! &&
        last.close < e8[i]! &&
        closes[i]! < closes[i - 1]!;
      if ((crossedUp || pullUp) && r > 42 && r < 75) {
        return mkSignal(
          symbol,
          "buy",
          0.55 + Math.min(0.35, (r - 42) / 100),
          `Gold EMA↑ RSI ${r.toFixed(0)}`,
          a * 1.2,
          a * 1.8,
        );
      }
      if ((crossedDn || pullDn) && r < 58 && r > 25) {
        return mkSignal(
          symbol,
          "sell",
          0.55 + Math.min(0.35, (58 - r) / 100),
          `Gold EMA↓ RSI ${r.toFixed(0)}`,
          a * 1.2,
          a * 1.8,
        );
      }
      return null;
    }
    case "btc-thrust": {
      const hi = highest(
        candles.slice(0, -1).map((c) => c.high),
        12,
      );
      const lo = lowest(
        candles.slice(0, -1).map((c) => c.low),
        12,
      );
      const r = rsi(closes, 14);
      if (hi == null || lo == null || r == null) return null;
      const range = hi - lo;
      if (range <= 0) return null;
      const momUp = last.close > closes[closes.length - 3]! && r > 55;
      const momDn = last.close < closes[closes.length - 3]! && r < 45;
      if (
        (last.close > hi || (last.close > hi - range * 0.08 && momUp)) &&
        last.close >= last.open
      ) {
        return mkSignal(
          symbol,
          "buy",
          0.62,
          `BTC thrust↑ RSI ${r.toFixed(0)}`,
          a * 1.5,
          a * 2.4,
        );
      }
      if (
        (last.close < lo || (last.close < lo + range * 0.08 && momDn)) &&
        last.close <= last.open
      ) {
        return mkSignal(
          symbol,
          "sell",
          0.62,
          `BTC thrust↓ RSI ${r.toFixed(0)}`,
          a * 1.5,
          a * 2.4,
        );
      }
      return null;
    }
    case "fx-rider": {
      const e50 = emaSeries(closes, 50);
      const e20 = emaSeries(closes, 20);
      const i = closes.length - 1;
      if (e50[i] == null || e20[i] == null) return null;
      const r = rsi(closes, 14);
      if (r == null) return null;
      const uptrend = e20[i]! > e50[i]!;
      const pullbackBuy =
        uptrend && last.low <= e20[i]! && last.close > e20[i]! && r > 40 && r < 65;
      const pullbackSell =
        !uptrend && last.high >= e20[i]! && last.close < e20[i]! && r < 60 && r > 35;
      if (pullbackBuy) {
        return mkSignal(symbol, "buy", 0.6, "FX pullback in uptrend", a * 1.6, a * 2.5);
      }
      if (pullbackSell) {
        return mkSignal(symbol, "sell", 0.6, "FX pullback in downtrend", a * 1.6, a * 2.5);
      }
      return null;
    }
    case "multi-break": {
      const lookback = 16;
      const hi = highest(
        candles.slice(0, -1).map((c) => c.high),
        lookback,
      );
      const lo = lowest(
        candles.slice(0, -1).map((c) => c.low),
        lookback,
      );
      if (hi == null || lo == null) return null;
      const body = Math.abs(last.close - last.open);
      if (body < a * 0.35) return null;
      if (last.close > hi) {
        return mkSignal(symbol, "buy", 0.57, "Multi breakout↑", a * 1.4, a * 2.2);
      }
      if (last.close < lo) {
        return mkSignal(symbol, "sell", 0.57, "Multi breakout↓", a * 1.4, a * 2.2);
      }
      return null;
    }
    default:
      return null;
  }
}
