#ifndef PULSEDESK_SMARTSL_MQH
#define PULSEDESK_SMARTSL_MQH

#include <Trade/Trade.mqh>

// Move SL to breakeven + buffer once floating profit covers spread + buffer,
// then trail after trailAfterR multiples of initial risk.
void PulseManageSmartSL(
   CTrade &trade,
   const long magic,
   const bool preferBreakeven,
   const int breakevenBufferPoints,
   const double trailAfterR,
   const int trailStepPoints
)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetInteger(POSITION_MAGIC) != magic) continue;

      string symbol = PositionGetString(POSITION_SYMBOL);
      long type = PositionGetInteger(POSITION_TYPE);
      double entry = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double volume = PositionGetDouble(POSITION_VOLUME);
      double profit = PositionGetDouble(POSITION_PROFIT);

      double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
      double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
      double bid = SymbolInfoDouble(symbol, SYMBOL_BID);
      double spread = ask - bid;
      double buffer = breakevenBufferPoints * point;
      double step = trailStepPoints * point;

      // Estimate initial SL distance from current SL if still original-ish
      double slDist = MathAbs(entry - sl);
      if(slDist <= 0.0) slDist = 50 * point;

      double tickSize  = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
      double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
      if(tickSize <= 0.0) continue;
      double spreadCost = (spread / tickSize) * tickValue * volume;
      double lockProfit = (buffer / tickSize) * tickValue * volume;
      double beTrigger = spreadCost + lockProfit;

      double initialRiskMoney = (slDist / tickSize) * tickValue * volume;
      double rMultiple = (initialRiskMoney > 0.0) ? (profit / initialRiskMoney) : 0.0;

      bool isBuy = (type == POSITION_TYPE_BUY);
      double newSL = sl;
      bool changed = false;

      // Breakeven lock
      bool alreadyBE = false;
      if(isBuy) alreadyBE = (sl >= entry);
      else      alreadyBE = (sl > 0.0 && sl <= entry);

      if(preferBreakeven && !alreadyBE && profit >= beTrigger)
      {
         newSL = isBuy ? (entry + buffer) : (entry - buffer);
         changed = true;
         alreadyBE = true;
      }

      // Trail
      if(alreadyBE && rMultiple >= trailAfterR)
      {
         if(isBuy)
         {
            double candidate = bid - step;
            if(candidate > newSL)
            {
               newSL = candidate;
               changed = true;
            }
         }
         else
         {
            double candidate = ask + step;
            if(newSL == 0.0 || candidate < newSL)
            {
               newSL = candidate;
               changed = true;
            }
         }
      }

      if(!changed) continue;

      int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
      newSL = NormalizeDouble(newSL, digits);
      if(MathAbs(newSL - sl) < point) continue;

      trade.PositionModify(ticket, newSL, tp);
   }
}

#endif
