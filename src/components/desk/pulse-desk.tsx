"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import type { DeskSnapshot, Position } from "@/lib/trading/client-types";

// Suggestions only: the server field accepts any name, since Exness keeps adding servers.
// The exact name is shown in MT5 under File → Login to Trade Account.
const EXNESS_SERVERS = [
  ...Array.from({ length: 30 }, (_, i) => `Exness-MT5Trial${i + 1}`),
  "Exness-MT5Trial",
  "Exness-MT5Real",
  "Exness-MT5Real2",
  "Exness-MT5Real3",
  "Exness-MT5Real4",
  "Exness-MT5Real5",
  "Exness-MT5Real6",
  "Exness-MT5Real7",
  "Exness-MT5Real8",
  "Exness-MT5Real9",
  "Exness-MT5Real10",
  "Exness-MT5Real11",
  "Exness-MT5Real12",
  "Exness-MT5Real14",
  "Exness-MT5Real15",
  "Exness-MT5Real16",
  "Exness-MT5Real17",
  "Exness-MT5Real18",
  "Exness-MT5Real19",
  "Exness-MT5Real20",
  "Exness-MT5Real21",
  "Exness-MT5Real22",
  "Exness-MT5Real23",
  "Exness-MT5Real24",
  "Exness-MT5Real25",
  "Exness-MT5Real26",
  "Exness-MT5Real27",
  "Exness-MT5Real28",
  "Exness-MT5Real29",
  "Exness-MT5Real30",
];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data as T;
}

function money(n: number | undefined) {
  if (n == null || Number.isNaN(n)) return "—";
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** `now` comes from client state (null during server render) so SSR and hydration match. */
function timeAgo(ts: number, now: number | null) {
  if (now == null) return "";
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

export function PulseDesk({ initial }: { initial: DeskSnapshot }) {
  const [desk, setDesk] = useState(initial);
  const [positions, setPositions] = useState<Position[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  // Client-only clock for "time ago" labels; null on the server to avoid hydration mismatches.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tickClock = () => setNow(Date.now());
    const first = setTimeout(tickClock, 0);
    const id = setInterval(tickClock, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState("");
  const [mode, setMode] = useState<"demo" | "real">("demo");
  const [forcePaper, setForcePaper] = useState(false);
  const [terminalPath, setTerminalPath] = useState("");
  const [accountRiskPct, setAccountRiskPct] = useState("1");
  const [riskPct, setRiskPct] = useState(String(initial.risk.riskPercent));

  const accounts = desk.accounts ?? (desk.account ? [desk.account] : []);
  const connected = accounts.length > 0;
  const openSymbols = useMemo(
    () => desk.symbols.filter((s) => s.open).map((s) => s.symbol),
    [desk.symbols],
  );

  const refresh = useCallback(async () => {
    const snap = await api<DeskSnapshot>("/api/desk");
    setDesk(snap);
    const pos = await api<{ positions: Position[] }>("/api/positions");
    setPositions(pos.positions);
  }, []);

  const runTick = useCallback(async () => {
    if (!connected) return;
    try {
      const data = await api<{
        desk: DeskSnapshot;
        positions: Position[];
      }>("/api/tick", { method: "POST", body: "{}" });
      setDesk(data.desk);
      setPositions(data.positions);
    } catch {
      // keep UI quiet during transient tick errors
    }
  }, [connected]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!connected) return;
    const id = setInterval(() => {
      void runTick();
    }, 4000);
    return () => clearInterval(id);
  }, [connected, runTick]);

  function withBusy(label: string, fn: () => Promise<void>) {
    startTransition(async () => {
      setBusy(label);
      setError(null);
      try {
        await fn();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something failed");
      } finally {
        setBusy(null);
      }
    });
  }

  function connect() {
    withBusy("Adding account…", async () => {
      const data = await api<{
        account: DeskSnapshot["account"];
        note: string;
        accounts: DeskSnapshot["accounts"];
      }>("/api/account/connect", {
        method: "POST",
        body: JSON.stringify({
          login,
          password,
          server,
          mode,
          forcePaper,
          riskPercent: Number(accountRiskPct) || 1,
          terminalPath: terminalPath.trim() || undefined,
        }),
      });
      setNote(
        `${data.note} Mirror set now has ${data.accounts?.length ?? 1} account(s).`,
      );
      setPassword("");
      setLogin("");
      await refresh();
    });
  }

  function disconnect(accountId?: string) {
    withBusy(accountId ? "Removing account…" : "Disconnecting all…", async () => {
      await api("/api/account/disconnect", {
        method: "POST",
        body: JSON.stringify(accountId ? { accountId } : {}),
      });
      if (!accountId) setPositions([]);
      await refresh();
      if (!accountId) setNote(null);
    });
  }

  function patchAccount(
    accountId: string,
    patch: { riskPercent?: number; mirrorEnabled?: boolean },
  ) {
    withBusy("Updating account…", async () => {
      const data = await api<{ desk: DeskSnapshot }>("/api/account/risk", {
        method: "POST",
        body: JSON.stringify({ accountId, ...patch }),
      });
      setDesk(data.desk);
    });
  }

  function tournament() {
    withBusy("Backtesting all strategies…", async () => {
      const data = await api<{ desk: DeskSnapshot }>("/api/tournament", {
        method: "POST",
        body: JSON.stringify({ days: 45 }),
      });
      setDesk(data.desk);
      const t = data.desk.tournament;
      const source = t?.dataSource === "mt5" ? "real MT5 history" : "SIMULATED prices";
      setNote(
        t?.winnerName
          ? `Locked winner on ${source}: ${t.winnerName} — other bots paused. Start it to trade.`
          : `No strategy was profitable on ${source} — nothing locked, bots paused.`,
      );
    });
  }

  function botAction(botId: string, action: "start" | "pause" | "stop") {
    withBusy("Updating bot…", async () => {
      const data = await api<{ desk: DeskSnapshot }>("/api/bots", {
        method: "POST",
        body: JSON.stringify({ botId, action }),
      });
      setDesk(data.desk);
    });
  }

  function unlock() {
    withBusy("Unlocking…", async () => {
      const data = await api<DeskSnapshot>("/api/bots", {
        method: "POST",
        body: JSON.stringify({ action: "unlock" }),
      });
      setDesk(data);
      setNote(null);
    });
  }

  function saveRisk() {
    withBusy("Saving risk…", async () => {
      const data = await api<{ desk: DeskSnapshot }>("/api/risk", {
        method: "POST",
        body: JSON.stringify({
          riskPercent: Number(riskPct),
          preferBreakeven: desk.risk.preferBreakeven,
        }),
      });
      setDesk(data.desk);
    });
  }

  function toggleBreakeven(v: boolean) {
    withBusy("Updating SL rules…", async () => {
      const data = await api<{ desk: DeskSnapshot }>("/api/risk", {
        method: "POST",
        body: JSON.stringify({ preferBreakeven: v }),
      });
      setDesk(data.desk);
    });
  }

  // Equity curve to show: the locked winner's best run (null if nothing won).
  const winner = desk.tournament?.winnerId
    ? desk.tournament.results.find((r) => r.strategyId === desk.tournament?.winnerId)
    : undefined;
  const fmtDay = (ms?: number) =>
    ms ? new Date(ms).toISOString().slice(0, 10) : "?";

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <header className="animate-rise relative overflow-hidden rounded-2xl border border-border/80 bg-card/70 px-5 py-7 md:px-8 md:py-10">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,transparent_40%,rgba(30,200,165,0.07)_60%,transparent_80%)]" />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="space-y-3">
            <p className="font-[family-name:var(--font-heading)] text-4xl font-extrabold tracking-tight text-primary md:text-6xl">
              PULSE DESK
            </p>
            <h1 className="max-w-xl text-lg font-medium text-foreground/90 md:text-xl">
              Local Exness MT5 desk — connect one or more accounts, no cloud API.
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Run <span className="font-mono">START-PULSE-DESK.bat</span> on
              Windows. It installs Node/Python if needed, starts the local MT5
              bridge, and opens this dashboard so you can connect demo or real
              accounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className={
                connected
                  ? "animate-pulse-glow border-primary/40 bg-primary/15 text-primary"
                  : ""
              }
            >
              {connected
                ? `${accounts.length} account${accounts.length === 1 ? "" : "s"} · ${money(desk.totalEquity ?? desk.account?.equity)}`
                : "Offline"}
            </Badge>
            <Badge variant="outline">
              {desk.usingLocalMt5
                ? "Local MT5 live"
                : desk.localMt5Ready
                  ? "Local MT5 ready"
                  : "Paper (bridge offline)"}
            </Badge>
            <Badge variant="outline">{openSymbols.length} markets open</Badge>
            {desk.viewerName && (
              <Badge variant="outline" className="max-w-[160px] truncate">
                {desk.viewerSimulated ? "Dev viewer · " : ""}
                {desk.viewerName}
              </Badge>
            )}
          </div>
        </div>

        <div className="relative mt-6 overflow-hidden border-y border-border/60 py-2">
          <div className="ticker-track flex w-max gap-8 whitespace-nowrap font-mono text-xs text-muted-foreground">
            {[...desk.symbols, ...desk.symbols].map((s, i) => (
              <span key={`${s.symbol}-${i}`}>
                <span className="text-foreground/80">{s.symbol}</span>{" "}
                <span className={s.open ? "text-profit" : "text-loss"}>
                  {s.open ? "OPEN" : "CLOSED"}
                </span>{" "}
                · {s.category}
              </span>
            ))}
          </div>
        </div>
      </header>

      {(error || note || busy) && (
        <div className="animate-rise space-y-2">
          {busy && (
            <p className="text-sm text-primary">{busy}</p>
          )}
          {error && (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {note && (
            <p className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-sm text-primary">
              {note}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        {/* Connect + risk */}
        <aside className="animate-rise space-y-4" style={{ animationDelay: "60ms" }}>
          <section className="rounded-xl border border-border bg-card/80 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-[family-name:var(--font-heading)] text-lg font-bold">
                Exness accounts
              </h2>
              {connected && (
                <Badge variant="outline" className="font-mono text-[10px]">
                  Σ {money(desk.totalEquity)}
                </Badge>
              )}
            </div>

            {accounts.length > 0 && (
              <div className="mb-4 space-y-2">
                {accounts.map((acct) => (
                  <div
                    key={acct.id}
                    className="rounded-lg border border-border/70 bg-background/40 p-3"
                  >
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-medium">
                          {acct.login}
                          <span className="text-muted-foreground">
                            {" "}
                            · {acct.mode}
                          </span>
                        </p>
                        <p className="truncate font-mono text-[10px] text-muted-foreground">
                          {acct.server} · {acct.bridge}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => disconnect(acct.id)}
                      >
                        Remove
                      </Button>
                    </div>
                    <dl className="mb-2 grid grid-cols-2 gap-1 font-mono text-xs">
                      <div>
                        <dt className="text-muted-foreground">Equity</dt>
                        <dd className="text-primary">{money(acct.equity)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Balance</dt>
                        <dd>{money(acct.balance)}</dd>
                      </div>
                    </dl>
                    <div className="flex items-center gap-2">
                      <Label
                        htmlFor={`risk-${acct.id}`}
                        className="shrink-0 text-[10px] text-muted-foreground"
                      >
                        Risk %
                      </Label>
                      <Input
                        id={`risk-${acct.id}`}
                        type="number"
                        min={0.1}
                        max={3}
                        step={0.1}
                        className="h-7 font-mono text-xs"
                        defaultValue={acct.riskPercent}
                        key={`${acct.id}-${acct.riskPercent}`}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isNaN(v) && v !== acct.riskPercent) {
                            patchAccount(acct.id, { riskPercent: v });
                          }
                        }}
                      />
                      <div className="ml-auto flex items-center gap-1.5">
                        <span className="text-[10px] text-muted-foreground">
                          Mirror
                        </span>
                        <Switch
                          checked={acct.mirrorEnabled}
                          onCheckedChange={(v) =>
                            patchAccount(acct.id, { mirrorEnabled: v })
                          }
                        />
                      </div>
                    </div>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      ≈{" "}
                      {money((acct.equity * (acct.riskPercent || 1)) / 100)} per
                      trade on this account
                    </p>
                  </div>
                ))}
                {accounts.length > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => disconnect()}
                  >
                    Disconnect all
                  </Button>
                )}
              </div>
            )}

            <div className="space-y-3 border-t border-border/60 pt-3">
              <p className="text-xs font-medium text-muted-foreground">
                {connected ? "Add another MT5 account" : "Connect MT5 account"}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={mode === "demo" ? "default" : "outline"}
                  onClick={() => setMode("demo")}
                >
                  Demo
                </Button>
                <Button
                  type="button"
                  variant={mode === "real" ? "default" : "outline"}
                  onClick={() => setMode("real")}
                >
                  Real
                </Button>
              </div>
              <div className="space-y-1">
                <Label htmlFor="login">MT5 login</Label>
                <Input
                  id="login"
                  inputMode="numeric"
                  placeholder="12345678"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="server">Server</Label>
                <Input
                  id="server"
                  list="exness-servers"
                  placeholder="e.g. Exness-MT5Trial15"
                  autoComplete="off"
                  spellCheck={false}
                  value={server}
                  onChange={(e) => setServer(e.target.value)}
                  className="font-mono"
                />
                <datalist id="exness-servers">
                  {EXNESS_SERVERS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
                <p className="text-xs text-muted-foreground">
                  Type it exactly as MT5 shows it (File → Login to Trade Account).
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="acct-risk">Risk % for this account</Label>
                <Input
                  id="acct-risk"
                  type="number"
                  min={0.1}
                  max={3}
                  step={0.1}
                  value={accountRiskPct}
                  onChange={(e) => setAccountRiskPct(e.target.value)}
                  className="font-mono"
                />
              </div>
              {(desk.localMt5Terminals?.length ?? 0) > 0 && (
                <div className="space-y-1">
                  <Label htmlFor="terminal">MT5 terminal (multi-account)</Label>
                  <select
                    id="terminal"
                    className="flex h-9 w-full rounded-lg border border-input bg-background px-3 font-mono text-xs"
                    value={terminalPath}
                    onChange={(e) => setTerminalPath(e.target.value)}
                  >
                    <option value="">Auto-detect</option>
                    {desk.localMt5Terminals.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-muted-foreground">
                    For 2+ accounts at once, install portable MT5 copies and pick
                    a different terminal per login.
                  </p>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Force paper bridge</p>
                  <p className="text-xs text-muted-foreground">
                    Simulate fills even if local MT5 is ready
                  </p>
                </div>
                <Switch checked={forcePaper} onCheckedChange={setForcePaper} />
              </div>
              <Button
                className="w-full"
                disabled={pending || !login || !password}
                onClick={connect}
              >
                {connected ? `Add ${mode} account` : `Connect ${mode}`}
              </Button>
              <p className="text-xs text-muted-foreground">
                {desk.localMt5Ready
                  ? "Local MT5 bridge is up — credentials stay on this PC. Same bot signal mirrors to every connected account with per-account lot sizing."
                  : desk.localMt5Error
                    ? `Bridge offline: ${desk.localMt5Error}`
                    : "Start START-PULSE-DESK.bat so the local MT5 bridge can connect Exness accounts without any cloud API."}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card/80 p-4">
            <h2 className="mb-3 font-[family-name:var(--font-heading)] text-lg font-bold">
              Risk & smart SL
            </h2>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="risk">Risk % of equity / trade</Label>
                <Input
                  id="risk"
                  type="number"
                  min={0.1}
                  max={3}
                  step={0.1}
                  value={riskPct}
                  onChange={(e) => setRiskPct(e.target.value)}
                  className="font-mono"
                />
                <p className="text-xs text-muted-foreground">
                  Default risk for new accounts. Each linked account can override
                  its own %. Cap 3%. Combined equity {money(desk.totalEquity)}.
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2">
                <div>
                  <p className="text-sm font-medium">Breakeven lock</p>
                  <p className="text-xs text-muted-foreground">
                    Move SL to entry + buffer once spread is covered
                  </p>
                </div>
                <Switch
                  checked={desk.risk.preferBreakeven}
                  onCheckedChange={toggleBreakeven}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Trail after {desk.risk.trailAfterR}R · step{" "}
                {desk.risk.trailStepPips} pips · max {desk.risk.maxOpenTrades}{" "}
                trades · daily loss cut {desk.risk.maxDailyLossPercent}%
              </p>
              <Button variant="secondary" className="w-full" onClick={saveRisk}>
                Save risk
              </Button>
            </div>
          </section>
        </aside>

        <div className="space-y-6">
          {/* Tournament */}
          <section
            className="animate-rise rounded-xl border border-border bg-card/80 p-4 md:p-5"
            style={{ animationDelay: "100ms" }}
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-[family-name:var(--font-heading)] text-xl font-bold">
                  Strategy tournament
                </h2>
                <p className="text-sm text-muted-foreground">
                  Backtest every bot, rank by composite score, lock the winner.
                </p>
              </div>
              <div className="flex gap-2">
                {desk.lockedStrategyId && (
                  <Button variant="outline" onClick={unlock}>
                    Unlock all
                  </Button>
                )}
                <Button onClick={tournament} disabled={pending}>
                  Run 45-day tournament
                </Button>
              </div>
            </div>

            {desk.backtestLedger && !desk.tournament && (
              <div className="mb-4 space-y-2 rounded-lg border border-border/70 bg-background/40 p-3">
                <p className="text-sm font-medium">
                  Build-time ledger · {desk.backtestLedger.days}d · seed{" "}
                  {money(desk.backtestLedger.seedBalance)}
                </p>
                <p className="text-xs text-loss">
                  Measured on simulated prices — not evidence of real
                  performance. Connect an MT5 account and run the tournament for
                  results on real history.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left text-xs">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-2">Kept</th>
                        <th className="py-1 pr-2">Symbol</th>
                        <th className="py-1 pr-2">Win%</th>
                        <th className="py-1 pr-2">PF</th>
                        <th className="py-1">Net</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {desk.backtestLedger.kept.map((r) => (
                        <tr
                          key={`${r.strategyId}-${r.symbol}`}
                          className="border-t border-border/40"
                        >
                          <td className="py-1 pr-2 font-sans">{r.name}</td>
                          <td className="py-1 pr-2">{r.symbol}</td>
                          <td className="py-1 pr-2">{r.winRate}</td>
                          <td className="py-1 pr-2">{r.profitFactor}</td>
                          <td className="py-1 text-profit">{money(r.netProfit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Dropped:{" "}
                  {desk.backtestLedger.dropped
                    .map(
                      (d) =>
                        `${d.name} ${d.symbol} (${money(d.netProfit)})`,
                    )
                    .join(" · ")}
                </p>
              </div>
            )}

            {desk.tournament ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {desk.tournament.winnerName ? (
                    <Badge className="bg-gold/20 text-gold hover:bg-gold/20">
                      Winner · {desk.tournament.winnerName}
                    </Badge>
                  ) : (
                    <Badge className="bg-loss/20 text-loss hover:bg-loss/20">
                      No profitable strategy · nothing locked
                    </Badge>
                  )}
                  {desk.tournament.dataSource === "mt5" ? (
                    <Badge variant="outline">Real MT5 history</Badge>
                  ) : (
                    <Badge className="bg-loss/20 text-loss hover:bg-loss/20">
                      Simulated prices — not real results
                    </Badge>
                  )}
                  <span className="font-mono text-xs text-muted-foreground">
                    {desk.tournament.results.length} runs · balance seed{" "}
                    {money(desk.tournament.balance)}
                    {desk.tournament.results[0]?.from
                      ? ` · ${fmtDay(Math.min(...desk.tournament.results.map((r) => r.from ?? Infinity)))} → ${fmtDay(Math.max(...desk.tournament.results.map((r) => r.to ?? 0)))}`
                      : ""}
                  </span>
                </div>
                {desk.tournament.skipped?.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Not tested:{" "}
                    {desk.tournament.skipped
                      .map((s) => `${s.strategyId} ${s.symbol} (${s.reason})`)
                      .join(" · ")}
                  </p>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="border-b border-border text-xs text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Strategy</th>
                        <th className="py-2 pr-3 font-medium">Symbol</th>
                        <th className="py-2 pr-3 font-medium">Days</th>
                        <th className="py-2 pr-3 font-medium">Trades</th>
                        <th className="py-2 pr-3 font-medium">Win%</th>
                        <th className="py-2 pr-3 font-medium">PF</th>
                        <th className="py-2 pr-3 font-medium">Net</th>
                        <th className="py-2 font-medium">Score</th>
                      </tr>
                    </thead>
                    <tbody>
                      {desk.tournament.results.slice(0, 12).map((r) => (
                        <tr
                          key={`${r.strategyId}-${r.symbol}`}
                          className="border-b border-border/50 font-mono"
                        >
                          <td className="py-2 pr-3 font-sans">
                            {r.strategyId === desk.tournament?.winnerId ? "★ " : ""}
                            {r.strategyName}
                          </td>
                          <td className="py-2 pr-3">{r.symbol}</td>
                          <td
                            className="py-2 pr-3"
                            title={`${fmtDay(r.from)} → ${fmtDay(r.to)}`}
                          >
                            {r.from && r.to
                              ? ((r.to - r.from) / 86_400_000).toFixed(0)
                              : "—"}
                          </td>
                          <td className="py-2 pr-3">{r.trades}</td>
                          <td className="py-2 pr-3">{r.winRate}</td>
                          <td className="py-2 pr-3">{r.profitFactor}</td>
                          <td
                            className={`py-2 pr-3 ${r.netProfit >= 0 ? "text-profit" : "text-loss"}`}
                          >
                            {money(r.netProfit)}
                            {r.blownAt ? (
                              <span className="ml-1 font-sans text-[10px]">
                                wiped out {fmtDay(r.blownAt)}
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2">{r.score}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {winner && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Winner equity path · {winner.symbol}</span>
                      <span>DD {winner.maxDrawdown}%</span>
                    </div>
                    <EquitySpark points={winner.equityCurve.map((p) => p.equity)} />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Run a fresh tournament on the profit-filtered bots to lock
                today&apos;s winner among Gold, BTC, FX, and Multi Breakout.
              </p>
            )}
          </section>

          {/* Bots */}
          <section
            className="animate-rise space-y-3"
            style={{ animationDelay: "140ms" }}
          >
            <div>
              <h2 className="font-[family-name:var(--font-heading)] text-xl font-bold">
                Strategy bots
              </h2>
              <p className="text-sm text-muted-foreground">
                Start the locked winner (or any bot before lock). Lot size follows
                account equity.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {desk.bots.map((bot) => {
                const meta = desk.strategies.find((s) => s.id === bot.strategyId);
                return (
                  <article
                    key={bot.id}
                    className={`rounded-xl border p-4 ${
                      bot.locked
                        ? "border-gold/50 bg-gold/5"
                        : "border-border bg-card/80"
                    }`}
                  >
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-semibold">{bot.name}</h3>
                        <p className="text-xs text-muted-foreground">
                          {meta?.style} · {bot.timeframe} ·{" "}
                          {bot.symbols.join(", ")}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge
                          variant="outline"
                          className={
                            bot.status === "running"
                              ? "border-profit/40 text-profit"
                              : bot.locked
                                ? "border-gold/40 text-gold"
                                : ""
                          }
                        >
                          {bot.status}
                        </Badge>
                        {bot.marketClosed && (
                          <Badge
                            variant="outline"
                            className="border-loss/40 text-[10px] text-loss"
                          >
                            market closed
                          </Badge>
                        )}
                      </div>
                    </div>
                    <p className="mb-3 text-sm text-muted-foreground">
                      {meta?.description}
                    </p>
                    {bot.marketClosed && bot.status === "running" && (
                      <p className="mb-2 text-xs text-loss">
                        Live session closed for {bot.symbols.join(", ")}. Unlock
                        and start BTC/ETH, or wait for the market.
                      </p>
                    )}
                    <div className="mb-3 grid grid-cols-3 gap-2 font-mono text-xs">
                      <div>
                        <p className="text-muted-foreground">Open</p>
                        <p>{bot.opened}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Closed</p>
                        <p>{bot.closed}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">PnL</p>
                        <p className={bot.pnl >= 0 ? "text-profit" : "text-loss"}>
                          {money(bot.pnl)}
                        </p>
                      </div>
                    </div>
                    {bot.lastSignal && (
                      <p className="mb-3 truncate text-xs text-primary">
                        {bot.lastSignal}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={!connected || pending}
                        onClick={() => botAction(bot.id, "start")}
                      >
                        Start
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => botAction(bot.id, "pause")}
                      >
                        Pause
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => botAction(bot.id, "stop")}
                      >
                        Stop
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Positions */}
          <section
            className="animate-rise rounded-xl border border-border bg-card/80 p-4 md:p-5"
            style={{ animationDelay: "180ms" }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-[family-name:var(--font-heading)] text-xl font-bold">
                Open positions
              </h2>
              <span className="font-mono text-xs text-muted-foreground">
                auto-tick 4s
              </span>
            </div>
            {positions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No open trades. Add accounts, run tournament, start a bot — fills
                mirror across every enabled account.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-sm">
                  <thead className="border-b border-border text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 pr-3">Symbol</th>
                      <th className="py-2 pr-3">Side</th>
                      <th className="py-2 pr-3">Lots</th>
                      <th className="py-2 pr-3">Entry</th>
                      <th className="py-2 pr-3">SL</th>
                      <th className="py-2 pr-3">TP</th>
                      <th className="py-2">Unrealized</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr key={p.id} className="border-b border-border/50 font-mono">
                        <td className="py-2 pr-3 text-xs text-muted-foreground">
                          {p.accountLogin || "—"}
                        </td>
                        <td className="py-2 pr-3">
                          {p.symbol}
                          {p.slMovedToBreakeven && (
                            <span className="ml-2 text-[10px] text-gold">BE</span>
                          )}
                        </td>
                        <td
                          className={`py-2 pr-3 uppercase ${
                            p.side === "buy" ? "text-profit" : "text-loss"
                          }`}
                        >
                          {p.side}
                        </td>
                        <td className="py-2 pr-3">{p.lots}</td>
                        <td className="py-2 pr-3">{p.entry}</td>
                        <td className="py-2 pr-3">{p.sl}</td>
                        <td className="py-2 pr-3">{p.tp}</td>
                        <td
                          className={`py-2 ${
                            p.unrealized >= 0 ? "text-profit" : "text-loss"
                          }`}
                        >
                          {money(p.unrealized)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Log */}
          <section
            className="animate-rise rounded-xl border border-border bg-card/80 p-4 md:p-5"
            style={{ animationDelay: "220ms" }}
          >
            <h2 className="mb-3 font-[family-name:var(--font-heading)] text-xl font-bold">
              Activity
            </h2>
            <ul className="max-h-64 space-y-2 overflow-y-auto font-mono text-xs">
              {desk.logs.length === 0 && (
                <li className="text-muted-foreground">Waiting for events…</li>
              )}
              {desk.logs.map((log) => (
                <li key={log.id} className="flex gap-3 border-b border-border/40 pb-2">
                  <span className="shrink-0 text-muted-foreground">
                    {timeAgo(log.time, now)}
                  </span>
                  <span
                    className={
                      log.level === "error"
                        ? "text-loss"
                        : log.level === "trade"
                          ? "text-primary"
                          : log.level === "risk"
                            ? "text-gold"
                            : "text-foreground/80"
                    }
                  >
                    {log.message}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      <footer className="pb-8 text-center text-xs text-muted-foreground">
        Pulse Desk sizes risk from equity, places TP/SL on every entry, moves SL
        to breakeven after spread + buffer, then trails. Crypto 24×7 · FX/metals
        weekdays. Not financial advice — verify Exness server name in MT5.
      </footer>
    </div>
  );
}

function EquitySpark({ points }: { points: number[] }) {
  if (points.length < 2) return <Progress value={0} />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 320;
  const h = 48;
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * w;
      const y = h - ((p - min) / span) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = points[points.length - 1]!;
  const up = last >= points[0]!;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-12 w-full overflow-visible">
      <path
        d={d}
        fill="none"
        stroke={up ? "var(--profit)" : "var(--loss)"}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
