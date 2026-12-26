@echo off
title Ghost Core - EXE bauen
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte installiere es von https://nodejs.org
  pause
  exit /b 1
)
call npm install
call npm run build
echo.
echo Fertig! Die EXE liegt im Ordner "dist".
pause
