#!/usr/bin/env tsx
/**
 * Connect to AWS KMS, fetch each key's public key, derive its Ethereum address.
 * Run AFTER `terraform apply`.
 *
 * Usage:
 *   AWS_PROFILE=protocol-admin pnpm tsx src/scripts/derive-kms-addresses.ts \
 *     --master arn:aws:kms:us-east-1:111:key/UUID-MASTER \
 *     --agent  arn:aws:kms:us-east-1:111:key/UUID-AGENT  \
 *     --keeper arn:aws:kms:us-east-1:111:key/UUID-KEEPER
 *
 * Output (stdout):
 *   master_address: 0x...
 *   agent_address:  0x...
 *   keeper_address: 0x...
 *
 * These 3 addresses are PUBLIC by definition once they appear on chain. Send them to
 * the deploy scripts so they can be hardcoded.
 *
 * The private keys never leave the AWS HSM. This script only reads public keys.
 */

import { KmsAccount } from "../kms/signer.js";

function arg(name: string): string {
    const idx = process.argv.indexOf(`--${name}`);
    if (idx === -1 || idx === process.argv.length - 1) {
        console.error(`Missing --${name} <key-arn>`);
        process.exit(2);
    }
    return process.argv[idx + 1];
}

async function main(): Promise<void> {
    const masterKeyId = arg("master");
    const agentKeyId = arg("agent");
    const keeperKeyId = arg("keeper");

    const region = process.env.AWS_REGION ?? "us-east-1";

    const [master, agent, keeper] = await Promise.all([
        KmsAccount.create({ keyId: masterKeyId, region }),
        KmsAccount.create({ keyId: agentKeyId, region }),
        KmsAccount.create({ keyId: keeperKeyId, region }),
    ]);

    console.log("");
    console.log("============================================================");
    console.log(" KMS-derived Ethereum addresses                              ");
    console.log("============================================================");
    console.log(`master_address: ${master.address}`);
    console.log(`agent_address:  ${agent.address}`);
    console.log(`keeper_address: ${keeper.address}`);
    console.log("============================================================");
    console.log("");
    console.log("Add these 3 addresses to the deploy configuration.");
    console.log("They are PUBLIC. The private keys stay in the HSM forever.");
    console.log("");
}

main().catch((err) => {
    console.error("ERROR:", err);
    process.exit(1);
});
