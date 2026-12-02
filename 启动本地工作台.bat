@echo off
title DoAI Local Workbench (127.0.0.1:8866)

netstat -ano | findstr ":8080 " | findstr "LISTENING" >nul
if not errorlevel 1 goto AUDIO_RUNNING
if not exist "%~dp0audio-cpp\bin\audiocpp_server.exe" goto START_WEB

echo [1/2] Starting local audio.cpp TTS server on http://127.0.0.1:8080 ...
start "audio.cpp TTS Server" /min /D "%~dp0audio-cpp" "%~dp0audio-cpp\bin\audiocpp_server.exe" --config server.json
goto START_WEB

:AUDIO_RUNNING
echo [1/2] Local audio.cpp TTS server is already running on port 8080.

:START_WEB
cd /d "%~dp0backend"
echo [2/2] Starting DoAI Workbench on http://127.0.0.1:8866 ...
echo Press Ctrl+C to stop.
start "" "http://127.0.0.1:8866"
".venv\Scripts\uvicorn.exe" app.main:app --host 127.0.0.1 --port 8866 --workers 1
pause
