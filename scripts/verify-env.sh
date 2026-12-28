#!/usr/bin/env bash
###############################################################################
# verify-env.sh — sanity-checks .env.deploy WITHOUT leaking secrets.
#
# Run from project root:
#   cd ~/Desktop/spcx-meme
#   bash scripts/verify-env.sh
#
# Output contains no secret values, only OK/MISSING flags.
###############################################################################

set -u  # error on undefined vars (after we source)

ENV_FILE=".env.deploy"

if [[ ! -f "$ENV_FILE" ]]; then
    echo "FAIL: $ENV_FILE not found in $(pwd)"
    echo "      Create it from .env.deploy.example first."
    exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

# ============================================================
# 1. Required variables present + non-empty
# ============================================================
echo "=== required vars ==="

check_var() {
    local name=$1
    local val=${!name:-}
    if [[ -z "$val" ]]; then
        echo "  $name             MISSING"
        return 1
    elif [[ "$val" == "0x..." || "$val" == "YOUR_KEY" || "$val" == "YOUR_ETHERSCAN_KEY" || "$val" == *"YOUR_KEY"* ]]; then
        echo "  $name             PLACEHOLDER (not filled in)"
        return 1
    else
        echo "  $name             OK"
        return 0
    fi
}

MISSING=0
check_var ACCOUNT_ID            || MISSING=$((MISSING+1))
check_var MASTER_ADDRESS        || MISSING=$((MISSING+1))
check_var AGENT_ADDRESS         || MISSING=$((MISSING+1))
check_var KEEPER_ADDRESS        || MISSING=$((MISSING+1))
check_var SAFE_ADDRESS          || MISSING=$((MISSING+1))
check_var PRIVATE_KEY           || MISSING=$((MISSING+1))
check_var MAINNET_RPC_URL       || MISSING=$((MISSING+1))
check_var ETHERSCAN_API_KEY     || MISSING=$((MISSING+1))
check_var WETH_LIQUIDITY_AMOUNT || MISSING=$((MISSING+1))

if (( MISSING > 0 )); then
    echo ""
    echo "FAIL: $MISSING required variables missing or unfilled."
    exit 1
fi

# ============================================================
# 2. Address format validation (regex only — no value printed)
# ============================================================
echo ""
echo "=== address format ==="
addr_re='^0x[a-fA-F0-9]{40}$'
check_addr() {
    local name=$1
    local val=${!name}
    if [[ "$val" =~ $addr_re ]]; then
        echo "  $name             valid Ethereum address format"
    else
        echo "  $name             INVALID format"
        return 1
    fi
}

check_addr MASTER_ADDRESS  || MISSING=$((MISSING+1))
check_addr AGENT_ADDRESS   || MISSING=$((MISSING+1))
check_addr KEEPER_ADDRESS  || MISSING=$((MISSING+1))
check_addr SAFE_ADDRESS    || MISSING=$((MISSING+1))

# ============================================================
# 3. Known-value sanity (does NOT print secrets)
# ============================================================
echo ""
echo "=== known values match ==="
if [[ "$ACCOUNT_ID" == "<AWS_ACCOUNT_ID>" ]]; then
    echo "  ACCOUNT_ID matches expected: OK"
else
    echo "  ACCOUNT_ID DOES NOT MATCH expected (<AWS_ACCOUNT_ID>)"
fi

if [[ "$MASTER_ADDRESS" == "0x0000000000000000000000000000000000000000" ]]; then
    echo "  MASTER_ADDRESS matches KMS-derived: OK"
else
    echo "  MASTER_ADDRESS DOES NOT MATCH expected KMS-derived value"
fi

if [[ "$AGENT_ADDRESS" == "0x0000000000000000000000000000000000000000" ]]; then
    echo "  AGENT_ADDRESS matches KMS-derived: OK"
else
    echo "  AGENT_ADDRESS DOES NOT MATCH expected"
fi

if [[ "$KEEPER_ADDRESS" == "0x0000000000000000000000000000000000000000" ]]; then
    echo "  KEEPER_ADDRESS matches KMS-derived: OK"
else
    echo "  KEEPER_ADDRESS DOES NOT MATCH expected"
fi

if [[ "$SAFE_ADDRESS" == "0x0000000000000000000000000000000000000000" ]]; then
    echo "  SAFE_ADDRESS matches recorded: OK"
else
    echo "  SAFE_ADDRESS DOES NOT MATCH recorded value"
fi

if [[ "$WETH_LIQUIDITY_AMOUNT" == "1000000000000000000" ]]; then
    echo "  WETH_LIQUIDITY_AMOUNT = 1 WETH: OK"
else
    echo "  WETH_LIQUIDITY_AMOUNT is $WETH_LIQUIDITY_AMOUNT (expected 1000000000000000000 = 1 WETH)"
fi

# ============================================================
# 4. RPC reachability (only checks chainId, doesn't print URL)
# ============================================================
echo ""
echo "=== RPC reachability ==="
if command -v cast &>/dev/null; then
    chainid=$(cast chain-id --rpc-url "$MAINNET_RPC_URL" 2>/dev/null || echo "FAIL")
    if [[ "$chainid" == "1" ]]; then
        echo "  MAINNET_RPC_URL reaches Ethereum mainnet (chainId=1): OK"
    else
        echo "  MAINNET_RPC_URL FAILED to return chainId=1 (got: $chainid)"
    fi
else
    echo "  cast not installed; skipping RPC check"
fi

# ============================================================
# 5. Deployer EOA balance check
# ============================================================
echo ""
echo "=== deployer EOA balances ==="
if command -v cast &>/dev/null && [[ "$PRIVATE_KEY" != "0x..." ]]; then
    deployer_addr=$(cast wallet address "$PRIVATE_KEY" 2>/dev/null || echo "FAIL")
    if [[ "$deployer_addr" == "FAIL" ]]; then
        echo "  PRIVATE_KEY is malformed"
    else
        # show only the truncated address for confirmation
        short="${deployer_addr:0:6}...${deployer_addr: -4}"
        echo "  Deployer address: $short (truncated)"
        eth_bal=$(cast balance "$deployer_addr" --rpc-url "$MAINNET_RPC_URL" 2>/dev/null | head -c 30)
        echo "  ETH balance (raw wei): $eth_bal"
        echo "  → need at least 0.5 ETH (= 500000000000000000) for deploy gas"

        WETH=0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2
        weth_bal=$(cast call $WETH "balanceOf(address)(uint256)" "$deployer_addr" --rpc-url "$MAINNET_RPC_URL" 2>/dev/null | head -c 30)
        echo "  WETH balance (raw wei): $weth_bal"
        echo "  → need at least 1 WETH (= 1000000000000000000) for liquidity"
    fi
else
    echo "  cast not installed or PRIVATE_KEY placeholder; skipping"
fi

# ============================================================
# 6. Safe contract existence check
# ============================================================
echo ""
echo "=== Safe contract verification ==="
if command -v cast &>/dev/null; then
    code=$(cast code "$SAFE_ADDRESS" --rpc-url "$MAINNET_RPC_URL" 2>/dev/null)
    if [[ "$code" == "0x" || -z "$code" ]]; then
        echo "  Safe address has NO bytecode on mainnet — NOT a deployed contract"
    else
        len=${#code}
        echo "  Safe address has bytecode (length $len chars): OK"
    fi
fi

echo ""
echo "=== DONE ==="
echo "If everything above shows OK, the .env.deploy is ready."
echo "This output contains zero secrets, only flags."
