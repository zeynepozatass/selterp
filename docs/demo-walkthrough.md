# Selterp presentation and recording plan

Use the product in English or translate the narration. Record a real Devnet payment only after deployment and verification; examples and the local simulation must be labeled accordingly.

## Preparation

1. Start the application and confirm the target is Solana Devnet. Configure the deployed program ID as described in the README.
2. Prepare separate merchant and buyer wallets and an independent resolver. Fund merchant and buyer with Devnet SOL. Fund the buyer with enough Devnet USDC for the chosen invoice. The resolver needs Devnet SOL if demonstrating a dispute.
3. On the merchant browser, prepare a customer, product and multi-line sales order. Remember ERP details are stored in that browser, so they will not automatically appear in the buyer's browser.
4. Verify a test payment before recording. Save the actual invoice URL, program address and Explorer links. Do not include secret keys or recovery phrases in the recording.

## Suggested 2-minute narration

| Time | Show | Narration |
| --- | --- | --- |
| 0:00–0:15 | Landing page | “Selterp connects business operations to protected USDC payments on Solana Devnet.” |
| 0:15–0:35 | Business overview, contacts, inventory | “Customers, orders and stock are recorded off-chain. For this prototype they stay in the merchant's browser.” |
| 0:35–0:50 | Sales order and line totals | “We create a multi-line order and carry its terms into an invoice without retyping them.” |
| 0:50–1:05 | Create invoice and Explorer | “The merchant signs an invoice containing settlement terms and a hash, while private business details stay off-chain.” |
| 1:05–1:20 | Buyer wallet funds escrow | “The buyer signs a Devnet USDC transfer into the invoice's escrow vault.” |
| 1:20–1:35 | Merchant delivery and buyer approval | “The merchant reports delivery; the buyer approves and funds are released.” |
| 1:35–1:50 | Invoice timeline, Explorer, order journal | “The confirmed transaction can be verified independently and linked back to the order.” |
| 1:50–2:00 | Dispute/timeout explanation | “Dispute and deadline actions require an on-chain transaction. TRY conversion is a local simulation.” |

If deployment is not ready, show the `/demo/` interactive simulation and say explicitly that it is simulated. Do not describe example cards, mock conversions or manual payroll markers as verified on-chain transactions.
