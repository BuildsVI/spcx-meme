/**
 * Main entry point. Wires KMS signers + HL client + position manager + bridge + keeper +
 * telemetry server.
 *
 * Each component runs in the same Node process. Resource footprint: ~150MB RAM, <5% CPU.
 *
 * If any sub-component throws an unhandled error, the whole process exits and is restarted
 * by the orchestrator (ECS Fargate health check, systemd, k8s — whatever you use).
 */

import { loadConfig } from "./config/schema.js";
import { KmsAccount } from "./kms/signer.js";
import { HyperliquidClient } from "./hyperliquid/client.js";
import { PositionManager } from "./hyperliquid/position-manager.js";
import { PolygonSpcxFeed } from "./hyperliquid/external-price-feed.js";
import { BridgeOrchestrator } from "./bridge/orchestrator.js";
import { Keeper } from "./keeper/keeper.js";
import { initTelemetry } from "./telemetry/recorder.js";
import { buildTelemetryServer } from "./telemetry/server.js";
import { logger } from "./utils/logger.js";

async function main(): Promise<void> {
    const cfg = loadConfig();
    logger.info({ env: cfg.env }, "boot");

    // 1. Load KMS-backed accounts (no PK in process memory ever)
    const [master, agent, keeper, relayer] = await Promise.all([
        KmsAccount.create({ keyId: cfg.aws.kmsMasterKeyId, region: cfg.aws.region }),
        KmsAccount.create({ keyId: cfg.aws.kmsAgentKeyId, region: cfg.aws.region }),
        KmsAccount.create({ keyId: cfg.aws.kmsKeeperKeyId, region: cfg.aws.region }),
        KmsAccount.create({
            keyId: cfg.aws.kmsRelayerKeyId ?? cfg.aws.kmsKeeperKeyId,
            region: cfg.aws.region,
        }),
    ]);
    logger.info(
        {
            master: master.address,
            agent: agent.address,
            keeper: keeper.address,
            relayer: relayer.address,
        },
        "KMS accounts loaded",
    );

    // 2. Telemetry
    const tel = await initTelemetry(cfg.telemetry.dir);

    // 3. Hyperliquid client + position manager
    const hl = new HyperliquidClient({
        env: cfg.env,
        masterAccount: master,
        agentAccount: agent,
        symbol: cfg.hyperliquid.symbol,
        telemetry: tel,
    });

    const polygon = new PolygonSpcxFeed(cfg.polygon.apiKey, cfg.polygon.spcxSymbol);

    const pm = new PositionManager(
        hl,
        {
            targetLeverage: cfg.hyperliquid.targetLeverage,
            stopLossPct: cfg.hyperliquid.stopLossPct,
            tpLadder: cfg.hyperliquid.tpLadder,
            slippageBpsOpen: cfg.hyperliquid.slippageBpsOpen,
            slippageBpsClose: cfg.hyperliquid.slippageBpsClose,
            maxOracleDivergenceBps: cfg.hyperliquid.maxOracleDivergenceBps,
            minScaleUpUsdc: cfg.hyperliquid.minScaleUpUsdc,
            bufferFraction: cfg.hyperliquid.bufferFraction,
            externalPriceFeed: polygon,
            // C-02 fix: master KMS EOA is withdraw destination (same EOA cross-chain)
            masterArbitrumAddress: master.address,
            // H-03 fix: persisted ladder state lives next to telemetry
            stateFilePath: `${cfg.telemetry.dir}/position-manager-state.json`,
        },
        tel,
    );

    // 4. Bridge orchestrator
    const bridge = new BridgeOrchestrator({
        mainnetRpcUrl: cfg.rpc.mainnetRpcUrl,
        arbitrumRpcUrl: cfg.rpc.arbitrumRpcUrl,
        cctpTokenMessengerEth: cfg.contracts.cctpTokenMessenger,
        treasuryRouterAddress: cfg.contracts.treasuryRouter,
        cctpMessageTransmitterArb: cfg.contracts.cctpMessageTransmitterArb,
        arbUsdc: cfg.contracts.arbUsdc,
        hyperliquidBridge2: cfg.contracts.hyperliquidBridge2,
        masterAccount: master,
        relayerAccount: relayer,
        telemetry: tel,
        circleApiBase: cfg.bridge.circleApiBase,
    });

    // 5. Keeper
    const kp = new Keeper({
        rpcUrl: cfg.rpc.mainnetRpcUrl,
        flashbotsRpcUrl: cfg.rpc.flashbotsRpcUrl,
        keeperAccount: keeper,
        spcxToken: cfg.contracts.spcxToken,
        treasuryRouter: cfg.contracts.treasuryRouter,
        uniV2Router: cfg.contracts.uniV2Router,
        uniV2Pair: cfg.contracts.uniV2Pair,
        weth: cfg.contracts.weth,
        usdc: cfg.contracts.usdc,
        tokenSweepThreshold: BigInt(cfg.keeper.tokenSweepThreshold),
        pollIntervalMs: cfg.keeper.pollIntervalMs,
        telemetry: tel,
    });

    // 6. Telemetry HTTP server
    await buildTelemetryServer({ tel, hl, port: cfg.telemetry.port });

    // 7. Run forever
    await bridge.start();
    void kp.start();

    // PM ticks every 30s
    setInterval(() => {
        pm.tick().catch((err) =>
            logger.error({ err }, "position manager tick error"),
        );
    }, 30_000);

    logger.info("all subsystems started");
}

main().catch((err) => {
    logger.fatal({ err }, "fatal boot error");
    process.exit(1);
});
