# Threat model — $SPCX strategy

Contract-by-contract STRIDE-style threat analysis. Audit reviewers: use this as a hypothesis list to disprove or confirm.

---

## Scope

In scope:
- `contracts/src/SPCXMeme.sol`
- `contracts/src/TreasuryRouter.sol`
- `contracts/src/Distributor.sol`

Out of scope (informational only):
- `executor/` TypeScript bot — operational risk, not contract risk
- Hyperliquid Bridge2 contract — third-party, inherited risk
- Circle CCTP contracts — third-party, inherited risk
- Uniswap V2 — third-party, inherited risk
- AWS KMS — third-party, inherited risk

---

## Actors and trust levels

| Actor | Trust | Capabilities |
|---|---|---|
| Token holders | Untrusted | Buy, sell, transfer SPCXM; claim distributions |
| Public (anyone) | Untrusted | Call `sweepTax`, `executeTaxChange` (after timelock), `sweepExpiredEpoch`, `claim` (with proof), call `TreasuryRouter.sweep` (if keeper authorized — see K-keeper) |
| Keeper bot | Semi-trusted | Call `TreasuryRouter.sweep` (slippage-protected) |
| Safe multisig (2-of-3) | Trusted | Set tax exemptions, set pool, set treasury router, set sweep threshold, pause router & distributor, rescue tokens, publish Merkle roots, propose tax changes |
| Deployer (initial) | One-shot trusted | Initial setup; ownership transferred to Safe immediately |
| Hyperliquid validators | Trusted third party | Process bridge deposits/withdrawals correctly |
| Circle attesters | Trusted third party | Sign CCTP messages |
| Uniswap V2 pool | Trusted third party | Honor swap requests |

---

## SPCXMeme.sol

### S — Spoofing

**Threat:** Malicious address impersonates the treasury router or keeper to extract tax.

**Mitigation:** Address checks via `treasuryRouter` immutable-ish field (settable once by owner via timelock-equivalent process: ownership transferred to Safe). Tax-exempt mapping is owner-gated. Owner is the Safe.

**Residual risk:** If Safe is compromised, attacker could set themselves as `treasuryRouter` and divert tax to themselves on the next sweep. **Mitigation: Safe is 2-of-3. Three independent signers required.**

### T — Tampering

**Threat:** Modifying tax math at runtime.

**Mitigation:** `MAX_TAX_BPS = 1000` constant (immutable in bytecode). `proposeTaxChange` reverts if requested > MAX. 48-hour timelock between propose and execute, during which Safe (or anyone watching events) can react.

**Residual risk:** Safe can propose 10% tax and execute after 48h. By design — this is the published max.

### R — Repudiation

**Threat:** Owner denies having set a tax exemption that was abused.

**Mitigation:** `TaxExemptSet` event emitted on every change. CloudWatch + Etherscan provide on-chain audit trail.

### I — Information disclosure

Not applicable — all state is public by design (ERC-20).

### D — Denial of service

**Threat 1:** Attacker fills the contract with SPCXM via direct transfer to inflate `accumulatedTax` without paying tax.

**Mitigation:** `accumulatedTax` is only incremented inside `_update` when the tax path runs. Direct transfers go to `balanceOf(this)` but don't increment `accumulatedTax`. `sweepTax` transfers exactly `accumulatedTax` — extra balance is left untouched (and stuck; K-03).

**Threat 2:** Attacker repeatedly calls `sweepTax` with 0 tax to grief the network.

**Mitigation:** `SweepDustGuard` reverts if `accumulatedTax < SWEEP_MIN_AMOUNT` (1000 tokens).

**Threat 3:** Anti-MEV max tx blocks legitimate large early buyers.

**Mitigation:** Sunset after 60 minutes. By design — early window is the highest-MEV period.

### E — Elevation of privilege

**Threat 1:** Compromised keeper/EOA calls `setTaxExempt` to exempt itself.

**Mitigation:** `setTaxExempt` is `onlyOwner`. Owner is Safe.

**Threat 2:** Standard `renounceOwnership` is called by a forgetful Safe signer, locking out future tax changes when needed.

**Mitigation:** `renounceOwnership` is `revert`-overridden. Renouncement requires explicit `transferOwnership(address(1))` — a clear intentional act. Future Safe quorum can still call this if they decide.

---

## TreasuryRouter.sol

### S — Spoofing

**Threat:** Attacker sends a malicious token that looks like SPCXM (mimics symbol) and tricks router into swapping it.

**Mitigation:** `spcxToken` is immutable, set at deploy. Router only ever swaps `spcxToken` via the hardcoded path `[spcxToken, weth, usdc]`. Any other ERC-20 sent here is untouchable except via `rescue` (Safe).

### T — Tampering

**Threat 1:** Sandwich attack on `sweep()`.

**Mitigation (layered):**
- TWAP sanity check requires 60s minimum window, attacker must hold price across blocks
- `maxSlippageBps` ceiling (15% hard cap; default 5%)
- `enforcedMin` based on `getAmountsOut` plus current pool reserves
- Caller-provided `minUsdcOut` adds explicit slippage tolerance
- Keeper calls via Flashbots Protect RPC → tx not in public mempool → can't be sandwiched

**Residual risk:** A multi-block sustained manipulation by an attacker with ≥30% of LP can still cost us up to `maxSlippageBps`. Acceptable.

**Threat 2:** Owner sets `maxSlippageBps` to ceiling and slowly drains via sweeps.

**Mitigation:** Safe is trusted (2-of-3). `maxSlippageBps` capped at 1500 (15%). Tax accumulates fast enough that this attack pays poorly.

### R — Repudiation

Events on every state change. CCTP nonce returned and logged.

### I — Information disclosure

Not applicable.

### D — Denial of service

**Threat 1:** Pool runs out of liquidity → swap reverts → tax can't be processed.

**Mitigation:** Safe pauses router; tax accumulates in token contract; later, Safe rescues SPCXM tokens manually if LP is gone. Documented in K-05.

**Threat 2:** CCTP TokenMessenger pauses or migrates.

**Mitigation:** `cctpTokenMessenger` is immutable in this version. **For a migration, redeploy** TreasuryRouter, transfer SPCXM tokens via rescue, update token's `treasuryRouter` field via Safe. Documented in RUNBOOK.md.

**Threat 3:** Sweep deadline expires before tx mines.

**Mitigation:** `swapDeadline` is caller-provided; keeper bot uses `now + 600`.

### E — Elevation of privilege

**Threat:** Compromised keeper drains funds via slippage.

**Mitigation:** `MAX_SLIPPAGE_CEILING_BPS = 1500` bytecode constant. Per-sweep max loss is 15% of sweep size, not total treasury. Keeper rotation via Safe.

---

## Distributor.sol

### S — Spoofing

**Threat:** Attacker claims for an address they don't own.

**Mitigation:** `claim` transfers to `account` parameter, which is part of the leaf. If `msg.sender != account`, the claim still goes to `account` — anyone can pay gas to deliver someone else's claim. This is fine (matches OpenZeppelin's MerkleDistributor convention).

**Threat:** Attacker fabricates a leaf.

**Mitigation:** Merkle proof verification against published root. Root is set by Safe via `createEpoch`, which requires the contract balance to match the allocation. If a Safe published a malicious root, the worst case is allocations are off — but the total funded amount is bounded by the contract's balance, so total claimable can't exceed available USDC.

### T — Tampering

**Threat:** Safe publishes a root that doesn't match the off-chain generator's output.

**Mitigation:** The off-chain generator is open-source (`executor/src/merkle/generator.ts`) and deterministic given inputs. Holders can recompute and verify. **Reputational risk only** — funds are bounded by what Safe deposits.

### R — Repudiation

Events on every epoch creation, claim, sweep, treasury return change.

### I — Information disclosure

Snapshot leaks holder balances at a specific block. By design (ERC-20 balances are public).

### D — Denial of service

**Threat 1:** Attacker spams `claim` with invalid proofs to waste gas.

**Mitigation:** Reverts cost the attacker their gas; we lose nothing.

**Threat 2:** Many small holders create many leaves → expensive epoch tree.

**Mitigation:** `MIN_CLAIM_DUST_USDC = 100_000` (0.10 USDC) on-chain check; off-chain generator filters wallets below `minBalanceBpsOfSupply` (default 0.01% supply).

**Threat 3:** `_outstanding` loops over all epochs → grows over time.

**Mitigation:** Acceptable up to several hundred epochs. After ~500 epochs (10 years weekly), a refactor to per-epoch tracking would be warranted. Out of scope for v1.

### E — Elevation of privilege

**Threat:** Owner (Safe) drains USDC via `rescue`.

**Mitigation:** For USDC specifically, `rescue` enforces `amount <= balance - outstanding`. Outstanding USDC for active epochs cannot be touched. Other tokens have no reservation (acceptable — they shouldn't be there).

---

## Cross-contract / system-level threats

### Bridge race condition

**Threat:** CCTP attestation succeeds, but USDC arrives on Arbitrum and someone front-runs `Bridge2.deposit` to deposit on behalf of a different user.

**Mitigation:** CCTP `mintRecipient` is set at burn time to the master EOA. Only the master EOA receives the USDC mint on Arbitrum. Bridge2 deposits are called from the same master EOA. No race.

### Position liquidation cascade

**Threat:** SPCX-PERP cascades, liquidates our position. Tax continues flowing to a margin-depleted account.

**Mitigation:**
- Stop-loss at -10% off entry (off-chain, KMS-signed)
- Circuit breaker on oracle vs external price divergence (off-chain)
- Even if liquidation happens, new tax sweeps continue and rebuild the position. **The token does not fail.**
- Frontend discloses this risk explicitly (disclaimer #2).

### Multisig compromise

**Threat:** 2 of 3 Safe signers compromised → attacker controls all admin operations.

**Mitigation:** **No bytecode mitigation.** This is a key custody concern. The project lead chooses signers carefully; hardware wallets recommended for all signers; geographically distributed; no shared device.

### Hyperliquid validator censorship

**Threat:** HL validators refuse to credit our deposit or honor our withdraw.

**Mitigation:** Out of our control. Inherited from using HL. Documented in disclaimer.

### Frontend compromise

**Threat:** Attacker compromises Vercel deployment or DNS, serves a malicious frontend that tricks users into approving a draining contract.

**Mitigation:** Contracts cannot be modified by frontend. Worst case: users approve unlimited spend on the malicious contract — same risk as any web3 frontend. Vercel deployment locked to the project lead; recommend GitHub repo public so users can self-host.

---

## STRIDE summary table

| Threat category | SPCXMeme | TreasuryRouter | Distributor |
|---|---|---|---|
| Spoofing | Address checks + immutable fields + Safe-gated mutators | Immutable contract refs | Merkle proof + leaf encoding |
| Tampering | Tax timelock 48h, hard cap 10% | TWAP + slippage ceiling + Flashbots | Root publishing by Safe, off-chain verifiable |
| Repudiation | Events on every state change | Events | Events |
| Information disclosure | N/A (public ERC-20) | N/A | N/A |
| Denial of service | Dust guard, anti-MEV sunset | Pause + threshold + rescue | Dust guard, per-epoch claims, OZ MerkleProof |
| Elevation of privilege | Ownable2Step → Safe, no renounce-by-accident | Ownable2Step → Safe, max slippage hard cap | Ownable2Step → Safe, USDC rescue reservation |

---

## Severity rubric used here

- **Critical**: direct loss of >10% treasury or token bricked
- **High**: loss of 1-10% treasury, or functionality requiring redeploy
- **Medium**: gas griefing, UX degradation, or recoverable misbehavior
- **Low**: code smell, doc gaps, gas optimization
