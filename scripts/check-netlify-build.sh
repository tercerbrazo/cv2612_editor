#!/usr/bin/env bash
# Builds HEAD the way Netlify does: a clean tree, Yarn PnP, the committed lockfile.
# A flat node_modules resolves undeclared imports that PnP rejects there.
set -euo pipefail
ref=${1:-HEAD}
root=$(git rev-parse --show-toplevel)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
git -C "$root" archive "$ref" | tar -x -C "$dir"
cd "$dir"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if ! corepack yarn install --immutable > install.log 2>&1; then
  tail -20 install.log
  echo "NETLIFY BUILD CHECK FAILED: install ($ref) — yarn.lock out of date?"
  exit 1
fi
if ! corepack yarn build > build.log 2>&1; then
  grep -E "Error:|failed to resolve|✗" build.log | head -10
  echo "NETLIFY BUILD CHECK FAILED: build ($ref)"
  exit 1
fi
echo "netlify build check: ok ($(git -C "$root" rev-parse --short "$ref"), $(grep -o 'precache.*' build.log))"
