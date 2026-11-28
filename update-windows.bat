@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-windows.ps1"
if errorlevel 1 (
  echo.
  echo Update finished with an error. Check the message above.
  pause
  exit /b 1
)
echo.
pause
