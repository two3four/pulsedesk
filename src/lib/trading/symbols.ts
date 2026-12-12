import type { SymbolSpec } from "./types";

/** Exness-style symbols covering metals, crypto, forex majors, and indices. */
export const SYMBOLS: SymbolSpec[] = [
  {
    symbol: "XAUUSD",
    category: "metal",
    digits: 2,
    contractSize: 100,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.24, // median XAUUSDm spread measured on an Exness demo, Dec 2026
    pipSize: 0.01,
    session: "24x5",
  },
  {
    symbol: "XAGUSD",
    category: "metal",
    digits: 3,
    contractSize: 5000,
    minLot: 0.01,
    maxLot: 100,
    lotStep: 0.01,
    typicalSpread: 0.02,
    pipSize: 0.001,
    session: "24x5",
  },
  {
    symbol: "BTCUSD",
    category: "crypto",
    digits: 2,
    contractSize: 1,
    minLot: 0.01,
    maxLot: 50,
    lotStep: 0.01,
    typicalSpread: 6.4, // median BTCUSDm spread measured on an Exness demo, Dec 2026
    pipSize: 1,
    session: "24x7",
  },
  {
    symbol: "ETHUSD",
    category: "crypto",
    digits: 2,
    contractSize: 1,
    minLot: 0.01,
    maxLot: 100,
    lotStep: 0.01,
    typicalSpread: 1.2,
    pipSize: 0.1,
    session: "24x7",
  },
  {
    symbol: "EURUSD",
    category: "forex",
    digits: 5,
    contractSize: 100000,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.00008,
    pipSize: 0.0001,
    session: "24x5",
  },
  {
    symbol: "GBPUSD",
    category: "forex",
    digits: 5,
    contractSize: 100000,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.00012,
    pipSize: 0.0001,
    session: "24x5",
  },
  {
    symbol: "USDJPY",
    category: "forex",
    digits: 3,
    contractSize: 100000,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.012,
    pipSize: 0.01,
    session: "24x5",
  },
  {
    symbol: "USDCHF",
    category: "forex",
    digits: 5,
    contractSize: 100000,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.00012,
    pipSize: 0.0001,
    session: "24x5",
  },
  {
    symbol: "AUDUSD",
    category: "forex",
    digits: 5,
    contractSize: 100000,
    minLot: 0.01,
    maxLot: 200,
    lotStep: 0.01,
    typicalSpread: 0.0001,
    pipSize: 0.0001,
    session: "24x5",
  },
  {
    symbol: "USOIL",
    category: "index",
    digits: 2,
    contractSize: 100,
    minLot: 0.01,
    maxLot: 100,
    lotStep: 0.01,
    typicalSpread: 0.03,
    pipSize: 0.01,
    session: "24x5",
  },
  {
    symbol: "NAS100",
    category: "index",
    digits: 1,
    contractSize: 1,
    minLot: 0.1,
    maxLot: 100,
    lotStep: 0.1,
    typicalSpread: 1.2,
    pipSize: 0.1,
    session: "24x5",
  },
  {
    symbol: "US500",
    category: "index",
    digits: 1,
    contractSize: 1,
    minLot: 0.1,
    maxLot: 100,
    lotStep: 0.1,
    typicalSpread: 0.4,
    pipSize: 0.1,
    session: "24x5",
  },
];

export const SYMBOL_MAP = Object.fromEntries(
  SYMBOLS.map((s) => [s.symbol, s]),
) as Record<string, SymbolSpec>;

export const BASE_PRICES: Record<string, number> = {
  XAUUSD: 2650,
  XAGUSD: 31.2,
  BTCUSD: 97500,
  ETHUSD: 3550,
  EURUSD: 1.085,
  GBPUSD: 1.268,
  USDJPY: 149.2,
  USDCHF: 0.882,
  AUDUSD: 0.642,
  USOIL: 72.4,
  NAS100: 21200,
  US500: 5980,
};

export function getSymbol(symbol: string): SymbolSpec {
  const s = SYMBOL_MAP[symbol];
  if (!s) throw new Error(`Unknown symbol: ${symbol}`);
  return s;
}

export function isMarketOpen(
  symbol: string,
  now = Date.now(),
  opts?: { ignoreSession?: boolean },
): boolean {
  if (opts?.ignoreSession) return true;
  const spec = getSymbol(symbol);
  if (spec.session === "24x7") return true;
  const day = new Date(now).getUTCDay();
  // Fri 22:00 UTC close → Sun 22:00 UTC open (approx Exness FX)
  if (day === 6) return false;
  if (day === 5) {
    const hour = new Date(now).getUTCHours();
    return hour < 22;
  }
  if (day === 0) {
    const hour = new Date(now).getUTCHours();
    return hour >= 22;
  }
  return true;
}
