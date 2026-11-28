# Selterp · Dev3pack submission draft

## Step 1 · Project

**Selterp**  
USDC escrow for business invoices on Solana.

For category, choose **Payments** or the closest available option if you decide to use the optional category. For hub, use the one shown in your Dev3pack registration. The contract address field needs an actual deployed Solana program. The local program ID alone does not establish deployment.

## Short description

Selterp turns sales orders into USDC invoices with delivery-based escrow on Solana. Buyers can fund an invoice before delivery, and sellers can track payments and refunds back to the original order.

## Project description

Buyers want to see delivery before paying, while sellers want assurance that the money is available before they start work. Selterp connects a sales order to a USDC invoice and uses a Solana program to control when funds move. The buyer funds the invoice, the merchant records delivery, and the buyer can approve release or raise a dispute. An independent resolver and deadline rules cover disagreements and missed delivery. The application links confirmed payments and refunds back to the original order through a transaction journal.

The stack is Next.js, TypeScript, Anchor/Rust, the SPL Token Program, and Phantom or Solflare. The program uses a separate program-derived vault for each invoice. Addresses, amounts, deadlines and an invoice hash are stored on-chain. Commercial details stay in the merchant’s browser and can be backed up locally. The code targets Solana Devnet and includes an interactive simulation for evaluating the workflow without a wallet.

## Prior work disclosure

Selterp adapts the workflow from our earlier [Centerp project](https://github.com/ugurrcoskun/Centerp) on Stellar. The Solana submission uses a Rust/Anchor escrow program, SPL USDC, Solana wallet signing, Solana RPC and Explorer links. Company and inventory tooling remains browser-local. Supplier payments, payroll transfers, shared company accounts and a production FX integration are outside the verified scope of this submission.

## Steps 2 and 3 · Images, links and video

| Field | Value or status |
| --- | --- |
| Code repository | [zeynepozatass/selterp](https://github.com/zeynepozatass/selterp). Source still needs to be pushed and the URL opened while signed out. |
| Live application | Pending hosting. Upload the static export (`out/`) or import the populated repository into a static Next.js host. |
| Demo video | Pending recording and upload. Use the script below and verify that judges can open the resulting link. |
| Cover image | `docs/selterp-cover.png` (1600 × 900). |
| Square project logo | `docs/selterp-logo.png` (512 × 512). |
| Network | Target is Solana Devnet. Only add a deployment or transaction URL after checking it in Explorer. |
| Tracks | Select the track that matches the team’s registration. The project fits the organizer’s overall Solana app track. |

## Steps 4 and 5 · Team and review

Confirm the team members from your Dev3pack account. Verify the repository, public app and video in a signed-out window. Check that the video is under three minutes and shows the product being used. Then submit from the [project dashboard](https://app.dev3pack.xyz/hackathon/member/dashboard/project). The [official Dev3pack FAQ](https://hack.dev3pack.xyz/faq) lists the five steps and accepts Solana Devnet or Mainnet program addresses.

## Publish from this checkout

Run this from the `Csenterp` folder in your own PowerShell if the code has not been pushed. The command uses the repository you created. A nonempty remote may reject it, in which case preserve the existing remote commits and inspect them before retrying.

```powershell
git status --short
git add -- .gitignore docs/hackathon-submission.md docs/selterp-cover.png docs/selterp-logo.png
git commit -m "Prepare Dev3pack submission assets"
git push https://github.com/zeynepozatass/selterp.git main:main
```

The source ZIP is a fallback if Git authentication takes too long. Extract it first. The static ZIP contains a prebuilt web export for static hosting at a domain root. Its `/demo/` page runs as a simulation. If the host builds from the GitHub repository, use `npm ci`, then `npm run build`, with `out` as the publish directory. A real Devnet release needs a new build with the deployed program ID in its public environment variables.

## Screen recording script · about 100 seconds

1. **0:00–0:15** · Show the landing page. “When a business takes an order, the buyer wants delivery before paying and the seller wants assurance that payment is available. Selterp connects the order to a protected USDC payment.”
2. **0:15–0:35** · Show the two order lines and the invoice total. “The order carries the buyer, line items and terms into one invoice. The Solana program stores the settlement terms and a commitment to the invoice.”
3. **0:35–0:55** · Fund escrow as the buyer. “The buyer locks the invoice amount. The order stays linked and the payment remains protected during delivery.”
4. **0:55–1:15** · Mark delivered as the merchant and release as the buyer. “Once delivery is reported, the buyer can approve the payment or raise a dispute.”
5. **1:15–1:40** · Show the state history and settlement journal. “Once the transaction confirms, the payment can be checked in Solana Explorer and linked back to the original order.” Only show Explorer for a confirmed Devnet transaction. For `/demo/`, open with “This is the interactive simulation” and say “The journal illustrates how the payment links back to the order.”

## Test with your own Phantom wallet

1. Use a desktop browser with Phantom. The app’s **Workspace** prompts for a wallet. You can try local ERP operations after the Devnet endpoint check. The `/demo/` route runs without Phantom and uses simulated balances.
2. For real Devnet escrow, deploy and configure `NEXT_PUBLIC_SELTERP_PROGRAM_ID`, restart the app, and use three distinct wallet addresses for merchant, buyer and resolver. Use the Phantom address that already holds Devnet USDC as the buyer. Merchant and buyer also need Devnet SOL for signing fees and account creation. The resolver needs SOL if signing a resolution.
3. Use separate browser profiles for merchant and buyer, or switch accounts via Workspace settings. As merchant, create an invoice for **1 USDC** and copy the invoice link. Open it as the buyer and fund escrow. Switch to the merchant to mark delivery, then approve release as the buyer. Review each Phantom prompt yourself.
4. The invoice should reach **Released**. Save the actual Explorer links for both funding and release. To test dispute, create a second small invoice, fund it and mark delivery, then dispute it as the buyer and refund it as the resolver.

### Current verification

- Frontend production build, TypeScript and 12 automated client tests passed. The tests exercise the invoice encoding, amount precision, role rules and local data, including recovery.
- The Anchor SBF build completed and the generated IDL matched the program. The previous local end-to-end attempt stopped in the validator’s standard token account program. Devnet deployment and real wallet payments remain unverified.
