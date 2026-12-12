import { liveQuote } from "../market-data";
import { unrealizedPnl } from "../risk";
import { getSymbol } from "../symbols";
import type { AccountConnection, Position } from "../types";
import type { BrokerAdapter, BrokerQuote, OpenOrderParams } from "./types";

function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export class PaperBroker implements BrokerAdapter {
  id = "paper" as const;
  private account: AccountConnection | null = null;
  private positions: Position[] = [];
  private closed: Position[] = [];
  private accountId = uid("acct");

  async connect(params: {
    login: string;
    password: string;
    server: string;
    mode: "demo" | "real";
    riskPercent?: number;
    startingBalance?: number;
  }): Promise<AccountConnection> {
    void params.password;
    const derived =
      params.startingBalance ??
      (params.mode === "demo"
        ? 5_000 + (Number(params.login.slice(-4)) % 50) * 200
        : Math.max(500, Number(params.login.slice(-4)) || 5_000));
    this.accountId = uid("acct");
    this.account = {
      id: this.accountId,
      mode: params.mode,
      login: params.login,
      server: params.server,
      connected: true,
      balance: derived,
      equity: derived,
      margin: 0,
      freeMargin: derived,
      currency: "USD",
      leverage: 500,
      bridge: "paper",
      riskPercent: params.riskPercent ?? 1,
      mirrorEnabled: true,
    };
    this.positions = [];
    this.closed = [];
    return this.account;
  }

  async disconnect(): Promise<void> {
    this.account = null;
    this.positions = [];
  }

  getAccount(): AccountConnection | null {
    return this.account;
  }

  async getQuote(symbol: string): Promise<BrokerQuote> {
    getSymbol(symbol);
    const q = liveQuote(symbol);
    return { symbol, ...q };
  }

  async openPosition(
    params: OpenOrderParams & { botId: string; strategyId: string },
  ): Promise<Position> {
    if (!this.account?.connected) throw new Error("Not connected");
    const q = await this.getQuote(params.symbol);
    const entry = params.side === "buy" ? q.ask : q.bid;
    const pos: Position = {
      id: uid("pos"),
      accountId: this.account.id,
      accountLogin: this.account.login,
      botId: params.botId,
      strategyId: params.strategyId,
      symbol: params.symbol,
      side: params.side,
      lots: params.lots,
      entry,
      sl: params.sl,
      tp: params.tp,
      openTime: Date.now(),
      unrealized: 0,
      status: "open",
      slMovedToBreakeven: false,
      trailCount: 0,
      comment: params.comment ?? "",
    };
    this.positions.push(pos);
    await this.syncEquity();
    return pos;
  }

  async modifySl(positionId: string, sl: number): Promise<Position> {
    const pos = this.positions.find((p) => p.id === positionId);
    if (!pos) throw new Error("Position not found");
    pos.sl = sl;
    return pos;
  }

  async closePosition(positionId: string, price?: number): Promise<Position> {
    const idx = this.positions.findIndex((p) => p.id === positionId);
    if (idx < 0) throw new Error("Position not found");
    const pos = this.positions[idx]!;
    const q = await this.getQuote(pos.symbol);
    const exit = price ?? (pos.side === "buy" ? q.bid : q.ask);
    const pnl = unrealizedPnl(pos.side, pos.entry, exit, pos.lots, pos.symbol);
    pos.status = "closed";
    pos.closeTime = Date.now();
    pos.closePrice = exit;
    pos.pnl = +pnl.toFixed(2);
    pos.unrealized = 0;
    this.positions.splice(idx, 1);
    this.closed.unshift(pos);
    if (this.account) {
      this.account.balance += pnl;
    }
    await this.syncEquity();
    return pos;
  }

  async listPositions(): Promise<Position[]> {
    for (const pos of this.positions) {
      const q = await this.getQuote(pos.symbol);
      const px = pos.side === "buy" ? q.bid : q.ask;
      pos.unrealized = +unrealizedPnl(
        pos.side,
        pos.entry,
        px,
        pos.lots,
        pos.symbol,
      ).toFixed(2);
    }
    return [...this.positions];
  }

  listClosed(): Position[] {
    return [...this.closed];
  }

  async syncEquity(): Promise<AccountConnection> {
    if (!this.account) throw new Error("Not connected");
    const open = await this.listPositions();
    const unrealized = open.reduce((s, p) => s + p.unrealized, 0);
    this.account.equity = +(this.account.balance + unrealized).toFixed(2);
    this.account.margin = +open.reduce((s, p) => s + p.lots * 100, 0).toFixed(2);
    this.account.freeMargin = +(this.account.equity - this.account.margin).toFixed(2);
    return this.account;
  }
}
