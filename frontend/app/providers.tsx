"use client";

import { RainbowKitProvider, getDefaultConfig, darkTheme } from "@rainbow-me/rainbowkit";
import "@rainbow-me/rainbowkit/styles.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, http } from "wagmi";
import { mainnet } from "wagmi/chains";
import { useMemo, type ReactNode } from "react";

const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, gcTime: 5 * 60_000 } },
});

export function Providers({ children }: { children: ReactNode }) {
    const config = useMemo(
        () =>
            getDefaultConfig({
                appName: "$SPCX strategy",
                projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? "WC_PROJECT_ID_PLACEHOLDER",
                chains: [mainnet],
                transports: {
                    [mainnet.id]: http(process.env.NEXT_PUBLIC_MAINNET_RPC),
                },
                ssr: true,
            }),
        [],
    );

    return (
        <WagmiProvider config={config}>
            <QueryClientProvider client={queryClient}>
                <RainbowKitProvider
                    theme={darkTheme({
                        accentColor: "#a3e635",
                        accentColorForeground: "#0a0a0b",
                        borderRadius: "small",
                        fontStack: "system",
                    })}
                    modalSize="compact"
                >
                    {children}
                </RainbowKitProvider>
            </QueryClientProvider>
        </WagmiProvider>
    );
}
