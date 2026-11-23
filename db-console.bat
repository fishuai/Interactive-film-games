@echo off
setlocal
title Interactive-film-games SQL*Plus
cd /d "%~dp0"
docker exec -it interactive-film-games-oracle bash -lc "sqlplus fmv_editor@localhost:1521/FREEPDB1"
if errorlevel 1 (
  echo.
  echo Could not open SQL*Plus. Is the database running?
  pause
)
