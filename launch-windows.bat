@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ is not installed or not on PATH.
  echo Download Node.js from https://nodejs.org/ and reopen launch-windows.bat.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm was not found on PATH. Reinstall Node.js 22+ from https://nodejs.org/.
  pause
  exit /b 1
)

set NEEDS_INSTALL=0
if not exist "node_modules\express\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\dotenv\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\vite\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\@modelcontextprotocol\sdk\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\zod\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\@napi-rs\canvas\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\pdfjs-dist\standard_fonts\LiberationSans-Regular.ttf" set NEEDS_INSTALL=1
if not exist "node_modules\unpdf\package.json" set NEEDS_INSTALL=1
if not exist "node_modules\tsx\package.json" set NEEDS_INSTALL=1

if "%NEEDS_INSTALL%"=="1" (
  echo First-time setup: installing Second Brain OS dependencies...
  call npm install --include=dev
  if errorlevel 1 (
    echo [ERROR] npm install failed. Check your internet connection and retry.
    pause
    exit /b 1
  )
)

echo Building Second Brain OS frontend...
call npm run build
if errorlevel 1 (
  echo [ERROR] Frontend build failed.
  pause
  exit /b 1
)

if not exist ".env" if exist ".env.example" (
  copy /y ".env.example" ".env" >nul
)

set NODE_ENV=production
set SECOND_BRAIN_HOST=127.0.0.1
set SECOND_BRAIN_PORT=3000
set SECOND_BRAIN_AUTO_RESTART=1

echo Starting Second Brain OS on http://127.0.0.1:3000 ...
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3000"

:RUN_SERVER
node --import tsx server.ts
if "%ERRORLEVEL%"=="42" (
  echo Reloading Second Brain OS server after GitHub update...
  timeout /t 1 /nobreak >nul
  goto RUN_SERVER
)
pause
