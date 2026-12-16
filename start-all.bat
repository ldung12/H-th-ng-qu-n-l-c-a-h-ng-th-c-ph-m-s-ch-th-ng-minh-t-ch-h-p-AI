@echo off
title Khoi chay GreenMart Smart Food Store
chcp 65001 >nul
echo ========================================================
echo   KHOI CHAY HE THONG GREENMART SMART FOOD STORE
echo ========================================================
echo.

echo [1/2] Dang khoi dong Backend API (FastAPI)...
start "GreenMart Backend API (Port 8000)" cmd /k "cd /d %~dp0api && if exist .venv\Scripts\activate.bat (call .venv\Scripts\activate.bat) && python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000"

timeout /t 3 /nobreak >nul

echo [2/2] Dang khoi dong Frontend Web (Next.js)...
start "GreenMart Frontend (Port 3000)" cmd /k "cd /d %~dp0web && npm run dev"

echo.
echo ========================================================
echo   HE THONG DANG KHOI CHAY THANH CONG!
echo   - Backend API : http://127.0.0.1:8000
echo   - Gian hang   : http://localhost:3000
echo   - Quan tri    : http://localhost:3000/admin (admin / admin123)
echo ========================================================
timeout /t 4 /nobreak >nul
start http://localhost:3000
