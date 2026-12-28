/**
 * Strongly-typed config loaded from env + JSON.
 * Validated at startup; bot refuses to boot if anything is missing.
 */
import { z } from "zod";

const Address = z.string().regex(/^0x[a-fA-F0-9]{40}$/);

export const ConfigSchema = z.object({
    env: z.enum(["mainnet", "testnet"]),

    aws: z.object({
        region: z.string(),
        kmsMasterKeyId: z.string(),
        kmsAgentKeyId: z.string(),
        kmsRelayerKeyId: z.string().optional(), // optional separate KMS key for relayer; can reuse master
        kmsKeeperKeyId: z.string(),
    }),

    rpc: z.object({
        mainnetRpcUrl: z.string().url(),
        flashbotsRpcUrl: z.string().url(),
        arbitrumRpcUrl: z.string().url(),
    }),

    contracts: z.object({
        // Ethereum L1
        spcxToken: Address,
        treasuryRouter: Address,
        distributor: Address,
        uniV2Router: Address,
        uniV2Pair: Address,
        weth: Address,
        usdc: Address,
        cctpTokenMessenger: Address,
        // Arbitrum
        cctpMessageTransmitterArb: Address,
        arbUsdc: Address,
        hyperliquidBridge2: Address,
    }),

    hyperliquid: z.object({
        symbol: z.string(),
        targetLeverage: z.number().min(1).max(5),
        stopLossPct: z.number().min(0.01).max(0.5),
        tpLadder: z.array(
            z.object({
                pct: z.number().positive(),
                fraction: z.number().min(0).max(1),
            }),
        ),
        slippageBpsOpen: z.number().int().positive().max(1000),
        slippageBpsClose: z.number().int().positive().max(1000),
        maxOracleDivergenceBps: z.number().int().positive().max(2000),
        minScaleUpUsdc: z.number().positive(),
        bufferFraction: z.number().min(0).max(0.5),
    }),

    keeper: z.object({
        pollIntervalMs: z.number().int().positive(),
        tokenSweepThreshold: z.string().regex(/^\d+$/), // bigint string
    }),

    bridge: z.object({
        circleApiBase: z.string().url(),
    }),

    polygon: z.object({
        apiKey: z.string(),
        spcxSymbol: z.string().default("SPCX"),
    }),

    telemetry: z.object({
        dir: z.string(),
        port: z.number().int().positive(),
    }),
});

export type Config = z.infer<typeof ConfigSchema>;

import { readFileSync } from "node:fs";
import "dotenv/config";

export function loadConfig(path: string = process.env.CONFIG_PATH ?? "config/config.json"): Config {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    // env vars override JSON for secrets
    const filled = {
        ...raw,
        polygon: { ...raw.polygon, apiKey: process.env.POLYGON_API_KEY ?? raw.polygon?.apiKey },
        aws: { ...raw.aws, region: process.env.AWS_REGION ?? raw.aws?.region },
    };
    return ConfigSchema.parse(filled);
}
