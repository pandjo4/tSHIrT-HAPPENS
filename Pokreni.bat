@echo off
title Draw Ratio
cd /d "%~dp0"
if not exist "node_modules\ws" (
  echo Instaliram potrebne pakete...
  call npm install
  if errorlevel 1 (
    echo Instalacija nije uspjela.
    pause
    exit /b 1
  )
)
echo Pokrecem Draw Ratio...
call npm start
pause
