# Shared settings for every step script. Source it: . "$(dirname "$0")/lib.sh"

# Versions are pinned so the setup is reproducible. Checked 2026-12-09.
PX4_VERSION="${PX4_VERSION:-v1.18.0}"        # PX4 stable release
QGC_VERSION="${QGC_VERSION:-v5.1.5}"         # QGroundControl stable release
HAWKEYE_VERSION="${HAWKEYE_VERSION:-0.5.0}"  # PX4 3D viewer (optional)

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# /workspaces survives Codespace stop/start; on a normal Ubuntu PC fall back to $HOME.
if [ -d /workspaces ] && [ -w /workspaces ]; then TOOLS_DIR="${TOOLS_DIR:-/workspaces}"; else TOOLS_DIR="${TOOLS_DIR:-$HOME}"; fi
PX4_DIR="${PX4_DIR:-$TOOLS_DIR/PX4-Autopilot}"
QGC_DIR="${QGC_DIR:-$TOOLS_DIR/qgc}"
VENV_DIR="${VENV_DIR:-$REPO_DIR/.venv}"
LOG_DIR="${LOG_DIR:-$REPO_DIR/logs}"
mkdir -p "$LOG_DIR"

# GitHub's default Codespace image ships Anaconda; its newer protoc breaks PX4's Gazebo
# message build (missing google/protobuf/runtime_version.h). Keep conda out of PATH.
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '^/opt/conda' | paste -sd: -)"
export PATH

export DEBIAN_FRONTEND=noninteractive
export DISPLAY="${DISPLAY:-:1}"

ok()   { printf '\033[32m[ OK ]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[WARN]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[FAIL]\033[0m %s\n' "$*"; }
step() { printf '\n\033[36m=== %s ===\033[0m\n' "$*"; }
die()  { fail "$*"; exit 1; }
# The simulator and flight deck run in background tmux sessions.
need_tmux() { command -v tmux >/dev/null || { sudo apt-get install -y -qq tmux >/dev/null 2>&1 || { sudo apt-get update -qq && sudo apt-get install -y -qq tmux >/dev/null; }; } || die "tmux missing"; }
