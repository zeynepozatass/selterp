import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { getAssociatedTokenAddressSync, unpackAccount } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, type Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import {
  activityForStatus, assertDevnetProgram, buildAction, DAY, explorer, loadActivity, loadInvoice, MINT,
  parseUsdc, prepareInvoice, readableTransactionError, RPC_URL, vaultAddress, type Status,
} from "../lib/escrow";

async function main() {
  const { values } = parseArgs({ options: {
    program: { type: "string" }, merchant: { type: "string" }, buyer: { type: "string" },
    amount: { type: "string", default: "1" },
  } });
  if (!values.program || !values.merchant || !values.buyer) {
    throw new Error("Provide --program PROGRAM_ID --merchant MERCHANT_KEYPAIR --buyer BUYER_KEYPAIR [--amount 1].");
  }
  const program = new PublicKey(values.program);
  const amount = parseUsdc(values.amount);
  const connection = new Connection(RPC_URL, {
    commitment: "confirmed",
    fetch: (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) }),
  });
  // Check the cluster and executable before loading signing keys or preparing transactions.
  await assertDevnetProgram(connection, program);
  async function readSigner(path: string) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(path, "utf8"))));
  }
  const merchant = await readSigner(values.merchant);
  const buyer = await readSigner(values.buyer);
  assert.ok(!merchant.publicKey.equals(buyer.publicKey), "Use distinct test wallets.");

  const buyerAta = getAssociatedTokenAddressSync(MINT, buyer.publicKey);
  const merchantAta = getAssociatedTokenAddressSync(MINT, merchant.publicKey);
  const [buyerTokens, merchantTokens, merchantSol, buyerSol, invoiceRent, tokenRent] = await Promise.all([
    connection.getAccountInfo(buyerAta), connection.getAccountInfo(merchantAta),
    connection.getBalance(merchant.publicKey), connection.getBalance(buyer.publicKey),
    connection.getMinimumBalanceForRentExemption(254), connection.getMinimumBalanceForRentExemption(165),
  ]);
  assert.ok(buyerTokens && unpackAccount(buyerAta, buyerTokens).amount >= amount,
    `Fund buyer ${buyer.publicKey} with at least ${values.amount} Devnet USDC.`);
  assert.ok(merchantSol >= invoiceRent + 30_000, `Fund merchant ${merchant.publicKey} with Devnet SOL for invoice rent and fees.`);
  assert.ok(buyerSol >= tokenRent * (merchantTokens ? 1 : 2) + 30_000,
    `Fund buyer ${buyer.publicKey} with Devnet SOL for vault rent, recipient account rent and fees.`);

  const { address, tx } = await prepareInvoice(program, merchant.publicKey, {
    buyer: buyer.publicKey, resolver: Keypair.generate().publicKey, amount, deliveryWindow: DAY, reviewWindow: DAY,
  }, { reference: "", customer: "", description: "Centerp Devnet smoke test" });
  console.log(`Invoice ${address} ${explorer("address", address.toBase58())}`);

  async function send(instruction: Transaction, signer: Keypair, step: Status) {
    const block = await connection.getLatestBlockhash("confirmed");
    instruction.feePayer = signer.publicKey;
    instruction.recentBlockhash = block.blockhash;
    instruction.sign(signer);
    assert.ok(instruction.signature, "Signing did not produce a transaction signature.");
    const signature = bs58.encode(instruction.signature);
    console.log(`${step} transaction ${explorer("tx", signature)}`);
    await connection.sendRawTransaction(instruction.serialize(), { preflightCommitment: "confirmed", maxRetries: 3 });
    for (let attempt = 0; attempt < 35; attempt++) {
      const { value: [result] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      if (result?.confirmationStatus === "confirmed" || result?.confirmationStatus === "finalized") {
        assert.equal(result.err, null, `Transaction failed at ${step}.`);
        const invoice = await loadInvoice(connection, program, address, result.slot);
        assert.ok(invoice, "The confirmed invoice account is unavailable.");
        assert.equal(invoice.status, step);
        return { invoice, signature, slot: result.slot };
      }
      await delay(1_000);
    }
    throw new Error("Confirmation is pending. Check the printed transaction and resume from the invoice detail page before rerunning.");
  }

  const opened = await send(tx, merchant, "Awaiting funding");
  const funded = await send(buildAction(program, opened.invoice, buyer.publicKey, "fund"), buyer, "Funded");
  const vault = vaultAddress(program, address);
  const vaultTokens = await connection.getAccountInfo(vault, { commitment: "confirmed", minContextSlot: funded.slot });
  assert.equal(unpackAccount(vault, vaultTokens).amount, amount, "Vault must hold the invoiced USDC amount.");
  const delivered = await send(buildAction(program, funded.invoice, merchant.publicKey, "deliver"), merchant, "Delivered");
  const released = await send(buildAction(program, delivered.invoice, buyer.publicKey, "approve"), buyer, "Released");
  assert.equal(await connection.getAccountInfo(vault, { commitment: "confirmed", minContextSlot: released.slot }), null);

  for (let attempt = 0; attempt < 12; attempt++) {
    const transaction = await connection.getParsedTransaction(released.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const activity = await loadActivity(connection, program, address);
    if (transaction?.meta && activityForStatus("Released", activity)) {
      const index = transaction.transaction.message.accountKeys.findIndex(({ pubkey }) => pubkey.equals(merchantAta));
      const before = transaction.meta.preTokenBalances?.find((entry) => entry.accountIndex === index && entry.mint === MINT.toBase58());
      const after = transaction.meta.postTokenBalances?.find((entry) => entry.accountIndex === index && entry.mint === MINT.toBase58());
      assert.ok(after, "The release transaction must contain the merchant USDC balance.");
      assert.equal(BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? 0), amount);
      for (const [status, signature] of [
        ["Awaiting funding", opened.signature], ["Funded", funded.signature], ["Delivered", delivered.signature], ["Released", released.signature],
      ] as const) assert.equal(activityForStatus(status, activity)?.signature, signature);
      console.log("Devnet verified the four lifecycle transactions, exact merchant USDC credit, and vault closure.");
      return;
    }
    await delay(1_500);
  }
  throw new Error("Release confirmed. The RPC has not indexed the reconciliation data yet. Check the printed Explorer links.");
}

void main().catch((cause) => {
  console.error(readableTransactionError(cause));
  process.exitCode = 1;
});
