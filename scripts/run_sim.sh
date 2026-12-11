#!/usr/bin/env bash
# Start / stop the PX4 simulator in a background tmux session called "px4".
#
#   bash scripts/run_sim.sh start            # Gazebo x500 on the flying field (real physics), real time
#   SIM=sih bash scripts/run_sim.sh start    # lightweight built-in physics (no Gazebo)
#   SPEED=3 bash scripts/run_sim.sh start    # 3x faster than real time (for RL checks)
#   bash scripts/run_sim.sh restart          # after a crash
#   bash scripts/run_sim.sh attach           # PX4 console (pxh>). Leave with Ctrl+b then d
#   bash scripts/run_sim.sh status | stop
#
# OK when "start" prints "[ OK ] PX4 is ready for takeoff".
set -uo pipefail
. "$(dirname "$0")/lib.sh"

CMD="${1:-start}"
SIM="${SIM:-gz}"
SPEED="${SPEED:-1}"
SESSION=px4
LOG="$LOG_DIR/px4.log"

case "$SIM" in
  # Gazebo physics runs headless in the Codespace; the browser flight deck draws the 3D view.
  gz)  MAKE_ARGS="px4_sitl ${GZ_MODEL:-gz_x500}"
       ENVS="HEADLESS=1 PX4_GZ_WORLD=${GZ_WORLD:-flightfield}" ;;
  sih) MAKE_ARGS="px4_sitl_sih sihsim_quadx"; ENVS="" ;;
  *)   die "Unknown SIM=$SIM (use gz or sih)" ;;
esac

px4_cmd() { tmux send-keys -t "$SESSION" "$1" Enter; }
running() { tmux has-session -t "$SESSION" 2>/dev/null; }

start() {
  need_tmux
  running && die "Already running. Use: bash scripts/run_sim.sh restart"
  [ -d "$PX4_DIR" ] || die "PX4 not found at $PX4_DIR. Run scripts/01_install_px4.sh first"
  if [ "$SIM" = gz ]; then python3 "$REPO_DIR/sim/make_world.py" "$PX4_DIR" || die "world build failed"; fi
  pkill -f "gz sim" 2>/dev/null; pkill -x px4 2>/dev/null
  : > "$LOG"
  tmux new-session -d -s "$SESSION" -x 200 -y 50 \
    "cd '$PX4_DIR' && env PATH='$PATH' PX4_SIM_SPEED_FACTOR=$SPEED $ENVS make $MAKE_ARGS 2>&1 | tee -a '$LOG'; echo '[PX4 exited]'; sleep 600"
  echo "Starting PX4 ($MAKE_ARGS, speed x$SPEED). First start may compile for a few minutes..."
  # PX4 v1.18 only says "Ready for takeoff" once a ground station is connected, so wait for
  # the end of its startup script instead (the flight deck is that ground station).
  READY="Ready for takeoff|Startup script returned successfully"
  for _ in $(seq 1 900); do
    grep -qE "$READY" "$LOG" && break
    if grep -qE "\[PX4 exited\]|Error [0-9]+|ninja: build stopped" "$LOG"; then
      tail -n 30 "$LOG"; die "PX4 failed to start (full log: $LOG)"
    fi
    sleep 1
  done
  grep -qE "$READY" "$LOG" || { tail -n 30 "$LOG"; die "Timed out waiting for PX4 (log: $LOG)"; }
  # Manual control comes over MAVLink (flight deck page or QGC), never from a radio.
  px4_cmd "param set COM_RC_IN_MODE 1"
  # Offboard (RL) keeps running if the flight deck page is closed.
  px4_cmd "param set COM_RCL_EXCEPT 4"
  # Stick descent: PX4's 1.5 m/s default feels sluggish next to the 3 m/s climb; 2.5 m/s is
  # still slow enough to stay out of the vortex ring state on a real quad.
  px4_cmd "param set MPC_Z_VEL_MAX_DN 2.5"
  # Sportier, closer to a real 5" quad: PX4 defaults (3 m/s^2, 150 deg/s yaw) feel like a camera drone.
  px4_cmd "param set MPC_ACC_HOR 8"
  px4_cmd "param set MPC_ACC_HOR_MAX 10"
  px4_cmd "param set MPC_JERK_MAX 20"
  px4_cmd "param set MPC_MAN_TILT_MAX 45"
  px4_cmd "param set MPC_MAN_Y_MAX 220"
  px4_cmd "param set MPC_MAN_Y_TAU 0.03"
  ok "PX4 started  (console: bash scripts/run_sim.sh attach, log: $LOG)"
}

stop() {
  if running; then px4_cmd "shutdown"; sleep 3; tmux kill-session -t "$SESSION" 2>/dev/null; fi
  pkill -f "gz sim" 2>/dev/null; pkill -x px4 2>/dev/null
  ok "Stopped"
}

case "$CMD" in
  start)   start ;;
  stop)    stop ;;
  restart) stop; sleep 2; start ;;
  status)
    if running && grep -qE "Ready for takeoff|Startup script returned successfully" "$LOG"; then ok "Running and ready"; tail -n 5 "$LOG"
    elif running; then warn "Running, not ready yet"; tail -n 10 "$LOG"
    else warn "Not running"; fi ;;
  attach)  running || die "Not running"; tmux attach -t "$SESSION" ;;
  *)       die "Usage: run_sim.sh start|stop|restart|status|attach" ;;
esac
