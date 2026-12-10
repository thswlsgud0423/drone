#!/usr/bin/env bash
# Step 4: Python environment for MAVSDK, the keyboard/gamepad page and RL.
# OK when: "[ OK ] python packages" and the offline RL self-test passes.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

step "4. Python venv -> $VENV_DIR"
sudo apt-get install -y -qq python3-venv python3-pip >/dev/null
[ -d "$VENV_DIR" ] || python3 -m venv "$VENV_DIR"
. "$VENV_DIR/bin/activate"
pip install -q --upgrade pip
# CPU-only PyTorch: ~200 MB instead of several GB of CUDA libraries.
pip install -q torch --index-url https://download.pytorch.org/whl/cpu
pip install -q -r "$REPO_DIR/requirements.txt"

step "Check"
python - <<'EOF'
import importlib, sys
for m in ["mavsdk_grpc", "aiohttp", "numpy", "gymnasium", "stable_baselines3", "torch"]:
    importlib.import_module(m)
print("imports fine, python", sys.version.split()[0])
EOF
ok "python packages"
python "$REPO_DIR/rl/selftest.py" && ok "offline RL self-test" || die "RL self-test failed"
echo
echo "Activate later with:  source .venv/bin/activate"
echo "Next: bash scripts/05_verify_flight.sh"
