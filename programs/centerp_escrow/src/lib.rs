#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

declare_id!("EPPf4u6gGHJXN7LwcdNsVkrf7qewrVNtHs6gAwZv5oyk");

pub const DEVNET_USDC: Pubkey =
    anchor_lang::solana_program::pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const DAY: u32 = 86_400;
const DISPUTE_WINDOW: u32 = 7 * DAY;

#[program]
pub mod centerp_escrow {
    use super::*;

    /// Creates an unpaid invoice. The delivery clock starts only after funding.
    pub fn create_invoice(
        ctx: Context<CreateInvoice>,
        id: [u8; 32],
        invoice_hash: [u8; 32],
        buyer: Pubkey,
        resolver: Pubkey,
        amount: u64,
        delivery_window: u32,
        review_window: u32,
    ) -> Result<()> {
        let merchant = ctx.accounts.merchant.key();
        require!(
            buyer != Pubkey::default()
                && resolver != Pubkey::default()
                && buyer != merchant
                && resolver != merchant
                && resolver != buyer,
            EscrowError::InvalidParties
        );
        require!(
            amount > 0 && invoice_hash != [0; 32],
            EscrowError::InvalidInvoice
        );
        require!(
            (DAY..=30 * DAY).contains(&delivery_window)
                && (DAY..=14 * DAY).contains(&review_window),
            EscrowError::InvalidWindow
        );

        let now = Clock::get()?.unix_timestamp;
        let invoice = &mut ctx.accounts.invoice;
        invoice.set_inner(Invoice {
            merchant,
            buyer,
            resolver,
            mint: ctx.accounts.mint.key(),
            id,
            invoice_hash,
            amount,
            created_at: now,
            delivery_deadline: 0,
            review_deadline: 0,
            dispute_deadline: 0,
            delivery_window,
            review_window,
            dispute_window: DISPUTE_WINDOW,
            status: InvoiceStatus::Open,
            bump: ctx.bumps.invoice,
        });
        record_change(invoice, invoice.key(), merchant, now, 0);
        Ok(())
    }

    /// Locks exactly the invoice amount in a newly initialized PDA vault.
    pub fn fund_invoice(ctx: Context<FundInvoice>) -> Result<()> {
        let invoice = &mut ctx.accounts.invoice;
        let now = Clock::get()?.unix_timestamp;
        let delivery_deadline = deadline(now, invoice.delivery_window)?;
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.source.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            invoice.amount,
            ctx.accounts.mint.decimals,
        )?;
        invoice.delivery_deadline = delivery_deadline;
        invoice.status = InvoiceStatus::Funded;
        record_change(invoice, invoice.key(), ctx.accounts.buyer.key(), now, 0);
        Ok(())
    }

    /// The merchant starts the buyer review window by reporting delivery.
    pub fn mark_delivered(ctx: Context<ChangeStatus>) -> Result<()> {
        let invoice = &mut ctx.accounts.invoice;
        let actor = ctx.accounts.actor.key();
        require_keys_eq!(actor, invoice.merchant, EscrowError::Unauthorized);
        let now = Clock::get()?.unix_timestamp;
        require_open_window(invoice, InvoiceStatus::Funded, now)?;
        invoice.review_deadline = deadline(now, invoice.review_window)?;
        invoice.status = InvoiceStatus::Delivered;
        record_change(invoice, invoice.key(), actor, now, 0);
        Ok(())
    }

    /// Releases payment when the buyer approves during the review window.
    pub fn approve_and_release(ctx: Context<SettleInvoice>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let actor = ctx.accounts.actor.key();
        require_keys_eq!(actor, ctx.accounts.invoice.buyer, EscrowError::Unauthorized);
        require_open_window(&ctx.accounts.invoice, InvoiceStatus::Delivered, now)?;
        settle_vault(ctx.accounts, InvoiceStatus::Released, now)
    }

    /// Anyone can trigger a refund after missed delivery or unresolved dispute.
    pub fn refund(ctx: Context<SettleInvoice>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require_refund_available(&ctx.accounts.invoice, now)?;
        settle_vault(ctx.accounts, InvoiceStatus::Refunded, now)
    }

    /// The buyer can pause release during review and start the resolution window.
    pub fn raise_dispute(ctx: Context<ChangeStatus>) -> Result<()> {
        let invoice = &mut ctx.accounts.invoice;
        let actor = ctx.accounts.actor.key();
        require_keys_eq!(actor, invoice.buyer, EscrowError::Unauthorized);
        let now = Clock::get()?.unix_timestamp;
        require_open_window(invoice, InvoiceStatus::Delivered, now)?;
        invoice.dispute_deadline = deadline(now, invoice.dispute_window)?;
        invoice.status = InvoiceStatus::Disputed;
        record_change(invoice, invoice.key(), actor, now, 0);
        Ok(())
    }

    /// Anyone can release payment after an undisputed review expires.
    pub fn release_after_review(ctx: Context<SettleInvoice>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require_expired_window(&ctx.accounts.invoice, InvoiceStatus::Delivered, now)?;
        settle_vault(ctx.accounts, InvoiceStatus::Released, now)
    }

    /// The named resolver can release to the merchant or refund the buyer.
    pub fn resolve_dispute(ctx: Context<SettleInvoice>, release: bool) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let actor = ctx.accounts.actor.key();
        require_keys_eq!(
            actor,
            ctx.accounts.invoice.resolver,
            EscrowError::Unauthorized
        );
        require_open_window(&ctx.accounts.invoice, InvoiceStatus::Disputed, now)?;
        let outcome = if release {
            InvoiceStatus::Released
        } else {
            InvoiceStatus::Refunded
        };
        settle_vault(ctx.accounts, outcome, now)
    }
}

fn deadline(now: i64, seconds: u32) -> Result<i64> {
    now.checked_add(i64::from(seconds))
        .ok_or_else(|| error!(EscrowError::InvalidWindow))
}

fn require_open_window(invoice: &Invoice, expected: InvoiceStatus, now: i64) -> Result<()> {
    require!(invoice.status == expected, EscrowError::InvalidStatus);
    require!(now < invoice.active_deadline(), EscrowError::WindowClosed);
    Ok(())
}

fn require_expired_window(invoice: &Invoice, expected: InvoiceStatus, now: i64) -> Result<()> {
    require!(invoice.status == expected, EscrowError::InvalidStatus);
    require!(
        now >= invoice.active_deadline(),
        EscrowError::WindowStillOpen
    );
    Ok(())
}

fn require_refund_available(invoice: &Invoice, now: i64) -> Result<()> {
    match invoice.status {
        InvoiceStatus::Funded | InvoiceStatus::Disputed => {
            require_expired_window(invoice, invoice.status, now)
        }
        _ => err!(EscrowError::InvalidStatus),
    }
}

fn settle_vault(accounts: &mut SettleInvoice<'_>, outcome: InvoiceStatus, now: i64) -> Result<()> {
    let invoice = &accounts.invoice;
    let payee = match outcome {
        InvoiceStatus::Released => invoice.merchant,
        InvoiceStatus::Refunded => invoice.buyer,
        _ => return err!(EscrowError::InvalidStatus),
    };
    require_keys_eq!(
        accounts.destination.owner,
        payee,
        EscrowError::IncorrectRecipient
    );
    require_keys_neq!(
        accounts.destination.key(),
        accounts.vault.key(),
        EscrowError::IncorrectRecipient
    );
    let paid = accounts.vault.amount;
    require!(paid >= invoice.amount, EscrowError::InsufficientVault);

    // The invoice PDA signs for the vault. Transferring the entire balance
    // lets settlement close the vault even if an outside wallet deposited dust.
    let bump = [invoice.bump];
    let seeds: &[&[u8]] = &[b"invoice", invoice.merchant.as_ref(), &invoice.id, &bump];
    let signer = &[seeds];
    token::transfer_checked(
        CpiContext::new_with_signer(
            accounts.token_program.to_account_info(),
            TransferChecked {
                from: accounts.vault.to_account_info(),
                mint: accounts.mint.to_account_info(),
                to: accounts.destination.to_account_info(),
                authority: invoice.to_account_info(),
            },
            signer,
        ),
        paid,
        accounts.mint.decimals,
    )?;
    token::close_account(CpiContext::new_with_signer(
        accounts.token_program.to_account_info(),
        CloseAccount {
            account: accounts.vault.to_account_info(),
            destination: accounts.buyer.to_account_info(),
            authority: invoice.to_account_info(),
        },
        signer,
    ))?;

    accounts.invoice.status = outcome;
    record_change(
        &accounts.invoice,
        accounts.invoice.key(),
        accounts.actor.key(),
        now,
        paid,
    );
    Ok(())
}

fn record_change(invoice: &Invoice, address: Pubkey, actor: Pubkey, now: i64, paid: u64) {
    emit!(InvoiceStatusChanged {
        invoice: address,
        merchant: invoice.merchant,
        buyer: invoice.buyer,
        mint: invoice.mint,
        invoice_hash: invoice.invoice_hash,
        actor,
        status: invoice.status,
        amount: invoice.amount,
        paid_amount: paid,
        active_deadline: invoice.active_deadline(),
        occurred_at: now,
    });
}

#[derive(Accounts)]
#[instruction(id: [u8; 32])]
pub struct CreateInvoice<'info> {
    #[account(
        init,
        payer = merchant,
        space = 8 + Invoice::INIT_SPACE,
        seeds = [b"invoice", merchant.key().as_ref(), id.as_ref()],
        bump
    )]
    pub invoice: Account<'info, Invoice>,
    #[account(mut)]
    pub merchant: Signer<'info>,
    #[account(address = DEVNET_USDC @ EscrowError::InvalidMint)]
    pub mint: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct FundInvoice<'info> {
    #[account(
        mut,
        seeds = [b"invoice", invoice.merchant.as_ref(), invoice.id.as_ref()],
        bump = invoice.bump,
        has_one = buyer @ EscrowError::Unauthorized,
        has_one = mint @ EscrowError::InvalidMint,
        constraint = invoice.status == InvoiceStatus::Open @ EscrowError::InvalidStatus
    )]
    pub invoice: Box<Account<'info, Invoice>>,
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        init,
        payer = buyer,
        seeds = [b"vault", invoice.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = invoice
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = buyer)]
    pub source: Box<Account<'info, TokenAccount>>,
    pub mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct ChangeStatus<'info> {
    #[account(mut, seeds = [b"invoice", invoice.merchant.as_ref(), invoice.id.as_ref()], bump = invoice.bump)]
    pub invoice: Account<'info, Invoice>,
    pub actor: Signer<'info>,
}

#[derive(Accounts)]
pub struct SettleInvoice<'info> {
    #[account(
        mut,
        seeds = [b"invoice", invoice.merchant.as_ref(), invoice.id.as_ref()],
        bump = invoice.bump,
        has_one = buyer,
        has_one = mint @ EscrowError::InvalidMint
    )]
    pub invoice: Box<Account<'info, Invoice>>,
    pub actor: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", invoice.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = invoice
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = mint)]
    pub destination: Box<Account<'info, TokenAccount>>,
    pub mint: Box<Account<'info, Mint>>,
    /// CHECK: The invoice pins the recipient of the closed vault's rent.
    #[account(mut)]
    pub buyer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Invoice {
    pub merchant: Pubkey,
    pub buyer: Pubkey,
    pub resolver: Pubkey,
    pub mint: Pubkey,
    /// Merchant-scoped PDA seed. Independent of the private invoice commitment.
    pub id: [u8; 32],
    /// Commitment to the off-chain invoice. The source details stay off-chain.
    pub invoice_hash: [u8; 32],
    /// USDC base units.
    pub amount: u64,
    pub created_at: i64,
    pub delivery_deadline: i64,
    pub review_deadline: i64,
    pub dispute_deadline: i64,
    pub delivery_window: u32,
    pub review_window: u32,
    pub dispute_window: u32,
    pub status: InvoiceStatus,
    pub bump: u8,
}

impl Invoice {
    fn active_deadline(&self) -> i64 {
        match self.status {
            InvoiceStatus::Funded => self.delivery_deadline,
            InvoiceStatus::Delivered => self.review_deadline,
            InvoiceStatus::Disputed => self.dispute_deadline,
            _ => 0,
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum InvoiceStatus {
    Open,
    Funded,
    Delivered,
    Released,
    Refunded,
    Disputed,
}

/// Emitted after each successful transition for off-chain indexers.
#[event]
pub struct InvoiceStatusChanged {
    pub invoice: Pubkey,
    pub merchant: Pubkey,
    pub buyer: Pubkey,
    pub mint: Pubkey,
    pub invoice_hash: [u8; 32],
    pub actor: Pubkey,
    pub status: InvoiceStatus,
    pub amount: u64,
    /// Zero before settlement. Includes any unsolicited tokens swept from the vault.
    pub paid_amount: u64,
    pub active_deadline: i64,
    pub occurred_at: i64,
}

#[error_code]
pub enum EscrowError {
    #[msg("Merchant, buyer, and resolver must be distinct wallet addresses.")]
    InvalidParties,
    #[msg("The invoice amount or hash is invalid.")]
    InvalidInvoice,
    #[msg("The invoice time window is invalid.")]
    InvalidWindow,
    #[msg("The signing wallet cannot perform this action.")]
    Unauthorized,
    #[msg("The invoice is in the wrong state.")]
    InvalidStatus,
    #[msg("The invoice window has closed.")]
    WindowClosed,
    #[msg("The invoice window is still open.")]
    WindowStillOpen,
    #[msg("The token account belongs to the wrong recipient.")]
    IncorrectRecipient,
    #[msg("The vault does not contain the invoiced amount.")]
    InsufficientVault,
    #[msg("The mint must be the invoice's devnet USDC mint.")]
    InvalidMint,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn invoice(status: InvoiceStatus) -> Invoice {
        Invoice {
            merchant: Pubkey::new_unique(),
            buyer: Pubkey::new_unique(),
            resolver: Pubkey::new_unique(),
            mint: DEVNET_USDC,
            id: [1; 32],
            invoice_hash: [2; 32],
            amount: 1_000_000,
            created_at: 1,
            delivery_deadline: 100,
            review_deadline: 200,
            dispute_deadline: 300,
            delivery_window: DAY,
            review_window: DAY,
            dispute_window: DISPUTE_WINDOW,
            status,
            bump: 255,
        }
    }

    #[test]
    fn active_deadlines_follow_the_current_state() {
        for (state, expected) in [
            (InvoiceStatus::Open, 0),
            (InvoiceStatus::Funded, 100),
            (InvoiceStatus::Delivered, 200),
            (InvoiceStatus::Disputed, 300),
            (InvoiceStatus::Released, 0),
            (InvoiceStatus::Refunded, 0),
        ] {
            assert_eq!(invoice(state).active_deadline(), expected);
        }
    }

    #[test]
    fn deadline_slot_belongs_to_the_timeout_branch() {
        for (state, cutoff) in [
            (InvoiceStatus::Funded, 100),
            (InvoiceStatus::Delivered, 200),
            (InvoiceStatus::Disputed, 300),
        ] {
            let invoice = invoice(state);
            assert!(require_open_window(&invoice, state, cutoff - 1).is_ok());
            assert!(require_open_window(&invoice, state, cutoff).is_err());
            assert!(require_expired_window(&invoice, state, cutoff - 1).is_err());
            assert!(require_expired_window(&invoice, state, cutoff).is_ok());
        }
    }

    #[test]
    fn timeout_refunds_exclude_undisputed_delivery_and_terminal_invoices() {
        assert!(require_refund_available(&invoice(InvoiceStatus::Funded), 99).is_err());
        assert!(require_refund_available(&invoice(InvoiceStatus::Funded), 100).is_ok());
        assert!(require_refund_available(&invoice(InvoiceStatus::Disputed), 299).is_err());
        assert!(require_refund_available(&invoice(InvoiceStatus::Disputed), 300).is_ok());

        for state in [
            InvoiceStatus::Open,
            InvoiceStatus::Delivered,
            InvoiceStatus::Released,
            InvoiceStatus::Refunded,
        ] {
            assert!(require_refund_available(&invoice(state), 301).is_err());
        }
    }

    #[test]
    fn invoice_wire_size_accounts_for_all_fields_and_discriminator() {
        let account = invoice(InvoiceStatus::Disputed);
        let mut bytes = Vec::new();
        account.try_serialize(&mut bytes).unwrap();
        assert_eq!(8 + Invoice::INIT_SPACE, 254);
        assert_eq!(bytes.len(), 254);
        assert_eq!(bytes[252], 5);
    }
}
