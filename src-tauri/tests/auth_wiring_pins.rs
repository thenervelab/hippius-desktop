//! Static wiring pins for the auth-flow fixes from
//! `AUDIT_LOGIN_2026-08-06.md` (H-1, H-3, H-4).
//!
//! The guarded behaviors themselves are unit-tested next to their code
//! (`auth/service.rs::derive_verified_keys_*`,
//! `auth/session_restore.rs::recovery_probe_*`). What a unit test cannot
//! pin is the WIRING: the re-authentication sites must actually route
//! through `derive_verified_keys` (else the OAuth phantom-account bug
//! returns), and `complete_oauth_flow` must run its recovery probe
//! through the bounded best-effort helper (else a slow hcfs-server fails
//! login after it already succeeded). These source pins follow the
//! pattern of `hippius_relative_path_backfill.rs` (assert the funnel
//! references its guard) and intentionally break if the functions move
//! without updating this file.

use std::fs;

fn source(path: &str) -> String {
    fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("cannot read {path}: {e}"))
        .replace("\r\n", "\n")
}

/// Slice `src` from the first occurrence of `start` to the next
/// occurrence of `end`, panicking if either marker is absent so a rename
/// or restructure fails loudly instead of silently slicing to EOF.
fn slice_between<'a>(src: &'a str, start: &str, end: &str) -> &'a str {
    let begin = src
        .find(start)
        .unwrap_or_else(|| panic!("start marker {start:?} not found — update auth_wiring_pins.rs if the function moved"));
    let tail = &src[begin..];
    let stop = tail
        .find(end)
        .unwrap_or_else(|| panic!("end marker {end:?} not found after {start:?} — update auth_wiring_pins.rs if the function moved"));
    &tail[..stop]
}

/// Strip Rust `//` line comments and `/* ... */` block comments while leaving
/// string and char literals intact (plain, byte, and raw `r#"…"#` strings, and
/// char literals such as `'"'`), so a commented-out guard call can never
/// satisfy a wiring pin and a quote inside a literal cannot hide code from it.
fn strip_rust_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let is_ident = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    while i < bytes.len() {
        // Raw string: `r"…"`, `r#"…"#`, `br##"…"##`. Its body has no escapes
        // and ends only at a quote followed by the same number of hashes.
        let token_start = i == 0 || !is_ident(bytes[i - 1]) || (bytes[i - 1] == b'b' && (i < 2 || !is_ident(bytes[i - 2])));
        if bytes[i] == b'r' && token_start {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] == b'#' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'"' {
                let closing = format!("\"{}", "#".repeat(j - i - 1));
                let end = src[j + 1..].find(&closing).map_or(src.len(), |at| j + 1 + at + closing.len());
                out.push_str(&src[i..end]);
                i = end;
                continue;
            }
        }

        if bytes[i] == b'"' {
            // Plain or byte string: copy through the closing quote, stepping
            // over escapes so `\"` does not end it.
            let mut j = i + 1;
            while j < bytes.len() && bytes[j] != b'"' {
                j += if bytes[j] == b'\\' { 2 } else { 1 };
            }
            let end = (j + 1).min(bytes.len());
            out.push_str(&src[i..end]);
            i = end;
        } else if bytes[i] == b'\'' {
            // Char literal (`'x'`, `'"'`, `'\''`, `'\u{1F600}'`) or lifetime
            // (`'a`): a literal closes with a quote right after one char or
            // after an escape sequence; a lifetime copies just the quote.
            let rest = &src[i + 1..];
            let literal_len = if let Some(escaped) = rest.strip_prefix('\\') {
                // Skip the escaped char itself so `'\''` closes on its last quote.
                let first = escaped.chars().next().map_or(0, char::len_utf8);
                escaped[first..].find('\'').map(|at| 1 + first + at + 1)
            } else {
                rest.chars()
                    .next()
                    .filter(|c| rest[c.len_utf8()..].starts_with('\''))
                    .map(|c| c.len_utf8() + 1)
            };
            let end = i + 1 + literal_len.unwrap_or(0);
            out.push_str(&src[i..end]);
            i = end;
        } else if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            let mut depth = 1usize;
            while i < bytes.len() && depth > 0 {
                if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                    depth -= 1;
                    i += 2;
                } else {
                    i += 1;
                }
            }
        } else {
            let ch = src[i..].chars().next().expect("valid utf-8 char");
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

#[test]
fn strip_rust_comments_keeps_literals_and_drops_comments() {
    let cases = [
        ("a(); // gone\nb();", "a(); \nb();"),
        ("a(); /* gone /* nested */ */ b();", "a();  b();"),
        // `//` inside a string is not a comment; `\"` does not end it.
        (r#"let u = "http://x\"// y"; c();"#, r#"let u = "http://x\"// y"; c();"#),
        // Raw strings: an inner `"` must not start a string that would keep
        // the comment after the literal.
        ("let s = r#\"say \"hi\" // x\"#; // gone\nc();", "let s = r#\"say \"hi\" // x\"#; \nc();"),
        ("let s = br##\"a\"#b\"##; // gone", "let s = br##\"a\"#b\"##; "),
        // Char literals: `'"'` must not start a string either.
        ("let q = '\"'; // gone\nc();", "let q = '\"'; \nc();"),
        (r"let q = '\''; let r = '\\'; // gone", r"let q = '\''; let r = '\\'; "),
        // A lifetime is not a char literal.
        ("fn f<'a>(x: &'a str) {} // gone", "fn f<'a>(x: &'a str) {} "),
        // An identifier ending in `r` is not a raw-string prefix.
        ("for\"x\"; // gone", "for\"x\"; "),
    ];
    for (input, expected) in cases {
        assert_eq!(strip_rust_comments(input), expected, "input: {input:?}");
    }
}

/// The access-key form shows the "verify this wallet" refusal by matching
/// the start of the Rust message (`app/lib/auth/walletLoginError.ts`); a
/// reworded message would silently fall back to the generic error.
#[test]
fn wallet_verification_message_matches_the_login_form() {
    let rust = source("src/auth/service.rs");
    let ts = source("../app/lib/auth/walletLoginError.ts");
    let prefix = "This wallet must be verified once";
    assert!(
        rust.contains(&format!("\"{prefix}:")),
        "verify_failure_message must start with {prefix:?}"
    );
    assert!(ts.contains(&format!("\"{prefix}\"")), "walletLoginError.ts must match on {prefix:?}");
}

/// The access-key form recognises a refused challenge by its error `kind` and
/// shows the Rust copy instead of blaming the user's mnemonic; a drift between
/// the Rust kind and the TS constant would silently revert to
/// `"Invalid access key..."`.
#[test]
fn challenge_refused_kind_matches_the_login_form() {
    let rust = source("src/error.rs");
    let ts = source("../app/lib/auth/walletLoginError.ts");
    let kind = "ChallengeRefused";
    assert!(
        rust.contains(&format!("Self::ChallengeRefused => \"{kind}\",")),
        "error.rs must serialize AppError::ChallengeRefused as kind {kind:?}"
    );
    assert!(
        ts.contains(&format!("export const CHALLENGE_REFUSED_KIND = \"{kind}\";")),
        "walletLoginError.ts CHALLENGE_REFUSED_KIND must equal {kind:?}"
    );
}

/// Check the single validated dual-signing chokepoint (`sign_validated_challenge`)
/// and shared HTTP exchange (`execute_challenge_response`) in `service.rs`,
/// ignoring comments so a commented-out guard never passes.
fn service_signing_violations(service_src: &str) -> Vec<&'static str> {
    let clean = strip_rust_comments(service_src);
    let mut broken = Vec::new();

    // 1. `sign_validated_challenge` must run `validate_challenge_message(message, challenge)?;`
    //    (not ignored via `let _ =`) BEFORE both EVM and sr25519 signing, so
    //    nothing is signed unless it ends with the challenge issued for it.
    let signer = slice_between(&clean, "pub(crate) fn sign_validated_challenge(", "\n}\n");
    let has_checked_validate = signer
        .lines()
        .position(|line| line.trim() == "validate_challenge_message(message, challenge)?;");
    let evm_line = signer.lines().position(|line| line.contains(".sign_message(message.as_bytes())"));
    let sr_line = signer.lines().position(|line| line.contains("sr25519_pair.sign(message.as_bytes())"));
    match (has_checked_validate, evm_line, sr_line) {
        (Some(v), Some(e), Some(s)) if v < e && v < s => {}
        (None, _, _) => broken.push("sign_validated_challenge must execute `validate_challenge_message(message, challenge)?;`"),
        _ => broken.push("validate_challenge_message(message, challenge)?; must run before both EVM and sr25519 signing"),
    }

    // 2. `execute_challenge_response` must sign ONLY through `sign_validated_challenge`
    //    and send both `signature` and `substrate_signature` from `signed` once each.
    let exchange = slice_between(&clean, "pub(crate) async fn execute_challenge_response(", "\n}\n");
    let flow = slice_between(exchange, "let cr: ChallengeResponse", ".send()\n        .await");
    if !flow.contains("sign_validated_challenge(sr25519_pair, eth_signer, &cr.message, &cr.challenge)") {
        broken.push("execute_challenge_response must call sign_validated_challenge(sr25519_pair, eth_signer, &cr.message, &cr.challenge)");
    }
    if flow.contains(".sign_message(") || flow.contains("sr25519_pair.sign(") {
        broken.push("execute_challenge_response must not sign outside sign_validated_challenge");
    }
    if flow.matches("\"signature\":").count() != 1 || !flow.contains("\"signature\": signed.evm_signature,") {
        broken.push("the verify body must set \"signature\": signed.evm_signature exactly once");
    }
    if flow.matches("\"substrate_signature\":").count() != 1 || !flow.contains("\"substrate_signature\": signed.substrate_signature,") {
        broken.push("the verify body must set \"substrate_signature\": signed.substrate_signature exactly once");
    }

    // 3. `challenge_response` must delegate to `execute_challenge_response` and never sign directly.
    let login_cr = slice_between(&clean, "pub(crate) async fn challenge_response(", "\n}\n");
    if !login_cr.contains("execute_challenge_response(") {
        broken.push("challenge_response must route through execute_challenge_response");
    }
    if login_cr.contains(".sign_message(") || login_cr.contains("sr25519_pair.sign(") {
        broken.push("challenge_response must not sign directly");
    }

    broken
}

/// Check that `billing_auth.rs::attempt` routes through the shared
/// `execute_challenge_response` helper rather than duplicating challenge/verify
/// or signing directly.
fn billing_auth_wiring_violations(billing_src: &str) -> Vec<&'static str> {
    let clean = strip_rust_comments(billing_src);
    let mut broken = Vec::new();
    let attempt = slice_between(&clean, "async fn attempt(", "\n}\n");
    if !attempt.contains("execute_challenge_response(") {
        broken.push("billing_auth::attempt must route through execute_challenge_response");
    }
    if attempt.contains(".sign_message(") || attempt.contains("sr25519_pair.sign(") {
        broken.push("billing_auth::attempt must not sign directly");
    }
    broken
}

/// Both wallet login (`service.rs::challenge_response`) and billing auth
/// (`billing_auth.rs::attempt`) must share `execute_challenge_response` and its
/// single validated dual-signing chokepoint `sign_validated_challenge`.
#[test]
fn every_wallet_verify_body_carries_the_substrate_proof() {
    let service_violations = service_signing_violations(&source("src/auth/service.rs"));
    assert!(service_violations.is_empty(), "src/auth/service.rs: {service_violations:?}");

    let billing_violations = billing_auth_wiring_violations(&source("src/auth/billing_auth.rs"));
    assert!(billing_violations.is_empty(), "src/auth/billing_auth.rs: {billing_violations:?}");
}

/// The pin above must catch the regressions it exists for, including
/// commented-out or ignored validation calls — not pass on any file that merely
/// mentions the names.
#[test]
fn substrate_proof_pin_rejects_broken_wiring() {
    let good_service = source("src/auth/service.rs");
    assert!(service_signing_violations(&good_service).is_empty());

    let service_mutations = [
        // Field sent empty.
        ("\"substrate_signature\": signed.substrate_signature,", "\"substrate_signature\": \"\","),
        // Field sent, then overridden by a later duplicate key.
        (
            "\"substrate_signature\": signed.substrate_signature,",
            "\"substrate_signature\": signed.substrate_signature,\n            \"substrate_signature\": \"\",",
        ),
        // Validation commented out (line comment).
        (
            "validate_challenge_message(message, challenge)?;",
            "// validate_challenge_message(message, challenge)?;",
        ),
        // Validation commented out (block comment).
        (
            "validate_challenge_message(message, challenge)?;",
            "/* validate_challenge_message(message, challenge)?; */",
        ),
        // Validation result ignored instead of propagated.
        (
            "validate_challenge_message(message, challenge)?;",
            "let _ = validate_challenge_message(message, challenge);",
        ),
        // Validation dropped.
        ("validate_challenge_message(message, challenge)?;", "let _ = message;"),
        // Validation bound to a value taken from the message itself instead of
        // the issued challenge.
        (
            "validate_challenge_message(message, challenge)?;",
            "validate_challenge_message(message, &message[message.len() - 64..])?;",
        ),
        // The exchange passes something other than the response's `challenge`.
        (
            "sign_validated_challenge(sr25519_pair, eth_signer, &cr.message, &cr.challenge)",
            "sign_validated_challenge(sr25519_pair, eth_signer, &cr.message, &cr.message[cr.message.len() - 64..])",
        ),
        // Validation moved after EVM signing.
        (
            "validate_challenge_message(message, challenge)?;\n    let evm_signature = eth_signer.sign_message(message.as_bytes()).map_err(SignChallengeError::SigningFailed)?;",
            "let evm_signature = eth_signer.sign_message(message.as_bytes()).map_err(SignChallengeError::SigningFailed)?;\n    validate_challenge_message(message, challenge)?;",
        ),
    ];
    for (from, to) in service_mutations {
        assert!(good_service.contains(from), "mutation anchor {from:?} missing from service.rs");
        let broken = good_service.replacen(from, to, 1);
        assert!(
            !service_signing_violations(&broken).is_empty(),
            "service pin missed mutation {from:?} -> {to:?}"
        );
    }

    let good_billing = source("src/auth/billing_auth.rs");
    assert!(billing_auth_wiring_violations(&good_billing).is_empty());
    let broken_billing = good_billing.replacen("execute_challenge_response(", "hand_rolled_exchange(", 1);
    assert!(
        !billing_auth_wiring_violations(&broken_billing).is_empty(),
        "billing pin missed bypassed execute_challenge_response"
    );
}

#[test]
fn token_refresh_routes_through_verified_derive() {
    let src = source("src/auth/service.rs");
    let body = slice_between(&src, "pub(crate) async fn refresh_auth_token_internal", "#[cfg(test)]");
    assert!(
        body.contains("derive_verified_keys("),
        "refresh_auth_token_internal must derive via derive_verified_keys — \
         the unverified derive re-authenticates OAuth accounts as a phantom identity (audit H-3)"
    );
    assert!(
        !body.contains("derive_keys(&mnemonic)"),
        "refresh_auth_token_internal must not call the bare derive_keys on the stored mnemonic (audit H-3)"
    );
}

#[test]
fn billing_auth_routes_through_verified_derive() {
    let src = source("src/auth/billing_auth.rs");
    assert!(
        src.contains("derive_verified_keys("),
        "ensure_billing_auth must derive via derive_verified_keys — \
         the unverified derive persisted a foreign identity's token under the OAuth account (audit H-4)"
    );
    assert!(
        !src.contains("service::derive_keys("),
        "billing_auth must not call the bare service::derive_keys (audit H-4)"
    );
}

#[test]
fn oauth_completion_probe_is_bounded_and_best_effort() {
    // Audit H-1: `complete_oauth_flow` runs the recovery probe AFTER the
    // session is persisted. It must go through the bounded, best-effort
    // `probe_recovery_state_bounded` — a bare fatal
    // `check_recovery_state_inner(...).await?` fails (or hangs) the whole
    // login at its last step when hcfs-server is slow, even though
    // authentication already succeeded.
    let src = source("src/auth/oauth.rs");
    let body = slice_between(&src, "pub async fn complete_oauth_flow", "#[cfg(test)]");
    assert!(
        body.contains("probe_recovery_state_bounded("),
        "complete_oauth_flow must run the recovery probe through probe_recovery_state_bounded (audit H-1)"
    );
    assert!(
        !body.contains("check_recovery_state_inner(&state).await?"),
        "complete_oauth_flow must not await the recovery probe fatally/unbounded (audit H-1)"
    );
}

#[test]
fn restore_token_validation_routes_through_the_pure_classifier() {
    // Audit M-1 review finding (PR #103): expiry metadata must win over
    // keychain state, or an expired session hit by a keychain hiccup is
    // never cleared and survives indefinitely. That precedence now lives
    // in ONE place — the pure `classify_restore_token` — so the pin is
    // that `restore_session` routes through it rather than growing a
    // second, drifting copy of the ordering.
    let src = source("src/auth/session_restore.rs");
    let body = slice_between(&src, "pub async fn restore_session", "#[cfg(test)]");
    assert!(
        body.contains("classify_restore_token("),
        "restore_session must classify the token through classify_restore_token (audit M-1)"
    );

    // ...and inside the classifier, expiry is evaluated first.
    let classifier = slice_between(&src, "fn classify_restore_token(", "\n}\n");
    let expiry_at = classifier
        .find("expiry_ms")
        .expect("classifier must inspect expiry_ms — update this pin if restructured");
    let keychain_at = classifier
        .find("keychain_unavailable")
        .expect("classifier must handle keychain_unavailable — update this pin if restructured");
    assert!(
        expiry_at < keychain_at,
        "expiry check must run BEFORE the keychain-unavailable soft path (expiry wins — audit M-1)"
    );
}

#[test]
fn restore_session_takes_no_frontend_supplied_session() {
    // Audit S-4: the renderer no longer hands its localStorage OAuth
    // session to Rust, so the bearer token need not be persisted there and
    // there is no renderer-controlled input left to validate. Reintroducing
    // the parameter would resurrect both the secret-at-rest exposure and
    // the tamper-check (`fe_session_proves_token`) it required.
    let src = source("src/auth/session_restore.rs");
    assert!(
        !src.contains("oauth_session_json"),
        "restore_session must not accept a frontend-supplied OAuth session (audit S-4)"
    );
    assert!(
        !src.contains("fe_session_proves_token"),
        "the FE token tamper-check is obsolete once the row is the only input (audit S-4)"
    );
}

#[test]
fn restore_arms_the_recovery_gate_for_oauth_sessions() {
    // This block used to live ONLY on the localStorage-driven restore
    // path, so a DB-restored OAuth session left the recovery gate at its
    // startup default `Skipped` — the state `recovery_gate_target`'s own
    // docs call unsafe, because `ensure_sync_mnemonic` may then mint a
    // fresh mnemonic on a device that needs the server-sealed blob and
    // corrupt the drive password. Now that there is one restore path, the
    // gate must be armed there or no OAuth restore arms it at all.
    let src = source("src/auth/session_restore.rs");
    let body = slice_between(&src, "pub async fn restore_session", "#[cfg(test)]");
    assert!(
        body.contains("recovery_gate_target("),
        "restore_session must resolve the recovery gate for OAuth sessions"
    );
    assert!(
        body.contains("set_recovery_state("),
        "restore_session must APPLY the resolved recovery gate — resolving without setting is a no-op"
    );
    assert!(
        body.contains("probe_recovery_state_bounded("),
        "the recovery probe must stay bounded so an unreachable hcfs-server cannot hang boot (audit H-1)"
    );
}

#[test]
fn restore_identity_check_routes_through_verified_derive() {
    // The third re-authentication-shaped site (after refresh and billing):
    // restore decides whether a stored keychain mnemonic may act for the
    // session row's account. That equality must come from the canonical
    // guard, not a hand-rolled compare, or the H-3/H-4 phantom-identity
    // class can reappear through a second, subtly-different copy.
    let src = source("src/auth/session_restore.rs");
    let load = slice_between(&src, "fn load_keychain_identity(", "\n}\n");
    assert!(
        load.contains("identity_from_stored("),
        "load_keychain_identity must decide a found phrase through identity_from_stored"
    );
    let body = slice_between(&src, "fn identity_from_stored(", "\n}\n");
    assert!(
        body.contains("derive_verified_keys("),
        "load_keychain_identity must decide identity via derive_verified_keys (audit H-3/H-4)"
    );
    assert!(
        !body.contains("service::derive_keys("),
        "restore must not hand-roll the identity comparison on the bare derive_keys (audit H-3/H-4)"
    );
}

#[test]
fn restore_repairs_legacy_mislabelled_provider_rows() {
    // Audit H-4 residue: pre-#102 builds wrote `provider = "mnemonic"`
    // keyed by an OAuth account's login SS58. With the row as restore's
    // only input, believing that label sends an OAuth account down the
    // mnemonic path — `rehydrate_full_session` then writes the address it
    // DERIVES into `AuthInfo`, splitting it from the session returned to
    // the frontend, and `needs_sync_mnemonic` goes false so sync never
    // receives its mnemonic. Both the detection and the repair must stay
    // wired into the restore funnel.
    let src = source("src/auth/session_restore.rs");
    let body = slice_between(&src, "pub async fn restore_session", "#[cfg(test)]");
    assert!(
        body.contains("check_provider("),
        "restore_session must detect a mislabelled provider before deriving auth_type (audit H-4 residue)"
    );
    assert!(
        body.contains("repair_provider("),
        "restore_session must persist the provider repair so the mislabel is fixed once (audit H-4 residue)"
    );
}

#[test]
fn oauth_mirror_consume_stays_inside_the_state_lock() {
    // PR #105 review finding: the `oauth_pending_states` mirror must be
    // loaded and consumed INSIDE the `pkce_states` critical section. A
    // load before the lock (or a delete after it) lets a concurrent
    // duplicate callback re-read the not-yet-deleted mirror row and
    // resurrect an already-consumed CSRF state — replaying the
    // consume-once guarantee.
    let src = source("src/auth/oauth.rs");
    let body = slice_between(&src, "pub async fn complete_oauth_flow", "#[cfg(test)]");
    let lock_at = body.find(".lock().await").expect("completion must acquire the pkce_states lock");
    let load_at = body.find("load_pending_states(").expect("completion must reload the mirror");
    let match_at = body.find("take_matching_flow(").expect("completion must match the callback's state");
    let delete_at = body.find("delete_pending_state(").expect("a matched flow must delete its mirror row");
    let after_block = body
        .find("exchange_code(")
        .expect("marker for the end of the consume block — update this pin if restructured");
    assert!(lock_at < load_at && load_at < after_block, "mirror load must happen inside the lock");
    assert!(
        load_at < match_at && match_at < after_block,
        "the state match must see the reloaded mirror"
    );
    assert!(
        lock_at < delete_at && delete_at < after_block,
        "mirror delete must happen inside the lock"
    );
}

#[test]
fn oauth_completion_has_no_path_without_a_matching_state() {
    // A callback is accepted only when its `state` matches a sign-in this
    // app started. The state-less fallback (take the newest pending flow)
    // and the direct grant (a token in the deep link, no server exchange)
    // must not come back.
    let src = strip_rust_comments(&source("src/auth/oauth.rs"));
    let body = slice_between(&src, "pub async fn complete_oauth_flow", "#[cfg(test)]");
    for gone in [
        "consume_fallback_flow",
        "clear_pending_states",
        "params.substrate_address",
        "params.username",
    ] {
        assert!(!body.contains(gone), "complete_oauth_flow must not use {gone}");
    }
    let code_at = body.find("callback_code(&params)").expect("the token/code check must run");
    let match_at = body.find("take_matching_flow(").expect("the state check must run");
    let exchange_at = body.find("exchange_code(").expect("the code must be exchanged with the server");
    assert!(
        code_at < match_at && match_at < exchange_at,
        "a callback is refused before it can consume a flow, and matched before its code is exchanged"
    );
}

#[test]
fn auth_logout_clears_persisted_credentials_before_in_memory_auth() {
    // Wiping AuthInfo first would let a failed DB clear leave a live on-disk
    // token that silently rehydrates the session on the next restore.
    let src = source("src/auth/logout.rs");
    let body = slice_between(&src, "pub async fn auth_logout_internal", "pub async fn logout_full");
    let persist = body.find("auth_session_repo::clear").expect("must clear the auth_session row");
    let token = body.find("clear_api_token").expect("must clear plaintext token fallbacks");
    let memory = body.find("substrate_address = None").expect("must wipe in-memory AuthInfo");
    assert!(
        persist < memory && token < memory,
        "persisted credentials must be cleared before AuthInfo is wiped"
    );
}

#[test]
fn logout_seals_the_drive_password_before_dropping_the_master() {
    // Sealing needs the master; `auth_logout_internal` drops the session's
    // copy of it. Run in the other order, a plaintext drive password survives
    // sign-out and still opens the master from disk.
    let src = strip_rust_comments(&source("src/auth/logout.rs"));
    let body = slice_between(&src, "pub async fn logout_full", "\n}\n");
    let seal = body
        .find("seal_drive_password_before_sign_out(")
        .expect("logout_full must seal a plaintext drive password");
    let clear = body.find("auth_logout_internal(").expect("logout_full must clear auth state");
    assert!(seal < clear, "the seal must run before auth_logout_internal drops the master");
}

#[test]
fn a_master_opened_from_a_plaintext_row_is_cached_before_the_row_is_sealed() {
    // Once the row is sealed, Stages 2-4 of `get_mnemonic_for_account` can no
    // longer open the master; a resolution running at the same time must find
    // it in the cache instead (re-checked before Stage 5), or a healthy device
    // reports the master as unrecoverable.
    let src = strip_rust_comments(&source("src/sync/shared/mnemonic.rs"));
    let adopt = slice_between(&src, "async fn adopt_master_from_plaintext_row", "\n}\n");
    let cache = adopt.find("adopt_session_master(").expect("adopt must cache the master");
    let seal = adopt.find("seal_plaintext_drive_password(").expect("adopt must seal the row");
    assert!(cache < seal, "the master must be cached before the row is sealed");

    let resolve = slice_between(&src, "async fn resolve_master(", "\n}\n");
    let last_stage = resolve.rfind("candidate_is_account_master").expect("Stage 4");
    let recheck = resolve[last_stage..]
        .find("cached_master(")
        .expect("the cache must be re-checked after Stage 4");
    let unrecoverable = resolve[last_stage..].find("MasterMnemonicUnrecoverable").expect("Stage 5");
    assert!(recheck < unrecoverable, "re-check the cache before reporting the master unrecoverable");
}

#[test]
fn the_drive_password_is_never_written_unencrypted() {
    // The drive password opens `master_enc_mnemonic.json`; a plaintext row
    // rebuilds the master with nobody signed in. Every write of the row lives
    // in `sync/drive/config.rs` and hard-codes version 2 in its SQL, so there
    // is no value a caller could pass to get a plaintext row. Before a master
    // exists the password is held in memory, not written.
    let src = strip_rust_comments(&source("src/sync/drive/config.rs"));
    let prod = &src[..src.find("#[cfg(test)]").expect("config.rs has a test module")];
    let writes: Vec<&str> = prod.match_indices("INSERT INTO hcfs_config").map(|(i, _)| &prod[i..]).collect();
    assert!(!writes.is_empty(), "config.rs writes the drive password");
    for w in writes {
        let stmt = &w[..w.find('"').expect("SQL string ends")];
        assert!(
            stmt.contains("VALUES (?, ?, ?, 2)") && stmt.contains("encryption_version = 2"),
            "a drive-password write must hard-code encryption_version 2:\n{stmt}"
        );
    }
    assert!(
        !prod.contains(".bind(enc_version)"),
        "the version must not be a bound value a caller can choose"
    );

    // No other production file inserts or replaces a drive password.
    for entry in walk("src") {
        if entry.ends_with("sync/drive/config.rs") {
            continue;
        }
        let file = strip_rust_comments(&source(&entry));
        // A whole-file test module (`#![cfg(test)]`) has no production part.
        if file.contains("#![cfg(test)]") {
            continue;
        }
        let prod = file.find("#[cfg(test)]").map_or(file.as_str(), |i| &file[..i]);
        for (i, _) in prod.match_indices("INTO hcfs_config") {
            let stmt = &prod[i..prod[i..].find('"').map_or(prod.len(), |e| i + e)];
            assert!(
                stmt.contains("drive_password, encryption_version") && stmt.contains("'', 0"),
                "{entry} writes hcfs_config with a drive password; route it through sync::config:\n{stmt}"
            );
        }
    }
}

#[test]
fn a_master_adopted_without_the_user_is_kept_in_the_keychain() {
    // Once the row is sealed only the keychain copy opens the master at the
    // next launch without a password. Both adoptions that end in a seal (the
    // plaintext-row open and the first-setup mint) must go through the
    // helper that writes it; `recovery::cache_mnemonic_in_keychain` honours
    // the keychain-disable switch and never fails the caller.
    let src = strip_rust_comments(&source("src/sync/shared/mnemonic.rs"));
    let helper = slice_between(&src, "async fn adopt_session_master(", "\n}\n");
    assert!(helper.contains("cache_mnemonic_in_keychain("), "the helper must write the keychain");
    let mint = slice_between(&src, "pub async fn ensure_sync_mnemonic(", "\n}\n");
    let generated = mint.find("generate_mnemonic_internal(").expect("mint");
    let kept = mint[generated..]
        .find("adopt_session_master(")
        .expect("the minted master must be kept in the keychain");
    let seal = mint[generated..].find("seal_plaintext_drive_password(").expect("mint seals");
    assert!(kept < seal, "keep the minted master before the row is sealed under it");
}

#[test]
fn auto_init_asks_whether_a_drive_password_was_chosen_through_the_session() {
    // A password held in memory until the master exists is written by the
    // master resolution later in the same run; reading the stored row alone
    // ended that run as "not set up".
    let src = strip_rust_comments(&source("src/sync/drive/lifecycle.rs"));
    let body = slice_between(&src, "async fn auto_init_sync_inner(", "\n}\n");
    assert!(
        body.contains("session_hcfs_config("),
        "auto_init_sync must read the session's view of the config"
    );
    assert!(!body.contains("get_hcfs_config_internal("), "the stored row alone misses a held password");
}

#[test]
fn sign_out_check_is_registered_main_window_only_and_bounded() {
    let main = source("src/main.rs");
    assert!(main.contains("sign_out_check,"), "sign_out_check must be registered");
    let guard = source("src/ipc_guard.rs");
    let list = slice_between(&guard, "pub const MAIN_WINDOW_ONLY", "];");
    assert!(list.contains("\"sign_out_check\""), "sign_out_check must be main-window only");
    let src = strip_rust_comments(&source("src/auth/logout.rs"));
    let body = slice_between(&src, "pub async fn sign_out_check(", "\n}\n");
    let probe = body.find("server_blob_presence(").expect("the server is asked");
    assert!(body[..probe].contains("tokio::time::timeout("), "the server probe must be bounded");
    assert!(body.contains("require_session_account("), "the check is for the signed-in account only");
}

fn walk(dir: &str) -> Vec<String> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).unwrap_or_else(|e| panic!("cannot read {dir}: {e}")) {
        let path = entry.unwrap().path();
        let p = path.to_string_lossy().replace('\\', "/");
        if path.is_dir() {
            out.extend(walk(&p));
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(p);
        }
    }
    out
}
