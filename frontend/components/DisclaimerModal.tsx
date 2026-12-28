"use client";

import { useState, useEffect } from "react";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Hard disclaimer gate. Five checkboxes, all mandatory, exact wording locked.
 * Acceptance is recorded in localStorage with a versioned key so we can invalidate
 * old acceptances if disclaimers change.
 *
 * THIS IS NOT LEGAL COMPLIANCE. It's a product hygiene gate. Real compliance is
 * jurisdiction-specific (geo-block, KYC, etc.) and lives elsewhere.
 */

const DISCLAIMER_VERSION = "v1-2026-06-12";
const STORAGE_KEY = `spcx-disclaimer-${DISCLAIMER_VERSION}`;

const DISCLAIMERS = [
    "This token is NOT SpaceX stock. It does not grant equity, dividends, direct economic rights over the company, or voting rights.",
    "The treasury operates a 5x leveraged position on Hyperliquid. It can be liquidated in part or in full. If liquidated, the token value can go to zero independent of the SPCX share price.",
    "Tax is 8% on every buy and 8% on every sell. Additional Uniswap slippage applies. Round-trip cost on a quick flip is ~16% plus slippage.",
    "These contracts have NOT been audited by an independent third party at the moment of public launch.",
    "I am not participating from a jurisdiction where synthetic exposure to US securities is restricted (notably: United States, Singapore, mainland China, North Korea, sanctioned regions).",
] as const;

export function hasAcceptedDisclaimer(): boolean {
    if (typeof window === "undefined") return false;
    return localStorage.getItem(STORAGE_KEY) === "true";
}

export function clearAcceptance(): void {
    if (typeof window === "undefined") return;
    localStorage.removeItem(STORAGE_KEY);
}

export function DisclaimerModal({
    open,
    onAccepted,
    onCancelled,
}: {
    open: boolean;
    onAccepted: () => void;
    onCancelled: () => void;
}) {
    const [checks, setChecks] = useState<boolean[]>(Array(DISCLAIMERS.length).fill(false));

    useEffect(() => {
        if (open) setChecks(Array(DISCLAIMERS.length).fill(false));
    }, [open]);

    const allChecked = checks.every(Boolean);

    if (!open) return null;

    function accept() {
        if (!allChecked) return;
        localStorage.setItem(STORAGE_KEY, "true");
        onAccepted();
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="disclaimer-title"
        >
            <div className="bg-bg-elevated border border-bg-border rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
                <header className="flex items-center justify-between px-6 py-4 border-b border-bg-border sticky top-0 bg-bg-elevated">
                    <div className="flex items-center gap-3">
                        <AlertTriangle className="text-warn" size={20} />
                        <h2 id="disclaimer-title" className="font-semibold text-lg">
                            Risk Disclaimer — read carefully
                        </h2>
                    </div>
                    <button
                        onClick={onCancelled}
                        className="text-fg-muted hover:text-fg p-1 rounded"
                        aria-label="Close"
                    >
                        <X size={20} />
                    </button>
                </header>

                <div className="px-6 py-5 space-y-4">
                    <p className="text-fg-muted text-sm leading-relaxed">
                        Before purchasing $SPCX strategy tokens, you must acknowledge each
                        of the following statements. Buying $SPCX without reading these is
                        a decision to discard your money.
                    </p>

                    <ul className="space-y-3">
                        {DISCLAIMERS.map((d, i) => (
                            <li
                                key={i}
                                className={cn(
                                    "flex gap-3 p-3 rounded border transition-colors",
                                    checks[i]
                                        ? "border-fg-accent/40 bg-fg-accent/5"
                                        : "border-bg-border bg-bg-surface hover:border-bg-border/80",
                                )}
                            >
                                <input
                                    id={`d-${i}`}
                                    type="checkbox"
                                    checked={checks[i]}
                                    onChange={(e) => {
                                        const next = [...checks];
                                        next[i] = e.target.checked;
                                        setChecks(next);
                                    }}
                                    className="mt-1 h-4 w-4 accent-fg-accent shrink-0 cursor-pointer"
                                />
                                <label
                                    htmlFor={`d-${i}`}
                                    className="text-sm leading-relaxed cursor-pointer select-none"
                                >
                                    {d}
                                </label>
                            </li>
                        ))}
                    </ul>

                    <p className="text-xs text-fg-subtle leading-relaxed pt-2 border-t border-bg-border">
                        This product is offered &quot;as is&quot; with no representations or
                        warranties. Your purchase is final. You bear all risk of loss including
                        total loss. This is not investment advice and is not a security
                        offering in any jurisdiction where doing so would require registration.
                    </p>
                </div>

                <footer className="flex flex-col-reverse sm:flex-row gap-3 px-6 py-4 border-t border-bg-border bg-bg-surface sticky bottom-0">
                    <button
                        onClick={onCancelled}
                        className="flex-1 px-4 py-2 rounded border border-bg-border text-fg-muted hover:bg-bg-elevated transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={accept}
                        disabled={!allChecked}
                        className={cn(
                            "flex-1 px-4 py-2 rounded font-medium transition-colors",
                            allChecked
                                ? "bg-fg-accent text-bg hover:bg-fg-accent/90"
                                : "bg-bg-border text-fg-subtle cursor-not-allowed",
                        )}
                    >
                        {allChecked ? "I accept all 5 risks. Take me to buy." : "Check all 5 to continue"}
                    </button>
                </footer>
            </div>
        </div>
    );
}
