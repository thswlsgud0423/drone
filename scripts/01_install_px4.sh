#!/usr/bin/env bash
# Step 1: download PX4 (pinned release) and install its build tools.
# Follows https://docs.px4.io/main/en/dev_setup/dev_env_linux_ubuntu.html
# Takes 15-30 minutes in a Codespace (Gazebo is a large download).
# OK when: the last lines say "[ OK ] PX4 v1.18.0 checked out" and "[ OK ] build tools".
set -euo pipefail
. "$(dirname "$0")/lib.sh"

step "1. PX4 $PX4_VERSION source -> $PX4_DIR"
if [ ! -d "$PX4_DIR/.git" ]; then
  git clone --recursive --branch "$PX4_VERSION" https://github.com/PX4/PX4-Autopilot.git "$PX4_DIR"
else
  ok "Already cloned; making sure submodules are complete"
  git -C "$PX4_DIR" submodule update --init --recursive
fi

step "1b. PX4 build tools (ubuntu.sh)"
# --no-nuttx: skip the real-flight-controller compiler (not needed for simulation).
# Simulation tools are included: this installs Gazebo (Harmonic or newer) for real physics.
bash "$PX4_DIR/Tools/setup/ubuntu.sh" --no-nuttx 2>&1 | tee "$LOG_DIR/01_ubuntu_sh.log"

step "Check"
got=$(git -C "$PX4_DIR" describe --tags --always)
[ "$got" = "$PX4_VERSION" ] && ok "PX4 $got checked out" || warn "PX4 version is '$got' (expected $PX4_VERSION)"
missing=0
for t in cmake ninja make g++ python3; do command -v "$t" >/dev/null || { fail "missing $t"; missing=1; }; done
python3 -c "import em, jinja2, yaml, kconfiglib" 2>/dev/null || { fail "PX4 python modules missing (see $LOG_DIR/01_ubuntu_sh.log)"; missing=1; }
[ $missing -eq 0 ] && ok "build tools" || die "Fix the items above, then rerun this script"
echo
echo "Next: bash scripts/02_build_sim.sh"
