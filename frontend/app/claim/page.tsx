"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
    useAccount,
    useReadContract,
    useWriteContract,
    useWaitForTransactionReceipt,
} from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Loader2, ExternalLink, AlertCircle, Check } from "lucide-react";
import { ADDRESSES, DISTRIBUTOR_ABI, SPCX_TOKEN_ABI, etherscanTx } from "@/lib/contracts";
import { getClaimable, type ClaimablePayload } from "@/lib/api";
import { formatToken, formatUsd, shortAddress } from "@/lib/utils";

export default function ClaimPage() {
    const { address, isConnected } = useAccount();
    const [claimable, setClaimable] = useState<ClaimablePayload[]>([]);
    const [lifetime, setLifetime] = useState<bigint>(0n);
    const [loading, setLoading] = useState(false);

    const { writeContract, data: txHash, isPending, error } = useWriteContract();
    const { isLoading: confirming, isSuccess } = useWaitForTransactionReceipt({ hash: txHash });

    const { data: myBalance } = useReadContract({
        address: ADDRESSES.spcxToken,
        abi: SPCX_TOKEN_ABI,
        functionName: "balanceOf",
        args: address ? [address] : undefined,
        query: { enabled: !!address },
    });
    const { data: totalSupply } = useReadContract({
        address: ADDRESSES.spcxToken,
        abi: SPCX_TOKEN_ABI,
        functionName: "totalSupply",
    });

    useEffect(() => {
        if (!address) {
            setClaimable([]);
            return;
        }
        setLoading(true);
        getClaimable(address).then((items) => {
            setClaimable(items);
            setLifetime(0n);
            setLoading(false);
        });
    }, [address, isSuccess]);

    function claimNext() {
        if (!address || claimable.length === 0) return;
        const c = claimable[0];
        writeContract({
            address: ADDRESSES.distributor,
            abi: DISTRIBUTOR_ABI,
            functionName: "claim",
            args: [
                BigInt(c.epochId),
                BigInt(c.leafIndex),
                address,
                BigInt(c.amount),
                c.proof,
            ],
        });
    }

    const sharePct =
        myBalance != null && totalSupply != null && (totalSupply as bigint) > 0n
            ? Number(((myBalance as bigint) * 1_000_000n) / (totalSupply as bigint)) / 10_000
            : null;

    const totalClaimable = claimable.reduce((acc, c) => acc + BigInt(c.amount), 0n);

    return (
        <div className="max-w-claim mx-auto px-6 pt-16 pb-24">
            <p className="text-[12px] uppercase tracking-[0.14em] text-fg-accent mb-3">
                Your position
            </p>
            <h1 className="font-display font-semibold text-[42px] leading-tight tracking-tight text-fg">
                Your share of the fund
            </h1>
            <p className="mt-4 text-[16px] leading-[1.6] text-fg-muted">
                Connect a wallet to see your balance, share, and accrued epoch payout.
                Distributions are{" "}
                <span className="text-fg-body">pulled per-epoch with a Merkle proof</span> — your
                gas, your timing.
            </p>

            {!isConnected ? (
                <DisconnectedCard />
            ) : (
                <div className="mt-10 space-y-6">
                    <div className="inline-flex items-center gap-3 border border-bg-border bg-bg-elevated rounded-full px-4 py-2 font-mono text-[12px]">
                        <span className="w-1.5 h-1.5 bg-fg-accent rounded-full animate-spcxpulse" />
                        <span className="text-fg-body">{shortAddress(address!, 4)}</span>
                        <span className="text-fg-subtle uppercase tracking-wider">Connected</span>
                    </div>

                    <div className="rounded-[20px] border border-[rgba(163,230,53,0.3)] bg-gradient-to-b from-[rgba(163,230,53,0.06)] to-[rgba(163,230,53,0.01)] p-8">
                        <p className="text-[11px] uppercase tracking-[0.14em] text-fg-subtle mb-3">
                            Lifetime received · across all epochs
                        </p>
                        <p className="font-mono tabular text-[48px] font-semibold text-fg">
                            {formatUsd(lifetime)}
                        </p>
                        <p className="mt-3 text-[13px] text-fg-muted flex items-center gap-2">
                            <span className="w-1.5 h-1.5 bg-fg-accent rounded-full animate-spcxpulse" />
                            Sum of every claim you have pulled from the Distributor contract.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <ClaimStat
                            label="Your balance"
                            value={
                                myBalance != null
                                    ? `${formatToken(myBalance as bigint, 18, 0)} SPCX`
                                    : "—"
                            }
                        />
                        <ClaimStat
                            label="Share of supply"
                            value={sharePct != null ? `${sharePct.toFixed(4)}%` : "—"}
                        />
                        <ClaimStat
                            label="Unclaimed across epochs"
                            value={formatUsd(totalClaimable)}
                            accent={totalClaimable > 0n}
                        />
                    </div>

                    {loading ? (
                        <div className="rounded-[18px] border border-bg-border bg-bg-panel p-8 text-center text-fg-muted text-sm">
                            <Loader2 size={18} className="inline mr-2 animate-spin" />
                            Fetching your proofs…
                        </div>
                    ) : claimable.length === 0 ? (
                        <div className="rounded-[18px] border border-bg-border bg-bg-panel p-8 text-center">
                            <p className="text-fg-muted text-sm">
                                No unclaimed distributions right now.
                            </p>
                            <p className="text-fg-subtle text-xs mt-2">
                                Either you've claimed every published epoch, or you weren't a
                                holder at any past snapshot, or the next distribution hasn't been
                                published yet.
                            </p>
                        </div>
                    ) : (
                        <div className="rounded-[18px] border border-bg-border bg-bg-panel overflow-hidden">
                            <div className="px-6 py-4 border-b border-bg-hairline">
                                <p className="font-display font-semibold text-[15px] text-fg">
                                    Pending epochs · {claimable.length}
                                </p>
                                <p className="text-[12px] text-fg-muted mt-1">
                                    Claim them one at a time, in order. Each is a Merkle-proof tx
                                    against the Distributor.
                                </p>
                            </div>
                            <ul>
                                {claimable.map((c, i) => (
                                    <li
                                        key={c.epochId}
                                        className="flex items-center justify-between px-6 py-4 border-b border-bg-hairline last:border-b-0"
                                    >
                                        <div>
                                            <p className="font-mono tabular text-[14px] text-fg-body">
                                                Epoch #{c.epochId}
                                            </p>
                                            <p className="text-[13px] text-fg-muted">
                                                {formatUsd(BigInt(c.amount))}
                                            </p>
                                        </div>
                                        {i === 0 ? (
                                            <button
                                                onClick={claimNext}
                                                disabled={isPending || confirming}
                                                className="bg-fg-accent text-bg px-5 py-2 rounded-[8px] font-semibold text-[13px] disabled:opacity-50 hover:bg-fg-accent-hover inline-flex items-center gap-2"
                                            >
                                                {isSuccess ? (
                                                    <>
                                                        <Check size={14} /> Claimed
                                                    </>
                                                ) : isPending ? (
                                                    <>
                                                        <Loader2 size={14} className="animate-spin" />
                                                        Sign…
                                                    </>
                                                ) : confirming ? (
                                                    <>
                                                        <Loader2 size={14} className="animate-spin" />
                                                        Confirming…
                                                    </>
                                                ) : (
                                                    "Claim →"
                                                )}
                                            </button>
                                        ) : (
                                            <span className="text-[12px] text-fg-subtle uppercase tracking-wider">
                                                Queued
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {txHash && (
                        <p className="text-[12px] text-fg-muted">
                            Last tx:{" "}
                            <a
                                href={etherscanTx(txHash)}
                                target="_blank"
                                rel="noreferrer"
                                className="font-mono underline hover:text-fg-body inline-flex items-center gap-1"
                            >
                                {txHash.slice(0, 12)}…
                                <ExternalLink size={11} />
                            </a>
                        </p>
                    )}

                    {error && (
                        <div className="rounded-[12px] border border-danger/40 bg-danger/5 p-4 text-[13px] text-danger flex items-start gap-2">
                            <AlertCircle size={16} className="mt-0.5 shrink-0" />
                            <span>{error.message}</span>
                        </div>
                    )}

                    <Link
                        href="/"
                        className="inline-block text-[13px] text-fg-muted hover:text-fg-body border border-bg-border rounded-[8px] px-4 py-2"
                    >
                        ← Back to dashboard
                    </Link>
                </div>
            )}
        </div>
    );
}

function DisconnectedCard() {
    return (
        <div className="mt-12 rounded-[20px] border border-bg-border bg-bg-panel py-14 px-8 text-center">
            <div className="inline-flex items-center justify-center w-[54px] h-[54px] bg-fg-accent rounded-[14px] mb-6 logo-glow">
                <svg
                    viewBox="0 0 24 24"
                    width="32"
                    height="32"
                    fill="none"
                    stroke="#0a0a0b"
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                >
                    <path d="M4 20 C 9 11, 13 7, 20 4" />
                    <path d="M13.5 4.3 L20 4 L19.7 10.5" />
                </svg>
            </div>
            <h2 className="font-display font-semibold text-[26px] text-fg mb-3">
                Connect your wallet
            </h2>
            <p className="text-fg-muted text-[14px] max-w-[440px] mx-auto leading-[1.6] mb-6">
                We never request a signature to{" "}
                <span className="text-fg-body">view</span> your share. The wallet connection is
                read-only until you decide to{" "}
                <span className="text-fg-body">pull a claim</span>.
            </p>
            <ConnectButton label="Connect Wallet" />
        </div>
    );
}

function ClaimStat({
    label,
    value,
    accent,
}: {
    label: string;
    value: string;
    accent?: boolean;
}) {
    return (
        <div className="bg-bg-panel border border-bg-border rounded-[16px] p-5">
            <p className="text-[11px] uppercase tracking-[0.12em] text-fg-subtle">{label}</p>
            <p
                className={`mt-2 font-mono tabular text-[22px] font-semibold ${
                    accent ? "text-fg-accent" : "text-fg"
                }`}
            >
                {value}
            </p>
        </div>
    );
}
