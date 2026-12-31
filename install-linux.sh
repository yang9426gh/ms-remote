#!/bin/bash
# MS Remote Linux 설치 (systemd --user 서비스 등록)
# 사용: ./install-linux.sh   (일반 사용자 권한, sudo 불필요 — systemd --user 사용)
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"

command -v node > /dev/null || { echo "[오류] Node.js가 필요합니다 (apt install nodejs 또는 https://nodejs.org)"; exit 1; }
command -v systemctl > /dev/null || { echo "[오류] systemd(user) 환경이 아닙니다"; exit 1; }

DEST="$HOME/ms-remote"
mkdir -p "$DEST/public"
cp server.js "$DEST/"
cp public/index.html "$DEST/public/"
[ -f config.json ] && cp config.json "$DEST/"
[ -f vcaSpill.json ] && cp vcaSpill.json "$DEST/"
echo "[OK] 파일 설치: $DEST"

mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/ms-remote.service << EOF
[Unit]
Description=MS Remote web bridge (Mixing Station web remote)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$DEST
ExecStart=$(which node) $DEST/server.js
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now ms-remote.service
sleep 2
systemctl --user is-active ms-remote.service && echo "[OK] ms-remote.service 기동 완료 (부팅 자동 시작)"

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo ""
echo "설치 완료! 접속: http://${IP:-localhost}:8800/mix/1"
echo "사전 요건: Mixing Station Desktop 실행 중 + REST(8080) / OSC(3000) 활성화"
