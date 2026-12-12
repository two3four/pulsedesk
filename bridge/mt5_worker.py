#!/usr/bin/env python3
"""One MT5 login session (one process). Speaks JSON lines on stdin/stdout."""
from __future__ import annotations

import json
import sys
import time
import traceback

try:
    import MetaTrader5 as mt5
except ImportError:
    mt5 = None  # type: ignore


def reply(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def err(message: str, **extra) -> None:
    reply({"ok": False, "error": message, **extra})


def ok(**payload) -> None:
    reply({"ok": True, **payload})


_RESOLVED: dict[str, str] = {}

# Desk names that a broker lists under a different base name (Exness: NAS100 = USTEC).
_ALIASES: dict[str, list[str]] = {"NAS100": ["USTEC"], "US30": ["DJ30", "US30"]}
_REVERSE_ALIASES = {alt: desk for desk, alts in _ALIASES.items() for alt in alts}


def resolve_symbol(symbol: str) -> str | None:
    """Map a desk symbol (BTCUSD) to this account's broker symbol (e.g. BTCUSDm on Exness).

    Accepts the exact name (or a known alias), or that name plus a lowercase/dot
    suffix only, so BTCUSD never matches BTCUSDTm. Returns None if nothing suitable
    can be selected.
    """
    if symbol in _RESOLVED:
        return _RESOLVED[symbol]
    candidates = []
    for base in [symbol, *_ALIASES.get(symbol, [])]:
        candidates.append(base)
        for info in mt5.symbols_get(f"{base}*") or []:
            name = str(info.name)
            suffix = name[len(base):]
            if name.startswith(base) and suffix and all(
                ch.islower() or ch in "._" for ch in suffix
            ):
                candidates.append(name)
    for name in candidates:
        if mt5.symbol_info(name) is not None and mt5.symbol_select(name, True):
            _RESOLVED[symbol] = name
            return name
    return None


def account_payload() -> dict:
    info = mt5.account_info()
    if info is None:
        raise RuntimeError(mt5.last_error())
    return {
        "login": str(info.login),
        "server": str(info.server),
        "balance": float(info.balance),
        "equity": float(info.equity),
        "margin": float(info.margin),
        "freeMargin": float(info.margin_free),
        "currency": str(info.currency),
        "leverage": int(info.leverage),
        "name": str(getattr(info, "name", "") or ""),
        "tradeMode": int(getattr(info, "trade_mode", 0) or 0),
    }


def position_payload(pos) -> dict:
    side = "buy" if pos.type == mt5.POSITION_TYPE_BUY else "sell"
    # Report the desk name (BTCUSDm -> BTCUSD) so the desk's per-symbol checks match.
    desk_symbol = str(pos.symbol).rstrip("abcdefghijklmnopqrstuvwxyz._") or str(pos.symbol)
    desk_symbol = _REVERSE_ALIASES.get(desk_symbol, desk_symbol)
    return {
        "id": str(pos.ticket),
        "symbol": desk_symbol,
        "brokerSymbol": str(pos.symbol),
        "side": side,
        "lots": float(pos.volume),
        "entry": float(pos.price_open),
        "sl": float(pos.sl or 0),
        "tp": float(pos.tp or 0),
        "openTime": int(pos.time) * 1000,
        "unrealized": float(pos.profit),
        "comment": str(pos.comment or ""),
    }


def handle(cmd: dict) -> None:
    if mt5 is None:
        err("MetaTrader5 Python package not installed")
        return

    action = cmd.get("action")
    if action == "ping":
        ok(pong=True)
        return

    if action == "connect":
        path = (cmd.get("terminalPath") or "").strip() or None
        login = int(str(cmd["login"]).strip())
        password = str(cmd["password"])
        server = str(cmd["server"]).strip()
        # Pass the credentials to initialize itself: a bare initialize() only attaches
        # to whatever account the terminal is on, and fails with -6 if the terminal is
        # logged out (e.g. after an earlier login to a wrong server).
        kwargs = {
            "login": login,
            "password": password,
            "server": server,
            "timeout": 60_000,
        }
        if path:
            kwargs["path"] = path
        if not mt5.initialize(**kwargs):
            last = mt5.last_error()
            hint = ""
            if last and last[0] == -6:
                hint = (
                    f" — MT5 rejected login {login} on server '{server}'. Check the"
                    " password and that the server name matches exactly what MT5"
                    " shows for this account."
                )
            err(f"MT5 initialize failed: {last}{hint}")
            return
        info = mt5.account_info()
        if info is None or int(info.login) != login:
            authorized = mt5.login(login, password=password, server=server)
            if not authorized:
                last = mt5.last_error()
                mt5.shutdown()
                err(f"MT5 login failed: {last}")
                return
        ok(account=account_payload())
        return

    if action == "disconnect":
        try:
            mt5.shutdown()
        except Exception:
            pass
        ok()
        return

    if action == "account":
        ok(account=account_payload())
        return

    if action == "quote":
        symbol = str(cmd["symbol"]).strip()
        broker_symbol = resolve_symbol(symbol)
        if not broker_symbol:
            err(f"Symbol not available: {symbol}")
            return
        tick = mt5.symbol_info_tick(broker_symbol)
        if tick is None:
            err(f"No tick for {symbol}: {mt5.last_error()}")
            return
        ok(
            quote={
                "symbol": symbol,
                "bid": float(tick.bid),
                "ask": float(tick.ask),
                "time": int(tick.time) * 1000,
            }
        )
        return

    if action == "candles":
        symbol = str(cmd["symbol"]).strip()
        tf_name = str(cmd.get("timeframe") or "M15").upper()
        # Up to ~70 days of M5 for backtests; live signals ask for 120.
        count = max(1, min(int(cmd.get("count") or 120), 20000))
        timeframes = {
            "M1": mt5.TIMEFRAME_M1,
            "M5": mt5.TIMEFRAME_M5,
            "M15": mt5.TIMEFRAME_M15,
            "H1": mt5.TIMEFRAME_H1,
            "H4": mt5.TIMEFRAME_H4,
        }
        tf = timeframes.get(tf_name)
        if tf is None:
            err(f"Unsupported timeframe: {tf_name}")
            return
        broker_symbol = resolve_symbol(symbol)
        if not broker_symbol:
            err(f"Symbol not available: {symbol}")
            return
        tf_seconds = {"M1": 60, "M5": 300, "M15": 900, "H1": 3600, "H4": 14400}[tf_name]
        rates = None
        for attempt in range(2):
            # Start at position 1: completed bars only (position 0 is still forming).
            rates = mt5.copy_rates_from_pos(broker_symbol, tf, 1, count)
            if rates is None or len(rates) == 0:
                err(f"No candles for {symbol} {tf_name}: {mt5.last_error()}")
                return
            # A first request can return stale local history while MT5 downloads the
            # rest. Bar times and tick times are both broker-server time.
            tick = mt5.symbol_info_tick(broker_symbol)
            now = int(tick.time) if tick else 0
            if now and int(rates[-1]["time"]) >= now - 2 * tf_seconds:
                break
            if attempt == 0:
                time.sleep(2)
        else:
            err(
                f"Candle history for {symbol} {tf_name} is not up to date yet "
                "(MT5 is still downloading it)"
            )
            return
        sym_info = mt5.symbol_info(broker_symbol)
        point = float(sym_info.point) if sym_info else 0.0
        ok(
            candles=[
                {
                    "time": int(r["time"]) * 1000,
                    "open": float(r["open"]),
                    "high": float(r["high"]),
                    "low": float(r["low"]),
                    "close": float(r["close"]),
                    "volume": float(r["tick_volume"]),
                    # MT5 stores the bar's spread in points; send it in price units.
                    "spread": round(int(r["spread"]) * point, 10) if point else None,
                }
                for r in rates
            ]
        )
        return

    if action == "open":
        symbol = str(cmd["symbol"]).strip()
        side = str(cmd["side"]).lower()
        lots = float(cmd["lots"])
        sl = float(cmd.get("sl") or 0)
        tp = float(cmd.get("tp") or 0)
        # MT5 rejects non-ASCII and over-long comments ("Invalid comment argument"):
        # 26 ASCII chars pass order_check on Exness, 31 do not.
        raw_comment = str(cmd.get("comment") or "PulseDesk")
        comment = "".join(ch for ch in raw_comment if 32 <= ord(ch) < 127)[:26] or "PulseDesk"
        magic = int(cmd.get("magic") or 240812)
        broker_symbol = resolve_symbol(symbol)
        if not broker_symbol:
            err(f"Symbol not available: {symbol}")
            return
        symbol = broker_symbol
        info = mt5.symbol_info(symbol)
        tick = mt5.symbol_info_tick(symbol)
        if info is None or tick is None:
            err(f"No market data for {symbol}")
            return
        term = mt5.terminal_info()
        if term is not None and not term.trade_allowed:
            err(
                "Algo Trading is off in MT5 — click the Algo Trading button in the"
                " MT5 toolbar (MT5 turns it off whenever the account is switched)"
            )
            return
        if sl:
            sl = round(sl, info.digits)
        if tp:
            tp = round(tp, info.digits)
        order_type = mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL
        price = tick.ask if side == "buy" else tick.bid
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": symbol,
            "volume": lots,
            "type": order_type,
            "price": price,
            "sl": sl,
            "tp": tp,
            "deviation": int(cmd.get("deviation") or 40),
            "magic": magic,
            "comment": comment,
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        result = mt5.order_send(request)
        if result is None:
            err(f"order_send failed: {mt5.last_error()}")
            return
        if result.retcode != mt5.TRADE_RETCODE_DONE:
            # Retry with FOK filling for some Exness accounts
            request["type_filling"] = mt5.ORDER_FILLING_FOK
            result = mt5.order_send(request)
            if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
                code = getattr(result, "retcode", None)
                msg = getattr(result, "comment", str(mt5.last_error()))
                err(f"Trade rejected ({code}): {msg}")
                return
        ticket = int(result.order or result.deal or 0)
        # Prefer open position ticket
        positions = mt5.positions_get(symbol=symbol) or []
        for p in positions:
            if int(p.magic) == magic and abs(float(p.volume) - lots) < 1e-6:
                ticket = int(p.ticket)
                break
        ok(positionId=str(ticket), price=float(result.price or price))
        return

    if action == "modify_sl":
        ticket = int(cmd["positionId"])
        sl = float(cmd["sl"])
        positions = mt5.positions_get(ticket=ticket)
        if not positions:
            err(f"Position {ticket} not found")
            return
        pos = positions[0]
        request = {
            "action": mt5.TRADE_ACTION_SLTP,
            "position": ticket,
            "symbol": pos.symbol,
            "sl": sl,
            "tp": float(pos.tp or 0),
        }
        result = mt5.order_send(request)
        if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
            code = getattr(result, "retcode", None)
            msg = getattr(result, "comment", str(mt5.last_error()))
            err(f"Modify SL failed ({code}): {msg}")
            return
        ok()
        return

    if action == "close":
        ticket = int(cmd["positionId"])
        positions = mt5.positions_get(ticket=ticket)
        if not positions:
            err(f"Position {ticket} not found")
            return
        pos = positions[0]
        tick = mt5.symbol_info_tick(pos.symbol)
        if tick is None:
            err("No tick to close")
            return
        side_close = (
            mt5.ORDER_TYPE_SELL
            if pos.type == mt5.POSITION_TYPE_BUY
            else mt5.ORDER_TYPE_BUY
        )
        price = tick.bid if pos.type == mt5.POSITION_TYPE_BUY else tick.ask
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "position": ticket,
            "symbol": pos.symbol,
            "volume": float(pos.volume),
            "type": side_close,
            "price": price,
            "deviation": 40,
            "magic": int(pos.magic),
            "comment": "PulseClose",
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        result = mt5.order_send(request)
        if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
            request["type_filling"] = mt5.ORDER_FILLING_FOK
            result = mt5.order_send(request)
            if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
                code = getattr(result, "retcode", None)
                msg = getattr(result, "comment", str(mt5.last_error()))
                err(f"Close failed ({code}): {msg}")
                return
        ok(price=float(getattr(result, "price", price) or price))
        return

    if action == "positions":
        positions = mt5.positions_get() or []
        ok(positions=[position_payload(p) for p in positions])
        return

    err(f"Unknown action: {action}")


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
            handle(cmd)
        except Exception as exc:
            err(str(exc), trace=traceback.format_exc()[-800:])


if __name__ == "__main__":
    main()
