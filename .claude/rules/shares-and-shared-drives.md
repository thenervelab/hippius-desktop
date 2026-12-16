---
paths:
  - "src-tauri/src/shares/**"
  - "src-tauri/src/shared_drives/**"
  # Routes Finder shares into both folder funnels (in-drive link, uploaded copy).
  - "src-tauri/src/finder_bridge/dispatch.rs"
  - "src-tauri/src/sync/drive/identity.rs"
  # The four land mines live in sync/, not shares/ — these files must carry
  # the member-drive rules with them.
  - "src-tauri/src/sync/shared/mnemonic.rs"
  - "src-tauri/src/sync/drive/lifecycle.rs"
  - "src-tauri/src/sync/drive/config.rs"
  - "src-tauri/src/sync/fileops/remote.rs"
  - "src-tauri/src/sync/fileops/folders.rs"
  - "src-tauri/src/sync/fileops/recent_uploads.rs"
  # Share a drive's New drive creates through it.
  - "src-tauri/src/sync/fileops/cloud_drive.rs"
  - "src-tauri/src/sync/migrate/**"
  - "src-tauri/src/sync/projection/tauri_bridge.rs"
  - "app/lib/tauri/sharedDrives.ts"
  - "app/components/**/*hare*"
---

# File shares, folder shares, and shared drives

`shares/commands.rs` (share/unshare, link generation) emits `ShareProgress`/`SharePhase` to the FE (both pinned in `tests/hcfs_contract.rs`).

**Share and invite links are minted at the Drive web app** (`hippius-drive`), from `ReleaseChannel::drive_origin`: `drive.hippius.com` on production and beta, `drive.hippicode.com` on staging. Both deployments talk to the same API and HCFS server, so a staging link still opens for any recipient. Drive serves the same `/share/<token>`, `/share/folder/<token>` and `/invite/<token>` pages with the same fragments (`#k=`, `#p=`, `#s=`, `#sp=`, `#i=`) and `?owner=1` as the console, and the console keeps serving links already sent. OAuth sign-in returns through the same Drive's `/auth/callback` (`auth/oauth.rs::callback_url`, no override). The frontend mirrors the origin in `app/lib/driveOrigin.ts` for billing, top up and referral links. Pinned by `each_channel_mints_at_its_drive_by_default`, `drive_origin_per_channel` and `driveOrigin.test.ts`.

The `HIPPIUS_DRIVE_BASE_URL` runtime override (older name `HIPPIUS_CONSOLE_BASE_URL`, still read when the new one is unset) is honored in dev builds and **staging** builds only: production and beta RELEASE binaries always mint prod links, so a stray line in a bundled `.env` can never repoint them. Beta sits with production, not staging: it is a public lane shipped to real users. The compile-time channel itself now lives in `src-tauri/src/release_channel.rs` (`crate::release_channel::current()`), not in this module, since it gained consumers beyond share links.

**One-click "Copy link" (`shares/quick_link.rs::copy_file_share_link`, the tray popover's rows)** finds the file's links that the server still lists by `link_belongs_to_file`, the Rust twin of `captureSharesFrom` (this device's `share_origin` row for the path, or a link with no origin here of the same name and size), then takes ONE decision with Create link, `decide_reuse`: copy the newest public link with over an hour left that can be rebuilt (keystore or owner wrap); refuse (`LINK_NOT_ON_THIS_DEVICE`) when a live link exists that this device has no key for; mint only when there is none, public and lasting `quick_link::chosen_link_ttl` (`CaptureOptions.linkExpiry`, unset = `DEFAULT_LINK_TTL` 30 days, a saved choice incl. never kept; the capture card's `deliver::mint_reporting_link` uses the same, so no link made without a question lives forever, F-31), through `share_synced_file` or `create_remote_share_inner` (cloud-only, by `file_id`), so the storage gate, origin row and owner wrap apply. A failed lookup makes nothing (`FILE_LINKS_UNREADABLE`), since a guess costs a second public link and a second billed upload. The callers pass the file's `size`. Rust writes the clipboard and words every failure (`QuickLinkOutcome::Failed`, via the capture card's `link_failure_copy`). Pinned by the module's unit tests, the shared `tests/fixtures/file_link_cases.json` (held by both `link_belongs_to_file` and `fileLinks.test.ts`) and `tray_popover_wiring.rs`.

**"Create link" in a capture's Insights panel (`quick_link::create_capture_link`)** first looks up the capture's own links (`existing_links`, as the tray's Copy link does) and gives a reusable one again (`reused: true`); a lookup that fails makes nothing (`LINKS_UNREADABLE`), because a stale or failed listing is exactly when the panel wrongly offers the button, and the cost is a second public link and a full re-upload. The panel shows an error with Try again, never "No link yet", while the listing has failed (`useSharedFiles().isError`). Otherwise it mints through the same `mint`, then AWAITS `apply_after_mint` with Settings' "Track views, comments and reactions" (`insights_panel_link_settings(captures_default)`, still cut by `within_plan`, so a free plan's link starts off) before answering, because the panel opens on the new link at once and reads its settings; then the chat preview when Settings wants one (not for a cloud-only capture) and the clipboard. Pinned by `the_insights_panels_create_link_mints_like_the_tray_and_turns_insights_on_first` and the module's unit tests.

**A file's links, on every surface** (Drive and Captures rows, Overview's Recent Files, the tray popover's rows, the Insights panel) are this device's `share_origin` rows for its path PLUS listing rows with no origin here whose `filename` is the file's name and whose size matches: `captureSharesFrom` in `app/lib/utils/fileLinks.ts` (pure, provider-free, so the tray uses it too), read by the row's link badge, its Insights button, its "View insights" item, the Insights panel and the tray's `useTrayShareLinks`. `share_origin` is per device, so without this a link made in the browser extension, the web console or on another computer (its key arrives through the owner wrap) never showed on its row; the console and the extension match links to files by name the same way. For any file both sizes must be known and equal (the listing names a link's file by name and size only, with no path or file id), so a plain `image.png` never picks up a different `image.png`'s link; a capture's own name (`isCaptureName`, the same rule as Rust's `preview::is_capture_name`), which carries the second it was taken, matches on its own unless the sizes differ. Until this, a non-capture file (a PDF in a regular drive) showed no link made in the console however often the listing refreshed. The row's link badge and Insights button are handed the row's drive-relative path (`resolveRowRelativePath`, as the row menu and the failure badge use), never `actualName`, which inside a folder is only the file's own name. The tray popover has no query cache, so `useTrayShareLinks` reads `hcfs_list_shares` on each show, every 30 s while shown and after its own new link. Pinned by `fileLinks.test.ts`, `SharedLinkBadge.test.tsx`, `useTrayShareLinks.test.tsx`, `useCaptureInsightsItem.test.tsx`, `CaptureInsightsButton.test.tsx`, `ShareInsightsSheetNoLink.test.tsx`.

**Chat previews (`shares/preview.rs`)** are a plaintext picture plus the file name as title, `PUT /v1/shares/{token}/preview` after the mint (`DELETE` to turn off; the server deletes it on revoke). Rules: never for a password link (`preview::allowed`, the server cannot tell them apart; pinned by `no_password_share_sends_a_chat_preview`); only when `/v1/capabilities` has `share_preview`, otherwise nothing is sent; always a re-encoded JPEG (fit 1200 px, under 300 KB, no EXIF/ICC, orientation applied), never the file's bytes; best-effort in a spawned task, so a failure never fails or slows the share. The dialog's switch default comes from Rust (`hcfs_share_preview_default`: offered for png/jpg/bmp/mp4/mov/m4v, on for a capture by drive or name when `CaptureOptions.chat_preview`), and captures delivered with an automatic link follow that same stored option (`deliver_and_announce` reads the preview while the link is minted and removes the temp copy only after; `spawn_preview_then_cleanup`). The tray's one-click Copy link sends none.

**Share link insights (`shares/insights.rs`, `shares/comment_crypto.rs`)** are the owner's side only; viewers track, comment and react on the console's share page. Every route is gated on its own `/v1/capabilities` flag and nothing is sent without it: `share_insights` (`GET .../insights`, `PATCH .../settings`), `share_comments` (comments list, owner delete, block and unblock of a comment's author, reaction totals; the Comments and Reactions switches), `share_notifications` (`/v1/notification-preferences`). Rules: a free plan's locked metric crosses IPC as `Gated::Locked` with NO value, and anything the server sends for a metric it calls locked (or on any non-paid plan) is dropped in `parse_insights`, so the sheet's locked cards can only be drawn from the FE's sample numbers (labelled "Sample data" outside the blur, sample names that say so, and for a picture or other file the picture words of `lockCopy` with no completion, watch time or retention) (pinned by `a_locked_metric_crosses_ipc_with_no_value`, `values_sent_for_a_locked_metric_are_dropped`, `ShareInsightsSheet.test.tsx`). Comments and viewer names are AES-256-GCM under `HKDF-SHA256(share key, empty salt, "hippius-share-comments-v1")` with AAD `<token>:comment` / `<token>:viewer-name`, a cross-client contract with the console: `tests/fixtures/share_comments_vectors.json` is shared verbatim and both decrypt and fixed-nonce encrypt are asserted. The share key comes from the keystore, else `owner_wrap::sync_file_wraps`; a password link's key is never recoverable, so its comments list unread with Rust's sentence. A new link's switches are a `PATCH` after the mint through `insights::spawn_apply` (best-effort, spawned, only the keys the server advertises, nothing for an all-off new link): the dialog's and Finder chooser's `link_settings`, and captures from `CaptureOptions.link_insights` (`for_capture`) on the automatic link, the card's Create link and the editor's new link. Defaults come from Rust (`share_link_settings_default`: never for folders; on for a capture by drive or name when the option is on). Pinned by `a_captures_link_settings_follow_the_settings_default` and `the_share_dialogs_switches_are_sent_after_the_mint`. The tray's one-click Copy link sends none, as for previews. The panel never shows a request's own text: `loadErrorLine` / `actionErrorLine` (`insightsView.ts`) say "You're offline" (`useIsOnline`), Rust's sentence for a `Validation` or `NotFound` refusal, or "Couldn't reach Hippius", always with Try again (`LoadError`); the owner-facing commands read the capabilities strictly (`capabilities_checked`, `UNREACHABLE`), so a failed read is never "aren't available yet". Its reads and changes run with `networkMode: "always"` (`PANEL_QUERY`, `PANEL_MUTATION`): they are IPC calls Rust answers offline, and TanStack's default paused them, holding the skeleton forever. The sheet's Link settings read a link's switches from its `/meta` `settings` (the owner listing in hcfs-client does not carry them). A change sends only the switches flipped (`share_set_link_settings` takes a partial `change`, `change_for`), and both reading and changing a link's switches first wait for that link's own after-mint send (`SendingSwitches`, registered by `spawn_apply` before the share returns), because a background PATCH landing after the owner's change put back what they had just turned off. Both commands read the capabilities strictly: a failed read is `SETTINGS_UNREACHABLE`, never "no switches". `apply_after_mint` reports `AfterMint::NotSent` when switches asked for could not be sent (plan or capabilities unreadable, request failed); `create_capture_link` carries it as `switchesNotSent` and the panel says so, and the share dialog's finished link reads its switches back. Pinned by `reading_or_changing_a_new_links_switches_waits_for_its_own_to_be_sent` and `a_change_sends_only_the_switch_that_was_flipped`. Block (`POST`/`DELETE .../comments/{id}/block`) is per link and keyed on the author, who the server never names. The owner's comment listing marks blocked comments (`blocked`, carried as `ShareComment.blocked`) and gives each named comment an opaque per-link `author_key` (`ShareComment.authorKey`, `skip_serializing_if` none, dropped on an anonymous comment and when empty or over 128 characters): a block through a named comment marks every named comment of that person and an unblock through any clears them all, while an anonymous comment is marked on its own. The sheet groups by `authorKey` (`blockSubject`, `blockedAuthorKeys`, `isCommentBlocked` in `insightsView.ts`), falls back to each comment's own `blocked` when there is no key (older servers send neither field), shows a block or unblock made in the panel at once and then re-reads the comments, and never shows the key. Pinned by `the_owners_comment_listing_carries_block_marks_and_author_keys_over_ipc`, `an_older_servers_comments_have_no_block_marks_or_author_keys`, `insightsView.test.ts` ("who reads as blocked") and `ShareInsightsSheet.test.tsx`. Viewer ids in insights are per-link pseudonyms (hcfs #738), used only as row keys. Names: an access-key account has no name of its own, so the share page signs with its generated username, `user_` plus the whole lowercased address; `insights::readable_name` turns exactly that shape (`user_` then 40 to 64 ASCII letters and digits) into the address's first 6 and last 4 (`5dsqam…sk63`) for every viewer and comment name, and leaves any chosen name alone (pinned by `an_access_key_accounts_generated_name_reads_as_a_short_address`). **Plan rule**: all three link switches, Insights (view counting, watch time, the owner's numbers), Comments and Reactions, come with paid Drive plans only, decided once in `insights::switches_in_plan` from the same plan read as the capture watermark (`capture::allowance::tier_from_reads`). `apply_after_mint` passes every new link through `within_plan`, so a free plan or a plan that cannot be read mints all three off and never holds the share up; `LinkSettingsDefault.switches_in_plan` (and `share_switches_in_plan` for Settings) lets the FE show the upgrade prompt on the free plan instead of turning any switch on (`LinkEngagementSwitches`, and Settings' "Track views, comments and reactions" shown locked, since it has no effect there); an unread plan locks nothing. `share_set_link_settings` refuses only switching one ON from off on a known free plan (`refuses_switching_on`, checking only the keys the patch turns on), so older links keep what they have and turning any switch off always works. The server checks the plan too: its `403 paid_plan_required` becomes `Validation(SWITCHES_NOT_IN_PLAN)` and `502 billing_unavailable` becomes `Validation(PLAN_UNREADABLE)` in `settings_refusal`, so neither surface shows a raw error (pinned by `the_servers_plan_refusal_reads_as_the_upgrade_prompt`). The prompt's sentence (`LOCKED_PROMPT`) is the console's verbatim. **Waiting on the server**: `share_listing_counts` / `share_insights_seen` (per-link counts, Insights switch and last-seen on the listing), `share_comment_replies` (replies, Owner badge) and `share_reaction_moments` are parsed (default `false`) and their UI renders nothing without them; the Captures row button never fetches insights or settings per row (it reads only the sheet's cached `share-link-settings` for "Insights off"). Every screenshot and recording on the Captures page has the button and a "View insights" menu item; one with no link gets a quieter button and opens the panel on its "Create link" step (`InsightsSheetTarget.shareToken` `null` plus `capture`, resolved in the panel from the listing already loaded, a skeleton while it loads). The sheet's words and avatar palette (`insightsView.ts`, FNV-1a over the lowercased name's code points, mod 6, exactly as the console hashes it, pinned by known colours) are shared with the console. Pinned by `ShareInsightsSheet.test.tsx`, `CaptureInsightsButton.test.tsx`, `insightsView.test.ts`.

**One viewer's visits (`shares/viewer_visits.rs`).** A real viewer's row in the Viewers tab opens into `ViewerVisits`: their visits and time over every visit, a bar per page of a document (a skipped page greyed), and each visit newest first, from `GET .../insights/viewers/{viewer_id}?before=` (`share_viewer_visits`, 100 a page, `next_before` for more; the docs and the diff use `before`, not `offset`). Page times that disagree with the page count are dropped. The locked samples never open. Pinned by the module's tests and `ViewerVisits.test.tsx`.

**Insights CSV (`shares/insights_csv.rs`)** is the console's Export CSV (`insights-csv.ts` `fileLinkCsv`): one row per viewer, columns File, Viewer ("Anonymous viewer" without a name), Email (only when some viewer proved one), Viewer ID, Visits, Last viewed, Watched (%), Pages seen, Pages; CRLF rows, a UTF-8 BOM, and a leading `'` on any text cell starting with `=`, `+`, `-`, `@`, tab or CR. Rust reads the rows itself through `share_get_insights`, refuses a locked viewer list (`NOTHING_TO_EXPORT`), and names the file `<name> activity <YYYY-MM-DD>.csv` like the console. Pinned by the module's unit tests.

**Email gates and viewer emails (`shares/gate.rs`, `comment_crypto::open_viewer_email`).** "Ask for email" is the owner's side of a link's email gate (`PUT|GET|DELETE /v1/shares/{token}/gate`), gated on `share_gates`: without it `share_get_gate` answers `offered: false` and `EmailGateSettings` (share dialog's finished file link, Insights' Link settings) draws nothing. Rust parses and checks what the owner typed (`parse_entries`, `is_gate_entry`, the console's rules), refuses on a known free plan (`GATE_NOT_IN_PLAN`, matched word for word by `isGateNotInPlan` for the upgrade card) and words the server's 400 by the entry it names. The lists are also sent as a copy sealed under the owner wrap key (AAD `hippius.share-gate-lists.v1 \0 owner \0 token`), byte-compatible with the console (`the_sealed_copy_matches_the_consoles_bytes`); one that cannot be opened here shows only the counts. A viewer's `emails` on insights are opened with the comment key (AAD `<token>:viewer-email`) and shown only when they hash to the server's `email_check` (`email_check`, hcfs-crypto's `share_email_check`, held to its known answer); a row from another link is never checked with this link's token. A viewer's page count falls back to the link's pages block, which is where the server sends it.

**NDA texts (`shares/nda.rs`).** "Ask to accept an NDA" is the owner's side of a file link's NDA (`PUT|DELETE /v1/shares/{token}/nda`, `GET .../nda/accepts`), gated on `share_nda`; viewers accept on the console's share page. The text is sealed here under the comment key (AAD `<token>:nda-text`, `Purpose::NdaText`) with its BLAKE3 `derive_key("hippius.hcfs.share-nda-text.v1")` hash, byte-compatible with the console's `nda-crypto.ts` (`tests/fixtures/share_nda_vectors.json`, sealed by the console, pinned by `a_text_seals_and_opens_byte_for_byte_with_the_console`). The owner reads the current text back from the accepts listing. `LinkNda.offered` is false on a password link without a text (its key is never here); a text already set can always be removed, on any plan (removal never reads the plan), while setting one is refused on a known free plan (`NDA_NOT_IN_PLAN`, the upgrade card). An accept names a person only by an email that matches the server's `email_check`, else the Viewers tab's name. FE: `NdaSettings` (Link settings and the share dialog's finished file link) and `NdaTab` (shown while the link has a text or any accepts). The tab is a table with Export (CSV of every accept) and a Record per accept, both built and written by Rust (`shares/nda_records.rs`, main window only, from `nda::link_log`, which reads every page with the link's key) in the console's exact layout (`nda-record.ts`: CSV columns, headers, value formats, record lines and order, hashes, file names), so either app gives the same file. The record hashes the text as the viewer read it (placeholders filled) and carries the server's stored BLAKE3 hash; an earlier text's record says the text is not available, since no copy of it is kept. An accept may carry the name the signer typed (`name_ct`, `share_nda_signer_names`), opened with the comment key under AAD `<token>:nda-signer` (`Purpose::NdaSigner`, the bare UTF-8 name, cleaned like any name): it names the row first, fills the CSV's Name ahead of the Viewers tab's names (passed in by the FE), and adds "Signer name: <name>" right after "File:" in the Record, with no such line without one. Desktop has no viewer accept screen (viewers accept on the console's share page), so it never seals a name. Pinned by the module's unit tests and `NdaTab.test.tsx`.

**Saved NDAs (`shares/saved_ndas.rs`).** The owner's reusable NDA texts live in the account's sealed blob `saved-ndas` (`GET|PUT /v1/account/blobs/saved-ndas`, behind `account_blobs` plus `share_nda` or `folder_share_nda`), in the console's exact format (`SAVED-NDAS.md` / `nda-library.ts`): JSON `{version: 1, ndas: [{id, title, text, updatedAt}]}`, sealed with XChaCha20-Poly1305 under BLAKE3 `derive_key("hippius.console.saved-ndas.v1", seed[..32])`, AAD `hippius.console.saved-ndas.v1:<session ss58>`, blob `0x01 || nonce || ct`, standard base64. Pinned by `a_list_seals_and_opens_byte_for_byte_with_the_console` over `tests/fixtures/saved_ndas_vectors.json` (sealed by the console's own code). Every change reads the list, makes one change and `PUT`s over the version read; a `409 version_conflict` reads again and repeats the same change (never writes a list read before the conflict), so two devices saving at once both keep their entry. A blob that does not open here (other key, newer list version) is shown as nothing and never written over (`SAVED_NDAS_UNREADABLE`); a list that would seal past 256 KiB is refused before sending (`SAVED_NDAS_FULL`). While the Drive is locked the list is closed (`open: false`). FE: `SavedNdas.tsx` inside `NdaSettings` (only while its text box is open): "Choose a saved NDA" fills the box, "Save to my NDAs" saves it (over the entry it was chosen from), and "Manage saved NDAs" renames and deletes in the row. A link always keeps its own sealed copy. Pinned by the module's tests and `SavedNdas.test.tsx`.

**Folder link gates and NDAs (`shares/link_ref.rs`, `shares/folder_link_key.rs`).** The gate and NDA commands (`share_get_gate`, `share_set_gate`, `share_remove_gate`, `share_get_nda`, `share_set_nda`, `share_remove_nda`, `share_nda_accepts`, the two NDA exports) take an optional `kind`; `"folder"` names a folder link by its listing's token hash and routes to `/v1/folder-shares/by-hash/{hash}/...`, behind `folder_share_gates` / `folder_share_nda` (`LinkRef`, which re-checks the id, so nothing else is reachable). Absent is a file link, and the FE sends `kind` only for a folder (`kindArg`). Whatever is sealed for a folder link is bound to the hash, as the console seals it: the gate lists' AAD and the NDA text's `<token_hash>:nda-text`. The NDA text is sealed under the comment key of the link's content key (`folder_comment_key_for`): an uploaded copy's own key (keystore or owner wrap; a password or link-secret copy has none here), or for a drive link the drive's file key through `encryption_key_for_label`, the drive found by the link's origin row, else by its wire identity from the raw listing (`owner_ss58`, which hcfs-client drops), and refused unless the resolved identity matches the row, since a text sealed under the wrong key locks every viewer out. `share_set_gate` keeps a file link's key first (`keep_before_gate`); a folder link needs none. FE: `FolderLinkRules` (Ask for email, Allow list, NDA, from `accessRules`, shared with `LinkRules`) in the folder Insights panel's Link settings view (its header's gear, as for a file link: the Insights switch, then the rules; Allow list and NDA open a level further in), and an NDA tab (`NdaTab` with `kind="folder"`, accepts named by typed name, else the People tab's label). Pinned by the `link_ref`, `folder_link_key`, gate and NDA module tests and `FolderInsightsPanel.test.tsx`.

**Links per person are paid only.** `RecipientLinks.in_plan` (`read_switches_in_plan`) is `false` on the free plan and the FE shows the upgrade card in place of the box; `share_add_recipient_links` refuses a known free plan before minting (`RECIPIENTS_NOT_IN_PLAN`), and the server's `403 paid_plan_required` reads the same. Links already made stay listed. Pinned by `RecipientLinks.test.tsx`.

**Rule cards (`shares/rules/`).** The share dialog's finished link and Insights' Link settings show a link's rules as one column of On/Off cards (`LinkRules` over `RuleCards`, words in `ruleSummaries.ts`): Ask for email and Allow list (only where `share_get_gate` says `offered`), NDA, Watermark, Download, Expiry and Password ("Set when the link was made", or "None"). A card's value says what the rule does NOW ("Not asked", "None"), and a rule that is not a switch (Allow list, Expiry, a non-PDF's watermark) has `on: null` and no On or Off. The allow and block boxes are chips (`GateChipsInput`): Rust splits and checks what was typed (`share_parse_gate_entries`, `gate_entries`, the save's own `parse_entries` and `is_gate_entry`), an entry a save would refuse is an error chip in Rust's words, and saving only ever calls `share_set_gate`, so a list change, or a failed one, never turns the gate off. While the Drive is locked (`syncRequiresReauthAtom`: Rust cannot read the account's phrase, so it can neither open nor seal the lists, an NDA text made elsewhere or recipient names), the rows that need it carry a lock (`LinkRule.locked`), one `DriveLockedLine` sits above the cards, and pressing a locked control runs `useDriveUnlock` (`useUnlockThenResume`, the Share dialog's unlock) and carries on only once unlocked; `useUnlockCount` re-reads the gate, NDA, recipients and the panel's queries after an unlock. Watermark is a switch of its own on a PDF where the server has `share_watermark_switch` (`LinkSettingsDefault.watermark`, read from `/meta` `settings.watermark`, a missing one read as `!download`; `SettingsPatch.watermark` is sent only when the owner flips it, since sending it stops the link following downloads; turning it on needs a paid plan, `WATERMARK_NOT_IN_PLAN`); elsewhere it only reads the older rule (a PDF while downloads are off). A recipient link copies a source's watermark only where it was set apart from downloads. Expiry (`ExpiryEditor`) adds "On a date" where the server has `share_expiry_date`: Rust decides the days offered (`expiry_date::day_range`, 2 hours to 365 days ahead), ends the link at the day's last second on this computer (`end_of_day`) and `PATCH`es `/v1/shares/{token}` `{expires_at}` (`share_set_expiry_date`), refusing an answer whose stored end differs from the one sent. File links only; folder links and the chooser keep the presets. A card's editor is pushed in its place with a back arrow; the host hides its other rows meanwhile (`onPushedChange`). `EmailGateSettings` and `NdaSettings` take the card list's `store` (`useLinkGate`, `useLinkNda`) so a card and its editor read one state. Pinned by `LinkRules.test.tsx`, `RuleCards.test.tsx`, `ruleSummaries.test.ts`.

**Links per person and the People tab (`shares/recipients.rs`).** A recipient link (`POST /v1/shares/{token}/recipients`, behind `share_recipient_links`) is a new token over the source link's stored copy: a fresh link secret, the source's share key sealed under it with hcfs-client's folder link envelope, its fetch digest, and the person's name sealed for the owner (BLAKE3 `derive_key("hippius.hcfs.share-link-label.v1", seed[..32])`, XChaCha20-Poly1305, AAD context `\0` owner), byte-compatible with the console's `recipient-label.ts` (`tests/fixtures/share_recipient_vectors.json`, pinned by `a_name_seals_and_opens_byte_for_byte_with_the_console`). Its URL is `#s=`; the secret reaches other devices only as an owner wrap with flag `0x04` and no folder token (`owner_wrap::seal_file_link_secret_with_key`), which `decode_plaintext` still refuses so hydration never reads it as a share key, plus an in-memory copy for this session. The new link starts with its switches off, so the source's on switches (and download off) are PATCHed after. The listing is read as JSON for `link_group`, `link_label` and `settings`, which hcfs-client drops. `GET .../group-insights` (behind `share_group_insights`) becomes the People tab only when the group has more than one live link; on a non-paid plan or with viewers locked it reads counts only, and each viewer's email is checked with its own link's token under the group's one comment key. FE: `RecipientLinks` (share dialog's finished file link, Link settings) and `PeopleTab`. A source with an NDA makes the new link locked (`nda_pending: true` on the `201`): the server cannot copy the text, so `add_people` reads the group's text (`nda_sources`: the source, then its group's other live links, since a locked source has none), seals it for the NEW token and `PUT`s it; a failure leaves the link listed as `ndaPending` (the listing's own `nda_pending`, hcfs #1418; only on a server whose listing omits it, the session set plus each link's `/meta`) with Try again (`share_retry_recipient_nda`) in place of Copy, and the names after it are not made. `403 paid_plan_required` on the create is `RECIPIENTS_NOT_IN_PLAN`, never "sign in again". Pinned by the module's mock-server tests and `RecipientLinks.test.tsx`.

**Link activity notifications (`shares/link_alerts.rs`).** While the app runs, a Rust task reads the owner's file listing every 2 min (only with `share_insights` and `share_listing_counts`) and compares each link's `counts.new_views` with the last poll; the first poll for an account only learns where they stand. New views become one notification per link ("3 new views on deck.pdf"), or one for all past three links, plus a row in the notification center under the "Link activity" category (seeded on in `DEFAULT_PREFERENCES`, so Settings, Notifications has its switch; the OS notification is shown only while it is on). The notification plugin reports no desktop click, so a notification shown while the main window was in the background is remembered for 90 s and the window gaining focus in that time opens the link's Insights (`hippius:open-link-insights` to `TrayNavigationListener`, then `/shares?insights=<token>`, which the Shared Links page opens once its listing has the row). The tray popover's Link activity block reads the last three rows (`link_activity_recent`) and its See all opens Shared Links. Pinned by the module's unit tests, `linkActivity.test.ts`, `TrayLinkActivity.test.tsx`, `useTrayLinkActivity.test.tsx` and `sharesPageInsights.test.tsx`.

## Shared drives (cross-account member drives)

An owner invites another account into ONE drive via a link; the member syncs it locally as a first-class drive that lives in the OWNER's server namespace. Server half = hcfs PR #348 (`drive_members`/`drive_invites`, all routes dark unless the server runs `HCFS_FEATURE_SHARED_DRIVES=1`); desktop plan `docs/plans/2026-08-20-shared-drives-phase2-desktop.md`; UI gated on `SHARED_DRIVES_ENABLED` (`app/lib/featureFlags.ts`), which is `true` on **every lane, production included**, as is `FOLDER_ROLES_ENABLED`. Keep them literals, never `enabledFrom(...)`: the feature ships to everyone, and creating shares is held back by the plan gate below, not by the lane. The console splits create vs use (`SHARED_DRIVES` on in production for joining, `SHARED_DRIVES_CREATE` a separate console launch switch); the desktop has one flag for both. A SECOND gate sits in front of it: the plan (see "Sharing needs Plus, Max or Scale" below). Backend module `src-tauri/src/shared_drives/` (grant crypto + invite/membership IPCs), resolver `src-tauri/src/sync/drive/identity.rs`.

### Sharing needs Plus, Max or Scale

Adding people (emailed invite, drive or folder link, Approve, Change folders) is on the
`duo` (Plus), `max` and `scale` plans; `free` and `solo` (Starter) are out. The rule lives
ONCE, in `billing/sharing_entitlement.rs`, and reaches the FE as `canShareDrives` on
`get_storage_overview`; `useSharedDrivesInPlan` only reads it (there is no TypeScript copy
of the codes). Unknown is permitted, never refused: an empty code (legacy card plan), a code
this build does not know, or a subscription read that failed all read `true` and leave it to
the server's 403 `shared_drives_not_entitled` (`classify_error_status` maps it to
`NotReady(SharedDrivesNotEntitled)`), because hiding a perk somebody paid for is worse than
a click the server answers with the same prompt. `get_storage_overview` records whether each
subscription read succeeded BEFORE its soft defaults, or a failed read would look like Free.

FE (`sharingGate` in `share-dialog/shareDialogState.ts`: `loading | allowed | upgrade`): the
Share dialog and Manage access still open on Free/Starter so an owner who downgraded can see
and remove people, cancel invitations and revoke links; every add-access control gives way to
`NotEntitledNotice` ("Sharing is available on Plus, Max and Scale plans.", "Upgrade plan" to
`BILLING_ROUTE`). While the plan loads, `SharingActionsSkeleton` holds their place so neither
the controls nor the card flash. A 403 from any sharing command (sections via
`onNotEntitled`, rows via `useRowChanges`' third argument) flips the host to the card. The
gate applies to a drive this account OWNS only; another owner's drive is decided by that
owner's plan. The folder-row "Share drive" menu item is deliberately NOT plan-gated
(discoverability). Pinned by the `sharing_entitlement` unit tests, `ShareDialog.test.tsx`,
`ShareDrivePanel.test.tsx` and `useSharedDrivesInPlan.test.ts`.

### A full drive is warned about before the invite

One drive holds at most as many people as its OWNER's plan includes (`duo` 3, `max` 8,
`scale` 20; `sharing_entitlement::people_per_drive`, the server's table) plus any seats
bought for that drive. The server checks it only on ACCEPT (403 `drive_member_limit_reached`,
worded for the invitee by the console's invite page), so the decision "is this drive full"
lives in `shared_drives/capacity.rs` and rides on `list_share_access` as
`ShareAccess.capacity` (`{memberLimit, people, full}`). Its only source is the server's
`GET /v1/drives/{hash}/seats` (owner, or a Manager with `?owner=`): `member_limit` already
includes bought seats and `people` is the server's own count. Do NOT rebuild it from the
member listing and the plan table: that misses bought seats and turns a seats-route outage
into a false "full". No answer is unknown, and unknown is never full; a limit of 0 is the
plan gate's business (the server refuses every mint, a Manager's too, with
`shared_drives_not_entitled`), not "full". Every invite sender
(`mint_invite_link`, `email_drive_invite`) calls `capacity::refuse_if_drive_full` BEFORE the
drive key or `require_session_key`, so a full drive refuses with `NotReady(DriveFull)`
(`DRIVE_FULL`) before any unlock; an email to an address already on the drive (member or
folder holder, case-insensitive) takes no new place and goes through
(`invite_refused_as_full`, over `capacity::emails_with_access`, which also rides on
`ShareAccess.emailsWithAccess`). FE: `addPeopleGate` turns `full` into `DriveFullNotice`
(amber warning, triangle icon) first in the tab box (`ShareTabs`' `notice` slot, under the
tabs, above either form). Wording lives in `driveFullCopy`: title "This drive is full", then
"P of N people, plus you. Upgrade your plan to add more." (owner, filled Upgrade plan to
`BILLING_ROUTE`, beside the words from 640px up, full width under them on phones) or "P of N people, plus
the owner. Remove someone, or ask the owner to upgrade their plan." (Manager, no button),
then "Links you've already shared won't let anyone new in until there's room." P can pass N
after a downgrade and is said as it is.
The By link helper stays under the disabled button. While full, Create link is disabled, and Send and
the role select are disabled unless `isOnDrive` matches the typed address; the "They get
their own invite" hint is hidden. A `DRIVE_FULL` refusal (the backstop) reads "Nothing was
sent. This drive is full." in RED inline and reloads the list. The app does not sell extra
seats, so no sharing copy mentions them. The plans page reads `included_people` ("Share a drive
with up to N people"), which `get_drive_plans` adds per plan from the same table. Pinned by the `capacity` and `sharing_entitlement` unit tests,
`drive_plans` tests, `every_invite_sender_refuses_a_full_drive_before_the_key`
(`tests/shared_drive_wiring.rs`), `ShareDialog.test.tsx` ("a full drive") and
`DrivePlanCard.test.tsx`.

### DriveIdentity resolver — the local label is decoupled from the wire identity

`sync::identity::resolve_drive_identity(pool, account_id, label)` is the single label→wire funnel:

- both `sync_paths.owner_ss58`/`wire_folder_hash` NULL = own drive, resolving to `(account_id, folder_hash(label), false)` — byte-identical to what every pre-shared-drives site derived inline, so existing paths are unchanged by construction;
- both set = member drive resolving to the OWNER's pair with `is_member=true`;
- exactly one set (or malformed) fails CLOSED as `AppError::Db(Decode)` — syncing under a half-resolved identity could address the wrong namespace.

**Call discipline**: resolve ONCE at the top of an operation's funnel (`initialize_sync_inner` does, right after `load_sync_config`) and thread the value down — two resolves in one operation can observe different rows across a concurrent remove/re-add. `resolve_drive_identity_or_own` is the LENIENT variant for labels that may legitimately name a server-only drive with no local row: the remote-browse IPCs (`sync::remote`) and, since remote drives became browsable, the folder-share mint (`create_folder_share_inner` — the mint is metadata-only and its key chain derives from the master, so a local row was never actually required; a member ROW still resolves to member identity and is refused by the owner-only gate). Every other funnel that requires the row must use the strict form. Trade-off accepted at the mint: a stale/typo'd label no longer gets the client-side "Unknown sync folder label" refusal — it reaches the server and fails as `folder_not_found`. `member_row_for_wire_identity` is the reverse lookup (wire pair → local slot, oldest row wins) backing `add_shared_drive`'s idempotency and the `syncedLocally` projection.

ALL engine configs flow through `build_hcfs_config(server_url, bearer, &DriveIdentity)` (`sync/drive/config.rs`) — it sets `ss58_address`/`folder_hash`/`shared_drive_member` from the identity. Structurally-own sites (account-scoped clients, migration pseudo-drive, jobs gated off for members) construct `DriveIdentity::own` with a comment saying why the resolver isn't needed.

### The four land mines

Each is a data-loss bug if a refactor drops its guard.

1. `ensure_derived_mnemonic` (`sync/shared/mnemonic.rs`) compares a folder seal against `derive(local master, label)` and REWRITES it on mismatch — a member's seal holds the OWNER's folder mnemonic by design, so the init funnel skips it for members, and both self-heal paths (`recover_drive`, uninitialized-dir fresh init in `lifecycle.rs`) refuse members with the visible `member_drive_unrepairable` Validation error instead of installing wrong key material.
2. The init `user_id` assert expects the OWNER composite `{wire_ss58}_{wire_folder_hash}` for members.
3. ~12 sites used `folder_hash(local_label)` as the wire hash (remote.rs, folders.rs, recent_uploads.rs, backfills, migration.rs) — a member's local label CANNOT derive the wire hash, so every drive-scoped site routes through the resolver (wiring pinned in `tests/shared_drive_wiring.rs`).
4. Password rotation (`reencrypt_all_folder_mnemonics`) rewrites OWN-drive seals only (member columns NULL in its query) — it re-derives from the local master, which for a member drive would clobber the owner's key.

KNOWN GAP: after a rotation the member seal is stranded under the OLD drive password, so the drive's next init fails unlock and surfaces the unrepairable error — recovery is remove + re-add from "Shared with me" (the grant re-seals under the current password). Rotating member seals in place is the tracked follow-up.

### Grant-blob cross-client contract

`shared_drives/grant.rs` is NORMATIVE:

- passphrase = `hex(HKDF-SHA256(bip39_seed(member_master)[..64], salt=member_ss58, info="hippius-drive-grant-v1"))`
- sealing = `hcfs_client::mnemonic_blob::seal_mnemonic` (Argon2id + XChaCha20-Poly1305) with the MEMBER's ss58 as AAD
- sealed payload = the owner folder-mnemonic PHRASE while the API surface exchanges the 32-byte ENTROPY
- wire form = SealedBlob JSON bytes base64 PADDED standard
- invite fragment = `#k=<base64url no-pad entropy>`

Phase 3 console must copy the KAT vectors verbatim (`grant_passphrase_is_pinned`, `open_grant_frozen_blob_is_pinned` — the frozen blob is the cross-rev data-loss guard). Argon2id is ~1.5s: callers on the runtime MUST `spawn_blocking` seal/open (the `recovery.rs::run_kdf` pattern).

### Three drive roles, and the owner or a Manager manages

A whole drive is shared as Viewer (`reader`), Editor (`writer`) or Manager (`manager`):
`WIRE_ROLES` in `shared_drives/commands.rs` and `DRIVE_ROLES` in
`app/lib/shared-drives/roles.ts`. A FOLDER is Viewer or Editor only (`FOLDER_ROLES`,
`FOLDER_INVITE_ROLES`): the server refuses `manager` on a folder invite and a grant, and
`grant_role` reads it as `reader`. An emailed invitation to a whole drive may be Manager
(hcfs #521): the server makes it single use, 400s a lifetime over one day, and does not
extend it on the first key request, so the recipient has 24 hours to claim and accept.
`resolve_email_invite` clamps it to `MANAGER_INVITE_MAX_SECS` (the omitted 7-day default
would be a 400) and refuses Manager on a folder (`resolve_folder_role`, keyed on the
request's `path_prefix`); the By email tab offers Manager only on a drive
(`emailInviteRolesFor`) and says "Works once and expires within 24 hours, so they need to
join by then" (`emailInviteNote`). A server from before #521 answers a 400
"manager invites must be sent as a link, not by email; ..." and sends nothing;
`classify_email_invite_error` matches that full message exactly (`MANAGER_EMAIL_UNSUPPORTED`)
and words it as "send a Manager link instead" (no capability flag exists to ask first).
`drive_role_from_wire` keeps the three roles and reads anything else as
`reader` in every listing (members, memberships, invites, `fold_share_access`,
`fold_access_panel`, `member_access_for`); `parseDriveRole` does the same on the FE.

What the server lets a Manager do (hcfs `hcfs-server/src/drives/routes.rs`,
`resolve_drive_manager` with `ManagementRequirement::ManagesMembers`, and
`docs/public/api/shared-drives.md`): mint whole-drive links of any role, Manager included
(capped at 1 use and 24 hours, over-cap is a 400, `MANAGER_USES_CAP` /
`MANAGER_EXPIRES_CAP_SECS`), mint folder invites, email invitations of any whole-drive role
(Manager under the same caps), change
anyone's role but their own (to Manager too, and another Manager's), remove members and
folder holders, change a holder's folders, list and revoke invites by id, and seal an
emailed invitation's key (any Manager). Always by naming the owner: `owner_ss58` in a mint
body, `?owner=` on every other route. Not theirs: sealed links and recipient addresses of
invites someone else minted (owner and minter only), their own role, and the owner (no
member row). The mint's plan gate reads the OWNER's plan.

This client follows that. The rule "may this account manage" lives in ONE Rust function,
`manages_drive(is_member, role)` (owner always, a member only as `manager`), asked by
`fold_access_panel` (`can_manage`), `fold_share_access` (`can_manage`, which the Share dialog
reads to show rows read only) and `auto_seal::seal_targets`; the FE mirror is
`canManageDrive`. Every access change resolves through `resolve_managed_target` and names the
owner with `member_owner` (mint, email, approve, revoke, remove, change role, change folders,
list invites); the server decides the role (its refusal is the uniform 404). Reads go
through `resolve_access_target`. `refuse_targeting_the_owner` keeps the owner from being
removed or re-roled. `apply_manager_invite_caps` clamps a Manager link to 1 use and 24 hours
before the request; the Share dialog's By link tab offers only "24 hours" for Manager and says
"Works once and expires within 24 hours. Managers can invite and remove people."
`list_access_panel` asks for invites on a member drive only when the member listing says this
account is a Manager. The sharing marks (`list_owned_drive_sharing`,
`list_owned_folder_sharing`) stay owner-only (`resolve_own_drive`).

Entry points for a Manager match the owner's: the drive list row and "Shared with me" row
show "Manage access" (and a "Manage access" item in the Shared with me row menu, passed only
to a Manager), the drive header shows the role chip, "Shared with N" from the membership's
`member_count` (hidden below `sm`), and "Manage access"; "Share drive…" and folder "Share"
follow `canManageDrive` / `manageableMemberDriveLabels`. A Viewer or Editor gets the role,
"Who has access" (the read-only panel) and Leave; the Share dialog shows them People with
access alone. Plan gate: `sharingGate` asks this account's plan only on an own drive
(`owner` is `ownerIsYou`, never `canManage`); on a managed drive the owner's plan decides and
only the server's 403 `shared_drives_not_entitled` shows the upgrade card. Pinned by
`management_commands_route_through_the_manager_gate`,
`the_owner_or_manager_rule_lives_in_one_place`,
`manager_invites_stay_within_the_server_caps` (`tests/shared_drive_wiring.rs`),
`a_manager_names_the_owner_on_every_management_call` (mock server), the `commands.rs`,
`access_panel.rs` and `auto_seal.rs` unit tests, and `ShareDialog.test.tsx`,
`ShareDrivePanel.test.tsx`, `DriveSharingHeaderMark.test.tsx`,
`SharedWithMeSection.test.tsx`.

The invite URL is assembled IN RUST (`create_drive_invite`): token + entropy exist nowhere else — not in logs (no-secret-log pin in `tests/shared_drive_wiring.rs`), not in another IPC. Invite policy defaults (7d / 50 uses) live in Rust (`resolve_invite_policy`); `http_create_invite` takes non-Option values so no call path can send an omitted field. The FE expiry presets (`shareDriveModalState.ts::INVITE_TTL_OPTIONS`) include "Never expires", sent as the hcfs server's 100-year lifetime cap (`NEVER_EXPIRES_SECS` = 100\*365\*24\*3600 — it must equal the server's `MAX_EXPIRES_SECS` exactly, or the preset 400s at mint time); an OMITTED lifetime still resolves to the finite 7-day default.

Invites are listed and revoked by id (`list_drive_invites` / `revoke_drive_invite`; the panel reads them through `list_access_panel`); the desktop never persists a minted token, and revoking a link is distinct from removing a member (the link still circulating vs. someone already in). **The drive list's badge comes from ONE IPC, `list_owned_drive_sharing`**, which fans out members + invites per own drive and folds them in Rust (`fold_drive_sharing`: a drive is omitted only when BOTH listings fail; unknown is not private). **The drive mark is whole-drive only**: `fold_drive_sharing` counts only invites with no `path_prefix`, and the server's `member_count` already excludes folder holders, so a drive where only a folder was shared carries no drive mark (it used to read "Invite sent"). **A folder shared on its own carries its own mark** from `list_owned_folder_sharing(label)` (owner-only via `resolve_own_drive`, asked ONLY for the drive being browsed, never fanned out over the drive list): `fold_folder_sharing` returns `{path, holderCount, hasInvite}` per folder with a grant on exactly that path (distinct holders) or a folder invite that is still open (`access_panel::invite_is_open`: an emailed invitation not yet accepted, or an `Active` link, the same rows Manage access lists as open). A spent invite never counts, because the email invitation a removed person had accepted stays listed and kept their folder marked over an empty panel (`folder_is_not_shared_once_its_last_person_is_removed`); keys are trimmed + NFC on both sides (`folderSharingKey`). A nested grant marks its own row only (`Clients/ACME` marks ACME, never Clients), and whole-drive people stay on the drive mark, so nobody is counted twice. FE: `useOwnedFolderSharing` (skipped for member/browse labels and until the membership listing settles; empty while loading, so no wrong-mark flash), `FolderSharingMark` on the list row (`NameCell`) and the card (compact: icon + count), each with its own "Manage access" button beside the pill (a `role="button"` span, since both sit inside the row's `<a>`; clicks stop there; accessible name "Manage access for {folder}"; words only when the `@container` name cell is at least `22rem`, an icon below that and always on the card), `FolderSharingHeaderMark` beside the breadcrumb of an open shared folder, and a folder-row "Manage access" menu item; all open `shareDriveModalAtom` with the folder's `pathPrefix`. **Drive-level Manage access (header button, drive list row button) is for a drive shared as a whole only**: both gate on `isDriveShared` over the whole-drive counts, so a drive where only folders are shared offers "Share drive…" and no drive-level Manage access; its folders carry their own. Copy lives in `folderRowSharing.ts` ("Shared with N" / "Shared", tooltip "Shared on its own... The rest of the drive isn't."). `invalidateOwnedDriveSharing` refreshes both query keys. Pinned by `fold_counts_only_whole_drive_invites_on_the_drive`, the `folder_fold_*` tests, `shared_drive_wiring.rs`, and `FolderSharingMark.test.tsx`, `DriveSharingHeaderMark.test.tsx` and `FolderList.test.tsx`. The FE hook `useOwnedDriveSharing` is a TanStack query keyed on the sorted label set; every mint / revoke / remove / re-role calls `invalidateOwnedDriveSharing`. It was a hand-rolled effect whose deps included the labels array, so every drive-page re-render cancelled the fetch in flight and the badge never drew Do not put a per-render array in a fetch effect's deps. `leave_shared_drive` ALWAYS sends `?owner=` (the bare server fallback deletes ALL same-hash memberships) and proceeds to local removal on a domain 404 (owner removed us first). Feature-off servers answer a bare 404 on these routes, mapped by `classify_error_status` to `NotReady(SharedDrivesUnavailable)` so the FE hides the surface instead of erroring.

### Who pays, and who the server is asked about

Storage on a member drive is the OWNER's. Two consequences that are invisible
from the app when they are wrong:

- **The upload pre-flight names the DRIVE, not the caller.** `check_drive_quota_for`
  sends the owner's ss58 and the drive's wire folder hash for a member drive, which is
  what routes hcfs-server to the owner's allowance; an own drive sends the empty hash,
  keeping the server's membership fallback inert. Sending the empty hash unconditionally
  asked about the caller's plan, so a member whose own plan was full could not upload to
  a drive with room. The refusal reads as "my plan is full" whoever's plan it was, which
  is why nobody reports it. The upload commands therefore resolve their drive BEFORE the
  gate; that is the only order in which the gate can name it. That covers the LOCAL ones
  too: `add_file` / `add_files` / `add_folder` get the drive from their sync root
  (`eligibility::member_drive_for_sync_path`, pinned by
  `a_local_upload_names_its_drive_before_the_storage_gate`) and `setup_and_init_sync`
  from its label.
- **A member's click is never judged on the member's own plan.** `useCreditCheck`'s
  Overview gate (no plan, over capacity) is this account's own plan, so an upload click
  that names its drive (`requireUploadRoom(action, full, driveLabel)`) asks
  `check_action_eligibility` with `driveLabel` first; Rust resolves it
  (`member_drive_for_label`) and answers `ownerPays`, and the FE then decides on that
  answer alone. DriveContainer's `isStorageFull` (dimmed buttons, empty state) is off
  inside a member drive (`isMemberDriveLabel`). A refused member write is a
  `Validation` sentence about the drive (`SHARED_DRIVE_FULL`, `SHARED_DRIVE_FROZEN`,
  `SHARED_DRIVE_VIEW_ONLY`), never `StorageLimitReached` and its plan dialog: the
  member's plan neither pays for the drive nor unfreezes it. The pre-flight reads the
  server's member `403`s (`account_read_only` / `account_suspended`: the owner is
  limited, `forbidden`: not a writer) as verdicts for a member drive only; on an own
  drive they still fall open. Pinned by `shared_drives_are_asked_about_their_owner`
  (`drive_quota_enforcement.rs`) and `useCreditCheck.test.tsx`.
- `add_shared_drive` still has no member-side credit gate at all (the init funnel's member
  skip and the server 402 are the authorities).

### The folder key: one resolver, four sources

`remote::drive_key_material_for_label` is the ONLY place that answers "where does this
drive's key live": this account's master for an own drive, the owner-sealed
`enc_mnemonic.json` for a member drive synced here, this account's own grant for
one that was never synced, and (last) a FOLDER grant on the drive, which opens to the
derived file key only. It returns `DriveKeyMaterial::{Phrase, FileKey}`; `encryption_key()`
and `signing_key()` read both from the one value, and `into_phrase()` refuses a folder
grant holder by name, so a whole-drive invite can never carry a folder holder's key.
Uploads, renames, previews and the invite mint all take it from there.

Two rules it exists to hold, both of which failed while there were copies of it:

1. **The encryption key and the manifest SIGNING key come from the same phrase.** They were
   derived separately and only the encryption path had a member branch, so a file on a
   shared drive was encrypted with the owner's key and signed with one derived from the
   uploader's master. Nothing local fails when they disagree.
2. **It reads the drive password WITH the session mnemonic.** The mint's own copy passed
   `None`, so an encrypted password could not be opened and the mint failed outright.

It is derived ONCE per upload, never per file: the grant path is Argon2id, so per-file
derivation cost seconds apiece.

### The browse label

A drive browsed without being synced here carries its wire identity IN its label,
`shared:<owner>~<hash>` (`app/lib/shared-drives/sharedDriveLabel.ts`, mirrored by
`identity::shared_drive_browse_identity`; a test reads the TypeScript's own constants).
**No slash, deliberately**: the label passes through URL parameters and path joins that
split on `/`, and the first cut used `shared://owner/hash`, which came back mangled one
folder below the drive root, un-marked the view as remote, and silently dropped uploads
into the LOCAL flow.

`resolve_drive_identity_or_own` recognises it before the row lookup, so every label-keyed
path is addressed correctly without being threaded individually. That matters because the
fallback answers with THIS account's namespace, which is a wrong answer no error reports:
the write succeeds, in the wrong drive.

### Member init skips

All inside `initialize_sync_inner`, gated on `identity.is_member`, each with an intent comment: `ensure_derived_mnemonic` (land mine 1), `spawn_folder_registration` (server rejects a member registering the owner's folder), `spawn_default_recovery_binding`, and both backfills — which STAMP their flags rather than merely skipping, so the per-cycle folder-entity sync (gated on the backfill flag) needs its OWN member gate; that gate is load-bearing, not belt-and-suspenders. Pinned by `tests/shared_drive_wiring.rs` (guard-site counts) and the mock-server suite `tests/shared_drive_server_mock.rs`.

### Revocation

hcfs-client substitutes `SHARED_DRIVE_REVOKED_MARKER` (re-exported in `sync/projection/events.rs` with a wording drift guard) into the `SyncError` event when a member drive is confirmed gone from a successfully fetched listing.

Desktop routing: `classify_sync_error` (`tauri_bridge.rs`) checks the marker BEFORE the `error_notify` gating → `handle_shared_drive_revoked` → the `revoked_notify` latch (threshold 1 — revocation is definitive, not flaky; the latch exists because the engine re-emits the error every retry cycle) fires ONE persisted "Sync Failed" notification + `teardown_revoked_drive`, which suspends via the SAME `suspend_drive_inmemory` funnel as `pause_drive` but writes NO `is_paused` (the drive is dead, not paused) and emits `DriveStatus::Error { "Access to this shared drive was removed" }`. FE: the third `DriveStatus` state renders through the shared `driveRowStatus.ts` resolver — an error row with a Remove affordance. The latch is in-memory, so ONE re-notify per launch is deliberate, and a brief Active→Error flap on relaunch is expected, not a bug: init succeeds from the local seal, then the first cycle re-detects the revocation.

**The marker fires on both real revocation shapes** (hcfs PR #349, pin `ab4b5cd`): hcfs-client's `check_and_recover_remote_folder` runs a **two-stage arbiter** for member drives — stage 1, the owner-scoped `/list_folders/{owner}`, catches drive DELETION (the dangling membership row still authorizes the listing, which 200s WITHOUT the folder) and multi-membership removal; stage 2, consulted only when the listing itself comes back forbidden-shaped, fetches `GET /v1/drive-memberships` with the MEMBER's own bearer (never 403s a live account) and confirms revocation on a 200 without the `(owner_ss58, folder_hash)` row — the single-membership removal topology, where the listing gate answers the same uniform 403 and cannot arbitrate. Fail-closed both ways: a 403 alone never confirms (a membership-DB outage yields the same 403), and any stage-2 fetch failure stays transient with the ORIGINAL error. The live e2e's two assertions REQUIRE marker equality, so an arbiter regression fails the live lane. Either way the member's local files are never touched.

### Link-secret invites (hcfs #686)

A legacy copy-link invite's fragment (`#k=`) is the drive entropy, or a folder invite's derived file key. Once the server advertises `drive_invite_link_envelopes` (`ServerCapabilities`; a server flag, turned on after the console can open the new links), a mint carries `#i=<link secret>` instead: the secret is DERIVED from the drive entropy and the token (hcfs-client `derive_invite_link_secret`), so any client holding the entropy rebuilds the same link from the listing, and the server keeps the invite's key sealed under it (released by `GET /v1/drive-invites/{token}/link-key` only to a signed-in account that could accept). Mailed invites never had a fragment and are unchanged.

- **Mint**: `mint_invite_link` creates the invite as before, then `finish_invite_link` (the HTTP seam the mock suite drives) seals the key with hcfs-client's `mint_invite_link` and stores it with `PUT /v1/drives/{fh}/invites/{id}/link-envelope` (`?owner=` for a Manager). A failed store REVOKES the invite: the token exists nowhere else and a `#i=` link without its envelope never opens. A folder grant holder has no entropy (`invite_link_entropy`), so its folder invites stay `#k=`. The sealed-token seal-back is unchanged.
- **Rebuild**: `open_invite_links` rebuilds `envelope` rows as `#i=` (`rebuilt_invite_url`); without the entropy such a row stays locked rather than falling back to `#k=`.
- **Replace** (`replace_drive_invite`): offered on a live legacy row (`invite_replaceable`) when the server mints link-secret invites and this account holds the entropy, never from inside a folder grant. It mints the same drive or folder with the same role and what the old link had left (`replacement_policy`), takes the new link back if it came out `#k=`, then revokes the old one; a failed revoke is reported (`oldInviteRevoked: false`). FE: "Old invite link" badge and the Replace item key on the row's `replaceable` (`AccessPanelRows.tsx`); `ShareDrivePanel.test.tsx` "old invite links".

### UI

`SHARED_DRIVES_ENABLED` gates only the ADDITIVE surfaces — the "Share drive" menu item + `ShareDriveModal` (invite mint + members tab), the "Shared with me" sections, the owner badge.

**Shared drives are listed only on the Shared Drives page** (`/shared-drives`, sidebar entry
under Drive, `featureFlag: "sharedDrives"`; `shared-drives/SharedDrivesView.tsx`). The Drive
page does not list drives shared with this account. ONE list, the console's: own drives
shared as a whole (`isDriveShared`, drawn by the Drive page's `FolderList` with `bare` and
`markOwned`, the Owner chip), then the drives and folders shared with this account
(`SharedWithMeSection` with `variant="rows"`, handed the page's `useDriveMemberships` fetch so
the tab counts and the rows read one answer). `useDriveMemberships` reads the ONE memberships
query (`sharedDriveMembershipsQueryOptions`, also behind the row badges), refetched on mount;
every leave and join (Manage access, the row menu, Settings, Sync locally) calls
`refreshSharedWithMe`, which invalidates it and the folder-grant query. A page-private copy of
the listing kept a drive just left from Manage access on screen, still opening it. Quiet underline tabs (`ui/tabs/UnderlineTabs`,
the console's: All / Shared with you / Shared by you, count pills, roving tabindex with
Left/Right/Home/End, short labels "With you" / "By you" below `@2xl` of the scroll area's
container while the accessible name keeps the full label and count) show once BOTH kinds have
answered and anything is listed, even with one kind, so an empty tab can say what goes there
(`showSharedDrivesTabs`); with nothing either way they hide and the filter reads as All
(`effectiveSharedDrivesFilter`). A kind that failed has no count pill, and neither does All
(`sharedDrivesTabCount`): a "0" there would claim nothing is shared. "Total size:" / "File No:" sum the drives the current tab
shows (`sharedDriveListTotals`: a drive nobody could size is left out, never counted as zero;
all unknown is a dash; own drives from the drive listing, joined drives from
`useSharedDriveStats`, folders from `useFolderGrantStatsList`, which shares the rows' cache
keys); they sit on the right of the tabs row from `@2xl` and on their own line above it
below that, and show only while the tab has rows (an empty or failed tab has none). One pager (`SHARED_DRIVES_PAGE_SIZE`, which is `DRIVE_LIST_PAGE_SIZE`, 10, the console's;
the Drive page's `FolderList` pages by the same constant, while Settings keeps the default
`FOLDER_LIST_PAGE_SIZE`, 8, because "Shared with me" still sits under its list; `FolderList`
keeps its page state on the clamped page, except while loading) windows the sequence own-then-joined (`sharedDrivesPageSlices`) on
every tab, is drawn only when the tab holds more than a page, resets to page 1 on a tab
change, and the page state follows the clamped page when drives go away (leaving the last
drive on the last page). The list area is ONE pure decision, `resolveSharedDrivesContent`
over each kind's `{status, count}` (`sharedByYouStatus`, `sharedWithYouStatus`): rows win
(placeholder rows for a kind still loading, a `role="alert"` line with Try again for a kind
that failed); no rows and a kind loading is the skeleton; no rows and a kind failed is
`SharedDrivesLoadError` (Try again; offline copy from `useIsOnline`, and the page retries by
itself on reconnect), NEVER an empty state; only then `ShareADriveEmptyState` for the scope
(nothing either way: "A place for teamwork"; "Shared with you": where invites land, no
button; "Shared by you": Share a drive), docs link
`https://docs.hippius.com/use/desktop/shared-drives` opened with `openUrl`. An empty state
also waits for the plan, since it words its button by plan. "Shared by you" is an error, not
none, when the drive listing threw or came back with `remoteFailed` (`get_sync_folders_with_stats`
keeps the local rows when the server listing fails, so a server-only drive is missing), the
sharing query failed, or own drives exist and not one got an answer (`list_owned_drive_sharing` drops a drive whose listings both failed and still
answers OK, and own-drive resolution is local and lenient, so only the network drops all).
"Shared with you" is an error on a failed memberships or folder-grant fetch (`useMyFolderGrants`'
`isError`); a feature-off server is a quiet none. The page's queries run with
`networkMode: "always"`: they are local IPC calls Rust answers offline, and the default mode pauses
them while the OS reports no connection, which held the skeleton forever. Copy lives in `sharedDrivesCopy.ts`. Settings keeps `SharedWithMeSection`'s own quiet, rows-only card.
A row opens its drive ON THIS PAGE, never on `/files` (`sharedDrivesDriveRoute`: browse label,
`openRemote`, plus `openName`, shown in the breadcrumb only for a shared label,
`browseNameFromUrl`): the page renders `SharedDriveOpenView` (the Drive container under
`SHARED_DRIVES_DRIVE_ROUTE`, `basePath` `/shared-drives`, `parent` "Shared Drives") while
`isDriveOpenInUrl` says a drive is open, keeping the list mounted but hidden (attribute AND
class) so Back returns to the same tab and page. With a `parent` the container keeps the drive
in the URL at its root too (`urlAfterOpen`, `driveRootHref`) and starts in it
(`initialDriveView`), so a reload keeps the drive and the trail; the root crumb and Back from
the drive's root push `parent.href`; every folder link builds on `useDriveRoute().basePath`
(`generateFolderUrl`'s `basePath`), since one hardcoded `/files` drops the user onto the Drive
page. The drive crumb's name falls back to the membership's `displayLabel` or the grant's
folder name when the URL no longer carries `openName` (a reload inside a folder). Opening from
Settings still uses `sharedDriveRoute` (`/files`). Pinned by `driveTrail.test.ts`,
`sharedDrivesPage.test.tsx`, `breadcrumbRoot.test.tsx`, `breadcrumbBack.test.ts`. "Share a drive"
(`ShareADriveButton`) sits on the right of the page header (`renderHeader` hands it to
`PageHeader`'s `actions`) and follows `sharingGate({ owner: true })`: a placeholder while the
plan loads; on Free/Starter the same words with a "Plus" pill, a hover naming Plus, Max and
Scale, and a click to `BILLING_ROUTE` (never the picker); on a plan that shares, a filled
primary button that opens `share-drive-picker/` (`ShareDriveFlow` + `ShareDrivePicker`): own drives
only (`folderRows` without `ownerSs58`), "Shared with N" / "Shared" / "Not shared" from
`useOwnedDriveSharing` (unknown says nothing), search above `PICKER_SEARCH_THRESHOLD` (6), and a
`+ New drive` `primaryOutline` button on the search row (full width under it below `sm`),
offered only when the plan shares; with no drives it is the footer's main action instead, and
on a plan that does not share the empty state shows `NotEntitledNotice` rather than any way to
make a drive. The list's scrollbar has its own lane (`.scroll-gutter` in `globals.css`: a styled,
never-overlay WebKit scrollbar plus `scrollbar-gutter: stable`, pulled into the dialog's side
padding by `-mr-3.5 pr-1.5`), because a macOS overlay scrollbar drew over the rows. The plan
gate is `sharingGate({ owner: true })`, so Free/Starter get `NotEntitledNotice` (its Upgrade
plan goes to `BILLING_ROUTE`) and no Continue. Continue CLOSES the picker, then sets
`shareDialogAtom` exactly as the row's "Share drive..." does, so there is never a dialog over
a dialog. **New drive never asks for a local folder**: it is a name step inside the same
dialog (`useNewDriveStep`; Back or Escape returns to the list, nothing closes while it
creates), and Create drive calls `create_cloud_drive` (`sync/fileops/cloud_drive.rs`), which
registers the drive the way the console's New drive does: `register_folder` with
`folder_hash(name)`, the name verbatim as the label, and this computer's device name, so the
console, mobile and desktop all see one drive and its key derives from the master and the
label on first use. Then the picker closes, every drive list is refreshed
(`triggerSyncPathRefreshAtom`) and the Share dialog opens for it like Continue. It lists as
"Not synced here"; "Sync to this computer" in its menu binds it to a folder later. Registering
is an upsert keyed on the hash, so Rust refuses a name any drive already answers to (local
label or folder name, server label or hash, NFC and case-insensitive) against a FRESH server
listing, and an unreadable listing stops the create rather than guessing. Rust also owns the
name rules (the console's, plus a name `sanitize_label` cannot empty, so the drive can be
synced later) and every refusal's sentence (offline, read-only or suspended account, 402),
shown under the field. The command itself has no plan gate (making a drive is open to every
plan, as on the console); the picker only offers it on a plan that shares, and the invite
mint stays the server's call. Pinned by the `cloud_drive` unit and stand-in-server tests.
Joining is open on every plan (the owner pays), so drives shared WITH a Free account list and
open as usual. Pinned by `ShareDrivePicker.test.tsx`, `SharedDrivesView.test.tsx`,
`sharedDrivesState.test.ts`, `sharedDrivesCopy.test.ts`, `ShareADriveButton.test.tsx`,
`underlineTabs.test.tsx`, `scrollGutter.test.ts`, `ShareADriveEmptyState.test.tsx`,
`SharedWithMeSection.test.tsx` and `sharedWithMeState.test.ts`.

**Added by: one rule for the column and the filter** (`lib/shared-drives/uploaderFilter.ts`:
`uploaderKind`, `matchesUploader`; Rust `uploader_search_values` in
`sync/fileops/recent_uploads.rs`). The column shows a file with no uploader recorded as
"Owner"; the server matches one exact `uploaded_by` and never matches a missing uploader to an
address. So on a drive somebody else owns, the owner option is TWO searches in
`search_files_in_drive` (the address and `_none`), each read from row 0 to `offset + limit`
(capped at `MAX_MERGED_ROWS`), merged in the server's order (`compare_search_hits`: the sort
column, `created_at` desc by default, then `path_hash`), deduped by path hash, then cut. When
the viewer is the owner the option is "You", recorded rows only, one query. The FE filters the
result with `matchesUploader` too, so a row is never listed under someone the column would not
name. Accounts are compared by decoded public key, never text: `same_account` (subxt
`AccountId32`) in Rust, `lib/utils/ss58.ts::sameAccount` in TypeScript. Options come from
`buildUploaderOptions`: You, "name (owner)" (owner name from the membership or folder grant),
members by name, a middle-shortened address only without a name, then "Not recorded (shown as
Owner)". Pinned by `uploader_merge_tests`, `uploaderFilter.test.ts`, `ss58.test.ts`,
`addedByOptions.test.ts`.

**A folder grant row shows the folder's own size** (`folder_grant_stats` in
`sync/fileops/remote.rs`, `useFolderGrantStats`): a holder may browse at and below the grant,
and each subfolder row of `/browse` carries its subtree totals, so the folder's totals are its
subfolders' totals plus its own files, paged at most `MAX_STATS_PAGES` (then `truncated`,
shown as "at least"). Never the drive's totals. Skeleton while loading, dash on failure. No
member count on a grant row: the server does not expose how many people reach a folder.

**Member-row menu gating is deliberately NOT flag-keyed**: `resolveFolderMenuPlan` keys on the row's `ownerSs58` data alone, so a post-release flag rollback can never restore "Delete from Server" (wrong wire identity) or a plain Remove (leaves a live membership) on an existing member row; `leave_shared_drive` stays wired unconditionally. IPC wrappers in `app/lib/tauri/sharedDrives.ts`.

### v1 scope cuts

Deliberate, documented where they bite: no folder-entity materialization on member drives (empty folders from the owner don't appear on member devices; files sync fully), no member migration/selective-sync-exclusions surfaces (member FOLDER links are allowed for Editors, see "Member mint"), membership fetch is FE-on-demand, never wired into `restore_session` (the login path's hang-proof timeout discipline is not risked for a listing), and the files-page stats join leaves member rows blank.

**Caution**: `recent_uploads.rs`'s `hash_to_drive` map still keys drives by the label-derived hash — safe ONLY because member drives are excluded from the search surfaces in v1. If member drives ever reach search/recent-uploads, that map must move to the identity columns or member hits will mis-join.

### Folder roles (HCFS #475)

`shared_drives/folder_roles.rs` holds the WHOLE contract in its module doc (capabilities
`folder_grants` / `folder_grant_writes`, Viewer or Editor folder invites, the exact refusal
messages, no holder role change, what a writer holder may do). The hcfs pin is at #475's
merge, whose sync places a download at the path that hashes to its file id (the decrypted
path, else the server `relative_path`).

Replacing a holder's folders (`replace_folder_grants`, the panel's Change folders) can ADD
folders: `role` applies only to added folders, held ones keep theirs, and the response's
`roles` (same order as `path_prefixes`) is what was stored. "writer folder grants are not
enabled" maps to `FolderEditorInvitesUnavailable` (`classify_folder_grant_refusal`). A
grant's write controls key on `MyFolderGrantInfo.canWrite`, decided in Rust
(`grant_can_write`: Editor, `folder_grant_writes` on, not frozen), because a writer grant
cannot write while the flag is off. There is no remote delete on the desktop, for grant
holders or anyone else browsing a drive without syncing it.

**A folder share can never become a whole-drive invite.** A folder mints only through
`create_folder_invite` (path REQUIRED, planned by `plan_folder_invite` before any request;
the drive command takes no folder). No folder request, link or mail, is sent to a server
whose capabilities lack the `folder_grants` KEY (`folder_grants_known`): such a server
ignores `path_prefix` and would mint or mail a whole-drive invite. A mint that does not
echo the folder is revoked and refused. FE: the Share dialog treats `pathPrefix`'s PRESENCE as
"folder" and never calls the drive command for one; the manage panel's invite is always
whole-drive. Pinned by `a_folder_invite_can_never_go_out_as_a_drive_invite` and
`tests/shared_drive_folder_roles_mock.rs`.

**The Share dialog keeps the two invite kinds apart** (`drive/share-dialog/`, opened by
setting `shareDialogAtom`). Top to bottom: one box with two tabs, By email | By link
(`ShareTabs.tsx`, the accessible mode of `components/ui/tabs/TabList` over `TabPanel`s),
then People with access, then Done. The dialog opens on the tab used last this session
(`shareDialogTabAtom`, memory only, By email by default); Manage access's "Invite" sets it
to By email and "New link" to By link before opening. Both panels stay mounted (a typed
address survives a switch) and the inactive one is hidden by attribute AND class, since a
flex panel would otherwise beat `[hidden]`. On a plan without sharing the upgrade card
replaces the whole box. A folder without folder roles keeps the By email tab with the
folder-email "coming soon" notice. By email calls only `email_drive_invite` (the address
checked as typed by `check_invite_email`; the role and Send appear once the field has
text); By link calls only `create_drive_invite` / `create_folder_invite` and describes the result
from the `role` / `expiresInSecs` / `maxUses` the mint returns, which are what was SENT
after Rust's defaults and caps, and revokes it by the returned `inviteId`. One mixed form
let a typed address silently turn a link into an email invite. Refusals route on the
subkind to inline notices (`shareDialogState.ts::noticeForError`), never a toast. Each
success bumps `driveInvitesVersionAtom`, which reloads an open Manage access panel.

**People with access comes from one Rust fold, `list_share_access`** (`fold_share_access`):
owner, whole-drive members for a drive, holders of a grant AT OR ABOVE the folder for a
folder (`prefix_covers`, nearest grant wins), and live emailed invitations for exactly that
drive or folder. Role change, remove, cancel and approve are PESSIMISTIC: the row says
"Saving…" / "Removing…" until the command succeeds and the listing is read again, and a
refusal leaves the row as it was with "Couldn't change access for <name>. <reason>". A
demotion is confirmed first (the server revokes links as part of it). Six rows at most,
then "+ N more · Manage access" to the panel. Pinned by
`share-dialog/__tests__/ShareDialog.test.tsx` and the `fold_share_access` unit tests.

**Never a second dialog over the Share dialog or the panel** (the panel is itself a Radix
dialog below the desktop breakpoint). Remove, a demotion, Cancel invite, Revoke and Leave
ask IN THE ROW (`share-dialog/RowConfirm.tsx`; Leave in the panel footer): the row keeps
its avatar and name, swaps its subline for a short question ("Remove <name>'s access to
this drive?" / "...to this folder?", plus "They also lose any other folders on this drive
shared with them." only when they hold more than one) and its right side for the
destructive button and Cancel. The confirm button takes focus; Escape (caught on the window
in the capture phase, ahead of Radix's document listener, so it never closes the dialog)
or Cancel puts the row back and focus returns to the `ROW_TRIGGER` control. One
`RowConfirmProvider` per list (the panel has one for the rows and the footer), so only one
row asks at a time. Change folders (`access-panel/ChangeFoldersView.tsx`) is a view in
place of the panel's list, with Back, like a group's full view. The People column ends
flush right: `ROLE_SLOT` is `justify-end`, `ROLE_TEXT` right-aligned, the quiet role select
pulled right by its own padding (`FLUSH_SELECT`), and a folder holder's Remove (red text,
`DANGER_TEXT_BUTTON`) comes after the role, last.

**An emailed invitation is pre-sealed at send** (hcfs #514, invite key directory,
`docs/plans/2026-09-28-invite-key-directory-design.md` in hcfs). Every account publishes an
X25519 invite key, `blake3::derive_key("hippius.hcfs.invite-account-key.v1", seed[..32])`:
`invite_key::account_invite_public_key` delegates to `hcfs_client::client::invite_key` (needs
the hcfs pin at or after a954460d; the frozen vector shared with the console stays pinned here
and in `hcfs_contract.rs`). The auto-seal task PUTs `/v1/account/invite-key` (body is hcfs-shared's
`PublishInviteKeyRequest`) once per account per sign-in (`InviteKeyPublishMemo`: a failed publish
is not recorded and retries next pass, sign-out clears it), only while a session mnemonic is in
memory, never prompting; `recover_mnemonic` calls `invite_auto_seal.unlocked(account)`, which
forgets the account and nudges, so a session that started locked publishes right after the unlock.
**A locked app sends no email invite**: `email_drive_invite` checks `require_session_key` last before
the mint and answers `NotReady(NoEncryptionKey)`; the Share dialog (`InvitePeopleSection` +
`useUnlockThenResume`) opens the same unlock as Manage access's locked links (`useUnlockFlow`) and
re-sends once when the recovery dialog closes; a cancelled unlock is refused again the same way, so
nothing is sent and the address stays. Refusals that need no key (bad folder, no folder invites on
the server) come back before any unlock. After the mint, `email_drive_invite` reads `recipient_key`
and seals to it through the same `invite_seal_keys` + `seal_invite_row` path Approve uses, so a
recipient with an account joins with nobody online. `recipient_key` is a real key or a server decoy,
indistinguishable by design: always seal, never branch on it. A folder key is pre-sealed only when
the mint echoed that exact folder (`preseal_row`, fails closed). Best-effort: any error, a stale row
or no key leaves the handshake below, and `EmailInviteResult.presealed` is `false`
(`preseal_landed`), which the dialog words as an info toast, "They may need approving when they open
it." A pre-seal does not change the listing: the row stays `sent` until the recipient claims, then
lands `sealed` ("Approved, not joined yet") with no `awaiting_seal` step, so the pending copy needs no
pre-seal state (and could not have one: a decoy looks the same). The envelope refuses a low-order
recipient key (`was_contributory`), whose seal would open under `HKDF(0, invite_id)`. Pinned by the
`invite_key`, `preseal_row` and pre-seal mock-server unit tests in `commands.rs`, the publish-memo
tests in `auto_seal.rs`, `an_email_invite_needs_the_key_before_it_is_sent_and_preseals_like_approve`,
`email_invite_mint_and_invite_key_publish_wire_pinned`, and `emailInviteUnlock.test.tsx`.

**Emailed invitations are approved automatically while an owner or a Manager is signed in**
(`shared_drives/auto_seal.rs`). An opened invitation (`awaiting_seal` with a
`requester_pubkey`) is sealed and PUT by a Rust background task, the same way Approve
does it: keys from `invite_seal_keys`, sealed and posted by `seal_invite_row` (derived
file key for a row with `path_prefix`, entropy otherwise), the only two helpers
`approve_email_invite` uses too. Safe without a click because the server lets only the
invited mailbox publish the key (HCFS #480). Rules: drives this account owns
(`/list_folders` in its namespace) or manages (`/v1/drive-memberships` with role
`manager`), chosen by `seal_targets` through `manages_drive`; a managed drive's invites are
listed and sealed with `?owner=` (`member_owner`), and its key comes from the owner's seal or
this account's grant through the same `invite_seal_keys` funnel;
NEVER prompts (no session mnemonic is a quiet pass, `recovery_lock` is `try_lock`ed);
plan gate `fetch_can_share_drives` for OWN drives only (same inputs and rule as
`get_storage_overview`, cached 10 min, re-read on a nudge; a managed drive follows its
owner's plan, which only the server knows); one attempt per `(invite_id, pubkey)`, forgotten on
stale or transient failure; folder rows only when the FE passes `FOLDER_ROLES_ENABLED`.
Cadence (`next_delay`, pure): 15 s while any owned or managed drive has an emailed invitation `sent`
or `awaiting_seal`, 3 min otherwise or when unavailable, errors back off 30 s doubling to
5 min. Started by `InviteAutoSealListener` (protected layout, behind
`SHARED_DRIVES_ENABLED`), stopped by `logout_full` and on unmount, ends itself when the
session account changes. `email_drive_invite` nudges it in Rust; Manage access nudges on
open. Each delivery emits `shared-drive:invite-key-delivered`; the listener toasts
"{email} can join {drive}." ("Someone" when the address is hidden), bumps
`driveInvitesVersionAtom` and `inviteKeyDeliveredVersionAtom` (the Share dialog reloads
on it) and invalidates the sharing badges. The row copy is "Opened · they join while the
app is open" (panel pill "Opened"), with Approve kept as the fallback. Pinned by the
`auto_seal` unit tests and `automatic_delivery_uses_the_approve_path_and_the_manager_gate`.

**The Manage access panel is one list, from one Rust fold** (`ShareDrivePanel.tsx` +
`drive/access-panel/`, `list_access_panel` in `shared_drives/access_panel.rs`), for a
drive or, when the target carries `pathPrefix`, one folder. People (owner, members,
folder holders tagged with their folder; a folder panel lists whole-drive members as
"Has the whole drive"), Pending invites, Links (working ones with usage, expiry and
maker; ended ones folded into one line). Link status, usage percent, never-expires
and seconds left are decided in Rust against the clock; TypeScript only words them
(`accessPanelView.ts`, words shared with the console's panel). `can_manage` is the
owner or a whole-drive Manager (`manages_drive`): everyone else gets the people read only
and Leave, and a drive they do not manage is never asked for invites. Sealed links open through `open_invite_links` (shared
with `list_drive_invites`), which also reports a missing drive key; the panel then shows
"Links are locked…" and routes Unlock through `useUnlockFlow` (the sync banner's flow),
reading the list again once the recovery dialog closes. Rows reuse the Share dialog's
`MemberRow` / `PendingRow` / `useRowChanges`, so changes are pessimistic in both. Each
group comes newest first from Rust (you, then most recently joined; invitations and links most recently created) and the main view draws its first
`PANEL_PREVIEW` rows (6 people, 3 pending invites, 10 links; ten or fewer links draw with no
"Show all"), a jump bar (owner: when more than one group has rows; a member sees "People N" only past
`MEMBER_JUMP_BAR_MIN_PEOPLE` (5) people, the console's rule) and "Show all N …", which opens that
group's full view in place of the list. Main-view links are the full view's `LinkRow` (one row
shape in both views): title and meta line, a usage bar, then the link field (key hidden, Copy; or
blurred with Unlock while locked), beside the Revoke menu. The ended-links fold lists
`ENDED_LINKS_PREVIEW` (6) before its own "Show all". The full view is
search, filter chips and a windowed list (`useWindowedRows`; no virtualization dependency), with the
same pessimistic actions because busy and refusal state live above both views. Searching and
filtering there is presentation over rows Rust already sent. Every person row is avatar, a
`min-w-0 overflow-hidden` words column whose lines shorten, and a fixed 98px role slot
(`ROLE_SLOT`), so a long name cannot run under the role select. A name, address or email is
shortened in the MIDDLE by `ui/MiddleTruncate` (fit by `lib/utils/fitMiddle.ts`: an email keeps
its domain, an ss58 both ends), handed the full value, never CSS `truncate` and never a
pre-shortened string, which together drew "5DSQ…5…"; "(you)" sits outside it, `shrink-0`.
Pinned by `share-dialog/__tests__/identityLines.test.tsx`, `access_panel.rs` unit and wire
tests and `drive/__tests__/ShareDrivePanel.test.tsx`.

**Refusals are "coming soon", mapped in Rust.** The server words them as `400 bad_request`
plus a message, so `classify_folder_invite_refusal` / `classify_folder_email_refusal`
match the message EXACTLY and return `NotReady(FolderInvitesUnavailable |
FolderEditorInvitesUnavailable | FolderEmailInvitesUnavailable)`; `503` mail-off is
`EmailInvitesUnavailable`. The FE dispatches on the subkind only.

Manager is not a folder role: `grant_role` reads it (and anything unknown) as `reader`, so a
holder is never manageable. `in_scope` only narrows `list_drive_folder_grants` when read
from inside a granted folder. Listings are normalised before parsing
(`default_missing_grant_roles`).

A granted folder is browsed under `grant:<owner>~<hash>~<hex(path)>` (mirrored by
`sharedDriveLabel.ts::makeFolderGrantLabel`). It resolves to the owner's identity like a
`shared:` label, and `identity::rooted_path(label, rel)` puts the grant in front of every
view-relative path: browse, upload, new folder, rename, share by link, folder invites.
That join lives in ONE function so no IPC addresses a same-named folder at the drive
root. FE gate: `FOLDER_ROLES_ENABLED` (on in every lane) alone.

## Folder share via link (live browsable)

A folder inside a synced drive is shared as a LIVE link, not an artifact. One metadata POST against the server's `/v1/folder-shares` mints a token scoped to `(folder_hash, path_prefix)`, and the recipient browses the folder's CURRENT contents — and downloads files — through the console's `/share/folder/{token}` page: the drive's existing ciphertext streams to them, nothing is packed or uploaded, so minting is instant regardless of folder size and later changes DO appear in the link. The URL fragment carries either the drive's DERIVED file key (legacy `#k=`, or `#p=` password-wrapped) or, once the server advertises `folder_share_link_envelopes`, a per-link secret (`#s=` / `#sp=`, below); the server never sees plaintext either way. This replaced the zip-snapshot pipeline (`zip_dir.rs`, preflight, settled-folder guard — all deleted); `FolderSettlement` survives only for folder RENAME.

### Mint funnel

`shares/commands.rs::create_folder_share_inner`. EVERY gate lives in the inner funnel, not the IPC — the macOS Finder right-click (`finder_bridge/dispatch.rs`) calls it directly, the same lesson the zip pipeline learned.

Gates: `require_folder_shares_supported` (the IPC's own authority, independent of the FE gate), the member branch (below), and `folder_share_path_prefix` (mirrors `resolve_inside_sync_root`'s component rules WITHOUT touching disk: the mint is metadata-only, so a cloud-only folder is shareable; `""` shares the whole drive).

Two zip-era guards are deliberately ABSENT: no settlement check (the recipient browses the SERVER's state, so a half-synced local copy cannot corrupt the share) and no billing-eligibility gate (nothing is uploaded).

The file key comes from the canonical `sync::remote::encryption_key_for_label` chain, and the client must be DRIVE-scoped (`sync::remote::build_client`) — the share flow's account-scoped label-less client is refused with `MissingFolderHash` because `create_folder_share` sends the folder hash from the client CONFIG. An OUTSIDE-drive folder from Finder never reaches this funnel; it is uploaded as a copy (next section). The create-path 404 `folder_not_found` slug maps to a "let it finish a sync" `Validation`, discriminated from a bare 404 (feature-off server).

### Outside-drive folder from Finder: an uploaded copy

A folder outside every drive has no server-side records to browse, so `finder_bridge/dispatch.rs::share_for_path` sends it to `shares/outside_folder.rs::share_outside_folder`, which uploads a copy under the link's own key (hcfs `create_upload_folder_share`); the server deletes the copy when the link expires or is revoked.

- **Funnel order:** capability `upload_folder_shares` → `refuse_a_folder_holding_a_drive` → display name → `folder_scan` (drive-upload skip rules from `pathops::visible_children`, off the main thread via `scan_until_dropped`) → `require_eligible(Sharing, scan.total_bytes)` → `create_upload_folder_share` → owner wrap. An older server refuses before the disk is walked, and the quota gate needs the scan's real bytes, so an over-quota account uploads nothing. Pinned by `the_funnel_gates_before_it_uploads`.
- **A folder that holds a drive root is refused, in the funnel and in the chooser** (`dispatch::drive_holding_refusal`): the walk would re-upload that drive's files, billed again, without its `.hippius/exclude` rules, and a shared drive's files into a link that outlives the membership. Drive roots are matched in their stored AND canonical spelling (`sync::paths::with_canonical_roots`), since Finder sends canonical paths and a root stored through a symlink would otherwise send an in-drive folder down the copy path. Pinned by `a_folder_holding_a_drive_is_refused_before_any_request`, `the_chooser_refuses_a_folder_that_holds_a_drive` and `the_chooser_matches_a_drive_stored_through_a_symlink`.
- **Privacy:** file contents are encrypted on device, but the folder's name (the link's title), every file's relative path and every empty folder's path reach the server in plaintext and are stored, as for drive files. The scan refuses the shared folder's own name when the path validator would, so a bidi or control character never becomes the recipient page's title.
- **Cancel is cooperative on this path only.** The modal's token goes INTO the upload so the client can `DELETE` the half-built link; a dropped future sends nothing and leaves the link and its quota hold until the server's ~1 h idle reaper. Steps before the open are abandoned by `before_open` (nothing exists server-side yet). Every other Finder mint is one request and stays dropped by `dispatch::until_cancelled`. Pinned by `the_funnel_hands_the_cancel_token_to_the_upload`, `the_finder_outside_folder_branch_uploads_a_copy_with_cooperative_cancel`, `the_finder_confirm_hands_the_cancel_token_to_the_mint` and `a_finder_cancel_mid_upload_aborts_the_half_built_link`.
- **The owner wrap is the desktop's job and is sealed like a drive folder link's:** `owner_wrap::push_folder_for_account` with the master mnemonic, the signed-in account (login) address and the row's `token_hash`, because the console opens folder wraps with its session address and the client pushes no wrap. A missing keystore secret is logged, not fatal: the link already exists. Pinned by `an_uploaded_copy_is_wrapped_exactly_like_a_drive_folder_link`.
- **The chooser opens at once; an outside folder is sized after.** `finder:share-choosing` carries `isFolder` (any folder: folder wording) and `isFolderCopy`: `false` for an in-drive folder or any file, `true` for a folder outside every drive (copy notice, progress bar), and `null` when the drive roots could not be read (`Placement::Unknown`), in which case the chooser shows neither notice because either promise could be false; the confirm resolves the target again. An in-drive Finder folder is worded exactly like an in-app folder link, live-link notice and spinner included. Pinned by `finder_share_choosing_wire_shape`, `finder_share_choosing_carries_nulls_when_stat_is_unavailable`, `the_chooser_treats_an_in_drive_folder_as_a_live_link`, `the_chooser_promises_nothing_when_the_drive_roots_are_unreadable` and `ShareFileModal.test.tsx` ("promises neither a live link nor a copy when the placement is unknown").
- **A folder copy's size or refusal follows in `finder:share-facts {id, sizeBytes, refusal: {kind, message} | null}`**, from the same `folder_scan` the share runs, so the number shown is the number billed and the refusal is the one the confirm would give. Emitted only while `id` is still the latest click. On a refusal the chooser shows the message verbatim, disables Confirm, and says the user can choose Share with Hippius again once the folder is fixed (this chooser never re-measures). Pinned by `finder_share_facts_wire_shape`, `an_outside_folder_is_sized_by_the_share_scan`, `a_folder_the_share_would_refuse_carries_the_refusal`, `folder_facts_are_dropped_once_a_later_click_replaces_the_chooser`, `FinderShareListener.test.tsx` and `ShareFileModal.test.tsx` ("shows the share's refusal before confirming, and blocks the confirm", "says the folder can be shared again once the refusal is fixed").
- **The chooser's scan is bounded at 30 s (`FOLDER_FACTS_BUDGET`) and stoppable.** Each `PendingFinderShare` carries a `scan_stop` token, fired when a newer click supersedes it (`store_finder_share`), when the confirm takes it (`take_finder_share`; the share scans again) and when the chooser closes (`cancel_finder_share`). The scan is selected against it, and dropping the scan future raises the walk's `StopOnDrop` flag, so no walk runs on for a chooser nobody sees. A superseded request is also dropped from `pending_finder_shares` (nothing can confirm it any more), and one directory listing stops at the caps' sum (`visible_children`'s `limit`), so a million-entry folder is not stat'ed before the cap refuses it. If a new chooser replaces a share that is still uploading, the modal cancels it and says so in a toast. Pinned by `a_superseded_finder_request_is_dropped_and_its_scan_stopped`, `a_flat_folder_past_the_caps_is_refused_from_a_cut_listing`, `ShareFileModal.test.tsx` ("tells the user, by name, that the replaced share stopped") and `a_stopped_request_drops_its_folder_scan_at_once` and `a_newer_click_a_confirm_or_a_cancel_stops_the_chooser_scan`.
- **A cancel that lands after the link was finished revokes it.** hcfs-client tears down a link cancelled during the seal; one cancelled during the owner wrap is revoked by `revoke_cancelled`, and the key is forgotten either way. A failed revoke reports `CANCELLED_BUT_LINK_LIVE` ("Revoke it from Shared Links"), never the plain `SHARE_CANCELLED`, because the link is still live. The modal has closed on Cancel, so that error reaches no one: Rust also saves a Files notification ("Link Still Active", naming the folder, opening `/shares`) for the sharing account, honouring its Files toggle (`create_cancelled_share_link_live_notification`), and emits `hcfs_cancelled_share_link_live_notify` so `useFilesNotification` refreshes the bell. Pinned by `a_cancel_during_the_seal_revokes_the_sealed_link`, `a_cancel_during_the_owner_wrap_revokes_the_finished_link`, `a_late_cancel_whose_revoke_fails_says_the_link_is_still_live` and `a_late_cancel_that_revokes_its_link_saves_no_notification`.
- **Quitting mid-share cancels running mints and waits briefly, by quit path.** `ExitRequested` (window close, tray Quit, `app.exit`) goes through `AppState::on_exit_requested`, a three-state grace (`Idle` → `Holding` → `Released`) under the same lock as the running mints: the first request with mints running cancels them and holds the exit while `finish_exit_grace` waits ≤3 s and then ALWAYS releases; every request while `Holding` is held (Linux and Windows send two per window close). macOS Cmd+Q, Dock Quit and logout raise no `ExitRequested` (tao's `applicationWillTerminate` ends the loop), so `RunEvent::Exit` calls `on_final_exit` and blocks ≤1 s unless a grace already ran. A restart is never held. Any pass or release leaves `Released`, and a share confirmed after that starts cancelled. Pinned by `every_exit_request_during_the_grace_is_held`, `the_grace_releases_the_exit_even_when_a_mint_never_finishes`, `the_final_exit_cancels_running_mints_and_waits_only_once` and the other grace tests in `app_state.rs`.

### Member mint (hcfs #458)

A folder in somebody else's drive goes through `create_member_folder_share`: `capabilities.member_folder_shares` first, then this account's access from `/v1/drive-memberships` (`member_access_for`: the whole-drive membership, else a folder grant that COVERS the path), refused locally unless Editor or Manager and not frozen (`member_folder_share_refusal`; the server answers a Viewer with the same 404 as a stranger). hcfs-client's `create_folder_share` cannot send `owner_ss58`, so the POST is a direct reqwest call with the same four metadata fields plus the owner; the keystore put, compensating revoke, origin row and owner wrap mirror the owner path. The key is still `encryption_key_for_label` (owner's seal or this account's grant), never this account's master. FE: `offersShareAction` shows the item on a member drive only with the capability and a label in `useWritableMemberDriveLabels()`; hidden, not disabled, otherwise.

### Link-secret folder links (hcfs #665)

A legacy folder link's fragment is the drive key, so everyone who ever held any folder link of a drive holds the key to all of it. Once the server advertises `folder_share_link_envelopes` (`ServerCapabilities`; a server flag, turned on after the console can open the new links), every mint carries a random link secret instead and the server keeps the drive key sealed under it. An opened link still yields the drive key; scoping that is hcfs #356.

- **Owner mint**: hcfs-client's `create_folder_share` always mints a link-secret link (hcfs #879); against a server that does not store the envelope it revokes the share and fails. **Member mint** (`create_member_folder_share`): `mint_folder_link` before the POST, `link_envelope` + `link_fetch_digest` (standard base64) in the body via `member_folder_share_body`, and a response with `link_envelope: false` is revoked (`revoke_member_mint`) and refused, since its token exists nowhere else. Pinned by `an_editor_mints_a_link_secret_link_in_someone_elses_drive` and `a_member_mint_whose_envelope_was_dropped_is_revoked`.
- **Keystore**: `folder_link` / `folder_link_private` kinds, never `public` / `private`, so a link secret can never rebuild a `#k=` URL. `ensure_share_keystore` rebuilds a table whose CHECK predates them (`share_keystore_ddl` is the one definition; the mock suite uses it too). Pinned by `an_install_from_before_link_secrets_keeps_its_rows`.
- **Owner wrap**: the desktop keeps its own codec (it derives the wrap key once per batch; hcfs-client's functions derive per call) and sets flag `0x04` for a link secret, which older decoders reject. Pinned by hcfs's frozen vectors and a both-ways round trip with hcfs-client (`owner_wrap.rs` tests).
- **Reshare** (`hcfs_reshare_folder_link`): the listing's `reshareOffered` is Rust's `reshare_offered` (a live legacy drive link, minted here: secret plus `folder_share_origin` row, on a server with envelopes). It mints through `create_folder_share_inner` for the same folder (`mint_path_for_prefix` takes a folder grant's root back off), `reshare_ttl` so it lasts at least as long, a new generated password if the old link had one, then revokes the old link. A failed revoke is reported (`oldLinkRevoked: false`), not returned as an error, which would lose the new password. FE: "Old link" badge and the Reshare item both key on `canReshare` (`folderShareRowPlan`); `sharesPageReshare.test.tsx`.

### Link-secret file links (hcfs #1253)

hcfs-client's `create_share` sends a link envelope with every file mint; when the server answers `link_envelope: true` the URL is `/share/<token>#s=` (`#sp=` with a password) and the keystore gets `ShareSecret::FileLink` / `FileLinkPrivate`, else the old `#k=` / `#p=`. No capability gate: the console must open `#s=` / `#sp=` file links before a desktop on this hcfs pin ships (hcfs#1273).

- **Keystore is per account and sealed per account**: `share_keystore` and `share_file_link_key` carry `owner` (`account_key`) and `sealed`; every handle is scoped to one owner. Key bytes are ChaCha20-Poly1305 under `derive_key(master mnemonic, account_id, INFO_SHARE_KEYSTORE)`, AAD = table, owner, token, kind (`keystore::row_aad`), so the plain SQLite file is not the trust boundary. App code opens a keystore only through `keystore_for` (writes: mints, reshares, keeping a key; refuses `NotReady` with no mnemonic, before anything is minted) or `keystore_for_reading` (listings, revoke, insights: without the key it degrades to `locked`, showing no URL). The key is cached per account on `AppState.share_seal_keys` and dropped by `logout_full`. Plaintext rows from older installs are sealed on the first key derivation per sign-in and on any read that meets one (`seal_plaintext_rows`, one transaction, idempotent). `logout_full` also seals them before it clears the phrase (`seal_plaintext_rows_before_sign_out`, in-memory key only), so a session that never opened a keystore leaves none readable after sign-out. The cache is handed out only to the signed-in account; when the session phrase is replaced, rows the old key sealed are re-sealed under the new one (`reseal_rows`), never stranded; the old key stays cached until that move lands, so a failure retries on the next use. A cached key that the session phrase does not derive is that pending move; `logout_full` finishes it (`finish_share_key_move_before_sign_out`, from memory only, bounded by `SIGN_OUT_MOVE_BUDGET`, best effort) before it clears the session and drops the key, because once the old key is gone nothing opens those rows. Pinned by `a_move_still_pending_at_sign_out_is_finished_before_the_key_is_dropped`, `a_move_that_fails_at_sign_out_does_not_hold_sign_out_up` and `logout_full_finishes_a_pending_share_key_move_before_dropping_the_key`. A locked answer in `keystore_for_reading` is remembered for `LOCKED_RECHECK` while no phrase is in memory, so per-link reads do not repeat the mnemonic lookup and its logged fallback. A new link refused on a locked Drive says to unlock (`link_failure_copy`, the Share dialog opens the unlock), and a quick link whose key is sealed here says the same (`keyless_link_refusal`), never "made on another device".
- **A row that does not open is never deleted, replaced or pruned by automatic code**: `get` errs, `get_many` / `all_entries` skip it, `put` and `FileLinkKeys::keep` refuse to replace it, and `forget` / `delete_kept_key` under a key that does not open it leave it. It may belong to a phrase not loaded here, and deleting it would lose the only copy. The one exception (`keystore::may_delete_sealed`): `forget` on a `locked` handle deletes that handle's own account's row (both tables), because every `forget` follows this account revoking that link on the server (or dropping its own unfinished mint); a handle's queries never reach another account's row or an unowned one. Beyond that, only `remove_account_share_keys_and_sign_out` deletes (that account's rows, plus unowned rows whose share the server lists as its own, asked before the sign-out because the listing needs the session). Pinned by `an_unreadable_row_survives_every_automatic_forget_and_replace`, `a_locked_forget_removes_only_this_accounts_own_row` and `accounts_taking_turns_each_keep_their_keys`.
- **Rows from before the `owner` column** go to the one owner `share_origin` / `folder_share_origin` records (`attribute_unowned_share_keys`), else stay `owner = ''`, read by nobody until a listing claims them: `claim_listed` on every server listing of the account's own links (`hcfs_list_shares`, `list_folder_shares_inner`, the quick link's `existing_links`, `owner_wrap::sync_file_wraps`, `folder_comment_key_for`) gives an unowned row to this account only when its token's blake3 hash is among the shares the server listed for it (`claimable_tokens`, pure). Pinned by `claiming_takes_only_rows_the_server_lists_for_this_account`.
- **Keystore**: `file_link` / `file_link_private` kinds, so a file link secret never reads back as a share key (`public`) or a folder link secret. `ensure_share_keystore` rebuilds a table whose CHECK lacks `'file_link'`, keeping every row (pinned by `an_install_from_before_file_link_secrets_keeps_its_rows`). A folder row never resolves from a file link secret (`resolve_folder_share_rows`), and `build_folder_share_url_for` refuses one.
- **Share key for comments**: a `#s=` row holds no share key, and `GET /v1/shares/{token}/link-key` (the recipient route) refuses its envelope once the link has an email gate or has ended, the owner's bearer included. So every file mint funnel calls `file_link_key::keep_after_mint` (one anonymous GET) and the key goes in its own table, `share_file_link_key`, through `FileLinkKeys` (never `ShareKeystore`, whose rows rebuild URLs). `FileLinkKeys::keep` writes only while the keystore holds that same secret as a `file_link` row; the keystore's `put` and `forget` delete it, so revoke ends it as it ends a `#k=` link's key. `share_set_gate` keeps the key before the gate goes on (`keep_before_gate`), holding the gate back only when the key is still unknown and the server gave no answer. `comment_key_for` uses the kept key, else fetches once and keeps it: `link-key` first, then, when that refuses (a gated link made on another device), the owner's route `GET /v1/shares/{token}/owner-link-key` (`file_link_key::OwnerRoute`: the owner's bearer in place of a viewer pass, the same proof header, the same envelope, any refusal a bodiless 404); `keep_before_gate` uses it too. Only an ended link (or a server without the route) reads `NotFetchable`. With no secret here and the account's phrase not loaded, the key is `KeyUnavailable::Locked` (`owner_wrap::WrapsSynced::Locked`), never "not here", and the Viewers tab gets `ShareInsights.identitiesUnreadable` (Rust's sentence; the panel shows it as the Unlock line while `syncRequiresReauthAtom`) instead of rows that silently lack every name and email. Pinned by the `file_link_key.rs` tests (owner route, cache, 404, wrong envelope), `a_locked_drive_reads_as_locked_not_as_a_missing_key`, `viewers_whose_names_and_emails_did_not_open_say_why` and `folder_share_wiring.rs`.
- **Previews** need no key (a plaintext picture sent with the bearer): `preview::secret_takes_preview` allows `Public` and `FileLink`, never a password kind.
- **Owner wrap**: flag `0x04` without a folder token is a file link secret, byte for byte with hcfs-client `seal_file_owner_secret` (frozen vectors and a both-ways round trip in `owner_wrap.rs`).

### Capability gate

`ServerCapabilities.folder_shares` (`shares/capabilities.rs`; struct-level `#[serde(default)]`, so a pre-folder-shares server that omits the field reads as `false`, never a parse error). The FE mirror is `folderShareFeatureEnabledAtom` — unlike file shares this is NOT hard-coded on: `canShareFolder` (`folderShareGating.ts`) renders the folder "Share via link" items disabled-with-tooltip until the capability is confirmed, and both folder-listing queries are `enabled:`-gated on it so an old server sees no traffic.

### Owner ops

`hcfs_list_folder_shares` / `hcfs_revoke_folder_share` / `hcfs_update_folder_share_expiry`, account-scoped client. The listing returns `token_hash` (blake3 hex) per row — a folder-share token is never echoed after create. Rows are resolved against the PERSISTENT SQLite keystore (`SqliteShareKeystore::all_entries` scanned through `folder_share_token_hash`): a row minted on THIS machine comes back `resolvable` with the plaintext token (the handle revoke/expiry take) and the URL rebuilt by `build_folder_share_url_for`, which dispatches on the stored `ShareSecret` — a password share can never rebuild a password-free `#k=` link. Rows minted elsewhere are view-only.

Unlike the file listing, revoked and expired rows ARE present until the server's reaper sweeps them; the FE renders the dead state from the row (`shareRowDisplay.ts::folderShareRowPlan` — Copy suppressed on dead rows even when locally resolvable, expiry presets withheld on EXPIRED rows because the server's PATCH 404s them while Revoke stays offered, revoke/expiry disabled with honest tooltips on foreign rows).

Revoke maps the server's bodiless 404 to `Ok(())` plus a local keystore forget — but the forget is gated behind a `require_folder_shares_supported` probe first: a server ROLLBACK to a build without `/v1/folder-shares` 404s the route itself, and forgetting on that would delete the only plaintext copy of a token that still guards a live share once the server rolls forward (wiring-pinned in `tests/folder_share_wiring.rs`). With the probe passing, double-tap is idempotent and a token revoked from another device stops resolving here. A foreign row's `isPrivate` is `null` (protection unknown on this device — never a fabricated "public"), and the badge tooltip drops the public/private wording for it.

### Badges key on the LISTING, never `share_origin`

The folder mint deliberately records NO `share_origin` row — the file-share prune in `hcfs_list_shares` would evict it on the next refresh. The per-folder "Shared" badge instead derives the share's server-side identity itself: `useFolderShareBadge` (`app/lib/hooks/useFolderShares.ts`) indexes the listing by `(folderHash, pathPrefix)` — revoked rows dropped at index build, expired rows at lookup time (expiry is clock-dependent, the index is cached) — and the folder row computes the same pair via `driveFolderHash(label)` (WebCrypto SHA-256 first 16 hex chars, pinned byte-for-byte to `hcfs_client::drive::keys::folder_hash`) plus the SAME `folderShareRelativePath` resolution the mint uses, so nested rows badge correctly. A whole-drive share does not badge subfolders. Legacy zip-era folder links were FILE shares of an archive with an origin row, so `SharedLinkBadge.tsx` still consults the file index too until those age out.

**Uploaded copies never badge, and never read as "Whole drive".** Each listing row carries `source` (`FolderShareOrigin` `drive` / `uploadedCopy`, mapped in Rust from hcfs `FolderShareSource` by an exhaustive `From`, so a new upstream variant breaks the build). An uploaded copy has `folderHash` and `pathPrefix` `""`: `buildFolderShareIndex` skips every non-`drive` row and any row with an empty `folderHash`, and the outside-folder funnel records no `folder_share_origin` row, which is the Finder folder badge's source. The shares page's scope line is `folderShareScope` (console parity): "Uploaded copy" with the snapshot caveat as `title` and sr-only text, "Whole drive" only for a drive row with a folder hash and an empty prefix, "Folder link" for a drive row with no hash. Copy, expiry and revoke are source-agnostic (token, `tokenHash`, owner wrap). Pinned by `listing_rows_carry_their_source_to_the_fe`, `an_uploaded_copy_lists_as_one_and_is_managed_like_a_drive_link`, `useFolderShares.test.ts` and `FolderShareScope.test.tsx`.

### Paused by Drive Trash

While a shared folder is in Trash the server keeps its links off and the owner listing says so per row (`paused`, `held`: held for the owner to revoke, implies paused). hcfs-client's listing drops both, so `list_folder_shares_inner` reads the same route once more alongside it (`shares/link_pause.rs`; any failure pauses nothing) and lays them onto `FolderShareSummary`, never on a revoked row. FE: the "Paused" badge with the console's tooltip in the Shared Links Expires column (after Revoked, before Expired) and in the folder Insights panel header (`app/lib/utils/folderLinkPause.ts`). Pinned by the `link_pause` tests, `a_paused_listing_row_reaches_the_fe_paused`, `sharesPagePaused.test.tsx` and `FolderInsightsPanel.test.tsx`.

### No `shared_link_history` for folder shares

`history::diff_active_lists` detects death by DISAPPEARANCE between consecutive active lists, and the folder listing retains dead rows until reap — a row would only "disappear" at reap time, recording a bogus end moment. The dead state lives on the listing row instead, and the `/shares` history card says so.

### Log redaction

The share commands log `share_token = %…` tracing fields, and `\btoken\b` can never fire inside `share_token` (`_` is a word character) — `utils/logs.rs` carries a dedicated `share[_-]?token` alternative for exactly that field. `token_hash` stays deliberately loggable: it is the server's own correlation handle, never the capability.

### Frontend

The mint has NO progress channel — `createFolderShare` is one POST, and `ShareFileModal` shows `MintingBody` (a plain spinner) rather than a progress bar that would imply work that isn't happening; the modal's notice states the link is live. The `/shares` page merges file and folder rows newest-first (`mergeActiveShareRows`), folder rows showing "Folder" in the size column (a live share has no fixed size).

Path resolution is unchanged from the zip era: the share atom carries `ShareModalTarget {file, relativePath}` resolved by the surface that OPENS the modal, never derived inside it — a nested folder row's `actualFileName` is only the BASENAME (the containing path lives in `parentRelativePath`, or in the table's `currentSubfolderPath`), so deriving it in the modal would mint a link for a different folder of the same name at the drive root. `folderShareGating.ts` owns the rule: `shareTargetFor` plus `canShareFolder`/`FOLDER_SHARE_DISABLED_TOOLTIP`; FOUR surfaces open the modal — the files-table 3-dot menu, card view, the right-click `FileContextMenu`, and `FileViewerLayout` — and all four must pass their own base path.

### Folder link Insights (`folder_share_insights`)

`shares/folder_insights.rs` reads `GET /v1/folder-shares/by-hash/{token_hash}/insights` and sends `PATCH .../settings` `{insights}` with the owner's bearer and no key, so a link minted on another device works too. Rust decides everything the panel draws: files most viewed first, each file's time, the room (`people`, one row per viewer across files), and on a non-paid plan or a `locked` name the viewers, pages and times leave as `Gated::Locked` with no value. Turning the switch on from a known free plan answers `SwitchOutcome::NeedsPaidPlan` without a request, and the server's `403 paid_plan_required` does the same. Export CSV is Rust's (`folder_share_export_insights_csv`, main window only): it reads the insights again, writes the console's columns with formula cells defused, temp file plus rename. `shares/link_activity.rs` (`share_link_activity`) reads `settings` and `counts` off both owner listings, which hcfs-client drops, for the Shared Links Insights, Views and Comments columns; each listing only on a server with its capability. FE: `components/page-sections/shares/folder-insights/` (its own `SidePanel` in the shared slot, `folderInsightsPanelTargetAtom`), mounted in `ResponsiveContent`. Pinned by the module tests, `FolderInsightsPanel.test.tsx` and `sharesPageInsights.test.tsx`.
