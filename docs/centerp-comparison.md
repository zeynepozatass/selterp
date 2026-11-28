# Centerp → Selterp: feature and launch gap review

Review date: 2026-11-29. Reference: [Centerp repository and its README](https://github.com/ugurrcoskun/Centerp). The Centerp column describes the reference project's documented capabilities; Selterp findings come from this repository's source and the checks listed below. A feature in source is not evidence of a deployed or end-to-end verified system.

| Capability | Centerp reference | Selterp status | Remaining work |
| --- | --- | --- | --- |
| Company, contacts, purchasing, stock, production | Server-backed ERP workspace | Implemented in browser-local `lib/erp.ts` and Business UI | Test complete flows in browser; persistent multi-user backend is absent |
| Multi-line sales order → invoice | Server-calculated order converted to invoice | Order totals, commitment and invoice preparation implemented | Deploy and verify the real wallet flow end to end |
| Protected USDC settlement | Deployed Soroban escrow and published proof | Anchor program, token vault, UI and transaction journal implemented | Deploy on Devnet, exercise all transitions and publish program/transaction evidence |
| Supplier payments | On-chain USDC payment tied to payable | Purchasing and stock receipt exist; no supplier transfer or payable reconciliation | Implement wallet-signed Devnet USDC payment, verification, and durable source-linked record with duplicate protection |
| Employee payments | On-chain USDC payment tied to salary obligation | Employee and payroll records; manual external-payment marker | Implement wallet-signed Devnet USDC payment and verified settlement record with duplicate protection |
| Accounting | Source-linked balanced management entries | Verified invoice release/refund journal and stock movements | Payable/payroll entries and a balanced management ledger are missing |
| TRY ↔ USDC | External Mock Anchor sandbox and Stellar-specific SEP flows | Browser-only quote and simulated balance | No external provider or actual bank/token transfer; document as a mock. Stellar SEP protocols do not directly transfer to Solana |
| Shared company workspace | Server persistence, signed sessions, organization membership and roles | `localStorage` scoped to wallet and browser | Backend, authentication, authorization, shared persistence, recovery and audit trail are absent; wallet selection alone is not authentication |
| Data privacy and recovery | ERP data kept off-chain in its data store | Invoice commitment on-chain; private ERP data in browser storage; wallet-scoped JSON backup and non-overwriting restore | Browser data and backups are unencrypted and not shared/synced. Access controls and a persistent shared backend are needed |
| Escrow deadlines | Delivery deadline, buyer review, dispute resolver and fallback | Delivery window starts on funding; review window starts on delivery; seven-day resolution fallback and permissionless settlement are implemented | Centerp starts its three-day dispute window after the delivery deadline. Decide deliberately whether to align before changing any deployed program; deploy/test the chosen rules. Keeper requires a funded signer and a running process |
| Invoice lifecycle extras | Merchant refund, cancellation and overdue unfunded expiry documented | Buyer release after delivery, timeout refund/release and dispute resolution | Early merchant refund, cancel and expiry of an unfunded invoice are not implemented |
| Demo and repository | Public repo, deployed application, video and transaction evidence | Source and an interactive local simulation exist; illustration cards are not transactions | Create repository, publish app and recorded demo, add actual Devnet links and reproducible run evidence |
| Verification | CI and published Testnet proof | Client test suite and local validator tests exist | Run production build, Anchor tests and Devnet end-to-end tests; add CI and preserve results |

## What can be shown without a deployed program

Wallet connection and browser-local ERP operations can be shown when Devnet RPC verification succeeds. The example cards and `/demo/` simulation are illustrative: they do not create Solana transactions or represent balances. TRY conversion is also simulated. An invoice cannot honestly be presented as live until an executable Devnet program is configured and the transaction signatures have been verified.

## Repository and release readiness

- A local Git repository was initialized during the review. It has no configured remote, and `.env.local` was absent.
- `target/deploy/centerp_escrow.so` and a local program keypair exist but `target/` is ignored. Never publish keypairs, wallet secrets, local environment files, node_modules or build output. A program keypair identifies a deployable address; its presence does not prove deployment.
- The frontend currently uses static export, so introducing authenticated/shared ERP persistence requires an actual server or external backend and an appropriate hosting configuration.
- Before publishing, choose repository visibility, license and owner; inspect the exact files and diff for secrets and private data.
- Devnet evidence should include program address, network, source revision, IDL version, and Explorer links for create, fund, deliver and release. Record actual observed results; do not invent signatures.

## Checks on 2026-11-29

- TypeScript `tsc --noEmit`: passed.
- `npm test`: 11 client tests passed.
- IDL/source compatibility check: passed.
- `npm run build`: passed outside the sandbox after an initial sandbox filesystem permission error.
- Devnet RPC: the program ID in `Anchor.toml` was not present on 2026-11-29. A new local deployment keypair was prepared under ignored `target/deploy/`; the public address is printed by `node scripts/prepare-deployer.mjs`. Never publish or delete that keypair. These results can change as deployment work proceeds.
- Local validator / Anchor and Devnet end-to-end tests: not run in this review. Ubuntu was reachable outside the sandbox, but `solana` and `anchor` were not available on its PATH. The frontend has no `.env.local` configuration.
- A GitHub Actions workflow for frontend checks has been added locally. It has not yet run on GitHub.
