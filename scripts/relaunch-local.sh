#!/bin/sh
# Development helper: rebuild the packaged JARVIS and relaunch it the way Finder does (so macOS
# attributes privacy prompts to JARVIS, not to the terminal). Usage: scripts/relaunch-local.sh [--no-build]
set -e
cd "$(dirname "$0")/.."
unset ELECTRON_RUN_AS_NODE
if [ "$1" != "--no-build" ]; then npx electron-vite build >/dev/null; fi
pkill -TERM -f "JARVIS.app/Contents/MacOS/JARVIS" 2>/dev/null || true
for i in 1 2 3 4 5 6; do pgrep -f "JARVIS.app/Contents/MacOS/JARVIS" >/dev/null || break; sleep 1; done
pkill -9 -f "JARVIS.app/Contents/MacOS/JARVIS" 2>/dev/null || true
if [ "$1" != "--no-build" ]; then npx electron-builder --mac --arm64 --dir 2>&1 | grep -E "⨯|JARVIS:" || true; fi
open -n dist/mac-arm64/JARVIS.app
for i in $(seq 1 40); do pgrep -f "JARVIS.app/Contents/MacOS/JARVIS$" >/dev/null && break; sleep 1; done
sleep 6
echo "JARVIS running (pid $(pgrep -f 'JARVIS.app/Contents/MacOS/JARVIS$' | head -1))"
