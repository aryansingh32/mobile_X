#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
ADMIN_DIR="$ROOT_DIR/admin-panel"
MOBILE_DIR="$ROOT_DIR/modified2/reel-flow"
LOG_DIR="$ROOT_DIR/.dev/logs"

BACKEND_PORT="${BACKEND_PORT:-5000}"
ADMIN_PORT="${ADMIN_PORT:-5173}"
MOBILE_PORT="${MOBILE_PORT:-8081}"
HEALTH_WAIT_SECONDS="${HEALTH_WAIT_SECONDS:-90}"
TAILSCALE_IP="${TAILSCALE_IP:-}"

START_ADMIN=1
OWNED_PIDS=()

say() { printf '[mobile-x] %s\n' "$*"; }
fail() { printf '[mobile-x:error] %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage: ./run-project.sh [--all | --backend-mobile]

Without an option, show an interactive menu (Enter selects all three).

  --all             Start backend, admin panel, and Android Metro.
  --backend-mobile  Start backend and Android Metro only.
  -h, --help        Show this help.

Optional environment overrides: TAILSCALE_IP, BACKEND_PORT, ADMIN_PORT,
MOBILE_PORT, DATABASE_URL, REDIS_URL, HEALTH_WAIT_SECONDS.
USAGE
}

if [[ $# -gt 1 ]]; then
  usage
  exit 2
fi

if [[ $# -eq 1 ]]; then
  case "$1" in
    --all) START_ADMIN=1 ;;
    --backend-mobile) START_ADMIN=0 ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 2 ;;
  esac
else
  printf '\nReelFlow local launcher\n'
  printf '  1) Backend + admin panel + Android app (default)\n'
  printf '  2) Backend + Android app\n\n'
  read -r -p 'Choose [1/2, Enter for 1]: ' choice
  case "${choice:-1}" in
    1) START_ADMIN=1 ;;
    2) START_ADMIN=0 ;;
    *) fail 'Choose 1 or 2.' ;;
  esac
fi

for command_name in node npm curl timeout; do
  command -v "$command_name" >/dev/null 2>&1 || fail "Required command not found: $command_name"
done
[[ -d "$BACKEND_DIR" && -d "$ADMIN_DIR" && -d "$MOBILE_DIR" ]] || fail 'A project directory is missing.'

if [[ -z "$TAILSCALE_IP" ]]; then
  command -v tailscale >/dev/null 2>&1 || fail 'Tailscale CLI is missing. Connect Tailscale or set TAILSCALE_IP.'
  TAILSCALE_IP="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"
fi
[[ "$TAILSCALE_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || fail 'Could not get a Tailscale IPv4. Connect Tailscale, then rerun.'

mkdir -p "$LOG_DIR"

# Read only the two connection values from backend/.env. The file is parsed
# by dotenv rather than sourced as shell code, and its values are never printed.
mapfile -t backend_env < <(node - "$BACKEND_DIR" <<'NODE'
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const dotenv = require(path.join(root, 'node_modules/dotenv'));
const parsed = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
console.log(parsed.DATABASE_URL || '');
console.log(parsed.REDIS_URL || '');
NODE
)

DATABASE_URL="${DATABASE_URL:-${backend_env[0]:-}}"
REDIS_URL="${REDIS_URL:-${backend_env[1]:-}}"
[[ -n "$DATABASE_URL" ]] || fail 'DATABASE_URL is missing from the environment and backend/.env.'
[[ -n "$REDIS_URL" ]] || fail 'REDIS_URL is missing from the environment and backend/.env.'

url_host() { node -e 'process.stdout.write(new URL(process.argv[1]).hostname)' "$1"; }
url_port() { node -e 'const u=new URL(process.argv[1]); process.stdout.write(u.port || (u.protocol === "redis:" ? "6379" : "5432"))' "$1"; }
url_at_local_port() {
  node - "$1" "$2" <<'NODE'
const u = new URL(process.argv[2]);
u.hostname = '127.0.0.1';
u.port = process.argv[3];
process.stdout.write(u.toString());
NODE
}

DB_HOST="$(url_host "$DATABASE_URL")"
DB_PORT="$(url_port "$DATABASE_URL")"
if [[ "$DB_HOST" == 'localhost' ]]; then
  DATABASE_URL="$(url_at_local_port "$DATABASE_URL" "$DB_PORT")"
  DB_HOST='127.0.0.1'
fi

port_open() {
  local host="$1" port="$2"
  timeout 1 bash -c "</dev/tcp/$host/$port" >/dev/null 2>&1
}

wait_for_port() {
  local host="$1" port="$2" label="$3"
  for ((i=0; i<HEALTH_WAIT_SECONDS; i++)); do
    if port_open "$host" "$port"; then
      say "$label reachable at $host:$port"
      return 0
    fi
    sleep 1
  done
  fail "$label did not open $host:$port (see Docker and network status)."
}

wait_for_http() {
  local url="$1" label="$2"
  for ((i=0; i<HEALTH_WAIT_SECONDS; i++)); do
    if curl -fsS --max-time 3 "$url" >/dev/null 2>&1; then
      say "$label responding at $url"
      return 0
    fi
    sleep 1
  done
  fail "$label did not respond at $url. Check $LOG_DIR."
}

if [[ "$DB_HOST" == '127.0.0.1' || "$DB_HOST" == '0.0.0.0' ]]; then
  if ! port_open 127.0.0.1 "$DB_PORT"; then
    command -v docker >/dev/null 2>&1 || fail 'Postgres is down and Docker is unavailable.'
    say 'Starting the Postgres 15 Compose service with its existing project volume.'
    (cd "$BACKEND_DIR" && docker compose up -d postgres)
  fi
  wait_for_port 127.0.0.1 "$DB_PORT" 'Postgres'
fi

REDIS_HOST="$(url_host "$REDIS_URL")"
REDIS_PORT="$(url_port "$REDIS_URL")"
if [[ "$REDIS_HOST" == 'localhost' ]]; then
  REDIS_HOST='127.0.0.1'
  REDIS_URL="$(url_at_local_port "$REDIS_URL" "$REDIS_PORT")"
fi
if [[ "$REDIS_HOST" == '127.0.0.1' || "$REDIS_HOST" == '0.0.0.0' ]]; then
  if ! port_open 127.0.0.1 "$REDIS_PORT" && port_open 127.0.0.1 6379; then
    REDIS_PORT=6379
    REDIS_URL="$(url_at_local_port "$REDIS_URL" "$REDIS_PORT")"
  elif ! port_open 127.0.0.1 "$REDIS_PORT"; then
    command -v docker >/dev/null 2>&1 || fail 'Redis is down and Docker is unavailable.'
    say 'Starting the Compose Redis service.'
    (cd "$BACKEND_DIR" && docker compose up -d redis)
  fi
  wait_for_port 127.0.0.1 "$REDIS_PORT" 'Redis'
fi

BACKEND_URL="http://${TAILSCALE_IP}:${BACKEND_PORT}"
ADMIN_URL="http://${TAILSCALE_IP}:${ADMIN_PORT}"
MOBILE_URL="http://${TAILSCALE_IP}:${MOBILE_PORT}"
CORS_ORIGINS="http://localhost:${ADMIN_PORT},${ADMIN_URL},http://localhost:${BACKEND_PORT},${BACKEND_URL}"

start_background() {
  local name="$1" port="$2" directory="$3"
  shift 3
  local log_file="$LOG_DIR/${name}.log"

  if port_open 127.0.0.1 "$port"; then
    say "$name already has a listener on port $port; reusing it."
    return 0
  fi

  command -v setsid >/dev/null 2>&1 || fail 'Required command not found: setsid'
  say "Starting $name (log: $log_file)"
  (
    cd "$directory"
    setsid env "$@" >"$log_file" 2>&1 < /dev/null &
    echo $!
  ) > "$LOG_DIR/${name}.pid"
  local pid
  pid="$(cat "$LOG_DIR/${name}.pid")"
  OWNED_PIDS+=("$pid")
  wait_for_port 127.0.0.1 "$port" "$name"
}

stop_owned_processes() {
  local pid
  for ((i=${#OWNED_PIDS[@]}-1; i>=0; i--)); do
    pid="${OWNED_PIDS[$i]}"
    kill -TERM -- "-$pid" >/dev/null 2>&1 || kill -TERM "$pid" >/dev/null 2>&1 || true
  done
}
trap stop_owned_processes EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_background backend "$BACKEND_PORT" "$BACKEND_DIR" \
  DATABASE_URL="$DATABASE_URL" \
  REDIS_URL="$REDIS_URL" \
  PORT="$BACKEND_PORT" \
  CORS_ALLOWED_ORIGINS="$CORS_ORIGINS" \
  npm run dev

curl -fsS --max-time 5 "http://127.0.0.1:${BACKEND_PORT}/api/health" >/dev/null \
  || fail 'Backend started but its health endpoint is not ready.'

if [[ "$START_ADMIN" -eq 1 ]]; then
  start_background admin-panel "$ADMIN_PORT" "$ADMIN_DIR" \
    VITE_API_URL="${BACKEND_URL}/api" \
    npm run dev -- --host 0.0.0.0 --port "$ADMIN_PORT"
  wait_for_http "http://127.0.0.1:${ADMIN_PORT}/" 'Admin panel'
fi

if port_open 127.0.0.1 "$MOBILE_PORT"; then
  fail "Port $MOBILE_PORT is already in use. Stop the current Metro process, then rerun so this launcher can advertise the Tailscale IP."
fi

DEV_CLIENT_URL="exp+reel-flow-native://expo-development-client/?url=http%3A%2F%2F${TAILSCALE_IP}%3A${MOBILE_PORT}"
printf '\nAccessible through Tailscale:\n'
printf '  Tailscale IP: %s\n' "$TAILSCALE_IP"
printf '  Backend:      %s/api/health\n' "$BACKEND_URL"
if [[ "$START_ADMIN" -eq 1 ]]; then
  printf '  Admin panel:  %s\n' "$ADMIN_URL"
fi
printf '  Mobile API:   %s\n' "$BACKEND_URL"
printf '  Android link: %s\n\n' "$DEV_CLIENT_URL"
printf 'Expo will print the Android development-build QR below. Keep this terminal open.\n'
printf 'The Android phone must have Tailscale connected and the ReelFlow development build installed.\n\n'

cd "$MOBILE_DIR"
EXPO_PUBLIC_API_URL="$BACKEND_URL" \
REACT_NATIVE_PACKAGER_HOSTNAME="$TAILSCALE_IP" \
npm start -- --host lan --port "$MOBILE_PORT"
