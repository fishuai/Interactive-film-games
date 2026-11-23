@echo off
setlocal
title Interactive-film-games Editor

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :no_node

echo.
echo   ============================================
echo     Interactive-film-games Editor
echo   ============================================
echo.
echo   Editor:
echo   http://127.0.0.1:5173/editor-prototype/
echo.
echo   Local Demo:
echo   http://127.0.0.1:5173/
echo.
echo   Close this window to stop the server.
echo.

echo   Starting local Oracle...
node tools\db-start.mjs
if errorlevel 1 (
  echo.
  echo   WARNING: Oracle is not available.
  echo   The editor will start in local-only mode.
  echo.
)

node tools\serve.mjs --port 5173 --strict-port --open --open-path /editor-prototype/

if errorlevel 1 goto :failed
exit /b 0

:no_node
echo.
echo   Node.js 18+ was not found.
echo   Install it from https://nodejs.org/
echo.
pause
exit /b 1

:failed
echo.
echo   Failed to start.
echo   If port 5173 is occupied, close the program using it and try again.
echo.
pause
exit /b 1
