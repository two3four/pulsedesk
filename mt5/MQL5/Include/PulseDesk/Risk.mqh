#ifndef PULSEDESK_RISK_MQH
#define PULSEDESK_RISK_MQH

#include <Trade/Trade.mqh>

double PulseNormalizeLots(const string symbol, double lots)
{
   double minLot  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double maxLot  = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double step    = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
   if(step <= 0.0) step = 0.01;
   lots = MathFloor(lots / step) * step;
   if(lots < minLot) lots = minLot;
   if(lots > maxLot) lots = maxLot;
   int digits = 0;
   double s = step;
   while(s < 1.0 && digits < 8)
   {
      s *= 10.0;
      digits++;
   }
   return NormalizeDouble(lots, digits);
}

double PulseLotsByRiskEquity(const string symbol, const double riskPercent, const double slDistancePrice, const double equityIn)
{
   if(slDistancePrice <= 0.0) return SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);

   double equity = equityIn;
   if(equity <= 0.0) equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double riskMoney = equity * (riskPercent / 100.0);

   double tickSize  = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
   if(tickSize <= 0.0 || tickValue <= 0.0)
      return SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);

   double lossPerLot = (slDistancePrice / tickSize) * tickValue;
   if(lossPerLot <= 0.0) return SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);

   double lots = riskMoney / lossPerLot;

   // Soft cap ~3% of equity
   double maxRisk = equity * 0.03;
   while(lots > SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN) && lots * lossPerLot > maxRisk)
      lots -= SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);

   return PulseNormalizeLots(symbol, lots);
}

double PulseLotsByRisk(const string symbol, const double riskPercent, const double slDistancePrice)
{
   return PulseLotsByRiskEquity(symbol, riskPercent, slDistancePrice, AccountInfoDouble(ACCOUNT_EQUITY));
}

bool PulsePositionExists(const string symbol, const long magic)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != symbol) continue;
      if(PositionGetInteger(POSITION_MAGIC) != magic) continue;
      return true;
   }
   return false;
}

#endif
