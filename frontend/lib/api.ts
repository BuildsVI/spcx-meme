/**
 * Executor API client. Read-only. Hits the Fastify server in /executor.
 */
import { EXECUTOR_API } from "./contracts";

export interface TelemetryEntry {
    id: number;
    ts: string;
    action: Record<string, unknown> & { kind: string };
}

export interface TelemetryFeed {
    cursor: number;
    entries: TelemetryEntry[];
}

export interface PositionSnapshot {
    pos: {
        size: number;
        entryPx: number;
        leverage: number;
        liquidationPx: number | null;
        unrealizedPnl: number;
        positionValue: number;
    } | null;
    accountValue: number;
    mark: number;
}

export async function getTelemetry(from = 0, limit = 100): Promise<TelemetryFeed | null> {
    try {
        const r = await fetch(`${EXECUTOR_API}/telemetry?from=${from}&limit=${limit}`, {
            cache: "no-store",
        });
        if (!r.ok) return null;
        return (await r.json()) as TelemetryFeed;
    } catch {
        return null;
    }
}

export async function getPosition(): Promise<PositionSnapshot | null> {
    try {
        const r = await fetch(`${EXECUTOR_API}/position`, { cache: "no-store" });
        if (!r.ok) return null;
        return (await r.json()) as PositionSnapshot;
    } catch {
        return null;
    }
}

/**
 * Off-chain Merkle proof lookup for a user. The executor publishes a JSON file per
 * epoch with proofs at /proofs/{epochId}/{address}.json.
 */
export interface ClaimablePayload {
    epochId: number;
    leafIndex: number;
    amount: string; // micro-USDC
    proof: `0x${string}`[];
}

export async function getClaimable(address: string): Promise<ClaimablePayload[]> {
    try {
        const r = await fetch(`${EXECUTOR_API}/claims/${address.toLowerCase()}`, {
            cache: "no-store",
        });
        if (!r.ok) return [];
        return (await r.json()) as ClaimablePayload[];
    } catch {
        return [];
    }
}
