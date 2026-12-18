@echo off
chcp 65001 >nul
title 智会简 Agent - 会议纪要助手
cd /d "%~dp0"

echo.
echo   ================================================
echo      智会简 Agent  ·  会议纪要助手
echo   ================================================
echo.
echo   正在启动，首次约需 1-2 分钟，请耐心等待...
echo   启动后浏览器会自动打开，直接在网页里用即可。
echo.
echo   ^(关闭本窗口 = 停止服务^)
echo.

node "scripts/start.mjs"

pause
