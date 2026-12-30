//! Static guards for the one sync state's wiring.
//!
//! The rules themselves (which state wins, failure latching, the storage-full
//! latch, last-synced throttling) are pinned by the unit tests in
//! `src/sync/projection/sync_state.rs`. What those tests cannot see is whether
//! the bridge and the status emitters still FEED the tracker: a refactor that
//! drops one hook keeps every unit test green while the tray quietly says
//! "Up to date" over a failing drive.

fn fn_body<'a>(src: &'a str, sig: &str) -> &'a str {
    let sig_idx = src.find(sig).unwrap_or_else(|| panic!("`{sig}` declaration present"));
    let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
    let mut depth = 0usize;
    for (i, ch) in src[body_start..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &src[body_start..=body_start + i];
                }
            }
            _ => {}
        }
    }
    panic!("`{sig}` body never closes");
}

fn read(rel: &str) -> String {
    std::fs::read_to_string(format!("{}/{rel}", env!("CARGO_MANIFEST_DIR"))).unwrap_or_else(|e| panic!("read {rel}: {e}"))
}

/// Each bridge arm that changes a folder's state must tell the tracker and
/// then publish, or the front end never hears of the change.
#[test]
fn the_bridge_feeds_the_tracker_and_publishes() {
    let src = read("src/sync/projection/tauri_bridge.rs");
    for (sig, hook) in [
        ("fn handle_sync_completed(", "sync_state.finish_cycle("),
        ("fn handle_sync_error(", "sync_state.fail_cycle("),
        ("fn handle_sync_stopped(", "sync_state.stop_folder("),
        ("fn handle_sync_reset<", "sync_state.reset()"),
        ("fn handle_progress_snapshot(", "sync_state.observe_snapshot("),
    ] {
        let body = fn_body(&src, sig);
        assert!(body.contains(hook), "{sig} must call {hook}");
        assert!(body.contains("sync_state::publish("), "{sig} must publish the new sync state");
    }
}

/// A cancel is not a failure: the error arm records a failed cycle only for
/// errors that are not silenced cancels.
#[test]
fn a_cancel_never_counts_as_a_failed_cycle() {
    let src = read("src/sync/projection/tauri_bridge.rs");
    let body = fn_body(&src, "fn handle_sync_error(");
    let guard = body
        .find("SyncErrorDisposition::SilencedCancel")
        .expect("the error arm checks for a silenced cancel");
    let fail = body.find("sync_state.fail_cycle(").expect("the error arm records the failure");
    assert!(guard < fail, "the cancel check must come before fail_cycle");
}

/// Connection and sign-in changes come from the engine's health events.
#[test]
fn health_and_auth_events_reach_the_tracker() {
    let src = read("src/sync/projection/tauri_bridge.rs");
    assert!(src.contains("SyncEvent::HealthChanged { health } => handle_health_changed(&app, &health)"));
    assert!(src.contains("SyncEvent::AuthRequired { error } => handle_auth_required(&app, error)"));
    let health = fn_body(&src, "fn handle_health_changed(");
    assert!(health.contains("sync_state.set_connection("), "HealthChanged must update the connection");
    assert!(health.contains("sync_state::publish(app)"), "a connection change must be published");
    let auth = fn_body(&src, "fn handle_auth_required(");
    assert!(
        auth.contains("sync_state.note_auth_required()"),
        "AuthRequired must mark the folders as needing sign in"
    );
    assert!(auth.contains("sync_state::publish(app)"), "a sign-in change must be published");
}

/// Pause, resume, error and removal all go through the two status emitters.
#[test]
fn the_drive_status_emitters_feed_the_tracker() {
    let src = read("src/sync/projection/status.rs");
    let body = fn_body(&src, "pub fn emit_drive_status<");
    assert!(body.contains("sync_state.set_folder(") && body.contains("sync_state::publish("));
    let body = fn_body(&src, "pub fn emit_drive_removed(");
    assert!(body.contains("sync_state.remove_folder(") && body.contains("sync_state::publish("));
}

/// Logout and account switches clear the folders with the rest of the
/// in-memory sync state, so the next account never sees the last one's.
#[test]
fn stop_sync_clears_the_tracker() {
    let src = read("src/sync/drive/lifecycle.rs");
    let body = fn_body(&src, "pub async fn stop_sync(");
    assert!(body.contains("sync_state.reset()"));
}

/// The sign-in flag is part of the state, so a change to it is published.
#[test]
fn sign_in_changes_publish_the_state() {
    let src = read("src/tray/panel.rs");
    let body = fn_body(&src, "pub fn tray_set_signed_in(");
    assert!(body.contains("sync_state::publish("));
}

/// The command is registered and the tray popover may call it.
#[test]
fn the_command_is_registered_and_open_to_the_tray() {
    let main = read("src/main.rs");
    assert!(main.contains("get_sync_state,"), "get_sync_state must be in generate_handler!");
    let guard = read("src/ipc_guard.rs");
    assert!(guard.contains("\"get_sync_state\""), "the tray popover reads the sync state");
}
