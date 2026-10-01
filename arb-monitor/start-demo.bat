@echo off
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs

echo [1/3] Freeing ports 3000 and 4200...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /PID %%p >nul 2>&1
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":4200" ^| findstr "LISTENING"') do taskkill /F /PID %%p >nul 2>&1

echo [2/3] Starting backend on :3000 ...
start "ArbMonitor Backend" /min cmd /c "node dist\apps\arb-monitor\main.js > logs\backend.log 2>&1"

echo [3/3] Starting dashboard on :4200 ...
start "ArbMonitor Dashboard" /min cmd /c "npx nx start apps --port=4200 > logs\frontend.log 2>&1"

timeout /t 8 /nobreak >nul
echo.
echo   Dashboard : http://localhost:4200/
echo   Health    : http://localhost:3000/api/health
echo   Logs      : logs\backend.log  logs\frontend.log
echo.
start http://localhost:4200/
pause
