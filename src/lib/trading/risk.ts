import { BASE_PRICES, getSymbol } from "./symbols";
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

/** Hard ceiling on what one trade may risk, as a fraction of equity. */
export const MAX_RISK_FRACTION = 0.03;

/**
 * Convert an amount in the symbol's quote currency to USD (the account currency).
 * USD-quoted symbols (EURUSD, XAUUSD, BTCUSD, US indices) need nothing; USD-based
 * forex pairs (USDJPY, USDCHF) are quoted in JPY/CHF, so divide by the price.
 */
export function quoteToUsd(symbol: string, amount: number, price?: number): number {
  const spec = getSymbol(symbol);
  if (spec.category === "forex" && symbol.startsWith("USD")) {
    const px = price && price > 0 ? price : BASE_PRICES[symbol] ?? 1;
    return amount / px;
  }
  return amount;
}

/**
 * Risk-based lot sizing from equity, SL distance, and Exness-style contract specs.
 * Returns 0 when even the minimum lot would risk more than MAX_RISK_FRACTION of
 * equity — the trade should be skipped rather than over-sized.
 */
export function calcLotSize(params: {
  equity: number;
  riskPercent: number;
  symbol: string;
  slDistance: number;
  /** Current price; needed to value JPY/CHF-quoted pairs in USD. */
  price?: number;
  leverage?: number;
}): number {
  const { equity, riskPercent, symbol, slDistance, price } = params;
  const spec = getSymbol(symbol);
  if (slDistance <= 0 || equity <= 0) return 0;

  const riskMoney = equity * (riskPercent / 100);
  const lossPerLot = quoteToUsd(symbol, slDistance * spec.contractSize, price);
  if (lossPerLot <= 0) return 0;

  const maxRisk = equity * MAX_RISK_FRACTION;
  if (spec.minLot * lossPerLot > maxRisk) return 0;

  let lots = riskMoney / lossPerLot;
  lots = Math.floor(lots / spec.lotStep + 1e-9) * spec.lotStep;
  lots = Math.max(spec.minLot, Math.min(spec.maxLot, lots));
  while (lots > spec.minLot && lots * lossPerLot > maxRisk) {
    lots = Math.max(spec.minLot, +(lots - spec.lotStep).toFixed(2));
  }

  return +lots.toFixed(2);
}

/** P&L in USD. `price` is the current/exit price. */
export function unrealizedPnl(
  side: Side,
  entry: number,
  price: number,
  lots: number,
  symbol: string,
): number {
  const spec = getSymbol(symbol);
  const diff = side === "buy" ? price - entry : entry - price;
  return quoteToUsd(symbol, diff * lots * spec.contractSize, price);
}

export function formatLots(lots: number): string {
  return lots.toFixed(2);
}

export function riskLabel(equity: number, riskPercent: number): string {
  return `$${((equity * riskPercent) / 100).toFixed(2)} @ ${riskPercent}%`;
}
