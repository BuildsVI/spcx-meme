# Architecture — $SPCX strategy

End-to-end system architecture. Read this first if you're auditing or operating.

---

## System diagram

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                          ETHEREUM MAINNET (L1)                                │
│                                                                               │
│   ┌────────────────┐       buy/sell tax (8%)      ┌─────────────────────┐   │
│   │  Uniswap V2    │◀──────────────────────────────│   SPCXMeme.sol       │   │
│   │  WETH/SPCXS    │       transfer to             │   ERC-20 + tax       │   │
│   │  pair (locked) │       address(this)           │   anti-MEV (60min)   │   │
│   └────────────────┘                                │   timelock 48h       │   │
│           ▲                                         │   ownership: Safe    │   │
│           │                                         └──────────┬──────────┘   │
│           │ swap SPCXM→WETH→USDC                              │              │
│           │                                                   │ sweepTax()   │
│           │                                                   ▼              │
│   ┌────────────────────┐    forceApprove        ┌──────────────────────────┐ │
│   │   USDC (native)    │◀──────────────────────│  TreasuryRouter.sol      │ │
│   │   $ ~ tax volume   │    swap on V2         │  swap + slippage guard   │ │
│   └────────────────────┘                        │  TWAP sanity            │ │
│           │                                     │  Flashbots Protect       │ │
│           │ depositForBurn                      │  ownership: Safe         │ │
│           ▼                                     └──────────────────────────┘ │
│   ┌────────────────────┐                                                     │
│   │  CCTP V2           │                                                     │
│   │  TokenMessenger    │   emits MessageSent                                 │
│   │  0x28b5a0…         │                                                     │
│   └─────────┬──────────┘                                                     │
│             │                                                                 │
│             │            ┌──────────────────────────┐                         │
│             │            │   Distributor.sol         │                         │
│             │            │   Merkle epochs           │                         │
│             │            │   8wk expiry              │                         │
│             │            │   ownership: Safe         │                         │
│             │            └──────────▲───────────────┘                         │
│             │                       │                                         │
│             │                       │ USDC refunds from HL withdraw            │
└─────────────┼───────────────────────┼─────────────────────────────────────────┘
              │                       │
              │ Circle attestation    │
              │ (~13-20 min)          │
              │                       │
┌─────────────┼───────────────────────┼─────────────────────────────────────────┐
│             │       ARBITRUM ONE    │                                         │
│             ▼                       │                                         │
│   ┌────────────────────┐            │                                         │
│   │ MessageTransmitter │            │                                         │
│   │ receiveMessage()   │            │                                         │
│   │ (called by relayer)│            │                                         │
│   └─────────┬──────────┘            │                                         │
│             │                       │                                         │
│             │ mints native USDC     │                                         │
│             ▼                       │                                         │
│   ┌────────────────────┐            │                                         │
│   │  Master EOA        │            │                                         │
│   │  (KMS-backed)      │            │                                         │
│   │  USDC balance      │            │                                         │
│   └─────────┬──────────┘            │                                         │
│             │                       │                                         │
│             │ Bridge2.deposit       │ CCTP burn (HL→Arb→L1)                   │
│             ▼                       ▲                                         │
│   ┌────────────────────┐            │                                         │
│   │ HL Bridge2         │            │                                         │
│   │ 0x2df1c5…          │            │                                         │
│   └─────────┬──────────┘            │                                         │
└─────────────┼───────────────────────┼─────────────────────────────────────────┘
              │                       │
              │ ≤ 1 min               │
              ▼                       │
┌─────────────────────────────────────┼─────────────────────────────────────────┐
│           HYPERLIQUID HYPERCORE (L1)│                                         │
│                                     │                                         │
│   ┌────────────────────┐            │                                         │
│   │  Master account    │  credit    │                                         │
│   │  USDC balance      │            │                                         │
│   └─────────┬──────────┘            │                                         │
│             │ approveAgent          │                                         │
│             ▼                       │                                         │
│   ┌────────────────────┐            │                                         │
│   │  Agent wallet      │            │                                         │
│   │  trade auth only   │            │                                         │
│   └─────────┬──────────┘            │                                         │
│             │ open / scale long      │                                         │
│             ▼                       │ withdraw realized PnL                   │
│   ┌────────────────────┐            │                                         │
│   │  SPCX-PERP 5x long │────────────┘                                         │
│   │  stop -10%, TP lad │                                                      │
│   │  managed by bot    │                                                      │
│   └────────────────────┘                                                      │
└──────────────────────────────────────────────────────────────────────────────┘

                                            ┌──────────────────────────────┐
                                            │  EXECUTOR BOT (ECS Fargate)   │
                                            │  - KMS-signed: master+agent   │
                                            │  - Bridge orchestrator (4-stg)│
                                            │  - Position manager (state mc)│
                                            │  - Keeper (sweepTax+sweep)    │
                                            │  - Merkle generator            │
                                            │  - Telemetry HTTP API          │
                                            └──────────────────────────────┘
```

---

## Component map

### On-chain (3 contracts, audited)

| Contract | Network | Purpose | Bytecode size |
|---|---|---|---|
| `SPCXMeme.sol` | Ethereum L1 | ERC-20 with 8% tax routed to TreasuryRouter | 9.5 KB |
| `TreasuryRouter.sol` | Ethereum L1 | Swaps tax to USDC; CCTP burn to Arbitrum | 10.0 KB |
| `Distributor.sol` | Ethereum L1 | Merkle-tree pro-rata weekly distributions | 7.1 KB |

### Off-chain (TypeScript, ~1900 LOC)

| Module | Purpose |
|---|---|
| `kms/signer.ts` | viem `LocalAccount` backed by AWS KMS HSM |
| `hyperliquid/client.ts` | Wraps `@nktkas/hyperliquid` with master+agent KMS signers |
| `hyperliquid/position-manager.ts` | State machine: OPEN ↔ SCALE ↔ TP-ladder ↔ PAUSED |
| `hyperliquid/external-price-feed.ts` | Polygon.io adapter for circuit breaker |
| `bridge/orchestrator.ts` | 4-stage CCTP burn → attest → receive → deposit pipeline |
| `keeper/keeper.ts` | Polls `accumulatedTax`; triggers sweeps via Flashbots Protect |
| `merkle/generator.ts` | Holder snapshot → pro-rata tree with double-keccak |
| `telemetry/server.ts` | Fastify HTTP read API for transparency dashboard |

### Infra

| Component | Provider | Purpose |
|---|---|---|
| KMS master key | AWS | Deposits, withdraws, approveAgent (HSM-bound) |
| KMS agent key | AWS | HL trade signing (HSM-bound) |
| KMS keeper key | AWS | Eth keeper tx signing (HSM-bound) |
| ECS Fargate | AWS | Runs the executor container |
| CloudWatch | AWS | Alerts on anomalous signing patterns |
| Vercel | Vercel | Frontend hosting + edge geo-block |
| Gnosis Safe (2-of-3) | Ethereum | Owns SPCXMeme, TreasuryRouter, Distributor |
| Team Finance | Ethereum | LP token lock (90 days) |

---

## Data flow — happy path

### Tax → trade
1. **Buy.** User swaps WETH → SPCXM on Uniswap V2 router. Router calls `pair.swap()` → pair calls `SPCXMeme._update(pair, user, amount)`. SPCXMeme deducts 8% to itself, transfers 92% to user. `accumulatedTax` increases.
2. **Sweep tax (token).** Keeper bot polls; when `accumulatedTax >= tokenSweepThreshold`, calls `SPCXMeme.sweepTax()` (anyone-callable). Tokens move from SPCXMeme to TreasuryRouter. `accumulatedTax` resets to 0.
3. **Sweep router.** Keeper polls TreasuryRouter's SPCXM balance; when `expectedUsdc >= sweepThresholdUsdc`, calls `TreasuryRouter.sweep(minUsdcOut, deadline)` via Flashbots Protect RPC. TWAP sanity passes; swap path `SPCXM → WETH → USDC` executes; CCTP `depositForBurn(USDC, ARBITRUM=3, masterEoa, USDC_TOKEN)` fires.
4. **Attest.** Bridge orchestrator polls Circle Iris API for attestation on the burn tx. ~13-20 min later, attestation ready.
5. **Receive on Arb.** Bridge orchestrator calls `MessageTransmitter.receiveMessage(msg, attestation)` on Arbitrum from relayer KMS wallet. Native USDC mints to master EOA on Arbitrum.
6. **Bridge to HL.** Bridge orchestrator signs `USDC.approve(Bridge2, amount)` + `Bridge2.deposit(amount)` from master KMS. <1 min later, HL credits master HyperCore L1 user.
7. **Open/scale long.** Position manager ticks every 30s; sees free USDC > minScaleUpUsdc; signs IOC limit order via agent KMS at mark + slippage. Position opens or grows.

### TP rung → distribution
1. **TP triggers.** Position manager sees `(mark - entry) / entry >= 0.20`; signs IOC close 25% of position via agent KMS. Realized PnL credited to free USDC on HL.
2. **Withdraw.** Position manager sees free USDC > 2× buffer; signs `withdraw` via master KMS. HL validators co-sign; USDC released on Arbitrum to master EOA.
3. **CCTP reverse.** Bridge orchestrator (reverse direction; not yet implemented in v1) burns USDC on Arbitrum, mints on L1, sends to Distributor.
4. **Merkle generation.** Off-chain weekly job snapshots SPCXMeme balances at block N (eligibility = ≥0.01% supply). Computes pro-rata Merkle tree.
5. **Root publishing.** Safe calls `Distributor.createEpoch(merkleRoot, totalAllocated)` after confirming USDC balance.
6. **Claim.** Holders go to `/claim`, get their proof, sign `Distributor.claim(...)`. USDC transferred.

---

## Key custody model

3 distinct keys, all in AWS KMS HSM, all separately signed:

| Key | Use | Compromise impact |
|---|---|---|
| **Master** | Deposits to HL Bridge2, withdrawals from HL, `approveAgent` rotations | Full HL account control |
| **Agent** | Open/close positions, set leverage, cancel orders | Trade only — cannot withdraw |
| **Keeper** | Call `SPCXMeme.sweepTax`, `TreasuryRouter.sweep` (slippage-protected) | Bounded by slippage ceiling per sweep |

All 3 keys live in KMS, never in process memory in plaintext. CloudTrail logs every `Sign` operation. IAM role on the executor permits only `kms:Sign` + `kms:GetPublicKey` — cannot delete or extract.

---

## State machine — Position Manager

```
                  ┌──────────┐
                  │   FLAT   │
                  └────┬─────┘
                       │ free USDC > minScaleUpUsdc
                       │ AND circuit breaker green
                       ▼
                  ┌──────────┐
                  │ OPENING  │ ─── revert ──┐
                  └────┬─────┘              │
                       │ filled              │
                       ▼                     │
                  ┌──────────┐                │
       ┌─────────▶│   OPEN   │◀────tick──────┘
       │          └────┬─────┘
       │               │
       │       ┌───────┼───────┐
       │       │       │       │
       │       ▼       ▼       ▼
       │   scale   TP rung   stop-loss
       │   (new    closes    triggers
       │   USDC)   partial   close
       │                       │
       │                       ▼
       │                  ┌─────────┐
       │                  │  FLAT   │
       │                  └─────────┘
       │
       │            ┌───────────────────┐
       └────────────│      PAUSED        │
                    │  (oracle div /     │
                    │   external fail)   │
                    └────────────────────┘
```

Transitions:
- `FLAT → OPEN`: free USDC > min threshold AND circuit breaker green
- `OPEN → OPEN`: scale up on new USDC; TP rungs close partials
- `OPEN → FLAT`: stop-loss or full close
- `* → PAUSED`: circuit breaker trips (oracle/mark vs external feed divergence > maxBps)
- `PAUSED → FLAT`: manual resume via admin script

---

## Bridge orchestrator state machine

Per inbound message:

```
                ┌──────────────────────┐
                │ L1 burn detected     │
                │ (logs / backfill)    │
                └─────────┬────────────┘
                          │
                          ▼
                ┌──────────────────────┐  Circle attest
                │   await attestation  │──────────────►  pending forever if Circle down
                └─────────┬────────────┘                  (rare, alarmed)
                          │ attestation ready
                          ▼
                ┌──────────────────────┐
                │  call receiveMessage │  any relayer KMS pays gas
                │  on Arbitrum         │
                └─────────┬────────────┘
                          │ USDC minted on Arb
                          ▼
                ┌──────────────────────┐
                │  approve + deposit   │  master KMS signs
                │  to HL Bridge2       │
                └─────────┬────────────┘
                          │ HL credits master
                          ▼
                ┌──────────────────────┐
                │ telemetry record     │
                │ + remove from queue  │
                └──────────────────────┘
```

Failures at any stage retry with exponential backoff (max 10 min). Telemetry records every attempt.

---

## Why these specific choices

| Choice | Why |
|---|---|
| Uniswap V2 (not V3) | V3 reverts on fee-on-transfer tokens (IIA). V2 has `swapExactTokensForETHSupportingFeeOnTransferTokens`. Universal aggregator support. |
| 8% / 8% tax | The project lead's product decision (Phase 0 round 2). Higher tax = larger treasury position. Trade-off: DexTools "high tax" badge. |
| 5x leverage | TradeXYZ-imposed cap on SPCX-PERP. Verified via UI screenshot. |
| AWS KMS (not Fireblocks) | Sufficient HSM security for this scale; significantly cheaper; simpler IAM model. Fireblocks scales better at higher AUM. |
| Circle CCTP (not LayerZero / Across) | Canonical native USDC path. No wrapped variant risk. Circle is trusted infrastructure layer of USDC. |
| Off-chain bridge (no `BridgeForwarder.sol`) | HL Bridge2 credits the calling EVM address as L1 user. A smart contract has no signing key → funds lost. Verified via Bridge2 source code. |
| 2-of-3 Safe (not 3-of-5) | Balance between liveness and security. 2-of-3 means 1 key can be lost; 2-of-3 still operates. |
| Team Finance for LP lock | Industry standard, well-known UI, simple terms. Unicrypt rebranded to Team Finance in 2024. |
| Merkle for distributions (not on-chain snapshot) | Scales to 100k+ holders. Standard pattern. Generator is open-source. |
| KMS-master (not cold hardware) | HL Bridge2 deposits require automated signing. Hardware wallet would force manual sign per sweep (~daily friction). KMS HSM + MFA + CloudTrail is pragmatic substitute. |
| Foundry (not Hardhat) | Faster tests, native fuzz + invariant, idiomatic in 2026. |
| Solidity ^0.8.24 | Per the project lead spec. Stable, current at deploy. We use cancun evm version. |
| OpenZeppelin v5 | Per the project lead spec. Latest stable. Better Ownable2Step ergonomics. |

---

## What's NOT in the architecture (out of scope for v1)

- L2 deployment (we're L1-only for the token; treasury operations span Arb + HL)
- LayerZero or other generalized messaging (CCTP is enough)
- Automated withdraw orchestrator (HL → Arb → L1 → Distributor) — manual gate in v1
- Insurance fund (no buffer beyond the bot's `bufferFraction`)
- Governance token (the project is treasury-driven, not vote-driven)
- On-chain governance (changes to tax / contracts require Safe quorum, not holder vote)
- Multi-asset treasury (USDC only)
- DEX aggregator integration for the buy path (users go through Uniswap V2 directly)
