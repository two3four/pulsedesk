import { getSymbol } from "./symbols";
import type { RiskConfig, Side } from "./types";

export const DEFAULT_RISK: RiskConfig = {
  riskPercent: 1,
  maxOpenTrades: 5,
  maxDailyLossPercent: 4,
  preferBreakeven: true,
  breakevenBufferPips: 2,
  trailAfterR: 1.2,
  trailStepPips: 4,
};

/** Risk-based lot sizing from equity, SL distance, and Exness-style contract specs. */
export function calcLotSize(params: {
  equity: number;
  riskPercent: number;
  symbol: string;
  slDistance: number;
  leverage?: number;
}): number {
  const { equity, riskPercent, symbol, slDistance } = params;
  const spec = getSymbol(symbol);
  if (slDistance <= 0 || equity <= 0) return spec.minLot;

  const riskMoney = equity * (riskPercent / 100);
  const lossPerLot = slDistance * spec.contractSize;
  if (lossPerLot <= 0) return spec.minLot;

  let lots = riskMoney / lossPerLot;
  lots = Math.floor(lots / spec.lotStep) * spec.lotStep;
  lots = Math.max(spec.minLot, Math.min(spec.maxLot, lots));

  // Soft cap: never risk more than ~3% of equity even if caller asks higher
  const maxRisk = equity * 0.03;
  while (lots > spec.minLot && lots * lossPerLot > maxRisk) {
    lots = Math.max(spec.minLot, +(lots - spec.lotStep).toFixed(2));
  }

  return +lots.toFixed(2);
}

export function unrealizedPnl(
  side: Side,
  entry: number,
  price: number,
  lots: number,
  symbol: string,
): number {
  const spec = getSymbol(symbol);
  const diff = side === "buy" ? price - entry : entry - price;
  return diff * lots * spec.contractSize;
}

export function formatLots(lots: number): string {
  return lots.toFixed(2);
}

export function riskLabel(equity: number, riskPercent: number): string {
  return `$${((equity * riskPercent) / 100).toFixed(2)} @ ${riskPercent}%`;
}
