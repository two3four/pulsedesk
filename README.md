# Pulse Desk

Local Exness MT5 trading desk — **no MetaAPI / no cloud API**.

## Windows (what you want)

1. Unzip the project (e.g. to `D:\PulseDesk`).
2. Double-click **`START-PULSE-DESK.bat`**.
3. It will:
   - Install **Node.js** if missing (winget)
   - Install **Python** if missing (winget)
   - `npm install` + `pip install MetaTrader5`
   - Open Exness MT5 download page if MT5 is missing
   - Start the **local MT5 bridge** + **dashboard**
4. In the browser: connect one or more MT5 accounts (demo/real). Credentials stay on your PC.

Multi-account live logins need **one MT5 terminal (or portable copy) per account** — pick the terminal path in the connect form.

## Native EA (optional)

`mt5/` and `PulseDesk-FINAL/` still ship the MQL5 Expert Advisor + Excel accounts sheet if you prefer chart-attached bots only.

## Dev

```bash
npm install
npm run dev -- -H 127.0.0.1 -p 4317
```

Bridge (Windows + Exness MT5):

```bash
pip install -r bridge/requirements.txt
python bridge/mt5_bridge.py
```
