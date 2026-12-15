//! Signed invite keys (security audit K-1): when this device may seal a
//! drive key to an emailed invitation's recipient, with or without a click.
//!
//! A recipient's client publishes an X25519 invite key, and a sealing client
//! seals the drive key to it. The server lists that key, so a server that is
//! malicious or compromised could list a key it holds. The recipient's
//! client therefore signs the key with the sr25519 key of the mnemonic it is
//! derived from, over `"hippius-invite-key-binding-v1\0" || account || key`
//! (`hcfs_crypto::invite_key_binding`, shared with the server, the console
//! and the other apps). This module checks that signature itself and decides
//! what to do with a row. It is a port of the console's
//! `invite-seal-policy.ts` (hippius-console#1972) and keeps its rules:
//!
//! 1. The key carries a signature that verifies. No signature, no seal
//!    without an explicit "approve anyway".
//! 2. Without a click, only invitations THIS DEVICE minted, for the drive and
//!    folder it minted them for ([`record_minted`]). The server cannot add a
//!    row to that list, or turn a folder invitation into a drive one; the
//!    folder a seal is for comes from the local record, never the server.
//! 3. A key signed by the requester's own account key seals. A key signed by
//!    another key (OAuth and wallet accounts, whose address is not their
//!    mnemonic's key) follows [`UNVERIFIED_SIGNER_POLICY`]: trust on first
//!    use, pinned per account.
//! 4. Once this device delivered a minted invitation it is bound to that
//!    requester (account, signer and key). Another requester later is
//!    refused without a click.
//!
//! The binding and the pin are written BEFORE the sealed key goes to the
//! server ([`record_delivery`]), under one per-device lock: a lying server can
//! keep the blob and answer an error, so its answer is never what records a
//! delivery. Only an explicit "approve anyway" moves an existing binding or
//! pin.
//!
//! Accounts and signers are compared as decoded 32-byte keys, never as SS58
//! strings, which the server could re-encode under another prefix. The
//! all-zero key is refused as account and as signer: sr25519 verification
//! accepts forged signatures under it.
//!
//! What none of this covers: the server says which account opened the
//! invitation, since it is the one that checks the recipient's email. On a
//! fresh invitation it can name an account it controls. The Approve step and
//! the row name the account and the key fingerprint, so a wrong one is
//! visible, but nothing here can stop it.

use std::str::FromStr;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use hcfs_client::client::invite_key::{KeyBindingError, verify_key_binding};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::{Row, SqlitePool};
use unicode_normalization::UnicodeNormalization;

use super::commands::DriveInviteInfo;

/// A decoded 32-byte public key: an account or a signer.
pub(crate) type KeyId = [u8; 32];

/// The raw public key an SS58 address decodes to, under any network prefix.
/// `None` for an address that does not decode, or for the all-zero key.
pub(crate) fn account_key(ss58: &str) -> Option<KeyId> {
    let id = subxt::utils::AccountId32::from_str(ss58.trim()).ok()?;
    let bytes: KeyId = id.0;
    (bytes != [0u8; 32]).then_some(bytes)
}

/// The SS58 address (generic prefix 42) of a raw public key, as the server
/// expects `key_signer`.
pub(crate) fn ss58_of(key: &KeyId) -> String {
    subxt::utils::AccountId32(*key).to_string()
}

fn decode_x25519(b64: &str) -> Option<KeyId> {
    let bytes = STANDARD.decode(b64.trim()).ok()?;
    <KeyId>::try_from(bytes.as_slice()).ok()
}

/// A short fingerprint of an X25519 invite key for people to compare: SHA-256
/// of the key, first 8 bytes, as four groups of hex (`"1a2b 3c4d 5e6f 7a8b"`).
/// The console shows the same string for the same key. `None` for a key that
/// does not decode to 32 bytes.
pub fn invite_key_fingerprint(x25519_b64: &str) -> Option<String> {
    let key = decode_x25519(x25519_b64)?;
    let digest = Sha256::digest(key);
    let hex = hex::encode(&digest[..8]);
    Some(
        hex.as_bytes()
            .chunks(4)
            .map(|c| String::from_utf8_lossy(c).into_owned())
            .collect::<Vec<_>>()
            .join(" "),
    )
}

/// How a claim's key stands, checked here and never taken from the server.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum KeyTrust {
    /// Signed by the requester's own account key. Proven.
    SelfSigned { signer: KeyId },
    /// Signed by another key: the requester's mnemonic as the server tells it.
    Delegated { signer: KeyId },
    /// No signature, or one that does not verify.
    Unsigned,
}

impl KeyTrust {
    fn signer(&self) -> Option<KeyId> {
        match self {
            Self::SelfSigned { signer } | Self::Delegated { signer } => Some(*signer),
            Self::Unsigned => None,
        }
    }
}

/// Check one binding: `signer_ss58` signed `x25519_b64` for `account_ss58`.
/// The error names the first check that failed, as the shared vectors do.
pub(crate) fn verify_binding(account_ss58: &str, x25519_b64: &str, signature_b64: &str, signer_ss58: &str) -> Result<KeyTrust, KeyBindingError> {
    let account = account_key(account_ss58).ok_or(KeyBindingError::InvalidAccount)?;
    let signer = account_key(signer_ss58).ok_or(KeyBindingError::InvalidSigner)?;
    // A key that is not 32 bytes cannot be what anyone signed.
    let key = decode_x25519(x25519_b64).ok_or(KeyBindingError::SignatureMismatch)?;
    let signature = STANDARD.decode(signature_b64.trim()).map_err(|_| KeyBindingError::MalformedSignature)?;
    verify_key_binding(&account, &key, &signer, &signature)?;
    Ok(if signer == account {
        KeyTrust::SelfSigned { signer }
    } else {
        KeyTrust::Delegated { signer }
    })
}

/// The trust of a listed row: its requester, key and signature, if any.
pub(crate) fn row_trust(row: &DriveInviteInfo) -> KeyTrust {
    let (Some(account), Some(key), Some(signature), Some(signer)) = (
        row.requester_ss58.as_deref(),
        row.requester_pubkey.as_deref(),
        row.key_signature.as_deref(),
        row.key_signer.as_deref(),
    ) else {
        return KeyTrust::Unsigned;
    };
    verify_binding(account, key, signature, signer).unwrap_or(KeyTrust::Unsigned)
}

/// Sign this account's invite key for publishing (`PUT /v1/account/invite-key`).
/// `None` when the mnemonic is not BIP-39 or the account does not decode:
/// the key then goes up unsigned, as an older client's would, and a sealing
/// client only delivers it after an explicit "approve anyway".
pub(crate) fn sign_own_invite_key(master_mnemonic: &str, account_ss58: &str) -> Option<hcfs_shared::network::InviteKeySignature> {
    let account = account_key(account_ss58)?;
    let binding = hcfs_client::client::invite_key::sign_invite_key_binding(master_mnemonic, &account).ok()?;
    Some(hcfs_shared::network::InviteKeySignature {
        signature: STANDARD.encode(binding.signature),
        signer: ss58_of(&binding.signer),
    })
}

// =============================================================================
// Policy
// =============================================================================

/// What to do with a key signed by a key that is not the requester's account.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum UnverifiedSignerPolicy {
    /// Never without a click: Approve seals it.
    #[cfg_attr(not(test), allow(dead_code))]
    Strict,
    /// Seal invitations minted here, and pin the signer per account. A
    /// different signer for that account later is refused. A server that is
    /// malicious on the FIRST invitation to an OAuth or wallet account
    /// defeats this; a backend attestation tying the account to its mnemonic
    /// key would close it. Product decision, the same as the console's.
    Tofu,
}

pub(crate) const UNVERIFIED_SIGNER_POLICY: UnverifiedSignerPolicy = UnverifiedSignerPolicy::Tofu;

/// Who a minted invitation was delivered to, as hex of the decoded keys.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Binding {
    pub account: String,
    /// The signer, or "" for a key approved unsigned.
    pub signer: String,
    /// The X25519 key, standard base64, as the row listed it.
    pub pubkey: String,
}

/// A signer remembered for an account (hex of both decoded keys).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Pin {
    pub account: String,
    pub signer: String,
}

/// This device's record of an emailed invitation it minted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct MintedInvite {
    /// The drive's owner, hex of the decoded account. A folder hash alone
    /// does not name a drive: the server could list another owner's drive
    /// under the same hash and have the wrong drive key sealed.
    pub owner: String,
    pub folder_hash: String,
    /// Set for a folder invitation, absent for a whole-drive one.
    pub path_prefix: Option<String>,
    /// Set once this device delivered it.
    pub bound: Option<Binding>,
}

/// Where an opened emailed invitation stands, for its row and for Approve.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SealState {
    /// This device sent it and delivers it on its own.
    JoinsAutomatically,
    /// A checked key this device will not deliver on its own (sent from
    /// elsewhere, or a signer the policy does not accept): one click.
    NeedsApproval,
    /// A different signer or key than this device trusted for that account
    /// or delivered this invitation to: Approve needs "approve anyway".
    KeyChanged,
    /// No signature that verifies yet: Approve needs "approve anyway".
    WaitingForKey,
    /// Listed for another drive or folder than this device minted it for.
    /// Never sealed, Approve included: that could widen a folder invitation.
    ScopeMismatch,
    /// This device's record could not be read, so nothing about the key is
    /// known here. Approve needs "approve anyway"; Approve itself reads the
    /// record again and decides on what it finds.
    Unknown,
}

impl SealState {
    /// States whose Approve needs an explicit "approve anyway".
    pub(crate) fn needs_acknowledgement(self) -> bool {
        matches!(self, Self::KeyChanged | Self::WaitingForKey | Self::Unknown)
    }
}

/// What an opened emailed invitation's row offers, decided here so the
/// panel only draws it: whether Approve is shown, whether it goes through
/// "Approve anyway", the row's stage words and any warning line. Present on
/// every `awaiting_seal` row ([`annotate_seal_states`]), so the panel always
/// has either a working Approve or a line saying why there is none.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InviteApproval {
    /// Approve is offered.
    pub approvable: bool,
    /// Approve asks "Approve anyway?" first and sends `approve_anyway`.
    pub needs_acknowledgement: bool,
    /// The row's stage, e.g. "Opened · needs your approval".
    pub stage: &'static str,
    /// A warning under the requester's key, when there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<&'static str>,
    /// The "Approve anyway?" step's detail: why, and what to check with the
    /// recipient. Present exactly when `needs_acknowledgement` is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub acknowledge_detail: Option<String>,
}

pub(crate) const STAGE_JOINS_AUTOMATICALLY: &str = "Opened · they join while the app is open";
pub(crate) const STAGE_NEEDS_APPROVAL: &str = "Opened · needs your approval";
pub(crate) const STAGE_CANNOT_APPROVE: &str = "Opened · can't be approved";
pub(crate) const NOTE_KEY_CHANGED: &str = "Key changed: this isn't the account or key this invitation was delivered to or trusted for before.";
pub(crate) const NOTE_WAITING_FOR_KEY: &str = "Key not confirmed: their app hasn't signed this key.";
pub(crate) const NOTE_SCOPE_MISMATCH: &str = "Listed for a different drive or folder than it was sent for. Cancel it and invite them again.";
pub(crate) const NOTE_UNKNOWN: &str = "Key not checked: this computer couldn't check it just now.";
pub(crate) const NOTE_NO_KEY_TO_SHOW: &str =
    "Their account or key isn't available to check, so this can't be approved. Cancel it and invite them again.";

/// The row's [`InviteApproval`] for a seal state. `requester` and
/// `fingerprint` are what the row shows; Approve always sends both back and
/// Rust seals only if the row still carries them, so a row missing either
/// cannot be approved. Pure, so the table is tested.
pub(crate) fn approval_view(state: SealState, requester: Option<&str>, fingerprint: Option<&str>) -> InviteApproval {
    let shown = match (requester, fingerprint) {
        (Some(r), Some(f)) if !r.trim().is_empty() && !f.trim().is_empty() => Some((r, f)),
        _ => None,
    };
    let refused = |note: &'static str| InviteApproval {
        approvable: false,
        needs_acknowledgement: false,
        stage: STAGE_CANNOT_APPROVE,
        note: Some(note),
        acknowledge_detail: None,
    };
    let (stage, note, why) = match state {
        // Never approved, whatever the row shows.
        SealState::ScopeMismatch => return refused(NOTE_SCOPE_MISMATCH),
        SealState::JoinsAutomatically => (STAGE_JOINS_AUTOMATICALLY, None, None),
        SealState::NeedsApproval => (STAGE_NEEDS_APPROVAL, None, None),
        SealState::KeyChanged => (
            STAGE_NEEDS_APPROVAL,
            Some(NOTE_KEY_CHANGED),
            Some("This is a different account or key than before."),
        ),
        SealState::WaitingForKey => (
            STAGE_NEEDS_APPROVAL,
            Some(NOTE_WAITING_FOR_KEY),
            Some("Their key isn't confirmed by their app."),
        ),
        SealState::Unknown => (
            STAGE_NEEDS_APPROVAL,
            Some(NOTE_UNKNOWN),
            Some("Their key couldn't be checked on this computer."),
        ),
    };
    let Some((requester, fingerprint)) = shown else {
        return refused(NOTE_NO_KEY_TO_SHOW);
    };
    debug_assert_eq!(why.is_some(), state.needs_acknowledgement());
    InviteApproval {
        approvable: true,
        needs_acknowledgement: why.is_some(),
        stage,
        note,
        acknowledge_detail: why
            .map(|why| format!("{why} Only continue if they confirm their account is {requester} and their key is {fingerprint}.")),
    }
}

/// Why a row was not sealed without a click.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AutoSealRefusal {
    Unsigned,
    NotMintedHere,
    ScopeMismatch,
    UnverifiedSigner,
    KeyChanged,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum AutoSealVerdict {
    /// `pin` is the signer this verdict trusted for the account: written on
    /// first sight, and checked again inside the delivery's transaction
    /// ([`record_delivery`]) so a pin that moved since is never sealed past.
    Seal {
        bind: Binding,
        pin: Pin,
    },
    Refuse(AutoSealRefusal),
}

/// The console's `normalizePathPrefix`: NFC, no empty, `.` or `..` segment.
fn normalize_path_prefix(path: Option<&str>) -> Option<String> {
    let nfc: String = path?.nfc().collect();
    let segments: Vec<&str> = nfc.split('/').filter(|s| !s.is_empty()).collect();
    if segments.is_empty() || segments.iter().any(|s| *s == "." || *s == "..") {
        return None;
    }
    Some(segments.join("/"))
}

/// The drive a seal is for: its owner (hex of the decoded account, `None`
/// when the owner's address does not decode) and folder hash.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct DriveRef {
    pub owner: Option<String>,
    pub folder_hash: String,
}

impl DriveRef {
    pub(crate) fn new(owner_ss58: &str, folder_hash: &str) -> Self {
        Self {
            owner: account_key(owner_ss58).map(hex::encode),
            folder_hash: folder_hash.to_string(),
        }
    }
}

/// Same owner, same drive, same folder. An owner that does not decode is
/// never the same drive.
fn same_scope(minted: &MintedInvite, drive: &DriveRef, path_prefix: Option<&str>) -> bool {
    drive.owner.as_deref() == Some(minted.owner.as_str())
        && minted.folder_hash == drive.folder_hash
        && normalize_path_prefix(minted.path_prefix.as_deref()) == normalize_path_prefix(path_prefix)
}

/// The binding a delivery to this row would make, or `None` without one.
fn row_binding(row: &DriveInviteInfo, trust: KeyTrust) -> Option<Binding> {
    let account = account_key(row.requester_ss58.as_deref()?)?;
    let pubkey = row.requester_pubkey.as_deref().map(str::trim).filter(|k| !k.is_empty())?;
    Some(Binding {
        account: hex::encode(account),
        signer: trust.signer().map(hex::encode).unwrap_or_default(),
        pubkey: pubkey.to_string(),
    })
}

/// May this row be sealed with no click? `drive` is the drive being
/// delivered from, `minted` this device's record of the invitation, `pinned`
/// the signer remembered for the requester's account.
pub(crate) fn auto_seal_verdict(
    row: &DriveInviteInfo,
    drive: &DriveRef,
    trust: KeyTrust,
    minted: Option<&MintedInvite>,
    pinned: Option<&str>,
    policy: UnverifiedSignerPolicy,
) -> AutoSealVerdict {
    let refuse = AutoSealVerdict::Refuse;
    let Some(signer) = trust.signer() else {
        return refuse(AutoSealRefusal::Unsigned);
    };
    let Some(minted) = minted else {
        return refuse(AutoSealRefusal::NotMintedHere);
    };
    if !same_scope(minted, drive, row.path_prefix.as_deref()) {
        return refuse(AutoSealRefusal::ScopeMismatch);
    }
    let Some(binding) = row_binding(row, trust) else {
        return refuse(AutoSealRefusal::Unsigned);
    };
    if let Some(bound) = &minted.bound {
        // Delivered before: only ever again to the same requester and key,
        // which is what a re-delivery after the server cleared the sealed
        // key looks like.
        return if *bound == binding {
            AutoSealVerdict::Seal {
                pin: Pin {
                    account: binding.account.clone(),
                    signer: hex::encode(signer),
                },
                bind: binding,
            }
        } else {
            refuse(AutoSealRefusal::KeyChanged)
        };
    }
    let signer = hex::encode(signer);
    // A signer other than the one pinned for this account is a changed key,
    // self-signed included: an OAuth or wallet account's key may be one the
    // server holds, so a new key "signed by the account" proves nothing once
    // another signer was trusted for it.
    if pinned.is_some_and(|p| p != signer) {
        return refuse(AutoSealRefusal::KeyChanged);
    }
    let first_sight = |binding: Binding| AutoSealVerdict::Seal {
        pin: Pin {
            account: binding.account.clone(),
            signer: signer.clone(),
        },
        bind: binding,
    };
    match trust {
        // Proven. Pin the account to its own key, so a later key signed by
        // any other key for this account reads as changed, not first sight.
        KeyTrust::SelfSigned { .. } => first_sight(binding),
        _ if policy == UnverifiedSignerPolicy::Strict => refuse(AutoSealRefusal::UnverifiedSigner),
        _ => first_sight(binding),
    }
}

/// The state of an opened invitation, and what a delivery seals and records.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ApprovalPlan {
    pub state: SealState,
    /// The folder the key is for: this device's record when it has one, the
    /// server's `path_prefix` for an invitation minted elsewhere.
    pub path_prefix: Option<String>,
    pub binding: Option<Binding>,
    pub pin: Option<Pin>,
    /// The plan rests on this device's minted record; the delivery must
    /// still find it when it records ([`record_delivery`]).
    pub minted_here: bool,
}

/// Plan for an opened emailed invitation on `drive`.
///
/// For an invitation minted elsewhere (another device, another Manager)
/// there is no record, and Approve seals for the server's `path_prefix`: a
/// whole-drive row gets the drive entropy. The approver sees the row's
/// folder, but nothing here can check it.
pub(crate) fn approval_plan(
    row: &DriveInviteInfo,
    drive: &DriveRef,
    trust: KeyTrust,
    minted: Option<&MintedInvite>,
    pinned: Option<&str>,
    policy: UnverifiedSignerPolicy,
) -> ApprovalPlan {
    let binding = row_binding(row, trust);
    let signer = trust.signer().map(hex::encode);
    // The signer a delivery pins for the account. Where another signer is
    // pinned the state is `KeyChanged`, and only "approve anyway" (which
    // replaces) moves the pin.
    let pin = match (&binding, &signer) {
        (Some(b), Some(s)) => Some(Pin {
            account: b.account.clone(),
            signer: s.clone(),
        }),
        _ => None,
    };
    let plan = |state: SealState| ApprovalPlan {
        state,
        path_prefix: match minted {
            Some(m) => m.path_prefix.clone(),
            None => row.path_prefix.clone(),
        },
        binding: binding.clone(),
        pin: pin.clone(),
        minted_here: minted.is_some(),
    };

    if let Some(m) = minted
        && !same_scope(m, drive, row.path_prefix.as_deref())
    {
        return plan(SealState::ScopeMismatch);
    }
    let Some(b) = &binding else {
        return plan(SealState::WaitingForKey);
    };
    // Delivered to someone else, or another signer trusted for this account:
    // checked BEFORE the missing signature, so an unsigned key on a row this
    // device already delivered, or for a pinned account, reads as changed
    // and the warning says so.
    if minted.and_then(|m| m.bound.as_ref()).is_some_and(|bound| bound != b) {
        return plan(SealState::KeyChanged);
    }
    if pinned.is_some_and(|p| signer.as_deref() != Some(p)) {
        return plan(SealState::KeyChanged);
    }
    if signer.is_none() {
        return plan(SealState::WaitingForKey);
    }
    if minted.is_none() {
        return plan(SealState::NeedsApproval);
    }
    match auto_seal_verdict(row, drive, trust, minted, pinned, policy) {
        AutoSealVerdict::Seal { .. } => plan(SealState::JoinsAutomatically),
        AutoSealVerdict::Refuse(AutoSealRefusal::KeyChanged) => plan(SealState::KeyChanged),
        AutoSealVerdict::Refuse(_) => plan(SealState::NeedsApproval),
    }
}

// =============================================================================
// Store: this device's minted invitations, their bindings, and signer pins
// =============================================================================

/// Longer than any invitation lives, including the server's claim grace.
const MINTED_TTL_MS: i64 = 45 * 24 * 60 * 60 * 1000;
/// Bound on what one account keeps; the newest are kept.
const MINTED_CAP: i64 = 500;

/// `invite_minted`: emailed invitations this device minted, per session
/// account, with the requester each was delivered to.
pub const CREATE_MINTED_TABLE: &str = "CREATE TABLE IF NOT EXISTS invite_minted (
    account       TEXT    NOT NULL,
    invite_id     TEXT    NOT NULL,
    owner         TEXT    NOT NULL,
    folder_hash   TEXT    NOT NULL,
    path_prefix   TEXT,
    expires_at    INTEGER NOT NULL,
    bound_account TEXT,
    bound_signer  TEXT,
    bound_pubkey  TEXT,
    PRIMARY KEY (account, invite_id)
)";

/// `invite_signer_pins`: per session account, the signer first trusted for
/// each requester account (hex of decoded keys).
pub const CREATE_PINS_TABLE: &str = "CREATE TABLE IF NOT EXISTS invite_signer_pins (
    account   TEXT NOT NULL,
    requester TEXT NOT NULL,
    signer    TEXT NOT NULL,
    PRIMARY KEY (account, requester)
)";

pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Remember that `session` minted this emailed invitation on this device,
/// for this drive and folder. Called right after the mint answers.
pub(crate) async fn record_minted(
    pool: &SqlitePool,
    session: &str,
    invite_id: &str,
    drive: &DriveRef,
    path_prefix: Option<&str>,
    now: i64,
) -> sqlx::Result<()> {
    // An owner that does not decode could never match a seal's drive; a
    // record of it would only ever refuse, so none is written.
    let Some(owner) = drive.owner.as_deref() else {
        return Err(sqlx::Error::Protocol("the drive owner is not a valid account".into()));
    };
    let mut tx = pool.begin().await?;
    // Expired first, so an expired record never blocks the insert.
    sqlx::query("DELETE FROM invite_minted WHERE account = ? AND expires_at <= ?")
        .bind(session)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        // Plain INSERT: the invite id is the server's choice, and a record
        // already under it (bound to a requester, maybe) is never replaced.
        // A conflict is an error; the caller logs it and the invitation is
        // simply not delivered without a click.
        "INSERT INTO invite_minted (account, invite_id, owner, folder_hash, path_prefix, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(session)
    .bind(invite_id)
    .bind(owner)
    .bind(&drive.folder_hash)
    .bind(path_prefix)
    .bind(now + MINTED_TTL_MS)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "DELETE FROM invite_minted WHERE account = ?1 AND invite_id NOT IN
           (SELECT invite_id FROM invite_minted WHERE account = ?1 ORDER BY expires_at DESC LIMIT ?2)",
    )
    .bind(session)
    .bind(MINTED_CAP)
    .execute(&mut *tx)
    .await?;
    tx.commit().await
}

async fn read_minted<'e, E>(executor: E, session: &str, invite_id: &str, now: i64) -> sqlx::Result<Option<MintedInvite>>
where
    E: sqlx::Executor<'e, Database = sqlx::Sqlite>,
{
    let row = sqlx::query(
        "SELECT owner, folder_hash, path_prefix, bound_account, bound_signer, bound_pubkey
         FROM invite_minted WHERE account = ? AND invite_id = ? AND expires_at > ?",
    )
    .bind(session)
    .bind(invite_id)
    .bind(now)
    .fetch_optional(executor)
    .await?;
    Ok(row.map(|r| {
        let bound = match (
            r.get::<Option<String>, _>("bound_account"),
            r.get::<Option<String>, _>("bound_signer"),
            r.get::<Option<String>, _>("bound_pubkey"),
        ) {
            (Some(account), Some(signer), Some(pubkey)) => Some(Binding { account, signer, pubkey }),
            _ => None,
        };
        MintedInvite {
            owner: r.get("owner"),
            folder_hash: r.get("folder_hash"),
            path_prefix: r.get("path_prefix"),
            bound,
        }
    }))
}

async fn read_pin<'e, E>(executor: E, session: &str, account: &str) -> sqlx::Result<Option<String>>
where
    E: sqlx::Executor<'e, Database = sqlx::Sqlite>,
{
    sqlx::query_scalar("SELECT signer FROM invite_signer_pins WHERE account = ? AND requester = ?")
        .bind(session)
        .bind(account)
        .fetch_optional(executor)
        .await
}

/// The record, if this device minted `invite_id` for `session`.
pub(crate) async fn minted_invite(pool: &SqlitePool, session: &str, invite_id: &str, now: i64) -> sqlx::Result<Option<MintedInvite>> {
    read_minted(pool, session, invite_id, now).await
}

/// The signer pinned for `account` (hex), if any.
pub(crate) async fn pinned_signer(pool: &SqlitePool, session: &str, account: &str) -> sqlx::Result<Option<String>> {
    read_pin(pool, session, account).await
}

/// Record who a delivery is for, BEFORE the sealed key goes to the server:
/// the minted invitation's binding and the account's signer pin.
///
/// Refuses (`Ok(false)`, writes nothing) when the invitation is already bound
/// to someone else, or the account is pinned to another signer, unless
/// `replace` (an explicit "approve anyway"). Also refuses when
/// `require_minted` and the minted record is gone by now (expired or
/// pruned): the decision that allowed the seal rested on it. A write that
/// fails is an error, and the caller seals nothing (fail closed). The read-modify-write runs under
/// `lock` (the device-wide invite-seal lock, [`super::auto_seal::AutoSealState`])
/// and in one transaction, so the auto-seal task and an Approve can never
/// bind one invitation to two requesters.
#[allow(clippy::too_many_arguments)] // one delivery's worth of fields
pub(crate) async fn record_delivery(
    pool: &SqlitePool,
    lock: &tokio::sync::Mutex<()>,
    session: &str,
    invite_id: &str,
    binding: Option<&Binding>,
    pin: Option<&Pin>,
    replace: bool,
    require_minted: bool,
    now: i64,
) -> sqlx::Result<bool> {
    let _held = lock.lock().await;
    let mut tx = pool.begin().await?;
    let minted = read_minted(&mut *tx, session, invite_id, now).await?;
    if require_minted && minted.is_none() {
        return Ok(false);
    }
    if let (Some(bound), Some(binding)) = (minted.as_ref().and_then(|m| m.bound.as_ref()), binding)
        && bound != binding
        && !replace
    {
        return Ok(false);
    }
    let current = match pin {
        Some(p) => read_pin(&mut *tx, session, &p.account).await?,
        None => None,
    };
    if let (Some(p), Some(current)) = (pin, current.as_deref())
        && current != p.signer
        && !replace
    {
        return Ok(false);
    }
    if let (Some(_), Some(b)) = (&minted, binding) {
        let written =
            sqlx::query("UPDATE invite_minted SET bound_account = ?, bound_signer = ?, bound_pubkey = ? WHERE account = ? AND invite_id = ?")
                .bind(&b.account)
                .bind(&b.signer)
                .bind(&b.pubkey)
                .bind(session)
                .bind(invite_id)
                .execute(&mut *tx)
                .await?;
        if written.rows_affected() != 1 {
            return Ok(false);
        }
    }
    if let Some(p) = pin
        && (current.is_none() || replace)
    {
        sqlx::query("INSERT OR REPLACE INTO invite_signer_pins (account, requester, signer) VALUES (?, ?, ?)")
            .bind(session)
            .bind(&p.account)
            .bind(&p.signer)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(true)
}

/// The plan for one listed row, read against this device's store.
pub(crate) async fn plan_for_row(pool: &SqlitePool, session: &str, drive: &DriveRef, row: &DriveInviteInfo) -> sqlx::Result<ApprovalPlan> {
    let trust = row_trust(row);
    let minted = minted_invite(pool, session, &row.invite_id, now_ms()).await?;
    let pinned = match row.requester_ss58.as_deref().and_then(account_key) {
        Some(account) => pinned_signer(pool, session, &hex::encode(account)).await?,
        None => None,
    };
    Ok(approval_plan(
        row,
        drive,
        trust,
        minted.as_ref(),
        pinned.as_deref(),
        UNVERIFIED_SIGNER_POLICY,
    ))
}

/// Put each waiting row's seal state, key fingerprint and [`InviteApproval`]
/// on it, for the panel's Approve. Every `awaiting_seal` row gets a definite
/// state: a store that cannot be read is [`SealState::Unknown`], which needs
/// "approve anyway"; the Approve itself re-checks everything.
pub(crate) async fn annotate_seal_states(pool: &SqlitePool, session: &str, drive: &DriveRef, invites: &mut [DriveInviteInfo]) {
    for invite in invites.iter_mut() {
        if invite.email_status.as_deref() != Some("awaiting_seal") {
            continue;
        }
        invite.requester_key_fingerprint = invite.requester_pubkey.as_deref().and_then(invite_key_fingerprint);
        let state = match plan_for_row(pool, session, drive, invite).await {
            Ok(plan) => plan.state,
            Err(e) => {
                tracing::warn!(invite_id = %invite.invite_id, error = %e, "Could not read the invite trust store");
                SealState::Unknown
            }
        };
        invite.seal_state = Some(state);
        invite.approval = Some(approval_view(
            state,
            invite.requester_ss58.as_deref(),
            invite.requester_key_fingerprint.as_deref(),
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    // =========================================================================
    // Shared known answers
    // =========================================================================

    /// Copied VERBATIM from hcfs `hcfs-crypto/vectors/invite_key_binding.json`
    /// (thenervelab/hcfs#1609, head 48f1418d), the file the console and every
    /// other port also load. Never edit or regenerate it here: a mismatch
    /// means this app and another client disagree on whose key a signature
    /// proves.
    const VECTORS: &str = include_str!("invite_key_binding_vectors.json");

    #[derive(Deserialize)]
    struct VectorFile {
        domain_hex: String,
        signing_context: String,
        vectors: Vec<Vector>,
    }

    #[derive(Deserialize)]
    struct Vector {
        name: String,
        account_hex: String,
        account_ss58: String,
        x25519_b64: String,
        x25519_hex: String,
        signer_ss58: String,
        signer_hex: String,
        signature_b64: String,
        message_hex: String,
        trust: String,
        #[serde(default)]
        error: Option<String>,
        #[serde(default)]
        deterministic: bool,
        #[serde(default)]
        signer_mnemonic: Option<String>,
    }

    fn vectors() -> VectorFile {
        serde_json::from_str(VECTORS).expect("vector file parses")
    }

    fn hex32(s: &str) -> KeyId {
        <KeyId>::try_from(hex::decode(s).expect("hex").as_slice()).expect("32 bytes")
    }

    #[test]
    fn the_vector_file_has_all_thirteen_and_the_shared_contract() {
        let file = vectors();
        assert_eq!(file.vectors.len(), 13);
        assert_eq!(hex::decode(&file.domain_hex).expect("hex"), b"hippius-invite-key-binding-v1\0");
        assert_eq!(file.signing_context, "substrate");
    }

    /// Every vector, through the same path a listed row takes: SS58 decode,
    /// base64 decode, verify, then self / delegated / refused.
    #[test]
    fn every_shared_vector_gets_its_expected_answer() {
        for v in vectors().vectors {
            let got = verify_binding(&v.account_ss58, &v.x25519_b64, &v.signature_b64, &v.signer_ss58);
            match v.trust.as_str() {
                "self" => assert!(matches!(got, Ok(KeyTrust::SelfSigned { .. })), "{}: {got:?}", v.name),
                "delegated" => assert!(matches!(got, Ok(KeyTrust::Delegated { .. })), "{}: {got:?}", v.name),
                "none" => {
                    let err = got.expect_err(&v.name);
                    assert_eq!(Some(format!("{err:?}")), v.error, "{}", v.name);
                }
                other => panic!("{}: unknown trust {other}", v.name),
            }
            if let Ok(trust) = got {
                assert_eq!(trust.signer(), Some(hex32(&v.signer_hex)), "{}", v.name);
            }
        }
    }

    /// Accounts and signers decode from SS58 to exactly the vector's bytes
    /// (the zero account to nothing), whatever prefix they carry.
    #[test]
    fn every_vectors_addresses_decode_to_its_bytes() {
        for v in vectors().vectors {
            let account = hex32(&v.account_hex);
            if account == [0; 32] {
                assert_eq!(account_key(&v.account_ss58), None, "{}: the zero account is refused", v.name);
            } else {
                assert_eq!(account_key(&v.account_ss58), Some(account), "{}", v.name);
            }
            let signer = hex32(&v.signer_hex);
            if signer != [0; 32] {
                assert_eq!(account_key(&v.signer_ss58), Some(signer), "{}", v.name);
            }
            assert_eq!(
                STANDARD.decode(&v.x25519_b64).expect("b64"),
                hex::decode(&v.x25519_hex).expect("hex"),
                "{}",
                v.name
            );
        }
    }

    /// The deterministic vectors are what this app's own signing produces,
    /// byte for byte, and their message is the shared message.
    #[test]
    fn deterministic_vectors_are_what_this_app_signs() {
        for v in vectors().vectors.into_iter().filter(|v| v.deterministic) {
            let mnemonic = v.signer_mnemonic.as_deref().expect("a deterministic vector names its mnemonic");
            let account = hex32(&v.account_hex);
            let key = hex32(&v.x25519_hex);
            assert_eq!(
                hex::encode(hcfs_client::client::invite_key::binding_message(&account, &key)),
                v.message_hex,
                "{}",
                v.name
            );
            let signed = hcfs_crypto::invite_key_binding::sign_key_binding(mnemonic, &account, &key).expect("sign");
            assert_eq!(STANDARD.encode(signed.signature), v.signature_b64, "{}", v.name);
            assert_eq!(ss58_of(&signed.signer), v.signer_ss58, "{}", v.name);
        }
    }

    /// The publish path signs the account's OWN invite key (derived from the
    /// same mnemonic): for the abandon phrase that is the "self" vector.
    #[test]
    fn publishing_signs_the_accounts_invite_key_as_the_self_vector() {
        let file = vectors();
        let v = file.vectors.iter().find(|v| v.name == "self").expect("self vector");
        let mnemonic = v.signer_mnemonic.as_deref().expect("mnemonic");
        let signed = sign_own_invite_key(mnemonic, &v.account_ss58).expect("signs");
        assert_eq!(signed.signature, v.signature_b64);
        assert_eq!(signed.signer, v.signer_ss58);
        assert_eq!(
            super::super::invite_key::account_invite_public_key(mnemonic).expect("derive"),
            v.x25519_b64
        );
    }

    #[test]
    fn nothing_is_signed_for_an_unusable_mnemonic_or_account() {
        let v = vectors().vectors.into_iter().find(|v| v.name == "self").expect("self");
        assert!(sign_own_invite_key("not a mnemonic", &v.account_ss58).is_none());
        assert!(sign_own_invite_key(v.signer_mnemonic.as_deref().unwrap_or_default(), "not an address").is_none());
    }

    #[test]
    fn fingerprints_group_the_first_eight_bytes_of_sha256() {
        let v = vectors().vectors.into_iter().next().expect("a vector");
        let digest = Sha256::digest(hex::decode(&v.x25519_hex).expect("hex"));
        let hex = hex::encode(&digest[..8]);
        let expected = format!("{} {} {} {}", &hex[0..4], &hex[4..8], &hex[8..12], &hex[12..16]);
        assert_eq!(invite_key_fingerprint(&v.x25519_b64), Some(expected));
        assert_eq!(invite_key_fingerprint("not base64!"), None);
        assert_eq!(invite_key_fingerprint(&STANDARD.encode([1u8; 16])), None);
    }

    // =========================================================================
    // Policy
    // =========================================================================

    /// A row for vector `name`: the requester, key and signature it lists.
    fn row_for(name: &str, path_prefix: Option<&str>) -> DriveInviteInfo {
        let v = vectors().vectors.into_iter().find(|v| v.name == name).expect("vector");
        row_with(&v.account_ss58, &v.x25519_b64, Some((&v.signature_b64, &v.signer_ss58)), path_prefix)
    }

    fn row_with(account: &str, key: &str, sig: Option<(&str, &str)>, path_prefix: Option<&str>) -> DriveInviteInfo {
        serde_json::from_value(serde_json::json!({
            "invite_id": "inv-1",
            "role": "reader",
            "expires_at": "",
            "max_uses": 1,
            "use_count": 0,
            "revoked": false,
            "valid": true,
            "created_at": "",
            "email_status": "awaiting_seal",
            "requester_ss58": account,
            "requester_pubkey": key,
            "key_signature": sig.map(|s| s.0),
            "key_signer": sig.map(|s| s.1),
            "path_prefix": path_prefix,
        }))
        .expect("row")
    }

    /// The owner of the drive every test seals from.
    const OWNER: &str = "5EHgWw2Af1pnoc7f1A8bfmM97W3DAYW8xr82RfhLL9oAabAe";

    fn drive() -> DriveRef {
        DriveRef::new(OWNER, "fh")
    }

    fn minted(path_prefix: Option<&str>) -> MintedInvite {
        MintedInvite {
            owner: drive().owner.expect("owner decodes"),
            folder_hash: "fh".into(),
            path_prefix: path_prefix.map(str::to_string),
            bound: None,
        }
    }

    const TOFU: UnverifiedSignerPolicy = UnverifiedSignerPolicy::Tofu;
    const STRICT: UnverifiedSignerPolicy = UnverifiedSignerPolicy::Strict;

    fn verdict(row: &DriveInviteInfo, m: Option<&MintedInvite>, pinned: Option<&str>, policy: UnverifiedSignerPolicy) -> AutoSealVerdict {
        auto_seal_verdict(row, &drive(), row_trust(row), m, pinned, policy)
    }

    #[test]
    fn listed_rows_read_their_signature_from_the_server_fields() {
        assert!(matches!(row_trust(&row_for("self", None)), KeyTrust::SelfSigned { .. }));
        assert!(matches!(row_trust(&row_for("delegated", None)), KeyTrust::Delegated { .. }));
        assert_eq!(row_trust(&row_for("zero-signer-forgery", None)), KeyTrust::Unsigned);
        let v = row_for("self", None);
        let unsigned = row_with(v.requester_ss58.as_deref().unwrap(), v.requester_pubkey.as_deref().unwrap(), None, None);
        assert_eq!(row_trust(&unsigned), KeyTrust::Unsigned);
    }

    #[test]
    fn an_unsigned_key_is_never_sealed_without_a_click() {
        let v = row_for("self", None);
        let unsigned = row_with(v.requester_ss58.as_deref().unwrap(), v.requester_pubkey.as_deref().unwrap(), None, None);
        assert_eq!(
            verdict(&unsigned, Some(&minted(None)), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::Unsigned)
        );
        let forged = row_for("zero-signer-forgery", None);
        assert_eq!(
            verdict(&forged, Some(&minted(None)), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::Unsigned)
        );
    }

    #[test]
    fn only_an_invitation_minted_here_seals_on_its_own() {
        let row = row_for("self", None);
        assert_eq!(verdict(&row, None, None, TOFU), AutoSealVerdict::Refuse(AutoSealRefusal::NotMintedHere));
        assert!(matches!(verdict(&row, Some(&minted(None)), None, TOFU), AutoSealVerdict::Seal { .. }));
    }

    #[test]
    fn a_folder_invitation_is_never_widened_to_the_drive() {
        // Minted for a folder; the server lists it as a whole-drive row.
        let row = row_for("self", None);
        assert_eq!(
            verdict(&row, Some(&minted(Some("Clients"))), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::ScopeMismatch)
        );
        let plan = approval_plan(&row, &drive(), row_trust(&row), Some(&minted(Some("Clients"))), None, TOFU);
        assert_eq!(plan.state, SealState::ScopeMismatch);
        // Another drive.
        let other = MintedInvite {
            folder_hash: "other".into(),
            ..minted(None)
        };
        assert_eq!(
            verdict(&row, Some(&other), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::ScopeMismatch)
        );
        // The same folder spelled with slashes is the same folder, and the
        // plan seals for the local record's folder.
        let folder_row = row_for("self", Some("/Clients/"));
        assert!(matches!(
            verdict(&folder_row, Some(&minted(Some("Clients"))), None, TOFU),
            AutoSealVerdict::Seal { .. }
        ));
        let plan = approval_plan(&folder_row, &drive(), row_trust(&folder_row), Some(&minted(Some("Clients"))), None, TOFU);
        assert_eq!(plan.path_prefix.as_deref(), Some("Clients"));
    }

    #[test]
    fn a_self_signed_first_delivery_pins_the_account_to_itself() {
        let row = row_for("self", None);
        let AutoSealVerdict::Seal { bind, pin } = verdict(&row, Some(&minted(None)), None, TOFU) else {
            panic!("seals");
        };
        assert_eq!(pin.account, pin.signer, "signer = account");
        assert_eq!(bind.account, pin.account);
    }

    #[test]
    fn a_delegated_key_follows_the_policy() {
        let row = row_for("delegated", None);
        assert_eq!(
            verdict(&row, Some(&minted(None)), None, STRICT),
            AutoSealVerdict::Refuse(AutoSealRefusal::UnverifiedSigner)
        );
        let AutoSealVerdict::Seal { pin, .. } = verdict(&row, Some(&minted(None)), None, TOFU) else {
            panic!("tofu seals");
        };
        assert_ne!(pin.account, pin.signer);
        // Seen before with this signer: seals, expecting that same pin.
        assert_eq!(
            verdict(&row, Some(&minted(None)), Some(&pin.signer), TOFU),
            AutoSealVerdict::Seal {
                bind: row_binding(&row, row_trust(&row)).expect("binding"),
                pin: pin.clone()
            }
        );
        // Pinned to another signer: changed.
        assert_eq!(
            verdict(&row, Some(&minted(None)), Some(&"ab".repeat(32)), TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::KeyChanged)
        );
        // A self-signed account's own pin also refuses a later delegated key.
        assert_eq!(
            approval_plan(&row, &drive(), row_trust(&row), Some(&minted(None)), Some(&pin.account), TOFU).state,
            SealState::KeyChanged
        );
    }

    #[test]
    fn a_delivered_invitation_is_bound_to_its_requester() {
        let first = row_for("self", None);
        let bound = MintedInvite {
            bound: row_binding(&first, row_trust(&first)),
            ..minted(None)
        };
        // Re-delivery to the same requester and key (after the sweep).
        assert!(matches!(verdict(&first, Some(&bound), None, TOFU), AutoSealVerdict::Seal { .. }));
        // The server resets the row and names someone else, signed for itself.
        let other = row_for("delegated", None);
        assert_eq!(
            verdict(&other, Some(&bound), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::KeyChanged)
        );
        assert_eq!(
            approval_plan(&other, &drive(), row_trust(&other), Some(&bound), None, TOFU).state,
            SealState::KeyChanged
        );
    }

    #[test]
    fn approve_states_cover_every_case() {
        let signed = row_for("self", None);
        let v = row_for("self", None);
        let unsigned = row_with(v.requester_ss58.as_deref().unwrap(), v.requester_pubkey.as_deref().unwrap(), None, None);
        let state = |row: &DriveInviteInfo, m: Option<&MintedInvite>| approval_plan(row, &drive(), row_trust(row), m, None, TOFU).state;
        assert_eq!(state(&signed, Some(&minted(None))), SealState::JoinsAutomatically);
        assert_eq!(state(&signed, None), SealState::NeedsApproval);
        assert_eq!(state(&unsigned, None), SealState::WaitingForKey);
        assert_eq!(state(&unsigned, Some(&minted(None))), SealState::WaitingForKey);
        assert!(SealState::WaitingForKey.needs_acknowledgement());
        assert!(SealState::KeyChanged.needs_acknowledgement());
        assert!(!SealState::NeedsApproval.needs_acknowledgement());
        // Minted elsewhere: Approve seals for the server's folder.
        let folder = row_for("self", Some("Clients"));
        assert_eq!(
            approval_plan(&folder, &drive(), row_trust(&folder), None, None, TOFU)
                .path_prefix
                .as_deref(),
            Some("Clients")
        );
    }

    #[test]
    fn a_requester_re_encoded_under_another_prefix_is_the_same_account() {
        let v = vectors();
        let self_v = v.vectors.iter().find(|v| v.name == "self").expect("self");
        let other = v.vectors.iter().find(|v| v.name == "self-other-ss58-prefix").expect("prefix");
        assert_ne!(self_v.account_ss58, other.account_ss58);
        assert_eq!(account_key(&self_v.account_ss58), account_key(&other.account_ss58));
        let first = row_for("self", None);
        let bound = MintedInvite {
            bound: row_binding(&first, row_trust(&first)),
            ..minted(None)
        };
        let again = row_with(
            &other.account_ss58,
            &other.x25519_b64,
            Some((&other.signature_b64, &other.signer_ss58)),
            None,
        );
        assert!(matches!(verdict(&again, Some(&bound), None, TOFU), AutoSealVerdict::Seal { .. }));
    }

    /// The same folder hash under another owner is another drive: a server
    /// listing it there must not get this drive's key sealed to it.
    #[test]
    fn an_invitation_listed_under_another_owner_is_never_sealed() {
        let row = row_for("self", None);
        let elsewhere = DriveRef::new("5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH", "fh");
        assert_eq!(
            auto_seal_verdict(&row, &elsewhere, row_trust(&row), Some(&minted(None)), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::ScopeMismatch)
        );
        assert_eq!(
            approval_plan(&row, &elsewhere, row_trust(&row), Some(&minted(None)), None, TOFU).state,
            SealState::ScopeMismatch
        );
        // An owner that does not decode is never the drive either.
        let garbage = DriveRef::new("not an address", "fh");
        assert_eq!(
            auto_seal_verdict(&row, &garbage, row_trust(&row), Some(&minted(None)), None, TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::ScopeMismatch)
        );
        // The same owner re-encoded under another SS58 prefix is the same drive.
        let v = vectors();
        let other_prefix = v.vectors.iter().find(|v| v.name == "self-other-ss58-prefix").expect("prefix");
        let self_v = v.vectors.iter().find(|v| v.name == "self").expect("self");
        let pinned_minted = MintedInvite {
            owner: hex::encode(account_key(&self_v.account_ss58).expect("decodes")),
            ..minted(None)
        };
        assert!(matches!(
            auto_seal_verdict(
                &row,
                &DriveRef::new(&other_prefix.account_ss58, "fh"),
                row_trust(&row),
                Some(&pinned_minted),
                None,
                TOFU
            ),
            AutoSealVerdict::Seal { .. }
        ));
    }

    /// An account pinned to signer X: a new key "self-signed" by the account
    /// is a changed key, not first sight. An OAuth account's key may be one
    /// the server holds.
    #[test]
    fn a_self_signed_key_does_not_override_another_pinned_signer() {
        let row = row_for("self", None);
        let delegated_signer = hex::encode(account_key(OWNER).expect("decodes")); // "legal winner" signer
        assert_eq!(
            verdict(&row, Some(&minted(None)), Some(&delegated_signer), TOFU),
            AutoSealVerdict::Refuse(AutoSealRefusal::KeyChanged)
        );
        let plan = approval_plan(&row, &drive(), row_trust(&row), Some(&minted(None)), Some(&delegated_signer), TOFU);
        assert_eq!(plan.state, SealState::KeyChanged);
        assert!(plan.state.needs_acknowledgement(), "only approve anyway delivers it");
        // Minted elsewhere too: still changed, never a one-click approve.
        assert_eq!(
            approval_plan(&row, &drive(), row_trust(&row), None, Some(&delegated_signer), TOFU).state,
            SealState::KeyChanged
        );
    }

    #[test]
    fn the_shipped_policy_is_tofu() {
        assert_eq!(UNVERIFIED_SIGNER_POLICY, UnverifiedSignerPolicy::Tofu);
    }

    // =========================================================================
    // Store
    // =========================================================================

    async fn pool() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool");
        sqlx::query(CREATE_MINTED_TABLE).execute(&pool).await.expect("minted");
        sqlx::query(CREATE_PINS_TABLE).execute(&pool).await.expect("pins");
        pool
    }

    fn binding(account: &str) -> Binding {
        Binding {
            account: account.into(),
            signer: account.into(),
            pubkey: "K".into(),
        }
    }

    #[tokio::test]
    async fn minted_records_are_per_account_and_expire() {
        let pool = pool().await;
        record_minted(&pool, "me", "inv", &drive(), Some("Clients"), 1_000).await.expect("record");
        let m = minted_invite(&pool, "me", "inv", 1_001).await.expect("read").expect("there");
        assert_eq!(m.folder_hash, "fh");
        assert_eq!(Some(m.owner), drive().owner, "the owner is kept as the decoded account");
        assert_eq!(m.path_prefix.as_deref(), Some("Clients"));
        assert!(m.bound.is_none());
        assert!(minted_invite(&pool, "someone-else", "inv", 1_001).await.expect("read").is_none());
        assert!(minted_invite(&pool, "me", "inv", 1_000 + MINTED_TTL_MS).await.expect("read").is_none());
    }

    #[tokio::test]
    async fn a_mint_for_an_owner_that_does_not_decode_is_not_recorded() {
        let pool = pool().await;
        assert!(record_minted(&pool, "me", "inv", &DriveRef::new("nope", "fh"), None, 0).await.is_err());
        assert!(minted_invite(&pool, "me", "inv", 1).await.expect("read").is_none());
    }

    /// The invite id is the server's: a second mint answered with an id this
    /// device already recorded never replaces the record or its binding.
    #[tokio::test]
    async fn a_mint_under_a_recorded_id_never_replaces_it() {
        let pool = pool().await;
        let lock = tokio::sync::Mutex::new(());
        record_minted(&pool, "me", "inv", &drive(), Some("Clients"), 0).await.expect("record");
        assert!(
            record_delivery(&pool, &lock, "me", "inv", Some(&binding("aa")), None, false, true, 1)
                .await
                .expect("bind")
        );
        assert!(
            record_minted(&pool, "me", "inv", &drive(), None, 2).await.is_err(),
            "a conflict is refused"
        );
        let m = minted_invite(&pool, "me", "inv", 3).await.expect("read").expect("kept");
        assert_eq!(m.bound, Some(binding("aa")), "the binding survives");
        assert_eq!(m.path_prefix.as_deref(), Some("Clients"), "and the folder");
        // An expired record does not block a new mint under its id.
        record_minted(&pool, "me", "inv", &drive(), None, MINTED_TTL_MS + 5)
            .await
            .expect("after expiry");
        assert!(
            minted_invite(&pool, "me", "inv", MINTED_TTL_MS + 6)
                .await
                .expect("read")
                .expect("new")
                .bound
                .is_none()
        );
    }

    #[tokio::test]
    async fn a_delivery_binds_and_pins_until_approve_anyway() {
        let pool = pool().await;
        let lock = tokio::sync::Mutex::new(());
        record_minted(&pool, "me", "inv", &drive(), None, 0).await.expect("record");
        let a = binding("aa");
        let pin_a = Pin {
            account: "aa".into(),
            signer: "aa".into(),
        };
        assert!(
            record_delivery(&pool, &lock, "me", "inv", Some(&a), Some(&pin_a), false, false, 1)
                .await
                .expect("first")
        );
        assert_eq!(
            minted_invite(&pool, "me", "inv", 1).await.expect("read").expect("m").bound,
            Some(a.clone())
        );
        assert_eq!(pinned_signer(&pool, "me", "aa").await.expect("pin").as_deref(), Some("aa"));
        // The same requester again (re-delivery) is fine.
        assert!(
            record_delivery(&pool, &lock, "me", "inv", Some(&a), None, false, false, 1)
                .await
                .expect("again")
        );
        // Another requester: refused, nothing written.
        let b = binding("bb");
        assert!(
            !record_delivery(&pool, &lock, "me", "inv", Some(&b), None, false, false, 1)
                .await
                .expect("other")
        );
        assert_eq!(
            minted_invite(&pool, "me", "inv", 1).await.expect("read").expect("m").bound,
            Some(a.clone())
        );
        // Another signer for the pinned account: refused.
        let pin_other = Pin {
            account: "aa".into(),
            signer: "cc".into(),
        };
        assert!(
            !record_delivery(&pool, &lock, "me", "x", None, Some(&pin_other), false, false, 1)
                .await
                .expect("pin")
        );
        assert_eq!(pinned_signer(&pool, "me", "aa").await.expect("pin").as_deref(), Some("aa"));
        // Approve anyway moves both.
        assert!(
            record_delivery(&pool, &lock, "me", "inv", Some(&b), Some(&pin_other), true, false, 1)
                .await
                .expect("replace")
        );
        assert_eq!(minted_invite(&pool, "me", "inv", 1).await.expect("read").expect("m").bound, Some(b));
        assert_eq!(pinned_signer(&pool, "me", "aa").await.expect("pin").as_deref(), Some("cc"));
    }

    #[tokio::test]
    async fn a_delivery_whose_minted_record_is_gone_is_refused() {
        let pool = pool().await;
        let lock = tokio::sync::Mutex::new(());
        record_minted(&pool, "me", "inv", &drive(), None, 0).await.expect("record");
        let a = binding("aa");
        // Expired by the time the delivery records.
        assert!(
            !record_delivery(&pool, &lock, "me", "inv", Some(&a), None, false, true, MINTED_TTL_MS + 1)
                .await
                .expect("gone")
        );
        // Never minted here at all.
        assert!(
            !record_delivery(&pool, &lock, "me", "other", Some(&a), None, false, true, 1)
                .await
                .expect("never")
        );
        // Nothing was pinned on the way.
        let pin = Pin {
            account: "aa".into(),
            signer: "aa".into(),
        };
        assert!(
            !record_delivery(&pool, &lock, "me", "other", Some(&a), Some(&pin), false, true, 1)
                .await
                .expect("never")
        );
        assert!(pinned_signer(&pool, "me", "aa").await.expect("pin").is_none());
    }

    /// A store that cannot be written refuses the delivery: the caller seals
    /// nothing.
    #[tokio::test]
    async fn a_pin_that_cannot_be_written_is_an_error() {
        let pool = pool().await;
        let lock = tokio::sync::Mutex::new(());
        sqlx::query("DROP TABLE invite_signer_pins").execute(&pool).await.expect("drop");
        let pin = Pin {
            account: "aa".into(),
            signer: "aa".into(),
        };
        assert!(
            record_delivery(&pool, &lock, "me", "inv", None, Some(&pin), false, false, 1)
                .await
                .is_err()
        );
    }

    /// An unsigned key for an account pinned to a signer, or on an invitation
    /// delivered to someone else, reads as changed, not merely unsigned.
    #[test]
    fn a_changed_requester_is_reported_before_a_missing_signature() {
        let v = row_for("self", None);
        let unsigned = row_with(v.requester_ss58.as_deref().unwrap(), v.requester_pubkey.as_deref().unwrap(), None, None);
        let signer = hex::encode(account_key(OWNER).expect("decodes"));
        assert_eq!(
            approval_plan(&unsigned, &drive(), row_trust(&unsigned), None, Some(&signer), TOFU).state,
            SealState::KeyChanged
        );
        let other = row_for("delegated", None);
        let bound = MintedInvite {
            bound: row_binding(&other, row_trust(&other)),
            ..minted(None)
        };
        assert_eq!(
            approval_plan(&unsigned, &drive(), row_trust(&unsigned), Some(&bound), None, TOFU).state,
            SealState::KeyChanged
        );
    }

    /// Two deliveries racing for one invitation: only the first binds.
    #[tokio::test]
    async fn racing_deliveries_bind_only_the_first() {
        let pool = pool().await;
        let lock = std::sync::Arc::new(tokio::sync::Mutex::new(()));
        record_minted(&pool, "me", "inv", &drive(), None, 0).await.expect("record");
        let (a, b) = (binding("aa"), binding("bb"));
        let (ra, rb) = tokio::join!(
            record_delivery(&pool, &lock, "me", "inv", Some(&a), None, false, false, 1),
            record_delivery(&pool, &lock, "me", "inv", Some(&b), None, false, false, 1),
        );
        assert_ne!(ra.expect("a"), rb.expect("b"), "exactly one of them binds");
    }

    // =========================================================================
    // What a row offers
    // =========================================================================

    const ACCOUNT: &str = "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH";
    const FP: &str = "1a2b 3c4d 5e6f 7a8b";

    /// Every `awaiting_seal` row gets either a working Approve or a line
    /// saying why there is none; "Approve anyway" follows the state.
    #[test]
    fn every_state_offers_a_usable_approve_or_says_why_not() {
        for (state, stage, ack) in [
            (SealState::JoinsAutomatically, STAGE_JOINS_AUTOMATICALLY, false),
            (SealState::NeedsApproval, STAGE_NEEDS_APPROVAL, false),
            (SealState::KeyChanged, STAGE_NEEDS_APPROVAL, true),
            (SealState::WaitingForKey, STAGE_NEEDS_APPROVAL, true),
            (SealState::Unknown, STAGE_NEEDS_APPROVAL, true),
        ] {
            let view = approval_view(state, Some(ACCOUNT), Some(FP));
            assert!(view.approvable, "{state:?}");
            assert_eq!(view.stage, stage, "{state:?}");
            assert_eq!(view.needs_acknowledgement, ack, "{state:?}");
            assert_eq!(
                view.needs_acknowledgement,
                state.needs_acknowledgement(),
                "one rule with Approve's own gate"
            );
            assert_eq!(view.note.is_some(), ack, "{state:?}: a warning exactly when Approve anyway is asked");
            match &view.acknowledge_detail {
                Some(detail) => assert!(detail.contains(ACCOUNT) && detail.contains(FP), "{detail}"),
                None => assert!(!ack, "{state:?}"),
            }
            // Missing either half of what Approve must send back: no Approve, and a reason.
            for (r, f) in [(None, Some(FP)), (Some(ACCOUNT), None), (Some(ACCOUNT), Some("  "))] {
                let view = approval_view(state, r, f);
                assert!(!view.approvable, "{state:?}");
                assert_eq!(view.stage, STAGE_CANNOT_APPROVE);
                assert_eq!(view.note, Some(NOTE_NO_KEY_TO_SHOW));
            }
        }
        let view = approval_view(SealState::ScopeMismatch, Some(ACCOUNT), Some(FP));
        assert!(!view.approvable && !view.needs_acknowledgement);
        assert_eq!(view.note, Some(NOTE_SCOPE_MISMATCH));
        assert_eq!(view.stage, STAGE_CANNOT_APPROVE);
    }

    /// A store that cannot be read still gives the row a definite state, one
    /// whose Approve goes through "Approve anyway" (which Approve requires
    /// when it finds a state that needs it).
    #[tokio::test]
    async fn an_unreadable_store_still_gives_every_waiting_row_a_state() {
        let broken = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool"); // no tables: every read fails
        let mut rows = vec![row_for("delegated", None)];
        annotate_seal_states(&broken, "me", &drive(), &mut rows).await;
        assert_eq!(rows[0].seal_state, Some(SealState::Unknown));
        let approval = rows[0].approval.as_ref().expect("approval");
        assert!(approval.approvable && approval.needs_acknowledgement, "{approval:?}");
        assert!(rows[0].requester_key_fingerprint.is_some());
    }

    /// A waiting row with no requester: Rust says why it can't be approved.
    #[tokio::test]
    async fn a_waiting_row_with_no_requester_says_why_it_cannot_be_approved() {
        let pool = pool().await;
        let mut row = row_for("delegated", None);
        row.requester_ss58 = None;
        let mut rows = vec![row];
        annotate_seal_states(&pool, "me", &drive(), &mut rows).await;
        let approval = rows[0].approval.as_ref().expect("approval");
        assert!(!approval.approvable);
        assert_eq!(approval.note, Some(NOTE_NO_KEY_TO_SHOW));
    }

    /// The row fields the share dialog and Manage access draw from. A
    /// rename here leaves the panel with no Approve and no reason.
    #[test]
    fn approval_wire_keys_are_pinned() {
        let mut row = row_for("delegated", None);
        row.seal_state = Some(SealState::Unknown);
        row.approval = Some(approval_view(SealState::Unknown, Some(ACCOUNT), Some(FP)));
        let v = serde_json::to_value(&row).expect("serialize");
        assert_eq!(v["sealState"], "unknown");
        let a = v["approval"].as_object().expect("approval object");
        let mut keys: Vec<&str> = a.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["acknowledgeDetail", "approvable", "needsAcknowledgement", "note", "stage"]);
        assert_eq!(a["approvable"], true);
        assert_eq!(a["needsAcknowledgement"], true);
        assert_eq!(a["stage"], STAGE_NEEDS_APPROVAL);
        let quiet = serde_json::to_value(approval_view(SealState::NeedsApproval, Some(ACCOUNT), Some(FP))).expect("serialize");
        assert!(quiet.get("note").is_none() && quiet.get("acknowledgeDetail").is_none(), "{quiet}");
    }
}
