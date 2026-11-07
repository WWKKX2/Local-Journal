@echo off
rem ============================================================
rem  Windows launcher - double-click this file to run the app.
rem  All user-facing output comes from scripts\run.mjs, so this
rem  file stays pure ASCII on purpose (avoids codepage issues on
rem  machines whose path or console encoding is not UTF-8).
rem ============================================================
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [X] Node.js not found on PATH.
  echo       This project needs Node.js 20 or newer.
  echo       Download: https://nodejs.org
  echo.
  pause
  exit /b 1
)

node "scripts\run.mjs" %*

rem  Keep the window open on failure so the error stays readable
if errorlevel 1 pause
