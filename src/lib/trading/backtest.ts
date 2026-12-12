import { generateCandles, quoteFromCandle } from "./market-data";
import { calcLotSize, unrealizedPnl } from "./risk";
import { generateSignal, getStrategy } from "./strategies";
import { getSymbol } from "./symbols";
import type { BacktestResult, Candle, Position, RiskConfig } from "./types";
import { DEFAULT_RISK } from "./risk";
import { computeSmartSl, hitStopOrTarget } from "./smart-sl";

export function backtestStrategy(params: {
  strategyId: string;
  symbol: string;
  days?: number;
  balance?: number;
  risk?: RiskConfig;
}): BacktestResult {
  const strategy = getStrategy(params.strategyId);
  const symbol = params.symbol;
  const days = params.days ?? 30;
  const risk = params.risk ?? DEFAULT_RISK;
  let balance = params.balance ?? 10_000;

  const barsPerDay =
    strategy.timeframe === "M1"
      ? 1440
      : strategy.timeframe === "M5"
        ? 288
        : strategy.timeframe === "M15"
          ? 96
          : strategy.timeframe === "H1"
            ? 24
            : 6;
  const bars = Math.min(days * barsPerDay, 5000);
  const candles = generateCandles(symbol, strategy.timeframe, bars);

  let position: Position | null = null;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let peak = balance;
  let maxDd = 0;
  const equityCurve: { t: number; equity: number }[] = [];
  let tradeCount = 0;

  for (let i = 60; i < candles.length; i++) {
    const window = candles.slice(0, i + 1);
    const candle = candles[i]!;
    const { bid, ask } = quoteFromCandle(symbol, candle);
    const mid = candle.close;

    if (position !== null) {
      let managed: Position = position;
      const smart = computeSmartSl({
        position: managed,
        bid,
        ask,
        risk,
      });
      if (smart !== null) {
        managed = {
          ...managed,
          sl: smart.sl,
          slMovedToBreakeven: smart.movedToBreakeven,
          trailCount: managed.trailCount + (smart.trailed ? 1 : 0),
        };
      }

      const hit = hitStopOrTarget(managed.side, bid, ask, managed.sl, managed.tp);
      if (hit) {
        const exit = hit === "sl" ? managed.sl : managed.tp;
        const pnl = unrealizedPnl(
          managed.side,
          managed.entry,
          exit,
          managed.lots,
          symbol,
        );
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
      } else {
        position = managed;
      }
    }

    if (!position) {
      const signal = generateSignal(params.strategyId, symbol, window);
      if (signal && signal.confidence >= 0.55) {
        const lots = calcLotSize({
          equity: balance,
          riskPercent: risk.riskPercent,
          symbol,
          slDistance: signal.slDistance,
        });
        const entry = signal.side === "buy" ? ask : bid;
        const sl =
          signal.side === "buy"
            ? entry - signal.slDistance
            : entry + signal.slDistance;
        const tp =
          signal.side === "buy"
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
          comment: `slDist=${signal.slDistance}`,
        };
      }
    }

    let equity = balance;
    if (position) {
      equity += unrealizedPnl(position.side, position.entry, mid, position.lots, symbol);
    }
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak > 0 ? ((peak - equity) / peak) * 100 : 0);
    if (i % 10 === 0 || i === candles.length - 1) {
      equityCurve.push({ t: candle.time, equity: +equity.toFixed(2) });
    }
  }

  // Force-close open at end
  if (position) {
    const last = candles[candles.length - 1]!;
    const pnl = unrealizedPnl(
      position.side,
      position.entry,
      last.close,
      position.lots,
      symbol,
    );
    balance += pnl;
    tradeCount++;
    if (pnl >= 0) {
      wins++;
      grossWin += pnl;
    } else {
      losses++;
      grossLoss += Math.abs(pnl);
    }
  }

  const netProfit = balance - (params.balance ?? 10_000);
  const winRate = tradeCount ? (wins / tradeCount) * 100 : 0;
  const profitFactor =
    grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;
  const expectancy = tradeCount ? netProfit / tradeCount : 0;

  // Composite score for tournament lock
  const score =
    profitFactor * 40 +
    winRate * 0.35 +
    Math.max(0, netProfit / 50) -
    maxDd * 0.8 +
    Math.min(20, tradeCount);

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
