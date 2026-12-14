//! In-memory auth state — keypair and addresses.

use subxt_signer::sr25519::Keypair;
use zeroize::Zeroizing;

/// What operations the active session can perform.
///
/// - `Full`: mnemonic-derived; can sign blockchain extrinsics, has the
///   sr25519 keypair in memory.
/// - `OAuthOnly`: OAuth-derived; substrate_address known but no private
///   key — cannot sign extrinsics.
/// - `Restored`: session restored on app boot but the OS keychain did
///   not have a usable mnemonic; same capability surface as `OAuthOnly`
///   plus the recovery path of "log out and re-enter your seed phrase."
///   See the per-variant doc on `Restored` for details.
/// - `None`: no active session.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthCapabilities {
    /// No active session.
    #[default]
    None,
    /// Mnemonic-derived: can sign extrinsics, has full key material.
    Full,
    /// OAuth-only: substrate_address known, no private keys.
    OAuthOnly,
    /// Session restored from disk on app boot, but the OS keychain did
    /// not have a usable mnemonic for this account (first launch since
    /// keychain shipped, post-logout, Linux without Secret Service, or
    /// keychain corruption). The substrate_address is known but the
    /// sr25519 keypair is not available; signing operations return
    /// `NotReady(SigningKeyUnavailable)` until the user logs out and
    /// re-enters their seed phrase. See [`crate::auth::keychain`] and
    /// `docs/follow-ups/signing-after-restart.md`.
    Restored,
}

/// Cryptographic identity for the active user session.
///
/// Populated by login flows and cleared on logout. The exact set of
/// fields populated depends on `capabilities` — see [`AuthCapabilities`].
/// `substrate_address` is the single source of truth for "who is logged
/// in"; [`crate::app_state::AppState::current_account_id`] reads from it.
#[derive(Default)]
pub struct AuthInfo {
    /// What operations this session can perform. See [`AuthCapabilities`].
    pub capabilities: AuthCapabilities,
    /// sr25519 keypair for signing Substrate extrinsics. `Some` only when
    /// `capabilities == Full`.
    ///
    /// `subxt_signer::sr25519::Keypair` wraps a `schnorrkel::MiniSecretKey`
    /// with `ExpansionMode::Ed25519`. Schnorrkel zeroizes its secret bytes
    /// on drop, so clearing this field or dropping the containing `AuthInfo`
    /// scrubs the key from memory without additional wrapping.
    pub sr25519_pair: Option<Keypair>,
    /// Active SS58 address. The single source of truth for the active
    /// account; `None` only when no user is logged in.
    pub substrate_address: Option<String>,
    /// Ethereum address for billing API auth. `Some` only when
    /// `capabilities == Full`.
    pub eth_address: Option<String>,
    /// Master BIP-39 mnemonic for the active session, cached in memory after
    /// `login_with_mnemonic` (mnemonic users) or `ensure_sync_mnemonic`
    /// (OAuth users on first sync). Wrapped in `Zeroizing` so the bytes
    /// are wiped from memory when the field is dropped or set to `None`.
    ///
    /// `None` for OAuth-only sessions before they generate a mnemonic, and
    /// for sessions restored from disk on app restart — the latter must
    /// re-enter their seed phrase before any signing operation will work.
    /// See `docs/follow-ups/signing-after-restart.md`.
    pub mnemonic: Option<Zeroizing<String>>,
    /// A drive password saved before the account had a master to encrypt it
    /// with (first drive setup on an OAuth account). The drive password is
    /// never written to disk unencrypted, so until the master exists it lives
    /// only here; `sync::mnemonic::flush_pending_drive_password` writes it,
    /// encrypted, once the master is in hand. Cleared on sign-out and when
    /// another account becomes active, so a quit or sign-out before the master
    /// exists leaves nothing behind and the next setup asks again.
    pub pending_drive_password: Option<PendingDrivePassword>,
}

/// See [`AuthInfo::pending_drive_password`]. No `Debug`: it holds a secret.
#[derive(Clone)]
pub struct PendingDrivePassword {
    pub account_id: String,
    pub server_url: String,
    pub password: Zeroizing<String>,
}

impl AuthInfo {
    /// Cache a session mnemonic if it belongs to the currently active
    /// account. No-op if `substrate_address` doesn't match (multi-account
    /// safety: prevents a stale cache from one account leaking into another).
    ///
    /// The `mnemonic` parameter is immediately wrapped in [`Zeroizing`] so
    /// that the memory is overwritten with zeros on drop regardless of which
    /// branch executes — including the mismatch path where the value would
    /// otherwise be silently dropped as a plain `String`.
    pub fn cache_session_mnemonic(&mut self, account_id: &str, mnemonic: String) {
        let mnemonic = Zeroizing::new(mnemonic);
        if self.substrate_address.as_deref() == Some(account_id) {
            self.mnemonic = Some(mnemonic);
        }
        // On mismatch, `mnemonic` drops here and Zeroizing wipes the buffer.
    }

    /// Make `account_id` the active account. A drive password held for
    /// another account is dropped: it must never be written under, or read
    /// by, a different session.
    pub fn set_active_address(&mut self, account_id: &str) {
        if self.pending_drive_password.as_ref().is_some_and(|p| p.account_id != account_id) {
            self.pending_drive_password = None;
        }
        self.substrate_address = Some(account_id.to_string());
    }

    /// Hold `password` in memory for the active account until its master
    /// exists. Returns `false` (and holds nothing) when `account_id` is not
    /// the active account.
    pub fn hold_pending_drive_password(&mut self, account_id: &str, server_url: &str, password: Zeroizing<String>) -> bool {
        if self.substrate_address.as_deref() != Some(account_id) {
            return false;
        }
        self.pending_drive_password = Some(PendingDrivePassword {
            account_id: account_id.to_string(),
            server_url: server_url.to_string(),
            password,
        });
        true
    }

    /// The drive password held for `account_id`, if it is the active account.
    pub fn pending_drive_password_for(&self, account_id: &str) -> Option<PendingDrivePassword> {
        if self.substrate_address.as_deref() != Some(account_id) {
            return None;
        }
        self.pending_drive_password.clone().filter(|p| p.account_id == account_id)
    }

    /// Forget the held drive password for `account_id`. With `only_if`, only
    /// when the held one is still that password, so a newer save made while
    /// the caller was writing the older one survives.
    pub fn forget_pending_drive_password(&mut self, account_id: &str, only_if: Option<&str>) {
        let matches = self
            .pending_drive_password
            .as_ref()
            .is_some_and(|p| p.account_id == account_id && only_if.is_none_or(|pw| *p.password == pw));
        if matches {
            self.pending_drive_password = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pw(s: &str) -> Zeroizing<String> {
        Zeroizing::new(s.to_string())
    }

    #[test]
    fn a_pending_drive_password_is_held_only_for_the_active_account() {
        let mut auth = AuthInfo::default();
        assert!(!auth.hold_pending_drive_password("5A", "", pw("pw")), "nobody signed in");
        auth.set_active_address("5A");
        assert!(!auth.hold_pending_drive_password("5B", "", pw("pw")));
        assert!(auth.hold_pending_drive_password("5A", "https://x", pw("pw")));
        let held = auth.pending_drive_password_for("5A").unwrap();
        assert_eq!((held.server_url.as_str(), held.password.as_str()), ("https://x", "pw"));
        assert!(auth.pending_drive_password_for("5B").is_none());
    }

    #[test]
    fn switching_account_drops_the_other_accounts_pending_drive_password() {
        let mut auth = AuthInfo::default();
        auth.set_active_address("5A");
        auth.hold_pending_drive_password("5A", "", pw("pw"));
        auth.set_active_address("5A");
        assert!(auth.pending_drive_password.is_some(), "re-asserting the same account keeps it");
        auth.set_active_address("5B");
        assert!(auth.pending_drive_password.is_none());
        auth.set_active_address("5A");
        assert!(auth.pending_drive_password_for("5A").is_none(), "not resurrected on switching back");
    }

    #[test]
    fn forgetting_a_pending_drive_password_spares_a_newer_one() {
        let mut auth = AuthInfo::default();
        auth.set_active_address("5A");
        auth.hold_pending_drive_password("5A", "", pw("newer"));
        auth.forget_pending_drive_password("5A", Some("older"));
        assert!(auth.pending_drive_password.is_some());
        auth.forget_pending_drive_password("5A", Some("newer"));
        assert!(auth.pending_drive_password.is_none());
        auth.hold_pending_drive_password("5A", "", pw("x"));
        auth.forget_pending_drive_password("5A", None);
        assert!(auth.pending_drive_password.is_none());
    }

    #[test]
    fn default_authinfo_has_no_mnemonic() {
        let auth = AuthInfo::default();
        assert!(auth.mnemonic.is_none());
        assert!(auth.substrate_address.is_none());
    }

    #[test]
    fn authinfo_can_cache_and_clear_mnemonic() {
        let mut auth = AuthInfo::default();
        let m = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        auth.mnemonic = Some(Zeroizing::new(m.to_string()));
        assert_eq!(auth.mnemonic.as_ref().map(|z| z.as_str()), Some(m));
        auth.mnemonic = None;
        assert!(auth.mnemonic.is_none());
    }

    #[test]
    fn cache_session_mnemonic_writes_when_address_matches() {
        let mut auth = AuthInfo {
            substrate_address: Some("addr-A".to_string()),
            ..Default::default()
        };
        auth.cache_session_mnemonic("addr-A", "phrase".into());
        assert_eq!(auth.mnemonic.as_ref().map(|z| z.as_str()), Some("phrase"));
    }

    #[test]
    fn cache_session_mnemonic_skips_when_address_mismatches() {
        let mut auth = AuthInfo {
            substrate_address: Some("addr-A".to_string()),
            ..Default::default()
        };
        auth.cache_session_mnemonic("addr-B", "phrase".into());
        assert!(auth.mnemonic.is_none(), "must not cache cross-account mnemonic");
    }

    #[test]
    fn cache_session_mnemonic_skips_when_no_active_account() {
        let mut auth = AuthInfo::default();
        auth.cache_session_mnemonic("addr-A", "phrase".into());
        assert!(auth.mnemonic.is_none(), "must not cache when no active account is set");
    }

    #[test]
    fn default_capabilities_is_none() {
        assert_eq!(AuthInfo::default().capabilities, AuthCapabilities::None);
    }
}
