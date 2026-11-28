# Selterp

Selterp brings the order, protected payment and reconciliation workflow of [Centerp on Stellar](https://github.com/ugurrcoskun/Centerp) to Solana Devnet. A merchant turns a sales order into a USDC invoice. The buyer funds escrow, and the verified release or refund returns to the order’s settlement journal.

See the [Centerp comparison and outstanding gaps](docs/centerp-comparison.md) and the [presentation walkthrough](docs/demo-walkthrough.md) for the current prototype boundaries and recording plan.

## Run the app

Use Node.js 22.12 or later. Install Phantom or Solflare for the browser workflow. The frontend runs locally and reads and writes invoices using a program deployed to Solana Devnet.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

In PowerShell, copy the environment file with `Copy-Item .env.example .env.local`. If a transitive wallet package fails with `yarn setup || true` on Windows, use `npm ci --ignore-scripts`.

Open [http://localhost:3000](http://localhost:3000) for the landing page. Open the workspace and connect Phantom or Solflare to unlock the dashboard after the app verifies the Solana Devnet endpoint. The [interactive demo](http://localhost:3000/demo/) simulates the order-to-settlement workflow using browser sample data. To compile the frontend, run `npm run build`.

In `.env.local`, set `NEXT_PUBLIC_SELTERP_PROGRAM_ID` to your deployed program address. Existing setups can continue using `NEXT_PUBLIC_CENTERP_PROGRAM_ID`. The default RPC is `https://api.devnet.solana.com`. Set `NEXT_PUBLIC_SOLANA_RPC_URL` to use another browser-accessible Devnet RPC and restart Next.js. Public frontend environment variables are embedded in the build. Use a browser-safe endpoint and store deployment keys separately.

## Build and deploy to devnet

Use Anchor CLI 0.31.1, Agave 2.1.x and Rust. On Windows, run the on-chain commands in WSL. Choose a dedicated Devnet deployment keypair. Solana’s deployer becomes the program upgrade authority, so retain the keypair securely. Get test SOL from the [Solana faucet](https://faucet.solana.com/) and check the balance before deploying. Use the compiled program size to estimate rent and allow extra SOL for fees.

For a local Devnet-only deployment signer, `node scripts/prepare-deployer.mjs` creates `target/deploy/selterp-deployer-keypair.json` if absent and prints its public address. Fund that public address with Devnet SOL; never share or commit the keypair file. Back up both this signer and `target/deploy/centerp_escrow-keypair.json` securely before rebuilding on another machine. In WSL set `ANCHOR_WALLET` to the absolute WSL path of the selected deployment signer before invoking the script below.

```sh
export ANCHOR_WALLET="$HOME/.config/solana/centerp-devnet.json"
# Create the keypair once if it does not already exist.
mkdir -p "$(dirname "$ANCHOR_WALLET")"
test -f "$ANCHOR_WALLET" || solana-keygen new --no-bip39-passphrase --outfile "$ANCHOR_WALLET"
solana --url devnet --keypair "$ANCHOR_WALLET" address
solana --url devnet --keypair "$ANCHOR_WALLET" balance
# Fund the address before running the deploy script.
bash scripts/deploy-devnet.sh
node scripts/verify-idl.mjs target/idl/centerp_escrow.json
```

The script checks the RPC genesis hash, uses the program keypair under `target/deploy`, synchronizes the public address with the Anchor source, deploys the program, and prints the frontend environment setting. Back up the program keypair before rebuilding on another machine. Set `CENTERP_DEPLOY_RPC_URL` when your Devnet provider supplies a separate endpoint for deployment. Set the printed program ID in `.env.local` and restart Next.js. `npm run build` exports the configured frontend to `out/`.

The mint is [Circle’s official devnet USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses), `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. The buyer needs USDC in its associated token account. Use the [Circle testnet faucet](https://faucet.circle.com/) and fund the participating wallets with devnet SOL for fees, invoice rent and any associated token accounts created during settlement.

## Create an invoice

1. Open **Sales orders → New order**. Enter the customer, distinct buyer and resolver wallets, delivery and review windows, and the order lines.
2. Save the order. Selterp calculates the total in exact USDC base units and keeps the commercial details in this browser under the merchant wallet.
3. Choose **Issue invoice** on the saved order to request a wallet signature. **Review invoice** shows the prefilled invoice and line totals before signing. The order supplies the invoice terms and a stable invoice address. Share the confirmed invoice link with the buyer.
4. After a release or refund, keep **Sales orders** open or choose **Refresh status**. Selterp checks that the invoice matches the original order commitment and records the confirmed transaction and token credit in the **Settlement journal**.

### Standalone invoices

1. Connect your merchant wallet and select **New invoice** in the dashboard.
2. Enter the buyer wallet, description and delivery deadline in whole days after funding. Enter a USDC amount or add line items to compute it. Enter the separate dispute resolver wallet. The buyer has three days to review delivery.
3. Select **Create invoice** and sign in your wallet. The merchant pays the devnet SOL transaction fee and invoice account rent.
4. After confirmation, Selterp opens the invoice with a link to the creation transaction in Solana Explorer. Use **Copy invoice link** to share it with the buyer.

If confirmation is interrupted, return to **New invoice** in the same browser and select **Check confirmation**. The signed transaction is tracked by its signature so you can check it without issuing another invoice.

## Fund and release an invoice

Open the same invoice link in two browser profiles, one connected as the buyer and one as the merchant. The buyer selects **Fund Escrow** and signs to move the exact invoice amount into the USDC vault. Once the status is **Funded**, the merchant selects **Mark as Delivered**. The buyer then selects **Approve & Release** to pay the merchant and set the status to **Released**.

Both invoice detail pages update when Solana confirms a change. Each completed payment step links to its transaction in Solana Explorer as the RPC indexes the signature. If confirmation is interrupted after submission, **Check confirmation** looks up the existing signature.

## Browse the invoice dashboard

The dashboard lists invoices where the connected wallet is the merchant or buyer, plus disputes currently assigned to that wallet as resolver. Each row shows your role and links to the invoice. Use **Open**, **Funded**, **Delivered**, **Released**, **Disputed**, or **Refunded** to filter the list. The **Overview** shows the wallet’s next available payment actions and updates every 30 seconds while the tab is visible. Settlement totals cover invoices in which the wallet is a merchant or buyer.

The detail page highlights the current state, shows the actions permitted for the connected wallet and lists confirmed lifecycle transactions in order. Expand older history when prompted. The transaction timeline depends on the configured RPC’s available history.

## Phase 1 program

The Anchor crate is `centerp_escrow`. The full Rust source is in `programs/centerp_escrow/src/lib.rs` and the generated interface is in `idl/centerp_escrow.json`. To regenerate it, run `anchor idl build -o idl/centerp_escrow.json -- --locked` from the workspace root with Anchor 0.31.1 and its default nightly Rust toolchain. Each successful transition emits `InvoiceStatusChanged` for indexing.

The invoice saves the mint and each deadline. The invoice PDA uses the seeds `["invoice", merchant, id]`, and the vault uses `["vault", invoice]`. Both addresses are derived under the escrow program ID. The SPL Token Program owns the vault account and the invoice PDA is its token authority.

## Invoice lifecycle

| State | Action and eligibility | Result |
| --- | --- | --- |
| Open | The named buyer deposits the full amount | Funded. The delivery window starts. |
| Funded | The merchant marks delivered before the deadline | Delivered. The buyer review window starts. |
| Funded | Anyone settles at or after the deadline | Refunded to the buyer. |
| Delivered | The buyer approves before the review deadline | Released to the merchant. |
| Delivered | The buyer disputes before the review deadline | Disputed. The seven-day resolution window starts. |
| Delivered | Anyone settles at or after the review deadline | Released to the merchant. |
| Disputed | The named resolver settles before the deadline | Released or refunded, as selected by the resolver. |
| Disputed | Anyone settles at or after the deadline | Refunded to the buyer. |

Released and Refunded are terminal. Deadlines use Solana’s clock. A wallet must submit a transaction to settle a timeout. The resolver is fixed at creation and should be agreed on by both parties. Settlement transfers the vault balance to the eligible payee, closes the vault and returns its rent to the buyer. Invoice accounts are retained for reconciliation.

## Privacy and reconciliation

The program stores wallet roles, USDC amount, timing, state, a random invoice identifier and a salted SHA-256 commitment. The optional order reference, description and commitment salt live in the merchant’s browser. Browser storage is device-local. Export the record for backup or ERP reconciliation and share it only with intended recipients.

Invoice details list successful Selterp transactions returned by the RPC, with Devnet Explorer links. The sales-order journal reconstructs linked settlements from verified on-chain state and transaction history. The ERP record export includes invoice address, status, amount, commitment and transaction signatures, plus private details when available.

## Business workspace

Open **Business** from the dashboard. Create or switch company profiles in **Workspace**. Contacts, purchases, warehouses, items, work orders, payroll and conversion records are isolated by company and wallet in the current browser profile. A new sales order can select a saved customer and a mix of catalog and service lines. Existing browser-local sales records appear in the original workspace.

- **Contacts and purchasing**. Register customer and supplier wallets. Purchase orders can contain multiple items and prices. Receive a purchase once to add its quantities to the selected warehouse.
- **Inventory and production**. Register warehouses and SKUs, record adjustments, transfer between warehouses, dispatch catalog lines from a saved sales order, and complete a work order to consume materials and add finished goods. Stock changes use these explicit operations and retain movement history.
- **Payroll**. Register employees and record one salary liability per employee and month. Recording an external payment updates the liability in the workspace.
- **Conversion**. Simulate TRY cash-in and cash-out at a supplied rate. Cash-in increases the simulated USDC balance and cash-out reduces it. The mock balance is independent of on-chain Devnet USDC.
- **Overview and accounting**. View open purchases, work orders, dispatches, unpaid salary liabilities and recent stock movements. The Accounting journal stores verified settlement signatures, recipient, amount and linked invoice or order for the merchant. It refreshes when the workspace opens or becomes visible, then every minute while visible. Browser storage keeps journal rows between visits.

The browser profile is the data boundary for these ERP records. Use a trusted device. A wallet connection selects a local workspace namespace. It does not encrypt the browser’s storage or sync records to other team members or devices. The blockchain still records public settlement terms and a salted hash. Company, employee, catalog, contact, order and invoice descriptions remain off-chain. New linked invoices hash the company, customer and line identifiers together with the private order data. Existing invoice commitments remain verifiable.

In **Business → Workspace**, download an unencrypted JSON backup of the connected wallet's private ERP, orders and invoice details. Keep that file secure. Restore it with the same wallet to add missing records; existing records are not overwritten. Transaction journals are reconstructed from chain history rather than trusted from the backup. Pending transaction state is not backed up, so check any submitted transaction before retrying it. Backup does not contain wallet private keys or alter the blockchain.

## Automatic timeout settlement

The escrow program accepts permissionless timeout transactions. A watcher checks due invoices at the finalized Devnet block time and uses a dedicated funded signer for fees and any new recipient token account. Start with a read-only scan, then run the watcher on a host that stays online. The program is authoritative if a wallet submits a concurrent action.

```sh
npm run settle:timeouts -- --program YOUR_DEPLOYED_PROGRAM_ID
npm run settle:timeouts -- --program YOUR_DEPLOYED_PROGRAM_ID --keeper path/to/devnet-keeper-keypair.json --execute --watch
```

New invoices allow three days of buyer review. A missed delivery refunds the buyer. Expired review releases to the merchant when undisputed. An unresolved dispute refunds the buyer after seven days. The watcher logs confirmed transactions with Devnet Explorer links. Manual timeout actions remain available in invoice details.

## Verify

```sh
npm test
npm run typecheck
npm run build
cargo test --locked -p centerp_escrow
anchor build
node scripts/verify-idl.mjs target/idl/centerp_escrow.json
npm run test:program
```

The program integration test requires `solana-test-validator` on PATH. It loads the compiled SBF program and a test mint fixture at the same mint address in an isolated local validator, then checks wallet authorization, funding, release, dispute refund and vault closure.

For a live Devnet smoke test, use two dedicated test keypairs. Fund both with Devnet SOL and the buyer with at least 1 Devnet USDC. The command creates and settles a new test invoice, prints all four Explorer links, and checks the merchant’s exact USDC credit and vault closure. You can run it from either PowerShell or Bash.

```sh
npm run test:devnet -- --program YOUR_DEPLOYED_PROGRAM_ID --merchant path/to/merchant-keypair.json --buyer path/to/buyer-keypair.json --amount 1
```

To override the test’s RPC, set `NEXT_PUBLIC_SOLANA_RPC_URL` in the shell. If the test stops after printing a signature, inspect it and use the invoice detail page to resume the existing invoice before starting a new test.

## Hackathon demo

1. Open two browser profiles connected to Devnet as the merchant and buyer. Keep a third distinct resolver address ready for the invoice.
2. In the merchant profile, choose **New invoice**, enter **1 USDC** and the buyer and resolver addresses, create the invoice, and copy its shared link.
3. In the buyer profile, open the link and choose **Fund Escrow**. Show the **Funded** update in the merchant profile and the funding signature in Explorer.
4. As the merchant, choose **Mark as Delivered**. As the buyer, choose **Approve & Release**. Show **Released**, verify the merchant received 1 USDC, and open the release signature in Explorer.
5. Export the ERP record from the merchant profile. To demonstrate the alternate path, create another invoice, open a dispute as the buyer, and resolve it with the designated resolver wallet.

## Troubleshooting

- **Workspace won’t open.** Connect Phantom or Solflare, select Devnet in your wallet, and use **Retry Devnet** after checking the RPC URL.
- **The invoice list is unavailable.** Verify that the program address is executable on Devnet and restart Next.js after editing `.env.local`. A temporarily busy RPC can recover through **Retry**.
- **Funding fails.** Check the buyer’s Devnet USDC balance and Devnet SOL for transaction fees and account rent.
- **Confirmation is interrupted.** Use the existing signature in Explorer or select **Check confirmation** before submitting another transaction.
