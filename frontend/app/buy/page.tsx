"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ArrowRight, AlertTriangle, ExternalLink, ShieldCheck } from "lucide-react";
import {
    DisclaimerModal,
    hasAcceptedDisclaimer,
    clearAcceptance,
} from "@/components/DisclaimerModal";
import { ADDRESSES, uniswapBuyUrl, etherscanAddress } from "@/lib/contracts";

export default function BuyPage() {
    const [showModal, setShowModal] = useState(false);
    const [accepted, setAccepted] = useState(false);

    useEffect(() => {
        setAccepted(hasAcceptedDisclaimer());
    }, []);

    const zero = "0x0000000000000000000000000000000000000000";
    const deployed = ADDRESSES.spcxToken !== zero;

    return (
        <div className="max-w-content mx-auto px-4 sm:px-6 py-12 sm:py-16">
            <h1 className="text-3xl font-semibold tracking-tight mb-2">Buy $SPCX strategy</h1>
            <p className="text-fg-muted max-w-prose">
                Purchases route through Uniswap V2. There is no proprietary swap router.
                You can also paste the token contract directly into any wallet or
                aggregator.
            </p>

            {!deployed && (
                <div className="mt-8 rounded border border-warn/40 bg-warn/5 p-5 max-w-prose">
                    <div className="flex items-center gap-2 text-warn font-medium">
                        <AlertTriangle size={18} />
                        Not yet deployed to mainnet
                    </div>
                    <p className="text-sm text-fg-muted mt-2 leading-relaxed">
                        The token contract is not live yet. Until then, the Buy button is disabled. Subscribe to
                        the transparency page for updates.
                    </p>
                </div>
            )}

            <div className="mt-10 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Buy card */}
                <div className="rounded border border-bg-border bg-bg-elevated p-6">
                    <h2 className="font-semibold text-lg mb-4">Step-by-step</h2>
                    <ol className="space-y-4 text-sm">
                        <Step n={1} title="Read and accept the risk disclaimer">
                            Five mandatory acknowledgments. You only have to do this once per
                            browser; we record it locally.
                            {accepted ? (
                                <span className="block mt-1 text-ok text-xs">
                                    ✓ Already accepted (
                                    <button
                                        className="underline"
                                        onClick={() => {
                                            clearAcceptance();
                                            setAccepted(false);
                                        }}
                                    >
                                        revoke
                                    </button>
                                    )
                                </span>
                            ) : null}
                        </Step>
                        <Step n={2} title="Connect your wallet on Uniswap V2">
                            We open the Uniswap interface with our token pre-filled. Uniswap is
                            the official Ethereum DEX; we do not custody or intermediate.
                        </Step>
                        <Step n={3} title="Set slippage to at least 10%">
                            8% buy tax + Uniswap fee + price impact. Going below 10% will revert
                            the trade.
                        </Step>
                        <Step n={4} title="Confirm in your wallet">
                            Confirm the swap on Uniswap and then in your wallet. The tax is
                            deducted automatically inside the token contract.
                        </Step>
                    </ol>

                    <div className="mt-6 pt-6 border-t border-bg-border">
                        {accepted ? (
                            <a
                                href={deployed ? uniswapBuyUrl() : "#"}
                                target="_blank"
                                rel="noreferrer"
                                className={
                                    deployed
                                        ? "inline-flex w-full justify-center items-center gap-2 bg-fg-accent text-bg px-5 py-3 rounded font-medium hover:bg-fg-accent/90 transition-colors"
                                        : "inline-flex w-full justify-center items-center gap-2 bg-bg-border text-fg-subtle px-5 py-3 rounded font-medium cursor-not-allowed"
                                }
                                aria-disabled={!deployed}
                            >
                                Open Uniswap V2 with $SPCX <ExternalLink size={16} />
                            </a>
                        ) : (
                            <button
                                onClick={() => setShowModal(true)}
                                className="inline-flex w-full justify-center items-center gap-2 bg-fg-accent text-bg px-5 py-3 rounded font-medium hover:bg-fg-accent/90 transition-colors"
                            >
                                Read and accept the 5 risks <ArrowRight size={16} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Token info card */}
                <div className="rounded border border-bg-border bg-bg-elevated p-6">
                    <h2 className="font-semibold text-lg mb-4">Token info</h2>
                    <dl className="space-y-3 text-sm">
                        <Row label="Symbol" value="SPCXS" mono />
                        <Row label="Name" value="$SPCX strategy" />
                        <Row label="Decimals" value="18" mono />
                        <Row label="Supply" value="1,000,000,000" mono />
                        <Row label="Buy tax" value="8%" mono />
                        <Row label="Sell tax" value="8%" mono />
                        <Row label="Wallet-to-wallet" value="0% (no tax)" mono />
                        <Row label="Max tax (hard cap)" value="10%" mono />
                        <Row label="Tax change timelock" value="48h" mono />
                        <Row label="LP" value="Uniswap V2 / WETH pair, 90 days locked" />
                        <Row
                            label="Contract"
                            value={
                                deployed ? (
                                    <Link
                                        href={etherscanAddress(ADDRESSES.spcxToken)}
                                        target="_blank"
                                        className="underline text-fg-muted hover:text-fg font-mono text-xs break-all"
                                    >
                                        {ADDRESSES.spcxToken}
                                    </Link>
                                ) : (
                                    <span className="text-fg-subtle">Pending deploy</span>
                                )
                            }
                        />
                    </dl>

                    <div className="mt-6 pt-6 border-t border-bg-border flex items-center gap-2 text-sm text-fg-muted">
                        <ShieldCheck size={16} className="text-ok" />
                        Ownership renounced post-deploy. Tax cannot exceed 10%, ever.
                    </div>
                </div>
            </div>

            <DisclaimerModal
                open={showModal}
                onAccepted={() => {
                    setShowModal(false);
                    setAccepted(true);
                }}
                onCancelled={() => setShowModal(false)}
            />
        </div>
    );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
    return (
        <li className="flex gap-3">
            <span className="font-mono text-fg-accent text-xs pt-1">
                {String(n).padStart(2, "0")}
            </span>
            <div>
                <p className="font-medium">{title}</p>
                <p className="text-fg-muted mt-0.5 text-xs leading-relaxed">{children}</p>
            </div>
        </li>
    );
}

function Row({
    label,
    value,
    mono,
}: {
    label: string;
    value: React.ReactNode;
    mono?: boolean;
}) {
    return (
        <div className="flex justify-between items-start gap-3">
            <dt className="text-fg-muted shrink-0">{label}</dt>
            <dd className={mono ? "font-mono tabular-nums text-fg" : "text-fg text-right"}>
                {value}
            </dd>
        </div>
    );
}
