import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { getAccount, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, MintLayout, mintTo, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { matchesOrder, newOrder, orderAmount, orderDetails, orderInvoiceAddress, reconcileInvoice, saveOrder, type Order } from "../lib/orders";
import { readJournal, syncJournal } from "../lib/journal";
import {
  activityForStatus, availableActions, buildAction, DAY, hashDetails, loadActivity, loadInvoice, loadInvoices, MINT,
  prepareInvoice, settlementReceipt, vaultAddress, watchInvoice, type Action, type Status,
} from "../lib/escrow";

async function availablePort() {
  const server = createServer();
  await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}

test("validator enforces escrow ownership and settles release and dispute refund", { timeout: 120_000 }, async () => {
  const binary = resolve("target/deploy/centerp_escrow.so");
  const idl = JSON.parse(await readFile("target/idl/centerp_escrow.json", "utf8"));
  const program = new PublicKey(idl.address);
  const [merchant, buyer, resolver, stranger] = Array.from({ length: 4 }, () => Keypair.generate());
  const directory = await mkdtemp(join(tmpdir(), "centerp-validator-"));
  const mintPath = join(directory, "mint.json");
  const mintData = Buffer.alloc(MintLayout.span);
  MintLayout.encode({
    mintAuthorityOption: 1, mintAuthority: merchant.publicKey, supply: 0n, decimals: 6,
    isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default,
  }, mintData);
  await writeFile(mintPath, JSON.stringify({ pubkey: MINT.toBase58(), account: {
    lamports: 1_461_600, data: [mintData.toString("base64"), "base64"],
    owner: TOKEN_PROGRAM_ID.toBase58(), executable: false, rentEpoch: 0,
  } }));
  const port = await availablePort();
  const validator = spawn("solana-test-validator", [
    "--ledger", join(directory, "ledger"), "--rpc-port", String(port), "--bind-address", "127.0.0.1", "--log",
    "--bpf-program", program.toBase58(), binary, "--account", MINT.toBase58(), mintPath,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  let launchError: Error | undefined;
  const stopped = new Promise<void>((done) => validator.once("close", () => done()));
  validator.on("error", (cause) => { launchError = cause; });
  for (const stream of [validator.stdout, validator.stderr]) stream.on("data", (chunk) => {
    log = (log + chunk.toString()).slice(-4000);
  });

  const connection = new Connection(`http://127.0.0.1:${port}`, "confirmed");
  const observers: ReturnType<typeof watchInvoice>[] = [];
  const send = (tx: Transaction, signer: Keypair) => sendAndConfirmTransaction(connection, tx, [signer], {
    commitment: "confirmed", preflightCommitment: "confirmed",
  });

  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (launchError) throw launchError;
      if (validator.exitCode !== null || validator.signalCode !== null) {
        throw new Error(`Validator exited (${validator.exitCode ?? validator.signalCode}).\n${log}`);
      }
      const ready = await connection.getAccountInfo(program).catch(() => null);
      if (ready?.executable) break;
      if (attempt === 59) throw new Error(`Validator did not start.\n${log}`);
      await delay(500);
    }
    for (const signer of [merchant, buyer, resolver, stranger]) {
      const signature = await connection.requestAirdrop(signer.publicKey, LAMPORTS_PER_SOL);
      const latest = await connection.getLatestBlockhash();
      const confirmation = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
      assert.equal(confirmation.value.err, null);
    }
    const buyerAta = await getOrCreateAssociatedTokenAccount(connection, buyer, MINT, buyer.publicKey);
    await mintTo(connection, merchant, MINT, buyerAta.address, merchant, 5_000_000n);

    async function create(order?: Order) {
      const invoice = await prepareInvoice(program, merchant.publicKey, {
        buyer: buyer.publicKey, resolver: resolver.publicKey, amount: 1_000_000n,
        deliveryWindow: DAY, reviewWindow: DAY,
      }, order ? orderDetails(order) : { reference: "PRIVATE-ORDER", customer: "", description: "Private delivery description" }, order);
      const signature = await send(invoice.tx, merchant);
      const created = await read(invoice.address);
      assert.equal(created.status, "Awaiting funding");
      assert.equal(created.amount, 1_000_000n);
      assert.equal(created.deadline, 0); // The delivery timer starts at funding.
      assert.equal(created.commitment, (await hashDetails(invoice.address, invoice.record)).toString("hex"));
      assert.ok((await loadActivity(connection, program, invoice.address))
        .some((item) => item.label === "Invoice created" && item.signature === signature));
      return invoice.address;
    }

    async function read(address: PublicKey) {
      const invoice = await loadInvoice(connection, program, address);
      assert.ok(invoice);
      return invoice;
    }

    async function act(address: PublicKey, action: Action, signer: Keypair) {
      return send(buildAction(program, await read(address), signer.publicKey, action), signer);
    }

    const order = newOrder({
      buyer: buyer.publicKey.toBase58(), resolver: resolver.publicKey.toBase58(), deliveryDays: 1, reviewDays: 1,
      reference: "SO-1042", customer: "Private customer", description: "Private work order",
      lines: [{ description: "Private line one", quantity: 2, unitBaseUnits: "250001" },
        { description: "Private line two", quantity: 1, unitBaseUnits: "499998" }],
    });
    assert.equal(orderAmount(order.lines), 1_000_000n);
    const first = await create(order);
    assert.ok(orderInvoiceAddress(program, merchant.publicKey, order).equals(first));
    assert.equal(await matchesOrder(order, await read(first)), true);
    assert.equal(await matchesOrder({ ...order, customer: "Changed" }, await read(first)), false);
    const duplicate = await prepareInvoice(program, merchant.publicKey, {
      buyer: buyer.publicKey, resolver: resolver.publicKey, amount: orderAmount(order.lines), deliveryWindow: DAY, reviewWindow: DAY,
    }, orderDetails(order), order);
    assert.ok(duplicate.address.equals(first));
    const duplicateTx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ...duplicate.tx.instructions);
    await assert.rejects(send(duplicateTx, merchant), /already in use|already initialized/i, "The same order cannot create a second invoice.");
    const otherConnection = new Connection(connection.rpcEndpoint, "confirmed");
    const buyerStates: Status[] = [];
    const merchantStates: Status[] = [];
    observers.push(
      watchInvoice(connection, program, first, (invoice) => { if (invoice) buyerStates.push(invoice.status); }),
      watchInvoice(otherConnection, program, first, (invoice) => { if (invoice) merchantStates.push(invoice.status); }),
    );
    await Promise.all(observers.map((watch) => watch.refresh()));
    async function expectLiveStatus(status: Status) {
      for (let attempt = 0; attempt < 40; attempt++) {
        if (buyerStates.at(-1) === status && merchantStates.at(-1) === status) return;
        await delay(125);
      }
      assert.fail(`Expected live status ${status}. Buyer saw ${buyerStates}. Merchant saw ${merchantStates}.`);
    }
    const actionsFor = async (actor: PublicKey) =>
      availableActions(await read(first), actor, Date.now() / 1000).map(({ action }) => action);
    assert.deepEqual(await actionsFor(buyer.publicKey), ["fund"]);
    assert.deepEqual(await actionsFor(merchant.publicKey), []);
    await assert.rejects(act(first, "fund", stranger), /Unauthorized|signing wallet/i);
    const fundingSignature = await act(first, "fund", buyer);
    await expectLiveStatus("Funded");
    assert.deepEqual(await actionsFor(buyer.publicKey), []);
    assert.deepEqual(await actionsFor(merchant.publicKey), ["deliver"]);
    const vault = vaultAddress(program, first);
    assert.equal((await getAccount(connection, vault)).amount, 1_000_000n);
    assert.equal((await getAccount(connection, buyerAta.address)).amount, 4_000_000n);

    await assert.rejects(act(first, "deliver", buyer), /Unauthorized|signing wallet/i);
    await assert.rejects(act(first, "timeout", stranger), /WindowStillOpen|still open/i);
    const deliverySignature = await act(first, "deliver", merchant);
    await expectLiveStatus("Delivered");
    assert.ok((await actionsFor(buyer.publicKey)).includes("approve"));
    assert.deepEqual(await actionsFor(merchant.publicKey), []);
    await assert.rejects(act(first, "timeout", stranger), /WindowStillOpen|still open/i);
    await assert.rejects(act(first, "approve", merchant), /Unauthorized|signing wallet/i);
    const release = buildAction(program, await read(first), buyer.publicKey, "approve");
    const invalidRelease = buildAction(program, await read(first), buyer.publicKey, "approve");
    invalidRelease.instructions[1].keys[3].pubkey = buyerAta.address;
    await assert.rejects(send(invalidRelease, buyer), /IncorrectRecipient|wrong recipient/i);
    const signature = await send(release, buyer);
    await expectLiveStatus("Released");
    const expected = ["Awaiting funding", "Funded", "Delivered", "Released"];
    assert.deepEqual(buyerStates, expected);
    assert.deepEqual(merchantStates, expected);
    const history = await loadActivity(connection, program, first);
    assert.deepEqual(history.map(({ status }) => status), ["Released", "Delivered", "Funded", "Awaiting funding"]);
    assert.equal(activityForStatus("Funded", history)?.signature, fundingSignature);
    assert.equal(activityForStatus("Delivered", history)?.signature, deliverySignature);
    assert.deepEqual(settlementReceipt(await read(first), history), { status: "Released", signature });
    const releasedProof = await reconcileInvoice(connection, program, await read(first));
    assert.equal(releasedProof?.signature, signature);
    assert.equal(releasedProof?.received, 1_000_000n);
    assert.equal(releasedProof?.recipient, merchant.publicKey.toBase58());
    assert.deepEqual(await actionsFor(buyer.publicKey), []);
    const confirmed = await connection.getTransaction(signature, { commitment: "confirmed" });
    const event = idl.events.find((entry: { name: string }) => entry.name === "InvoiceStatusChanged");
    assert.ok(event);
    const eventPrefix = Buffer.from(event.discriminator);
    assert.ok(confirmed?.meta?.logMessages?.some((line) => line.startsWith("Program data: ")
      && Buffer.from(line.slice("Program data: ".length), "base64").subarray(0, 8).equals(eventPrefix)));
    assert.equal((await read(first)).status, "Released");
    assert.equal(await connection.getAccountInfo(vault), null);
    const merchantAta = getAssociatedTokenAddressSync(MINT, merchant.publicKey);
    assert.equal((await getAccount(connection, merchantAta)).amount, 1_000_000n);
    await assert.rejects(act(first, "approve", buyer));

    const second = await create();
    const reversedParties = await prepareInvoice(program, buyer.publicKey, {
      buyer: merchant.publicKey, resolver: resolver.publicKey, amount: 5_000_000n,
      deliveryWindow: DAY, reviewWindow: DAY,
    }, { reference: "", customer: "", description: "" });
    await send(reversedParties.tx, buyer);
    const expectedInvoices = [first, second, reversedParties.address].map((address) => address.toBase58()).sort();
    for (const party of [merchant, buyer]) {
      const invoices = await loadInvoices(connection, program, party.publicKey);
      assert.deepEqual(invoices.map(({ address }) => address.toBase58()).sort(), expectedInvoices);
    }
    for (const party of [resolver, stranger]) {
      assert.deepEqual(await loadInvoices(connection, program, party.publicKey), []);
    }
    await act(second, "fund", buyer);
    await act(second, "deliver", merchant);
    await act(second, "dispute", buyer);
    assert.equal((await read(second)).status, "Disputed");
    await assert.rejects(act(second, "approve", buyer), /InvalidStatus|wrong state/i);
    await assert.rejects(act(second, "resolveRefund", merchant), /Unauthorized|signing wallet/i);
    await act(second, "resolveRefund", resolver);
    assert.equal((await read(second)).status, "Refunded");
    const refundProof = await reconcileInvoice(connection, program, await read(second));
    assert.equal(refundProof?.received, 1_000_000n);
    assert.equal(refundProof?.recipient, buyer.publicKey.toBase58());
    assert.deepEqual((await loadActivity(connection, program, second)).map(({ status }) => status),
      ["Refunded", "Disputed", "Delivered", "Funded", "Awaiting funding"]);
    assert.equal((await getAccount(connection, buyerAta.address)).amount, 4_000_000n);

    const storage = new Map<string, string>();
    const previous = ["localStorage", "window"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    Object.defineProperties(globalThis, {
      localStorage: { configurable: true, value: {
        get length() { return storage.size; },
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        key: (index: number) => [...storage.keys()][index] ?? null,
      } },
      window: { configurable: true, value: new EventTarget() },
    });
    try {
      saveOrder(merchant.publicKey, order);
      const journalRpc = Object.assign(Object.create(connection), {
        getGenesisHash: async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      }) as Connection;
      await syncJournal(journalRpc, program, merchant.publicKey);
      await syncJournal(journalRpc, program, merchant.publicKey);
      const journal = readJournal(merchant.publicKey);
      assert.equal(journal.length, 2);
      assert.equal(journal.find((row) => row.orderId === order.id)?.signature, signature);
      assert.equal(journal.find((row) => row.invoice === second.toBase58())?.signature, refundProof?.signature);
      assert.equal(journal.find((row) => row.invoice === second.toBase58())?.status, "Refunded");
    } finally {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  } finally {
    observers.forEach((watch) => watch.close());
    if (validator.pid && validator.exitCode === null && validator.signalCode === null) validator.kill();
    await stopped;
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
