@echo off
setlocal
set "ROOT=%~dp0"
set "APP=%~dp0release\win-unpacked\ShiYu.exe"
if not exist "%APP%" set "APP=%~dp0win-unpacked\ShiYu.exe"
if not exist "%APP%" set "APP=%~dp0ShiYu.exe"
if not exist "%APP%" (
  echo ShiYu.exe was not found. Please install ShiYu first or keep this file beside win-unpacked.
  pause
  exit /b 1
)
set "SHIYU_DATA_DIR=%ROOT%data"
set "SHIYU_USER_DATA_DIR=%ROOT%profile"
set "ELECTRON_RUN_AS_NODE="
if not exist "%ROOT%profile" mkdir "%ROOT%profile"
start "" "%APP%" --no-sandbox --disable-gpu --user-data-dir="%ROOT%profile"
endlocal
