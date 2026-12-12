//+------------------------------------------------------------------+
//| PulseDesk BTC Scalper — shows what the bot is planning            |
//|                                                                  |
//| Mirrors the rules of "BTC Scalper M5 (experimental)" in          |
//| src/lib/trading/strategies/index.ts (case "btc-scalper"):        |
//|  - BUY  when EMA9 crosses above EMA21 on a closed bar and the    |
//|         close is above EMA200                                    |
//|  - SELL when EMA9 crosses below EMA21 and the close is below     |
//|         EMA200                                                   |
//|  - stop 2 x ATR(14), take profit 1.5R (3 x ATR),                 |
//|    stop to breakeven at +1R, then trailed 2 x ATR behind price   |
//| ATR is the simple average of true range, as in the app.          |
//| Use it on the BTCUSDm M5 chart. It only displays; it never       |
//| trades.                                                          |
//+------------------------------------------------------------------+
#property copyright   "PulseDesk"
#property version     "1.00"
#property description "Shows what PulseDesk's BTC Scalper M5 is waiting for, and its planned stop, take profit and breakeven levels. Display only."
#property indicator_chart_window
#property indicator_buffers 5
#property indicator_plots   5

#property indicator_label1  "EMA9 (fast)"
#property indicator_type1   DRAW_LINE
#property indicator_color1  clrDodgerBlue
#property indicator_width1  1

#property indicator_label2  "EMA21 (slow)"
#property indicator_type2   DRAW_LINE
#property indicator_color2  clrOrange
#property indicator_width2  1

#property indicator_label3  "EMA200 (trend)"
#property indicator_type3   DRAW_LINE
#property indicator_color3  clrMagenta
#property indicator_width3  2

#property indicator_label4  "Bot BUY signal"
#property indicator_type4   DRAW_ARROW
#property indicator_color4  clrLime
#property indicator_width4  2

#property indicator_label5  "Bot SELL signal"
#property indicator_type5   DRAW_ARROW
#property indicator_color5  clrRed
#property indicator_width5  2

input int    InpFast      = 9;     // Fast EMA
input int    InpSlow      = 21;    // Slow EMA
input int    InpTrend     = 200;   // Trend EMA
input int    InpAtr       = 14;    // ATR period
input double InpSlAtr     = 2.0;   // Stop = ATR x
input double InpTpR       = 1.5;   // Take profit in R
input string InpTag       = "BSC"; // Bot's order-comment tag
input bool   InpPlanLines = true;  // Draw planned SL/TP lines when flat

double bFast[], bSlow[], bTrend[], bBuy[], bSell[];
#define PFX "PDSCALP_"

int OnInit()
{
   SetIndexBuffer(0, bFast,  INDICATOR_DATA);
   SetIndexBuffer(1, bSlow,  INDICATOR_DATA);
   SetIndexBuffer(2, bTrend, INDICATOR_DATA);
   SetIndexBuffer(3, bBuy,   INDICATOR_DATA);
   SetIndexBuffer(4, bSell,  INDICATOR_DATA);
   PlotIndexSetInteger(3, PLOT_ARROW, 233);
   PlotIndexSetInteger(4, PLOT_ARROW, 234);
   for(int p = 0; p < 5; p++)
      PlotIndexSetDouble(p, PLOT_EMPTY_VALUE, EMPTY_VALUE);
   PlotIndexSetInteger(2, PLOT_DRAW_BEGIN, InpTrend);
   IndicatorSetString(INDICATOR_SHORTNAME, "PulseDesk BTC Scalper plan");
   IndicatorSetInteger(INDICATOR_DIGITS, _Digits);
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   ObjectsDeleteAll(0, PFX);
   Comment("");
}

// ATR as in the app: simple average of the last n true ranges ending at bar i.
double AtrAt(const int i, const double &high[], const double &low[], const double &close[])
{
   if(i < InpAtr) return(0.0);
   double sum = 0.0;
   for(int j = i - InpAtr + 1; j <= i; j++)
   {
      double tr = MathMax(high[j] - low[j],
                  MathMax(MathAbs(high[j] - close[j - 1]), MathAbs(low[j] - close[j - 1])));
      sum += tr;
   }
   return(sum / InpAtr);
}

void HLine(const string name, const double price, const color clr, const ENUM_LINE_STYLE style, const string text)
{
   string id = PFX + name;
   if(ObjectFind(0, id) < 0)
      ObjectCreate(0, id, OBJ_HLINE, 0, 0, price);
   ObjectSetDouble(0, id, OBJPROP_PRICE, price);
   ObjectSetInteger(0, id, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, id, OBJPROP_STYLE, style);
   ObjectSetInteger(0, id, OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, id, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, id, OBJPROP_BACK, true);
   ObjectSetString(0, id, OBJPROP_TEXT, text);
   ObjectSetString(0, id, OBJPROP_TOOLTIP, text);
}

string Money(const double v) { return(StringFormat("$%.2f", v)); }

int OnCalculate(const int rates_total, const int prev_calculated,
                const datetime &time[], const double &open[], const double &high[],
                const double &low[], const double &close[], const long &tick_volume[],
                const long &volume[], const int &spread[])
{
   if(rates_total < InpTrend + 5) return(0);
   double kF = 2.0 / (InpFast + 1), kS = 2.0 / (InpSlow + 1), kT = 2.0 / (InpTrend + 1);
   int start = (prev_calculated > 1) ? prev_calculated - 1 : 0;

   for(int i = start; i < rates_total; i++)
   {
      if(i == 0)
      {
         bFast[i] = bSlow[i] = bTrend[i] = close[i];
      }
      else
      {
         bFast[i]  = close[i] * kF + bFast[i - 1]  * (1.0 - kF);
         bSlow[i]  = close[i] * kS + bSlow[i - 1]  * (1.0 - kS);
         bTrend[i] = close[i] * kT + bTrend[i - 1] * (1.0 - kT);
      }
      bBuy[i] = EMPTY_VALUE;
      bSell[i] = EMPTY_VALUE;
      // Signals only on closed bars, after the trend EMA has warmed up — like the bot.
      if(i >= InpTrend && i <= rates_total - 2)
      {
         double a = AtrAt(i, high, low, close);
         if(bFast[i - 1] <= bSlow[i - 1] && bFast[i] > bSlow[i] && close[i] > bTrend[i])
            bBuy[i] = low[i] - a * 0.5;
         if(bFast[i - 1] >= bSlow[i - 1] && bFast[i] < bSlow[i] && close[i] < bTrend[i])
            bSell[i] = high[i] + a * 0.5;
      }
   }

   // ---------- panel: what the bot sees on the last CLOSED bar ----------
   int c = rates_total - 2;
   double atr = AtrAt(c, high, low, close);
   double slDist = InpSlAtr * atr;
   double tpDist = InpTpR * slDist;
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double contract = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_CONTRACT_SIZE);
   double perMinLot = contract * 0.01; // money per 1.0 price move at 0.01 lot (USD-quoted symbols)
   bool trendUp = close[c] > bTrend[c];
   bool fastAbove = bFast[c] > bSlow[c];
   double gap = bFast[c] - bSlow[c];

   string plan;
   if(trendUp)
   {
      plan = "TREND: UP (price above EMA200)  ->  bot only BUYS\n";
      if(!fastAbove)
         plan += StringFormat("WAITING: EMA9 to cross ABOVE EMA21 (EMA9 is %.2f below)\n", -gap);
      else
         plan += "WAITING: EMA9 is already above EMA21 - it must dip below, then cross back up\n";
   }
   else
   {
      plan = "TREND: DOWN (price below EMA200)  ->  bot only SELLS\n";
      if(fastAbove)
         plan += StringFormat("WAITING: EMA9 to cross BELOW EMA21 (EMA9 is %.2f above)\n", gap);
      else
         plan += "WAITING: EMA9 is already below EMA21 - it must rise above, then cross back down\n";
   }

   // last signal on the chart
   string lastSig = "none on this chart";
   for(int i = c; i >= InpTrend; i--)
   {
      if(bBuy[i] != EMPTY_VALUE)  { lastSig = "BUY at "  + TimeToString(time[i], TIME_DATE | TIME_MINUTES); break; }
      if(bSell[i] != EMPTY_VALUE) { lastSig = "SELL at " + TimeToString(time[i], TIME_DATE | TIME_MINUTES); break; }
   }

   int secsLeft = (int)(time[rates_total - 1] + PeriodSeconds() - TimeCurrent());
   if(secsLeft < 0) secsLeft = 0;

   string text = "PulseDesk BTC Scalper M5 - what the bot is planning\n";
   if(Period() != PERIOD_M5)
      text += "!! The bot trades M5 - switch this chart to M5 for matching signals !!\n";
   text += "--------------------------------------------------------\n";
   text += plan;
   text += StringFormat("Next check: when this candle closes, in %d:%02d\n", secsLeft / 60, secsLeft % 60);
   text += "Last signal: " + lastSig + "\n";
   text += StringFormat("ATR(14): %.2f   spread now: %.2f (%.0f%% of ATR)\n", atr, ask - bid, atr > 0 ? (ask - bid) / atr * 100 : 0);
   text += StringFormat("If it trades: stop %.2f away (%s at 0.01 lot), take profit %.2f away (%s)\n",
                        slDist, Money(slDist * perMinLot), tpDist, Money(tpDist * perMinLot));
   text += "Then: stop to breakeven at +1R, trail 2 x ATR behind the best price\n";

   // ---------- open bot position, if any ----------
   ObjectsDeleteAll(0, PFX);
   bool havePos = false;
   for(int p = PositionsTotal() - 1; p >= 0; p--)
   {
      if(PositionGetSymbol(p) != _Symbol) continue;
      string cm = PositionGetString(POSITION_COMMENT);
      if(StringFind(cm, InpTag) < 0) continue;
      havePos = true;
      bool isBuy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
      double entry = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double profit = PositionGetDouble(POSITION_PROFIT);
      double r = 0.0;
      int k = StringFind(cm, "slDist=");
      if(k >= 0)
      {
         string rest = StringSubstr(cm, k + 7);
         int bar = StringFind(rest, "|");
         r = StringToDouble(bar >= 0 ? StringSubstr(rest, 0, bar) : rest);
      }
      if(r <= 0) r = MathAbs(entry - sl);
      double now = isBuy ? bid : ask;
      double inR = r > 0 ? (isBuy ? now - entry : entry - now) / r : 0;
      double beTrigger = isBuy ? entry + r : entry - r;
      bool atBe = isBuy ? sl >= entry : (sl > 0 && sl <= entry);
      text += "--------------------------------------------------------\n";
      text += StringFormat("OPEN %s  entry %.2f   now %+.2fR   P/L %s\n", isBuy ? "BUY" : "SELL", entry, inR, Money(profit));
      text += StringFormat("Stop %.2f   Take profit %.2f\n", sl, tp);
      text += atBe ? "Stop is at breakeven or better - this trade can no longer lose\n"
                   : StringFormat("Stop moves to breakeven when price reaches %.2f (+1R)\n", beTrigger);
      HLine("entry", entry, clrSilver, STYLE_DOT, "Bot entry");
      if(sl > 0) HLine("sl", sl, clrRed, STYLE_SOLID, "Bot stop-loss");
      if(tp > 0) HLine("tp", tp, clrLime, STYLE_SOLID, "Bot take profit (1.5R)");
      if(!atBe) HLine("be", beTrigger, clrGold, STYLE_DASH, "Breakeven trigger (+1R)");
   }

   if(!havePos && InpPlanLines && atr > 0)
   {
      if(trendUp)
      {
         HLine("plan_sl", ask - slDist, clrRed, STYLE_DASHDOTDOT, "PLAN stop if a BUY fires now");
         HLine("plan_tp", ask + tpDist, clrLime, STYLE_DASHDOTDOT, "PLAN take profit if a BUY fires now");
      }
      else
      {
         HLine("plan_sl", bid + slDist, clrRed, STYLE_DASHDOTDOT, "PLAN stop if a SELL fires now");
         HLine("plan_tp", bid - tpDist, clrLime, STYLE_DASHDOTDOT, "PLAN take profit if a SELL fires now");
      }
      text += "(dashed lines = where stop and target would go if a signal fired now)\n";
   }
   if(!havePos)
      text += "No open bot trade on this symbol\n";

   Comment(text);
   ChartRedraw();
   return(rates_total);
}
//+------------------------------------------------------------------+
