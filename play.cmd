@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js not found. Install Node.js 18+ first:
  echo   https://nodejs.org/
  echo.
  pause
  exit /b 1
)
echo.
echo   Starting Interactive-film-games...
echo   The browser will open automatically.
echo.
if "%FMV_NO_OPEN%"=="1" (
  node tools\serve.mjs %*
) else (
  node tools\serve.mjs --open %*
)
echo.
pause
