import {
  backtestBars,
  backtestStrategy,
  SIGNAL_WINDOW,
  timeframeMs,
} from "./backtest";
import {
  createLocalMt5Broker,
  probeLocalMt5Bridge,
} from "./broker/local-mt5";
import { PaperBroker } from "./broker/paper";
import type { BrokerAdapter } from "./broker/types";
import { generateCandles } from "./market-data";
import {
  calcLotSize,
  DEFAULT_RISK,
  MAX_RISK_FRACTION,
  unrealizedPnl,
} from "./risk";
import { computeAtrTrail, computeSmartSl, hitStopOrTarget } from "./smart-sl";
import {
  generateSignal,
  getStrategy,
  GOLD_TREND_TAG,
  STRATEGIES,
} from "./strategies";
import { isMarketOpen, SYMBOLS } from "./symbols";
import { LAST_BACKTEST_LEDGER } from "./backtest-ledger";
import { runTournament, type CandleSource } from "./tournament";
import type {
  AccountConnection,
  BotInstance,
  Candle,
  Position,
  RiskConfig,
  Timeframe,
  TournamentResult,
  TradeLogEntry,
} from "./types";

/** Last completed bar each bot traded on, per symbol, so one bar gives at most one entry. */
const lastTradedBar = new Map<string, number>();
/** Throttle for "no real candles" warnings so a broken feed doesn't flood the log. */
const feedWarnedAt = new Map<string, number>();

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

type AccountSlot = {
  id: string;
  broker: BrokerAdapter;
  riskPercent: number;
  mirrorEnabled: boolean;
  dailyPnlAnchorBalance: number;
  /** Live local MT5 (or legacy MetaAPI) — not paper */
  usingLive: boolean;
};

type BridgeStatus = {
  ready: boolean;
  terminals: string[];
  error?: string;
  checkedAt: number;
};

let bridgeStatus: BridgeStatus = {
  ready: false,
  terminals: [],
  checkedAt: 0,
};

export async function refreshLocalMt5Status(force = false) {
  if (!force && Date.now() - bridgeStatus.checkedAt < 5_000) {
    return bridgeStatus;
  }
  const probe = await probeLocalMt5Bridge();
  bridgeStatus = {
    ready: probe.ready,
    terminals: probe.terminals,
    error: probe.error,
    checkedAt: Date.now(),
  };
  return bridgeStatus;
}

type DeskState = {
  slots: AccountSlot[];
  risk: RiskConfig;
  bots: BotInstance[];
  logs: TradeLogEntry[];
  tournament: TournamentResult | null;
  lockedStrategyId: string | null;
};

const globalKey = "__pulse_desk_by_owner_v2__";

function defaultBots(): BotInstance[] {
  return STRATEGIES.map((s) => ({
    id: uid("bot"),
    name: s.name,
    strategyId: s.id,
    symbols: [...s.symbols],
    status: "idle" as const,
    locked: false,
    riskPercent: DEFAULT_RISK.riskPercent,
    timeframe: s.timeframe,
    opened: 0,
    closed: 0,
    pnl: 0,
  }));
}

/** One isolated desk per signed-in viewer (and per preview/production stage). */
function getState(ownerKey: string): DeskState {
  if (!ownerKey) throw new Error("Missing desk owner");
  const g = globalThis as typeof globalThis & {
    [globalKey]?: Map<string, DeskState>;
  };
  if (!g[globalKey]) g[globalKey] = new Map();
  let state = g[globalKey].get(ownerKey);
  if (!state) {
    state = {
      slots: [],
      risk: { ...DEFAULT_RISK },
      bots: defaultBots(),
      logs: [],
      tournament: null,
      lockedStrategyId: null,
    };
    pushLog(
      state,
      "info",
      "Pulse Desk online — your accounts stay private to this signed-in session",
    );
    g[globalKey].set(ownerKey, state);
  }
  for (const s of STRATEGIES) {
    if (!state.bots.some((b) => b.strategyId === s.id)) {
      const bot = defaultBots().find((b) => b.strategyId === s.id)!;
      state.bots.unshift(bot);
    }
  }
  return state;
}

function pushLog(
  state: DeskState,
  level: TradeLogEntry["level"],
  message: string,
) {
  state.logs.unshift({
    id: uid("log"),
    time: Date.now(),
    level,
    message,
  });
  state.logs = state.logs.slice(0, 200);
}

function slotAccount(slot: AccountSlot): AccountConnection | null {
  const acct = slot.broker.getAccount();
  if (!acct) return null;
  return {
    ...acct,
    id: slot.id,
    riskPercent: slot.riskPercent,
    mirrorEnabled: slot.mirrorEnabled,
  };
}

function connectedSlots(state: DeskState): AccountSlot[] {
  return state.slots.filter((s) => s.broker.getAccount()?.connected);
}

export function getDeskSnapshot(ownerKey: string) {
  const state = getState(ownerKey);
  const accounts = connectedSlots(state)
    .map(slotAccount)
    .filter((a): a is AccountConnection => Boolean(a));

  const totalEquity = accounts.reduce((s, a) => s + a.equity, 0);
  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const paperOnly =
    state.slots.length > 0 && state.slots.every((s) => !s.usingLive);

  const bots = state.bots.map((b) => {
    const sessionClosed = b.symbols.every((sym) => !isMarketOpen(sym));
    return {
      ...b,
      // Live MT5 cannot trade closed sessions; paper still can
      marketClosed: sessionClosed && !paperOnly,
    };
  });

  return {
    account: accounts[0] ?? null,
    accounts,
    accountCount: accounts.length,
    totalEquity: +totalEquity.toFixed(2),
    totalBalance: +totalBalance.toFixed(2),
    usingMetaApi: false,
    metaApiConfigured: false,
    usingLocalMt5: state.slots.some((s) => s.broker.id === "local-mt5"),
    localMt5Ready: bridgeStatus.ready,
    localMt5Terminals: bridgeStatus.terminals,
    localMt5Error: bridgeStatus.error,
    risk: state.risk,
    bots,
    logs: state.logs.slice(0, 60),
    tournament: state.tournament,
    lockedStrategyId: state.lockedStrategyId,
    symbols: SYMBOLS.map((s) => ({
      symbol: s.symbol,
      category: s.category,
      session: s.session,
      open: isMarketOpen(s.symbol),
    })),
    strategies: STRATEGIES,
    backtestLedger: LAST_BACKTEST_LEDGER,
  };
}

export async function connectAccount(ownerKey: string, input: {
  login: string;
  password: string;
  server: string;
  mode: "demo" | "real";
  forcePaper?: boolean;
  riskPercent?: number;
  label?: string;
  terminalPath?: string;
}): Promise<{ account: AccountConnection; accounts: AccountConnection[]; note: string }> {
  const state = getState(ownerKey);
  const login = input.login.trim();
  const server = input.server.trim();
  if (!login || !input.password || !server) {
    throw new Error("Login, password, and server are required");
  }

  const riskPercent = Math.min(
    3,
    Math.max(0.1, Number(input.riskPercent) || state.risk.riskPercent),
  );

  // Replace existing same login@server
  const existingIdx = state.slots.findIndex((s) => {
    const a = s.broker.getAccount();
    return a && a.login === login && a.server === server;
  });
  if (existingIdx >= 0) {
    await state.slots[existingIdx]!.broker.disconnect();
    state.slots.splice(existingIdx, 1);
  }

  let note = "";
  let broker: BrokerAdapter;
  let usingLive = false;

  await refreshLocalMt5Status(true);
  const local = !input.forcePaper ? await createLocalMt5Broker() : null;

  if (local) {
    try {
      const account = await local.connect({
        login,
        password: input.password,
        server,
        mode: input.mode,
        riskPercent,
        terminalPath: input.terminalPath,
      });
      broker = local;
      usingLive = true;
      account.riskPercent = riskPercent;
      account.mirrorEnabled = true;
      if (input.label) account.label = input.label;
      note =
        "Connected to local Exness MT5 on this PC (no cloud API). Add more accounts the same way — each needs its own MT5 terminal/portable copy for simultaneous login.";
      pushLog(
        state,
        "info",
        `Added ${input.mode} ${login}@${server} via local MT5 (risk ${riskPercent}%)`,
      );
    } catch (err) {
      note = err instanceof Error ? err.message : "Local MT5 connect failed";
      pushLog(
        state,
        "error",
        `Local MT5 failed for ${login}: ${note} — paper fallback`,
      );
      broker = new PaperBroker();
      await broker.connect({
        login,
        password: input.password,
        server,
        mode: input.mode,
        riskPercent,
      });
    }
  } else {
    note = input.forcePaper
      ? "Paper bridge — simulated fills; lots still scale per equity/risk."
      : "Local MT5 bridge offline — run START-PULSE-DESK.bat on Windows with Exness MT5 installed. Using paper simulation for now.";
    broker = new PaperBroker();
    await broker.connect({
      login,
      password: input.password,
      server,
      mode: input.mode,
      riskPercent,
    });
  }

  const acct = broker.getAccount();
  if (!acct) throw new Error("Connect failed");
  acct.mode = input.mode;
  acct.riskPercent = riskPercent;
  acct.mirrorEnabled = true;
  if (input.label) acct.label = input.label;

  const slot: AccountSlot = {
    id: acct.id,
    broker,
    riskPercent,
    mirrorEnabled: true,
    dailyPnlAnchorBalance: acct.balance,
    usingLive,
  };
  state.slots.push(slot);

  pushLog(
    state,
    "info",
    `Mirror set: ${state.slots.length} account(s). Same signals → sized lots on each.`,
  );

  const snap = getDeskSnapshot(ownerKey);
  return {
    account: slotAccount(slot)!,
    accounts: snap.accounts,
    note,
  };
}

function resetBotRuntime(b: BotInstance, status: BotInstance["status"]): BotInstance {
  return {
    ...b,
    status,
    opened: 0,
    closed: 0,
    pnl: 0,
    lastSignal: undefined,
    lastTick: undefined,
    marketClosed: false,
  };
}

async function syncBotOpenCounts(state: DeskState) {
  const positions: Position[] = [];
  for (const slot of connectedSlots(state)) {
    const open = await slot.broker.listPositions();
    positions.push(...open);
  }
  const openByBot = new Map<string, number>();
  for (const p of positions) {
    openByBot.set(p.botId, (openByBot.get(p.botId) ?? 0) + 1);
  }
  const paperOnly =
    state.slots.length > 0 && state.slots.every((s) => !s.usingLive);
  for (const bot of state.bots) {
    bot.opened = openByBot.get(bot.id) ?? 0;
    bot.marketClosed = bot.symbols.every(
      (sym) => !isMarketOpen(sym, Date.now(), { ignoreSession: paperOnly }),
    );
  }
}

export async function disconnectAccount(ownerKey: string, accountId?: string) {
  const state = getState(ownerKey);
  if (!accountId) {
    for (const slot of state.slots) {
      await slot.broker.disconnect();
    }
    state.slots = [];
    state.bots = state.bots.map((b) =>
      resetBotRuntime(b, b.locked ? "locked" : "idle"),
    );
    pushLog(state, "info", "Disconnected all accounts");
    return;
  }

  const idx = state.slots.findIndex((s) => s.id === accountId);
  if (idx < 0) throw new Error("Account not found");
  const login = state.slots[idx]!.broker.getAccount()?.login ?? accountId;
  await state.slots[idx]!.broker.disconnect();
  state.slots.splice(idx, 1);
  pushLog(state, "info", `Removed account ${login}`);

  if (state.slots.length === 0) {
    state.bots = state.bots.map((b) =>
      resetBotRuntime(b, b.locked ? "locked" : "idle"),
    );
  } else {
    await syncBotOpenCounts(state);
  }
}

export function updateAccountRisk(
  ownerKey: string,
  accountId: string,
  patch: { riskPercent?: number; mirrorEnabled?: boolean; label?: string },
) {
  const state = getState(ownerKey);
  const slot = state.slots.find((s) => s.id === accountId);
  if (!slot) throw new Error("Account not found");
  if (patch.riskPercent != null) {
    slot.riskPercent = Math.min(3, Math.max(0.1, Number(patch.riskPercent)));
  }
  if (patch.mirrorEnabled != null) {
    slot.mirrorEnabled = Boolean(patch.mirrorEnabled);
  }
  const acct = slot.broker.getAccount();
  if (acct) {
    acct.riskPercent = slot.riskPercent;
    acct.mirrorEnabled = slot.mirrorEnabled;
    if (patch.label != null) acct.label = patch.label;
  }
  pushLog(
    state,
    "risk",
    `Account ${acct?.login ?? accountId}: risk ${slot.riskPercent}% · mirror ${slot.mirrorEnabled ? "on" : "off"}`,
  );
  return slotAccount(slot);
}

export function updateRisk(ownerKey: string, partial: Partial<RiskConfig>) {
  const state = getState(ownerKey);
  state.risk = { ...state.risk, ...partial };
  pushLog(state, "risk", `Global risk defaults: ${state.risk.riskPercent}% / trade`);
  return state.risk;
}

/** Real-history candle source from the first connected live MT5 account, if any. */
function liveCandleSource(state: DeskState): CandleSource | undefined {
  const live = connectedSlots(state).find((s) => s.usingLive && s.broker.getCandles);
  if (!live) return undefined;
  return (symbol, timeframe, bars) => live.broker.getCandles!(symbol, timeframe, bars);
}

export async function runDeskTournament(ownerKey: string, days = 45) {
  const state = getState(ownerKey);
  const balance =
    connectedSlots(state).reduce(
      (s, slot) => s + (slot.broker.getAccount()?.balance ?? 0),
      0,
    ) || 10_000;
  const getCandles = liveCandleSource(state);
  const tournament = await runTournament({
    days,
    balance,
    risk: state.risk,
    getCandles,
  });
  state.tournament = tournament;

  for (const s of tournament.skipped) {
    pushLog(state, "risk", `Tournament skipped ${s.strategyId} on ${s.symbol}: ${s.reason}`);
  }
  if (tournament.dataSource === "simulated") {
    pushLog(
      state,
      "risk",
      "Tournament ran on SIMULATED prices (no live MT5 account connected) — results say nothing about real performance.",
    );
  }

  if (!tournament.winnerId) {
    // Nothing made money: lock nothing, and stop any running bot.
    state.lockedStrategyId = null;
    state.bots = state.bots.map((b) => ({
      ...b,
      locked: false,
      status: b.status === "running" || b.status === "locked" ? "paused" : b.status,
      name: getStrategy(b.strategyId).name,
    }));
    pushLog(
      state,
      "risk",
      `No strategy was profitable over ${days} days of ${tournament.dataSource === "mt5" ? "real MT5" : "simulated"} history — nothing locked, bots paused.`,
    );
    return tournament;
  }

  state.lockedStrategyId = tournament.winnerId;

  state.bots = state.bots.map((b) => {
    const isWinner = b.strategyId === tournament.winnerId;
    return {
      ...b,
      locked: isWinner,
      status: isWinner ? "locked" : b.status === "running" ? "paused" : "idle",
      name: isWinner
        ? `${getStrategy(b.strategyId).name} ★`
        : getStrategy(b.strategyId).name,
    };
  });

  for (const b of state.bots) {
    if (!b.locked && b.status === "running") b.status = "paused";
  }

  pushLog(
    state,
    "info",
    `Tournament (${tournament.dataSource === "mt5" ? "real MT5 history" : "simulated prices"}) locked winner: ${tournament.winnerName} (${tournament.winnerId})`,
  );
  const winnerBot = state.bots.find((b) => b.strategyId === tournament.winnerId);
  if (winnerBot?.symbols.every((sym) => !isMarketOpen(sym))) {
    pushLog(
      state,
      "risk",
      `${tournament.winnerName} symbols are outside the live session right now. Paper mode can still simulate; live MT5 must wait or unlock a 24×7 bot.`,
    );
  }
  return tournament;
}

export function setBotStatus(ownerKey: string, botId: string, status: "running" | "paused" | "idle") {
  const state = getState(ownerKey);
  const bot = state.bots.find((b) => b.id === botId);
  if (!bot) throw new Error("Bot not found");
  if (state.lockedStrategyId && bot.strategyId !== state.lockedStrategyId) {
    if (status === "running") {
      throw new Error(
        "Only the locked tournament winner can run. Unlock or re-run tournament.",
      );
    }
  }
  const slots = connectedSlots(state);
  if (slots.length === 0 && status === "running") {
    throw new Error("Connect at least one Exness account first");
  }
  const paperOnly = slots.length > 0 && slots.every((s) => !s.usingLive);
  if (status === "running") {
    const closed = bot.symbols.every(
      (sym) => !isMarketOpen(sym, Date.now(), { ignoreSession: paperOnly }),
    );
    if (closed) {
      throw new Error(
        `${bot.symbols.join(", ")} market is closed right now. Unlock and start a 24×7 bot (e.g. BTC/ETH), or wait for the session.`,
      );
    }
  }
  bot.status = bot.locked && status === "idle" ? "locked" : status;
  pushLog(state, "info", `${bot.name} → ${bot.status}`);
  return bot;
}

export function unlockWinner(ownerKey: string) {
  const state = getState(ownerKey);
  state.lockedStrategyId = null;
  state.bots = state.bots.map((b) => ({
    ...b,
    locked: false,
    status: b.status === "locked" ? "idle" : b.status,
    name: getStrategy(b.strategyId).name,
  }));
  pushLog(state, "info", "Strategy lock cleared — all bots available");
}

export async function tickDesk(ownerKey: string) {
  const state = getState(ownerKey);
  const slots = connectedSlots(state);
  if (slots.length === 0) {
    return { skipped: true as const, reason: "not connected" };
  }

  // Per-account daily loss: disable mirror on that account only
  for (const slot of slots) {
    const acct = slot.broker.getAccount();
    if (!acct) continue;
    const dayLossPct =
      ((slot.dailyPnlAnchorBalance - acct.equity) / slot.dailyPnlAnchorBalance) *
      100;
    if (dayLossPct >= state.risk.maxDailyLossPercent && slot.mirrorEnabled) {
      slot.mirrorEnabled = false;
      acct.mirrorEnabled = false;
      pushLog(
        state,
        "risk",
        `${acct.login}: daily loss ${dayLossPct.toFixed(2)}% — mirror paused for this account`,
      );
    }
  }

  // With a live MT5 account connected, signals come from real completed MT5 candles.
  // Paper-only sessions keep the simulated feed. A live session never falls back to
  // simulated prices: if real candles can't be fetched, that symbol is skipped.
  const liveFeed = slots.find((s) => s.usingLive && s.broker.getCandles);
  const candleCache = new Map<string, Candle[] | null>();
  const candlesFor = async (
    symbol: string,
    timeframe: Timeframe,
    count = SIGNAL_WINDOW,
  ): Promise<Candle[] | null> => {
    if (!liveFeed) return generateCandles(symbol, timeframe, count);
    const key = `${symbol}:${timeframe}:${count}`;
    if (candleCache.has(key)) return candleCache.get(key)!;
    let candles: Candle[] | null = null;
    let problem = "";
    try {
      const real = await liveFeed.broker.getCandles!(symbol, timeframe, count);
      if (real.length >= 60) candles = real;
      else problem = `only ${real.length} candles available`;
    } catch (err) {
      problem = err instanceof Error ? err.message : "candle fetch failed";
    }
    if (!candles) {
      const warnKey = `${ownerKey}:${key}`;
      if (Date.now() - (feedWarnedAt.get(warnKey) ?? 0) > 60_000) {
        feedWarnedAt.set(warnKey, Date.now());
        pushLog(
          state,
          "error",
          `No real ${timeframe} candles for ${symbol} (${problem}) — skipping signals. Restart the MT5 bridge if this persists.`,
        );
      }
    }
    candleCache.set(key, candles);
    return candles;
  };

  // Manage open positions on every account
  for (const slot of slots) {
    const open = await slot.broker.listPositions();
    for (const pos of open) {
      const q = await slot.broker.getQuote(pos.symbol);
      // Trailing-stop strategies (identified by id, or by the comment tag after a restart).
      const posStrategy =
        STRATEGIES.find((s) => s.id === pos.strategyId) ??
        (pos.comment.includes(`|${GOLD_TREND_TAG}`)
          ? STRATEGIES.find((s) => s.id === "gold-trend")
          : undefined);
      let smart: ReturnType<typeof computeSmartSl> = null;
      if (posStrategy?.trailAtr) {
        const bars = await candlesFor(
          pos.symbol,
          posStrategy.timeframe,
          posStrategy.lookback ?? SIGNAL_WINDOW,
        );
        if (bars) {
          smart = computeAtrTrail({
            position: pos,
            bid: q.bid,
            ask: q.ask,
            candles: bars,
            timeframeMs: timeframeMs(posStrategy.timeframe),
            atrMult: posStrategy.trailAtr,
          });
        }
      } else {
        smart = computeSmartSl({
          position: pos,
          bid: q.bid,
          ask: q.ask,
          risk: state.risk,
        });
      }
      if (smart) {
        await slot.broker.modifySl(pos.id, smart.sl);
        pos.sl = smart.sl;
        pos.slMovedToBreakeven = smart.movedToBreakeven;
        pos.trailCount = pos.trailCount + (smart.trailed ? 1 : 0);
        const live = slot.broker as BrokerAdapter & {
          markSlState?: (
            id: string,
            s: { slMovedToBreakeven: boolean; trailCount: number },
          ) => void;
        };
        live.markSlState?.(pos.id, {
          slMovedToBreakeven: pos.slMovedToBreakeven,
          trailCount: pos.trailCount,
        });
        if (smart.movedToBreakeven || smart.trailed) {
          pushLog(
            state,
            "risk",
            `${pos.accountLogin} ${pos.symbol} ${smart.reason}`,
          );
        }
      }
      const hit = hitStopOrTarget(pos.side, q.bid, q.ask, pos.sl, pos.tp);
      if (hit) {
        const exit = hit === "sl" ? pos.sl : pos.tp;
        const closed = await slot.broker.closePosition(pos.id, exit);
        const bot = state.bots.find((b) => b.id === pos.botId);
        if (bot) {
          bot.closed += 1;
          bot.pnl += closed.pnl ?? 0;
        }
        pushLog(
          state,
          "trade",
          `Closed ${pos.accountLogin} ${pos.side.toUpperCase()} ${pos.symbol} via ${hit.toUpperCase()} PnL $${(closed.pnl ?? 0).toFixed(2)}`,
        );
      }
    }
    await slot.broker.syncEquity();
  }

  const running = state.bots.filter((b) => b.status === "running");
  let openedThisTick = 0;

  // Paper-only sessions can simulate weekend FX/metal fills; live MT5 respects sessions
  const paperOnly = slots.length > 0 && slots.every((s) => !s.usingLive);



  for (const bot of running) {
    bot.lastTick = Date.now();

    for (const symbol of bot.symbols) {
      if (!isMarketOpen(symbol, Date.now(), { ignoreSession: paperOnly })) continue;

      const strategy = getStrategy(bot.strategyId);
      const candles = await candlesFor(
        symbol,
        strategy.timeframe,
        strategy.lookback ?? SIGNAL_WINDOW,
      );
      if (!candles) continue;
      const barTime = candles[candles.length - 1]!.time;
      const barKey = `${ownerKey}:${bot.id}:${symbol}`;
      if (liveFeed && lastTradedBar.get(barKey) === barTime) continue;
      const signal = generateSignal(bot.strategyId, symbol, candles);
      if (!signal || signal.confidence < 0.52) continue;

      // Mirror the same signal across every enabled account (sized per equity/risk)
      for (const slot of slots) {
        if (!slot.mirrorEnabled) continue;
        const openOnSlot = await slot.broker.listPositions();
        if (openOnSlot.length >= state.risk.maxOpenTrades) continue;
        if (openOnSlot.some((p) => p.botId === bot.id && p.symbol === symbol)) {
          continue;
        }

        const equity = (await slot.broker.syncEquity()).equity;
        const riskPct = slot.riskPercent || bot.riskPercent || state.risk.riskPercent;
        const q = await slot.broker.getQuote(symbol);
        const entry = signal.side === "buy" ? q.ask : q.bid;
        const lots = calcLotSize({
          equity,
          riskPercent: riskPct,
          symbol,
          slDistance: signal.slDistance,
          price: entry,
        });
        if (lots <= 0) {
          const warnKey = `${ownerKey}:minlot:${bot.id}:${symbol}:${slot.id}`;
          if (Date.now() - (feedWarnedAt.get(warnKey) ?? 0) > 60_000) {
            feedWarnedAt.set(warnKey, Date.now());
            pushLog(
              state,
              "risk",
              `${bot.name} → ${slot.broker.getAccount()?.login ?? slot.id}: ${signal.side.toUpperCase()} ${symbol} skipped — even the minimum lot would risk more than ${MAX_RISK_FRACTION * 100}% of equity ($${equity.toFixed(2)}).`,
            );
          }
          continue;
        }
        const sl =
          signal.side === "buy"
            ? entry - signal.slDistance
            : entry + signal.slDistance;
        // tpDistance 0 = no take profit (trailing-stop strategies).
        const tp =
          signal.tpDistance <= 0
            ? 0
            : signal.side === "buy"
              ? entry + signal.tpDistance
              : entry - signal.tpDistance;

        let pos: Position;
        try {
          pos = await slot.broker.openPosition({
            symbol,
            side: signal.side,
            lots,
            sl,
            tp,
            botId: bot.id,
            strategyId: bot.strategyId,
            // Smart SL reads slDist back from the MT5 comment; keep it short.
            comment: `slDist=${+signal.slDistance.toPrecision(5)}|${signal.reason}`,
          });
        } catch (err) {
          // Show the rejection in the desk log (once a minute) instead of failing the whole tick.
          const warnKey = `${ownerKey}:open:${bot.id}:${symbol}:${slot.id}`;
          if (Date.now() - (feedWarnedAt.get(warnKey) ?? 0) > 60_000) {
            feedWarnedAt.set(warnKey, Date.now());
            const login = slot.broker.getAccount()?.login ?? slot.id;
            pushLog(
              state,
              "error",
              `${bot.name} → ${login}: ${signal.side.toUpperCase()} ${symbol} not placed — ${err instanceof Error ? err.message : "order failed"}`,
            );
          }
          continue;
        }
        pos.accountId = slot.id;
        pos.accountLogin = slot.broker.getAccount()?.login ?? pos.accountLogin;
        openedThisTick += 1;
        lastTradedBar.set(barKey, barTime);
        bot.lastSignal = signal.reason;
        pushLog(
          state,
          "trade",
          `${bot.name} → ${pos.accountLogin}: ${signal.side.toUpperCase()} ${symbol} ${lots} lots (risk ${riskPct}% / eq ${equity.toFixed(0)}) — ${signal.reason}`,
        );
      }
    }
  }

  await syncBotOpenCounts(state);
  const allOpen = await listPositions(ownerKey);
  return {
    skipped: false as const,
    open: allOpen.length,
    mirrored: openedThisTick,
    accounts: slots.length,
  };
}

export async function listPositions(ownerKey: string): Promise<Position[]> {
  const state = getState(ownerKey);
  const all: Position[] = [];
  for (const slot of connectedSlots(state)) {
    const positions = await slot.broker.listPositions();
    for (const p of positions) {
      p.accountId = slot.id;
      if (!p.accountLogin) {
        p.accountLogin = slot.broker.getAccount()?.login ?? "";
      }
      all.push(p);
    }
  }
  return all;
}

export async function backtestOne(
  ownerKey: string,
  strategyId: string,
  symbol: string,
  days = 30,
) {
  const state = getState(ownerKey);
  const balance =
    connectedSlots(state).reduce(
      (s, slot) => s + (slot.broker.getAccount()?.balance ?? 0),
      0,
    ) || 10_000;
  const getCandles = liveCandleSource(state);
  const candles = getCandles
    ? await getCandles(
        symbol,
        getStrategy(strategyId).timeframe,
        backtestBars(
        getStrategy(strategyId).timeframe,
        days,
        getStrategy(strategyId).lookback,
      ),
      )
    : undefined;
  return backtestStrategy({
    strategyId,
    symbol,
    days,
    balance,
    risk: state.risk,
    candles,
  });
}

export function pnlOf(pos: Position, price: number) {
  return unrealizedPnl(pos.side, pos.entry, price, pos.lots, pos.symbol);
}
