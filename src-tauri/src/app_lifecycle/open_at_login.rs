//! "Open at login": Hippius starts with the computer, hidden in the tray.
//!
//! Registered through `tauri-plugin-autostart` (a Launch Agent on macOS, the
//! user's `Run` key on Windows, `~/.config/autostart/Hippius.desktop` on
//! Linux), always with [`super::launch::HIDDEN_FLAG`]. The plugin's own
//! commands are not granted to any webview: Settings goes through the
//! commands here.
//!
//! The system's entry is the truth: the switch reads it every time, so
//! turning it off in System Settings, Task Manager or a desktop's startup
//! list shows as off here too.
//!
//! **On by default.** Once per computer ([`DEFAULT_APPLIED_KEY`]) the launch
//! turns it on ([`default_step`]). A computer that had already finished the
//! app's setup before (an update to this version) also gets a one-time notice
//! in the app ([`NOTICE_PENDING_KEY`]), since the behaviour changes under it;
//! a new install does not, it is how the app has always been for them. Not in
//! debug builds (a developer's build would register itself), and not from a
//! macOS translocated copy (the path it would register disappears).
//!
//! Both flags live in `user_preferences`, which is device-wide and kept on
//! sign-out.

use serde::Serialize;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_autostart::AutoLaunchManager;
use tracing::{info, warn};

use crate::error::AppError;
use crate::utils::preferences::{get_user_preference_internal, save_user_preference_internal};

/// Set once the default has been applied (or the user chose), so it is never applied again.
pub const DEFAULT_APPLIED_KEY: &str = "open_at_login_default_applied";

/// Set when the in-app notice is owed; cleared when the app takes it.
pub const NOTICE_PENDING_KEY: &str = "open_at_login_notice_pending";

/// What Settings shows. Wire shape of `open_at_login_state` and `set_open_at_login`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAtLoginState {
    pub kind: OpenAtLoginKind,
    /// Closing the window quits here (a Linux desktop with no tray), so a
    /// login start shows its window: Settings says so under the switch.
    pub close_quits: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OpenAtLoginKind {
    On,
    Off,
    /// No switch: the plugin is missing or this copy cannot be registered.
    Unsupported,
}

/// What the launch does about the default.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DefaultStep {
    Nothing,
    /// Turn it on; `tell` when this computer used the app before.
    TurnOn {
        tell: bool,
    },
}

/// What the default is decided from.
#[derive(Debug, Clone, Copy, Default)]
pub struct DefaultFacts {
    /// [`DEFAULT_APPLIED_KEY`] is set: applied before, or the user chose.
    pub already_applied: bool,
    /// This copy can register itself.
    pub registrable: bool,
    /// A debug build.
    pub dev_build: bool,
    /// The app's setup was finished before this launch (an update).
    pub existing_install: bool,
}

/// The default, decided.
pub fn default_step(facts: DefaultFacts) -> DefaultStep {
    if facts.already_applied || !facts.registrable || facts.dev_build {
        DefaultStep::Nothing
    } else {
        DefaultStep::TurnOn {
            tell: facts.existing_install,
        }
    }
}

/// Whether this copy can register itself to start at login.
fn registrable(app: &AppHandle<Wry>) -> bool {
    if app.try_state::<AutoLaunchManager>().is_none() {
        return false;
    }
    #[cfg(target_os = "macos")]
    if crate::utils::app_location::current_exe_is_translocated() {
        return false;
    }
    true
}

fn read_kind(app: &AppHandle<Wry>) -> OpenAtLoginKind {
    if !registrable(app) {
        return OpenAtLoginKind::Unsupported;
    }
    let Some(manager) = app.try_state::<AutoLaunchManager>() else {
        return OpenAtLoginKind::Unsupported;
    };
    match manager.is_enabled() {
        Ok(true) => OpenAtLoginKind::On,
        Ok(false) => OpenAtLoginKind::Off,
        Err(e) => {
            warn!(error = %e, "open at login: could not read the system's entry");
            OpenAtLoginKind::Unsupported
        }
    }
}

fn state_now(app: &AppHandle<Wry>) -> OpenAtLoginState {
    OpenAtLoginState {
        kind: read_kind(app),
        close_quits: !super::tray_host::is_shown(app),
    }
}

/// Settings' switch: whether Hippius opens at login.
#[tauri::command]
pub async fn open_at_login_state(app: AppHandle<Wry>) -> OpenAtLoginState {
    state_now(&app)
}

/// Settings' switch: turn opening at login on or off. Also records that the
/// default is settled, so a later launch never overrides the choice.
#[tauri::command]
pub async fn set_open_at_login(app: AppHandle<Wry>, enabled: bool) -> Result<OpenAtLoginState, AppError> {
    if !registrable(&app) {
        return Err(AppError::Validation("This copy of Hippius can't open at login.".into()));
    }
    let manager = app
        .try_state::<AutoLaunchManager>()
        .ok_or_else(|| AppError::Validation("This copy of Hippius can't open at login.".into()))?;
    let result = if enabled { manager.enable() } else { manager.disable() };
    if let Err(e) = result {
        warn!(error = %e, enabled, "open at login: the system refused the change");
        return Err(AppError::Validation("Couldn't change Open at login. Try again.".into()));
    }
    info!(enabled, "open at login changed");
    let state = app.state::<crate::app_state::AppState>();
    if let Ok(pool) = state.pool()
        && let Err(e) = save_user_preference_internal(pool, DEFAULT_APPLIED_KEY, "1").await
    {
        warn!(error = %e, "open at login: could not record the choice");
    }
    Ok(state_now(&app))
}

/// The one-time notice for a computer that used the app before: true once,
/// then false for good.
#[tauri::command]
pub async fn take_open_at_login_notice(app: AppHandle<Wry>) -> bool {
    let state = app.state::<crate::app_state::AppState>();
    let Ok(pool) = state.pool() else {
        return false;
    };
    match get_user_preference_internal(pool, NOTICE_PENDING_KEY).await {
        Ok(Some(v)) if v == "1" => {}
        _ => return false,
    }
    if let Err(e) = save_user_preference_internal(pool, NOTICE_PENDING_KEY, "0").await {
        // Not shown rather than shown on every launch.
        warn!(error = %e, "open at login: could not clear the notice");
        return false;
    }
    true
}

/// Whether the app's setup was finished before (the `onboarding` row).
async fn setup_was_finished(pool: &sqlx::SqlitePool) -> bool {
    sqlx::query_as::<_, (i32,)>("SELECT is_done FROM onboarding WHERE id = 1")
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .is_some_and(|(v,)| v != 0)
}

/// Apply the default once per computer. Spawned from start-up once the
/// database is ready.
pub async fn apply_default_at_launch(app: AppHandle<Wry>) {
    let state = app.state::<crate::app_state::AppState>();
    let Ok(pool) = state.pool() else {
        return;
    };
    let already_applied = match get_user_preference_internal(pool, DEFAULT_APPLIED_KEY).await {
        Ok(v) => v.is_some(),
        Err(e) => {
            warn!(error = %e, "open at login: could not read the default's flag");
            return;
        }
    };
    let step = default_step(DefaultFacts {
        already_applied,
        registrable: registrable(&app),
        dev_build: cfg!(debug_assertions),
        existing_install: setup_was_finished(pool).await,
    });
    let DefaultStep::TurnOn { tell } = step else {
        return;
    };
    let Some(manager) = app.try_state::<AutoLaunchManager>() else {
        return;
    };
    if let Err(e) = manager.enable() {
        // Not recorded, so the next launch tries again.
        warn!(error = %e, "open at login: could not turn it on by default");
        return;
    }
    info!(tell, "open at login: on by default");
    if let Err(e) = save_user_preference_internal(pool, DEFAULT_APPLIED_KEY, "1").await {
        warn!(error = %e, "open at login: could not record the default");
    }
    if tell && let Err(e) = save_user_preference_internal(pool, NOTICE_PENDING_KEY, "1").await {
        warn!(error = %e, "open at login: could not owe the notice");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_install_is_turned_on_quietly() {
        assert_eq!(
            default_step(DefaultFacts {
                already_applied: false,
                registrable: true,
                dev_build: false,
                existing_install: false
            }),
            DefaultStep::TurnOn { tell: false }
        );
    }

    #[test]
    fn an_update_is_turned_on_once_with_the_notice() {
        assert_eq!(
            default_step(DefaultFacts {
                already_applied: false,
                registrable: true,
                dev_build: false,
                existing_install: true
            }),
            DefaultStep::TurnOn { tell: true }
        );
    }

    #[test]
    fn the_default_never_overrides_a_choice() {
        for existing in [false, true] {
            assert_eq!(
                default_step(DefaultFacts {
                    already_applied: true,
                    registrable: true,
                    dev_build: false,
                    existing_install: existing
                }),
                DefaultStep::Nothing
            );
        }
    }

    #[test]
    fn dev_builds_and_unregistrable_copies_are_left_alone() {
        assert_eq!(
            default_step(DefaultFacts {
                already_applied: false,
                registrable: true,
                dev_build: true,
                existing_install: true
            }),
            DefaultStep::Nothing,
            "a developer's build"
        );
        assert_eq!(
            default_step(DefaultFacts {
                already_applied: false,
                registrable: false,
                dev_build: false,
                existing_install: true
            }),
            DefaultStep::Nothing,
            "a translocated copy"
        );
    }

    #[test]
    fn the_wire_shape_is_what_settings_reads() {
        let on = serde_json::to_value(OpenAtLoginState {
            kind: OpenAtLoginKind::On,
            close_quits: false,
        })
        .expect("serialize");
        assert_eq!(on, serde_json::json!({ "kind": "on", "closeQuits": false }));
        let unsupported = serde_json::to_value(OpenAtLoginKind::Unsupported).expect("serialize");
        assert_eq!(unsupported, serde_json::json!("unsupported"));
    }

    /// The registration always carries the hidden-start flag, and no webview
    /// is granted the plugin's own commands.
    #[test]
    fn registered_with_the_hidden_flag_and_no_webview_permission() {
        let main = include_str!("../main.rs");
        let plugin = main.find("tauri_plugin_autostart::Builder::new()").expect("plugin registered");
        let built = main[plugin..].find(".build()").expect("built") + plugin;
        assert!(main[plugin..built].contains(".arg(crate::app_lifecycle::launch::HIDDEN_FLAG)"));
        for capability in [
            include_str!("../../capabilities/default.json"),
            include_str!("../../capabilities/tray-panel.json"),
        ] {
            assert!(!capability.contains("autostart"), "no webview may call the plugin directly");
        }
    }
}
