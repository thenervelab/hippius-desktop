//! Which windows may call the app's most sensitive commands.
//!
//! Every webview the app opens (the main window, the tray popover, the
//! capture overlays, the recording pill, the camera bubble, the capture card)
//! shares one invoke handler, and Tauri's capability files only gate plugin
//! commands: app-defined commands are callable from any window unless the
//! build ships an app manifest. The small windows float over every app and
//! render remote-derived text (file names, account details), so a flaw in one
//! of them must not be able to read the recovery phrase, change a plan or
//! delete files.
//!
//! [`main_window_only`] wraps the generated handler. The main window may call
//! anything. Every other window may call only the commands its own list names
//! ([`CAPTURE_WINDOW_COMMANDS`], [`CAPTURE_PREVIEW_COMMANDS`],
//! [`TRAY_PANEL_COMMANDS`]), deny by default, and never one in
//! [`MAIN_WINDOW_ONLY`]. Only app-defined commands reach this handler: Tauri
//! routes `plugin:*` commands to their plugins first, gated by the
//! capability files. `app/lib/__tests__/mainWindowOnlyCommands.test.ts` walks
//! every other window's code and fails if it reaches a command outside its
//! list or in `MAIN_WINDOW_ONLY`, or calls one it does not name as a literal.
//!
//! The list is a block-list, so the danger is a sensitive command that never
//! made it on. `every_sensitive_looking_command_is_guarded_or_exempt` watches
//! that direction: every registered command whose name says it mints, seals,
//! deletes, spends or touches a secret ([`looks_sensitive`]) must be listed
//! here or in [`ANY_WINDOW_BY_DESIGN`] with a reason.

use tauri::Runtime;
use tauri::ipc::Invoke;

use crate::error::AppError;

/// Label of the main app window (Tauri's default for the window declared in
/// `tauri.conf.json`).
pub const MAIN_WINDOW: &str = "main";

/// Commands only the main window may call. Grouped by why they are here.
pub const MAIN_WINDOW_ONLY: &[&str] = &[
    // The recovery phrase, keys, tokens and the passwords that unlock them.
    "get_drive_mnemonic",
    "ensure_sync_mnemonic",
    "recover_mnemonic",
    "restore_with_mnemonic",
    "login_with_mnemonic",
    "seal_and_upload_mnemonic",
    "create_encrypted_backup",
    "copy_secret_to_clipboard",
    "probe_rekey_recovery",
    "chat_derive_secret_storage_key",
    "chat_get_session",
    "chat_refresh_tokens",
    "chat_complete_sign_in",
    "restore_session",
    "validate_recovery_password",
    "change_recovery_password",
    "reset_unlock_password",
    "resume_recovery_password_rotation",
    "save_hcfs_config",
    // Accounts on this device.
    "logout_full",
    "sp_clear_all_data",
    "cancel_account_recovery",
    "recover_account_files",
    // Money: plan changes.
    "create_subscription",
    "subscribe_drive_plan",
    "change_drive_plan",
    "cancel_drive_subscription",
    "start_drive_card_checkout",
    "start_card_top_up",
    "set_drive_funding",
    // Step 1 of a payment switch cancels the plan; the other two steer it.
    "start_drive_payment_switch",
    "mark_drive_payment_switch_subscribing",
    "clear_drive_payment_switch",
    // What the invoices print, and invoice files written to disk.
    "update_billing_profile",
    "save_invoice_pdf",
    // Opens the account's one gift of the round; only the main window's dialog asks.
    "golden_hippo_unwrap",
    // Deletes, revokes and leaving shared drives.
    "delete_files",
    "move_to_trash",
    "undo_move_to_trash",
    "restore_trash_items",
    "delete_trash_items_forever",
    "empty_trash",
    "delete_files_forever",
    "set_skip_trash",
    "unlink_account_device",
    "delete_remote_folder",
    "confirm_mass_delete",
    "confirm_empty_remote",
    "remove_drive",
    "remove_drive_member",
    "leave_shared_drive",
    "leave_shared_drive_by_identity",
    "revoke_drive_invite",
    "hcfs_revoke_share",
    "hcfs_revoke_folder_share",
    "hcfs_revoke_folder_share_by_hash",
    "hcfs_clear_share_history",
    "hcfs_remove_share_history",
    "create_ssh_key",
    "delete_ssh_key",
    "remove_sync_path",
    "terminate_vm",
    // Creating or loosening a link. A share URL carries the file's content
    // key, so minting one is worth as much as exporting the file; the revoke
    // commands above have always been here.
    "hcfs_create_share",
    "hcfs_create_folder_share",
    "hcfs_create_remote_share",
    "hcfs_reshare_folder_link",
    "hcfs_set_share_preview",
    "hcfs_update_share_expiry",
    "hcfs_update_folder_share_expiry",
    "hcfs_update_folder_share_expiry_by_hash",
    "share_set_gate",
    "share_set_nda",
    "share_set_link_settings",
    "share_set_expiry_date",
    "share_add_recipient_links",
    "share_revoke_recipient_link",
    "share_remove_gate",
    "share_remove_nda",
    "share_set_link_visit_emails",
    "share_set_notification_preferences",
    "share_delete_comment",
    "folder_share_set_insights",
    "create_capture_link",
    "hcfs_finder_confirm_share",
    // Granting drive or folder access: an invite seals the drive key for its
    // recipient, so it hands over the key itself.
    "create_drive_invite",
    "create_folder_invite",
    "email_drive_invite",
    "replace_drive_invite",
    "replace_folder_grants",
    "change_drive_member_role",
    "add_shared_drive",
    "create_cloud_drive",
    "approve_email_invite",
    "chat_create_workspace_invite",
    "chat_accept_workspace_invite",
    "chat_sign_out",
    "mark_recovery_skipped",
    "delete_notification",
    "delete_all_notifications",
    "delete_system_notification_by_version",
    "restore_mass_delete",
    "release_trash_hold",
    // Sync decisions that delete files or move a drive root, like
    // `confirm_mass_delete` and `set_sync_path`.
    "sync_with_conflict_resolutions",
    "stage_changes",
    "apply_sync_selection",
    // Spending on and controlling VMs, like `terminate_vm`; the mesh VPN and
    // its loopback forwards to them.
    "create_vm",
    "start_vm",
    "stop_vm",
    "reboot_vm",
    "vpn_connect",
    "vpn_disconnect",
    "vpn_open_vm_connection",
    "vpn_close_vm_connection",
    // Quieter changes nobody but the main window makes: what a drive syncs
    // or skips, stars, saved NDA texts, chain-subscription
    // control, the chat session, and the referral write.
    "add_exclude_pattern",
    "remove_exclude_pattern",
    "sp_exclude_file",
    "sp_skip_file",
    "set_star",
    "set_stars",
    "saved_ndas_list",
    "saved_ndas_save",
    "saved_ndas_remove",
    "saved_ndas_rename",
    "start_block_subscription",
    "stop_block_subscription",
    "ensure_billing_auth",
    "chat_clear_session",
    "generate_referral_link",
    // Exports, saves, file writes/reads and anything that widens what the app
    // reads or where it talks to.
    "export_file",
    "export_folder_zip",
    "download_remote_file",
    "cache_remote_file",
    "read_preview_bytes",
    "check_preview_archive",
    "prepare_motion_photo_preview",
    "get_thumbnail",
    "open_in_default_app",
    "rename_entry",
    "rename_remote_file",
    "rename_remote_folder",
    "move_entries",
    "move_between_drives",
    "list_sync_folder",
    "list_sync_folder_grouped",
    "add_file",
    "add_folder",
    "add_files",
    // Reads which names are taken in a drive folder, synced here or not.
    "find_upload_clashes",
    "upload_files_to_remote_folder",
    "upload_folder_to_remote_folder",
    "upload_ticket_attachment",
    "pick_ticket_attachment",
    "chat_save_attachment",
    "chat_gif_download",
    "share_export_insights_csv",
    "folder_share_export_insights_csv",
    "share_export_nda_accepts_csv",
    "share_save_nda_record",
    "attach_logs_to_ticket",
    "allow_asset_scope",
    "set_sync_path",
    "get_sync_path",
    "change_sync_folder",
    "update_wss_endpoint_command",
    "switch_release_channel",
    "install_update",
    "set_main_window_capture_protected",
];

/// Commands whose names look sensitive to [`looks_sensitive`] but that any
/// window may call, each with why. The reverse-completeness test fails on a
/// registered command that looks sensitive and is on neither this list nor
/// [`MAIN_WINDOW_ONLY`], so a new one has to be put on one side on purpose.
#[cfg(test)]
const ANY_WINDOW_BY_DESIGN: &[(&str, &str)] = &[
    (
        "capture_drive_create",
        "the capture window's own setup: picks a folder for captures, mints and reads nothing",
    ),
    (
        "capture_preview_mint_link",
        "shares only the capture card Rust holds, never a file the window names",
    ),
    ("capture_preview_revoke_link", "revokes only the capture card's own link"),
    ("check_recovery_state", "returns which recovery flow to show, never the phrase"),
    ("hcfs_generate_share_password", "returns a fresh random password and touches no state"),
    (
        "validate_mnemonic",
        "checks a phrase the caller already holds and returns only whether it is valid",
    ),
];

/// Whether a command's name says it mints, loosens, seals, deletes, spends or
/// touches a secret. Deliberately broad: a false hit costs one line in
/// [`ANY_WINDOW_BY_DESIGN`], a miss is an unguarded command nobody noticed.
/// Reads (`get_`/`list_`/`check_`/`is_`) are left out unless they name a
/// secret.
#[cfg(test)]
fn looks_sensitive(command: &str) -> bool {
    const SECRET: &[&str] = &["mnemonic", "password", "secret", "seed", "recovery"];
    const ALWAYS: &[&str] = &[
        "delete",
        "revoke",
        "trash",
        "empty",
        "forget",
        "wipe",
        "export",
        "download",
        "upload",
        "subscribe",
        "checkout",
        "unwrap",
        "logout",
    ];
    // An object and a verb together: `hcfs_create_share`, `approve_email_invite`, `start_vm`.
    const OBJECT_VERB: &[(&[&str], &[&str])] = &[
        (
            &[
                "share", "link", "links", "gate", "nda", "invite", "grant", "grants", "member", "role", "drive",
            ],
            &[
                "create", "add", "set", "update", "remove", "revoke", "reshare", "approve", "replace", "change", "email", "accept", "confirm", "mint",
            ],
        ),
        (
            &["vm", "vpn"],
            &["create", "start", "stop", "reboot", "terminate", "connect", "disconnect", "open", "close"],
        ),
    ];
    let words: Vec<&str> = command.split('_').collect();
    let has = |set: &[&str]| words.iter().any(|w| set.contains(w));
    if has(SECRET) {
        return true;
    }
    if matches!(words.first(), Some(&("get" | "list" | "check" | "is"))) {
        return false;
    }
    has(ALWAYS) || (has(&["sign"]) && has(&["out"])) || OBJECT_VERB.iter().any(|(objects, verbs)| has(objects) && has(verbs))
}

/// What every capture window may call: the capture flow's own commands. The
/// capture windows share one module (`app/lib/tauri/capture.ts`), so each is
/// given the whole set. `mainWindowOnlyCommands.test.ts` fails when a window's
/// code reaches a command its list does not have, so adding one is a choice.
pub const CAPTURE_WINDOW_COMMANDS: &[&str] = &[
    "capture_add_desktop_shortcut",
    "capture_area_choose",
    "capture_area_context",
    "capture_camera_context",
    "capture_camera_dismiss",
    "capture_camera_report",
    "capture_camera_set_size",
    "capture_camera_switch",
    "capture_camera_toggle",
    "capture_cameras",
    "capture_cancel",
    "capture_check_recording_start",
    "capture_configure_shortcut",
    "capture_confirm",
    "capture_controls_context",
    "capture_controls_menu",
    "capture_controls_menu_side",
    "capture_drive_create",
    "capture_drive_location",
    "capture_drive_status",
    "capture_free_plan_notice",
    "capture_get_options",
    "capture_get_shortcut",
    "capture_hold_bar",
    "capture_launch_shortcut",
    "capture_limit_upgrade",
    "capture_mic_meter_start",
    "capture_mic_meter_stop",
    "capture_microphone_mute",
    "capture_microphone_state",
    "capture_microphone_switch",
    "capture_microphones",
    "capture_open_permission_settings",
    "capture_open_privacy_settings",
    "capture_overlay_backdrop",
    "capture_overlay_context",
    "capture_panel_fit",
    "capture_pause",
    "capture_permission_status",
    "capture_pill_tip",
    "capture_pill_tip_now",
    "capture_plan_retry",
    "capture_plan_status",
    "capture_preview_context",
    "capture_preview_copy_link",
    "capture_preview_discard",
    "capture_preview_dismiss",
    "capture_preview_edit",
    "capture_preview_manage_link",
    "capture_preview_mint_link",
    "capture_preview_open_insights",
    "capture_preview_pointer",
    "capture_preview_retry",
    "capture_preview_reveal",
    "capture_preview_revoke_link",
    "capture_preview_save_to_desktop",
    "capture_preview_show_in_folder",
    "capture_preview_start_drag",
    "capture_preview_upgrade",
    "capture_refresh_windows",
    "capture_relaunch_for_permission",
    "capture_request_permission",
    "capture_reset_permission",
    "capture_restart",
    "capture_resume",
    "capture_select",
    "capture_set_cameras",
    "capture_set_mode",
    "capture_set_options",
    "capture_set_pending",
    "capture_set_shortcut",
    "capture_share_done",
    "capture_share_targets",
    "capture_skip_countdown",
    "capture_start",
    "capture_state",
    "capture_stop",
    "capture_support",
    "capture_sync_shortcut",
];

/// The capture card's Insights panel, on top of [`CAPTURE_WINDOW_COMMANDS`].
pub const CAPTURE_PREVIEW_COMMANDS: &[&str] = &[
    "insights_panel_link_default",
    "share_block_commenter",
    "share_can_receive_link_emails",
    "share_engagement_features",
    "share_get_insights",
    "share_get_link_settings",
    "share_get_link_visit_emails",
    "share_get_notification_preferences",
    "share_get_reactions",
    "share_link_settings_default",
    "share_list_comments",
    "share_switches_in_plan",
    "share_unblock_commenter",
    "share_viewer_visits",
];

/// The tray popover's own commands, on top of [`CAPTURE_WINDOW_COMMANDS`]
/// (it starts captures and opens the editor).
pub const TRAY_PANEL_COMMANDS: &[&str] = &[
    "app_close",
    "capture_annotate_latest",
    "capture_annotate_open_latest",
    "capture_annotate_pick",
    "capture_editor_close",
    "capture_editor_context",
    "capture_editor_copy",
    "capture_editor_copy_saved_link",
    "capture_editor_image",
    "capture_editor_open_file",
    "capture_editor_save",
    "capture_editor_save_preference",
    "capture_editor_set_save_preference",
    "chat_get_unread_count",
    "copy_file_share_link",
    "get_block_status",
    "get_platform_info",
    "get_recent_captures",
    "get_recent_uploads",
    "get_storage_overview",
    "get_tray_menu_data",
    "get_tray_thumbnail",
    "get_unread_count",
    "hcfs_list_shares",
    "hide_tray_panel",
    "link_activity_recent",
    "open_update_from_tray",
    "resolve_file_path",
    "reveal_drive_in_finder",
    "reveal_path_in_file_manager",
    "save_file_to_desktop",
    "sp_get_snapshot",
    "update_available_version",
    "webview_reload_due",
];

/// Whether the small window labelled `window` may call `command`: only what
/// its list names. A window this file does not know is refused everything,
/// so a new window starts with nothing rather than with every command.
fn small_window_allows(window: &str, command: &str) -> bool {
    use crate::capture::commands::{
        AREA_LABEL, BUBBLE_CONTROLS_LABEL, CAMERA_LABEL, CONTROLS_LABEL, OVERLAY_LABEL_PREFIX, PILL_TIP_LABEL, PREVIEW_LABEL,
    };
    let capture = CAPTURE_WINDOW_COMMANDS.contains(&command);
    if window == crate::tray::panel::PANEL_LABEL {
        capture || TRAY_PANEL_COMMANDS.contains(&command)
    } else if window == PREVIEW_LABEL {
        capture || CAPTURE_PREVIEW_COMMANDS.contains(&command)
    } else if [CONTROLS_LABEL, CAMERA_LABEL, BUBBLE_CONTROLS_LABEL, PILL_TIP_LABEL, AREA_LABEL].contains(&window)
        || window.strip_prefix(OVERLAY_LABEL_PREFIX).is_some_and(|display| !display.is_empty())
    {
        capture
    } else {
        false
    }
}

/// Whether the window labelled `window` may call `command`: the main window
/// anything; any other window only what its list names, and never a command
/// in [`MAIN_WINDOW_ONLY`] (kept as a second layer, so a careless addition to
/// a list still cannot hand a small window a sensitive command).
pub fn allowed(command: &str, window: &str) -> bool {
    window == MAIN_WINDOW || (!MAIN_WINDOW_ONLY.contains(&command) && small_window_allows(window, command))
}

/// Wrap the generated invoke handler so every window other than the main one
/// gets only what [`allowed`] lets it call. A refusal is logged and rejected
/// with a `Validation` error, like any other bad request.
pub fn main_window_only<R, H>(handler: H) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static
where
    R: Runtime,
    H: Fn(Invoke<R>) -> bool + Send + Sync + 'static,
{
    move |invoke: Invoke<R>| {
        let command = invoke.message.command();
        let window = invoke.message.webview_ref().label();
        if allowed(command, window) {
            return handler(invoke);
        }
        tracing::warn!(command, window, "refused a command this window may not call");
        invoke
            .resolver
            .reject(AppError::Validation(format!("{command} can't be used from this window")));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_may_call_everything() {
        for command in MAIN_WINDOW_ONLY {
            assert!(allowed(command, MAIN_WINDOW), "{command}");
        }
        assert!(allowed("capture_state", MAIN_WINDOW));
    }

    #[test]
    fn other_windows_are_refused_the_sensitive_commands() {
        for window in ["tray-panel", "capture-preview", "capture-overlay-1", "capture-controls", "capture-camera"] {
            for command in [
                "get_drive_mnemonic",
                "copy_secret_to_clipboard",
                "chat_derive_secret_storage_key",
                "delete_files",
                "move_to_trash",
                "empty_trash",
                "export_file",
                "subscribe_drive_plan",
                "restore_session",
                "download_remote_file",
                "cache_remote_file",
                "read_preview_bytes",
                "check_preview_archive",
                "prepare_motion_photo_preview",
                "get_thumbnail",
                "open_in_default_app",
                "rename_entry",
                "rename_remote_file",
                "rename_remote_folder",
                "move_entries",
                "move_between_drives",
                "list_sync_folder",
                "list_sync_folder_grouped",
                "add_file",
                "add_folder",
                "add_files",
                "upload_files_to_remote_folder",
                "upload_folder_to_remote_folder",
                "upload_ticket_attachment",
                "chat_gif_download",
                "hcfs_create_share",
                "share_add_recipient_links",
                "create_drive_invite",
                "approve_email_invite",
                "sync_with_conflict_resolutions",
                "create_vm",
                "vpn_connect",
                "add_exclude_pattern",
                "sp_skip_file",
                "set_stars",
                "saved_ndas_save",
                "stop_block_subscription",
                "chat_clear_session",
                "generate_referral_link",
            ] {
                assert!(!allowed(command, window), "{window} must not call {command}");
            }
        }
    }

    #[test]
    fn other_windows_keep_their_own_commands() {
        // A sample of what the small windows really call (see each window's
        // capability file): none of it may be caught by the list.
        for (window, command) in [
            ("tray-panel", "get_tray_menu_data"),
            ("tray-panel", "copy_file_share_link"),
            ("tray-panel", "reveal_path_in_file_manager"),
            ("capture-preview", "capture_preview_revoke_link"),
            ("capture-preview", "share_list_comments"),
            ("capture-overlay-1", "capture_select"),
            ("capture-controls", "capture_stop"),
            ("capture-camera", "capture_camera_set_size"),
        ] {
            assert!(allowed(command, window), "{window} must still call {command}");
        }
    }

    #[test]
    fn a_window_gets_only_its_own_list() {
        // The capture overlay has no business with the tray's data or the
        // preview's Insights, and an unknown window gets nothing at all.
        assert!(!allowed("get_tray_menu_data", "capture-overlay-1"));
        assert!(!allowed("share_list_comments", "capture-controls"));
        assert!(allowed("share_list_comments", "capture-preview"));
        assert!(allowed("capture_state", "capture-camera"));
        for window in ["", "capture-overlay-", "splash", "tray", "capture-editor"] {
            assert!(!allowed("capture_state", window), "{window:?} is not a known window");
        }
        // Not on any list: refused even though it is not main-window-only.
        assert!(!MAIN_WINDOW_ONLY.contains(&"list_ssh_keys"));
        assert!(!allowed("list_ssh_keys", "tray-panel"));
        assert!(allowed("list_ssh_keys", MAIN_WINDOW));
    }

    /// Every list entry is a registered command, unique within its list,
    /// and never also main-window-only (where it would be refused anyway and
    /// the list would mislead its reader).
    #[test]
    fn the_window_lists_are_registered_and_disjoint_from_the_guard() {
        let registered = registered_commands();
        for (name, list) in [
            ("CAPTURE_WINDOW_COMMANDS", CAPTURE_WINDOW_COMMANDS),
            ("CAPTURE_PREVIEW_COMMANDS", CAPTURE_PREVIEW_COMMANDS),
            ("TRAY_PANEL_COMMANDS", TRAY_PANEL_COMMANDS),
        ] {
            let unique: std::collections::HashSet<_> = list.iter().collect();
            assert_eq!(unique.len(), list.len(), "{name} has a duplicate");
            for command in list {
                assert!(registered.contains(command), "{name}: {command} is not registered");
                assert!(!MAIN_WINDOW_ONLY.contains(command), "{name}: {command} is main-window-only");
            }
        }
    }

    #[test]
    fn a_lookalike_label_is_not_the_main_window() {
        assert!(!allowed("get_drive_mnemonic", "main-2"));
        assert!(!allowed("get_drive_mnemonic", "Main"));
        assert!(!allowed("get_drive_mnemonic", ""));
    }

    /// The commands `main.rs` registers, by their last path segment.
    fn registered_commands() -> std::collections::HashSet<&'static str> {
        let main = include_str!("main.rs");
        let start = main.find("generate_handler![").expect("generate_handler! in main.rs");
        let end = start + main[start..].find("])").expect("end of generate_handler!");
        main[start..end]
            .lines()
            .map(|line| line.split("//").next().unwrap_or_default())
            .flat_map(|line| line.split(','))
            .filter_map(|entry| entry.trim().rsplit("::").next())
            .filter(|name| !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'))
            .collect()
    }

    /// The other direction from `every_listed_command_is_registered`: every
    /// registered command that looks sensitive is guarded or was let through
    /// on purpose. Without it a new mint, seal or delete starts out callable
    /// from every window, which is how share minting and invites went
    /// unguarded while their revoke siblings were listed.
    #[test]
    fn every_sensitive_looking_command_is_guarded_or_exempt() {
        let exempt: std::collections::HashSet<&str> = ANY_WINDOW_BY_DESIGN.iter().map(|(c, _)| *c).collect();
        let mut missing: Vec<&str> = registered_commands()
            .into_iter()
            .filter(|c| looks_sensitive(c) && !MAIN_WINDOW_ONLY.contains(c) && !exempt.contains(c))
            .collect();
        missing.sort_unstable();
        assert!(
            missing.is_empty(),
            "add these to MAIN_WINDOW_ONLY, or to ANY_WINDOW_BY_DESIGN with a reason: {missing:?}"
        );
    }

    /// An exemption must name a registered command that is not also guarded,
    /// and must say why, or the list rots into a way around the test.
    #[test]
    fn exemptions_are_real_unguarded_and_explained() {
        let registered = registered_commands();
        for (command, why) in ANY_WINDOW_BY_DESIGN {
            assert!(registered.contains(command), "{command} is not registered in main.rs");
            assert!(!MAIN_WINDOW_ONLY.contains(command), "{command} is both guarded and exempt");
            assert!(looks_sensitive(command), "{command} need not be exempt: nothing flags it");
            assert!(why.len() > 20, "{command} needs a reason");
        }
    }

    /// The classifier catches each family that once went unguarded. If one of
    /// these stops matching, the reverse test above stops watching that family.
    #[test]
    fn the_classifier_catches_the_families_that_went_unguarded() {
        for command in [
            "hcfs_create_share",
            "hcfs_reshare_folder_link",
            "share_set_gate",
            "share_remove_nda",
            "create_drive_invite",
            "approve_email_invite",
            "change_drive_member_role",
            "replace_folder_grants",
            "create_vm",
            "reboot_vm",
            "vpn_open_vm_connection",
            "delete_files",
            "get_drive_mnemonic",
            "chat_sign_out",
        ] {
            assert!(looks_sensitive(command), "{command}");
        }
        for command in ["get_tray_menu_data", "list_vm_instances", "share_list_comments", "capture_state"] {
            assert!(!looks_sensitive(command), "{command}");
        }
    }

    /// Every entry must name a registered command, or a rename would silently
    /// drop its guard.
    #[test]
    fn every_listed_command_is_registered() {
        let registered = registered_commands();
        for command in MAIN_WINDOW_ONLY {
            assert!(registered.contains(command), "{command} is not registered in main.rs");
        }
        let unique: std::collections::HashSet<_> = MAIN_WINDOW_ONLY.iter().collect();
        assert_eq!(unique.len(), MAIN_WINDOW_ONLY.len(), "duplicate entry");
    }

    #[test]
    fn main_rs_wraps_the_handler() {
        let main = include_str!("main.rs");
        assert!(
            main.contains("invoke_handler(crate::ipc_guard::main_window_only(tauri::generate_handler!["),
            "the invoke handler must go through main_window_only"
        );
    }
}
