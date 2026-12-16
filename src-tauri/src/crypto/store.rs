//! Authenticated encryption for sensitive SQLite columns.
//!
//! Uses HKDF-SHA256 for key derivation from the master BIP-39 mnemonic and
//! ChaCha20-Poly1305 (AEAD) for encryption. Each encrypted value is stored as
//! `base64(nonce[12] || ciphertext || tag[16])`.

use chacha20poly1305::{ChaCha20Poly1305, KeyInit, aead::Aead};
use hkdf::Hkdf;
use sha2::Sha256;
use sqlx::sqlite::SqlitePool;
use tracing::{info, warn};
use zeroize::Zeroizing;

/// HKDF info string for key separation (drive-password encryption).
pub const INFO_DRIVE_PASSWORD: &str = "hippius-drive-password-encryption";

/// HKDF info string for the shared-drive grant passphrase
/// (`crate::shared_drives::grant`).
///
/// CROSS-CLIENT CONTRACT (phase 3 console must mirror): the grant blob's
/// Argon2id passphrase is `hex(derive_key(member_master, member_ss58, THIS))`
/// — HKDF-SHA256 over the member master's 64-byte BIP-39 seed, salt = the
/// member's ss58 bytes, info = this string. Changing it strands every issued
/// grant blob; the value is pinned by the `grant_passphrase_is_pinned` KAT.
pub const INFO_DRIVE_GRANT: &str = "hippius-drive-grant-v1";

/// HKDF info string for the key a held recording was sealed with on this
/// device (`crate::capture::held_recordings`). Nothing is sealed any more;
/// recordings an earlier build held are still opened with it when they are
/// released, so changing it strands them.
pub const INFO_HELD_RECORDING: &str = "hippius-held-recording-v1";

/// HKDF info string for the key that seals an account's share keys at rest
/// (`crate::shares::keystore`). Derived from the account's master sync
/// mnemonic, which sign-out removes from this computer, so a signed-out
/// account's share keys stay unreadable until it signs in again. Changing it
/// strands every sealed row.
pub const INFO_SHARE_KEYSTORE: &str = "hippius-share-keystore-v1";

/// Bytes [`seal_bytes_with_aad`] adds to a plaintext: the 12-byte nonce in
/// front and the 16-byte Poly1305 tag behind.
pub const SEALED_BYTES_OVERHEAD: usize = 12 + 16;

/// Minimum length of `base64(nonce[12] || tag[16])` — no ciphertext.
const MIN_DECODED_LEN: usize = 12 + 16;

/// Derives a 256-bit encryption key from a BIP-39 mnemonic.
///
/// Uses HKDF-SHA256 with the account ID as salt and a purpose string as
/// info, producing independent keys for different data classes.
/// The returned key is wrapped in [`Zeroizing`] for automatic wipe on drop.
///
/// # Errors
///
/// Returns [`crate::error::AppError::Crypto`] if `mnemonic` is not a valid
/// BIP-39 mnemonic. This can happen when the stored mnemonic is corrupted.
pub fn derive_key(mnemonic: &str, account_id: &str, info: &str) -> Result<Zeroizing<[u8; 32]>, crate::error::AppError> {
    let parsed =
        bip39::Mnemonic::parse_normalized(mnemonic).map_err(|e| crate::error::AppError::Crypto(format!("invalid mnemonic in derive_key: {e}")))?;
    // Wrap the 64-byte seed so it is wiped from the stack on drop.
    let seed = Zeroizing::new(parsed.to_seed(""));

    let hk = Hkdf::<Sha256>::new(Some(account_id.as_bytes()), seed.as_ref());
    let mut okm = Zeroizing::new([0u8; 32]);
    hk.expand(info.as_bytes(), okm.as_mut())
        .expect("32 bytes is a valid HKDF-SHA256 output length");
    Ok(okm)
}

/// Derives the drive-password encryption key for the given mnemonic and account.
///
/// # Errors
///
/// Returns [`crate::error::AppError::Crypto`] if `mnemonic` is not a valid BIP-39 mnemonic.
pub fn drive_password_key(mnemonic: &str, account_id: &str) -> Result<Zeroizing<[u8; 32]>, crate::error::AppError> {
    derive_key(mnemonic, account_id, INFO_DRIVE_PASSWORD)
}

/// Encrypts a plaintext string with ChaCha20-Poly1305.
///
/// Returns `base64(nonce[12] || ciphertext || tag[16])`.
/// A fresh random 12-byte nonce is generated for each call.
pub fn encrypt(key: &[u8; 32], plaintext: &str) -> Result<String, crate::error::AppError> {
    use base64::Engine;
    use chacha20poly1305::AeadCore;
    use chacha20poly1305::aead::OsRng;

    let cipher = ChaCha20Poly1305::new(key.into());
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|e| crate::error::AppError::Crypto(format!("encryption failed: {e}")))?;

    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce);
    combined.extend_from_slice(&ciphertext);

    Ok(base64::engine::general_purpose::STANDARD.encode(&combined))
}

/// Decrypts a value previously encrypted by [`encrypt`].
///
/// Expects `base64(nonce[12] || ciphertext || tag[16])`.
/// Returns the plaintext wrapped in [`Zeroizing`] for automatic memory wipe.
pub fn decrypt(key: &[u8; 32], encoded: &str) -> Result<Zeroizing<String>, crate::error::AppError> {
    use base64::Engine;

    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|e| crate::error::AppError::Crypto(format!("invalid base64: {e}")))?;

    if decoded.len() < MIN_DECODED_LEN {
        return Err(crate::error::AppError::Crypto(format!(
            "ciphertext too short: {} bytes (minimum {})",
            decoded.len(),
            MIN_DECODED_LEN
        )));
    }

    let (nonce_bytes, ciphertext) = decoded.split_at(12);
    let nonce = chacha20poly1305::Nonce::from_slice(nonce_bytes);
    let cipher = ChaCha20Poly1305::new(key.into());

    let plaintext_bytes = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| crate::error::AppError::Crypto("decryption failed — wrong key or corrupted data".into()))?;

    let plaintext =
        String::from_utf8(plaintext_bytes).map_err(|e| crate::error::AppError::Crypto(format!("decrypted data is not valid UTF-8: {e}")))?;

    Ok(Zeroizing::new(plaintext))
}

/// Like [`encrypt`] but binds `aad` (associated data) into the AEAD tag.
///
/// Used for `drive_password` rows at `encryption_version = 2`, where `aad` is
/// the account id (audit R-33): an extra integrity binding on top of the
/// account-derived key, so a ciphertext can't be lifted into another account's
/// row even if a future key-derivation change weakened that binding. AAD is
/// authenticated, NOT encrypted. The on-disk layout is identical to [`encrypt`]
/// (`base64(nonce || ct || tag)`) — only the version column distinguishes them,
/// so decryption MUST pass the same `aad`.
///
/// # Errors
/// Returns [`AppError::Crypto`] on AEAD failure (effectively never for valid input).
pub fn encrypt_with_aad(key: &[u8; 32], plaintext: &str, aad: &[u8]) -> Result<String, crate::error::AppError> {
    use base64::Engine;
    use chacha20poly1305::AeadCore;
    use chacha20poly1305::aead::OsRng;

    let cipher = ChaCha20Poly1305::new(key.into());
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ciphertext = cipher
        .encrypt(
            &nonce,
            chacha20poly1305::aead::Payload {
                msg: plaintext.as_bytes(),
                aad,
            },
        )
        .map_err(|e| crate::error::AppError::Crypto(format!("encryption failed: {e}")))?;

    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce);
    combined.extend_from_slice(&ciphertext);
    Ok(base64::engine::general_purpose::STANDARD.encode(&combined))
}

/// Decrypt a value produced by [`encrypt_with_aad`], verifying the bound `aad`.
///
/// # Errors
/// Returns [`AppError::Crypto`] on bad base64, a too-short blob, an AEAD tag
/// mismatch (wrong key, corruption, or a mismatched `aad`), or non-UTF-8 output.
pub fn decrypt_with_aad(key: &[u8; 32], encoded: &str, aad: &[u8]) -> Result<Zeroizing<String>, crate::error::AppError> {
    use base64::Engine;

    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|e| crate::error::AppError::Crypto(format!("invalid base64: {e}")))?;
    if decoded.len() < MIN_DECODED_LEN {
        return Err(crate::error::AppError::Crypto(format!(
            "ciphertext too short: {} bytes (minimum {})",
            decoded.len(),
            MIN_DECODED_LEN
        )));
    }
    let (nonce_bytes, ciphertext) = decoded.split_at(12);
    let nonce = chacha20poly1305::Nonce::from_slice(nonce_bytes);
    let cipher = ChaCha20Poly1305::new(key.into());
    let plaintext_bytes = cipher
        .decrypt(nonce, chacha20poly1305::aead::Payload { msg: ciphertext, aad })
        .map_err(|_| crate::error::AppError::Crypto("decryption failed — wrong key or corrupted data".into()))?;
    let plaintext =
        String::from_utf8(plaintext_bytes).map_err(|e| crate::error::AppError::Crypto(format!("decrypted data is not valid UTF-8: {e}")))?;
    Ok(Zeroizing::new(plaintext))
}

/// Byte-oriented [`encrypt_with_aad`]: seals `plaintext` under `key` with a
/// fresh random nonce and `aad` bound into the tag, returning the raw
/// `nonce[12] || ciphertext || tag[16]` (no base64), for BLOB columns.
///
/// # Errors
/// Returns [`AppError::Crypto`] on AEAD failure (effectively never).
pub fn seal_bytes_with_aad(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, crate::error::AppError> {
    use chacha20poly1305::AeadCore;
    use chacha20poly1305::aead::OsRng;

    let cipher = ChaCha20Poly1305::new(key.into());
    let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ciphertext = cipher
        .encrypt(&nonce, chacha20poly1305::aead::Payload { msg: plaintext, aad })
        .map_err(|e| crate::error::AppError::Crypto(format!("encryption failed: {e}")))?;
    let mut sealed = Vec::with_capacity(12 + ciphertext.len());
    sealed.extend_from_slice(&nonce);
    sealed.extend_from_slice(&ciphertext);
    Ok(sealed)
}

/// Opens bytes produced by [`seal_bytes_with_aad`], verifying `aad`.
///
/// # Errors
/// Returns [`AppError::Crypto`] on a too-short blob or an AEAD tag mismatch
/// (wrong key, corruption, or a different `aad`).
pub fn open_bytes_with_aad(key: &[u8; 32], sealed: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>, crate::error::AppError> {
    if sealed.len() < SEALED_BYTES_OVERHEAD {
        return Err(crate::error::AppError::Crypto(format!(
            "sealed value too short: {} bytes (minimum {SEALED_BYTES_OVERHEAD})",
            sealed.len()
        )));
    }
    let (nonce_bytes, ciphertext) = sealed.split_at(12);
    let nonce = chacha20poly1305::Nonce::from_slice(nonce_bytes);
    let cipher = ChaCha20Poly1305::new(key.into());
    cipher
        .decrypt(nonce, chacha20poly1305::aead::Payload { msg: ciphertext, aad })
        .map(Zeroizing::new)
        .map_err(|_| crate::error::AppError::Crypto("decryption failed — wrong key or corrupted data".into()))
}

/// Encrypts this account's plaintext drive passwords.
///
/// Moves this account's plaintext (`0`) and pre-AAD (`1`) drive passwords
/// to version `2` in one transaction. Safe to call repeatedly: rows already
/// at version 2 are skipped, and the key derivation is performed only when
/// there is at least one row to migrate.
///
/// Every row it touches ends at `encryption_version = 2`, the current
/// format: [`encrypt_with_aad`] with the account id as associated data, so a
/// ciphertext copied into another account's row (`owner` is UNIQUE, so the
/// account names the row) no longer decrypts. Plaintext `0` rows and `1` rows
/// (encrypted before AAD existed, never upgraded until now) both go there;
/// a `1` row that does not decrypt under this account's key is left as it is
/// and logged, never overwritten.
///
/// NOTE: this migrates ONLY `hcfs_config.drive_password`. (The dead
/// `sub_accounts` table — which once prompted a caveat here — was removed in
/// the R-35 cleanup.)
///
/// # Account scoping
///
/// The scan and update are scoped to `owner = account_key(account_id)` — the
/// same per-account key `sync::config` reads/writes under. Although Hippius
/// Desktop is single-user, multiple accounts' rows can coexist in one database
/// (logout never deletes `hcfs_config` rows), and the migration key below is
/// derived from the *restoring* account's mnemonic. Without this scope,
/// restoring account A would re-encrypt account B's lingering plaintext row
/// under A's key and permanently lock B out of its own sync config — silent,
/// irreversible cross-account data loss (audit finding R-04).
pub async fn migrate_if_needed(pool: &SqlitePool, mnemonic: &str, account_id: &str) -> Result<(), crate::error::AppError> {
    let mut tx = pool.begin().await?;

    // The per-account owner key (mirrors `sync::config::{get,save}_hcfs_config`).
    let owner = crate::auth::account_key::account_key(account_id);

    // Fetch the unmigrated rows BEFORE deriving the key. derive_key runs BIP-39
    // PBKDF2-HMAC-SHA512 (2048 iterations), so deriving it unconditionally — as
    // the previous version did — paid that cost on EVERY login and boot even
    // though the steady state (everything already at encryption_version = 2) has
    // nothing to migrate. The key is derived only when a row needs it.
    let drive_rows: Vec<(i64, String, i32)> = sqlx::query_as(
        "SELECT id, drive_password, encryption_version FROM hcfs_config \
         WHERE owner = ? AND encryption_version IN (0, 1) AND drive_password != ''",
    )
    .bind(&owner)
    .fetch_all(&mut *tx)
    .await?;

    let drive_count = drive_rows.len();
    if !drive_rows.is_empty() {
        let drive_key = derive_key(mnemonic, account_id, INFO_DRIVE_PASSWORD)?;
        for (id, stored, version) in &drive_rows {
            if stored.trim().is_empty() {
                continue;
            }
            let plaintext = if *version == 1 {
                match decrypt(&drive_key, stored) {
                    Ok(p) => p,
                    Err(e) => {
                        warn!(row = id, error = %e, "Left a v1 drive password as it is: it does not decrypt under this account");
                        continue;
                    }
                }
            } else {
                Zeroizing::new(stored.clone())
            };
            let ciphertext = encrypt_with_aad(&drive_key, &plaintext, account_id.as_bytes())?;
            // `owner` re-asserted on the UPDATE as defense-in-depth, so a future
            // change to the SELECT above can't silently widen the write across
            // accounts. The version read above is re-asserted too, so a row a
            // concurrent save already rewrote is never wrapped a second time.
            sqlx::query(
                "UPDATE hcfs_config SET drive_password = ?, encryption_version = 2 \
                 WHERE id = ? AND owner = ? AND encryption_version = ?",
            )
            .bind(&ciphertext)
            .bind(id)
            .bind(&owner)
            .bind(version)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;

    if drive_count > 0 {
        info!("Encryption migration complete: {drive_count} drive password(s)");
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    const TEST_ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

    #[test]
    fn derive_key_is_deterministic() {
        let k1 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "test-purpose").unwrap();
        let k2 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "test-purpose").unwrap();
        assert_eq!(k1.as_ref(), k2.as_ref());
    }

    #[test]
    fn derive_key_different_info_produces_different_key() {
        let k1 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "purpose-a").unwrap();
        let k2 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "purpose-b").unwrap();
        assert_ne!(k1.as_ref(), k2.as_ref());
    }

    #[test]
    fn derive_key_different_account_produces_different_key() {
        let k1 = derive_key(TEST_MNEMONIC, "account-1", "same-purpose").unwrap();
        let k2 = derive_key(TEST_MNEMONIC, "account-2", "same-purpose").unwrap();
        assert_ne!(k1.as_ref(), k2.as_ref());
    }

    #[test]
    fn derive_key_invalid_mnemonic_returns_error() {
        let result = derive_key("this is not a valid bip39 mnemonic phrase at all", TEST_ACCOUNT, "test");
        assert!(result.is_err(), "invalid mnemonic must return Err, not panic");
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("invalid mnemonic"),
            "error message should mention 'invalid mnemonic', got: {err_msg}"
        );
    }

    #[test]
    fn encrypt_decrypt_round_trip() {
        let key = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "test").unwrap();
        let plaintext = "my secret seed phrase";
        let ciphertext = encrypt(&key, plaintext).unwrap();
        let decrypted = decrypt(&key, &ciphertext).unwrap();
        assert_eq!(&*decrypted, plaintext);
    }

    #[test]
    fn aad_round_trip_and_binding() {
        // R-33: encrypt_with_aad round-trips with the same AAD...
        let key = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "drive").unwrap();
        let aad = TEST_ACCOUNT.as_bytes();
        let ct = encrypt_with_aad(&key, "drive-pw", aad).unwrap();
        assert_eq!(&*decrypt_with_aad(&key, &ct, aad).unwrap(), "drive-pw");

        // ...but a different AAD (e.g. another account id) fails the tag check,
        // so a v2 row can't be lifted into another account's context.
        assert!(decrypt_with_aad(&key, &ct, b"different-account").is_err());

        // And a v2 (AAD) ciphertext is NOT decryptable by the plain no-AAD path
        // (the empty AAD won't match) — the encryption_version column is what
        // routes them, so they never cross.
        assert!(decrypt(&key, &ct).is_err());
    }

    #[test]
    fn decrypt_with_wrong_key_fails() {
        let key1 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "purpose-1").unwrap();
        let key2 = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "purpose-2").unwrap();
        let ciphertext = encrypt(&key1, "secret").unwrap();
        assert!(decrypt(&key2, &ciphertext).is_err());
    }

    #[test]
    fn decrypt_corrupted_ciphertext_fails() {
        let key = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "test").unwrap();
        assert!(decrypt(&key, "not-valid-base64!!!").is_err());
        assert!(decrypt(&key, "dG9vc2hvcnQ=").is_err()); // valid base64 but too short
    }

    #[test]
    fn encrypt_produces_different_ciphertext_each_time() {
        let key = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "test").unwrap();
        let c1 = encrypt(&key, "same input").unwrap();
        let c2 = encrypt(&key, "same input").unwrap();
        assert_ne!(c1, c2, "random nonce should make ciphertext unique");
        assert_eq!(&*decrypt(&key, &c1).unwrap(), "same input");
        assert_eq!(&*decrypt(&key, &c2).unwrap(), "same input");
    }

    /// Byte sealing round-trips, never shows the plaintext, and refuses a
    /// different key, a different `aad` and a flipped byte.
    #[test]
    fn sealed_bytes_open_only_with_the_same_key_and_aad() {
        let key = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, INFO_SHARE_KEYSTORE).unwrap();
        let other = derive_key(TEST_MNEMONIC, TEST_ACCOUNT, "another-purpose").unwrap();
        let secret = [7u8; 32];
        let sealed = seal_bytes_with_aad(&key, &secret, b"row-a").unwrap();
        assert_eq!(sealed.len(), 32 + SEALED_BYTES_OVERHEAD);
        assert!(!sealed.windows(32).any(|w| w == secret), "the plaintext is not in the sealed bytes");
        assert_eq!(open_bytes_with_aad(&key, &sealed, b"row-a").unwrap().as_slice(), secret);
        assert!(open_bytes_with_aad(&key, &sealed, b"row-b").is_err());
        assert!(open_bytes_with_aad(&other, &sealed, b"row-a").is_err());
        let mut flipped = sealed.clone();
        flipped[20] ^= 1;
        assert!(open_bytes_with_aad(&key, &flipped, b"row-a").is_err());
        assert!(open_bytes_with_aad(&key, &sealed[..10], b"row-a").is_err());
    }
}
