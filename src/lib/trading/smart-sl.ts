import { getSymbol } from "./symbols";
import type { Position, RiskConfig, Side } from "./types";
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
  if (side === "buy") {
    if (bid <= sl) return "sl";
    if (bid >= tp) return "tp";
  } else {
    if (ask >= sl) return "sl";
    if (ask <= tp) return "tp";
  }
  return null;
}
