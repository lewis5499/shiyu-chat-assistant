$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $root 'release\win-unpacked\ShiYu.exe'
if (-not (Test-Path -LiteralPath $exe)) { $exe = Join-Path $root 'ShiYu.exe' }
if (-not (Test-Path -LiteralPath $exe)) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show('ShiYu.exe was not found. Please keep this project folder intact.', 'ShiYu') | Out-Null
  exit 1
}
$env:SHIYU_DATA_DIR = Join-Path $root 'data'
$env:SHIYU_USER_DATA_DIR = Join-Path $root 'profile'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $env:SHIYU_USER_DATA_DIR | Out-Null
& $exe '--no-sandbox' '--disable-gpu' "--user-data-dir=$env:SHIYU_USER_DATA_DIR"
