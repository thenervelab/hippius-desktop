//! Source pins for screen capture: the wiring whose failure is silent.
//!
//! Each rule here breaks without an error. A capture of an unprotected overlay
//! is a screenshot of the dimmed selection UI; a capability that does not
//! match the overlay labels leaves the overlay unable to hear the session end;
//! a delivery that grew its own upload would skip the storage gate and the
//! shared-drive identity rules that the existing path carries.

fn read(rel: &str) -> String {
    std::fs::read_to_string(format!("{}/{rel}", env!("CARGO_MANIFEST_DIR"))).unwrap_or_else(|e| panic!("read {rel}: {e}"))
}

fn fn_body(src: &str, sig: &str) -> String {
    let sig_idx = src.find(sig).unwrap_or_else(|| panic!("signature not found: {sig}"));
    let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
    let mut depth = 0usize;
    for (i, ch) in src[body_start..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return src[body_start..=body_start + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("fn body never closes: {sig}");
}

/// Without content protection the overlay is in its own screenshot.
#[test]
fn the_overlay_keeps_itself_out_of_the_capture() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "fn build_overlay(");
    assert!(
        body.contains(".content_protected(true)"),
        "the overlay must be excluded from screen capture"
    );
    assert!(
        fn_body(&src, "async fn open_overlay(").contains("build_overlay("),
        "every overlay is built by build_overlay"
    );
}

/// The recording pill is kept out of the recording: by content protection
/// where the recorder cannot leave windows out (Windows), and on macOS by the
/// helper, which leaves Hippius out of a screen or area recording all but
/// the main window and the bubble. A protected pill would be missing from a
/// Google Meet share too, so macOS must not protect it (`own_windows`).
#[test]
fn the_controls_keep_themselves_out_of_the_recording() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "fn open_controls(");
    assert!(
        body.contains(".content_protected(super::own_windows::content_protected(") && body.contains("OwnWindow::Pill"),
        "the pill's protection is own_windows' decision"
    );
    // The helper is told which of Hippius's windows it may film.
    let begin = fn_body(&src, "async fn begin_recording(");
    assert!(begin.contains("own_windows::recorder_leaves_app_out(") && begin.contains("own_windows_filmed,"));
    assert!(begin.contains("main_window_number(app).await") && begin.contains("filmed_camera_window(&state.capture)"));
    let protocol = read("src/capture/recording/protocol.rs");
    assert!(protocol.contains("pub own_windows_filmed: Vec<u32>,"));
    // The Swift helper reads that key and leaves its parent app out.
    let swift = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(swift.contains(r#"obj["ownWindowsFilmed"]"#), "the helper reads ownWindowsFilmed");
    assert!(
        swift.contains("excludingApplications: [app]") && swift.contains("exceptingWindows:"),
        "a screen or area recording leaves Hippius out with ScreenCaptureKit, not content protection"
    );
}

/// A visible card is not content protected on macOS, so a screenshot hides
/// it before the screen is read; Windows and Linux keep their own path.
#[test]
fn a_screenshot_takes_a_visible_card_off_screen_first() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn finish_screenshot(");
    let hide = body.find("hide_card_for_grab(app).await").expect("the card is hidden");
    let gated = body.find("own_windows::hide_card_for_screenshot(").expect("where it is not protected");
    let grab = body.find("take_screenshot(selection, clear)").expect("then the grab");
    assert!(gated < hide && hide < grab);
    let helper = fn_body(&src, "async fn hide_card_for_grab(");
    assert!(helper.contains("card.hide()") && helper.contains("is_visible()"));
}

/// The overlay's capability must grant the labels the overlays are created
/// with; a glob that matches nothing fails silently — the window opens with
/// no event permissions at all.
#[test]
fn the_overlay_capability_matches_the_overlay_labels() {
    let src = read("src/capture/commands.rs");
    let prefix_line = src
        .lines()
        .find(|l| l.contains("pub const OVERLAY_LABEL_PREFIX"))
        .expect("OVERLAY_LABEL_PREFIX is declared");
    let prefix = prefix_line.split('"').nth(1).expect("prefix is a string literal");

    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-overlay.json")).expect("capability parses");
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("windows")
        .iter()
        .filter_map(|w| w.as_str())
        .collect();
    assert!(
        windows.contains(&format!("{prefix}*").as_str()),
        "capture-overlay.json must grant {prefix}* — it grants {windows:?}"
    );
}

/// The overlay sits over every app on screen; it must not inherit the main
/// window's file-system or opener grants.
#[test]
fn the_overlay_capability_grants_nothing_it_does_not_use() {
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-overlay.json")).expect("capability parses");
    for permission in capability["permissions"].as_array().expect("permissions") {
        let name = permission.as_str().unwrap_or_default();
        assert!(
            name.starts_with("core:"),
            "the capture overlay must hold core permissions only, found {name}"
        );
    }
}

/// A capture is uploaded and shared through the paths a dropped file and the
/// Finder's "Share with Hippius" already take, never a new one.
#[test]
fn delivery_reuses_the_existing_upload_and_share_paths() {
    let src = read("src/capture/deliver.rs");
    let body = fn_body(&src, "pub async fn place(");
    assert!(
        body.contains("upload_files_to_remote_folder_inner("),
        "the upload must be the remote file upload"
    );
    assert!(
        fn_body(&src, "pub async fn mint(").contains("mint_reporting_link("),
        "every capture link goes through the one mint"
    );
    let mint = fn_body(&src, "pub async fn mint_reporting_link(");
    // A capture in a synced drive is shared by its place in the drive, so
    // Drive shows it as shared and can revoke the link; any other file the
    // way the Finder shares one.
    assert!(mint.contains("share_synced_file("), "a synced capture's link must record its origin");
    assert!(
        mint.contains("share_external_file_reporting_link("),
        "the link must come from the existing share path"
    );
    for body in [&body, &mint] {
        for forbidden in ["HcfsClient", "reqwest", "encrypt"] {
            assert!(!body.contains(forbidden), "delivery must not talk to the server itself ({forbidden})");
        }
    }
}

/// The recordings kept in the chosen folder while its drive could not be
/// added are declared when a drive over it starts, before it is registered
/// and can sync: the captures drive made of the folder, a drive the user
/// adds over it later, and one whose first start failed and the next launch
/// starts again all start through `initialize_sync_inner`. A folder found
/// inside a drive that already existed is declared by `add_drive` itself.
/// Either way, once the captures drive is set, they count for the free
/// plan's gate before the server lists them. `setup::tests` covers which
/// files; this pins the calls.
#[test]
fn captures_kept_in_the_chosen_folder_are_declared_when_its_drive_is_added() {
    let lifecycle = read("src/sync/drive/lifecycle.rs");
    let init = fn_body(&lifecycle, "pub(crate) async fn initialize_sync_inner(");
    let declared = init
        .find("declare_kept_in_starting_drive(")
        .expect("a starting drive declares the captures kept in it");
    let config_ready = init.find("prepare_config_dir(").expect("the config folder is prepared");
    let registered = init.find("register_drive(").expect("the drive is registered");
    assert!(
        config_ready < declared && declared < registered,
        "declared into its config folder before it can sync"
    );
    let guard = init[..declared].rfind("if !is_member").expect("never on a member drive");
    assert!(init[guard..declared].lines().count() <= 2, "the member guard is the declaration's own");

    let setup = read("src/capture/setup.rs");
    let add = fn_body(&setup, "async fn add_drive(");
    let pending = add.find("was_pending").expect("only a folder that was pending counts");
    let added = add.find("add_local_sync_folder(").expect("a new drive is added");
    assert_eq!(add.matches("measure_kept(").count(), 1, "measured only inside an existing drive");
    assert_eq!(add.matches("declare_kept(").count(), 1, "declared only inside an existing drive");
    let measured = add.find("measure_kept(").unwrap();
    assert!(pending < measured && measured < added, "the existing drive's branch, decided first");
    assert_eq!(add.matches("note_kept(").count(), 2, "both ways in count them");
    assert!(added < add.rfind("note_kept(").unwrap(), "counted once the new drive is the destination");

    // A keep that was still moving while the drive was added.
    let commands = read("src/capture/commands.rs");
    let keep = fn_body(&commands, "async fn keep_here(");
    assert!(keep.contains("declare_kept_since_added("), "a keep that lands after the add is declared");
    let since = fn_body(&setup, "pub async fn declare_kept_since_added(");
    let locked = since.find("ENSURE_LOCK.lock()").expect("waits for the add");
    assert!(locked < since.find("destination::load(").unwrap(), "reads the destination after the add");
}

/// Both ways a capture reaches a drive tell the server what it is, so a Free
/// plan's recordings are counted and held to their length (#1133): a synced
/// drive through hcfs's declaration, made after the move picks the name and
/// before the cycle is nudged, and a drive only on the server on the
/// manifest of the direct upload. `deliver::tests` covers the declaration
/// itself; this pins that `place` makes it on both paths.
#[test]
fn delivery_declares_the_capture_on_both_paths() {
    let src = read("src/capture/deliver.rs");
    let body = fn_body(&src, "pub async fn place(");
    let length = body.find("capture_for(").expect("the capture is read from the file");
    let moved = body.find("place_in_folder(").expect("a synced capture is moved");
    let declared = body.find("declare_placed(").expect("a synced capture is declared");
    let nudged = body.find("trigger_sync_now(").expect("the cycle is nudged");
    assert!(length < moved, "read while the file is still the one recorded");
    assert!(moved < declared && declared < nudged, "declared under its final name, before the nudge");

    let upload = &body[body.find("upload_files_to_remote_folder_inner(").expect("direct upload")..];
    let call = &upload[..upload.find(".await").expect("awaited")];
    assert!(call.contains("capture,"), "the direct upload carries the capture: {call}");
}

/// A failed upload must leave the capture on disk; only a delivered one is
/// removed, and only through `remove_temp_dir`, which touches nothing but the
/// capture's own temp folder. A capture sent from the folder it was kept in
/// while no drive existed lives in the user's drive folder: removing its
/// parent there would delete every other capture with it.
#[test]
fn the_temp_copy_is_removed_only_after_the_upload_lands() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn deliver_and_announce(");
    let ok_arm = body.find("Ok(Delivery::Placed {").expect("success arm");
    let err_arm = body.find("Err(e) =>").expect("failure arm");
    // The removal is handed to the task that sends the chat preview, so the
    // copy is not removed while the preview is still reading it.
    let removal = body
        .find("let temp = (!keep).then(|| path.to_path_buf());")
        .expect("the temp copy is removed somewhere");
    let handed = body.find("spawn_preview_then_cleanup(").expect("removed after the preview read it");
    assert!(
        ok_arm < removal && removal < handed && handed < err_arm,
        "the removal must sit in the success arm only"
    );
    assert!(!body.contains("remove_temp_dir("), "removed only through the cleanup task");
    assert!(!body.contains("remove_dir_all"), "never a bare remove_dir_all of the file's parent");
    let cleanup = fn_body(&src, "fn spawn_preview_then_cleanup(");
    assert_eq!(cleanup.matches("remove_temp_dir(").count(), 1, "exactly one removal, on success");
    let read = cleanup.find("read.await").expect("the preview read is awaited");
    let removed = cleanup.find("remove_temp_dir(&temp)").expect("then the copy goes");
    assert!(read < removed, "the copy goes only once the preview has read it");
    let keep = fn_body(&src, "async fn keep_here(");
    assert!(!keep.contains("remove_dir_all"), "a kept capture never removes a folder itself");
}

/// The free plan's recording limit is decided at the START of a recording,
/// by ONE gate, `recording_allowance::require_can_start`, on every path that
/// can start one, and before anything records or a take is thrown away.
/// Nothing is recorded and then held back.
#[test]
fn every_recording_start_path_goes_through_the_one_gate() {
    const GATE: &str = "recording_allowance::require_can_start(&state).await";
    let src = read("src/capture/commands.rs");

    // The tray's Record tile, the Capture menus' Record items and the record
    // shortcut all reach Rust through `capture_start` with the kind set.
    let start = fn_body(&src, "pub async fn capture_start(");
    let begin = fn_body(&src, "async fn begin_plan_read(");
    let gate = begin
        .find("recording_allowance::require_can_start(state).await")
        .expect("capture_start asks the gate");
    assert!(
        begin[..gate].contains("kind == Some(CaptureKind::Recording)"),
        "only a Record start is gated on the count; a screenshot never is"
    );
    let gated = start
        .find("begin_plan_read(&app, state.inner(), kind).await?")
        .expect("capture_start begins with the plan");
    let opened = start
        .find("advance(&app, &state.capture, CaptureEvent::Start")
        .expect("the session starts");
    assert!(gated < opened, "refused before any window opens");

    // The bar's Record, an overlay click, the share picker and camera only all
    // take the selection through `select_inner`.
    for caller in ["pub async fn capture_confirm(", "pub async fn capture_select("] {
        assert!(fn_body(&src, caller).contains("select_inner(&app, selection).await"), "{caller}");
    }
    let select = fn_body(&src, "async fn select_inner(");
    let gate = select.find(GATE).expect("select_inner asks the gate");
    assert!(
        select[..gate].contains("if kind == CaptureKind::Recording"),
        "a screenshot is never gated"
    );
    let moved = select.find("CaptureEvent::Selected").expect("the phase moves on");
    let begin = select.find("start_recording(app, selection)").expect("then the recorder starts");
    assert!(gate < moved && gate < begin, "refused while the bar is still up, before anything records");

    // Restart starts a new recording: gated before the take is discarded.
    let restart = fn_body(&src, "pub async fn capture_restart(");
    let gate = restart.find(GATE).expect("Restart asks the gate");
    let discard = restart.find("discard_recording(").expect("the take is thrown away");
    let begin = restart.find("start_recording(&app, selection)").expect("and started again");
    assert!(gate < discard && gate < begin, "a refused restart keeps the recording");

    // The bar asks the same gate before its countdown, so a refusal is not
    // counted down to.
    assert!(fn_body(&src, "pub async fn capture_check_recording_start(").contains(GATE));
    // A refused Restart says so outside the filmed screen.
    assert!(restart.contains("notify(&app, LIMIT_TITLE.into(), LIMIT_BODY.into())"));

    // No other path can start the recorder.
    assert_eq!(
        src.matches("start_recording(").count(),
        3,
        "start_recording is defined once and called only from select_inner and capture_restart"
    );
    assert_eq!(
        src.matches("begin_recording(").count(),
        2,
        "begin_recording is defined once and called only from start_recording"
    );

    // The gate reads the capture session's plan, the one the watermark and
    // the length cap use, and the count from the server's listings of every
    // captures drive; neither an unread plan nor an unread count lets a
    // recording through.
    let allowance = read("src/capture/recording_allowance.rs");
    let check = fn_body(&allowance, "pub async fn require_can_start(");
    let plan = check
        .find("allowance::session_tier(state).await?")
        .expect("the session's plan, refusals passed on");
    let count = check.find("recording_count(state, &account_id)").expect("then the count");
    assert!(plan < count);
    // Recordings waiting on this computer to upload count too, or "Not now"
    // and Retry would let a free account record past its limit.
    assert!(
        check.contains("with_waiting(recording_count(state, &account_id).await, waiting_here(state, &account_id).await)"),
        "the waiting recordings are counted"
    );
    assert!(check.contains("StartVerdict::CountUnavailable => {"), "an unread count is refused");
    assert!(fn_body(&allowance, "pub async fn recording_count(").contains("list_recordings(state, account_id)"));
    let list = fn_body(&allowance, "async fn list_recordings(");
    assert!(
        list.contains("list_drive_files(state, account_id, label)"),
        "the count comes from each captures drive's server listing"
    );
    // One `get_state` walk per drive, read with each row's `capture_kind`
    // (hcfs-client's `RemoteFileInfo` drops it), so the server's recording
    // mark decides what counts.
    let listing = fn_body(&allowance, "async fn list_drive_files(");
    assert!(listing.contains(".get_all_files("), "the server's own listing");
    assert!(list.contains("counts_by_kind("), "the mark decides when the server sends it");
    assert!(list.contains("captures_labels(state, account_id)"), "every captures drive is listed");
}

/// The app's dialog and the bar's panel say what Rust's refusal says.
#[test]
fn the_limit_dialog_uses_rusts_words() {
    let allowance = read("src/capture/recording_allowance.rs");
    let words = read("../app/lib/capture/recordingLimit.ts");
    for name in ["LIMIT_TITLE", "LIMIT_BODY"] {
        let line = allowance
            .lines()
            .find(|l| l.starts_with(&format!("pub const {name}: &str = ")))
            .unwrap_or_else(|| panic!("{name} is declared"));
        let text = line.split('"').nth(1).expect("a string literal");
        assert!(words.contains(&format!("\"{text}\"")), "{name} differs in recordingLimit.ts");
    }
}

/// Delivery no longer decides anything about the count: every recording that
/// was allowed to start is placed and shared as usual, and is counted at once.
#[test]
fn a_delivered_recording_is_placed_as_usual_and_counted() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn deliver_and_announce(");
    assert!(body.contains("super::deliver::place(&state, app.clone(), &account_id, &destination, path, backup).await?"));
    for gone in ["place_unless_held", "Delivery::Held", "hold_and_announce", "recording_gate("] {
        assert!(!src.contains(gone), "nothing holds a recording after the fact ({gone})");
    }
    let placed = body.find("announce_placed(").expect("the card hears it is placed");
    let noted = body
        .find("recording_allowance::note_delivered(&state, &account_id, &destination, &placed.file_name)")
        .expect("a delivered recording counts at once");
    assert!(placed < noted);
    // A sync cycle or a delete in the drive makes the next start read the
    // count again.
    let bridge = read("src/sync/projection/tauri_bridge.rs");
    assert!(bridge.contains("recording_allowance::invalidate_label(&app_state, &payload.label)"));
    assert!(bridge.contains("recording_allowance::clear(&app_state)"));
    assert!(read("src/sync/fileops/folders.rs").contains("recording_allowance::invalidate_label(&state, &label)"));
}

/// Recordings an earlier build held are still released once allowed, each
/// delivered exactly like a fresh one, and only as many as the plan allows.
#[test]
fn recordings_held_by_an_earlier_build_are_released_like_fresh_ones() {
    let src = read("src/capture/commands.rs");
    assert!(fn_body(&src, "pub async fn capture_sync_shortcut(").contains("spawn_release_held(&app)"));
    let release = fn_body(&src, "async fn release_held(");
    let unseal = release.find("unseal_for_release(").expect("release unseals");
    let deliver = release
        .find("deliver_and_announce(app, &path, card_id)")
        .expect("then delivers as normal");
    assert!(unseal < deliver);
    assert!(
        release.contains("release_count(tier, counted, waiting.len())"),
        "only as many as the plan allows"
    );
    let held = read("src/capture/held_recordings.rs");
    assert!(!held.contains("pub async fn hold("), "nothing is held any more");
}

/// The recorder writes the in-progress file under a hidden app folder that
/// no drive's engine walks, and refuses to record should a drive ever hold
/// it, so nothing can upload a half-written recording.
#[test]
fn the_recorder_never_writes_into_a_synced_folder() {
    let src = read("src/capture/commands.rs");
    let begin = fn_body(&src, "async fn begin_recording(");
    let check = begin.find("refuse_a_synced_temp(&state, &tmp_root)").expect("the temp root is checked");
    let dir = begin.find("fresh_capture_dir(&tmp_root)").expect("the recording's folder is made there");
    assert!(check < dir, "checked before the folder is made");
    assert!(fn_body(&src, "async fn refuse_a_synced_temp(").contains("unsynced_by_every_drive("));
    let shot = read("src/capture/screenshot.rs");
    assert!(fn_body(&shot, "pub fn capture_tmp_root(").contains(r#"join(".hippius")"#));
}

/// The link is made FIRST, from the capture's own file, before the file goes
/// into the drive: it is what the user is waiting for, and its upload used to
/// share the connection with the drive's upload of the same file, or wait for
/// it to finish. The card follows the link's upload, keeps the link once it
/// is out, and is then told the file is placed (a synced capture followed in
/// the sync queue from that moment).
#[test]
fn the_link_is_made_from_the_capture_before_it_is_placed() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn deliver_and_announce(");
    let link = body.find("link_first(").expect("the link is made");
    let place = body.find("super::deliver::place(").expect("the file is placed");
    let placed = body.find("announce_placed(").expect("the placement is announced");
    assert!(link < place && place < placed, "link first, then the drive");
    assert!(
        body.contains("remember_placed_origin("),
        "the link is recorded as the placed file's, so Drive and the tray find it"
    );
    let first = fn_body(&src, "async fn link_first(");
    let creating = first.find("LinkState::Creating").expect("the card says the link is being made");
    let minted = first.find("link_from_file(").expect("from the capture's own file");
    let copied = first.rfind("copy_link_to_clipboard(").expect("copied once it exists");
    assert!(creating < minted && minted < copied);
    assert!(first.contains("card_link_progress("), "the card follows the link's upload");
    assert!(first.contains("announce_minted("), "the card keeps the link from the moment it exists");
    assert!(
        first.contains("card.filter(|c| c.share_url.is_some())"),
        "a Retry keeps the link the first try handed out"
    );
    let deliver = read("src/capture/deliver.rs");
    assert!(fn_body(&deliver, "pub async fn link_from_file(").contains("LinkSource::External("));
    let origin = fn_body(&deliver, "pub async fn remember_placed_origin(");
    assert!(origin.contains("remember_origin("));
    assert!(origin.contains("badges::push_from_state("), "a synced file is marked shared in Finder");
    let announce = fn_body(&src, "fn announce_placed(");
    assert!(announce.contains("spawn_sync_follow("), "a synced capture is followed at once");
    assert!(!announce.contains("LinkState::Creating"), "placing never puts the link back to Creating");
    // The follower asks every source the engine answers from.
    let facts = fn_body(&src, "fn sync_facts(");
    for source in ["current_session", "recent_files", "is_synced("] {
        assert!(facts.contains(source), "sync_facts must read {source}");
    }
    assert!(facts.contains("same_drive_path("), "the row is matched by its path in the drive");
    let follow = fn_body(&src, "fn spawn_sync_follow(");
    assert!(follow.contains("link_finishes_card("), "only its own folder");
    // A direct upload is finished by its public link too, after the link's
    // upload and before the drive copy starts, never after it landed.
    let deliver_fn = fn_body(&src, "async fn deliver_and_announce(");
    let linked = deliver_fn.find("link_first(").expect("the link comes first");
    let finished = deliver_fn
        .find("finish_card_by_link_while_direct(")
        .expect("a direct upload's card is finished by its link");
    let placing = deliver_fn.find("deliver::place(").expect("then the drive copy");
    assert!(linked < finished && finished < placing);
    assert!(deliver_fn.contains("deliver::local_root("), "only where the drive is not synced here");
    assert!(
        deliver_fn.contains("!shown && !finished_by_link"),
        "no second \"Link copied\" once the drive copy lands"
    );
    let finish = fn_body(&src, "fn finish_card_by_link_while_direct(");
    assert!(finish.contains("finished_by_link_while_direct("), "the rule lives in preview.rs");
    // The temp file the direct upload reads outlives the finished card.
    let preview = read("src/capture/preview.rs");
    assert!(fn_body(&preview, "pub fn temp_copy_done_with(").contains("!self.drive_copy_pending"));
    assert!(fn_body(&src, "fn announce_placed(").contains("drive_copy_pending = false"));
    assert!(fn_body(&src, "fn announce_failed(").contains("drive_copy_pending = false"));
    assert!(
        fn_body(&deliver, "pub async fn place(").contains("local_root("),
        "one answer for where it goes"
    );
    // With a link out, the direct upload is worded as the capture's backup.
    assert!(deliver_fn.contains("path, backup)"), "the drive copy is the backup when a link is out");
    assert!(fn_body(&deliver, "pub async fn place(").contains("backup,"));
    let remote = read("src/sync/fileops/remote_upload.rs");
    assert!(remote.contains("UploadBatch::capture_backup(app)"));
}

/// On a server that says "still uploading" to whoever opens a link still
/// uploading, the link reaches the clipboard the moment it exists, while
/// the capture's copy behind it is still uploading, and the card says so
/// with the upload's progress. Its switches and chat preview go with it, so
/// a chat app that shows the link at once gets the picture. One
/// capabilities answer decides it all, and it is never awaited: a slow one
/// counts as no, and the link then goes out once the upload is done, as on
/// an older server. The drive's own upload still waits for the link's, so
/// the two never share the connection. A link that was handed out and then
/// failed is never minted again behind the user's back, and the card keeps
/// saying it won't open.
/// A capture's link never leaves the app without its key: the browser, the
/// clipboard and the card only ever get a link whose fragment holds it, and
/// both ways a minted link comes back (offered early, or returned) check it.
#[test]
fn a_capture_link_never_leaves_the_app_without_its_key() {
    let src = read("src/capture/commands.rs");
    for sig in [
        "fn open_link_in_browser(",
        "pub(super) fn copy_link_to_clipboard(",
        "pub fn capture_preview_copy_link(",
    ] {
        assert!(fn_body(&src, sig).contains("link_key_kind("), "{sig} checks the link's key");
    }
    let deliver = read("src/capture/deliver.rs");
    let mint = fn_body(&deliver, "pub async fn mint_reporting_link(");
    assert!(mint.contains("offer_early_link("), "an early link is offered only with its key");
    assert!(!mint.contains("on_link(EarlyLink"), "never straight to the caller");
    assert!(mint.contains("return require_link_key(link)"), "a returned link is checked too");
}

#[test]
fn the_link_is_copied_while_its_upload_runs() {
    let src = read("src/capture/commands.rs");
    let first = fn_body(&src, "async fn link_first(");
    let asked = first
        .find("server_shows_uploading(")
        .expect("the server is asked whether it says uploading");
    let gate = first
        .find("shows_uploading.get() == Some(&true)")
        .expect("the link goes out early only on a yes already in");
    assert!(asked < gate);
    assert!(!first.contains("shows_uploading.await"), "the answer is never waited for");
    let joined = first.find("tokio::join!(").expect("the link is handed out alongside its upload");
    let hand_out = first.find("let hand_out = async").expect("the hand-out runs beside the mint");
    assert!(gate < hand_out && hand_out < joined);
    let early = &first[hand_out..joined];
    let copied = early.find("copy_link_to_clipboard(").expect("copied the moment it is reported");
    let switches = early.find("insights::spawn_apply(").expect("its switches go with it");
    let carded = early.find("announce_uploading(").expect("the card keeps it and follows the upload");
    let opened = early.find("open_link_in_browser(").expect("opened at once");
    let pictured = early.find("send_preview_once_read(").expect("its chat preview goes with it");
    assert!(copied < switches, "the clipboard first");
    assert!(switches < carded, "the switches are registered before the card holds the link");
    assert!(carded < opened && opened < pictured);
    assert!(first[joined..].contains("link_from_file(") && first[joined..].contains("Some(on_link)"));
    // Without an early hand-out, everything goes once the upload is done.
    let late = &first[first.find("// Not handed out early").expect("the late hand-out")..];
    assert!(first.find("// Not handed out early").unwrap() > joined);
    for after_upload in [
        "insights::spawn_apply(",
        "copy_link_to_clipboard(",
        "open_link_in_browser(",
        "send_preview_once_read(",
    ] {
        assert!(late.contains(after_upload), "{after_upload} once the upload is done");
    }
    let capabilities = read("src/shares/capabilities.rs");
    assert!(capabilities.contains("pub share_open_while_uploading: bool"));
    let deliver = read("src/capture/deliver.rs");
    assert!(
        fn_body(&deliver, "pub async fn server_shows_uploading(").contains("caps.share_open_while_uploading"),
        "the capability decides, not a switch in the code"
    );
    let deliver_and_announce = fn_body(&src, "async fn deliver_and_announce(");
    let link = deliver_and_announce.find("link_first(").expect("link first");
    let place = deliver_and_announce.find("super::deliver::place(").expect("then the drive");
    assert!(link < place, "the drive's upload starts once the link's has finished");

    let mint = fn_body(&deliver, "pub async fn mint_reporting_link(");
    assert!(mint.contains("share_external_file_reporting_link("));
    let no_second_link = mint.find("reported.load(").expect("a reported link is never made again");
    let retry = mint.find("mint_retry_after(").expect("an unreported failure is retried");
    assert!(no_second_link < retry);
    assert!(mint[no_second_link..retry].contains("LINK_BROKEN"));
    let shares = read("src/shares/commands.rs");
    assert!(fn_body(&shares, "pub(crate) async fn share_external_file_reporting_link(").contains(".create_share_reporting_link("));

    assert!(first.contains("let link = minted_link_state(&minted, copied, copied_early.is_some());"));
    let minted = fn_body(&src, "fn minted_link_state(");
    assert!(minted.contains("LinkState::Broken"), "a copied link that failed is told apart");
    let announce = fn_body(&src, "fn announce_link(");
    assert!(
        announce.contains("LinkState::Broken"),
        "placing the file never turns \"won't open\" back into \"No link yet\""
    );
    let progress = fn_body(&src, "fn card_link_progress(");
    assert!(progress.contains("is_being_made()"), "the card follows the upload after the link is out");
}

/// An overlay that is not the key window (any display but the bar's, or all
/// of them while another app is active) would spend the first press on
/// focusing itself, so a drag to draw a new area did nothing at all.
#[test]
fn the_overlay_answers_the_first_press() {
    let src = read("src/capture/commands.rs");
    assert!(
        fn_body(&src, "fn build_overlay(").contains(".accept_first_mouse(true)"),
        "a press on an overlay must reach the page even when the overlay is not focused"
    );
}

/// On macOS a plain show makes a window key, and a WKWebView in a window that
/// is not key gets no hover: an overlay shown after the bar's (a second
/// display, or one plugged in while choosing) left the bar with no tooltips
/// until it was clicked. Every overlay is shown the way
/// `own_windows::overlay_show` says, none focuses itself as it opens, and the
/// bar's is focused only once every overlay is up.
#[test]
fn only_the_bars_overlay_takes_the_keyboard() {
    let src = read("src/capture/commands.rs");
    let open = fn_body(&src, "async fn open_overlay(");
    assert!(
        open.contains("own_windows::overlay_show(super::rollout::current_platform(), hosts_bar)"),
        "how an overlay is shown is own_windows' decision"
    );
    assert!(open.contains("OverlayShow::WithoutFocus => show_without_focus(&window)"));
    assert!(!open.contains("set_focus()"), "no overlay focuses itself as it opens");
    let ui = fn_body(&src, "async fn open_capture_ui(");
    let opened = ui.rfind("open_overlay(").expect("open_capture_ui opens the overlays");
    let focused = ui.find("focus_overlays(app)").expect("the bar's overlay is focused");
    assert!(opened < focused, "the bar's overlay is focused after every overlay is shown");
    let watch = fn_body(&src, "async fn apply_display_change(");
    assert!(
        watch.contains("open_overlay(app, display, false, instant)"),
        "an overlay for a display plugged in mid-capture never takes the bar's keyboard"
    );
}

/// WebKit gives a page hover and keys only while its window is key, and an
/// ordinary window is key only while Hippius is the active app. With the
/// user's app in front (the shortcut, the tray, or a click that reached it
/// while choosing) the bar showed no tooltips and Escape did nothing until it
/// was clicked. So on macOS every overlay is made a non-activating panel
/// before it is shown, and every hand-over of the keyboard to the bar goes
/// through `overlay_panel::make_key` (key without activating Hippius), never
/// a plain `set_focus`, which activates.
#[test]
fn the_bars_overlay_takes_the_keyboard_without_bringing_hippius_forward() {
    let src = read("src/capture/commands.rs");
    let open = fn_body(&src, "async fn open_overlay(");
    let panel = open
        .find("overlay_panel::make_panel(&window)")
        .expect("every overlay is made a panel as it opens");
    assert!(open.contains("own_windows::capture_windows_are_panels(super::rollout::current_platform())"));
    let shown = open.find("show_without_focus(&window)").expect("the overlay is shown");
    assert!(panel < shown, "the panel is made before the overlay is shown");

    for (sig, what) in [
        ("fn focus_overlays(", "once every overlay is up"),
        ("fn move_bar(", "when the bar moves to another display"),
        ("async fn apply_display_change(", "when the bar's display was unplugged"),
    ] {
        let body = fn_body(&src, sig);
        assert!(body.contains("overlay_panel::make_key("), "the bar's overlay is keyed {what}");
        assert!(!body.contains("set_focus()"), "no plain focus {what}: it activates Hippius");
    }

    // The keyboard is checked and given back while the user chooses: when
    // the bar's page has loaded (a dev page can take seconds) and by the
    // bar-follow watch once another app has taken it.
    let context = fn_body(&src, "pub async fn capture_overlay_context(");
    assert!(context.contains("focus_overlays(&app)"), "the bar's overlay is keyed when its page loads");
    assert!(context.contains("log_if_bar_lacks_keyboard(&app,"));
    let follow = fn_body(&src, "fn spawn_bar_follow(");
    assert!(follow.contains("overlay_panel::rekey_if_pointer_on_overlay("));

    // The log tells the truth: key AND (panel OR Hippius active), not
    // `is_focused` alone, which said "key" while the bar got no hover.
    let check = fn_body(&src, "fn log_if_bar_lacks_keyboard(");
    assert!(check.contains("overlay_panel::keyboard_state("));
    assert!(check.contains("bar_gets_pointer()"));
    assert!(!check.contains("is_focused()"));

    // The class swap happens only with the content view taken out and the
    // window's OWN observers read (not its shared KVO subclass's methods), so
    // no key-value observer of the window is cut off (a later
    // removeObserver: would throw and abort the app), and a panel never
    // hides when Hippius is not the active app.
    let panel_src = read("src/capture/overlay_panel.rs");
    let convert = fn_body(&panel_src, "unsafe fn convert(");
    let detached = convert.find("setContentView: placeholder").expect("the content view is taken out");
    let read_observers = convert.find("observed_now(ns_window)").expect("the window's own observers are read");
    let gate = convert.find("observances_allow_swap(&observed)").expect("observers are checked");
    let remembered = convert.find("swapped()).insert(").expect("the class it was built as is remembered");
    let swapped = convert.find("object_setClass(ns_window, panel_ptr)").expect("the class is swapped");
    let attached = convert.find("setContentView: content").expect("the content view goes back");
    assert!(detached < read_observers && read_observers < gate && gate < remembered && remembered < swapped && swapped < attached);
    assert!(convert.contains("setHidesOnDeactivate: NO"));
    assert!(convert.contains("NONACTIVATING_PANEL_MASK"));
    assert!(
        !panel_src.contains("own_method_names(real)"),
        "the shared KVO subclass's methods never decide"
    );

    // AppKit removes its own observer as the window deallocates, so the panel
    // closes as the class it was built as: content view out, observers the
    // same as at the swap, class back, then that class's own close. A panel
    // that cannot turn back is kept alive, never deallocated under the wrong
    // class.
    let close = fn_body(&panel_src, "extern \"C\" fn close_as_built(");
    let out = close.find("setContentView: placeholder").expect("the content view goes before the close");
    let same = close
        .find("observed_now(this).as_ref() == Some(&entry.observed)")
        .expect("observers compared");
    let back = close.find("object_setClass(this, entry.class").expect("the class goes back");
    let closed = close.find("msg_send![this, close]").expect("then its own close");
    assert!(out < same && same < back && back < closed);
    assert!(close.contains("msg_send![this, retain]"), "a panel that cannot turn back is kept alive");
    assert!(panel_src.contains("decl.add_method(sel!(close), close_as_built"));
}

/// Only a non-activating panel shows on another app's full-screen Space: an
/// ordinary window of an app with a window elsewhere stays on the desktop's
/// Space however it is ordered front. So on macOS every capture window is
/// made a panel as it is built, before it is first shown, or the pill, its
/// tooltip, the camera and its controls and the card were missing while the
/// user captured a full-screen app.
#[test]
fn every_capture_window_is_a_panel_so_it_shows_over_full_screen_apps() {
    let src = read("src/capture/commands.rs");
    let helper = fn_body(&src, "fn make_capture_panel(");
    assert!(helper.contains("own_windows::capture_windows_are_panels(super::rollout::current_platform())"));
    assert!(helper.contains("overlay_panel::make_panel(window)"));
    for (sig, built, shown) in [
        (
            "fn open_controls(",
            "Could not open the recording controls",
            "show_without_focus(&window)",
        ),
        ("fn pill_tip_window(", "let built = WebviewWindowBuilder", "Some(window)"),
        (
            "fn open_preview_window(",
            "Could not open the capture preview",
            "float_over_full_screen(&window)",
        ),
        ("fn open_camera_window(", "Could not open the camera", "show_without_focus(&window)"),
        ("fn bubble_controls_window(", "let built = WebviewWindowBuilder", "Some(window)"),
    ] {
        let body = fn_body(&src, sig);
        let at_build = body.find(built).unwrap_or_else(|| panic!("{sig} builds its window"));
        let panel = body
            .find("make_capture_panel(&window)")
            .unwrap_or_else(|| panic!("{sig} makes its window a panel"));
        let at_show = body.rfind(shown).unwrap_or_else(|| panic!("{sig} shows or returns its window"));
        assert!(
            at_build < panel && panel < at_show,
            "{sig}: the panel is made after the build, before the window is used"
        );
    }
}

/// The preview card floats over whatever the user captures next, and it is
/// information, not a dialog: it must stay out of captures and must not take
/// the keyboard from the app the user is typing in.
#[test]
fn the_preview_card_stays_out_of_captures_and_never_takes_focus() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "fn open_preview_window(");
    assert!(
        body.contains(".content_protected(super::own_windows::content_protected(") && body.contains("OwnWindow::Card"),
        "the card's protection is own_windows' decision"
    );
    assert!(body.contains(".focused(false)"), "the card must open without taking focus");
    // Never key, so without first-mouse its buttons swallow the first click.
    assert!(
        body.contains(".accept_first_mouse(true)"),
        "the card's buttons must answer the first click"
    );
}

/// Same silent failure as the overlay: a capability for the wrong label leaves
/// the card with no event permission, so it never learns the upload finished.
#[test]
fn the_preview_capability_matches_its_label_and_holds_core_only() {
    let src = read("src/capture/commands.rs");
    let label = src
        .lines()
        .find(|l| l.contains("pub const PREVIEW_LABEL"))
        .and_then(|l| l.split('"').nth(1))
        .expect("PREVIEW_LABEL is declared");
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-preview.json")).expect("capability parses");
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("windows")
        .iter()
        .filter_map(|w| w.as_str())
        .collect();
    assert_eq!(windows, vec![label], "capture-preview.json must grant exactly the card's window");
    for permission in capability["permissions"].as_array().expect("permissions") {
        let name = permission.as_str().unwrap_or_default();
        assert!(
            name.starts_with("core:"),
            "the capture card must hold core permissions only, found {name}"
        );
    }
    let conf = read("tauri.conf.json");
    assert!(
        conf.contains("\"capture-preview\""),
        "tauri.conf.json must list the capture-preview capability"
    );
}

/// A command that is declared but not registered fails only when the surface
/// that calls it is used, with "command not found" in a window nobody watches.
#[test]
fn every_capture_command_is_registered() {
    let src = read("src/capture/commands.rs");
    let main = read("src/main.rs");
    let mut found = 0;
    let lines: Vec<&str> = src.lines().collect();
    for (i, line) in lines.iter().enumerate() {
        if line.trim() != "#[tauri::command]" {
            continue;
        }
        let sig = lines.get(i + 1).copied().unwrap_or_default();
        let name = sig
            .split("fn ")
            .nth(1)
            .and_then(|rest| rest.split(['(', '<']).next())
            .expect("a command signature follows #[tauri::command]");
        found += 1;
        assert!(
            main.contains(&format!("crate::capture::commands::{name},")),
            "{name} is a capture command but main.rs does not register it"
        );
    }
    assert!(found >= 25, "expected the capture commands to be found, got {found}");
}

/// Retry on the card sends the same file the same way, never a second path.
#[test]
fn retry_goes_through_the_same_delivery() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "pub fn capture_preview_retry(");
    assert!(body.contains("deliver_and_announce("), "Retry must reuse deliver_and_announce");
    assert!(body.contains("can_retry()"), "only a failed upload can be retried");
}

/// The captures drive: its commands are registered, a capture nobody has
/// placed yet asks the user (after it is kept, so the dialog never races the
/// file), and the user's answer sends the card's capture through the same
/// delivery as Retry BEFORE the rest of the waiting ones are moved in, so
/// the two never move the same file. The drive itself is added through the
/// same command the Drive page's Sync a Folder runs.
#[test]
fn the_captures_drive_is_asked_for_made_and_fed_through_the_usual_paths() {
    let main = read("src/main.rs");
    for name in ["capture_drive_status", "capture_drive_location", "capture_drive_create"] {
        assert!(main.contains(&format!("crate::capture::setup::{name},")), "{name} must be registered");
    }
    let commands = read("src/capture/commands.rs");
    let keep = fn_body(&commands, "async fn keep_here(");
    let kept = keep.find("keep_in_folder(").expect("the capture is kept first");
    let ask = keep.find("ask_for_location(").expect("an unplaced capture asks where captures go");
    assert!(kept < ask, "keep the capture before asking");
    assert!(keep.contains("if kept_as.ask"), "only a capture nobody placed asks");
    let redeliver = fn_body(&commands, "pub(super) fn redeliver_kept_card(");
    assert!(
        redeliver.contains("deliver_and_announce("),
        "the card's capture goes through the usual delivery"
    );
    assert!(redeliver.contains("kept_locally"), "only a capture kept on this computer is sent again");

    let setup = read("src/capture/setup.rs");
    let create = fn_body(&setup, "pub async fn capture_drive_create(");
    let card = create.find("redeliver_kept_card(").expect("the card's capture is sent");
    let rest = create.find("move_waiting_within(").expect("the other waiting captures are moved in");
    assert!(card < rest, "the card's capture is claimed before the rest are moved");
    assert!(create.contains("on_card.as_deref()"), "the card's capture is left for its own delivery");
    assert!(create.contains("ENSURE_LOCK"), "one setup at a time");
    let add = fn_body(&setup, "async fn add_drive(");
    assert!(add.contains("add_local_sync_folder("), "the drive is added like Sync a Folder adds one");
    assert!(add.contains("check_location("), "never inside or around another drive");
    // The web console and the extension find the captures drive by its
    // label, so a new one is labelled like the default whatever its folder
    // is called.
    assert!(
        add.contains("let base = CAPTURES_DIR_NAME.to_string();"),
        "a new captures drive's label never follows its folder's name"
    );
}

/// The camera is the one capture window that must be FILMED: a protected
/// bubble records as a black hole in the video, and a protected stage makes a
/// camera-only recording a black rectangle. It still must not take focus.
#[test]
fn the_camera_is_filmed_and_never_takes_focus() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "fn open_camera_window(");
    assert!(
        body.contains(".content_protected(false)"),
        "the camera must be left out of content protection, explicitly"
    );
    assert!(!body.contains(".content_protected(true)"), "a protected camera films as black");
    assert!(body.contains(".focused(false)"), "the camera must open without taking focus");
}

/// The camera page listens for its state and is dragged; a capability for the
/// wrong label leaves it blank with nothing reported anywhere.
#[test]
fn the_camera_capability_matches_its_label_and_holds_core_only() {
    let src = read("src/capture/commands.rs");
    let label = src
        .lines()
        .find(|l| l.contains("pub const CAMERA_LABEL"))
        .and_then(|l| l.split('"').nth(1))
        .expect("CAMERA_LABEL is declared");
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-camera.json")).expect("capability parses");
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("windows")
        .iter()
        .filter_map(|w| w.as_str())
        .collect();
    assert_eq!(windows, vec![label], "capture-camera.json must grant exactly the camera's window");
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(|p| p.as_str())
        .collect();
    assert!(
        permissions.iter().all(|p| p.starts_with("core:")),
        "core permissions only: {permissions:?}"
    );
    assert!(
        permissions.contains(&"core:window:allow-start-dragging"),
        "the bubble is placed by dragging it"
    );
    assert!(
        read("tauri.conf.json").contains("\"capture-camera\""),
        "tauri.conf.json must list the capture-camera capability"
    );
}

/// A signed, hardened build denies the camera silently without this
/// entitlement: the bubble would say "Camera unavailable" on every release.
#[test]
fn the_app_may_use_the_camera_and_says_why() {
    let entitlements = read("entitlements.plist");
    assert!(entitlements.contains("<key>com.apple.security.device.camera</key>"));
    let info = read("Info.plist");
    assert!(info.contains("<key>NSCameraUsageDescription</key>"));
}

/// Whether a plist sets `key` to `<true/>`: the value right after the key,
/// whitespace aside.
fn plist_key_is_true(plist: &str, key: &str) -> bool {
    plist
        .split(&format!("<key>{key}</key>"))
        .nth(1)
        .is_some_and(|rest| rest.trim_start().starts_with("<true/>"))
}

/// macOS offers an iPhone as a Continuity Camera only to a process whose
/// Info.plist opts in. Two processes need it: the app (the camera window's
/// getUserMedia) and the helper, whose `--list-cameras` fills the bar's
/// camera menu. A command-line helper has no bundle, so its plist must be
/// linked into the binary, and the helper must say it is signed with the
/// identifier the plist names.
#[test]
fn the_app_and_the_helper_opt_in_to_continuity_camera() {
    let key = "NSCameraUseContinuityCameraDeviceType";
    assert!(plist_key_is_true(&read("Info.plist"), key), "src-tauri/Info.plist must set {key} to true");

    let helper_plist = read("../macos/HippiusCapture/Info.plist");
    assert!(plist_key_is_true(&helper_plist, key), "the helper's Info.plist must set {key} to true");
    assert!(helper_plist.contains("<string>hippius.com.HippiusCapture</string>"));
    for usage in ["NSCameraUsageDescription", "NSMicrophoneUsageDescription"] {
        assert!(
            helper_plist.contains(&format!("<key>{usage}</key>")),
            "the helper's Info.plist must carry {usage}"
        );
    }

    let package = read("../macos/HippiusCapture/Package.swift");
    for flag in [
        "\"-sectcreate\"",
        "\"__TEXT\"",
        "\"__info_plist\"",
        "appendingPathComponent(\"Info.plist\")",
    ] {
        assert!(
            package.contains(flag),
            "Package.swift must link Info.plist into the helper ({flag} missing)"
        );
    }

    let embed = read("../macos/embed-capture-helper.sh");
    assert!(
        embed.contains("--identifier \"hippius.com.HippiusCapture\"") && embed.contains("__TEXT,__info_plist"),
        "embed-capture-helper.sh must sign with the plist's identifier and check the plist is embedded"
    );
}

/// The bar's device lists stay live through the helper's `--watch-devices`
/// mode, so a phone's microphone that arrives after the menu was read still
/// shows up. The flag crosses a language boundary nothing else checks: a
/// helper that does not know it would start a recording session instead and
/// the lists would silently stop updating. The watcher must also end with
/// the bar (closing the overlays stops it, and the helper exits when its
/// stdin closes), or a discovery process would outlive every capture.
#[test]
fn the_device_watcher_is_a_mode_the_helper_knows_and_ends_with_the_bar() {
    let watch = read("src/capture/device_watch.rs");
    let helper = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(watch.contains("\"--watch-devices\""), "device_watch.rs starts the helper's watch mode");
    assert!(
        helper.contains("arguments.contains(\"--watch-devices\")"),
        "the helper must handle --watch-devices"
    );
    let watcher = fn_body(&helper, "func watchDevices(");
    assert!(watcher.contains("while readLine() != nil {}"), "the watcher exits when its stdin closes");
    assert!(watcher.contains("exit(0)"), "the watcher exits when its stdin closes");

    let commands = read("src/capture/commands.rs");
    assert!(
        fn_body(&commands, "fn close_overlays(").contains("device_watch::stop()"),
        "closing the overlays stops the device watcher"
    );
    for sig in ["pub async fn capture_microphones(", "pub async fn capture_cameras("] {
        assert!(fn_body(&commands, sig).contains("watch_devices("), "{sig} starts the watcher");
    }
}

/// On Windows and Linux the watcher and the card's picture are the recorder
/// child's `--watch-devices` and `--poster` modes. Both flags cross a
/// process boundary nothing else checks: a child that did not know one
/// would serve the recording protocol instead, the watcher would print
/// nothing and every card would fall back to the start screenshot (none on
/// Wayland), silently. The watcher must also end when its stdin closes.
#[test]
fn the_recorder_child_knows_the_watch_and_poster_modes_the_app_starts() {
    let child = read("src/capture/recorder_child/mod.rs");
    let run = fn_body(&child, "pub fn run<");
    for (flag, windows, linux) in [
        ("--poster", "windows::poster::run(&args)", "linux::poster::run(&args)"),
        ("--watch-devices", "windows::watch::run()", "linux::watch::run()"),
    ] {
        assert!(run.contains(&format!("has(\"{flag}\")")), "the child handles {flag}");
        assert!(run.contains(windows) && run.contains(linux), "{flag} reaches both platform readers");
        // Before `--meter` and the list modes: a recording's name can be
        // anything, and the poster's times follow the flag.
        assert!(run.find(flag) < run.find("--meter"), "{flag} is matched first");
    }

    let watch = read("src/capture/device_watch.rs");
    let command = fn_body(&watch, "fn watcher_command(");
    assert!(command.contains("recording::windows::helper_command()"));
    assert!(command.contains("recording::linux::helper_command()"));
    let shared = read("src/capture/recorder_child/watch.rs");
    assert!(
        fn_body(&shared, "pub fn stop_on_stdin_close(").contains("Wake::Stop"),
        "the child's watcher stops when its stdin closes"
    );
    for platform in ["windows", "linux"] {
        let src = read(&format!("src/capture/recorder_child/{platform}/watch.rs"));
        assert!(src.contains("watch::stop_on_stdin_close("), "{platform} watcher ends with the bar");
    }

    let recording = read("src/capture/recording/mod.rs");
    let poster = fn_body(&recording, "pub fn poster_command(");
    assert!(poster.contains("windows::helper_command()") && poster.contains("linux::helper_command()"));
}

/// Camera only records the stage window itself, and every way a recording
/// ends takes the camera away with it.
#[test]
fn camera_only_records_the_stage_and_every_ending_removes_the_camera() {
    let src = read("src/capture/commands.rs");
    let confirm = fn_body(&src, "pub async fn capture_confirm(");
    assert!(confirm.contains("CameraShape::Stage") && confirm.contains("camera_window_id("));
    for ending in [
        "pub(crate) async fn stop_inner(",
        "pub(crate) async fn cancel_inner(",
        "async fn begin_recording(",
        "async fn fail_capture(",
    ] {
        assert!(fn_body(&src, ending).contains("end_camera("), "{ending} must end the camera");
    }
}

/// Once the choice is made, every failure ends the session in ONE place.
/// A `?` that skipped it left the phase stuck with no UI, and every later
/// capture was refused until a relaunch.
#[test]
fn every_failure_after_the_choice_goes_through_fail_capture() {
    let src = read("src/capture/commands.rs");
    let fail = fn_body(&src, "async fn fail_capture(");
    for step in [
        "CaptureEvent::Failed",
        "FAILED_EVENT",
        "restore_main_window(",
        "end_camera(",
        "close_controls(",
        "close_overlays(",
        "drop_unused_preview(",
        "take_leftovers(",
    ] {
        assert!(fail.contains(step), "fail_capture must do {step}");
    }
    let select = fn_body(&src, "async fn select_inner(");
    let moved = select.find("CaptureEvent::Selected").expect("select_inner moves the phase");
    let routed = select.find("fail_capture(").expect("select_inner routes failures");
    assert!(moved < routed, "failures after the phase moved go through fail_capture");
    for sig in ["async fn finish_screenshot(", "async fn begin_recording("] {
        let body = fn_body(&src, sig);
        assert!(
            !body.contains("CaptureEvent::Failed") && !body.contains("FAILED_EVENT"),
            "{sig} must return its error to select_inner, not end the session itself"
        );
    }
    for sig in ["pub(crate) async fn stop_inner(", "pub async fn capture_restart("] {
        assert!(
            fn_body(&src, sig).contains("fail_capture("),
            "{sig} must end a failed session through fail_capture"
        );
    }
}

/// A recorder that finishes starting after a Cancel is cancelled, never
/// left recording with no pill: it is adopted only under the phase check.
#[test]
fn a_recorder_is_adopted_only_while_the_session_waits_for_it() {
    let src = read("src/capture/commands.rs");
    let begin = fn_body(&src, "async fn begin_recording(");
    assert!(begin.contains("adopt_recorder("), "the recorder must be adopted under the phase lock");
    assert!(begin.contains("discard_recording(Some(orphan)"), "a refused recorder must be cancelled");
    // The main window stays hidden while recording: it would be filmed.
    assert!(
        !begin.contains("restore_main_window("),
        "the main window must not come back mid-recording"
    );
}

/// Camera only records the camera window itself: closing it before the
/// recorder stops ends the stream with the file still open.
#[test]
fn stop_closes_the_file_before_the_camera_goes() {
    let src = read("src/capture/commands.rs");
    let stop = fn_body(&src, "pub(crate) async fn stop_inner(");
    let stopped = stop.find("recorder.stop()").expect("stop_inner stops the recorder");
    let camera = stop.find("end_camera(").expect("stop_inner ends the camera");
    assert!(stopped < camera, "the recorder must stop before the camera window closes");
}

/// A start that could not open its overlays takes down everything it put up.
/// A recording that ends on its own (display unplugged, helper crashed) must
/// end the session as Stop does, through `stop_inner`, so the saved part is
/// delivered; the tick loop would otherwise count on over a dead recorder.
#[test]
fn a_recording_that_dies_is_stopped_and_delivered() {
    let src = read("src/capture/commands.rs");
    let tick = fn_body(&src, "fn tick_once(");
    assert!(tick.contains("take_death()"), "the tick must ask whether the recorder died");
    assert!(tick.contains("stop_inner(&app)"), "a dead recorder ends through stop_inner");
    assert!(tick.contains("return Tick::Done"), "the tick loop ends once the recorder died");
    assert!(!tick.contains("capture_stop("), "the command wrapper is not the internal path");
}

#[test]
fn a_start_that_fails_takes_its_windows_down() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "pub async fn capture_start(");
    // The overlay and the Wayland panel open through one failure arm.
    assert!(start.contains("open_capture_ui(&app, &state.capture, &areas)") && start.contains("open_panel(&app, &state.capture)"));
    let arm_start = start.find("if let Err(e) = opened {").expect("the failure arm");
    let arm = &start[arm_start..];
    let arm = &arm[..arm.find("return Err(e);").expect("the arm returns")];
    for step in [
        "end_camera(",
        "close_controls(",
        "close_overlays(",
        "drop_unused_preview(",
        "CaptureEvent::Failed",
    ] {
        assert!(arm.contains(step), "capture_start's failure arm must do {step}");
    }
    // The permission dialog asks macOS itself; asking here too put two
    // dialogs on screen at once.
    assert!(!start.contains("request_screen_capture"), "capture_start must not prompt for permission");
}

/// The share picker's pictures show every window on screen; they go to the
/// overlay that asked, not to every webview.
#[test]
fn share_pictures_go_to_the_picker_only() {
    let src = read("src/capture/commands.rs");
    let flush = fn_body(&src, "fn flush_share_art(");
    assert!(flush.contains(".emit_to("), "share pictures must be sent to one window");
    assert!(!flush.contains(".emit("), "share pictures must never be broadcast");
}

/// The pill is dragged by its body (`data-tauri-drag-region`), which needs
/// the start-dragging permission; without it the drag does nothing, silently.
#[test]
fn the_pill_may_be_dragged() {
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-controls.json")).expect("capability parses");
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(|p| p.as_str())
        .collect();
    assert!(permissions.contains(&"core:window:allow-start-dragging"), "{permissions:?}");
    assert!(
        permissions.iter().all(|p| p.starts_with("core:")),
        "core permissions only: {permissions:?}"
    );
}

/// Signing out cancels a live capture and unregisters the shortcut, before
/// the session is cleared (the cancel needs nothing from it, the delivery
/// of a capture left running would fail with no account).
#[test]
fn signing_out_ends_the_capture_and_the_shortcut() {
    let src = read("src/auth/logout.rs");
    let body = fn_body(&src, "pub async fn logout_full(");
    let ended = body.find("capture::commands::end_for_logout(").expect("logout_full ends the capture");
    let cleared = body.find("auth_logout_internal(").expect("logout_full clears the session");
    assert!(ended < cleared, "the capture ends before the session is cleared");
    let end = fn_body(&read("src/capture/commands.rs"), "pub async fn end_for_logout(");
    assert!(end.contains("cancel_inner("));
    assert!(
        end.contains("for kind in ShortcutKind::ALL") && end.contains("shortcut::apply(app, kind, None)"),
        "both shortcuts are let go at sign-out"
    );
}

/// The shortcuts toggle, decided in Rust; they no longer only emit. The
/// plugin's one handler tells the two apart by the keys pressed.
#[test]
fn the_shortcut_is_handled_in_rust() {
    let src = read("src/capture/shortcut.rs");
    let plugin = fn_body(&src, "pub fn plugin(");
    assert!(plugin.contains("kind_pressed(&registered(), shortcut)"));
    assert!(
        plugin.contains("on_shortcut_of(app, kind)"),
        "the handler must go through commands::on_shortcut_of"
    );
    let commands = read("src/capture/commands.rs");
    let on = fn_body(&commands, "pub fn on_shortcut_of(");
    for action in ["stop_inner(", "cancel_inner(", "SHORTCUT_EVENT", "show_main_window("] {
        assert!(on.contains(action), "on_shortcut_of must handle {action}");
    }
    assert!(fn_body(&commands, "pub fn on_shortcut(").contains("on_shortcut_of(app, ShortcutKind::Screenshot)"));
    assert!(fn_body(&commands, "pub fn on_record_shortcut(").contains("on_shortcut_of(app, ShortcutKind::Record)"));
}

/// Both shortcuts are registered at start-up, each with its own problem
/// line; a change refuses the other one's keys before anything is
/// registered; and `hippius --record` (a Wayland desktop's own shortcut)
/// reaches the Record shortcut's action without showing the main window.
#[test]
fn the_record_shortcut_is_wired_like_the_screenshot_one() {
    let commands = read("src/capture/commands.rs");
    let sync = fn_body(&commands, "pub async fn capture_sync_shortcut(");
    assert!(sync.contains("shortcut::load_both(") && sync.contains("for kind in ShortcutKind::ALL"));
    let set = fn_body(&commands, "pub async fn capture_set_shortcut(");
    let checked = set.find("shortcut::check_not_taken(").expect("the other one's keys are refused");
    let applied = set.find("shortcut::apply(&app, kind, next)").expect("the new keys are registered");
    let saved = set.find("shortcut::save(pool, kind, next)").expect("then saved");
    assert!(checked < applied && applied < saved);
    let main = read("src/main.rs");
    let record = main.find("crate::cli::argv_requests_record(&argv)").expect("--record is handled");
    let shown = main.find("window.unminimize()").expect("the plain second launch shows the window");
    assert!(record < shown, "--record returns before the main window is shown");
    assert!(main.contains("crate::capture::commands::on_record_shortcut(app);"));
}

/// Old capture temp folders are cleared at launch, off the start-up path.
#[test]
fn launch_reclaims_old_capture_folders() {
    let main = read("src/main.rs");
    let setup = fn_body(&main, "pub fn setup(");
    assert!(setup.contains("capture::commands::reclaim_capture_tmp_at_launch()"));
    let reclaim = fn_body(&read("src/capture/commands.rs"), "pub fn reclaim_capture_tmp_at_launch(");
    assert!(reclaim.contains("std::thread::Builder"), "the sweep must not run on the start-up thread");
}

/// Each command the capture surfaces call is registered; a missing one only
/// fails when its button is pressed.
#[test]
fn the_card_and_session_commands_are_registered() {
    let main = read("src/main.rs");
    for name in [
        "capture_refresh_windows",
        "capture_restart",
        "capture_request_permission",
        "capture_permission_status",
        "capture_reset_permission",
        "capture_relaunch_for_permission",
        "capture_preview_mint_link",
        "capture_preview_revoke_link",
        "capture_preview_manage_link",
        "capture_preview_open_insights",
        "capture_preview_reveal",
        "capture_preview_discard",
        "capture_preview_upgrade",
        "capture_limit_upgrade",
        "capture_check_recording_start",
        "capture_free_plan_notice",
        "capture_plan_status",
        "capture_plan_retry",
        "capture_launch_shortcut",
    ] {
        assert!(
            main.contains(&format!("crate::capture::commands::{name},")),
            "{name} must be registered in main.rs"
        );
    }
}

/// The menu bar's recording time is written by Rust on every phase change.
/// Every broadcast goes through `emit_phase` (the transitions, the
/// rebroadcast and the recorder's adoption), and `emit_phase` writes the
/// tray; a broadcast that skipped it left the last time beside the icon.
#[test]
fn every_phase_change_updates_the_tray() {
    let src = read("src/capture/commands.rs");
    let emit = fn_body(&src, "fn emit_phase(");
    assert!(emit.contains("show_phase_in_tray(app, event)"), "emit_phase must write the tray");
    assert_eq!(
        src.matches("STATE_CHANGED_EVENT,").count(),
        1,
        "capture_state_changed is emitted only by emit_phase"
    );
    assert!(fn_body(&src, "fn advance(").contains("emit_phase(app, e)"));
    for call in ["rebroadcast(|e| emit_phase(", "adopt_recorder(recorder, |e| emit_phase("] {
        assert!(src.contains(call), "{call} must broadcast through emit_phase");
    }
    // Posted, never waited for: it runs under the phase lock.
    let show = fn_body(&src, "fn show_phase_in_tray(");
    assert!(show.contains("run_on_main_thread"));
    assert!(show.contains("newest_for_tray("), "a late write must not bring an older time back");
    // An empty title, because `tray-icon` ignores `None` on macOS.
    let write = fn_body(&src, "fn write_tray_text(");
    assert!(write.contains("set_title(Some("), "the title is cleared with an empty string, never None");
    assert!(write.contains("set_tooltip("), "Windows reads the time from the tooltip");
}

/// A tray click during a recording brings the pill back and never reaches
/// Stop; the webview no longer decides it. (It opens the popover as well:
/// `tests/tray_popover_wiring.rs`.)
#[test]
fn the_tray_click_asks_the_capture_first() {
    let panel = read("src/tray/panel.rs");
    let click = fn_body(&panel, "fn on_left_click(");
    let ask = click.find("on_tray_click(app, signed_in)").expect("the click asks the capture");
    let open = click.find("toggle_panel(").expect("the click can open the popover");
    assert!(ask < open, "the capture is asked before the popover opens");
    assert!(
        fn_body(&panel, "pub fn toggle_tray_panel(").contains("on_left_click("),
        "the IPC form routes the same way"
    );
    let on_click = fn_body(&read("src/capture/commands.rs"), "pub fn on_tray_click(");
    assert!(on_click.contains("show_without_focus("), "the pill comes back without focus");
    assert!(!on_click.contains("stop_inner("), "a tray click never stops the recording");
    let hook = std::fs::read_to_string(format!("{}/../app/lib/hooks/useTraySync.ts", env!("CARGO_MANIFEST_DIR"))).unwrap();
    for gone in ["capture_stop", "setTitle(", "capture_state_changed"] {
        assert!(!hook.contains(gone), "useTraySync must not own the recording's tray ({gone})");
    }
}

/// The popover stopped opening: the click went to a callback the main
/// window's page registered, which a reload of that page left dead. Rust
/// listens for the click itself, and the webview only reports sign-in.
#[test]
fn the_tray_click_reaches_rust_whatever_the_webview_does() {
    let main = read("src/main.rs");
    assert!(
        main.contains(".on_tray_icon_event(|app, event| crate::tray::panel::on_tray_icon_event(app, &event))"),
        "the app must listen for tray clicks in Rust"
    );
    assert!(main.contains("tray_set_signed_in,"), "the sign-in mirror must be registered");
    let panel = read("src/tray/panel.rs");
    let handler = fn_body(&panel, "pub fn on_tray_icon_event(");
    for needle in ["MouseButton::Left", "MouseButtonState::Up", "TRAY_ID", "on_left_click("] {
        assert!(handler.contains(needle), "on_tray_icon_event must check {needle}");
    }
    let hook = std::fs::read_to_string(format!("{}/../app/lib/hooks/useTraySync.ts", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(
        !hook.contains("handleTrayClick") && !hook.contains("TrayIconEvent"),
        "the icon must not route its click through a webview callback"
    );
    assert!(!hook.contains("\"toggle_tray_panel\""), "the webview must not open the popover itself");
    assert!(hook.contains("\"tray_set_signed_in\""), "the webview reports sign-in to Rust");
    // A tray that survives a reload is replaced by a fresh one, whose menu
    // items call into the live page; Rust puts a running recording's marks
    // back on it when told of the new menu.
    assert!(hook.contains("existingTray.close()"), "a reload must rebuild the icon");
    assert!(
        fn_body(&read("src/tray/status_menu.rs"), "pub fn tray_menu_attached(").contains("restore_recording_in_tray("),
        "a rebuilt icon gets a running recording's marks back"
    );
}

/// Every phase used to rewrite the status item; now only a change does.
#[test]
fn the_tray_is_written_only_when_its_text_changes() {
    let src = read("src/capture/commands.rs");
    let show = fn_body(&src, "fn show_phase_in_tray(");
    assert!(show.contains("tray_needs_write("), "the tray is written only when its text changes");
}

/// The Screen Recording button must reach macOS's prompt again whenever TCC
/// has no entry for this build: a bare "asked once" flag outlived rebuilds
/// and `tccutil reset`, so the button opened System Settings on a list
/// without Hippius in it and the only way in was the "+" button.
#[test]
fn the_permission_button_asks_macos_whenever_it_has_no_entry() {
    let src = read("src/capture/commands.rs");
    let request = fn_body(&src, "pub async fn capture_request_permission(");
    assert!(
        request.contains("current_signature().key()"),
        "the asked flag must be keyed by the build TCC sees, not a bare flag"
    );
    let settings_arm = &request[request.find("PermissionRequest::OpenedSettings =>").expect("the Settings arm")..];
    let ask = settings_arm.find("ask_macos()").expect("the Settings arm asks macOS too");
    let open = settings_arm.find("open_permission_settings(").expect("the Settings arm opens the pane");
    assert!(ask < open, "ask macOS (re-adding a removed entry) before opening the pane");
    assert!(
        fn_body(&src, "async fn ask_macos(").contains("request_screen_capture"),
        "ask_macos must call CGRequestScreenCaptureAccess"
    );

    // The stale-entry fix resets only Hippius's own entry, then asks afresh.
    let reset = fn_body(&src, "async fn reset_permission(state: &AppState");
    let tcc = reset.find("tccutil_reset_args(").expect("the reset runs tccutil");
    let asked = reset.rfind("ask_macos()").expect("the reset asks macOS again");
    assert!(tcc < asked);
}

/// "Relaunch Hippius" records that this build was relaunched for the grant
/// before restarting; without the marker a stale entry after the relaunch
/// reads as plain "asked" and the dialog never offers the fix.
#[test]
fn the_permission_relaunch_is_remembered_then_restarts() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "pub async fn capture_relaunch_for_permission(");
    let mark = body.find("RELAUNCHED_KEY").expect("the relaunch is remembered");
    let restart = body.find("request_restart()").expect("the app restarts through Tauri");
    assert!(mark < restart, "remember the relaunch before restarting");
}

/// A window recording films one window, so a bubble on screen was left out of
/// the video without a word. The helper adds the camera window by number, and
/// Record puts the bubble inside what is filmed first.
#[test]
fn the_bubble_is_filmed_with_a_window_recording() {
    let src = read("src/capture/commands.rs");
    let begin = fn_body(&src, "async fn begin_recording(");
    assert!(
        begin.contains("camera_window: filmed_camera_window("),
        "the recording must be told the camera window's number"
    );
    let sync = fn_body(&src, "async fn sync_camera(");
    assert!(
        sync.contains("recording_bubble_frame("),
        "Record must move the bubble inside what is filmed"
    );
    // Hidden from the pill mid-recording: ordered out, keeping its number,
    // or showing it again would bring back a window the recording never saw.
    let hide = sync.find("if mid_recording").expect("a mid-recording hide arm");
    let close = sync.find("window.close()").expect("the close arm");
    assert!(hide < close && sync[hide..close].contains("window.hide()"));

    let protocol = read("src/capture/recording/protocol.rs");
    assert!(protocol.contains("pub camera_window_id: Option<u32>"));
    let swift = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(swift.contains(r#"intU32(obj["cameraWindowId"])"#), "the helper reads the camera window");
    assert!(
        swift.contains("SCContentFilter(display: screen, including: [window, camera])"),
        "a window recording with the camera films both windows"
    );
}

/// Browsers, the share link's page included, play only a file's first audio
/// track: a separate microphone track went unheard. One track, mixed.
#[test]
fn a_recording_has_one_audio_track() {
    let swift = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert_eq!(
        swift.matches("AVAssetWriterInput(mediaType: .audio").count(),
        1,
        "the helper must write exactly one audio track"
    );
    assert!(swift.contains("final class AudioMixer"));
    assert!(
        swift.contains("config.capturesAudio = options.systemAudio"),
        "system audio only when asked for"
    );
    let src = read("src/capture/commands.rs");
    assert!(fn_body(&src, "async fn begin_recording(").contains("system_audio: saved.system_audio"));
}

/// The recorder child is the app's own executable. If `main` reached the
/// builder first, every recording would open a second window, tray and
/// single-instance handler (which would hand the argv to the running app and
/// exit), so the branch must come before all of it.
#[test]
fn the_recorder_child_branches_before_the_app_boots() {
    let main = read("src/main.rs");
    let body = fn_body(&main, "fn main()");
    let branch = body.find("argv_requests_recorder(").expect("main branches into the recorder child");
    for later in ["load_env()", "init_logging()", "Builder::default()"] {
        let at = body.find(later).unwrap_or_else(|| panic!("main calls {later}"));
        assert!(branch < at, "the recorder child must branch before {later}");
    }
    assert!(body[branch..].contains("recorder_child::run("), "the branch runs the recorder child");
}

/// Windows and Linux record with this executable in recorder mode, and the
/// flag the app passes is the one `main` looks for.
#[test]
fn the_app_starts_its_recorder_with_the_flag_main_looks_for() {
    let helper = read("src/capture/recording/helper.rs");
    assert!(fn_body(&helper, "pub fn own_recorder_command(").contains("recorder_child::RECORDER_FLAG"));
    let cli = read("src/cli.rs");
    assert!(fn_body(&cli, "pub fn argv_requests_recorder<").contains("recorder_child::RECORDER_FLAG"));
    let child = read("src/capture/recorder_child/mod.rs");
    assert!(child.contains("pub const RECORDER_FLAG: &str = \"--capture-recorder\";"));
    for platform in ["src/capture/recording/windows.rs", "src/capture/recording/linux.rs"] {
        assert!(
            fn_body(&read(platform), "pub fn helper_command(").contains("own_recorder_command()"),
            "{platform} records with the app's own executable"
        );
    }
}

/// On Windows, content protection is `SetWindowDisplayAffinity`, whose
/// failure tao discards. Every overlay reads its affinity back, and a
/// session where it did not hold clears the screen before the grab, or the
/// screenshot is of the dimmed selection UI.
#[test]
fn windows_overlays_check_that_they_are_kept_out_of_the_shot() {
    let src = read("src/capture/commands.rs");
    let open = fn_body(&src, "async fn open_overlay(");
    assert!(open.contains("kept_out_of_captures(&window)"), "every overlay checks its affinity");
    assert!(open.contains("ui_in_grabs.store(true"), "a failed check is remembered for the grab");
    let check = fn_body(&src, "fn kept_out_of_captures(window: &tauri::WebviewWindow) -> bool {");
    assert!(check.contains("GetWindowDisplayAffinity") && check.contains("WDA_EXCLUDEFROMCAPTURE"));
    let start = fn_body(&src, "pub async fn capture_start(");
    assert!(
        start.contains("windows_excludes_from_capture("),
        "below Windows 10 2004 every session clears the screen first"
    );
    let finish = fn_body(&src, "async fn finish_screenshot(");
    let cleared = finish.find("clear_screen_for_grab(").expect("the screen is cleared when needed");
    let grab = finish.find("take_screenshot(").expect("finish_screenshot grabs");
    assert!(cleared < grab, "the screen is cleared before the grab");
    let take = fn_body(&src, "async fn take_screenshot(");
    let settle = take.find("settle_compositor()").expect("the compositor is settled");
    assert!(settle < take.find("capture_blocking(").unwrap(), "settled before the pixels are read");
    let clear = fn_body(&src, "async fn clear_screen_for_grab(");
    assert!(clear.contains("PREVIEW_LABEL") && clear.contains(".hide()"), "the card is hidden too");
    assert!(clear.contains("OVERLAY_LABEL_PREFIX"), "the overlays are waited out");
}

/// Windows window shots go through Windows.Graphics.Capture (xcap `wgc`):
/// GDI returns only part of a DPI-unaware app's window on a scaled monitor.
#[test]
fn windows_screenshots_use_windows_graphics_capture() {
    let manifest = read("Cargo.toml");
    assert!(
        manifest.contains(r#"xcap = { version = "0.9", features = ["wgc"] }"#),
        "xcap must be built with its wgc feature"
    );
}

/// Screenshots and recording follow the per-platform rollout, so a platform
/// still on staging is simply unsupported on beta and production.
#[test]
fn capture_follows_the_rollout_gate() {
    let src = read("src/capture/commands.rs");
    assert!(fn_body(&src, "pub fn capture_supported()").contains("rollout::allows(super::rollout::Feature::Screenshots)"));
    assert!(fn_body(&src, "pub async fn capture_start(").contains("!capture_supported()"));
    assert!(fn_body(&src, "pub fn support_now()").contains("supported: capture_supported()"));
    let recording = read("src/capture/recording/mod.rs");
    assert!(fn_body(&recording, "pub fn recording_unavailable()").contains("rollout::allows(super::rollout::Feature::Recording)"));
}

/// Camera only on a platform that cannot record says so in the recording's
/// own words before looking for the camera window (whose absence would read
/// as "try again in a moment", which never helps).
#[test]
fn camera_only_refuses_with_the_recording_line_first() {
    let src = read("src/capture/commands.rs");
    let confirm = fn_body(&src, "pub async fn capture_confirm(");
    let refusal = confirm.find("recording::recording_unavailable()").expect("checks recording first");
    let lookup = confirm.find("camera_window_id(").expect("looks for the camera");
    assert!(refusal < lookup);
}

/// The recorder owns the microphone: every phase broadcast outside choosing a
/// recording stops the bar's meter, so the meter has let go before the
/// recorder opens the device. A meter left running would keep the microphone
/// open in a second process through the whole recording.
#[test]
fn the_mic_meter_lets_go_before_the_recorder_starts() {
    let src = read("src/capture/commands.rs");
    let emit = fn_body(&src, "fn emit_phase(");
    assert!(
        emit.contains("meter_may_run(event.phase)") && emit.contains("mic_meter.stop()"),
        "emit_phase must stop the microphone meter outside choosing a recording"
    );
    let start = fn_body(&src, "pub async fn capture_mic_meter_start(");
    assert!(
        start.matches("meter_may_run(").count() >= 2 && start.contains("stop_if(generation)"),
        "a meter started while the phase moved must re-check and stop itself"
    );
    let helper = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(
        helper.contains("\"--meter\"") && helper.contains("runMeter("),
        "the helper must serve --meter"
    );
}

/// Wayland: a screenshot goes straight to the desktop's own tool (the
/// portal with `interactive = true`), so GNOME's screenshot UI is the one
/// selection step and no share dialog follows a still taken first. The
/// still's path (`frozen_shot`) stays wired but is off in `support`. The
/// session is decided by Rust's surfaces, never by the frontend checking
/// the platform.
#[test]
fn a_wayland_screenshot_goes_to_the_desktops_tool() {
    let support = read("src/capture/support.rs");
    let surfaces = fn_body(&support, "pub fn surfaces_for(");
    assert!(
        surfaces.contains("selection: if wayland { SelectionUi::SystemPicker }"),
        "Wayland screenshots are chosen in the desktop's tool"
    );
    assert!(surfaces.contains("frozen_screenshot: false,"), "no still first, on any platform");
    assert!(surfaces.contains("system_picker_note: wayland.then_some(WAYLAND_SCREENSHOT_NOTE)"));

    let src = read("src/capture/commands.rs");
    // The panel switching to a screenshot hands it to the desktop's tool
    // rather than leaving the session choosing with nothing on screen.
    let swap = fn_body(&src, "async fn swap_selection_windows(");
    let picker = swap.find("StartPlan::SystemPicker =>").expect("a switch to the desktop's tool");
    assert!(swap[picker..].contains("system_picker_screenshot(&app)"));
    let start = fn_body(&src, "pub async fn capture_start(");
    let plan = start.find("support::start_plan(").expect("capture_start asks for the plan");
    let frozen = start.find("start_without_live_overlay(&app").expect("the Wayland screenshot starts");
    let overlay = start.find("open_capture_ui(").expect("the overlay path");
    assert!(plan < frozen && frozen < overlay, "a Wayland screenshot returns before the live overlay");
    let branch = fn_body(&src, "fn start_without_live_overlay(");
    assert!(
        branch.contains("frozen_screenshot(&app)") && branch.contains("system_picker_screenshot(&app)"),
        "the still, or the desktop's tool"
    );
    assert!(
        start.find("hide_own_windows(").unwrap() < frozen,
        "the main window is gone before the still is taken"
    );

    let flow = fn_body(&src, "async fn frozen_screenshot(");
    assert!(
        flow.find("system_picker_screenshot(app)").unwrap() < flow.find("open_frozen_overlays(").unwrap(),
        "no still, the desktop's tool: the user is never stuck"
    );
    assert!(flow.contains("fail_capture("));
    let still = fn_body(&src, "async fn portal_still(");
    assert!(still.contains("linux_portal::request(false)") && still.contains("linux_portal::settle("));
    assert!(still.contains("remove_dir_all"), "the portal's file leaves no copy behind");

    // One overlay per monitor, full screen on it, with no display watch or
    // bar follow (both read X11, which on Wayland is only XWayland).
    let open = fn_body(&src, "async fn open_frozen_overlays(");
    assert!(open.find("*lock(&state.capture.frozen) = Some(frozen)").unwrap() < open.find("open_frozen_overlay(").unwrap());
    assert!(!open.contains("spawn_display_watch") && !open.contains("spawn_bar_follow"));
    let one = fn_body(&src, "async fn open_frozen_overlay(");
    assert!(one.contains("build_overlay(app, &label, display, instant)") && one.contains("fullscreen_on_monitor(&window, index)"));

    // The shot is cut from the still, a fresh one after a countdown.
    let finish = fn_body(&src, "async fn finish_screenshot(");
    assert!(finish.find("take_from_still(").unwrap() < finish.find("take_screenshot(").unwrap());
    let take = fn_body(&src, "async fn take_from_still(");
    assert!(take.find("frozen_shot::retakes(").unwrap() < take.find("portal_still()").unwrap());
    assert!(take.contains("cut_latest("));
    for ending in ["async fn fail_capture(", "pub(crate) async fn cancel_inner("] {
        assert!(
            fn_body(&src, ending).contains("lock(&state.capture.frozen).take()"),
            "{ending} drops the still"
        );
    }

    // The bar switching kind swaps the still's overlays for the panel.
    let set_mode = fn_body(&src, "pub async fn capture_set_mode(");
    assert!(set_mode.contains("support::switch_plan(") && set_mode.contains("swap_selection_windows("));
    assert!(read("src/main.rs").contains("crate::capture::commands::capture_overlay_backdrop,"));

    // The interactive tool, unchanged.
    let picked = fn_body(&src, "async fn take_with_system_picker(");
    assert!(picked.contains("linux_portal::request(true)") && picked.contains("linux_portal::settle("));
    assert!(
        picked.find("open_preview(").unwrap() < picked.find("CaptureEvent::Captured").unwrap(),
        "the card opens before the session ends, as for an overlay screenshot"
    );
    // A cancel in the desktop's tool is a cancel, not a failure.
    let flow = fn_body(&src, "async fn system_picker_screenshot(");
    assert!(flow.contains("Ok(false)") && flow.contains("CaptureEvent::Cancel"));
    assert!(flow.contains("fail_capture("), "every other ending goes through fail_capture");
}

/// Linux X11 has no content protection: every X11 session clears the
/// screen before the grab, and the overlay covers the panels so its (0, 0)
/// is the display's.
#[test]
fn linux_overlays_close_before_the_grab_and_cover_the_panels() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "pub async fn capture_start(");
    assert!(start.contains(r#"cfg!(target_os = "linux") || !super::permissions::windows_excludes_from_capture("#));
    assert!(fn_body(&src, "async fn open_overlay(").contains("cover_whole_display(&window)"));
    let linux_check = src
        .split("#[cfg(not(any(windows, target_os = \"macos\")))]\nfn kept_out_of_captures")
        .nth(1)
        .expect("a Linux kept_out_of_captures");
    assert!(
        linux_check
            .trim_start()
            .starts_with("(_window: &tauri::WebviewWindow) -> bool {\n    false")
    );
}

/// Linux capture is Linux-only and requires nothing at run time: x11rb and
/// ashpd are pure Rust, GStreamer (recording) links only libraries WebKitGTK
/// already brings, and the .deb only RECOMMENDS a portal and the plugins.
#[test]
fn linux_capture_is_linux_only_and_recommends_the_portal() {
    let manifest = read("Cargo.toml");
    let linux = manifest
        .split("[target.'cfg(target_os = \"linux\")'.dependencies]")
        .nth(1)
        .expect("a Linux-only dependency table");
    let table = linux.split("\n[").next().unwrap();
    assert!(table.contains("x11rb = ") && table.contains("ashpd = "));
    assert!(
        table.contains("gstreamer = ") && table.contains("gstreamer-app = "),
        "GStreamer is Linux-only"
    );
    assert!(
        !manifest.split("[target.").next().unwrap().contains("gstreamer"),
        "never a dependency of every OS"
    );
    assert!(table.contains("default-features = false"), "ashpd brings only the portals capture uses");
    let conf: serde_json::Value = serde_json::from_str(&read("tauri.conf.json")).unwrap();
    let recommends = conf["bundle"]["linux"]["deb"]["recommends"].as_array().expect("deb recommends");
    assert!(recommends.iter().any(|r| r == "xdg-desktop-portal"));
    let depends = conf["bundle"]["linux"]["deb"]["depends"].as_array().unwrap();
    assert!(
        !depends.iter().any(|d| d.as_str().is_some_and(|d| d.contains("portal"))),
        "a portal is recommended, never required: X11 desktops capture without one"
    );
}

/// WebView2 denies `getUserMedia` unless its host answers: the camera bubble
/// stays black and the bar's mic meter never moves on Windows. The answer is
/// given to the camera window and the overlays (the meter) only; the pill
/// and the card never open a device. The camera stays filmed (not
/// protected) and the pill stays out of the recording.
#[test]
fn only_the_camera_and_overlay_webviews_may_open_devices() {
    let src = read("src/capture/commands.rs");
    assert!(fn_body(&src, "fn open_camera_window(").contains("webview_media::allow_capture_devices(&window)"));
    assert!(fn_body(&src, "fn build_overlay(").contains("webview_media::allow_capture_devices(window)"));
    assert_eq!(
        src.matches("allow_capture_devices(").count(),
        2,
        "the device permission is given to the camera and overlay windows only"
    );
    assert!(!fn_body(&src, "fn open_controls(").contains("allow_capture_devices"));
    assert!(fn_body(&src, "fn open_camera_window(").contains(".content_protected(false)"));
    assert!(fn_body(&src, "fn open_controls(").contains("OwnWindow::Pill"));
    let media = read("src/capture/webview_media.rs");
    let gate = fn_body(&media, "pub fn allows_capture_devices(");
    assert!(gate.contains("CAMERA_LABEL") && gate.contains("OVERLAY_LABEL_PREFIX"));
    assert!(
        media.contains("COREWEBVIEW2_PERMISSION_KIND_CAMERA") && media.contains("is_app_origin(&uri)"),
        "only the camera and microphone, only for the app's own pages"
    );
}

/// The Windows recorder is the app's own executable started without a
/// console window, and Windows recording ships on every lane.
#[test]
fn windows_records_in_its_own_child_on_every_lane() {
    let windows = read("src/capture/recording/windows.rs");
    assert!(fn_body(&windows, "pub fn helper_command(").contains("own_recorder_command()"));
    assert!(fn_body(&windows, "pub fn helper_command(").contains("CREATE_NO_WINDOW"));
    use tauri_project_lib::capture::rollout::{Feature, Platform, enabled};
    use tauri_project_lib::release_channel::ReleaseChannel;
    assert!(enabled(ReleaseChannel::Staging, Platform::Windows, Feature::Recording));
    assert!(enabled(ReleaseChannel::Beta, Platform::Windows, Feature::Recording));
    assert!(enabled(ReleaseChannel::Production, Platform::Windows, Feature::Recording));
}

/// Linux records in the app's own child, waits for the user in the
/// desktop's screen-sharing dialog, and ships on every lane now that its
/// checklist passed on Ubuntu GNOME.
#[test]
fn linux_records_in_its_own_child_on_every_lane() {
    let linux = read("src/capture/recording/linux.rs");
    assert!(fn_body(&linux, "pub fn helper_command(").contains("own_recorder_command()"));
    assert!(fn_body(&linux, "pub fn start(").contains("helper::start_within("));
    assert!(fn_body(&linux, "pub fn meter_command(").contains("\"--meter\""));
    use tauri_project_lib::capture::rollout::{Feature, Platform, enabled};
    use tauri_project_lib::release_channel::ReleaseChannel;
    for platform in [Platform::LinuxX11, Platform::LinuxWayland] {
        assert!(enabled(ReleaseChannel::Staging, platform, Feature::Recording));
        assert!(enabled(ReleaseChannel::Beta, platform, Feature::Recording));
        assert!(enabled(ReleaseChannel::Production, platform, Feature::Recording), "{platform:?}");
    }
}

/// One owner per device on Linux: the recorder opens the screen and the
/// sound sources, and the camera only for camera only on Wayland (no window
/// to film there), from GStreamer's own device rather than a source written
/// by hand; the app asks for that only there, and the stage page lets go
/// of the camera whenever Rust says the recorder has it.
#[test]
fn the_linux_recorder_opens_the_camera_only_where_no_window_can_be_filmed() {
    for file in ["mod.rs", "capture.rs", "encoder.rs", "portal.rs"] {
        let src = read(&format!("src/capture/recorder_child/linux/{file}"));
        for camera in ["v4l2src", "pipewiresrc camera"] {
            assert!(!src.contains(&format!("\"{camera}")), "{file} must not write a camera source ({camera})");
        }
    }
    let session = read("src/capture/recorder_child/linux/mod.rs");
    assert!(session.contains("capture::Audio::start(") && session.contains("capture::Video::start("));
    assert_eq!(session.matches("capture::Video::start_camera(").count(), 1);
    let start = fn_body(&session, "pub fn start(");
    assert!(
        start.find("if let Some(pick) = cmd.camera.clone()").unwrap() < start.find("capture::Video::start_camera(").unwrap(),
        "the camera is opened only when the app named one"
    );
    let capture = read("src/capture/recorder_child/linux/capture.rs");
    assert!(fn_body(&capture, "fn open_camera(").contains("device.create_element(None)"));

    let commands = read("src/capture/commands.rs");
    let begin = fn_body(&commands, "async fn begin_recording(");
    assert!(begin.contains("if recorder_opens_camera(*lock(&state.capture.recording_camera))"));
    let opens = fn_body(&commands, "fn recorder_opens_camera(");
    assert!(opens.contains("CameraShape::Stage") && opens.contains("support::camera_by_recorder("));
    let camera_state = fn_body(&commands, "async fn camera_state_for(");
    assert!(camera_state.contains("recorder_owns_camera: recording && recorder_opens_camera(shape)"));
    let page = read("../app/capture-camera/page.tsx");
    assert!(
        page.contains("const live = !!camera?.shape && !camera.hidden && !handedOver && accessProblem === null;"),
        "the stage page closes its stream when the recorder has the camera"
    );
}

/// A Wayland area: the recorder answers with the monitor's picture, the
/// area is drawn on it in its own window (a selection surface every ending
/// closes), mapped onto the stream's pixels in Rust, and the window is gone
/// from the screen before the recorder crops, so the first picture never
/// shows it. The countdown and the restore token come after the area.
#[test]
fn a_wayland_area_is_drawn_on_the_streams_picture_then_cropped() {
    let commands = read("src/capture/commands.rs");
    let begin = fn_body(&commands, "async fn begin_recording(");
    let drawn = begin.find("draw_area(app, recorder, still)").expect("the area is drawn");
    assert!(begin.find("take_area_still()").unwrap() < drawn);
    assert!(drawn < begin.find("screencast_token::remember(").unwrap());
    assert!(drawn < begin.find("count_down_in_pill(").unwrap(), "the pill counts after the area");
    assert!(begin.contains("support::picks_area_after_dialog(&surfaces, selection)"));
    let draw = fn_body(&commands, "async fn draw_area(");
    let gone = draw.find("window.destroy()").expect("the window comes down");
    assert!(gone < draw.find("COMPOSITOR_SETTLE").unwrap());
    assert!(draw.find("COMPOSITOR_SETTLE").unwrap() < draw.find("recorder.crop(area)").unwrap());
    assert!(fn_body(&commands, "pub fn capture_area_choose(").contains("stream_area("));
    assert!(fn_body(&commands, "fn close_overlays(").contains("label == AREA_LABEL"));

    let label = commands
        .lines()
        .find(|l| l.contains("pub const AREA_LABEL"))
        .and_then(|l| l.split('"').nth(1))
        .expect("AREA_LABEL");
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-area.json")).expect("capability parses");
    assert_eq!(capability["windows"], serde_json::json!([label]));
    for permission in capability["permissions"].as_array().expect("permissions") {
        assert!(permission.as_str().unwrap_or_default().starts_with("core:"), "{permission}");
    }
    let shell = read("../app/components/AppShell.tsx");
    assert!(shell.contains(&format!("\"/{label}\"")), "the area page boots without the app");
    assert!(fn_body(&commands, "fn open_area_window(").contains(&format!("\"{label}.html\"")));
}

/// Wayland's recording panel: one window (the overlay page, so its
/// capability and media permission apply), no display watch (it is no
/// display's overlay), Record resolved to the desktop's dialog, and a cancel
/// in that dialog ending the session quietly.
#[test]
fn the_wayland_panel_hands_the_choice_to_the_desktop() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "pub async fn capture_start(");
    assert!(start.contains("open_panel(&app, &state.capture)"));
    assert!(start.contains("if plan != super::support::StartPlan::Panel {\n        spawn_display_watch("));
    assert!(fn_body(&src, "async fn open_panel(").contains("build_overlay(app, &label, &display, false)"));
    assert!(fn_body(&src, "pub async fn capture_confirm(").contains("support::system_picker_selection(mode)"));
    let fail = fn_body(&src, "async fn fail_capture(");
    assert!(
        fail.find("recording::cancelled_in_picker(e)").unwrap() < fail.find("FAILED_EVENT").unwrap(),
        "a cancel in the desktop's dialog is not reported as a failure"
    );
    let begin = fn_body(&src, "async fn begin_recording(");
    assert!(begin.contains("screencast_token::for_start(") && begin.contains("screencast_token::remember("));
}

/// Wayland's panel is fitted to the bar, not a fixed box: it opens at a
/// first size, the page measures the bar and any open menu and Rust sizes
/// the window in logical pixels (the page's CSS pixels at every scale). The
/// page draws no glass of its own behind the bar.
#[test]
fn the_wayland_panel_is_fitted_to_the_bar() {
    let src = read("src/capture/commands.rs");
    assert!(!src.contains("PANEL_SIZE"), "no fixed panel size");
    assert!(fn_body(&src, "async fn open_panel(").contains("support::PANEL_FIRST_SIZE"));
    let fit = fn_body(&src, "pub fn capture_panel_fit(");
    assert!(fit.contains("support::panel_window_size(width, height)"));
    assert!(
        fit.contains("tauri::LogicalSize::new(w, h)"),
        "sized in logical pixels, never scaled again"
    );
    assert!(fit.contains("CapturePhase::Selecting"), "only while a capture is being chosen");
    assert!(
        fit.contains("lock(&state.capture.frozen).is_none()"),
        "never while a frozen screenshot's full-screen overlays are up"
    );
    assert!(read("src/main.rs").contains("crate::capture::commands::capture_panel_fit,"));

    let page = read("../app/capture-overlay/page.tsx");
    assert!(
        page.contains("usePanelFit(panelRef, context?.panel === true)"),
        "only the panel is fitted"
    );
    assert!(page.contains("layout={panel ? \"panel\" : \"overlay\"}"));
    assert!(!page.contains("GLASS_PANEL"), "the panel draws no glass behind the bar");
    assert!(read("../app/lib/tauri/capture.ts").contains("invoke(\"capture_panel_fit\", { width, height })"));
}

/// The dock during a recording on Linux. X11: the main window is minimized,
/// not hidden, so it stays the dock's window (the pill and bubble skip the
/// taskbar there), and it is unminimized when the recording ends. Wayland:
/// the dock raises the pill or the bubble (GTK 3 cannot keep a Wayland
/// window out of it), so each capture window is watched for taking the
/// keyboard with the pointer elsewhere, which brings the main window and
/// counts as the user taking it back. Launching Hippius again counts too.
#[test]
fn the_linux_dock_brings_hippius_back_during_a_recording() {
    let src = read("src/capture/commands.rs");
    let hide = fn_body(&src, "async fn hide_own_windows(");
    assert!(hide.contains("own_windows::main_on_screen("));
    assert!(hide.contains("own_windows::main_away(platform)") && hide.contains("main.minimize()") && hide.contains("main.hide()"));
    let restore = fn_body(&src, "fn restore_main_window(");
    assert!(
        restore.find("main.unminimize()").unwrap() < restore.find("match plan {").unwrap(),
        "a minimized main window is unminimized before it is put back"
    );

    // Every capture window the dock can raise is watched.
    for builder in [
        "fn open_controls(",
        "fn open_preview_window(",
        "fn open_camera_window(",
        "fn bubble_controls_window(",
    ] {
        assert!(
            fn_body(&src, builder).contains("watch_capture_window_focus(&window)"),
            "{builder} is watched"
        );
    }
    let watch = fn_body(&src, "fn watch_capture_window_focus(");
    assert!(watch.contains("Platform::LinuxWayland") && watch.contains("focus_watch_gtk::watch(window)"));
    let focused = fn_body(&src, "pub(super) fn on_capture_window_focused(");
    assert!(focused.contains("own_windows::capture_window_focus_shows_main("));
    assert!(
        focused.find("bring_main_forward(&main)").unwrap() < focused.find("on_main_window_focused(app)").unwrap(),
        "the main window comes forward and the recording's end leaves it up"
    );

    let gtk = read("src/capture/focus_watch_gtk.rs");
    for signal in [
        "connect_enter_notify_event",
        "connect_leave_notify_event",
        "connect_map_event",
        "connect_focus_in_event",
    ] {
        assert!(gtk.contains(signal), "the watch follows {signal}");
    }
    assert!(
        gtk.contains("gdk::NotifyType::Inferior"),
        "moving onto the webview inside is not leaving the window"
    );
    assert!(gtk.contains("commands::on_capture_window_focused("));
    assert!(read("src/capture/mod.rs").contains("#[cfg(target_os = \"linux\")]\nmod focus_watch_gtk;"));

    let main = read("src/main.rs");
    let instance = &main[main.find("tauri_plugin_single_instance::init(").unwrap()..];
    let instance = &instance[..instance.find("deep-link://new-url").unwrap()];
    assert!(
        instance.find("window.set_focus()").unwrap() < instance.find("on_main_window_focused(app)").unwrap(),
        "opening Hippius again mid-recording keeps it up when the recording ends"
    );
}

/// WebKitGTK never offers `getUserMedia` unless media stream is on, and
/// denies what nobody answers: on Linux the camera bubble needs both. Both
/// are given to the capture windows only (the same gate as WebView2's), for
/// the app's own pages only, and only for the camera and microphone (and
/// their names); any other request keeps WebKitGTK's default.
#[test]
fn linux_webviews_open_devices_only_in_the_capture_windows() {
    let media = read("src/capture/webview_media.rs");
    let allow = fn_body(&media, "pub fn allow_capture_devices(");
    let linux = allow.split("#[cfg(target_os = \"linux\")]").nth(1).expect("a Linux arm");
    assert!(linux.trim_start().starts_with("if allows_capture_devices(window.label()) {"));
    assert!(linux.contains("webview_media_gtk::attach(&webview)"));
    let gtk = read("src/capture/webview_media_gtk.rs");
    assert!(gtk.contains("set_enable_media_stream(true)"));
    assert!(gtk.contains("downcast_ref::<UserMediaPermissionRequest>()") && gtk.contains("is::<DeviceInfoPermissionRequest>()"));
    assert!(gtk.contains("is_app_origin(&uri)") && gtk.contains("request.deny()"));
    assert!(gtk.contains("return false;"), "other requests keep WebKitGTK's default");
}

/// The bubble's page loads while the window is being built, before the
/// media stream is turned on: a page that already finished loading is
/// loaded again, or it has no `navigator.mediaDevices` for its whole life.
/// Every answer to a camera request is logged next to the page's own
/// reports.
#[test]
fn linux_reloads_a_page_that_loaded_before_the_media_stream_and_logs_its_answers() {
    let gtk = read("src/capture/webview_media_gtk.rs");
    let attach = fn_body(&gtk, "pub fn attach(");
    let on = attach.find("set_enable_media_stream(true)").expect("media stream on");
    let reload = attach.find("view.reload()").expect("a loaded page is loaded again");
    assert!(on < reload, "turn the media stream on before loading the page again");
    assert!(attach.contains("needs_reload(was_on, view.is_loading(), uri.as_deref())"));
    assert!(attach.contains("camera: allowed a request for the"));
}

/// Where PipeWire is too old for `pipewiresrc` to open a camera, the
/// PipeWire device provider is ranked NONE so WebKitGTK and the recorder
/// child open cameras with `v4l2src`. It sets an environment variable, so it
/// runs in `main` before logging (whose writer is a thread) and before the
/// builder; the recorder child returns earlier and inherits it from the app.
#[test]
fn linux_picks_the_camera_provider_before_any_thread_starts() {
    let main = read("src/main.rs");
    let body = fn_body(&main, "fn main()");
    let child = body.find("recorder_child::run(").expect("the recorder child branch");
    let apply = body
        .find("crate::capture::camera_provider::apply()")
        .expect("the provider is chosen in main");
    let logging = body.find("let _log_guard = init_logging();").expect("logging starts in main");
    let builder = body.find("Builder::default()").expect("the builder");
    assert!(child < apply && apply < logging && logging < builder);
    assert!(body.contains("camera_provider.log();"), "the decision is logged once logging is up");
    let provider = read("src/capture/camera_provider.rs");
    assert!(provider.contains("pub const RANK_VAR: &str = \"GST_PLUGIN_FEATURE_RANK\";"));
    assert!(provider.contains("pub const PROVIDER: &str = \"pipewiredeviceprovider\";"));
}

/// The camera page reports each step of opening the camera to the app log;
/// a report command that is not registered fails in a window nobody watches.
#[test]
fn the_camera_page_reports_to_the_app_log() {
    let main = read("src/main.rs");
    assert!(main.contains("crate::capture::camera_report::capture_camera_report,"));
    let ipc = read("../app/lib/tauri/capture.ts");
    assert!(ipc.contains("invoke(\"capture_camera_report\", { step, detail })"));
    let page = read("../app/capture-camera/page.tsx");
    for step in [
        "no-media-devices",
        "devices",
        "request",
        "opened",
        "playing",
        "error",
        "no-frames",
        "gave-up",
    ] {
        assert!(page.contains(&format!("report(\"{step}\"")), "the camera page reports {step}");
    }
}

/// Windows' meter is the recorder child's WASAPI client, the same program
/// and endpoint id the recording uses; the child serves `--meter` before
/// anything else and lets go of the device when stdin closes. The one-owner
/// rule above (`emit_phase` stops the meter) covers it unchanged.
#[test]
fn windows_meters_the_microphone_in_its_recorder_child() {
    let recording = read("src/capture/recording/mod.rs");
    let meter = fn_body(&recording, "pub fn meter_command(");
    assert!(meter.contains("windows::meter_command(device)"), "Windows must have a meter");
    let windows = read("src/capture/recording/windows.rs");
    let command = fn_body(&windows, "pub fn meter_command(");
    assert!(command.contains("helper_command()") && command.contains("\"--meter\""));
    let child = read("src/capture/recorder_child/mod.rs");
    let run = fn_body(&child, "pub fn run<");
    assert!(
        run.find("\"--meter\"").unwrap() < run.find("serve(std::io::stdin()").unwrap(),
        "the meter mode returns before a recording session would start"
    );
    let audio = read("src/capture/recorder_child/windows/audio.rs");
    assert!(fn_body(&audio, "pub fn run_meter(").contains("meter::serve("));
    let serve = fn_body(&read("src/capture/recorder_child/meter.rs"), "pub fn serve<");
    assert!(serve.contains("stop.store(true"), "stdin closing stops the meter");
}

/// System audio leaves Hippius's own sounds out on Windows 11: the child is
/// told the app's pid, and asks for process loopback excluding that tree
/// before falling back to the whole output.
#[test]
fn windows_system_audio_leaves_the_apps_own_tree_out() {
    let windows = read("src/capture/recording/windows.rs");
    assert!(fn_body(&windows, "pub fn helper_command(").contains("program.env(APP_PID_ENV, std::process::id()"));
    let audio = read("src/capture/recorder_child/windows/audio.rs");
    assert!(fn_body(&audio, "pub fn system(").contains("sources::system_audio_route("));
    let activate = fn_body(&audio, "fn activate_process_loopback(");
    assert!(activate.contains("PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE") && activate.contains("VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK"));
    let open = fn_body(&audio, "pub fn open(");
    assert!(
        open.contains("SystemAudioRoute::WholeOutput"),
        "a refused process loopback falls back to the whole output"
    );
    let child = read("src/capture/recorder_child/windows/mod.rs");
    assert!(
        child.contains("audio::Device::system()"),
        "the recording asks for the route, not plain loopback"
    );
}

/// A microphone unplugged mid-recording is not a death: the child says
/// `device_lost`, the helper keeps it apart from replies and deaths, and the
/// tick tells the pill in Rust's words while the recording goes on.
#[test]
fn a_lost_microphone_reaches_the_pill_without_ending_the_recording() {
    let child = read("src/capture/recorder_child/windows/mod.rs");
    assert!(fn_body(&child, "fn tell_lost(").contains("protocol::device_lost_line("));
    assert!(
        child.matches("tell_lost(out, Source::").count() == 2,
        "the microphone and system audio both tell"
    );
    let helper = read("src/capture/recording/helper.rs");
    let reader = fn_body(&helper, "fn read_events(");
    assert!(reader.contains("HelperEvent::DeviceLost") && reader.contains("shared.lost"));
    let commands = read("src/capture/commands.rs");
    let tick = fn_body(&commands, "fn tick_once(");
    assert!(tick.contains("take_lost_device()") && tick.contains("DEVICE_LOST_EVENT"));
    let lost = tick.find("DEVICE_LOST_EVENT").unwrap();
    let died = tick.find("if let Some(e) = died").unwrap();
    assert!(lost < died, "a lost device is told even on the tick that ends the recording");
    let pill = read("../app/capture-controls/page.tsx");
    assert!(
        pill.contains("DEVICE_LOST_EVENT") && pill.contains("lost.message"),
        "the pill says Rust's line"
    );
}

/// "Open Settings" under a row Windows' privacy settings block opens only
/// the camera or microphone page, decided in Rust.
#[test]
fn the_privacy_settings_button_opens_only_rusts_pages() {
    let commands = read("src/capture/commands.rs");
    let open = fn_body(&commands, "pub fn capture_open_privacy_settings(");
    assert!(open.contains("privacy::settings_uri_for(") && open.contains("open_url(uri"));
    assert!(fn_body(&commands, "pub async fn capture_overlay_context(").contains("privacy::device_privacy("));
    let bar = read("../app/capture-overlay/CaptureBar.tsx");
    assert!(bar.contains("openCapturePrivacySettings(device)"));
    assert!(!bar.contains("ms-settings:"), "the bar never names a Settings URI itself");
}

/// Windows' tray shows no title, so a recording marks the icon itself
/// (XP-15), redrawn on every write while it runs, and hands the icon back to
/// the main window when it ends.
#[test]
fn windows_marks_the_tray_icon_while_recording_and_hands_it_back() {
    let commands = read("src/capture/commands.rs");
    let show = fn_body(&commands, "fn show_phase_in_tray(");
    assert!(show.contains("TRAY_ICON_MARKS_RECORDING") && show.contains("write_tray_glyph("));
    let glyph = fn_body(&commands, "fn write_tray_glyph(");
    assert!(glyph.contains("set_icon(") && glyph.contains("TRAY_ICON_RELEASED_EVENT"));
    let hook = std::fs::read_to_string(format!("{}/../app/lib/hooks/useTraySync.ts", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(hook.contains("\"capture_tray_icon_released\""), "the main window re-applies its icon");
    assert!(commands.contains("pub const TRAY_ICON_RELEASED_EVENT: &str = \"capture_tray_icon_released\";"));
}

/// A Windows window recording films the camera bubble: the child is given
/// the bubble's window and composites it, and the bubble is moved inside
/// the recorded window at Record.
#[test]
fn a_windows_window_recording_films_the_bubble() {
    let child = read("src/capture/recorder_child/windows/mod.rs");
    assert!(child.contains("cmd.camera_window_id.map(handle_from_id)"));
    assert!(child.contains("wgc::start(target, Arc::clone(&shared), camera)"));
    let wgc = read("src/capture/recorder_child/windows/wgc.rs");
    assert!(fn_body(&wgc, "fn render(").contains("overlay::composite("));
    let bar = read("src/capture/bar.rs");
    assert!(bar.contains("pub const fn window_recording_adds_camera_on("));
    let commands = read("src/capture/commands.rs");
    // The app hands the child the bubble's window on Windows too.
    assert!(commands.contains("#[cfg(windows)]\nfn remember_camera_window_number("));
    // Record (and a mid-recording resize) place the bubble by the window's
    // frame, read in `filmed_now`.
    assert!(fn_body(&commands, "async fn recording_bubble_frame(").contains("filmed_now(app)"));
    assert!(fn_body(&commands, "async fn filmed_now(").contains("camera::window_region("));
}

/// An X11 window recording films the bubble: the app remembers the camera
/// window's XID, the child reads the window raw and draws the bubble in
/// with the same `overlay` code Windows uses; Wayland never gets an id.
#[test]
fn an_x11_window_recording_films_the_bubble() {
    let commands = read("src/capture/commands.rs");
    let remember = fn_body(&commands, "#[cfg(target_os = \"linux\")]\nfn remember_camera_window_number(");
    assert!(remember.contains("Platform::LinuxX11") && remember.contains("camera_window_number.store("));
    let child = read("src/capture/recorder_child/linux/mod.rs");
    assert!(child.contains("capture::Video::start_with_camera(source, camera, scale"));
    let capture = read("src/capture/recorder_child/linux/capture.rs");
    let compose = fn_body(&capture, "fn compose(");
    assert!(compose.contains("overlay::composite(") && compose.contains("overlay::bubble_shape("));
    assert!(compose.contains("frame::to_nv12("));
    assert!(fn_body(&capture, "pub fn start_with_camera(").contains("video_capture_bgrx("));
}

/// The recording pill's window never carries a native shadow. On a
/// transparent window AppKit and DWM draw it from the window's rectangle,
/// not the rounded pill, which framed the pill in a border; and the page's
/// own shadow must fit inside the window, or its clipped edge does the same.
#[test]
fn the_recording_pill_has_no_rectangular_shadow() {
    let src = read("src/capture/commands.rs");
    let open = fn_body(&src, "fn open_controls(");
    assert!(open.contains(".shadow(false)"), "the pill's window must not draw a native shadow");
    let page = read("../app/capture-controls/page.tsx");
    assert!(
        page.contains("${GLASS_PILL}") && !page.contains("${GLASS_BAR}"),
        "the pill uses the glass whose shadow fits its window"
    );
    let glass = read("../app/lib/capture/glass.ts");
    let pill = glass
        .split("export const GLASS_PILL")
        .nth(1)
        .expect("GLASS_PILL")
        .split(';')
        .next()
        .unwrap();
    assert!(pill.contains("shadow-[0_2px_6px"), "a shadow reaching at most 8px: {pill}");
}

/// The helper's entry point is `@main` in `HippiusCapture.swift`. A file
/// named `main.swift` is top-level code by definition, and newer Swift
/// refuses `@main` beside it; the release's helper build failed that way.
#[test]
fn the_recording_helper_has_no_main_swift() {
    assert!(
        !std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../macos/HippiusCapture/Sources/main.swift")
            .exists(),
        "macos/HippiusCapture/Sources/main.swift is back; keep @main in HippiusCapture.swift"
    );
    assert!(read("../macos/HippiusCapture/Sources/HippiusCapture.swift").contains("@main"));
}

/// Mute mid-recording writes silence in place of the microphone: the device
/// stays open and its buffers keep their timestamps, so the file's one audio
/// track runs on in step with the picture (dropping them would leave a hole
/// players close up, and the sound would drift ahead of the video). A switch
/// is the same stream reconfigured, never a new recording.
#[test]
fn a_muted_or_switched_microphone_keeps_one_continuous_track() {
    let swift = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(
        swift.contains("let gain: Float = silent ? 0 :"),
        "a muted microphone is mixed at zero gain, never skipped"
    );
    assert!(
        swift.contains("mixAudio(sampleBuffer, from: .microphone, at: placed.time, silent: microphoneMuted(at: pts))"),
        "the mute is decided by each buffer's capture time"
    );
    assert!(
        swift.contains("try await stream.updateConfiguration(configuration)"),
        "a microphone switch reconfigures the running stream"
    );
    assert_eq!(
        swift.matches("AVAssetWriterInput(mediaType: .audio").count(),
        1,
        "still exactly one audio track"
    );
}

/// The pill's microphone changes reach the recorder before the pill is told,
/// so a refused switch leaves the old microphone recording and showing; every
/// recording (a restart too) starts heard, and every ending forgets it.
#[test]
fn the_pill_changes_the_microphone_through_the_recorder_first() {
    let src = read("src/capture/commands.rs");
    let change = fn_body(&src, "async fn change_microphone(");
    let asked = change.find("with_recorder(").expect("the recorder is asked");
    let told = change.find("set_live_microphone(").expect("the pill is told");
    assert!(asked < told, "the recorder answers before the pill is told");
    assert!(change.contains(".plan("), "Rust decides whether the change applies");

    let begin = fn_body(&src, "async fn begin_recording(");
    let adopted = begin.find("adopt_recorder(").expect("the recorder is adopted");
    let reset = begin.find("LiveMicrophone::started(").expect("the microphone is reset at start");
    assert!(adopted < reset);
    assert!(fn_body(&src, "async fn end_camera(").contains("LiveMicrophone::default()"));

    let mute = fn_body(&src, "pub async fn capture_microphone_mute(");
    assert!(mute.contains("MicrophoneAction::Mute(muted)"));
    let switch = fn_body(&src, "pub async fn capture_microphone_switch(");
    assert!(switch.contains("MicrophoneAction::Switch("));
}

/// The pill's menus live in the pill's own window, which is content
/// protected (`the_controls_keep_themselves_out_of_the_recording`): the
/// window grows to hold them and shrinks back, rather than a native menu or
/// another window, which would be filmed.
#[test]
fn the_pill_menus_grow_the_protected_pill_window() {
    let src = read("src/capture/commands.rs");
    let menu = fn_body(&src, "pub async fn capture_controls_menu(");
    assert!(menu.contains("get_webview_window(CONTROLS_LABEL)"));
    assert!(menu.contains("live_controls::pill_with_menu("));
    assert!(menu.contains("live_controls::pill_without_menu("));
    // A pill shown again is placed at its own size, whatever was open.
    assert!(fn_body(&src, "fn open_controls(").contains("pill_menu).take()"));
}

/// The bar must not move while a menu opens or closes. Growing the pill's
/// window upward drew the pill at the top of the grown window for a moment
/// (the page laid out for the old size, or for the side not yet known), a
/// menu's height above where it was. On macOS the page is therefore laid
/// out once at full height and never resized: every frame change of the
/// pill goes through `set_pill_frame`, which places the page inside the
/// window (`live_controls::page_top`) in the same main-thread turn as the
/// window, with screen updates held. Elsewhere the page anchors the pill to
/// the edge that stays put (`capture_controls_menu_side`) before it asks for
/// the room.
#[test]
fn the_pill_never_moves_while_a_menu_opens_or_closes() {
    let src = read("src/capture/commands.rs");
    let menu = fn_body(&src, "pub async fn capture_controls_menu(");
    assert!(menu.contains("set_pill_frame(&window, grown, scale, Some(above))"));
    assert!(menu.contains("set_pill_frame(&window, back, scale, None)"));
    assert!(!menu.contains("set_camera_frame("), "the pill's frame is never set without its page");
    let open = fn_body(&src, "fn open_controls(");
    assert!(open.contains("set_pill_frame(&window, frame, area.scale, None)"));
    assert!(
        !open.contains("place(&window"),
        "a pill placed without its page would show the wrong slice"
    );
    let set = fn_body(&src, "fn set_pill_frame(");
    for needle in [
        "disableScreenUpdatesUntilFlush",
        "setAutoresizingMask: 0usize",
        "live_controls::page_top(menu, room)",
        "live_controls::page_height(CONTROLS_HEIGHT, room)",
        "setFrame: rect display: objc::runtime::YES animate: objc::runtime::NO",
    ] {
        assert!(set.contains(needle), "set_pill_frame lost {needle}");
    }
    let page_frame = set.find("setFrame: page_frame").expect("the page is placed");
    let window_frame = set.find("setFrame: rect").expect("the window is placed");
    assert!(page_frame < window_frame, "the page is placed before the window is drawn at its new size");
    let side = fn_body(&src, "pub fn capture_controls_menu_side(");
    assert!(side.contains("live_controls::menu_above("), "the side is the one the window will grow to");
    assert!(
        fn_body(&src, "pub async fn capture_controls_context(").contains("live_controls::fixed_menu_room("),
        "the page is told how much room it keeps"
    );

    let page = read("../app/capture-controls/page.tsx");
    let side_call = page.find("getCaptureControlsMenuSide()").expect("the page asks the side first");
    let grow = page.find("setCaptureControlsMenu(true)").expect("then the room");
    assert!(side_call < grow, "anchored before the window grows");
    assert!(
        page.contains("style={fixed ? { height: menuRoom } : undefined}"),
        "fixed room on both sides"
    );
}

/// The pill's page is taller than its window and sticks out above it, which
/// WebKit took for a title bar: its automatic content insets cut the room
/// above off the page's viewport, the pill was laid out that much lower,
/// below the window, and no recording showed its controls. `set_pill_frame`
/// turns the insets off before it places the page.
#[test]
fn the_pill_page_viewport_is_its_whole_frame() {
    let src = read("src/capture/commands.rs");
    let set = fn_body(&src, "fn set_pill_frame(");
    for needle in [
        "setObscuredContentInsets: NoInsets::default()",
        "_setAutomaticallyAdjustsContentInsets: objc::runtime::NO",
        "_setTopContentInset: 0.0f64",
    ] {
        assert!(set.contains(needle), "set_pill_frame lost {needle}");
    }
    let insets = set.find("_setAutomaticallyAdjustsContentInsets").expect("insets off");
    let page = set.find("setFrame: page_frame").expect("the page is placed");
    assert!(insets < page, "the insets are off before the page sticks out of the window");
}

/// The camera bubble's own controls mid-recording are never in the video.
/// The bubble's window is filmed, so they are a window of their own, which
/// every recorder leaves out: on macOS the helper films only the main window
/// and the bubble of Hippius's windows (`filmed_own_windows`, by window
/// number; the bubble's number is the camera window's alone) or, recording a
/// window, only that window and the bubble; on Windows the window is content
/// protected; Linux has none (`bubble_controls::supported`).
#[test]
fn the_bubble_controls_are_never_filmed() {
    let src = read("src/capture/commands.rs");
    let build = fn_body(&src, "fn bubble_controls_window(");
    assert!(build.contains("BUBBLE_CONTROLS_LABEL"));
    assert!(
        build.contains(".content_protected(super::own_windows::content_protected(") && build.contains("OwnWindow::BubbleControls"),
        "the controls' protection is own_windows' decision"
    );
    assert!(build.contains(".focused(false)") && build.contains(".accept_first_mouse(true)"));
    // Only the camera window's number is ever remembered as the bubble's.
    assert_eq!(src.matches("    remember_camera_window_number(").count(), 1);
    assert!(fn_body(&src, "fn open_camera_window(").contains("remember_camera_window_number(app, &window)"));
    assert!(
        src.contains("super::own_windows::filmed_own_windows(main_window_number(app).await, filmed_camera_window(&state.capture))"),
        "the helper films the main window and the bubble only"
    );
    assert!(!fn_body(&src, "fn filmed_camera_window(").contains("BUBBLE_CONTROLS"));
    let swift = read("../macos/HippiusCapture/Sources/HippiusCapture.swift");
    assert!(swift.contains("SCContentFilter(display: screen, excludingApplications: [app], exceptingWindows: kept)"));
    assert!(swift.contains("SCContentFilter(display: screen, including: [window, camera])"));

    // Shown from Rust's pointer watch, on the bubble only while recording,
    // and gone with the camera.
    let watch = fn_body(&src, "#[cfg(any(target_os = \"macos\", windows))]\nfn spawn_camera_hover_watch(");
    assert!(watch.contains("bubble_controls::offered(") && watch.contains("bubble_controls::shown("));
    assert!(watch.contains("bubble_controls::frame("));
    assert!(fn_body(&src, "async fn end_camera(").contains("close_bubble_controls(app)"));

    let label = src
        .lines()
        .find(|l| l.contains("pub const BUBBLE_CONTROLS_LABEL"))
        .and_then(|l| l.split('"').nth(1))
        .expect("BUBBLE_CONTROLS_LABEL is declared");
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-bubble-controls.json")).expect("capability parses");
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("windows")
        .iter()
        .filter_map(|w| w.as_str())
        .collect();
    assert_eq!(windows, vec![label]);
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(|p| p.as_str())
        .collect();
    assert!(permissions.iter().all(|p| p.starts_with("core:")), "{permissions:?}");
    assert!(read("tauri.conf.json").contains("\"capture-bubble-controls\""));

    // The same commands as the pill, so the bar, the bubble and the file agree.
    let page = read("../app/capture-bubble-controls/page.tsx");
    for call in ["setCaptureCameraSize(c.target)", "resumeCapture", "pauseCapture"] {
        assert!(page.contains(call), "the bubble's controls call {call}");
    }
    assert!(page.contains("camera.resizeFromPill"), "sizes only where Rust offers them");
    assert!(!page.contains("title="), "a native tooltip is a window of its own");
    let shell = read("../app/components/AppShell.tsx");
    assert!(shell.contains("\"/capture-bubble-controls\""), "a capture route boots provider-free");
}

/// The pill is never the key window (the app being recorded keeps the
/// keyboard), and macOS gives a webview hover only in the key window, so the
/// pill's buttons never saw the pointer and their native `title` tooltips
/// never showed. Its hover comes from Rust's pointer watch, and its tooltip is
/// a window of its own: the pill's window is only as tall as the pill. That
/// window never covers the pill and is up only while the pointer is on it (a
/// click always reaches the pill or the app under it), is never focused, and
/// is left out of the recording like the pill.
#[test]
fn the_pills_hover_comes_from_rust_and_its_tooltip_is_never_filmed_or_in_the_way() {
    let src = read("src/capture/commands.rs");
    let open = fn_body(&src, "fn open_controls(");
    assert!(open.contains("pill_hover::supported("), "no tooltips where the pill is filmed");
    assert!(open.contains("spawn_pill_hover_watch(app.clone())"), "the watch starts with the pill");
    assert!(open.contains("pill_tip_window(app)"), "the tooltip window is built with the pill");

    let watch = fn_body(&src, "#[cfg(any(target_os = \"macos\", windows))]\nfn spawn_pill_hover_watch(");
    for needle in [
        "pointer_point(",
        "pill_hover::pointer_on_row(",
        "pill_hover::pill_row(",
        "PILL_POINTER_EVENT",
        "sync_pill_tip(&app)",
    ] {
        assert!(watch.contains(needle), "the pill's watch lost {needle}");
    }
    assert!(watch.contains("close_pill_tip(&app)"), "the tooltip goes with the pill");

    let tip = fn_body(&src, "fn pill_tip_window(");
    assert!(tip.contains("PILL_TIP_LABEL"));
    assert!(
        tip.contains(".content_protected(super::own_windows::content_protected(") && tip.contains("OwnWindow::PillTip"),
        "the tooltip's protection is own_windows' decision, the pill's"
    );
    assert!(
        tip.contains(".focused(false)") && tip.contains(".focusable(false)"),
        "it never takes the keyboard"
    );
    assert!(
        tip.contains("#[cfg(target_os = \"macos\")]\n            let _ = window.set_ignore_cursor_events(true);"),
        "clicks go through it on macOS (it never covers the pill anywhere: pill_hover::tip_frame)"
    );
    assert!(fn_body(&src, "fn close_controls(").contains("close_pill_tip(app)"));
    assert!(fn_body(&src, "fn hide_controls(").contains("hide_pill_tip(app)"));

    let sync = fn_body(&src, "fn sync_pill_tip(");
    for needle in [
        "pill_hover::tip_allowed(",
        "pill_hover::tip_frame(",
        "pill_hover::anchor_in_tip(",
        "PILL_TIP_EVENT",
    ] {
        assert!(sync.contains(needle), "the tooltip's sync lost {needle}");
    }
    // Placing and showing wait on the main thread: never under the lock a
    // main-thread command (`capture_pill_tip_now`) takes too.
    let decided = sync.find("let (first, needs_placing, tell) = {").expect("decided under the lock");
    let placed = sync.find("place(&window, frame, scale)").expect("placed");
    let shown = sync.find("show_pill_tip(&window)").expect("shown");
    assert!(
        fn_body(&src, "fn show_pill_tip(").contains("show_without_focus(window)"),
        "macOS: never key, never activates"
    );
    assert!(decided < placed && placed < shown);

    let main = read("src/main.rs");
    for command in ["capture_pill_tip,", "capture_pill_tip_now,"] {
        assert!(main.contains(&format!("crate::capture::commands::{command}")), "{command} is registered");
    }
    let label = src
        .lines()
        .find(|l| l.contains("pub const PILL_TIP_LABEL"))
        .and_then(|l| l.split('"').nth(1))
        .expect("PILL_TIP_LABEL is declared");
    let capability: serde_json::Value = serde_json::from_str(&read("capabilities/capture-pill-tip.json")).expect("capability parses");
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("windows")
        .iter()
        .filter_map(|w| w.as_str())
        .collect();
    assert_eq!(windows, vec![label]);
    assert!(
        capability["permissions"]
            .as_array()
            .expect("permissions")
            .iter()
            .filter_map(|p| p.as_str())
            .all(|p| p.starts_with("core:") && p != "core:window:allow-start-dragging"),
        "core permissions only, and it is never dragged"
    );
    assert!(read("tauri.conf.json").contains(&format!("\"{label}\"")));
    assert!(
        read("../app/components/AppShell.tsx").contains(&format!("\"/{label}\"")),
        "a capture route boots provider-free"
    );

    // The event names the two sides use agree.
    let ipc = read("../app/lib/tauri/capture.ts");
    for (name, value) in [
        ("PILL_POINTER_EVENT", "capture_pill_pointer"),
        ("PILL_TIP_EVENT", "capture_pill_tip"),
        ("BUBBLE_CONTROLS_POINTER_EVENT", "capture_bubble_controls_pointer"),
    ] {
        assert!(src.contains(&format!("pub const {name}: &str = \"{value}\";")), "Rust's {name}");
        assert!(ipc.contains(&format!("export const {name} = \"{value}\";")), "the frontend's {name}");
    }

    // No native tooltip on the pill, so two never show; the page finds the
    // button under Rust's point and asks for the custom one.
    let pill = read("../app/capture-controls/page.tsx");
    assert!(!pill.contains("title="), "a native title never shows on a window that is not key");
    assert!(!pill.contains("<title>"), "nor an SVG's");
    assert!(pill.contains("usePillTips(tips, rowRef)"));
    let tips = read("../app/capture-controls/pillTips.ts");
    assert!(tips.contains("PILL_POINTER_EVENT") && tips.contains("markedAt(") && tips.contains("setCapturePillTip("));
    let page = read("../app/capture-pill-tip/page.tsx");
    assert!(
        page.contains("placeTooltip(") && page.contains("TIP_BOX"),
        "the bar's tooltip, placed the bar's way"
    );
}

/// Dragging the card's picture drops the capture's FILE into another app:
/// the webview's own drag never starts (it handed over the picture's `data:`
/// URL, a huge string of text in a chat app), and a press that moves past
/// the threshold asks Rust for the system's file drag of the card's own
/// file while the button is still down. The page never names a path, and
/// the card holds itself up until Rust says the drag is over.
#[test]
fn the_cards_picture_is_dragged_out_as_the_file() {
    let src = read("src/capture/commands.rs");
    let command = fn_body(&src, "pub fn capture_preview_start_drag(");
    assert!(command.contains("c.actions.drag_out"), "only when the card offers it");
    assert!(command.contains("drag_out::file_to_drag(card.placed_path.as_ref(), &card.file_path)"));
    assert!(command.contains("PREVIEW_DRAG_ENDED_EVENT"), "the card is told when the drag is over");
    assert!(!command.contains("path: String"), "the page never names the file");
    let main = read("src/main.rs");
    assert!(main.contains("crate::capture::commands::capture_preview_start_drag,"));

    let card = read("../app/capture-preview/page.tsx");
    assert!(card.contains("onDragStart={noWebviewDrag}"), "the webview's data: URL drag is cancelled");
    assert!(card.contains("const noWebviewDrag = (e: DragEvent) => e.preventDefault();"));
    assert!(card.contains("draggable={false}"), "nor does the picture start one");
    assert!(card.contains("onPointerMove={pressMove}"), "the drag starts from the press");
    let handler = &card[card.find("const pressMove = ").expect("the drag handler")..];
    let held = handler.find("(e.buttons & 1) === 0").expect("only while the button is down");
    let moved = handler.find("DRAG_THRESHOLD_PX").expect("only past the threshold");
    let gated = handler.find("if (!actions.dragOut) return;").expect("only when the card offers it");
    let native = handler.find("startCapturePreviewDrag()").expect("Rust starts the file drag");
    assert!(held < moved && moved < gated && gated < native, "a held press that moved, then Rust");
    assert!(card.contains("\"capture_preview_drag_ended\""), "the hold ends with Rust's event");
}

/// The bubble's controls and the preview card are never key either: which
/// button the pointer is on comes from Rust there too, never from the
/// webview's own hover, and neither carries a native `title`.
#[test]
fn the_bubble_controls_and_the_card_find_hover_from_rusts_pointer() {
    let src = read("src/capture/commands.rs");
    let watch = fn_body(&src, "#[cfg(any(target_os = \"macos\", windows))]\nfn spawn_camera_hover_watch(");
    assert!(watch.contains("BUBBLE_CONTROLS_POINTER_EVENT") && watch.contains("pill_hover::pointer_in("));
    let controls = read("../app/capture-bubble-controls/page.tsx");
    assert!(controls.contains("BUBBLE_CONTROLS_POINTER_EVENT") && controls.contains("markedAt("));
    assert!(!controls.contains("onMouseEnter"), "hover never reaches a window that is not key");

    let card = read("../app/capture-preview/page.tsx");
    assert!(card.contains("getCapturePreviewPointer()") && card.contains("markedAt("));
    assert!(card.contains("if (!up) return;"), "the card asks where the pointer is whenever it is up");
    assert!(!card.contains("title="), "a native title never shows on the card");
}

/// The bubble's size changes mid-recording by moving its window inside what
/// is filmed, so the camera in the file follows; the camera only stage is
/// never resized (it is the recording).
#[test]
fn a_bubble_resized_mid_recording_stays_in_the_video() {
    let src = read("src/capture/commands.rs");
    let set_size = fn_body(&src, "pub async fn capture_camera_set_size(");
    let live = set_size.find("live_controls::is_live(").expect("a mid-recording branch");
    let resize = set_size.find("resize_bubble_while_recording(").expect("resized while recording");
    assert!(live < resize);
    assert!(set_size[live..resize].contains("Some(CameraShape::Bubble)"), "only a bubble");
    let body = fn_body(&src, "async fn resize_bubble_while_recording(");
    assert!(body.contains("filmed_now(app)"), "sized inside what is filmed");
    assert!(body.contains("camera::resized_while_recording("));
}

/// A camera switched from the pill goes through the camera window (the only
/// page that may call `getUserMedia`), never the recorder, and is refused
/// where the recorder holds the camera itself.
#[test]
fn a_camera_switched_mid_recording_goes_through_the_camera_window() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "pub async fn capture_camera_switch(");
    assert!(body.contains("live_controls::camera_switch("));
    assert!(body.contains("recorder_opens_camera("));
    assert!(body.contains("sync_camera(&app)"), "the camera page is told the new device");
    assert!(!body.contains("with_recorder("), "the recorder never opens the bubble's camera");
}

/// The pill's camera menu (the bubble's sizes, another camera) is offered
/// only while the recording runs, so the camera state is sent again once the
/// recorder is adopted. The last one before that was sent at Record, while
/// still `Capturing`, and offered nothing: the pill had no camera menu at all.
#[test]
fn the_pill_hears_the_camera_state_once_the_recording_runs() {
    let src = read("src/capture/commands.rs");
    let begin = fn_body(&src, "async fn begin_recording(");
    let adopted = begin.find("adopt_recorder(").expect("the recorder is adopted");
    let announced = begin.find("announce_camera(app)").expect("the camera state is sent once recording");
    assert!(adopted < announced, "sent after the phase is Recording");
    let announce = fn_body(&src, "async fn announce_camera(");
    assert!(announce.contains("CAMERA_STATE_EVENT"));
    assert!(fn_body(&src, "async fn current_camera_state(").contains("camera_state_for("));
}

/// Linux's recording tray menu (Stop, Pause, Show recording controls) is
/// answered by ONE app-wide listener, added at start-up before any
/// recording's menu exists, and every click goes through the phase-aware
/// route to the same commands the pill uses. Two listeners would run each
/// click twice; none would leave the items doing nothing.
#[test]
fn the_linux_recording_menu_reaches_the_session() {
    let main = read("src/main.rs");
    let setup = fn_body(&main, "pub fn setup(");
    assert!(
        setup.contains("crate::capture::commands::listen_to_recording_menu(app.handle())"),
        "the recording menu's listener is added at start-up"
    );
    let src = read("src/capture/commands.rs");
    assert_eq!(src.matches(".on_menu_event(").count(), 1, "one menu listener for the recording's items");
    let listener = fn_body(&src, "pub fn listen_to_recording_menu(");
    assert!(listener.contains("Once") && listener.contains("on_recording_menu_item("));
    let item = fn_body(&src, "fn on_recording_menu_item(");
    assert!(item.contains("effect_for(action, phase)"), "clicks are read against the phase now");
    for call in ["stop_inner(&app)", "capture_pause(app)", "capture_resume(app)", "bring_controls_back("] {
        assert!(item.contains(call), "the tray menu uses {call}");
    }
    assert!(
        fn_body(&src, "fn write_tray_menu(").contains("listen_to_recording_menu(app)"),
        "a menu is never put up without its listener"
    );
}

/// Wayland: the drawn area is remembered for the next one, and the pill is
/// moved outside it before the recording's first cropped picture.
#[test]
fn a_wayland_area_is_remembered_and_keeps_the_pill_out() {
    let src = read("src/capture/commands.rs");
    let draw = fn_body(&src, "async fn draw_area(");
    assert!(draw.contains("initial_area(remembered, stream)"));
    assert!(draw.contains("bar::remember_area(pool, super::area_pick::REMEMBERED_AREA_ID"));
    let placed = draw.find("place_pill_clear_of_stream_area(").expect("the pill is placed");
    let cropped = draw.find("recorder.crop(area)").expect("the recorder crops");
    assert!(placed < cropped, "the pill moves before the first cropped picture");
}

/// The shortcut is the one-step area screenshot: Rust's press asks the main
/// window for `instant`, `capture_start` lets `capture::instant` decide what
/// that is here, and the session's flag reaches every overlay (no bar, no
/// remembered area, no timer). The bar's last mode is not moved by it.
#[test]
fn the_shortcut_starts_the_instant_area_screenshot() {
    let src = read("src/capture/commands.rs");
    let on = fn_body(&src, "pub fn on_shortcut_of(");
    assert!(on.contains("kind.start()"), "the press says what to start");
    let kinds = fn_body(&read("src/capture/shortcut.rs"), "pub const fn start(");
    assert!(kinds.contains("Self::Screenshot => ShortcutStart::PRESSED"));
    let start = fn_body(&src, "pub async fn capture_start(");
    assert!(start.contains("instant::start_choice("), "Rust decides what an instant start is");
    assert!(start.contains("state.capture.instant.store(choice.instant"));
    assert!(
        start.contains("if choice.remember"),
        "an instant shot is not remembered as the bar's last mode"
    );
    let ui = fn_body(&src, "async fn open_capture_ui(");
    assert!(ui.contains("if instant {\n        None"), "nothing is drawn in advance");
    assert!(ui.contains("open_overlay(app, display, Some(display.id) == host, instant)"));
    let context = fn_body(&src, "pub async fn capture_overlay_context(");
    assert!(context.contains("instant::countdown_secs(") && context.contains("instant,"));
    let mode = fn_body(&src, "pub async fn capture_set_mode(");
    assert!(mode.contains("instant::remembers_mode_switch("));
    // The overlay page takes the shot when the drag ends and draws no bar.
    let page = read("../app/capture-overlay/page.tsx");
    assert!(page.contains("submitSelection({ target: \"area\", displayId, rect: created })"));
    assert!(page.contains("context.hostsBar && !counting && !instant &&"));
    // The main window passes Rust's payload on as is.
    let host = read("../app/components/capture/CaptureHost.tsx");
    assert!(host.contains("onTauriEvent<CaptureShortcutStart>(\"capture_shortcut_pressed\""));
}

/// Hippius stays reachable during a recording (macOS): the Dock's reopen is
/// no longer dropped because the pill is a visible window, Cmd+Tab (only
/// "did become active") brings the hidden main window, and once the user has
/// it the recording's end leaves it alone.
#[test]
fn hippius_can_be_opened_during_a_recording() {
    let main = read("src/main.rs");
    assert!(main.contains("tauri::RunEvent::Reopen { .. } => {"));
    assert!(main.contains("crate::capture::commands::on_app_reopen(app_handle)"));
    assert!(!main.contains("if has_visible_windows"), "a visible pill must not swallow the Dock click");
    assert!(main.contains("crate::capture::activation::watch(app.handle())"));
    assert!(main.contains("crate::capture::commands::on_main_window_focused(window.app_handle())"));

    let src = read("src/capture/commands.rs");
    assert!(fn_body(&src, "pub fn on_app_reopen(").contains("own_windows::reopen_shows_main("));
    let activated = fn_body(&src, "pub fn on_app_activated(");
    assert!(activated.contains("own_windows::activation_shows_main(") && activated.contains("activation::mouse_down()"));
    let focused = fn_body(&src, "pub fn on_main_window_focused(");
    for forget in ["restore_main.store(false", "main_was_focused.store(false", "previous_app).take()"] {
        assert!(focused.contains(forget), "taking the main window back forgets {forget}");
    }

    let watch = read("src/capture/activation.rs");
    assert!(watch.contains("NSApplicationDidBecomeActiveNotification"));
    assert!(watch.contains("pressedMouseButtons"));
}

/// A Drive file only on the server is edited too: downloaded the viewer's
/// way, saved back by upload, and never written into the preview cache.
#[test]
fn the_editor_opens_and_saves_a_server_only_file() {
    let editor = read("src/capture/editor.rs");
    let open_file = fn_body(&editor, "pub async fn capture_editor_open_file(");
    assert!(
        open_file.contains("open_remote_file("),
        "a server-only file opens through the remote path"
    );
    let remote = fn_body(&editor, "async fn open_remote_file(");
    assert!(remote.contains("is_member"), "a drive shared with this account is refused");
    assert!(remote.contains("cache_remote_file("), "downloaded the way the viewer downloads it");
    assert!(remote.contains("SaveTarget::Remote"), "saved back by upload");
    assert!(
        remote.contains("temp: PathBuf::new()"),
        "a save must not write the edit into the preview cache"
    );
}

/// The screenshot editor: a layer of the main window, never a window of its
/// own (no capability, no route, no window builder), opened by Rust telling
/// the main window after bringing it forward; every command registered; a
/// replace that writes the picture BEFORE the link is replaced, revokes the
/// old link, and goes through the existing upload and share paths; and a
/// copy that never writes over the original.
#[test]
fn the_screenshot_editor_is_wired_end_to_end() {
    let editor = read("src/capture/editor.rs");
    assert!(
        !std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("capabilities/capture-editor.json")
            .exists(),
        "the editor has no window, so no capability of its own"
    );
    let conf = read("tauri.conf.json");
    assert!(!conf.contains("\"capture-editor\""), "no editor window capability is enabled");
    let shell = read("../app/components/AppShell.tsx");
    assert!(!shell.contains("/capture-editor"), "no editor route boots without the app");
    assert!(!editor.contains("WebviewWindowBuilder"), "the editor opens in the main window");

    let open = fn_body(&editor, "fn open_with(");
    assert!(open.contains("show_in_main_window("));
    let show = fn_body(&editor, "fn show_in_main_window(");
    assert!(show.contains("hide_tray_panel("), "the popover never sits over the editor");
    assert!(show.contains("show_main_window(app)"), "the main window comes forward");
    assert!(show.contains("emit_to(super::commands::MAIN_WINDOW_LABEL, OPEN_EVENT"));
    let refuse = fn_body(&editor, "fn refuse_if_open(");
    assert!(refuse.contains("show_in_main_window("), "an open editor is brought back, not replaced");
    // The main window listens for it, in the signed-in layout.
    let host = read("../app/components/capture/editor/ScreenshotEditorHost.tsx");
    assert!(host.contains("EDITOR_OPEN_EVENT"));
    let ipc = read("../app/lib/tauri/captureEditor.ts");
    let open_event = editor
        .lines()
        .find(|l| l.contains("pub const OPEN_EVENT"))
        .and_then(|l| l.split('"').nth(1))
        .expect("OPEN_EVENT");
    assert!(
        ipc.contains(&format!("EDITOR_OPEN_EVENT = \"{open_event}\"")),
        "one event name on both sides"
    );
    assert!(read("../app/(pages)/layout.tsx").contains("<ScreenshotEditorHost />"));

    let main = read("src/main.rs");
    for name in [
        "capture_preview_edit",
        "capture_editor_open_file",
        "capture_editor_context",
        "capture_editor_image",
        "capture_editor_save",
        "capture_editor_copy",
        "capture_editor_close",
        "capture_editor_save_preference",
        "capture_editor_set_save_preference",
        "capture_editor_copy_saved_link",
        "capture_annotate_latest",
        "capture_annotate_open_latest",
        "capture_annotate_pick",
    ] {
        assert!(main.contains(&format!("crate::capture::editor::{name},")), "{name} must be registered");
    }

    let save = fn_body(&editor, "pub async fn capture_editor_save(");
    assert!(save.contains("requested_mode("), "a save in a drive names copy or replace");
    let copy_branch = save.find("save_copy(").expect("save as a copy");
    let written = save.find("write_edited(").expect("the picture is written");
    let replaced = save.find("replace_link(").expect("the link is replaced");
    assert!(copy_branch < written, "a copy returns before anything is written over the original");
    assert!(written < replaced, "a new link is made from the EDITED file");
    assert!(save.contains("session_for(&state, &request)"), "a save names its session");
    let copy = fn_body(&editor, "async fn save_copy(");
    assert!(copy.contains("write_beside("), "a copy is a new file beside the original");
    assert!(!copy.contains("replace_atomically(") && !copy.contains("replace_link("));
    let beside = fn_body(&editor, "pub fn write_beside(");
    assert!(beside.contains("persist_noclobber("), "a copy never overwrites a file");
    let write = fn_body(&editor, "async fn write_edited(");
    assert!(write.contains("replace_atomically("));
    assert!(
        write.contains("upload_files_to_remote_folder_inner("),
        "a remote capture reuses the remote upload"
    );
    assert!(write.contains("nudge_sync("), "a synced capture is uploaded by the engine");
    assert!(fn_body(&editor, "fn nudge_sync(").contains("trigger_sync_now("));
    let link = fn_body(&editor, "async fn replace_link(");
    assert!(link.contains("super::deliver::mint("), "the capture's own share path");
    assert!(link.contains("hcfs_revoke_share("), "the old link is revoked");
    let copy_link = fn_body(&editor, "pub async fn capture_editor_copy_saved_link(");
    assert!(copy_link.contains("quick_link::copy_file_share_link("), "the tray's quick-link path");

    // The tray's Annotate: Rust shows the dialog and reads only its answer,
    // so no IPC names a path to read.
    let pick_cmd = editor
        .split("pub async fn capture_annotate_pick(")
        .nth(1)
        .and_then(|rest| rest.split(')').next())
        .expect("capture_annotate_pick");
    assert!(
        !pick_cmd.contains("String") && !pick_cmd.contains("Path"),
        "the picker takes no path: {pick_cmd}"
    );
    let pick = fn_body(&editor, "async fn pick_and_open(");
    assert!(pick.contains(".pick_file("), "the file comes from the system dialog");
    let picked = fn_body(&editor, "async fn open_picked(");
    assert!(picked.contains("locate_in_drives("), "a file in a drive is edited in place");
    assert!(picked.contains("capture_editor_open_file("), "through Drive's own checks");
    assert!(picked.contains("SaveTarget::NewCapture"), "anything else is saved as a new screenshot");
    let new_shot = save.find("save_as_new_capture(").expect("a picked picture's save");
    assert!(new_shot < written, "a picked file is never the one written");
    let copy = fn_body(&editor, "async fn save_as_new_capture(");
    assert!(copy.contains("fresh_capture_dir("), "the copy is a capture of its own");
    assert!(copy.contains("deliver_as_new_screenshot("), "delivered like a fresh capture");
    let commands = read("src/capture/commands.rs");
    let deliver = fn_body(&commands, "pub(super) async fn deliver_as_new_screenshot(");
    assert!(deliver.contains("open_preview(") && deliver.contains("deliver_and_announce("));
}

/// Every `.rs` file under `dir` (relative to the crate), recursively.
fn rust_files(dir: &str) -> Vec<(String, String)> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(dir);
    let mut pending = vec![root];
    let mut found = Vec::new();
    while let Some(dir) = pending.pop() {
        for entry in std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("read {}: {e}", dir.display())) {
            let path = entry.expect("a directory entry").path();
            if path.is_dir() {
                pending.push(path);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
                found.push((path.display().to_string(), src));
            }
        }
    }
    found
}

/// The mutexes `stmt` locks with the capture code's `lock(&…)`, by field.
fn locked_fields(stmt: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut rest = stmt;
    while let Some(at) = rest.find("lock(&") {
        let before = rest[..at].chars().last();
        rest = &rest[at + "lock(&".len()..];
        // `lock(` itself, not `unlock(`, `try_lock(` or `clock(`.
        if before.is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let path: String = rest
            .trim_start()
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '.')
            .collect();
        if let Some(field) = path.rsplit('.').next().filter(|f| !f.is_empty()) {
            fields.push(field.to_string());
        }
    }
    fields
}

/// A `std::sync::Mutex` locked twice in one statement waits on its own
/// guard, which lives to the end of the statement: that thread never wakes,
/// and every later lock of that mutex waits too. `camera_state_for` once did
/// this with the recording's camera, so every capture hung at Record (no
/// pill, no bubble, the bar gone, only Escape) while each unit test passed.
#[test]
fn no_capture_statement_locks_the_same_mutex_twice() {
    for (path, src) in rust_files("src/capture") {
        let code: String = src.lines().map(|l| l.split("//").next().unwrap_or("")).collect::<Vec<_>>().join("\n");
        for stmt in code.split([';', '{', '}']) {
            let fields = locked_fields(stmt);
            for (i, field) in fields.iter().enumerate() {
                assert!(
                    !fields[i + 1..].contains(field),
                    "{path}: `{field}` is locked twice in one statement, which deadlocks: {}",
                    stmt.split_whitespace().collect::<Vec<_>>().join(" ")
                );
            }
        }
    }
}

/// The scan above finds the statement that hung every capture.
#[test]
fn the_double_lock_scan_finds_a_double_lock() {
    let hung = "let (a, b) = controls(phase, *lock(&state.capture.recording_camera), hidden, opens(*lock(&state.capture.recording_camera)))";
    assert_eq!(locked_fields(hung), ["recording_camera", "recording_camera"]);
    assert_eq!(locked_fields("let camera = *lock(&self.recording_camera)"), ["recording_camera"]);
    assert!(locked_fields("guard.try_lock(&x); unlock(&y)").is_empty());
}

/// The bar follows the pointer to another display while the user chooses,
/// as macOS's own capture bar does. Each part fails without an error: a
/// follow never spawned leaves the bar on the display the capture started
/// on; one that outlives the choosing keeps reading the pointer for nothing;
/// a move that does not rebroadcast changes Rust's mind but no overlay's;
/// and a bar that is not held moves away mid-countdown.
#[test]
fn the_bar_follows_the_pointer_to_another_display() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "pub async fn capture_start(");
    assert!(
        start.contains("spawn_display_watch(app.clone());\n        spawn_bar_follow(app.clone());"),
        "the follow runs beside the display watch, never for the Wayland panel"
    );
    let follow = fn_body(&src, "fn spawn_bar_follow(");
    assert!(
        follow.contains("CapturePhase::Selecting { .. }") && follow.contains("break;"),
        "the follow ends with the choosing"
    );
    assert!(
        follow.contains("bar::bar_follow(") && follow.contains("bar_held"),
        "the move is bar::bar_follow's decision, and a held bar stays"
    );
    let moved = fn_body(&src, "fn move_bar(");
    assert!(
        moved.contains("rebroadcast(") && moved.contains("overlay_panel::make_key(&overlay)"),
        "the overlays hear the move, and the keyboard goes with the bar"
    );
    assert!(
        fn_body(&src, "async fn open_capture_ui(").contains("bar_held.store(false"),
        "a hold from an earlier capture does not pin this one's bar"
    );
    let main = read("src/main.rs");
    assert!(main.contains("crate::capture::commands::capture_hold_bar,"));
    let page = read("../app/capture-overlay/page.tsx");
    assert!(page.contains("holdCaptureBar(holdsBar)"), "the bar's overlay holds the bar");
}

/// GNOME's Wayland session ignores a Wayland client's keep-above, so the
/// pill and the bubble fell behind other windows and the camera went
/// missing from the recording. XWayland, which Mutter keeps above, is only
/// used when `HIPPIUS_XWAYLAND` asks for it (native Wayland by default:
/// XWayland drew the area overlay at the wrong size on scaled displays). It
/// is decided before GTK starts (after the
/// recorder child, which opens no window), and through GDK's allowed
/// backends, never `GDK_BACKEND`, which every program the app starts would
/// inherit. XWayland comes first and Wayland after it, so the app still
/// opens where XWayland cannot.
#[test]
fn gnome_wayland_connects_through_xwayland_before_gtk_starts() {
    let main = read("src/main.rs");
    let body = fn_body(&main, "fn main()");
    let chosen = body.find("display_backend::apply()").expect("main chooses the display backend");
    let recorder = body.find("argv_requests_recorder(").expect("recorder branch");
    let builder = body.find("Builder::default()").expect("builder");
    assert!(recorder < chosen, "the recorder child opens no window and needs no backend");
    assert!(chosen < builder, "GDK reads its allowed backends only before GTK starts");

    let module = read("src/utils/display_backend.rs");
    let apply = fn_body(&module, "pub fn apply() -> Choice {");
    assert!(apply.contains("choose(&SessionEnv"), "apply asks the pure decision");
    assert!(
        fn_body(&module, "pub fn choose(").contains("if !truthy(env.xwayland_opt_in)"),
        "native Wayland unless XWayland is asked for"
    );
    assert!(apply.contains("set_allowed_backends(XWAYLAND_FIRST)"));
    assert!(module.contains("pub const XWAYLAND_FIRST: &str = \"x11,wayland\";"));
    for forbidden in ["set_var(", "remove_var("] {
        assert!(
            !module.contains(forbidden),
            "the backend choice must not change the environment ({forbidden})"
        );
    }
}

/// An XWayland client on a Wayland session is still on Wayland: its X
/// connection sees only XWayland windows, so screenshots, recording and the
/// shortcut must keep using the portals. The session is read from
/// `XDG_SESSION_TYPE` / `WAYLAND_DISPLAY` alone, which the backend choice
/// never touches, and never from GDK's display or `GDK_BACKEND`.
#[test]
fn an_xwayland_client_keeps_the_wayland_capture_paths() {
    let rollout = read("src/capture/rollout.rs");
    let current = fn_body(&rollout, "pub fn current_platform() -> Platform {");
    assert!(current.contains("\"XDG_SESSION_TYPE\"") && current.contains("\"WAYLAND_DISPLAY\""));
    for not_read in ["GDK_BACKEND", "\"DISPLAY\"", "gdk::", "Display::default"] {
        assert!(!current.contains(not_read), "the session must not follow the GDK backend ({not_read})");
    }
    let module = read("src/utils/display_backend.rs");
    assert!(
        fn_body(&module, "pub fn choose(").contains("rollout::linux_platform("),
        "the backend choice and the capture paths agree on what Wayland is"
    );
}

/// The pill and the bubble ask to stay on top; under XWayland that request
/// is what Mutter honours.
#[test]
fn the_pill_and_the_bubble_ask_to_stay_on_top() {
    let src = read("src/capture/commands.rs");
    for builder in ["fn open_controls(", "fn open_camera_window("] {
        assert!(fn_body(&src, builder).contains(".always_on_top(true)"), "{builder}");
    }
}

/// The Free plan's length limit is decided from the plan when a recording
/// starts, set before the recording is adopted (so its first phase already
/// carries it), and enforced by the tick through the same `stop_inner` Stop
/// uses, so the file is saved and delivered as usual. Each link fails
/// silently: a recording that is never capped, or one that is cut without
/// being saved.
#[test]
fn the_free_recording_limit_is_decided_at_start_and_stops_like_stop() {
    let src = read("src/capture/commands.rs");
    let begin = fn_body(&src, "async fn begin_recording(");
    assert!(
        fn_body(&src, "fn prefetch_tier(").contains("allowance::recording_tier("),
        "the session's read reads the tier"
    );
    assert!(
        fn_body(&src, "async fn capture_tier(").contains("allowance::session_tier("),
        "a capture takes the session's read, or reads it when there is none"
    );
    let lookup = begin.find("capture_tier(app).await?").expect("the tier is read as the recording starts");
    let set = begin
        .find("set_recording_limit(tier.max_recording())")
        .expect("the limit comes from the tier");
    let adopt = begin.find("adopt_recorder(").expect("the recorder is adopted");
    assert!(lookup < set && set < adopt, "the limit is set before the recording is adopted");

    let tick = fn_body(&src, "fn tick_once(");
    let at_limit = tick.find("at_recording_limit(elapsed)").expect("each tick checks the limit");
    let after = &tick[at_limit..];
    let branch = &after[..after.find("return Tick::Done").expect("the loop ends")];
    assert!(branch.contains("stopped_at_limit.store(true") && branch.contains("stop_inner(&app)"));

    let stop = fn_body(&src, "pub(crate) async fn stop_inner(");
    assert!(stop.contains("stopped_at_limit.swap(false"), "the flag is read once and cleared");
    assert!(stop.contains("card.stopped_at_free_limit = true"), "the card says why");

    // The pill's time left rides on every phase broadcast.
    assert!(fn_body(&src, "fn phase_event(").contains("allowance::remaining_to_show("));
    for builder in ["fn apply(", "fn rebroadcast(", "fn snapshot(", "fn adopt_recorder("] {
        assert!(
            fn_body(&src, builder).contains("self.phase_event("),
            "{builder} builds its event through phase_event"
        );
    }
}

/// The Free plan's watermark is decided from the same one read of the plan
/// as the length limit, before the recorder starts (so its first frame has
/// it), and goes into a screenshot's pixels before its PNG is written. The
/// read starts with the session, so neither usually waits for it. Each link
/// fails silently: a free capture without the watermark, or a recording
/// whose watermark and limit disagree.
#[test]
fn the_watermark_follows_the_capture_tier() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "pub async fn capture_start(");
    let advanced = start.find("CaptureEvent::Start { kind, mode }").expect("the session starts");
    let read = start.find("begin_plan_read(").expect("the plan is read as the session starts");
    assert!(read < advanced, "read before anything opens, so a refusal comes first");
    let begin = fn_body(&src, "async fn begin_plan_read(");
    let prefetch = begin.find("prefetch_tier(app, &state.capture)").expect("the read begins");
    assert!(begin[..prefetch].contains("if idle {"), "a capture already under way keeps its own read");

    let begin = fn_body(&src, "async fn begin_recording(");
    let tier = begin.find("let tier = capture_tier(app).await?").expect("one read");
    let mark = begin
        .find("watermark: super::watermark::applies(tier)")
        .expect("the watermark follows it");
    let recorder = begin.find("recording::start(selection").expect("the recorder starts");
    let limit = begin.find("tier.max_recording()").expect("the limit follows the same read");
    assert!(tier < mark && mark < recorder && tier < limit);
    assert_eq!(begin.matches("capture_tier(").count(), 1, "the plan is read once per recording");

    let shot = fn_body(&src, "async fn finish_screenshot(");
    let decided = shot
        .find("watermark::applies(capture_tier(app).await?)")
        .expect("a screenshot's watermark comes from the session's plan");
    let taken = shot.find("take_screenshot(selection, clear)").expect("the pixels are read");
    let stamp = shot.find("watermark::stamp_image(&mut image)").expect("a screenshot is watermarked");
    let save = shot.find("save_png(&image, &path)").expect("then written");
    assert!(decided < taken, "decided before anything is captured");
    assert!(stamp < save);
    let portal = fn_body(&src, "async fn take_with_system_picker(");
    let decided = portal
        .find("watermark::applies(capture_tier(app).await?)")
        .expect("the desktop's tool follows the same plan");
    let asked = portal.find("linux_portal::request(true)").expect("the desktop's tool opens");
    assert!(decided < asked, "no screenshot through the desktop's tool on an unknown plan");
    assert!(
        portal.contains("stamp_portal_shot(&path, image)"),
        "the desktop's own screenshot tool is watermarked too"
    );
}

/// No capture is taken on a plan that is not known. Every way a capture
/// starts waits for the session's plan read and passes its refusal on
/// before anything is captured: the bar's selection (`select_inner`), and
/// at `capture_start` every start with no bar to show "Checking your plan"
/// on. The bar is told where the read is.
#[test]
fn every_capture_waits_for_the_plan() {
    let src = read("src/capture/commands.rs");

    let select = fn_body(&src, "async fn select_inner(");
    let plan = select
        .find("super::allowance::session_tier(&state).await?")
        .expect("select_inner waits for the plan");
    let moved = select.find("CaptureEvent::Selected").expect("the phase moves on");
    assert!(plan < moved, "refused while the bar is still up, screenshots included");
    assert!(
        !select[..plan].contains("if kind == CaptureKind::Recording {"),
        "every kind, not only a recording"
    );

    let start = fn_body(&src, "pub async fn capture_start(");
    let plan = start
        .find("wait_for_plan_without_bar(state.inner(), idle && shows_no_plan_status(choice.instant, plan)).await?")
        .expect("a start with no bar waits for the plan");
    assert!(fn_body(&src, "async fn wait_for_plan_without_bar(").contains("allowance::session_tier(state).await?"));
    let opened = start
        .find("advance(&app, &state.capture, CaptureEvent::Start")
        .expect("the session starts");
    assert!(plan < opened, "refused before anything opens or is grabbed");
    let no_bar = fn_body(&src, "fn shows_no_plan_status(");
    for case in ["instant", "StartPlan::Frozen", "StartPlan::SystemPicker"] {
        assert!(no_bar.contains(case), "{case} has no bar to wait on");
    }

    // The bar follows the read and can ask for it again.
    let prefetch = fn_body(&src, "fn prefetch_tier(");
    assert!(prefetch.contains("capture.plan.begin()") && prefetch.contains("emit_plan_status("));
    assert!(fn_body(&src, "pub fn capture_plan_retry(").contains("prefetch_tier(&app, &state.capture)"));
}

/// The tier reads the plan through the same fold the storage overview and
/// sharing use, never a parse or a request of its own, and no verdict is
/// kept to stand in for a failed read.
#[test]
fn the_recording_tier_reads_the_plan_the_way_the_overview_does() {
    let allowance = read("src/capture/allowance.rs");
    assert!(allowance.contains("storage_overview::fetch_plan_reads("));
    assert!(allowance.contains("sharing_entitlement::active_drive_plan_code("));
    assert!(allowance.contains("storage_overview::drive_code_is_free("));
    assert!(!allowance.contains("\"/api/"), "no request of its own");
    let overview = read("src/billing/storage_overview.rs");
    assert!(
        !overview.contains("capture::allowance::"),
        "the overview keeps no capture verdict: a stored tier never decides a capture"
    );
    assert!(!allowance.contains("user_preferences") && !allowance.contains("last_known"));
    assert!(
        allowance.contains("storage_overview::free_tier_entitled("),
        "no Drive storage is decided by the overview's own rule"
    );
    assert!(fn_body(&overview, "pub(crate) async fn fetch_can_share_drives(").contains("fetch_plan_reads("));
}

/// The bubble opens the camera itself on Linux, as it did before the Camera
/// portal pre-check: nothing asks the portal ahead of `getUserMedia` or
/// moves the capture windows aside, so the camera state's `access` stays
/// `unknown` and the page opens the camera and says what failed if it
/// fails. `camera_access` keeps the answer types for when the pre-check is
/// wired again.
#[test]
fn linux_bubble_opens_the_camera_without_a_portal_pre_check() {
    let src = read("src/capture/commands.rs");
    let sync = fn_body(&src, "async fn sync_camera(");
    assert!(sync.contains("open_camera_window(app, shape"), "the bubble opens here");
    for gone in [
        "ask_camera_access",
        "step_aside_for_system_question",
        "come_back_after_system_question",
        "camera_access::ask_portal",
        "begin_asking()",
    ] {
        assert!(!src.contains(gone), "no camera pre-check: {gone}");
    }
    let state = fn_body(&src, "async fn camera_state_for(");
    assert!(state.contains("access: state.capture.camera_access.current()"));
}

/// `capture_support` waits on the Linux recorder's probe (up to 20 s on a
/// first run): as a sync command it ran on the GTK main thread and froze the
/// app until GNOME offered to force-quit it.
#[test]
fn capture_support_never_blocks_the_main_thread() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "pub async fn capture_support()");
    assert!(body.contains("spawn_blocking(support_now)"), "{body}");
    assert!(!src.contains("pub fn capture_support()"), "a sync command runs on the main thread");
}

/// Closing the main window quits on Windows and Linux, but never during a
/// capture: the close is then the desktop's (the window is hidden), and
/// quitting threw the recording away with the app.
#[test]
fn closing_the_main_window_mid_capture_hides_it_instead_of_quitting() {
    let main = read("src/main.rs");
    let handler = &main[main.find("WindowEvent::CloseRequested").expect("close handler")..];
    let guard = handler.find("closing_main_quits(phase)").expect("the capture guard");
    let quit = handler.find("crate::tray::panel::quit_desktop").expect("quit");
    let non_mac = handler.find("#[cfg(not(target_os = \"macos\"))]").expect("non-mac branch");
    assert!(non_mac < guard && guard < quit, "checked before the quit");
    assert!(handler[guard..quit].contains("api.prevent_close()") && handler[guard..quit].contains("return;"));
}

/// A crash leaves evidence: the panic hook writes `crash.log` synchronously,
/// and on Linux GLib's messages (GTK's fatal errors included) reach the log.
#[test]
fn a_crash_leaves_a_record_beside_the_logs() {
    let main = read("src/main.rs");
    let hook = main.find("diagnostics::install_panic_hook();").expect("panic hook");
    let bridge = main.find("diagnostics::install_glib_log_bridge();").expect("glib bridge");
    let logging = main.find("let _log_guard = init_logging();").expect("logging");
    let builder = main.find("let builder = Builder::default()").expect("builder");
    assert!(logging < hook && hook < bridge && bridge < builder);
    let diagnostics = read("src/diagnostics.rs");
    let install = fn_body(&diagnostics, "pub fn install_panic_hook()");
    let write = install.find("append_crash_record(").expect("written at once");
    let traced = install.find("tracing::error!(").expect("and traced");
    assert!(write < traced, "the file first: the queued log line can die with the process");
}

/// A recording start cancelled while the desktop's dialog was up, then
/// overtaken by a new Record, must neither adopt its recorder into the new
/// session nor end it when it fails: it throws away only its own recorder
/// and folder.
#[test]
fn a_superseded_recording_start_leaves_the_new_session_alone() {
    let src = read("src/capture/commands.rs");
    let wrapper = fn_body(&src, "async fn start_recording(");
    assert!(wrapper.contains("recording_start.fetch_add(1"), "each start is numbered");
    let failed = wrapper.find("start_superseded(start").expect("a failure checks the number");
    assert!(wrapper[failed..].contains("return Ok(());"), "a superseded failure ends nothing");
    let start = fn_body(&src, "async fn begin_recording(");
    let check = start.find("start_superseded(start").expect("checked before adopting");
    let adopt = start.find("adopt_recorder(recorder").expect("adopt");
    assert!(check < adopt);
    assert!(
        start[check..adopt].contains("discard_recording(Some(recorder), Some(dir))"),
        "only its own folder"
    );
}

/// A failed direct capture outlives a restart: the failure writes its marker,
/// reaching the drive clears it, sign-in offers it again, and each capture
/// start brings one back while nothing is parked. Discard is the only way
/// its file is removed.
#[test]
fn a_failed_capture_is_offered_again_after_a_restart() {
    let src = read("src/capture/commands.rs");
    let deliver = fn_body(&src, "async fn deliver_and_announce(");
    let clear = deliver.find("kept_failed::clear(").expect("a delivered capture's marker goes");
    let placed = deliver.find("announce_placed(").expect("placement is announced");
    assert!(clear < placed, "cleared as soon as delivery succeeds");
    assert!(deliver.contains("announce_failed(app, path, card_id, &e, marked, sent_to)"));
    assert!(
        fn_body(&src, "fn announce_failed(").contains("keep_failed(path, marked, sent_to,"),
        "a failure writes its marker from the delivery itself, card or no card"
    );
    assert!(!deliver.contains("keep_failed_card"), "never only when its card is still on screen");
    assert!(
        fn_body(&src, "pub async fn capture_sync_shortcut(").contains("spawn_offer_kept_failed(&app)"),
        "sign-in offers a kept failure again"
    );
    assert!(fn_body(&src, "pub async fn capture_start(").contains("bring_back_failed_or_kept(&app, &state.capture).await"));
    assert!(fn_body(&src, "async fn bring_back_failed_or_kept(").contains("next_kept_failed(app).await"));
    let kept = read("src/capture/kept_failed.rs");
    assert!(!kept.contains("remove_dir"), "nothing here deletes a capture");
}

/// A recording or upload the app quits on is marked before it can be lost:
/// the recording once it is under way, the delivery before anything can
/// fail. The next run offers it with Retry (`kept_failed::this_run`).
#[test]
fn a_capture_the_app_quits_on_is_offered_again() {
    let src = read("src/capture/commands.rs");
    let start = fn_body(&src, "async fn start_recording(");
    assert!(
        start.contains("if started.is_ok() {\n        mark_recording(&state).await;"),
        "a recording that started is marked"
    );
    assert!(fn_body(&src, "async fn mark_recording(").contains("kept_failed::write_in(&root, &dir, &kept)"));
    let deliver = fn_body(&src, "async fn deliver_and_announce(");
    let in_flight = deliver.find("mark_delivery(").expect("a delivery is marked");
    let outcome = deliver.find("let outcome = async").expect("delivery runs");
    assert!(in_flight < outcome, "marked before anything can fail");
    let kept = read("src/capture/kept_failed.rs");
    assert!(
        fn_body(&kept, "fn list_for_run(").contains("kept.run.as_deref() == Some(run)"),
        "this run's own are skipped"
    );
}

/// A stop that errors keeps what the recorder saved (it writes fragments
/// as it goes) instead of throwing the folder away with the error.
#[test]
fn a_recording_whose_stop_fails_is_salvaged_not_discarded() {
    let src = read("src/capture/commands.rs");
    let stop = fn_body(&src, "pub(crate) async fn stop_inner(");
    let stopped = stop.find("recorder.stop()").expect("the recorder stops");
    let after = &stop[stopped..];
    assert!(after.contains("let Some(path) = salvage_after_failed_stop"), "salvaged before failing");
    assert!(after.contains("fail_capture(app, &e)"), "nothing saved: the capture fails");
}

/// A captures folder that was set up and is gone now is never made again
/// by delivery; first-time setup makes the folder before the drive exists.
#[test]
fn a_missing_captures_folder_is_never_made_again() {
    let deliver = read("src/capture/deliver.rs");
    let place = fn_body(&deliver, "pub async fn place(");
    let refused = place.find("refuse_missing_root(&root)?").expect("a gone folder is refused");
    let moved = place.find("place_in_folder(").expect("the capture is moved in");
    assert!(refused < moved, "refused before the folder could be made");
    let setup = read("src/capture/setup.rs");
    let add = fn_body(&setup, "async fn add_drive(");
    let made = add.find("create_dir_all(dir)").expect("first setup makes the folder");
    let added = add.find("add_local_sync_folder(").expect("then adds the drive");
    assert!(made < added, "the folder exists before delivery can see the drive");
    let commands = read("src/capture/commands.rs");
    assert!(fn_body(&commands, "fn announce_failed(").contains("is_missing_root(e)"));
}

/// `--capture` / `--record` on the launch that starts the app are kept in
/// setup and run by the signed-in app once it listens; a second launch is
/// still the single-instance handler's.
#[test]
fn a_launch_for_a_capture_shortcut_is_not_dropped() {
    let main = read("src/main.rs");
    assert!(main.contains("remember_launch_shortcut(app.handle(), std::env::args()"));
    let commands = read("src/capture/commands.rs");
    let run = fn_body(&commands, "pub fn capture_launch_shortcut(");
    assert!(run.contains(".take()"), "run once");
    assert!(run.contains("on_shortcut_of(&app, kind)"), "exactly what the shortcut does");
}

/// A Free plan recording on Linux (X11 and Wayland alike) carries the
/// watermark: the child hands `StartCommand.watermark` to the shared writer,
/// which stamps the pipeline (`writer_loop`'s own tests pin the stamping).
/// The Linux child only compiles on Linux, so its wiring is pinned here.
#[test]
fn linux_recordings_hand_the_watermark_to_the_writer() {
    let linux = read("src/capture/recorder_child/linux/mod.rs");
    assert!(
        fn_body(&linux, "fn record(").contains("cmd.watermark"),
        "record passes the plan's watermark on"
    );
    let spawn = fn_body(&linux, "fn spawn_writer(");
    assert!(spawn.contains("writer_loop::run(&rx, &shared, &out, &sources, &ready, watermark,"));
    let writer = fn_body(&read("src/capture/recorder_child/writer_loop.rs"), "pub fn run<");
    assert!(writer.contains("if watermark && let Some(stamp) = crate::capture::watermark::Nv12Stamp::new(size.0, size.1)"));
    assert!(writer.contains("p.set_watermark(stamp)"));
}

/// The launch's shortcut is kept in AppState, and `state::<AppState>()`
/// panics before `manage`: called at the top of setup, `hippius --record`
/// (a Wayland desktop's Record shortcut with the app closed) crashed the app
/// as it started.
#[test]
fn a_launch_for_a_capture_shortcut_is_remembered_after_appstate_is_managed() {
    let main = read("src/main.rs");
    let setup = fn_body(&main, "builder.setup(");
    let managed = setup.find("app_handle.manage(app_state)").expect("setup manages AppState");
    let remembered = setup.find("remember_launch_shortcut(").expect("setup remembers the launch's shortcut");
    assert_eq!(setup.matches("remember_launch_shortcut(").count(), 1, "remembered once");
    assert!(managed < remembered, "remember_launch_shortcut reads AppState, so it runs after manage");
    let commands = read("src/capture/commands.rs");
    assert!(fn_body(&commands, "pub fn remember_launch_shortcut").contains("app.state::<AppState>()"));
}

/// Every capture that makes a link (the instant shortcut included) sends a
/// chat preview only when Settings' "Show a preview in chats" is on, reads
/// it while the link is minted, and never lets it fail the delivery.
#[test]
fn a_captures_chat_preview_follows_the_settings_default() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn deliver_and_announce(");
    assert!(body.contains("o.chat_preview"), "the stored default is read");
    assert!(body.find("if mint_link {").expect("only with a link") < body.find("link_first(").unwrap());
    let first = fn_body(&src, "async fn link_first(");
    let gate = first.find("let preview = wants_preview").expect("no preview with the default off");
    assert!(
        first.contains("let wants_preview = choices.chat_preview;"),
        "Settings' preview switch decides"
    );
    let link = first.find("link_from_file(").expect("the link is made");
    assert!(gate < link, "the preview is read while the link is minted");
    // Waited for inside link_first on both hand-outs, so before the file
    // can move into the drive.
    assert_eq!(first.matches("send_preview_once_read(").count(), 2, "early and late");
    let once_read = fn_body(&src, "async fn send_preview_once_read(");
    let read_back = once_read.find("read.await").expect("the picture is waited for");
    let send = once_read.find("preview::send_rendered(").expect("sent with the link");
    assert!(read_back < send);
    assert!(once_read[read_back..].contains("tauri::async_runtime::spawn("), "sent in the background");
}

/// Every capture link (the instant shortcut's and the automatic ones, and a
/// link made later from the card or the editor) gets its Insights, Comments
/// and Reactions from Settings' "Track views, comments and reactions", sent
/// in the background so it can never fail or slow the link.
#[test]
fn a_captures_link_settings_follow_the_settings_default() {
    let src = read("src/capture/commands.rs");
    let body = fn_body(&src, "async fn deliver_and_announce(");
    assert!(body.contains("o.link_insights"), "the stored default is read");
    assert!(body.contains("link_insights,"), "handed to the link step");
    let first = fn_body(&src, "async fn link_first(");
    let wanted = first
        .find("let switches = crate::shares::insights::for_capture(choices.link_insights);")
        .expect("Settings' default decides the switches");
    let hand_out = first.find("let hand_out = async").expect("the early hand-out");
    let made = first.find("link_from_file(").expect("the link is made");
    let early = first[hand_out..]
        .find("insights::spawn_apply(app, account_id, &link.share_token, switches)")
        .expect("the default is applied to a link handed out early");
    let late = first
        .rfind("insights::spawn_apply(app, account_id, token, switches)")
        .expect("the default is applied to a link handed out once it is up");
    assert!(wanted < hand_out && hand_out + early < made && made < late);
    let later = fn_body(&src, "pub async fn capture_preview_mint_link(");
    assert!(later.contains("deliver::spawn_link_settings("), "the card's Create link follows it too");
    let editor = read("src/capture/editor.rs");
    assert!(
        editor.contains("deliver::spawn_link_settings("),
        "an edited screenshot's new link follows it too"
    );
    let deliver = read("src/capture/deliver.rs");
    assert!(fn_body(&deliver, "pub async fn spawn_link_settings(").contains("insights::captures_default(state)"));
    let insights = read("src/shares/insights.rs");
    assert!(
        fn_body(&insights, "pub(crate) fn spawn_apply(").contains("tauri::async_runtime::spawn("),
        "sent in the background"
    );
    assert!(
        fn_body(&insights, "pub(crate) async fn apply_after_mint(").contains("OfferedSwitches::from_caps(&caps)"),
        "only what the server advertises is sent"
    );
}

/// The share dialog's and the Finder chooser's switches reach the new link.
#[test]
fn the_share_dialogs_switches_are_sent_after_the_mint() {
    let shares = read("src/shares/commands.rs");
    for name in ["pub async fn hcfs_create_share(", "pub async fn hcfs_create_remote_share("] {
        let body = fn_body(&shares, name);
        let mint = body.find("share_inner(").expect("the link is made");
        let apply = body.find("insights::spawn_apply(").unwrap_or_else(|| panic!("{name} sends the switches"));
        assert!(mint < apply, "{name}: after the mint");
    }
    let finder = read("src/finder_bridge/commands.rs");
    let confirm = fn_body(&finder, "pub async fn hcfs_finder_confirm_share(");
    assert!(confirm.contains("insights::spawn_apply("));
}

/// The dialog and Finder mints never send a preview for a password link:
/// the server cannot tell those apart, so the client must not ask.
#[test]
fn no_password_share_sends_a_chat_preview() {
    let shares = read("src/shares/commands.rs");
    for name in ["pub async fn hcfs_create_share(", "pub async fn hcfs_create_remote_share("] {
        let body = fn_body(&shares, name);
        assert!(
            body.contains("preview::allowed(&choice, chat_preview.unwrap_or(false))"),
            "{name} must ask the password rule"
        );
    }
    let finder = read("src/finder_bridge/commands.rs");
    let confirm = fn_body(&finder, "pub async fn hcfs_finder_confirm_share(");
    assert!(confirm.contains("preview::allowed(&choice, chat_preview.unwrap_or(false))"));
    let set = fn_body(&shares, "pub async fn hcfs_set_share_preview(");
    assert!(
        set.contains("preview::secret_takes_preview("),
        "turning it back on checks the link has no password (`secret_takes_preview` holds the rule, unit-tested in preview.rs)"
    );
}

/// "Also save a copy to the Desktop" copies a NEW capture before its
/// delivery moves it into the drive (a local-first delivery moves the file,
/// so a copy after it would find nothing), and never on a retry, which would
/// put a second copy there. The card's Save to Desktop copies the file the
/// card knows, never a path from the page.
#[test]
fn a_new_capture_is_copied_to_the_desktop_before_it_is_delivered() {
    let src = read("src/capture/commands.rs");
    for sig in [
        "async fn finish_screenshot(",
        "async fn take_with_system_picker(",
        "pub(crate) async fn stop_inner(",
    ] {
        let body = fn_body(&src, sig);
        let copy = body
            .find("copy_new_capture_to_desktop(&app, &path, CaptureKind::")
            .unwrap_or_else(|| panic!("{sig} copies a new capture to the Desktop when asked"));
        let deliver = body.find("deliver_and_announce(&app, &path, card_id)").expect("then delivers it");
        assert!(copy < deliver, "{sig}: the copy is made before delivery moves the file");
    }
    for sig in ["pub fn capture_preview_retry(", "pub(super) fn redeliver_kept_card("] {
        assert!(
            !fn_body(&src, sig).contains("copy_new_capture_to_desktop"),
            "{sig} sends again, it copies nothing"
        );
    }
    let helper = fn_body(&src, "async fn copy_new_capture_to_desktop(");
    assert!(helper.contains("copies_to_desktop(kind)"), "the options decide, per kind");
    let card = fn_body(&src, "pub async fn capture_preview_save_to_desktop(");
    assert!(card.contains("c.actions.save_to_desktop"), "only when the card offers it");
    assert!(card.contains("desktop_copy::save_to_desktop("));
}

/// A capture's link is handed out while its file still uploads, and dies if
/// that upload fails. A long recording's upload outlasts the minutes before
/// an idle Mac sleeps, so the machine is kept awake for the whole mint: the
/// hold is taken before the first attempt and bound to a name, so it lives
/// until the mint returns (`let _ = ...` would drop it at once).
#[test]
fn the_machine_stays_awake_while_a_capture_link_uploads() {
    let deliver = read("src/capture/deliver.rs");
    let mint = fn_body(&deliver, "pub async fn mint_reporting_link(");
    let held = mint
        .find("let _awake = crate::power::keep_awake_while_uploading(")
        .expect("the mint keeps the machine awake under a named binding");
    let first_try = mint.find("loop {").expect("the mint tries in a loop");
    assert!(held < first_try, "held before the first attempt, across every retry");
    assert!(!mint.contains("let _ = crate::power::keep_awake_while_uploading("));
    let power = read("src/power.rs");
    assert!(power.contains(".idle(true)"), "idle system sleep only");
    assert!(power.contains(".display(false)"), "the screen may still sleep");
}
