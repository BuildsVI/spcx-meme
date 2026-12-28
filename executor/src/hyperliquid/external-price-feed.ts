/**
 * Polygon.io IEX adapter for SPCX. Used as external sanity oracle.
 * If divergence exceeds threshold, circuit breaker trips.
 *
 * Pre-IPO: Polygon doesn't have SPCX yet → falls back to Coinbase Intl. perp REST.
 * Post-IPO (after 9:30 ET on day 1): Polygon /v2/snapshot/locale/us/markets/stocks/tickers/SPCX
 *
 * Free Polygon tier has 5 req/min cap. We cache for 30s.
 */

import type { ExternalPriceFeed } from "./position-manager.js";

export class PolygonSpcxFeed implements ExternalPriceFeed {
    private cache?: { price: number; ts: number };
    private readonly cacheMs = 30_000;

    constructor(
        private readonly apiKey: string,
        private readonly symbol = "SPCX",
    ) {}

    async getSpcxPrice(): Promise<number> {
        if (this.cache && Date.now() - this.cache.ts < this.cacheMs) {
            return this.cache.price;
        }
        const url = `https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers/${this.symbol}?apiKey=${this.apiKey}`;
        const r = await fetch(url);
        if (!r.ok) throw new Error(`Polygon ${r.status}`);
        const j = (await r.json()) as { ticker?: { lastTrade?: { p: number } } };
        const px = j.ticker?.lastTrade?.p;
        if (!px) throw new Error(`Polygon snapshot missing lastTrade for ${this.symbol}`);
        this.cache = { price: px, ts: Date.now() };
        return px;
    }
}
