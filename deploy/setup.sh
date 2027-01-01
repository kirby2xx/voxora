#!/usr/bin/env bash
# Asks a few questions and writes deploy/.env with fresh random secrets.
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "Docker isn't installed. See https://docs.docker.com/engine/install/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is needed."; exit 1; }
if [ -f .env ]; then echo ".env already exists, so nothing was changed. Edit it by hand, or delete it to start over (this also makes existing two-factor secrets unreadable)."; exit 1; fi
secret() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
read -rp "Name for your server [Voxora]: " name; name="${name:-Voxora}"; name="${name//[\"\$\`\\]/}"
echo; echo "With a domain you get HTTPS automatically. Without one, use this on a home network or private VPN only."
read -rp "Domain (for example chat.example.com), or leave empty: " domain
if [ -n "$domain" ]; then
  profile=domain; url="wss://$domain"; bind=127.0.0.1; ext=true; args=""; proxy=1; address="$domain"
else
  guess="$(hostname -I 2>/dev/null | awk '{print $1}')"; read -rp "IP address your friends will connect to [$guess]: " ip; ip="${ip:-$guess}"; [ -n "$ip" ] || { echo "An address is needed."; exit 1; }
  profile=""; url="ws://$ip:7880"; bind=0.0.0.0; ext=false; args="--node-ip $ip"; proxy=0; address="http://$ip:4000"
fi
read -rp "Registration code people need to sign up (leave empty to let anyone): " code
umask 077
cat > .env <<EOF
COMPOSE_PROFILES=$profile
INSTANCE_NAME="$name"
DOMAIN=$domain
SERVER_BIND=$bind
TRUST_PROXY=$proxy
REGISTRATION=$([ -n "$code" ] && echo code || echo open)
REGISTRATION_CODE=$code
LIVEKIT_PUBLIC_URL=$url
LIVEKIT_USE_EXTERNAL_IP=$ext
LIVEKIT_ARGS=$args
POSTGRES_PASSWORD=$(secret)
APP_SECRET=$(secret)
LIVEKIT_API_SECRET=$(secret)
EOF
echo; echo "Done. Start it with:  docker compose up -d --build"; echo "Then connect Voxora to:  $address"; echo "The first account you create becomes the host's admin account."
