import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const idl = JSON.parse(readFileSync(process.argv[2] ?? "idl/centerp_escrow.json", "utf8"));
assert.equal(idl.metadata.name, "centerp_escrow");
const source = readFileSync("programs/centerp_escrow/src/lib.rs", "utf8");
const declaredAddress = source.match(/^declare_id!\("([^"]+)"\);/m)?.[1];
assert.ok(declaredAddress);
assert.equal(idl.address, declaredAddress);
const settlement = ["invoice", "actor", "vault", "destination", "mint", "buyer", "token_program"];
const instructions = {
  create_invoice: ["invoice", "merchant", "mint", "system_program"],
  fund_invoice: ["invoice", "buyer", "vault", "source", "mint", "token_program", "system_program", "rent"],
  mark_delivered: ["invoice", "actor"],
  raise_dispute: ["invoice", "actor"],
  approve_and_release: settlement,
  refund: settlement,
  release_after_review: settlement,
  resolve_dispute: settlement,
};
assert.deepEqual(idl.instructions.map(({ name }) => name).sort(), Object.keys(instructions).sort());
for (const [name, accounts] of Object.entries(instructions)) {
  const instruction = idl.instructions.find((entry) => entry.name === name);
  assert.ok(instruction, name);
  assert.deepEqual(instruction.accounts.map((entry) => entry.name), accounts);
  assert.deepEqual(instruction.discriminator, Array.from(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)));
}
const create = idl.instructions.find(({ name }) => name === "create_invoice");
const fund = idl.instructions.find(({ name }) => name === "fund_invoice");
assert.deepEqual(create.accounts[0].pda.seeds, [
  { kind: "const", value: Array.from(Buffer.from("invoice")) },
  { kind: "account", path: "merchant" },
  { kind: "arg", path: "id" },
]);
assert.equal(create.accounts[2].address, "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
assert.deepEqual(fund.accounts.find(({ name }) => name === "vault").pda.seeds, [
  { kind: "const", value: Array.from(Buffer.from("vault")) },
  { kind: "account", path: "invoice" },
]);
const invoice = idl.types.find((entry) => entry.name === "Invoice");
assert.deepEqual(invoice.type.fields.map((entry) => entry.name), [
  "merchant", "buyer", "resolver", "mint", "id", "invoice_hash", "amount", "created_at",
  "delivery_deadline", "review_deadline", "dispute_deadline", "delivery_window", "review_window",
  "dispute_window", "status", "bump",
]);
const status = idl.types.find((entry) => entry.name === "InvoiceStatus");
assert.deepEqual(status.type.variants.map((entry) => entry.name), ["Open", "Funded", "Delivered", "Released", "Refunded", "Disputed"]);
const event = idl.events.find((entry) => entry.name === "InvoiceStatusChanged");
assert.deepEqual(event.discriminator, Array.from(createHash("sha256").update("event:InvoiceStatusChanged").digest().subarray(0, 8)));
assert.ok(idl.types.some((entry) => entry.name === event.name));
console.log("Validated the Anchor IDL instructions, PDA seeds, USDC mint, account layout, status variants, and event.");
