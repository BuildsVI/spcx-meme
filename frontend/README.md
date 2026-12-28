# spcx-meme / frontend

Next.js 15 + viem + wagmi + RainbowKit. Deployable to Vercel.

## Routes

| Path | Purpose |
|---|---|
| `/` | Landing — mechanism explanation, trust signals, big disclaimer block |
| `/buy` | Disclaimer-gated buy flow → Uniswap V2 (with our token pre-filled) |
| `/transparency` | Live position, treasury balances, action feed from executor API |
| `/claim` | Merkle-proof claim submission to Distributor |
| `/blocked` | Geo-block landing page |

## Setup

```bash
cd frontend
pnpm install
cp .env.example .env.local
# edit .env.local with your values
pnpm dev
```

Required env vars (see `.env.example`):
- `NEXT_PUBLIC_MAINNET_RPC` — Alchemy or QuickNode URL
- `NEXT_PUBLIC_WC_PROJECT_ID` — WalletConnect Cloud project ID (free at cloud.walletconnect.com)
- `NEXT_PUBLIC_SPCX_TOKEN` etc. — populated post Phase 4 deploy
- `NEXT_PUBLIC_EXECUTOR_API` — public URL of your executor's Fastify server

## Deploy to Vercel

```bash
pnpm install -g vercel
vercel
# follow prompts; set env vars in Vercel dashboard
```

Or use the Vercel GitHub integration once the repo is published.

## Design

- Dark, sober theme. Lime accent (#a3e635) for actions. No animations beyond hover.
- Inter font, monospace tabular numbers for financial data.
- Disclaimer modal — 5 hard checkboxes, exact wording locked, versioned localStorage key
- Buy button is disabled if contracts not yet deployed (zero address)
- Transparency dashboard polls every 30s; works in degraded mode if executor offline

## Disclaimer compliance

The 5 mandatory checkboxes in `components/DisclaimerModal.tsx` use exact wording from
Spec:
1. Not SpaceX stock, no equity rights
2. 5x leverage can liquidate; token can go to zero
3. 8% buy + 8% sell tax + slippage
4. Not audited at launch
5. Not from a restricted jurisdiction (US, SG, CN, KP, OFAC)

The `localStorage` acceptance is versioned (`DISCLAIMER_VERSION`); if you change wording
post-launch, bump the version and all users will see the gate again.

## Geo-block

`middleware.ts` uses Vercel's edge geo header (req.geo.country) to redirect blocked
countries away from `/buy` to `/blocked`. This is BEST-EFFORT — VPNs bypass it. Real
compliance is jurisdiction-specific and lives elsewhere (counsel review).
