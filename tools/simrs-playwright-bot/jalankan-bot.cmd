@echo off
if exist "%~dp0package.json" (
  cd /d "%~dp0"
) else (
  cd /d "D:\website\idik-app\tools\simrs-playwright-bot"
)
echo Menjalankan bot SIMRS: IDIK + agen Suruh bot (SIMRS dibuka saat Ajar elemen)...
call npm run lihat-rekam-medis
echo.
pause
