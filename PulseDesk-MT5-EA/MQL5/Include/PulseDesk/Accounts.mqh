#ifndef PULSEDESK_ACCOUNTS_MQH
#define PULSEDESK_ACCOUNTS_MQH

// Loads PulseDesk_Accounts.csv from MQL5/Files (or Common\Files if FILE_COMMON).
// Columns: AccountLogin,Balance,RiskPercent,Enabled,Strategy,Notes
// Save Excel as CSV (UTF-8) with that header, then copy to MQL5\Files\

struct PulseAccountRow
{
   long   login;
   double balance;      // if > 0, used for lot sizing instead of live equity
   double riskPercent;
   bool   enabled;
   string strategyHint; // optional label
   string notes;
};

bool PulseParseBool(string s)
{
   StringTrimLeft(s);
   StringTrimRight(s);
   StringToLower(s);
   return (s == "1" || s == "y" || s == "yes" || s == "true" || s == "on" || s == "enabled");
}

string PulseCsvField(const string line, const int index)
{
   string parts[];
   int n = StringSplit(line, ',', parts);
   if(index < 0 || index >= n) return "";
   string v = parts[index];
   StringTrimLeft(v);
   StringTrimRight(v);
   // strip quotes
   if(StringLen(v) >= 2 && StringGetCharacter(v, 0) == '"' && StringGetCharacter(v, StringLen(v) - 1) == '"')
      v = StringSubstr(v, 1, StringLen(v) - 2);
   return v;
}

bool PulseLoadAccountRow(const string fileName, const bool useCommonFolder, PulseAccountRow &out)
{
   out.login = 0;
   out.balance = 0.0;
   out.riskPercent = 0.0;
   out.enabled = false;
   out.strategyHint = "";
   out.notes = "";

   long myLogin = AccountInfoInteger(ACCOUNT_LOGIN);
   int flags = FILE_READ | FILE_TXT | FILE_ANSI;
   if(useCommonFolder) flags |= FILE_COMMON;

   int h = FileOpen(fileName, flags);
   if(h == INVALID_HANDLE)
      return false;

   bool found = false;
   bool headerSkipped = false;
   while(!FileIsEnding(h))
   {
      string line = FileReadString(h);
      StringTrimLeft(line);
      StringTrimRight(line);
      if(StringLen(line) == 0) continue;
      if(!headerSkipped)
      {
         headerSkipped = true;
         // skip header if it looks like one
         string first = PulseCsvField(line, 0);
         StringToLower(first);
         if(StringFind(first, "account") >= 0) continue;
      }

      string loginStr = PulseCsvField(line, 0);
      long login = (long)StringToInteger(loginStr);
      if(login != myLogin) continue;

      out.login = login;
      out.balance = StringToDouble(PulseCsvField(line, 1));
      out.riskPercent = StringToDouble(PulseCsvField(line, 2));
      out.enabled = PulseParseBool(PulseCsvField(line, 3));
      out.strategyHint = PulseCsvField(line, 4);
      out.notes = PulseCsvField(line, 5);
      found = true;
      break;
   }
   FileClose(h);
   return found;
}

// Equity base for lot sizing: sheet Balance if set, else live equity
double PulseEquityForRisk(const PulseAccountRow &row, const bool useSheetBalance)
{
   double live = AccountInfoDouble(ACCOUNT_EQUITY);
   if(useSheetBalance && row.balance > 0.0) return row.balance;
   return live;
}

#endif
