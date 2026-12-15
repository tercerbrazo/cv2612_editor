#!/usr/bin/env bash
# Builds vendor/nuked-opn2 (LGPL-2.1) to src/audio/opn2.wasm. Needs clang with the wasm32 target and wasm-ld.
set -euo pipefail
cd "$(dirname "$0")/.."
LD=$(command -v wasm-ld || command -v wasm-ld-21 || ls /usr/lib/llvm-*/bin/wasm-ld 2>/dev/null | tail -1 || true)
[ -n "$LD" ] || { echo "build-opn2: no wasm-ld found (install lld)" >&2; exit 1; }
OUT=${OPN2_OUT:-src/audio/opn2.wasm}
mkdir -p "$(dirname "$OUT")"
clang --target=wasm32 -O2 -ffreestanding -nostdlib -Ivendor/nuked-opn2/shim \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all \
  -fvisibility=default \
  vendor/nuked-opn2/ym3438.c vendor/nuked-opn2/shim/opn2.c -o "$OUT"
echo "build-opn2: $OUT ($(wc -c < "$OUT") B)"
# the tutorial serves its own copy from public/
[ -n "${OPN2_OUT:-}" ] || node scripts/gen-manual-engine.mjs
