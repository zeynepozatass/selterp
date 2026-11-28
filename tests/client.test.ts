import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { balance, companyProfile, completeWork, dispatchOrder, mockBalance, mockQuote, newErp, readErp, receivePurchase, recordMockConversion, transferStock, walletAddress } from "../lib/erp";
import { matchesOrder, newOrder, orderAmount, orderDetails } from "../lib/orders";
import { loadDueInvoices } from "../lib/escrow";
import { makeWorkspaceBackup, restoreWorkspaceBackup } from "../lib/workspace-backup";
import bs58 from "bs58";
import { Keypair, PublicKey, SendTransactionError, SYSVAR_RENT_PUBKEY, Transaction, type Connection } from "@solana/web3.js";
import { AccountLayout, ACCOUNT_SIZE, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { payDirect } from "../lib/direct-payments";
import { directJournal } from "../lib/journal";
import { assertDevnetProgram, availableActions, buildAction, DAY, decodeInvoice, formatUsdc, hashDetails, invoiceAddress, loadActivityPage, loadInvoices, MINT, parseUsdc, prepareInvoice, readableTransactionError, vaultAddress, type Invoice } from "../lib/escrow";

const program = Keypair.generate().publicKey;
const merchant = Keypair.generate().publicKey;
const buyer = Keypair.generate().publicKey;
const resolver = Keypair.generate().publicKey;
const deadline = 2_000_000;
const tag = (name: string) => createHash("sha256").update(name).digest().subarray(0, 8);

test("a direct salary payment recovers a lost RPC response without signing or sending twice", async () => {
  const payer = Keypair.generate();
  const owner = payer.publicKey.toBase58();
  const erp = newErp();
  erp.records.default.employees.push({ id: "employee", name: "Example employee", position: "Operations", wallet: buyer.toBase58() });
  erp.records.default.payroll.push({ id: "salary", employee: "employee", period: "2026-11", amount: "1000000", paid: false });
  const storage = new Map([[`selterp:erp:v1:${owner}`, JSON.stringify(erp)]]);
  const globals = {
    navigator: { locks: { request: async (_name: string, callback: () => Promise<unknown>) => callback() } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    window: new EventTarget(),
  };
  const saved = Object.entries(globals).map(([key, value]) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    return { key, original };
  });
  try {
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode({ mint: MINT, owner: payer.publicKey, amount: 2_000_000n, delegateOption: 0,
      delegate: PublicKey.default, state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n,
      closeAuthorityOption: 0, closeAuthority: PublicKey.default }, data);
    const broadcasts: { tx: Transaction; savedSignature?: string }[] = [];
    let rpcRecovers = false;
    const rpc = {
      getGenesisHash: async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      getAccountInfo: async () => ({ owner: TOKEN_PROGRAM_ID, data }),
      getLatestBlockhash: async () => ({ blockhash: program.toBase58(), lastValidBlockHeight: 500 }),
      sendRawTransaction: async (bytes: Buffer) => {
        broadcasts.push({ tx: Transaction.from(bytes), savedSignature: readErp(owner).records.default.payroll[0].payment?.signature });
        throw new Error("RPC response lost");
      },
      getSignatureStatuses: async () => {
        if (!rpcRecovers) throw new Error("RPC unavailable");
        return { value: [{ confirmationStatus: "confirmed", err: null }] };
      },
    } as unknown as Connection;
    const target = { kind: "salary", id: "salary" } as const;
    await assert.rejects(payDirect(rpc, payer.publicKey, "default", target, async (tx) => { tx.sign(payer); return tx; }), /RPC unavailable/);
    assert.equal(directJournal(readErp(owner).records.default).length, 0);
    rpcRecovers = true;
    assert.equal(await payDirect(rpc, payer.publicKey, "default", target, undefined), "confirmed");
    assert.equal(broadcasts.length, 1);
    const [{ tx, savedSignature }] = broadcasts;
    assert.equal(tx.instructions[1].data.readBigUInt64LE(1), 1_000_000n);
    assert.equal(savedSignature, bs58.encode(tx.signature!));
    const operations = readErp(owner).records.default;
    assert.equal(operations.payroll[0].paid, true);
    assert.equal(directJournal(operations)[0].signature, operations.payroll[0].payment?.signature);
    await assert.rejects(payDirect(rpc, payer.publicKey, "default", target, undefined), /already paid/);
  } finally {
    for (const { key, original } of saved) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("workspace backup is wallet-scoped, rejects foreign records and never overwrites existing data", () => {
  const store = (): Storage => {
    const values = new Map<string, string>();
    return { get length() { return values.size; }, clear: () => values.clear(), getItem: (key) => values.get(key) ?? null,
      key: (index) => Array.from(values.keys())[index] ?? null, removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, value); } };
  };
  const source = store(), destination = store(), wallet = merchant.toBase58();
  const key = `selterp:erp:v1:${wallet}`;
  source.setItem(key, JSON.stringify(newErp()));
  source.setItem(`selterp:erp:v1:${buyer}`, JSON.stringify(newErp()));
  source.setItem(`selterp:journal:v1:${wallet}:unverified`, "{}");
  const backup = makeWorkspaceBackup(source, wallet);
  assert.deepEqual(Object.keys(backup.records), [key]);
  assert.throws(() => restoreWorkspaceBackup(destination, buyer.toBase58(), JSON.stringify(backup)), /different wallet/);
  assert.deepEqual(restoreWorkspaceBackup(destination, wallet, JSON.stringify(backup)), { restored: 1, skipped: 0 });
  destination.setItem(key, "existing data");
  assert.deepEqual(restoreWorkspaceBackup(destination, wallet, JSON.stringify(backup)), { restored: 0, skipped: 1 });
  assert.equal(destination.getItem(key), "existing data");
  const poisoned = { ...backup, records: { ...backup.records, [`selterp:erp:v1:${buyer}`]: "{}" } };
  assert.throws(() => restoreWorkspaceBackup(destination, wallet, JSON.stringify(poisoned)), /invalid record/);
  const twoRecords = { ...backup, records: { ...backup.records, [`selterp:orders:v1:${wallet}:${"a".repeat(64)}`]: JSON.stringify({
    id: "a".repeat(64), salt: "b".repeat(64), reference: "SO-1", customer: "Customer", description: "Order",
    buyer: buyer.toBase58(), resolver: resolver.toBase58(), created: 1, deliveryDays: 7, reviewDays: 3,
    lines: [{ description: "Service", quantity: 1, unitBaseUnits: "1000000" }],
  }) } };
  const failing = store();
  const write = failing.setItem;
  let writes = 0;
  failing.setItem = (itemKey, value) => { if (++writes === 2) throw new Error("quota"); write(itemKey, value); };
  assert.throws(() => restoreWorkspaceBackup(failing, wallet, JSON.stringify(twoRecords)), /rolled back/);
  assert.equal(failing.length, 0);
});

test("live mode accepts the full devnet genesis and an executable program only", async () => {
  const devnet = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
  const rpc = (genesis: string, executable: boolean) => ({
    getGenesisHash: async () => genesis,
    getAccountInfo: async () => ({ executable }),
  }) as unknown as Connection;
  await assert.doesNotReject(assertDevnetProgram(rpc(devnet, true), program));
  await assert.rejects(assertDevnetProgram(rpc("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d", true), program), /not Solana devnet/);
  await assert.rejects(assertDevnetProgram(rpc(devnet, false), program), /not deployed/);
});

test("USDC conversion preserves single base units and the u64 ceiling", () => {
  assert.equal(parseUsdc("18446744073709.551615"), (2n ** 64n) - 1n);
  assert.equal(parseUsdc("0.000001"), 1n);
  assert.equal(formatUsdc(1n), "0.000001");
  assert.equal(formatUsdc(10_999_999_999n), "10,999.999999");
  assert.equal(formatUsdc(10_100_000n), "10.10");
  assert.throws(() => parseUsdc("18446744073709.551616"));
  assert.throws(() => parseUsdc("0"));
  assert.throws(() => parseUsdc("0.0000001"));
});

test("wallet, RPC, and Anchor failures explain the appropriate recovery", () => {
  const simulation = (log: string) => new SendTransactionError({
    action: "simulate", signature: "", transactionMessage: "Transaction simulation failed", logs: [log],
  });
  assert.match(readableTransactionError(new Error("User rejected the request")), /wallet request was declined/);
  assert.match(readableTransactionError(new Error("429 Too Many Requests")), /connection is busy/);
  assert.match(readableTransactionError(simulation("Error Code: AccountNotInitialized")), /Devnet USDC token account/);
  assert.match(readableTransactionError(simulation("insufficient funds for rent")), /Add Devnet SOL/);
  assert.match(readableTransactionError(simulation("Error Code: InvalidStatus")), /Reload it/);
});

test("create instruction encodes the Anchor ABI and commits to private order data", async () => {
  const first = await prepareInvoice(program, merchant, {
    buyer, resolver, amount: 1n, deliveryWindow: 7 * DAY, reviewWindow: 3 * DAY,
  }, { reference: "ORDER-TEST", customer: "Private customer", description: "Private description" });
  const [{ data, keys }] = first.tx.instructions;
  assert.deepEqual(data.subarray(0, 8), tag("global:create_invoice"));
  assert.deepEqual(data.subarray(40, 72), await hashDetails(first.address, first.record));
  assert.notDeepEqual(data.subarray(40, 72), await hashDetails(first.address, { ...first.record, reference: "Changed" }));
  assert.equal(data.subarray(72, 104).equals(buyer.toBuffer()), true);
  assert.equal(data.subarray(104, 136).equals(resolver.toBuffer()), true);
  assert.equal(data.readBigUInt64LE(136), 1n);
  assert.equal(data.readUInt32LE(144), 7 * DAY);
  assert.equal(data.readUInt32LE(148), 3 * DAY);
  assert.equal(data.includes(Buffer.from("ORDER-TEST")), false);
  const derived = PublicKey.findProgramAddressSync([Buffer.from("invoice"), merchant.toBuffer(), data.subarray(8, 40)], program)[0];
  assert.equal(keys[0].pubkey.toBase58(), derived.toBase58());
  assert.ok(keys[2].pubkey.equals(MINT));
});

test("invoice decoder, role rules, timeout boundary, and vault metas match the program", () => {
  const address = Keypair.generate().publicKey;
  const data = Buffer.alloc(254);
  tag("account:Invoice").copy(data, 0);
  merchant.toBuffer().copy(data, 8);
  buyer.toBuffer().copy(data, 40);
  resolver.toBuffer().copy(data, 72);
  MINT.toBuffer().copy(data, 104);
  data.writeBigUInt64LE(123n, 200);
  data.writeBigInt64LE(BigInt(deadline), 224);
  data[252] = 2;
  const invoice = decodeInvoice(address, data);
  assert.equal(invoice.status, "Delivered");
  assert.equal(invoice.amount, 123n);
  assert.ok(invoice.mint.equals(MINT));
  assert.deepEqual(availableActions(invoice, buyer, deadline - 1).map(({ action }) => action), ["approve", "dispute"]);
  assert.deepEqual(availableActions(invoice, resolver, deadline - 1), []);
  assert.deepEqual(availableActions(invoice, resolver, deadline).map(({ action }) => action), ["timeout"]);
  const disputed: Invoice = { ...invoice, status: "Disputed" };
  assert.deepEqual(availableActions(disputed, resolver, deadline - 1).map(({ action }) => action), ["resolveRelease", "resolveRefund"]);
  const fund = buildAction(program, invoice, buyer, "fund").instructions[0];
  assert.deepEqual(fund.data, tag("global:fund_invoice"));
  assert.ok(fund.keys[2].pubkey.equals(vaultAddress(program, address)));
  assert.ok(fund.keys[7].pubkey.equals(SYSVAR_RENT_PUBKEY));
  assert.deepEqual(buildAction(program, disputed, resolver, "resolveRefund").instructions[1].data,
    Buffer.concat([tag("global:resolve_dispute"), Buffer.from([0])]));
  assert.deepEqual(buildAction(program, disputed, resolver, "resolveRelease").instructions[1].data,
    Buffer.concat([tag("global:resolve_dispute"), Buffer.from([1])]));
  assert.deepEqual(buildAction(program, disputed, resolver, "timeout").instructions[1].data, tag("global:refund"));
  assert.deepEqual(buildAction(program, invoice, resolver, "timeout").instructions[1].data, tag("global:release_after_review"));
  assert.deepEqual(buildAction(program, invoice, buyer, "approve").instructions[1].data, tag("global:approve_and_release"));
  assert.deepEqual(buildAction(program, invoice, buyer, "dispute").instructions[0].data, tag("global:raise_dispute"));
  data[252] = 6;
  assert.throws(() => decodeInvoice(address, data));
});

test("dashboard discovery includes assigned disputes without including other resolver assignments", async () => {
  function fixture(status: number, identifier: number, assignedResolver = resolver) {
    const id = Buffer.alloc(32, identifier);
    const data = Buffer.alloc(254);
    tag("account:Invoice").copy(data);
    merchant.toBuffer().copy(data, 8);
    buyer.toBuffer().copy(data, 40);
    assignedResolver.toBuffer().copy(data, 72);
    MINT.toBuffer().copy(data, 104);
    id.copy(data, 136);
    data[252] = status;
    return { pubkey: invoiceAddress(program, merchant, id), account: { owner: program, data } };
  }
  const open = fixture(0, 1);
  const disputed = fixture(5, 2);
  const resolved = fixture(4, 3);
  const other = fixture(5, 4, Keypair.generate().publicKey);
  const offsets: number[] = [];
  const connection = {
    getProgramAccounts: async (_program: PublicKey, config: { filters: [unknown, unknown, { memcmp: { offset: number } }] }) => {
      const { offset } = config.filters[2].memcmp;
      offsets.push(offset);
      return offset === 72 ? [open, disputed, resolved, other] : [];
    },
  } as unknown as Connection;

  assert.deepEqual(await loadInvoices(connection, program, resolver), []);
  assert.deepEqual(offsets, [8, 40]);
  offsets.length = 0;
  const invoices = await loadInvoices(connection, program, resolver, { includeDisputes: true });
  assert.deepEqual(offsets, [8, 40, 72]);
  assert.deepEqual(invoices.map(({ address }) => address.toBase58()), [disputed.pubkey.toBase58()]);
});

test("invoice history can page past unrelated transactions and identify the verified creation", async () => {
  const created = await prepareInvoice(program, merchant, {
    buyer, resolver, amount: 1n, deliveryWindow: DAY, reviewWindow: DAY,
  }, { reference: "", customer: "", description: "" });
  const creation = { programId: program, accounts: [created.address], data: bs58.encode(created.tx.instructions[0].data) };
  const signatures = Array.from({ length: 36 }, (_, index) => `unrelated-${index}`).concat(["failed-create", "actual-create"]);
  const connection = {
    getSignaturesForAddress: async (_address: PublicKey, options: { before?: string; limit: number }) => {
      const start = options.before ? signatures.indexOf(options.before) + 1 : 0;
      return signatures.slice(start, start + options.limit).map((signature) => ({
        signature, err: signature === "failed-create" ? { InstructionError: [0, "Custom"] } : null, blockTime: 1,
      }));
    },
    getParsedTransactions: async (requested: string[]) => {
      assert.ok(!requested.includes("failed-create"));
      return requested.map((signature) => ({
        meta: { err: null }, transaction: { message: { instructions: signature === "actual-create" ? [creation] : [] } },
      }));
    },
  } as unknown as Connection;
  const newest = await loadActivityPage(connection, program, created.address);
  assert.deepEqual(newest, { activity: [], incomplete: false, nextBefore: "unrelated-35" });
  const earlier = await loadActivityPage(connection, program, created.address, newest.nextBefore);
  assert.equal(earlier.nextBefore, undefined);
  assert.deepEqual(earlier.activity, [{ signature: "actual-create", status: "Awaiting funding", label: "Invoice created", time: 1 }]);
});

test("workspace, contacts and stock isolate purchasing, production, transfer and sales dispatch", () => {
  const erp = newErp();
  const first = erp.active;
  companyProfile(erp, { name: "Assembly", legalName: "Assembly Ltd", email: "" }, true);
  const operations = erp.records[erp.active];
  assert.notEqual(erp.active, first);
  assert.equal(erp.companies.find(({id}) => id === erp.active)?.legalName, "Assembly Ltd");
  assert.equal(walletAddress(buyer.toBase58()), buyer.toBase58());
  assert.throws(() => walletAddress(PublicKey.default.toBase58()));
  operations.contacts.push({ id: "supplier", role: "Supplier", name: "Materials", wallet: buyer.toBase58(), email: "" });
  operations.items.push({ id: "material", name: "Material", sku: "MAT" }, { id: "unit", name: "Finished", sku: "UNIT" });
  operations.warehouses.push({ id: "main", name: "Main" }, { id: "dispatch", name: "Dispatch" });
  operations.purchases.push({ id: "po", reference: "PO-1", supplier: "supplier", warehouse: "main",
    lines: [{ item: "material", quantity: 12, price: "29999" }, { item: "unit", quantity: 1, price: "99999" }], received: false });
  assert.equal(balance(operations, "main", "material"), 0);
  receivePurchase(operations, "po");
  assert.equal(balance(operations, "main", "material"), 12);
  assert.throws(() => receivePurchase(operations, "po"), /already received/);
  operations.work.push({ id: "work", reference: "WO-1", warehouse: "main", inputs: [{ item: "material", quantity: 8 }],
    output: { item: "unit", quantity: 5 }, completed: false });
  completeWork(operations, "work");
  assert.equal(balance(operations, "main", "material"), 4);
  assert.equal(balance(operations, "main", "unit"), 6);
  assert.throws(() => completeWork(operations, "work"), /already completed/);
  transferStock(operations, "main", "dispatch", { item: "unit", quantity: 3 });
  assert.throws(() => dispatchOrder(operations, "sale", "SO-1", "dispatch", [{ item: "unit", quantity: 4 }]), /Insufficient stock/);
  assert.equal(balance(operations, "dispatch", "unit"), 3);
  dispatchOrder(operations, "sale", "SO-1", "dispatch", [{ item: "unit", quantity: 2 }]);
  assert.equal(balance(operations, "dispatch", "unit"), 1);
  assert.throws(() => dispatchOrder(operations, "sale", "SO-1", "dispatch", [{ item: "unit", quantity: 1 }]), /already dispatched/);
  assert.equal(operations.movements.length, 7);
  assert.equal(erp.records[first].movements.length, 0);
});

test("mock TRY cash in and out preserve precision and cannot spend more than the mock balance", () => {
  const operations = newErp().records.default;
  assert.throws(() => recordMockConversion(operations, mockQuote("USDC", "1", "40.00")), /simulated USDC balance/);
  const deposit = mockQuote("TRY", "125.00", "40.00");
  assert.equal(deposit.output, "3125000");
  recordMockConversion(operations, deposit);
  const withdrawal = mockQuote("USDC", "1.125", "40.00");
  assert.equal(withdrawal.output, "4500");
  recordMockConversion(operations, withdrawal);
  assert.equal(mockBalance(operations.quotes), 2_000_000n);
});

test("company and catalog links are committed without revealing private ERP fields in the invoice instruction", async () => {
  const order = newOrder({
    reference: "PRIVATE-ERP", customer: "Private CRM name", description: "Private notes",
    buyer: buyer.toBase58(), resolver: resolver.toBase58(), deliveryDays: 7, reviewDays: 3,
    companyId: "private-company", customerId: "private-contact",
    lines: [{ description: "Component", quantity: 2, unitBaseUnits: "250001", itemId: "private-sku" },
      { description: "Service", quantity: 1, unitBaseUnits: "499998" }],
  });
  assert.equal(orderAmount(order.lines), 1_000_000n);
  const { address, tx, record } = await prepareInvoice(program, merchant, {
    buyer, resolver, amount: orderAmount(order.lines), deliveryWindow: 7 * DAY, reviewWindow: 3 * DAY,
  }, orderDetails(order), order);
  assert.equal(record.orderId, order.id);
  assert.notDeepEqual(await hashDetails(address, record), await hashDetails(address, { ...record, customerId: "another-contact" }));
  assert.notDeepEqual(await hashDetails(address, record), await hashDetails(address, { ...record, lines: [{ ...order.lines[0], itemId: "another-item" }, order.lines[1]] }));
  for (const field of [order.reference, order.customer, order.description, order.companyId, order.customerId, order.lines[0].itemId]) {
    assert.equal(tx.instructions[0].data.includes(Buffer.from(field!)), false);
  }
  assert.equal(await matchesOrder(order, { address, buyer, resolver, merchant, mint: MINT,
    amount: 1_000_000n, commitment: (await hashDetails(address, record)).toString("hex"),
    deliveryWindow: 7 * DAY, reviewWindow: 3 * DAY, created: 0, deadline: 0, status: "Awaiting funding" }), true);
});

test("keeper selects due funded, delivered and disputed invoices but skips open, terminal and future accounts", async () => {
  const statuses = [0, 1, 2, 3, 4, 5, 2];
  const accounts = statuses.map((status, index) => {
    const id = Buffer.alloc(32, index + 1);
    const data = Buffer.alloc(254);
    tag("account:Invoice").copy(data);
    merchant.toBuffer().copy(data, 8);
    buyer.toBuffer().copy(data, 40);
    resolver.toBuffer().copy(data, 72);
    MINT.toBuffer().copy(data, 104);
    id.copy(data, 136);
    data.writeBigInt64LE(BigInt(index === 6 ? deadline + 1 : deadline), 216);
    data.writeBigInt64LE(BigInt(index === 6 ? deadline + 1 : deadline), 224);
    data.writeBigInt64LE(BigInt(index === 6 ? deadline + 1 : deadline), 232);
    data[252] = status;
    return { pubkey: invoiceAddress(program, merchant, id), account: { owner: program, data } };
  });
  const connection = { getProgramAccounts: async (_: PublicKey, config: {filters: [{}, {}, {memcmp: {bytes: string}}]}) =>
    accounts.filter(({ account }) => account.data[252] === bs58.decode(config.filters[2].memcmp.bytes)[0]),
  } as unknown as Connection;
  assert.deepEqual(await loadDueInvoices(connection, program, deadline - 1), []);
  assert.deepEqual((await loadDueInvoices(connection, program, deadline)).map(({status}) => status), ["Funded", "Delivered", "Disputed"]);
});
