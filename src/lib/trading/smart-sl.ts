import { atr } from "./indicators";
import { getSymbol } from "./symbols";
import type { Candle, Position, RiskConfig, Side } from "./types";
import { unrealizedPnl } from "./risk";

export interface SlUpdate {
  sl: number;
  movedToBreakeven: boolean;
  trailed: boolean;
  reason: string;
}

/**
 * Smart stop management:
 * 1) Once floating profit covers spread + small buffer → lock SL at breakeven (+ buffer)
 * 2) After trailAfterR multiple of initial R → trail SL by trailStepPips
 */
export function computeSmartSl(params: {
  position: Position;
  bid: number;
  ask: number;
  risk: RiskConfig;
}): SlUpdate | null {
  const { position, bid, ask, risk } = params;
  const spec = getSymbol(position.symbol);
  const price = position.side === "buy" ? bid : ask;
  const spread = ask - bid;
  const buffer = risk.breakevenBufferPips * spec.pipSize;
  const pnl = unrealizedPnl(
    position.side,
    position.entry,
    price,
    position.lots,
    position.symbol,
  );

  const initialDist = resolveInitialSlDistance(position);
  const initialRisk = initialDist * position.lots * spec.contractSize;

  const spreadCost = spread * position.lots * spec.contractSize;
  const lockProfit = buffer * position.lots * spec.contractSize;
  const beTrigger = spreadCost + lockProfit;

  let nextSl = position.sl;
  let movedToBreakeven = position.slMovedToBreakeven;
  let trailed = false;
  let reason = "";

  if (!movedToBreakeven && risk.preferBreakeven && pnl >= beTrigger) {
    nextSl =
      position.side === "buy"
        ? position.entry + buffer
        : position.entry - buffer;
    movedToBreakeven = true;
    reason = "SL → breakeven + buffer (spread covered)";
  }

  const rMultiple = initialRisk > 0 ? pnl / initialRisk : 0;
  if ((movedToBreakeven || position.slMovedToBreakeven) && rMultiple >= risk.trailAfterR) {
    const step = risk.trailStepPips * spec.pipSize;
    if (position.side === "buy") {
      const candidate = price - step;
      if (candidate > nextSl) {
        nextSl = candidate;
        trailed = true;
        reason = `Trail SL (+${risk.trailStepPips} pips) @ ${rMultiple.toFixed(2)}R`;
      }
    } else {
      const candidate = price + step;
      if (candidate < nextSl) {
        nextSl = candidate;
        trailed = true;
        reason = `Trail SL (+${risk.trailStepPips} pips) @ ${rMultiple.toFixed(2)}R`;
      }
    }
  }

  const rounded = +nextSl.toFixed(spec.digits);
  if (
    rounded === position.sl &&
    movedToBreakeven === position.slMovedToBreakeven &&
    !trailed
  ) {
    return null;
  }

  return {
    sl: rounded,
    movedToBreakeven,
    trailed,
    reason: reason || "SL updated",
  };
}

/**
 * ATR trailing stop (the rule that passed the real-history test):
 * 1) once price is 1R in profit, move the stop to the entry price;
 * 2) then keep it `atrMult` × ATR(14) behind the best price since entry.
 * `candles` are recent completed bars of the strategy's timeframe; bars that
 * closed after the entry set the best price. The stop only ever tightens.
 */
export function computeAtrTrail(params: {
  position: Position;
  bid: number;
  ask: number;
  candles: Candle[];
  timeframeMs: number;
  atrMult: number;
}): SlUpdate | null {
  const { position, bid, ask, candles, timeframeMs, atrMult } = params;
  const spec = getSymbol(position.symbol);
  const isBuy = position.side === "buy";
  const price = isBuy ? bid : ask;
  const initialDist = resolveInitialSlDistance(position);
  if (!(initialDist > 0)) return null;
  const favourable = isBuy ? price - position.entry : position.entry - price;

  let nextSl = position.sl;
  let movedToBreakeven = position.slMovedToBreakeven;
  let trailed = false;
  let reason = "";
  const tighter = (cand: number) => (isBuy ? cand > nextSl : cand < nextSl);

  if (!movedToBreakeven && favourable >= initialDist) {
    if (tighter(position.entry)) nextSl = position.entry;
    movedToBreakeven = true;
    reason = "SL → breakeven at +1R";
  }

  if (movedToBreakeven) {
    const since = candles.filter((c) => c.time + timeframeMs > position.openTime);
    const a = atr(candles, 14);
    if (since.length > 0 && a && a > 0) {
      const best = isBuy
        ? Math.max(...since.map((c) => c.high))
        : Math.min(...since.map((c) => c.low));
      const cand = isBuy ? best - atrMult * a : best + atrMult * a;
      if (tighter(cand)) {
        nextSl = cand;
        trailed = true;
        reason = `Trail SL ${atrMult}×ATR behind ${isBuy ? "high" : "low"} ${best.toFixed(spec.digits)}`;
      }
    }
  }

  const rounded = +nextSl.toFixed(spec.digits);
  if (rounded === position.sl && movedToBreakeven === position.slMovedToBreakeven) {
    return null;
  }
  return { sl: rounded, movedToBreakeven, trailed, reason: reason || "SL updated" };
}

function resolveInitialSlDistance(position: Position): number {
  const match = /slDist=([0-9.]+)/.exec(position.comment);
  if (match) return Number(match[1]);
  return Math.abs(position.entry - position.sl) || 0;
}

export function hitStopOrTarget(
  side: Side,
  bid: number,
  ask: number,
  sl: number,
  tp: number,
): "sl" | "tp" | null {
  // A level of 0 means "not set" (e.g. trailing-stop trades have no take profit).
  if (side === "buy") {
    if (sl > 0 && bid <= sl) return "sl";
    if (tp > 0 && bid >= tp) return "tp";
  } else {
    if (sl > 0 && ask >= sl) return "sl";
    if (tp > 0 && ask <= tp) return "tp";
  }
  return null;
}
