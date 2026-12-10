#!/usr/bin/env bash
# Step 2: build PX4 for simulation and do a test start on the flying field (Gazebo, headless).
# Docs: https://docs.px4.io/main/en/sim_gazebo_gz/
# OK when: "[ OK ] PX4 binary built", "[ OK ] Gazebo found" and "[ OK ] PX4 started".
set -euo pipefail
. "$(dirname "$0")/lib.sh"

step "2. Build px4_sitl"
make -C "$PX4_DIR" px4_sitl 2>&1 | tee "$LOG_DIR/02_build.log" | tail -n 5
[ -x "$PX4_DIR/build/px4_sitl_default/bin/px4" ] && ok "PX4 binary built" || die "Build failed (log: $LOG_DIR/02_build.log)"
command -v gz >/dev/null && ok "Gazebo found: $(gz sim --versions 2>/dev/null | head -1)" || die "Gazebo (gz) missing: rerun 01_install_px4.sh"

step "2b. Test start"
bash "$(dirname "$0")/run_sim.sh" restart
bash "$(dirname "$0")/run_sim.sh" stop
echo
echo "Next: bash scripts/04_install_python.sh   (03 = optional QGroundControl desktop)"
