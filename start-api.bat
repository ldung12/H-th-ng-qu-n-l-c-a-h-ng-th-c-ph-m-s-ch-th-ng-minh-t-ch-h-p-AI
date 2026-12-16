@echo off
title GreenMart Backend API (Port 8000)
chcp 65001 >nul
cd /d "%~dp0api"
if exist .venv\Scripts\activate.bat (
    call .venv\Scripts\activate.bat
)
echo Dang khoi chay FastAPI tai http://127.0.0.1:8000 ...
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
pause
