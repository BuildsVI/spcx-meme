"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { LogoMark } from "./LogoMark";

export function Footer() {
    const router = useRouter();
    const pathname = usePathname();

    function navigateToSection(id: string) {
        if (pathname !== "/") {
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
        <footer className="bg-bg-deep border-t border-bg-border-faint">
            <div className="max-w-content mx-auto px-6 py-14">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-10">
                    <div className="sm:col-span-2 space-y-4">
                        <div className="flex items-center gap-3">
                            <LogoMark size={28} />
                            <span className="font-display font-semibold tracking-[0.02em] text-fg text-[17px]">
                                SPCX
                            </span>
                        </div>
                        <p className="text-fg-muted max-w-[420px] text-[13px] leading-[1.65]">
                            An autonomous, non-custodial token whose treasury runs a leveraged
                            long on SPCX-PERP and streams realized profit to holders weekly. No
                            admin. No off switch.
                        </p>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-display font-semibold text-fg text-[14px]">Protocol</h3>
                        <ul className="space-y-2 text-[13px]">
                            <li>
                                <button
                                    onClick={() => navigateToSection("live")}
                                    className="text-fg-muted hover:text-fg-body"
                                >
                                    Live dashboard
                                </button>
                            </li>
                            <li>
                                <button
                                    onClick={() => navigateToSection("mechanism")}
                                    className="text-fg-muted hover:text-fg-body"
                                >
                                    How it works
                                </button>
                            </li>
                            <li>
                                <button
                                    onClick={() => navigateToSection("buy")}
                                    className="text-fg-muted hover:text-fg-body"
                                >
                                    Buy
                                </button>
                            </li>
                            <li>
                                <button
                                    onClick={() => navigateToSection("roadmap")}
                                    className="text-fg-muted hover:text-fg-body"
                                >
                                    Roadmap
                                </button>
                            </li>
                            <li>
                                <Link href="/docs" className="text-fg-muted hover:text-fg-body">
                                    Whitepaper
                                </Link>
                            </li>
                        </ul>
                    </div>
                    <div className="space-y-3">
                        <h3 className="font-display font-semibold text-fg text-[14px]">Community</h3>
                        <ul className="space-y-2 text-[13px]">
                            <li>
                                <a className="text-fg-muted hover:text-fg-body" href="#" target="_blank">
                                    X / Twitter
                                </a>
                            </li>
                            <li>
                                <a className="text-fg-muted hover:text-fg-body" href="#" target="_blank">
                                    Telegram
                                </a>
                            </li>
                            <li>
                                <a
                                    className="text-fg-muted hover:text-fg-body"
                                    href="https://github.com/BuildsVI/spcx-meme"
                                    target="_blank"
                                >
                                    Source code ↗
                                </a>
                            </li>
                            <li>
                                <a
                                    className="text-fg-muted hover:text-fg-body"
                                    href="https://app.hyperliquid.xyz"
                                    target="_blank"
                                >
                                    Hyperliquid account ↗
                                </a>
                            </li>
                        </ul>
                    </div>
                </div>
            </div>
            <div className="border-t border-bg-border-faint">
                <p className="max-w-content mx-auto px-6 py-5 text-fg-meta-faint text-[11px] leading-[1.6]">
                    Not affiliated with SpaceX. $SPCX is not a security and confers no equity,
                    dividend or voting rights in any entity. Leveraged exposure carries risk of
                    loss. Demo figures shown. Onchain data goes live at deploy.
                </p>
            </div>
        </footer>
    );
}
