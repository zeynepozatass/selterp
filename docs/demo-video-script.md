# Selterp demo video script

Target length **80 seconds**. Record in a desktop browser with example business names and Devnet wallets. Use the direct payment version if escrow deployment is pending and you have verified the transfer with your wallet. Perform the actions on screen and show the confirmed Explorer page after the payment.

| Time | Show and do | Say |
| --- | --- | --- |
| 0:00–0:10 | Open the Selterp homepage, then select **Workspace**. | “When a business pays an invoice, it needs to know what the money was for and whether it arrived. Selterp puts the order, payment and receipt in one workspace.” |
| 0:10–0:27 | Start in **Business → Purchasing** with a saved small purchase order. Point to the supplier, line items and total. | “This is a purchase order for a supplier. Its line items determine the USDC total, and we use the wallet saved on the supplier contact.” |
| 0:27–0:44 | Select **Pay Supplier**, show the amount and approve the Devnet Phantom or Solflare prompt. Cut any waiting time. | “I’m paying this order with Devnet USDC. My wallet signs the transfer, and Selterp saves the signature so I can check the same payment if confirmation takes longer.” |
| 0:44–1:04 | Open **Business → Accounting**. Show the supplier entry, then click the transaction link and show Devnet, success and the token amount. | “Once Solana confirms it, the amount, recipient and signature appear in Accounting. Anyone with the Explorer link can verify the transaction.” |
| 1:04–1:20 | Switch to **Payroll** and briefly show **Pay Salary**. End on Accounting or the landing page. | “Salary payments use the same flow. The escrow workflow protects invoice payments during delivery, and the journal brings settlement and outgoing payments together.” |

### Escrow version after deployment

Keep the 80-second timing. Replace 0:10–1:04 with the sales order, **Issue invoice**, buyer **Fund Escrow**, merchant **Mark as Delivered**, buyer **Approve & Release**, and the confirmed journal and Explorer entry. Use cuts between roles. Say: “The order becomes a USDC invoice. The buyer locks the full amount in a vault. When delivery is recorded, the buyer approves the release. The confirmed signature links the payment back to the order.” Leave the final 16 seconds for Payroll and the summary.

### Simulation fallback

If you can only use `/demo/`, show **Issue sample invoice → Fund sample escrow → Mark delivered → Approve & release** during 0:10–1:04. Open with “This is the interactive escrow simulation,” then point to the sample timeline and journal. Skip Explorer and claims of a confirmed payment. Treat this recording as a preview. Verify the organizer’s rules before using it as the submitted product demo.
