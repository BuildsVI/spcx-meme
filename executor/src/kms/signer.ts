/**
 * AWS KMS-backed Ethereum signer compatible with viem's Account interface.
 *
 * The KMS key is of type ECC_SECG_P256K1 (secp256k1) and stays inside the HSM forever.
 * The signing flow is:
 *   1. Client computes the message hash (keccak256)
 *   2. Client sends hash to KMS.Sign API
 *   3. KMS HSM does secp256k1.sign(hash) inside the FIPS-certified hardware
 *   4. KMS returns a DER-encoded (r, s) signature
 *   5. Client decodes DER → (r, s)
 *   6. Client normalizes s to lower half (low-s convention required by Ethereum post-EIP-2)
 *   7. Client recovers v ∈ {27, 28} by checking which value yields the known address
 *
 * Security guarantees:
 *   - Private key never leaves the HSM
 *   - Every Sign request is logged in CloudTrail with timestamp + caller identity
 *   - IAM policy restricts who can call kms:Sign
 *   - Key cannot be deleted without 7-day pending window (configurable on create)
 *
 * References:
 *   - AWS KMS asymmetric key spec: https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html
 *   - DER signature format: RFC 5480 / RFC 3279
 *   - EIP-2 low-s requirement: https://eips.ethereum.org/EIPS/eip-2
 */

import {
    KMSClient,
    SignCommand,
    GetPublicKeyCommand,
    type MessageType,
    type SigningAlgorithmSpec,
} from "@aws-sdk/client-kms";
import {
    type LocalAccount,
    type Hex,
    type Address,
    type Hash,
    type SignableMessage,
    type TypedData,
    type TypedDataDefinition,
    type TransactionSerializable,
    type Signature,
    type CustomSource,
    hashMessage,
    hashTypedData,
    keccak256,
    toBytes,
    toHex,
    serializeTransaction,
    hexToBigInt,
    bytesToHex,
} from "viem";
import { publicKeyToAddress } from "viem/accounts";
import { secp256k1 } from "@noble/curves/secp256k1";
import asn1 from "asn1.js";

// secp256k1 group order (N) — needed for low-s normalization
const SECP256K1_N = BigInt(
    "0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141",
);
const HALF_N = SECP256K1_N / 2n;

// ASN.1 schema for ECDSA signature: SEQUENCE { r INTEGER, s INTEGER }
const EcdsaSignature = asn1.define("EcdsaSig", function (this: any) {
    this.seq().obj(this.key("r").int(), this.key("s").int());
});

// ASN.1 schema for SubjectPublicKeyInfo (returned by KMS GetPublicKey)
const SubjectPublicKeyInfo = asn1.define("SPKI", function (this: any) {
    this.seq().obj(
        this.key("algorithm")
            .seq()
            .obj(this.key("id").objid(), this.key("curve").objid()),
        this.key("pubKey").bitstr(),
    );
});

export interface KmsSignerConfig {
    /** AWS KMS Key ID or full ARN */
    keyId: string;
    /** AWS region (default: env AWS_REGION) */
    region?: string;
    /** Optional custom KMSClient (e.g. for testing or shared session) */
    kmsClient?: KMSClient;
}

interface RawSig {
    r: bigint;
    s: bigint;
}

/**
 * KmsAccount — implements viem's LocalAccount interface but signs via AWS KMS.
 *
 * Usage:
 *   const account = await KmsAccount.create({ keyId: "arn:aws:kms:..." });
 *   const client = createWalletClient({ account, chain: mainnet, transport: http() });
 *   await client.sendTransaction({ to: "0x...", value: 0n });
 */
export class KmsAccount implements LocalAccount {
    readonly address: Address;
    readonly publicKey: Hex;
    readonly source = "kms" as const;
    readonly type = "local" as const;

    private readonly kms: KMSClient;
    private readonly keyId: string;

    private constructor(opts: {
        kms: KMSClient;
        keyId: string;
        address: Address;
        publicKey: Hex;
    }) {
        this.kms = opts.kms;
        this.keyId = opts.keyId;
        this.address = opts.address;
        this.publicKey = opts.publicKey;
    }

    static async create(config: KmsSignerConfig): Promise<KmsAccount> {
        const kms =
            config.kmsClient ??
            new KMSClient({ region: config.region ?? process.env.AWS_REGION });

        // Fetch the SPKI-encoded public key once at startup
        const { PublicKey: spkiBytes } = await kms.send(
            new GetPublicKeyCommand({ KeyId: config.keyId }),
        );
        if (!spkiBytes) {
            throw new Error(`KMS key ${config.keyId} returned no public key`);
        }

        // Parse SPKI → uncompressed pubkey (0x04 || X || Y)
        const decoded = SubjectPublicKeyInfo.decode(Buffer.from(spkiBytes), "der");
        const pubKeyBytes = decoded.pubKey.data as Buffer;
        if (pubKeyBytes.length !== 65 || pubKeyBytes[0] !== 0x04) {
            throw new Error(
                `Unexpected KMS public key format: length=${pubKeyBytes.length}, prefix=0x${pubKeyBytes[0]?.toString(16)}`,
            );
        }
        const publicKey = bytesToHex(pubKeyBytes);
        const address = publicKeyToAddress(publicKey);

        return new KmsAccount({ kms, keyId: config.keyId, address, publicKey });
    }

    /**
     * Sign a 32-byte digest via KMS. Returns (r, s, v) Ethereum signature.
     */
    private async signDigest(digest: Hex): Promise<Signature> {
        const digestBytes = toBytes(digest);
        if (digestBytes.length !== 32) {
            throw new Error(`signDigest expects 32-byte digest, got ${digestBytes.length}`);
        }

        const messageType: MessageType = "DIGEST";
        const signingAlgorithm: SigningAlgorithmSpec = "ECDSA_SHA_256";
        // NOTE: We pass DIGEST so KMS doesn't re-hash. Ethereum uses keccak256, not SHA256;
        // KMS only accepts SHA-256 as a hash algorithm but in DIGEST mode it just signs the bytes.
        // The "ECDSA_SHA_256" name refers to the curve signing algorithm; the hash function is bypassed.

        const { Signature: derSig } = await this.kms.send(
            new SignCommand({
                KeyId: this.keyId,
                Message: digestBytes,
                MessageType: messageType,
                SigningAlgorithm: signingAlgorithm,
            }),
        );
        if (!derSig) throw new Error("KMS Sign returned no signature");

        const { r, s } = this.decodeDer(Buffer.from(derSig));
        const sNorm = this.normalizeS(s);
        const v = this.recoverV(digestBytes, r, sNorm);

        return {
            r: toHex(r, { size: 32 }),
            s: toHex(sNorm, { size: 32 }),
            v: BigInt(v),
            yParity: v === 27 ? 0 : 1,
        };
    }

    private decodeDer(der: Buffer): RawSig {
        const decoded = EcdsaSignature.decode(der, "der");
        return {
            r: BigInt(decoded.r.toString()),
            s: BigInt(decoded.s.toString()),
        };
    }

    /**
     * EIP-2: Ethereum requires s ≤ N/2. KMS may return s in the upper half;
     * we flip it to the lower half by computing N - s. This is mathematically equivalent.
     */
    private normalizeS(s: bigint): bigint {
        return s > HALF_N ? SECP256K1_N - s : s;
    }

    /**
     * Recover v (27 or 28) by trying both and checking which yields our known address.
     * This is deterministic and cheap (~1ms).
     */
    private recoverV(digest: Uint8Array, r: bigint, s: bigint): 27 | 28 {
        for (const recovery of [0, 1] as const) {
            const sig = new secp256k1.Signature(r, s).addRecoveryBit(recovery);
            const recoveredPubBytes = sig.recoverPublicKey(digest).toRawBytes(false); // uncompressed
            const recoveredAddr = publicKeyToAddress(bytesToHex(recoveredPubBytes));
            if (recoveredAddr.toLowerCase() === this.address.toLowerCase()) {
                return (27 + recovery) as 27 | 28;
            }
        }
        throw new Error(
            `Could not recover v from KMS signature for address ${this.address}`,
        );
    }

    // -------- viem LocalAccount interface --------

    async signMessage({ message }: { message: SignableMessage }): Promise<Hex> {
        const digest = hashMessage(message);
        const sig = await this.signDigest(digest);
        return this.serializeSignature(sig);
    }

    async signTransaction(
        transaction: TransactionSerializable,
        options?: { serializer?: typeof serializeTransaction },
    ): Promise<Hex> {
        const serializer = options?.serializer ?? serializeTransaction;
        // 1. Pre-hash the unsigned tx
        const unsigned = serializer(transaction);
        const digest = keccak256(unsigned);
        const sig = await this.signDigest(digest);
        // 2. Re-serialize with the signature attached
        return serializer(transaction, sig);
    }

    async signTypedData<
        const typedData extends TypedData | { [key: string]: unknown },
        primaryType extends keyof typedData | "EIP712Domain" = keyof typedData,
    >(parameters: TypedDataDefinition<typedData, primaryType>): Promise<Hex> {
        const digest = hashTypedData(parameters);
        const sig = await this.signDigest(digest);
        return this.serializeSignature(sig);
    }

    private serializeSignature(sig: Signature): Hex {
        const r = sig.r.slice(2).padStart(64, "0");
        const s = sig.s.slice(2).padStart(64, "0");
        const v = (sig.v ?? BigInt(27 + (sig.yParity ?? 0))).toString(16).padStart(2, "0");
        return `0x${r}${s}${v}` as Hex;
    }

    // Required by some viem APIs for "experimental" features; we don't support them.
    get nonceManager(): undefined {
        return undefined;
    }

    sign(_parameters: { hash: Hash }): Promise<Hex> {
        return this.signDigest(_parameters.hash).then((s) => this.serializeSignature(s));
    }

    // Marker for viem to treat this as a custom source signer
    get experimental_signAuthorization(): undefined {
        return undefined;
    }
}

/**
 * Standalone helper if you just want to derive the address from a KMS key without instantiating an account.
 * Useful in setup scripts ("which address corresponds to my new KMS key?").
 */
export async function getKmsAddress(config: KmsSignerConfig): Promise<Address> {
    const account = await KmsAccount.create(config);
    return account.address;
}
