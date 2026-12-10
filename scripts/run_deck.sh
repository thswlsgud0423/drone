#!/usr/bin/env bash
# Start / stop the browser flight deck (3D view + keyboard/gamepad) in tmux session "deck".
#   bash scripts/run_deck.sh start | stop | status
# Then open it: Ports tab -> 8765 "flight deck" -> globe icon.
# OK when "start" prints "[ OK ] Flight deck connected to PX4".
set -uo pipefail
. "$(dirname "$0")/lib.sh"

CMD="${1:-start}"
LOG="$LOG_DIR/deck.log"
THREE_VERSION="${THREE_VERSION:-0.170.0}"
VENDOR="$REPO_DIR/control/static/vendor"

ADDONS="controls/OrbitControls.js loaders/RGBELoader.js loaders/ColladaLoader.js loaders/TGALoader.js
        loaders/STLLoader.js loaders/GLTFLoader.js utils/BufferGeometryUtils.js"

vendor_three() {   # three.js is served from the Codespace, so the page needs no outside CDN
  local base="https://cdn.jsdelivr.net/npm/three@$THREE_VERSION"
  if [ ! -f "$VENDOR/three.module.min.js" ]; then
    mkdir -p "$VENDOR"
    curl -fsSL "$base/build/three.module.min.js" -o "$VENDOR/three.module.min.js" || die "three.js download failed"
    # Newer three.js builds split out a core file; fetch it if the module imports one.
    for dep in $(grep -oE '"\./three\.[a-z.]+\.js"' "$VENDOR/three.module.min.js" | tr -d '"' | sort -u); do
      curl -fsSL "$base/build/${dep#./}" -o "$VENDOR/${dep#./}" || die "three.js dependency $dep failed"
    done
  fi
  for a in $ADDONS; do
    [ -f "$VENDOR/addons/$a" ] && continue
    mkdir -p "$VENDOR/addons/$(dirname "$a")"
    curl -fsSL "$base/examples/jsm/$a" -o "$VENDOR/addons/$a" || die "three.js addon $a download failed"
  done
  ok "three.js $THREE_VERSION ready in control/static/vendor"
}

get_assets() {   # photo textures, HDR sky, real X500 meshes (first time ~1-2 minutes)
  python3 "$REPO_DIR/sim/get_assets.py" "$PX4_DIR" | tail -n 3
}

case "$CMD" in
start)
  [ -x "$VENV_DIR/bin/python" ] || die "Run scripts/04_install_python.sh first"
  vendor_three
  get_assets
  need_tmux
  tmux kill-session -t deck 2>/dev/null
  : > "$LOG"
  tmux new-session -d -s deck "cd '$REPO_DIR' && '$VENV_DIR/bin/python' control/teleop_server.py 2>&1 | tee -a '$LOG'"
  for _ in $(seq 1 60); do grep -q "PX4 연결됨" "$LOG" && break; sleep 1; done
  if grep -q "PX4 연결됨" "$LOG"; then ok "Flight deck connected to PX4 (port 8765)"
  else warn "Flight deck started but PX4 not connected yet (is the simulator running?)"; tail -n 5 "$LOG"; fi
  ;;
stop)   tmux kill-session -t deck 2>/dev/null; ok "Flight deck stopped" ;;
status) tmux has-session -t deck 2>/dev/null && { ok "running"; tail -n 8 "$LOG"; } || warn "not running" ;;
*)      die "Usage: run_deck.sh start|stop|status" ;;
esac
