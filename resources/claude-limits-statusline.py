#!/usr/bin/env python3
"""Claude Code status line: shows 5-hour and weekly usage and appends each reading for JARVIS.
Only the official rate_limits fields are saved; no conversation content."""
import json, sys, time, pathlib
try:
    rl = json.load(sys.stdin).get('rate_limits') or {}
except ValueError:
    rl = {}
out = {}
for k in ('five_hour', 'seven_day'):
    w = rl.get(k) or {}
    if w.get('used_percentage') is not None:
        out[k] = {'pct': w['used_percentage'], 'resets_at': w.get('resets_at')}
if out:
    with open(pathlib.Path.home() / '.claude' / 'jarvis-limits.jsonl', 'a') as f:
        f.write(json.dumps({'ts': time.time(), **out}) + '\n')
    print(' · '.join(f"{'5h' if k == 'five_hour' else 'week'} {v['pct']:.0f}%" for k, v in out.items()))
