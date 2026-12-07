@echo off
cd /d "%~dp0"
echo Membuka Konsol Web Bot SIMRS di http://127.0.0.1:3939 ...
call npm run ui
if errorlevel 1 (
  echo.
  pause
)
