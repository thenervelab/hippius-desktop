//! A file link already handed out whose bytes are all on the server, but
//! whose `complete` the server has not taken yet.
//!
//! A capture's link is handed out while its file uploads (`capture::deliver`).
//! hcfs-client then uploads the chunks and sends `complete`; when `complete`
//! fails a few times in a row it revokes the share, so a link someone was
//! already given stops opening although every byte arrived. A server fault on
//! `complete` is not a failed upload, so the app finishes such a share itself:
//!
//! 1. [`create_keeping_link`] runs hcfs-client's create and, once every chunk
//!    is stored (its `Finalizing` step, after the link was handed out), drops
//!    it before hcfs-client can revoke. hcfs-client documents that drop: the
//!    caller owns the share from there. Its secret stays in the keystore.
//! 2. [`finish_now`] records the share ([`record`], so a quit or a crash
//!    resumes it) and sends `complete` a few times.
//! 3. A share still not complete is finished in the background ([`resume`])
//!    with growing waits, for hours, across restarts.
//!
//! `complete` is safe to repeat: hcfs-server answers a repeat on a share it
//! already completed with the same 200 and records nothing again, and a
//! repeat racing the first waits for it and gets the same answer.
//!
//! The link is given up only when the server says it is gone (`404`: revoked,
//! or past the server's upload deadline), refuses `complete` outright (a
//! `4xx` that a repeat does not change), or `complete` still fails after
//! [`GIVE_UP_AFTER`]. Then it is revoked, the card (if it shows the link) says
//! the copied link won't open, and a notification says so.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hcfs_client::client::HcfsClient;
use hcfs_client::client::share::{ShareError, ShareKeystore, ShareLinkFn, ShareOptions, SharePhase, ShareProgressFn, ShareResult, ShareSecret};
use sqlx::sqlite::SqlitePool;
use tracing::{info, warn};

use crate::app_state::AppState;
use crate::error::{AppError, Result};

/// The waits between the `complete` tries made while the capture is still
/// being delivered: three tries in about four seconds. Most server hiccups
/// clear by then, and the card is still saying "Finishing".
const INLINE_WAITS: [Duration; 2] = [Duration::from_secs(1), Duration::from_secs(3)];

/// The first wait between background tries; each one after doubles, up to
/// [`MAX_WAIT`].
const FIRST_WAIT: Duration = Duration::from_secs(30);

/// The longest wait between background tries.
const MAX_WAIT: Duration = Duration::from_secs(10 * 60);

/// How long a share is tried for, counted from when its chunks were all up.
/// The server's own upload deadline (an hour from `init` today) usually ends
/// it sooner with a `404`; this bounds a server that keeps failing.
pub const GIVE_UP_AFTER: Duration = Duration::from_secs(6 * 60 * 60);

/// How long one `complete` may take. It finalizes every chunk of the share
/// on the server, so it is given longer than an ordinary owner request.
const COMPLETE_TIMEOUT: Duration = Duration::from_secs(120);

/// The notification's title when a link handed out could not be finished.
pub const LINK_LOST_TITLE: &str = "Link won't open";

/// The notification's text when a link handed out could not be finished.
#[must_use]
pub fn link_lost_body(file_name: &str) -> String {
    format!("The link you copied for {file_name} won't open because its upload couldn't be finished. Share it again to make a new link.")
}

// ─── Taking the share over from hcfs-client ────────────────────────────────

/// What the caller gives [`create_keeping_link`]: the `on_link` to offer the
/// link to, and the flag that `on_link` sets when it handed the link out.
pub struct LinkOut {
    pub on_link: ShareLinkFn,
    pub handed_out: Arc<AtomicBool>,
}

/// How [`create_keeping_link`] ended.
pub enum Created {
    /// hcfs-client finished the share itself (`complete` answered, or a small
    /// file that goes up in one request).
    Finished(ShareResult),
    /// The link was handed out and every chunk is stored; `complete` is the
    /// caller's to send ([`finish_now`]).
    ChunksUp(ShareResult),
}

/// The keystore hcfs-client is given: the caller's, except that once
/// [`Self::hold`] is called a `forget` does nothing. hcfs-client forgets an
/// unfinished share's secret when its create is dropped; a share taken over
/// is still to be finished, and its link is out, so its secret stays.
struct HoldSecret<'a> {
    inner: &'a dyn ShareKeystore,
    held: AtomicBool,
}

impl<'a> HoldSecret<'a> {
    fn new(inner: &'a dyn ShareKeystore) -> Self {
        Self {
            inner,
            held: AtomicBool::new(false),
        }
    }

    fn hold(&self) {
        self.held.store(true, Ordering::SeqCst);
    }
}

impl ShareKeystore for HoldSecret<'_> {
    fn put(&self, token: &str, secret: &ShareSecret) -> std::result::Result<(), ShareError> {
        self.inner.put(token, secret)
    }

    fn get(&self, token: &str) -> std::result::Result<Option<ShareSecret>, ShareError> {
        self.inner.get(token)
    }

    fn forget(&self, token: &str) -> std::result::Result<(), ShareError> {
        if self.held.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.inner.forget(token)
    }
}

/// hcfs-client's `create_share_reporting_link`, except that a link handed out
/// is never revoked over a failed `complete`: once its chunks are all stored
/// the create is dropped, and the share comes back as [`Created::ChunksUp`]
/// for the caller to finish.
///
/// The moment is hcfs-client's `Finalizing` step after `on_link` ran. A
/// small share reports `Finalizing` before its link (it is complete by
/// then), so it is never taken over; nor is a link `on_link` did not hand
/// out, whose failure hcfs-client revokes and the caller makes again.
///
/// hcfs-client may already have sent its first `complete` when it is
/// dropped. That is harmless: the server answers a repeat with the same 200.
///
/// # Errors
///
/// As `create_share_reporting_link`, for anything before the chunks were up.
pub async fn create_keeping_link<R>(
    client: &HcfsClient,
    reader: &mut R,
    plaintext_size: u64,
    options: &ShareOptions<'_>,
    keystore: &dyn ShareKeystore,
    progress: Option<ShareProgressFn>,
    out: LinkOut,
) -> std::result::Result<Created, ShareError>
where
    R: tokio::io::AsyncRead + Send + Unpin,
{
    let LinkOut { on_link, handed_out } = out;
    let link: Arc<Mutex<Option<ShareResult>>> = Arc::new(Mutex::new(None));
    let chunks_up = Arc::new(tokio::sync::Notify::new());

    let on_link: ShareLinkFn = {
        let link = link.clone();
        Box::new(move |result: &ShareResult| {
            if let Ok(mut slot) = link.lock() {
                *slot = Some(result.clone());
            }
            on_link(result);
        })
    };
    let progress: ShareProgressFn = {
        let (link, chunks_up, handed_out) = (link.clone(), chunks_up.clone(), handed_out.clone());
        Arc::new(move |step| {
            let phase = step.phase;
            if let Some(progress) = &progress {
                progress(step);
            }
            let link_out = link.lock().is_ok_and(|slot| slot.is_some()) && handed_out.load(Ordering::Relaxed);
            if phase == SharePhase::Finalizing && link_out {
                // Stored as a permit: the select below takes it the next time
                // it is polled, which is before any retry of `complete`.
                chunks_up.notify_one();
            }
        })
    };

    let holding = HoldSecret::new(keystore);
    let mut create = Box::pin(client.create_share_reporting_link(reader, plaintext_size, options, &holding, Some(progress), Some(on_link)));
    tokio::select! {
        biased;
        () = chunks_up.notified() => {}
        created = &mut create => return created.map(Created::Finished),
    }
    holding.hold();
    drop(create);
    let shared = link.lock().ok().and_then(|mut slot| slot.take());
    shared
        .map(Created::ChunksUp)
        .ok_or_else(|| ShareError::Keystore("the share's link was not kept".into()))
}

// ─── One `complete` ────────────────────────────────────────────────────────

/// What the server said to one `complete`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    /// The share is complete (now, or already).
    Done,
    /// The share is gone: revoked, or past the server's upload deadline.
    Gone,
    /// The server refused it in a way a repeat does not change (for example
    /// a chunk missing). The status is kept for the log.
    Refused(u16),
    /// Worth trying again: no answer, a server fault, too many requests, or
    /// the session being refreshed. The reason is safe to log.
    Retry(String),
}

/// The [`Answer`] for an HTTP status.
#[must_use]
pub fn classify(status: u16) -> Answer {
    // 401/403: a bearer being refreshed; 408/425/429: come back later.
    let worth_repeating = matches!(status, 401 | 403 | 408 | 425 | 429);
    match status {
        200..=299 => Answer::Done,
        404 | 410 => Answer::Gone,
        400..=499 if !worth_repeating => Answer::Refused(status),
        _ => Answer::Retry(format!("status {status}")),
    }
}

/// Send `POST /v1/shares/{token}/complete` once.
async fn post_complete(state: &AppState, account_id: &str, token: &str) -> Answer {
    let api = match super::insights::Api::for_account(state, account_id).await {
        Ok(api) => api,
        Err(e) => return Answer::Retry(format!("no session: {e}")),
    };
    let url = match api.share_url(token, "/complete") {
        Ok(url) => url,
        // A token this app minted always passes; one that does not can
        // never be completed.
        Err(_) => return Answer::Refused(400),
    };
    let sent = state
        .api_client
        .post(url)
        .bearer_auth(&api.bearer)
        // `complete` has no body, and the server's ingress refuses a POST
        // without a length (411) before it reaches the server; hcfs-client
        // sets it for the same reason.
        .header(reqwest::header::CONTENT_LENGTH, "0")
        .timeout(COMPLETE_TIMEOUT)
        .send()
        .await;
    match sent {
        Ok(resp) => classify(resp.status().as_u16()),
        Err(e) => Answer::Retry(super::insights::transport("share complete", e).to_string()),
    }
}

// ─── Pending shares, kept across restarts ──────────────────────────────────

/// A share whose `complete` is still to be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub share_token: String,
    pub account_id: String,
    /// The file's name, for the notification if it cannot be finished.
    pub file_name: String,
    /// When its chunks were all up (Unix seconds).
    pub started_at: i64,
    /// Background tries so far.
    pub attempts: i64,
    /// When the next try is due (Unix seconds).
    pub next_at: i64,
}

const PENDING_COLUMNS: &str = "share_token, account_id, file_name, started_at, attempts, next_at";

fn pending_from(row: &sqlx::sqlite::SqliteRow) -> std::result::Result<Pending, sqlx::Error> {
    use sqlx::Row;
    Ok(Pending {
        share_token: row.try_get("share_token")?,
        account_id: row.try_get("account_id")?,
        file_name: row.try_get("file_name")?,
        started_at: row.try_get("started_at")?,
        attempts: row.try_get("attempts")?,
        next_at: row.try_get("next_at")?,
    })
}

fn now_secs() -> i64 {
    chrono::Utc::now().timestamp()
}

/// Record `token` as pending, due now. A row already there is kept as it
/// is, so a second record never resets its tries.
///
/// # Errors
///
/// The database's.
pub async fn record(pool: &SqlitePool, account_id: &str, token: &str, file_name: &str) -> Result<()> {
    let now = now_secs();
    sqlx::query(
        "INSERT OR IGNORE INTO share_pending_complete (share_token, account_id, file_name, started_at, attempts, next_at)
         VALUES (?, ?, ?, ?, 0, ?)",
    )
    .bind(token)
    .bind(account_id)
    .bind(file_name)
    .bind(now)
    .bind(now)
    .execute(pool)
    .await?;
    Ok(())
}

/// The account's pending shares, the most overdue first.
///
/// # Errors
///
/// The database's.
pub async fn load(pool: &SqlitePool, account_id: &str) -> Result<Vec<Pending>> {
    let sql = format!("SELECT {PENDING_COLUMNS} FROM share_pending_complete WHERE account_id = ? ORDER BY next_at");
    let rows = sqlx::query(&sql).bind(account_id).fetch_all(pool).await?;
    Ok(rows.iter().map(pending_from).collect::<std::result::Result<_, _>>()?)
}

/// The pending share `token`, if it still is.
///
/// # Errors
///
/// The database's.
pub async fn get(pool: &SqlitePool, token: &str) -> Result<Option<Pending>> {
    let sql = format!("SELECT {PENDING_COLUMNS} FROM share_pending_complete WHERE share_token = ?");
    let row = sqlx::query(&sql).bind(token).fetch_optional(pool).await?;
    Ok(row.as_ref().map(pending_from).transpose()?)
}

/// `token` is no longer pending.
///
/// # Errors
///
/// The database's.
pub async fn remove(pool: &SqlitePool, token: &str) -> Result<()> {
    sqlx::query("DELETE FROM share_pending_complete WHERE share_token = ?")
        .bind(token)
        .execute(pool)
        .await?;
    Ok(())
}

/// One more failed try for `row`, due again after [`wait_after`].
async fn bump(pool: &SqlitePool, row: &mut Pending) -> Result<()> {
    row.attempts += 1;
    let wait = i64::try_from(wait_after(row.attempts).as_secs()).unwrap_or(i64::MAX);
    row.next_at = now_secs().saturating_add(wait);
    sqlx::query("UPDATE share_pending_complete SET attempts = ?, next_at = ? WHERE share_token = ?")
        .bind(row.attempts)
        .bind(row.next_at)
        .bind(&row.share_token)
        .execute(pool)
        .await?;
    Ok(())
}

/// The wait after background try `attempts` (1 = the first) failed:
/// [`FIRST_WAIT`], doubling, never more than [`MAX_WAIT`].
#[must_use]
pub fn wait_after(attempts: i64) -> Duration {
    let doublings = u32::try_from(attempts.saturating_sub(1).clamp(0, 16)).unwrap_or(16);
    FIRST_WAIT.saturating_mul(1 << doublings).min(MAX_WAIT)
}

/// Whether `row` has been tried for longer than [`GIVE_UP_AFTER`] at `now`.
#[must_use]
pub fn past_window(row: &Pending, now: i64) -> bool {
    let window = i64::try_from(GIVE_UP_AFTER.as_secs()).unwrap_or(i64::MAX);
    now.saturating_sub(row.started_at) > window
}

// ─── Finishing ─────────────────────────────────────────────────────────────

/// How a try at finishing a share ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// The share is complete: its link opens.
    Completed,
    /// Still not complete; try again later.
    Later,
    /// The link handed out will never open: the share is revoked (or was
    /// already gone) and its secret forgotten. The user is to be told.
    Lost,
    /// The owner revoked the link meanwhile (from the card, Shared Links, or
    /// by deleting the capture): nothing to finish and nothing to say.
    Revoked,
}

/// After the inline tries: whether the share is complete or left pending.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Finish {
    Completed,
    /// `complete` still fails with a fault worth repeating; the share is
    /// recorded and [`resume`] finishes it.
    Pending,
}

/// Finish a share [`create_keeping_link`] took over: record it, then send
/// `complete` up to three times in a few seconds.
///
/// # Errors
///
/// When the link will never open (gone, or refused outright): it is revoked
/// and its secret forgotten, and the error says the upload failed.
pub async fn finish_now(state: &AppState, account_id: &str, token: &str, file_name: &str) -> Result<Finish> {
    let pool = state.pool()?;
    if let Err(e) = record(pool, account_id, token, file_name).await {
        // Not fatal: the tries below still run, only a quit would lose it.
        warn!(error = %e, "pending share not recorded; it is finished only while the app stays open");
    }
    let mut waits = INLINE_WAITS.iter();
    loop {
        let answer = post_complete(state, account_id, token).await;
        let next = waits.next();
        match answer {
            Answer::Done => {
                let _ = remove(pool, token).await;
                return Ok(Finish::Completed);
            }
            // A refusal is tried again while inline tries are left: a repeat
            // racing the `complete` hcfs-client may have sent can be refused
            // once by the server's quota re-check, then answers 200.
            Answer::Refused(status) if next.is_some() => {
                info!(status, "share complete refused; trying again");
            }
            Answer::Gone | Answer::Refused(_) => {
                warn!(?answer, "share complete refused for good; the link is revoked");
                give_up(state, account_id, token).await;
                return Err(AppError::Hcfs(format!("share complete: {answer:?}")));
            }
            Answer::Retry(reason) => {
                if next.is_none() {
                    warn!(%reason, "share complete not taken yet; finishing it in the background");
                    return Ok(Finish::Pending);
                }
                info!(%reason, "share complete not taken yet; trying again");
            }
        }
        if let Some(wait) = next {
            tokio::time::sleep(*wait).await;
        }
    }
}

/// One background try at finishing `row`, with its outcome recorded: the row
/// is removed for every step but [`Step::Later`], which pushes its next try
/// back ([`wait_after`]).
///
/// # Errors
///
/// No database: nothing was tried.
pub async fn try_once(state: &AppState, row: &mut Pending) -> Result<Step> {
    let pool = state.pool()?;
    let token = row.share_token.clone();
    let answer = post_complete(state, &row.account_id, &token).await;
    let step = match answer {
        Answer::Done => {
            info!("pending share completed; its link opens");
            super::commands::after_file_mint(state, &row.account_id, &token).await;
            Step::Completed
        }
        Answer::Gone if !secret_kept(state, &token) => Step::Revoked,
        Answer::Gone | Answer::Refused(_) => {
            warn!(?answer, "pending share can no longer be completed; its link is lost");
            give_up(state, &row.account_id, &token).await;
            Step::Lost
        }
        Answer::Retry(reason) if past_window(row, now_secs()) => {
            warn!(%reason, "pending share still not complete after hours; its link is lost");
            give_up(state, &row.account_id, &token).await;
            Step::Lost
        }
        Answer::Retry(reason) => {
            info!(%reason, attempts = row.attempts + 1, "pending share not complete yet; trying again later");
            Step::Later
        }
    };
    if step == Step::Later {
        bump(pool, row).await?;
    } else {
        remove(pool, &token).await?;
    }
    Ok(step)
}

/// Whether this app still holds `token`'s secret. A revoke from the app
/// forgets it, which is how a `404` from a revoke tells itself apart from
/// one from the server's deadline.
fn secret_kept(state: &AppState, token: &str) -> bool {
    let Ok(pool) = state.pool() else { return false };
    super::SqliteShareKeystore::new(pool.clone())
        .get(token)
        .is_ok_and(|secret| secret.is_some())
}

/// The link will never open: revoke it (best effort; it may be gone
/// already) and forget its secret, as hcfs-client does for a failed upload.
async fn give_up(state: &AppState, account_id: &str, token: &str) {
    let Ok(pool) = state.pool() else { return };
    let keystore = super::SqliteShareKeystore::new(pool.clone());
    match super::client::build_account_client(pool, account_id).await {
        Ok(client) => match client.revoke_share(token, &keystore).await {
            Ok(()) | Err(ShareError::NotFound) => {}
            Err(e) => warn!(error = %e, "lost share not revoked; the server reaps it at its upload deadline"),
        },
        Err(e) => warn!(error = %e, "lost share not revoked; the server reaps it at its upload deadline"),
    }
    if let Err(e) = keystore.forget(token) {
        warn!(error = ?e, "lost share's secret not forgotten");
    }
    let _ = remove(pool, token).await;
}

/// The tokens a background task is finishing in this process, so a second
/// [`resume`] never runs a second task for the same share.
static RUNNING: std::sync::LazyLock<Mutex<std::collections::HashSet<String>>> = std::sync::LazyLock::new(Default::default);

/// Holds `token` in [`RUNNING`] until dropped.
struct Running(String);

impl Running {
    fn claim(token: &str) -> Option<Self> {
        let mut running = RUNNING.lock().ok()?;
        running.insert(token.to_owned()).then(|| Self(token.to_owned()))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Ok(mut running) = RUNNING.lock() {
            running.remove(&self.0);
        }
    }
}

/// Finish the account's pending shares in the background, each in its own
/// task, starting when each is due. Called once a capture's link is made and
/// when the account is signed in and unlocked, so a share left by a quit or a
/// crash is finished on the next launch. Cheap when nothing is pending.
pub fn resume(app: &tauri::AppHandle, account_id: &str) {
    use tauri::Manager;
    let (app, account_id) = (app.clone(), account_id.to_owned());
    tauri::async_runtime::spawn(async move {
        let rows = {
            let state = app.state::<AppState>();
            let Ok(pool) = state.pool() else { return };
            match load(pool, &account_id).await {
                Ok(rows) => rows,
                Err(e) => {
                    warn!(error = %e, "pending shares not read");
                    return;
                }
            }
        };
        for row in rows {
            let Some(running) = Running::claim(&row.share_token) else {
                continue;
            };
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                finish_in_background(&app, row).await;
                drop(running);
            });
        }
    });
}

/// Try `row` whenever it is due until it ends. A missing session ends the
/// task with the row kept, for the next [`resume`].
async fn finish_in_background(app: &tauri::AppHandle, mut row: Pending) {
    use tauri::Manager;
    loop {
        let due_in = u64::try_from(row.next_at.saturating_sub(now_secs())).unwrap_or(0);
        if due_in > 0 {
            tokio::time::sleep(Duration::from_secs(due_in)).await;
        }
        let state = app.state::<AppState>();
        // Removed meanwhile (finished by another path, or given up): stop.
        let Ok(pool) = state.pool() else { return };
        if !matches!(get(pool, &row.share_token).await, Ok(Some(_))) {
            return;
        }
        let step = match try_once(&state, &mut row).await {
            Ok(step) => step,
            Err(e) => {
                warn!(error = %e, "pending share not tried; it is tried on the next launch");
                return;
            }
        };
        match step {
            Step::Later => {}
            Step::Completed | Step::Revoked => return,
            Step::Lost => {
                crate::capture::commands::link_lost(app, &row.share_token);
                crate::capture::commands::notify(app, LINK_LOST_TITLE.into(), link_lost_body(&row.file_name));
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_read_as_the_server_means_them() {
        assert_eq!(classify(200), Answer::Done);
        assert_eq!(classify(204), Answer::Done);
        assert_eq!(classify(404), Answer::Gone);
        assert_eq!(classify(400), Answer::Refused(400), "a chunk missing does not come back");
        assert_eq!(classify(402), Answer::Refused(402));
        for status in [500, 502, 503, 504, 429, 408, 401, 403] {
            assert!(matches!(classify(status), Answer::Retry(_)), "{status} is worth repeating");
        }
    }

    #[test]
    fn background_waits_grow_and_stop_growing() {
        assert_eq!(wait_after(1), Duration::from_secs(30));
        assert_eq!(wait_after(2), Duration::from_secs(60));
        assert_eq!(wait_after(3), Duration::from_secs(120));
        assert_eq!(wait_after(5), Duration::from_secs(480));
        assert_eq!(wait_after(6), MAX_WAIT);
        assert_eq!(wait_after(1_000), MAX_WAIT, "never past the cap, never overflows");
        assert_eq!(wait_after(0), FIRST_WAIT);
        assert_eq!(wait_after(-3), FIRST_WAIT);
    }

    #[test]
    fn a_share_is_tried_for_hours_not_minutes() {
        let row = Pending {
            share_token: "t".into(),
            account_id: "a".into(),
            file_name: "f.mp4".into(),
            started_at: 1_000,
            attempts: 0,
            next_at: 1_000,
        };
        assert!(!past_window(&row, 1_000 + 60 * 60), "still tried after an hour");
        assert!(!past_window(&row, 1_000 + 6 * 60 * 60));
        assert!(past_window(&row, 1_000 + 6 * 60 * 60 + 1));
    }

    #[test]
    fn the_notification_names_the_file_and_the_way_on() {
        let body = link_lost_body("Recording 1.mp4");
        assert!(body.contains("Recording 1.mp4"));
        assert!(body.contains("won't open"));
        assert!(body.contains("Share it again"));
    }

    /// A keystore that records what it was asked.
    #[derive(Default)]
    struct Recording {
        forgotten: Mutex<Vec<String>>,
    }

    impl ShareKeystore for Recording {
        fn put(&self, _: &str, _: &ShareSecret) -> std::result::Result<(), ShareError> {
            Ok(())
        }
        fn get(&self, _: &str) -> std::result::Result<Option<ShareSecret>, ShareError> {
            Ok(None)
        }
        fn forget(&self, token: &str) -> std::result::Result<(), ShareError> {
            self.forgotten.lock().unwrap().push(token.to_owned());
            Ok(())
        }
    }

    #[test]
    fn a_held_secret_survives_the_dropped_create() {
        let inner = Recording::default();
        let holding = HoldSecret::new(&inner);
        holding.forget("before").unwrap();
        holding.hold();
        holding.forget("after").unwrap();
        assert_eq!(*inner.forgotten.lock().unwrap(), vec!["before".to_string()]);
    }

    async fn pool() -> SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool");
        sqlx::query(crate::utils::schema::share_pending_complete_ddl())
            .execute(&pool)
            .await
            .expect("table");
        pool
    }

    #[tokio::test]
    async fn a_pending_share_is_kept_tried_and_removed() {
        let pool = pool().await;
        record(&pool, "acct", "tok", "Recording.mp4").await.unwrap();
        // A second record keeps the first, tries and all.
        let mut row = get(&pool, "tok").await.unwrap().expect("recorded");
        bump(&pool, &mut row).await.unwrap();
        record(&pool, "acct", "tok", "Other.mp4").await.unwrap();
        let kept = get(&pool, "tok").await.unwrap().expect("still there");
        assert_eq!(kept.attempts, 1);
        assert_eq!(kept.file_name, "Recording.mp4");
        assert!(kept.next_at >= kept.started_at + 30, "due again after the first wait");

        record(&pool, "other", "tok2", "x.mp4").await.unwrap();
        let mine = load(&pool, "acct").await.unwrap();
        assert_eq!(mine.len(), 1, "only the account's own");
        assert_eq!(mine[0].share_token, "tok");

        remove(&pool, "tok").await.unwrap();
        assert!(get(&pool, "tok").await.unwrap().is_none());
    }

    #[test]
    fn one_task_per_share() {
        let first = Running::claim("same").expect("free");
        assert!(Running::claim("same").is_none(), "a second task is refused");
        assert!(Running::claim("other").is_some());
        drop(first);
        assert!(Running::claim("same").is_some(), "free again once the first ends");
    }
}
