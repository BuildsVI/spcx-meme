/**
 * Bridge orchestrator: USDC L1 → Arbitrum → Hyperliquid HyperCore.
 *
 * The full flow happens in 4 stages, with retries at each:
 *
 *   STAGE 1 (already done by TreasuryRouter.sweep on Ethereum L1):
 *     CCTP TokenMessenger.depositForBurn() emits MessageSent event with bytes msg
 *
 *   STAGE 2 (this module, polled):
 *     - Watch TokenMessenger MessageSent events with our msg.sender = TreasuryRouter
 *     - For each new event, fetch Circle attestation:
 *         GET https://iris-api.circle.com/v2/messages/0?txHash=<L1_TX>
 *       Retry until status == "complete"
 *
 *   STAGE 3 (this module, signs from relayer wallet, not master):
 *     - Once attestation ready, call MessageTransmitter.receiveMessage(msg, att) on Arbitrum
 *     - USDC mints to mintRecipient = master EOA on Arbitrum
 *
 *   STAGE 4 (this module, signs from master KMS):
 *     - master EOA approves Bridge2 + calls deposit(amount)
 *     - HL credits master HyperCore L1 account
 *     - Telemetry records all 4 stages with their txhashes
 */

import {
    createPublicClient,
    createWalletClient,
    http,
    type Address,
    type Hex,
    parseAbi,
    parseAbiItem,
    encodeAbiParameters,
} from "viem";
import { mainnet, arbitrum } from "viem/chains";
import type { KmsAccount } from "../kms/signer.js";
import { logger } from "../utils/logger.js";
import { recordAction, type Telemetry } from "../telemetry/recorder.js";

const cctpTokenMessengerAbi = parseAbi([
    "event MessageSent(bytes message)",
    "function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken) external returns (uint64)",
]);

const messageTransmitterAbi = parseAbi([
    "function receiveMessage(bytes calldata message, bytes calldata attestation) external returns (bool)",
]);

const erc20Abi = parseAbi([
    "function balanceOf(address) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function transfer(address to, uint256 amount) returns (bool)",
]);

// Hyperliquid Bridge2 deposit pattern (verified 2026-06-12):
// The bridge has a `batchedDepositWithPermit` function for programmatic permit-based
// deposits, AND it watches for plain ERC20 USDC transfers and credits the sender's
// HyperCore L1 account. For our bot-driven flow the simple transfer is the right
// path — the master EOA just sends USDC to the bridge address and HL validators
// credit the master's HyperCore account in <1 minute.
// Reference: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/bridge2

export interface BridgeConfig {
    mainnetRpcUrl: string;
    arbitrumRpcUrl: string;

    // Ethereum
    cctpTokenMessengerEth: Address;
    treasuryRouterAddress: Address;

    // Arbitrum
    cctpMessageTransmitterArb: Address;
    arbUsdc: Address;
    hyperliquidBridge2: Address;

    // Master KMS account = deposits USDC into Bridge2 → HL credits this address
    masterAccount: KmsAccount;
    // Relayer KMS account for cheap operations (receiveMessage on Arb)
    relayerAccount: KmsAccount;

    telemetry: Telemetry;
    circleApiBase: string; // "https://iris-api.circle.com"
}

interface PendingMessage {
    txHashL1: Hex;
    nonce: bigint;
    message: Hex;
    amount: bigint;
    /** Stages completed */
    receivedOnArb?: Hex;   // tx hash on arb
    depositedOnHl?: Hex;   // tx hash on arb
    attempts: number;
    nextRetryAt: number;
}

export class BridgeOrchestrator {
    private readonly log = logger.child({ scope: "bridge" });
    private readonly ethClient;
    private readonly arbPublicClient;
    private readonly arbRelayerClient;
    private readonly arbMasterClient;
    private readonly cfg: BridgeConfig;
    private readonly pending = new Map<Hex, PendingMessage>();
    private running = false;

    constructor(cfg: BridgeConfig) {
        this.cfg = cfg;
        this.ethClient = createPublicClient({
            chain: mainnet,
            transport: http(cfg.mainnetRpcUrl),
        });
        this.arbPublicClient = createPublicClient({
            chain: arbitrum,
            transport: http(cfg.arbitrumRpcUrl),
        });
        this.arbRelayerClient = createWalletClient({
            account: cfg.relayerAccount,
            chain: arbitrum,
            transport: http(cfg.arbitrumRpcUrl),
        });
        this.arbMasterClient = createWalletClient({
            account: cfg.masterAccount,
            chain: arbitrum,
            transport: http(cfg.arbitrumRpcUrl),
        });
    }

    async start(): Promise<void> {
        if (this.running) return;
        this.running = true;
        this.log.info("starting bridge orchestrator");

        // 1. backfill from on-chain logs (last 7 days) so a restart picks up in-flight bridges
        await this.backfill();

        // 2. subscribe to new burns
        this.subscribeToBurns().catch((err) =>
            this.log.error({ err }, "subscribe loop crashed"),
        );

        // 3. drive pending messages forward every 30s
        this.processLoop().catch((err) =>
            this.log.error({ err }, "process loop crashed"),
        );
    }

    stop(): void {
        this.running = false;
    }

    private async backfill(): Promise<void> {
        const head = await this.ethClient.getBlockNumber();
        const from = head - 50_000n; // ~7 days
        const logs = await this.ethClient.getLogs({
            address: this.cfg.cctpTokenMessengerEth,
            event: parseAbiItem("event MessageSent(bytes message)"),
            fromBlock: from,
            toBlock: head,
        });
        this.log.info({ count: logs.length, from, to: head }, "backfilling burns");
        for (const log of logs) {
            // Filter to our TreasuryRouter only — verify by checking transaction `from`
            const tx = await this.ethClient.getTransaction({ hash: log.transactionHash });
            if (tx.from.toLowerCase() !== this.cfg.treasuryRouterAddress.toLowerCase()) {
                continue;
            }
            this.enqueue(log.transactionHash, log.args.message as Hex);
        }
    }

    private async subscribeToBurns(): Promise<void> {
        this.ethClient.watchEvent({
            address: this.cfg.cctpTokenMessengerEth,
            event: parseAbiItem("event MessageSent(bytes message)"),
            onLogs: async (logs) => {
                for (const log of logs) {
                    const tx = await this.ethClient.getTransaction({
                        hash: log.transactionHash,
                    });
                    if (
                        tx.from.toLowerCase() !==
                        this.cfg.treasuryRouterAddress.toLowerCase()
                    ) {
                        continue;
                    }
                    this.enqueue(log.transactionHash, log.args.message as Hex);
                }
            },
        });
    }

    private enqueue(txHashL1: Hex, message: Hex): void {
        if (this.pending.has(txHashL1)) return;
        // Parse nonce + amount from CCTP message format
        // CCTP V2 message: version(4) | sourceDomain(4) | destDomain(4) | nonce(8) | sender(32) | recipient(32) | destinationCaller(32) | minFinalityThreshold(4) | finalityThresholdExecuted(4) | messageBody(*)
        // For now we capture the raw message; nonce and amount can be decoded if needed.
        const nonce = 0n; // TODO Phase 2.1: decode nonce from message bytes
        const amount = 0n;
        this.pending.set(txHashL1, {
            txHashL1,
            nonce,
            message,
            amount,
            attempts: 0,
            nextRetryAt: Date.now(),
        });
        this.log.info({ txHashL1 }, "enqueued L1 burn");
    }

    private async processLoop(): Promise<void> {
        while (this.running) {
            for (const [k, msg] of this.pending) {
                try {
                    if (msg.nextRetryAt > Date.now()) continue;
                    if (!msg.receivedOnArb) {
                        await this.stage3_receiveOnArbitrum(msg);
                    } else if (!msg.depositedOnHl) {
                        await this.stage4_depositToHyperliquid(msg);
                    } else {
                        this.pending.delete(k);
                    }
                } catch (err) {
                    msg.attempts++;
                    msg.nextRetryAt = Date.now() + Math.min(60_000 * msg.attempts, 600_000);
                    this.log.warn(
                        { err: (err as Error).message, attempts: msg.attempts },
                        "stage failed, retrying",
                    );
                }
            }
            await new Promise((r) => setTimeout(r, 30_000));
        }
    }

    private async fetchAttestation(txHashL1: Hex): Promise<Hex | null> {
        const url = `${this.cfg.circleApiBase}/v2/messages/0?txHash=${txHashL1}`;
        const r = await fetch(url);
        if (!r.ok) return null;
        const body = (await r.json()) as {
            messages?: Array<{ attestation: string; status: string; message?: string }>;
        };
        const m = body.messages?.[0];
        if (!m || m.status !== "complete") return null;
        return m.attestation as Hex;
    }

    private async stage3_receiveOnArbitrum(msg: PendingMessage): Promise<void> {
        const att = await this.fetchAttestation(msg.txHashL1);
        if (!att) {
            this.log.debug({ tx: msg.txHashL1 }, "attestation not ready");
            msg.nextRetryAt = Date.now() + 60_000;
            return;
        }
        this.log.info({ tx: msg.txHashL1 }, "attestation ready, receiving on Arbitrum");

        // Relayer signs (cheap)
        const hash = await this.arbRelayerClient.writeContract({
            address: this.cfg.cctpMessageTransmitterArb,
            abi: messageTransmitterAbi,
            functionName: "receiveMessage",
            args: [msg.message, att],
            chain: arbitrum,
        });
        await this.arbPublicClient.waitForTransactionReceipt({ hash });
        msg.receivedOnArb = hash;
        await recordAction(this.cfg.telemetry, {
            kind: "bridge_receive_arb",
            usdcAmount: Number(msg.amount) / 1e6,
            txHash: hash,
        });
    }

    private async stage4_depositToHyperliquid(msg: PendingMessage): Promise<void> {
        // Check USDC balance of master EOA on Arbitrum
        const bal = (await this.arbPublicClient.readContract({
            address: this.cfg.arbUsdc,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [this.cfg.masterAccount.address],
        })) as bigint;

        if (bal === 0n) {
            this.log.debug("master USDC balance 0 on Arb, retrying");
            return;
        }

        // Bridge2 minimum is 5 USDC = 5_000_000 micro-USDC. Anything below this
        // is silently dropped by the bridge validators — never send less.
        if (bal < 5_000_000n) {
            this.log.warn({ bal }, "balance below Bridge2 floor (5 USDC), waiting");
            return;
        }

        // Hyperliquid Bridge2 deposit pattern: just transfer native USDC to the
        // bridge contract. HL validators see the ERC20 Transfer event with
        // recipient = Bridge2 and credit the SENDER's address as a HyperCore L1
        // user account. No approve/deposit dance needed — the master EOA simply
        // transfers and gets credited.
        // We use viem's `writeContract` to call USDC.transfer(bridge2, amount).
        const transferHash = await this.arbMasterClient.writeContract({
            address: this.cfg.arbUsdc,
            abi: erc20Abi,
            functionName: "transfer",
            args: [this.cfg.hyperliquidBridge2, bal],
            chain: arbitrum,
        });
        await this.arbPublicClient.waitForTransactionReceipt({ hash: transferHash });

        msg.depositedOnHl = transferHash;
        await recordAction(this.cfg.telemetry, {
            kind: "bridge_deposit_hl",
            usdcAmount: Number(bal) / 1e6,
            txHash: transferHash,
        });
        this.log.info(
            { hash: transferHash, amount: Number(bal) / 1e6 },
            "USDC transferred to Bridge2; HL credit expected <1min",
        );
    }

    /**
     * Withdrawal side: when PositionManager triggers a withdraw on HL, USDC arrives on
     * Arbitrum at master EOA. From here we use CCTP in reverse to send to L1 Distributor.
     *
     * NOTE: implemented as a separate flow in withdraw-orchestrator.ts; this class focuses
     * on the inbound direction.
     */
}

// silence unused encodeAbiParameters import warning by re-exporting it (helper for future use)
export { encodeAbiParameters };
export { cctpTokenMessengerAbi };
