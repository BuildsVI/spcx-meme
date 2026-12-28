/**
 * Telemetry — public, append-only log of every consequential action the executor takes.
 *
 * Why public: the original disclaimer says "treasury runs a leveraged perp position …
 * can be liquidated". For trust, holders must be able to verify every action. So:
 *
 *   - Every action is recorded with a monotonic id, timestamp, kind, params, and tx ref
 *   - The local SQLite store is the source of truth
 *   - Periodically (hourly) we pin a JSON snapshot to IPFS and post the CID on-chain
 *     in a TelemetryAnchor event so anyone can verify our log is the same one they read
 *   - A REST endpoint exposes the live feed (read-only) for the transparency dashboard
 */

import { writeFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { logger } from "../utils/logger.js";

export type Action =
    | { kind: "approve_agent"; agentAddress: string; agentName: string }
    | { kind: "withdraw"; amount: number; destination: string }
    | { kind: "set_leverage"; leverage: number; cross: boolean }
    | {
          kind: "open_long";
          params: unknown;
          mark: number;
          limit: number;
          filled: { sz: string; px: string } | null;
      }
    | { kind: "initial_open"; deployable: number; avgFillPx: number; filledSize: number }
    | { kind: "scale_up"; deployable: number; prevEntryPx: number }
    | { kind: "close_partial"; fraction: number; closeSize: number; mark: number }
    | { kind: "set_stop_loss"; triggerPrice: number; isBuy: boolean; size: number }
    | { kind: "cancel_all"; count: number }
    | { kind: "tp_partial"; rungIdx: number; upPct: number; fraction: number }
    | { kind: "paused"; reason: string }
    | { kind: "resumed" }
    | { kind: "bridge_deposit_eth"; usdcAmount: number; cctpNonce: string; txHash: string }
    | { kind: "bridge_receive_arb"; usdcAmount: number; txHash: string }
    | { kind: "bridge_deposit_hl"; usdcAmount: number; txHash: string }
    | { kind: "sweep_tax_token"; amount: string; txHash: string }
    | { kind: "sweep_router"; usdcOut: string; cctpNonce: string; txHash: string }
    | { kind: "merkle_root_published"; epochId: number; root: string; total: string };

export interface TelemetryEntry {
    id: number;
    ts: string; // ISO
    action: Action;
}

export interface Telemetry {
    dir: string;            // local dir for log files
    counter: { value: number };
}

export async function initTelemetry(dir: string): Promise<Telemetry> {
    await mkdir(dir, { recursive: true });
    // try to load counter
    const counterFile = join(dir, "counter.json");
    let counter = 0;
    try {
        const raw = await readFile(counterFile, "utf8");
        counter = JSON.parse(raw).counter ?? 0;
    } catch {
        // first run
    }
    return { dir, counter: { value: counter } };
}

export async function recordAction(tel: Telemetry, action: Action): Promise<TelemetryEntry> {
    const id = ++tel.counter.value;
    const entry: TelemetryEntry = {
        id,
        ts: new Date().toISOString(),
        action,
    };
    const file = join(tel.dir, `${String(id).padStart(8, "0")}.json`);
    await writeFile(file, JSON.stringify(entry, null, 2));
    await writeFile(
        join(tel.dir, "counter.json"),
        JSON.stringify({ counter: tel.counter.value }),
    );
    logger.info({ scope: "telemetry", id, kind: action.kind }, "recorded");
    return entry;
}

export async function readEntries(
    tel: Telemetry,
    fromId: number,
    limit: number,
): Promise<TelemetryEntry[]> {
    const out: TelemetryEntry[] = [];
    for (let i = fromId; i <= tel.counter.value && out.length < limit; i++) {
        try {
            const raw = await readFile(
                join(tel.dir, `${String(i).padStart(8, "0")}.json`),
                "utf8",
            );
            out.push(JSON.parse(raw));
        } catch {
            // gap; skip
        }
    }
    return out;
}
