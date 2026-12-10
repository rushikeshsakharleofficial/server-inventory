#!/bin/sh
# One command: render page -> cluster-sketchnote.mp4 (silent, no mux needed)
LIB=${LIB:-$HOME/lemo-opuscar}
cd "$LIB" && node core/render/video.mjs "$(cd "$(dirname "$0")" && pwd)" --out cluster-sketchnote.mp4
