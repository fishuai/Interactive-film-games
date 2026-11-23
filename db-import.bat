@echo off
setlocal
title Interactive-film-games DB Import
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto :no_node

echo.
echo Drag a project.json or .fmvproj.zip here, then press Enter.
set /p PROJECT=Path: 

if "%PROJECT%"=="" goto :cancelled
node tools\db-import.mjs "%PROJECT%"
if errorlevel 1 goto :failed
echo.
echo Import complete.
pause
exit /b 0

:no_node
echo Node.js 18+ was not found.
pause
exit /b 1

:cancelled
echo Cancelled.
pause
exit /b 0

:failed
echo.
echo Import failed.
pause
exit /b 1
