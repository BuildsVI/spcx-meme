# spcx-meme / executor

TypeScript Node 20+ service that:

1. **Bridges USDC** L1 → Arbitrum → Hyperliquid (via Circle CCTP + Bridge2)
2. **Manages a long SPCX-PERP position** on Hyperliquid (5x target leverage, stop-loss, TP ladder)
3. **Keeps tax flowing** by triggering `SPCXMeme.sweepTax` + `TreasuryRouter.sweep` at thresholds
4. **Generates Merkle epochs** for the Distributor
5. **Exposes a public read-only API** for the transparency dashboard

All signing happens via **AWS KMS**. No private keys ever live in process memory, on disk, in env vars, in logs, or in backups.

## Architecture

```
                            ┌──────────────────────────┐
                            │     AWS KMS (HSM)         │
                            │  ┌────┐ ┌────┐ ┌────┐    │
                            │  │mast│ │agnt│ │keep│    │
                            │  └─┬──┘ └─┬──┘ └─┬──┘    │
                            └────┼──────┼──────┼──────┘
                                 │      │      │
                  ┌──────────────┴──────┴──────┴──────────────┐
                  │            Executor (Node)                 │
                  │                                            │
                  │  BridgeOrchestrator      PositionManager   │
                  │  Keeper                  TelemetryServer   │
                  │  MerkleGenerator                           │
                  └──────────────────────────────────────────-─┘
                       │              │                │
                       │              │                │
                  Ethereum L1     Arbitrum          Hyperliquid
                  (sweep)         (bridge)          (trade)
```

## Components

| Module | Purpose |
|---|---|
| `kms/signer.ts` | viem-compatible `LocalAccount` backed by AWS KMS. Signs digests in HSM. |
| `hyperliquid/client.ts` | Wraps `@nktkas/hyperliquid` with master+agent KMS signers and telemetry |
| `hyperliquid/position-manager.ts` | State machine: open → scale → TP ladder → stop-loss → circuit-breaker |
| `hyperliquid/external-price-feed.ts` | Polygon.io adapter for SPCX external sanity oracle |
| `bridge/orchestrator.ts` | 4-stage CCTP burn-attest-receive-deposit pipeline |
| `keeper/keeper.ts` | Polls `accumulatedTax`; triggers sweeps via Flashbots Protect |
| `merkle/generator.ts` | Pro-rata epoch tree generator with double-keccak leaf encoding |
| `telemetry/recorder.ts` | Append-only action log (JSON files, IPFS-pinnable) |
| `telemetry/server.ts` | Fastify HTTP read API for the public dashboard |
| `config/schema.ts` | Zod-validated config schema |
| `index.ts` | Composition root |

## Prerequisites

- Node 20+, pnpm 9+
- An AWS account with KMS enabled (see `/infra/terraform`)
- Polygon.io API key (free tier OK for SPCX snapshots)
- Mainnet + Arbitrum RPC endpoints (Alchemy / QuickNode / your own)
- A Flashbots Protect RPC URL (`https://rpc.flashbots.net/fast`)

## Setup (the project lead local)

```bash
# 1. Provision KMS keys via Terraform
cd ../infra/terraform
terraform init
terraform apply \
  -var="account_id=$YOUR_AWS_ACCOUNT_ID" \
  -var="executor_role_principal=arn:aws:iam::$YOUR_AWS_ACCOUNT_ID:role/spcx-executor-role" \
  -var="admin_role_arn=arn:aws:iam::$YOUR_AWS_ACCOUNT_ID:role/protocol-admin" \
  -var="alarm_sns_topic_arn=arn:aws:sns:us-east-1:$YOUR_AWS_ACCOUNT_ID:spcx-alarms"

# 2. Note the output KMS key IDs and put them in config.json
cp executor/config/config.example.json executor/config/config.json
# edit config.json with your values

# 3. Install + build
cd executor
pnpm install
pnpm build

# 4. Approve the agent wallet from master (one-time setup)
pnpm run approve-agent

# 5. Run in testnet mode first
HYPERLIQUID_ENV=testnet pnpm start
```

## Testnet integration test

Hyperliquid runs a testnet at `https://api.hyperliquid-testnet.xyz`. To paper-trade end-to-end:

```bash
TESTNET=true pnpm test:testnet
```

This sets up:
- Two ephemeral KMS keys (or you can use a local viem account for testnet only)
- Funds the master with USDC on Arb Sepolia
- Bridges to HL testnet
- Opens a small long
- Stops loss + closes

Each step is asserted with deep validation.

## Operations

### Pausing the executor
```bash
# stop the container; bridge orchestrator finishes in-flight messages then exits
docker compose down executor
```

### Rotating the agent key (every 30 days)
```bash
pnpm tsx src/scripts/rotate-agent.ts
# generates new KMS key, approveAgent from master, swaps config
```

### Manual emergency close
If circuit breaker doesn't fire but you want to close anyway:
```bash
pnpm tsx src/scripts/emergency-close.ts --fraction 1.0
# signs from agent KMS, closes position immediately at IOC market
```

### Withdrawing manually from HL
If KMS or executor is compromised, you can withdraw directly from AWS console:
1. Log into AWS as `protocol-admin`
2. Use `aws-cli` with `--profile protocol-admin` to call `kms:Sign` on the master key
3. Build a Hyperliquid withdraw EIP-712 message offline
4. Sign it with KMS
5. Submit via `curl` to HL exchange API



## Security model

| Risk | Mitigation |
|---|---|
| KMS key exfiltration | Impossible by design — HSM-bound, FIPS 140-2 L2/3 |
| KMS account compromise (IAM creds stolen) | MFA on `protocol-admin` role; CloudTrail alarms on `kms:ScheduleKeyDeletion` |
| Executor process compromise (RCE) | IAM role on the task can ONLY `kms:Sign`, not delete/disable; attacker can trade but cannot withdraw |
| Network egress to malicious endpoint | Executor only talks to: 4 RPC URLs (config), Hyperliquid API, Polygon API, Circle Iris. Lock down via security group |
| Bug in our position-manager logic | Circuit breaker + max divergence + stop-loss are belt-and-suspenders |
| Hyperliquid validator collusion | Inherited trust assumption from using HL at all; can't fully mitigate |

## Code vs operations

| In this repo | Done by the operator |
|---|---|
| All code in `src/`, `Dockerfile`, `package.json`, `tsconfig.json` | Provisioning AWS account, applying Terraform |
| Terraform module in `/infra/terraform` | `terraform apply` with your creds |
| Setup script for KMS address derivation | Run setup script with your creds |
| `approveAgent` script | Execute with your master KMS access |
| Tests against HL testnet | Run tests with your testnet funded master |
| Runbook + monitoring config | Add your phone/email/Slack to alarm subscriptions |
| — | Sign every mainnet deployment + every approveAgent + first manual deposit |

## Roadmap

- [x] KMS signer
- [x] Hyperliquid client
- [x] Position manager
- [x] Bridge orchestrator
- [x] Keeper
- [x] Merkle generator
- [x] Telemetry recorder + server
- [x] Config schema
- [x] Dockerfile + Terraform
- [ ] Testnet integration test (Phase 2.5 — to be written after the project lead testnet env ready)
- [ ] Emergency scripts (rotate-agent, emergency-close)
- [ ] Withdraw orchestrator (HL → CCTP → Distributor)
- [ ] IPFS pin job (Phase 3)
