"use client";

import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Renders the project logo. Reads from `/public/logo.png` by default.
 * The project lead provides the actual image asset by dropping the file into `frontend/public/`.
 *
 * Note: if your logo already contains a wordmark, you may want to remove the
 * separate "SPCX" text label in Nav.tsx and Footer.tsx to avoid duplication.
 */
export function LogoMark({
    size = 28,
    glow = false,
    src = "/logo.png",
}: {
    size?: number;
    glow?: boolean;
    src?: string;
}) {
    return (
        <Image
            src={src}
            alt="SPCX"
            width={size * 2}
            height={size * 2}
            priority
            unoptimized
            className={cn("shrink-0 object-contain", glow && "logo-glow")}
            style={{ height: size, width: "auto", maxWidth: size * 2.5 }}
        />
    );
}
