import {
  candleQuoteOffsets,
  generateCandles,
  quoteFromCandle,
} from "./market-data";
import { calcLotSize, unrealizedPnl } from "./risk";
import { generateSignal, getStrategy } from "./strategies";
import { getSymbol } from "./symbols";
import type {
  BacktestResult,
  Candle,
  Position,
  RiskConfig,
  Timeframe,
} from "./types";
import { DEFAULT_RISK } from "./risk";
import { computeAtrTrail, computeSmartSl } from "./smart-sl";

/** Bars of lookback each signal sees — the same window the live desk passes. */
export const SIGNAL_WINDOW = 120;
/** Upper bound on bars fetched/simulated per backtest. */
export const MAX_BACKTEST_BARS = 20_000;

export function barsPerDay(timeframe: Timeframe): number {
  switch (timeframe) {
    case "M1":
      return 1440;
    case "M5":
      return 288;
    case "M15":
      return 96;
    case "H1":
      return 24;
    default:
      return 6;
  }
}

export function timeframeMs(timeframe: Timeframe): number {
  return 86_400_000 / barsPerDay(timeframe);
}

/** Bars to fetch for `days` of trading plus the strategy's signal lookback. */
export function backtestBars(
  timeframe: Timeframe,
  days: number,
  lookback = SIGNAL_WINDOW,
): number {
  return Math.min(days * barsPerDay(timeframe) + lookback, MAX_BACKTEST_BARS);
}

/**
 * Which level a bar touched, using its high/low. If a bar spans both stop and
 * target we can't know the order, so assume the stop (conservative).
 */
function barHit(
  symbol: string,
  side: Position["side"],
  candle: Candle,
  sl: number,
  tp: number,
): "sl" | "tp" | null {
  const off = candleQuoteOffsets(symbol, candle);
  if (side === "buy") {
    // Longs exit on the bid.
    const low = candle.low + off.bid;
    const high = candle.high + off.bid;
    if (sl > 0 && low <= sl) return "sl";
    if (tp > 0 && high >= tp) return "tp";
  } else {
    // Shorts exit on the ask.
    const low = candle.low + off.ask;
    const high = candle.high + off.ask;
    if (sl > 0 && high >= sl) return "sl";
    if (tp > 0 && low <= tp) return "tp";
  }
  return null;
}

export function backtestStrategy(params: {
  strategyId: string;
  symbol: string;
  days?: number;
  balance?: number;
  risk?: RiskConfig;
  /** Real candles, oldest first. Omit to use the simulated feed. */
  candles?: Candle[];
}): BacktestResult {
  const strategy = getStrategy(params.strategyId);
  const symbol = params.symbol;
  const days = params.days ?? 30;
  const risk = params.risk ?? DEFAULT_RISK;
  const startBalance = params.balance ?? 10_000;
  let balance = startBalance;

  const dataSource: BacktestResult["dataSource"] = params.candles
    ? "mt5"
    : "simulated";
  const candles =
    params.candles ??
    generateCandles(
      symbol,
      strategy.timeframe,
      backtestBars(strategy.timeframe, days, strategy.lookback),
    );
  const lookback = strategy.lookback ?? SIGNAL_WINDOW;
  const tfMs = timeframeMs(strategy.timeframe);

  let position: Position | null = null;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let peak = balance;
  let maxDd = 0;
  const equityCurve: { t: number; equity: number }[] = [];
  let tradeCount = 0;
  /** Signals not taken because even the minimum lot exceeded the risk cap. */
  let skippedTooRisky = 0;
  /** Time the account would have been wiped out, if it was. */
  let blownAt: number | undefined;

  const closeTrade = (exit: number) => {
    const pos = position!;
    const pnl = unrealizedPnl(pos.side, pos.entry, exit, pos.lots, symbol);
    balance += pnl;
    tradeCount++;
    if (pnl >= 0) {
      wins++;
      grossWin += pnl;
    } else {
      losses++;
      grossLoss += Math.abs(pnl);
    }
    position = null;
  };

  const start = Math.min(60, candles.length);
  // Thin the equity curve so long runs stay a few hundred points.
  const curveEvery = Math.max(1, Math.floor((candles.length - start) / 400));

  for (let i = start; i < candles.length; i++) {
    const candle = candles[i]!;
    const { bid, ask } = quoteFromCandle(symbol, candle);

    if (position !== null) {
      const open: Position = position;
      // 1) Did this bar reach the stop or target set before it opened?
      const hit = barHit(symbol, open.side, candle, open.sl, open.tp);
      if (hit) {
        closeTrade(hit === "sl" ? open.sl : open.tp);
      } else {
        // 2) Otherwise trail / breakeven on the close, effective from the next bar.
        const smart = strategy.trailAtr
          ? computeAtrTrail({
              position: open,
              bid,
              ask,
              candles: candles.slice(Math.max(0, i + 1 - lookback), i + 1),
              timeframeMs: tfMs,
              atrMult: strategy.trailAtr,
            })
          : computeSmartSl({ position: open, bid, ask, risk });
        if (smart !== null) {
          position = {
            ...open,
            sl: smart.sl,
            slMovedToBreakeven: smart.movedToBreakeven,
            trailCount: open.trailCount + (smart.trailed ? 1 : 0),
          };
        }
      }
    }

    if (!position) {
      // Same lookback the live desk gives the strategy.
      const window = candles.slice(Math.max(0, i + 1 - lookback), i + 1);
      const signal = generateSignal(params.strategyId, symbol, window);
      if (signal && signal.confidence >= 0.52) {
        const entry = signal.side === "buy" ? ask : bid;
        const lots = calcLotSize({
          equity: balance,
          riskPercent: risk.riskPercent,
          symbol,
          slDistance: signal.slDistance,
          price: entry,
        });
        if (lots <= 0) {
          skippedTooRisky++;
        } else {
          const sl =
            signal.side === "buy"
              ? entry - signal.slDistance
              : entry + signal.slDistance;
          // tpDistance 0 = no take profit (trailing-stop strategies).
          const tp =
            signal.tpDistance <= 0
              ? 0
              : signal.side === "buy"
                ? entry + signal.tpDistance
                : entry - signal.tpDistance;
          position = {
            id: `bt-${i}`,
            accountId: "backtest",
            accountLogin: "backtest",
            botId: "backtest",
            strategyId: params.strategyId,
            symbol,
            side: signal.side,
            lots,
            entry,
            sl,
            tp,
            openTime: candle.time,
            unrealized: 0,
            status: "open",
            slMovedToBreakeven: false,
            trailCount: 0,
            comment: `slDist=${signal.slDistance}|${signal.reason}`,
          };
        }
      }
    }

    let equity = balance;
    if (position) {
      equity += unrealizedPnl(
        position.side,
        position.entry,
        candle.close,
        position.lots,
        symbol,
      );
    }
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak > 0 ? ((peak - equity) / peak) * 100 : 0);
    if ((i - start) % curveEvery === 0 || i === candles.length - 1) {
      equityCurve.push({ t: candle.time, equity: +equity.toFixed(2) });
    }
    // A real account would be stopped out long before equity hits zero.
    if (equity <= 0) {
      if (position) closeTrade(candle.close);
      blownAt = candle.time;
      equityCurve.push({ t: candle.time, equity: +balance.toFixed(2) });
      break;
    }
  }

  // Force-close anything still open at the last close.
  if (position && candles.length) {
    closeTrade(candles[candles.length - 1]!.close);
  }

  const netProfit = balance - startBalance;
  const winRate = tradeCount ? (wins / tradeCount) * 100 : 0;
  const profitFactor =
    grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
  const expectancy = tradeCount ? netProfit / tradeCount : 0;
  // Return relative to the starting balance, so small and large accounts score alike.
  const returnPct = startBalance > 0 ? (netProfit / startBalance) * 100 : 0;

  // Composite score for the tournament lock. Few trades = little evidence, so
  // profit factor only counts in full once there are 30+ trades.
  const sampleWeight = Math.min(1, tradeCount / 30);
  const score =
    (Math.min(profitFactor, 5) - 1) * 40 * sampleWeight +
    returnPct * 2 -
    maxDd * 1.5 +
    Math.min(10, tradeCount / 3);

  const firstBar = candles[Math.min(start, candles.length - 1)];
  const lastBar = candles[candles.length - 1];

  return {
    strategyId: params.strategyId,
    strategyName: strategy.name,
    symbol,
    trades: tradeCount,
    wins,
    losses,
    winRate: +winRate.toFixed(1),
    netProfit: +netProfit.toFixed(2),
    profitFactor: +profitFactor.toFixed(2),
    maxDrawdown: +maxDd.toFixed(2),
    expectancy: +expectancy.toFixed(2),
    score: +score.toFixed(2),
    equityCurve,
    dataSource,
    from: firstBar?.time,
    to: lastBar?.time,
    skippedTooRisky,
    blownAt,
  };
}

export function previewLastCandles(
  symbol: string,
  timeframe: "M1" | "M5" | "M15" | "H1" | "H4",
  bars = 80,
): Candle[] {
  getSymbol(symbol);
  return generateCandles(symbol, timeframe, bars);
}
