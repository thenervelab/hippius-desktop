//! Golden-vector (known-answer) regression tests pinning the deterministic
//! output of the hcfs-client identity/crypto functions the desktop depends on.
//!
//! The IPC wire-contract guards (sync/events.rs, sync/tauri_bridge.rs) pin the
//! JSON *shape* an hcfs bump must not change. These pin the *values* three
//! pure functions must keep producing:
//!
//! - `folder_hash(label)` — the server namespace + on-disk subdir for a drive.
//! - `derive_folder_mnemonic(master, label)` — the per-folder BIP-39 identity.
//! - `derive_encryption_key(master, label)` — the per-folder content key.
//!
//! All three are deterministic over (master, label). If an hcfs bump changed
//! any of these algorithms, every existing user's data would silently become
//! undecryptable / their server identity would move — the data-loss class that
//! a wire-shape test cannot catch. A known-answer test catches it: the expected
//! values below were captured from the current pinned rev, so a drift fails here
//! BEFORE the bump ships. If you change an algorithm ON PURPOSE, regenerate the
//! goldens deliberately and document the migration.

use base64::Engine;
use hcfs_client::client::folder_link::{FolderLinkMint, mint_folder_link, open_folder_link_envelope};
use hcfs_client::client::folder_share::{
    CreatedFolderShare, FolderLinkFormat, FolderShareError, FolderShareFragment, FolderShareListItem, FolderShareOptions, FolderShareSource,
    ShareTtl, UploadFolderEntry, UploadFolderShareOptions, build_folder_link_url, build_folder_link_url_private, build_folder_share_url,
    build_folder_share_url_for, build_folder_share_url_private, folder_share_token_hash, parse_folder_share_fragment,
};
use hcfs_client::client::share::{ShareSecret, wrap_share_key};
use hcfs_client::drive::keys::{derive_folder_mnemonic, folder_hash};
use hcfs_client::drive::remote::derive_encryption_key;
use hcfs_client::mnemonic_blob::{MnemonicBlobError, open_mnemonic, seal_mnemonic};
use hcfs_crypto::{FileKey, decrypt_small, encrypt_small};
use hcfs_shared::network::{
    AcceptDriveInviteRequest, AcceptDriveInviteResponse, CreateDriveInviteRequest, CreateDriveInviteResponse, DriveInviteMetaResponse,
    DriveMemberEntry, DriveMembersResponse, DriveMembershipEntry, DriveMembershipsResponse, EmailDriveInviteResponse, ListFolderEntriesResult,
    PublishInviteKeyRequest, RegisterFolderEntriesRequest, UnregisterFolderEntriesRequest,
};
use proptest::prelude::*;
use std::collections::BTreeSet;

/// Canonical public BIP-39 zero-vector ("entropy = all zeros"). A well-known
/// test mnemonic — NEVER a real wallet — safe to commit as a fixture.
const TEST_MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

#[test]
fn folder_hash_is_pinned() {
    // Real labels plus two external-boundary edges (empty + unicode): the
    // function hashes `label.as_bytes()`, so these probe its documented domain.
    assert_eq!(folder_hash("default"), "37a8eec1ce19687d", "folder_hash(\"default\") drifted");
    assert_eq!(folder_hash("alpha"), "8ed3f6ad685b959e", "folder_hash(\"alpha\") drifted");
    assert_eq!(folder_hash(""), "e3b0c44298fc1c14", "folder_hash(\"\") drifted");
    assert_eq!(folder_hash("Über/Δrive"), "4f768ad9fa301d1c", "folder_hash(unicode) drifted");

    // Per-folder uniqueness is the security property the namespace relies on.
    assert_ne!(folder_hash("alpha"), folder_hash("beta"), "distinct labels must hash distinctly");
}

#[test]
fn derive_folder_mnemonic_is_pinned() {
    let alpha = derive_folder_mnemonic(TEST_MNEMONIC, "alpha").expect("derive folder mnemonic");
    assert_eq!(
        alpha,
        "charge random negative trouble surprise sample suffer company unusual sound code rhythm prize much reveal link local morning clarify one cigar spare paddle hat",
        "derive_folder_mnemonic(master, \"alpha\") drifted"
    );

    // Deterministic: same (master, label) → same mnemonic (re-encryption relies on this).
    assert_eq!(
        derive_folder_mnemonic(TEST_MNEMONIC, "alpha").expect("re-derive"),
        alpha,
        "derive_folder_mnemonic must be deterministic"
    );
    // Per-folder distinct identity.
    assert_ne!(
        derive_folder_mnemonic(TEST_MNEMONIC, "beta").expect("beta"),
        alpha,
        "distinct labels must derive distinct folder mnemonics"
    );
}

#[test]
fn derive_encryption_key_is_pinned() {
    let alpha = derive_encryption_key(TEST_MNEMONIC, "alpha").expect("derive encryption key");
    assert_eq!(
        hex::encode(alpha.as_bytes()),
        "b8a5eaafb059a3ed9860023f33622205851004ea2ee3750bb2b5c06653b45eec",
        "derive_encryption_key(master, \"alpha\") drifted"
    );

    // Deterministic over (master, label).
    assert_eq!(
        derive_encryption_key(TEST_MNEMONIC, "alpha").expect("re-derive").as_bytes(),
        alpha.as_bytes(),
        "derive_encryption_key must be deterministic"
    );
    // Per-folder distinct key — the isolation property at-rest encryption needs.
    assert_ne!(
        derive_encryption_key(TEST_MNEMONIC, "beta").expect("beta").as_bytes(),
        alpha.as_bytes(),
        "distinct labels must derive distinct content keys"
    );
}

/// Composition pin: `derive_encryption_key(master, label)` IS the first 32
/// bytes of `to_seed("")` of `derive_folder_mnemonic(master, label)`. The
/// member remote-preview/download path relies on exactly this equality — it
/// holds only the sealed folder MNEMONIC (from the grant blob) and re-derives
/// the content key from its seed tail, so if an hcfs bump ever decoupled the
/// two derivations, member downloads would silently decrypt with the wrong
/// key. The per-function KATs above cannot see that relationship.
#[test]
fn derive_encryption_key_is_the_folder_mnemonic_seed_tail() {
    let phrase = derive_folder_mnemonic(TEST_MNEMONIC, "alpha").expect("derive folder mnemonic");
    let parsed: bip39::Mnemonic = phrase.parse().expect("folder mnemonic parses");
    let seed = parsed.to_seed("");

    let key = derive_encryption_key(TEST_MNEMONIC, "alpha").expect("derive encryption key");
    assert_eq!(
        &seed[..32],
        key.as_bytes().as_slice(),
        "derive_encryption_key must equal the folder mnemonic's seed tail (member key path)"
    );
}

proptest! {
    /// Format invariant across the whole label input space: `folder_hash` is
    /// always 16 lowercase-hex chars and deterministic. Hand-picked KATs above
    /// pin specific values; this pins the shape for inputs the author didn't list.
    #[test]
    fn folder_hash_format_invariant(label in ".*") {
        let h = folder_hash(&label);
        prop_assert_eq!(h.len(), 16, "folder_hash must be 16 chars");
        prop_assert!(h.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()), "must be lowercase hex: {}", h);
        prop_assert_eq!(folder_hash(&label), h, "folder_hash must be deterministic");
    }

    /// `derive_encryption_key` determinism across the realistic label space (the
    /// golden above pins only "alpha"). The security property at-rest encryption
    /// relies on is per-`(master, label)` stability — a non-deterministic key
    /// would make a file written one launch undecryptable the next.
    #[test]
    fn derive_encryption_key_is_deterministic(label in "[A-Za-z0-9 _/.-]{0,64}") {
        let a = derive_encryption_key(TEST_MNEMONIC, &label).expect("derive");
        let b = derive_encryption_key(TEST_MNEMONIC, &label).expect("re-derive");
        prop_assert_eq!(a.as_bytes(), b.as_bytes());
    }

    /// At-rest round-trip over arbitrary plaintext: `decrypt(encrypt(x)) == x`.
    /// The shrinker probes lengths and byte patterns the fixed fixtures below
    /// miss — an off-by-one in chunk framing surfaces here. Bounded under the
    /// 256 KiB chunk size so each case is a single chunk (fast).
    #[test]
    fn at_rest_round_trips_any_plaintext(plaintext in proptest::collection::vec(any::<u8>(), 0..4096)) {
        let key = enc_key_alpha();
        let ciphertext = encrypt_small(&plaintext, &key).expect("encrypt");
        let decrypted = decrypt_small(&ciphertext, &key).expect("decrypt");
        prop_assert_eq!(decrypted, plaintext);
    }
}

// ── At-rest AEAD decrypt known-answer tests ────────────────────────────────
//
// The golden vectors above pin the deterministic KEY-DERIVATION functions. These
// pin the at-rest ENCRYPTION FORMAT itself — the XChaCha20-Poly1305 streaming
// layout (`[nonce:24][chunk_count:u32][len:u32][ciphertext][tag:16]`) the
// desktop's `download_remote_file` uses to decrypt every user file. A wire-shape
// test cannot see a format change here; this is the data-loss guard.

/// The per-folder content key for label `"alpha"` under the canonical test
/// mnemonic — the exact value pinned by `derive_encryption_key_is_pinned`.
/// Hardcoded (not re-derived) so this KAT isolates the at-rest AEAD format from
/// the key-derivation algorithm, which has its own golden above.
const ENC_KEY_ALPHA_HEX: &str = "b8a5eaafb059a3ed9860023f33622205851004ea2ee3750bb2b5c06653b45eec";

/// Fixed plaintext for the at-rest decrypt KATs.
const KAT_PLAINTEXT: &[u8] = b"hippius hcfs at-rest decrypt KAT v1";

/// One ciphertext of `KAT_PLAINTEXT` under `ENC_KEY_ALPHA`, captured at the pinned
/// hcfs rev `829ceb67`. The XChaCha20-Poly1305 nonce is random per encrypt, so
/// this is a single frozen instance — but `decrypt_small` of it is deterministic.
/// If an hcfs bump changes the streaming at-rest format (header layout, chunk
/// framing, nonce derivation, AEAD construction), every already-uploaded user file
/// becomes undecryptable and THIS test fails before the bump ships. Regenerate
/// deliberately — and ship a migration — only when changing the format on purpose.
const FROZEN_CIPHERTEXT_HEX: &str = "b76413f1c1633749ed02dfaee004b11d44a8126ee12f0ed10100000033000000cfd276eb49236f6c3a83df13c42a769f2c478a0415ae380801be09e0d30c1052eb4bf1a090bba946bc2d284f7e621ee0137eb2";

fn enc_key_alpha() -> FileKey {
    FileKey::from_bytes(hex::decode(ENC_KEY_ALPHA_HEX).expect("valid hex key").try_into().expect("32-byte key"))
}

#[test]
fn at_rest_decrypt_frozen_ciphertext_is_pinned() {
    let key = enc_key_alpha();
    let ciphertext = hex::decode(FROZEN_CIPHERTEXT_HEX).expect("valid frozen ciphertext hex");
    let plaintext = decrypt_small(&ciphertext, &key).expect("a file encrypted at the pinned rev must still decrypt");
    assert_eq!(
        plaintext, KAT_PLAINTEXT,
        "at-rest format drifted: a file encrypted at the pinned hcfs rev no longer decrypts to its plaintext"
    );
}

// ── Folder-entry wire-contract pins ────────────────────────────────────────
//
// The first-class-empty-folders feature added three foreign `hcfs_shared::network`
// types the desktop serializes onto / deserializes off the hcfs-server folder-entry
// endpoints (backfill + per-cycle directory reconcile). The FE is decoupled from
// Rust types (no codegen), but these cross the desktop↔hcfs DEPENDENCY boundary:
// the desktop's `hcfs-client` register/unregister calls send/receive exactly this
// JSON. A future `hcfs-shared` rev that reshapes them (a stray `rename_all`, a
// renamed field, a dropped `#[serde(alias = "user_id")]`) would silently break
// those calls at runtime. These pins fail desktop CI on the bump instead.
//
// The hcfs-shared crate has its own copies of these tests, but they live in its
// `#[cfg(test)]` module and never compile into the desktop — only a pin in THIS
// crate guards the desktop's use of the bumped dep.

#[test]
fn register_folder_entries_request_wire_pinned() {
    let req = RegisterFolderEntriesRequest {
        ss58_address: "5GTestAddress".to_string(),
        folder_hash: "abc123".to_string(),
        relative_paths: vec!["Work".to_string(), "Work/Reports".to_string()],
    };

    let json = serde_json::to_value(&req).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["folder_hash", "relative_paths", "ss58_address"].into_iter().collect::<BTreeSet<_>>(),
        "RegisterFolderEntriesRequest wire keys must stay exactly these snake_case names"
    );

    // Round-trip: serialize → deserialize → field equality.
    let decoded: RegisterFolderEntriesRequest = serde_json::from_value(json).expect("deserialize");
    assert_eq!(decoded.ss58_address, "5GTestAddress");
    assert_eq!(decoded.folder_hash, "abc123");
    assert_eq!(decoded.relative_paths, vec!["Work", "Work/Reports"]);

    // The desktop relies on the legacy `user_id` key still deserializing into
    // `ss58_address`; a bump dropping the `#[serde(alias = "user_id")]` breaks here.
    let aliased: RegisterFolderEntriesRequest =
        serde_json::from_str(r#"{"user_id":"5GLegacy","folder_hash":"h","relative_paths":[]}"#).expect("user_id alias deserializes");
    assert_eq!(aliased.ss58_address, "5GLegacy", "user_id alias must map onto ss58_address");
}

#[test]
fn unregister_folder_entries_request_wire_pinned() {
    let req = UnregisterFolderEntriesRequest {
        ss58_address: "5GTestAddress".to_string(),
        folder_hash: "abc123".to_string(),
        relative_paths: vec!["Work/Reports".to_string()],
    };

    let json = serde_json::to_value(&req).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["folder_hash", "relative_paths", "ss58_address"].into_iter().collect::<BTreeSet<_>>(),
        "UnregisterFolderEntriesRequest wire keys must stay exactly these snake_case names"
    );

    let decoded: UnregisterFolderEntriesRequest = serde_json::from_value(json).expect("deserialize");
    assert_eq!(decoded.ss58_address, "5GTestAddress");
    assert_eq!(decoded.folder_hash, "abc123");
    assert_eq!(decoded.relative_paths, vec!["Work/Reports"]);

    let aliased: UnregisterFolderEntriesRequest =
        serde_json::from_str(r#"{"user_id":"5GLegacy","folder_hash":"h","relative_paths":[]}"#).expect("user_id alias deserializes");
    assert_eq!(aliased.ss58_address, "5GLegacy", "user_id alias must map onto ss58_address");
}

#[test]
fn list_folder_entries_result_wire_pinned() {
    let resp = ListFolderEntriesResult {
        relative_paths: vec!["Work".to_string(), "Work/Reports".to_string()],
    };

    let json = serde_json::to_value(&resp).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["relative_paths"].into_iter().collect::<BTreeSet<_>>(),
        "ListFolderEntriesResult must carry exactly the relative_paths key"
    );

    let decoded: ListFolderEntriesResult = serde_json::from_value(json).expect("deserialize");
    assert_eq!(decoded.relative_paths, vec!["Work", "Work/Reports"]);
}

// ── Shared-drive wire-contract pins (hcfs #348, phase 2 desktop) ───────────
//
// The invite/membership DTOs the desktop serializes onto / deserializes off
// the `/v1/drive-invites` + `/v1/drive-memberships` + `/v1/drives/{fh}/members`
// endpoints (Tasks 4-6). Same rationale as the folder-entry pins above: these
// cross the desktop↔hcfs DEPENDENCY boundary, so a reshaping bump must fail
// desktop CI here rather than at runtime.

/// `role` and `owner_ss58` arrived with drive-invite roles. Neither carries
/// `skip_serializing_if`, so desktop now sends them explicitly as `null`
/// rather than omitting them. That is a wire change but not a behaviour
/// change: the server's `#[serde(default)]` reads `null` and absent
/// identically, meaning "writer" and "caller-as-owner" — exactly what this
/// request meant before the fields existed.
///
/// Pinned with the nulls present on purpose. If hcfs later adds
/// `skip_serializing_if` the keys disappear again, and this test should fail
/// and be updated deliberately rather than drifting.
#[test]
fn create_drive_invite_request_wire_pinned() {
    let req = CreateDriveInviteRequest {
        folder_hash: "0123456789abcdef".to_string(),
        expires_in_secs: Some(3600),
        max_uses: Some(5),
        role: None,
        owner_ss58: None,
        path_prefix: None,
        link_secret: false,
    };

    let json = serde_json::to_value(&req).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    // path_prefix is skip_serializing_if None — whole-drive mint omits it;
    // link_secret is skipped while false, which is what the desktop sends.
    assert_eq!(
        keys,
        ["expires_in_secs", "folder_hash", "max_uses", "owner_ss58", "role"]
            .into_iter()
            .collect::<BTreeSet<_>>(),
        "CreateDriveInviteRequest wire keys must stay exactly these snake_case names"
    );

    let decoded: CreateDriveInviteRequest = serde_json::from_value(json).expect("deserialize");
    assert_eq!(decoded.folder_hash, "0123456789abcdef");
    assert_eq!(decoded.expires_in_secs, Some(3600));
    assert_eq!(decoded.max_uses, Some(5));
    assert!(decoded.path_prefix.is_none());

    let folder = CreateDriveInviteRequest {
        folder_hash: "0123456789abcdef".to_string(),
        expires_in_secs: Some(3600),
        max_uses: Some(1),
        role: Some("reader".into()),
        owner_ss58: None,
        path_prefix: Some("Clients/ACME".into()),
        link_secret: false,
    };
    let folder_json = serde_json::to_value(&folder).expect("serialize folder");
    assert_eq!(folder_json.get("path_prefix").and_then(|v| v.as_str()), Some("Clients/ACME"));

    // Both limits are `#[serde(default)]`: a body carrying only folder_hash
    // must deserialize with the server-default sentinels (None).
    let minimal: CreateDriveInviteRequest = serde_json::from_str(r#"{"folder_hash":"h"}"#).expect("minimal body deserializes");
    assert_eq!(minimal.expires_in_secs, None);
    assert_eq!(minimal.max_uses, None);
    assert!(minimal.path_prefix.is_none());
}

#[test]
fn create_drive_invite_response_wire_pinned() {
    let resp: CreateDriveInviteResponse = serde_json::from_str(r#"{"invite_token":"tok_abc"}"#).expect("deserialize");
    assert_eq!(resp.invite_token, "tok_abc");
    assert!(resp.path_prefix.is_none());

    let json = serde_json::to_value(&resp).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["invite_token"].into_iter().collect::<BTreeSet<_>>(),
        "CreateDriveInviteResponse must omit path_prefix when absent"
    );

    let folder: CreateDriveInviteResponse = serde_json::from_str(r#"{"invite_token":"tok_abc","path_prefix":"Clients/ACME"}"#).expect("deserialize");
    assert_eq!(folder.path_prefix.as_deref(), Some("Clients/ACME"));
}

/// The emailed-invite mint (hcfs #514): the desktop reads `recipient_key`
/// and the folder echo off what the server serializes, and the account
/// invite-key publish sends exactly the server's request body.
#[test]
fn email_invite_mint_and_invite_key_publish_wire_pinned() {
    use tauri_project_lib::shared_drives::commands::MintedEmailInvite;

    for path_prefix in [None, Some("Clients/ACME".to_string())] {
        let server = serde_json::to_string(&EmailDriveInviteResponse {
            invite_id: "a".repeat(64),
            path_prefix: path_prefix.clone(),
            recipient_key: "cHVia2V5".to_string(),
        })
        .expect("serialize");
        let ours: MintedEmailInvite = serde_json::from_str(&server).expect("the desktop parses the server's mint");
        assert_eq!(ours.invite_id, "a".repeat(64));
        assert_eq!(ours.path_prefix, path_prefix);
        assert_eq!(ours.recipient_key.as_deref(), Some("cHVia2V5"));
    }

    let body = serde_json::to_value(PublishInviteKeyRequest {
        pubkey: "cHVia2V5".to_string(),
        signature: None,
    })
    .expect("serialize");
    assert_eq!(
        body,
        serde_json::json!({ "pubkey": "cHVia2V5" }),
        "http_put_account_invite_key sends this type; the server reads exactly `pubkey`"
    );
    // K-1 (hcfs#1609): the signature rides flat beside the key.
    let signed = serde_json::to_value(PublishInviteKeyRequest {
        pubkey: "cHVia2V5".to_string(),
        signature: Some(hcfs_shared::network::InviteKeySignature {
            signature: "c2ln".to_string(),
            signer: "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH".to_string(),
        }),
    })
    .expect("serialize");
    assert_eq!(
        signed,
        serde_json::json!({
            "pubkey": "cHVia2V5",
            "key_signature": "c2ln",
            "key_signer": "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH",
        }),
    );

    // The key the desktop publishes is hcfs-client's derivation, byte for byte.
    const PHRASE: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon \
                          abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
    let ours = tauri_project_lib::shared_drives::invite_key::account_invite_public_key(PHRASE).expect("derive");
    let theirs = hcfs_client::client::invite_key::InviteAccountKey::derive(PHRASE)
        .expect("derive")
        .public_key();
    assert_eq!(ours, base64::engine::general_purpose::STANDARD.encode(theirs));
}

#[test]
fn drive_invite_meta_response_wire_pinned() {
    let meta: DriveInviteMetaResponse = serde_json::from_str(
        r#"{
            "owner_ss58": "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
            "folder_hash": "0123456789abcdef",
            "display_label": "team-docs",
            "expires_at": "2026-08-27T00:00:00Z",
            "valid": true
        }"#,
    )
    .expect("deserialize");
    assert_eq!(meta.owner_ss58.as_deref(), Some("5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"));
    assert_eq!(meta.folder_hash.as_deref(), Some("0123456789abcdef"));
    assert_eq!(meta.display_label.as_deref(), Some("team-docs"));
    assert_eq!(meta.expires_at, "2026-08-27T00:00:00Z");
    assert!(meta.valid);

    let json = serde_json::to_value(&meta).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["display_label", "expires_at", "folder_hash", "owner_ss58", "role", "valid"]
            .into_iter()
            .collect::<BTreeSet<_>>(),
        "DriveInviteMetaResponse wire keys must stay exactly these snake_case names"
    );
}

#[test]
fn accept_drive_invite_request_wire_pinned() {
    let req = AcceptDriveInviteRequest {
        grant_blob: "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=".to_string(),
        path_prefix: None,
    };

    let json = serde_json::to_value(&req).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["grant_blob"].into_iter().collect::<BTreeSet<_>>(),
        "AcceptDriveInviteRequest must omit path_prefix when absent"
    );

    let decoded: AcceptDriveInviteRequest = serde_json::from_value(json).expect("deserialize");
    assert_eq!(decoded.grant_blob, "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=");

    let folder = AcceptDriveInviteRequest {
        grant_blob: "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=".to_string(),
        path_prefix: Some("Clients/ACME".into()),
    };
    let folder_json = serde_json::to_value(&folder).expect("serialize");
    assert_eq!(folder_json.get("path_prefix").and_then(|v| v.as_str()), Some("Clients/ACME"));
}

/// `already_owner` is the field that replaced the earlier `already` bool: it
/// must be ABSENT from the JSON when false (old clients never see an
/// unexpected key) and present when true (the owner-self-join no-op).
#[test]
fn accept_drive_invite_response_wire_pinned() {
    let member_accept = AcceptDriveInviteResponse {
        owner_ss58: "5Owner".to_string(),
        folder_hash: "0123456789abcdef".to_string(),
        already_owner: false,
        role: "writer".to_string(),
        path_prefix: None,
    };
    let json = serde_json::to_value(&member_accept).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["folder_hash", "owner_ss58", "role"].into_iter().collect::<BTreeSet<_>>(),
        "already_owner must be omitted from a real member accept; role is unconditional"
    );

    let owner_self_join = AcceptDriveInviteResponse {
        already_owner: true,
        ..member_accept
    };
    let json = serde_json::to_value(&owner_self_join).expect("serialize");
    assert_eq!(
        json.get("already_owner").and_then(serde_json::Value::as_bool),
        Some(true),
        "already_owner must be present (true) on the owner self-join no-op"
    );

    // The desktop consumes this response: a body WITHOUT the key must
    // deserialize as a plain member accept (`already_owner = false`).
    let decoded: AcceptDriveInviteResponse =
        serde_json::from_str(r#"{"owner_ss58":"5Owner","folder_hash":"0123456789abcdef"}"#).expect("deserialize");
    assert_eq!(decoded.owner_ss58, "5Owner");
    assert_eq!(decoded.folder_hash, "0123456789abcdef");
    assert!(!decoded.already_owner, "a missing already_owner key must read as false");
}

/// The login-rehydration listing (`GET /v1/drive-memberships`): each entry
/// carries the sealed grant blob (padded standard base64), the owner's
/// display label, and the member's role — the exact fields Task 4's
/// membership IPC forwards to the FE.
#[test]
fn drive_memberships_response_wire_pinned() {
    let resp: DriveMembershipsResponse = serde_json::from_str(
        r#"{
            "memberships": [{
                "owner_ss58": "5Owner",
                "folder_hash": "0123456789abcdef",
                "role": "writer",
                "grant_blob": "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=",
                "display_label": "team-docs",
                "created_at": "2026-08-20T00:00:00Z"
            }]
        }"#,
    )
    .expect("deserialize");
    let entry = &resp.memberships[0];
    assert_eq!(entry.owner_ss58, "5Owner");
    assert_eq!(entry.folder_hash, "0123456789abcdef");
    assert_eq!(entry.role, "writer");
    assert_eq!(entry.grant_blob, "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=");
    assert_eq!(entry.display_label, "team-docs");
    assert_eq!(entry.created_at, "2026-08-20T00:00:00Z");

    let json = serde_json::to_value(&DriveMembershipEntry { ..entry.clone() }).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["created_at", "display_label", "folder_hash", "grant_blob", "owner_ss58", "role"]
            .into_iter()
            .collect::<BTreeSet<_>>(),
        "DriveMembershipEntry baseline keys (profile/frozen/member_count omitted when unset)"
    );
}

/// Newer HCFS fields on memberships (hcfs #455 + freeze): optional on the wire.
#[test]
fn drive_memberships_profile_and_freeze_fields_parse() {
    let resp: DriveMembershipsResponse = serde_json::from_str(
        r#"{
            "memberships": [{
                "owner_ss58": "5Owner",
                "owner_name": "Ada",
                "folder_hash": "0123456789abcdef",
                "role": "writer",
                "grant_blob": "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=",
                "display_label": "team-docs",
                "created_at": "2026-08-20T00:00:00Z",
                "member_count": 3,
                "frozen": true,
                "frozen_until": "2026-10-01T00:00:00Z"
            }]
        }"#,
    )
    .expect("deserialize");
    let entry = &resp.memberships[0];
    assert_eq!(entry.owner_name.as_deref(), Some("Ada"));
    assert_eq!(entry.member_count, 3);
    assert!(entry.frozen);
    assert_eq!(entry.frozen_until.as_deref(), Some("2026-10-01T00:00:00Z"));
}

/// A held folder grant's `member_count` (hcfs #516) is the folder's own, read
/// per entry, and an absent key (an older server) reads as 0, which the
/// desktop forwards as "unknown", never as "0 members".
#[test]
fn folder_grant_member_count_parses_per_entry() {
    let resp: DriveMembershipsResponse = serde_json::from_str(
        r#"{
            "memberships": [],
            "folder_grants": [
                {
                    "owner_ss58": "5Owner",
                    "folder_hash": "0123456789abcdef",
                    "display_label": "team-docs",
                    "path_prefix": "Clients/ACME",
                    "role": "reader",
                    "grant_blob": "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=",
                    "created_at": "2026-09-29T00:00:00Z",
                    "member_count": 2
                },
                {
                    "owner_ss58": "5Owner",
                    "folder_hash": "0123456789abcdef",
                    "display_label": "team-docs",
                    "path_prefix": "Clients/Other",
                    "role": "reader",
                    "grant_blob": "eyJjaXBoZXJ0ZXh0IjoiLi4uIn0=",
                    "created_at": "2026-09-29T00:00:00Z"
                }
            ]
        }"#,
    )
    .expect("deserialize");
    let counts: Vec<(&str, u64)> = resp.folder_grants.iter().map(|g| (g.path_prefix.as_str(), g.member_count)).collect();
    assert_eq!(counts, [("Clients/ACME", 2), ("Clients/Other", 0)]);

    let json = serde_json::to_value(&resp.folder_grants[1]).expect("serialize");
    assert!(json.get("member_count").is_none(), "a zero count is omitted on the wire");
}

/// The owner-side members listing (`GET /v1/drives/{fh}/members`), consumed
/// by Task 6's members surface. Deliberately blob-free: grants are sealed to
/// each member and useless to the owner.
#[test]
fn drive_members_response_wire_pinned() {
    let resp: DriveMembersResponse =
        serde_json::from_str(r#"{"members": [{"member_ss58": "5Member", "role": "writer", "created_at": "2026-08-20T00:00:00Z", "member_name": "Grace", "member_email": "grace@example.com"}]}"#)
            .expect("deserialize");
    let entry = &resp.members[0];
    assert_eq!(entry.member_ss58, "5Member");
    assert_eq!(entry.role, "writer");
    assert_eq!(entry.created_at, "2026-08-20T00:00:00Z");
    assert_eq!(entry.member_name.as_deref(), Some("Grace"));
    assert_eq!(entry.member_email.as_deref(), Some("grace@example.com"));

    let json = serde_json::to_value(&DriveMemberEntry { ..entry.clone() }).expect("serialize");
    let keys: BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["created_at", "member_email", "member_name", "member_ss58", "role"]
            .into_iter()
            .collect::<BTreeSet<_>>(),
        "DriveMemberEntry wire keys must stay exactly these snake_case names, and never a grant blob"
    );
}

// ── Invite-fragment contract KATs ──────────────────────────────────────────
//
// The invite link carries the owner's folder-mnemonic ENTROPY (32 bytes) as
// `#k=<base64url no-pad>`; the recipient decodes and rebuilds the phrase via
// BIP-39. Both halves are cross-client contracts (Phase 3 console must
// produce/consume the identical encoding), so pin them with known answers.

#[test]
fn invite_fragment_entropy_round_trips_through_bip39() {
    // Canonical BIP-39 zero vector: 32 zero bytes → 23x "abandon" + "art".
    // A published vector, so the console can copy it verbatim.
    let zero = [0u8; 32];
    let mnemonic = bip39::Mnemonic::from_entropy(&zero).expect("entropy to mnemonic");
    assert_eq!(
        mnemonic.to_string(),
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon \
         abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art",
        "BIP-39 zero-vector phrase drifted"
    );

    // Round-trip with a non-trivial entropy: entropy → phrase → parse →
    // identical entropy. This is the exact path the invite accept runs.
    let entropy: Vec<u8> = (0u8..32).collect();
    let mnemonic = bip39::Mnemonic::from_entropy(&entropy).expect("entropy to mnemonic");
    let parsed = mnemonic.to_string().parse::<bip39::Mnemonic>().expect("phrase parses back");
    assert_eq!(parsed.to_entropy(), entropy, "entropy must survive the phrase round-trip");
}

#[test]
fn invite_fragment_base64url_no_pad_is_pinned() {
    let engine = &base64::engine::general_purpose::URL_SAFE_NO_PAD;

    // Known answer for the incrementing 32-byte pattern; 43 chars, no '='.
    let entropy: Vec<u8> = (0u8..32).collect();
    let encoded = engine.encode(&entropy);
    assert_eq!(
        encoded, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
        "base64url no-pad encoding of the invite entropy drifted"
    );
    assert!(!encoded.contains(['=', '+', '/']), "fragment must be URL-safe with no padding");

    let decoded = engine.decode(&encoded).expect("decode");
    assert_eq!(decoded, entropy, "entropy must survive the fragment round-trip");
}

// ── Shared-drive client-surface reachability ───────────────────────────────

/// Compile-time pin: Tasks 3-4 build on these exact paths. A bump that moves
/// or renames them must fail here, in the pin-bump PR, not in the feature
/// branch that consumes them.
#[test]
fn shared_drive_client_surface_is_reachable() {
    // `for_shared_drive` is the member-drive constructor Task 3 wires into
    // the init funnel. Taking the fn item is a pure compile-time reference.
    let _ = hcfs_client::drive::Drive::for_shared_drive::<&std::path::Path, &std::path::Path>;

    let identity = hcfs_client::drive::ForeignDriveIdentity {
        owner_ss58: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY".to_string(),
        folder_hash: "0123456789abcdef".to_string(),
        folder_mnemonic: zeroize::Zeroizing::new(TEST_MNEMONIC.to_string()),
        bearer_token: "bearer".to_string(),
        base_url: String::new(),
    };
    assert_eq!(identity.folder_hash.len(), 16);

    // The member flag Task 3 threads through `build_hcfs_config`.
    let config = hcfs_client::client::HcfsClientConfig {
        shared_drive_member: true,
        ..Default::default()
    };
    assert!(config.shared_drive_member);
}

/// The grant blob (Task 4) seals the owner's folder mnemonic to the member
/// via `mnemonic_blob`. Round-trip it and prove the SS58 AAD binding: a blob
/// sealed for one member must not open under another member's address.
#[test]
fn mnemonic_blob_seal_open_round_trips_with_ss58_binding() {
    const MEMBER_SS58: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
    const OTHER_SS58: &str = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

    let blob = seal_mnemonic(TEST_MNEMONIC, "correct horse battery staple", MEMBER_SS58).expect("seal");
    let opened = open_mnemonic(&blob, "correct horse battery staple", MEMBER_SS58).expect("open");
    assert_eq!(opened.as_str(), TEST_MNEMONIC, "sealed mnemonic must round-trip");

    let err = open_mnemonic(&blob, "correct horse battery staple", OTHER_SS58).expect_err("a different ss58 must fail the AEAD tag check");
    assert!(matches!(err, MnemonicBlobError::AeadTag), "got {err:?}");
}

// ── Folder-share client-surface pins (hcfs 27a48bd, desktop phase 3) ───────
//
// The browsable folder-share surface (`hcfs_client::client::folder_share`)
// the mint/list/revoke/expiry IPCs build on. Its wire types are private to
// hcfs-client (serialization happens inside `create_folder_share` et al. and
// hcfs pins the JSON in its own unit tests), so the desktop-visible contract
// is the URL builders, the token-hash digest, and the public structs —
// pinned here so a reshaping bump fails in the pin-bump PR, not at runtime
// in the feature branch that consumes them.

/// Exact recipient-URL vectors, copied from hcfs-client's own unit tests:
/// 32 zero bytes encode as 43 'A's in base64url-no-pad, and a trailing slash
/// on the console base must be trimmed. The console recipient page parses
/// exactly this `/share/folder/{token}#k=|#p=` shape, so the whole string is
/// pinned — a drifted path segment or fragment key breaks every minted link.
#[test]
fn folder_share_url_builders_are_pinned() {
    let public = build_folder_share_url("https://x.io/", "tok", &FileKey::from_bytes([0u8; 32]));
    assert_eq!(
        public,
        format!("https://x.io/share/folder/tok#k={}", "A".repeat(43)),
        "public folder-share URL drifted"
    );
    assert_eq!(
        public,
        build_folder_share_url("https://x.io", "tok", &FileKey::from_bytes([0u8; 32])),
        "a trailing slash on the console base must be trimmed"
    );

    let private = build_folder_share_url_private("https://x.io/", "tok", &[1, 2, 3]);
    assert_eq!(private, "https://x.io/share/folder/tok#p=AQID", "password folder-share URL drifted");
}

/// The owner listing carries `token_hash` (blake3 hex of the plaintext
/// token) ONLY; the desktop matches rows back to the tokens in its SQLite
/// keystore with this digest. Pin it to blake3 via the empty-string known
/// answer (the same vector hcfs pins against its server's `hash_token`) so
/// a digest swap can never silently orphan every stored share.
#[test]
fn folder_share_token_hash_is_pinned() {
    assert_eq!(
        folder_share_token_hash(""),
        "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
        "folder_share_token_hash must stay blake3 of the token bytes"
    );

    let hash = folder_share_token_hash("some-token");
    assert_eq!(hash.len(), 64, "token hash must be a 32-byte digest in hex");
    assert!(
        hash.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
        "token hash must be lowercase hex: {hash}"
    );
    assert_eq!(folder_share_token_hash("some-token"), hash, "token hash must be deterministic");
    assert_ne!(folder_share_token_hash("other-token"), hash, "distinct tokens must hash distinctly");
}

/// The structural invariant the keystore round-trip relies on: a
/// password-protected share's stored secret can only ever rebuild its `#p=`
/// link — never a password-free `#k=` one, which would strip the password
/// gate from a link the owner re-copies off the shares page.
#[test]
fn a_private_folder_share_secret_can_never_produce_a_key_url() {
    let blob = wrap_share_key("correct horse battery staple", &[7u8; 32]).expect("wrap share key");
    let url = build_folder_share_url_for("https://console.example.com", "tok", &ShareSecret::Private(blob)).expect("a folder secret");
    assert!(url.contains("#p="), "private secret must yield a #p= URL: {url}");
    assert!(!url.contains("#k="), "private secret must never yield a password-free #k= URL: {url}");

    let url = build_folder_share_url_for("https://console.example.com", "tok", &ShareSecret::Public([7u8; 32])).expect("a folder secret");
    assert_eq!(
        url,
        build_folder_share_url("https://console.example.com", "tok", &FileKey::from_bytes([7u8; 32])),
        "public secret must yield the plain #k= URL"
    );
}

// ── Link-secret folder links (hcfs #665) ───────────────────────────────────
//
// A folder link minted once the server advertises
// `folder_share_link_envelopes` carries a per-link secret (`#s=`, or `#sp=`
// under a password) and the server keeps the drive key sealed under it. The
// console recipient page parses exactly these shapes.

/// Exact link-secret URL vectors, the twins of
/// `folder_share_url_builders_are_pinned`.
#[test]
fn folder_link_url_builders_are_pinned() {
    let public = build_folder_link_url("https://x.io/", "tok", &[0u8; 32]);
    assert_eq!(
        public,
        format!("https://x.io/share/folder/tok#s={}", "A".repeat(43)),
        "link-secret URL drifted"
    );
    let private = build_folder_link_url_private("https://x.io/", "tok", &[1, 2, 3]);
    assert_eq!(private, "https://x.io/share/folder/tok#sp=AQID", "password link-secret URL drifted");
}

/// A link secret can only ever rebuild its `#s=` / `#sp=` link. A `#k=` /
/// `#p=` URL built from it would hand a recipient the link secret as if it
/// were the drive key: a link that opens nothing.
#[test]
fn a_link_secret_folder_share_secret_never_produces_a_key_url() {
    let url = build_folder_share_url_for("https://console.example.com", "tok", &ShareSecret::FolderLink([7u8; 32])).expect("a folder secret");
    assert_eq!(url, build_folder_link_url("https://console.example.com", "tok", &[7u8; 32]));
    assert!(!url.contains("#k="), "{url}");

    let blob = wrap_share_key("correct horse battery staple", &[7u8; 32]).expect("wrap");
    let url = build_folder_share_url_for("https://console.example.com", "tok", &ShareSecret::FolderLinkPrivate(blob)).expect("a folder secret");
    assert!(url.contains("#sp=") && !url.contains("#p="), "{url}");
}

/// The fragment parser reads back every form the builders write, which is
/// what the Copy link on the shares page and every other device rely on.
#[test]
fn every_folder_link_fragment_parses_back() {
    let fragment = |url: &str| url.split_once('#').expect("fragment").1.to_string();
    let blob = wrap_share_key("correct horse battery staple", &[7u8; 32]).expect("wrap");
    assert_eq!(
        parse_folder_share_fragment(&fragment(&build_folder_share_url("https://x.io", "t", &FileKey::from_bytes([1u8; 32])))).expect("k"),
        FolderShareFragment::LegacyKey([1u8; 32])
    );
    assert_eq!(
        parse_folder_share_fragment(&fragment(&build_folder_share_url_private("https://x.io", "t", &blob))).expect("p"),
        FolderShareFragment::LegacyWrapped(blob.clone())
    );
    assert_eq!(
        parse_folder_share_fragment(&fragment(&build_folder_link_url("https://x.io", "t", &[2u8; 32]))).expect("s"),
        FolderShareFragment::LinkSecret([2u8; 32])
    );
    assert_eq!(
        parse_folder_share_fragment(&fragment(&build_folder_link_url_private("https://x.io", "t", &blob))).expect("sp"),
        FolderShareFragment::LinkSecretWrapped(blob)
    );
}

/// The member mint builds its link with `mint_folder_link`: the envelope
/// opens to the drive key under the link secret the keystore keeps, and the
/// envelope and digest are the sizes the server stores.
#[test]
fn a_minted_folder_link_opens_to_the_drive_key() {
    let file_key = [9u8; 32];
    let FolderLinkMint {
        secret,
        link_envelope,
        link_fetch_digest,
    } = mint_folder_link(&FileKey::from_bytes(file_key), None).expect("mint");
    let ShareSecret::FolderLink(link_secret) = secret else {
        panic!("a passwordless mint keeps a public link secret, got {secret:?}");
    };
    assert_ne!(link_secret, file_key, "the link secret is never the drive key");
    assert_eq!(link_envelope.len(), hcfs_shared::shares::FOLDER_LINK_ENVELOPE_LEN);
    assert_eq!(link_fetch_digest.len(), hcfs_shared::shares::FOLDER_LINK_FETCH_DIGEST_LEN);
    assert_eq!(
        *open_folder_link_envelope(&link_secret, &link_envelope).expect("open").as_bytes(),
        file_key
    );

    let private = mint_folder_link(&FileKey::from_bytes(file_key), Some("correct horse battery staple")).expect("mint private");
    assert!(matches!(private.secret, ShareSecret::FolderLinkPrivate(_)), "{:?}", private.secret);

    // The recipient-side open the shares page does not use, referenced so a
    // signature change fails here.
    let _ = hcfs_client::client::HcfsClient::open_folder_link;
}

// ── Link-secret file links (hcfs #1253) ────────────────────────────────────
//
// `create_share` stores a `FileLink` / `FileLinkPrivate` secret and hands out
// `/share/<token>#s=` / `#sp=` once the server keeps the link envelope. The
// shares page and the tray's Copy link rebuild those URLs from the keystore,
// and the console's `/share/` page parses exactly these shapes (hcfs#1273).

/// Exact file link URL vectors: the `/share/` path of a file link with the
/// folder links' `#s=` / `#sp=` fragments, rebuilt from the stored secret.
#[test]
fn file_link_url_builders_are_pinned() {
    use hcfs_client::client::file_link::{build_file_link_url, build_file_link_url_private};
    use hcfs_client::client::share::build_share_url_for;

    let public = build_file_link_url("https://x.io/", "tok", &[0u8; 32]);
    assert_eq!(public, format!("https://x.io/share/tok#s={}", "A".repeat(43)), "file link URL drifted");
    assert_eq!(
        build_share_url_for("https://x.io", "tok", &ShareSecret::FileLink([0u8; 32])).expect("a file secret"),
        public
    );

    let private = build_file_link_url_private("https://x.io/", "tok", &[1, 2, 3]);
    assert_eq!(private, "https://x.io/share/tok#sp=AQID", "password file link URL drifted");
    let blob = wrap_share_key("correct horse battery staple", &[7u8; 32]).expect("wrap");
    let url = build_share_url_for("https://x.io", "tok", &ShareSecret::FileLinkPrivate(blob)).expect("a file secret");
    assert!(url.starts_with("https://x.io/share/tok#sp="), "{url}");
}

/// A file link secret never reaches a folder URL, and a folder link secret
/// never a file URL: each path refuses the other kind with `WrongShareKind`,
/// which the folder listing and the file listing both rely on.
#[test]
fn a_link_secret_only_rebuilds_its_own_kind_of_link() {
    use hcfs_client::client::share::{ShareError, build_share_url_for};

    for secret in [ShareSecret::FileLink([7u8; 32]), ShareSecret::FileLinkPrivate(vec![7u8; 89])] {
        assert!(
            matches!(
                build_folder_share_url_for("https://x.io", "tok", &secret),
                Err(ShareError::WrongShareKind)
            ),
            "{secret:?}"
        );
    }
    for secret in [ShareSecret::FolderLink([7u8; 32]), ShareSecret::FolderLinkPrivate(vec![7u8; 89])] {
        assert!(
            matches!(build_share_url_for("https://x.io", "tok", &secret), Err(ShareError::WrongShareKind)),
            "{secret:?}"
        );
    }
}

/// The calls `shares::file_link_key` and the owner wraps make: the anonymous
/// link-key open that recovers a `#s=` link's share key, and the wrap codec
/// the desktop's own is checked against both ways.
#[test]
fn file_link_client_surface_is_reachable() {
    let _ = hcfs_client::client::HcfsClient::open_file_link;
    let _ = hcfs_client::client::share_wrap::seal_file_owner_secret;
    let _ = hcfs_client::client::share_wrap::open_file_owner_secret;
    assert!(ShareSecret::FileLink([0u8; 32]).is_file_link());
    assert!(ShareSecret::FileLinkPrivate(vec![0u8; 89]).is_private());
}

/// A revision id is a 32-number JSON array on the wire, as `[u8; 32]` was:
/// the desktop's own drive-move wire types (`drive_move::wire`) carry it and
/// their JSON pins assume that shape.
#[test]
fn revision_id_wire_shape_is_pinned() {
    use hcfs_shared::revision_id::RevisionId;

    let id = RevisionId::from_bytes([9u8; 32]);
    assert_eq!(serde_json::to_value(id).expect("serialize"), serde_json::json!(vec![9u8; 32]));
    assert_eq!(serde_json::from_value::<RevisionId>(serde_json::json!(vec![9u8; 32])).expect("parse"), id);
    assert_eq!(id.to_hex(), "09".repeat(32));
}

/// The sync event the bridge matches for a long token-refresh hold (hcfs
/// #1245). `SyncEvent` is not `#[non_exhaustive]`, so the bridge's exhaustive
/// match already fails on a new variant; this pins the field it ignores.
#[test]
fn token_refresh_held_event_is_pinned() {
    use hcfs_client::engine::SyncEvent;

    let SyncEvent::TokenRefreshHeld { held_secs: _ } = (SyncEvent::TokenRefreshHeld { held_secs: 91 }) else {
        unreachable!("a TokenRefreshHeld value is that variant");
    };
}

/// Compile-time pin of the folder-share structs and owner operations the
/// mint/list/revoke/expiry IPCs consume, mirroring
/// `shared_drive_client_surface_is_reachable`: the exhaustive struct
/// literals make a field rename, drop, or addition fail here, in the
/// pin-bump PR.
#[test]
fn folder_share_client_surface_is_reachable() {
    let options = FolderShareOptions {
        path_prefix: "photos/2026",
        display_name: "2026",
        ttl: ShareTtl::Days7,
        password: Some("correct horse battery staple"),
        console_base_url: "https://console.example.com",
    };
    assert_eq!(options.path_prefix, "photos/2026");

    let created_at = "2026-08-23T00:00:00Z".parse::<chrono::DateTime<chrono::Utc>>().expect("timestamp parses");
    let item = FolderShareListItem {
        // New upstream field (hcfs #457/#458 sealed invite tokens); this
        // contract test pins unrelated listing fields.
        owner_wrap: None,
        token_hash: folder_share_token_hash("tok"),
        folder_hash: "0123456789abcdef".to_string(),
        path_prefix: String::new(),
        display_name: "My Drive".to_string(),
        created_at,
        expires_at: None,
        revoked_at: Some(created_at),
        source: FolderShareSource::Drive,
        link_format: FolderLinkFormat::Legacy,
    };
    assert_eq!(item.path_prefix, "", "whole-drive share is the empty prefix");

    let created = CreatedFolderShare {
        share_token: "tok".to_string(),
        share_url: build_folder_share_url("https://console.example.com", "tok", &FileKey::from_bytes([0u8; 32])),
        expires_at: None,
    };
    assert!(created.share_url.contains("/share/folder/"));

    // The four owner operations the IPCs wire up. Taking the fn items is a
    // pure compile-time reference.
    let _ = hcfs_client::client::HcfsClient::create_folder_share;
    let _ = hcfs_client::client::HcfsClient::list_folder_shares;
    let _ = hcfs_client::client::HcfsClient::revoke_folder_share;
    let _ = hcfs_client::client::HcfsClient::update_folder_share_expiry;
}

// ── Mass-delete hold surface (hcfs #550) ───────────────────────────────────

/// Compile-time pin of the calls the large-delete prompt makes. Each fn item
/// is bound to its full signature, so a changed argument, return or error
/// type fails here in the pin-bump PR. The `Drive` trio is the lock-free path
/// (a throwaway `Drive::with_config_dir` for the drive's config directory
/// answers while the syncing manager holds its lock); the `DriveManager`
/// pair is where the typed `MassDeleteRequestError` comes from.
#[test]
fn mass_delete_client_surface_is_reachable() {
    use hcfs_client::drive::Drive;
    use hcfs_client::engine::DriveManager;
    use hcfs_client::sync::{HeldMassDelete, MassDeleteRequestError, MassDeleteRestoreRequest, MassDeleteSide, SyncResult};

    let _: fn(&'static std::path::Path, &'static std::path::Path) -> Drive = Drive::with_config_dir::<&std::path::Path, &std::path::Path>;
    let _: fn(&Drive) -> SyncResult<Vec<HeldMassDelete>> = Drive::held_mass_deletes;
    let _: fn(&Drive, MassDeleteSide, usize) -> SyncResult<MassDeleteRestoreRequest> = Drive::restore_mass_delete;
    let _: fn(&Drive, MassDeleteSide, usize) -> SyncResult<()> = Drive::confirm_mass_delete;

    let _: fn(&DriveManager) -> Result<Vec<HeldMassDelete>, String> = DriveManager::held_mass_deletes;
    let _: fn(&DriveManager, MassDeleteSide, usize) -> Result<MassDeleteRestoreRequest, MassDeleteRequestError> = DriveManager::restore_mass_delete;
    let _: fn(&DriveManager, MassDeleteSide, usize) -> Result<(), MassDeleteRequestError> = DriveManager::confirm_mass_delete;
}

/// Exhaustive literals of the records the prompt reads: a renamed, dropped
/// or added field fails here. `HoldState` is the gate the folder job keys
/// on: closed for `Held` AND `Restoring`, so both names are pinned, with the
/// wire strings and the default an older held-set file reads as.
#[test]
fn held_mass_delete_records_are_pinned() {
    use hcfs_client::sync::{HeldMassDelete, HoldState, MassDeleteRestoreRequest, MassDeleteSide};

    let held = HeldMassDelete {
        side: MassDeleteSide::Server,
        state: HoldState::Restoring,
        count: 150,
        synced_count: 200,
        held_at: 1_700_000_000,
    };
    assert_eq!(held.state, HoldState::Restoring);

    let request = MassDeleteRestoreRequest {
        side: MassDeleteSide::Local,
        count: 150,
    };
    assert_eq!(request.count, 150);

    assert_eq!(HoldState::default(), HoldState::Held);
    for (state, wire) in [(HoldState::Held, "held"), (HoldState::Restoring, "restoring")] {
        assert_eq!(serde_json::to_value(state).expect("serialize hold state"), serde_json::json!(wire));
        assert_eq!(state.as_str(), wire);
    }
}

/// The side crosses the IPC boundary both ways (the hold event out, the
/// restore/confirm request back), as these lowercase strings.
#[test]
fn mass_delete_side_wire_values_are_pinned() {
    use hcfs_client::sync::MassDeleteSide;

    for (side, wire) in [(MassDeleteSide::Server, "server"), (MassDeleteSide::Local, "local")] {
        assert_eq!(serde_json::to_value(side).expect("serialize side"), serde_json::json!(wire));
        assert_eq!(
            serde_json::from_value::<MassDeleteSide>(serde_json::json!(wire)).expect("deserialize side"),
            side
        );
        assert_eq!(side.as_str(), wire);
        assert_eq!(wire.parse::<MassDeleteSide>().expect("parse side"), side);
    }
    assert!("Server".parse::<MassDeleteSide>().is_err(), "the names are case-sensitive");
}

/// The desktop branches on `MassDeleteRequestError` by `kind`, never by text
/// (NothingHeld refreshes, HoldChanged asks again with the new count,
/// RestoreInProgress waits, MemberCannotRestore hides Restore). Every kind
/// and its fields are pinned as hcfs serializes them; the enum is
/// `#[non_exhaustive]`, so a new kind still needs a deliberate arm.
#[test]
fn mass_delete_request_error_kinds_are_pinned() {
    use hcfs_client::sync::{MassDeleteRequestError as E, MassDeleteSide};
    use serde_json::json;

    let side = MassDeleteSide::Server;
    let cases = [
        (E::NothingHeld { side }, json!({"kind": "nothing_held", "side": "server"})),
        (
            E::HoldChanged { side, held: 160, shown: 150 },
            json!({"kind": "hold_changed", "side": "server", "held": 160, "shown": 150}),
        ),
        (E::RestoreInProgress { side }, json!({"kind": "restore_in_progress", "side": "server"})),
        (E::MemberCannotRestore, json!({"kind": "member_cannot_restore"})),
        (
            E::Failed {
                message: "disk full".to_string(),
            },
            json!({"kind": "failed", "message": "disk full"}),
        ),
    ];
    for (error, wire) in cases {
        assert_eq!(serde_json::to_value(&error).expect("serialize request error"), wire, "{error:?}");
        assert!(!error.to_string().is_empty(), "{error:?} has a display message");
    }
}

/// Behaviour the prompt relies on, against a fresh config directory: an
/// unrecorded hold reads as nothing held (not an error), and a restore with
/// nothing held is the typed `NothingHeld`, which the prompt answers by
/// refreshing rather than by showing a failure.
#[test]
fn a_fresh_drive_holds_nothing_and_refuses_a_restore_as_nothing_held() {
    use hcfs_client::drive::Drive;
    use hcfs_client::engine::DriveManager;
    use hcfs_client::sync::{MassDeleteRequestError, MassDeleteSide};

    let sync_dir = tempfile::tempdir().expect("sync dir");
    let config_dir = tempfile::tempdir().expect("config dir");

    let drive = Drive::with_config_dir(sync_dir.path(), config_dir.path());
    assert_eq!(drive.held_mass_deletes().expect("readable"), Vec::new());

    let manager = DriveManager::new(sync_dir.path().to_path_buf(), config_dir.path().to_path_buf());
    assert_eq!(manager.held_mass_deletes().expect("readable"), Vec::new());
    assert_eq!(
        manager.restore_mass_delete(MassDeleteSide::Server, 150),
        Err(MassDeleteRequestError::NothingHeld {
            side: MassDeleteSide::Server
        })
    );
}

/// The reason a server-side restore is refused, as hcfs serializes it (the
/// desktop shows the free-space copy for `insufficient_space`).
#[test]
fn restore_refusal_wire_shape_is_pinned() {
    use hcfs_client::sync::RestoreRefusal;

    let refusal = RestoreRefusal::InsufficientSpace { needed: 4096 };
    assert_eq!(
        serde_json::to_value(refusal).expect("serialize refusal"),
        serde_json::json!({"reason": "insufficient_space", "needed": 4096})
    );
    assert_eq!(refusal.as_str(), "insufficient_space");
}

/// The three mass-delete events by name, every field named: the bridge
/// matches on them, so a renamed variant or field fails here as well as in
/// the bridge's exhaustive match.
#[test]
fn mass_delete_sync_events_are_pinned() {
    use hcfs_client::engine::SyncEvent;
    use hcfs_client::sync::{MassDeleteSide, RestoreRefusal};

    let label = || "default".to_string();
    let events = [
        SyncEvent::MassDeleteHeld {
            label: label(),
            side: MassDeleteSide::Server,
            count: 150,
            synced_count: 200,
        },
        SyncEvent::MassDeleteRestored {
            label: label(),
            side: MassDeleteSide::Server,
            restored: 140,
            pending: 6,
            skipped: 4,
        },
        SyncEvent::MassDeleteRestoreRefused {
            label: label(),
            side: MassDeleteSide::Server,
            reason: RestoreRefusal::InsufficientSpace { needed: 4096 },
        },
    ];
    // `SyncEvent` has no `Debug`, so name each one to show they survive the
    // round trip through a match as the variant they were built as.
    let names: Vec<&str> = events
        .iter()
        .map(|event| match event {
            SyncEvent::MassDeleteHeld { .. } => "held",
            SyncEvent::MassDeleteRestored { .. } => "restored",
            SyncEvent::MassDeleteRestoreRefused { .. } => "refused",
            _ => "other",
        })
        .collect();
    assert_eq!(names, ["held", "restored", "refused"]);
}

/// An unmounted drive folder fails the whole cycle with `RootNotMounted`,
/// and the desktop only sees it as the `SyncError` event's string, so its
/// message is what the desktop classifies. Pinned verbatim, and pinned to
/// leave the folder path out (hcfs classifies cycle errors by substring, so a
/// folder named like an error must not change the class).
#[test]
fn root_not_mounted_message_is_pinned() {
    use hcfs_client::sync::SyncError;

    let error = SyncError::RootNotMounted {
        path: "/Volumes/Backup401/Hippius".to_string(),
    };
    let message = error.to_string();
    assert_eq!(
        message,
        "The drive folder is not the volume it was: it was a mounted disk or share and is now missing or a plain folder \
         on its parent's disk. Nothing was synced; mount it and sync again."
    );
    assert!(!message.contains("Backup401"), "the path stays out of the message");
}

/// One-off downloads and recovery verify against a row they already hold
/// (`sync::listing_cache`, the recovery listings) instead of letting hcfs
/// page the drive's listing per file. Pin the calls and the row fields that
/// path builds `ExpectedContent` from, so a bump that reshapes them fails
/// here rather than in a download.
#[test]
fn expected_content_download_surface_is_pinned() {
    use hcfs_client::drive::remote::{ExpectedContent, RemoteFileInfo};
    use hcfs_shared::network::RemoteFileEntry;

    let _: fn(&RemoteFileInfo) -> Result<ExpectedContent, hcfs_client::sync::SyncError> = ExpectedContent::from_info;
    let _ = hcfs_client::drive::remote::download_remote_file_expecting::<fn(u64, u64)>;

    let entry = RemoteFileEntry {
        path_hash: hcfs_shared::path_hash::PathHash::from_bytes([1; 32]),
        salted_hash: hcfs_shared::salted_hash::SaltedHash::from_bytes([2; 32]),
        size_bytes: 3,
        revision_seq: 4,
        revision_id: hcfs_shared::revision_id::RevisionId::from_bytes([5; 32]),
        ..serde_json::from_value(serde_json::json!({
            "path_hash": vec![0u8; 32],
            "salted_hash": vec![0u8; 32],
            "size_bytes": 0,
            "revision_seq": 0,
            "revision_id": vec![0u8; 32],
            "created_at": 0,
            "updated_at": 0,
        }))
        .expect("a minimal row parses")
    };
    let expected = ExpectedContent {
        salted_hash: entry.salted_hash,
        size_bytes: entry.size_bytes,
        revision_id: entry.revision_id,
    };
    assert_eq!(expected.size_bytes, 3);
}

/// Compile-time pin of the uploaded-copy folder-share surface the Finder
/// outside-folder share consumes. Exhaustive literals: a renamed, dropped or
/// added field fails here, in the pin-bump PR, not in the share path at
/// runtime. `CreatedFolderShare` is the same return type the drive mint
/// pins above.
#[test]
fn upload_folder_share_client_surface_is_reachable() {
    let file = UploadFolderEntry::File {
        relative_path: "sub/a.txt".to_string(),
        source: std::path::PathBuf::from("/tmp/T2-KD/sub/a.txt"),
        size: 5,
    };
    let dir = UploadFolderEntry::Dir {
        relative_path: "empty".to_string(),
    };
    let UploadFolderEntry::File { size, .. } = &file else {
        panic!("expected a file entry, got {file:?}");
    };
    assert_eq!(*size, 5);
    assert_ne!(file, dir, "file and directory entries are distinct values");

    // Borrowed, like `FolderShareOptions`, and passed by reference.
    let options = UploadFolderShareOptions {
        display_name: "T2-KD",
        ttl: ShareTtl::Days7,
        password: None,
        console_base_url: "https://console.example.com",
    };
    assert_eq!(options.display_name, "T2-KD");

    let _ = hcfs_client::client::HcfsClient::create_upload_folder_share;
}

/// The listing's source discriminator. `Drive` is the default because a row
/// from a server that predates uploaded copies carries no `source` and is a
/// drive link; the wire strings are what the listing and the console read.
#[test]
fn folder_share_source_wire_values_are_pinned() {
    assert_eq!(FolderShareSource::default(), FolderShareSource::Drive);

    for (source, wire) in [(FolderShareSource::Drive, "drive"), (FolderShareSource::Upload, "upload")] {
        assert_eq!(serde_json::to_value(source).expect("serialize source"), serde_json::json!(wire));
        assert_eq!(source.as_str(), wire);
        assert_eq!(FolderShareSource::from_column(wire), Some(source));
    }
    assert_eq!(
        FolderShareSource::from_column("somethingnew"),
        None,
        "an unknown source is the caller's call"
    );
}

/// The uploaded-copy `FolderShareError` variants the desktop maps to its own
/// copy, matched by name. Constructing each with every field named means a
/// rename, a dropped field or a re-shaped variant fails here rather than
/// silently falling into the non-exhaustive catch-all arm, where the user
/// would get generic text instead of "rename this file".
#[test]
fn upload_folder_share_error_variants_are_reachable() {
    let path = || "sub/a.txt".to_string();
    let errors = [
        FolderShareError::EmptyFolder,
        FolderShareError::TooManyItems { count: 50_001, max: 50_000 },
        FolderShareError::DirListTooLarge { bytes: 7, max: 6 },
        FolderShareError::InvalidPath {
            relative_path: path(),
            reason: "control character".to_string(),
        },
        FolderShareError::FileTooLarge {
            relative_path: path(),
            size: u64::MAX,
        },
        FolderShareError::PathCollision { relative_path: path() },
        FolderShareError::SourceChanged { relative_path: path() },
        FolderShareError::SourceUnreadable {
            relative_path: path(),
            source: std::io::Error::from(std::io::ErrorKind::PermissionDenied),
        },
        FolderShareError::TooManyUploadsInProgress { max: 8 },
        FolderShareError::Cancelled,
        FolderShareError::NotFound,
        FolderShareError::Server {
            status: 402,
            message: "quota".to_string(),
        },
    ];
    assert_eq!(errors.len(), 12);
}

/// Limits the desktop's folder scan pre-empts with friendly copy before a
/// byte uploads. They come from hcfs-shared so the scan and the server can
/// never disagree; a changed value must be a visible decision in the
/// pin-bump PR, because the desktop's refusal copy names these numbers.
#[test]
fn upload_folder_share_limits_are_pinned() {
    use hcfs_shared::shares::{
        MAX_UPLOAD_FOLDER_SHARE_DIRS, MAX_UPLOAD_FOLDER_SHARE_DIRS_BYTES, MAX_UPLOAD_FOLDER_SHARE_FILE_CIPHERTEXT, MAX_UPLOAD_FOLDER_SHARE_FILES,
        MAX_UPLOADING_FOLDER_SHARES_PER_ACCOUNT,
    };

    assert_eq!(MAX_UPLOAD_FOLDER_SHARE_FILES, 50_000);
    assert_eq!(MAX_UPLOAD_FOLDER_SHARE_DIRS, 50_000);
    assert_eq!(MAX_UPLOAD_FOLDER_SHARE_DIRS_BYTES, 6 * 1024 * 1024);
    assert_eq!(MAX_UPLOAD_FOLDER_SHARE_FILE_CIPHERTEXT, 5 * 1024 * 1024 * 1024);
    assert_eq!(MAX_UPLOADING_FOLDER_SHARES_PER_ACCOUNT, 8);
}

// ── Empty-listing confirmation (hcfs #550) ─────────────────────────────────

/// The confirmation the empty-drive prompt writes, through the same
/// lock-free `DriveManager` the large-delete answers use, plus `Drive`'s own
/// method that refuses a member at cycle time.
#[test]
fn empty_remote_confirmation_surface_is_reachable() {
    use hcfs_client::drive::Drive;
    use hcfs_client::engine::DriveManager;
    use hcfs_client::sync::SyncResult;

    let _: fn(&Drive) -> SyncResult<()> = Drive::confirm_empty_remote;
    let _: fn(&DriveManager) -> Result<(), String> = DriveManager::confirm_empty_remote;
}

/// The desktop recognises the refusal by its Display with only the count
/// free (`events::suspicious_empty_remote_count`); a reworded upstream
/// message must fail here, not turn the prompt into a generic failure.
#[test]
fn suspicious_empty_remote_display_carries_its_count() {
    use hcfs_client::sync::SyncError;

    let error = SyncError::SuspiciousEmptyRemote { synced_count: 4_321 }.to_string();
    assert_eq!(
        tauri_project_lib::sync::events::suspicious_empty_remote_count(&error),
        Some(4_321),
        "{error}"
    );
    assert!(error.starts_with("Suspicious empty remote response"), "{error}");
}

/// On a member drive the engine checks for a revocation before the refusal
/// reaches the desktop (`try_error_folder_recovery`): a confirmed one arrives
/// as the revoked marker instead, so the prompt only ever shows a member a
/// drive that still exists.
#[test]
fn the_engine_checks_a_member_refusal_for_revocation_first() {
    use hcfs_client::sync::SyncError;

    let error = SyncError::SuspiciousEmptyRemote { synced_count: 1 }.to_string();
    assert!(hcfs_client::engine::classify::is_member_revocation_candidate_error(&error));
}

/// A confirmation written through a never-initialized manager lands as the
/// marker file hcfs reads at the start of the next cycle, under the name the
/// desktop wipes on drive removal (`HCFS_HOLD_FILES`).
#[test]
fn a_throwaway_manager_writes_the_empty_remote_marker() {
    use hcfs_client::engine::DriveManager;

    let sync_dir = tempfile::tempdir().expect("sync dir");
    let config_dir = tempfile::tempdir().expect("config dir");

    let manager = DriveManager::new(sync_dir.path().to_path_buf(), config_dir.path().to_path_buf());
    manager
        .confirm_empty_remote()
        .expect("an unconfigured manager has no membership to refuse");

    assert!(config_dir.path().join("confirm_empty_remote").is_file());
}

// =============================================================================
// Error shapes the failure classifiers read
// =============================================================================

/// `sync/projection/events.rs` recognises a transport failure that reaches an
/// `Other` message by `SyncError::Network`'s `Display` prefix.
#[test]
fn network_error_display_keeps_its_prefix() {
    let text = hcfs_client::sync::SyncError::Network("error sending request: tcp connect error".into()).to_string();
    assert!(text.starts_with("Network error:"), "{text}");
}

/// The payload mapping relies on hcfs typing these, not on their text: a
/// transport failure is `Network` without a status, and a session-cap 429
/// is `ServerError { 429 }` (the amber "will retry" copy).
#[test]
fn network_and_http_failures_classify_to_their_kinds() {
    use hcfs_client::engine::events::FileFailureKind;
    use hcfs_client::sync::SyncError;

    let (kind, status) = FileFailureKind::classify(&SyncError::Network("connection refused".into()));
    assert!(matches!(kind, FileFailureKind::Network { .. }), "{kind:?}");
    assert_eq!(status, None);

    let session_cap = SyncError::Http {
        status: 429,
        code: Some("session_limit".into()),
        message: "Too many active upload sessions".into(),
    };
    let (kind, status) = FileFailureKind::classify(&session_cap);
    assert_eq!(kind, FileFailureKind::ServerError { status: 429 });
    assert_eq!(status, Some(429));
}
// ── Link-secret drive invites (hcfs #686) ──────────────────────────────────
//
// An invite minted once the server advertises `drive_invite_link_envelopes`
// carries a per-link secret (`#i=`) derived from the drive entropy and the
// token, and the server keeps the invite's key sealed under it. The console's
// invite page parses exactly these shapes, and every client re-derives the
// same secret from the listing.

/// Exact `#i=` URL vector, the twin of `invite_fragment_base64url_no_pad_is_pinned`.
#[test]
fn invite_link_url_builder_is_pinned() {
    let url = hcfs_client::client::invite_link::build_invite_link_url("https://x.io/", "tok", &[0u8; 32]);
    assert_eq!(
        url,
        format!("https://x.io/invite/tok#i={}", "A".repeat(43)),
        "link-secret invite URL drifted"
    );
}

/// The invite id the PUT addresses is `hex(blake3(token))`, the same id the
/// desktop's sealed-token code and the server use.
#[test]
fn invite_link_mint_addresses_the_listed_invite_id() {
    let mint =
        hcfs_client::client::invite_link::mint_invite_link(&[0x11u8; 32], hcfs_client::client::invite_link::InviteLinkTarget::Drive, "tok_abc")
            .expect("mint");
    assert_eq!(
        mint.invite_id_hex(),
        tauri_project_lib::shared_drives::invite_token::invite_id_for_token("tok_abc")
    );
}

/// The parser reads back both invite forms the console's page accepts.
#[test]
fn every_invite_fragment_parses_back() {
    use hcfs_client::client::invite_link::{InviteFragment, build_invite_link_url, build_legacy_invite_url, parse_invite_fragment};
    let fragment = |url: &str| url.split_once('#').expect("fragment").1.to_string();
    assert_eq!(
        parse_invite_fragment(&fragment(&build_legacy_invite_url("https://x.io", "t", &[1u8; 32]))).expect("k"),
        InviteFragment::LegacyKey([1u8; 32])
    );
    assert_eq!(
        parse_invite_fragment(&fragment(&build_invite_link_url("https://x.io", "t", &[2u8; 32]))).expect("i"),
        InviteFragment::LinkSecret([2u8; 32])
    );
}

/// The PUT body and answer the desktop sends and reads: standard base64 of a
/// 73-byte envelope and a 32-byte digest, and `{"stored": bool}`.
#[test]
fn invite_link_envelope_wire_is_pinned() {
    let req = hcfs_shared::network::SetInviteLinkEnvelopeRequest {
        link_envelope: "ZW52".into(),
        link_fetch_digest: "ZGln".into(),
    };
    assert_eq!(
        serde_json::to_value(&req).expect("serialize"),
        serde_json::json!({ "link_envelope": "ZW52", "link_fetch_digest": "ZGln" })
    );
    let resp: hcfs_shared::network::SetInviteLinkEnvelopeResponse = serde_json::from_str(r#"{"stored":true}"#).expect("parse");
    assert!(resp.stored);
    assert_eq!(hcfs_shared::shares::INVITE_LINK_ENVELOPE_LEN, 73);
}

/// The Free plan's recording count reads `capture_kind` off every listed
/// row (`capture::recording_allowance`): `"recording"` for a screen
/// recording, the key absent for any other file, and absent from an older
/// server's rows.
#[test]
fn remote_file_entry_carries_the_capture_kind() {
    use hcfs_shared::network::RemoteFileEntry;

    let row = |kind: Option<&str>| {
        let mut json = serde_json::json!({
            "path_hash": vec![0u8; 32],
            "salted_hash": vec![0u8; 32],
            "size_bytes": 0,
            "revision_seq": 0,
            "revision_id": vec![0u8; 32],
            "created_at": 0,
            "updated_at": 0,
        });
        if let Some(kind) = kind {
            json["capture_kind"] = serde_json::json!(kind);
        }
        serde_json::from_value::<RemoteFileEntry>(json).expect("a row parses")
    };
    let recording: Option<String> = row(Some("recording")).capture_kind;
    assert_eq!(recording.as_deref(), Some("recording"));
    assert_eq!(row(None).capture_kind, None, "an older server's row has no kind");
}

/// The launch sweep of moves a crash left open reads `GET /v1/drive_moves`
/// through these types (`drive_move::sweep_with`). Exhaustive literal: a
/// renamed, dropped or added field fails here, in the pin-bump PR.
#[test]
fn open_drive_moves_listing_is_pinned() {
    use hcfs_shared::network::{DriveRef, ListDriveMovesResult, NetworkResponse, OpenDriveMove};

    let body = serde_json::json!({ "Success": { "moves": [{
        "move_id": "00112233445566778899aabbccddeeff",
        "source": { "ss58_address": "5Owner", "folder_hash": "0123456789abcdef" },
        "dest": { "ss58_address": "5Owner", "folder_hash": "fedcba9876543210" },
        "created_at": 1_794_830_000,
        "expires_at": 1_794_916_400,
        "staged_files": 12,
        "staged_bytes": 48_210_944
    }]}});
    let NetworkResponse::Success(listed) = serde_json::from_value::<NetworkResponse<ListDriveMovesResult>>(body).expect("parses") else {
        panic!("success")
    };
    let expected = OpenDriveMove {
        move_id: "00112233445566778899aabbccddeeff".into(),
        opened_by_ss58: String::new(),
        source: DriveRef {
            ss58_address: "5Owner".into(),
            folder_hash: "0123456789abcdef".into(),
        },
        dest: DriveRef {
            ss58_address: "5Owner".into(),
            folder_hash: "fedcba9876543210".into(),
        },
        created_at: 1_794_830_000,
        expires_at: 1_794_916_400,
        staged_files: 12,
        staged_bytes: 48_210_944,
        held_bytes: 0,
    };
    assert_eq!(listed.moves, vec![expected]);
}

/// K-1 (hcfs#1609): the invite listing's row carries the requester's key
/// signature flat, as `key_signature` / `key_signer`, and the desktop reads
/// exactly those into the row it checks before sealing. Built from the
/// server's own type, so a rename on either side fails here.
#[test]
fn drive_invite_listing_key_signature_wire_pinned() {
    use tauri_project_lib::shared_drives::commands::DriveInviteInfo;

    let mut server: hcfs_shared::network::DriveInviteEntry = serde_json::from_value(serde_json::json!({
        "invite_id": "a".repeat(64),
        "role": "reader",
        "minted_by": "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH",
        "expires_at": "2026-12-31T00:00:00Z",
        "max_uses": 1,
        "use_count": 0,
        "revoked": false,
        "valid": true,
        "created_at": "2026-12-01T00:00:00Z",
        "email_status": "awaiting_seal",
        "requester_ss58": "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH",
        "requester_pubkey": "6BqPMh7qcytz3nkf6s/rtNJ/7MCKbPkSh0Il5tm3gmU=",
    }))
    .expect("the server's row parses");
    assert!(server.requester_key_signature.is_none(), "unsigned row: no signature fields");
    server.requester_key_signature = Some(hcfs_shared::network::InviteKeySignature {
        signature: "c2ln".to_string(),
        signer: "5EHgWw2Af1pnoc7f1A8bfmM97W3DAYW8xr82RfhLL9oAabAe".to_string(),
    });
    let wire = serde_json::to_value(&server).expect("serialize");
    assert_eq!(wire["key_signature"], "c2ln");
    assert_eq!(wire["key_signer"], "5EHgWw2Af1pnoc7f1A8bfmM97W3DAYW8xr82RfhLL9oAabAe");

    let ours: DriveInviteInfo = serde_json::from_value(wire).expect("the desktop parses the server's row");
    assert_eq!(ours.key_signature.as_deref(), Some("c2ln"));
    assert_eq!(ours.key_signer.as_deref(), Some("5EHgWw2Af1pnoc7f1A8bfmM97W3DAYW8xr82RfhLL9oAabAe"));
    // Never forwarded to the renderer: it approves by id and Rust re-reads.
    let fe = serde_json::to_value(&ours).expect("fe");
    assert!(fe.get("keySignature").is_none() && fe.get("key_signature").is_none());
}
