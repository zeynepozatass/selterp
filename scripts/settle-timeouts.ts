import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Connection, Keypair, PublicKey, sendAndConfirmTransaction } from "@solana/web3.js";
import { assertDevnetProgram, buildAction, explorer, loadDueInvoices, loadInvoice, RPC_URL } from "../lib/escrow";

async function main() {
  const { values } = parseArgs({ options: {
    program: { type: "string" }, keeper: { type: "string" }, execute: { type: "boolean" },
    watch: { type: "boolean" }, interval: { type: "string", default: "60" },
  } });
  if (!values.program || (values.execute && !values.keeper)) {
    throw new Error("Provide --program PROGRAM_ID. To submit transactions, include --execute --keeper KEYPAIR.json.");
  }
  const interval = Number(values.interval);
  if (!Number.isInteger(interval) || interval < 15 || interval > 3600) throw new Error("Use an interval from 15 to 3600 seconds.");
  const program = new PublicKey(values.program);
  const connection = new Connection(RPC_URL, {
    commitment: "confirmed",
    fetch: (url, init) => fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) }),
  });
  await assertDevnetProgram(connection, program);
  const payer = values.execute
    ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(values.keeper!, "utf8")))) : undefined;
  async function round() {
    const time = await connection.getBlockTime(await connection.getSlot("finalized"));
    if (time === null) throw new Error("Could not read the Devnet clock.");
    const due = await loadDueInvoices(connection, program, time);
    console.log(`${new Date(time * 1000).toISOString()} · ${due.length} invoices past their deadline`);
    let hadError = false;
    for (const invoice of due) {
      try {
        const current = await loadInvoice(connection, program, invoice.address);
        if (!current?.deadline || current.deadline > time || current.status !== invoice.status) continue;
        const outcome = current.status === "Delivered" ? "release" : "refund";
        console.log(`${outcome} · ${current.address}`);
        if (!payer) continue;
        const transaction = buildAction(program, current, payer.publicKey, "timeout");
        const signature = await sendAndConfirmTransaction(connection, transaction, [payer], {
          commitment: "confirmed", preflightCommitment: "confirmed", maxRetries: 3,
        });
        console.log(explorer("tx", signature));
      } catch (cause) {
        hadError = true;
        console.error(invoice.address.toBase58(), cause instanceof Error ? cause.message : String(cause));
      }
    }
    if (hadError && !values.watch) process.exitCode = 1;
  }
  do {
    try { await round(); }
    catch (cause) {
      if (!values.watch) throw cause;
      console.error(cause instanceof Error ? cause.message : String(cause));
    }
    if (values.watch) await delay(interval * 1000);
  } while (values.watch);
}

void main().catch((cause) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
