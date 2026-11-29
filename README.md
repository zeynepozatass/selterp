# Selterp

**USDC escrow and auditable payments for business orders on Solana.**

[Live site](https://selterp.vercel.app/) · [Demo video](https://selterp.vercel.app/selterp-demo.mp4)

Selterp connects a business order to the payment that settles it. A merchant issues an invoice from a sales order. The buyer funds a USDC vault, and the merchant records delivery. The buyer can then release the payment or open a dispute. Supplier and payroll records support direct SPL USDC transfers. Confirmed releases, refunds and direct payments appear in the same accounting journal with Solana Explorer links.

![Selterp project cover](docs/selterp-cover.png)

## Tech stack

| Layer | Technology |
| --- | --- |
| App | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS |
| Wallet | Solana Wallet Adapter with Phantom and Solflare |
| Escrow | Anchor 0.31.1, Rust, Solana program-derived invoice and vault accounts |
| Payments | SPL Token Program, Circle Devnet USDC, Solana RPC |
| Records | Browser localStorage by wallet and workspace, with private JSON backup |

Invoice addresses, parties, deadlines, amounts and an invoice commitment are public on-chain. Customer details, order notes and business records stay in the browser. Keep the same browser profile and wallet to access existing records.

## Run locally

Use Node.js 22.12 or newer and npm.

```bash
git clone https://github.com/zeynepozatass/selterp.git
cd selterp
npm ci
cp .env.example .env.local
npm run dev
```

In PowerShell, use `Copy-Item .env.example .env.local` to copy the configuration. Open [Selterp on port 3000](http://127.0.0.1:3000/) and connect a Devnet wallet in **Workspace**. Open the [interactive simulation](http://127.0.0.1:3000/demo/) to try the escrow flow without a wallet.

| Environment variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | A browser-accessible Devnet endpoint. Defaults to `https://api.devnet.solana.com`. |
| `NEXT_PUBLIC_SELTERP_PROGRAM_ID` | Executable Devnet escrow program address. Leave empty until deployment. Direct SPL payments can run without it. |

Frontend environment variables are public and embedded at build time. Keep privileged RPC credentials and wallet keypairs in private storage.

## Deploy the escrow program to Devnet

Use Rust, Anchor CLI **0.31.1** and Agave/Solana CLI **2.1.x**. On Windows, run the on-chain commands in WSL from the repository. These steps use a dedicated Devnet deployment wallet.

1. From the project directory, create the local signer with `node scripts/prepare-deployer.mjs`. Fund its printed address with Devnet SOL. The required balance depends on bytecode size, buffer rent and fees. [Solana Devnet faucet](https://faucet.solana.com/)
2. From the project root in Bash or WSL, run:

   ```bash
   export ANCHOR_WALLET="$PWD/.keys/selterp-deployer-keypair.json"
   solana --url devnet --keypair "$ANCHOR_WALLET" balance
   bash scripts/deploy-devnet.sh
   node scripts/verify-idl.mjs target/idl/centerp_escrow.json
   ```

   If Node is installed only in Windows, run the first signer command and final IDL check in PowerShell. The deploy script verifies Devnet, builds the escrow binary, synchronizes the program address with the program signer, then displays the deployed address. Back up the deployer and `target/deploy/centerp_escrow-keypair.json` securely. Publish only source, public addresses and the intended IDL. A fresh checkout can generate a different program address. If that happens, commit the synced public program address and the generated IDL used for the deployment.

3. Confirm the account with `solana --url devnet program show YOUR_PROGRAM_ID`. Copy the verified address to `NEXT_PUBLIC_SELTERP_PROGRAM_ID` in `.env.local` and restart Next.js.
4. For an alternate deployment RPC, set `CENTERP_DEPLOY_RPC_URL` before running the deployment script. If a data upload fails, resume with the same program signer and buffer using `solana program deploy --buffer BUFFER_KEYPAIR` and your original Devnet options. Check buffer rent before adding funds or starting a new upload.

### Program ID and Explorer examples

| Item | Explorer |
| --- | --- |
| Program ID in this checkout | [`EPPf4u6gGHJXN7LwcdNsVkrf7qewrVNtHs6gAwZv5oyk`](https://explorer.solana.com/address/EPPf4u6gGHJXN7LwcdNsVkrf7qewrVNtHs6gAwZv5oyk?cluster=devnet). Deployment pending for this address. |
| Devnet USDC mint | [`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`](https://explorer.solana.com/address/4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU?cluster=devnet) |
| Confirmed payment URL format | `https://explorer.solana.com/tx/TRANSACTION_SIGNATURE?cluster=devnet`. Copy the signature from a confirmed journal entry. |

## Demo walkthrough

- **Invoice escrow.** Create a sales order with separate merchant, buyer and resolver wallet addresses. Issue its invoice and share the URL. As buyer, fund escrow. As merchant, mark delivered. As buyer, approve release. Reopen **Business → Accounting** with the merchant wallet to see the settlement once its journal sync completes. This route requires a deployed escrow program.
- **Direct supplier or salary payment.** Add a supplier in **Business → Contacts** or an employee with a wallet address in **Business → Payroll**. Create a purchase order or salary liability. Choose **Pay Supplier** or **Pay Salary**, sign with the payer, and open **Business → Accounting** after confirmation. The payer needs Devnet SOL for fees and Devnet USDC for the payment. [Circle test token faucet](https://faucet.circle.com/)
- **Wallet-free simulation.** Open `/demo/` and choose **Issue sample invoice → Fund sample escrow → Mark delivered → Approve & release**. The timeline and journal show sample data. For a refund demonstration, restart and choose **Open dispute → Refund buyer** after delivery.

A pending direct payment can be checked from its original row with **Check payment**. Keep that browser record while the signature is pending. Use the [screen-recording checklist](docs/demo-walkthrough.md) and [submission notes](docs/submission-notes.md) for the hackathon.

## Demo Video

[Watch the 65-second Selterp demo](https://selterp.vercel.app/selterp-demo.mp4) · [Download the MP4 from GitHub](https://github.com/zeynepozatass/selterp/raw/refs/heads/main/public/selterp-demo.mp4)

The video uses Selterp’s interactive simulation to show order-to-invoice, escrow funding, delivery, release and an overdue refund.

After uploading to YouTube or Loom, replace `VIDEO_URL` with the public watch URL and move the link or thumbnail below out of the code block:

```markdown
[Watch the Selterp demo](VIDEO_URL)

[![Watch the Selterp demo](docs/selterp-cover.png)](VIDEO_URL)
```

The linked thumbnail works on GitHub. To embed a player on a site that accepts iframes, use YouTube’s `https://www.youtube.com/embed/VIDEO_ID` or Loom’s `https://www.loom.com/embed/VIDEO_ID`. Check the watch link in a signed-out window before submitting.

## Deploy the frontend on Vercel

1. Import [the Selterp GitHub repository](https://github.com/zeynepozatass/selterp) into a Vercel project with **Next.js** preset, the repository root, and Node.js 22.x.
2. The included [`vercel.json`](vercel.json) runs `npm ci` and `npm run build`. Keep the **Output Directory** override off in **Settings → Build and Deployment** so Vercel can detect the Next.js static export. Add `NEXT_PUBLIC_SOLANA_RPC_URL` and, once deployed, `NEXT_PUBLIC_SELTERP_PROGRAM_ID` to the Vercel environment.
3. Deploy or redeploy to bake the variables into the static build. Check the public homepage, `/demo/`, and `/dashboard/` in a signed-out window. Submit the production URL. [Vercel Next.js guide](https://vercel.com/docs/frameworks/full-stack/nextjs)

## Verification

```bash
npm run typecheck
npm test
node scripts/verify-idl.mjs
npm run build
```

For a program integration test, build with Anchor and run `npm run test:program` with `solana-test-validator` available. The Devnet RPC and USDC mint were checked. The escrow deployment and wallet-signed Devnet payments are pending end-to-end verification.
