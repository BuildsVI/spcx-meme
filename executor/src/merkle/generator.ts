/**
 * Merkle generator for Distributor epochs.
 *
 * Input: a snapshot of {address → balance} of SPCXMeme at a given block + the USDC
 *        amount funded for this epoch.
 *
 * Output:
 *   - merkleRoot: bytes32 to publish on-chain via Distributor.createEpoch
 *   - tree: serialized JSON for off-chain claim UI
 *   - totalAllocated: u128 sum of all leaf amounts (sanity)
 *
 * Rules:
 *   - Filter holders below MIN_BALANCE_BPS_OF_SUPPLY (anti-sybil + gas economy)
 *   - Pro-rata each holder: amount = epochUsdc * (balance / eligible_sum)
 *   - Dust handling: floor to integer USDC micros; residual sent to treasury rescue
 *   - Leaf encoding MUST match Distributor.sol:
 *       keccak256( bytes.concat( keccak256( abi.encode(leafIndex, account, amount) ) ) )
 *     (OpenZeppelin double-hash convention to prevent leaf=internal-node collisions)
 *   - Tree pairing: sorted hash pair (min, max) so order doesn't matter for proofs
 */

import { keccak256, encodeAbiParameters, type Address, type Hex } from "viem";

export interface HolderBalance {
    address: Address;
    balance: bigint; // raw 18-decimals
}

export interface MerkleLeaf {
    leafIndex: number;
    account: Address;
    amount: bigint; // micro-USDC (6 decimals)
}

export interface MerkleEpochOutput {
    epochId: number;
    snapshotBlock: bigint;
    epochUsdc: bigint;
    totalAllocated: bigint;
    eligibleHolders: number;
    leaves: MerkleLeaf[];
    proofs: Record<Address, Hex[]>;
    root: Hex;
}

export interface MerkleConfig {
    /** Min balance in BPS of total supply to be eligible (e.g., 1 = 0.01% supply) */
    minBalanceBpsOfSupply: number;
    /** Total supply, raw 18-decimals */
    totalSupply: bigint;
}

const BPS = 10_000n;

/**
 * H-01 fix: must match `Distributor.MIN_CLAIM_DUST_USDC` (0.10 USDC, 6 decimals).
 * Leaves with pro-rata < this floor are dropped, because the on-chain claim would
 * revert with `AmountTooLow`. Their forfeited allocation returns to treasury at
 * epoch expiry via the normal `sweepExpiredEpoch` flow.
 */
export const MIN_CLAIM_DUST_USDC = 100_000n;

export function generateEpoch(
    epochId: number,
    snapshotBlock: bigint,
    holders: HolderBalance[],
    epochUsdc: bigint,
    cfg: MerkleConfig,
): MerkleEpochOutput {
    // 1. Filter eligible by balance threshold (anti-sybil)
    const minBalance = (cfg.totalSupply * BigInt(cfg.minBalanceBpsOfSupply)) / BPS;
    const eligibleByBalance = holders.filter((h) => h.balance >= minBalance && h.balance > 0n);

    // 2. Sort by address ascending for deterministic tree
    eligibleByBalance.sort((a, b) =>
        a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1,
    );

    // 3. Compute eligible sum
    const eligibleSum = eligibleByBalance.reduce((acc, h) => acc + h.balance, 0n);
    if (eligibleSum === 0n) {
        throw new Error("No eligible holders for epoch");
    }

    // 4. Pro-rata each leaf candidate
    const candidates = eligibleByBalance.map((h) => ({
        account: h.address,
        amount: (epochUsdc * h.balance) / eligibleSum, // floor division
    }));

    // 5. H-01 fix: drop dust leaves whose allocation < MIN_CLAIM_DUST_USDC.
    //    Reassign sequential leafIndex AFTER filtering so the tree is dense.
    const leaves: MerkleLeaf[] = candidates
        .filter((c) => c.amount >= MIN_CLAIM_DUST_USDC)
        .map((c, idx) => ({
            leafIndex: idx,
            account: c.account,
            amount: c.amount,
        }));

    if (leaves.length === 0) {
        throw new Error(
            "No leaves survive dust filter — increase epochUsdc or relax minBalanceBpsOfSupply",
        );
    }

    const totalAllocated = leaves.reduce((acc, l) => acc + l.amount, 0n);

    // 5. Hash leaves with double-keccak per OZ MerkleProof convention
    const leafHashes: Hex[] = leaves.map((l) =>
        keccak256(
            // outer keccak of the encoded inner hash
            // bytes.concat(innerHash)  →  same as just innerHash for keccak input
            keccak256(
                encodeAbiParameters(
                    [
                        { type: "uint256" },
                        { type: "address" },
                        { type: "uint128" },
                    ],
                    [BigInt(l.leafIndex), l.account, l.amount],
                ),
            ),
        ),
    );

    // 6. Build tree bottom-up
    const layers: Hex[][] = [leafHashes];
    while (layers[layers.length - 1].length > 1) {
        const cur = layers[layers.length - 1];
        const next: Hex[] = [];
        for (let i = 0; i < cur.length; i += 2) {
            const left = cur[i];
            const right = i + 1 < cur.length ? cur[i + 1] : cur[i]; // duplicate odd
            next.push(pairHash(left, right));
        }
        layers.push(next);
    }
    const root = layers[layers.length - 1][0];

    // 7. Proofs per leaf
    const proofs: Record<Address, Hex[]> = {};
    for (let i = 0; i < leaves.length; i++) {
        proofs[leaves[i].account] = proofFor(layers, i);
    }

    return {
        epochId,
        snapshotBlock,
        epochUsdc,
        totalAllocated,
        eligibleHolders: leaves.length,
        leaves,
        proofs,
        root,
    };
}

function pairHash(a: Hex, b: Hex): Hex {
    // OZ standard: sort pair (min, max) so order doesn't matter for proofs
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return keccak256(
        encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [lo, hi]),
    );
}

function proofFor(layers: Hex[][], leafIdx: number): Hex[] {
    const proof: Hex[] = [];
    let idx = leafIdx;
    for (let l = 0; l < layers.length - 1; l++) {
        const layer = layers[l];
        const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
        if (siblingIdx < layer.length) {
            proof.push(layer[siblingIdx]);
        } else {
            // odd-out: sibling is self
            proof.push(layer[idx]);
        }
        idx = Math.floor(idx / 2);
    }
    return proof;
}
