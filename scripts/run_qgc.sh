#!/usr/bin/env bash
# Open QGroundControl on the browser desktop (Codespace port 6080, password: vscode).
#   bash scripts/run_qgc.sh          # normal (software OpenGL)
#   bash scripts/run_qgc.sh --safe   # if the window is black or QGC crashes on start
# OK when: QGC shows the drone on the map within ~10 s of PX4 being "ready".
set -uo pipefail
. "$(dirname "$0")/lib.sh"

[ -x "$QGC_DIR/squashfs-root/AppRun" ] || die "Run scripts/03_install_qgc.sh first"
export LIBGL_ALWAYS_SOFTWARE=1
[ "${1:-}" = "--safe" ] && export QT_QUICK_BACKEND=software
pkill -f "$QGC_DIR/squashfs-root" 2>/dev/null || true
nohup "$QGC_DIR/squashfs-root/AppRun" > "$LOG_DIR/qgc.log" 2>&1 &
sleep 5
if pgrep -f "$QGC_DIR/squashfs-root" >/dev/null; then
  ok "QGroundControl started on DISPLAY=$DISPLAY (log: $LOG_DIR/qgc.log)"
  echo "Open the Ports tab -> 6080 'desktop (QGC)' -> globe icon -> Connect (password: vscode)"
else
  tail -n 20 "$LOG_DIR/qgc.log"; die "QGC exited. Try: bash scripts/run_qgc.sh --safe"
fi
