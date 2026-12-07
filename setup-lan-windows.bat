@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo [Good ETC] 이 파일은 마우스 우클릭 ^> '관리자 권한으로 실행'으로 실행해 주세요.
  pause
  exit /b 1
)

set "HUB_PORT=7000"
set "WEB_PORT=8085"
set "UDP_PORT=47000"
set "RULE_BASE=GoodETC_LAN"

for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "$bad='vEthernet','WSL','Hyper-V','Docker','VMware','VirtualBox','Loopback','Bluetooth','Tailscale','ZeroTier'; $ips=@(Get-NetIPAddress -AddressFamily IPv4).Where({$a=$_.InterfaceAlias; $ip=$_.IPAddress; $ip -notlike '127.*' -and $ip -notlike '0.*' -and -not ($bad.Where({$a -like ('*'+$_+'*')}).Count)}); $p=$ips.Where({$_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' -or $_.IPAddress -like '172.1[6-9].*' -or $_.IPAddress -like '172.2[0-9].*' -or $_.IPAddress -like '172.3[0-1].*'})[0]; if(-not $p){$p=$ips[0]}; if($p){$p.IPAddress}"`) do set "LAN_IP=%%I"

echo [Good ETC] 방화벽 규칙 적용 중 (TCP %HUB_PORT%, TCP %WEB_PORT%, UDP %UDP_PORT%)...
netsh advfirewall firewall delete rule name="%RULE_BASE%" >nul 2>&1
netsh advfirewall firewall delete rule name="%RULE_BASE%_TCP" >nul 2>&1
netsh advfirewall firewall delete rule name="%RULE_BASE%_WEB" >nul 2>&1
netsh advfirewall firewall delete rule name="%RULE_BASE%_UDP" >nul 2>&1
netsh advfirewall firewall add rule name="%RULE_BASE%_TCP" dir=in action=allow protocol=TCP localport=%HUB_PORT%
netsh advfirewall firewall add rule name="%RULE_BASE%_WEB" dir=in action=allow protocol=TCP localport=%WEB_PORT%
netsh advfirewall firewall add rule name="%RULE_BASE%_UDP" dir=in action=allow protocol=UDP localport=%UDP_PORT%

if defined LAN_IP (
  echo [Good ETC] 이 PC의 물리 이더넷 IP 감지: %LAN_IP%
  netsh interface portproxy delete v4tov4 listenaddress=%LAN_IP% listenport=%WEB_PORT% >nul 2>&1
  netsh interface portproxy add v4tov4 listenaddress=%LAN_IP% listenport=%WEB_PORT% connectaddress=127.0.0.1 connectport=%WEB_PORT%
  echo [Good ETC] 포트포워딩 등록 완료: %LAN_IP%:%WEB_PORT% -^> 127.0.0.1:%WEB_PORT%
) else (
  echo [주의] 물리 이더넷 IP를 찾지 못해 %WEB_PORT% 포트포워딩을 건너뛰었습니다.
)

where wsl >nul 2>&1
if %errorlevel% equ 0 (
  echo [Good ETC] WSL Docker 컨테이너 기동 확인 중...
  set "WIN_DIR=%~dp0"
  if defined LAN_IP (
    wsl -e bash -lc "cd \"$(wslpath -a '!WIN_DIR!')\" && LAN_ADVERTISE_IP=%LAN_IP% docker compose up -d game-server web-server"
  ) else (
    wsl -e bash -lc "cd \"$(wslpath -a '!WIN_DIR!')\" && docker compose up -d game-server web-server"
  )
)

echo.
echo ============================================================
echo [Good ETC] 설정 완료!
echo  - 내 PC 접속 : http://localhost:%WEB_PORT%/index.html
if defined LAN_IP (
  echo  - 같은망 접속: http://%LAN_IP%:%WEB_PORT%/index.html
  echo  - 허브 직접  : http://%LAN_IP%:%HUB_PORT%/
)
echo ============================================================
pause
