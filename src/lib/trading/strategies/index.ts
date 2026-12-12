import {
  atr,
  closesOf,
  emaSeries,
  highest,
  lowest,
  rsi,
} from "../indicators";
import type { Candle, Signal, StrategyMeta } from "../types";

/**
 * Bots kept after a 45-day / $10k backtest on SIMULATED prices (synthetic OHLC),
 * which says nothing about real performance. Run the tournament with a live MT5
 * account connected to test them on real broker history.
 */
export const STRATEGIES: StrategyMeta[] = [
  {
    id: "gold-pulse",
    name: "Gold Pulse Scalper",
    description:
      "XAUUSD M5: EMA 8/21 cross or pullback, RSI filter; SL 1.2×ATR, TP 1.8×ATR.",
    symbols: ["XAUUSD"],
    timeframe: "M5",
    style: "scalp",
    markets: ["metal"],
  },
  {
    id: "btc-thrust",
    name: "BTC Thrust Momentum",
    description:
      "BTCUSD M15, 24×7: 12-bar breakout or near-breakout with RSI momentum; SL 1.5×ATR, TP 2.4×ATR.",
    symbols: ["BTCUSD"],
    timeframe: "M15",
    style: "intraday",
    markets: ["crypto"],
  },
  {
    id: "fx-rider",
    name: "FX Trend Rider",
    description:
      "H1 pullbacks on GBPUSD, USDCHF, USDJPY only — losing EURUSD/AUDUSD pairs removed.",
    symbols: ["GBPUSD", "USDJPY", "USDCHF"],
    timeframe: "H1",
    style: "swing",
    markets: ["forex"],
  },
  {
    id: "multi-break",
    name: "Multi-Asset Breakout",
    description:
      "Breakouts on XAUUSD, NAS100, US500 only — USOIL/XAGUSD removed after losses.",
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
