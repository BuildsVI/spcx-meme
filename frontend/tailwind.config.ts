import type { Config } from "tailwindcss";

const config: Config = {
    content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
    theme: {
        extend: {
            colors: {
                bg: {
                    DEFAULT: "#0a0a0b",
                    deep: "#070708",
                    panel: "#0d0d10",
                    elevated: "#101013",
                    surface: "#16161b",
                    border: "#1c1d23",
                    "border-faint": "#15161b",
                    hairline: "#141519",
                },
                fg: {
                    DEFAULT: "#f4f5f6",
                    body: "#e9eaed",
                    muted: "#9b9ca3",
                    subtle: "#646570",
                    "meta-faint": "#4a4b54",
                    accent: "#a3e635",
                    "accent-hover": "#b6f04f",
                },
                warn: "#fbbf24",
                danger: "#ef4444",
                ok: "#10b981",
            },
            fontFamily: {
                sans: ["var(--font-inter)", "system-ui", "sans-serif"],
                display: ["var(--font-space-grotesk)", "system-ui", "sans-serif"],
                mono: ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
            },
            borderRadius: {
                DEFAULT: "8px",
            },
            maxWidth: {
                content: "1180px",
                claim: "760px",
                prose: "680px",
            },
            keyframes: {
                spcxpulse: {
                    "0%, 100%": { opacity: "1", transform: "scale(1)" },
                    "50%": { opacity: "0.55", transform: "scale(0.92)" },
                },
                spcxmarquee: {
                    "0%": { transform: "translateX(0)" },
                    "100%": { transform: "translateX(-50%)" },
                },
                spcxglow: {
                    "0%, 100%": { opacity: "0.7" },
                    "50%": { opacity: "1" },
                },
            },
            animation: {
                spcxpulse: "spcxpulse 1.6s ease-in-out infinite",
                spcxmarquee: "spcxmarquee 32s linear infinite",
                spcxglow: "spcxglow 6s ease-in-out infinite",
            },
        },
    },
    plugins: [],
};

export default config;
