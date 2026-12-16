@echo off
title GreenMart Cloudflare Tunnel
chcp 65001 >nul
echo ========================================================
echo   KHOI CHAY CLOUDFLARE QUICK TUNNEL (PORT 3000)
echo ========================================================
echo.
echo Dang mo tunnel toi http://localhost:3000 ...
echo Hay copy URL https://....trycloudflare.com ben duoi de gui cho moi nguoi
echo va cap nhat Webhook SePay: https://^<domain^>/payments/sepay/webhook
echo.
cloudflared tunnel --no-autoupdate --config NUL --url http://127.0.0.1:3000
pause
