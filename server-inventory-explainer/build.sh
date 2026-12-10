#!/bin/sh
# One command: events → picture → score/foley/voice mix → mux (−14 LUFS).
set -e
LIB=${LIB:-/root/lemo-opuscar}
HERE=$(cd "$(dirname "$0")" && pwd)
export LIB
[ -f "$LIB/core/render/video.mjs" ] || { echo "set LIB to the Lemo-Opuscar library folder"; exit 1; }
cd "$LIB"
"$LIB/.venv/bin/python" "$HERE/tools_clean.py"                     # cut spoken tags → audio/narration_clean.wav + words.json
node core/render/events.mjs "$HERE"
node core/render/video.mjs "$HERE" --fps 24 --workers 3 --out "$HERE/out/video.mp4"
"$LIB/.venv/bin/python" "$HERE/mix.py"
"$LIB/.venv/bin/python" "$HERE/srt.py"
# needs ffmpeg 7+ on PATH (Ubuntu 24.04 ships 6.1: use a static build)
sh core/render/mux.sh "$HERE/out/video.mp4" "$HERE/out/mix.wav" "$HERE/server-inventory.mp4" 24 0
ffmpeg -loglevel error -y -ss 289 -i "$HERE/server-inventory.mp4" -frames:v 1 -q:v 2 "$HERE/poster.jpg"
