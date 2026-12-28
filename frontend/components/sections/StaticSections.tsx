"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
    DisclaimerModal,
    hasAcceptedDisclaimer,
} from "@/components/DisclaimerModal";
import { ADDRESSES, uniswapBuyUrl, etherscanAddress } from "@/lib/contracts";
import { shortAddress } from "@/lib/utils";

// ============================================================
//                       AUTONOMY BANNER
// ============================================================

export function AutonomyBanner() {
    return (
        <section className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[72px]">
                <div className="relative overflow-hidden rounded-[20px] border border-[rgba(163,230,53,0.22)] bg-gradient-to-b from-[rgba(163,230,53,0.05)] to-[rgba(163,230,53,0.01)] p-12">
                    <div className="absolute inset-0 banner-glow pointer-events-none" />
                    <div className="relative max-w-[800px]">
                        <p className="text-[12px] uppercase tracking-[0.14em] text-fg-accent mb-3">
                            Nobody is at the wheel
                        </p>
                        <h2 className="font-display font-semibold text-[36px] leading-[1.15] tracking-tight text-fg">
                            There is no admin key.
                            <br />
                            There is no off switch.
                            <br />
                            There is no human who can move this money.
                        </h2>
                        <p className="mt-6 text-[16px] leading-[1.65] text-fg-muted max-w-[680px]">
                            Token ownership was renounced post-deploy. The treasury contract
                            is non-upgradable. The trading bot signs only via HSM keys that
                            can <span className="text-fg-body">trade, never withdraw</span>.
                            Profits flow to a Merkle distributor whose roots are signed by a
                            multisig of holders.
                        </p>
                    </div>
                </div>
            </div>
        </section>
    );
}

// ============================================================
//                       MECHANISM
// ============================================================

const MECHANISM_STEPS = [
    {
        idx: "01",
        title: "Trade taxes the pool",
        body: "8% on buys and sells flows to the treasury. Non-upgradable. Hard-capped at 10%. Can only decrease via a 48-hour timelock.",
    },
    {
        idx: "02",
        title: "Sweeps to USDC",
        body: "A permissionless keeper triggers the swap on Uniswap V2 with slippage and TWAP protection, sent via Flashbots Protect to prevent sandwiches.",
    },
    {
        idx: "03",
        title: "Bridges to Hyperliquid",
        body: "USDC → Arbitrum (Circle CCTP) → Hyperliquid Bridge2. Round-trip ~15 minutes. Visible on-chain at every step.",
    },
    {
        idx: "04",
        title: "Agent works the long",
        body: "An AWS-KMS-signed bot opens or scales a 5× long SPCX-PERP. Stop-loss sits 10% under entry. Take-profit ladder: 25% @ +20%, 25% @ +40%, 50% runner.",
    },
    {
        idx: "05",
        title: "Profit flows to you",
        body: "Realized PnL is withdrawn to L1, a Merkle snapshot of holders is published, and your share lands in your wallet on claim. Weekly, pro-rata, automatic.",
        accent: true,
    },
];

export function MechanismGrid() {
    return (
        <section id="mechanism" className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                <div className="mb-12">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-fg-muted mb-3">
                        The machine
                    </p>
                    <h2 className="font-display font-semibold text-[38px] leading-tight tracking-tight text-fg">
                        How the agent wallet works
                    </h2>
                    <p className="mt-4 text-[15.5px] text-fg-muted max-w-[680px]">
                        Five contracts, three KMS keys, and one bot. End-to-end transparency.
                    </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-[14px]">
                    {MECHANISM_STEPS.map((step) => (
                        <div
                            key={step.idx}
                            className={`bg-bg-panel border rounded-[16px] px-5 py-[22px] ${
                                step.accent
                                    ? "border-[rgba(163,230,53,0.3)]"
                                    : "border-bg-border"
                            }`}
                        >
                            <p className="font-mono tabular text-[12px] text-fg-accent mb-3">
                                {step.idx}
                            </p>
                            <h3
                                className={`font-display font-semibold text-[16px] leading-tight mb-2 ${
                                    step.accent ? "text-fg-accent" : "text-fg"
                                }`}
                            >
                                {step.title}
                            </h3>
                            <p className="text-[13px] leading-[1.55] text-fg-muted">
                                {step.body}
                            </p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}

// ============================================================
//                       TRUST GRID
// ============================================================

const TRUST_STATS = [
    { stat: "0%", title: "Team allocation", body: "Every token launched into liquidity. No vested team supply, no insider unlocks." },
    { stat: "100%", title: "Onchain & provable", body: "Every action — sweep, bridge, trade, distribution — is a verifiable Ethereum or Arbitrum tx." },
    { stat: "HSM", title: "Keys can't withdraw", body: "The agent's signing key lives in an HSM-bound AWS KMS. It can trade. It cannot move money." },
    { stat: "10%", title: "Hard tax ceiling", body: "Tax is constant 8/8 and capped at 10% in bytecode. Cannot be raised. Can only fall via 48h timelock." },
];

export function TrustGrid() {
    return (
        <section className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-[14px]">
                    {TRUST_STATS.map((t) => (
                        <div
                            key={t.title}
                            className="bg-bg-panel border border-bg-border rounded-[16px] p-6"
                        >
                            <p className="font-mono tabular font-semibold text-fg-accent text-[34px] mb-3">
                                {t.stat}
                            </p>
                            <h3 className="font-display font-semibold text-[15px] text-fg mb-2">
                                {t.title}
                            </h3>
                            <p className="text-[13px] leading-[1.55] text-fg-muted">{t.body}</p>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}

// ============================================================
//                       BUY (disclaimer-gated)
// ============================================================

export function BuySection() {
    const [accepted, setAccepted] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);

    useEffect(() => {
        setAccepted(hasAcceptedDisclaimer());
    }, []);

    const zero = "0x0000000000000000000000000000000000000000";
    const deployed = ADDRESSES.spcxToken !== zero;

    return (
        <section id="buy" className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                <div className="mb-12">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-fg-muted mb-3">
                        Get in
                    </p>
                    <h2 className="font-display font-semibold text-[38px] leading-tight tracking-tight text-fg">
                        How to buy $SPCX
                    </h2>
                    <p className="mt-4 text-[15.5px] text-fg-muted max-w-[680px]">
                        Trades route through Uniswap V2. There is no proprietary router. You
                        can also paste the contract into any wallet.
                    </p>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-4">
                    {/* Steps card */}
                    <div className="bg-bg-panel border border-bg-border rounded-[18px] p-7">
                        <ol className="space-y-6">
                            <BuyStep
                                idx="01"
                                title="Connect a wallet"
                                body="MetaMask, Rabby, Frame — anything that speaks Ethereum mainnet."
                            />
                            <BuyStep
                                idx="02"
                                title="Open Uniswap with $SPCX pre-filled"
                                body="The link below sends you to the official Uniswap V2 interface with the contract already selected."
                            />
                            <BuyStep
                                idx="03"
                                title="Set slippage to at least 10%"
                                body="8% buy tax + pool slippage + price impact. Below 10% the swap reverts."
                            />
                        </ol>
                        <div className="mt-7 pt-7 border-t border-bg-hairline">
                            {accepted ? (
                                <a
                                    href={deployed ? uniswapBuyUrl() : "#"}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={
                                        deployed
                                            ? "block w-full text-center bg-fg-accent text-bg py-3 rounded-[9px] font-semibold text-[14px] hover:bg-fg-accent-hover transition-colors"
                                            : "block w-full text-center bg-bg-surface text-fg-subtle py-3 rounded-[9px] font-semibold text-[14px] cursor-not-allowed"
                                    }
                                    aria-disabled={!deployed}
                                >
                                    {deployed ? "Buy on Uniswap ↗" : "Pending mainnet deploy"}
                                </a>
                            ) : (
                                <button
                                    onClick={() => setModalOpen(true)}
                                    className="w-full bg-fg-accent text-bg py-3 rounded-[9px] font-semibold text-[14px] hover:bg-fg-accent-hover transition-colors"
                                >
                                    Read and accept the 5 risks →
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Token details card */}
                    <div className="bg-bg-panel border border-bg-border rounded-[18px] p-7">
                        <h3 className="font-display font-semibold text-[15px] text-fg mb-5">
                            Token details
                        </h3>
                        <dl className="text-[13.5px]">
                            <DetailRow label="Symbol" value="SPCXS" mono />
                            <DetailRow label="Supply" value="1,000,000,000" mono />
                            <DetailRow label="Buy tax" value="8%" mono />
                            <DetailRow label="Sell tax" value="8%" mono />
                            <DetailRow
                                label="Wallet → wallet"
                                value="0%"
                                mono
                                accent
                            />
                            <DetailRow label="Liquidity" value="Locked 90 days" />
                            <DetailRow label="Ownership" value="Renounced" accent />
                        </dl>
                        <div className="mt-5 pt-5 border-t border-bg-hairline">
                            <p className="text-[11px] uppercase tracking-wider text-fg-subtle mb-2">
                                Contract
                            </p>
                            {deployed ? (
                                <Link
                                    href={etherscanAddress(ADDRESSES.spcxToken)}
                                    target="_blank"
                                    className="block bg-bg-elevated rounded px-3 py-2 font-mono text-[12px] text-fg-body hover:text-fg-accent break-all"
                                >
                                    {ADDRESSES.spcxToken}
                                </Link>
                            ) : (
                                <div className="bg-bg-elevated rounded px-3 py-2 font-mono text-[12px] text-fg-subtle">
                                    0x0000…deploy pending
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            <DisclaimerModal
                open={modalOpen}
                onAccepted={() => {
                    setModalOpen(false);
                    setAccepted(true);
                }}
                onCancelled={() => setModalOpen(false)}
            />
        </section>
    );
}

function BuyStep({ idx, title, body }: { idx: string; title: string; body: string }) {
    return (
        <li className="flex gap-4">
            <span className="font-mono tabular text-fg-accent text-[14px] pt-1 w-8 shrink-0">
                {idx}
            </span>
            <div>
                <p className="font-display font-semibold text-[15px] text-fg-body">{title}</p>
                <p className="mt-1 text-[13.5px] leading-[1.55] text-fg-muted">{body}</p>
            </div>
        </li>
    );
}

function DetailRow({
    label,
    value,
    mono,
    accent,
}: {
    label: string;
    value: string;
    mono?: boolean;
    accent?: boolean;
}) {
    return (
        <div className="flex items-center justify-between py-[12px] border-b border-bg-hairline last:border-b-0">
            <dt className="text-fg-muted">{label}</dt>
            <dd
                className={`${mono ? "font-mono tabular" : ""} ${
                    accent ? "text-fg-accent" : "text-fg-body"
                }`}
            >
                {value}
            </dd>
        </div>
    );
}

// ============================================================
//                       ROADMAP
// ============================================================

const ROADMAP = [
    {
        phase: "Phase 0 · Genesis",
        status: "LIVE",
        body: "Contracts deployed, LP seeded and locked 90 days, ownership renounced. Treasury bot live and trading.",
    },
    {
        phase: "Phase 1 · Weekly distributions",
        status: "LIVE",
        body: "First Merkle snapshot, first claim window opens. Pro-rata payouts on every active holder.",
    },
    {
        phase: "Phase 2 · Independent audit",
        status: "NEXT",
        body: "Full audit report published. Findings remediated. Public post-mortem on any operational incidents.",
    },
    {
        phase: "Phase 3 · Multi-market agents",
        status: "SOON",
        body: "Agents diversify beyond SPCX-PERP into other top Hyperliquid markets. Risk parity across uncorrelated exposures.",
    },
    {
        phase: "Phase 4 · Holder-governed strategy",
        status: "SOON",
        body: "On-chain governance over leverage caps, TP ladder, and asset selection. Snapshot-weighted, time-locked execution.",
    },
];

export function Roadmap() {
    return (
        <section id="roadmap" className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                <div className="mb-12">
                    <p className="text-[12px] uppercase tracking-[0.14em] text-fg-muted mb-3">
                        The mission
                    </p>
                    <h2 className="font-display font-semibold text-[38px] leading-tight tracking-tight text-fg">
                        A self-running fund that belongs to its holders
                    </h2>
                </div>
                <div className="border-t border-bg-border">
                    {ROADMAP.map((phase, i) => (
                        <div
                            key={i}
                            className="grid grid-cols-[140px_1fr] gap-8 py-7 border-b border-bg-border"
                        >
                            <div>
                                <span
                                    className={`inline-flex items-center gap-2 text-[11px] uppercase tracking-wider font-mono ${
                                        phase.status === "LIVE"
                                            ? "text-fg-accent"
                                            : "text-fg-subtle"
                                    }`}
                                >
                                    {phase.status === "LIVE" ? (
                                        <span className="w-2 h-2 bg-fg-accent rounded-full" />
                                    ) : (
                                        <span className="w-2 h-2 border border-fg-subtle rounded-full" />
                                    )}
                                    {phase.status}
                                </span>
                            </div>
                            <div>
                                <h3 className="font-display font-semibold text-[18px] text-fg-body mb-2">
                                    {phase.phase}
                                </h3>
                                <p className="text-[14px] leading-[1.55] text-fg-muted max-w-[640px]">
                                    {phase.body}
                                </p>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </section>
    );
}

// ============================================================
//                       FINAL CTA
// ============================================================

export function FinalCTA() {
    function scrollToBuy() {
        const el = document.getElementById("buy");
        if (el) {
            const top = el.getBoundingClientRect().top + window.scrollY - 70;
            window.scrollTo({ top, behavior: "smooth" });
        }
    }
    return (
        <section className="border-b border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-[88px]">
                <div className="relative overflow-hidden rounded-[22px] border border-bg-border bg-bg-panel py-[64px] px-8 text-center">
                    <div className="absolute inset-0 cta-glow pointer-events-none" />
                    <div className="relative">
                        <h2 className="font-display font-semibold text-[46px] leading-[1.05] tracking-tight text-fg max-w-[700px] mx-auto">
                            Hold the token.
                            <br />
                            The machine does the rest.
                        </h2>
                        <div className="mt-9 flex flex-wrap gap-3 justify-center">
                            <button
                                onClick={scrollToBuy}
                                className="bg-fg-accent text-bg px-6 py-[14px] rounded-[10px] font-semibold text-[14px] hover:bg-fg-accent-hover transition-colors"
                            >
                                Buy $SPCX
                            </button>
                            <Link
                                href="/claim"
                                className="border border-bg-border text-fg-body px-6 py-[14px] rounded-[10px] font-semibold text-[14px] hover:border-fg-muted transition-colors"
                            >
                                Check your share
                            </Link>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
