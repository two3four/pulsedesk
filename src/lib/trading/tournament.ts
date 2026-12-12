import { backtestBars, backtestStrategy, SIGNAL_WINDOW } from "./backtest";
import { DEFAULT_RISK } from "./risk";
import { STRATEGIES } from "./strategies";
import type {
  BacktestResult,
  Candle,
  RiskConfig,
  Timeframe,
  TournamentResult,
} from "./types";

/** A run must cover at least this fraction of the requested days to count. */
const MIN_SPAN_FRACTION = 0.8;

export type CandleSource = (
  symbol: string,
  timeframe: Timeframe,
  bars: number,
) => Promise<Candle[]>;

/**
 * Backtest every strategy on its symbols and pick the best average score.
 * With `getCandles` (a live MT5 account) every run uses real broker history;
 * a symbol whose history can't be fetched is skipped, never simulated.
 * Without it, everything runs on the simulated feed and is labelled so.
 */
export async function runTournament(params?: {
  days?: number;
  balance?: number;
  risk?: RiskConfig;
  getCandles?: CandleSource;
}): Promise<TournamentResult> {
  const days = params?.days ?? 45;
  const balance = params?.balance ?? 10_000;
  const risk = params?.risk ?? DEFAULT_RISK;
  const results: BacktestResult[] = [];
  const skipped: TournamentResult["skipped"] = [];

  for (const strategy of STRATEGIES) {
    for (const symbol of strategy.symbols) {
      let candles: Candle[] | undefined;
      if (params?.getCandles) {
        try {
          candles = await params.getCandles(
            symbol,
            strategy.timeframe,
            backtestBars(strategy.timeframe, days, strategy.lookback),
          );
        } catch (err) {
          skipped.push({
            strategyId: strategy.id,
            symbol,
            reason: err instanceof Error ? err.message : "history unavailable",
          });
          continue;
        }
        if (candles.length < (strategy.lookback ?? SIGNAL_WINDOW) + 60) {
          skipped.push({
            strategyId: strategy.id,
            symbol,
            reason: `only ${candles.length} bars of history`,
          });
          continue;
        }
        // Comparing a 10-day run with a 45-day run is meaningless: require most of
        // the requested span (calendar days, so weekend gaps don't count against it).
        const spanDays =
          (candles[candles.length - 1]!.time - candles[0]!.time) / 86_400_000;
        if (spanDays < days * MIN_SPAN_FRACTION) {
          skipped.push({
            strategyId: strategy.id,
            symbol,
            reason: `only ${spanDays.toFixed(1)} of ${days} days of history — reconnect the account so the bridge serves full history`,
          });
          continue;
        }
      }
      results.push(
        backtestStrategy({
          strategyId: strategy.id,
          symbol,
          days,
          balance,
          risk,
          candles,
        }),
      );
    }
  }

  if (results.length === 0) {
    throw new Error(
      `No strategy could be backtested: ${skipped.map((s) => `${s.symbol} (${s.reason})`).join(", ")}`,
    );
  }

  // Aggregate by strategy: mean score and total profit across its symbols.
  const byStrategy = new Map<
    string,
    { name: string; score: number; profit: number; count: number }
  >();
  for (const r of results) {
    const cur = byStrategy.get(r.strategyId);
    if (!cur) {
      byStrategy.set(r.strategyId, {
        name: r.strategyName,
        score: r.score,
        profit: r.netProfit,
        count: 1,
      });
    } else {
      cur.score += r.score;
      cur.profit += r.netProfit;
      cur.count += 1;
    }
  }

  // Only a strategy that made money overall AND scores positive (return outweighs
  // drawdown) can win; otherwise nothing is locked.
  let winnerId: string | null = null;
  let winnerName: string | null = null;
  let bestAvg = -Infinity;
  for (const [id, agg] of byStrategy) {
    const avg = agg.score / agg.count;
    if (agg.profit > 0 && avg > 0 && avg > bestAvg) {
      bestAvg = avg;
      winnerId = id;
      winnerName = agg.name;
    }
  }

  results.sort((a, b) => b.score - a.score);

  return {
    runAt: Date.now(),
    days,
    balance,
    results,
    winnerId,
    winnerName,
    dataSource: params?.getCandles ? "mt5" : "simulated",
    skipped,
  };
}
