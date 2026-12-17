//! Sync path CRUD — manages the `sync_paths` SQLite table.
//!
//! Maps local directories to labeled drive slots. Includes overlap validation
//! to prevent conflicting folder hierarchies.

use crate::auth::account_key::account_key;
use crate::error::Result;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use sqlx::sqlite::SqlitePool;
use std::path::Path;
use tracing::{info, warn};

/// Parameters for registering or updating a sync folder via IPC.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSyncPathParams {
    pub path: String,
    pub is_public: bool,
    pub account_id: String,
    pub label: Option<String>,
}

/// Parameters for querying sync paths via IPC.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GetSyncPathParams {
    pub is_public: bool,
    pub account_id: Option<String>,
}

/// A configured sync path with its label and pause state.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncPathResult {
    pub path: String,
    pub is_public: bool,
    pub label: String,
    pub is_paused: bool,
}

/// Reject a new sync path if it overlaps (is a parent or child of) any existing sync path.
///
/// Async because `canonicalize` is a blocking syscall (`realpath`) that can take
/// 10–100 ms on a slow/network filesystem; running it on the tokio worker thread
/// blocks every other IPC handler. Falls back to the raw `Path` if the file
/// doesn't exist (e.g. during validation of a path the user just typed),
/// preserving the prefix-matching semantics tested by the unit tests below.
async fn validate_no_path_overlap(canonical_new: &Path, new_label: &str, existing: &[(String, String)]) -> Result<()> {
    for (label, path_str) in existing {
        if label == new_label {
            continue;
        }
        let existing_path = Path::new(path_str);
        let canonical_existing = tokio::fs::canonicalize(existing_path)
            .await
            .unwrap_or_else(|_| existing_path.to_path_buf());

        if canonical_new.starts_with(&canonical_existing) {
            return Err(crate::error::AppError::Validation(format!(
                "This folder is already being synced as part of '{label}'"
            )));
        }
        if canonical_existing.starts_with(canonical_new) {
            return Err(crate::error::AppError::Validation(format!(
                "This folder contains '{label}' which is already being synced separately. \
                 Remove it first if you want to sync the parent folder instead."
            )));
        }
    }
    Ok(())
}

/// How [`set_sync_path_internal`] resolves the drive label while it holds the
/// `BEGIN IMMEDIATE` write lock.
///
/// Modeling this as an enum — instead of the old implicit "the caller already
/// suffixed a unique label and passes it in" convention — is the F-1 fix.
/// `add_local_sync_folder` used to read existing labels, pick a unique one,
/// then call this function; but that read ran OUTSIDE this transaction, so two
/// concurrent adds both computed the same label and the second's
/// `ON CONFLICT DO UPDATE` silently rewrote the first drive's path (data loss).
/// `Allocate` moves the suffixing inside the lock; `Exact` keeps the upsert the
/// set/update callers depend on.
#[derive(Clone, Copy, Debug)]
pub(crate) enum LabelMode<'a> {
    /// Use this exact label, upserting the path if an `(owner, label)` row
    /// already exists — the set/update path (default drive,
    /// explicit folder re-point).
    ///
    /// `Exact` deliberately carries NO member identity: it is an UPSERT, so
    /// threading the member columns through it could silently flip an existing
    /// own drive into a member drive (or rewrite a member drive's wire
    /// identity) on a label collision. Member drives are created exactly once,
    /// via `Allocate` (the shared-drives `add_shared_drive` path); `Exact`
    /// leaves `owner_ss58`/`wire_folder_hash` untouched — NULL on fresh rows,
    /// preserved as-is when re-pointing an existing row's path.
    Exact(&'a str),
    /// Allocate a fresh, collision-free label by suffixing `base` against the
    /// labels read in THIS transaction, then plain-`INSERT`. The
    /// add-a-new-drive path — it never rewrites an existing drive's path.
    /// `member` is `Some` only when the new drive is a shared-drive MEMBER
    /// slot, persisting the owner's wire identity onto the row (validated
    /// before the INSERT — see `MemberDriveIdentity::validate`).
    Allocate {
        base: &'a str,
        member: Option<&'a crate::sync::identity::MemberDriveIdentity>,
    },
}

/// Core DB upsert + macOS bookmark logic. Returns the label actually written
/// (for `Allocate`, the suffixed label such as `tags-2`).
pub(crate) async fn set_sync_path_internal(pool: &SqlitePool, account_id: &str, path: &str, is_public: bool, mode: LabelMode<'_>) -> Result<String> {
    let path_type = if is_public { "public" } else { "private" };
    let timestamp = Utc::now().timestamp();
    let owner = account_key(account_id);

    // Canonicalize the *new* path before taking the write lock. `realpath`
    // can take 10–100 ms on a slow volume; holding BEGIN IMMEDIATE across
    // that stalls every other SQLite writer. Existing-drive canonicalizes
    // stay inside the lock (there are a handful of them).
    let new_fs_path = Path::new(path);
    let canonical_new = tokio::fs::canonicalize(new_fs_path).await.unwrap_or_else(|_| new_fs_path.to_path_buf());

    // Run the overlap check, label allocation, and the writes inside ONE
    // `BEGIN IMMEDIATE` transaction so the read-then-act is serialized against
    // concurrent writers. A default `pool.begin()` is DEFERRED — it takes the
    // write lock only on the first write, leaving the SELECT-then-INSERT window
    // open — so we issue `BEGIN IMMEDIATE` to acquire the write lock up front.
    // All errors are routed through the inner block so the connection is never
    // returned to the pool with an open transaction (every path COMMITs or
    // ROLLBACKs).
    let mut conn = pool.acquire().await.map_err(crate::error::AppError::Db)?;
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *conn)
        .await
        .map_err(crate::error::AppError::Db)?;

    let res: Result<String> = async {
        let rows = sqlx::query("SELECT label, path FROM sync_paths WHERE owner = ?")
            .bind(&owner)
            .fetch_all(&mut *conn)
            .await
            .map_err(crate::error::AppError::Db)?;

        let existing: Vec<(String, String)> = rows.iter().map(|r| (r.get("label"), r.get("path"))).collect();

        // Resolve the label UNDER the write lock. For `Allocate`, suffixing here
        // against this transaction's own read (not in the caller) is what closes
        // the F-1 TOCTOU: a concurrent add is serialized by `BEGIN IMMEDIATE`,
        // so it observes this row and picks the next suffix instead of colliding.
        let label: String = match mode {
            LabelMode::Exact(l) => l.to_string(),
            LabelMode::Allocate { base, .. } => {
                let taken: std::collections::HashSet<String> = existing.iter().map(|(l, _)| l.clone()).collect();
                generate_unique_label_internal(&taken, base)
            }
        };

        validate_no_path_overlap(&canonical_new, &label, &existing).await?;

        let row = DriveRow {
            owner: &owner,
            path,
            path_type,
            label: &label,
            timestamp,
        };
        match mode {
            LabelMode::Exact(_) => upsert_exact_row(&mut conn, &row).await?,
            LabelMode::Allocate { member, .. } => insert_allocated_row(&mut conn, &row, member).await?,
        }
        Ok(label)
    }
    .await;

    // Commit or roll back, carrying the resolved label out on success.
    let committed: Result<String> = match res {
        Ok(label) => match sqlx::query("COMMIT").execute(&mut *conn).await {
            Ok(_) => Ok(label),
            Err(e) => {
                let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
                warn!("DB commit failed for owner {owner} type {path_type}: {e}");
                Err(crate::error::AppError::Db(e))
            }
        },
        Err(e) => {
            // Best-effort rollback; surface the original error regardless.
            let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
            Err(e)
        }
    };

    // Release the transaction's connection before store_bookmark acquires its
    // own from the pool (avoids contention on a small pool).
    drop(conn);

    let label = committed?;
    info!("Sync path for '{path_type}' set successfully in DB (label '{label}')");

    #[cfg(target_os = "macos")]
    {
        use crate::utils::bookmarks::store_bookmark;
        if let Err(e) = store_bookmark(pool, path, path_type).await {
            warn!("Failed to create security-scoped bookmark: {e}");
        }
    }

    Ok(label)
}

/// The column values one `sync_paths` write shares between the `Exact` and
/// `Allocate` arms of [`set_sync_path_internal`]. Groups them so the write
/// helpers stay within the positional-parameter budget.
struct DriveRow<'a> {
    owner: &'a str,
    path: &'a str,
    path_type: &'a str,
    label: &'a str,
    timestamp: i64,
}

/// The `LabelMode::Exact` write: adopt a pre-multi-drive legacy row, then
/// upsert. The `DO UPDATE` list deliberately touches only path/type/timestamp
/// — never the member-identity columns — so re-pointing a member drive's path
/// preserves its wire identity (see the `LabelMode::Exact` docs).
async fn upsert_exact_row(conn: &mut sqlx::sqlite::SqliteConnection, row: &DriveRow<'_>) -> Result<()> {
    // Adopt a pre-multi-drive ownerless row of this type so the
    // legacy default drive keeps its id across the migration.
    if let Ok(Some(legacy_id)) = sqlx::query_scalar::<_, i64>("SELECT id FROM sync_paths WHERE owner = '' AND type = ? LIMIT 1")
        .bind(row.path_type)
        .fetch_optional(&mut *conn)
        .await
        && let Err(e) = sqlx::query("REPLACE INTO sync_paths (id, owner, path, type, label, timestamp) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(legacy_id)
            .bind(row.owner)
            .bind(row.path)
            .bind(row.path_type)
            .bind(row.label)
            .bind(row.timestamp)
            .execute(&mut *conn)
            .await
    {
        warn!("Failed to replace legacy sync_paths row: {e}");
    }

    sqlx::query(
        "INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(owner, label) DO UPDATE SET path=excluded.path, type=excluded.type, timestamp=excluded.timestamp",
    )
    .bind(row.owner)
    .bind(row.path)
    .bind(row.path_type)
    .bind(row.label)
    .bind(row.timestamp)
    .execute(&mut *conn)
    .await
    .map_err(crate::error::AppError::Db)?;
    Ok(())
}

/// The `LabelMode::Allocate` write: validate any member identity, then
/// plain-`INSERT` the fresh drive row.
async fn insert_allocated_row(
    conn: &mut sqlx::sqlite::SqliteConnection,
    row: &DriveRow<'_>,
    member: Option<&crate::sync::identity::MemberDriveIdentity>,
) -> Result<()> {
    // Reject an invalid member identity BEFORE the row exists — persisting it
    // would brick the slot at resolve time (the resolver fails closed on
    // corrupt identity columns).
    if let Some(m) = member {
        m.validate()?;
    }

    // Fresh drive: a plain INSERT. The label was just suffixed unique against
    // this transaction's own read, so it cannot conflict; the
    // UNIQUE(owner, label) constraint is the backstop that turns any future
    // regression into a hard error rather than a silent path overwrite.
    // `owner_ss58`/`wire_folder_hash` bind NULL for own drives
    // (`member: None`), keeping today's row shape exactly.
    sqlx::query(
        "INSERT INTO sync_paths (owner, path, type, label, timestamp, owner_ss58, wire_folder_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(row.owner)
    .bind(row.path)
    .bind(row.path_type)
    .bind(row.label)
    .bind(row.timestamp)
    .bind(member.map(|m| m.owner_ss58.as_str()))
    .bind(member.map(|m| m.wire_folder_hash.as_str()))
    .execute(&mut *conn)
    .await
    .map_err(crate::error::AppError::Db)?;
    Ok(())
}

/// Set or update a sync path for an account, expanding the asset protocol scope.
#[tauri::command]
pub async fn set_sync_path(
    state: tauri::State<'_, crate::app_state::AppState>,
    app_handle: tauri::AppHandle,
    params: SetSyncPathParams,
) -> Result<String> {
    info!(
        "Setting sync path for label '{}': path='{}', is_public={}",
        params.label.as_deref().unwrap_or("default"),
        params.path,
        params.is_public
    );
    // The row is written under the SESSION account, never the one the webview
    // names: a write for another account on this device would plant a drive
    // root (and an asset-protocol scope) in a profile it does not own.
    let account_id = state.require_session_account(&params.account_id)?;
    let pool = state.pool()?;
    let path_type = if params.is_public { "public" } else { "private" };
    // The command always targets an explicit label (or the default drive), so
    // it upserts via `Exact`; only the multi-drive add path needs `Allocate`.
    set_sync_path_internal(
        pool,
        &account_id,
        &params.path,
        params.is_public,
        LabelMode::Exact(params.label.as_deref().unwrap_or("default")),
    )
    .await?;

    crate::sync::files::allow_asset_directory(&app_handle, &params.path);

    info!("Sync path set successfully for label '{}'", params.label.as_deref().unwrap_or("default"));
    Ok(format!("Sync path for '{path_type}' set successfully."))
}

/// Fetch a single sync path by type for the given account.
///
/// A pure read. Ownerless rows from before multi-account are adopted by
/// [`adopt_legacy_sync_paths`] when the account signs in, never here: a read
/// that writes lets any caller of it re-own rows.
pub async fn get_sync_path_internal(pool: &SqlitePool, is_public: bool, owner: &str) -> Result<SyncPathResult> {
    let path_type = if is_public { "public" } else { "private" };
    let row = sqlx::query("SELECT path, label, is_paused FROM sync_paths WHERE owner = ? AND type = ? LIMIT 1")
        .bind(owner)
        .bind(path_type)
        .fetch_optional(pool)
        .await
        .map_err(crate::error::AppError::Db)?;

    if let Some(row) = row {
        let paused_int: i32 = row.try_get("is_paused").unwrap_or(0);
        return Ok(SyncPathResult {
            path: row.get("path"),
            is_public,
            label: row.try_get("label").unwrap_or_else(|_| "default".to_string()),
            is_paused: paused_int != 0,
        });
    }

    // "Not configured yet" is a NotFound (the requested sync path doesn't
    // exist), NOT a NotReady: NotReady is silenced by the FE's
    // `isExpectedNoSessionError`, and this error must stay surfaced. NotFound
    // keeps the message verbatim while giving the FE a stable `kind`.
    Err(crate::error::AppError::NotFound(format!("{path_type} sync path not set yet")))
}

/// Give `owner` the ownerless sync-path rows left from before sync paths were
/// per account, one per type, but only when `owner` has no rows of its own
/// yet (a device's first account after the upgrade). Called once per sign-in
/// from `auto_init_sync`, after its session check. Idempotent: the update
/// only takes a row that is still ownerless.
pub(crate) async fn adopt_legacy_sync_paths(pool: &SqlitePool, owner: &str) -> Result<()> {
    if owner.is_empty() {
        return Ok(());
    }
    let has_own: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sync_paths WHERE owner = ?")
        .bind(owner)
        .fetch_one(pool)
        .await
        .map_err(crate::error::AppError::Db)?;
    if has_own > 0 {
        return Ok(());
    }
    for path_type in ["private", "public"] {
        let legacy_id: Option<i64> = sqlx::query_scalar("SELECT id FROM sync_paths WHERE owner = '' AND type = ? LIMIT 1")
            .bind(path_type)
            .fetch_optional(pool)
            .await
            .map_err(crate::error::AppError::Db)?;
        let Some(legacy_id) = legacy_id else { continue };
        sqlx::query("UPDATE sync_paths SET owner = ?, timestamp = ? WHERE id = ? AND owner = ''")
            .bind(owner)
            .bind(Utc::now().timestamp())
            .bind(legacy_id)
            .execute(pool)
            .await
            .map_err(crate::error::AppError::Db)?;
        info!("Adopted legacy {path_type} sync path for owner {owner}");
    }
    Ok(())
}

/// Fetch a single sync path via IPC, for the session account only.
///
/// No `account_id` (or an empty one, which some callers send before the
/// address loads) means the session account; any other account is refused,
/// so no window can read another account's drive roots.
#[tauri::command]
pub async fn get_sync_path(state: tauri::State<'_, crate::app_state::AppState>, params: GetSyncPathParams) -> Result<SyncPathResult> {
    let Ok(current) = state.current_account_id() else {
        return Ok(SyncPathResult {
            path: String::new(),
            is_public: params.is_public,
            label: "default".to_string(),
            is_paused: false,
        });
    };
    if let Some(requested) = params.account_id.as_deref().filter(|a| !a.is_empty()) {
        state.require_session_account(requested)?;
    }
    get_sync_path_internal(state.pool()?, params.is_public, &account_key(&current)).await
}

/// Pure helper: pick the first non-conflicting label by appending a numeric
/// suffix when `base` already exists in `existing`.
///
/// Called by `set_sync_path_internal` under the write lock (`Allocate` mode) so
/// the folder-uniqueness loop has exactly one source of truth and runs inside
/// the same transaction as the insert — closing the F-1 TOCTOU.
pub(crate) fn generate_unique_label_internal(existing: &std::collections::HashSet<String>, base: &str) -> String {
    let mut label = base.to_string();
    let mut suffix = 2u32;
    while existing.contains(&label) {
        label = format!("{base}-{suffix}");
        suffix += 1;
    }
    label
}

#[cfg(test)]
mod label_tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn returns_base_when_no_conflict() {
        let existing = HashSet::new();
        assert_eq!(generate_unique_label_internal(&existing, "Photos"), "Photos");
    }

    #[test]
    fn appends_numeric_suffix_on_conflict() {
        let mut existing = HashSet::new();
        existing.insert("Photos".to_string());
        assert_eq!(generate_unique_label_internal(&existing, "Photos"), "Photos-2");
    }

    #[test]
    fn keeps_incrementing_until_free() {
        let mut existing = HashSet::new();
        existing.insert("Photos".to_string());
        existing.insert("Photos-2".to_string());
        existing.insert("Photos-3".to_string());
        assert_eq!(generate_unique_label_internal(&existing, "Photos"), "Photos-4");
    }
}

/// All configured drive roots for an account as `(label, on-disk path)`.
/// Used by the file-manager
/// bridge to register monitored roots and to resolve a clicked path to its
/// drive — `unix`-gated because that bridge (macOS + Linux) is its only caller
/// (un-gated it would be dead code on the Windows build).
#[cfg(any(unix, windows))]
pub(crate) async fn list_drive_roots(pool: &SqlitePool, account_id: &str) -> Result<Vec<(String, std::path::PathBuf)>> {
    let owner = account_key(account_id);
    let rows = sqlx::query("SELECT label, path FROM sync_paths WHERE owner = ? ORDER BY label")
        .bind(&owner)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .iter()
        .map(|row| (row.get::<String, _>("label"), std::path::PathBuf::from(row.get::<String, _>("path"))))
        .collect())
}

/// `roots` plus, for each root whose canonical spelling differs from the
/// stored one, that canonical spelling under the same label. Finder hands
/// over canonical paths, while a stored root keeps the spelling it was added
/// with (a symlinked parent, `/tmp` for `/private/tmp`), so a containment
/// test against the stored spelling alone would miss. A root that cannot be
/// resolved (an unplugged disk) keeps its stored spelling only.
#[cfg(any(unix, windows))]
pub(crate) async fn with_canonical_roots(roots: Vec<(String, std::path::PathBuf)>) -> Vec<(String, std::path::PathBuf)> {
    let mut all = Vec::with_capacity(roots.len() * 2);
    for (label, root) in roots {
        if let Ok(canonical) = tokio::fs::canonicalize(&root).await
            && canonical != root
        {
            all.push((label.clone(), canonical));
        }
        all.push((label, root));
    }
    all
}

/// F-1 regression tests: a same-basename second drive must never overwrite the
/// first drive's path (the silent-merge data-loss bug). These drive the real
/// `set_sync_path_internal` against a file-backed SQLite pool configured exactly
/// like production (`main.rs::build_pool`: WAL + `busy_timeout=5s`), so the
/// concurrency test exercises the same `BEGIN IMMEDIATE` serialization the app
/// relies on rather than a `:memory:` pool whose connections would each open a
/// private database.
#[cfg(test)]
mod set_path_tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
    use std::str::FromStr;

    async fn make_file_pool(dir: &std::path::Path) -> SqlitePool {
        let db = dir.join("hippius-test.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db.display()))
            .expect("connect opts")
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(std::time::Duration::from_secs(5));
        let pool = SqlitePoolOptions::new().max_connections(8).connect_with(opts).await.expect("pool");
        // Mirror the production `sync_paths` DDL (utils/schema.rs) incl. the
        // UNIQUE(owner, label) constraint the fix relies on as its backstop.
        sqlx::query(
            "CREATE TABLE sync_paths (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL DEFAULT '',
                path TEXT NOT NULL,
                type TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'default',
                timestamp INTEGER NOT NULL,
                is_paused INTEGER NOT NULL DEFAULT 0,
                owner_ss58 TEXT,
                wire_folder_hash TEXT,
                UNIQUE(owner, label)
            )",
        )
        .execute(&pool)
        .await
        .expect("schema");
        pool
    }

    /// `(label, path)` rows for an account, label-sorted for deterministic asserts.
    async fn rows_for(pool: &SqlitePool, account_id: &str) -> Vec<(String, String)> {
        let owner = account_key(account_id);
        let rows = sqlx::query("SELECT label, path FROM sync_paths WHERE owner = ? ORDER BY label")
            .bind(&owner)
            .fetch_all(pool)
            .await
            .expect("rows");
        rows.iter().map(|r| (r.get("label"), r.get("path"))).collect()
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_root_stored_through_a_symlink_also_resolves_canonically() {
        let dir = tempfile::tempdir().expect("tempdir");
        let real = dir.path().join("real");
        std::fs::create_dir_all(real.join("Hippius")).expect("real root");
        let linked = dir.path().join("linked");
        std::os::unix::fs::symlink(&real, &linked).expect("symlink");
        let stored = linked.join("Hippius");
        let gone = dir.path().join("unplugged");

        let roots = with_canonical_roots(vec![("docs".into(), stored.clone()), ("usb".into(), gone.clone())]).await;

        let canonical = std::fs::canonicalize(real.join("Hippius")).expect("canonical");
        assert!(roots.contains(&("docs".into(), stored)), "the stored spelling stays");
        assert!(roots.contains(&("docs".into(), canonical)), "the canonical spelling is added");
        assert!(roots.contains(&("usb".into(), gone)), "an unresolvable root keeps its spelling");
        assert_eq!(roots.len(), 3);
    }

    // `unix`-gated to match `list_drive_roots` itself (its callers are the
    // macOS + Linux file-manager bridge); on Windows the fn does not exist.
    #[cfg(any(unix, windows))]
    #[tokio::test]
    async fn list_drive_roots_returns_every_label_and_path() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5roots";
        set_sync_path_internal(&pool, acct, "/a/docs", false, LabelMode::Exact("docs"))
            .await
            .expect("docs");
        set_sync_path_internal(&pool, acct, "/a/pics", false, LabelMode::Exact("pics"))
            .await
            .expect("pics");
        // A drive named "migration" was hidden while the S3 migration
        // existed (#976); it is an ordinary drive now.
        set_sync_path_internal(&pool, acct, "/a/mig", false, LabelMode::Exact("migration"))
            .await
            .expect("migration");

        let roots = list_drive_roots(&pool, acct).await.expect("roots");
        assert_eq!(
            roots,
            vec![
                ("docs".to_string(), std::path::PathBuf::from("/a/docs")),
                ("migration".to_string(), std::path::PathBuf::from("/a/mig")),
                ("pics".to_string(), std::path::PathBuf::from("/a/pics")),
            ],
            "every drive is a root, a drive named migration too; rows are (label, path), label-sorted"
        );
    }

    // The core fix: an `Allocate` add whose basename already exists must suffix
    // a fresh label AND leave the existing drive's path untouched. Pre-fix the
    // label was allocated in the caller and the write upserted, so the second
    // drive's path overwrote the first's, leaving one row.
    #[tokio::test]
    async fn allocate_suffixes_and_preserves_existing_drive() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5acct";

        let l1 = set_sync_path_internal(&pool, acct, "/a/tags", false, LabelMode::Exact("tags"))
            .await
            .expect("first add");
        assert_eq!(l1, "tags");

        let l2 = set_sync_path_internal(&pool, acct, "/b/tags", false, LabelMode::Allocate { base: "tags", member: None })
            .await
            .expect("second add");
        assert_eq!(l2, "tags-2", "a basename clash suffixes instead of overwriting");

        assert_eq!(
            rows_for(&pool, acct).await,
            vec![("tags".to_string(), "/a/tags".to_string()), ("tags-2".to_string(), "/b/tags".to_string())],
            "both drives survive with distinct labels and paths"
        );
    }

    // The TOCTOU: two concurrent same-basename adds must serialize under
    // BEGIN IMMEDIATE and produce two distinct drives, never one overwriting the
    // other. Pre-fix both reads observed an empty/identical label set outside
    // the write lock, both wrote the same label, and one row survived.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn concurrent_allocate_yields_two_distinct_drives() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;

        let (p1, p2) = (pool.clone(), pool.clone());
        let t1 =
            tokio::spawn(
                async move { set_sync_path_internal(&p1, "5acct", "/a/tags", false, LabelMode::Allocate { base: "tags", member: None }).await },
            );
        let t2 =
            tokio::spawn(
                async move { set_sync_path_internal(&p2, "5acct", "/b/tags", false, LabelMode::Allocate { base: "tags", member: None }).await },
            );
        let l1 = t1.await.expect("join 1").expect("add 1");
        let l2 = t2.await.expect("join 2").expect("add 2");

        assert_ne!(l1, l2, "concurrent adds must not resolve the same label");
        let mut labels = [l1, l2];
        labels.sort_unstable();
        assert_eq!(labels, ["tags".to_string(), "tags-2".to_string()]);

        let rows = rows_for(&pool, "5acct").await;
        assert_eq!(rows.len(), 2, "exactly two drives survive the race");
        let paths: std::collections::HashSet<&str> = rows.iter().map(|(_, p)| p.as_str()).collect();
        assert_eq!(paths.len(), 2, "two distinct paths survive — neither overwrote the other");
    }

    /// `(owner_ss58, wire_folder_hash)` for one `(account, label)` row.
    async fn wire_columns_for(pool: &SqlitePool, account_id: &str, label: &str) -> (Option<String>, Option<String>) {
        sqlx::query_as("SELECT owner_ss58, wire_folder_hash FROM sync_paths WHERE owner = ? AND label = ?")
            .bind(account_key(account_id))
            .bind(label)
            .fetch_one(pool)
            .await
            .expect("row present")
    }

    // A member allocate persists the owner's wire identity, and the resolver
    // reads the SAME row back as a member drive — pinning the write and read
    // halves of the decoupling point against each other.
    #[tokio::test]
    async fn allocate_with_member_identity_persists_wire_columns() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5member";
        let member = crate::sync::identity::MemberDriveIdentity {
            owner_ss58: "5DriveOwner".to_string(),
            wire_folder_hash: "0123456789abcdef".to_string(),
        };

        let label = set_sync_path_internal(
            &pool,
            acct,
            "/m/shared",
            false,
            LabelMode::Allocate {
                base: "shared",
                member: Some(&member),
            },
        )
        .await
        .expect("member add");

        assert_eq!(
            wire_columns_for(&pool, acct, &label).await,
            (Some("5DriveOwner".to_string()), Some("0123456789abcdef".to_string())),
        );
        let id = crate::sync::identity::resolve_drive_identity(&pool, acct, &label)
            .await
            .expect("resolve member drive");
        assert_eq!(
            id,
            crate::sync::identity::DriveIdentity {
                wire_ss58: "5DriveOwner".to_string(),
                wire_folder_hash: "0123456789abcdef".to_string(),
                is_member: true,
            }
        );
    }

    // Own-drive allocates and Exact writes both leave the member columns NULL
    // — zero behavior change for every existing caller.
    #[tokio::test]
    async fn own_drive_writes_leave_wire_columns_null() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5own";

        set_sync_path_internal(&pool, acct, "/a/docs", false, LabelMode::Exact("docs"))
            .await
            .expect("exact add");
        set_sync_path_internal(&pool, acct, "/a/pics", false, LabelMode::Allocate { base: "pics", member: None })
            .await
            .expect("allocate add");

        assert_eq!(wire_columns_for(&pool, acct, "docs").await, (None, None));
        assert_eq!(wire_columns_for(&pool, acct, "pics").await, (None, None));
    }

    // An invalid member identity is refused BEFORE the row exists: persisting
    // it would brick the slot at resolve time. Nothing is inserted.
    #[tokio::test]
    async fn allocate_with_invalid_member_identity_writes_nothing() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5bad";
        let member = crate::sync::identity::MemberDriveIdentity {
            owner_ss58: "5DriveOwner".to_string(),
            wire_folder_hash: "NOT-A-HEX-HASH".to_string(),
        };

        let err = set_sync_path_internal(
            &pool,
            acct,
            "/m/shared",
            false,
            LabelMode::Allocate {
                base: "shared",
                member: Some(&member),
            },
        )
        .await
        .expect_err("invalid member identity must be refused");
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got {err:?}");
        assert!(rows_for(&pool, acct).await.is_empty(), "no row may survive a refused member add");
    }

    // The other half of `MemberDriveIdentity::validate` at the write path: an
    // empty owner_ss58 is refused just like a malformed hash, and no row lands.
    #[tokio::test]
    async fn allocate_with_empty_owner_ss58_writes_nothing() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5bad";
        let member = crate::sync::identity::MemberDriveIdentity {
            owner_ss58: String::new(),
            wire_folder_hash: "0123456789abcdef".to_string(),
        };

        let err = set_sync_path_internal(
            &pool,
            acct,
            "/m/shared",
            false,
            LabelMode::Allocate {
                base: "shared",
                member: Some(&member),
            },
        )
        .await
        .expect_err("empty owner_ss58 must be refused");
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got {err:?}");
        assert!(rows_for(&pool, acct).await.is_empty(), "no row may survive a refused member add");
    }

    // An Exact re-point of a member drive's path must PRESERVE its wire
    // identity: the upsert's DO UPDATE list touches path/type/timestamp only.
    #[tokio::test]
    async fn exact_repoint_preserves_member_identity() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5repoint";
        let member = crate::sync::identity::MemberDriveIdentity {
            owner_ss58: "5DriveOwner".to_string(),
            wire_folder_hash: "0123456789abcdef".to_string(),
        };
        let label = set_sync_path_internal(
            &pool,
            acct,
            "/m/shared",
            false,
            LabelMode::Allocate {
                base: "shared",
                member: Some(&member),
            },
        )
        .await
        .expect("member add");

        set_sync_path_internal(&pool, acct, "/m/shared-moved", false, LabelMode::Exact(&label))
            .await
            .expect("re-point");

        assert_eq!(
            rows_for(&pool, acct).await,
            vec![(label.clone(), "/m/shared-moved".to_string())],
            "re-point updates the path in place"
        );
        assert_eq!(
            wire_columns_for(&pool, acct, &label).await,
            (Some("5DriveOwner".to_string()), Some("0123456789abcdef".to_string())),
            "the wire identity survives an Exact re-point"
        );
    }

    // `Exact` must keep its upsert: re-pointing an existing label updates that
    // row's path (the legitimate change-folder / migration path), not a new row.
    #[tokio::test]
    async fn exact_mode_repoints_existing_label_in_place() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5acct";

        set_sync_path_internal(&pool, acct, "/a/docs", false, LabelMode::Exact("docs"))
            .await
            .expect("set");
        set_sync_path_internal(&pool, acct, "/b/docs", false, LabelMode::Exact("docs"))
            .await
            .expect("re-point");

        assert_eq!(
            rows_for(&pool, acct).await,
            vec![("docs".to_string(), "/b/docs".to_string())],
            "same label re-points to the new path in one row"
        );
    }

    // ── sync_path_exists ────────────────────────────────────────────
    //
    // The regression this pins: `delete_remote_folder` used to ask the
    // in-memory `sync.drives` map whether local teardown was owed. A PAUSED
    // drive is absent from that map, so deleting its server copy skipped the
    // teardown entirely — the row survived and the folder kept rendering in
    // "Local Sync Folders" with blank stats. Pausing must not change this
    // answer, so the test drives the REAL pause writer rather than asserting
    // over a freshly-added row only.
    #[tokio::test]
    async fn sync_path_exists_stays_true_for_a_paused_drive() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5paused";

        set_sync_path_internal(&pool, acct, "/u/Pictures/Camera Uploads", false, LabelMode::Exact("Camera Uploads"))
            .await
            .expect("add drive");
        assert!(
            sync_path_exists(&pool, acct, "Camera Uploads").await.expect("query"),
            "an added drive is configured locally"
        );

        set_sync_path_paused(&pool, acct, "Camera Uploads", true).await.expect("pause");
        assert!(
            sync_path_exists(&pool, acct, "Camera Uploads").await.expect("query"),
            "pausing a drive must NOT make it read as unconfigured — it is the user's standing sync intent, and the local teardown on a server delete is still owed"
        );
    }

    #[tokio::test]
    async fn sync_path_exists_is_false_after_removal_and_for_unknown_labels() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;
        let acct = "5gone";

        set_sync_path_internal(&pool, acct, "/u/Documents/docs", false, LabelMode::Exact("docs"))
            .await
            .expect("add drive");
        remove_sync_path_internal(&pool, acct, "docs").await.expect("remove");

        assert!(
            !sync_path_exists(&pool, acct, "docs").await.expect("query"),
            "a removed drive is no longer configured locally"
        );
        assert!(
            !sync_path_exists(&pool, acct, "never-added").await.expect("query"),
            "a label with no row reads false, not an error"
        );
    }

    // Scoping guard: the lookup is per-account, so one account's drive must
    // never make another account's identically-labelled delete tear down a
    // drive it does not own.
    #[tokio::test]
    async fn sync_path_exists_is_scoped_to_the_owning_account() {
        let dir = tempfile::tempdir().expect("tempdir");
        let pool = make_file_pool(dir.path()).await;

        set_sync_path_internal(&pool, "5owner", "/u/Pictures/shared-name", false, LabelMode::Exact("shared-name"))
            .await
            .expect("add drive");

        assert!(sync_path_exists(&pool, "5owner", "shared-name").await.expect("query"));
        assert!(
            !sync_path_exists(&pool, "5other", "shared-name").await.expect("query"),
            "another account's row must not answer for this one"
        );
    }
}

/// Look up the drive label for a given local sync-root `path`.
///
/// Used by IPC commands in `files.rs` (`add_file`, `add_folder`,
/// `add_files`) to resolve the FE-supplied `sync_path` into the
/// per-label key used by `UploadProcessingState` (and any other
/// per-drive state going forward).
///
/// Returns `Ok(Some(label))` when a row exists, `Ok(None)` when no
/// row matches — callers gracefully degrade to a no-op rather than
/// surfacing a hard error (the FE may have invoked this IPC during
/// a brief teardown window after the drive's row was removed).
///
/// # Errors
///
/// Returns `Err` only when the SQL query itself fails (DB locked,
/// connection lost). Missing rows are an `Ok(None)` outcome.
pub(crate) async fn label_for_sync_path(pool: &SqlitePool, account_id: &str, sync_path: &str) -> Result<Option<String>> {
    let owner = account_key(account_id);
    let label: Option<String> = sqlx::query_scalar("SELECT label FROM sync_paths WHERE owner = ? AND path = ? LIMIT 1")
        .bind(&owner)
        .bind(sync_path)
        .fetch_optional(pool)
        .await?;
    Ok(label)
}

/// Whether `label` names a sync path configured for `account_id` on this device.
///
/// This is the DB-backed answer to "is this drive set up locally", and it is
/// deliberately NOT the same question as `state.sync.drive_manager(label).is_some()`.
/// That map holds only drives whose sync loop is currently registered: a paused
/// drive is absent from it (`pause_drive` drops the slot, and `auto_init_sync`
/// filters paused rows out of the init loop entirely), and so is one whose init
/// has not finished yet on a slow login. A `sync_paths` row, by contrast, is the
/// user's standing intent to sync the folder and survives both.
///
/// Callers deciding whether local teardown is owed MUST use this — see
/// [`crate::sync::folders::delete_remote_folder`], where reading the map instead
/// left paused drives with a live `sync_paths` row after their server side was
/// wiped.
///
/// # Errors
///
/// Returns `Err` only when the SQL query itself fails (DB locked, connection
/// lost). A missing row is an `Ok(false)` outcome, not an error.
pub(crate) async fn sync_path_exists(pool: &SqlitePool, account_id: &str, label: &str) -> Result<bool> {
    let owner = account_key(account_id);
    let found: Option<i64> = sqlx::query_scalar("SELECT 1 FROM sync_paths WHERE owner = ? AND label = ? LIMIT 1")
        .bind(&owner)
        .bind(label)
        .fetch_optional(pool)
        .await?;
    Ok(found.is_some())
}

/// Set the `is_paused` flag for a sync path in the DB.
///
/// `pub` (not `pub(crate)`) so the `drive_lifecycle_race` integration suite can
/// drive the REAL writer on the pause-producer side instead of a hand-rolled
/// `UPDATE`. That matters: the producer's `set_sync_path_paused(.., true)` and
/// `apply_init_commit`'s `set_sync_path_paused(.., false)` must resolve the same
/// `account_key`-hashed `owner` row, and only exercising the production writer
/// on both sides pins that agreement. `apply_init_commit` is the sole runtime
/// caller of the clearing direction; pause/resume own the rest.
pub async fn set_sync_path_paused(pool: &SqlitePool, account_id: &str, label: &str, paused: bool) -> Result<()> {
    let owner = account_key(account_id);
    let val: i32 = i32::from(paused);

    sqlx::query("UPDATE sync_paths SET is_paused = ? WHERE owner = ? AND label = ?")
        .bind(val)
        .bind(&owner)
        .bind(label)
        .execute(pool)
        .await?;

    Ok(())
}

/// Delete a sync path row from the DB without stopping the drive.
pub(crate) async fn remove_sync_path_internal(pool: &SqlitePool, account_id: &str, label: &str) -> Result<()> {
    let owner = account_key(account_id);

    sqlx::query("DELETE FROM sync_paths WHERE owner = ? AND label = ?")
        .bind(&owner)
        .bind(label)
        .execute(pool)
        .await?;

    Ok(())
}

/// Remove a sync path and tear down the corresponding drive.
///
/// Delegates entirely to [`crate::sync::lifecycle::remove_drive_for_account`],
/// passing the caller's explicit `account_id` so the `sync_paths` row delete
/// AND the on-disk baseline wipe are both scoped to it and run in the safe
/// drain-then-wipe order. The previous implementation deleted the row here
/// first and then called `remove_drive`, which re-derived the account from the
/// session: during an account switch that wiped the baseline under the wrong
/// account, and a crash between the two left a stale baseline behind. The DB
/// delete is best-effort inside `remove_drive_for_account` (its long-standing
/// contract), so a rare pool failure no longer surfaces a distinct IPC error —
/// the drive is still removed in-memory and the FE updates via the
/// `hcfs_drive_removed` event.
#[tauri::command]
pub async fn remove_sync_path(app: tauri::AppHandle, account_id: String, label: String) -> Result<()> {
    use tauri::Manager;
    let account_id = app.state::<crate::app_state::AppState>().require_session_account(&account_id)?;
    info!("Removing sync path for label '{}', account '{}'", label, account_id);
    crate::sync::lifecycle::remove_drive_for_account(app, label.clone(), Some(account_id)).await?;
    info!("Sync path removed and drive torn down for label '{}'", label);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items.iter().map(|(l, p)| (l.to_string(), p.to_string())).collect()
    }

    /// Pin the taxonomy: an unconfigured sync path surfaces as `NotFound`
    /// (typed + surfaced), not the old catch-all `Other` nor the FE-silenced
    /// `NotReady`. A regression of either kind fails here.
    #[tokio::test]
    async fn get_sync_path_internal_unset_is_not_found() {
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("open in-memory db");
        sqlx::query(
            "CREATE TABLE sync_paths (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                path TEXT NOT NULL,
                type TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'default',
                is_paused INTEGER NOT NULL DEFAULT 0,
                timestamp INTEGER NOT NULL DEFAULT 0,
                owner_ss58 TEXT,
                wire_folder_hash TEXT
            )",
        )
        .execute(&pool)
        .await
        .unwrap();

        // Empty table: no row for this owner and no legacy ownerless row, so
        // both lookups miss and the function reaches the "not set yet" branch.
        let Err(err) = get_sync_path_internal(&pool, true, "owner-with-no-paths").await else {
            panic!("an unconfigured sync path must error");
        };
        assert!(
            matches!(err, crate::error::AppError::NotFound(_)),
            "unset sync path must surface as NotFound, got {err:?}"
        );
    }

    /// Extract the `{ ... }` body of the first fn whose declaration contains
    /// `sig`, by brace matching. Mirrors the static-invariant test style in
    /// `sync::folders` for teardown-ordering contracts that are impractical to
    /// exercise through the Tauri IPC boundary in a unit test.
    fn fn_body<'a>(src: &'a str, sig: &str) -> &'a str {
        let sig_idx = src.find(sig).expect("fn declaration present");
        let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
        let mut depth = 0usize;
        let mut body_end = body_start;
        for (i, ch) in src[body_start..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        body_end = body_start + i;
                        break;
                    }
                }
                _ => {}
            }
        }
        &src[body_start..=body_end]
    }

    async fn sync_paths_db() -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("open in-memory db");
        sqlx::query(
            "CREATE TABLE sync_paths (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                owner TEXT NOT NULL,
                path TEXT NOT NULL,
                type TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'default',
                is_paused INTEGER NOT NULL DEFAULT 0,
                timestamp INTEGER NOT NULL DEFAULT 0,
                owner_ss58 TEXT,
                wire_folder_hash TEXT
            )",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    async fn insert_row(pool: &SqlitePool, owner: &str, path: &str, path_type: &str) {
        sqlx::query("INSERT INTO sync_paths (owner, path, type) VALUES (?, ?, ?)")
            .bind(owner)
            .bind(path)
            .bind(path_type)
            .execute(pool)
            .await
            .unwrap();
    }

    async fn owner_of(pool: &SqlitePool, path: &str) -> String {
        sqlx::query_scalar("SELECT owner FROM sync_paths WHERE path = ?")
            .bind(path)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    /// Reading a sync path never writes: the ownerless row is left for the
    /// sign-in adoption, so a read for any account cannot re-own it.
    #[tokio::test]
    async fn reading_a_sync_path_does_not_adopt_a_legacy_row() {
        let pool = sync_paths_db().await;
        insert_row(&pool, "", "/legacy/private", "private").await;
        let err = get_sync_path_internal(&pool, false, "owner-a").await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::NotFound(_)), "{err:?}");
        assert_eq!(owner_of(&pool, "/legacy/private").await, "");
    }

    #[tokio::test]
    async fn the_first_account_adopts_legacy_rows_of_both_types() {
        let pool = sync_paths_db().await;
        insert_row(&pool, "", "/legacy/private", "private").await;
        insert_row(&pool, "", "/legacy/public", "public").await;
        adopt_legacy_sync_paths(&pool, "owner-a").await.unwrap();
        assert_eq!(owner_of(&pool, "/legacy/private").await, "owner-a");
        assert_eq!(owner_of(&pool, "/legacy/public").await, "owner-a");
        assert_eq!(get_sync_path_internal(&pool, false, "owner-a").await.unwrap().path, "/legacy/private");
        // Idempotent, and a later account finds nothing left to take.
        adopt_legacy_sync_paths(&pool, "owner-a").await.unwrap();
        adopt_legacy_sync_paths(&pool, "owner-b").await.unwrap();
        assert_eq!(owner_of(&pool, "/legacy/private").await, "owner-a");
    }

    #[tokio::test]
    async fn an_account_with_its_own_drives_adopts_nothing() {
        let pool = sync_paths_db().await;
        insert_row(&pool, "owner-a", "/mine", "private").await;
        insert_row(&pool, "", "/legacy/private", "private").await;
        adopt_legacy_sync_paths(&pool, "owner-a").await.unwrap();
        assert_eq!(owner_of(&pool, "/legacy/private").await, "");
        // The empty owner never adopts the rows it already "has".
        adopt_legacy_sync_paths(&pool, "").await.unwrap();
        assert_eq!(owner_of(&pool, "/legacy/private").await, "");
    }

    /// The path commands act for the session account only: `set_sync_path`
    /// writes under the checked account, never the webview's raw value, and
    /// `get_sync_path` refuses another account. Source pins because both take
    /// `tauri::State`, which a unit test cannot build.
    #[test]
    fn the_path_commands_act_for_the_session_account_only() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sync/drive/paths.rs")).expect("read paths.rs");
        let set = fn_body(&src, "pub async fn set_sync_path(");
        assert!(
            set.contains("require_session_account(&params.account_id)"),
            "set_sync_path must check the account"
        );
        assert!(
            !set.contains("&params.account_id,"),
            "set_sync_path must not write under the unchecked account"
        );
        let get = fn_body(&src, "pub async fn get_sync_path(");
        assert!(
            get.contains("require_session_account(requested)"),
            "get_sync_path must refuse another account"
        );
        assert!(
            get.contains("account_key(&current)"),
            "get_sync_path must read the session account's rows"
        );
        let read = fn_body(&src, "pub async fn get_sync_path_internal(");
        assert!(!read.contains("UPDATE"), "reading a sync path must not write");
        let lifecycle = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sync/drive/lifecycle.rs")).expect("read lifecycle.rs");
        let init = fn_body(&lifecycle, "pub async fn auto_init_sync(");
        let check = init.find("require_session_account").expect("auto_init_sync checks the account");
        let adopt = init.find("adopt_legacy_sync_paths").expect("auto_init_sync adopts legacy rows");
        let inner = init.find("auto_init_sync_inner(").expect("auto_init_sync runs the init loop");
        assert!(
            check < adopt && adopt < inner,
            "adopt after the session check and before the init loop reads the rows"
        );
    }

    /// Both listing commands take their base directory from the webview, so
    /// each must refuse one that is not a drive root of this account before
    /// reading the disk.
    #[test]
    fn the_listing_commands_list_only_registered_drive_roots() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sync/fileops/files/listing.rs")).expect("read listing.rs");
        for sig in ["pub async fn list_sync_folder(", "pub async fn list_sync_folder_grouped("] {
            let body = fn_body(&src, sig);
            let gate = body
                .find("require_registered_sync_path(")
                .unwrap_or_else(|| panic!("{sig} must gate sync_path"));
            let list = body.find("list_sync_folder_").expect("lists after the gate");
            assert!(gate < list, "{sig} must check sync_path before listing");
        }
    }

    // remove_sync_path MUST delegate teardown to remove_drive_for_account
    // (passing the caller's explicit account) and MUST NOT issue its own row
    // delete. A standalone delete here re-opened two bugs: the baseline wipe in
    // remove_drive then ran under `current_account_id()` (the wrong account
    // during an account switch), and a crash between the delete and the wipe
    // left a stale baseline behind.
    #[test]
    fn remove_sync_path_delegates_to_remove_drive_for_account() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sync/drive/paths.rs")).expect("read paths.rs");
        let body = fn_body(&src, "pub async fn remove_sync_path(");
        assert!(
            body.contains("remove_drive_for_account("),
            "remove_sync_path must delegate teardown to remove_drive_for_account",
        );
        assert!(
            !body.contains("sqlx::query"),
            "remove_sync_path must NOT run its own SQL — remove_drive_for_account owns the account-scoped, drain-then-wipe teardown",
        );
    }

    #[tokio::test]
    async fn sibling_paths_are_allowed() {
        let existing = pairs(&[("photos", "/home/user/Photos")]);
        assert!(
            validate_no_path_overlap(Path::new("/home/user/Documents"), "docs", &existing)
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn child_of_existing_path_is_rejected() {
        let existing = pairs(&[("docs", "/home/user/Documents")]);
        let result = validate_no_path_overlap(Path::new("/home/user/Documents/Work"), "work", &existing).await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("already being synced as part of"));
    }

    #[tokio::test]
    async fn parent_of_existing_path_is_rejected() {
        let existing = pairs(&[("work", "/home/user/Documents/Work")]);
        let result = validate_no_path_overlap(Path::new("/home/user/Documents"), "docs", &existing).await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("already being synced separately"));
    }

    #[tokio::test]
    async fn same_label_skips_self() {
        let existing = pairs(&[("docs", "/home/user/Documents")]);
        assert!(
            validate_no_path_overlap(Path::new("/home/user/Documents/Work"), "docs", &existing)
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn exact_same_path_different_label_is_rejected() {
        let existing = pairs(&[("docs", "/home/user/Documents")]);
        let result = validate_no_path_overlap(Path::new("/home/user/Documents"), "docs2", &existing).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn multiple_existing_paths_checked() {
        let existing = pairs(&[
            ("photos", "/home/user/Photos"),
            ("music", "/home/user/Music"),
            ("docs", "/home/user/Documents"),
        ]);
        let result = validate_no_path_overlap(Path::new("/home/user/Documents/Work"), "work", &existing).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn empty_existing_always_passes() {
        assert!(validate_no_path_overlap(Path::new("/home/user/Documents"), "docs", &[]).await.is_ok());
    }

    #[tokio::test]
    async fn error_message_includes_conflicting_label() {
        let existing = pairs(&[("my-photos", "/home/user/Photos")]);
        let result = validate_no_path_overlap(Path::new("/home/user/Photos/Vacation"), "vacation", &existing).await;
        assert!(result.unwrap_err().to_string().contains("my-photos"));
    }
}
