//! Source-text wiring pins for the folder-share mint guards.
//!
//! The gates are only worth anything if they are actually CALLED. Their logic
//! is unit-tested in isolation (`folder_share_path_prefix`, the capability
//! serde tests), and those tests stay green if a refactor drops the call site
//! — which is exactly how a guard dies quietly. Mirrors the convention used by
//! `tests/keep_awake_wiring.rs` and the previous zip-era pins this file held.
//!
//! Every gate deliberately lives in `create_folder_share_inner` rather than in
//! the IPC command, because the Finder right-click calls that function
//! directly. A guard sitting in the command would leave that path uncovered —
//! the same lesson the zip funnel's settled-folder guard taught.

/// Body of the named fn, from its signature to the next top-level doc comment.
fn fn_body(source: &str, signature: &str) -> String {
    let start = source.find(signature).unwrap_or_else(|| panic!("{signature} must exist"));
    let rest = &source[start..];
    let end = rest[1..].find("\n/// ").map_or(rest.len(), |i| i + 1);
    rest[..end].to_string()
}

fn mint_funnel_body() -> String {
    let source = include_str!("../src/shares/commands.rs");
    fn_body(source, "pub async fn create_folder_share_inner")
}

#[test]
fn the_mint_funnel_gates_on_the_folder_shares_capability() {
    let body = mint_funnel_body();
    assert!(
        body.contains("require_folder_shares_supported"),
        "create_folder_share_inner must check capabilities.folder_shares; without this call a \
         desktop pointed at an old server surfaces an opaque 404 instead of a feature-unavailable \
         message — and the Finder path has no other gate"
    );
}

#[test]
fn the_mint_funnel_refuses_member_drives() {
    let body = mint_funnel_body();
    assert!(
        body.contains("identity.is_member"),
        "create_folder_share_inner must route member drives to their own gated mint: the server \
         needs owner_ss58 there, and only an Editor or Manager may share"
    );
}

#[test]
fn the_mint_funnel_derives_the_key_through_the_canonical_chain() {
    let body = mint_funnel_body();
    assert!(
        body.contains("encryption_key_for_label"),
        "create_folder_share_inner must derive the drive file key via encryption_key_for_label — \
         the single derivation the sync engine and remote preview share. A second inline \
         derivation here could silently diverge and mint links whose fragment key decrypts nothing"
    );
}

#[test]
fn the_mint_funnel_builds_a_drive_scoped_client() {
    let body = mint_funnel_body();
    assert!(
        body.contains("crate::sync::remote::build_client"),
        "create_folder_share_inner must build the drive-scoped client from the resolved identity; \
         the account-scoped share client has no folder_hash and the mint would be refused \
         client-side as MissingFolderHash"
    );
}

#[test]
fn the_mint_funnel_uploads_an_owner_wrap() {
    let body = mint_funnel_body();
    assert!(
        body.contains("push_folder_for_account"),
        "create_folder_share_inner must PUT a mnemonic-sealed wrap after mint so another \
         unlocked device can rebuild the recipient URL; skipping this leaves folder shares \
         copyable only on the minting machine"
    );
}

#[test]
fn every_file_mint_path_uploads_an_owner_wrap() {
    let source = include_str!("../src/shares/commands.rs");
    for name in [
        "async fn create_share_inner(",
        "async fn share_external_file_reporting_link(",
        "async fn mint_remote_share_at(",
    ] {
        let body = fn_body(source, name);
        assert!(
            body.contains("push_for_account") || body.contains("keep_new_file_link("),
            "{name} must PUT a file owner wrap after mint"
        );
    }
}

/// `keep_new_file_link` is how a mint funnel (and a capture link finished
/// later, through `after_file_mint`) keeps the share key and pushes the owner
/// wrap, so the funnels that call it are covered only while it does both.
#[test]
fn the_shared_after_mint_step_keeps_the_key_and_pushes_the_wrap() {
    let source = include_str!("../src/shares/commands.rs");
    let body = fn_body(source, "async fn keep_new_file_link(");
    assert!(body.contains("file_link_key::keep_after_mint("), "keep_new_file_link keeps the share key");
    assert!(body.contains("push_for_account"), "keep_new_file_link PUTs the file owner wrap");
    let later = fn_body(source, "pub(crate) async fn after_file_mint(");
    assert!(later.contains("keep_new_file_link("), "a link finished later gets the same step");
}

/// Every file mint keeps a `#s=` link's share key right after the mint, before
/// an email gate can end the server handing it out (`shares::file_link_key`).
/// Found by every `.create_share(` and `.create_share_reporting_link(` call,
/// so a new funnel cannot skip it.
#[test]
fn every_file_mint_keeps_a_file_links_share_key() {
    let source = include_str!("../src/shares/commands.rs");
    let mints: Vec<usize> = source
        .match_indices(".create_share(")
        .chain(source.match_indices(".create_share_reporting_link("))
        .map(|(i, _)| i)
        .collect();
    assert!(mints.len() >= 3, "the three file mint funnels call create_share");
    for at in mints {
        let rest = &source[at..];
        let fn_end = rest.find("\n}\n").expect("the mint sits in a top-level fn");
        assert!(
            rest[..fn_end].contains("file_link_key::keep_after_mint(") || rest[..fn_end].contains("keep_new_file_link("),
            "the create_share call at byte {at} of commands.rs must be followed by keep_after_mint"
        );
    }
}

/// Turning on an email gate keeps a `#s=` link's share key first: the gate
/// ends the server handing it out (`shares::file_link_key::keep_before_gate`).
#[test]
fn an_email_gate_keeps_the_share_key_before_it_goes_on() {
    let source = include_str!("../src/shares/gate.rs");
    let body = fn_body(source, "pub async fn share_set_gate(");
    let keep = body.find("keep_file_link_key(").expect("share_set_gate keeps the link's share key");
    let put = body.find("put_gate(").expect("share_set_gate PUTs the gate");
    assert!(keep < put, "the key is kept before the gate goes on");
}

#[test]
fn the_file_list_reconciles_owner_wraps() {
    let source = include_str!("../src/shares/commands.rs");
    let body = fn_body(source, "pub async fn hcfs_list_shares(");
    assert!(
        body.contains("sync_file_wraps"),
        "hcfs_list_shares must open listing wraps into the keystore so a share minted on \
         another device is copyable here"
    );
    // One reconciliation call, not a push followed by a hydrate. The old
    // shape re-sealed and wrote back every wrap it had just read, and
    // rewrote every row this device held a key for on every open.
    assert!(
        !body.contains("push_for_account"),
        "hcfs_list_shares must not push wraps separately from sync_file_wraps: the push has \
         to be filtered by what the listing says is missing, which only the sync sees"
    );
}

#[test]
fn the_folder_list_reconciles_owner_wraps() {
    let source = include_str!("../src/shares/commands.rs");
    let body = fn_body(source, "pub async fn list_folder_shares_inner");
    assert!(
        body.contains("sync_folder_wraps"),
        "list_folder_shares_inner must open listing wraps into the keystore so a folder \
         share minted on another device is copyable here"
    );
    assert!(
        !body.contains("push_folder_for_account"),
        "list_folder_shares_inner must not push wraps separately from sync_folder_wraps; \
         see the file-share twin"
    );
}

/// The revoke's forget-on-404 must be gated on the capability probe: a server
/// ROLLBACK to a build without /v1/folder-shares answers the revoke route with
/// the same bare 404 as "already revoked", and forgetting on that would delete
/// the ONLY plaintext copy of a token that still guards a live share once the
/// server rolls forward.
#[test]
fn the_revoke_gates_its_forget_on_the_capability_probe() {
    let source = include_str!("../src/shares/commands.rs");
    let body = fn_body(source, "pub async fn revoke_folder_share_inner");
    let probe_at = body.find("require_folder_shares_supported");
    let forget_at = body.find("keystore.forget");
    match (probe_at, forget_at) {
        (Some(probe), Some(forget)) => assert!(
            probe < forget,
            "hcfs_revoke_folder_share must probe the capability BEFORE forgetting the local token"
        ),
        _ => panic!("hcfs_revoke_folder_share must contain both the capability probe and the forget"),
    }
}

/// The by-hash pair must probe its OWN capability before touching the wire.
///
/// These routes ship after folder shares, so a server can advertise
/// `folder_shares` and still lack them — which is what production looks like
/// between the two deploys. There the routes answer a bare 404,
/// indistinguishable from "already revoked", and
/// `revoke_folder_share_by_hash_inner` treats a 404 as success. That
/// treatment is only sound BECAUSE the gate ran first: without it the
/// desktop would tell the user a live, anonymously readable share had been
/// turned off, which is the exact failure these routes exist to prevent.
///
/// `folder_shares` is deliberately NOT an acceptable gate here: it is true
/// on the servers that lack the by-hash pair.
#[test]
fn the_by_hash_pair_gates_on_its_own_capability_before_the_call() {
    let source = include_str!("../src/shares/commands.rs");

    for name in [
        "pub async fn revoke_folder_share_by_hash_inner",
        "pub async fn update_folder_share_expiry_by_hash_inner",
    ] {
        let body = fn_body(source, name);
        let probe_at = body
            .find("require_revoke_by_hash_supported")
            .unwrap_or_else(|| panic!("{name} must probe the by-hash capability"));
        let call_at = body
            .find("_by_hash(")
            .unwrap_or_else(|| panic!("{name} must call the by-hash client method"));
        assert!(probe_at < call_at, "{name} must probe the capability BEFORE calling the by-hash route");
    }
}

/// The Finder right-click's directory branch must route into the SAME funnel
/// as the in-app IPC, so the two entry points cannot drift on gates or key
/// handling — the invariant the zip funnel enforced for its era.
#[test]
fn the_finder_directory_branch_routes_to_the_mint_funnel() {
    let source = include_str!("../src/finder_bridge/dispatch.rs");
    let body = fn_body(source, "async fn share_for_path");
    assert!(
        body.contains("create_folder_share_inner"),
        "share_for_path's directory branch must mint through create_folder_share_inner"
    );
}

/// A Finder share of a folder OUTSIDE every drive uploads a copy through
/// `share_outside_folder`, and is the ONE branch whose cancel is
/// cooperative: its token goes into the upload so hcfs-client can abort the
/// half-built link on the server. Every other branch is dropped on cancel
/// by `until_cancelled`, which is right for them and wrong for this one,
/// because a dropped future sends no abort.
#[test]
fn the_finder_outside_folder_branch_uploads_a_copy_with_cooperative_cancel() {
    let source = include_str!("../src/finder_bridge/dispatch.rs");
    let body = fn_body(source, "async fn share_for_path");
    assert!(
        body.contains("share_outside_folder(state, &account_id, request)"),
        "share_for_path must send an outside folder to share_outside_folder"
    );
    let outside_line = body
        .lines()
        .find(|l| l.contains("share_outside_folder("))
        .expect("the outside-folder call");
    assert!(
        !outside_line.contains("until_cancelled"),
        "the outside-folder upload must take the token, not be raced against it"
    );
    // On the request literal itself: a bare `cancel,` also matches the
    // `FinderMint` destructuring above it, so a fresh token here would pass.
    let flat = body.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        flat.contains("OutsideFolderShare { folder: clicked, ttl, choice, progress, cancel, }"),
        "the outside-folder request must carry the modal's cancel token"
    );
    assert_eq!(
        body.matches("until_cancelled(&cancel,").count(),
        3,
        "the in-drive folder, in-drive file and outside file mints stay drop-on-cancel"
    );
    assert!(
        !body.contains("Only folders inside a synced Hippius drive"),
        "the outside-folder refusal is replaced by the upload"
    );
}

/// The confirm command hands the cancel token to the mint instead of racing
/// the whole mint in a `select!`; a race there would drop the outside-folder
/// upload before it could abort its link.
#[test]
fn the_finder_confirm_hands_the_cancel_token_to_the_mint() {
    let source = include_str!("../src/finder_bridge/commands.rs");
    let body = fn_body(source, "pub async fn hcfs_finder_confirm_share");
    assert!(!body.contains("tokio::select!"), "the confirm must not race the mint against Cancel");
    assert!(body.contains("FinderMint {"), "the confirm must pass the token inside FinderMint");
}

/// The chooser's size and the share's scan both go through the stoppable
/// scan, so a chooser scan past its budget or a cancelled share stops its
/// walk instead of leaving up to 50,000 stats running on the blocking pool
/// for nobody.
#[test]
fn every_outside_folder_walk_stops_when_dropped() {
    let dispatch = include_str!("../src/finder_bridge/dispatch.rs");
    assert!(fn_body(dispatch, "async fn outside_folder_facts").contains("scan_until_dropped("));
    let funnel = include_str!("../src/shares/outside_folder.rs");
    assert!(fn_body(funnel, "async fn scan_off_main_thread").contains("scan_until_dropped("));
}

/// A reshare revokes the replaced link, and that revoke returns the folder's
/// Finder badge to "not shared". The new link shares the same folder, so the
/// reshare must push the badge back to shared after the revoke.
#[test]
fn a_reshare_puts_the_folder_badge_back_after_revoking_the_old_link() {
    let source = include_str!("../src/shares/commands.rs");
    let body = fn_body(source, "pub async fn reshare_folder_link_inner");
    let revoke = body
        .find("revoke_folder_share_inner(state, account_id, share_token)")
        .expect("the reshare revokes the old link");
    let badge = body
        .find("push_from_state(state, &folder_label, &path_prefix, BadgeState::Shared)")
        .expect("the reshare re-pushes the shared badge");
    assert!(badge > revoke, "the shared badge must be pushed after the revoke that clears it");
}
