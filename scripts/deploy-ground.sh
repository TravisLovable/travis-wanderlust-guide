#!/usr/bin/env bash
# Deploy Ground and trip-alert functions, only if every Ground test passes:
# the golden events suite (real disruptions replayed), the coverage contract,
# the source-independence tests, and the rest of _shared.
#
#   scripts/deploy-ground.sh                 # test, then deploy the usual set
#   scripts/deploy-ground.sh trip-alerts     # test, then deploy just these
#
# Needs deno and the supabase CLI (logged in).
# --node-modules-dir=none: deno uses its own cache and leaves npm's node_modules
# (the app's Capacitor build) as installed.
set -euo pipefail
cd "$(dirname "$0")/.."
REF=jmoysndoynjokwrelpfk
FUNCS=("$@")
[ ${#FUNCS[@]} -eq 0 ] && FUNCS=(trip-facts trip-alerts on-the-ground sendblue-inbound travis-insights flight-watch trip-flights visa-requirements ground-canary)

echo "== Ground tests (golden events, coverage, independence, all of _shared)"
if ! NO_COLOR=1 deno test -A --no-lock --node-modules-dir=none supabase/functions/_shared/; then
  echo "Tests failed: nothing deployed." >&2
  exit 1
fi
echo "== Type check"
for f in "${FUNCS[@]}"; do deno check --no-lock --node-modules-dir=none "supabase/functions/$f/index.ts"; done

for f in "${FUNCS[@]}"; do
  echo "== Deploy $f"
  supabase functions deploy "$f" --project-ref "$REF" --yes
done
echo "Deployed: ${FUNCS[*]}"
