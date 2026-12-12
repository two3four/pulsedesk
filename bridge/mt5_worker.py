#!/usr/bin/env python3
"""One MT5 login session (one process). Speaks JSON lines on stdin/stdout."""
from __future__ import annotations

import json
import sys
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
    return {
        "id": str(pos.ticket),
        "symbol": pos.symbol,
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
        kwargs = {}
        if path:
            kwargs["path"] = path
        if not mt5.initialize(**kwargs):
            err(f"MT5 initialize failed: {mt5.last_error()}")
            return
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
        if not mt5.symbol_select(symbol, True):
            err(f"Symbol not available: {symbol}")
            return
        tick = mt5.symbol_info_tick(symbol)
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

    if action == "open":
        symbol = str(cmd["symbol"]).strip()
        side = str(cmd["side"]).lower()
        lots = float(cmd["lots"])
        sl = float(cmd.get("sl") or 0)
        tp = float(cmd.get("tp") or 0)
        comment = str(cmd.get("comment") or "PulseDesk")[:31]
        magic = int(cmd.get("magic") or 240812)
        if not mt5.symbol_select(symbol, True):
            err(f"Symbol not available: {symbol}")
            return
        info = mt5.symbol_info(symbol)
        tick = mt5.symbol_info_tick(symbol)
        if info is None or tick is None:
            err(f"No market data for {symbol}")
            return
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
