//+------------------------------------------------------------------+
//| PulseDesk.mq5                                                    |
//| Native Exness/MT5 algo — no external API                         |
//| Profit-filtered strategies from Pulse Desk backtests             |
//+------------------------------------------------------------------+
#property copyright "Pulse Desk"
#property version   "1.00"
#property strict

#include <Trade/Trade.mqh>
#include <PulseDesk/Risk.mqh>
#include <PulseDesk/SmartSL.mqh>
#include <PulseDesk/Accounts.mqh>

enum ENUM_PULSE_STRATEGY
{
   STRAT_GOLD_PULSE = 0,   // Gold Pulse Scalper (XAUUSD M5)
   STRAT_BTC_THRUST = 1,   // BTC Thrust Momentum (BTCUSD M15)
   STRAT_FX_RIDER   = 2,   // FX Trend Rider (GBPUSD/USDJPY/USDCHF H1)
   STRAT_MULTI_BREAK= 3    // Multi Breakout (XAUUSD/NAS100/US500 M15)
};

input group "=== Strategy ==="
input ENUM_PULSE_STRATEGY InpStrategy   = STRAT_GOLD_PULSE; // Strategy
input long                InpMagic      = 240812;           // Magic number
input string              InpComment    = "PulseDesk";      // Order comment

input group "=== Risk ==="
input double InpRiskPercent             = 1.0;   // Risk % (used if account not in Excel/CSV)
input int    InpMaxSpreadPoints         = 80;    // Max spread (points) to enter
input int    InpSlippagePoints          = 30;    // Deviation (points)

input group "=== Multi-account Excel/CSV ==="
input string InpAccountsFile            = "PulseDesk_Accounts.csv"; // File in MQL5\\Files
input bool   InpUseAccountsFile         = true;  // Look up this MT5 login in the sheet
input bool   InpUseSheetBalance         = true;  // Size lots from sheet Balance if set
input bool   InpRequireListedAccount    = false; // If true, trade only when login is in sheet

input group "=== Smart SL ==="
input bool   InpPreferBreakeven         = true;  // Move SL to BE after spread covered
input int    InpBEBufferPoints          = 20;    // BE buffer (points)
input double InpTrailAfterR             = 1.2;   // Trail after R-multiple
input int    InpTrailStepPoints         = 40;    // Trail step (points)

input group "=== Gold Pulse ==="
input int InpGoldFastEMA = 8;
input int InpGoldSlowEMA = 21;
input int InpGoldRSI     = 14;

input group "=== BTC / Multi ==="
input int InpRangeBars   = 12;
input int InpAtrPeriod   = 14;

input group "=== FX Rider ==="
input int InpFxFastEMA = 20;
input int InpFxSlowEMA = 50;
input int InpFxRSI     = 14;

CTrade trade;
datetime lastBarTime = 0;
PulseAccountRow g_acct;
bool g_acctLoaded = false;

void RefreshAccountSettings()
{
   g_acctLoaded = false;
   if(!InpUseAccountsFile) return;
   if(PulseLoadAccountRow(InpAccountsFile, false, g_acct))
   {
      g_acctLoaded = true;
      Print("Accounts sheet matched login ", g_acct.login,
            " balance=", g_acct.balance,
            " risk%=", g_acct.riskPercent,
            " enabled=", g_acct.enabled);
   }
   else
   {
      Print("No row for login ", AccountInfoInteger(ACCOUNT_LOGIN),
            " in ", InpAccountsFile, " — using EA input risk ", InpRiskPercent, "%");
   }
}

double ActiveRiskPercent()
{
   if(g_acctLoaded && g_acct.riskPercent > 0.0) return g_acct.riskPercent;
   return InpRiskPercent;
}

double ActiveEquityBase()
{
   if(g_acctLoaded) return PulseEquityForRisk(g_acct, InpUseSheetBalance);
   return AccountInfoDouble(ACCOUNT_EQUITY);
}

bool AccountAllowedToTrade()
{
   if(!InpUseAccountsFile) return true;
   if(!g_acctLoaded)
      return !InpRequireListedAccount;
   return g_acct.enabled;
}

//+------------------------------------------------------------------+
int OnInit()
{
   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(_Symbol);
   RefreshAccountSettings();

   Print("Pulse Desk EA on ", _Symbol, " strategy=", (int)InpStrategy,
         " risk=", ActiveRiskPercent(), "% equityBase=", ActiveEquityBase(),
         " — native MT5 multi-account via CSV/Excel");
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
void OnDeinit(const int reason) {}

//+------------------------------------------------------------------+
void OnTick()
{
   PulseManageSmartSL(trade, InpMagic, InpPreferBreakeven, InpBEBufferPoints,
                      InpTrailAfterR, InpTrailStepPoints);

   // New bar only
   datetime t = iTime(_Symbol, _Period, 0);
   if(t == lastBarTime) return;
   lastBarTime = t;

   RefreshAccountSettings();
   if(!AccountAllowedToTrade()) return;

   if(PulsePositionExists(_Symbol, InpMagic)) return;

   double spreadPts = (SymbolInfoDouble(_Symbol, SYMBOL_ASK) - SymbolInfoDouble(_Symbol, SYMBOL_BID))
                      / SymbolInfoDouble(_Symbol, SYMBOL_POINT);
   if(spreadPts > InpMaxSpreadPoints) return;

   int signal = 0; // 1 buy, -1 sell
   double slDist = 0.0;
   double tpDist = 0.0;

   if(!BuildSignal(signal, slDist, tpDist)) return;
   if(signal == 0 || slDist <= 0.0) return;

   double lots = PulseLotsByRiskEquity(_Symbol, ActiveRiskPercent(), slDist, ActiveEquityBase());
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   int digits = (int)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS);

   if(signal > 0)
   {
      double sl = NormalizeDouble(ask - slDist, digits);
      double tp = NormalizeDouble(ask + tpDist, digits);
      if(!trade.Buy(lots, _Symbol, ask, sl, tp, InpComment))
         Print("Buy failed: ", trade.ResultRetcodeDescription());
   }
   else
   {
      double sl = NormalizeDouble(bid + slDist, digits);
      double tp = NormalizeDouble(bid - tpDist, digits);
      if(!trade.Sell(lots, _Symbol, bid, sl, tp, InpComment))
         Print("Sell failed: ", trade.ResultRetcodeDescription());
   }
}

//+------------------------------------------------------------------+
bool BuildSignal(int &signal, double &slDist, double &tpDist)
{
   signal = 0;
   slDist = 0.0;
   tpDist = 0.0;

   switch(InpStrategy)
   {
      case STRAT_GOLD_PULSE:  return SignalGoldPulse(signal, slDist, tpDist);
      case STRAT_BTC_THRUST:  return SignalBtcThrust(signal, slDist, tpDist);
      case STRAT_FX_RIDER:    return SignalFxRider(signal, slDist, tpDist);
      case STRAT_MULTI_BREAK: return SignalMultiBreak(signal, slDist, tpDist);
   }
   return false;
}

//+------------------------------------------------------------------+
double ATRValue(const int period)
{
   int h = iATR(_Symbol, _Period, period);
   if(h == INVALID_HANDLE) return 0.0;
   double buf[];
   ArraySetAsSeries(buf, true);
   if(CopyBuffer(h, 0, 1, 1, buf) < 1)
   {
      IndicatorRelease(h);
      return 0.0;
   }
   double v = buf[0];
   IndicatorRelease(h);
   return v;
}

double RSIValue(const int period, const int shift)
{
   int h = iRSI(_Symbol, _Period, period, PRICE_CLOSE);
   if(h == INVALID_HANDLE) return 0.0;
   double buf[];
   ArraySetAsSeries(buf, true);
   if(CopyBuffer(h, 0, shift, 1, buf) < 1)
   {
      IndicatorRelease(h);
      return 0.0;
   }
   double v = buf[0];
   IndicatorRelease(h);
   return v;
}

double EMAValue(const int period, const int shift)
{
   int h = iMA(_Symbol, _Period, period, 0, MODE_EMA, PRICE_CLOSE);
   if(h == INVALID_HANDLE) return 0.0;
   double buf[];
   ArraySetAsSeries(buf, true);
   if(CopyBuffer(h, 0, shift, 1, buf) < 1)
   {
      IndicatorRelease(h);
      return 0.0;
   }
   double v = buf[0];
   IndicatorRelease(h);
   return v;
}

//+------------------------------------------------------------------+
bool SignalGoldPulse(int &signal, double &slDist, double &tpDist)
{
   // Prefer chart M5 on XAUUSD
   double e8_0  = EMAValue(InpGoldFastEMA, 1);
   double e8_1  = EMAValue(InpGoldFastEMA, 2);
   double e21_0 = EMAValue(InpGoldSlowEMA, 1);
   double e21_1 = EMAValue(InpGoldSlowEMA, 2);
   double r = RSIValue(InpGoldRSI, 1);
   double atr = ATRValue(InpAtrPeriod);
   if(atr <= 0.0) return false;

   double close1 = iClose(_Symbol, _Period, 1);
   double close2 = iClose(_Symbol, _Period, 2);
   double low1 = iLow(_Symbol, _Period, 1);
   double high1 = iHigh(_Symbol, _Period, 1);

   bool crossedUp = (e8_1 <= e21_1 && e8_0 > e21_0);
   bool crossedDn = (e8_1 >= e21_1 && e8_0 < e21_0);
   bool pullUp = (e8_0 > e21_0 && low1 <= e8_0 && close1 > e8_0 && close1 > close2);
   bool pullDn = (e8_0 < e21_0 && high1 >= e8_0 && close1 < e8_0 && close1 < close2);

   if((crossedUp || pullUp) && r > 42.0 && r < 75.0)
   {
      signal = 1;
      slDist = atr * 1.2;
      tpDist = atr * 1.8;
      return true;
   }
   if((crossedDn || pullDn) && r < 58.0 && r > 25.0)
   {
      signal = -1;
      slDist = atr * 1.2;
      tpDist = atr * 1.8;
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
bool SignalBtcThrust(int &signal, double &slDist, double &tpDist)
{
   double atr = ATRValue(InpAtrPeriod);
   if(atr <= 0.0) return false;
   double r = RSIValue(14, 1);

   int bars = InpRangeBars;
   int hh = iHighest(_Symbol, _Period, MODE_HIGH, bars, 2);
   int ll = iLowest(_Symbol, _Period, MODE_LOW, bars, 2);
   if(hh < 0 || ll < 0) return false;
   double hi = iHigh(_Symbol, _Period, hh);
   double lo = iLow(_Symbol, _Period, ll);
   double range = hi - lo;
   if(range <= 0.0) return false;

   double close1 = iClose(_Symbol, _Period, 1);
   double close3 = iClose(_Symbol, _Period, 3);
   double open1 = iOpen(_Symbol, _Period, 1);

   bool momUp = (close1 > close3 && r > 55.0);
   bool momDn = (close1 < close3 && r < 45.0);

   if((close1 > hi || (close1 > hi - range * 0.08 && momUp)) && close1 >= open1)
   {
      signal = 1;
      slDist = atr * 1.5;
      tpDist = atr * 2.4;
      return true;
   }
   if((close1 < lo || (close1 < lo + range * 0.08 && momDn)) && close1 <= open1)
   {
      signal = -1;
      slDist = atr * 1.5;
      tpDist = atr * 2.4;
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
bool SignalFxRider(int &signal, double &slDist, double &tpDist)
{
   double e20 = EMAValue(InpFxFastEMA, 1);
   double e50 = EMAValue(InpFxSlowEMA, 1);
   double r = RSIValue(InpFxRSI, 1);
   double atr = ATRValue(InpAtrPeriod);
   if(atr <= 0.0) return false;

   double close1 = iClose(_Symbol, _Period, 1);
   double low1 = iLow(_Symbol, _Period, 1);
   double high1 = iHigh(_Symbol, _Period, 1);

   bool uptrend = (e20 > e50);
   bool pullBuy = uptrend && low1 <= e20 && close1 > e20 && r > 40.0 && r < 65.0;
   bool pullSell = !uptrend && high1 >= e20 && close1 < e20 && r < 60.0 && r > 35.0;

   if(pullBuy)
   {
      signal = 1;
      slDist = atr * 1.6;
      tpDist = atr * 2.5;
      return true;
   }
   if(pullSell)
   {
      signal = -1;
      slDist = atr * 1.6;
      tpDist = atr * 2.5;
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
bool SignalMultiBreak(int &signal, double &slDist, double &tpDist)
{
   double atr = ATRValue(InpAtrPeriod);
   if(atr <= 0.0) return false;

   int lookback = 16;
   int hh = iHighest(_Symbol, _Period, MODE_HIGH, lookback, 2);
   int ll = iLowest(_Symbol, _Period, MODE_LOW, lookback, 2);
   if(hh < 0 || ll < 0) return false;
   double hi = iHigh(_Symbol, _Period, hh);
   double lo = iLow(_Symbol, _Period, ll);
   double close1 = iClose(_Symbol, _Period, 1);
   double open1 = iOpen(_Symbol, _Period, 1);
   double body = MathAbs(close1 - open1);
   if(body < atr * 0.35) return false;

   if(close1 > hi)
   {
      signal = 1;
      slDist = atr * 1.4;
      tpDist = atr * 2.2;
      return true;
   }
   if(close1 < lo)
   {
      signal = -1;
      slDist = atr * 1.4;
      tpDist = atr * 2.2;
      return true;
   }
   return false;
}
//+------------------------------------------------------------------+
