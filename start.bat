@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ============================================
echo   Mixtape Studio - Local Launcher (Windows)
echo ============================================
echo.

set "MISSING="
where python >nul 2>&1 || set "MISSING=!MISSING! python"
where node >nul 2>&1 || set "MISSING=!MISSING! node"
where npm >nul 2>&1 || set "MISSING=!MISSING! npm"
where ffmpeg >nul 2>&1 || set "MISSING=!MISSING! ffmpeg"
where ffprobe >nul 2>&1 || set "MISSING=!MISSING! ffprobe"
where deno >nul 2>&1 || set "MISSING=!MISSING! deno"

if not "%MISSING%"=="" (
  echo Missing required tools:%MISSING%
  echo.
  echo Install them in PowerShell / Command Prompt via winget:
  echo   winget install Python.Python.3.12 OpenJS.NodeJS.LTS Gyan.FFmpeg DenoLand.Deno
  echo.
  echo After installing, close and reopen this terminal, then run start.bat again.
  pause
  exit /b 1
)

if not exist "backend\.venv\Scripts\python.exe" (
  echo First-time setup: creating Python virtual environment...
  python -m venv backend\.venv
  if errorlevel 1 (
    echo Failed to create Python virtual environment.
    pause
    exit /b 1
  )
  backend\.venv\Scripts\python.exe -m pip install --upgrade pip
  backend\.venv\Scripts\pip.exe install -r backend\requirements.txt
  if errorlevel 1 (
    echo Failed to install Python dependencies.
    pause
    exit /b 1
  )
)

if not exist "frontend\node_modules" (
  echo First-time setup: installing frontend dependencies...
  pushd frontend
  call npm install
  if errorlevel 1 (
    popd
    echo Failed to install frontend dependencies.
    pause
    exit /b 1
  )
  popd
)

echo.
echo Starting Mixtape Studio on 127.0.0.1...
echo   Backend:  http://127.0.0.1:8000
echo   Frontend: http://127.0.0.1:5173
echo.

start "Mixtape Studio Backend" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --reload"
start "Mixtape Studio Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"

timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:5173"

echo Mixtape Studio is running! Close the Backend and Frontend windows to stop.
pause
