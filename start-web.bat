@echo off
title GreenMart Frontend Web (Port 3000)
chcp 65001 >nul
cd /d "%~dp0web"
echo Dang khoi chay Next.js tai http://localhost:3000 ...
npm run dev
pause
