import { cn } from "@/lib/utils";

export function StatCard({
    label,
    value,
    sub,
    tone = "default",
}: {
    label: string;
    value: string;
    sub?: string;
    tone?: "default" | "positive" | "negative" | "warn";
}) {
    return (
        <div className="rounded border border-bg-border bg-bg-elevated p-4">
            <p className="text-xs text-fg-muted uppercase tracking-wider">{label}</p>
            <p
                className={cn(
                    "mt-2 font-mono text-2xl tabular-nums",
                    tone === "positive" && "text-ok",
                    tone === "negative" && "text-danger",
                    tone === "warn" && "text-warn",
                )}
            >
                {value}
            </p>
            {sub && <p className="text-xs text-fg-subtle mt-1">{sub}</p>}
        </div>
    );
}
