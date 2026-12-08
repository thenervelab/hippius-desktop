//! Saved NDAs: the owner's short list of NDA texts to reuse across file and
//! folder links, kept in the account's sealed blob on the server
//! (`account_blobs`, hcfs #1422/#1423), so a list saved on one device opens on
//! every other one and in the web console.
//!
//! The format is the console's, byte for byte (`SAVED-NDAS.md` and
//! `nda-library.ts` in the console repo):
//!
//! ```text
//! list = UTF-8 JSON {"version":1,"ndas":[{"id","title","text","updatedAt"}]}
//! key  = BLAKE3 derive_key("hippius.console.saved-ndas.v1", BIP-39 seed[0..32])
//! aad  = "hippius.console.saved-ndas.v1:<account ss58>"
//! blob = 0x01 || nonce (24) || XChaCha20-Poly1305(list), standard base64
//! ```
//!
//! Pinned against blobs sealed by the console's own code
//! (`tests/fixtures/saved_ndas_vectors.json`).
//!
//! Server routes (owner bearer, behind `account_blobs`):
//!
//! - `GET /v1/account/blobs/saved-ndas` → `{blob, version}`, `404` without one.
//! - `PUT /v1/account/blobs/saved-ndas` `{blob, version?}` → `{version}`. A
//!   write names the version it replaces, or leaves it out to create the
//!   blob; anything else is `409 version_conflict` and writes nothing.
//!
//! Every change reads the list first and makes the one change to what it
//! read. On a conflict (another device wrote in between) it reads again and
//! makes the same change to that list, so no device's save is lost. A blob
//! that does not open here (another key, or a newer list version) reads as
//! empty and is never written over. Choosing a saved NDA only copies its text
//! into the link's own NDA editor; editing or deleting a saved one later
//! never changes a link.

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use bip39::Mnemonic;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng, Payload, rand_core::RngCore};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use tracing::debug;
use zeroize::Zeroizing;

use super::insights::{Api, REQUEST_TIMEOUT, UNREACHABLE, capabilities_checked, transport};
use super::nda::MAX_NDA_TEXT_BYTES;
use crate::app_state::AppState;
use crate::error::{AppError, Result};

/// The BLAKE3 `derive_key` context of the list's key, also the start of its
/// additional data. The console's `SAVED_NDAS_KDF_CONTEXT`.
pub const SAVED_NDAS_KDF_CONTEXT: &str = "hippius.console.saved-ndas.v1";
/// The list's JSON `version`. A list with another one is left alone.
const LIST_VERSION: u64 = 1;
/// The first byte of a sealed blob.
const SEALED_VERSION: u8 = 1;
const NONCE_LEN: usize = 24;
const TAG_LEN: usize = 16;
/// The most texts a list keeps, and the longest title, in characters.
pub const MAX_SAVED_NDAS: usize = 50;
pub const MAX_NDA_TITLE: usize = 80;
/// The server's cap on a blob, after base64 decoding.
pub const MAX_ACCOUNT_BLOB_BYTES: usize = 256 * 1024;
/// The blob's name in the server's fixed list.
const BLOB_NAME: &str = "saved-ndas";
/// How many times a change is made again over a newer version.
const CONFLICT_RETRIES: usize = 3;

pub const SAVED_NDAS_FULL: &str = "Your saved NDAs are full. Delete one to save another.";
pub const SAVED_NDAS_LOCKED: &str = "Unlock your Drive to use your saved NDAs.";
pub const SAVED_NDAS_UNREADABLE: &str = "Your saved NDAs can't be opened on this computer, so they can't be changed here.";
const SAVED_NDAS_UNAVAILABLE: &str = "Saved NDAs aren't available yet.";
const SAVED_NDA_GONE: &str = "That NDA isn't in your saved NDAs any more.";
const TEXT_EMPTY: &str = "Write the text first.";
const TEXT_TOO_LONG: &str = "The text is too long.";
const COULDNT_SAVE: &str = "Couldn't save your NDAs. Try again.";
const TOO_MANY_CHANGES: &str = "Too many changes to your saved NDAs in a short time. Try again later.";
const SIGN_IN_AGAIN: &str = "Sign in again to use your saved NDAs.";

// ─── The list ──────────────────────────────────────────────────────────────

/// One saved NDA, as stored in the list and as the app shows it. The field
/// order is the console's, so a list serializes to the console's exact JSON.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SavedNda {
    /// Random, 24 lowercase hex characters. Never reused.
    pub id: String,
    /// What the picker shows.
    pub title: String,
    /// The text, placeholders included.
    pub text: String,
    /// RFC 3339, when it was last saved.
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
}

/// The list, most recently saved first.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SavedNdaList {
    pub ndas: Vec<SavedNda>,
}

#[derive(Serialize)]
struct WireList<'a> {
    version: u64,
    ndas: &'a [SavedNda],
}

/// The list as the console writes it: `{"version":1,"ndas":[...]}`.
fn serialize_list(list: &SavedNdaList) -> String {
    // A struct of strings and a number always serializes.
    serde_json::to_string(&WireList {
        version: LIST_VERSION,
        ndas: &list.ndas,
    })
    .unwrap_or_default()
}

/// A list read from a blob, keeping only well formed entries (an id, a title,
/// a non-empty text and a time), at most [`MAX_SAVED_NDAS`]. `None` for
/// anything that is not a version 1 list.
fn parse_list(json: &str) -> Option<SavedNdaList> {
    let raw: serde_json::Value = serde_json::from_str(json).ok()?;
    if raw.get("version").and_then(serde_json::Value::as_u64) != Some(LIST_VERSION) {
        return None;
    }
    let items = raw.get("ndas")?.as_array()?;
    let field = |item: &serde_json::Value, key: &str| item.get(key).and_then(serde_json::Value::as_str).map(str::to_owned);
    let ndas = items
        .iter()
        .filter_map(|item| {
            let (id, title, text, updated_at) = (field(item, "id")?, field(item, "title")?, field(item, "text")?, field(item, "updatedAt")?);
            (!id.is_empty() && !text.is_empty() && !updated_at.is_empty()).then_some(SavedNda { id, title, text, updated_at })
        })
        .take(MAX_SAVED_NDAS)
        .collect();
    Some(SavedNdaList { ndas })
}

/// A title from the text's first non-empty line, when the owner gave none:
/// the console's `titleFromText`.
fn title_from_text(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("NDA");
    if line.chars().count() > MAX_NDA_TITLE {
        let cut: String = line.chars().take(MAX_NDA_TITLE - 3).collect();
        format!("{}...", cut.trim_end())
    } else {
        line.to_string()
    }
}

fn new_id() -> String {
    let mut bytes = [0u8; 12];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn now_rfc3339() -> String {
    // The same shape as JavaScript's `toISOString`: milliseconds and `Z`.
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// What the owner asked to save: a new entry without an id, or a change to
/// the entry with that id.
#[derive(Debug, Clone, Default)]
struct Entry {
    id: Option<String>,
    title: Option<String>,
    text: String,
}

/// The list with `entry` saved at the top, as the console's `upsertSavedNda`:
/// an entry with a known id is replaced, anything else is added with a new
/// id. Refused for an empty or too long text and on a full list.
fn upsert(list: &SavedNdaList, entry: &Entry, now: &str) -> Result<(SavedNdaList, SavedNda)> {
    let text = entry.text.trim();
    if text.is_empty() {
        return Err(AppError::Validation(TEXT_EMPTY.into()));
    }
    if text.len() > MAX_NDA_TEXT_BYTES {
        return Err(AppError::Validation(TEXT_TOO_LONG.into()));
    }
    let title: String = match entry.title.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) => t.to_string(),
        None => title_from_text(text),
    }
    .chars()
    .take(MAX_NDA_TITLE)
    .collect();
    let existing = entry.id.as_deref().and_then(|id| list.ndas.iter().find(|n| n.id == id));
    let saved = SavedNda {
        id: existing.map_or_else(new_id, |n| n.id.clone()),
        title,
        text: text.to_string(),
        updated_at: now.to_string(),
    };
    let rest: Vec<SavedNda> = list.ndas.iter().filter(|n| n.id != saved.id).cloned().collect();
    if existing.is_none() && rest.len() >= MAX_SAVED_NDAS {
        return Err(AppError::Validation(SAVED_NDAS_FULL.into()));
    }
    let mut ndas = Vec::with_capacity(rest.len() + 1);
    ndas.push(saved.clone());
    ndas.extend(rest);
    Ok((SavedNdaList { ndas }, saved))
}

/// The entry `id` renamed, its text kept. It moves to the top like any save,
/// since the list stays most recently saved first.
fn rename(list: &SavedNdaList, id: &str, title: &str, now: &str) -> Result<(SavedNdaList, SavedNda)> {
    let Some(current) = list.ndas.iter().find(|n| n.id == id) else {
        return Err(AppError::Validation(SAVED_NDA_GONE.into()));
    };
    let entry = Entry {
        id: Some(id.to_string()),
        title: Some(title.to_string()),
        text: current.text.clone(),
    };
    upsert(list, &entry, now)
}

fn remove(list: &SavedNdaList, id: &str) -> SavedNdaList {
    SavedNdaList {
        ndas: list.ndas.iter().filter(|n| n.id != id).cloned().collect(),
    }
}

// ─── Sealing ───────────────────────────────────────────────────────────────

/// The list's key.
pub(crate) type ListKey = Zeroizing<[u8; 32]>;

/// BLAKE3 `derive_key` over the first 32 bytes of the mnemonic's BIP-39 seed
/// (no passphrase): the console's `savedNdasKey`.
pub(crate) fn derive_list_key(mnemonic: &str) -> std::result::Result<ListKey, String> {
    let mnemonic = Mnemonic::from_str(mnemonic.trim()).map_err(|e| e.to_string())?;
    let mut seed = mnemonic.to_seed("");
    let key = blake3::derive_key(SAVED_NDAS_KDF_CONTEXT, &seed[..32]);
    seed.fill(0);
    Ok(Zeroizing::new(key))
}

fn aad(ss58: &str) -> Vec<u8> {
    format!("{SAVED_NDAS_KDF_CONTEXT}:{ss58}").into_bytes()
}

fn seal_with_nonce(key: &ListKey, ss58: &str, list: &SavedNdaList, nonce: &[u8; NONCE_LEN]) -> Result<String> {
    let plain = Zeroizing::new(serialize_list(list).into_bytes());
    let aad = aad(ss58);
    let ct = XChaCha20Poly1305::new((&**key).into())
        .encrypt(XNonce::from_slice(nonce), Payload { msg: &plain, aad: &aad })
        .map_err(|_| AppError::Validation(COULDNT_SAVE.into()))?;
    let mut out = Vec::with_capacity(1 + NONCE_LEN + ct.len());
    out.push(SEALED_VERSION);
    out.extend_from_slice(nonce);
    out.extend_from_slice(&ct);
    Ok(STANDARD.encode(out))
}

fn seal(key: &ListKey, ss58: &str, list: &SavedNdaList) -> Result<String> {
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    seal_with_nonce(key, ss58, list, &nonce)
}

/// How many bytes `list` seals to, before base64.
fn sealed_len(list: &SavedNdaList) -> usize {
    1 + NONCE_LEN + serialize_list(list).len() + TAG_LEN
}

/// The list, or `None` when the blob does not open for this key and account
/// or holds a list version this build does not know.
fn open(key: &ListKey, ss58: &str, blob_b64: &str) -> Option<SavedNdaList> {
    let bytes = STANDARD.decode(blob_b64).ok()?;
    if bytes.len() < 1 + NONCE_LEN + TAG_LEN || bytes[0] != SEALED_VERSION {
        return None;
    }
    let aad = aad(ss58);
    let plain = Zeroizing::new(
        XChaCha20Poly1305::new((&**key).into())
            .decrypt(
                XNonce::from_slice(&bytes[1..=NONCE_LEN]),
                Payload {
                    msg: &bytes[1 + NONCE_LEN..],
                    aad: &aad,
                },
            )
            .ok()?,
    );
    parse_list(std::str::from_utf8(&plain).ok()?)
}

// ─── HTTP ──────────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
struct WireBlob {
    blob: String,
    version: u64,
}

#[derive(Debug, Deserialize)]
struct WireVersion {
    version: u64,
}

/// A refused write the caller handles itself.
#[derive(Debug)]
enum PutRefusal {
    /// Another device wrote since the list was read.
    Conflict,
    Other(AppError),
}

fn error_code(body: &str) -> String {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("error").and_then(serde_json::Value::as_str).map(str::to_lowercase))
        .unwrap_or_default()
}

/// The server's refusals of a read or a write, in the app's words.
fn refusal(status: u16, body: String) -> AppError {
    let code = error_code(&body);
    match (status, code.as_str()) {
        (413, _) => AppError::Validation(SAVED_NDAS_FULL.into()),
        (429, _) => AppError::Validation(TOO_MANY_CHANGES.into()),
        (403, "account_read_only") | (409, "account_purging") | (400, _) => AppError::Validation(COULDNT_SAVE.into()),
        (401 | 403, _) => AppError::Auth(SIGN_IN_AGAIN.into()),
        _ => AppError::Api { status, body },
    }
}

/// The stored blob and its version, or `None` while the account has none.
async fn get_blob(http: &reqwest::Client, api: &Api) -> Result<Option<WireBlob>> {
    let resp = http
        .get(api.account_blob_url(BLOB_NAME))
        .bearer_auth(&api.bearer)
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await
        .map_err(|e| transport("saved NDAs", e))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(refusal(status.as_u16(), body));
    }
    serde_json::from_str(&body)
        .map(Some)
        .map_err(|e| AppError::Hcfs(format!("saved NDAs parse failed: {e}")))
}

/// Write `blob` over `version` (create it when `None`). Returns the new
/// version. A `429` is asked once more at once: the server answers it too
/// while another write of the account is being counted, and that one was not
/// counted.
async fn put_blob(http: &reqwest::Client, api: &Api, blob: &str, version: Option<u64>) -> std::result::Result<u64, PutRefusal> {
    let body = match version {
        Some(v) => serde_json::json!({ "blob": blob, "version": v }),
        None => serde_json::json!({ "blob": blob }),
    };
    let mut retried = false;
    loop {
        let resp = http
            .put(api.account_blob_url(BLOB_NAME))
            .bearer_auth(&api.bearer)
            .timeout(REQUEST_TIMEOUT)
            .json(&body)
            .send()
            .await
            .map_err(|e| PutRefusal::Other(transport("saved NDAs", e)))?;
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        if status.is_success() {
            return serde_json::from_str::<WireVersion>(&text)
                .map(|v| v.version)
                .map_err(|e| PutRefusal::Other(AppError::Hcfs(format!("saved NDAs parse failed: {e}"))));
        }
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS && !retried {
            retried = true;
            continue;
        }
        if status == reqwest::StatusCode::CONFLICT && error_code(&text) != "account_purging" {
            return Err(PutRefusal::Conflict);
        }
        return Err(PutRefusal::Other(refusal(status.as_u16(), text)));
    }
}

// ─── Reading and changing the stored list ──────────────────────────────────

/// Everything a read or a change of the list needs.
struct Store<'a> {
    http: &'a reqwest::Client,
    api: &'a Api,
    key: &'a ListKey,
    ss58: &'a str,
}

/// The list as the server holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Stored {
    list: SavedNdaList,
    /// The version a write must name; `None` while the account has no blob.
    version: Option<u64>,
    /// False when the stored blob does not open here: it reads as empty and
    /// is never written over.
    writable: bool,
}

async fn read_stored(store: &Store<'_>) -> Result<Stored> {
    let Some(stored) = get_blob(store.http, store.api).await? else {
        return Ok(Stored {
            list: SavedNdaList::default(),
            version: None,
            writable: true,
        });
    };
    Ok(match open(store.key, store.ss58, &stored.blob) {
        Some(list) => Stored {
            list,
            version: Some(stored.version),
            writable: true,
        },
        None => {
            debug!("saved NDAs: the stored list does not open here");
            Stored {
                list: SavedNdaList::default(),
                version: Some(stored.version),
                writable: false,
            }
        }
    })
}

/// Read the list, make `change` to it and write it over the version read.
/// On a conflict, read again and make the same change to the newer list.
/// Returns the list now stored and what `change` returned for it.
async fn change_stored<T>(store: &Store<'_>, change: impl Fn(&SavedNdaList) -> Result<(SavedNdaList, T)>) -> Result<(SavedNdaList, T)> {
    for _ in 0..=CONFLICT_RETRIES {
        let current = read_stored(store).await?;
        if !current.writable {
            return Err(AppError::Validation(SAVED_NDAS_UNREADABLE.into()));
        }
        let (list, result) = change(&current.list)?;
        if list == current.list {
            return Ok((list, result));
        }
        // The server caps the sealed bytes; a list that would not fit is
        // refused here, before anything is sent.
        if sealed_len(&list) > MAX_ACCOUNT_BLOB_BYTES {
            return Err(AppError::Validation(SAVED_NDAS_FULL.into()));
        }
        let blob = seal(store.key, store.ss58, &list)?;
        match put_blob(store.http, store.api, &blob, current.version).await {
            Ok(_) => return Ok((list, result)),
            Err(PutRefusal::Conflict) => debug!("saved NDAs: another device wrote first, reading again"),
            Err(PutRefusal::Other(e)) => return Err(e),
        }
    }
    Err(AppError::Validation(COULDNT_SAVE.into()))
}

// ─── What the app sees ─────────────────────────────────────────────────────

/// The owner's saved NDAs for the NDA editor.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedNdas {
    /// The server keeps saved NDAs and has NDA texts. Without it the editor
    /// shows nothing of them.
    pub offered: bool,
    /// The list was read and can be changed here. False while the Drive is
    /// locked, or when the stored list does not open on this computer.
    pub open: bool,
    /// Most recently saved first.
    pub ndas: Vec<SavedNda>,
}

/// One saved NDA just saved, and the list it is now in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedNdaSaved {
    pub saved: SavedNda,
    pub list: SavedNdas,
}

fn opened(list: SavedNdaList) -> SavedNdas {
    SavedNdas {
        offered: true,
        open: true,
        ndas: list.ndas,
    }
}

/// The key and the session's address, or `None` while the account's phrase
/// is not on this computer (the Drive is locked).
async fn list_key(state: &AppState, account_id: &str) -> Option<ListKey> {
    let mnemonic = crate::sync::mnemonic::get_mnemonic_for_account(state, account_id).await.ok()?;
    derive_list_key(&mnemonic).ok()
}

/// Whether the server keeps saved NDAs for this account.
async fn offered(state: &AppState, account_id: &str) -> Result<bool> {
    let caps = capabilities_checked(state, account_id, UNREACHABLE).await?;
    Ok(caps.account_blobs && (caps.share_nda || caps.folder_share_nda))
}

/// Run `change` on the account's stored list, refused while the server has
/// no saved NDAs or the Drive is locked.
async fn change_for_account<T>(state: &AppState, change: impl Fn(&SavedNdaList) -> Result<(SavedNdaList, T)>) -> Result<(SavedNdaList, T)> {
    let account_id = state.current_account_id()?;
    if !offered(state, &account_id).await? {
        return Err(AppError::Validation(SAVED_NDAS_UNAVAILABLE.into()));
    }
    let Some(key) = list_key(state, &account_id).await else {
        return Err(AppError::Validation(SAVED_NDAS_LOCKED.into()));
    };
    let api = Api::for_account(state, &account_id).await?;
    let store = Store {
        http: &state.api_client,
        api: &api,
        key: &key,
        ss58: &account_id,
    };
    change_stored(&store, change).await
}

/// The owner's saved NDAs. Nothing is offered on a server without them; the
/// list stays closed while the Drive is locked or when it does not open here.
#[tauri::command]
pub async fn saved_ndas_list(state: tauri::State<'_, AppState>) -> Result<SavedNdas> {
    let account_id = state.current_account_id()?;
    if !offered(&state, &account_id).await? {
        return Ok(SavedNdas::default());
    }
    let closed = SavedNdas {
        offered: true,
        open: false,
        ndas: Vec::new(),
    };
    let Some(key) = list_key(&state, &account_id).await else {
        return Ok(closed);
    };
    let api = Api::for_account(&state, &account_id).await?;
    let store = Store {
        http: &state.api_client,
        api: &api,
        key: &key,
        ss58: &account_id,
    };
    let stored = read_stored(&store).await?;
    Ok(if stored.writable { opened(stored.list) } else { closed })
}

/// Save a text to the list: a new entry without `id`, or the entry `id`
/// replaced (an `id` no longer listed is added as a new entry). Without a
/// title the text's first line names it.
#[tauri::command]
pub async fn saved_ndas_save(state: tauri::State<'_, AppState>, id: Option<String>, title: Option<String>, text: String) -> Result<SavedNdaSaved> {
    let entry = Entry { id, title, text };
    let now = now_rfc3339();
    let (list, saved) = change_for_account(&state, |list| upsert(list, &entry, &now)).await?;
    Ok(SavedNdaSaved { saved, list: opened(list) })
}

/// Rename the entry `id`, keeping its text. An empty name falls back to the
/// text's first line.
#[tauri::command]
pub async fn saved_ndas_rename(state: tauri::State<'_, AppState>, id: String, title: String) -> Result<SavedNdas> {
    let now = now_rfc3339();
    let (list, _) = change_for_account(&state, |list| rename(list, &id, &title, &now)).await?;
    Ok(opened(list))
}

/// Delete the entry `id`. Links that use its text keep their own copy.
#[tauri::command]
pub async fn saved_ndas_remove(state: tauri::State<'_, AppState>, id: String) -> Result<SavedNdas> {
    let (list, ()) = change_for_account(&state, |list| Ok((remove(list, &id), ()))).await?;
    Ok(opened(list))
}

#[cfg(test)]
mod tests {
    use super::super::insights::tests::{Seen, mock};
    use super::*;
    use std::sync::{Arc, Mutex};

    const NOW: &str = "2026-12-08T09:00:00.000Z";

    struct Vector {
        nonce: [u8; NONCE_LEN],
        json: String,
        blob: String,
    }

    struct Fixture {
        mnemonic: String,
        ss58: String,
        key_hex: String,
        vectors: Vec<Vector>,
        random_blob: String,
        random_json: String,
    }

    /// Lists sealed by the console's own `sealSavedNdas`.
    fn console_fixture() -> Fixture {
        let f: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/saved_ndas_vectors.json"
        )))
        .unwrap();
        assert_eq!(f["kdf_context"].as_str(), Some(SAVED_NDAS_KDF_CONTEXT));
        let s = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap().to_string();
        Fixture {
            mnemonic: s(&f, "mnemonic"),
            ss58: s(&f, "ss58"),
            key_hex: s(&f, "key_hex"),
            vectors: f["vectors"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| Vector {
                    nonce: hex::decode(s(v, "nonce_hex")).unwrap().try_into().unwrap(),
                    json: s(v, "json"),
                    blob: s(v, "blob"),
                })
                .collect(),
            random_blob: s(&f, "random_blob"),
            random_json: s(&f, "random_json"),
        }
    }

    fn test_key(byte: u8) -> ListKey {
        Zeroizing::new([byte; 32])
    }

    fn entry(id: &str, text: &str, at: &str) -> SavedNda {
        SavedNda {
            id: id.into(),
            title: text.into(),
            text: text.into(),
            updated_at: at.into(),
        }
    }

    // ─── Against the console ───────────────────────────────────────────────

    #[test]
    fn the_key_is_the_consoles() {
        let f = console_fixture();
        assert_eq!(hex::encode(*derive_list_key(&f.mnemonic).unwrap()), f.key_hex);
        assert!(derive_list_key("not a mnemonic").is_err());
    }

    /// A list the console saved opens here, and one saved here seals to the
    /// console's exact bytes, so a list made on either device opens on the
    /// other.
    #[test]
    fn a_list_seals_and_opens_byte_for_byte_with_the_console() {
        let f = console_fixture();
        let key = derive_list_key(&f.mnemonic).unwrap();
        assert_eq!(f.vectors.len(), 2);
        for v in &f.vectors {
            let list = open(&key, &f.ss58, &v.blob).expect("the console's blob opens");
            assert_eq!(serialize_list(&list), v.json, "the same JSON as the console");
            assert_eq!(seal_with_nonce(&key, &f.ss58, &list, &v.nonce).unwrap(), v.blob);
        }
        let random = open(&key, &f.ss58, &f.random_blob).expect("a blob sealed with a random nonce opens");
        assert_eq!(serialize_list(&random), f.random_json);
        assert_eq!(random.ndas.len(), 2);
        assert_eq!(random.ndas[0].title, "Mutual NDA");
        assert!(random.ndas[0].text.contains("{viewer_email}"), "placeholders are kept as written");
        assert_eq!(random.ndas[1].updated_at, "2026-11-19T08:00:00.000Z");
    }

    #[test]
    fn a_blob_opens_only_for_its_own_key_and_account() {
        let f = console_fixture();
        let key = derive_list_key(&f.mnemonic).unwrap();
        assert!(open(&key, "5Other", &f.random_blob).is_none(), "bound to the account address");
        assert!(open(&test_key(7), &f.ss58, &f.random_blob).is_none(), "bound to the key");
        assert!(open(&key, &f.ss58, "garbage").is_none());
        let mut bytes = STANDARD.decode(&f.random_blob).unwrap();
        bytes[0] = 2;
        assert!(open(&key, &f.ss58, &STANDARD.encode(&bytes)).is_none(), "an unknown sealed version");
        assert!(open(&key, &f.ss58, &STANDARD.encode(&bytes[..20])).is_none(), "truncated");
    }

    #[test]
    fn the_size_check_counts_the_sealed_bytes() {
        let list = SavedNdaList {
            ndas: vec![entry("a", "Some text", NOW)],
        };
        let blob = seal(&test_key(1), "5Me", &list).unwrap();
        assert_eq!(sealed_len(&list), STANDARD.decode(blob).unwrap().len());
    }

    #[test]
    fn a_list_round_trips_and_a_newer_list_version_is_left_alone() {
        let key = test_key(1);
        let list = SavedNdaList {
            ndas: vec![entry("a", "Line \"one\"\n\tTwo \u{00e9}", NOW)],
        };
        assert_eq!(open(&key, "5Me", &seal(&key, "5Me", &list).unwrap()), Some(list));
        let v2 = r#"{"version":2,"ndas":[]}"#;
        assert_eq!(parse_list(v2), None);
    }

    // ─── The list ──────────────────────────────────────────────────────────

    #[test]
    fn parsing_drops_malformed_entries_and_keeps_the_limit() {
        let good = entry("a", "T", NOW);
        let json = serde_json::json!({"version": 1, "ndas": [
            {"id": "a", "title": "T", "text": "T", "updatedAt": NOW},
            {"id": "b"},
            {"id": "c", "title": "T", "text": "", "updatedAt": NOW},
            {"id": "", "title": "T", "text": "X", "updatedAt": NOW},
            "nope",
        ]});
        assert_eq!(parse_list(&json.to_string()).unwrap().ndas, vec![good]);
        assert_eq!(parse_list("not json"), None);
        assert_eq!(parse_list(r#"{"version":1}"#), None);
        let many: Vec<serde_json::Value> = (0..60)
            .map(|i| serde_json::json!({"id": format!("i{i}"), "title": "T", "text": "X", "updatedAt": NOW}))
            .collect();
        let json = serde_json::json!({"version": 1, "ndas": many}).to_string();
        assert_eq!(parse_list(&json).unwrap().ndas.len(), MAX_SAVED_NDAS);
    }

    #[test]
    fn saving_adds_at_the_top_and_replaces_by_id() {
        let (one, first) = upsert(
            &SavedNdaList::default(),
            &Entry {
                text: "  First line\nBody\n".into(),
                ..Entry::default()
            },
            NOW,
        )
        .unwrap();
        assert_eq!(first.title, "First line", "named by its first line");
        assert_eq!(first.text, "First line\nBody", "trimmed like the console");
        assert_eq!(first.updated_at, NOW);
        assert!(first.id.len() == 24 && first.id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));

        let (two, _) = upsert(
            &one,
            &Entry {
                title: Some("Investors".into()),
                text: "Other".into(),
                ..Entry::default()
            },
            NOW,
        )
        .unwrap();
        let (three, edited) = upsert(
            &two,
            &Entry {
                id: Some(first.id.clone()),
                title: Some("First".into()),
                text: "Edited".into(),
            },
            "2026-12-09T00:00:00.000Z",
        )
        .unwrap();
        assert_eq!(edited.id, first.id, "the same entry");
        assert_eq!(three.ndas.iter().map(|n| n.title.as_str()).collect::<Vec<_>>(), ["First", "Investors"]);

        // An id no longer listed (deleted on another device) is a new entry.
        let (four, again) = upsert(
            &remove(&three, &first.id),
            &Entry {
                id: Some(first.id.clone()),
                text: "Back".into(),
                ..Entry::default()
            },
            NOW,
        )
        .unwrap();
        assert_ne!(again.id, first.id);
        assert_eq!(four.ndas.len(), 2);
    }

    #[test]
    fn saving_refuses_an_empty_or_too_long_text_and_a_full_list() {
        let empty = SavedNdaList::default();
        let text = |t: &str| Entry {
            text: t.into(),
            ..Entry::default()
        };
        assert!(matches!(upsert(&empty, &text("  \n "), NOW), Err(AppError::Validation(m)) if m == TEXT_EMPTY));
        let long = "x".repeat(MAX_NDA_TEXT_BYTES + 1);
        assert!(matches!(upsert(&empty, &text(&long), NOW), Err(AppError::Validation(m)) if m == TEXT_TOO_LONG));

        let full = SavedNdaList {
            ndas: (0..MAX_SAVED_NDAS).map(|i| entry(&format!("i{i}"), "T", NOW)).collect(),
        };
        assert!(matches!(upsert(&full, &text("one more"), NOW), Err(AppError::Validation(m)) if m == SAVED_NDAS_FULL));
        // Replacing one of a full list is still a save.
        let replace = Entry {
            id: Some("i3".into()),
            title: None,
            text: "New".into(),
        };
        assert_eq!(upsert(&full, &replace, NOW).unwrap().0.ndas[0].id, "i3");
    }

    #[test]
    fn titles_are_short() {
        assert_eq!(title_from_text(&format!("{}\nrest", "x".repeat(100))).chars().count(), MAX_NDA_TITLE);
        assert!(title_from_text(&"x".repeat(100)).ends_with("..."));
        assert_eq!(title_from_text("\n\n  Hello  \n"), "Hello");
        assert_eq!(title_from_text("short"), "short");
        let long_title = Entry {
            title: Some("t".repeat(200)),
            text: "X".into(),
            ..Entry::default()
        };
        assert_eq!(
            upsert(&SavedNdaList::default(), &long_title, NOW).unwrap().1.title.chars().count(),
            MAX_NDA_TITLE
        );
    }

    #[test]
    fn renaming_keeps_the_text_and_a_missing_entry_says_so() {
        let list = SavedNdaList {
            ndas: vec![
                entry("a", "Alpha", "2026-01-01T00:00:00.000Z"),
                entry("b", "Beta", "2026-01-02T00:00:00.000Z"),
            ],
        };
        let (renamed, saved) = rename(&list, "b", "  Board  ", NOW).unwrap();
        assert_eq!((saved.title.as_str(), saved.text.as_str()), ("Board", "Beta"));
        assert_eq!(renamed.ndas[0].id, "b");
        assert_eq!(renamed.ndas.len(), 2);
        assert_eq!(rename(&list, "a", " ", NOW).unwrap().1.title, "Alpha", "an empty name is the first line");
        assert!(matches!(rename(&list, "zz", "X", NOW), Err(AppError::Validation(m)) if m == SAVED_NDA_GONE));
        assert_eq!(remove(&list, "a").ndas, vec![list.ndas[1].clone()]);
        assert_eq!(remove(&list, "zz"), list);
    }

    #[test]
    fn the_app_sees_camel_case() {
        let view = SavedNdaSaved {
            saved: entry("a", "T", NOW),
            list: opened(SavedNdaList {
                ndas: vec![entry("a", "T", NOW)],
            }),
        };
        assert_eq!(
            serde_json::to_value(&view).unwrap(),
            serde_json::json!({
                "saved": {"id": "a", "title": "T", "text": "T", "updatedAt": NOW},
                "list": {"offered": true, "open": true, "ndas": [{"id": "a", "title": "T", "text": "T", "updatedAt": NOW}]}
            })
        );
    }

    // ─── Against a mock server ─────────────────────────────────────────────

    type Reply = Box<dyn Fn(&Seen) -> (u16, String) + Send + Sync + 'static>;

    /// A server holding one blob, with versions, answering as hcfs does.
    /// With `intruder`, another device writes that blob just before this
    /// device's first write lands, so the write names a stale version.
    fn blob_server(initial: Option<(String, u64)>, intruder: Option<String>) -> Reply {
        let held = Arc::new(Mutex::new((initial, intruder)));
        Box::new(move |s: &Seen| {
            assert_eq!(s.path, "/v1/account/blobs/saved-ndas");
            assert_eq!(s.auth.as_deref(), Some("Bearer b"));
            let mut held = held.lock().unwrap();
            match s.method.as_str() {
                "GET" => match &held.0 {
                    Some((blob, version)) => (200, serde_json::json!({"blob": blob, "version": version}).to_string()),
                    None => (404, r#"{"error":"not_found"}"#.into()),
                },
                "PUT" => {
                    if let Some(theirs) = held.1.take() {
                        let next = held.0.as_ref().map_or(0, |(_, v)| *v) + 1;
                        held.0 = Some((theirs, next));
                    }
                    let body: serde_json::Value = serde_json::from_str(&s.body).unwrap();
                    let named = body.get("version").and_then(serde_json::Value::as_u64);
                    let stored = held.0.as_ref().map(|(_, v)| *v);
                    if named != stored {
                        return (409, r#"{"error":"version_conflict"}"#.into());
                    }
                    let next = stored.unwrap_or(0) + 1;
                    held.0 = Some((body["blob"].as_str().unwrap().to_string(), next));
                    (200, serde_json::json!({"version": next}).to_string())
                }
                other => panic!("unexpected {other}"),
            }
        })
    }

    fn save(text: &str) -> impl Fn(&SavedNdaList) -> Result<(SavedNdaList, SavedNda)> + '_ {
        move |list: &SavedNdaList| {
            upsert(
                list,
                &Entry {
                    text: text.into(),
                    ..Entry::default()
                },
                NOW,
            )
        }
    }

    #[tokio::test]
    async fn the_first_save_creates_the_blob_without_a_version() {
        let key = test_key(3);
        let (base, seen) = mock(blob_server(None, None)).await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        let empty = read_stored(&store).await.unwrap();
        assert_eq!((empty.list.ndas.len(), empty.version, empty.writable), (0, None, true));

        let (list, saved) = change_stored(&store, save("Keep it private.")).await.unwrap();
        assert_eq!(list.ndas, vec![saved]);
        let put = seen.lock().unwrap().iter().find(|s| s.method == "PUT").cloned().unwrap();
        let body: serde_json::Value = serde_json::from_str(&put.body).unwrap();
        assert!(body.get("version").is_none(), "a create names no version");
        let sealed = body["blob"].as_str().unwrap();
        assert_eq!(open(&key, "5Me", sealed), Some(list.clone()), "the server holds the sealed list");

        // Read back, as another device would.
        let again = read_stored(&store).await.unwrap();
        assert_eq!((again.list, again.version), (list, Some(1)));
    }

    /// Another device wrote between this read and this write: the list is read
    /// again and the same change made to it, so both saves are kept.
    #[tokio::test]
    async fn a_conflict_reads_again_and_keeps_the_other_devices_save() {
        let key = test_key(4);
        let first = SavedNdaList {
            ndas: vec![entry("first", "From the console", "2026-12-01T00:00:00.000Z")],
        };
        let mut both = first.clone();
        both.ndas.insert(0, entry("phone", "From the phone", "2026-12-02T00:00:00.000Z"));
        let intruder = seal(&key, "5Me", &both).unwrap();
        let (base, seen) = mock(blob_server(Some((seal(&key, "5Me", &first).unwrap(), 5)), Some(intruder))).await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        let (list, _) = change_stored(&store, save("Mine")).await.unwrap();
        assert_eq!(
            list.ndas.iter().map(|n| n.text.as_str()).collect::<Vec<_>>(),
            ["Mine", "From the phone", "From the console"]
        );
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.iter().map(|s| s.method.as_str()).collect::<Vec<_>>(), ["GET", "PUT", "GET", "PUT"]);
        let version = |i: usize| serde_json::from_str::<serde_json::Value>(&seen[i].body).unwrap()["version"].clone();
        assert_eq!(version(1), 5, "the first write names the version it read");
        assert_eq!(version(3), 6, "the second names the other device's");

        // What the server now holds is what this device answered.
        let stored = read_stored(&store).await.unwrap();
        assert_eq!((stored.list, stored.version), (list, Some(7)));
    }

    #[tokio::test]
    async fn a_list_that_does_not_open_here_is_never_written_over() {
        let other = SavedNdaList {
            ndas: vec![entry("x", "Sealed elsewhere", NOW)],
        };
        let (base, seen) = mock(blob_server(Some((seal(&test_key(9), "5Me", &other).unwrap(), 2)), None)).await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let key = test_key(5);
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        let stored = read_stored(&store).await.unwrap();
        assert_eq!((stored.list.ndas.len(), stored.writable), (0, false));
        let refused = change_stored(&store, save("Mine")).await.unwrap_err();
        assert!(matches!(refused, AppError::Validation(m) if m == SAVED_NDAS_UNREADABLE));
        assert!(seen.lock().unwrap().iter().all(|s| s.method == "GET"), "nothing was written");
    }

    #[tokio::test]
    async fn a_list_too_big_for_the_blob_is_refused_before_it_is_sent() {
        let (base, seen) = mock(blob_server(None, None)).await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let key = test_key(6);
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        let big = "y".repeat(60 * 1024);
        let five = |list: &SavedNdaList| -> Result<(SavedNdaList, ())> {
            let ndas = (0..5)
                .map(|i| entry(&format!("i{i}"), &big, NOW))
                .chain(list.ndas.iter().cloned())
                .collect();
            Ok((SavedNdaList { ndas }, ()))
        };
        let refused = change_stored(&store, five).await.unwrap_err();
        assert!(matches!(refused, AppError::Validation(m) if m == SAVED_NDAS_FULL));
        assert!(seen.lock().unwrap().iter().all(|s| s.method == "GET"));
    }

    #[tokio::test]
    async fn a_change_that_changes_nothing_writes_nothing() {
        let (base, seen) = mock(blob_server(None, None)).await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let key = test_key(6);
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        change_stored(&store, |list| Ok((remove(list, "gone"), ()))).await.unwrap();
        assert!(seen.lock().unwrap().iter().all(|s| s.method == "GET"));
    }

    #[tokio::test]
    async fn the_servers_refusals_read_as_sentences() {
        for (status, body, want) in [
            (413, r#"{"error":"blob_too_large"}"#, SAVED_NDAS_FULL),
            (429, r#"{"error":"rate_limit_exceeded"}"#, TOO_MANY_CHANGES),
            (403, r#"{"error":"account_read_only"}"#, COULDNT_SAVE),
            (409, r#"{"error":"account_purging"}"#, COULDNT_SAVE),
        ] {
            let (base, seen) = mock(move |s| match s.method.as_str() {
                "GET" => (404, String::new()),
                _ => (status, body.to_string()),
            })
            .await;
            let api = Api::new(&base, "b");
            let http = reqwest::Client::new();
            let key = test_key(2);
            let store = Store {
                http: &http,
                api: &api,
                key: &key,
                ss58: "5Me",
            };
            let err = change_stored(&store, save("X")).await.unwrap_err();
            assert!(matches!(&err, AppError::Validation(m) if m == want), "{status}: {err:?}");
            let puts = seen.lock().unwrap().iter().filter(|s| s.method == "PUT").count();
            // A 429 is asked once more at once; nothing else is.
            assert_eq!(puts, if status == 429 { 2 } else { 1 }, "{status}");
        }
        assert!(matches!(refusal(401, String::new()), AppError::Auth(m) if m == SIGN_IN_AGAIN));
        assert!(matches!(refusal(500, "boom".into()), AppError::Api { status: 500, .. }));
    }

    #[tokio::test]
    async fn a_429_that_clears_on_the_retry_is_saved() {
        let tries = Arc::new(Mutex::new(0));
        let t = tries.clone();
        let (base, _) = mock(move |s| match s.method.as_str() {
            "GET" => (404, String::new()),
            _ => {
                let mut n = t.lock().unwrap();
                *n += 1;
                if *n == 1 {
                    (429, r#"{"error":"rate_limit_exceeded"}"#.into())
                } else {
                    (200, r#"{"version":1}"#.into())
                }
            }
        })
        .await;
        let api = Api::new(&base, "b");
        let http = reqwest::Client::new();
        let key = test_key(2);
        let store = Store {
            http: &http,
            api: &api,
            key: &key,
            ss58: "5Me",
        };
        assert_eq!(change_stored(&store, save("X")).await.unwrap().0.ndas.len(), 1);
        assert_eq!(*tries.lock().unwrap(), 2);
    }
}
