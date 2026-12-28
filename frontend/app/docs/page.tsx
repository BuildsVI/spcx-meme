import Link from "next/link";

export const metadata = {
    title: "Whitepaper · $SPCX",
    description:
        "How $SPCX works, end to end. Token mechanics, treasury sweeps, bridging, the trading agent, distributions, security model and risks.",
};

const SECTIONS = [
    { id: "overview", num: "01", title: "Overview" },
    { id: "token", num: "02", title: "The token" },
    { id: "treasury", num: "03", title: "The treasury" },
    { id: "bridge", num: "04", title: "The bridge" },
    { id: "trading", num: "05", title: "The trading agent" },
    { id: "distribute", num: "06", title: "Distributions" },
    { id: "security", num: "07", title: "Security model" },
    { id: "risk", num: "08", title: "Risks" },
];

export default function DocsPage() {
    return (
        <div className="max-w-docs mx-auto px-6 pt-16 pb-24">
            <p
                className="text-fg-accent mb-3"
                style={{ fontSize: 12, letterSpacing: "0.14em", textTransform: "uppercase" }}
            >
                Whitepaper
            </p>
            <h1
                className="font-display font-semibold leading-tight tracking-tight text-fg"
                style={{ fontSize: 42 }}
            >
                How $SPCX works, end to end
            </h1>
            <p className="mt-4 text-fg-muted" style={{ fontSize: 16, lineHeight: 1.7 }}>
                No marketing. No jargon. This is the technical and economic description of what
                happens when you buy, hold, or sell the token — and why the system can keep running
                without you, the team, or any human in the loop.
            </p>

            <nav
                className="mt-10 mb-12 grid grid-cols-2 gap-x-6 gap-y-2 text-fg-muted"
                style={{ fontSize: 13.5 }}
            >
                {SECTIONS.map((s) => (
                    <a key={s.id} href={`#${s.id}`} className="hover:text-fg-body">
                        {s.num} · {s.title}
                    </a>
                ))}
            </nav>

            <article
                className="space-y-12 text-fg-body"
                style={{ fontSize: 15.5, lineHeight: 1.75 }}
            >
                <Section id="overview" num="01" title="Overview">
                    <p>
                        $SPCX is an ERC-20 on Ethereum with one purpose: turn its own trading
                        volume into a long position on SPCX-PERP at Hyperliquid, then return
                        realized profit to holders.
                    </p>
                    <p className="mt-4">
                        You don&apos;t have to do anything beyond hold. There is no staking
                        contract. There is no compounding ritual. The treasury runs on its own.
                        Distributions land in your wallet, weekly, pro-rata to your share of
                        supply at snapshot time.
                    </p>
                    <p className="mt-4">The system has four moving parts:</p>
                    <ul className="mt-3 space-y-2 list-disc pl-5 text-fg-muted">
                        <li><span className="text-fg-body">The token contract</span> (ERC-20 + 8% tax)</li>
                        <li><span className="text-fg-body">The treasury router</span> (sweeps tax, swaps to USDC, fires the bridge)</li>
                        <li><span className="text-fg-body">The trading agent</span> (off-chain bot signing trades on Hyperliquid)</li>
                        <li><span className="text-fg-body">The distributor</span> (Merkle-tree payouts to holders)</li>
                    </ul>
                </Section>

                <Section id="token" num="02" title="The token">
                    <p>
                        Total supply: <Mono>1,000,000,000</Mono>, minted once at deploy and never again.
                        No mint function exists in the bytecode. The owner cannot create more.
                    </p>
                    <p className="mt-4">
                        Every buy and sell on the WETH/SPCX Uniswap V2 pool is taxed{" "}
                        <span className="text-fg-accent">8%</span>. The tax is taken inside the
                        token&apos;s <Code>_update</Code> hook by routing the deducted amount to the
                        contract itself, which later sweeps it to the treasury router. Wallet-to-wallet
                        transfers between non-pool addresses are not taxed.
                    </p>
                    <p className="mt-4">
                        The tax can be lowered through a 48-hour timelocked proposal. It can never
                        exceed <Mono>10%</Mono>; that ceiling is a constant in bytecode. After deploy,
                        ownership of the contract is transferred to a multisig and renounced — no admin
                        can change the tax, the pool whitelist, or the tax-exempt list ever again.
                    </p>
                    <p className="mt-4">
                        An anti-MEV cap of <Mono>1%</Mono> of supply per transaction applies for the
                        first 60 minutes after deploy and then sunsets automatically. After that window,
                        transfers are unrestricted.
                    </p>
                </Section>

                <Section id="treasury" num="03" title="The treasury">
                    <p>
                        Tax accumulates on the token contract until anyone calls <Code>sweepTax()</Code> —
                        a permissionless function that forwards the accumulated balance to the treasury
                        router contract. From there, when the router holds enough SPCX to swap into{" "}
                        <span className="text-fg-body">≥ $1,500 USDC</span> at current pool prices,
                        anyone can call <Code>sweep()</Code>.
                    </p>
                    <p className="mt-4">The sweep does three things in a single transaction:</p>
                    <ol className="mt-3 space-y-2 list-decimal pl-5 text-fg-muted">
                        <li><span className="text-fg-body">Sanity-checks the pool</span> with a TWAP that requires the spot price to be within 3× the configured slippage of the moving average.</li>
                        <li><span className="text-fg-body">Swaps SPCX → WETH → USDC</span> on Uniswap V2 with a minimum-output bound enforced both by the caller and by a 15% bytecode-capped ceiling.</li>
                        <li><span className="text-fg-body">Burns the USDC via Circle CCTP</span> to mint native USDC on Arbitrum, addressed to the master EOA of the agent.</li>
                    </ol>
                    <p className="mt-4">
                        The sweep transaction is sent through Flashbots Protect to keep it out of
                        the public mempool, so the swap can&apos;t be sandwiched.
                    </p>
                </Section>

                <Section id="bridge" num="04" title="The bridge">
                    <p>
                        Once USDC is minted on Arbitrum, the bot transfers it directly to
                        Hyperliquid&apos;s Bridge2 contract. Hyperliquid&apos;s validators see the
                        ERC20 Transfer event and credit the sending address as a HyperCore L1 user
                        account within ~60 seconds.
                    </p>
                    <p className="mt-4">
                        Total round trip from Ethereum L1 sweep to Hyperliquid credit: ~13-20 minutes
                        (the CCTP attestation step dominates). Every transaction at every hop is
                        publicly verifiable on Etherscan, Arbiscan, and the Hyperliquid explorer.
                    </p>
                </Section>

                <Section id="trading" num="05" title="The trading agent">
                    <p>
                        The agent is a TypeScript service. Its job is to keep one SPCX-PERP long
                        position open at 5× leverage. When new USDC arrives, it scales the position
                        up. As price moves up, it sells in pieces.
                    </p>

                    <h3 className="font-display font-semibold text-fg mt-6 mb-2" style={{ fontSize: 17 }}>
                        Risk parameters
                    </h3>
                    <ul className="space-y-1 list-disc pl-5 text-fg-muted">
                        <li><span className="text-fg-body">Stop-loss</span> at −10% from average entry. Reduce-only trigger order.</li>
                        <li><span className="text-fg-body">Take-profit ladder</span>: close 25% of position at +20%, another 25% at +40%, leave the last 50% as a runner.</li>
                        <li><span className="text-fg-body">Circuit breaker</span>: if Hyperliquid&apos;s mark or oracle price diverges from an independent reference by more than 5%, the bot pauses all new orders.</li>
                        <li><span className="text-fg-body">Buffer fraction</span>: 10% of USDC is held back from each scale-up as margin headroom.</li>
                    </ul>

                    <h3 className="font-display font-semibold text-fg mt-6 mb-2" style={{ fontSize: 17 }}>
                        Signing keys
                    </h3>
                    <p>
                        The bot signs trades using two distinct keys, both generated inside an AWS KMS
                        HSM. The keys never leave the hardware — the bot sends a hash to KMS, KMS
                        returns a signature. We classify them by capability, not by who holds them:
                    </p>
                    <ul className="mt-3 space-y-1 list-disc pl-5 text-fg-muted">
                        <li><span className="text-fg-body">Master</span>: can deposit and withdraw USDC at the Hyperliquid bridge.</li>
                        <li><span className="text-fg-body">Agent</span>: can only place, modify, and cancel orders.{" "}<span className="text-fg-accent">Cannot move money.</span></li>
                    </ul>
                    <p className="mt-4">
                        If the agent key is ever compromised, the worst case is that an attacker
                        controls trading until the master rotates the agent. They cannot withdraw a
                        single dollar.
                    </p>
                </Section>

                <Section id="distribute" num="06" title="Distributions">
                    <p>
                        When a take-profit rung fills, realized USDC accumulates as free margin on
                        the Hyperliquid account. When the free balance crosses a configurable
                        threshold, the bot withdraws it back to Arbitrum and bridges it via CCTP to
                        the distributor contract on Ethereum L1.
                    </p>
                    <p className="mt-4">
                        Once per week, an off-chain job snapshots the SPCX balance of every holder
                        at a fixed block, computes each holder&apos;s pro-rata share of that
                        epoch&apos;s USDC, builds a Merkle tree of the result, and publishes the
                        root to the distributor.
                    </p>
                    <p className="mt-4">
                        Holders claim by submitting their Merkle proof to{" "}
                        <Code>Distributor.claim()</Code>. The transaction pays gas; the USDC transfer
                        is straight to your wallet. Unclaimed amounts after 8 weeks go back to the
                        treasury for redistribution.
                    </p>
                    <p className="mt-4">
                        Anti-sybil floor: each individual claim must be at least <Mono>0.10 USDC</Mono> —
                        below that the gas to claim costs more than the payout, so the off-chain
                        generator drops those leaves and the dust returns to treasury automatically.
                    </p>
                </Section>

                <Section id="security" num="07" title="Security model">
                    <h3 className="font-display font-semibold text-fg mb-2" style={{ fontSize: 17 }}>
                        What is mutable
                    </h3>
                    <p className="text-fg-muted">
                        After deploy, only three operational knobs remain, and they sit behind a
                        multisig:
                    </p>
                    <ul className="mt-2 space-y-1 list-disc pl-5 text-fg-muted">
                        <li>The sweep threshold (how much USDC to accumulate before swapping)</li>
                        <li>The slippage ceiling (how much loss to tolerate per sweep)</li>
                        <li>Pausing the treasury router (emergency stop for the swap path)</li>
                    </ul>

                    <h3 className="font-display font-semibold text-fg mt-6 mb-2" style={{ fontSize: 17 }}>
                        What is immutable
                    </h3>
                    <ul className="space-y-1 list-disc pl-5 text-fg-muted">
                        <li>The 10% tax ceiling (constant in bytecode)</li>
                        <li>The 48-hour timelock on tax changes</li>
                        <li>The CCTP destination chain and recipient address</li>
                        <li>The token&apos;s total supply</li>
                        <li>The 90-day liquidity lock at Team Finance</li>
                    </ul>

                    <h3 className="font-display font-semibold text-fg mt-6 mb-2" style={{ fontSize: 17 }}>
                        What is audited
                    </h3>
                    <p className="text-fg-muted">
                        The contracts have not been audited by an independent third party. The
                        threat model for the token, treasury router and distributor is published
                        in the repository.
                    </p>
                </Section>

                <Section id="risk" num="08" title="Risks you take by holding">
                    <p>Read this carefully. This is not financial advice. This is what can go wrong.</p>
                    <ul className="mt-4 space-y-3 list-disc pl-5 text-fg-muted">
                        <li><span className="text-fg-body">Leverage liquidation.</span> A 5× position is liquidated by a ~17% adverse move from entry (after maintenance margin). If SPCX-PERP gaps down in a single block past the stop-loss, the position can be wiped out and the token&apos;s USD value can fall to zero regardless of SPCX&apos;s actual price.</li>
                        <li><span className="text-fg-body">Tax friction.</span> Buys and sells each pay 8%. Round-trip on a quick flip is at least 16% before slippage. This token is not a scalping vehicle.</li>
                        <li><span className="text-fg-body">Smart-contract risk.</span> An audit reduces risk; it does not eliminate it. Novel exploits, integration bugs, and oracle manipulation are real failure modes.</li>
                        <li><span className="text-fg-body">Hyperliquid dependence.</span> If Hyperliquid the venue goes down, freezes withdrawals, censors deposits, or its validators collude, treasury funds may be inaccessible.</li>
                        <li><span className="text-fg-body">Bridge risk.</span> Circle CCTP and Hyperliquid Bridge2 are third-party infrastructure. Compromise of either could lock or burn USDC in transit.</li>
                        <li><span className="text-fg-body">Regulatory risk.</span> Synthetic exposure to US securities is restricted in several jurisdictions. The site geo-blocks restricted regions at the edge but enforcement is on you. Do not participate from any jurisdiction where this would be prohibited.</li>
                        <li><span className="text-fg-body">Operational risk.</span> Multisig signers can be compromised. AWS accounts can be compromised. Domain registrars can be coerced. Every operational layer is a potential failure mode.</li>
                    </ul>
                </Section>

                <div className="pt-8 mt-12 border-t border-bg-hairline">
                    <Link
                        href="/"
                        className="inline-block text-fg-muted hover:text-fg-body border border-bg-border rounded-[8px] px-4 py-2"
                        style={{ fontSize: 13 }}
                    >
                        ← Back to dashboard
                    </Link>
                </div>
            </article>
        </div>
    );
}

function Section({
    id,
    num,
    title,
    children,
}: {
    id: string;
    num: string;
    title: string;
    children: React.ReactNode;
}) {
    return (
        <section id={id}>
            <h2 className="font-display font-semibold text-fg mb-4" style={{ fontSize: 26 }}>
                {num} · {title}
            </h2>
            <div>{children}</div>
        </section>
    );
}

function Mono({ children }: { children: React.ReactNode }) {
    return <span className="font-mono tabular text-fg">{children}</span>;
}

function Code({ children }: { children: React.ReactNode }) {
    return (
        <code className="font-mono text-fg bg-bg-elevated rounded px-1.5 py-0.5" style={{ fontSize: "0.92em" }}>
            {children}
        </code>
    );
}
