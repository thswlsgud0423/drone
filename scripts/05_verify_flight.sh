#!/usr/bin/env bash
# Step 5: end-to-end flight checks on the simulator, no browser needed.
#   1) MAVSDK take off -> hover -> land          (rl/hover_demo.py)
#   2) Gym environment on PX4 with the PD policy  (rl/eval_px4.py)
# OK when both print PASS.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
. "$VENV_DIR/bin/activate" || die "Run scripts/04_install_python.sh first"

step "5a. Simulator"
bash "$(dirname "$0")/run_sim.sh" restart || exit 1

step "5b. MAVSDK take off -> hover -> land"
python "$REPO_DIR/rl/hover_demo.py" --alt 3 --hover 10 | tee "$LOG_DIR/05_hover.log"
r1=${PIPESTATUS[0]}

step "5c. RL environment on PX4 (hand-written policy)"
bash "$(dirname "$0")/run_sim.sh" restart >/dev/null || exit 1
python "$REPO_DIR/rl/eval_px4.py" --episodes 2 | tee "$LOG_DIR/05_eval.log"
grep -q "^PASS" "$LOG_DIR/05_eval.log"; r2=$?

[ $r1 -eq 0 ] && ok "hover demo" || fail "hover demo"
[ $r2 -eq 0 ] && ok "PX4 gym env" || fail "PX4 gym env"
[ $r1 -eq 0 ] && [ $r2 -eq 0 ]
