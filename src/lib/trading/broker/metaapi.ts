import { liveQuote } from "../market-data";
import { getSymbol } from "../symbols";
import type { AccountConnection, Position, Side } from "../types";
import type { BrokerAdapter, BrokerQuote, OpenOrderParams } from "./types";

type PositionMeta = {
  botId: string;
  strategyId: string;
  comment: string;
  slMovedToBreakeven: boolean;
  trailCount: number;
};

type MetaPosition = {
  id: string;
  symbol: string;
  type: string;
  volume: number;
  openPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  profit?: number;
  time?: string;
  comment?: string;
};

/**
 * Live MetaAPI bridge for Exness MT5.
 * Opens, lists, modifies SL, and closes against the real terminal only.
 * Never falls back to a paper book for live fills (that could desync risk control).
 * Connecting sends MT5 login/password/server to MetaAPI provisioning (documented in README).
 */
export class MetaApiBroker implements BrokerAdapter {
  id = "metaapi" as const;
  private account: AccountConnection | null = null;
  private accountId: string | null = null;
  private token: string;
  private meta = new Map<string, PositionMeta>();

  constructor(token: string) {
    this.token = token;
  }

  private headers() {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      "auth-token": this.token,
    };
  }

  private clientBase() {
    return `https://mt-client-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts/${this.accountId}`;
  }

  async connect(params: {
    login: string;
    password: string;
    server: string;
    mode: "demo" | "real";
    riskPercent?: number;
  }): Promise<AccountConnection> {
    // MT5 password is sent to MetaAPI provisioning so they can run the cloud terminal.
    const createRes = await fetch(
      "https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts",
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          name: `PulseDesk-${params.mode}-${params.login}`,
          type: "cloud",
          login: params.login,
          password: params.password,
          server: params.server,
          platform: "mt5",
          magic: 240812,
        }),
      },
    );

    if (!createRes.ok) {
      const text = await createRes.text();
      if (createRes.status === 400 || createRes.status === 409) {
        const listed = await this.findExisting(params.login, params.server);
        if (listed) {
          this.accountId = listed;
        } else {
          throw new Error(`MetaAPI reject: ${text.slice(0, 240)}`);
        }
      } else if (createRes.status === 401 || createRes.status === 403) {
        throw new Error("MetaAPI token invalid or unauthorized");
      } else {
        throw new Error(`MetaAPI error ${createRes.status}: ${text.slice(0, 240)}`);
      }
    } else {
      const body = (await createRes.json()) as { id?: string };
      if (!body.id) throw new Error("MetaAPI did not return account id");
      this.accountId = body.id;
    }

    await fetch(
      `https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts/${this.accountId}/deploy`,
      { method: "POST", headers: this.headers() },
    ).catch(() => undefined);

    // Wait briefly for deploy, then require real account info
    let info: Awaited<ReturnType<MetaApiBroker["fetchAccountInformation"]>> | null =
      null;
    for (let i = 0; i < 8; i++) {
      try {
        info = await this.fetchAccountInformation(true);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (!info) {
      throw new Error(
        "MetaAPI terminal not ready yet — wait for deploy, then reconnect",
      );
    }

    const localId = `meta-${this.accountId}`;
    this.account = {
      id: localId,
      mode: params.mode,
      login: params.login,
      server: params.server,
      connected: true,
      balance: info.balance,
      equity: info.equity,
      margin: info.margin,
      freeMargin: info.freeMargin,
      currency: info.currency,
      leverage: info.leverage,
      bridge: "metaapi",
      riskPercent: params.riskPercent ?? 1,
      mirrorEnabled: true,
    };
    this.meta.clear();
    return this.account;
  }

  private async findExisting(
    login: string,
    server: string,
  ): Promise<string | null> {
    const res = await fetch(
      "https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts",
      { headers: this.headers() },
    );
    if (!res.ok) return null;
    const list = (await res.json()) as {
      id: string;
      login?: string;
      server?: string;
    }[];
    const hit = list.find(
      (a) => String(a.login) === String(login) && a.server === server,
    );
    return hit?.id ?? null;
  }

  private async fetchAccountInformation(requireOk = false): Promise<{
    balance: number;
    equity: number;
    margin: number;
    freeMargin: number;
    currency: string;
    leverage: number;
  }> {
    if (!this.accountId) throw new Error("No MetaAPI account");
    const res = await fetch(`${this.clientBase()}/account-information`, {
      headers: this.headers(),
    });
    if (!res.ok) {
      if (requireOk) throw new Error(`account-information ${res.status}`);
      throw new Error(`MetaAPI account-information failed (${res.status})`);
    }
    return (await res.json()) as {
      balance: number;
      equity: number;
      margin: number;
      freeMargin: number;
      currency: string;
      leverage: number;
    };
  }

  async disconnect(): Promise<void> {
    this.account = null;
    this.accountId = null;
    this.meta.clear();
  }

  getAccount(): AccountConnection | null {
    return this.account;
  }

  async getQuote(symbol: string): Promise<BrokerQuote> {
    getSymbol(symbol);
    if (!this.accountId) throw new Error("Not connected");
    const res = await fetch(
      `${this.clientBase()}/symbols/${encodeURIComponent(symbol)}/current-price`,
      { headers: this.headers() },
    );
    if (!res.ok) {
      // Quote failure: use synthetic mid only for UI; never for fills
      const q = liveQuote(symbol);
      return { symbol, ...q };
    }
    const data = (await res.json()) as {
      bid: number;
      ask: number;
      time?: string;
    };
    return {
      symbol,
      bid: data.bid,
      ask: data.ask,
      time: data.time ? Date.parse(data.time) : Date.now(),
    };
  }

  private async trade(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.accountId) throw new Error("Not connected");
    const res = await fetch(`${this.clientBase()}/trade`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = { raw: text.slice(0, 200) };
    }
    if (!res.ok) {
      const msg =
        (typeof json.message === "string" && json.message) ||
        (typeof json.error === "string" && json.error) ||
        text.slice(0, 240) ||
        `HTTP ${res.status}`;
      throw new Error(`MetaAPI trade failed: ${msg}`);
    }
    const stringCode = String(json.stringCode ?? json.result ?? "");
    if (
      stringCode &&
      !stringCode.includes("DONE") &&
      !stringCode.includes("TRADE_RETCODE_DONE") &&
      stringCode !== "OK"
    ) {
      // Some MetaAPI responses use numeric retcode 10009 = DONE
      const numeric = Number(json.numericCode ?? json.retcode ?? 0);
      if (numeric !== 10009 && numeric !== 0) {
        throw new Error(`MetaAPI trade rejected: ${stringCode}`);
      }
    }
    return json;
  }

  async openPosition(
    params: OpenOrderParams & { botId: string; strategyId: string },
  ): Promise<Position> {
    if (!this.accountId || !this.account) throw new Error("Not connected");

    const result = await this.trade({
      actionType: params.side === "buy" ? "ORDER_TYPE_BUY" : "ORDER_TYPE_SELL",
      symbol: params.symbol,
      volume: params.lots,
      stopLoss: params.sl,
      takeProfit: params.tp,
      comment: (params.comment ?? "PulseDesk").slice(0, 31),
    });

    const positionId = String(
      result.positionId ?? result.orderId ?? result.id ?? "",
    );
    if (!positionId) {
      // Order may have filled — refresh positions and take the newest match
      const open = await this.fetchRemotePositions();
      const match = open
        .filter((p) => p.symbol === params.symbol)
        .sort((a, b) => {
          const ta = a.time ? Date.parse(a.time) : 0;
          const tb = b.time ? Date.parse(b.time) : 0;
          return tb - ta;
        })[0];
      if (!match) {
        throw new Error("MetaAPI filled but returned no position id");
      }
      return this.toPosition(match, {
        botId: params.botId,
        strategyId: params.strategyId,
        comment: params.comment ?? "",
        slMovedToBreakeven: false,
        trailCount: 0,
      });
    }

    const meta: PositionMeta = {
      botId: params.botId,
      strategyId: params.strategyId,
      comment: params.comment ?? "",
      slMovedToBreakeven: false,
      trailCount: 0,
    };
    this.meta.set(positionId, meta);

    // Prefer live position snapshot
    const remote = await this.fetchRemotePositions();
    const found = remote.find((p) => String(p.id) === positionId);
    if (found) return this.toPosition(found, meta);

    const q = await this.getQuote(params.symbol);
    const entry = params.side === "buy" ? q.ask : q.bid;
    return {
      id: positionId,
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
  }

  async modifySl(positionId: string, sl: number): Promise<Position> {
    if (!this.accountId || !this.account) throw new Error("Not connected");
    const open = await this.listPositions();
    const current = open.find((p) => p.id === positionId);
    if (!current) throw new Error("Position not found on MetaAPI terminal");

    await this.trade({
      actionType: "POSITION_MODIFY",
      positionId,
      stopLoss: sl,
      takeProfit: current.tp,
    });

    const meta = this.meta.get(positionId) ?? {
      botId: current.botId,
      strategyId: current.strategyId,
      comment: current.comment,
      slMovedToBreakeven: current.slMovedToBreakeven,
      trailCount: current.trailCount,
    };
    if (sl !== current.sl) {
      // Caller tracks BE/trail flags on the Position it holds; persist comment tags
      this.meta.set(positionId, meta);
    }

    const refreshed = (await this.listPositions()).find((p) => p.id === positionId);
    if (!refreshed) throw new Error("Position missing after modify");
    return { ...refreshed, sl };
  }

  async closePosition(positionId: string, _price?: number): Promise<Position> {
    if (!this.accountId || !this.account) throw new Error("Not connected");
    void _price;
    const before = (await this.listPositions()).find((p) => p.id === positionId);
    if (!before) throw new Error("Position not found on MetaAPI terminal");

    await this.trade({
      actionType: "POSITION_CLOSE_ID",
      positionId,
    });

    const meta = this.meta.get(positionId);
    this.meta.delete(positionId);
    const closed: Position = {
      ...before,
      status: "closed",
      closeTime: Date.now(),
      closePrice: before.entry,
      pnl: before.unrealized,
      unrealized: 0,
      botId: meta?.botId ?? before.botId,
      strategyId: meta?.strategyId ?? before.strategyId,
    };
    return closed;
  }

  private async fetchRemotePositions(): Promise<MetaPosition[]> {
    if (!this.accountId) return [];
    const res = await fetch(`${this.clientBase()}/positions`, {
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`MetaAPI positions failed (${res.status})`);
    }
    const data = (await res.json()) as MetaPosition[];
    return Array.isArray(data) ? data : [];
  }

  private toPosition(raw: MetaPosition, meta?: PositionMeta): Position {
    if (!this.account) throw new Error("Not connected");
    const side: Side =
      String(raw.type).toUpperCase().includes("SELL") ||
      String(raw.type).toUpperCase().includes("SHORT")
        ? "sell"
        : "buy";
    const id = String(raw.id);
    const stored = meta ?? this.meta.get(id);
    return {
      id,
      accountId: this.account.id,
      accountLogin: this.account.login,
      botId: stored?.botId ?? "external",
      strategyId: stored?.strategyId ?? "external",
      symbol: raw.symbol,
      side,
      lots: Number(raw.volume),
      entry: Number(raw.openPrice),
      sl: Number(raw.stopLoss ?? 0),
      tp: Number(raw.takeProfit ?? 0),
      openTime: raw.time ? Date.parse(raw.time) : Date.now(),
      unrealized: Number(raw.profit ?? 0),
      status: "open",
      slMovedToBreakeven: stored?.slMovedToBreakeven ?? false,
      trailCount: stored?.trailCount ?? 0,
      comment: stored?.comment ?? raw.comment ?? "",
    };
  }

  async listPositions(): Promise<Position[]> {
    if (!this.accountId || !this.account) return [];
    const remote = await this.fetchRemotePositions();
    const liveIds = new Set(remote.map((p) => String(p.id)));
    for (const id of [...this.meta.keys()]) {
      if (!liveIds.has(id)) this.meta.delete(id);
    }
    return remote.map((p) => this.toPosition(p));
  }

  async syncEquity(): Promise<AccountConnection> {
    if (!this.account) throw new Error("Not connected");
    const info = await this.fetchAccountInformation(true);
    this.account.balance = info.balance;
    this.account.equity = info.equity;
    this.account.margin = info.margin;
    this.account.freeMargin = info.freeMargin;
    this.account.currency = info.currency;
    this.account.leverage = info.leverage;
    return this.account;
  }

  /** Persist BE/trail flags after desk updates a live position */
  markSlState(
    positionId: string,
    state: { slMovedToBreakeven: boolean; trailCount: number },
  ) {
    const cur = this.meta.get(positionId);
    if (!cur) return;
    this.meta.set(positionId, { ...cur, ...state });
  }
}

export function createLiveBroker(): BrokerAdapter | null {
  const token = process.env.METAAPI_TOKEN?.trim();
  if (!token) return null;
  return new MetaApiBroker(token);
}
