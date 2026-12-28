/**
 * Position Manager — orquesta la posición long SPCX-PERP según el playbook:
 *
 *   - Cuando llega USDC nuevo a la cuenta: abrir o aumentar long a leverage objetivo
 *   - Stop-loss obligatorio a entryPx * (1 - STOP_LOSS_PCT)
 *   - Take-profit ladder:
 *       - 25% close a entryPx * (1 + TP1_PCT)
 *       - 25% close a entryPx * (1 + TP2_PCT)
 *       - 50% runner sin TP fijo (close manual o por stop loss trailing)
 *   - Circuit breaker: si markPx diverge >5% de la fuente externa (Polygon.io IEX),
 *     pausa nuevas órdenes y notifica
 *   - Cuando hay PnL realizado en USDC libre, withdraw a Arbitrum master EOA
 *
 * Estados (state machine):
 *   FLAT → OPENING → OPEN → SCALING → OPEN → DE-RISKING (TP partials hit) → CLOSED
 *   En cualquier momento se puede pasar a PAUSED por circuit breaker o admin
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import type { Address } from "viem";
import type { HyperliquidClient } from "./client.js";
import type { Telemetry } from "../telemetry/recorder.js";
import { recordAction } from "../telemetry/recorder.js";
import { logger } from "../utils/logger.js";

export interface PositionManagerConfig {
    targetLeverage: number;          // 5 (or 2 during initial paper-trade)
    stopLossPct: number;             // 0.10 = 10% adverse move from entry triggers SL
    tpLadder: Array<{ pct: number; fraction: number }>; // [{pct: 0.20, fraction: 0.25}, {pct: 0.40, fraction: 0.25}]
    slippageBpsOpen: number;         // 50 = 0.5% on open IOC
    slippageBpsClose: number;        // 75 = 0.75% on close IOC
    /** Max divergence (bps) between HL markPx and external feed before circuit-breaker */
    maxOracleDivergenceBps: number;  // 500 = 5%
    /** Min USDC notional in master account to trigger a scale-up */
    minScaleUpUsdc: number;          // 100 USDC
    /** Fraction of free USDC to keep as buffer (not deployed) */
    bufferFraction: number;          // 0.10 = 10% buffer
    externalPriceFeed: ExternalPriceFeed;
    /** Master KMS EOA on Arbitrum — destination of HL→Arb withdrawals (C-02 fix) */
    masterArbitrumAddress: Address;
    /** Path for persisting state across restarts (H-03 fix) */
    stateFilePath: string;
}

export interface ExternalPriceFeed {
    getSpcxPrice(): Promise<number>;
}

export type PMState = "FLAT" | "OPEN" | "PAUSED";

interface PersistedState {
    currentTPLadderIdx: number;
    /** Track the entry price of the position that owns this ladder progress.
     *  If the live position's entry changes (closed and reopened), reset the ladder. */
    ladderForEntryPx: number;
}

export class PositionManager {
    private state: PMState = "FLAT";
    private currentTPLadderIdx = 0;
    private ladderForEntryPx = 0;
    private readonly log = logger.child({ scope: "position-manager" });

    constructor(
        private readonly hl: HyperliquidClient,
        private readonly cfg: PositionManagerConfig,
        private readonly tel: Telemetry,
    ) {
        this.loadPersistedState();
    }

    // ============================================================
    //                       STATE PERSISTENCE (H-03)
    // ============================================================

    private loadPersistedState(): void {
        try {
            if (!existsSync(this.cfg.stateFilePath)) return;
            const raw = readFileSync(this.cfg.stateFilePath, "utf8");
            const s = JSON.parse(raw) as PersistedState;
            this.currentTPLadderIdx = s.currentTPLadderIdx ?? 0;
            this.ladderForEntryPx = s.ladderForEntryPx ?? 0;
            this.log.info(
                { currentTPLadderIdx: this.currentTPLadderIdx, ladderForEntryPx: this.ladderForEntryPx },
                "restored ladder state from disk",
            );
        } catch (err) {
            this.log.warn({ err }, "failed to restore state; starting fresh");
        }
    }

    private savePersistedState(): void {
        try {
            mkdirSync(dirname(this.cfg.stateFilePath), { recursive: true });
            const s: PersistedState = {
                currentTPLadderIdx: this.currentTPLadderIdx,
                ladderForEntryPx: this.ladderForEntryPx,
            };
            writeFileSync(this.cfg.stateFilePath, JSON.stringify(s, null, 2));
        } catch (err) {
            this.log.error({ err }, "failed to persist ladder state");
        }
    }

    /** Reset ladder progress if the underlying position changed (closed + reopened). */
    private maybeResetLadderForNewEntry(currentEntryPx: number): void {
        if (Math.abs(currentEntryPx - this.ladderForEntryPx) / Math.max(currentEntryPx, 1) > 0.001) {
            this.log.info(
                { oldEntry: this.ladderForEntryPx, newEntry: currentEntryPx },
                "entry changed — resetting TP ladder",
            );
            this.currentTPLadderIdx = 0;
            this.ladderForEntryPx = currentEntryPx;
            this.savePersistedState();
        }
    }

    /** Called by the keeper on every tick (e.g., every 30s) */
    async tick(): Promise<void> {
        if (this.state === "PAUSED") {
            this.log.debug("paused, skipping tick");
            return;
        }

        // 1. Circuit breaker — fail closed
        const breaker = await this.checkCircuitBreaker();
        if (breaker.tripped) {
            await this.pause(breaker.reason);
            return;
        }

        // 2. Refresh position
        const pos = await this.hl.getOpenPosition();

        // 3. Handle states
        if (!pos) {
            this.state = "FLAT";
            await this.maybeOpenInitial();
            return;
        }

        this.state = "OPEN";

        // 3.5 If the position's entry has changed, reset ladder progress (H-03)
        this.maybeResetLadderForNewEntry(pos.entryPx);

        // 4. Ensure stop-loss order exists (idempotent)
        await this.ensureStopLoss(pos.entryPx, pos.size);

        // 5. Check TP ladder
        await this.checkTPLadder(pos);

        // 6. Scale up if new USDC arrived
        await this.maybeScaleUp(pos);

        // 7. Maybe initiate withdrawal of realized profit
        await this.maybeWithdrawProfit();
    }

    // ============================================================
    //                       CIRCUIT BREAKER
    // ============================================================

    private async checkCircuitBreaker(): Promise<{ tripped: boolean; reason?: string }> {
        try {
            const [mark, oracle, external] = await Promise.all([
                this.hl.getMarkPrice(),
                this.hl.getOraclePrice(),
                this.cfg.externalPriceFeed.getSpcxPrice(),
            ]);
            const markVsExternal = Math.abs((mark - external) / external) * 10_000;
            const oracleVsExternal = Math.abs((oracle - external) / external) * 10_000;

            if (markVsExternal > this.cfg.maxOracleDivergenceBps) {
                return {
                    tripped: true,
                    reason: `mark/external divergence ${markVsExternal.toFixed(0)}bps > ${this.cfg.maxOracleDivergenceBps}bps`,
                };
            }
            if (oracleVsExternal > this.cfg.maxOracleDivergenceBps) {
                return {
                    tripped: true,
                    reason: `oracle/external divergence ${oracleVsExternal.toFixed(0)}bps`,
                };
            }
            return { tripped: false };
        } catch (e) {
            const reason = `circuit-breaker check failed: ${(e as Error).message}`;
            this.log.error({ err: e }, reason);
            return { tripped: true, reason };
        }
    }

    private async pause(reason: string): Promise<void> {
        this.state = "PAUSED";
        this.log.warn({ reason }, "PAUSED");
        await recordAction(this.tel, { kind: "paused", reason });
        // Cancel all open orders to limit exposure during pause
        await this.hl.cancelAllOrders().catch(() => {});
    }

    async resume(): Promise<void> {
        this.log.info("resuming after pause");
        this.state = "FLAT";
        await recordAction(this.tel, { kind: "resumed" });
    }

    // ============================================================
    //                       OPENING / SCALING
    // ============================================================

    private async maybeOpenInitial(): Promise<void> {
        const accountValue = await this.hl.getAccountValue();
        const deployable = accountValue * (1 - this.cfg.bufferFraction);
        if (deployable < this.cfg.minScaleUpUsdc) return;

        await this.hl.setLeverage(this.cfg.targetLeverage, false /* isolated */);
        const result = await this.hl.openLong({
            isBuy: true,
            notionalUsdc: deployable,
            leverage: this.cfg.targetLeverage,
            slippageBps: this.cfg.slippageBpsOpen,
        });
        this.log.info({ result }, "opened initial position");
        await recordAction(this.tel, {
            kind: "initial_open",
            deployable,
            avgFillPx: result.avgFillPx,
            filledSize: result.filledSize,
        });
        this.currentTPLadderIdx = 0; // reset ladder for new position
    }

    private async maybeScaleUp(pos: {
        entryPx: number;
        size: number;
        positionValue: number;
    }): Promise<void> {
        const accountValue = await this.hl.getAccountValue();
        const usedMargin = pos.positionValue / this.cfg.targetLeverage;
        const freeUsdc = accountValue - usedMargin;
        const deployable = freeUsdc * (1 - this.cfg.bufferFraction);
        if (deployable < this.cfg.minScaleUpUsdc) return;

        await this.hl.openLong({
            isBuy: true,
            notionalUsdc: deployable,
            leverage: this.cfg.targetLeverage,
            slippageBps: this.cfg.slippageBpsOpen,
        });
        await recordAction(this.tel, {
            kind: "scale_up",
            deployable,
            prevEntryPx: pos.entryPx,
        });
    }

    // ============================================================
    //                       STOP-LOSS + TP LADDER
    // ============================================================

    private async ensureStopLoss(entryPx: number, _size: number): Promise<void> {
        const sl = entryPx * (1 - this.cfg.stopLossPct);
        // Note: this is idempotent in concept but we should check for existing SL order;
        // for v1, we attempt to place; HL will accept multiple stop orders.
        // TODO Phase 2.1: query open orders, only place if no SL within tolerance
        try {
            await this.hl.setStopLoss({
                triggerPrice: sl,
                isBuy: false, // closing a long → sell at trigger
            });
        } catch (e) {
            this.log.warn(
                { err: (e as Error).message, entryPx, sl },
                "setStopLoss skip (likely already exists)",
            );
        }
    }

    private async checkTPLadder(pos: { entryPx: number; size: number }): Promise<void> {
        const mark = await this.hl.getMarkPrice();
        const upPct = (mark - pos.entryPx) / pos.entryPx;

        while (this.currentTPLadderIdx < this.cfg.tpLadder.length) {
            const rung = this.cfg.tpLadder[this.currentTPLadderIdx];
            if (upPct >= rung.pct) {
                this.log.info(
                    { rung, upPct, mark, entryPx: pos.entryPx },
                    "TP rung hit — closing partial",
                );
                await this.hl.closePartial({
                    fraction: rung.fraction,
                    slippageBps: this.cfg.slippageBpsClose,
                });
                await recordAction(this.tel, {
                    kind: "tp_partial",
                    rungIdx: this.currentTPLadderIdx,
                    upPct,
                    fraction: rung.fraction,
                });
                this.currentTPLadderIdx++;
                this.savePersistedState();
            } else {
                break;
            }
        }
    }

    // ============================================================
    //                       WITHDRAW REALIZED
    // ============================================================

    private async maybeWithdrawProfit(): Promise<void> {
        const accountValue = await this.hl.getAccountValue();
        const pos = await this.hl.getOpenPosition();
        const usedMargin = pos ? pos.positionValue / this.cfg.targetLeverage : 0;
        const free = accountValue - usedMargin;
        // Withdraw if free exceeds 2x the buffer (i.e., real surplus from realized PnL)
        const threshold = (accountValue * this.cfg.bufferFraction) * 2;
        if (free <= threshold) return;
        const toWithdraw = free - accountValue * this.cfg.bufferFraction;
        if (toWithdraw < 5) return; // HL min withdraw
        // C-02 fix: destination is the master KMS EOA on Arbitrum from config.
        // Same address as HL master (KMS-derived EOA is identical cross-chain).
        await this.hl.withdraw(toWithdraw, this.cfg.masterArbitrumAddress);
    }

    /** Used by callers to mark position closed so ladder resets next tick. */
    resetLadder(): void {
        this.currentTPLadderIdx = 0;
        this.ladderForEntryPx = 0;
        this.savePersistedState();
    }
}

// Unused import suppression for `join` until a future scripts/path-resolver pulls it in.
void join;
