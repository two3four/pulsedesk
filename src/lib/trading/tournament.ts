import { backtestStrategy } from "./backtest";
import { DEFAULT_RISK } from "./risk";
import { STRATEGIES } from "./strategies";
import type { BacktestResult, RiskConfig, TournamentResult } from "./types";

/** Run every strategy on its symbols and pick the highest composite score. */
export function runTournament(params?: {
  days?: number;
  balance?: number;
  risk?: RiskConfig;
}): TournamentResult {
  const days = params?.days ?? 45;
  const balance = params?.balance ?? 10_000;
  const risk = params?.risk ?? DEFAULT_RISK;
  const results: BacktestResult[] = [];

  for (const strategy of STRATEGIES) {
    for (const symbol of strategy.symbols) {
      const result = backtestStrategy({
        strategyId: strategy.id,
        symbol,
        days,
        balance,
        risk,
      });
      results.push(result);
    }
  }

  // Aggregate by strategy: average score weighted by sample size
  const byStrategy = new Map<
    string,
    { name: string; score: number; profit: number; count: number; best: BacktestResult }
  >();

  for (const r of results) {
    const cur = byStrategy.get(r.strategyId);
    if (!cur) {
      byStrategy.set(r.strategyId, {
        name: r.strategyName,
        score: r.score,
        profit: r.netProfit,
        count: 1,
        best: r,
      });
    } else {
      cur.score += r.score;
      cur.profit += r.netProfit;
      cur.count += 1;
      if (r.score > cur.best.score) cur.best = r;
    }
  }

  let winnerId = STRATEGIES[0]!.id;
  let winnerName = STRATEGIES[0]!.name;
  let bestAvg = -Infinity;

  for (const [id, agg] of byStrategy) {
    const avg = agg.score / agg.count + agg.profit / 200;
    if (avg > bestAvg) {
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
  };
}
