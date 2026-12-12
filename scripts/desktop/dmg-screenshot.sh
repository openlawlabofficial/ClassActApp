#!/bin/bash
# Opens a disk image in Finder, as a person would, and takes a picture of
# its window (for the documentation; the workflow runs it on macOS runners,
# best effort, since Finder needs the runner's screen).
#
#   scripts/desktop/dmg-screenshot.sh ClassAct-<v>-macOS-Apple-Silicon.dmg out/disk-image-window.png
set -euo pipefail
dmg="$1"
out="$2"
mkdir -p "$(dirname "$out")"

mount=$(hdiutil attach -readonly "$dmg" | awk -F'\t' '/\/Volumes\// { print $NF }' | tail -n 1)
trap 'osascript -e "tell application \"Finder\" to close every window" >/dev/null 2>&1 || true; hdiutil detach "$mount" -force >/dev/null 2>&1 || true' EXIT
echo "Mounted at $mount"

# Finder opens the window with the layout stored in the image (.DS_Store).
open "$mount"
sleep 4
bounds=$(osascript -e 'tell application "Finder" to get bounds of front window')
echo "Finder window bounds: $bounds"
IFS=', ' read -r left top right bottom <<<"$bounds"
# Include the title bar above the content area.
top=$((top - 28))
screencapture -x -o -R "${left},${top},$((right - left)),$((bottom - top))" "$out"
screencapture -x "${out%.png}-screen.png"
ls -la "$(dirname "$out")"
