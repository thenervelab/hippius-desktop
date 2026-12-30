//! Tauri event name constants for sync events.
//!
//! Event payload types have moved to hcfs-client's `SyncEvent` enum.
//! These constants remain because they are Tauri-specific channel names
//! used by `tauri_bridge.rs` and some desktop modules.

/// Emitted when a sync cycle begins for a drive.
pub const SYNC_STARTED: &str = "hcfs_sync_started";
/// Emitted when a single file upload or download completes.
pub const FILE_TRANSFER_COMPLETE: &str = "hcfs_file_transfer_complete";
/// Emitted when a sync cycle finishes successfully.
pub const SYNC_COMPLETED: &str = "hcfs_sync_completed";
/// Emitted when a sync cycle fails, with retry timing.
pub const SYNC_ERROR: &str = "hcfs_sync_error";
/// Emitted when a drive's sync loop is stopped.
pub const SYNC_STOPPED: &str = "hcfs_sync_stopped";
/// Emitted after staging when the file manifest is finalized.
pub const SYNC_PLAN_READY: &str = "hcfs_sync_plan_ready";
/// Emitted when the sync engine is fully reset.
pub const SYNC_RESET: &str = "hcfs_sync_reset";
/// Emitted when server connectivity status changes.
pub const CONNECTIVITY_CHANGED: &str = "hcfs_connectivity_changed";

/// Shown when an upstream `FileFailureKind` variant has no entry in the
/// translation map. Deliberately generic: the variant's debug form is
/// diagnostic, not user-facing, and goes to the log instead. See the
/// wildcard arm of `From<&FileFailureKind> for FileFailureKindPayload`.
pub const UNMAPPED_FAILURE_MESSAGE: &str = "Sync failed. Please try again.";
/// Emitted after a remote folder is auto-recovered.
pub const FOLDER_RECOVERED: &str = "hcfs_folder_recovered";
/// Gated companion to [`FOLDER_RECOVERED`], carrying the same payload.
///
/// The raw event fires on every cycle whose listing still lacks the folder,
/// and also for a brand-new folder whose detached registration has not
/// reached the server yet — so it is the wrong thing to notify a user on.
/// This channel is emitted only when `sync::folder_restore_notify` confirms
/// the label had already synced and has not notified since its last init.
/// Mirrors the [`SYNC_ERROR`] / [`SYNC_FAILED_NOTIFY`] split: live consumers
/// keep the raw event, the persisted notification takes the gated one.
pub const FOLDER_RESTORED_NOTIFY: &str = "hcfs_folder_restored_notify";
/// Emitted when review mode times out.
pub const REVIEW_MODE_TIMEOUT: &str = "hcfs_review_mode_timeout";
/// Emitted when conflicts are detected that need user review.
pub const CONFLICTS_PENDING: &str = "hcfs_conflicts_pending";
/// Emitted when the recent activity list changes.
pub const ACTIVITY_UPDATED: &str = "hcfs_activity_updated";
/// Emitted when a folder-entity sync actually changed a drive's registered
/// directory set (registered / unregistered / materialized / removed a folder).
///
/// The FE listings read folder entities through `list_sync_folder_grouped`'s
/// `folder_entries_local` overlay, and that cache is only updated after the
/// server round-trip lands — long after the IPC that triggered the change
/// returned. Without this event a folder the user just deleted keeps rendering
/// as a `pending` row until some unrelated refresh. Payload: [`LabelPayload`].
pub const FOLDER_ENTITIES_CHANGED: &str = "hcfs_folder_entities_changed";
/// Emitted when a background uploader-attribution refresh populated or changed
/// cached attribution for a locally synced shared drive.
///
/// Local listings (`get_user_files`, `list_sync_folder`,
/// `list_sync_folder_grouped`, `search_user_files_recursive`) never block on
/// network I/O: they return immediately with cached (or stale-while-revalidate)
/// attribution and schedule a single-flight background fetch. Only when that
/// fetch produces new or changed attribution does Rust emit this event so the
/// UI refreshes from the warm cache. Payload: [`LabelPayload`].
pub const ATTRIBUTION_UPDATED: &str = "hcfs_attribution_updated";
/// A drive's mass-delete hold began or changed (side, count, empty root).
/// Payload: [`MassDeleteHoldPayload`]. Emitted only on a change, never on
/// hcfs's per-cycle repeat; see `sync::mass_delete_hold`.
pub const MASS_DELETE_HELD: &str = "hcfs_mass_delete_held";
/// Gated companion to [`MASS_DELETE_HELD`]: Rust saved the episode's one
/// notification, so the UI refreshes the bell. Not sent when the account
/// turned Files notifications off. Payload: [`LabelPayload`].
pub const MASS_DELETE_HELD_NOTIFY: &str = "hcfs_mass_delete_held_notify";
/// Rust saved the notification for a Finder folder share cancelled after
/// its link was made, whose link could not be revoked
/// (`notifications::credits::create_cancelled_share_link_live_notification`),
/// so the UI refreshes the bell. No payload. Not sent when the account
/// turned Files notifications off.
pub const CANCELLED_SHARE_LINK_LIVE_NOTIFY: &str = "hcfs_cancelled_share_link_live_notify";
/// Rust saved a "Drive Disconnected" notification (the drive folder's disk
/// is not mounted; once per episode), so the UI refreshes the bell. Not
/// sent when the account turned Files notifications off. Payload:
/// [`LabelPayload`].
pub const DRIVE_DISCONNECTED_NOTIFY: &str = "hcfs_drive_disconnected_notify";
/// A side's hold ended: a cycle completed without it (removed, restored, or
/// the files came back). Payload: [`MassDeleteSidePayload`].
pub const MASS_DELETE_CLEARED: &str = "hcfs_mass_delete_cleared";
/// A cycle applied a requested restore. Payload: [`MassDeleteRestoredPayload`].
pub const MASS_DELETE_RESTORED: &str = "hcfs_mass_delete_restored";
/// A cycle refused a requested restore; the hold stands. Emitted once per
/// reason per episode. Payload: [`MassDeleteRestoreRefusedPayload`].
pub const MASS_DELETE_RESTORE_REFUSED: &str = "hcfs_mass_delete_restore_refused";
/// hcfs is refusing a drive's empty server listing because this device still
/// has its files; the prompt began or its count changed. Payload:
/// [`EmptyRemotePayload`]. Emitted only on a change, never on hcfs's
/// per-retry repeat; see `sync::empty_remote`.
pub const EMPTY_REMOTE_HELD: &str = "hcfs_empty_remote_held";
/// Gated companion to [`EMPTY_REMOTE_HELD`]: Rust saved the episode's one
/// notification, so the UI refreshes the bell. Not sent when the account
/// turned Files notifications off. Payload: [`LabelPayload`].
pub const EMPTY_REMOTE_NOTIFY: &str = "hcfs_empty_remote_notify";
/// A drive's empty-listing prompt ended: a cycle accepted a listing, the
/// drive stopped, or it was removed. Payload: [`LabelPayload`].
pub const EMPTY_REMOTE_CLEARED: &str = "hcfs_empty_remote_cleared";
/// Emitted when the backend detects credentials are invalid and re-login is needed.
pub const AUTH_RELOGIN_REQUIRED: &str = "hcfs_auth_relogin_required";
/// Emitted when `AuthInfo` has been fully populated post-login (mnemonic
/// login or keychain-backed session restore). The frontend uses this as
/// a retry trigger for `auto_init_sync` on slow systems where the FE
/// invokes auto-init before Rust has finished writing `AuthInfo.mnemonic`.
/// Payload is empty — it's a pure signal.
pub const AUTH_READY: &str = "hippius_auth_ready";
/// Emitted with a full progress snapshot for the sync status widget.
pub const PROGRESS_SNAPSHOT: &str = "sync_progress_snapshot";
/// Emitted whenever a single drive's status changes (Active → Paused,
/// Paused → Active, init success/failure, etc.). Payload is a
/// `DriveStatusChangedPayload`. See `sync/drive_status.rs`.
///
/// Replaces the old global `SYNC_ENGINE_STATUS_CHANGED` event which
/// collapsed multi-drive state into a single global enum.
pub const DRIVE_STATUS_CHANGED: &str = "hcfs_drive_status_changed";
/// Emitted when `remove_drive` deletes a drive's `sync_paths` row.
/// Payload is a `LabelPayload`. The frontend uses this to drop the
/// entry from its per-drive status map.
pub const DRIVE_REMOVED: &str = "hcfs_drive_removed";
/// Emitted when files have repeatedly failed to sync (threshold reached).
pub const FILES_FAILED_REPEATEDLY: &str = "hcfs_files_failed_repeatedly";

/// Gated sibling of [`SYNC_ERROR`] that drives the persisted "Sync Failed"
/// notification.
///
/// [`SYNC_ERROR`] fires on every real (non-cancel) failed cycle, so a flaky
/// endpoint emits it once per retry — too noisy to turn each into a
/// notification. This event is emitted only when a drive is *genuinely down*:
/// the bridge gates it on a per-label consecutive-failure count reaching a
/// threshold (see `crate::sync::error_notify`), so the frontend gets exactly
/// one notification per outage instead of one per cycle. A user-initiated
/// reviewed-conflict sync bypasses the gate and always emits on failure.
/// Carries the same [`SyncErrorPayload`] as [`SYNC_ERROR`].
pub const SYNC_FAILED_NOTIFY: &str = "hcfs_sync_failed_notify";
/// Emitted the moment hcfs-client classifies a per-file upload or download
/// as failed (e.g. server returned 402 InsufficientBalance, 5xx, network
/// error). Carries a typed [`FileFailureKindPayload`] so the FE can switch
/// on the failure category without parsing display strings.
///
/// Per-file failures are NOT cycle failures — the existing
/// `hcfs_sync_error` channel is reserved for cycle-level errors (cancel,
/// auth, etc.). A single 402'd file inside an otherwise-healthy cycle
/// surfaces here and through the snapshot's `FileProgressStatus::Error`
/// row; cycle-level `SyncCompleted` still fires with the survivors.
pub const FILE_FAILED: &str = "hcfs_file_failed";
/// Emitted when a user-initiated upload (`add_file` / `add_files` /
/// `add_folder`) is in its disk-copy + encryption window before any
/// byte of network transfer fires. The frontend renders a top-of-page
/// banner while `active = true`. State is owned by
/// `crate::sync::upload_processing::UploadProcessingState`.
pub const UPLOAD_PROCESSING: &str = "hcfs_upload_processing";
/// Live progress for a file being uploaded into a folder this device does
/// NOT sync. Its own event rather than a `sync_progress_snapshot` field:
/// that snapshot is the engine's and is rebuilt wholesale on every emit,
/// so a row written into it would be erased by the engine's next tick. The
/// frontend merges these into the widget's view instead
/// (`app/lib/remote-upload/`). Payload:
/// `crate::sync::remote_upload::RemoteUploadProgress`.
pub const REMOTE_UPLOAD_PROGRESS: &str = "remote_upload_progress";
/// Emitted when an `InsufficientBalance` (HTTP 402) per-file failure
/// arrives at the bridge. Carries the latest `balance_cents` /
/// `required_cents` from the server response plus a running
/// `file_count` of 402'd files in the current cycle. The FE renders a
/// dedicated "Out of credits" banner — distinct from the generic
/// `hcfs_file_failed` per-file detail event so the banner can show a
/// "Top up" CTA and survive across multiple 402'd files without
/// flickering. State is owned by
/// `crate::sync::credits_exhausted::CreditsExhaustedState`.
pub const CREDITS_EXHAUSTED: &str = "hcfs_credits_exhausted";
/// Emitted when the per-drive first-reconcile retry budget is
/// exhausted (every attempt failed with either retryable or
/// terminal errors). Tells the frontend to surface a per-drive
/// "couldn't refresh upload dates" banner so the user knows the
/// "DATE UPLOADED" column may be sparse for this drive. Cleared
/// when the same drive next emits `ACTIVITY_UPDATED` (e.g. after a
/// successful sync cycle backfills the missing timestamps).
///
/// Payload is [`MetadataStalePayload`]: `{ label, reason }` where
/// `reason` is a short human-readable string. Distinct from the
/// per-cycle `SYNC_ERROR` channel because reconcile failure is a
/// metadata-only condition — the drive itself is still usable.
pub const METADATA_STALE: &str = "hcfs_metadata_stale";

/// Wire payload for [`METADATA_STALE`]. `label` is the drive's
/// stable label string; `reason` is for display only (the FE
/// renders it under the banner heading).
#[derive(Clone, Debug, serde::Serialize)]
pub struct MetadataStalePayload {
    pub label: String,
    pub reason: String,
}

/// Exact stringification of [`hcfs_client::sync::SyncError::Cancelled`].
///
/// The upstream library stringifies cancel results (both user-initiated — pause,
/// remove, logout teardown — and internal stall-watchdog self-cancels) through
/// the same `SyncError::Cancelled` variant before routing them into
/// `SyncEvent::SyncError`. The desktop bridge treats every error matching this
/// marker as non-user-actionable and silences it: cancels never produce
/// persisted notifications.
///
/// A regression test (`cancelled_marker_matches_upstream` in this module)
/// asserts the marker still matches after an `hcfs-client` bump — if the
/// upstream reword ever diverges, silencing breaks and cancels start creating
/// "Sync Failed" rows again.
pub const CANCELLED_MARKER: &str = "Operation cancelled by user";

/// Marker hcfs-client puts on a `SyncError` when a MEMBER drive's folder is
/// missing from a successfully-fetched remote listing — the drive was removed
/// or the member's access was revoked. A listing FETCH failure keeps its
/// original error, so a server outage can never read as a revocation.
///
/// Re-exported (never re-typed) beside [`CANCELLED_MARKER`]. The desktop
/// matches it by exact equality in `tauri_bridge::classify_sync_error`,
/// routing revocation into its dedicated terminal path
/// (`handle_shared_drive_revoked`: pause-shaped teardown without
/// `is_paused`, `DriveStatus::Error`, one gated notification) instead of
/// the flaky-endpoint counter (shared-drives Task 5).
/// `shared_drive_revoked_marker_is_pinned` freezes the exact wording an
/// upstream reword would silently break matching on.
pub use hcfs_client::engine::SHARED_DRIVE_REVOKED_MARKER;

#[cfg(test)]
mod tests {
    use super::*;

    /// The large-delete prompt reads these keys; a rename silently blanks the
    /// banner (there is no codegen across the IPC boundary).
    #[test]
    fn mass_delete_payloads_pin_their_wire_keys() {
        use hcfs_client::sync::{MassDeleteSide, RestoreRefusal};

        let hold = MassDeleteHoldPayload {
            label: "photos".into(),
            side: MassDeleteSide::Server.as_str(),
            state: crate::sync::mass_delete_hold::HoldPhase::Restoring.as_str(),
            count: 150,
            synced_count: 200,
            empty_root: true,
            can_restore: false,
            title: "t".into(),
            body: vec!["b".into()],
        };
        assert_eq!(
            serde_json::to_value(&hold).unwrap(),
            serde_json::json!({
                "label": "photos", "side": "server", "state": "restoring", "count": 150,
                "syncedCount": 200, "emptyRoot": true, "canRestore": false, "title": "t", "body": ["b"]
            })
        );

        let cleared = MassDeleteSidePayload {
            label: "photos".into(),
            side: "local",
        };
        assert_eq!(
            serde_json::to_value(&cleared).unwrap(),
            serde_json::json!({ "label": "photos", "side": "local" })
        );

        let restored = MassDeleteRestoredPayload {
            label: "photos".into(),
            side: "server",
            restored: 1,
            pending: 2,
            skipped: 3,
        };
        assert_eq!(
            serde_json::to_value(&restored).unwrap(),
            serde_json::json!({ "label": "photos", "side": "server", "restored": 1, "pending": 2, "skipped": 3 })
        );

        let refused = MassDeleteRestoreRefusedPayload::new("photos".into(), MassDeleteSide::Server, RestoreRefusal::InsufficientSpace { needed: 42 });
        assert_eq!(
            serde_json::to_value(&refused).unwrap(),
            serde_json::json!({ "label": "photos", "side": "server", "reason": "insufficient_space", "neededBytes": 42 })
        );
    }

    #[test]
    fn mass_delete_event_names_are_pinned() {
        assert_eq!(MASS_DELETE_HELD, "hcfs_mass_delete_held");
        assert_eq!(MASS_DELETE_HELD_NOTIFY, "hcfs_mass_delete_held_notify");
        assert_eq!(DRIVE_DISCONNECTED_NOTIFY, "hcfs_drive_disconnected_notify");
        assert_eq!(MASS_DELETE_CLEARED, "hcfs_mass_delete_cleared");
        assert_eq!(MASS_DELETE_RESTORED, "hcfs_mass_delete_restored");
        assert_eq!(MASS_DELETE_RESTORE_REFUSED, "hcfs_mass_delete_restore_refused");
    }

    /// The UI listens by this exact string to refresh the bell.
    #[test]
    fn cancelled_share_link_live_notify_name_is_pinned() {
        assert_eq!(CANCELLED_SHARE_LINK_LIVE_NOTIFY, "hcfs_cancelled_share_link_live_notify");
    }

    /// Catches upstream string drift when bumping the `hcfs-client` git rev.
    #[test]
    fn cancelled_marker_matches_upstream() {
        assert_eq!(hcfs_client::sync::SyncError::Cancelled.to_string(), CANCELLED_MARKER);
    }

    /// The revoked marker is a re-export, so it can't drift from upstream —
    /// but the DESKTOP's matching logic is written against this exact
    /// wording. Freeze it so an upstream reword fails this build loudly
    /// instead of silently un-matching the revocation path.
    #[test]
    fn shared_drive_revoked_marker_is_pinned() {
        assert_eq!(
            SHARED_DRIVE_REVOKED_MARKER, "Shared drive is no longer accessible (removed or access revoked)",
            "upstream reworded SHARED_DRIVE_REVOKED_MARKER — update every desktop match site"
        );
    }

    /// Same drift guard as the cancel marker: we recognise this failure by the
    /// string upstream produces, so an upstream reword must fail here rather
    /// than silently demote the row back to a scary red "Error".
    #[test]
    fn changed_while_uploading_marker_matches_upstream() {
        let upstream = hcfs_client::sync::SyncError::Encryption("File was modified during encryption".into()).to_string();
        assert_eq!(upstream, CHANGED_WHILE_UPLOADING_MARKER);
    }

    #[test]
    fn mid_upload_modification_is_carved_out_of_other() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let kind = K::Other(CHANGED_WHILE_UPLOADING_MARKER.to_string());
        assert!(
            matches!(FileFailureKindPayload::from(&kind), FileFailureKindPayload::ChangedWhileUploading),
            "a file that changed mid-upload must classify as its own retryable kind"
        );
    }

    #[test]
    fn unrelated_other_failures_stay_other() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let kind = K::Other("Encryption error: key derivation failed".to_string());
        assert!(
            matches!(FileFailureKindPayload::from(&kind), FileFailureKindPayload::Other { .. }),
            "only the mid-upload-modification, network-shaped, and local-gone messages may be carved out",
        );
    }

    /// H-080 / H-078: a file that existed at plan time and is gone at
    /// `open()` lands as upstream `Other` carrying the OS missing-file
    /// Display. That is self-resolving (the next cycle's plan will not
    /// include it) and must not paint the widget Failed-at-100%.
    #[test]
    fn local_io_missing_file_other_is_carved_out_as_gone() {
        use hcfs_client::engine::events::FileFailureKind as K;

        let messages = [
            "No such file or directory (os error 2)",
            "IO error: No such file or directory (os error 2)",
            "Failed to open ciphertext file: No such file or directory (os error 2)",
            "The system cannot find the file specified. (os error 2)",
            // Nested Display: the ENOENT sits behind an unrelated earlier code.
            "IO error: Permission denied (os error 13); cause: No such file or directory (os error 2)",
        ];
        for msg in messages {
            let payload = FileFailureKindPayload::from(&K::Other(msg.to_string()));
            assert!(
                matches!(payload, FileFailureKindPayload::Gone),
                "local-IO missing file must classify as Gone, got {payload:?} from {msg:?}"
            );
            assert!(
                payload.is_transient(),
                "a vanished local file retries (or drops out of the next plan) without the user"
            );
            let reason = payload.display_reason();
            assert_eq!(reason, GONE_DISPLAY_REASON);
            let lower = reason.to_lowercase();
            assert!(
                !lower.contains("connection"),
                "must not tell the user to check their connection: {reason}"
            );
            assert!(is_transient_reason(&reason), "authored Gone copy must round-trip as transient: {reason}");
        }
    }

    /// Remote `FileNotFound` and download HTTP 404 are a different failure:
    /// the server does not have the file. Mapping those to Gone would hide
    /// a real download miss behind "the local file vanished".
    #[test]
    fn remote_or_download_404_is_not_gone() {
        use hcfs_client::engine::events::FileFailureKind as K;

        let cases = [
            K::Other("File not found: deadbeef00112233".into()),
            // An outer error prefixes the inner Display, so the remote-miss
            // guard cannot be anchored to the start of the message.
            K::Other("Download failed: File not found: deadbeef00112233".into()),
            K::Other("Download failed: Server returned 404 Not Found: missing".into()),
            K::Other("Server returned 404 Not Found: no such object".into()),
            K::ServerError { status: 404 },
        ];
        for kind in cases {
            let payload = FileFailureKindPayload::from(&kind);
            assert!(
                !matches!(payload, FileFailureKindPayload::Gone),
                "remote/download 404 must not become Gone: {kind:?} → {payload:?}"
            );
        }
    }

    /// `(os error 2)` is ENOENT; `(os error 20)` is ENOTDIR. A prefix match
    /// on `os error 2` would swallow every two-digit code that starts with 2.
    #[test]
    fn os_error_20_is_not_gone() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let payload = FileFailureKindPayload::from(&K::Other("Not a directory (os error 20)".to_string()));
        assert!(
            matches!(payload, FileFailureKindPayload::Other { .. }),
            "only ENOENT (os error 2), not os error 20: {payload:?}"
        );
    }

    /// Upstream `Other` messages interpolate the failing path, so the file's
    /// own NAME reaches the classifier. A file called `enoent.log` must not
    /// launder a server 500 into a self-resolving Gone — matching a bare
    /// `ENOENT` token would do exactly that, which is why only phrasings the
    /// OS itself emits are accepted.
    #[test]
    fn a_path_containing_enoent_does_not_launder_a_server_error() {
        use hcfs_client::engine::events::FileFailureKind as K;

        for msg in [
            "Upload failed for logs/enoent.log: Server returned 500 Internal Server Error",
            "Failed to encrypt ENOENT/report.txt: unexpected end of input",
        ] {
            let payload = FileFailureKindPayload::from(&K::Other(msg.to_string()));
            assert!(
                matches!(payload, FileFailureKindPayload::Other { .. }),
                "a filename is not a diagnosis: {msg:?} → {payload:?}"
            );
            assert!(!payload.is_transient(), "and it must stay a red, user-visible failure: {msg:?}");
        }
    }

    /// The screenshot that motivated this: a reqwest send failure Display,
    /// nested under `SyncError::Network`'s `"Network error: …"` prefix, was
    /// reaching the widget as `Other` and rendering the origin URL.
    #[test]
    fn reqwest_send_failure_is_carved_out_of_other() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let msg = "Network error: error sending request for url \
                   (https://eu-central-1-arion.hippius.com/upload/session/abc/chunk/0)";
        assert!(
            matches!(FileFailureKindPayload::from(&K::Other(msg.to_string())), FileFailureKindPayload::Network),
            "reqwest's send-failure Display must classify as Network, not Other"
        );
    }

    /// hcfs's typed transport failure carries its cause chain. The user
    /// still gets Rust's copy, and the cause does not reach the wire.
    #[test]
    fn typed_network_failure_shows_rust_copy_not_its_cause() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let cause = "error sending request: client error (Connect): tcp connect error: Connection refused";
        let payload = FileFailureKindPayload::from(&K::Network { cause: cause.to_string() });

        assert!(matches!(payload, FileFailureKindPayload::Network), "{payload:?}");
        assert_eq!(payload.display_reason(), NETWORK_DISPLAY_REASON);
        assert!(payload.is_transient());
        let wire = serde_json::to_value(&payload).expect("serialize");
        assert_eq!(wire, serde_json::json!({ "kind": "network" }), "the cause stays off the wire");
    }

    /// Since hcfs #608 a transport error drops the URL and appends its cause
    /// chain. Wrapped in another variant's text (so without the leading
    /// `Network error:`), it must still read as a network failure.
    #[test]
    fn url_less_transport_shapes_are_carved_out_of_other() {
        use hcfs_client::engine::events::FileFailureKind as K;
        for msg in [
            "Upload failed: error sending request: client error (SendRequest): connection closed before message completed",
            "Download failed: error sending request: operation timed out",
        ] {
            let payload = FileFailureKindPayload::from(&K::Other(msg.to_string()));
            assert!(matches!(payload, FileFailureKindPayload::Network), "{msg:?} → {payload:?}");
        }
    }

    /// A file name or a local disk timeout is not a network failure: it must
    /// stay a red `Other`, not an amber "Couldn't reach the server".
    #[test]
    fn a_timeout_in_a_path_or_on_local_disk_is_not_network() {
        use hcfs_client::engine::events::FileFailureKind as K;
        for msg in [
            "Upload failed for notes/timed out.txt: Server returned 500 Internal Server Error",
            "Failed to write chunk: Operation timed out (os error 60)",
            "Upload failed for logs/error sending request.txt: Server returned 500 Internal Server Error",
        ] {
            let payload = FileFailureKindPayload::from(&K::Other(msg.to_string()));
            assert!(matches!(payload, FileFailureKindPayload::Other { .. }), "{msg:?} → {payload:?}");
            assert!(!payload.is_transient(), "{msg:?} must stay a red failure");
        }
    }

    #[test]
    fn bare_reqwest_url_display_is_carved_out_of_other() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let msg = "error sending request for url (https://eu-central-1-arion.hippius.com/health)";
        assert!(matches!(
            FileFailureKindPayload::from(&K::Other(msg.to_string())),
            FileFailureKindPayload::Network
        ));
    }

    #[test]
    fn changed_while_uploading_reads_as_transient_not_as_a_crypto_fault() {
        let reason = FileFailureKindPayload::ChangedWhileUploading.display_reason();
        assert!(
            !reason.to_lowercase().contains("encryption"),
            "the user-facing copy must not blame encryption — nothing is wrong with the crypto: {reason}"
        );
        assert!(
            reason.to_lowercase().contains("retry"),
            "the copy must tell the user it resolves itself: {reason}"
        );
    }

    #[test]
    fn transient_reason_round_trips_through_the_authored_string() {
        // The snapshot carries only the authored reason string, so the emit
        // path recognises a transient row by that string. Rust writes it and
        // Rust reads it — but if the two ever drift the widget silently loses
        // the amber "Retrying" tone, so pin the round trip.
        for kind in [
            FileFailureKindPayload::ChangedWhileUploading,
            FileFailureKindPayload::Network,
            FileFailureKindPayload::ServerError { status: 429 },
            FileFailureKindPayload::Gone,
        ] {
            let authored = kind.display_reason();
            assert!(is_transient_reason(&authored), "authored reason must be recognised: {authored}");
        }
    }

    #[test]
    fn other_failure_reasons_are_not_treated_as_transient() {
        for kind in [
            FileFailureKindPayload::ServerError { status: 500 },
            FileFailureKindPayload::InsufficientBalance {
                balance_cents: 0,
                required_cents: 100,
            },
            FileFailureKindPayload::Other {
                message: "disk full".to_string(),
            },
        ] {
            let reason = kind.display_reason();
            assert!(!is_transient_reason(&reason), "{reason} must not read as transient");
        }
    }

    #[test]
    fn mid_upload_change_and_network_are_treated_as_self_resolving() {
        // `is_transient` drives an amber "Retrying" badge instead of a red
        // "Error". Network is in because the next cycle resumes from cached
        // chunks — a 5xx or a credits failure still needs the user.
        assert!(FileFailureKindPayload::ChangedWhileUploading.is_transient());
        assert!(FileFailureKindPayload::Network.is_transient());
        assert!(FileFailureKindPayload::Gone.is_transient());
        assert!(
            FileFailureKindPayload::ServerError { status: 429 }.is_transient(),
            "session-limit 429 is retried next cycle"
        );
        for kind in [
            FileFailureKindPayload::ServerError { status: 500 },
            FileFailureKindPayload::InsufficientBalance {
                balance_cents: 0,
                required_cents: 100,
            },
            FileFailureKindPayload::Other {
                message: "disk full".to_string(),
            },
            // The strongest case in this list: hcfs QUARANTINES an
            // undecryptable file after two attempts on the same revision and
            // stops fetching it. An amber "Retrying" badge would sit there
            // forever on a file nothing is retrying. `is_transient` gets this
            // right today only via its `_ => false` fallback, so pin it —
            // adding the variant to the true-arm is an easy mistake to make
            // when the copy reads like the other terminal kinds.
            FileFailureKindPayload::Undecryptable,
        ] {
            assert!(!kind.is_transient(), "{kind:?} must not be presented as self-resolving");
        }

        assert!(
            !is_transient_reason(&FileFailureKindPayload::Undecryptable.display_reason()),
            "the authored copy must not round-trip as transient either — \
             `fixup_stalled_completion` dispatches on the STRING"
        );
    }

    #[test]
    fn display_reason_insufficient_balance_formats_cents_as_dollars() {
        // 12¢ / 100¢ → "$0.12" / "$1.00"; integer math, no float rounding.
        let kind = FileFailureKindPayload::InsufficientBalance {
            balance_cents: 12,
            required_cents: 100,
        };
        assert_eq!(kind.display_reason(), "Not enough account balance. Needs $1.00, you have $0.12.");
    }

    /// `QuotaDenied` arrived with the hcfs bump to e66b58f, alongside
    /// `InsufficientBalance` rather than widening it. `FileFailureKind` is
    /// `#[non_exhaustive]`, so the desktop compiled unchanged and the new
    /// variant fell into the wildcard arm that renders `{other:?}` — putting
    /// the literal Rust debug string `QuotaDenied { error: "zero_balance" }`
    /// into the Drive table, Recent Files, the tray and the persisted
    /// failure row. `zero_balance` is a live production body.
    ///
    /// Mapped to `ServerError { status: 402 }` with storage-full copy — not
    /// the credits `InsufficientBalance` path, and never the raw debug string.
    #[test]
    fn upstream_quota_denied_reads_as_a_402_not_a_debug_string() {
        use hcfs_client::engine::events::FileFailureKind as K;

        for body in ["zero_balance", "drive_quota_exceeded", "drive_not_entitled", ""] {
            let kind = K::QuotaDenied { error: body.to_string() };
            let payload = FileFailureKindPayload::from(&kind);
            assert!(
                matches!(payload, FileFailureKindPayload::ServerError { status: 402 }),
                "QuotaDenied({body:?}) must not fall through to the debug-string wildcard, got {payload:?}"
            );
            let reason = payload.display_reason();
            assert_eq!(reason, QUOTA_DENIED_DISPLAY_REASON);
            assert!(
                !reason.contains("QuotaDenied") && !reason.contains("402"),
                "raw variant / status must never reach the user: {reason}"
            );
            assert!(!reason.to_lowercase().contains("try again"), "retry copy is wrong for quota: {reason}");
        }
    }

    #[test]
    fn display_reason_402_is_storage_full_not_try_again() {
        let kind = FileFailureKindPayload::ServerError { status: 402 };
        assert_eq!(kind.display_reason(), QUOTA_DENIED_DISPLAY_REASON);
        assert!(!kind.is_transient());
    }

    /// `Decryption` arrived with the hcfs bump to 02191cc, for the same
    /// structural reason `QuotaDenied` did: `FileFailureKind` is
    /// `#[non_exhaustive]`, so the desktop compiled unchanged and the new
    /// variant fell into the wildcard. This time the wildcard is hardened, so
    /// the cost was not a debug string — it was the generic "Sync failed.
    /// Please try again." on the ONE failure class that never resolves by
    /// trying again. hcfs quarantines the file after two attempts on the same
    /// revision and stops fetching it, so that copy tells a user to wait for
    /// something that will not happen.
    #[test]
    fn upstream_decryption_gets_its_own_copy_not_the_generic_retry_line() {
        use hcfs_client::engine::events::FileFailureKind as K;

        let kind = K::Decryption {
            error: "Chunk 0 decryption failed: aead::Error".to_string(),
        };
        let payload = FileFailureKindPayload::from(&kind);

        assert!(
            matches!(payload, FileFailureKindPayload::Undecryptable),
            "Decryption must map to its own payload, not the wildcard; got {payload:?}"
        );

        let reason = payload.display_reason();
        assert_eq!(reason, "Can't be decrypted on this device. Upload it again or remove it.",);
        assert!(
            !reason.contains("retry") && !reason.contains("try again"),
            "this failure does NOT resolve itself — promising a retry sends \
             the user to wait on a file hcfs has already given up on: {reason}"
        );
        assert!(
            !reason.contains("aead") && !reason.contains("Chunk"),
            "the upstream crypto detail must not reach the user: {reason}"
        );
    }

    #[test]
    fn display_reason_server_error_includes_status() {
        let kind = FileFailureKindPayload::ServerError { status: 500 };
        assert_eq!(kind.display_reason(), "Server error (500). Please try again.");
    }

    #[test]
    fn session_limit_429_is_amber_retry_copy() {
        let kind = FileFailureKindPayload::ServerError { status: 429 };
        assert_eq!(kind.display_reason(), SESSION_LIMIT_DISPLAY_REASON);
        assert!(kind.is_transient());
        assert!(is_transient_reason(&kind.display_reason()));
        assert!(
            !kind.display_reason().to_lowercase().contains("device"),
            "desktop-only can trip the cap; do not blame other devices"
        );
    }

    #[test]
    fn bare_session_limit_other_is_rewritten_as_retry_copy() {
        // Today's hcfs-client pin stringifies 429 as this bare sentence,
        // classified Other. Keep the rewrite so a pin bump is not required
        // for the widget to stop showing the raw server sentence.
        use hcfs_client::engine::events::FileFailureKind as K;
        let payload = FileFailureKindPayload::from(&K::Other(SESSION_LIMIT_MARKER.to_string()));
        assert!(
            matches!(payload, FileFailureKindPayload::Other { .. }),
            "no new IPC variant — rewrite at display time"
        );
        assert_eq!(payload.display_reason(), SESSION_LIMIT_DISPLAY_REASON);
        assert!(payload.is_transient());
    }

    #[test]
    fn prefixed_session_limit_other_is_rewritten_as_retry_copy() {
        use hcfs_client::engine::events::FileFailureKind as K;
        let msg = "Upload failed: Server returned 429 Too Many Requests: \
                   Too many active upload sessions";
        let payload = FileFailureKindPayload::from(&K::Other(msg.to_string()));
        assert_eq!(payload.display_reason(), SESSION_LIMIT_DISPLAY_REASON);
        assert!(payload.is_transient());
    }

    #[test]
    fn authored_network_copy_is_not_itself_network_shaped() {
        // If the user-facing line ever starts with `Network error:`, the
        // classifier would treat our own copy as an upstream raw error.
        assert!(
            !is_network_shaped(NETWORK_DISPLAY_REASON),
            "authored copy collided with the upstream-shape detector: {NETWORK_DISPLAY_REASON}"
        );
    }

    #[test]
    fn display_reason_network_does_not_blame_the_users_connection() {
        let reason = FileFailureKindPayload::Network.display_reason();
        assert_eq!(reason, NETWORK_DISPLAY_REASON);
        assert!(
            reason.to_lowercase().contains("retry"),
            "the copy must tell the user it resolves itself: {reason}"
        );
        assert!(
            !reason.to_lowercase().contains("connection"),
            "origin/edge resets look like 'no wifi' in reqwest — do not send the user hunting their router: {reason}"
        );
        assert!(!reason.contains("http"), "must never render the origin URL: {reason}");
    }

    #[test]
    fn other_display_reason_rewrites_a_raw_reqwest_url() {
        // Belt-and-suspenders: even if `From` is skipped and `Other` is
        // constructed with the raw Display, the widget string must not
        // contain the URL.
        let kind = FileFailureKindPayload::Other {
            message: "Network error: error sending request for url \
                      (https://eu-central-1-arion.hippius.com/upload/session/abc/chunk/0)"
                .to_string(),
        };
        let reason = kind.display_reason();
        assert_eq!(reason, NETWORK_DISPLAY_REASON);
        assert!(!reason.contains("eu-central-1"), "leaked origin host: {reason}");
        assert!(!reason.contains("http"), "leaked URL: {reason}");
    }

    /// hcfs refuses a file it will not sync as things stand (a case/Unicode
    /// path collision, an unreadable local file, no room on disk for the
    /// download) and reports the refusal ONCE per revision. Its message is
    /// written for engineers; Rust maps each typed refusal to copy a
    /// non-engineer can act on, and hcfs's text stays in the logs.
    #[test]
    fn upstream_refusals_get_rust_authored_copy() {
        use hcfs_client::engine::events::FileFailureKind;
        use hcfs_client::sync::SyncError;

        let errors = [
            SyncError::PathCollision {
                path: "Photos/Beach.JPG".to_string(),
            },
            SyncError::LocalUnreadable("permission denied or I/O error".to_string()),
            SyncError::InsufficientDiskSpace {
                needed: 5 * 1024 * 1024 * 1024,
                available: 1024 * 1024,
            },
        ];
        for error in errors {
            let (kind, status) = FileFailureKind::classify(&error);
            assert_eq!(status, None, "a refusal is local; no HTTP status");

            let payload = FileFailureKindPayload::from(&kind);
            let wire = serde_json::to_value(&payload).expect("serialize");
            assert_eq!(wire["kind"], "refused", "{error:?} must reach the FE as a refusal");

            let reason = payload.display_reason();
            assert_eq!(wire["reason"], reason.as_str(), "the persisted reason is the copy shown");
            assert_ne!(reason, error.to_string(), "hcfs's own words stay in the logs");
            assert!(!reason.starts_with("Not synced:"), "{reason}");
            assert!(!payload.is_transient(), "a refusal never resolves itself: {reason}");
            assert!(!is_transient_reason(&reason));
            let lower = reason.to_lowercase();
            assert!(!lower.contains("retry") && !lower.contains("try again"), "{reason}");
        }
    }

    #[test]
    fn each_refusal_says_what_to_do() {
        use hcfs_client::engine::events::FileFailureKind;
        use hcfs_client::sync::SyncError;

        let copy = |error: SyncError| FileFailureKindPayload::from(&FileFailureKind::classify(&error).0).display_reason();

        let collision = copy(SyncError::PathCollision {
            path: "Photos/Beach.JPG".to_string(),
        });
        assert!(collision.contains("“Beach.JPG”"), "names the file: {collision}");
        assert!(collision.contains("Rename one of them"), "{collision}");
        assert!(!collision.contains("Unicode"), "no engineering terms: {collision}");

        let unreadable = copy(SyncError::LocalUnreadable("Permission denied (os error 13)".to_string()));
        assert!(unreadable.contains("couldn't read this file"), "{unreadable}");
        assert!(!unreadable.contains("os error"), "{unreadable}");

        let disk = copy(SyncError::InsufficientDiskSpace {
            needed: 5 * 1024 * 1024 * 1024,
            available: 1024 * 1024,
        });
        assert!(disk.contains("Free up space"), "{disk}");
        assert!(!disk.contains("GiB"), "{disk}");
    }

    /// The server's recording refusals (a 403 with hcfs-server's code, typed
    /// `RecordingLimit` by hcfs) reach the FE as their own kind with copy
    /// that names the limit and the way past it. They used to fall into the
    /// wildcard arm and read "Sync failed. Please try again.".
    #[test]
    fn a_recording_refused_by_the_free_plan_says_why() {
        use hcfs_client::engine::events::FileFailureKind;
        use hcfs_client::sync::SyncError;

        let refused = |code: &str| SyncError::Http {
            status: 403,
            code: Some(code.to_string()),
            message: "refused".to_string(),
        };
        for (code, copy) in [
            ("recording_limit_reached", recording_limit_reached_copy()),
            ("recording_too_long", recording_too_long_copy()),
        ] {
            let (kind, status) = FileFailureKind::classify(&refused(code));
            assert_eq!(status, Some(403), "{code}");

            let payload = FileFailureKindPayload::from(&kind);
            let wire = serde_json::to_value(&payload).expect("serialize");
            assert_eq!(wire["kind"], "recordingLimit", "{code}");
            assert_eq!(wire["reason"], copy.as_str(), "the persisted reason is the copy shown");
            assert_eq!(payload.display_reason(), copy);
            assert!(copy.contains("Upgrade"), "{copy}");
            assert!(!payload.is_transient(), "only an upgrade or a deletion lifts it: {copy}");
            assert!(!is_transient_reason(&copy));
        }

        assert!(recording_limit_reached_copy().contains("25 free recordings"));
        assert!(recording_too_long_copy().contains("5 minutes"));
        // Another 403 is not a recording refusal.
        let (other, _) = FileFailureKind::classify(&refused("forbidden"));
        assert!(matches!(
            FileFailureKindPayload::from(&other),
            FileFailureKindPayload::ServerError { status: 403 }
        ));
    }

    #[test]
    fn a_blank_recording_limit_reason_falls_back_to_upgrade_copy() {
        let blank = FileFailureKindPayload::RecordingLimit { reason: " ".to_string() };
        assert_eq!(blank.display_reason(), RECORDING_LIMIT_FALLBACK_REASON);
        let unknown = FileFailureKindPayload::from(&hcfs_client::engine::events::FileFailureKind::RecordingLimit {
            code: "recording_something_new".to_string(),
        });
        assert_eq!(unknown.display_reason(), RECORDING_LIMIT_FALLBACK_REASON);
    }

    /// A refusal hcfs adds later, whose text this build does not know, still
    /// reads as a refusal the user must act on, never as hcfs's own words.
    #[test]
    fn an_unknown_refusal_gets_the_fallback_copy() {
        use hcfs_client::engine::events::FileFailureKind;

        let kind = FileFailureKind::Refused {
            reason: "Not synced: some future reason".to_string(),
        };
        assert_eq!(FileFailureKindPayload::from(&kind).display_reason(), REFUSED_FALLBACK_REASON);
    }

    #[test]
    fn a_blank_refusal_reason_falls_back_to_non_retry_copy() {
        let blank = FileFailureKindPayload::Refused { reason: "  ".to_string() };
        assert_eq!(blank.display_reason(), REFUSED_FALLBACK_REASON);
        let lower = REFUSED_FALLBACK_REASON.to_lowercase();
        assert!(!lower.contains("retry") && !lower.contains("try again"), "{REFUSED_FALLBACK_REASON}");
    }

    /// The FE tells an unmounted drive from a generic failure by `kind`,
    /// never by matching the copy.
    #[test]
    fn sync_error_kind_wire_strings_are_pinned() {
        assert_eq!(serde_json::to_value(SyncErrorKind::Generic).unwrap(), "generic");
        assert_eq!(serde_json::to_value(SyncErrorKind::RootNotMounted).unwrap(), "rootNotMounted");
        assert_eq!(serde_json::to_value(SyncErrorKind::EmptyRemote).unwrap(), "emptyRemote");
    }

    #[test]
    fn suspicious_empty_remote_is_recognised_with_its_count() {
        use hcfs_client::sync::SyncError;

        for count in [1, 12, 1_234_567] {
            let error = SyncError::SuspiciousEmptyRemote { synced_count: count }.to_string();
            assert_eq!(suspicious_empty_remote_count(&error), Some(count), "{error}");
        }
    }

    #[test]
    fn other_errors_are_not_read_as_an_empty_remote() {
        use hcfs_client::sync::SyncError;

        let real = SyncError::SuspiciousEmptyRemote { synced_count: 12 }.to_string();
        for error in [
            format!("Sync failed: {real}"),
            format!("{real} (retrying)"),
            real.replace("12", "twelve"),
            real.replace("12", ""),
            real.replace("12", "-1"),
            SyncError::RootNotMounted { path: String::new() }.to_string(),
            String::new(),
        ] {
            assert_eq!(suspicious_empty_remote_count(&error), None, "{error}");
        }
    }

    #[test]
    fn empty_remote_payload_pins_its_wire_keys() {
        let payload = EmptyRemotePayload {
            label: "photos".into(),
            synced_count: 12,
            can_confirm: false,
            title: "t".into(),
            body: vec!["b".into()],
        };
        assert_eq!(
            serde_json::to_value(&payload).unwrap(),
            serde_json::json!({ "label": "photos", "syncedCount": 12, "canConfirm": false, "title": "t", "body": ["b"] })
        );
        assert_eq!(EMPTY_REMOTE_HELD, "hcfs_empty_remote_held");
        assert_eq!(EMPTY_REMOTE_NOTIFY, "hcfs_empty_remote_notify");
        assert_eq!(EMPTY_REMOTE_CLEARED, "hcfs_empty_remote_cleared");
    }

    #[test]
    fn empty_remote_copy_says_nothing_was_deleted() {
        assert!(EMPTY_REMOTE_MESSAGE.contains("Nothing was deleted"));
        let lower = EMPTY_REMOTE_MESSAGE.to_lowercase();
        assert!(!lower.contains("suspicious") && !lower.contains("connection"), "{EMPTY_REMOTE_MESSAGE}");
    }

    #[test]
    fn root_not_mounted_copy_says_reconnect_and_nothing_synced() {
        assert_eq!(
            ROOT_NOT_MOUNTED_MESSAGE,
            "Your Hippius folder looks disconnected. Reconnect the disk; nothing was synced."
        );
    }

    #[test]
    fn display_reason_other_uses_message_or_falls_back_when_blank() {
        let with_msg = FileFailureKindPayload::Other {
            message: "  disk full  ".to_string(),
        };
        assert_eq!(with_msg.display_reason(), "disk full", "trims and uses the message");

        let blank = FileFailureKindPayload::Other { message: "   ".to_string() };
        assert_eq!(
            blank.display_reason(),
            "Sync failed. Please try again.",
            "blank message falls back to a generic line, never an empty reason"
        );
    }

    /// IPC wire-contract guard (Layer 0): pin the foreign `FileAction` wire
    /// strings the `hcfs_sync_completed` payload carries.
    ///
    /// `SyncedFileDetail.action` forwards hcfs-client's `FileAction` verbatim;
    /// its upstream `#[serde(rename_all = "snake_case")]` (verified at
    /// `hcfs-client/src/engine/progress/state.rs`) is the contract the FE
    /// `FileAction` union (`app/lib/types/syncSnapshot.ts`) switches on. A
    /// foreign rename — e.g. hcfs flipping to `camelCase` — would still compile
    /// here but silently break the FE's action dispatch; pinning the strings
    /// turns that into a failing test. (The enum also has `Encrypt`/`Decrypt`,
    /// but only these four reach a completed-cycle detail row.)
    #[test]
    fn synced_file_detail_pins_file_action_wire_strings() {
        use hcfs_client::engine::progress::state::FileAction;

        let cases = [
            (FileAction::Upload, "upload"),
            (FileAction::Download, "download"),
            (FileAction::LocalDelete, "local_delete"),
            (FileAction::RemoteDelete, "remote_delete"),
        ];
        for (action, wire) in cases {
            let detail = SyncedFileDetail {
                file_name: "f.txt".to_string(),
                total_bytes: 1,
                action,
                trashed: false,
            };
            let json = serde_json::to_value(&detail).expect("serialize SyncedFileDetail");
            assert_eq!(json["action"], wire, "FileAction wire string drifted (expected {wire})");

            // The desktop-owned envelope keys must stay camelCase.
            let mut keys: Vec<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
            keys.sort_unstable();
            assert_eq!(keys, ["action", "fileName", "totalBytes"], "SyncedFileDetail key set drifted");
        }
    }

    /// A remote delete that went to Trash carries `trashed: true`, which the
    /// notification's file list reads; one that did not carries no key.
    #[test]
    fn trashed_deletes_are_marked_only_when_the_whole_cycle_went_to_trash() {
        use hcfs_client::engine::progress::state::FileAction;
        let rows = || {
            vec![
                SyncedFileDetail {
                    file_name: "a.txt".into(),
                    total_bytes: 1,
                    action: FileAction::RemoteDelete,
                    trashed: false,
                },
                SyncedFileDetail {
                    file_name: "b.txt".into(),
                    total_bytes: 1,
                    action: FileAction::LocalDelete,
                    trashed: false,
                },
                SyncedFileDetail {
                    file_name: "c.txt".into(),
                    total_bytes: 1,
                    action: FileAction::Upload,
                    trashed: false,
                },
            ]
        };
        let trashed = |files: &[SyncedFileDetail]| files.iter().map(|f| f.trashed).collect::<Vec<_>>();

        let mut all = rows();
        mark_trashed_deletes(&mut all, 1, 1);
        assert_eq!(trashed(&all), [true, false, false], "only the remote delete went to Trash");
        let json = serde_json::to_value(&all).expect("serialize");
        assert_eq!(json[0]["trashed"], true);
        assert!(json[1].get("trashed").is_none(), "an unmarked row carries no key");

        for (deleted, moved) in [(1, 0), (3, 2)] {
            let mut files = rows();
            mark_trashed_deletes(&mut files, deleted, moved);
            assert_eq!(trashed(&files), [false, false, false], "{moved} of {deleted} is not every delete");
        }
    }

    /// IPC wire-contract guard (Layer 0): pin the foreign `StagedChanges` keys
    /// the `hcfs_conflicts_pending` payload nests under `staged`.
    ///
    /// `ConflictsPendingPayload.staged` forwards hcfs-client's `StagedChanges`
    /// verbatim (no upstream `rename_all` → snake_case keys, verified at
    /// `hcfs-client/src/engine/manager.rs`). The explicit struct literal below
    /// ALSO fails to compile if hcfs adds or removes a `StagedChanges` field,
    /// so this guards the field set at compile time and the wire keys at run
    /// time — both of which the FE conflict-review UI depends on.
    #[test]
    fn conflicts_pending_pins_staged_changes_wire_keys() {
        use hcfs_client::engine::manager::StagedChanges;

        let payload = ConflictsPendingPayload {
            label: "drive".to_string(),
            staged: StagedChanges {
                uploads: Vec::new(),
                downloads: Vec::new(),
                local_deletes: Vec::new(),
                remote_deletes: Vec::new(),
                conflicts: Vec::new(),
                unchanged_count: 0,
            },
        };
        let json = serde_json::to_value(&payload).expect("serialize ConflictsPendingPayload");

        let mut top: Vec<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
        top.sort_unstable();
        assert_eq!(top, ["label", "staged"], "ConflictsPendingPayload top-level keys drifted");

        let mut staged: Vec<&str> = json["staged"].as_object().expect("staged object").keys().map(String::as_str).collect();
        staged.sort_unstable();
        assert_eq!(
            staged,
            ["conflicts", "downloads", "local_deletes", "remote_deletes", "unchanged_count", "uploads"],
            "StagedChanges wire keys drifted — an hcfs-client bump changed the conflict manifest shape"
        );
    }

    /// Serialize `payload` and return its top-level JSON keys as an
    /// order-independent set, so a wire-contract assertion can't be defeated
    /// by transcribing the expected list in the wrong order.
    fn keyset<T: serde::Serialize>(payload: T) -> std::collections::BTreeSet<String> {
        let value = serde_json::to_value(&payload).expect("payload serializes to JSON");
        value.as_object().expect("payload is a JSON object").keys().cloned().collect()
    }

    fn expect_keys(keys: &[&str]) -> std::collections::BTreeSet<String> {
        keys.iter().map(|key| (*key).to_string()).collect()
    }

    /// IPC wire-contract guard (Layer 0): pin the top-level JSON key set of
    /// every desktop-owned Tauri event payload in this module. Together with
    /// the foreign-type guards (snapshot / FileAction / StagedChanges) this
    /// covers the full IPC event surface — a field add/remove/rename here
    /// changes the JSON the matching FE listener reads, and pinning the key
    /// sets turns that into a failing `cargo test`. Each `#[serde(rename)]` /
    /// `rename_all = "camelCase"` choice is part of the contract and is
    /// asserted in its post-rename wire form. Change a shape ON PURPOSE → update
    /// the FE listener type in the same change, then this list.
    // One cohesive list of wire-shape assertions: every desktop event payload
    // pinned in one place, so a reader sees the whole contract at once.
    // Splitting it by payload would scatter the contract across functions for
    // no benefit, and reflowing during the rustfmt pass is what pushed it past
    // the limit.
    #[allow(clippy::too_many_lines, reason = "one contract, deliberately asserted in one place")]
    #[test]
    fn desktop_event_payload_key_sets_are_pinned() {
        use crate::sync::drive_status::DriveStatus;

        // `localDeletes`/`uploadFiles`/... are explicit per-field renames; the
        // PlanReady and Started payloads deliberately share this exact shape.
        let plan_keys = [
            "label",
            "uploads",
            "downloads",
            "localDeletes",
            "remoteDeletes",
            "uploadFiles",
            "downloadFiles",
            "localDeleteFiles",
            "remoteDeleteFiles",
        ];
        let plan_ready = SyncPlanReadyPayload {
            label: "d".to_string(),
            uploads: 0,
            downloads: 0,
            local_deletes: 0,
            remote_deletes: 0,
            upload_files: Vec::new(),
            download_files: Vec::new(),
            local_delete_files: Vec::new(),
            remote_delete_files: Vec::new(),
        };
        let started = SyncStartedPayload {
            label: "d".to_string(),
            uploads: 0,
            downloads: 0,
            local_deletes: 0,
            remote_deletes: 0,
            upload_files: Vec::new(),
            download_files: Vec::new(),
            local_delete_files: Vec::new(),
            remote_delete_files: Vec::new(),
        };

        assert_eq!(
            keyset(MetadataStalePayload {
                label: "d".to_string(),
                reason: "r".to_string()
            }),
            expect_keys(&["label", "reason"]),
            "MetadataStalePayload"
        );
        assert_eq!(keyset(LabelPayload { label: "d".to_string() }), expect_keys(&["label"]), "LabelPayload");
        assert_eq!(
            keyset(AuthRequiredPayload { error: "e".to_string() }),
            expect_keys(&["error"]),
            "AuthRequiredPayload"
        );
        assert_eq!(
            keyset(SyncResetPayload {
                account_id: "a".to_string(),
                message: "m".to_string()
            }),
            expect_keys(&["account_id", "message"]),
            "SyncResetPayload"
        );
        assert_eq!(
            keyset(SyncErrorPayload {
                label: "d".to_string(),
                error: "e".to_string(),
                retry_in_secs: 0,
                consecutive_failures: 0,
                kind: SyncErrorKind::Generic,
            }),
            expect_keys(&["label", "error", "retry_in_secs", "consecutive_failures", "kind"]),
            "SyncErrorPayload"
        );
        assert_eq!(
            keyset(SyncCompletedPayload {
                label: "d".to_string(),
                files_uploaded: 0,
                files_downloaded: 0,
                files_deleted_locally: 0,
                files_deleted_remotely: 0,
                files_trashed_remotely: 0,
                conflicts_resolved: 0,
                conflicts_skipped: 0,
                files: Vec::new(),
            }),
            expect_keys(&[
                "label",
                "files_uploaded",
                "files_downloaded",
                "files_deleted_locally",
                "files_deleted_remotely",
                "files_trashed_remotely",
                "conflicts_resolved",
                "conflicts_skipped",
                "files",
            ]),
            "SyncCompletedPayload"
        );
        assert_eq!(keyset(plan_ready), expect_keys(&plan_keys), "SyncPlanReadyPayload");
        assert_eq!(keyset(started), expect_keys(&plan_keys), "SyncStartedPayload (must match PlanReady)");
        assert_eq!(
            keyset(FilesFailedRepeatedlyPayload { files: Vec::new() }),
            expect_keys(&["files"]),
            "FilesFailedRepeatedlyPayload"
        );
        assert_eq!(
            keyset(FileFailedPayload {
                label: "d".to_string(),
                path: "p".to_string(),
                file_id: "id".to_string(),
                kind: FileFailureKindPayload::Network,
                http_status: None,
            }),
            expect_keys(&["label", "path", "fileId", "kind", "httpStatus"]),
            "FileFailedPayload"
        );
        assert_eq!(
            keyset(CreditsExhaustedPayload {
                label: "d".to_string(),
                balance_cents: 0,
                required_cents: 0,
                file_count: 0
            }),
            expect_keys(&["label", "balanceCents", "requiredCents", "fileCount"]),
            "CreditsExhaustedPayload"
        );
        assert_eq!(
            keyset(DriveStatusChangedPayload {
                label: "d".to_string(),
                folder_name: "Hippius".to_string(),
                path: "/p".to_string(),
                status: DriveStatus::Active,
            }),
            expect_keys(&["label", "folderName", "path", "status"]),
            "DriveStatusChangedPayload"
        );
    }

    /// IPC wire-contract guard (Layer 0): pin the tagged-union wire shape of
    /// `FileFailureKindPayload` — `{"kind": "...", ...}` internally tagged by
    /// `kind`. The FE switches on `kind` and reads the camelCase per-variant
    /// fields, so both the discriminant strings AND the field names are the
    /// contract (the module doc comment specifies this exact shape).
    #[test]
    fn file_failure_kind_payload_pins_tagged_wire_shape() {
        let insufficient = serde_json::to_value(FileFailureKindPayload::InsufficientBalance {
            balance_cents: 12,
            required_cents: 100,
        })
        .expect("serialize");
        assert_eq!(insufficient["kind"], "insufficientBalance");
        assert_eq!(insufficient["balanceCents"], 12);
        assert_eq!(insufficient["requiredCents"], 100);

        let server = serde_json::to_value(FileFailureKindPayload::ServerError { status: 500 }).expect("serialize");
        assert_eq!(server["kind"], "serverError");
        assert_eq!(server["status"], 500);

        let network = serde_json::to_value(FileFailureKindPayload::Network).expect("serialize");
        assert_eq!(network["kind"], "network");
        assert_eq!(network.as_object().expect("object").len(), 1, "Network carries only the discriminant");

        let gone = serde_json::to_value(FileFailureKindPayload::Gone).expect("serialize");
        assert_eq!(gone["kind"], "gone");
        assert_eq!(gone.as_object().expect("object").len(), 1, "Gone carries only the discriminant");

        let other = serde_json::to_value(FileFailureKindPayload::Other { message: "x".to_string() }).expect("serialize");
        assert_eq!(other["kind"], "other");
        assert_eq!(other["message"], "x");
    }

    /// IPC wire-contract guard (Layer 0): pin `DriveStatus`'s tagged wire shape
    /// (`{"kind": "active" | "paused" | "error", ...}`), nested under
    /// `DriveStatusChangedPayload.status` and also returned by
    /// `get_all_drive_statuses`. The FE's per-drive status map keys off `kind`.
    #[test]
    fn drive_status_pins_tagged_wire_shape() {
        use crate::sync::drive_status::DriveStatus;

        assert_eq!(serde_json::to_value(DriveStatus::Active).expect("serialize")["kind"], "active");
        assert_eq!(serde_json::to_value(DriveStatus::Paused).expect("serialize")["kind"], "paused");

        let error = serde_json::to_value(DriveStatus::Error { message: "boom".to_string() }).expect("serialize");
        assert_eq!(error["kind"], "error");
        assert_eq!(error["message"], "boom");
    }
}

// ── Payload structs for direct Tauri emission ──────────────────────────
// Used by lifecycle.rs (progress callbacks) and control.rs (manual sync).
// The library's SyncEvent enum handles most events, but these are needed
// for desktop-specific code paths that emit directly.

use hcfs_client::engine::manager::StagedChanges;
use serde::Serialize;

/// Minimal payload carrying only a drive label.
#[derive(Serialize, Clone)]
pub struct LabelPayload {
    pub label: String,
}

/// A drive's mass-delete hold, for the [`MASS_DELETE_HELD`] event and for
/// `get_mass_delete_holds` hydration (one shape, so the banner reads both).
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassDeleteHoldPayload {
    /// The drive label.
    pub label: String,
    /// `"server"` (files missing here) or `"local"` (missing from Hippius).
    pub side: &'static str,
    /// `"held"` (waiting for the user) or `"restoring"`.
    pub state: &'static str,
    /// Files the hold covers: the count the commands must be called with.
    pub count: usize,
    /// The synced baseline the count was measured against.
    pub synced_count: usize,
    /// The drive folder has no visible entries (server side only).
    pub empty_root: bool,
    /// False for a local-side hold on a shared drive this account is a
    /// member of: hcfs refuses that restore, so the prompt hides it.
    pub can_restore: bool,
    /// The banner's title, written by Rust: the same words the persisted
    /// notification opens with (`mass_delete_hold::hold_text`).
    pub title: String,
    /// The banner's lines under the title, written by Rust.
    pub body: Vec<String>,
}

impl From<&crate::sync::mass_delete_hold::LabeledHold> for MassDeleteHoldPayload {
    fn from(hold: &crate::sync::mass_delete_hold::LabeledHold) -> Self {
        let text = crate::sync::mass_delete_hold::hold_text(&hold.label, hold.side, hold.entry, hold.can_restore);
        Self {
            label: hold.label.clone(),
            side: hold.side.as_str(),
            state: hold.entry.phase.as_str(),
            count: hold.entry.count,
            synced_count: hold.entry.synced_count,
            empty_root: hold.entry.empty_root,
            can_restore: hold.can_restore,
            title: text.title,
            body: text.body,
        }
    }
}

/// A drive whose empty server listing hcfs is refusing, for the
/// [`EMPTY_REMOTE_HELD`] event and for `get_empty_remote_drives` hydration
/// (one shape, so the banner reads both).
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmptyRemotePayload {
    /// The drive label.
    pub label: String,
    /// How many synced files this device still has for the drive.
    pub synced_count: usize,
    /// Whether this account may confirm the drive is empty: false on a
    /// shared drive this account is a member of, where hcfs refuses it.
    pub can_confirm: bool,
    /// The banner's title, written by Rust: the same words the persisted
    /// notification opens with (`empty_remote::empty_remote_text`).
    pub title: String,
    /// The banner's lines under the title, written by Rust.
    pub body: Vec<String>,
}

impl EmptyRemotePayload {
    /// The payload for `label`'s prompt.
    #[must_use]
    pub fn new(label: &str, entry: crate::sync::empty_remote::EmptyRemoteEntry) -> Self {
        let text = crate::sync::empty_remote::empty_remote_text(label, entry);
        Self {
            label: label.to_string(),
            synced_count: entry.synced_count,
            can_confirm: entry.can_confirm,
            title: text.title,
            body: text.body,
        }
    }
}

/// [`MASS_DELETE_CLEARED`]: which side's hold ended.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassDeleteSidePayload {
    /// The drive label.
    pub label: String,
    /// `"server"` or `"local"`.
    pub side: &'static str,
}

/// [`MASS_DELETE_RESTORED`]: what a cycle put back.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassDeleteRestoredPayload {
    /// The drive label.
    pub label: String,
    /// `"server"` or `"local"`.
    pub side: &'static str,
    /// Files back and in sync.
    pub restored: usize,
    /// Files whose transfer started but did not finish; later cycles go on.
    pub pending: usize,
    /// Files that no longer looked deleted, left to ordinary sync.
    pub skipped: usize,
}

/// [`MASS_DELETE_RESTORE_REFUSED`]: why a restore did not run.
#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassDeleteRestoreRefusedPayload {
    /// The drive label.
    pub label: String,
    /// `"server"` or `"local"`.
    pub side: &'static str,
    /// hcfs's stable reason name (`"insufficient_space"`).
    pub reason: &'static str,
    /// Bytes the restore needs, for an `insufficient_space` refusal.
    pub needed_bytes: Option<u64>,
}

impl MassDeleteRestoreRefusedPayload {
    /// Build from hcfs's refusal. `RestoreRefusal` is `#[non_exhaustive]`:
    /// a future reason still carries its name, just no byte count.
    #[must_use]
    pub fn new(label: String, side: hcfs_client::sync::MassDeleteSide, refusal: hcfs_client::sync::RestoreRefusal) -> Self {
        let needed_bytes = match refusal {
            hcfs_client::sync::RestoreRefusal::InsufficientSpace { needed } => Some(needed),
            _ => None,
        };
        Self {
            label,
            side: side.as_str(),
            reason: refusal.as_str(),
            needed_bytes,
        }
    }
}

/// Payload for `DRIVE_STATUS_CHANGED`. Carries the full drive entry
/// (label, basename, on-disk path, new status) so the frontend can
/// update its per-drive status map without re-fetching
/// `get_all_drive_statuses` AND without holding a stale `path` mirror
/// for newly-configured drives.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DriveStatusChangedPayload {
    pub label: String,
    pub folder_name: String,
    pub path: String,
    pub status: crate::sync::drive_status::DriveStatus,
}

/// One file from a completed sync cycle, carried in
/// [`SyncCompletedPayload::files`] so the notification layer never has to
/// scrape the snapshot atom (which is truncated to
/// [`crate::sync::progress::MAX_EVENT_FILES`] entries and causes
/// count-vs-list mismatches for cycles with more than that many files).
///
/// `action` is the upstream [`hcfs_client::engine::progress::state::FileAction`]
/// which serde-renames to `snake_case` ("upload", "download",
/// "local_delete", "remote_delete") — matching the FE
/// `FileAction` union in `app/lib/types/syncSnapshot.ts`.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncedFileDetail {
    pub file_name: String,
    pub total_bytes: u64,
    pub action: hcfs_client::engine::progress::state::FileAction,
    /// A remote delete that went to the server's Trash. The engine counts
    /// Trash per cycle, not per file, so this is set only when every remote
    /// delete of the cycle went there ([`mark_trashed_deletes`]); absent
    /// (never `false` on the wire) otherwise.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub trashed: bool,
}

/// Mark the cycle's remote deletes as moved to Trash when the counts say
/// all of them were. A cycle that sent some to Trash and deleted others
/// for good cannot say which file went where, so its rows stay unmarked
/// and the notification's title and description carry the split.
pub fn mark_trashed_deletes(files: &mut [SyncedFileDetail], deleted_remotely: usize, trashed_remotely: usize) {
    use hcfs_client::engine::progress::state::FileAction;
    if trashed_remotely == 0 || trashed_remotely < deleted_remotely {
        return;
    }
    for file in files.iter_mut().filter(|f| f.action == FileAction::RemoteDelete) {
        file.trashed = true;
    }
}

/// Emitted when a sync cycle finishes successfully.
///
/// `files` carries the list of files this cycle completed (up to
/// [`crate::sync::progress::MAX_NOTIFICATION_FILES`] entries, sorted by
/// `completed_at` descending). The FE notification hook reads this
/// field directly instead of scraping the snapshot atom, so the
/// description header ("84 files uploaded") and the detail badge
/// ("48 uploaded") can't diverge.
#[derive(Serialize, Clone)]
pub struct SyncCompletedPayload {
    pub label: String,
    pub files_uploaded: usize,
    pub files_downloaded: usize,
    pub files_deleted_locally: usize,
    pub files_deleted_remotely: usize,
    /// How many of `files_deleted_remotely` went to the server's Trash
    /// rather than being deleted for good.
    pub files_trashed_remotely: usize,
    pub conflicts_resolved: usize,
    pub conflicts_skipped: usize,
    /// Files completed in this cycle. Populated by
    /// `collect_cycle_files_for_label` at emit time. Callers that don't
    /// have session-state access (e.g. `zeros`) leave this empty.
    pub files: Vec<SyncedFileDetail>,
}

impl SyncCompletedPayload {
    pub fn from_outcome(label: &str, o: &hcfs_client::sync::SyncOutcome) -> Self {
        Self {
            label: label.to_string(),
            files_uploaded: o.files_uploaded,
            files_downloaded: o.files_downloaded,
            files_deleted_locally: o.files_deleted_locally,
            files_deleted_remotely: o.files_deleted_remotely,
            files_trashed_remotely: o.files_trashed_remotely,
            conflicts_resolved: o.conflicts_resolved,
            conflicts_skipped: o.conflicts_skipped,
            files: Vec::new(),
        }
    }
}

/// Emitted when a sync cycle fails.
#[derive(Serialize, Clone)]
pub struct SyncErrorPayload {
    pub label: String,
    /// User-facing reason. For [`SyncErrorKind::RootNotMounted`] this is
    /// [`ROOT_NOT_MOUNTED_MESSAGE`], not hcfs's own text.
    pub error: String,
    pub retry_in_secs: u64,
    pub consecutive_failures: i64,
    /// What kind of failure this is, for the FE to branch on instead of
    /// matching `error`.
    pub kind: SyncErrorKind,
}

/// The structured kind of a cycle-level sync failure ([`SyncErrorPayload`]).
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SyncErrorKind {
    /// Any failure without a dedicated surface; `error` says what failed.
    Generic,
    /// The drive folder's disk or share is not mounted, so hcfs refused the
    /// whole cycle before planning: nothing was uploaded, downloaded or
    /// deleted. Resolves itself once the disk is back.
    RootNotMounted,
    /// hcfs refused an empty server listing because this device still has
    /// the drive's files (`SyncError::SuspiciousEmptyRemote`): nothing was
    /// deleted, and the drive waits for the owner's answer
    /// ([`EMPTY_REMOTE_HELD`]).
    EmptyRemote,
}

/// User copy for a cycle hcfs refused because the server listing came back
/// empty while this device still has the drive's files. hcfs's own text
/// names the mechanism ("Suspicious empty remote response"); this says what
/// happened and that nothing was deleted.
pub const EMPTY_REMOTE_MESSAGE: &str = if cfg!(target_os = "macos") {
    "Hippius has no files for this drive, but this Mac still has them. Nothing was deleted; sync is on hold."
} else {
    "Hippius has no files for this drive, but this computer still has them. Nothing was deleted; sync is on hold."
};

/// The synced count of hcfs's `SyncError::SuspiciousEmptyRemote`, when
/// `error` is exactly that error's Display.
///
/// Matched against the upstream Display built from the upstream type, with
/// only the count free, so a reworded upstream message falls through to the
/// generic path instead of being half-matched; pinned in
/// `tests/hcfs_contract.rs`.
pub fn suspicious_empty_remote_count(error: &str) -> Option<usize> {
    // A sentinel count no real drive reaches splits the template into the
    // text before and after the number.
    const SENTINEL: usize = usize::MAX;
    let template = hcfs_client::sync::SyncError::SuspiciousEmptyRemote { synced_count: SENTINEL }.to_string();
    let (prefix, suffix) = template.split_once(&SENTINEL.to_string())?;

    let count = error.strip_prefix(prefix)?.strip_suffix(suffix)?;
    if count.is_empty() || !count.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    count.parse().ok()
}

/// User copy for a cycle hcfs refused because the drive folder's volume is
/// not mounted (`SyncError::RootNotMounted`). hcfs's own text ("not the
/// volume it was …") describes the mechanism; this says what to do and that
/// nothing was touched, which is what a user with an unplugged disk needs.
pub const ROOT_NOT_MOUNTED_MESSAGE: &str = "Your Hippius folder looks disconnected. Reconnect the disk; nothing was synced.";

/// Whether a cycle error string is hcfs's `SyncError::RootNotMounted`.
///
/// Exact equality with the upstream Display, built from the upstream type so
/// it cannot drift. hcfs keeps the path out of that message (its engine
/// classifies errors by substring, and a folder named `Backup401` must not
/// read as an auth failure), so every drive's refusal reads the same; an hcfs
/// change that interpolated the path would fail
/// `classify_sync_error_routes_an_unmounted_root_to_its_own_path`.
pub fn is_root_not_mounted_error(error: &str) -> bool {
    error == hcfs_client::sync::SyncError::RootNotMounted { path: String::new() }.to_string()
}

/// Emitted when conflicts need user review.
#[derive(Serialize, Clone)]
pub struct ConflictsPendingPayload {
    pub label: String,
    pub staged: StagedChanges,
}

/// Emitted when the sync engine is fully reset.
#[derive(Serialize, Clone)]
pub struct SyncResetPayload {
    pub account_id: String,
    pub message: String,
}

/// Emitted after staging when the sync plan is finalized.
#[derive(Serialize, Clone)]
pub struct SyncPlanReadyPayload {
    pub label: String,
    pub uploads: usize,
    pub downloads: usize,
    #[serde(rename = "localDeletes")]
    pub local_deletes: usize,
    #[serde(rename = "remoteDeletes")]
    pub remote_deletes: usize,
    #[serde(rename = "uploadFiles")]
    pub upload_files: Vec<String>,
    #[serde(rename = "downloadFiles")]
    pub download_files: Vec<String>,
    #[serde(rename = "localDeleteFiles")]
    pub local_delete_files: Vec<String>,
    #[serde(rename = "remoteDeleteFiles")]
    pub remote_delete_files: Vec<String>,
}

/// Emitted at the start of a sync cycle.
#[derive(Serialize, Clone)]
pub struct SyncStartedPayload {
    pub label: String,
    pub uploads: usize,
    pub downloads: usize,
    #[serde(rename = "localDeletes")]
    pub local_deletes: usize,
    #[serde(rename = "remoteDeletes")]
    pub remote_deletes: usize,
    #[serde(rename = "uploadFiles")]
    pub upload_files: Vec<String>,
    #[serde(rename = "downloadFiles")]
    pub download_files: Vec<String>,
    #[serde(rename = "localDeleteFiles")]
    pub local_delete_files: Vec<String>,
    #[serde(rename = "remoteDeleteFiles")]
    pub remote_delete_files: Vec<String>,
}

impl SyncStartedPayload {
    /// A start whose plan is not known yet (a reviewed sync, whose plan is
    /// computed inside the sync): every count zero and every list empty,
    /// so a listener reading the plan fields gets an empty plan rather
    /// than `undefined`.
    #[must_use]
    pub fn without_plan(label: String) -> Self {
        Self {
            label,
            uploads: 0,
            downloads: 0,
            local_deletes: 0,
            remote_deletes: 0,
            upload_files: Vec::new(),
            download_files: Vec::new(),
            local_delete_files: Vec::new(),
            remote_delete_files: Vec::new(),
        }
    }
}

/// Emitted when the backend detects credentials are invalid and re-login is needed.
#[derive(Serialize, Clone)]
pub struct AuthRequiredPayload {
    pub error: String,
}

/// Emitted when files have failed to sync repeatedly.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FilesFailedRepeatedlyPayload {
    pub files: Vec<crate::sync::failure_tracking::FailedFileInfo>,
}

/// Desktop-side serializable mirror of [`hcfs_client::engine::events::FileFailureKind`].
///
/// The upstream enum does NOT derive `Serialize` (verified at
/// `hcfs-client/src/engine/events.rs:33`), so we cannot forward it as-is
/// through Tauri's JSON IPC. Translating to a local enum is the right
/// boundary: it (a) gives us a `Serialize` impl without forking
/// hcfs-client, (b) pins the wire format the FE consumes independently of
/// upstream variant additions (the upstream type is `#[non_exhaustive]`),
/// and (c) keeps the FE's `kind` discriminant stable in `camelCase` per
/// existing convention. The `#[non_exhaustive]` annotation matches the
/// upstream's stability contract — future upstream variants will be
/// surfaced as `Other` until we extend the translation map.
///
/// Wire shape (tagged union, internally discriminated by `kind`):
/// ```json
/// {"kind":"insufficientBalance","balanceCents":12,"requiredCents":100}
/// {"kind":"serverError","status":500}
/// {"kind":"network"}
/// {"kind":"gone"}
/// {"kind":"refused","reason":"Not synced: could not be read (…)"}
/// {"kind":"recordingLimit","reason":"You've used your 25 free recordings, …"}
/// {"kind":"other","message":"unrecognised upload failure"}
/// ```
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[non_exhaustive]
pub enum FileFailureKindPayload {
    /// Server returned HTTP 402 — account credit balance is below the
    /// storage cost. Mirrors `FileFailureKind::InsufficientBalance`.
    #[serde(rename_all = "camelCase")]
    InsufficientBalance { balance_cents: u64, required_cents: u64 },
    /// Server returned a non-402 HTTP error code (5xx, 416, 429, …).
    /// `status` is the wire status the FE may dispatch on.
    ServerError { status: u16 },
    /// Transport-layer failure — connection refused, DNS, TLS, timeout.
    /// No HTTP status because no response was received. Presented as
    /// self-resolving: the next cycle resumes from cached chunks. Do not
    /// render reqwest's Display (it embeds the origin URL).
    Network,
    /// The file's bytes changed between the scan hash and the encrypt hash, so
    /// the engine discarded the upload rather than ship a half-old blob.
    ///
    /// Carved out of [`Self::Other`] because it is self-resolving: the next
    /// cycle rescans, re-hashes and re-uploads, and succeeds as soon as the
    /// writer stops touching the file. Presenting it like a real error sent
    /// users hunting for an encryption fault that does not exist.
    ChangedWhileUploading,
    /// Local `open()` of a path that existed at plan time and is gone now
    /// (ENOENT / `os error 2`). Carved out of [`Self::Other`] so a vanished
    /// internal or a file the user deleted mid-cycle cannot paint the widget
    /// Failed at 100%. Remote `FileNotFound` and download HTTP 404 stay
    /// [`Self::ServerError`] / [`Self::Other`] — those are a missing *server*
    /// object, not a missing local file (H-080 / H-078).
    Gone,
    /// The bytes arrived intact but would not decrypt under this drive's
    /// key. Terminal for that remote revision: the same ciphertext and the
    /// same key fail identically every time, so unlike every other variant
    /// here it does NOT resolve itself by retrying.
    ///
    /// Carved out of [`Self::Other`] because the generic "will retry" and
    /// "please try again" copy is actively wrong for it — hcfs quarantines
    /// the file after two attempts and stops trying, so a user told to wait
    /// would wait forever. This is the one failure class that needs a person.
    Undecryptable,
    /// hcfs will not sync this file as things stand and says why: its path
    /// collides with another on this filesystem, it cannot be read, or there
    /// is no room on the disk to download it. Mirrors upstream
    /// `FileFailureKind::Refused`.
    ///
    /// Unlike [`Self::Undecryptable`] the fix is the user's own (rename,
    /// unlock, free space), and `reason` is hcfs's message, which names the
    /// file and says what to do, so it is shown verbatim. hcfs reports a
    /// refusal once per revision rather than every cycle, which is why the
    /// persisted row outlives clean cycles (see
    /// `failure_repo::clear_retryable_failures_for_label`).
    Refused { reason: String },
    /// The server refused a screen recording under the Free plan's limits:
    /// its recordings are used up, or this one is longer than the plan
    /// allows. Mirrors upstream `FileFailureKind::RecordingLimit`.
    ///
    /// `reason` is Rust's copy for the server's code
    /// ([`recording_limit_copy`]), shown verbatim. Not transient: an upgrade
    /// lifts it, and for the count so does deleting an older recording.
    /// hcfs leaves the file out of
    /// its uploads until a cycle ends clean and then tries it again, so the
    /// row clears and comes back like a full plan's 402 does. For a
    /// recording too long for the plan, only an upgrade lifts it.
    RecordingLimit { reason: String },
    /// Fallback for failures we have not categorised. `message` is for
    /// display only — the FE MUST NOT parse it as a stable contract.
    Other { message: String },
}

/// The exact string `hcfs-client` produces when a file's content changes
/// between the scan-phase hash and the encryption-phase hash
/// (`drive/upload.rs`'s salted_hash mismatch, surfaced as
/// `SyncError::Encryption`). Matched to carve
/// [`FileFailureKindPayload::ChangedWhileUploading`] out of the upstream
/// `Other(String)` catch-all — upstream's own docs invite exactly this
/// ("Future kinds may carve specific failures out of here").
///
/// Pinned against upstream by `changed_while_uploading_marker_matches_upstream`
/// so an `hcfs-client` bump that rewords it fails CI instead of silently
/// reverting the row to a red "Error".
pub const CHANGED_WHILE_UPLOADING_MARKER: &str = "Encryption error: File was modified during encryption";

/// User-facing copy for a transport failure. The next cycle retries from
/// cached chunks — do not blame the user's connection. Origin/edge resets
/// stringify identically to "no wifi" in reqwest (report 2026-08-26).
const NETWORK_DISPLAY_REASON: &str = "Couldn't reach the server. Retrying soon.";

/// Substring hcfs-client used to emit for a session-create 429
/// (`create_upload_session` mapped TOO_MANY_REQUESTS to this bare sentence
/// with no `"Server returned 429:"` prefix). Also matches the canonical
/// `"Server returned 429 …: Too many active upload sessions"` shape after
/// the client fix. Do not say "devices" — desktop-only can trip the cap.
pub const SESSION_LIMIT_MARKER: &str = "Too many active upload sessions";

/// User-facing copy for a session-cap 429. Next cycle retries; in-flight
/// sessions keep making progress. Authored here so the snapshot string and
/// the persisted-row `failureMessage()` stay word-aligned.
const SESSION_LIMIT_DISPLAY_REASON: &str = "Too many uploads in progress. Retrying soon.";

/// User-facing copy for HTTP 402 / `QuotaDenied` (storage full or no plan
/// entitlement — not the typed credits `InsufficientBalance` path).
///
/// Deliberately does NOT say "Please try again": retrying will not free
/// capacity. Must stay word-identical to the FE's `QUOTA_DENIED_MESSAGE`.
/// Short form matches Drive toolbar disabled tooltips ("Storage full. …").
const QUOTA_DENIED_DISPLAY_REASON: &str = "Storage full. Upgrade your plan or free up space.";

/// User-facing copy for a local file that vanished between plan and open.
/// The next cycle's plan will not include it. Do not blame the connection.
const GONE_DISPLAY_REASON: &str = "The file was moved or deleted before it uploaded.";

/// User-facing copy for a ciphertext this device's key cannot open.
///
/// Deliberately does NOT say "will retry": hcfs quarantines the file after
/// two failed attempts on the same revision and stops fetching it, so the
/// retry copy every other reason uses would promise something that will
/// never happen. Must stay word-identical to the FE's `undecryptable` case.
const UNDECRYPTABLE_DISPLAY_REASON: &str = "Can't be decrypted on this device. Upload it again or remove it.";

/// Shown for a refusal whose upstream reason is blank. Never expected (hcfs
/// always explains a refusal), but a row must not render an empty reason.
/// Like the undecryptable copy it promises no retry: the next cycle will not
/// change the outcome. Must stay word-identical to the FE's
/// `REFUSED_FALLBACK_MESSAGE` (pinned by `tests/failure_copy_parity.rs`).
const REFUSED_FALLBACK_REASON: &str = "Not synced. This file needs your attention before it can sync.";

/// Shown for a recording-limit row whose reason is blank. Never expected
/// (Rust always writes one), but a row must not render an empty reason.
/// Must stay word-identical to the FE's `RECORDING_LIMIT_FALLBACK_MESSAGE`
/// (pinned by `tests/failure_copy_parity.rs`).
const RECORDING_LIMIT_FALLBACK_REASON: &str = "This recording is over your plan's recording limit. Upgrade your plan to upload it.";

/// hcfs-server's code for a 403 refusing a recording because the Free
/// plan's recordings are used up (`billing/recordings.rs`).
pub const RECORDING_LIMIT_REACHED_CODE: &str = "recording_limit_reached";

/// hcfs-server's code for a 403 refusing a recording longer than the Free
/// plan allows.
pub const RECORDING_TOO_LONG_CODE: &str = "recording_too_long";

/// The user's copy for the server refusing a recording: a Free plan with its
/// recordings used up.
#[must_use]
pub fn recording_limit_reached_copy() -> String {
    use crate::capture::recording_allowance::{LIMIT_BODY, LIMIT_TITLE};
    format!("{LIMIT_TITLE}, so this recording wasn't uploaded. {LIMIT_BODY}")
}

/// The user's copy for the server refusing a recording longer than the Free
/// plan allows.
#[must_use]
pub fn recording_too_long_copy() -> String {
    let minutes = crate::capture::allowance::FREE_MAX_RECORDING.as_secs() / 60;
    format!("This recording is longer than the Free plan's {minutes} minutes, so it wasn't uploaded. Upgrade your plan to upload it.")
}

/// The user's copy for the server's recording-limit `code`. hcfs sends only
/// the two codes above (`SyncError::is_recording_limit`); anything else gets
/// the generic [`RECORDING_LIMIT_FALLBACK_REASON`].
fn recording_limit_copy(code: &str) -> String {
    match code {
        RECORDING_LIMIT_REACHED_CODE => recording_limit_reached_copy(),
        RECORDING_TOO_LONG_CODE => recording_too_long_copy(),
        _ => RECORDING_LIMIT_FALLBACK_REASON.to_string(),
    }
}

/// One hcfs refusal message, split around the value it interpolates: a
/// message is that refusal when it starts with `prefix` and ends with
/// `suffix`, and the text between is the value.
struct RefusalTemplate {
    /// Everything before the interpolated value.
    prefix: String,
    /// Everything after it.
    suffix: String,
}

impl RefusalTemplate {
    /// The template of hcfs's message, from two renderings of the same
    /// refusal with different values: what they share at each end is the
    /// fixed text. Built from the upstream type, so it follows hcfs's
    /// wording instead of copying it.
    fn from_renderings(a: &str, b: &str) -> Self {
        let prefix_len = a.bytes().zip(b.bytes()).take_while(|(x, y)| x == y).count();
        let max_suffix = a.len().min(b.len()) - prefix_len;
        let suffix_len = a.bytes().rev().zip(b.bytes().rev()).take(max_suffix).take_while(|(x, y)| x == y).count();
        Self {
            prefix: a[..prefix_len].to_string(),
            suffix: a[a.len() - suffix_len..].to_string(),
        }
    }

    /// The interpolated value, when `message` is this refusal.
    fn value<'a>(&self, message: &'a str) -> Option<&'a str> {
        message.strip_prefix(self.prefix.as_str())?.strip_suffix(self.suffix.as_str())
    }
}

/// hcfs's `PathCollision`, `LocalUnreadable` and `InsufficientDiskSpace`
/// messages, the three refusals `FileFailureKind::classify` reports.
static REFUSAL_TEMPLATES: std::sync::LazyLock<[RefusalTemplate; 3]> = std::sync::LazyLock::new(|| {
    use hcfs_client::sync::SyncError;
    let collision = |path: &str| SyncError::PathCollision { path: path.to_string() }.to_string();
    let unreadable = |why: &str| SyncError::LocalUnreadable(why.to_string()).to_string();
    let disk = |bytes: u64| {
        SyncError::InsufficientDiskSpace {
            needed: bytes,
            available: bytes,
        }
        .to_string()
    };
    [
        RefusalTemplate::from_renderings(&collision("\u{1}"), &collision("\u{2}")),
        RefusalTemplate::from_renderings(&unreadable("\u{1}"), &unreadable("\u{2}")),
        RefusalTemplate::from_renderings(&disk(0), &disk(u64::MAX)),
    ]
});

/// The user's copy for one of hcfs's refusal messages: what happened to the
/// file and what to do, without hcfs's engineering terms. A refusal this
/// build does not recognise (one hcfs added since) gets
/// [`REFUSED_FALLBACK_REASON`], never hcfs's own text.
fn refusal_copy(message: &str) -> String {
    let [collision, unreadable, disk] = &*REFUSAL_TEMPLATES;
    if let Some(path) = collision.value(message) {
        let name = path.rsplit('/').next().unwrap_or(path);
        return format!(
            "“{name}” wasn't synced: another file here has the same name apart from capital letters or accents. \
             Rename one of them and both sync."
        );
    }
    if unreadable.value(message).is_some() {
        return "Hippius Drive couldn't read this file. Check that it isn't locked or open in another app; \
                it syncs once it can be read."
            .to_string();
    }
    if disk.value(message).is_some() {
        return "Not downloaded yet: the disk that holds your Hippius folder is nearly full. \
                Free up space and it downloads on the next sync."
            .to_string();
    }
    REFUSED_FALLBACK_REASON.to_string()
}

/// Whether a snapshot row's authored `error` reason describes a self-resolving
/// failure (see [`FileFailureKindPayload::is_transient`]).
///
/// The live snapshot carries only the reason STRING — the typed kind reaches
/// the frontend on the separate `hcfs_file_failed` event, which the sync widget
/// does not consume. So the emit path recognises a transient row by the string
/// Rust itself authored in `display_reason`. That is an internal round trip
/// within this module (pinned by `transient_reason_round_trips_through_the_authored_string`),
/// NOT the frontend parsing a message — the FE receives the decision already made.
///
pub fn is_transient_reason(reason: &str) -> bool {
    reason == FileFailureKindPayload::ChangedWhileUploading.display_reason()
        || reason == FileFailureKindPayload::Network.display_reason()
        || reason == SESSION_LIMIT_DISPLAY_REASON
        || is_gone_reason(reason)
}

/// Whether a snapshot row's authored `error` is the Gone copy.
///
/// Used by `fixup_stalled_completion` to keep a vanished local file from
/// flipping the widget to Failed at 100%. Matches the authored string only
/// — never a raw OS error — so a 5xx cannot be mistaken for Gone.
pub fn is_gone_reason(reason: &str) -> bool {
    reason == GONE_DISPLAY_REASON
}

/// Whether a snapshot row's authored `error` is the storage-full copy (a
/// 402 or `QuotaDenied`). The one sync state (`sync::sync_state`) reads it
/// to say "Storage full" rather than "can't sync". Authored string only,
/// like [`is_gone_reason`].
pub fn is_storage_full_reason(reason: &str) -> bool {
    reason == QUOTA_DENIED_DISPLAY_REASON
}

/// hcfs-server session cap (`error=session_limit`, HTTP 429). hcfs-client
/// types it as `SyncError::Http { 429 }` (#608), which classifies as
/// `ServerError { 429 }`; this text match is the fallback for the marker
/// reaching an `Other` message. Both must present the same retry copy.
fn is_session_limit_shaped(message: &str) -> bool {
    message.contains(SESSION_LIMIT_MARKER)
}

/// Upstream often collapses a transport failure into `Other`/`UploadFailed`
/// carrying reqwest's Display (`"error sending request for url (https://…)"`)
/// or `SyncError::Network`'s Display (`"Network error: …"`). Those must
/// classify as [`FileFailureKindPayload::Network`] so the widget never
/// renders the origin URL (report 2026-08-26).
///
/// Since hcfs #608 a transport error drops the URL and appends its cause
/// chain (`"error sending request: client error (Connect): …"`), so a
/// `Network` wrapped in another variant's text no longer carries `for url`
/// or the `"Network error:"` prefix at the start: `error sending request:`
/// (with the colon hcfs puts before the cause) is matched too. A download
/// body that broke off is typed `SyncError::Network` since hcfs #664, so it
/// classifies as `Network` without its text being read.
///
/// A bare `timed out` is NOT matched: `Other` messages carry file paths
/// (`notes/timed out.txt`) and local disk errors (`Operation timed out (os
/// error 60)` from a NAS), and either would read as "Couldn't reach the
/// server". A transport timeout already arrives as `Network error: …` or
/// `error sending request: …`.
///
/// The user-facing copy is [`NETWORK_DISPLAY_REASON`] ("Couldn't reach…"),
/// so matching the upstream `"Network error:"` prefix cannot collide with it.
fn is_network_shaped(message: &str) -> bool {
    let message = message.trim();
    if message.is_empty() {
        return false;
    }
    if message.starts_with("Network error:") {
        return true;
    }
    let lower = message.to_ascii_lowercase();
    lower.contains("error sending request for url")
        || lower.contains("error sending request:")
        || lower.contains("error trying to connect")
        || lower.contains("connection reset")
        || lower.contains("connection refused")
        || lower.contains("dns error")
}

/// Local-IO missing file (`open()` after the path left disk). Match ENOENT
/// shapes only — never remote `FileNotFound` or a download HTTP 404.
///
/// `std::io::Error` Display is `{message} (os error {code})`; Unix/Windows
/// ENOENT is code 2. The code is matched as a whole token so `os error 20`
/// (ENOTDIR) is not swallowed. `SyncError::Io` prefixes this as `"IO error: …"`.
///
/// Deliberately matches only phrasings the OS itself produces. A bare `ENOENT`
/// token is NOT accepted: upstream `Other` messages interpolate file paths, so
/// any file or folder literally named `enoent` would have turned every failure
/// on it — a 5xx included — into a self-resolving Gone.
fn is_local_gone_shaped(message: &str) -> bool {
    let message = message.trim();
    if message.is_empty() {
        return false;
    }
    let lower = message.to_ascii_lowercase();
    if is_remote_not_found_shaped(&lower) {
        return false;
    }
    has_os_error_2(&lower) || lower.contains("no such file or directory")
}

/// `SyncError::FileNotFound` Display is `"File not found: {id}"`. A download
/// 404 is typed `SyncError::Http { 404 }` (hcfs #608) and classifies as
/// `ServerError { 404 }` without its text being read; a `"Server returned
/// 404"` that still reaches an `Other` message, wrapped by another error, is
/// matched here.
///
/// Matched anywhere in the message, not just at the start: an outer error
/// (`SyncError::Io`, `DownloadFailed`) prefixes the inner Display, so an
/// anchored match would let a wrapped remote miss through as Gone.
fn is_remote_not_found_shaped(lower: &str) -> bool {
    lower.contains("file not found:") || lower.contains("server returned 404")
}

/// True when ANY `os error N` in the message is code 2 (ENOENT); false for
/// `os error 20` (the leading `2` of a longer code).
///
/// Every occurrence is scanned, not just the first: nested errors stringify as
/// `"{outer} ({inner})"`, so the ENOENT can sit behind an unrelated earlier code.
fn has_os_error_2(lower: &str) -> bool {
    lower.split("os error ").skip(1).any(|rest| {
        let mut digits = rest.chars();
        digits.next() == Some('2') && digits.next().is_none_or(|c| !c.is_ascii_digit())
    })
}

/// reqwest 0.13 Display appends ` for url (https://host/path)`. Drop that
/// tail so an `Other` message that is not remapped to Network still cannot
/// leak an origin URL into the widget.
fn strip_request_url(message: &str) -> &str {
    match message.find(" for url (") {
        Some(index) => message[..index].trim_end(),
        None => message,
    }
}

impl FileFailureKindPayload {
    /// User-facing reason for this failure, written into the live snapshot
    /// row's `FileProgress.error` field (the sidebar sync widget and the
    /// provider-free tray popover render it directly — they read only the
    /// snapshot, so the phrasing has to be produced here in Rust, not the FE).
    ///
    /// The wording is kept word-aligned with the frontend
    /// `failureMessage()` (`app/lib/utils/failureMessage.ts`), which phrases
    /// the *persisted* `FileFailureRecord` for the Drive-table badge. The two
    /// cover different data sources (live in-memory string vs. typed DB row)
    /// but must read identically to the user — update both together.
    /// Whether this failure resolves itself on the next sync cycle without any
    /// user action — the signal the widget uses to show an amber "Retrying"
    /// row instead of a red "Error".
    ///
    /// [`Self::ChangedWhileUploading`] re-derives and re-uploads on the next
    /// cycle. [`Self::Network`] is the same shape for the user: chunk PUTs
    /// already retried in-cycle, cached ciphertext is kept, and the next
    /// cycle resumes. A session-limit 429 is the same: the next cycle
    /// resumes live sessions (server-side) or retries the file. [`Self::Gone`]
    /// is a local path that left disk between plan and open — the next plan
    /// will not include it. A 5xx or a credits failure is *often* retried too,
    /// but those still need the user (or a billing top-up), so they stay red.
    pub fn is_transient(&self) -> bool {
        match self {
            Self::ChangedWhileUploading | Self::Network | Self::Gone | Self::ServerError { status: 429 } => true,
            Self::Other { message } if is_session_limit_shaped(message) || is_local_gone_shaped(message) => true,
            _ => false,
        }
    }

    pub fn display_reason(&self) -> String {
        match self {
            Self::ChangedWhileUploading => "File changed while uploading. Retrying soon.".to_string(),
            Self::InsufficientBalance {
                balance_cents,
                required_cents,
            } => format!(
                "Not enough account balance. Needs {}, you have {}.",
                dollars(*required_cents),
                dollars(*balance_cents),
            ),
            Self::ServerError { status: 429 } => SESSION_LIMIT_DISPLAY_REASON.to_string(),
            // 402 without cents is storage / entitlement (QuotaDenied), not
            // the typed InsufficientBalance credits path above.
            Self::ServerError { status: 402 } => QUOTA_DENIED_DISPLAY_REASON.to_string(),
            Self::ServerError { status } => format!("Server error ({status}). Please try again."),
            Self::Network => NETWORK_DISPLAY_REASON.to_string(),
            Self::Gone => GONE_DISPLAY_REASON.to_string(),
            Self::Undecryptable => UNDECRYPTABLE_DISPLAY_REASON.to_string(),
            Self::Refused { reason } => {
                let trimmed = reason.trim();
                if trimmed.is_empty() {
                    REFUSED_FALLBACK_REASON.to_string()
                } else {
                    trimmed.to_string()
                }
            }
            Self::RecordingLimit { reason } => {
                let trimmed = reason.trim();
                if trimmed.is_empty() {
                    RECORDING_LIMIT_FALLBACK_REASON.to_string()
                } else {
                    trimmed.to_string()
                }
            }
            // `Other` already carries upstream display text; fall back to a
            // generic line when it's empty/whitespace so the row never shows a
            // blank reason. Network-shaped leftovers (reqwest Display, nested
            // `SyncError::Network`) are rewritten here too, in case a caller
            // constructed `Other` without going through [`From`].
            Self::Other { message } => {
                let trimmed = message.trim();
                if trimmed.is_empty() {
                    "Sync failed. Please try again.".to_string()
                } else if is_network_shaped(trimmed) {
                    NETWORK_DISPLAY_REASON.to_string()
                } else if is_session_limit_shaped(trimmed) {
                    SESSION_LIMIT_DISPLAY_REASON.to_string()
                } else if is_local_gone_shaped(trimmed) {
                    GONE_DISPLAY_REASON.to_string()
                } else {
                    strip_request_url(trimmed).to_string()
                }
            }
        }
    }
}

/// Format a cents amount as `$x.xx` using integer math — no `f64` cast, so the
/// value is exact and the `clippy::cast_precision_loss` lint never fires.
/// Mirrors the frontend's `dollars()` in `failureMessage.ts`.
fn dollars(cents: u64) -> String {
    format!("${}.{:02}", cents / 100, cents % 100)
}

impl From<&hcfs_client::engine::events::FileFailureKind> for FileFailureKindPayload {
    fn from(kind: &hcfs_client::engine::events::FileFailureKind) -> Self {
        use hcfs_client::engine::events::FileFailureKind as K;
        match kind {
            K::InsufficientBalance {
                balance_cents,
                required_cents,
            } => Self::InsufficientBalance {
                balance_cents: *balance_cents,
                required_cents: *required_cents,
            },
            K::ServerError { status } => Self::ServerError { status: *status },
            // A 402 whose body names a quota reason rather than carrying
            // cents (`zero_balance`, `drive_quota_exceeded`,
            // `drive_not_entitled`, or a 402 with no `error` field).
            //
            // Mapped to `ServerError { status: 402 }` so `display_reason`
            // can phrase storage-full copy without inventing a new IPC
            // variant. NOT routed to `InsufficientBalance`: that payload
            // requires balance/required cents these bodies do not carry,
            // and it drives the credits banner ("Top up") — wrong CTA for
            // plan/storage overage.
            K::QuotaDenied { .. } => Self::ServerError { status: 402 },
            // The `cause` (hcfs's transport cause chain, no URL) is not put
            // on the wire: the user gets Rust's own copy, and the cause is
            // written to the per-file debug log by the failure callback's
            // `?kind`. "Connection refused" or "timed out" would send the
            // user to check a connection that may be fine (an origin reset
            // reads the same).
            K::Network { .. } => Self::Network,
            // The transfer succeeded and the ciphertext would not open. hcfs
            // gives it one free retry and then quarantines it, so the honest
            // copy says a person has to act — not "will retry".
            K::Decryption { .. } => Self::Undecryptable,
            // hcfs's refusal message is written for engineers; the user gets
            // Rust's own copy (`refusal_copy`), and hcfs's words stay in the
            // per-file debug log the failure callback writes.
            K::Refused { reason } => Self::Refused {
                reason: refusal_copy(reason),
            },
            // The server's code, worded for the user. Without this arm the
            // refusal reached the wildcard below and read "Sync failed.
            // Please try again.", which a retry never fixes.
            K::RecordingLimit { code } => Self::RecordingLimit {
                reason: recording_limit_copy(code),
            },
            // Carve the mid-upload-modification case out of the upstream
            // catch-all before it reaches `Other` — it is self-resolving and
            // must not be presented as a crypto fault. See
            // `CHANGED_WHILE_UPLOADING_MARKER` for the drift guard.
            K::Other(msg) if msg == CHANGED_WHILE_UPLOADING_MARKER => Self::ChangedWhileUploading,
            // Same carve-out for transport failures that upstream collapsed
            // into `UploadFailed`/`Other` with reqwest's Display (the
            // `eu-central-1-…` URL in the widget). See `is_network_shaped`.
            K::Other(msg) if is_network_shaped(msg) => Self::Network,
            // Local `open()` of a path that left disk between plan and encrypt.
            // Must run after the remote-404 guard inside `is_local_gone_shaped`
            // so a download miss cannot become Gone.
            K::Other(msg) if is_local_gone_shaped(msg) => Self::Gone,
            // Upstream `Other(String)` carries display text. Clone-on-translate is
            // unavoidable (we own the wire payload); the alternative would be borrowing
            // and the bridge needs an owned struct for `app.emit`. Strip a
            // trailing reqwest URL even when the message is not network-shaped,
            // so no origin URL can leak into the widget.
            K::Other(msg) => Self::Other {
                message: strip_request_url(msg).to_string(),
            },
            // `#[non_exhaustive]` upstream, so this arm is mandatory and a new
            // variant lands here silently — there is no way to get
            // compile-time exhaustiveness over a foreign non-exhaustive enum.
            //
            // It therefore must not put the variant's DEBUG form in front of
            // the user. It used to, and `QuotaDenied` proved what that costs:
            // an hcfs bump added the variant, this arm caught it, and a user
            // whose credits ran out was shown the literal Rust string
            // `QuotaDenied { error: "zero_balance" }` in the Drive table, the
            // tray, and the persisted failure row.
            //
            // The debug form is genuinely useful, so it goes to the log where
            // it can be diagnosed, and the user gets the generic copy the FE
            // already falls back to. Extending the map above is still the
            // right response to a new variant; this is the floor when nobody
            // has yet.
            other => {
                tracing::warn!(kind = ?other, "unmapped upstream FileFailureKind; extend the translation map");
                Self::Other {
                    message: UNMAPPED_FAILURE_MESSAGE.to_string(),
                }
            }
        }
    }
}

/// Payload for [`FILE_FAILED`] — emitted once per per-file failure inside
/// a sync cycle (in addition to, not in place of, the per-cycle
/// `SyncCompleted.files_failed` counter and the per-file snapshot row).
///
/// `path` is the **plan-time** snapshot from
/// `hcfs_client::engine::events::SyncEvent::FileFailed::path`, not the
/// live filesystem path. If the local file was renamed between plan and
/// failure, this is the pre-rename path — the FE may need to reconcile
/// against the live filesystem (see upstream doc comment on
/// `SyncEvent::FileFailed::path`).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FileFailedPayload {
    pub label: String,
    pub path: String,
    pub file_id: String,
    pub kind: FileFailureKindPayload,
    pub http_status: Option<u16>,
}

/// Payload for [`CREDITS_EXHAUSTED`] — emitted alongside (not in place of)
/// `FILE_FAILED` whenever a per-file failure carries the
/// `InsufficientBalance` kind.
///
/// `balance_cents` / `required_cents` reflect the **latest** server
/// response — concurrent failures inside the same cycle may report
/// different values if the user partially tops up mid-cycle; the FE
/// banner shows the most recent values, matching server truth at the
/// last observed failure. `file_count` is the running total of 402'd
/// files for `label` in the current sync cycle, sourced from
/// [`crate::sync::credits_exhausted::CreditsExhaustedState::record_failure`].
/// It resets to zero on the next `SyncStarted` for that label.
///
/// Note: this event is NOT a substitute for `FILE_FAILED`. The bridge
/// emits both — the FE row icon listens to `FILE_FAILED`, the banner
/// listens to this. Routing them through one event would force the
/// banner to filter by kind and would make Task 2.7's per-file-row
/// invariant fragile.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreditsExhaustedPayload {
    pub label: String,
    pub balance_cents: u64,
    pub required_cents: u64,
    pub file_count: u32,
}
