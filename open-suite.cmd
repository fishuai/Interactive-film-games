@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install it from https://nodejs.org/
  pause
  exit /b 1
)
echo Opening the FMV suite...
echo If the browser does not open, visit:
echo http://127.0.0.1:5173/dist/fmv-suite/
echo.
node tools\serve.mjs --open --open-path /dist/fmv-suite/
if errorlevel 1 pause
