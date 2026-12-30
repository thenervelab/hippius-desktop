//! Regression tests for the "false Sync Complete on user cancel" bug.
//!
//! Two behaviours are guarded here:
//!
//! 1. **Cancel marker alignment** — `CANCELLED_MARKER` must stay equal to the
//!    current `hcfs_client::sync::SyncError::Cancelled.to_string()`. The desktop
//!    bridge silences every `hcfs_sync_error` whose message matches this
//!    constant; upstream rewording would silently break the filter and cancels
//!    would start producing "Sync Failed" rows again. Pinned here so bumping
//!    the `hcfs-client` git rev fails fast if the wording drifts.
//! 2. **Outcome-typed notification rows** — `create_sync_notification_inner`
//!    must write distinct titles and subtype prefixes for each
//!    `SyncNotificationOutcome`. The bell/page list renders `title_text`,
//!    not the description, so a success row names the file (or the file
//!    count) from `release_notes` JSON. Error rows stay "Sync Failed".
//!    The `FileSyncComplete-`/`FileSyncError-` prefix still filters the
//!    notifications page; any drift here is a user-visible bug.

use sqlx::sqlite::SqlitePool;
use tauri_project_lib::notifications::credits::{SyncFileSummary, SyncNotificationOutcome, create_sync_notification_inner};
use tauri_project_lib::sync::events::CANCELLED_MARKER;

/// The success path always knows the cycle's file count; the error and
/// folder-restored paths send neither list nor count.
fn summary(details_json: &str, file_count: Option<u32>) -> SyncFileSummary<'_> {
    SyncFileSummary {
        details_json,
        file_count,
        counts: None,
    }
}

/// Mirrors `utils::schema::ensure_table_schema` for the `notifications` table,
/// scoped to what `create_sync_notification_inner` touches. Reusing the real
/// schema helper would pull in Tauri setup this test doesn't need.
async fn setup_notifications_db() -> SqlitePool {
    let pool = SqlitePool::connect("sqlite::memory:").await.expect("in-memory sqlite");
    sqlx::query(
        "CREATE TABLE notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_address TEXT NOT NULL,
            notification_type TEXT,
            notification_subtype TEXT,
            title_text TEXT,
            description TEXT,
            link_text TEXT,
            link TEXT,
            is_unread INTEGER DEFAULT 1,
            creation_time INTEGER,
            is_deleted INTEGER DEFAULT 0,
            deleted_at INTEGER,
            release_notes TEXT
        )",
    )
    .execute(&pool)
    .await
    .expect("create notifications table");
    pool
}

#[tokio::test]
async fn cancelled_marker_matches_upstream_stringification() {
    // The bridge filter uses equality, not substring match — if upstream adds a
    // suffix like "Operation cancelled by user (stall watchdog)", silencing
    // breaks. Catch that at build time.
    assert_eq!(hcfs_client::sync::SyncError::Cancelled.to_string(), CANCELLED_MARKER);
}

#[tokio::test]
async fn success_notification_uses_sync_complete_title() {
    let pool = setup_notifications_db().await;

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        "1 file uploaded.",
        summary("", Some(1)),
        SyncNotificationOutcome::Success,
    )
    .await
    .expect("insert success notification");

    let (title, subtype): (String, String) = sqlx::query_as("SELECT title_text, notification_subtype FROM notifications WHERE id = ?")
        .bind(id)
        .fetch_one(&pool)
        .await
        .expect("fetch row");

    assert_eq!(title, "Sync Complete");
    assert!(subtype.starts_with("FileSyncComplete-"), "unexpected subtype: {subtype}");
}

#[tokio::test]
async fn error_notification_uses_sync_failed_title_and_distinct_subtype() {
    let pool = setup_notifications_db().await;

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        r#"Sync failed for folder "big folder copie 2": Rate limited, retry after 30s"#,
        summary("", None),
        SyncNotificationOutcome::Error,
    )
    .await
    .expect("insert error notification");

    let (title, subtype): (String, String) = sqlx::query_as("SELECT title_text, notification_subtype FROM notifications WHERE id = ?")
        .bind(id)
        .fetch_one(&pool)
        .await
        .expect("fetch row");

    assert_eq!(title, "Sync Failed");
    assert!(subtype.starts_with("FileSyncError-"), "unexpected subtype: {subtype}");
    // Subtype prefix must differ from success so the notifications page can
    // partition the list without parsing the description string.
    assert!(!subtype.starts_with("FileSyncComplete-"));
}

async fn fetch_title_description_subtype(pool: &SqlitePool, id: i64) -> (String, String, String) {
    sqlx::query_as("SELECT title_text, description, notification_subtype FROM notifications WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .expect("fetch row")
}

async fn fetch_release_notes(pool: &SqlitePool, id: i64) -> String {
    let (notes,): (String,) = sqlx::query_as("SELECT release_notes FROM notifications WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .expect("fetch row");
    notes
}

/// The bell/page list renders `title_text`, not the description. One named
/// file in `release_notes` must surface the basename in the title; the
/// count sentence stays on the description.
#[tokio::test]
async fn success_notification_names_single_file_in_title() {
    let pool = setup_notifications_db().await;
    let details = r#"[{"fileName":"Vacation/IMG_1234.HEIC","totalBytes":1024,"action":"upload"}]"#;
    const DESCRIPTION: &str = "1 file uploaded.";

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        DESCRIPTION,
        summary(details, Some(1)),
        SyncNotificationOutcome::Success,
    )
    .await
    .expect("insert success notification");

    let (title, description, subtype) = fetch_title_description_subtype(&pool, id).await;

    assert_eq!(title, "Synced IMG_1234.HEIC");
    assert_eq!(description, DESCRIPTION, "count sentence stays on the description");
    assert!(subtype.starts_with("FileSyncComplete-"), "unexpected subtype: {subtype}");
    // The detail pane renders the file list from `release_notes`; deriving the
    // title from it must not rewrite what is stored.
    assert_eq!(fetch_release_notes(&pool, id).await, details);
}

/// Several files cannot all fit in the title; pin the count copy so a
/// rewording is a deliberate test change, not a silent UI drift.
#[tokio::test]
async fn success_notification_counts_multiple_files_in_title() {
    let pool = setup_notifications_db().await;
    let details = r#"[
        {"fileName":"a.txt","totalBytes":1,"action":"upload"},
        {"fileName":"b.txt","totalBytes":1,"action":"upload"},
        {"fileName":"nested/c.txt","totalBytes":1,"action":"download"}
    ]"#;
    const DESCRIPTION: &str = "2 files uploaded, 1 file downloaded.";

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        DESCRIPTION,
        summary(details, Some(3)),
        SyncNotificationOutcome::Success,
    )
    .await
    .expect("insert success notification");

    let (title, description, subtype) = fetch_title_description_subtype(&pool, id).await;

    assert_eq!(title, "Synced 3 files");
    assert_eq!(description, DESCRIPTION, "count sentence stays on the description");
    assert!(subtype.starts_with("FileSyncComplete-"), "unexpected subtype: {subtype}");
}

/// End-to-end shape of the capped-list case: the row keeps the 200-entry list
/// the detail pane renders, while the title reports the cycle's real size. The
/// two numbers coming from the same place is what produced "Synced 200 files"
/// for a 5 000-file sync — a wrong number in the only line the list shows.
#[tokio::test]
async fn success_notification_title_counts_the_cycle_not_the_capped_list() {
    let pool = setup_notifications_db().await;
    let entries: Vec<String> = (0..200)
        .map(|i| format!(r#"{{"fileName":"f{i}.bin","totalBytes":1,"action":"upload"}}"#))
        .collect();
    let details = format!("[{}]", entries.join(","));

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        "5000 files uploaded.",
        summary(&details, Some(5_000)),
        SyncNotificationOutcome::Success,
    )
    .await
    .expect("insert success notification");

    let (title, _, _) = fetch_title_description_subtype(&pool, id).await;

    assert_eq!(title, "Synced 5000 files");
    assert_eq!(fetch_release_notes(&pool, id).await, details, "the stored list stays capped");
}

/// File details on an error row must not override the failure title — the
/// list would then look like a success.
#[tokio::test]
async fn error_notification_title_ignores_file_details() {
    let pool = setup_notifications_db().await;
    let details = r#"[{"fileName":"stuck.bin","totalBytes":8,"action":"upload"}]"#;

    let id = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        r#"Sync failed for folder "docs": Rate limited, retry after 30s"#,
        summary(details, Some(1)),
        SyncNotificationOutcome::Error,
    )
    .await
    .expect("insert error notification");

    let (title, _, subtype) = fetch_title_description_subtype(&pool, id).await;

    assert_eq!(title, "Sync Failed");
    assert!(subtype.starts_with("FileSyncError-"), "unexpected subtype: {subtype}");
}

async fn fetch_is_unread(pool: &SqlitePool, id: i64) -> i64 {
    let (unread,): (i64,) = sqlx::query_as("SELECT is_unread FROM notifications WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .expect("fetch row");
    unread
}

/// The bell counts unread rows. A finished sync is news, not something to
/// act on, so it is saved as read: otherwise every cycle bumped the count and
/// a failure sank among "Synced 3 files" rows. A failure stays unread.
#[tokio::test]
async fn a_finished_sync_is_saved_read_and_a_failure_unread() {
    let pool = setup_notifications_db().await;

    let success = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        "1 file uploaded.",
        summary("", Some(1)),
        SyncNotificationOutcome::Success,
    )
    .await
    .expect("insert success notification");
    let failure = create_sync_notification_inner(
        &pool,
        "5Ft4uvTEST",
        "Couldn't sync \"Photos\".",
        summary("", None),
        SyncNotificationOutcome::Error,
    )
    .await
    .expect("insert error notification");

    assert_eq!(
        fetch_is_unread(&pool, success).await,
        0,
        "a finished sync must not raise the bell's count"
    );
    assert_eq!(fetch_is_unread(&pool, failure).await, 1, "a failure must stay unread");
}
