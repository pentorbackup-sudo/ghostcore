@echo off
title Ghost Core
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js wurde nicht gefunden. Bitte installiere es von https://nodejs.org und starte Start.bat erneut.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installiere Ghost Core beim ersten Start...
  call npm install
)
call npm start
