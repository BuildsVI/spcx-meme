# spcx-meme / contracts

Solidity 0.8.24+, OpenZeppelin v5, Foundry.

## Contracts

| File | Purpose | Bytecode |
|---|---|---|
| `src/SPCXMeme.sol` | ERC-20 con tax 8/8, anti-MEV, timelock 48h | 9.5 KB |
| `src/TreasuryRouter.sol` | Swap SPCXM → USDC, CCTP burn → Arbitrum | 10.0 KB |
| `src/Distributor.sol` | Merkle epoch claim, anti-sybil, expiry sweep | 7.1 KB |

**Note:** `BridgeForwarder.sol` was DROPPED mid-Phase-1. Hyperliquid Bridge2 credits the EVM address that calls `deposit()`. If that's a smart contract, the corresponding L1 HyperCore user has no signing key, so funds become unrecoverable. The bridge step now lives entirely off-chain in `/executor`, with the master KMS-EOA signing `Bridge2.deposit()`. See `/docs/PHASE_0.md` §7 (updated).

## Setup (local)

This sandbox can't run Foundry, so we set up a minimal `solc-js` compile check. For full testing run locally:

```bash
# install Foundry
curl -L https://foundry.paradigm.xyz | bash
foundryup

# install deps
forge install --no-commit foundry-rs/forge-std
forge install --no-commit OpenZeppelin/openzeppelin-contracts@v5.1.0

# run
forge test -vvv
forge test --match-contract Fork -vvv --fork-url $MAINNET_RPC_URL --fork-block-number 22000000
forge coverage
forge snapshot # gas

# static analysis
pip install slither-analyzer
slither . --filter-paths "node_modules|lib|test"

cargo install aderyn
aderyn .
```

## Sandbox quick check

```bash
npm install   # installs solc + @openzeppelin/contracts via package.json
node compile.js src/SPCXMeme.sol
node compile.js src/TreasuryRouter.sol
node compile.js src/Distributor.sol
```

## Layout

```
contracts/
├── foundry.toml
├── remappings.txt
├── src/
│   ├── SPCXMeme.sol
│   ├── TreasuryRouter.sol
│   ├── Distributor.sol
│   └── interfaces/
│       ├── IUniswapV2.sol
│       ├── ICCTP.sol
│       └── IHyperliquidBridge.sol  (kept for reference; not deployed)
├── test/
│   ├── SPCXMeme.t.sol         # unit + fuzz + invariant
│   ├── Distributor.t.sol      # unit + Merkle proof verification
│   ├── TreasuryRouter.fork.t.sol  # fork test against Eth mainnet
│   └── mocks/
│       └── MockERC20.sol
├── script/                    # (Phase 4)
└── compile.js                 # sandbox solc-js helper, NOT for production
```

## Threat-model highlights (full version in `/docs/THREAT_MODEL.md`)

| Component | Risk | Mitigation |
|---|---|---|
| SPCXMeme | reentrancy via transfer hooks | Plain ERC-20, no ERC777/ERC1363 hooks; `nonReentrant` on `sweepTax` |
| SPCXMeme | tax escalation | `MAX_TAX_BPS = 1000` hard cap; 48h timelock on changes |
| SPCXMeme | admin abuse post-launch | Ownership transferred to Safe; `renounceOwnership` disabled — must transfer to `address(1)` (no acceptor) to permanently lock |
| TreasuryRouter | sandwich on swap | TWAP sanity check + `maxSlippageBps` ceiling + Flashbots Protect RPC for sweep tx |
| TreasuryRouter | wrong CCTP destination | Immutable `destinationForwarder` set at deploy |
| TreasuryRouter | stuck USDC | Safe `rescue()` callable |
| Distributor | double-claim | `BitMaps` per epoch |
| Distributor | underfunded epoch | `createEpoch` requires balance ≥ outstanding + new alloc |
| Distributor | rescue draining active epoch USDC | `rescue` for USDC enforces free balance = total - outstanding |
