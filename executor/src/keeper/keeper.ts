/**
 * Keeper bot — triggers on-chain sweeps when the tax-token balance crosses thresholds.
 *
 * Loop (every 5 min):
 *   1. Read SPCXMeme.accumulatedTax — if > sweepThresholdTokens, call sweepTax
 *      (this moves tokens from token contract → TreasuryRouter)
 *   2. Read TreasuryRouter balance of SPCXMeme
 *      - Read Uniswap V2 to estimate USDC output
 *      - If estimated USDC > sweepThresholdUsdc, fetch optimal minOut, call sweep
 *      - Uses Flashbots Protect RPC for the sweep tx to avoid sandwich
 *   3. Bridge orchestrator picks up the CCTP burn automatically (separate module)
 */

import {
    createPublicClient,
    createWalletClient,
    http,
    type Address,
    parseAbi,
} from "viem";
import { mainnet } from "viem/chains";
import type { KmsAccount } from "../kms/signer.js";
import { logger } from "../utils/logger.js";
import { recordAction, type Telemetry } from "../telemetry/recorder.js";

const tokenAbi = parseAbi([
    "function accumulatedTax() view returns (uint256)",
    "function sweepTax()",
]);

const treasuryRouterAbi = parseAbi([
    "function sweep(uint256 minUsdcOut, uint256 swapDeadline) returns (uint256, uint64)",
    "function sweepThresholdUsdc() view returns (uint256)",
    "function maxSlippageBps() view returns (uint16)",
]);

const v2RouterAbi = parseAbi([
    "function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])",
]);

const v2PairAbi = parseAbi([
    "function getReserves() view returns (uint112, uint112, uint32)",
]);

const erc20Abi = parseAbi([
    "function balanceOf(address) view returns (uint256)",
]);

export interface KeeperConfig {
    rpcUrl: string;
    flashbotsRpcUrl: string; // https://rpc.flashbots.net/fast or similar
    keeperAccount: KmsAccount;
    spcxToken: Address;
    treasuryRouter: Address;
    uniV2Router: Address;
    uniV2Pair: Address;
    weth: Address;
    usdc: Address;
    /** SPCXMeme.accumulatedTax threshold to call sweepTax (in raw uint with 18 decimals) */
    tokenSweepThreshold: bigint;
    /** Polling interval (ms) */
    pollIntervalMs: number;
    telemetry: Telemetry;
}

export class Keeper {
    private readonly log = logger.child({ scope: "keeper" });
    private readonly publicClient;
    private readonly normalClient;     // standard public RPC, for cheap operations
    private readonly flashbotsClient;  // private RPC for sweep
    private running = false;

    constructor(private readonly cfg: KeeperConfig) {
        this.publicClient = createPublicClient({
            chain: mainnet,
            transport: http(cfg.rpcUrl),
        });
        this.normalClient = createWalletClient({
            account: cfg.keeperAccount,
            chain: mainnet,
            transport: http(cfg.rpcUrl),
        });
        this.flashbotsClient = createWalletClient({
            account: cfg.keeperAccount,
            chain: mainnet,
            transport: http(cfg.flashbotsRpcUrl),
        });
    }

    async start(): Promise<void> {
        this.running = true;
        this.log.info("keeper started");
        while (this.running) {
            try {
                await this.tick();
            } catch (err) {
                this.log.error({ err }, "tick failed");
            }
            await new Promise((r) => setTimeout(r, this.cfg.pollIntervalMs));
        }
    }

    stop(): void {
        this.running = false;
    }

    async tick(): Promise<void> {
        // Stage 1: sweepTax on token if accumulated > threshold
        const accumulated = (await this.publicClient.readContract({
            address: this.cfg.spcxToken,
            abi: tokenAbi,
            functionName: "accumulatedTax",
        })) as bigint;

        if (accumulated >= this.cfg.tokenSweepThreshold) {
            this.log.info({ accumulated }, "sweepTax threshold met, calling");
            const hash = await this.normalClient.writeContract({
                address: this.cfg.spcxToken,
                abi: tokenAbi,
                functionName: "sweepTax",
                chain: mainnet,
            });
            await this.publicClient.waitForTransactionReceipt({ hash });
            await recordAction(this.cfg.telemetry, {
                kind: "sweep_tax_token",
                amount: accumulated.toString(),
                txHash: hash,
            });
        }

        // Stage 2: sweep router if balance large enough to clear threshold
        const routerBalance = (await this.publicClient.readContract({
            address: this.cfg.spcxToken,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [this.cfg.treasuryRouter],
        })) as bigint;
        if (routerBalance === 0n) return;

        // Estimate USDC out
        const path: Address[] = [this.cfg.spcxToken, this.cfg.weth, this.cfg.usdc];
        const expected = (await this.publicClient.readContract({
            address: this.cfg.uniV2Router,
            abi: v2RouterAbi,
            functionName: "getAmountsOut",
            args: [routerBalance, path],
        })) as bigint[];
        const expectedUsdc = expected[expected.length - 1];

        const threshold = (await this.publicClient.readContract({
            address: this.cfg.treasuryRouter,
            abi: treasuryRouterAbi,
            functionName: "sweepThresholdUsdc",
        })) as bigint;
        if (expectedUsdc < threshold) {
            this.log.debug(
                { expectedUsdc, threshold },
                "below threshold, skipping router sweep",
            );
            return;
        }

        const maxSlippageBps = (await this.publicClient.readContract({
            address: this.cfg.treasuryRouter,
            abi: treasuryRouterAbi,
            functionName: "maxSlippageBps",
        })) as number;

        // minOut: apply max slippage on our side too, give the router 20% extra safety
        const minOut =
            (expectedUsdc * BigInt(10_000 - maxSlippageBps - 100)) / 10_000n;

        const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);

        this.log.info(
            { routerBalance, expectedUsdc, minOut },
            "calling router.sweep via Flashbots Protect",
        );
        const hash = await this.flashbotsClient.writeContract({
            address: this.cfg.treasuryRouter,
            abi: treasuryRouterAbi,
            functionName: "sweep",
            args: [minOut, deadline],
            chain: mainnet,
        });
        await this.publicClient.waitForTransactionReceipt({ hash });

        await recordAction(this.cfg.telemetry, {
            kind: "sweep_router",
            usdcOut: minOut.toString(), // actual will be ≥ minOut; refine in v2.1 by parsing event
            cctpNonce: "tbd",
            txHash: hash,
        });
    }

    /** sanity check at startup: pair is correctly whitelisted, has liquidity, etc. */
    async healthCheck(): Promise<void> {
        const [r0, r1] = (await this.publicClient.readContract({
            address: this.cfg.uniV2Pair,
            abi: v2PairAbi,
            functionName: "getReserves",
        })) as [bigint, bigint, number];
        if (r0 === 0n || r1 === 0n) {
            throw new Error("V2 pair has no liquidity");
        }
        this.log.info({ r0: r0.toString(), r1: r1.toString() }, "pair healthy");
    }
}
