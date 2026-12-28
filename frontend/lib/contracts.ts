/**
 * Canonical mainnet contract addresses + minimal ABIs.
 *
 * Addresses populated at deploy time. Until then they are zero-address placeholders
 * and the frontend renders "Not yet deployed" states gracefully.
 */
import type { Address, Hex } from "viem";
import { mainnet } from "viem/chains";

export const CHAIN = mainnet;

export const ADDRESSES = {
    spcxToken: (process.env.NEXT_PUBLIC_SPCX_TOKEN ?? "0x0000000000000000000000000000000000000000") as Address,
    treasuryRouter: (process.env.NEXT_PUBLIC_TREASURY_ROUTER ?? "0x0000000000000000000000000000000000000000") as Address,
    distributor: (process.env.NEXT_PUBLIC_DISTRIBUTOR ?? "0x0000000000000000000000000000000000000000") as Address,
    uniV2Pair: (process.env.NEXT_PUBLIC_UNI_V2_PAIR ?? "0x0000000000000000000000000000000000000000") as Address,
    weth: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" as Address,
    usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" as Address,
} as const;

export const EXECUTOR_API = (process.env.NEXT_PUBLIC_EXECUTOR_API ?? "http://localhost:8080").replace(/\/$/, "");

export const SPCX_TOKEN_ABI = [
    {
        type: "function",
        name: "balanceOf",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [{ type: "uint256" }],
    },
    {
        type: "function",
        name: "totalSupply",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint256" }],
    },
    {
        type: "function",
        name: "buyTaxBps",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint16" }],
    },
    {
        type: "function",
        name: "sellTaxBps",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint16" }],
    },
    {
        type: "function",
        name: "accumulatedTax",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint256" }],
    },
    {
        type: "function",
        name: "owner",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "address" }],
    },
] as const;

export const DISTRIBUTOR_ABI = [
    {
        type: "function",
        name: "claim",
        stateMutability: "nonpayable",
        inputs: [
            { name: "epochId", type: "uint256" },
            { name: "leafIndex", type: "uint256" },
            { name: "account", type: "address" },
            { name: "amount", type: "uint128" },
            { name: "merkleProof", type: "bytes32[]" },
        ],
        outputs: [],
    },
    {
        type: "function",
        name: "isClaimed",
        stateMutability: "view",
        inputs: [
            { name: "epochId", type: "uint256" },
            { name: "leafIndex", type: "uint256" },
        ],
        outputs: [{ type: "bool" }],
    },
    {
        type: "function",
        name: "epochs",
        stateMutability: "view",
        inputs: [{ name: "epochId", type: "uint256" }],
        outputs: [
            { name: "merkleRoot", type: "bytes32" },
            { name: "totalAllocated", type: "uint128" },
            { name: "totalFunded", type: "uint128" },
            { name: "totalClaimed", type: "uint128" },
            { name: "createdAt", type: "uint64" },
            { name: "expiresAt", type: "uint64" },
            { name: "swept", type: "bool" },
        ],
    },
    {
        type: "function",
        name: "nextEpochId",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint256" }],
    },
] as const;

export const ERC20_ABI = [
    {
        type: "function",
        name: "balanceOf",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [{ type: "uint256" }],
    },
    {
        type: "function",
        name: "decimals",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "uint8" }],
    },
] as const;

export type EpochOnChain = {
    merkleRoot: Hex;
    totalAllocated: bigint;
    totalFunded: bigint;
    totalClaimed: bigint;
    createdAt: bigint;
    expiresAt: bigint;
    swept: boolean;
};

/**
 * Uniswap V2 buy URL — pre-filled with our token.
 * NOT a custom router — uses the standard Uniswap interface so users see familiar UI.
 */
export function uniswapBuyUrl(): string {
    return `https://app.uniswap.org/#/swap?inputCurrency=ETH&outputCurrency=${ADDRESSES.spcxToken}&exactAmount=0.1&exactField=input`;
}

export function etherscanAddress(addr: Address): string {
    return `https://etherscan.io/address/${addr}`;
}

export function etherscanTx(hash: Hex): string {
    return `https://etherscan.io/tx/${hash}`;
}

export function arbiscanTx(hash: Hex): string {
    return `https://arbiscan.io/tx/${hash}`;
}
