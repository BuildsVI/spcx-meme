#!/usr/bin/env node
/**
 * Lightweight solc-js compiler para verificación rápida de sintaxis.
 * NO sustituye a `forge build`. Para testing real usar Foundry.
 *
 * Uso: node compile.js src/SPCXMeme.sol
 */
const fs = require("fs");
const path = require("path");
const solc = require("solc");

const target = process.argv[2];
if (!target) {
    console.error("Usage: node compile.js <path/to/Contract.sol>");
    process.exit(2);
}

const resolveImport = (importPath) => {
    // OpenZeppelin remap
    if (importPath.startsWith("@openzeppelin/")) {
        const full = path.join(__dirname, "node_modules", importPath);
        if (fs.existsSync(full)) {
            return { contents: fs.readFileSync(full, "utf8") };
        }
    }
    // forge-std (not installed here, skip)
    if (importPath.startsWith("forge-std/")) {
        return { error: "forge-std not installed in sandbox; OK for production via forge install" };
    }
    // relative
    const rel = path.resolve(path.dirname(target), importPath);
    if (fs.existsSync(rel)) {
        return { contents: fs.readFileSync(rel, "utf8") };
    }
    // absolute project path
    const projRel = path.join(__dirname, importPath);
    if (fs.existsSync(projRel)) {
        return { contents: fs.readFileSync(projRel, "utf8") };
    }
    return { error: `not found: ${importPath}` };
};

const sources = { [target]: { content: fs.readFileSync(target, "utf8") } };

const input = {
    language: "Solidity",
    sources,
    settings: {
        optimizer: { enabled: true, runs: 1_000_000 },
        outputSelection: {
            "*": { "*": ["abi", "evm.bytecode.object", "evm.gasEstimates"] },
        },
        evmVersion: "cancun",
    },
};

const output = JSON.parse(
    solc.compile(JSON.stringify(input), { import: resolveImport })
);

let hasError = false;
for (const e of output.errors || []) {
    if (e.severity === "error") hasError = true;
    console.log(e.formattedMessage || e.message);
}

if (hasError) {
    console.error("\n❌ Compilation failed");
    process.exit(1);
}

console.log("\n✅ Compilation OK");
for (const [file, contracts] of Object.entries(output.contracts || {})) {
    for (const [name, c] of Object.entries(contracts)) {
        if (c.evm && c.evm.bytecode && c.evm.bytecode.object) {
            const sz = c.evm.bytecode.object.length / 2; // hex bytes
            console.log(`  ${file}:${name}  bytecode=${sz}B`);
        }
    }
}
