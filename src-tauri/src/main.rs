// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Hippius Desktop — Tauri 2.0 backend entry point.
//!
//! This binary is the sole entry point for the desktop app. It initializes
//! the Tauri runtime, registers all IPC commands, sets up the SQLite database,
//! and starts platform-specific services (deep links).
//!
//! **Note**: `lib.rs` in this crate is a vestigial template file — this `main.rs`
//! is the actual application entry point.

mod api;
pub mod app_lifecycle;
mod app_state;
pub mod auth;
pub mod billing;
pub mod blockchain;
pub mod capture;
pub mod chat;
mod cli;
pub mod console_access;
pub mod crypto;
pub mod devices;
pub mod diagnostics;
pub mod error;
#[cfg(any(unix, windows))]
pub mod finder_bridge;
pub mod infra;
mod ipc_guard;
pub mod media_preview;
mod navigation_guard;
pub mod notifications;
pub mod power;
pub mod preview_archive;
pub mod process_memory;
pub mod recovery;
pub mod recovery_binding;
mod recovery_proof;
pub mod recovery_seed_backup;
pub mod release_channel;
pub mod runtime_watchdog;
pub mod shared_drives;
pub mod shares;
pub mod splash;
pub mod sync;
#[cfg(test)]
mod test_helpers;
pub mod tray;
pub mod updates;
mod utils;
pub mod video_engine;
pub mod video_stream;
pub mod vpn;
pub mod webview_refresh;

use crate::auth::login::login_with_mnemonic;
use crate::auth::logout::logout_full;
use crate::auth::oauth::{complete_oauth_flow, parse_oauth_deep_link, start_oauth_flow};
use crate::auth::session_restore::restore_session;
use crate::auth::ssh_keys::{create_ssh_key, delete_ssh_key, list_ssh_keys};
use crate::billing::charts::calculate_storage_capacity;
use crate::billing::credits::get_user_credits;
use crate::billing::drive_plans::{
    cancel_drive_subscription, change_drive_plan, get_drive_checkout_intent, get_drive_plans, get_drive_subscription, get_drive_subscription_history,
    set_drive_funding, start_drive_card_checkout, subscribe_drive_plan,
};
use crate::billing::eligibility::check_action_eligibility;
use crate::billing::queries::{get_add_credit_events, get_drive_storage_stats};
use crate::billing::storage_overview::get_storage_overview;
use crate::billing::subscriptions::{create_subscription, get_customer_portal_url, get_subscription_data};
use crate::blockchain::queries::{generate_referral_link, get_referral_links};
use crate::blockchain::runtime::{get_wss_endpoint, test_rpc_endpoint_command, update_wss_endpoint_command};
use crate::blockchain::subscription::{get_block_status, start_block_subscription};
use crate::console_access::validate_recovery_password;
use crate::infra::vm::{
    create_vm, get_vm_instance, list_vm_applications, list_vm_flavors, list_vm_images, list_vm_instances, reboot_vm, start_vm, stop_vm, terminate_vm,
};
use crate::media_preview::{check_preview_archive, open_in_default_app, prepare_motion_photo_preview, read_preview_bytes, resolve_drive_file_source};
use crate::notifications::credits::{
    check_low_credit_notification_live, create_credit_notifications, create_sync_notification, process_credit_events,
};
use crate::notifications::crud::{
    add_notification, clear_all_notifications, delete_all_notifications, delete_notification, get_local_enabled_notification_types,
    get_local_notification_preferences, get_unread_count, hippius_version_notification_exists, list_notifications, mark_all_notifications_read,
    mark_notification_read, mark_notification_unread, update_local_notification_preferences,
};
use crate::notifications::settings::{get_notification_settings, update_notification_settings};
use crate::recovery::{
    change_recovery_password, check_recovery_state, has_pending_rotation, mark_recovery_skipped, recover_mnemonic, reset_unlock_password,
    restore_with_mnemonic, resume_recovery_password_rotation, seal_and_upload_mnemonic,
};
use crate::recovery_binding::{cancel_account_recovery, list_recoverable_accounts, recover_account_files};
use crate::sync::cloud_drive::create_cloud_drive;
use crate::sync::control::{reveal_drive_in_finder, trigger_sync_now};
use crate::sync::device::{get_device_name, set_device_name};
use crate::sync::drive_summaries::{get_file_type_summary, get_source_summary};
use crate::sync::files::{
    add_file, add_files, add_folder, allow_asset_scope, create_sync_folder, delete_files, export_file, export_folder_zip, filter_file_entries,
    find_upload_clashes, get_recent_files, get_user_files, list_sync_folder, list_sync_folder_grouped, move_entries, rename_entry, resolve_file_info,
    resolve_file_path, search_user_files_recursive,
};
use crate::sync::folders::{delete_remote_folder, get_sync_folders_with_stats, list_remote_folders, restore_remote_folders};
use crate::sync::lifecycle::{
    add_local_sync_folder, auto_init_sync, initialize_sync, pause_drive, remove_drive, resume_drive, setup_and_init_sync, stop_sync,
};
use crate::sync::mnemonic::{ensure_sync_mnemonic, get_drive_mnemonic};
use crate::sync::part_hashes::get_file_part_hashes;
use crate::sync::paths::{get_sync_path, remove_sync_path};
use crate::sync::progress::{sp_clear_all_data, sp_dismiss_sync_widget, sp_get_snapshot};
use crate::sync::recent_uploads::{get_recent_captures, get_recent_uploads, search_files, search_files_in_drive};
use crate::sync::rekey_probe::probe_rekey_recovery;
use crate::sync::remote::{
    cache_remote_file, download_remote_file, folder_grant_stats, get_thumbnail, list_remote_folder_files, list_remote_folder_grouped,
    locate_remote_folder_entry,
};
use crate::sync::remote_rename::{create_remote_folder, rename_remote_file, rename_remote_folder};
use crate::sync::remote_upload::{upload_files_to_remote_folder, upload_folder_to_remote_folder};
use crate::sync::status::{app_close, get_all_drive_statuses, get_sync_engine_health};
use crate::sync::sync_state::get_sync_state;
use crate::tray::panel::{hide_tray_panel, toggle_tray_panel, tray_set_signed_in};
use crate::updates::{
    check_for_update, current_release_channel, install_update, note_update_prompted, open_update_from_tray, release_channel_status, restart_blockers,
    spawn_background_update_checks, switch_release_channel, update_available_version,
};
use crate::utils::app_location::is_app_translocated;
use crate::utils::logs::attach_logs_to_ticket;
use crate::utils::platform_info::get_platform_info;
use crate::utils::preferences::{get_user_preference, is_onboarding_done, save_user_preference, set_onboarding_done};
use crate::utils::reveal::reveal_path_in_file_manager;
use crate::utils::support::{
    create_support_ticket, get_support_ticket_messages, list_support_tickets, post_ticket_message, update_support_ticket, upload_ticket_attachment,
};
use crate::utils::tray_menu::get_tray_menu_data;
use crate::vpn::commands::{vpn_close_vm_connection, vpn_connect, vpn_disconnect, vpn_list_connections, vpn_open_vm_connection, vpn_status};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions, SqliteSynchronous};
use tauri::{Builder, Emitter, Manager, Wry, path::BaseDirectory};
#[cfg(target_os = "linux")]
use tauri_plugin_deep_link::DeepLinkExt;
use tracing::{debug, error, info, warn};

/// Load environment variables from `.env` file(s) in development builds.
/// Release builds load only the bundled resource `.env` during Tauri setup.
fn load_env() {
    #[cfg(debug_assertions)]
    {
        let _ = dotenvy::dotenv();
        let manifest_dir = env!("CARGO_MANIFEST_DIR");
        let env_path = format!("{manifest_dir}/.env");
        let _ = dotenvy::from_filename(env_path);
    }
}

/// Sanitize single-instance `argv` entries before logging so deep-link query
/// strings are never written to on-disk logs.
fn redact_argv_for_log(argv: &[String]) -> Vec<&str> {
    argv.iter()
        .map(|arg| {
            if arg.get(..13).is_some_and(|p| p.eq_ignore_ascii_case("hippiusapp://")) {
                crate::auth::oauth::deep_link_public_part(arg)
            } else {
                arg.as_str()
            }
        })
        .collect()
}

/// Initializes tracing with a stdout layer plus a daily rolling-file layer
/// under `$HOME/.hippius/logs/` (files named `hippius.YYYY-MM-DD.log`).
///
/// Returns `Some(WorkerGuard)` when the rolling-file writer is enabled, or
/// `None` when file logging was skipped (see below). When present, the caller
/// MUST hold the guard for the whole process lifetime: dropping it flushes the
/// background writer thread and then stops it, so any log emitted afterwards
/// is silently lost. Binding it to a `main`-scoped local is the crate's
/// documented idiom and keeps it alive exactly as long as the app runs.
///
/// File logging is best-effort — if the home directory can't be resolved or
/// the appender can't be created, the file layer is skipped and logging falls
/// back to stdout-only rather than aborting startup. `Option<Layer>` is a
/// no-op `Layer` when `None`, so the registry wiring is identical either way.
///
/// Retention: `max_log_files(7)` prunes on the rotation/write path, not at
/// startup (a known tracing-appender limitation), so a long-idle install may
/// briefly keep more than seven files until the next write. The log-bundling
/// step caps the number and size of files it ships independently, so this is
/// harmless here.
///
/// [`WorkerGuard`]: tracing_appender::non_blocking::WorkerGuard
fn init_logging() -> Option<tracing_appender::non_blocking::WorkerGuard> {
    use tracing_subscriber::{EnvFilter, fmt, prelude::*};

    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("warn,hcfs_client=info,Hippius=info"));
    let stdout_layer = fmt::layer().with_target(true).with_file(false).with_line_number(false);

    let (file_layer, guard) = match dirs::home_dir() {
        Some(home) => {
            let log_dir = home.join(".hippius").join("logs");
            match tracing_appender::rolling::RollingFileAppender::builder()
                .rotation(tracing_appender::rolling::Rotation::DAILY)
                .filename_prefix("hippius")
                .filename_suffix("log")
                .max_log_files(7)
                .build(&log_dir)
            {
                Ok(appender) => {
                    // Every line is scrubbed before it reaches the file, and the
                    // files are kept 0600: see `utils::logs::RedactingWriter`.
                    let writer = crate::utils::logs::RedactingWriter::new(appender, log_dir.clone());
                    let (non_blocking, guard) = tracing_appender::non_blocking(writer);
                    // `with_ansi(false)`: files are read as plain text (and shipped to
                    // support), so colour escape codes would be noise.
                    let layer = fmt::layer().with_ansi(false).with_target(true).with_writer(non_blocking);
                    (Some(layer), Some(guard))
                }
                // Tracing isn't initialized yet and `print_stderr` is denied, so the
                // setup error can't be surfaced here; degrade quietly to stdout-only.
                Err(_) => (None, None),
            }
        }
        None => (None, None),
    };

    tracing_subscriber::registry().with(filter).with(stdout_layer).with(file_layer).init();

    guard
}

#[expect(clippy::too_many_lines, reason = "Tauri builder chain: handler registration must stay together")]
fn main() {
    // Shell-extension "Share" click, forwarded as a CLI invocation: talk to the
    // running app over the bridge socket and exit BEFORE booting the UI. The
    // Linux file-manager action files invoke `hippius --finder-share <abs-path>`.
    // This is the same binary in a short-lived second mode (the one-binary
    // requirement — no separate helper ships).
    #[cfg(unix)]
    {
        let args: Vec<String> = std::env::args().collect();
        if let Some(pos) = args.iter().position(|a| a == "--finder-share") {
            let Some(path) = args.get(pos + 1) else {
                use std::io::Write;
                let _ = writeln!(std::io::stderr(), "hippius: --finder-share requires a path argument");
                std::process::exit(2);
            };
            crate::finder_bridge::cli::run(path); // never returns
        }
    }

    // The capture recorder child (`--capture-recorder`, Windows and Linux):
    // the app starts its own executable in this mode to record, so a crashing
    // encoder takes the child and not the app. It speaks JSON on stdin and
    // stdout and must not start a window, tray, single-instance or deep-link
    // handler, so it branches before everything else. Pinned by
    // `tests/capture_wiring.rs`.
    if crate::cli::argv_requests_recorder(std::env::args().skip(1)) {
        let code = crate::capture::recorder_child::run(std::env::args().skip(1));
        std::process::exit(code);
    }

    // `--version` / `-V` must not boot the UI. Inspected *after*
    // `--finder-share` so a file-manager share click still wins if both
    // flags appear. `skip(1)` drops argv[0] so a strangely named binary
    // cannot count as the flag. `return` (not `process::exit`) so a piped
    // stdout flush lands. Pinned by `tests/cli_version_wiring.rs`.
    if crate::cli::argv_requests_version(std::env::args().skip(1)) {
        let _ = crate::cli::write_version(&mut std::io::stdout());
        return;
    }

    load_env();

    // Linux: where PipeWire's `pipewiresrc` is too old to open a camera,
    // cameras open through V4L2 (`capture::camera_provider`). It sets an
    // environment variable, so it runs here, before any thread starts.
    #[cfg(target_os = "linux")]
    let camera_provider = crate::capture::camera_provider::apply();

    // Linux: the app id GNOME matches windows to the installed app by, set
    // before GTK starts (`utils::app_id` says why).
    crate::utils::app_id::apply();
    // Linux: on GNOME's Wayland session, connect through XWayland so the
    // recording pill and camera bubble can stay on top (`utils::display_backend`
    // says why). Before GTK starts; logged once logging is up. The recorder
    // child and the CLI modes above open no window and never get here.
    let display_backend = crate::utils::display_backend::apply();

    // Initialize tracing (stdout + daily rolling file under ~/.hippius/logs/).
    // The guard must outlive the app so the non-blocking file writer keeps
    // flushing — see `init_logging`. Holding it in this `main` local does that.
    let _log_guard = init_logging();
    info!(?display_backend, "display backend chosen");

    // A packaged app's stderr goes nowhere, so an uncaptured panic is the one
    // event guaranteed to be missing from a support bundle. Installed after
    // logging init so the hook's error! has a subscriber to land in.
    diagnostics::install_panic_hook();
    // Linux: GTK's and GLib's own warnings and fatal errors into the same log
    // (and a fatal one straight to `crash.log`), not only to stderr.
    #[cfg(target_os = "linux")]
    diagnostics::install_glib_log_bridge();

    // Which build wrote this log file — support's first question. The bundle
    // also carries the same facts as system-info.txt, for logs old enough
    // that this line has rotated out.
    let identity = diagnostics::build_identity();
    info!(
        version = identity.version,
        channel = %identity.channel,
        os = identity.os,
        arch = identity.arch,
        "Application starting"
    );
    #[cfg(target_os = "linux")]
    camera_provider.log();

    // hcfs hashes and encrypts on a rayon pool it owns, and that pool runs at
    // FULL priority on every core unless the host opts out. The default is
    // deliberate on their side — a library must not deprioritise its embedder's
    // work uninvited — which makes this call the desktop's half of the contract:
    // we are the only party that knows there is a window to keep painting.
    // Without it, adding a large folder pins every core at default priority and
    // the UI stops responding, which is the entire bug the pinned rev fixes.
    //
    // It must run before the first scan/encrypt, so it sits here rather than in
    // `.setup()`: the policy is read when the pool is first built, and the first
    // build wins. `configure` reports the policy already in force instead of
    // no-op'ing, so a call that lands too late is a visible warning rather than
    // the silent "the cap never applied" this whole mechanism exists to avoid.
    if let Err(active) = hcfs_client::cpu_pool::configure(hcfs_client::cpu_pool::CpuPolicy::Background) {
        warn!(?active, "hcfs CPU policy was already fixed; the UI priority cap is NOT in effect");
    }

    // A launch at login (`--hidden`) keeps the window in the tray. Decided
    // before the builder so the window is created hidden, not shown and then
    // hidden (see `app_lifecycle::launch`).
    let launched_hidden = crate::app_lifecycle::launch::decide_at_start();
    info!(launched_hidden, "launch mode");

    let builder = Builder::default()
        // Read by the window-event handler (closing hides to the tray only
        // where a tray icon is shown), so managed before any window exists.
        .manage(crate::app_lifecycle::Lifecycle::new(launched_hidden))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        // Screen capture copies the share link it mints; Rust-side only, so no
        // webview capability grants clipboard access.
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        // Open at login, always starting hidden. Settings drives it through
        // `app_lifecycle::open_at_login`; no webview is granted its commands.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(crate::app_lifecycle::launch::HIDDEN_FLAG)
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let safe_argv = redact_argv_for_log(&argv);
            info!("Another instance attempted to start with argv: {:?}", safe_argv);
            // `hippius --capture`: a keyboard shortcut in the desktop's own
            // settings (Wayland without a shortcut portal). It does what the
            // capture shortcut does and nothing else; bringing the main
            // window forward would put it in a recording.
            if crate::cli::argv_requests_capture(&argv) {
                crate::capture::commands::on_shortcut(app);
                return;
            }
            // `hippius --record`: the Record shortcut, bound the same way.
            if crate::cli::argv_requests_record(&argv) {
                crate::capture::commands::on_record_shortcut(app);
                return;
            }
            // The login entry starting while the app already runs: it is
            // meant to stay in the tray, so the window is left alone.
            if crate::app_lifecycle::launch::argv_requests_hidden(argv.iter().skip(1)) {
                return;
            }
            if let Some(window) = app.get_webview_window("main") {
                if let Err(e) = window.unminimize() {
                    debug!("Failed to unminimize window: {e}");
                }
                if let Err(e) = window.show() {
                    debug!("Failed to show window: {e}");
                }
                if let Err(e) = window.set_focus() {
                    debug!("Failed to set window focus: {e}");
                }
                // Opened again mid-recording (the app grid, a launcher): the
                // user took the app back, so the recording's end leaves it up
                // even where the desktop withholds the keyboard from it.
                crate::capture::commands::on_main_window_focused(app);
            }
            // On macOS, a URL-forwarder helper sends deep link URLs
            // via the single-instance socket as argv entries.
            // Detect and re-emit them so the frontend deep-link
            // handler picks them up.
            for arg in &argv {
                if arg.starts_with("hippiusapp://") {
                    // Log only the scheme+path: a direct-grant OAuth callback
                    // carries the bearer token in the query string, and the
                    // full URL used to land in the on-disk log (audit S-1).
                    info!("Deep link URL detected: {}", crate::auth::oauth::deep_link_public_part(arg));
                    let _ = app.emit("deep-link://new-url", vec![arg]);
                    break;
                }
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        // No window loads anything but the app's own pages: see `navigation_guard`.
        .plugin(crate::navigation_guard::plugin())
        // The tray icon's clicks reach Rust here, whatever state the webview
        // that made the icon is in (see `tray::panel::on_tray_icon_event`).
        .on_tray_icon_event(|app, event| crate::tray::panel::on_tray_icon_event(app, &event))
        // Sensitive commands answer the main window only: see `ipc_guard`.
        .invoke_handler(crate::ipc_guard::main_window_only(tauri::generate_handler![
            // Team chat (Rust half: gate, OIDC bridge, keyring session, 4S key, native surfaces)
            chat::config::chat_get_config,
            chat::keys::chat_derive_secret_storage_key,
            chat::session::chat_get_session,
            chat::session::chat_clear_session,
            chat::sign_in::chat_begin_sign_in,
            chat::sign_in::chat_complete_sign_in,
            chat::sign_in::chat_cancel_sign_in,
            chat::sign_in::chat_refresh_tokens,
            chat::sign_in::chat_sign_out,
            chat::notify::chat_notify_message,
            chat::notify::chat_set_unread_badge,
            chat::notify::chat_get_unread_count,
            chat::notify::chat_get_notifications_enabled,
            chat::notify::chat_set_notifications_enabled,
            chat::attachments::chat_save_attachment,
            chat::backend::chat_gifs_search,
            chat::backend::chat_gifs_featured,
            chat::backend::chat_gif_download,
            chat::backend::chat_create_workspace_invite,
            chat::backend::chat_accept_workspace_invite,
            chat::backend::chat_preview_workspace_invite,
            // Sync control (hcfs-client)
            initialize_sync,
            add_local_sync_folder,
            setup_and_init_sync,
            stop_sync,
            remove_drive,
            pause_drive,
            resume_drive,
            trigger_sync_now,
            crate::sync::mass_delete::restore_mass_delete,
            crate::sync::mass_delete::confirm_mass_delete,
            crate::sync::mass_delete::get_mass_delete_holds,
            crate::sync::empty_remote_prompt::confirm_empty_remote,
            crate::sync::empty_remote_prompt::get_empty_remote_drives,
            reveal_drive_in_finder,
            reveal_path_in_file_manager,
            crate::utils::desktop_copy::save_file_to_desktop,
            auto_init_sync,
            get_sync_folders_with_stats,
            crate::sync::root_host::sync_root_host,
            // Sync status
            get_sync_engine_health,
            get_all_drive_statuses,
            get_sync_state,
            // File operations
            add_file,
            add_files,
            find_upload_clashes,
            add_folder,
            delete_files,
            rename_entry,
            move_entries,
            crate::sync::drive_move::list_move_destinations,
            crate::sync::drive_move::move_between_drives,
            crate::sync::trash::move_to_trash,
            crate::sync::trash::undo_move_to_trash,
            crate::sync::trash::release_trash_hold,
            crate::sync::trash::list_trash,
            crate::sync::trash::list_trash_item_files,
            crate::sync::trash::restore_trash_items,
            crate::sync::trash::delete_trash_items_forever,
            crate::sync::trash::empty_trash,
            crate::sync::trash::delete_files_forever,
            crate::sync::trash::setting::set_skip_trash,
            crate::sync::trash::setting::get_trash_delete_rules,
            crate::sync::favorites::set_star,
            crate::sync::favorites::set_stars,
            crate::sync::favorites::list_starred,
            crate::sync::favorites::star_scopes,
            crate::devices::commands::list_account_devices,
            crate::devices::commands::unlink_account_device,
            crate::devices::file_details::get_file_source_details,
            crate::sync::drive_move::cancel_drive_move,
            create_sync_folder,
            list_sync_folder,
            list_sync_folder_grouped,
            get_recent_files,
            get_recent_uploads,
            get_recent_captures,
            crate::tray::thumbnail::get_tray_thumbnail,
            search_files,
            get_user_files,
            filter_file_entries,
            search_user_files_recursive,
            export_file,
            export_folder_zip,
            resolve_file_path,
            resolve_file_info,
            allow_asset_scope,
            // App lifecycle
            app_close,
            // Substrate / blockchain
            get_sync_path,
            remove_sync_path,
            get_wss_endpoint,
            update_wss_endpoint_command,
            test_rpc_endpoint_command,
            // Splash terminal handshake — no-op the splash UI awaits
            // before dismissing itself.
            crate::splash::finish_splash,
            // HCFS mnemonic management
            get_drive_mnemonic,
            ensure_sync_mnemonic,
            // Billing auth (Ethereum challenge-response)
            crate::auth::billing_auth::ensure_billing_auth,
            // HCFS config commands
            crate::sync::config::save_hcfs_config,
            crate::sync::config::get_hcfs_config,
            // Selective sync (exclusion patterns)
            crate::sync::selective::list_exclude_patterns,
            crate::sync::selective::add_exclude_pattern,
            crate::sync::selective::remove_exclude_pattern,
            crate::sync::selective::apply_sync_selection,
            // Failure resolution (skip / exclude / retry)
            crate::sync::failure_commands::sp_skip_file,
            crate::sync::failure_commands::sp_exclude_file,
            crate::sync::failure_commands::sp_retry_file,
            crate::sync::failure_commands::sp_dismiss_failed_files,
            crate::sync::failure_commands::get_drive_failures,
            crate::sync::failure_commands::retry_file_failure,
            crate::sync::failure_commands::clear_file_failure,
            crate::sync::failure_commands::retry_all_failures,
            // Stage & conflict resolution
            crate::sync::control::stage_changes,
            crate::sync::control::sync_with_conflict_resolutions,
            crate::sync::control::cancel_review,
            // Encrypted backup
            crate::sync::mnemonic::create_encrypted_backup,
            crate::utils::secret_clipboard::copy_secret_to_clipboard,
            // Remote folder discovery
            list_remote_folders,
            restore_remote_folders,
            delete_remote_folder,
            // Remote folder browsing & one-off download
            list_remote_folder_files,
            // Read-only: which keys open a re-keyed drive's remote files
            probe_rekey_recovery,
            upload_files_to_remote_folder,
            upload_folder_to_remote_folder,
            search_files_in_drive,
            get_file_type_summary,
            get_source_summary,
            rename_remote_file,
            get_file_part_hashes,
            rename_remote_folder,
            create_remote_folder,
            create_cloud_drive,
            list_remote_folder_grouped,
            locate_remote_folder_entry,
            folder_grant_stats,
            download_remote_file,
            cache_remote_file,
            get_thumbnail,
            prepare_motion_photo_preview,
            read_preview_bytes,
            check_preview_archive,
            resolve_drive_file_source,
            open_in_default_app,
            // The viewer's video source: the asset URL, or on Linux the
            // loopback stream (WebKitGTK cannot play media from `asset://`).
            crate::video_stream::video_playback_source,
            crate::video_stream::video_stream_release,
            // Previews for videos the webview cannot play (WMV, AVI, MKV, ...):
            // a remuxed copy or a stream converted by the bundled engine.
            crate::video_engine::video_preview_open,
            crate::video_engine::video_preview_close,
            crate::video_engine::video_preview_segment,
            // File sharing (link-based public shares)
            crate::shares::commands::hcfs_create_share,
            crate::shares::commands::hcfs_create_remote_share,
            crate::shares::quick_link::copy_file_share_link,
            crate::shares::quick_link::create_capture_link,
            crate::shares::quick_link::insights_panel_link_default,
            crate::shares::commands::hcfs_create_folder_share,
            crate::shares::commands::hcfs_list_shares,
            crate::shares::commands::hcfs_revoke_share,
            crate::shares::commands::hcfs_set_share_preview,
            crate::shares::commands::hcfs_share_preview_default,
            crate::shares::insights::share_engagement_features,
            crate::shares::insights::share_get_insights,
            crate::shares::insights_csv::share_insights_csv_name,
            crate::shares::insights_csv::share_export_insights_csv,
            crate::shares::folder_insights::folder_share_get_insights,
            crate::shares::folder_insights::folder_share_set_insights,
            crate::shares::folder_insights::folder_share_insights_csv_name,
            crate::shares::folder_insights::folder_share_export_insights_csv,
            crate::shares::link_activity::share_link_activity,
            crate::shares::link_alerts::link_activity_recent,
            crate::shares::insights::share_list_comments,
            crate::shares::insights::share_delete_comment,
            crate::shares::insights::share_block_commenter,
            crate::shares::insights::share_unblock_commenter,
            crate::shares::insights::share_get_reactions,
            crate::shares::insights::share_get_link_settings,
            crate::shares::insights::share_set_link_settings,
            crate::shares::expiry_date::share_expiry_day_range,
            crate::shares::expiry_date::share_set_expiry_date,
            crate::shares::viewer_visits::share_viewer_visits,
            crate::shares::gate::share_get_gate,
            crate::shares::gate::share_set_gate,
            crate::shares::gate::share_parse_gate_entries,
            crate::shares::gate::share_remove_gate,
            crate::shares::nda::share_get_nda,
            crate::shares::nda::share_set_nda,
            crate::shares::nda::share_remove_nda,
            crate::shares::nda::share_nda_accepts,
            crate::shares::saved_ndas::saved_ndas_list,
            crate::shares::saved_ndas::saved_ndas_save,
            crate::shares::saved_ndas::saved_ndas_rename,
            crate::shares::saved_ndas::saved_ndas_remove,
            crate::shares::nda_records::share_nda_accepts_csv_name,
            crate::shares::nda_records::share_nda_record_name,
            crate::shares::nda_records::share_export_nda_accepts_csv,
            crate::shares::nda_records::share_save_nda_record,
            crate::shares::recipients::share_recipient_links,
            crate::shares::recipients::share_add_recipient_links,
            crate::shares::recipients::share_revoke_recipient_link,
            crate::shares::recipients::share_retry_recipient_nda,
            crate::shares::recipients::share_group_insights,
            crate::shares::insights::share_link_settings_default,
            crate::shares::insights::share_switches_in_plan,
            crate::shares::insights::share_get_notification_preferences,
            crate::shares::insights::share_set_notification_preferences,
            crate::shares::link_emails::share_get_link_visit_emails,
            crate::shares::link_emails::share_set_link_visit_emails,
            crate::shares::insights::share_can_receive_link_emails,
            crate::shares::commands::hcfs_update_share_expiry,
            crate::shares::commands::hcfs_list_folder_shares,
            crate::shares::commands::hcfs_reshare_folder_link,
            crate::shares::commands::hcfs_revoke_folder_share,
            crate::shares::commands::hcfs_revoke_folder_share_by_hash,
            crate::shares::commands::hcfs_update_folder_share_expiry_by_hash,
            crate::shares::commands::hcfs_update_folder_share_expiry,
            crate::shares::commands::hcfs_generate_share_password,
            crate::shares::commands::hcfs_list_share_history,
            crate::shares::commands::hcfs_remove_share_history,
            crate::shares::commands::hcfs_clear_share_history,
            crate::shares::capabilities::hcfs_get_capabilities,
            // The Help page's System status card.
            crate::api::service_status::get_service_status,
            // Shared drives (owner invites/members + member add/leave).
            crate::shared_drives::commands::create_drive_invite,
            crate::shared_drives::commands::list_drive_members,
            crate::shared_drives::commands::list_drive_folder_grants,
            crate::shared_drives::commands::replace_folder_grants,
            crate::shared_drives::commands::list_share_access,
            crate::shared_drives::commands::list_access_panel,
            crate::shared_drives::commands::create_folder_invite,
            crate::shared_drives::commands::replace_drive_invite,
            crate::shared_drives::commands::remove_drive_member,
            crate::shared_drives::commands::change_drive_member_role,
            crate::shared_drives::commands::list_drive_invites,
            crate::shared_drives::commands::email_drive_invite,
            crate::shared_drives::commands::email_invites_available,
            crate::shared_drives::commands::check_invite_email,
            crate::shared_drives::commands::approve_email_invite,
            crate::shared_drives::auto_seal::start_invite_auto_seal,
            crate::shared_drives::auto_seal::stop_invite_auto_seal,
            crate::shared_drives::auto_seal::nudge_invite_auto_seal,
            crate::shared_drives::commands::list_owned_drive_sharing,
            crate::shared_drives::commands::list_owned_folder_sharing,
            crate::shared_drives::commands::list_shared_drive_stats,
            crate::shared_drives::commands::revoke_drive_invite,
            crate::shared_drives::commands::list_my_drive_memberships,
            crate::shared_drives::commands::list_my_folder_grants,
            crate::shared_drives::commands::leave_shared_drive,
            crate::shared_drives::commands::leave_shared_drive_by_identity,
            crate::shared_drives::commands::add_shared_drive,
            // Shell "Share with Hippius": confirm/cancel the in-app visibility
            // chooser. Registered on all desktop platforms (macOS/Linux socket +
            // Windows named-pipe bridge); gated to `any(unix, windows)` to match
            // the `finder_bridge` module so no other target references it.
            #[cfg(any(unix, windows))]
            crate::finder_bridge::commands::hcfs_finder_confirm_share,
            #[cfg(any(unix, windows))]
            crate::finder_bridge::commands::hcfs_finder_cancel_share,
            // Device settings
            get_device_name,
            set_device_name,
            // Referrals (on-chain)
            get_referral_links,
            generate_referral_link,
            // Console access
            // Account recovery (OAuth-based)
            validate_recovery_password,
            check_recovery_state,
            recover_mnemonic,
            seal_and_upload_mnemonic,
            mark_recovery_skipped,
            change_recovery_password,
            restore_with_mnemonic,
            reset_unlock_password,
            resume_recovery_password_rotation,
            has_pending_rotation,
            crate::recovery_seed_backup::get_recovery_seed_backup,
            crate::recovery_seed_backup::mark_recovery_seed_saved,
            list_recoverable_accounts,
            recover_account_files,
            cancel_account_recovery,
            // Block subscription
            start_block_subscription,
            get_block_status,
            // VM management
            list_vm_flavors,
            list_vm_images,
            list_vm_applications,
            list_vm_instances,
            get_vm_instance,
            create_vm,
            reboot_vm,
            start_vm,
            stop_vm,
            terminate_vm,
            // VM-connection VPN (NetBird, app-scoped, opt-in)
            vpn_status,
            vpn_connect,
            vpn_disconnect,
            vpn_open_vm_connection,
            vpn_close_vm_connection,
            vpn_list_connections,
            // SSH keys
            list_ssh_keys,
            create_ssh_key,
            delete_ssh_key,
            // Billing & credits
            get_user_credits,
            check_action_eligibility,
            get_subscription_data,
            create_subscription,
            get_customer_portal_url,
            // Drive storage plans
            get_drive_plans,
            get_drive_subscription,
            subscribe_drive_plan,
            change_drive_plan,
            cancel_drive_subscription,
            start_drive_card_checkout,
            get_drive_checkout_intent,
            get_drive_subscription_history,
            set_drive_funding,
            crate::billing::payment_switch::get_drive_payment_switch,
            crate::billing::payment_switch::start_drive_payment_switch,
            crate::billing::payment_switch::mark_drive_payment_switch_subscribing,
            crate::billing::payment_switch::clear_drive_payment_switch,
            crate::billing::top_up::start_card_top_up,
            crate::billing::invoices::get_invoices,
            crate::billing::invoices::get_billing_profile,
            crate::billing::invoices::update_billing_profile,
            crate::billing::invoices::save_invoice_pdf,
            // Golden Hippo, the December gift campaign
            crate::billing::golden_hippo::golden_hippo_state,
            crate::billing::golden_hippo::golden_hippo_unwrap,
            get_add_credit_events,
            get_drive_storage_stats,
            get_storage_overview,
            crate::billing::services_status::get_drive_service_status,
            // Notifications
            get_notification_settings,
            update_notification_settings,
            // Support tickets
            list_support_tickets,
            get_support_ticket_messages,
            create_support_ticket,
            update_support_ticket,
            upload_ticket_attachment,
            crate::utils::ticket_attachment::pick_ticket_attachment,
            attach_logs_to_ticket,
            post_ticket_message,
            // OAuth
            start_oauth_flow,
            complete_oauth_flow,
            auth::oauth::confirm_oauth_sign_in,
            auth::oauth::cancel_oauth_sign_in,
            parse_oauth_deep_link,
            // Authentication & crypto
            login_with_mnemonic,
            // Session lifecycle (Rust-managed; frontend gets data via these high-level commands)
            restore_session,
            logout_full,
            get_tray_menu_data,
            // Tray popover panel (replaces the native tray menu)
            toggle_tray_panel,
            tray_set_signed_in,
            crate::tray::status_menu::tray_menu_attached,
            check_for_update,
            note_update_prompted,
            update_available_version,
            open_update_from_tray,
            crate::webview_refresh::webview_reload_due,
            install_update,
            restart_blockers,
            current_release_channel,
            release_channel_status,
            switch_release_channel,
            hide_tray_panel,
            // Screen capture
            crate::capture::commands::capture_start,
            crate::capture::main_window_protection::set_main_window_capture_protected,
            crate::capture::commands::capture_overlay_context,
            crate::capture::commands::capture_overlay_backdrop,
            crate::capture::commands::capture_select,
            crate::capture::commands::capture_pause,
            crate::capture::commands::capture_resume,
            crate::capture::commands::capture_stop,
            crate::capture::commands::capture_cancel,
            crate::capture::commands::capture_state,
            crate::capture::commands::capture_support,
            crate::capture::commands::capture_open_permission_settings,
            crate::capture::commands::capture_open_privacy_settings,
            crate::capture::commands::capture_set_mode,
            crate::capture::commands::capture_set_pending,
            crate::capture::commands::capture_confirm,
            crate::capture::commands::capture_get_options,
            crate::capture::commands::capture_set_options,
            crate::capture::setup::capture_drive_status,
            crate::capture::setup::capture_drive_location,
            crate::capture::setup::capture_drive_create,
            crate::sync::first_folder::first_folder_offer,
            crate::sync::first_folder::first_folder_location,
            crate::sync::first_folder::first_folder_choose,
            crate::sync::first_folder::first_folder_create,
            crate::capture::commands::capture_preview_context,
            crate::capture::commands::capture_preview_pointer,
            crate::capture::commands::capture_preview_start_drag,
            crate::capture::commands::capture_preview_copy_link,
            crate::capture::commands::capture_preview_show_in_folder,
            crate::capture::commands::capture_preview_dismiss,
            crate::capture::commands::capture_preview_retry,
            crate::capture::commands::capture_sync_shortcut,
            crate::capture::commands::capture_get_shortcut,
            crate::capture::commands::capture_set_shortcut,
            crate::capture::commands::capture_configure_shortcut,
            crate::capture::commands::capture_skip_countdown,
            crate::capture::commands::capture_hold_bar,
            crate::capture::commands::capture_area_context,
            crate::capture::commands::capture_area_choose,
            crate::capture::commands::capture_controls_context,
            crate::capture::commands::capture_pill_tip,
            crate::capture::commands::capture_pill_tip_now,
            crate::capture::commands::capture_add_desktop_shortcut,
            crate::capture::commands::capture_camera_context,
            crate::capture::commands::capture_set_cameras,
            crate::capture::camera_report::capture_camera_report,
            crate::capture::commands::capture_cameras,
            crate::capture::commands::capture_microphones,
            crate::capture::commands::capture_mic_meter_start,
            crate::capture::commands::capture_mic_meter_stop,
            crate::capture::commands::capture_camera_toggle,
            crate::capture::commands::capture_microphone_state,
            crate::capture::commands::capture_microphone_mute,
            crate::capture::commands::capture_microphone_switch,
            crate::capture::commands::capture_camera_switch,
            crate::capture::commands::capture_controls_menu,
            crate::capture::commands::capture_controls_menu_side,
            crate::capture::commands::capture_panel_fit,
            crate::capture::commands::capture_camera_set_size,
            crate::capture::commands::capture_camera_dismiss,
            crate::capture::commands::capture_share_targets,
            crate::capture::commands::capture_share_done,
            crate::capture::commands::capture_refresh_windows,
            crate::capture::commands::capture_restart,
            crate::capture::commands::capture_request_permission,
            crate::capture::commands::capture_permission_status,
            crate::capture::commands::capture_reset_permission,
            crate::capture::commands::capture_relaunch_for_permission,
            crate::capture::commands::capture_preview_mint_link,
            crate::capture::commands::capture_preview_revoke_link,
            crate::capture::commands::capture_preview_manage_link,
            crate::capture::commands::capture_preview_open_insights,
            crate::capture::commands::capture_preview_reveal,
            crate::capture::commands::capture_preview_save_to_desktop,
            crate::capture::commands::capture_preview_discard,
            crate::capture::commands::capture_limit_upgrade,
            crate::capture::commands::capture_check_recording_start,
            crate::capture::commands::capture_free_plan_notice,
            crate::capture::commands::capture_plan_status,
            crate::capture::commands::capture_plan_retry,
            crate::capture::commands::capture_launch_shortcut,
            crate::capture::commands::capture_preview_upgrade,
            crate::capture::editor::capture_preview_edit,
            crate::capture::editor::capture_editor_open_file,
            crate::capture::editor::capture_editor_context,
            crate::capture::editor::capture_editor_image,
            crate::capture::editor::capture_editor_save,
            crate::capture::editor::capture_editor_copy,
            crate::capture::editor::capture_editor_close,
            crate::capture::editor::capture_editor_save_preference,
            crate::capture::editor::capture_editor_set_save_preference,
            crate::capture::editor::capture_editor_copy_saved_link,
            crate::capture::editor::capture_annotate_pick,
            get_platform_info,
            is_app_translocated,
            // Finder extension enablement. Registered on every platform (they
            // answer `unsupported` off macOS) so the frontend guard needs no
            // platform branch of its own.
            crate::finder_bridge::enablement::finder_extension_state,
            crate::finder_bridge::enablement::open_finder_extension_settings,
            crate::finder_bridge::enablement::enable_finder_extension,
            crate::finder_bridge::enablement::set_finder_extension_preference,
            crate::finder_bridge::enablement::finder_extension_help,
            // Local DB (notifications, onboarding, preferences, app state)
            add_notification,
            list_notifications,
            mark_notification_read,
            mark_notification_unread,
            mark_all_notifications_read,
            delete_notification,
            delete_all_notifications,
            get_unread_count,
            check_low_credit_notification_live,
            process_credit_events,
            create_credit_notifications,
            create_sync_notification,
            hippius_version_notification_exists,
            clear_all_notifications,
            get_local_notification_preferences,
            update_local_notification_preferences,
            get_local_enabled_notification_types,
            is_onboarding_done,
            set_onboarding_done,
            get_user_preference,
            save_user_preference,
            // Sync progress (in-memory tracking)
            sp_clear_all_data,
            sp_get_snapshot,
            sp_dismiss_sync_widget,
            // Chart data formatting
            calculate_storage_capacity,
            // Settings, General: Open at login.
            crate::app_lifecycle::open_at_login::open_at_login_state,
            crate::app_lifecycle::open_at_login::set_open_at_login,
            crate::app_lifecycle::open_at_login::take_open_at_login_notice,
        ]));

    let builder = setup(builder);
    let builder = on_window_event(builder);

    // E2E only: register the in-process WebDriver automation server so the
    // WebdriverIO smoke suite (`e2e/`) can drive a real macOS WKWebView build.
    // Gated behind the off-by-default `e2e-webdriver` feature — the server is
    // unauthenticated localhost automation and must never reach a release
    // artifact. Plugin registration order is irrelevant, so appending it here
    // (after `setup`/`on_window_event`) keeps the gate to a single line.
    #[cfg(feature = "e2e-webdriver")]
    let builder = builder.plugin(tauri_plugin_webdriver::init());

    // The capture bar's system-wide shortcut. Registered later, from Rust, once
    // the saved choice is read (`capture_sync_shortcut`); the plugin only
    // carries the handler. On Linux only an X11 session gets it: a Wayland
    // app cannot grab keys, and binds through the GlobalShortcuts portal.
    #[cfg(any(target_os = "macos", windows))]
    let builder = builder.plugin(crate::capture::shortcut::plugin());
    #[cfg(target_os = "linux")]
    let builder = if crate::capture::shortcut::plugin_grabs_keys() {
        builder.plugin(crate::capture::shortcut::plugin())
    } else {
        builder
    };

    // The app menu names the app "Hippius Drive"; Tauri's default would say
    // "Hippius", its bundle name (see utils::app_name).
    #[cfg(target_os = "macos")]
    let builder = builder.menu(crate::utils::app_name::macos_menu);

    info!("Running Tauri application...");
    let mut context = tauri::generate_context!();
    if launched_hidden {
        for window in &mut context.config_mut().app.windows {
            if window.label == "main" {
                window.visible = false;
            }
        }
    }
    let app = builder.build(context).expect("error while building tauri application");

    app.run(|app_handle, event| {
        match event {
            // macOS dock icon click: the main window comes forward unless it
            // is already up. Mirrors the tray's "Open Hippius" action. Not
            // keyed on `has_visible_windows`: a recording's pill, the capture
            // card and the camera are visible windows, so a Dock click during
            // a recording used to do nothing.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                crate::capture::commands::on_app_reopen(app_handle);
            }

            // Quitting mid-share: every running Finder mint is told to stop,
            // and the quit waits briefly so an outside-folder upload can
            // abort its half-built link on the server instead of being cut
            // off. Which quit waits how long:
            // - the tray's Quit, any `app.exit`, and on Linux and Windows a
            //   main-window close raise `ExitRequested`: the exit is held for up to
            //   FINDER_SHARE_EXIT_GRACE (decision and the double-request
            //   reasoning in `AppState::on_exit_requested`);
            // - macOS Cmd+Q, Dock Quit and logout raise no `ExitRequested`
            //   (tao's `applicationWillTerminate` ends the loop directly), so
            //   `Exit` cancels and blocks for up to FINDER_SHARE_FINAL_WAIT;
            // - a restart is never held (Tauri ignores `prevent_exit` for it)
            //   and gets no wait.
            #[cfg(any(unix, windows))]
            tauri::RunEvent::ExitRequested { api, code, .. } => {
                use crate::app_state::{AppState, ExitDecision};

                // A restart carries this launch's arguments, `--hidden`
                // included: leave the marker that brings the window back
                // when it is on screen now (`app_lifecycle::launch`).
                if code == Some(tauri::RESTART_EXIT_CODE) {
                    crate::app_lifecycle::launch::note_restart(app_handle);
                }

                let ExitDecision::Hold { start_grace } = app_handle.state::<AppState>().on_exit_requested(code) else {
                    return;
                };
                api.prevent_exit();
                if !start_grace {
                    return;
                }
                info!("exit held for running Finder shares to cancel");
                let app = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    app.state::<AppState>().finish_exit_grace(FINDER_SHARE_EXIT_GRACE).await;
                    app.exit(code.unwrap_or(0));
                });
            }

            #[cfg(any(unix, windows))]
            tauri::RunEvent::Exit => {
                let state = app_handle.state::<crate::app_state::AppState>();
                // Stop every video preview's engine and delete converted
                // copies. Best effort: an engine missed here exits on its
                // own when its pipe closes with this process.
                state.video_engine.close_all();
                if state.on_final_exit() {
                    info!("waiting briefly for cancelled Finder shares before exit");
                    // Blocking the main thread is the point: the process ends
                    // when this returns. The mints run on the async runtime's
                    // workers, so they keep making progress meanwhile.
                    tauri::async_runtime::block_on(state.wait_for_finder_mints(FINDER_SHARE_FINAL_WAIT));
                }
            }

            _ => {}
        }
    });
}

/// How long quitting waits for cancelled Finder shares to abort. Short: the
/// abort is one request, and the server reaps an idle link within the hour
/// regardless.
#[cfg(any(unix, windows))]
const FINDER_SHARE_EXIT_GRACE: std::time::Duration = std::time::Duration::from_secs(3);

/// How long the final `Exit` blocks for the same aborts on a quit that
/// raised no `ExitRequested` (macOS Cmd+Q). Shorter than the grace: it
/// blocks the main thread while the OS is already terminating the app.
#[cfg(any(unix, windows))]
const FINDER_SHARE_FINAL_WAIT: std::time::Duration = std::time::Duration::from_secs(1);

// ---------------------------------------------------------------------------
// App setup (was setup.rs)
// ---------------------------------------------------------------------------

/// Window-close dispatcher.
///
/// On macOS, closing the main window (red-X / Cmd+W) hides the window so
/// the app keeps running in the tray; Cmd+Q and the app menu's Quit Hippius
/// let Tauri exit directly.
///
/// On Windows and Linux it hides the window the same way wherever a tray
/// icon is shown to bring it back (`app_lifecycle::tray_host`). On a Linux
/// desktop with no tray host the close is **not** cancelled: the window is
/// destroyed normally and the process quits through
/// [`crate::tray::panel::quit_desktop`], which the tray's Quit Hippius
/// (`app_close`) also uses. The first hide says once that the app is still
/// running (`app_lifecycle::close_notice`).
pub fn on_window_event(builder: Builder<Wry>) -> Builder<Wry> {
    builder.on_window_event(|window, event| {
        // Click-outside dismissal for the tray popover: when the panel loses
        // focus, hide it. Centralized here (rather than in the FE) so the
        // re-open cooldown timestamp is recorded against the same `AppState`
        // that `toggle_tray_panel` reads.
        if let tauri::WindowEvent::Focused(false) = event
            && window.label() == crate::tray::panel::PANEL_LABEL
        {
            crate::tray::panel::on_panel_blur(window.app_handle());
        }

        // The user brought the main window back during a recording: the
        // recording's end must leave it where it is.
        if let tauri::WindowEvent::Focused(true) = event
            && window.label() == "main"
        {
            crate::capture::commands::on_main_window_focused(window.app_handle());
            // A link activity notification's click brings the app forward.
            crate::shares::link_alerts::on_main_window_focused(window.app_handle());
            // Linux: whether a tray icon is shown can change (an extension
            // turned on); ask again, throttled, so the next close is right.
            crate::app_lifecycle::tray_host::refresh(window.app_handle());
        }

        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            // Only intercept the main window. If a future refactor adds a
            // secondary window (e.g. a settings popup), its close button
            // should behave normally and not hide-to-tray the whole app.
            if window.label() != "main" {
                return;
            }

            #[cfg(target_os = "macos")]
            {
                // Hide-to-tray: cancel the close so the process stays alive.
                api.prevent_close();
                info!("Window close requested on macOS — hiding to tray");
                if let Err(e) = window.hide() {
                    warn!("Failed to hide window: {e}");
                }
                // Once per computer: still running, and where Quit is.
                crate::app_lifecycle::close_notice::on_window_hidden(window.app_handle());
            }

            #[cfg(not(target_os = "macos"))]
            {
                // Mid-capture the close is the desktop's (the main window is
                // hidden), not the user's: hide instead of quitting, so the
                // recording is not thrown away with the app. Otherwise the
                // close hides to the tray as on macOS, wherever a tray icon
                // is shown to bring the window back (always on Windows; on
                // Linux while a tray host runs, `app_lifecycle::tray_host`).
                // No exit follows here, so cancelling is safe (H-003 is
                // cancel THEN exit).
                let phase = window.app_handle().state::<crate::app_state::AppState>().capture.current();
                let mid_capture = !crate::capture::own_windows::closing_main_quits(phase);
                if mid_capture || crate::app_lifecycle::tray_host::is_shown(window.app_handle()) {
                    api.prevent_close();
                    info!(?phase, mid_capture, "Window close requested: hiding the main window to the tray");
                    if let Err(e) = window.hide() {
                        warn!("Failed to hide window: {e}");
                    }
                    crate::app_lifecycle::close_notice::on_window_hidden(window.app_handle());
                    return;
                }
                // No tray icon on this desktop (Linux without a tray host):
                // a hidden window could not be brought back, so quit. Do not
                // cancel the close: doing so and then exit(0) from inside
                // the GTK/WebKit handler orphans the process (H-003).
                info!("Window close requested with no tray icon shown: exiting app");
                crate::tray::panel::quit_desktop(window.app_handle());
            }
        }
    })
}

/// Open the application's SQLite pool with desktop-app-tuned PRAGMAs.
///
/// - **WAL** journal mode: readers don't block writers and vice-versa, which
///   matters because every IPC command goes through this pool.
/// - **`synchronous=NORMAL`**: at most one in-flight transaction is lost on
///   power loss, which is acceptable here — all persisted state is
///   re-derivable from server-of-record (HCFS, blockchain).
/// - **`busy_timeout=5s`**: rare contention waits at the driver level instead
///   of surfacing `SQLITE_BUSY` immediately to the IPC caller.
/// - **`foreign_keys=ON`**: enforce referential integrity (off by default in
///   SQLite for backwards compatibility).
/// - **`max_connections=8`**: the IPC fan-in is small; eight is plenty and
///   keeps fd usage tight.
async fn open_db_pool(db_path: &std::path::Path) -> Result<SqlitePool, sqlx::Error> {
    let connect_opts = SqliteConnectOptions::new()
        .filename(db_path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(std::time::Duration::from_secs(5))
        .foreign_keys(true)
        .pragma("cache_size", "-20000");

    let pool = SqlitePoolOptions::new().max_connections(8).connect_with(connect_opts).await?;

    // Restrict the DB and its WAL/SHM sidecars to owner-only (0600). The DB can
    // hold a plaintext bearer-token fallback (keychain-less hosts) and encrypted
    // drive-password ciphertext; under a default umask it would be created
    // world-readable, so a second local user on a shared host could read it
    // (audit R-17). Best-effort — a perms failure must never block launch.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for suffix in ["", "-wal", "-shm"] {
            let path = {
                let mut s = db_path.as_os_str().to_owned();
                s.push(suffix);
                std::path::PathBuf::from(s)
            };
            if path.exists()
                && let Err(e) = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))
            {
                tracing::warn!(path = %path.display(), error = %e, "failed to chmod 0600 on DB file");
            }
        }
    }

    Ok(pool)
}

/// Attach the Tauri `setup` hook to `builder` and return it for chaining.
///
/// The hook fires once at startup, before the window is shown: it loads the
/// bundled `.env` resource, registers deep links at runtime on Linux (required
/// for dev), constructs the single `AppState` (the app holds no statics), and
/// wires the sync bridge's app handle. Returning the builder lets this compose
/// in `main()`'s builder chain.
#[expect(
    clippy::too_many_lines,
    reason = "Linear one-shot startup pipeline — env load, dir hardening (R-17 chmod), deep links, AppState, \
              migrations, tray. Splitting it fragments the strict ordering between the steps without reducing \
              complexity."
)]
pub fn setup(builder: Builder<Wry>) -> Builder<Wry> {
    builder.setup(|app| {
        debug!(".setup() closure called in setup.rs");
        // Converted video previews a crash left in the private cache.
        tauri::async_runtime::spawn_blocking(crate::video_engine::sweep_converted_at_launch);

        // Linux: the recording's tray menu (Stop, Pause, Show recording
        // controls) is answered by one app-wide listener, added here before
        // any recording puts that menu on the icon.
        #[cfg(target_os = "linux")]
        crate::capture::commands::listen_to_recording_menu(app.handle());
        // Which display GTK opened: XWayland can be chosen and still fall
        // back to Wayland (`utils::display_backend`).
        #[cfg(target_os = "linux")]
        info!(display = ?crate::utils::display_backend::active_display(), "GTK display opened");

        // macOS 26+ (Tahoe) mounts legacy transparent .icns icons onto a white
        // rounded tile in the Dock, but renders a RUNTIME-set application icon
        // as-is (the sticker-style glyph). Tauri performs this runtime set in
        // dev builds only (see tauri's RunEvent::Ready, cfg(all(dev, macos))),
        // which is why `pnpm tauri:dev` showed the bare hippo while installed
        // builds showed the white tile. Mirror the same call for release so
        // both modes look identical. Must run on the main thread (AppKit);
        // Tauri's setup hook does.
        #[cfg(all(not(dev), target_os = "macos"))]
        {
            use cocoa::appkit::{NSApp, NSApplication, NSImage};
            use cocoa::base::nil;
            use cocoa::foundation::NSData;

            // 512px transparent-background source; the Dock scales down.
            static DOCK_ICON_PNG: &[u8] = include_bytes!("../icons/icon.png");
            // SAFETY: AppKit calls on the main thread (setup runs there).
            // NSData copies the byte buffer; NSImage may return nil on
            // malformed data, which we guard instead of unwrapping.
            unsafe {
                let data = NSData::dataWithBytes_length_(nil, DOCK_ICON_PNG.as_ptr().cast(), DOCK_ICON_PNG.len() as u64);
                let image = NSImage::initWithData_(NSImage::alloc(nil), data);
                if image == nil {
                    warn!("dock icon: NSImage init failed; keeping bundle icon");
                } else {
                    NSApp().setApplicationIconImage_(image);
                }
            }
        }

        // Gatekeeper App Translocation makes macOS forget folder permissions on
        // every launch (the "asks 10 times" symptom). Record it at startup so it
        // shows up in support-log bundles even when the UI never mounts; the
        // frontend separately queries `is_app_translocated` to surface a notice.
        #[cfg(target_os = "macos")]
        if crate::utils::app_location::current_exe_is_translocated() {
            warn!(
                "Hippius is running from a Gatekeeper App Translocation mount — macOS will not \
                 persist folder permissions across launches. The user should move Hippius into \
                 /Applications."
            );
        }

        // Screen capture: clear capture temp folders a crash or an abandoned
        // upload left a day or more ago. Its own thread; never delays start.
        crate::capture::commands::reclaim_capture_tmp_at_launch();
        // Say in the log, once, when a release build has no recording helper
        // (Record is shown disabled). Its own thread: it runs `sw_vers`.
        std::thread::spawn(crate::capture::recording::warn_if_helper_missing);
        // Cmd+Tab to Hippius during a recording shows the main window (macOS).
        crate::capture::activation::watch(app.handle());
        // Whether a Wayland session has the GlobalShortcuts portal, so
        // Settings shows the right shortcut route.
        #[cfg(target_os = "linux")]
        crate::capture::shortcut_portal::warm();

        if let Ok(env_path) = app.path().resolve(".env", BaseDirectory::Resource) {
            let _ = dotenvy::from_filename(env_path);
        }

        // Register deep links for Linux at runtime (required for dev)
        #[cfg(target_os = "linux")]
        {
            debug!("Registering deep links for Linux...");
            match app.deep_link().register_all() {
                Ok(()) => info!("Deep links registered successfully for Linux"),
                Err(e) => error!("Failed to register deep links: {}", e),
            }
        }

        let app_handle = app.handle().clone();

        // Single AppState holds all mutable state — zero statics.
        let app_state = crate::app_state::AppState::new();
        app_state.sync_bridge.set_app_handle(app_handle.clone());
        // Downgrade BEFORE `manage` consumes the AppState. The
        // watchdog holds a `Weak<UploadProcessingState>` so app
        // shutdown can drop the state without keeping it alive via
        // a long-lived background task. See `spawn_watchdog`.
        let upload_processing_weak = std::sync::Arc::downgrade(&app_state.upload_processing);
        // Same Weak-before-manage discipline for the preparing-override
        // watchdog: it self-clears a stuck "Preparing sync…" when
        // hcfs-client drops a terminal event (drive removed mid-cycle).
        // It needs the runner too, to force the snapshot re-emit that
        // pushes the cleared state to the FE.
        let preparing_weak = std::sync::Arc::downgrade(&app_state.preparing);
        let sync_weak = std::sync::Arc::downgrade(&app_state.sync);
        // Subscribe to VPN status transitions BEFORE `manage` consumes the
        // AppState; the bridge task (spawned just below) is the single emitter of
        // VPN_STATUS_CHANGED. See vpn::state / vpn::commands::spawn_status_bridge.
        let vpn_status_rx = app_state.vpn.subscribe();
        app_handle.manage(app_state);
        // Restart the app if its async runtime dies or stops, instead of
        // leaving the windows open over a dead backend; also logs memory
        // hourly. After `manage`: the watchdog reads `AppState`.
        crate::runtime_watchdog::start(app_handle.clone());

        // `hippius --capture` / `--record` that started the app: the
        // single-instance handler sees them only when it is already running,
        // so this launch's are kept for the signed-in app. They are kept in
        // AppState, so this MUST sit after `manage`: called before it, a
        // Wayland Record shortcut pressed with the app closed crashed the
        // app as it started. Pinned by
        // `a_launch_for_a_capture_shortcut_is_remembered_after_appstate_is_managed`.
        crate::capture::commands::remember_launch_shortcut(app.handle(), std::env::args().skip(1).collect::<Vec<_>>());

        // Reclaim upload-chunk staging directories abandoned by earlier runs.
        //
        // This is the launch trigger, and it must live here rather than only in
        // the sync-init funnel: `auto_init_sync` skips paused drives, so a user
        // whose disk filled and who reacted by pausing everything — or who
        // removed the drives outright — would otherwise reclaim nothing on the
        // very launch they need it. `initialize_sync_inner` keeps its own
        // `get_or_init` on the same `OnceCell`, which is what orders the pass
        // BEFORE any upload starts; whichever fires first runs it exactly once
        // and the other awaits that result. See `crate::sync::chunk_reclaim`.
        //
        // MUST sit after `manage`: `state::<AppState>()` panics if a Tokio
        // worker wins the race with setup (H-005). `try_state` is not a
        // substitute — a `None` skip reopens the paused-drive hole this
        // trigger exists to close. Pinned by
        // `launch_reclaim_runs_after_appstate_is_managed`.
        {
            let handle = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<crate::app_state::AppState>();
                state.chunk_reclaim.get_or_init(crate::sync::chunk_reclaim::reclaim_startup).await;
            });
        }

        crate::sync::upload_processing::spawn_watchdog(upload_processing_weak, app_handle.clone());
        crate::sync::preparing::spawn_watchdog(preparing_weak, sync_weak);
        crate::vpn::commands::spawn_status_bridge(app_handle.clone(), vpn_status_rx);

        // Start the file-manager/Explorer extension bridge (boot-scoped) on every
        // desktop platform: the Unix-socket server on macOS/Linux, the named-pipe
        // server on Windows. Best-effort — a bind failure disables the integration
        // but never blocks launch.
        #[cfg(any(unix, windows))]
        crate::finder_bridge::lifecycle::start(&app_handle);

        // Pre-create the (hidden) tray popover so the first tray click shows it
        // instantly instead of paying webview + route load cost on click.
        crate::tray::panel::prewarm(&app_handle);
        // Linux: whether a tray icon is shown, before the first close.
        crate::app_lifecycle::tray_host::refresh(&app_handle);

        let win = app.get_webview_window("main").expect("main window not found");

        // Open devtools on startup when `HIPPIUS_DEVTOOLS=1` is set in debug
        // builds (or release builds explicitly compiled with
        // `--features release-devtools`).
        #[cfg(any(debug_assertions, feature = "release-devtools"))]
        if std::env::var("HIPPIUS_DEVTOOLS").as_deref() == Ok("1") {
            info!("HIPPIUS_DEVTOOLS=1 — opening devtools on main window");
            win.open_devtools();
        }

        if let Some(m) = win.current_monitor()? {
            let phys = m.size();
            let origin = m.position();

            let w = (phys.width as f64 * 0.8) as u32;
            let h = (phys.height as f64 * 0.9) as u32;

            let pos_x = origin.x + ((phys.width as i32 - w as i32) / 2);
            let pos_y = origin.y + ((phys.height as i32 - h as i32) / 2);

            win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: w, height: h }))?;
            win.set_position(tauri::Position::Physical(tauri::PhysicalPosition { x: pos_x, y: pos_y }))?;
            // NOTE: the window is sized/positioned here but deliberately NOT
            // shown yet. Showing it synchronously would let the webview boot and
            // fire its first IPC calls before the async task below installs the
            // DB pool, racing those calls to a transient PoolClosed error. The
            // reveal is deferred into the init task and happens once the schema
            // is ready (or once init has definitively failed).
        }
        // Spawn async task for database initialization.
        tauri::async_runtime::spawn(async move {
            debug!("Async block started in setup.rs");

            // Reveal the (sized-but-hidden) main window. Deferred out of the
            // synchronous setup so it never appears before the pool+schema are
            // ready. Idempotent (Tauri `show` on an already-visible window is a
            // no-op), and called on EVERY exit path — including the fatal DB
            // failures below — so a broken database still surfaces a window the
            // FE can render its error state in, rather than an invisible,
            // seemingly-hung app.
            //
            // A launch at login stays hidden in the tray instead
            // (`app_lifecycle::launch::reveal_main`).
            let show_main = || crate::app_lifecycle::launch::reveal_main(&app_handle);

            // Database initialization. A failure here is fatal, but it must NOT
            // panic: a panic inside `tauri::async_runtime::spawn` is swallowed by
            // the runtime, so `set_pool` would never run and EVERY IPC command
            // would fail with PoolClosed for the whole session, with no error
            // shown. Handle both failure modes the way the open_db_pool branch
            // below already does — log FATAL, reveal the window, and return.
            let Some(home_dir) = dirs::home_dir() else {
                error!("FATAL: could not determine home directory; database not initialized");
                show_main();
                return;
            };
            let db_dir = home_dir.join(".hippius");
            let db_path = db_dir.join("hippius.db");
            debug!("DB path: {}", db_path.display());

            // create_dir_all is blocking std::fs — run it off the async executor.
            let db_dir_for_mkdir = db_dir.clone();
            match tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                std::fs::create_dir_all(&db_dir_for_mkdir)?;
                // Owner-only (0700): ~/.hippius holds the encrypted master
                // mnemonic, the SQLite DB (with a plaintext token fallback on
                // keychain-less hosts), and logs. Tighten regardless of the
                // inherited umask so a second local user can't read them, and
                // re-tighten existing installs on launch (audit R-17).
                //
                // Warn-only, like the DB-file 0600 chmod in `open_db_pool`: a
                // missing directory is fatal (no dir ⇒ no DB), but a hardening
                // chmod that fails on a no-POSIX-perms $HOME (network/FAT
                // mounts) must not brick launch.
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Err(e) = std::fs::set_permissions(&db_dir_for_mkdir, std::fs::Permissions::from_mode(0o700)) {
                        warn!(dir = %db_dir_for_mkdir.display(), error = %e, "failed to chmod 0700 on ~/.hippius (continuing)");
                    }
                }
                Ok(())
            })
            .await
            {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    error!("FATAL: failed to create {}: {e}", db_dir.display());
                    show_main();
                    return;
                }
                Err(e) => {
                    error!("FATAL: directory-creation task failed to join: {e}");
                    show_main();
                    return;
                }
            }

            // The DB file itself is created by `SqliteConnectOptions::create_if_missing(true)`
            // inside `open_db_pool`, so no explicit `File::create` is needed here.
            let pool = match open_db_pool(&db_path).await {
                Ok(pool) => pool,
                Err(e) => {
                    error!("FATAL: Failed to open database at {}: {e}", db_path.display());
                    show_main();
                    return; // cannot propagate from spawned task; error is logged
                }
            };
            // Ensure all tables and columns exist BEFORE publishing the pool.
            //
            // The pool used to be published first, so a failed schema init left
            // every command running against a database with no tables: each one
            // failed with a raw "no such table", the app looked healthy, and a
            // sign-in died at the last step with nothing to tell the user. The
            // pool is now published only once the core tables are confirmed, so
            // the alternative is an honest `DatabaseNotReady` the frontend
            // already knows how to show.
            //
            // A step failure is no longer fatal on its own: steps are isolated,
            // so the tables that did migrate are committed and the app runs on
            // a partial schema rather than none. Only missing CORE tables stop
            // us here.
            if let Err(e) = crate::utils::schema::ensure_table_schema(&pool).await {
                error!("Schema initialization reported failures: {}", e);
            }

            if !crate::utils::schema::core_tables_present(&pool).await {
                error!("FATAL: core tables are missing after schema initialization; not publishing the database");
                show_main();
                return;
            }

            // Safe to publish: the core tables are confirmed present.
            app_handle.state::<crate::app_state::AppState>().set_pool(pool.clone());

            // Pool installed AND schema ensured — the backend can now service
            // IPC, so it is safe to reveal the window. Done before the
            // idempotent background migrations below so the user sees the app
            // the moment it is usable, not after the data fixups finish.
            show_main();

            // Keep the Finder extension in the state the user wants: elect it
            // on a first run, re-elect it after an app or macOS update, leave
            // it alone when they switched it off. Needs the pool (preference
            // + election fingerprint), so it sits here and not in `setup`.
            // Spawned, not awaited: it shells out to system helpers and waits
            // seconds for PlugInKit discovery, none of which may hold up the
            // migrations below.
            #[cfg(target_os = "macos")]
            {
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    crate::finder_bridge::enablement::ensure_finder_extension_at_launch(handle).await;
                });
            }

            // Open at login is on by default: turned on once per computer.
            tauri::async_runtime::spawn(crate::app_lifecycle::open_at_login::apply_default_at_launch(app_handle.clone()));

            // Keep asking for a newer version for as long as the app runs.
            // Startup checks once and the menu checks on demand, so a copy left
            // open for days never heard about a release at all.
            spawn_background_update_checks(app_handle.clone());

            // New views on the owner's links, as OS notifications and rows
            // in the notification center, for as long as the app runs.
            crate::shares::link_alerts::spawn(app_handle.clone());

            // Migrate account keys from 8-char to 16-char format
            if let Err(e) = crate::utils::schema::migrate_account_keys(&pool).await {
                warn!("Account key migration failed (non-fatal): {}", e);
            }

            // Collapse the legacy global `sync_user_stopped` preference
            // into per-drive `sync_paths.is_paused`. Idempotent — runs
            // every launch and short-circuits when already migrated.
            // See `sync::user_stopped_migration` for details.
            crate::sync::user_stopped_migration::run_at_startup(&pool).await;

            // One-shot: clear the painted-paused state left behind by
            // `user_stopped_migration` for users who had the legacy
            // global "stopped" flag set transiently. Gated by a sentinel
            // preference so future user-initiated pauses still persist
            // normally. See `sync::user_stopped_reversal` for details.
            crate::sync::user_stopped_reversal::run_at_startup(&pool).await;

            // One-shot: clear `sync_paths.relative_paths_backfilled_at`
            // for drives that were marked "done" by the pre-NFC backfill
            // (which flipped the flag even when every non-NFC entry was
            // rejected server-side). After clearing, the next drive init
            // retries the backfill with NFC-normalised paths. Keyed by a
            // sentinel preference so it runs exactly once per install.
            // See `sync::relative_path_backfill_reset` for details.
            crate::sync::relative_path_backfill_reset::run_at_startup(&pool).await;

            // Collapse duplicate welcome notifications: a bare `"Welcome"`
            // subtype bypasses the `starts_with("Welcome-")` dedup guard, so
            // such rows can accumulate one per login. Keeps the oldest per
            // user so the timestamp used by `process_credit_events` for event
            // filtering stays valid. Idempotent — a one-time sweep that finds
            // nothing to delete on subsequent launches.
            if let Err(e) = crate::notifications::crud::cleanup_duplicate_welcome_notifications(&pool).await {
                warn!("Welcome notification cleanup failed (non-fatal): {}", e);
            }
            if let Err(e) = crate::notifications::crud::prune_deleted_notifications(&pool).await {
                warn!("Deleted-notification prune failed (non-fatal): {}", e);
            }

            info!("Database initialized successfully");
        });
        Ok(())
    })
}

#[cfg(all(test, unix))]
mod db_perms_tests {
    use super::open_db_pool;
    use std::os::unix::fs::PermissionsExt;

    /// R-17: a freshly-created DB file must be owner-only `0600`, not
    /// umask-dependent — it can hold a plaintext token fallback on
    /// keychain-less hosts.
    #[tokio::test]
    async fn open_db_pool_creates_0600_file() {
        let dir = tempfile::tempdir().expect("tmpdir");
        let db_path = dir.path().join("hippius.db");

        let _pool = open_db_pool(&db_path).await.expect("open pool");

        let mode = std::fs::metadata(&db_path).expect("stat db").permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "DB file must be chmod 0600, got {mode:o}");

        // The WAL sidecar (created by WAL journal mode on connect) must also be
        // locked down — it can contain not-yet-checkpointed writes.
        let wal = dir.path().join("hippius.db-wal");
        if wal.exists() {
            let wal_mode = std::fs::metadata(&wal).unwrap().permissions().mode() & 0o777;
            assert_eq!(wal_mode, 0o600, "WAL sidecar must be chmod 0600, got {wal_mode:o}");
        }
    }
}

#[cfg(test)]
mod argv_log_tests {
    use super::redact_argv_for_log;

    #[test]
    fn redact_argv_strips_deep_link_query_strings() {
        let argv = vec![
            "Hippius".to_string(),
            "hippiusapp://auth/callback?code=secret-code-123&token=secret-token-456".to_string(),
            "HIPPIUSAPP://auth/callback?code=upper-secret".to_string(),
            "--capture".to_string(),
        ];
        let safe = redact_argv_for_log(&argv);
        assert_eq!(safe[0], "Hippius");
        assert!(!safe[1].contains("secret-code-123"));
        assert!(!safe[1].contains("secret-token-456"));
        assert!(safe[1].starts_with("hippiusapp://"));
        assert!(!safe[2].contains("upper-secret"));
        assert_eq!(safe[3], "--capture");
    }
}
