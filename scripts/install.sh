#!/usr/bin/env bash
# Agento Interactive Open-Source Installer (T700 OPS-02..08, OPS-29)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/prefnex/agento/main/scripts/install.sh | sudo bash
#
# Non-interactive flags:
#   --mode docker|manual       Install method (default: interactive prompt)
#   --domain <hostname>        Enable HTTPS domain mode (Caddy + Webhook)
#   --ip-port <port>           Enable domainless HTTP IP:PORT mode (Polling)
#   --version <tag>            Release tag (default: latest release or v0.1.0-beta.2)
#   --coolify-coexist          Coexist on the existing `coolify` Docker network
#   --no-external-check        Skip external public TCP reachability probe
#   --yes                      Accept default confirmations (firewall, packages)

set -euo pipefail

REPO="prefnex/agento"
DEFAULT_VERSION="v0.1.0-beta.2"
INSTALL_ROOT="/opt/agento"
SHARED_DIR="${INSTALL_ROOT}/shared"
RELEASES_DIR="${INSTALL_ROOT}/releases"
CURRENT_LINK="${INSTALL_ROOT}/current"
CONF_FILE="${SHARED_DIR}/install.conf"
ENV_FILE="${SHARED_DIR}/.env"
CLI_DEST="/usr/local/bin/agento"

# Defaults / flags
MODE=""
DOMAIN=""
IP_PORT=""
VERSION=""
COOLIFY_COEXIST=false
SKIP_EXTERNAL_CHECK=false
ASSUME_YES=false

# Runtime detection
OS_ID="unknown"
OS_PRETTY="Linux"
ARCH="amd64"
RAM_MB=0
DISK_GB=0
PUBLIC_IP=""
COOLIFY_DETECTED=false
COOLIFY_PROXY_RUNNING=false

# ------------------------------------------------------------------------------
# Colors & Rotating Interactive Banner
# ------------------------------------------------------------------------------
USE_COLOR=true
if [[ -n "${NO_COLOR:-}" || ! -t 1 ]]; then
  USE_COLOR=false
fi

C_RESET=""
C_BOLD=""
C_DIM=""
C_PRIMARY=""
C_ACCENT=""
C_OK=""
C_WARN=""
C_ERR=""

init_palette() {
  if [[ "$USE_COLOR" != true ]]; then
    return
  fi
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_OK=$'\033[38;5;78m'
  C_WARN=$'\033[38;5;214m'
  C_ERR=$'\033[38;5;203m'

  # Rotate vibrant ANSI-256 gradient palettes on every run
  local palettes=(
    "39:45:51:87:123"     # Ocean Cyan
    "205:211:217:177:141" # Neon Aurora
    "208:214:220:184:148" # Solar Amber
    "111:117:147:183:219" # Violet Dusk
    "42:48:84:120:156"    # Emerald Pulse
  )
  local pick=$(( (RANDOM + $$) % ${#palettes[@]} ))
  IFS=':' read -r -a PAL <<< "${palettes[$pick]}"
  C_PRIMARY=$'\033[38;5;'"${PAL[0]}"'m'
  C_ACCENT=$'\033[38;5;'"${PAL[2]}"'m'
}

print_banner() {
  init_palette
  local shape=$(( (RANDOM + $(date +%s)) % 3 ))
  local art=(
    "    _                    _        "
    "   / \\   __ _  ___ _ __ | |_ ___  "
    "  / _ \\ / _\` |/ _ \\ '_ \\| __/ _ \\ "
    " / ___ \\ (_| |  __/ | | | || (_) |"
    "/_/   \\_\\__, |\\___|_| |_|\\__\\___/ "
    "        |___/                     "
  )

  local top_border="╔══════════════════════════════════════════╗"
  local bot_border="╚══════════════════════════════════════════╝"
  local side="║"
  if [[ "$shape" -eq 1 ]]; then
    top_border="╭──────────────────────────────────────────╮"
    bot_border="╰──────────────────────────────────────────╯"
    side="│"
  elif [[ "$shape" -eq 2 ]]; then
    top_border="┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓"
    bot_border="┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛"
    side="┃"
  fi

  echo ""
  if [[ "$USE_COLOR" == true ]]; then
    printf '%b%s%b\n' "${C_PRIMARY}${C_BOLD}" "$top_border" "$C_RESET"
    local i=0
    for line in "${art[@]}"; do
      local color_code="${PAL[$(( i % ${#PAL[@]} ))]}"
      printf '%b%s%b  \033[38;5;%sm%b%s%b  %b%s%b\n' \
        "$C_PRIMARY" "$side" "$C_RESET" \
        "$color_code" "$C_BOLD" "$line" "$C_RESET" \
        "$C_PRIMARY" "$side" "$C_RESET"
      i=$((i + 1))
    done
    printf '%b%s%b     %bPersonal AI Agent · Self-Hosted%b      %b%s%b\n' \
      "$C_PRIMARY" "$side" "$C_RESET" \
      "$C_ACCENT" "$C_RESET" \
      "$C_PRIMARY" "$side" "$C_RESET"
    printf '%b%s%b\n' "${C_PRIMARY}${C_BOLD}" "$bot_border" "$C_RESET"
  else
    echo "$top_border"
    for line in "${art[@]}"; do
      echo "$side  $line  $side"
    done
    echo "$side     Personal AI Agent · Self-Hosted      $side"
    echo "$bot_border"
  fi
  echo ""
}

log_info() { printf '%b[INFO]%b %s\n' "$C_ACCENT" "$C_RESET" "$1"; }
log_ok()   { printf '%b[ OK ]%b %s\n' "$C_OK" "$C_RESET" "$1"; }
log_warn() { printf '%b[WARN]%b %s\n' "$C_WARN" "$C_RESET" "$1"; }
log_err()  { printf '%b[ERR ]%b %s\n' "$C_ERR" "$C_RESET" "$1" >&2; }

confirm() {
  local prompt="$1"
  local default="${2:-y}"
  if [[ "$ASSUME_YES" == true ]]; then
    return 0
  fi
  local hint="[Y/n]"
  [[ "$default" == "n" ]] && hint="[y/N]"
  read -r -p "${prompt} ${hint}: " ans </dev/tty || ans=""
  ans="${ans:-$default}"
  [[ "$ans" =~ ^[Yy]$ ]]
}

# ------------------------------------------------------------------------------
# Argument Parsing
# ------------------------------------------------------------------------------
parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --mode) MODE="${2:-}"; shift 2 ;;
      --domain) DOMAIN="${2:-}"; shift 2 ;;
      --ip-port) IP_PORT="${2:-}"; shift 2 ;;
      --version) VERSION="${2:-}"; shift 2 ;;
      --coolify-coexist) COOLIFY_COEXIST=true; shift ;;
      --no-external-check) SKIP_EXTERNAL_CHECK=true; shift ;;
      --yes|-y) ASSUME_YES=true; shift ;;
      --help|-h)
        echo "Usage: install.sh [--mode docker|manual] [--domain host | --ip-port port] [--version tag] [--coolify-coexist] [--no-external-check] [--yes]"
        exit 0
        ;;
      *) log_err "Unknown option: $1"; exit 1 ;;
    esac
  done
}

# ------------------------------------------------------------------------------
# Pre-flight Environment & Coolify Detection
# ------------------------------------------------------------------------------
require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    log_err "Please run as root (e.g. curl -fsSL ... | sudo bash)."
    exit 1
  fi
}

detect_env() {
  if [[ -f /etc/os-release ]]; then
    # Read os-release in a subshell: it defines its own VERSION (and NAME, ID...),
    # which must never overwrite this script's globals (K076).
    # shellcheck disable=SC1091
    OS_ID="$(. /etc/os-release && echo "${ID:-unknown}")"
    # shellcheck disable=SC1091
    OS_PRETTY="$(. /etc/os-release && echo "${PRETTY_NAME:-Linux}")"
  fi

  local machine
  machine="$(uname -m)"
  case "$machine" in
    x86_64|amd64) ARCH="amd64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    *) ARCH="$machine" ;;
  esac

  if [[ -r /proc/meminfo ]]; then
    RAM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  fi
  DISK_GB=$(df -BG / | awk 'NR==2 {gsub(/G/,"",$4); print $4}')

  if command -v curl >/dev/null 2>&1; then
    PUBLIC_IP="$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)"
  fi
  if [[ -z "$PUBLIC_IP" ]]; then
    PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
  fi

  log_info "Detected: ${OS_PRETTY} (${ARCH}), ${RAM_MB} MB RAM, ${DISK_GB} GB free disk, IP ${PUBLIC_IP}"

  if [[ "$RAM_MB" -gt 0 && "$RAM_MB" -lt 1500 ]]; then
    log_warn "Low RAM detected (${RAM_MB} MB). 2 GB+ RAM is recommended for PostgreSQL, Redis, and Agento."
  fi
  if [[ "$DISK_GB" -gt 0 && "$DISK_GB" -lt 5 ]]; then
    log_warn "Low disk space (${DISK_GB} GB free). At least 10 GB is recommended."
  fi
}

detect_coolify() {
  if [[ -d /data/coolify ]]; then
    COOLIFY_DETECTED=true
  fi
  if command -v docker >/dev/null 2>&1; then
    if grep -Eq '^coolify-proxy$' <<<"$(docker ps --format '{{.Names}}' 2>/dev/null)"; then
      COOLIFY_DETECTED=true
      COOLIFY_PROXY_RUNNING=true
    elif grep -Eq '^coolify$' <<<"$(docker ps --format '{{.Names}}' 2>/dev/null)"; then
      COOLIFY_DETECTED=true
    fi
  fi

  if [[ "$COOLIFY_DETECTED" == true ]]; then
    log_warn "Coolify was detected on this server (coolify-proxy typically binds ports 80/443 and dashboard uses 8000)."
  fi
}

resolve_version() {
  if [[ -n "$VERSION" ]]; then
    [[ "$VERSION" != v* ]] && VERSION="v${VERSION}"
    return
  fi
  if command -v curl >/dev/null 2>&1; then
    local latest
    latest="$(curl -fsS --max-time 6 "https://api.github.com/repos/${REPO}/releases" 2>/dev/null \
      | grep -oE '"tag_name"[[:space:]]*:[[:space:]]*"[^"]+"' \
      | head -n 1 \
      | sed -E 's/.*"([^"]+)"$/\1/' || true)"
    if [[ -n "$latest" ]]; then
      VERSION="$latest"
      log_info "Latest available release: ${VERSION}"
      return
    fi
  fi
  VERSION="$DEFAULT_VERSION"
  log_info "Using default release tag: ${VERSION}"
}

# The tag goes into download URLs: accept only SemVer tags (vX.Y.Z[-pre]) (K076).
validate_version() {
  if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    log_err "Invalid release tag '${VERSION}'. Expected vX.Y.Z or vX.Y.Z-pre. See https://github.com/${REPO}/releases"
    exit 1
  fi
}

# Fail before installing anything when the tag's files are not published (K076).
verify_release_available() {
  local url
  if [[ "$MODE" == "docker" ]]; then
    url="https://raw.githubusercontent.com/${REPO}/${VERSION}/docker-compose.yml"
  else
    url="https://github.com/${REPO}/releases/download/${VERSION}/agento-${VERSION}-build.tar.gz"
  fi
  if ! curl -fsSL --max-time 20 -r 0-0 -o /dev/null "$url" 2>/dev/null; then
    log_err "Release ${VERSION} is not published (${url} not found). See https://github.com/${REPO}/releases"
    exit 1
  fi
  log_ok "Release ${VERSION} is available."
}

# ------------------------------------------------------------------------------
# Port, DNS, Firewall & External Reachability Diagnostics
# ------------------------------------------------------------------------------
port_in_use_by() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tulpn "sport = :${port}" 2>/dev/null | awk 'NR>1 {print $7}' | head -n 1 || true
  fi
}

check_port_free() {
  local port="$1"
  local owner
  owner="$(port_in_use_by "$port")"
  if [[ -n "$owner" ]]; then
    log_warn "Port ${port} is already in use by: ${owner}"
    return 1
  fi
  log_ok "Port ${port} is available."
  return 0
}

check_dns_match() {
  local host="$1"
  local resolved=""
  if command -v getent >/dev/null 2>&1; then
    resolved="$(getent ahostsv4 "$host" 2>/dev/null | awk '{print $1}' | head -n 1 || true)"
  fi
  if [[ -z "$resolved" && -x "$(command -v dig || true)" ]]; then
    resolved="$(dig +short A "$host" 2>/dev/null | head -n 1 || true)"
  fi
  if [[ -z "$resolved" ]]; then
    log_warn "DNS for '${host}' did not resolve to an IPv4 address yet. Let's Encrypt HTTPS certificates require DNS to point to ${PUBLIC_IP}."
    return 1
  fi
  if [[ "$resolved" != "$PUBLIC_IP" ]]; then
    log_warn "DNS for '${host}' resolves to ${resolved}, while this server's public IP appears to be ${PUBLIC_IP}."
    return 1
  fi
  log_ok "DNS verified: ${host} -> ${resolved}"
  return 0
}

ensure_firewall_port() {
  local port="$1"
  if command -v ufw >/dev/null 2>&1 && grep -qi "Status: active" <<<"$(ufw status 2>/dev/null)"; then
    if grep -Eq "${port}/tcp[[:space:]]+ALLOW" <<<"$(ufw status)"; then
      log_ok "ufw already allows TCP port ${port}."
      return 0
    fi
    if confirm "ufw firewall is active. Open TCP port ${port}?" "y"; then
      ufw allow "${port}/tcp" >/dev/null
      log_ok "Opened TCP port ${port} in ufw."
      return 0
    fi
    log_warn "Skipped opening TCP port ${port} in ufw."
    return 1
  fi

  if command -v firewall-cmd >/dev/null 2>&1 && grep -qi "running" <<<"$(firewall-cmd --state 2>/dev/null)"; then
    if grep -qw "${port}/tcp" <<<"$(firewall-cmd --list-ports 2>/dev/null)"; then
      log_ok "firewalld already allows TCP port ${port}."
      return 0
    fi
    if confirm "firewalld is active. Open TCP port ${port}?" "y"; then
      firewall-cmd --permanent --add-port="${port}/tcp" >/dev/null
      firewall-cmd --reload >/dev/null
      log_ok "Opened TCP port ${port} in firewalld."
      return 0
    fi
    log_warn "Skipped opening TCP port ${port} in firewalld."
    return 1
  fi

  if command -v iptables >/dev/null 2>&1; then
    local policy
    policy="$(iptables -L INPUT -n 2>/dev/null | awk 'NR==1 {print $4}' | tr -d ')' || true)"
    if [[ "$policy" == "DROP" || "$policy" == "REJECT" ]]; then
      log_warn "iptables INPUT policy is ${policy}. Ensure TCP port ${port} is allowed:"
      echo "    sudo iptables -I INPUT -p tcp --dport ${port} -j ACCEPT"
      if confirm "Add that iptables ACCEPT rule for TCP port ${port} now?" "n"; then
        iptables -I INPUT -p tcp --dport "${port}" -j ACCEPT
        log_ok "Added iptables ACCEPT rule for TCP port ${port}."
      fi
      return 0
    fi
  fi

  log_info "No blocking local firewall (ufw/firewalld/iptables DROP) detected for port ${port}."
  return 0
}

probe_external_reachability() {
  local port="$1"
  if [[ "$SKIP_EXTERNAL_CHECK" == true ]]; then
    log_info "External reachability probe skipped (--no-external-check)."
    return 0
  fi
  if [[ -z "$PUBLIC_IP" || "$PUBLIC_IP" == "127.0.0.1" ]]; then
    log_warn "No public IPv4 detected; skipping external reachability probe."
    return 0
  fi
  log_info "Checking public reachability of ${PUBLIC_IP}:${port}..."
  if curl -fsS --max-time 6 "http://${PUBLIC_IP}:${port}/health" >/dev/null 2>&1; then
    log_ok "Port ${port} appears publicly reachable at http://${PUBLIC_IP}:${port}/health."
    return 0
  fi
  log_warn "Local service is running, but external probe to ${PUBLIC_IP}:${port} could not connect."
  cat <<EOF
  Possible causes:
    1) Cloud Security Group / Firewall (AWS, Oracle Cloud, Hetzner, DigitalOcean, GCP, Azure) is blocking TCP port ${port}.
    2) Router NAT / CGNAT (if self-hosting at home) is not forwarding TCP port ${port} to this machine.
    3) Hairpin NAT prevented this server from connecting to its own public IP (verify from a phone/external browser).
  Open inbound TCP port ${port} in your hosting provider's firewall panel if unreachable from outside.
EOF
  return 1
}

# ------------------------------------------------------------------------------
# Interactive Prompts
# ------------------------------------------------------------------------------
prompt_mode() {
  if [[ -n "$MODE" ]]; then
    return
  fi
  echo "Choose installation method:"
  echo "  1) Docker Compose (recommended — pre-built ghcr.io images, fastest setup)"
  echo "  2) Manual / Bare-metal systemd (pre-built release tarball, zero build on VPS)"
  local choice
  read -r -p "Select [1/2] (default 1): " choice </dev/tty || choice="1"
  case "${choice:-1}" in
    2) MODE="manual" ;;
    *) MODE="docker" ;;
  esac
}

prompt_coolify_choice() {
  if [[ "$COOLIFY_DETECTED" != true || "$COOLIFY_COEXIST" == true ]]; then
    return
  fi
  if [[ -n "$IP_PORT" ]]; then
    return
  fi
  echo ""
  echo "Coolify is installed on this server. Choose how to proceed safely:"
  echo "  1) Show 1-click Coolify Compose instructions (recommended if you manage apps in Coolify UI)"
  echo "  2) Coexist via the existing 'coolify' Docker network (skips Agento's Caddy)"
  echo "  3) Run Agento on a separate non-conflicting IP:PORT (e.g. 3333)"
  local choice
  read -r -p "Select [1/2/3] (default 1): " choice </dev/tty || choice="1"
  case "${choice:-1}" in
    1)
      cat <<EOF

${C_BOLD}Coolify 1-Click Setup:${C_RESET}
  1. Open your Coolify dashboard (usually http://${PUBLIC_IP}:8000).
  2. Go to Project -> New Resource -> Docker Compose (from Git repository).
  3. Repository: https://github.com/${REPO}
  4. Compose file path: docker-compose.coolify.yml
  5. Set your domain in Coolify's UI (SERVICE_URL_WEB) and click Deploy.
  Coolify's proxy will automatically issue HTTPS with zero port conflicts.

EOF
      exit 0
      ;;
    2)
      COOLIFY_COEXIST=true
      MODE="docker"
      log_info "Will coexist with coolify-proxy on Docker network 'coolify'."
      ;;
    3)
      DOMAIN=""
      IP_PORT="${IP_PORT:-3333}"
      log_info "Will bind Agento on separate port ${IP_PORT}."
      ;;
  esac
}

prompt_address() {
  if [[ -n "$DOMAIN" || -n "$IP_PORT" ]]; then
    return
  fi
  echo ""
  echo "How will you access Agento?"
  echo "  1) Domain name with automatic HTTPS (recommended; enables Passkeys & Telegram Webhooks)"
  echo "  2) No domain — direct HTTP IP:PORT (auto-enables Telegram long polling)"
  local choice
  read -r -p "Select [1/2] (default 1): " choice </dev/tty || choice="1"
  if [[ "${choice:-1}" == "2" ]]; then
    read -r -p "Enter port to expose (default 3333): " IP_PORT </dev/tty || IP_PORT="3333"
    IP_PORT="${IP_PORT:-3333}"
  else
    read -r -p "Enter domain (e.g. agento.example.com): " DOMAIN </dev/tty || DOMAIN=""
    if [[ -z "$DOMAIN" ]]; then
      log_warn "No domain entered; falling back to IP:PORT mode on port 3333."
      IP_PORT="3333"
    fi
  fi
}

# ------------------------------------------------------------------------------
# Secret & Config Generation
# ------------------------------------------------------------------------------
generate_env() {
  mkdir -p "$SHARED_DIR" "${INSTALL_ROOT}/secrets"
  chmod 700 "$SHARED_DIR" "${INSTALL_ROOT}/secrets"

  local app_key master_key db_pass app_url secure_cookie tg_polling
  app_key="$(openssl rand -base64 32)"
  master_key="$(openssl rand -base64 32)"
  db_pass="$(openssl rand -hex 20)"

  if [[ -n "$DOMAIN" ]]; then
    app_url="https://${DOMAIN}"
    secure_cookie="true"
    tg_polling="false"
  else
    app_url="http://${PUBLIC_IP}:${IP_PORT}"
    secure_cookie="false"
    tg_polling="true"
  fi

  if [[ -f "$ENV_FILE" ]]; then
    log_warn "Existing ${ENV_FILE} found; preserving its keys and settings."
    # A re-install runs the release chosen now, not the one the old file
    # pinned: new compose files with old images do not start.
    set_env_value AGENTO_IMAGE "ghcr.io/${REPO}:${VERSION}"
    set_env_value AGENTO_EXECUTOR_IMAGE "ghcr.io/${REPO}-executor:${VERSION}"
    log_ok "Pinned the Agento images in ${ENV_FILE} to ${VERSION}."
  else
    write_new_env "$app_url" "$secure_cookie" "$tg_polling"
  fi

  cat > "$CONF_FILE" <<EOF
MODE=${MODE}
VERSION=${VERSION}
DOMAIN=${DOMAIN}
IP_PORT=${IP_PORT}
COOLIFY_COEXIST=${COOLIFY_COEXIST}
INSTALL_ROOT=${INSTALL_ROOT}
EOF
  chmod 600 "$CONF_FILE"
}

# Sets KEY=value in the shared .env, adding the line when it is missing.
set_env_value() {
  local key="$1" value="$2"
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >> "$ENV_FILE"
  fi
}

write_new_env() {
  local app_url="$1" secure_cookie="$2" tg_polling="$3"
  cat > "$ENV_FILE" <<EOF
TZ=UTC
NODE_ENV=production
HOST=0.0.0.0
PORT=${IP_PORT:-3333}
LOG_LEVEL=info

APP_KEY=${app_key}
APP_URL=${app_url}
SESSION_DRIVER=cookie
SESSION_SECURE_COOKIE=${secure_cookie}

DB_HOST=postgres
DB_PORT=5432
DB_USER=agento
DB_PASSWORD=${db_pass}
DB_DATABASE=agento

REDIS_HOST=redis
REDIS_PORT=6379
REDIS_DB=0
EXEC_REDIS_URL=redis://redis-exec:6379

KEY_PROVIDER=env
MASTER_KEY=${master_key}

TELEGRAM_POLLING=${tg_polling}
UPDATE_CHECK_ENABLED=true
UPDATE_CHECK_CHANNEL=auto

AGENTO_DOMAIN=${DOMAIN:-localhost}
AGENTO_IMAGE=ghcr.io/${REPO}:${VERSION}
AGENTO_EXECUTOR_IMAGE=ghcr.io/${REPO}-executor:${VERSION}
EOF
  chmod 600 "$ENV_FILE"
  log_ok "Generated ${ENV_FILE} with secure random keys (chmod 600)."
}

# ------------------------------------------------------------------------------
# Installers
# ------------------------------------------------------------------------------
ensure_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log_ok "Docker and Docker Compose v2 are installed."
    return
  fi
  if confirm "Docker Compose v2 is not installed. Install Docker using the official script (get.docker.com)?" "y"; then
    curl -fsSL https://get.docker.com | sh
    log_ok "Docker installed."
  else
    log_err "Docker is required for Docker install mode."
    exit 1
  fi
}

install_docker_mode() {
  ensure_docker
  mkdir -p "${INSTALL_ROOT}/docker/deploy"

  local compose_url="https://raw.githubusercontent.com/${REPO}/${VERSION}/docker-compose.yml"
  local caddy_url="https://raw.githubusercontent.com/${REPO}/${VERSION}/deploy/Caddyfile"
  curl -fsSL "$compose_url" -o "${INSTALL_ROOT}/docker/docker-compose.yml"
  curl -fsSL "$caddy_url" -o "${INSTALL_ROOT}/docker/deploy/Caddyfile"
  cp "$ENV_FILE" "${INSTALL_ROOT}/docker/.env"
  chmod 600 "${INSTALL_ROOT}/docker/.env"

  if [[ "$COOLIFY_COEXIST" == true && -n "$DOMAIN" ]]; then
    log_info "Configuring Docker Compose to coexist on external 'coolify' network."
    cat > "${INSTALL_ROOT}/docker/docker-compose.override.yml" <<EOF
services:
  web:
    ports: []
    networks:
      - default
      - coolify
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.agento.rule=Host(\`${DOMAIN}\`)"
      - "traefik.http.routers.agento.entrypoints=https"
      - "traefik.http.routers.agento.tls.certresolver=letsencrypt"
      - "traefik.http.services.agento.loadbalancer.server.port=3333"
networks:
  coolify:
    external: true
EOF
    (cd "${INSTALL_ROOT}/docker" && docker compose pull && docker compose up -d)
  elif [[ -n "$DOMAIN" ]]; then
    (cd "${INSTALL_ROOT}/docker" && docker compose --profile domain pull && docker compose --profile domain up -d)
  else
    (cd "${INSTALL_ROOT}/docker" && docker compose pull && docker compose up -d)
  fi

  log_info "Waiting for web /health check..."
  local check_port="${IP_PORT:-3333}"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${check_port}/health" >/dev/null 2>&1; then
      log_ok "Agento web is healthy."
      break
    fi
    sleep 2
  done
}

# Isolated executor (K079, EX-11/EX-12): dedicated user, dedicated Redis
# instance, and a dedicated env file holding only EXEC_* variables. The
# password below is set by ensure_exec_redis and never printed.
EXEC_REDIS_PASSWORD=""

ensure_exec_user() {
  if ! id agento-exec >/dev/null 2>&1; then
    useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin agento-exec
    log_ok "Created system user agento-exec."
  fi
}

ensure_exec_redis() {
  local conf_file="/etc/redis/redis-exec.conf"

  if [[ ! -f /usr/lib/systemd/system/redis-server@.service && ! -f /lib/systemd/system/redis-server@.service ]]; then
    log_err "Manual mode requires the redis-server package (Debian/Ubuntu) for the dedicated exec Redis (redis-server@exec.service)."
    exit 1
  fi

  if [[ -f "$conf_file" ]]; then
    EXEC_REDIS_PASSWORD="$(awk '$1 == "requirepass" { print $2; exit }' "$conf_file")"
    if [[ -z "$EXEC_REDIS_PASSWORD" ]]; then
      log_err "Existing ${conf_file} has no requirepass; refusing to regenerate the exec Redis password."
      exit 1
    fi
    log_info "Keeping existing exec Redis config ${conf_file}."
  else
    EXEC_REDIS_PASSWORD="$(openssl rand -hex 24)"
    mkdir -p /etc/redis
    cat > "$conf_file" <<EOF
bind 127.0.0.1 -::1
protected-mode yes
port 6380
requirepass ${EXEC_REDIS_PASSWORD}
maxmemory-policy noeviction
appendonly yes
dir /var/lib/redis/exec
dbfilename dump-exec.rdb
appendfilename "appendonly-exec.aof"
appenddirname "appendonlydir-exec"
pidfile /run/redis-exec/redis-server.pid
logfile /var/log/redis/redis-server-exec.log
databases 1
EOF
  fi

  install -d -o redis -g redis -m 0750 /var/lib/redis/exec
  chown redis:redis "$conf_file"
  chmod 0640 "$conf_file"

  systemctl enable --now redis-server@exec.service

  for _ in $(seq 1 15); do
    if [[ "$(redis-cli -p 6380 --no-auth-warning -a "$EXEC_REDIS_PASSWORD" ping 2>/dev/null || true)" == "PONG" ]]; then
      log_ok "Exec Redis is ready on 127.0.0.1:6380."
      return 0
    fi
    sleep 1
  done

  log_err "Exec Redis (redis-server@exec.service) did not respond on 127.0.0.1:6380 within 15 seconds; check 'systemctl status redis-server@exec.service'."
  exit 1
}

write_executor_env() {
  if [[ -z "$EXEC_REDIS_PASSWORD" ]]; then
    log_err "Exec Redis password is not set; run ensure_exec_redis first."
    exit 1
  fi

  local tmp_file
  tmp_file="$(mktemp "${SHARED_DIR}/.executor.env.XXXXXX")"
  cat > "$tmp_file" <<EOF
# Only EXEC_* variables belong here (EX-11).
EXEC_REDIS_URL=redis://:${EXEC_REDIS_PASSWORD}@127.0.0.1:6380
EOF
  chown root:agento-exec "$tmp_file"
  chmod 0640 "$tmp_file"
  mv "$tmp_file" "${SHARED_DIR}/executor.env"
  log_ok "Wrote ${SHARED_DIR}/executor.env (root:agento-exec, 0640)."
}

install_manual_mode() {
  log_info "Installing Agento ${VERSION} (pre-built tarball, zero build on server)..."
  mkdir -p "${RELEASES_DIR}/${VERSION}"
  local base_url="https://github.com/${REPO}/releases/download/${VERSION}"
  local tarball="agento-${VERSION}-build.tar.gz"
  local tmpdir
  tmpdir="$(mktemp -d)"

  curl -fsSL "${base_url}/${tarball}" -o "${tmpdir}/${tarball}"
  curl -fsSL "${base_url}/SHA256SUMS" -o "${tmpdir}/SHA256SUMS"
  (cd "$tmpdir" && sha256sum -c SHA256SUMS)
  log_ok "Checksum verified."

  tar -xzf "${tmpdir}/${tarball}" -C "${RELEASES_DIR}/${VERSION}"
  rm -rf "$tmpdir"

  # The app root is build/, so its storage/ must outlive the release folder.
  mkdir -p "${SHARED_DIR}/storage"
  rm -rf "${RELEASES_DIR}/${VERSION}/build/storage"
  ln -sfn "${SHARED_DIR}/storage" "${RELEASES_DIR}/${VERSION}/build/storage"

  ln -sfn "${RELEASES_DIR}/${VERSION}" "$CURRENT_LINK"

  if ! id agento >/dev/null 2>&1; then
    useradd --system --home-dir "$INSTALL_ROOT" --shell /usr/sbin/nologin agento
  fi

  ensure_exec_user
  ensure_exec_redis

  # Switch DB/Redis defaults for local bare-metal services
  sed -i 's/^DB_HOST=.*/DB_HOST=127.0.0.1/' "$ENV_FILE"
  sed -i 's/^REDIS_HOST=.*/REDIS_HOST=127.0.0.1/' "$ENV_FILE"
  # Worker side of the exec queue: dedicated exec Redis only (EX-12).
  # set_env_value uses '|' as its sed delimiter, so the hex password
  # cannot clash with it, and it appends the line when it is missing.
  set_env_value EXEC_REDIS_URL "redis://:${EXEC_REDIS_PASSWORD}@127.0.0.1:6380"

  log_info "Installing production Node dependencies (no TypeScript build)..."
  (cd "$CURRENT_LINK" && npm ci --omit=dev --no-audit --no-fund)
  if [[ -d "${CURRENT_LINK}/executor" ]]; then
    (cd "${CURRENT_LINK}/executor" && npm ci --omit=dev --no-audit --no-fund)
  fi

  chown -R agento:agento "$INSTALL_ROOT"
  chmod 600 "$ENV_FILE"
  # After the chown -R above, so its root:agento-exec ownership is not clobbered.
  write_executor_env

  cp "${CURRENT_LINK}/deploy/systemd/"*.service /etc/systemd/system/
  systemctl daemon-reload
  log_info "Running database migrations (OPS-06)..."
  # shellcheck source=/dev/null
  (cd "$CURRENT_LINK" && set -a && source "$ENV_FILE" && set +a && node build/ace.js migration:run --force)

  systemctl enable --now agento-web agento-worker agento-executor
  log_ok "systemd services agento-web, agento-worker and agento-executor started."
}

install_cli_wrapper() {
  local cli_src="${CURRENT_LINK}/scripts/agento"
  if [[ -f "$cli_src" ]]; then
    cp "$cli_src" "$CLI_DEST"
  elif command -v curl >/dev/null 2>&1; then
    curl -fsSL "https://raw.githubusercontent.com/${REPO}/${VERSION}/scripts/agento" -o "$CLI_DEST" || true
  fi
  if [[ -f "$CLI_DEST" ]]; then
    chmod 755 "$CLI_DEST"
    log_ok "Installed management CLI: agento"
  fi
}

print_summary() {
  local url
  local tg_desc
  if [[ -n "$DOMAIN" ]]; then
    url="https://${DOMAIN}"
    tg_desc="Webhook (HTTPS)"
  else
    url="http://${PUBLIC_IP}:${IP_PORT}"
    tg_desc="Long Polling (TELEGRAM_POLLING=true, CH-22)"
  fi

  echo ""
  printf '%b══════════════════════════════════════════════════════════%b\n' "$C_OK$C_BOLD" "$C_RESET"
  printf '%b  Agento %s installed successfully!%b\n' "$C_OK$C_BOLD" "$VERSION" "$C_RESET"
  printf '%b══════════════════════════════════════════════════════════%b\n' "$C_OK$C_BOLD" "$C_RESET"
  echo "  URL           : ${url}"
  echo "  Mode          : ${MODE}"
  echo "  Telegram mode : ${tg_desc}"
  echo "  Config file   : ${ENV_FILE}"
  if [[ "$MODE" == "manual" ]]; then
    echo "  Services      : agento-web, agento-worker, agento-executor"
  fi
  echo ""
  printf '%b  IMPORTANT SECURITY WARNING (OSS-08 / OSS-09):%b\n' "$C_WARN$C_BOLD" "$C_RESET"
  echo "  The FIRST account registered becomes instance_admin and"
  echo "  locks public registration. Open ${url} RIGHT NOW and"
  echo "  create your admin account before sharing the URL."
  if [[ -z "$DOMAIN" ]]; then
    echo ""
    printf '%b  HTTP IP:PORT note:%b\n' "$C_WARN" "$C_RESET"
    echo "  WebAuthn Passkeys require HTTPS or localhost (IAM-09)."
    echo "  Session cookies are configured for plain HTTP (IAM-01)."
  fi
  echo ""
  echo "  Useful commands:"
  echo "    sudo agento status       # Service status & /health check"
  echo "    sudo agento logs web     # Tail web logs"
  echo "    sudo agento update       # Upgrade to latest release"
  echo "    sudo agento doctor       # Re-run port/firewall/DNS checks"
  echo ""
}

main() {
  parse_args "$@"
  print_banner
  require_root
  detect_env
  detect_coolify
  resolve_version
  validate_version
  prompt_mode
  prompt_coolify_choice
  verify_release_available
  prompt_address

  # Pre-install port & DNS checks
  if [[ -n "$DOMAIN" ]]; then
    check_dns_match "$DOMAIN" || true
    if [[ "$COOLIFY_COEXIST" != true ]]; then
      check_port_free 80 || true
      check_port_free 443 || true
      ensure_firewall_port 80 || true
      ensure_firewall_port 443 || true
    fi
  else
    check_port_free "$IP_PORT" || true
    ensure_firewall_port "$IP_PORT" || true
  fi

  generate_env
  if [[ "$MODE" == "docker" ]]; then
    install_docker_mode
  else
    install_manual_mode
  fi

  install_cli_wrapper

  if [[ -n "$IP_PORT" ]]; then
    probe_external_reachability "$IP_PORT" || true
  fi

  print_summary
}

main "$@"
