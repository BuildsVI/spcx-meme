import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
    return twMerge(clsx(inputs));
}

export function shortAddress(addr: string, n = 4): string {
    if (!addr) return "";
    return `${addr.slice(0, 2 + n)}…${addr.slice(-n)}`;
}

export function formatUsd(n: number | bigint, decimals = 2): string {
    const v = typeof n === "bigint" ? Number(n) / 1e6 : n;
    return v.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

export function formatPct(n: number, decimals = 2): string {
    return `${(n * 100).toFixed(decimals)}%`;
}

export function formatToken(amount: bigint, decimals = 18, displayDecimals = 2): string {
    const divisor = 10n ** BigInt(decimals);
    const whole = amount / divisor;
    const frac = amount % divisor;
    const fracStr = (Number(frac) / Number(divisor)).toFixed(displayDecimals).slice(2);
    return `${whole.toLocaleString("en-US")}.${fracStr}`;
}

export function timeAgo(iso: string): string {
    const d = new Date(iso).getTime();
    const diff = Date.now() - d;
    const mins = Math.floor(diff / 60_000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
}
