import { existsSync, readFileSync } from "fs";
import { join } from "path";
import type { AccountConnection, Candle, Position, Side, Timeframe } from "../types";
import type { BrokerAdapter, BrokerQuote, OpenOrderParams } from "./types";

const BRIDGE =
  process.env.PULSE_MT5_BRIDGE_URL?.trim() || "http://127.0.0.1:8765";

function bridgeSecret(): string {
  const fromEnv = process.env.PULSE_MT5_BRIDGE_SECRET?.trim();
  if (fromEnv) return fromEnv;
  try {
    const file = join(process.cwd(), ".pulse-bridge-secret");
    if (existsSync(file)) {
      return readFileSync(file, "utf8").trim();
    }
  } catch {
    /* ignore */
  }
  return "";
}

type BridgeAccount = {
  id?: string;
  login: string;
  server: string;
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  currency: string;
  leverage: number;
  mode?: "demo" | "real";
  connected?: boolean;
  bridge?: string;
  terminalPath?: string;
};

async function bridgeFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T & { ok?: boolean; error?: string }> {
  const secret = bridgeSecret();
  const res = await fetch(`${BRIDGE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(secret
        ? {
            Authorization: `Bearer ${secret}`,
            "X-Pulse-Bridge-Token": secret,
          }
        : {}),
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(90_000),
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Local MT5 bridge error (${res.status})`);
  }
  return data;
}

export async function probeLocalMt5Bridge(): Promise<{
  ready: boolean;
  mt5Package: boolean;
  terminals: string[];
  error?: string;
}> {
  try {
    const secret = bridgeSecret();
    if (!secret) {
      return {
        ready: false,
        mt5Package: false,
        terminals: [],
        error: "Bridge secret missing — run START-PULSE-DESK.bat",
      };
    }
    const data = await bridgeFetch<{
      authenticated?: boolean;
      mt5Package?: boolean;
      terminals?: string[];
      mt5Error?: string;
    }>("/health", { method: "GET" });
    if (!data.authenticated) {
      return {
        ready: false,
        mt5Package: false,
        terminals: [],
        error: "Bridge rejected auth — restart START-PULSE-DESK.bat",
      };
    }
    return {
      ready: Boolean(data.mt5Package),
      mt5Package: Boolean(data.mt5Package),
      terminals: data.terminals ?? [],
      error: data.mt5Error || undefined,
    };
  } catch (err) {
    return {
      ready: false,
      mt5Package: false,
      terminals: [],
      error: err instanceof Error ? err.message : "Bridge offline",
    };
  }
}

/**
 * Talks to the local Python bridge on this PC (Exness MT5 terminal).
 * Credentials stay on the machine — never sent to MetaAPI / cloud.
 */
export class LocalMt5Broker implements BrokerAdapter {
  id = "local-mt5" as const;
  private account: AccountConnection | null = null;
  private sessionId: string | null = null;
  private meta = new Map<
    string,
    {
      botId: string;
      strategyId: string;
      comment: string;
      slMovedToBreakeven: boolean;
      trailCount: number;
    }
  >();

  async connect(params: {
    login: string;
    password: string;
    server: string;
    mode: "demo" | "real";
    riskPercent?: number;
    terminalPath?: string;
  }): Promise<AccountConnection> {
    const data = await bridgeFetch<{
      sessionId: string;
      account: BridgeAccount;
      note?: string;
    }>("/connect", {
      method: "POST",
      body: JSON.stringify({
        login: params.login,
        password: params.password,
        server: params.server,
        mode: params.mode,
        terminalPath: params.terminalPath,
      }),
    });

    this.sessionId = data.sessionId;
    this.account = {
      id: data.sessionId,
      mode: params.mode,
      login: data.account.login || params.login,
      server: data.account.server || params.server,
      connected: true,
      balance: Number(data.account.balance) || 0,
      equity: Number(data.account.equity) || 0,
      margin: Number(data.account.margin) || 0,
      freeMargin: Number(data.account.freeMargin) || 0,
      currency: data.account.currency || "USD",
      leverage: Number(data.account.leverage) || 0,
      bridge: "local-mt5",
      riskPercent: params.riskPercent ?? 1,
      mirrorEnabled: true,
    };
    this.meta.clear();
    return this.account;
  }

  async disconnect(): Promise<void> {
    if (this.sessionId) {
      try {
        await bridgeFetch("/disconnect", {
          method: "POST",
          body: JSON.stringify({ sessionId: this.sessionId }),
        });
      } catch {
        /* ignore */
      }
    }
    this.sessionId = null;
    this.account = null;
    this.meta.clear();
  }

  getAccount(): AccountConnection | null {
    return this.account;
  }

  private requireSession() {
    if (!this.sessionId || !this.account?.connected) {
      throw new Error("Not connected to local MT5");
    }
    return this.sessionId;
  }

  async getQuote(symbol: string): Promise<BrokerQuote> {
    const sessionId = this.requireSession();
    const data = await bridgeFetch<{ quote: BrokerQuote }>("/quote", {
      method: "POST",
      body: JSON.stringify({ sessionId, symbol }),
    });
    return data.quote;
  }

  async getCandles(
    symbol: string,
    timeframe: Timeframe,
    count: number,
  ): Promise<Candle[]> {
    const sessionId = this.requireSession();
    const data = await bridgeFetch<{ candles: Candle[] }>("/candles", {
      method: "POST",
      body: JSON.stringify({ sessionId, symbol, timeframe, count }),
    });
    return data.candles ?? [];
  }

  async openPosition(
    params: OpenOrderParams & { botId: string; strategyId: string },
  ): Promise<Position> {
    const sessionId = this.requireSession();
    const data = await bridgeFetch<{ positionId: string; price: number }>(
      "/open",
      {
        method: "POST",
        body: JSON.stringify({
          sessionId,
          symbol: params.symbol,
          side: params.side,
          lots: params.lots,
          sl: params.sl,
          tp: params.tp,
          comment: params.comment ?? `Pulse:${params.strategyId}`,
          botId: params.botId,
          strategyId: params.strategyId,
        }),
      },
    );
    this.meta.set(data.positionId, {
      botId: params.botId,
      strategyId: params.strategyId,
      comment: params.comment ?? "",
      slMovedToBreakeven: false,
      trailCount: 0,
    });
    const pos: Position = {
      id: data.positionId,
      accountId: this.account!.id,
      accountLogin: this.account!.login,
      botId: params.botId,
      strategyId: params.strategyId,
      symbol: params.symbol,
      side: params.side,
      lots: params.lots,
      entry: data.price,
      sl: params.sl,
      tp: params.tp,
      openTime: Date.now(),
      unrealized: 0,
      status: "open",
      slMovedToBreakeven: false,
      trailCount: 0,
      comment: params.comment ?? "",
    };
    await this.syncEquity();
    return pos;
  }

  async modifySl(positionId: string, sl: number): Promise<Position> {
    const sessionId = this.requireSession();
    await bridgeFetch("/modify_sl", {
      method: "POST",
      body: JSON.stringify({ sessionId, positionId, sl }),
    });
    const open = await this.listPositions();
    const pos = open.find((p) => p.id === positionId);
    if (!pos) throw new Error("Position not found after SL modify");
    return pos;
  }

  async closePosition(positionId: string, price?: number): Promise<Position> {
    void price;
    const sessionId = this.requireSession();
    const before = (await this.listPositions()).find((p) => p.id === positionId);
    await bridgeFetch("/close", {
      method: "POST",
      body: JSON.stringify({ sessionId, positionId }),
    });
    this.meta.delete(positionId);
    await this.syncEquity();
    if (!before) {
      throw new Error("Position closed but prior state missing");
    }
    return { ...before, status: "closed", closeTime: Date.now() };
  }

  async listPositions(): Promise<Position[]> {
    const sessionId = this.requireSession();
    const data = await bridgeFetch<{
      positions: Array<{
        id: string;
        symbol: string;
        side: Side;
        lots: number;
        entry: number;
        sl: number;
        tp: number;
        openTime: number;
        unrealized: number;
        comment?: string;
        botId?: string;
        strategyId?: string;
        slMovedToBreakeven?: boolean;
        trailCount?: number;
      }>;
    }>("/positions", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    });

    return (data.positions || []).map((p) => {
      const meta = this.meta.get(p.id);
      return {
        id: p.id,
        accountId: this.account!.id,
        accountLogin: this.account!.login,
        botId: meta?.botId || p.botId || "manual",
        strategyId: meta?.strategyId || p.strategyId || "manual",
        symbol: p.symbol,
        side: p.side,
        lots: p.lots,
        entry: p.entry,
        sl: p.sl,
        tp: p.tp,
        openTime: p.openTime,
        unrealized: p.unrealized,
        status: "open" as const,
        slMovedToBreakeven:
          meta?.slMovedToBreakeven ?? p.slMovedToBreakeven ?? false,
        trailCount: meta?.trailCount ?? p.trailCount ?? 0,
        comment: meta?.comment || p.comment || "",
      };
    });
  }

  async syncEquity(): Promise<AccountConnection> {
    const sessionId = this.requireSession();
    const data = await bridgeFetch<{ account: BridgeAccount }>("/account", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    });
    if (!this.account) throw new Error("Not connected");
    this.account = {
      ...this.account,
      balance: Number(data.account.balance) || this.account.balance,
      equity: Number(data.account.equity) || this.account.equity,
      margin: Number(data.account.margin) || 0,
      freeMargin: Number(data.account.freeMargin) || 0,
      currency: data.account.currency || this.account.currency,
      leverage: Number(data.account.leverage) || this.account.leverage,
      connected: true,
    };
    return this.account;
  }

  markSlState(
    positionId: string,
    state: { slMovedToBreakeven: boolean; trailCount: number },
  ) {
    const cur = this.meta.get(positionId);
    if (!cur) return;
    this.meta.set(positionId, { ...cur, ...state });
  }
}

export async function createLocalMt5Broker(): Promise<LocalMt5Broker | null> {
  const probe = await probeLocalMt5Bridge();
  if (!probe.ready) return null;
  return new LocalMt5Broker();
}
