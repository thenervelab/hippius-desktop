//! On-chain referral queries.

use crate::blockchain::client::get_substrate_client;
use crate::blockchain::runtime::custom_runtime;
use crate::blockchain::types::ReferralLink;

/// Substrate storage key layout for a `Blake2_128Concat`-hashed map
/// with a bytes-typed key is
///   `[twox_128(pallet)(16) | twox_128(storage)(16) | blake2_128(key)(16) | raw_key(N)]`.
/// The first 48 bytes are deterministic prefix; the remainder is the
/// raw key — i.e. the actual referral code string.
const REFERRAL_KEY_PREFIX_LEN: usize = 48;

/// Extract the raw referral code bytes from a Substrate storage map
/// entry key. Returns `None` when the key is shorter than the
/// 48-byte prefix (shouldn't happen with a real on-chain entry; the
/// guard exists so we can't accidentally panic-slice on malformed
/// data). Slicing off the fixed prefix (rather than taking the last 32
/// bytes) keeps codes shorter than 32 bytes intact — `HIPPIUS<N-digit-id>`
/// is typically 26–27 bytes, so a last-32 slice would bleed trailing
/// Blake2_128 hash bytes into the front and surface as `�` replacement
/// characters after a lossy UTF-8 decode.
fn extract_referral_code_bytes(key_bytes: &[u8]) -> Option<&[u8]> {
    if key_bytes.len() <= REFERRAL_KEY_PREFIX_LEN {
        return None;
    }
    Some(&key_bytes[REFERRAL_KEY_PREFIX_LEN..])
}

/// Fetch referral links (codes + rewards) for the given address.
#[tauri::command]
pub async fn get_referral_links(
    state: tauri::State<'_, crate::app_state::AppState>,
    address: String,
) -> Result<Vec<ReferralLink>, crate::error::AppError> {
    let client = get_substrate_client(&state).await?;
    let target_account: subxt::utils::AccountId32 = address
        .parse()
        .map_err(|_| crate::error::AppError::Validation(format!("Invalid SS58 address: {address}")))?;

    let storage = client
        .storage()
        .at_latest()
        .await
        .map_err(|e| crate::error::AppError::Substrate(format!("Storage error: {e}")))?;

    let query = custom_runtime::storage().credits().referral_codes_iter();
    let mut entries = storage
        .iter(query)
        .await
        .map_err(|e| crate::error::AppError::Substrate(format!("ReferralCodes query failed: {e}")))?;

    // Walk the iterator sequentially (subxt requires &mut self for next).
    // Collect matching codes first, then fan out the per-code reward
    // fetches concurrently with `try_join_all` so the K reward fetches run
    // in parallel against the same `at_latest()` snapshot instead of paying
    // K serial RPC round-trips on top of the O(N) iteration.
    //
    // For each match we recover the raw code bytes from the storage
    // key (see `extract_referral_code_bytes`) and accept the entry
    // only if those bytes decode as valid UTF-8 — referral codes are
    // ASCII strings of the form `HIPPIUS<digits>`, so anything else is
    // a malformed on-chain row we'd rather skip than render with `�`
    // replacement chars.
    let mut matched_codes: Vec<(Vec<u8>, String)> = Vec::new();
    // Propagate a mid-iteration RPC error rather than ending the loop silently:
    // matching only `Some(Ok(entry))` would stop on the first `Some(Err(_))`
    // and return the codes matched so far as `Ok`, so a dropped subscription
    // would produce a partial referral list that looks complete to the FE.
    while let Some(result) = entries.next().await {
        let entry = result.map_err(|e| crate::error::AppError::Substrate(format!("ReferralCodes iteration failed: {e}")))?;
        if entry.value != target_account {
            continue;
        }
        let Some(code_slice) = extract_referral_code_bytes(&entry.key_bytes) else {
            continue;
        };
        let Ok(code) = std::str::from_utf8(code_slice) else {
            continue;
        };
        matched_codes.push((code_slice.to_vec(), code.to_string()));
    }

    let storage_ref = &storage;
    let reward_futures = matched_codes.iter().map(|(code_bytes, _)| {
        let reward_query = custom_runtime::storage().credits().referral_code_rewards(code_bytes.as_slice());
        async move {
            storage_ref
                .fetch(&reward_query)
                .await
                .map(|opt| opt.unwrap_or(0u128))
                .map_err(|e| crate::error::AppError::Substrate(format!("Reward query failed: {e}")))
        }
    });
    let rewards: Vec<u128> = futures_util::future::try_join_all(reward_futures).await?;

    let links = matched_codes
        .into_iter()
        .zip(rewards)
        .map(|((_, code), reward_raw)| ReferralLink {
            // Convert planck → HIP via the precision-preserving string divmod
            // instead of integer `reward_raw / 10^18`, which truncates every
            // sub-1-HIP reward to "0".
            code,
            reward: crate::blockchain::convert::planck_to_hip(&reward_raw.to_string()),
        })
        .collect();

    Ok(links)
}

/// Generate (server-side) a referral code for the signed-in account.
///
/// The write counterpart to [`get_referral_links`]: it POSTs to the Hippius API
/// from Rust instead of a renderer `fetch`, so the referral action goes through
/// the IPC boundary like every other domain call (audit M-17). Unlike the read
/// side it never takes an address from the webview: the `account_id` is checked
/// against the session ([`SessionAccount`](crate::app_state::SessionAccount)),
/// and the request carries that account's token, so a write can only ever be
/// made for the account that is signed in.
///
/// # Errors
///
/// [`crate::error::AppError::Api`] if the server rejects the request;
/// [`crate::error::AppError::Other`] on a transport failure.
#[tauri::command]
pub async fn generate_referral_link(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
) -> Result<(), crate::error::AppError> {
    let token = crate::api::client::get_auth_token_for_account(state.pool()?, &account_id)
        .await
        .map_err(|e| crate::error::AppError::Auth(format!("Auth token error: {e}")))?;
    let base = crate::auth::service::base_url();
    let resp = state
        .api_client
        .post(format!("{base}/api/referrals/generate"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("Authorization", format!("Token {token}"))
        .json(&serde_json::json!({ "address": account_id.as_str() }))
        .send()
        .await
        .map_err(|e| crate::error::AppError::Other(format!("Referral request failed: {e}")))?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(crate::error::AppError::Api { status, body });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{REFERRAL_KEY_PREFIX_LEN, extract_referral_code_bytes};

    /// The referral write is made only for the signed-in account and with its
    /// token: the address is the session-checked `account_id`, never a string
    /// from the webview. Source pin, as the command needs `tauri::State`.
    #[test]
    fn the_referral_write_is_for_the_session_account_with_its_token() {
        let src = include_str!("queries.rs");
        let start = src.find("pub async fn generate_referral_link(").expect("command present");
        let body = &src[start..start + src[start..].find("\n}\n").expect("command ends")];
        let args = &body[..body.find(") ->").expect("signature")];
        assert!(args.contains("account_id: crate::app_state::SessionAccount"), "{args}");
        assert!(!args.contains("address"), "no address from the webview: {args}");
        assert!(body.contains(".header(\"Authorization\""), "the request carries the account's token");
        assert!(body.contains("account_id.as_str()"), "the address sent is the session account");
        // The page must send the argument under the name `SessionAccount`
        // reads, or every click fails at the IPC boundary with nothing in CI.
        let page = include_str!("../../../app/components/page-sections/referrals/index.tsx");
        assert!(
            page.contains(r#"invoke("generate_referral_link", { accountId: polkadotAddress })"#),
            "the referrals page must send accountId"
        );
    }

    /// Pins the on-chain storage-key layout assumption. If the
    /// `credits.referral_codes` map ever changes its hasher (e.g. from
    /// `Blake2_128Concat` to `Twox64Concat`) the prefix length changes
    /// and this test starts failing — that's the signal to update
    /// `REFERRAL_KEY_PREFIX_LEN` rather than ship `�`-corrupted codes
    /// to the UI again.
    #[test]
    fn extract_strips_pallet_storage_blake2_128_prefix() {
        let code = b"HIPPIUS6559825516876025567";
        let mut key_bytes = vec![0xAA; 16]; // twox_128(pallet_name)
        key_bytes.extend(std::iter::repeat_n(0xBB, 16)); // twox_128(storage_name)
        key_bytes.extend(std::iter::repeat_n(0xCC, 16)); // blake2_128(key)
        key_bytes.extend_from_slice(code);

        let recovered = extract_referral_code_bytes(&key_bytes).expect("non-empty key");
        assert_eq!(recovered, code);
        assert_eq!(REFERRAL_KEY_PREFIX_LEN, 48);
    }

    #[test]
    fn extract_returns_none_for_truncated_key() {
        // 47-byte key (one short of the deterministic prefix) — nothing
        // sensible to extract, so we expect None and the iteration
        // skips this entry instead of slicing into adjacent memory.
        let short = vec![0u8; REFERRAL_KEY_PREFIX_LEN - 1];
        assert!(extract_referral_code_bytes(&short).is_none());

        // Exactly 48 bytes — prefix with no raw key. Also None, since
        // an empty code isn't a valid referral row.
        let exact = vec![0u8; REFERRAL_KEY_PREFIX_LEN];
        assert!(extract_referral_code_bytes(&exact).is_none());
    }

    #[test]
    fn extract_handles_variable_length_codes() {
        // Reproduces the original bug: with a 26-byte code, the previous
        // implementation grabbed the LAST 32 bytes and ended up with
        // 6 hash bytes followed by the code. The new implementation
        // returns the full code regardless of length.
        for code in [
            b"HIPPIUS6559825516876025567".as_slice(),
            b"HIPPIUS16817098965507737959".as_slice(),
            b"HIPPIUS18099738829974267908".as_slice(),
        ] {
            let mut key = vec![0xFFu8; REFERRAL_KEY_PREFIX_LEN];
            key.extend_from_slice(code);
            assert_eq!(extract_referral_code_bytes(&key), Some(code));
        }
    }
}
