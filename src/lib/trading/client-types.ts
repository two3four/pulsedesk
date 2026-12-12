import type {
  AccountConnection,
  BacktestResult,
  BotInstance,
  Position,
  RiskConfig,
  StrategyMeta,
  TournamentResult,
  TradeLogEntry,
} from "./types";

export type DeskSnapshot = {
  account: AccountConnection | null;
  accounts: AccountConnection[];
  accountCount: number;
  totalEquity: number;
  totalBalance: number;
  usingMetaApi: boolean;
  metaApiConfigured: boolean;
  usingLocalMt5: boolean;
  localMt5Ready: boolean;
  localMt5Terminals: string[];
  localMt5Error?: string;
  risk: RiskConfig;
  bots: BotInstance[];
  logs: TradeLogEntry[];
  tournament: TournamentResult | null;
  lockedStrategyId: string | null;
  symbols: {
    symbol: string;
    category: string;
    session: string;
    open: boolean;
  }[];
  strategies: StrategyMeta[];
  viewerName?: string;
  viewerSimulated?: boolean;
  backtestLedger?: {
    days: number;
    seedBalance: number;
    kept: {
      strategyId: string;
      name: string;
      symbol: string;
      netProfit: number;
      winRate: number;
      profitFactor: number;
    }[];
    dropped: { name: string; symbol: string; netProfit: number }[];
  };
};

export type { BacktestResult, Position, AccountConnection };
