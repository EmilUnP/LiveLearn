@echo off
rem LiveLearn: runs the app on this laptop so phones on the same Wi-Fi can join.
rem Double-click to start. Keep the window open during the lesson; close it to stop.
setlocal
title LiveLearn
cd /d "%~dp0"
set "PORT=4173"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed on this laptop.
  echo  Download the LTS version from https://nodejs.org, install it,
  echo  then double-click this file again.
  echo.
  pause
  exit /b 1
)

rem Already running in another window: just open the room.
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo LiveLearn is already running. Opening your room...
  start "" "http://localhost:%PORT%/host"
  exit /b 0
)

if not exist "node_modules\" (
  echo Installing what LiveLearn needs. This happens once and takes a minute...
  call npm install
  if errorlevel 1 goto :failed
)

rem This laptop's Wi-Fi address, and whether Windows treats that network as Public.
set "LAN_IP="
set "NET_KIND="
for /f "usebackq tokens=1,2 delims=;" %%a in (`powershell -NoProfile -Command "$c = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1; if ($c) { '{0};{1}' -f $c.IPv4Address[0].IPAddress, $c.NetProfile.NetworkCategory }"`) do (
  set "LAN_IP=%%a"
  set "NET_KIND=%%b"
)

rem The QR code and invite links point phones at this address.
set "VITE_JOIN_ORIGIN="
if defined LAN_IP set "VITE_JOIN_ORIGIN=http://%LAN_IP%:%PORT%"

echo Preparing LiveLearn...
call npm run build
if errorlevel 1 goto :failed

cls
echo.
echo  ===================================================================
echo   LiveLearn is running.
echo.
echo   You, the host:  http://localhost:%PORT%/host
echo                   (opening in your browser now)
if defined LAN_IP (
  echo   Phones join at: http://%LAN_IP%:%PORT%
  echo                   The QR code in your room points here.
) else (
  echo   No Wi-Fi address found, so only this laptop can use LiveLearn.
  echo   Connect to Wi-Fi, then close this window and start it again.
)
echo.
echo   Phones must be on the same Wi-Fi as this laptop. The internet
echo   must work too: it is used to connect phones to this laptop.
echo.
echo   Keep this window open during the lesson. Close it to stop.
echo  ===================================================================
if /i "%NET_KIND%"=="Public" (
  echo.
  echo   Note: Windows treats this Wi-Fi as a Public network, which can
  echo   stop phones from opening the link. If they cannot, open Settings,
  echo   Network and internet, Wi-Fi, click this network, and set
  echo   Network profile type to Private. If Windows asks whether Node.js
  echo   may use the network, choose Allow.
)
echo.

call npx vite preview --host --port %PORT% --strictPort --open /host
exit /b 0

:failed
echo.
echo  Something went wrong. The messages above say what.
echo.
pause
exit /b 1
