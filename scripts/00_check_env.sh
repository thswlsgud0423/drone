#!/usr/bin/env bash
# Step 0: check the machine (Codespace or Ubuntu 24.04) and install small helpers.
# OK when: every line below is [ OK ] (warnings are fine).
set -uo pipefail
. "$(dirname "$0")/lib.sh"

step "0. Environment check"
. /etc/os-release
if [ "${VERSION_ID:-}" = "24.04" ]; then ok "Ubuntu $VERSION_ID"; else warn "Ubuntu ${VERSION_ID:-?} (tested on 24.04; QGC AppImage needs 24.04+)"; fi

cores=$(nproc); mem=$(awk '/MemTotal/ {printf "%d", $2/1024/1024}' /proc/meminfo)
disk=$(df -BG --output=avail "$TOOLS_DIR" | tail -1 | tr -dc 0-9)
[ "$cores" -ge 4 ] && ok "CPU cores: $cores" || warn "CPU cores: $cores (4+ recommended; PX4 build will be slow)"
[ "$mem" -ge 7 ]   && ok "RAM: ${mem} GB"    || warn "RAM: ${mem} GB (8+ recommended)"
[ "$disk" -ge 12 ] && ok "Free disk in $TOOLS_DIR: ${disk} GB" || warn "Free disk: ${disk} GB (12+ needed)"

if curl -fsS -o /dev/null --max-time 10 https://github.com; then ok "Internet (github.com)"; else fail "Cannot reach github.com"; fi

if ! command -v tmux >/dev/null; then
  sudo apt-get update -qq && sudo apt-get install -y -qq tmux >/dev/null && ok "Installed tmux"
else ok "tmux present"; fi

if [ -S /tmp/.X11-unix/X1 ] || pgrep -x Xvnc >/dev/null || pgrep -f tigervnc >/dev/null; then
  ok "Browser desktop is running (open port 6080, password: vscode)"
else
  ok "No Linux desktop (fine: the flight deck draws 3D in your browser; only optional QGroundControl needs one)"
fi
echo
echo "Next: bash scripts/01_install_px4.sh"
