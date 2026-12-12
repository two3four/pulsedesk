# Pulse Desk — native MT5 Expert Advisor (no API)

Algo trading runs **inside Exness MetaTrader 5**. No MetaAPI.

## Multi-account (Excel)

1. Open **`PulseDesk_Accounts.xlsx`** (in the share zip / `mt5/share/`).
2. Fill rows:

| AccountLogin | Balance | RiskPercent | Enabled | Strategy | Notes |
| --- | --- | --- | --- | --- | --- |
| 12345678 | 200 | 1 | YES | Gold Pulse | small account |
| 87654321 | 1000 | 1 | YES | BTC Thrust | |

3. **Save As → CSV UTF-8** named `PulseDesk_Accounts.csv`.
4. Copy CSV to MT5: `MQL5\Files\PulseDesk_Accounts.csv`.

The EA reads the row matching the **logged-in MT5 account number**.  
Lots use that row’s **RiskPercent** and (if set) **Balance**.  
`Enabled=NO` skips trading on that login.

**Important:** one MT5 terminal = one logged-in account. For many Exness accounts, run the EA on each terminal/laptop with the same sheet.

## Install on Exness MT5

**One-click (Windows):** unzip the pack, then double-click **`INSTALL-PULSE-DESK.bat`**.
It finds your MT5 data folder(s), copies Experts / Include / CSV, and puts the Excel on Desktop (and `D:\PulseDesk\` if D: exists).

Manual:
1. Open **Exness MT5** → **File → Open Data Folder**.
2. Copy:
   - `MQL5/Experts/PulseDesk/` → `MQL5/Experts/PulseDesk/`
   - `MQL5/Include/PulseDesk/` → `MQL5/Include/PulseDesk/`
   - `MQL5/Files/PulseDesk_Accounts.csv` → `MQL5/Files/`
3. MetaEditor → compile `PulseDesk.mq5` (F7).
4. Enable **Algo Trading**, attach EA to the chart.

See `INSTALL_ON_LAPTOP.txt` in the zip for the full walkthrough.

## Chart setup

| Strategy in EA | Symbol | Timeframe |
| --- | --- | --- |
| Gold Pulse Scalper | `XAUUSD` | M5 |
| BTC Thrust Momentum | `BTCUSD` | M15 |
| FX Trend Rider | `GBPUSD` / `USDJPY` / `USDCHF` | H1 |
| Multi Breakout | `XAUUSD` / `NAS100` / `US500` | M15 |

Use a different **Magic number** per chart if several EAs run together.

## Indicator: see what the BTC Scalper is planning

`MQL5/Indicators/PulseDesk/PulseDesk_BTC_Scalper.mq5` mirrors the dashboard's
**BTC Scalper M5 (experimental)** rules. Display only; it never trades. It draws
EMA 9/21/200, arrows where the bot's rules fired, a panel saying what the bot
waits for, and the planned (or live) stop, take profit and breakeven levels.

Install into every MT5 on this PC and compile:

```powershell
& .\mt5\install-indicator.ps1
```

Then in MT5 open a **BTCUSDm M5** chart and drag **Indicators → PulseDesk →
PulseDesk_BTC_Scalper** onto it.

## Share zip

Build/update the zip from the repo root:

```bash
bash mt5/pack-share-zip.sh
```

Output: `mt5/dist/PulseDesk-MT5-Share.zip` (also copied under artifacts when packing in the agent).
