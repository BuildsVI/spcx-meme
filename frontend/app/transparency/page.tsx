"use client";

import { useEffect, useState } from "react";
import { useReadContract } from "wagmi";
import Link from "next/link";
import { Activity, ExternalLink, RefreshCw } from "lucide-react";
import { StatCard } from "@/components/StatCard";
import { getPosition, getTelemetry, type PositionSnapshot, type TelemetryFeed } from "@/lib/api";
import {
    ADDRESSES,
    SPCX_TOKEN_ABI,
    ERC20_ABI,
    etherscanAddress,
    etherscanTx,
    arbiscanTx,
} from "@/lib/contracts";
import { formatUsd, formatPct, formatToken, timeAgo, shortAddress } from "@/lib/utils";

export default function TransparencyPage() {
    const [position, setPosition] = useState<PositionSnapshot | null>(null);
    const [telemetry, setTelemetry] = useState<TelemetryFeed | null>(null);
    const [refreshAt, setRefreshAt] = useState(Date.now());

    const { data: totalSupply } = useReadContract({
        address: ADDRESSES.spcxToken,
        abi: SPCX_TOKEN_ABI,
        functionName: "totalSupply",
    });
    const { data: accumulatedTax } = useReadContract({
        address: ADDRESSES.spcxToken,
        abi: SPCX_TOKEN_ABI,
        functionName: "accumulatedTax",
    });
    const { data: routerBalance } = useReadContract({
        address: ADDRESSES.spcxToken,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [ADDRESSES.treasuryRouter],
    });

    useEffect(() => {
        let live = true;
        Promise.all([getPosition(), getTelemetry(0, 50)]).then(([p, t]) => {
            if (!live) return;
            setPosition(p);
            setTelemetry(t);
        });
        const id = setInterval(() => setRefreshAt(Date.now()), 30_000);
        return () => {
            live = false;
            clearInterval(id);
        };
    }, [refreshAt]);

    const pnl = position?.pos?.unrealizedPnl ?? 0;
    const pnlTone =
        pnl > 0 ? "positive" : pnl < 0 ? "negative" : "default";

    return (
        <div className="max-w-content mx-auto px-4 sm:px-6 py-12">
            <header className="flex items-end justify-between gap-4 flex-wrap mb-8">
                <div>
                    <h1 className="text-3xl font-semibold tracking-tight">Transparency dashboard</h1>
                    <p className="text-fg-muted mt-1">
                        Live data from the executor and on-chain state.
                        Updates every 30 seconds.
                    </p>
                </div>
                <button
                    onClick={() => setRefreshAt(Date.now())}
                    className="inline-flex items-center gap-2 text-sm text-fg-muted hover:text-fg px-3 py-1.5 rounded border border-bg-border"
                >
                    <RefreshCw size={14} /> Refresh
                </button>
            </header>

            {/* Position */}
            <section className="mb-12">
                <h2 className="text-sm uppercase tracking-widest text-fg-muted mb-3">
                    Hyperliquid position
                </h2>
                {position?.pos ? (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <StatCard
                            label="Position size"
                            value={`${position.pos.size.toFixed(2)} SPCX`}
                            sub={`Entry $${position.pos.entryPx.toFixed(2)}`}
                        />
                        <StatCard
                            label="Mark price"
                            value={`$${position.mark.toFixed(2)}`}
                            sub={`Liq. $${position.pos.liquidationPx?.toFixed(2) ?? "—"}`}
                            tone={position.pos.liquidationPx && position.mark < position.pos.liquidationPx * 1.15 ? "warn" : "default"}
                        />
                        <StatCard
                            label="Unrealized P&L"
                            value={formatUsd(position.pos.unrealizedPnl)}
                            sub={`${formatPct((position.mark - position.pos.entryPx) / position.pos.entryPx)} vs entry`}
                            tone={pnlTone}
                        />
                        <StatCard
                            label="Account value"
                            value={formatUsd(position.accountValue)}
                            sub={`Leverage ${position.pos.leverage.toFixed(1)}x`}
                        />
                    </div>
                ) : position ? (
                    <div className="rounded border border-bg-border bg-bg-elevated p-6 text-fg-muted text-sm">
                        No open position. Treasury is currently flat — waiting on next sweep
                        threshold or paused.
                    </div>
                ) : (
                    <div className="rounded border border-bg-border bg-bg-elevated p-6 text-fg-muted text-sm">
                        Executor offline or not yet deployed.
                    </div>
                )}
            </section>

            {/* Treasury on-chain */}
            <section className="mb-12">
                <h2 className="text-sm uppercase tracking-widest text-fg-muted mb-3">
                    Treasury on-chain (Ethereum L1)
                </h2>
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                    <StatCard
                        label="Total supply"
                        value={
                            totalSupply !== undefined
                                ? formatToken(totalSupply as bigint, 18, 0)
                                : "—"
                        }
                    />
                    <StatCard
                        label="Tax pending in token"
                        value={
                            accumulatedTax !== undefined
                                ? formatToken(accumulatedTax as bigint, 18, 0)
                                : "—"
                        }
                        sub="Awaiting sweepTax() call"
                    />
                    <StatCard
                        label="Tax pending in router"
                        value={
                            routerBalance !== undefined
                                ? formatToken(routerBalance as bigint, 18, 0)
                                : "—"
                        }
                        sub="Awaiting swap + bridge"
                    />
                </div>

                <div className="mt-4 text-xs text-fg-muted">
                    <Link
                        href={etherscanAddress(ADDRESSES.treasuryRouter)}
                        target="_blank"
                        className="underline hover:text-fg inline-flex items-center gap-1"
                    >
                        Treasury Router on Etherscan <ExternalLink size={11} />
                    </Link>
                </div>
            </section>

            {/* Telemetry */}
            <section>
                <h2 className="text-sm uppercase tracking-widest text-fg-muted mb-3 flex items-center gap-2">
                    <Activity size={14} /> Executor actions
                </h2>
                {telemetry && telemetry.entries.length > 0 ? (
                    <ol className="divide-y divide-bg-border border border-bg-border rounded bg-bg-elevated">
                        {telemetry.entries
                            .slice()
                            .reverse()
                            .slice(0, 30)
                            .map((entry) => (
                                <TelemetryRow key={entry.id} entry={entry} />
                            ))}
                    </ol>
                ) : (
                    <div className="rounded border border-bg-border bg-bg-elevated p-6 text-fg-muted text-sm">
                        No actions recorded yet.
                    </div>
                )}
            </section>
        </div>
    );
}

function TelemetryRow({ entry }: { entry: { id: number; ts: string; action: Record<string, unknown> & { kind: string } } }) {
    const kind = entry.action.kind;
    const label = LABELS[kind] ?? kind;
    const txHash = entry.action.txHash as string | undefined;
    const isArb = ["bridge_receive_arb", "bridge_deposit_hl"].includes(kind);

    return (
        <li className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <div className="flex items-center gap-3 min-w-0">
                <span className="text-fg-subtle font-mono text-xs">
                    #{String(entry.id).padStart(5, "0")}
                </span>
                <span className="font-medium">{label}</span>
                <Summary action={entry.action} />
            </div>
            <div className="flex items-center gap-3 shrink-0">
                {txHash && (
                    <Link
                        href={isArb ? arbiscanTx(txHash as `0x${string}`) : etherscanTx(txHash as `0x${string}`)}
                        target="_blank"
                        className="text-fg-muted hover:text-fg inline-flex items-center gap-1 text-xs"
                    >
                        {shortAddress(txHash, 4)} <ExternalLink size={11} />
                    </Link>
                )}
                <span className="text-fg-subtle text-xs">{timeAgo(entry.ts)}</span>
            </div>
        </li>
    );
}

function Summary({ action }: { action: Record<string, unknown> & { kind: string } }) {
    switch (action.kind) {
        case "sweep_tax_token":
        case "sweep_router":
            return (
                <span className="text-fg-muted text-xs">
                    amount {(action as any).amount ?? (action as any).usdcOut}
                </span>
            );
        case "initial_open":
        case "scale_up":
            return (
                <span className="text-fg-muted text-xs">
                    ${(action as any).deployable?.toFixed?.(0)} deployed
                </span>
            );
        case "tp_partial":
            return (
                <span className="text-ok text-xs">
                    +{((action as any).upPct * 100).toFixed(1)}% TP rung {(action as any).rungIdx + 1}
                </span>
            );
        case "paused":
            return <span className="text-danger text-xs">{(action as any).reason}</span>;
        default:
            return null;
    }
}

const LABELS: Record<string, string> = {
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
