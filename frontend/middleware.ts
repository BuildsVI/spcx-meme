import { NextResponse, type NextRequest } from "next/server";

/**
 * Best-effort geo-block. NOT a substitute for jurisdiction compliance.
 * Restricts US, Singapore, mainland China, North Korea, and OFAC-sanctioned regions
 * from the /buy path. Anyone with a VPN can bypass; counsel-blessed legal scoping
 * lives elsewhere.
 */
const BLOCKED_COUNTRIES = new Set(["US", "SG", "CN", "KP", "IR", "SY", "CU", "RU", "BY"]);

export function middleware(req: NextRequest) {
    if (req.nextUrl.pathname.startsWith("/buy")) {
        const country = req.geo?.country ?? "";
        if (BLOCKED_COUNTRIES.has(country)) {
            return NextResponse.rewrite(new URL("/blocked", req.url));
        }
    }
    return NextResponse.next();
}

export const config = {
    matcher: ["/buy/:path*"],
};
