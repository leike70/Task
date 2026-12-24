@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ==================================================
echo   Task - 电脑版 DSH 桥接助手
echo ==================================================
echo   [1] 启动电脑 DSH 桥接 (直连免代理模式)
echo   [2] 查看手机配对码 (JSON)
echo   [3] 注册 Windows 开机静默自启 (托盘常驻)
echo   [4] 启动/配置岱宗盒子校园接口 (dzhz :server)
echo   [0] 退出
echo ==================================================
choice /c 12340 /n /m "请直接按键盘 [1 / 2 / 3 / 4 / 0]: "

if errorlevel 5 exit /b 0

if errorlevel 4 (
    echo.
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0apps\pc-bridge\scripts\setup-dzhz.ps1"
    echo.
    pause
    exit /b 0
)

if errorlevel 3 (
    echo.
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0apps\pc-bridge\scripts\install-startup.ps1"
    echo.
    pause
    exit /b 0
)

if errorlevel 2 (
    cd /d "%~dp0apps\pc-bridge"
    echo.
    node src/index.ts pair
    echo.
    pause
    exit /b 0
)

if errorlevel 1 (
    set "HTTP_PROXY="
    set "HTTPS_PROXY="
    set "ALL_PROXY="
    set "http_proxy="
    set "https_proxy="
    set "all_proxy="
    set "NO_PROXY=*"
    set "no_proxy=*"
    cd /d "%~dp0apps\pc-bridge"
    start "Task-DSH-Bridge" cmd /k "chcp 65001 >nul & node src/index.ts start"
    echo.
    echo [完成] 已在直连免代理模式下启动 DSH 桥接，请留意右下角托盘绿点。
    pause
    exit /b 0
)
