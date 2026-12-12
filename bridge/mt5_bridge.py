#!/usr/bin/env python3
"""
Local MT5 bridge for Pulse Desk — no MetaAPI / no cloud.
Listens on 127.0.0.1 only. Requires PULSE_MT5_BRIDGE_SECRET on every request.
Dashboard talks to this bridge server-side (no browser CORS).
"""
from __future__ import annotations

import hmac
import json
import os
import secrets
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

HOST = "127.0.0.1"
PORT = int(os.environ.get("PULSE_MT5_BRIDGE_PORT", "8765"))
ROOT = Path(__file__).resolve().parent
WORKER = ROOT / "mt5_worker.py"
SECRET_FILE = ROOT.parent / ".pulse-bridge-secret"


def load_bridge_secret() -> str:
    env = (os.environ.get("PULSE_MT5_BRIDGE_SECRET") or "").strip()
    if env:
        return env
    if SECRET_FILE.is_file():
        value = SECRET_FILE.read_text(encoding="utf-8").strip()
        if value:
            return value
    # Local-only fallback so a manual start still works; bat usually writes this file.
    value = secrets.token_urlsafe(32)
    try:
        SECRET_FILE.write_text(value + "\n", encoding="utf-8")
        try:
            os.chmod(SECRET_FILE, 0o600)
        except OSError:
            pass
    except OSError:
        pass
    return value


BRIDGE_SECRET = load_bridge_secret()


class Session:
    def __init__(self, session_id: str, login: str, server: str, mode: str):
        self.id = session_id
        self.login = login
        self.server = server
        self.mode = mode
        self.proc: subprocess.Popen[str] | None = None
        self.lock = threading.Lock()
        self.meta: dict[str, dict[str, Any]] = {}

    def start(self) -> None:
        self.proc = subprocess.Popen(
            [sys.executable, str(WORKER)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            cwd=str(ROOT),
        )

    def call(self, payload: dict[str, Any], timeout: float = 60.0) -> dict[str, Any]:
        if not self.proc or self.proc.poll() is not None:
            raise RuntimeError("MT5 worker not running")
        with self.lock:
            assert self.proc.stdin and self.proc.stdout
            self.proc.stdin.write(json.dumps(payload) + "\n")
            self.proc.stdin.flush()
            line = self.proc.stdout.readline()
            if not line:
                err = ""
                if self.proc.stderr:
                    err = self.proc.stderr.read()[-500:]
                raise RuntimeError(f"MT5 worker died: {err or 'no output'}")
            return json.loads(line)

    def stop(self) -> None:
        try:
            self.call({"action": "disconnect"}, timeout=10)
        except Exception:
            pass
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except Exception:
                self.proc.kill()
        self.proc = None


SESSIONS: dict[str, Session] = {}
SESSIONS_LOCK = threading.Lock()


def find_terminal_paths() -> list[str]:
    candidates = [
        r"C:\Program Files\Exness MetaTrader 5\terminal64.exe",
        r"C:\Program Files\MetaTrader 5 EXNESS\terminal64.exe",
        r"C:\Program Files\MetaTrader 5\terminal64.exe",
        r"C:\Program Files (x86)\Exness MetaTrader 5\terminal64.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\Exness MetaTrader 5\terminal64.exe"),
    ]
    found = [p for p in candidates if p and os.path.isfile(p)]
    for root in ["D:\\", "C:\\MT5", "D:\\MT5", "D:\\Exness"]:
        if not os.path.isdir(root):
            continue
        try:
            for name in os.listdir(root):
                path = os.path.join(root, name, "terminal64.exe")
                if os.path.isfile(path) and path not in found:
                    found.append(path)
        except OSError:
            pass
    return found


def json_response(handler: BaseHTTPRequestHandler, status: int, body: dict) -> None:
    data = json.dumps(body).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(data)))
    # No Access-Control-Allow-Origin — bridge is localhost server-side only.
    handler.end_headers()
    handler.wfile.write(data)


def extract_token(handler: BaseHTTPRequestHandler) -> str:
    auth = handler.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return (handler.headers.get("X-Pulse-Bridge-Token") or "").strip()


def authorized(handler: BaseHTTPRequestHandler) -> bool:
    token = extract_token(handler)
    if not token or not BRIDGE_SECRET:
        return False
    return hmac.compare_digest(token, BRIDGE_SECRET)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[bridge] " + (fmt % args) + "\n")

    def do_OPTIONS(self) -> None:
        # Browser CORS not supported on purpose.
        json_response(self, 405, {"ok": False, "error": "method not allowed"})

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path in ("/", "/health"):
            # Unauthenticated: no session ids, logins, or terminal paths.
            if not authorized(self):
                json_response(
                    self,
                    200,
                    {
                        "ok": True,
                        "service": "pulse-mt5-bridge",
                        "metaApi": False,
                        "authenticated": False,
                    },
                )
                return

            terminals = find_terminal_paths()
            mt5_import_ok = True
            mt5_error = ""
            try:
                import MetaTrader5  # noqa: F401
            except Exception as exc:
                mt5_import_ok = False
                mt5_error = str(exc)
            with SESSIONS_LOCK:
                session_count = len(SESSIONS)
            json_response(
                self,
                200,
                {
                    "ok": True,
                    "service": "pulse-mt5-bridge",
                    "metaApi": False,
                    "authenticated": True,
                    "mt5Package": mt5_import_ok,
                    "mt5Error": mt5_error,
                    "terminals": terminals,
                    "sessionCount": session_count,
                },
            )
            return
        json_response(self, 404, {"ok": False, "error": "not found"})

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def require_auth(self) -> bool:
        if authorized(self):
            return True
        json_response(self, 401, {"ok": False, "error": "unauthorized"})
        return False

    def do_POST(self) -> None:
        if not self.require_auth():
            return
        path = urlparse(self.path).path
        try:
            body = self.read_json()
        except Exception:
            json_response(self, 400, {"ok": False, "error": "invalid json"})
            return

        try:
            if path == "/connect":
                self.handle_connect(body)
                return
            if path == "/disconnect":
                self.handle_disconnect(body)
                return
            if path == "/account":
                self.handle_session_call(body, {"action": "account"})
                return
            if path == "/quote":
                self.handle_session_call(
                    body, {"action": "quote", "symbol": body.get("symbol")}
                )
                return
            if path == "/candles":
                self.handle_session_call(
                    body,
                    {
                        "action": "candles",
                        "symbol": body.get("symbol"),
                        "timeframe": body.get("timeframe"),
                        "count": body.get("count"),
                    },
                )
                return
            if path == "/open":
                self.handle_open(body)
                return
            if path == "/modify_sl":
                self.handle_session_call(
                    body,
                    {
                        "action": "modify_sl",
                        "positionId": body.get("positionId"),
                        "sl": body.get("sl"),
                    },
                )
                return
            if path == "/close":
                self.handle_close(body)
                return
            if path == "/positions":
                self.handle_positions(body)
                return
            json_response(self, 404, {"ok": False, "error": "not found"})
        except Exception as exc:
            json_response(self, 500, {"ok": False, "error": str(exc)})

    def handle_connect(self, body: dict) -> None:
        login = str(body.get("login") or "").strip()
        password = str(body.get("password") or "")
        server = str(body.get("server") or "").strip()
        mode = str(body.get("mode") or "demo")
        terminal_path = str(body.get("terminalPath") or "").strip()
        if not login or not password or not server:
            json_response(
                self, 400, {"ok": False, "error": "login, password, server required"}
            )
            return

        with SESSIONS_LOCK:
            for sid, sess in list(SESSIONS.items()):
                if sess.login == login and sess.server == server:
                    sess.stop()
                    del SESSIONS[sid]

        session_id = str(uuid.uuid4())
        session = Session(session_id, login, server, mode)
        session.start()
        terminals = find_terminal_paths()
        path = terminal_path or (terminals[0] if terminals else "")
        result = session.call(
            {
                "action": "connect",
                "login": login,
                "password": password,
                "server": server,
                "terminalPath": path,
            }
        )
        if not result.get("ok"):
            session.stop()
            json_response(
                self,
                400,
                {
                    "ok": False,
                    "error": result.get("error")
                    or "MT5 connect failed. Open Exness MT5 once, then retry.",
                    "terminals": terminals,
                },
            )
            return
        with SESSIONS_LOCK:
            SESSIONS[session_id] = session
        account = result["account"]
        account["id"] = session_id
        account["mode"] = mode
        account["connected"] = True
        account["bridge"] = "local-mt5"
        account["terminalPath"] = path
        json_response(
            self,
            200,
            {
                "ok": True,
                "sessionId": session_id,
                "account": account,
                "note": "Connected to local Exness MT5 (no cloud API).",
            },
        )

    def handle_disconnect(self, body: dict) -> None:
        session_id = str(body.get("sessionId") or "")
        with SESSIONS_LOCK:
            if session_id:
                sess = SESSIONS.pop(session_id, None)
                if sess:
                    sess.stop()
            else:
                for sess in list(SESSIONS.values()):
                    sess.stop()
                SESSIONS.clear()
        json_response(self, 200, {"ok": True})

    def get_session(self, body: dict) -> Session | None:
        session_id = str(body.get("sessionId") or "")
        with SESSIONS_LOCK:
            return SESSIONS.get(session_id)

    def handle_session_call(self, body: dict, payload: dict) -> None:
        sess = self.get_session(body)
        if not sess:
            json_response(self, 404, {"ok": False, "error": "session not found"})
            return
        result = sess.call(payload)
        status = 200 if result.get("ok") else 400
        json_response(self, status, result)

    def handle_open(self, body: dict) -> None:
        sess = self.get_session(body)
        if not sess:
            json_response(self, 404, {"ok": False, "error": "session not found"})
            return
        result = sess.call(
            {
                "action": "open",
                "symbol": body.get("symbol"),
                "side": body.get("side"),
                "lots": body.get("lots"),
                "sl": body.get("sl"),
                "tp": body.get("tp"),
                "comment": body.get("comment"),
                "magic": body.get("magic") or 240812,
            }
        )
        if result.get("ok"):
            pid = str(result.get("positionId"))
            sess.meta[pid] = {
                "botId": body.get("botId") or "",
                "strategyId": body.get("strategyId") or "",
                "comment": body.get("comment") or "",
                "slMovedToBreakeven": False,
                "trailCount": 0,
            }
        status = 200 if result.get("ok") else 400
        json_response(self, status, result)

    def handle_close(self, body: dict) -> None:
        sess = self.get_session(body)
        if not sess:
            json_response(self, 404, {"ok": False, "error": "session not found"})
            return
        result = sess.call(
            {"action": "close", "positionId": body.get("positionId")}
        )
        if result.get("ok"):
            sess.meta.pop(str(body.get("positionId")), None)
        status = 200 if result.get("ok") else 400
        json_response(self, status, result)

    def handle_positions(self, body: dict) -> None:
        sess = self.get_session(body)
        if not sess:
            json_response(self, 404, {"ok": False, "error": "session not found"})
            return
        result = sess.call({"action": "positions"})
        if result.get("ok"):
            enriched = []
            for p in result.get("positions") or []:
                meta = sess.meta.get(str(p["id"]), {})
                enriched.append(
                    {
                        **p,
                        "accountId": sess.id,
                        "accountLogin": sess.login,
                        "botId": meta.get("botId") or "manual",
                        "strategyId": meta.get("strategyId") or "manual",
                        "status": "open",
                        "slMovedToBreakeven": meta.get("slMovedToBreakeven", False),
                        "trailCount": meta.get("trailCount", 0),
                    }
                )
            result["positions"] = enriched
        status = 200 if result.get("ok") else 400
        json_response(self, status, result)


def main() -> None:
    if not WORKER.is_file():
        print(f"Missing worker: {WORKER}", file=sys.stderr)
        sys.exit(1)
    if not BRIDGE_SECRET:
        print("PULSE_MT5_BRIDGE_SECRET is required", file=sys.stderr)
        sys.exit(1)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Pulse MT5 bridge on http://{HOST}:{PORT} (auth required, no MetaAPI)", flush=True)
    print(f"Terminals found: {find_terminal_paths() or ['(none — install Exness MT5)']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nBridge stopped", flush=True)
    finally:
        with SESSIONS_LOCK:
            for sess in list(SESSIONS.values()):
                sess.stop()
            SESSIONS.clear()
        server.server_close()


if __name__ == "__main__":
    main()
