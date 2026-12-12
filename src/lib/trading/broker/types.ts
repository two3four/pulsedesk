import type { AccountConnection, Candle, Position, Side, Timeframe } from "../types";

export interface BrokerQuote {
  symbol: string;
  bid: number;
  ask: number;
  time: number;
}

export interface OpenOrderParams {
  symbol: string;
  side: Side;
  lots: number;
  sl: number;
  tp: number;
  comment?: string;
}

export interface BrokerAdapter {
  id: "paper" | "local-mt5" | "metaapi";
  connect(params: {
    login: string;
    password: string;
    server: string;
    mode: "demo" | "real";
    riskPercent?: number;
    startingBalance?: number;
    terminalPath?: string;
  }): Promise<AccountConnection>;
  disconnect(): Promise<void>;
  getAccount(): AccountConnection | null;
  getQuote(symbol: string): Promise<BrokerQuote>;
  /** Completed real candles, oldest first. Only brokers with a live price feed implement this. */
  getCandles?(symbol: string, timeframe: Timeframe, count: number): Promise<Candle[]>;
  openPosition(
    params: OpenOrderParams & {
      botId: string;
      strategyId: string;
    },
  ): Promise<Position>;
  modifySl(positionId: string, sl: number): Promise<Position>;
  closePosition(positionId: string, price?: number): Promise<Position>;
  listPositions(): Promise<Position[]>;
  syncEquity(): Promise<AccountConnection>;
}
