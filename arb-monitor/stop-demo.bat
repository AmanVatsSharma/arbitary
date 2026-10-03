@echo off
echo Stopping ArbMonitor...
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /PID %%p
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":4200" ^| findstr "LISTENING"') do taskkill /F /PID %%p
echo Done.
pause
