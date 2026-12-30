#!/usr/bin/env bash
# Build rainbowblood with the release profile: opt-level 3, stripped, full LTO.
# Cargo-equivalent:
#   [profile.release]
#   opt-level = 3
#   strip = true
#   lto = true
#   codegen-units = 1
# (strip is Blood's default; full LTO merges every module into one unit at
# link time, i.e. codegen-units = 1 for the whole program.)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

OUT="${OUT:-rainbowblood-cli}"
OUT_DIR="$(dirname "$OUT")"
if [ "$OUT_DIR" != "." ]; then
  mkdir -p "$OUT_DIR"
fi

echo "building release (opt 3, stripped, full LTO) -> $OUT"
START=$(date +%s)
blood build --release --opt 3 --lto full cli.main -o "$OUT"
ELAPSED=$(( $(date +%s) - START ))
echo "done in ${ELAPSED}s: $OUT"