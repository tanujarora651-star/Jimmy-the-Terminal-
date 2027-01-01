#!/bin/sh
# The whole study, from download to results.  sh research/prime/all.sh <work folder>
set -e
W=${1:?usage: all.sh <work folder>}
mkdir -p "$W/data" "$W/raw"
N="node --max-old-space-size=3000 --experimental-strip-types"
M="BTC_PERP BTC_SPOT ETH_PERP SOL_PERP BNB_PERP XRP_PERP XAUUSDT_PERP XAGUSDT_PERP CLUSDT_PERP"
for m in $M; do echo "$m"; done | xargs -P4 -I{} $N research/prime/download.ts "$W/data" {}
for m in $M; do echo "$m"; done | xargs -P4 -I{} $N research/prime/one.ts "$W/data" "$W/raw" {}
$N research/prime/summary.ts "$W/data" "$W/raw" research/prime/results src/core/prime/results.json
for m in $M; do echo "$m"; done | xargs -P4 -I{} python3 -I research/prime/second_check.py "$W/data" research/prime/results {}
node research/prime/report.cjs
