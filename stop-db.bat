@echo off
setlocal
title Fog Harbor DB Stop
docker stop interactive-film-games-oracle
if errorlevel 1 (
  echo.
  echo Could not stop the database container.
  pause
) else (
  echo Oracle container stopped. Data volume is kept.
)
