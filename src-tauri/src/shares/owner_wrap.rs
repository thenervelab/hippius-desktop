//! Upload mnemonic-sealed share wraps so other devices can rebuild
//! the recipient URL. Byte-compatible with `hcfs-client` `share_wrap`.
//!
//! Best-effort: a failed PUT must not fail mint or list. An old server
//! 404s the route; we log and move on. The desktop's hcfs-client pin
//! predates `owner_wrap` on list rows, so hydrate re-GETs the listing
//! JSON and reads that field directly.

use super::SqliteShareKeystore;
use crate::auth::tokens::get_api_token;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use bip39::Mnemonic;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng, Payload, rand_core::RngCore};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hcfs_client::client::folder_share::folder_share_token_hash;
use hcfs_client::client::share::{ShareKeystore, ShareSecret};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use tracing::{debug, warn};
use zeroize::Zeroizing;

const KDF_CONTEXT: &str = "hippius.hcfs.share-wrap.v1";
const VERSION: u8 = 1;
const NONCE_LEN: usize = 24;
const FLAG_PRIVATE: u8 = 0x01;
const FLAG_FOLDER_TOKEN: u8 = 0x02;
/// The secret is a link secret (`#s=` / `#sp=`), not a key: a folder link's
/// (thenervelab/hcfs#665) with [`FLAG_FOLDER_TOKEN`], a file link's
/// (thenervelab/hcfs#1253) without it. Decoders from before the flag reject
/// it, and ones from before file links reject it without a folder token, so
/// an older device shows the row as unrecoverable instead of rebuilding a
/// `#k=` link out of a link secret.
const FLAG_LINK_SECRET: u8 = 0x04;
const PRIVATE_BLOB_LEN: usize = hcfs_client::client::share::SHARE_WRAP_BLOB_LEN;
const MAX_FOLDER_TOKEN_LEN: usize = 64;
const MAX_BATCH: usize = 64;

/// Endpoint paths, named so the tests can assert on the same strings the
/// requests are built from rather than on copies of them.
const SHARES_LISTING_PATH: &str = "/v1/shares";
const FOLDER_SHARES_LISTING_PATH: &str = "/v1/folder-shares";
const FILE_WRAPS_PATH: &str = "/v1/shares/owner-wraps";
const FOLDER_WRAPS_PATH: &str = "/v1/folder-shares/owner-wraps";

/// The wrap key, derived once.
///
/// Deriving it costs a BIP-39 PBKDF2-HMAC-SHA512 at 2048 iterations, so a
/// per-entry derive turns a listing of N shares into N of them on a tokio
/// worker. Every batch path here derives once and passes this down.
pub(crate) type WrapKey = Zeroizing<[u8; 32]>;

pub(crate) fn derive_wrap_key(master_mnemonic: &str) -> std::result::Result<WrapKey, String> {
    let mnemonic = Mnemonic::from_str(master_mnemonic).map_err(|e| e.to_string())?;
    let mut seed = mnemonic.to_seed("");
    let key = blake3::derive_key(KDF_CONTEXT, &seed[..32]);
    seed.fill(0);
    Ok(Zeroizing::new(key))
}

fn seal_file_secret_with_key(key: &WrapKey, owner_ss58: &str, share_token: &str, secret: &ShareSecret) -> std::result::Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    seal_with(key, owner_ss58, share_token, secret, None, &nonce)
}

fn seal_folder_secret_with_key(key: &WrapKey, owner_ss58: &str, token: &str, secret: &ShareSecret) -> std::result::Result<Vec<u8>, String> {
    let row_key = folder_share_token_hash(token);
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    seal_with(key, owner_ss58, &row_key, secret, Some(token), &nonce)
}

fn open_file_secret(key: &WrapKey, owner_ss58: &str, share_token: &str, wrap: &[u8]) -> std::result::Result<ShareSecret, String> {
    let opened = open_with(key, owner_ss58, share_token, wrap)?;
    if opened.folder_token.is_some() {
        return Err("file wrap opened as a folder share".into());
    }
    Ok(opened.secret)
}

fn open_folder_secret(key: &WrapKey, owner_ss58: &str, token_hash: &str, wrap: &[u8]) -> std::result::Result<(String, ShareSecret), String> {
    let opened = open_with(key, owner_ss58, token_hash, wrap)?;
    let Some(token) = opened.folder_token else {
        return Err("folder wrap missing token".into());
    };
    Ok((token, opened.secret))
}

/// A file link's link secret (`#s=`), sealed as the console seals it: flag
/// [`FLAG_LINK_SECRET`] with no folder token, then the 32-byte secret. Every
/// recipient link is this kind (see `shares::recipients`). The same bytes as
/// [`seal_file_secret_with_key`] with a `ShareSecret::FileLink`, which
/// [`decode_plaintext`] reads back as that variant, never as a share key; kept
/// as its own call because a recipient link's secret is not a keystore row.
pub(crate) fn seal_file_link_secret_with_key(
    key: &WrapKey,
    owner_ss58: &str,
    share_token: &str,
    link_secret: &[u8; 32],
) -> std::result::Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    seal_file_link_secret_with_nonce(key, owner_ss58, share_token, link_secret, &nonce)
}

fn seal_file_link_secret_with_nonce(
    key: &WrapKey,
    owner_ss58: &str,
    share_token: &str,
    link_secret: &[u8; 32],
    nonce: &[u8; NONCE_LEN],
) -> std::result::Result<Vec<u8>, String> {
    let mut plaintext = Zeroizing::new(Vec::with_capacity(33));
    plaintext.push(FLAG_LINK_SECRET);
    plaintext.extend_from_slice(link_secret);
    let aad = bind_aad(owner_ss58, share_token);
    let cipher = XChaCha20Poly1305::new((&**key).into());
    let ciphertext = cipher
        .encrypt(XNonce::from_slice(nonce), Payload { msg: &plaintext, aad: &aad })
        .map_err(|_| "aead seal failed".to_string())?;
    let mut wrap = Vec::with_capacity(1 + NONCE_LEN + ciphertext.len());
    wrap.push(VERSION);
    wrap.extend_from_slice(nonce);
    wrap.extend_from_slice(&ciphertext);
    Ok(wrap)
}

/// Open a file link's wrap that carries a link secret, the twin of
/// [`seal_file_link_secret_with_key`]. Anything else (a share key, a
/// password blob, a folder wrap) is refused.
pub(crate) fn open_file_link_secret(
    key: &WrapKey,
    owner_ss58: &str,
    share_token: &str,
    wrap: &[u8],
) -> std::result::Result<Zeroizing<[u8; 32]>, String> {
    if wrap.len() < 1 + NONCE_LEN + 16 {
        return Err("owner wrap is truncated".into());
    }
    if wrap[0] != VERSION {
        return Err("unsupported owner wrap version".into());
    }
    let aad = bind_aad(owner_ss58, share_token);
    let cipher = XChaCha20Poly1305::new((&**key).into());
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(
                XNonce::from_slice(&wrap[1..=NONCE_LEN]),
                Payload {
                    msg: &wrap[(1 + NONCE_LEN)..],
                    aad: &aad,
                },
            )
            .map_err(|_| "owner wrap did not open".to_string())?,
    );
    match plaintext.split_first() {
        Some((&FLAG_LINK_SECRET, secret)) if secret.len() == 32 => {
            let mut out = Zeroizing::new([0u8; 32]);
            out.copy_from_slice(secret);
            Ok(out)
        }
        _ => Err("owner wrap is not a file link secret".into()),
    }
}

/// Mint-time push of recipient links' wraps: each token with its link secret,
/// sealed with an already derived wrap key. Best effort, like every push here.
pub(crate) async fn push_file_link_secrets(
    state: &crate::app_state::AppState,
    account_id: &str,
    key: &WrapKey,
    entries: &[(String, Zeroizing<[u8; 32]>)],
) {
    if entries.is_empty() {
        return;
    }
    let Some(t) = transport_for(state, account_id).await else {
        return;
    };
    let mut wraps = Vec::new();
    for (token, secret) in entries {
        match seal_file_link_secret_with_key(key, account_id, token, secret) {
            Ok(wrap) => wraps.push(serde_json::json!({ "token": token, "wrap": STANDARD.encode(wrap) })),
            Err(e) => debug!(error = %e, "recipient link owner-wrap seal skipped"),
        }
    }
    put_wrap_chunks(&state.api_client, &t.base_url.join(FILE_WRAPS_PATH), &t.bearer, wraps).await;
}

struct Opened {
    secret: ShareSecret,
    folder_token: Option<String>,
}

fn seal_with(
    key: &WrapKey,
    owner_ss58: &str,
    row_key: &str,
    secret: &ShareSecret,
    folder_token: Option<&str>,
    nonce: &[u8; NONCE_LEN],
) -> std::result::Result<Vec<u8>, String> {
    let plaintext = encode_plaintext(secret, folder_token)?;
    let aad = bind_aad(owner_ss58, row_key);
    let cipher = XChaCha20Poly1305::new((&**key).into());
    let ciphertext = cipher
        .encrypt(XNonce::from_slice(nonce), Payload { msg: &plaintext, aad: &aad })
        .map_err(|_| "aead seal failed".to_string())?;

    let mut wrap = Vec::with_capacity(1 + NONCE_LEN + ciphertext.len());
    wrap.push(VERSION);
    wrap.extend_from_slice(nonce);
    wrap.extend_from_slice(&ciphertext);
    Ok(wrap)
}

fn open_with(key: &WrapKey, owner_ss58: &str, row_key: &str, wrap: &[u8]) -> std::result::Result<Opened, String> {
    let min_len = 1 + NONCE_LEN + 16;
    if wrap.len() < min_len {
        return Err("owner wrap is truncated".into());
    }
    if wrap[0] != VERSION {
        return Err("unsupported owner wrap version".into());
    }
    let nonce = &wrap[1..=NONCE_LEN];
    let ciphertext = &wrap[(1 + NONCE_LEN)..];

    let aad = bind_aad(owner_ss58, row_key);
    let cipher = XChaCha20Poly1305::new((&**key).into());
    let plaintext = cipher
        .decrypt(XNonce::from_slice(nonce), Payload { msg: ciphertext, aad: &aad })
        .map_err(|_| "owner wrap did not open".to_string())?;
    decode_plaintext(&plaintext)
}

fn bind_aad(owner_ss58: &str, row_key: &str) -> Vec<u8> {
    let mut aad = Vec::with_capacity(owner_ss58.len() + 1 + row_key.len());
    aad.extend_from_slice(owner_ss58.as_bytes());
    aad.push(0);
    aad.extend_from_slice(row_key.as_bytes());
    aad
}

fn encode_plaintext(secret: &ShareSecret, folder_token: Option<&str>) -> std::result::Result<Vec<u8>, String> {
    if secret.is_folder_link() && folder_token.is_none() {
        return Err("folder link secret sealed without its token".into());
    }
    // The decoder tells the two link-secret kinds apart by the token alone.
    if secret.is_file_link() && folder_token.is_some() {
        return Err("file link secret sealed with a folder token".into());
    }
    let mut flags = 0u8;
    if secret.is_private() {
        flags |= FLAG_PRIVATE;
    }
    if folder_token.is_some() {
        flags |= FLAG_FOLDER_TOKEN;
    }
    if secret.is_folder_link() || secret.is_file_link() {
        flags |= FLAG_LINK_SECRET;
    }

    let mut out = Vec::new();
    out.push(flags);
    if let Some(token) = folder_token {
        let bytes = token.as_bytes();
        if bytes.is_empty() || bytes.len() > MAX_FOLDER_TOKEN_LEN {
            return Err("folder token length out of range".into());
        }
        out.push(u8::try_from(bytes.len()).expect("checked against MAX_FOLDER_TOKEN_LEN"));
        out.extend_from_slice(bytes);
    }
    match secret {
        ShareSecret::Public(k) | ShareSecret::FolderLink(k) | ShareSecret::FileLink(k) => out.extend_from_slice(k),
        ShareSecret::Private(blob) | ShareSecret::FolderLinkPrivate(blob) | ShareSecret::FileLinkPrivate(blob) => {
            if blob.len() != PRIVATE_BLOB_LEN {
                return Err("private wrap blob has wrong length".into());
            }
            out.extend_from_slice(blob);
        }
    }
    Ok(out)
}

fn decode_plaintext(plaintext: &[u8]) -> std::result::Result<Opened, String> {
    let Some((&flags, rest)) = plaintext.split_first() else {
        return Err("owner wrap plaintext is empty".into());
    };
    if flags & !(FLAG_PRIVATE | FLAG_FOLDER_TOKEN | FLAG_LINK_SECRET) != 0 {
        return Err("owner wrap has unknown flags".into());
    }
    let link_secret = flags & FLAG_LINK_SECRET != 0;

    let (folder_token, secret_bytes) = if flags & FLAG_FOLDER_TOKEN != 0 {
        let Some((&len, after_len)) = rest.split_first() else {
            return Err("folder token length missing".into());
        };
        let len = usize::from(len);
        if len == 0 || len > MAX_FOLDER_TOKEN_LEN || after_len.len() < len {
            return Err("folder token is truncated".into());
        }
        let (token_bytes, secret_bytes) = after_len.split_at(len);
        let token = String::from_utf8(token_bytes.to_vec()).map_err(|_| "folder token is not utf-8".to_string())?;
        (Some(token), secret_bytes)
    } else {
        (None, rest)
    };

    let secret = if flags & FLAG_PRIVATE != 0 {
        if secret_bytes.len() != PRIVATE_BLOB_LEN {
            return Err("private secret has wrong length".into());
        }
        let blob = secret_bytes.to_vec();
        match (link_secret, folder_token.is_some()) {
            (true, true) => ShareSecret::FolderLinkPrivate(blob),
            (true, false) => ShareSecret::FileLinkPrivate(blob),
            (false, _) => ShareSecret::Private(blob),
        }
    } else {
        if secret_bytes.len() != 32 {
            return Err("public secret has wrong length".into());
        }
        let mut key = [0u8; 32];
        key.copy_from_slice(secret_bytes);
        match (link_secret, folder_token.is_some()) {
            (true, true) => ShareSecret::FolderLink(key),
            (true, false) => ShareSecret::FileLink(key),
            (false, _) => ShareSecret::Public(key),
        }
    };

    Ok(Opened { secret, folder_token })
}

struct Transport {
    mnemonic: Zeroizing<String>,
    base_url: BaseUrl,
    bearer: String,
}

/// A base URL with the region sentinel already resolved away.
///
/// `get_server_url` returns `""` in auto-detect mode — the sentinel
/// `normalize_for_region_probe` writes for anyone on the legacy default URL,
/// which is most installs. `HcfsClient` races the regions on that sentinel,
/// but every request in this module is built by hand with `reqwest`, and
/// `reqwest` rejects a schemeless URL when it *builds* the request. Passing
/// the raw config value through therefore failed each wrap call before it
/// reached the network, disabling mint-time pushes, backfill and hydration
/// at once, and only at `debug!`.
///
/// The newtype is the guard: [`BaseUrl::resolve`] is the only constructor, so
/// a request here cannot be built from an unresolved value again.
struct BaseUrl(String);

impl BaseUrl {
    fn resolve(configured: &str) -> Self {
        Self(crate::sync::region::resolve_base_url(configured).trim_end_matches('/').to_string())
    }

    /// `path` is one of the `*_PATH` constants — it always starts with `/`.
    fn join(&self, path: &str) -> String {
        format!("{}{path}", self.0)
    }
}

async fn transport_for(state: &crate::app_state::AppState, account_id: &str) -> Option<Transport> {
    let pool = state.pool().ok()?;
    let mnemonic = crate::sync::mnemonic::get_mnemonic_for_account(state, account_id).await.ok()?;
    let base_url = BaseUrl::resolve(&crate::sync::remote::get_server_url(pool, account_id).await.ok()?);
    let bearer = get_api_token(pool, account_id).await.ok().flatten()?;
    Some(Transport { mnemonic, base_url, bearer })
}

/// PUT wraps for the given file-share secrets. Unknown tokens are
/// skipped by the server. Failures are logged, never returned.
async fn upload_file_wraps(
    http: &reqwest::Client,
    base_url: &BaseUrl,
    bearer: &str,
    key: &WrapKey,
    owner_ss58: &str,
    entries: &[(String, ShareSecret)],
) {
    if entries.is_empty() {
        return;
    }
    let mut wraps = Vec::new();
    for (token, secret) in entries {
        match seal_file_secret_with_key(key, owner_ss58, token, secret) {
            Ok(wrap) => wraps.push(serde_json::json!({
                "token": token,
                "wrap": STANDARD.encode(wrap),
            })),
            Err(e) => debug!(error = %e, "share owner-wrap seal skipped"),
        }
    }
    put_wrap_chunks(http, &base_url.join(FILE_WRAPS_PATH), bearer, wraps).await;
}

async fn upload_folder_wraps(
    http: &reqwest::Client,
    base_url: &BaseUrl,
    bearer: &str,
    key: &WrapKey,
    owner_ss58: &str,
    entries: &[(String, ShareSecret)],
) {
    if entries.is_empty() {
        return;
    }
    let mut wraps = Vec::new();
    for (token, secret) in entries {
        match seal_folder_secret_with_key(key, owner_ss58, token, secret) {
            Ok(wrap) => wraps.push(serde_json::json!({
                "token_hash": folder_share_token_hash(token),
                "wrap": STANDARD.encode(wrap),
            })),
            Err(e) => debug!(error = %e, "folder owner-wrap seal skipped"),
        }
    }
    put_wrap_chunks(http, &base_url.join(FOLDER_WRAPS_PATH), bearer, wraps).await;
}

async fn put_wrap_chunks(http: &reqwest::Client, url: &str, bearer: &str, wraps: Vec<serde_json::Value>) {
    if wraps.is_empty() {
        return;
    }
    for chunk in wraps.chunks(MAX_BATCH) {
        let res = http
            .put(url)
            .bearer_auth(bearer)
            .json(&serde_json::json!({ "wraps": chunk }))
            .send()
            .await;
        // A wrap that does not land leaves the share copyable on this device
        // only, with no user-visible symptom — so these are warnings, not
        // debug chatter. They are per batch of up to `MAX_BATCH`, not per row.
        match res {
            Ok(resp) if resp.status().is_success() => {}
            Ok(resp) => {
                warn!(url = %url, status = %resp.status(), "share owner-wrap PUT rejected");
            }
            Err(e) => warn!(url = %url, error = %e, "share owner-wrap PUT failed"),
        }
    }
}

/// Mint-time push. A share that was just created has no wrap on the
/// server by construction, so this needs none of the reconciliation
/// [`sync_file_wraps`] does — it is always exactly one new row.
pub(crate) async fn push_for_account(state: &crate::app_state::AppState, account_id: &str, entries: &[(String, ShareSecret)]) {
    if entries.is_empty() {
        return;
    }
    let Some(t) = transport_for(state, account_id).await else {
        return;
    };
    let Ok(key) = derive_wrap_key(t.mnemonic.as_str()) else {
        return;
    };
    upload_file_wraps(&state.api_client, &t.base_url, &t.bearer, &key, account_id, entries).await;
}

/// Mint-time push for a folder share. See [`push_for_account`].
pub(crate) async fn push_folder_for_account(state: &crate::app_state::AppState, account_id: &str, entries: &[(String, ShareSecret)]) {
    if entries.is_empty() {
        return;
    }
    let Some(t) = transport_for(state, account_id).await else {
        return;
    };
    let Ok(key) = derive_wrap_key(t.mnemonic.as_str()) else {
        return;
    };
    upload_folder_wraps(&state.api_client, &t.base_url, &t.bearer, &key, account_id, entries).await;
}

#[derive(Deserialize)]
struct FileWrapRow {
    share_token: String,
    #[serde(default)]
    owner_wrap: Option<String>,
}

#[derive(Deserialize)]
struct FolderWrapRow {
    token_hash: String,
    #[serde(default)]
    owner_wrap: Option<String>,
}

/// What [`sync_file_wraps`] could do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WrapsSynced {
    /// The listing was read, and every wrap that opened is in the keystore.
    Read,
    /// The account's phrase is not loaded (the Drive is locked here), so no
    /// wrap could be opened. Unlocking is what brings the keys.
    Locked,
    /// Nothing was read: no server, no bearer, or the listing failed.
    Unread,
}

/// Reconcile this device's keystore with the server's file-share wraps,
/// from a single listing fetch.
///
/// Hydrate first, then push only what the server says is missing. Both
/// halves of that are load-bearing. Pushing before hydrating re-sealed and
/// wrote straight back every wrap the device had just read from the
/// server. Pushing without the `owner_wrap: null` filter rewrote every row
/// this device held a key for on every open of Shared Links — a fresh
/// nonce and a new `BYTEA` write per row, per open, for a value that was
/// already correct.
///
/// The re-GET exists because the desktop's hcfs-client pin predates
/// `owner_wrap` on list rows; it is one request, and it is what makes the
/// filter possible at all.
pub(crate) async fn sync_file_wraps(
    state: &crate::app_state::AppState,
    account_id: &str,
    keystore: &SqliteShareKeystore,
    key_map: &mut HashMap<String, ShareSecret>,
    tokens: &[&str],
) -> WrapsSynced {
    if tokens.is_empty() {
        return WrapsSynced::Read;
    }
    let Some(t) = transport_for(state, account_id).await else {
        // Asked again only on this failure path, so an unlocked read costs
        // no second phrase lookup.
        return if crate::sync::mnemonic::get_mnemonic_for_account(state, account_id).await.is_err() {
            WrapsSynced::Locked
        } else {
            WrapsSynced::Unread
        };
    };
    let Ok(key) = derive_wrap_key(t.mnemonic.as_str()) else {
        return WrapsSynced::Unread;
    };
    let url = t.base_url.join(SHARES_LISTING_PATH);
    let rows = match fetch_json::<Vec<FileWrapRow>>(&state.api_client, &url, &t.bearer).await {
        Ok(rows) => rows,
        Err(e) => {
            // Without the listing there is nothing to hydrate and no way to
            // tell which rows still need a wrap, so both halves are skipped.
            warn!(url = %url, error = %e, "share owner-wrap listing failed; wraps not synced");
            return WrapsSynced::Unread;
        }
    };

    // The server just listed these as this account's own links, so a row from
    // before the `owner` column holding one is this account's: claim it, and
    // read the ones the caller still lacks, before any wrap is opened (a wrap
    // could not be stored over a row nobody owns yet).
    let missing: Vec<&str> = tokens.iter().copied().filter(|token| !key_map.contains_key(*token)).collect();
    if !missing.is_empty() {
        keystore
            .claim_listed(&super::keystore::hashes_of(rows.iter().map(|row| row.share_token.as_str())))
            .await;
        if let Ok(found) = keystore.get_many(&missing) {
            key_map.extend(found);
        }
    }

    let listed: HashSet<&str> = tokens.iter().copied().collect();
    let mut unwrapped: Vec<String> = Vec::new();
    for row in rows {
        if !listed.contains(row.share_token.as_str()) {
            continue;
        }
        let Some(b64) = row.owner_wrap.as_deref() else {
            // No wrap on the server: a candidate for the push below, but
            // only if this device turns out to hold the key.
            unwrapped.push(row.share_token);
            continue;
        };
        if key_map.contains_key(&row.share_token) {
            continue;
        }
        if let Some(secret) = hydrate_file_wrap(&key, account_id, keystore, &row.share_token, b64) {
            key_map.insert(row.share_token, secret);
        }
    }

    let to_push: Vec<(String, ShareSecret)> = unwrapped
        .into_iter()
        .filter_map(|token| key_map.get(&token).map(|secret| (token, secret.clone())))
        .collect();
    upload_file_wraps(&state.api_client, &t.base_url, &t.bearer, &key, account_id, &to_push).await;
    WrapsSynced::Read
}

/// Store a secret an owner wrap just gave back. The caller uses the secret
/// whether or not this stores it: the wrap opened under this account's own
/// key, so it is this account's. The store may refuse it (a row it cannot
/// read or replace, such as one from before rows had owners, or a locked
/// keystore) and that row is left exactly as it is; the key then comes from
/// the server again next time.
fn keep_opened(keystore: &SqliteShareKeystore, token: &str, secret: &ShareSecret) {
    if let Err(e) = keystore.put(token, secret) {
        debug!(error = %e, "a share key from its owner wrap was used but not stored here");
    }
}

/// A file share's secret from its base64 owner wrap, kept here when the
/// store takes it and returned either way ([`keep_opened`]).
fn hydrate_file_wrap(key: &WrapKey, account_id: &str, keystore: &SqliteShareKeystore, token: &str, b64: &str) -> Option<ShareSecret> {
    let wrap = STANDARD.decode(b64).ok()?;
    let secret = open_file_secret(key, account_id, token, &wrap).ok()?;
    keep_opened(keystore, token, &secret);
    Some(secret)
}

/// The folder-share twin of [`hydrate_file_wrap`]: the token and secret.
fn hydrate_folder_wrap(
    key: &WrapKey,
    account_id: &str,
    keystore: &SqliteShareKeystore,
    token_hash: &str,
    b64: &str,
) -> Option<(String, ShareSecret)> {
    let wrap = STANDARD.decode(b64).ok()?;
    let (token, secret) = open_folder_secret(key, account_id, token_hash, &wrap).ok()?;
    keep_opened(keystore, &token, &secret);
    Some((token, secret))
}

/// The folder-share twin of [`sync_file_wraps`], addressed by `token_hash`
/// because the plaintext token is never echoed after create. Same order and
/// same `owner_wrap: null` filter, for the same reasons.
pub(crate) async fn sync_folder_wraps(
    state: &crate::app_state::AppState,
    account_id: &str,
    keystore: &SqliteShareKeystore,
    secrets_by_hash: &mut HashMap<String, (String, ShareSecret)>,
    token_hashes: &[String],
) {
    if token_hashes.is_empty() {
        return;
    }
    let Some(t) = transport_for(state, account_id).await else {
        return;
    };
    let Ok(key) = derive_wrap_key(t.mnemonic.as_str()) else {
        return;
    };
    let url = t.base_url.join(FOLDER_SHARES_LISTING_PATH);
    let rows = match fetch_json::<Vec<FolderWrapRow>>(&state.api_client, &url, &t.bearer).await {
        Ok(rows) => rows,
        Err(e) => {
            warn!(url = %url, error = %e, "folder owner-wrap listing failed; wraps not synced");
            return;
        }
    };

    let listed: HashSet<&str> = token_hashes.iter().map(String::as_str).collect();
    let mut unwrapped: Vec<String> = Vec::new();
    for row in rows {
        if !listed.contains(row.token_hash.as_str()) {
            continue;
        }
        let Some(b64) = row.owner_wrap.as_deref() else {
            unwrapped.push(row.token_hash);
            continue;
        };
        if secrets_by_hash.contains_key(&row.token_hash) {
            continue;
        }
        if let Some(opened) = hydrate_folder_wrap(&key, account_id, keystore, &row.token_hash, b64) {
            secrets_by_hash.insert(row.token_hash, opened);
        }
    }

    // The upload seals from the plaintext token (it derives the row key
    // itself), so a hash this device cannot resolve to a token is simply
    // not pushable — which is exactly the row that has no wrap yet and no
    // local secret either.
    let to_push: Vec<(String, ShareSecret)> = unwrapped.into_iter().filter_map(|hash| secrets_by_hash.get(&hash).cloned()).collect();
    upload_folder_wraps(&state.api_client, &t.base_url, &t.bearer, &key, account_id, &to_push).await;
}

/// GET a JSON listing. The error is a message rather than `()` so the caller
/// can say *why* the sync was skipped — a silent `Err(())` is what let a
/// schemeless URL disable this whole feature unnoticed. Neither listing URL
/// carries a share token, so echoing it is safe.
async fn fetch_json<T: for<'de> Deserialize<'de>>(http: &reqwest::Client, url: &str, bearer: &str) -> std::result::Result<T, String> {
    let resp = http.get(url).bearer_auth(bearer).send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {status}"));
    }
    resp.json::<T>().await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
    const SS58: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
    const FILE_TOKEN: &str = "abcdefghijabcdefghijab";
    const FOLDER_TOKEN: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq";
    /// Synthetic, not a real `wrap_share_key` output — that carries a
    /// random Argon2id salt and could not be frozen. The point is the
    /// `FLAG_PRIVATE` bit and the 89-vs-32 length branch.
    const PRIVATE_BLOB: [u8; PRIVATE_BLOB_LEN] = [0x33u8; PRIVATE_BLOB_LEN];

    /// A recipient link's wrap, sealed by the console (flag 0x04, no folder
    /// token): it opens here to the same link secret, a fixed-nonce seal here
    /// gives the console's bytes, and the share-key decoder still refuses it.
    #[test]
    fn a_file_link_secret_wrap_matches_the_consoles_bytes() {
        let f: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/share_recipient_vectors.json"
        )))
        .unwrap();
        let w = &f["file_link_wrap"];
        let token = w["share_token"].as_str().unwrap();
        let secret: [u8; 32] = hex::decode(w["link_secret_hex"].as_str().unwrap()).unwrap().try_into().unwrap();
        let nonce: [u8; NONCE_LEN] = hex::decode(w["nonce_hex"].as_str().unwrap()).unwrap().try_into().unwrap();
        let wrap = STANDARD.decode(w["wrap_b64"].as_str().unwrap()).unwrap();
        let key = derive_wrap_key(f["mnemonic"].as_str().unwrap()).unwrap();
        let owner = f["owner_ss58"].as_str().unwrap();

        assert_eq!(*open_file_link_secret(&key, owner, token, &wrap).unwrap(), secret);
        assert_eq!(seal_file_link_secret_with_nonce(&key, owner, token, &secret, &nonce).unwrap(), wrap);
        assert_eq!(
            open_file_secret(&key, owner, token, &wrap).unwrap(),
            ShareSecret::FileLink(secret),
            "a link secret reads back as a file link secret, never as a share key"
        );
        assert_eq!(
            seal_with(&key, owner, token, &ShareSecret::FileLink(secret), None, &nonce).unwrap(),
            wrap,
            "the keystore codec seals a file link secret to the same bytes"
        );
        assert!(open_file_link_secret(&key, owner, "another-token", &wrap).is_err(), "bound to its token");
    }

    #[test]
    fn a_share_key_wrap_is_not_a_file_link_secret() {
        let key = derive_wrap_key(MNEMONIC).unwrap();
        let wrap = seal_file_secret_with_key(&key, SS58, FILE_TOKEN, &ShareSecret::Public([5u8; 32])).unwrap();
        assert!(open_file_link_secret(&key, SS58, FILE_TOKEN, &wrap).is_err());
        let sealed = seal_file_link_secret_with_key(&key, SS58, FILE_TOKEN, &[6u8; 32]).unwrap();
        assert_eq!(*open_file_link_secret(&key, SS58, FILE_TOKEN, &sealed).unwrap(), [6u8; 32]);
    }

    fn key() -> WrapKey {
        derive_wrap_key(MNEMONIC).unwrap()
    }

    /// Every URL this module builds, from the base a given `hcfs_config`
    /// value resolves to. Mirrors the four `format!`s in the request paths.
    fn endpoints_for(configured: &str) -> Vec<String> {
        let base = BaseUrl::resolve(configured);
        [SHARES_LISTING_PATH, FOLDER_SHARES_LISTING_PATH, FILE_WRAPS_PATH, FOLDER_WRAPS_PATH]
            .iter()
            .map(|path| base.join(path))
            .collect()
    }

    /// The regression. `get_server_url` hands back `""` for every install on
    /// the legacy default URL, and the old code concatenated that straight
    /// into the path — `reqwest` then failed at *builder* time with no
    /// request sent, so no wrap was ever pushed or hydrated.
    #[test]
    fn auto_detect_server_url_still_builds_absolute_endpoints() {
        for url in endpoints_for("") {
            let parsed = reqwest::Url::parse(&url).unwrap_or_else(|e| panic!("{url} must be absolute: {e}"));
            assert!(parsed.has_host(), "{url} must carry a host");
        }
    }

    #[test]
    fn explicit_server_url_is_used_verbatim() {
        let urls = endpoints_for("https://eu-central-1-arion.hippius.com");
        assert!(
            urls.iter().all(|u| u.starts_with("https://eu-central-1-arion.hippius.com/v1/")),
            "{urls:?}"
        );
    }

    /// `BaseUrl::join` concatenates verbatim, and a host-relative path that
    /// lost its leading slash still parses as a URL — it just points at the
    /// wrong host. Pin the one thing `Url::parse` cannot catch for us.
    #[test]
    fn every_endpoint_path_is_rooted() {
        for path in [SHARES_LISTING_PATH, FOLDER_SHARES_LISTING_PATH, FILE_WRAPS_PATH, FOLDER_WRAPS_PATH] {
            assert!(path.starts_with('/'), "{path} must start with '/'");
        }
    }

    /// A stored URL with a trailing slash must not produce `//v1/...`; the
    /// server routes that as a different path.
    #[test]
    fn trailing_slash_in_the_stored_url_is_dropped_once() {
        for url in endpoints_for("https://example.test/") {
            assert!(url.starts_with("https://example.test/v1/"), "{url}");
        }
    }

    #[test]
    fn frozen_vector_matches_hcfs_client() {
        let secret = ShareSecret::Public([0x11u8; 32]);
        let nonce = [0x22u8; NONCE_LEN];
        let wrap = seal_with(&key(), SS58, FILE_TOKEN, &secret, None, &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            "01222222222222222222222222222222222222222222222222676b467839d9819c63b5c24cbf8b0e57e65d23673efbe1f99259db781ae28a7f0a74a7aa204ac51556007d805d2f74f138",
        );
        let opened = open_file_secret(&key(), SS58, FILE_TOKEN, &wrap).unwrap();
        assert_eq!(opened, secret);
    }

    #[test]
    fn frozen_vector_public_folder_matches_hcfs_client() {
        let secret = ShareSecret::Public([0x11u8; 32]);
        let nonce = [0x22u8; NONCE_LEN];
        let row_key = folder_share_token_hash(FOLDER_TOKEN);
        let wrap = seal_with(&key(), SS58, &row_key, &secret, Some(FOLDER_TOKEN), &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            "012222222222222222222222222222222222222222222222226551162b6b8cd5cb35ec9a17e5d65208b81c63247cbea5bed41093336a91f80a7e4121d094030bc9dd2ed175cddf9baa2361676210b7f4e34c659feed9f8fcfde056e463b4fc887db5c95beea69ee55fa2ceed7f7c1bdb594a7d336bc8",
        );
        let (token, opened) = open_folder_secret(&key(), SS58, &row_key, &wrap).unwrap();
        assert_eq!(token, FOLDER_TOKEN);
        assert_eq!(opened, secret);
    }

    /// The public vectors above cannot catch a `FLAG_PRIVATE` or a
    /// 89-vs-32 length divergence, and that is where a bug is worst:
    /// opening a password-wrap blob as a raw key would let this device
    /// offer a `#k=` URL for a password-protected share.
    #[test]
    fn frozen_vector_private_file_matches_hcfs_client() {
        let secret = ShareSecret::Private(PRIVATE_BLOB.to_vec());
        let nonce = [0x22u8; NONCE_LEN];
        let wrap = seal_with(&key(), SS58, FILE_TOKEN, &secret, None, &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            "012222222222222222222222222222222222222222222222226649645a1bfba3be4197e06e9da92c75c47f01451cd9c3dbb07bf95a38c0a85d2814758bce5a539683738d368ffdb988014345403295d6c16e47bdccfbdadedfc274c64196deaa5f97eb79cc841c5f6ce9c179b37f7bdd6aa735819c3ab7e5b81e9a7f452f9a82d54f89",
        );
        let opened = open_file_secret(&key(), SS58, FILE_TOKEN, &wrap).unwrap();
        assert!(opened.is_private(), "a password-protected share must never open as a #k= key");
        assert_eq!(opened, secret);
    }

    #[test]
    fn frozen_vector_private_folder_matches_hcfs_client() {
        let secret = ShareSecret::Private(PRIVATE_BLOB.to_vec());
        let nonce = [0x22u8; NONCE_LEN];
        let row_key = folder_share_token_hash(FOLDER_TOKEN);
        let wrap = seal_with(&key(), SS58, &row_key, &secret, Some(FOLDER_TOKEN), &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            "012222222222222222222222222222222222222222222222226451162b6b8cd5cb35ec9a17e5d65208b81c63247cbea5bed41093336a91f80a7e4121d094030bc9dd2ed175cdfdb988014345403295d6c16e47bdccfbdadedfc274c64196deaa5f97eb79cc841c5f6ce9c179b37f7bdd6aa7356dfe0cbcedabcf305709643c1c579d073be2555a9013882b8b21a28c9a1019bc4afda1e80cb8f2aa635726350bf83296ebc733892113f5e8c8f6ece9",
        );
        let (token, opened) = open_folder_secret(&key(), SS58, &row_key, &wrap).unwrap();
        assert_eq!(token, FOLDER_TOKEN);
        assert!(opened.is_private());
        assert_eq!(opened, secret);
    }

    /// hcfs-client's `FROZEN_FOLDER_LINK_WRAP` (`share_wrap.rs`), same inputs:
    /// the flag byte is `FOLDER_TOKEN | LINK_SECRET`. A desktop that sealed a
    /// link secret without flag 0x04 would let other devices rebuild it as a
    /// `#k=` link that opens nothing.
    #[test]
    fn frozen_vector_folder_link_matches_hcfs_client() {
        let secret = ShareSecret::FolderLink([0x11u8; 32]);
        let nonce = [0x22u8; NONCE_LEN];
        let row_key = folder_share_token_hash(FOLDER_TOKEN);
        let wrap = seal_with(&key(), SS58, &row_key, &secret, Some(FOLDER_TOKEN), &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            concat!(
                "012222222222222222222222222222222222222222222222226151162b6b8cd5",
                "cb35ec9a17e5d65208b81c63247cbea5bed41093336a91f80a7e4121d094030b",
                "c9dd2ed175cddf9baa2361676210b7f4e34c659feed9f8fcfde056e463b4fc88",
                "7db5c95beea63cf98a4dbbce951d4121c805d72881df",
            ),
        );
        let (token, opened) = open_folder_secret(&key(), SS58, &row_key, &wrap).unwrap();
        assert_eq!(token, FOLDER_TOKEN);
        assert_eq!(opened, secret);
    }

    /// hcfs-client's `FROZEN_FOLDER_LINK_PRIVATE_WRAP`, same inputs.
    #[test]
    fn frozen_vector_folder_link_private_matches_hcfs_client() {
        let secret = ShareSecret::FolderLinkPrivate(PRIVATE_BLOB.to_vec());
        let nonce = [0x22u8; NONCE_LEN];
        let row_key = folder_share_token_hash(FOLDER_TOKEN);
        let wrap = seal_with(&key(), SS58, &row_key, &secret, Some(FOLDER_TOKEN), &nonce).unwrap();
        assert_eq!(
            hex::encode(&wrap),
            concat!(
                "012222222222222222222222222222222222222222222222226051162b6b8cd5",
                "cb35ec9a17e5d65208b81c63247cbea5bed41093336a91f80a7e4121d094030b",
                "c9dd2ed175cdfdb988014345403295d6c16e47bdccfbdadedfc274c64196deaa",
                "5f97eb79cc841c5f6ce9c179b37f7bdd6aa7356dfe0cbcedabcf305709643c1c",
                "579d073be2555a9013882b8b21a28c9a1019bc4afda1e80cb8f2aa63572635dd",
                "902cd3cb118c36216bb25565872128",
            ),
        );
        let (token, opened) = open_folder_secret(&key(), SS58, &row_key, &wrap).unwrap();
        assert_eq!(token, FOLDER_TOKEN);
        assert_eq!(opened, secret);
    }

    /// Every folder secret this codec seals opens in hcfs-client (and so on
    /// the console and other devices), and the reverse, variant for variant.
    #[test]
    fn folder_wraps_interoperate_with_hcfs_client_both_ways() {
        use hcfs_client::client::share_wrap::{OwnerWrapContext, open_folder_owner_secret, seal_folder_owner_secret};

        let row_key = folder_share_token_hash(FOLDER_TOKEN);
        let ctx = OwnerWrapContext {
            master_mnemonic: MNEMONIC,
            owner_ss58: SS58,
            row_key: &row_key,
        };
        for secret in [
            ShareSecret::Public([0x11u8; 32]),
            ShareSecret::Private(PRIVATE_BLOB.to_vec()),
            ShareSecret::FolderLink([0x5Au8; 32]),
            ShareSecret::FolderLinkPrivate(PRIVATE_BLOB.to_vec()),
        ] {
            let ours = seal_folder_secret_with_key(&key(), SS58, FOLDER_TOKEN, &secret).unwrap();
            let (token, opened) = open_folder_owner_secret(ctx, &ours).unwrap();
            assert_eq!((token.as_str(), &opened), (FOLDER_TOKEN, &secret));

            let theirs = seal_folder_owner_secret(MNEMONIC, SS58, FOLDER_TOKEN, &secret).unwrap();
            let (token, opened) = open_folder_secret(&key(), SS58, &row_key, &theirs).unwrap();
            assert_eq!((token.as_str(), &opened), (FOLDER_TOKEN, &secret));
        }
    }

    /// A link secret names a folder link; sealing one as a file share has no
    /// token to rebuild the link from, so it is refused.
    #[test]
    fn a_link_secret_cannot_be_sealed_as_a_file_share() {
        for secret in [
            ShareSecret::FolderLink([0x5Au8; 32]),
            ShareSecret::FolderLinkPrivate(PRIVATE_BLOB.to_vec()),
        ] {
            assert!(seal_file_secret_with_key(&key(), SS58, FILE_TOKEN, &secret).is_err());
        }
    }

    #[test]
    fn file_open_rejects_a_folder_wrap() {
        let secret = ShareSecret::Public([0x11u8; 32]);
        let wrap = seal_folder_secret_with_key(&key(), SS58, FOLDER_TOKEN, &secret).unwrap();
        assert!(open_file_secret(&key(), SS58, FOLDER_TOKEN, &wrap).is_err());
    }

    #[test]
    fn folder_open_rejects_a_file_wrap() {
        let secret = ShareSecret::Public([0x11u8; 32]);
        let wrap = seal_file_secret_with_key(&key(), SS58, FILE_TOKEN, &secret).unwrap();
        assert!(open_folder_secret(&key(), SS58, FILE_TOKEN, &wrap).is_err());
    }

    /// hcfs-client's `FROZEN_FILE_LINK_WRAP` and `FROZEN_FILE_LINK_PRIVATE_WRAP`
    /// (`share_wrap.rs`, thenervelab/hcfs#1262), same inputs: the flag byte is
    /// `LINK_SECRET` with no folder token. A desktop that sealed a file link
    /// secret without flag 0x04 would let other devices rebuild it as a `#k=`
    /// link that opens nothing.
    #[test]
    fn frozen_vector_file_link_matches_hcfs_client() {
        let nonce = [0x22u8; NONCE_LEN];
        for (secret, frozen) in [
            (
                ShareSecret::FileLink([0x11u8; 32]),
                concat!(
                    "01222222222222222222222222222222222222222222222222636b467839d9819c",
                    "63b5c24cbf8b0e57e65d23673efbe1f99259db781ae28a7f0aaa933c9205444f",
                    "ace4662e4f6aedca41",
                ),
            ),
            (
                ShareSecret::FileLinkPrivate(PRIVATE_BLOB.to_vec()),
                concat!(
                    "012222222222222222222222222222222222222222222222226249645a1bfba3",
                    "be4197e06e9da92c75c47f01451cd9c3dbb07bf95a38c0a85d2814758bce5a53",
                    "9683738d368ffdb988014345403295d6c16e47bdccfbdadedfc274c64196deaa",
                    "5f97eb79cc841c5f6ce9c179b37f7bdd6aa735f1b48e0205f52acca5e79d21e8",
                    "2e6580",
                ),
            ),
        ] {
            let wrap = seal_with(&key(), SS58, FILE_TOKEN, &secret, None, &nonce).unwrap();
            assert_eq!(hex::encode(&wrap), frozen, "{secret:?}");
            assert_eq!(open_file_secret(&key(), SS58, FILE_TOKEN, &wrap).unwrap(), secret);
            assert!(open_folder_secret(&key(), SS58, FILE_TOKEN, &wrap).is_err());
        }
    }

    /// Every file secret this codec seals opens in hcfs-client (and so on the
    /// console and other devices), and the reverse, variant for variant.
    #[test]
    fn file_wraps_interoperate_with_hcfs_client_both_ways() {
        use hcfs_client::client::share_wrap::{OwnerWrapContext, open_file_owner_secret, seal_file_owner_secret};

        let ctx = OwnerWrapContext {
            master_mnemonic: MNEMONIC,
            owner_ss58: SS58,
            row_key: FILE_TOKEN,
        };
        for secret in [
            ShareSecret::Public([0x11u8; 32]),
            ShareSecret::Private(PRIVATE_BLOB.to_vec()),
            ShareSecret::FileLink([0x5Au8; 32]),
            ShareSecret::FileLinkPrivate(PRIVATE_BLOB.to_vec()),
        ] {
            let ours = seal_file_secret_with_key(&key(), SS58, FILE_TOKEN, &secret).unwrap();
            assert_eq!(open_file_owner_secret(ctx, &ours).unwrap(), secret);

            let theirs = seal_file_owner_secret(ctx, &secret).unwrap();
            assert_eq!(open_file_secret(&key(), SS58, FILE_TOKEN, &theirs).unwrap(), secret);
        }
    }

    /// A file link secret has no folder token to travel with; sealing one as a
    /// folder share would reopen as a folder link secret, so it is refused.
    #[test]
    fn a_file_link_secret_cannot_be_sealed_as_a_folder_share() {
        for secret in [ShareSecret::FileLink([0x5Au8; 32]), ShareSecret::FileLinkPrivate(PRIVATE_BLOB.to_vec())] {
            assert!(seal_folder_secret_with_key(&key(), SS58, FOLDER_TOKEN, &secret).is_err());
        }
    }

    /// A keystore whose `put` refuses `token`: an unowned row from before
    /// rows had owners already holds it.
    async fn keystore_refusing(token: &str) -> (tempfile::TempDir, sqlx::SqlitePool, SqliteShareKeystore) {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        let dir = tempfile::TempDir::new().expect("tempdir");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", dir.path().join("t.db").display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) VALUES (?, '', 'public', ?, 0)")
            .bind(token)
            .bind([7u8; 32].to_vec())
            .execute(&pool)
            .await
            .expect("legacy row");
        let ks = SqliteShareKeystore::for_account(pool.clone(), SS58, crate::shares::keystore::test_seal(SS58));
        (dir, pool, ks)
    }

    async fn legacy_row(pool: &sqlx::SqlitePool, token: &str) -> (String, Vec<u8>) {
        sqlx::query_as("SELECT owner, share_key FROM share_keystore WHERE share_token = ?")
            .bind(token)
            .fetch_one(pool)
            .await
            .expect("row")
    }

    /// A secret an owner wrap opened is used even when the store refuses to
    /// keep it, and the refusing row is left exactly as it was.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_wrap_opened_secret_is_used_even_when_the_store_refuses_it() {
        let key = derive_wrap_key(MNEMONIC).expect("wrap key");
        let secret = ShareSecret::Public([3u8; 32]);

        let (_dir, pool, ks) = keystore_refusing(FILE_TOKEN).await;
        let wrap = STANDARD.encode(seal_file_secret_with_key(&key, SS58, FILE_TOKEN, &secret).expect("seal"));
        assert_eq!(hydrate_file_wrap(&key, SS58, &ks, FILE_TOKEN, &wrap), Some(secret.clone()));
        assert_eq!(
            legacy_row(&pool, FILE_TOKEN).await,
            (String::new(), vec![7u8; 32]),
            "the old row is untouched"
        );

        let (_dir, pool, ks) = keystore_refusing(FOLDER_TOKEN).await;
        let hash = folder_share_token_hash(FOLDER_TOKEN);
        let wrap = STANDARD.encode(seal_folder_secret_with_key(&key, SS58, FOLDER_TOKEN, &secret).expect("seal"));
        assert_eq!(
            hydrate_folder_wrap(&key, SS58, &ks, &hash, &wrap),
            Some((FOLDER_TOKEN.to_string(), secret))
        );
        assert_eq!(legacy_row(&pool, FOLDER_TOKEN).await, (String::new(), vec![7u8; 32]));
    }
}
