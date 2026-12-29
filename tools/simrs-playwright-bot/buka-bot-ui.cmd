@echo off
if exist "%~dp0package.json" (
  cd /d "%~dp0"
) else (
  cd /d "D:\website\idik-app\tools\simrs-playwright-bot"
)
echo Membuka Konsol Web Bot SIMRS di http://127.0.0.1:3939 ...
call npm run ui
if errorlevel 1 (
  echo.
  pause
)
