"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getPosition } from "@/lib/api";

function fmtUsd(n: number, decimals = 0): string {
    return `$${n.toLocaleString("en-US", { maximumFractionDigits: decimals })}`;
}

export function HeroSection() {
    const [acct, setAcct] = useState<number | null>(null);
    const [pnl, setPnl] = useState<number | null>(null);

    useEffect(() => {
        let alive = true;
        async function poll() {
            const snap = await getPosition();
            if (!alive) return;
            if (snap?.pos) {
                setAcct(snap.accountValue);
                setPnl(snap.pos.unrealizedPnl);
            }
        }
        poll();
        const id = setInterval(poll, 5_000);
        return () => {
            alive = false;
            clearInterval(id);
        };
    }, []);

    function scrollToId(id: string) {
        const el = document.getElementById(id);
        if (el) {
            const top = el.getBoundingClientRect().top + window.scrollY - 70;
            window.scrollTo({ top, behavior: "smooth" });
        }
    }

    return (
        <section className="relative overflow-hidden border-b border-bg-border-faint">
            {/* Background decoration */}
            <div className="absolute inset-0 hero-grid pointer-events-none" />
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[520px] hero-glow animate-spcxglow pointer-events-none" />

            <div className="relative max-w-content mx-auto px-6 pt-[72px] pb-[64px]">
                {/* Eyebrow pill */}
                <div className="inline-flex items-center gap-2 border border-bg-border bg-bg-elevated rounded-full px-[14px] py-[6px] text-[12px] uppercase tracking-[0.14em] text-fg-muted mb-7">
                    <span className="w-[7px] h-[7px] bg-fg-accent rounded-full animate-spcxpulse" />
                    Autonomous · Non-custodial · Onchain
                </div>

                {/* H1 */}
                <h1 className="font-display font-semibold text-[64px] sm:text-[68px] leading-[1.02] tracking-[-0.025em] max-w-[800px]">
                    <span className="text-fg block">A token that trades itself.</span>
                    <span className="text-fg-accent block">And pays you to hold it.</span>
                </h1>

                {/* Sub */}
                <p className="mt-7 text-[18px] leading-[1.6] text-fg-muted max-w-[620px]">
                    Every $SPCX trade funds a treasury{" "}
                    <span className="text-fg-body">no human can touch.</span>{" "}
                    Autonomous agents push it into a 5× long on SPCX-PERP, take profit on a
                    ladder, and stream realized gains back to every holder.{" "}
                    <span className="text-fg-body">Every week, automatically.</span>
                </p>

                {/* Buttons */}
                <div className="mt-9 flex flex-wrap gap-3">
                    <button
                        onClick={() => scrollToId("buy")}
                        className="bg-fg-accent text-bg px-5 py-3 rounded-[9px] font-semibold text-[14px] hover:bg-fg-accent-hover transition-colors"
                    >
                        Buy $SPCX
                    </button>
                    <button
                        onClick={() => scrollToId("live")}
                        className="bg-bg-elevated border border-bg-border text-fg-body px-5 py-3 rounded-[9px] font-semibold text-[14px] hover:border-fg-muted transition-colors flex items-center gap-2"
                    >
                        <span className="w-2 h-2 bg-fg-accent rounded-full animate-spcxpulse" />
                        Watch the position live
                    </button>
                </div>

                {/* Stat rail */}
                <div className="mt-14 grid grid-cols-2 md:grid-cols-4 bg-[#1c1d23] rounded-2xl overflow-hidden gap-px">
                    <StatRailCell label="Treasury account value" value={acct ? fmtUsd(acct) : "—"} />
                    <StatRailCell
                        label="Unrealized PnL"
                        value={pnl != null ? fmtUsd(pnl, 2) : "—"}
                        accent
                    />
                    <StatRailCell label="Paid to holders" value="—" />
                    <StatRailCell label="Holders" value="—" />
                </div>
            </div>
        </section>
    );
}

function StatRailCell({
    label,
    value,
    accent,
}: {
    label: string;
    value: string;
    accent?: boolean;
}) {
    return (
        <div className="bg-bg-panel px-6 py-[22px]">
            <p className="text-[11px] uppercase tracking-[0.1em] text-fg-subtle">{label}</p>
            <p
                className={`mt-2 font-mono tabular text-[30px] font-semibold ${
                    accent ? "text-fg-accent" : "text-fg"
                }`}
            >
                {value}
            </p>
        </div>
    );
}
