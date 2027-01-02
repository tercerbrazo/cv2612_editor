#!/usr/bin/env bash
# Builds the working tree and deploys it to Cloudflare Workers, next to the Netlify site, which it never touches.
# usage: deploy-cloudflare.sh [--dry-run]     (--dry-run builds and checks, uploads nothing)
# Needs node and the cf CLI from mise.toml (mise install), signed in once: mise exec -- cf auth login
#   mise exec -- bash scripts/deploy-cloudflare.sh --dry-run
set -euo pipefail
case "${1:-}" in '' | --dry-run) ;; *) sed -n '3p' "$0"; exit 2 ;; esac
root=$(git rev-parse --show-toplevel)
cd "$root"
node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 19) ? 0 : 1)' ||
  { echo "node $(node -v) is too old for cf: needs 22.19 or newer"; exit 1; }
command -v cf > /dev/null || { echo "no cf CLI: mise install, then run this through mise exec --"; exit 1; }

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
node node_modules/vite/bin/vite.js build --outDir "$stage/dist" --emptyOutDir
cp cloudflare.config.ts "$stage/"

# Workers ignores Netlify's forced «/x /index.html 200!»; «/x / 200» serves the app there
rules="$stage/dist/_redirects"
sed -E 's#[[:space:]]+/index\.html[[:space:]]+200!$#  /  200#' "$rules" > "$stage/rules"
if grep -vE '^(#|[[:space:]]*$)' "$stage/rules" | grep -vE '^/[^[:space:]]+  /  200$'; then
  echo "public/_redirects: no Cloudflare form for the rules above"; exit 1
fi
mv "$stage/rules" "$rules"

echo "deploying $(git describe --always --dirty) to Cloudflare"
cd "$stage"
CF_SEND_TELEMETRY=false cf deploy ./dist ${1:+"$1"}
