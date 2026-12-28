import type { Metadata } from "next";
import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { TickerStrip } from "@/components/TickerStrip";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";

const inter = Inter({
    subsets: ["latin"],
    variable: "--font-inter",
    weight: ["400", "500", "600", "700"],
    display: "swap",
});
const spaceGrotesk = Space_Grotesk({
    subsets: ["latin"],
    variable: "--font-space-grotesk",
    weight: ["500", "600", "700"],
    display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
    subsets: ["latin"],
    variable: "--font-jetbrains-mono",
    weight: ["400", "500", "600", "700"],
    display: "swap",
});

export const metadata: Metadata = {
    title: "$SPCX — A token that trades itself",
    description:
        "An autonomous, non-custodial ERC-20 whose treasury runs a 5× long on SPCX-PERP (Hyperliquid) and streams realized profit to holders weekly. No admin key. The machine does the rest.",
    robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html
            lang="en"
            className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
        >
            <body className="min-h-screen flex flex-col font-sans">
                <Providers>
                    <TickerStrip />
                    <Nav />
                    <main className="flex-1">{children}</main>
                    <Footer />
                </Providers>
            </body>
        </html>
    );
}
