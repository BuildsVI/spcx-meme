# spcx-meme — $SPCX strategy

A tax token on Ethereum L1 whose buy/sell tax (8%/8%) is automatically routed to a 5x long position on SPCX-PERP on Hyperliquid via TradeXYZ. Realized profits are distributed pro-rata to holders via weekly Merkle snapshots.

**Status:** Phase 1 + Phase 2 + Phase 3 + Phase 4 docs complete. Awaiting external audit and AWS provisioning before mainnet deploy.

## Disclaimers (enforced pre-purchase in frontend)

- This token is NOT SpaceX stock. No equity, no economic rights, no votes.
- Treasury runs a leveraged perp position on Hyperliquid. It can be liquidated. Token value can go to zero independent of SPCX price.
- Tax 8% buy / 8% sell + slippage. ~16% round-trip cost.
- Contracts not third-party audited.
- Do not participate if you reside in a jurisdiction where synthetic exposure to US securities is restricted.

## Architecture (corrected — no BridgeForwarder)

```
┌────────────────────────────────────────────────────────────────────┐
│  Ethereum L1                                                        │
│                                                                     │
│  ┌──────────────┐    tax    ┌───────────────────┐                  │
│  │ SPCXMeme.sol │──────────▶│ TreasuryRouter.sol│                  │
│  │  (ERC-20)    │ sweepTax  │ swap + CCTP burn  │                  │
│  └──────┬───────┘           └────────┬──────────┘                  │
│         │ buy/sell                   │ swap → USDC on Uniswap V2    │
│         ▼                            │ TWAP + Flashbots Protect     │
│  ┌──────────────┐                    ▼                              │
│  │ Uniswap V2   │           ┌────────────────────┐                  │
│  │ WETH/SPCXS   │           │  Circle CCTP V2    │                  │
│  │   LP (locked)│           │  TokenMessenger    │                  │
│  └──────────────┘           └────────┬───────────┘                  │
│                                      │ MessageSent event            │
│                                      │ ↓ Circle attestation ~15min  │
└──────────────────────────────────────┼─────────────────────────────┘
                                       │
┌──────────────────────────────────────┼─────────────────────────────┐
│  Arbitrum One                        ▼                              │
│                             ┌────────────────────┐                  │
│                             │ MessageTransmitter │                  │
│                             │ receiveMessage()   │                  │
│                             └────────┬───────────┘                  │
│                                      │ mints native USDC            │
│                                      ▼                              │
│                             ┌────────────────────┐                  │
│                             │  Master EOA        │  (KMS-backed)    │
│                             │  approves + calls  │                  │
│                             │  Bridge2.deposit() │                  │
│                             └────────┬───────────┘                  │
└──────────────────────────────────────┼─────────────────────────────┘
                                       │
┌──────────────────────────────────────┼─────────────────────────────┐
│  Hyperliquid HyperCore               ▼                              │
│                             ┌────────────────────┐                  │
│                             │  Master account    │                  │
│                             │  USDC balance      │                  │
│                             └────────┬───────────┘                  │
│                                      │ approveAgent (one-time)      │
│                                      ▼                              │
│                             ┌────────────────────┐                  │
│                             │  Agent (KMS)       │  trade only      │
│                             │  cannot withdraw   │                  │
│                             └────────┬───────────┘                  │
│                                      │ open / scale long            │
│                                      ▼                              │
│                             ┌────────────────────┐                  │
│                             │  SPCX-PERP 5x long │                  │
│                             │  TP ladder + SL    │                  │
│                             └────────┬───────────┘                  │
│                                      │ realized PnL → withdraw      │
└──────────────────────────────────────┼─────────────────────────────┘
                                       │
                       (CCTP reverse: HL → Arb → L1)
                                       │
┌──────────────────────────────────────┼─────────────────────────────┐
│  Ethereum L1                         ▼                              │
│                             ┌────────────────────┐                  │
│                             │  Distributor.sol   │                  │
│                             │  Merkle epochs     │                  │
│                             │  8-week claim win  │                  │
│                             └────────┬───────────┘                  │
│                                      │ holders claim with proof     │
└─────────────────────────────────────────────────────────────────────┘
```

**Why no BridgeForwarder.sol on Arbitrum:** Hyperliquid Bridge2 credits the calling EVM address as the L1 user. A smart contract has no signing key on HyperCore, so the funds would be lost. The bridge step is therefore off-chain in the executor bot, signed by the master KMS key.

## Documents

| Doc | Purpose | Audience |
|---|---|---|
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | End-to-end system + data flow + diagrams + state machines | Auditors, ops |
| [`docs/THREAT_MODEL.md`](./docs/THREAT_MODEL.md) | STRIDE-style threat enumeration per contract | Auditors |

## Repo layout

```
spcx-meme/
├── contracts/                Solidity 0.8.24+, OZ v5, Foundry
│   ├── src/
│   │   ├── SPCXMeme.sol             ERC-20 + tax + anti-MEV + 48h timelock
│   │   ├── TreasuryRouter.sol       swap + TWAP + CCTP burn
│   │   ├── Distributor.sol          Merkle epochs + anti-sybil + expiry
│   │   └── interfaces/              IUniswapV2, ICCTP, IHyperliquidBridge
│   ├── test/                        unit + fuzz + invariant + fork
│   ├── script/Deploy.s.sol          staged mainnet deploy
│   ├── foundry.toml
│   └── remappings.txt
├── executor/                 TypeScript Hyperliquid bot (KMS-signed)
│   ├── src/
│   │   ├── kms/signer.ts            viem-compatible AWS KMS signer
│   │   ├── hyperliquid/
│   │   │   ├── client.ts            wraps @nktkas/hyperliquid + KMS
│   │   │   ├── position-manager.ts  state machine + TP ladder + SL + breaker
│   │   │   └── external-price-feed.ts Polygon.io adapter
│   │   ├── bridge/orchestrator.ts   4-stage CCTP pipeline
│   │   ├── keeper/keeper.ts         sweepTax + sweep via Flashbots
│   │   ├── merkle/generator.ts      pro-rata tree, double-keccak
│   │   ├── telemetry/               recorder + Fastify HTTP API
│   │   ├── config/schema.ts         Zod validation
│   │   └── scripts/                 approve-agent, derive-kms-addresses, etc.
│   └── Dockerfile
├── frontend/                 Next.js 15 + viem + RainbowKit
│   ├── app/
│   │   ├── page.tsx                 landing (mechanism + trust signals)
│   │   ├── buy/page.tsx             disclaimer-gated buy flow
│   │   ├── transparency/page.tsx    live position + treasury + telemetry
│   │   ├── claim/page.tsx           Merkle claim
│   │   ├── blocked/page.tsx         geo-block landing
│   │   └── providers.tsx            wagmi + RainbowKit + tanstack
│   ├── components/                  DisclaimerModal, Nav, Footer, StatCard
│   ├── lib/                         contracts (ABIs), api (executor client)
│   ├── middleware.ts                edge geo-block (US/SG/CN/KP/OFAC)
│   └── vercel.json
├── infra/
│   └── terraform/                   KMS (master/agent/keeper) + IAM + CloudWatch
└── docs/                            all the above
```

## Build status

| Component | Lines | Compiles | Tests written | Tests verified |
|---|---|---|---|---|
| `contracts/src/*.sol` | ~900 SOL | ✅ via solc 0.8.35 | ✅ unit + fuzz + invariant + fork | ⏳ pending |
| `executor/src/*.ts` | ~1900 TS | n/a (no tsc here) | sketched, integration ⏳ post-KMS | ⏳ post-AWS provision |
| `frontend/app/*.tsx` | ~900 TS | n/a (no Next here) | n/a | ⏳ post-deploy env vars |
| `infra/terraform/*.tf` | ~150 | n/a | n/a | ⏳ the project lead applies with own creds |

## Status by phase

| Phase | Status |
|---|---|
| **0** — Research + decisions | ✅ Sign-offs: V2 over V3, KMS-master, 5x leverage, 8% tax, $SPCX strategy / SPCXS symbol |
| **1** — Contracts + tests | ✅ 3 contracts compile clean. Foundry tests written. Static analysis pending. |
| **2** — Off-chain executor | ✅ Full implementation. KMS-bound. Testnet integration pending the project lead KMS provision. |
| **3** — Frontend | ✅ Next.js 15 + disclaimer gate + transparency + claim + geo-block. |
| **4** — Deploy plan + runbook | ✅ Forge staged deploy script. |
| **5** — Initial position (paper trade) | ⏳ Post-deploy: $1k seed at 2x → validate end-to-end → scale to 5x. |

## What's needed before mainnet deploy

1. External audit sign-off
2. The project lead finishes AWS provisioning (KMS keys + IAM + ECS) — script + Terraform ready
3. The project lead provides the 3 KMS-derived Ethereum addresses (master, agent, keeper)
4. The project lead provides the Safe address (2-of-3, signers confirmed)
5. The project lead funds the deployer EOA with ETH + WETH for LP seed
6. Counsel review of disclaimers + geo-block (recommended but not deploy-blocking)

## Build & test

```bash
# contracts
cd contracts
forge install --no-commit foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v5.1.0
forge build && forge test -vvv
forge test --match-contract Fork --fork-url $MAINNET_RPC_URL --fork-block-number 22000000
forge snapshot
slither . && aderyn .

# executor
cd executor && pnpm install && pnpm build && pnpm test
# integration tests require AWS KMS provisioned:
TESTNET=true pnpm test:testnet

# frontend
cd frontend && pnpm install
cp .env.example .env.local  # fill in
pnpm dev
```

## Mainnet addresses

Not included in this repository.

## License

- `contracts/`: MIT
- `executor/`, `frontend/`, `infra/`: AGPL-3.0 (forks must publish source)
- `docs/`: CC-BY-4.0

## Roles

- **The project lead** — project lead, operator, signer
- **External auditor** — independent review
