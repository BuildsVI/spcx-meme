/**
 * Fastify HTTP server exposing the telemetry feed for the public transparency dashboard.
 *
 *   GET /healthz                           liveness
 *   GET /telemetry?from=0&limit=100        paginated feed
 *   GET /position                          current open position snapshot
 *   GET /treasury                          on-chain balances + last sweep
 *
 * Read-only. No write endpoints. No auth (it's public).
 */

import Fastify from "fastify";
import cors from "@fastify/cors";
import { readEntries, type Telemetry } from "./recorder.js";
import type { HyperliquidClient } from "../hyperliquid/client.js";
import { logger } from "../utils/logger.js";

export async function buildTelemetryServer(opts: {
    tel: Telemetry;
    hl: HyperliquidClient;
    port: number;
}): Promise<void> {
    const app = Fastify({ logger: false });
    await app.register(cors, { origin: true });

    app.get("/healthz", async () => ({ ok: true }));

    app.get<{ Querystring: { from?: string; limit?: string } }>(
        "/telemetry",
        async (req) => {
            const from = Number(req.query.from ?? 0);
            const limit = Math.min(Number(req.query.limit ?? 100), 500);
            const entries = await readEntries(opts.tel, from, limit);
            return {
                cursor: opts.tel.counter.value,
                entries,
            };
        },
    );

    app.get("/position", async () => {
        const pos = await opts.hl.getOpenPosition();
        const accountValue = await opts.hl.getAccountValue();
        const mark = await opts.hl.getMarkPrice();
        return { pos, accountValue, mark };
    });

    await app.listen({ port: opts.port, host: "0.0.0.0" });
    logger.info({ port: opts.port }, "telemetry server listening");
}
