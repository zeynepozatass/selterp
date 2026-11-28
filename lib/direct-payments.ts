import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, getAssociatedTokenAddressSync, TokenAccountNotFoundError } from "@solana/spl-token";
import { PublicKey, Transaction, type Connection } from "@solana/web3.js";
import bs58 from "bs58";
import { findRecord, readErp, updateErp, walletAddress, type Operations, type PurchaseLine } from "./erp";
import { MINT } from "./escrow";
import { assertDevnet } from "./solana";

export type Payable = { kind: "supplier" | "salary"; id: string };

export function purchaseAmount(lines: PurchaseLine[]) {
  return lines.reduce((sum, line) => sum + BigInt(line.price) * BigInt(line.quantity), 0n);
}

function payable(operations: Operations, target: Payable) {
  if (target.kind === "supplier") {
    const row = findRecord(operations.purchases, target.id, "purchase order");
    const supplier = findRecord(operations.contacts.filter(({ role }) => role === "Supplier"), row.supplier, "supplier");
    return { row, wallet: supplier.wallet, amount: purchaseAmount(row.lines), paid: !!row.payment?.confirmedAt };
  }
  const row = findRecord(operations.payroll, target.id, "salary liability");
  const employee = findRecord(operations.employees, row.employee, "employee");
  return { row, wallet: employee.wallet, amount: BigInt(row.amount), paid: row.paid || !!row.payment?.confirmedAt };
}

export async function payDirect(connection: Connection, signer: PublicKey, company: string, target: Payable,
  sign: (<T extends Transaction>(tx: T) => Promise<T>) | undefined) {
  if (!navigator.locks) throw new Error("Open Selterp in a browser that supports payment locking (Chrome or Edge).");
  const owner = signer.toBase58();
  return navigator.locks.request(`selterp:direct-pay:${owner}:${company}:${target.kind}:${target.id}`, async () => {
    await assertDevnet(connection);
    const read = () => {
      const workspace = readErp(owner);
      if (workspace.active !== company) throw new Error("The active workspace changed. Try again.");
      return payable(workspace.records[company], target);
    };
    const current = read();
    let pending = current.row.payment;
    if (current.paid) throw new Error("This record is already paid.");
    if (!pending) {
      if (!sign) throw new Error("Connect a wallet that can sign transactions.");
      if (!current.wallet) throw new Error("Add a Solana wallet address to the recipient record before paying.");
      const recipient = new PublicKey(walletAddress(current.wallet));
      if (recipient.equals(signer)) throw new Error("Use a recipient wallet different from the payer.");
      if (current.amount <= 0n || current.amount >= 1n << 64n) throw new Error("The payment amount is outside the supported range.");
      const source = getAssociatedTokenAddressSync(MINT, signer);
      const destination = getAssociatedTokenAddressSync(MINT, recipient);
      const tokenAccount = await getAccount(connection, source, "confirmed").catch((cause: unknown) => {
        if (cause instanceof TokenAccountNotFoundError) throw new Error("Add Devnet USDC to the connected payer wallet before paying.");
        throw cause;
      });
      if (tokenAccount.amount < current.amount) throw new Error("The connected wallet has insufficient Devnet USDC for this payment.");
      const block = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: signer, ...block }).add(
        createAssociatedTokenAccountIdempotentInstruction(signer, destination, recipient, MINT),
        createTransferCheckedInstruction(source, MINT, destination, signer, current.amount, 6),
      );
      const message = tx.serializeMessage();
      const signed = await sign(tx);
      if (!signed.signature || !message.equals(signed.serializeMessage())) throw new Error("The wallet changed the payment or did not sign it.");
      const bytes = signed.serialize();
      pending = { signature: bs58.encode(signed.signature), recipient: recipient.toBase58(), amount: current.amount.toString(), lastValidBlockHeight: block.lastValidBlockHeight };
      const submission = pending;
      await updateErp(owner, (workspace) => {
        if (workspace.active !== company) throw new Error("The active workspace changed. Try again.");
        const latest = payable(workspace.records[company], target);
        if (latest.paid || latest.row.payment || latest.wallet !== current.wallet || latest.amount !== current.amount) {
          throw new Error("The payment record changed. Review it before signing again.");
        }
        latest.row.payment = submission;
      });
      try { await connection.sendRawTransaction(bytes, { preflightCommitment: "confirmed", maxRetries: 2 }); }
      catch { /* The RPC may have accepted the transaction before losing the response. Check the recorded signature. */ }
    }
    const receipt = pending;
    for (let attempt = 0; attempt < 8; attempt++) {
      const status = (await connection.getSignatureStatuses([receipt.signature], { searchTransactionHistory: true })).value[0];
      const confirmed = status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
      const expired = !status && (await connection.getBlockHeight("finalized")) > receipt.lastValidBlockHeight;
      if (confirmed || expired) {
        await updateErp(owner, (workspace) => {
          const { row } = payable(workspace.records[company], target);
          if (row.payment?.signature !== receipt.signature) throw new Error("Payment receipt changed. Reload the workspace.");
          if (status?.err || expired) delete row.payment;
          else {
            row.payment = { ...receipt, confirmedAt: Date.now() };
            if ("paid" in row) row.paid = true;
          }
        });
        if (status?.err || expired) throw new Error("The transaction failed or expired. You can retry the payment.");
        return "confirmed" as const;
      }
      if (attempt < 7) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    return "pending" as const;
  });
}
