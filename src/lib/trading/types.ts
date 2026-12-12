export type AccountMode = "demo" | "real" | "paper";

export type Side = "buy" | "sell";

export type BotStatus = "idle" | "running" | "paused" | "locked" | "error";

export type Timeframe = "M1" | "M5" | "M15" | "H1" | "H4";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Broker spread recorded for this bar, in price units (real MT5 candles only). */
  spread?: number | null;
}

export interface SymbolSpec {
  symbol: string;
  category: "metal" | "crypto" | "forex" | "index";
  digits: number;
  contractSize: number;
  minLot: number;
  maxLot: number;
  lotStep: number;
  typicalSpread: number;
  pipSize: number;
  session: "24x5" | "24x7";
}

export interface AccountConnection {
  id: string;
  mode: AccountMode;
  login: string;
  server: string;
  connected: boolean;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  currency: string;
  leverage: number;
  bridge: "paper" | "local-mt5" | "metaapi";
  /** Per-account risk % of equity used for lot sizing on mirrored trades */
  riskPercent: number;
  /** When false, bots still run but this account is skipped for new entries */
  mirrorEnabled: boolean;
  label?: string;
  lastError?: string;
}

export interface RiskConfig {
  riskPercent: number;
  maxOpenTrades: number;
  maxDailyLossPercent: number;
  preferBreakeven: boolean;
  breakevenBufferPips: number;
  trailAfterR: number;
  trailStepPips: number;
}

export interface Signal {
  symbol: string;
  side: Side;
  confidence: number;
  reason: string;
  slDistance: number;
  tpDistance: number;
}

export interface Position {
  id: string;
  accountId: string;
  accountLogin: string;
  botId: string;
  strategyId: string;
  symbol: string;
  side: Side;
  lots: number;
  entry: number;
  sl: number;
  tp: number;
  openTime: number;
  unrealized: number;
  status: "open" | "closed";
  closeTime?: number;
  closePrice?: number;
  pnl?: number;
  slMovedToBreakeven: boolean;
  trailCount: number;
  comment: string;
}

export interface StrategyMeta {
  id: string;
  name: string;
  description: string;
  symbols: string[];
  timeframe: Timeframe;
  style: "scalp" | "intraday" | "swing";
  markets: string[];
  /** Bars of history each signal sees (default 120). */
  lookback?: number;
  /**
   * Exit rule. Set: no take profit; stop to breakeven at +1R, then trail this many
   * ATRs behind the best price since entry. Omit: the pip-based smart SL.
   */
  trailAtr?: number;
  /** Short tag put in order comments, so trades are recognised after a restart. */
  commentTag?: string;
}

export interface BacktestResult {
  strategyId: string;
  strategyName: string;
  symbol: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netProfit: number;
  profitFactor: number;
  maxDrawdown: number;
  expectancy: number;
  score: number;
  equityCurve: { t: number; equity: number }[];
  /** "mt5" = real broker candles; "simulated" = synthetic feed (not evidence of anything). */
  dataSource: "mt5" | "simulated";
  /** First/last bar tested (ms). */
  from?: number;
  to?: number;
  /** Signals skipped because even the minimum lot exceeded the per-trade risk cap. */
  skippedTooRisky?: number;
  /** Set if equity reached zero (run stopped there). */
  blownAt?: number;
}

export interface BotInstance {
  id: string;
  name: string;
  strategyId: string;
  symbols: string[];
  status: BotStatus;
  locked: boolean;
  riskPercent: number;
  timeframe: Timeframe;
  /** Currently open positions for this bot (synced from brokers) */
  opened: number;
  /** Lifetime closed trades */
  closed: number;
  pnl: number;
  lastSignal?: string;
  lastTick?: number;
  /** True when every symbol is outside session (live MetaAPI); paper ignores sessions */
  marketClosed?: boolean;
}

export interface TournamentResult {
  runAt: number;
  days: number;
  balance: number;
  results: BacktestResult[];
  /** null when no strategy was profitable — nothing gets locked. */
  winnerId: string | null;
  winnerName: string | null;
  dataSource: "mt5" | "simulated";
  /** Strategy/symbol pairs that could not be tested, with the reason. */
  skipped: { strategyId: string; symbol: string; reason: string }[];
}

export interface TradeLogEntry {
  id: string;
  time: number;
  level: "info" | "trade" | "risk" | "error";
  message: string;
}
