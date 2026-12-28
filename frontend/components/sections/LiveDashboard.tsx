"use client";

import { useEffect, useRef, useState } from "react";
import { getPosition, getTelemetry, type TelemetryEntry } from "@/lib/api";
import { etherscanTx, arbiscanTx } from "@/lib/contracts";
import { timeAgo, shortAddress } from "@/lib/utils";

function fmtUsd(n: number, decimals = 0): string {
    return `$${n.toLocaleString("en-US", { maximumFractionDigits: decimals })}`;
}
function fmtPct(n: number): string {
    const sign = n >= 0 ? "+" : "";
    return `${sign}${(n * 100).toFixed(2)}%`;
}

const ACTION_LABELS: Record<string, string> = {
    initial_open: "Opened initial long",
    scale_up: "Scaled up position",
    close_partial: "Closed partial",
    tp_partial: "Take-profit rung hit",
    set_stop_loss: "Set stop-loss",
    set_leverage: "Set leverage",
    cancel_all: "Cancelled all orders",
    sweep_tax_token: "sweepTax (token)",
    sweep_router: "TreasuryRouter.sweep",
    bridge_receive_arb: "CCTP receive (Arb)",
    bridge_deposit_hl: "Bridge2 deposit (HL)",
    withdraw: "Withdrew from HL",
    approve_agent: "Approved agent wallet",
    paused: "PAUSED",
    resumed: "Resumed",
    merkle_root_published: "Published epoch root",
};

export function LiveDashboard() {
    const [acct, setAcct] = useState<number | null>(null);
    const [mark, setMark] = useState<number | null>(null);
    const [entry, setEntry] = useState<number | null>(null);
    const [size, setSize] = useState<number | null>(null);
    const [liq, setLiq] = useState<number | null>(null);
    const [pnl, setPnl] = useState<number | null>(null);
    const [series, setSeries] = useState<number[]>([]);
    const [feed, setFeed] = useState<TelemetryEntry[]>([]);
    const seriesRef = useRef<number[]>([]);

    useEffect(() => {
        let alive = true;
        async function poll() {
            const [snap, tel] = await Promise.all([getPosition(), getTelemetry(0, 6)]);
            if (!alive) return;
            if (snap?.pos) {
                setAcct(snap.accountValue);
                setMark(snap.mark);
                setEntry(snap.pos.entryPx);
                setSize(snap.pos.size);
                setLiq(snap.pos.liquidationPx);
                setPnl(snap.pos.unrealizedPnl);
                seriesRef.current = [...seriesRef.current.slice(-63), snap.accountValue];
                setSeries(seriesRef.current);
            }
            if (tel?.entries) {
                setFeed(tel.entries.slice().reverse().slice(0, 4));
            }
        }
        poll();
        const id = setInterval(poll, 5_000);
        return () => {
            alive = false;
            clearInterval(id);
        };
    }, []);

    const pnlPct = mark && entry ? (mark - entry) / entry : 0;

    return (
        <section id="live" className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                {/* Header */}
                <div className="flex items-end justify-between gap-4 flex-wrap mb-8">
                    <div>
                        <div className="inline-flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-fg-accent mb-3">
                            <span className="w-2 h-2 bg-fg-accent rounded-full animate-spcxpulse" />
                            Live position
                        </div>
                        <h2 className="font-display font-semibold text-[38px] leading-tight tracking-tight text-fg">
                            The wallet, in real time
                        </h2>
                        <p className="mt-3 text-[15.5px] text-fg-muted max-w-[640px]">
                            Treasury account, position, and every agent action since launch.
                            Pulled directly from Hyperliquid and the executor — verifiable on-chain.
                        </p>
                    </div>
                    <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-fg-subtle border border-bg-border bg-bg-elevated rounded-full px-3 py-[6px]">
                        <span className="w-1.5 h-1.5 bg-fg-accent rounded-full animate-spcxpulse" />
                        Synced · updates every block
                    </div>
                </div>

                {/* Top row: chart card + position facts */}
                <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-4 mb-4">
                    <ChartCard
                        value={acct}
                        pnlPct={pnlPct}
                        series={series}
                    />
                    <PositionFactsCard
                        mark={mark}
                        entry={entry}
                        size={size}
                        liq={liq}
                        pnl={pnl}
                    />
                </div>

                {/* Distribution row */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                    <DistroCard
                        label="Distributed to holders · lifetime"
                        value="—"
                        sub="Streamed weekly, every epoch."
                        accent
                    />
                    <DistroCard
                        label="This week's epoch · accruing"
                        value="—"
                        sub="Will be Merkle-rooted Sundays 00:00 UTC."
                    />
                    <DistroCard
                        label="Next distribution in"
                        value="—"
                        sub="Pro-rata to every eligible holder."
                    />
                </div>

                {/* Agent activity feed */}
                <ActivityFeed feed={feed} />
            </div>
        </section>
    );
}

function ChartCard({
    value,
    pnlPct,
    series,
}: {
    value: number | null;
    pnlPct: number;
    series: number[];
}) {
    // Build SVG sparkline path
    const w = 600;
    const h = 200;
    let linePath = "";
    let areaPath = "";
    if (series.length >= 2) {
        const min = Math.min(...series);
        const max = Math.max(...series);
        const range = max - min || 1;
        const step = w / (series.length - 1);
        const points = series.map((v, i) => {
            const x = i * step;
            const y = h - ((v - min) / range) * (h - 20) - 10;
            return [x, y] as const;
        });
        linePath = "M " + points.map((p) => `${p[0]} ${p[1]}`).join(" L ");
        areaPath = linePath + ` L ${w} ${h} L 0 ${h} Z`;
    }

    return (
        <div className="bg-bg-panel border border-bg-border rounded-[18px] p-6">
            <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">
                Account value · 30d
            </p>
            <div className="mt-2 flex items-baseline gap-3 flex-wrap">
                <span className="font-mono tabular text-[34px] font-semibold text-fg">
                    {value != null ? `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : "—"}
                </span>
                {value != null && (
                    <span
                        className={`inline-flex items-center gap-1 text-[12px] font-mono tabular px-2 py-1 rounded-full border ${
                            pnlPct >= 0
                                ? "bg-[rgba(163,230,53,0.1)] border-[rgba(163,230,53,0.25)] text-fg-accent"
                                : "bg-[rgba(239,68,68,0.1)] border-[rgba(239,68,68,0.25)] text-danger"
                        }`}
                    >
                        {pnlPct >= 0 ? "▲" : "▼"} {fmtPct(pnlPct)}
                    </span>
                )}
            </div>
            <div className="mt-5" style={{ height: 210 }}>
                {series.length >= 2 ? (
                    <svg
                        viewBox={`0 0 ${w} ${h}`}
                        preserveAspectRatio="none"
                        width="100%"
                        height="100%"
                    >
                        <defs>
                            <linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" className="chart-grad-start" />
                                <stop offset="100%" className="chart-grad-end" />
                            </linearGradient>
                        </defs>
                        <path d={areaPath} fill="url(#chartGrad)" />
                        <path d={linePath} stroke="#a3e635" strokeWidth="2" fill="none" />
                    </svg>
                ) : (
                    <div className="h-full flex items-center justify-center text-fg-subtle text-sm">
                        Waiting for executor data…
                    </div>
                )}
            </div>
        </div>
    );
}

function PositionFactsCard({
    mark,
    entry,
    size,
    liq,
    pnl,
}: {
    mark: number | null;
    entry: number | null;
    size: number | null;
    liq: number | null;
    pnl: number | null;
}) {
    return (
        <div className="bg-bg-panel border border-bg-border rounded-[18px] p-6">
            <div className="flex items-center justify-between mb-5">
                <span className="font-display font-semibold text-[15px] text-fg">SPCX-PERP</span>
                <span className="text-[11px] font-mono tabular px-2 py-1 rounded-full border bg-[rgba(163,230,53,0.1)] border-[rgba(163,230,53,0.25)] text-fg-accent">
                    5.0× LONG
                </span>
            </div>
            <dl className="text-[13.5px]">
                <Row label="Mark price" value={mark ? fmtUsd(mark, 2) : "—"} />
                <Row label="Entry price" value={entry ? fmtUsd(entry, 2) : "—"} />
                <Row label="Position size" value={size != null ? `${size.toFixed(2)} SPCX` : "—"} />
                <Row label="Liquidation" value={liq ? fmtUsd(liq, 2) : "—"} />
                <Row
                    label="Unrealized PnL"
                    value={pnl != null ? fmtUsd(pnl, 2) : "—"}
                    accent={pnl != null && pnl >= 0}
                    last
                />
            </dl>
        </div>
    );
}

function Row({
    label,
    value,
    accent,
    last,
}: {
    label: string;
    value: string;
    accent?: boolean;
    last?: boolean;
}) {
    return (
        <div className={`flex items-center justify-between py-[14px] ${last ? "" : "border-b border-bg-hairline"}`}>
            <dt className="text-fg-muted">{label}</dt>
            <dd className={`font-mono tabular ${accent ? "text-fg-accent" : "text-fg"}`}>{value}</dd>
        </div>
    );
}

function DistroCard({
    label,
    value,
    sub,
    accent,
}: {
    label: string;
    value: string;
    sub: string;
    accent?: boolean;
}) {
    return (
        <div className="bg-bg-panel border border-bg-border rounded-[18px] p-6">
            <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">{label}</p>
            <p
                className={`mt-2 font-mono tabular text-[28px] font-semibold ${
                    accent ? "text-fg-accent" : "text-fg"
                }`}
            >
                {value}
            </p>
            <p className="mt-2 text-[12px] text-fg-muted">{sub}</p>
        </div>
    );
}

function ActivityFeed({ feed }: { feed: TelemetryEntry[] }) {
    return (
        <div className="bg-bg-panel border border-bg-border rounded-[18px] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-bg-hairline">
                <div className="flex items-center gap-2">
                    <span className="w-2 h-2 bg-fg-accent rounded-full animate-spcxpulse" />
                    <span className="font-display font-semibold text-[15px] text-fg">Agent activity</span>
                </div>
                <span className="text-[11px] text-fg-subtle uppercase tracking-wider">
                    every action is an onchain tx
                </span>
            </div>
            {feed.length > 0 ? (
                <ul>
                    {feed.map((e) => (
                        <FeedRow key={e.id} entry={e} />
                    ))}
                </ul>
            ) : (
                <div className="px-6 py-10 text-center text-fg-subtle text-sm">
                    Waiting for the first agent action.
                </div>
            )}
        </div>
    );
}

function FeedRow({ entry }: { entry: TelemetryEntry }) {
    const kind = entry.action.kind;
    const label = ACTION_LABELS[kind] ?? kind;
    const txHash = (entry.action as Record<string, unknown>).txHash as string | undefined;
    const isArb = ["bridge_receive_arb", "bridge_deposit_hl"].includes(kind);
    const positive = ["tp_partial", "initial_open", "scale_up", "withdraw"].includes(kind);
    return (
        <li className="flex items-center justify-between gap-4 px-6 py-[14px] border-b border-bg-hairline last:border-b-0 text-[14px]">
            <div className="flex items-center gap-4 min-w-0">
                <span className="font-mono text-[12px] text-fg-subtle">
                    #{String(entry.id).padStart(5, "0")}
                </span>
                <span className="text-fg-body">{label}</span>
                <span
                    className={`text-[11px] font-mono uppercase tracking-wider px-2 py-1 rounded ${
                        positive
                            ? "bg-[rgba(163,230,53,0.1)] text-fg-accent"
                            : "bg-bg-surface text-fg-muted"
                    }`}
                >
                    {positive ? "GAIN" : "OPS"}
                </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
                {txHash && (
                    <a
                        href={isArb ? arbiscanTx(txHash as `0x${string}`) : etherscanTx(txHash as `0x${string}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[12px] text-fg-muted hover:text-fg-body"
                    >
                        {shortAddress(txHash, 4)}
                    </a>
                )}
                <span className="text-[12px] text-fg-subtle">{timeAgo(entry.ts)}</span>
            </div>
        </li>
    );
}
