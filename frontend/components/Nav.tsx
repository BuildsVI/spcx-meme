"use client";

import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { usePathname, useRouter } from "next/navigation";
import { LogoMark } from "./LogoMark";

const SECTIONS = [
    { id: "live", label: "Live" },
    { id: "mechanism", label: "How it works" },
    { id: "buy", label: "Buy" },
    { id: "roadmap", label: "Roadmap" },
] as const;

export function Nav() {
    const pathname = usePathname();
    const router = useRouter();
    const onHome = pathname === "/";

    function handleSectionClick(id: string) {
        if (!onHome) {
            router.push(`/#${id}`);
        } else {
            const el = document.getElementById(id);
            if (el) {
                const top = el.getBoundingClientRect().top + window.scrollY - 70;
                window.scrollTo({ top, behavior: "smooth" });
            }
        }
    }

    return (
        <nav
            className="sticky top-0 z-40 border-b border-bg-border-faint nav-bg"
            style={{ height: 60 }}
        >
            <div className="max-w-content mx-auto px-6 h-full flex items-center justify-between">
                <Link href="/" className="flex items-center gap-3 group">
                    <LogoMark size={28} />
                    <span className="font-display font-semibold text-[17px] tracking-[0.02em] text-fg">
                        SPCX
                    </span>
                </Link>

                <ul className="hidden md:flex items-center gap-1">
                    {SECTIONS.map((s) => (
                        <li key={s.id}>
                            <button
                                onClick={() => handleSectionClick(s.id)}
                                className="text-[13.5px] text-fg-muted hover:text-fg-body hover:bg-bg-surface px-3 py-[7px] rounded-[8px] transition-colors"
                            >
                                {s.label}
                            </button>
                        </li>
                    ))}
                    <li>
                        <Link
                            href="/claim"
                            className="text-[13.5px] text-fg-muted hover:text-fg-body hover:bg-bg-surface px-3 py-[7px] rounded-[8px] transition-colors"
                        >
                            Claim
                        </Link>
                    </li>
                </ul>

                <ConnectButton
                    accountStatus="address"
                    chainStatus="icon"
                    showBalance={false}
                    label="Connect Wallet"
                />
            </div>
        </nav>
    );
}
