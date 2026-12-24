#!/bin/sh
# Talk to the running JARVIS from a terminal (Claude Code uses this so what you share with it reaches JARVIS).
#   scripts/jarvis-cli.sh ask   "What's on my calendar tomorrow?"
#   scripts/jarvis-cli.sh learn "text, a file path or a URL"     → JARVIS keeps it (memory / Notes)
#   scripts/jarvis-cli.sh watch "https://youtu.be/…|optional question|refresh"  → JARVIS watches the video (refresh = again)
#   scripts/jarvis-cli.sh trade '{"accountId":1,"symbol":"AAPL","exchange":"NASDAQ","side":"buy","date":"2026-01-15","shares":3,"price":100,"currency":"USD"}'
#                                                                → records a trade you made, as in TickR (undo it there)
# The request runs inside the already-running app; the result (JSON) is printed when it is ready.
set -e
cmd="$1"
[ -n "$cmd" ] && shift
arg="$*"
case "$cmd" in
  ask) flag=--ask; out=ask.json ;;
  learn) flag=--learn; out=learn.json ;;
  watch) flag=--watch; out=watch.json ;;
  trade) flag=--trade; out=trade.json ;;
  *) echo "usage: $0 ask|learn|watch|trade \"…\"" >&2; exit 2 ;;
esac
[ -n "$arg" ] || { echo "Nothing to send." >&2; exit 2; }
APP="${JARVIS_APP:-$(cd "$(dirname "$0")/.." && pwd)/dist/mac-arm64/JARVIS.app}"
DATA="${JARVIS_DATA:-$HOME/Library/Application Support/JARVIS}"
pgrep -f "JARVIS.app/Contents/MacOS/JARVIS$" >/dev/null || { echo "JARVIS is not running; open it first." >&2; exit 1; }
before=$(stat -f %m "$DATA/$out" 2>/dev/null || echo 0)
env -u ELECTRON_RUN_AS_NODE "$APP/Contents/MacOS/JARVIS" "$flag=$arg" >/dev/null 2>&1 &
# Videos can take a few minutes; give up after 20.
i=0
while [ $i -lt 600 ]; do
  now=$(stat -f %m "$DATA/$out" 2>/dev/null || echo 0)
  [ "$now" != "$before" ] && { cat "$DATA/$out"; exit 0; }
  sleep 2
  i=$((i + 1))
done
echo "No result after 20 minutes (JARVIS may still be working; check $DATA/$out)." >&2
exit 1
