#!/usr/bin/env bash
###############################################################################
# push-vercel.sh — push to GitHub and trigger Vercel re-deploy.
#
# Use cases:
#   - Updated contract addresses in env after mainnet deploy → bash scripts/push-vercel.sh "feat: wire mainnet addresses"
#   - Frontend tweak → bash scripts/push-vercel.sh "ui: tighten hero copy"
#   - Bug fix → bash scripts/push-vercel.sh "fix: claim button confirmation state"
#
# Requires:
#   - GitHub repo already created and `origin` remote set
#   - Vercel project already imported with GitHub integration (auto-deploys on push to main)
#   - .env, .env.deploy, executor/config/config.json gitignored (verified pre-push)
###############################################################################

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

MSG="${1:-update}"

echo "=== verifying no secrets are about to be committed ==="
LEAKED=$(git status --porcelain | grep -E "(^.. *\.env$|^.. *\.env\.deploy$|config\.json$|terraform\.tfstate)" || true)
if [[ -n "$LEAKED" ]]; then
    echo "REFUSING TO PUSH — the following files would be committed:"
    echo "$LEAKED"
    echo ""
    echo "These contain secrets. Add them to .gitignore and try again."
    exit 1
fi
echo "  No secret files staged. OK."

echo ""
echo "=== git status ==="
git status --short

echo ""
echo "=== adding and committing ==="
git add -A
if git diff --cached --quiet; then
    echo "  No changes to commit. Nothing to push."
    exit 0
fi

git commit -m "$MSG"

echo ""
echo "=== pushing to origin/main ==="
git push origin main

echo ""
echo "=== done ==="
echo "  Vercel will auto-deploy from the latest commit."
echo "  Watch the deploy at: https://vercel.com/$(git remote get-url origin | sed -E 's|.*[:/]([^/]+)/([^/]+)(\.git)?$|\1/\2|')"
