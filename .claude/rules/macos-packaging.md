---
paths:
  - "macos/**"
  - ".github/workflows/tauri-*.yml"
  - "src-tauri/src/finder_bridge/**"
  - "src-tauri/entitlements.plist"
  - "src-tauri/Info.plist"
  - "src-tauri/tauri.conf.json"
  - "app/components/FinderExtensionGuard.tsx"
  - "scripts/build-mac-local.sh"
  - "scripts/lib/mac-signing.sh"
  - "scripts/capture-helper-notice.mjs"
---

# macOS: Finder extension, signing, notarization

## Signed dev builds (optional, recommended)

macOS TCC remembers "Allow this app to access Documents/Desktop/Downloads" per signed identity (Designated Requirement), not per binary hash. Ad-hoc signed builds — what `pnpm tauri:dev` produces by default — get a fresh DR every rebuild, so TCC re-prompts on every run.

If the Hippius **Developer ID Application** cert is imported into your login keychain, sign dev builds with it so TCC consent persists across rebuilds:

```bash
# Add to ~/.zshrc (or export per-session)
export APPLE_SIGNING_IDENTITY="Developer ID Application: <Company> (<TEAMID>)"
```

`tauri.conf.json`'s `bundle.macOS.signingIdentity` is `null`, which means Tauri reads the signing identity from this env var at build time. No config changes needed.

## The bridge socket must stay out of `~/Library/Group Containers/`

The app↔extension socket lives at `~/.hippius/finder.sock`, and **neither bundle may claim `com.apple.security.application-groups`**. Since macOS 15 a non-sandboxed process touching `~/Library/Group Containers/` is gated by `kTCCServiceSystemPolicyAppData` — this app is non-sandboxed on purpose (`pluginkit(8)` fails from inside a sandbox), so the App Group cost a "Hippius would like to access data from other apps" consent dialog on *every* launch, which Allow never ended: tccd wrote a fresh grant each time instead of matching the previous one. No entitlement opts out of that service, and the container's creator identity is irrelevant — TCC gates on the path prefix, so deleting the container does not help.

The sandboxed extension reaches the socket through `com.apple.security.temporary-exception.sbpl` instead. **Two rules, not one**: a Unix-domain socket needs the file node (`file-read*`/`file-write*`) *and* the socket operation (`network-outbound`), and Apple's `temporary-exception.files.*` keys cover regular files but not sockets. Both are anchored to the socket **filename** rather than granted blanket, but the home portion stays `^/.*/` — anchoring it under `/Users` would silently deny every account whose real home is elsewhere (network/mobile homes, a relocated `NFSHomeDirectory`, the Data-volume firmlink form), and the old container path had no such assumption. This mirrors Google Drive's own Finder extension, which claims no App Group either.

**The socket serves only a peer signed by this app's team** (`finder_bridge/peer.rs`: the peer's audit token from `LOCAL_PEERTOKEN`, `SecCodeCopyGuestWithAttributes`, requirement `anchor apple generic and certificate leaf[subject.OU] = <team>`, the team from `permission_flow::current_signature`). A build with no team (raw `tauri dev`, ad hoc) skips the check and logs it once, so a `pnpm finder:dev` app and its extension must be signed by the same team, which that script already does. A refused peer is a `warn` line, "refused a connection from a process not signed by this app".

Four files must agree and nothing at build time cross-checks them, so `src-tauri/tests/finder_socket_pins.rs` pins the lot; `embed-finder-extension.sh` and `verify-macos-artifacts.sh` re-check the *signed* blob. When matching that blob, note the SBPL rules are regexes — the signed entitlements carry the escaped `\.hippius/finder\.sock`, so a literal path match silently never fires.

## Testing the Finder extension from source

`pnpm tauri:dev` runs the raw debug binary, not a `.app` bundle, so it can't host the Finder Sync extension by itself. **`pnpm finder:dev`** (`macos/dev-finder.sh`) builds the `.appex`, builds + signs a debug `.app`, embeds + inside-out re-signs the extension, and registers it with `pluginkit` — once (auto-detecting the Developer ID identity).

The extension's sandbox exceptions (`macos/FinderSync.entitlements`) are restricted entitlements macOS honours only for a properly signed binary, so a second machine must first import the shared Hippius **Developer ID Application** cert (the CI `APPLE_CERTIFICATE` .p12) into its login keychain — ad-hoc signing can't carry them, and everything except the Finder feature still runs under a plain `pnpm tauri:dev` with no cert. After that, `pnpm tauri:dev` **does** drive the full feature: the app binds `~/.hippius/finder.sock` and creates the directory itself (`finder_bridge::socket::FinderBridge::start`), so the hot-reload dev binary owns the socket the already-registered extension connects to. Re-run `pnpm finder:dev` after editing `macos/HippiusFinder/*.swift` or `macos/HippiusFinder/Badges/*.pdf`. See `docs/plans/2026-07-01-finder-release-packaging.md`.

**That script is also why the Finder feature can look shipped while being invisible to every new user.** macOS registers a third-party Finder extension but leaves it **switched off**, and until the user enables it Finder never loads the extension — so a fresh install shows no "Share with Hippius" item at all, not even the "Open Hippius to share" fallback that `HippiusFinderSync.swift`'s `menu(for:)` returns unconditionally for anything under `$HOME`. `dev-finder.sh` step 4/4 runs `pluginkit -e use -i hippius.com.FinderSync`, an election keyed by **bundle identifier** that survives replacing the app with a released DMG build, so every developer Mac has had it on since its first `pnpm finder:dev` and the acceptance pass in `docs/release-checklist.md` never had to enable anything. The packaging itself is fine and was verified against a shipped DMG — appex embedded, sandbox entitlements intact, notarized and stapled.

## Local release builds: `pnpm build:mac-local`

**Plain `pnpm tauri:build` makes an app with no recording helper.** Tauri knows nothing about `Contents/MacOS/HippiusCapture` (see "The screen-recording helper is embedded by the finalize step" below), so the app runs, screenshots work, and Record shows as "not included in this build". `pnpm build:mac-local` (`scripts/build-mac-local.sh`) is the local equivalent of the finalize step, minus notarization and the Finder extension:

1. builds the helper (`macos/build-capture-helper.sh`, first, so a Swift error fails in seconds);
2. `tauri build --bundles app` with `HIPPIUS_RELEASE_CHANNEL` from `--channel` (default `staging`, so staging-gated features such as Capture show) and `createUpdaterArtifacts` off (updater artifacts need the release key; a local build has no use for them). The stale bundle is deleted first so a failed build cannot pass for this one;
3. `embed-capture-helper.sh` with the chosen identity (below);
4. re-signs the app with the same identity (`sign_app_bundle`: hardened runtime, `src-tauri/entitlements.plist`), **not `--deep`** (that would re-sign the helper with the app's entitlements and drop its `audio-input`), verifies, and checks the helper carries every architecture the app has;
5. `~/Desktop/Hippius-<version>-local.dmg` (app + an `/Applications` link), unless `--no-dmg`.

It refuses to start while port 3000 is listening or `tauri dev` runs (`next build` overwrites what the dev server serves) and below 18 GB free on the cargo target dir's volume. The default is this Mac's own architecture, which is what makes it work on Intel Macs and without a full Xcode; `--universal` builds arm64 + x86_64 (needs both rustup targets and Xcode for SwiftPM's multi-arch build). `--dry-run` runs the checks and prints every step, the chosen identity included. The finishing text is the install guide, with the Screen Recording recovery steps for the way this build was signed.

**Local builds sign with a real identity whenever the keychain has one, because an ad hoc app loses Screen Recording on every rebuild.** TCC keys a grant to the app's designated requirement. With a certificate that is the bundle id plus the certificate, shared by every rebuild; ad hoc it is the build's own code hash, so each rebuild is a new app to TCC: the switch shown "on" in System Settings belongs to an older build and this one reads as denied, and "relaunch" never helps. The identity (`scripts/lib/mac-signing.sh`, pure functions pinned by `scripts/__tests__/macSigning.test.mjs`) is `--identity <sha1|name|->`, else `APPLE_SIGNING_IDENTITY`, else the first **Developer ID Application**, else the first **Apple Development** identity in `security find-identity -v -p codesigning` order, else ad hoc with a loud warning and the recovery steps. A named identity that matches nothing fails the build rather than falling back to ad hoc. Xcode (Settings > Accounts > Manage Certificates) creates a free Apple Development identity. An Apple Development signed, hardened-runtime app with these entitlements launches locally (no restricted entitlement needs a provisioning profile); `spctl` rejects it, which is expected for anything not notarized and does not apply to a build made on the same Mac.

- **No secure timestamp unless Developer ID.** A timestamp is a network round trip only notarization needs, so the app is signed `--timestamp=none` and the helper gets `HIPPIUS_CODESIGN_TIMESTAMP=none`, which `embed-capture-helper.sh` honours for local builds only. No release lane may set it (pinned in `the_recording_helper_is_embedded_and_signed_before_the_app_is_sealed`).
- **Recovering a Mac that ran ad hoc builds**, once: quit Hippius, remove every Hippius entry from Privacy & Security > Screen & System Audio Recording with the minus button, run `tccutil reset ScreenCapture hippius.com`, install the signed build, then Allow from the capture dialog, switch Hippius on and relaunch. The in-app dialog detects the stale entry itself (see screen-capture.md).

**Why `pnpm tauri:build` does not embed the helper itself:** by the time a post-build step runs, Tauri has already made the DMG (and, with the key set, the updater tarball), so embedding then fixes the `.app` and leaves the artifact people install without recording; an ad hoc re-sign would also replace a Developer ID signature. So it only prints a notice when the bundled app lacks the helper (`scripts/capture-helper-notice.mjs`: macOS only, silent elsewhere, never fails the build). CI is unaffected either way: tauri-action runs `tauri build`, not this npm script.

## Finder badges and the CloudStorage limit

**Badges follow Apple's Finder Sync typical use case.** `requestBadgeIdentifier` plants `setBadgeIdentifier` (cache hit, or `""` on a miss) before it returns; later `STATUS` lines are updates for URLs already in that set. `beginObservingDirectory` / `endObservingDirectory` drop displayed URLs when Finder closes a folder. A cache-miss query is `BADGE_QUERY:<path>`; the app answers `STATUS` from `finder_bridge/badges.rs` (`resolve_badge` over `label_roots`, the session, the synced-paths cache, `share_origin` for files and `folder_share_origin` for folders). Plan-ready is one `REFRESH_ROOT` so the extension re-queries what Finder is already showing — a per-file plan push would overflow the 256-slot broadcast. Single-path pushes stay for file synced / failed / share mint/revoke. Socket drop clears Finder's paint with `""` but keeps the displayed set so the next `REGISTER_PATH` replay re-queries still-visible items. `BADGE_QUERY` is handled serially on the drain loop; `SHARE` is still spawned. Every painted `BadgeState` must have an edge-to-edge template PDF at `macos/HippiusFinder/Badges/{token}.pdf` (no SF Symbols — they carry optical padding and sit small in the well). The identifier stays the wire token; the label is a short localized string. Pinned by `swift_registers_an_image_for_every_painted_badge_state`. Drive roots reach the extension from `register_drive` (add) and `remove_drive_for_account` (remove), not only from auto-init.

**Finder Sync never renders on a File Provider path, and may ignore Desktop / Documents / Downloads / Applications.** A Hippius drive rooted under `~/Library/CloudStorage/<Provider-…>` or `~/Library/Mobile Documents` gets no menu item and no badge there (Apple forum 718381). `~/Desktop` / `~/Documents` under iCloud Desktop & Documents canonicalise into Mobile Documents. Quinn (forum 729720): Desktop/Documents/Downloads/Applications may ignore badges even when they are not a File Provider path. `sync::root_host` returns tagged `hostedBy` (`fileProvider` | `specialFolder`); the folder listing and the add-folder dialog say so rather than refusing (existing drives live there today). Support triage: a "no Share with Hippius on these files" report with a CloudStorage or Desktop/Documents path is this, not the extension.

**An election is followed by a settle, not one read.** `isExtensionEnabled` lags `pluginkit -e use`; `settle_after_election` re-reads for up to `ELECTION_SETTLE` and only an `Enabled` reading adopts the fingerprint. One `false` read after the verb used to leave the fingerprint unadopted, so every launch re-elected (switching the extension OFF for a second on the way) and the nudge returned after Enable. Pinned by `every_election_is_followed_by_a_settle`, which also holds `LAUNCH_CHECK_CAP` above the settle.

## Finder-extension enablement nudge

`finder_bridge/enablement.rs` owns the decision — `finder_extension_state` (returns the tagged `{"kind": "enabled" | "disabled" | "unsupported"}`), `open_finder_extension_settings`, and `enable_finder_extension`.

**Registration is a TWO-STAGE process and the first stage is the one that fails.**
macOS discovers app extensions in order: `lsd` builds a LaunchServices bundle
record for the containing app, and THAT record seeds PlugInKit, which then finds
the `.appex` inside. Both `pluginkit` verbs act on the appex database, which is
downstream of the seed — so when the seed never happened they have nothing to
work from. A correctly-installed `/Applications/Hippius.app` ran for six days
with `pluginkit -mAvvv -p com.apple.FinderSync` answering `(no matches)` (a
system-wide query, so nothing at all was registered), and began working 69
seconds after a macOS upgrade rebuilt bundle records. The app was never
modified. Any macOS version can land here; the layer has been reported
unreliable since 2017 and nothing user-facing forces re-discovery.

So `register_with_the_system` runs `lsregister -f <app>` BEFORE the pluginkit
verbs, pinned by `registration_seeds_launch_services_before_pluginkit` — seeding
second cannot help an app LaunchServices has never recorded. The flag is `-f`
alone: `-R` means "recurse into packages", which for a single `.app` descends
into the bundle instead of registering it. That `lsregister` re-seeds PlugInKit
is INFERRED from the upgrade evidence, not proven, so it reports a bool nobody
must act on and the nudge still works when it does not help.

**The app elects the extension itself, the way every Finder Sync peer does
(MEGAsync, ownCloud, Nextcloud) — with one guarantee they do not give: an
off chosen in Hippius (`unwanted`) is never overridden.** An off made only in
System Settings survives steady state but is re-elected once after the next
app or macOS update, because the table cannot tell it from an update that
flipped the switch; the in-app switch is how to make it stick. "Don't ask
again" on the nudge records `unwanted` WITHOUT running the off verb
(`switch_off: false`) — with a second registered copy sharing may be working
through the other copy, and `-e ignore` by bundle id would break it; only the
Settings switch passes `switch_off: true`. `ensure_finder_extension_at_launch`
(spawned from `main.rs` once the DB is open, because the preference and the
election fingerprint live in `user_preferences`) applies the pure, fully
unit-tested `policy::launch_action` table: never asked + off → register, wait
`DISCOVERY_WAIT` (5 s, the PlugInKit discovery gap every peer waits out), elect;
wanted + the `<app version>|<macOS build>` fingerprint changed since the last
election → re-elect (`-e ignore`, 1 s, `-e use`, so Finder loads the new bundle —
MEGA's post-update step, and the fix for "updated macOS and it is off again");
wanted + off in steady state → register only, and the nudge asks ONCE per launch;
`unwanted` → nothing, ever. The user's answer is `FinderExtensionPreference`
(`wanted` / `unwanted`), written by a verified Enable, by "Don't ask again" on
the nudge, and by the Settings › General switch (`set_finder_extension_preference`,
which also runs `use`/`ignore`). `Disabled` + `unwanted` reports as **`muted`**:
the nudge treats it as silence, the switch renders it as off so there is a way
back. `finder_extension_state` waits (≤ `LAUNCH_CHECK_CAP`) on
`AppState::finder_launch_check` so the frontend cannot nudge over an election
in progress. The `ignore` verb exists in exactly one helper and is called from
exactly two places, pinned by `only_the_preference_and_the_reelection_may_switch_the_extension_off`.
Every election attempt logs `pluginkit -m -D -v -i hippius.com.FinderSync` verbatim
(`finder sync extensions registered with the system`), every instance with its
path, so a support bundle shows a second registered copy without a Terminal
round-trip. Tahoe 26.6.2 keeps an
election across `pluginkit -a` and `lsregister -f`, so a nudge that returns after
Enable is a second copy or a real flip, never launch-time registration. The
launch check also skips a translocated bundle — `lsregister -f` on a
`…/AppTranslocation/<UUID>/d/` path writes a soon-to-vanish record into the
LaunchServices database.

**The app's `LSMinimumSystemVersion` is 11.0**, matching the appex's deployment
target, and `the_app_floor_is_at_least_the_extension_floor` pins it across
`Info.plist`, `tauri.conf.json` and `project.yml`. It was Tauri's default
`10.13.0` while `is_extension_enabled` sent the 10.14+ `isExtensionEnabled`
selector unguarded on the strength of a comment claiming the floor was higher —
a 10.13 launch would have aborted on an unrecognized selector. Raising the floor
is what makes that send correct; the pin guards the premise.

**There are THREE reasons the extension can be unusable, and triage must tell them apart.** `pluginkit -mAvvv -p com.apple.FinderSync | grep -A6 hippius` is the one-line triage:

| Output | State |
|---|---|
| leading `+` | registered and enabled |
| leading `-` | registered but switched off |
| no output | never registered — the extension is in NO pane, so no wording change or deep-link can fix it |

Also check `Contents/PlugIns/` before concluding anything: a build with no `.appex` is the third case. Every dev Mac is immune to the never-registered case because `macos/dev-finder.sh` runs `pluginkit -a` (register) + `-e use` (elect), and the election is keyed by BUNDLE ID so it survives replacing the app with a released build.

`enable_finder_extension` shells out to run those same two verbs, then re-asks Apple's API for the truth. That is the only mutation path — `FIFinderSyncController` can show the pane but not flip the switch — and it is contained deliberately: `pluginkit(8)` is a documented *debugging* tool that Apple DTS says not to architect around, so its output is **never parsed**, its failure is **never fatal** (the FE falls back to `open_finder_extension_settings`, i.e. exactly the old behavior, so an Apple removal degrades rather than breaks), and it only works at all because the app is **not sandboxed** (`entitlements.plist` sets `app-sandbox` false; DTS notes the call fails from inside a sandbox).

The bundle id is `FINDER_EXTENSION_BUNDLE_ID`, pinned against `macos/HippiusFinder/project.yml`'s `PRODUCT_BUNDLE_IDENTIFIER` by `bundle_id_matches_the_extension_project` — a drift there would make the elect verb a **silent** no-op, since `-e use` reports success for an unknown identifier.

**Reading** state goes through Apple's host-app API on `FIFinderSyncController` (`isExtensionEnabled` / `showExtensionManagementInterface`, macOS 10.14+), deliberately **not** by parsing `pluginkit(8)` and **not** by opening a hardcoded `x-apple.systempreferences:` URL, since that pane has moved between macOS releases (Extensions → Privacy & Security → Login Items & Extensions). The class is reached by declaring its `OBJC_CLASS_$_FIFinderSyncController` symbol rather than `objc_getClass`, because only a symbol reference makes the linker record FinderSync.framework — with a name-only lookup the framework is never loaded and the class never resolves (pinned by `is_extension_enabled_is_callable`, which also catches a misspelled selector).

Both commands hop to the main thread (`run_on_main_thread`); anything unanswerable — non-macOS, a failed hop, **or a build that embeds no `.appex` at all** — is `unsupported`, which the frontend treats exactly like `enabled`, because nagging on an unverifiable state is worse than missing a nudge.

**A translocated launch is `unsupported` too, and BOTH commands must gate on it.** macOS never registers an extension from the randomized read-only `…/AppTranslocation/<UUID>/d/` path, so `Disabled` there is accurate and useless: the nudge would fire on every window focus, its Enable button would hit `enable_finder_extension`'s own refusal, and the Settings pane it falls back to could not list Hippius — stacked on the permanent notice `TranslocationGuard` is already showing. Moving the app to `/Applications` is the only fix and that guard owns saying so. Gating only the *enable* path (as the first cut did) leaves the nag itself intact for exactly the fresh-from-DMG users the nudge exists for. Both call sites are pinned by `the_state_check_ignores_a_translocated_bundle` / `the_enable_path_refuses_a_translocated_bundle`, since runtime translocation cannot be simulated in a unit test.

**The `enablement.rs::hosting` gate is load-bearing**: `isExtensionEnabled` reports on the CALLING app's own extension, so `pnpm tauri:dev`'s raw binary (in no `.app` at all) and any bundle built without the Finder embed step get `false` unconditionally — meaning "there is no extension here", NOT "the user switched it off". Reading that as `Disabled` makes the nudge fire on every focus of every dev build while the INSTALLED app's extension is genuinely enabled. The gate resolves `current_exe`, walks out to the OUTERMOST `.app` ancestor (an `.appex` is itself a bundle, so the host app must win), and requires a `Contents/PlugIns/*.appex`; the path rule is pure and unit-tested on every platform. The commands are registered on **every** platform so the frontend needs no platform branch.

**Testing gotcha:** the answer is about the SYSTEM-ELECTED instance, not merely "is this identifier enabled" — with two registered copies of the app (a `pnpm finder:dev` bundle alongside `/Applications/Hippius.app`, which `pluginkit -mADvvv -i hippius.com.FinderSync` shows as two entries), the copy that is not the elected one reports `Disabled` while `pluginkit` shows `+`. Unregister the other instance (`pluginkit -r <appex>`) before concluding the check is broken.

**Two installed copies (a test build beside the release) is a field case, not only a dev one.** Every copy embeds `hippius.com.FinderSync` at version 1, PlugInKit keeps one instance per identifier, `-e use` cannot pick a copy (it applies to every instance), and a fresh `pluginkit -a` from the losing copy does not displace the winner. So when the user's own Enable still reads `Disabled`, `claim_from_other_copies` lists the other copies through LaunchServices (`NSWorkspace URLsForApplicationsWithBundleIdentifier:`, not pluginkit output), unregisters their extensions with `-r`, registers and elects this one, and restores the others with `-a` if that did not take. Never from the launch check, or two copies would trade the extension every launch; pinned by `only_the_users_enable_takes_the_extension_from_another_copy`. `finder_extension_help` gives the frontend the other copies and the pane path for this macOS (`copies::settings_location`: 11-12 System Preferences, 13-14 Privacy & Security, 15.0-15.1 none, 15.2+ Login Items & Extensions › File Providers); `app/lib/finderExtensionHelp.ts` turns it into a notice with Show copy or Open Settings.

**FE**: `app/components/FinderExtensionGuard.tsx` (mounted in `AppShell`'s full-app branch beside `TranslocationGuard`) raises one persistent sonner notice whose action is **"Enable"** — it calls `enable_finder_extension` and only falls back to `open_finder_extension_settings` when the result is not an explicit `enabled`. `unsupported` deliberately does NOT count as success: it means the backend could not verify the outcome. The notice styling is inherited from `AppShell`'s `ThemedToaster` — per-call `classNames` would make it inconsistent with every other toast. It is raised **at most once per launch**: the re-check on every **window focus** (Apple's documented flow) may only DISMISS it when the user returns from System Settings, never raise it again — the per-focus re-raise was the "it doesn't go away" loop. Its cancel button is "Don't ask again" (`set_finder_extension_preference` → `unwanted`), and a verified Enable latches the session.

The notice copy names **File Providers**, not Finder: on Sequoia 15.2+ / Tahoe the Finder category is Apple's Quick Actions (Rotate Left, Markup, …) and Finder Sync lives under File Providers. The fallback if the pane will not open is `System Settings › General › Login Items & Extensions › File Providers`.

## CI release signing & notarization

`.github/workflows/tauri-build.yml` has a macOS-only "Set up Apple signing" step that activates from repo secrets — when a group of secrets is missing it logs a skip and the build proceeds (unsigned) instead of failing on empty values, which is why the vars are exported via `GITHUB_ENV` rather than the `tauri-action` env block.

- **Signing** (`APPLE_CERTIFICATE` = base64 .p12, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`): tauri-action imports the cert into a throwaway keychain and the bundler signs with hardened runtime + `src-tauri/entitlements.plist`. Public distribution requires a **Developer ID Application** cert (Account Holder-only to create); a Mac Development cert signs but Gatekeeper rejects it on other machines.
- **Notarization** (`APPLE_API_KEY_CONTENT` = base64 .p8, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`): an App Store Connect API key. It is deliberately **not** handed to tauri-action — it's decoded to disk and surfaced as step *outputs* consumed by the macOS finalize step, because the Finder extension is embedded (and the app re-signed) after tauri-action runs, which invalidates any earlier notarization.

**The app is shown as "Hippius Drive" but its bundle is still "Hippius".** `productName` names `Hippius.app`, the binary, the Windows install folder, uninstall entry and MSI upgrade code, the Linux package and `.desktop` file, and every release asset the scripts and website link to; renaming it installs a second app beside every existing one instead of updating it. Only `CFBundleName` in `Info.plist`, the localized names in `src-tauri/locales/en.lproj/InfoPlist.strings`, the window title and the app menu (`utils/app_name.rs`) carry the display name. Finder, Launchpad, Spotlight and the Dock read the LOCALIZED `CFBundleDisplayName` (`LSHasLocalizedDisplayName` true, the strings file copied to `Contents/Resources/en.lproj` by `bundle.macOS.files`), and macOS applies it only while the unlocalized `CFBundleDisplayName` in `Info.plist` equals the folder name, so that value stays "Hippius"; set it to "Hippius Drive" and Finder falls back to showing "Hippius". Finder caches names per LaunchServices record: a changed bundle shows the new name once it is re-registered (launch, or `lsregister -f`). Pinned by that module's tests.

**The bundle version comes from `tauri.conf.json` only.** `src-tauri/Info.plist` is merged OVER Tauri's generated plist, so a `CFBundleShortVersionString` there wins. One was pinned at `0.0.1` in the pre-1.0 era and shipped in every release through v0.3.4 — including signed, notarized production builds — so no installed copy could report which build it was. Nothing malfunctions, which is why it survived; the cost is diagnostic and real.

`CFBundleShortVersionString` is now absent from that file so Tauri generates it, and `tests/bundle_metadata_pin.rs` fails if it returns. **`CFBundleVersion` deliberately STAYS pinned at `1`** and is covered by the opposite assertion in that same test: macOS orders it component-wise, so letting Tauri generate it from `version` would sort `0.4.0` BELOW the `1` every shipped build carries — lowering the bundle version on upgrade, which Apple requires to increase monotonically and which LaunchServices/pkd consult when arbitrating duplicate registrations of one bundle id. Raising it properly needs a real monotonic build number (a CI run number), which this repo does not have yet. So a version bump touches `tauri.conf.json`, `Cargo.toml` and `package.json` — never `Info.plist`.

**The screen-recording helper is embedded by the finalize step too, not by Tauri.** `Contents/MacOS/HippiusCapture` needs its own entitlements (`macos/CaptureHelper.entitlements`: `device.audio-input` only, since under the hardened runtime the helper is the process that opens the microphone), and a Tauri `externalBin` would make every `cargo build` on every platform require the binary. So each macOS job runs `macos/build-capture-helper.sh --universal` before `tauri-action` (fails fast on a Swift error), and `finalize-macos-release.sh` step 2 builds it again (cached), runs `embed-capture-helper.sh` (hardened runtime, `--timestamp`, those entitlements) BEFORE `embed-finder-extension.sh`, which re-signs the app last and so seals the helper in. `verify-macos-artifacts.sh`'s `check_capture_helper` fails a build whose helper is missing, thin, signed by another team, without runtime or timestamp, or without `audio-input`. A release app looks for the helper nowhere else, so every one of these failures would otherwise ship as Record disabled ("not included in this build") with no build error. Pinned by `every_macos_release_job_builds_the_recording_helper`, `the_recording_helper_is_embedded_and_signed_before_the_app_is_sealed` and `the_artifact_check_fails_without_the_recording_helper`.

**A staging build without notarization creds has NO Finder extension (and no recording helper).** `tauri-staging.yml`'s finalize step is gated `if: steps.apple.outputs.api_key != ''`; without the App Store Connect key the job falls back to a full Tauri build that is unsigned and embeds no `.appex`. That fallback is deliberate (staging is also used to test everything unrelated to Finder, so a lapsed secret should not cost the whole build) but a DMG that looks complete and is not costs testers days. It emits a `::error::` annotation AND stamps ` - NO FINDER EXTENSION OR RECORDING` onto the release NAME plus a warning block into the release body, because the release list is where a tester picks a build. Swap the annotation for `exit 1` if the availability trade ever changes.

**Finder extension in releases** (`docs/plans/2026-07-01-finder-release-packaging.md`): Tauri v2 re-signs nested bundles with the app's single entitlements file, which would strip the extension's required sandbox + socket-exception entitlements. So the release builds the app **app-only + signed but un-notarized** (macOS `args` = `--target universal-apple-darwin --bundles app`), then the **"Finalize macOS release"** step runs `macos/finalize-macos-release.sh`: build the universal `.appex` (`macos/build-finder-appex.sh`), build + embed + sign the recording helper (`macos/embed-capture-helper.sh`), embed + inside-out re-sign (`macos/embed-finder-extension.sh`), notarize + staple the app, then build + sign + notarize + staple the DMG and regenerate the updater tarball, uploading the finalized artifacts to the draft release.

**Two artifacts leave that step and only one is the product.** The finalize step uploads `Hippius.app.tar.gz` (the updater payload) and `Hippius_universal.dmg` (manual installs); `tauri-action` has *already* uploaded its pre-finalize `--bundles app` build as **`Hippius_universal.app.tar.gz`**, a different filename that `--clobber` therefore never replaces. That artifact has no `.appex` and no staple. Every lane now deletes it (`gh release delete-asset`), pinned by `every_lane_deletes_the_pre_finalize_artifact` — not because anything reads it, but because it sits beside `Hippius_universal.dmg` reading as its sibling while the real payload is the differently-named `Hippius.app.tar.gz`. `scripts/publish-release-downloads.sh` names the installers positively in the release body and attaches `SHA256SUMS` (built from the GitHub API's per-asset digests, so nothing is downloaded).

**Nothing publishes before the artifacts have been opened.** `tauri-build.yml` and `tauri-beta.yml` run **assemble → verify → publish** as three jobs: the release is built as a draft, `latest.json`/`SHA256SUMS`/the notes are written, then a macOS job downloads the DRAFT's own assets and runs `macos/verify-macos-artifacts.sh` + `scripts/verify-release-manifest.sh`, and only a passing run reaches the job that flips `--draft=false` (and, on beta, that republishes `beta-channel`). The ordering is pinned on the `needs:` graph by `no_lane_publishes_before_verifying_the_artifacts`, not on the strings being present — moving the verify job off the dependency chain is the edit that would reopen the hole. Staging publishes on the spot, so it verifies *before* uploading instead (`staging_verifies_before_it_uploads`).

The checks exist because **every failure in this area is silent**: `finalize-macos-release.sh` reports success whether or not the extension made it in, a manifest naming the wrong tarball is valid JSON with a valid signature, and the update installs cleanly. Note `codesign --verify --deep --strict` PASSES on an extension-less build — it is validly signed, just never notarized. The load-bearing checks are the `.appex` being present, `stapler validate`, `spctl --assess`, and verifying the updater `.sig` with **minisign** against the pubkey committed in `tauri.conf.json` (the only moment a signing-key mismatch is still recoverable — the pubkey is compiled into shipped builds, so no later release can reach an install that got the wrong one).

`assemble-release` also **fails the build** when no `Hippius.app.tar.gz.sig` is on the release, on every manifest-publishing lane: its absence means the finalize step never ran or failed, so the release has no DMG and no updater payload, and publishing it would strand the macOS fleet with no error anywhere.

Helper scripts that build the .p12 / validate the .p8 and push all secrets via `gh secret set` live in `~/Documents/hippius-signing/` (`finish-ci-signing.sh`, `set-notary-secrets.sh`) alongside the CSR/private key the certs must be issued against.
