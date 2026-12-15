//! Persistent storage for share secrets: maps `share_token` to a
//! [`ShareSecret`], stored as a kind tag plus its bytes.
//!
//! Implements [`hcfs_client::client::share::ShareKeystore`] backed by the
//! desktop app's SQLite pool. The keystore is rebuilt on startup like
//! every other table (see `utils::schema::ensure_table_schema`) and
//! survives across app restarts so the user can still see filenames in
//! "My Shares" the next day.
//!
//! ## Accounts and sealing (F-32)
//!
//! Every row belongs to one account (`owner` = its `account_key`), and every
//! handle reads and writes only its own account's rows, so several accounts
//! can take turns on one computer and each keeps its keys.
//!
//! The database file itself is plain SQLite, so the secret bytes are sealed
//! per account: ChaCha20-Poly1305 under [`ShareSealKey`], derived from the
//! account's master sync mnemonic (`crypto::store::INFO_SHARE_KEYSTORE`),
//! with the table, owner, token and secret kind bound as associated data so a
//! row copied to another token, account or kind does not open. Sign-out
//! removes the mnemonic from this computer and drops the cached key, so a
//! signed-out account's keys stay unreadable until it signs in again.
//!
//! **A row that cannot be opened is never deleted, replaced or pruned by
//! automatic code** — not by `forget`, not by `put`, not by any listing.
//! Reads skip it (the listing shows no URL for it) or report it as an error,
//! never as absent. The one exception: `forget` on a handle opened without
//! the key (a locked Drive) deletes this account's own row, because every
//! forget follows this account revoking that link on the server. A key that
//! does not open a row never deletes it. Beyond that, only the explicit
//! [`remove_account_share_keys`] deletes: an account's rows, plus the
//! unowned rows whose share the server lists as that account's.
//!
//! Rows from before sealing (`sealed = 0`) are sealed the first time their
//! owner's key is available, in one transaction ([`seal_plaintext_rows`]),
//! and again on any read that meets one. Rows from before the `owner` column
//! that could not be attributed (`owner = ''`) are kept, readable by nobody,
//! until the server lists the share as one of an account's own
//! ([`SqliteShareKeystore::claim_listed`]).
//!
//! ## Async/sync bridge
//!
//! `ShareKeystore` is intentionally sync — hcfs-client wants to keep
//! WASM (IndexedDB) and native (sqlx) consumers symmetric without
//! forcing every caller into an async-trait dependency. Our pool is
//! async (`sqlx::sqlite::SqlitePool`), so each method routes its query
//! through `tokio::task::block_in_place` + `Handle::current().block_on`
//! — the documented pattern for running blocking work on a
//! multi-threaded tokio runtime.
//!
//! Verified at <https://docs.rs/tokio/latest/tokio/task/fn.block_in_place.html>:
//! `block_in_place` panics on a single-threaded runtime. Cargo.toml
//! enables tokio's `rt-multi-thread` feature and Tauri 2 commands run
//! on the multi-thread reactor, so the panic path is unreachable in
//! production. The unit tests below pin a multi-threaded flavor for
//! the same reason.

use crate::app_state::AppState;
use crate::error::AppError;
use hcfs_client::client::share::{ShareError, ShareKeystore, ShareSecret};
use sqlx::SqliteConnection;
use sqlx::sqlite::SqlitePool;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::Arc;
use tokio::runtime::Handle;
use tokio::task::block_in_place;
use tracing::warn;
use zeroize::Zeroizing;

/// The table names, as bound into each row's associated data.
pub(super) const TABLE_KEYSTORE: &str = "share_keystore";
pub(super) const TABLE_KEPT: &str = "share_file_link_key";
/// The "kind" bound into a kept `#s=` share key's associated data.
pub(super) const KIND_KEPT_SHARE_KEY: &str = "share_key";

/// A sealed row whose key is not this account's key here (a different
/// mnemonic, or damage). Reported, never read as absent.
const UNREADABLE: &str = "share key is sealed under a key this account does not have on this computer";
/// A write through a keystore opened without the account's key.
const LOCKED: &str = "share keystore is locked: this account's recovery phrase is not available here";

/// One account's key for sealing its share secrets at rest: HKDF-SHA256 over
/// its master mnemonic's seed, salted with the account id
/// (`crypto::store::derive_key` with `INFO_SHARE_KEYSTORE`). Cheap to clone;
/// the bytes are wiped when the last clone drops.
///
/// It also carries a check value for the phrase it came from (a hash keyed
/// by the key itself, so it says nothing without the key), so a cached key
/// can tell when the account's session phrase has since been replaced.
#[derive(Clone)]
pub struct ShareSealKey {
    key: Arc<Zeroizing<[u8; 32]>>,
    phrase_check: blake3::Hash,
}

impl std::fmt::Debug for ShareSealKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ShareSealKey(..)")
    }
}

impl ShareSealKey {
    /// `account_id`'s key, from its master sync mnemonic.
    ///
    /// # Errors
    ///
    /// [`AppError::Crypto`] when `master_mnemonic` is not a BIP-39 phrase.
    pub fn derive(master_mnemonic: &str, account_id: &str) -> Result<Self, AppError> {
        let key = crate::crypto::store::derive_key(master_mnemonic, account_id, crate::crypto::store::INFO_SHARE_KEYSTORE)?;
        let phrase_check = blake3::keyed_hash(&key, master_mnemonic.as_bytes());
        Ok(Self {
            key: Arc::new(key),
            phrase_check,
        })
    }

    /// Whether this key was derived from `master_mnemonic` (cheap: no seed
    /// derivation). `blake3::Hash` compares in constant time.
    fn derived_from(&self, master_mnemonic: &str) -> bool {
        blake3::keyed_hash(&self.key, master_mnemonic.as_bytes()) == self.phrase_check
    }

    pub(super) fn seal(&self, aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, ShareError> {
        crate::crypto::store::seal_bytes_with_aad(&self.key, plaintext, aad).map_err(|e| ShareError::Keystore(e.to_string()))
    }

    /// The plaintext, or `None` when the bytes do not open under this key
    /// and `aad`.
    pub(super) fn open(&self, aad: &[u8], sealed: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        crate::crypto::store::open_bytes_with_aad(&self.key, sealed, aad).ok()
    }
}

/// The associated data a row is sealed with: a domain tag, then table,
/// owner, token and kind, each length-prefixed so no two tuples encode alike.
pub(super) fn row_aad(table: &str, owner: &str, token: &str, kind: &str) -> Vec<u8> {
    let mut aad = b"hippius-share-keystore-v1".to_vec();
    for part in [table, owner, token, kind] {
        aad.extend_from_slice(&u32::try_from(part.len()).unwrap_or(u32::MAX).to_be_bytes());
        aad.extend_from_slice(part.as_bytes());
    }
    aad
}

/// SQLite-backed [`ShareKeystore`]. Cheap to clone — `SqlitePool`
/// is an `Arc` internally — so callers can stash a handle next to
/// their `HcfsClient` without worrying about lifetimes.
///
/// Every handle belongs to one account: it reads and writes only rows whose
/// `owner` is that account's `account_key`, sealed under that account's
/// [`ShareSealKey`], so a second account signed in on the same machine never
/// sees the first one's share keys (F-32).
#[derive(Clone, Debug)]
pub struct SqliteShareKeystore {
    pub(super) pool: SqlitePool,
    pub(super) owner: String,
    /// `None` while the account's mnemonic is not available here (a locked
    /// Drive): sealed rows then read as unreadable and nothing is written.
    pub(super) seal: Option<ShareSealKey>,
}

impl SqliteShareKeystore {
    /// Build `account_id`'s keystore over an already-initialised pool, with
    /// its sealing key. The `share_keystore` table must exist;
    /// `ensure_table_schema` creates it on every startup. App code gets one
    /// through [`keystore_for`], which resolves the key.
    pub fn for_account(pool: SqlitePool, account_id: &str, seal: ShareSealKey) -> Self {
        Self {
            pool,
            owner: crate::auth::account_key::account_key(account_id),
            seal: Some(seal),
        }
    }

    /// `account_id`'s keystore without its key: reads see only plaintext
    /// rows, sealed ones are skipped (never deleted), and every write is
    /// refused. What a listing uses while the Drive is locked here.
    pub fn locked(pool: SqlitePool, account_id: &str) -> Self {
        Self {
            pool,
            owner: crate::auth::account_key::account_key(account_id),
            seal: None,
        }
    }

    /// Whether this handle has the account's key (writes need it).
    pub fn is_unlocked(&self) -> bool {
        self.seal.is_some()
    }

    /// The key, or the refusal a write gets without it.
    fn seal_key(&self) -> Result<&ShareSealKey, ShareError> {
        self.seal.as_ref().ok_or_else(|| ShareError::Keystore(LOCKED.into()))
    }

    /// The plaintext of a sealed value, or `None` without the key or when it
    /// does not open under it.
    fn open_sealed(&self, aad: &[u8], sealed: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        self.seal.as_ref()?.open(aad, sealed)
    }

    fn aad(&self, token: &str, kind: &str) -> Vec<u8> {
        row_aad(TABLE_KEYSTORE, &self.owner, token, kind)
    }

    /// The secret a stored row holds: plaintext rows decode as they are,
    /// sealed rows only when they open under this account's key.
    fn open_row(&self, token: &str, kind: &str, bytes: Vec<u8>, sealed: bool) -> Result<ShareSecret, ShareError> {
        if !sealed {
            return decode_secret(kind, bytes);
        }
        let plain = self
            .open_sealed(&self.aad(token, kind), &bytes)
            .ok_or_else(|| ShareError::Keystore(UNREADABLE.into()))?;
        decode_secret(kind, plain.to_vec())
    }
}

/// The sealing key of `account_id`, from `AppState`'s cache, else derived
/// from its master mnemonic and cached. A first derivation in this sign-in
/// also seals the account's plaintext rows.
///
/// The cache is never trusted past the phrase it came from: when the
/// session phrase in memory is no longer the one the cached key was derived
/// from (an unlock or recovery installed another), the key is derived again,
/// so nothing is sealed under a key the next sign-in would not have. And a
/// key is cached only while `account_id` is still the signed-in account, so
/// a lookup that finishes after sign-out cannot put the key back.
///
/// # Errors
///
/// The mnemonic lookup's error when the phrase is not available here (an
/// OAuth account before unlock reads `NotReady(MasterMnemonicUnrecoverable)`,
/// the unlock prompt), or a poisoned lock. Never a panic.
pub async fn seal_key_for(state: &AppState, account_id: &str) -> Result<ShareSealKey, AppError> {
    let owner = crate::auth::account_key::account_key(account_id);
    let (signed_in, session_phrase): (bool, Option<Zeroizing<String>>) = {
        let auth = state.auth.lock()?;
        let signed_in = auth.substrate_address.as_deref() == Some(account_id);
        (signed_in, signed_in.then(|| auth.mnemonic.clone()).flatten())
    };
    // The key the cache held for a phrase since replaced: rows it sealed are
    // moved to the new key below, so none is stranded under a phrase this
    // account no longer uses. It stays cached until that move has landed:
    // it may be the only key that opens those rows, so a failed lookup or
    // move leaves it in place and the next call tries again.
    let mut replaced: Option<ShareSealKey> = None;
    {
        let keys = state.share_seal_keys.lock()?;
        if let Some(key) = keys.get(&owner).cloned() {
            match session_phrase.as_deref() {
                Some(phrase) if !key.derived_from(phrase) => {
                    replaced = Some(key);
                }
                // Only for the signed-in account: a key left cached for
                // another one is never handed out.
                _ if signed_in => return Ok(key),
                _ => {}
            }
        }
    }
    drop(session_phrase);
    let mnemonic = crate::sync::mnemonic::get_mnemonic_for_account(state, account_id).await?;
    let key = ShareSealKey::derive(&mnemonic, account_id)?;
    drop(mnemonic);
    let mut moved = true;
    if let Some(old) = &replaced {
        match reseal_rows(state.pool()?, &owner, old, &key).await {
            Ok(0) => {}
            Ok(n) => tracing::info!(rows = n, "moved this account's share keys to its current recovery phrase"),
            Err(e) => {
                warn!(error = %e, "could not move share keys to the current recovery phrase; retried on the next use");
                moved = false;
            }
        }
    }
    match seal_plaintext_rows(state.pool()?, account_id, &key).await {
        Ok(0) => {}
        Ok(n) => tracing::info!(rows = n, "sealed this account's share keys"),
        Err(e) => warn!(error = %e, "could not seal this account's share keys yet; retried on the next read"),
    }
    // Checked under the cache lock: `logout_full` clears the session before
    // it drops the cached key under this same lock, so either this insert
    // lands first and is dropped, or it sees the cleared session and skips.
    // Until the move lands the old key stays the cached one, so the next call
    // sees the phrase changed and moves the rows again; the new key is still
    // returned, and what it seals does not open under the old one, so a later
    // move leaves it as it is.
    let mut keys = state.share_seal_keys.lock()?;
    if moved && state.auth.lock()?.substrate_address.as_deref() == Some(account_id) {
        keys.insert(owner, key.clone());
    }
    Ok(key)
}

/// `account_id`'s keystore, with its key: what every path that writes (a
/// mint, a reshare, keeping a share key) opens, so a locked Drive refuses
/// before anything is created on the server.
///
/// # Errors
///
/// As [`seal_key_for`], or no database pool yet.
pub async fn keystore_for(state: &AppState, account_id: &str) -> Result<SqliteShareKeystore, AppError> {
    let seal = seal_key_for(state, account_id).await?;
    Ok(SqliteShareKeystore::for_account(state.pool()?.clone(), account_id, seal))
}

/// `account_id`'s keystore for reading: with its key when the mnemonic is
/// available, else [`SqliteShareKeystore::locked`], so a listing, a revoke
/// or an insights read degrades (no URL for a sealed row) instead of failing.
///
/// # Errors
///
/// Only when there is no database pool yet.
///
/// A locked answer is remembered for [`LOCKED_RECHECK`] while no session
/// phrase appears, so a listing or a per-link loop on a locked Drive does not
/// repeat the mnemonic lookup (and its logged fallback) for every call. A
/// phrase arriving (an unlock or a sign-in) is seen at once.
pub async fn keystore_for_reading(state: &AppState, account_id: &str) -> Result<SqliteShareKeystore, AppError> {
    let pool = state.pool()?.clone();
    let owner = crate::auth::account_key::account_key(account_id);
    let has_key_in_memory = state.share_seal_keys.lock().is_ok_and(|keys| keys.contains_key(&owner))
        || state
            .auth
            .lock()
            .is_ok_and(|auth| auth.substrate_address.as_deref() == Some(account_id) && auth.mnemonic.is_some());
    let recently_locked = state
        .share_seal_locked_at
        .lock()
        .is_ok_and(|at| at.get(&owner).is_some_and(|t| t.elapsed() < LOCKED_RECHECK));
    if !has_key_in_memory && recently_locked {
        return Ok(SqliteShareKeystore::locked(pool, account_id));
    }
    Ok(match seal_key_for(state, account_id).await {
        Ok(seal) => {
            if let Ok(mut at) = state.share_seal_locked_at.lock() {
                at.remove(&owner);
            }
            SqliteShareKeystore::for_account(pool, account_id, seal)
        }
        Err(e) => {
            tracing::debug!(error = %e, "share keystore opened without its key");
            if let Ok(mut at) = state.share_seal_locked_at.lock() {
                at.insert(owner, std::time::Instant::now());
            }
            SqliteShareKeystore::locked(pool, account_id)
        }
    })
}

/// How long [`keystore_for_reading`] trusts a locked answer before looking
/// for the account's phrase again (it may become readable on disk).
pub const LOCKED_RECHECK: std::time::Duration = std::time::Duration::from_mins(1);

/// Seal `account_id`'s plaintext rows while its key is still in hand: called
/// by sign-out before the session phrase is cleared. Rows from an older
/// install are otherwise sealed only when a keystore is opened, so an
/// account that signed in and out without opening one would leave them
/// readable after sign-out.
///
/// Only the key already in memory is used (the cached key, or one derived
/// from the session phrase): never a disk lookup, which could be slow or
/// prompt. Without either (a locked Drive) the rows stay as they are, since
/// nothing here can seal them. Best effort; a failure is logged.
pub async fn seal_plaintext_rows_before_sign_out(state: &AppState, account_id: &str) {
    seal_plaintext_rows_within(state, account_id, SIGN_OUT_MOVE_BUDGET).await;
}

/// [`seal_plaintext_rows_before_sign_out`] with its time limit: sign-out
/// never waits longer than `budget` on the database here. A timeout drops the
/// transaction, which rolls it back, and the rows stay as they were.
async fn seal_plaintext_rows_within(state: &AppState, account_id: &str, budget: std::time::Duration) {
    let owner = crate::auth::account_key::account_key(account_id);
    let key_in_memory = state.share_seal_keys.lock().is_ok_and(|keys| keys.contains_key(&owner))
        || state
            .auth
            .lock()
            .is_ok_and(|auth| auth.substrate_address.as_deref() == Some(account_id) && auth.mnemonic.is_some());
    if !key_in_memory {
        return;
    }
    let seal_now = async {
        // `seal_key_for` seals the plaintext rows when it derives the key;
        // with a cached key it does not, so seal here either way (idempotent).
        match seal_key_for(state, account_id).await {
            Ok(seal) => match state.pool() {
                Ok(pool) => {
                    if let Err(e) = seal_plaintext_rows(pool, account_id, &seal).await {
                        warn!(error = %e, "could not seal this account's share keys before sign-out");
                    }
                }
                Err(e) => warn!(error = %e, "no database to seal share keys before sign-out"),
            },
            Err(e) => warn!(error = %e, "no key to seal this account's share keys before sign-out"),
        }
    };
    if tokio::time::timeout(budget, seal_now).await.is_err() {
        warn!("sealing this account's share keys timed out before sign-out");
    }
}

/// How long sign-out waits for [`finish_share_key_move_before_sign_out`] and
/// for [`seal_plaintext_rows_before_sign_out`], each.
pub const SIGN_OUT_MOVE_BUDGET: std::time::Duration = std::time::Duration::from_secs(5);

/// Finish a move of share keys to the account's current phrase that is still
/// pending, before sign-out drops the cached key: called by `logout_full`
/// before it clears the session.
///
/// A move is pending when the cached key was not derived from the session
/// phrase in memory: [`seal_key_for`] keeps the old key cached until its rows
/// have moved, so a cached key that differs from the session phrase's key is
/// the marker. Once sign-out drops that key nothing can open the rows it
/// sealed, because the next sign-in loads only the current phrase. So one
/// more move is tried here, from memory only (no disk lookup), bounded by
/// [`SIGN_OUT_MOVE_BUDGET`]. Best effort: a failure or a timeout is logged
/// and sign-out goes on; the rows are left as they were, never deleted.
pub async fn finish_share_key_move_before_sign_out(state: &AppState, account_id: &str) {
    finish_share_key_move_within(state, account_id, SIGN_OUT_MOVE_BUDGET).await;
}

async fn finish_share_key_move_within(state: &AppState, account_id: &str, budget: std::time::Duration) {
    let owner = crate::auth::account_key::account_key(account_id);
    let session_phrase: Option<Zeroizing<String>> = match state.auth.lock() {
        Ok(auth) if auth.substrate_address.as_deref() == Some(account_id) => auth.mnemonic.clone(),
        Ok(_) => None,
        Err(e) => {
            warn!(error = %e, "auth state poisoned; share keys not checked before sign-out");
            return;
        }
    };
    let Some(phrase) = session_phrase else {
        return;
    };
    let old = match state.share_seal_keys.lock() {
        Ok(keys) => keys.get(&owner).cloned(),
        Err(e) => {
            warn!(error = %e, "share seal key cache poisoned; share keys not checked before sign-out");
            return;
        }
    };
    let Some(old) = old.filter(|key| !key.derived_from(&phrase)) else {
        return;
    };
    let new = match ShareSealKey::derive(&phrase, account_id) {
        Ok(key) => key,
        Err(e) => {
            warn!(error = %e, "could not move share keys to the current recovery phrase before sign-out");
            return;
        }
    };
    drop(phrase);
    let pool = match state.pool() {
        Ok(pool) => pool,
        Err(e) => {
            warn!(error = %e, "no database to move share keys before sign-out");
            return;
        }
    };
    // A timeout drops the transaction, which rolls it back: nothing half-moved.
    match tokio::time::timeout(budget, reseal_rows(pool, &owner, &old, &new)).await {
        Ok(Ok(n)) => {
            if n > 0 {
                tracing::info!(rows = n, "moved this account's share keys to its current recovery phrase before sign-out");
            }
            // The move landed, so the new key is the one to cache (as
            // `seal_key_for` would), for as long as the account is signed in.
            if let Ok(mut keys) = state.share_seal_keys.lock()
                && state.auth.lock().is_ok_and(|auth| auth.substrate_address.as_deref() == Some(account_id))
            {
                keys.insert(owner, new);
            }
        }
        Ok(Err(e)) => warn!(error = %e, "could not move share keys to the current recovery phrase before sign-out"),
        Err(_) => warn!("moving share keys to the current recovery phrase timed out before sign-out"),
    }
}

/// Forget `account_id`'s cached sealing key. Called by sign-out: the rows
/// stay, and open again once the account signs back in. A pending move to
/// the current phrase is finished first, by
/// [`finish_share_key_move_before_sign_out`].
pub fn forget_seal_key(state: &AppState, account_id: &str) {
    let owner = crate::auth::account_key::account_key(account_id);
    if let Ok(mut at) = state.share_seal_locked_at.lock() {
        at.remove(&owner);
    }
    match state.share_seal_keys.lock() {
        Ok(mut keys) => {
            keys.remove(&owner);
        }
        Err(e) => warn!(error = %e, "share seal key cache poisoned; key not dropped"),
    }
}

/// Seal every plaintext row of `account_id` in both tables, in one
/// transaction. Idempotent (a sealed row is never touched again), and a crash
/// part-way leaves every row as it was.
///
/// # Errors
///
/// A database failure; nothing is changed then.
pub async fn seal_plaintext_rows(pool: &SqlitePool, account_id: &str, seal: &ShareSealKey) -> Result<u64, ShareError> {
    let owner = crate::auth::account_key::account_key(account_id);
    seal_owner_rows(pool, &owner, seal).await
}

/// [`seal_plaintext_rows`] by `account_key`, for the kept-key table's reads.
pub(super) async fn seal_plaintext_rows_for_owner(pool: &SqlitePool, owner: &str, seal: &ShareSealKey) -> Result<u64, ShareError> {
    seal_owner_rows(pool, owner, seal).await
}

async fn seal_owner_rows(pool: &SqlitePool, owner: &str, seal: &ShareSealKey) -> Result<u64, ShareError> {
    let mut tx = pool.begin().await.map_err(map_db)?;
    let sealed = seal_plaintext_in(&mut tx, owner, seal).await?;
    tx.commit().await.map_err(map_db)?;
    Ok(sealed)
}

/// [`seal_plaintext_rows`] inside a caller's transaction. A plaintext row
/// that does not decode is left as it is.
async fn seal_plaintext_in(conn: &mut SqliteConnection, owner: &str, seal: &ShareSealKey) -> Result<u64, ShareError> {
    if owner.is_empty() {
        return Ok(0);
    }
    let mut sealed = 0;
    let rows: Vec<(String, String, Vec<u8>)> =
        sqlx::query_as("SELECT share_token, secret_kind, share_key FROM share_keystore WHERE owner = ? AND sealed = 0")
            .bind(owner)
            .fetch_all(&mut *conn)
            .await
            .map_err(map_db)?;
    for (token, kind, bytes) in rows {
        if decode_secret(&kind, bytes.clone()).is_err() {
            continue;
        }
        let ciphertext = seal.seal(&row_aad(TABLE_KEYSTORE, owner, &token, &kind), &bytes)?;
        sealed += sqlx::query("UPDATE share_keystore SET share_key = ?, sealed = 1 WHERE share_token = ? AND owner = ? AND sealed = 0")
            .bind(&ciphertext)
            .bind(&token)
            .bind(owner)
            .execute(&mut *conn)
            .await
            .map_err(map_db)?
            .rows_affected();
    }
    let kept: Vec<(String, Vec<u8>)> = sqlx::query_as("SELECT share_token, share_key FROM share_file_link_key WHERE owner = ? AND sealed = 0")
        .bind(owner)
        .fetch_all(&mut *conn)
        .await
        .map_err(map_db)?;
    for (token, bytes) in kept {
        if bytes.len() != 32 {
            continue;
        }
        let ciphertext = seal.seal(&row_aad(TABLE_KEPT, owner, &token, KIND_KEPT_SHARE_KEY), &bytes)?;
        sealed += sqlx::query("UPDATE share_file_link_key SET share_key = ?, sealed = 1 WHERE share_token = ? AND owner = ? AND sealed = 0")
            .bind(&ciphertext)
            .bind(&token)
            .bind(owner)
            .execute(&mut *conn)
            .await
            .map_err(map_db)?
            .rows_affected();
    }
    Ok(sealed)
}

/// Re-seal `owner`'s rows that open under `old` to `new`, in both tables, in
/// one transaction: the account's phrase was replaced in this session, and
/// what the old one sealed must open under the key every later sign-in
/// derives. A row that does not open under `old` is left exactly as it is.
///
/// # Errors
///
/// A database failure; nothing is changed then.
async fn reseal_rows(pool: &SqlitePool, owner: &str, old: &ShareSealKey, new: &ShareSealKey) -> Result<u64, ShareError> {
    if owner.is_empty() {
        return Ok(0);
    }
    let mut tx = pool.begin().await.map_err(map_db)?;
    let mut moved = 0;
    let rows: Vec<(String, String, Vec<u8>)> =
        sqlx::query_as("SELECT share_token, secret_kind, share_key FROM share_keystore WHERE owner = ? AND sealed = 1")
            .bind(owner)
            .fetch_all(&mut *tx)
            .await
            .map_err(map_db)?;
    for (token, kind, bytes) in rows {
        let aad = row_aad(TABLE_KEYSTORE, owner, &token, &kind);
        let Some(plain) = old.open(&aad, &bytes) else {
            continue;
        };
        let resealed = new.seal(&aad, &plain)?;
        moved += sqlx::query("UPDATE share_keystore SET share_key = ? WHERE share_token = ? AND owner = ? AND sealed = 1")
            .bind(&resealed)
            .bind(&token)
            .bind(owner)
            .execute(&mut *tx)
            .await
            .map_err(map_db)?
            .rows_affected();
    }
    let kept: Vec<(String, Vec<u8>)> = sqlx::query_as("SELECT share_token, share_key FROM share_file_link_key WHERE owner = ? AND sealed = 1")
        .bind(owner)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_db)?;
    for (token, bytes) in kept {
        let aad = row_aad(TABLE_KEPT, owner, &token, KIND_KEPT_SHARE_KEY);
        let Some(plain) = old.open(&aad, &bytes) else {
            continue;
        };
        let resealed = new.seal(&aad, &plain)?;
        moved += sqlx::query("UPDATE share_file_link_key SET share_key = ? WHERE share_token = ? AND owner = ? AND sealed = 1")
            .bind(&resealed)
            .bind(&token)
            .bind(owner)
            .execute(&mut *tx)
            .await
            .map_err(map_db)?
            .rows_affected();
    }
    tx.commit().await.map_err(map_db)?;
    Ok(moved)
}

/// The join key between a stored token and the server's listings: blake3
/// hex, as the folder-share listing speaks it (`folder_share_token_hash`).
pub fn share_token_hash(token: &str) -> String {
    hcfs_client::client::folder_share::folder_share_token_hash(token)
}

/// Which unowned tokens the server has confirmed as this account's own:
/// those whose hash is in `listed_hashes`, the hashes of the shares the
/// server listed for the signed-in account. Pure; nothing else is claimed.
pub(crate) fn claimable_tokens<S: std::hash::BuildHasher>(unowned: &[String], listed_hashes: &HashSet<String, S>) -> Vec<String> {
    unowned
        .iter()
        .filter(|token| listed_hashes.contains(&share_token_hash(token)))
        .cloned()
        .collect()
}

/// Give the account `owner` the rows from before the `owner` column
/// (`owner = ''`) whose shares the server lists as this account's own
/// (`listed_hashes`), in both tables, and seal them, in one transaction.
/// Returns how many keystore rows were claimed. Rows the server does not
/// list stay unowned.
///
/// # Errors
///
/// A database failure; nothing is changed then.
async fn claim_unowned(pool: &SqlitePool, owner: &str, seal: &ShareSealKey, listed_hashes: &HashSet<String>) -> Result<usize, ShareError> {
    if owner.is_empty() || listed_hashes.is_empty() {
        return Ok(0);
    }
    let mut tx = pool.begin().await.map_err(map_db)?;
    let unowned: Vec<String> = sqlx::query_scalar("SELECT share_token FROM share_keystore WHERE owner = ''")
        .fetch_all(&mut *tx)
        .await
        .map_err(map_db)?;
    let claimed = claimable_tokens(&unowned, listed_hashes);
    if claimed.is_empty() {
        return Ok(0);
    }
    for token in &claimed {
        for table in [TABLE_KEYSTORE, TABLE_KEPT] {
            sqlx::query(&format!("UPDATE {table} SET owner = ? WHERE share_token = ? AND owner = ''"))
                .bind(owner)
                .bind(token)
                .execute(&mut *tx)
                .await
                .map_err(map_db)?;
        }
    }
    seal_plaintext_in(&mut tx, owner, seal).await?;
    tx.commit().await.map_err(map_db)?;
    Ok(claimed.len())
}

/// Delete `account_id`'s share keys from this computer, both tables, plus
/// the unowned rows (from before the `owner` column) of shares the server
/// lists as this account's own (`listed_hashes`, by token hash, the same
/// evidence [`claim_unowned`] takes). Never another account's rows, never an
/// unowned row the server did not list. Only the explicit "remove this
/// account's share keys" action calls it.
///
/// # Errors
///
/// A database failure; nothing is deleted then.
pub async fn remove_account_share_keys<S: std::hash::BuildHasher>(
    pool: &SqlitePool,
    account_id: &str,
    listed_hashes: &HashSet<String, S>,
) -> Result<u64, sqlx::Error> {
    let owner = crate::auth::account_key::account_key(account_id);
    if owner.is_empty() {
        return Ok(0);
    }
    let mut tx = pool.begin().await?;
    let mut removed = 0;
    for table in [TABLE_KEPT, TABLE_KEYSTORE] {
        removed += sqlx::query(&format!("DELETE FROM {table} WHERE owner = ?"))
            .bind(&owner)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    }
    if !listed_hashes.is_empty() {
        // A kept `#s=` key can exist without its keystore row, so both
        // tables' unowned tokens are matched, each on its own.
        for table in [TABLE_KEPT, TABLE_KEYSTORE] {
            let unowned: Vec<String> = sqlx::query_scalar(&format!("SELECT share_token FROM {table} WHERE owner = ''"))
                .fetch_all(&mut *tx)
                .await?;
            for token in claimable_tokens(&unowned, listed_hashes) {
                removed += sqlx::query(&format!("DELETE FROM {table} WHERE share_token = ? AND owner = ''"))
                    .bind(&token)
                    .execute(&mut *tx)
                    .await?
                    .rows_affected();
            }
        }
    }
    tx.commit().await?;
    Ok(removed)
}

/// Does this computer still hold share keys from before the `owner` column
/// (`owner = ''`) in either table? Such a row belongs to whichever account
/// the server lists its share under, so removing an account's keys has to
/// ask the server first.
///
/// # Errors
///
/// A database failure.
pub async fn has_unowned_share_keys(pool: &SqlitePool) -> Result<bool, sqlx::Error> {
    for table in [TABLE_KEPT, TABLE_KEYSTORE] {
        let found: Option<i64> = sqlx::query_scalar(&format!("SELECT 1 FROM {table} WHERE owner = '' LIMIT 1"))
            .fetch_optional(pool)
            .await?;
        if found.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Run `fut` to completion from a sync context that lives inside a
/// tokio runtime. See module docs for the runtime-flavor contract.
fn run_sync<F: Future>(fut: F) -> F::Output {
    block_in_place(|| Handle::current().block_on(fut))
}

/// Map any sqlx-side failure into the `ShareError::Keystore` variant
/// the trait surfaces. We don't try to classify further — the caller
/// (hcfs-client) treats every keystore failure the same way.
fn map_db<E: std::fmt::Display>(e: E) -> ShareError {
    ShareError::Keystore(format!("sqlite: {e}"))
}

/// Column value for a public row. A `ShareSecret` variant is persisted as
/// this discriminator plus its bytes, so a private blob can never be read
/// back as a raw key (which would rebuild a password-free URL).
const KIND_PUBLIC: &str = "public";
/// Column value for a password-protected row.
const KIND_PRIVATE: &str = "private";
/// Column value for a link-secret folder link (`#s=`): the 32-byte link
/// secret. Its own kind, never `public`, so a link secret can never be read
/// back as a drive key and rebuilt into a `#k=` URL that opens nothing.
const KIND_FOLDER_LINK: &str = "folder_link";
/// Column value for a password-protected link-secret folder link (`#sp=`):
/// the link secret wrapped under the password.
const KIND_FOLDER_LINK_PRIVATE: &str = "folder_link_private";
/// Column value for a link-secret file link (`#s=` on `/share/`): the 32-byte
/// link secret. Its own kind, never `public` or `folder_link`: read back as
/// a share key it would rebuild a `#k=` URL that opens nothing, and read back
/// as a folder link secret it would reach a folder path (hcfs#1253).
pub(super) const KIND_FILE_LINK: &str = "file_link";
/// Column value for a password-protected link-secret file link (`#sp=`): the
/// link secret wrapped under the password.
const KIND_FILE_LINK_PRIVATE: &str = "file_link_private";

/// The 32-byte payload of a `public`, `folder_link` or `file_link` row.
fn key_bytes(kind: &str, bytes: &[u8]) -> Result<[u8; 32], ShareError> {
    bytes
        .try_into()
        .map_err(|_| ShareError::Keystore(format!("share_keystore {kind} row has invalid key length {}", bytes.len())))
}

/// Rebuild a [`ShareSecret`] from a stored `(secret_kind, share_key)` pair,
/// the bytes already opened when the row was sealed.
///
/// A row whose kind and payload disagree is a hard error rather than a
/// best-effort coercion: silently treating an unreadable private row as
/// public is exactly the failure this type exists to prevent.
fn decode_secret(kind: &str, bytes: Vec<u8>) -> Result<ShareSecret, ShareError> {
    match kind {
        KIND_PUBLIC => {
            // We don't try to zeroize the heap blob: the secret leaves here
            // inside a `ShareSecret`, which hcfs-client owns and does not
            // zeroize either. At rest the bytes are sealed under the
            // account's key (see the module docs); the plain SQLite file is
            // not a trust boundary.
            Ok(ShareSecret::Public(key_bytes(kind, &bytes)?))
        }
        KIND_PRIVATE => Ok(ShareSecret::Private(bytes)),
        KIND_FOLDER_LINK => Ok(ShareSecret::FolderLink(key_bytes(kind, &bytes)?)),
        KIND_FOLDER_LINK_PRIVATE => Ok(ShareSecret::FolderLinkPrivate(bytes)),
        KIND_FILE_LINK => Ok(ShareSecret::FileLink(key_bytes(kind, &bytes)?)),
        KIND_FILE_LINK_PRIVATE => Ok(ShareSecret::FileLinkPrivate(bytes)),
        other => Err(ShareError::Keystore(format!("share_keystore row has unknown secret_kind {other:?}"))),
    }
}

/// Whether a handle may delete `owner`'s sealed row whose bytes are
/// `opens` under its key: always when the key opens it; never under a key
/// that does not (another phrase, or damage: it may be the only copy); and
/// without a key (a locked Drive) only the account's own row, which only
/// `forget` reaches, after this account revoked the link on the server or
/// abandoned its own unfinished one. A row of another account or of none
/// (`owner = ''`) is never reached by a handle's queries at all.
fn may_delete_sealed(owner: &str, seal: Option<&ShareSealKey>, opens: impl FnOnce(&ShareSealKey) -> bool) -> bool {
    match seal {
        Some(seal) => opens(seal),
        None => !owner.is_empty(),
    }
}

/// Delete `owner`'s kept `#s=` share key for `token`, unless it is sealed
/// under a key that does not open it ([`may_delete_sealed`]): that row is kept.
async fn delete_kept_key(conn: &mut SqliteConnection, owner: &str, token: &str, seal: Option<&ShareSealKey>) -> Result<(), ShareError> {
    let row: Option<(Vec<u8>, bool)> = sqlx::query_as("SELECT share_key, sealed FROM share_file_link_key WHERE share_token = ? AND owner = ?")
        .bind(token)
        .bind(owner)
        .fetch_optional(&mut *conn)
        .await
        .map_err(map_db)?;
    let Some((bytes, sealed)) = row else {
        return Ok(());
    };
    if sealed
        && !may_delete_sealed(owner, seal, |seal| {
            seal.open(&row_aad(TABLE_KEPT, owner, token, KIND_KEPT_SHARE_KEY), &bytes).is_some()
        })
    {
        warn!("a kept share key that does not open here was left in place");
        return Ok(());
    }
    sqlx::query("DELETE FROM share_file_link_key WHERE share_token = ? AND owner = ?")
        .bind(token)
        .bind(owner)
        .execute(&mut *conn)
        .await
        .map_err(map_db)?;
    Ok(())
}

impl ShareKeystore for SqliteShareKeystore {
    fn put(&self, token: &str, secret: &ShareSecret) -> Result<(), ShareError> {
        let this = self.clone();
        let token = token.to_owned();
        // sqlx needs owned data whose lifetime spans the await, so we copy
        // into a buffer wiped when this call ends.
        let (kind, bytes): (&str, Zeroizing<Vec<u8>>) = match secret {
            ShareSecret::Public(key) => (KIND_PUBLIC, Zeroizing::new(key.to_vec())),
            ShareSecret::Private(blob) => (KIND_PRIVATE, Zeroizing::new(blob.clone())),
            ShareSecret::FolderLink(secret) => (KIND_FOLDER_LINK, Zeroizing::new(secret.to_vec())),
            ShareSecret::FolderLinkPrivate(blob) => (KIND_FOLDER_LINK_PRIVATE, Zeroizing::new(blob.clone())),
            ShareSecret::FileLink(secret) => (KIND_FILE_LINK, Zeroizing::new(secret.to_vec())),
            ShareSecret::FileLinkPrivate(blob) => (KIND_FILE_LINK_PRIVATE, Zeroizing::new(blob.clone())),
        };
        let sealed = this.seal_key()?.seal(&this.aad(&token, kind), &bytes)?;
        run_sync(async move {
            // One transaction: a new secret and the end of the old one's
            // opened share key (`shares::file_link_key`) land together. A share
            // key opened under the previous secret belongs to that secret only.
            let mut tx = this.pool.begin().await.map_err(map_db)?;
            let existing: Option<(String, String, Vec<u8>, bool)> =
                sqlx::query_as("SELECT owner, secret_kind, share_key, sealed FROM share_keystore WHERE share_token = ?")
                    .bind(&token)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(map_db)?;
            if let Some((row_owner, row_kind, row_bytes, row_sealed)) = existing {
                // A token held by another account (or by nobody yet) is never
                // overwritten or taken over.
                if row_owner != this.owner {
                    return Err(ShareError::Keystore("share_keystore: token belongs to another account".into()));
                }
                // Never replace what cannot be read: it may be the only copy.
                if row_sealed && this.open_sealed(&this.aad(&token, &row_kind), &row_bytes).is_none() {
                    return Err(ShareError::Keystore(format!("share_keystore: not replaced, {UNREADABLE}")));
                }
            }
            sqlx::query(
                "INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) \
                 VALUES (?, ?, ?, ?, 1) \
                 ON CONFLICT(share_token) DO UPDATE SET \
                     secret_kind = excluded.secret_kind, \
                     share_key   = excluded.share_key, \
                     sealed      = 1 \
                 WHERE share_keystore.owner = excluded.owner",
            )
            .bind(&token)
            .bind(&this.owner)
            .bind(kind)
            .bind(&sealed)
            .execute(&mut *tx)
            .await
            .map_err(map_db)?;
            delete_kept_key(&mut tx, &this.owner, &token, this.seal.as_ref()).await?;
            tx.commit().await.map_err(map_db)
        })
    }

    fn get(&self, token: &str) -> Result<Option<ShareSecret>, ShareError> {
        let this = self.clone();
        let token = token.to_owned();
        run_sync(async move {
            let row: Option<(String, Vec<u8>, bool)> =
                sqlx::query_as("SELECT secret_kind, share_key, sealed FROM share_keystore WHERE share_token = ? AND owner = ?")
                    .bind(&token)
                    .bind(&this.owner)
                    .fetch_optional(&this.pool)
                    .await
                    .map_err(map_db)?;
            let Some((kind, bytes, sealed)) = row else {
                return Ok(None);
            };
            let secret = this.open_row(&token, &kind, bytes, sealed)?;
            if !sealed {
                this.seal_plaintext_now().await;
            }
            Ok(Some(secret))
        })
    }

    /// Forget `token`'s secret and kept share key. A row sealed under a key
    /// that does not open it is left in place (and reported as done):
    /// forgetting is never a way to lose a key another phrase may still read.
    /// Without a key (a locked Drive) this account's own row is deleted: every
    /// caller forgets only after this account revoked the link on the server
    /// (or abandoned its own unfinished mint), so the key has no use left, and
    /// keeping it would leave a dead link's key on disk for good.
    fn forget(&self, token: &str) -> Result<(), ShareError> {
        let this = self.clone();
        let token = token.to_owned();
        run_sync(async move {
            let mut tx = this.pool.begin().await.map_err(map_db)?;
            let row: Option<(String, Vec<u8>, bool)> =
                sqlx::query_as("SELECT secret_kind, share_key, sealed FROM share_keystore WHERE share_token = ? AND owner = ?")
                    .bind(&token)
                    .bind(&this.owner)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(map_db)?;
            if let Some((kind, bytes, sealed)) = row {
                if sealed
                    && !may_delete_sealed(&this.owner, this.seal.as_ref(), |seal| {
                        seal.open(&this.aad(&token, &kind), &bytes).is_some()
                    })
                {
                    warn!("a share key that does not open here was not forgotten");
                    return Ok(());
                }
                sqlx::query("DELETE FROM share_keystore WHERE share_token = ? AND owner = ?")
                    .bind(&token)
                    .bind(&this.owner)
                    .execute(&mut *tx)
                    .await
                    .map_err(map_db)?;
            }
            delete_kept_key(&mut tx, &this.owner, &token, this.seal.as_ref()).await?;
            tx.commit().await.map_err(map_db)
        })
    }
}

impl SqliteShareKeystore {
    /// Seal this account's plaintext rows after a read met one. A failure is
    /// only logged: the read already has its answer, and the next one retries.
    async fn seal_plaintext_now(&self) {
        let Some(seal) = &self.seal else {
            return;
        };
        if let Err(e) = seal_owner_rows(&self.pool, &self.owner, seal).await {
            warn!(error = %e, "could not seal plaintext share keys on read");
        }
    }

    /// Batched key lookup keyed by `share_token`.
    ///
    /// `ShareKeystore::get` is called once per row by hcfs-client (to
    /// decrypt filenames) AND once per row by `hcfs_list_shares` (to
    /// rebuild the share URL). For a "My Shares" page with N shares,
    /// the per-row `get` path issues 2·N sequential `block_in_place`
    /// round-trips, each acquiring a fresh sqlx connection from a
    /// pool with a small fixed cap. Halve that to N + 1 by issuing one
    /// `WHERE share_token IN (...)` query for the whole page.
    ///
    /// Rows that cannot be read (sealed under a key this account does not
    /// have here, or a mis-sized payload or unknown `secret_kind` the CHECKs
    /// should already have prevented) are skipped here — the per-row
    /// [`ShareKeystore::get`] surfaces them as a `Keystore` error, but during
    /// a list-many we'd rather leave one row's URL unbuildable than fail the
    /// whole page. Skipping is safe in the direction that matters: a dropped
    /// row renders as "key not on this device", never as a public link to a
    /// private share, and nothing deletes or replaces it for being skipped.
    pub fn get_many(&self, tokens: &[&str]) -> Result<HashMap<String, ShareSecret>, ShareError> {
        if tokens.is_empty() {
            return Ok(HashMap::new());
        }
        let this = self.clone();
        let owned: Vec<String> = tokens.iter().map(|s| (*s).to_string()).collect();
        run_sync(async move {
            // sqlx 0.8 doesn't expand a `Vec<T>` into an IN-list, so we
            // materialise placeholders by hand. The placeholder count is
            // bounded by the number of active shares the server returned,
            // which has its own upstream cap, so we stay well below
            // SQLite's 999-param ceiling without an explicit guard.
            let placeholders = vec!["?"; owned.len()].join(", ");
            let sql = format!(
                "SELECT share_token, secret_kind, share_key, sealed FROM share_keystore \
                 WHERE owner = ? AND share_token IN ({placeholders})"
            );
            let mut q = sqlx::query_as::<_, (String, String, Vec<u8>, bool)>(&sql).bind(&this.owner);
            for t in &owned {
                q = q.bind(t);
            }
            let rows = q.fetch_all(&this.pool).await.map_err(map_db)?;
            Ok(this.open_rows(rows).await.into_iter().collect())
        })
    }

    /// Every readable stored secret, keyed by its plaintext token.
    ///
    /// Exists for the folder-share listing: the server returns only
    /// `token_hash` (blake3 hex) per row and never echoes a folder-share
    /// token after create, so matching listing rows to locally held tokens
    /// means hashing every stored token — there is no reverse lookup to
    /// batch on. The table holds one row per share this device minted, so
    /// the full scan is a page-sized read. File-share and folder-share
    /// tokens share this table; a file token's hash simply never appears
    /// in the folder listing, so scanning both kinds is harmless.
    ///
    /// Unreadable rows are skipped with the same safe-direction rationale
    /// as [`Self::get_many`]: a dropped row renders as "minted elsewhere",
    /// never as a public link to a private share.
    pub fn all_entries(&self) -> Result<Vec<(String, ShareSecret)>, ShareError> {
        let this = self.clone();
        run_sync(async move {
            let rows = sqlx::query_as::<_, (String, String, Vec<u8>, bool)>(
                "SELECT share_token, secret_kind, share_key, sealed FROM share_keystore WHERE owner = ?",
            )
            .bind(&this.owner)
            .fetch_all(&this.pool)
            .await
            .map_err(map_db)?;
            Ok(this.open_rows(rows).await)
        })
    }

    /// The readable rows of a scan, sealing any plaintext one afterwards.
    async fn open_rows(&self, rows: Vec<(String, String, Vec<u8>, bool)>) -> Vec<(String, ShareSecret)> {
        let mut plaintext_seen = false;
        let mut unreadable = 0usize;
        let mut opened = Vec::with_capacity(rows.len());
        for (token, kind, bytes, sealed) in rows {
            plaintext_seen |= !sealed;
            match self.open_row(&token, &kind, bytes, sealed) {
                Ok(secret) => opened.push((token, secret)),
                Err(_) => unreadable += 1,
            }
        }
        // Locked, every sealed row is skipped and that is expected (the
        // unlock brings them back); a per-link loop would otherwise log this
        // once per call. Only a key that fails to open a row is worth a warn.
        if unreadable > 0 && self.seal.is_some() {
            warn!(rows = unreadable, "share keys that do not open here were skipped");
        }
        if plaintext_seen {
            self.seal_plaintext_now().await;
        }
        opened
    }
}

impl SqliteShareKeystore {
    /// Claim the unowned rows (from before the `owner` column) of shares the
    /// server just listed for this account, by token hash
    /// ([`claim_unowned`]). Best effort and only with the key: a failure is
    /// logged and the rows stay unowned for the next listing.
    pub(crate) async fn claim_listed(&self, listed_hashes: &HashSet<String>) {
        let Some(seal) = &self.seal else {
            return;
        };
        match claim_unowned(&self.pool, &self.owner, seal, listed_hashes).await {
            Ok(0) => {}
            Ok(rows) => tracing::info!(rows, "claimed share keys the server lists as this account's"),
            Err(e) => warn!(error = %e, "could not claim unowned share keys"),
        }
    }
}

/// Every token hash a file listing names, for [`SqliteShareKeystore::claim_listed`].
pub fn hashes_of<'a>(tokens: impl IntoIterator<Item = &'a str>) -> HashSet<String> {
    tokens.into_iter().map(share_token_hash).collect()
}

/// A test account's key, from the fixed test mnemonic.
#[cfg(test)]
pub(crate) fn test_seal(account_id: &str) -> ShareSealKey {
    ShareSealKey::derive(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        account_id,
    )
    .expect("test seal key")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shares::file_link_key::FileLinkKeys;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use std::str::FromStr;
    use tempfile::TempDir;
    use zeroize::Zeroizing;
    /// The account every keystore handle in these tests belongs to.
    const TEST_ACCOUNT: &str = "5TestShareKeystoreAccount";

    /// `account`'s keystore, with its key from the test mnemonic.
    fn ks(pool: SqlitePool, account: &str) -> SqliteShareKeystore {
        SqliteShareKeystore::for_account(pool, account, super::test_seal(account))
    }

    /// `account`'s kept `#s=` share keys.
    fn kept(pool: SqlitePool, account: &str) -> FileLinkKeys {
        FileLinkKeys::for_keystore(&ks(pool, account))
    }

    /// Build a tempfile-backed pool so `block_in_place + block_on` cannot
    /// race the in-memory connection lifecycle. `:memory:` URLs give each
    /// sqlx connection its own DB unless `cache=shared`, and the pool may
    /// cycle the connection across `block_on` boundaries — using a real
    /// file removes the ambiguity and matches how the desktop runs in
    /// production.
    async fn fresh_pool() -> (TempDir, SqlitePool) {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("test.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        (dir, pool)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn put_get_roundtrip() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let secret = ShareSecret::Public([42u8; 32]);
        ks.put("tok-1", &secret).expect("put");
        assert_eq!(ks.get("tok-1").expect("get"), Some(secret));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn get_missing_returns_none() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        assert_eq!(ks.get("nope").expect("get"), None);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn put_replaces_existing_key() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let k1 = ShareSecret::Public([1u8; 32]);
        let k2 = ShareSecret::Public([2u8; 32]);
        ks.put("tok", &k1).expect("put-1");
        ks.put("tok", &k2).expect("put-2");
        assert_eq!(ks.get("tok").expect("get"), Some(k2));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn forget_removes_row_and_is_idempotent() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        ks.put("tok", &ShareSecret::Public([7u8; 32])).expect("put");
        ks.forget("tok").expect("forget");
        assert_eq!(ks.get("tok").expect("get"), None);
        ks.forget("tok").expect("forget-twice");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn get_many_returns_only_known_tokens() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let k1 = ShareSecret::Public([1u8; 32]);
        let k3 = ShareSecret::Public([3u8; 32]);
        ks.put("tok-1", &k1).expect("put-1");
        ks.put("tok-3", &k3).expect("put-3");
        let map = ks.get_many(&["tok-1", "tok-2", "tok-3"]).expect("get_many");
        assert_eq!(map.get("tok-1"), Some(&k1));
        assert_eq!(map.get("tok-3"), Some(&k3));
        assert!(!map.contains_key("tok-2"), "missing tokens must not appear in the map");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn all_entries_returns_every_row_with_its_kind() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let public = ShareSecret::Public([1u8; 32]);
        let private = ShareSecret::Private(vec![2u8; 89]);
        ks.put("tok-pub", &public).expect("put public");
        ks.put("tok-priv", &private).expect("put private");

        let mut entries = ks.all_entries().expect("all_entries");
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(entries, vec![("tok-priv".to_string(), private), ("tok-pub".to_string(), public)]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn all_entries_on_an_empty_table_is_empty() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        assert!(ks.all_entries().expect("all_entries").is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn get_many_with_empty_input_avoids_db_round_trip() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        // Empty input must not build a `WHERE share_token IN ()` query
        // — that's invalid SQL. The early-return path is the contract.
        let map = ks.get_many(&[]).expect("get_many empty");
        assert!(map.is_empty());
    }

    /// The DB-level length CHECK is the last line of defence against a
    /// programming error that would otherwise surface as a confusing AEAD
    /// failure several layers up.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn db_check_rejects_wrong_length_key() {
        let (_dir, pool) = fresh_pool().await;
        let bad: Vec<u8> = vec![0u8; 31];
        let res = sqlx::query("INSERT INTO share_keystore (share_token, secret_kind, share_key) VALUES (?, 'public', ?)")
            .bind("tok")
            .bind(&bad)
            .execute(&pool)
            .await;
        assert!(res.is_err(), "DB CHECK should reject 31-byte key, got: {res:?}");
    }

    /// A wrapped blob is longer than 32 bytes, so the public-row CHECK must
    /// not apply to it — otherwise password-protected shares could not be
    /// persisted at all.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn private_secret_round_trips_and_keeps_its_kind() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        // 89 bytes: the real wrapped-blob framing (1 + 16 + 24 + 32 + 16).
        let blob: Vec<u8> = (0..89u8).collect();
        let secret = ShareSecret::Private(blob);

        ks.put("tok-private", &secret).expect("put private");
        let read_back = ks.get("tok-private").expect("get").expect("row present");
        assert_eq!(read_back, secret);
        assert!(
            read_back.is_private(),
            "a private secret must never read back as public — that is what would \
             let a caller rebuild a password-free URL",
        );
    }

    /// Overwriting a token must replace the *kind* too, not just the bytes.
    /// A stale `secret_kind` would misinterpret the new payload.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn put_replaces_kind_as_well_as_bytes() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let blob: Vec<u8> = vec![9u8; 89];

        ks.put("tok", &ShareSecret::Public([1u8; 32])).expect("put public");
        ks.put("tok", &ShareSecret::Private(blob.clone())).expect("put private");
        assert_eq!(ks.get("tok").expect("get"), Some(ShareSecret::Private(blob)));

        ks.put("tok", &ShareSecret::Public([2u8; 32])).expect("put public again");
        assert_eq!(ks.get("tok").expect("get"), Some(ShareSecret::Public([2u8; 32])));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn get_many_preserves_the_secret_kind_per_row() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let public = ShareSecret::Public([1u8; 32]);
        let private = ShareSecret::Private(vec![2u8; 89]);
        ks.put("pub", &public).expect("put public");
        ks.put("priv", &private).expect("put private");

        let map = ks.get_many(&["pub", "priv"]).expect("get_many");
        assert_eq!(map.get("pub"), Some(&public));
        assert_eq!(map.get("priv"), Some(&private));
    }

    /// An unrecognised `secret_kind` must be an error, not a silent
    /// fallback to public — coercing an unknown row to a raw key is exactly
    /// the mistake the discriminator exists to prevent.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn unknown_secret_kind_is_an_error_not_a_public_fallback() {
        assert!(decode_secret("public", vec![0u8; 32]).is_ok());
        assert!(decode_secret("private", vec![0u8; 89]).is_ok());

        let err = decode_secret("something-else", vec![0u8; 32]).unwrap_err();
        assert!(
            matches!(err, ShareError::Keystore(_)),
            "unknown kind must surface as a keystore error, got {err:?}",
        );
    }

    /// Upgrading an install created before `secret_kind` existed must keep
    /// every stored key readable. The old table had a
    /// `CHECK (length(share_key) = 32)` that SQLite cannot drop in place, so
    /// this exercises the rebuild-and-copy path in `ensure_share_keystore`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn legacy_rows_survive_the_secret_kind_migration() {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("legacy.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");

        // Recreate the pre-migration table verbatim and seed a row.
        sqlx::query(
            "CREATE TABLE share_keystore (
                share_token TEXT PRIMARY KEY,
                share_key BLOB NOT NULL CHECK (length(share_key) = 32),
                created_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&pool)
        .await
        .expect("legacy table");
        sqlx::query("INSERT INTO share_keystore (share_token, share_key) VALUES ('legacy', ?)")
            .bind(vec![5u8; 32])
            .execute(&pool)
            .await
            .expect("seed legacy row");

        crate::utils::schema::ensure_table_schema(&pool).await.expect("migrate");
        adopt_unowned(&pool).await;

        let ks = ks(pool.clone(), TEST_ACCOUNT);
        assert_eq!(
            ks.get("legacy").expect("get"),
            Some(ShareSecret::Public([5u8; 32])),
            "a legacy row must survive as a public secret",
        );

        // And the rebuilt table must now accept a wrapped blob, which the
        // old CHECK would have rejected.
        ks.put("new-private", &ShareSecret::Private(vec![7u8; 89]))
            .expect("private put must work after migration");
        ks.put("new-file-link", &ShareSecret::FileLink([8u8; 32]))
            .expect("a file link must fit after migration");
        ks.put("new-file-link-p", &ShareSecret::FileLinkPrivate(vec![9u8; 89]))
            .expect("a private file link must fit after migration");
    }

    /// A link-secret folder link keeps its own kind, so it can never be read
    /// back as `Public` and rebuilt into a `#k=` link carrying the secret.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn folder_link_secrets_round_trip_and_keep_their_kind() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let public = ShareSecret::FolderLink([4u8; 32]);
        let private = ShareSecret::FolderLinkPrivate(vec![5u8; 89]);
        ks.put("s", &public).expect("put folder link");
        ks.put("sp", &private).expect("put private folder link");

        assert_eq!(ks.get("s").expect("get"), Some(public.clone()));
        assert_eq!(ks.get("sp").expect("get"), Some(private.clone()));
        let many = ks.get_many(&["s", "sp"]).expect("get_many");
        assert_eq!(many.get("s"), Some(&public));
        assert_eq!(many.get("sp"), Some(&private));

        // Same bytes under the legacy kind would be a different secret.
        ks.put("s", &ShareSecret::Public([4u8; 32])).expect("put public");
        assert_eq!(ks.get("s").expect("get"), Some(ShareSecret::Public([4u8; 32])));
    }

    #[test]
    fn decode_secret_reads_each_folder_link_kind() {
        assert_eq!(
            decode_secret("folder_link", vec![1u8; 32]).expect("32"),
            ShareSecret::FolderLink([1u8; 32])
        );
        assert_eq!(
            decode_secret("folder_link_private", vec![1u8; 89]).expect("89"),
            ShareSecret::FolderLinkPrivate(vec![1u8; 89])
        );
        assert!(decode_secret("folder_link", vec![1u8; 31]).is_err(), "a link secret is exactly 32 bytes");
    }

    /// A row as a previous release's `put` wrote it, into whatever table is
    /// there. Not `put` itself: the previous release's CHECK refuses the new
    /// kinds, and its schema has no `share_file_link_key` table.
    async fn seed_row(pool: &SqlitePool, token: &str, kind: &str, bytes: &[u8]) -> Result<(), sqlx::Error> {
        sqlx::query("INSERT INTO share_keystore (share_token, secret_kind, share_key) VALUES (?, ?, ?)")
            .bind(token)
            .bind(kind)
            .bind(bytes)
            .execute(pool)
            .await
            .map(|_| ())
    }

    /// Upgrading an install whose CHECK names only `public` / `private` must
    /// keep every row and its kind, and then take the folder-link kinds.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_install_from_before_link_secrets_keeps_its_rows() {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("pre-link-secret.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");

        // The table exactly as the previous release created it.
        sqlx::query(
            "CREATE TABLE share_keystore (
                share_token TEXT PRIMARY KEY,
                secret_kind TEXT NOT NULL DEFAULT 'public'
                            CHECK (secret_kind IN ('public', 'private')),
                share_key BLOB NOT NULL,
                created_at INTEGER NOT NULL DEFAULT (unixepoch()),
                CHECK (
                    (secret_kind = 'public'  AND length(share_key) = 32)
                 OR (secret_kind = 'private' AND length(share_key) > 32)
                )
            )",
        )
        .execute(&pool)
        .await
        .expect("previous table");
        seed_row(&pool, "pub", "public", &[6u8; 32]).await.expect("seed public");
        seed_row(&pool, "priv", "private", &[7u8; 89]).await.expect("seed private");
        assert!(
            seed_row(&pool, "link", "folder_link", &[8u8; 32]).await.is_err(),
            "the previous CHECK refuses a folder link: the reason for the rebuild"
        );

        crate::utils::schema::ensure_table_schema(&pool).await.expect("migrate");
        // A second start finds the new CHECK and leaves the table alone.
        crate::utils::schema::ensure_table_schema(&pool).await.expect("migrate again");
        adopt_unowned(&pool).await;

        let ks = ks(pool, TEST_ACCOUNT);
        assert_eq!(ks.get("pub").expect("get"), Some(ShareSecret::Public([6u8; 32])));
        assert_eq!(ks.get("priv").expect("get"), Some(ShareSecret::Private(vec![7u8; 89])));
        ks.put("link", &ShareSecret::FolderLink([8u8; 32]))
            .expect("folder link after the rebuild");
        ks.put("link-p", &ShareSecret::FolderLinkPrivate(vec![9u8; 89]))
            .expect("private folder link after the rebuild");
        assert_eq!(ks.get("link").expect("get"), Some(ShareSecret::FolderLink([8u8; 32])));
        ks.put("file", &ShareSecret::FileLink([3u8; 32])).expect("file link after the rebuild");
        ks.put("file-p", &ShareSecret::FileLinkPrivate(vec![4u8; 89]))
            .expect("private file link after the rebuild");
    }

    /// A link-secret file link keeps its own kind: read back as `Public` it
    /// would rebuild a `#k=` URL that opens nothing, and read back as a folder
    /// link secret it would reach a folder path.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn file_link_secrets_round_trip_and_keep_their_kind() {
        let (_dir, pool) = fresh_pool().await;
        let ks = ks(pool, TEST_ACCOUNT);
        let public = ShareSecret::FileLink([4u8; 32]);
        let private = ShareSecret::FileLinkPrivate(vec![5u8; 89]);
        ks.put("s", &public).expect("put file link");
        ks.put("sp", &private).expect("put private file link");

        assert_eq!(ks.get("s").expect("get"), Some(public.clone()));
        assert_eq!(ks.get("sp").expect("get"), Some(private.clone()));
        let many = ks.get_many(&["s", "sp"]).expect("get_many");
        assert_eq!(many.get("s"), Some(&public));
        assert_eq!(many.get("sp"), Some(&private));
        let mut all = ks.all_entries().expect("all_entries");
        all.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(all, vec![("s".to_string(), public), ("sp".to_string(), private)]);
    }

    #[test]
    fn decode_secret_reads_each_file_link_kind() {
        assert_eq!(decode_secret("file_link", vec![1u8; 32]).expect("32"), ShareSecret::FileLink([1u8; 32]));
        assert_eq!(
            decode_secret("file_link_private", vec![1u8; 89]).expect("89"),
            ShareSecret::FileLinkPrivate(vec![1u8; 89])
        );
        assert!(decode_secret("file_link", vec![1u8; 31]).is_err(), "a link secret is exactly 32 bytes");
    }

    /// The DB CHECK holds each file-link kind to its length, as it does the
    /// older kinds: a 32-byte secret, a longer wrapped blob.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn db_check_holds_the_file_link_kinds_to_their_lengths() {
        let (_dir, pool) = fresh_pool().await;
        for (kind, len) in [("file_link", 33usize), ("file_link", 31), ("file_link_private", 32)] {
            let res = sqlx::query("INSERT INTO share_keystore (share_token, secret_kind, share_key) VALUES (?, ?, ?)")
                .bind(format!("{kind}-{len}"))
                .bind(kind)
                .bind(vec![0u8; len])
                .execute(&pool)
                .await;
            assert!(res.is_err(), "{kind} with {len} bytes must be refused, got {res:?}");
        }
    }

    /// Upgrading an install whose CHECK names the folder-link kinds but not the
    /// file-link ones (the table the previous release created) must keep every
    /// row and its kind, and then take the file-link kinds.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_install_from_before_file_link_secrets_keeps_its_rows() {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("pre-file-link.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");

        // The table exactly as the previous release created it.
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS share_keystore (
            share_token TEXT PRIMARY KEY,
            secret_kind TEXT NOT NULL DEFAULT 'public'
                        CHECK (secret_kind IN ('public', 'private', 'folder_link', 'folder_link_private')),
            share_key BLOB NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            CHECK (
                (secret_kind IN ('public', 'folder_link') AND length(share_key) = 32)
             OR (secret_kind IN ('private', 'folder_link_private') AND length(share_key) > 32)
            )
        )",
        )
        .execute(&pool)
        .await
        .expect("previous table");
        let seeded = [
            ("pub", ShareSecret::Public([6u8; 32])),
            ("priv", ShareSecret::Private(vec![7u8; 89])),
            ("folder", ShareSecret::FolderLink([8u8; 32])),
            ("folder-p", ShareSecret::FolderLinkPrivate(vec![9u8; 89])),
        ];
        for (token, secret) in &seeded {
            let (kind, bytes): (&str, &[u8]) = match secret {
                ShareSecret::Public(key) => ("public", key),
                ShareSecret::Private(blob) => ("private", blob),
                ShareSecret::FolderLink(key) => ("folder_link", key),
                ShareSecret::FolderLinkPrivate(blob) => ("folder_link_private", blob),
                ShareSecret::FileLink(_) | ShareSecret::FileLinkPrivate(_) => unreachable!("the previous release stored no file link"),
            };
            seed_row(&pool, token, kind, bytes).await.expect("seed");
        }
        let created_before: i64 = sqlx::query_scalar("SELECT created_at FROM share_keystore WHERE share_token = 'pub'")
            .fetch_one(&pool)
            .await
            .expect("created_at");
        assert!(
            seed_row(&pool, "file", "file_link", &[1u8; 32]).await.is_err(),
            "the previous CHECK refuses a file link: the reason for the rebuild"
        );

        crate::utils::schema::ensure_table_schema(&pool).await.expect("migrate");
        // A second start finds the new CHECK and leaves the table alone.
        crate::utils::schema::ensure_table_schema(&pool).await.expect("migrate again");
        adopt_unowned(&pool).await;

        let ks = ks(pool.clone(), TEST_ACCOUNT);
        for (token, secret) in &seeded {
            assert_eq!(ks.get(token).expect("get").as_ref(), Some(secret), "{token} keeps its secret and kind");
        }
        let created_after: i64 = sqlx::query_scalar("SELECT created_at FROM share_keystore WHERE share_token = 'pub'")
            .fetch_one(&pool)
            .await
            .expect("created_at");
        assert_eq!(created_after, created_before, "the rebuild copies created_at");
        ks.put("file", &ShareSecret::FileLink([1u8; 32])).expect("file link after the rebuild");
        ks.put("file-p", &ShareSecret::FileLinkPrivate(vec![2u8; 89]))
            .expect("private file link after the rebuild");
        assert_eq!(ks.get("file").expect("get"), Some(ShareSecret::FileLink([1u8; 32])));
    }

    /// `share_file_link_key` exists after a fresh start and after an upgrade of
    /// a database from the previous release (keystore rows and no such table),
    /// a second start leaves it and its rows alone, and it takes only 32-byte
    /// keys.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_file_link_key_table_is_created_on_a_fresh_and_an_existing_database() {
        let (_fresh_dir, fresh) = fresh_pool().await;
        let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'share_file_link_key'")
            .fetch_one(&fresh)
            .await
            .expect("count");
        assert_eq!(exists, 1, "a fresh database has the table");

        let dir = TempDir::new().expect("tempdir");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", dir.path().join("existing.db").display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        sqlx::query(&crate::utils::schema::share_keystore_ddl("share_keystore"))
            .execute(&pool)
            .await
            .expect("an existing keystore");
        seed_row(&pool, "pub", "public", &[6u8; 32]).await.expect("seed");

        crate::utils::schema::ensure_table_schema(&pool).await.expect("upgrade");
        adopt_unowned(&pool).await;
        let ks = ks(pool.clone(), TEST_ACCOUNT);
        let keys = kept(pool.clone(), TEST_ACCOUNT);
        assert_eq!(ks.get("pub").expect("get"), Some(ShareSecret::Public([6u8; 32])), "keystore rows survive");
        ks.put("file", &ShareSecret::FileLink([1u8; 32])).expect("put");
        keys.keep("file", &[1u8; 32], &[3u8; 32]).await.expect("keep");

        crate::utils::schema::ensure_table_schema(&pool).await.expect("a second start");
        assert_eq!(keys.get("file").await.expect("read"), Some([3u8; 32]), "a second start keeps kept keys");

        let short = sqlx::query("INSERT INTO share_file_link_key (share_token, share_key) VALUES ('x', ?)")
            .bind(vec![0u8; 31])
            .execute(&pool)
            .await;
        assert!(short.is_err(), "the CHECK refuses a key that is not 32 bytes: {short:?}");
    }

    /// Hand rows from before the `owner` column to [`TEST_ACCOUNT`]. Unattributed
    /// legacy rows belong to nobody; the tests that call this are about the
    /// `secret_kind` migration keeping rows, not about ownership.
    async fn adopt_unowned(pool: &SqlitePool) {
        for table in ["share_keystore", "share_file_link_key"] {
            sqlx::query(&format!("UPDATE {table} SET owner = ? WHERE owner = ''"))
                .bind(crate::auth::account_key::account_key(TEST_ACCOUNT))
                .execute(pool)
                .await
                .expect("adopt");
        }
    }

    /// The account a second person signs in with on the same machine.
    const OTHER_ACCOUNT: &str = "5OtherShareKeystoreAccount";

    async fn row_count(pool: &SqlitePool, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(pool)
            .await
            .expect("count")
    }

    /// F-32: one account's share keys are invisible to another account on the
    /// same database, through every read, and its writes cannot touch them.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_second_account_cannot_read_or_overwrite_the_first_accounts_keys() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        let bob = ks(pool.clone(), OTHER_ACCOUNT);
        let secret = ShareSecret::Public([5u8; 32]);
        alice.put("alice-tok", &secret).expect("put");

        assert_eq!(bob.get("alice-tok").expect("get"), None);
        assert!(bob.get_many(&["alice-tok"]).expect("get_many").is_empty());
        assert!(bob.all_entries().expect("all_entries").is_empty());

        bob.forget("alice-tok").expect("forget is a no-op for another account");
        assert!(
            bob.put("alice-tok", &ShareSecret::Public([6u8; 32])).is_err(),
            "a token another account holds is never taken over"
        );
        assert_eq!(alice.get("alice-tok").expect("get"), Some(secret), "the owner's row is untouched");
    }

    /// A kept `#s=` share key is per account too: another account cannot read
    /// it, nor keep one against the first account's keystore row.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn kept_file_link_keys_are_per_account() {
        let (_dir, pool) = fresh_pool().await;
        ks(pool.clone(), TEST_ACCOUNT)
            .put("file", &ShareSecret::FileLink([1u8; 32]))
            .expect("put");
        let alice = kept(pool.clone(), TEST_ACCOUNT);
        let bob = kept(pool.clone(), OTHER_ACCOUNT);

        bob.keep("file", &[1u8; 32], &[4u8; 32]).await.expect("keep");
        assert_eq!(
            row_count(&pool, "share_file_link_key").await,
            0,
            "no keystore row of bob's, so nothing kept"
        );

        alice.keep("file", &[1u8; 32], &[3u8; 32]).await.expect("keep");
        assert_eq!(alice.get("file").await.expect("get"), Some([3u8; 32]));
        assert_eq!(bob.get("file").await.expect("get"), None);
    }

    /// An install from before the `owner` column: a row this device recorded
    /// one minting account for (`share_origin` / `folder_share_origin`) goes to
    /// that account; a row with no record, or with two different accounts on
    /// record, is readable by nobody. Its kept `#s=` share key follows its
    /// keystore row.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn rows_from_before_the_owner_column_go_only_to_an_unambiguous_owner() {
        let dir = TempDir::new().expect("tempdir");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", dir.path().join("pre-owner.db").display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        // The schema as it was: everything current, but the two share-key
        // tables without `owner`.
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        for sql in [
            "DROP TABLE share_keystore",
            "DROP TABLE share_file_link_key",
            "CREATE TABLE share_keystore (
                share_token TEXT PRIMARY KEY,
                secret_kind TEXT NOT NULL DEFAULT 'public'
                            CHECK (secret_kind IN ('public', 'private', 'folder_link', 'folder_link_private', 'file_link', 'file_link_private')),
                share_key BLOB NOT NULL,
                created_at INTEGER NOT NULL DEFAULT (unixepoch()),
                CHECK (
                    (secret_kind IN ('public', 'folder_link', 'file_link') AND length(share_key) = 32)
                 OR (secret_kind IN ('private', 'folder_link_private', 'file_link_private') AND length(share_key) > 32)
                )
            )",
            "CREATE TABLE share_file_link_key (
                share_token TEXT PRIMARY KEY,
                share_key BLOB NOT NULL CHECK (length(share_key) = 32),
                created_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        ] {
            sqlx::query(sql).execute(&pool).await.expect("old schema");
        }
        let alice_key = crate::auth::account_key::account_key(TEST_ACCOUNT);
        let bob_key = crate::auth::account_key::account_key(OTHER_ACCOUNT);
        for (token, kind) in [
            ("file-origin", "file_link"),
            ("folder-origin", "public"),
            ("no-origin", "public"),
            ("two-owners", "public"),
        ] {
            seed_row(&pool, token, kind, &[1u8; 32]).await.expect("seed");
        }
        sqlx::query("INSERT INTO share_file_link_key (share_token, share_key) VALUES ('file-origin', ?)")
            .bind(vec![3u8; 32])
            .execute(&pool)
            .await
            .expect("kept key");
        for (table, token, owner) in [
            ("share_origin", "file-origin", &alice_key),
            ("folder_share_origin", "folder-origin", &alice_key),
            ("share_origin", "two-owners", &alice_key),
            ("folder_share_origin", "two-owners", &bob_key),
        ] {
            sqlx::query(&format!(
                "INSERT INTO {table} (share_token, owner, folder_label, {}) VALUES (?, ?, 'default', 'x')",
                if table == "share_origin" { "relative_path" } else { "path_prefix" }
            ))
            .bind(token)
            .bind(owner)
            .execute(&pool)
            .await
            .expect("origin");
        }

        crate::utils::schema::ensure_table_schema(&pool).await.expect("upgrade");

        let alice = ks(pool.clone(), TEST_ACCOUNT);
        let bob = ks(pool.clone(), OTHER_ACCOUNT);
        let mut alices: Vec<String> = alice.all_entries().expect("all").into_iter().map(|(t, _)| t).collect();
        alices.sort();
        assert_eq!(alices, vec!["file-origin".to_string(), "folder-origin".to_string()]);
        assert!(bob.all_entries().expect("all").is_empty(), "an ambiguous row goes to nobody");
        assert_eq!(
            kept(pool.clone(), TEST_ACCOUNT).get("file-origin").await.expect("get"),
            Some([3u8; 32]),
            "the kept share key follows its keystore row"
        );
        let unowned: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM share_keystore WHERE owner = ''")
            .fetch_one(&pool)
            .await
            .expect("count");
        assert_eq!(unowned, 2, "no-origin and two-owners stay unowned");

        // A later start changes nothing: the unowned rows are kept, never
        // deleted, waiting for the server to name their account.
        crate::utils::schema::ensure_table_schema(&pool).await.expect("a second start");
        assert_eq!(row_count(&pool, "share_keystore").await, 4, "every row is kept");
    }

    /// The raw `(share_key, sealed)` of a keystore row, as on disk.
    async fn raw_row(pool: &SqlitePool, token: &str) -> (Vec<u8>, bool) {
        sqlx::query_as("SELECT share_key, sealed FROM share_keystore WHERE share_token = ?")
            .bind(token)
            .fetch_one(pool)
            .await
            .expect("row")
    }

    /// A keystore for `account` sealed under some other mnemonic's key: the
    /// same owner, a key that does not open its rows.
    fn wrong_key(pool: SqlitePool, account: &str) -> SqliteShareKeystore {
        let other = ShareSealKey::derive("legal winner thank year wave sausage worth useful legal winner thank yellow", account).expect("other key");
        SqliteShareKeystore::for_account(pool, account, other)
    }

    /// What sits in the database file is not the key: a put writes the
    /// sealed form (nonce, ciphertext, tag), in both tables.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_bytes_on_disk_are_sealed_not_the_plaintext_key() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        let secret = [42u8; 32];
        alice.put("tok", &ShareSecret::FileLink(secret)).expect("put");
        let (bytes, sealed) = raw_row(&pool, "tok").await;
        assert!(sealed, "written sealed");
        assert_eq!(bytes.len(), 32 + crate::crypto::store::SEALED_BYTES_OVERHEAD);
        assert!(!bytes.windows(32).any(|w| w == secret), "the secret is not on disk");

        let kept_key = [43u8; 32];
        kept(pool.clone(), TEST_ACCOUNT).keep("tok", &secret, &kept_key).await.expect("keep");
        let (kept_bytes, kept_sealed): (Vec<u8>, bool) =
            sqlx::query_as("SELECT share_key, sealed FROM share_file_link_key WHERE share_token = 'tok'")
                .fetch_one(&pool)
                .await
                .expect("kept row");
        assert!(kept_sealed);
        assert!(!kept_bytes.windows(32).any(|w| w == kept_key), "the kept key is not on disk");
        assert_eq!(kept(pool, TEST_ACCOUNT).get("tok").await.expect("get"), Some(kept_key));
    }

    /// A row opens only under its own account's key and only where it was
    /// written: under another key, moved to another token, relabelled as
    /// another kind or handed to another owner it does not open.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_row_opens_only_under_its_key_token_kind_and_owner() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        alice.put("tok", &ShareSecret::Public([5u8; 32])).expect("put");

        assert!(wrong_key(pool.clone(), TEST_ACCOUNT).get("tok").is_err(), "another key does not open it");

        sqlx::query(
            "INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) \
             SELECT 'copied', owner, secret_kind, share_key, sealed FROM share_keystore WHERE share_token = 'tok'",
        )
        .execute(&pool)
        .await
        .expect("copy");
        assert!(alice.get("copied").is_err(), "a row copied to another token does not open");

        sqlx::query("UPDATE share_keystore SET secret_kind = 'folder_link' WHERE share_token = 'tok'")
            .execute(&pool)
            .await
            .expect("relabel");
        assert!(alice.get("tok").is_err(), "a row relabelled as another kind does not open");

        sqlx::query("UPDATE share_keystore SET secret_kind = 'public', owner = ? WHERE share_token = 'tok'")
            .bind(crate::auth::account_key::account_key(OTHER_ACCOUNT))
            .execute(&pool)
            .await
            .expect("hand over");
        assert!(ks(pool, OTHER_ACCOUNT).get("tok").is_err(), "another owner's key does not open it");
    }

    /// The hard rule: a row that does not open here survives every automatic
    /// path that forgets or replaces rows, through a wrong key and through a
    /// keystore opened without the key (a locked Drive), and reads skip it
    /// rather than call it absent. The one exception is `forget` on a locked
    /// handle, and only for this account's own row: see
    /// `a_locked_forget_removes_only_this_accounts_own_row`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_unreadable_row_survives_every_automatic_forget_and_replace() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        alice.put("tok", &ShareSecret::FileLink([1u8; 32])).expect("put");
        kept(pool.clone(), TEST_ACCOUNT).keep("tok", &[1u8; 32], &[2u8; 32]).await.expect("keep");
        let before = raw_row(&pool, "tok").await;

        for (label, handle) in [
            ("wrong key", wrong_key(pool.clone(), TEST_ACCOUNT)),
            ("locked", SqliteShareKeystore::locked(pool.clone(), TEST_ACCOUNT)),
        ] {
            assert!(handle.get("tok").is_err(), "{label}: an unreadable row is an error, not None");
            assert!(handle.get_many(&["tok"]).expect("get_many").is_empty(), "{label}: listings skip it");
            assert!(handle.all_entries().expect("all").is_empty(), "{label}: scans skip it");
            assert!(handle.put("tok", &ShareSecret::FileLink([9u8; 32])).is_err(), "{label}: never replaced");
            // Keeping is a no-op (wrong key) or a refusal (locked), never a write.
            let _ = FileLinkKeys::for_keystore(&handle).keep("tok", &[1u8; 32], &[7u8; 32]).await;
            assert_eq!(raw_row(&pool, "tok").await, before, "{label}: the row is untouched");
            assert_eq!(row_count(&pool, "share_file_link_key").await, 1, "{label}: its kept key too");
        }
        // A key that does not open the row never forgets it: another phrase
        // may still read it.
        wrong_key(pool.clone(), TEST_ACCOUNT).forget("tok").expect("forget reports done");
        assert_eq!(raw_row(&pool, "tok").await, before, "wrong key: the row is untouched");
        assert_eq!(row_count(&pool, "share_file_link_key").await, 1, "wrong key: its kept key too");
        // The right key still reads both.
        assert_eq!(alice.get("tok").expect("get"), Some(ShareSecret::FileLink([1u8; 32])));
        assert_eq!(kept(pool, TEST_ACCOUNT).get("tok").await.expect("kept"), Some([2u8; 32]));
    }

    /// Revoking a link while the Drive is locked removes this account's own
    /// sealed key for it (the link is gone on the server, the key has no use
    /// left) and its kept share key, and reaches no other account's row and
    /// no unowned one.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_locked_forget_removes_only_this_accounts_own_row() {
        let (_dir, pool) = fresh_pool().await;
        ks(pool.clone(), TEST_ACCOUNT)
            .put("mine", &ShareSecret::FileLink([1u8; 32]))
            .expect("put");
        kept(pool.clone(), TEST_ACCOUNT).keep("mine", &[1u8; 32], &[2u8; 32]).await.expect("keep");
        ks(pool.clone(), OTHER_ACCOUNT)
            .put("theirs", &ShareSecret::Public([3u8; 32]))
            .expect("put");
        sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) VALUES ('legacy', '', 'public', ?, 0)")
            .bind(vec![4u8; 32])
            .execute(&pool)
            .await
            .expect("unowned row");
        let theirs = raw_row(&pool, "theirs").await;
        let legacy = raw_row(&pool, "legacy").await;

        let locked = SqliteShareKeystore::locked(pool.clone(), TEST_ACCOUNT);
        for token in ["theirs", "legacy"] {
            locked.forget(token).expect("forget reports done");
        }
        assert_eq!(raw_row(&pool, "theirs").await, theirs, "another account's row is untouched");
        assert_eq!(raw_row(&pool, "legacy").await, legacy, "an unowned row is untouched");

        locked.forget("mine").expect("forget");
        assert_eq!(
            ks(pool.clone(), TEST_ACCOUNT).get("mine").expect("get"),
            None,
            "this account's own revoked key is gone"
        );
        assert_eq!(row_count(&pool, "share_file_link_key").await, 0, "and its kept share key");
        assert_eq!(row_count(&pool, "share_keystore").await, 2, "nothing else was removed");
    }

    /// A scan on a locked Drive skips its sealed rows without a warning (a
    /// per-link loop would log one per call); a key that fails to open a row
    /// still warns.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_locked_scan_skips_sealed_rows_quietly() {
        let (_dir, pool) = fresh_pool().await;
        ks(pool.clone(), TEST_ACCOUNT).put("tok", &ShareSecret::Public([1u8; 32])).expect("put");
        let logs = crate::test_helpers::capture_logs();
        assert!(
            SqliteShareKeystore::locked(pool.clone(), TEST_ACCOUNT)
                .all_entries()
                .expect("scan")
                .is_empty()
        );
        assert!(!logs.text().contains("do not open here"), "locked: {}", logs.text());
        assert!(wrong_key(pool, TEST_ACCOUNT).all_entries().expect("scan").is_empty());
        assert!(logs.text().contains("do not open here"), "a wrong key still warns");
    }

    /// A kept `#s=` share key that does not open here survives its keystore
    /// row being forgotten or replaced by its own account.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_unreadable_kept_key_survives_its_keystore_row_changing() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        alice.put("tok", &ShareSecret::FileLink([1u8; 32])).expect("put");
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        // A kept key sealed for another token: it does not open as "tok"'s.
        let foreign = test_seal(TEST_ACCOUNT)
            .seal(&row_aad(TABLE_KEPT, &owner, "elsewhere", KIND_KEPT_SHARE_KEY), &[3u8; 32])
            .expect("seal");
        sqlx::query("INSERT INTO share_file_link_key (share_token, owner, share_key, sealed) VALUES ('tok', ?, ?, 1)")
            .bind(&owner)
            .bind(&foreign)
            .execute(&pool)
            .await
            .expect("kept row");

        alice.put("tok", &ShareSecret::FileLink([4u8; 32])).expect("replace the secret");
        alice.forget("tok").expect("forget the secret");
        assert_eq!(row_count(&pool, "share_keystore").await, 0, "the readable secret is forgotten");
        assert_eq!(row_count(&pool, "share_file_link_key").await, 1, "the unreadable kept key is not");
    }

    /// Rows from before sealing are sealed in one idempotent pass, read the
    /// same afterwards, and a read that meets one seals it too.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn plaintext_rows_are_sealed_once_and_read_the_same() {
        let (_dir, pool) = fresh_pool().await;
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        let other = crate::auth::account_key::account_key(OTHER_ACCOUNT);
        for (token, row_owner, kind, bytes) in [
            ("pub", &owner, "public", vec![6u8; 32]),
            ("priv", &owner, "private", vec![7u8; 89]),
            ("file", &owner, "file_link", vec![8u8; 32]),
            ("bobs", &other, "public", vec![9u8; 32]),
        ] {
            sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key) VALUES (?, ?, ?, ?)")
                .bind(token)
                .bind(row_owner)
                .bind(kind)
                .bind(bytes)
                .execute(&pool)
                .await
                .expect("plaintext row");
        }
        sqlx::query("INSERT INTO share_file_link_key (share_token, owner, share_key) VALUES ('file', ?, ?)")
            .bind(&owner)
            .bind(vec![2u8; 32])
            .execute(&pool)
            .await
            .expect("plaintext kept key");

        let seal = test_seal(TEST_ACCOUNT);
        assert_eq!(seal_plaintext_rows(&pool, TEST_ACCOUNT, &seal).await.expect("seal"), 4);
        assert_eq!(seal_plaintext_rows(&pool, TEST_ACCOUNT, &seal).await.expect("again"), 0, "idempotent");
        for token in ["pub", "priv", "file"] {
            assert!(raw_row(&pool, token).await.1, "{token} is sealed");
        }
        assert!(!raw_row(&pool, "bobs").await.1, "another account's row waits for its own key");

        let alice = ks(pool.clone(), TEST_ACCOUNT);
        assert_eq!(alice.get("pub").expect("get"), Some(ShareSecret::Public([6u8; 32])));
        assert_eq!(alice.get("priv").expect("get"), Some(ShareSecret::Private(vec![7u8; 89])));
        assert_eq!(kept(pool.clone(), TEST_ACCOUNT).get("file").await.expect("kept"), Some([2u8; 32]));

        // A read that meets a plaintext row seals it.
        let bob = ks(pool.clone(), OTHER_ACCOUNT);
        assert_eq!(bob.get("bobs").expect("get"), Some(ShareSecret::Public([9u8; 32])));
        assert!(raw_row(&pool, "bobs").await.1, "sealed on read");
        assert_eq!(bob.get("bobs").expect("get"), Some(ShareSecret::Public([9u8; 32])));
    }

    /// The claim is decided by the server's listing alone: only an unowned
    /// token whose hash the server listed for this account is this account's.
    #[test]
    fn only_a_server_listed_token_is_claimable() {
        let unowned = vec!["listed".to_string(), "not-listed".to_string()];
        let listed: HashSet<String> = [share_token_hash("listed"), share_token_hash("someone-elses")].into();
        assert_eq!(claimable_tokens(&unowned, &listed), vec!["listed".to_string()]);
        assert!(claimable_tokens(&unowned, &HashSet::new()).is_empty());
        // The plaintext token is never a match by itself: only its hash.
        let by_text: HashSet<String> = ["listed".to_string()].into();
        assert!(claimable_tokens(&unowned, &by_text).is_empty());
    }

    /// An unowned row the server lists as this account's becomes this
    /// account's, sealed, with its kept key; every other unowned row stays as
    /// it was, and another account cannot read the claimed one.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn claiming_takes_only_rows_the_server_lists_for_this_account() {
        let (_dir, pool) = fresh_pool().await;
        for token in ["listed", "unlisted"] {
            sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key) VALUES (?, '', 'file_link', ?)")
                .bind(token)
                .bind(vec![1u8; 32])
                .execute(&pool)
                .await
                .expect("unowned row");
        }
        sqlx::query("INSERT INTO share_file_link_key (share_token, owner, share_key) VALUES ('listed', '', ?)")
            .bind(vec![2u8; 32])
            .execute(&pool)
            .await
            .expect("unowned kept key");
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        assert!(alice.all_entries().expect("all").is_empty(), "unclaimed rows are nobody's");

        alice.claim_listed(&hashes_of(["listed", "never-stored"])).await;

        assert_eq!(alice.get("listed").expect("get"), Some(ShareSecret::FileLink([1u8; 32])));
        assert!(raw_row(&pool, "listed").await.1, "claimed and sealed");
        assert_eq!(kept(pool.clone(), TEST_ACCOUNT).get("listed").await.expect("kept"), Some([2u8; 32]));
        assert_eq!(alice.get("unlisted").expect("get"), None, "not listed, not claimed");
        let unowned: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM share_keystore WHERE owner = ''")
            .fetch_one(&pool)
            .await
            .expect("count");
        assert_eq!(unowned, 1, "the unlisted row stays unowned");
        assert_eq!(ks(pool.clone(), OTHER_ACCOUNT).get("listed").expect("get"), None);

        // Without the key nothing is claimed.
        SqliteShareKeystore::locked(pool.clone(), OTHER_ACCOUNT)
            .claim_listed(&hashes_of(["unlisted"]))
            .await;
        assert_eq!(row_count(&pool, "share_keystore").await, 2);
        let still: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM share_keystore WHERE owner = ''")
            .fetch_one(&pool)
            .await
            .expect("count");
        assert_eq!(still, 1);
    }

    /// The explicit removal deletes this account's rows in both tables and
    /// nothing else: another account's and unowned rows stay.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn removing_an_accounts_share_keys_touches_no_other_row() {
        let (_dir, pool) = fresh_pool().await;
        let alice = ks(pool.clone(), TEST_ACCOUNT);
        alice.put("alice-file", &ShareSecret::FileLink([1u8; 32])).expect("put");
        alice.put("alice-pub", &ShareSecret::Public([2u8; 32])).expect("put");
        kept(pool.clone(), TEST_ACCOUNT)
            .keep("alice-file", &[1u8; 32], &[3u8; 32])
            .await
            .expect("keep");
        ks(pool.clone(), OTHER_ACCOUNT)
            .put("bob-pub", &ShareSecret::Public([4u8; 32]))
            .expect("put");
        sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key) VALUES ('legacy', '', 'public', ?)")
            .bind(vec![7u8; 32])
            .execute(&pool)
            .await
            .expect("legacy row");

        assert_eq!(remove_account_share_keys(&pool, TEST_ACCOUNT, &HashSet::new()).await.expect("remove"), 3);

        let mut left: Vec<String> = sqlx::query_scalar("SELECT share_token FROM share_keystore")
            .fetch_all(&pool)
            .await
            .expect("rows");
        left.sort();
        assert_eq!(left, vec!["bob-pub".to_string(), "legacy".to_string()]);
        assert_eq!(row_count(&pool, "share_file_link_key").await, 0);
    }

    /// Unowned rows from before the `owner` column go too, but only those
    /// whose share the server listed for this account, in both tables.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn removal_takes_the_unowned_rows_the_server_listed_and_no_others() {
        let (_dir, pool) = fresh_pool().await;
        for token in ["legacy-mine", "legacy-other"] {
            sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key) VALUES (?, '', 'public', ?)")
                .bind(token)
                .bind(vec![7u8; 32])
                .execute(&pool)
                .await
                .expect("legacy row");
        }
        // A kept key whose keystore row is already gone.
        sqlx::query("INSERT INTO share_file_link_key (share_token, owner, share_key) VALUES ('legacy-kept-only', '', ?)")
            .bind(vec![8u8; 32])
            .execute(&pool)
            .await
            .expect("legacy kept row");
        ks(pool.clone(), OTHER_ACCOUNT)
            .put("legacy-mine-but-owned-by-bob", &ShareSecret::Public([4u8; 32]))
            .expect("put");
        assert!(has_unowned_share_keys(&pool).await.unwrap());

        let listed = hashes_of(["legacy-mine", "legacy-kept-only", "legacy-mine-but-owned-by-bob"]);
        assert_eq!(remove_account_share_keys(&pool, TEST_ACCOUNT, &listed).await.expect("remove"), 2);

        let left: Vec<String> = sqlx::query_scalar("SELECT share_token FROM share_keystore ORDER BY share_token")
            .fetch_all(&pool)
            .await
            .expect("rows");
        assert_eq!(left, vec!["legacy-mine-but-owned-by-bob".to_string(), "legacy-other".to_string()]);
        assert_eq!(row_count(&pool, "share_file_link_key").await, 0);
        assert!(has_unowned_share_keys(&pool).await.unwrap(), "the unlisted one stays");
    }

    /// Several accounts taking turns on one computer: signing out keeps the
    /// account's rows and locks them, another account signing in neither sees
    /// nor touches them, and the first account reads them again once it signs
    /// back in. Signing in and out is the session mnemonic and the cached key,
    /// the two things `logout_full` and the sign-ins change for the keystore.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn accounts_taking_turns_each_keep_their_keys() {
        const ALICE_PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        const BOB_PHRASE: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool.clone());
        let sign_in = |account: &str, phrase: &str| {
            state
                .set_active_account(account, crate::auth::state::AuthCapabilities::default())
                .expect("account");
            state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(phrase.to_string()));
        };
        let sign_out = |account: &str| {
            let mut auth = state.auth.lock().expect("auth");
            auth.substrate_address = None;
            auth.mnemonic = None;
            drop(auth);
            forget_seal_key(&state, account);
        };

        sign_in(TEST_ACCOUNT, ALICE_PHRASE);
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("alice's keystore")
            .put("alice-tok", &ShareSecret::Public([1u8; 32]))
            .expect("put");
        let alices_row = raw_row(&pool, "alice-tok").await;
        sign_out(TEST_ACCOUNT);

        assert_eq!(row_count(&pool, "share_keystore").await, 1, "sign-out keeps the rows");
        assert!(
            matches!(keystore_for(&state, TEST_ACCOUNT).await, Err(AppError::NotReady(_))),
            "and locks them: no key without the account's phrase"
        );
        let locked = keystore_for_reading(&state, TEST_ACCOUNT).await.expect("reading");
        assert!(!locked.is_unlocked());
        assert!(locked.all_entries().expect("all").is_empty(), "a locked listing shows nothing");

        sign_in(OTHER_ACCOUNT, BOB_PHRASE);
        let bob = keystore_for(&state, OTHER_ACCOUNT).await.expect("bob's keystore");
        bob.put("bob-tok", &ShareSecret::Public([2u8; 32])).expect("put");
        assert!(bob.all_entries().expect("all").iter().all(|(t, _)| t == "bob-tok"));
        assert!(bob.put("alice-tok", &ShareSecret::Public([3u8; 32])).is_err());
        bob.forget("alice-tok").expect("a no-op for bob");
        assert_eq!(raw_row(&pool, "alice-tok").await, alices_row, "bob's sign-in leaves alice's row alone");
        sign_out(OTHER_ACCOUNT);

        sign_in(TEST_ACCOUNT, ALICE_PHRASE);
        let alice = keystore_for(&state, TEST_ACCOUNT).await.expect("alice again");
        assert_eq!(alice.get("alice-tok").expect("get"), Some(ShareSecret::Public([1u8; 32])));
        assert_eq!(row_count(&pool, "share_keystore").await, 2, "both accounts kept their keys");
    }

    /// A session phrase replaced mid-sign-in (an unlock or a recovery
    /// installing another phrase) is not outlived by the cached key: what is
    /// sealed afterwards opens under the key the next sign-in derives.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_replaced_session_phrase_is_not_outlived_by_the_cached_key() {
        const GENERATED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        const RECOVERED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(GENERATED.to_string()));
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("first key, cached")
            .put("before", &ShareSecret::Public([4u8; 32]))
            .expect("put under the first phrase");

        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(RECOVERED.to_string()));
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("keystore")
            .put("tok", &ShareSecret::Public([5u8; 32]))
            .expect("put");

        let next_sign_in = SqliteShareKeystore::for_account(pool, TEST_ACCOUNT, ShareSealKey::derive(RECOVERED, TEST_ACCOUNT).expect("key"));
        assert_eq!(
            next_sign_in.get("tok").expect("opens under the phrase now in use"),
            Some(ShareSecret::Public([5u8; 32]))
        );
        assert_eq!(
            next_sign_in.get("before").expect("a key sealed before the change is moved, not stranded"),
            Some(ShareSecret::Public([4u8; 32]))
        );
    }

    /// A move to the replaced phrase's key that fails keeps the old key, so
    /// what it sealed still opens and is moved by the next call that succeeds.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_failed_move_to_the_new_phrase_keeps_the_old_key_and_retries() {
        const GENERATED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        const RECOVERED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(GENERATED.to_string()));
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("first key, cached")
            .put("before", &ShareSecret::Public([4u8; 32]))
            .expect("put under the first phrase");
        let under =
            |phrase: &str| SqliteShareKeystore::for_account(pool.clone(), TEST_ACCOUNT, ShareSealKey::derive(phrase, TEST_ACCOUNT).expect("key"));

        // Every write to the keystore table fails, so the move cannot land.
        sqlx::query("CREATE TRIGGER refuse_moves BEFORE UPDATE ON share_keystore BEGIN SELECT RAISE(ABORT, 'refused'); END")
            .execute(&pool)
            .await
            .expect("trigger");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(RECOVERED.to_string()));
        seal_key_for(&state, TEST_ACCOUNT).await.expect("the new key is still handed out");
        assert_eq!(
            under(GENERATED).get("before").expect("still opens under the old key"),
            Some(ShareSecret::Public([4u8; 32]))
        );
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        assert!(
            state
                .share_seal_keys
                .lock()
                .expect("keys")
                .get(&owner)
                .is_some_and(|k| k.derived_from(GENERATED)),
            "the old key stays cached until its rows are moved"
        );

        sqlx::query("DROP TRIGGER refuse_moves").execute(&pool).await.expect("drop trigger");
        seal_key_for(&state, TEST_ACCOUNT).await.expect("retry");
        assert_eq!(
            under(RECOVERED).get("before").expect("moved on the retry"),
            Some(ShareSecret::Public([4u8; 32]))
        );
        assert!(
            state
                .share_seal_keys
                .lock()
                .expect("keys")
                .get(&owner)
                .is_some_and(|k| k.derived_from(RECOVERED)),
            "the new key is cached once the move landed"
        );
    }

    /// A move to the replaced phrase's key that failed during the session is
    /// finished at sign-out, before the cached old key is dropped: after the
    /// next sign-in, which loads only the current phrase, the rows still open.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_move_still_pending_at_sign_out_is_finished_before_the_key_is_dropped() {
        const GENERATED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        const RECOVERED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(GENERATED.to_string()));
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("first key, cached")
            .put("before", &ShareSecret::Public([4u8; 32]))
            .expect("put under the first phrase");

        // The move fails during the session, so the old key stays cached.
        sqlx::query("CREATE TRIGGER refuse_moves BEFORE UPDATE ON share_keystore BEGIN SELECT RAISE(ABORT, 'refused'); END")
            .execute(&pool)
            .await
            .expect("trigger");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(RECOVERED.to_string()));
        seal_key_for(&state, TEST_ACCOUNT).await.expect("the new key is still handed out");
        sqlx::query("DROP TRIGGER refuse_moves").execute(&pool).await.expect("drop trigger");

        // Sign-out: finish the move, clear the session, drop the key.
        finish_share_key_move_before_sign_out(&state, TEST_ACCOUNT).await;
        {
            let mut auth = state.auth.lock().expect("auth");
            auth.substrate_address = None;
            auth.mnemonic = None;
        }
        forget_seal_key(&state, TEST_ACCOUNT);
        assert!(state.share_seal_keys.lock().expect("keys").is_empty());

        // The next sign-in has only the current phrase.
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(RECOVERED.to_string()));
        assert_eq!(
            keystore_for(&state, TEST_ACCOUNT)
                .await
                .expect("keystore")
                .get("before")
                .expect("opens after the next sign-in"),
            Some(ShareSecret::Public([4u8; 32]))
        );
    }

    /// A move that fails again at sign-out, or cannot finish in time, never
    /// holds sign-out up, and leaves the rows exactly as they were.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_move_that_fails_at_sign_out_does_not_hold_sign_out_up() {
        const GENERATED: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        const RECOVERED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(GENERATED.to_string()));
        keystore_for(&state, TEST_ACCOUNT)
            .await
            .expect("first key, cached")
            .put("before", &ShareSecret::Public([4u8; 32]))
            .expect("put under the first phrase");
        let row = raw_row(&pool, "before").await;
        sqlx::query("CREATE TRIGGER refuse_moves BEFORE UPDATE ON share_keystore BEGIN SELECT RAISE(ABORT, 'refused'); END")
            .execute(&pool)
            .await
            .expect("trigger");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(RECOVERED.to_string()));
        seal_key_for(&state, TEST_ACCOUNT).await.expect("the new key is still handed out");

        // Refused again at sign-out: logged, and sign-out goes on.
        finish_share_key_move_before_sign_out(&state, TEST_ACCOUNT).await;
        assert_eq!(raw_row(&pool, "before").await, row, "a failed move changes nothing");

        // A database that never answers: the move gives up within its budget.
        let held = pool.acquire().await.expect("connection");
        let started = std::time::Instant::now();
        finish_share_key_move_within(&state, TEST_ACCOUNT, std::time::Duration::from_millis(200)).await;
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "bounded");
        drop(held);

        forget_seal_key(&state, TEST_ACCOUNT);
        assert!(state.share_seal_keys.lock().expect("keys").is_empty(), "the key is still dropped");
        assert_eq!(raw_row(&pool, "before").await, row, "and the row is kept, never deleted");
    }

    /// A database that never answers does not hold sign-out up at the
    /// sealing step either; the plaintext row is left as it was.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn sealing_at_sign_out_gives_up_within_its_budget() {
        const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) VALUES ('old', ?, 'public', ?, 0)")
            .bind(&owner)
            .bind(vec![7u8; 32])
            .execute(&pool)
            .await
            .expect("plaintext row");
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(PHRASE.to_string()));

        // The pool's only connection is held: every query waits forever.
        let held = pool.acquire().await.expect("connection");
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            seal_plaintext_rows_within(&state, TEST_ACCOUNT, std::time::Duration::from_millis(200)),
        )
        .await
        .expect("sign-out's sealing step gives up within its budget");
        drop(held);

        let sealed: bool = sqlx::query_scalar("SELECT sealed FROM share_keystore WHERE share_token = 'old'")
            .fetch_one(&pool)
            .await
            .expect("row");
        assert!(!sealed, "a timed-out seal leaves the row as it was");
    }

    /// An older install's plaintext rows are sealed at sign-out even when no
    /// keystore was opened during the session, and a locked session (no
    /// phrase, no cached key) leaves them exactly as they were.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn sign_out_seals_plaintext_rows_left_from_an_older_install() {
        const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) VALUES ('old', ?, 'public', ?, 0)")
            .bind(&owner)
            .bind(vec![7u8; 32])
            .execute(&pool)
            .await
            .expect("plaintext row");
        let sealed_flag = || async {
            sqlx::query_scalar::<_, bool>("SELECT sealed FROM share_keystore WHERE share_token = 'old'")
                .fetch_one(&pool)
                .await
                .expect("row")
        };
        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");

        seal_plaintext_rows_before_sign_out(&state, TEST_ACCOUNT).await;
        assert!(!sealed_flag().await, "a locked session cannot seal and leaves the row alone");

        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(PHRASE.to_string()));
        seal_plaintext_rows_before_sign_out(&state, TEST_ACCOUNT).await;
        assert!(sealed_flag().await, "sealed while the phrase was still in memory");
        let next_sign_in = SqliteShareKeystore::for_account(pool, TEST_ACCOUNT, ShareSealKey::derive(PHRASE, TEST_ACCOUNT).expect("key"));
        assert_eq!(next_sign_in.get("old").expect("opens"), Some(ShareSecret::Public([7u8; 32])));
    }

    /// While the Drive stays locked, a read-only open remembers it, so the
    /// next ones skip the mnemonic lookup; the phrase arriving unlocks at once.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_locked_drive_is_looked_up_once_not_on_every_read() {
        const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool);
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        let owner = crate::auth::account_key::account_key(TEST_ACCOUNT);
        let remembered = || state.share_seal_locked_at.lock().expect("locked").contains_key(&owner);

        assert!(!keystore_for_reading(&state, TEST_ACCOUNT).await.expect("open").is_unlocked());
        assert!(remembered(), "the locked answer is remembered");
        assert!(!keystore_for_reading(&state, TEST_ACCOUNT).await.expect("open").is_unlocked());

        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(PHRASE.to_string()));
        assert!(
            keystore_for_reading(&state, TEST_ACCOUNT).await.expect("open").is_unlocked(),
            "an unlock is seen at once"
        );
        assert!(!remembered());
    }

    /// A key left cached for an account that is no longer the signed-in one
    /// (a sign-in over another without a sign-out) is never handed out.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_cached_key_is_handed_out_only_to_the_signed_in_account() {
        const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = AppState::new();
        state.set_pool(pool);
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(PHRASE.to_string()));
        seal_key_for(&state, TEST_ACCOUNT).await.expect("cached");

        state
            .set_active_account(OTHER_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("another account");
        state.auth.lock().expect("auth").mnemonic = None;
        assert!(
            seal_key_for(&state, TEST_ACCOUNT).await.is_err(),
            "the first account's cached key is not handed out while another is signed in"
        );
    }

    /// A key lookup that finishes after the account signed out does not put
    /// the key back in the cache.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    async fn a_lookup_finishing_after_sign_out_caches_nothing() {
        const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let home = TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let (_dir, pool) = fresh_pool().await;
        let state = Arc::new(AppState::new());
        state.set_pool(pool.clone());
        state
            .set_active_account(TEST_ACCOUNT, crate::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(PHRASE.to_string()));

        // Hold the pool's only connection so the lookup parks after reading
        // the phrase, at the sealing of plaintext rows.
        let held = pool.acquire().await.expect("connection");
        let lookup = tokio::spawn({
            let state = Arc::clone(&state);
            async move { seal_key_for(&state, TEST_ACCOUNT).await.map(|_| ()) }
        });
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        {
            let mut auth = state.auth.lock().expect("auth");
            auth.substrate_address = None;
            auth.mnemonic = None;
        }
        forget_seal_key(&state, TEST_ACCOUNT);
        drop(held);

        lookup.await.expect("task").expect("the lookup read the phrase before sign-out");
        assert!(
            state.share_seal_keys.lock().expect("keys").is_empty(),
            "a signed-out account's key is not cached"
        );
    }
}
