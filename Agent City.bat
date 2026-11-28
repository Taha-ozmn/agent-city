@echo off
REM Agent City - double-click to start (Windows). Keep this window open while you use it.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required: https://nodejs.org  ^(LTS^). Install it, then double-click again.
  pause
  exit /b 1
)
if not exist node_modules\three call npm install --no-audit --no-fund
node bin\agent-city.js %*
pause
