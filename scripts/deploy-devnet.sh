#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
devnet="${CENTERP_DEPLOY_RPC_URL:-https://api.devnet.solana.com}"
wallet="${ANCHOR_WALLET:-$HOME/.config/solana/id.json}"
if [[ ! -f "$wallet" ]]; then
  printf 'Set ANCHOR_WALLET to a funded devnet deployment keypair before running this script.\n' >&2
  exit 1
fi
if [[ "$(solana --url "$devnet" --keypair "$wallet" genesis-hash)" != "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" ]]; then
  printf 'Use a Solana Devnet RPC with CENTERP_DEPLOY_RPC_URL. Deployment was stopped before signing.\n' >&2
  exit 1
fi
balance="$(solana --url "$devnet" --keypair "$wallet" balance --lamports)"
if [[ "$balance" == "0 lamports" ]]; then
  printf 'Fund Devnet deploy wallet %s with test SOL before deploying.\n' "$(solana-keygen pubkey "$wallet")" >&2
  exit 1
fi

anchor build --no-idl
anchor keys sync
anchor build
program="$(solana-keygen pubkey target/deploy/centerp_escrow-keypair.json)"
solana --url "$devnet" --keypair "$wallet" program deploy \
  --program-id target/deploy/centerp_escrow-keypair.json target/deploy/centerp_escrow.so
solana --url "$devnet" --keypair "$wallet" program show "$program"

printf '\nSet NEXT_PUBLIC_SELTERP_PROGRAM_ID=%s in .env.local and restart the frontend.\n' "$program"
