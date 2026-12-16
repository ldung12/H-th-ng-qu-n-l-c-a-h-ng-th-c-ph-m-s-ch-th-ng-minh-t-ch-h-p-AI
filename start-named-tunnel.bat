@echo off
title GreenMart Fixed Domain Tunnel (store.xanhsach.com)
chcp 65001 >nul
echo ========================================================
echo   KHOI CHAY TEN MIEN CO DINH: https://store.xanhsach.com
echo ========================================================
echo.
cloudflared tunnel --no-autoupdate run smart-food-store
pause
