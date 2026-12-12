@echo off
chcp 65001 >nul
title Oculide - Khoi Dong He Thong Bao Cao ^& Demo
color 0A

echo ==============================================================================
echo       OCULIDE - HE THONG KHAO THI ^& GIAM SAT THI TRUC TUYEN BANG AI
echo ==============================================================================
echo.

cd /d "%~dp0"
setlocal enabledelayedexpansion

:: 1. Kiem tra Docker Desktop
echo [*] 1/3. Dang kiem tra Docker Desktop...
docker info >nul 2>&1
if errorlevel 1 (
    echo [CANH BAO] Docker Desktop chua duoc bat hoac chua san sang!
    echo Vui long mo ung dung Docker Desktop tren Windows va doi bieu tuong ca voi chuyen xanh, sau do chay lai file nay.
    echo.
    pause
    exit /b 1
)
echo [OK] Docker Desktop dang hoat dong tot.

:: 2. Nap bien moi truong tu backend\.env (dong bo MSSQL_SA_PASSWORD, JWT, CORS) & khoi dong Container Production
echo.
set "BUILD_FLAG="
if /i "%~1"=="--build" (
    set "BUILD_FLAG=--build"
    echo [*] 2/3. Dang dong bo cau hinh ^& BUILD lai Docker ^(che do --build^)...
) else (
    echo [*] 2/3. Dang dong bo cau hinh ^& khoi dong nhanh Docker ^(dung: start_demo.bat --build neu can build lai code^)...
)
set "DOCKER_BUILDKIT=1"
set "COMPOSE_DOCKER_CLI_BUILD=1"

if exist "backend\.env" (
    for /f "usebackq tokens=1,* delims==" %%A in ("backend\.env") do (
        set "_k=%%A"
        set "_v=%%B"
        if not "!_k!"=="" if not "!_k:~0,1!"=="#" (
            set "_v=!_v:"=!"
            if /i "!_k!"=="DATABASE_PASSWORD" set "MSSQL_SA_PASSWORD=!_v!"
            if /i "!_k!"=="JWT_SECRET_KEY" set "JWT_SECRET_KEY=!_v!"
        )
    )
)

set "COMPOSE_CMD=docker compose"
docker compose version >nul 2>&1
if errorlevel 1 set "COMPOSE_CMD=docker-compose"

%COMPOSE_CMD% up -d %BUILD_FLAG% --remove-orphans
if errorlevel 1 (
    echo [LOI] Khong the khoi dong Docker Compose. Vui long kiem tra log.
    pause
    exit /b 1
)
if defined BUILD_FLAG (
    echo [OK] Toan bo 6/6 container Docker da duoc build va khoi dong o che do Production.
) else (
    echo [OK] Toan bo 6/6 container Docker da duoc khoi dong nhanh o che do Production.
)

:: 3. Kiem tra va chay Cloudflare Tunnel
echo.
echo [*] 3/3. Dang kiem tra Cloudflare Tunnel...
set "TUNNEL_FOUND=0"
set "CF_BIN="
if exist "%~dp0..\cloudflared.exe" (
    set "CF_BIN=%~dp0..\cloudflared.exe"
) else if exist "D:\Oculide\cloudflared.exe" (
    set "CF_BIN=D:\Oculide\cloudflared.exe"
) else (
    where cloudflared >nul 2>&1
    if not errorlevel 1 set "CF_BIN=cloudflared"
)

tasklist /fi "imagename eq cloudflared.exe" | findstr /i "cloudflared.exe" >nul
if not errorlevel 1 (
    echo [OK] Cloudflare Tunnel da dang chay san.
    set "TUNNEL_FOUND=1"
) else if not "%CF_BIN%"=="" (
    if exist "%USERPROFILE%\.cloudflared\config.yml" (
        echo [*] Dang khoi chay Cloudflare Tunnel theo cau hinh may local ^(.cloudflared\config.yml^)...
        start /min "Cloudflare Tunnel (oculide.id.vn)" "%CF_BIN%" tunnel --edge-ip-version 4 run
    ) else (
        echo [*] Dang khoi chay Cloudflare Tunnel bang token du phong...
        start /min "Cloudflare Tunnel (oculide.id.vn)" "%CF_BIN%" tunnel --edge-ip-version 4 run --token eyJhIjoiMWRjM2U4ZDI5Mjg1MzlmZDEzZmFkMTgzZTNkZDJjMGQiLCJ0IjoiMmNkZjc5OTctZGQ4OS00NjliLTliNmUtZjVhNWIyN2IyZGM2IiwicyI6Ik9UUTFaVGhoWVdNdE16ZzRZeTAwWVRBekxUbGtNalV0WkdRMllXRmtObUpoTkRRMSJ9
    )
    set "CF_READY=0"
    echo [*] Dang cho Cloudflare Tunnel ket noi san sang...
    for /l %%i in (1,1,20) do (
        if "!CF_READY!"=="0" (
            curl -fsS --max-time 2 http://127.0.0.1:20241/ready >nul 2>&1
            if not errorlevel 1 (
                set "CF_READY=1"
            ) else (
                timeout /t 1 /nobreak >nul
            )
        )
    )
    if "!CF_READY!"=="1" (
        echo [OK] Cloudflare Tunnel da ket noi san sang.
    ) else (
        echo [CANH BAO] Cloudflare Tunnel van dang khoi tao ^(qua 20s^), se tiep tuc mo trinh duyet...
    )
    set "TUNNEL_FOUND=1"
) else (
    echo [THONG BAO] Khong tim thay cloudflared.exe tren may nay. He thong van hoat dong tot tren Localhost.
)

:: 4. Thong tin tai khoan demo
echo.
echo ==============================================================================
echo                     HE THONG DA SAN SANG DE BAO CAO!
echo ==============================================================================
echo  - Ten mien chinh thuc (HTTPS):  https://oculide.id.vn
echo  - API ^& Swagger Docs:            https://api.oculide.id.vn/docs
echo  - Du phong noi bo (Offline):     http://localhost:3000
echo.
echo  --- TAI KHOAN DANG NHAP DEMO (Mat khau tat ca deu la: admin123) ---
echo   [1] Quan tri vien (Admin):       username: admin       (MK: admin123)
echo   [2] Giang vien (Instructor):     username: instructor  (MK: admin123)
echo   [3] Sinh vien (Student):         username: student     (MK: admin123)
echo   [4] Sinh vien 2 (Student 2):     username: levanan13   (MK: admin123)
echo ==============================================================================
echo.
if "%TUNNEL_FOUND%"=="1" (
    echo Dang tu dong mo trinh duyet den https://oculide.id.vn ...
    start https://oculide.id.vn
) else (
    echo Dang tu dong mo trinh duyet den http://localhost:3000 ...
    start http://localhost:3000
)
echo.
echo Nhan phim bat ky de dong cua so nay (He thong van tiep tuc chay trong Docker ngam).
pause >nul
