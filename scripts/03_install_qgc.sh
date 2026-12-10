#!/usr/bin/env bash
# Step 3: install QGroundControl (Linux AppImage) inside the Codespace desktop.
# Docs: https://docs.qgroundcontrol.com/master/en/qgc-user-guide/getting_started/download_and_install.html
# OK when: "[ OK ] QGroundControl installed" and no "missing library" lines.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

step "3. QGroundControl $QGC_VERSION"
sudo usermod -aG dialout "$(id -un)" || true
# Libraries from the QGC docs, plus software OpenGL (there is no GPU in a Codespace).
sudo apt-get update -qq
sudo apt-get install -y -qq libfuse2 libxcb-xinerama0 libxkbcommon-x11-0 libxcb-cursor0 \
  libgl1 libegl1 libopengl0 libgl1-mesa-dri libglib2.0-0t64 libpulse0 libasound2t64 \
  gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-gl >/dev/null

mkdir -p "$QGC_DIR"; cd "$QGC_DIR"
if [ ! -f QGroundControl-x86_64.AppImage ]; then
  curl -fL --retry 3 -o QGroundControl-x86_64.AppImage \
    "https://github.com/mavlink/qgroundcontrol/releases/download/$QGC_VERSION/QGroundControl-x86_64.AppImage"
fi
chmod +x QGroundControl-x86_64.AppImage
# Containers have no FUSE, so unpack the AppImage instead of mounting it.
rm -rf squashfs-root && ./QGroundControl-x86_64.AppImage --appimage-extract >/dev/null

step "Check"
[ -x squashfs-root/AppRun ] && ok "QGroundControl installed in $QGC_DIR" || die "AppImage did not unpack"
bin=$(find squashfs-root -type f -name 'QGroundControl*' -perm -u+x | head -1)
if [ -n "$bin" ]; then
  miss=$(LD_LIBRARY_PATH="$QGC_DIR/squashfs-root/usr/lib:${LD_LIBRARY_PATH:-}" ldd "$bin" | grep "not found" || true)
  [ -z "$miss" ] && ok "No missing libraries" || { warn "missing library:"; echo "$miss"; echo "Install the matching package with: apt-file search <name>"; }
fi
echo
echo "Run it:  bash scripts/run_qgc.sh   (then look at the desktop tab, port 6080)"
echo "Next: bash scripts/04_install_python.sh"
