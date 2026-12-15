use regex::Regex;
use serde::Serialize;
use std::borrow::Cow;
use std::sync::LazyLock;

/// Unified error type for the Hippius desktop backend.
///
/// All Tauri IPC commands return `Result<T, AppError>`. The error is
/// serialized as JSON for the frontend, preserving the `kind` field
/// for programmatic matching and `message` for display.
/// `#[non_exhaustive]` so new typed variants can be added (the ongoing
/// error-taxonomy migration off `Other(String)`) without it being a breaking
/// change for the `tauri_project_lib` library consumers — the integration-test
/// crates that `match` on it must keep a wildcard arm.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum AppError {
    #[error("Database error: {0}")]
    Db(#[from] sqlx::Error),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    /// Archive (de)compression failures, e.g. writing a folder export
    /// `.zip`. A typed `#[from]` wrapper (not folded into `Io` or
    /// `Other`) so `ZipError`'s `source()` chain survives `?` and the FE
    /// gets a stable `kind: "Zip"` instead of an opaque string.
    #[error("ZIP archive error: {0}")]
    Zip(#[from] zip::result::ZipError),

    #[error("Blockchain RPC error: {0}")]
    Substrate(String),

    #[error("HCFS client error: {0}")]
    Hcfs(String),

    #[error("Cryptography error: {0}")]
    Crypto(String),

    #[error("API error (HTTP {status}): {body}")]
    Api { status: u16, body: String },

    #[error("{0}")]
    Validation(String),

    /// The unlock password did not open the account's sealed recovery
    /// seed. A kind of its own (`kind: "WrongUnlockPassword"`) so the
    /// frontend recognises it structurally; matching the wording broke
    /// every time the sentence was improved.
    #[error("Wrong password. Try again.")]
    WrongUnlockPassword,

    /// A requested entity (wallet, record) does not exist. Distinct from
    /// `Validation` (bad input) and the catch-all `Other` so the FE can
    /// tell "this wallet was removed" apart from a generic failure.
    /// `#[error("{0}")]` like `Validation`/`Other`, so the message is the
    /// caller's text verbatim.
    #[error("{0}")]
    NotFound(String),

    #[error("Authentication error: {0}")]
    Auth(String),

    /// The client declined to sign the server's sign-in challenge because it
    /// is not in the expected format. A kind of its own
    /// (`kind: "ChallengeRefused"`) with the plain user copy as its message:
    /// `Auth` would prefix it with "Authentication error: " on every surface
    /// that shows the message raw (the recovery dialog), and the frontend
    /// treats `Auth` as the harmless not-signed-in case.
    #[error("{}", crate::auth::service::CHALLENGE_REFUSED_USER_MESSAGE)]
    ChallengeRefused,

    /// The signed-in session's API token was refused by a Hippius service
    /// (indexer HTTP 401) or is missing for the active session. Its own kind
    /// (`kind: "SessionRejected"`) because the frontend treats every `Auth` as
    /// a quiet boot-gap precondition, whereas this one must reach the user.
    /// The Display text is the user-facing copy.
    #[error("Your session has expired. Sign in again to load this.")]
    SessionRejected,

    /// The OS keychain holding the session token could not be read (locked or
    /// unavailable). Retryable and not a session failure, so it never sends
    /// the user to sign in again. The Display text is the user-facing copy.
    #[error("Your system keychain is locked. Unlock it and try again.")]
    KeychainUnavailable,

    /// A payment or billing-portal link from the billing API is not an
    /// `https` page on Stripe's hosted-payment hosts, so it is not handed to
    /// the browser (`billing::payment_link`). Its own kind
    /// (`kind: "UntrustedPaymentLink"`) with the user copy as its message.
    #[error("This payment page could not be verified as Stripe's, so it was not opened. Try again, or contact support if this keeps happening.")]
    UntrustedPaymentLink,

    /// The billing API answered a checkout or portal request without a link
    /// to open, so there is no payment page to send the user to. Its own kind
    /// (`kind: "PaymentLinkMissing"`) with the user copy as its message, so
    /// the button that asked for the page says why nothing opened.
    #[error("The payment page couldn't be started. Try again, or contact support if this keeps happening.")]
    PaymentLinkMissing,

    /// The Drive plans API refused a plan write (subscribe, change, cancel,
    /// card checkout) with a reason it writes for the user, such as a balance
    /// that does not cover the plan or files that do not fit a smaller one.
    /// Carries that reason only (`billing::drive_plans::plan_write_error`
    /// vets it), never the status line or the raw body, so the screen can show
    /// it as the console does. Kind `"PlanRefused"`.
    #[error("{0}")]
    PlanRefused(String),

    #[error("{0}")]
    NotReady(NotReadyKind),

    #[error("Progress error: {0}")]
    Progress(String),

    #[error("Lock poisoned: {0}")]
    Lock(String),

    /// Failures from the persistent sync-intent manifest.
    ///
    /// Wrapped as a typed module error (not folded into `Db`) so callers
    /// distinguish intent-store I/O from generic database operations and
    /// `IntentError`'s `source()` chain remains intact through `?`.
    #[error("Sync intent error: {0}")]
    Intent(#[from] crate::sync::intent::IntentError),

    /// Failures from the VM-connection VPN module. A typed `#[from]` wrapper
    /// (not folded into `Other`) so `VpnError`'s `source()` chain survives `?`
    /// and the FE gets a stable `kind: "Vpn"`. Note the VPN command layer maps
    /// `VpnError::NotConnected` to `NotReady(VpnNotConnected)` instead of this,
    /// so a "connect first" precondition reaches the FE as a structured subkind.
    #[error("VPN error: {0}")]
    Vpn(#[from] crate::vpn::error::VpnError),

    #[error("{0}")]
    Other(String),
}

/// Machine-readable error kinds for state precondition failures.
/// The frontend can match on these structurally instead of
/// pattern-matching English error strings. The wire form is the plain
/// string from [`NotReadyKind::wire_name`] (no serde derive — see that
/// method for why).
#[derive(Debug, Clone)]
pub enum NotReadyKind {
    /// Sync setup required before this operation can proceed.
    SyncSetup,
    /// Drive not initialized — needs first-time setup.
    DriveNotInitialized,
    /// Drive is not unlocked — needs password/mnemonic.
    DriveNotUnlocked,
    /// A sync operation is currently in progress.
    SyncInProgress,
    /// No encryption key available for this drive.
    NoEncryptionKey,
    /// HCFS config not found — sync not configured.
    ConfigMissing,
    /// Master mnemonic could not be recovered from any source
    /// (in-memory cache, disk, drive, or DB). User must re-login.
    MasterMnemonicUnrecoverable,
    /// Not enough disk space to complete the operation.
    NotEnoughDiskSpace,
    /// Operation requires a private key the current session lacks
    /// (e.g. blockchain extrinsic signing for OAuth users, or any
    /// signing operation for a session restored from disk before the
    /// user has unlocked with a passcode).
    SigningKeyUnavailable,
    /// User has insufficient credits to perform the requested action.
    /// Raised by `crate::billing::eligibility::require_eligible` from
    /// the IPC entry point of every gated action (file/folder upload,
    /// folder sync, VM creation). The frontend dialog already knows
    /// which action was attempted from the IPC name it called, so the
    /// action discriminant is intentionally NOT carried in this variant
    /// — keeping it as a unit variant preserves the existing
    /// `screaming_snake_case` JSON wire format.
    InsufficientCredits,
    /// The write would go past the storage the account's Drive plan
    /// includes. Raised by `require_eligible` for Drive writes, which are
    /// gated on plan storage rather than on a credit balance. Distinct
    /// from `InsufficientCredits` because the way out is a larger plan,
    /// not a topped-up balance, and the two send the user to different
    /// places.
    StorageLimitReached,
    /// An in-flight drive init was superseded by a user pause/removal;
    /// the drive was not started. Not an error to retry automatically —
    /// the pause's Paused state stands.
    SupersededByPause,
    /// The database pool has not been initialized yet. Raised by
    /// [`crate::app_state::AppState::pool`] when a command runs before the
    /// boot-time DB-init task installs the pool. This is distinct from a
    /// genuine `sqlx::Error::PoolClosed` on a live-then-closed pool, so the
    /// frontend can tell "never initialized" apart from "was open, now closed".
    /// The main window is revealed only once the pool is ready, so this is
    /// effectively unreachable from the UI, but it stays a precise
    /// machine-readable signal for any early-startup path that reaches `pool()`.
    DatabaseNotReady,
    /// Too many attempts in a short time; the caller is in a lockout.
    /// `message` carries the human-readable retry-after text ("Try again
    /// in N minute(s)/second(s)"). Structured (rather than `Other`) so the
    /// FE can tell a lockout apart from a genuine failure.
    RateLimited { message: String },
    /// A VM connection over the VPN was requested before the mesh peer was
    /// connected. Raised by `vpn::commands::vpn_open_vm_connection` (mapped from
    /// `VpnError::NotConnected`) so the FE can prompt the user to connect the
    /// VPN first, dispatched structurally on the `subkind` rather than the
    /// error message.
    VpnNotConnected,
    /// The hcfs-server this account talks to does not expose the shared-drive
    /// endpoints (`HCFS_FEATURE_SHARED_DRIVES` off — the routes are unmounted
    /// and answer a bare 404). Raised by `shared_drives::commands` so the FE
    /// can HIDE the shared-drives surface instead of surfacing an error.
    ///
    /// CAUTION for FE consumers: `errorUtils.isExpectedNoSessionError`
    /// silences the whole `NotReady` kind on several call paths, so the
    /// shared-drives surfaces must match this `subkind`
    /// (`SHARED_DRIVES_UNAVAILABLE`) EXPLICITLY and hide themselves — never
    /// rely on a generic toast to communicate it.
    SharedDrivesUnavailable,
    /// The server refused to MINT a shared-drive invite because the drive
    /// owner's plan does not include shared drives (needs Plus/Max/Scale).
    /// Raised by `shared_drives::commands` from the 403 `shared_drives_not_entitled`
    /// slug so the FE can show an upgrade prompt (owners only) instead of a
    /// generic auth error. Distinct from [`Self::SharedDrivesUnavailable`]
    /// (feature off, bare 404): here the feature is on and the routes exist.
    SharedDrivesNotEntitled,
    /// The OS has not granted this app permission to capture the screen
    /// (macOS Screen Recording). Raised by `capture::commands::capture_start`
    /// so the FE can show the explainer — open System Settings, then relaunch —
    /// instead of taking a capture that silently comes back black.
    ScreenRecordingPermission,
    /// A capture was started before the user chose which drive captures go
    /// to. Raised by `capture::commands::capture_start` so the FE opens the
    /// destination picker and retries, rather than guessing a drive.
    CaptureDestinationUnset,
    /// A recording was refused because a known Free plan already has its 25
    /// recordings: before it started (`capture::recording_allowance`, where
    /// the FE shows the limit dialog, Upgrade / Not now), or by the server on
    /// a direct upload (`remote_upload::upload_failure`). Screenshots are
    /// never refused with it.
    RecordingLimitReached,
    /// The server refused a recording on a direct upload because it is
    /// longer than the Free plan allows (`remote_upload::upload_failure`).
    /// The capture card offers Upgrade for it, as for
    /// [`Self::RecordingLimitReached`].
    RecordingTooLong,
    /// A capture was refused because the account's plan could not be read
    /// (offline, an API error, too slow). Captures are decided only on a
    /// plan the API returned (`capture::allowance`), so the FE offers Retry.
    CapturePlanUnavailable,
    /// A capture was refused because the account has no Drive storage at
    /// all (an access-key login with no paid plan): a capture would have
    /// nowhere to go. The FE offers Upgrade.
    CaptureNoDrivePlan,
    /// A Free plan recording was refused because its recordings could not
    /// be counted (`capture::recording_allowance`). The FE offers Retry.
    RecordingCountUnavailable,
    /// The server cannot send drive invitations by email (`503
    /// email_invites_unavailable`: no mail service configured). The FE keeps
    /// the "Invite by email" option and says, inline, that email invites are
    /// coming soon; link invites are unaffected.
    EmailInvitesUnavailable,
    /// The server refused a FOLDER invite because folder invites are off
    /// there (`400` "folder invites are not enabled"), or it predates them.
    /// The FE says sharing a single folder is coming soon. Never answered by
    /// minting a whole-drive invite instead.
    FolderInvitesUnavailable,
    /// The server refused an Editor folder invite because writer folder
    /// grants are off there (`400` "writer folder invites are not enabled",
    /// or the older "a folder invite is always a reader invite"). A Viewer
    /// folder invite still works.
    FolderEditorInvitesUnavailable,
    /// The server refused to MAIL a folder invite (`400` "folder invites
    /// cannot be mailed yet; mint a link instead"). The link works.
    FolderEmailInvitesUnavailable,
    /// The shared drive already holds as many people as its owner's plan
    /// allows (`shared_drives::capacity`), so an invite that would bring
    /// someone new is refused BEFORE it is sent: the server would only turn
    /// the person away when they try to join. The FE shows the "This drive
    /// is full" warning, with the plan's number from `ShareAccess.capacity`.
    DriveFull,
    /// A mass-delete restore or removal named a side nothing is held on any
    /// more (a cycle cleared it). The FE refreshes the holds.
    MassDeleteNothingHeld,
    /// The hold changed since the user was shown it; `held` is the count it
    /// covers now. Serialized as an extra `held` field so the FE can show
    /// the new count and ask again without parsing the message.
    MassDeleteHoldChanged { held: usize },
    /// A restore of that side is under way; removal must wait for it.
    MassDeleteRestoreInProgress,
    /// A shared-drive member asked to restore a local-side hold: the files
    /// are missing from the server because its owner may have removed them.
    MassDeleteMemberCannotRestore,
    /// The user confirmed a drive is empty, but hcfs is no longer refusing
    /// its listing (a cycle accepted one). The FE refreshes the prompt.
    EmptyRemoteNothingHeld,
    /// A shared-drive member asked to confirm the drive is empty: hcfs
    /// refuses it, since the owner may have deleted the drive and this
    /// device may hold the last copies.
    EmptyRemoteMemberCannotConfirm,
    /// Setting a new unlock password without the current one needs the
    /// recovery seed, and this device does not hold it. Raised by
    /// `recovery::reset_unlock_password`; the frontend switches to the form
    /// that asks for the seed.
    RecoverySeedRequired,
}

impl NotReadyKind {
    /// SCREAMING_SNAKE_CASE wire name — the value of the serialized
    /// `subkind` field. An explicit method rather than serde's derived
    /// enum serialization so variants may carry payload fields (e.g.
    /// `RateLimited.message`) without changing `subkind`'s wire shape
    /// from a plain string.
    pub fn wire_name(&self) -> &'static str {
        match self {
            Self::SyncSetup => "SYNC_SETUP",
            Self::DriveNotInitialized => "DRIVE_NOT_INITIALIZED",
            Self::DriveNotUnlocked => "DRIVE_NOT_UNLOCKED",
            Self::SyncInProgress => "SYNC_IN_PROGRESS",
            Self::NoEncryptionKey => "NO_ENCRYPTION_KEY",
            Self::ConfigMissing => "CONFIG_MISSING",
            Self::MasterMnemonicUnrecoverable => "MASTER_MNEMONIC_UNRECOVERABLE",
            Self::NotEnoughDiskSpace => "NOT_ENOUGH_DISK_SPACE",
            Self::SigningKeyUnavailable => "SIGNING_KEY_UNAVAILABLE",
            Self::InsufficientCredits => "INSUFFICIENT_CREDITS",
            Self::StorageLimitReached => "STORAGE_LIMIT_REACHED",
            Self::SupersededByPause => "SUPERSEDED_BY_PAUSE",
            Self::DatabaseNotReady => "DATABASE_NOT_READY",
            Self::RateLimited { .. } => "RATE_LIMITED",
            Self::VpnNotConnected => "VPN_NOT_CONNECTED",
            Self::SharedDrivesUnavailable => "SHARED_DRIVES_UNAVAILABLE",
            Self::SharedDrivesNotEntitled => "SHARED_DRIVES_NOT_ENTITLED",
            Self::ScreenRecordingPermission => "SCREEN_RECORDING_PERMISSION",
            Self::CaptureDestinationUnset => "CAPTURE_DESTINATION_UNSET",
            Self::RecordingLimitReached => "RECORDING_LIMIT_REACHED",
            Self::RecordingTooLong => "RECORDING_TOO_LONG",
            Self::CapturePlanUnavailable => "CAPTURE_PLAN_UNAVAILABLE",
            Self::CaptureNoDrivePlan => "CAPTURE_NO_DRIVE_PLAN",
            Self::RecordingCountUnavailable => "RECORDING_COUNT_UNAVAILABLE",
            Self::EmailInvitesUnavailable => "EMAIL_INVITES_UNAVAILABLE",
            Self::FolderInvitesUnavailable => "FOLDER_INVITES_UNAVAILABLE",
            Self::FolderEditorInvitesUnavailable => "FOLDER_EDITOR_INVITES_UNAVAILABLE",
            Self::FolderEmailInvitesUnavailable => "FOLDER_EMAIL_INVITES_UNAVAILABLE",
            Self::DriveFull => "DRIVE_FULL",
            Self::MassDeleteNothingHeld => "MASS_DELETE_NOTHING_HELD",
            Self::MassDeleteHoldChanged { .. } => "MASS_DELETE_HOLD_CHANGED",
            Self::MassDeleteRestoreInProgress => "MASS_DELETE_RESTORE_IN_PROGRESS",
            Self::MassDeleteMemberCannotRestore => "MASS_DELETE_MEMBER_CANNOT_RESTORE",
            Self::EmptyRemoteNothingHeld => "EMPTY_REMOTE_NOTHING_HELD",
            Self::EmptyRemoteMemberCannotConfirm => "EMPTY_REMOTE_MEMBER_CANNOT_CONFIRM",
            Self::RecoverySeedRequired => "RECOVERY_SEED_REQUIRED",
        }
    }
}

impl std::fmt::Display for NotReadyKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SyncSetup => write!(f, "Sync setup required"),
            Self::DriveNotInitialized => write!(f, "Drive not initialized"),
            Self::DriveNotUnlocked => write!(f, "Drive is not unlocked"),
            Self::SyncInProgress => {
                write!(f, "Sync is in progress, please wait")
            }
            Self::NoEncryptionKey => {
                write!(f, "No encryption key available")
            }
            Self::ConfigMissing => {
                write!(f, "HCFS config not found. Please set up sync first.")
            }
            Self::MasterMnemonicUnrecoverable => {
                write!(f, "This computer can't open your files. Log out and sign in again to continue.")
            }
            Self::NotEnoughDiskSpace => {
                write!(f, "Not enough disk space to complete this operation.")
            }
            Self::SigningKeyUnavailable => {
                write!(
                    f,
                    "This action needs your access key. Log out and sign in again with your access key to continue."
                )
            }
            Self::InsufficientCredits => {
                write!(f, "Insufficient credits to perform this action.")
            }
            Self::StorageLimitReached => {
                write!(f, "This would go past the storage your plan includes.")
            }
            Self::SupersededByPause => {
                write!(f, "Sync start was superseded by a pause or removal of this folder.")
            }
            Self::DatabaseNotReady => {
                write!(f, "The application is still starting up. Please try again in a moment.")
            }
            Self::RateLimited { message } => write!(f, "{message}"),
            Self::VpnNotConnected => {
                write!(f, "Connect to the VPN before opening a VM connection.")
            }
            Self::SharedDrivesUnavailable => {
                write!(f, "Shared drives are not available on this server.")
            }
            Self::SharedDrivesNotEntitled => {
                write!(f, "Sharing needs a Plus, Max or Scale plan.")
            }
            Self::EmailInvitesUnavailable => {
                write!(f, "Email invites are coming soon. For now, copy the invite link and send it yourself.")
            }
            Self::FolderInvitesUnavailable => {
                write!(f, "Sharing a single folder is coming soon.")
            }
            Self::FolderEditorInvitesUnavailable => {
                write!(
                    f,
                    "Editor access for a single folder is coming soon. You can share it as view only for now."
                )
            }
            Self::FolderEmailInvitesUnavailable => {
                write!(
                    f,
                    "Email invites for a single folder are coming soon. For now, copy the invite link and send it yourself."
                )
            }
            Self::DriveFull => {
                write!(f, "This drive is full. Remove someone, or upgrade the plan, to add more people.")
            }
            Self::ScreenRecordingPermission => {
                write!(f, "Hippius Drive needs permission to record your screen before it can take a capture.")
            }
            Self::CaptureDestinationUnset => {
                write!(f, "Choose where your captures should be saved first.")
            }
            Self::RecordingLimitReached => write!(
                f,
                "{} {}",
                crate::capture::recording_allowance::LIMIT_TITLE,
                crate::capture::recording_allowance::LIMIT_BODY
            ),
            Self::RecordingTooLong => f.write_str(&crate::sync::events::recording_too_long_copy()),
            Self::CapturePlanUnavailable => f.write_str(crate::capture::allowance::PLAN_UNAVAILABLE),
            Self::CaptureNoDrivePlan => f.write_str(crate::capture::allowance::NO_DRIVE_PLAN),
            Self::RecordingCountUnavailable => f.write_str(crate::capture::recording_allowance::COUNT_UNAVAILABLE),
            Self::MassDeleteNothingHeld => write!(f, "These files are no longer waiting for a decision."),
            Self::MassDeleteHoldChanged { held } => {
                let held = crate::sync::mass_delete_hold::group_thousands(*held);
                write!(f, "The number of missing files changed to {held}. Check it and choose again.")
            }
            Self::MassDeleteRestoreInProgress => write!(f, "A restore is already running. Let it finish first."),
            Self::MassDeleteMemberCannotRestore => {
                write!(f, "Only the owner of this shared drive can put these files back on Hippius.")
            }
            Self::EmptyRemoteNothingHeld => write!(f, "This drive is no longer waiting for a decision."),
            Self::EmptyRemoteMemberCannotConfirm => write!(
                f,
                "Only the owner of this shared drive can confirm it is empty. Your files are kept; remove the drive to stop syncing it."
            ),
            Self::RecoverySeedRequired => write!(f, "Enter your recovery seed to set a new unlock password."),
        }
    }
}

/// Serialize `AppError` for Tauri IPC.
///
/// **This impl LOGS as a side effect** (see the comment at the log site):
/// serialization is treated as "the error crossed the IPC boundary", which
/// is true today because Tauri's `InvokeError` conversion is the only
/// production serializer of `AppError`. Do not serialize `AppError` for any
/// other purpose (persisted records, event payloads, structs deriving
/// `Serialize` with an `AppError` field) — each such serialization would
/// mint a spurious "IPC command returned an error" line. Give that use its
/// own wire type instead.
///
/// Produces `{ "kind": "Db", "message": "..." }` for most variants. For
/// `NotReady`, the serialized form also carries a `subkind` field whose
/// value is the SCREAMING_SNAKE_CASE name of the [`NotReadyKind`]
/// variant (e.g. `"NOT_ENOUGH_DISK_SPACE"`). The frontend can then
/// dispatch on `err.subkind` instead of pattern-matching English
/// substrings of `err.message` — the substring match was fragile and
/// broke silently whenever the Display text was reworded.
/// The two `AppError::Auth` messages that are routine rather than failures:
/// account-scoped commands that fire before `restore_session` has hydrated the
/// in-memory session. Matched on the exact strings produced by
/// `AppState::require_session_account` / `active_account`, so a reworded or
/// newly added auth failure logs at `warn` by default — the safe direction.
/// Mirrors `isExpectedNoSessionError` in `app/lib/utils/errorUtils.ts`.
fn is_boot_gap_auth(message: &str) -> bool {
    message == "No active account set" || message == "Requested account is not the active session account"
}

impl AppError {
    /// True for the kinds that describe an expected user/state precondition
    /// (surfaced by the frontend, routinely hit in normal operation) rather
    /// than something going wrong. An explicit match so adding a variant
    /// forces a decision about its logging tier.
    fn is_expected_precondition(&self) -> bool {
        match self {
            Self::NotReady(_) | Self::Validation(_) | Self::WrongUnlockPassword | Self::NotFound(_) | Self::PlanRefused(_) => true,
            // `Auth` splits. The boot-gap rejection fires several times on
            // every launch before `restore_session` hydrates, and the
            // frontend documents it as such (`isExpectedNoSessionError`) —
            // at warn it would crowd the support bundle on every start.
            // Every OTHER `Auth` is a terminal, user-visible failure, and
            // blanket-classifying the variant made the whole OAuth sign-in
            // flow invisible: its rejections logged at `debug`, which the
            // default `Hippius=info` filter drops, so a failed sign-in left
            // NOTHING in the log file to diagnose from.
            Self::Auth(msg) => is_boot_gap_auth(msg),
            Self::SessionRejected
            | Self::KeychainUnavailable
            | Self::UntrustedPaymentLink
            | Self::PaymentLinkMissing
            | Self::Db(_)
            | Self::Io(_)
            | Self::Http(_)
            | Self::Json(_)
            | Self::Zip(_)
            | Self::Substrate(_)
            | Self::Hcfs(_)
            | Self::Crypto(_)
            | Self::Api { .. }
            | Self::ChallengeRefused
            | Self::Progress(_)
            | Self::Lock(_)
            | Self::Intent(_)
            | Self::Vpn(_)
            | Self::Other(_) => false,
        }
    }

    /// Display text for the boundary log line, with any reqwest-rendered
    /// request URL scrubbed. reqwest 0.13's `Display` appends `for url (…)`,
    /// and a tokenized share route carries the plaintext capability in its
    /// path — which the log scrubber cannot redact (a bare token inside a
    /// URL is unlabelled). The scrub runs on the RENDERED TEXT of every
    /// variant, not on `Http`'s `Url` accessor: hcfs-client's `share.rs`
    /// stringifies reqwest errors without `without_url` (unlike
    /// `folder_share.rs`), so by the time a share-route failure reaches this
    /// boundary it is an `Hcfs` string with the URL already baked in. Only
    /// the logged copy is stripped; the wire message is unchanged (the
    /// frontend already receives it today).
    fn log_text(&self) -> String {
        // reqwest's one URL-rendering form (its error.rs writes
        // ` for url ({url})` whenever a URL is attached); URLs contain no
        // `)`, so the class ends exactly at the closing parenthesis.
        static REQWEST_URL_IN_TEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"for url \([^)]*\)").expect("static url regex"));

        let text = self.to_string();
        match REQWEST_URL_IN_TEXT.replace_all(&text, "for url (<redacted>)") {
            Cow::Borrowed(_) => text,
            Cow::Owned(scrubbed) => scrubbed,
        }
    }
}

/// How long one boundary `warn!` speaks for its error kind. Sized against
/// the frontend's fastest pollers (6s refresh on the billing/storage hooks):
/// a dead dependency then costs one line a minute instead of ten, so hours
/// of polling can no longer evict the actual incident from the support
/// bundle's 5 MB per-file tail.
const WARN_LOG_WINDOW: std::time::Duration = std::time::Duration::from_mins(1);

/// Per-kind throttle for the boundary `warn!`. Keyed on the kind name, so
/// the map is bounded by the variant count; suppressed repeats are counted
/// and reported when the window reopens, keeping the timeline of a long
/// outage legible from the warn lines alone.
struct WarnThrottle {
    window: std::time::Duration,
    state: std::sync::Mutex<std::collections::HashMap<&'static str, KindWindow>>,
}

struct KindWindow {
    last_logged: std::time::Instant,
    suppressed: u64,
}

impl WarnThrottle {
    fn new(window: std::time::Duration) -> Self {
        Self {
            window,
            state: std::sync::Mutex::new(std::collections::HashMap::new()),
        }
    }

    /// `Some(suppressed)` — log now, naming how many repeats the closed
    /// window swallowed; `None` — suppress (the caller demotes to debug).
    /// `now` is a parameter so the window logic is testable without a clock.
    fn decide(&self, kind: &'static str, now: std::time::Instant) -> Option<u64> {
        // Poison recovery is safe: the map only paces log lines.
        let mut state = self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner);

        match state.entry(kind) {
            std::collections::hash_map::Entry::Vacant(vacant) => {
                vacant.insert(KindWindow {
                    last_logged: now,
                    suppressed: 0,
                });
                Some(0)
            }
            std::collections::hash_map::Entry::Occupied(mut occupied) => {
                let window = occupied.get_mut();
                // `duration_since` saturates to zero for an earlier `now`,
                // so a non-monotonic-looking pair suppresses, never panics.
                if now.duration_since(window.last_logged) >= self.window {
                    let suppressed = window.suppressed;
                    window.last_logged = now;
                    window.suppressed = 0;
                    Some(suppressed)
                } else {
                    window.suppressed += 1;
                    None
                }
            }
        }
    }
}

static WARN_THROTTLE: LazyLock<WarnThrottle> = LazyLock::new(|| WarnThrottle::new(WARN_LOG_WINDOW));

/// Test-only: forget a kind's window so a test can assert the warn path
/// deterministically. Call while holding the capture lock.
#[cfg(test)]
fn reset_warn_throttle(kind: &'static str) {
    WARN_THROTTLE.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(kind);
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;

        let kind = match self {
            Self::Db(_) => "Db",
            Self::Io(_) => "Io",
            Self::Http(_) => "Http",
            Self::Json(_) => "Json",
            Self::Zip(_) => "Zip",
            Self::Substrate(_) => "Substrate",
            Self::Hcfs(_) => "Hcfs",
            Self::Crypto(_) => "Crypto",
            Self::Api { .. } => "Api",
            Self::Validation(_) => "Validation",
            Self::WrongUnlockPassword => "WrongUnlockPassword",
            Self::NotFound(_) => "NotFound",
            Self::Auth(_) => "Auth",
            Self::ChallengeRefused => "ChallengeRefused",
            Self::SessionRejected => "SessionRejected",
            Self::KeychainUnavailable => "KeychainUnavailable",
            Self::UntrustedPaymentLink => "UntrustedPaymentLink",
            Self::PaymentLinkMissing => "PaymentLinkMissing",
            Self::PlanRefused(_) => "PlanRefused",
            Self::NotReady(_) => "NotReady",
            Self::Progress(_) => "Progress",
            Self::Lock(_) => "Lock",
            Self::Intent(_) => "Intent",
            Self::Vpn(_) => "Vpn",
            Self::Other(_) => "Other",
        };

        // Serialization is the one choke point every IPC error crosses on
        // its way to the renderer, so logging here guarantees that every
        // error the user might see leaves a matching line in the support
        // logs — even for commands that log nothing themselves. Expected
        // preconditions stay at debug: the frontend surfaces them, and at
        // warn they would crowd real diagnostics out of the bundle.
        if self.is_expected_precondition() {
            tracing::debug!(kind, error = %self.log_text(), "IPC command returned an expected precondition error");
        } else {
            match WARN_THROTTLE.decide(kind, std::time::Instant::now()) {
                Some(suppressed) => {
                    tracing::warn!(kind, suppressed_repeats = suppressed, error = %self.log_text(), "IPC command returned an error");
                }
                None => {
                    tracing::debug!(kind, error = %self.log_text(), "IPC command returned an error (repeat, throttled from warn)");
                }
            }
        }

        if let Self::NotReady(subkind @ NotReadyKind::MassDeleteHoldChanged { held }) = self {
            // The one subkind with data the FE acts on: the new count to show.
            let mut s = serializer.serialize_struct("AppError", 4)?;
            s.serialize_field("kind", kind)?;
            s.serialize_field("subkind", subkind.wire_name())?;
            s.serialize_field("message", &self.to_string())?;
            s.serialize_field("held", held)?;
            s.end()
        } else if let Self::NotReady(subkind) = self {
            let mut s = serializer.serialize_struct("AppError", 3)?;
            s.serialize_field("kind", kind)?;
            s.serialize_field("subkind", subkind.wire_name())?;
            s.serialize_field("message", &self.to_string())?;
            s.end()
        } else {
            let mut s = serializer.serialize_struct("AppError", 2)?;
            s.serialize_field("kind", kind)?;
            s.serialize_field("message", &self.to_string())?;
            s.end()
        }
    }
}

// Tauri 2 has a blanket `impl<T: Serialize> From<T> for InvokeError`,
// so `AppError` is automatically usable as a command error type via the
// `Serialize` impl above — no explicit `From` impl needed.

/// Project-wide result type alias. Every Tauri command and most
/// async helpers return this.
pub type Result<T> = std::result::Result<T, AppError>;

/// Bridge: accept existing `Result<_, String>` into `AppError`.
impl From<String> for AppError {
    fn from(s: String) -> Self {
        Self::Other(s)
    }
}

/// Bridge: accept `&str` errors.
impl From<&str> for AppError {
    fn from(s: &str) -> Self {
        Self::Other(s.to_string())
    }
}

/// Convenience for mutex lock poisoning.
impl<T> From<std::sync::PoisonError<T>> for AppError {
    fn from(e: std::sync::PoisonError<T>) -> Self {
        Self::Lock(e.to_string())
    }
}

/// Bridge: accept `Box<dyn Error>` (returned by hcfs-client, zip, etc.).
impl From<Box<dyn std::error::Error>> for AppError {
    fn from(e: Box<dyn std::error::Error>) -> Self {
        Self::Other(e.to_string())
    }
}

/// Bridge: accept `Box<dyn Error + Send + Sync>`.
impl From<Box<dyn std::error::Error + Send + Sync>> for AppError {
    fn from(e: Box<dyn std::error::Error + Send + Sync>) -> Self {
        Self::Other(e.to_string())
    }
}

/// Bridge from the existing [`crate::api::client::ApiError`] type.
///
/// A session problem gets the same kinds the indexer gives it, so billing and
/// every other `ApiClient` screen ask the user to sign in again (or unlock
/// the keychain) instead of showing a status code: HTTP 401 and a missing
/// token are `SessionRejected`, a locked keychain is `KeychainUnavailable`.
/// A 403 stays `Api`: it is a refusal of this request, not of the session,
/// and reading it as one would send the user round a re-login loop.
impl From<crate::api::client::ApiError> for AppError {
    fn from(err: crate::api::client::ApiError) -> Self {
        use crate::api::client::ApiError;
        match err {
            ApiError::Http { status: 401, .. } | ApiError::NoToken => Self::SessionRejected,
            ApiError::KeychainLocked => Self::KeychainUnavailable,
            ApiError::Http { status, body } => Self::Api { status, body },
            ApiError::Other(msg) => Self::Other(msg),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialize_other_error_has_kind_and_message() {
        let err = AppError::Other("test error".into());
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "Other");
        assert_eq!(json["message"], "test error");
    }

    #[test]
    fn serialize_not_ready_has_kind_and_message() {
        let err = AppError::NotReady(NotReadyKind::SyncSetup);
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "NotReady");
        assert!(json["message"].as_str().expect("message str").contains("Sync setup"));
    }

    /// The large-delete prompt shows the new count from this field; it must
    /// not have to parse the message.
    #[test]
    fn hold_changed_carries_the_new_count() {
        let err = AppError::NotReady(NotReadyKind::MassDeleteHoldChanged { held: 1_800 });
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "NotReady");
        assert_eq!(json["subkind"], "MASS_DELETE_HOLD_CHANGED");
        assert_eq!(json["held"], 1_800);
        assert!(
            json["message"].as_str().expect("message").contains("changed to 1,800."),
            "the count reads as the banner writes it"
        );

        let other = serde_json::to_value(AppError::NotReady(NotReadyKind::MassDeleteNothingHeld)).expect("serialize");
        assert!(other.get("held").is_none(), "only the changed-hold subkind carries a count");
    }

    /// The frontend picks the indexer screens' copy by these kinds; they must
    /// not collapse into `Auth`, which it treats as a quiet boot gap.
    #[test]
    fn session_rejected_and_keychain_unavailable_have_their_own_kinds() {
        let rejected = serde_json::to_value(AppError::SessionRejected).expect("serialize");
        assert_eq!(rejected["kind"], "SessionRejected");
        assert_eq!(rejected["message"], "Your session has expired. Sign in again to load this.");

        let keychain = serde_json::to_value(AppError::KeychainUnavailable).expect("serialize");
        assert_eq!(keychain["kind"], "KeychainUnavailable");
        assert_eq!(keychain["message"], "Your system keychain is locked. Unlock it and try again.");
    }

    #[test]
    fn from_string_produces_other() {
        let err = AppError::from("hello".to_string());
        assert!(matches!(err, AppError::Other(ref s) if s == "hello"));
    }

    #[test]
    fn from_str_produces_other() {
        let err = AppError::from("world");
        assert!(matches!(err, AppError::Other(ref s) if s == "world"));
    }

    #[test]
    fn display_validation_is_message_only() {
        let err = AppError::Validation("bad input".into());
        assert_eq!(err.to_string(), "bad input");
    }

    #[test]
    fn display_api_error_includes_status() {
        let err = AppError::Api {
            status: 404,
            body: "not found".into(),
        };
        let display = err.to_string();
        assert!(display.contains("404"), "should contain status: {display}");
        assert!(display.contains("not found"), "should contain body: {display}");
    }

    #[test]
    fn serialize_api_error_has_kind_api() {
        // Serializing a warn-tier error consumes its throttle window; hold
        // the capture lock so this can't interleave with a capture test's
        // reset-then-serialize sequence.
        let _capture_guard = crate::test_helpers::capture_lock();
        let err = AppError::Api {
            status: 500,
            body: "internal".into(),
        };
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "Api");
    }

    #[test]
    fn not_ready_kind_serializes_screaming_snake() {
        let err = AppError::NotReady(NotReadyKind::DriveNotInitialized);
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["subkind"], "DRIVE_NOT_INITIALIZED");
    }

    /// Regression pin: an uninitialized pool surfaces as
    /// `NotReady(DatabaseNotReady)` and serializes with the `subkind` the
    /// frontend dispatches on, rather than the misleading `Db(PoolClosed)`.
    #[test]
    fn pool_uninitialized_is_not_ready_database_not_ready() {
        let state = crate::app_state::AppState::new();
        let err = state.pool().expect_err("uninitialized pool must error");
        match err {
            AppError::NotReady(NotReadyKind::DatabaseNotReady) => {}
            other => panic!("expected NotReady(DatabaseNotReady), got {other:?}"),
        }
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "NotReady");
        assert_eq!(json["subkind"], "DATABASE_NOT_READY");
    }

    #[test]
    fn io_error_converts_via_from() {
        let io_err = std::io::Error::new(std::io::ErrorKind::NotFound, "gone");
        let app_err = AppError::from(io_err);
        assert!(matches!(app_err, AppError::Io(_)));
        assert!(app_err.to_string().contains("gone"));
    }

    #[test]
    fn poison_error_converts_via_from() {
        let mutex = std::sync::Mutex::new(42);
        // Poison the mutex
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _guard = mutex.lock().expect("lock");
            panic!("intentional");
        }));
        let lock_result = mutex.lock();
        assert!(lock_result.is_err());
        let app_err = AppError::from(lock_result.unwrap_err());
        assert!(matches!(app_err, AppError::Lock(_)));
    }

    #[test]
    fn api_error_bridge_http() {
        let api_err = crate::api::client::ApiError::Http {
            status: 502,
            body: "bad gateway".into(),
        };
        let app_err = AppError::from(api_err);
        assert!(matches!(app_err, AppError::Api { status: 502, body: _ }));
    }

    /// An expired or missing session reads as `SessionRejected` on every
    /// `ApiClient` screen, as it does on the indexer's.
    #[test]
    fn api_error_bridge_session_problems_are_session_rejected() {
        let expired = AppError::from(crate::api::client::ApiError::Http {
            status: 401,
            body: "{\"detail\":\"Invalid token.\"}".into(),
        });
        assert!(matches!(expired, AppError::SessionRejected), "401: {expired:?}");
        assert_eq!(serde_json::to_value(&expired).unwrap()["kind"], "SessionRejected");

        let missing = AppError::from(crate::api::client::ApiError::NoToken);
        assert!(matches!(missing, AppError::SessionRejected), "no token: {missing:?}");

        let locked = AppError::from(crate::api::client::ApiError::KeychainLocked);
        assert!(matches!(locked, AppError::KeychainUnavailable), "keychain: {locked:?}");
    }

    /// A 403 or a server failure is not a session problem: it keeps its
    /// status and never asks the user to sign in again.
    #[test]
    fn api_error_bridge_other_statuses_stay_api() {
        for status in [400u16, 402, 403, 404, 409, 500, 502, 503] {
            let err = AppError::from(crate::api::client::ApiError::Http { status, body: "x".into() });
            assert!(matches!(err, AppError::Api { status: s, .. } if s == status), "{status}: {err:?}");
        }
    }

    #[test]
    fn api_error_bridge_other() {
        let api_err = crate::api::client::ApiError::Other("timeout".into());
        let app_err = AppError::from(api_err);
        assert!(matches!(app_err, AppError::Other(ref s) if s == "timeout"));
    }

    // ── From impls for remaining types ──────────────────────────────

    #[test]
    fn json_error_converts_via_from() {
        let json_err: serde_json::Error = serde_json::from_str::<String>("not valid json").unwrap_err();
        let app_err = AppError::from(json_err);
        assert!(matches!(app_err, AppError::Json(_)));
        assert!(app_err.to_string().contains("JSON error"), "display: {app_err}");
    }

    #[test]
    fn box_dyn_error_converts_to_other() {
        let boxed: Box<dyn std::error::Error> = Box::new(std::io::Error::other("oops"));
        let app_err = AppError::from(boxed);
        assert!(matches!(app_err, AppError::Other(_)));
        assert!(app_err.to_string().contains("oops"));
    }

    #[test]
    fn box_dyn_error_send_sync_converts_to_other() {
        let boxed: Box<dyn std::error::Error + Send + Sync> = Box::new(std::io::Error::other("boom"));
        let app_err = AppError::from(boxed);
        assert!(matches!(app_err, AppError::Other(_)));
        assert!(app_err.to_string().contains("boom"));
    }

    // ── NotReadyKind round-trip through JSON ────────────────────────

    /// Drift guard between the Rust `NotReadyKind` and the mirrored TS union in
    /// `app/lib/utils/dispatchTauriError.ts`. `expected_wire_name`'s match is
    /// exhaustive, so adding a variant fails to COMPILE here until its wire name
    /// is declared — a forcing reminder to also update the TS union. The
    /// assertion then pins the FULL wire path (the `subkind` field of a
    /// serialized `AppError::NotReady`) against the declared name, so a rename
    /// in `wire_name()` or the Serialize impl is caught, not silently skipped.
    #[test]
    fn not_ready_kind_all_variants_serialize_screaming_snake() {
        fn expected_wire_name(kind: &NotReadyKind) -> &'static str {
            match kind {
                NotReadyKind::SyncSetup => "SYNC_SETUP",
                NotReadyKind::DriveNotInitialized => "DRIVE_NOT_INITIALIZED",
                NotReadyKind::DriveNotUnlocked => "DRIVE_NOT_UNLOCKED",
                NotReadyKind::SyncInProgress => "SYNC_IN_PROGRESS",
                NotReadyKind::NoEncryptionKey => "NO_ENCRYPTION_KEY",
                NotReadyKind::ConfigMissing => "CONFIG_MISSING",
                NotReadyKind::MasterMnemonicUnrecoverable => "MASTER_MNEMONIC_UNRECOVERABLE",
                NotReadyKind::NotEnoughDiskSpace => "NOT_ENOUGH_DISK_SPACE",
                NotReadyKind::SigningKeyUnavailable => "SIGNING_KEY_UNAVAILABLE",
                NotReadyKind::InsufficientCredits => "INSUFFICIENT_CREDITS",
                NotReadyKind::StorageLimitReached => "STORAGE_LIMIT_REACHED",
                NotReadyKind::SupersededByPause => "SUPERSEDED_BY_PAUSE",
                NotReadyKind::DatabaseNotReady => "DATABASE_NOT_READY",
                NotReadyKind::RateLimited { .. } => "RATE_LIMITED",
                NotReadyKind::VpnNotConnected => "VPN_NOT_CONNECTED",
                NotReadyKind::SharedDrivesUnavailable => "SHARED_DRIVES_UNAVAILABLE",
                NotReadyKind::SharedDrivesNotEntitled => "SHARED_DRIVES_NOT_ENTITLED",
                NotReadyKind::ScreenRecordingPermission => "SCREEN_RECORDING_PERMISSION",
                NotReadyKind::CaptureDestinationUnset => "CAPTURE_DESTINATION_UNSET",
                NotReadyKind::RecordingLimitReached => "RECORDING_LIMIT_REACHED",
                NotReadyKind::RecordingTooLong => "RECORDING_TOO_LONG",
                NotReadyKind::CapturePlanUnavailable => "CAPTURE_PLAN_UNAVAILABLE",
                NotReadyKind::CaptureNoDrivePlan => "CAPTURE_NO_DRIVE_PLAN",
                NotReadyKind::RecordingCountUnavailable => "RECORDING_COUNT_UNAVAILABLE",
                NotReadyKind::EmailInvitesUnavailable => "EMAIL_INVITES_UNAVAILABLE",
                NotReadyKind::FolderInvitesUnavailable => "FOLDER_INVITES_UNAVAILABLE",
                NotReadyKind::FolderEditorInvitesUnavailable => "FOLDER_EDITOR_INVITES_UNAVAILABLE",
                NotReadyKind::FolderEmailInvitesUnavailable => "FOLDER_EMAIL_INVITES_UNAVAILABLE",
                NotReadyKind::DriveFull => "DRIVE_FULL",
                NotReadyKind::MassDeleteNothingHeld => "MASS_DELETE_NOTHING_HELD",
                NotReadyKind::MassDeleteHoldChanged { .. } => "MASS_DELETE_HOLD_CHANGED",
                NotReadyKind::MassDeleteRestoreInProgress => "MASS_DELETE_RESTORE_IN_PROGRESS",
                NotReadyKind::MassDeleteMemberCannotRestore => "MASS_DELETE_MEMBER_CANNOT_RESTORE",
                NotReadyKind::EmptyRemoteNothingHeld => "EMPTY_REMOTE_NOTHING_HELD",
                NotReadyKind::EmptyRemoteMemberCannotConfirm => "EMPTY_REMOTE_MEMBER_CANNOT_CONFIRM",
                NotReadyKind::RecoverySeedRequired => "RECOVERY_SEED_REQUIRED",
            }
        }
        for kind in [
            NotReadyKind::SyncSetup,
            NotReadyKind::DriveNotInitialized,
            NotReadyKind::DriveNotUnlocked,
            NotReadyKind::SyncInProgress,
            NotReadyKind::NoEncryptionKey,
            NotReadyKind::ConfigMissing,
            NotReadyKind::MasterMnemonicUnrecoverable,
            NotReadyKind::NotEnoughDiskSpace,
            NotReadyKind::SigningKeyUnavailable,
            NotReadyKind::InsufficientCredits,
            NotReadyKind::StorageLimitReached,
            NotReadyKind::SupersededByPause,
            NotReadyKind::DatabaseNotReady,
            NotReadyKind::RateLimited {
                message: "Try again in 5 minutes.".into(),
            },
            NotReadyKind::VpnNotConnected,
            NotReadyKind::SharedDrivesUnavailable,
            NotReadyKind::SharedDrivesNotEntitled,
            NotReadyKind::ScreenRecordingPermission,
            NotReadyKind::CaptureDestinationUnset,
            NotReadyKind::RecordingLimitReached,
            NotReadyKind::RecordingTooLong,
            NotReadyKind::CapturePlanUnavailable,
            NotReadyKind::CaptureNoDrivePlan,
            NotReadyKind::RecordingCountUnavailable,
            NotReadyKind::EmailInvitesUnavailable,
            NotReadyKind::FolderInvitesUnavailable,
            NotReadyKind::FolderEditorInvitesUnavailable,
            NotReadyKind::FolderEmailInvitesUnavailable,
            NotReadyKind::DriveFull,
            NotReadyKind::MassDeleteNothingHeld,
            NotReadyKind::MassDeleteHoldChanged { held: 7 },
            NotReadyKind::MassDeleteRestoreInProgress,
            NotReadyKind::MassDeleteMemberCannotRestore,
            NotReadyKind::EmptyRemoteNothingHeld,
            NotReadyKind::EmptyRemoteMemberCannotConfirm,
            NotReadyKind::RecoverySeedRequired,
        ] {
            let expected = expected_wire_name(&kind);
            let json = serde_json::to_value(AppError::NotReady(kind.clone())).expect("serialize");
            assert_eq!(json["subkind"], expected, "variant {kind:?} should serialize subkind {expected}");
        }
    }

    /// The lockout variant must surface the rate limiter's retry-after text as
    /// the message (the FE shows it verbatim) while keeping the structural
    /// `RATE_LIMITED` subkind the FE dispatches on.
    #[test]
    fn rate_limited_carries_retry_after_message_on_the_wire() {
        let err = AppError::NotReady(NotReadyKind::RateLimited {
            message: "Too many failed attempts. Try again in 5 minute(s).".into(),
        });
        let json = serde_json::to_value(&err).expect("serialize");
        assert_eq!(json["kind"], "NotReady");
        assert_eq!(json["subkind"], "RATE_LIMITED");
        assert_eq!(json["message"], "Too many failed attempts. Try again in 5 minute(s).");
    }

    // ── Display for every variant ───────────────────────────────────

    #[test]
    fn display_db_error_has_prefix() {
        // SQLx ColumnNotFound is the easiest error to construct without a DB.
        let err = AppError::Db(sqlx::Error::ColumnNotFound("test_col".into()));
        let msg = err.to_string();
        assert!(msg.starts_with("Database error:"), "got: {msg}");
        assert!(msg.contains("test_col"), "got: {msg}");
    }

    #[test]
    fn display_io_error_has_prefix() {
        let err = AppError::Io(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "no access"));
        assert!(err.to_string().starts_with("I/O error:"), "got: {err}");
    }

    #[test]
    fn display_substrate_error() {
        let err = AppError::Substrate("rpc timeout".into());
        assert_eq!(err.to_string(), "Blockchain RPC error: rpc timeout");
    }

    #[test]
    fn display_hcfs_error() {
        let err = AppError::Hcfs("sync failed".into());
        assert_eq!(err.to_string(), "HCFS client error: sync failed");
    }

    #[test]
    fn display_crypto_error() {
        let err = AppError::Crypto("bad key".into());
        assert_eq!(err.to_string(), "Cryptography error: bad key");
    }

    #[test]
    fn display_auth_error() {
        let err = AppError::Auth("expired token".into());
        assert_eq!(err.to_string(), "Authentication error: expired token");
    }

    #[test]
    fn display_progress_error() {
        let err = AppError::Progress("tracker fail".into());
        assert_eq!(err.to_string(), "Progress error: tracker fail");
    }

    #[test]
    fn display_lock_error() {
        let err = AppError::Lock("mutex poisoned".into());
        assert_eq!(err.to_string(), "Lock poisoned: mutex poisoned");
    }

    #[test]
    fn display_not_ready_shows_kind_message() {
        let err = AppError::NotReady(NotReadyKind::SyncInProgress);
        assert_eq!(err.to_string(), "Sync is in progress, please wait");
    }

    #[test]
    fn display_other_is_passthrough() {
        let err = AppError::Other("raw message".into());
        assert_eq!(err.to_string(), "raw message");
    }

    // ── Tauri IPC serialization structure ────────────────────────────

    #[test]
    fn serialize_every_variant_has_kind_and_message() {
        // Serializing warn-tier errors consumes their throttle windows; hold
        // the capture lock so this can't interleave with a capture test's
        // reset-then-serialize sequence.
        let _capture_guard = crate::test_helpers::capture_lock();
        let variants: Vec<AppError> = vec![
            AppError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, "missing")),
            AppError::Json(serde_json::from_str::<String>("bad").unwrap_err()),
            AppError::Zip(zip::result::ZipError::FileNotFound),
            AppError::Substrate("rpc".into()),
            AppError::Hcfs("sync".into()),
            AppError::Crypto("key".into()),
            AppError::Api {
                status: 403,
                body: "forbidden".into(),
            },
            AppError::Validation("invalid".into()),
            AppError::WrongUnlockPassword,
            AppError::NotFound("wallet 1 not found".into()),
            AppError::Auth("unauth".into()),
            AppError::ChallengeRefused,
            AppError::SessionRejected,
            AppError::KeychainUnavailable,
            AppError::UntrustedPaymentLink,
            AppError::PaymentLinkMissing,
            AppError::PlanRefused("Your balance does not cover this plan.".into()),
            AppError::NotReady(NotReadyKind::ConfigMissing),
            AppError::Progress("tracker".into()),
            AppError::Lock("poisoned".into()),
            AppError::Intent(crate::sync::intent::IntentError::Db(sqlx::Error::ColumnNotFound("test_col".into()))),
            AppError::Vpn(crate::vpn::error::VpnError::NotConfigured),
            AppError::Other("misc".into()),
        ];
        let expected_kinds = [
            "Io",
            "Json",
            "Zip",
            "Substrate",
            "Hcfs",
            "Crypto",
            "Api",
            "Validation",
            "WrongUnlockPassword",
            "NotFound",
            "Auth",
            "ChallengeRefused",
            "SessionRejected",
            "KeychainUnavailable",
            "UntrustedPaymentLink",
            "PaymentLinkMissing",
            "PlanRefused",
            "NotReady",
            "Progress",
            "Lock",
            "Intent",
            "Vpn",
            "Other",
        ];

        for (err, expected_kind) in variants.iter().zip(expected_kinds.iter()) {
            let json = serde_json::to_value(err).expect("serialize");
            assert_eq!(json["kind"], *expected_kind, "wrong kind for {err:?}");
            assert!(json["message"].is_string(), "missing message for {err:?}");
            assert!(!json["message"].as_str().unwrap().is_empty(), "empty message for {err:?}");
        }
    }

    // ── NotReadyKind Display ────────────────────────────────────────

    #[test]
    fn not_ready_kind_display_all_variants() {
        let cases = [
            (NotReadyKind::SyncSetup, "Sync setup required"),
            (NotReadyKind::DriveNotInitialized, "Drive not initialized"),
            (NotReadyKind::DriveNotUnlocked, "Drive is not unlocked"),
            (NotReadyKind::SyncInProgress, "Sync is in progress, please wait"),
            (NotReadyKind::NoEncryptionKey, "No encryption key available"),
            (NotReadyKind::ConfigMissing, "HCFS config not found. Please set up sync first."),
            (
                NotReadyKind::MasterMnemonicUnrecoverable,
                "This computer can't open your files. Log out and sign in again to continue.",
            ),
            (NotReadyKind::NotEnoughDiskSpace, "Not enough disk space to complete this operation."),
            (
                NotReadyKind::SigningKeyUnavailable,
                "This action needs your access key. Log out and sign in again with your access key to continue.",
            ),
            (NotReadyKind::InsufficientCredits, "Insufficient credits to perform this action."),
            (NotReadyKind::StorageLimitReached, "This would go past the storage your plan includes."),
            (
                NotReadyKind::SupersededByPause,
                "Sync start was superseded by a pause or removal of this folder.",
            ),
            (
                NotReadyKind::DatabaseNotReady,
                "The application is still starting up. Please try again in a moment.",
            ),
            (NotReadyKind::VpnNotConnected, "Connect to the VPN before opening a VM connection."),
        ];
        for (kind, expected) in cases {
            assert_eq!(kind.to_string(), expected);
        }
    }

    #[test]
    fn warn_throttle_logs_first_and_counts_suppressed_repeats() {
        let throttle = WarnThrottle::new(std::time::Duration::from_mins(1));
        let t0 = std::time::Instant::now();
        let at = |secs| t0 + std::time::Duration::from_secs(secs);

        assert_eq!(throttle.decide("Db", t0), Some(0), "first hit logs immediately");
        assert_eq!(throttle.decide("Db", at(6)), None, "a repeat inside the window is suppressed");
        assert_eq!(throttle.decide("Db", at(12)), None);
        assert_eq!(throttle.decide("Db", at(61)), Some(2), "the reopening warn names the suppressed count");
        assert_eq!(throttle.decide("Db", at(122)), Some(0), "a quiet window resets the count");
    }

    #[test]
    fn warn_throttle_tracks_kinds_independently() {
        let throttle = WarnThrottle::new(std::time::Duration::from_mins(1));
        let t0 = std::time::Instant::now();

        assert_eq!(throttle.decide("Db", t0), Some(0));
        assert_eq!(throttle.decide("Substrate", t0), Some(0), "a different kind has its own window");
        assert_eq!(throttle.decide("Db", t0 + std::time::Duration::from_secs(1)), None);
        assert_eq!(throttle.decide("Substrate", t0 + std::time::Duration::from_secs(1)), None);
    }

    /// A failing dependency behind a 6s frontend poller must not flood the
    /// daily log: identical warns for hours evict the actual incident from
    /// the support bundle's 5 MB tail. One warn per kind per window keeps
    /// the outage timeline; repeats stay visible at debug.
    #[test]
    fn repeated_unexpected_errors_are_throttled_to_one_warn() {
        let capture = crate::test_helpers::capture_logs();
        reset_warn_throttle("Progress");
        for _ in 0..3 {
            let _ = serde_json::to_string(&AppError::Progress("indexer down".into()));
        }

        let text = capture.text();
        assert_eq!(text.matches("WARN").count(), 1, "exactly one warn per window: {text}");
        assert_eq!(text.matches("indexer down").count(), 3, "repeats must stay visible at debug: {text}");
        assert!(text.contains("throttled"), "repeat lines should say why they are not warns: {text}");
    }

    /// Serializing an error IS the moment it crosses the IPC boundary, so
    /// every unexpected error the frontend receives must leave a `warn!`
    /// line — a user reporting an error toast used to have no matching log
    /// line unless the individual command happened to log.
    #[test]
    fn serializing_an_unexpected_error_warns_with_kind_and_message() {
        let capture = crate::test_helpers::capture_logs();
        reset_warn_throttle("Substrate");
        let _ = serde_json::to_string(&AppError::Substrate("rpc exploded".into()));

        let text = capture.text();
        assert!(text.contains("WARN"), "expected a warn-level line: {text}");
        assert!(text.contains("Substrate"), "kind missing from log: {text}");
        assert!(text.contains("rpc exploded"), "message missing from log: {text}");
    }

    /// Expected user-state preconditions (not ready, bad input, not found)
    /// fire routinely in normal operation and are surfaced by the frontend;
    /// at `warn!` they would drown real diagnostics in the support bundle.
    #[test]
    fn serializing_an_expected_precondition_stays_below_warn() {
        let capture = crate::test_helpers::capture_logs();
        let _ = serde_json::to_string(&AppError::NotReady(NotReadyKind::InsufficientCredits));
        let _ = serde_json::to_string(&AppError::Validation("bad label".into()));
        let _ = serde_json::to_string(&AppError::NotFound("wallet gone".into()));
        // The boot-gap rejection: mount-time invokes hit
        // `require_session_account` before `restore_session` hydrates,
        // several times on EVERY launch — documented as expected by the
        // frontend (`errorUtils.isExpectedNoSessionError`). At warn it
        // would open every day's log with a burst of phantom failures.
        let _ = serde_json::to_string(&AppError::Auth("No active account set".into()));

        let text = capture.text();
        assert!(!text.is_empty(), "the debug tier must still record the preconditions");
        assert!(
            !text.contains("WARN") && !text.contains("ERROR"),
            "expected preconditions must not log at warn or above: {text}"
        );
    }

    /// reqwest 0.13's `Display` appends `for url (…)`, and a tokenized share
    /// route carries the plaintext capability in its path — so the boundary
    /// log line must strip the URL, or the rolling logs a support bundle
    /// ships would hold live share tokens the scrubber has no pattern for
    /// (a bare token in a URL path is unlabelled). The wire message keeps
    /// the URL: the frontend already receives it today.
    #[tokio::test]
    async fn http_error_log_line_strips_the_request_url() {
        let err = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .expect("client")
            .get("http://127.0.0.1:9/folder-shares/SECRET-CAPABILITY-TOKEN")
            .send()
            .await
            .expect_err("connecting to the discard port must fail");
        let app_err = AppError::from(err);

        // Precondition: the Display text really does embed the URL — if
        // reqwest stops doing that, this test (and the strip) need a rethink.
        assert!(
            app_err.to_string().contains("SECRET-CAPABILITY-TOKEN"),
            "fixture no longer embeds the URL"
        );

        let capture = crate::test_helpers::capture_logs();
        reset_warn_throttle("Http");
        let _ = serde_json::to_string(&app_err);

        let text = capture.text();
        assert!(!text.contains("SECRET-CAPABILITY-TOKEN"), "request URL leaked into the log: {text}");
        assert!(text.contains("Http"), "kind missing from log: {text}");
    }

    /// A tokenized share-route failure does NOT arrive as `AppError::Http`:
    /// hcfs-client's `share.rs` builds `ShareError::Network(e.to_string())`
    /// (no `without_url`, unlike `folder_share.rs`) and the desktop wraps it
    /// as `AppError::Hcfs(format!(...))` — the reqwest URL text is baked into
    /// the STRING by then, so the strip must work on the rendered text of
    /// every variant, not on the `Http` variant's `Url` accessor.
    #[tokio::test]
    async fn hcfs_error_log_line_strips_the_embedded_request_url() {
        let err = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(5))
            .build()
            .expect("client")
            .get("http://127.0.0.1:9/v1/shares/SECRET-CAPABILITY-TOKEN")
            .send()
            .await
            .expect_err("connecting to the discard port must fail");
        // The exact shape shares/commands.rs produces from ShareError.
        let app_err = AppError::Hcfs(format!("revoke_share: {err}"));

        assert!(
            app_err.to_string().contains("SECRET-CAPABILITY-TOKEN"),
            "fixture no longer embeds the URL"
        );

        let capture = crate::test_helpers::capture_logs();
        reset_warn_throttle("Hcfs");
        let _ = serde_json::to_string(&app_err);

        let text = capture.text();
        assert!(!text.contains("SECRET-CAPABILITY-TOKEN"), "request URL leaked into the log: {text}");
        assert!(text.contains("Hcfs"), "kind missing from log: {text}");
    }

    /// The expected kinds still leave a `debug!` trace, so a verbose run
    /// can reconstruct the full IPC error stream.
    #[test]
    fn expected_preconditions_still_log_at_debug() {
        let capture = crate::test_helpers::capture_logs();
        let _ = serde_json::to_string(&AppError::Validation("bad-label-input".into()));

        let text = capture.text();
        assert!(text.contains("DEBUG"), "expected a debug-level line: {text}");
        assert!(text.contains("bad-label-input"), "debug trace missing: {text}");
    }

    /// The boot-gap rejections stay at `debug`: they fire several times on
    /// every launch, before `restore_session` hydrates the session.
    #[test]
    fn boot_gap_auth_errors_stay_at_debug() {
        for message in ["No active account set", "Requested account is not the active session account"] {
            let capture = crate::test_helpers::capture_logs();
            let _ = serde_json::to_string(&AppError::Auth(message.into()));

            let text = capture.text();
            assert!(!text.contains("WARN"), "boot-gap auth should not warn ({message}): {text}");
            assert!(text.contains("DEBUG"), "expected a debug-level line ({message}): {text}");
        }
    }

    /// Every OTHER `Auth` is a terminal, user-visible failure and MUST reach
    /// the log file. The default filter is `Hippius=info`, so a `debug!` here
    /// is dropped on disk — which is exactly how a failed OAuth sign-in used
    /// to leave no evidence at all for support to work from.
    #[test]
    fn genuine_auth_failures_log_at_warn() {
        let capture = crate::test_helpers::capture_logs();
        // Like every other warn-tier capture test: an earlier test in the
        // process that serialized a genuine `Auth` (the all-kinds pin does)
        // has already consumed this kind's throttle window, and the capture
        // lock only orders the tests -- it does not reopen the window. Without
        // the reset this passes or fails on the runner's thread scheduling.
        reset_warn_throttle("Auth");
        let _ = serde_json::to_string(&AppError::Auth(
            "This sign-in expired or was already completed. Please start a new sign-in from the Hippius app.".into(),
        ));

        let text = capture.text();
        assert!(text.contains("WARN"), "a real auth failure must warn: {text}");
        assert!(text.contains("This sign-in expired"), "message missing from log: {text}");
    }
}
