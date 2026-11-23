@echo off
setlocal
title Fog Harbor SQL*Plus
cd /d "%~dp0"
docker exec -it interactive-film-games-oracle bash -lc "sqlplus fmv_editor/CONFIGURE_ORACLE_PASSWORD@localhost:1521/FREEPDB1"
if errorlevel 1 (
  echo.
  echo Could not open SQL*Plus. Is the database running?
  pause
)
