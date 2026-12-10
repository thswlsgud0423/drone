#!/usr/bin/env bash
# One command to fly: simulator (Gazebo, real physics) + browser flight deck.
#   bash scripts/start.sh          # start everything
#   bash scripts/start.sh stop     # stop everything
set -uo pipefail
D="$(dirname "$0")"
if [ "${1:-}" = "stop" ]; then bash "$D/run_deck.sh" stop; bash "$D/run_sim.sh" stop; exit 0; fi
if tmux has-session -t px4 2>/dev/null && grep -qE "Ready for takeoff|Startup script returned successfully" "$D/../logs/px4.log" 2>/dev/null; then
  echo "Simulator already running"
else
  bash "$D/run_sim.sh" restart || exit 1
fi
bash "$D/run_deck.sh" start || exit 1
echo
echo "Open the flight deck: Ports tab -> 8765 -> globe icon.  Press H on the page for help."
