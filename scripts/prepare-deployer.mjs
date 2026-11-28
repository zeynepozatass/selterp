import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Keypair } from "@solana/web3.js";

// Devnet only: never overwrite the signer, print its secret, or commit it.
const path = resolve("target/deploy/selterp-deployer-keypair.json");
mkdirSync(dirname(path), { recursive: true });
if (!existsSync(path)) {
  const signer = Keypair.generate();
  writeFileSync(path, JSON.stringify(Array.from(signer.secretKey)), { flag: "wx", mode: 0o600 });
}
const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
console.log(`Devnet deployment address: ${signer.publicKey.toBase58()}`);
console.log(`Private key file: ${path}`);
console.log("Keep this file private and back it up; it is ignored by Git.");
