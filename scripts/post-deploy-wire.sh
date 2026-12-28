#!/usr/bin/env bash
###############################################################################
# post-deploy-wire.sh — after mainnet contract deploy, wire the 4 addresses
# into frontend .env.local + executor config.json + Vercel env vars.
#
# Run from repo root:
#   bash scripts/post-deploy-wire.sh \
#     0xTOKEN... 0xROUTER... 0xDISTRIBUTOR... 0xUNIPAIR...
#
# What it does:
#   1. Writes/updates frontend/.env.local (NEXT_PUBLIC_*) — for local dev
#   2. Writes/updates executor/config/config.json (contracts section)
#   3. Prints the exact `vercel env add` commands for production
###############################################################################

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if [[ $# -ne 4 ]]; then
    echo "Usage: $0 <SPCX_TOKEN> <TREASURY_ROUTER> <DISTRIBUTOR> <UNI_V2_PAIR>"
    exit 2
fi

SPCX_TOKEN=$1
TREASURY_ROUTER=$2
DISTRIBUTOR=$3
UNI_V2_PAIR=$4

addr_re='^0x[a-fA-F0-9]{40}$'
for a in "$SPCX_TOKEN" "$TREASURY_ROUTER" "$DISTRIBUTOR" "$UNI_V2_PAIR"; do
    if [[ ! "$a" =~ $addr_re ]]; then
        echo "Invalid address: $a"; exit 1
    fi
done

# --- 1. Frontend .env.local ---------------------------------------
FRONT_ENV="frontend/.env.local"
if [[ ! -f "$FRONT_ENV" ]]; then
    cp frontend/.env.example "$FRONT_ENV"
fi
# Replace lines using cross-platform sed
sed_inplace() { sed -i.bak "$@" && rm -f "${@: -1}.bak"; }
sed_inplace "s|^NEXT_PUBLIC_SPCX_TOKEN=.*|NEXT_PUBLIC_SPCX_TOKEN=$SPCX_TOKEN|" "$FRONT_ENV"
sed_inplace "s|^NEXT_PUBLIC_TREASURY_ROUTER=.*|NEXT_PUBLIC_TREASURY_ROUTER=$TREASURY_ROUTER|" "$FRONT_ENV"
sed_inplace "s|^NEXT_PUBLIC_DISTRIBUTOR=.*|NEXT_PUBLIC_DISTRIBUTOR=$DISTRIBUTOR|" "$FRONT_ENV"
sed_inplace "s|^NEXT_PUBLIC_UNI_V2_PAIR=.*|NEXT_PUBLIC_UNI_V2_PAIR=$UNI_V2_PAIR|" "$FRONT_ENV"
echo "Updated $FRONT_ENV"

# --- 2. Executor config.json --------------------------------------
EXEC_CONFIG="executor/config/config.json"
if [[ ! -f "$EXEC_CONFIG" ]]; then
    cp executor/config/config.example.json "$EXEC_CONFIG"
    echo "WARNING: created $EXEC_CONFIG from example — you still need to fill KMS ARNs, RPC URLs, Polygon API key."
fi

# Use python for safer JSON patching
python3 <<EOF
import json, sys
p = "$EXEC_CONFIG"
with open(p) as f: cfg = json.load(f)
cfg["contracts"]["spcxToken"] = "$SPCX_TOKEN"
cfg["contracts"]["treasuryRouter"] = "$TREASURY_ROUTER"
cfg["contracts"]["distributor"] = "$DISTRIBUTOR"
cfg["contracts"]["uniV2Pair"] = "$UNI_V2_PAIR"
with open(p, "w") as f: json.dump(cfg, f, indent=2)
print(f"Updated {p}")
EOF

# --- 3. Print Vercel env commands ---------------------------------
cat <<EOM

=== NEXT: set the same vars in Vercel production env ===
Either via dashboard (vercel.com → project → Settings → Environment Variables)
or via CLI:

  vercel env add NEXT_PUBLIC_SPCX_TOKEN production       # paste: $SPCX_TOKEN
  vercel env add NEXT_PUBLIC_TREASURY_ROUTER production  # paste: $TREASURY_ROUTER
  vercel env add NEXT_PUBLIC_DISTRIBUTOR production      # paste: $DISTRIBUTOR
  vercel env add NEXT_PUBLIC_UNI_V2_PAIR production      # paste: $UNI_V2_PAIR

Then trigger a redeploy:
  vercel --prod
or:
  bash scripts/push-vercel.sh "feat: wire mainnet contract addresses"

EOM
