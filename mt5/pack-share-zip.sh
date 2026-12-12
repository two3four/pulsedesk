#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="PulseDesk-FINAL"
OUT_ZIP="$ROOT/PulseDesk-MT5-FINAL.zip"

rm -rf "$ROOT/$NAME"
mkdir -p "$ROOT/$NAME/MQL5/Experts" "$ROOT/$NAME/MQL5/Include" "$ROOT/$NAME/MQL5/Files"

cp -R "$ROOT/mt5/MQL5/Experts/PulseDesk" "$ROOT/$NAME/MQL5/Experts/"
cp -R "$ROOT/mt5/MQL5/Include/PulseDesk" "$ROOT/$NAME/MQL5/Include/"
cp "$ROOT/mt5/share/PulseDesk_Accounts.xlsx" "$ROOT/$NAME/"
cp "$ROOT/mt5/share/PulseDesk_Accounts.csv" "$ROOT/$NAME/"
cp "$ROOT/mt5/share/PulseDesk_Accounts.csv" "$ROOT/$NAME/MQL5/Files/"
cp "$ROOT/mt5/share/INSTALL_ON_LAPTOP.txt" "$ROOT/$NAME/"
cp "$ROOT/mt5/share/INSTALL-PULSE-DESK.bat" "$ROOT/$NAME/"
cp "$ROOT/mt5/README.md" "$ROOT/$NAME/"
printf '1) Double-click INSTALL-PULSE-DESK.bat\n2) Edit Desktop\\\\PulseDesk_Accounts.xlsx\n3) Compile PulseDesk.mq5 in MetaEditor (F7)\n' > "$ROOT/$NAME/START_HERE.txt"

rm -f "$OUT_ZIP"
(cd "$ROOT" && zip -r "$OUT_ZIP" "$NAME")

mkdir -p "$ROOT/mt5/dist"
cp "$OUT_ZIP" "$ROOT/mt5/dist/PulseDesk-MT5-FINAL.zip"
cp "$OUT_ZIP" "$ROOT/mt5/dist/PulseDesk-MT5-Share.zip"

if [[ -d /opt/cursor/artifacts ]]; then
  cp "$OUT_ZIP" /opt/cursor/artifacts/PulseDesk-MT5-FINAL.zip
  echo "Also: /opt/cursor/artifacts/PulseDesk-MT5-FINAL.zip"
fi

ls -lh "$OUT_ZIP"
echo "Folder: $ROOT/$NAME"
echo "Zip:    $OUT_ZIP"
