"use client";

import { useEffect, useState } from "react";
import { getPosition } from "@/lib/api";

interface TickerData {
    mark: number;
    pnl: number;
    pnlPct: number;
    acct: number;
    distributed: number;
    holders: number;
}

const placeholderData: TickerData = {
    mark: 0,
    pnl: 0,
    pnlPct: 0,
    acct: 0,
    distributed: 0,
    holders: 0,
};

function fmtUsd(n: number, withSign = false): string {
    const sign = withSign && n > 0 ? "+" : "";
    return `${sign}$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}
function fmtPct(n: number): string {
    const sign = n >= 0 ? "+" : "";
    return `${sign}${(n * 100).toFixed(2)}%`;
}

function TickerSegment({ data }: { data: TickerData }) {
    const items = [
        { label: "SPCX-PERP", value: `${fmtUsd(data.mark)} ${fmtPct(data.pnlPct)}`, positive: data.pnlPct >= 0 },
        { label: "UNREALIZED PnL", value: fmtUsd(data.pnl, true), positive: data.pnl >= 0 },
        { label: "ACCOUNT VALUE", value: fmtUsd(data.acct), positive: false },
        { label: "DISTRIBUTED TO HOLDERS", value: fmtUsd(data.distributed), positive: true },
        { label: "HOLDERS", value: data.holders.toLocaleString("en-US"), positive: false },
        { label: "LEVERAGE", value: "5.0x LONG", positive: false },
    ];
    return (
        <div className="flex gap-10 px-5 shrink-0">
            {items.map((it, i) => (
                <span key={i} className="flex items-center gap-2 whitespace-nowrap">
                    <span className="text-fg-subtle uppercase tracking-wider">{it.label}</span>
                    <span className={it.positive ? "text-fg-accent" : "text-fg-muted"}>{it.value}</span>
                </span>
            ))}
        </div>
    );
}

export function TickerStrip() {
    const [data, setData] = useState<TickerData>(placeholderData);

    useEffect(() => {
        let alive = true;
        async function poll() {
            const snap = await getPosition();
            if (!alive) return;
            if (snap?.pos) {
                setData({
                    mark: snap.mark,
                    pnl: snap.pos.unrealizedPnl,
                    pnlPct: (snap.mark - snap.pos.entryPx) / snap.pos.entryPx,
                    acct: snap.accountValue,
                    distributed: 0, // TODO from Distributor totals
                    holders: 0, // TODO from indexer
                });
            }
        }
        poll();
        const id = setInterval(poll, 5_000);
        return () => {
            alive = false;
            clearInterval(id);
        };
    }, []);

    return (
        <div
            className="overflow-hidden bg-bg-deep border-b border-bg-border-faint font-mono tabular text-[12px]"
            style={{ height: 34 }}
            role="status"
            aria-label="Live treasury ticker"
        >
            <div className="flex h-full items-center animate-spcxmarquee" style={{ width: "200%" }}>
                <TickerSegment data={data} />
                <TickerSegment data={data} />
            </div>
        </div>
    );
}
