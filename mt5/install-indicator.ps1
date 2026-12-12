# Installs the PulseDesk MT5 indicators into every MT5 data folder on this PC and compiles them.
# Run from PowerShell:  & .\mt5\install-indicator.ps1
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'MQL5\Indicators\PulseDesk'
$editor = 'C:\Program Files\MetaTrader 5\MetaEditor64.exe'
$terminals = Get-ChildItem (Join-Path $env:APPDATA 'MetaQuotes\Terminal') -Directory |
    Where-Object { Test-Path (Join-Path $_.FullName 'MQL5\Indicators') }
if (-not $terminals) { throw 'No MT5 data folder found under %APPDATA%\MetaQuotes\Terminal' }
foreach ($t in $terminals) {
    $dest = Join-Path $t.FullName 'MQL5\Indicators\PulseDesk'
    New-Item -ItemType Directory -Force $dest | Out-Null
    Copy-Item (Join-Path $src '*.mq5') $dest -Force
    foreach ($f in Get-ChildItem $dest -Filter '*.mq5') {
        $log = [IO.Path]::ChangeExtension($f.FullName, '.log')
        if (Test-Path $editor) {
            Start-Process $editor -ArgumentList "/compile:`"$($f.FullName)`"", "/log:`"$log`"" -Wait
            $result = (Get-Content $log -Encoding Unicode | Select-String 'Result:').Line
            Write-Host "$($f.Name) -> $dest : $result"
        } else {
            Write-Host "$($f.Name) copied to $dest (compile it in MetaEditor with F7)"
        }
    }
}
Write-Host 'Done. In MT5: Navigator -> Indicators -> PulseDesk (right-click Indicators -> Refresh if you do not see it).'
