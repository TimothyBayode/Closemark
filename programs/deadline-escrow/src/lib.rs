#![cfg_attr(target_os = "solana", no_std)]

use pinocchio::{
    cpi::{Seed, Signer},
    error::ProgramError,
    sysvars::{clock::Clock, Sysvar},
    AccountView, Address, ProgramResult,
};
use pinocchio_token::{instructions::TransferChecked, state::TokenAccount};

#[cfg(target_os = "solana")]
pinocchio::program_entrypoint!(process_instruction);
#[cfg(target_os = "solana")]
pinocchio::no_allocator!();
#[cfg(target_os = "solana")]
pinocchio::nostd_panic_handler!();

const PREDICT_PROGRAM: Address = Address::new_from_array([
    230, 11, 216, 166, 97, 199, 123, 207, 167, 171, 211, 156, 233, 61, 237, 53, 57, 36, 9, 216,
    222, 103, 112, 255, 94, 34, 20, 176, 230, 154, 132, 194,
]);
// Devnet mUSDC. The SPL Token program checks the mint and decimals on every transfer.
const COLLATERAL: Address = Address::new_from_array([
    37, 63, 95, 156, 37, 134, 154, 62, 87, 77, 60, 194, 64, 132, 156, 211, 104, 181, 170, 168,
    185, 195, 247, 188, 19, 132, 47, 135, 192, 251, 49, 150,
]);
const ONE_USDC: u64 = 1_000_000;
const AUTHORITY_SEED: &[u8] = b"vault";

const POSITION_LEN: usize = 252;
const VERSION: u8 = 1;
const OPEN: u8 = 1;
const SETTLED: u8 = 2;
const REFUNDED: u8 = 3;
const CLOSED: u8 = 4;
const STATUS: usize = 1;
const CLAIMS: usize = 2;
const BUMP: usize = 3;
const LONG: usize = 4;
const SHORT: usize = 36;
const RESOLVER: usize = 68;
const REFERENCE: usize = 100;
const VAULT: usize = 132;
const QUANTITY: usize = 164;
const ENTRY_PRICE: usize = 172;
const CUTOFF: usize = 180;
const WINDOW_START: usize = 188;
const WINDOW_END: usize = 196;
const REFUND_AFTER: usize = 204;
const SETTLEMENT_PRICE: usize = 212;
const OBSERVATIONS_HASH: usize = 220;

#[repr(u32)]
enum EscrowError {
    InvalidTerms = 1,
    InvalidReference,
    EntryClosed,
    SettlementNotDue,
    SettlementClosed,
    Finalized,
    Unauthorized,
    AlreadyClaimed,
    InvalidVault,
    NotFinalized,
    CloseExpired,
}

impl From<EscrowError> for ProgramError {
    fn from(value: EscrowError) -> Self {
        Self::Custom(value as u32)
    }
}

pub fn process_instruction(
    program_id: &Address,
    accounts: &[AccountView],
    instruction: &[u8],
) -> ProgramResult {
    match instruction.split_first() {
        Some((&0, terms)) if terms.len() == 81 => open(program_id, accounts, terms),
        Some((&1, mark)) if mark.len() == 40 => settle(program_id, accounts, mark),
        Some((&2, [])) => refund(program_id, accounts),
        Some((&3, [])) => claim(program_id, accounts),
        Some((&4, terms)) if terms.len() == 16 => close(program_id, accounts, terms),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn open(program_id: &Address, accounts: &[AccountView], terms: &[u8]) -> ProgramResult {
    let [position, long, short, reference, mint, vault, authority, long_source, short_source, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    check_position_account(position, program_id)?;
    if !(position.is_signer() && long.is_signer() && short.is_signer()) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if position.try_borrow()?[0] != 0 {
        return Err(ProgramError::AccountAlreadyInitialized);
    }

    let bump = terms[0];
    let quantity = u64_at(terms, 1);
    let entry_price = u64_at(terms, 9);
    let cutoff = i64_at(terms, 17);
    let window_start = i64_at(terms, 25);
    let window_end = i64_at(terms, 33);
    let refund_after = i64_at(terms, 41);
    let resolver = address_at(terms, 49);
    let now = Clock::get()?.unix_timestamp;

    if long.address() == short.address()
        || resolver == Address::default()
        || quantity == 0
        || entry_price > ONE_USDC
        || !(cutoff < window_start && window_start < window_end && window_end < refund_after)
    {
        return Err(EscrowError::InvalidTerms.into());
    }
    if now >= cutoff {
        return Err(EscrowError::EntryClosed.into());
    }
    let total = quantity.checked_mul(ONE_USDC).ok_or(ProgramError::ArithmeticOverflow)?;
    let long_funds = quantity * entry_price;

    check_reference(reference, now, window_end)?;
    if mint.address() != &COLLATERAL || !mint.owned_by(&pinocchio_token::ID) {
        return Err(ProgramError::InvalidAccountData);
    }
    check_vault(position, program_id, vault, authority, bump)?;
    check_token_owner(long_source, long.address())?;
    check_token_owner(short_source, short.address())?;

    transfer(long_source, mint, vault, long, long_funds).invoke()?;
    transfer(short_source, mint, vault, short, total - long_funds).invoke()?;

    let mut data = position.try_borrow_mut()?;
    data[0] = VERSION;
    data[STATUS] = OPEN;
    data[CLAIMS] = 0;
    data[BUMP] = bump;
    for (offset, key) in [
        (LONG, long.address()),
        (SHORT, short.address()),
        (RESOLVER, &resolver),
        (REFERENCE, reference.address()),
        (VAULT, vault.address()),
    ] {
        data[offset..offset + 32].copy_from_slice(key.as_ref());
    }
    for (offset, bytes) in [
        (QUANTITY, quantity.to_le_bytes()),
        (ENTRY_PRICE, entry_price.to_le_bytes()),
        (CUTOFF, cutoff.to_le_bytes()),
        (WINDOW_START, window_start.to_le_bytes()),
        (WINDOW_END, window_end.to_le_bytes()),
        (REFUND_AFTER, refund_after.to_le_bytes()),
    ] {
        data[offset..offset + 8].copy_from_slice(&bytes);
    }
    data[SETTLEMENT_PRICE..].fill(0);
    Ok(())
}

fn settle(program_id: &Address, accounts: &[AccountView], mark: &[u8]) -> ProgramResult {
    let [position, resolver, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    check_position_account(position, program_id)?;
    let mut data = position.try_borrow_mut()?;
    require_open(&data)?;
    if !resolver.is_signer() || resolver.address() != &address_at(&data, RESOLVER) {
        return Err(EscrowError::Unauthorized.into());
    }
    let now = Clock::get()?.unix_timestamp;
    if now < i64_at(&data, WINDOW_END) {
        return Err(EscrowError::SettlementNotDue.into());
    }
    if now >= i64_at(&data, REFUND_AFTER) {
        return Err(EscrowError::SettlementClosed.into());
    }
    if u64_at(mark, 0) > ONE_USDC || mark[8..].iter().all(|byte| *byte == 0) {
        return Err(EscrowError::InvalidTerms.into());
    }

    data[STATUS] = SETTLED;
    data[SETTLEMENT_PRICE..OBSERVATIONS_HASH].copy_from_slice(&mark[..8]);
    data[OBSERVATIONS_HASH..].copy_from_slice(&mark[8..]);
    Ok(())
}

// Both participants agree to end an open position early at one mark. The
// escrow keeps the payout rule unchanged: `claim` pays the long `price` per
// contract and the short the remainder. Both claims can run in the same
// transaction. The signed quote cannot land past its expiry or the window end.
fn close(program_id: &Address, accounts: &[AccountView], terms: &[u8]) -> ProgramResult {
    let [position, long, short, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    check_position_account(position, program_id)?;
    let mut data = position.try_borrow_mut()?;
    require_open(&data)?;
    if !(long.is_signer() && short.is_signer()) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if long.address() != &address_at(&data, LONG) || short.address() != &address_at(&data, SHORT) {
        return Err(EscrowError::Unauthorized.into());
    }
    let mark = u64_at(terms, 0);
    if mark > ONE_USDC {
        return Err(EscrowError::InvalidTerms.into());
    }
    let expires_at = i64_at(terms, 8);
    if Clock::get()?.unix_timestamp >= expires_at.min(i64_at(&data, WINDOW_END)) {
        return Err(EscrowError::CloseExpired.into());
    }

    data[STATUS] = CLOSED;
    data[SETTLEMENT_PRICE..OBSERVATIONS_HASH].copy_from_slice(&mark.to_le_bytes());
    Ok(())
}

fn refund(program_id: &Address, accounts: &[AccountView]) -> ProgramResult {
    let [position, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    check_position_account(position, program_id)?;
    let mut data = position.try_borrow_mut()?;
    require_open(&data)?;
    if Clock::get()?.unix_timestamp < i64_at(&data, REFUND_AFTER) {
        return Err(EscrowError::SettlementNotDue.into());
    }
    data[STATUS] = REFUNDED;
    Ok(())
}

fn claim(program_id: &Address, accounts: &[AccountView]) -> ProgramResult {
    let [position, trader, mint, vault, authority, destination, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    check_position_account(position, program_id)?;
    if !trader.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }

    let (side, amount, bump) = {
        let data = position.try_borrow()?;
        let price = match (data[0], data[STATUS]) {
            (VERSION, SETTLED) | (VERSION, CLOSED) => u64_at(&data, SETTLEMENT_PRICE),
            (VERSION, REFUNDED) => u64_at(&data, ENTRY_PRICE),
            _ => return Err(EscrowError::NotFinalized.into()),
        };
        let (side, payout_per_contract) = if trader.address() == &address_at(&data, LONG) {
            (1, price)
        } else if trader.address() == &address_at(&data, SHORT) {
            (2, ONE_USDC - price)
        } else {
            return Err(EscrowError::Unauthorized.into());
        };
        if data[CLAIMS] & side != 0 {
            return Err(EscrowError::AlreadyClaimed.into());
        }
        if vault.address() != &address_at(&data, VAULT) {
            return Err(EscrowError::InvalidVault.into());
        }
        (side, u64_at(&data, QUANTITY) * payout_per_contract, data[BUMP])
    };

    if mint.address() != &COLLATERAL || !mint.owned_by(&pinocchio_token::ID) {
        return Err(ProgramError::InvalidAccountData);
    }
    check_vault(position, program_id, vault, authority, bump)?;
    check_token_owner(destination, trader.address())?;

    let bump_seed = [bump];
    let seeds = [
        Seed::from(AUTHORITY_SEED),
        Seed::from(position.address().as_ref()),
        Seed::from(bump_seed.as_slice()),
    ];
    transfer(vault, mint, destination, authority, amount).invoke_signed(&[Signer::from(&seeds)])?;
    position.try_borrow_mut()?[CLAIMS] |= side;
    Ok(())
}

fn check_position_account(position: &AccountView, program_id: &Address) -> ProgramResult {
    if !position.owned_by(program_id) || position.data_len() != POSITION_LEN {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

fn require_open(data: &[u8]) -> ProgramResult {
    if data[0] != VERSION {
        return Err(ProgramError::UninitializedAccount);
    }
    if data[STATUS] != OPEN {
        return Err(EscrowError::Finalized.into());
    }
    Ok(())
}

fn check_reference(reference: &AccountView, now: i64, window_end: i64) -> ProgramResult {
    // PREDICT Market layout from @pm-amm/sdk 0.2.0.
    if !reference.owned_by(&PREDICT_PROGRAM) || reference.data_len() != 443 {
        return Err(EscrowError::InvalidReference.into());
    }
    let data = reference.try_borrow()?;
    if data[..8] != [219, 190, 213, 55, 0, 227, 198, 154]
        || address_at(&data, 48) != COLLATERAL
        || i64_at(&data, 176) > now
        || i64_at(&data, 184) <= window_end
        || data[312] != 0
    {
        return Err(EscrowError::InvalidReference.into());
    }
    Ok(())
}

fn check_vault(
    position: &AccountView,
    program_id: &Address,
    vault: &AccountView,
    authority: &AccountView,
    bump: u8,
) -> ProgramResult {
    let derived = Address::create_program_address(
        &[AUTHORITY_SEED, position.address().as_ref(), &[bump]],
        program_id,
    )?;
    let token = TokenAccount::from_account_view(vault)?;
    if authority.address() != &derived
        || token.owner() != &derived
        || token.mint() != &COLLATERAL
        || token.has_delegate()
        || token.has_close_authority()
    {
        return Err(EscrowError::InvalidVault.into());
    }
    Ok(())
}

fn check_token_owner(account: &AccountView, owner: &Address) -> ProgramResult {
    let token = TokenAccount::from_account_view(account)?;
    if token.owner() != owner || token.mint() != &COLLATERAL {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

fn transfer<'a>(
    from: &'a AccountView,
    mint: &'a AccountView,
    to: &'a AccountView,
    authority: &'a AccountView,
    amount: u64,
) -> TransferChecked<'a> {
    TransferChecked { from, mint, to, authority, amount, decimals: 6 }
}

fn u64_at(data: &[u8], offset: usize) -> u64 {
    u64::from_le_bytes(data[offset..offset + 8].try_into().unwrap())
}

fn i64_at(data: &[u8], offset: usize) -> i64 {
    i64::from_le_bytes(data[offset..offset + 8].try_into().unwrap())
}

fn address_at(data: &[u8], offset: usize) -> Address {
    Address::new_from_array(data[offset..offset + 32].try_into().unwrap())
}
