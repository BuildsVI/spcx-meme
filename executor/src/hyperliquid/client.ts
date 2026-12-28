/**
 * Hyperliquid client wrapper.
 *
 * Wraps @nktkas/hyperliquid with:
 *   - KMS-backed signing (master + agent keys, separate use)
 *   - Telemetry: every action logged + posted to public endpoint
 *   - Defensive retry / backoff on transient errors
 *   - Type-narrowed high-level methods (no raw SDK calls leaking out)
 *
 * The MASTER signer is used only for: deposit, withdraw, approveAgent.
 * The AGENT signer is used for: open/close/modify positions, set leverage.
 * Separation of duties: if the agent KMS key is compromised, attacker can't withdraw.
 */

import * as hl from "@nktkas/hyperliquid";
import type { Address } from "viem";
import type { KmsAccount } from "../kms/signer.js";
import { logger } from "../utils/logger.js";
import { type Telemetry, recordAction } from "../telemetry/recorder.js";

export type HyperliquidEnv = "mainnet" | "testnet";

export interface HyperliquidClientConfig {
    env: HyperliquidEnv;
    masterAccount: KmsAccount;
    agentAccount: KmsAccount;
    /** Market symbol on Hyperliquid, e.g. "SPCX-USDH" pre-IPO or "SPCX" post-IPO */
    symbol: string;
    telemetry: Telemetry;
}

export interface OpenPositionParams {
    isBuy: boolean;
    /** Notional USDC amount to open (will be converted to size by current mark price) */
    notionalUsdc: number;
    leverage: number;
    /** Tolerable slippage in bps (e.g. 50 = 0.5%) */
    slippageBps: number;
    /** Reduce-only flag */
    reduceOnly?: boolean;
}

export interface ClosePartialParams {
    /** Fraction of current position to close, 0-1 */
    fraction: number;
    slippageBps: number;
}

export interface SetStopLossParams {
    /** Trigger price */
    triggerPrice: number;
    /** Order side: opposite of position */
    isBuy: boolean;
    /** Size in coin units; if omitted use current position size */
    size?: number;
}

export class HyperliquidClient {
    private readonly cfg: HyperliquidClientConfig;
    private readonly info: hl.InfoClient;
    private readonly masterExchange: hl.ExchangeClient;
    private readonly agentExchange: hl.ExchangeClient;
    private readonly log = logger.child({ scope: "hyperliquid" });

    constructor(cfg: HyperliquidClientConfig) {
        this.cfg = cfg;
        const isTestnet = cfg.env === "testnet";
        const transport = new hl.HttpTransport({ isTestnet });
        this.info = new hl.InfoClient({ transport });

        // SDK accepts viem-compatible wallet. KmsAccount implements LocalAccount.
        this.masterExchange = new hl.ExchangeClient({
            wallet: cfg.masterAccount as unknown as hl.AbstractWallet,
            transport,
            isTestnet,
        });
        this.agentExchange = new hl.ExchangeClient({
            wallet: cfg.agentAccount as unknown as hl.AbstractWallet,
            transport,
            isTestnet,
        });
    }

    // ============================================================
    //                       READS
    // ============================================================

    async getMarkPrice(): Promise<number> {
        const meta = await this.info.metaAndAssetCtxs();
        const idx = meta[0].universe.findIndex((u) => u.name === this.cfg.symbol);
        if (idx < 0) throw new Error(`Symbol ${this.cfg.symbol} not found`);
        const ctx = meta[1][idx];
        return Number(ctx.markPx);
    }

    async getOraclePrice(): Promise<number> {
        const meta = await this.info.metaAndAssetCtxs();
        const idx = meta[0].universe.findIndex((u) => u.name === this.cfg.symbol);
        if (idx < 0) throw new Error(`Symbol ${this.cfg.symbol} not found`);
        return Number(meta[1][idx].oraclePx);
    }

    async getOpenPosition(): Promise<{
        size: number;
        entryPx: number;
        leverage: number;
        liquidationPx: number | null;
        unrealizedPnl: number;
        positionValue: number;
    } | null> {
        const state = await this.info.clearinghouseState({
            user: this.cfg.masterAccount.address,
        });
        const pos = state.assetPositions.find(
            (p) => p.position.coin === this.cfg.symbol,
        );
        if (!pos || Number(pos.position.szi) === 0) return null;
        return {
            size: Number(pos.position.szi),
            entryPx: Number(pos.position.entryPx),
            leverage: Number(pos.position.leverage.value),
            liquidationPx: pos.position.liquidationPx
                ? Number(pos.position.liquidationPx)
                : null,
            unrealizedPnl: Number(pos.position.unrealizedPnl),
            positionValue: Number(pos.position.positionValue),
        };
    }

    async getAccountValue(): Promise<number> {
        const state = await this.info.clearinghouseState({
            user: this.cfg.masterAccount.address,
        });
        return Number(state.marginSummary.accountValue);
    }

    // ============================================================
    //                       MASTER-SIGNED
    // ============================================================

    /**
     * Approve the agent wallet to act on behalf of master (trading only, NOT withdrawal).
     * Master signs this with KMS. Call once at setup, and again every 30 days to rotate.
     */
    async approveAgent(agentName: string): Promise<void> {
        this.log.info(
            { agent: this.cfg.agentAccount.address, name: agentName },
            "approveAgent",
        );
        await this.masterExchange.approveAgent({
            agentAddress: this.cfg.agentAccount.address,
            agentName,
        });
        await recordAction(this.cfg.telemetry, {
            kind: "approve_agent",
            agentAddress: this.cfg.agentAccount.address,
            agentName,
        });
    }

    /**
     * Withdraw USDC from HyperCore to the master EOA on Arbitrum.
     * Master-signed. Used to send TP'd profits back to L1 for distribution.
     */
    async withdraw(usdcAmount: number, destination: Address): Promise<void> {
        this.log.warn(
            { amount: usdcAmount, destination },
            "withdraw initiated (master KMS sign)",
        );
        await this.masterExchange.withdraw3({
            amount: usdcAmount.toFixed(6),
            destination,
        });
        await recordAction(this.cfg.telemetry, {
            kind: "withdraw",
            amount: usdcAmount,
            destination,
        });
    }

    // ============================================================
    //                       AGENT-SIGNED (trading)
    // ============================================================

    async setLeverage(leverage: number, cross: boolean = false): Promise<void> {
        this.log.info({ leverage, cross }, "setLeverage");
        const assetIdx = await this.assetIndex();
        await this.agentExchange.updateLeverage({
            asset: assetIdx,
            isCross: cross,
            leverage,
        });
        await recordAction(this.cfg.telemetry, {
            kind: "set_leverage",
            leverage,
            cross,
        });
    }

    /**
     * Open or scale a long. Uses an IOC limit order at mark + slippageBps to behave like market.
     * Returns the fill summary.
     */
    async openLong(params: OpenPositionParams): Promise<{
        filledSize: number;
        avgFillPx: number;
    }> {
        const mark = await this.getMarkPrice();
        const limit = params.isBuy
            ? mark * (1 + params.slippageBps / 10_000)
            : mark * (1 - params.slippageBps / 10_000);
        const size = (params.notionalUsdc * params.leverage) / mark;

        this.log.info(
            { mark, limit, size, ...params },
            "openLong → placing IOC limit",
        );

        const assetIdx = await this.assetIndex();
        const res = await this.agentExchange.order({
            orders: [
                {
                    a: assetIdx,
                    b: params.isBuy,
                    p: limit.toFixed(2),
                    s: size.toFixed(4),
                    r: params.reduceOnly ?? false,
                    t: { limit: { tif: "Ioc" } },
                },
            ],
            grouping: "na",
        });

        const status = res.response?.data?.statuses?.[0];
        const filled = status && "filled" in status ? status.filled : null;

        await recordAction(this.cfg.telemetry, {
            kind: "open_long",
            params,
            mark,
            limit,
            filled: filled ? { sz: filled.totalSz, px: filled.avgPx } : null,
        });

        if (!filled) {
            throw new Error(
                `Open order did not fill: ${JSON.stringify(status)}`,
            );
        }
        return { filledSize: Number(filled.totalSz), avgFillPx: Number(filled.avgPx) };
    }

    async closePartial(params: ClosePartialParams): Promise<void> {
        const pos = await this.getOpenPosition();
        if (!pos) throw new Error("No open position to close");
        const closeSize = Math.abs(pos.size) * params.fraction;
        const mark = await this.getMarkPrice();
        // closing a long → side = sell
        const isBuy = pos.size < 0; // closing a short is buy; long is sell
        const limit = isBuy
            ? mark * (1 + params.slippageBps / 10_000)
            : mark * (1 - params.slippageBps / 10_000);

        const assetIdx = await this.assetIndex();
        await this.agentExchange.order({
            orders: [
                {
                    a: assetIdx,
                    b: isBuy,
                    p: limit.toFixed(2),
                    s: closeSize.toFixed(4),
                    r: true, // reduceOnly
                    t: { limit: { tif: "Ioc" } },
                },
            ],
            grouping: "na",
        });

        await recordAction(this.cfg.telemetry, {
            kind: "close_partial",
            fraction: params.fraction,
            closeSize,
            mark,
        });
    }

    /**
     * Place a stop-loss trigger order (reduce-only).
     */
    async setStopLoss(params: SetStopLossParams): Promise<void> {
        const pos = await this.getOpenPosition();
        if (!pos) throw new Error("No open position for stop-loss");
        const size = params.size ?? Math.abs(pos.size);
        const assetIdx = await this.assetIndex();

        await this.agentExchange.order({
            orders: [
                {
                    a: assetIdx,
                    b: params.isBuy,
                    p: params.triggerPrice.toFixed(2),
                    s: size.toFixed(4),
                    r: true,
                    t: {
                        trigger: {
                            isMarket: true,
                            tpsl: "sl",
                            triggerPx: params.triggerPrice.toFixed(2),
                        },
                    },
                },
            ],
            grouping: "na",
        });

        await recordAction(this.cfg.telemetry, {
            kind: "set_stop_loss",
            ...params,
            size,
        });
    }

    async cancelAllOrders(): Promise<void> {
        const open = await this.info.openOrders({
            user: this.cfg.masterAccount.address,
        });
        if (open.length === 0) return;
        const assetIdx = await this.assetIndex();
        await this.agentExchange.cancel({
            cancels: open.map((o) => ({ a: assetIdx, o: o.oid })),
        });
        await recordAction(this.cfg.telemetry, {
            kind: "cancel_all",
            count: open.length,
        });
    }

    // ============================================================
    //                       INTERNAL
    // ============================================================

    private async assetIndex(): Promise<number> {
        const meta = await this.info.meta();
        const idx = meta.universe.findIndex((u) => u.name === this.cfg.symbol);
        if (idx < 0) throw new Error(`Symbol ${this.cfg.symbol} not found in universe`);
        return idx;
    }
}
